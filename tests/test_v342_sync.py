"""导出行数延迟的虚拟时钟测试；不连接平台或真实成本库。"""
import datetime as dt
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from scripts import daily_sync as sync


class PendingExport(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.base = dt.datetime(2026, 10, 21, 14, 0, tzinfo=sync.SHANGHAI)
        self.day = dt.date(2026, 10, 18)
        self.elapsed = 0
        self.record = {}
        self.saved = []
        self.create_calls = 0
        self.queries = []
        self.client = Mock()
        self.client.call.side_effect = self.api
        self.tasks = lambda: []
        self.download = Mock()
        self.clock = patch.object(sync, 'now', side_effect=self.now)
        self.clock.start()
        self.addCleanup(self.clock.stop)
        self.download_patch = patch.object(sync, 'download_task_file', self.download)
        self.download_patch.start()
        self.addCleanup(self.download_patch.stop)

    def now(self):
        return (self.base + dt.timedelta(seconds=self.elapsed)).isoformat()

    def sleep(self, seconds):
        self.elapsed += seconds

    def task(self, **fields):
        return {'id': 'candidate-one', 'taskName': sync.EXPORT_PREFIX + 'synthetic.xlsx',
                'createTime': self.base.isoformat(), 'total': None, 'status': 2, **fields}

    def api(self, path, body, **kwargs):
        if path.endswith('/outbound-bill/query'):
            return {'data': {'billCount': 90721, 'totalFee': '123456.789'}}
        if path.endswith('/create-export-task'):
            self.create_calls += 1
            return {'data': {'results': {'createJob': None}}}
        self.assertTrue(path.endswith('/fetchTaskApi'))
        self.queries.append(body['fetchTaskDTO'])
        return {'data': {'total': len(rows := self.tasks()), 'data': rows}}

    def save(self, record):
        self.saved.append(dict(record))

    def export(self):
        return sync.export_file(self.client, self.day, self.record, self.save,
                                'synthetic-run', self.sleep, self.root)

    def assert_unclaimed(self):
        self.assertNotIn('taskId', self.record)
        self.assertNotIn('source', self.record)
        self.download.assert_not_called()
        self.assertEqual(self.create_calls, 1)

    def test_total_arrives_at_six_seven_or_eight_minutes(self):
        for seconds in (360, 420, 480):
            with self.subTest(seconds=seconds):
                self.elapsed = 0
                self.record = {}
                self.saved = []
                self.create_calls = 0
                self.download.reset_mock()
                self.tasks = lambda: [self.task(total=90721, status=3) if self.elapsed >= seconds else self.task()]
                source, task_id = self.export()
                self.assertEqual(self.elapsed, seconds)
                self.assertEqual(task_id, 'candidate-one')
                self.assertEqual(self.create_calls, 1)
                self.assertTrue(all('taskId' not in r for r in self.saved if r.get('taskTotal') is None))
                self.download.assert_called_once_with(self.client, task_id, source)
                self.assertTrue(all(q == self.queries[0] for q in self.queries))

    def test_absent_candidates_stop_at_five_minutes(self):
        with self.assertRaisesRegex(sync.UncertainExport, '未找到候选任务'):
            self.export()
        self.assertEqual(self.elapsed, 300)
        self.assertEqual(len(self.queries), 61)
        self.assert_unclaimed()

    def test_pending_until_fifteen_minutes_never_claims(self):
        self.tasks = lambda: [self.task(processedCount=90721)]
        with self.assertRaisesRegex(sync.UncertainExport, '仍在导出.*15分钟'):
            self.export()
        self.assertEqual(self.elapsed, 900)
        self.assertEqual(len(self.queries), 181)
        self.assert_unclaimed()

    def test_other_count_or_invalid_count_is_not_pending(self):
        for total in (90720, 90722, 0, True, -1, 'NaN', 'bad'):
            with self.subTest(total=total):
                self.elapsed = 0
                self.record = {}
                self.create_calls = 0
                self.tasks = lambda: [self.task(total=total)]
                with self.assertRaisesRegex(sync.UncertainExport, '未找到候选任务'):
                    self.export()
                self.assertEqual(self.elapsed, 300)
                self.assert_unclaimed()

    def test_multiple_pending_tasks_resolve_to_one_exact_count(self):
        self.tasks = lambda: [
            self.task(id='other', total=90722 if self.elapsed >= 360 else None, status=3),
            self.task(total=90721 if self.elapsed >= 420 else None, status=3),
        ]
        source, task_id = self.export()
        self.assertEqual(self.elapsed, 420)
        self.assertEqual(task_id, 'candidate-one')
        self.download.assert_called_once_with(self.client, task_id, source)
        self.assertEqual(self.create_calls, 1)

    def test_multiple_pending_become_ambiguous_exact_matches(self):
        self.tasks = lambda: [self.task(id=name, total=90721 if self.elapsed >= 420 else None, status=3)
                              for name in ('candidate-one', 'candidate-two')]
        with self.assertRaisesRegex(sync.UncertainExport, '多条任务满足'):
            self.export()
        self.assertEqual(self.elapsed, 420)
        self.assert_unclaimed()

    def test_wrong_prefix_or_creation_time_cannot_extend_wait(self):
        self.tasks = lambda: [
            self.task(id='prefix', taskName='other_' + sync.EXPORT_PREFIX),
            self.task(id='early', createTime=(self.base - dt.timedelta(seconds=6)).isoformat()),
            self.task(id='late', createTime=(self.base + dt.timedelta(seconds=121)).isoformat()),
            self.task(id='invalid', createTime='invalid'),
        ]
        with self.assertRaisesRegex(sync.UncertainExport, '未找到候选任务'):
            self.export()
        self.assertEqual(self.elapsed, 300)
        self.assert_unclaimed()

    def test_blank_or_missing_total_is_pending_and_zero_is_not(self):
        self.tasks = lambda: [self.task(total=' '), {k: v for k, v in self.task(id='missing').items() if k != 'total'},
                              self.task(id='zero', total=0)]
        with self.assertRaisesRegex(sync.UncertainExport, '仍在导出'):
            self.export()
        self.assertEqual(self.elapsed, 900)
        self.assert_unclaimed()

    def test_failed_candidate_does_not_wait_or_download(self):
        for status in (4, 'FAIL'):
            for total in (None, 90721):
                with self.subTest(status=status, total=total):
                    self.elapsed = 0
                    self.record = {}
                    self.create_calls = 0
                    self.tasks = lambda: [self.task(total=total, status=status)]
                    with self.assertRaisesRegex(sync.UncertainExport, '任务失败'):
                        self.export()
                    self.assertEqual(self.elapsed, 0)
                    self.download.assert_not_called()
                    self.assertEqual(self.create_calls, 1)

    def test_resume_keeps_original_time_budget_and_creation_window(self):
        self.elapsed = 480
        self.record = {'associationVersion': sync.ASSOCIATION_VERSION, 'expectedBillCount': 90721,
                       'createStarted': self.base.isoformat(), 'exportRunId': 'original-run'}
        self.tasks = lambda: [self.task()]
        with self.assertRaisesRegex(sync.UncertainExport, '仍在导出'):
            self.export()
        self.assertEqual(self.elapsed, 900)
        self.assertEqual(self.create_calls, 0)
        self.assertEqual(len(self.queries), 85)
        self.assertNotIn('taskId', self.record)
        self.download.assert_not_called()

    def test_pending_disappears_by_deadline_reports_no_candidate(self):
        self.tasks = lambda: [self.task()] if self.elapsed < 900 else []
        with self.assertRaisesRegex(sync.UncertainExport, '未找到候选任务'):
            self.export()
        self.assertEqual(self.elapsed, 900)
        self.assert_unclaimed()

    def test_pending_scan_reads_all_pages_without_pinning_candidate(self):
        record = {'createStarted': self.base.isoformat(), 'expectedBillCount': 90721}
        client = Mock()
        client.call.side_effect = [
            {'data': {'total': 2, 'data': [self.task(id='other', total=100)]}},
            {'data': {'total': 2, 'data': [self.task()]}},
        ]
        task, pending = sync.matching_export(client, record)
        self.assertIsNone(task)
        self.assertEqual([t['id'] for t in pending], ['candidate-one'])
        self.assertNotIn('taskId', record)
        self.assertEqual(client.call.call_count, 2)


if __name__ == '__main__':
    unittest.main()
