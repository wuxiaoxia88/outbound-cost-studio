"""v3.5 independent boundary, subset, quote isolation and cache checks."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from v2 import analysis, band_measure as bm, simulation, responses, reports, quotation
from v2.store import Warehouse
from server import workbook
from test_v2_engine import H, row

class BandValidation(unittest.TestCase):
    def test_breakpoints_invalid_and_canonical(self):
        for points in ([],[1.25],list(range(1,13)),[0],[-1],[50.1],[float('inf')],[True],['1']):
            with self.subTest(points=points),self.assertRaises(ValueError):bm.specification({'mode':'custom','breakpoints':points})
        self.assertEqual(bm.specification({'mode':'custom','breakpoints':[2,1,1,1.2]})['breakpoints'],[1,1.2,2])
        self.assertEqual(bm.specification({'mode':'custom','breakpoints':[50]})['breakpoints'],[50])
    def test_named_schemes_limits(self):
        good=[{'name':str(i),'breakpoints':[1,2]} for i in range(5)]
        self.assertEqual(len(bm.schemes(good)),5)
        for value in (good+[{'name':'6','breakpoints':[1]}],[good[0],good[0]],[{'name':' ','breakpoints':[1]}]):
            with self.assertRaises(ValueError):bm.schemes(value)
    def test_export_adjustments_signed_exact_and_empty(self):
        m={'bands':[{'label':'≤1'},{'label':'1+'}],'rows':[{'n':3,'avg':2,'avgSystem':2,'avgW':1,'fee':6},{'n':2,'avg':5,'avgSystem':5,'avgW':8,'fee':10}],'total':{'n':5,'avg':3.2,'avgSystem':3.2,'avgW':3.8,'fee':16}}
        rows=bm.export_rows(m,[-.35,.1]);self.assertAlmostEqual(rows[-1][-1],-.85);self.assertAlmostEqual(rows[-1][-2],15.15)
        for val in ([1],['nan',0],[True,0],[1000001,0]):
            with self.assertRaises(ValueError):bm.export_rows(m,val)

class BandWarehouse(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);self.wh=Warehouse(self.root/'v2')
        rows=[row('W'+str(i),float(i+1),weight=w,prov='浙江省' if i%2==0 else '广东省',subsidy='一客一价',cust='甲' if i%2==0 else '乙') for i,w in enumerate((.5,1,1.0001,1.1,1.2,1.2001,5.95,6,8,10,49,51))]
        rows += [row('R',9,weight=1.1,product='拦截'),row('HMT',100,weight=1.1,prov='香港特别行政区')]
        p=self.root/'input.xlsx';p.write_bytes(workbook(H,rows));self.wh.import_file(p)
        self.req={'customers':'all','start':'2026-09-01','end':'2026-09-30','bands':{'mode':'custom','breakpoints':[1,1.2,6,10,50]}}
    def tearDown(self):self.wh.con.close();self.tmp.cleanup()
    def call(self,**kwargs):return analysis.analysis(self.wh,{**self.req,**kwargs})
    def test_actual_weights_and_right_closed_edges(self):
        r=self.call();m=r['bandMeasure'];self.assertEqual([x['n'] for x in m['rows']],[2,3,3,2,1,1]);self.assertEqual(m['total']['n'],12);self.assertEqual(m['total']['system'],78)
        self.assertEqual(sum(c['n'] for c in r['heat']['total']['cells']),12)
        for lo,hi,n in ((0,1,2),(1,1.2,3),(6,10,2),(50,None,1)):
            d=analysis.cell(self.wh,{**self.req,'flows':['浙江省','广东省'],'band':{'lo':lo,'hi':hi}})
            self.assertEqual(d['totalRows'],n);self.assertEqual(d['total']['n'],n)
            self.assertTrue(all(x['weight']>lo and (hi is None or x['weight']<=hi) for x in d['rows']))
            self.assertEqual(sum(x['n'] for x in d['cities']),n)
    def test_subset_empty_and_global_exclusion(self):
        r=self.call(provinces=['浙江省']);self.assertEqual(r['bandMeasure']['total']['n'],6)
        z=next(z for z in r['zones']['rows'] if z['name']=='一区');self.assertEqual(z['n'],6)
        self.assertEqual(r['bandMeasure']['total']['system'],36)
        self.assertEqual(self.call(provinces=[])['bandMeasure']['total']['n'],0)
        off=self.call(provinces=['浙江省','香港特别行政区'],excludeZones=['一区']);self.assertEqual(off['bandMeasure']['total']['n'],0);self.assertEqual(off['overview']['n'],6)
    def test_all_simulations_match_standard_total(self):
        sm=simulation.validate();
        for k in sm:sm[k]['on']=True
        sm['heavy'].update(base=80,rate=.8);sm['idle']['target']=30
        a=self.call(bands={'mode':'smart'},simulation=sm);b=self.call(simulation=sm)
        for key in ('n','fee','w','system'):
            self.assertAlmostEqual(a['overview'][key],b['bandMeasure']['total'][key],places=8)
        self.assertEqual(a['overview'],b['overview']);self.assertEqual(a['history'],b['history'])
    def test_city_and_zone_partition_totals(self):
        for level in ('province','city','zone'):
            r=self.call(level=level);self.assertEqual(r['heat']['total']['total']['n'],12);self.assertEqual(r['heat']['total']['total']['fee'],78)
            if level=='zone':self.assertEqual(sum(p['total']['n'] for z in r['heat']['allRows'] for p in z['provinces']),12)
    def test_single_and_multi_apply_custom_bands(self):
        for names in (['甲'],['甲','乙']):
            r=self.call(customers=names);base=self.call(customers=names,bands={'mode':'smart'})
            self.assertEqual([b['hi'] for b in r['bands']],[1,1.2,6,10,50,None]);self.assertIn('bandMeasure',r)
            self.assertEqual(r['overview']['n'],base['overview']['n'])
            self.assertEqual(sum(c['n'] for c in r['heat']['total']['cells']),r['overview']['n'])
    def test_measurement_not_persisted_and_quote_unchanged(self):
        version=self.wh.version();cfg=copy.deepcopy(self.wh.config())
        r=self.call();reports.sheets(self.wh,{'snapshotId':r['snapshotId'],'modules':['measure','heat'],'bandAdjustments':[-.1]*len(r['bands'])})
        a=quotation.preview(self.wh,{**self.req,'schema':'v3','target':'演示','mode':'fixed','value':.5})
        b=quotation.preview(self.wh,{**self.req,'bands':{'mode':'smart'},'provinces':['浙江省'],'schema':'v3','target':'演示','mode':'fixed','value':.5})
        self.assertEqual(a['rows'],b['rows']);self.assertEqual(self.wh.version(),version);self.assertEqual(self.wh.config(),cfg)
    def test_response_cache_keys_and_gzip(self):
        import gzip
        service=responses.Responses(self.wh)
        with patch.object(analysis,'analysis',wraps=analysis.analysis) as call:
            a=service.get('analysis',self.req);again=service.get('analysis',self.req);self.assertIs(a,again)
            b=service.get('analysis',{**self.req,'provinces':['浙江省']})
            c=service.get('analysis',{**self.req,'bands':{'mode':'custom','breakpoints':[1,10]}})
            self.assertEqual(call.call_count,3);self.assertNotEqual(a.raw,b.raw);self.assertNotEqual(a.raw,c.raw)
            self.assertEqual(gzip.decompress(a.gzip),a.raw)
            self.assertEqual(json.loads(b.raw)['bandMeasure']['total']['n'],6)
    def test_config_saved_schemes_roundtrip(self):
        cfg={**self.wh.config(),'bandSchemes':[{'name':'测算','breakpoints':[1,1.2,6,10]}]};self.wh.save_config(cfg)
        self.assertEqual(self.wh.config()['bandSchemes'][0]['breakpoints'],[1,1.2,6,10])


# 这些用例验证“只看账单”的口径：面单成本、包月费模拟项在本模块内默认关闭（产品默认开，另见 test_v314_policy_cost）。
def setUpModule():
    from v2 import simulation; simulation.DEFAULT['facesheet']['on'] = simulation.DEFAULT['monthly']['on'] = False


def tearDownModule():
    from v2 import simulation; simulation.DEFAULT['facesheet']['on'] = simulation.DEFAULT['monthly']['on'] = True
