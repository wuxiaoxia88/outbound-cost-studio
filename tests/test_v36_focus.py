"""Range, bill-only regression fits and export invariants on an isolated fixture."""
import copy, math, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from test_v2_engine import H, row
from test_v3_analysis import vec
from server import workbook, multi_workbook
from v2 import analysis as a, weight_focus as f, reports, quotation, responses, simulation
from v2.store import Warehouse

class FocusMath(unittest.TestCase):
    def test_invalid_ranges_and_units(self):
        for r in ({'min':True,'max':5},{'min':3,'max':3},{'min':0,'max':1.25},{'min':-1},{'min':float('nan')},{'min':0,'max':float('inf')},{'min':10001},{'min':0,'extra':1}):
            with self.subTest(r=r),self.assertRaises(ValueError):f.validate(r)
        self.assertEqual(f.validate({'min':3}),{'min':3.,'max':None})
        self.assertEqual([f.unit('auto',x) for x in [0,2.5,3,4]],['ticket','ticket','kg','kg'])
        self.assertEqual(f.unit('auto',3,5),'ticket')
        for mode in ('ticket','kg'):self.assertEqual(f.unit(mode,0),mode)
    def test_reference_is_customer_weight_mix(self):
        cb={'甲省':{61:vec(90,weight=3.05)},'乙省':{101:vec(10,weight=5.05)}}
        net={'甲省':{61:vec(100,cost=3.05,weight=3.05)},'乙省':{101:vec(900,cost=10.1,weight=5.05)}}
        r=f.equivalent_kg(cb,net)
        self.assertAlmostEqual(r['avg'],(90*3.05+10*10.1)/(90*3.05+10*5.05))
        self.assertNotAlmostEqual(r['avg'],(100*3.05+900*10.1)/(100*3.05+900*5.05))
    def test_fit_gates_and_fallback(self):
        def moments(xs):return {'n':len(xs),'w':sum(xs),'ww':sum(x*x for x in xs),'parts':{'fee':{'sum':sum(2+.8*x for x in xs),'wy':sum(x*(2+.8*x) for x in xs)}}}
        broad=moments([3.1+i*.2 for i in range(30)])
        fitted=f.estimate(broad,3)['fit'];self.assertAlmostEqual(fitted['first'],4.4);self.assertAlmostEqual(fitted['continuation'],.8)
        self.assertIsNone(f.estimate(moments([4]*19),3,broad)['fit'])
        self.assertIsNone(f.estimate(moments([4]*20),3)['fit'])
        self.assertIsNotNone(f.estimate(moments([3.9,4.1]*10),3)['fit'])
        fallback=f.estimate(moments([4]*20),4,broad);self.assertTrue(fallback['fit']['fallback']);self.assertEqual(fallback['fit']['n'],30)
    def test_smart_actual_heavy_tail_and_expansion(self):
        d=[a.zero() for _ in range(1001)]
        for i in range(61,1001):d[i]=vec(10,weight=i/20)
        req={'weightRange':{'min':3,'max':50}}
        bs,_,_=f.bands(d,a.parameters(),req,[])
        self.assertTrue(5<=len(bs)<=8);self.assertEqual(sum(b['n'] for b in bs),9400)
        key=bs[2]['label'];children,base,_=f.bands(d,a.parameters(),{**req,'expandBand':[key]},[])
        self.assertEqual(sum(x['n'] for x in children if x.get('child')==key),bs[2]['n'])
        self.assertEqual([b for b in children if not b.get('child')],[b for b in bs if b['label']!=key])
        self.assertEqual(base,bs)

class FocusWarehouse(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory();cls.root=Path(cls.tmp.name);cls.wh=Warehouse(cls.root/'v2')
        cls.rows=[]
        for month in (8,9):
            for j,(prov,customer) in enumerate([('广东省','甲'),('浙江省','乙'),('境外','丙')]):
                for i in range(40):
                    w=round(3.1+i*.2,1);fee=round(2+.8*w+j,4)
                    cls.rows.append(row(f'{month}-{j}-{i}',fee,weight=w,prov=prov,cust=customer,send=f'2026-{month:02}-01 10:00:00',parts=(2+j,.8*w,0)))
        for i,w in enumerate((3,3.0001,5,5.0001,20.1,49)):
            cls.rows.append(row(f'edge-{i}',10,weight=w,prov='广东省',cust='边界'))
        cls.rows += [row('return-in',9,weight=4,product='拦截'),row('return-out',9,weight=2,product='拦截'),row('self',0,weight=4,policy='自发自签'),row('default',0,weight=49,w=0)]
        p=cls.root/'fixture.xlsx';p.write_bytes(workbook(H,cls.rows));cls.wh.import_file(p)
        cls.req={'customers':'all','start':'2026-09-01','end':'2026-09-30','weightRange':{'min':3,'max':None}}
    @classmethod
    def tearDownClass(cls):cls.wh.con.close();cls.tmp.cleanup()
    def call(self,**kw):return a.analysis(self.wh,{**self.req,**kw})
    def test_range_exact_sql_and_all_module_totals(self):
        r=self.call();self.assertEqual(r['overview']['n'],125)
        sql=self.wh.con.execute("SELECT count(*),sum(weight),sum(fee) FROM ship WHERE state=1 AND send_day BETWEEN '2026-09-01' AND '2026-09-30' AND weight>3 AND flags=0").fetchone()
        self.assertEqual(r['overview']['n'],sql[0]);self.assertAlmostEqual(r['overview']['system'],float(sql[2]))
        for value in (sum(b['n'] for b in r['bands']),sum(b['n'] for b in r['weightDistribution']['bins']),r['bandMeasure']['total']['n'],sum(x['total']['n'] for x in r['heavyCost']['rows']),sum(x['total']['n'] for x in r['ranking']),r['history']['current']['n']):self.assertEqual(value,125)
        self.assertEqual(r['aftersales']['rn'],1)
        self.assertEqual(r['overview']['calendarDays'],30);self.assertAlmostEqual(r['overview']['daily'],125/30)
        self.assertAlmostEqual(r['overview']['systemPerKg'],float(sql[2]/sql[1]))
    def test_boundary_right_closed_and_deeper_focus(self):
        r=self.call(weightRange={'min':3,'max':5});self.assertEqual(r['overview']['n'],32)
        self.assertEqual(sum(x['n'] for x in r['history']['months']),62)
        for b in r['bands']:
            child=self.call(weightRange={'min':b['lo'],'max':b['hi']});self.assertEqual(child['overview']['n'],b['n'])
    def test_modes_and_fits_at_mean(self):
        for level in ('province','city','zone'):
            r=self.call(level=level)
            self.assertEqual(sum(x['total']['n'] for x in r['heat']['allRows']),125)
            self.assertEqual(sum(x['total']['n'] for x in r['heavyCost']['rows']),125)
            for x in r['heavyCost']['rows']:
                c=x['total'];fit=c['fit'];self.assertAlmostEqual(fit['first']+fit['continuation']*(c['avgW']-3),c['avg'],places=9)
    def test_simulation_does_not_enter_heavy_or_parts(self):
        base=self.call();sm=simulation.validate();sm['operation'].update(on=True,v=.35)
        r=self.call(simulation=sm);self.assertEqual(base['heavyCost'],r['heavyCost'])
        self.assertAlmostEqual(r['overview']['fee']-base['overview']['fee'],.35*125)
        req={**self.req,'customers':['甲'],'flow':'广东省','band':{'lo':3,'hi':None}}
        c=f.breakdown(self.wh,{**req,'simulation':sm})['cost'];fit=c['fit'];self.assertAlmostEqual(fit['first'],4.4);self.assertAlmostEqual(fit['continuation'],.8)
        ps=c['parts'];keys=[k for k in ps if k not in ('fee','rebateTransit','rebateDispatch')]
        self.assertAlmostEqual(sum(ps[k]['total'] for k in keys),ps['fee']['total'])
        for key in ('first','continuation'):self.assertAlmostEqual(sum(fit['parts'][k][key] for k in keys),fit[key])
    def test_zone_exclusion_history_and_reference(self):
        r=self.call(excludeZones=['一区'],customers=['甲']);self.assertEqual(r['overview']['n'],40)
        self.assertEqual(r['history']['current']['n'],40)
        self.assertEqual(r['overview']['activeDays'],1)
        self.assertAlmostEqual(r['rangeShare']['networkN'],86)
        self.assertIsNotNone(r['overview']['eqPerKg'])
    def test_bubble_simulation_matches_matrix_across_scopes(self):
        sm=simulation.validate()
        for k in ('operation','subsidy','custom','heavy','addon','service'):sm[k]['on']=True
        for level in ('province','city','zone'):
            for customers in ('all',['甲'],['甲','乙']):
                req={**self.req,'simulation':sm,'level':level,'customers':customers,'bands':{'mode':'custom','breakpoints':[5,8]}}
                result=a.analysis(self.wh,req)
                for row in result['heat']['allRows']:
                    for band,c in zip(result['bands'],row['cells']):
                        if not c['n']:continue
                        with self.subTest(level=level,customers=customers,flow=row['flow'],band=band['label']):
                            d=f.breakdown(self.wh,{**req,'flow':row['flow'],'band':{'lo':band['lo'],'hi':band['hi']}})
                            cost,sim=d['cost'],d['simulation']
                            self.assertEqual(sim['count'],6)
                            self.assertEqual(cost['n'],c['n'])
                            self.assertAlmostEqual(cost['avg']+sim['perTicket'],c['avg'],places=9)
                            self.assertAlmostEqual(cost['perKg']+sim['perKg'],c['perKg'],places=9)
                            self.assertAlmostEqual(sim['total'],c['fee']-c['system'],places=9)
    def test_bubble_simulation_off_and_bill_reference_unchanged(self):
        req={**self.req,'customers':['甲'],'flow':'广东省','band':{'lo':4,'hi':8}}
        off=f.breakdown(self.wh,{**req,'simulation':simulation.validate()})
        self.assertEqual(off['simulation'],{'count':0,'total':0,'perTicket':0,'perKg':0})
        sm=simulation.validate();sm['operation'].update(on=True,v=.35)
        on=f.breakdown(self.wh,{**req,'simulation':sm})
        self.assertAlmostEqual(on['simulation']['perTicket'],.35)
        self.assertEqual(on['cost'],off['cost']);self.assertEqual(on['network'],off['network'])
    def test_empty_range(self):
        r=self.call(weightRange={'min':100,'max':110});self.assertEqual(r['overview']['n'],0)
        self.assertEqual(r['heavyCost']['total']['total']['n'],0)
        self.assertIsNone(r['overview']['perKg'])
    def test_customer_custom_and_province_subset(self):
        r=self.call(customers=['甲','乙'],bands={'mode':'custom','breakpoints':[5,8]},provinces=['广东省'])
        self.assertEqual([b['hi'] for b in r['bands']],[5,8,None]);self.assertEqual(r['overview']['n'],80)
        self.assertEqual(r['bandMeasure']['total']['n'],40)
        self.assertEqual([b['hi'] for b in r['sameBands']],[5,8,None])
        for customer in r['comparison']:self.assertEqual(sum(b['n'] for b in customer['rangeDistribution']),customer['total']['n'])
        self.assertTrue(all(b['lo']>=3 for b in r['comparison'][0]['rangeDistribution']))
    def test_quote_ignores_focus_and_custom(self):
        req={**self.req,'schema':'v3','target':'演示','mode':'fixed','value':.5}
        x=quotation.preview(self.wh,{**req,'weightRange':{'min':8,'max':10},'bands':{'mode':'equal','width':.5}})
        y=quotation.preview(self.wh,{**req,'weightRange':None})
        self.assertEqual(x['rows'],y['rows'])
    def test_export_numeric_per_kg_fit_and_basis(self):
        r=self.call(customers=['甲'],bands={'mode':'custom','breakpoints':[8]})
        for view in ('grid','summary'):
            sheets=reports.sheets(self.wh,{'snapshotId':r['snapshotId'],'modules':['heat','zones'],'heavyView':view,'costUnit':'kg'})
            self.assertEqual(sheets[0][0],'重货成本表')
            if view=='grid':self.assertAlmostEqual(sheets[0][2][0][2],4.4);self.assertAlmostEqual(sheets[0][2][0][3],.8)
            notes=dict(sheets[-1][2]);self.assertIn('3kg以上',notes['报告标题']);self.assertIn('未含模拟',notes['重货成本表口径'])
    def test_configured_unit_boundary_is_validated(self):
        cfg=copy.deepcopy(self.wh.config())
        try:
            self.wh.save_config({**cfg,'costUnitLine':5})
            self.assertEqual(self.call()['costUnitLine'],5)
            for value in (0,-1,1.25,True,float('inf')):
                with self.subTest(value=value),self.assertRaises(ValueError):self.wh.save_config({**cfg,'costUnitLine':value})
        finally:self.wh.save_config(cfg)
    def test_cache_keys_range_units_and_bands(self):
        svc=responses.Responses(self.wh)
        with patch.object(a,'analysis',wraps=a.analysis) as run:
            first=svc.get('analysis',self.req);self.assertIs(first,svc.get('analysis',self.req))
            for kw in ({'costUnit':'kg'},{'weightRange':{'min':3,'max':5}},{'binWidth':2},{'bands':{'mode':'equal','width':5}}):svc.get('analysis',{**self.req,**kw})
            self.assertEqual(run.call_count,5)
    def test_history_bins_are_inside_scope_and_total_100(self):
        h=self.call(weightRange={'min':8,'max':12})['history']
        self.assertTrue(all(x['lo']>=8 and x['hi']<=12 for x in h['bands']))
        for month in h['months']:self.assertAlmostEqual(sum(month['distribution']),1)
    def test_breakdown_range_intersection_and_no_guessed_small_fit(self):
        req={**self.req,'customers':['边界'],'flow':'广东省','band':{'lo':0,'hi':5}}
        d=f.breakdown(self.wh,req);self.assertEqual(d['cost']['n'],2);self.assertIsNone(d['cost']['fit'])
        with self.assertRaises(ValueError):f.breakdown(self.wh,{**req,'band':{'lo':1,'hi':2}})


# 这些用例验证“只看账单”的口径：面单成本、包月费模拟项在本模块内默认关闭（产品默认开，另见 test_v314_policy_cost）。
def setUpModule():
    from v2 import simulation; simulation.DEFAULT['facesheet']['on'] = simulation.DEFAULT['monthly']['on'] = False


def tearDownModule():
    from v2 import simulation; simulation.DEFAULT['facesheet']['on'] = simulation.DEFAULT['monthly']['on'] = True

if __name__=='__main__':unittest.main()
