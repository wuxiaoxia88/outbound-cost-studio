'use strict';
// 客户报价：系统报价逐票核对实收、识别实际调价日并分时段、无对应系统报价的时段从实收反推；按分区 × 重量段测算成本与利润。
const CQ={status:null,from:null,to:null,preset:null,biz:'own',check:null,loading:false,error:null,q:'',sort:'n',desc:true,filter:'all',
  sel:null,cust:null,custLoading:false,period:0,costs:null,typeCosts:null,refCosts:null,policy:'own',ref:'',manual:-1,markMode:'profit',markVal:.1,round:.1,edits:{},seq:0,
  target:'self',newName:'',newDaily:1000,mix:'ref',allCosts:null,drafts:null,draftTitle:'',mode:'check'};
const cqRate=(ok,n)=>n?ok/n:0;
function cqPreset(kind){const to=pfDay(CQ.status.to),from0=pfDay(CQ.status.from);let a,b;
  if(kind==='month'){a=new Date(Date.UTC(to.getUTCFullYear(),to.getUTCMonth(),1));b=to}
  else if(kind==='previous'){b=new Date(Date.UTC(to.getUTCFullYear(),to.getUTCMonth(),0));a=new Date(Date.UTC(b.getUTCFullYear(),b.getUTCMonth(),1))}
  else{b=to;a=new Date(to);a.setUTCDate(a.getUTCDate()-29)}
  if(a<from0)a=from0;CQ.preset=kind;CQ.from=pfIso(a);CQ.to=pfIso(b)}
async function cqLoad(){const g=++CQ.seq;CQ.loading=true;CQ.error=null;CQ.typeCosts=CQ.refCosts=CQ.allCosts=null;render();
  try{if(!CQ.status){CQ.status=await api('profit/status');if(!CQ.status.days)throw Error('尚无盈亏数据');cqPreset('previous')}
    const[d,dr]=await Promise.all([api('cquote/check',{from:CQ.from,to:CQ.to,biz:CQ.biz}),api('cquote/drafts')]);if(g!==CQ.seq)return;CQ.drafts=dr.items;
    CQ.check={...d,rows:d.rows.map(r=>Object.fromEntries(d.cols.map((c,i)=>[c,r[i]])))};CQ.loading=false;render();if(CQ.sel)cqOpen(CQ.sel)}
  catch(e){if(g===CQ.seq){CQ.loading=false;CQ.error=e.message;render()}}}
async function cqOpen(l1,keep){CQ.sel=l1;CQ.cust=null;CQ.costs=null;CQ.custLoading=true;CQ.period=0;if(!keep)CQ.edits={};for(const x of [CQ.typeCosts,CQ.refCosts,CQ.allCosts])if(x)x.cells=null;render();
  try{const req={from:CQ.from,to:CQ.to,biz:CQ.biz,l1};const[cu,co]=await Promise.all([api('cquote/customer',req),api('cquote/costs',req)]);
    if(CQ.sel!==l1)return;CQ.cust=cu;CQ.costs=co;CQ.period=Math.max(0,cu.periods.length-1);
    if(keep?.period){const i=cu.periods.findIndex(p=>p.from===keep.period.from&&p.to===keep.period.to);if(i>=0)CQ.period=i}
    CQ.custLoading=false;render();cqPolicyData();
    if(!PF.policy)pfLoadPolicy().then(()=>{for(const x of [CQ.costs,CQ.typeCosts,CQ.refCosts,CQ.allCosts])if(x)x.cells=null;render()})}
  catch(e){CQ.custLoading=false;CQ.cust={error:e.message};render()}}
async function cqPolicyData(){const row=CQ.check?.rows.find(r=>r.l1===CQ.sel);
  try{if(CQ.target==='new'&&CQ.mix==='all'&&!CQ.allCosts){CQ.allCosts=await api('cquote/costs',{from:CQ.from,to:CQ.to,biz:CQ.biz,all:true});render()}
    if((CQ.policy==='type'||CQ.target==='new'&&CQ.mix==='type')&&row&&CQ.typeCosts?.t!==row.t){CQ.typeCosts={...(await api('cquote/costs',{from:CQ.from,to:CQ.to,biz:CQ.biz,t:row.t})),t:row.t};render()}
    if(CQ.policy==='ref'&&CQ.ref&&CQ.refCosts?.l1!==CQ.ref){CQ.refCosts={...(await api('cquote/costs',{from:CQ.from,to:CQ.to,biz:CQ.biz,l1:CQ.ref})),l1:CQ.ref};render()}}
  catch(e){toast(e.message)}}

// ---------- 价格表 ----------
function cqTable(){const c=CQ.cust,p=c?.periods?.[CQ.period];if(!p)return null;
  if(p.quote){const q=c.quotes.find(x=>x.name===p.quote);return q?{src:'system',name:q.name,zones:q.zones,begin:q.begin,end:q.end}:null}
  return p.inferred?{src:'inferred',name:'按实收反推',zones:p.inferred.zones,coverage:p.inferred.coverage}:null}
const cqBandKey=r=>r.lo+'-'+r.hi;
function cqBands(t){const m=new Map();for(const z of t.zones)for(const r of z.ranges)if(r.hi<999&&!r.perKg)m.set(cqBandKey(r),r);return [...m.values()].sort((a,b)=>a.lo-b.lo)}
const cqTail=z=>z.ranges.find(r=>r.hi>=999||r.perKg);
function cqFormula(r){if(!r)return '—';if(r.base==null)return esc(r.text||'无法解析');
  const g=r.carry?`进位 ${r.carry}kg`:'实重';return `${r.base} + ${r.perKg}×${r.origin?`(重量−${r.origin})`:'重量'}（${g}）`}
const cqBandLabel=r=>`${r.lo}–${r.hi}kg`;
function cqZoneOf(t){const m=new Map();t.zones.forEach((z,i)=>z.provinces.forEach(p=>m.set(p,i)));return m}
function cqPriceOf(z,b){const r=z.ranges.find(x=>x.lo===b.lo&&x.hi===b.hi);return r&&r.base!=null&&!r.perKg?r.base:null}

// ---------- 测算 ----------
function cqCells(t,costs){const zoneOf=cqZoneOf(t),bands=cqBands(t),cols=costs.cols,cells=new Map(),idx=k=>cols.indexOf(k);
  for(const row of costs.rows){const prov=row[idx('prov')],hw=row[idx('hw')],zi=zoneOf.get(prov);if(zi===undefined)continue;
    const z=t.zones[zi],tail=cqTail(z);let key;
    if(tail&&hw>tail.lo)key=zi+'|tail';else{const b=bands.find(b=>hw>(b.lo===0?-1:b.lo)&&hw<=b.hi);if(!b)continue;key=zi+'|'+cqBandKey(b)}
    const a=cells.get(key)||{n:0,price:0,base:0,bb:0,zc:0,pol:0,mp:0};for(const k of ['n','price','base','bb','zc','pol'])a[k]+=row[idx(k)]||0;
    const mp=lnMarg(hw);a.mp+=mp==null?-(row[idx('pol')]||0):mp*(row[idx('n')]||0);cells.set(key,a)}   // mp：新增一票的通用政策（正数为补贴）
  return cells}
function cqPolicyOf(key,a){if(CQ.policy==='own'){const o=CQ.target==='new'&&CQ.mix!=='ref'?CQ.costs.cells?.get(key):a;return o&&o.n?o.pol/o.n:null}if(CQ.policy==='manual')return +CQ.manual||0;
  const src=CQ.policy==='type'?CQ.typeCosts:CQ.refCosts;if(!src?.cells)return null;const o=src.cells.get(key);return o&&o.n?o.pol/o.n:null}
function cqSuggest(cost){const v=CQ.markMode==='profit'?cost+(+CQ.markVal||0):cost*(1+(+CQ.markVal||0)/100);const r=+CQ.round||.01;return Math.ceil(v/r-1e-9)*r}
// 新客户：以选中客户的价格表为模板，件量结构与单格成本取参考来源，按预计日均票数折成月件量
function cqBaseCosts(){if(CQ.target!=='new'||CQ.mix==='ref')return CQ.costs;return CQ.mix==='type'?CQ.typeCosts:CQ.allCosts}
function cqEstimate(t){const costs=cqBaseCosts();if(!costs||!CQ.costs)return null;const cells=cqCells(t,costs);
  for(const src of [CQ.costs,CQ.typeCosts,CQ.refCosts,CQ.allCosts])if(src&&!src.cells)src.cells=cqCells(t,src);
  const isNew=CQ.target==='new',mixN=[...cells.values()].reduce((s,a)=>s+a.n,0),scale=isNew&&mixN?(+CQ.newDaily||0)*30/mixN:1;
  const pub=costs.pub||0,op=costs.op||0,days=Math.max(1,(pfDay(CQ.cust.periods[CQ.period].to)-pfDay(CQ.cust.periods[CQ.period].from))/864e5+1),bands=cqBands(t),rows=[];
  const daily=isNew?(+CQ.newDaily||0):[...cells.values()].reduce((s,a)=>s+a.n,0)/days,idle=lnIdle(daily,!isNew),tier=lnTier(daily,!isNew);
  t.zones.forEach((z,zi)=>{for(const b of [...bands.filter(b=>cqPriceOf(z,b)!=null),...(cqTail(z)?['tail']:[])]){const key=zi+'|'+(b==='tail'?'tail':cqBandKey(b)),a=cells.get(key);if(!a||!a.n)continue;
    const pol=cqPolicyOf(key,a),cur=b==='tail'?a.price/a.n:cqPriceOf(z,b),cost=pol==null?null:(a.base+a.bb+a.zc)/a.n+pol+op+pub;
    const edit=CQ.edits[key],sug=cost==null?null:cqSuggest(cost),neu=edit!=null&&edit!==''?+edit:cur;
    // 三条线：新客户的底线用新增一票的通用政策、不含公共成本；老客户的挽留底线 = 自己的变动成本 − 流失后闲置费多罚 − 普惠降档损失
    const marg=cost==null?null:isNew?(a.base+a.bb+a.zc)/a.n-a.mp/a.n+op:cost-pub,polDiff=isNew&&pol!=null?-pol-a.mp/a.n:0;
    rows.push({key,zone:z.name,provs:z.provinces,band:b==='tail'?'续重段（平均）':cqBandLabel(b),n:a.n*scale,cur,cost,full:cost,marg,polDiff,floor:marg==null?null:marg-idle-tier,pol,sug,neu,edited:edit!=null&&edit!==''})}});
  const tot=rows.reduce((s,r)=>({n:s.n+r.n,cur:s.cur+(r.cost==null?0:(r.cur-r.cost)*r.n),neu:s.neu+(r.cost==null?0:(r.neu-r.cost)*r.n),delta:s.delta+(r.neu-r.cur)*r.n}),{n:0,cur:0,neu:0,delta:0});
  const L=lnSum(rows),month=isNew?daily*30:(L.n/days)*30;
  return {rows,tot,days:isNew?30:days,pub,op,isNew,lines:{...L,isNew,pub,idle,tier,target:lnTarget(L.full,CQ.markMode,CQ.markVal),month,daily,cur:isNew?null:L.cur}}}

// ---------- 报价草稿 ----------
function cqFinalTable(t,e){const byKey=new Map(e.rows.map(r=>[r.key,r]));
  return {name:t.name,src:t.src,zones:t.zones.map((z,zi)=>({...z,ranges:z.ranges.map(r=>{const x=byKey.get(zi+'|'+cqBandKey(r));return x&&x.edited&&!r.perKg&&r.hi<999?{...r,base:Math.round(x.neu*100)/100}:r})}))}}
async function cqSaveDraft(){const t=cqTable(),e=t&&cqEstimate(t);if(!e)return;const title=(CQ.draftTitle||'').trim();if(!title){toast('请填写草稿名称');return}
  const p=CQ.cust.periods[CQ.period];
  try{const r=await api('cquote/drafts',{title,customer:CQ.sel,target:CQ.target,newName:CQ.newName,newDaily:CQ.newDaily,mix:CQ.mix,period:{from:p.from,to:p.to},from:CQ.from,to:CQ.to,biz:CQ.biz,
      params:{policy:CQ.policy,ref:CQ.ref,manual:CQ.manual,markMode:CQ.markMode,markVal:CQ.markVal,round:CQ.round},edits:{...CQ.edits},table:cqFinalTable(t,e),
      summary:{tickets:Math.round(e.tot.n),cur:Math.round(e.tot.cur),neu:Math.round(e.tot.neu),delta:Math.round(e.tot.delta),monthly:e.isNew?Math.round(e.tot.neu):Math.round(e.tot.neu/e.days*30)}});
    CQ.drafts=r.items;CQ.draftTitle='';toast('已保存报价草稿');render()}catch(x){toast(x.message)}}
async function cqOpenDraft(id){const d=(CQ.drafts||[]).find(x=>x.id===id);if(!d)return;
  Object.assign(CQ,{target:d.target||'self',newName:d.newName||'',newDaily:d.newDaily||1000,mix:d.mix||'ref',...(d.params||{})});
  if(d.from!==CQ.from||d.to!==CQ.to||d.biz!==CQ.biz){CQ.from=d.from;CQ.to=d.to;CQ.biz=d.biz;CQ.preset='custom';CQ.sel=null;await cqLoad()}
  CQ.edits={...(d.edits||{})};await cqOpen(d.customer,{period:d.period})}
async function cqDeleteDraft(id){try{CQ.drafts=(await api('cquote/drafts',{delete:id})).items;render()}catch(x){toast(x.message)}}
function cqDraftList(items,title){if(!items.length)return '';
  return `<section class="panel"><div class="panel-head"><h2>${title}</h2><span class="hint">保存在服务器，所有人可见；打开后可继续改价、导出报价单</span></div><div class="tw"><table class="list"><thead><tr><th>草稿</th><th>客户</th><th>依据时段</th><th>月利润（新报价）</th><th>保存时间</th><th></th></tr></thead><tbody>
  ${items.map(d=>`<tr><td>${esc(d.title)}</td><td>${esc(d.target==='new'?(d.newName||'新客户')+'（模板：'+d.customer+'）':d.customer)}</td><td class="hint">${esc(d.period?.from||'')} ~ ${esc(d.period?.to||'')}</td><td class="num">${d.summary?int(d.summary.monthly):''}</td><td class="hint">${esc(String(d.saved||'').replace('T',' ').slice(0,16))}</td>
   <td>${btn('打开','data-cqdraft="'+esc(d.id)+'"')} ${btn('删除','data-cqdraftdel="'+esc(d.id)+'"')}</td></tr>`).join('')}</tbody></table></div></section>`}

// ---------- 渲染 ----------
function cqScope(){const s=CQ.status;
  return `<section class="panel pf-scope"><div class="scope">
  <div class="field"><span class="lab">日期（揽收）${s?` · 已有 ${esc(s.from)} 至 ${esc(s.to)}`:''}</span><div class="seg">${[['month','本月'],['previous','上月'],['days30','近 30 天'],['custom','自定义']].map(([k,v])=>`<button data-cqdate="${k}" aria-pressed="${CQ.preset===k}" ${s?'':'disabled'}>${v}</button>`).join('')}</div>
   ${CQ.preset==='custom'?`<div class="date-fields"><label>开始 <input type="date" id="cqFrom" value="${CQ.from||''}" min="${s?.from||''}" max="${s?.to||''}"></label><label>结束 <input type="date" id="cqTo" value="${CQ.to||''}" min="${s?.from||''}" max="${s?.to||''}"></label></div>`:''}</div>
  <div class="field"><span class="lab">件范围</span><div class="seg">${PF_BIZ.map(([k,v,t])=>`<button data-cqbiz="${k}" aria-pressed="${CQ.biz===k}" title="${t}">${v}</button>`).join('')}</div></div>
  <div class="field"><span class="lab">搜索结算对象</span><input class="pf-in" id="cqQ" style="width:200px" value="${esc(CQ.q)}" placeholder="输入名称" autocomplete="off"></div>
  <span role="status" class="hint" style="margin-left:auto">${CQ.loading?'正在核对…':CQ.check?`${esc(CQ.from)} 至 ${esc(CQ.to)} · 系统报价同步于 ${esc(String(CQ.check.catalog||'').slice(0,16).replace('T',' '))}`:''}</span></div></section>`}
function cqSummary(rows){const s=rows.reduce((a,r)=>({n:a.n+r.n,ok:a.ok+r.ok,none:a.none+r.none_n,over:a.over+r.over_n,under:a.under+r.under_n,oa:a.oa+r.over_amt,ua:a.ua+r.under_amt}),{n:0,ok:0,none:0,over:0,under:0,oa:0,ua:0});
  const k=(l,v,sub,cls='')=>`<div class="kpi"><span class="k">${l}</span><span class="v num ${cls}">${v}</span><span class="s">${sub}</span></div>`;
  return `<section class="kpis pf-kpis">${k('票数',int(s.n),rows.length+' 个结算对象')}${k('按系统报价收费',pct(cqRate(s.ok,s.n)),int(s.ok)+' 票一致（±0.005 元）')}
  ${k('多收',int(s.over)+' 票','合计 '+int(s.oa)+' 元')}${k('少收',int(s.under)+' 票','合计 '+int(s.ua)+' 元',s.ua<0?'up':'')}${k('无系统报价',int(s.none),rows.filter(r=>r.none_n===r.n).length+' 个结算对象完全没有')}</section>`}
function cqList(){const q=CQ.q.trim().toLowerCase();let rows=CQ.check.rows.filter(r=>!q||r.l1.toLowerCase().includes(q));
  const st=r=>r.none_n===r.n?'none':cqRate(r.ok,r.n)>=.99?'ok':'check';
  const counts={all:rows.length,check:rows.filter(r=>st(r)==='check').length,none:rows.filter(r=>st(r)==='none').length,ok:rows.filter(r=>st(r)==='ok').length};
  if(CQ.filter!=='all')rows=rows.filter(r=>st(r)===CQ.filter);
  const key={n:r=>r.n,rate:r=>cqRate(r.ok,r.n),over:r=>r.over_amt,under:r=>r.under_amt,none:r=>r.none_n}[CQ.sort]||(r=>r.n);
  rows=[...rows].sort((a,b)=>(key(a)-key(b))*(CQ.desc?-1:1));
  const th=(k,l)=>`<th><button class="linkish" data-cqsort="${k}">${l}${CQ.sort===k?(CQ.desc?' ▼':' ▲'):''}</button></th>`;
  const badge=r=>({ok:'<span class="badge">一致</span>',check:'<span class="badge warn">需核对</span>',none:'<span class="badge">无系统报价</span>'})[st(r)];
  return `<section class="panel"><div class="panel-head"><h2>结算对象报价核对</h2><div class="seg">${[['all','全部'],['check','需核对'],['none','无系统报价'],['ok','一致']].map(([k,v])=>`<button data-cqfilter="${k}" aria-pressed="${CQ.filter===k}">${v} ${counts[k]}</button>`).join('')}</div><span class="hint">一致率 ≥ 99% 视为按系统报价收费；点一行看调价时段、价格表和测算</span></div>
  <div class="tw pf-scroll" style="max-height:420px"><table class="list"><thead><tr><th>类型</th><th>结算对象</th>${th('n','票数')}${th('rate','一致率')}${th('over','多收（元）')}${th('under','少收（元）')}${th('none','无报价票数')}<th>系统报价</th><th>状态</th></tr></thead><tbody>
  ${rows.slice(0,300).map(r=>`<tr class="${CQ.sel===r.l1?'sel':''}" data-cqsel="${esc(r.l1)}" style="cursor:pointer"><td>${esc(r.t)}</td><td>${esc(r.l1||'（无对象）')}</td><td class="num">${int(r.n)}</td><td class="num">${pct(cqRate(r.ok,r.n))}</td>
   <td class="num">${r.over_n?fmt(r.over_amt,2)+` <span class="hint">${int(r.over_n)} 票</span>`:''}</td><td class="num ${r.under_amt<0?'up':''}">${r.under_n?fmt(r.under_amt,2)+` <span class="hint">${int(r.under_n)} 票</span>`:''}</td>
   <td class="num">${r.none_n?int(r.none_n):''}</td><td class="hint">${esc((r.quotes||'—').slice(0,40))}</td><td>${badge(r)}</td></tr>`).join('')}</tbody></table></div></section>`}
function cqPeriods(){const c=CQ.cust;
  return `<div class="cq-periods">${c.periods.map((p,i)=>`<button class="btn ${i===CQ.period?'primary':''}" data-cqperiod="${i}"><b>${esc(p.from.slice(5))} ~ ${esc(p.to.slice(5))}</b> · ${p.quote?'系统报价「'+esc(p.quote)+'」 '+pct(cqRate(p.hit,p.n)):`系统无对应报价 → 按实收反推${p.inferred?' '+pct(p.inferred.coverage):''}`} · ${int(p.n)} 票</button>`).join('')}</div>
  ${c.odd.length?`<p class="hint">单日异常（与前后时段报价都不符，未单独拆段）：${c.odd.map(o=>`${esc(o.day)}（${int(o.n)} 票，一致 ${pct(o.rate)}）`).join('、')}</p>`:''}
  ${c.quotes.length?`<p class="hint">该结算对象在此期间的系统报价：${c.quotes.map(q=>`「${esc(q.name)}」${esc(q.begin)}~${esc(q.end)}（${esc(q.status)}）`).join('；')}</p>`:'<p class="hint">系统里没有该结算对象的报价。</p>'}`}
function cqPriceTable(t){const bands=cqBands(t);
  return `<div class="tw pf-scroll"><table class="list"><thead><tr><th>分区</th><th>省份</th>${bands.map(b=>`<th>${cqBandLabel(b)}</th>`).join('')}<th>续重</th></tr></thead><tbody>
  ${t.zones.map(z=>`<tr><td>${esc(z.name)}${z.complex?' <span class="badge warn" title="系统报价有条件分支，这里只取第一条">复杂</span>':''}</td><td class="hint cq-prov"><div>${z.provinces.map(p=>(z.weak||[]).includes(p)?`<span class="cq-weak" title="样本少：票数不足或超重件不够，价格（尤其续重）借用同区其他省份">${esc(p)}?</span>`:esc(p)).join('、')}</div></td>${bands.map(b=>{const v=cqPriceOf(z,b);return `<td class="num">${v==null?'<span class="hint">—</span>':v}</td>`}).join('')}<td class="hint">${cqFormula(cqTail(z))}${z.tailPooled?' <span class="badge warn" title="区内各省超重件都不多，续重是全区合并拟合的">参考</span>':''}</td></tr>`).join('')}</tbody></table></div>`}
function cqEstimatePanel(t){const e=cqEstimate(t);if(!CQ.costs)return '<p class="hint" role="status">正在读取成本…</p>';
  const row=CQ.check?.rows.find(r=>r.l1===CQ.sel),others=(CQ.check?.rows||[]).filter(r=>r.l1&&r.l1!==CQ.sel).sort((a,b)=>b.n-a.n).slice(0,200);
  const tgt=`<div class="scope cq-ctl"><div class="field"><span class="lab">测算对象</span><div class="seg"><button data-cqtarget="self" aria-pressed="${CQ.target==='self'}">本客户</button><button data-cqtarget="new" aria-pressed="${CQ.target==='new'}">新客户（以本客户报价为模板）</button></div></div>
   ${CQ.target==='new'?`<div class="field"><span class="lab">新客户名称</span><input class="pf-in" id="cqNewName" value="${esc(CQ.newName)}" placeholder="用于报价单" style="width:160px"></div>
   <div class="field"><span class="lab">预计日均票数</span><input class="pf-in pf-num" id="cqNewDaily" type="number" min="1" step="100" value="${CQ.newDaily}" style="width:100px"></div>
   <div class="field"><span class="lab">件量结构与成本参考</span><div class="seg">${[['ref','本客户'],['type',`同类（${esc(row?.t||'')}）`],['all','全网点']].map(([k,v])=>`<button data-cqmix="${k}" aria-pressed="${CQ.mix===k}">${v}</button>`).join('')}</div></div>`:''}</div>`;
  const ctl=tgt+`<div class="scope cq-ctl"><div class="field"><span class="lab">政策（每票补贴）</span><div class="seg">${[['own',CQ.target==='new'?'按本客户':'本客户实际'],['type',`同类平均（${esc(row?.t||'')}）`],['ref','参考客户'],['manual','手工']].map(([k,v])=>`<button data-cqpolicy="${k}" aria-pressed="${CQ.policy===k}">${v}</button>`).join('')}</div>
     ${CQ.policy==='ref'?`<select id="cqRef" class="btn">${opt('',!CQ.ref,'选择参考客户')}${others.map(r=>opt(r.l1,CQ.ref===r.l1,r.l1)).join('')}</select>`:''}${CQ.policy==='manual'?`<label class="hint">每票 <input class="pf-in pf-num" id="cqManual" type="number" step="0.01" value="${CQ.manual}" style="width:80px"> 元（负数为补贴）</label>`:''}</div>
   <div class="field"><span class="lab">目标利润</span><div class="seg"><button data-cqmark="profit" aria-pressed="${CQ.markMode==='profit'}">每票加</button><button data-cqmark="pct" aria-pressed="${CQ.markMode==='pct'}">成本加成</button></div>
     <input class="pf-in pf-num" id="cqMark" type="number" step="0.01" value="${CQ.markVal}" style="width:80px"> ${CQ.markMode==='profit'?'元/票':'%'}</div>
   <div class="field"><span class="lab">建议价取整</span><select id="cqRound" class="btn">${[[.01,'0.01 元'],[.05,'0.05 元'],[.1,'0.1 元']].map(([v,l])=>opt(v,+CQ.round===v,l)).join('')}</select></div>
   <div class="field act-field">${btn('建议价填入新报价','data-cqfill')}${btn('清除改价','data-cqclear')}${btn('导出报价单','data-cqexport')}</div>
   <div class="field"><span class="lab">保存为草稿</span><span style="display:flex;gap:6px"><input class="pf-in" id="cqDraftTitle" value="${esc(CQ.draftTitle)}" placeholder="如 2027 年调价方案" style="width:170px">${btn('保存','data-cqsave')}</span></div></div>`;
  const per=v=>v==null?'<span class="hint">—</span>':f3(v);
  if(!e)return ctl+'<p class="hint" role="status">正在读取参考数据…</p>';
  return ctl+lnPanel(e.lines)+`<p class="hint">${e.isNew?`新客户按 ${int(CQ.newDaily)} 票/天、30 天折算件量，各格占比取${{ref:'本客户',type:'同类客户',all:'全网点'}[CQ.mix]}；`:''}全成本 = 出港实扣（或无账单件按总部口径）+ 面单成本 + 包月费（按票数）+ 政策 + 线下操作成本 ${f3(e.op)} 元/票 + 公共成本 ${f3(e.pub)} 元/票；${e.isNew?'底线 = 新增件成本（新增一票的通用政策，不含公共成本）− 本月闲置费 − 普惠跳档':'挽留底线 = 全成本 − 公共成本 − 流失后闲置费多罚 − 普惠降档损失'}；建议价 = 全成本 + 目标利润；重量为总部结算重量；${e.isNew?'件量为每月':'本时段 '+Math.round(e.days)+' 天'}。续重段按平均单价测算。</p>
  <div class="tw pf-scroll"><table class="list"><thead><tr><th>分区</th><th>重量段</th><th>票数</th><th>占比</th><th>当前价</th><th>单票政策</th><th>${e.isNew?'底线':'挽留底线'}</th><th>全成本</th><th>当前单票利润</th><th>建议价</th><th>新报价</th><th>新单票利润</th><th>利润变化（${e.isNew?'每月':'本时段'}）</th></tr></thead><tbody>
  ${e.rows.map(r=>`<tr><td title="${esc(r.provs.join('、'))}">${esc(r.zone)}</td><td>${esc(r.band)}</td><td class="num">${int(r.n)}</td><td class="num">${pct(e.tot.n?r.n/e.tot.n:0)}</td><td class="num">${f3(r.cur)}</td><td class="num">${per(r.pol)}</td><td class="num ${r.floor!=null&&r.cur<r.floor?'up':''}">${per(r.floor)}</td><td class="num">${per(r.cost)}</td>
   <td class="num ${r.cost!=null&&r.cur-r.cost<0?'up':''}">${r.cost==null?'—':f3(r.cur-r.cost)}</td><td class="num">${per(r.sug)}</td>
   <td><input class="pf-in pf-num cq-edit ${r.edited?'cq-edited':''}" data-cqkey="${esc(r.key)}" type="number" step="0.01" value="${r.edited?CQ.edits[r.key]:''}" placeholder="${f3(r.cur)}" style="width:80px"></td>
   <td class="num ${r.cost!=null&&r.neu-r.cost<0?'up':''}">${r.cost==null?'—':f3(r.neu-r.cost)}</td><td class="num ${r.neu-r.cur<0?'up':''}">${r.neu!==r.cur?int((r.neu-r.cur)*r.n):''}</td></tr>`).join('')}
  <tr class="pf-sum"><td colspan="2">合计</td><td class="num">${int(e.tot.n)}</td><td></td><td></td><td></td><td class="num">${f3(e.lines.floor)}</td><td></td><td class="num">${int(e.tot.cur)}</td><td></td><td></td><td class="num">${int(e.tot.neu)}</td><td class="num">${e.tot.delta?int(e.tot.delta):''}</td></tr></tbody></table></div>
  <p class="hint">${e.isNew?`按模板价每月利润约 ${int(e.tot.cur)} 元，按新报价约 ${int(e.tot.neu)} 元。`:`按本时段件量：当前利润 ${int(e.tot.cur)} 元，改价后 ${int(e.tot.neu)} 元；折合每月约 ${int(e.tot.delta/e.days*30)} 元变化（未考虑改价后件量变化）。`}</p>`}
function cqDetail(){const c=CQ.cust;
  if(CQ.custLoading||!c)return `<section class="panel"><p class="hint" role="status">正在分析 ${esc(CQ.sel)}…</p></section>`;
  if(c.error)return `<section class="panel" role="alert"><p>${esc(c.error)}</p></section>`;
  const t=cqTable();
  return `<section class="panel"><div class="panel-head"><h2>${esc(CQ.sel)} · 调价时段</h2><span class="hint">按天把实收与该客户每个系统报价版本逐票比对，吻合最多（≥ 90%）的版本就是当天实际执行的报价</span></div>${cqPeriods()}</section>
  <section class="panel"><div class="panel-head"><h2>价格表 · ${t?esc(t.name):'—'}</h2><span class="hint">${t?.src==='inferred'?`从实收反推：各省每个重量取票数最多的价格、断点投票、续重拟合，覆盖 ${pct(t.coverage)} 的票；带 ? 的省份样本少，分区仅供参考`:t?`系统报价 ${esc(t.begin)} ~ ${esc(t.end)}`:''}</span></div>${t?cqPriceTable(t):'<p class="hint">无价格表</p>'}</section>
  ${t?rpPanel(t):''}
  <section class="panel"><div class="panel-head"><h2>报价测算</h2><span class="hint">以上面的价格表为当前价；改「新报价」即时看利润</span></div>${t?cqEstimatePanel(t):''}</section>
  ${cqDraftList((CQ.drafts||[]).filter(d=>d.customer===CQ.sel),'该客户的报价草稿')}
  ${c.samples.length?`<section class="panel"><div class="panel-head"><h2>例外单（前 50）</h2><span class="hint">实收与当天生效的系统报价不一致</span></div><div class="tw pf-scroll" style="max-height:320px"><table class="list"><thead><tr><th>运单号</th><th>揽收日</th><th>省份</th><th>结算重量</th><th>实收</th><th>系统应收</th><th>结果</th></tr></thead><tbody>
   ${c.samples.map(s=>`<tr><td>${esc(s[0])}</td><td>${esc(s[1])}</td><td>${esc(s[2])}</td><td class="num">${s[3]}</td><td class="num">${f3(s[4])}</td><td class="num">${s[5]==null?'—':f3(s[5])}</td><td>${{over:'多收',under:'少收',none:'无报价'}[s[6]]||s[6]}</td></tr>`).join('')}</tbody></table></div></section>`:''}`}
function renderCQuote(){
  if(!CQ.status&&!CQ.loading&&!CQ.error){cqLoad();return}
  const head=cqScope();
  if(CQ.error){$('#app').innerHTML=head+`<section class="panel" role="alert"><h2>报价核对未完成</h2><p>${esc(CQ.error)}</p>${btn('重新读取','data-cqreload')}</section>`;return}
  const modes=`<section class="panel cq-mode"><div class="seg">${[['check','老客户：报价核对与调价'],['new','新客户：极简测算']].map(([k,v])=>`<button data-cqmode="${k}" aria-pressed="${CQ.mode===k}">${v}</button>`).join('')}</div>
   <span class="hint">${CQ.mode==='new'?'不需要客户发货数据：用网点自己的流向 × 重量成本，选重量结构、填日均票数即可':'系统报价逐票核对实收、识别调价日、按分区 × 重量段测算'}</span></section>`;
  if(CQ.mode==='new'){if(CQ.status&&JSON.stringify(nqReq())!==NQ.dataKey)setTimeout(nqLoad);$('#app').innerHTML=head+modes+`<section class="panel"><div class="panel-head"><h2>新客户极简测算</h2></div>${nqPanel()}</section>`;return}
  if(!CQ.check){$('#app').innerHTML=head+modes+'<section class="panel"><p class="hint" role="status">正在核对系统报价…</p></section>';return}
  $('#app').innerHTML=head+modes+cqSummary(CQ.check.rows)+(CQ.sel?'':cqDraftList((CQ.drafts||[]).slice(0,20),'最近的报价草稿'))+cqList()+(CQ.sel?cqDetail():'');
}
function cqExport(){const t=cqTable();if(!t)return;const e=cqEstimate(t),bands=cqBands(t),newOf=new Map((e?.rows||[]).map(r=>[r.key,r]));
  const rows=t.zones.map((z,zi)=>[z.name,z.provinces.join('、'),...bands.map(b=>{const r=newOf.get(zi+'|'+cqBandKey(b));const v=r?r.neu:cqPriceOf(z,b);return v==null?'':Math.round(v*100)/100}),
    (()=>{const tl=cqTail(z);return tl&&tl.base!=null?`${tl.lo}kg 以上：${tl.base} 元 + ${tl.perKg} 元/kg × ${tl.origin?`(重量−${tl.origin}kg)`:'重量'}（${tl.carry?`进位 ${tl.carry}kg`:'按实重'}）`:''})()]);
  pfDownload([{name:'报价单',headers:['分区','省份',...bands.map(cqBandLabel),'续重'],rows},{name:'说明',headers:['项目','内容'],rows:[['客户',CQ.target==='new'?(CQ.newName||'新客户'):CQ.sel],['依据',CQ.target==='new'?`以 ${CQ.sel} 的「${t.name}」为模板`:t.name],['重量','以总部结算重量为准'],['生成时间',new Date().toLocaleString('zh-CN')]]}],`报价单_${CQ.target==='new'&&CQ.newName?CQ.newName:CQ.sel}.xlsx`)}

document.addEventListener('click',e=>{if(st.page!=='cquote')return;const tr=e.target.closest('[data-cqsel]');if(tr&&!e.target.closest('button')){cqOpen(tr.dataset.cqsel);return}
  const t=e.target.closest('button');if(!t||t.disabled)return;const d=t.dataset;
  if(d.cqmode){CQ.mode=d.cqmode;render();return}
  if(d.cqdate){if(d.cqdate==='custom'){CQ.preset='custom';render();return}cqPreset(d.cqdate);cqLoad();return}
  if(d.cqbiz){CQ.biz=d.cqbiz;CQ.typeCosts=CQ.refCosts=null;NQ.dataKey='';NQ.data=null;cqLoad();return}
  if(d.cqsort){CQ.desc=CQ.sort===d.cqsort?!CQ.desc:true;CQ.sort=d.cqsort;render();return}
  if(d.cqfilter){CQ.filter=d.cqfilter;render();return}
  if(d.cqperiod!==undefined){CQ.period=+d.cqperiod;CQ.edits={};for(const x of [CQ.costs,CQ.typeCosts,CQ.refCosts,CQ.allCosts])if(x)x.cells=null;render();return}
  if(d.cqpolicy){CQ.policy=d.cqpolicy;render();cqPolicyData();return}
  if(d.cqmark){CQ.markMode=d.cqmark;render();return}
  if(d.cqtarget){CQ.target=d.cqtarget;if(CQ.target==='new'&&CQ.policy==='own')CQ.policy='type';CQ.edits={};render();cqPolicyData();return}
  if(d.cqmix){CQ.mix=d.cqmix;CQ.edits={};render();cqPolicyData();return}
  if(t.hasAttribute('data-cqfill')){const tb=cqTable(),e2=tb&&cqEstimate(tb);if(e2)for(const r of e2.rows)if(r.sug!=null)CQ.edits[r.key]=Math.round(r.sug*100)/100;render();return}
  if(t.hasAttribute('data-cqclear')){CQ.edits={};render();return}
  if(t.hasAttribute('data-cqexport')){cqExport();return}
  if(t.hasAttribute('data-cqsave')){cqSaveDraft();return}
  if(d.cqdraft){cqOpenDraft(d.cqdraft);return}
  if(d.cqdraftdel){if(confirm('删除这个报价草稿？'))cqDeleteDraft(d.cqdraftdel);return}
  if(t.hasAttribute('data-cqreload')){CQ.status=null;CQ.error=null;cqLoad();return}
});
let cqTimer=null;
document.addEventListener('input',e=>{if(st.page!=='cquote'||e.isComposing)return;const t=e.target;
  if(t.id==='cqQ'){clearTimeout(cqTimer);cqTimer=setTimeout(()=>{CQ.q=t.value;const pos=t.selectionStart;render();const n=$('#cqQ');if(n){n.focus();n.setSelectionRange(pos,pos)}},250);return}
  if(t.classList.contains('cq-edit')){CQ.edits[t.dataset.cqkey]=t.value;return}
  if(t.id==='cqDraftTitle'){CQ.draftTitle=t.value;return}});
document.addEventListener('change',e=>{if(st.page!=='cquote')return;const t=e.target;
  if(t.classList.contains('cq-edit')){CQ.edits[t.dataset.cqkey]=t.value;render();return}
  if(t.id==='cqMark'){CQ.markVal=+t.value||0;render();return}
  if(t.id==='cqNewDaily'){CQ.newDaily=Math.max(1,+t.value||1);render();return}
  if(t.id==='cqNewName'){CQ.newName=t.value.trim();return}
  if(t.id==='cqManual'){CQ.manual=+t.value||0;render();return}
  if(t.id==='cqRound'){CQ.round=+t.value;render();return}
  if(t.id==='cqRef'){CQ.ref=t.value;CQ.refCosts=null;render();cqPolicyData();return}
  if(t.id==='cqFrom'||t.id==='cqTo'){const a=$('#cqFrom').value,b=$('#cqTo').value;if(!a||!b||a>b){toast('请选择完整日期范围');return}CQ.from=a;CQ.to=b;cqLoad()}});
document.addEventListener('compositionend',e=>{if(st.page==='cquote'&&e.target.id==='cqQ'){CQ.q=e.target.value;render()}});

// 从利润页带着日期与件范围跳到某客户的报价
async function cqFromProfit(l1){st.page='cquote';CQ.status=CQ.status||PF.status;CQ.from=PF.from;CQ.to=PF.to;CQ.biz=PF.biz==='all'?'own':PF.biz;CQ.preset='custom';CQ.sel=null;CQ.q='';
  window.scrollTo(0,0);await cqLoad();await cqOpen(l1)}
