"""客户画像：一个结算对象的重量、流向、成本拆解、风险和报价颗粒度；以及每天推送的客户跳红名单。

数据只读利润立方体（日 × 结算对象 × 省 × 0.1kg × 件类型）。真实成本口径与利润页相同：
中转派费 + 面单成本 + 包月费（按票数 / 按流向 / 不计）+ 政策 + 线下操作成本 + 公共成本。
"""
import datetime as dt

from v2 import profit

W_CAP = 5.1            # 5kg 以上并成一格
CLIFFS = (1.0, 1.5, 2.0, 3.0)
DAILY_DAYS = 45        # 每天票数图的天数
TREND_RECENT, TREND_BEFORE = 7, 23
# 标签阈值（2026-12-05 用户按规格 v1 确认）
DROP, RISE = 0.7, 1.3
WEIGHT_SHIFT = 0.05
NEAR_CLIFF = 0.08
POLICY_DEV = 0.05
CELL_MIN, SITE_CELL_MIN, HEAVY_MIN = 30, 50, 200
WATCH_MIN_DAILY, WATCH_MAX = 300, 5
# 未设价格提醒（2026-12-08 用户按 P10 规格 v1 确认）：最近 3 个明细日，同一结算对象 × 面单账号收入为 0 的本网点件 ≥ 100 票且 ≥ 80%
UNPRICED_DAYS, UNPRICED_MIN, UNPRICED_SHARE, UNPRICED_MAX = 3, 100, 0.8, 5
BASE_SHARE = 0.1       # 对比基准：只取占这个客户票数 ≥ 10% 的件类型（2026-12-05：非关系网点件要和同类件比）
REGION = {'华东': ['上海', '江苏', '浙江', '安徽'], '华南': ['广东', '福建', '广西', '海南'],
          '华北': ['北京', '天津', '河北', '山西', '内蒙古', '山东'], '华中': ['河南', '湖北', '湖南', '江西'],
          '西南': ['四川', '重庆', '云南', '贵州', '西藏'], '西北': ['陕西', '甘肃', '宁夏', '青海', '新疆'],
          '东北': ['辽宁', '吉林', '黑龙江']}
_REG = {p: r for r, ps in REGION.items() for p in ps}


def short(p):
    p = p or ''
    for s in ('维吾尔自治区', '壮族自治区', '回族自治区', '自治区', '省', '市'):
        if p.endswith(s): return p[:-len(s)]
    return p


def region(p): return _REG.get(short(p), '其他')


def _zc(mode):
    if mode in (None, 'ticket'): return 'zc'
    if mode == 'flow': return 'zf'
    if mode == 'none': return '0'
    raise ValueError('包月费模式无效')


def _cost(zc): return f"sum(base+bb+{zc}+pol)::DOUBLE + sum(n*coalesce(r.rate,0))::DOUBLE + {profit.OP_SUM}::DOUBLE"


def _w(): return f"LEAST(CAST(wcell AS DOUBLE), {W_CAP})"


def _days(a, b): return [a+dt.timedelta(days=k) for k in range((b-a).days+1)]


def _trend(daily):
    """近 7 天日均 / 前 23 天日均；前段没有票时返回 None。"""
    recent, before = daily[-TREND_RECENT:], daily[:-TREND_RECENT][-TREND_BEFORE:]
    b = sum(x['n'] for x in before)/len(before) if before else 0
    r = sum(x['n'] for x in recent)/len(recent) if recent else 0
    return (r/b if b else None), r, b


def _wavg(xs):
    n = sum(x['n'] for x in xs); return sum(x['wt'] for x in xs)/n if n else None


def profile(wh, req):
    """req: from, to, biz, zc, l1。返回画像所需的全部数字和结论。"""
    a, b = profit._range(req)
    name = req.get('l1')
    if not name: raise ValueError('请选择结算对象')
    zc = _zc(req.get('zc'))
    scope = profit._scope(req)
    d0 = min(a, b-dt.timedelta(days=DAILY_DAYS-1))
    with wh.activity():
        c = wh.cursor()
        try:
            cube = profit._cube(wh)
            join, jargs, _, _ = profit._joins(c, cube, wh, d0, b)
            where = ' AND '.join(['day BETWEEN ? AND ?']+scope)
            mix = c.execute(f"SELECT biz, sum(n)::DOUBLE FROM {cube} WHERE {where} AND l1=? GROUP BY 1 ORDER BY 2 DESC", [a, b, name]).fetchall()
            tot = sum(n for _, n in mix) or 1
            base_biz = [k for k, n in mix if n/tot >= BASE_SHARE] or [k for k, _ in mix[:1]]
            inb = 'biz IN (' + ','.join(profit.sql_str(k) for k in base_biz) + ')' if base_biz else 'false'
            cells = c.execute(f"""SELECT l1=? AS me, {inb} AS inb, prov, {_w()} AS w, sum(n)::DOUBLE n, sum(inc)::DOUBLE inc, {_cost(zc)} AS cost,
                   sum(pol)::DOUBLE pol, sum(wt)::DOUBLE wt FROM {cube} LEFT JOIN {join} WHERE {where} AND (l1=? OR {inb}) GROUP BY ALL""", [name]+jargs+[a, b, name]).fetchall()
            daily = c.execute(f"""SELECT day, sum(n)::DOUBLE, sum(inc)::DOUBLE, {_cost(zc)}, sum(wt)::DOUBLE FROM {cube} LEFT JOIN {join}
                   WHERE {' AND '.join(['day BETWEEN ? AND ?', 'l1=?']+scope)} GROUP BY 1""", jargs+[d0, b, name]).fetchall()
            present = [r[0] for r in c.execute(f"SELECT DISTINCT day FROM {cube} WHERE day BETWEEN ? AND ? ORDER BY 1", [d0, b]).fetchall()]
            mjoin, margs, _, _ = profit._joins(c, cube, wh, *c.execute(f"SELECT min(day), max(day) FROM {cube}").fetchone())
            months = c.execute(f"""SELECT strftime(day, '%Y-%m') m, count(DISTINCT day), sum(n)::DOUBLE, sum(inc)::DOUBLE, {_cost(zc)}, sum(pol)::DOUBLE, sum(wt)::DOUBLE,
                   sum(n) FILTER (WHERE wcell>1 AND wcell<=1.5)::DOUBLE, sum(n) FILTER (WHERE wcell>1.5)::DOUBLE
                   FROM {cube} LEFT JOIN {mjoin} WHERE {' AND '.join(['l1=?']+scope)} GROUP BY 1 ORDER BY 1""", margs+[name]).fetchall()
            mdays = dict(c.execute(f"SELECT strftime(day, '%Y-%m'), count(DISTINCT day) FROM {cube} GROUP BY 1").fetchall())
        finally: c.close()
    mine = [x for x in cells if x[0]]
    if not mine: raise ValueError(f'所选日期内没有「{name}」的票')
    days = len({d for d in present if a <= d <= b}) or 1
    out = build(cells, days)
    out['base'] = {'biz': base_biz, 'mix': [{'biz': k, 'n': n, 'share': n/tot} for k, n in mix]}
    dmap = {r[0]: r for r in daily}
    out['daily'] = [{'day': str(d), 'n': dmap[d][1] if d in dmap else 0, 'inc': dmap[d][2] if d in dmap else 0,
                     'cost': dmap[d][3] if d in dmap else 0, 'wt': dmap[d][4] if d in dmap else 0} for d in present]
    out['months'] = [{'month': m, 'days': mdays.get(m, dd), 'n': n, 'inc1': i/n, 'cost1': cst/n, 'pol1': pl/n, 'w': wt/n,
                      's115': (s1 or 0)/n, 's15': (s2 or 0)/n} for m, dd, n, i, cst, pl, wt, s1, s2 in months if n]
    out['signals'] = signals(out)
    out.update({'name': name, 'from': str(a), 'to': str(b), 'days': days, 'zc': req.get('zc') or 'ticket'})
    return out


def build(cells, days):
    """cells: (是否本客户, 是否进对比基准, 省, 重量格, n, inc, cost, pol, wt)。
    对比基准 = 同件类型的全部件（含本客户）；算基准参考、客户分布、成本拆解和风险。"""
    S = {'n': 0, 'inc': 0, 'cost': 0, 'pol': 0, 'wt': 0}; sw, spw, sp = {}, {}, {}
    C = {'n': 0, 'inc': 0, 'cost': 0, 'pol': 0, 'wt': 0}; cw, cp, cpw = {}, {}, []
    for me, inb, p, w, n, inc, cost, pol, wt in cells:
        p = short(p); w = round(w, 1)
        if inb:
            for k, v in (('n', n), ('inc', inc), ('cost', cost), ('pol', pol), ('wt', wt)): S[k] += v
            for key, d in ((w, sw), ((p, w), spw), (p, sp)):
                x = d.setdefault(key, [0, 0, 0, 0]); x[0] += n; x[1] += cost; x[2] += inc; x[3] += pol
        if me:
            for k, v in (('n', n), ('inc', inc), ('cost', cost), ('pol', pol), ('wt', wt)): C[k] += v
            x = cw.setdefault(w, [0, 0, 0]); x[0] += n; x[1] += inc; x[2] += cost
            x = cp.setdefault(p, [0, 0, 0, 0]); x[0] += n; x[1] += inc; x[2] += cost; x[3] += wt
            cpw.append((p, w, n, cost, pol))
    N = C['n']; avg = S['cost']/S['n']

    def site_w(w):
        x = sw.get(round(w, 1)); return x[1]/x[0] if x and x[0] >= SITE_CELL_MIN else None

    def site_pw(p, w):
        x = spw.get((p, round(w, 1))); return x[1]/x[0] if x and x[0] >= CELL_MIN else site_w(w)

    def site_pol(p, w):
        x = spw.get((p, round(w, 1)))
        if not (x and x[0] >= CELL_MIN): x = sw.get(round(w, 1))
        return x[3]/x[0] if x and x[0] else 0

    share_w = {w: x[0]/N for w, x in cw.items()}
    e_w = sum(s*(site_w(w) or avg) for w, s in share_w.items()) - avg
    e_f = sum(n/N*(site_pw(p, w) or avg) for p, w, n, *_ in cpw) - avg - e_w
    e_p = C['pol']/N - sum(n/N*site_pol(p, w) for p, w, n, *_ in cpw)
    cost1 = C['cost']/N
    up = sum(n/N*((site_pw(p, min(w+0.1, W_CAP)) or 0) - (site_pw(p, w) or 0)) for p, w, n, *_ in cpw if w < W_CAP)

    def avgc(xs):
        s = sum(n for n, _ in xs); return sum(v for _, v in xs)/s if s else None
    heavy = [(n, cst) for p, w, n, cst, _ in cpw if w > 1.5]; light = [(n, cst) for p, w, n, cst, _ in cpw if w <= 1.5]
    hv = avgc(heavy) if sum(n for n, _ in heavy) >= HEAVY_MIN else avgc([(x[0], x[1]) for w, x in sw.items() if w > 1.5])
    lt = avgc(light)
    heavy5 = 0.05*(hv-lt) if hv is not None and lt is not None else None

    reg = {}
    for p, x in cp.items():
        r = reg.setdefault(region(p), {'n': 0, 'inc': 0, 'cost': 0, 'siteN': 0}); r['n'] += x[0]; r['inc'] += x[1]; r['cost'] += x[2]
    for p, x in sp.items():
        if region(p) in reg: reg[region(p)]['siteN'] += x[0]
    return {
        'site': {'n': S['n'], 'inc1': S['inc']/S['n'], 'cost1': avg, 'pol1': S['pol']/S['n'], 'w': S['wt']/S['n'],
                 'hist': [{'w': w, 'n': x[0], 'cost1': x[1]/x[0], 'inc1': x[2]/x[0]} for w, x in sorted(sw.items()) if x[0]]},
        'n': N, 'daily1': N/days, 'inc1': C['inc']/N, 'cost1': cost1, 'pol1': C['pol']/N, 'w': C['wt']/N,
        'eff': {'weight': e_w, 'flow': e_f, 'policy': e_p, 'other': cost1-avg-e_w-e_f-e_p},
        'risk': {'w01': up, 'heavy5': heavy5},
        'hist': [{'w': w, 'n': x[0], 'inc1': x[1]/x[0], 'cost1': x[2]/x[0]} for w, x in sorted(cw.items())],
        'prov': sorted(({'prov': p, 'region': region(p), 'n': x[0], 'inc1': x[1]/x[0], 'cost1': x[2]/x[0], 'w': x[3]/x[0]} for p, x in cp.items()), key=lambda r: -r['n']),
        'regions': sorted(({'region': k, 'n': v['n'], 'share': v['n']/N, 'siteShare': v['siteN']/S['n'], 'inc1': v['inc']/v['n'], 'cost1': v['cost']/v['n']}
                           for k, v in reg.items()), key=lambda r: -r['n']),
    }


def _share(hist, n, lo, hi): return sum(h['n'] for h in hist if lo+1e-9 < h['w'] <= hi+1e-9)/n if n else 0


def signals(p):
    """标签、亏损重量格与省份、风险、报价颗粒度。"""
    n, hist = p['n'], p['hist']; net = p['inc1']-p['cost1']; tags = []
    trend, recent, before = _trend(p['daily'])
    last3 = p['daily'][-3:]
    neg3 = len(last3) == 3 and all(x['n'] and x['inc'] < x['cost'] for x in last3)
    tags.append({'kind': 'bad' if net < 0 else 'good', 'key': 'loss' if net < 0 else 'profit', 'value': net})
    if neg3 and net >= 0: tags.append({'kind': 'bad', 'key': 'neg3'})
    if trend is not None and trend < DROP: tags.append({'kind': 'bad', 'key': 'drop', 'value': trend, 'recent': recent, 'before': before})
    elif trend is not None and trend > RISE: tags.append({'kind': 'good', 'key': 'rise', 'value': trend})
    dw = None
    r7, b23 = p['daily'][-TREND_RECENT:], p['daily'][:-TREND_RECENT][-TREND_BEFORE:]
    if _wavg(r7) is not None and _wavg(b23) is not None: dw = _wavg(r7)-_wavg(b23)
    if dw is not None and abs(dw) >= WEIGHT_SHIFT: tags.append({'kind': 'warn', 'key': 'weight', 'value': dw})
    near15, near10 = _share(hist, n, 1.3, 1.5), _share(hist, n, 0.8, 1.0)
    s115, s15 = _share(hist, n, 1.0, 1.5), _share(hist, n, 1.5, 99)
    if near15 >= NEAR_CLIFF: tags.append({'kind': 'warn', 'key': 'cliff', 'value': near15})
    e = p['eff']
    if abs(e['policy']) >= POLICY_DEV: tags.append({'kind': 'good' if e['policy'] < 0 else 'warn', 'key': 'policy', 'value': e['policy']})
    loss_w = sorted((h for h in hist if h['n'] >= CELL_MIN and h['inc1'] < h['cost1']), key=lambda h: (h['inc1']-h['cost1'])*h['n'])[:3]
    loss_p = sorted((x for x in p['prov'] if (x['n'] >= 200 or x['n']/n >= 0.01) and x['inc1'] < x['cost1']), key=lambda x: (x['inc1']-x['cost1'])*x['n'])
    bands = [_share(hist, n, lo, hi) for lo, hi in ((0, .5), (.5, 1), (1, 1.5), (1.5, 2), (2, 3), (3, 99))]
    if near15 >= NEAR_CLIFF or (s115 >= 0.3 and _share(hist, n, 1.5, 2) >= 0.03): gran = 'fine'
    elif max(bands) >= 0.85 and abs(e['weight']) < 0.15: gran = 'flat'
    else: gran = 'half'
    return {'tags': tags, 'trend': trend, 'recent': recent, 'before': before, 'dw': dw, 'near15': near15, 'near10': near10,
            's115': s115, 's15': s15, 'topBand': max(bands), 'granularity': gran,
            'lossWeights': loss_w, 'lossProvs': loss_p[:8], 'lossProvShare': sum(x['n'] for x in loss_p)/n if n else 0}


def watchlist(wh, today=None):
    """客户跳红名单（Bark 日报用）：近 30 天日均 ≥ 300 票的结算对象，出现整体亏损、最近 3 天连续亏损或件量下滑；
    按每天影响金额排序，最多 5 个。影响：亏损 = 每天亏的钱；件量下滑 = 少掉的票 × 原来的单票毛利（收入 − 线上成本）。"""
    with wh.activity():
        c = wh.cursor()
        try:
            cube = profit._cube(wh)
            last = c.execute(f"SELECT max(day) FROM {cube}").fetchone()[0]
            if today: last = min(last, dt.date.fromisoformat(str(today)))
            if not last: return []
            a = last-dt.timedelta(days=29)
            join, jargs, _, _ = profit._joins(c, cube, wh, a, last)
            rows = c.execute(f"""SELECT l1, day, sum(n)::DOUBLE, sum(inc)::DOUBLE, {_cost('zc')}, sum(base+bb+zc+pol)::DOUBLE FROM {cube} LEFT JOIN {join}
                WHERE day BETWEEN ? AND ? AND {profit.SCOPES['nodirect']} AND l1 NOT IN ('', '-') GROUP BY 1,2""", jargs+[a, last]).fetchall()
            present = [r[0] for r in c.execute(f"SELECT DISTINCT day FROM {cube} WHERE day BETWEEN ? AND ? ORDER BY 1", [a, last]).fetchall()]
        finally: c.close()
    by = {}
    for l1, d, n, inc, cost, sys in rows: by.setdefault(l1, {})[d] = (n, inc, cost, sys)
    out, nd = [], len(present) or 1
    for l1, m in by.items():
        N = sum(x[0] for x in m.values())
        if N/nd < WATCH_MIN_DAILY: continue
        inc, cost, sys = (sum(x[i] for x in m.values()) for i in (1, 2, 3))
        net1, gross1 = (inc-cost)/N, (inc-sys)/N
        daily = [{'n': m[d][0] if d in m else 0, 'inc': m[d][1] if d in m else 0, 'cost': m[d][2] if d in m else 0} for d in present]
        trend, recent, before = _trend(daily)
        reasons, impact = [], 0
        if net1 < 0: reasons.append(f'近 30 天每票亏 {-net1:.3f} 元'); impact = max(impact, -net1*N/nd)
        last3 = daily[-3:]
        if net1 >= 0 and len(last3) == 3 and all(x['n'] and x['inc'] < x['cost'] for x in last3):
            loss = -sum(x['inc']-x['cost'] for x in last3)/3; reasons.append('最近 3 天连续亏损'); impact = max(impact, loss)
        if trend is not None and trend < DROP:
            reasons.append(f'件量降到前 23 天的 {trend:.0%}（日均 {before:,.0f} → {recent:,.0f}）'); impact = max(impact, (before-recent)*max(gross1, 0))
        if reasons: out.append({'name': l1, 'daily': N/nd, 'net1': net1, 'impact': impact, 'reasons': reasons})
    out.sort(key=lambda x: -x['impact'])
    return out[:WATCH_MAX]


def unpriced(wh, today=None):
    """结算对象未设价格：直接读最近 3 个盈亏明细日文件（立方体按格子汇总，数不出收入为 0 的票）。
    只看本网点的件（得物、直链件收入另有来源）；平台计费有延迟，零散的 0 收入不报，只报集中在一个结算对象 × 面单账号上的。
    没有结算对象的件合成一行「无结算对象」。返回按收入为 0 的票数排序，最多 5 个。"""
    files = profit.detail_files(wh)
    days = sorted(d for d in files if not today or d <= str(today))[-UNPRICED_DAYS:]
    if not days: return []
    src = 'read_parquet([' + ','.join(profit.sql_str(files[d]) for d in days) + '], union_by_name=true)'
    with wh.activity():
        c = wh.cursor()
        try:
            rows = c.execute(f"""
              WITH p AS (SELECT CASE WHEN coalesce(accountUserName,'') IN ('', '-') OR accountUserTypeStr='无对象' THEN '' ELSE accountUserName END AS l1,
                                CASE WHEN coalesce(accountUserName,'') IN ('', '-') OR accountUserTypeStr='无对象' THEN '' ELSE coalesce(NULLIF(wayBillName,''), wayBillCode, '') END AS l3,
                                coalesce(totalIncome,0)-coalesce(valueAddedFeeIncome,0) <= 0 AS zero,
                                coalesce(transitFeeCost,0)+coalesce(deliveryFeeCost,0) AS fee
                         FROM {src} WHERE coalesce(businessType,'')='本网点的件')
              SELECT l1, l3, count(*) FILTER (WHERE zero), count(*), coalesce(sum(fee) FILTER (WHERE zero), 0)::DOUBLE
              FROM p GROUP BY 1, 2 HAVING count(*) FILTER (WHERE zero) >= ? AND count(*) FILTER (WHERE zero) >= ?*count(*)
              ORDER BY 3 DESC, l1 = '', 1, 2 LIMIT ?""", [UNPRICED_MIN, UNPRICED_SHARE, UNPRICED_MAX]).fetchall()
        finally: c.close()
    return [{'name': l1, 'account': l3, 'zero': z, 'n': n, 'fee': round(fee, 2), 'from': days[0], 'to': days[-1]} for l1, l3, z, n, fee in rows]
