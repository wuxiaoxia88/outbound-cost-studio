"""客户报价：系统报价公式解析、省名归一、逐票核对、实际调价时段、从实收反推价格表；只用合成数据。"""
import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest

from v2.store import Warehouse
from v2 import quotes, profit
from scripts import quote_sync as qs, profit_sync as ps
from test_v37_profit_sync import FakePlatform, bill


def fee(*attrs, text=''):
    return {'feeFormula': {'formatStr': text, 'attributes': [dict(code=c, value=v, carryVal=cv) for c, v, cv in attrs]}}


def zone(name, provs, ranges):
    return {'areaName': name, 'areaGroupInfos': [{'fullName': p} for p in provs],
            'quoteWeightInfo': [{'weightStart': str(lo), 'weightEnd': str(hi), 'quoteConditionAndFeeInfos': [{'quoteConditions': None,
                'weightFeeInfos': [{'startTime': '2026-10-01', 'endTime': '2026-12-31', 'feeDetails': [{'feeName': '应收总金额', **f}]}]}]} for lo, hi, f in ranges]}


FLAT = lambda v: fee(('RMB_EACH_BILL', v, None))
TAIL = fee(('RMB_EACH_BILL', '3.0', None), ('ADD', None, None), ('WEIGHT', None, 1), ('MULTIPLY', None, None), ('CONTINUE_WEIGHT_PRICE', '2', None))
MINUS1 = fee(('RMB_EACH_BILL', '35', None), ('ADD', None, None), ('LEFT_BRACKET', None, None), ('WEIGHT', None, None), ('SUBTRACT', None, None),
             ('FIRST_WEIGHT', '1', None), ('RIGHT_BRACKET', None, None), ('MULTIPLY', None, None), ('CONTINUE_WEIGHT_PRICE', '25', None))


class Parse(unittest.TestCase):
    def test_formula_and_province(self):
        self.assertEqual([qs.province(x) for x in ('江苏省', '广西壮族自治区', '新疆维吾尔自治区', '香港特别行政区', '天津', '内蒙古自治区')],
                         ['江苏', '广西', '新疆', '香港', '天津', '内蒙古'])
        z = qs.parse_detail({'areaDetails': [zone('一区', ['江苏省', '浙江省'], [(0, 1, FLAT('2.3')), (1, 3, FLAT('2.7')), (3, 999, TAIL)]),
                                              zone('港澳台', ['台湾'], [(0, 999, MINUS1)])]})
        r = z[0]['ranges']
        self.assertEqual((r[2]['base'], r[2]['perKg'], r[2]['carry']), (3.0, 2.0, 1.0))
        self.assertEqual([qs.price(r, w) for w in (0, 1.0, 1.01, 3.0, 3.2)], [2.3, 2.3, 2.7, 2.7, 11.0])   # 左开右闭，3.2kg 进位到 4kg
        self.assertEqual(qs.price(z[1]['ranges'], 2.5), 72.5)                                           # 35 + (2.5−1)×25，实重
        self.assertEqual(qs.formula({'feeFormula': {'formatStr': '奇怪', 'attributes': [{'code': 'UNKNOWN'}]}}), {'text': '奇怪'})


class Periods(unittest.TestCase):
    def test_split_and_odd_day(self):
        D = lambda i: dt.date(2026, 11, i)
        daily = [(D(1), 100, 2, 'A'), (D(2), 100, 3, 'A'), (D(3), 100, 99, 'B'), (D(4), 100, 0, 'B'), (D(5), 100, 98, 'B'), (D(6), 100, 97, 'B')]
        per, odd = quotes.periods(daily)
        self.assertEqual([(p['from'], p['to'], p['quote']) for p in per], [('2026-11-01', '2026-11-02', None), ('2026-11-03', '2026-11-06', 'B')])
        self.assertEqual([o['day'] for o in odd], ['2026-11-04'])


class Infer(unittest.TestCase):
    def test_recover_bands_zones_tail(self):
        pts = []
        for prov, extra, per in (('广东', 0, 2), ('山东', 0, 2), ('江苏', 0, 1), ('新疆', 10, 10)):
            for w in [0.3, 0.6, 0.9, 1.0, 1.1, 1.4, 1.6, 2.0, 2.4, 2.9]:
                pr = (2.3 if w <= 1 else 2.7 if w <= 1.5 else 3.3 if w <= 2 else 3.8 if w <= 2.5 else 4.3) + extra
                pts.append((prov, w, pr, 5))
            for w in (3.2, 4.0, 5.5, 7.1):
                pts.append((prov, w, 3.0 + per*__import__('math').ceil(w), 30))
        r = quotes.infer(pts)
        self.assertEqual(r['cuts'], [1, 1.5, 2, 2.5, 3.0]); self.assertAlmostEqual(r['coverage'], 1.0)
        zs = {tuple(z['provinces']): z for z in r['zones']}
        self.assertIn(('山东', '广东'), zs); self.assertIn(('江苏',), zs); self.assertIn(('新疆',), zs)
        self.assertEqual([z['weak'] for z in r['zones']], [[], [], []])
        pts.append(('海南', 0.5, 2.3, 3))                       # 样本极少的省份并入同价分区并标记低置信
        self.assertIn('海南', [w for z in quotes.infer(pts)['zones'] for w in z['weak']])
        t = zs[('江苏',)]['ranges'][-1]
        self.assertEqual((t['base'], t['perKg'], t['carry']), (3.0, 1.0, 1.0))


class Check(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); root = Path(self.tmp.name)
        self.wh = Warehouse(root/'v2'); self.j = ps.Journal(root/'profit')
        day = dt.date(2026, 11, 3)
        rows = [bill('test-a', day, accountUserName='客户甲', provinceName='广东', settleWeight='0.8', billFeeIncome='2.3', centerFeeIncome='0', businessType='本网点的件'),
                bill('test-b', day, accountUserName='客户甲', provinceName='广东', settleWeight='3.2', billFeeIncome='2.3', centerFeeIncome='8.7', businessType='本网点的件'),
                bill('test-c', day, accountUserName='客户甲', provinceName='广东', settleWeight='1.2', billFeeIncome='2.3', centerFeeIncome='0.9', businessType='本网点的件'),
                bill('test-d', day, accountUserName='客户乙', provinceName='广东', settleWeight='0.5', billFeeIncome='2.0', centerFeeIncome='0', businessType='本网点的件')]
        ps.process_day(FakePlatform({day: rows}), root/'profit', day, self.j)
        z = qs.parse_detail({'areaDetails': [zone('二区', ['广东省'], [(0, 1, FLAT('2.3')), (1, 3, FLAT('2.7')), (3, 999, TAIL)])]})
        cat = {'generated': 'x', 'quotes': [{'inventoryId': 1, 'groupId': 1, 'name': '甲报价', 'begin': '2026-10-01', 'end': '2026-12-31',
                                             'status': '生效中', 'objects': ['客户甲'], 'zones': z}]}
        (root/'quotes').mkdir(); (root/'quotes'/'catalog.json').write_text(json.dumps(cat, ensure_ascii=False))

    def tearDown(self):
        self.j.close(); self.wh.con.close(); self.tmp.cleanup()

    def test_check_and_customer(self):
        got = quotes.check(self.wh, {'from': '2026-11-03', 'to': '2026-11-03'})
        rows = {r[1]: dict(zip(got['cols'], r)) for r in got['rows']}
        a, b = rows['客户甲'], rows['客户乙']
        self.assertEqual((a['n'], a['ok'], a['over_n'], a['none_n']), (3, 2, 1, 0))     # 1.2kg 应收 2.7，实收 3.2 多收
        self.assertAlmostEqual(a['over_amt'], 0.5); self.assertEqual(b['none_n'], 1)
        c = quotes.customer(self.wh, {'from': '2026-11-03', 'to': '2026-11-03', 'l1': '客户甲'})
        self.assertEqual([q['name'] for q in c['quotes']], ['甲报价'])
        self.assertEqual(c['periods'][0]['quote'], None)                                 # 一天 2/3 吻合，不到 90%
        self.assertIsNotNone(c['periods'][0]['inferred'])
        self.assertEqual(c['samples'][0][0], 'test-c')
        with self.assertRaisesRegex(ValueError, '最多 3 个月'): quotes.check(self.wh, {'from': '2026-01-01', 'to': '2026-11-03'})

    def test_costs_and_drafts(self):
        rng = {'from': '2026-11-03', 'to': '2026-11-03'}
        n = lambda r: sum(x[r['cols'].index('n')] for x in r['rows'])
        self.assertEqual((n(quotes.costs(self.wh, {**rng, 'l1': '客户甲'})), n(quotes.costs(self.wh, {**rng, 'all': True}))), (3, 4))
        hw = {x[1] for x in quotes.costs(self.wh, {**rng, 'l1': '客户甲'})['rows']}
        self.assertEqual(hw, {0.8, 1.2, 3.2})                                            # 总部结算重量 0.1kg 格
        r = quotes.costs(self.wh, {**rng, 'all': True}); self.assertEqual((r['op'], r['pub']), (0.0, 0.0))  # 无立方体时按 0
        with self.assertRaisesRegex(ValueError, '全网点'): quotes.costs(self.wh, rng)
        with self.assertRaisesRegex(ValueError, '名称'): quotes.save_draft(self.wh, {'customer': '客户甲'})
        d = quotes.save_draft(self.wh, {'title': '方案一', 'customer': '客户甲', 'edits': {'0|0-1': '2.5'}})['items']
        self.assertEqual((len(d), d[0]['title'], quotes.drafts(self.wh)['items'][0]['edits']), (1, '方案一', {'0|0-1': '2.5'}))
        self.assertEqual(quotes.save_draft(self.wh, {'delete': d[0]['id']})['items'], [])


if __name__ == '__main__': unittest.main()
