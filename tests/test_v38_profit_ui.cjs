// 利润页本地换算：包月费三种模式、公共成本、分级档位；不依赖浏览器。
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const ctx={document:{addEventListener(){}},localStorage:{getItem(){return null},setItem(){}},st:{page:'analysis'},console};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/v34-profit.js'),'utf8')+';this.PF=PF;this.pfCalc=pfCalc;this.pfTier=pfTier;this.pfPTier=pfPTier;this.pfCuts=pfCuts;this.pfTierOrder=pfTierOrder',ctx);
const row={n:100,m:90,inc:300,base:150,otr:50,odp:80,owf:10,bb:105,zc:8,zf:10,pol:-120,bfp:-110,tfp:-10,hq:140,wt:80};
test('包月费模式与公共成本',()=>{
  ctx.PF.zc='ticket';ctx.PF.pub=0;let c=ctx.pfCalc(row);
  assert.equal(c.sys,150+105+8-120);assert.equal(c.gross,300-143);assert.equal(c.hqGross,300-140);
  ctx.PF.zc='flow';c=ctx.pfCalc(row);assert.equal(c.sys,145);assert.equal(c.hqGross,300-142);
  ctx.PF.zc='none';c=ctx.pfCalc(row);assert.equal(c.sys,135);
  ctx.PF.zc='ticket';ctx.PF.pub=0.2;c=ctx.pfCalc(row);assert.equal(c.pub,20);assert.equal(c.net,300-143-20);assert.ok(Math.abs(c.net1-1.37)<1e-9);
  ctx.PF.pub=0;
});
test('分级档位',()=>{
  const c=ctx.pfCuts('500,1000，3000 5000,10000');assert.deepEqual([...c],[500,1000,3000,5000,10000]);
  assert.equal(ctx.pfTier(500,c),'0~500');assert.equal(ctx.pfTier(500.1,c),'500~1000');assert.equal(ctx.pfTier(20000,c),'>10000');
  assert.deepEqual([...ctx.pfTierOrder(c)],['0~500','500~1000','1000~3000','3000~5000','5000~10000','>10000']);
  const p=ctx.pfCuts('0,0.1,0.3');assert.equal(ctx.pfPTier(-0.01,p),'亏损 <0');assert.equal(ctx.pfPTier(0.05,p),'0~0.1');assert.equal(ctx.pfPTier(0.3,p),'≥0.3');
});
