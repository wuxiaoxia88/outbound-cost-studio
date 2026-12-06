// 调价预测算法：调价空间、四种方式、取整与上限、稳健、减亏。
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const ctx={};vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/v34-reprice.js'),'utf8'),ctx);const RP=ctx.RP;
// 一区（浙江）赚 0.5、三区（四川）亏 0.5，二区（广东）平；价格 2.3 通票
const row=(prov,w,n,price,cost)=>[prov,w,n,price*n,(cost-0.29)*n,0.21*n,0.08*n];
const table={zones:[{name:'一区',provinces:['浙江'],ranges:[{lo:0,hi:1,base:2.3,text:'2.3元/票'}]},{name:'二区',provinces:['广东'],ranges:[{lo:0,hi:1,base:2.3,text:'2.3元/票'}]},
  {name:'三区',provinces:['四川'],ranges:[{lo:0,hi:1,base:2.3,text:'2.3元/票'}]},{name:'北京',provinces:['北京'],ranges:[{lo:0,hi:1,base:3.3,text:'3.3元/票'}]}]};
const mk=(n3)=>({months:['2026-09','2026-10','2026-11'],days:{'2026-11':30},cells:{'2026-09':[row('浙江省',0.8,1000,2.3,1.8),row('四川省',0.8,n3*1.5,2.3,2.8),row('广东省',0.8,1000,2.3,2.3)],
  '2026-10':[row('浙江省',0.8,1000,2.3,1.8),row('四川省',0.8,n3,2.3,2.8),row('广东省',0.8,1000,2.3,2.3)],'2026-11':[row('浙江省',0.8,1000,2.3,1.8),row('四川省',0.8,n3,2.3,2.8),row('广东省',0.8,1000,2.3,2.3),row('北京市',0.8,30,3.3,3.0)]},aliases:[],aliasSuggest:[]});
test('盈利客户：调价空间与各方式达到目标',()=>{
  const M=RP.model(mk(600),table),d=RP.defaults(M);
  assert.equal(JSON.stringify([...d.adj]),JSON.stringify(['一区','二区','三区']));assert.equal(d.step,0.1);
  assert.ok(Math.abs(M.u-(500-300+9)/2630)<1e-9);
  const r=RP.room(M,d.adj,0);assert.ok(r.worst>r.current);                  // 9 月三区更多，最紧
  for(const m of ['uniform','balance','two','zone']){const s=RP.solve(M,0,m,d.adj,0.1,0.5,true);assert.ok(s.worst>=-1e-6,m);assert.ok(s.cells.every(c=>Math.abs(c.dp)<=0.5+1e-9),m);
    assert.ok(s.cells.filter(c=>!c.locked).every(c=>Math.abs(Math.round(c.np*10)-c.np*10)<1e-9),m)}
  const b=RP.solve(M,0,'balance',d.adj,0.1,0.5,false);assert.ok(b.zd['一区']<b.zd['三区']);   // 平衡：赚的区多降，亏的区少降
  const two=RP.solve(M,0.05,'two',d.adj,0.1,0.5,false);assert.ok(two.zd['一区']===two.zd['二区']&&two.zd['三区']>0);
  assert.equal(b.cells.find(c=>c.z==='北京').dp,0);                       // 北京不动
});
test('亏损客户：调到保本，做不到时报告减亏比例',()=>{
  const M=RP.model(mk(2000),table),d=RP.defaults(M);assert.ok(M.NET<0);assert.equal(d.step,0.05);assert.equal(d.target,0);
  const s=RP.solve(M,0,'balance',d.adj,0.05,0.5,false);assert.ok(s.net>=-1e-6&&s.lossCut>=1);
  const tight=RP.solve(M,0,'balance',d.adj,0.05,0.1,false);assert.ok(!tight.reached);assert.ok(tight.lossCut>0);
  assert.ok(RP.advice(M,RP.TARGETS.map(([k,v])=>({k,v,...RP.room(M,d.adj,v)})),s,null)[0].includes('客户每票亏'));
});
test('两档方式：一二区始终同一个调整',()=>{
  for(const n3 of [600,2000]){const M=RP.model(mk(n3),table),d=RP.defaults(M);for(const T of [0,0.05,0.1]){const s=RP.solve(M,T,'two',d.adj,d.step,0.5,true);assert.ok(Math.abs(s.zd['一区']-s.zd['二区'])<1e-9,`${n3} ${T}`);
    const u=RP.solve(M,T,'uniform',d.adj,d.step,0.5,true);assert.ok(Math.abs(u.zd['一区']-u.zd['三区'])<1e-9)}}
});
