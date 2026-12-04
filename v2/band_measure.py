"""Weight-band scenarios on the current real-weight scope, independent of quotes.

Province subsets and temporary per-ticket adjustments affect measurement only.
Displayed bands are shared by the matrix and all customer-selection modes.
"""
import copy
import math
from decimal import Decimal
from . import rules, simulation, regions


def specification(value=None):
    value = value or {'mode': 'smart'}
    if not isinstance(value, dict) or value.get('mode') not in ('smart', 'preset', 'custom'):
        raise ValueError('分段方式须为智能、预设或自定义')
    if value['mode'] == 'smart':
        return {'mode': 'smart', 'breakpoints': []}
    points = value.get('breakpoints')
    if not isinstance(points, list) or not points:
        raise ValueError('请至少输入一个分段点')
    if any(isinstance(x, bool) or not isinstance(x, (int, float)) for x in points):
        raise ValueError('分段点须为数字')
    points = [rules.finite(x, '分段点') for x in points]
    if any(x <= 0 or x > 50 for x in points):
        raise ValueError('分段点须大于 0 且不超过 50kg')
    if any(abs(x * 10 - round(x * 10)) > 1e-8 for x in points):
        raise ValueError('分段点须按 0.1kg 刻度')
    # Canonical ascending, deduplicated representation, matching the approved UI.
    points = sorted(set(round(x, 1) for x in points))
    if len(points) > 11:
        raise ValueError('最多 11 个分段点（12 个重量段）')
    return {'mode': value['mode'], 'breakpoints': points}


def schemes(value=None):
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 5:
        raise ValueError('最多保存 5 套常用分段')
    out = []
    for item in value:
        if not isinstance(item, dict) or not isinstance(item.get('name'), str):
            raise ValueError('请填写常用分段名称')
        name = item['name'].strip()
        if not name or len(name) > 30 or name in [x['name'] for x in out]:
            raise ValueError('分段名称须为 1–30 字且不重复')
        out.append({'name': name, **specification({'mode':'custom', 'breakpoints':item.get('breakpoints')})})
    return out


def provinces(value):
    if value is None:
        return None
    if not isinstance(value, list) or len(value) > 100 or any(not isinstance(p,str) or not p.strip() for p in value):
        raise ValueError('测算流向须为省名列表')
    return sorted(set(value))


def definitions(spec, base):
    if spec['mode'] == 'smart':
        return copy.deepcopy(base)
    edges = [0, *spec['breakpoints'], None]
    return [{'lo':lo, 'hi':hi, 'units':[], 'label':('%gkg以上'%lo if hi is None else '≤%gkg'%hi if lo == 0 else '%g–%gkg'%(lo,hi))}
            for lo,hi in zip(edges,edges[1:])]


def aggregate(values):
    keys = ('n','w','system','disp','tran','mf','simulation')
    out = {k:sum(v[k] for v in values) if k == 'n' else math.fsum(v[k] for v in values) for k in keys}
    n = out['n']
    out.update(fee=out['system']+out['simulation'], subsidy=0, rebate=0, adj=0, subN=0)
    out.update(avg=out['fee']/n if n else None, avgSystem=out['system']/n if n else None, avgW=out['w']/n if n else None)
    return out


def query(cur, ctx, bs, sm, K, addon, city=False, condition='', extra_args=None):
    from .analysis import base_sql
    sql,args = base_sql(ctx['settings'])
    expr = 'CASE ' + ' '.join('WHEN weight <= %s THEN %d'%(repr(b['hi']),i) for i,b in enumerate(bs) if b['hi'] is not None) + ' ELSE %d END'%(len(bs)-1)
    if len(bs)==1 and bs[0]['hi'] is None:expr='0'
    # Decimal fee/weight sums are exact; only simulation rates use floating point.
    delta = '('+simulation.sql(sm,K)+') + '+repr(addon)
    flow = "coalesce(province,'')" + ("||'/'||coalesce(city,'')" if city else '')
    q = sql + ' SELECT '+flow+', '+expr+', count(*), '+','.join('coalesce(sum('+k+'),0)' for k in ('weight','fee','dispatch','transit','waybill_fee',delta))+' FROM s'
    if condition:
        q += ' WHERE '+condition
    q += ' GROUP BY 1,2'
    out = {}
    for flow,i,n,w,fee,disp,tran,mf,sim in cur.execute(q,args+(extra_args or [])).fetchall():
        out.setdefault(flow,{})[i] = aggregate([dict(zip(('n','w','system','disp','tran','mf','simulation'),[n,*map(float,(w,fee,disp,tran,mf,sim))]))])
    return out


def matrix(data, bs, all_n):
    rows=[]
    for flow,cols in data.items():
        cells=[]
        for i in range(len(bs)):
            c=aggregate([cols[i]] if i in cols else [])
            c.update(share=c['n']/all_n if all_n else 0,ref={'n':c['n'],'coveredN':c['n'],'avg':c['avgSystem'],'system':c['avgSystem']},deviation=None,badge=None,comparisonClass='small' if c['n']<30 else 'n0')
            cells.append(c)
        rows.append({'flow':flow,'cells':cells,'total':aggregate(cells)})
    rows.sort(key=lambda r:(-r['total']['n'],r['flow']))
    avgs=sorted(c['avg'] for r in rows for c in r['cells'] if c['n']>=30)
    cuts=[avgs[min(len(avgs)-1,int(q*len(avgs)))] if avgs else None for q in (.2,.4,.6,.8)]
    for row in rows:
        for c in row['cells']:
            c['costClass']='empty' if not c['n'] else 'small' if c['n']<30 else 's%d'%(1+sum(c['avg']>=v for v in cuts))
    cells=[aggregate([r['cells'][i] for r in rows]) for i in range(len(bs))]
    for c in cells:c['share']=c['n']/all_n if all_n else 0
    return {'rows':rows,'rowCount':len(rows),'cuts':cuts,'rest':None,'bands':bs,
            'total':{'flow':'全部流向','cells':cells,'total':aggregate(cells),'members':list(data)}}


def attach(cur, ctx, result, req):
    from . import analysis as a
    spec=result['bandSpec'];chosen=provinces(req.get('provinces'))
    bs=result['bands'];sm=result['simulation']['items'];K=result['simulation']['constants']
    addon=(result['aftersales']['per'] or 0) if sm['addon']['on'] else 0
    cb=ctx['net'] if result['mode']=='all' else a.combine(ctx['cubes'],result['customers'])
    ph=simulation.heat(a.heat(cb,ctx['net'],bs,result['overview']['n'],True,result['mode']=='all'),cb,sm,K,addon)
    data={r['flow']:{i:c for i,c in enumerate(r['cells'])} for r in ph['rows']}
    selected=sorted(p for p in data if chosen is None or p in chosen)
    cells=[aggregate([data[p][i] for p in selected if i in data[p]]) for i in range(len(bs))]
    total=aggregate(cells)
    result['bandMeasure']={'spec':spec,'bands':bs,'provinces':selected,'allProvinces':sorted(data),'allSelected':chosen is None,
                           'rows':[{**c,'share':c['n']/total['n'] if total['n'] else 0} for c in cells],'total':total}


def adjustments(value, count):
    if value is None:return [0.] * count
    if not isinstance(value,list) or len(value)!=count:raise ValueError('测算调整须与当前重量段一一对应')
    out=[rules.finite(x,'测算调整') for x in value]
    if any(isinstance(x,bool) or abs(x)>1000000 for x in value):raise ValueError('测算调整超出范围')
    return out


def export_rows(measure, changes):
    values=adjustments(changes,len(measure['bands']));out=[]
    for b,c,v in zip(measure['bands'],measure['rows'],values):
        impact=float(Decimal(str(v))*c['n'])
        out.append([b['label'],c['n'],c['avgW'],c['avgSystem'],c['avg'],v,c['avg']+v if c['n'] else None,c['fee']+impact,impact])
    t=measure['total'];impact=math.fsum(row[-1] for row in out)
    out.append(['合计',t['n'],t['avgW'],t['avgSystem'],t['avg'],impact/t['n'] if t['n'] else None,(t['fee']+impact)/t['n'] if t['n'] else None,t['fee']+impact,impact])
    return out


def cell(cur, wh, ctx, req, version):
    from . import analysis as a
    band=req.get('band') or {};lo=rules.finite(band.get('lo',0),'重量下限')
    hi=rules.finite(band['hi'],'重量上限') if band.get('hi') is not None else None
    if lo<0 or lo>10000 or (hi is not None and (hi<=lo or hi>10000)):
        raise ValueError('重量范围不正确')
    flows=req.get('flows',[req.get('flow')]);level=a.level_of(req)
    if not isinstance(flows,list) or not flows or any(not isinstance(x,str) for x in flows):
        raise ValueError('请展开区域后选择有效省份或城市')
    if level=='zone':
        flows=[p for p in ctx['net'] if (regions.zone_of(p,ctx['settings']['regionGroups']) or '未分组') in flows]
        if not flows:raise ValueError('此区域没有可查看的运单')
        level='province'
    sm=simulation.state(wh,req,cur);K=simulation.constants(ctx,sm)
    names,all_view=a.selection(req,ctx)
    ret=simulation.returns(ctx,list(ctx['returns']) if all_view else names,sm);addon=(ret['per'] or 0) if sm['addon']['on'] else 0
    flow="coalesce(province,'')"+("||'/'||coalesce(city,'')" if level=='city' else '')
    cond=flow+' IN ('+','.join('?' for _ in flows)+') AND weight>?'
    params=flows+[lo]
    if hi is not None:cond+=' AND weight<=?';params.append(hi)
    if not all_view:
        cond+=" AND coalesce(customer,'') IN ("+','.join('?' for _ in names)+')' if names else ' AND FALSE'
        params+=names
    data=query(cur,ctx,[{'hi':None}],sm,K,addon,level=='city',cond,params)
    t=aggregate([cols[0] for cols in data.values()]);cities=[]
    if level=='province':
        cc=query(cur,ctx,[{'hi':None}],sm,K,addon,True,cond,params)
        cities=[{'flow':p,**cols[0]} for p,cols in cc.items()]
        cities.sort(key=lambda x:-x['n'])
    sql,args=a.base_sql(ctx['settings']);page=a.integer(req.get('page',1),'页码',1);limit=a.integer(req.get('pageSize',50),'每页条数',1,200)
    delta='('+simulation.sql(sm,K)+')+'+repr(addon)
    rows=cur.execute(sql+' SELECT id,waybill,customer,province,city,send_day,day,weight,fee,coalesce(fee,0)+('+delta+'),dispatch,transit,waybill_fee,0,('+delta+'),flags,subsidy FROM s WHERE '+cond+' ORDER BY id LIMIT ? OFFSET ?',args+params+[limit,(page-1)*limit]).fetchall()
    keys=('id','waybill','customer','province','city','sendDay','handoverDay','weight','system','actual','dispatch','transit','waybillFee','subsidy','adjustment','flags','subsidyType')
    rows=[{k:float(v) if isinstance(v,Decimal) else v.isoformat() if hasattr(v,'isoformat') else v for k,v in zip(keys,row)} for row in rows]
    cubes,net=a.level_cubes(ctx,cur,level,names,all_view);cb=net if all_view else a.combine(cubes,names)
    units=range(round(lo*20)+1,round(hi*20)+1 if hi is not None else max((q for cp in net.values() for q in cp),default=0)+1)
    refs=[a.reference(cb.get(p,{}),net.get(p,{}),units) for p in flows];covered=sum(x['coveredN'] for x in refs)
    ref={'n':sum(x['n'] for x in refs),'coveredN':covered,**{k:sum((x.get(k) or 0)*x['coveredN'] for x in refs)/covered if covered else None for k in ('avg','system','disp','tran','mf')}}
    if cities:
        cc,cn=a.level_cubes(ctx,cur,'city',names,all_view);own=cn if all_view else a.combine(cc,names)
        for city in cities:city['ref']=a.reference(own.get(city['flow'],{}),cn.get(city['flow'],{}),units)
    eff=simulation.effects({p:cb.get(p,{}) for p in flows},sm,K,addon,units)
    return {'version':version,'scope':ctx['settings']['scope'],'level':level,'flows':flows,'band':{'lo':lo,'hi':hi},'total':t,'ref':ref,'gap':t['avgSystem']-ref['system'] if t['n'] and ref['system'] is not None else None,
            'simulationLines':[{'key':k,'name':simulation.LABELS[k],'total':eff[k],'per':eff[k]/t['n'] if t['n'] else None} for k,on in simulation.effective(sm,K).items() if on['on'] and k!='service'],
            'cities':cities,'rows':rows,'page':page,'pageSize':limit,'totalRows':t['n'],
            'quoteScope':{'customers':'all' if all_view else names,'flows':flows,'band':{'lo':lo,'hi':hi},**ctx['settings']['scope']}}
