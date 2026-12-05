"""客户报价：系统报价（quotes/catalog.json，由 scripts/quote_sync.py 同步）逐票核对总部实收，按日识别实际调价日，
从实收反推价格表（没有系统报价或与系统不符时），按分区 × 重量段测算成本与利润。

实收 = 面单收入 + 中转收入（总部明细 billFeeIncome + centerFeeIncome）；重量统一用总部结算重量 settleWeight。
"""
import datetime as dt
import json
import math
import os
import threading
import uuid

from . import profit

TOL = 0.005                 # 实收与应收相差不超过 0.5 分视为一致


def home(wh): return wh.home.parent/'quotes'


def catalog(wh):
    try: return json.loads((home(wh)/'catalog.json').read_text())
    except (OSError, ValueError): return {'quotes': [], 'generated': None}


def range_rows(cat):
    """系统报价展开为可连接的行：结算对象 × 生效期 × 省份 × 重量段 × 公式。"""
    out = []
    for q in cat.get('quotes') or []:
        for z in q['zones']:
            for r in z['ranges']:
                if 'base' not in r: continue
                for obj in q['objects']:
                    for p in z['provinces']:
                        out.append((obj, q['begin'], q['end'], p, r['lo'], r['hi'], r['base'], r['perKg'], r['origin'], r.get('carry') or 0.0,
                                    q['inventoryId'], q['name'], z['name']))
    return out


RANGE_COLS = 'obj VARCHAR, qb DATE, qe DATE, prov VARCHAR, lo DOUBLE, hi DOUBLE, base DOUBLE, per DOUBLE, origin DOUBLE, carry DOUBLE, qid BIGINT, qname VARCHAR, zn VARCHAR'
EXPECTED = "round(r.base + r.per*greatest(0, (CASE WHEN r.carry>0 THEN ceil(p.w/r.carry - 1e-9)*r.carry ELSE p.w END) - r.origin), 2)"


def _load(c, cat, wh=None):
    """报价展开行缓存为 quotes/ranges.parquet（catalog 更新后重建），查询时整表读入，避免逐行插入。"""
    import csv, os, tempfile
    target = home(wh)/'ranges.parquet' if wh is not None else None
    src = home(wh)/'catalog.json' if wh is not None else None
    if target is None or not target.exists() or (src.exists() and target.stat().st_mtime < src.stat().st_mtime):
        fd, tmp = tempfile.mkstemp(suffix='.csv', dir=str(target.parent) if target else None)
        try:
            with os.fdopen(fd, 'w', newline='') as f: csv.writer(f).writerows(range_rows(cat))
            cols = ', '.join(f"'{n}': '{t}'" for n, t in (x.split(' ') for x in RANGE_COLS.split(', ')))
            read = f"read_csv({profit.sql_str(tmp)}, header=false, delim=',', quote='\"', escape='\"', columns={{{cols}}})"
            if target is None:
                c.execute(f'CREATE OR REPLACE TEMP TABLE qr AS SELECT * FROM {read}'); return
            part = target.with_name(target.name+'.tmp')
            c.execute(f'COPY (SELECT * FROM {read}) TO {profit.sql_str(part)} (FORMAT PARQUET)'); os.replace(part, target)
        finally: os.unlink(tmp)
    c.execute(f'CREATE OR REPLACE TEMP TABLE qr AS SELECT * FROM read_parquet({profit.sql_str(target)})')


def _detail(wh, a, b):
    files = [f for d, f in profit.detail_files(wh).items() if str(a) <= d <= str(b)]
    if not files: raise ValueError('所选日期没有盈亏明细')
    return 'read_parquet([' + ','.join(profit.sql_str(f) for f in files) + '], union_by_name=true)'


def _priced(src, where, keep_code=False):
    """先确定「结算对象 × 日」生效的报价（重叠时取生效日最晚的），再把同客户、同日、同省、同重量、同实收的票合并后套公式。"""
    code = 'billCode,' if keep_code else ''
    return f"""p AS (SELECT {code} billDate d, coalesce(accountUserTypeStr,'') t, coalesce(accountUserName,'') l1, coalesce(provinceName,'') prov,
                    coalesce(settleWeight,0)::DOUBLE w, round(coalesce(billFeeIncome,0)+coalesce(centerFeeIncome,0),2)::DOUBLE actual
             FROM {src} WHERE {where}),
      g AS (SELECT {code} t, l1, d, prov, w, actual, count(*) n FROM p GROUP BY ALL),
      eff AS (SELECT x.l1, x.d, arg_max(q.qid, (q.qb, q.qid)) qid
              FROM (SELECT DISTINCT l1, d FROM g) x JOIN (SELECT DISTINCT obj, qb, qe, qid FROM qr) q ON q.obj=x.l1 AND x.d BETWEEN q.qb AND q.qe GROUP BY 1,2),
      j AS (SELECT g.*, r.qid, r.qname, r.zn, r.lo, r.hi, {EXPECTED.replace('p.w', 'g.w')} expected FROM g LEFT JOIN eff e USING (l1, d)
            LEFT JOIN qr r ON r.qid=e.qid AND r.obj=g.l1 AND r.prov=g.prov AND g.w>(CASE WHEN r.lo=0 THEN -1 ELSE r.lo END) AND g.w<=r.hi),
      k AS (SELECT *, CASE WHEN expected IS NULL THEN 'none' WHEN abs(actual-expected)<={TOL} THEN 'match'
                           WHEN actual>expected THEN 'over' ELSE 'under' END st FROM j)"""


def _range(req):
    a, b = dt.date.fromisoformat(req['from']), dt.date.fromisoformat(req['to'])
    if b < a or (b-a).days > 92: raise ValueError('日期范围无效（最多 3 个月）')
    return a, b


def _scope(req):
    where = ['billDate BETWEEN ? AND ?']
    k = req.get('biz') or 'own'
    if k not in profit.SCOPES: raise ValueError('件范围无效')
    if profit.SCOPES[k]: where.append(profit.SCOPES[k].replace('biz', 'businessType'))
    return where


def check(wh, req):
    """所有结算对象的报价核对汇总：票数、一致、多收、少收、无系统报价，多收少收金额。"""
    a, b = _range(req); cat = catalog(wh)
    with wh.activity():
        c = wh.cursor()
        try:
            _load(c, cat, wh)
            sql = f"""WITH {_priced(_detail(wh, a, b), ' AND '.join(_scope(req)))}
              SELECT t, l1, sum(n)::BIGINT n, coalesce(sum(n) FILTER (WHERE st='match'),0)::BIGINT ok, coalesce(sum(n) FILTER (WHERE st='over'),0)::BIGINT over_n,
                     coalesce(sum(n) FILTER (WHERE st='under'),0)::BIGINT under_n, coalesce(sum(n) FILTER (WHERE st='none'),0)::BIGINT none_n,
                     coalesce(sum((actual-expected)*n) FILTER (WHERE st='over'),0) over_amt, coalesce(sum((actual-expected)*n) FILTER (WHERE st='under'),0) under_amt,
                     string_agg(DISTINCT qname, '、') quotes
              FROM k GROUP BY ALL ORDER BY n DESC"""
            cur = c.execute(sql, [a, b]); cols = [d[0] for d in cur.description]; rows = cur.fetchall()
        finally: c.close()
    return {'cols': cols, 'rows': [list(r) for r in rows], 'catalog': cat.get('generated')}


def customer(wh, req):
    """单个结算对象：每日核对（识别实际调价日）、分区 × 重量段核对、例外样本、适用的系统报价版本。"""
    a, b = _range(req); l1 = req['l1']; cat = catalog(wh)
    seen, quotes = set(), []
    for q in cat.get('quotes') or []:
        if l1 in q['objects'] and q['end'] >= str(a) and q['begin'] <= str(b) and (q['inventoryId'], q['groupId']) not in seen:
            seen.add((q['inventoryId'], q['groupId'])); quotes.append(q)
    with wh.activity():
        c = wh.cursor()
        try:
            _load(c, cat, wh)
            # 先把该客户的票取进临时表，后面几个查询都读它，不再重复扫整月明细
            c.execute(f"""CREATE OR REPLACE TEMP TABLE cp AS SELECT billCode, billDate, accountUserTypeStr, accountUserName, provinceName, settleWeight,
                         billFeeIncome, centerFeeIncome FROM {_detail(wh, a, b)} WHERE {' AND '.join(_scope(req) + ['accountUserName=?'])}""", [a, b, l1])
            src, where, args = 'cp', 'true', []
            base = f'WITH {_priced(src, where)}'
            # 每天的票分别套用该客户的每个系统报价版本（不看生效期），吻合最多的版本 = 当天实际执行的报价
            daily = c.execute(f"""WITH p AS (SELECT billCode, billDate d, coalesce(provinceName,'') prov, coalesce(settleWeight,0)::DOUBLE w,
                         round(coalesce(billFeeIncome,0)+coalesce(centerFeeIncome,0),2)::DOUBLE actual FROM cp),
                  g AS (SELECT d, prov, w, actual, count(*) n FROM p GROUP BY ALL),
                  m AS (SELECT p.d, r.qid, any_value(r.qname) qname, sum(p.n) FILTER (WHERE abs(p.actual-{EXPECTED})<={TOL}) hit
                        FROM g p JOIN (SELECT DISTINCT qid, qname, prov, lo, hi, base, per, origin, carry FROM qr WHERE obj=?) r
                        ON r.prov=p.prov AND p.w>(CASE WHEN r.lo=0 THEN -1 ELSE r.lo END) AND p.w<=r.hi GROUP BY 1,2),
                  best AS (SELECT d, arg_max(qname, hit) q, max(hit) hit FROM m GROUP BY 1),
                  eff AS (SELECT p.d, count(*) n FROM p GROUP BY 1)
                  SELECT eff.d, eff.n, coalesce(best.hit,0), best.q FROM eff LEFT JOIN best USING (d) ORDER BY 1""", args+[l1]).fetchall()
            cells = c.execute(base + """ SELECT coalesce(zn,'（无报价）') zn, coalesce(qname,'') q, lo, hi, sum(n)::BIGINT n, coalesce(sum(n) FILTER (WHERE st='match'),0)::BIGINT ok,
                     sum(actual*n)/sum(n) actual, sum(expected*n)/sum(n) expected, min(prov) prov FROM k GROUP BY ALL ORDER BY q, zn, lo""", args).fetchall()
            samples = c.execute(f'WITH {_priced(src, where, keep_code=True)}' + """ SELECT billCode, d, prov, w, actual, expected, st, qname FROM k WHERE st<>'match'
                     ORDER BY abs(coalesce(actual-expected, actual)) DESC LIMIT 50""", args).fetchall()
            per, odd = periods(daily)
            pts_by = {}
            for x in per:
                if x['n'] and (x['quote'] is None or req.get('inferAll')):
                    pts_by[(x['from'], x['to'])] = c.execute("""SELECT coalesce(provinceName,'') prov, round(coalesce(settleWeight,0),2)::DOUBLE w,
                          round(coalesce(billFeeIncome,0)+coalesce(centerFeeIncome,0),2)::DOUBLE pr, count(*) n FROM cp
                          WHERE billDate BETWEEN ? AND ? GROUP BY ALL""", [dt.date.fromisoformat(x['from']), dt.date.fromisoformat(x['to'])]).fetchall()
        finally: c.close()
    for x in per: x['inferred'] = infer(pts_by.get((x['from'], x['to']), [])) if (x['from'], x['to']) in pts_by else None
    return {'quotes': quotes, 'periods': per, 'odd': odd,
            'daily': [[str(r[0]), r[1], r[2], r[3]] for r in daily],
            'cells': [list(r) for r in cells], 'samples': [[r[0], str(r[1]), *r[2:]] for r in samples]}


def periods(daily, min_rate=0.9):
    """按天吻合最多的系统报价（吻合率 ≥ 90%，否则记「无对应系统报价」）切分时段；
    夹在同一报价中间的单日异常并入前后时段，单独列为异常日。返回 (periods, odd_days)。"""
    segs = []
    for d, n, hit, q in daily:
        cur = q if n and hit/n >= min_rate else None
        if segs and segs[-1]['quote'] == cur: segs[-1].update(to=str(d), n=segs[-1]['n']+n, hit=segs[-1]['hit']+hit, days=segs[-1]['days']+1)
        else: segs.append({'from': str(d), 'to': str(d), 'quote': cur, 'n': n, 'hit': hit, 'days': 1})
    odd = []
    while True:      # 单日时段、前后报价相同 → 并入；先处理「无对应报价」的单日（异常多半是对不上）
        cand = [i for i in range(1, len(segs)-1) if segs[i]['days'] == 1 and segs[i-1]['quote'] == segs[i+1]['quote'] != segs[i]['quote']]
        if not cand: break
        i = min(cand, key=lambda i: (segs[i]['quote'] is not None, i))
        x = segs[i]; odd.append({'day': x['from'], 'n': x['n'], 'rate': x['hit']/x['n'] if x['n'] else 0})
        a, c = segs[i-1], segs[i+1]
        a.update(to=c['to'], n=a['n']+c['n'], hit=a['hit']+c['hit'], days=a['days']+c['days']+1)
        del segs[i:i+2]
    out = [{k: v for k, v in x.items() if k != 'days'} for x in segs]
    odd.sort(key=lambda o: o['day'])
    return out, odd


# ---------- 从实收反推报价 ----------
NICE = (1, 0.5, 0.1)


def _nicest(lo, hi):
    """(lo, hi] 区间里最「整」的重量分界：优先 1kg、0.5kg、0.1kg 的整数倍。"""
    for step in NICE:
        v = round(math.ceil(lo/step - 1e-9)*step, 2)
        if lo - 1e-9 <= v < hi - 1e-9: return v
    return round(lo, 2)


def infer(points, max_band=3.0, min_support=0.5):
    """points: [(省, 重量, 实收, 票数)] → 与系统报价同结构的 {'zones': [...], 'coverage': 吻合率}。
    1) 每省每个重量取票数最多的价格；2) 各省价格跳变处投票确定重量分界（≤ max_band）；
    3) 分界以上拟合「首重 + 续重单价 × 进位重量」；4) 价格表相同的省份合并为分区。"""
    from collections import defaultdict, Counter
    by = defaultdict(Counter)
    for p, w, pr, n in points:
        if w > 0: by[p][(round(w, 2), round(pr, 2))] += n
    mode = {}
    for p, cnt in by.items():
        best = {}
        for (w, pr), n in cnt.items():
            if n > best.get(w, (0, None))[0]: best[w] = (n, pr)
        mode[p] = sorted((w, pr, n) for w, (n, pr) in best.items())
    votes = Counter()
    for p, pts in mode.items():
        small = [x for x in pts if x[0] <= max_band and x[2] >= 2]
        for (w0, p0, n0), (w1, p1, n1) in zip(small, small[1:]):
            if p1 != p0: votes[_nicest(w0, w1)] += 1
    def eligible(v):     # 分界两侧 0.5kg 内都有数据的省份数
        return sum(1 for pts in mode.values() if any(v-0.5 < w <= v and n >= 2 for w, _, n in pts) and any(v < w <= v+0.5 and n >= 2 for w, _, n in pts))
    cuts = sorted(v for v, k in votes.items() if k >= 2 and k >= min_support*eligible(v))
    cuts = [c for c in cuts if c < max_band] + [max_band]
    def band_prices(pts):
        out = []
        for i, hi in enumerate(cuts):
            lo = cuts[i-1] if i else 0
            c = Counter()
            for w, pr, n in pts:
                if (w > lo or (lo == 0 and w >= 0)) and w <= hi: c[pr] += n
            out.append(c.most_common(1)[0][0] if c else None)
        return out
    def tail(pts):
        big = [(w, pr, n) for w, pr, n in pts if w > max_band]
        if sum(n for *_, n in big) < 3: return None
        best = None
        for carry in (1.0, 0.5, None):
            for origin in (0.0, 1.0):
                xs = [((math.ceil(w/carry - 1e-9)*carry if carry else w) - origin, pr, n) for w, pr, n in big]
                pairs = Counter()
                for (x0, p0, n0) in xs:
                    for (x1, p1, n1) in xs:
                        if x1 - x0 >= 0.999: pairs[round((p1-p0)/(x1-x0), 2)] += n0*n1
                if not pairs: continue
                per = pairs.most_common(1)[0][0]
                base = Counter(round(pr - per*x, 2) for x, pr, n in xs for _ in range(min(n, 50))).most_common(1)[0][0]
                hit = sum(n for x, pr, n in xs if abs(base + per*x - pr) <= TOL)
                if not best or hit > best[0]: best = (hit, {'base': base, 'perKg': per, 'origin': origin, 'carry': carry})
        return best[1] if best else None
    # 价格表兼容（双方都有数据的重量段价格相同）的省份合并为一个分区：票多的省份先定，样本稀的省份并入
    vol = {p: sum(n for *_, n in pts) for p, pts in mode.items()}
    def per_kg(pts):     # 本省超重件够多时的续重单价，参与分区比较（价格表相同、续重不同的省份分开）
        t = tail(pts) if sum(n for w, _, n in pts if w > max_band) >= 20 else None
        return t['perKg'] if t else None
    merged = []
    for p in sorted(mode, key=lambda p: -vol[p]):
        bp = band_prices(mode[p]) + [per_kg(mode[p])]
        for g in merged:
            if all(x is None or y is None or x == y for x, y in zip(bp, g['prices'])) and any(x is not None and x == y for x, y in zip(bp, g['prices'])):
                g['provs'].append(p); g['prices'] = [y if y is not None else x for x, y in zip(bp, g['prices'])]; break
        else: merged.append({'provs': [p], 'prices': bp})
    zones = []
    for i, g in enumerate(merged):
        tl = tail([x for p in g['provs'] for x in mode[p]])          # 续重在整个分区上合并拟合
        ranges = [{'lo': cuts[j-1] if j else 0.0, 'hi': hi, 'base': pr, 'perKg': 0.0, 'origin': 0.0, 'carry': None}
                  for j, (hi, pr) in enumerate(zip(cuts, g['prices'][:-1])) if pr is not None]
        if tl: ranges.append({'lo': max_band, 'hi': 999.0, **tl})
        # 低置信：票太少，或分区有续重而本省超重件不够、续重单价是借同区其他省份的
        own = {p: per_kg(mode[p]) for p in g['provs']}
        fitted = any(v is not None for v in own.values())
        weak = sorted(p for p in g['provs'] if vol[p] < 30 or (tl and fitted and own[p] is None))
        zones.append({'name': f'反推{i+1}区', 'provinces': sorted(g['provs']), 'ranges': ranges, 'complex': False,
                      'tickets': sum(vol[p] for p in g['provs']), 'weak': weak, 'tailPooled': bool(tl) and not fitted})
    total = sum(n for *_, n in points); hit = 0
    zone_of = {p: z for z in zones for p in z['provinces']}
    for p, w, pr, n in points:
        z = zone_of.get(p)
        if z and _price(z['ranges'], w) is not None and abs(_price(z['ranges'], w) - pr) <= TOL: hit += n
    return {'zones': zones, 'coverage': hit/total if total else 0, 'cuts': cuts}


def _price(ranges, w):
    for r in ranges:
        if (w > r['lo'] or (r['lo'] == 0 and w >= 0)) and w <= r['hi']:
            c = r.get('carry'); x = math.ceil(w/c - 1e-9)*c if c else w
            return round(r['base'] + r['perKg']*max(0.0, x - r['origin']), 2)
    return None


# ---------- 报价测算：按总部结算重量的 0.1kg 格子取真实成本 ----------
def _cells_sql(src, where):
    """单票真实成本拆项（与利润页同口径），按 省 × 总部结算重量 0.1kg 格汇总。"""
    return f"""WITH p AS (SELECT * FROM {src} WHERE {where}),
      s AS (SELECT waybill, sum(transit) tr, sum(dispatch) dp, sum(waybill_fee) wf FROM ship
            WHERE state IN (1,2) AND waybill IN (SELECT billCode FROM p) GROUP BY waybill),
      j AS (SELECT p.*, s.waybill IS NOT NULL m, coalesce(s.tr,0) tr, coalesce(s.dp,0) dp, coalesce(s.wf,0) wf FROM p LEFT JOIN s ON s.waybill=p.billCode)
      SELECT coalesce(provinceName,'') prov,
             CAST(CASE WHEN coalesce(settleWeight,0)<=0 THEN 0 WHEN settleWeight>30 THEN 30.1 ELSE ceil(settleWeight*10-1e-9)/10 END AS DOUBLE) hw,
             count(*) n, count(*) FILTER (WHERE m) m,
             sum(coalesce(billFeeIncome,0)+coalesce(centerFeeIncome,0))::DOUBLE price,
             sum(CASE WHEN m THEN tr+dp ELSE coalesce(transitFeeCost,0)-coalesce(zcByFee,0)-coalesce(zcOutcarFee,0)+coalesce(deliveryFeeCost,0) END)::DOUBLE base,
             sum(buyBillFeeCost)::DOUBLE bb, sum(zcByFee)::DOUBLE zc, sum(zcByFeeFlow)::DOUBLE zf, sum(policyFee)::DOUBLE pol,
             sum(billFineFeePolicy)::DOUBLE bfp
      FROM j GROUP BY ALL"""


def costs(wh, req):
    """某结算对象（或同类型全部客户、参考客户）在日期范围内按 省 × 0.1kg 的收入与成本拆项。"""
    a, b = _range(req)
    where, args = _scope(req), [a, b]
    similar = None
    if req.get('l1'): where.append('accountUserName=?'); args.append(req['l1'])
    elif req.get('t'): where.append('accountUserTypeStr=?'); args.append(req['t'])
    elif req.get('near') is not None: pass
    elif not req.get('all'): raise ValueError('请指定结算对象、类型或全网点')
    with wh.activity():
        c = wh.cursor()
        try:
            if req.get('near') is not None:                    # 均重相近（±0.1kg）、日均 100 票以上的结算对象，作新客户的重量结构参考
                try: near = float(req['near'])
                except (TypeError, ValueError): raise ValueError('均重须为数字')
                days = (b-a).days+1
                similar = [r[0] for r in c.execute(f"""SELECT l1 FROM {profit._cube(wh)} WHERE day BETWEEN ? AND ? AND l1<>'' {''.join(' AND '+x for x in profit._scope(req))}
                    GROUP BY 1 HAVING sum(n)>=? AND abs(sum(wt)/sum(n)-?)<=0.1 ORDER BY sum(n) DESC LIMIT 30""", [a, b, 100*days, near]).fetchall()]
                if not similar: raise ValueError(f'没有均重在 {near-0.1:.2f}~{near+0.1:.2f}kg 的客户，请换个均重或改用全网点')
                where.append('accountUserName IN (' + ','.join('?'*len(similar)) + ')'); args.extend(similar)
            cur = c.execute(_cells_sql(_detail(wh, a, b), ' AND '.join(where) or 'TRUE'), args)
            cols = [d[0] for d in cur.description]; rows = cur.fetchall()
            items = profit.params(wh)['items']
            try: cube = profit._cube(wh); rates, oprates = (profit.pub_rates(c, cube, items, a, b, k) for k in ('pub', 'op'))
            except ValueError: rates, oprates = {}, {}          # 立方体尚未生成：公共成本、线下操作成本按 0
        finally: c.close()
    n = sum(r[cols.index('n')] for r in rows)
    def per(rs):                                                # 跨月时按各月网点票数加权
        w = sum(x['n'] for x in rs.values())
        return sum(x['rate']*x['n'] for x in rs.values())/w if w else 0.0
    return {'cols': cols, 'rows': [list(r) for r in rows], 'pub': per(rates), 'op': per(oprates), 'tickets': n, 'similar': similar}


# ---------- 报价草稿：测算改价后保存的版本（quotes/drafts.json，全站共用） ----------
_drafts_lock = threading.Lock()
DRAFT_KEYS = ('title', 'customer', 'target', 'newName', 'newDaily', 'mix', 'period', 'from', 'to', 'biz', 'params', 'edits', 'table', 'summary')


def drafts(wh):
    try: d = json.loads((home(wh)/'drafts.json').read_text())
    except (OSError, ValueError): d = {}
    return {'items': d.get('items') or []}


def save_draft(wh, req):
    """新增或删除一个报价草稿。草稿只保存页面状态与最终价格表，不影响系统报价。"""
    with _drafts_lock:
        items = drafts(wh)['items']
        if req.get('delete'):
            items = [x for x in items if x['id'] != req['delete']]
        else:
            d = {k: req.get(k) for k in DRAFT_KEYS}
            if not str(d.get('title') or '').strip() or not d.get('customer'): raise ValueError('草稿须有名称和客户')
            if len(json.dumps(d, ensure_ascii=False)) > 300_000: raise ValueError('草稿内容过大')
            d.update(id=uuid.uuid4().hex, title=str(d['title']).strip()[:60], saved=dt.datetime.now().isoformat(timespec='seconds'))
            items = ([d] + items)[:500]
        p = home(wh)/'drafts.json'; p.parent.mkdir(parents=True, exist_ok=True); tmp = p.with_name(p.name+'.tmp')
        tmp.write_text(json.dumps({'items': items}, ensure_ascii=False)); os.replace(tmp, p)
    return {'items': items}
