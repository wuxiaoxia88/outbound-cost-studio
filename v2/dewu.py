"""得物品牌直发普件（总部盈亏明细件类型「非关系网点的件」）的网点收入：总部按省份 × 重量段的结算标准付给揽收网点。

口径（2026-12-06 用户确认）：
- 总部出单号、面单总部承担，结算周期 1~3 个月，结算对象是揽收网点；业务员只拿网点付的取件费（在线下操作成本里）。
- 网点收入 = 总部结算金额（直链结算同步逐票，没有的按本结算标准）。
- 2026-12-08 用户与总部财务确认：成本和普通件一样，出港账单中转 + 派费 + 面单 0.1 照扣，政策返利照加，
  再扣线下操作（含取件）和公共成本。（取代 12-06 的"出港先挂的扣款结算时清零"。）
结算标准从 2026 年 8 月、11 月直链结算账单反推（1~3kg 按省固定，3kg 以上件不到 0.5%，按首重 + 续重估算）。
用户拿到总部完整标准后，可在数据目录 profit/dewu_rates.json 覆盖（结构同 DEFAULT），立方体会自动重算。
"""
import hashlib
import json

BIZ = '非关系网点的件'
# 省份：[≤1kg, ≤2kg, ≤3kg, 4kg, 之后每 kg]
DEFAULT = {
    'default': [1.87, 2.87, 3.87, 7.67, 1.80],
    '江苏': [1.67, 2.27, 2.97, 4.17, 0.80], '浙江': [1.67, 2.27, 2.97, 4.17, 0.80], '安徽': [1.67, 2.27, 2.97, 4.17, 0.80],
    '上海': [1.92, 2.67, 3.27, 4.17, 0.80],
    '北京': [2.37, 3.37, 4.37, 8.17, 1.80],
    '海南': [4.07, 6.97, 9.87, 19.74, 4.94],
    '内蒙古': [5.57, 9.47, 13.47, 20.47, 5.00], '甘肃': [5.57, 9.47, 13.47, 20.47, 5.00],
    '青海': [5.57, 9.47, 13.47, 20.47, 5.00], '宁夏': [5.57, 9.47, 13.47, 20.47, 5.00],
    '新疆': [9.57, 19.47, 29.47, 58.94, 14.74],
    '西藏': [11.57, 21.97, 32.47, 64.94, 16.24],
}


def rates(path=None):
    """数据目录有 dewu_rates.json 时用它（只认结构正确的省份行），否则用 DEFAULT。"""
    out = dict(DEFAULT)
    if path:
        try: d = json.loads(path.read_text())
        except (OSError, ValueError): d = None
        if isinstance(d, dict):
            for k, v in d.items():
                if isinstance(k, str) and isinstance(v, list) and len(v) == 5 and all(isinstance(x, (int, float)) and x >= 0 for x in v): out[k] = [float(x) for x in v]
    return out


def stamp(r): return hashlib.sha1(json.dumps(r, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:12]


def short_sql(col):
    return f"regexp_replace(coalesce({col},''), '(维吾尔|壮族|回族)?自治区$|省$|市$', '')"


def join_sql(r, prov):
    """LEFT JOIN 子句：按省份简称连费率表 dr，再交叉连 default 行 dd。"""
    rows = ','.join(f"('{k.replace(chr(39), '')}',{v[0]},{v[1]},{v[2]},{v[3]},{v[4]})" for k, v in r.items() if k != 'default')
    d = r['default']
    return (f"LEFT JOIN (VALUES {rows}) dr(prov, a1, a2, a3, a4, st) ON dr.prov={prov} "
            f"CROSS JOIN (SELECT {d[0]} a1, {d[1]} a2, {d[2]} a3, {d[3]} a4, {d[4]} st) dd")


def amount_sql(w):
    """单票结算金额：w 为结算重量（kg）；需配合 join_sql。"""
    f = lambda k: f"coalesce(dr.{k}, dd.{k})"
    return (f"CASE WHEN {w}<=1 THEN {f('a1')} WHEN {w}<=2 THEN {f('a2')} WHEN {w}<=3 THEN {f('a3')} "
            f"ELSE {f('a4')} + greatest(ceil({w})-4, 0)*{f('st')} END")


def amount(r, prov, w):
    """Python 版，测试与核对用。"""
    import math
    x = r.get(prov) or r['default']
    if w <= 1: return x[0]
    if w <= 2: return x[1]
    if w <= 3: return x[2]
    return x[3] + max(math.ceil(w)-4, 0)*x[4]
