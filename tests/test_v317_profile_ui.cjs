// 客户画像前端：标签、成本拆解解释、风险与颗粒度文字、整页渲染；不依赖浏览器。
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const ctx={document:{addEventListener(){}},localStorage:{getItem(){return '{}'},setItem(){}},st:{page:'profit'},console};
vm.createContext(ctx);
const core=fs.readFileSync(path.join(__dirname,'../web/v34-core.js'),'utf8').split('\n').slice(3,8).join('\n');   // esc/fmt/int/pct/signed
vm.runInContext(core+"\nconst btn=(t,a='')=>`<button class=\"btn\" ${a}>${t}</button>`;\n"+fs.readFileSync(path.join(__dirname,'../web/v34-profit.js'),'utf8')+'\n'+fs.readFileSync(path.join(__dirname,'../web/v34-profile.js'),'utf8')
  +';this.pfpRef=pfpRef;this.PF=PF;this.PFP=PFP;this.pfpWhy=pfpWhy;this.pfpRisk=pfpRisk;this.pfpTags=pfpTags;this.pfpHtml=pfpHtml;this.pfpShort=pfpShort',ctx);
const days=Array.from({length:30},(_,i)=>({day:`2026-11-${String(i+1).padStart(2,'0')}`,n:i<23?400:100,inc:i<23?800:200,cost:i<23?1100:290,wt:i<23?320:80}));
const P={name:'乙',from:'2026-11-01',to:'2026-11-30',days:30,n:9900,daily1:330,inc1:2,cost1:2.93,pol1:-1,w:0.8,
  site:{n:20000,inc1:2.6,cost1:2.3,pol1:-1.2,w:1.0,hist:[]},eff:{weight:-0.2,flow:0.6,policy:0.12,other:0.01},risk:{w01:0.05,heavy5:0.1},
  hist:[{w:0.8,n:9000,inc1:2,cost1:2.9},{w:1.4,n:900,inc1:2,cost1:3.1}],prov:[{prov:'四川省',region:'西南',n:9900,inc1:2,cost1:2.93,w:0.8}],
  regions:[{region:'西南',n:9900,share:1,siteShare:0.1,inc1:2,cost1:2.93}],daily:days,
  months:[{month:'2026-11',days:30,n:9900,inc1:2,cost1:2.93,pol1:-1,w:0.8,s115:0.09,s15:0}],
  signals:{tags:[{kind:'bad',key:'loss',value:-0.93},{kind:'bad',key:'drop',value:0.25,recent:100,before:400},{kind:'warn',key:'cliff',value:0.09},{kind:'warn',key:'policy',value:0.12}],
    trend:0.25,recent:100,before:400,dw:0,near15:0.09,near10:0,s115:0.09,s15:0,topBand:0.91,granularity:'fine',
    lossWeights:[{w:0.8,n:9000,inc1:2,cost1:2.9}],lossProvs:[{prov:'四川省',n:9900,inc1:2,cost1:2.93}],lossProvShare:1}};
test('标签与解释',()=>{
  const t=ctx.pfpTags(P);assert.match(t,/每票亏 <b>0\.930<\/b>/);assert.match(t,/是前 23 天（400）的 <b>25\.0%<\/b>/);assert.match(t,/少返 0\.120/);
  const w=ctx.pfpWhy(P).join('');assert.match(w,/重量结构让每票成本低 0\.200/);assert.match(w,/流向结构让每票成本高 0\.600/);assert.match(w,/少返 0\.120/);assert.doesNotMatch(w,/其他/);
  assert.deepEqual([...ctx.pfpWhy({...P,eff:{weight:0,flow:0.01,policy:0,other:0}})],['各项和网点平均都很接近（差都在 0.05 元以内），可以直接参考网点成本报价。']);
});
test('风险与报价颗粒度',()=>{
  const r=ctx.pfpRisk(P).join('');assert.match(r,/关键段按 0\.1kg/);assert.match(r,/四川 亏损省份合计占 100\.0%/);assert.match(r,/每天少了约 300 票/);
  assert.match(ctx.pfpRisk({...P,signals:{...P.signals,granularity:'flat',lossProvs:[],trend:1}}).join(''),/通票/);
  assert.equal(ctx.pfpShort('新疆维吾尔自治区'),'新疆');assert.equal(ctx.pfpShort('上海市'),'上海');
});
test('整页渲染',()=>{
  ctx.PF.zc='ticket';ctx.PF.biz='own';ctx.PFP.name='乙';ctx.PFP.data=P;
  const h=ctx.pfpHtml();for(const s of ['客户画像 · 乙','为什么和网点平均不一样','重量分布','每 0.1kg 的单票利润','亏损省份','风险提示与报价建议','每天票数（近 30 天）','按月趋势','data-pfpback'])assert.ok(h.includes(s),s);
  ctx.PFP.data=null;ctx.PFP.error='所选日期内没有「乙」的票';assert.match(ctx.pfpHtml(),/role="alert"/);ctx.PFP.error=null;
});

test('画像对比基准：非关系网点件叫同类件', ()=>{
  assert.equal(ctx.pfpRef({base:{biz:['本网点的件']}}),'网点');assert.equal(ctx.pfpRef({}),'网点');
  assert.equal(ctx.pfpRef({base:{biz:['非关系网点的件']}}),'同类件');
});
