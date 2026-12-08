"""客户真实利润立方体：盈亏明细 ⨝ 出港账单的口径、补收合计、重量取数、过期重算、查询；只用合成数据。"""
import datetime as dt
import os
from pathlib import Path
import tempfile
import time
import unittest

from v2.store import Warehouse
from v2 import profit
from scripts import profit_sync as ps
from test_v37_profit_sync import FakePlatform, bill

DAY = dt.date(2026, 10, 15)


class Cube(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); root = Path(self.tmp.name)
        self.wh = Warehouse(root/'v2'); self.home = root/'profit'; self.j = ps.Journal(self.home)
        rows = [bill('test-a', DAY, income='5', cost='4', zc='0.2', accountUserName='test-客户甲', mainCustomerName='主甲', wayBillName='账号1',
                     provinceName='广东', settleWeight='0.4', buyBillFeeCost='1.05', policyFee='-1.2', billFineFeePolicy='-1.0', transitFeePolicy='-0.2',
                     transitFeeCost='1.5', deliveryFeeCost='2.0', valueAddedFeeIncome='0.5', valueAddedFeeCost='0.5'),
                bill('test-b', DAY, income='3', cost='2.5', zc='0.2', accountUserName='test-客户甲', mainCustomerName='主甲', wayBillName='账号2',
                     provinceName='广东', settleWeight='1.6', buyBillFeeCost='1.05', policyFee='-1', billFineFeePolicy='-1', transitFeePolicy='0',
                     transitFeeCost='1.2', deliveryFeeCost='1.8', valueAddedFeeIncome='0', valueAddedFeeCost='0'),
                bill('test-c', DAY, income='4', cost='3', zc='0.2', accountUserName='test-客户乙', mainCustomerName='主乙', wayBillName=None, wayBillCode='Z9', businessType='集团直链件',
                     provinceName='新疆', settleWeight='12', buyBillFeeCost='1.05', policyFee='0', billFineFeePolicy='0', transitFeePolicy='0',
                     transitFeeCost='1.4', deliveryFeeCost='1.6', valueAddedFeeIncome='0', valueAddedFeeCost='0')]
        ps.process_day(FakePlatform({DAY: rows}, flow_zc='0.3'), self.home, DAY, self.j)
        # 出港：a 有主行 + 补收行；b 有主行；c 无账单（用总部口径）
        con = self.wh.con
        for i, (wb, tr, dp, wf, w, st) in enumerate([('test-a', 1.0, 2.1, 0.1, 0.45, 1), ('test-a', 0.3, 0, 0, None, 2), ('test-b', 1.1, 1.9, 0.1, 1.5, 1),
                                                       ('test-x', 9, 9, 0.1, 1, 1)]):
            con.execute("INSERT INTO ship(id,waybill,day,transit,dispatch,waybill_fee,weight,state) VALUES (?,?,?,?,?,?,?,?)", [900+i, wb, DAY, tr, dp, wf, w, st])

    def tearDown(self):
        self.j.close()
        if hasattr(self.wh, '_responses'): self.wh._responses.close()
        self.wh.con.close(); self.tmp.cleanup()

    def test_build_and_customers(self):
        self.assertEqual(profit.stale_days(self.wh, self.wh.version(), DAY), [str(DAY)])
        r = profit.refresh(self.wh, today=DAY); self.assertEqual((r['state'], r['rebuilt']), ('done', 1))
        self.assertEqual(profit.stale_days(self.wh, self.wh.version(), DAY), [])
        got = profit.customers(self.wh, {'from': '2026-10-01', 'to': '2026-10-31'})
        rows = {r[3]: dict(zip(got['cols'], r)) for r in got['rows']}
        self.assertEqual(got['days'], 1)
        a, b, c = rows['账号1'], rows['账号2'], rows['Z9']
        self.assertAlmostEqual(a['base'], 1.0+0.3+2.1)                # 主行 + 补收行；面单加价已含在面单成本，不再计入
        self.assertAlmostEqual(a['inc'], 4.5)                         # 不含增值收入
        self.assertAlmostEqual(a['hq'], 3.5)                          # 不含增值成本
        self.assertEqual((a['m'], c['m']), (1, 0))
        self.assertAlmostEqual(c['base'], 1.4-0.2+1.6)                # 无账单：总部中转（扣包月费）+ 派费
        self.assertAlmostEqual(a['zf'], 0.3); self.assertAlmostEqual(a['pol'], -1.2)
        self.assertAlmostEqual(a['owf'], 0.1); self.assertIsNone(c['otr'])

    def test_dewu_settlement(self):
        D2 = DAY+dt.timedelta(days=1)
        ps.process_day(FakePlatform({D2: [bill('test-d', D2, income='3.2', cost='2.5', zc='0.2', accountUserName='业务部test', mainCustomerName='', wayBillName='得物',
                       businessType='非关系网点的件', provinceName='新疆维吾尔自治区', settleWeight='1.2', buyBillFeeCost='0.1', policyFee='0', billFineFeePolicy='0',
                       transitFeePolicy='0', transitFeeCost='3', deliveryFeeCost='7')]}), self.home, D2, self.j)
        self.wh.con.execute("INSERT INTO ship(id,waybill,day,transit,dispatch,waybill_fee,weight,state) VALUES (990,'test-d',?,3,7,0.1,1.3,1)", [D2])
        profit.refresh(self.wh, today=D2)
        got = profit.customers(self.wh, {'from': '2026-10-16', 'to': '2026-10-16'})
        d = {r[3]: dict(zip(got['cols'], r)) for r in got['rows']}['得物']
        self.assertAlmostEqual(d['inc'], 19.47)                       # 新疆 1~2kg 结算标准（出港账单重量 1.3）
        self.assertAlmostEqual(d['base'], 3+7); self.assertAlmostEqual(d['otr'], 3); self.assertAlmostEqual(d['odp'], 7)   # 线上成本按普通件计（2026-12-08）
        self.assertAlmostEqual(d['bb'], 0.1)                          # 有总部面单成本：不再加出港 0.1
        self.assertEqual(d['m'], 1)
        from v2 import dewu
        r = dewu.rates(); self.assertEqual(dewu.amount(r, '广东', 0.8), 1.87); self.assertEqual(dewu.amount(r, '江苏', 1.5), 2.27)
        self.assertAlmostEqual(dewu.amount(r, '广东', 5.2), 7.67+2*1.8)
        (self.home/'dewu_rates.json').write_text('{"新疆": [9, 18, 27, 50, 10], "坏": [1]}')
        self.assertEqual(profit.stale_days(self.wh, self.wh.version(), D2), [str(DAY), str(D2)])   # 标准变了要重算
        profit.refresh(self.wh, today=D2)
        got = profit.customers(self.wh, {'from': '2026-10-16', 'to': '2026-10-16'})
        self.assertAlmostEqual({r[3]: dict(zip(got['cols'], r)) for r in got['rows']}['得物']['inc'], 18)
        self.assertNotIn('坏', dewu.rates(self.home/'dewu_rates.json'))

    def test_dewu_cost_example(self):
        # 2026-12-08 总部财务口径样例 73729382307769：结算 1.87 − 付中心 2.086（中转 0.561 + 派费 1.425 + 面单 0.1）+ 政策返利 0.965
        D2 = DAY+dt.timedelta(days=1)
        ps.process_day(FakePlatform({D2: [bill('test-e', D2, income='2.4', cost='1.03', zc='0', accountUserName='业务部test', mainCustomerName='得物', wayBillName='得物2',
                       businessType='非关系网点的件', provinceName='河南', settleWeight='0.95', buyBillFeeCost='0', policyFee='-0.965', billFineFeePolicy='-0.965',
                       transitFeePolicy='0', transitFeeCost='0.57', deliveryFeeCost='1.425')]}, flow_zc='0'), self.home, D2, self.j)
        self.wh.con.execute("INSERT INTO ship(id,waybill,day,transit,dispatch,waybill_fee,weight,state) VALUES (991,'test-e',?,0.561,1.425,0.1,0.95,1)", [D2])
        profit.refresh(self.wh, today=D2)
        got = profit.customers(self.wh, {'from': '2026-10-16', 'to': '2026-10-16'})
        d = {r[3]: dict(zip(got['cols'], r)) for r in got['rows']}['得物2']
        self.assertAlmostEqual(d['inc'], 1.87)
        self.assertAlmostEqual(d['base']+d['bb']+(d['zc'] or 0)+d['pol'], 2.086-0.965)   # 总部面单成本为 0：按出港 0.1 计

    def test_matrix_bands_and_weight_source(self):
        profit.refresh(self.wh, today=DAY)
        got = profit.matrix(self.wh, {'from': '2026-10-15', 'to': '2026-10-15', 'edges': [0.5, 1, 2, 10]})
        cells = {(r[0], r[1]): dict(zip(got['cols'], r)) for r in got['rows']}
        self.assertEqual(got['bands'], ['0-0.5', '0.5-1', '1-2', '2-10', '10以上'])
        self.assertEqual(cells[('广东', 0)]['n'], 1)                  # 账单重量 0.45
        self.assertEqual(cells[('广东', 2)]['n'], 1)                  # 账单 1.5（总部 1.6 也在 1-2）
        self.assertEqual(cells[('新疆', 4)]['n'], 1)                  # 无账单用总部 12kg
        one = profit.matrix(self.wh, {'from': '2026-10-15', 'to': '2026-10-15', 'l1': 'test-客户乙'})
        self.assertEqual([r[0] for r in one['rows']], ['新疆'])

    def test_restale_on_file_change_and_recent_ship_change(self):
        profit.refresh(self.wh, today=DAY)
        f = profit.detail_files(self.wh)[str(DAY)]
        os.utime(f, (time.time()+5, time.time()+5))
        self.assertEqual(profit.stale_days(self.wh, self.wh.version(), DAY), [str(DAY)])
        profit.refresh(self.wh, today=DAY)
        v = self.wh.version()+1
        self.assertEqual(profit.stale_days(self.wh, v, DAY+dt.timedelta(days=10)), [str(DAY)])
        self.assertEqual(profit.stale_days(self.wh, v, DAY+dt.timedelta(days=60)), [])   # 超出 45 天不因出港变化重算

    def test_no_data_and_bad_range(self):
        with self.assertRaisesRegex(ValueError, '尚无盈亏数据'):
            profit.customers(self.wh, {'from': '2026-10-01', 'to': '2026-10-31'})
        profit.refresh(self.wh, today=DAY)
        with self.assertRaisesRegex(ValueError, '日期范围'):
            profit.customers(self.wh, {'from': '2026-10-31', 'to': '2026-10-01'})
        st = profit.status(self.wh)
        self.assertEqual((st['days'], st['built'], st['stale']), (1, 1, 0))

    def test_public_cost_params(self):
        profit.refresh(self.wh, today=DAY)
        rng = {'from': '2026-10-15', 'to': '2026-10-15'}
        got = profit.customers(self.wh, rng)
        self.assertTrue(all(r[got['cols'].index('pub')] == 0 for r in got['rows']))
        self.assertEqual(profit.params(self.wh)['version'], 0)
        items = [{'id': 'op', 'name': '操作成本', 'mode': 'ticket', 'amount': 0.3},
                 {'id': 'rent', 'name': '房租', 'mode': 'month', 'amount': 3100},
                 {'id': 'old', 'name': '停用项', 'mode': 'ticket', 'amount': 9, 'enabled': False},
                 {'id': 'later', 'name': '未生效', 'mode': 'ticket', 'amount': 9, 'start': '2026-11'}]
        v = self.wh.version()
        out = profit.save_params(self.wh, {'items': items, 'expectedVersion': 0})
        self.assertEqual((out['version'], self.wh.version()), (1, v))            # 不改主库版本，不触发重算
        with self.assertRaisesRegex(ValueError, '其他人修改'): profit.save_params(self.wh, {'items': items, 'expectedVersion': 0})
        got = profit.customers(self.wh, rng); i = got['cols'].index('pub')
        # 10 月只有 1 天、3 票：房租 3100×1/31 摊到 3 票 = 33.33/票；加操作成本 0.3
        rate = 0.3 + 3100/31/3
        self.assertAlmostEqual(got['pubRates']['2026-10']['rate'], rate)
        self.assertAlmostEqual(sum(r[i] for r in got['rows']), 3*rate)
        mx = profit.matrix(self.wh, rng)
        self.assertAlmostEqual(sum(r[mx['cols'].index('pub')] for r in mx['rows']), 3*rate)
        for bad, msg in [([{'id': 'a', 'name': '', 'mode': 'ticket', 'amount': 1}], '名称'), ([{'id': 'a', 'name': 'x', 'mode': 'year', 'amount': 1}], '计算方式'),
                         ([{'id': 'a', 'name': 'x', 'mode': 'ticket', 'amount': -1}], '非负'), ([{'id': 'a', 'name': 'x', 'mode': 'ticket', 'amount': 1, 'start': '2026-13'}], '年月')]:
            with self.assertRaisesRegex(ValueError, msg): profit.save_params(self.wh, {'items': bad})

    def test_offline_operation_cost_default_and_kinds(self):
        profit.refresh(self.wh, today=DAY)
        rng = {'from': '2026-10-15', 'to': '2026-10-15'}
        p = profit.params(self.wh)
        self.assertEqual([(i['kind'], i['amount']) for i in p['items']], [('op', 0.3)])     # 未保存过：默认 0.3 元/票
        got = profit.customers(self.wh, rng); op, pub = got['cols'].index('op'), got['cols'].index('pub')
        self.assertAlmostEqual(sum(r[op] for r in got['rows']), 3*0.3); self.assertEqual(sum(r[pub] for r in got['rows']), 0)
        self.assertAlmostEqual(got['opRates']['2026-10']['rate'], 0.3)
        items = [{'id': 'op-default', 'name': '线下操作成本', 'kind': 'op', 'mode': 'ticket', 'amount': 0.25},
                 {'id': 'rent', 'name': '房租', 'kind': 'pub', 'mode': 'month', 'amount': 3100}]
        profit.save_params(self.wh, {'items': items, 'expectedVersion': 0})
        got = profit.customers(self.wh, rng)
        self.assertAlmostEqual(sum(r[op] for r in got['rows']), 3*0.25); self.assertAlmostEqual(sum(r[pub] for r in got['rows']), 3100/31)
        mx = profit.matrix(self.wh, rng); self.assertAlmostEqual(sum(r[mx['cols'].index('op')] for r in mx['rows']), 3*0.25)
        profit.save_params(self.wh, {'items': items[1:], 'expectedVersion': 1})             # 删掉后不再自动补回
        self.assertEqual([i['kind'] for i in profit.params(self.wh)['items']], ['pub'])
        with self.assertRaisesRegex(ValueError, '类别'): profit.save_params(self.wh, {'items': [{**items[0], 'kind': 'x'}]})

    def test_business_scope_and_schema_upgrade(self):
        profit.refresh(self.wh, today=DAY)
        rng = {'from': '2026-10-15', 'to': '2026-10-15'}
        n = lambda req: sum(r[req['cols'].index('n')] for r in req['rows'])
        allc = profit.customers(self.wh, rng)
        self.assertEqual(n(allc), 3); self.assertEqual(dict(map(tuple, allc['biz'])), {'': 2, '集团直链件': 1})
        self.assertEqual(n(profit.customers(self.wh, {**rng, 'biz': 'nodirect'})), 2)
        self.assertEqual(n(profit.customers(self.wh, {**rng, 'biz': 'own'})), 0)
        self.assertEqual(n(profit.matrix(self.wh, {**rng, 'biz': 'nodirect'})), 2)
        with self.assertRaisesRegex(ValueError, '件范围'): profit.customers(self.wh, {**rng, 'biz': 'x'})
        st = profit._state(self.wh); st[str(DAY)]['schema'] = 1; profit._save_state(self.wh, st)   # 旧结构的立方体要重算
        self.assertEqual(profit.stale_days(self.wh, self.wh.version(), DAY), [str(DAY)])

    def test_export_book(self):
        book = profit.export_book({'sheets': [{'name': '结算/对象?', 'headers': ['名称', '票数'], 'rows': [['=1+1', 3], [None, float('nan')], ['x', True]]}]})
        self.assertEqual(book, [('结算 对象 ', ['名称', '票数'], [['=1+1', 3], ['', ''], ['x', 'True']])])
        for bad in ({'sheets': []}, {'sheets': 'x'}, {'sheets': [{'rows': [[1]]*300001}]}):
            with self.assertRaises(ValueError): profit.export_book(bad)
        from server import multi_workbook
        self.assertTrue(multi_workbook(book).startswith(b'PK'))


if __name__ == '__main__': unittest.main()
