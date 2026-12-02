"""客户真实利润：总部盈亏明细（profit/detail 日文件）⨝ 出港账单 → 按日立方体（profit/cube 日文件），供利润页查询。

真实成本 = 出港账单实扣（中转费合计 + 派费合计 + 面单加价）+ 面单成本 + 包月费 + 政策 + 公共成本；
无出港账单的件中转、派费用总部口径；增值费代收代付，收入和成本都不计。
立方体只存原始合计，包月费模式与公共成本在查询或前端换算。立方体不写主库，避免备份与整理膨胀。
"""
import datetime as dt
import json
import os
from pathlib import Path
import threading
import time

SHIP_RECHECK_DAYS = 45      # 出港库版本变化时，只重算最近 45 天（出港复核与巡检窗口内）
WEIGHT_CAP = 30             # 0.1kg 格子上限，超过归入 30.1
MEASURES = ('n', 'm', 'inc', 'base', 'otr', 'odp', 'owf', 'bb', 'zc', 'zf', 'pol', 'bfp', 'tfp', 'hq', 'wt')
_lock = threading.Lock()
_job = {'state': 'idle'}


def home(wh): return wh.home.parent/'profit'
def sql_str(p): return "'"+str(p).replace("'", "''")+"'"


def _state_path(wh): return home(wh)/'cube'/'_state.json'


def _state(wh):
    try: return json.loads(_state_path(wh).read_text())
    except (OSError, ValueError): return {}


def _save_state(wh, state):
    p = _state_path(wh); tmp = p.with_name(p.name+'.tmp')
    tmp.write_text(json.dumps(state, ensure_ascii=False)); os.replace(tmp, p)


def detail_files(wh):
    return {f.stem: f for f in sorted((home(wh)/'detail').glob('*/*/*.parquet'))}


def stale_days(wh, version, today=None):
    """需要重算的揽收日：明细文件新增或变化；出港库版本变化时最近 45 天。"""
    today = today or dt.date.today(); state = _state(wh); out = []
    for day, f in detail_files(wh).items():
        s = state.get(day); mtime = f.stat().st_mtime
        if not s or s.get('mtime') != mtime: out.append(day)
        elif s.get('version') != version and dt.date.fromisoformat(day) >= today-dt.timedelta(days=SHIP_RECHECK_DAYS): out.append(day)
    return out


def build_day(c, wh, day, src):
    """单日立方体：盈亏明细左连出港账单（同运单多行按补收合计），写 cube/day.parquet。"""
    target = home(wh)/'cube'/f'{day}.parquet'; target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(target.name+'.tmp')
    c.execute(f"""COPY (
      WITH p AS (SELECT * FROM read_parquet({sql_str(src)})),
      s AS (SELECT waybill, sum(transit) tr, sum(dispatch) dp, sum(waybill_fee) wf, max(weight) FILTER (WHERE state=1) w
            FROM ship WHERE state IN (1,2) AND waybill IN (SELECT billCode FROM p) GROUP BY waybill),
      j AS (SELECT p.*, s.waybill IS NOT NULL AS matched, coalesce(s.tr,0) tr, coalesce(s.dp,0) dp, coalesce(s.wf,0) wf,
                   coalesce(s.w, p.settleWeight, 0) AS w FROM p LEFT JOIN s ON s.waybill=p.billCode)
      SELECT billDate AS day, coalesce(accountUserTypeStr,'') AS t, coalesce(accountUserName,'') AS l1, coalesce(mainCustomerName,'') AS l2,
             coalesce(NULLIF(wayBillName,''), wayBillCode, '') AS l3, coalesce(provinceName,'') AS prov,
             CAST(CASE WHEN w<=0 THEN 0 WHEN w>{WEIGHT_CAP} THEN {WEIGHT_CAP}+0.1 ELSE ceil(w*10)/10 END AS DECIMAL(6,1)) AS wcell,
             count(*) AS n, count(*) FILTER (WHERE matched) AS m,
             sum(totalIncome-coalesce(valueAddedFeeIncome,0)) AS inc,
             sum(CASE WHEN matched THEN tr+dp+wf ELSE coalesce(transitFeeCost,0)-coalesce(zcByFee,0)+coalesce(deliveryFeeCost,0) END) AS base,
             sum(CASE WHEN matched THEN tr END) AS otr, sum(CASE WHEN matched THEN dp END) AS odp, sum(CASE WHEN matched THEN wf END) AS owf,
             sum(buyBillFeeCost) AS bb, sum(zcByFee) AS zc, sum(zcByFeeFlow) AS zf, sum(policyFee) AS pol,
             sum(billFineFeePolicy) AS bfp, sum(transitFeePolicy) AS tfp, sum(totalCost-coalesce(valueAddedFeeCost,0)) AS hq, sum(w) AS wt
      FROM j GROUP BY ALL) TO {sql_str(tmp)} (FORMAT PARQUET, COMPRESSION ZSTD)""")
    os.replace(tmp, target)


def refresh(wh, days=None, today=None):
    """重算过期日期；返回统计。同一时刻只允许一个重算。"""
    if not _lock.acquire(blocking=False): return {'state': 'busy'}
    try:
        with wh.activity():
            c = wh.cursor()
            try:
                version = wh.version(c); files = detail_files(wh)
                todo = days if days is not None else stale_days(wh, version, today)
                state = _state(wh); t = time.monotonic()
                _job.update(state='running', total=len(todo), done=0, started=dt.datetime.now().isoformat(timespec='seconds'))
                for day in todo:
                    f = files.get(day)
                    if not f: continue
                    mtime = f.stat().st_mtime
                    build_day(c, wh, day, f)
                    state[day] = {'mtime': mtime, 'version': version}
                    _save_state(wh, state); _job['done'] += 1
                for day in set(state)-set(files):          # 明细被删除的日期
                    (home(wh)/'cube'/f'{day}.parquet').unlink(missing_ok=True); state.pop(day)
                _save_state(wh, state)
                result = {'state': 'done', 'rebuilt': len(todo), 'seconds': round(time.monotonic()-t, 1)}
                _job.clear(); _job.update(result, finished=dt.datetime.now().isoformat(timespec='seconds'))
                return result
            finally: c.close()
    except Exception as ex:
        _job.clear(); _job.update(state='error', message=str(ex)); raise
    finally: _lock.release()


def start_refresh(wh):
    if _lock.locked(): return {'state': 'busy', **_job}
    threading.Thread(target=lambda: _safe(refresh, wh), daemon=True).start()
    return {'state': 'started'}


def _safe(fn, *a):
    try: fn(*a)
    except Exception: pass                                 # 错误已记录在 _job


def _cube(wh):
    files = sorted((home(wh)/'cube').glob('*.parquet'))
    if not files: raise ValueError('尚无盈亏数据，请先同步盈亏明细')
    return 'read_parquet([' + ','.join(sql_str(f) for f in files) + '])'


def _range(req):
    a, b = dt.date.fromisoformat(req['from']), dt.date.fromisoformat(req['to'])
    if b < a: raise ValueError('日期范围无效')
    return a, b


def _sums(): return ', '.join(f'sum({k})::DOUBLE AS {k}' for k in MEASURES)


def status(wh):
    files = detail_files(wh); state = _state(wh)
    latest = {}
    try: latest = json.loads((home(wh)/'profit_latest.json').read_text())
    except (OSError, ValueError): pass
    days = sorted(files)
    with wh.snapshot() as (c, version):
        stale = len(stale_days(wh, version))
    return {'from': days[0] if days else None, 'to': days[-1] if days else None, 'days': len(days), 'built': len(state),
            'stale': stale, 'job': dict(_job), 'sync': latest}


def customers(wh, req):
    """日期范围内按 结算对象类型 × 结算对象 × 主客户 × 面单账号 的原始合计，前端换算包月费模式、公共成本、分级。"""
    a, b = _range(req)
    with wh.activity():
        c = wh.cursor()
        try:
            cur = c.execute(f"SELECT t, l1, l2, l3, {_sums()} FROM {_cube(wh)} WHERE day BETWEEN ? AND ? GROUP BY ALL", [a, b])
            cols = [d[0] for d in cur.description]
            rows = cur.fetchall()
            days = c.execute(f"SELECT count(DISTINCT day), min(day), max(day) FROM {_cube(wh)} WHERE day BETWEEN ? AND ?", [a, b]).fetchone()
        finally: c.close()
    return {'cols': cols, 'rows': [list(r) for r in rows], 'days': days[0], 'from': str(days[1]) if days[1] else None, 'to': str(days[2]) if days[2] else None}


def matrix(wh, req):
    """省份 × 重量段；edges 为重量段上界（左开右闭），可按 l1/l2/l3/t 过滤。"""
    a, b = _range(req)
    edges = sorted(float(x) for x in req.get('edges') or [0.5, 1, 2, 3, 5, 10])
    if not edges or len(edges) > 40: raise ValueError('重量段数量无效')
    band = 'CASE ' + ' '.join(f'WHEN wcell<={e} THEN {i}' for i, e in enumerate(edges)) + f' ELSE {len(edges)} END'
    where, args = ['day BETWEEN ? AND ?'], [a, b]
    for k in ('t', 'l1', 'l2', 'l3'):
        if req.get(k) is not None: where.append(f'{k}=?'); args.append(req[k])
    with wh.activity():
        c = wh.cursor()
        try:
            cur = c.execute(f"SELECT prov, {band} AS band, {_sums()} FROM {_cube(wh)} WHERE {' AND '.join(where)} GROUP BY ALL", args)
            cols = [d[0] for d in cur.description]; rows = cur.fetchall()
        finally: c.close()
    labels = [f'{(edges[i-1] if i else 0):g}-{e:g}' for i, e in enumerate(edges)] + [f'{edges[-1]:g}以上']
    return {'cols': cols, 'rows': [list(r) for r in rows], 'bands': labels}
