"""网点政策：解释导入的政策手册（profit/policy/rules.json），算月度进度、新增一票的边际政策和变化提醒。

只解释能从公式原文确定的几类：普惠分层、按票固定奖罚（含一客一价）、按基数奖罚（1~3kg）、闲置费指标。
其余（密度打折、二级中转、重货按 kg）列为「其他」，已体现在出港中转费或总部明细里。
件量用出港账单（T-1，比总部明细早两天），与总部「计量寄件量」口径可能略有差别，结果标为估算。
"""
import calendar
import datetime as dt
import json
import re
import statistics

from . import profit

TIER = re.compile(r'(\d+)\s*<\s*日日计量寄件量\s*<=\s*(\d+|∞)')
PUHUI = re.compile(r'计费寄件量[×*]\s*([\d.]+)\s*[×*]\s*0\s*元/票\s*\+\s*计费寄件量[×*]\s*([\d.]+)\s*[×*]\s*([\d.]+)\s*元/票')
FLAT = re.compile(r'^(奖励|罚款)\s*[:：]\s*计费寄件量\s*[×*]\s*([\d.]+)\s*元/票$')
OVER = re.compile(r'^奖励\s*[:：]\s*\(计费寄件量-(.+?)\)\s*[×*]\s*([\d.]+)\s*元/票$')
UNDER = re.compile(r'^罚款\s*[:：]\s*\((.+?)-计费寄件量\)\s*[×*]\s*([\d.]+)\s*元/票$')
IDLE = re.compile(r'^罚款\s*[:：]\s*\((.+?)-计量寄件量\)\s*[×*]\s*([\d.]+)\s*元/票$')
SEG = re.compile(r'([\d.]+)\s*-\s*([\d.]+)\s*kg', re.I)
ALERT_POLICY, ALERT_FEE = 0.03, 0.02          # 政策单票变化、费用单价变化（元/票）达到即提醒


def rules(wh):
    try: return json.loads((profit.home(wh)/'policy'/'rules.json').read_text())
    except (OSError, ValueError): return None


def _seg(text):
    m = SEG.search(text or '')
    return (float(m.group(1)), float(m.group(2))) if m else (0.0, 999.0)


def _in(seg, w):
    lo, hi = seg
    return (w > lo or (lo == 0 and w >= 0)) and w <= hi


def interpret(r, day):
    """某天有效的出港条款 → 可计算的规则。"""
    day = str(day); out = {'puhui': [], 'flat': [], 'account': {}, 'base': [], 'idle': [], 'other': [], 'ending': []}
    seen = set()
    for c in (r or {}).get('clauses') or []:
        if not (c['start'] <= day <= c['end']): continue
        f, name, seg = (c.get('formula') or '').strip(), c.get('name') or '', _seg(c.get('weight'))
        out['ending'].append((c['end'], name))
        m = PUHUI.search(f); t = TIER.search(c.get('measure') or '')
        if m and t:
            out['puhui'].append({'lo': int(t.group(1)), 'hi': None if t.group(2) == '∞' else int(t.group(2)),
                                 'rate': round(float(m.group(2))*float(m.group(3)), 6), 'name': name}); continue
        m = FLAT.match(f)
        if m:
            amt = float(m.group(2)) * (1 if m.group(1) == '奖励' else -1)
            if c.get('objType') == '客户' or c.get('account'):
                out['account'][str(c.get('account') or c.get('object'))] = {'amount': amt, 'name': name, 'object': c.get('object')}
            elif (name, seg, amt) not in seen:
                seen.add((name, seg, amt))
                out['flat'].append({'name': name, 'seg': seg, 'amount': amt, 'scatter': '散件' in name})
            continue
        m, u = OVER.match(f), UNDER.match(f)
        if m or u:
            g = m or u; key = (name, g.group(1))
            b = next((x for x in out['base'] if (x['name'], x['baseName']) == key), None)
            if not b: b = {'name': name, 'code': c['code'], 'baseName': g.group(1), 'seg': seg, 'reward': 0.0, 'penalty': 0.0}; out['base'].append(b)
            b['reward' if m else 'penalty'] = float(g.group(2)); continue
        m = IDLE.match(f)
        if m:
            if not any(x['code'] == c['code'] for x in out['idle']):
                out['idle'].append({'name': name, 'code': c['code'], 'baseName': m.group(1), 'penalty': float(m.group(2))})
            continue
        if name not in {x['name'] for x in out['other']}: out['other'].append({'name': name, 'formula': f[:80]})
    out['puhui'].sort(key=lambda x: x['lo'])
    out['ending'] = sorted(set(out['ending']))
    return out


def base_value(r, code, base_name, ym):
    """某政策某基数在 ym 月的值；按有效期挑与该月重叠的那一行。"""
    y, m = map(int, ym.split('-')); first, last = f'{ym}-01', f'{ym}-{calendar.monthrange(y, m)[1]:02d}'
    rows = [b for b in (r or {}).get('bases') or [] if b['code'] == code and b['base'] == base_name and b['start'] <= last and (b['end'] or '9999') >= first]
    rows.sort(key=lambda b: b['start'], reverse=True)
    for b in rows:
        if (b.get('months') or {}).get(ym) is not None: return b['months'][ym]
    return None


def puhui_rate(tiers, n):
    for t in tiers:
        if n > t['lo'] and (t['hi'] is None or n <= t['hi']): return t
    return tiers[0] if tiers else None


def _daily(wh, a, b):
    """出港账单每日票数、1~3kg 与 1~1.5kg 票数（state=1 生效运单）。"""
    with wh.snapshot() as (c, _):
        rows = c.execute("""SELECT day, count(*), count(*) FILTER (WHERE weight>1 AND weight<=3), count(*) FILTER (WHERE weight>1 AND weight<=1.5)
                            FROM ship WHERE state=1 AND day BETWEEN ? AND ? GROUP BY 1 ORDER BY 1""", [a, b]).fetchall()
    return [(str(d), int(n), int(n13), int(n115)) for d, n, n13, n115 in rows]


def progress(wh, today=None):
    """本月政策进度（估算）：普惠档位、1~3kg 超基数、闲置费指标，以及即将到期的政策。"""
    today = today or dt.date.today(); r = rules(wh)
    if not r: return {'rules': None}
    end = today - dt.timedelta(days=1); first = end.replace(day=1); ym = f'{first.year:04d}-{first.month:02d}'
    dim = calendar.monthrange(first.year, first.month)[1]
    rule = interpret(r, end); days = _daily(wh, first, end)
    n_days = len(days); mtd = sum(x[1] for x in days); avg = mtd/n_days if n_days else 0; left = dim - n_days
    out = {'rules': {'source': r.get('source'), 'imported': r.get('imported')}, 'month': ym, 'asOf': str(end), 'days': n_days, 'daysInMonth': dim,
           'tickets': mtd, 'avgDaily': avg, 'basis': '出港账单票数（估算，与总部计量口径可能略有差别）'}
    if rule['puhui'] and days:
        last = days[-1]; t = puhui_rate(rule['puhui'], last[1]); nxt = next((x for x in rule['puhui'] if x['lo'] >= last[1]), None)
        out['puhui'] = {'day': last[0], 'tickets': last[1], 'rate': t['rate'], 'tier': f"{t['lo']:,}~{t['hi']:,}" if t['hi'] else f">{t['lo']:,}",
                        'nextAt': nxt['lo'] if nxt else None, 'nextRate': nxt['rate'] if nxt else None,
                        'gap': (nxt['lo'] - last[1] + 1) if nxt else None}
    for b in rule['base']:
        total = base_value(r, b['code'], b['baseName'], ym)
        if total is None or not days: continue
        lo, hi = b['seg']; col = 3 if (lo, hi) == (1.0, 1.5) else 2
        daily = total/dim; got = [x[col] for x in days]
        val = sum(max(0, n-daily)*b['reward'] - max(0, daily-n)*b['penalty'] for n in got)
        out.setdefault('bases', []).append({'name': b['name'], 'seg': f'{lo:g}-{hi:g}kg', 'monthBase': total, 'dailyBase': daily, 'mtd': sum(got),
                                            'mtdBase': daily*n_days, 'reward': b['reward'], 'penalty': b['penalty'], 'value': val,
                                            'projected': val + (val/n_days*left if n_days else 0)})
    for i in rule['idle']:
        target = base_value(r, i['code'], i['baseName'], ym)
        if target is None: continue
        proj = mtd + avg*left; short = max(0, target-proj)
        out.setdefault('idle', []).append({'name': i['name'], 'target': target, 'mtd': mtd, 'projected': proj, 'shortfall': short,
                                           'penalty': short*i['penalty'], 'perTicket': i['penalty'],
                                           'needDaily': (target-mtd)/left if left else None, 'avgDaily': avg})
    soon = str(today + dt.timedelta(days=14))
    groups = {}
    for e, n in rule['ending']:
        if e <= soon: groups.setdefault(e, []).append(n)
    out['ending'] = [{'end': e, 'names': ns} for e, ns in sorted(groups.items())]          # 按到期日合并
    out['other'] = [x['name'] for x in rule['other']]
    return out


def marginal(wh, today=None, account=None, daily=None):
    """新增一票（非散件）在各重量段能拿到的政策（元/票，正数为补贴），以及当月闲置费未达标时的额外价值。"""
    today = today or dt.date.today(); r = rules(wh)
    if not r: return None
    p = progress(wh, today); rule = interpret(r, p['asOf'])
    n = daily if daily is not None else (p.get('puhui') or {}).get('tickets') or p.get('avgDaily') or 0
    tier = puhui_rate(rule['puhui'], n)
    def at(w):
        parts = []
        if tier: parts.append(('普惠', tier['rate']))
        for f in rule['flat']:
            if not f['scatter'] and _in(f['seg'], w): parts.append((f['name'], f['amount']))
        if account and account in rule['account']: parts.append(('一客一价', rule['account'][account]['amount']))
        for b in p.get('bases') or []:
            lo, hi = map(float, b['seg'][:-2].split('-'))
            if _in((lo, hi), w): parts.append((b['name'], b['reward'] if b['mtd'] >= b['mtdBase'] else b['penalty']))   # 超基数得奖；未超则少罚
        return parts
    points = [0.5, 1.0, 1.2, 1.5, 2.0, 3.0, 5.0]
    idle = sum(x['perTicket'] for x in p.get('idle') or [] if x['shortfall'] > 0)
    return {'asOf': p['asOf'], 'dailyTickets': n, 'avgDaily': p.get('avgDaily'), 'puhuiTier': tier, 'idleExtra': idle,
            'tiers': [{'lo': t['lo'], 'hi': t['hi'], 'rate': t['rate']} for t in rule['puhui']],
            'idle': [{'target': x['target'], 'shortfall': x['shortfall'], 'perTicket': x['perTicket'], 'avgDaily': x['avgDaily'], 'penalty': x['penalty']} for x in p.get('idle') or []],
            'daysLeft': p['daysInMonth'] - p['days'], 'month': p['month'],
            'bands': [{'w': w, 'parts': [{'name': k, 'amount': v} for k, v in at(w)], 'total': round(sum(v for _, v in at(w)), 4)} for w in points]}


def policy_at(wh, w, today=None, account=None):
    """单个重量的边际政策合计（元/票，正数为补贴）；供报价测算按格子取用。"""
    m = marginal(wh, today, account)
    if not m: return None
    b = next((x for x in m['bands'] if w <= x['w']), m['bands'][-1])
    return b['total']


def alerts(wh, days=7):
    """总部明细最近一天与此前 7 天相比：面单政策单票值（分重量段）、包月费、出港中转/派费（按当天格子结构折算）的变化。"""
    with wh.activity():
        c = wh.cursor()
        try:
            cube = profit._cube(wh)
            last = c.execute(f"SELECT max(day) FROM {cube} WHERE biz='本网点的件'").fetchone()[0]
            if not last: return []
            lo = last - dt.timedelta(days=days)
            grp = "CASE WHEN wcell<=1 THEN '1kg以内' WHEN wcell<=1.5 THEN '1~1.5kg' WHEN wcell<=3 THEN '1.5~3kg' ELSE '3kg以上' END"
            pol = c.execute(f"""SELECT day, {grp} g, sum(bfp)/sum(n), sum(n) FROM {cube} WHERE biz='本网点的件' AND day BETWEEN ? AND ? GROUP BY 1,2""", [lo, last]).fetchall()
            zc = c.execute(f"SELECT day, sum(zc)/sum(n) FROM {cube} WHERE biz='本网点的件' AND day BETWEEN ? AND ? GROUP BY 1", [lo, last]).fetchall()
            fee = c.execute(f"""WITH t AS (SELECT prov, wcell, sum(m) m, sum(otr) tr, sum(odp) dp FROM {cube} WHERE biz='本网点的件' AND day=? GROUP BY ALL HAVING sum(m)>0),
                 r AS (SELECT prov, wcell, sum(otr)/sum(m) tr, sum(odp)/sum(m) dp FROM {cube} WHERE biz='本网点的件' AND day>=? AND day<? GROUP BY ALL HAVING sum(m)>=10)
                 SELECT sum(t.m), sum(t.tr - t.m*r.tr)/sum(t.m), sum(t.dp - t.m*r.dp)/sum(t.m) FROM t JOIN r USING (prov, wcell)""", [last, lo, last]).fetchone()
        finally: c.close()
    out = []
    for g in ('1kg以内', '1~1.5kg', '1.5~3kg', '3kg以上'):
        today_v = [v for d, k, v, n in pol if d == last and k == g and n >= 300]
        ref = [v for d, k, v, n in pol if d < last and k == g and n >= 300]
        if today_v and len(ref) >= 3:
            delta = today_v[0] - statistics.median(ref)
            limit = ALERT_POLICY if g == '1kg以内' else ALERT_POLICY*2
            if abs(delta) >= limit:
                out.append({'day': str(last), 'kind': '面单政策', 'item': g, 'delta': -delta,
                            'text': f"{g} 面单政策单票{'多返' if delta < 0 else '少返'} {abs(delta):.3f} 元（与前 {days} 天中位数比）"
                                    + ('；1~3kg 按日基数计奖，件量变化也会引起' if g != '1kg以内' else '')})
    zt = [v for d, v in zc if d == last]; zr = [v for d, v in zc if d < last]
    if zt and len(zr) >= 3 and abs(zt[0]-statistics.median(zr)) >= 0.01:
        d = zt[0]-statistics.median(zr)
        out.append({'day': str(last), 'kind': '包月费', 'item': '单票', 'delta': d, 'text': f"包月费单票{'上涨' if d > 0 else '下降'} {abs(d):.3f} 元"})
    if fee and fee[0]:
        for name, d in (('出港中转费', fee[1]), ('出港派费', fee[2])):
            if d is not None and abs(d) >= ALERT_FEE:
                out.append({'day': str(last), 'kind': '费用单价', 'item': name, 'delta': d,
                            'text': f"{name}同格子单价{'上涨' if d > 0 else '下降'} {abs(d):.3f} 元/票（已剔除流向、重量结构变化）"})
    return out


def watch(wh, today=None):
    from . import profile
    try: return profile.watchlist(wh, today)
    except ValueError: return []


def unpriced(wh, today=None):
    from . import profile
    try: return profile.unpriced(wh, today)
    except ValueError: return []


def unpriced_text(u):
    who = f"结算对象 {u['name']} · 面单账号 {u['account'] or '（空）'}" if u['name'] else '无结算对象的件'
    return (f"未设价格：{who}，{u['from'][5:]}~{u['to'][5:]} 有 {u['zero']:,} 票收入为 0（占 {u['zero']/u['n']:.0%}），"
            f"已扣中转派费 {u['fee']:,.0f} 元，请核对客户价格或结算对象")


def status(wh, today=None):
    r = rules(wh)
    from . import recon
    rc = recon.status(wh)['alerts']
    up = unpriced(wh, today)
    if not r: return {'rules': None, 'watch': watch(wh, today), 'recon': rc, 'unpriced': up}
    try: al = alerts(wh)
    except ValueError: al = []
    return {'progress': progress(wh, today), 'marginal': marginal(wh, today), 'alerts': al, 'watch': watch(wh, today), 'recon': rc, 'unpriced': up,
            'rules': {'source': r.get('source'), 'imported': r.get('imported'), 'clauses': len(r.get('clauses') or [])}}


def message(st):
    """Bark 推送文字：标题 + 正文。"""
    p = st.get('progress') or {}; lines = []
    if p.get('puhui'):
        x = p['puhui']; lines.append(f"普惠：{x['day'][5:]} {x['tickets']:,} 票，档位 {x['tier']}，{x['rate']:.4f} 元/票"
                                     + (f"；再多 {x['gap']:,} 票升档（{x['nextRate']:.4f}）" if x.get('gap') else ''))
    for b in p.get('bases') or []:
        lines.append(f"{b['seg']}：本月 {b['mtd']:,} 票 / 进度基数 {b['mtdBase']:,.0f}，预计月奖罚 {b['projected']:+,.0f} 元")
    warn = False
    for i in p.get('idle') or []:
        if i['shortfall'] > 0:
            warn = True
            need = f"；剩余每天需 {i['needDaily']:,.0f} 票" if i.get('needDaily') else ''
            lines.append(f"⚠ 闲置费：指标 {i['target']:,}，按日均 {i['avgDaily']:,.0f} 预计差 {i['shortfall']:,.0f} 票，罚约 {i['penalty']:,.0f} 元{need}")
        else: lines.append(f"闲置费：预计达标（指标 {i['target']:,}）")
    for e in p.get('ending') or []:
        warn = True; lines.append(f"⚠ {e['end']} 到期 {len(e['names'])} 项政策：{'、'.join(e['names'][:6])}{' 等' if len(e['names']) > 6 else ''}，请提前续办")
    for a in st.get('alerts') or []:
        warn = True; lines.append(f"⚠ {a['day'][5:]} {a['text']}")
    for a in st.get('recon') or []:
        warn = True; lines.append(f"⚠ {a['day'][5:]} 对账：{a['text']}")
    for u in st.get('unpriced') or []:
        warn = True; lines.append(f"⚠ {unpriced_text(u)}")
    for w in st.get('watch') or []:
        warn = True; lines.append(f"⚠ 客户 {w['name']}（日均 {w['daily']:,.0f} 票）：{'；'.join(w['reasons'])}")
    title = f"瑞安二部政策{'提醒' if warn else '日报'} · {p.get('month', '')} 截至 {str(p.get('asOf', ''))[5:]}"
    return title, '\n'.join(lines) or '暂无政策数据'
