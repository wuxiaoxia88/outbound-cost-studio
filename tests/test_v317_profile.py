"""客户画像与客户跳红名单：只用合成的利润立方体。"""
import contextlib
import datetime as dt
from pathlib import Path
import tempfile
import unittest

import duckdb

from v2 import profile, policy


class FakeWarehouse:
    def __init__(self, root):
        self.home = root/'v2'; self.home.mkdir(parents=True); (root/'profit'/'cube').mkdir(parents=True)
        self.con = duckdb.connect()

    @contextlib.contextmanager
    def activity(self): yield

    def cursor(self): return self.con.cursor()


# 每天：甲 400 票 1.2kg 发江苏，赚钱；乙 前 24 天 400 票、最后 7 天 100 票，0.8kg 发四川，亏钱。
A = dict(prov='江苏', w=1.2, inc=3.0, base=2.0, pol=-1.7)      # 成本 2.0+1.05+0.08-1.7+0.3 = 1.73
B = dict(prov='四川', w=0.8, inc=2.0, base=2.5, pol=-1.0)      # 成本 2.93
C = dict(prov='新疆', w=1.2, inc=3.0, base=1.0, pol=0.0, biz='非关系网点的件')   # 直联分润件，成本 2.43
DAYS = [dt.date(2026, 11, 1)+dt.timedelta(days=k) for k in range(31)]


def write_cube(root):
    con = duckdb.connect()
    for i, d in enumerate(DAYS):
        rows = []
        for name, x, n in (('甲', A, 400), ('乙', B, 400 if i < 24 else 100), ('丙', C, 400)):
            rows.append(f"(DATE '{d}', '直营客户', '{name}', '{name}', '{name}', '{x['prov']}省', '{x.get('biz', '本网点的件')}', {x['w']}, {n}, {n}, {x['inc']*n}, {x['base']*n}, 0, 0, {0.1*n}, "
                        f"{1.05*n}, {0.08*n}, {0.08*n}, {x['pol']*n}, {x['pol']*n}, 0, 0, {x['w']*n})")
        con.execute(f"""COPY (SELECT day, t, l1, l2, l3, prov, biz, CAST(wcell AS DECIMAL(6,1)) wcell, n, m, inc, base, otr, odp, owf, bb, zc, zf, pol, bfp, tfp, hq, wt
            FROM (VALUES {','.join(rows)}) v(day, t, l1, l2, l3, prov, biz, wcell, n, m, inc, base, otr, odp, owf, bb, zc, zf, pol, bfp, tfp, hq, wt))
            TO '{root/'profit'/'cube'/f'{d}.parquet'}' (FORMAT PARQUET)""")


class Profile(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); root = Path(self.tmp.name)
        self.wh = FakeWarehouse(root); write_cube(root)

    def tearDown(self): self.tmp.cleanup()

    def get(self, name, **kw): return profile.profile(self.wh, {'from': '2026-11-01', 'to': '2026-12-01', 'biz': 'own', 'l1': name, **kw})

    def test_decomposition_and_signals(self):
        a, b = self.get('甲'), self.get('乙')
        nA, nB = 400*31, 400*24+100*7
        avg = (nA*1.73+nB*2.93)/(nA+nB)
        self.assertAlmostEqual(a['site']['cost1'], avg, places=6)
        self.assertAlmostEqual(a['cost1'], 1.73, places=6); self.assertAlmostEqual(b['cost1'], 2.93, places=6)
        self.assertAlmostEqual(a['eff']['weight'], 1.73-avg, places=6)              # 重量格只有自己：差全部来自重量结构
        for k in ('flow', 'policy', 'other'): self.assertAlmostEqual(a['eff'][k], 0, places=6)
        self.assertAlmostEqual(sum(a['eff'].values()), a['cost1']-avg, places=9)
        self.assertEqual([r['region'] for r in a['regions']], ['华东']); self.assertEqual(a['prov'][0]['prov'], '江苏')                # 省份统一用简称
        self.assertEqual(len(a['daily']), 31); self.assertEqual(a['months'][0]['month'], '2026-11')
        self.assertAlmostEqual(a['signals']['s115'], 1)
        self.assertEqual(a['signals']['granularity'], 'half')                     # 重量效应超过 0.15，不建议通票
        self.assertEqual([t['key'] for t in a['signals']['tags']], ['profit'])
        keys = [t['key'] for t in b['signals']['tags']]
        self.assertEqual(keys[:2], ['loss', 'drop']); self.assertAlmostEqual(b['signals']['trend'], 100/400)
        self.assertEqual([x['prov'] for x in b['signals']['lossProvs']], ['四川'])
        self.assertAlmostEqual(b['signals']['lossProvShare'], 1)

    def test_baseline_is_same_parcel_type(self):
        c = self.get('丙', biz='nodirect')                     # 非关系网点件只和同类件比，不和本网点的件比
        self.assertEqual(c['base']['biz'], ['非关系网点的件']); self.assertAlmostEqual(c['base']['mix'][0]['share'], 1)
        self.assertAlmostEqual(c['site']['cost1'], 2.43, places=6); self.assertEqual(c['site']['n'], 400*31)
        for k in ('weight', 'flow', 'policy', 'other'): self.assertAlmostEqual(c['eff'][k], 0, places=6)
        a = self.get('甲', biz='nodirect')                     # 本网点客户的基准不受非关系网点件影响
        self.assertEqual(a['base']['biz'], ['本网点的件']); self.assertAlmostEqual(a['site']['cost1'], self.get('甲')['site']['cost1'], places=9)

    def test_monthly_fee_mode_and_errors(self):
        self.assertAlmostEqual(self.get('甲', zc='none')['cost1'], 1.65, places=6)
        with self.assertRaises(ValueError): self.get('丙')
        with self.assertRaises(ValueError): self.get('甲', zc='x')
        with self.assertRaises(ValueError): profile.profile(self.wh, {'from': '2026-11-01', 'to': '2026-12-01'})

    def test_watchlist_and_message(self):
        w = profile.watchlist(self.wh)
        self.assertEqual([x['name'] for x in w], ['乙'])
        self.assertIn('每票亏 0.930', w[0]['reasons'][0]); self.assertIn('25%', w[0]['reasons'][1])
        self.assertAlmostEqual(w[0]['impact'], 0.93*(400*23+100*7)/30, places=3)                # 跳红名单固定看最近 30 天
        title, body = policy.message({'progress': {'month': '2026-12', 'asOf': '2026-12-01'}, 'alerts': [], 'watch': w})
        self.assertIn('提醒', title); self.assertIn('客户 乙', body)
        self.assertEqual(profile.short('新疆维吾尔自治区'), '新疆'); self.assertEqual(profile.region('广西壮族自治区'), '华南')


if __name__ == '__main__': unittest.main()
