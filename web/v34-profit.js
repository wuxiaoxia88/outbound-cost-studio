'use strict';
// 利润页：总部盈亏明细 ⨝ 出港账单的客户真实成本与利润。服务端给原始合计，包月费模式、公共成本、分级在本地换算。
const PF={status:null,from:null,to:null,preset:null,data:null,mx:null,sel:null,metric:'net',open:new Set(),sort:'net',desc:true,q:'',type:'',
  loading:false,mxLoading:false,error:null,seq:0,mxSeq:0,
  zc:'ticket',biz:'all',params:null,pubOpen:false,pubDraft:null,pubSaving:false,oldPub:0,tiers:'500,1000,3000,5000,10000',ptiers:'0,0.1,0.3',edges:'0.5,1,2,3,5,10'};
const PF_KEYS=['n','m','inc','base','otr','odp','owf','bb','zc','zf','pol','bfp','tfp','hq','wt','pub','op'];
// 公共成本存服务端（全站共用）；本机只记显示偏好。旧版本机的“公共成本 元/票”留作迁移提示。
try{const p=JSON.parse(localStorage.getItem('cost-studio-profit')||'{}');for(const k of ['zc','biz','tiers','ptiers','edges','metric'])if(p[k]!=null)PF[k]=p[k];PF.oldPub=+p.pub||0;
  if(!p.zl&&PF.biz==='nodirect')PF.biz='all'}catch{}   // v3.24.0 起直链件按结算金额计入，件范围默认改回「全部」
function pfRemember(){try{localStorage.setItem('cost-studio-profit',JSON.stringify({zl:1,zc:PF.zc,biz:PF.biz,tiers:PF.tiers,ptiers:PF.ptiers,edges:PF.edges,metric:PF.metric}))}catch{}}
const pfAdd=(a,r)=>{for(const k of PF_KEYS)a[k]=(a[k]||0)+(+r[k]||0);return a};
const pfZc=a=>PF.zc==='ticket'?a.zc:PF.zc==='flow'?a.zf:0;
// 真实成本 = 线上（系统）成本 + 线下操作成本 + 公共成本；毛利 = 收入 − 线上成本；纯利再扣线下操作和公共成本。
function pfCalc(a){const z=pfZc(a),sys=a.base+a.bb+z+a.pol,pub=a.pub||0,op=a.op||0,n=a.n||1,cost=sys+op+pub;
  return {...a,zcs:z,sys,pub,op,cost,gross:a.inc-sys,net:a.inc-cost,hqGross:a.inc-(a.hq-a.zc+z),
    inc1:a.inc/n,cost1:cost/n,pol1:a.pol/n,op1:op/n,net1:(a.inc-cost)/n,gap1:(sys-(a.hq-a.zc+z))/n}}
const pfCuts=s=>String(s).split(/[,，\s]+/).map(Number).filter(x=>Number.isFinite(x)).sort((a,b)=>a-b);
function pfTier(d,c){if(!c.length)return '全部';for(let i=0;i<c.length;i++)if(d<=c[i])return `${i?c[i-1]:0}~${c[i]}`;return `>${c[c.length-1]}`}
function pfTierOrder(c){return c.length?[...c.map((x,i)=>`${i?c[i-1]:0}~${x}`),`>${c[c.length-1]}`]:['全部']}
function pfPTier(v,c){if(!c.length)return '全部';if(v<c[0])return `亏损 <${c[0]}`;for(let i=1;i<c.length;i++)if(v<c[i])return `${c[i-1]}~${c[i]}`;return `≥${c[c.length-1]}`}
function pfPTierOrder(c){return c.length?[`亏损 <${c[0]}`,...c.slice(1).map((x,i)=>`${c[i]}~${x}`),`≥${c[c.length-1]}`]:['全部']}
const pfCls=v=>v<0?'up':'down';   // 亏损红、盈利绿（沿用成本页 up=红 down=绿）
const f3=v=>fmt(v,3);
const pfIso=d=>d.toISOString().slice(0,10);
const pfDay=s=>new Date(s+'T00:00:00Z');
function pfPreset(kind){const to=pfDay(PF.status.to),from0=pfDay(PF.status.from);let a,b;
  if(kind==='month'){a=new Date(Date.UTC(to.getUTCFullYear(),to.getUTCMonth(),1));b=to}
  else if(kind==='previous'){b=new Date(Date.UTC(to.getUTCFullYear(),to.getUTCMonth(),0));a=new Date(Date.UTC(b.getUTCFullYear(),b.getUTCMonth(),1))}
  else {b=to;a=new Date(to);a.setUTCDate(a.getUTCDate()-29)}
  if(a<from0)a=from0;PF.preset=kind;PF.from=pfIso(a);PF.to=pfIso(b)}
function pfDefaultPreset(){const to=pfDay(PF.status.to),next=new Date(to);next.setUTCDate(next.getUTCDate()+1);pfPreset(next.getUTCDate()===1?'month':'previous')}
function pfPolicyPending(){if(!PF.to)return false;const t=pfDay(PF.to),due=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,11));return new Date()<due}

async function pfLoad(){const g=++PF.seq;PF.loading=true;PF.error=null;render();
  try{if(!PF.params)PF.params=await api('profit/params');
    if(!PF.status){PF.status=await api('profit/status');if(!PF.status.days)throw Error('尚无盈亏数据，请先同步盈亏明细');pfDefaultPreset()}
    const d=await api('profit/customers',{from:PF.from,to:PF.to,biz:PF.biz});if(g!==PF.seq)return;
    PF.data={...d,rows:d.rows.map(r=>Object.fromEntries(d.cols.map((c,i)=>[c,r[i]])))};PF.loading=false;render();pfLoadMatrix();pfLoadPolicy();rcLoad();if(PFP.name)pfpLoad()}
  catch(e){if(g!==PF.seq)return;PF.loading=false;PF.error=e.message;render()}}
async function pfLoadPolicy(){if(PF.policy)return;try{PF.policy=await api('policy/status');pfRefresh()}catch(e){PF.policy={error:e.message}}}
// 政策进度：普惠档位、按基数奖罚、闲置费指标、到期与变化提醒，以及新增一票的边际政策。
function pfPolicy(){const s=PF.policy;if(!s)return '';
  if(s.error)return `<section class="panel"><p class="hint">政策进度未读取：${esc(s.error)}</p></section>`;
  const unp=(s.unpriced||[]).map(u=>`<li class="up">⚠ 未设价格：${u.name?`结算对象 <button class="linkish" data-pfprof="${esc(u.name)}">${esc(u.name)}</button> · 面单账号 ${esc(u.account||'（空）')}`:'无结算对象的件'}，${esc(u.from.slice(5))}~${esc(u.to.slice(5))} 有 ${int(u.zero).toLocaleString()} 票收入为 0（占 ${Math.round(u.zero/u.n*100)}%），已扣中转派费 ${Math.round(u.fee).toLocaleString()} 元，请核对客户价格或结算对象</li>`);
  const watch=[...unp,...(s.watch||[]).map(w=>`<li class="up">⚠ 客户 <button class="linkish" data-pfprof="${esc(w.name)}">${esc(w.name)}</button>（日均 ${int(w.daily)} 票）：${esc(w.reasons.join('；'))}</li>`)];
  if(!s.rules)return `<section class="panel pf-policy"><div class="panel-head"><h2>政策进度</h2></div><p class="hint">尚未导入网点政策手册（在 232 上运行 scripts/policy_import.py 手册.xlsx）。</p>${watch.length?`<ul class="pf-pl">${watch.join('')}</ul>`:''}</section>`;
  const p=s.progress||{},m=s.marginal,lines=[];
  if(p.puhui){const x=p.puhui;lines.push(`<li>普惠：${esc(x.day)} ${int(x.tickets)} 票，档位 ${esc(x.tier)}，${f3(x.rate)} 元/票${x.gap?`；再多 ${int(x.gap)} 票升档（${f3(x.nextRate)}）`:''}</li>`)}
  for(const b of p.bases||[])lines.push(`<li>${esc(b.seg)}：本月 ${int(b.mtd)} 票，进度基数 ${int(b.mtdBase)}（月基数 ${int(b.monthBase)}），已得 <b>${signed(b.value)}</b> 元，预计全月 ${signed(b.projected)} 元</li>`);
  for(const i of p.idle||[])lines.push(i.shortfall>0?`<li class="up">⚠ 闲置费：指标 ${int(i.target)}，按日均 ${int(i.avgDaily)} 预计差 ${int(i.shortfall)} 票，罚约 <b>${int(i.penalty)}</b> 元${i.needDaily?`；剩余每天需 ${int(i.needDaily)} 票`:''}</li>`:`<li class="down">闲置费：预计达标（指标 ${int(i.target)}）</li>`);
  for(const e of p.ending||[])lines.push(`<li class="up">⚠ ${esc(e.end)} 到期 ${e.names.length} 项政策：${esc(e.names.join('、'))}，请提前续办</li>`);
  for(const a of s.alerts||[])lines.push(`<li class="up">⚠ ${esc(a.day)} ${esc(a.text)}</li>`);
  lines.push(...watch);
  const mt=m?`<table class="list"><thead><tr><th>新增一票（重量 ≤）</th><th>政策合计</th><th>构成</th></tr></thead><tbody>${m.bands.map(b=>`<tr><td class="num">${b.w} kg</td><td class="num">${f3(b.total)}</td><td class="hint">${b.parts.map(x=>`${esc(x.name.replace(/^26年|政策$/g,''))} ${signed(x.amount)}`).join('；')}</td></tr>`).join('')}</tbody></table>
   <p class="hint">按 ${int(m.dailyTickets)} 票/天的普惠档位；正数为补贴，不含一客一价（需申请）。${m.idleExtra?`本月闲置费未达标时，新增一票还可少罚 ${f3(m.idleExtra)} 元。`:''}</p>`:'';
  return `<section class="panel pf-policy"><div class="panel-head"><h2>政策进度 · ${esc(p.month||'')}</h2><span class="hint">截至 ${esc(p.asOf||'')} · ${esc(p.basis||'')} · 手册 ${esc(s.rules.source||'')}（${esc(String(s.rules.imported||'').slice(0,10))} 导入）</span></div>
   <ul class="pf-pl">${lines.join('')||'<li class="hint">暂无</li>'}</ul>${mt}</section>`}
async function pfLoadMatrix(){const g=++PF.mxSeq;PF.mxLoading=true;
  const req={from:PF.from,to:PF.to,biz:PF.biz,edges:pfCuts(PF.edges).filter(x=>x>0)};if(PF.sel)req.l1=PF.sel;else if(PF.type)req.t=PF.type;
  try{const m=await api('profit/matrix',req);if(g!==PF.mxSeq)return;PF.mx={...m,rows:m.rows.map(r=>Object.fromEntries(m.cols.map((c,i)=>[c,r[i]])))}}
  catch(e){if(g===PF.mxSeq)PF.mx={error:e.message}}
  if(g===PF.mxSeq){PF.mxLoading=false;pfRefresh()}}

function renderProfit(){
  if(!PF.status&&!PF.loading&&!PF.error){pfLoad();return}
  const head=pfScope();
  if(PF.error){$('#app').innerHTML=head+`<section class="panel" role="alert"><h2>利润数据未读取</h2><p>${esc(PF.error)}</p>${btn('重新读取','data-pfreload')}</section>`;return}
  if(!PF.data){$('#app').innerHTML=head+'<section class="panel"><p class="hint" role="status">正在读取盈亏数据…</p></section>';return}
  $('#app').innerHTML=head+(PF.pubOpen?pfPubEditor():'')+`<div id="pfBody" class="pf-body">${pfBodyHtml()}</div>`;
}
const pfMatch=(r,q)=>!q||[r.l1,r.l2,r.l3].some(x=>(x||'').toLowerCase().includes(q));
function pfBodyHtml(){
  if(PFP.name)return pfpHtml();
  const q=PF.q.trim().toLowerCase(),list=PF.data.rows.filter(r=>(!PF.type||r.t===PF.type)&&pfMatch(r,q));
  const days=PF.data.days||1,all=pfCalc(list.reduce(pfAdd,{}));
  const L1=new Map();for(const r of list){const a=L1.get(r.l1)||{key:r.l1,t:r.t};pfAdd(a,r);L1.set(r.l1,a)}
  const cust=[...L1.values()].map(a=>({...pfCalc(a),key:a.key,t:a.t,day:a.n/days}));
  return pfNotes(all)+pfPolicy()+rcPanel()+pfKpis(all,days)+`<section class="pf-grid">${pfTierPanel(cust,all)}${pfMix(list)}</section>`+pfCustomers(list,cust,days)+pfMatrix();
}
// 只重画结果区：筛选栏（含正在输入的搜索框）保持不动，避免打断中文输入法。
function pfRefresh(){const b=document.getElementById('pfBody');if(!b||!PF.data){render();return}
  const a=document.activeElement,id=b.contains(a)?a.id:null,pos=id?a.selectionStart:null;b.innerHTML=pfBodyHtml();
  if(id){const n=document.getElementById(id);if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch{}}}}
// 搜索下拉：结算对象 / 主客户 / 面单账号，按“开头匹配优先、票数多优先”排序。
function pfSuggest(text){const q=text.trim().toLowerCase(),box=document.getElementById('pfSug');if(!box)return;
  if(!q||!PF.data){box.hidden=true;box.innerHTML='';$('#pfQ')?.setAttribute('aria-expanded','false');return}
  const m=new Map();
  for(const r of PF.data.rows){if(PF.type&&r.t!==PF.type)continue;
    for(const [lv,name,label] of [[1,r.l1,'结算对象'],[2,r.l2,'主客户'],[3,r.l3,'面单账号']]){if(!name||!name.toLowerCase().includes(q))continue;
      const k=lv+'|'+r.l1+'|'+(lv>1?r.l2:'')+'|'+(lv>2?name:'');const x=m.get(k)||{lv,name,label,l1:r.l1,l2:r.l2,n:0};x.n+=r.n;m.set(k,x)}}
  const items=[...m.values()].sort((a,b)=>(b.name.toLowerCase().startsWith(q)-a.name.toLowerCase().startsWith(q))||(a.lv-b.lv)||(b.n-a.n)).slice(0,12);
  PF.sug=items;PF.sugAt=-1;
  box.innerHTML=items.length?items.map((x,i)=>`<div class="pf-opt" role="option" id="pfOpt${i}" data-pfpick="${i}"><b>${esc(x.name)}</b><span class="hint">${x.label}${x.lv>1?' · '+esc(x.l1):''} · ${int(x.n)} 票</span></div>`).join(''):'<div class="pf-opt hint">没有匹配的客户</div>';
  box.hidden=false;$('#pfQ')?.setAttribute('aria-expanded','true')}
function pfPick(i){const x=PF.sug?.[i];if(!x)return;
  PF.q=x.name;PF.sel=x.l1;PF.open.add('1|'+x.l1);if(x.lv===3)PF.open.add('1|'+x.l1+'|'+(x.l2||''));
  render();pfLoadMatrix()}
// ---------- 公共成本参数编辑 ----------
const PF_BIZ=[['all','全部','总部盈亏明细的全部件'],['nodirect','不含直链件','去掉集团直链件、散件直链件（收入按直链结算同步的网点金额）'],['own','只看本网点的件','与平台「结算对象毛利」同口径']];
const pfBizLabel=()=>PF_BIZ.find(x=>x[0]===PF.biz)?.[1]||'全部';
const pfPubItems=()=>PF.params?.items||[];
const PF_KIND={op:'线下操作成本',pub:'公共成本'};
function pfPubLabel(){if(!pfPubItems().some(i=>i.enabled))return PF.params?'未设置 · 添加':'读取中';
  if(!PF.data)return '编辑';const a=PF.data.rows.reduce(pfAdd,{});return `操作 ${f3(a.n?a.op/a.n:0)} · 公共 ${f3(a.n?a.pub/a.n:0)} 元/票 · 编辑`}
const pfNewItem=(name='',mode='ticket',amount=0,kind='pub')=>({id:'i'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),name,kind,mode,amount,enabled:true,start:null,end:null,note:'',skipDirect:false});
function pfPubEditor(){const d=PF.pubDraft,p=PF.params||{};
  const row=(x,i)=>`<tr data-pfi="${i}"><td><input type="checkbox" class="pfp" data-k="enabled" ${x.enabled?'checked':''} aria-label="启用"></td>
   <td><select class="btn pfp" data-k="kind" aria-label="类别">${opt('op',x.kind==='op','线下操作成本')}${opt('pub',(x.kind||'pub')==='pub','公共成本')}</select></td>
   <td><input class="pf-in pfp" data-k="name" value="${esc(x.name)}" placeholder="如 操作成本、房租、人工" style="width:150px"></td>
   <td><select class="btn pfp" data-k="mode">${opt('ticket',x.mode==='ticket','元/票')}${opt('month',x.mode==='month','每月固定额（元）')}</select></td>
   <td><input class="pf-in pf-num pfp" data-k="amount" type="number" step="0.01" min="0" value="${x.amount}" style="width:110px"></td>
   <td><input class="pf-in pfp" data-k="start" type="month" value="${x.start||''}"></td><td><input class="pf-in pfp" data-k="end" type="month" value="${x.end||''}"></td>
   <td>${x.kind==='op'&&x.mode==='ticket'?`<input type="checkbox" class="pfp" data-k="skipDirect" ${x.skipDirect?'checked':''} aria-label="直链件不计" title="直链件（字节逆向等）的业务员部分由总部直付，网点不付这一项">`:''}</td>
   <td><input class="pf-in pfp" data-k="note" value="${esc(x.note||'')}" style="width:140px"></td><td>${btn('删除','data-pfpdel="'+i+'"')}</td></tr>`;
  const line=(label,r)=>Object.entries(r||{}).filter(([,x])=>x.rate).map(([ym,x])=>`${label} ${ym}：元/票项 ${f3(x.ticket)}${x.fixed?` + 固定额 ${int(x.fixed)} 元 × ${x.days} 天/当月天数 ÷ ${int(x.n)} 票`:''} = <b>${f3(x.rate)}</b> 元/票${x.skip?`（直链件少 ${f3(x.skip)}）`:''}`);
  const rates=[...line('线下操作成本',PF.data?.opRates),...line('公共成本',PF.data?.pubRates)].join('<br>');
  return `<section class="panel pf-pub" aria-label="线下操作成本与公共成本设置"><div class="panel-head"><h2>线下操作成本与公共成本</h2><span class="hint">保存后所有人看到同一组参数${p.updated?` · 最近修改 ${esc(p.updated.replace('T',' ').slice(0,16))}`:''}</span></div>
   ${PF.oldPub&&!pfPubItems().length?`<p class="hint">本机旧版设置过公共成本 ${PF.oldPub} 元/票，已预填为第一项，保存后生效。</p>`:''}
   <div class="tw"><table class="list"><thead><tr><th>启用</th><th>类别</th><th>项目</th><th>计算方式</th><th>金额</th><th>开始月份</th><th>结束月份</th><th>直链件不计</th><th>备注</th><th></th></tr></thead><tbody>${d.map(row).join('')||'<tr><td colspan="10" class="hint">还没有项目</td></tr>'}</tbody></table></div>
   <p class="hint">线下操作成本默认综合 0.3 元/票（取件、操作、客服、建包等），可改金额、按月份分段或停用。元/票：每票直接加。每月固定额：按该月已有数据的天数折算后，平摊到网点该月全部票数（含所有结算对象）。开始、结束月份留空表示一直有效。「直链件不计」：集团直链件、散件直链件的业务员部分由总部直接付，网点不付取件外包，勾选的元/票项目不算在直链件上（得物件照算）。</p>
   ${rates?`<p class="hint">当前日期范围：<br>${rates}</p>`:''}
   <div class="pf-pub-act">${btn('添加项目','data-pfpadd')}<button class="btn primary" data-pfpsave ${PF.pubSaving?'disabled':''}>${PF.pubSaving?'正在保存…':'保存'}</button>${btn('取消','data-pfpub')}</div></section>`}
function pfPubToggle(){PF.pubOpen=!PF.pubOpen;
  if(PF.pubOpen){PF.pubDraft=structuredClone(pfPubItems());if(!PF.pubDraft.length&&PF.oldPub)PF.pubDraft.push(pfNewItem('公共成本','ticket',PF.oldPub))}
  render()}
async function pfPubSave(){const items=PF.pubDraft.map(x=>({...x,name:x.name.trim(),amount:+x.amount,start:x.start||null,end:x.end||null}));
  const bad=items.find(x=>!x.name||!(x.amount>=0)||(x.start&&x.end&&x.end<x.start));
  if(bad){toast(!bad.name?'每个项目都要填名称':!(bad.amount>=0)?`「${bad.name}」金额须为非负数`:`「${bad.name}」结束月份早于开始月份`);return}
  PF.pubSaving=true;render();
  try{PF.params=await api('profit/params',{items,expectedVersion:PF.params?.version??0});PF.pubOpen=false;PF.pubSaving=false;
    if(PF.oldPub){PF.oldPub=0;pfRemember()}toast('线下操作成本与公共成本已保存，全站生效');pfLoad()}
  catch(e){PF.pubSaving=false;render();toast(e.message)}}
document.addEventListener('change',e=>{if(st.page!=='profit'||!e.target.classList.contains('pfp'))return;const t=e.target,i=+t.closest('[data-pfi]').dataset.pfi,x=PF.pubDraft[i];
  x[t.dataset.k]=t.type==='checkbox'?t.checked:t.value});
function pfScope(){const s=PF.status,types=PF.data?[...new Set(PF.data.rows.map(r=>r.t))].filter(Boolean):[];
  return `<section class="panel pf-scope"><div class="scope">
  <div class="field"><span class="lab">日期（揽收）${s?` · 已有 ${esc(s.from)} 至 ${esc(s.to)}`:''}</span><div class="seg">${[['month','本月'],['previous','上月'],['days30','近 30 天'],['custom','自定义']].map(([k,v])=>`<button data-pfdate="${k}" aria-pressed="${PF.preset===k}" ${s?'':'disabled'}>${v}</button>`).join('')}</div>
   ${PF.preset==='custom'?`<div class="date-fields"><label>开始 <input type="date" id="pfFrom" value="${PF.from||''}" min="${s?.from||''}" max="${s?.to||''}"></label><label>结束 <input type="date" id="pfTo" value="${PF.to||''}" min="${s?.from||''}" max="${s?.to||''}"></label></div>`:''}</div>
  <div class="field"><span class="lab">件范围</span><div class="seg">${PF_BIZ.map(([k,v,t])=>`<button data-pfbiz="${k}" aria-pressed="${PF.biz===k}" title="${t}">${v}</button>`).join('')}</div></div>
  <div class="field"><span class="lab">包月费分摊</span><div class="seg">${[['ticket','按票数'],['flow','按流向重量段'],['none','不分摊']].map(([k,v])=>`<button data-pfzc="${k}" aria-pressed="${PF.zc===k}">${v}</button>`).join('')}</div></div>
  <div class="field"><span class="lab">线下操作 / 公共成本（全站共用）</span>${btn(pfPubLabel(),'data-pfpub aria-expanded="'+PF.pubOpen+'"')}</div>
  <div class="field"><span class="lab">结算对象类型</span><select id="pfType" class="btn">${opt('',!PF.type,'全部类型')}${types.map(t=>opt(t,PF.type===t,t)).join('')}</select></div>
  <div class="field"><span class="lab">搜索客户</span><div class="pf-combo"><input class="pf-in" id="pfQ" style="width:240px" value="${esc(PF.q)}" placeholder="输入结算对象 / 主客户 / 面单账号" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="pfSug" aria-autocomplete="list">${PF.q?'<button class="pf-clear" data-pfclear aria-label="清除搜索">×</button>':''}<div id="pfSug" class="pf-sug" role="listbox" hidden></div></div></div>
  <div class="field act-field">${btn('导出 Excel','data-pfexport '+(PF.data?'':'disabled'))}</div>
  <span role="status" class="hint" style="margin-left:auto">${PF.loading?'正在更新…':PF.data?`${esc(PF.data.from||PF.from)} 至 ${esc(PF.data.to||PF.to)} · ${PF.data.days} 天`:''}</span></div></section>`}
function pfNotes(all){const s=PF.status,sync=s?.sync||{};
  return `<section class="panel pf-note"><p><b>真实成本</b> = 出港账单实扣（中转费合计 + 派费合计）+ 面单成本（0.95 + 面单加价 0.1，只计一次）+ 包月费 + 政策（总部实际值，负数为补贴）+ 线下操作成本 + 公共成本。毛利只扣线上成本，纯利再扣线下操作成本和公共成本。无出港账单的件中转、派费用总部口径；退件、拦截等增值费代收代付，不计入。得物品牌直发（非关系网点的件）收入按直链结算同步的逐票结算金额（没有的按总部结算标准，省份 × 重量段）；成本和普通件一样：出港中转、派费、面单 0.1、包月费、政策返利、线下操作（含取件）和公共成本都照算。集团直链件、散件直链件收入 = 直链结算同步的网点结算金额（已结算用实际，未结算用预估，查不到的按平均估算），下级网点揽的件金额转给下级网点，不计取件外包。</p>
  <p class="hint">盈亏数据按总部 T-3 周期同步${sync.finished?`，最近一次 ${esc(String(sync.finished).slice(0,16).replace('T',' '))}`:''}${s?.zl?` · 直链结算${s.zl.status==='failed'?' <span class="badge warn">最近一次同步失败</span>':''} 最近同步 ${esc(String(s.zl.finished||'').slice(0,16).replace('T',' '))}`:' · 直链结算尚未同步（直链件按平均估算）'}${s?.stale?` · ${s.stale} 天待重算 ${btn('立即重算','data-pfrefresh')}`:''}${pfPolicyPending()?' · <span class="badge warn">所选月份政策未回算</span> 部分政策日结 90%，次月 10 日左右回算补齐':''}${all.n&&all.m<all.n?` · ${int(all.n-all.m)} 票无出港账单（按总部口径）`:''}${PF.data?.biz?.length?` · 件类型：${PF.data.biz.map(([k,n])=>esc(k||'（空）')+' '+int(n)).join('、')}${PF.biz!=='all'?`（当前：${pfBizLabel()}）`:''}`:''}</p></section>`}
function pfKpis(a,days){const per=v=>a.n?v/a.n:0,k=(label,v,sub,cls='')=>`<div class="kpi"><span class="k">${label}</span><span class="v num ${cls}">${v}</span><span class="s">${sub}</span></div>`;
  return `<section class="kpis pf-kpis">${k('票数',int(a.n),'日均 '+int(a.n/days))}${k('收入（不含增值）',int(a.inc),'单票 '+f3(per(a.inc)))}${k('真实成本',int(a.cost),'单票 '+f3(per(a.cost)))}${k('其中政策补贴',int(a.pol),'单票 '+f3(per(a.pol)))}
  ${k('毛利',int(a.gross),'单票 '+f3(per(a.gross)),pfCls(a.gross))}${k('纯利（扣线下操作、公共成本）',int(a.net),'单票 '+f3(per(a.net)),pfCls(a.net))}${k('总部口径毛利',int(a.hqGross),'真实比总部 '+signed(per(a.gross-a.hqGross)))}${k('有出港账单',pct(a.n?a.m/a.n:0),int(a.n-a.m)+' 票用总部口径')}</section>`}
function pfTierPanel(cust,all){const c=pfCuts(PF.tiers),pc=pfCuts(PF.ptiers);
  const table=(groups,order,label)=>`<table class="list"><thead><tr><th>${label}</th><th>客户数</th><th>票数</th><th>占比</th><th>单票成本</th><th>单票纯利</th><th>纯利</th></tr></thead><tbody>${order.filter(k=>groups.has(k)).map(k=>{const g=groups.get(k),x=pfCalc(g);return `<tr><td><span class="badge">${esc(k)}</span></td><td class="num">${g.c}</td><td class="num">${int(x.n)}</td><td class="num">${pct(all.n?x.n/all.n:0)}</td><td class="num">${f3(x.cost1)}</td><td class="num ${pfCls(x.net)}">${f3(x.net1)}</td><td class="num ${pfCls(x.net)}">${int(x.net)}</td></tr>`}).join('')}</tbody></table>`;
  const grp=fn=>{const m=new Map();for(const x of cust){const k=fn(x);const g=m.get(k)||{c:0};g.c++;pfAdd(g,x);m.set(k,g)}return m};
  return `<div class="panel"><div class="panel-head"><h2>客户分级</h2><span class="hint">按结算对象；档位可改</span></div>
   <div class="pf-tierin"><label>规模（日均票）<input class="pf-in" id="pfTiers" value="${esc(PF.tiers)}"></label></div>${table(grp(x=>pfTier(x.day,c)),pfTierOrder(c),'日均票量')}
   <div class="pf-tierin"><label>利润（单票纯利，元）<input class="pf-in" id="pfPTiers" value="${esc(PF.ptiers)}"></label></div>${table(grp(x=>pfPTier(x.net1,pc)),pfPTierOrder(pc),'单票纯利')}</div>`}
function pfMix(list){const rows=PF.sel?list.filter(r=>r.l1===PF.sel):list,a=pfCalc(rows.reduce(pfAdd,{})),n=a.n||1;
  const unm=a.base-((a.otr||0)+(a.odp||0));
  const parts=[['出港中转费',a.otr],['出港派费',a.odp],['无账单件 中转+派费',unm],['面单成本（含面单加价 0.1）',a.bb],['包月费',a.zcs],['面单政策',a.bfp],['中转及其他政策',a.pol-a.bfp],['线下操作成本',a.op],['公共成本',a.pub]];
  const mx=Math.max(...parts.map(p=>Math.abs((p[1]||0)/n)),.01);
  return `<div class="panel"><div class="panel-head"><h2>单票成本构成</h2><span class="hint">${esc(PF.sel||'当前筛选全部客户')}${PF.sel?' '+btn('看全部','data-pfsel=""'):''}</span></div>
  <table class="list pf-mix"><tbody>${parts.map(([l,v])=>{const p=(v||0)/n;return `<tr><td>${l}</td><td style="width:45%"><i class="pf-bar ${p<0?'neg':''}" style="width:${Math.abs(p)/mx*100}%"></i></td><td class="num">${f3(p)}</td></tr>`}).join('')}
  <tr class="pf-sum"><td>单票真实成本</td><td></td><td class="num">${f3(a.cost1)}</td></tr><tr><td>单票收入</td><td></td><td class="num">${f3(a.inc1)}</td></tr><tr class="pf-sum"><td>单票纯利</td><td></td><td class="num ${pfCls(a.net)}">${f3(a.net1)}</td></tr></tbody></table></div>`}
function pfCustomers(list,cust,days){const c=pfCuts(PF.tiers);
  const cols=[['name','客户'],['t','类型'],['day','日均票'],['tier','规模'],['inc1','单票收入'],['cost1','单票真实成本'],['pol1','单票政策'],['net1','单票纯利'],['net','纯利'],['gap1','较总部单票成本']];
  const sorter=(a,b)=>{const k=PF.sort==='name'?'key':PF.sort==='tier'?'day':PF.sort;const x=a[k],y=b[k];return (typeof x==='string'?String(x).localeCompare(y,'zh'):(x||0)-(y||0))*(PF.desc?-1:1)};
  const sub=(rows,key)=>{const m=new Map();for(const r of rows){const k=r[key]||'';const a=m.get(k)||{key:k};pfAdd(a,r);m.set(k,a)}return [...m.values()].map(a=>({...pfCalc(a),key:a.key,day:a.n/days}))};
  const line=(x,lv,id,kids)=>`<tr class="pf-l${lv} ${lv===1&&PF.sel===x.key?'pf-on':''}"><td>${kids?`<button class="pf-tog" data-pfopen="${esc(id)}" aria-expanded="${PF.open.has(id)}" aria-label="展开">${PF.open.has(id)?'▾':'▸'}</button>`:'<span class="pf-tog"></span>'}${lv===1?`<button class="linkish" data-pfsel="${esc(x.key)}">${esc(x.key||'（空）')}</button>${x.key?` <button class="linkish hint" data-pfprof="${esc(x.key)}" title="看该客户的重量、流向、成本拆解和报价建议">画像 ›</button> <button class="linkish hint" data-pfquote="${esc(x.key)}" title="看该客户的报价核对与测算">报价 ›</button>`:''}`:esc(x.key||'（空）')}</td><td>${lv===1?esc(x.t||''):''}</td><td class="num">${int(x.day)}</td><td>${lv===1?`<span class="badge">${esc(pfTier(x.day,c))}</span>`:''}</td><td class="num">${f3(x.inc1)}</td><td class="num">${f3(x.cost1)}</td><td class="num">${f3(x.pol1)}</td><td class="num ${pfCls(x.net1)}">${f3(x.net1)}</td><td class="num ${pfCls(x.net)}">${int(x.net)}</td><td class="num ${x.gap1>0.005?'up':x.gap1<-0.005?'down':''}">${signed(x.gap1)}</td></tr>`;
  let body='';
  for(const x of cust.slice().sort(sorter)){const rows=list.filter(r=>r.l1===x.key),id='1|'+x.key;body+=line(x,1,id,true);
    if(PF.open.has(id))for(const y of sub(rows,'l2').sort(sorter)){const id2=id+'|'+y.key;body+=line(y,2,id2,true);
      if(PF.open.has(id2))for(const z of sub(rows.filter(r=>(r.l2||'')===y.key),'l3').sort(sorter))body+=line(z,3,'',false)}}
  return `<section class="panel"><div class="panel-head"><h2>客户真实利润</h2><span class="hint">结算对象 → 主客户 → 面单账号；▸ 展开，点结算对象看成本构成和流向 × 重量段；较总部单票成本 = 线上成本（不含线下操作、公共成本）− 总部口径成本</span></div>
  <div class="tw pf-scroll"><table class="list pf-cust"><thead><tr>${cols.map(([k,l])=>`<th><button class="linkish" data-pfsort="${k}">${l}${PF.sort===k?(PF.desc?' ↓':' ↑'):''}</button></th>`).join('')}</tr></thead><tbody>${body||'<tr><td colspan="10" class="hint">没有符合条件的客户</td></tr>'}</tbody></table></div></section>`}
function pfMatrix(){const m=PF.mx,title=`流向 × 重量段 · ${esc(PF.sel||(PF.type?PF.type:'全部客户'))}`;
  const controls=`<div class="seg">${[['net','单票纯利'],['cost','单票真实成本'],['inc','单票收入'],['pol','单票政策'],['n','票数']].map(([k,v])=>`<button data-pfmetric="${k}" aria-pressed="${PF.metric===k}">${v}</button>`).join('')}</div><label class="hint">重量段 <input class="pf-in" id="pfEdges" value="${esc(PF.edges)}" style="width:150px"> kg</label>`;
  const head=`<section class="panel"><div class="panel-head"><h2>${title}</h2><span class="hint">重量取出港账单结算重量，无账单用总部重量；左开右闭；不足 30 票的格子不着色</span><span style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap;align-items:center">${controls}</span></div>`;
  if(!m||PF.mxLoading&&!m.rows)return head+'<p class="hint" role="status">正在计算…</p></section>';
  if(m.error)return head+`<p class="hint">${esc(m.error)}</p></section>`;
  const nb=m.bands.length,cell=new Map(),prov=new Map(),band=new Map();
  for(const r of m.rows){const k=r.prov+'|'+r.band;cell.set(k,pfAdd(cell.get(k)||{},r));prov.set(r.prov,pfAdd(prov.get(r.prov)||{},r));band.set(r.band,pfAdd(band.get(r.band)||{},r))}
  const val=a=>{if(!a||!a.n)return null;const c=pfCalc(a);return PF.metric==='n'?c.n:PF.metric==='net'?c.net1:PF.metric==='cost'?c.cost1:PF.metric==='inc'?c.inc1:c.pol1};
  const vs=[...cell.values()].filter(a=>a.n>=30).map(val),lim=Math.max(...vs.map(v=>Math.abs(v)),.01);
  const color=v=>{if(v==null)return '';const t=Math.min(.85,Math.abs(v)/lim);if(PF.metric==='net')return v<0?`background:color-mix(in srgb,var(--r2) ${t*100}%,transparent)`:`background:color-mix(in srgb,var(--g2) ${t*100}%,transparent)`;return `background:color-mix(in srgb,var(--accent) ${t*80}%,transparent)`};
  const show=v=>v==null?'':PF.metric==='n'?int(v):f3(v);
  const td=a=>{const v=val(a);return !a?.n?'<td class="c empty">·</td>':`<td class="num pf-c" style="${a.n>=30?color(v):''}" title="${int(a.n)} 票">${a.n<30?`<span class="hint">${show(v)}</span>`:show(v)}</td>`};
  const total=[...prov.values()].reduce(pfAdd,{});
  const provs=[...prov.entries()].sort((a,b)=>b[1].n-a[1].n);
  return head+`<div class="tw pf-scroll"><table class="list pf-mx"><thead><tr><th>省份</th>${m.bands.map(b=>`<th>${esc(b)}</th>`).join('')}<th>合计</th><th>票数</th></tr></thead><tbody>
   <tr class="pf-sum"><td>全部流向</td>${Array.from({length:nb},(_,i)=>td(band.get(i))).join('')}${td(total)}<td class="num">${int(total.n)}</td></tr>
   ${provs.map(([p,a])=>`<tr><td>${esc(p||'（空）')}</td>${Array.from({length:nb},(_,i)=>td(cell.get(p+'|'+i))).join('')}${td(a)}<td class="num">${int(a.n)}</td></tr>`).join('')}</tbody></table></div></section>`}
function pfExport(){const q=PF.q.trim(),list=PF.data.rows.filter(r=>(!PF.type||r.t===PF.type)&&(!q||[r.l1,r.l2,r.l3].some(x=>(x||'').includes(q)))),days=PF.data.days||1;
  const r2=v=>Math.round((v||0)*100)/100,r4=v=>Math.round((v||0)*1e4)/1e4,unm=c=>c.base-((c.otr||0)+(c.odp||0));
  const cols=['票数','日均票','有出港账单票数','收入（不含增值）','出港中转费','出港派费','无账单件中转+派费','面单成本（含面单加价）','包月费','面单政策','中转及其他政策','线下操作成本','公共成本','真实成本','毛利','纯利','单票收入','单票真实成本','单票政策','单票纯利','总部口径成本（同包月费模式）'];
  const vals=c=>[c.n,r2(c.n/days),c.m,r2(c.inc),r2(c.otr),r2(c.odp),r2(unm(c)),r2(c.bb),r2(c.zcs),r2(c.bfp),r2(c.pol-c.bfp),r2(c.op),r2(c.pub),r2(c.cost),r2(c.gross),r2(c.net),r4(c.inc1),r4(c.cost1),r4(c.pol1),r4(c.net1),r2(c.hq-c.zc+c.zcs)];
  const L1=new Map();for(const r of list){const a=L1.get(r.l1)||{t:r.t,l1:r.l1};pfAdd(a,r);L1.set(r.l1,a)}
  const cuts=pfCuts(PF.tiers),pc=pfCuts(PF.ptiers);
  const l1=[...L1.values()].map(a=>({a,c:pfCalc(a)})).sort((x,y)=>y.c.n-x.c.n);
  const all=pfCalc(list.reduce(pfAdd,{}));
  const sheets=[{name:'说明',headers:['项目','内容'],rows:[['日期（揽收）',`${PF.data.from||PF.from} 至 ${PF.data.to||PF.to}（${days} 天）`],['件范围',pfBizLabel()],['包月费分摊',{ticket:'按票数',flow:'按流向重量段',none:'不分摊'}[PF.zc]],
     ['结算对象类型',PF.type||'全部'],['搜索',q||'无'],['线下操作成本与公共成本',pfPubItems().filter(i=>i.enabled).map(i=>`${PF_KIND[i.kind||'pub']}·${i.name} ${i.amount}${i.mode==='ticket'?' 元/票':' 元/月'}${i.start||i.end?`（${i.start||'…'}~${i.end||'…'}）`:''}`).join('；')||'未设置'],
     ['线下操作成本（本范围单票）',r4(all.n?all.op/all.n:0)],['公共成本（本范围单票）',r4(all.n?all.pub/all.n:0)],['真实成本口径','出港账单实扣（中转费合计 + 派费合计）+ 面单成本（0.95 + 面单加价 0.1，只计一次）+ 包月费 + 政策（总部实际值）+ 线下操作成本 + 公共成本；无出港账单的件中转、派费用总部口径；增值费代收代付不计；得物品牌直发收入按直链结算金额（没有的按总部结算标准），成本同普通件；直链件收入按直链结算同步的网点金额，下级网点揽的转出，不计取件外包'],
     ['票数',all.n],['真实成本',r2(all.cost)],['纯利',r2(all.net)],['导出时间',new Date().toLocaleString('zh-CN')]]},
   {name:'结算对象',headers:['结算对象类型','结算对象','规模档（日均票）','利润档（单票纯利）',...cols],rows:l1.map(({a,c})=>[a.t,a.l1,pfTier(c.n/days,cuts),pfPTier(c.net1,pc),...vals(c)])},
   {name:'面单账号明细',headers:['结算对象类型','结算对象','主客户','面单账号',...cols],rows:list.map(r=>{const c=pfCalc(r);return [r.t,r.l1,r.l2,r.l3,...vals(c)]}).sort((x,y)=>y[4]-x[4])}];
  const m=PF.mx;if(m&&m.rows){const cell=new Map();for(const r of m.rows){const k=r.prov+'|'+r.band;cell.set(k,pfAdd(cell.get(k)||{prov:r.prov,band:r.band},r))}
    sheets.push({name:'流向×重量段',headers:['省份','重量段','票数',...cols.slice(3)],rows:[...cell.values()].sort((x,y)=>x.prov.localeCompare(y.prov,'zh')||x.band-y.band).map(a=>{const c=pfCalc(a);return [a.prov,m.bands[a.band],...vals(c).filter((_,i)=>i!==1&&i!==2)]})});
    sheets[0].rows.push(['流向×重量段范围',PF.sel||PF.type||'全部客户'])}
  pfDownload(sheets,`客户真实利润_${pfBizLabel()}_${PF.from}_${PF.to}.xlsx`)}
async function pfDownload(sheets,name){try{const res=await fetch('/api/v2/profit/export',{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':st.token},body:JSON.stringify({sheets})});
  if(!res.ok)throw Error((await res.json()).error||'导出失败');const url=URL.createObjectURL(await res.blob()),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove()},1000)}catch(e){toast(e.message)}}

document.addEventListener('click',async e=>{if(st.page!=='profit')return;const t=e.target.closest('button');if(!t||t.disabled)return;const d=t.dataset;
  if(d.pfdate){if(d.pfdate==='custom'){PF.preset='custom';render();return}pfPreset(d.pfdate);pfLoad();return}
  if(d.pfzc){PF.zc=d.pfzc;pfRemember();render();if(PFP.name)pfpLoad();return}
  if(d.pfbiz){PF.biz=d.pfbiz;pfRemember();pfLoad();return}
  if(d.pfmetric){PF.metric=d.pfmetric;pfRemember();pfRefresh();return}
  if(d.pfopen){PF.open.has(d.pfopen)?PF.open.delete(d.pfopen):PF.open.add(d.pfopen);pfRefresh();return}
  if(d.pfquote){cqFromProfit(d.pfquote);return}
  if(d.pfprof){pfpLoad(d.pfprof);return}
  if(t.hasAttribute('data-pfpback')){pfpClose();return}
  if(d.pfsel!==undefined){PF.sel=d.pfsel&&PF.sel!==d.pfsel?d.pfsel:null;pfRefresh();pfLoadMatrix();return}
  if(d.pfsort){PF.desc=PF.sort===d.pfsort?!PF.desc:true;PF.sort=d.pfsort;pfRefresh();return}
  if(t.hasAttribute('data-pfclear')){PF.q='';PF.sel=null;render();pfLoadMatrix();$('#pfQ')?.focus();return}
  if(t.hasAttribute('data-pfexport')){pfExport();return}
  if(t.hasAttribute('data-pfpub')){pfPubToggle();return}
  if(t.hasAttribute('data-pfpadd')){PF.pubDraft.push(pfNewItem());render();return}
  if(d.pfpdel!==undefined){PF.pubDraft.splice(+d.pfpdel,1);render();return}
  if(t.hasAttribute('data-pfpsave')){pfPubSave();return}
  if(t.hasAttribute('data-pfreload')){PF.status=null;PF.error=null;pfLoad();return}
  if(t.hasAttribute('data-pfrefresh')){try{await api('profit/refresh',{});toast('已开始重算，稍后刷新');setTimeout(async()=>{PF.status=await api('profit/status');pfLoad()},15000)}catch(x){toast(x.message)}return}
});
let pfTimer=null;
function pfInput(t){
  if(t.classList?.contains('pfp')&&t.type!=='checkbox'){const x=PF.pubDraft[+t.closest('[data-pfi]').dataset.pfi];if(x)x[t.dataset.k]=t.value;return}
  const later=fn=>{clearTimeout(pfTimer);pfTimer=setTimeout(()=>{fn();pfRemember();pfRefresh()},350)};
  if(t.id==='pfTiers')later(()=>{PF.tiers=t.value});
  else if(t.id==='pfPTiers')later(()=>{PF.ptiers=t.value});
  else if(t.id==='pfQ'){pfSuggest(t.value);later(()=>{PF.q=t.value;if(!t.value)PF.sel=null})}
}
// 中文输入法拼字期间不处理，选字完成（compositionend）后再处理。
document.addEventListener('input',e=>{if(st.page!=='profit'||e.isComposing)return;pfInput(e.target)});
document.addEventListener('compositionend',e=>{if(st.page==='profit')pfInput(e.target)});
document.addEventListener('mousedown',e=>{if(st.page!=='profit')return;const o=e.target.closest('[data-pfpick]');if(o){e.preventDefault();pfPick(+o.dataset.pfpick)}});
document.addEventListener('keydown',e=>{if(st.page!=='profit'||e.target.id!=='pfQ'||e.isComposing)return;const box=$('#pfSug');
  if(e.key==='Escape'){if(box)box.hidden=true;return}
  if(!box||box.hidden||!PF.sug?.length){if(e.key==='Enter'){clearTimeout(pfTimer);PF.q=e.target.value;pfRefresh()}return}
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();PF.sugAt=(PF.sugAt+(e.key==='ArrowDown'?1:-1)+PF.sug.length)%PF.sug.length;
    box.querySelectorAll('.pf-opt').forEach((o,i)=>o.classList.toggle('on',i===PF.sugAt));e.target.setAttribute('aria-activedescendant','pfOpt'+PF.sugAt);return}
  if(e.key==='Enter'){e.preventDefault();clearTimeout(pfTimer);if(PF.sugAt>=0)pfPick(PF.sugAt);else{box.hidden=true;PF.q=e.target.value;pfRefresh()}}});
document.addEventListener('focusout',e=>{if(st.page==='profit'&&e.target.id==='pfQ')setTimeout(()=>{const b=$('#pfSug');if(b)b.hidden=true},150)});
document.addEventListener('change',e=>{if(st.page!=='profit')return;const t=e.target;
  if(t.id==='pfType'){PF.type=t.value;PF.sel=null;render();pfLoadMatrix();return}
  if(t.id==='pfEdges'){const c=pfCuts(t.value).filter(x=>x>0);if(!c.length){toast('请输入重量段上界，如 0.5,1,2,3,5,10');return}PF.edges=c.join(',');pfRemember();pfLoadMatrix();return}
  if(t.id==='pfFrom'||t.id==='pfTo'){const a=$('#pfFrom').value,b=$('#pfTo').value;if(!a||!b||a>b){toast('请选择完整日期范围，结束日期不能早于开始日期');return}PF.from=a;PF.to=b;pfLoad()}
});
