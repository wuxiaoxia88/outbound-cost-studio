"""客户真实利润：总部盈亏明细（profit/detail 日文件）⨝ 出港账单 → 按日立方体（profit/cube 日文件），供利润页查询。

真实成本 = 出港账单实扣（中转费合计 + 派费合计）+ 面单成本（总部 1.05 = 0.95 + 面单加价 0.1）+ 包月费 + 政策 + 公共成本；
出港账单的面单加价与总部面单成本里的 0.1 是同一笔（2026-12-04 用户确认），只计一次；owf 仅留作核对。
无出港账单的件中转、派费用总部口径；增值费代收代付，收入和成本都不计。
得物品牌直发（件类型「非关系网点的件」）：收入 = 总部结算金额（直链结算同步，没有的按 v2/dewu.py 结算标准），
成本和普通件一样（出港中转 + 派费 + 包月费 + 政策返利 + 线下操作 + 公共成本）；总部面单成本为 0 时按出港账单面单 0.1 计
（2026-12-08 用户与总部财务确认，取代 12-06 的线上成本清零）。
立方体只存原始合计，包月费模式与公共成本在查询或前端换算。立方体不写主库，避免备份与整理膨胀。
"""
import calendar
import datetime as dt
import json
import math
import os
from pathlib import Path
import threading
import time

from v2 import dewu

SHIP_RECHECK_DAYS = 45      # 出港库版本变化时，只重算最近 45 天（出港复核与巡检窗口内）
WEIGHT_CAP = 30             # 0.1kg 格子上限，超过归入 30.1
CUBE_SCHEMA = 7             # 立方体结构版本：2 = 增加件类型 biz；3 = 面单加价不再计入 base；4 = 无账单件中转再减出车费；5 = 得物件按结算标准；
                            # 6 = 直链件、得物件按直链结算同步的逐票网点金额（转下级网点的扣除），nx/zli/zlt/zle；
                            # 7 = 得物件线上成本按普通件计（面单无总部成本时取出港 0.1）；变化时全部重算
SCOPES = {'all': None, 'nodirect': "coalesce(biz,'') NOT IN ('集团直链件','散件直链件')", 'own': "biz='本网点的件'"}   # 件范围（利润页默认 all，v3.24.0 起直链件按结算金额计入）
MEASURES = ('n', 'm', 'inc', 'base', 'otr', 'odp', 'owf', 'bb', 'zc', 'zf', 'pol', 'bfp', 'tfp', 'hq', 'wt', 'nx', 'zli', 'zlt', 'zle')
DIRECT = ('集团直链件', '散件直链件')      # 直链件：线下操作成本里标了「直链件不计」的项目（取件外包）不算
ZL_UNMATCHED = '未查到结算（估算）'
OP_SUM = 'sum(n*coalesce(o.rate,0)-coalesce(nx,0)*coalesce(o.sk,0))'   # 线下操作成本（直链件扣掉免计项目）
_lock = threading.Lock()
_params_lock = threading.Lock()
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


def dewu_rates(wh): return dewu.rates(home(wh)/'dewu_rates.json')


def zl_stamp(wh):
    """直链结算同步的指纹：{揽收日: 指纹}；件类型平均单价变化时所有日期都变。"""
    try: d = json.loads((home(wh)/'zl'/'stamp.json').read_text())
    except (OSError, ValueError): return {}, None, {}
    a = d.get('avgStamp') or ''
    return {k: v+a for k, v in (d.get('days') or {}).items()}, a, d.get('avg') or {}


def _zl_rel(wh, name, cols):
    """直链结算导出表；还没同步过时给一张同结构的空表。cols = [(列名, 类型)]。"""
    f = home(wh)/'zl'/f'{name}.parquet'
    if f.exists(): return f"(SELECT {', '.join(c for c, _ in cols)} FROM read_parquet({sql_str(f)}))"
    return '(SELECT ' + ', '.join(f'NULL::{t} AS {c}' for c, t in cols) + ' WHERE false)'


def stale_days(wh, version, today=None):
    """需要重算的揽收日：明细文件新增或变化、结构版本或得物结算标准变化；出港库版本变化时最近 45 天。"""
    today = today or dt.date.today(); state = _state(wh); out = []; ds = dewu.stamp(dewu_rates(wh)); zs, za, _ = zl_stamp(wh)
    for day, f in detail_files(wh).items():
        s = state.get(day); mtime = f.stat().st_mtime
        if not s or s.get('mtime') != mtime or s.get('schema') != CUBE_SCHEMA or s.get('dewu') != ds or s.get('zl') != zs.get(day, za): out.append(day)
        elif s.get('version') != version and dt.date.fromisoformat(day) >= today-dt.timedelta(days=SHIP_RECHECK_DAYS): out.append(day)
    return out


def build_day(c, wh, day, src):
    """单日立方体：盈亏明细左连出港账单（同运单多行按补收合计），写 cube/day.parquet。"""
    target = home(wh)/'cube'/f'{day}.parquet'; target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(target.name+'.tmp')
    dr = dewu_rates(wh); D = f"biz='{dewu.BIZ}'"; ZL = f"biz IN {DIRECT}"
    out_car = 'coalesce(zcOutcarFee,0)' if 'zcOutcarFee' in {r[0] for r in c.execute(f"DESCRIBE SELECT * FROM read_parquet({sql_str(src)})").fetchall()} else '0'
    _, _, avg = zl_stamp(wh)
    zs = _zl_rel(wh, 'settle', [('billCode', 'VARCHAR'), ('proj', 'VARCHAR'), ('amt', 'DOUBLE'), ('own', 'BOOLEAN'), ('est', 'BOOLEAN')])
    zc = _zl_rel(wh, 'cost', [('billCode', 'VARCHAR'), ('amt', 'DOUBLE')])
    favg = lambda b: float(avg.get(b) or 0)
    # 直链 / 得物网点金额：对总结算明细 → 成本直链账单 → 件类型平均（得物用结算标准）；下级网点揽的件金额转给下级网点
    zamt = (f"CASE WHEN zs.billCode IS NOT NULL THEN zs.amt WHEN zc.billCode IS NOT NULL THEN zc.amt WHEN {D} THEN dw "
            f"WHEN biz='集团直链件' THEN {favg('集团直链件')} ELSE {favg('散件直链件')} END")
    zown = "coalesce(zs.own, zc.billCode IS NOT NULL OR coalesce(accountUserTypeStr,'')<>'下级网点')"
    zest = f"CASE WHEN zs.billCode IS NOT NULL THEN zs.est WHEN zc.billCode IS NOT NULL THEN false ELSE {ZL} END"
    c.execute(f"""COPY (
      WITH p AS (SELECT * FROM read_parquet({sql_str(src)})),
      s AS (SELECT waybill, sum(transit) tr, sum(dispatch) dp, sum(waybill_fee) wf, max(weight) FILTER (WHERE state=1) w
            FROM ship WHERE state IN (1,2) AND waybill IN (SELECT billCode FROM p) GROUP BY waybill),
      j0 AS (SELECT p.*, s.waybill IS NOT NULL AS matched, coalesce(s.tr,0) tr, coalesce(s.dp,0) dp, coalesce(s.wf,0) wf,
                   coalesce(s.w, p.settleWeight, 0) AS w, coalesce(p.businessType,'') AS biz FROM p LEFT JOIN s ON s.waybill=p.billCode),
      j1 AS (SELECT j0.*, {dewu.amount_sql('j0.w')} AS dw FROM j0 {dewu.join_sql(dr, dewu.short_sql('j0.provinceName'))}),
      j AS (SELECT j1.*, ({D} OR {ZL}) AS zk, {zamt} AS za, {zown} AS zo, {zest} AS ze,
                   CASE WHEN NOT {ZL} THEN '' WHEN zs.billCode IS NOT NULL THEN coalesce(zs.proj,'') WHEN zc.billCode IS NOT NULL THEN '成本直链' ELSE '{ZL_UNMATCHED}' END AS zp
            FROM j1 LEFT JOIN {zs} zs ON zs.billCode=j1.billCode LEFT JOIN {zc} zc ON zc.billCode=j1.billCode)
      SELECT billDate AS day, coalesce(accountUserTypeStr,'') AS t, coalesce(accountUserName,'') AS l1, coalesce(mainCustomerName,'') AS l2,
             coalesce(NULLIF(wayBillName,''), wayBillCode, '') AS l3, coalesce(provinceName,'') AS prov, biz, zp,
             CAST(CASE WHEN w<=0 THEN 0 WHEN w>{WEIGHT_CAP} THEN {WEIGHT_CAP}+0.1 ELSE ceil(w*10)/10 END AS DECIMAL(6,1)) AS wcell,
             count(*) AS n, count(*) FILTER (WHERE matched) AS m,
             sum(CASE WHEN zk THEN CASE WHEN zo THEN za ELSE 0 END ELSE totalIncome-coalesce(valueAddedFeeIncome,0) END) AS inc,
             sum(CASE WHEN matched THEN tr+dp ELSE coalesce(transitFeeCost,0)-coalesce(zcByFee,0)-{out_car}+coalesce(deliveryFeeCost,0) END) AS base,   -- 出港中转 = 总部中转 − 包月费 − 出车费
             sum(CASE WHEN matched THEN tr END) AS otr, sum(CASE WHEN matched THEN dp END) AS odp, sum(CASE WHEN matched THEN wf END) AS owf,
             sum(coalesce(buyBillFeeCost,0)+CASE WHEN {D} AND coalesce(buyBillFeeCost,0)=0 THEN wf ELSE 0 END) AS bb, sum(zcByFee) AS zc, sum(zcByFeeFlow) AS zf, sum(policyFee) AS pol,
             sum(billFineFeePolicy) AS bfp, sum(transitFeePolicy) AS tfp, sum(totalCost-coalesce(valueAddedFeeCost,0)) AS hq, sum(w) AS wt,
             count(*) FILTER (WHERE {ZL}) AS nx, sum(CASE WHEN zk THEN za END) AS zli, sum(CASE WHEN zk AND NOT zo THEN za END) AS zlt,
             count(*) FILTER (WHERE zk AND ze) AS zle
      FROM j GROUP BY ALL) TO {sql_str(tmp)} (FORMAT PARQUET, COMPRESSION ZSTD)""")
    os.replace(tmp, target)


def refresh(wh, days=None, today=None):
    """重算过期日期；返回统计。同一时刻只允许一个重算。"""
    if not _lock.acquire(blocking=False): return {'state': 'busy'}
    try:
        with wh.activity():
            c = wh.cursor()
            try:
                version = wh.version(c); files = detail_files(wh); zs, za, _ = zl_stamp(wh)
                todo = days if days is not None else stale_days(wh, version, today)
                state = _state(wh); t = time.monotonic()
                _job.update(state='running', total=len(todo), done=0, started=dt.datetime.now().isoformat(timespec='seconds'))
                for day in todo:
                    f = files.get(day)
                    if not f: continue
                    mtime = f.stat().st_mtime
                    build_day(c, wh, day, f)
                    state[day] = {'mtime': mtime, 'version': version, 'schema': CUBE_SCHEMA, 'dewu': dewu.stamp(dewu_rates(wh)), 'zl': zs.get(day, za)}
                    _save_state(wh, state); _job['done'] += 1
                for day in set(state)-set(files):          # 明细被删除的日期
                    (home(wh)/'cube'/f'{day}.parquet').unlink(missing_ok=True); state.pop(day)
                _save_state(wh, state)
                build_policy(c, wh)                        # 成本分析用的逐票面单政策（明细未变则跳过）
                result = {'state': 'done', 'rebuilt': len(todo), 'seconds': round(time.monotonic()-t, 1)}
                from v2 import recon
                try: recon.build(c, wh)                    # 两套数据逐日对账（只重算有变化的日期）
                except Exception as ex: result['recon'] = f'对账失败：{ex}'
                _job.clear(); _job.update(result, finished=dt.datetime.now().isoformat(timespec='seconds'))
                return result
            finally: c.close()
    except Exception as ex:
        _job.clear(); _job.update(state='error', message=str(ex)); raise
    finally: _lock.release()


# ---------- 成本分析用的面单政策：逐票实际值 + 估算费率（profit/policy/，不写主库） ----------
# 面单政策 = 总部盈亏明细 billFineFeePolicy（负数为返利）。成本分析按运单号逐票套用；明细未到的日期、
# 或总部明细里没有的运单，按同月（明细之后的日期用最近 14 天）同面单账号、同重量段的平均值估算，
# 该账号该段不足 30 票时用全网点同段平均。最早明细之前的月份不计（没有依据）。
POLICY_RECENT_DAYS = 14
POLICY_MIN_N = 30
POLICY_SCHEMA = 3            # 2 = 增加面单成本 buyBillFeeCost；3 = 增加包月费 zcByFee / zcByFeeFlow


def policy_seg(w):
    """政策重量段：≤1、1~1.5、1.5~3、>3kg（与 1~1.5kg 补贴、1~3kg 基数政策的边界一致）。"""
    return f'CASE WHEN {w}<=1 THEN 1 WHEN {w}<=1.5 THEN 2 WHEN {w}<=3 THEN 3 ELSE 4 END'


def _policy_paths(wh):
    d = home(wh)/'policy'
    return d/'waybill.parquet', d/'rates.parquet', d/'cost.json'


def policy_data(wh):
    """成本分析需要的政策文件；没有总部明细时返回 None。"""
    wb, rt, meta = _policy_paths(wh)
    try: m = json.loads(meta.read_text())
    except (OSError, ValueError): return None
    if not wb.exists() or not rt.exists(): return None
    if m.get('schema') != POLICY_SCHEMA: return None             # 旧结构（不含面单成本列）等重算后再用
    return {'waybill': str(wb), 'rates': str(rt), 'first': m['first'], 'last': m['last'], 'stamp': m['stamp']}


def build_policy(c, wh):
    files = detail_files(wh); wb, rt, meta = _policy_paths(wh)
    if not files:
        for p in (wb, rt, meta): p.unlink(missing_ok=True)
        return None
    stamp = f"{POLICY_SCHEMA}-{len(files)}-{max(f.stat().st_mtime for f in files.values())}"
    cur = policy_data(wh)
    if cur and cur['stamp'] == stamp: return cur
    wb.parent.mkdir(parents=True, exist_ok=True)
    src = '[' + ','.join(sql_str(f) for f in files.values()) + ']'
    first, last = min(files), max(files)
    recent = (dt.date.fromisoformat(last)-dt.timedelta(days=POLICY_RECENT_DAYS-1)).isoformat()
    t1, t2 = wb.with_name('waybill.parquet.tmp'), rt.with_name('rates.parquet.tmp')
    c.execute(f"""COPY (SELECT billCode AS pw_bill, CAST(max(billDate) AS DATE) AS pw_d, CAST(arg_max(coalesce(billFineFeePolicy,0), billDate) AS DOUBLE) AS pw_amt,
             CAST(arg_max(coalesce(buyBillFeeCost,0), billDate) AS DOUBLE) AS pw_bb,
             CAST(arg_max(coalesce(zcByFee,0), billDate) AS DOUBLE) AS pw_zc, CAST(arg_max(coalesce(zcByFeeFlow,0), billDate) AS DOUBLE) AS pw_zf
      FROM read_parquet({src}) WHERE billCode IS NOT NULL GROUP BY 1 ORDER BY pw_d) TO {sql_str(t1)} (FORMAT PARQUET, COMPRESSION ZSTD)""")
    c.execute(f"""COPY (
      WITH p AS (SELECT CAST(billDate AS DATE) AS d, coalesce(wayBillCode,'') AS acc, {policy_seg('coalesce(settleWeight,0)')} AS seg,
                        coalesce(billFineFeePolicy,0) AS a, coalesce(buyBillFeeCost,0) AS bb,
                        coalesce(zcByFee,0) AS zc, coalesce(zcByFeeFlow,0) AS zf FROM read_parquet({src})),
      k AS (SELECT substr(CAST(d AS VARCHAR),1,7) AS k, acc, seg, a, bb, zc, zf FROM p
            UNION ALL SELECT 'recent', acc, seg, a, bb, zc, zf FROM p WHERE d >= DATE '{recent}')
      SELECT k AS pr_k, acc AS pr_acc, seg AS pr_seg, count(*) AS pr_n, CAST(sum(a) AS DOUBLE) AS pr_amt, CAST(sum(bb) AS DOUBLE) AS pr_bb,
             CAST(sum(zc) AS DOUBLE) AS pr_zc, CAST(sum(zf) AS DOUBLE) AS pr_zf FROM k WHERE acc<>'' GROUP BY 1,2,3
      UNION ALL SELECT k, '', seg, count(*), CAST(sum(a) AS DOUBLE), CAST(sum(bb) AS DOUBLE), CAST(sum(zc) AS DOUBLE), CAST(sum(zf) AS DOUBLE) FROM k GROUP BY 1,3) TO {sql_str(t2)} (FORMAT PARQUET, COMPRESSION ZSTD)""")
    os.replace(t1, wb); os.replace(t2, rt)
    tmp = meta.with_name('cost.json.tmp')
    tmp.write_text(json.dumps({'schema': POLICY_SCHEMA, 'first': first, 'last': last, 'recentFrom': recent, 'stamp': stamp, 'built': dt.datetime.now().isoformat(timespec='seconds')}))
    os.replace(tmp, meta)
    return policy_data(wh)


def policy_sql(pd, start=None, end=None):
    """成本分析 base_sql 的政策列（pol_amt 元/票，pol_src 1 实际 / 2 估算 / 0 无依据），接在 s0 之后。
    zc_amt / zf_amt：包月费（按票数 / 按流向重量段分摊，总部两种口径），无依据为 NULL。
    face_amt：账单之外的面单成本 = 总部面单成本 − 账单面单加价（同一笔 0.1 只计一次，不为负）；无依据为 NULL，由模拟项按默认 0.95 补。
    start/end：分析期间；逐票明细按揽收日前后放宽 10 天读取（寄件、交件与揽收日可能差几天），减少关联量。"""
    if not pd: return 'CAST(NULL AS DOUBLE) AS pol_amt, CAST(NULL AS DOUBLE) AS face_amt, CAST(NULL AS DOUBLE) AS zc_amt, CAST(NULL AS DOUBLE) AS zf_amt, 0 AS pol_src FROM s0'
    cond = []
    if start: cond.append(f"pw_d >= DATE '{dt.date.fromisoformat(start)-dt.timedelta(days=10)}'")
    if end: cond.append(f"pw_d <= DATE '{dt.date.fromisoformat(end)+dt.timedelta(days=10)}'")
    wb = f"(SELECT pw_bill, pw_amt, pw_bb, pw_zc, pw_zf FROM read_parquet({sql_str(pd['waybill'])})" + (' WHERE ' + ' AND '.join(cond) if cond else '') + ')'
    d = 'coalesce(s0.send_day, s0.day)'
    key = f"CASE WHEN {d} > DATE '{pd['last']}' THEN 'recent' WHEN {d} >= DATE '{pd['first']}' THEN substr(CAST({d} AS VARCHAR),1,7) END"
    seg = policy_seg('coalesce(s0.weight,0)')
    est = f'coalesce(CASE WHEN ra.pr_n >= {POLICY_MIN_N} THEN ra.pr_amt/ra.pr_n END, rs.pr_amt/rs.pr_n)'
    def pick(c): return f'coalesce(pw.pw_{c}, CASE WHEN ra.pr_n >= {POLICY_MIN_N} THEN ra.pr_{c}/ra.pr_n END, rs.pr_{c}/rs.pr_n)'
    bb = pick('bb')
    return (f'coalesce(pw.pw_amt, {est}) AS pol_amt, CASE WHEN {bb} IS NOT NULL THEN greatest({bb} - coalesce(s0.waybill_fee,0), 0) END AS face_amt, {pick('zc')} AS zc_amt, {pick('zf')} AS zf_amt, CASE WHEN pw.pw_amt IS NOT NULL THEN 1 WHEN {est} IS NOT NULL THEN 2 ELSE 0 END AS pol_src '
            f"FROM s0 LEFT JOIN {wb} pw ON pw.pw_bill = s0.waybill "
            f"LEFT JOIN read_parquet({sql_str(pd['rates'])}) ra ON ra.pr_k = {key} AND ra.pr_acc = coalesce(s0.account,'') AND ra.pr_seg = {seg} "
            f"LEFT JOIN read_parquet({sql_str(pd['rates'])}) rs ON rs.pr_k = {key} AND rs.pr_acc = '' AND rs.pr_seg = {seg}")


def start_refresh(wh):
    if _lock.locked(): return {'state': 'busy', **_job}
    threading.Thread(target=lambda: _safe(refresh, wh), daemon=True).start()
    return {'state': 'started'}


def _safe(fn, *a):
    try: fn(*a)
    except Exception: pass                                 # 错误已记录在 _job


# ---------- 线下操作成本、公共成本参数（全站共用，存 profit/params.json，不改主库版本，避免触发重算） ----------
# kind：op = 线下操作成本（取件、操作、客服、建包等综合），pub = 公共成本（房租、管理等）。
KINDS = {'op': '线下操作成本', 'pub': '公共成本'}
DEFAULT_OP = {'id': 'op-default', 'name': '线下操作成本', 'kind': 'op', 'mode': 'ticket', 'amount': 0.3, 'enabled': True,
              'start': None, 'end': None, 'note': '取件、操作、客服、建包等综合（2026-12-04 用户定）'}
def _params_path(wh): return home(wh)/'params.json'


def params(wh):
    try: p = json.loads(_params_path(wh).read_text())
    except (OSError, ValueError): p = {}
    items = [{**i, 'kind': i.get('kind') or 'pub', 'skipDirect': _skip_default(i)} for i in p.get('items') or []]
    if not p.get('opInit') and not any(i['kind'] == 'op' for i in items): items = [dict(DEFAULT_OP)] + items   # 未保存过时默认 0.3 元/票
    return {'items': items, 'version': int(p.get('version') or 0), 'updated': p.get('updated')}


def _skip_default(i):
    """「直链件不计」：直链件的业务员部分由总部直付，网点不付取件外包。旧参数没有这个字段时，名称含「取件」的线下操作项目默认勾选。"""
    if 'skipDirect' in i: return i['skipDirect'] is True
    return (i.get('kind') or 'pub') == 'op' and '取件' in str(i.get('name') or '')


def _month(v, label):
    if v in (None, ''): return None
    try: dt.date.fromisoformat(str(v)+'-01')
    except ValueError: raise ValueError(f'{label}须为年月，如 2026-10')
    return str(v)


def validate_items(items):
    out, ids = [], set()
    if not isinstance(items, list) or len(items) > 50: raise ValueError('公共成本项目无效（最多 50 项）')
    for x in items:
        i = {'id': str(x.get('id') or '').strip(), 'name': str(x.get('name') or '').strip()[:40], 'mode': x.get('mode'),
             'kind': x.get('kind') or 'pub', 'enabled': x.get('enabled', True) is not False, 'start': _month(x.get('start'), '开始月份'), 'end': _month(x.get('end'), '结束月份'),
             'note': str(x.get('note') or '').strip()[:100], 'skipDirect': _skip_default(x)}
        try: i['amount'] = float(x.get('amount'))
        except (TypeError, ValueError): raise ValueError(f'「{i["name"] or "未命名"}」金额须为数字')
        if not i['id'] or i['id'] in ids: raise ValueError('公共成本项目标识为空或重复')
        if not i['name']: raise ValueError('公共成本项目须有名称')
        if i['mode'] not in ('ticket', 'month'): raise ValueError('计算方式只能是元/票或每月固定额')
        if i['kind'] not in KINDS: raise ValueError('类别只能是线下操作成本或公共成本')
        if not math.isfinite(i['amount']) or i['amount'] < 0: raise ValueError(f'「{i["name"]}」金额须为非负数')
        if i['start'] and i['end'] and i['end'] < i['start']: raise ValueError(f'「{i["name"]}」结束月份早于开始月份')
        ids.add(i['id']); out.append(i)
    return out


def save_params(wh, req):
    items = validate_items(req.get('items'))
    with _params_lock:
        cur = params(wh)
        if req.get('expectedVersion') is not None and int(req['expectedVersion']) != cur['version']:
            raise ValueError('公共成本已被其他人修改，请刷新后再保存')
        out = {'items': items, 'opInit': True, 'version': cur['version']+1, 'updated': dt.datetime.now().isoformat(timespec='seconds')}
        p = _params_path(wh); p.parent.mkdir(parents=True, exist_ok=True); tmp = p.with_name(p.name+'.tmp')
        tmp.write_text(json.dumps(out, ensure_ascii=False, indent=1)); os.replace(tmp, p)
        with open(p.with_name('params_log.jsonl'), 'a') as f: f.write(json.dumps(out, ensure_ascii=False)+'\n')
    return out


def _active(i, ym): return i['enabled'] and (not i['start'] or i['start'] <= ym) and (not i['end'] or ym <= i['end'])


def pub_rates(c, cube, items, a, b, kind='pub'):
    """所选范围涉及月份某类成本（op / pub）的每票金额。每月固定额按该月已有天数折算后摊到网点该月全部票数。"""
    items = [i for i in items if (i.get('kind') or 'pub') == kind]
    months = sorted({f'{d.year:04d}-{d.month:02d}' for d in (a+dt.timedelta(days=k) for k in range((b-a).days+1))})
    if not items or not months: return {}
    got = {r[0]: (r[1], r[2]) for r in c.execute(
        f"SELECT strftime(day,'%Y-%m') ym, sum(n)::DOUBLE, count(DISTINCT day) FROM {cube} WHERE strftime(day,'%Y-%m') IN ({','.join('?'*len(months))}) GROUP BY 1",
        months).fetchall()}
    out = {}
    for ym in months:
        n, days = got.get(ym, (0, 0)); y, m = map(int, ym.split('-'))
        ticket = sum(i['amount'] for i in items if i['mode'] == 'ticket' and _active(i, ym))
        fixed = sum(i['amount'] for i in items if i['mode'] == 'month' and _active(i, ym))
        skip = sum(i['amount'] for i in items if i['mode'] == 'ticket' and i.get('skipDirect') and _active(i, ym))
        out[ym] = {'ticket': ticket, 'fixed': fixed, 'n': n, 'days': days, 'skip': skip,
                   'rate': ticket + (fixed*days/calendar.monthrange(y, m)[1]/n if n else 0)}
    return out


def _pub_join(rates, alias='r'):
    """把每月费率做成可连接的 VALUES 表（rate 每票、skip 直链件免计的每票）；无参数时费率为 0。"""
    if not rates: return f"(SELECT NULL::VARCHAR ym, 0::DOUBLE rate, 0::DOUBLE sk) {alias} ON false", []
    return ("(VALUES " + ','.join(['(?::VARCHAR,?::DOUBLE,?::DOUBLE)']*len(rates)) + f") {alias}(ym, rate, sk) ON {alias}.ym=strftime(day,'%Y-%m')",
            [v for ym, x in rates.items() for v in (ym, x['rate'], x.get('skip') or 0)])


def _joins(c, cube, wh, a, b):
    """公共成本（r）与线下操作成本（o）两张每月费率表。"""
    items = params(wh)['items']
    pub, op = pub_rates(c, cube, items, a, b, 'pub'), pub_rates(c, cube, items, a, b, 'op')
    j1, a1 = _pub_join(pub, 'r'); j2, a2 = _pub_join(op, 'o')
    return f"{j1} LEFT JOIN {j2}", a1+a2, pub, op


def _cube(wh):
    files = sorted((home(wh)/'cube').glob('*.parquet'))
    if not files: raise ValueError('尚无盈亏数据，请先同步盈亏明细')
    # 结构升级重算期间新旧文件并存；旧文件没有的列（v6 直链列）补空
    return ('(SELECT * FROM read_parquet([' + ','.join(sql_str(f) for f in files) + '], union_by_name=true) UNION ALL BY NAME '
            'SELECT NULL::BIGINT nx, NULL::DOUBLE zli, NULL::DOUBLE zlt, NULL::BIGINT zle, NULL::VARCHAR zp WHERE false)')


def _range(req):
    a, b = dt.date.fromisoformat(req['from']), dt.date.fromisoformat(req['to'])
    if b < a: raise ValueError('日期范围无效')
    return a, b


def _scope(req):
    k = req.get('biz') or 'all'
    if k not in SCOPES: raise ValueError('件范围无效')
    return [SCOPES[k]] if SCOPES[k] else []


def _sums(): return ', '.join(f'sum({k})::DOUBLE AS {k}' for k in MEASURES) + f', sum(n*coalesce(r.rate,0))::DOUBLE AS pub, {OP_SUM}::DOUBLE AS op'


def status(wh):
    files = detail_files(wh); state = _state(wh)
    latest = {}
    try: latest = json.loads((home(wh)/'profit_latest.json').read_text())
    except (OSError, ValueError): pass
    days = sorted(files)
    with wh.snapshot() as (c, version):
        stale = len(stale_days(wh, version))
    zl = None
    try: zl = json.loads((home(wh)/'zl'/'latest.json').read_text())
    except (OSError, ValueError): pass
    return {'from': days[0] if days else None, 'to': days[-1] if days else None, 'days': len(days), 'built': len(state),
            'stale': stale, 'job': dict(_job), 'sync': latest, 'zl': zl}


def customers(wh, req):
    """日期范围内按 结算对象类型 × 结算对象 × 主客户 × 面单账号 的原始合计，前端换算包月费模式、公共成本、分级。"""
    a, b = _range(req)
    with wh.activity():
        c = wh.cursor()
        try:
            cube = _cube(wh); join, jargs, rates, oprates = _joins(c, cube, wh, a, b)
            where = ' AND '.join(['day BETWEEN ? AND ?']+_scope(req))
            cur = c.execute(f"SELECT t, l1, l2, l3, {_sums()} FROM {cube} LEFT JOIN {join} WHERE {where} GROUP BY ALL", jargs+[a, b])
            cols = [d[0] for d in cur.description]
            rows = cur.fetchall()
            days = c.execute(f"SELECT count(DISTINCT day), min(day), max(day) FROM {cube} WHERE day BETWEEN ? AND ?", [a, b]).fetchone()
            biz = c.execute(f"SELECT biz, sum(n)::BIGINT FROM {cube} WHERE day BETWEEN ? AND ? GROUP BY 1 ORDER BY 2 DESC", [a, b]).fetchall()
        finally: c.close()
    return {'cols': cols, 'rows': [list(r) for r in rows], 'pubRates': rates, 'opRates': oprates, 'biz': [list(x) for x in biz], 'days': days[0], 'from': str(days[1]) if days[1] else None, 'to': str(days[2]) if days[2] else None}


def export_book(req):
    """前端已换算好的表格写成 xlsx；只接受文本和数字，行数设上限。"""
    sheets = req.get('sheets')
    if not isinstance(sheets, list) or not 1 <= len(sheets) <= 8: raise ValueError('导出内容无效')
    out, total = [], 0
    for sh in sheets:
        name = str(sh.get('name') or '').strip()[:31] or f'表{len(out)+1}'
        for ch in '[]:*?/\\': name = name.replace(ch, ' ')
        headers, rows = sh.get('headers') or [], sh.get('rows') or []
        total += len(rows)
        if total > 300000: raise ValueError('导出行数过多，请缩小范围')
        clean = lambda v: ('' if not math.isfinite(v) else v) if isinstance(v, (int, float)) and not isinstance(v, bool) else '' if v is None else str(v)
        out.append((name, [str(h) for h in headers], [[clean(v) for v in r] for r in rows]))
    return out


def matrix(wh, req):
    """省份 × 重量段；edges 为重量段上界（左开右闭），可按 l1/l2/l3/t 过滤。"""
    a, b = _range(req)
    edges = sorted(float(x) for x in req.get('edges') or [0.5, 1, 2, 3, 5, 10])
    if not edges or len(edges) > 40: raise ValueError('重量段数量无效')
    band = 'CASE ' + ' '.join(f'WHEN wcell<={e} THEN {i}' for i, e in enumerate(edges)) + f' ELSE {len(edges)} END'
    where, args = ['day BETWEEN ? AND ?']+_scope(req), [a, b]
    for k in ('t', 'l1', 'l2', 'l3'):
        if req.get(k) is not None: where.append(f'{k}=?'); args.append(req[k])
    with wh.activity():
        c = wh.cursor()
        try:
            cube = _cube(wh); join, jargs, _, _ = _joins(c, cube, wh, a, b)
            cur = c.execute(f"SELECT prov, {band} AS band, {_sums()} FROM {cube} LEFT JOIN {join} WHERE {' AND '.join(where)} GROUP BY ALL", jargs+args)
            cols = [d[0] for d in cur.description]; rows = cur.fetchall()
        finally: c.close()
    labels = [f'{(edges[i-1] if i else 0):g}-{e:g}' for i, e in enumerate(edges)] + [f'{edges[-1]:g}以上']
    return {'cols': cols, 'rows': [list(r) for r in rows], 'bands': labels}
