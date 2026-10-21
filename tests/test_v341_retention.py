"""成本判重、自动历史保留、文件替换故障与并发；只使用隔离合成账单。"""
import datetime as dt
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import duckdb

from server import workbook
from v2.store import Warehouse
from v2 import cost_fields, imports, operations, quotation, responses, retention
from test_v2_engine import H, row

AT = dt.datetime(2026, 10, 21, 3)


class Fixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.wh = Warehouse(self.root / 'v2')
        self.i = 0

    def tearDown(self):
        if hasattr(self.wh, '_responses'): self.wh._responses.close()
        self.wh.con.close()
        self.tmp.cleanup()

    def load(self, rows, source='automatic', header=H, name=None):
        self.i += 1
        file = self.root / f'{self.i}.xlsx'
        file.write_bytes(workbook(header, rows))
        gid = imports.create(self.wh, {'source': source, 'conflictRule': 'replace',
                                     'name': name or '自动同步 2026-09-01…2026-09-01'})['id']
        job = self.wh.import_file(file, name=f'2026-09-01__task{self.i}.xlsx', group_id=gid)
        self.assertEqual(job['state'], 'done', job)
        imports.finish(self.wh, {'id': gid})
        return job

    def age(self, when=AT-dt.timedelta(days=31)):
        self.wh.con.execute('UPDATE retirements SET retired_at=?', [when])

    def candidates(self):
        return retention.status(self.wh, at=AT)['reclaimableRows']

    def undo(self, group):
        return imports.undo(self.wh, {'id': group, 'expectedVersion': self.wh.version()})

    def original_files(self):
        return {p.name: operations.digest_file(p) for p in (self.wh.home/'originals').iterdir()}


class CostDedup(Fixture):
    def test_ignored_fields_archive_but_do_not_add_versions(self):
        header = H + ['揽件业务员', '建包号', '扫描设备编码', '未来新增列']
        a = row('example-a', 2) + ['甲', '袋1', '设备1', '旧']
        self.load([a], source='manual', header=header)
        version = self.wh.version()
        before = self.wh.con.execute('SELECT * FROM ship').fetchall()
        a[-5:] = ['2026-10-02 12:00:00', '乙', '袋2', '设备2', '新']
        job = self.load([a], source='automatic', header=header)
        self.assertEqual(job['stats']['duplicate'], 1)
        self.assertEqual(job['stats']['new'], 0)
        self.assertEqual(self.wh.version(), version)
        self.assertEqual(before, self.wh.con.execute('SELECT * FROM ship').fetchall())
        self.assertEqual(len(self.original_files()), 2)
        self.assertEqual(imports.read(self.wh, job['groupId'])['start'], '2026-09-01')

    def test_every_whitelist_field_changes_fingerprint_and_identity_is_distinct(self):
        # 检验完整清单，包含费用子项及未来导出中的缺列；非清单字段不混入。
        c = self.wh.con
        cols = ['运单号'] + list(cost_fields.COST_FIELDS)
        expr = cost_fields.fingerprint(cols)
        def fp(values):
            return c.execute('SELECT '+expr+' FROM (SELECT '+','.join('? AS "'+k+'"' for k in cols)+')', values).fetchone()[0]
        base = ['W1'] + ['']*len(cost_fields.COST_FIELDS)
        old = fp(base)
        for i, col in enumerate(cols):
            with self.subTest(field=col):
                values = list(base); values[i] = 'changed'
                self.assertNotEqual(fp(values), old)
        self.assertEqual(c.execute('SELECT '+cost_fields.fingerprint(['运单号'])+' FROM (SELECT \'W1\' AS "运单号")').fetchone()[0], old)
        x = list(base); y = list(base)
        x[1:3] = ['a|b', 'c']; y[1:3] = ['a', 'b|c']
        self.assertNotEqual(fp(x), fp(y))

    def test_weight_fee_destination_customer_changes_replace(self):
        a = row('example-a', 2)
        self.load([a])
        for col, value in [('结算重量(kg)', 1.7), ('总费用(元)', 3.5), ('省', '江苏省'), ('所属客户', '示例客户乙')]:
            with self.subTest(field=col):
                a[H.index(col)] = value
                v = self.wh.version()
                s = self.load([a])['stats']
                self.assertEqual((s['new'], s['replaced'], s['duplicate']), (1, 1, 0))
                self.assertEqual(self.wh.version(), v+1)
        self.assertEqual(self.wh.con.execute('SELECT count(*) FROM ship WHERE state=1').fetchone()[0], 1)

    def test_missing_empty_and_unknown_columns(self):
        a = row('example-a', 2)
        self.load([a])
        v = self.wh.version()
        s = self.load([a+['', 'unknown']], header=H+['退件费', '新增无关列'])['stats']
        self.assertEqual(s['duplicate'], 1); self.assertEqual(self.wh.version(), v)
        s = self.load([a+[.25, 'another']], header=H+['退件费', '新增无关列'])['stats']
        self.assertEqual(s['replaced'], 1)
        s = self.load([a])['stats']  # 这列由非空变成缺失，也属于成本变化。
        self.assertEqual(s['replaced'], 1)
        s = self.load([row('example-b', 2)])['stats']
        self.assertEqual(s['new'], 1); self.assertEqual(s['duplicate'], 0)

    def test_legacy_hash_is_compared_on_demand_never_rewritten(self):
        self.load([row('example-a', 2)])
        self.wh.con.execute("UPDATE ship SET hash='old-full-row-hash'")
        before = self.wh.con.execute('SELECT * FROM ship').fetchall(); v = self.wh.version()
        s = self.load([row('example-a', 2, sign='2026-10-12')])
        self.assertEqual(s['stats']['duplicate'], 1)
        self.assertEqual(self.wh.version(), v)
        self.assertEqual(before, self.wh.con.execute('SELECT * FROM ship').fetchall())
        self.assertEqual(imports.read(self.wh, s['groupId'])['start'], '2026-09-01')
        s = self.load([row('example-a', 4)])
        self.assertEqual(s['stats']['replaced'], 1)
        self.assertEqual(self.wh.con.execute('SELECT hash FROM ship ORDER BY id LIMIT 1').fetchone()[0], 'old-full-row-hash')
        # 本次导入成员不应带上同运单的其他价格版本。
        self.assertEqual(self.wh.con.execute('SELECT count(*) FROM import_members WHERE batch_id IN (SELECT batch_id FROM import_files WHERE group_id=?)', [s['groupId']]).fetchone()[0], 1)


class Retention(Fixture):
    def test_thirty_day_boundary_and_live_records(self):
        self.load([row('example-a', 2)]); self.load([row('example-a', 3)])
        for age, count in [(29, 0), (30, 0), (30+1/86400, 1)]:
            self.age(AT-dt.timedelta(days=age)); self.assertEqual(self.candidates(), count)
        rid = self.wh.con.execute('SELECT row_id FROM retirements').fetchone()[0]
        for state in (0, 1, 2):
            self.wh.con.execute('UPDATE ship SET state=? WHERE id=?', [state, rid])
            self.assertEqual(self.candidates(), 0)

    def test_manual_creation_replacement_members_and_before_images_are_permanent(self):
        self.load([row('manual-origin', 2)], source='manual')
        self.load([row('manual-origin', 3)])
        self.load([row('manual-replacer', 2)])
        self.load([row('manual-replacer', 3)], source='manual')
        self.load([row('manual-duplicate', 2)])
        self.load([row('manual-duplicate', 2)], source='manual')
        self.load([row('manual-duplicate', 3)])
        self.load([row('manual-before', 2)])
        self.load([row('manual-before', 3)])
        self.load([row('manual-before', 4)], source='manual')
        self.age(); self.assertEqual(self.candidates(), 0)
        before = operations.protected_signature(self.wh.con)
        r = operations.maintain(self.wh, AT)
        self.assertTrue(r['ok'], r); self.assertEqual(r['cleanedRows'], 0)
        self.assertEqual(before, operations.protected_signature(self.wh.con))

    def test_compaction_preserves_config_quote_manual_undo_and_originals(self):
        self.load([row('auto', 2)]); auto = self.load([row('auto', 3)])
        manual = self.load([row('manual'+str(i), 4) for i in range(30)], source='manual')
        q = quotation.save(self.wh, {'expectedVersion': self.wh.version(), 'request': {'target': '示例报价'}})
        self.wh.save_config({**self.wh.config(), 'simulation': {'operation': {'on': True, 'v': .35}}})
        self.age(); v = self.wh.version(); before = operations.protected_signature(self.wh.con)
        originals = self.original_files()
        r = operations.maintain(self.wh, AT)
        self.assertTrue(r['ok'], r); self.assertEqual(r['cleanedRows'], 1)
        self.assertEqual(self.wh.version(), v)
        self.assertEqual(operations.protected_signature(self.wh.con), before)
        self.assertEqual(quotation.read(self.wh, q['id'])['result'], q['result'])
        self.assertEqual(self.original_files(), originals)
        self.assertEqual(operations.health(self.wh)['storage']['lastCleanup']['rows'], 1)
        group = imports.read(self.wh, auto['groupId'])
        self.assertEqual(group['undoDisabledReason'], retention.PRUNED_REASON)
        with self.assertRaisesRegex(ValueError, retention.PRUNED_REASON): self.undo(auto['groupId'])
        self.undo(manual['groupId'])
        self.assertEqual(self.wh.con.execute('SELECT waybill FROM ship WHERE state=1').fetchall(), [('auto',)])
        self.assertEqual(self.load([row('after-compact', 2)])['stats']['new'], 1)
        backup = self.root/'backups'/r['file']
        self.assertEqual(operations.digest_file(backup), r['sha256'])
        with duckdb.connect(str(backup), read_only=True) as c:
            self.assertEqual(c.execute('SELECT count(*) FROM ship').fetchone()[0], 32)
        self.assertIn('一致性核对通过', (self.root/'logs/maintenance.jsonl').read_text())

    def test_undo_preserves_prior_retirement_time(self):
        self.load([row('auto', 2)]); self.load([row('auto', 3)])
        self.age(); old = self.wh.con.execute('SELECT * FROM retirements').fetchall()
        last = self.load([row('auto', 4)])
        self.undo(last['groupId'])
        self.assertEqual(old, self.wh.con.execute('SELECT * FROM retirements').fetchall())
        self.assertEqual(self.candidates(), 1)

    def test_legacy_automatic_source_requires_both_fixed_name_and_files(self):
        first = self.load([row('legacy-auto', 2)])
        second = self.load([row('legacy-auto', 3)])
        self.load([row('manual-named-auto', 2)], name='自动同步 2026-09-01…2026-09-01')
        # 不符合固定文件名的一组，一律保守归手动。
        self.wh.con.execute("UPDATE import_files SET name='用户账单.xlsx' WHERE group_id NOT IN (?,?)", [first['groupId'], second['groupId']])
        self.wh.con.execute("UPDATE import_groups SET source='manual'")
        self.wh.con.execute("UPDATE batches SET created='2026-09-01 03:00:00'")
        self.wh.con.execute('DELETE FROM retirements')
        self.wh.con.execute("DELETE FROM meta WHERE key='retention_schema'")
        before = self.wh.con.execute('SELECT * FROM ship ORDER BY id').fetchall(); v = self.wh.version()
        retention.migrate(self.wh.con)
        self.assertEqual(self.wh.con.execute("SELECT count(*) FROM import_groups WHERE source='automatic'").fetchone()[0], 2)
        self.assertEqual(self.candidates(), 1)
        self.assertEqual(self.wh.version(), v)
        self.assertEqual(before, self.wh.con.execute('SELECT * FROM ship ORDER BY id').fetchall())
        r = self.wh.con.execute('SELECT * FROM retirements').fetchall()
        retention.migrate(self.wh.con)
        self.assertEqual(r, self.wh.con.execute('SELECT * FROM retirements').fetchall())

    def test_copy_verification_or_replace_failure_retains_original_and_backup(self):
        self.load([row('auto', 2)]); self.load([row('auto', 3)]); self.age()
        before = operations.signature(self.wh.con)
        def broken_replace(source, target):
            if Path(target) == self.wh.path: raise OSError('synthetic rename failure')
            return real_replace(source, target)
        real_replace = operations.os.replace
        faults = [patch.object(operations, 'copy_database', side_effect=ValueError('synthetic copy failure')),
                  patch.object(operations, 'verify_compacted', side_effect=ValueError('synthetic bad verification')),
                  patch.object(operations.os, 'replace', side_effect=broken_replace)]
        for fault in faults:
            with fault: r = operations.maintain(self.wh, AT)
            self.assertFalse(r['ok']); self.assertIn('原库保留', r['summary'])
            self.assertEqual(operations.signature(self.wh.con), before)
            self.assertTrue((self.root/'backups'/r['file']).exists())
            self.assertIsNone(self.wh.maintenance_state)
        self.assertEqual(len((self.root/'logs/maintenance.jsonl').read_text().splitlines()), 3)

    def test_maintenance_drains_reads_and_blocks_import_while_health_stays_live(self):
        self.load([row('a', 2)])
        reading = threading.Event(); release = threading.Event(); copying = threading.Event(); copied = threading.Event()
        results = []; errors = []
        def reader():
            with self.wh.snapshot() as (c, _):
                reading.set(); release.wait(5)
                self.assertEqual(c.execute('SELECT count(*) FROM ship').fetchone()[0], 1)
        real_copy = operations.copy_database
        def slow_copy(a, b):
            copying.set(); copied.wait(5); real_copy(a, b)
        def importer():
            try:
                with self.wh.activity(): results.append(self.load([row('b', 3)]))
            except Exception as ex: errors.append(str(ex))
        t = threading.Thread(target=reader); t.start(); self.assertTrue(reading.wait(3))
        with patch.object(operations, 'copy_database', side_effect=slow_copy):
            m = threading.Thread(target=lambda: results.append(operations.maintain(self.wh, AT)))
            m.start(); time.sleep(.05); self.assertFalse(copying.is_set())
            self.assertTrue(operations.health(self.wh)['maintenance']['running'])
            release.set(); t.join(5); self.assertTrue(copying.wait(5))
            i = threading.Thread(target=importer); i.start(); time.sleep(.05); self.assertTrue(i.is_alive())
            started = time.monotonic(); h = operations.health(self.wh)
            self.assertTrue(h['maintenance']['running']); self.assertLess(time.monotonic()-started, 1)
            copied.set(); m.join(10); i.join(10)
        self.assertFalse(m.is_alive()); self.assertFalse(i.is_alive()); self.assertEqual(errors, [])
        self.assertTrue(next(r for r in results if 'ok' in r)['ok'])
        self.assertEqual(self.wh.con.execute('SELECT count(*) FROM ship WHERE state=1').fetchone()[0], 2)

    def test_reopen_failure_restores_precleanup_backup(self):
        self.load([row('auto', 2)]); self.load([row('auto', 3)]); self.age()
        before=operations.signature(self.wh.con)
        connect=duckdb.connect; failed=[]
        def once(path=':memory:',*args,**kw):
            if str(path)==str(self.wh.path) and not failed:
                failed.append(True);raise OSError('synthetic reopen failure')
            return connect(path,*args,**kw)
        with patch.object(duckdb,'connect',side_effect=once):
            r=operations.maintain(self.wh,AT)
        self.assertFalse(r['ok']);self.assertEqual(len(failed),1)
        self.assertEqual(operations.signature(self.wh.con),before)
        self.assertEqual(self.candidates(),1)

    def test_response_cache_refreshes_cleanup_without_data_version_bump(self):
        svc = responses.service(self.wh)
        before = json.loads(svc.get('meta').raw)
        v = self.wh.version()
        self.assertTrue(operations.maintain(self.wh, AT)['ok'])
        after = json.loads(svc.get('meta').raw)
        self.assertEqual(self.wh.version(), v)
        self.assertNotEqual(before['responseRevision'], after['responseRevision'])
        self.assertIsNotNone(after['storage']['lastCleanup'])


if __name__ == '__main__': unittest.main()
