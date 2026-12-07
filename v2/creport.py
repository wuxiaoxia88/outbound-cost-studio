"""单客户利润分析报告（P6 一期）：一个结算对象在按天 / 按月 / 按季度期间的利润、价格、成本结构、重量段、流向，
并与上一期对比。数据全部来自利润立方体（与利润页、客户画像同口径），另取报价核对、画像拆解、闲置费分摊。

客户类型：先看手工指定（profit/ctypes.json），再按名称（含 CK = 窗口客户，K1 / K2 前缀），再按总部结算对象类型
（业务员、下级网点：承包区名单内为承包区，其余为其他下级网点）。2026-12-06 用户确认：带 CK 的业务员工号算窗口客户。
PDF：服务端用无头 Chrome 打开 /creport.html 的打印版生成（Chrome 路径可用环境变量 COST_CHROME 指定）。
"""
import calendar
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from urllib.parse import urlencode

from v2 import profit

TYPES = {'K1': 'K1 预付款充值客户（先充值买单号）', 'K2': 'K2 月结客户（不买单号，网点垫资）', 'CK': 'CK 窗口客户',
         'OT': '其他直营客户', 'SM': '业务员', 'A': '承包区', 'XS': '其他下级网点', 'NO': '无对象', 'DW': '直联分润件（得物）',
         'ZL': '直链分润件（字节逆向、微信小店逆向等，按项目）'}
TYPE_ORDER = ['K1', 'K2', 'CK', 'OT', 'SM', 'DW', 'ZL', 'A', 'XS']           # 类型汇总报告可选的类型（另有 ALL = 全网点）
DEWU = '非关系网点的件'
AREAS = ['瑞安二部薰衣草', '瑞安二部马屿']          # 承包区（2026-12-06 用户确认只有这两个）
CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
SCOPE = "coalesce(biz,'') NOT IN ('集团直链件','散件直链件')"


def _conf_path(wh): return profit.home(wh)/'ctypes.json'


def type_conf(wh):
    try: d = json.loads(_conf_path(wh).read_text())
    except (OSError, ValueError): d = {}
    ov = d.get('overrides') if isinstance(d.get('overrides'), dict) else {}
    areas = d.get('areas') if isinstance(d.get('areas'), list) else AREAS
    al = d.get('aliases') if isinstance(d.get('aliases'), dict) else {}
    return {'overrides': {str(k): v for k, v in ov.items() if v in TYPES}, 'areas': [str(a) for a in areas],
            'aliases': {str(k): [str(x) for x in v if str(x).strip()] for k, v in al.items() if isinstance(v, list)}}


def save_type(wh, req):
    """手工指定（type 为空表示恢复自动）；也可整体替换承包区名单。"""
    conf = type_conf(wh); name = str(req.get('l1') or '').strip()
    if name:
        t = req.get('type') or ''
        if t and (t not in TYPES or t in ('DW', 'ZL')): raise ValueError('客户类型无效')
        if t: conf['overrides'][name] = t
        else: conf['overrides'].pop(name, None)
    if isinstance(req.get('areas'), list): conf['areas'] = [str(a).strip() for a in req['areas'] if str(a).strip()][:50]
    if name and isinstance(req.get('aliases'), list):              # 曾用名：客户改名前的结算对象名称
        al = [str(a).strip() for a in req['aliases'] if str(a).strip() and str(a).strip() != name][:20]
        if al: conf['aliases'][name] = al
        else: conf['aliases'].pop(name, None)
    _write_conf(wh, conf)
    return {**conf, 'types': TYPES}


def _write_conf(wh, conf):
    p = _conf_path(wh); p.parent.mkdir(parents=True, exist_ok=True); tmp = p.with_name(p.name+'.tmp')
    tmp.write_text(json.dumps(conf, ensure_ascii=False)); os.replace(tmp, p)


def names_of(conf, name): return [name] + [a for a in conf['aliases'].get(name, []) if a != name]


def _in(names): return 'l1 IN (' + ','.join(profit.sql_str(n) for n in names) + ')'


def alias_suggest(c, cube, name, a, b, known):
    """按面单账号找曾用名：a~b 期间用过这个客户面单账号、但最近一个月已经没有票的其他结算对象。"""
    rows = c.execute(f"""WITH mine AS (SELECT DISTINCT l3 FROM {cube} WHERE l1=? AND day BETWEEN ? AND ? AND l3<>''),
        lastd AS (SELECT max(day) AS d FROM {cube})
        SELECT l1, sum(n)::BIGINT n, count(DISTINCT l3) AS k, max(day) AS lastday FROM {cube}
        WHERE day BETWEEN ? AND ? AND l1<>? AND l1 NOT IN ('', '-') AND l3 IN (SELECT l3 FROM mine) GROUP BY 1
        HAVING max(day) < (SELECT d FROM lastd) - INTERVAL 20 DAY ORDER BY 2 DESC LIMIT 5""", [name, a, b, a, b, name]).fetchall()
    return [{'name': r[0], 'n': r[1], 'accounts': r[2], 'last': str(r[3])} for r in rows if r[0] not in known]


def _months_back(month, k):
    y, m = int(month[:4]), int(month[5:7]); out = []
    for _ in range(k):
        out.append(f'{y}-{m:02d}'); m -= 1
        if m == 0: y, m = y-1, 12
    return out[::-1]


def reprice_data(wh, req):
    """调价预测：最近 3 个月（截至 month）每月 省 × 0.1kg 的票数、实收、线上成本、线下成本、公共成本；含曾用名。"""
    name = str(req.get('l1') or '').strip()
    if not name: raise ValueError('请选择客户')
    month = str(req.get('month') or '')
    if not re.fullmatch(r'\d{4}-\d{2}', month): raise ValueError('月份格式应为 YYYY-MM')
    months = _months_back(month, 3); a = dt.date.fromisoformat(months[0]+'-01'); y, m = int(month[:4]), int(month[5:])
    b = _month_end(y, m); conf = type_conf(wh); names = names_of(conf, name)
    with wh.activity():
        c = wh.cursor()
        try:
            cube = profit._cube(wh); join, jargs, _, _ = profit._joins(c, cube, wh, a, b)
            rows = c.execute(f"""SELECT strftime(day, '%Y-%m') m, prov, CAST(wcell AS DOUBLE) w, sum(n)::DOUBLE n, sum(inc)::DOUBLE inc, sum(base+bb+zc+pol)::DOUBLE online,
                   {profit.OP_SUM}::DOUBLE op, sum(n*coalesce(r.rate,0))::DOUBLE pub FROM {cube} LEFT JOIN {join}
                   WHERE day BETWEEN ? AND ? AND {_in(names)} AND {SCOPE} GROUP BY ALL""", jargs+[a, b]).fetchall()
            days = dict(c.execute(f"SELECT strftime(day, '%Y-%m'), count(DISTINCT day) FROM {cube} WHERE day BETWEEN ? AND ? GROUP BY 1", [a, b]).fetchall())
            sug = alias_suggest(c, cube, name, a - dt.timedelta(days=92), b, set(names))
        finally: c.close()
    cells = {mm: [] for mm in months}
    for r in rows: cells[r[0]].append(list(r[1:]))
    return {'name': name, 'months': months, 'days': {mm: days.get(mm, 0) for mm in months}, 'cells': cells,
            'aliases': names[1:], 'aliasSuggest': sug}


def classify(name, t, conf):
    """返回 (类型代码, 是否手工指定)。"""
    if name in conf['overrides']: return conf['overrides'][name], True
    n = (name or '').upper()
    if 'CK' in n: return 'CK', False
    if n.startswith('K1'): return 'K1', False
    if n.startswith('K2'): return 'K2', False
    if t == '业务员': return 'SM', False
    if t == '下级网点': return ('A' if name in conf['areas'] else 'XS'), False
    if t == '无对象' or not name: return 'NO', False
    return 'OT', False


def _month_end(y, m): return dt.date(y, m, calendar.monthrange(y, m)[1])


def period(req):
    """kind = day（from/to）、month（YYYY-MM）、quarter（YYYY-Qn）。返回本期、上一期和标签。"""
    kind = req.get('kind') or 'month'
    if kind == 'month':
        m = re.fullmatch(r'(\d{4})-(\d{2})', str(req.get('month') or ''))
        if not m or not 1 <= int(m[2]) <= 12: raise ValueError('月份格式应为 YYYY-MM')
        y, mo = int(m[1]), int(m[2]); a, b = dt.date(y, mo, 1), _month_end(y, mo)
        py, pm = (y, mo-1) if mo > 1 else (y-1, 12); pa, pb = dt.date(py, pm, 1), _month_end(py, pm)
        return {'kind': kind, 'from': a, 'to': b, 'prevFrom': pa, 'prevTo': pb, 'label': f'{y} 年 {mo} 月', 'prevLabel': f'{pm} 月'}
    if kind == 'quarter':
        m = re.fullmatch(r'(\d{4})-Q([1-4])', str(req.get('quarter') or '').upper())
        if not m: raise ValueError('季度格式应为 YYYY-Qn')
        y, q = int(m[1]), int(m[2]); a, b = dt.date(y, 3*q-2, 1), _month_end(y, 3*q)
        py, pq = (y, q-1) if q > 1 else (y-1, 4); pa, pb = dt.date(py, 3*pq-2, 1), _month_end(py, 3*pq)
        return {'kind': kind, 'from': a, 'to': b, 'prevFrom': pa, 'prevTo': pb, 'label': f'{y} 年第 {q} 季度', 'prevLabel': f'{py} 年第 {pq} 季度' if py != y else f'第 {pq} 季度'}
    if kind == 'day':
        a, b = profit._range(req)
        if (b-a).days > 366: raise ValueError('按天最多选一年')
        n = (b-a).days+1; pb = a-dt.timedelta(days=1); pa = pb-dt.timedelta(days=n-1)
        return {'kind': kind, 'from': a, 'to': b, 'prevFrom': pa, 'prevTo': pb, 'label': f'{a} 至 {b}', 'prevLabel': f'{pa} 至 {pb}'}
    raise ValueError('期间类型无效')


def report(wh, req):
    if req.get('job'): batch_progress(req['job'], done=False)
    try: return _report(wh, req)
    finally:
        if req.get('job'): batch_progress(req['job'], done=True)


def _report(wh, req):
    name = str(req.get('l1') or '').strip()
    if not name: raise ValueError('请选择客户')
    p = period(req); a, b, pa, pb = p['from'], p['to'], p['prevFrom'], p['prevTo']
    conf = type_conf(wh); names = names_of(conf, name); IN = _in(names)
    with wh.activity():
        c = wh.cursor()
        try:
            cube = profit._cube(wh)
            join, jargs, pubr, opr = profit._joins(c, cube, wh, pa, b)
            cells = c.execute(f"""SELECT day>=? AS cur, prov, CAST(wcell AS DOUBLE) w, sum(n)::DOUBLE n, sum(inc)::DOUBLE inc, sum(base)::DOUBLE base,
                   sum(bb)::DOUBLE bb, sum(zc)::DOUBLE zc, sum(pol)::DOUBLE pol, {profit.OP_SUM}::DOUBLE op, sum(n*coalesce(r.rate,0))::DOUBLE pub, sum(wt)::DOUBLE wt
                   FROM {cube} LEFT JOIN {join} WHERE day BETWEEN ? AND ? AND {IN} AND {SCOPE} GROUP BY ALL""", [a]+jargs+[pa, b]).fetchall()
            daily = c.execute(f"""SELECT day, sum(n)::DOUBLE, sum(inc)::DOUBLE, sum(base+bb+zc+pol)::DOUBLE+{profit.OP_SUM}::DOUBLE+sum(n*coalesce(r.rate,0))::DOUBLE
                   FROM {cube} LEFT JOIN {join} WHERE day BETWEEN ? AND ? AND {IN} AND {SCOPE} GROUP BY 1 ORDER BY 1""", jargs+[a, b]).fetchall()
            present = c.execute(f"SELECT count(DISTINCT day) FILTER (WHERE day>=?), count(DISTINCT day) FILTER (WHERE day<?), min(day) FILTER (WHERE day>=?), max(day) FILTER (WHERE day>=?) FROM {cube} WHERE day BETWEEN ? AND ?",
                                [a, a, a, a, pa, b]).fetchone()
            t = c.execute(f"SELECT t FROM {cube} WHERE day BETWEEN ? AND ? AND {IN} GROUP BY 1 ORDER BY sum(n) DESC LIMIT 1", [pa, b]).fetchone()
        finally: c.close()
    if not any(r[0] for r in cells): raise ValueError(f'{p["label"]}没有「{name}」的票')
    code, manual = classify(name, t[0] if t else '', conf)
    out = {'name': name, 'accountType': t[0] if t else '', 'type': code, 'typeLabel': TYPES[code], 'typeManual': manual, 'types': TYPES,
           'period': {k: str(v) for k, v in p.items()}, 'days': present[0] or 0, 'prevDays': present[1] or 0,
           'dataFrom': str(present[2]) if present[2] else None, 'dataTo': str(present[3]) if present[3] else None,
           'cols': ['cur', 'prov', 'w', 'n', 'inc', 'base', 'bb', 'zc', 'pol', 'op', 'pub', 'wt'], 'cells': [list(r) for r in cells],
           'daily': [[str(r[0]), r[1], r[2], r[3]] for r in daily], 'pubRates': pubr, 'opRates': opr,
           'items': [x for x in profit.params(wh)['items'] if x.get('enabled')], 'aliases': names[1:]}
    from v2 import profile, policy, quotes
    try:
        pr = profile.profile(wh, {'from': str(a), 'to': str(b), 'biz': 'nodirect', 'zc': 'ticket', 'l1': name})
        out['profile'] = {k: pr.get(k) for k in ('site', 'eff', 'signals', 'cost1', 'inc1', 'base')}
    except Exception as ex: out['profile'] = {'error': str(ex)}
    try:
        q = quotes.customer(wh, {'from': str(a), 'to': str(b), 'l1': name})
        n = sum(x[4] for x in q['cells']); ok = sum(x[5] for x in q['cells'])
        diff = sum((x[6]-x[7])*x[4] for x in q['cells'] if x[7] is not None)
        used = [x['quote'] for x in q['periods'] if x.get('quote')]
        qs = [x for x in q['quotes'] if x['name'] in used] or q['quotes']
        out['quote'] = {'n': n, 'ok': ok, 'diff': diff, 'none': sum(x[4] for x in q['cells'] if x[7] is None),
                        'periods': [{k: x.get(k) for k in ('from', 'to', 'quote', 'n', 'hit')} for x in q['periods']], 'tables': qs[:2]}
    except Exception as ex: out['quote'] = {'error': str(ex)}
    try:
        m = policy.marginal(wh) or {}
        idle = (m.get('idle') or [{}])[0]
        out['idle'] = {'perTicket': idle.get('perTicket') or 0, 'shortfall': idle.get('shortfall'), 'month': m.get('month')}
    except Exception: out['idle'] = {'perTicket': 0}
    try: out['reprice'] = reprice_data(wh, {'l1': name, 'month': str(b)[:7]})
    except Exception as ex: out['reprice'] = {'error': str(ex)}
    try: out['status'] = {k: v for k, v in profit.status(wh).items() if k in ('from', 'to', 'stale')}
    except Exception: out['status'] = {}
    return out


def type_report(wh, req):
    """类型汇总报告：本期和上一期，每个客户 × 省 × 0.1kg（5kg 以上并一格）。得物件（非关系网点的件）单独成「直联分润件（得物）」；
    集团直链件、散件直链件成「直链分润件」，按项目（字节逆向……）当作「客户」列出。曾用名并到现名。type = ALL 时返回全部类型。"""
    tp = str(req.get('type') or 'ALL')
    if tp != 'ALL' and tp not in TYPE_ORDER: raise ValueError('类型无效')
    p = period(req); a, b, pa, pb = p['from'], p['to'], p['prevFrom'], p['prevTo']
    conf = type_conf(wh); alias = {old: new for new, olds in conf['aliases'].items() for old in olds}
    scope = '' if tp in ('ALL', 'ZL') else f'AND {SCOPE}'
    zl = f"biz IN {profit.DIRECT}"
    who = f"CASE WHEN {zl} THEN coalesce(NULLIF(zp,''), '{profit.ZL_UNMATCHED}') ELSE l1 END"
    with wh.activity():
        c = wh.cursor()
        try:
            cube = profit._cube(wh); join, jargs, _, _ = profit._joins(c, cube, wh, pa, b)
            kinds = f"biz={profit.sql_str(DEWU)} AS dw, {zl} AS zl"
            rows = c.execute(f"""SELECT day>=? AS cur, t, {who} AS l1, {kinds}, prov, least(CAST(wcell AS DOUBLE), 5.1) w, sum(n)::DOUBLE n, sum(inc)::DOUBLE inc,
                   sum(base+bb+zc+pol)::DOUBLE online, {profit.OP_SUM}::DOUBLE op, sum(n*coalesce(r.rate,0))::DOUBLE pub, sum(wt)::DOUBLE wt,
                   sum(coalesce(zlt,0))::DOUBLE zlt, sum(coalesce(zle,0))::DOUBLE zle
                   FROM {cube} LEFT JOIN {join} WHERE day BETWEEN ? AND ? {scope} AND ({zl} OR l1 NOT IN ('', '-')) GROUP BY ALL""", [a]+jargs+[pa, b]).fetchall()
            daily = c.execute(f"""SELECT day, t, {who} AS l1, {kinds}, sum(n)::DOUBLE, sum(inc)::DOUBLE, sum(base+bb+zc+pol)::DOUBLE+{profit.OP_SUM}::DOUBLE+sum(n*coalesce(r.rate,0))::DOUBLE
                   FROM {cube} LEFT JOIN {join} WHERE day BETWEEN ? AND ? {scope} AND ({zl} OR l1 NOT IN ('', '-')) GROUP BY ALL""", jargs+[a, b]).fetchall()
            present = c.execute(f"SELECT count(DISTINCT day) FILTER (WHERE day>=?), count(DISTINCT day) FILTER (WHERE day<?) FROM {cube} WHERE day BETWEEN ? AND ?", [a, a, pa, b]).fetchone()
        finally: c.close()
    cache = {}
    def kind(l1, t, dw, z):
        if z: return 'ZL'
        if dw: return 'DW'
        k = (l1, t)
        if k not in cache: cache[k] = classify(l1, t, conf)[0]
        return cache[k]
    out_rows, members, dmap, zinfo = [], {}, {}, {'transfer': 0.0, 'est': 0.0}
    for cur, t, l1, dw, z, prov, w, n, inc, online, op, pub, wt, zlt, zle in rows:
        name = l1 if z else alias.get(l1, l1); k = kind(name, t, dw, z)
        if k == 'NO' or (tp != 'ALL' and k != tp): continue
        out_rows.append([1 if cur else 0, name, k, prov, w, n, inc, online, op, pub, wt])
        if cur:
            members[(name, k)] = members.get((name, k), 0) + n
            zinfo['transfer'] += zlt or 0; zinfo['est'] += zle or 0
    for d, t, l1, dw, z, n, inc, cost in daily:
        name = l1 if z else alias.get(l1, l1); k = kind(name, t, dw, z)
        if k == 'NO' or (tp != 'ALL' and k != tp): continue
        x = dmap.setdefault(str(d), [0, 0, 0]); x[0] += n; x[1] += inc; x[2] += cost
    if not out_rows: raise ValueError(f'{p["label"]}没有{TYPES.get(tp, "全网点")}的票')
    return {'type': tp, 'typeLabel': '全网点（直营、业务员、下级网点、得物与直链分润件）' if tp == 'ALL' else TYPES[tp], 'types': {k: TYPES[k] for k in TYPE_ORDER},
            'period': {k: str(v) for k, v in p.items()}, 'days': present[0] or 0, 'prevDays': present[1] or 0,
            'cols': ['cur', 'l1', 'type', 'prov', 'w', 'n', 'inc', 'online', 'op', 'pub', 'wt'], 'rows': out_rows,
            'daily': sorted([[d, *v] for d, v in dmap.items()]),
            'members': sorted([{'l1': l, 'type': k, 'n': n} for (l, k), n in members.items()], key=lambda x: -x['n']),
            'zl': {'transfer': round(zinfo['transfer'], 2), 'est': int(zinfo['est']), 'sync': zl_status(wh)},
            'items': [x for x in profit.params(wh)['items'] if x.get('enabled')]}


def zl_status(wh):
    """直链结算同步状态（数据与设置页、报告口径说明用）。"""
    try: d = json.loads((profit.home(wh)/'zl'/'latest.json').read_text())
    except (OSError, ValueError): return None
    return {k: d.get(k) for k in ('finished', 'failed', 'status', 'summary', 'error', 'months')}


def _chrome():
    for p in [os.environ.get('COST_CHROME')] + CHROME:
        if p and os.path.exists(p): return p
    return shutil.which('google-chrome') or shutil.which('chromium')


def warm_target(wh):
    """预热用的报告：最近一个月票数最多的客户（不含直链件）。没有数据时返回 None。"""
    with wh.activity():
        c = wh.cursor()
        try:
            cube = profit._cube(wh)
            m = c.execute(f"SELECT strftime(max(day), '%Y-%m') FROM {cube}").fetchone()[0]
            if not m: return None
            r = c.execute(f"""SELECT l1 FROM {cube} WHERE strftime(day, '%Y-%m')=? AND l1 NOT IN ('', '-') AND {SCOPE}
                              GROUP BY 1 ORDER BY sum(n) DESC LIMIT 1""", [m]).fetchone()
        finally: c.close()
    return {'l1': r[0], 'kind': 'month', 'month': m, 'map': 'geo'} if r else None


def warm(wh=None, port=None, delay=5):
    """服务启动后在后台真实生成一份客户报告 PDF（Chrome、地图、数据库缓存都热起来），避免重启后第一份 PDF 要等一分钟。
    失败不影响服务；没有数据时退回只预热 Chrome。"""
    exe = _chrome()
    if not exe: return
    time.sleep(delay)                                   # 等服务开始接受请求
    try: req = warm_target(wh) if wh is not None and port else None
    except Exception: req = None
    if req:
        t = time.monotonic()
        try: pdf(req, port); print(f'客户报告 PDF 预热完成：{req["l1"]} {req["month"]}，{time.monotonic()-t:.0f} 秒', flush=True); return
        except Exception as ex: print(f'客户报告 PDF 预热失败：{ex}', flush=True)
    html = 'data:text/html;charset=utf-8,' + '<html><body style="font-family:PingFang SC"><h1>预热 客户利润分析报告 1,234.567</h1></body></html>'
    with tempfile.TemporaryDirectory() as d:
        try: subprocess.run([exe, '--headless=new', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer', f'--user-data-dir={d}/prof', f'--print-to-pdf={d}/w.pdf', html],
                            capture_output=True, timeout=300, check=False)
        except Exception: pass


JOBS = {}
_jobs_lock = threading.Lock()


def _print(url, out, timeout):
    exe = _chrome()
    if not exe: raise ValueError('服务器上没有找到 Chrome，请用「打印」由浏览器另存为 PDF')
    d = os.path.dirname(out)
    try: subprocess.run([exe, '--headless=new', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer', f'--user-data-dir={d}/prof',
                         f'--virtual-time-budget={timeout*1000}', f'--print-to-pdf={out}', url], capture_output=True, timeout=timeout+60, check=False)
    except subprocess.TimeoutExpired: raise ValueError('生成 PDF 超时，请稍后再试或用「打印」')
    if not os.path.exists(out) or os.path.getsize(out) < 1000: raise ValueError('生成 PDF 失败，请用「打印」由浏览器另存为 PDF')


def batch_start(req, port):
    """类型汇总报告（可附单客户报告）合并成一份 PDF，后台生成。返回任务号；进度由打印页逐个读取单客户报告时回报。"""
    if not _chrome(): raise ValueError('服务器上没有找到 Chrome，请用「打印」由浏览器另存为 PDF')
    with _jobs_lock:
        if any(j['state'] == 'running' for j in JOBS.values()): raise ValueError('已有一份 PDF 正在生成，请稍后')
        for k in [k for k, j in JOBS.items() if time.time()-j['t'] > 3600]:
            JOBS.pop(k)['dir'].cleanup()
        jid = uuid.uuid4().hex[:12]; d = tempfile.TemporaryDirectory()
        JOBS[jid] = {'state': 'running', 'done': 0, 'total': None, 'error': None, 't': time.time(), 'dir': d, 'file': os.path.join(d.name, 'r.pdf')}
    q = {k: str(req[k]) for k in ('type', 'kind', 'month', 'quarter', 'from', 'to', 'map', 'attach') if req.get(k)}
    url = f'http://127.0.0.1:{port}/creport.html?' + urlencode({**q, 'mode': 'type', 'print': '1', 'job': jid})
    def run():
        j = JOBS[jid]
        try: _print(url, j['file'], 900); j['state'] = 'done'
        except Exception as ex: j.update(state='error', error=str(ex))
    threading.Thread(target=run, daemon=True).start()
    return {'job': jid}


def batch_status(req):
    j = JOBS.get(str(req.get('job') or ''))
    if not j: raise ValueError('任务不存在或已过期')
    return {k: j[k] for k in ('state', 'done', 'total', 'error')}


def batch_progress(job, total=None, done=False):
    """打印页回报：total = 要附的单客户报告数；每读完一个 done+1。"""
    j = JOBS.get(str(job or ''))
    if not j: return
    if total is not None: j['total'] = int(total)
    if done: j['done'] += 1


def batch_file(req):
    j = JOBS.get(str(req.get('job') or ''))
    if not j or j['state'] != 'done': raise ValueError('PDF 还没有生成好')
    return open(j['file'], 'rb').read()


def pdf(req, port):
    """用无头 Chrome 打印 /creport.html，返回 PDF 字节。"""
    exe = _chrome()
    if not exe: raise ValueError('服务器上没有找到 Chrome，请用「打印」由浏览器另存为 PDF')
    q = {k: str(req[k]) for k in ('l1', 'kind', 'month', 'quarter', 'from', 'to', 'map', 'mode', 'type') if req.get(k)}
    url = f'http://127.0.0.1:{port}/creport.html?' + urlencode({**q, 'print': '1'})
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, 'r.pdf')
        try:
            subprocess.run([exe, '--headless=new', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer', f'--user-data-dir={d}/prof',
                            '--virtual-time-budget=30000', f'--print-to-pdf={out}', url], capture_output=True, timeout=180, check=False)
        except subprocess.TimeoutExpired: raise ValueError('生成 PDF 超时，请稍后再试或用「打印」')
        if not os.path.exists(out) or os.path.getsize(out) < 1000: raise ValueError('生成 PDF 失败，请用「打印」由浏览器另存为 PDF')
        return open(out, 'rb').read()
