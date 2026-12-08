"""结算对象未设价格提醒（v2/profile.unpriced）：最近 3 个明细日，同一结算对象 × 面单账号收入为 0 的本网点件 ≥ 100 票且 ≥ 80% 才报。只用合成数据。"""
import datetime as dt
from pathlib import Path
import tempfile
import unittest

from v2.store import Warehouse
from v2 import profile, policy
from scripts import profit_sync as ps
from test_v37_profit_sync import FakePlatform, bill

D1, D2, D3, D4 = (dt.date(2026, 11, d) for d in (26, 27, 28, 29))


class Unpriced(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); root = Path(self.tmp.name)
        self.wh = Warehouse(root/'v2'); self.home = root/'profit'; self.j = ps.Journal(self.home)
        own = dict(businessType='本网点的件', accountUserTypeStr='业务员')
        data = {D1: [bill(f'O{i}', D1, income='0', accountUserName='业务部甲', wayBillName='旧店', **own) for i in range(150)]}   # 第 4 天前：不在窗口内
        for d in (D2, D3, D4):
            k = d.day
            data[d] = ([bill(f'A{k}-{i}', d, income='0', accountUserName='业务部甲', wayBillName='母婴店', **own) for i in range(40)]            # 120 票全 0 → 报
                       + [bill(f'B{k}-{i}', d, income='0' if i < 30 else '3.2', accountUserName='业务部乙', wayBillName='女装店', **own) for i in range(45)]  # 90/135 < 80%
                       + [bill(f'C{k}-{i}', d, income='0', accountUserName='K1-丙', accountUserTypeStr='直营客户', wayBillName='小店', businessType='本网点的件') for i in range(20)]  # 60 < 100
                       + [bill(f'N{k}-{i}', d, income='0', accountUserName='', accountUserTypeStr='无对象', wayBillName=f'散{i}', businessType='本网点的件') for i in range(40)]  # 无对象合并 120
                       + [bill(f'W{k}-{i}', d, income='0', accountUserName='业务部丁', wayBillName='得物', businessType='非关系网点的件', accountUserTypeStr='业务员') for i in range(50)])  # 得物不算
        for d in data: ps.process_day(FakePlatform(data), self.home, d, self.j)

    def tearDown(self):
        self.j.close()
        if hasattr(self.wh, '_responses'): self.wh._responses.close()
        self.wh.con.close(); self.tmp.cleanup()

    def test_rule(self):
        got = profile.unpriced(self.wh)
        self.assertEqual([(u['name'], u['account'], u['zero']) for u in got], [('业务部甲', '母婴店', 120), ('', '', 120)])
        a = got[0]
        self.assertEqual((a['n'], a['from'], a['to']), (120, str(D2), str(D4)))
        self.assertAlmostEqual(a['fee'], 120*2.2)

    def test_window_by_today(self):                                        # 截至 D1：窗口只有 D1，旧店 150 票全 0
        got = profile.unpriced(self.wh, today=D1)
        self.assertEqual([(u['name'], u['account'], u['zero']) for u in got], [('业务部甲', '旧店', 150)])

    def test_message(self):
        st = {'unpriced': profile.unpriced(self.wh)}
        title, body = policy.message(st)
        self.assertIn('提醒', title)
        self.assertIn('未设价格：结算对象 业务部甲 · 面单账号 母婴店，11-27~11-29 有 120 票收入为 0（占 100%），已扣中转派费 264 元', body)
        self.assertIn('未设价格：无结算对象的件，11-27~11-29 有 120 票', body)


if __name__ == '__main__': unittest.main()
