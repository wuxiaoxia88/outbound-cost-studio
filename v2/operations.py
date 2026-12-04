"""服务进程内的健康检查和一致性备份；同步日志与业务库分开。"""
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import tempfile
from pathlib import Path
from .version import VERSION


def health(wh):
    if wh.maintenance_state is not None:return dict(wh.maintenance_state)
    # 防止检查状态与获取读锁之间恰好开始维护，导致看门狗请求阻塞。
    with wh.gate.shared(wait=False) as available:
        if not available:
            return {**(wh.maintenance_state or wh.last_health or {'ok':True,'version':VERSION}),
                    'maintenance':{'running':True}}
        result=_health(wh)
        wh.last_health=result
        return result


def _health(wh):
    try:
        sync = json.loads((wh.home.parent / 'sync_latest.json').read_text())
        sync = {k: sync[k] for k in ('runId', 'started', 'finished', 'status', 'summary') if k in sync}
    except (OSError, ValueError, TypeError):
        sync = None
    with wh.snapshot() as (c, version):
        from .retention import status
        storage=status(wh,c)
        total, active, pending = c.execute('SELECT count(*),count(*) FILTER (WHERE state=1),count(*) FILTER (WHERE state=0) FROM ship').fetchone()
    return {'ok': True, 'version': VERSION, 'dataVersion': version, 'lastSync': sync,
            'records': {'total': total, 'active': active, 'pending': pending}, 'storage':storage}


EXTRA_FILES = (('profit/params.json', 'profit-params.json'), ('quotes/drafts.json', 'quote-drafts.json'))


def backup(wh, today=None):
    """同一天原子替换；成功后保留最新 3 个日期的数据库备份。"""
    date = (today or dt.date.today()).strftime('%Y%m%d')
    folder = wh.home.parent / 'backups'
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / (date + '.duckdb')
    with wh.activity(), wh.wlock:
        c = wh.cursor()
        try:
            # 写锁覆盖 CHECKPOINT 与完整复制，所有仓库写入均使用同一锁。
            c.execute('CHECKPOINT')
            version = wh.version(c)
            digest = hashlib.sha256()
            fd, name = tempfile.mkstemp(prefix='.backup-', dir=folder)
            try:
                with os.fdopen(fd, 'wb') as out, wh.path.open('rb') as src:
                    for part in iter(lambda: src.read(8 << 20), b''):
                        out.write(part); digest.update(part)
                    out.flush(); os.fsync(out.fileno())
                os.replace(name, target)
            finally:
                Path(name).unlink(missing_ok=True)
            for src, name in EXTRA_FILES:                           # 不在主库的设置文件随备份另存
                f = wh.home.parent/src
                if f.exists(): shutil.copy2(f, folder/(date+'.'+name))
            existing = sorted(p for p in folder.iterdir() if re.fullmatch(r'\d{8}\.duckdb', p.name))
            for p in existing[:-3]:
                p.unlink()
                for _, name in EXTRA_FILES: p.with_name(p.stem+'.'+name).unlink(missing_ok=True)
            return {'ok': True, 'file': target.name, 'bytes': target.stat().st_size,
                    'sha256': digest.hexdigest(), 'dataVersion': version, 'retained': [p.name for p in existing[-3:]]}
        finally:
            c.close()


def digest_file(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as f:
        for block in iter(lambda:f.read(8<<20),b''):h.update(block)
    return h.hexdigest()


def signature(c):
    """逐表行数、全字段行哈希、结构和序列下一值；所有比对在同一 DuckDB 版本内。"""
    from .store import q
    tables=[x[0] for x in c.execute("SELECT table_name FROM information_schema.tables WHERE table_schema='main' AND table_type='BASE TABLE' ORDER BY table_name").fetchall()]
    result={'tables':{},'schema':{},'sequences':{}}
    for table in tables:
        result['tables'][table]=c.execute('SELECT count(*),bit_xor(hash(t)),sum(hash(t)::HUGEINT) FROM '+q(table)+' t').fetchone()
        result['schema'][table]=c.execute('DESCRIBE '+q(table)).fetchall()
    # last_value 在刚重开连接时会显示持久化的下一值，不能简单 +1。
    # 官方 SQL 的 START 始终表示真正的下一值，且包含上下界、步长和循环设置。
    for name,sql in c.execute("SELECT sequence_name,sql FROM duckdb_sequences() WHERE schema_name='main' ORDER BY sequence_name").fetchall():
        result['sequences'][name]=sql
    return result


def protected_signature(c):
    """清理前后必须不变的生效数据、所有配置、报价、手动日志与原始行。"""
    queries={
      'active':'SELECT * FROM ship WHERE state=1',
      'pending':'SELECT * FROM ship WHERE state=0',
      'config':"SELECT * FROM meta WHERE key NOT IN ('last_cleanup')",
      'quotes':'SELECT * FROM quotes', 'snapshots':'SELECT * FROM snapshots',
      'manual_groups':"SELECT * FROM import_groups WHERE source<>'automatic'",
      'manual_before':"SELECT b.* FROM import_before b JOIN import_events e ON e.id=b.event_id JOIN import_groups g ON g.id=e.group_id WHERE g.source<>'automatic'",
      'manual_raw':"SELECT r.* FROM raw r WHERE id IN (SELECT m.row_id FROM import_members m JOIN import_files f ON f.batch_id=m.batch_id JOIN import_groups g ON g.id=f.group_id WHERE g.source<>'automatic')",
      'audit':'SELECT * FROM audit',
    }
    return {k:c.execute('SELECT count(*),bit_xor(hash(t)),sum(hash(t)::HUGEINT) FROM ('+sql+') t').fetchone() for k,sql in queries.items()}


def copy_database(source, target):
    """DuckDB 官方 COPY FROM DATABASE 重建文件，保留表结构、约束和序列。"""
    import duckdb
    def lit(p):return "'"+str(p).replace("'","''")+"'"
    with duckdb.connect() as c:
        c.execute('ATTACH '+lit(source)+' AS src (READ_ONLY)')
        c.execute('ATTACH '+lit(target)+' AS dst')
        c.execute('COPY FROM DATABASE src TO dst')
        c.execute('CHECKPOINT dst')
    with Path(target).open('rb') as f:os.fsync(f.fileno())


def verify_compacted(expected, target):
    import duckdb
    with duckdb.connect(str(target),read_only=True) as c:
        actual=signature(c)
    if actual!=expected:raise ValueError('整理后逐表数据、结构或序列不一致')
    return actual


def _maintenance_log(wh, record):
    folder=wh.home.parent/'logs';folder.mkdir(exist_ok=True)
    with (folder/'maintenance.jsonl').open('a') as f:
        f.write(json.dumps(record,ensure_ascii=False,default=str)+'\n');f.flush();os.fsync(f.fileno())


def maintain(wh, at=None):
    """原库不执行 DELETE。备份→副本清理→重建→验证→原子替换；失败保持原库。"""
    import duckdb
    import shutil
    from . import retention
    at=at or dt.datetime.now()
    baseline=health(wh);result={'ok':False,'started':at.isoformat(timespec='seconds')}
    with wh.gate.exclusive(),wh.wlock:
        wh.maintenance_state={**baseline,'maintenance':{'running':True,'started':result['started']}}
        try:
            b=backup(wh);result.update(b,ok=False)
            source=wh.home.parent/'backups'/b['file']
            if digest_file(source)!=b['sha256']:raise ValueError('维护前备份校验失败')
            before_bytes=wh.path.stat().st_size
            # 每次先备份；足够空间才开始。失败不清理任何原库记录。
            if shutil.disk_usage(wh.home).free < max(before_bytes*3,64<<20):raise ValueError('磁盘空间不足，原库保留')
            protected=protected_signature(wh.con)
            with tempfile.TemporaryDirectory(prefix='.maintenance-',dir=wh.home) as temp:
                temp=Path(temp);working=temp/'working.duckdb';rebuilt=temp/'rebuilt.duckdb'
                shutil.copy2(source,working)
                with duckdb.connect(str(working)) as c:
                    c.execute('BEGIN')
                    cleaned=retention.prune(c,at)
                    if protected_signature(c)!=protected:raise ValueError('清理影响了生效记录、配置、报价或手动历史')
                    last={'at':result['started'],'rows':cleaned,'bytesBefore':before_bytes}
                    c.execute("INSERT OR REPLACE INTO meta VALUES ('last_cleanup',?)",[json.dumps(last)])
                    c.execute('COMMIT');c.execute('CHECKPOINT')
                    expected=signature(c)
                copy_database(working,rebuilt)
                verified=verify_compacted(expected,rebuilt)
                with duckdb.connect(str(rebuilt),read_only=True) as c:
                    if protected_signature(c)!=protected:raise ValueError('整理后的保护数据不一致')
                # 所有读请求、后台预热、导入任务已排空。关闭残留游标，再原子替换。
                for cursor in list(wh._cursors):cursor.close()
                wh._cursors.clear();wh.con.close()
                replaced=False
                try:
                    os.replace(rebuilt,wh.path);replaced=True
                    wh.con=duckdb.connect(str(wh.path))
                except Exception:
                    if replaced:
                        restore=temp/'restore.duckdb';shutil.copy2(source,restore);os.replace(restore,wh.path)
                    wh.con=duckdb.connect(str(wh.path))
                    raise
                wh.maintenance_generation+=1
                result.update(ok=True,cleanedRows=cleaned,bytesBefore=before_bytes,bytesAfter=wh.path.stat().st_size,
                              tableCounts={k:v[0] for k,v in verified['tables'].items()},verified=True)
                result['summary']=f"旧版本清理 {cleaned:,} 行；库文件 {before_bytes:,} → {result['bytesAfter']:,} 字节；一致性核对通过"
        except Exception as ex:
            result.update(ok=False,error=str(ex),summary='备份后整理失败，原库保留：'+str(ex))
        finally:
            result['finished']=dt.datetime.now().isoformat(timespec='seconds')
            wh.maintenance_state=None
            _maintenance_log(wh,result)
    return result
