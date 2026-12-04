#!/usr/bin/env python3
"""政策日报与变化提醒：读取成本服务的政策状态，经 Bark 推送到手机。

推送地址只放在 232 本机的 ~/cost-studio-data/notify.json：{"bark": "https://api.day.app/<key>", "enabled": true}
不写进代码仓库、不打印到日志。每天最多推送一次日报（定时出港同步结束后），`test` / `--force` 除外。
"""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from v2 import policy

HOME = Path(os.environ.get('COST_DATA', str(Path.home()/'cost-studio-data')))


def config(home=HOME):
    try: c = json.loads((home/'notify.json').read_text())
    except (OSError, ValueError): return None
    url = str(c.get('bark') or '')
    u = urllib.parse.urlsplit(url)
    if not c.get('enabled', True) or u.scheme != 'https' or not u.hostname: return None
    return {'bark': url.rstrip('/')}


def push(cfg, title, body, group='成本政策', opener=None):
    """Bark：POST JSON 到推送地址。失败抛 OSError，不回显地址。"""
    req = urllib.request.Request(cfg['bark'], data=json.dumps({'title': title, 'body': body, 'group': group}).encode(),
                                 headers={'Content-Type': 'application/json; charset=utf-8'})
    try:
        with (opener or urllib.request.urlopen)(req, timeout=15) as r: res = json.load(r)
    except Exception as ex: raise OSError(f'Bark 推送失败（{type(ex).__name__}）') from None
    if int(res.get('code', 0)) != 200: raise OSError(f"Bark 推送失败（返回 {res.get('code')}）")
    return True


def _state(home):
    try: return json.loads((home/'notify_state.json').read_text())
    except (OSError, ValueError): return {}


def daily(cost, home=HOME, force=False, today=None, opener=None, log=print):
    """cost：已带令牌的成本服务客户端（daily_sync.HTTP）。返回是否推送。"""
    cfg = config(home)
    if not cfg: log('政策日报：未配置 Bark，跳过'); return False
    today = str(today or dt.date.today()); st = _state(home)
    if st.get('lastDaily') == today and not force: log('政策日报：今天已推送'); return False
    status = cost.call('/api/v2/policy/status')
    if not status.get('progress'): log('政策日报：尚未导入政策手册，跳过'); return False
    title, body = policy.message(status)
    push(cfg, title, body, opener=opener)
    tmp = home/'notify_state.json.tmp'; tmp.write_text(json.dumps({**st, 'lastDaily': today, 'title': title})); os.replace(tmp, home/'notify_state.json')
    log(f'政策日报已推送：{title}'); return True


def main(argv=None):
    from scripts.daily_sync import HTTP, SyncError
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--cost-url', default='http://127.0.0.1:8888')
    sub = p.add_subparsers(dest='command', required=True)
    d = sub.add_parser('daily'); d.add_argument('--force', action='store_true')
    sub.add_parser('test', help='推送一条测试消息')
    a = p.parse_args(argv)
    try:
        if a.command == 'test':
            cfg = config()
            if not cfg: print('未配置 Bark（~/cost-studio-data/notify.json）', file=sys.stderr); return 1
            push(cfg, '成本分析 · 测试推送', '这是一条测试消息：以后每天出港同步后推送政策日报和变化提醒。'); print('测试消息已推送'); return 0
        cost = HTTP(a.cost_url); cost.headers['X-App-Token'] = cost.call('/api/bootstrap')['token']
        daily(cost, force=a.force); return 0
    except (OSError, SyncError) as ex:
        print(f'政策日报失败：{ex}', file=sys.stderr); return 1


if __name__ == '__main__': sys.exit(main())
