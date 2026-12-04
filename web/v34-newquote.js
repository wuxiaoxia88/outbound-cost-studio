'use strict';
// 新客户极简测算：不需要客户的发货数据。成本用网点自己的「省 × 0.1kg」单票成本（总部结算重量），
// 政策按新增一票的边际值（政策手册规则），重量结构由用户选：网点整体 / 均重相近的客户 / 像某个老客户，再按重量段微调占比。
const NQ={src:'site',near:.8,like:'',daily:1000,name:'',product:'',split:true,excl:new Set(['五区']),policy:'marginal',idle:false,
  markMode:'profit',markVal:.2,round:.1,shares:null,edits:{},data:null,dataKey:'',loading:false,error:null};
const NQ_BANDS=[[0,.5],[.5,1],[1,1.2],[1.2,1.5],[1.5,2],[2,3],[3,5],[5,999]];
const nqBandLabel=([lo,hi])=>hi>=999?`${lo}kg 以上`:`${lo}–${hi}kg`;
const nqBandOf=w=>NQ_BANDS.findIndex(([lo,hi])=>w>(lo===0?-1:lo)&&w<=hi);
function nqZones(){const zs=visibleZones().filter(z=>z.provinces.length).map(z=>({name:z.name,provinces:z.provinces.map(short)}));
  if(!NQ.split)return zs;const bs=['北京','上海'];
  return [...zs.map(z=>({...z,provinces:z.provinces.filter(p=>!bs.includes(p))})).filter(z=>z.provinces.length),{name:'北京、上海',provinces:bs}]}
function nqReq(){const base={from:CQ.from,to:CQ.to,biz:CQ.biz};
  return NQ.src==='near'?{...base,near:+NQ.near}:NQ.src==='like'&&NQ.like?{...base,l1:NQ.like}:{...base,all:true}}
async function nqLoad(){const req=nqReq(),key=JSON.stringify(req);if(NQ.dataKey===key&&(NQ.data||NQ.loading))return;
  NQ.dataKey=key;NQ.loading=true;NQ.error=null;NQ.shares=null;render();
  try{const[d]=await Promise.all([api('cquote/costs',req),PF.policy?null:pfLoadPolicy()]);if(NQ.dataKey!==key)return;NQ.data=d;NQ.loading=false;render()}
  catch(e){if(NQ.dataKey===key){NQ.loading=false;NQ.error=e.message;render()}}}
// 新增一票的政策（正数为补贴）：取政策手册的边际值；没有导入手册或选「网点平均」时用该格实际平均值
function nqPolicy(hw,a){const m=PF.policy?.marginal;
  if(NQ.policy==='marginal'&&m){const b=m.bands.find(x=>hw<=x.w)||m.bands[m.bands.length-1];return b.total+(NQ.idle?m.idleExtra||0:0)}
  return a.n?-a.pol/a.n:0}
function nqCalc(){const d=NQ.data;if(!d)return null;const idx=k=>d.cols.indexOf(k),zones=nqZones(),zoneOf=new Map();
  zones.forEach((z,i)=>z.provinces.forEach(p=>zoneOf.set(p,i)));
  const cells=new Map(),band=NQ_BANDS.map(()=>0);let total=0;
  for(const r of d.rows){const prov=r[idx('prov')],hw=r[idx('hw')],zi=zoneOf.get(prov),bi=nqBandOf(hw);if(zi===undefined||bi<0||NQ.excl.has(zones[zi].name))continue;
    const a={n:r[idx('n')],base:r[idx('base')],bb:r[idx('bb')],zc:r[idx('zc')],pol:r[idx('pol')]};if(!a.n)continue;
    const sys=(a.base+a.bb+a.zc)/a.n,pol=nqPolicy(hw,a),k=zi+'|'+bi,c=cells.get(k)||{zi,bi,n:0,cost:0,sys:0,pol:0};
    c.n+=a.n;c.sys+=sys*a.n;c.pol+=pol*a.n;cells.set(k,c);band[bi]+=a.n;total+=a.n}
  if(!total)return {rows:[],bands:band,total:0};
  const src=band.map(x=>x/total),want=NQ.shares?NQ.shares.map(x=>(+x||0)/100):src,sum=want.reduce((s,x)=>s+x,0)||1;
  const month=(+NQ.daily||0)*30,op=d.op||0,pub=d.pub||0,rows=[];
  for(const c of cells.values()){const bandShare=want[c.bi]/sum,share=band[c.bi]?c.n/band[c.bi]*bandShare:0;if(!share)continue;
    const cost=c.sys/c.n-c.pol/c.n+op+pub,key=c.zi+'|'+c.bi,sug=nqSuggest(cost),e=NQ.edits[key],price=e!=null&&e!==''?+e:sug;
    rows.push({key,zi:c.zi,bi:c.bi,zone:zones[c.zi].name,provs:zones[c.zi].provinces,band:nqBandLabel(NQ_BANDS[c.bi]),share,n:share*month,
      sys:c.sys/c.n,pol:c.pol/c.n,cost,sug,price,edited:e!=null&&e!==''})}
  rows.sort((x,y)=>x.zi-y.zi||x.bi-y.bi);
  const tot=rows.reduce((s,r)=>({n:s.n+r.n,profit:s.profit+(r.price-r.cost)*r.n,inc:s.inc+r.price*r.n,cost:s.cost+r.cost*r.n}),{n:0,profit:0,inc:0,cost:0});
  return {rows,tot,src,want:want.map(x=>x/sum),zones,op,pub,month}}
function nqSuggest(cost){const v=NQ.markMode==='profit'?cost+(+NQ.markVal||0):cost*(1+(+NQ.markVal||0)/100);const r=+NQ.round||.01;return Math.ceil(v/r-1e-9)*r}
function nqPanel(){
  const others=(CQ.check?.rows||[]).filter(r=>r.l1).sort((a,b)=>b.n-a.n).slice(0,200),zones=nqZones(),m=PF.policy?.marginal;
  const ctl=`<div class="scope cq-ctl">
   <div class="field"><span class="lab">客户名称</span><input class="pf-in" id="nqName" value="${esc(NQ.name)}" placeholder="用于报价单" style="width:150px"></div>
   <div class="field"><span class="lab">产品（备注）</span><input class="pf-in" id="nqProduct" value="${esc(NQ.product)}" placeholder="如 女装、童鞋" style="width:130px"></div>
   <div class="field"><span class="lab">预计日均票数</span><input class="pf-in pf-num" id="nqDaily" type="number" min="1" step="100" value="${NQ.daily}" style="width:100px"></div>
   <div class="field"><span class="lab">重量结构参考</span><div class="seg">${[['site','网点整体'],['near','均重相近的客户'],['like','像某个老客户']].map(([k,v])=>`<button data-nqsrc="${k}" aria-pressed="${NQ.src===k}">${v}</button>`).join('')}</div>
    ${NQ.src==='near'?`<label class="hint">均重 <input class="pf-in pf-num" id="nqNear" type="number" step="0.05" min="0.1" value="${NQ.near}" style="width:70px"> kg</label>`:''}
    ${NQ.src==='like'?`<select id="nqLike" class="btn">${opt('',!NQ.like,'选择老客户')}${others.map(r=>opt(r.l1,NQ.like===r.l1,r.l1)).join('')}</select>`:''}</div></div>
   <div class="scope cq-ctl"><div class="field"><span class="lab">不包的区（点选）</span><div class="seg">${zones.map(z=>`<button data-nqzone="${esc(z.name)}" aria-pressed="${!NQ.excl.has(z.name)}" title="${esc(z.provinces.join('、'))}">${esc(z.name)}</button>`).join('')}</div>
     <label class="hint"><input type="checkbox" id="nqSplit" ${NQ.split?'checked':''}> 北京、上海单独报价</label></div>
   <div class="field"><span class="lab">政策口径</span><div class="seg"><button data-nqpol="marginal" aria-pressed="${NQ.policy==='marginal'}" ${m?'':'disabled title="尚未导入政策手册"'}>新增件边际值</button><button data-nqpol="avg" aria-pressed="${NQ.policy==='avg'}">网点实际平均</button></div>
     ${m&&NQ.policy==='marginal'&&m.idleExtra?`<label class="hint"><input type="checkbox" id="nqIdle" ${NQ.idle?'checked':''}> 计入闲置费少罚 ${f3(m.idleExtra)} 元/票</label>`:''}</div>
   <div class="field"><span class="lab">目标利润</span><div class="seg"><button data-nqmark="profit" aria-pressed="${NQ.markMode==='profit'}">每票加</button><button data-nqmark="pct" aria-pressed="${NQ.markMode==='pct'}">成本加成</button></div>
     <input class="pf-in pf-num" id="nqMark" type="number" step="0.01" value="${NQ.markVal}" style="width:80px"> ${NQ.markMode==='profit'?'元/票':'%'}</div>
   <div class="field"><span class="lab">建议价取整</span><select id="nqRound" class="btn">${[[.01,'0.01 元'],[.05,'0.05 元'],[.1,'0.1 元']].map(([v,l])=>opt(v,+NQ.round===v,l)).join('')}</select></div>
   <div class="field act-field">${btn('清除改价','data-nqclear')}${btn('导出报价单','data-nqexport')}</div></div>`;
  if(NQ.error)return ctl+`<p class="hint" role="alert">${esc(NQ.error)}</p>`;
  const e=nqCalc();if(NQ.loading||!e)return ctl+'<p class="hint" role="status">正在读取网点成本…</p>';
  const shareRow=`<div class="tw"><table class="list"><thead><tr><th>重量段</th>${NQ_BANDS.map(b=>`<th>${nqBandLabel(b)}</th>`).join('')}<th></th></tr></thead><tbody>
   <tr><td>参考占比</td>${e.src.map(x=>`<td class="num hint">${pct(x)}</td>`).join('')}<td></td></tr>
   <tr><td>本客户占比 %</td>${e.want.map((x,i)=>`<td><input class="pf-in pf-num nq-share" data-nqi="${i}" type="number" min="0" step="1" value="${Math.round(x*1000)/10}" style="width:64px"></td>`).join('')}<td>${btn('恢复参考','data-nqreset')}</td></tr></tbody></table></div>
   <p class="hint">重量结构${NQ.src==='near'?`取均重 ${NQ.near}kg 左右的 ${NQ.data.similar?.length||0} 个客户${NQ.data.similar?.length?'（'+esc(NQ.data.similar.slice(0,6).join('、'))+(NQ.data.similar.length>6?' 等':'')+'）':''}`:NQ.src==='like'&&NQ.like?`取 ${esc(NQ.like)}`:'取网点整体'}；段内 0.1kg 分布和流向沿用参考，改占比后按比例缩放。</p>`;
  const per=v=>f3(v);
  const grid=`<div class="tw pf-scroll"><table class="list"><thead><tr><th>分区</th><th>重量段</th><th>占比</th><th>月票数</th><th>系统成本</th><th>政策（补贴）</th><th>成本底线</th><th>建议价</th><th>报价</th><th>单票利润</th><th>月利润</th></tr></thead><tbody>
   ${e.rows.map(r=>`<tr><td title="${esc(r.provs.join('、'))}">${esc(r.zone)}</td><td>${esc(r.band)}</td><td class="num">${pct(r.share)}</td><td class="num">${int(r.n)}</td><td class="num">${per(r.sys)}</td><td class="num">${per(r.pol)}</td><td class="num">${per(r.cost)}</td><td class="num">${per(r.sug)}</td>
    <td><input class="pf-in pf-num nq-edit ${r.edited?'cq-edited':''}" data-nqkey="${r.key}" type="number" step="0.01" value="${r.edited?NQ.edits[r.key]:''}" placeholder="${f3(r.sug)}" style="width:80px"></td>
    <td class="num ${r.price-r.cost<0?'up':''}">${f3(r.price-r.cost)}</td><td class="num ${r.price-r.cost<0?'up':''}">${int((r.price-r.cost)*r.n)}</td></tr>`).join('')}
   <tr class="pf-sum"><td colspan="3">合计</td><td class="num">${int(e.tot.n)}</td><td colspan="2"></td><td class="num">${e.tot.n?f3(e.tot.cost/e.tot.n):''}</td><td></td><td class="num">${e.tot.n?f3(e.tot.inc/e.tot.n):''}</td><td class="num">${e.tot.n?f3(e.tot.profit/e.tot.n):''}</td><td class="num ${e.tot.profit<0?'up':''}">${int(e.tot.profit)}</td></tr></tbody></table></div>`;
  return ctl+shareRow+`<p class="hint">成本底线 = 网点同格（省 × 0.1kg，总部结算重量）的出港实扣 + 面单成本 + 包月费 − 政策 + 线下操作成本 ${f3(e.op)} + 公共成本 ${f3(e.pub)} 元/票；
   政策取${NQ.policy==='marginal'&&m?`新增一票的边际值（按 ${int(m.dailyTickets)} 票/天的普惠档位，不含一客一价）`:'网点同格实际平均值（含大客户一客一价，会偏乐观）'}。报价留空即按建议价。按 ${int(NQ.daily)} 票/天 × 30 天，月利润约 <b>${int(e.tot.profit)}</b> 元。</p>`+grid}
function nqExport(){const e=nqCalc();if(!e?.rows.length)return;const zs=[...new Set(e.rows.map(r=>r.zi))],bs=[...new Set(e.rows.map(r=>r.bi))].sort((a,b)=>a-b),by=new Map(e.rows.map(r=>[r.key,r]));
  const rows=zs.map(zi=>[e.zones[zi].name,e.zones[zi].provinces.join('、'),...bs.map(bi=>{const r=by.get(zi+'|'+bi);return r?Math.round(r.price*100)/100:''})]);
  pfDownload([{name:'报价单',headers:['分区','省份',...bs.map(i=>nqBandLabel(NQ_BANDS[i]))],rows},{name:'说明',headers:['项目','内容'],rows:[['客户',NQ.name||'新客户'],['产品',NQ.product||''],['重量','以总部结算重量为准，左开右闭'],['不包区域',[...NQ.excl].join('、')||'无'],['生成时间',new Date().toLocaleString('zh-CN')]]}],`报价单_${NQ.name||'新客户'}.xlsx`)}

document.addEventListener('click',e=>{if(st.page!=='cquote'||CQ.mode!=='new')return;const t=e.target.closest('button');if(!t||t.disabled)return;const d=t.dataset;
  if(d.nqsrc){NQ.src=d.nqsrc;NQ.edits={};if(NQ.src!=='like'||NQ.like)nqLoad();else render();return}
  if(d.nqzone){NQ.excl.has(d.nqzone)?NQ.excl.delete(d.nqzone):NQ.excl.add(d.nqzone);render();return}
  if(d.nqpol){NQ.policy=d.nqpol;render();return}
  if(d.nqmark){NQ.markMode=d.nqmark;render();return}
  if(t.hasAttribute('data-nqreset')){NQ.shares=null;render();return}
  if(t.hasAttribute('data-nqclear')){NQ.edits={};render();return}
  if(t.hasAttribute('data-nqexport')){nqExport();return}});
document.addEventListener('change',e=>{if(st.page!=='cquote'||CQ.mode!=='new')return;const t=e.target;
  if(t.classList.contains('nq-share')){const cur=nqCalc();NQ.shares=(NQ.shares||cur.want.map(x=>Math.round(x*1000)/10)).slice();NQ.shares[+t.dataset.nqi]=Math.max(0,+t.value||0);render();return}
  if(t.classList.contains('nq-edit')){NQ.edits[t.dataset.nqkey]=t.value;render();return}
  if(t.id==='nqDaily'){NQ.daily=Math.max(1,+t.value||1);render();return}
  if(t.id==='nqName'){NQ.name=t.value.trim();return}
  if(t.id==='nqProduct'){NQ.product=t.value.trim();return}
  if(t.id==='nqNear'){NQ.near=Math.max(.1,+t.value||.8);nqLoad();return}
  if(t.id==='nqLike'){NQ.like=t.value;NQ.edits={};if(NQ.like)nqLoad();return}
  if(t.id==='nqSplit'){NQ.split=t.checked;NQ.edits={};render();return}
  if(t.id==='nqIdle'){NQ.idle=t.checked;render();return}
  if(t.id==='nqMark'){NQ.markVal=+t.value||0;render();return}
  if(t.id==='nqRound'){NQ.round=+t.value;render();return}});
