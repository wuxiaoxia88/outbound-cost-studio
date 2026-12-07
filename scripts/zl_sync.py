#!/usr/bin/env python3
"""直链结算同步：通过 ZTO-CLI 能力目录只读查询门户「对总结算明细」「成本直链账单」，逐票保存直链件、得物件的网点结算金额。

- 对总结算明细（g2g/querySiteInvoiceFeeDetailPage）：取件费直链（字节逆向、微信小店逆向……）与得物（非直链）逐票
  项目、结算状态、网点 / 业务员金额（Before = 结算前预估，After = 结算后实际）。
- 成本直链账单（g2g/pagePgScatteredDirectBill）：散件直链件逐票网点操作费、网点兜底、补贴。
每天：新件按揽收时间拉最近 3 天；状态按账单结算时间增量拉；每周把 120 天内「未计费」的重查一遍。
同一运单以最新查询为准，结算状态只升不降。结果导出 profit/zl/*.parquet 供利润立方体使用。
"""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.daily_sync import SHANGHAI, SyncError, atomic_json, now, process_lock

CLI = os.environ.get('ZTO_CLI_BIN', str(Path.home()/'Applications/ZTO-CLI/zto-cli-macos-x64'))
DETAIL, COST = 'g2g/querySiteInvoiceFeeDetailPage', 'g2g/pagePgScatteredDirectBill'
OWN_SITE = '57731'                      # 温州瑞安二部；下级网点揽的件网点金额转给下级网点
MAX_ROWS = 5000                         # 能力目录单次上限，超出就把时间段对半拆
RECENT = 3                              # 新件：按揽收时间拉最近 3 天
SWEEP_DAYS, SWEEP_EVERY = 120, 7        # 每 7 天把 120 天内「未计费」的重查一遍
AVG_DAYS = 90                           # 估算单价：同项目最近 90 天
RANK = {'已结算': 3, '未结算': 2, '未计费': 1}
FIELDS = ('billCode,directLinkCategoryDesc,customerName,pickUpFeeSettlementStatusDesc,gotTime,ztoBizSettlementTime,'
          'sitePickUpAfterAmount,siteAddedAfterAmount,sitePickUpBeforeAmount,siteAddedBeforeAmount,empPickUpAfterAmount,empPickUpBeforeAmount,'
          'recSiteCode,recSiteName,firstRecFlagDesc')


def default_home(): return Path(os.environ.get('PROFIT_DATA', str(Path.home()/'cost-studio-data'/'profit')))/'zl'


class Cli:
    """ZTO-CLI 能力目录只读查询；超过单次上限时按时间对半拆分。"""
    def __init__(self, binary=CLI, timeout=900, sleep=time.sleep):
        self.binary, self.timeout, self.sleep = binary, timeout, sleep

    def raw(self, cap, params, fields=None):
        cmd = [self.binary, '--json', 'catalog', 'query', cap, '--params', json.dumps(params, ensure_ascii=False), '--max-rows', str(MAX_ROWS)]
        if fields: cmd += ['--fields', fields]
        for attempt in range(3):
            try:
                p = subprocess.run(cmd, capture_output=True, text=True, timeout=self.timeout)
                d = json.loads(p.stdout) if p.stdout.strip() else None
            except (OSError, subprocess.TimeoutExpired, ValueError): d = None
            if isinstance(d, dict) and isinstance(d.get('rows'), list): return d
            msg = (d or {}).get('message') if isinstance(d, dict) else None
            if msg and 'PARAM' in msg: raise SyncError(f'直链结算查询参数错误：{msg}')
            if attempt < 2: self.sleep(15*(attempt+1))
        raise SyncError(f'直链结算查询失败（{cap}）：{msg or "ZTO-CLI 无有效返回，可能需要重新登录或 catalog refresh"}')

    def query(self, cap, base, start, end, keys, fields=None):
        """[start, end] 两个 datetime；keys = (开始字段, 结束字段)。"""
        d = self.raw(cap, {**base, keys[0]: f'{start:%Y-%m-%d %H:%M:%S}', keys[1]: f'{end:%Y-%m-%d %H:%M:%S}', 'pageSize': 1000}, fields)
        if not d.get('truncated') and len(d['rows']) >= int(d.get('total') or 0): return d['rows']
        if end-start <= dt.timedelta(minutes=10): raise SyncError(f'直链结算 {start} 起 10 分钟内超过 {MAX_ROWS} 票，无法拆分')
        mid = start+(end-start)/2; mid = mid.replace(microsecond=0)
        return self.query(cap, base, start, mid, keys, fields)+self.query(cap, base, mid+dt.timedelta(seconds=1), end, keys, fields)


def f(v):
    try: return float(v or 0)
    except (TypeError, ValueError): return 0.0


def settle_row(r, fetched):
    return (r['billCode'], (r.get('gotTime') or '')[:10] or None, r.get('ztoBizSettlementTime'), r.get('directLinkCategoryDesc') or '',
            r.get('customerName') or '', r.get('pickUpFeeSettlementStatusDesc') or '', RANK.get(r.get('pickUpFeeSettlementStatusDesc'), 0),
            f(r.get('sitePickUpBeforeAmount'))+f(r.get('siteAddedBeforeAmount')), f(r.get('sitePickUpAfterAmount'))+f(r.get('siteAddedAfterAmount')),
            f(r.get('empPickUpBeforeAmount')), f(r.get('empPickUpAfterAmount')), str(r.get('recSiteCode') or ''), r.get('recSiteName') or '',
            r.get('firstRecFlagDesc') or '', fetched)


def cost_row(r, fetched):
    st = r.get('siteOpFeeBalanceStatusDesc') or ''
    return (r['billCode'], (r.get('recDate') or '')[:10] or None, st, 3 if st == '结算完成' else 2, f(r.get('siteOpFeeForSite')), f(r.get('empCostFeeForSite')),
            f(r.get('sitePickUpSubsidy')), f(r.get('empCostFeeForEmp')), fetched)


class Store:
    def __init__(self, home):
        import duckdb
        home.mkdir(parents=True, exist_ok=True)
        self.home, self.con = home, duckdb.connect(str(home/'zl.duckdb'))
        self.con.execute("""CREATE TABLE IF NOT EXISTS settle(billCode VARCHAR PRIMARY KEY, got DATE, settled VARCHAR, cat VARCHAR, proj VARCHAR, st VARCHAR, rk INT,
            site_b DOUBLE, site_a DOUBLE, emp_b DOUBLE, emp_a DOUBLE, rec_code VARCHAR, rec_site VARCHAR, first VARCHAR, fetched VARCHAR)""")
        self.con.execute("""CREATE TABLE IF NOT EXISTS cost(billCode VARCHAR PRIMARY KEY, rec DATE, st VARCHAR, rk INT, op DOUBLE, bd DOUBLE, sub DOUBLE, emp DOUBLE, fetched VARCHAR)""")
        self.con.execute('CREATE TABLE IF NOT EXISTS state(k VARCHAR PRIMARY KEY, v VARCHAR)')
        self.con.execute('CREATE TABLE IF NOT EXISTS runs(id VARCHAR PRIMARY KEY, started VARCHAR, finished VARCHAR, status VARCHAR, summary VARCHAR)')

    def get(self, k):
        r = self.con.execute('SELECT v FROM state WHERE k=?', [k]).fetchone()
        return r[0] if r else None

    def put(self, k, v): self.con.execute('INSERT OR REPLACE INTO state VALUES (?,?)', [k, str(v)])

    def upsert(self, table, rows):
        """结算状态只升不降：新行状态不低于旧行才覆盖。返回 (新增, 更新)。"""
        if not rows: return 0, 0
        latest = {}
        for r in rows:
            if r[0] not in latest or r[6 if table == 'settle' else 3] >= latest[r[0]][6 if table == 'settle' else 3]: latest[r[0]] = r
        rows = list(latest.values())
        c = self.con
        c.execute(f'CREATE OR REPLACE TEMP TABLE stage AS SELECT * FROM {table} LIMIT 0')
        cols = c.execute(f'DESCRIBE {table}').fetchall()           # 逐行 executemany 很慢：先写临时 JSON 行再整体读入
        with tempfile.NamedTemporaryFile('w', suffix='.jsonl', dir=self.home, delete=False) as fh:
            for r in rows: fh.write(json.dumps(dict(zip((x[0] for x in cols), r)), ensure_ascii=False, default=str)+'\n')
        try:
            spec = '{' + ', '.join(f"'{x[0]}': '{x[1]}'" for x in cols) + '}'
            c.execute(f"INSERT INTO stage SELECT * FROM read_json('{fh.name}', format='newline_delimited', columns={spec})")
        finally: os.unlink(fh.name)
        new = c.execute(f'SELECT count(*) FROM stage WHERE billCode NOT IN (SELECT billCode FROM {table})').fetchone()[0]
        upd = c.execute(f'SELECT count(*) FROM stage s JOIN {table} t USING(billCode) WHERE s.rk>=t.rk').fetchone()[0]
        c.execute(f'DELETE FROM {table} WHERE billCode IN (SELECT s.billCode FROM stage s JOIN {table} t USING(billCode) WHERE s.rk>=t.rk)')
        c.execute(f'INSERT INTO {table} SELECT * FROM stage WHERE billCode NOT IN (SELECT billCode FROM {table})')
        return new, upd

    def close(self): self.con.close()


def _days(a, b): return [a+dt.timedelta(days=i) for i in range((b-a).days+1)]
def _start(d): return dt.datetime.combine(d, dt.time(0, 0, 0))
def _end(d): return dt.datetime.combine(d, dt.time(23, 59, 59))


def fetch(cli, store, today, start=None, end=None):
    """拉取并入库，返回统计行。start/end 给出时按揽收日回填该范围（含成本直链）。"""
    t = now(); stats = {'settleNew': 0, 'settleUpd': 0, 'costNew': 0, 'costUpd': 0, 'queries': []}
    def put(table, rows, label):
        a, b = store.upsert(table, [(settle_row if table == 'settle' else cost_row)(r, t) for r in rows])
        stats['settleNew' if table == 'settle' else 'costNew'] += a; stats['settleUpd' if table == 'settle' else 'costUpd'] += b
        stats['queries'].append(f'{label} {len(rows):,}')
    if start:
        for d in _days(start, end):
            put('settle', cli.query(DETAIL, {'timeType': 'GOT'}, _start(d), _end(d), ('startTime', 'endTime'), FIELDS), f'{d:%m-%d} 揽收')
        m = start
        while m <= end:
            last = min(end, (m.replace(day=28)+dt.timedelta(days=4)).replace(day=1)-dt.timedelta(days=1))
            put('cost', cli.query(COST, {'recSiteId': 2325, 'recSiteCode': OWN_SITE, 'source': 'site'}, _start(m), _end(last), ('recDateStart', 'recDateEnd')), f'{m:%m} 成本直链')
            m = last+dt.timedelta(days=1)
        return stats
    y = today-dt.timedelta(days=1)
    for d in _days(today-dt.timedelta(days=RECENT), y):
        put('settle', cli.query(DETAIL, {'timeType': 'GOT'}, _start(d), _end(d), ('startTime', 'endTime'), FIELDS), f'{d:%m-%d} 揽收')
    since = dt.date.fromisoformat(store.get('settleTo') or str(today-dt.timedelta(days=2)))
    since = max(since, today-dt.timedelta(days=30))
    for d in _days(since, today):                     # 账单结算时间：上次同步那天起到今天（含今天已结算的）
        put('settle', cli.query(DETAIL, {'timeType': 'SETTLE'}, _start(d), _end(d), ('startTime', 'endTime'), FIELDS), f'{d:%m-%d} 结算')
    store.put('settleTo', today)
    base = {'recSiteId': 2325, 'recSiteCode': OWN_SITE, 'source': 'site'}
    put('cost', cli.query(COST, base, _start(today-dt.timedelta(days=7)), _end(y), ('recDateStart', 'recDateEnd')), '成本直链 揽件')
    csince = dt.date.fromisoformat(store.get('costTo') or str(today-dt.timedelta(days=2)))
    put('cost', cli.query(COST, base, _start(max(csince, today-dt.timedelta(days=30))), _end(today), ('siteOpFeeBalanceDateStart', 'siteOpFeeBalanceDateEnd')), '成本直链 结算')
    store.put('costTo', today)
    last = store.get('sweep')
    if not last or (today-dt.date.fromisoformat(last)).days >= SWEEP_EVERY:
        a = today-dt.timedelta(days=SWEEP_DAYS)
        while a <= y:
            b = min(y, a+dt.timedelta(days=29))
            put('settle', cli.query(DETAIL, {'timeType': 'GOT', 'pickUpFeeSettlementStatusList': ['CALC_WAIT']}, _start(a), _end(b), ('startTime', 'endTime'), FIELDS), f'{a:%m-%d} 起未计费重查')
            a = b+dt.timedelta(days=1)
        store.put('sweep', today)
    return stats


def export(store, today):
    """导出立方体用的 parquet：逐票网点金额（已结算用实际，未结算用预估，未计费按同项目近 90 天平均估算）、
    件类型平均单价（总部明细里查不到的件用）、按揽收日的指纹（变化的日期才重算立方体）。"""
    c, home = store.con, store.home
    lo = today-dt.timedelta(days=AVG_DAYS)
    c.execute("""CREATE OR REPLACE TEMP VIEW sv AS SELECT *, CASE st WHEN '已结算' THEN site_a WHEN '未结算' THEN site_b END AS amt0 FROM settle""")
    c.execute(f"""CREATE OR REPLACE TEMP VIEW pavg AS SELECT proj, avg(amt0) a FROM sv WHERE amt0 IS NOT NULL AND got>=DATE '{lo}' GROUP BY 1""")
    c.execute(f"""CREATE OR REPLACE TEMP VIEW res AS SELECT billCode, got, cat, proj, st, rec_code='{OWN_SITE}' AS own, rec_site,
              coalesce(amt0, p.a, 0) AS amt, amt0 IS NULL AS est FROM sv LEFT JOIN pavg p USING(proj)""")
    tmp = home/'.settle.parquet'
    c.execute(f"COPY (SELECT * FROM res ORDER BY got) TO '{tmp}' (FORMAT PARQUET, COMPRESSION ZSTD)"); os.replace(tmp, home/'settle.parquet')
    tmp = home/'.cost.parquet'
    c.execute(f"COPY (SELECT billCode, rec AS got, st, op-bd+sub AS amt, op, bd, sub, emp FROM cost ORDER BY rec) TO '{tmp}' (FORMAT PARQUET, COMPRESSION ZSTD)"); os.replace(tmp, home/'cost.parquet')
    avg = {'集团直链件': c.execute(f"SELECT avg(amt) FROM res WHERE cat='取件费直链' AND NOT est AND got>=DATE '{lo}'").fetchone()[0],
           '散件直链件': c.execute(f"SELECT avg(op-bd+sub) FROM cost WHERE rec>=DATE '{lo}'").fetchone()[0]}
    avg = {k: round(v, 4) for k, v in avg.items() if v is not None}
    stamp = {}
    for d, h in c.execute("""SELECT got, md5(string_agg(billCode||'|'||round(amt,4)||'|'||st||'|'||own, ',' ORDER BY billCode)) FROM
            (SELECT billCode, got, amt, st, own::VARCHAR own FROM res UNION ALL SELECT billCode, rec, op-bd+sub, st, 'c' FROM cost) GROUP BY 1""").fetchall():
        if d: stamp[str(d)] = h
    a = hashlib.md5(json.dumps(avg, sort_keys=True).encode()).hexdigest()[:8]
    atomic_json(home/'stamp.json', {'avg': avg, 'avgStamp': a, 'days': stamp, 'exported': now()})
    return avg


def summary_rows(store):
    """数据与设置页：各揽收月份 × 类别的结算进度。"""
    rows = store.con.execute("""SELECT strftime(got,'%Y-%m') m, cat, count(*), count(*) FILTER (WHERE st='已结算'), count(*) FILTER (WHERE st='未结算'),
        count(*) FILTER (WHERE st NOT IN ('已结算','未结算')), round(sum(CASE st WHEN '已结算' THEN site_a WHEN '未结算' THEN site_b ELSE 0 END),2),
        count(*) FILTER (WHERE rec_code<>?)
        FROM settle GROUP BY ALL ORDER BY 1 DESC, 2""", [OWN_SITE]).fetchall()
    cost = store.con.execute("""SELECT strftime(rec,'%Y-%m') m, '成本直链', count(*), count(*) FILTER (WHERE rk=3), count(*) FILTER (WHERE rk<3), 0,
        round(sum(op-bd+sub),2), 0 FROM cost GROUP BY ALL ORDER BY 1 DESC""").fetchall()
    return [[str(x) if i == 0 else x for i, x in enumerate(r)] for r in rows+cost]


def sync(home=None, today=None, cli=None, start=None, end=None):
    """供盈亏同步调用：拉取 → 入库 → 导出。返回一行中文摘要；失败抛 SyncError。"""
    home = home or default_home(); today = today or dt.datetime.now(SHANGHAI).date()
    with process_lock(home):
        store = Store(home); rid = uuid.uuid4().hex; t = time.monotonic()
        store.con.execute('INSERT INTO runs VALUES (?,?,NULL,?,?)', [rid, now(), 'running', '同步进行中'])
        try:
            s = fetch(cli or Cli(), store, today, start, end)
            export(store, today)
            text = (f"直链结算 新增 {s['settleNew']:,} 更新 {s['settleUpd']:,}；成本直链 新增 {s['costNew']:,} 更新 {s['costUpd']:,}；"
                    f"用时 {round(time.monotonic()-t)} 秒")
            store.con.execute('UPDATE runs SET finished=?,status=?,summary=? WHERE id=?', [now(), 'done', text, rid])
            atomic_json(home/'latest.json', {'finished': now(), 'status': 'done', 'summary': text, 'queries': s['queries'], 'months': summary_rows(store)})
            return text
        except BaseException as ex:
            msg = str(ex) if isinstance(ex, SyncError) else f'处理异常 {type(ex).__name__}'
            store.con.execute('UPDATE runs SET finished=?,status=?,summary=? WHERE id=?', [now(), 'failed', msg, rid])
            try:
                prev = json.loads((home/'latest.json').read_text())
            except (OSError, ValueError): prev = {}
            atomic_json(home/'latest.json', {**prev, 'failed': now(), 'status': 'failed', 'error': msg})
            raise
        finally: store.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--home', default=str(default_home()))
    sub = p.add_subparsers(dest='command', required=True)
    go = sub.add_parser('run', help='每日增量；--from/--to 按揽收日回填'); go.add_argument('--from', dest='start'); go.add_argument('--to', dest='end')
    sub.add_parser('status')
    args = p.parse_args(); home = Path(args.home).expanduser()
    try:
        if args.command == 'run':
            a = dt.date.fromisoformat(args.start) if args.start else None
            b = dt.date.fromisoformat(args.end) if args.end else (a and dt.datetime.now(SHANGHAI).date()-dt.timedelta(days=1))
            if a and b < a: raise SyncError('日期范围无效')
            print(sync(home, start=a, end=b)); return 0
        try: print(json.dumps(json.loads((home/'latest.json').read_text()), ensure_ascii=False, indent=1))
        except (OSError, ValueError): print('尚无直链结算同步记录')
        return 0
    except SyncError as ex:
        print('直链结算同步失败：'+str(ex)); return 1


if __name__ == '__main__': sys.exit(main())
