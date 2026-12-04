"""盈亏明细同步的合成测试：假平台分页、两遍口径合并、拒绝脏数据、汇总对账、月初补拉、月报；不访问真实平台。"""
import datetime as dt
import io
import json
from contextlib import redirect_stdout
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch

import duckdb
from scripts import profit_sync as ps


def bill(code, day, zc='0.5', income='3.1', cost='2.2', **kw):
    r = {k: None for k in ps.COLUMNS}
    r.update(billCode=code, billDate=str(day), siteName='测试网点', accountUserName='test-客户', zcByFee=zc, totalIncome=income,
             totalCost=cost, totalProfit=str(Decimal(income)-Decimal(cost)), policyFee='-1.0', transitFeeCost='1', deliveryFeeCost='1.2',
             settleWeight='0.85', deliveryTime='', totalBillCount=None)
    r.update(kw); return r


class FakePlatform:
    def __init__(self, data, summary=None, flow_zc='0.7'):
        self.data, self.summ, self.flow_zc, self.calls = data, summary or {}, flow_zc, []
    def pages(self, day, mode):
        rows = [dict(r, zcByFee=self.flow_zc) if mode == 1 else r for r in self.data.get(day, [])]
        self.calls.append((day, mode))
        for i in range(0, max(len(rows), 1), ps.PAGE):
            yield rows[i:i+ps.PAGE]
        if rows and len(rows) % ps.PAGE == 0: yield []
    def summary(self, start, end, date_type):
        return self.summ.get((start, end, date_type))


class ProfitSync(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.home = Path(self.tmp.name); self.day = dt.date(2026, 10, 15)
        self.j = ps.Journal(self.home)
    def tearDown(self): self.j.close(); self.tmp.cleanup()

    def read(self, day):
        cur = duckdb.connect().execute(f"SELECT * FROM read_parquet('{ps.day_path(self.home, day)}') ORDER BY billCode")
        names = [c[0] for c in cur.description]
        return [dict(zip(names, r)) for r in cur.fetchall()]

    def test_pages_merge_and_types(self):
        rows = [bill(f'test-{i}', self.day) for i in range(5)]
        summ = {(self.day, self.day, 1): {'totalBillCount': '5', 'totalIncome': '15.5', 'totalCost': '8.5', 'totalProfit': '7.0', 'policyFee': '-5'}}
        with patch.object(ps, 'PAGE', 2):
            r = ps.process_day(FakePlatform({self.day: rows}, summ), self.home, self.day, self.j)
        self.assertEqual((r['rows'], r['pages'], r['flowMissing'], r['status']), (5, 3, 0, 'done'))
        df = self.read(self.day)
        self.assertEqual([r['billCode'] for r in df], [f'test-{i}' for i in range(5)])
        self.assertEqual(sum(r['zcByFee'] for r in df), Decimal('2.5')); self.assertEqual(sum(r['zcByFeeFlow'] for r in df), Decimal('3.5'))
        self.assertEqual(df[0]['billDate'], dt.date(2026, 10, 15)); self.assertTrue(all(r['deliveryTime'] is None for r in df))
        self.assertEqual(df[0]['settleWeight'], Decimal('0.85'))
        # 汇总不含包月费：成本 11-2.5=8.5、利润 4.5+2.5=7 → 差额 0
        self.assertEqual({k: Decimal(v) for k, v in r['gap'].items()}, dict.fromkeys(('count', 'income', 'costExZc', 'profitExZc', 'policy'), 0))
        self.assertEqual(self.j.get(self.day)['rows'], 5)

    def test_exact_page_multiple_and_empty_day(self):
        with patch.object(ps, 'PAGE', 2):
            r = ps.process_day(FakePlatform({self.day: [bill(f'test-{i}', self.day) for i in range(4)]}), self.home, self.day, self.j)
            e = ps.process_day(FakePlatform({}), self.home, self.day+dt.timedelta(days=1), self.j)
        self.assertEqual((r['rows'], r['pages']), (4, 3)); self.assertEqual(e['rows'], 0); self.assertEqual(e['summary'], None)

    def test_rejects_bad_type_wrong_day_duplicates_and_keeps_old_file(self):
        ps.process_day(FakePlatform({self.day: [bill('test-a', self.day)]}), self.home, self.day, self.j)
        for rows, msg in (([bill('test-a', self.day, totalIncome='abc')], '类型不符'),
                          ([bill('test-a', self.day+dt.timedelta(days=1))], '非 2026-10-15'),
                          ([bill('test-a', self.day), bill('test-a', self.day)], '重复')):
            with self.assertRaisesRegex(ps.SyncError, msg):
                ps.process_day(FakePlatform({self.day: rows}), self.home, self.day, self.j)
        self.assertEqual(len(self.read(self.day)), 1)
        self.assertEqual([p.name for p in self.home.iterdir() if p.name.startswith('.work-')], [])

    def test_field_changes_recorded(self):
        row = bill('test-a', self.day, newField='x'); row.pop('hdFeeS')
        r = ps.process_day(FakePlatform({self.day: [row]}), self.home, self.day, self.j)
        self.assertEqual((r['addedColumns'], r['missingColumns']), (['newField'], ['hdFeeS']))

    def test_plan_recent_and_month_start(self):
        today = dt.date(2026, 12, 3)
        days = ps.plan_days(self.j, today)
        self.assertEqual(days[:7], [dt.date(2026, 11, 24)+dt.timedelta(days=i) for i in range(7)])   # 截至 T-3
        self.assertEqual(len(days), 30)      # 最近 7 天（11-24~11-30）+ 11 月 1~23 日
        self.j.save(dt.date(2026, 11, 1), {'status': 'done', 'fetchedAt': '2026-12-01T03:00'})
        self.j.save(dt.date(2026, 11, 2), {'status': 'done', 'fetchedAt': '2026-11-30T03:00'})
        days = ps.plan_days(self.j, today)
        self.assertNotIn(dt.date(2026, 11, 1), days); self.assertIn(dt.date(2026, 11, 2), days)
        self.assertEqual(len(ps.plan_days(self.j, dt.date(2026, 12, 6))), 7)
        self.assertEqual(len(ps.plan_days(self.j, dt.date(2026, 12, 7))), 7)
        first = ps.plan_days(self.j, dt.date(2026, 12, 8))      # 8 日：12-01 前后的拉取都早于 8 日，整月重拉
        self.assertEqual(len(first), 35); self.assertIn(dt.date(2026, 11, 1), first)
        self.j.save(dt.date(2026, 11, 1), {'status': 'done', 'fetchedAt': '2026-12-08T03:00'})
        self.assertNotIn(dt.date(2026, 11, 1), ps.plan_days(self.j, dt.date(2026, 12, 10)))
        self.assertIn(dt.date(2026, 11, 1), ps.plan_days(self.j, dt.date(2026, 12, 11)))   # 回算后再拉
        self.j.save(dt.date(2026, 11, 1), {'status': 'done', 'fetchedAt': '2026-12-11T03:00'})
        self.assertNotIn(dt.date(2026, 11, 1), ps.plan_days(self.j, dt.date(2026, 12, 12)))
        self.assertEqual(len(ps.plan_days(self.j, dt.date(2026, 12, 13))), 7)
        self.assertEqual(ps.plan_days(self.j, today, dt.date(2026, 9, 1), dt.date(2026, 9, 3)), [dt.date(2026, 9, d) for d in (1, 2, 3)])

    def _args(self, **kw):
        return SimpleNamespace(**{'home': str(self.home), 'start': None, 'end': None, 'budget': 0, 'key_file': '', 'zto_url': '', **kw})

    def test_run_budget_failure_and_summary(self):
        self.j.close()
        days = [dt.date(2026, 9, d) for d in (1, 2, 3)]
        data = {days[0]: [bill('test-a', days[0])], days[1]: [bill('test-b', days[1], totalIncome='x')], days[2]: [bill('test-c', days[2])]}
        out = io.StringIO()
        with redirect_stdout(out):
            code = ps.run(self._args(start='2026-09-01', end='2026-09-03'), today=dt.date(2026, 12, 1), platform=FakePlatform(data))
        self.assertEqual(code, 1); self.assertIn('09-02 失败：字段类型不符', out.getvalue())
        self.j = ps.Journal(self.home)
        self.assertEqual(self.j.get(days[1])['status'], 'failed'); self.assertEqual(self.j.get(days[2])['status'], 'done')
        self.j.close()
        clock = iter([0, 0, 0, 3600, 3600])
        with patch.object(ps.time, 'monotonic', side_effect=lambda: next(clock, 3600)), redirect_stdout(io.StringIO()) as o:
            ps.run(self._args(start='2026-09-01', end='2026-09-03', budget=1), today=dt.date(2026, 12, 1), platform=FakePlatform(data))
        self.assertIn('下轮继续', o.getvalue())
        self.j = ps.Journal(self.home)
        with self.assertRaisesRegex(ps.SyncError, 'T-3'):
            self.j.close(); ps.run(self._args(start='2026-11-29', end='2026-11-29'), today=dt.date(2026, 12, 1), platform=FakePlatform({}))
        self.j = ps.Journal(self.home)

    def test_month_report(self):
        d1, d2 = dt.date(2026, 9, 1), dt.date(2026, 9, 2)
        p = FakePlatform({d1: [bill('test-a', d1)], d2: [bill('test-b', d2)]},
                         {(d1, dt.date(2026, 9, 30), 2): {'totalBillCount': '2', 'totalIncome': '6.2', 'totalCost': '3.4', 'totalProfit': '2.8',
                                                           'policyFee': '-2', 'deliveryFeeCost': '3.4'}})
        for d in (d1, d2): ps.process_day(p, self.home, d, self.j)
        with redirect_stdout(io.StringIO()):
            ps.month_report(SimpleNamespace(home=str(self.home), month='2026-09'), platform=p)
        text = (self.home/'reports'/'2026-09.md').read_text()
        self.assertIn('本地日文件 2/30 天', text); self.assertIn('| 票数 | 2 | 2 | 0 | — | ✓ |', text)
        self.assertIn('| 派费 deliveryFeeCost | 2.40 | 3.40 | -1.00 | -0.50000 | ✗ |', text)
        self.assertIn('需查明', text)

    def test_month_report_per_bill_tolerance(self):
        d = dt.date(2026, 9, 1)
        rows = [bill(f'test-{i}', d, income='3', cost='2.5', zc='0') for i in range(3000)]
        plat = {'totalBillCount': '3001', 'totalIncome': '9000', 'totalCost': '7502.9', 'totalProfit': '1497.1',
                'policyFee': '-3002.9', 'deliveryFeeCost': '3600'}
        p = FakePlatform({d: rows}, {(d, dt.date(2026, 9, 30), 2): plat})
        ps.process_day(p, self.home, d, self.j)
        with redirect_stdout(io.StringIO()):
            ps.month_report(SimpleNamespace(home=str(self.home), month='2026-09'), platform=p)
        text = (self.home/'reports'/'2026-09.md').read_text()
        self.assertIn('✓ 后补件容差内', text); self.assertIn('| -2.90 | -0.00097 | ✓ 每票≤0.001元 |', text)
        self.assertIn('结论：通过', text)

    def test_customer_report_scope_and_mapping(self):
        d = dt.date(2026, 9, 1)
        own = dict(businessType='本网点的件', sendStatus='已发货', transitFeeCost='1.5', buyBillFeeCost='1.05', billFineFeePolicy='-1', transitFeePolicy='0',
                   valueAddedFeeCost='0.3', accountUserTypeStr='直营客户')
        rows = [bill(f'test-a{i}', d, zc='0.5', **own) for i in range(4)]
        rows += [bill('test-g', d, businessType='集团直链件', sendStatus='已发货', accountUserTypeStr='直营客户'),      # 平台客户页不含
                 bill('test-u', d, businessType='本网点的件', sendStatus='未发货', accountUserTypeStr='直营客户'),
                 bill('test-n', d, accountUserName=None, accountUserTypeStr='无对象', businessType='本网点的件', sendStatus='已发货')]
        plat = [{'accountUserTypeStr': '直营客户', 'accountUserName': 'test-客户', 'totalBillCount': '4', 'totalIncome': '12.4',
                 'totalCost': '6.8', 'transitFeeCost': '4', 'deliveryFeeCost': '4.8', 'buyBillFeeCost': '4.2', 'billFineFeePolicyOne': '-4',
                 'transitFeePolicyOne': '0', 'valueAddedFeeCost': '0.2', 'returnBillFeeCostOne': '1.0', 'totalProfit': '5.6'},
                {'accountUserTypeStr': '无对象', 'accountUserName': '-', 'totalBillCount': '1', 'totalIncome': '3.1', 'totalCost': '1.7',
                 'transitFeeCost': '0.5', 'deliveryFeeCost': '1.2', 'totalProfit': '1.4'}]
        p = FakePlatform({d: rows}); p.by_account_user = lambda a, b: plat
        ps.process_day(p, self.home, d, self.j)
        with redirect_stdout(io.StringIO()):
            code = ps.customer_report(SimpleNamespace(home=str(self.home), month='2026-09'), platform=p)
        text = (self.home/'reports'/'2026-09-customers.md').read_text()
        self.assertEqual(code, 0, text); self.assertIn('2/2 个结算对象通过', text)
        self.assertIn('| 直营客户 | test-客户 | 4 | 4 |', text)               # 集团直链件、未发货不计
        self.assertIn('| 成本（不含包月费） | 6.80 | 6.80 |', text)            # 本地 2.2×4 − 包月费 0.5×4
        self.assertIn('| 增值成本（含退件费） | 1.20 | 1.20 |', text)
        plat[0]['deliveryFeeCost'] = '4.9'                                       # 0.1/4 票 = 0.025 > 0.001
        with redirect_stdout(io.StringIO()):
            self.assertEqual(ps.customer_report(SimpleNamespace(home=str(self.home), month='2026-09'), platform=p), 1)
        self.assertIn('## ✗ test-客户', (self.home/'reports'/'2026-09-customers.md').read_text())


if __name__ == '__main__': unittest.main()
