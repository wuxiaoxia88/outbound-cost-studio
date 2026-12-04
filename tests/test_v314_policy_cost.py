"""成本分析计入面单政策：逐票实际值、同账号同重量段估算、无依据月份不计；只用合成数据。"""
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
        rows = [row('P1', 2.0), row('P2', 2.0),                                        # 甲 9-01：P1 有总部明细，P2 没有
                row('P3', 2.0, send='2026-09-05 10:00:00', hand='2026-09-05 12:00:00'),   # 明细之后的日期 → 最近 14 天费率
                row('P4', 2.0, send='2026-08-20 10:00:00', hand='2026-08-20 12:00:00'),   # 最早明细之前 → 不计
                row('P5', 2.0, cust='乙')]                                              # 乙账号不足 30 票 → 网点同段
        p = self.home/'b.xlsx'; p.write_bytes(workbook(H, rows)); self.wh.import_file(p)
        d = self.home/'profit'/'detail'/'2026'/'09'; d.mkdir(parents=True)
        hq = [('P1', 'ACC-甲', .8, -1.0)] + [(f'H{i}', 'ACC-甲', .6, -2.0) for i in range(30)] + [(f'Y{i}', 'ACC-乙', .9, -1.3) for i in range(3)] \
            + [('Z1', 'ACC-甲', 1.2, -0.5)]                                            # 另一重量段，不影响 ≤1kg 费率
        values = ','.join(f"('{b}', DATE '2026-09-01', '{acc}', {w}, {v})" for b, acc, w, v in hq)
        self.wh.con.execute(f"COPY (SELECT * FROM (VALUES {values}) t(billCode, billDate, wayBillCode, settleWeight, billFineFeePolicy)) TO '{d/'2026-09-01.parquet'}' (FORMAT PARQUET)")
        self.pd = profit.build_policy(self.wh.cursor(), self.wh)

    def tearDown(self): self.wh.con.close(); self.tmp.cleanup()

    def call(self, **kw): return a.analysis(self.wh, {'start': '2026-08-01', 'end': '2026-09-30', **kw})

    def test_actual_estimated_and_none(self):
        self.assertEqual((self.pd['first'], self.pd['last']), ('2026-09-01', '2026-09-01'))
        acc, site = -61/31, (-61-3.9)/34
        r = self.call(); sim = r['simulation']
        self.assertTrue(sim['live']['policy']); self.assertEqual(sim['count'], 1)
        self.assertEqual((sim['policy']['actual'], sim['policy']['estimated'], sim['policy']['none']), (1, 3, 1))
        self.assertAlmostEqual(sim['effects']['policy'], -1 + acc + acc + site, places=3)
        self.assertAlmostEqual(r['overview']['fee'], 10 + sim['effects']['policy'], places=3)
        self.assertEqual(r['overview']['system'], 10)                                   # 账单口径不变
        one = self.call(customers=['乙'])['simulation']
        self.assertAlmostEqual(one['effects']['policy'], site, places=3); self.assertEqual(one['policy']['estimated'], 1)

    def test_switch_off_and_manual_items_yield(self):
        off = self.call(simulation={'policy': {'on': False}})
        self.assertEqual(off['overview']['fee'], 10); self.assertEqual(off['simulation']['count'], 0)
        both = self.call(simulation={'w115': {'on': True, 'v': .4}, 'tongpiao': {'on': True, 'v': .1}, 'operation': {'on': True, 'v': .3}})
        e = both['simulation']['effects']
        self.assertEqual((e['tongpiao'], e['w115']), (0, 0))                          # 已含在面单政策里，不重复计
        self.assertAlmostEqual(e['operation'], 1.5); self.assertEqual(both['simulation']['count'], 2)

    def test_band_cell_details_carry_policy(self):
        from v2 import band_measure
        with self.wh.snapshot() as (c, v):
            ctx = a.context(self.wh, {'start': '2026-08-01', 'end': '2026-09-30'}, c, v)
            q = band_measure.query(c, ctx, [{'hi': None}], a.simulation.state(self.wh, {}, c), a.simulation.constants(ctx, a.simulation.state(self.wh, {}, c)), 0)
        self.assertAlmostEqual(sum(col[0]['simulation'] for col in q.values()), -1 + 2*(-61/31) + (-64.9/34), places=3)

    def test_no_detail_means_no_policy(self):
        for f in (self.home/'profit'/'detail').rglob('*.parquet'): f.unlink()
        self.assertIsNone(profit.build_policy(self.wh.cursor(), self.wh))
        r = self.call(); self.assertFalse(r['simulation']['live']['policy']); self.assertEqual(r['overview']['fee'], 10)


if __name__ == '__main__': unittest.main()
