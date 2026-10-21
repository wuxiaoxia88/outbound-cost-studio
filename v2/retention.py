"""只清理自动同步的退役版本，保留原件、手动历史及其撤销依赖。"""
import datetime as dt
import json
from .store import now

RETENTION_DAYS = 30
PRUNED_REASON = '旧版本已清理，不可撤销'


def migrate(c):
    c.execute("ALTER TABLE import_groups ADD COLUMN IF NOT EXISTS source VARCHAR DEFAULT 'manual'")
    c.execute('ALTER TABLE import_groups ADD COLUMN IF NOT EXISTS pruned_at VARCHAR')
    c.execute('CREATE TABLE IF NOT EXISTS retirements(row_id BIGINT PRIMARY KEY, group_id VARCHAR, retired_at TIMESTAMP)')
    if c.execute("SELECT 1 FROM meta WHERE key='retention_schema'").fetchone():return
    # 旧版同步没有 source。仅接受旧同步代码固定命名 + 全部文件符合归档命名的非 legacy 组。
    c.execute('''UPDATE import_groups g SET source='automatic'
        WHERE NOT legacy AND regexp_full_match(name,'自动同步 [0-9]{4}-[0-9]{2}-[0-9]{2}…[0-9]{4}-[0-9]{2}-[0-9]{2}')
        AND EXISTS (SELECT 1 FROM import_files f WHERE f.group_id=g.id)
        AND NOT EXISTS (SELECT 1 FROM import_files f WHERE f.group_id=g.id
            AND NOT regexp_full_match(f.name,'[0-9]{4}-[0-9]{2}-[0-9]{2}__[A-Za-z0-9_-]+\\.xlsx'))''')
    # 由“替换前非退役状态”日志及替换批次实际提交时间还原，不能用运单日期算保留期。
    c.execute('''INSERT OR IGNORE INTO retirements
        SELECT b.row_id,e.group_id,TRY_CAST(n.created AS TIMESTAMP)
        FROM import_before b JOIN import_events e ON e.id=b.event_id
        JOIN import_groups g ON g.id=e.group_id JOIN batches n ON n.id=e.new_batch
        JOIN ship s ON s.id=b.row_id
        WHERE g.source='automatic' AND s.state=-1 AND s.issue='已被最新导入替换'
          AND TRY_CAST(json_extract_string(b.before_row,'$.state') AS INTEGER) IN (0,1,2)
          AND TRY_CAST(n.created AS TIMESTAMP) IS NOT NULL
        QUALIFY row_number() OVER (PARTITION BY b.row_id ORDER BY e.id DESC)=1''')
    c.execute("INSERT INTO meta VALUES ('retention_schema','1')")


def retire(c, gid, ids_sql, args=None):
    c.execute('INSERT OR REPLACE INTO retirements SELECT id,?,?::TIMESTAMP FROM ship WHERE id IN ('+ids_sql+')',
              [gid,now()]+(args or []))


def eligible_sql():
    return '''SELECT r.row_id FROM retirements r JOIN ship s ON s.id=r.row_id
        JOIN import_groups retiring ON retiring.id=r.group_id
        WHERE s.state=-1 AND r.retired_at < ? AND retiring.source='automatic'
        AND retiring.status IN ('done','partial')
        AND EXISTS (SELECT 1 FROM import_events e JOIN import_groups g ON g.id=e.group_id
                    WHERE e.new_batch=s.batch AND g.source='automatic' AND g.status IN ('done','partial'))
        AND NOT EXISTS (SELECT 1 FROM import_files f JOIN import_groups g ON g.id=f.group_id
                        JOIN import_members m ON m.batch_id=f.batch_id
                        WHERE m.row_id=s.id AND g.source<>'automatic')
        AND NOT EXISTS (SELECT 1 FROM import_before b JOIN import_events e ON e.id=b.event_id
                        JOIN import_groups g ON g.id=e.group_id WHERE b.row_id=s.id AND g.source<>'automatic')
        AND NOT EXISTS (SELECT 1 FROM import_before b JOIN import_events e ON e.id=b.event_id
                        JOIN import_groups g ON g.id=e.group_id WHERE b.row_id=s.id AND g.status='open')'''


def cutoff(at=None):
    return (at or dt.datetime.now())-dt.timedelta(days=RETENTION_DAYS)


def status(wh, c=None, at=None):
    c=c or wh.cursor()
    count=c.execute('SELECT count(*) FROM ('+eligible_sql()+')',[cutoff(at)]).fetchone()[0]
    last=c.execute("SELECT value FROM meta WHERE key='last_cleanup'").fetchone()
    return {'databaseBytes':wh.path.stat().st_size,'reclaimableRows':count,
            'lastCleanup':json.loads(last[0]) if last else None,'retentionDays':RETENTION_DAYS}


def prune(c, at):
    c.execute('CREATE TEMP TABLE cleanup_ids AS '+eligible_sql(),[cutoff(at)])
    n=c.execute('SELECT count(*) FROM cleanup_ids').fetchone()[0]
    if n:
        # 涉及已删除 before-image / 成员的自动组均不可撤销，不能让半份日志恢复数据。
        c.execute('''UPDATE import_groups SET pruned_at=? WHERE source='automatic' AND id IN (
            SELECT e.group_id FROM import_events e JOIN import_before b ON b.event_id=e.id WHERE b.row_id IN (SELECT row_id FROM cleanup_ids)
            UNION SELECT f.group_id FROM import_files f JOIN import_members m ON m.batch_id=f.batch_id WHERE m.row_id IN (SELECT row_id FROM cleanup_ids)
            UNION SELECT r.group_id FROM retirements r WHERE row_id IN (SELECT row_id FROM cleanup_ids))''',[at.isoformat(timespec='seconds')])
        for table,column in [('import_before','row_id'),('import_members','row_id'),('raw','id'),('ship','id'),('retirements','row_id')]:
            c.execute('DELETE FROM '+table+' WHERE '+column+' IN (SELECT row_id FROM cleanup_ids)')
    c.execute('DROP TABLE cleanup_ids')
    return n
