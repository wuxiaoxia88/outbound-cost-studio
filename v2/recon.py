"""出港账单 × 总部盈亏明细 逐日对账：差异按原因分类，能解释的只记账，说不清的才提醒。

口径（2026-12-05 实测、用户确认）：
- 出港中转费 = 总部 transitFeeCost − 包月费 zcByFee − 出车费 zcOutcarFee；重量以出港账单结算重量为准。
- 拦截/退改产生的中转费出港账单照扣、总部记在增值费里，网点自己承担，只记账不提醒（突然变多才提醒）。
结果存 profit/recon.json（按日，带明细文件时间和出港库版本，未变化不重算），不写主库。
"""
import datetime as dt
import json
import os
import statistics

from v2 import profit

DAYS = 31                  # 对账最近 31 个明细日
SHIP_WINDOW = 15           # 出港有、总部没有：在前后 15 天的总部明细里都找不到才算
TOL = 0.005
SCHEMA = 1
# 提醒阈值（2026-12-05 用户确认）
LIMITS = {'hqOnly': 200, 'shipOnly': 50, 'unexpN': 100, 'unexpAmt': 100, 'dpAmt': 300, 'dpShare': 0.03, 'heavyAmt': 500, 'vasRatio': 1.5}
VAS = "(coalesce(product,'') LIKE '%拦截%' OR coalesce(product,'') LIKE '%退改%')"


def _path(wh): return profit.home(wh)/'recon.json'


def load(wh):
    try: d = json.loads(_path(wh).read_text())
    except (OSError, ValueError): return {'days': {}}
    return d if d.get('schema') == SCHEMA else {'days': {}}


def _save(wh, d):
    p = _path(wh); p.parent.mkdir(parents=True, exist_ok=True); tmp = p.with_name(p.name+'.tmp')
    tmp.write_text(json.dumps({**d, 'schema': SCHEMA}, ensure_ascii=False)); os.replace(tmp, p)


def _src(files): return '[' + ','.join(profit.sql_str(f) for f in files) + ']'


def _ship_sql(where):
    return f"""SELECT waybill, count(*) FILTER (WHERE state=1) AS live, sum(transit)::DOUBLE AS tr, sum(dispatch)::DOUBLE AS dp,
               max(weight) FILTER (WHERE state=1)::DOUBLE AS w, bool_or({VAS}) AS vas FROM ship WHERE state IN (1,2) AND {where} GROUP BY 1"""


def _joined(day_file):
    """总部当天明细左连出港（按运单号，不限出港日期）。"""
    h = f"read_parquet({profit.sql_str(day_file)})"
    return f"""WITH h AS (SELECT billCode, coalesce(businessType,'') AS biz, settleWeight::DOUBLE AS hw,
                 (coalesce(transitFeeCost,0)-coalesce(zcByFee,0)-coalesce(zcOutcarFee,0))::DOUBLE AS htr, coalesce(deliveryFeeCost,0)::DOUBLE AS hdp FROM {h}),
          s AS ({_ship_sql(f"waybill IN (SELECT billCode FROM {h})")}),
          j AS (SELECT h.*, s.waybill IS NOT NULL AS m, s.tr, s.dp, s.w, coalesce(s.vas,false) AS vas,
                       abs(coalesce(s.w,-1)-h.hw)<=0.001 AS sw FROM h LEFT JOIN s ON s.waybill=h.billCode)"""


def day_stats(c, day, files):
    """一天的对账数字。files：{日期: 明细文件}。"""
    f = files[day]
    r = c.execute(_joined(f)+f"""SELECT
        count(*) FILTER (WHERE biz='本网点的件'), count(*) FILTER (WHERE biz='本网点的件' AND NOT m), count(*) FILTER (WHERE m),
        count(*) FILTER (WHERE m AND vas AND abs(tr-htr)>{TOL}), coalesce(sum(tr-htr) FILTER (WHERE m AND vas AND abs(tr-htr)>{TOL}),0),
        count(*) FILTER (WHERE m AND NOT vas AND NOT sw AND w>hw), coalesce(sum(tr-htr) FILTER (WHERE m AND NOT vas AND NOT sw AND w>hw),0),
        count(*) FILTER (WHERE m AND NOT vas AND NOT sw AND w<hw),
        count(*) FILTER (WHERE m AND NOT vas AND sw AND abs(tr-htr)>{TOL}), coalesce(sum(tr-htr) FILTER (WHERE m AND NOT vas AND sw AND abs(tr-htr)>{TOL}),0),
        count(*) FILTER (WHERE m AND abs(dp-hdp)>{TOL}), coalesce(sum(dp-hdp) FILTER (WHERE m AND abs(dp-hdp)>{TOL}),0)
        FROM j""").fetchone()
    d0 = dt.date.fromisoformat(day)
    near = [files[k] for k in files if abs((dt.date.fromisoformat(k)-d0).days) <= SHIP_WINDOW]
    so = c.execute(f"""SELECT count(*) FROM ship s WHERE s.state=1 AND s.day=? AND NOT EXISTS
        (SELECT 1 FROM read_parquet({_src(near)}) h WHERE h.billCode=s.waybill)""", [d0]).fetchone()[0]
    keys = ('own', 'hqOnly', 'matched', 'vasN', 'vasAmt', 'heavyN', 'heavyAmt', 'lightN', 'unexpN', 'unexpAmt', 'dpN', 'dpAmt')
    out = {k: (round(float(v), 3) if isinstance(v, float) else int(v or 0)) for k, v in zip(keys, r)}
    out['shipOnly'] = int(so)
    return out


def build(c, wh, today=None):
    """重算最近 DAYS 个明细日里明细或出港库有变化的日期。"""
    files = {k: v for k, v in profit.detail_files(wh).items()}
    if not files: return load(wh)
    version = wh.version(c); d = load(wh); keep = sorted(files)[-DAYS:]
    for day in keep:
        stamp = f"{files[day].stat().st_mtime}-{version}"
        if d['days'].get(day, {}).get('stamp') == stamp: continue
        d['days'][day] = {**day_stats(c, day, files), 'stamp': stamp}
    d['days'] = {k: d['days'][k] for k in keep if k in d['days']}
    d['built'] = dt.datetime.now().isoformat(timespec='seconds'); d['limits'] = LIMITS
    _save(wh, d)
    return d


def flags(days):
    """按日给出超过阈值的检查项。days：按日期排序的 [(日期, 数字)]。"""
    out = {}
    for i, (day, x) in enumerate(days):
        prev = sorted(v['vasAmt'] for _, v in days[max(0, i-7):i])
        med = statistics.median(prev) if prev else None
        f = []
        if x['hqOnly'] > LIMITS['hqOnly']: f.append('hqOnly')
        if x['shipOnly'] > LIMITS['shipOnly']: f.append('shipOnly')
        if x['unexpN'] > LIMITS['unexpN'] or x['unexpAmt'] > LIMITS['unexpAmt']: f.append('unexp')
        if x['dpAmt'] > LIMITS['dpAmt'] or (x['matched'] and x['dpN']/x['matched'] > LIMITS['dpShare']): f.append('dp')
        if x['heavyAmt'] > LIMITS['heavyAmt']: f.append('heavy')
        if len(prev) >= 3 and med and x['vasAmt'] > med*LIMITS['vasRatio']: f.append('vas')
        out[day] = f
    return out


TEXT = {'hqOnly': lambda x: f"总部有、出港没有 {x['hqOnly']:,} 票", 'shipOnly': lambda x: f"出港有、总部没有 {x['shipOnly']:,} 票",
        'unexp': lambda x: f"说不清的中转费差额 {x['unexpN']:,} 票 / {x['unexpAmt']:,.0f} 元", 'dp': lambda x: f"派费不一致 {x['dpN']:,} 票 / {x['dpAmt']:,.0f} 元",
        'heavy': lambda x: f"出港重量比总部重多扣中转费 {x['heavyAmt']:,.0f} 元", 'vas': lambda x: f"拦截/退改多扣中转费 {x['vasAmt']:,.0f} 元（比前 7 天明显多）"}


def status(wh):
    d = load(wh); days = sorted(d['days'].items()); fl = flags(days)
    rows = [{'day': k, **{a: b for a, b in v.items() if a != 'stamp'}, 'flags': fl[k]} for k, v in days]
    last = rows[-1] if rows else None
    return {'rows': rows, 'limits': LIMITS, 'built': d.get('built'),
            'alerts': [{'day': last['day'], 'text': TEXT[k](last)} for k in last['flags']] if last else []}


KINDS = {'unexp': f"m AND NOT vas AND sw AND abs(tr-htr)>{TOL}", 'heavy': "m AND NOT vas AND NOT sw AND w>hw",
         'vas': f"m AND vas AND abs(tr-htr)>{TOL}", 'dp': f"m AND abs(dp-hdp)>{TOL}", 'hqOnly': "biz='本网点的件' AND NOT m"}


def waybills(wh, req):
    """某天某类差异的运单清单（最多 5000 票），供下载核查。"""
    day, kind = str(req.get('day') or ''), req.get('kind')
    files = profit.detail_files(wh)
    if day not in files: raise ValueError('没有这一天的总部明细')
    with wh.activity():
        c = wh.cursor()
        try:
            if kind == 'shipOnly':
                d0 = dt.date.fromisoformat(day); near = [files[k] for k in files if abs((dt.date.fromisoformat(k)-d0).days) <= SHIP_WINDOW]
                rows = c.execute(f"""SELECT waybill, customer, province, weight::DOUBLE, transit::DOUBLE, dispatch::DOUBLE FROM ship s WHERE s.state=1 AND s.day=? AND NOT EXISTS
                    (SELECT 1 FROM read_parquet({_src(near)}) h WHERE h.billCode=s.waybill) ORDER BY waybill LIMIT 5000""", [d0]).fetchall()
                return {'headers': ['运单号', '客户', '省份', '出港重量', '出港中转费', '出港派费'], 'rows': [list(r) for r in rows]}
            if kind not in KINDS: raise ValueError('差异类型无效')
            rows = c.execute(_joined(files[day])+f"""SELECT billCode, biz, hw, w, htr, tr, tr-htr, hdp, dp, dp-hdp FROM j WHERE {KINDS[kind]} ORDER BY abs(coalesce(tr-htr,0))+abs(coalesce(dp-hdp,0)) DESC LIMIT 5000""").fetchall()
        finally: c.close()
    return {'headers': ['运单号', '件类型', '总部重量', '出港重量', '总部中转（减包月、出车）', '出港中转', '中转差', '总部派费', '出港派费', '派费差'],
            'rows': [[None if v is None else (round(v, 4) if isinstance(v, float) else v) for v in r] for r in rows]}
