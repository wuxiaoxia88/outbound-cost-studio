#!/usr/bin/env python3
"""网点发件盈亏明细同步：按揽收日逐日拉取 ZTO-CLI site-send-profit-v2，整天写入一个 Parquet 文件。

只读访问平台；不写成本库，分析层用 read_parquet 读取。凭据只在 232 本机读取。
"""
import argparse
import datetime as dt
from decimal import Decimal, InvalidOperation
import http.client
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.daily_sync import HTTP, SHANGHAI, SyncError, atomic_json, now, process_lock

COLUMNS = json.loads(Path(__file__).with_name('profit_columns.json').read_text())
IGNORED = {'totalBillCount'}            # 明细里恒为空
ADAPTER = '/api/data/site-send-profit-v2/'
SITE_ID = 2325                          # 温州瑞安二部（siteCode 57731）
PAGE = 5000
RECENT = 7                              # 每天复拉最近 7 天（截至 T-3）
LAG = 3                                 # 总部盈亏计算周期 T-3：T-2 之后的日期不拉
MONTH_START_DAYS = 5                    # 每月 1~5 日补拉上月整月（等包月费）
POLICY_RECALC_DAYS = (8, 11)            # 平台次月 10 日左右回算上月政策（日结 90%，回算补齐 10%）：8~10 日补拉一遍，11~12 日回算后再补拉一遍
POLICY_RECALC_END = 12
COUNT_TOLERANCE = (50, Decimal('0.001'))   # 月票数差：≤50 票且 ≤0.1%（平台后补件）
PER_BILL_TOLERANCE = Decimal('0.001')      # 金额差摊到每票 ≤0.001 元视为不影响成本
SUMS = ('totalIncome', 'totalCost', 'totalProfit', 'zcByFee', 'policyFee', 'transitFeeCost', 'deliveryFeeCost')
SUM_SQL = ', '.join(f'sum("{k}")::VARCHAR' for k in SUMS)
RETRIES = 3


class Platform:
    """ZTO-CLI 只读调用；金额保持字符串原样，避免浮点误差。"""
    def __init__(self, http, site=SITE_ID, sleep=time.sleep):
        self.http, self.site, self.sleep = http, site, sleep

    def call(self, endpoint, body, timeout=600):
        req = urllib.request.Request(self.http.url+ADAPTER+endpoint, data=json.dumps({'siteId': self.site, **body}).encode(),
                                     headers={**self.http.headers, 'Content-Type': 'application/json'})
        for attempt in range(RETRIES):
            try:
                with self.http.opener.open(req, timeout=timeout) as r:
                    result = json.loads(r.read(), parse_float=str, parse_int=str)
                break
            except urllib.error.HTTPError as ex:
                if ex.code < 500 or attempt == RETRIES-1: raise SyncError(f'盈亏接口 HTTP {ex.code}') from None
            except (OSError, ValueError, http.client.HTTPException):
                if attempt == RETRIES-1: raise SyncError('盈亏接口无响应') from None
            self.sleep(10*(attempt+1))      # 只读请求，重试安全
        if not isinstance(result, dict) or str(result.get('code')) not in ('200', '0') or not isinstance(result.get('data'), dict):
            raise SyncError('盈亏接口返回失败（详细原因请在 ZTO-CLI 日志核对）')
        return result['data']

    def pages(self, day, mode):
        body = {'startDay': f'{day} 00:00:00', 'endDay': f'{day} 23:59:59', 'billDateType': 1, 'byShareModel': mode, 'pageSize': PAGE}
        page = 1
        while True:
            rows = self.call('detail', {**body, 'currentPage': page}).get('list') or []
            yield rows
            if len(rows) < PAGE: return
            page += 1

    def summary(self, start, end, date_type):
        rows = self.call('summary', {'startDay': f'{start} 00:00:00', 'endDay': f'{end} 23:59:59', 'dateType': date_type,
                                     'billDateType': 1, 'byShareModel': 2, 'pageSize': 50}).get('list') or []
        return rows[0] if rows else None

    def by_account_user(self, start, end):
        """平台「结算对象毛利」：只含本网点的件，不含包月费；totalRow 无效，翻到不足一页为止。"""
        out, page = [], 1
        while True:
            rows = self.call('by-account-user', {'startDay': f'{start} 00:00:00', 'endDay': f'{end} 23:59:59', 'billDateType': 1,
                                                 'byShareModel': 2, 'currentPage': page, 'pageSize': PAGE}).get('list') or []
            out += rows
            if len(rows) < PAGE: return out
            page += 1


def sql_str(path): return "'"+str(path).replace("'", "''")+"'"


def dec(v):
    try: return Decimal(str(v)) if v not in (None, '') else Decimal(0)
    except InvalidOperation: return Decimal(0)


def fetch_day(platform, day, work):
    """两遍拉取写 NDJSON：按票数分摊全字段，按流向重量段只留包月费。返回统计。"""
    main, flow = work/'main.ndjson', work/'flow.ndjson'
    seen, keys, pages = set(), set(), 0
    with main.open('w') as f:
        for rows in platform.pages(day, 2):
            pages += 1
            for r in rows:
                keys.update(r); seen.add(r.get('billCode'))
                f.write(json.dumps(r, ensure_ascii=False)+'\n')
    flow_n = 0
    with flow.open('w') as f:
        for rows in platform.pages(day, 1):
            for r in rows:
                flow_n += 1; f.write(json.dumps({'billCode': r.get('billCode'), 'zcByFee': r.get('zcByFee')})+'\n')
    return {'pages': pages, 'flowRows': flow_n, 'uniqueBills': len(seen - {None}),
            'addedColumns': sorted(keys-set(COLUMNS)-IGNORED), 'missingColumns': sorted(set(COLUMNS)-keys) if keys else []}


def build_parquet(day, work, target):
    """NDJSON → 带类型的 Parquet；类型转换失败、日期不符或单号重复都拒绝写入。返回行数和合计。"""
    import duckdb
    con = duckdb.connect()
    try:
        main, flow = str(work/'main.ndjson'), str(work/'flow.ndjson')
        cols = {k: 'VARCHAR' for k in COLUMNS}
        con.execute(f"CREATE TEMP TABLE m AS SELECT * FROM read_json({sql_str(main)}, format='newline_delimited', columns={cols!r})") \
            if os.path.getsize(main) else con.execute('CREATE TEMP TABLE m AS SELECT '+','.join(f'NULL::VARCHAR AS "{k}"' for k in COLUMNS)+' LIMIT 0')
        con.execute(f"CREATE TEMP TABLE f AS SELECT * FROM read_json({sql_str(flow)}, format='newline_delimited', columns={{'billCode':'VARCHAR','zcByFee':'VARCHAR'}})") \
            if os.path.getsize(flow) else con.execute('CREATE TEMP TABLE f(billCode VARCHAR, zcByFee VARCHAR)')
        def cast(k, t, q=''):
            return f'TRY_CAST(NULLIF({q}"{k}",\'\') AS {t})' if t != 'VARCHAR' else f'{q}"{k}"'
        bad = [k for k, t in COLUMNS.items() if t != 'VARCHAR' and
               con.execute(f'SELECT count(*) FROM m WHERE NULLIF("{k}",\'\') IS NOT NULL AND {cast(k, t)} IS NULL').fetchone()[0]]
        if bad: raise SyncError('字段类型不符：'+'、'.join(bad[:5]))
        n, uniq, other_day = con.execute("SELECT count(*), count(DISTINCT billCode), count(*) FILTER (WHERE TRY_CAST(billDate AS DATE) IS DISTINCT FROM ?::DATE) FROM m", [day]).fetchone()
        if n != uniq: raise SyncError(f'明细运单号重复 {n-uniq} 条')
        if other_day: raise SyncError(f'明细含 {other_day} 条非 {day} 揽收的运单')
        fn, fu, missing = con.execute('SELECT count(*), count(DISTINCT billCode), (SELECT count(*) FROM m WHERE billCode NOT IN (SELECT billCode FROM f)) FROM f').fetchone()
        if fn != fu: raise SyncError(f'流向重量段口径运单号重复 {fn-fu} 条')
        select = ', '.join(f'{cast(k, t, "m.")} AS "{k}"' for k, t in COLUMNS.items())
        tmp = target.with_name(target.name+'.tmp')
        target.parent.mkdir(parents=True, exist_ok=True)
        con.execute(f"""COPY (SELECT {select}, TRY_CAST(NULLIF(f.zcByFee,'') AS DECIMAL(18,4)) AS zcByFeeFlow
                         FROM m LEFT JOIN f USING (billCode) ORDER BY billCode)
                        TO {sql_str(tmp)} (FORMAT PARQUET, COMPRESSION ZSTD)""")
        sums = con.execute(f"SELECT {SUM_SQL}, sum(zcByFeeFlow)::VARCHAR FROM read_parquet({sql_str(tmp)})").fetchone()
        os.replace(tmp, target)
        return {'rows': n, 'flowMissing': missing, 'sums': dict(zip(SUMS+('zcByFeeFlow',), (s or '0' for s in sums)))}
    finally: con.close()


def reconcile(detail, summary):
    """与平台汇总比对（不阻塞）：汇总不含包月费，成本/利润按扣除包月费后比较。"""
    if not summary: return {'summary': None}
    s, z = detail['sums'], dec(detail['sums']['zcByFee'])
    gap = {'count': detail['rows']-int(dec(summary.get('totalBillCount'))),
           'income': dec(s['totalIncome'])-dec(summary.get('totalIncome')),
           'costExZc': dec(s['totalCost'])-z-dec(summary.get('totalCost')),
           'profitExZc': dec(s['totalProfit'])+z-dec(summary.get('totalProfit')),
           'policy': dec(s['policyFee'])-dec(summary.get('policyFee'))}
    return {'summary': {k: str(summary.get(k)) for k in ('totalBillCount',)+SUMS}, 'gap': {k: str(v) for k, v in gap.items()}}


class Journal:
    def __init__(self, home):
        import duckdb
        home.mkdir(parents=True, exist_ok=True)
        self.home, self.con = home, duckdb.connect(str(home/'profit_sync.duckdb'))
        self.con.execute('CREATE TABLE IF NOT EXISTS days(day DATE PRIMARY KEY, updated VARCHAR, status VARCHAR, payload VARCHAR)')
        self.con.execute('CREATE TABLE IF NOT EXISTS runs(id VARCHAR PRIMARY KEY, started VARCHAR, finished VARCHAR, status VARCHAR, summary VARCHAR)')

    def get(self, day):
        r = self.con.execute('SELECT payload FROM days WHERE day=?', [day]).fetchone()
        return json.loads(r[0]) if r else {}

    def save(self, day, record):
        self.con.execute('INSERT OR REPLACE INTO days VALUES (?,?,?,?)', [day, now(), record['status'], json.dumps(record, ensure_ascii=False, default=str)])

    def start(self, rid):
        self.con.execute('INSERT INTO runs VALUES (?,?,NULL,?,?)', [rid, now(), 'running', '同步进行中'])
        atomic_json(self.home/'profit_latest.json', {'runId': rid, 'started': now(), 'status': 'running'})

    def finish(self, rid, status, summary):
        self.con.execute('UPDATE runs SET finished=?,status=?,summary=? WHERE id=?', [now(), status, summary, rid])
        atomic_json(self.home/'profit_latest.json', {'runId': rid, 'finished': now(), 'status': status, 'summary': summary})

    def close(self): self.con.close()


def day_path(home, day): return home/'detail'/f'{day:%Y}'/f'{day:%m}'/f'{day}.parquet'


def plan_days(journal, today, start=None, end=None):
    """显式范围原样返回；否则截至 T-3 的最近 7 天 + 上月补拉：1~5 日补拉本月 1 日前拉取的上月日期，
    8~10 日补拉本月 8 日前拉取的、11~12 日补拉本月 11 日前拉取的上月日期（政策回算）。"""
    if start: return [start+dt.timedelta(days=i) for i in range((end-start).days+1)]
    latest = today-dt.timedelta(days=LAG)
    days = [latest-dt.timedelta(days=i) for i in range(RECENT)][::-1]
    first_pass, second_pass = POLICY_RECALC_DAYS
    cutoff = today.replace(day=1) if today.day <= MONTH_START_DAYS else \
        today.replace(day=second_pass) if second_pass <= today.day <= POLICY_RECALC_END else \
        today.replace(day=first_pass) if first_pass <= today.day < second_pass else None
    if cutoff:
        first = today.replace(day=1); prev = (first-dt.timedelta(days=1)).replace(day=1)
        for i in range((first-prev).days):
            d = prev+dt.timedelta(days=i)
            if d not in days and (journal.get(d).get('fetchedAt') or '') < cutoff.isoformat(): days.append(d)
    return days


def process_day(platform, home, day, journal):
    t = time.monotonic(); record = {'status': 'running', 'day': str(day)}
    with tempfile.TemporaryDirectory(dir=home, prefix='.work-') as w:
        stats = fetch_day(platform, day, Path(w))
        built = build_parquet(day, Path(w), day_path(home, day))
    record.update(**stats, **built, status='done', fetchedAt=now(), seconds=round(time.monotonic()-t))
    try: record.update(reconcile(built, platform.summary(day, day, 1)))
    except SyncError as ex: record['summaryError'] = str(ex)
    journal.save(day, record)
    return record


def describe(day, r):
    if r['status'] != 'done': return f"{day:%m-%d} 失败：{r.get('error')}"
    s = f"{day:%m-%d} {r['rows']:,} 票"
    g = (r.get('gap') or {})
    if g: s += f"（与汇总差 票{g['count']} 收入{dec(g['income']):.2f} 成本{dec(g['costExZc']):.2f}）"
    if r.get('addedColumns') or r.get('missingColumns'): s += f" 字段变化 +{r.get('addedColumns')} -{r.get('missingColumns')}"
    return s


def run(args, today=None, platform=None):
    home = Path(args.home).expanduser()
    today = today or dt.datetime.now(SHANGHAI).date()
    start = dt.date.fromisoformat(args.start) if args.start else None
    end = dt.date.fromisoformat(args.end) if args.end else (start and today-dt.timedelta(days=LAG))
    if start and (end < start or end > today-dt.timedelta(days=LAG)): raise SyncError(f'日期范围无效（结束日最晚 T-{LAG}，总部盈亏按 T-{LAG} 计算）')
    with process_lock(home):
        if platform is None:
            key = json.loads(Path(args.key_file).expanduser().read_text())['apiKey']
            platform = Platform(HTTP(args.zto_url, {'X-API-Key': key}))
        journal = Journal(home); rid = uuid.uuid4().hex; journal.start(rid)
        began = time.monotonic(); lines = []; failed = deferred = 0
        try:
            days = plan_days(journal, today, start, end)
            for i, day in enumerate(days):
                if args.budget and time.monotonic()-began >= args.budget*60:
                    deferred = len(days)-i; break
                try: r = process_day(platform, home, day, journal)
                except Exception as ex:
                    failed += 1
                    r = {'status': 'failed', 'day': str(day), 'error': str(ex) if isinstance(ex, SyncError) else f'处理异常 {type(ex).__name__}'}
                    journal.save(day, {**journal.get(day), **r})   # 保留上次成功的 fetchedAt，月初补拉会再试
                lines.append(describe(day, r)); print(lines[-1], flush=True)
            summary = '盈亏同步 '+'；'.join(lines)+(f'；超出时间预算，{deferred} 天下轮继续' if deferred else '')+f'；用时 {round((time.monotonic()-began)/60)} 分钟'
            if getattr(args, 'zl', False) and not start:     # 直链结算同步（失败不影响盈亏同步结果，写进摘要）
                from scripts import zl_sync
                try: summary += '；'+zl_sync.sync(home/'zl', today)
                except Exception as ex: summary += '；直链结算同步失败：'+(str(ex) if isinstance(ex, SyncError) else type(ex).__name__)
                print(summary.rsplit('；', 1)[-1], flush=True)
            journal.finish(rid, 'failed' if failed else 'done', summary)
            notify_cost(getattr(args, 'cost_url', None))
            print(summary)
            return 1 if failed else 0
        except BaseException:
            journal.finish(rid, 'failed', '同步中断'); raise
        finally: journal.close()


def notify_cost(url):
    """通知成本服务后台重算客户利润立方体；服务未启动或旧版本时忽略。"""
    if not url: return
    try:
        cost = HTTP(url); cost.headers['X-App-Token'] = cost.call('/api/bootstrap')['token']
        cost.call('/api/v2/profit/refresh', {})
    except Exception: pass


# 结算对象核对：本地字段表达式（只取本网点的件、扣包月费）↔ 平台字段（平台把退件费从增值成本拆到 returnBillFeeCostOne）
CUSTOMER_FIELDS = [('收入', 'totalIncome', ('totalIncome',)), ('成本（不含包月费）', 'totalCost-coalesce(zcByFee,0)', ('totalCost',)),
                   ('中转费（不含包月费）', 'transitFeeCost-coalesce(zcByFee,0)', ('transitFeeCost',)), ('派费', 'deliveryFeeCost', ('deliveryFeeCost',)),
                   ('面单成本', 'buyBillFeeCost', ('buyBillFeeCost',)), ('面单政策', 'billFineFeePolicy', ('billFineFeePolicyOne',)),
                   ('中转政策', 'transitFeePolicy', ('transitFeePolicyOne',)), ('增值成本（含退件费）', 'valueAddedFeeCost', ('valueAddedFeeCost', 'returnBillFeeCostOne')),
                   ('利润（不含包月费）', 'totalProfit+coalesce(zcByFee,0)', ('totalProfit',))]
CUSTOMER_COUNT_TOLERANCE = (5, Decimal('0.001'))      # 平台汇总滞后的后补件：≤5 票或 ≤0.1%
PLATFORM_SCOPE = "businessType='本网点的件' AND coalesce(sendStatus,'')<>'未发货'"   # 平台「结算对象毛利」的统计范围


def customer_check(local, plat):
    """逐结算对象比较：票数差在容差内；各金额总额差摊到每票 ≤ 0.001 元。"""
    rows = []
    for key in sorted(set(local) | set(plat), key=lambda k: -max(int(dec((local.get(k) or {}).get('n'))), int(dec((plat.get(k) or {}).get('totalBillCount'))))):
        a, b = local.get(key), plat.get(key)
        if not a or not b: rows.append({'key': key, 'n': int(dec((a or {}).get('n'))), 'pn': int(dec((b or {}).get('totalBillCount'))), 'missing': '平台' if not b else '本地', 'ok': False, 'items': []}); continue
        n, pn = dec(a['n']), dec(b['totalBillCount']); dn = n-pn
        ok = abs(dn) <= max(CUSTOMER_COUNT_TOLERANCE[0], pn*CUSTOMER_COUNT_TOLERANCE[1]); items = []
        for name, _, pf in CUSTOMER_FIELDS:
            lv, pv = dec(a[name]), sum((dec(b.get(f)) for f in pf), Decimal(0))
            unit = (lv-pv)/max(n, Decimal(1)); good = abs(lv-pv) <= Decimal('0.01') or abs(unit) <= PER_BILL_TOLERANCE
            ok &= good; items.append((name, lv, pv, unit, good))
        rows.append({'key': key, 'n': int(n), 'pn': int(pn), 'ok': ok, 'items': items})
    return rows


def customer_report(args, platform=None):
    """按月逐结算对象与平台「结算对象毛利」核对，输出 Markdown（reports/YYYY-MM-customers.md）。"""
    import duckdb
    home = Path(args.home).expanduser(); month = dt.date.fromisoformat(args.month+'-01')
    last = (month+dt.timedelta(days=32)).replace(day=1)-dt.timedelta(days=1)
    files = sorted((home/'detail'/f'{month:%Y}'/f'{month:%m}').glob('*.parquet'))
    if not files: raise SyncError('本月尚无盈亏明细')
    if platform is None:
        key = json.loads(Path(args.key_file).expanduser().read_text())['apiKey']
        platform = Platform(HTTP(args.zto_url, {'X-API-Key': key}))
    con = duckdb.connect()
    try:
        cur = con.execute(f"""SELECT coalesce(accountUserTypeStr,'') t, coalesce(accountUserName,'') u, count(*)::VARCHAR n,
              {', '.join(f'sum({e})::VARCHAR AS "{name}"' for name, e, _ in CUSTOMER_FIELDS)}
              FROM read_parquet([{', '.join(sql_str(f) for f in files)}]) WHERE {PLATFORM_SCOPE} GROUP BY ALL""")
        cols = [d[0] for d in cur.description]; local = {(r[0], r[1]): dict(zip(cols, r)) for r in cur.fetchall()}
        scope = con.execute(f"SELECT coalesce(businessType,'（空）'), count(*) FROM read_parquet([{', '.join(sql_str(f) for f in files)}]) GROUP BY 1 ORDER BY 2 DESC").fetchall()
    finally: con.close()
    plat = {(x.get('accountUserTypeStr') or '', '' if x.get('accountUserName') in (None, '-') else x['accountUserName']): x   # 平台无对象写作 -
            for x in platform.by_account_user(month, last)}
    rows = customer_check(local, plat); bad = [r for r in rows if not r['ok']]
    out = [f'# 结算对象核对 {month:%Y-%m}', '', f'- 本地日文件 {len(files)} 天；平台结算对象 {len(plat)} 个；生成 {now()[:19]}',
           '- 口径：平台「结算对象毛利」只含**本网点的件、已发货**，不含包月费；本地取同样范围，成本、中转费、利润扣除包月费后比较；平台把退件费从增值成本拆出，合并后比较。',
           '- 本地明细按件类型：' + '、'.join(f'{k} {v:,}' for k, v in scope),
           f'- 判定：每个结算对象票数差 ≤ {CUSTOMER_COUNT_TOLERANCE[0]} 票或 ≤ 0.1%，各金额差额摊到每票 ≤ {PER_BILL_TOLERANCE} 元（或总差 ≤ 0.01 元）。', '',
           f'**结论：{len(rows)-len(bad)}/{len(rows)} 个结算对象通过**' + ('' if not bad else f'；未通过：' + '、'.join(f'{r["key"][1]}' for r in bad[:20])), '',
           '| 类型 | 结算对象 | 本地票数 | 平台票数 | 最大单票差（元） | 结论 |', '|---|---|---:|---:|---:|---|']
    for r in rows:
        worst = max(r['items'], key=lambda i: abs(i[3]), default=None)
        out.append(f'| {r["key"][0]} | {r["key"][1]} | {r["n"]:,} | {r["pn"]:,} | ' + (f'{worst[3]:+.5f}（{worst[0]}）' if worst else '—') +
                   f' | {"✓" if r["ok"] else "✗ 仅" + ("本地" if r.get("missing") == "平台" else "平台") + "有" if r.get("missing") else "✗"} |')
    for r in [x for x in rows if x['items']][:3] + [x for x in bad if x['items']]:
        out += ['', f'## {"✗ " if not r["ok"] else ""}{r["key"][1]}（{r["key"][0]}，本地 {r["n"]:,} 票，平台 {r["pn"]:,} 票）', '', '| 项目 | 本地 | 平台 | 差额摊到每票 | 结论 |', '|---|---:|---:|---:|---|']
        out += [f'| {name} | {lv:,.2f} | {pv:,.2f} | {unit:+.5f} | {"✓" if good else "✗"} |' for name, lv, pv, unit, good in r['items']]
    text = '\n'.join(out)+'\n'
    target = home/'reports'/f'{month:%Y-%m}-customers.md'; target.parent.mkdir(parents=True, exist_ok=True); target.write_text(text)
    print(text); return 0 if not bad else 1


def month_report(args, platform=None):
    """按月汇总本地明细，与平台月汇总对比，输出 Markdown。"""
    import duckdb
    home = Path(args.home).expanduser(); month = dt.date.fromisoformat(args.month+'-01')
    nxt = (month+dt.timedelta(days=32)).replace(day=1); last = nxt-dt.timedelta(days=1)
    files = sorted((home/'detail'/f'{month:%Y}'/f'{month:%m}').glob('*.parquet'))
    days = (last-month).days+1
    if platform is None:
        key = json.loads(Path(args.key_file).expanduser().read_text())['apiKey']
        platform = Platform(HTTP(args.zto_url, {'X-API-Key': key}))
    con = duckdb.connect()
    try:
        local = con.execute(f"SELECT count(*), {SUM_SQL}, sum(zcByFeeFlow)::VARCHAR, count(DISTINCT billCode) FROM read_parquet([{', '.join(sql_str(f) for f in files)}])").fetchone() if files else None
    finally: con.close()
    plat = platform.summary(month, last, 2)
    out = [f'# 盈亏明细对账 {month:%Y-%m}', '', f'- 本地日文件 {len(files)}/{days} 天；生成 {now()[:19]}', '']
    if not local or not plat:
        out.append('- 本地或平台数据缺失，无法对账'); text = '\n'.join(out)+'\n'
    else:
        loc = dict(zip(('count',)+SUMS+('zcByFeeFlow', 'unique'), local)); z = dec(loc['zcByFee'])
        rows = [('票数', dec(loc['count']), dec(plat.get('totalBillCount')), None),
                ('收入 totalIncome', dec(loc['totalIncome']), dec(plat.get('totalIncome')), None),
                ('成本 totalCost（不含包月费）', dec(loc['totalCost'])-z, dec(plat.get('totalCost')), None),
                ('利润 totalProfit（不含包月费）', dec(loc['totalProfit'])+z, dec(plat.get('totalProfit')), None),
                ('政策 policyFee', dec(loc['policyFee']), dec(plat.get('policyFee')), None),
                ('派费 deliveryFeeCost', dec(loc['deliveryFeeCost']), dec(plat.get('deliveryFeeCost')), None)]
        n = max(dec(loc['count']), Decimal(1))
        out += ['| 项目 | 本地明细 | 平台月汇总 | 差额 | 每票影响 | 结论 |', '|---|---:|---:|---:|---:|---|']
        ok_all = True
        for name, a, b, _ in rows:
            d = a-b
            if name == '票数':
                ok = abs(d) <= COUNT_TOLERANCE[0] and abs(d) <= n*COUNT_TOLERANCE[1]
                out.append(f'| {name} | {a:,.0f} | {b:,.0f} | {d:,.0f} | — | {"✓" if not d else "✓ 后补件容差内" if ok else "✗"} |')
            else:
                per = d/n; exact = abs(d) <= Decimal('0.01'); ok = exact or abs(per) <= PER_BILL_TOLERANCE
                out.append(f'| {name} | {a:,.2f} | {b:,.2f} | {d:,.2f} | {per:.5f} | {"✓" if exact else "✓ 每票≤0.001元" if ok else "✗"} |')
            ok_all &= ok
        out += ['', f'- 包月费（按票数分摊）{z:,.2f} 元；按流向重量段 {dec(loc["zcByFeeFlow"]):,.2f} 元。平台汇总页不含包月费，成本、利润已扣除后比较。',
                f'- 运单号去重 {int(dec(loc["unique"])):,}，与行数{"一致" if loc["unique"] == loc["count"] else "不一致"}。',
                f'- 判定：金额差摊到每票 ≤ 0.001 元视为不影响成本（政策日结 90%、次月 10 日左右回算补齐，月汇总与明细会有小额差）；票数差 ≤ 50 票且 ≤ 0.1%。',
                *([f'- 注意：上月政策要到本月 {POLICY_RECALC_DAYS[1]}~{POLICY_RECALC_END} 日补拉后才是回算后的数。'] if dt.date.fromisoformat(now()[:10]) < nxt.replace(day=POLICY_RECALC_END+1) else []),
                f'- 结论：{"通过" if ok_all else "存在每票影响超过 0.001 元的差额，需查明"}。']
        text = '\n'.join(out)+'\n'
    target = home/'reports'/f'{month:%Y-%m}.md'; target.parent.mkdir(parents=True, exist_ok=True); target.write_text(text)
    print(text); return 0


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--home', default=os.environ.get('PROFIT_DATA', str(Path.home()/'cost-studio-data'/'profit')))
    p.add_argument('--zto-url', default='http://127.0.0.1:9800')
    p.add_argument('--cost-url', default='http://127.0.0.1:8888', help='同步后通知成本服务重算客户利润；空字符串不通知')
    p.add_argument('--key-file', default=str(Path.home()/'Library/Application Support/zto-cli/server.json'))
    sub = p.add_subparsers(dest='command', required=True)
    go = sub.add_parser('run'); go.add_argument('--from', dest='start'); go.add_argument('--to', dest='end')
    go.add_argument('--budget', type=int, default=50, help='超过多少分钟不再开始新日期；0 不限')
    go.add_argument('--no-zl', dest='zl', action='store_false', help='不同步直链结算（scripts/zl_sync.py）')
    rep = sub.add_parser('report'); rep.add_argument('--month', required=True, help='YYYY-MM')
    cus = sub.add_parser('customers', help='逐结算对象与平台「结算对象毛利」核对'); cus.add_argument('--month', required=True, help='YYYY-MM')
    st = sub.add_parser('status'); st.add_argument('--days', type=int, default=10)
    args = p.parse_args()
    try:
        if args.command == 'run': return run(args)
        if args.command == 'report': return month_report(args)
        if args.command == 'customers': return customer_report(args)
        home = Path(args.home).expanduser()
        if not (home/'profit_sync.duckdb').exists(): print('尚无盈亏同步记录'); return 0
        with process_lock(home):
            j = Journal(home)
            try:
                for d, payload in j.con.execute('SELECT day,payload FROM days ORDER BY day DESC LIMIT ?', [args.days]).fetchall():
                    print(describe(d, json.loads(payload)))
            finally: j.close()
        return 0
    except SyncError as ex:
        print('盈亏同步失败：'+str(ex)); return 1


if __name__ == '__main__': sys.exit(main())
