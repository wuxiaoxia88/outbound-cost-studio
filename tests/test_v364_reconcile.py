"""整天同步对账撤下平台已删除运单：撤下、上限、票数不符拒绝、撤销恢复；只使用合成账单。"""
from pathlib import Path
import tempfile
import unittest

from server import workbook
from v2.store import Warehouse
from v2 import imports
from test_v2_engine import H, row


class Reconcile(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);self.wh=Warehouse(self.root/'v2');self.i=0

    def tearDown(self):
        if hasattr(self.wh,'_responses'):self.wh._responses.close()
        self.wh.con.close();self.tmp.cleanup()

    def load(self,codes,fee=2,finish=True,other=()):
        self.i+=1;f=self.root/f'{self.i}.xlsx'
        rows=[row(c,fee) for c in codes]+[row(c,fee,hand='2026-09-05 13:00:00') for c in other]
        f.write_bytes(workbook(H,rows))
        gid=imports.create(self.wh,{'source':'automatic','conflictRule':'replace','name':'自动同步 2026-09-01…2026-09-01'})['id']
        job=self.wh.import_file(f,name=f'2026-09-01__t{self.i}.xlsx',group_id=gid)
        self.assertEqual(job['state'],'done',job);self.assertIn('batchId',job)
        if finish:imports.finish(self.wh,{'id':gid})
        return gid,job

    def active(self):
        return sorted(r[0] for r in self.wh.con.execute('SELECT waybill FROM ship WHERE state=1').fetchall())

    def day(self):
        return str(self.wh.con.execute("SELECT day FROM ship WHERE waybill='test-a'").fetchone()[0])

    def test_retires_missing_and_undo_restores(self):
        self.load(['test-a','test-b','test-c'],other=['test-x'])
        gid,job=self.load(['test-a','test-b'],fee=3,finish=False)
        got=imports.reconcile(self.wh,{'id':gid,'batch':job['batchId'],'day':self.day(),'expected':2})
        self.assertEqual((got['stale'],got['retired'],got['waybills']),(1,1,['test-c']))
        imports.finish(self.wh,{'id':gid})
        self.assertEqual(self.active(),['test-a','test-b','test-x'])   # 其他交件日不受影响
        issue=self.wh.con.execute("SELECT issue FROM ship WHERE waybill='test-c'").fetchone()[0]
        self.assertEqual(issue,imports.STALE_ISSUE)
        imports.undo(self.wh,{'id':gid,'expectedVersion':self.wh.version()})
        self.assertEqual(self.active(),['test-a','test-b','test-c','test-x'])
        self.assertEqual(self.wh.con.execute('SELECT count(*) FROM retirements').fetchone()[0],0)

    def test_identical_file_counts_duplicates_as_present(self):
        self.load(['test-a','test-b','test-c'])
        gid,job=self.load(['test-a','test-b','test-c'],finish=False)
        got=imports.reconcile(self.wh,{'id':gid,'batch':job['batchId'],'day':self.day(),'expected':3})
        self.assertEqual(got['stale'],0);self.assertEqual(len(self.active()),3)

    def test_limit_reports_without_retiring(self):
        self.load(['test-a','test-b','test-c'])
        gid,job=self.load(['test-a'],fee=3,finish=False)
        v=self.wh.version()
        got=imports.reconcile(self.wh,{'id':gid,'batch':job['batchId'],'day':self.day(),'expected':1,'limit':1})
        self.assertEqual((got['stale'],got['retired']),(2,0));self.assertEqual(len(self.active()),3);self.assertEqual(self.wh.version(),v)

    def test_over_limit_still_retires_zero_fee_waybills(self):
        self.i+=1;f=self.root/f'{self.i}.xlsx'
        rows=[row(c,2) for c in ('test-a','test-b')]+[row(c,0,parts=(0,0,0)) for c in ('test-z1','test-z2')]
        f.write_bytes(workbook(H,rows))
        g0=imports.create(self.wh,{'source':'automatic','conflictRule':'replace','name':'自动同步 2026-09-01…2026-09-01'})['id']
        self.wh.import_file(f,name=f'2026-09-01__t{self.i}.xlsx',group_id=g0);imports.finish(self.wh,{'id':g0})
        gid,job=self.load(['test-a'],fee=3,finish=False)
        got=imports.reconcile(self.wh,{'id':gid,'batch':job['batchId'],'day':self.day(),'expected':1,'limit':1})
        self.assertEqual((got['stale'],got['retired'],got['free'],got['waybills']),(3,2,2,['test-b']))   # 有费用的只报告
        self.assertEqual(self.active(),['test-a','test-b'])
        imports.finish(self.wh,{'id':gid});imports.undo(self.wh,{'id':gid,'expectedVersion':self.wh.version()})
        self.assertEqual(self.active(),['test-a','test-b','test-z1','test-z2'])

    def test_rejects_count_mismatch_foreign_batch_and_closed_group(self):
        g1,j1=self.load(['test-a','test-b'])
        gid,job=self.load(['test-a'],fee=3,finish=False)
        with self.assertRaisesRegex(ValueError,'不一致'):
            imports.reconcile(self.wh,{'id':gid,'batch':job['batchId'],'day':self.day(),'expected':2})
        with self.assertRaisesRegex(ValueError,'不属于'):
            imports.reconcile(self.wh,{'id':gid,'batch':j1['batchId'],'day':self.day(),'expected':2})
        with self.assertRaisesRegex(ValueError,'导入操作已结束'):
            imports.reconcile(self.wh,{'id':g1,'batch':j1['batchId'],'day':self.day(),'expected':2})
        self.assertEqual(len(self.active()),2)


class SyncCallsReconcile(unittest.TestCase):
    def test_process_day_reconciles_with_tolerance_limit(self):
        import datetime as dt
        from unittest.mock import Mock
        from scripts import daily_sync as sync
        with tempfile.TemporaryDirectory() as t:
            root=Path(t);src=root/'src.xlsx'
            src.write_bytes(workbook(H,[row(f'test-{i}',2,hand='2026-10-15 13:00:00') for i in range(3)]))
            zto=Mock();zto.call.return_value={'data':{'billCount':3,'totalFee':6}}
            cost=Mock();cost.upload.return_value='job';calls=[]
            def call(path,body=None,**k):
                calls.append((path,body))
                if path.startswith('/api/v2/jobs'):return {'state':'done','stats':{'new':3,'duplicate':0},'batchId':'b1'}
                return {'stale':1,'retired':1,'waybills':['test-old']}
            cost.call.side_effect=call;record={'expectedBillCount':3}
            sync.process_day(dt.date(2026,10,15),record,lambda r:None,zto,cost,'g',root/'archive',('test-task',str(src)),root)
        self.assertEqual(calls[-1],('/api/v2/batches/reconcile',{'id':'g','batch':'b1','day':'2026-10-15','expected':3,'limit':0}))
        self.assertEqual((record['status'],record['staleRetired'],record['staleWaybills']),('done',1,['test-old']))


if __name__=='__main__':unittest.main()
