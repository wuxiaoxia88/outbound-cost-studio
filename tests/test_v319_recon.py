"""两套数据逐日对账：出港中转 = 总部中转 − 包月费 − 出车费；差异分类、阈值、运单清单。只用合成数据。"""
import contextlib
import datetime as dt
from pathlib import Path
import tempfile
import unittest

import duckdb

from v2 import recon, policy


class FakeWarehouse:
    def __init__(self, root):
        self.home = root/'v2'; self.home.mkdir(parents=True)
        self.con = duckdb.connect()
        self.con.execute("""CREATE TABLE ship(waybill VARCHAR, day DATE, state TINYINT, transit DECIMAL(18,4), dispatch DECIMAL(18,4), weight DECIMAL(18,4),
                            product VARCHAR, customer VARCHAR, province VARCHAR)""")

    @contextlib.contextmanager
    def activity(self): yield

    def cursor(self): return self.con.cursor()
    def version(self, c): return 7


D = dt.date(2026, 11, 20)
# 总部：运单, 件类型, 结算重量, 中转, 包月, 出车, 派费
HQ = [('A1', '本网点的件', 1.0, 1.00, .08, .01, 1.5),     # 正常：出港 0.91
      ('A2', '本网点的件', 1.0, 1.00, .08, .01, 1.5),     # 拦截退改：出港多扣 0.5
      ('A3', '本网点的件', 1.0, 1.00, .08, .01, 1.5),     # 出港更重：多扣 0.3
      ('A4', '本网点的件', 1.2, 1.00, .08, .01, 1.5),     # 出港更轻：不影响中转
      ('A5', '本网点的件', 1.0, 1.00, .08, .01, 1.5),     # 说不清：同重量差 0.2；派费差 0.4
      ('A6', '本网点的件', 1.0, 1.00, .08, .01, 1.5)]     # 总部有、出港没有
SHIP = [('A1', .91, 1.5, 1.0, '无增值'), ('A2', 1.41, 1.5, 1.0, '网点拦截,退改'), ('A3', 1.21, 1.5, 1.4, '无增值'), ('A4', .91, 1.5, 1.0, '无增值'),
        ('A5', 1.11, 1.9, 1.0, '无增值'), ('B9', .5, 1.0, .5, '无增值')]          # B9：出港有、总部没有


class Recon(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); root = Path(self.tmp.name); self.wh = FakeWarehouse(root)
        d = root/'profit'/'detail'/'2026'/'11'; d.mkdir(parents=True)
        vals = ','.join(f"('{b}', DATE '{D}', '{t}', {w}, {tr}, {zc}, {oc}, {dp})" for b, t, w, tr, zc, oc, dp in HQ)
        self.wh.con.execute(f"COPY (SELECT * FROM (VALUES {vals}) v(billCode, billDate, businessType, settleWeight, transitFeeCost, zcByFee, zcOutcarFee, deliveryFeeCost)) TO '{d/f'{D}.parquet'}' (FORMAT PARQUET)")
        self.wh.con.executemany("INSERT INTO ship VALUES (?, ?, 1, ?, ?, ?, ?, '客户', '江苏')", [(b, D, tr, dp, w, p) for b, tr, dp, w, p in SHIP])

    def tearDown(self): self.tmp.cleanup()

    def test_categories_flags_and_cache(self):
        d = recon.build(self.wh.cursor(), self.wh); x = d['days'][str(D)]
        self.assertEqual((x['own'], x['hqOnly'], x['shipOnly'], x['matched']), (6, 1, 1, 5))
        self.assertEqual((x['vasN'], x['heavyN'], x['lightN'], x['unexpN'], x['dpN']), (1, 1, 1, 1, 1))
        self.assertAlmostEqual(x['vasAmt'], .5); self.assertAlmostEqual(x['heavyAmt'], .3); self.assertAlmostEqual(x['unexpAmt'], .2); self.assertAlmostEqual(x['dpAmt'], .4)
        stamp = x['stamp']; self.assertEqual(recon.build(self.wh.cursor(), self.wh)['days'][str(D)]['stamp'], stamp)   # 未变化不重算
        st = recon.status(self.wh); self.assertEqual(st['rows'][0]['flags'], ['dp'])        # 5 票里 1 票派费不一致，超过 3%
        self.assertEqual(st['alerts'], [{'day': str(D), 'text': '派费不一致 1 票 / 0 元'}])
        big = {**x, 'unexpN': 150, 'hqOnly': 300, 'dpN': 0}
        self.assertEqual(recon.flags([('2026-11-20', big)])['2026-11-20'], ['hqOnly', 'unexp'])
        days = [(f'2026-11-{i:02d}', {**x, 'dpN': 0, 'vasAmt': 1000}) for i in range(10, 17)] + [('2026-11-17', {**x, 'dpN': 0, 'vasAmt': 1600})]
        self.assertEqual(recon.flags(days)['2026-11-17'], ['vas'])
        t, body = policy.message({'progress': {'month': '2026-11', 'asOf': '2026-11-20'}, 'recon': [{'day': '2026-11-20', 'text': recon.TEXT['unexp'](big)}]})
        self.assertIn('提醒', t); self.assertIn('对账：说不清的中转费差额 150 票', body)

    def test_waybills(self):
        recon.build(self.wh.cursor(), self.wh)
        self.assertEqual([r[0] for r in recon.waybills(self.wh, {'day': str(D), 'kind': 'unexp'})['rows']], ['A5'])
        self.assertEqual([r[0] for r in recon.waybills(self.wh, {'day': str(D), 'kind': 'hqOnly'})['rows']], ['A6'])
        self.assertEqual([r[0] for r in recon.waybills(self.wh, {'day': str(D), 'kind': 'shipOnly'})['rows']], ['B9'])
        self.assertEqual([r[0] for r in recon.waybills(self.wh, {'day': str(D), 'kind': 'dp'})['rows']], ['A5'])
        with self.assertRaises(ValueError): recon.waybills(self.wh, {'day': '2026-11-21', 'kind': 'unexp'})
        with self.assertRaises(ValueError): recon.waybills(self.wh, {'day': str(D), 'kind': 'x'})


if __name__ == '__main__': unittest.main()
