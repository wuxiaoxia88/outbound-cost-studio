"""直链结算同步（scripts/zl_sync.py）与立方体结构版本 6：入库规则、导出估算、立方体直链收入、转下级网点、直链件不计取件外包、类型报告按项目。只用合成数据。"""
import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest

from v2.store import Warehouse
from v2 import profit, creport
from scripts import profit_sync as ps
from scripts import zl_sync as zs
from test_v37_profit_sync import FakePlatform, bill

DAY = dt.date(2026, 11, 3)
TODAY = dt.date(2026, 11, 6)


def det(code, proj='字节逆向', st='已结算', site_b=0.7, site_a=0.7, rec='57731', got=DAY, cat='取件费直链', emp=2.2):
    return {'billCode': code, 'directLinkCategoryDesc': cat, 'customerName': proj, 'pickUpFeeSettlementStatusDesc': st, 'gotTime': f'{got} 10:00:00',
            'ztoBizSettlementTime': None, 'sitePickUpBeforeAmount': site_b, 'siteAddedBeforeAmount': 0, 'sitePickUpAfterAmount': site_a, 'siteAddedAfterAmount': 0,
            'empPickUpBeforeAmount': emp, 'empPickUpAfterAmount': emp, 'recSiteCode': rec, 'recSiteName': '温州瑞安二部' if rec == '57731' else '瑞安二部江溪', 'firstRecFlagDesc': '首揽'}


def cst(code, op=1.9, bd=0.1, got=DAY):
    return {'billCode': code, 'recDate': f'{got} 09:00:00', 'siteOpFeeBalanceStatusDesc': '结算完成', 'siteOpFeeForSite': op, 'empCostFeeForSite': bd,
            'sitePickUpSubsidy': 0, 'empCostFeeForEmp': 6.5}


class FakeCli(zs.Cli):
    """按时间段返回给定行；limit 模拟能力目录单次上限（超出就 truncated）。"""
    def __init__(self, detail=(), cost=(), limit=5000):
        super().__init__(binary='none', sleep=lambda s: None)
        self.detail, self.cost, self.limit, self.calls = list(detail), list(cost), limit, []

    def raw(self, cap, params, fields=None):
        self.calls.append((cap, dict(params)))
        if cap == zs.COST:
            a, b = params.get('recDateStart') or params.get('siteOpFeeBalanceDateStart'), params.get('recDateEnd') or params.get('siteOpFeeBalanceDateEnd')
            rows = [r for r in self.cost if a <= r['recDate'] <= b]
        else:
            a, b = params['startTime'], params['endTime']
            rows = [r for r in self.detail if a <= r['gotTime'] <= b and (not params.get('pickUpFeeSettlementStatusList') or r['pickUpFeeSettlementStatusDesc'] == '未计费')]
            if params.get('timeType') == 'SETTLE': rows = []
        return {'rows': rows[:self.limit], 'total': len(rows), 'truncated': len(rows) > self.limit}


class Sync(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.home = Path(self.tmp.name)/'zl'

    def tearDown(self): self.tmp.cleanup()

    def test_rank_only_upgrades_and_export(self):
        cli = FakeCli([det('A1'), det('A2', st='未结算', site_b=0.5, site_a=0), det('A3', st='未计费', site_b=0, site_a=0),
                       det('A4', rec='577312'), det('D1', proj='得物品牌直发普件项目', st='未结算', site_b=3.1, site_a=0, cat='非直链')], [cst('C1')])
        text = zs.sync(self.home, TODAY, cli, DAY, DAY)
        self.assertIn('新增 5', text)
        # 再拉一次：A1 状态倒退成未结算不覆盖；A2 结算了要更新
        cli.detail = [det('A1', st='未结算', site_b=9, site_a=0), det('A2', site_a=0.66)]
        zs.sync(self.home, TODAY, cli, DAY, DAY)
        import duckdb
        c = duckdb.connect()
        got = {r[0]: r[1:] for r in c.execute(f"SELECT billCode, st, amt, est, own FROM read_parquet('{self.home/'settle.parquet'}')").fetchall()}
        self.assertEqual(got['A1'][:2], ('已结算', 0.7))
        self.assertEqual(got['A2'][:2], ('已结算', 0.66))
        self.assertTrue(got['A3'][2]); self.assertAlmostEqual(got['A3'][1], (0.7+0.66+0.7)/3)   # 未计费按同项目平均估算
        self.assertFalse(got['A4'][3])                                                            # 下级网点揽的
        self.assertAlmostEqual(got['D1'][1], 3.1)                                                 # 未结算用预估
        cost = c.execute(f"SELECT amt FROM read_parquet('{self.home/'cost.parquet'}')").fetchone()[0]
        self.assertAlmostEqual(cost, 1.8)
        st = json.loads((self.home/'stamp.json').read_text())
        self.assertIn(str(DAY), st['days']); self.assertAlmostEqual(st['avg']['散件直链件'], 1.8)
        latest = json.loads((self.home/'latest.json').read_text())
        self.assertEqual(latest['status'], 'done'); self.assertTrue(latest['months'])

    def test_split_when_truncated_and_daily_plan(self):
        rows = [det(f'B{i}') for i in range(5)]
        for i, r in enumerate(rows): r['gotTime'] = f'{DAY} {2+4*i:02d}:00:00'
        cli = FakeCli(rows, limit=2)
        got = cli.query(zs.DETAIL, {'timeType': 'GOT'}, zs._start(DAY), zs._end(DAY), ('startTime', 'endTime'))
        self.assertEqual(sorted(r['billCode'] for r in got), [f'B{i}' for i in range(5)])   # 超过上限按时间对半拆
        self.assertGreater(len(cli.calls), 1)

    def test_split_error_when_same_minute(self):
        cli = FakeCli([det(f'B{i}') for i in range(5)], limit=2)
        with self.assertRaises(zs.SyncError):
            cli.query(zs.DETAIL, {'timeType': 'GOT'}, dt.datetime(2026, 11, 3, 10, 0), dt.datetime(2026, 11, 3, 10, 5), ('startTime', 'endTime'))

    def test_daily_windows(self):
        cli = FakeCli([det('A1', got=TODAY-dt.timedelta(days=1))])
        zs.sync(self.home, TODAY, cli)
        kinds = [(p.get('timeType'), p.get('startTime', p.get('recDateStart') or p.get('siteOpFeeBalanceDateStart'))[:10], bool(p.get('pickUpFeeSettlementStatusList'))) for _, p in cli.calls]
        self.assertIn(('GOT', '2026-11-03', False), kinds); self.assertIn(('GOT', '2026-11-05', False), kinds)
        self.assertIn(('SETTLE', '2026-11-06', False), kinds)
        self.assertTrue(any(k[2] for k in kinds))                       # 首次运行做一次未计费重查
        n = len(cli.calls); zs.sync(self.home, TODAY, cli)
        self.assertFalse(any(p.get('pickUpFeeSettlementStatusList') for _, p in cli.calls[n:]))   # 7 天内不重复重查


class Cube(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); root = Path(self.tmp.name)
        self.wh = Warehouse(root/'v2'); self.home = root/'profit'; self.j = ps.Journal(self.home)
        kw = dict(cost='0', zc='0', provinceName='广东', settleWeight='1', buyBillFeeCost='0', policyFee='0', billFineFeePolicy='0', transitFeePolicy='0',
                  transitFeeCost='0', deliveryFeeCost='0', valueAddedFeeIncome='0', valueAddedFeeCost='0', mainCustomerName='', wayBillName='')
        rows = [bill('A1', DAY, income='0', accountUserName='业务员甲', businessType='集团直链件', **kw),
                bill('A4', DAY, income='0', accountUserName='瑞安二部江溪', accountUserTypeStr='下级网点', businessType='集团直链件', **kw),
                bill('A9', DAY, income='0', accountUserName='业务员甲', businessType='集团直链件', **kw),          # 查不到：按平均
                bill('C1', DAY, income='0', accountUserName='业务员乙', businessType='散件直链件', **kw),
                bill('N1', DAY, income='5', accountUserName='客户丙', businessType='本网点的件', **kw)]
        ps.process_day(FakePlatform({DAY: rows}), self.home, DAY, self.j)
        zs.sync(self.home/'zl', TODAY, FakeCli([det('A1', proj='字节逆向'), det('A4', rec='577312', site_a=0.6, site_b=0.6), det('A5', proj='微信小店逆向', site_a=0.5)],
                                               [cst('C1')]), DAY, DAY)
        profit.save_params(self.wh, {'items': [{'id': 'op1', 'name': '网点操作', 'kind': 'op', 'mode': 'ticket', 'amount': 0.11},
                                               {'id': 'op2', 'name': '取件外包', 'kind': 'op', 'mode': 'ticket', 'amount': 0.10}]})

    def tearDown(self):
        self.j.close()
        if hasattr(self.wh, '_responses'): self.wh._responses.close()
        self.wh.con.close(); self.tmp.cleanup()

    def test_direct_income_transfer_and_op_skip(self):
        self.assertTrue(profit.params(self.wh)['items'][1]['skipDirect'])       # 名称含「取件」默认勾选
        self.assertFalse(profit.params(self.wh)['items'][0]['skipDirect'])
        profit.refresh(self.wh, today=TODAY)
        got = profit.customers(self.wh, {'from': str(DAY), 'to': str(DAY)})
        rows = {r[1]: dict(zip(got['cols'], r)) for r in got['rows']}
        a, x, c, n = rows['业务员甲'], rows['瑞安二部江溪'], rows['业务员乙'], rows['客户丙']
        avg = (0.7+0.6+0.5)/3
        self.assertAlmostEqual(a['inc'], 0.7+avg)                       # A1 账单 + A9 按平均
        self.assertEqual(a['zle'], 1)
        self.assertAlmostEqual(x['inc'], 0); self.assertAlmostEqual(x['zlt'], 0.6)   # 下级网点揽的转出
        self.assertAlmostEqual(c['inc'], 1.8)                           # 成本直链：操作费 − 兜底
        self.assertAlmostEqual(a['op'], 2*0.11)                         # 直链件不计取件外包
        self.assertAlmostEqual(n['op'], 0.21); self.assertAlmostEqual(n['inc'], 5)
        self.assertEqual(profit.stale_days(self.wh, self.wh.version(), TODAY), [])
        zs.sync(self.home/'zl', TODAY, FakeCli([det('A9', site_a=1.0)]), DAY, DAY)   # 同步到新票 → 该日重算
        self.assertEqual(profit.stale_days(self.wh, self.wh.version(), TODAY), [str(DAY)])

    def test_type_report_by_project(self):
        profit.refresh(self.wh, today=TODAY)
        r = creport.type_report(self.wh, {'type': 'ZL', 'kind': 'month', 'month': '2026-11'})
        names = {m['l1'] for m in r['members']}
        self.assertEqual(names, {'字节逆向', '成本直链', profit.ZL_UNMATCHED})   # 江溪那票也是字节逆向
        self.assertAlmostEqual(r['zl']['transfer'], 0.6); self.assertEqual(r['zl']['est'], 1)
        all_ = creport.type_report(self.wh, {'type': 'ALL', 'kind': 'month', 'month': '2026-11'})
        self.assertIn('ZL', {x[2] for x in all_['rows']})
        with self.assertRaises(ValueError):                             # 直链件不再算进业务员等其他类型
            creport.type_report(self.wh, {'type': 'SM', 'kind': 'month', 'month': '2026-11'})


if __name__ == '__main__': unittest.main()
