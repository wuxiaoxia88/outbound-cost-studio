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
