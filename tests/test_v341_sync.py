"""默认4天、周日7天、显式覆盖和备份维护失败摘要，均不访问网络。"""
from contextlib import redirect_stdout
import datetime as dt
import io
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from scripts import daily_sync as sync


class SyncWindow(unittest.TestCase):
    def args(self, **kw):
        return SimpleNamespace(start=None, end=None, recheck_days=None, **kw)

    def test_weekday_sunday_override_and_explicit_range(self):
        for today, span in [(dt.date(2026,10,21),4), (dt.date(2026,10,25),7), (dt.date(2026,1,1),4)]:
            start,end = sync.sync_range(self.args(),today)
            self.assertEqual(end, today-dt.timedelta(days=1))
            self.assertEqual((end-start).days+1, span)
        a=self.args();a.recheck_days=2
        self.assertEqual(sync.sync_range(a,dt.date(2026,10,25)),(dt.date(2026,10,23),dt.date(2026,10,24)))
        a.start='2026-09-01';a.end='2026-09-30'
        self.assertEqual(sync.sync_range(a,dt.date(2026,10,21)),(dt.date(2026,9,1),dt.date(2026,9,30)))
        for days in (0,-1):
            a.recheck_days=days
            with self.assertRaises(sync.SyncError):sync.sync_range(a,dt.date(2026,10,21))
        a.recheck_days=None;a.end='2026-10-21'
        with self.assertRaises(sync.SyncError):sync.sync_range(a,dt.date(2026,10,21))

    def test_sunday_uses_shanghai_even_before_utc_midnight(self):
        # UTC周六16:30，在上海已是周日，不使用服务器UTC日期。
        shanghai=dt.datetime(2026,10,24,16,30,tzinfo=dt.timezone.utc).astimezone(sync.SHANGHAI)
        with patch.object(sync.dt,'datetime') as clock:
            clock.now.return_value=shanghai
            start,end=sync.sync_range(self.args())
            clock.now.assert_called_once_with(sync.SHANGHAI)
        self.assertEqual((start,end),(dt.date(2026,10,18),dt.date(2026,10,24)))

    def test_existing_backup_command_requests_maintenance_and_reports_failure(self):
        for ok in (True,False):
            client=Mock();client.headers={}
            result={'ok':ok,'summary':'已核对' if ok else '备份后整理失败，原库保留：合成错误',
                    'file':'20261021.duckdb','dataVersion':9,'sha256':'synthetic'}
            client.call.side_effect=[{'token':'synthetic-token'},result]
            out=io.StringIO()
            with patch.object(sync,'HTTP',return_value=client),patch('sys.argv',['daily_sync.py','backup']),redirect_stdout(out):
                self.assertEqual(sync.main(),0 if ok else 1)
            client.call.assert_called_with('/api/v2/backup',{'maintain':True},timeout=3600)
            self.assertIn(result['summary'],out.getvalue())


if __name__=='__main__':unittest.main()
