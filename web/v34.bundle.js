// v34-core.js
/* Pure presentation helpers. All cost and reference calculations stay on the server. */
(function(root){
'use strict';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v,d=2)=>v==null||!Number.isFinite(+v)?'—':(+v).toLocaleString('zh-CN',{minimumFractionDigits:d,maximumFractionDigits:d});
const int=v=>v==null?'—':Math.round(v).toLocaleString('zh-CN');
const pct=(v,d=1)=>v==null||!Number.isFinite(v)?'—':(v*100).toFixed(d).replace('-','−')+'%';
const signed=(v,d=3)=>{if(v==null)return '—';const n=Math.abs(v)<.5*10**(-d)?0:v;return (n>=0?'+':'−')+fmt(Math.abs(n),d)};
const short=n=>String(n??'').trim().replace(/(维吾尔自治区|壮族自治区|回族自治区|自治区|特别行政区|省|市)$/,'');
const day=d=>d.toISOString().slice(0,10);
const dateLabel=(basis,businessDay=false)=>basis==='send'?'寄件':'交件'+(businessDay?'（业务日 12:00–次日 12:00）':'（自然日）');
function importRange(imported,basis='send'){return imported?{...imported,...(imported.dateRanges?.[basis]||{})}:null}
function dateRange(kind,today,imported){
  const d=new Date(today+'T12:00:00Z'),y=d.getUTCFullYear(),m=d.getUTCMonth();
  if(kind==='import')return imported?{start:imported.start,end:imported.end}:null;
  if(kind==='week'){d.setUTCDate(d.getUTCDate()-6);return {start:day(d),end:today}}
  if(kind==='month')return {start:day(new Date(Date.UTC(y,m,1))),end:today};
  if(kind==='previous')return {start:day(new Date(Date.UTC(y,m-1,1))),end:day(new Date(Date.UTC(y,m,0)))};
  return null;
}
const today=(basis='send',clock=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(clock.getTime()-(basis==='handover'?12*3600000:0)));
function selected(names,name){const out=names==='all'?[name]:[...names];if(!out.includes(name))out.push(name);if(out.length>8)throw Error('最多同时对比 8 个客户');return out}
function normalize(s){return {...s,i:s.name,t:s.total||{n:s.n},cr:s.critical||{n:s.criticalN},topProv:s.topProvinces||[],d:[{n:0,fee:0},...(s.distribution||[])]}}
function referenceParts(t){const diff=(Math.round(t.eq*1000)-Math.round(t.avg*1000))/1000,price=-Math.round(t.gap*1000)/1000;return {diff,price,extra:(Math.round(diff*1000)-Math.round(price*1000))/1000}}
const validNumber=s=>String(s).trim()!=='' && /^(?:\d+\.?\d*|\.\d+)$/.test(String(s).trim()) && Number.isFinite(Number(s)) && Number(s)>=0;
function recalculationPending(start,end,clock=today()){
  const d=new Date(clock+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1);const hi=day(d);d.setUTCDate(d.getUTCDate()-3);const lo=day(d);
  return (!start||start<=hi)&&(!end||end>=lo);
}
const api={recalculationPending,validNumber,referenceParts,esc,fmt,int,pct,signed,short,dateLabel,importRange,dateRange,today,selected,normalize};
if(typeof module==='object'&&module.exports)module.exports=api;else root.V3=api;
})(typeof globalThis!=='undefined'?globalThis:this);

;
// v34-charts.js
'use strict';
// SVG renderers ported from the approved design/ui-preview prototype.
function nice(lo,hi,count=4){if(!Number.isFinite(lo)||!Number.isFinite(hi)){lo=0;hi=1}if(hi<=lo){lo=Math.min(0,lo);hi=Math.max(1,hi+1)}const raw=(hi-lo)/count,mag=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].map(m=>m*mag).find(s=>s>=raw);const a=Math.floor(lo/step)*step,b=Math.ceil(hi/step)*step;const t=[];for(let v=a;v<=b+step/2;v+=step)t.push(+v.toFixed(6));return {lo:a,hi:b,ticks:t}}
function rangeU(d){const tot=d.reduce((s,x)=>s+x.n,0);let c=0;for(let u=1;u<=60;u++){c+=d[u].n;if(c>=tot*.995)return Math.max(20,Math.min(60,Math.ceil(u/5)*5))}return 30}
function distChart(d,netd,bands,opts={}){
  const W=1180,H=300,L=46,R=52,T=24,B=40,maxU=opts.maxU||rangeU(d);
  const iw=W-L-R,ih=H-T-B,bw=iw/maxU;
  const tot=d.reduce((s,x)=>s+x.n,0)||1, shares=d.map(x=>st.unit==='share'?x.n/tot:x.n);
  const sy=nice(0,Math.max(...shares.slice(1,maxU+1)),4),ymax=sy.hi;
  const yl=v=>st.unit==='share'?+(v*100).toFixed(1)+'%':v>=10000?+(v/10000).toFixed(1)+'万':int(v);
  const costs=[];for(let u=1;u<=maxU;u++){if(d[u].n>=30)costs.push(d[u].fee/d[u].n);if(netd[u].n>=30)costs.push(netd[u].fee/netd[u].n)}
  const cy=nice(Math.min(...costs),Math.max(...costs),4),cmin=cy.lo,cmax=cy.hi;
  const x=u=>L+(u-1)*bw, ys=v=>T+ih-(v/ymax)*ih, yc=v=>T+ih-((v-cmin)/(cmax-cmin))*ih;
  let g='';
  for(const v of sy.ticks){const y=ys(v);g+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="var(--line2)"/><text x="${L-6}" y="${y+4}" text-anchor="end">${yl(v)}</text>`}
  for(const c of cy.ticks)g+=`<text x="${W-R+6}" y="${yc(c)+4}">${c.toFixed(2)}</text>`;
  for(let u=1;u<=maxU;u++){const b=bandOf(bands,u),cls=b>=0?bands[b].cls:'low',h=ih-(ys(shares[u])-T);
    g+=`<rect x="${x(u)+1}" y="${ys(shares[u])}" width="${bw-2}" height="${Math.max(0,h)}" class="b-${cls}" rx="2"><title>${u===60?'5.9kg以上':((u-1)/10).toFixed(1)+'–'+(u/10).toFixed(1)+'kg'}：${int(d[u].n)}票，占${pct(d[u].n/tot)}${d[u].n?'，单票'+fmt(d[u].fee/d[u].n,3)+'元':''}</title></rect>`;
    if(u%5===0)g+=`<text x="${x(u)+bw}" y="${H-B+16}" text-anchor="middle">${(u/10).toFixed(1)}</text>`}
  g+=`<text x="${L}" y="${H-B+16}" text-anchor="middle">0</text><text x="${W-R}" y="${H-6}" text-anchor="end" class="lbl">结算重量 kg</text>`;
  for(const [s,j] of S.steps){if(s*10>maxU)continue;const xx=L+s*10*bw;g+=`<line x1="${xx}" x2="${xx}" y1="${T-6}" y2="${T+ih}" stroke="var(--warn)" stroke-dasharray="4 3"/><text x="${xx>W-R-130?xx-4:xx+4}" text-anchor="${xx>W-R-130?'end':'start'}" y="${T+4}" style="fill:var(--warn)">档位 ${s}kg · +${j.toFixed(2)}元</text>`}
  const line=(dd,minN)=>{let p='',connected=false;for(let u=1;u<=maxU;u++){if(dd[u].n<minN){connected=false;continue}p+=(connected?'L':'M')+(x(u)+bw/2).toFixed(1)+','+yc(dd[u].fee/dd[u].n).toFixed(1);connected=true}return p};
  if(!isAll())g+=`<path d="${line(netd,30)}" fill="none" stroke="var(--ink3)" stroke-width="1.5" stroke-dasharray="5 4"/>`;
  g+=`<path d="${line(d,30)}" fill="none" stroke="var(--r2)" stroke-width="2.2"/>`;
  for(let u=1;u<=maxU;u++)if(d[u].n>=30)g+=`<circle cx="${x(u)+bw/2}" cy="${yc(d[u].fee/d[u].n)}" r="2.6" fill="var(--r2)"/>`;
  g+=`<text x="${L-6}" y="${T-10}" text-anchor="end" class="lbl">${st.unit==='share'?'票量占比':'票数'}</text><text x="${W-4}" text-anchor="end" y="${T-10}" class="lbl">单票成本 元</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="重量分布与单票成本">${g}</svg>`}

function overlayChart(list,maxU=rangeU(Array.from({length:61},(_,u)=>({n:list.reduce((n,s)=>n+(s.d[u]?.n||0),0)})))){
  if(list[0]?.rangeDistribution)return focusOverlay(list);
  const W=1180,H=260,L=46,R=20,T=18,B=36,iw=W-L-R,ih=H-T-B,bw=iw/maxU;
  const series=list.map(s=>{const tot=s.t.n;return s.d.map(x=>st.unit==='share'?x.n/(tot||1):x.n)});
  const sy=nice(0,Math.max(...series.flatMap(a=>a.slice(1,maxU+1))),4),ymax=sy.hi;
  const x=u=>L+(u-.5)*bw,y=v=>T+ih-(v/ymax)*ih;let g='';
  for(const v of sy.ticks)g+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line2)"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end">${st.unit==='share'?+(v*100).toFixed(1)+'%':int(v)}</text>`;
  for(let u=5;u<=maxU;u+=5)g+=`<text x="${L+u*bw}" y="${H-B+16}" text-anchor="middle">${(u/10).toFixed(1)}</text>`;
  for(const [s] of S.steps){if(s*10>maxU)continue;const xx=L+s*10*bw;g+=`<line x1="${xx}" x2="${xx}" y1="${T}" y2="${T+ih}" stroke="var(--warn)" stroke-dasharray="4 3"/><text x="${xx+4}" y="${T+10}" style="fill:var(--warn)">${s}kg</text>`}
  list.forEach((s,k)=>{let p='';for(let u=1;u<=maxU;u++)p+=(p?'L':'M')+x(u).toFixed(1)+','+y(series[k][u]).toFixed(1);g+=`<path d="${p}" fill="none" stroke="${colorOf(s.i)}" stroke-width="2.2"/>`});
  g+=`<text x="${W-R}" y="${H-4}" text-anchor="end" class="lbl">结算重量 kg</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="客户重量分布对比">${g}</svg>`}

function waterfall(steps){ // [{label,v,kind:'base'|'delta'|'end'}]
  const W=560,H=250,L=44,R=12,T=16,B=48,iw=W-L-R,ih=H-T-B;
  let run=0;const bars=steps.map(s=>{if(s.kind==='base'){run=s.v;return {...s,a:0,b:s.v}}if(s.kind==='end')return {...s,a:0,b:s.v};const a=run;run+=s.v;return {...s,a,b:run}});
  const vals=bars.flatMap(b=>b.kind==='delta'?[b.a,b.b]:[b.b]);const ax=nice(Math.min(...vals)-.3,Math.max(...vals),4),vmin=ax.lo,hi=ax.hi;
  const y=v=>T+ih-((v-vmin)/(hi-vmin))*ih,bw=iw/bars.length;let g='';
  for(const v of ax.ticks)g+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line2)"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end">${v.toFixed(2)}</text>`;
  bars.forEach((b,k)=>{const top=y(Math.max(b.a,b.b)),bot=y(b.kind==='delta'?Math.min(b.a,b.b):vmin);const col=b.kind!=='delta'?'var(--c-sub)':b.v>=0?'var(--r2)':'var(--g2)';
    g+=`<rect x="${L+k*bw+bw*.18}" y="${top}" width="${bw*.64}" height="${Math.max(1,bot-top)}" fill="${col}" rx="3"/>`;
    const t=b.kind==='delta'?(b.v>=0?'+':'')+b.v.toFixed(3):b.v.toFixed(3);
    g+=`<text x="${L+k*bw+bw/2}" y="${top-5}" text-anchor="middle" class="lbl">${t}</text><text x="${L+k*bw+bw/2}" y="${H-B+16}" text-anchor="middle" class="lbl">${esc(b.label)}</text>`});
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="成本差异分解">${g}</svg>`}

;
// v34-simulation.js
'use strict';
const SIM_META=[['policy','面单政策（总部明细）','逐票套用总部盈亏明细里的面单政策（返利为负）；明细未到或没对上的运单，按同账号同重量段平均估算'],['facesheet','面单成本','总部面单成本（一般 1.05）减去账单里已收的面单加价 0.1，逐票补上账单之外的部分；只收 0.1 的面单不再加'],['monthly','包月费','总部明细里的包月费逐票计入（随日期变化）；分摊方式与利润页相同'],['subsidy','一客一价补贴','账单标记一客一价的运单，每票减'],['operation','操作成本','全部正常件每票加'],['management','管理成本','全部正常件每票加'],['puhui','新普惠返利','全部正常件每票减（按日均件量对应档位）'],['w115','1–1.5kg 补贴','1–1.5kg 每票减'],['w13','1–3kg 超基数补贴','超过基数的部分每票减，折算到全部 1–3kg'],['tongpiao','通票扣减','全部正常件每票加'],['heavy','重货考核','3kg 以上：不足基数每 kg 罚，超过基数按中转费单价奖励'],['idle','市场闲置费','件量低于指标时每差 1 票罚'],['custom','返利（手工）','手填的每票返利'],['service','售后客服成本','每单拦截 / 退改加'],['addon','退改附加成本摊入客户成本','把退改件账单、退件费、客服成本摊到客户每票']];
// 面单政策生效时，这几项手工政策已含在总部明细里，开关保留但不重复计算（与后端 simulation.COVERED 一致）。
const SIM_COVERED=['subsidy','puhui','w115','w13','tongpiao'];
const simLive=()=>st.result?.simulation?.live;
const simCount=()=>{const live=simLive();return live?Object.values(live).filter(Boolean).length:Object.values(st.sim||{}).filter(x=>x.on).length};
function simPolicyText(sim){const p=sim.policy||{},d=p.data;if(!d)return '<span class="hint">尚无总部盈亏明细，暂不能计入</span>';
 const tot=(p.actual||0)+(p.estimated||0)+(p.none||0);
 return `总部明细 ${d.first.slice(5)}~${d.last.slice(5)} · 实际 ${int(p.actual)} 票 · 估算 ${int(p.estimated)} 票${p.none?` · <span class="up">${int(p.none)} 票早于最早明细，未计</span>`:''}${tot&&p.estimated/tot>.2?'<br><span class="hint">估算占比较高（总部明细一般晚 2~3 天），月底补齐后会自动换成实际值</span>':''}`}
function afterSalesPanel(result){
 const r=result.aftersales,net=r.network,g=r.group,n=r.normalN,divide=v=>n?v/n:null,per=r.per,netPer=net.per,high=net.rate>0&&r.rate>net.rate*1.5;
 const bar=(v,lab,col)=>`<div class="row" style="padding:4px 0"><span style="width:96px">${lab}</span><div style="flex:1;height:12px;background:var(--line2);border-radius:3px;overflow:hidden"><i style="display:block;height:100%;width:${r.rn?v/r.rn*100:0}%;background:${col}"></i></div><span class="num" style="width:110px;text-align:right">${int(v)} 票 · ${pct(r.n?v/r.n:0)}</span></div>`;
 const costs=[['退改件账单费用',r.rfee],['退件费（单独）',r.rbill],[`客服成本 ${result.simulation.items.service.on?'（'+result.simulation.items.service.v+' 元/单）':'<span class="hint">未开模拟</span>'}`,r.service],['<b>合计</b>',r.total]];
 return `<section class="panel" id="afterSales"><div class="panel-head"><h2>退改附加成本（拦截 / 退件 / 退改）</h2><span class="hint">不计入正常件单票成本；可在“成本模拟”中摊入客户成本</span></div><div class="cmp-grid aftersales-grid">
 <div><div class="eyebrow">退改情况</div><div class="v num ${high?'up':''}" style="font-size:26px;font-weight:600">${pct(r.rate)}</div><p class="hint" style="margin:2px 0 8px">网点 ${pct(net.rate)}${g?' · 同组 '+pct(g.rate):''} · 共 ${int(r.rn)} / ${int(r.n)} 票</p>${bar(r.n1,'拦截 + 退改','var(--c-main)')}${bar(r.n2,'仅拦截','var(--c-sub)')}${bar(r.n3,'退改 / 首中心退','var(--c-low)')}</div>
 <div><div class="eyebrow">附加成本</div><div class="kv" style="margin-top:6px"><span class="hint">项目</span><span class="hint">金额</span><span class="hint">摊到每票</span>${costs.map(([k,v])=>`<span>${k}</span><span class="num">${fmt(v)}</span><span class="num">${fmt(divide(v),3)}</span>`).join('')}</div><p class="hint">摊到每票 = 合计 ÷ 正常件 ${int(n)} 票；网点平均 ${fmt(netPer,3)}（不含客服）。</p></div>
 <div><div class="eyebrow">谈判提示</div>${!n?'<div class="ins">当前客户没有正常件，无法摊算每票成本。</div>':high?`<div class="ins warn" style="margin-top:6px"><b>退改率是网点的 ${fmt(r.rate/net.rate,1)} 倍</b><p>每票多出附加成本约 ${fmt(per-netPer,3)} 元。报价时可加收增值费，或约定退改上限 / 退件费由客户承担。</p></div>`:`<div class="ins" style="margin-top:6px"><b>${r.rate<net.rate*.7?'退改率低于网点':'退改率接近网点'}</b><p>每票附加成本 ${fmt(per,3)} 元（网点 ${fmt(netPer,3)}）。${r.rate<net.rate*.7?'可作为优质客户条件。':'无需额外条款。'}</p></div>`}</div></div></section>`;
}
function renderSim(){return NumericInputs.preserve(renderSimPanel)}
function renderSimPanel(){
 const host=$('#simulator');host.hidden=!st.simOpen;if(!st.simOpen||!st.result)return;
 const active=document.activeElement,key=active?.dataset.simv,scroll=host.querySelector('aside')?.scrollTop||0;
 const r=st.result,t=r.overview,sim=r.simulation,K=sim.constants,ret=r.aftersales,sm=st.sim;
 const num=(k,f,step,w=72)=>`<input class="num" type="text" inputmode="decimal" data-number="sim.${k}.${f}" data-committed="${sm[k][f]}" aria-label="${SIM_META.find(x=>x[0]===k)[1]} ${f}" data-simv="${k}.${f}" value="${sm[k][f]}" style="width:${w}px;border:1px solid var(--line);border-radius:6px;padding:3px 6px;background:var(--panel)">`;
 const tier=K.tier;
 const params={subsidy:`${num('subsidy','v',.01)} 元/票`,operation:`${num('operation','v',.01)} 元/票`,management:`${num('management','v',.01)} 元/票`,
  puhui:`${num('puhui','v',.0001)} 元/票 <button class="more" data-simtier="${tier.value}" style="padding:0 0 0 6px">按日均 ${int(K.daily)} 票套用 ${tier.lo}–${tier.hi??'∞'} 万档（${tier.value}）</button>`,
  w115:`${num('w115','v',.01)} 元/票`,w13:`基数 ${num('w13','base',1000,96)} 票 × ${num('w13','v',.01)} 元`,tongpiao:`${num('tongpiao','v',.01)} 元/票`,
  heavy:`基数 ${num('heavy','base',100,90)} kg · 罚 ${num('heavy','rate',.1,56)} 元/kg · 奖励 ${num('heavy','share',.05,56)} × 中转费单价<br><span class="hint">本期 3kg 以上结算重量 ${fmt(K.w3)} kg → ${K.heavyAmount<0?'罚 '+fmt(-K.heavyAmount):'奖 '+fmt(K.heavyAmount)} 元</span>`,
  idle:`指标 ${num('idle','target',10000,110)} 票 · 每差 1 票 ${num('idle','v',.1,56)} 元<br><span class="hint">本期正常件 ${int(K.n)} 票</span>`,custom:`${num('custom','v',.01)} 元/票（减）`,
  policy:simPolicyText(sim),
  monthly:`<span class="seg" style="display:inline-flex">${[[0,'按票数'],[1,'按流向重量段']].map(([v,l])=>`<button data-simflow="${v}" aria-pressed="${+sm.monthly.flow===v}">${l}</button>`).join('')}</span><br>有总部明细按实际，缺明细按同账号估算；早于明细的 ${num('monthly','v',.01)} 元/票`,
  facesheet:`有总部明细按实际，缺明细按同账号估算；早于明细的 ${num('facesheet','v',.01)} 元/票`,
  service:`${num('service','v',.1)} 元/单（本期 ${int(ret.rn)} 单退改）`,addon:`本客户 ${fmt(ret.total)} 元 ÷ ${int(t.n)} 票 = ${fmt(ret.per,3)} 元/票`};
 const live=sim.live||{},polLive=!!live.policy,noData=!sim.policy?.data;
 const rows=SIM_META.map(([k,label,desc])=>{const covered=polLive&&SIM_COVERED.includes(k),dead=k==='policy'&&noData,on=sm[k].on&&!covered&&!dead,e=sim.effects[k];return `<div class="sim-row ${on?'on':''} ${covered||dead?'covered':''}"><button class="switch" role="switch" aria-checked="${on}" data-simk="${k}" aria-label="${label}" ${covered||dead?'disabled':''}></button><div class="sim-body"><b>${label}</b> <span class="hint">${covered?'已含在面单政策（总部明细）里，不重复计算':desc}</span><div class="sim-params">${covered?'':params[k]}</div></div><div class="sim-eff num">${covered?'<span class="hint">已含</span>':on?st.pending?'<span class="hint">重算中…</span>':`${signed(t.n?e/t.n:null)}<small>元/票</small><br><span class="hint">${signed(e,2)} 元</span>`:'<span class="hint">未开启</span>'}</div></div>`}).join('');
 host.innerHTML=`<aside class="drawer sim" role="dialog" aria-label="成本模拟"><button class="xbtn" data-sim="close" aria-label="关闭成本模拟">×</button><div><div class="eyebrow">${esc(selName().slice(0,30))} · ${int(t.n)} 票</div><h3>成本模拟</h3><p class="hint" style="margin:4px 0 0">打开开关即时重算成本分析。面单政策默认计入；比价指标（比网点贵 / 便宜、▲▼）仍按账单费用。</p><span class="hint sim-status" role="status">${st.pending?'正在重算…':''}</span></div><div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">${[['账单单票',fmt(t.avgSystem,3),''],['模拟调整',signed(sim.per),sim.count+' 项开启'],['模拟后单票',fmt(t.avg,3),'']].map(([k,v,n])=>`<div class="kpi"><span class="k">${k}</span><span class="v num" style="font-size:20px">${v}</span><span class="s">${n}</span></div>`).join('')}</div><div class="sim-list">${rows}</div><div style="display:flex;gap:8px;flex-wrap:wrap">${btn('其余全部关闭','data-sim="reset"')}<button class="btn primary" data-sim="save" ${st.pending||st.error?'disabled':''}>保存为默认</button></div></aside>`;
 host.querySelector('aside').scrollTop=scroll;
 if(key)host.querySelector(`[data-simv="${key}"]`)?.focus({preventScroll:true});
}
function simulationChanged(){qs.context=null;qs.result=null;qs.saved=null;qs.overrides={};schedule('成本模拟');renderSim()}
document.addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||t.disabled)return;
 if(t.dataset.simk){st.sim[t.dataset.simk].on=!st.sim[t.dataset.simk].on;simulationChanged();return}
 if(t.dataset.simflow!=null){st.sim.monthly.flow=+t.dataset.simflow;simulationChanged();return}
 if(t.dataset.simtier){st.sim.puhui.v=+t.dataset.simtier;simulationChanged();return}
 const action=t.dataset.sim;if(!action)return;
 if(action==='open'){closeDrawer(false);st.simOpen=true;renderSim();return}
 if(action==='close'){st.simOpen=false;renderSim();return}
 if(action==='reset'){Object.entries(st.sim).forEach(([k,x])=>x.on=k==='policy');simulationChanged();return}
 if(action==='save'){if(!NumericInputs.validate($('#simulator')))return;t.disabled=true;try{await api('config',{...st.meta.config,simulation:st.sim,expectedVersion:st.meta.dataVersion});await reloadMeta();cfgDraft=null;toast('已保存成本模拟默认值');schedule('保存模拟默认')}catch(e){toast(e.message)}finally{renderSim()}}
});
document.addEventListener('numericcommit',e=>{const t=e.target;if(!t.dataset.simv)return;const [k,f]=t.dataset.simv.split('.');st.sim[k][f]=e.detail;simulationChanged()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&st.simOpen){st.simOpen=false;renderSim()}});

;
// v34-inputs.js
/* Decimal drafts survive async rendering; only committed numbers enter calculations. */
'use strict';
const NumericInputs=(()=>{
 const drafts=new Map(),timers=new Map();let restoring=false;
 const key=t=>t?.dataset?.number;
 function error(t,bad){t.setAttribute('aria-invalid',String(bad));t.setCustomValidity(bad?'请输入不小于 0 的数字':'');let note=t.nextElementSibling;if(note?.classList.contains('numeric-error'))note.remove();if(bad){note=document.createElement('span');note.className='numeric-error';note.setAttribute('role','alert');note.textContent='请输入不小于 0 的数字';t.after(note)}}
 function commit(t){const k=key(t);if(!k||t.disabled)return true;clearTimeout(timers.get(k));timers.delete(k);const raw=t.value,valid=V3.validNumber(raw);drafts.set(k,raw);error(t,!valid);if(!valid)return false;const v=Number(raw);if(t.dataset.committed===String(v))return true;t.dataset.committed=String(v);t.dispatchEvent(new CustomEvent('numericcommit',{bubbles:true,detail:v}));return true}
 function preserve(fn){if(restoring)return fn();const a=document.activeElement,k=key(a),id=a?.id,search=id==='custSearch'?{value:a.value,open:a.getAttribute('aria-expanded')==='true'}:null,pos=a?.selectionStart,end=a?.selectionEnd;
   document.querySelectorAll('[data-number]').forEach(t=>{if(key(t))drafts.set(key(t),t.value)});
   restoring=true;try{fn();document.querySelectorAll('[data-number]').forEach(t=>{if(drafts.has(key(t))&&(key(t)===k||timers.has(key(t))||!V3.validNumber(drafts.get(key(t))))){t.value=drafts.get(key(t));if(!V3.validNumber(t.value))error(t,true)}});const next=k?[...document.querySelectorAll('[data-number]')].find(t=>key(t)===k):id?document.getElementById(id):null;if(next&&!next.disabled){if(search)next.value=search.value;next.focus({preventScroll:true});if(search){search.open?comboRender():comboClose()}if(pos!=null&&next.setSelectionRange)try{next.setSelectionRange(pos,end)}catch{}}}finally{restoring=false}}
 function validate(root=document){let valid=true;root.querySelectorAll('[data-number]:not(:disabled)').forEach(t=>{const ok=V3.validNumber(t.value);error(t,!ok);if(!ok)valid=false});return valid}
 document.addEventListener('input',e=>{const t=e.target,k=key(t);if(!k)return;drafts.set(k,t.value);delete t.dataset.committed;clearTimeout(timers.get(k));error(t,false);timers.set(k,setTimeout(()=>{const current=[...document.querySelectorAll('[data-number]')].find(x=>key(x)===k);if(current)commit(current)},500))});
 document.addEventListener('focusout',e=>{if(!restoring&&key(e.target))commit(e.target)});
 document.addEventListener('keydown',e=>{if(e.key==='Enter'&&key(e.target)){e.preventDefault();commit(e.target)}});
 return {commit,preserve,validate,clear(prefix=''){document.querySelectorAll('[data-number]').forEach(t=>{if(key(t).startsWith(prefix))t.removeAttribute('data-number')});for(const k of drafts.keys())if(k.startsWith(prefix)){drafts.delete(k);clearTimeout(timers.get(k));timers.delete(k)}}};
})();

;
// v34-history.js
'use strict';
const tip=text=>`<button type="button" class="tip" data-tip="${V3.esc(text)}" aria-label="说明：${V3.esc(text)}" aria-expanded="false" aria-describedby="pop">?</button>`;
function deltaText(k,v){return v==null?'—':k==='n'||k==='daily'?signed(v*100,1)+'%':k==='criticalShare'||k==='mainShare'?signed(v*100,1)+' 个百分点':signed(v,k==='avgW'?2:3)+(k==='avgW'?' kg':k==='avg'?' 元（账单）':'')}
function periodDelta(r,k){const p=r.previous;if(!p?.enabled)return '';return `<div class="delta">${p.summary?.n<300?`上期仅 ${int(p.summary.n)} 票，不比较`:`较 ${esc(p.range?.label||'上期')} <span class="${p.delta?.[k]>0?'up':p.delta?.[k]<0?'down':''}">${deltaText(k,p.delta?.[k])}</span>`}</div>`}
function historyPanel(r){const h=r.history;if(!h?.months?.length)return `<section class="panel"><h2>历史对比</h2><p class="hint">当前范围以前暂无寄件月份数据。</p></section>`;
 const a=h.current,b=h.previous,band=h.mainBand,bl=band.hi==null?`${band.lo}kg以上`:`${band.lo}–${band.hi}kg`,label=m=>esc(m);
 const values=x=>[int(x.n),int(x.daily),fmt(x.avgW),fmt(x.avg,3),pct(x.criticalShare),pct(x.mainShare)];
 const delta=h.delta?['n','daily','avgW','avg','criticalShare','mainShare'].map(k=>`<td class="num ${h.delta[k]>0?'up':h.delta[k]<0?'down':''}">${deltaText(k,h.delta[k]).replace(' kg','').replace(' 元（账单）','')}</td>`).join(''):`<td colspan="6">${label(b.month)} 仅 ${int(b.n)} 票，样本太少，不做比较</td>`;
 const bins=a.distribution.map((v,i)=>({i,a:v,b:b.distribution[i]})).filter(x=>Math.max(x.a,x.b)>=.01),max=Math.max(.01,...bins.flatMap(x=>[x.a,x.b]));
 return `<section class="panel" id="historyPanel"><div class="panel-head"><h2>历史对比</h2><span class="hint">按寄件月份 · 只含正常件 · 单票为账单费用 · 截至 ${label(a.month)}</span></div><div class="history-grid"><div><div class="tw"><table class="list fin"><thead><tr>${['月份','发件量','日均','均重 kg','账单单票 元','刚超档件占比',bl+' 占比'].map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${h.months.map(x=>`<tr><td>${esc(x.month)}</td>${values(x).map(v=>`<td class="num">${v}</td>`).join('')}</tr>`).join('')}<tr class="total"><td>变化</td>${delta}</tr></tbody></table></div>${h.hiddenMonthCount>0?`<p class="hint">另有 ${int(h.hiddenMonthCount)} 个零星月份（不足当月 10%，多为补录件）未列出</p>`:''}<p class="hint">${h.delta?`单票成本较 ${label(b.month)} ${h.delta.avg==null?'暂无本期样本':`${h.delta.avg>=0?'上升':'下降'} ${fmt(Math.abs(h.delta.avg),3)} 元`}；均重 ${deltaText('avgW',h.delta.avgW)}，刚超档件占比 ${deltaText('criticalShare',h.delta.criticalShare)}。`:'上期样本不足，暂不判断价格和重量变化。'} 当前主要重量段：${bl}。</p></div><div><div class="legend"><b>重量结构变化</b><span><i class="sw" style="background:var(--c-low)"></i>${label(b.month)}</span><span><i class="sw" style="background:var(--c-main)"></i>${label(a.month)}</span></div>${bins.map(x=>`<div class="hbar"><span class="num">${h.bands?esc(h.bands[x.i].label):x.i===11?'5.5kg以上':`${x.i*.5}–${(x.i+1)*.5}kg`}</span><div class="hb"><i class="prev" style="width:${x.b/max*100}%" title="${pct(x.b)}"></i><i class="cur" style="width:${x.a/max*100}%" title="${pct(x.a)}"></i></div><span class="hv num">${pct(x.a)}${h.delta?`<small class="${x.a>x.b?'up':'down'}" title="变化（百分点）">${signed((x.a-x.b)*100,1)}</small>`:''}</span></div>`).join('')||'<p class="hint">没有重量分布数据</p>'}</div></div></section>`;
}
function chartControls(){return `<div class="seg" style="margin-left:auto" aria-label="重量图纵轴">${['share','count'].map(k=>`<button data-unit="${k}" aria-pressed="${st.unit===k}">${k==='share'?'占比':'票量'}</button>`).join('')}</div>`}
function heatControls(){return `<div class="seg" aria-label="格子小字">${[['count','票量'],['share','占比'],['weight','均重']].map(([k,n])=>`<button data-heatunit="${k}" aria-pressed="${st.heatUnit===k}">${n}</button>`).join('')}</div>`}
function cellSub(c,total){return st.heatUnit==='weight'?fmt(c.avgW)+'kg':st.heatUnit==='count'?int(c.n)+'票':pct(total?c.n/total:0)}
function ranking(r){const compare=r.previous?.enabled,sort=st.rankSort,value=s=>sort==='n'?s.total.n:s.previous?.delta?.[sort==='nChange'?'n':sort];
 const list=r.ranking.slice().sort((a,b)=>{const x=value(a),y=value(b);return x==null?(y==null?0:1):y==null?-1:(st.rankAsc?1:-1)*(x-y)||b.total.n-a.total.n});
 const changeCell=(s,k)=>s.previous?.n<300?(s.previous.n?`上期仅 ${int(s.previous.n)} 票`:'新客户'):deltaText(k,s.previous?.delta?.[k]).replace(' 元（账单）','');
 const headers=['客户','分群','票数','日均','占网点','均重 kg','主要重量','账单单票 元','比网点贵 / 便宜','刚超档','退改率','附加成本/票'];
 if(compare)headers.push('发件量较上期','单票较上期');
 return `<section class="panel"><div class="panel-head"><h2>客户排行</h2><span class="hint">点一行进入该客户；变化按账单费用比较</span></div><div class="tw"><table class="list"><thead><tr>${headers.map((t,i)=>`<th>${i===2||i>=12?`<button class="sort" data-ranksort="${i===2?'n':i===12?'nChange':'avg'}">${t} ↕</button>`:t}</th>`).join('')}</tr></thead><tbody>${(st.rankAll?list:list.slice(0,30)).map(s=>`<tr class="click" tabindex="0" data-solo="${esc(s.name)}"><td>${esc(s.name)}</td><td>${s.total.n>=r.settings.parameters.minGroupN?esc(s.key):'<span class="hint">小客户</span>'}</td>${[int(s.total.n),int(s.daily),pct(s.total.n/r.network.n),fmt(s.avgW),esc(s.main),fmt(s.avg,3),signed(s.gap),pct(s.critical.n/s.total.n),pct(s.returnRate),fmt(s.returnPer,3),...(compare?[changeCell(s,'n'),changeCell(s,'avg')]:[])].map(v=>`<td class="num">${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div><button class="more" id="rankMore">${st.rankAll?'只看前 30 个':'展开全部 '+(r.rankingCount||r.ranking.length)+' 个客户'}</button></section>`;
}

;
// v34-regions.js
'use strict';
const SKINS=[['navy','深蓝','冷灰底、海军蓝强调，默认'],['ledger','账簿','米白纸色、墨褐与皮革棕，标题宋体']];
const AP={skin:'navy',mode:'system'};
try{const saved=JSON.parse(localStorage.getItem('cost-studio-appearance')||'{}');if(['navy','ledger'].includes(saved.skin))AP.skin=saved.skin;if(['system','light','dark'].includes(saved.mode))AP.mode=saved.mode}catch{}
function applyAppearance(){const r=document.documentElement;r.dataset.skin=AP.skin;if(AP.mode==='system')delete r.dataset.theme;else r.dataset.theme=AP.mode;try{localStorage.setItem('cost-studio-appearance',JSON.stringify(AP))}catch{}}
applyAppearance();
function renderAppearance(){document.querySelector('#skins').innerHTML=SKINS.map(([k,l])=>`<button class="sw-skin sk-${k}" data-skinpick="${k}" aria-pressed="${AP.skin===k}" title="主题：${l}" aria-label="主题：${l}"></button>`).join('')}
function appearancePanel(){return `<section class="panel"><div class="panel-head"><h2>外观</h2><span class="hint">只影响你自己的浏览器；导出的 A4 报告始终用浅色打印</span></div><div class="ap-grid"><div class="field"><span class="lab">主题</span><div class="skin-cards">${SKINS.map(([k,l,d])=>`<button class="skin-card sk-${k}" data-skinpick="${k}" aria-pressed="${AP.skin===k}"><span class="sk-prev" aria-hidden="true"><i></i><i></i><i></i></span><b>${l}</b><span class="hint">${d}</span></button>`).join('')}</div></div><div class="field"><span class="lab">明暗</span><div class="seg">${[['system','跟随系统'],['light','浅色'],['dark','深色']].map(([k,l])=>`<button data-modepick="${k}" aria-pressed="${AP.mode===k}">${l}</button>`).join('')}</div></div></div></section>`}
function activeZones(cfg=st.meta.config.regionGroups){return cfg.schemes[cfg.active].groups}
function visibleZones(cfg=st.meta.config.regionGroups){const gs=activeZones(cfg),hmt=['香港','澳门','台湾'];return cfg.showHMT?gs:gs.filter(g=>(!g.provinces.length&&!g.hmtGroup)||g.provinces.some(p=>!hmt.includes(short(p)))).map(g=>({...g,provinces:g.provinces.filter(p=>!hmt.includes(short(p)))}))}

function zoneControls(){const cfg=st.meta.config.regionGroups,z=visibleZones(),quick=cfg.active==='default'&&z.some(g=>g.name.includes('四区')||g.name.includes('五区'));return `<div class="field zrange"><span class="lab">测算范围 ${tip('取消某个区域后，所有成本、历史、退改和网点参考按剩余流向重新计算；数据不会删除。未分组省份继续参与。')}</span><div class="zchips">${z.map(g=>`<button class="zchip" data-zone="${esc(g.name)}" aria-pressed="${!st.excludeZones.includes(g.name)}" title="${esc(g.provinces.join('、'))}">${esc(g.name)}</button>`).join('')}${quick?btn('排除偏远（四、五区）','data-zremote'):btn('恢复全部','data-zall')}</div></div>`}
function zoneBanner(){if(st.pending)return '';const r=st.result,e=r?.zones?.excluded.selected;if(!r?.scope.excludeZones.length)return '';return `<div class="zbanner"><b>已排除 ${r.scope.excludeZones.map(esc).join('、')}</b><span>所选 ${int(e.n)} 票（${pct(e.share)}），网点 ${int(r.zones.excluded.network.n)} 票（${pct(r.zones.excluded.network.share)}）不参与测算</span><button class="linkbtn" data-zall>恢复全部</button></div>`}
function zonePanel(r){const zs=r.zones.rows.map(z=>({...z,distribution:r.weightRange?z.rangeDistribution:z.distribution})),max=Math.max(.01,...zs.flatMap(z=>z.distribution.map(n=>z.n?n/z.n:0)));return `<section class="panel" id="zonePanel"><div class="panel-head"><h2>区域分布</h2><span class="hint">按流向区域分组 · 单票为账单费用 · 小图为${r.weightRange?esc(r.rangeLabel):'全部重量'}的票量结构 · 保留排除前数据供对照</span></div><div class="tw"><table class="list fin zt"><thead><tr>${['区域','票数','占比','均重 kg','账单单票 元','每公斤 元','网点该区单票 元','重量结构',''].map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${zs.map(z=>`<tr class="${z.included?'':'off'}"><th><b>${esc(z.name)}</b><span class="hint"> ${esc(z.provinces.slice(0,4).join(' '))}${z.provinces.length>4?' 等 '+z.provinces.length+' 省':''}</span></th><td class="num">${int(z.n)}</td><td><div class="zbar"><i style="width:${z.share*100}%"></i></div><span class="num">${pct(z.share)}</span></td><td class="num">${fmt(z.avgW)}</td><td class="num">${fmt(z.avgSystem,3)}</td><td class="num">${fmt(z.systemPerKg,3)}</td><td class="num">${fmt(z.network.avgSystem,3)}</td><td><svg class="zspark" viewBox="0 0 120 26" role="img" aria-label="${esc(z.name)}重量结构">${z.distribution.map((n,i)=>{const h=z.n?n/z.n/max*24:0;return `<rect x="${i*120/z.distribution.length+1}" y="${25-h}" width="${Math.max(.5,120/z.distribution.length-2)}" height="${h}" rx="1"/>`}).join('')}</svg></td><td><button class="zchip sm" data-zone="${esc(z.name)}" aria-pressed="${z.included}">${z.included?'参与测算':'已排除'}</button></td></tr>`).join('')}</tbody></table></div>${r.zones.ungroupedN?`<p class="hint">另有未分组 ${int(r.zones.ungroupedN)} 票照常参与测算，不列入区域视图。</p>`:''}</section>`}
function zoneHeatPanel(r){const rows=r.heat.rows.flatMap(z=>[z,...(st.expandedZones.includes(z.flow)?z.provinces:[])]),fake={...r,level:'zone-render',heat:{...r.heat,rows,rest:null,rowCount:0}};const box=document.createElement('div');box.innerHTML=heatPanel(fake);box.querySelector('.panel-head .hint').textContent='区域按方案顺序排列；展开查看省份，点省份格子查看明细';for(const row of box.querySelectorAll('tbody tr')){const header=row.querySelector('.rowh'),name=header?.textContent;if(r.heat.rows.some(z=>z.flow===name)){row.classList.add('zrow');header.innerHTML=`<button class="ztoggle" data-expandzone="${esc(name)}" aria-expanded="${st.expandedZones.includes(name)}"><span class="car">${st.expandedZones.includes(name)?'▾':'▸'}</span>${esc(name)}</button>`;row.querySelectorAll('[data-flow]').forEach(c=>{c.removeAttribute('data-flow');c.removeAttribute('data-band');c.removeAttribute('tabindex')})}else if(!row.classList.contains('foot'))row.classList.add('zsub')}if(r.zones.ungroupedN)box.insertAdjacentHTML('beforeend',`<p class="hint">区域合计仅含已分组省份；另有未分组 ${int(r.zones.ungroupedN)} 票计入概览。</p>`);return box.innerHTML}
function skeleton(){return `<section class="skeleton" role="status" aria-label="正在计算成本"><div class="sk-cards">${Array.from({length:8},()=>'<div class="sk sk-card"></div>').join('')}</div><div class="sk sk-panel"></div><div class="sk sk-panel"></div></section>`}
let zoneDraft=null,zoneDirty=false,pickProvince=null,zoneSaving=false;
function zoneConfig(){return zoneDraft||(zoneDraft=JSON.parse(JSON.stringify(st.meta.config.regionGroups)))}
function zoneEditor(){const cfg=zoneConfig(),zs=activeZones(cfg),all=[...new Set([...Object.keys(st.meta.geo||{}).map(short),...activeZones().flatMap(g=>g.provinces)])],un=all.filter(p=>!zs.some(z=>z.provinces.includes(p)));const chip=p=>`<button class="pchip ${pickProvince===p?'picked':''}" draggable="true" data-prov="${esc(p)}" aria-pressed="${pickProvince===p}">${esc(p)}</button>`;const column=(z,i)=>`<div class="zcol ${i<0?'un':''}" data-zdrop="${i}"><div class="zcol-h">${i<0?'<b>未分组</b>':`<input class="zname" data-zname="${i}" value="${esc(z.name)}" aria-label="${esc(z.name)}分组名称">`}<span class="hint num">${z.provinces.length} 省</span><span class="zcol-act">${pickProvince&&!z.provinces.includes(pickProvince)?`<button class="linkbtn" data-zmove="${i}">移到这里</button>`:''}${i>=0?`<button class="linkbtn danger" data-zdel="${i}" ${zs.length<=1?'disabled':''} aria-label="删除${esc(z.name)}">删除</button>`:''}</span></div><div class="pchips">${z.provinces.map(chip).join('')||'<span class="hint">把省份拖到这里</span>'}</div></div>`;return `<section class="panel" id="zoneEditor"><div class="panel-head"><h2>流向区域分组</h2><span class="hint">把省份拖到别的分组，或点省份再点“移到这里”。</span><div class="row"><select id="zoneScheme" aria-label="区域方案">${Object.entries(cfg.schemes).map(([k,v])=>opt(k,k===cfg.active,v.name)).join('')}</select>${zoneDirty?'<span class="hint warn-t">有未保存的修改</span>':''}<button class="btn" data-zadd>新增分组</button><button class="btn" data-zreset>恢复默认分组</button><button class="btn primary" data-zsave ${!zoneDirty||zoneSaving?'disabled':''}>${zoneSaving?'正在保存…':'保存分组'}</button></div></div><div class="hmt-row"><label><input type="checkbox" role="switch" data-hmt ${cfg.showHMT?'checked':''}> 在成本分析和报价中显示港澳台</label><span class="hint">关闭时香港、澳门、台湾不参与任何测算；打开后可在测算范围中选择。保存分组后生效。</span></div><div class="zgrid">${zs.map(column).join('')}${column({name:'未分组',provinces:un},-1)}</div><p class="hint">删除分组后省份进入“未分组”，继续参与测算；港澳台仍服从上方开关。保存后全页生效。</p></section>`}
function moveProv(name,index){const zs=activeZones(zoneConfig());if(!name||index>=zs.length||index< -1)return;const available=[...Object.keys(st.meta.geo||{}).map(short),...zs.flatMap(z=>z.provinces)];if(!available.includes(name))return;zs.forEach(z=>z.provinces=z.provinces.filter(p=>p!==name));if(index>=0)zs[index].provinces.push(name);zoneDirty=true;pickProvince=null;render()}
function toggleZone(name){const off=new Set(st.excludeZones);if(off.has(name))off.delete(name);else {if(visibleZones().length-off.size<=1){toast('至少保留一个区域参与测算');return}off.add(name)}st.excludeZones=[...off];st.expandedZones=[];schedule('切换区域范围')}
let tipFor=null;
function hideTip(){const p=document.querySelector('#pop');if(p)p.hidden=true;if(tipFor)tipFor.setAttribute('aria-expanded','false');tipFor=null}
function showTip(b){if(tipFor===b){hideTip();return}hideTip();tipFor=b;const p=document.querySelector('#pop');p.textContent=b.dataset.tip;p.hidden=false;b.setAttribute('aria-expanded','true');const r=b.getBoundingClientRect(),w=Math.min(300,innerWidth-24);p.style.width=w+'px';p.style.left=Math.max(12,Math.min(r.left+scrollX-12,scrollX+innerWidth-w-12))+'px';p.style.top=(r.bottom+scrollY+8)+'px'}
document.addEventListener('click',e=>{const b=e.target.closest('.tip');if(b){e.stopImmediatePropagation();e.preventDefault();showTip(b)}else if(tipFor&&!e.target.closest('#pop'))hideTip()},true);
window.addEventListener('resize',hideTip);document.addEventListener('scroll',hideTip,true);document.addEventListener('keydown',e=>{if(e.key==='Escape')hideTip()});
document.addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||t.disabled)return;
 if(t.dataset.skinpick){AP.skin=t.dataset.skinpick;applyAppearance();if(st.page==='data')captureSettings();render();return}
 if(t.dataset.modepick){AP.mode=t.dataset.modepick;applyAppearance();captureSettings();render();return}
 if(t.dataset.zone){toggleZone(t.dataset.zone);return}
 if(t.hasAttribute('data-zall')){st.excludeZones=[];schedule('恢复全部区域');return}
 if(t.hasAttribute('data-zremote')){st.excludeZones=visibleZones().filter(z=>z.name.includes('四区')||z.name.includes('五区')).map(z=>z.name);if(st.excludeZones.length===visibleZones().length)st.excludeZones.pop();schedule('排除偏远区域');return}
 if(t.dataset.expandzone){const n=t.dataset.expandzone;st.expandedZones=st.expandedZones.includes(n)?st.expandedZones.filter(x=>x!==n):[...st.expandedZones,n];render();return}
 if(t.dataset.prov){captureSettings();pickProvince=pickProvince===t.dataset.prov?null:t.dataset.prov;render();return}
 if(t.dataset.zmove!==undefined){moveProv(pickProvince,+t.dataset.zmove);return}
 if(t.dataset.zdel!==undefined){activeZones(zoneConfig()).splice(+t.dataset.zdel,1);zoneDirty=true;render();return}
 if(t.hasAttribute('data-zadd')){const zs=activeZones(zoneConfig());let n=1;while(zs.some(z=>z.name==='新区域'+n))n++;zs.push({name:'新区域'+n,provinces:[]});zoneDirty=true;render();return}
 if(t.hasAttribute('data-zreset')){zoneConfig().active='default';zoneConfig().schemes.default={name:'五区制',groups:[['一区','上海 江苏 浙江 安徽'],['二区','广东 福建 江西 山东 湖北 河北 北京 河南 天津 湖南'],['三区','山西 陕西 重庆 贵州 辽宁 广西 云南 四川 吉林 黑龙江'],['四区','内蒙古 甘肃 青海 宁夏 海南'],['五区','新疆 西藏'],['港澳台','香港 澳门 台湾']].map(([name,p])=>({name,provinces:p.split(' '),...(name==='港澳台'?{hmtGroup:true}:{})}))};zoneDirty=true;render();return}
 if(t.hasAttribute('data-zsave')){zoneSaving=true;render();try{await api('config',{...st.meta.config,regionGroups:zoneConfig(),expectedVersion:st.meta.dataVersion});await reloadMeta();zoneDraft=null;zoneDirty=false;pickProvince=null;if(cfgDraft)cfgDraft.regionGroups=JSON.parse(JSON.stringify(st.meta.config.regionGroups));toast('区域分组已保存，返回分析时自动重算')}catch(err){toast(err.message)}finally{zoneSaving=false;render()}}
});
document.addEventListener('change',e=>{const t=e.target;if(t.hasAttribute('data-hmt')){zoneConfig().showHMT=t.checked;zoneDirty=true;render()}if(t.dataset.zname!==undefined){activeZones(zoneConfig())[+t.dataset.zname].name=t.value;zoneDirty=true;render()}if(t.id==='zoneScheme'){zoneConfig().active=t.value;zoneDirty=true;render()}});
document.addEventListener('dragstart',e=>{const p=e.target.closest('[data-prov]');if(p)e.dataTransfer.setData('text/plain',p.dataset.prov)});
document.addEventListener('dragover',e=>{if(e.target.closest('[data-zdrop]'))e.preventDefault()});
document.addEventListener('drop',e=>{const z=e.target.closest('[data-zdrop]');if(z){e.preventDefault();moveProv(e.dataTransfer.getData('text/plain'),+z.dataset.zdrop)}});
window.addEventListener('beforeunload',e=>{if(zoneDirty){e.preventDefault();e.returnValue=''}});

;
// v34-report.js
'use strict';
// Capture once. Printing, pagination and Excel all use this exact response.
const exportState={open:false,capture:null,mods:[],rows:'all',rankRows:'top',excel:false};
function reportItems(r){return [r.heavyCost?['heavy','重货成本表','正常件账单费用，首重与续重，未含模拟']:null,['overview','概览指标','票数、日均、均重、成本与网点参考'],['insights','要点','当前重量和成本的主要发现'],['zones','区域分布','区域票量、成本与参与测算范围'],['history','历史对比','按月发件量、均重、单票及重量变化'],['dist','重量分布与成本','范围内重量分布与成本曲线'],r.bandMeasure?['measure','重量段测算','自选分段、流向和每票调整的推演']:null,['heat','流向 × 重量段成本','全部省份或区域与重量段同页比较'],['aftersales','退改附加成本','拦截、退件、退改及摊到每票'],r.mode==='multi'?['compare','客户对比','各客户主要指标与差异拆解']:null,r.mode==='all'?['ranking','客户排行','默认按当前排序取前 30 名']:null].filter(Boolean)}
function reportScope(r){return r.scope.excludeZones.length?'已排除 '+r.scope.excludeZones.join('、'):'全部流向'}
function reportName(r){return (r.mode==='all'?'全部客户':r.customers.join('、'))+' · '+r.rangeLabel}
function reportDate(r){return `${r.scope.dateBasis==='handover'?'交件业务日':'寄件'} ${r.scope.start||'不限'} 至 ${r.scope.end||'不限'}`}
function exportPanel(){const r=exportState.capture.r;return `<aside class="drawer exp" role="dialog" aria-modal="true" aria-label="导出分析报告"><button class="xbtn" data-export="close" aria-label="关闭导出">×</button><div><div class="eyebrow">导出</div><h3>分析报告 · A4</h3><p class="hint">${esc(reportName(r))} · ${esc(reportDate(r))} · ${esc(reportScope(r))}</p></div><fieldset class="expf"><legend>包含的内容 <span class="hint">· 已选 ${exportState.mods.length} 项</span></legend>${reportItems(r).map(([k,l,d])=>`<label class="expi"><input type="checkbox" data-expmod="${k}" ${exportState.mods.includes(k)?'checked':''}><span><b>${l}</b><span class="hint">${d}</span></span></label>${k==='ranking'?`<label class="expi" style="margin-left:24px"><input type="checkbox" data-exprank ${exportState.rankRows==='all'?'checked':''} ${exportState.mods.includes('ranking')?'':'disabled'}><span>全部客户<span class="hint">勾选后包含全部 ${r.rankingCount||r.ranking.length} 个客户，报告与 Excel 同步</span></span></label>`:''}`).join('')}</fieldset><fieldset class="expf"><legend>流向表范围</legend><div class="seg"><button data-exprows="top" aria-pressed="${exportState.rows==='top'}">前 12 个流向，其余合并</button><button data-exprows="all" aria-pressed="${exportState.rows==='all'}">全部流向（一页）</button></div><p class="hint">省级、区域视图的流向 × 重量段固定排在一张横向 A4；市级流向过多时按页拆分并重复表头。</p></fieldset><label class="expi"><input type="checkbox" data-expexcel ${exportState.excel?'checked':''}><span><b>同时下载 Excel 数据</b><span class="hint">每个模块一张工作表，数值格式、冻结表头</span></span></label><p class="hint">内部分析，包含客户名称和成本。此报告与客户报价表用途不同。</p><div class="exp-act"><button class="btn" data-export="close">取消</button><button class="btn primary" data-export="make" ${exportState.mods.length?'':'disabled'}>生成报告</button></div></aside>`}
function drawExport(){document.querySelector('#drawer').hidden=false;document.querySelector('#drawer').innerHTML=exportPanel()}
function reportSections(){const {r,view}=exportState.capture,old={};for(const k of Object.keys(view)){old[k]=st[k];st[k]=view[k]}
 const prior=st.result,rendering=st.rendering,dec=st.dec;mobile.report=true;st.result=r;st.rendering=true;st.dec=null;
 try{const h=r.heat,rr={...r,heat:{...h,rows:exportState.rows==='all'||r.level==='zone'?h.allRows:h.allRows.slice(0,12),rest:exportState.rows==='all'||r.level==='zone'?null:h.topRest}};
  const builders={heavy:()=>heavyCostPanel(r),measure:()=>bandMeasurePanel(r,view.bandChanges),overview:()=>kpis(r),insights:()=>insights(r),zones:()=>zonePanel(r),history:()=>historyPanel(r),dist:()=>chartPanel(r),heat:()=>heatPanel(rr),aftersales:()=>afterSalesPanel(r),compare:()=>comparePage(r),ranking:()=>{const all=st.rankAll;st.rankAll=exportState.rankRows==='all';try{return ranking(r)}finally{st.rankAll=all}}};let no=0;const out=[];
  for(const [k,title] of reportItems(r)){if(!exportState.mods.includes(k))continue;no++;const box=document.createElement('div');box.innerHTML=builders[k]();
   // Preserve table labels, replace controls with their displayed text.
   box.querySelectorAll('.ztoggle,.sort').forEach(b=>b.replaceWith(document.createTextNode(b.textContent)));
   box.querySelectorAll('.zchip').forEach(b=>b.replaceWith(document.createTextNode(b.getAttribute('aria-pressed')==='true'?'参与':'已排除')));
   box.querySelectorAll('select').forEach(s=>s.replaceWith(document.createTextNode(s.selectedOptions[0]?.textContent||'')));
   box.querySelectorAll('.badj').forEach(n=>n.replaceWith(document.createTextNode(n.value||'0')));box.querySelectorAll('.band-ctl').forEach(n=>n.remove());box.querySelectorAll('.hide-adjust').forEach(n=>{n.classList.remove('hide-adjust');n.classList.add('show-adjust')});
   box.querySelectorAll('button,.seg,input,.tip,.more').forEach(n=>n.remove());box.querySelectorAll('[tabindex]').forEach(n=>n.removeAttribute('tabindex'));
   box.querySelectorAll('[data-flow],[data-solo]').forEach(n=>{n.removeAttribute('data-flow');n.removeAttribute('data-solo')});
   const parts=k==='compare'?[...box.children].flatMap(n=>n.matches('.cmp-grid')?[...n.children]:[n]):[box];
   parts.forEach((part,i)=>{const label=part.querySelector('h2')?.textContent||title;part.querySelectorAll('h2').forEach(n=>n.remove());part.querySelectorAll('.panel').forEach(n=>n.classList.remove('panel'));part.classList.remove('panel');
    const section=document.createElement('section');section.className='rs';section.dataset.module=k;section.innerHTML=`<h3><span class="num">${no}</span>${esc(k==='compare'?label:k==='ranking'?title+(exportState.rankRows==='all'?' · 全部客户':' · 前 30 名'):title)}${i?' <span class="rsub">（续）</span>':''}</h3>`+part.innerHTML;
    if(k==='heat'){section.classList.add('matrix-report');section.querySelector('table').classList.add('rheat');section.querySelectorAll('tbody th.rowh').forEach(th=>{if(!th.closest('.zrow')&&!th.closest('.foot')&&r.level!=='city')th.textContent=short(th.textContent)});section.querySelectorAll('.dv').forEach(n=>n.textContent=n.textContent.startsWith('▲')?'▲':'▼')}
    out.push({node:section,land:true,one:k==='heat'&&r.level!=='city',matrix:k==='heat'});
   });
  }return out;
 }finally{for(const k of Object.keys(view))st[k]=old[k];st.result=prior;st.rendering=rendering;st.dec=dec;mobile.report=false}
}
function reportBandChanges(r){return r.bandMeasure?r.bandMeasure.bands.map((b,i)=>{const v=Number(exportState.capture.view.bandChanges[i]||0);return v?b.label+' '+signed(v,2)+' 元/票':null}).filter(Boolean).join('；'):''}
function reportCover(r){const c=document.createElement('div');c.className='rcover';c.innerHTML=`<div class="eyebrow">出港成本分析报告 · 内部分析</div><h1>${esc(reportName(r))}</h1><dl class="rmeta"><div><dt>统计期间</dt><dd>${esc(reportDate(r))}</dd></div><div><dt>流向范围</dt><dd>${esc(reportScope(r))}</dd></div><div><dt>成本口径</dt><dd>正常件 · ${r.simulation.count?`账单费用 ± ${r.simulation.count} 项成本模拟`:'账单费用，未开模拟'}；退改另列</dd></div><div><dt>数据版本</dt><dd>${r.version} · ${esc(r.generatedAt)}</dd></div></dl>${r.bandMeasure?`<p class="rsub">测算分段：${esc(({smart:'智能分段',preset:'预设分段',custom:'自定义',equal:'等宽'})[r.bandMeasure.spec.mode])} · 分段点 ${r.bandMeasure.spec.breakpoints.join(', ')||r.bandMeasure.bands.filter(b=>b.hi!=null).map(b=>b.hi).join(', ')} kg · 测算流向：${r.bandMeasure.allSelected?'全部':esc(r.bandMeasure.provinces.map(short).join('、')||'未选流向')} · 每票调整：${esc(reportBandChanges(r)||'无')}。测算调整为推演值，只影响“重量段测算”模块。</p>`:''}<p class="rsub">重量范围：${esc(r.rangeLabel)}（左开右闭）；成本口径：${{auto:'自动',ticket:'按票',kg:'按公斤'}[exportState.capture.view.costUnit]}，自动分界${r.costUnitLine}kg。重货表只含账单费用；按真实重量逐票等权线性拟合，不足20票或重量集中不拟合。金额单位：元/票、元/kg或元；税口径未确认。历史对比按寄件月份；区域分布保留排除前数据供对照，其余按剩余流向计算。</p>`;return c}
function newReportSheet(land,r){const sh=document.createElement('article');sh.className='sheet land';sh.innerHTML=`<header class="rh"><span><b>出港成本分析</b> · ${esc(reportName(r))}</span><span>${esc(reportDate(r))}</span></header><div class="rbody"></div><footer class="rf"><span>内部分析 · ${esc(reportScope(r))} · ${r.simulation.count?'含模拟':'账单费用'}</span><span class="num"></span></footer>`;return sh}
function reportOverflows(sheet){const b=sheet.querySelector('.rbody'),last=b.lastElementChild;return !!last&&(last.getBoundingClientRect().bottom>b.getBoundingClientRect().bottom+1||b.scrollWidth>b.clientWidth+2)}
function paginateReport(parts,r){const box=document.querySelector('#report .sheets');let page=newReportSheet(true,r);box.append(page);page.querySelector('.rbody').append(reportCover(r));let count=1;
 const fresh=land=>{if(++count>300)throw Error('报告超过 300 页，请缩小分析范围');page=newReportSheet(land,r);box.append(page);return page.querySelector('.rbody')};
 for(const part of parts){let body=page.querySelector('.rbody');if(part.matrix||page.classList.contains('one'))body=fresh(true);if(part.one)page.classList.add('one');body.append(part.node);
  if(!reportOverflows(page))continue;
  if(body.children.length>1){part.node.remove();body=fresh(part.land);body.append(part.node)}
  if(!reportOverflows(page))continue;
  if(part.one)throw Error('流向矩阵超过单页空间，请调整重量段或分组数量');
  // Split a tall table in source order; each continuation keeps its thead.
  const original=part.node,table=original.querySelector('table'),tbody=table?.querySelector('tbody');
  if(!tbody||tbody.children.length<2)throw Error('报告模块超出 A4 页面，请缩小范围后重试');
  const rows=[...tbody.children],template=original.cloneNode(true);template.querySelector('tbody').replaceChildren();original.remove();let section=null,target=null;
  for(const row of rows){if(!section){section=template.cloneNode(true);if(body.children.length)body=fresh(part.land);if(row!==rows[0])section.querySelector('h3').insertAdjacentHTML('beforeend',' <span class="rsub">（续）</span>');body.append(section);target=section.querySelector('tbody')}
   target.append(row);if(reportOverflows(page)){row.remove();if(!target.children.length)throw Error('报告列太多或单行过高，请使用区域/省级视图或减少重量段');body=fresh(part.land);section=template.cloneNode(true);section.querySelector('h3').insertAdjacentHTML('beforeend',' <span class="rsub">（续）</span>');body.append(section);target=section.querySelector('tbody');target.append(row);if(reportOverflows(page))throw Error('报告单行超出 A4 页面')}
  }
 }
 const pages=[...box.children];pages.forEach((p,i)=>p.querySelector('.rf .num').textContent=`第 ${i+1} 页 / 共 ${pages.length} 页`);document.querySelector('#report .rtool .hint').textContent=`A4 · ${pages.length} 页 · 全横向 · 打印选择 A4、边距“无”、背景图形`;
}
async function makeReport(){if(exportState.making)return;exportState.making=true;const capture=exportState.capture;try{if(capture.r.lazy){const r=await api('analysis/details',{snapshotId:capture.r.snapshotId,part:'report'});if(!exportState.open||exportState.capture!==capture){exportState.making=false;return}capture.r=r}}catch(e){toast(e.message);exportState.making=false;return}exportState.making=false;const r=exportState.capture.r;hideTip();exportState.open=false;document.querySelector('#drawer').hidden=true;const rp=document.querySelector('#report');rp.hidden=false;rp.innerHTML=`<div class="rtool"><button class="btn" data-report="back">← 返回分析</button><span class="hint">正在分页…</span><span style="margin-left:auto;display:flex;gap:8px"><button class="btn" data-report="excel">下载 Excel 数据</button><button class="btn primary" data-report="print">打印 / 存为 PDF</button></span></div><div class="sheets"></div>`;document.body.classList.add('printing');document.querySelector('#app').inert=true;document.querySelector('.top').inert=true;
 try{paginateReport(reportSections(),r);fitSheets();rp.scrollTop=0;rp.querySelector('[data-report="back"]').focus();if(exportState.excel)downloadAnalysisExcel()}catch(e){rp.querySelector('.sheets').innerHTML=`<section class="panel" role="alert">${esc(e.message)}。可返回调整，或下载 Excel 数据。</section>`;rp.querySelector('[data-report="print"]').disabled=true;toast(e.message)}
}
async function downloadAnalysisExcel(){const r=exportState.capture.r;try{const response=await fetch('/api/v2/analysis/export',{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':st.token},body:JSON.stringify({snapshotId:r.snapshotId,costUnit:exportState.capture.view.costUnit,heavyView:exportState.capture.view.costView,bandAdjustments:r.bandMeasure?r.bandMeasure.bands.map((_,i)=>Number(exportState.capture.view.bandChanges[i]||0)):undefined,modules:exportState.mods,flowRows:exportState.rows,rankRows:exportState.rankRows,rankSort:exportState.capture.view.rankSort,rankAsc:exportState.capture.view.rankAsc})});if(!response.ok){const err=await response.json();throw Error(err.error||'导出失败')}const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');a.href=url;a.download=`内部分析_${reportName(r)}_${r.scope.start}_${r.scope.end}.xlsx`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){toast(e.message)}}
function closeReport(){document.querySelector('#report').hidden=true;document.querySelector('#report').replaceChildren();document.body.classList.remove('printing');document.querySelector('#app').inert=false;document.querySelector('.top').inert=false;document.querySelector('[data-export="open"]')?.focus()}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled)return;
 if(b.dataset.export==='open'){if(st.pending||!st.result)return;if(document.querySelector('.badj[aria-invalid="true"]')){toast('请先修正测算调整');return}closeDrawer(false);exportState.capture={r:JSON.parse(JSON.stringify(st.result)),view:{costUnit:st.costUnit,costView:st.costView,bandChanges:{...bm.changes},unit:st.unit,heatUnit:st.heatUnit,colorMode:st.colorMode,expandedZones:[...st.expandedZones],rankSort:st.rankSort,rankAsc:st.rankAsc}};exportState.rankRows='top';exportState.rows='all';exportState.mods=reportItems(st.result).map(x=>x[0]);exportState.open=true;drawExport();document.querySelector('[data-export="close"]').focus()}
 if(b.dataset.export==='close'){exportState.open=false;document.querySelector('#drawer').hidden=true;document.querySelector('[data-export="open"]')?.focus()}
 if(b.dataset.export==='make')makeReport();
 if(b.dataset.exprows){exportState.rows=b.dataset.exprows;drawExport()}
 if(b.dataset.report==='back')closeReport();if(b.dataset.report==='excel')downloadAnalysisExcel();if(b.dataset.report==='print')window.print();
});
document.addEventListener('change',e=>{const t=e.target;if(t.dataset.expmod){exportState.mods=t.checked?[...exportState.mods,t.dataset.expmod]:exportState.mods.filter(k=>k!==t.dataset.expmod);drawExport();document.querySelector(`[data-expmod="${t.dataset.expmod}"]`)?.focus()}if(t.hasAttribute('data-exprank'))exportState.rankRows=t.checked?'all':'top';if(t.hasAttribute('data-expexcel'))exportState.excel=t.checked});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.querySelector('#report').hidden){closeReport();e.stopImmediatePropagation()}});

document.addEventListener('keydown',e=>{if(e.key!=='Tab')return;const root=!document.querySelector('#report').hidden?document.querySelector('#report'):exportState.open?document.querySelector('#drawer'):null;if(!root)return;const items=[...root.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]')].filter(x=>x.getClientRects().length);if(!items.length)return;const a=items[0],b=items[items.length-1];if(e.shiftKey&&document.activeElement===a){e.preventDefault();b.focus()}else if(!e.shiftKey&&document.activeElement===b){e.preventDefault();a.focus()}});

;
// v34.js
'use strict';
// 旧「报价」页已下线（v3.13.0）；成本模拟、设置等仍会重置这个状态对象，保留空壳。
const qs={result:null,saved:null,error:null,context:null,overrides:{}};
const {esc,fmt,int,pct,signed,short}=V3;
const $=s=>document.querySelector(s), CC=['var(--k1)','var(--k2)','var(--k3)','var(--k4)','var(--k5)','var(--k6)','var(--k7)','var(--k8)'];
const st={excludeZones:[],expandedZones:[],sim:null,simOpen:false,comparePrevious:false,heatUnit:'share',rankSort:'n',rankAsc:false,page:'analysis',sel:'all',unit:'share',colorMode:'cost',level:'province',expand:false,showAll:false,rankAll:false,openGroup:null,
  dateBasis:'send',start:null,end:null,preset:'previous',analysis:null,compareBand:null,result:null,meta:null,token:null,pending:false,drawer:null,dec:null};
let S={steps:[]},seq=0,timer=null,controller=null,drawerSeq=0,decSeq=0,returnFocus=null;
const isAll=()=>st.rendering?st.result.mode==='all':st.sel==='all';
const selName=()=>isAll()?'全部客户':(st.rendering?st.result.customers:st.sel).join('、');
const colorOf=name=>CC[Math.max(0,(isAll()?[]:st.rendering?st.result.customers:st.sel).indexOf(name))%CC.length];
const qty=(n,total)=>st.unit==='share'?pct(total?n/total:0):int(n)+'票';
const bandOf=(bands,u)=>bands.findIndex(b=>b.units.includes(u*2));
const opt=(v,sel,label)=>`<option value="${esc(v)}" ${sel?'selected':''}>${esc(label)}</option>`;
const btn=(text,attrs='')=>`<button class="btn" ${attrs}>${text}</button>`;
function request(){return {...focusRequest(),compact:true,excludeZones:[...st.excludeZones],customers:st.sel==='all'?'all':[...st.sel],dateBasis:st.dateBasis,start:st.start,end:st.end,level:st.level,expand:st.expand&&!mobileLayout(),showAll:false,analysis:st.analysis,compareBand:st.compareBand,simulation:st.sim,comparePrevious:st.comparePrevious}}
async function api(route,data,signal){
  const r=await fetch('/api/v2/'+route,{method:data===undefined?'GET':'POST',headers:data===undefined?{}:{'Content-Type':'application/json','X-App-Token':st.token},body:data===undefined?undefined:JSON.stringify(data),signal});
  const x=await r.json();if(!r.ok||x.error)throw Error(x.error||'读取失败');return x;
}
function toast(msg){const t=document.createElement('div');t.className='toast';t.setAttribute('role','status');t.textContent=msg;document.body.append(t);setTimeout(()=>t.remove(),3000)}
function setBusy(b){st.pending=b;$('#app').setAttribute('aria-busy',b);$('#results')?.classList.toggle('pending',b);if($('#busy'))$('#busy').textContent=b?'正在更新…':''}
function scopeBar(){
  const chips=isAll()?'':st.sel.map(n=>`<span class="chip on"><span class="dot" style="background:${colorOf(n)}"></span>${esc(n)}<button class="x" data-remove="${esc(n)}" aria-label="移除${esc(n)}">×</button></span>`).join('');
  const imported=V3.importRange(st.meta.lastImport,st.dateBasis), dateLabel=imported?.start&&imported?.end?`本次导入 ${imported.start.slice(5).replace('-','/')}–${imported.end.slice(5).replace('-','/')}`:'本次导入';
  return `<section class="panel scope-panel ${mobile.sheet?'open':''}" id="scope">${mobileScopeSummary()}<div class="sheet-back" data-sheet="close"></div><div class="scope"><div class="sheet-head"><b>筛选与范围</b><button class="btn primary" data-sheet="close">完成</button></div>
    <div class="field" style="flex:1 1 560px"><span class="lab">客户（输入名称添加，可多选；选 2 个以上自动对比，最多 8 个）</span><div class="chips"><button class="chip all" data-cust="all" aria-pressed="${isAll()}">全部客户 · 网点汇总</button>${chips}<div class="combo"><input id="custSearch" class="search" aria-label="搜索添加客户" role="combobox" aria-expanded="false" aria-controls="custList" aria-autocomplete="list" placeholder="+ 搜索添加客户（共 ${st.meta.customers.length} 个）" autocomplete="off"><div id="custList" class="combo-list" role="listbox" hidden></div></div></div></div>
    <div class="field"><span class="lab">${st.dateBasis==='send'?'日期（寄件）':V3.dateLabel(st.dateBasis,st.meta.features?.handoverBusinessDay)}</span><div class="seg">${[['import',dateLabel],['week','近 7 天'],['month','本月'],['previous','上月'],['custom','自定义']].map(([k,v])=>`<button data-date="${k}" aria-pressed="${st.preset===k}" ${k==='import'&&st.dateBasis==='send'?`title="另有 ${int(imported?.outside||0)} 票寄件日期在此范围外"`:''} ${k==='import'&&!imported?'disabled':''}>${esc(v)}</button>`).join('')}</div>${V3.recalculationPending(st.start,st.end)?'<div class="hint recheck-note">近 4 天数据可能仍有总部回算调整 '+tip('近 4 天数据可能仍有总部回算调整')+'</div>':''}</div>
    ${weightRangeField()}<div class="field"><span class="lab">对比期间</span><div class="seg"><button data-period="off" aria-pressed="${!st.comparePrevious}">不对比</button><button data-period="on" aria-pressed="${st.comparePrevious}">对比 ${esc(st.result?.previous?.range?.label||'上期')}</button></div></div>
    <div class="field"><span class="lab">附加费用与政策</span><button class="btn ${simCount()?'primary':''}" data-sim="open">成本模拟 · 已开 ${simCount()} 项</button></div>
    <div class="field"><span class="lab">流向</span><div class="seg"><button data-level="zone" aria-pressed="${st.level==='zone'}">区域</button><button data-level="province" aria-pressed="${st.level==='province'}">省</button><button data-level="city" aria-pressed="${st.level==='city'}">市</button></div></div>
    ${st.preset==='custom'?`<div class="date-fields"><label>日期口径 <select id="dateBasis">${opt('send',st.dateBasis==='send','寄件日期')}${opt('handover',st.dateBasis==='handover',V3.dateLabel('handover',st.meta.features?.handoverBusinessDay))}</select></label><label>开始日期 <input type="date" id="start" value="${st.start||''}"></label><label>结束日期 <input type="date" id="end" value="${st.end||''}"></label></div>`:''}
  ${zoneControls()}<div class="field act-field">${btn('导出报告',`data-export="open" ${st.pending||!st.result?'disabled':''}`)}</div><span id="busy" role="status" style="margin-left:auto">${st.pending?'正在更新…':''}</span></div></section>${zoneBanner()}`;
}
function legacyKpis(r){const t=r.overview,b=r.baseBands,main=b.filter(x=>x.cls==='main'),name=r.mode==='all'?'全部客户':r.customers.join('、'),{diff,price,extra}=V3.referenceParts(t),reference=r.mode==='all'?'当前即网点汇总':'账单同结构参考 + 当前选择的模拟调整',kg=rangeUnit(r)==='kg',refCost=kg?t.eqPerKg:t.eq,refGap=kg?(t.eqPerKg==null?null:t.systemPerKg-t.eqPerKg):t.gap,refUnit=kg?'元/kg':'元/票';return `<section class="kpi-band"><div class="kpis analysis-kpis kpi-main">
  <div class="kpi"><span class="k">正常件票数</span><span class="v num">${int(t.n)}</span><span class="s">${esc(name.length>14?r.customers.length+' 个客户':name)}</span>${periodDelta(r,'n')}</div>
  <div class="kpi"><span class="k">日均发件量 ${tip(r.mode==='all'?'正常件票数 ÷ 范围内自然天数':'正常件票数 ÷ 有正常件发货的寄件天数；多客户使用日期并集')}</span><span class="v num">${int(t.daily)}</span><span class="s">${r.mode==='all'?`统计 ${t.calendarDays} 天`:`发货 ${t.activeDays}/${t.calendarDays} 天`}</span>${periodDelta(r,'daily')}</div>
  <div class="kpi"><span class="k">平均结算重量</span><span class="v num">${fmt(t.avgW)}<small style="font-size:13px"> kg</small></span><span class="s">主要重量 ${esc(main.map(x=>x.label).join('、')||'—')}</span>${periodDelta(r,'avgW')}</div>
  <div class="kpi"><span class="k">单票实际成本 ${tip('账单费用 + 面单成本 + 包月费 + 面单政策（总部明细）± 其他已开启的成本模拟项，元/票')}</span><span class="v num">${fmt(t.avg,3)}</span><span class="s">${kpiSimParts(r,t)}</span>${periodDelta(r,'avg')}</div>
  </div><div class="kpis analysis-kpis kpi-sub"><div class="kpi"><span class="k">网点同类件成本 ${tip(kg?'按客户自身省份与0.1kg重量结构折算的网点账单每公斤成本':'按所选客户的目的地和重量分布，换成网点平均价算出的单票成本')}</span><span class="v num">${fmt(refCost,3)}<small> ${refUnit}</small></span><span class="s">${kg?'按客户省份×0.1kg重量结构折算，账单口径':esc(reference)}</span></div>
  <div class="kpi"><span class="k">比网点贵 / 便宜 ${tip(kg?'同流向同重量的账单每公斤成本，与网点折算参考的差额':'同目的地、同重量的件，比网点平均每票贵（+）或便宜（−）多少，按账单费用比较')}</span><span class="v num ${refGap>.005?'up':refGap<-.005?'down':''}">${signed(refGap)}<small> ${refUnit}</small></span><span class="s" title="按账单费用比较，不受成本模拟影响">${isAll()?'—':refGap==null?'无参考':refGap>.005?'比网点贵':refGap<-.005?'比网点便宜':'与网点持平'} · 账单口径</span></div>
  <div class="kpi"><span class="k">退改率 ${tip('拦截、退件、退改的票数 ÷ 全部票数')}</span><span class="v num ${r.aftersales.rate>r.aftersales.network.rate*1.5?'up':''}">${pct(r.aftersales.rate)}</span><span class="s">网点 ${pct(r.aftersales.network.rate)} · 附加 ${fmt(r.aftersales.per,3)} 元/票</span></div>
  ${heavyRange(r)?`<div class="kpi"><span class="k">中转费占比 ${tip('当前范围正常件的中转费合计 ÷ 账单总费用，不含成本模拟。')}</span><span class="v num">${pct(t.system?t.tran/t.system:0)}</span><span class="s">中转费 ${fmt(t.tran)} / 账单 ${fmt(t.system)} 元</span></div>`:`<div class="kpi alert"><span class="k">刚超档的件 ${tip('重量刚超过当前计费档位 0.1kg 以内的件；控制在档内每票能少付的钱')}</span><span class="v num">${int(t.critical.n)}</span><span class="s">占 ${pct(t.n?t.critical.n/t.n:0)} · 多付约 ${fmt(t.critical.save)} 元</span>${periodDelta(r,'criticalShare')}</div>`}</div></section>`}
function insights(r){const t=r.overview,top=r.baseBands.slice().sort((a,b)=>b.n-a.n)[0],worst=r.insights.largestStep,kg=rangeUnit(r)==='kg',gap=kg?(t.eqPerKg==null?null:t.systemPerKg-t.eqPerKg):t.gap;return `<section class="insights">
  <div class="ins"><b>发货集中在 ${esc(top?.label||'—')}</b><p>占 ${pct(top?.share)}；${r.baseBands.filter(b=>b.cls==='main').length>1?'两个主要重量并存，报价需分段关注。':'报价和成本优化都以这一段为准。'}</p></div>
  ${heavyRange(r)?`<div class="ins"><b>每公斤成本 ${fmt(t.perKg,3)} 元/kg</b><p>账单 ${fmt(t.systemPerKg,3)} 元/kg${r.simulation.count?`，含模拟后 ${fmt(t.perKg,3)} 元/kg`:''}；中转费占账单 ${pct(t.system?t.tran/t.system:0)}。按每公斤比较流向成本，关注中转费随重量的变化。</p></div>`:`<div class="ins warn"><b>${worst?`刚超 ${worst.step}kg 档的件 ${int(worst.n)} 票`:'当前未识别到计费档位'}</b><p>${worst?`${worst.step.toFixed(1)}–${(worst.step+.1).toFixed(1)}kg 的件比 ${worst.step}kg 以内的每票多付约 ${fmt(worst.n?worst.save/worst.n:0,3)} 元，本期合计约 ${fmt(worst.save)} 元。`:'可在设置中调整档位。'}</p></div>`}
  <div class="ins"><b>${isAll()?'网点汇总视图':Math.abs(gap)<.03?'价格与网点基本一致':gap>0?'同格单价高于网点':'同格单价低于网点'}</b><p>${isAll()?`共 ${int(t.n)} 票，另有 ${int(r.excluded.n)} 票特殊件已隔离。`:`同流向同重量段账单单价差 ${signed(gap)} ${kg?'元/kg':'元/票'}。已隔离特殊件 ${int(r.excluded.n)} 票。`}</p></div></section>`}
function kpiSimParts(r,t){const sim=r.simulation,lv=sim.live||{},e=sim.effects||{},per=v=>signed(t.n?v/t.n:null);if(!sim.count)return '账单费用，未计面单成本、包月费与政策';
  const own=[['facesheet','面单成本'],['monthly','包月费'],['policy','面单政策']].filter(([k])=>lv[k]),rest=(sim.adjustment??(sim.per||0)*t.n)-own.reduce((a,[k])=>a+e[k],0),more=sim.count>own.length;
  return [`账单 ${fmt(t.avgSystem,3)}`,...own.map(([k,l])=>`${l} ${per(e[k])}`),...(more?[`其他模拟 ${per(rest)}`]:[])].join(' · ')}
function legacyChartPanel(r){const p=r.settings.parameters;return `<section class="panel"><div class="panel-head"><h2>重量分布与成本</h2><span class="hint">每根柱 0.1kg；颜色表示所在重量段的集中度</span>${chartControls()}</div>${distChart([{n:0,fee:0},...r.distribution],[{n:0,fee:0},...r.networkDistribution],r.baseBands)}<div class="legend">${[['main','主要重量 ≥'+pct(p.mainShare,0)],['sub','次要段 '+pct(p.secondaryShare,0)+'–'+pct(p.mainShare,0)],['low','少量 <'+pct(p.secondaryShare,0)]].map(([c,l])=>`<span><i class="sw" style="background:var(--c-${c})"></i>${l}</span>`).join('')}<span><i class="ln" style="border-color:var(--r2)"></i>单票成本</span>${isAll()?'':'<span><i class="ln" style="border-color:var(--ink3);border-top-style:dashed"></i>网点同重量成本</span>'}<span><i class="ln" style="border-color:var(--warn);border-top-style:dashed"></i>计费档位</span></div></section>`}
function legacyHeatPanel(r){if(r.level==='zone')return zoneHeatPanel(r);const h=r.heat,bs=r.bands,allN=r.overview.n,cuts=h.cuts;
  const head=`<tr><th class="rowh">${r.level==='city'?'城市':'流向'}</th>${bs.map(b=>`<th><div class="bandh"><span class="bl num">${esc(mobileLayout()?b.label.replace(/kg/g,''):b.label)}</span><span class="bw num">均重 ${fmt(b.avgW)}kg</span><span class="cls ${b.cls}"><span class="bc-name">${{main:'主要',sub:'次要',low:'少量'}[b.cls]}</span> <span class="bc-share">${pct(b.share)}</span></span><div class="bar"><i style="width:${b.share/(Math.max(...bs.map(x=>x.share))||1)*100}%;background:var(--c-${b.cls})"></i></div></div></th>`).join('')}<th>合计</th></tr>`;
  const cell=(c,b,j,flow)=>{if(!c.n)return '<td class="c empty">·</td>';const color=st.colorMode==='network'&&!isAll()?c.comparisonClass:c.costClass;
    const tip=`${int(c.n)}票 · 单票 ${fmt(c.avg,3)} 元 · 网点同类件成本 ${fmt(c.ref.avg,3)} 元${c.deviation!=null?' · 账单差 '+pct(c.deviation):''}${c.n<30?' · 样本少于30票':''}`;
    return `<td class="c ${color} ${b.cls==='main'?'mainc':''}" tabindex="0" data-flow="${esc(flow)}" data-band="${j}" title="${esc(tip)}" aria-label="${esc(flow+' '+b.label+' '+tip)}">${c.badge&&st.colorMode==='cost'?`<span class="dv ${c.badge}">${c.badge==='up'?'▲':'▼'}${Math.abs(c.deviation*100).toFixed(0)}%</span>`:''}<span class="a num">${fmt(c.avg,mobileLayout()?2:3)}</span><span class="m num">${cellSub(c,allN)}</span></td>`};
  const row=(x,aggregate=false)=>`<tr${aggregate&&x.flow==='全部流向'?' class="foot"':''}><th class="rowh">${esc(aggregate?x.flow==='其余'?`其余 ${x.members.length} 个`:x.flow:r.level==='city'?x.flow.split('/')[1]:mobileLayout()?short(x.flow):x.flow)}${!aggregate&&r.level==='city'?`<small class="hint"> ${esc(short(x.flow.split('/')[0]))}</small>`:''}</th>${x.cells.map((c,j)=>aggregate?`<td class="c n0 aggregate"><span class="a num">${fmt(c.avg,mobileLayout()?2:3)}</span><span class="m num">${cellSub(c,allN)}</span></td>`:cell(c,bs[j],j,x.flow)).join('')}<td class="tot num">${fmt(x.total.avg,3)}<br><span class="hint">${cellSub(x.total,allN)}</span></td></tr>`;
  const rng=[`< ${fmt(cuts[0])}`,`${fmt(cuts[0])}–${fmt(cuts[1])}`,`${fmt(cuts[1])}–${fmt(cuts[2])}`,`${fmt(cuts[2])}–${fmt(cuts[3])}`,`≥ ${fmt(cuts[3])}`];
  const legend=st.colorMode==='cost'||isAll()?`<span>格子颜色 = 单票成本区间（元）：</span>${rng.map((t,i)=>`<span><i class="sw" style="background:var(--s${i+1});border:1px solid var(--line)"></i><span class="num">${esc(t)}</span></span>`).join('')}${isAll()?'':'<span><b class="up">▲</b>/<b class="down">▼</b> 账单价比网点同结构贵 / 便宜 ≥2%</span>'}`:`<span>格子颜色 = 与网点同流向、同重量分布的账单费用比较：</span>${[['g2','便宜 ≥5%'],['g1','便宜 2–5%'],['n0','持平 ±2%'],['r1','贵 2–5%'],['r2','贵 ≥5%']].map(([c,t])=>`<span><i class="sw" style="background:var(--${c})"></i>${t}</span>`).join('')}`;
  return `<section class="panel heat-panel ${bs.length>7?'many-bands':''}" id="heatPanel"><div class="panel-head"><h2>${r.mode==='multi'?'合并后的重量段 × 流向成本':'重量段 × 流向成本'}</h2><span class="hint">单票实际成本（元）${mobileLayout()?' · 重量单位 kg':''}· 小字为${{share:'票量占比',count:'票数',weight:'均重'}[st.heatUnit]} · 斜纹格不足 30 票 · 点格子看构成</span><span style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">${heatControls()}${isAll()?'':`<div class="seg"><button data-color="cost" aria-pressed="${st.colorMode==='cost'}">颜色：成本区间</button><button data-color="network" aria-pressed="${st.colorMode==='network'}">颜色：与网点比</button></div>`}${r.level==='province'&&(!r.bandMeasure||r.bandMeasure.spec.mode==='smart')?btn(st.expand?'收起主要重量':'主要重量细分到 0.1kg','id="expandBtn"'):''}</span></div>${bs.length>7?'<p class="m-note">重量段较多，可左右滑动</p>':''}<div class="tw"><table class="heat"><thead>${head}</thead><tbody>${mobileLayout()&&r.level==='province'?mobileHeatRows(h.allRows||h.rows,row,r): (mobileLayout()&&r.level==='city'?h.allRows:h.rows).map(x=>row(x)).join('')}${!mobileLayout()&&h.rest?row(h.rest,true):''}${row(h.total,true)}</tbody></table></div>${!mobileLayout()&&h.rowCount>12?`<button class="more" id="moreBtn">${st.showAll?'只看前 12 个':`展开全部 ${h.rowCount} 个${r.level==='city'?'城市':'流向'}`}</button>`:''}<div class="legend" style="margin-top:8px">${legend}</div></section>`;
}
function similarPanel(r){const me=V3.normalize(r.comparison[0]),g=r.cluster;if(!me.name)return '';const rows=[{customer:{name:me.name,key:me.key,topProvinces:me.topProv,n:me.t.n,avg:me.avg,gap:me.gap,criticalN:me.cr.n},similarity:null},...r.similar];
  return `<section class="panel"><div class="panel-head"><h2>相似客户</h2><span class="hint">按重量分布和流向分布的重合度自动挑选 · ${esc(me.name)} 属于「${esc(me.key)}」${g?`（${g.members.length} 个客户）`:''}</span><span style="margin-left:auto;display:flex;gap:8px">${btn('与前 4 个相似客户对比','data-cmpsim="true"')}${g?.members.length>1?btn('对比整组',`data-cmpgroup="${esc(g.key)}"`):''}</span></div><div class="tw"><table class="list"><thead><tr>${['客户','相似度','分群','主要流向','票数','账单单票','比网点贵 / 便宜','刚超档'].map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map(({customer:s,similarity},i)=>`<tr ${i?`class="click" tabindex="0" data-solo="${esc(s.name)}"`:''}><td>${esc(s.name)}${i?'':'（当前）'}</td><td class="num">${pct(similarity)}</td><td>${esc(s.key)}</td><td>${esc(s.topProvinces.map(short).join('、'))}</td><td class="num">${int(s.n)}</td><td class="num">${fmt(s.avg,3)}</td><td class="num">${signed(s.gap)}</td><td class="num">${pct(s.criticalN/s.n)}</td></tr>`).join('')}</tbody></table></div></section>`;
}
function flags(s){return (s.tags||[]).map(t=>`<span class="badge ${t==='比网点贵'?'up':t==='比网点便宜'?'down':'warn'}">${t}</span>`).join(' ')}
function spark(counts){const span=st.weightRange?Math.max(1,counts.length):30,dx=300/span,mx=Math.max(...counts.slice(0,span),1),n=counts.reduce((a,b)=>a+b,0)||1;let g='';for(let u=0;u<span;u++){const v=counts[u]||0,h=v/mx*34;g+=`<rect class="b-${v/n>=.1?'main':v/n>=.03?'sub':'low'}" x="${u*dx+1}" y="${36-h}" width="${Math.max(1,dx-2)}" height="${Math.max(h,.5)}" rx="1"/>`}for(const [s] of S.steps)if(!st.weightRange&&s<=3)g+=`<line x1="${s*100}" x2="${s*100}" y1="0" y2="38" stroke="var(--warn)" stroke-dasharray="2 2"/>`;return `<svg class="spark" viewBox="0 0 300 38" preserveAspectRatio="none" aria-hidden="true">${g}</svg>`}
function groupsPanel(r){if(r.lazy&&!r.groupStats)return groupSummaries(r);const c=r.clusters,stats=new Map((r.groupStats||r.ranking).map(s=>[s.name,s]));const member=s=>`<tr class="click" tabindex="0" data-solo="${esc(s.name)}"><td>${esc(s.name)}</td><td class="num">${int(s.total.n)}</td><td class="num">${fmt(s.avg,3)}</td><td class="num ${s.gap>=.03?'worst':s.gap<=-.03?'best':''}">${signed(s.gap)}</td><td class="num">${pct(s.critical.n/s.total.n)}</td><td class="num ${s.returnRate>=r.aftersales.network.rate*1.5?'worst':''}">${pct(s.returnRate)}</td><td>${flags(s)}</td></tr>`;
  const card=g=>`<div class="grp"><div class="grp-h"><b>${esc(g.wlabel)}</b><span>·</span><b>${esc(g.flabel)}</b><span class="hint">${g.members.length} 个客户 · ${int(g.n)} 票 · 占网点 ${pct(g.n/r.network.n)} · 平均 ${fmt(g.fee/g.n,3)} 元/票</span></div>${spark(g.distribution)}<div class="tw"><table class="list"><thead><tr>${['客户','票数','账单单票','比网点贵 / 便宜','刚超档','退改率',''].map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${(st.openGroup===g.key?g.members:g.members.slice(0,5)).map(n=>member(stats.get(n))).join('')}</tbody></table></div><div style="display:flex;gap:8px;flex-wrap:wrap">${btn('对比这一组'+(g.members.length>8?'（前 8 个）':''),`data-cmpgroup="${esc(g.key)}"`)}${g.members.length>5?`<button class="more" data-opengroup="${esc(g.key)}">${st.openGroup===g.key?'收起':'查看全部 '+g.members.length+' 个'}</button>`:''}</div></div>`;
  return `<section class="panel"><div class="panel-head"><h2>同类客户分群</h2><span class="hint">按主要重量段 + 流向偏向自动归类（某大区占比比网点高 6 个百分点以上记为“偏该大区”）· 期间票量 ≥ ${r.settings.parameters.minGroupN} 的 ${c.eligibleCustomers} 个客户分为 ${c.groups.length} 组，另有 ${c.unique.length} 个结构独特；${c.smallCustomers} 个小客户（合计 ${int(c.smallN)} 票）未参与</span></div><div class="groups">${c.groups.map(card).join('')}</div>${c.unique.length?`<div style="margin-top:12px"><div class="eyebrow">结构独特的客户</div><div class="tw"><table class="list"><tbody>${c.unique.map(g=>{const s=stats.get(g.members[0]);return `<tr class="click" tabindex="0" data-solo="${esc(s.name)}"><td>${esc(s.name)}</td><td>${esc(g.key)}</td><td class="num">${int(s.total.n)} 票</td><td class="num">${fmt(s.avg,3)} 元</td><td>${flags(s)}</td></tr>`}).join('')}</tbody></table></div></div>`:''}<p class="hint">“比网点贵 / 便宜”已排除重量和流向结构差异：同组客户结构相近，单票成本差异主要看这一列和“刚超档”。</p></section>`;
}

function decompositionPanel(d,list){
  if(!d)return '<p class="hint">所选范围没有可分解的数据</p>';
  const bn=d.b==='network'?'网点整体':d.b;
  const wf=waterfall([{label:bn.slice(0,6),v:d.avgB,kind:'base'},{label:'重量结构',v:d.weight,kind:'delta'},{label:'流向结构',v:d.flow,kind:'delta'},{label:'同格单价',v:d.price,kind:'delta'},{label:d.a.slice(0,6),v:d.avgA,kind:'end'}]);
  return `<div class="panel-head" style="margin-bottom:6px"><h2>差在哪里</h2><select id="cmpA" class="btn" aria-label="分解客户">${list.map(s=>opt(s.name,s.name===d.a,s.name)).join('')}</select><span class="hint">对比</span><select id="cmpB" class="btn" aria-label="对比基准">${opt('network',d.b==='network','网点整体')}${list.filter(s=>s.name!==d.a).map(s=>opt(s.name,s.name===d.b,s.name)).join('')}</select></div>${wf}<p class="hint">${esc(d.a)} 比 ${esc(bn)} ${d.delta>=0?'贵':'便宜'} ${fmt(Math.abs(d.delta),3)} 元/票：重量结构 ${signed(d.weight)}，流向结构 ${signed(d.flow)}，同格单价 ${signed(d.price)}。以上按账单费用分解，不受成本模拟影响。</p>`;
}
function comparePage(r){
  const list=r.comparison.map(V3.normalize),ext=k=>({min:Math.min(...list.map(s=>s[k])),max:Math.max(...list.map(s=>s[k]))});
  const mark=(v,{min,max})=>min===max?'':v===min?'best':v===max?'worst':'';
  const ea=ext('avg'),eg=ext('gap'),cr=list.map(s=>s.cr.n/s.t.n),ec={min:Math.min(...cr),max:Math.max(...cr)};
  const table=`<div class="tw"><table class="list"><thead><tr>${['客户','票数','日均','均重 kg','主要重量','账单单票','同结构网点价','比网点贵 / 便宜','刚超档','可省','退改率','附加成本/票'].map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${list.map(s=>`<tr class="click" tabindex="0" data-solo="${esc(s.name)}"><td><span class="dot" style="background:${colorOf(s.name)}"></span>${esc(s.name)}</td><td class="num">${int(s.t.n)}</td><td class="num">${int(s.daily)}</td><td class="num">${fmt(s.avgW)}</td><td>${esc(s.main)}</td><td class="num ${mark(s.avg,ea)}">${fmt(s.avg,3)}</td><td class="num">${fmt(s.eq,3)}</td><td class="num ${mark(s.gap,eg)}">${signed(s.gap)}</td><td class="num ${mark(s.cr.n/s.t.n,ec)}">${pct(s.cr.n/s.t.n)}</td><td class="num">${fmt(s.cr.save)}</td><td class="num ${s.returnRate>=r.aftersales.network.rate*1.5?'worst':''}">${pct(s.returnRate)}</td><td class="num">${fmt(s.returnPer,3)}</td></tr>`).join('')}</tbody></table></div><p class="hint">点一行只看该客户。绿色 = 组内最好，红色 = 组内最差。比网点贵 / 便宜、可省金额按账单费用比较。</p>`;
  const weights=new Map();for(const s of list)for(const [p,v] of Object.entries(s.flowShares))weights.set(p,(weights.get(p)||0)+v*s.t.n);
  const top=[...weights].sort((a,b)=>b[1]-a[1]).slice(0,6).map(x=>x[0]);
  const mix=`<table class="list"><tbody>${list.map(s=>`<tr><td style="width:120px"><span class="dot" style="background:${colorOf(s.name)}"></span>${esc(s.name.slice(0,6))}</td><td><div class="mix">${top.map((p,k)=>`<i style="width:${(s.flowShares[p]||0)*100}%;background:var(--f${k+1})" title="${esc(p)} ${pct(s.flowShares[p]||0)}"></i>`).join('')}<i style="width:${Math.max(0,1-top.reduce((a,p)=>a+(s.flowShares[p]||0),0))*100}%;background:var(--line)" title="其他"></i></div></td></tr>`).join('')}</tbody></table><div class="legend" style="margin-top:6px">${top.map((p,k)=>`<span><i class="sw" style="background:var(--f${k+1})"></i>${esc(p)}</span>`).join('')}<span><i class="sw" style="background:var(--line)"></i>其他</span></div>`;
  const cells=r.sameCells.map(s=>new Map(s.heat.rows.map(x=>[x.flow,x.cells[0]]))),net=new Map(r.sameNetwork.rows.map(x=>[x.flow,x.cells[0]])),counts=new Map();
  for(const c of cells)for(const [p,v] of c)counts.set(p,(counts.get(p)||0)+v.n);
  const flows=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]),values=flows.flatMap(p=>cells.map(m=>m.get(p)).filter(c=>c?.n>=30).map(c=>c.avg)).sort((a,b)=>a-b),cuts=[.2,.4,.6,.8].map(q=>values[Math.min(values.length-1,Math.floor(q*values.length))]??0);
  const same=`<div class="tw"><table class="heat"><thead><tr><th class="rowh">${esc(r.sameBands[r.sameBand].label)}</th>${list.map(s=>`<th title="${esc(s.name)}"><span class="dot" style="background:${colorOf(s.name)}"></span>${esc(s.name.slice(0,6))}</th>`).join('')}<th>网点</th></tr></thead><tbody>${flows.map(p=>`<tr><th class="rowh">${esc(p)}</th>${cells.map(m=>{const c=m.get(p);return !c?.n?'<td class="c empty">·</td>':`<td class="c ${c.n<30?'small':'s'+(1+cuts.filter(v=>c.avg>=v).length)}" style="cursor:default" title="${int(c.n)}票 · 均重 ${fmt(c.avgW)}kg · 网点同类件成本 ${fmt(c.ref.avg,3)} 元">${c.badge?`<span class="dv ${c.badge}">${c.badge==='up'?'▲':'▼'}${Math.abs(c.deviation*100).toFixed(0)}%</span>`:''}<span class="a num">${fmt(c.avg,mobileLayout()?2:3)}</span><span class="m num">${int(c.n)}票 · ${fmt(c.avgW)}kg</span></td>`}).join('')}<td class="tot num" style="text-align:center">${fmt(net.get(p)?.avg,3)}</td></tr>`).join('')}</tbody></table></div>`;
  return `<section class="panel"><div class="panel-head"><h2>客户对比</h2><span class="hint">${list.length} 个客户 · 成本与票数为正常件；退改率以全部票数计算</span></div>${table}</section><section class="panel"><div class="panel-head"><h2>重量分布对比</h2><span class="hint">${st.unit==='share'?'按各自票量占比比较':'按各自票量比较'}</span>${chartControls()}<div class="legend">${list.map(s=>`<span><i class="ln" style="border-color:${colorOf(s.name)}"></i>${esc(s.name)}</span>`).join('')}</div></div>${overlayChart(list)}</section><section class="cmp-grid"><div class="panel" id="decomposition">${decompositionPanel(st.dec||r.decomposition,list)}</div><div class="panel"><div class="panel-head"><h2>流向结构</h2><span class="hint">前 6 大流向占比</span></div>${mix}</div></section><section class="panel"><div class="panel-head"><h2>同流向同重量段，谁贵谁便宜</h2><select id="cmpBand" class="btn" aria-label="对比重量段">${r.sameBands.map((b,i)=>opt(i,i===r.sameBand,b.label)).join('')}</select></div>${same}<p class="hint">格子颜色为账单成本区间（深 = 贵）；▲/▼ 按账单费用与网点同流向、相同 0.1kg 重量分布折算后比较；“网点”列为该段账单费用平均。</p></section>`;
}
function render(){return NumericInputs.preserve(()=>{renderPage();mobileEnhance()})}
function renderPage(){
  document.querySelectorAll('.tabs button').forEach(b=>b.setAttribute('aria-selected',b.dataset.page===st.page));
  const shown=st.result?.scope||st;$('#topMeta').textContent=`数据：${V3.dateLabel(shown.dateBasis,st.meta?.features?.handoverBusinessDay)} ${shown.start||'不限'} – ${shown.end||'不限'}${st.result?' · '+int(st.result.network.n)+' 票正常件':''}`;
  if(!st.meta)return;
  $('#versionTag').textContent='v'+st.meta.version;$('#versionTag').title=`发布 ${st.meta.released} · 数据版本 ${st.meta.dataVersion}`;
  renderAppearance();hideTip();
  if(st.page==='profit'){renderProfit();return}
  if(st.page==='cquote'){renderCQuote();return}
  if(st.page==='creport'){renderCReport();return}
  if(st.page==='data'){$('#app').innerHTML=(mobileLayout()?mobileSettings():settingsPage()+appearancePanel()+zoneEditor()+bandSchemesPanel());renderAppearance();return}
  renderAppearance();hideTip();
  const r=st.result;
  if(st.pending&&!st.error){$('#app').innerHTML=scopeBar()+skeleton();setBusy(true);return}
  st.rendering=!!r;
  let body=st.error?`<section class="panel" role="alert"><h2>分析未完成</h2><p>${esc(st.error)}</p>${btn('重新加载','id="retry"')}</section>`:!r?skeleton():!r.overview.n?`${rangeStrip(r)}<section class="panel"><h2>这个范围没有正常件</h2><p class="hint">请调整重量范围、区域、客户或日期。特殊件已隔离 ${int(r.excluded.n)} 票。</p>${btn('恢复全部区域','data-zall')}${btn('换日期','data-date="custom"')}</section>${r.mode!=='all'?afterSalesPanel(r):''}${historyPanel(r)}`:kpis(r)+insights(r)+chartPanel(r)+heatPanel(r)+heavyCostPanel(r)+bandMeasurePanel(r)+zonePanel(r)+historyPanel(r)+(r.mode==='all'?groupsPanel(r)+ranking(r):r.mode==='multi'?comparePage(r)+afterSalesPanel(r):afterSalesPanel(r)+similarPanel(r));
  st.rendering=false;
  $('#app').innerHTML=scopeBar()+`<div id="results" class="${st.pending?'pending':''}">${body}</div>`;
  $('#app').setAttribute('aria-busy',st.pending);renderSim();
}
function closeDrawer(restore=true){if(typeof exportState!=='undefined')exportState.open=false;st.simOpen=false;if($('#simulator'))$('#simulator').hidden=true;++drawerSeq;st.drawer=null;$('#drawer').hidden=true;$('#drawer').innerHTML='';if(restore&&returnFocus?.isConnected)returnFocus.focus()}
const responseCache=new Map();
const responseKey=req=>JSON.stringify(req);
function cacheResponse(req,r){const key=responseKey(req);responseCache.delete(key);responseCache.set(key,r);while(responseCache.size>16)responseCache.delete(responseCache.keys().next().value)}
function schedule(reason){if(/切换客户|切换日期|切换区域|数据已更新/.test(reason))focusState.expanded=[];closeCostBubble();focusUrl();const started=performance.now(),generation=++seq;clearTimeout(timer);controller?.abort();++decSeq;if(!st.simOpen)closeDrawer(false);st.error=null;setBusy(true);render();timer=setTimeout(()=>loadAnalysis(reason,started,generation),0)}
async function expandModule(part){const captured=st.result;if(!captured)return;try{const detail=await api('analysis/details',{snapshotId:captured.snapshotId,part});if(st.result!==captured)return false;Object.assign(captured,detail);if(part==='ranking')captured.rankingLoaded=true;render();return true}catch(e){toast(e.message);return false}}
function groupSummaries(r){const c=r.clusters;return `<section class="panel"><div class="panel-head"><h2>同类客户分群</h2><span class="hint">${c.eligibleCustomers} 个客户 · ${c.groups.length} 组 · ${c.unique.length} 个结构独特 · ${c.smallCustomers} 个小客户未参与</span></div><div class="groups">${[...c.groups,...c.unique].map(g=>`<div class="grp"><div class="grp-h"><b>${esc(g.wlabel)}</b><b>${esc(g.flabel)}</b><span class="hint">${g.memberCount} 个客户 · ${int(g.n)} 票 · ${fmt(g.fee/g.n,3)} 元/票</span></div>${spark(g.distribution)}<button class="more" data-loadgroups>查看成员</button></div>`).join('')}</div></section>`}

async function loadAnalysis(reason,started,generation){
  controller=new AbortController();const httpStart=performance.now();
  try{const query=request(),cached=responseCache.get(responseKey(query));const r=cached||await api('analysis',query,controller.signal);cacheResponse(query,r);let d=null;if(r.mode==='multi'&&st.decA&&r.comparison.some(x=>x.name===st.decA))d=await api('analysis/decompose',{...request(),a:st.decA,b:r.comparison.some(x=>x.name===st.decB)?st.decB:'network'},controller.signal);const received=performance.now();if(generation!==seq)return;
    st.result=st.showAll?{...r,heat:{...r.heat,rows:r.heat.allRows,rest:null}}:r;st.dec=d;st.pending=false;st.error=null;S.steps=r.steps.map(x=>[x.step,x.jump]);render();
    requestAnimationFrame(()=>requestAnimationFrame(()=>{if(generation!==seq)return;Object.assign($('#app').dataset,{action:reason,navigationMs:reason==='首次打开'?performance.now().toFixed(1):'',interactionMs:(performance.now()-started).toFixed(1),requestMs:(received-httpStart).toFixed(1),renderMs:(performance.now()-received).toFixed(1),completed:String(generation),mode:r.mode,level:r.level,baseWidth:String(r.settings.parameters.baseWidth)});}));
  }catch(e){if(generation!==seq||e.name==='AbortError')return;st.pending=false;st.error=e.message;render()}
}
function choose(names){st.sel=names;st.decA=null;st.decB=null;st.compareBand=null;st.expand=false;st.showAll=false;st.rankAll=false;schedule('切换客户')}
function addCustomer(input){const name=input.value.trim();if(!name)return;if(!st.meta.customers.some(c=>c.name===name)){toast('请从匹配结果中选择完整客户名称');return}try{choose(V3.selected(st.sel,name))}catch(e){toast(e.message)}}
async function changeDecomposition(){const g=++decSeq,ag=seq,a=$('#cmpA').value,b=$('#cmpB').value===a?'network':$('#cmpB').value;st.decA=a;st.decB=b;$('#decomposition').setAttribute('aria-busy','true');
  try{const d=await api('analysis/decompose',{...request(),a,b});if(g!==decSeq||ag!==seq)return;st.dec=d;$('#decomposition').innerHTML=decompositionPanel(d,st.result.comparison);$('#decomposition').setAttribute('aria-busy','false')}
  catch(e){if(g===decSeq&&ag===seq){$('#decomposition').setAttribute('aria-busy','false');toast(e.message)}}
}
async function openCell(target,page=1){
  const g=++drawerSeq;let scope;
  if(target){returnFocus=target;const b=st.result.bands[+target.dataset.band];scope={...request(),level:st.level==='zone'?'province':st.level,flow:target.dataset.flow,band:{lo:b.lo,hi:b.hi},label:b.label,customerLabel:selName()};st.drawer={scope}}
  else scope=st.drawer.scope;
  const host=$('#drawer');host.hidden=false;host.innerHTML='<aside class="drawer" role="dialog" aria-label="格子明细"><button class="xbtn" id="xbtn" aria-label="关闭明细">×</button><p role="status">正在读取明细…</p></aside>';$('#xbtn').focus();
  try{const d=await api('analysis/cell',{...scope,page,pageSize:20});if(g!==drawerSeq)return;st.drawer={scope,data:d};renderDrawer();$('#xbtn').focus()}
  catch(e){if(g!==drawerSeq)return;host.innerHTML=`<aside class="drawer" role="dialog" aria-label="格子明细"><button class="xbtn" id="xbtn" aria-label="关闭明细">×</button><p role="alert">${esc(e.message)}</p></aside>`;$('#xbtn').focus()}
}
function renderDrawer(){const {scope,data:d}=st.drawer,t=d.total,ref=d.ref,n=t.n||1,comp=[['派费',t.disp/n,ref.disp,'var(--c-main)'],['中转费',t.tran/n,ref.tran,'var(--c-sub)'],['面单加价',t.mf/n,ref.mf,'var(--c-low)']];
  $('#drawer').innerHTML=`<aside class="drawer" role="dialog" aria-label="格子明细"><button class="xbtn" id="xbtn" aria-label="关闭明细">×</button><div><div class="eyebrow">${esc(scope.customerLabel)}</div><h3>${esc(scope.flow.replace('/',' · '))} · ${esc(scope.label)}</h3></div><div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))"><div class="kpi"><span class="k">票数</span><span class="v num" style="font-size:20px">${int(t.n)}</span><span class="s">均重 ${fmt(t.avgW)} kg</span></div><div class="kpi"><span class="k">单票实际成本</span><span class="v num" style="font-size:20px">${fmt(t.avg,3)}</span></div><div class="kpi"><span class="k">网点同类件成本</span><span class="v num" style="font-size:20px">${fmt(ref.avg,3)}</span><span class="s">账单差 ${signed(d.gap)}</span></div></div><div><div class="eyebrow">成本构成（元/票）</div><div class="stack" style="margin:6px 0">${comp.map(([k,v,,col])=>`<i style="width:${Math.max(0,t.avgSystem?v/t.avgSystem*100:0)}%;background:${col}" title="${k} ${fmt(v,3)}"></i>`).join('')}</div><div class="kv"><span class="hint">项目</span><span class="hint">本格</span><span class="hint">网点账单</span>${comp.map(([k,v,m,col])=>`<span><i class="sw" style="background:${col}"></i>${k}</span><span class="num">${fmt(v,3)}</span><span class="num">${fmt(m,3)}</span>`).join('')}${d.simulationLines.map(x=>`<span>模拟：${esc(x.name)}</span><span class="num">${signed(x.per)}</span><span class="hint">—</span>`).join('')}<span>实际合计</span><span class="num">${fmt(t.avg,3)}</span><span class="num">${fmt(ref.avg,3)}</span></div></div>${d.cities.length?`<div><div class="eyebrow">城市明细（前 8 个）</div><div class="kv"><span class="hint">城市</span><span class="hint">票数</span><span class="hint">单票 / 网点</span>${d.cities.slice(0,8).map(c=>`<span>${esc(c.flow.split('/')[1])}</span><span class="num">${int(c.n)}</span><span class="num">${fmt(c.avg,3)} / ${fmt(c.ref.avg,3)}</span>`).join('')}</div></div>`:''}<p class="hint">网点参考按本格相同的 0.1kg 重量分布折算。网点列仅为账单费用；账单差不受成本模拟影响。</p><div><div class="eyebrow">运单列表 · ${int(d.totalRows)} 票</div><div class="tw"><table class="list"><thead><tr><th>运单</th><th>重量 kg</th><th>实际成本</th><th></th></tr></thead><tbody>${d.rows.map(x=>`<tr><td class="num">${esc(x.waybill)}</td><td class="num">${fmt(x.weight)}</td><td class="num">${fmt(x.actual,3)}</td><td><button class="more" data-raw="${x.id}">原始</button></td></tr>`).join('')}</tbody></table></div><div class="row">${btn('上一页',`data-detailpage="${d.page-1}" ${d.page===1?'disabled':''}`)}<span class="hint">${d.page} / ${Math.max(1,Math.ceil(d.totalRows/d.pageSize))} 页</span>${btn('下一页',`data-detailpage="${d.page+1}" ${d.page*d.pageSize>=d.totalRows?'disabled':''}`)}</div><section id="rawRecord" aria-live="polite"></section></div></aside>`;
}
async function rawRecord(id){const g=drawerSeq;const slot=$('#rawRecord');slot.dataset.id=id;slot.innerHTML='<p role="status">正在读取原始记录…</p>';try{const d=await api('raw?id='+encodeURIComponent(id));if(g!==drawerSeq||$('#rawRecord')?.dataset.id!==id)return;slot.innerHTML=`<h4>原始记录</h4><p class="hint">文件：${esc(d.source.file)}<br>工作表：${esc(d.source.sheet)} · 第 ${int(d.source.line)} 行</p><dl class="raw-fields">${Object.entries(d.raw).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;slot.scrollIntoView({block:'nearest'})}catch(e){if(g===drawerSeq)slot.textContent=e.message}}

document.addEventListener('click',async e=>{const t=e.target.closest('button,[data-flow],tr[data-solo]');if(!t||t.disabled||(st.pending&&t.closest('#results')))return;
  if(t.id==='xbtn'){closeDrawer();return}
  if(t.dataset.page){if(st.page==='data'&&!captureSettings())return;if(t.dataset.page===st.page)return;closeDrawer(false);st.page=t.dataset.page;closeCostBubble();if(st.page==='analysis'&&st.dirtyWidth){st.dirtyWidth=false;schedule('改重量段')}else render();return}
  if(t.id==='retry'){schedule('重试');return}
  if(t.dataset.cust==='all'){choose('all');return}
  if(t.dataset.solo){choose([t.dataset.solo]);window.scrollTo({top:0});return}
  if(t.dataset.remove){const names=st.sel.filter(n=>n!==t.dataset.remove);choose(names.length?names:'all');return}
  if(t.dataset.period){st.comparePrevious=t.dataset.period==='on';schedule('切换对比期间');return}
  if(t.dataset.heatunit){st.heatUnit=t.dataset.heatunit;render();return}
  if(t.hasAttribute('data-loadgroups')){await expandModule('groups');return}
  if(t.dataset.ranksort){if(st.result.lazy&&!st.result.rankingLoaded&&!await expandModule('ranking'))return;st.rankAsc=st.rankSort===t.dataset.ranksort?!st.rankAsc:false;st.rankSort=t.dataset.ranksort;render();return}
  if(t.dataset.unit){st.unit=t.dataset.unit;render();return}
  if(t.dataset.color){st.colorMode=t.dataset.color;render();return}
  if(t.dataset.date){st.preset=t.dataset.date;if(st.preset==='custom'){render();return}Object.assign(st,V3.dateRange(st.preset,V3.today(st.meta?.features?.handoverBusinessDay?st.dateBasis:'send'),V3.importRange(st.meta.lastImport,st.dateBasis)));schedule('切换日期');return}
  if(t.dataset.level){st.level=t.dataset.level;if(st.level!=='province')st.expand=false;st.showAll=false;schedule('切换流向层级');return}
  if(t.dataset.width){st.analysis={...st.analysis,baseWidth:+t.dataset.width};st.dirtyWidth=true;render();return}
  if(t.id==='expandBtn'){st.expand=!st.expand;schedule('细分主要重量');return}
  if(t.id==='moreBtn'){st.showAll=!st.showAll;st.result={...st.result,heat:{...st.result.heat,rows:st.showAll?st.result.heat.allRows:st.result.heat.allRows.slice(0,12),rest:st.showAll?null:st.result.heat.topRest}};render();return}
  if(t.id==='rankMore'){if(st.result.lazy&&!st.result.rankingLoaded&&!await expandModule('ranking'))return;st.rankAll=!st.rankAll;render();return}
  if(t.dataset.opengroup){st.openGroup=st.openGroup===t.dataset.opengroup?null:t.dataset.opengroup;render();return}
  if(t.dataset.cmpsim){choose([st.sel[0],...st.result.similar.slice(0,4).map(x=>x.customer.name)]);window.scrollTo({top:0});return}
  if(t.dataset.cmpgroup){const g=st.result.cluster?.key===t.dataset.cmpgroup?st.result.cluster:st.result.clusters?.groups.find(x=>x.key===t.dataset.cmpgroup);if(g){choose(g.members.slice(0,8));window.scrollTo({top:0})}return}
  if(t.dataset.flow){openCell(t);return}
  if(t.dataset.detailpage){openCell(null,+t.dataset.detailpage);return}
  if(t.dataset.raw){rawRecord(t.dataset.raw);return}
});
document.addEventListener('change',e=>{const t=e.target;
  if(t.id==='cmpBand'){st.compareBand=+t.value;schedule('切换对比重量段');return}
  if(t.id==='cmpA'||t.id==='cmpB'){changeDecomposition();return}
  if(['start','end','dateBasis'].includes(t.id)){const start=$('#start').value,end=$('#end').value,dateBasis=$('#dateBasis').value;if(!start||!end||start>end){toast('请选择完整日期范围，结束日期不能早于开始日期');return}Object.assign(st,{start,end,dateBasis});schedule('切换日期口径')}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#drawer').hidden){closeDrawer();return}if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-flow],tr[data-solo]')){e.preventDefault();e.target.click()}});
async function init(){const started=performance.now();try{
  let [boot,meta,r]=await Promise.all([fetch('/api/bootstrap').then(r=>r.json()),api('meta'),api('analysis/default')]);for(let i=0;meta.dataVersion!==r.version&&i<3;i++)[meta,r]=await Promise.all([api('meta'),api('analysis/default')]);if(meta.dataVersion!==r.version)throw Error('数据正在更新，请稍后重试');st.token=boot.token;st.meta=meta;st.sim=JSON.parse(JSON.stringify(meta.config.simulation));st.analysis={...meta.analysisConfig};S.steps=meta.steps.map(x=>[x.step,x.jump]);Object.assign(st,{start:r.scope.start,end:r.scope.end});
  readFocusUrl();
  if(meta.dataVersion===r.version&&focusState.bandMode==='smart'&&!st.weightRange&&st.sel==='all'&&st.start===r.scope.start&&st.end===r.scope.end&&!st.excludeZones.length&&bm.provinces===null&&st.level==='province'&&st.dateBasis==='send'&&st.costUnit==='auto'&&!focusState.expanded.length)cacheResponse(request(),r);
  st.pending=true;render();await loadAnalysis('首次打开',started,++seq);
}catch(e){$('#app').innerHTML=`<section class="panel" role="alert"><h2>无法读取本地账单</h2><p>${esc(e.message)}</p><button class="btn" onclick="location.reload()">重新加载</button></section>`}}
let revisionBusy=false;
async function refreshRevision(){if(revisionBusy||!st.meta||document.hidden||importBusy||settingsBusy||zoneSaving||st.pending||st.page!=='analysis'||cfgDraft||zoneDirty||st.simOpen)return;revisionBusy=true;try{const d=await api('revision');if(JSON.stringify(d.revision)!==JSON.stringify(st.meta.responseRevision)){responseCache.clear();await reloadMeta();if(st.page==='analysis')schedule('数据已更新')}}catch{}finally{revisionBusy=false}}
window.addEventListener('focus',refreshRevision);setInterval(refreshRevision,30000);
init();

;
// v34-bands.js
'use strict';
const BandMath=(()=>{
 const presets=[['smart','智能分段',null],['w05','每 0.5kg',Array.from({length:11},(_,i)=>(i+1)/2)],['w1','每 1kg',[1,2,3,4,5]],['quote','报价常用段',[.5,1,1.5,2,3,5]],['custom','自定义',null]];
 function parse(text){const xs=String(text).split(/[,，、\s]+/).filter(Boolean).map(Number);if(!xs.length)return {err:'请至少输入一个分段点，例如 0.5, 1, 2, 3'};if(xs.some(x=>!Number.isFinite(x)||x<=0||x>50))return {err:'分段点须大于 0 且不超过 50kg'};if(xs.some(x=>Math.abs(x*10-Math.round(x*10))>1e-8))return {err:'分段点按 0.1kg 刻度，例如 1.2 可以，1.25 不行'};const bps=[...new Set(xs)].sort((a,b)=>a-b);if(bps.length>11)return {err:'最多 11 个分段点（12 个重量段）'};return {bps,normalized:JSON.stringify(xs)!==JSON.stringify(bps)}}
 function calculate(m,changes={}){const rows=m.rows.map((c,i)=>{const v=Number(changes[i]||0);if(!Number.isFinite(v)||Math.abs(v)>1000000)throw Error('测算调整须为 −1000000 至 1000000 的数字');const impact=v*c.n;return {...c,change:v,impact,measuredFee:c.fee+impact,measuredAvg:c.n?c.avg+v:null}}),n=rows.reduce((s,c)=>s+c.n,0),fee=rows.reduce((s,c)=>s+c.measuredFee,0),impact=rows.reduce((s,c)=>s+c.impact,0);return {rows,total:{...m.total,measuredFee:fee,measuredAvg:n?fee/n:null,impact,change:n?impact/n:null}}}
 return {presets,parse,calculate};
})();
if(typeof module!=='undefined')module.exports=BandMath;
const bm={preset:'smart',bps:[.5,1,1.2,2,3,5],text:'0.5, 1, 1.2, 2, 3, 5',error:'',provinces:null,changes:{},provOpen:false,name:''};
try{const p=JSON.parse(localStorage.getItem('cost-studio-bands')||'{}');if(BandMath.presets.some(x=>x[0]===p.preset)&&!BandMath.parse(p.text).err){bm.preset=p.preset;bm.bps=BandMath.parse(p.text).bps;bm.text=p.text}}catch{}
function bandRequest(){const p=BandMath.presets.find(x=>x[0]===bm.preset);return {mode:bm.preset==='smart'?'smart':bm.preset==='custom'?'custom':'preset',breakpoints:bm.preset==='custom'?bm.bps:p?.[2]||[]}}
function rememberBands(){try{localStorage.setItem('cost-studio-bands',JSON.stringify({preset:bm.preset,text:bm.bps.join(', ')}))}catch{}}
function bandMeasurePanel(r,changes=bm.changes){const m=r.bandMeasure;if(!m)return '';const v=BandMath.calculate(m,changes),sim=r.simulation.count>0;
 const cell=(c,i,total=false)=>`<tr class="${total?'total':''}"><td>${total?'合计':esc(m.bands[i].label)+`<span class="cls ${m.bands[i].cls}" style="margin-left:6px">${pct(c.share,0)}</span>`}</td><td class="num">${int(c.n)}</td><td class="num">${fmt(c.avgW)}</td><td class="num">${fmt(c.avgSystem,3)}</td>${sim?`<td class="num">${fmt(c.avg,3)}</td>`:''}<td class="num">${total?signed(c.change):`<input class="num badj" id="badj-${i}" data-badj="${i}" value="${esc(changes[i]??'')}" placeholder="0" inputmode="decimal" aria-label="${esc(m.bands[i].label)} 每票调整">`}</td><td class="num">${fmt(c.measuredAvg,3)}</td><td class="num">${fmt(c.measuredFee)}</td><td class="num ${c.impact>0?'up':c.impact<0?'down':''}">${signed(c.impact,2)}</td></tr>`;
 // Phone rows keep the adjustment and its outcome together; desktop/report use the full table.
 const phoneRow=(c,i,total=false)=>`<tbody class="bmeasure-pair ${total?'bmeasure-total':''}" aria-label="${total?'合计':esc(m.bands[i].label)}">
  <tr class="bmeasure-source"><th scope="row"><b>${total?'合计':esc(m.bands[i].label)}</b>${total?'':`<span class="cls ${m.bands[i].cls}">${pct(c.share,0)}</span>`}</th><td><span class="bm-label">票数</span><b class="num">${int(c.n)}</b></td><td><span class="bm-label">账单单票</span><b class="num">${fmt(c.avgSystem,3)}</b>${sim?`<span class="bm-simulation">模拟后 <span class="num">${fmt(c.avg,3)}</span></span>`:''}</td></tr>
  <tr class="bmeasure-outcome"><td><label class="bm-label" ${total?'':`for="badj-${i}"`}>${total?'加权调整':'测算调整'} · 元/票</label>${total?`<b class="num">${signed(c.change)}</b>`:`<input class="num badj" id="badj-${i}" data-badj="${i}" value="${esc(changes[i]??'')}" placeholder="0" inputmode="decimal" aria-label="${esc(m.bands[i].label)} 每票调整">`}</td><td><span class="bm-label">测算后单票</span><b class="num bm-measured">${fmt(c.measuredAvg,3)}</b></td><td><span class="bm-label">影响金额 · 元</span><b class="num bm-impact ${c.impact>0?'up':c.impact<0?'down':''}">${signed(c.impact,2)}</b></td></tr></tbody>`;
 const table=mobileLayout()?`<table class="bandt bandt-mobile" aria-label="重量段测算，每段两行"><caption>金额：元/票；影响金额：元</caption>${v.rows.map((c,i)=>phoneRow(c,i)).join('')}${phoneRow(v.total,0,true)}</table><p class="bm-fee">测算后总费用 <b class="num">${fmt(v.total.measuredFee)}</b> 元</p>`:`<table class="list fin bandt"><thead><tr>${['重量段','票数','均重 kg','账单单票 元',...(sim?['模拟后单票']:[]),'测算调整 元/票','测算后单票','测算后费用 元','影响 元'].map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${v.rows.map((c,i)=>cell(c,i)).join('')}${cell(v.total,0,true)}</tbody></table>`;
 const selected=new Set(m.provinces),gs=[...visibleZones(r.settings.regionGroups),{name:'未分组',provinces:[]}];const grouped=new Set(gs.flatMap(g=>g.provinces));
 const picker=gs.map(g=>{const ps=m.allProvinces.filter(p=>g.name==='未分组'?!grouped.has(short(p)):g.provinces.includes(short(p)));return ps.length?`<div class="bprov-g"><button class="linkbtn" data-bprovzone="${esc(g.name)}" aria-pressed="${ps.every(p=>selected.has(p))}">${esc(g.name)}</button>${ps.map(p=>`<label class="pchip ${selected.has(p)?'picked':''}"><input type="checkbox" data-bprov="${esc(p)}" ${selected.has(p)?'checked':''}>${esc(short(p))}</label>`).join('')}</div>`:''}).join('');
 return `<section class="panel band-panel ${focusState.adjust||mobile.report?'show-adjust':'hide-adjust'}"><div class="panel-head"><h2>分段汇总与测算</h2><button class="btn" data-adjusttoggle aria-pressed="${focusState.adjust}">${focusState.adjust?'收起测算调整':'展开测算调整'}</button><span class="hint">${esc(r.rangeLabel)} · 自选流向 · 在“测算调整”里填每票加减（元），看对网点单票和总费用的影响 · 只用于推演，不改账单</span></div><div class="band-ctl"><details class="bprov" ${bm.provOpen?'open':''}><summary>流向：${m.allSelected?'全部流向':`已选 ${m.provinces.length} 个省`} <button class="linkbtn" data-bprovall>清除选择</button><span class="hint">（可按区域整组勾选）</span></summary>${picker}</details></div><div class="tw">${table}</div><p class="hint">测算调整为推演值，按票计算，税口径沿用原账单；不影响账单、其他页面与报价。上方流向矩阵同步使用这组分段，仍显示全局测算范围。</p></section>`}
function bandSchemesPanel(){return `<section class="panel desktop-only"><div class="panel-head"><h2>常用分段</h2><span class="hint">最多 5 套 · 在成本矩阵的自定义分段中保存</span></div>${(st.meta.config.bandSchemes||[]).map((s,i)=>`<div class="row"><span>${esc(s.name)} · ${s.breakpoints.join(', ')} kg</span><button class="btn" data-banddelete="${i}">删除</button></div>`).join('')||'<p class="hint">暂无常用分段。</p>'}</section>`}
function changeBands(){const v=bandRequest();focusState.bandMode=v.mode;focusState.bps=v.breakpoints;focusState.text=v.breakpoints.join(', ');bm.changes={};rememberBands();schedule('切换测算重量段')}
function refreshBandPanel(){const old=document.querySelector('.band-panel');if(!old||!st.result)return;const a=document.activeElement,id=a?.id,pos=a?.selectionStart,end=a?.selectionEnd;old.outerHTML=bandMeasurePanel(st.result);const next=id?document.getElementById(id):null;if(next){next.focus({preventScroll:true});try{next.setSelectionRange(pos,end)}catch{}}}
document.addEventListener('toggle',e=>{if(e.target.matches?.('.bprov'))bm.provOpen=e.target.open},true);
document.addEventListener('input',e=>{const t=e.target;if(t.id==='bandText'){bm.text=t.value;bm.error=BandMath.parse(t.value).err||'';$('#bandError').textContent=bm.error;t.setAttribute('aria-invalid',!!bm.error)}if(t.id==='bandName')bm.name=t.value;
 if(t.dataset.badj!==undefined){const raw=t.value.trim(),valid=raw===''||(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)&&Math.abs(Number(raw))<=1000000);t.setAttribute('aria-invalid',!valid);t.setCustomValidity(valid?'':'请输入 −1000000 至 1000000 的数字');if(valid){bm.changes[+t.dataset.badj]=raw;refreshBandPanel()}else toast('测算调整请输入数字，可为负数')}});
document.addEventListener('change',e=>{const t=e.target;if(t.dataset.bprov!==undefined){const selected=new Set(st.result.bandMeasure.provinces);t.checked?selected.add(t.dataset.bprov):selected.delete(t.dataset.bprov);bm.provinces=[...selected];schedule('切换测算流向')}
 if(t.id==='bandSaved'&&t.value!==''){const s=st.meta.config.bandSchemes[+t.value];bm.preset='custom';bm.bps=[...s.breakpoints];bm.text=s.breakpoints.join(', ');bm.error='';changeBands()}});
document.addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||t.disabled)return;
 if(t.dataset.bpreset){bm.preset=t.dataset.bpreset;bm.error='';changeBands();return}
 if(t.hasAttribute('data-bandapply')){const p=BandMath.parse(bm.text);if(p.err){bm.error=p.err;refreshBandPanel();return}bm.bps=p.bps;bm.text=p.bps.join(', ');bm.error='';changeBands();if(p.normalized)toast('已按升序排列并去重');return}
 if(t.hasAttribute('data-bprovall')){e.preventDefault();bm.provinces=null;schedule('恢复全部测算流向');return}
 if(t.dataset.bprovzone){const m=st.result.bandMeasure,selected=new Set(m.provinces),g=visibleZones().find(g=>g.name===t.dataset.bprovzone),grouped=visibleZones().flatMap(g=>g.provinces);const ps=m.allProvinces.filter(p=>g?g.provinces.includes(short(p)):!grouped.includes(short(p))),all=ps.every(p=>selected.has(p));ps.forEach(p=>all?selected.delete(p):selected.add(p));bm.provinces=[...selected];schedule('切换测算区域');return}
 if(t.hasAttribute('data-bandsave')||t.dataset.banddelete!==undefined){try{let list=[...(st.meta.config.bandSchemes||[])];if(t.hasAttribute('data-bandsave')){const p=BandMath.parse(bm.text);if(p.err)throw Error(p.err);if(JSON.stringify(p.bps)!==JSON.stringify(bm.bps))throw Error('请先应用当前分段点');if(!bm.name.trim())throw Error('请填写常用分段名称');if(list.length>=5)throw Error('最多保存 5 套，请在设置中删除旧方案');list.push({name:bm.name.trim(),breakpoints:p.bps})}else list.splice(+t.dataset.banddelete,1);t.disabled=true;await api('config',{...st.meta.config,bandSchemes:list,expectedVersion:st.meta.dataVersion});await reloadMeta();if(cfgDraft)cfgDraft.bandSchemes=clone(list);toast('常用分段已保存');if(st.page==='analysis')schedule('保存常用分段');else render()}catch(err){toast(err.message);t.disabled=false}}
});

;
// v34-focus.js
'use strict';
const FocusMath=(()=>{
 const label=r=>!r?'全部重量':r.max==null?`${r.min}kg以上`:r.min===0?`≤${r.max}kg`:`${r.min}–${r.max}kg`;
 const unit=(mode,lo,line=3)=>mode==='auto'?(lo>=line?'kg':'ticket'):mode;
 function range(lo,hi){const a=String(lo).trim(),b=String(hi).trim(),min=Number(a),max=b===''?null:Number(b);if(a===''||!Number.isFinite(min)||min<0||min>10000||Math.abs(min*10-Math.round(min*10))>1e-8)throw Error('下限须为0–10000kg内的0.1kg刻度');if(max!==null&&(!Number.isFinite(max)||max<=min||max>10000||Math.abs(max*10-Math.round(max*10))>1e-8))throw Error('上限须大于下限，按0.1kg刻度，留空表示以上');return {min,max}}
 function parse(text,r){const xs=String(text).split(/[,，、\s]+/).filter(Boolean).map(Number);const p=(!xs.length||xs.some(x=>!Number.isFinite(x)||x<=0||x>10000||Math.abs(x*10-Math.round(x*10))>1e-8)||new Set(xs).size>11)?{err:'请填写1–11个0.1kg刻度的分段点'}:{bps:[...new Set(xs)].sort((a,b)=>a-b)};if(p.err)return p;if(r&&p.bps.some(x=>x<=r.min||(r.max!=null&&x>=r.max)))return {err:'分段点须在当前重量范围以内'};return p}
 return {label,unit,range,parse};
})();
if(typeof module!=='undefined')module.exports=FocusMath;
const focusState={stack:[],expanded:[],costView:'grid',adjust:false,error:'',bandError:'',bandMode:'smart',width:1,bps:[],text:'',bubble:null,bubbleSeq:0};
Object.assign(st,{weightRange:null,costUnit:'auto',costView:'grid'});
const unitOf=(b,r=st.result)=>FocusMath.unit(st.costUnit,b.lo,r?.costUnitLine||3);
const heavyRange=r=>(r.weightRange?.min??0)>=3;
const rangeUnit=(r=st.result)=>FocusMath.unit(st.costUnit,r?.weightRange?.min||0,r?.costUnitLine||3);
const perKg=c=>c?.w?c.fee/c.w:c?.perKg??null;
const mainCost=(c,mode)=>mode==='kg'?perKg(c):c?.avg;
function focusRequest(){return {weightRange:st.weightRange,costUnit:st.costUnit,expandBand:focusState.expanded,bands:focusState.bandMode==='equal'?{mode:'equal',width:focusState.width}:focusState.bandMode==='smart'?{mode:'smart'}:{mode:focusState.bandMode,breakpoints:focusState.bps},provinces:bm.provinces}}
function focusUrl(){const u=new URL(location.href);u.searchParams.set('view',JSON.stringify({customers:st.sel,start:st.start,end:st.end,dateBasis:st.dateBasis,preset:st.preset,level:st.level,excludeZones:st.excludeZones,weightRange:st.weightRange,costUnit:st.costUnit,bands:focusRequest().bands,expandBand:focusState.expanded,provinces:bm.provinces}));history.replaceState(null,'',u)}
function readFocusUrl(){try{const raw=new URL(location.href).searchParams.get('view');if(!raw)return;const v=JSON.parse(raw);if(v.weightRange)st.weightRange=FocusMath.range(v.weightRange.min,v.weightRange.max??'');if(v.customers==='all'||Array.isArray(v.customers)&&v.customers.length<=8)st.sel=v.customers;for(const k of ['start','end','dateBasis','preset','level'])if(typeof v[k]==='string')st[k]=v[k];if(Array.isArray(v.excludeZones))st.excludeZones=v.excludeZones;if(['auto','ticket','kg'].includes(v.costUnit))st.costUnit=v.costUnit;if(v.bands){focusState.bandMode=v.bands.mode||'smart';focusState.width=v.bands.width||1;focusState.bps=v.bands.breakpoints||[];focusState.text=focusState.bps.join(', ')}if(Array.isArray(v.expandBand))focusState.expanded=v.expandBand;if(Array.isArray(v.provinces))bm.provinces=v.provinces;focusState.stack=st.weightRange?[null]:[]}catch(e){toast('网址筛选无效，已使用默认值')}}
function weightRangeField(){const choices=[[null,'全部重量'],[{min:1,max:3},'1–3kg'],[{min:3,max:null},'3kg以上'],[{min:3,max:5},'3–5kg'],[{min:5,max:10},'5–10kg'],[{min:10,max:null},'10kg以上']],encode=r=>r?`${r.min}|${r.max??''}`:'';return `<div class="field wr-field"><span class="lab">重量范围 ${tip('整页按原始结算重量统计，左开右闭，可与客户叠加；报价页始终使用全部重量。')}</span><div class="wr-row"><div class="seg">${choices.map(([r,l])=>`<button data-wrset="${encode(r)}" aria-pressed="${JSON.stringify(r)===JSON.stringify(st.weightRange)}">${l}</button>`).join('')}</div><div class="wr-custom"><input id="wrLo" class="search num" inputmode="decimal" aria-label="重量下限 kg" placeholder="下限" value="${st.weightRange?.min??''}"> – <input id="wrHi" class="search num" inputmode="decimal" aria-label="重量上限 kg，留空表示以上" placeholder="上限（可空）" value="${st.weightRange?.max??''}"> kg <button class="btn" data-wrapply>应用</button><span class="err" role="status" id="wrError">${esc(focusState.error)}</span></div></div></div>`}
function setWeightRange(r,how='push'){if(how==='root')focusState.stack=r?[null]:[];else if(how==='push'&&JSON.stringify(r)!==JSON.stringify(st.weightRange))focusState.stack.push(st.weightRange);if(!r)focusState.stack=[];st.weightRange=r;focusState.expanded=[];focusState.bandMode='smart';focusState.error='';focusState.bandError='';bm.changes={};st.compareBand=null;st.showAll=false;closeCostBubble();focusUrl();schedule('切换重量范围')}
function rangeCrumbs(r){const path=[...focusState.stack,r.weightRange];return `<nav class="crumbs" aria-label="重量范围路径">${path.map((x,i)=>i===path.length-1?`<b>${esc(FocusMath.label(x))}</b>`:`<button class="linkbtn" data-crumb="${i}">${esc(FocusMath.label(x))}</button>`).join('<span class="sep">›</span>')}</nav>`}
function rangeStrip(r){return `<div class="range-strip">${rangeCrumbs(r)}<span class="hint">${esc(r.mode==='all'?'全部客户':r.customers.join('、'))} · 占全网票数 <b>${pct(r.rangeShare.n,2)}</b>、账单费用 <b>${pct(r.rangeShare.fee,2)}</b> · 同日期、剩余流向</span></div>`}
function kpis(r){const t=r.overview,m=rangeUnit(r),gap=t.eqPerKg==null?null:t.systemPerKg/t.eqPerKg-1;const extra=`<div class="kpi ${m==='kg'?'accent':''}"><span class="k">每公斤实际成本 ${tip('账单费用加已开模拟 ÷ 实际结算重量；网点参考只按账单费用与客户自身省份×0.1kg重量结构折算。')}</span><span class="v num">${fmt(t.perKg,3)}<small> 元/kg</small></span><span class="s">账单 ${fmt(t.systemPerKg,3)}${r.mode==='all'?'':` · 同流向同重量参考 ${fmt(t.eqPerKg,3)} · ${gap==null?'无参考':Math.abs(gap)<.005?'持平':(gap>0?'贵 ':'便宜 ')+pct(Math.abs(gap))}`}</span></div>`;return legacyKpis(r).replace('<section class="kpi-band">','<section class="kpi-band focus-kpis">'+rangeStrip(r)).replace('</div><div class="kpis analysis-kpis kpi-sub">',extra+'</div><div class="kpis analysis-kpis kpi-sub">')}
function appliedCustomPoints(r=st.result){
 const p=FocusMath.parse(focusState.text,st.weightRange),applied=r?.bandSpec;
 return !st.pending&&focusState.bandMode==='custom'&&!p.err&&applied?.mode==='custom'&&JSON.stringify(p.bps)===JSON.stringify(applied.breakpoints)?[...applied.breakpoints]:null;
}
function closeBandMenu(){const menu=document.querySelector('#savedBandMenu'),button=document.querySelector('[data-savedbands]');if(menu)menu.hidden=true;button?.setAttribute('aria-expanded','false')}
function focusBandControls(r){
 const top=r.weightDistribution.max,width=top-(r.weightRange?.min||0),steps=[.1,.2,.5,1,2,5,10].filter(x=>width/x>=2&&Math.ceil(width/x)<=12),m=focusState.bandMode,schemes=st.meta.config.bandSchemes||[],canSave=!!appliedCustomPoints(r);
 return `<div class="band-ctl focus-controls"><div class="band-top"><div class="seg" aria-label="范围内分段"><button data-fmode="smart" aria-pressed="${m==='smart'}">智能分段</button>${steps.map(x=>`<button data-fwidth="${x}" aria-pressed="${m==='equal'&&focusState.width===x}">每 ${x}kg</button>`).join('')}<button data-fmode="preset" aria-pressed="${m==='preset'}">报价常用段</button><button data-fmode="custom" aria-pressed="${m==='custom'}">自定义</button></div><div class="band-saved"><button class="btn" data-savedbands aria-haspopup="menu" aria-controls="savedBandMenu" aria-expanded="false" ${schemes.length?'':'disabled title="在自定义分段后保存"'}>常用分段 ▾</button><div class="band-menu" id="savedBandMenu" role="menu" aria-label="常用分段" hidden>${schemes.map((s,i)=>`<button role="menuitem" data-savedband="${i}">${esc(s.name)}<small>${esc(s.breakpoints.join(', '))} kg</small></button>`).join('')}</div></div></div>${m==='custom'?`<div class="band-custom"><label for="focusPoints" title="${esc(r.rangeLabel)}内，最多12段">分段点 kg</label><input id="focusPoints" class="band-input band-points" aria-label="自定义分段点 kg" inputmode="decimal" value="${esc(focusState.text)}" placeholder="例如 0.5, 1, 2, 3"><button class="btn primary" data-focuspoints>应用分段</button><div class="band-save" ${canSave?'':'hidden'}><input id="bandName" class="band-input" aria-label="常用分段名称" placeholder="名称" maxlength="30" value="${esc(bm.name)}"><button class="btn" data-focussave>保存为常用</button></div><span class="err" id="focusBandError" role="status">${esc(focusState.bandError)}</span></div>`:''}</div>`;
}
function unitControls(){return `<div class="seg" aria-label="成本口径">${[['auto','自动'],['ticket','按票'],['kg','按公斤']].map(([k,l])=>`<button data-costunit="${k}" aria-pressed="${st.costUnit===k}">${l}</button>`).join('')}</div>`}
function chartPanel(r){const wd=r.weightDistribution,bs=r.bands,bins=wd.bins,kg=rangeUnit(r)==='kg',W=1180,H=280,L=46,R=60,T=20,B=40,iw=W-L-R,ih=H-T-B,n=r.overview.n||1,bw=iw/Math.max(1,bins.length);const ys=bins.map(x=>st.unit==='share'?x.n/n:x.n),ymax=Math.max(...ys,1e-9),costs=bins.filter(x=>x.n>=20).map(x=>kg?x.perKg:x.avg),cmax=Math.max(...costs,1),X=i=>L+i*bw,Y=v=>T+ih-v/ymax*ih,YC=v=>T+ih-v/cmax*ih;let g='';for(let i=0;i<=4;i++){const v=ymax*i/4;g+=`<line x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line2)"/><text x="${L-6}" y="${Y(v)+4}" text-anchor="end">${st.unit==='share'?pct(v,0):int(v)}</text><text x="${W-R+6}" y="${Y(v)+4}">${fmt(cmax*i/4,2)}</text>`}
 bins.forEach((x,i)=>{const band=bs.find(b=>x.lo>=b.lo&&(b.hi==null||x.lo<b.hi)),cls=band?.cls||'low';g+=`<rect data-chartband="${i}" x="${X(i)+1}" y="${Y(ys[i])}" width="${Math.max(.5,bw-2)}" height="${Math.max(0,T+ih-Y(ys[i]))}" fill="var(--c-${cls})" rx="1"><title>${x.lo}–${x.hi}kg · ${int(x.n)}票 · 每公斤 ${fmt(x.perKg,3)}元 · 单票 ${fmt(x.avg,3)}元</title></rect>`});
 let points=[];const flush=()=>{if(points.length)g+=`<polyline points="${points.join(' ')}" fill="none" stroke="var(--r2)" stroke-width="2"/>`;points=[]};bins.forEach((x,i)=>{if(x.n>=20)points.push(`${X(i)+bw/2},${YC(kg?x.perKg:x.avg)}`);else flush()});flush();
 const lab=Math.ceil(bins.length/12);bins.forEach((x,i)=>{if(i%lab===0)g+=`<text x="${X(i)}" y="${H-B+16}">${x.lo}</text>`});g+=`<text x="${W-R}" y="${H-6}" text-anchor="end">结算重量 kg</text>`;
 for(const s of r.steps){if(s.step>wd.min&&s.step<wd.max){const x=L+(s.step-wd.min)/(wd.max-wd.min)*iw;g+=`<line x1="${x}" x2="${x}" y1="${T}" y2="${T+ih}" stroke="var(--warn)" stroke-dasharray="3 3"><title>${s.step}kg 计费档位</title></line>`}}
 return `<section class="panel focus-chart"><div class="panel-head"><h2>重量分布与${kg?'每公斤':''}成本</h2><span class="hint">${esc(r.rangeLabel)} · 每根柱 ${wd.binWidth}kg · 红线${kg?'每公斤':'单票'}成本 · ≥20票才画 · 虚线为计费档位</span>${chartControls()}</div><div class="chart"><svg id="rangeChart" viewBox="0 0 ${W} ${H}" class="dchart" role="img" aria-label="重量分布与成本">${g}<rect id="dragSelection" x="0" y="${T}" width="0" height="${ih}" fill="var(--accent)" opacity=".2" pointer-events="none"/></svg></div><p class="hint">${mobileLayout()?'点柱子可聚焦或细分；也可在筛选中输入范围。':'拖选一段直接聚焦，或点击柱子选择聚焦、细分。'}</p></section>`}
function heatPanel(r){const h=r.heat,bs=r.bands,allN=r.overview.n,cost=(c,b)=>mainCost(c,unitOf(b,r));const values={ticket:[],kg:[]};for(const row of h.allRows||h.rows)for(let j=0;j<bs.length;j++){const c=row.cells[j],u=unitOf(bs[j],r),v=cost(c,bs[j]);if(c.n>=20&&v!=null)values[u].push(v)}const cuts=Object.fromEntries(Object.entries(values).map(([k,v])=>{v.sort((a,b)=>a-b);return [k,[.2,.4,.6,.8].map(q=>v[Math.min(v.length-1,Math.floor(q*v.length))]??0)]}));
 const sub=c=>st.heatUnit==='weight'?fmt(c.avgW,2)+'kg':st.heatUnit==='count'?int(c.n)+'票':st.heatUnit==='kg'?fmt(perKg(c),2)+'/kg':pct(c.n/(allN||1));
 const cell=(c,b,j,row,aggregate=false)=>{if(!c.n)return '<td class="c empty">·</td>';const mode=unitOf(b,r),v=cost(c,b),dv=mode==='kg'?c.kgDeviation:c.deviation;let color=c.n<20?'small':'s'+(1+cuts[mode].filter(x=>v>=x).length);if(st.colorMode==='network'&&r.mode!=='all')color=dv==null?'small':dv<=-.05?'g2':dv<=-.02?'g1':dv<.02?'n0':dv<.05?'r1':'r2';return `<td class="c ${aggregate?'n0 aggregate':color}" ${aggregate?'':`tabindex="0" data-costflow="${esc(row.flow)}" data-costlevel="${row._level||r.level}" data-costband="${j}"`} title="${int(c.n)}票 · 均重${fmt(c.avgW)}kg · 单票${fmt(c.avg,3)}元 · 每公斤${fmt(perKg(c),3)}元"><span class="a num">${fmt(v,mobileLayout()?2:3)}</span><span class="m num">${sub(c)}</span>${dv!=null&&Math.abs(dv)>=.02&&r.mode!=='all'?`<span class="dv ${dv>0?'up':'down'}">${dv>0?'▲':'▼'}${Math.abs(dv*100).toFixed(0)}%</span>`:''}</td>`};
 const row=(x,aggregate=false)=>`<tr class="${aggregate?'foot':x.provinces?'zrow':x._level?'zsub':''}"><th class="rowh">${x.provinces?`<button class="ztoggle" data-expandzone="${esc(x.flow)}" aria-expanded="${st.expandedZones.includes(x.flow)}">${st.expandedZones.includes(x.flow)?'▾':'▸'} ${esc(x.flow)}</button>`:esc(aggregate?x.flow:r.level==='city'?x.flow.split('/').reverse().join(' · '):short(x.flow))}</th>${x.cells.map((c,j)=>cell(c,bs[j],j,x,aggregate)).join('')}<td class="tot num">${fmt(mainCost(x.total,rangeUnit(r)),2)}<small class="m num">${sub(x.total)}</small></td></tr>`;
 const shown=r.level==='province'&&mobileLayout()?h.allRows:h.rows,rows=r.level==='zone'?shown.flatMap(z=>[z,...(st.expandedZones.includes(z.flow)?z.provinces.map(p=>({...p,_level:'province'})):[])]):shown;
 return `<section class="panel heat-panel focus-heat ${bs.length>7?'many-bands':''}" id="heatPanel"><div class="panel-head"><h2>重量段 × 流向成本${r.weightRange?' · '+esc(r.rangeLabel):''}</h2><span class="hint">重量单位kg · 自动以${r.costUnitLine}kg为界 · 点格子看构成 · 少于20票灰显</span><div class="focus-tools">${unitControls()}<div class="seg" aria-label="格子小字">${[['share','占比'],['count','票数'],['weight','均重'],['kg','每公斤']].map(([k,l])=>`<button data-heatunit="${k}" aria-pressed="${st.heatUnit===k}">${l}</button>`).join('')}</div>${r.mode!=='all'?`<div class="seg"><button data-color="cost" aria-pressed="${st.colorMode==='cost'}">颜色：成本区间</button><button data-color="network" aria-pressed="${st.colorMode==='network'}">与网点比</button></div>`:''}</div></div>${focusBandControls(r)}<div class="tw"><table class="heat"><thead><tr><th class="rowh">${r.level==='city'?'城市':r.level==='zone'?'区域':'流向'}</th>${bs.map((b,i)=>`<th><div class="bandh"><span class="bl num">${esc(b.label.replace(/kg/g,''))}${b.child?' ↳':''}</span><span class="bw num">均重${fmt(h.total.cells[i].avgW)}kg<br>单票${fmt(h.total.cells[i].avg,2)}元</span><span class="cls ${b.cls}">${pct(b.share,b.share<.1?1:0)}</span><span class="bu">${unitOf(b,r)==='kg'?'元/kg':'元/票'}</span><div class="bact"><button class="linkbtn" data-wfocus="${b.lo}|${b.hi??''}">聚焦</button><button class="linkbtn" data-wsplit="${esc(b.child||b.label)}">${b.child?'收起':'细分'}</button></div></div></th>`).join('')}<th>合计<small>${rangeUnit(r)==='kg'?'元/kg':'元/票'}</small></th></tr></thead><tbody>${rows.map(x=>row(x)).join('')}${h.rest&&!(mobileLayout()&&r.level==='province')?row(h.rest,true):''}${row(h.total,true)}</tbody></table></div>${r.level!=='zone'&&h.rowCount>12&&!mobileLayout()?`<button class="more" id="moreBtn">${st.showAll?'只看前12个':`展开全部${h.rowCount}个流向`}</button>`:''}<div class="legend">${['ticket','kg'].filter(k=>values[k].length).map(k=>`<span>${k==='kg'?'元/kg':'元/票'}分别分档 · 浅→深 ${fmt(cuts[k][0])}—${fmt(cuts[k][3])}</span>`).join('')}<span>比较按账单同流向同重量，不含模拟</span></div></section>`}
function costEstimate(c,b){if(!c.n)return '—';if(unitOf(b)==='ticket')return `${fmt(c.avg,3)}<small>元/票</small>`;return c.fit?`${fmt(c.fit.first,3)}<small>元/票</small><span class="plus"> + </span>${fmt(c.fit.continuation,3)}<small>元/kg</small>`:`均 ${fmt(c.perKg,3)}<small>元/kg</small><span class="hint">${esc(c.reason||'')}</span>`}
function heavyCostPanel(r){const h=r.heavyCost;if(!h)return '';const grid=st.costView==='grid',rows=h.rows.concat(h.total);let body;
 if(grid){const tr=x=>`<tr><th>${esc(r.level==='province'?short(x.flow):x.flow)}<small class="hint"> ${int(x.total.n)}票</small></th>${x.cells.map((c,i)=>`<td class="num ${!c.fit&&unitOf(r.bands[i],r)==='kg'?'few':''}">${costEstimate(c,r.bands[i])}</td>`).join('')}</tr>`;body=mobileLayout()?`<div class="cost-pairs">${rows.map(x=>`<article class="cost-pair"><h3>${esc(x.flow)} <small>${int(x.total.n)}票</small></h3><table><tbody>${x.cells.map((c,i)=>`<tr class="cost-source ${c.n<20?'few':''}"><th>${esc(r.bands[i].label)}</th><td><small>票数</small><b class="num">${int(c.n)}</b></td><td><small>${unitOf(r.bands[i],r)==='kg'?'平均 元/kg':'单票 元/票'}</small><b class="num">${fmt(unitOf(r.bands[i],r)==='kg'?c.perKg:c.avg,3)}</b></td></tr><tr class="cost-outcome ${c.n<20?'few':''}"><td><small>${unitOf(r.bands[i],r)==='kg'?'首重 元/票':'平均重量 kg'}</small><b class="num">${unitOf(r.bands[i],r)==='kg'?(c.fit?fmt(c.fit.first,3):'—'):fmt(c.avgW)}</b></td><td><small>${unitOf(r.bands[i],r)==='kg'?'续重 元/kg':'账单总费用 元'}</small><b class="num">${unitOf(r.bands[i],r)==='kg'?(c.fit?fmt(c.fit.continuation,3):'—'):fmt(c.fee)}</b></td><td><small>账单单票 元</small><b class="num">${fmt(c.avg,3)}</b>${!c.fit?`<span class="hint">${esc(c.reason||'无样本')}</span>`:''}</td></tr>`).join('')}</tbody></table></article>`).join('')}</div>`:`<div class="tw"><table class="list fin ctgrid"><thead><tr><th>流向</th>${r.bands.map(b=>`<th>${esc(b.label)}<br><small>${unitOf(b,r)==='kg'?'首重 + 续重':'每票'}</small></th>`).join('')}</tr></thead><tbody>${rows.map(tr).join('')}</tbody></table></div>`}
 else {const cells=c=>[int(c.n),pct(c.share??1),fmt(c.avgW),fmt(c.avg,3),fmt(c.perKg,3),...(r.mode==='all'?[]:[fmt(c.networkPerKg,3)]),c.fit?fmt(c.fit.first,3):'—',c.fit?fmt(c.fit.continuation,3):esc(c.reason||'—')],headers=['票数','占比','均重kg','单票元','每公斤元',...(r.mode==='all'?[]:['网点同结构元/kg']),`首重${r.weightRange.min}kg元`,'续重元/kg'];body=mobileLayout()?`<div class="cost-pairs">${rows.map(x=>`<article class="cost-pair ${x.total.n<20?'few':''}"><h3>${esc(x.flow)}</h3><dl>${cells(x.total).map((v,i)=>`<div><dt>${headers[i]}</dt><dd class="num">${v}</dd></div>`).join('')}</dl></article>`).join('')}</div>`:`<div class="tw"><table class="list fin ctsummary"><thead><tr><th>流向</th>${headers.map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${rows.map(x=>`<tr class="${x.total.n<20?'few':''}"><th>${esc(x.flow)}</th>${cells(x.total).map(v=>`<td class="num">${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`}
 return `<section class="panel heavy-panel" id="heavyPanel"><div class="panel-head"><h2>重货成本表 · ${esc(r.rangeLabel)}</h2><span class="hint">正常件 · 账单费用 · 未含模拟</span><div class="focus-tools"><div class="seg"><button data-costview="grid" aria-pressed="${grid}">流向 × 重量段</button><button data-costview="summary" aria-pressed="${!grid}">按流向汇总</button></div><button class="btn primary" data-heavyexport>导出成本表 Excel</button></div></div>${body}<p class="hint">成本 ≈ 首重（段下限处）+ 续重 ×（重量 − 段下限）。${esc(h.method)}。各段均可查看账单，作为报价成本参考；税口径沿用原账单。</p></section>`}
let bubbleAnchor=null;
function closeCostBubble(){focusState.bubbleSeq++;focusState.bubble=null;document.querySelector('#costBubble')?.remove();document.querySelectorAll('.picked').forEach(x=>x.classList.remove('picked'))}
async function openCostBubble(td){closeCostBubble();const g=focusState.bubbleSeq,b=st.result.bands[+td.dataset.costband];bubbleAnchor=td;const scope={...request(),level:td.dataset.costlevel||st.level,flow:td.dataset.costflow,band:{lo:b.lo,hi:b.hi},label:b.label,customerLabel:selName()};focusState.bubble={scope,mode:unitOf(b),loading:true};drawCostBubble();try{const data=await api('analysis/breakdown',scope);if(g!==focusState.bubbleSeq)return;focusState.bubble={scope,mode:unitOf(b),data};drawCostBubble()}catch(e){if(g===focusState.bubbleSeq){focusState.bubble.error=e.message;drawCostBubble()}}}
function drawCostBubble(){document.querySelector('#costBubble')?.remove();const b=focusState.bubble;if(!b)return;const el=document.createElement('section');el.id='costBubble';el.className='bubble';el.setAttribute('role','dialog');el.setAttribute('aria-label','成本构成');el.tabIndex=-1;let body=b.loading?'<p role="status">正在读取费用构成…</p>':b.error?`<p role="alert">${esc(b.error)}</p>`:'';
 if(b.data){const {cost:c,network:n,singleCustomer:cust}=b.data,sim=b.data.simulation||{count:0,perTicket:0,perKg:0},kg=b.mode==='kg',f=c.fit,parts=c.parts,pf=f?.parts,net=n.parts,add=sim.count?(sim.perTicket||0):0,actual={avg:c.avg==null?null:c.avg+add,perKg:c.perKg==null?null:c.perKg+(sim.count?sim.perKg||0:0)};
 const groups=[['中转费合计',[['transit','中转费'],['operation','操作费'],['pack','建包费'],['season','旺季中转费']]],['派费合计',[['baseDispatch','基础派费'],['weightDispatch','续重派费'],['zoneDispatch','区域加收派费'],['secondTransit','二级中转费']]],['面单加价',[['waybill','面单加价']]],['账单其他费用',[['other','未列入以上分项的差额']]]];
 const sum=(ks,obj,key)=>ks.reduce((s,k)=>s+(obj?.[k]?.[key]||0),0),tr=(name,ks,cls)=>`<tr class="${cls}"><th>${name}</th><td class="num">${fmt(sum(ks,parts,kg?'perKg':'perTicket'),3)}</td>${kg?`<td class="num">${f?fmt(sum(ks,pf,'first'),3):'—'}</td><td class="num">${f?fmt(sum(ks,pf,'continuation'),3):'—'}</td>`:cust?`<td class="num">${n.n?fmt(sum(ks,net,'perTicket'),3):'—'}</td>`:''}</tr>`;let rows='';
 for(const [name,items] of groups){const ks=items.map(x=>x[0]);if(name==='账单其他费用'&&Math.abs(sum(ks,parts,'total'))<1e-7)continue;rows+=tr(name,ks,'bg');if(items.length>1)for(const [k,l] of items)if(Math.abs(parts[k]?.total||0)>1e-8||Math.abs(net[k]?.total||0)>1e-8)rows+=tr(l,[k],'bs')}
 rows+=tr('账单合计',['fee'],'bt');
 if(sim.count)rows+=`<tr class="bg simulation-row"><th>成本模拟（已开 ${sim.count} 项）</th><td class="num">${fmt(kg?sim.perKg:sim.perTicket,3)}</td>${kg?`<td class="num">${fmt(add,3)}</td><td class="num">0.000</td>`:cust?'<td class="num">—</td>':''}</tr><tr class="bt actual-total"><th>实际合计</th><td class="num">${fmt(kg?actual.perKg:actual.avg,3)}</td>${kg?`<td class="num">${f?fmt(f.first+add,3):'—'}</td><td class="num">${f?fmt(f.continuation,3):'—'}</td>`:cust?'<td class="num">—</td>':''}</tr>`;
 const form=kg?f?`≈ <b>${fmt(f.first+add,3)}</b> 元/票 + <b>${fmt(f.continuation,3)}</b> 元/kg ×（重量 − ${b.scope.band.lo}）${f.fallback?`<p class="hint">${esc(c.reason)}：${esc(FocusMath.label(b.data.fallbackRange))}，${int(f.n)}票。</p>`:''}`:esc(c.reason||'无数据'):'';
 body=`<p class="hint">${int(c.n)}票 · 均重${fmt(c.avgW)}kg · 单票${fmt(actual.avg,3)}元 · 每公斤${fmt(actual.perKg,3)}元</p><div class="bb-m"><b>${sim.count?'成本构成（含模拟）':'账单费用构成'}</b><div class="seg"><button data-bmode="ticket" aria-pressed="${!kg}">按票</button><button data-bmode="kg" aria-pressed="${kg}">按公斤</button></div></div>${form?`<div class="bb-f">${form}</div>`:''}<table class="bb-t"><thead><tr><th>项目</th><th>${kg?'平均 元/kg':'元/票'}</th>${kg?'<th>首重 元/票</th><th>续重 元/kg</th>':cust?'<th>网点同格</th>':''}</tr></thead><tbody>${rows}</tbody></table>${cust?`<p class="hint">网点同流向同段：${fmt(kg?n.perKg:n.avg,3)} ${kg?'元/kg':'元/票'}${kg&&n.fit?` · 首重${fmt(n.fit.first,3)} + 续重${fmt(n.fit.continuation,3)}${n.fit.fallback?'（当前范围同流向重货拟合）':''}`:''}</p>`:''}<p class="hint">返利单列，不计入账单合计：中转返利 ${fmt(parts.rebateTransit?.perTicket,3)} 元/票；二级中转返利 ${fmt(parts.rebateDispatch?.perTicket,3)} 元/票。${sim.count?'实际合计 = 账单合计 + 成本模拟，与矩阵格子一致。'+(kg?'模拟按本格平均元/票摊入首重；账单拟合与网点参考不受影响。':'网点同格列为账单口径。'):'费用构成未含成本模拟。'}</p><div class="bb-act"><button class="btn" data-bwaybill>查看运单</button></div>`}
 el.innerHTML=`<div class="bb-h"><b>${esc(b.scope.flow)} · ${esc(b.scope.label)}</b><button class="xbtn" data-bclose aria-label="关闭成本构成">×</button></div>${body}`;document.body.append(el);bubbleAnchor?.classList.add('picked');if(!mobileLayout()&&bubbleAnchor?.isConnected){const rc=bubbleAnchor.getBoundingClientRect(),w=el.offsetWidth,h=el.offsetHeight;el.style.left=Math.max(8,Math.min(rc.left+rc.width/2-w/2,innerWidth-w-8))+scrollX+'px';el.style.top=(rc.bottom+h+12>innerHeight&&rc.top>h+8?rc.top-h-6:rc.bottom+6)+scrollY+'px'}el.focus({preventScroll:true})}
async function exportHeavy(){const r=st.result;try{const res=await fetch('/api/v2/analysis/export',{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':st.token},body:JSON.stringify({snapshotId:r.snapshotId,modules:['heavy'],heavyView:st.costView,costUnit:st.costUnit})});if(!res.ok)throw Error((await res.json()).error);const url=URL.createObjectURL(await res.blob()),a=document.createElement('a');a.href=url;a.download=`重货成本表_${selName()}_${r.rangeLabel}_${r.scope.start}_${r.scope.end}.xlsx`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){toast(e.message)}}
function changeFocusBands(){focusState.expanded=[];bm.changes={};focusState.bandError='';focusUrl();schedule('改重量段')}
function bandActions(b,anchor){document.querySelector('#bandActions')?.remove();const e=document.createElement('div');e.id='bandActions';e.className='band-actions';e.setAttribute('role','dialog');e.setAttribute('aria-label','重量段操作');e.innerHTML=`<b>${esc(b.label||`${b.lo}–${b.hi}kg`)}</b><button class="btn" data-wfocus="${b.lo}|${b.hi??''}">聚焦这一段</button><button class="btn" data-chart-split="${b.lo}|${b.hi??''}">细分这一段</button><button class="btn" data-bandclose>关闭</button>`;document.body.append(e);e.querySelector('button').focus()}
document.addEventListener('click',async e=>{const t=e.target.closest('button,[data-costflow],[data-chartband]');if(!e.target.closest('#costBubble,[data-costflow]')&&focusState.bubble)closeCostBubble();if(!e.target.closest('.band-saved'))closeBandMenu();if(!t||t.disabled||st.pending)return;
 if(t.hasAttribute('data-wrset')||t.hasAttribute('data-wfocus')){const v=t.dataset.wrset??t.dataset.wfocus;const r=v?FocusMath.range(...v.split('|')):null;document.querySelector('#bandActions')?.remove();setWeightRange(r,t.hasAttribute('data-wrset')?'root':'push');return}
 if(t.hasAttribute('data-wrapply')){try{setWeightRange(FocusMath.range($('#wrLo').value,$('#wrHi').value),'root')}catch(e){focusState.error=e.message;$('#wrError').textContent=e.message}return}
 if(t.dataset.crumb!==undefined){const path=[...focusState.stack,st.weightRange],i=+t.dataset.crumb;focusState.stack=path.slice(0,i);setWeightRange(path[i],'keep');return}
 if(t.dataset.fmode){if(t.dataset.fmode==='custom'){focusState.bandMode='custom';focusState.bps=st.result.bands.filter(b=>b.hi!=null&&b.hi!==st.weightRange?.max).map(b=>b.hi);focusState.text=focusState.bps.join(', ');render();return}focusState.bandMode=t.dataset.fmode;if(t.dataset.fmode==='preset'){const r=st.weightRange;focusState.bps=[.5,1,1.5,2,3,5,10,20,30,50].filter(x=>x>(r?.min||0)&&(r?.max==null||x<r.max));if(!focusState.bps.length){focusState.bandMode='smart';toast('范围内没有报价常用分段点，使用智能分段')}}changeFocusBands();return}
 if(t.dataset.fwidth){focusState.bandMode='equal';focusState.width=+t.dataset.fwidth;changeFocusBands();return}
 if(t.hasAttribute('data-savedbands')){const menu=$('#savedBandMenu');menu.hidden=!menu.hidden;t.setAttribute('aria-expanded',String(!menu.hidden));if(!menu.hidden)menu.querySelector('button')?.focus();return}
 if(t.dataset.savedband!==undefined){const scheme=st.meta.config.bandSchemes[+t.dataset.savedband];if(!scheme)return;const points=scheme.breakpoints.filter(x=>x>(st.weightRange?.min||0)&&(st.weightRange?.max==null||x<st.weightRange.max));const p=FocusMath.parse(points.join(','),st.weightRange);closeBandMenu();if(p.err){toast('此方案在当前重量范围内没有可用分段点');return}focusState.bandMode='custom';focusState.bps=p.bps;focusState.text=p.bps.join(', ');bm.name=scheme.name;changeFocusBands();return}
 if(t.hasAttribute('data-focussave')){try{const points=appliedCustomPoints();if(!points)throw Error('请先应用当前自定义分段点');const p=BandMath.parse(points.join(','));if(p.err)throw Error(p.err);if(!bm.name.trim())throw Error('请填写常用分段名称');const list=st.meta.config.bandSchemes||[];if(list.length>=5)throw Error('最多保存 5 套，请在设置中删除旧方案');t.disabled=true;await api('config',{...st.meta.config,bandSchemes:[...list,{name:bm.name.trim(),breakpoints:p.bps}],expectedVersion:st.meta.dataVersion});await reloadMeta();if(cfgDraft)cfgDraft.bandSchemes=clone(st.meta.config.bandSchemes);toast('常用分段已保存');render()}catch(e){toast(e.message);t.disabled=false}return}
 if(t.hasAttribute('data-focuspoints')){const p=FocusMath.parse($('#focusPoints').value,st.weightRange);if(p.err){focusState.bandError=p.err;$('#focusBandError').textContent=p.err;return}focusState.bps=p.bps;focusState.text=p.bps.join(', ');changeFocusBands();return}
 if(t.dataset.wsplit){const key=t.dataset.wsplit;focusState.expanded=focusState.expanded.includes(key)?focusState.expanded.filter(x=>x!==key):[...focusState.expanded,key];bm.changes={};focusUrl();schedule('细分当前重量段');return}
 if(t.dataset.costunit){st.costUnit=t.dataset.costunit;focusUrl();render();return}
 if(t.dataset.costview){st.costView=t.dataset.costview;render();return}
 if(t.hasAttribute('data-adjusttoggle')){focusState.adjust=!focusState.adjust;refreshBandPanel();return}
 if(t.hasAttribute('data-heavyexport')){exportHeavy();return}
 if(t.dataset.costflow){openCostBubble(t);return}
 if(t.hasAttribute('data-bclose')){closeCostBubble();bubbleAnchor?.focus();return}
 if(t.dataset.bmode){focusState.bubble.mode=t.dataset.bmode;drawCostBubble();return}
 if(t.hasAttribute('data-bwaybill')){const scope=focusState.bubble.scope;closeCostBubble();st.drawer={scope};openCell(null);return}

 if(t.dataset.chartband!==undefined){const bar=st.result.weightDistribution.bins[+t.dataset.chartband],mid=(bar.lo+bar.hi)/2,b=st.result.bands.find(b=>mid>b.lo&&(b.hi==null||mid<=b.hi))||bar;bandActions(b,t);return}
 if(t.hasAttribute('data-bandclose'))document.querySelector('#bandActions')?.remove();
 if(t.dataset.chartSplit){const [lo,hi]=t.dataset.chartSplit.split('|').map(Number),b=st.result.bands.find(b=>lo>=b.lo&&(b.hi==null||hi<=b.hi));if(b){focusState.expanded=[...new Set([...focusState.expanded,b.label])];focusUrl();document.querySelector('#bandActions')?.remove();schedule('细分图中重量段')}}
});
document.addEventListener('input',e=>{if(e.target.id==='focusPoints'){focusState.text=e.target.value;const save=document.querySelector('.band-save');if(save)save.hidden=!appliedCustomPoints()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){const menu=document.querySelector('#savedBandMenu');if(menu&&!menu.hidden){closeBandMenu();document.querySelector('[data-savedbands]')?.focus()}closeCostBubble();document.querySelector('#bandActions')?.remove()}if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-costflow]')){e.preventDefault();e.target.click()}if(e.key==='Tab'&&focusState.bubble){const els=[...$('#costBubble').querySelectorAll('button')],first=els[0],last=els.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}});
let rangeDrag=null,suppressChartClick=false;
document.addEventListener('pointerdown',e=>{const svg=e.target.closest('#rangeChart');if(!svg||mobileLayout()||e.button!==0)return;const rect=svg.getBoundingClientRect(),x=(e.clientX-rect.left)/rect.width*1180;if(x<46||x>1120)return;rangeDrag={svg,start:x,current:x};svg.setPointerCapture(e.pointerId)});
document.addEventListener('pointermove',e=>{if(!rangeDrag)return;const rc=rangeDrag.svg.getBoundingClientRect();rangeDrag.current=Math.min(1120,Math.max(46,(e.clientX-rc.left)/rc.width*1180));const box=$('#dragSelection');box.setAttribute('x',Math.min(rangeDrag.start,rangeDrag.current));box.setAttribute('width',Math.abs(rangeDrag.start-rangeDrag.current))});
document.addEventListener('pointerup',e=>{if(!rangeDrag)return;const d=rangeDrag;rangeDrag=null;if(Math.abs(d.current-d.start)<10)return;suppressChartClick=true;const wd=st.result.weightDistribution,scale=x=>Math.round((wd.min+(x-46)/(1120-46)*(wd.max-wd.min))*10)/10,lo=scale(Math.min(d.start,d.current)),hi=scale(Math.max(d.start,d.current));if(hi>lo)setWeightRange({min:lo,max:hi});setTimeout(()=>suppressChartClick=false,0)});
document.addEventListener('click',e=>{if(suppressChartClick&&e.target.closest('#rangeChart')){e.stopImmediatePropagation();e.preventDefault()}},true);

function focusOverlay(list){const W=1180,H=260,L=46,R=20,T=18,B=36,bins=list[0].rangeDistribution,iw=W-L-R,ih=H-T-B,bw=iw/Math.max(1,bins.length),series=list.map(s=>s.rangeDistribution.map(x=>st.unit==='share'?x.n/(s.t.n||1):x.n)),ax=nice(0,Math.max(.001,...series.flat()),4),Y=v=>T+ih-v/ax.hi*ih;let g='';for(const v of ax.ticks)g+=`<line x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line2)"/><text x="${L-6}" y="${Y(v)+4}" text-anchor="end">${st.unit==='share'?pct(v,1):int(v)}</text>`;bins.forEach((b,i)=>{if(i%Math.ceil(bins.length/12)===0)g+=`<text x="${L+i*bw}" y="${H-16}">${b.lo}</text>`});list.forEach((s,k)=>{g+=`<polyline points="${series[k].map((v,i)=>`${L+(i+.5)*bw},${Y(v)}`).join(' ')}" fill="none" stroke="${colorOf(s.name)}" stroke-width="2"/>`});return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="客户范围内重量分布对比">${g}<text x="${W-R}" y="${H-2}" text-anchor="end">结算重量 kg</text></svg>`}

;
// v34-mobile.js
'use strict';
const mobile={sheet:false,open:new Set(['区域分布']),report:false,last:false};
const mobileLayout=()=>!mobile.report&&matchMedia('(max-width:640px)').matches;
function mobileScopeSummary(){const name=st.sel==='all'?'全部客户':st.sel.join('、'),rest=[FocusMath.label(st.weightRange),`${st.start?.slice(5)||''}–${st.end?.slice(5)||''}`,{province:'省',city:'市',zone:'区域'}[st.level],st.excludeZones.length?'排除 '+st.excludeZones.join('、'):'',simCount()?`模拟 ${simCount()} 项`:''].filter(Boolean);return `<button class="scope-sum" data-sheet="open" aria-expanded="${mobile.sheet}"><span class="ss-main">${esc(name)}</span><span class="ss-rest">${rest.map(esc).join(' · ')}</span><span class="ss-act">筛选</span></button>`}
function mobileHeatRows(rows,row,r){const groups=[...visibleZones(r.settings.regionGroups),{name:'未分组',provinces:[]}],known=new Set(groups.flatMap(g=>g.provinces));return groups.map(g=>{const rs=rows.filter(x=>g.name==='未分组'?!known.has(short(x.flow)):g.provinces.includes(short(x.flow)));if(!rs.length)return '';const n=rs.reduce((s,x)=>s+x.total.n,0),fee=rs.reduce((s,x)=>s+x.total.fee,0);return `<tr class="mzone"><th colspan="${r.bands.length+2}"><b>${esc(g.name)}</b><span class="num">${pct(n/(r.overview.n||1))} · 单票 ${fmt(fee/n)}</span></th></tr>`+rs.map(x=>row(x)).join('')}).join('')}
const MCOL=['历史对比','退改附加成本','同类客户分群','相似客户','客户排行','客户对比','成本差异拆解','差在哪里','区域分布'];
function fitSheets(){const sheets=document.querySelector('#report .sheets');if(!sheets)return;sheets.style.zoom='';const width=1123+48;const scale=Math.min(1,(innerWidth-8)/width);sheets.style.zoom=String(scale)}
function mobileEnhance(){const on=mobileLayout();document.querySelectorAll('#app .heat-panel .c .a').forEach(n=>n.classList.toggle('long-value',n.textContent.trim().length>5));document.querySelectorAll('#app .panel').forEach(sec=>{const h=sec.querySelector('.panel-head h2');if(!h)return;const k=MCOL.find(k=>h.textContent.trim().startsWith(k));if(!k)return;sec.classList.add('mcol');sec.classList.toggle('closed',!mobile.open.has(k));if(on){h.dataset.mopen=k;h.setAttribute('role','button');h.tabIndex=0;h.setAttribute('aria-expanded',mobile.open.has(k))}else{delete h.dataset.mopen;h.removeAttribute('role');h.removeAttribute('tabindex');h.removeAttribute('aria-expanded')}});document.body.classList.toggle('sheet-open',on&&mobile.sheet);updateThemeColor()}
function mobileSettings(){if(!mobile.healthLoading&&!mobile.health&&!mobile.healthError){mobile.healthLoading=true;fetch('/api/health').then(r=>{if(!r.ok)throw Error('读取同步状态失败');return r.json()}).then(h=>mobile.health=h).catch(e=>mobile.healthError=e.message).finally(()=>{mobile.healthLoading=false;if(st.page==='data'&&mobileLayout())render()})}const sync=mobile.health?.lastSync;const m=st.meta,g=(m.importGroups||[]).find(g=>g.source==='automatic'||g.source==='auto'||g.origin==='automatic'),last=g||(m.importGroups||[])[0];return `<section class="panel"><div class="panel-head"><h2>数据与同步状态</h2></div><div class="row"><span>库内记录</span><b class="num">${int(m.counts.total)}</b></div><div class="row"><span>数据版本</span><b class="num">${m.dataVersion}</b></div><div class="row"><span>最近导入</span><span>${esc(last?.created?.replace('T',' ').slice(0,19)||'暂无')}</span></div><p class="hint">${last?`导入状态：${esc(({done:'已完成',open:'导入中',partial:'部分完成',undone:'已撤销'})[last.status]||last.status)} · 新增 ${int(last.stats?.new||0)} 票`:'暂无导入记录'}。</p><div class="row"><span>自动同步</span><span>${mobile.healthLoading?'正在读取…':mobile.healthError?esc(mobile.healthError):sync?esc(({ok:'成功',success:'成功',done:'完成',failed:'失败',error:'失败',unconfirmed:'结果未确认'})[sync.status]||sync.status):'暂无同步记录'}</span></div>${sync?`<p class="hint">最近同步：${esc(sync.finished||sync.started||'')}<br>${esc(typeof sync.summary==='string'?sync.summary:JSON.stringify(sync.summary||{}))}</p>`:''}</section><section class="panel"><div class="panel-head"><h2>成本模拟默认值</h2><span class="hint">只读 · 可在分析页临时模拟</span></div>${SIM_META.map(([k,l])=>`<div class="row"><span>${l}</span><span class="num">${m.config.simulation[k].on?'开启':'关闭'}${Object.entries(m.config.simulation[k]).filter(([f])=>f!=='on').map(([f,v])=>' · '+(f==='flow'?(v?'按流向重量段':'按票数'):v)).join('')}</span></div>`).join('')}</section>${appearancePanel()}<section class="panel"><h2>在电脑上操作</h2><p>导入账单、编辑流向分组、港澳台开关和常用分段管理，请在电脑上操作。</p></section>${aboutPanel()}`}
let themeManifest=null;
function updateThemeColor(){const meta=document.querySelector('meta[name="theme-color"]');if(!meta)return;const color=getComputedStyle(document.documentElement).getPropertyValue('--panel').trim()||'#172337';if(meta.content===color)return;meta.content=color;const manifest={name:'出港成本分析',short_name:'出港成本分析',id:location.origin+'/',start_url:location.origin+'/',scope:location.origin+'/',display:'standalone',background_color:color,theme_color:color,icons:[192,512].map(n=>({src:location.origin+`/app-icon-${n}.png`,sizes:`${n}x${n}`,type:'image/png',purpose:'any maskable'}))};const link=document.querySelector('link[rel="manifest"]');if(themeManifest)URL.revokeObjectURL(themeManifest);themeManifest=URL.createObjectURL(new Blob([JSON.stringify(manifest)],{type:'application/manifest+json'}));link.href=themeManifest}
document.addEventListener('click',e=>{const t=e.target.closest('[data-sheet],[data-mopen]');if(!t)return;if(t.dataset.sheet){mobile.sheet=t.dataset.sheet==='open';document.querySelector('#scope')?.classList.toggle('open',mobile.sheet);document.querySelector('.scope-sum')?.setAttribute('aria-expanded',mobile.sheet);document.body.classList.toggle('sheet-open',mobile.sheet);if(mobile.sheet)document.querySelector('button[data-sheet="close"]')?.focus();else document.querySelector('.scope-sum')?.focus();return}if(t.dataset.mopen){mobile.open.has(t.dataset.mopen)?mobile.open.delete(t.dataset.mopen):mobile.open.add(t.dataset.mopen);mobileEnhance()}});
document.addEventListener('click',e=>{if(e.target.closest('[data-page],[data-sim="open"],[data-export="open"]')){mobile.sheet=false;document.body.classList.remove('sheet-open');document.querySelector('#scope')?.classList.remove('open')}},true);
document.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-mopen]')){e.preventDefault();e.target.click()}if(e.key==='Escape'&&mobile.sheet){mobile.sheet=false;mobileEnhance();document.querySelector('#scope')?.classList.remove('open')}if(e.key==='Tab'&&mobile.sheet&&mobileLayout()){const els=[...document.querySelectorAll('#scope .scope button,#scope .scope input,#scope .scope select')].filter(x=>x.getClientRects().length&&!x.disabled);if(e.shiftKey&&document.activeElement===els[0]){e.preventDefault();els.at(-1)?.focus()}else if(!e.shiftKey&&document.activeElement===els.at(-1)){e.preventDefault();els[0]?.focus()}}});
window.addEventListener('resize',()=>{fitSheets();const on=mobileLayout();if(on!==mobile.last){mobile.last=on;if(st.meta){if(on&&st.expand){st.expand=false;schedule('手机使用基础重量段')}else render()}}});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',updateThemeColor);
window.addEventListener('beforeprint',()=>{const s=document.querySelector('#report .sheets');if(s)s.style.zoom=''});window.addEventListener('afterprint',fitSheets);
document.addEventListener('focusin',e=>{const input=e.target.closest('input[data-q]');if(!mobileLayout()||!input)return;const c=[...(qs.result?.rows||[]),...(qs.result?.remoteRows||[])].flatMap(r=>r.cells).find(c=>c.key===input.dataset.q);if(!c)return;input.dataset.tip=`成本 ${fmt(c.cost,3)} 元/票 · ${int(c.n)} 票${c.source!=='own'?' · 参考'+(c.source==='province'?'网点':'全网'):''}`;showTip(input)});

;
// v34-settings.js
'use strict';
let cfgDraft=null,settingsBusy=false,importBusy=false,importProgress='',pendingRows=null,pendingOffset=0;
const clone=x=>JSON.parse(JSON.stringify(x));
function draft(){if(!cfgDraft){cfgDraft=clone(st.meta.config);if(!cfgDraft.adjustments.length)cfgDraft.adjustments=[{id:'operation',name:'操作成本',amount:0,sign:1,enabled:false},{id:'management',name:'管理成本',amount:0,sign:1,enabled:false}]}return cfgDraft}
function formValue(selector,key,type='string'){return [...document.querySelectorAll(selector)].map(row=>Object.fromEntries(Object.entries(key).map(([k,sel])=>{const input=row.querySelector(sel);return [k,input.type==='checkbox'?input.checked:!!input.dataset.number?Number(input.value):input.value]})))}
function captureSettings(){if(!$('#configForm'))return true;if(!NumericInputs.validate($('#configForm')))return false;const c=draft();c.conflictRule=$('#conflictRule').value;c.costUnitLine=Number($('#costUnitLine').value);c.analysis={...st.analysis,baseWidth:Number($('#baseWidth').dataset.value),mainShare:Number($('#mainShare').value)/100,secondaryShare:Number($('#secondaryShare').value)/100,tailShare:Number($('#tailShare').value)/100,minGroupN:Number($('#minGroupN').value),steps:$('#autoSteps').checked?null:formValue('.stepedit',{step:'[name=step]',jump:'[name=jump]'})};
 c.excludeRules=[...document.querySelectorAll('[data-rule]:checked')].flatMap(x=>x.dataset.rule==='invalid'?['no_fee','no_dest']:[x.dataset.rule]);return true;
}
function settingsPage(){const c=draft(),p={...st.analysis,...c.analysis},ex=st.meta.lastImport,groups=st.meta.importGroups||[],rules=[['invalid','没有金额 / 缺目的地'],['no_weight','全程无重（按默认重计费）'],['self_sign','自发自签'],['return','退件 / 拦截 / 退改（增值费用）']];
 const num=(id,v,label,step='.01')=>`<label>${label} <input id="${id}" type="text" inputmode="decimal" data-number="settings.${id}" value="${v}" step="${step}"></label>`;
 return `<section class="set-grid" id="configForm"><div class="panel"><div class="panel-head"><h2>导入账单</h2></div>
 <input id="billFiles" type="file" accept=".xlsx" multiple hidden><button class="drop" id="chooseBills" ${importBusy?'disabled':''}><b>把出港账单 Excel 拖到这里，或点击选择</b><br>可一次放多个文件：同一运单不会重复计算</button><p id="importProgress" class="hint" role="status">${esc(importProgress)}</p>
 <div class="row"><label for="conflictRule">同运单新版本</label><select id="conflictRule">${opt('replace',c.conflictRule==='replace','以最新导入为准')}${opt('review',c.conflictRule==='review','逐条核对')}</select></div><p class="hint">冲突规则保存后对后续导入生效。同一文件内多个不同版本进入核对，避免按行顺序选价。</p>
 <div class="import-list">${groups.map(g=>`<div class="import-item"><div class="row"><b>${esc(g.created.replace('T',' ').slice(0,19))} · ${g.files.length} 个文件</b><span class="hint">${({open:'导入中',done:'已完成',partial:'部分完成',undone:'已撤销'})[g.status]}</span></div>${g.files.map(f=>`<div class="fileline"><span title="${esc(f.name)}">${esc(f.name)}</span><span class="num">${int(f.rows)} 行</span></div>`).join('')}<p class="hint">新增/生效 ${int(g.stats.new)} · 重复 ${int(g.stats.duplicate)} · 替换 ${int(g.stats.replaced)} · 待核 ${int(g.stats.conflict)}${g.legacy?' · 旧版文件单独记录':''}${g.undoDisabledReason?' · '+esc(g.undoDisabledReason):''}</p>${g.status!=='undone'&&g.status!=='open'?btn('撤销这次导入',`data-undo="${g.id}" ${importBusy||g.undoDisabledReason?'disabled':''} title="${esc(g.undoDisabledReason||'')}"`):g.status==='open'&&!importBusy?btn('结束未完成导入',`data-finishimport="${g.id}"`):''}</div>`).join('')||'<p class="hint">还没有导入记录。</p>'}</div>
 <div class="row"><span>已导入 ${st.meta.customers.length} 个客户</span>${btn('冲突记录','id="showPending"')}</div>${pendingRows?pendingPanel():''}</div>
 ${zlPanel()}
 <div class="panel"><div class="panel-head"><h2>重量段</h2></div><div class="row">${num('costUnitLine',c.costUnitLine??3,'自动按公斤分界 kg','0.1')}<span class="hint">列的重量下限达到此值，自动按公斤；以下按票</span></div><div class="row"><label for="baseWidth">基础区间宽度</label><div class="seg" id="baseWidth" data-value="${p.baseWidth}">${[.25,.5,1].map(v=>`<button data-settingwidth="${v}" aria-pressed="${p.baseWidth===v}">${v}kg</button>`).join('')}</div></div><div class="row">${num('mainShare',p.mainShare*100,'主要门槛 %')}${num('secondaryShare',p.secondaryShare*100,'次要门槛 %')}</div><div class="row">${num('tailShare',p.tailShare*100,'两端合并门槛 %')}${num('minGroupN',p.minGroupN,'分群最低票数','1')}</div><div class="row"><label><input type="checkbox" id="autoSteps" ${p.steps===null?'checked':''}> 自动识别计费档位</label>${btn('+ 添加档位','id="addStep"')}</div>
 <div id="stepRows">${(p.steps===null?st.meta.steps:p.steps).map((s,i)=>`<div class="row stepedit"><label>重量 kg <input name="step" type="text" inputmode="decimal" data-number="settings.step.${i}" step="0.1" min="0.1" max="4.9" value="${s.step}" ${p.steps===null?'disabled':''}></label><label>加价 元 <input name="jump" type="text" inputmode="decimal" data-number="settings.jump.${i}" step="0.01" min="0" value="${s.jump}" ${p.steps===null?'disabled':''}></label>${btn('删除',`data-delstep="${i}" ${p.steps===null?'disabled':''}`)}</div>`).join('')}</div><p class="hint">自动识别或手工设置；保存后，分析页会按新参数重新计算。</p></div>
 <div class="panel"><div class="panel-head"><h2>不计入客户成本的件</h2><span class="hint">本次导入中的票数；规则票数可能重叠</span></div>${rules.map(([code,label])=>`<div class="row"><label for="rule-${code}">${label}<br><span class="hint">${int(ex?.rules?.[code]||0)} 票</span></label><input type="checkbox" role="switch" id="rule-${code}" data-rule="${code}" ${(code==='invalid'?c.excludeRules.includes('no_fee')&&c.excludeRules.includes('no_dest'):c.excludeRules.includes(code))?'checked':''}></div>`).join('')}<p class="hint">关闭剔除后，对应记录将参与成本分析和报价。</p></div>
 <div class="panel"><div class="panel-head"><h2>成本模拟默认值</h2><span class="hint">在成本分析页的“成本模拟”面板调整；保存为默认后下次打开沿用。</span></div>${SIM_META.map(([k,label])=>`<div class="row"><span>${label}</span><span class="num ${c.simulation[k].on?'':'hint'}">${c.simulation[k].on?'开启':'关闭'}${Object.entries(c.simulation[k]).filter(([f])=>f!=='on').map(([f,v])=>' · '+(f==='flow'?(v?'按流向重量段':'按票数'):({v:k==='service'?'每单退改':k==='facesheet'||k==='monthly'?'无明细时每票':'每票',base:'基数',rate:'罚款/公斤',share:'奖励比例',target:'指标'}[f]||f)+' '+v)).join('')}</span></div>`).join('')}</div></section>
 <section class="panel settings-actions"><span class="hint">更改会应用于成本分析与新报价；已保存报价保留原值。</span>${btn('放弃未保存修改','id="resetSettings"')}<button class="btn primary" id="saveSettings" ${settingsBusy?'disabled':''}>${settingsBusy?'正在保存…':'保存设置并重算'}</button></section>${aboutPanel()}`;
}
// 直链结算同步（scripts/zl_sync.py，随每日盈亏同步运行）：各揽收月份的结算进度
const ZLS={data:null,loading:false,error:null};
function zlPanel(){if(!ZLS.data&&!ZLS.loading&&!ZLS.error){ZLS.loading=true;api('profit/status').then(s=>ZLS.data=s.zl||{}).catch(e=>ZLS.error=e.message).finally(()=>{ZLS.loading=false;if(st.page==='data')render()})}
 const z=ZLS.data,CAT={'取件费直链':'取件费直链','非直链':'得物','成本直链':'成本直链（散件）'};
 const rows=(z?.months||[]).slice(0,12).map(([m,cat,n,s1,s2,s3,amt,sub])=>`<tr><td>${esc(m)}</td><td>${esc(CAT[cat]||cat)}</td><td class="num">${int(n)}</td><td class="num">${int(s1)}</td><td class="num">${int(s2)}</td><td class="num">${int(s3)}</td><td class="num">${int(amt)}</td><td class="num">${sub?int(sub):''}</td></tr>`).join('');
 return `<div class="panel"><div class="panel-head"><h2>直链结算同步</h2><span class="hint">ZTO-CLI 只读查询门户「对总结算明细」「成本直链账单」</span></div>
 ${ZLS.loading?'<p class="hint">正在读取…</p>':ZLS.error?`<p class="hint">${esc(ZLS.error)}</p>`:!z||!z.status?'<p class="hint">尚未同步。直链件收入暂按平均估算。</p>':`<div class="row"><span>最近同步</span><span>${z.status==='failed'?'<span class="badge warn">失败</span> ':''}${esc(String(z.finished||z.failed||'').slice(0,16).replace('T',' '))}</span></div>
 <p class="hint">${esc(z.status==='failed'?z.error||'':z.summary||'')}</p>
 ${rows?`<div class="tw"><table class="list"><thead><tr><th>揽收月份</th><th>类别</th><th>票数</th><th>已结算</th><th>未结算</th><th>未计费</th><th>网点金额</th><th>下级网点揽</th></tr></thead><tbody>${rows}</tbody></table></div>`:''}`}
 <p class="hint">每天 06:00 随盈亏同步运行：新件按揽收时间拉最近 3 天，结算状态按账单结算时间增量更新，每周把 120 天内「未计费」的重查一遍；同步后自动重算受影响日期的利润。已结算用实际金额，未结算用预估金额，未计费按同项目近 90 天平均估算。下级网点揽的件，网点金额转给下级网点。</p></div>`}
function pendingPanel(){return `<section class="pending-list"><h3>冲突记录 · ${int(pendingRows.total)} 条</h3><div class="tw"><table class="list"><thead><tr><th>选择</th><th>运单</th><th>新金额 / 旧金额</th></tr></thead><tbody>${pendingRows.rows.map(x=>`<tr><td><input type="checkbox" data-pending="${x.id}" aria-label="选择待核 ${esc(x.waybill)}"></td><td>${esc(x.waybill)}<br><span class="hint">${esc(x.customer)} · ${esc(x.sendDay)}</span></td><td class="num">${fmt(x.system)} / ${x.existing.map(y=>fmt(y.system)).join('、')||'无'}<br><span class="hint">${esc(x.issue)}</span></td></tr>`).join('')}</tbody></table></div><div class="row">${btn('替换旧版本','data-resolve="replace"')}${btn('排除新版本','data-resolve="ignore"')}</div><div class="row">${btn('上一页',`data-pendingpage="${pendingOffset-20}" ${pendingOffset===0?'disabled':''}`)}<span>${Math.floor(pendingOffset/20)+1} / ${Math.max(1,Math.ceil(pendingRows.total/20))}</span>${btn('下一页',`data-pendingpage="${pendingOffset+20}" ${pendingOffset+20>=pendingRows.total?'disabled':''}`)}</div></section>`}
async function reloadMeta(){responseCache.clear();st.meta=await api('meta');st.excludeZones=st.excludeZones.filter(n=>visibleZones().some(g=>g.name===n));st.analysis={...st.meta.analysisConfig};S.steps=st.meta.steps.map(x=>[x.step,x.jump]);st.dirtyWidth=true;qs.result=null;qs.saved=null;qs.error=null;qs.overrides={};}
async function loadPending(offset=0){captureSettings();try{pendingRows=await api('pending',{offset,limit:20});pendingOffset=offset;render()}catch(e){toast(e.message)}}
async function importFiles(files){if(importBusy||!files.length)return;captureSettings();if(files.some(f=>!f.name.toLowerCase().endsWith('.xlsx'))){toast('请选择 .xlsx 出港账单');return}importBusy=true;let gid,failed=0;const status=m=>{importProgress=m;if(st.page==='data'&&$('#importProgress'))$('#importProgress').textContent=m};render();
 try{gid=(await api('batches/start',{})).id;for(let i=0;i<files.length;i++){const f=files[i];status(`正在上传 ${i+1}/${files.length}：${f.name}`);try{
   const upload=await new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('POST','/api/v2/import');xhr.setRequestHeader('X-App-Token',st.token);xhr.setRequestHeader('X-Filename',encodeURIComponent(f.name));xhr.setRequestHeader('X-Import-Group',gid);xhr.upload.onprogress=e=>{if(e.lengthComputable)status(`上传 ${i+1}/${files.length} · ${Math.round(e.loaded/e.total*100)}% · ${f.name}`)};xhr.onload=()=>{try{const d=JSON.parse(xhr.responseText);xhr.status===200&&!d.error?resolve(d):reject(Error(d.error||'上传失败'))}catch(e){reject(e)}};xhr.onerror=()=>reject(Error('上传连接中断，请在导入记录核对结果'));xhr.send(f)});
   let job;do{await new Promise(r=>setTimeout(r,500));job=await api('jobs?id='+upload.jobs[0]);status(`${i+1}/${files.length} · ${job.phase} · ${int(job.rows)} 行 · ${f.name}`)}while(['queued','running'].includes(job.state));if(job.state==='error')throw Error(job.message);
 }catch(e){failed++;toast(f.name+'：'+e.message)}}
 const d=await api('batches/finish',{id:gid,partial:failed>0});await reloadMeta();cfgDraft=null;status(`导入结束：新增/生效 ${int(d.group.stats.new)}，重复 ${int(d.group.stats.duplicate)}，替换 ${int(d.group.stats.replaced)}，待核 ${int(d.group.stats.conflict)}${failed?'；'+failed+' 个文件失败':''}`);toast(importProgress);
 const span=V3.importRange(d.group,st.dateBasis);
 if(span.start&&d.group.customers.length){st.page='analysis';st.sel=d.group.customers.length<=8?d.group.customers:'all';st.preset='import';st.start=span.start;st.end=span.end;st.level='province';st.expand=false;st.showAll=false;st.compareBand=null;st.decA=st.decB=null;st.dirtyWidth=false;schedule('导入完成')}else render();
 }catch(e){status(e.message);toast(e.message)}finally{importBusy=false;if(st.page==='data')render()}
}
document.addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||t.disabled)return;
 if(t.dataset.settingwidth){if(!captureSettings())return;draft().analysis.baseWidth=+t.dataset.settingwidth;render();return}
 if(t.id==='chooseBills'){$('#billFiles').click();return}
 if(t.id==='saveSettings'){if(!captureSettings())return;settingsBusy=true;render();try{await api('config',{...draft(),expectedVersion:st.meta.dataVersion});await reloadMeta();cfgDraft=null;toast('设置已保存，返回分析时重新计算')}catch(e){toast(e.message)}finally{settingsBusy=false;NumericInputs.clear('settings.');render()}return}
 if(t.id==='resetSettings'){NumericInputs.clear('settings.');cfgDraft=null;render();return}
 if(['addStep','addPolicy','addCost','addRebate'].includes(t.id)||t.dataset.delstep!==undefined||t.dataset.delpolicy!==undefined||t.dataset.delcost!==undefined){if(!captureSettings())return;NumericInputs.clear('settings.');const c=draft();if(t.id==='addStep'){c.analysis.steps=c.analysis.steps||clone(st.meta.steps);c.analysis.steps.push({step:3,jump:0})}if(t.dataset.delstep!==undefined)c.analysis.steps.splice(+t.dataset.delstep,1);if(t.id==='addPolicy')c.subsidyPolicies.push({type:'',perTicket:0,start:null,end:null});if(t.dataset.delpolicy!==undefined)c.subsidyPolicies.splice(+t.dataset.delpolicy,1);if(t.id==='addCost'||t.id==='addRebate')c.adjustments.push({id:crypto.randomUUID(),name:t.id==='addRebate'?'返利':'操作成本',amount:0,sign:t.id==='addRebate'?-1:1,enabled:true});if(t.dataset.delcost!==undefined)c.adjustments.splice(+t.dataset.delcost,1);render();return}
 if(t.id==='showPending'){loadPending();return}
 if(t.dataset.pendingpage!==undefined){loadPending(+t.dataset.pendingpage);return}
 if(t.dataset.resolve){const ids=[...document.querySelectorAll('[data-pending]:checked')].map(x=>+x.dataset.pending);if(!ids.length){toast('先勾选待核记录');return}try{await api('pending/resolve',{ids,action:t.dataset.resolve,expectedVersion:st.meta.dataVersion});await reloadMeta();await loadPending(pendingOffset)}catch(e){toast(e.message)}return}
 if(t.dataset.finishimport){try{await api('batches/finish',{id:t.dataset.finishimport,partial:true});await reloadMeta();render()}catch(e){toast(e.message)}return}
 if(t.dataset.undo){captureSettings();if(t.dataset.confirmUndo!=='true'){t.dataset.confirmUndo='true';t.textContent='确认撤销并恢复旧记录';const note=document.createElement('p');note.className='hint';note.textContent='原始文件和已保存报价会保留。再次点击确认撤销。';t.after(note);return}try{await api('batches/undo',{id:t.dataset.undo,expectedVersion:st.meta.dataVersion});await reloadMeta();pendingRows=null;toast('已撤销，原始文件和操作记录已保留');render()}catch(e){toast(e.message)}return}
});
document.addEventListener('change',e=>{if(e.target.id==='billFiles')importFiles([...e.target.files]);if(e.target.id==='autoSteps'){const checked=e.target.checked;captureSettings();draft().analysis.steps=checked?null:clone(st.meta.steps);render()}});
document.addEventListener('dragover',e=>{if(e.target.closest('#chooseBills'))e.preventDefault()});document.addEventListener('drop',e=>{if(e.target.closest('#chooseBills')){e.preventDefault();importFiles([...e.dataTransfer.files])}});

function aboutPanel(){return `<section class="panel" id="aboutPanel"><div class="panel-head"><h2>关于</h2><span class="hint">出港成本分析 · 开源项目</span></div><div class="about">${[['当前版本','v'+st.meta.version],['发布日期',st.meta.released],['数据版本',st.meta.dataVersion],['库内记录',int(st.meta.counts.total)],['库文件大小',fmt((st.meta.storage?.databaseBytes||0)/1048576,1)+' MB'],['可清理旧版本',int(st.meta.storage?.reclaimableRows||0)+' 行'],['最近清理',st.meta.storage?.lastCleanup?.at?.replace('T',' ')||'尚未清理'],['历史版本','v3.4.1 回算复核与旧版本整理 · v3.4.0 加速与横版报告 · v3.3.0 区域与报告 · v3.2.0 历史对比']].map(([k,v])=>`<div class="hint">${k}<b>${esc(v)}</b></div>`).join('')}</div></section>`}

document.addEventListener('numericcommit',e=>{if(e.target.dataset.number?.startsWith('settings.'))captureSettings()});

;
// v34-combo.js
'use strict';
let comboIndex=-1,comboMatches=[];
function comboClose(){const list=$('#custList'),input=$('#custSearch');if(list)list.hidden=true;if(input){input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant')}}
function comboRender(reset=true){const input=$('#custSearch'),list=$('#custList');if(!input||!list)return;const q=input.value.trim().toLocaleLowerCase(),selected=st.sel==='all'?[]:st.sel;
 const scoped=new Map((st.result?.customerIndex||[]).map(x=>[x.name,x]));
 const all=st.meta.customers.map(x=>scoped.get(x.name)||{...x,normalN:0,cluster:null}).filter(x=>!selected.includes(x.name)&&x.name.toLocaleLowerCase().includes(q)).sort((a,b)=>b.normalN-a.normalN||a.name.localeCompare(b.name));comboMatches=all.slice(0,12);if(reset)comboIndex=-1;
 const mark=n=>{const i=n.toLocaleLowerCase().indexOf(q);return q&&i>=0?esc(n.slice(0,i))+'<mark>'+esc(n.slice(i,i+q.length))+'</mark>'+esc(n.slice(i+q.length)):esc(n)};
 list.innerHTML=comboMatches.map((x,i)=>`<div class="opt ${i===comboIndex?'active':''}" id="customer-option-${i}" role="option" aria-selected="${i===comboIndex}" data-pick="${esc(x.name)}"><span class="nm" title="${esc(x.name)}">${mark(x.name)}</span><span class="meta num">${int(x.normalN)}票</span><span class="tag">${esc(x.normalN<(st.analysis?.minGroupN||300)?'小客户':x.cluster||'未分群')}</span></div>`).join('')+(all.length>12?`<div class="more-hint">还有 ${all.length-12} 个，继续输入缩小范围</div>`:!all.length?'<div class="more-hint">没有匹配的客户</div>':'');list.hidden=false;input.setAttribute('aria-expanded','true');if(comboIndex>=0){input.setAttribute('aria-activedescendant','customer-option-'+comboIndex);list.children[comboIndex]?.scrollIntoView({block:'nearest'})}else input.removeAttribute('aria-activedescendant')}
function pickCustomer(name){try{const next=V3.selected(st.sel,name);$('#custSearch').value='';comboClose();choose(next);$('#custSearch')?.focus({preventScroll:true});comboClose()}catch(e){toast(e.message)}}
document.addEventListener('input',e=>{if(e.target.id==='custSearch')comboRender()});
document.addEventListener('focusin',e=>{if(e.target.id==='custSearch')comboRender()});
document.addEventListener('mousedown',e=>{if(e.target.closest('[data-pick]'))e.preventDefault()});
document.addEventListener('click',e=>{const row=e.target.closest('[data-pick]');if(row){pickCustomer(row.dataset.pick);return}if(!e.target.closest('.combo'))comboClose()});
document.addEventListener('keydown',e=>{if(e.target.id!=='custSearch')return;if(e.key==='Escape'){comboClose();return}if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();if($('#custList').hidden)comboRender();comboIndex=Math.max(0,Math.min(comboMatches.length-1,comboIndex+(e.key==='ArrowDown'?1:-1)));comboRender(false)}if(e.key==='Enter'){e.preventDefault();const c=comboMatches[comboIndex]||comboMatches.find(c=>c.name===e.target.value.trim());if(c)pickCustomer(c.name)}});

;
// v34-profit.js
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

;
// v34-profile.js
'use strict';
// 客户画像（利润页内）：一个结算对象的重量、流向、成本拆解、风险和报价颗粒度。数字由服务端 profit/profile 算好，这里只组织文字和图。
const PFP={name:null,data:null,loading:false,error:null,seq:0};
const PFP_CLIFFS=[1.0,1.5,2.0,3.0];
const pfpShort=p=>String(p||'').replace(/(维吾尔|壮族|回族)?自治区$|省$|市$/,'');
const pfpLab=w=>w>5?'5kg 以上':`${fmt(w-0.1,1)}~${fmt(w,1)}kg`;

async function pfpLoad(name){if(name!==undefined){PFP.name=name;PFP.data=null}
  if(!PFP.name)return;const g=++PFP.seq;PFP.loading=true;PFP.error=null;pfRefresh();
  try{const d=await api('profit/profile',{from:PF.from,to:PF.to,biz:PF.biz,zc:PF.zc,l1:PFP.name});if(g!==PFP.seq)return;PFP.data=d}
  catch(e){if(g===PFP.seq)PFP.error=e.message}
  if(g===PFP.seq){PFP.loading=false;pfRefresh();window.scrollTo?.(0,0)}}
function pfpClose(){PFP.name=null;PFP.data=null;PFP.error=null;PFP.seq++;pfRefresh()}

// 标签：一句话结论
function pfpTags(p){const s=p.signals;return s.tags.map(t=>{
  const T={profit:`近 ${p.days} 天每票赚 <b>${f3(t.value)}</b> 元`,loss:`近 ${p.days} 天每票亏 <b>${f3(-t.value)}</b> 元`,neg3:'最近 3 天连续亏损',
    drop:`件量下滑：近 7 天日均 ${int(t.recent)}，是前 23 天（${int(t.before)}）的 <b>${pct(t.value)}</b>`,rise:`件量上升：近 7 天日均是前 23 天的 ${pct(t.value)}`,
    weight:`近 7 天均重${t.value>0?'上升':'下降'} ${fmt(Math.abs(t.value),2)}kg`,cliff:`贴近 1.5kg 断崖：1.3~1.5kg 占 ${pct(t.value)}`,
    policy:`政策比同格子平均${t.value<0?'多返':'少返'} ${f3(Math.abs(t.value))} 元/票`}[t.key];
  return T?`<span class="pfp-tag ${t.kind}">${T}</span>`:''}).join('')}

// 成本拆解的文字解释
function pfpWhy(p){const e=p.eff,s=p.signals,out=[];
  if(Math.abs(e.weight)>=0.05)out.push(`重量结构让每票成本${e.weight>0?'高':'低'} ${f3(Math.abs(e.weight))} 元（均重 ${fmt(p.w,2)}kg，${pfpRef(p)} ${fmt(p.site.w,2)}kg${s.s115>=0.3?`；1~1.5kg 占 ${pct(s.s115)}，这段面单政策返得多`:''}${s.s15>=0.1?`；1.5kg 以上占 ${pct(s.s15)}`:''}）。`);
  if(Math.abs(e.flow)>=0.05)out.push(`流向结构让每票成本${e.flow>0?'高':'低'} ${f3(Math.abs(e.flow))} 元（同样的重量，发往的省份${e.flow>0?'更贵':'更便宜'}）。`);
  if(Math.abs(e.policy)>=0.05)out.push(`专属政策：同样的省份和重量，这个客户的政策${e.policy<0?'多返':'少返'} ${f3(Math.abs(e.policy))} 元/票。测算和报价要用本客户自己的政策，不能用${pfpRef(p)}平均。`);
  if(Math.abs(e.other)>=0.05)out.push(`其他 ${signed(e.other)}：同一格子里中转费、派费和${pfpRef(p)}平均不同（多见于 5kg 以上的大件或特殊件）。`);
  if(!out.length)out.push(`各项和${pfpRef(p)}平均都很接近（差都在 0.05 元以内），可以直接参考${pfpRef(p)}成本报价。`);
  return out}

// 重量分布的文字
function pfpHistSay(p){const s=p.signals,out=[];
  if(s.lossWeights.length)out.push('亏得最多的重量格：'+s.lossWeights.map(h=>`${pfpLab(h.w)}（${int(h.n)} 票，每票 ${signed(h.inc1-h.cost1)}）`).join('、')+'。');
  if(s.near15>=0.05)out.push(`1.3~1.5kg 占 ${pct(s.near15)}：越过 1.5kg 后面单政策少返，每票成本会跳涨（网点 11 月约 +0.5 元）。`);
  if(s.near10>=0.15)out.push(`0.8~1.0kg 占 ${pct(s.near10)}：刚过 1.0kg 时政策多返，成本反而下降，报价不要在 1.0kg 处简单加价。`);
  return out}

// 风险与报价建议
function pfpRisk(p){const r=p.risk,s=p.signals,e=p.eff,out=[];
  out.push(`均重整体每涨 0.1kg，每票成本约 <b>${signed(r.w01)}</b> 元，按现在的件量每月约 ${signed(r.w01*p.daily1*30,0)} 元。`);
  if(r.heavy5!=null)out.push(`1.5kg 以上占比每涨 5 个百分点，每票成本约 <b>${signed(r.heavy5)}</b> 元。`);
  const G={fine:['关键段按 0.1kg','1~2kg 之间每 0.1kg 成本差可到 0.5 元，按 0.5kg 段报价会有明显盈亏误差'],
    flat:['通票（一个单价）即可',`${pct(s.topBand)} 的票集中在一个 0.5kg 段，重量结构稳定`],half:['按 0.5kg 段报价','重量分散在几个段，但没有贴近断崖']}[s.granularity];
  out.push(`报价颗粒度建议：<b>${G[0]}</b>。${G[1]}。`);
  if(s.lossProvs.length)out.push(`流向建议：${s.lossProvs.slice(0,4).map(x=>esc(pfpShort(x.prov))).join('、')}${s.lossProvs.length>4?' 等':''} 亏损省份合计占 ${pct(s.lossProvShare)}，可单独加价或不包。`);
  if(Math.abs(e.policy)>=0.05)out.push(`政策：本客户专属政策偏差 ${signed(e.policy)} 元/票，测算和报价用本客户自己的政策。`);
  if(s.trend!=null&&s.trend<0.7)out.push(`<span class="up">件量明显下滑，建议先联系客户了解原因：每天少了约 ${int(s.before-s.recent)} 票。</span>`);
  return out}

// 柱状图：每 0.1kg 一格；diverge 时以 0 为中线。用 <title> 做悬停说明。
function pfpBars(cells,val,o){const W=1000,H=o.diverge?140:150,pl=48,pr=8,pt=10,pb=22,iw=W-pl-pr,ih=H-pt-pb;
  const vs=cells.map(val),fin=vs.filter(v=>v!=null);
  const mx=Math.max(...fin.map(v=>Math.max(v,0)),o.diverge?0.05:0.01),mn=o.diverge?Math.min(...fin,-0.05):0;
  const Y=v=>pt+ih*(mx-v)/(mx-mn),bw=iw/cells.length,gap=Math.min(2,bw*0.2);
  let s=`<div class="pfp-chart"><svg class="pfp-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label)}">`;
  for(const t of o.diverge?[mn,0,mx]:[0,mx/2,mx])s+=`<line x1="${pl}" x2="${W-pr}" y1="${Y(t)}" y2="${Y(t)}" class="${t===0&&o.diverge?'pfp-zero':'pfp-grid'}"/><text x="${pl-6}" y="${Y(t)+4}" text-anchor="end">${o.fmt(t)}</text>`;
  for(const c of PFP_CLIFFS){const i=cells.findIndex(w=>Math.abs(w-c)<1e-9);if(i>=0){const x=pl+(i+1)*bw;s+=`<line x1="${x}" x2="${x}" y1="${pt}" y2="${pt+ih}" class="pfp-cliff"/><text x="${x+3}" y="${pt+9}" class="pfp-cliftx">${c}kg</text>`}}
  cells.forEach((w,i)=>{const v=vs[i],x=pl+i*bw;
    if(v!=null){const y0=Y(0),y1=Y(v),h=Math.max(Math.abs(y1-y0),0.5);s+=`<rect x="${x+gap/2}" y="${Math.min(y0,y1)}" width="${bw-gap}" height="${h}" rx="${Math.min(3,(bw-gap)/2,h)}" class="${o.cls(v)}"/>`}
    s+=`<rect x="${x}" y="${pt}" width="${bw}" height="${ih}" fill="transparent"><title>${o.tip(w)}</title></rect>`;
    if(Math.abs(w*2-Math.round(w*2))<1e-9)s+=`<text x="${x+bw}" y="${H-6}" text-anchor="middle">${w>5?'5+':w}</text>`});
  return s+'</svg></div>'}

function pfpLine(days,ref){const W=1000,H=170,pl=56,pr=10,pt=12,pb=22,iw=W-pl-pr,ih=H-pt-pb,ys=days.map(d=>d.n);
  const mx=Math.max(...ys,ref,1)*1.1,X=i=>pl+iw*i/Math.max(days.length-1,1),Y=v=>pt+ih*(1-v/mx),bw=iw/Math.max(days.length,1);
  let s=`<div class="pfp-chart"><svg class="pfp-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="每天票数">`;
  for(const t of [0,mx/2,mx])s+=`<line x1="${pl}" x2="${W-pr}" y1="${Y(t)}" y2="${Y(t)}" class="pfp-grid"/><text x="${pl-6}" y="${Y(t)+4}" text-anchor="end">${int(t)}</text>`;
  if(ref)s+=`<line x1="${pl}" x2="${W-pr}" y1="${Y(ref)}" y2="${Y(ref)}" class="pfp-ref"/><text x="${W-pr}" y="${Y(ref)-5}" text-anchor="end">前 23 天日均 ${int(ref)}</text>`;
  s+=`<polyline class="pfp-ln" points="${ys.map((v,i)=>X(i)+','+Y(v)).join(' ')}"/>`;
  days.forEach((d,i)=>{if(i%7===0||i===days.length-1)s+=`<text x="${X(i)}" y="${H-6}" text-anchor="middle">${d.day.slice(5)}</text>`;
    s+=`<rect x="${X(i)-bw/2}" y="${pt}" width="${bw}" height="${ih}" fill="transparent"><title>${d.day}：${int(d.n)} 票${d.n?`；均重 ${fmt(d.wt/d.n,2)}kg；单票利润 ${signed((d.inc-d.cost)/d.n)}`:''}</title></rect>`});
  if(days.length){const i=days.length-1;s+=`<circle cx="${X(i)}" cy="${Y(ys[i])}" r="4" class="pfp-dot"/>`}
  return s+'</svg></div>'}

// 对比基准：和这个客户同件类型的件。只有本网点的件时叫「网点」，否则叫「同类件」。
function pfpRef(p){const b=(p.base&&p.base.biz)||[];return !b.length||(b.length===1&&b[0]==='本网点的件')?'网点':'同类件'}
function pfpBaseNote(p){return pfpRef(p)==='网点'?'':`对比基准：同为「${p.base.biz.map(esc).join('、')}」的 ${int(p.site.n)} 票（含这个客户）。`}
function pfpWaterfall(p){const steps=[[pfpRef(p)+'平均',p.site.cost1,1],['重量结构',p.eff.weight],['流向结构',p.eff.flow],['专属政策',p.eff.policy],['其他（同格子费用差）',p.eff.other],['这个客户',p.cost1,1]];
  let run=0;const pts=steps.map(([k,v,base])=>{if(base){run=v;return [k,0,v,v,1]}const a=run;run+=v;return [k,a,run,v,0]});
  const vals=pts.flatMap(x=>x[4]?[x[2]]:[x[1],x[2]]),lo=Math.min(...vals)-0.15,hi=Math.max(...vals)+0.05,X=v=>(Math.max(v,lo)-lo)/(hi-lo)*100;
  return `<div class="pfp-wf">${pts.map(([k,a,b,v,base])=>{const l=X(Math.min(a,b)),w=Math.max(X(Math.max(a,b))-l,0.6);
    return `<span>${k}</span><div class="pfp-tr" title="${k}：${base?f3(v):signed(v)} 元/票"><i class="${base?'base':v>0?'neg':'pos'}" style="left:${l}%;width:${w}%"></i></div><span class="num ${base?'':pfCls(-v)}">${base?f3(v):signed(v)}</span>`}).join('')}</div>`}

function pfpHtml(){const head=`<section class="panel pfp-head"><div class="panel-head"><h2>客户画像 · ${esc(PFP.name)}</h2>${btn('‹ 返回客户列表','data-pfpback')}${btn('报价 ›',`data-pfquote="${esc(PFP.name)}"`)}${btn('客户报告 ›',`data-crgo="${esc(PFP.name)}"`)}
   <span class="hint">${PFP.data?`${esc(PFP.data.from)} 至 ${esc(PFP.data.to)} · ${PFP.data.days} 天 · ${pfBizLabel()} · 包月费${({ticket:'按票数',flow:'按流向重量段',none:'不分摊'})[PF.zc]}`:''}${PFP.loading?' · 正在更新…':''}</span></div></section>`;
  if(PFP.error)return head+`<section class="panel" role="alert"><p>${esc(PFP.error)}</p></section>`;
  const p=PFP.data;if(!p)return head+'<section class="panel"><p class="hint" role="status">正在读取画像…</p></section>';
  const s=p.signals,net=p.inc1-p.cost1,ul=xs=>xs.length?`<ul class="pfp-say">${xs.map(x=>`<li>${x}</li>`).join('')}</ul>`:'';
  const k=(l,v,sub,cls='')=>`<div class="kpi"><span class="k">${l}</span><span class="v num ${cls}">${v}</span><span class="s">${sub}</span></div>`;
  const H=p.hist.filter(h=>h.w<=5.1),maxW=Math.max(3,...H.filter(h=>h.n/p.n>=0.002).map(h=>h.w)),cells=[];
  for(let w=0.1;w<=Math.min(maxW,5.1)+1e-9;w=Math.round((w+0.1)*10)/10)cells.push(w);
  const by=Object.fromEntries(H.map(h=>[fmt(h.w,1),h])),hw=w=>by[fmt(w,1)];
  const tipW=w=>{const h=hw(w);return h?`${pfpLab(w)}：${int(h.n)} 票（${pct(h.n/p.n)}）；实收 ${f3(h.inc1)}，成本 ${f3(h.cost1)}，利润 ${signed(h.inc1-h.cost1)}`:`${pfpLab(w)}：0 票`};
  const before=s.before;
  return head+`<div class="pfp-tags">${pfpTags(p)}</div>
  <section class="kpis pf-kpis pfp-kpis">${k('日均票数',int(p.daily1),'')}${k('均重 kg',fmt(p.w,2),pfpRef(p)+' '+fmt(p.site.w,2))}${k('单票实收',f3(p.inc1),pfpRef(p)+' '+f3(p.site.inc1))}${k('单票真实成本',f3(p.cost1),pfpRef(p)+' '+f3(p.site.cost1))}
   ${k('单票利润',signed(net),'月利润约 '+int(net*p.daily1*30),pfCls(net))}${k('1~1.5kg 占比',pct(s.s115),'1.5kg 以上 '+pct(s.s15))}</section>
  <section class="panel"><div class="panel-head"><h2>为什么和${pfpRef(p)}平均不一样</h2><span class="hint">${pfpBaseNote(p)}从${pfpRef(p)}平均单票成本出发，按重量结构 → 流向结构 → 专属政策 → 其他，逐项拆到这个客户</span></div>${pfpWaterfall(p)}${ul(pfpWhy(p))}</section>
  <section class="panel"><div class="panel-head"><h2>重量分布（每 0.1kg）</h2><span class="hint">柱子 = 这一格占客户票数的比例；虚线是政策断崖 1.0 / 1.5 / 2.0 / 3.0kg；鼠标停在柱子上看明细</span></div>
   ${pfpBars(cells,w=>{const h=hw(w);return h?h.n/p.n:0},{label:'重量分布',fmt:v=>pct(v),cls:()=>'pfp-b',tip:tipW})}
   <h3 class="pfp-h3">每 0.1kg 的单票利润 <span class="hint">绿色赚、红色亏；票数少于 30 的格子不画</span></h3>
   ${pfpBars(cells,w=>{const h=hw(w);return h&&h.n>=30?h.inc1-h.cost1:null},{label:'每 0.1kg 单票利润',diverge:true,fmt:v=>signed(v,2),cls:v=>v>=0?'pfp-pos':'pfp-neg',tip:tipW})}
   ${ul(pfpHistSay(p))||'<p class="hint">重量分布没有明显的断崖风险。</p>'}</section>
  <section class="pf-grid">
   <div class="panel"><div class="panel-head"><h2>流向</h2><span class="hint">按区域；亏损省份 = 票数 ≥ 200 或占比 ≥ 1%，且单票利润为负</span></div>
    <div class="tw"><table class="list"><thead><tr><th>区域</th><th>占比</th><th>${pfpRef(p)}占比</th><th>单票实收</th><th>单票成本</th><th>单票利润</th></tr></thead><tbody>
    ${p.regions.map(r=>`<tr><td>${esc(r.region)}</td><td class="num">${pct(r.share)}</td><td class="num hint">${pct(r.siteShare)}</td><td class="num">${f3(r.inc1)}</td><td class="num">${f3(r.cost1)}</td><td class="num ${pfCls(r.inc1-r.cost1)}">${signed(r.inc1-r.cost1)}</td></tr>`).join('')}</tbody></table></div>
    ${s.lossProvs.length?`<table class="list pfp-loss"><thead><tr><th>亏损省份</th><th>占比</th><th>单票利润</th><th>月亏</th></tr></thead><tbody>${s.lossProvs.map(x=>`<tr><td>${esc(pfpShort(x.prov))}</td><td class="num">${pct(x.n/p.n)}</td><td class="num up">${signed(x.inc1-x.cost1)}</td><td class="num up">${int((x.inc1-x.cost1)*x.n/p.days*30)}</td></tr>`).join('')}</tbody></table>`:'<p class="hint">没有票数较多的亏损省份。</p>'}</div>
   <div class="panel"><div class="panel-head"><h2>风险提示与报价建议</h2><span class="hint">按这个客户自己的省份 × 0.1kg 结构计算</span></div>${ul(pfpRisk(p))}</div></section>
  <section class="panel"><div class="panel-head"><h2>每天票数（近 ${p.daily.length} 天）</h2><span class="hint">总部明细滞后 3 天；虚线 = 前 23 天日均</span></div>${pfpLine(p.daily,before)}</section>
  <section class="panel"><div class="panel-head"><h2>按月趋势</h2><span class="hint">全部有数据的月份；当月未完、政策未回算时仅供参考</span></div><div class="tw"><table class="list"><thead><tr><th>月份</th><th>天数</th><th>日均票数</th><th>均重</th><th>1~1.5kg</th><th>1.5kg 以上</th><th>单票实收</th><th>单票成本</th><th>其中政策</th><th>单票利润</th><th>月利润</th></tr></thead><tbody>
   ${p.months.map(m=>`<tr><td>${esc(m.month)}</td><td class="num">${m.days}</td><td class="num">${int(m.n/m.days)}</td><td class="num">${fmt(m.w,2)}</td><td class="num">${pct(m.s115)}</td><td class="num">${pct(m.s15)}</td><td class="num">${f3(m.inc1)}</td><td class="num">${f3(m.cost1)}</td><td class="num">${f3(m.pol1)}</td><td class="num ${pfCls(m.inc1-m.cost1)}">${signed(m.inc1-m.cost1)}</td><td class="num ${pfCls(m.inc1-m.cost1)}">${int((m.inc1-m.cost1)*m.n)}</td></tr>`).join('')}</tbody></table></div></section>`}

;
// v34-recon.js
'use strict';
// 两套数据逐日对账（利润页）：出港账单 × 总部盈亏明细，差异按原因分类；超过阈值标红，可下载运单清单。
const RC={data:null,loading:false,error:null};
async function rcLoad(){if(RC.data||RC.loading)return;RC.loading=true;
  try{RC.data=await api('profit/recon')}catch(e){RC.error=e.message}RC.loading=false;pfRefresh()}
const RC_KIND={hqOnly:'总部有出港无',shipOnly:'出港有总部无',unexp:'说不清的中转费差额',dp:'派费不一致',heavy:'出港重量更重',vas:'拦截退改多扣中转费'};
function rcPanel(){const d=RC.data;if(RC.error)return `<section class="panel"><p class="hint">对账未读取：${esc(RC.error)}</p></section>`;
  if(!d)return '';if(!d.rows.length)return `<section class="panel"><div class="panel-head"><h2>两套数据对账</h2></div><p class="hint">还没有对账结果：盈亏明细重算后自动生成。</p></section>`;
  const rows=d.rows,sum=k=>rows.reduce((s,r)=>s+(r[k]||0),0),own=sum('own'),bad=rows.filter(r=>r.flags.length),last=rows[rows.length-1];
  const chip=(l,v,s,cls='')=>`<div class="kpi"><span class="k">${l}</span><span class="v num ${cls}">${v}</span><span class="s">${s}</span></div>`;
  const cell=(r,k,v,f)=>{const on=r.flags.includes(f);return `<td class="num ${on?'up':''}">${v}${on||(k&&(r[k]||0)>0&&f==='unexp')?` <button class="linkish hint" data-rcdl="${r.day}|${f}" title="下载运单清单">⤓</button>`:''}</td>`};
  const L=d.limits;
  return `<section class="panel rc"><details ${last.flags.length?'open':''}><summary class="panel-head"><h2>两套数据对账</h2><span class="hint">出港账单 × 总部盈亏明细，近 ${rows.length} 个明细日；${last.flags.length?`<b class="up">${esc(last.day)} 有 ${last.flags.length} 项超过阈值</b>`:`${esc(last.day)} 正常`}；点开看每日明细</span></summary>
   <section class="kpis pf-kpis">${chip('票数对得上',pct(own?1-sum('hqOnly')/own:1,2),`总部有出港无 ${int(sum('hqOnly'))} 票；出港有总部无 ${int(sum('shipOnly'))} 票`)}
    ${chip('拦截/退改多扣中转费',int(sum('vasAmt'))+' 元',`${int(sum('vasN'))} 票；网点自己承担，已计入成本`)}${chip('出港重量更重多扣',int(sum('heavyAmt'))+' 元',`${int(sum('heavyN'))} 票；重量以出港账单为准`)}
    ${chip('说不清的差额',int(sum('unexpAmt'))+' 元',`${int(sum('unexpN'))} 票`)}${chip('超过阈值的天数',bad.length+' 天','',bad.length?'up':'')}</section>
   <p class="hint">口径：出港中转费 = 总部中转费 − 包月费 − 出车费。提醒阈值：总部有出港无 > ${L.hqOnly} 票、出港有总部无 > ${L.shipOnly} 票、说不清 > ${L.unexpN} 票或 > ${L.unexpAmt} 元、派费不一致 > ${L.dpAmt} 元或 > ${pct(L.dpShare,0)}、出港更重多扣 > ${L.heavyAmt} 元、拦截退改多扣超过前 7 天中位数 ${L.vasRatio} 倍；超过时进每日 Bark。⤓ 下载当天该类运单。</p>
   <div class="tw pf-scroll" style="max-height:420px"><table class="list"><thead><tr><th>日期</th><th>本网点件</th><th>总部有出港无</th><th>出港有总部无</th><th>拦截/退改 票</th><th>多扣中转</th><th>出港更重 票</th><th>多扣中转</th><th>说不清 票</th><th>金额</th><th>派费不一致 票</th><th>金额</th><th>状态</th></tr></thead><tbody>
   ${rows.slice().reverse().map(r=>`<tr><td>${esc(r.day)}</td><td class="num">${int(r.own)}</td>${cell(r,'hqOnly',int(r.hqOnly),'hqOnly')}${cell(r,'shipOnly',int(r.shipOnly),'shipOnly')}<td class="num">${int(r.vasN)}</td>${cell(r,'',int(r.vasAmt),'vas')}
    <td class="num">${int(r.heavyN)}</td>${cell(r,'',int(r.heavyAmt),'heavy')}${cell(r,'unexpN',int(r.unexpN),'unexp')}<td class="num ${r.flags.includes('unexp')?'up':''}">${int(r.unexpAmt)}</td>${cell(r,'',int(r.dpN),'dp')}<td class="num ${r.flags.includes('dp')?'up':''}">${int(r.dpAmt)}</td>
    <td>${r.flags.length?`<span class="badge up" title="${esc(r.flags.map(f=>RC_KIND[f]).join('、'))}">提醒</span>`:'<span class="badge down">正常</span>'}</td></tr>`).join('')}</tbody></table></div></details></section>`}
async function rcDownload(day,kind){try{const d=await api('profit/recon/waybills',{day,kind});if(!d.rows.length){toast('这一天没有这类运单');return}
  pfDownload([{name:RC_KIND[kind].slice(0,31),headers:d.headers,rows:d.rows}],`对账_${day}_${RC_KIND[kind]}.xlsx`)}catch(e){toast(e.message)}}
document.addEventListener('click',e=>{if(st.page!=='profit')return;const t=e.target.closest('[data-rcdl]');if(!t)return;e.preventDefault();const [day,kind]=t.dataset.rcdl.split('|');rcDownload(day,kind)});

;
// v34-cquote.js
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

;
// v34-lines.js
'use strict';
// 三条线报价：底线 / 全成本 / 建议价。新客户与老客户测算共用。
// 全成本 = 长期必须覆盖（含公共成本、实际平均政策）；底线 = 新增件真正多花的钱（新客户），或客户流失后网点的损失（老客户）；
// 建议价 = 全成本 + 目标利润。闲置费、普惠跳档按政策手册与本月进度计算（PF.policy.marginal）。
const LN={idle:true,tier:true};
const lnM=()=>PF.policy?.marginal||null;
// 普惠：按当天总票数分档，全部票按同一档结算
function lnRate(n){const m=lnM();if(!m?.tiers?.length)return 0;for(const t of m.tiers)if(t.hi==null||n<=t.hi)return t.rate;return m.tiers[m.tiers.length-1].rate}
function lnSite(){const m=lnM();return m?(m.avgDaily||m.dailyTickets||0):0}
// 新增一票的面单政策（正数为补贴）；没有政策手册时返回 null
function lnMarg(w){const m=lnM();if(!m)return null;const b=m.bands.find(x=>w<=x.w)||m.bands[m.bands.length-1];return b.total}
// 本月闲置费：缺口内每一票少罚 / 多罚 perTicket。新客户的量超过剩余天数的缺口时按比例折算。
function lnIdle(daily,retain){const m=lnM(),i=m?.idle?.[0];if(!LN.idle||!i||i.shortfall<=0)return 0;
  if(retain)return i.perTicket;const add=daily*(m.daysLeft||0);return add>0?i.perTicket*Math.min(1,i.shortfall/add):0}
// 普惠跳档：新客户让网点升档时存量件多拿的返利摊到新件；老客户流失让网点降档时剩下的件少拿的返利摊到该客户
function lnTier(daily,retain){if(!LN.tier||!daily||!lnM())return 0;const S=lnSite();
  return retain?Math.max(0,(S-daily)*(lnRate(S)-lnRate(S-daily)))/daily:Math.max(0,S*(lnRate(S+daily)-lnRate(S)))/daily}
function lnTarget(full,mode,val){return mode==='pct'?full*(+val||0)/100:(+val||0)}

// o: {isNew, full, marg, pub, polDiff, idle, tier, floor, sug, target, month, daily, cur}
function lnCards(o){const card=(l,v,c,s)=>`<div class="ln-card" style="--c:${c}"><span>${l}</span><b class="num">${v==null?'—':f3(v)}</b><i>${s}</i></div>`;
  const verdict=o.cur==null?'':o.cur>=o.full?'<span class="badge down">高于全成本：健康</span>':o.cur>=o.floor?'<span class="badge warn">在底线和全成本之间：只赚边际</span>':'<span class="badge up">低于底线：必须涨价</span>';
  return `<div class="ln-cards">${card(o.isNew?'底线（新增件真正多花的钱）':'挽留底线（客户走了网点的损失）',o.floor,'var(--r2)',o.isNew?'低于它，每多接一票就多亏':'低于它，不如让客户走')}
   ${card('全成本（长期必须覆盖）',o.full,'var(--accent)',`含线下操作、公共成本 ${f3(o.pub)}`)}
   ${card('建议价',o.sug,'var(--g2)',`全成本 + 目标利润 ${f3(o.target)}${o.month?`；每月约 ${int(o.target*o.month)} 元`:''}`)}
   ${o.cur!=null?card('当前实收',o.cur,'var(--ink2)',verdict):card('可让价空间',o.sug-o.floor,'var(--warn)',o.month?`建议价到底线；每月 ${int((o.sug-o.floor)*o.month)} 元`:'建议价到底线')}</div>`}
function lnSteps(o){return o.isNew?[['全成本',o.full,1],['− 公共成本（固定，不随件量变）',-o.pub],['政策：新客户只拿通用政策，没有一客一价等专属政策',o.polDiff],['= 新增件成本',o.marg,1],
    ['− 本月闲置费少罚',-o.idle],['− 普惠跳档：存量件多拿的返利摊到新件',-o.tier],['= 底线',o.floor,1]]
  :[['全成本',o.full,1],['− 公共成本（客户走了也省不掉）',-o.pub],['= 客户自己的变动成本',o.marg,1],['− 流失后闲置费多罚',-o.idle],['− 流失后普惠降档，剩下的件少拿',-o.tier],['= 挽留底线',o.floor,1]]}
function lnWaterfall(o){let run=0;const pts=lnSteps(o).map(([k,v,base])=>{if(base){run=v;return [k,0,v,v,1]}const a=run;run+=v;return [k,a,run,v,0]});
  const xs=pts.flatMap(p=>p[4]?[p[2]]:[p[1],p[2]]),lo=Math.min(...xs)-0.3,hi=Math.max(...xs)+0.05,X=v=>(Math.max(v,lo)-lo)/(hi-lo)*100;
  return `<div class="pfp-wf ln-wf">${pts.map(([k,a,b,v,base])=>{const l=X(Math.min(a,b)),w=Math.max(X(Math.max(a,b))-l,0.5);
    return `<span>${k}</span><div class="pfp-tr" title="${k}：${base?f3(v):signed(v)}"><i class="${base?(k.includes('底线')?'neg':'base'):v>0?'neg':'pos'}" style="left:${l}%;width:${w}%"></i></div><span class="num">${base?f3(v):signed(v)}</span>`}).join('')}</div>`}
function lnNotes(o){const m=lnM(),out=[],S=lnSite();
  if(!m)return ['尚未导入网点政策手册：新增件政策按实际平均值，闲置费、普惠跳档不计。'];
  if(o.isNew&&o.polDiff)out.push(`新客户按「新增一票」的通用政策算（普惠 ${f3(m.puhuiTier?.rate)}、1~1.5kg 补贴、1~3kg 超基数、燃油、通票），拿不到一客一价等专属政策，比实际平均${o.polDiff>0?'贵':'便宜'} ${f3(Math.abs(o.polDiff))} 元/票。`);
  const i=m.idle?.[0];
  if(LN.idle&&i&&i.shortfall>0)out.push(`本月闲置费：指标 ${int(i.target)} 票，按日均 ${int(i.avgDaily)} 预计差 ${int(i.shortfall)} 票（罚约 ${int(i.penalty)} 元）。${o.isNew?'新增':'客户少发'}的每一票${o.isNew?'少罚':'多罚'} ${f3(i.perTicket)} 元${o.isNew&&o.idle<i.perTicket?`；客户的量超过剩余 ${m.daysLeft} 天的缺口，折合 ${f3(o.idle)} 元/票`:''}。<b>只对 ${esc(m.month)} 有效</b>，下个月要看新指标。`);
  else if(LN.idle&&i)out.push('本月闲置费预计已达标，不计。');
  if(LN.tier&&o.daily){const d=o.daily,S2=o.isNew?S+d:S-d;
    out.push(lnRate(S2)!==lnRate(S)?`网点日均 ${int(S)} → ${int(S2)} 票，普惠 ${f3(lnRate(S))} → ${f3(lnRate(S2))}，${o.isNew?'存量件每天多拿':'剩下的件每天少拿'} ${int(Math.abs(o.tier*d))} 元，摊到每票 ${f3(o.tier)}。`
      :`网点日均 ${int(S)} 票，${o.isNew?'加上':'去掉'}这个客户（${int(d)} 票/天）后仍在同一普惠档，不计跳档。`)}
  return out}
function lnStrategies(o){const S=[['保守（全成本 + 0.20）',o.full+0.2],[`标准（全成本 + 目标利润 ${f3(o.target)}）`,o.sug],['守量（全成本）',o.full],['抢量（底线和全成本的中点）',(o.floor+o.full)/2],['极限（底线 + 0.02）',o.floor+0.02]];
  if(o.cur!=null)S.unshift(['维持现价',o.cur]);const m=o.month||0;
  return `<table class="list ln-strat"><thead><tr><th>策略</th><th>单票价</th><th>单票利润（全成本口径）</th><th>月利润</th><th>比底线多</th><th>月贡献（底线口径）</th></tr></thead><tbody>
   ${S.map(([k,p])=>`<tr><td>${k}</td><td class="num"><b>${f3(p)}</b></td><td class="num ${p<o.full?'up':'down'}">${signed(p-o.full)}</td><td class="num ${p<o.full?'up':'down'}">${int((p-o.full)*m)}</td><td class="num">${signed(p-o.floor)}</td><td class="num">${int((p-o.floor)*m)}</td></tr>`).join('')}</tbody></table>`}
function lnPanel(o){if(o.full==null||!Number.isFinite(o.full))return '';
  const m=lnM(),i=m?.idle?.[0];
  return `<section class="lnp"><div class="ln-head"><h3>三条线</h3><span class="hint">按${o.isNew?'预计':'实际'}件量结构加权，元/票</span>
   <label class="hint"><input type="checkbox" data-lnidle ${LN.idle?'checked':''} ${i?'':'disabled'}> 计入本月闲置费${i&&i.shortfall>0?'':'（本月预计达标）'}</label>
   <label class="hint"><input type="checkbox" data-lntier ${LN.tier?'checked':''} ${m?'':'disabled'}> 计入普惠${o.isNew?'跳档':'降档'}</label></div>
   ${lnCards(o)}<div class="ln-grid"><div>${lnWaterfall(o)}<ul class="pfp-say">${lnNotes(o).map(x=>`<li>${x}</li>`).join('')}</ul></div><div class="tw">${lnStrategies(o)}</div></div></section>`}
// 按件量加权汇总各格的三条线
function lnSum(rows){const w=rows.reduce((s,r)=>s+(r.full==null?0:r.n),0)||1,sum=k=>rows.reduce((s,r)=>s+(r.full==null||r[k]==null?0:r[k]*r.n),0)/w;
  return {full:sum('full'),marg:sum('marg'),floor:sum('floor'),sug:sum('sug'),cur:sum('cur'),polDiff:sum('polDiff'),n:w}}

document.addEventListener('change',e=>{const t=e.target;if(st.page!=='cquote')return;
  if(t.hasAttribute('data-lnidle')){LN.idle=t.checked;render();return}
  if(t.hasAttribute('data-lntier')){LN.tier=t.checked;render();return}});

;
// v34-newquote.js
'use strict';
// 新客户极简测算：不需要客户的发货数据。成本用网点自己的「省 × 0.1kg」单票成本（总部结算重量），
// 政策按新增一票的边际值（政策手册规则），重量结构由用户选：网点整体 / 均重相近的客户 / 像某个老客户，再按重量段微调占比。
const NQ={src:'site',near:.8,like:'',daily:1000,name:'',product:'',split:true,excl:new Set(['五区']),
  markMode:'profit',markVal:.1,round:.1,shares:null,edits:{},data:null,dataKey:'',loading:false,error:null};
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
// 三条线：全成本用该格实际平均政策；新增件成本用政策手册里新增一票的通用政策（没有手册时用实际平均），不含公共成本
function nqCalc(){const d=NQ.data;if(!d)return null;const idx=k=>d.cols.indexOf(k),zones=nqZones(),zoneOf=new Map();
  zones.forEach((z,i)=>z.provinces.forEach(p=>zoneOf.set(p,i)));
  const cells=new Map(),band=NQ_BANDS.map(()=>0);let total=0;
  for(const r of d.rows){const prov=r[idx('prov')],hw=r[idx('hw')],zi=zoneOf.get(prov),bi=nqBandOf(hw);if(zi===undefined||bi<0||NQ.excl.has(zones[zi].name))continue;
    const a={n:r[idx('n')],base:r[idx('base')],bb:r[idx('bb')],zc:r[idx('zc')],pol:r[idx('pol')]};if(!a.n)continue;
    const sys=(a.base+a.bb+a.zc)/a.n,mp=lnMarg(hw),k=zi+'|'+bi,c=cells.get(k)||{zi,bi,n:0,sys:0,act:0,mp:0};
    c.n+=a.n;c.sys+=sys*a.n;c.act+=-a.pol;c.mp+=(mp==null?-a.pol/a.n:mp)*a.n;cells.set(k,c);band[bi]+=a.n;total+=a.n}
  if(!total)return {rows:[],bands:band,total:0};
  const src=band.map(x=>x/total),want=NQ.shares?NQ.shares.map(x=>(+x||0)/100):src,sum=want.reduce((s,x)=>s+x,0)||1;
  const month=(+NQ.daily||0)*30,op=d.op||0,pub=d.pub||0,rows=[],idle=lnIdle(+NQ.daily||0),tier=lnTier(+NQ.daily||0);
  for(const c of cells.values()){const bandShare=want[c.bi]/sum,share=band[c.bi]?c.n/band[c.bi]*bandShare:0;if(!share)continue;
    const full=c.sys/c.n-c.act/c.n+op+pub,marg=c.sys/c.n-c.mp/c.n+op,key=c.zi+'|'+c.bi,sug=nqSuggest(full),e=NQ.edits[key],price=e!=null&&e!==''?+e:sug;
    rows.push({key,zi:c.zi,bi:c.bi,zone:zones[c.zi].name,provs:zones[c.zi].provinces,band:nqBandLabel(NQ_BANDS[c.bi]),share,n:share*month,
      sys:c.sys/c.n,pol:c.mp/c.n,full,cost:full,marg,polDiff:(c.act-c.mp)/c.n,floor:marg-idle-tier,sug,price,edited:e!=null&&e!==''})}
  rows.sort((x,y)=>x.zi-y.zi||x.bi-y.bi);
  const tot=rows.reduce((s,r)=>({n:s.n+r.n,profit:s.profit+(r.price-r.cost)*r.n,inc:s.inc+r.price*r.n,cost:s.cost+r.cost*r.n}),{n:0,profit:0,inc:0,cost:0});
  const L=lnSum(rows);
  return {rows,tot,src,want:want.map(x=>x/sum),zones,op,pub,month,lines:{...L,isNew:true,pub,idle,tier,target:lnTarget(L.full,NQ.markMode,NQ.markVal),month,daily:+NQ.daily||0,cur:null}}}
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
  const grid=`<div class="tw pf-scroll"><table class="list"><thead><tr><th>分区</th><th>重量段</th><th>占比</th><th>月票数</th><th>新增件政策（补贴）</th><th>底线</th><th>全成本</th><th>建议价</th><th>报价</th><th>单票利润</th><th>月利润</th></tr></thead><tbody>
   ${e.rows.map(r=>`<tr><td title="${esc(r.provs.join('、'))}">${esc(r.zone)}</td><td>${esc(r.band)}</td><td class="num">${pct(r.share)}</td><td class="num">${int(r.n)}</td><td class="num">${per(r.pol)}</td><td class="num ${r.price<r.floor?'up':''}">${per(r.floor)}</td><td class="num">${per(r.full)}</td><td class="num">${per(r.sug)}</td>
    <td><input class="pf-in pf-num nq-edit ${r.edited?'cq-edited':''}" data-nqkey="${r.key}" type="number" step="0.01" value="${r.edited?NQ.edits[r.key]:''}" placeholder="${f3(r.sug)}" style="width:80px"></td>
    <td class="num ${r.price-r.cost<0?'up':''}">${f3(r.price-r.cost)}</td><td class="num ${r.price-r.cost<0?'up':''}">${int((r.price-r.cost)*r.n)}</td></tr>`).join('')}
   <tr class="pf-sum"><td colspan="3">合计</td><td class="num">${int(e.tot.n)}</td><td></td><td class="num">${f3(e.lines.floor)}</td><td class="num">${e.tot.n?f3(e.tot.cost/e.tot.n):''}</td><td></td><td class="num">${e.tot.n?f3(e.tot.inc/e.tot.n):''}</td><td class="num">${e.tot.n?f3(e.tot.profit/e.tot.n):''}</td><td class="num ${e.tot.profit<0?'up':''}">${int(e.tot.profit)}</td></tr></tbody></table></div>`;
  return ctl+shareRow+lnPanel(e.lines)+`<p class="hint">全成本 = 网点同格（省 × 0.1kg，总部结算重量）的出港实扣 + 面单成本 + 包月费 − 实际平均政策 + 线下操作成本 ${f3(e.op)} + 公共成本 ${f3(e.pub)} 元/票；
   底线 = 新增件成本（政策取${m?`新增一票的通用政策，按 ${int(m.dailyTickets)} 票/天的普惠档位，不含一客一价`:'实际平均值（尚未导入政策手册）'}，不含公共成本）− 本月闲置费 − 普惠跳档。建议价 = 全成本 + 目标利润。报价留空即按建议价；单票利润、月利润按全成本算。按 ${int(NQ.daily)} 票/天 × 30 天，月利润约 <b>${int(e.tot.profit)}</b> 元。</p>`+grid}
function nqExport(){const e=nqCalc();if(!e?.rows.length)return;const zs=[...new Set(e.rows.map(r=>r.zi))],bs=[...new Set(e.rows.map(r=>r.bi))].sort((a,b)=>a-b),by=new Map(e.rows.map(r=>[r.key,r]));
  const rows=zs.map(zi=>[e.zones[zi].name,e.zones[zi].provinces.join('、'),...bs.map(bi=>{const r=by.get(zi+'|'+bi);return r?Math.round(r.price*100)/100:''})]);
  pfDownload([{name:'报价单',headers:['分区','省份',...bs.map(i=>nqBandLabel(NQ_BANDS[i]))],rows},{name:'说明',headers:['项目','内容'],rows:[['客户',NQ.name||'新客户'],['产品',NQ.product||''],['重量','以总部结算重量为准，左开右闭'],['不包区域',[...NQ.excl].join('、')||'无'],['生成时间',new Date().toLocaleString('zh-CN')]]}],`报价单_${NQ.name||'新客户'}.xlsx`)}

document.addEventListener('click',e=>{if(st.page!=='cquote'||CQ.mode!=='new')return;const t=e.target.closest('button');if(!t||t.disabled)return;const d=t.dataset;
  if(d.nqsrc){NQ.src=d.nqsrc;NQ.edits={};if(NQ.src!=='like'||NQ.like)nqLoad();else render();return}
  if(d.nqzone){NQ.excl.has(d.nqzone)?NQ.excl.delete(d.nqzone):NQ.excl.add(d.nqzone);render();return}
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
  if(t.id==='nqMark'){NQ.markVal=+t.value||0;render();return}
  if(t.id==='nqRound'){NQ.round=+t.value;render();return}});

;
// v34-creport.js
/* 单客户利润分析报告：纯展示，不依赖页面其他脚本（系统内「客户报告」页和独立打印页 /creport.html 共用）。 */
(function(root){
'use strict';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const f0=v=>Math.round(v||0).toLocaleString('zh-CN'),d3=v=>(+v||0).toFixed(3),p1=v=>((v||0)*100).toFixed(1)+'%';
const f3=v=>(v>=0?'+':'−')+Math.abs(v||0).toFixed(3),sg=v=>(v>=0?'+':'−')+f0(Math.abs(v||0)),wan=v=>(v<0?'−':'')+(Math.abs(v||0)/1e4).toFixed(2)+' 万';
const cls=v=>v>=0?'pos':'neg',pr=(a,b)=>b?p1(a/b):'—';
const short=p=>String(p||'').replace(/(维吾尔|壮族|回族)?自治区$|特别行政区$|省$|市$/,'');
const REGION={'华东':['上海','江苏','浙江','安徽','山东','福建','江西'],'华南':['广东','广西','海南'],'华北':['北京','天津','河北','山西','内蒙古'],'华中':['河南','湖北','湖南'],'西南':['四川','重庆','云南','贵州','西藏'],'西北':['陕西','甘肃','宁夏','青海','新疆'],'东北':['辽宁','吉林','黑龙江']};
const REG=Object.fromEntries(Object.entries(REGION).flatMap(([r,ps])=>ps.map(p=>[p,r])));
const TILE={黑龙江:[9,0],吉林:[9,1],内蒙古:[7,1],辽宁:[9,2],新疆:[1,2],甘肃:[4,2],宁夏:[5,2],山西:[6,2],北京:[7,2],天津:[8,2],青海:[3,3],陕西:[5,3],河南:[6,3],河北:[7,3],山东:[8,3],
  西藏:[2,4],四川:[4,4],重庆:[5,4],湖北:[6,4],安徽:[7,4],江苏:[8,4],云南:[4,5],贵州:[5,5],湖南:[6,5],江西:[7,5],浙江:[8,5],上海:[9,5],广西:[5,6],广东:[6,6],福建:[7,6],海南:[5,7]};
const BANDS=[[0,.5,'0-0.5'],[.5,1,'0.5-1'],[1,1.5,'1-1.5'],[1.5,2,'1.5-2'],[2,3,'2-3'],[3,5,'3-5'],[5,1e9,'5以上']];
const bandOf=w=>w<=0?0:BANDS.findIndex(([a,b])=>w>a+1e-9&&w<=b+1e-9);
const K=['n','inc','base','bb','zc','pol','op','pub','online','cost','gross','net','wt'];
const sum=xs=>xs.reduce((a,r)=>{for(const k of K)a[k]+=r[k];return a},Object.fromEntries(K.map(k=>[k,0])));
const by=(xs,f)=>{const m=new Map;xs.forEach(r=>{const k=f(r);if(!m.has(k))m.set(k,[]);m.get(k).push(r)});return [...m].map(([k,v])=>({k,...sum(v),rows:v}))};
const u=x=>x.n?x.net/x.n:0;
const rangeLabel=(lo,hi)=>hi>=99?(lo?lo+'kg 以上':'全部重量'):lo+'~'+hi+'kg';

const CSS=`.crp{--ink:#1b2130;--ink2:#4a5366;--muted:#7a8296;--line:#e2e5eb;--grid:#eef0f4;--card:#fff;--c1:#2f6fde;--c2:#e08a1e;--pos:#1f8a4c;--neg:#c8402f;--negbg:#fbeae7;--mid:#c9ced8;--hl:#fff6dc;--chip:#eef2fb;
 color:var(--ink);background:var(--card);font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
.crp .pg{border:1px solid var(--line);border-radius:12px;padding:20px 24px;margin-bottom:14px;background:var(--card)}
.crp h1{margin:0;font-size:24px}.crp h2{font-size:17px;margin:0 0 6px;padding-bottom:3px;border-bottom:2px solid var(--ink)}.crp h2 small{font-size:12px;color:var(--muted);font-weight:400;margin-left:8px}
.crp h3{font-size:14px;margin:12px 0 2px}.crp .hint{font-size:12px;color:var(--muted);margin-bottom:6px}.crp .sub{color:var(--muted);font-size:13px}
.crp .meta{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12.5px;color:var(--ink2);margin:6px 0 10px}.crp .meta b{color:var(--ink)}
.crp .kpis,.crp .lines{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:10px 0}
.crp .kpi{border:1px solid var(--line);border-radius:9px;padding:8px 11px}.crp .kpi span{display:block;font-size:12px;color:var(--muted)}.crp .kpi>b{font-size:20px;font-variant-numeric:tabular-nums}
.crp .kpi i{display:block;font-style:normal;font-size:11.5px;color:var(--muted)}.crp .kpi i em{font-style:normal}
.crp .lines>div{border-radius:8px;padding:6px 10px;background:var(--chip)}.crp .lines span{display:block;font-size:11.5px;color:var(--muted)}.crp .lines>div>b{font-size:17px}
.crp .say{margin:8px 0 0;padding-left:18px}.crp .say li{margin:3px 0}
.crp .caveat{border-left:4px solid var(--c2);background:var(--hl);border-radius:6px;padding:6px 10px;font-size:12px;color:var(--ink2);margin-top:10px}
.crp .g2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.crp .pos{color:var(--pos)}.crp .neg{color:var(--neg)}.crp .mut{color:var(--muted)}
.crp svg text{fill:var(--ink2);font-size:11px}.crp svg .t0{stroke:var(--mid)}
.crp table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;font-size:12.5px}
.crp th,.crp td{padding:4px 6px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}.crp th{color:var(--muted);font-weight:500}.crp td:first-child,.crp th:first-child{text-align:left}
.crp .tw{overflow-x:auto}.crp .ptab td.c{font-size:11.5px;line-height:1.3}.crp .ptab td.c b{display:block;font-size:12.5px}.crp .ptab .zp{font-size:11px;white-space:normal;max-width:150px;color:var(--muted)}
.crp .heat{border-collapse:separate;border-spacing:2px}.crp .heat td{text-align:center;border:none;border-radius:3px;font-size:11px;padding:3px 2px;min-width:52px}.crp .heat th{text-align:center;font-size:11px;border:none}
.crp .heat td.p{text-align:left;font-weight:500;color:var(--ink);min-width:44px}
.crp .legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--ink2);margin:4px 0}.crp .legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}

.crp .rank td,.crp .rank th{font-size:12px;padding:3px 5px}.crp tr.lossrow td{background:var(--negbg)}
.crp .cc-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}
.crp .cc{border:1px solid var(--line);border-left:4px solid var(--pos);border-radius:10px;padding:8px 10px;font-size:12px}.crp .cc.loss{border-left-color:var(--neg)}
.crp .cc h4{margin:0;font-size:13.5px;display:flex;justify-content:space-between;gap:8px}.crp .cc h4 em{font-style:normal;font-size:11.5px;color:var(--muted);font-weight:400}
.crp .km{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin:5px 0}.crp .km div{background:var(--chip);border-radius:6px;padding:3px 6px;white-space:nowrap}.crp .km span{display:block;color:var(--muted);font-size:10.5px}.crp .km b{font-size:13px}
.crp .two{display:grid;grid-template-columns:1fr 1fr;gap:10px}.crp h5{margin:3px 0 1px;font-size:12px;color:var(--ink2)}
.crp .mb{display:grid;grid-template-columns:52px 38px 1fr 50px;align-items:center;gap:4px;font-variant-numeric:tabular-nums;line-height:15px}.crp .mb .s{color:var(--muted);text-align:right}.crp .mb .v{text-align:right}
.crp .mb .b{position:relative;height:9px;background:var(--grid);border-radius:2px}.crp .mb .b i{position:absolute;top:0;bottom:0;border-radius:2px}.crp .mb .b:after{content:"";position:absolute;left:50%;top:-2px;bottom:-2px;border-left:1px solid var(--mid)}
.crp .why{margin:5px 0 0;color:var(--ink2)}.crp .att{break-before:page}
@media (max-width:860px){.crp .g2,.crp .cc-grid{grid-template-columns:1fr}.crp .kpis,.crp .lines{grid-template-columns:repeat(2,1fr)}}
@media print{.crp{font-size:11px;-webkit-print-color-adjust:exact;print-color-adjust:exact}.crp .pg{border:none;border-radius:0;padding:0;margin:0 0 6mm}
 .crp .box,.crp table,.crp .kpi,.crp .lines,.crp .caveat,.crp svg,.crp .say{break-inside:avoid}.crp h2,.crp h3{break-after:avoid}
 .crp .g2{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.crp .kpis,.crp .lines{grid-template-columns:repeat(4,minmax(0,1fr))}
 .crp .tw{overflow:visible}.crp .ptab{table-layout:fixed}.crp .ptab td.c{font-size:9.5px}.crp .ptab td.c b{font-size:10.5px}.crp .ptab td:first-child{width:92px}
 .crp .cc-grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}.crp .cc{break-inside:avoid;font-size:10.5px;padding:6px 8px}.crp .mb{grid-template-columns:44px 34px 1fr 44px;line-height:13.5px}.crp table.rank{break-inside:auto}.crp .rank tr{break-inside:avoid}
 .crp table.heat{break-inside:auto}.crp .heat tr{break-inside:avoid}.crp table{font-size:10.5px}.crp th,.crp td{padding:2.5px 5px}.crp .heat td{font-size:9.5px;min-width:40px;padding:2px 1px}}`;

function heat(v){const t=Math.max(-1,Math.min(1,v/0.5));return t>=0?`color-mix(in srgb,var(--pos) ${Math.round(8+t*55)}%,var(--card))`:`color-mix(in srgb,var(--neg) ${Math.round(8-t*55)}%,var(--card))`}
function barCell(v,mx){const w=Math.abs(v)/(mx||1)*60;return `<svg width="130" height="10"><line x1="65" x2="65" y1="0" y2="10" stroke="var(--mid)"/><rect x="${v>=0?65:65-w}" y="1" width="${Math.max(w,1)}" height="8" rx="2" fill="${v>=0?'var(--pos)':'var(--neg)'}"/></svg>`}
function waterfall(steps){const W=500,rh=26,x0=128,H=steps.length*rh+12;let c=0,mx=0,mn=0;steps.forEach(([,v,t])=>{c=t?v:c+v;mx=Math.max(mx,c);mn=Math.min(mn,c)});
  const sc=(W-x0-60)/((mx-mn)||1),zx=x0+8-mn*sc;let acc=0,g='';
  steps.forEach(([l,v,t],i)=>{if(v==null)return;const y=6+i*rh;let a,b;if(t){a=0;b=v;acc=v}else{a=acc;b=acc+v;acc=b}const x=zx+Math.min(a,b)*sc,w=Math.max(2,Math.abs(b-a)*sc);
    g+=`<text x="${x0-6}" y="${y+16}" text-anchor="end">${l}</text><rect x="${x}" y="${y+5}" width="${w}" height="${rh-10}" rx="3" fill="${t?'var(--c1)':v<0?'var(--neg)':'var(--pos)'}"/><text x="${Math.min(x+w+5,W-44)}" y="${y+16}">${t?d3(v):f3(v)}</text>`});
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="瀑布图"><line class="t0" x1="${zx}" x2="${zx}" y1="4" y2="${H-4}"/>${g}</svg>`}
function histo(rows,N,val,kind){const W=1000,H=kind==='n'?120:110,x0=44,cells=[];for(let w=0.1;w<=5.1+1e-9;w=Math.round((w+0.1)*10)/10)cells.push(w);
  const mxw=Math.max(2,...rows.filter(r=>r.n/N>=0.002).map(r=>r.k)),cs=cells.filter(w=>w<=mxw+1e-9),cw=(W-x0-8)/cs.length,m=Object.fromEntries(rows.map(r=>[r.k.toFixed(1),r]));
  const vals=cs.map(w=>{const r=m[w.toFixed(1)];return r?val(r):null}),mx=Math.max(...vals.filter(v=>v!=null).map(Math.abs),0.0001);
  const z=kind==='n'?H-18:(H-18)/2+2,sc=kind==='n'?(H-26)/mx:((H-26)/2)/mx;let g='';
  [1,1.5,2,3].forEach(c=>{const i=cs.findIndex(w=>Math.abs(w-c)<1e-9);if(i>=0)g+=`<line x1="${x0+(i+1)*cw}" x2="${x0+(i+1)*cw}" y1="4" y2="${H-14}" stroke="var(--c2)" stroke-dasharray="3 3"/>`});
  cs.forEach((w,i)=>{const v=vals[i],r=m[w.toFixed(1)];if(v==null)return;const h=Math.abs(v)*sc;
    g+=`<rect data-t="${(w-0.1).toFixed(1)}~${w>=5.1?'5kg 以上':w.toFixed(1)+'kg'}：${f0(r.n)} 票（${p1(r.n/N)}）<br>实收 ${d3(r.inc/r.n)}，成本 ${d3(r.cost/r.n)}，单票 ${f3(u(r))}" x="${x0+i*cw+0.5}" y="${kind==='n'||v>=0?z-h:z}" width="${Math.max(cw-1,1)}" height="${Math.max(h,0.5)}" fill="${kind==='n'?'var(--c1)':v>=0?'var(--pos)':'var(--neg)'}"/>`});
  cs.forEach((w,i)=>{if(Math.abs(w*2-Math.round(w*2))<1e-9)g+=`<text x="${x0+(i+1)*cw}" y="${H-2}" text-anchor="middle">${w}</text>`});
  g+=`<line class="t0" x1="${x0}" x2="${W}" y1="${z}" y2="${z}"/><text x="${x0-4}" y="12" text-anchor="end">${kind==='n'?p1(mx):'+'+mx.toFixed(2)}</text>${kind==='u'?`<text x="${x0-4}" y="${H-18}" text-anchor="end">−${mx.toFixed(2)}</text>`:''}`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="重量分布">${g}</svg>`}
function tileMap(pv,N){const S=46,m=Object.fromEntries(pv.map(p=>[p.k,p]));let g='';
  Object.entries(TILE).forEach(([p,[c,r]])=>{const x=m[p],v=x&&x.n?u(x):null;
    g+=`<g ${x?`data-t="<b>${p}</b> ${f0(x.n)} 票（${p1(x.n/N)}）<br>单票净利 ${f3(v)}，净利 ${sg(x.net)}"`:''}><rect x="${c*S}" y="${r*S}" width="${S-3}" height="${S-3}" rx="5" fill="${x&&x.n>=20?heat(v):'var(--grid)'}"/>
      <text x="${c*S+(S-3)/2}" y="${r*S+18}" text-anchor="middle" style="font-size:11px;font-weight:600;fill:var(--ink)">${p.slice(0,p==='内蒙古'||p==='黑龙江'?3:2)}</text><text x="${c*S+(S-3)/2}" y="${r*S+33}" text-anchor="middle" style="font-size:9.5px">${x?p1(x.n/N):''}</text></g>`});
  return `<svg viewBox="0 0 ${10*S} ${8*S}" width="100%" role="img" aria-label="省份方块图">${g}</svg>`}
function trend(ds,avg){if(!ds.length)return '';const W=1000,x0=52,cw=(W-x0-8)/ds.length,mx=Math.max(...ds.map(d=>d.n)),uu=ds.map(d=>d.n?(d.inc-d.cost)/d.n:null),uv=uu.filter(v=>v!=null),umin=Math.min(0,...uv),umax=Math.max(...uv,0.01);
  const y1=v=>90-v/mx*80,y2=v=>190-(v-umin)/((umax-umin)||1)*80;let g='';
  ds.forEach((d,i)=>g+=`<rect data-t="${d.label}：${f0(d.n)} 票，单票净利 ${uu[i]!=null?f3(uu[i]):'—'}" x="${x0+i*cw+1}" y="${y1(d.n)}" width="${Math.max(cw-2,1)}" height="${90-y1(d.n)}" rx="2" fill="var(--c1)"/>`);
  g+=`<text x="${x0-4}" y="14" text-anchor="end">${f0(mx)}</text><line class="t0" x1="${x0}" x2="${W}" y1="${y2(0)}" y2="${y2(0)}"/><line x1="${x0}" x2="${W}" y1="${y2(avg)}" y2="${y2(avg)}" stroke="var(--muted)" stroke-dasharray="4 3"/>`;
  g+=`<polyline fill="none" stroke="var(--c2)" stroke-width="2" points="${ds.map((d,i)=>uu[i]==null?'':`${x0+i*cw+cw/2},${y2(uu[i])}`).join(' ')}"/><text x="${x0-4}" y="${y2(umax)+4}" text-anchor="end">${umax.toFixed(2)}</text><text x="${x0-4}" y="${y2(umin)+4}" text-anchor="end">${umin.toFixed(2)}</text>`;
  const ticks=ds.length<=12?ds.map((_,i)=>i):[0,Math.floor(ds.length/3),Math.floor(ds.length*2/3),ds.length-1];
  ticks.forEach(i=>g+=`<text x="${x0+i*cw+cw/2}" y="206" text-anchor="middle">${ds[i].tick}</text>`);
  return `<svg viewBox="0 0 ${W} 210" width="100%" role="img" aria-label="趋势">${g}</svg>`}

/* 把接口数据整理成本期 / 上期明细 */
function prepare(D){const I=Object.fromEntries(D.cols.map((k,i)=>[k,i]));
  const rows=D.cells.map(a=>{const o={cur:!!a[I.cur],prov:short(a[I.prov]),w:a[I.w],n:a[I.n],inc:a[I.inc],base:a[I.base],bb:a[I.bb],zc:a[I.zc],pol:a[I.pol],op:a[I.op],pub:a[I.pub],wt:a[I.wt]};
    o.online=o.base+o.bb+o.zc+o.pol;o.cost=o.online+o.op+o.pub;o.gross=o.inc-o.online;o.net=o.inc-o.cost;o.b=bandOf(o.w);return o});
  const cur=rows.filter(r=>r.cur),prev=rows.filter(r=>!r.cur);return {cur,prev,S:sum(cur),S0:prev.length?sum(prev):null}}

function html(D,opt={}){
  const {cur,prev,S,S0}=prepare(D),P=D.profile||{},Q=D.quote||{},per=D.period,mapType=opt.map||'tile';
  const days=D.days||1,sig=P.signals||{},eff=P.eff||{},tags=(sig.tags||[]).map(t=>t.key);
  const pv=by(cur,r=>r.prov).sort((a,b)=>b.n-a.n),bd=BANDS.map((x,i)=>({k:i,l:x[2],...sum(cur.filter(r=>r.b===i))}));
  const pub1=S.n?S.pub/S.n:0,idle=(D.idle&&D.idle.perTicket)||0,full=S.cost/S.n,floor=full-pub1-idle,sugg=full+0.10,price=S.inc/S.n;
  const chg=(a,b,f=f3)=>b==null?'':`<em class="${cls(a-b)}">较上期 ${f(a-b)}</em>`;
  const posP=pv.filter(p=>p.net>0).sort((a,b)=>b.net-a.net),negP=pv.filter(p=>p.net<0).sort((a,b)=>a.net-b.net),mainB=bd.slice().sort((a,b)=>b.n-a.n)[0],negB=bd.filter(b=>b.n&&b.net<0).sort((a,b)=>a.net-b.net);
  const nm=xs=>xs.slice(0,3).map(p=>`${p.k}（${sg(p.net)}）`).join('、');
  const say=[];
  say.push(S.net>=0?`${esc(per.label)}盈利 <b>${sg(S.net)}</b> 元，净利率 <b>${pr(S.net,S.inc)}</b>，单票净利 ${f3(u(S))}${S0?`；比上期${u(S)>=u(S0)?'提高':'下降'} ${Math.abs(u(S)-u(S0)).toFixed(3)} 元/票`:''}。`
    :`${esc(per.label)}亏损 <b class="neg">${sg(S.net)}</b> 元：单票实收 ${d3(price)} 比全成本 ${d3(full)} 低 ${Math.abs(price-full).toFixed(3)} 元，${price>=floor?`但仍高于挽留底线 ${d3(floor)}，只赚边际。`:`已低于挽留底线 ${d3(floor)}。`}`);
  say.push(`利润主要来自 ${nm(posP)||'—'}；${negP.length?`亏在 ${nm(negP)}。`:'没有亏损的流向。'}`);
  if(mainB&&mainB.n)say.push(`以 ${mainB.l}kg 为主（占 ${p1(mainB.n/S.n)}，单票 ${f3(u(mainB))}）${negB.length?`；${negB.slice(0,2).map(b=>`${b.l}kg 亏 ${sg(b.net)}`).join('、')}`:''}。`);
  if(Math.abs(eff.policy||0)>=0.05)say.push(`专属政策让单票成本${eff.policy<0?'低':'高'} ${Math.abs(eff.policy).toFixed(3)} 元（与网点同类件比）。`);
  if(tags.includes('drop'))say.push(`<b class="neg">件量下滑</b>：近 7 天日均是前 23 天的 ${p1(sig.trend)}。`);
  if(D.type==='K2')say.push(`K2 月结：网点每月先垫资约 <b>${wan(S.inc/days*30)}</b> 元。`);
  const costs=(D.items||[]).filter(x=>x.mode==='ticket'&&(!x.end||x.end>=per.from.slice(0,7))&&(!x.start||x.start<=per.to.slice(0,7))).map(x=>`${esc(x.name.replace(/（.*$/,''))} ${(+x.amount).toFixed(2)}${x.start||x.end?`（${x.start||'起'}~${x.end||'今'}）`:''}`);
  const quoteName=(Q.periods||[]).map(p=>p.quote).filter(Boolean)[0]||((Q.tables||[])[0]||{}).name||'无';
  // 摘要
  let h=`<section class="pg"><div class="sub">瑞安二部 · 客户利润分析报告</div><h1>${esc(D.name)}</h1>
   <div class="meta"><span>类型 <b>${esc(D.typeLabel)}</b>${D.typeManual?'（手工指定）':''}</span><span>期间 <b>${esc(per.from)} ~ ${esc(per.to)}</b>（${esc(per.label)}，数据 ${days} 天；对比 ${esc(per.prevLabel)}）</span><span>系统报价 <b>${esc(quoteName)}</b></span></div>
   <div class="kpis">
    <div class="kpi"><span>票数</span><b>${f0(S.n)}</b><i>日均 ${f0(S.n/days)} ${S0?chg(S.n/days,S0.n/(D.prevDays||1),v=>(v>=0?'+':'−')+f0(Math.abs(v))+'/天'):''}</i></div>
    <div class="kpi"><span>收入</span><b>${wan(S.inc)}</b><i>单票实收 ${d3(price)} ${S0?chg(price,S0.inc/S0.n):''}</i></div>
    <div class="kpi"><span>毛利 / 毛利率</span><b class="${cls(S.gross)}">${wan(S.gross)}</b><i>毛利率 <b>${pr(S.gross,S.inc)}</b> · 收入 − 线上成本</i></div>
    <div class="kpi"><span>净利 / 净利率</span><b class="${cls(S.net)}">${wan(S.net)}</b><i>净利率 <b>${pr(S.net,S.inc)}</b> · 单票 ${f3(u(S))} ${S0?chg(u(S),u(S0)):''}</i></div></div>
   <ul class="say">${say.map(x=>`<li>${x}</li>`).join('')}</ul>
   <div class="caveat">口径：收入 = 总部盈亏明细网点收入（不含增值费）；线上成本 = 出港账单中转派费 + 面单 + 包月费（按票数）+ 面单政策（负数为补贴）；线下成本按「数据与设置」里的参数：${costs.join('、')||'未设置'} 元/票。出港账单以系统最新导入版本为准；面单政策每月 8~12 日回算上月，回算前的数字会小幅变动。不含集团直链件、散件直链件。</div></section>`;
  // 一、价格与报价
  const q=(Q.tables||[])[0];let ptab='<p class="mut">没有系统报价。</p>';
  if(q){const inSeg=(ps,lo,hi)=>cur.some(r=>ps.includes(r.prov)&&r.w>lo+1e-9&&r.w<=hi+1e-9);
    const segs=[...new Set(q.zones.flatMap(z=>z.ranges.filter(r=>r.hi<99&&inSeg(z.provinces.map(short),r.lo,r.hi)).map(r=>r.lo+'|'+r.hi)))].map(s=>s.split('|').map(Number)).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    const extra=q.zones.flatMap(z=>z.ranges.filter(r=>r.hi>=99).map(r=>`${z.name} ${rangeLabel(r.lo,r.hi)}：${r.text}`));
    ptab=`<div class="tw"><table class="ptab"><tr><th>分区（省份）</th>${segs.map(s=>`<th>${rangeLabel(s[0],s[1])}</th>`).join('')}</tr>`+q.zones.filter(z=>cur.some(r=>z.provinces.map(short).includes(r.prov))).map(z=>{const ps=z.provinces.map(short);
      return `<tr><td><b>${esc(z.name)}</b><div class="zp">${ps.map(esc).join('、')}</div></td>`+segs.map(([lo,hi])=>{const rg=z.ranges.find(r=>r.lo===lo&&r.hi===hi);if(!rg)return '<td></td>';
        const xs=sum(cur.filter(r=>ps.includes(r.prov)&&r.w>lo+1e-9&&r.w<=hi+1e-9));if(!xs.n)return `<td class="c"><b>${esc(rg.text)}</b><span class="mut">无票</span></td>`;
        const v=u(xs);return `<td class="c" data-t="${esc(z.name)} ${rangeLabel(lo,hi)}：${f0(xs.n)} 票<br>实收 ${d3(xs.inc/xs.n)}，成本 ${d3(xs.cost/xs.n)}，单票 ${f3(v)}<br>净利 ${sg(xs.net)}" style="background:${heat(v)}"><b>${esc(rg.text)}</b>${f0(xs.n)} 票 · 成本 ${d3(xs.cost/xs.n)}<br><span class="${cls(v)}">${f3(v)}</span></td>`}).join('')+'</tr>'}).join('')+'</table></div>'+(extra.length?`<div class="hint" style="margin-top:4px">续重计价：${extra.map(esc).join('；')}</div>`:'')}
  const qline=Q.error?`报价核对未完成：${esc(Q.error)}`:`报价核对：${f0(Q.n)} 票里 ${f0(Q.ok)} 票与系统报价一致（${pr(Q.ok,Q.n)}）${Q.none?`，${f0(Q.none)} 票没有系统报价`:''}，差额合计 ${sg(Q.diff)} 元。`;
  h+=`<section class="pg"><h2>一、价格与报价<small>系统报价逐格对照：价格、票数、成本、单票净利（绿赚红亏）</small></h2>
   <div class="lines"><div><span>当前单票实收</span><b>${d3(price)}</b></div><div><span>挽留底线</span><b>${d3(floor)}</b></div><div><span>全成本</span><b>${d3(full)}</b></div><div><span>建议价（全成本 + 0.10）</span><b>${d3(sugg)}</b></div></div>
   <div class="hint">挽留底线 = 全成本 − 公共成本 ${pub1.toFixed(2)} − 闲置费缺口分摊 ${idle.toFixed(2)}（${esc(D.idle&&D.idle.month||'当月')}）。${qline}</div>${ptab}</section>`;
  // 二、成本结构
  const steps=[['收入',S.inc/S.n,1],['中转 + 派费',-S.base/S.n],['面单成本',-S.bb/S.n],['包月费',-S.zc/S.n],['面单政策（补贴）',-S.pol/S.n],['毛利',S.gross/S.n,1],['线下操作',-S.op/S.n],['公共成本',-S.pub/S.n],['净利',S.net/S.n,1]];
  const site=P.site||{},er=P.error?null:[['网点同类件平均成本',site.cost1,1],['重量结构',eff.weight],['流向结构',eff.flow],['专属政策',eff.policy],['其他（同格子费用差）',eff.other],['这个客户',P.cost1,1]];
  h+=`<section class="pg"><h2>二、成本结构<small>每票钱是怎么花掉的；和网点同类件比贵在哪</small></h2><div class="g2">
    <div class="box"><h3>单票利润瀑布（元/票）</h3>${waterfall(steps)}</div>
    <div class="box"><h3>与网点同类件比较（元/票）</h3>${er?`<div class="hint">从网点同类件平均成本出发，逐项拆到这个客户</div>${waterfall(er)}`:`<p class="mut">${esc(P.error)}</p>`}</div></div></section>`;
  // 三、重量段
  const hist=by(cur,r=>Math.min(r.w,5.1)).sort((a,b)=>a.k-b.k),mxB=Math.max(...bd.map(x=>Math.abs(x.net)));
  h+=`<section class="pg"><h2>三、重量段分析<small>每 0.1kg 的票数、利润，以及政策断崖</small></h2>
    <div class="box"><h3>每 0.1kg 票数分布</h3><div class="hint">虚线 = 政策断崖 1.0 / 1.5 / 2.0 / 3.0kg</div>${histo(hist,S.n,r=>r.n/S.n,'n')}</div>
    <div class="box"><h3>每 0.1kg 单票净利</h3><div class="hint">票数少于 30 的格子不画</div>${histo(hist,S.n,r=>r.n>=30?u(r):null,'u')}</div>
    <h3>按重量段汇总</h3><table><tr><th>重量段</th><th>票数</th><th>占比</th><th>单票实收</th><th>单票成本</th><th>单票净利</th><th>净利</th><th>利润贡献</th>${S0?'<th>占比较上期</th>':''}</tr>${bd.filter(b=>b.n).map(b=>{const b0=S0?sum(prev.filter(r=>r.b===b.k)):null,dv=S0?b.n/S.n-b0.n/S0.n:0;
      return `<tr><td>${b.l}kg</td><td>${f0(b.n)}</td><td>${p1(b.n/S.n)}</td><td>${d3(b.inc/b.n)}</td><td>${d3(b.cost/b.n)}</td><td class="${cls(b.net)}">${f3(u(b))}</td><td class="${cls(b.net)}">${sg(b.net)}</td><td>${barCell(b.net,mxB)}</td>${S0?`<td class="${cls(dv)}">${(dv>=0?'+':'−')+Math.abs(dv*100).toFixed(1)}pp</td>`:''}</tr>`}).join('')}</table>
    <div class="hint" style="margin-top:6px">1.3~1.5kg 临界占比 ${p1(sig.near15||0)}${sig.dw!=null?`；近 7 天均重比前期${sig.dw>=0?'重':'轻'} ${Math.abs(sig.dw).toFixed(2)}kg`:''}。</div></section>`;
  // 四、流向
  const regs=by(cur,r=>REG[r.prov]||'其他').sort((a,b)=>b.n-a.n);
  const map=mapType==='geo'&&root.CReportGeo?root.CReportGeo(pv,S.n,heat):tileMap(pv,S.n);
  h+=`<section class="pg"><h2>四、流向分析<small>颜色 = 单票净利，数字 = 票数占比</small></h2><div class="g2">
    <div class="box">${map}<div class="legend"><span><i style="background:${heat(-0.5)}"></i>亏 0.5 以上</span><span><i style="background:${heat(-0.15)}"></i>小亏</span><span><i style="background:${heat(0)}"></i>持平</span><span><i style="background:${heat(0.15)}"></i>小赚</span><span><i style="background:${heat(0.5)}"></i>赚 0.5 以上</span></div></div>
    <div class="box"><h3>区域汇总</h3><table><tr><th>区域</th><th>占比</th><th>单票实收</th><th>单票成本</th><th>单票净利</th><th>净利</th></tr>${regs.map(r=>`<tr><td>${r.k}</td><td>${p1(r.n/S.n)}</td><td>${d3(r.inc/r.n)}</td><td>${d3(r.cost/r.n)}</td><td class="${cls(r.net)}">${f3(u(r))}</td><td class="${cls(r.net)}">${sg(r.net)}</td></tr>`).join('')}</table>
      <h3>盈利最多 / 亏损最多的省份</h3><table><tr><th>省份</th><th>票数</th><th>均重</th><th>单票净利</th><th>净利</th></tr>${[...posP.slice(0,5),...negP.slice(0,5)].map(p=>`<tr><td>${p.k}</td><td>${f0(p.n)}</td><td>${(p.wt/p.n).toFixed(2)}</td><td class="${cls(p.net)}">${f3(u(p))}</td><td class="${cls(p.net)}">${sg(p.net)}</td></tr>`).join('')}</table></div></div></section>`;
  // 五、流向 × 重量段
  const bcols=BANDS.map((x,i)=>i).filter(i=>bd[i].n/S.n>=0.003),rowsP=pv.filter(p=>p.n/S.n>=0.004);
  h+=`<section class="pg"><h2>五、流向 × 重量段<small>每格：单票净利（颜色）和票数；一眼看出哪个省的哪一段在亏</small></h2><div class="hint">只列票数占比 ≥ 0.4% 的省份和 ≥ 0.3% 的重量段；灰格 = 票数不足 20，不着色。</div>
    <div class="tw"><table class="heat"><tr><th></th>${bcols.map(i=>`<th>${BANDS[i][2]}kg</th>`).join('')}<th>合计</th></tr>${rowsP.map(p=>`<tr><td class="p">${p.k}</td>${bcols.map(i=>{const x=sum(p.rows.filter(r=>r.b===i));
      if(!x.n)return '<td></td>';const v=u(x);return x.n<20?`<td class="mut" style="background:var(--grid)">${x.n}</td>`:`<td style="background:${heat(v)}" data-t="${p.k} ${BANDS[i][2]}kg：${f0(x.n)} 票<br>实收 ${d3(x.inc/x.n)}，成本 ${d3(x.cost/x.n)}<br>单票 ${f3(v)}，净利 ${sg(x.net)}"><b>${f3(v).replace(/^\+/,'')}</b><br>${f0(x.n)}</td>`}).join('')}
      <td style="background:${heat(u(p))}"><b>${f3(u(p)).replace(/^\+/,'')}</b><br>${f0(p.n)}</td></tr>`).join('')}</table></div></section>`;
  // 六、趋势、调价、风险
  const loss=[];if(q)q.zones.forEach(z=>{const ps=z.provinces.map(short);z.ranges.filter(r=>r.hi<99).forEach(rg=>{const xs=sum(cur.filter(r=>ps.includes(r.prov)&&r.w>rg.lo+1e-9&&r.w<=rg.hi+1e-9));
    if(xs.n>=100&&xs.net<0){const need=(xs.cost-xs.inc)/xs.n+0.10;loss.push({z:z.name,rg,n:xs.n,v:u(xs),net:xs.net,need,gain:need*xs.n})}})});
  loss.sort((a,b)=>a.net-b.net);
  const dl=(D.daily||[]).map(([d,n,inc,cost])=>({d,n,inc,cost}));let tr=dl.map(x=>({...x,label:x.d,tick:x.d.slice(5)})),tname='每天';
  if(per.kind==='quarter'){const m=new Map;dl.forEach(x=>{const k=x.d.slice(0,7),o=m.get(k)||{n:0,inc:0,cost:0};o.n+=x.n;o.inc+=x.inc;o.cost+=x.cost;m.set(k,o)});tr=[...m].map(([k,o])=>({...o,label:k,tick:k}));tname='每月'}
  const risks=[tags.includes('drop')?`件量下滑：近 7 天日均 ${f0(sig.recent)} 票，前 23 天 ${f0(sig.before)} 票（${p1(sig.trend)}）。`:'',
    (sig.near15||0)>=0.05?`1.3~1.5kg 占 ${p1(sig.near15)}，越过 1.5kg 政策少返，成本会跳涨。`:'',D.type==='K2'?`月结垫资约 ${wan(S.inc/days*30)} 元/月，注意回款周期。`:'',
    Q.n&&Q.ok/Q.n<0.98?`报价核对有 ${f0(Q.n-Q.ok)} 票与系统报价不一致，差额 ${sg(Q.diff)} 元。`:''].filter(Boolean);
  h+=`<section class="pg"><h2>六、趋势、调价建议与风险</h2>
    <div class="box"><h3>${tname}票数与单票净利</h3><div class="hint">上：票数；下：单票净利（虚线 = 期间平均）</div>${trend(tr,u(S))}</div>
    <div class="box"><h3>调价建议（亏损的报价格子）</h3><div class="hint">票数 ≥ 100、单票亏损的分区 × 重量段；建议涨到「全成本 + 0.10」</div>
    ${loss.length?`<table><tr><th>分区</th><th>重量段</th><th>现价</th><th>票数</th><th>单票净利</th><th>净利</th><th>建议每票涨</th><th>调价后利润增加</th></tr>${loss.slice(0,10).map(x=>`<tr><td>${esc(x.z)}</td><td>${rangeLabel(x.rg.lo,x.rg.hi)}</td><td>${esc(x.rg.text)}</td><td>${f0(x.n)}</td><td class="neg">${f3(x.v)}</td><td class="neg">${sg(x.net)}</td><td>+${x.need.toFixed(2)}</td><td class="pos">${sg(x.gain)}</td></tr>`).join('')}</table>`:'<p class="mut">没有亏损的报价格子。</p>'}</div>
    <h3>风险提示</h3><ul class="say">${(risks.length?risks:['暂无明显风险。']).map(x=>`<li>${x}</li>`).join('')}</ul></section>`;
  h+=repriceSection(D,q);
  return `<div class="crp">${h}</div>`;
}
/* 七、调价空间（需要 RP 算法；独立打印页会一并加载 v34-reprice.js） */
function repriceSection(D,q){const R=root.RP,RD=D.reprice;if(!R||!RD||RD.error||!q)return '';const M=R.model(RD,q);if(!M)return '';
  const d=R.defaults(M),T=M.NET<0?0:0.05,rooms=R.TARGETS.map(([k,v])=>({k,v,...R.room(M,d.adj,v)})),bal=R.solve(M,T,'balance',d.adj,d.step,0.5,true),two=R.solve(M,T,'two',d.adj,d.step,0.5,true);
  if(!bal)return '';const ml=m=>m.slice(5)+' 月',f2=v=>Math.abs(v)<0.005?'+0.00':(v>=0?'+':'−')+Math.abs(v).toFixed(2);
  return `<section class="pg"><h2>七、调价空间<small>按最近 3 个月（${M.months.map(ml).join('、')}）的流向 × 重量段；只动${[...d.adj].map(esc).join('、')}；取整 ${d.step} 元，单格涨降 ≤ 0.5，稳健</small></h2>
   <table><tr><th>目标</th>${M.months.map(m=>`<th>按 ${ml(m)}结构</th>`).join('')}<th>3 个月最紧</th><th>结论</th></tr>${rooms.map(x=>`<tr><td>${x.k}（${f2(x.v)}）</td>${M.months.map(m=>`<td class="${x.byMonth[m]==null?'mut':x.byMonth[m]<=0?'pos':'neg'}">${x.byMonth[m]==null?'—':f3(x.byMonth[m])}</td>`).join('')}<td class="${x.worst<=0?'pos':'neg'}"><b>${f3(x.worst)}</b></td><td>${x.worst<=0?`通票最多降 ${Math.abs(x.worst).toFixed(2)} 元`:`通票至少涨 ${x.worst.toFixed(2)} 元`}</td></tr>`).join('')}</table>
   <h3>推荐方式：平衡（目标单票净利 ${f2(T)}）</h3><table><tr><th>方式</th>${Object.keys(bal.zd).map(z=>`<th>${esc(z)}</th>`).join('')}<th>客户平均每票</th><th>调后月净利</th>${M.NET<0?'<th>亏损减少</th>':''}</tr>
   ${[['平衡',bal],['一二区 + 三区两档',two]].map(([n,r])=>`<tr><td>${n}</td>${Object.keys(bal.zd).map(z=>`<td class="${(r.zd[z]||0)>0?'neg':'pos'}">${f2(r.zd[z]||0)}</td>`).join('')}<td><b>${f3(r.avgD)}</b></td><td class="${cls(r.net)}">${sg(r.net/M.days*30)}</td>${M.NET<0?`<td>${Math.round(r.lossCut*100)}%</td>`:''}</tr>`).join('')}</table>
   <ul class="say">${R.advice(M,rooms,bal,two).map(x=>`<li>${esc(x)}</li>`).join('')}</ul><div class="hint">逐格建议价、其他方式和手工调整在「客户报价」页的「调价预测」。</div></section>`}

/* Excel：摘要、省份 × 重量段、0.1kg、每日、报价格子 */
function sheets(D){const {cur,S,S0}=prepare(D),r4=v=>Math.round((v||0)*1e4)/1e4,r2=v=>Math.round((v||0)*100)/100;
  const line=x=>[x.n,r2(x.inc),r2(x.online),r2(x.op+x.pub),r2(x.cost),r2(x.gross),r2(x.net),x.inc?r4(x.gross/x.inc):'',x.inc?r4(x.net/x.inc):'',r4(x.inc/x.n),r4(x.cost/x.n),r4(x.net/x.n),r4(x.wt/x.n)];
  const H=['票数','收入','线上成本','线下成本','真实成本','毛利','净利','毛利率','净利率','单票实收','单票成本','单票净利','均重kg'];
  const out=[{name:'摘要',headers:['项目','期间'].concat(H),rows:[['本期',D.period.label].concat(line(S))].concat(S0?[['上期',D.period.prevLabel].concat(line(S0))]:[])}];
  out.push({name:'省份×重量段',headers:['省份','重量段'].concat(H),rows:by(cur,r=>r.prov+'|'+r.b).sort((a,b)=>b.n-a.n).map(x=>{const [p,b]=x.k.split('|');return [p,BANDS[+b][2]].concat(line(x))})});
  out.push({name:'每0.1kg',headers:['重量格(kg)'].concat(H),rows:by(cur,r=>r.w).sort((a,b)=>a.k-b.k).map(x=>[x.k].concat(line(x)))});
  out.push({name:'每日',headers:['日期','票数','收入','真实成本','净利','单票净利'],rows:(D.daily||[]).map(([d,n,inc,cost])=>[d,n,r2(inc),r2(cost),r2(inc-cost),n?r4((inc-cost)/n):''])});
  const q=((D.quote||{}).tables||[])[0];
  if(q)out.push({name:'报价格子',headers:['分区','重量段','报价','票数','单票实收','单票成本','单票净利','净利'],rows:q.zones.flatMap(z=>{const ps=z.provinces.map(short);return z.ranges.map(rg=>{const x=sum(cur.filter(r=>ps.includes(r.prov)&&r.w>rg.lo+1e-9&&r.w<=rg.hi+1e-9));
    return [z.name,rangeLabel(rg.lo,rg.hi),rg.text,x.n,x.n?r4(x.inc/x.n):'',x.n?r4(x.cost/x.n):'',x.n?r4(x.net/x.n):'',r2(x.net)]})})});
  return out}

/* 悬停提示（系统内与独立页都用） */
function bindTips(el){let tip=document.getElementById('crpTip');if(!tip){tip=document.createElement('div');tip.id='crpTip';tip.style.cssText='position:fixed;pointer-events:none;background:#fff;color:#1b2130;border:1px solid #e2e5eb;box-shadow:0 4px 14px rgba(0,0,0,.12);border-radius:8px;padding:7px 10px;font-size:12px;display:none;z-index:99;max-width:320px';document.body.append(tip)}
  el.querySelectorAll('[data-t]').forEach(e=>{e.addEventListener('mousemove',ev=>{tip.innerHTML=e.dataset.t;tip.style.display='block';tip.style.left=Math.min(ev.clientX+14,innerWidth-330)+'px';tip.style.top=(ev.clientY+14)+'px'});e.addEventListener('mouseleave',()=>tip.style.display='none')})}
function ensureCss(){if(!document.getElementById('crpCss')){const s=document.createElement('style');s.id='crpCss';s.textContent=CSS;document.head.append(s)}}

/* ---------- 类型汇总报告 ---------- */
function typeRows(D){const I=Object.fromEntries(D.cols.map((k,i)=>[k,i]));
  return D.rows.map(a=>{const r={cur:!!a[I.cur],l1:a[I.l1],type:a[I.type],prov:short(a[I.prov]),w:a[I.w],n:a[I.n],inc:a[I.inc],base:a[I.online],bb:0,zc:0,pol:0,op:a[I.op],pub:a[I.pub],wt:a[I.wt]};
    r.online=r.base;r.cost=r.online+r.op+r.pub;r.gross=r.inc-r.online;r.net=r.inc-r.cost;r.b=bandOf(r.w);r.key=r.type==='DW'&&D.type==='ALL'?r.l1+'（得物）':r.type==='ZL'&&D.type==='ALL'?r.l1+'（直链）':r.l1;return r})}
function typeCustomers(D){const rows=typeRows(D),cur=rows.filter(r=>r.cur),prev=rows.filter(r=>!r.cur);
  return {rows,cur,prev,cust:by(cur,r=>r.key).map(c=>({...c,type:c.rows[0].type,l1:c.rows[0].l1,prev:sum(prev.filter(r=>r.key===c.k))})).sort((a,b)=>b.net-a.net)}}
function mini(items,lab,tot,mxu){return items.map(x=>{const v=x.net/x.n,w=Math.min(50,Math.abs(v)/mxu*50);return `<div class="mb"><span>${lab(x)}</span><span class="s">${p1(x.n/tot)}</span><span class="b"><i style="${v>=0?`left:50%;width:${w}%;background:var(--pos)`:`right:50%;width:${w}%;background:var(--neg)`}"></i></span><span class="v ${cls(x.net)}">${sg(x.net)}</span></div>`}).join('')}
function bubble(cs,days){if(!cs.length)return '';const W=1000,H=320,x0=56,lx=v=>Math.log10(Math.max(v,1)),xmin=lx(10),xmax=lx(Math.max(...cs.map(c=>c.n/days))*1.3),uu=c=>c.net/c.n,
  ymax=Math.min(1.5,Math.max(0.2,...cs.map(uu))),ymin=Math.max(-1.5,Math.min(-0.2,...cs.map(uu))),cx=v=>x0+(lx(v)-xmin)/((xmax-xmin)||1)*(W-x0-20),cy=v=>14+(ymax-Math.max(ymin,Math.min(ymax,v)))/(ymax-ymin)*(H-48),mx=Math.max(...cs.map(c=>Math.abs(c.net)))||1,rad=c=>4+Math.sqrt(Math.abs(c.net)/mx)*24;
  let g=`<rect x="${x0}" y="${cy(0)}" width="${W-x0-20}" height="${H-34-cy(0)}" fill="var(--negbg)" opacity=".6"/><line class="t0" x1="${x0}" x2="${W-20}" y1="${cy(0)}" y2="${cy(0)}"/>`;
  [30,100,300,1000,3000,10000].forEach(v=>lx(v)<xmax&&lx(v)>xmin&&(g+=`<text x="${cx(v)}" y="${H-18}" text-anchor="middle">${f0(v)}</text>`));[ymin,0,ymax].forEach(v=>g+=`<text x="${x0-6}" y="${cy(v)+4}" text-anchor="end">${v.toFixed(2)}</text>`);
  g+=`<text x="${W-20}" y="${H-2}" text-anchor="end">日均票数（对数）→</text><text x="${x0}" y="10">单票净利</text>`;
  cs.slice().sort((a,b)=>Math.abs(b.net)-Math.abs(a.net)).forEach(c=>g+=`<circle data-t="<b>${esc(c.k)}</b><br>日均 ${f0(c.n/days)} 票，单票 ${f3(uu(c))}<br>净利 ${sg(c.net)}" cx="${cx(c.n/days)}" cy="${cy(uu(c))}" r="${rad(c)}" fill="${c.net>=0?'var(--pos)':'var(--neg)'}" fill-opacity=".5" stroke="var(--card)" stroke-width="2"/>`);
  cs.filter(c=>Math.abs(c.net)>mx*0.15).forEach(c=>g+=`<text x="${cx(c.n/days)}" y="${cy(uu(c))-rad(c)-3}" text-anchor="middle">${esc(c.k)}</text>`);
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="客户四象限">${g}</svg>`}
function typeHtml(D,opt={}){const {cur,prev,cust}=typeCustomers(D),S1=sum(cur),S0=sum(prev),per=D.period,days=D.days||1,pdays=D.prevDays||1,loss=cust.filter(c=>c.net<0),isAll=D.type==='ALL',L=D.typeLabel;
  const pv=by(cur,r=>r.prov).sort((a,b)=>b.n-a.n),bd=BANDS.map((x,i)=>({k:i,l:x[2],...sum(cur.filter(r=>r.b===i))}));
  const posP=pv.filter(p=>p.net>0).sort((a,b)=>b.net-a.net),negP=pv.filter(p=>p.net<0).sort((a,b)=>a.net-b.net),nm=xs=>xs.slice(0,3).map(p=>`${p.k}（${sg(p.net)}）`).join('、');
  const say=[`${esc(per.label)} ${cust.length} 个${isAll?'结算对象':D.type==='ZL'?'项目':'客户'}，净利 <b>${sg(S1.net)}</b> 元，净利率 <b>${pr(S1.net,S1.inc)}</b>，单票 ${f3(u(S1))}${S0.n?`；比上期${u(S1)>=u(S0)?'提高':'下降'} ${Math.abs(u(S1)-u(S0)).toFixed(3)} 元/票`:''}。`,
    `贡献最大：${cust.slice(0,3).map(c=>`${esc(c.k)}（${sg(c.net)}）`).join('、')}；${loss.length?`${loss.length} 个亏损，合计 ${sg(sum(loss).net)}，最大是 ${esc(loss[loss.length-1].k)}（${sg(loss[loss.length-1].net)}）。`:'没有亏损。'}`,
    `赚在 ${nm(posP)||'—'}；亏在 ${nm(negP)||'—'}。`];
  if(D.type==='K2')say.push(`K2 月结：网点每月先垫资约 <b>${wan(S1.inc/days*30)}</b> 元。`);
  const costs=(D.items||[]).filter(x=>x.mode==='ticket'&&(!x.end||x.end>=per.from.slice(0,7))&&(!x.start||x.start<=per.to.slice(0,7))).map(x=>`${esc(x.name.replace(/（.*$/,''))} ${(+x.amount).toFixed(2)}`);
  const kp=(l,v,s,c='')=>`<div class="kpi"><span>${l}</span><b class="${c}">${v}</b><i>${s}</i></div>`;
  let h=`<section class="pg"><div class="sub">瑞安二部 · 客户利润分析报告 · 类型汇总</div><h1>${esc(L)}</h1><div class="meta"><span>期间 <b>${esc(per.from)} ~ ${esc(per.to)}</b>（${esc(per.label)}，数据 ${days} 天；对比 ${esc(per.prevLabel)}）</span><span>${zlNote(D)}</span></div>
   <div class="kpis">${kp(D.type==='ZL'?'项目数 / 亏损':'客户数 / 亏损',`${cust.length} / ${loss.length}`,`亏损合计 ${sg(sum(loss).net)}`)}${kp('票数',f0(S1.n),`日均 ${f0(S1.n/days)}${S0.n?`，较上期 ${(S1.n/days-S0.n/pdays>=0?'+':'−')+f0(Math.abs(S1.n/days-S0.n/pdays))}/天`:''}`)}
    ${kp('毛利 / 毛利率',wan(S1.gross),`毛利率 <b>${pr(S1.gross,S1.inc)}</b>`,cls(S1.gross))}${kp('净利 / 净利率',wan(S1.net),`净利率 <b>${pr(S1.net,S1.inc)}</b> · 单票 ${f3(u(S1))}`,cls(S1.net))}</div>
   <ul class="say">${say.map(x=>`<li>${x}</li>`).join('')}</ul>
   <div class="caveat">口径同单客户报告：线上成本 = 出港账单中转派费 + 面单 + 包月费 + 面单政策；线下成本：${costs.join('、')||'未设置'} 元/票。客户类型按名称和结算对象类型自动判断（可在客户报告里手工改）；得物直联分润件单独成一类。${isAll||D.type==='ZL'?'直链分润件（集团直链件、散件直链件）按项目列出：收入 = 门户对总结算明细 / 成本直链账单的网点结算金额（已结算用实际，未结算用预估，查不到的按平均估算），下级网点揽的件金额转给下级网点，不计取件外包。':''}</div></section>`;
  if(isAll){const ts=Object.keys(D.types).map(k=>({k,...sum(cur.filter(r=>r.type===k)),c:new Set(cur.filter(r=>r.type===k).map(r=>r.key)).size})).filter(x=>x.n);
    h+=`<section class="pg"><h2>各类型汇总</h2><table><tr><th>类型</th><th>客户数</th><th>票数</th><th>占比</th><th>单票实收</th><th>单票成本</th><th>单票净利</th><th>毛利率</th><th>净利率</th><th>净利</th><th>利润占比</th></tr>${ts.map(x=>`<tr><td>${esc(D.types[x.k])}</td><td>${x.c}</td><td>${f0(x.n)}</td><td>${p1(x.n/S1.n)}</td><td>${d3(x.inc/x.n)}</td><td>${d3(x.cost/x.n)}</td><td class="${cls(x.net)}">${f3(u(x))}</td><td>${pr(x.gross,x.inc)}</td><td class="${cls(x.net)}">${pr(x.net,x.inc)}</td><td class="${cls(x.net)}">${sg(x.net)}</td><td>${S1.net?p1(x.net/S1.net):'—'}</td></tr>`).join('')}
     <tr><td><b>合计</b></td><td>${cust.length}</td><td>${f0(S1.n)}</td><td>100%</td><td>${d3(S1.inc/S1.n)}</td><td>${d3(S1.cost/S1.n)}</td><td class="${cls(S1.net)}">${f3(u(S1))}</td><td>${pr(S1.gross,S1.inc)}</td><td class="${cls(S1.net)}">${pr(S1.net,S1.inc)}</td><td class="${cls(S1.net)}">${sg(S1.net)}</td><td>100%</td></tr></table></section>`}
  const shown=isAll?cust.filter((c,i)=>i<50||c.net<0):cust,rest=cust.length-shown.length;
  h+=`<section class="pg"><h2>一、${D.type==='ZL'?'项目':'客户'}排行<small>按净利从高到低；红底 = 亏损${isAll?'；列前 50 名和全部亏损客户，其余见 Excel':''}</small></h2><table class="rank"><tr><th>#</th><th>客户</th>${isAll?'<th>类型</th>':''}<th>日均</th><th>均重</th><th>实收</th><th>成本</th><th>单票净利</th><th>净利率</th><th>净利</th><th>较上期</th><th>主要流向</th><th>主要重量段</th></tr>
   ${shown.map(c=>{const i=cust.indexOf(c),tp=by(c.rows,r=>r.prov).sort((a,b)=>b.n-a.n).slice(0,2).map(p=>`${p.k} ${p1(p.n/c.n)}`).join('、'),bb=by(c.rows,r=>r.b).sort((a,b)=>b.n-a.n)[0];
     return `<tr class="${c.net<0?'lossrow':''}"><td>${i+1}</td><td>${esc(c.k)}</td>${isAll?`<td class="mut">${esc(c.type)}</td>`:''}<td>${f0(c.n/days)}</td><td>${(c.wt/c.n).toFixed(2)}</td><td>${d3(c.inc/c.n)}</td><td>${d3(c.cost/c.n)}</td><td class="${cls(c.net)}">${f3(u(c))}</td><td>${pr(c.net,c.inc)}</td><td class="${cls(c.net)}"><b>${sg(c.net)}</b></td><td class="${cls(c.net-c.prev.net)}">${c.prev.n?sg(c.net-c.prev.net):'新'}</td><td class="mut">${tp}</td><td class="mut">${BANDS[bb.k][2]}kg ${p1(bb.n/c.n)}</td></tr>`}).join('')}</table>${rest?`<div class="hint">其余 ${rest} 个盈利客户见 Excel。</div>`:''}</section>`;
  const hist=by(cur,r=>r.w).sort((a,b)=>a.k-b.k),mxB=Math.max(...bd.map(x=>Math.abs(x.net)));
  h+=`<section class="pg"><h2>二、客户四象限<small>横轴日均票数，纵轴单票净利，点大小 = 净利</small></h2>${bubble(cust,days)}</section>
   <section class="pg"><h2>三、重量段<small>该类型合计</small></h2><div class="box"><h3>每 0.1kg 票数</h3>${histo(hist,S1.n,r=>r.n/S1.n,'n')}</div><div class="box"><h3>每 0.1kg 单票净利</h3>${histo(hist,S1.n,r=>r.n>=30?u(r):null,'u')}</div>
    <table><tr><th>重量段</th><th>票数</th><th>占比</th><th>单票实收</th><th>单票成本</th><th>单票净利</th><th>净利</th><th>利润贡献</th></tr>${bd.filter(b=>b.n).map(b=>`<tr><td>${b.l}kg</td><td>${f0(b.n)}</td><td>${p1(b.n/S1.n)}</td><td>${d3(b.inc/b.n)}</td><td>${d3(b.cost/b.n)}</td><td class="${cls(b.net)}">${f3(u(b))}</td><td class="${cls(b.net)}">${sg(b.net)}</td><td>${barCell(b.net,mxB)}</td></tr>`).join('')}</table></section>`;
  const regs=by(cur,r=>REG[r.prov]||'其他').sort((a,b)=>b.n-a.n),map=opt.map==='geo'&&root.CReportGeo?root.CReportGeo(pv,S1.n,heat):tileMap(pv,S1.n);
  h+=`<section class="pg"><h2>四、流向<small>颜色 = 单票净利，数字 = 票数占比</small></h2><div class="g2"><div class="box">${map}</div><div class="box"><h3>区域汇总</h3><table><tr><th>区域</th><th>占比</th><th>单票净利</th><th>净利</th></tr>${regs.map(r=>`<tr><td>${r.k}</td><td>${p1(r.n/S1.n)}</td><td class="${cls(r.net)}">${f3(u(r))}</td><td class="${cls(r.net)}">${sg(r.net)}</td></tr>`).join('')}</table>
    <h3>盈利 / 亏损最多的省份</h3><table><tr><th>省份</th><th>票数</th><th>单票净利</th><th>净利</th></tr>${[...posP.slice(0,5),...negP.slice(0,5)].map(p=>`<tr><td>${p.k}</td><td>${f0(p.n)}</td><td class="${cls(p.net)}">${f3(u(p))}</td><td class="${cls(p.net)}">${sg(p.net)}</td></tr>`).join('')}</table></div></div></section>`;
  const bcols=BANDS.map((x,i)=>i).filter(i=>bd[i].n/S1.n>=0.003),rowsP=pv.filter(p=>p.n/S1.n>=0.004);
  h+=`<section class="pg"><h2>五、流向 × 重量段<small>每格：单票净利（颜色）和票数；灰格 = 票数不足 20</small></h2><div class="tw"><table class="heat"><tr><th></th>${bcols.map(i=>`<th>${BANDS[i][2]}kg</th>`).join('')}<th>合计</th></tr>${rowsP.map(p=>`<tr><td class="p">${p.k}</td>${bcols.map(i=>{const x=sum(p.rows.filter(r=>r.b===i));if(!x.n)return '<td></td>';const v=u(x);
     return x.n<20?`<td class="mut" style="background:var(--grid)">${x.n}</td>`:`<td style="background:${heat(v)}" data-t="${p.k} ${BANDS[i][2]}kg：${f0(x.n)} 票，单票 ${f3(v)}，净利 ${sg(x.net)}"><b>${f3(v).replace(/^\+/,'')}</b><br>${f0(x.n)}</td>`}).join('')}<td style="background:${heat(u(p))}"><b>${f3(u(p)).replace(/^\+/,'')}</b><br>${f0(p.n)}</td></tr>`).join('')}</table></div></section>`;
  const big=mainMembers(cust,days);
  h+=`<section class="pg"><h2>六、主要客户<small>月票数 ≥ 3,000 或月净利绝对值 ≥ 2,000 元的 ${big.length} 个；左 = 票数最多的流向，右 = 重量段；条 = 单票净利，数字 = 净利</small></h2><div class="cc-grid">${big.map(c=>{const pvs=by(c.rows,r=>r.prov),p5=pvs.slice().sort((a,b)=>b.n-a.n).slice(0,5),bs=by(c.rows,r=>r.b).sort((a,b)=>a.k-b.k).filter(b=>b.n/c.n>=0.005),mxu=Math.max(0.3,...[...p5,...bs].map(x=>Math.abs(x.net/x.n)));
    const neg=pvs.filter(p=>p.net<0).sort((a,b)=>a.net-b.net).slice(0,3),pos=pvs.filter(p=>p.net>0).sort((a,b)=>b.net-a.net).slice(0,3);
    return `<div class="cc ${c.net<0?'loss':''}"><h4><span>${esc(c.k)}</span><em>日均 ${f0(c.n/days)} · 均重 ${(c.wt/c.n).toFixed(2)}kg</em></h4><div class="km"><div><span>净利</span><b class="${cls(c.net)}">${sg(c.net)}</b></div><div><span>净利率</span><b>${pr(c.net,c.inc)}</b></div><div><span>实收/成本</span><b>${d3(c.inc/c.n)}</b>/${d3(c.cost/c.n)}</div><div><span>较上期</span><b class="${cls(c.net-c.prev.net)}">${c.prev.n?sg(c.net-c.prev.net):'新'}</b></div></div>
     <div class="two"><div><h5>主要流向</h5>${mini(p5,x=>x.k,c.n,mxu)}</div><div><h5>重量段</h5>${mini(bs,x=>BANDS[x.k][2],c.n,mxu)}</div></div><p class="why">${c.net>=0?`赚在 ${pos.map(p=>`${p.k}（${sg(p.net)}）`).join('、')||'—'}`:`单票实收比成本低 ${Math.abs(u(c)).toFixed(3)}，亏在 ${neg.map(p=>`${p.k}（${sg(p.net)}）`).join('、')||'—'}`}。</p></div>`}).join('')}</div></section>`;
  return `<div class="crp">${h}</div>`}
function zlNote(D){if(D.type!=='ALL'&&D.type!=='ZL')return '不含集团直链件、散件直链件';const z=D.zl||{},s=z.sync;
  return `含直链分润件${s?.finished?`（直链结算同步 ${esc(String(s.finished).slice(0,10))}`:'（直链结算尚未同步，按平均估算'}${z.transfer?`；转下级网点 ${f0(z.transfer)} 元`:''}${z.est?`；估算 ${f0(z.est)} 票`:''}）`}
function mainMembers(cust,days){const k=30/(days||30);return cust.filter(c=>c.n*k>=3000||Math.abs(c.net*k)>=2000)}
/* 合并 PDF 附录顺序：亏损客户在前（亏得多的先），再按净利从高到低；scope = main（主要客户）或 all */
function attachList(D,scope){const {cust}=typeCustomers(D),xs=(scope==='all'?cust:mainMembers(cust,D.days)).filter(c=>c.type!=='ZL'&&(c.type!=='DW'||D.type==='DW'));
  return [...xs.filter(c=>c.net<0).sort((a,b)=>a.net-b.net),...xs.filter(c=>c.net>=0)].map(c=>c.l1)}
function typeSheets(D){const {cur,cust}=typeCustomers(D),r4=v=>Math.round((v||0)*1e4)/1e4,r2=v=>Math.round((v||0)*100)/100;
  const line=x=>[x.n,r2(x.inc),r2(x.online),r2(x.op+x.pub),r2(x.cost),r2(x.gross),r2(x.net),x.inc?r4(x.gross/x.inc):'',x.inc?r4(x.net/x.inc):'',r4(x.inc/x.n),r4(x.cost/x.n),r4(x.net/x.n),r4(x.wt/x.n)];
  const H=['票数','收入','线上成本','线下成本','真实成本','毛利','净利','毛利率','净利率','单票实收','单票成本','单票净利','均重kg'];
  return [{name:'客户排行',headers:['客户','类型','较上期净利'].concat(H),rows:cust.map(c=>[c.k,c.type,c.prev.n?r2(c.net-c.prev.net):''].concat(line(c)))},
    {name:'客户×省份×重量段',headers:['客户','类型','省份','重量段'].concat(H),rows:by(cur,r=>r.key+'|'+r.prov+'|'+r.b).map(x=>{const r=x.rows[0];return [r.key,r.type,r.prov,BANDS[r.b][2]].concat(line(x))})},
    {name:'省份×重量段',headers:['省份','重量段'].concat(H),rows:by(cur,r=>r.prov+'|'+r.b).sort((a,b)=>b.n-a.n).map(x=>[x.rows[0].prov,BANDS[x.rows[0].b][2]].concat(line(x)))},
    {name:'每日',headers:['日期','票数','收入','真实成本','净利','单票净利'],rows:(D.daily||[]).map(([d,n,inc,cost])=>[d,n,r2(inc),r2(cost),r2(inc-cost),n?r4((inc-cost)/n):''])}]}

root.CReport={html,sheets,typeHtml,typeSheets,attachList,bindTips,ensureCss,BANDS,short,parts:{heat,barCell,waterfall,histo,tileMap,trend,bandOf,sum,by,REG,CSS:()=>CSS}};
})(typeof window!=='undefined'?window:globalThis);

;
// v34-creportpage.js
/* 「客户报告」页：选客户、期间（按天 / 按月 / 按季度）、流向图样式；预览、导出 PDF（服务端 Chrome）、打印、导出 Excel、改客户类型。 */
const CR={mode:'cust',type:'K2',attach:'main',tdata:null,ttypes:{K1:'K1 预付款充值客户',K2:'K2 月结客户',CK:'CK 窗口客户',OT:'其他直营客户',SM:'业务员',DW:'直联分润件（得物）',ZL:'直链分润件（按项目）',A:'承包区',XS:'其他下级网点'},status:null,list:null,listKey:null,l1:'',kind:'month',month:'',quarter:'',from:'',to:'',map:'tile',data:null,loading:false,error:null,seq:0,pdfBusy:false};
function crMonths(){const s=CR.status;if(!s?.from)return [];const out=[];let [y,m]=s.from.slice(0,7).split('-').map(Number);const [ey,em]=s.to.slice(0,7).split('-').map(Number);
  while(y<ey||(y===ey&&m<=em)){out.push(`${y}-${String(m).padStart(2,'0')}`);m++;if(m>12){m=1;y++}}return out.reverse()}
function crQuarters(){return [...new Set(crMonths().map(m=>`${m.slice(0,4)}-Q${Math.ceil(+m.slice(5)/3)}`))]}
function crPer(){const r={kind:CR.kind};if(CR.kind==='month')r.month=CR.month;else if(CR.kind==='quarter')r.quarter=CR.quarter;else{r.from=CR.from;r.to=CR.to}return r}
function crReq(){const r={l1:CR.l1,kind:CR.kind};if(CR.kind==='month')r.month=CR.month;else if(CR.kind==='quarter')r.quarter=CR.quarter;else{r.from=CR.from;r.to=CR.to}return r}
function crRange(){if(CR.kind==='month'){const [y,m]=CR.month.split('-').map(Number);return [CR.month+'-01',`${CR.month}-${String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0')}`]}
  if(CR.kind==='quarter'){const y=+CR.quarter.slice(0,4),q=+CR.quarter.slice(-1);return [`${y}-${String(3*q-2).padStart(2,'0')}-01`,`${y}-${String(3*q).padStart(2,'0')}-${String(new Date(Date.UTC(y,3*q,0)).getUTCDate()).padStart(2,'0')}`]}
  return [CR.from,CR.to]}
async function crInit(){CR.loading=true;render();try{CR.status=await api('profit/status');if(!CR.status.days)throw Error('尚无盈亏数据，请先同步盈亏明细');
    const ms=crMonths(),last=CR.status.to,full=ms.find(m=>{const [y,mo]=m.split('-').map(Number);return `${m}-${String(new Date(Date.UTC(y,mo,0)).getUTCDate()).padStart(2,'0')}`<=last});
    CR.month=CR.month||full||ms[0];CR.quarter=CR.quarter||`${CR.month.slice(0,4)}-Q${Math.ceil(+CR.month.slice(5)/3)}`;CR.to=CR.to||last;CR.from=CR.from||last.slice(0,8)+'01';await crList()}
  catch(e){CR.error=e.message}finally{CR.loading=false;render()}}
async function crList(){const [a,b]=crRange(),key=a+b;if(CR.listKey===key)return;CR.listKey=key;
  try{const d=await api('profit/customers',{from:a,to:b,biz:'nodirect'}),I=Object.fromEntries(d.cols.map((k,i)=>[k,i])),m=new Map;
    d.rows.forEach(r=>{const k=r[I.l1];if(!k||k==='-')return;const o=m.get(k)||{name:k,n:0,t:r[I.t]};o.n+=r[I.n];m.set(k,o)});CR.list=[...m.values()].sort((x,y)=>y.n-x.n)}catch(e){CR.list=[];toast(e.message)}}
/* 客户搜索下拉：与成本分析的客户搜索同一套交互（输入即筛选、高亮、↑↓ 选择、回车 / 点击即生成） */
let crIdx=-1,crMatches=[];
function crTag(x){const n=x.name.toUpperCase();return n.includes('CK')?'窗口客户':n.startsWith('K1')?'K1 预付款':n.startsWith('K2')?'K2 月结':x.t==='业务员'?'业务员':x.t==='下级网点'?'下级网点':'直营'}
function crComboClose(){const l=$('#crList'),i=$('#crSearch');if(l)l.hidden=true;if(i){i.setAttribute('aria-expanded','false');i.removeAttribute('aria-activedescendant')}}
function crComboRender(reset=true){const input=$('#crSearch'),list=$('#crList');if(!input||!list)return;const q=input.value.trim().toLocaleLowerCase();
  const all=(CR.list||[]).filter(x=>x.name.toLocaleLowerCase().includes(q));crMatches=all.slice(0,12);if(reset)crIdx=-1;
  const mark=n=>{const i=n.toLocaleLowerCase().indexOf(q);return q&&i>=0?esc(n.slice(0,i))+'<mark>'+esc(n.slice(i,i+q.length))+'</mark>'+esc(n.slice(i+q.length)):esc(n)};
  list.innerHTML=!CR.list?'<div class="more-hint">正在读取客户…</div>':crMatches.map((x,i)=>`<div class="opt ${i===crIdx?'active':''}" id="cr-option-${i}" role="option" aria-selected="${i===crIdx}" data-crpick="${esc(x.name)}"><span class="nm" title="${esc(x.name)}">${mark(x.name)}</span><span class="meta num">${int(x.n)}票</span><span class="tag">${esc(crTag(x))}</span></div>`).join('')
    +(all.length>12?`<div class="more-hint">还有 ${all.length-12} 个，继续输入缩小范围</div>`:!all.length?'<div class="more-hint">这个期间没有匹配的客户</div>':'');
  list.hidden=false;input.setAttribute('aria-expanded','true');if(crIdx>=0){input.setAttribute('aria-activedescendant','cr-option-'+crIdx);list.children[crIdx]?.scrollIntoView({block:'nearest'})}else input.removeAttribute('aria-activedescendant')}
function crPick(name){CR.l1=name;crComboClose();CR.data=null;crLoad()}
document.addEventListener('input',e=>{if(e.target.id==='crSearch')crComboRender()});
document.addEventListener('focusin',e=>{if(e.target.id==='crSearch')crComboRender()});
document.addEventListener('mousedown',e=>{if(e.target.closest('[data-crpick]'))e.preventDefault()});
document.addEventListener('click',e=>{const row=e.target.closest('[data-crpick]');if(row){crPick(row.dataset.crpick);return}if(!e.target.closest('.combo'))crComboClose()});
document.addEventListener('keydown',e=>{if(e.target.id!=='crSearch')return;if(e.key==='Escape'){crComboClose();return}
  if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();if($('#crList').hidden)crComboRender();crIdx=Math.max(0,Math.min(crMatches.length-1,crIdx+(e.key==='ArrowDown'?1:-1)));crComboRender(false)}
  if(e.key==='Enter'){e.preventDefault();const c=crMatches[crIdx]||crMatches.find(c=>c.name===e.target.value.trim())||(crMatches.length===1?crMatches[0]:null);if(c)crPick(c.name)}});
async function crLoad(){if(CR.mode==='type')return crLoadType();if(!CR.l1){toast('请先在客户搜索框里选择客户');$('#crSearch')?.focus();return}const g=++CR.seq;CR.loading=true;CR.error=null;render();
  try{const d=await api('creport/report',crReq());if(g!==CR.seq)return;CR.data=d}catch(e){if(g===CR.seq){CR.error=e.message;CR.data=null}}finally{if(g===CR.seq){CR.loading=false;render()}}}
async function crLoadType(){const g=++CR.seq;CR.loading=true;CR.error=null;render();
  try{const d=await api('creport/typereport',{...crPer(),type:CR.type});if(g!==CR.seq)return;CR.tdata=d;CR.ttypes=d.types}catch(e){if(g===CR.seq){CR.error=e.message;CR.tdata=null}}finally{if(g===CR.seq){CR.loading=false;render()}}}
/* 类型汇总（可附单客户报告）：服务器后台生成一份 PDF，轮询进度 */
async function crBatch(){if(!CR.tdata||CR.pdfBusy)return;CR.pdfBusy=true;CR.pdfT0=Date.now();CR.prog=null;render();crPdfTimer=setInterval(crPdfTick,500);
  try{const {job}=await api('creport/batch',{...crPer(),type:CR.type,map:CR.map,attach:CR.attach==='none'?'':CR.attach});
    for(;;){await new Promise(r=>setTimeout(r,1500));const s=await api('creport/job',{job});CR.prog=s;crPdfTick();if(s.state==='error')throw Error(s.error||'生成 PDF 失败');if(s.state==='done')break}
    const res=await fetch('/api/v2/creport/jobfile',{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':st.token},body:JSON.stringify({job})});if(!res.ok)throw Error((await res.json()).error||'下载失败');
    const url=URL.createObjectURL(await res.blob()),a=document.createElement('a');a.href=url;a.download=`客户利润分析报告-${CR.tdata.typeLabel.replace(/（.*$/,'')}-${CR.tdata.period.label}.pdf`;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove()},1000);
    toast(`PDF 已生成，用时 ${Math.round((Date.now()-CR.pdfT0)/1000)} 秒`)}
  catch(e){toast(e.message)}finally{clearInterval(crPdfTimer);CR.pdfBusy=false;CR.prog=null;render()}}
function crGeo(){if(window.CReportGeo)return Promise.resolve();return new Promise((ok,no)=>{const s=document.createElement('script');s.src='/v34-chinamap.js?v='+(st.meta?.version||'');s.onload=ok;s.onerror=()=>no(Error('地图数据读取失败'));document.head.append(s)})}
let crPdfTimer=null;
function crPdfTick(){const el=$('#crPdfProg');if(!el||!CR.pdfBusy)return;const s=Math.round((Date.now()-CR.pdfT0)/1000),p=CR.prog;el.querySelector('b').textContent=s+' 秒';
  if(p&&p.total){el.querySelector('em').textContent=`，已读取 ${Math.min(p.done,p.total)} / ${p.total} 个客户的报告`;el.querySelector('i').style.width=Math.min(95,(p.done+1)/(p.total+1)*100)+'%'}
  else el.querySelector('i').style.width=Math.min(95,s/(CR.pdfEta||20)*100)+'%'}
async function crPdf(){if(!CR.data||CR.pdfBusy)return;CR.pdfBusy=true;CR.pdfT0=Date.now();render();crPdfTimer=setInterval(crPdfTick,500);
  try{const res=await fetch('/api/v2/creport/pdf',{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':st.token},body:JSON.stringify({...crReq(),map:CR.map})});
    if(!res.ok)throw Error((await res.json()).error||'生成 PDF 失败');const url=URL.createObjectURL(await res.blob()),a=document.createElement('a');a.href=url;a.download=`客户利润分析报告-${CR.data.name}-${CR.data.period.label}.pdf`;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove()},1000);
    CR.pdfEta=Math.max(8,Math.round((Date.now()-CR.pdfT0)/1000));toast(`PDF 已生成，用时 ${CR.pdfEta} 秒`)}
  catch(e){toast(e.message)}finally{clearInterval(crPdfTimer);CR.pdfBusy=false;render()}}
function crPrintUrl(){const q=CR.mode==='type'?new URLSearchParams({...crPer(),mode:'type',type:CR.type,map:CR.map,...(CR.attach==='none'?{}:{attach:CR.attach})}):new URLSearchParams({...crReq(),map:CR.map});return '/creport.html?'+q}
function renderCReport(){
  if(!CR.status&&!CR.loading&&!CR.error){crInit();return}
  const ms=crMonths(),qs=crQuarters(),types=Object.fromEntries(Object.entries(CR.data?.types||{K1:'K1 预付款充值客户',K2:'K2 月结客户',CK:'CK 窗口客户',OT:'其他直营客户',SM:'业务员',A:'承包区',XS:'其他下级网点',NO:'无对象'}).filter(([k])=>k!=='DW'&&k!=='ZL'));
  const isType=CR.mode==='type',has=isType?CR.tdata:CR.data;
  const per=CR.kind==='month'?`<select id="crMonth" class="btn" aria-label="月份">${ms.map(m=>opt(m,m===CR.month,m.replace('-',' 年 ')+' 月')).join('')}</select>`
    :CR.kind==='quarter'?`<select id="crQuarter" class="btn" aria-label="季度">${qs.map(q=>opt(q,q===CR.quarter,q.replace('-Q',' 年第 ')+' 季度')).join('')}</select>`
    :`<input id="crFrom" class="btn" type="date" value="${esc(CR.from)}" aria-label="开始日期"> 至 <input id="crTo" class="btn" type="date" value="${esc(CR.to)}" aria-label="结束日期">`;
  const pick=isType?`<div class="field"><span class="lab">类型</span><select id="crTypeSel" class="btn">${opt('ALL',CR.type==='ALL','全网点（全部类型）')}${Object.entries(CR.ttypes).map(([k,v])=>opt(k,k===CR.type,v)).join('')}</select></div>
    <div class="field"><span class="lab">导出 PDF 时附单客户报告</span><select id="crAttach" class="btn">${[['none','不附'],['main','主要客户（月票 ≥ 3,000 或月净利 ≥ ±2,000）'],['all','全部客户']].map(([k,v])=>opt(k,k===CR.attach,v)).join('')}</select></div>`:'';
  const head=`<section class="panel"><div class="panel-head"><h2>客户利润分析报告</h2><div class="seg">${[['cust','按客户'],['type','按类型']].map(([k,v])=>`<button data-crmode="${k}" aria-pressed="${CR.mode===k}">${v}</button>`).join('')}</div><span class="hint">${isType?'一类客户的汇总：排行、四象限、重量段、流向、主要客户；可附每个客户的单客户报告合成一份 PDF':'单个客户的价格、成本结构、重量段、流向和调价建议，并与上一期对比'}</span></div>
   <div class="cr-bar">${isType?pick:''}<div class="field cr-cust" ${isType?'hidden':''}><span class="lab">客户${CR.l1?`：<b>${esc(CR.l1)}</b>`:''}</span><div class="combo"><input id="crSearch" class="search" aria-label="搜索客户" role="combobox" aria-expanded="false" aria-controls="crList" aria-autocomplete="list" placeholder="${CR.l1?'换一个客户':'搜索客户'}（共 ${int((CR.list||[]).length)} 个，选中即生成）" autocomplete="off"><div id="crList" class="combo-list" role="listbox" hidden></div></div></div>
    <span class="seg">${[['day','按天'],['month','按月'],['quarter','按季度']].map(([k,v])=>`<button data-crkind="${k}" aria-pressed="${CR.kind===k}">${v}</button>`).join('')}</span>${per}
    <label>流向图 <select id="crMap" class="btn"><option value="tile" ${CR.map==='tile'?'selected':''}>省份方块图</option><option value="geo" ${CR.map==='geo'?'selected':''}>真实地图轮廓</option></select></label>
    ${btn(CR.loading?'正在生成…':'生成报告','data-crgen'+(CR.loading?' disabled':''))}
    ${has?btn(CR.pdfBusy?'正在生成 PDF…':'导出 PDF','data-crpdf'+(CR.pdfBusy?' disabled':''))+`<a class="btn" href="${esc(crPrintUrl())}" target="_blank" rel="noopener">打印</a>`+btn('导出 Excel','data-crxlsx'):''}</div>
   ${CR.pdfBusy?`<div class="cr-prog" id="crPdfProg" role="status"><span>正在服务器上生成 PDF… 已用 <b>0 秒</b><em>${isType&&CR.attach!=='none'?'，正在准备客户列表':''}</em>（${isType&&CR.attach!=='none'?'每个客户约 4 秒':'一般 10~20 秒；服务刚重启后的第一份会慢一些'}）</span><div class="bar"><i></i></div></div>`:''}
   ${!isType&&CR.data?`<div class="cr-bar hint">客户类型：<select id="crType" class="btn" aria-label="客户类型">${Object.entries(types).map(([k,v])=>opt(k,k===CR.data.type,v)).join('')}</select>${CR.data.typeManual?`（手工指定，${btn('恢复自动','data-crtypeauto')}）`:'（按名称和结算对象类型自动判断，可手工改）'}</div>`:''}</section>`;
  if(CR.error){$('#app').innerHTML=head+`<section class="panel" role="alert"><p>${esc(CR.error)}</p></section>`;return}
  if(!has){$('#app').innerHTML=head+`<section class="panel"><p class="hint" role="status">${CR.loading?'正在生成报告…':isType?'选择类型和期间后点「生成报告」。':'选择客户和期间后点「生成报告」。'}</p></section>`;return}
  CReport.ensureCss();$('#app').innerHTML=head+`<div class="cr-body${CR.loading?' pending':''}">${isType?CReport.typeHtml(CR.tdata,{map:CR.map}):CReport.html(CR.data,{map:CR.map})}</div>`;CReport.bindTips($('#app .cr-body'));
}
document.addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||t.disabled)return;const d=t.dataset;
  if(d.crgo!==undefined){st.page='creport';CR.l1=d.crgo;CR.data=null;if(!CR.status){await crInit()}crLoad();return}
  if(st.page!=='creport')return;
  if(d.crkind){CR.kind=d.crkind;CR.listKey=null;crList().then(render);render();return}
  if(d.crmode){CR.mode=d.crmode;render();return}
  if(d.crgen!==undefined){crLoad();return}
  if(d.crpdf!==undefined){CR.mode==='type'?crBatch():crPdf();return}
  if(d.crxlsx!==undefined){if(CR.mode==='type')pfDownload(CReport.typeSheets(CR.tdata),`客户利润分析-${CR.tdata.typeLabel.replace(/（.*$/,'')}-${CR.tdata.period.label}.xlsx`);else pfDownload(CReport.sheets(CR.data),`客户利润分析-${CR.data.name}-${CR.data.period.label}.xlsx`);return}
  if(d.crtypeauto!==undefined){try{await api('creport/type',{l1:CR.data.name,type:''});crLoad()}catch(x){toast(x.message)}return}
});
document.addEventListener('change',async e=>{if(st.page!=='creport')return;const id=e.target.id,v=e.target.value;
  if(id==='crMonth'){CR.month=v;CR.listKey=null;await crList();render()}else if(id==='crQuarter'){CR.quarter=v;CR.listKey=null;await crList();render()}
  else if(id==='crFrom'||id==='crTo'){CR[id==='crFrom'?'from':'to']=v;CR.listKey=null;await crList();render()}
  else if(id==='crMap'){CR.map=v;if(v==='geo'){try{await crGeo()}catch(x){toast(x.message);CR.map='tile'}}render()}
  else if(id==='crTypeSel'){CR.type=v;CR.tdata=null;crLoadType()}
  else if(id==='crAttach'){CR.attach=v;render()}
  else if(id==='crType'){try{await api('creport/type',{l1:CR.data.name,type:v});crLoad()}catch(x){toast(x.message)}}
});

;
// v34-reprice.js
/* 调价预测算法（纯计算，不依赖页面）：按客户自己最近 3 个月的流向 × 重量段，算调价空间和四种调价方式的建议价。
   规则（2026-12-06 用户确认）：微利 0.05、合理 0.10 元/票；取整默认 0.1，日均 ≥ 5,000 票或单票净利 < 0.05 时 0.05；单格涨降 ≤ 0.5；
   默认只调一、二、三区；亏损客户默认调到保本，做不到时至少减亏 50%；历史参考最近 3 个月。 */
(function(root){
'use strict';
const short=p=>String(p||'').replace(/(维吾尔|壮族|回族)?自治区$|特别行政区$|省$|市$/,'');
const TARGETS=[['保本',0],['微利',0.05],['合理',0.10]];
const METHODS=[['balance','平衡'],['uniform','通票整体调'],['two','一二区 + 三区两档'],['zone','分区调']];
const CORE=/^[一二三]区$/;

/* data：creport/reprice 的返回；table：价格表 {zones:[{name,provinces,ranges:[{lo,hi,base,perKg,text}]}]} */
function model(data,table){
  const months=data.months.filter(m=>(data.cells[m]||[]).length),base=months[months.length-1];
  if(!base)return null;
  const zoneOf={};table.zones.forEach((z,zi)=>z.provinces.forEach(p=>zoneOf[short(p)]=zi));
  const fixed=z=>z.ranges.filter(r=>r.hi<99&&r.base!=null&&!r.perKg);
  const segOf=(zi,w)=>{const r=fixed(table.zones[zi]).find(r=>w>(r.lo===0?-1:r.lo)+1e-9&&w<=r.hi+1e-9);return r?r.lo+'-'+r.hi:'tail'};
  const cells={};
  for(const m of months)for(const [prov,w,n,inc,online,op,pub] of data.cells[m]){const zi=zoneOf[short(prov)];if(zi===undefined)continue;
    const s=segOf(zi,w),k=zi+'|'+s,c=cells[k]||(cells[k]={key:k,zi,z:table.zones[zi].name,s,n:{},inc:0,cost:0,nb:0});c.n[m]=(c.n[m]||0)+n;if(m===base){c.inc+=inc;c.cost+=online+op+pub;c.nb+=n}}
  const list=Object.values(cells),zb={};
  list.forEach(c=>{const z=zb[c.zi]||(zb[c.zi]={n:0,inc:0,cost:0});z.n+=c.nb;z.inc+=c.inc;z.cost+=c.cost});
  list.forEach(c=>{const z=zb[c.zi];c.u=c.nb?(c.inc-c.cost)/c.nb:(z&&z.n?(z.inc-z.cost)/z.n:0);c.p=c.nb?c.inc/c.nb:(z&&z.n?z.inc/z.n:0);c.c=c.nb?c.cost/c.nb:(z&&z.n?z.cost/z.n:0);
    const r=c.s==='tail'?null:table.zones[c.zi].ranges.find(r=>r.lo+'-'+r.hi===c.s);c.text=r?r.text:'';c.quote=r&&r.base!=null&&!r.perKg?r.base:null;c.lo=r?r.lo:null;c.hi=r?r.hi:null});
  const N=list.reduce((a,c)=>a+c.nb,0);if(!N)return null;
  const NET=list.reduce((a,c)=>a+c.inc-c.cost,0),tot={};months.forEach(m=>tot[m]=list.reduce((a,c)=>a+(c.n[m]||0),0));
  const zones=table.zones.map((z,zi)=>{const xs=list.filter(c=>c.zi===zi),n=xs.reduce((a,c)=>a+c.nb,0),net=xs.reduce((a,c)=>a+c.inc-c.cost,0),share={};
    months.forEach(m=>share[m]=tot[m]?xs.reduce((a,c)=>a+(c.n[m]||0),0)/tot[m]:null);return {zi,name:z.name,provs:z.provinces.map(short),n,net,u:n?net/n:0,share}}).filter(z=>z.n>0);
  const days=(data.days||{})[base]||30;
  return {list,zones,N,NET,u:NET/N,days,daily:N/days,tot,months,base}}

function defaults(M){
  let adj=M.zones.filter(z=>CORE.test(z.name)).map(z=>z.name);
  if(!adj.length)adj=M.zones.filter(z=>z.n/M.N>=0.1).map(z=>z.name);       // 反推出来的价格表没有一二三区名称：取占比 ≥ 10% 的区
  const odd=M.zones.filter(z=>!adj.includes(z.name)&&((z.share[M.base]||0)>=0.05||(z.u<0&&(z.share[M.base]||0)>=0.01))).map(z=>z.name);
  const step=M.daily>=5000||M.u<0.05?0.05:0.1;
  return {adj:new Set(adj),odd,step,target:M.u<0?0:0.05,cap:0.5}}

/* 调价空间：只动参与调价的区、所有格子同样涨降（通票）时到目标 T 的单票调整量（负 = 还能降）；按每个月的结构各算一次 */
function room(M,adj,T){const r={};M.months.forEach(m=>{if(!M.tot[m])return;let net=0,a=0;M.list.forEach(c=>{const w=(c.n[m]||0)/M.tot[m];net+=w*c.u;if(adj.has(c.z))a+=w});r[m]=a?(T-net)/a:null});
  const vals=Object.values(r).filter(v=>v!=null);return {byMonth:r,worst:vals.length?Math.max(...vals):null,current:r[M.base]}}

function solve(M,T,method,adj,step,cap,robust){
  const A=M.zones.filter(z=>adj.has(z.name)),NA=A.reduce((a,z)=>a+z.n,0);if(!NA)return null;
  const uA=A.reduce((a,z)=>a+z.net,0)/NA,need=T*M.N-M.NET,third=A.filter(z=>z.name==='三区');
  const groups=method==='two'?(third.length?[A.filter(z=>z.name!=='三区'),third].filter(g=>g.length):[A]):method==='zone'?A.map(z=>[z]):[A];
  const dz={};
  if(method==='uniform')A.forEach(z=>dz[z.name]=need/NA);
  else if(method==='balance'){const b=need/NA;A.forEach(z=>dz[z.name]=b+0.5*(uA-z.u))}
  else groups.forEach(g=>{const n=g.reduce((a,z)=>a+z.n,0),u=g.reduce((a,z)=>a+z.net,0)/n;g.forEach(z=>dz[z.name]=T-u)});
  const rnd=v=>Math.round(v/step)*step,ex={};A.forEach(z=>ex[z.name]=0);
  const price=c=>{const cur=c.quote??c.p,raw=dz[c.z]+ex[c.z],d=Math.max(-cap,Math.min(cap,raw));return {np:rnd(cur+d),cur}};
  const dpOf=c=>adj.has(c.z)?(()=>{const r=price(c);return r.np-r.cur})():0;
  const zNet=n=>M.list.filter(c=>c.z===n).reduce((a,c)=>a+c.nb*(c.u+dpOf(c)),0),zu=n=>{const z=M.zones.find(x=>x.name===n);return z.n?zNet(n)/z.n:0};
  const worstNet=()=>{let w=Infinity;M.months.forEach(m=>{if(!M.tot[m])return;w=Math.min(w,M.list.reduce((a,c)=>a+(c.n[m]||0)/M.tot[m]*M.N*(c.u+dpOf(c)),0))});return w};
  const lockedNet=M.list.filter(c=>!adj.has(c.z)).reduce((a,c)=>a+c.inc-c.cost,0),room1=(n,s)=>Math.abs(dz[n]+ex[n]+s)<=cap+1e-9;
  // 取整、截断后逐区微调：不够目标先涨最亏的区，超出一档以上再降最赚的区；稳健时最差月份结构也要达标
  // 通票、两档：同一组的区始终同涨同降（保持一个价）；平衡、分区：逐区调
  const joint=method==='uniform'||method==='two',units=g=>joint?[g.map(z=>z.name)]:g.map(z=>[z.name]);
  const fits=(u,s)=>u.every(n=>room1(n,s)),bump=(u,s)=>u.forEach(n=>ex[n]+=s),uu=u=>u.reduce((a,n)=>a+zNet(n),0)/u.reduce((a,n)=>a+M.zones.find(z=>z.name===n).n,0);
  for(const g of groups){const names=g.map(z=>z.name),gn=g.reduce((a,z)=>a+z.n,0),goal=groups.length===1?T*M.N-lockedNet:T*gn,gnet=()=>names.reduce((a,n)=>a+zNet(n),0),us=units(g);
    for(let i=0;i<300&&gnet()<goal-1e-6;i++){const c=us.filter(u=>fits(u,step)).sort((x,y)=>uu(x)-uu(y))[0];if(!c)break;bump(c,step)}
    for(let i=0;i<300;i++){const c=us.filter(u=>fits(u,-step)).sort((x,y)=>uu(y)-uu(x)).find(u=>{bump(u,-step);const ok=gnet()>=goal-1e-6&&(!robust||worstNet()>=T*M.N-1e-6);bump(u,step);return ok});if(!c)break;bump(c,-step)}}
  if(robust){const us=groups.flatMap(units);for(let i=0;i<300&&worstNet()<T*M.N-1e-6;i++){const c=us.filter(u=>fits(u,step)).sort((x,y)=>uu(x)-uu(y))[0];if(!c)break;bump(c,step)}}
  const cells=M.list.map(c=>{if(!adj.has(c.z))return {...c,cur:c.quote??c.p,np:c.quote??c.p,dp:0,locked:true};const r=price(c),raw=dz[c.z]+ex[c.z];return {...c,cur:r.cur,np:r.np,dp:r.np-r.cur,capped:Math.abs(raw)>cap+1e-9}});
  const net=cells.reduce((a,c)=>a+c.nb*(c.u+c.dp),0),avgD=cells.reduce((a,c)=>a+c.nb*c.dp,0)/M.N;
  const byMonth={};M.months.forEach(m=>{if(M.tot[m])byMonth[m]=cells.reduce((a,c)=>a+(c.n[m]||0)/M.tot[m]*M.N*(c.u+c.dp),0)});
  const zd={};A.forEach(z=>{const xs=cells.filter(c=>c.z===z.name&&c.nb);zd[z.name]=xs.length?xs.reduce((a,c)=>a+c.nb*c.dp,0)/xs.reduce((a,c)=>a+c.nb,0):0});
  const lossCut=M.NET<0?(net-M.NET)/(-M.NET):null;
  return {method,T,cells,net,avgD,byMonth,worst:Math.min(...Object.values(byMonth)),zd,capped:cells.some(c=>c.capped&&c.nb),lossCut,
    reached:net>=T*M.N-1e-6&&(!robust||Math.min(...Object.values(byMonth))>=T*M.N-1e-6),enough:M.NET<0?lossCut>=0.5:true}}

/* 一句话建议 */
function advice(M,rooms,res,two){
  const f2=v=>(Math.abs(v)<0.005?'+0.00':(v>=0?'+':'−')+Math.abs(v).toFixed(2)),sg=v=>(v>=0?'+':'−')+Math.round(Math.abs(v)).toLocaleString('zh-CN'),z3=M.zones.find(z=>z.name==='三区'),out=[];
  const sp=(x,name)=>x.worst==null?'':x.worst<=0?`通票最多降 ${Math.abs(x.worst).toFixed(2)} 元仍${name}`:`要${name}，通票至少涨 ${x.worst.toFixed(2)} 元`;
  if(M.NET>=0){out.push(`客户要降价（按最近 3 个月里最紧的结构）：${sp(rooms[0],'保本')}；${sp(rooms[1],'有微利')}；${sp(rooms[2],'有合理利润')}。${rooms[0].worst>-0.05?'基本没有降价空间。':''}`);
    if(z3&&z3.u<0)out.push(`三区每票亏 ${Math.abs(z3.u).toFixed(3)} 元（占 ${(z3.share[M.base]*100).toFixed(1)}%），靠一、二区补；若客户坚持降价，用「平衡」：一、二区多降，三区少降或不降，客户平均 ${f2(res.avgD)}，调后月净利 ${sg(res.net/M.days*30)}。`)}
  else{out.push(`客户每票亏 ${Math.abs(M.u).toFixed(3)} 元。推荐「平衡」：${Object.entries(res.zd).map(([z,v])=>`${z} ${f2(v)}`).join('、')}，客户平均每票 ${f2(res.avgD)}，调后月净利 ${sg(res.net/M.days*30)}，亏损减少 ${Math.round(res.lossCut*100)}%。`);
    if(!res.enough)out.push('在单格涨降上限内做不到把亏损减少 50%，需要放宽上限或把其他区也纳入调价。')}
  if(two&&z3)out.push(`三区单独定价（两档）：${Object.entries(two.zd).map(([z,v])=>`${z} ${f2(v)}`).join('、')}，网点不再靠一、二区补三区；风险是三区件可能流失（流失后剩下的都是赚钱件）。`);
  return out}

root.RP={model,defaults,room,solve,advice,TARGETS,METHODS,short};
})(typeof window!=='undefined'?window:globalThis);

;
// v34-repricepage.js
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
