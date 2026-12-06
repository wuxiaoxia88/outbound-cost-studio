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
import time
from urllib.parse import urlencode

from v2 import profit

TYPES = {'K1': 'K1 预付款充值客户（先充值买单号）', 'K2': 'K2 月结客户（不买单号，网点垫资）', 'CK': 'CK 窗口客户',
         'OT': '其他直营客户', 'SM': '业务员', 'A': '承包区', 'XS': '其他下级网点', 'NO': '无对象'}
AREAS = ['瑞安二部薰衣草', '瑞安二部马屿']          # 承包区（2026-12-06 用户确认只有这两个）
CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
SCOPE = "coalesce(biz,'') NOT IN ('集团直链件','散件直链件')"


def _conf_path(wh): return profit.home(wh)/'ctypes.json'


def type_conf(wh):
    try: d = json.loads(_conf_path(wh).read_text())
    except (OSError, ValueError): d = {}
    ov = d.get('overrides') if isinstance(d.get('overrides'), dict) else {}
    areas = d.get('areas') if isinstance(d.get('areas'), list) else AREAS
    return {'overrides': {str(k): v for k, v in ov.items() if v in TYPES}, 'areas': [str(a) for a in areas]}


def save_type(wh, req):
    """手工指定（type 为空表示恢复自动）；也可整体替换承包区名单。"""
    conf = type_conf(wh); name = str(req.get('l1') or '').strip()
    if name:
        t = req.get('type') or ''
        if t and t not in TYPES: raise ValueError('客户类型无效')
        if t: conf['overrides'][name] = t
        else: conf['overrides'].pop(name, None)
    if isinstance(req.get('areas'), list): conf['areas'] = [str(a).strip() for a in req['areas'] if str(a).strip()][:50]
    p = _conf_path(wh); p.parent.mkdir(parents=True, exist_ok=True); tmp = p.with_name(p.name+'.tmp')
    tmp.write_text(json.dumps(conf, ensure_ascii=False)); os.replace(tmp, p)
    return {**conf, 'types': TYPES}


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
    name = str(req.get('l1') or '').strip()
    if not name: raise ValueError('请选择客户')
    p = period(req); a, b, pa, pb = p['from'], p['to'], p['prevFrom'], p['prevTo']
    with wh.activity():
        c = wh.cursor()
        try:
            cube = profit._cube(wh)
            join, jargs, pubr, opr = profit._joins(c, cube, wh, pa, b)
            cells = c.execute(f"""SELECT day>=? AS cur, prov, CAST(wcell AS DOUBLE) w, sum(n)::DOUBLE n, sum(inc)::DOUBLE inc, sum(base)::DOUBLE base,
                   sum(bb)::DOUBLE bb, sum(zc)::DOUBLE zc, sum(pol)::DOUBLE pol, sum(n*coalesce(o.rate,0))::DOUBLE op, sum(n*coalesce(r.rate,0))::DOUBLE pub, sum(wt)::DOUBLE wt
                   FROM {cube} LEFT JOIN {join} WHERE day BETWEEN ? AND ? AND l1=? AND {SCOPE} GROUP BY ALL""", [a]+jargs+[pa, b, name]).fetchall()
            daily = c.execute(f"""SELECT day, sum(n)::DOUBLE, sum(inc)::DOUBLE, sum(base+bb+zc+pol)::DOUBLE+sum(n*coalesce(o.rate,0))::DOUBLE+sum(n*coalesce(r.rate,0))::DOUBLE
                   FROM {cube} LEFT JOIN {join} WHERE day BETWEEN ? AND ? AND l1=? AND {SCOPE} GROUP BY 1 ORDER BY 1""", jargs+[a, b, name]).fetchall()
            present = c.execute(f"SELECT count(DISTINCT day) FILTER (WHERE day>=?), count(DISTINCT day) FILTER (WHERE day<?), min(day) FILTER (WHERE day>=?), max(day) FILTER (WHERE day>=?) FROM {cube} WHERE day BETWEEN ? AND ?",
                                [a, a, a, a, pa, b]).fetchone()
            t = c.execute(f"SELECT t FROM {cube} WHERE day BETWEEN ? AND ? AND l1=? GROUP BY 1 ORDER BY sum(n) DESC LIMIT 1", [pa, b, name]).fetchone()
        finally: c.close()
    if not any(r[0] for r in cells): raise ValueError(f'{p["label"]}没有「{name}」的票')
    conf = type_conf(wh); code, manual = classify(name, t[0] if t else '', conf)
    out = {'name': name, 'accountType': t[0] if t else '', 'type': code, 'typeLabel': TYPES[code], 'typeManual': manual, 'types': TYPES,
           'period': {k: str(v) for k, v in p.items()}, 'days': present[0] or 0, 'prevDays': present[1] or 0,
           'dataFrom': str(present[2]) if present[2] else None, 'dataTo': str(present[3]) if present[3] else None,
           'cols': ['cur', 'prov', 'w', 'n', 'inc', 'base', 'bb', 'zc', 'pol', 'op', 'pub', 'wt'], 'cells': [list(r) for r in cells],
           'daily': [[str(r[0]), r[1], r[2], r[3]] for r in daily], 'pubRates': pubr, 'opRates': opr,
           'items': [x for x in profit.params(wh)['items'] if x.get('enabled')]}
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
    try: out['status'] = {k: v for k, v in profit.status(wh).items() if k in ('from', 'to', 'stale')}
    except Exception: out['status'] = {}
    return out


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


def pdf(req, port):
    """用无头 Chrome 打印 /creport.html，返回 PDF 字节。"""
    exe = _chrome()
    if not exe: raise ValueError('服务器上没有找到 Chrome，请用「打印」由浏览器另存为 PDF')
    q = {k: str(req[k]) for k in ('l1', 'kind', 'month', 'quarter', 'from', 'to', 'map') if req.get(k)}
    url = f'http://127.0.0.1:{port}/creport.html?' + urlencode({**q, 'print': '1'})
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, 'r.pdf')
        try:
            subprocess.run([exe, '--headless=new', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer', f'--user-data-dir={d}/prof',
                            '--virtual-time-budget=30000', f'--print-to-pdf={out}', url], capture_output=True, timeout=180, check=False)
        except subprocess.TimeoutExpired: raise ValueError('生成 PDF 超时，请稍后再试或用「打印」')
        if not os.path.exists(out) or os.path.getsize(out) < 1000: raise ValueError('生成 PDF 失败，请用「打印」由浏览器另存为 PDF')
        return open(out, 'rb').read()
