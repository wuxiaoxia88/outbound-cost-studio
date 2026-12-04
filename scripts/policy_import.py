#!/usr/bin/env python3
"""网点政策手册导入：读取《进出港政策手册》（门户导出整理版）的「出港条款」「月度基数」两张表，
写 profit/policy/rules.json，供政策进度、边际返利和变化提醒使用。

只保留原文字段（编码、对象、有效期、条件、公式、基数），解释规则在 v2/policy.py。
用法：policy_import.py 手册.xlsx [--home ~/cost-studio-data/profit]
"""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from v2.store import calamine_rows

CLAUSE_COLS = {'政策编码': 'code', '政策名称': 'name', '对象类型': 'objType', '报价对象': 'object', '生效日': 'start', '截止日': 'end',
               '计量重量段': 'weight', '计量条件': 'measure', '计费条件': 'charge', '计费公式': 'formula', '政策归属': 'kind',
               '政策模式': 'mode', '结算方式': 'settle', '日结比例': 'dailyRatio', '电子面单账号': 'account'}
BASE_COLS = {'政策场景': 'scene', '政策编码': 'code', '政策名称': 'name', '基数名称': 'base', '基数类型': 'unit', '报价对象': 'object',
             '生效日': 'start', '截止日': 'end', '年份': 'year'}
MONTHS = [f'{m}月' for m in range(1, 13)]


class ImportError_(ValueError): pass


def _date(v):
    s = str(v or '').strip()[:10]
    try: return dt.date.fromisoformat(s).isoformat()
    except ValueError: return None


def _num(v):
    s = str(v or '').strip().replace(',', '')
    if not s: return None
    try:
        x = float(s)
        return int(x) if x.is_integer() else x
    except ValueError: return None


def _sheets(path):
    out = {}
    for sheet, _, row in calamine_rows(path):
        out.setdefault(sheet, []).append([str(v).strip() if v is not None else '' for v in row])
    return out


def _table(rows, first):
    """找到首列为 first 的表头行，返回 (表头, 数据行)。"""
    for i, r in enumerate(rows):
        if r and r[0] == first: return r, rows[i+1:]
    raise ImportError_(f'找不到以「{first}」开头的表头')


def parse(path):
    sheets = _sheets(path)
    if '出港条款' not in sheets or '月度基数' not in sheets: raise ImportError_('手册缺少「出港条款」或「月度基数」工作表')
    head, body = _table(sheets['出港条款'], '政策编码')
    idx = {k: head.index(c) for c, k in CLAUSE_COLS.items() if c in head}
    missing = set(CLAUSE_COLS.values()) - set(idx)
    if missing - {'account', 'dailyRatio', 'settle'}: raise ImportError_('出港条款缺少字段：' + '、'.join(sorted(missing)))
    clauses = []
    for r in body:
        if not r or not re.fullmatch(r'\d{6,}', r[0] or ''): continue
        x = {k: (r[i] if i < len(r) else '') for k, i in idx.items()}
        x['start'], x['end'] = _date(x['start']), _date(x['end'])
        if not x['start'] or not x['end']: continue
        clauses.append(x)
    head, body = _table(sheets['月度基数'], '政策场景')
    idx = {k: head.index(c) for c, k in BASE_COLS.items() if c in head}
    midx = {m: head.index(m) for m in MONTHS if m in head}
    if len(idx) < len(BASE_COLS) or len(midx) < 12: raise ImportError_('月度基数缺少字段')
    bases = []
    for r in body:
        if not r or r[0] not in ('出港', '进港'): continue
        x = {k: (r[i] if i < len(r) else '') for k, i in idx.items()}
        year = _num(x.pop('year'))
        x['start'], x['end'] = _date(x['start']), _date(x['end'])
        if not year or not x['start']: continue
        x['months'] = {f'{int(year):04d}-{m:02d}': _num(r[midx[f"{m}月"]]) for m in range(1, 13) if midx[f'{m}月'] < len(r) and _num(r[midx[f"{m}月"]]) is not None}
        bases.append(x)
    if not clauses: raise ImportError_('出港条款没有可用的条款行')
    return {'source': Path(path).name, 'sha256': hashlib.sha256(Path(path).read_bytes()).hexdigest(),
            'imported': dt.datetime.now().isoformat(timespec='seconds'), 'clauses': clauses, 'bases': bases}


def save(rules, home):
    target = Path(home)/'policy'/'rules.json'; target.parent.mkdir(parents=True, exist_ok=True)
    prev = None
    try: prev = json.loads(target.read_text())
    except (OSError, ValueError): pass
    if prev and prev.get('sha256') != rules['sha256']:                       # 保留上一版，便于比对政策变化
        (target.parent/f"rules-{prev.get('imported', 'old').replace(':', '')[:15]}.json").write_text(json.dumps(prev, ensure_ascii=False))
    tmp = target.with_name('rules.json.tmp'); tmp.write_text(json.dumps(rules, ensure_ascii=False, indent=1)); os.replace(tmp, target)
    return target


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('xlsx'); p.add_argument('--home', default=str(Path.home()/'cost-studio-data'/'profit'))
    a = p.parse_args(argv)
    try:
        rules = parse(a.xlsx); target = save(rules, Path(a.home).expanduser())
    except ImportError_ as ex:
        print(f'政策手册导入失败：{ex}', file=sys.stderr); return 1
    codes = {c['code'] for c in rules['clauses']}
    print(f"政策手册已导入：条款 {len(rules['clauses'])} 行、{len(codes)} 个政策编码，月度基数 {len(rules['bases'])} 行 → {target}")
    return 0


if __name__ == '__main__': sys.exit(main())
