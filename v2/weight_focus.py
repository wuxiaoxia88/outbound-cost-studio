"""Actual-weight scopes, adaptive bands and bill-only heavy-cost estimates.

The cube keeps uncapped 0.05kg keys; predicates always run on original weights.
Fits use shipment-level sufficient statistics, equivalent to ticket-weighted OLS
on exact (not rounded) weights. Simulations never enter fits or reference prices.
"""
import copy
import math
from . import rules


def validate(value):
    if value is None:
        return None
    if not isinstance(value, dict) or set(value)-{'min','max'}:
        raise ValueError('重量范围须包含 min、max')
    if isinstance(value.get('min'),bool) or isinstance(value.get('max'),bool):raise ValueError('重量范围须为数字')
    lo = rules.finite(value.get('min'), '重量下限')
    hi = rules.finite(value['max'], '重量上限') if value.get('max') is not None else None
    for x in (lo, hi):
        if x is not None and (isinstance(x, bool) or x < 0 or x > 10000 or abs(x*10-round(x*10))>1e-8):
            raise ValueError('重量范围须为 0–10000kg 内的 0.1kg 刻度')
    if hi is not None and hi <= lo:
        raise ValueError('重量上限须大于下限，留空表示以上')
    return {'min': round(lo,1), 'max': round(hi,1) if hi is not None else None}


def predicate(value):
    r = validate(value)
    if r is None:return [], []
    return ['weight > ?'] + (['weight <= ?'] if r['max'] is not None else []), [r['min']] + ([r['max']] if r['max'] is not None else [])


def label(r):
    if not r:return '全部重量'
    lo,hi=r['min'],r['max']
    return '%gkg以上'%lo if hi is None else '≤%gkg'%hi if lo==0 else '%g–%gkg'%(lo,hi)


def unit(mode, lo, line=3):
    if mode not in ('auto','ticket','kg'):raise ValueError('成本口径须为自动、按票或按公斤')
    return ('kg' if lo>=line else 'ticket') if mode=='auto' else mode


def definitions(r, cuts, d, par):
    from . import analysis as a
    r=r or {'min':0,'max':None};edges=[r['min'],*cuts,r['max']];out=[]
    for lo,hi in zip(edges,edges[1:]):
        us=list(range(round(lo*20)+1, min(len(d),round(hi*20)+1) if hi is not None else len(d)))
        v=a.sumv(d[q] for q in us)
        out.append({'lo':lo,'hi':hi,'units':us,'label':label({'min':lo,'max':hi}), 'n':v[a.N], 'avgW':a.rate(v,a.W),'avgSystem':a.rate(v,a.SYSTEM)})
    n=sum(b['n'] for b in out)
    for b in out:
        b['share']=b['n']/(n or 1)
        b['cls']='main' if b['share']>=par['mainShare'] else 'sub' if b['share']>=par['secondaryShare'] else 'low'
    return out


def top_of(d, r):
    return r['max'] if r and r['max'] is not None else max((q/20 for q,v in enumerate(d) if v[0]),default=(r or {}).get('min',0)+.1)


def smart(r,d,par,k=6):
    lo=r['min'];top=top_of(d,r);width=top-lo
    counts={}
    for q,v in enumerate(d):
        x=q/20
        if x<=lo or not v[0]:continue
        grid=.1 if x<=5 else .5 if x<=20 else 1
        edge=round(math.ceil(x/grid-1e-8)*grid,1)
        counts[edge]=counts.get(edge,0)+v[0]
    total=sum(counts.values());cuts=[];acc=0;j=1
    for edge,n in sorted(counts.items()):
        acc+=n
        while total and j<k and acc>=total*j/k:
            coarse=.1 if edge<2 else .5 if edge<5 else 1 if edge<10 else 2 if edge<20 else 5
            fine=next((s for s in (.1,.2,.5,1,2,5) if s>=width/12),5)
            step=min(coarse,fine);cut=round(math.floor(edge/step+.5)*step,1)
            if lo<cut<top and cut not in cuts:cuts.append(cut)
            j+=1
    cuts.sort();bs=definitions(r,cuts,d,par)
    while len(bs)>1 and bs[-1]['share']<.02:cuts.pop();bs=definitions(r,cuts,d,par)
    while len(bs)>1 and bs[0]['share']<.02:cuts.pop(0);bs=definitions(r,cuts,d,par)
    return bs


def specification(value=None, r=None):
    value=value or {'mode':'smart'}
    if not isinstance(value,dict):raise ValueError('分段方式须为对象')
    mode=value.get('mode','smart')
    if mode=='smart':return {'mode':'smart','breakpoints':[]}
    if mode=='equal':
        width=rules.finite(value.get('width'),'等宽步长')
        if width not in (.1,.2,.5,1,2,5,10):raise ValueError('等宽步长不支持')
        return {'mode':mode,'width':width,'breakpoints':[]}
    from .band_measure import specification as old
    if r:
        if mode not in ('preset','custom'):raise ValueError('分段方式无效')
        points=value.get('breakpoints')
        if not isinstance(points,list) or not points or len(set(map(str,points)))>11:raise ValueError('请提供1–11个分段点')
        if any(isinstance(x,bool) or not isinstance(x,(int,float)) for x in points):raise ValueError('分段点须为数字')
        points=[rules.finite(x,'分段点') for x in points]
        if any(x<=0 or x>10000 or abs(x*10-round(x*10))>1e-8 for x in points):raise ValueError('分段点须为0.1kg刻度')
        spec={'mode':mode,'breakpoints':sorted(set(points))}
    else:spec=old(value)
    if r and any(p<=r['min'] or (r['max'] is not None and p>=r['max']) for p in spec['breakpoints']):
        raise ValueError('分段点须在当前重量范围以内')
    return spec


def bands(d,par,req,legacy):
    r=validate(req.get('weightRange'));spec=specification(req.get('bands'),r)
    if spec['mode']=='smart':bs=smart(r,d,par) if r else copy.deepcopy(legacy)
    else:
        if spec['mode']=='equal':
            lo=(r or {}).get('min',0);top=top_of(d,r);w=spec['width']
            count=math.ceil(round((top-lo)/w,8))
            if count>12:raise ValueError('等宽分段超过 12 段，请增大步长')
            cuts=[round(lo+i*w,1) for i in range(1,max(1,count))]
        else:cuts=spec['breakpoints']
        bs=definitions(r,cuts,d,par)
    base=copy.deepcopy(bs)
    expanded=req.get('expandBand') or []
    if not isinstance(expanded,list) or len(expanded)>12:raise ValueError('细分段参数不正确')
    keys={b['label'] for b in bs}
    if any(not isinstance(x,str) or x not in keys for x in expanded):raise ValueError('待细分重量段不在当前分段中')
    out=[];n=sum(b['n'] for b in bs)
    for b in bs:
        if b['label'] not in expanded:out.append(b);continue
        sd=[v if q in b['units'] else [0]*len(v) for q,v in enumerate(d)]
        children=smart({'min':b['lo'],'max':b['hi']},sd,par,4)
        for child in children:child.update(child=b['label'],share=child['n']/(n or 1))
        out.extend(children)
    if len(out)>24:raise ValueError('细分后超过 24 段，请先收起其他段')
    return out,base,spec


def equivalent_kg(cb,net):
    from . import analysis as a
    fee=0.;w=0.;n=0
    for p,cp in cb.items():
        micro=a.roll01(net.get(p,{}))
        for q,v in cp.items():
            ref=micro.get((q+1)//2)
            if ref and ref[a.W]>0:
                fee+=v[a.W]*ref[a.SYSTEM]/ref[a.W];w+=v[a.W];n+=v[a.N]
    return {'avg':fee/w if w else None,'coveredN':n,'w':w/10000}


def distribution(cb,net,r,width=None):
    from . import analysis as a
    d=a.dist(cb);lo=(r or {}).get('min',0);top=top_of(d,r);span=max(.1,top-lo)
    if width is None:width=next((x for x in (.1,.2,.5,1,2,5,10,20,50,100,200) if span/x<=60),math.ceil(span/60))
    width=rules.finite(width,'分布柱宽')
    if abs(width*10-round(width*10))>1e-8:raise ValueError('分布柱宽须为0.1kg刻度')
    if width<=0 or math.ceil(span/width)>500:raise ValueError('分布柱宽须大于 0，且不超过 500 根柱')
    cuts=[round(lo+i*width,6) for i in range(1,math.ceil(round(span/width,8)))]
    edges=[lo,*cuts,top];out=[];nd=a.dist(net)
    for left,right in zip(edges,edges[1:]):
        qs=range(round(left*20)+1,round(right*20)+1)
        v=a.sumv(d[q] for q in qs if q<len(d));nv=a.sumv(nd[q] for q in qs if q<len(nd))
        out.append({'lo':left,'hi':right,**a.public(v),'network':a.public(nv)})
    return {'binWidth':width,'bins':out,'min':lo,'max':top}


def annotate(value):
    w=value.get('w') or (value.get('avgW') or 0)*value.get('n',0)
    value['perKg']=value.get('fee',0)/w if w else None
    value['systemPerKg']=value.get('system',value.get('fee',0))/w if w else None
    return value


def attach(cur,ctx,result,req,zone_ctx=None):
    from . import analysis as a, simulation, regions
    names=result['customers'];all_view=result['mode']=='all';cb=ctx['net'] if all_view else a.combine(ctx['cubes'],names)
    r=ctx['settings']['scope'].get('weightRange');mode=req.get('costUnit','auto');line=ctx['settings']['costUnitLine']
    unit(mode,0,line)
    result['costUnit']=mode;result['costUnitLine']=line;result['weightRange']=r;result['rangeLabel']=label(r)
    eq=equivalent_kg(cb,ctx['net']);result['overview'].update(eqPerKg=None if all_view else eq['avg'],eqKgCoveredN=eq['coveredN'])
    # Only aggregate the unrestricted denominator; never rebuild all contexts.
    s=copy.deepcopy(ctx['settings']);s['scope'].pop('weightRange',None);sql,args=a.base_sql(s)
    n,f=cur.execute(sql+' SELECT count(*),coalesce(sum(fee),0) FROM s',args).fetchone()
    result['rangeShare']={'networkN':n,'networkFee':float(f),'n':result['overview']['n']/(n or 1),'fee':result['overview']['system']/float(f) if f else 0}
    for v in (result['overview'],result['network']):annotate(v)
    wd=distribution(cb,ctx['net'],r,req.get('binWidth'))
    sm=result['simulation'];addon=(result['aftersales']['per'] or 0) if sm['items']['addon']['on'] else 0
    for v in wd['bins']:
        us=range(round(v['lo']*20)+1,round(v['hi']*20)+1)
        v.update(simulation.adjusted(v,simulation.total_effect(cb,sm['items'],sm['constants'],addon,us)));annotate(v);annotate(v['network'])
    result['weightDistribution']=wd
    if r:
        for item in result.get('comparison',[]):
            own=a.dist(ctx['cubes'].get(item['name'],{}))
            item['rangeDistribution']=[{'lo':b['lo'],'hi':b['hi'],'n':sum(own[q][a.N] for q in range(round(b['lo']*20)+1,min(len(own),round(b['hi']*20)+1)))} for b in wd['bins']]
    for row in result['heat']['rows']+[result['heat']['total']]:
        for v in row['cells']+[row['total']]:annotate(v)
        for v in row['cells']:
            ref=(v.get('ref') or {}).get('perKg')
            v['kgDeviation']=v['systemPerKg']/ref-1 if v['n']>=20 and ref else None
        for pr in row.get('provinces',[]):
            for v in pr['cells']+[pr['total']]:annotate(v)
    zctx=zone_ctx or ctx
    fullcb=zctx['net'] if all_view else a.combine(zctx['cubes'],names)
    for row in result['zones']['rows']:
        annotate(row);annotate(row['network'])
        # Zone table deliberately includes excluded rows as a labelled comparison.
        zcb={p:c for p,c in fullcb.items() if regions.zone_of(p,ctx['settings']['regionGroups'])==row['name']}
        zd=a.dist(zcb);row['rangeDistribution']=[sum(zd[q][a.N] for q in range(round(b['lo']*20)+1,min(len(zd),round(b['hi']*20)+1))) for b in wd['bins']]
    if r:result['heavyCost']=heavy(cur,ctx,req,result['bands'],names,all_view,result['level'])


def flow_expr(ctx,level):
    from . import regions
    if level=='city':return "coalesce(province,'')||'/'||coalesce(city,'')",[]
    if level=='province':return "coalesce(province,'')",[]
    clauses=[];args=[]
    for g in regions.groups(ctx['settings']['regionGroups']):
        if g['provinces']:
            clauses.append("WHEN regexp_replace(trim(coalesce(province,'')), '%s', '') IN (%s) THEN ?"%(regions.SUFFIX,','.join('?' for _ in g['provinces'])))
            args.extend(g['provinces']);args.append(g['name'])
    return ('CASE '+' '.join(clauses)+" ELSE '未分组' END",args) if clauses else ("'未分组'",[])


def moments(cur,ctx,bs,names=None,level='province',flows=None,parts=False):
    from . import analysis as a
    sql,args=a.base_sql(ctx['settings']);flow,fa=flow_expr(ctx,level)
    band='CASE '+' '.join('WHEN weight<=%r THEN %d'%(b['hi'],i) for i,b in enumerate(bs) if b['hi'] is not None)+' ELSE %d END'%(len(bs)-1)
    if not any(b['hi'] is not None for b in bs):band='0'
    cond=[];ca=[]
    if names is not None:
        cond.append("coalesce(customer,'') IN ("+','.join('?' for _ in names)+')' if names else 'FALSE');ca+=names
    cols={'fee':'coalesce(s.fee,0)'};join=''
    if parts:
        have={r[0] for r in cur.execute('DESCRIBE raw').fetchall()}
        for key,raw,fallback in PARTS:
            cols[key]='coalesce(try_cast(x."'+raw+'" AS DOUBLE),0)' if raw in have else fallback
        # Preserve any unitemised bill difference instead of inventing a split.
        cols['other']='('+cols['fee']+')-('+ '+'.join(cols[k] for k,_,_ in PARTS if k not in ('rebateTransit','rebateDispatch'))+')'
        join=' LEFT JOIN raw x ON s.id=x.id'
    sums=['count(*)','coalesce(sum(s.weight),0)','coalesce(sum(cast(s.weight AS DOUBLE)*s.weight),0)']
    for expr in cols.values():sums+=['coalesce(sum('+expr+'),0)','coalesce(sum(cast(s.weight AS DOUBLE)*('+expr+')),0)']
    where=' WHERE '+' AND '.join(cond) if cond else ''
    # Compute the flow alias in a CTE to bind group names exactly once.
    sql+=', scoped AS (SELECT s.*, '+flow+' AS focus_flow, '+band+' AS focus_band FROM s'+where+')'
    args+=fa+ca
    fwhere=' WHERE focus_flow IN ('+','.join('?' for _ in flows)+')' if flows else ''
    rows=cur.execute(sql+' SELECT focus_flow,focus_band,'+','.join(sums)+' FROM scoped s'+join+fwhere+' GROUP BY 1,2',args+(flows or [])).fetchall()
    out={}
    for f,i,n,w,ww,*vals in rows:
        out.setdefault(f,{})[i]={'n':n,'w':float(w),'ww':float(ww),'parts':{k:{'sum':float(vals[2*j]),'wy':float(vals[2*j+1])} for j,k in enumerate(cols)}}
    return out


PARTS=[('transit','中转费','coalesce(s.transit,0)'),('operation','操作费','0'),('pack','建包费','0'),('season','旺季中转费','0'),
       ('baseDispatch','基础派费','coalesce(s.dispatch,0)'),('weightDispatch','续重派费','0'),('zoneDispatch','区域加收派费','0'),('secondTransit','二级中转费','0'),
       ('waybill','面单加价(元)','coalesce(s.waybill_fee,0)'),('rebateTransit','中转返利金额(元)','coalesce(s.rebate,0)'),('rebateDispatch','二级中转返利金额(元)','0')]


def merge(values):
    values=list(values);keys=set(k for v in values for k in v['parts'])
    return {**{k:math.fsum(v[k] for v in values) if k!='n' else sum(v[k] for v in values) for k in ('n','w','ww')},
            'parts':{k:{p:math.fsum(v['parts'].get(k,{}).get(p,0) for v in values) for p in ('sum','wy')} for k in keys}}


def estimate(v,base,fallback=None):
    n,w=v['n'],v['w'];fee=v['parts'].get('fee',{}).get('sum',0);fitv=v;reason=None
    def stable(x):return x['n']>=20 and x['ww']-x['w']**2/x['n']>=.01*x['n']-1e-10*x['n']
    if n<20:reason='样本少于20票'
    elif not stable(v):
        if fallback and stable(fallback):fitv=fallback;reason='本格重量太集中，使用当前范围内同流向重货拟合'
        else:reason='重量太集中，无法稳定拟合'
    fit=None
    if n>=20 and stable(fitv):
        pn,pw=fitv['n'],fitv['w'];den=fitv['ww']-pw*pw/pn;parts={}
        for key,s in fitv['parts'].items():
            b=(s['wy']-pw*s['sum']/pn)/den
            parts[key]={'first':s['sum']/pn+b*(base-pw/pn),'continuation':b}
        fit={**parts['fee'],'base':base,'n':pn,'parts':parts,'fallback':fitv is not v}
    return {'n':n,'w':w,'system':fee,'fee':fee,'avg':fee/n if n else None,'avgSystem':fee/n if n else None,'avgW':w/n if n else None,'perKg':fee/w if w else None,'fit':fit,'reason':reason,
            'parts':{k:{'total':p['sum'],'perTicket':p['sum']/n if n else None,'perKg':p['sum']/w if w else None} for k,p in v['parts'].items()}}


def heavy(cur,ctx,req,bs,names,all_view,level):
    from . import analysis as a, regions
    data=moments(cur,ctx,bs,None if all_view else names,level)
    cubes,net=a.level_cubes(ctx,cur,level,names,all_view);own=net if all_view else a.combine(cubes,names)
    base=(ctx['settings']['scope'].get('weightRange') or {}).get('min',0);rows=[]
    for flow,cols in data.items():
        total=estimate(merge(cols.values()),base)
        if level=='zone':
            pcb=ctx['net'] if all_view else a.combine(ctx['cubes'],names)
            ref=equivalent_kg({p:c for p,c in pcb.items() if (regions.zone_of(p,ctx['settings']['regionGroups']) or '未分组')==flow},ctx['net'])
        else:ref=equivalent_kg({flow:own.get(flow,{})},{flow:net.get(flow,{})})
        total['networkPerKg']=None if all_view else ref['avg']
        cells=[estimate(cols.get(i,merge([])),b['lo']) for i,b in enumerate(bs)]
        rows.append({'flow':flow,'cells':cells,'total':total})
    rows.sort(key=lambda x:(-x['total']['n'],x['flow']))
    total=estimate(merge(v for cols in data.values() for v in cols.values()),base)
    tc=[estimate(merge(cols[i] for cols in data.values() if i in cols),b['lo']) for i,b in enumerate(bs)]
    for row in rows:
        row['total']['share']=row['total']['n']/(total['n'] or 1)
    return {'rows':rows,'bands':bs,'total':{'flow':'合计','cells':tc,'total':total},'method':'按真实重量、逐票等权线性拟合；首重为段下限处成本，续重为每公斤增量；不足20票或重量方差小于0.01kg²不拟合','basis':'正常件，账单费用，未含成本模拟；返利单列，不重复扣减'}


def breakdown(wh,req):
    from . import analysis as a, simulation
    with wh.snapshot() as (cur,version):
        ctx=a.context(wh,req,cur,version);names,all_view=a.selection(req,ctx);level=a.level_of(req)
        b=req.get('band') or {};r=validate({'min':b.get('lo',0),'max':b.get('hi')})
        scope=ctx['settings']['scope'].get('weightRange');lo=max(r['min'],(scope or {}).get('min',0));hi=min(x for x in (r['max'],(scope or {}).get('max'),math.inf) if x is not None)
        if hi<=lo:raise ValueError('格子不在当前重量范围内')
        scoped={**ctx,'settings':copy.deepcopy(ctx['settings'])};scoped['settings']['scope']['weightRange']={'min':lo,'max':None if math.isinf(hi) else hi}
        flows=req.get('flows') or [req.get('flow')]
        if not flows or any(not isinstance(f,str) or not f for f in flows):raise ValueError('请选择流向')
        def read(c,n):return merge(v for cols in moments(cur,c,[{'hi':None}],n,level,flows,True).values() for v in cols.values())
        own=read(scoped,None if all_view else names);net=own if all_view else read(scoped,None)
        wide={**ctx,'settings':copy.deepcopy(ctx['settings'])}
        wide['settings']['scope']['weightRange']={'min':max(3,(scope or {}).get('min',0)),'max':(scope or {}).get('max')}
        can_wide=wide['settings']['scope']['weightRange']['max'] is None or wide['settings']['scope']['weightRange']['max']>wide['settings']['scope']['weightRange']['min']
        def with_fit(v,n):
            out=estimate(v,r['min'])
            if v['n']>=20 and out['fit'] is None and can_wide:out=estimate(v,r['min'],read(wide,n))
            return out
        # Use the same parent-scope simulation rates and customer allocation as
        # the matrix. Only the selected cell's tickets contribute to this total.
        sm=simulation.state(wh,req,cur);K=simulation.constants(ctx,sm)
        ret=simulation.returns(ctx,list(ctx['returns']) if all_view else names,sm)
        addon=(ret['per'] or 0) if sm['addon']['on'] else 0
        cubes,network=a.level_cubes(ctx,cur,'province' if level=='zone' else level,names,all_view)
        cb=network if all_view else a.combine(cubes,names)
        if level=='zone':
            from . import regions
            cell_flows=[p for p in cb if (regions.zone_of(p,ctx['settings']['regionGroups']) or '未分组') in flows]
        else:cell_flows=flows
        cb={p:cb[p] for p in cell_flows if p in cb}
        upper=max((q for cp in cb.values() for q in cp),default=0) if math.isinf(hi) else round(hi*20)
        amount=simulation.total_effect(cb,sm,K,addon,range(round(lo*20)+1,upper+1))
        sim={'count':sum(x['on'] for x in simulation.effective(sm,K).values()),'total':amount,
             'perTicket':amount/own['n'] if own['n'] else None,'perKg':amount/own['w'] if own['w'] else None}
        return {'version':version,'flows':flows,'band':b,'cost':with_fit(own,None if all_view else names),'network':with_fit(net,None),'simulation':sim,'singleCustomer':not all_view,'fallbackRange':wide['settings']['scope']['weightRange'],'basis':'正常件账单分项及拟合未含模拟；实际合计另加成本模拟；返利单列；税口径沿用原账单'}


def export_sheets(r,req):
    h=r.get('heavyCost')
    if not h:return []
    mode=req.get('costUnit',r.get('costUnit','auto'));view=req.get('heavyView','grid')
    if view not in ('grid','summary'):raise ValueError('成本表视图无效')
    rows=h['rows']+[h['total']];line=r['costUnitLine'];bs=r['bands'];out=[]
    if view=='grid':
        headers=['流向','票数'];values=[]
        for b in bs:headers+=([b['label']+' 首重元/票',b['label']+' 续重元/kg'] if unit(mode,b['lo'],line)=='kg' else [b['label']+' 元/票'])
        for row in rows:
            v=[row['flow'],row['total']['n']]
            for b,c in zip(bs,row['cells']):v+=([c['fit']['first'],c['fit']['continuation']] if c['fit'] else [None,None]) if unit(mode,b['lo'],line)=='kg' else [c['avg']]
            values.append(v)
        out.append(('重货成本表',headers,values))
        out.append(('重量段样本',['流向','重量段','票数','均重kg','单票元','平均元/kg','拟合说明'],[[row['flow'],b['label'],c['n'],c['avgW'],c['avg'],c['perKg'],c['reason'] or '逐票等权拟合'] for row in rows for b,c in zip(bs,row['cells'])]))
    else:
        out.append(('重货成本表',['流向','票数','占比','均重kg','单票元','每公斤元','网点同流向同重量元/kg','首重元/票','续重元/kg','拟合说明'],
                    [[x['flow'],c['n'],c.get('share',1 if c['n'] else 0),c['avgW'],c['avg'],c['perKg'],c.get('networkPerKg'),c['fit']['first'] if c['fit'] else None,c['fit']['continuation'] if c['fit'] else None,c['reason'] or '逐票等权拟合'] for x in rows for c in [x['total']]]))
    return out
