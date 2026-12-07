"""HTTP dispatch for /api/v2/*. Shared v3 runtime, retaining the /api/v2 URL namespace."""
import json
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from . import analytics, analysis, creport, imports, responses, profit, policy, profile, recon, quotes as cquotes
from .store import Warehouse

_warehouse = None


def warehouse(base):
    global _warehouse
    if _warehouse is None:
        _warehouse = Warehouse(Path(base) / 'v2')
    return _warehouse


def handle(h, method, data_dir):
    path=urlparse(h.path).path
    if not path.startswith('/api/v2/'):return False
    wh=warehouse(data_dir)
    # 维护请求自行取得排他锁，其余请求共享锁可并行。
    if path=='/api/v2/backup':return _handle(h,method,data_dir)
    if path=='/api/v2/creport/pdf':return _handle(h,method,data_dir)     # 生成时 Chrome 会回调本服务，不能占着读锁等
    with wh.activity():return _handle(h,method,data_dir)


def _handle(h, method, data_dir):
    """Returns True when the request was a v2 request (handled, including errors)."""
    u = urlparse(h.path)
    if not u.path.startswith('/api/v2/'):
        return False
    route = u.path[len('/api/v2/'):]
    try:
        h.safe()
        allowed = {'GET': {'meta','analysis/default','revision','jobs','raw','batches','profit/status','profit/params','policy/status','profit/recon','cquote/status','cquote/drafts'}, 'POST': {'profit/customers','profit/matrix','profit/profile','profit/recon/waybills','profit/refresh','profit/params','profit/export','cquote/check','cquote/customer','cquote/costs','cquote/drafts','creport/report','creport/type','creport/pdf','creport/reprice','creport/typereport','creport/batch','creport/job','creport/jobfile','creport/jobtotal','backup','import','batches/start','batches/finish','batches/reconcile','batches/undo','matrix','rows','analysis','analysis/decompose','analysis/cell','analysis/breakdown','analysis/export','analysis/details','config','pending','pending/resolve','export'}}
        if route not in allowed.get(method,set()):
            return h.reply({'error': '未找到'},404) or True
        wh = warehouse(data_dir)
        if method == 'GET':
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            if route == 'meta':
                return h.reply(responses.service(wh).get('meta',q)) or True
            if route == 'analysis/default':
                svc=responses.service(wh)
                return h.reply(svc.get('analysis',svc.default_request())) or True
            if route == 'revision':
                return h.reply({'revision':responses.service(wh).current(),'dataVersion':wh.version()}) or True
            if route == 'jobs':
                return h.reply(wh.jobs.get(q.get('id'), {'state': 'error', 'message': '任务不存在'})) or True
            if route == 'raw':
                return h.reply(wh.raw(q['id'])) or True
            if route == 'profit/status':
                return h.reply(profit.status(wh)) or True
            if route == 'profit/params':
                return h.reply(profit.params(wh)) or True
            if route == 'policy/status':
                return h.reply(policy.status(wh)) or True
            if route == 'profit/recon':
                return h.reply(recon.status(wh)) or True
            if route == 'cquote/drafts':
                return h.reply(cquotes.drafts(wh)) or True
            if route == 'cquote/status':
                cat = cquotes.catalog(wh)
                return h.reply({'generated': cat.get('generated'), 'quotes': len(cat.get('quotes') or []),
                                'objects': len({o for q in cat.get('quotes') or [] for o in q['objects']})}) or True
            if route == 'batches':
                return h.reply(imports.listing(wh)) or True
            return h.reply({'error': '未找到'}, 404) or True
        size = int(h.headers.get('Content-Length', '0'))
        if route == 'import':
            if size > 2 * 1024 ** 3:
                raise ValueError('单文件上限 2GB')
            folder = wh.home / 'uploads'
            folder.mkdir(exist_ok=True)
            name = unquote(h.headers.get('X-Filename', '账单.xlsx'))
            target = folder / (__import__('uuid').uuid4().hex + (Path(name).suffix or '.xlsx'))
            with target.open('wb') as f:
                remain = size
                while remain:
                    b = h.rfile.read(min(remain, 1 << 20))
                    if not b:
                        raise ValueError('上传中断')
                    f.write(b)
                    remain -= len(b)
            return h.reply(wh.start_import(target, name, cleanup=True, group_id=h.headers.get('X-Import-Group'))) or True
        if size > 10 * 1024 * 1024:
            raise ValueError('请求过大')
        req = json.loads(h.rfile.read(size) or b'{}')
        if route=='backup':
            from .operations import backup, maintain
            return h.reply(maintain(wh) if req.get('maintain') else backup(wh)) or True
        if route=='profit/customers':return h.reply(profit.customers(wh,req)) or True
        if route=='profit/matrix':return h.reply(profit.matrix(wh,req)) or True
        if route=='profit/profile':return h.reply(profile.profile(wh,req)) or True
        if route=='profit/recon/waybills':return h.reply(recon.waybills(wh,req)) or True
        if route=='profit/params':return h.reply(profit.save_params(wh,req)) or True
        if route=='cquote/check':return h.reply(cquotes.check(wh,req)) or True
        if route=='cquote/customer':return h.reply(cquotes.customer(wh,req)) or True
        if route=='cquote/costs':return h.reply(cquotes.costs(wh,req)) or True
        if route=='cquote/drafts':return h.reply(cquotes.save_draft(wh,req)) or True
        if route=='creport/report':return h.reply(creport.report(wh,req)) or True
        if route=='creport/type':return h.reply(creport.save_type(wh,req)) or True
        if route=='creport/reprice':return h.reply(creport.reprice_data(wh,req)) or True
        if route=='creport/typereport':return h.reply(creport.type_report(wh,req)) or True
        if route=='creport/batch':return h.reply(creport.batch_start(req,h.server.server_port)) or True
        if route=='creport/job':return h.reply(creport.batch_status(req)) or True
        if route=='creport/jobtotal':creport.batch_progress(req.get('job'),total=req.get('total'));return h.reply({'ok':True}) or True
        if route=='creport/jobfile':return h.reply(creport.batch_file(req),typ='application/pdf',filename='type-report.pdf') or True
        if route=='creport/pdf':return h.reply(creport.pdf(req,h.server.server_port),typ='application/pdf',filename='customer-report.pdf') or True
        if route=='profit/export':
            from server import multi_workbook
            return h.reply(multi_workbook(profit.export_book(req)),typ='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',filename='profit.xlsx') or True
        if route=='profit/refresh':return h.reply(profit.start_refresh(wh)) or True
        if route=='batches/start':return h.reply(imports.create(wh,req)) or True
        if route=='batches/finish':return h.reply(imports.finish(wh,req)) or True
        if route=='batches/reconcile':return h.reply(imports.reconcile(wh,req)) or True
        if route=='batches/undo':return h.reply(imports.undo(wh,req)) or True
        if route=='analysis':return h.reply(responses.service(wh).get('analysis',req)) or True
        if route=='analysis/details':return h.reply(responses.details(wh,req)) or True
        if route=='analysis/breakdown':
            from .weight_focus import breakdown
            return h.reply(breakdown(wh,req)) or True
        simple = {'matrix': analytics.matrix, 'rows': analytics.rows,
                  'analysis': analysis.analysis, 'analysis/decompose': analysis.decompose, 'analysis/cell': analysis.cell}
        if route in simple:
            return h.reply(simple[route](wh, req)) or True
        if route=='analysis/export':
            from .reports import sheets
            from server import multi_workbook
            return h.reply(multi_workbook(sheets(wh,req)),typ='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',filename='internal-analysis.xlsx') or True
        if route == 'config':
            return h.reply(wh.save_config(req)) or True
        if route == 'pending':
            return h.reply(wh.pending(req)) or True
        if route == 'pending/resolve':
            return h.reply(wh.resolve(req)) or True
        if route == 'export':
            from server import multi_workbook
            body = multi_workbook(analytics.export_sheets(wh, req))
            name = 'quote.xlsx' if req.get('kind') == 'quote' else 'cost-matrix.xlsx'
            return h.reply(body, typ='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename=name) or True
        return h.reply({'error': '未找到'}, 404) or True
    except analytics.VersionConflict as ex:
        h.reply({'error': str(ex)}, 409)
    except (KeyError, TypeError) as ex:
        h.reply({'error': '请求参数不完整：%s' % ex}, 400)
    except Exception as ex:
        h.reply({'error': str(ex)}, 400)
    return True
