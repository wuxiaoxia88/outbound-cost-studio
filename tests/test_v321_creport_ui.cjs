// 单客户报告渲染：纯函数，不依赖浏览器。
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const ctx={};vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/v34-creport.js'),'utf8'),ctx);
const cell=(cur,prov,w,n,inc,base)=>[cur,prov,w,n,inc*n,base*n,1.05*n,0.08*n,-1.3*n,0.21*n,0.08*n,w*n];
const D={name:'K2-测试',type:'K2',typeLabel:'K2 月结客户（不买单号，网点垫资）',typeManual:false,days:30,prevDays:31,
  period:{kind:'month',from:'2026-11-01',to:'2026-11-30',label:'2026 年 11 月',prevLabel:'10 月'},
  cols:['cur','prov','w','n','inc','base','bb','zc','pol','op','pub','wt'],
  cells:[cell(true,'浙江省',0.8,9000,2.5,1.9),cell(true,'四川省',0.8,3000,2.3,2.6),cell(true,'四川省',1.6,200,3.3,3.9),cell(false,'浙江省',0.8,8000,2.5,1.9)],
  daily:[['2026-11-01',400,1000,950],['2026-11-02',380,950,960]],items:[{name:'网点操作（装车）',mode:'ticket',kind:'op',amount:0.11,start:'2026-11',end:null}],
  profile:{site:{cost1:2.5},eff:{weight:0.01,flow:0.05,policy:0.1,other:0},cost1:2.66,signals:{tags:[{key:'drop'}],trend:0.4,recent:100,before:250,near15:0.01}},
  quote:{n:12200,ok:12000,diff:-50,none:0,periods:[{quote:'测试报价'}],tables:[{name:'测试报价',zones:[{name:'一区',provinces:['浙江'],ranges:[{lo:0,hi:1,text:'2.5元/票'}]},{name:'三区',provinces:['四川'],ranges:[{lo:0,hi:1,text:'2.3元/票'},{lo:1.5,hi:2,text:'3.3元/票'},{lo:3,hi:999,text:'3元+续重'}]}]}]},
  idle:{perTicket:0.5,month:'2026-12'}};
test('单客户报告：摘要、报价格子、调价建议、垫资',()=>{
  const h=ctx.CReport.html(D,{map:'tile'});
  for(const s of ['K2-测试','毛利 / 毛利率','净利 / 净利率','一、价格与报价','三区','续重计价','三、重量段分析','四、流向分析','五、流向 × 重量段','调价建议','件量下滑','月结垫资'])assert.ok(h.includes(s),s);
  assert.match(h,/亏在 四川/);assert.match(h,/较上期/);assert.ok(!h.includes('NaN'));
  assert.match(h,/12,000 票与系统报价一致/);
});
test('单客户报告：Excel 表',()=>{
  const sh=ctx.CReport.sheets(D);assert.equal(JSON.stringify(sh.map(s=>s.name)),JSON.stringify(['摘要','省份×重量段','每0.1kg','每日','报价格子']));
  assert.equal(sh[0].rows.length,2);assert.equal(sh[0].rows[0][2],12200);
  assert.equal(sh[4].rows.find(r=>r[0]==='三区'&&r[1]==='0~1kg')[3],3000);
});
test('真实地图轮廓：按需加载的省级地图',()=>{
  const g={};vm.createContext(g);vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/v34-chinamap.js'),'utf8'),g);
  const svg=g.CReportGeo([{k:'浙江',n:900,net:90},{k:'四川',n:100,net:-30}],1000,v=>v>=0?'green':'red');
  assert.equal((svg.match(/<path /g)||[]).length,34);assert.match(svg,/fill="green"/);assert.match(svg,/fill="red"/);assert.match(svg,/浙江/);
  vm.runInContext('globalThis.CReportGeo=CReportGeo',g);ctx.CReportGeo=g.CReportGeo;
  assert.match(ctx.CReport.html(D,{map:'geo'}),/aria-label="中国地图"/);
});
test('客户报告：七、调价空间',()=>{
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/v34-reprice.js'),'utf8'),ctx);
  const R={...D,reprice:{months:['2026-09','2026-10','2026-11'],days:{'2026-11':30},cells:{'2026-09':[],'2026-10':[['浙江省',0.8,8000,20000,15000,1600,600]],'2026-11':[['浙江省',0.8,9000,22500,17000,1800,700],['四川省',0.8,3000,6900,6800,600,240]]},aliases:[],aliasSuggest:[]}};
  const h=ctx.CReport.html(R,{});assert.match(h,/七、调价空间/);assert.match(h,/推荐方式：平衡/);assert.ok(!h.includes('NaN'));
});
test('类型汇总报告：排行、亏损在前的附录顺序、Excel',()=>{
  const row=(cur,l1,type,prov,w,n,inc,cost)=>[cur,l1,type,prov,w,n,inc*n,(cost-0.29)*n,0.21*n,0.08*n,w*n];
  const T={type:'K2',typeLabel:'K2 月结客户（不买单号，网点垫资）',types:{K1:'K1',K2:'K2',DW:'直联分润件（得物）'},days:30,prevDays:31,
    period:{kind:'month',from:'2026-11-01',to:'2026-11-30',label:'2026 年 11 月',prevLabel:'10 月'},cols:['cur','l1','type','prov','w','n','inc','online','op','pub','wt'],
    rows:[row(1,'K2-甲','K2','浙江省',0.8,9000,2.5,2.2),row(1,'K2-乙','K2','四川省',0.8,4000,2.3,2.7),row(1,'K2-丙','K2','广东省',0.8,100,2.4,2.5),row(0,'K2-甲','K2','浙江省',0.8,8000,2.5,2.3)],
    daily:[['2026-11-01',400,1000,950]],members:[],items:[]};
  const h=ctx.CReport.typeHtml(T,{});for(const s of ['K2 月结客户','一、客户排行','二、客户四象限','三、重量段','四、流向','五、流向 × 重量段','六、主要客户','月结：网点每月先垫资'])assert.ok(h.includes(s),s);assert.ok(!h.includes('NaN'));
  assert.equal(JSON.stringify(ctx.CReport.attachList(T,'all')),JSON.stringify(['K2-乙','K2-丙','K2-甲']));   // 亏损在前（亏得多的先）
  assert.equal(JSON.stringify(ctx.CReport.attachList(T,'main')),JSON.stringify(['K2-乙','K2-甲']));
  assert.equal(JSON.stringify(ctx.CReport.typeSheets(T).map(s=>s.name)),JSON.stringify(['客户排行','客户×省份×重量段','省份×重量段','每日']));
});
