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
