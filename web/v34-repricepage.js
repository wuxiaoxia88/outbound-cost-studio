/* 客户报价页「调价预测」面板：读最近 3 个月数据（creport/reprice），用 RP 算调价空间和建议价，一键填入「新报价」。 */
const RPS={key:null,data:null,loading:false,error:null,T:null,custom:'',method:'balance',adj:null,step:'auto',cap:0.5,robust:true,open:true};
const rpF2=v=>Math.abs(v)<0.005?'+0.00':(v>=0?'+':'−')+Math.abs(v).toFixed(2),rpF3=v=>(v>=0?'+':'−')+Math.abs(v).toFixed(3),rpSg=v=>(v>=0?'+':'−')+Math.round(Math.abs(v)).toLocaleString('zh-CN'),rpCls=v=>v>=-1e-9?'down':'up';
function rpMonth(){return (CQ.to||CQ.status?.to||'').slice(0,7)}
async function rpLoad(force){const key=CQ.sel+'|'+rpMonth();if(!force&&(RPS.key===key||RPS.loading))return;RPS.key=key;RPS.loading=true;RPS.error=null;RPS.data=null;RPS.adj=null;RPS.T=null;
  try{RPS.data=await api('creport/reprice',{l1:CQ.sel,month:rpMonth()})}catch(e){RPS.error=e.message}finally{RPS.loading=false;if(st.page==='cquote')render()}}
function rpState(M){const d=RP.defaults(M);if(!RPS.adj)RPS.adj=d.adj;if(RPS.T==null)RPS.T=d.target;const step=RPS.step==='auto'?d.step:+RPS.step;
  const T=RPS.T==='custom'?(+RPS.custom||0):RPS.T;return {d,step,T,cap:+RPS.cap||0.5}}
function rpPanel(t){if(!RPS.open)return `<section class="panel"><div class="panel-head"><h2>调价预测</h2>${btn('展开','data-rpopen')}</div></section>`;
  const key=CQ.sel+'|'+rpMonth();if(RPS.key!==key)setTimeout(()=>rpLoad());
  const head=`<div class="panel-head"><h2>调价预测</h2><span class="hint">按这个客户最近 3 个月的流向 × 重量段，算能降多少、要涨多少，给出四种调价方式的建议价</span>${btn('收起','data-rpclose')}</div>`;
  if(RPS.error)return `<section class="panel">${head}<p role="alert">${esc(RPS.error)}</p></section>`;
  if(!RPS.data)return `<section class="panel">${head}<p class="hint" role="status">正在读取最近 3 个月数据…</p></section>`;
  const D=RPS.data,M=RP.model(D,t);
  const alias=`${D.aliases.length?`<p class="hint">已合并曾用名：${D.aliases.map(a=>`${esc(a)} <button class="linkbtn" data-rpunalias="${esc(a)}">移除</button>`).join('、')}</p>`:''}${D.aliasSuggest.length?`<p class="hint">可能是这个客户改名前的名称（用过同样的面单账号）：${D.aliasSuggest.map(s=>`「${esc(s.name)}」${int(s.n)} 票，最后 ${esc(s.last)} <button class="linkbtn" data-rpalias="${esc(s.name)}">合并为曾用名</button>`).join('；')}</p>`:''}`;
  if(!M)return `<section class="panel">${head}${alias}<p class="hint">最近 3 个月没有可以对上价格表的票。</p></section>`;
  const {d,step,T,cap}=rpState(M),adj=RPS.adj,loss=M.NET<0;
  const rooms=RP.TARGETS.map(([k,v])=>({k,v,...RP.room(M,adj,v)})),all=RP.METHODS.map(([k,v])=>({k,v,r:RP.solve(M,T,k,adj,step,cap,RPS.robust)}));
  const res=all.find(x=>x.k===RPS.method).r,two=all.find(x=>x.k==='two').r,bal=all.find(x=>x.k==='balance').r;
  if(!res)return `<section class="panel">${head}${rpCtl(M,d,step)}<p class="hint">请至少选一个区参与调价。</p></section>`;
  const mlabel=m=>m.slice(2).replace('-','年')+'月',months=M.months;
  const roomT=`<div class="tw"><table class="list"><thead><tr><th>目标</th>${months.map(m=>`<th>按 ${mlabel(m)}结构</th>`).join('')}<th>最近 3 个月最紧</th><th>结论</th></tr></thead><tbody>${rooms.map(x=>`<tr><td>${x.k}（${rpF2(x.v)}）</td>${months.map(m=>`<td class="num ${x.byMonth[m]==null?'':x.byMonth[m]<=0?'down':'up'}">${x.byMonth[m]==null?'—':rpF3(x.byMonth[m])}</td>`).join('')}
    <td class="num ${x.worst<=0?'down':'up'}"><b>${rpF3(x.worst)}</b></td><td>${x.worst<=0?`通票最多降 <b>${Math.abs(x.worst).toFixed(2)}</b> 元`:`通票至少涨 <b>${x.worst.toFixed(2)}</b> 元`}</td></tr>`).join('')}</tbody></table></div>`;
  const zs=M.zones.filter(z=>adj.has(z.name));
  const cmp=`<div class="tw"><table class="list"><thead><tr><th>方式</th>${zs.map(z=>`<th>${esc(z.name)}</th>`).join('')}<th>客户平均每票</th><th>调后单票净利</th><th>调后月净利</th><th>3 个月结构最差</th>${loss?'<th>亏损减少</th>':''}<th></th></tr></thead><tbody>
    ${all.map(x=>{const r=x.r;return `<tr class="${x.k===RPS.method?'rp-pick':''}"><td><button class="linkbtn" data-rpmethod="${x.k}">${x.v}</button>${x.k==='balance'?' <span class="badge">推荐</span>':''}</td>${zs.map(z=>`<td class="num ${r.zd[z.name]>0?'up':'down'}">${rpF2(r.zd[z.name])}</td>`).join('')}
     <td class="num"><b>${rpF3(r.avgD)}</b></td><td class="num ${rpCls(r.net)}">${rpF3(r.net/M.N)}</td><td class="num ${rpCls(r.net)}">${rpSg(r.net/M.days*30)}</td><td class="num ${rpCls(r.worst)}">${rpSg(r.worst/M.days*30)}</td>${loss?`<td class="num ${r.lossCut>=0.5?'down':'up'}">${Math.round(r.lossCut*100)}%</td>`:''}<td>${r.capped?'<span class="badge warn">有格子到上限</span>':''}${r.reached?'':' <span class="badge warn">未达目标</span>'}</td></tr>`}).join('')}</tbody></table></div>`;
  const segs=[...new Set(res.cells.filter(c=>c.nb).map(c=>c.s))].sort((a,b)=>a==='tail'?1:b==='tail'?-1:parseFloat(a)-parseFloat(b));
  const ptab=`<div class="tw pf-scroll"><table class="list rp-pt"><thead><tr><th>分区</th>${segs.map(s=>`<th>${s==='tail'?'续重/其他':s.replace('-','–')+'kg'}</th>`).join('')}</tr></thead><tbody>
    ${M.zones.map(z=>`<tr><td title="${esc(z.provs.join('、'))}"><b>${esc(z.name)}</b>${adj.has(z.name)?'':' <span class="hint">不动</span>'}</td>${segs.map(s=>{const c=res.cells.find(c=>c.z===z.name&&c.s===s);if(!c||!c.nb)return '<td></td>';const nu=c.u+c.dp;
      return `<td class="num ${c.locked?'rp-lock':''}" title="${int(c.nb)} 票 · 成本 ${c.c.toFixed(3)} · 调后单票 ${rpF3(nu)}">${c.locked||s==='tail'?`<span class="hint">${c.cur.toFixed(2)}</span>`:`${c.cur.toFixed(2)} → <b>${c.np.toFixed(2)}</b> <span class="${c.dp>0?'up':c.dp<0?'down':'hint'}">${c.dp?rpF2(c.dp):'不变'}</span>${c.capped?' <span class="badge warn">上限</span>':''}`}<br><span class="hint">${int(c.nb)} 票 · </span><span class="${rpCls(nu)}">${rpF3(nu)}</span></td>`}).join('')}</tr>`).join('')}</tbody></table></div>`;
  const say=RP.advice(M,rooms,bal,two);
  return `<section class="panel">${head}${alias}${rpCtl(M,d,step)}
   <h3 class="pfp-h3">调价空间 <span class="hint">只动参与调价的区、所有格子同样涨降（通票）；负数 = 还能降，正数 = 至少要涨</span></h3>${roomT}
   <h3 class="pfp-h3">四种方式对比 <span class="hint">目标单票净利 ${rpF2(T)}；区里是各重量段按票数加权的平均调整，红 = 涨、绿 = 降；点方式名称切换下面的价格表</span></h3>${cmp}
   <h3 class="pfp-h3">建议价格表 · ${esc(RP.METHODS.find(x=>x[0]===RPS.method)[1])} <span class="hint">现价 → 建议价；悬停看票数、成本和调后单票净利</span></h3>${ptab}
   <ul class="pfp-say">${say.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>
   <div class="cr-bar">${btn('采用建议价（填入下面的新报价）','data-rpapply')}<span class="hint">只填入参与调价、价格是固定金额的格子；续重段和不动的区保持原价。之后可以在「报价测算」里继续手改、存草稿、导出报价单。</span></div></section>`}
function rpCtl(M,d,step){const zone=z=>`<button class="chip ${RPS.adj.has(z.name)?'on':''} ${d.odd.includes(z.name)?'rp-odd':''}" data-rpzone="${esc(z.name)}" title="${esc(z.provs.join('、'))}">${esc(z.name)} ${(100*(z.share[M.base]||0)).toFixed(1)}% · ${rpF3(z.u)}${d.odd.includes(z.name)?' ⚠':''}</button>`;
  return `<div class="scope cq-ctl"><div class="field"><span class="lab">目标（单票净利）</span><div class="seg">${RP.TARGETS.map(([k,v])=>`<button data-rpt="${v}" aria-pressed="${RPS.T===v}">${k}</button>`).join('')}<button data-rpt="custom" aria-pressed="${RPS.T==='custom'}">自定义</button></div>${RPS.T==='custom'?` <input class="pf-in pf-num" id="rpCustom" type="number" step="0.01" value="${esc(RPS.custom)}" style="width:80px"> 元/票`:''}</div>
   <div class="field"><span class="lab">取整</span><select id="rpStep" class="btn">${[['auto',`自动（${d.step} 元${M.daily>=5000?'，日均 ≥ 5,000 票':M.u<0.05?'，利润极低':''}）`],['0.1','0.1 元'],['0.05','0.05 元']].map(([v,l])=>opt(v,RPS.step===v,l)).join('')}</select></div>
   <div class="field"><span class="lab">单格涨降上限</span><input class="pf-in pf-num" id="rpCap" type="number" step="0.1" min="0.1" value="${RPS.cap}" style="width:70px"></div>
   <div class="field"><span class="lab">稳健</span><label class="hint"><input type="checkbox" id="rpRobust" ${RPS.robust?'checked':''}> 最近 3 个月里结构最差的月份也要达标</label></div></div>
   <div class="field"><span class="lab">参与调价的区（默认一、二、三区；⚠ = 占比或盈亏不正常，建议关注）</span><div class="chips">${M.zones.map(zone).join('')}</div></div>
   <p class="hint">当前：${M.base} 单票净利 <b class="${rpCls(M.u)}">${rpF3(M.u)}</b>，日均 ${int(M.daily)} 票；三区占比 ${M.months.map(m=>{const z=M.zones.find(z=>z.name==='三区');return z&&z.share[m]!=null?(z.share[m]*100).toFixed(1)+'%':'—'}).join(' / ')}（${M.months.map(m=>m.slice(5)+' 月').join(' / ')}）。</p>`}
function rpApply(t){const D=RPS.data,M=RP.model(D,t);if(!M)return;const {step,T,cap}=rpState(M),r=RP.solve(M,T,RPS.method,RPS.adj,step,cap,RPS.robust);if(!r)return;let k=0;
  for(const c of r.cells)if(!c.locked&&c.s!=='tail'&&c.nb&&c.lo!=null){CQ.edits[`${c.zi}|${c.lo}-${c.hi}`]=c.np.toFixed(2);k++}
  toast(`已填入 ${k} 个格子的建议价`);render();setTimeout(()=>document.querySelector('.cq-edit')?.scrollIntoView({block:'center'}),50)}
document.addEventListener('click',async e=>{if(st.page!=='cquote')return;const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.rpopen!==undefined){RPS.open=true;render();return}if(d.rpclose!==undefined){RPS.open=false;render();return}
  if(d.rpt!==undefined){RPS.T=d.rpt==='custom'?'custom':+d.rpt;render();return}
  if(d.rpmethod){RPS.method=d.rpmethod;render();return}
  if(d.rpzone){const z=d.rpzone;RPS.adj.has(z)?RPS.adj.delete(z):RPS.adj.add(z);render();return}
  if(d.rpapply!==undefined){const t=cqTable();if(t)rpApply(t);return}
  if(d.rpalias||d.rpunalias){const cur=RPS.data?.aliases||[],next=d.rpalias?[...cur,d.rpalias]:cur.filter(a=>a!==d.rpunalias);
    try{await api('creport/type',{l1:CQ.sel,aliases:next});toast(d.rpalias?`已把「${d.rpalias}」合并为曾用名`:'已移除曾用名');rpLoad(true)}catch(x){toast(x.message)}return}
});
document.addEventListener('change',e=>{if(st.page!=='cquote')return;const id=e.target.id;
  if(id==='rpStep'){RPS.step=e.target.value;render()}else if(id==='rpCap'){RPS.cap=+e.target.value||0.5;render()}else if(id==='rpRobust'){RPS.robust=e.target.checked;render()}else if(id==='rpCustom'){RPS.custom=e.target.value;render()}});
