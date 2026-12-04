'use strict';
// 客户报价：系统报价逐票核对实收、识别实际调价日并分时段、无对应系统报价的时段从实收反推；按分区 × 重量段测算成本与利润。
const CQ={status:null,from:null,to:null,preset:null,biz:'own',check:null,loading:false,error:null,q:'',sort:'n',desc:true,filter:'all',
  sel:null,cust:null,custLoading:false,period:0,costs:null,typeCosts:null,refCosts:null,policy:'own',ref:'',manual:-1,markMode:'profit',markVal:.2,round:.1,edits:{},seq:0};
const cqRate=(ok,n)=>n?ok/n:0;
function cqPreset(kind){const to=pfDay(CQ.status.to),from0=pfDay(CQ.status.from);let a,b;
  if(kind==='month'){a=new Date(Date.UTC(to.getUTCFullYear(),to.getUTCMonth(),1));b=to}
  else if(kind==='previous'){b=new Date(Date.UTC(to.getUTCFullYear(),to.getUTCMonth(),0));a=new Date(Date.UTC(b.getUTCFullYear(),b.getUTCMonth(),1))}
  else{b=to;a=new Date(to);a.setUTCDate(a.getUTCDate()-29)}
  if(a<from0)a=from0;CQ.preset=kind;CQ.from=pfIso(a);CQ.to=pfIso(b)}
async function cqLoad(){const g=++CQ.seq;CQ.loading=true;CQ.error=null;render();
  try{if(!CQ.status){CQ.status=await api('profit/status');if(!CQ.status.days)throw Error('尚无盈亏数据');cqPreset('previous')}
    const d=await api('cquote/check',{from:CQ.from,to:CQ.to,biz:CQ.biz});if(g!==CQ.seq)return;
    CQ.check={...d,rows:d.rows.map(r=>Object.fromEntries(d.cols.map((c,i)=>[c,r[i]])))};CQ.loading=false;render();if(CQ.sel)cqOpen(CQ.sel)}
  catch(e){if(g===CQ.seq){CQ.loading=false;CQ.error=e.message;render()}}}
async function cqOpen(l1){CQ.sel=l1;CQ.cust=null;CQ.costs=null;CQ.custLoading=true;CQ.period=0;CQ.edits={};render();
  try{const req={from:CQ.from,to:CQ.to,biz:CQ.biz,l1};const[cu,co]=await Promise.all([api('cquote/customer',req),api('cquote/costs',req)]);
    if(CQ.sel!==l1)return;CQ.cust=cu;CQ.costs=co;CQ.period=Math.max(0,cu.periods.length-1);CQ.custLoading=false;render();cqPolicyData()}
  catch(e){CQ.custLoading=false;CQ.cust={error:e.message};render()}}
async function cqPolicyData(){const row=CQ.check?.rows.find(r=>r.l1===CQ.sel);
  try{if(CQ.policy==='type'&&row&&CQ.typeCosts?.t!==row.t){CQ.typeCosts={...(await api('cquote/costs',{from:CQ.from,to:CQ.to,biz:CQ.biz,t:row.t})),t:row.t};render()}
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
    const a=cells.get(key)||{n:0,price:0,base:0,bb:0,zc:0,pol:0};for(const k of ['n','price','base','bb','zc','pol'])a[k]+=row[idx(k)]||0;cells.set(key,a)}
  return cells}
function cqPolicyOf(key,a){if(CQ.policy==='own')return a.pol/a.n;if(CQ.policy==='manual')return +CQ.manual||0;
  const src=CQ.policy==='type'?CQ.typeCosts:CQ.refCosts;if(!src?.cells)return null;const o=src.cells.get(key);return o&&o.n?o.pol/o.n:null}
function cqSuggest(cost){const v=CQ.markMode==='profit'?cost+(+CQ.markVal||0):cost*(1+(+CQ.markVal||0)/100);const r=+CQ.round||.01;return Math.ceil(v/r-1e-9)*r}
function cqEstimate(t){const costs=CQ.costs;if(!costs)return null;const cells=cqCells(t,costs);
  for(const src of [CQ.typeCosts,CQ.refCosts])if(src&&!src.cells)src.cells=cqCells(t,src);
  const pub=costs.pub||0,days=Math.max(1,(pfDay(CQ.cust.periods[CQ.period].to)-pfDay(CQ.cust.periods[CQ.period].from))/864e5+1),bands=cqBands(t),rows=[];
  t.zones.forEach((z,zi)=>{for(const b of [...bands.filter(b=>cqPriceOf(z,b)!=null),...(cqTail(z)?['tail']:[])]){const key=zi+'|'+(b==='tail'?'tail':cqBandKey(b)),a=cells.get(key);if(!a||!a.n)continue;
    const pol=cqPolicyOf(key,a),cur=b==='tail'?a.price/a.n:cqPriceOf(z,b),cost=pol==null?null:(a.base+a.bb+a.zc)/a.n+pol+pub;
    const edit=CQ.edits[key],sug=cost==null?null:cqSuggest(cost),neu=edit!=null&&edit!==''?+edit:cur;
    rows.push({key,zone:z.name,provs:z.provinces,band:b==='tail'?'续重段（平均）':cqBandLabel(b),n:a.n,cur,cost,pol,sug,neu,edited:edit!=null&&edit!==''})}});
  const tot=rows.reduce((s,r)=>({n:s.n+r.n,cur:s.cur+(r.cost==null?0:(r.cur-r.cost)*r.n),neu:s.neu+(r.cost==null?0:(r.neu-r.cost)*r.n),delta:s.delta+(r.neu-r.cur)*r.n}),{n:0,cur:0,neu:0,delta:0});
  return {rows,tot,days,pub}}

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
  ${t.zones.map(z=>`<tr><td>${esc(z.name)}${z.complex?' <span class="badge warn" title="系统报价有条件分支，这里只取第一条">复杂</span>':''}</td><td class="hint cq-prov"><div>${esc(z.provinces.join('、'))}</div></td>${bands.map(b=>{const v=cqPriceOf(z,b);return `<td class="num">${v==null?'<span class="hint">—</span>':v}</td>`}).join('')}<td class="hint">${cqFormula(cqTail(z))}</td></tr>`).join('')}</tbody></table></div>`}
function cqEstimatePanel(t){const e=cqEstimate(t);if(!e)return '<p class="hint" role="status">正在读取成本…</p>';
  const row=CQ.check?.rows.find(r=>r.l1===CQ.sel),others=(CQ.check?.rows||[]).filter(r=>r.l1&&r.l1!==CQ.sel).sort((a,b)=>b.n-a.n).slice(0,200);
  const ctl=`<div class="scope cq-ctl"><div class="field"><span class="lab">政策（每票补贴）</span><div class="seg">${[['own','本客户实际'],['type',`同类平均（${esc(row?.t||'')}）`],['ref','参考客户'],['manual','手工']].map(([k,v])=>`<button data-cqpolicy="${k}" aria-pressed="${CQ.policy===k}">${v}</button>`).join('')}</div>
     ${CQ.policy==='ref'?`<select id="cqRef" class="btn">${opt('',!CQ.ref,'选择参考客户')}${others.map(r=>opt(r.l1,CQ.ref===r.l1,r.l1)).join('')}</select>`:''}${CQ.policy==='manual'?`<label class="hint">每票 <input class="pf-in pf-num" id="cqManual" type="number" step="0.01" value="${CQ.manual}" style="width:80px"> 元（负数为补贴）</label>`:''}</div>
   <div class="field"><span class="lab">目标利润</span><div class="seg"><button data-cqmark="profit" aria-pressed="${CQ.markMode==='profit'}">每票加</button><button data-cqmark="pct" aria-pressed="${CQ.markMode==='pct'}">成本加成</button></div>
     <input class="pf-in pf-num" id="cqMark" type="number" step="0.01" value="${CQ.markVal}" style="width:80px"> ${CQ.markMode==='profit'?'元/票':'%'}</div>
   <div class="field"><span class="lab">建议价取整</span><select id="cqRound" class="btn">${[[.01,'0.01 元'],[.05,'0.05 元'],[.1,'0.1 元']].map(([v,l])=>opt(v,+CQ.round===v,l)).join('')}</select></div>
   <div class="field act-field">${btn('建议价填入新报价','data-cqfill')}${btn('清除改价','data-cqclear')}${btn('导出报价单','data-cqexport')}</div></div>`;
  const per=v=>v==null?'<span class="hint">—</span>':f3(v);
  return ctl+`<p class="hint">成本底线 = 出港实扣（或无账单件按总部口径）+ 面单成本 + 包月费（按票数）+ 政策 + 公共成本 ${f3(e.pub)} 元/票；重量为总部结算重量；本时段 ${Math.round(e.days)} 天。续重段按平均单价测算。</p>
  <div class="tw pf-scroll"><table class="list"><thead><tr><th>分区</th><th>重量段</th><th>票数</th><th>占比</th><th>当前价</th><th>单票政策</th><th>成本底线</th><th>当前单票利润</th><th>建议价</th><th>新报价</th><th>新单票利润</th><th>利润变化（本时段）</th></tr></thead><tbody>
  ${e.rows.map(r=>`<tr><td title="${esc(r.provs.join('、'))}">${esc(r.zone)}</td><td>${esc(r.band)}</td><td class="num">${int(r.n)}</td><td class="num">${pct(e.tot.n?r.n/e.tot.n:0)}</td><td class="num">${f3(r.cur)}</td><td class="num">${per(r.pol)}</td><td class="num">${per(r.cost)}</td>
   <td class="num ${r.cost!=null&&r.cur-r.cost<0?'up':''}">${r.cost==null?'—':f3(r.cur-r.cost)}</td><td class="num">${per(r.sug)}</td>
   <td><input class="pf-in pf-num cq-edit ${r.edited?'cq-edited':''}" data-cqkey="${esc(r.key)}" type="number" step="0.01" value="${r.edited?CQ.edits[r.key]:''}" placeholder="${f3(r.cur)}" style="width:80px"></td>
   <td class="num ${r.cost!=null&&r.neu-r.cost<0?'up':''}">${r.cost==null?'—':f3(r.neu-r.cost)}</td><td class="num ${r.neu-r.cur<0?'up':''}">${r.neu!==r.cur?int((r.neu-r.cur)*r.n):''}</td></tr>`).join('')}
  <tr class="pf-sum"><td colspan="2">合计</td><td class="num">${int(e.tot.n)}</td><td></td><td></td><td></td><td></td><td class="num">${int(e.tot.cur)}</td><td></td><td></td><td class="num">${int(e.tot.neu)}</td><td class="num">${e.tot.delta?int(e.tot.delta):''}</td></tr></tbody></table></div>
  <p class="hint">按本时段件量：当前利润 ${int(e.tot.cur)} 元，改价后 ${int(e.tot.neu)} 元；折合每月约 ${int(e.tot.delta/e.days*30)} 元变化（未考虑改价后件量变化）。</p>`}
function cqDetail(){const c=CQ.cust;
  if(CQ.custLoading||!c)return `<section class="panel"><p class="hint" role="status">正在分析 ${esc(CQ.sel)}…</p></section>`;
  if(c.error)return `<section class="panel" role="alert"><p>${esc(c.error)}</p></section>`;
  const t=cqTable();
  return `<section class="panel"><div class="panel-head"><h2>${esc(CQ.sel)} · 调价时段</h2><span class="hint">按天把实收与该客户每个系统报价版本逐票比对，吻合最多（≥ 90%）的版本就是当天实际执行的报价</span></div>${cqPeriods()}</section>
  <section class="panel"><div class="panel-head"><h2>价格表 · ${t?esc(t.name):'—'}</h2><span class="hint">${t?.src==='inferred'?`从实收反推：各省每个重量取票数最多的价格、断点投票、续重拟合，覆盖 ${pct(t.coverage)} 的票`:t?`系统报价 ${esc(t.begin)} ~ ${esc(t.end)}`:''}</span></div>${t?cqPriceTable(t):'<p class="hint">无价格表</p>'}</section>
  <section class="panel"><div class="panel-head"><h2>报价测算</h2><span class="hint">以上面的价格表为当前价；改「新报价」即时看利润</span></div>${t?cqEstimatePanel(t):''}</section>
  ${c.samples.length?`<section class="panel"><div class="panel-head"><h2>例外单（前 50）</h2><span class="hint">实收与当天生效的系统报价不一致</span></div><div class="tw pf-scroll" style="max-height:320px"><table class="list"><thead><tr><th>运单号</th><th>揽收日</th><th>省份</th><th>结算重量</th><th>实收</th><th>系统应收</th><th>结果</th></tr></thead><tbody>
   ${c.samples.map(s=>`<tr><td>${esc(s[0])}</td><td>${esc(s[1])}</td><td>${esc(s[2])}</td><td class="num">${s[3]}</td><td class="num">${f3(s[4])}</td><td class="num">${s[5]==null?'—':f3(s[5])}</td><td>${{over:'多收',under:'少收',none:'无报价'}[s[6]]||s[6]}</td></tr>`).join('')}</tbody></table></div></section>`:''}`}
function renderCQuote(){
  if(!CQ.status&&!CQ.loading&&!CQ.error){cqLoad();return}
  const head=cqScope();
  if(CQ.error){$('#app').innerHTML=head+`<section class="panel" role="alert"><h2>报价核对未完成</h2><p>${esc(CQ.error)}</p>${btn('重新读取','data-cqreload')}</section>`;return}
  if(!CQ.check){$('#app').innerHTML=head+'<section class="panel"><p class="hint" role="status">正在核对系统报价…</p></section>';return}
  $('#app').innerHTML=head+cqSummary(CQ.check.rows)+cqList()+(CQ.sel?cqDetail():'');
}
function cqExport(){const t=cqTable();if(!t)return;const e=cqEstimate(t),bands=cqBands(t),newOf=new Map((e?.rows||[]).map(r=>[r.key,r]));
  const rows=t.zones.map((z,zi)=>[z.name,z.provinces.join('、'),...bands.map(b=>{const r=newOf.get(zi+'|'+cqBandKey(b));const v=r?r.neu:cqPriceOf(z,b);return v==null?'':Math.round(v*100)/100}),
    (()=>{const tl=cqTail(z);return tl&&tl.base!=null?`${tl.lo}kg 以上：${tl.base} 元 + ${tl.perKg} 元/kg × ${tl.origin?`(重量−${tl.origin}kg)`:'重量'}（${tl.carry?`进位 ${tl.carry}kg`:'按实重'}）`:''})()]);
  pfDownload([{name:'报价单',headers:['分区','省份',...bands.map(cqBandLabel),'续重'],rows},{name:'说明',headers:['项目','内容'],rows:[['客户',CQ.sel],['依据',t.name],['重量','以总部结算重量为准'],['生成时间',new Date().toLocaleString('zh-CN')]]}],`报价单_${CQ.sel}.xlsx`)}

document.addEventListener('click',e=>{if(st.page!=='cquote')return;const tr=e.target.closest('[data-cqsel]');if(tr&&!e.target.closest('button')){cqOpen(tr.dataset.cqsel);return}
  const t=e.target.closest('button');if(!t||t.disabled)return;const d=t.dataset;
  if(d.cqdate){if(d.cqdate==='custom'){CQ.preset='custom';render();return}cqPreset(d.cqdate);cqLoad();return}
  if(d.cqbiz){CQ.biz=d.cqbiz;CQ.typeCosts=CQ.refCosts=null;cqLoad();return}
  if(d.cqsort){CQ.desc=CQ.sort===d.cqsort?!CQ.desc:true;CQ.sort=d.cqsort;render();return}
  if(d.cqfilter){CQ.filter=d.cqfilter;render();return}
  if(d.cqperiod!==undefined){CQ.period=+d.cqperiod;CQ.edits={};if(CQ.typeCosts)CQ.typeCosts.cells=null;if(CQ.refCosts)CQ.refCosts.cells=null;render();return}
  if(d.cqpolicy){CQ.policy=d.cqpolicy;render();cqPolicyData();return}
  if(d.cqmark){CQ.markMode=d.cqmark;render();return}
  if(t.hasAttribute('data-cqfill')){const tb=cqTable(),e2=tb&&cqEstimate(tb);if(e2)for(const r of e2.rows)if(r.sug!=null)CQ.edits[r.key]=Math.round(r.sug*100)/100;render();return}
  if(t.hasAttribute('data-cqclear')){CQ.edits={};render();return}
  if(t.hasAttribute('data-cqexport')){cqExport();return}
  if(t.hasAttribute('data-cqreload')){CQ.status=null;CQ.error=null;cqLoad();return}
});
let cqTimer=null;
document.addEventListener('input',e=>{if(st.page!=='cquote'||e.isComposing)return;const t=e.target;
  if(t.id==='cqQ'){clearTimeout(cqTimer);cqTimer=setTimeout(()=>{CQ.q=t.value;const pos=t.selectionStart;render();const n=$('#cqQ');if(n){n.focus();n.setSelectionRange(pos,pos)}},250);return}
  if(t.classList.contains('cq-edit')){CQ.edits[t.dataset.cqkey]=t.value;return}});
document.addEventListener('change',e=>{if(st.page!=='cquote')return;const t=e.target;
  if(t.classList.contains('cq-edit')){CQ.edits[t.dataset.cqkey]=t.value;render();return}
  if(t.id==='cqMark'){CQ.markVal=+t.value||0;render();return}
  if(t.id==='cqManual'){CQ.manual=+t.value||0;render();return}
  if(t.id==='cqRound'){CQ.round=+t.value;render();return}
  if(t.id==='cqRef'){CQ.ref=t.value;CQ.refCosts=null;render();cqPolicyData();return}
  if(t.id==='cqFrom'||t.id==='cqTo'){const a=$('#cqFrom').value,b=$('#cqTo').value;if(!a||!b||a>b){toast('请选择完整日期范围');return}CQ.from=a;CQ.to=b;cqLoad()}});
document.addEventListener('compositionend',e=>{if(st.page==='cquote'&&e.target.id==='cqQ'){CQ.q=e.target.value;render()}});
