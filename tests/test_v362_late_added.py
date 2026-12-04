"""后补件容差、失败日自动重建、票数巡检的合成测试；不访问真实平台或正式库。"""
import datetime as dt
from decimal import Decimal
import io
import json
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import Mock, patch

from server import workbook
from scripts import daily_sync as sync
from test_v2_engine import H, row


class LateAdded(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);self.day=dt.date(2026,10,15)
    def tearDown(self):self.tmp.cleanup()

    def test_allowance_rule(self):
        self.assertTrue(sync.late_allowed(100000,0))
        self.assertTrue(sync.late_allowed(100000,50))
        self.assertFalse(sync.late_allowed(100000,51))
        self.assertTrue(sync.late_allowed(20000,20))
        self.assertFalse(sync.late_allowed(20000,21))     # 超过 0.1%
        self.assertFalse(sync.late_allowed(100000,-1))    # 平台减少不放行
        self.assertFalse(sync.late_allowed(2,1))

    def _process(self,rows,expected,after):
        source=self.root/'src.xlsx'
        source.write_bytes(workbook(H,[row(f'test-{i}',2,hand='2026-10-15 13:00:00') for i in range(rows)]))
        zto=Mock();zto.call.return_value={'data':{'billCount':after,'totalFee':rows*2}}
        cost=Mock();cost.upload.return_value='job'
        cost.call.return_value={'state':'done','stats':{'new':rows,'duplicate':0},'batchId':'b','stale':0,'retired':0,'waybills':[]}
        record={'expectedBillCount':expected}
        sync.process_day(self.day,record,lambda r:None,zto,cost,'g',self.root/'archive',('test-task',str(source)),self.root)
        return record,cost

    def test_small_late_addition_imports_and_marks(self):
        with patch.object(sync,'LATE_RATIO',Decimal('0.5')),patch.object(sync.time,'sleep'):
            record,cost=self._process(4,4,5)
        self.assertEqual(record['status'],'done');self.assertEqual(record['lateAdded'],1);cost.upload.assert_called_once()

    def test_exceeding_or_mismatched_counts_still_fail(self):
        with patch.object(sync,'LATE_RATIO',Decimal('0.5')):
            with self.assertRaisesRegex(sync.SyncError,'不一致'):self._process(4,4,7)   # 超比例
            with self.assertRaisesRegex(sync.SyncError,'不一致'):self._process(4,4,3)   # 平台减少
            with self.assertRaisesRegex(sync.SyncError,'不一致'):self._process(4,5,5)   # 文件少于创建前票数

    def _args(self,**kw):
        key=self.root/'key.json';key.write_text(json.dumps({'apiKey':'synthetic-key'}))
        base=dict(home=str(self.root/'sync'),raw_root=str(self.root/'raw'),start=None,end=None,recheck_days=1,resume=[],
                  restart_export=[],audit_days=0,audit_budget=45,key_file=str(key),zto_url='http://127.0.0.1:9800',cost_url='http://127.0.0.1:8888',export_root=str(self.root))
        base.update(kw);return SimpleNamespace(**base)

    def _cost(self):
        cost=Mock();cost.headers={}
        cost.call.side_effect=lambda p,*a,**k:{'/api/health':{'ok':True,'version':'3.6.4'},'/api/bootstrap':{'token':'t'},'/api/v2/batches/start':{'id':'g'},'/api/v2/batches/finish':{}}[p]
        return cost

    def test_failed_after_download_restarts_export_automatically(self):
        journal=sync.Journal(self.root/'sync');journal.start('old')
        journal.save('old',self.day,{'status':'failed','taskId':'old-task','rows':100,'billCount':101,'createStarted':'x','expectedBillCount':100})
        journal.finish('old','failed','x');journal.close()
        seen=[]
        def fake(day,record,*a,**k):
            seen.append(dict(record));record.update(status='done',rows=1,new=1,replaced=0,duplicate=0,feeGap='0',addedColumns=[],missingColumns=[])
        with patch.object(sync,'HTTP',side_effect=[Mock(),self._cost()]),patch.object(sync,'process_day',side_effect=fake):
            with redirect_stdout(io.StringIO()):self.assertEqual(sync.run(self._args(start=str(self.day),end=str(self.day))),0)
        self.assertEqual(seen[0],{'supersedes':{'createStarted':'x','expectedBillCount':100,'taskId':'old-task','status':'failed','rows':100,'billCount':101}})

    def _audit_run(self,**kw):
        today=dt.datetime.now(sync.SHANGHAI).date();end=today-dt.timedelta(days=1)
        changed,same,never=end-dt.timedelta(days=3),end-dt.timedelta(days=2),end-dt.timedelta(days=1)
        journal=sync.Journal(self.root/'sync');journal.start('old')
        for d,n in ((changed,10),(same,20)):journal.save('old',d,{'status':'done','rows':n,'billTotalFee':'1'})
        journal.save('old',never,{'status':'failed'});journal.finish('old','done','x');journal.close()
        zto=Mock();counts={changed:12,same:20,never:5}
        zto.call.side_effect=lambda path,body,**k:{'data':{'billCount':counts.get(dt.date.fromisoformat(body['startTime'][:10]),1),'totalFee':1}}
        processed=[];out=io.StringIO()
        def fake(day,record,*a,**k):
            processed.append(day);record.update(status='done',rows=1,new=0,replaced=0,duplicate=1,feeGap='0',addedColumns=[],missingColumns=[])
        with patch.object(sync,'HTTP',side_effect=[zto,self._cost()]),patch.object(sync,'process_day',side_effect=fake):
            with redirect_stdout(out):self.assertEqual(sync.run(self._args(audit_days=5,**kw)),0)
        return processed,out.getvalue(),changed,end

    def test_audit_adds_only_changed_done_days_after_regular_days(self):
        processed,out,changed,end=self._audit_run()
        self.assertEqual(processed,[end,changed])   # 常规日期优先
        self.assertIn('巡检重同步',out)

    def test_failed_audit_day_does_not_skip_other_audit_days(self):
        today=dt.datetime.now(sync.SHANGHAI).date();end=today-dt.timedelta(days=1)
        d1,d2=end-dt.timedelta(days=4),end-dt.timedelta(days=3)
        journal=sync.Journal(self.root/'sync');journal.start('old')
        for d in (d1,d2):journal.save('old',d,{'status':'done','rows':10,'billTotalFee':'1'})
        journal.finish('old','done','x');journal.close()
        zto=Mock();zto.call.side_effect=lambda path,body,**k:{'data':{'billCount':12,'totalFee':1}}
        processed=[];out=io.StringIO()
        def fake(day,record,*a,**k):
            processed.append(day)
            if day==d1:raise sync.SyncError('上游 HTTP 500，结果可能已提交')
            record.update(status='done',rows=12,new=0,replaced=0,duplicate=12,feeGap='0',addedColumns=[],missingColumns=[])
        with patch.object(sync,'HTTP',side_effect=[zto,self._cost()]),patch.object(sync,'process_day',side_effect=fake):
            with redirect_stdout(out),redirect_stderr(io.StringIO()):sync.run(self._args(audit_days=6,recheck_days=1))
        self.assertEqual(processed,[end,d1,d2])
        self.assertNotIn('上一日未完成',out.getvalue())

    def test_audit_days_deferred_when_time_budget_used(self):
        processed,out,changed,end=self._audit_run(audit_budget=0)
        self.assertEqual(processed,[end])
        self.assertIn('超出本轮时间预算',out);self.assertNotIn('巡检重同步',out)


    def test_audit_fee_drift_threshold_priority_and_limit(self):
        start=dt.date(2026,11,20);days=[start-dt.timedelta(days=i) for i in range(1,6)]
        journal=sync.Journal(self.root/'sync');journal.start('old')
        for d in days:journal.save('old',d,{'status':'done','rows':100,'billTotalFee':'1000.000'})
        journal.finish('old','done','x')
        fee={days[0]:'1049.990',days[1]:'1050.000',days[2]:'900.000',days[3]:'1200.000',days[4]:'1000.000'}
        cnt={days[4]:101}
        zto=Mock();zto.call.side_effect=lambda path,body,**k:(lambda d:{'data':{'billCount':cnt.get(d,100),'totalFee':fee[d]}})(dt.date.fromisoformat(body['startTime'][:10]))
        try:
            got=sync.audit_days(journal,zto,start,5,limit=10)
            self.assertEqual([d for d,_ in got],sorted([days[1],days[2],days[3],days[4]]))   # 49.99 元不触发
            self.assertIn('金额+50.00元',dict(got)[days[1]]);self.assertIn('票数+1',dict(got)[days[4]])
            top=sync.audit_days(journal,zto,start,5,limit=2)
            self.assertEqual([d for d,_ in top],sorted([days[4],days[3]]))   # 票数优先，其次变化最大
        finally:journal.close()


if __name__=='__main__':unittest.main()
