// 三条线报价：普惠档位、闲置费、跳档/降档、加权汇总与面板渲染；不依赖浏览器。
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const ctx={document:{addEventListener(){}},localStorage:{getItem(){return '{}'},setItem(){}},st:{page:'cquote'},console};
vm.createContext(ctx);
const core=fs.readFileSync(path.join(__dirname,'../web/v34-core.js'),'utf8').split('\n').slice(3,8).join('\n');
vm.runInContext(core+"\nconst btn=(t,a='')=>`<button class=\"btn\" ${a}>${t}</button>`;\n"+fs.readFileSync(path.join(__dirname,'../web/v34-profit.js'),'utf8')+'\n'+fs.readFileSync(path.join(__dirname,'../web/v34-lines.js'),'utf8')
  +';this.PF=PF;this.LN=LN;this.lnRate=lnRate;this.lnMarg=lnMarg;this.lnIdle=lnIdle;this.lnTier=lnTier;this.lnSum=lnSum;this.lnPanel=lnPanel;this.lnTarget=lnTarget',ctx);
const M={avgDaily:91000,dailyTickets:84000,month:'2026-12',daysLeft:10,puhuiTier:{rate:1.09},idleExtra:0.5,
  tiers:[{lo:0,hi:80000,rate:1.08},{lo:80000,hi:100000,rate:1.09},{lo:100000,hi:null,rate:1.1}],
  bands:[{w:1,total:0.96},{w:1.5,total:1.71},{w:3,total:1.31},{w:5,total:0.96}],idle:[{target:3800000,shortfall:30000,perTicket:0.5,avgDaily:91000,penalty:15000}]};
test('普惠档位与新增件政策',()=>{
  ctx.PF.policy={marginal:M};assert.equal(ctx.lnRate(50000),1.08);assert.equal(ctx.lnRate(80000),1.08);assert.equal(ctx.lnRate(80001),1.09);assert.equal(ctx.lnRate(200000),1.1);
  assert.equal(ctx.lnMarg(0.8),0.96);assert.equal(ctx.lnMarg(1.2),1.71);assert.equal(ctx.lnMarg(9),0.96);
  ctx.PF.policy=null;assert.equal(ctx.lnMarg(1),null);assert.equal(ctx.lnTier(1000,false),0);assert.equal(ctx.lnIdle(1000,false),0);ctx.PF.policy={marginal:M};
});
test('闲置费：缺口内每票 0.5，新客户量超过缺口时按比例折算；老客户流失按 0.5',()=>{
  ctx.LN.idle=true;assert.equal(ctx.lnIdle(1000,false),0.5);                 // 1000 × 10 天 = 1 万 < 缺口 3 万
  assert.equal(ctx.lnIdle(6000,false),0.5*30000/60000);assert.equal(ctx.lnIdle(6000,true),0.5);
  ctx.LN.idle=false;assert.equal(ctx.lnIdle(1000,false),0);ctx.LN.idle=true;
});
test('普惠跳档与降档',()=>{
  ctx.LN.tier=true;assert.equal(ctx.lnTier(5000,false),0);                    // 9.1 万 + 0.5 万仍在同一档
  assert.ok(Math.abs(ctx.lnTier(10000,false)-91000*0.01/10000)<1e-9);          // 升到 10 万以上档
  assert.ok(Math.abs(ctx.lnTier(20000,true)-71000*0.01/20000)<1e-9);           // 流失后降到 8 万以下档
  ctx.LN.tier=false;assert.equal(ctx.lnTier(10000,false),0);ctx.LN.tier=true;
});
test('加权汇总与面板',()=>{
  const L=ctx.lnSum([{n:100,full:2.5,marg:2.6,floor:2.1,sug:2.6,cur:2.4,polDiff:0.1},{n:300,full:2.9,marg:3.0,floor:2.5,sug:3.0,cur:3.1,polDiff:0.1},{n:50,full:null}]);
  assert.ok(Math.abs(L.full-2.8)<1e-9);assert.ok(Math.abs(L.floor-2.4)<1e-9);assert.equal(L.n,400);
  assert.equal(ctx.lnTarget(2.5,'profit',0.1),0.1);assert.ok(Math.abs(ctx.lnTarget(2.5,'pct',4)-0.1)<1e-9);
  const h=ctx.lnPanel({...L,isNew:false,pub:0,idle:0.5,tier:0,target:0.1,month:12000,daily:400,cur:2.6});
  for(const s of ['挽留底线','全成本','建议价','当前实收','只赚边际','维持现价','抢量（底线和全成本的中点）','只对 2026-12 有效','data-lnidle'])assert.ok(h.includes(s),s);
  const n=ctx.lnPanel({...L,isNew:true,pub:0,idle:0.5,tier:0,target:0.1,month:12000,daily:400,cur:null});assert.ok(n.includes('可让价空间')&&n.includes('新增件成本')&&!n.includes('维持现价'));
  assert.equal(ctx.lnPanel({full:null}),'');
});
