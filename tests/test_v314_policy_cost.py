"""成本分析计入面单政策、面单成本和包月费：逐票实际值、同账号同重量段估算、无依据月份不计；只用合成数据。"""
import tempfile
import unittest
from pathlib import Path

from server import workbook
from v2.store import Warehouse
from v2 import analysis as a, profit
from test_v2_engine import H, row


class PolicyCost(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.home = Path(self.tmp.name); self.wh = Warehouse(self.home/'v2')
        k = {'parts': (.95, .95, .1)}                                                    # 账单含面单加价 0.1
        rows = [row('P1', 2.0, **k), row('P2', 2.0, **k),                              # 甲 9-01：P1 有总部明细，P2 没有
                row('P3', 2.0, send='2026-09-05 10:00:00', hand='2026-09-05 12:00:00', **k),   # 明细之后的日期 → 最近 14 天费率
                row('P4', 2.0, send='2026-08-20 10:00:00', hand='2026-08-20 12:00:00', **k),   # 最早明细之前 → 政策不计，面单成本按默认 0.95
                row('P5', 2.0, cust='乙', **k),                                         # 乙账号不足 30 票 → 网点同段
                row('P6', 2.0, weight=2.0, w=2.0, **k)]                                 # 总部面单成本只有 0.1 的件 → 不再加
        p = self.home/'b.xlsx'; p.write_bytes(workbook(H, rows)); self.wh.import_file(p)
        d = self.home/'profit'/'detail'/'2026'/'09'; d.mkdir(parents=True)
        hq = [('P1', 'ACC-甲', .8, -1.0, 1.05)] + [(f'H{i}', 'ACC-甲', .6, -2.0, 1.05) for i in range(30)] \
            + [(f'Y{i}', 'ACC-乙', .9, -1.3, .1) for i in range(3)] + [('Z1', 'ACC-甲', 1.2, -0.5, 1.05), ('P6', 'ACC-甲', 2.0, -0.2, .1)]
        # 包月费：按票数每票 0.076；按流向重量段 ≤1kg 0.05、其余 0.1
        values = ','.join(f"('{b}', DATE '2026-09-01', '{acc}', {w}, {v}, {bb}, .076, {.05 if w <= 1 else .1})" for b, acc, w, v, bb in hq)
        self.wh.con.execute(f"COPY (SELECT * FROM (VALUES {values}) t(billCode, billDate, wayBillCode, settleWeight, billFineFeePolicy, buyBillFeeCost, zcByFee, zcByFeeFlow)) TO '{d/'2026-09-01.parquet'}' (FORMAT PARQUET)")
        self.pd = profit.build_policy(self.wh.cursor(), self.wh)

    def tearDown(self): self.wh.con.close(); self.tmp.cleanup()

    def call(self, sim=None, **kw):                       # 包月费单独测，其余用例先关掉
        return a.analysis(self.wh, {'start': '2026-08-01', 'end': '2026-09-30', 'simulation': {'monthly': {'on': False}, **(sim or {})}, **kw})

    def test_actual_estimated_and_none(self):
        self.assertEqual((self.pd['first'], self.pd['last']), ('2026-09-01', '2026-09-01'))
        acc, site = -61/31, (-61-3.9)/34
        face_site = (31*1.05+3*.1)/34 - .1
        r = self.call(); sim = r['simulation']
        self.assertTrue(sim['live']['policy']); self.assertTrue(sim['live']['facesheet']); self.assertEqual(sim['count'], 2)
        self.assertEqual((sim['policy']['actual'], sim['policy']['estimated'], sim['policy']['none']), (2, 3, 1))
        self.assertAlmostEqual(sim['effects']['policy'], -1 + acc + acc + site - .2, places=3)
        self.assertAlmostEqual(sim['effects']['facesheet'], .95*4 + face_site, places=3)      # P6 只收 0.1，已在账单里
        self.assertAlmostEqual(r['overview']['fee'], 12 + sim['effects']['policy'] + sim['effects']['facesheet'], places=3)
        self.assertEqual(r['overview']['system'], 12)                                   # 账单口径不变
        own = self.call({'facesheet': {'on': True, 'v': .8}})['simulation']['effects']['facesheet']
        self.assertAlmostEqual(own, .95*3 + .8 + face_site, places=3)                  # 默认单价只用于没有总部依据的票
        one = self.call(customers=['乙'])['simulation']
        self.assertAlmostEqual(one['effects']['policy'], site, places=3); self.assertEqual(one['policy']['estimated'], 1)

    def test_switch_off_and_manual_items_yield(self):
        off = self.call({'policy': {'on': False}, 'facesheet': {'on': False}})
        self.assertEqual(off['overview']['fee'], 12); self.assertEqual(off['simulation']['count'], 0)
        both = self.call({'w115': {'on': True, 'v': .4}, 'tongpiao': {'on': True, 'v': .1}, 'operation': {'on': True, 'v': .3}})
        e = both['simulation']['effects']
        self.assertEqual((e['tongpiao'], e['w115']), (0, 0))                          # 已含在面单政策里，不重复计
        self.assertAlmostEqual(e['operation'], 1.8); self.assertEqual(both['simulation']['count'], 3)

    def test_band_cell_details_carry_policy(self):
        from v2 import band_measure
        with self.wh.snapshot() as (c, v):
            ctx = a.context(self.wh, {'start': '2026-08-01', 'end': '2026-09-30'}, c, v)
            q = band_measure.query(c, ctx, [{'hi': None}], a.simulation.state(self.wh, {}, c), a.simulation.constants(ctx, a.simulation.state(self.wh, {}, c)), 0)
        face = .95*4 + (31*1.05+3*.1)/34 - .1; monthly = .076*5 + .08               # 默认开包月费（按票数）
        self.assertAlmostEqual(sum(col[0]['simulation'] for col in q.values()), -1 + 2*(-61/31) + (-64.9/34) - .2 + face + monthly, places=3)

    def test_monthly_fee_modes_and_switch(self):
        r = self.call({'monthly': {'on': True}})['simulation']
        self.assertTrue(r['live']['monthly']); self.assertAlmostEqual(r['effects']['monthly'], .076*5 + .08)   # P4 无依据按默认 0.08
        flow = self.call({'monthly': {'on': True, 'flow': 1, 'v': .1}})['simulation']['effects']['monthly']
        self.assertAlmostEqual(flow, .05*4 + .1 + .1)                                 # P6 在 1.5~3kg 段
        self.assertEqual(self.call()['simulation']['effects']['monthly'], 0)
        with self.assertRaises(ValueError): a.simulation.validate({'monthly': {'flow': 2}})

    def test_no_detail_means_no_policy(self):
        for f in (self.home/'profit'/'detail').rglob('*.parquet'): f.unlink()
        self.assertIsNone(profit.build_policy(self.wh.cursor(), self.wh))
        r = self.call(); self.assertFalse(r['simulation']['live']['policy'])
        self.assertAlmostEqual(r['overview']['fee'], 12 + .95*6)                       # 没有总部明细：面单成本全部按 0.95
        self.assertAlmostEqual(self.call({'monthly': {'on': True}})['overview']['fee'], 12 + .95*6 + .08*6)


if __name__ == '__main__': unittest.main()
