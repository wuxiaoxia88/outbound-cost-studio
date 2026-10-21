'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../web/v34-bands.js'),'utf8').split('const bm=')[0];
const ctx=vm.createContext({module:{exports:{}}});vm.runInContext(source,ctx);const B=ctx.module.exports;
test('分段输入校验并按升序去重，0.1kg 到 50kg',()=>{
 for(const input of ['', '1.25','0','-1','51','NaN','1,2,3,4,5,6,7,8,9,10,11,12'])assert.ok(B.parse(input).err,input);
 assert.equal(JSON.stringify(B.parse('2，1,1,1.2').bps),'[1,1.2,2]');assert.equal(B.parse('2,1').normalized,true);assert.equal(JSON.stringify(B.parse('50').bps),'[50]');
});
test('每0.5kg分段均匀，预设不超过12段',()=>{
 const ps=B.presets.find(x=>x[0]==='w05')[2];assert.equal(ps.length,11);ps.forEach((v,i)=>assert.equal(v,(i+1)/2));
 for(const [, , ps] of B.presets)if(ps)assert.ok(ps.length<=11);
});
test('负调整与正调整按票量加权，不回写API响应',()=>{
 const m={rows:[{n:354019,avg:3.428,fee:1213630.5321},{n:2269,avg:15,fee:34035}],total:{n:356288,fee:1247665.5321}};
 const before=JSON.stringify(m),r=B.calculate(m,{0:'-0.35',1:'0.1'});
 assert.ok(Math.abs(r.total.impact-(-123906.65+226.9))<1e-8);assert.equal(JSON.stringify(m),before);
 assert.equal(B.calculate({rows:[{n:0,avg:null,fee:0}],total:{n:0,fee:0}},{0:3}).total.measuredAvg,null);
 assert.throws(()=>B.calculate(m,{0:'nan'}));
});
test('0. 和负小数草稿保留数值意义',()=>{
 const m={rows:[{n:10,avg:2,fee:20}],total:{n:10,fee:20}};
 for(const [s,v] of [['0.',0],['-0.35',-.35],['.1',.1],['',0]])assert.ok(Math.abs(B.calculate(m,{0:s}).rows[0].change-v)<1e-10);
});
