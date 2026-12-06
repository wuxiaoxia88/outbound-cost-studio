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
