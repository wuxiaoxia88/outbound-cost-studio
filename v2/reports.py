"""Internal exports are immutable copies of a single displayed analysis response."""
import copy
from functools import cmp_to_key
from collections import OrderedDict
from datetime import datetime
from threading import RLock
import uuid

LOCK=RLock()
MODULES={'heavy','overview','measure','insights','zones','history','dist','heat','aftersales','compare','ranking'}


def remember(wh, result):
    result={**result,'snapshotId':uuid.uuid4().hex,'generatedAt':datetime.now().astimezone().isoformat(timespec='seconds')}
    retain(wh, copy.deepcopy(result))
    return result


def retain(wh, result):
    with LOCK:
        if not hasattr(wh,'_report_snapshots'):wh._report_snapshots=OrderedDict()
        wh._report_snapshots[result['snapshotId']]=result
        wh._report_snapshots.move_to_end(result['snapshotId'])
        while len(wh._report_snapshots)>48:wh._report_snapshots.popitem(last=False)


def read(wh, snapshot_id):
    with LOCK:
        r=getattr(wh,'_report_snapshots',{}).get(snapshot_id)
        if r is None:raise ValueError('分析报告已过期，请刷新分析后重新生成')
        return r


def ranking_rows(rows, req):
    mode=req.get('rankRows','top');sort=req.get('rankSort','n');asc=req.get('rankAsc',False)
    if mode not in ('top','all') or sort not in ('n','nChange','avg') or not isinstance(asc,bool):
        raise ValueError('客户排行导出范围或排序无效')
    def value(row):
        return row['total']['n'] if sort=='n' else ((row.get('previous') or {}).get('delta') or {}).get('n' if sort=='nChange' else sort)
    def compare(a,b):
        x,y=value(a),value(b)
        if x is None:return 0 if y is None else 1
        if y is None:return -1
        return (1 if asc else -1)*(x-y) or b['total']['n']-a['total']['n']
    ordered=sorted(rows,key=cmp_to_key(compare))
    return ordered if mode=='all' else ordered[:30]


def sheets(wh, req):
    with LOCK:
        r=getattr(wh,'_report_snapshots',{}).get(req.get('snapshotId'))
        if r is None:raise ValueError('分析报告已过期，请刷新分析后重新生成')
    mods=req.get('modules')
    if not isinstance(mods,list) or not mods or set(mods)-MODULES:raise ValueError('请选择有效的报告模块')
    from . import weight_focus as wf
    out=[];o=r['overview'];scope=r['scope']
    mode=req.get('costUnit',r.get('costUnit','auto'));wf.unit(mode,0,r['costUnitLine'])
    if r.get('heavyCost') and ('heavy' in mods or any(k in mods for k in ('heat','overview'))):out.extend(wf.export_sheets(r,req))
    from . import band_measure
    measure=r.get('bandMeasure')
    changes=band_measure.adjustments(req.get('bandAdjustments'),len(measure['bands'])) if measure else []
    if measure and 'measure' in mods:
        out.append(('重量段测算',['重量段','票数','均重kg','账单单票元','模拟后单票元','测算调整元/票','测算后单票元','测算后费用元','影响元'],band_measure.export_rows(measure,changes)))
    if 'overview' in mods:
        out.append(('概览',['指标','数值','单位'],[['正常件票数',o['n'],'票'],['日均',o['daily'],'票/天'],['均重',o['avgW'],'kg'],['每公斤实际成本',o['perKg'],'元/kg'],['账单每公斤成本',o['systemPerKg'],'元/kg'],['网点同流向同重量',o['eqPerKg'],'元/kg'],['单票实际成本',o['avg'],'元/票'],['账单单票',o['avgSystem'],'元/票'],['网点同类件',o['eq'],'元/票'],['比网点贵便宜',o['gap'],'元/票'],['退改率',r['aftersales']['rate'],'比例'],['刚超档',o['critical']['n'],'票']]))
    if 'insights' in mods:
        out.append(('要点',['指标','数值','单位'],[['主要重量', '、'.join(b['label'] for b in r['baseBands'] if b['cls']=='main'),''],['刚超档多付',o['critical']['save'],'元'],['同格账单价差',o['gap'],'元/票'],['已隔离特殊件',r['excluded']['n'],'票']]))
    if 'zones' in mods:
        focused=bool(r.get('weightRange'))
        labels=[wf.label({'min':b['lo'],'max':b['hi']}) for b in r['weightDistribution']['bins']] if focused else [('%g–%gkg'%(i*.5,(i+1)*.5)) if i<11 else '5.5kg以上' for i in range(12)]
        out.append(('区域分布',['区域','省份','参与测算','票数','占比','均重kg','账单单票元','账单每公斤元','网点单票元']+labels,
                    [[z['name'],'、'.join(z['provinces']),'是' if z['included'] else '否',z['n'],z['share'],z['avgW'],z['avgSystem'],z['systemPerKg'],z['network']['avgSystem']]+z['rangeDistribution' if focused else 'distribution'] for z in r['zones']['rows']]))
    if 'history' in mods:
        out.append(('历史对比',['月份','发件量','日均','均重kg','账单单票元','刚超档占比','主要段占比'],[[m['month'],m['n'],m['daily'],m['avgW'],m['avg'],m['criticalShare'],m['mainShare']] for m in r['history']['months']]))
    if 'dist' in mods:
        out.append(('重量分布与成本',['重量下限kg','重量上限kg','票数','占比','均重kg','账单单票元','实际单票元','账单元/kg','实际元/kg'],[[p['lo'],p['hi'],p['n'],p['n']/o['n'] if o['n'] else 0,p['avgW'],p['avgSystem'],p['avg'],p['systemPerKg'],p['perKg']] for p in r['weightDistribution']['bins']]))
    if 'heat' in mods:
        h=r['heat'];rows=h['allRows'] if req.get('flowRows')=='all' or r['level']=='zone' else h['allRows'][:12]+([h['topRest']] if h['topRest'] else [])
        out.append(('流向重量成本',['流向']+[b['label']+(' 元/kg' if wf.unit(mode,b['lo'],r['costUnitLine'])=='kg' else ' 元/票') for b in r['bands']]+[b['label']+' 票数' for b in r['bands']]+[b['label']+' 均重kg' for b in r['bands']],
                    [[row['flow']]+[(c['fee']/c['w'] if c.get('w') else None) if wf.unit(mode,b['lo'],r['costUnitLine'])=='kg' else c['avg'] for b,c in zip(r['bands'],row['cells'])]+[c['n'] for c in row['cells']]+[c['avgW'] for c in row['cells']] for row in rows+[h['total']]]))
    if 'aftersales' in mods:
        a=r['aftersales'];out.append(('退改附加成本',['项目','数值','单位'],[['全部票数',a['n'],'票'],['退改票数',a['rn'],'票'],['退改率',a['rate'],'比例'],['退改件账单',a['rfee'],'元'],['单独退件费',a['rbill'],'元'],['客服模拟',a['service'],'元'],['附加合计',a['total'],'元'],['每正常票分摊',a['per'],'元/票']]))
    for key,title in [('compare','客户对比'),('ranking','客户排行')]:
        if key in mods:
            out.append((title,['客户','正常件票数','日均','均重kg','账单单票元','网点同结构元','账单价差元','刚超档票数','退改率'],[[x['name'],x['total']['n'],x.get('daily'),x['avgW'],x['avg'],x['eqSystem'],x['gap'],x['critical']['n'],x['returnRate']] for x in (ranking_rows(r.get('ranking',[]),req) if key=='ranking' else r.get('comparison',[]))]))
    out.append(('口径说明',['项目','内容'],[['用途','内部分析，含客户名称及成本信息；不得作为客户报价表'],['客户','全部客户' if r['mode']=='all' else '、'.join(r['customers'])],['日期口径',scope['dateBasis']],['开始',scope.get('start')],['结束',scope.get('end')],['排除区域','、'.join(scope['excludeZones']) or '无'],['数据版本',r['version']],['分析快照',r['snapshotId']],['生成时间',r['generatedAt']],['已开模拟项',r['simulation']['count']],['金额口径','元/票或元，按账单原精度计算；税口径未确认'],['特殊件','按当前剔除规则隔离；退改附加成本单列'],['客户排行范围','全部客户' if req.get('rankRows')=='all' else '当前排序前30名'],['零星月份未列出',r['history'].get('hiddenMonthCount',0)],['区域分布','保留排除前票数用于对照，参与测算列标注是否纳入；其余模块按剩余流向计算']]))
    out[-1][2].extend([['报告标题',('全部客户' if r['mode']=='all' else '、'.join(r['customers']))+' · '+r['rangeLabel']+' · '+str(scope.get('start'))+' 至 '+str(scope.get('end'))],['重量范围',r['rangeLabel']+'（左开右闭）'],['成本口径',mode],['自动按公斤分界kg',r['costUnitLine']],['重货成本表口径','正常件；账单费用；未含模拟；返利单列，未扣减'],['拟合方法','费用 = 首重 + 续重 ×（重量 − 段下限）；按真实重量逐票等权线性拟合，低于20票或方差小于0.01kg²不拟合']])
    if measure:
        out[-1][2].extend([['测算分段方式',measure['spec']['mode']],['测算分段点kg',', '.join(str(b['hi']) for b in measure['bands'] if b['hi'] is not None)],['测算流向','、'.join(measure['provinces']) or '未选流向'],['测算调整元/票',', '.join(map(str,changes))],['测算口径','测算调整为推演值，只影响重量段测算模块；矩阵仍按全局流向范围与账单/模拟费用，不含测算调整']])
    return out
