/* 「客户报告」页：选客户、期间（按天 / 按月 / 按季度）、流向图样式；预览、导出 PDF（服务端 Chrome）、打印、导出 Excel、改客户类型。 */
const CR={status:null,list:null,listKey:null,l1:'',kind:'month',month:'',quarter:'',from:'',to:'',map:'tile',data:null,loading:false,error:null,seq:0,pdfBusy:false};
function crMonths(){const s=CR.status;if(!s?.from)return [];const out=[];let [y,m]=s.from.slice(0,7).split('-').map(Number);const [ey,em]=s.to.slice(0,7).split('-').map(Number);
  while(y<ey||(y===ey&&m<=em)){out.push(`${y}-${String(m).padStart(2,'0')}`);m++;if(m>12){m=1;y++}}return out.reverse()}
function crQuarters(){return [...new Set(crMonths().map(m=>`${m.slice(0,4)}-Q${Math.ceil(+m.slice(5)/3)}`))]}
function crReq(){const r={l1:CR.l1,kind:CR.kind};if(CR.kind==='month')r.month=CR.month;else if(CR.kind==='quarter')r.quarter=CR.quarter;else{r.from=CR.from;r.to=CR.to}return r}
function crRange(){if(CR.kind==='month'){const [y,m]=CR.month.split('-').map(Number);return [CR.month+'-01',`${CR.month}-${String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0')}`]}
  if(CR.kind==='quarter'){const y=+CR.quarter.slice(0,4),q=+CR.quarter.slice(-1);return [`${y}-${String(3*q-2).padStart(2,'0')}-01`,`${y}-${String(3*q).padStart(2,'0')}-${String(new Date(Date.UTC(y,3*q,0)).getUTCDate()).padStart(2,'0')}`]}
  return [CR.from,CR.to]}
async function crInit(){CR.loading=true;render();try{CR.status=await api('profit/status');if(!CR.status.days)throw Error('尚无盈亏数据，请先同步盈亏明细');
    const ms=crMonths(),last=CR.status.to,full=ms.find(m=>{const [y,mo]=m.split('-').map(Number);return `${m}-${String(new Date(Date.UTC(y,mo,0)).getUTCDate()).padStart(2,'0')}`<=last});
    CR.month=CR.month||full||ms[0];CR.quarter=CR.quarter||`${CR.month.slice(0,4)}-Q${Math.ceil(+CR.month.slice(5)/3)}`;CR.to=CR.to||last;CR.from=CR.from||last.slice(0,8)+'01';await crList()}
  catch(e){CR.error=e.message}finally{CR.loading=false;render()}}
async function crList(){const [a,b]=crRange(),key=a+b;if(CR.listKey===key)return;CR.listKey=key;
  try{const d=await api('profit/customers',{from:a,to:b,biz:'nodirect'}),I=Object.fromEntries(d.cols.map((k,i)=>[k,i])),m=new Map;
    d.rows.forEach(r=>{const k=r[I.l1];if(!k||k==='-')return;m.set(k,(m.get(k)||0)+r[I.n])});CR.list=[...m].sort((x,y)=>y[1]-x[1])}catch(e){CR.list=[];toast(e.message)}}
async function crLoad(){if(!CR.l1){toast('请先选择客户');return}const g=++CR.seq;CR.loading=true;CR.error=null;render();
  try{const d=await api('creport/report',crReq());if(g!==CR.seq)return;CR.data=d}catch(e){if(g===CR.seq){CR.error=e.message;CR.data=null}}finally{if(g===CR.seq){CR.loading=false;render()}}}
async function crPdf(){if(!CR.data||CR.pdfBusy)return;CR.pdfBusy=true;render();
  try{const res=await fetch('/api/v2/creport/pdf',{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':st.token},body:JSON.stringify({...crReq(),map:CR.map})});
    if(!res.ok)throw Error((await res.json()).error||'生成 PDF 失败');const url=URL.createObjectURL(await res.blob()),a=document.createElement('a');a.href=url;a.download=`客户利润分析报告-${CR.data.name}-${CR.data.period.label}.pdf`;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove()},1000)}
  catch(e){toast(e.message)}finally{CR.pdfBusy=false;render()}}
function crPrintUrl(){const q=new URLSearchParams({...crReq(),map:CR.map});return '/creport.html?'+q}
function renderCReport(){
  if(!CR.status&&!CR.loading&&!CR.error){crInit();return}
  const ms=crMonths(),qs=crQuarters(),types=CR.data?.types||{K1:'K1 预付款充值客户',K2:'K2 月结客户',CK:'CK 窗口客户',OT:'其他直营客户',SM:'业务员',A:'承包区',XS:'其他下级网点',NO:'无对象'};
  const per=CR.kind==='month'?`<select id="crMonth" class="btn" aria-label="月份">${ms.map(m=>opt(m,m===CR.month,m.replace('-',' 年 ')+' 月')).join('')}</select>`
    :CR.kind==='quarter'?`<select id="crQuarter" class="btn" aria-label="季度">${qs.map(q=>opt(q,q===CR.quarter,q.replace('-Q',' 年第 ')+' 季度')).join('')}</select>`
    :`<input id="crFrom" class="btn" type="date" value="${esc(CR.from)}" aria-label="开始日期"> 至 <input id="crTo" class="btn" type="date" value="${esc(CR.to)}" aria-label="结束日期">`;
  const head=`<section class="panel"><div class="panel-head"><h2>客户利润分析报告</h2><span class="hint">单个客户的价格、成本结构、重量段、流向和调价建议，并与上一期对比</span></div>
   <div class="cr-bar"><label>客户 <input id="crName" class="btn" list="crNames" value="${esc(CR.l1)}" placeholder="输入或选择结算对象" style="min-width:220px"></label>
    <datalist id="crNames">${(CR.list||[]).slice(0,800).map(([k,n])=>`<option value="${esc(k)}">${int(n)} 票</option>`).join('')}</datalist>
    <span class="seg">${[['day','按天'],['month','按月'],['quarter','按季度']].map(([k,v])=>`<button data-crkind="${k}" aria-pressed="${CR.kind===k}">${v}</button>`).join('')}</span>${per}
    <label>流向图 <select id="crMap" class="btn"><option value="tile" ${CR.map==='tile'?'selected':''}>省份方块图</option><option value="geo" ${CR.map==='geo'?'selected':''} ${window.CReportGeo?'':'disabled'}>真实地图轮廓${window.CReportGeo?'':'（地图数据未安装）'}</option></select></label>
    ${btn(CR.loading?'正在生成…':'生成报告','data-crgen'+(CR.loading?' disabled':''))}
    ${CR.data?btn(CR.pdfBusy?'正在生成 PDF…':'导出 PDF','data-crpdf'+(CR.pdfBusy?' disabled':''))+`<a class="btn" href="${esc(crPrintUrl())}" target="_blank" rel="noopener">打印</a>`+btn('导出 Excel','data-crxlsx'):''}</div>
   ${CR.data?`<div class="cr-bar hint">客户类型：<select id="crType" class="btn" aria-label="客户类型">${Object.entries(types).map(([k,v])=>opt(k,k===CR.data.type,v)).join('')}</select>${CR.data.typeManual?`（手工指定，${btn('恢复自动','data-crtypeauto')}）`:'（按名称和结算对象类型自动判断，可手工改）'}</div>`:''}</section>`;
  if(CR.error){$('#app').innerHTML=head+`<section class="panel" role="alert"><p>${esc(CR.error)}</p></section>`;return}
  if(!CR.data){$('#app').innerHTML=head+`<section class="panel"><p class="hint" role="status">${CR.loading?'正在生成报告…':'选择客户和期间后点「生成报告」。'}</p></section>`;return}
  CReport.ensureCss();$('#app').innerHTML=head+`<div class="cr-body${CR.loading?' pending':''}">${CReport.html(CR.data,{map:CR.map})}</div>`;CReport.bindTips($('#app .cr-body'));
}
document.addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||t.disabled)return;const d=t.dataset;
  if(d.crgo!==undefined){st.page='creport';CR.l1=d.crgo;CR.data=null;if(!CR.status){await crInit()}crLoad();return}
  if(st.page!=='creport')return;
  if(d.crkind){CR.kind=d.crkind;CR.listKey=null;crList().then(render);render();return}
  if(d.crgen!==undefined){CR.l1=($('#crName')?.value||'').trim();crLoad();return}
  if(d.crpdf!==undefined){crPdf();return}
  if(d.crxlsx!==undefined){pfDownload(CReport.sheets(CR.data),`客户利润分析-${CR.data.name}-${CR.data.period.label}.xlsx`);return}
  if(d.crtypeauto!==undefined){try{await api('creport/type',{l1:CR.data.name,type:''});crLoad()}catch(x){toast(x.message)}return}
});
document.addEventListener('change',async e=>{if(st.page!=='creport')return;const id=e.target.id,v=e.target.value;
  if(id==='crMonth'){CR.month=v;CR.listKey=null;await crList();render()}else if(id==='crQuarter'){CR.quarter=v;CR.listKey=null;await crList();render()}
  else if(id==='crFrom'||id==='crTo'){CR[id==='crFrom'?'from':'to']=v;CR.listKey=null;await crList();render()}
  else if(id==='crName')CR.l1=v.trim();
  else if(id==='crMap'){CR.map=v;render()}
  else if(id==='crType'){try{await api('creport/type',{l1:CR.data.name,type:v});crLoad()}catch(x){toast(x.message)}}
});
