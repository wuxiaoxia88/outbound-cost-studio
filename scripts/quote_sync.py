#!/usr/bin/env python3
"""系统客户报价同步：经 ZTO-CLI site-customer-quote 只读读取网点全部报价（含历史版本），解析为
分区 × 重量段 × 计费公式，写 quotes/catalog.json，供报价反推、核对、测算使用。

原始返回按「清单 id + 版本」缓存在 quotes/raw/，版本不变不重复拉取。凭据只在 232 本机读取。
"""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.daily_sync import HTTP, SyncError, atomic_json, now, process_lock

ADAPTER = '/api/data/site-customer-quote/'
STATUSES = (3, 4, 5, 6)                 # 生效中、未生效、即将过期、已过期（1 是 6 的子集）
PAGE = 100
DEFAULT_SINCE = '2026-06-01'            # 只取此后仍有效的报价（盈亏明细从 2026-09 起）
SUFFIX = re.compile(r'(维吾尔自治区|壮族自治区|回族自治区|特别行政区|自治区|省|市)$')


def province(name):
    """系统报价的省名（江苏省、广西壮族自治区）→ 总部明细的省名（江苏、广西）。"""
    return SUFFIX.sub('', str(name or '').strip())


class Platform:
    def __init__(self, http, sleep=time.sleep):
        self.http, self.sleep = http, sleep

    def call(self, endpoint, body):
        for attempt in range(3):
            try:
                result = self.http.call(ADAPTER+endpoint, body, timeout=120)
                break
            except SyncError:
                if attempt == 2: raise
                self.sleep(5*(attempt+1))         # 只读请求，重试安全
        if not isinstance(result, dict) or str(result.get('code')) not in ('200', '0'):
            raise SyncError('报价接口返回失败（详细原因请在 ZTO-CLI 日志核对）')
        return result.get('data')

    def inventories(self):
        out = {}
        for st in STATUSES:
            page = 1
            while True:
                d = self.call('query-inventory-page', {'pageSize': PAGE, 'currentPage': page, 'quoteStatuses': [st]}) or {}
                rows = d.get('list') or []
                for x in rows: out[x['id']] = x
                if len(rows) < PAGE: break
                page += 1
        return list(out.values())


# ---------- 公式解析 ----------
NUMBER_CODES = {'RMB_EACH_BILL', 'CUSTOMIZE', 'FIRST_WEIGHT_PRICE', 'CONTINUE_WEIGHT_PRICE', 'NUMBER', 'RMB_EACH_KG', 'FIRST_WEIGHT'}
OPS = {'ADD': '+', 'SUBTRACT': '-', 'MINUS': '-', 'MULTIPLY': '*', 'DIVIDE': '/', 'LEFT_BRACKET': '(', 'RIGHT_BRACKET': ')',
       'LEFT_PARENTHESIS': '(', 'RIGHT_PARENTHESIS': ')'}


def formula(fee):
    """「应收总金额」公式 → {'base','perKg','origin','carry'}：price = base + perKg × max(0, 进位(重量) − origin)。
    无法识别的写法返回 {'text': 原文}，核对时按「公式无法解析」处理。"""
    f = (fee or {}).get('feeFormula') or {}
    attrs, text = f.get('attributes') or [], (f.get('formatStr') or '').replace('<br>', '；')
    toks, carry = [], None
    for a in attrs:
        code = a.get('code')
        if code == 'WEIGHT':
            toks.append('w'); carry = a.get('carryVal') if a.get('carryVal') not in (None, '') else carry
        elif code in OPS: toks.append(OPS[code])
        elif code in NUMBER_CODES and a.get('value') not in (None, ''): toks.append(str(float(a['value'])))
        elif code == 'KG' and a.get('value') not in (None, ''): toks.append(str(float(a['value'])))
        else: return {'text': text}
    expr = ' '.join(toks)
    try:
        val = lambda w: eval(expr, {'__builtins__': {}}, {'w': w})     # 只含数字、w 与四则运算，上面已逐个校验
        b0, b1, b2 = val(0.0), val(1.0), val(2.0)
    except Exception:
        return {'text': text}
    per = b1-b0
    if abs((b2-b1)-per) > 1e-9: return {'text': text}            # 非线性
    origin = 0.0
    m = re.search(r'\(\s*w\s*-\s*([\d.]+)\s*\)', expr)
    if m: origin = float(m.group(1)); base = b0 + per*origin
    else: base = b0
    return {'base': round(base, 4), 'perKg': round(per, 4), 'origin': origin,
            'carry': float(carry) if carry not in (None, '') else None, 'text': text}


def parse_detail(detail):
    """报价详情 → 分区列表。只取「应收总金额」；带条件分支、多费用行的标记为复杂，供页面提示。"""
    zones = []
    for a in (detail or {}).get('areaDetails') or []:
        provs = sorted({province(g.get('fullName')) for g in a.get('areaGroupInfos') or [] if g.get('fullName')})
        ranges, complex_ = [], False
        for wi in a.get('quoteWeightInfo') or []:
            branches = wi.get('quoteConditionAndFeeInfos') or []
            if len(branches) != 1 or branches[0].get('quoteConditions'): complex_ = True
            for br in branches[:1]:
                infos = br.get('weightFeeInfos') or []
                if len(infos) != 1: complex_ = True
                fees = {fd.get('feeName'): fd for info in infos[:1] for fd in info.get('feeDetails') or []}
                total = formula(fees.get('应收总金额'))
                extra = ((fees.get('附加费') or {}).get('feeFormula') or {}).get('formatStr')
                ranges.append({'lo': float(wi.get('weightStart') or 0), 'hi': float(wi.get('weightEnd') or 999), **total,
                               **({'surcharge': extra} if extra else {}),
                               'start': infos[0].get('startTime') if infos else None, 'end': infos[0].get('endTime') if infos else None})
        zones.append({'name': a.get('areaName') or '', 'provinces': provs, 'ranges': sorted(ranges, key=lambda r: r['lo']), 'complex': complex_})
    return zones


def price(zone_ranges, w):
    """按分区的重量段计算应收；左开右闭（0 段含 0）。"""
    import math
    for r in zone_ranges:
        if (w > r['lo'] or (r['lo'] == 0 and w >= 0)) and w <= r['hi']:
            if 'base' not in r: return None
            c = r.get('carry'); x = math.ceil(w/c - 1e-9)*c if c else w
            return round(r['base'] + r['perKg']*max(0.0, x-r['origin']), 2)
    return None


# ---------- 同步 ----------
def sync(platform, home, since=DEFAULT_SINCE, log=print):
    raw = home/'raw'; raw.mkdir(parents=True, exist_ok=True)
    inv = [x for x in platform.inventories() if (x.get('endTime') or '9999') >= since]
    fetched = 0
    for x in sorted(inv, key=lambda x: x['id']):
        f = raw/f"{x['id']}.json"
        try: cached = json.loads(f.read_text())
        except (OSError, ValueError): cached = None
        if cached and cached['inventory'].get('version') == x.get('version') and cached['inventory'].get('quoteStatus') == x.get('quoteStatus'):
            continue
        groups = platform.call('query-group-object', {'inventoryId': x['id']}) or []
        details = {str(g['quoteGroupId']): platform.call('query-quote-detail', {'quoteInventoryId': x['id'], 'quoteObjectGroupId': g['quoteGroupId']})
                   for g in groups if g.get('quoteGroupId')}
        atomic_json(f, {'inventory': x, 'groups': groups, 'details': details, 'fetched': now()}); fetched += 1
    catalog = build_catalog(home, since)
    atomic_json(home/'catalog.json', catalog)
    log(f"系统报价同步：清单 {len(inv)} 条（{since} 后仍有效），本次拉取 {fetched} 条；报价组 {len(catalog['quotes'])} 个，"
        f"结算对象 {len({o for q in catalog['quotes'] for o in q['objects']})} 个，公式无法解析的重量段 {catalog['unparsed']} 个")
    return catalog


def build_catalog(home, since=DEFAULT_SINCE):
    quotes, unparsed = [], 0
    for f in sorted((home/'raw').glob('*.json')):
        d = json.loads(f.read_text()); x = d['inventory']
        if (x.get('endTime') or '9999') < since: continue
        for g in d.get('groups') or []:
            det = (d.get('details') or {}).get(str(g.get('quoteGroupId')))
            if not det: continue
            zones = parse_detail(det)
            unparsed += sum(1 for z in zones for r in z['ranges'] if 'base' not in r)
            objs = sorted({o.get('settlementName') or o.get('name') for o in g.get('objectSearchResults') or [] if o.get('settlementName') or o.get('name')})
            quotes.append({'inventoryId': x['id'], 'groupId': g['quoteGroupId'], 'name': x.get('name') or g.get('groupName') or '',
                           'group': g.get('groupName') or '', 'version': x.get('version'), 'status': x.get('quoteStatusName'),
                           'type': x.get('settlementObjectTypeName'), 'begin': det.get('startTime') or x.get('beginTime'),
                           'end': det.get('endTime') or x.get('endTime'), 'modified': x.get('modifiedTime'),
                           'objects': objs, 'zones': zones})
    quotes.sort(key=lambda q: (q['objects'][:1], q['begin'] or ''))
    return {'generated': now(), 'since': since, 'quotes': quotes, 'unparsed': unparsed}


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--home', default=os.environ.get('QUOTE_DATA', str(Path.home()/'cost-studio-data'/'quotes')))
    p.add_argument('--zto-url', default='http://127.0.0.1:9800')
    p.add_argument('--key-file', default=str(Path.home()/'Library/Application Support/zto-cli/server.json'))
    sub = p.add_subparsers(dest='command', required=True)
    go = sub.add_parser('run'); go.add_argument('--since', default=DEFAULT_SINCE)
    sub.add_parser('rebuild', help='只用本地缓存重建 catalog.json')
    args = p.parse_args(argv); home = Path(args.home).expanduser()
    try:
        if args.command == 'rebuild':
            atomic_json(home/'catalog.json', build_catalog(home)); return 0
        key = json.loads(Path(args.key_file).expanduser().read_text())['apiKey']
        with process_lock(home):
            sync(Platform(HTTP(args.zto_url, {'X-API-Key': key})), home, args.since)
        return 0
    except SyncError as ex:
        print(f'系统报价同步失败：{ex}', file=sys.stderr); return 1


if __name__ == '__main__': sys.exit(main())
