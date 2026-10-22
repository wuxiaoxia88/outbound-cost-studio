const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('web/v34-focus.js','utf8').split('const focusState=')[0];const box={module:{exports:{}}};vm.runInNewContext(source,box);const F=box.module.exports;
test('range input keeps fractional weights and open-ended upper bounds',()=>{assert.equal(JSON.stringify(F.range('3.5','')),JSON.stringify({min:3.5,max:null}));assert.equal(F.label(F.range('3','49')),'3–49kg');for(const args of [['',''],['1.25','5'],['3','3'],['NaN','5']])assert.throws(()=>F.range(...args));});
test('automatic per kg begins at the column lower boundary',()=>{assert.equal(F.unit('auto',2.9),'ticket');assert.equal(F.unit('auto',3),'kg');assert.equal(F.unit('auto',3,5),'ticket');assert.equal(F.unit('ticket',9),'ticket');assert.equal(F.unit('kg',0),'kg');});
test('custom points are sorted deduplicated and confined to focus',()=>{assert.equal(JSON.stringify(F.parse('6, 4，4 5',{min:3,max:8}).bps),'[4,5,6]');for(const text of ['3,4','4,8','4.25','4,Infinity',Array.from({length:12},(_,i)=>i+4).join(',')])assert.ok(F.parse(text,{min:3,max:8}).err);});

function focusRenderContext(){
  const V=require('../web/v34-core.js');let html='';
  const document={addEventListener(){},querySelector(){return null},createElement(){return {setAttribute(){},focus(){},set innerHTML(v){html=v}}},body:{append(){}}};
  const ctx=vm.createContext({...V,V3:V,st:{},document,tip:()=>'',periodDelta:()=>'',isAll:()=>true,mobileLayout:()=>true});
  vm.runInContext(fs.readFileSync('web/v34-focus.js','utf8'),ctx);
  const page=fs.readFileSync('web/v34.js','utf8');
  vm.runInContext(page.slice(page.indexOf('function legacyKpis('),page.indexOf('function legacyChartPanel(')),ctx);
  return {ctx,html:()=>html};
}
test('heavy ranges replace critical metrics and retain only six fixed shortcuts',()=>{
  const {ctx}=focusRenderContext();ctx.r={mode:'all',customers:[],baseBands:[{label:'3–5kg',share:1,n:20,cls:'main'}],rangeShare:{n:.1,fee:.2},weightRange:{min:3,max:null},overview:{n:20,tran:60,system:100,fee:107,avg:5.35,avgSystem:5,systemPerKg:1,perKg:1.07,critical:{n:0,save:0}},simulation:{count:1,per:.35},aftersales:{rate:0,per:0,network:{rate:0}},insights:{},excluded:{n:0}};
  for(const range of [{min:3,max:null},{min:5,max:10},null,{min:1,max:3}]){
    ctx.r.weightRange=range;ctx.st.weightRange=range;ctx.st.result=ctx.r;
    const fields=vm.runInContext('weightRangeField()',ctx);
    assert.equal((fields.match(/data-wrset=/g)||[]).length,6);
    const kpis=vm.runInContext('kpis(r)',ctx),insights=vm.runInContext('insights(r)',ctx),heavy=range?.min>=3;
    assert.equal(kpis.includes('中转费占比'),heavy);assert.equal(kpis.includes('刚超档的件'),!heavy);
    assert.equal(insights.includes('当前未识别到计费档位'),!heavy);
    if(heavy){assert.match(kpis,/60\.0%/);assert.match(insights,/每公斤成本 1\.070/)}
  }
});
test('bubble totals reconcile enabled cost simulations in ticket and kg modes',()=>{
  const {ctx,html}=focusRenderContext();
  const part={total:100,perTicket:5,perKg:1};
  ctx.data={cost:{n:20,avgW:5,avg:5,perKg:1,parts:{fee:part,transit:part},fit:{first:3,continuation:1,parts:{fee:{first:3,continuation:1},transit:{first:3,continuation:1}}}},network:{n:20,avg:5,perKg:1,parts:{fee:part,transit:part}},singleCustomer:true};
  for(const count of [0,1])for(const delta of [.35,-.8])for(const mode of ['ticket','kg']){
    ctx.data.simulation={count,perTicket:delta,perKg:delta/5};ctx.mode=mode;
    vm.runInContext("focusState.bubble={data,mode,scope:{flow:'测试省',label:'3–8kg',band:{lo:3}}};drawCostBubble()",ctx);
    assert.equal(html().includes('成本模拟（已开 1 项）'),!!count);
    assert.equal(html().includes('actual-total'),!!count);
    if(count){const total=html().split('actual-total')[1];assert.match(total,new RegExp((mode==='kg'?1+delta/5:5+delta).toFixed(3).replace('.','\\.')));if(mode==='kg')assert.match(total,new RegExp((3+delta).toFixed(3).replace('.','\\.')))}
    else assert.match(html(),/账单费用构成/);
    assert.doesNotMatch(html(),/NaN|undefined/);
  }
});

test('saved custom points are available only after the exact draft is applied',()=>{
  const {ctx}=focusRenderContext();
  ctx.st.result={bandSpec:{mode:'custom',breakpoints:[3.5,4,5]}};
  vm.runInContext("st.weightRange={min:3,max:8};focusState.bandMode='custom';focusState.text='5, 3.5, 4';",ctx);
  assert.equal(JSON.stringify(vm.runInContext('appliedCustomPoints()',ctx)),'[3.5,4,5]');
  for(const draft of ['3.5,4,6','3,4,5','bad']){
    vm.runInContext(`focusState.text=${JSON.stringify(draft)}`,ctx);assert.equal(vm.runInContext('appliedCustomPoints()',ctx),null);
  }
  vm.runInContext("focusState.text='3.5,4,5';st.pending=true;",ctx);assert.equal(vm.runInContext('appliedCustomPoints()',ctx),null);
  vm.runInContext("st.pending=false;focusState.bandMode='smart';",ctx);assert.equal(vm.runInContext('appliedCustomPoints()',ctx),null);
  vm.runInContext("focusState.bandMode='custom';st.result.bandSpec.mode='equal';",ctx);assert.equal(vm.runInContext('appliedCustomPoints()',ctx),null);
});
