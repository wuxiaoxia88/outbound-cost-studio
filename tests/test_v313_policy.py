"""政策手册解释、月度进度、边际政策、Bark 日报；只用合成规则和合成件量。"""
import contextlib
import datetime as dt
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

import duckdb

from v2 import policy
from scripts import notify


def clause(code, name, formula, measure='', weight='0-999Kg', obj='网点', account='', start='2026-11-01', end='2026-12-31'):
    return {'code': code, 'name': name, 'objType': obj, 'object': 'x', 'start': start, 'end': end, 'weight': weight,
            'measure': measure, 'charge': '', 'formula': formula, 'kind': '面单返利', 'mode': '', 'account': account}


RULES = {'source': 'test.xlsx', 'imported': '2026-12-04T10:00:00', 'clauses': [
    clause('88', '普惠', '奖励:计费寄件量×0.275 ×0 元/票+计费寄件量×0.725 ×1.45 元/票', '计量分层：0 < 日日计量寄件量 <= 100'),
    clause('88', '普惠', '奖励:计费寄件量×0.24 ×0 元/票+计费寄件量×0.76 ×1.45 元/票', '计量分层：100 < 日日计量寄件量 <= ∞'),
    clause('63', '燃油附加费', '罚款:计费寄件量*0.03 元/票'),
    clause('80', '通票0.1', '罚款:计费寄件量*0.1 元/票'),
    clause('91', '自有散件补贴', '奖励:计费寄件量*0.65 元/票'),
    clause('22', '1-1.5kg补贴', '奖励:计费寄件量*0.4 元/票', '基数段：计量寄件量 <= 基数', '1-1.5Kg'),
    clause('22', '1-1.5kg补贴', '奖励:计费寄件量*0.4 元/票', '基数段：基数 < 计量寄件量', '1-1.5Kg'),
    clause('24', '1-3KG寄件', '罚款:(1-3KG 寄件基数-计费寄件量)*0.25 元/票', '基数段：计量寄件量 <= 1-3KG 寄件基数', '1-3Kg'),
    clause('24', '1-3KG寄件', '奖励:(计费寄件量-1-3KG 寄件基数)*0.35 元/票', '基数段：1-3KG 寄件基数 < 计量寄件量', '1-3Kg'),
    clause('53', '闲置费', '罚款:(指标-计量寄件量)*0.5 元/票', '基数段：计量寄件量 <= 指标'),
    clause('20', '一客一价', '奖励:计费寄件量*0.2 元/票', obj='客户', account='A1'),
    clause('11', '二级中转', '奖励:二级中转费×90 %'),
    clause('99', '旧政策', '奖励:计费寄件量*9 元/票', start='2026-01-01', end='2026-10-31')],
  'bases': [{'scene': '出港', 'code': '24', 'name': '', 'base': '1-3KG 寄件基数', 'unit': '寄件量', 'object': 'x', 'start': '2026-11-01', 'end': '2026-12-31', 'months': {'2026-11': 300, '2026-12': 310}},
            {'scene': '出港', 'code': '53', 'name': '', 'base': '指标', 'unit': '寄件量', 'object': 'x', 'start': '2026-11-01', 'end': '2026-12-31', 'months': {'2026-11': 3600, '2026-12': 6200}}]}


class FakeWarehouse:
    def __init__(self, root, ship):
        self.home = root/'v2'; (root/'profit'/'policy').mkdir(parents=True)
        (root/'profit'/'policy'/'rules.json').write_text(json.dumps(RULES, ensure_ascii=False))
        self.con = duckdb.connect()
        self.con.execute('CREATE TABLE ship(day DATE, weight DECIMAL(18,4), state INTEGER)')
        self.con.executemany('INSERT INTO ship VALUES (?,?,?)', ship)

    @contextlib.contextmanager
    def snapshot(self): yield self.con.cursor(), 0

    @contextlib.contextmanager
    def activity(self): yield

    def cursor(self): return self.con.cursor()


class Policy(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); root = Path(self.tmp.name)
        ship = []
        for d in (1, 2):                                           # 12 月前两天：每天 120 票，其中 1~3kg 20 票（1~1.5kg 12 票）
            day = dt.date(2026, 12, d)
            ship += [(day, 0.5, 1)]*100 + [(day, 1.2, 1)]*12 + [(day, 2.5, 1)]*8 + [(day, 0.5, -1)]*5
        self.wh = FakeWarehouse(root, ship)

    def tearDown(self): self.tmp.cleanup()

    def test_interpret_only_active_and_known_forms(self):
        r = policy.interpret(RULES, '2026-12-02')
        self.assertEqual([(t['lo'], t['hi'], t['rate']) for t in r['puhui']], [(0, 100, 1.05125), (100, None, 1.102)])
        self.assertEqual(sorted((f['name'], f['amount'], f['scatter']) for f in r['flat']),
                         sorted([('1-1.5kg补贴', 0.4, False), ('自有散件补贴', 0.65, True), ('燃油附加费', -0.03, False), ('通票0.1', -0.1, False)]))
        self.assertEqual(r['account'], {'A1': {'amount': 0.2, 'name': '一客一价', 'object': 'x'}})
        self.assertEqual([(b['baseName'], b['reward'], b['penalty'], b['seg']) for b in r['base']], [('1-3KG 寄件基数', 0.35, 0.25, (1.0, 3.0))])
        self.assertEqual([(i['baseName'], i['penalty']) for i in r['idle']], [('指标', 0.5)])
        self.assertEqual([o['name'] for o in r['other']], ['二级中转'])          # 旧政策已过期，不计入
        self.assertEqual(policy.base_value(RULES, '24', '1-3KG 寄件基数', '2026-12'), 310)
        self.assertIsNone(policy.base_value(RULES, '24', '1-3KG 寄件基数', '2027-01'))

    def test_progress_marginal_and_message(self):
        p = policy.progress(self.wh, dt.date(2026, 12, 3))
        self.assertEqual((p['month'], p['days'], p['tickets'], p['daysInMonth']), ('2026-12', 2, 240, 31))
        self.assertEqual((p['puhui']['tickets'], p['puhui']['rate']), (120, 1.102))
        b = p['bases'][0]; daily = 310/31                          # 日基数 10 票：每天超 10 票 × 0.35
        self.assertAlmostEqual(b['value'], 2*(20-daily)*0.35); self.assertEqual(b['mtd'], 40)
        i = p['idle'][0]                                           # 6200 指标，日均 120 × 31 = 3720，差 2480 票
        self.assertAlmostEqual(i['projected'], 3720); self.assertAlmostEqual(i['penalty'], 2480*0.5); self.assertAlmostEqual(i['needDaily'], (6200-240)/29)
        self.assertEqual(p['ending'], [])                          # 12-31 到期，离 12-03 超过 14 天
        end = policy.progress(self.wh, dt.date(2026, 12, 20))['ending']
        self.assertEqual([(e['end'], len(e['names'])) for e in end], [('2026-12-31', 9)])   # 按到期日合并
        m = policy.marginal(self.wh, dt.date(2026, 12, 3))
        tot = {x['w']: x['total'] for x in m['bands']}
        self.assertAlmostEqual(tot[1.0], 1.102-0.03-0.1)                        # 散件补贴不计入普通新客户
        self.assertAlmostEqual(tot[1.2], 1.102-0.03-0.1+0.4+0.35)              # 已超日基数：1~3kg 得奖 0.35
        self.assertAlmostEqual(tot[2.0], 1.102-0.03-0.1+0.35)
        self.assertEqual(m['idleExtra'], 0.5)
        self.assertEqual([(x['lo'], x['hi']) for x in m['tiers']], [(0, 100), (100, None)])         # 三条线报价用的普惠档位
        self.assertEqual((m['idle'][0]['shortfall'], m['idle'][0]['perTicket'], m['daysLeft'], m['month']), (2480, 0.5, 29, '2026-12'))
        self.assertAlmostEqual(policy.marginal(self.wh, dt.date(2026, 12, 3), account='A1')['bands'][0]['total'], 1.102-0.13+0.2)
        title, body = policy.message({'progress': p, 'alerts': [{'day': '2026-12-02', 'text': '包月费单票上涨 0.025 元'}]})
        self.assertIn('提醒', title); self.assertIn('闲置费', body); self.assertIn('包月费', body)


class Notify(unittest.TestCase):
    def test_daily_pushes_once_and_skips_without_config(self):
        with tempfile.TemporaryDirectory() as t:
            home = Path(t); cost = Mock()
            cost.call.return_value = {'progress': {'month': '2026-12', 'asOf': '2026-12-03', 'idle': []}, 'alerts': []}
            self.assertFalse(notify.daily(cost, home, log=lambda *_: None)); cost.call.assert_not_called()
            (home/'notify.json').write_text(json.dumps({'bark': 'https://api.day.app/test-key'}))
            sent = []
            class R(io.BytesIO):
                def __enter__(self): return self
                def __exit__(self, *a): return False
            def opener(req, timeout): sent.append(json.loads(req.data)); return R(b'{"code":200}')
            self.assertTrue(notify.daily(cost, home, today='2026-12-04', opener=opener, log=lambda *_: None))
            self.assertFalse(notify.daily(cost, home, today='2026-12-04', opener=opener, log=lambda *_: None))   # 当天不重复
            self.assertTrue(notify.daily(cost, home, today='2026-12-04', force=True, opener=opener, log=lambda *_: None))
            self.assertEqual(len(sent), 2); self.assertIn('日报', sent[0]['title']); self.assertNotIn('test-key', json.dumps(sent))
            def bad(req, timeout): return R(b'{"code":400}')
            with self.assertRaisesRegex(OSError, 'Bark'): notify.push(notify.config(home), 't', 'b', opener=bad)
            (home/'notify.json').write_text(json.dumps({'bark': 'http://api.day.app/x'}))      # 只接受 https
            self.assertIsNone(notify.config(home))


if __name__ == '__main__': unittest.main()
