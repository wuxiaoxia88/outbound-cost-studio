"""单客户利润分析报告：期间、客户类型、报告数字（合成利润立方体）。"""
import datetime as dt
from pathlib import Path
import tempfile
import unittest

from v2 import creport
from test_v317_profile import FakeWarehouse, write_cube


class Period(unittest.TestCase):
    def test_kinds(self):
        p = creport.period({'kind': 'month', 'month': '2026-01'})
        self.assertEqual((str(p['from']), str(p['to']), str(p['prevFrom']), str(p['prevTo'])), ('2026-01-01', '2026-01-31', '2025-12-01', '2025-12-31'))
        p = creport.period({'kind': 'quarter', 'quarter': '2026-q1'})
        self.assertEqual((str(p['from']), str(p['to']), str(p['prevFrom']), str(p['prevTo'])), ('2026-01-01', '2026-03-31', '2025-10-01', '2025-12-31'))
        p = creport.period({'kind': 'day', 'from': '2026-11-10', 'to': '2026-11-16'})
        self.assertEqual((str(p['prevFrom']), str(p['prevTo'])), ('2026-11-03', '2026-11-09'))
        for bad in ({'kind': 'month', 'month': '2026-13'}, {'kind': 'quarter', 'quarter': '2026-Q5'}, {'kind': 'x'}, {'kind': 'day', 'from': '2025-01-01', 'to': '2026-11-01'}):
            with self.assertRaises(ValueError): creport.period(bad)


class Types(unittest.TestCase):
    def test_classify(self):
        conf = {'overrides': {'甲': 'K2'}, 'areas': ['瑞安二部薰衣草']}
        c = lambda n, t='直营客户': creport.classify(n, t, conf)[0]
        self.assertEqual([c('K1-王'), c('K2-韩'), c('郑金瑞CK', '业务员'), c('业务部张蒙', '业务员'), c('瑞安二部薰衣草', '下级网点'), c('瑞安二部江溪', '下级网点'), c('曾志远'), c('甲')],
                         ['K1', 'K2', 'CK', 'SM', 'A', 'XS', 'OT', 'K2'])   # 带 CK 的业务员工号算窗口客户
        self.assertTrue(creport.classify('甲', '', conf)[1])


class Report(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); root = Path(self.tmp.name)
        self.wh = FakeWarehouse(root); write_cube(root)

    def tearDown(self): self.tmp.cleanup()

    def test_report_numbers_and_type_override(self):
        r = creport.report(self.wh, {'l1': '甲', 'kind': 'day', 'from': '2026-11-16', 'to': '2026-12-01'})
        I = {k: i for i, k in enumerate(r['cols'])}
        cur = [x for x in r['cells'] if x[I['cur']]]; prev = [x for x in r['cells'] if not x[I['cur']]]
        self.assertEqual(sum(x[I['n']] for x in cur), 400*16); self.assertEqual(sum(x[I['n']] for x in prev), 400*15)
        self.assertEqual(r['days'], 16); self.assertEqual(r['prevDays'], 15)
        self.assertEqual(len(r['daily']), 16); self.assertEqual(r['type'], 'OT')
        self.assertIn('eff', r['profile']); self.assertIn('error', r['quote'])                 # 合成数据没有报价目录：报价部分报错但报告照出
        creport.save_type(self.wh, {'l1': '甲', 'type': 'K1'})
        r = creport.report(self.wh, {'l1': '甲', 'kind': 'month', 'month': '2026-11'})
        self.assertEqual((r['type'], r['typeManual']), ('K1', True))
        creport.save_type(self.wh, {'l1': '甲', 'type': ''})
        self.assertEqual(creport.type_conf(self.wh)['overrides'], {})
        with self.assertRaises(ValueError): creport.save_type(self.wh, {'l1': '甲', 'type': 'XX'})
        with self.assertRaises(ValueError): creport.report(self.wh, {'l1': '丁', 'kind': 'month', 'month': '2026-11'})
        with self.assertRaises(ValueError): creport.report(self.wh, {'kind': 'month', 'month': '2026-11'})

    def test_pdf_without_chrome(self):
        old = creport.CHROME; creport.CHROME = []
        import os; env = os.environ.pop('COST_CHROME', None)
        try:
            if creport._chrome() is None:
                with self.assertRaisesRegex(ValueError, 'Chrome'): creport.pdf({'l1': '甲'}, 1)
        finally:
            creport.CHROME = old
            if env: os.environ['COST_CHROME'] = env





class Warm(unittest.TestCase):
    def test_warm_target_is_biggest_customer_of_latest_month(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); wh = FakeWarehouse(root); write_cube(root)
            t = creport.warm_target(wh)
            self.assertEqual((t['kind'], t['month'], t['map']), ('month', '2026-12', 'geo'))
            self.assertIn(t['l1'], ('甲', '乙', '丙'))




class Reprice(unittest.TestCase):
    def test_reprice_data_and_aliases(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); wh = FakeWarehouse(root); write_cube(root)
            r = creport.reprice_data(wh, {'l1': '甲', 'month': '2026-12'})
            self.assertEqual(r['months'], ['2026-10', '2026-11', '2026-12'])
            self.assertEqual(sum(x[2] for x in r['cells']['2026-11']), 400*30); self.assertEqual(r['cells']['2026-10'], [])
            self.assertEqual(r['aliases'], [])
            creport.save_type(wh, {'l1': '甲', 'aliases': ['乙', '甲', '']})                 # 曾用名去掉自己和空值
            self.assertEqual(creport.type_conf(wh)['aliases'], {'甲': ['乙']})
            r = creport.reprice_data(wh, {'l1': '甲', 'month': '2026-11'})
            self.assertEqual(r['aliases'], ['乙']); self.assertEqual(sum(x[2] for x in r['cells']['2026-11']), 400*30+400*24+100*6)
            rep = creport.report(wh, {'l1': '甲', 'kind': 'month', 'month': '2026-11'})
            I = {k: i for i, k in enumerate(rep['cols'])}
            self.assertEqual(sum(x[I['n']] for x in rep['cells'] if x[I['cur']]), 400*30+400*24+100*6)   # 报告也按曾用名合并
            self.assertIn('cells', rep['reprice'])
            creport.save_type(wh, {'l1': '甲', 'aliases': []}); self.assertEqual(creport.type_conf(wh)['aliases'], {})
            with self.assertRaises(ValueError): creport.reprice_data(wh, {'l1': '甲', 'month': '2026/11'})


class TypeReport(unittest.TestCase):
    def test_type_report_split_dewu_and_aliases(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); wh = FakeWarehouse(root); write_cube(root)
            r = creport.type_report(wh, {'type': 'ALL', 'kind': 'month', 'month': '2026-11'})
            I = {k: i for i, k in enumerate(r['cols'])}
            types = {(x[I['l1']], x[I['type']]) for x in r['rows']}
            self.assertIn(('丙', 'DW'), types); self.assertIn(('甲', 'OT'), types)        # 非关系网点的件单独成「直联分润件（得物）」
            self.assertEqual(len(r['daily']), 30); self.assertEqual(r['days'], 30)
            dw = creport.type_report(wh, {'type': 'DW', 'kind': 'month', 'month': '2026-11'})
            self.assertEqual({x[1] for x in dw['rows']}, {'丙'})
            creport.save_type(wh, {'l1': '甲', 'aliases': ['乙']})
            r = creport.type_report(wh, {'type': 'OT', 'kind': 'month', 'month': '2026-11'})
            self.assertEqual([m['l1'] for m in r['members']], ['甲'])                    # 曾用名并到现名
            self.assertEqual(r['members'][0]['n'], 400*30+400*24+100*6)
            with self.assertRaises(ValueError): creport.type_report(wh, {'type': 'XX', 'kind': 'month', 'month': '2026-11'})
            with self.assertRaises(ValueError): creport.type_report(wh, {'type': 'K2', 'kind': 'month', 'month': '2026-11'})   # 没有这类客户
            with self.assertRaises(ValueError): creport.save_type(wh, {'l1': '甲', 'type': 'DW'})

    def test_batch_progress(self):
        creport.JOBS['t1'] = {'state': 'running', 'done': 0, 'total': None, 'error': None, 't': 0, 'dir': None, 'file': ''}
        creport.batch_progress('t1', total=3); creport.batch_progress('t1', done=True)
        self.assertEqual(creport.batch_status({'job': 't1'}), {'state': 'running', 'done': 1, 'total': 3, 'error': None})
        with self.assertRaises(ValueError): creport.batch_file({'job': 't1'})
        creport.JOBS.pop('t1')
        with self.assertRaises(ValueError): creport.batch_status({'job': 'nope'})


if __name__ == '__main__': unittest.main()
