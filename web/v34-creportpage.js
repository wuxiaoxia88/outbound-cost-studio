/* 「客户报告」页：选客户、期间（按天 / 按月 / 按季度）、流向图样式；预览、导出 PDF（服务端 Chrome）、打印、导出 Excel、改客户类型。 */
const CR={mode:'cust',type:'K2',attach:'main',tdata:null,ttypes:{K1:'K1 预付款充值客户',K2:'K2 月结客户',CK:'CK 窗口客户',OT:'其他直营客户',SM:'业务员',DW:'直联分润件（得物）',ZL:'直链分润件（按项目）',A:'承包区',XS:'其他下级网点'},status:null,list:null,listKey:null,l1:'',kind:'month',month:'',quarter:'',from:'',to:'',map:'tile',data:null,loading:false,error:null,seq:0,pdfBusy:false};
function crMonths(){const s=CR.status;if(!s?.from)return [];const out=[];let [y,m]=s.from.slice(0,7).split('-').map(Number);const [ey,em]=s.to.slice(0,7).split('-').map(Number);
  while(y<ey||(y===ey&&m<=em)){out.push(`${y}-${String(m).padStart(2,'0')}`);m++;if(m>12){m=1;y++}}return out.reverse()}
function crQuarters(){return [...new Set(crMonths().map(m=>`${m.slice(0,4)}-Q${Math.ceil(+m.slice(5)/3)}`))]}
function crPer(){const r={kind:CR.kind};if(CR.kind==='month')r.month=CR.month;else if(CR.kind==='quarter')r.quarter=CR.quarter;else{r.from=CR.from;r.to=CR.to}return r}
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
    d.rows.forEach(r=>{const k=r[I.l1];if(!k||k==='-')return;const o=m.get(k)||{name:k,n:0,t:r[I.t]};o.n+=r[I.n];m.set(k,o)});CR.list=[...m.values()].sort((x,y)=>y.n-x.n)}catch(e){CR.list=[];toast(e.message)}}
/* 客户搜索下拉：与成本分析的客户搜索同一套交互（输入即筛选、高亮、↑↓ 选择、回车 / 点击即生成） */
let crIdx=-1,crMatches=[];
function crTag(x){const n=x.name.toUpperCase();return n.includes('CK')?'窗口客户':n.startsWith('K1')?'K1 预付款':n.startsWith('K2')?'K2 月结':x.t==='业务员'?'业务员':x.t==='下级网点'?'下级网点':'直营'}
function crComboClose(){const l=$('#crList'),i=$('#crSearch');if(l)l.hidden=true;if(i){i.setAttribute('aria-expanded','false');i.removeAttribute('aria-activedescendant')}}
function crComboRender(reset=true){const input=$('#crSearch'),list=$('#crList');if(!input||!list)return;const q=input.value.trim().toLocaleLowerCase();
  const all=(CR.list||[]).filter(x=>x.name.toLocaleLowerCase().includes(q));crMatches=all.slice(0,12);if(reset)crIdx=-1;
  const mark=n=>{const i=n.toLocaleLowerCase().indexOf(q);return q&&i>=0?esc(n.slice(0,i))+'<mark>'+esc(n.slice(i,i+q.length))+'</mark>'+esc(n.slice(i+q.length)):esc(n)};
  list.innerHTML=!CR.list?'<div class="more-hint">正在读取客户…</div>':crMatches.map((x,i)=>`<div class="opt ${i===crIdx?'active':''}" id="cr-option-${i}" role="option" aria-selected="${i===crIdx}" data-crpick="${esc(x.name)}"><span class="nm" title="${esc(x.name)}">${mark(x.name)}</span><span class="meta num">${int(x.n)}票</span><span class="tag">${esc(crTag(x))}</span></div>`).join('')
    +(all.length>12?`<div class="more-hint">还有 ${all.length-12} 个，继续输入缩小范围</div>`:!all.length?'<div class="more-hint">这个期间没有匹配的客户</div>':'');
  list.hidden=false;input.setAttribute('aria-expanded','true');if(crIdx>=0){input.setAttribute('aria-activedescendant','cr-option-'+crIdx);list.children[crIdx]?.scrollIntoView({block:'nearest'})}else input.removeAttribute('aria-activedescendant')}
function crPick(name){CR.l1=name;crComboClose();CR.data=null;crLoad()}
document.addEventListener('input',e=>{if(e.target.id==='crSearch')crComboRender()});
document.addEventListener('focusin',e=>{if(e.target.id==='crSearch')crComboRender()});
document.addEventListener('mousedown',e=>{if(e.target.closest('[data-crpick]'))e.preventDefault()});
document.addEventListener('click',e=>{const row=e.target.closest('[data-crpick]');if(row){crPick(row.dataset.crpick);return}if(!e.target.closest('.combo'))crComboClose()});
document.addEventListener('keydown',e=>{if(e.target.id!=='crSearch')return;if(e.key==='Escape'){crComboClose();return}
  if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();if($('#crList').hidden)crComboRender();crIdx=Math.max(0,Math.min(crMatches.length-1,crIdx+(e.key==='ArrowDown'?1:-1)));crComboRender(false)}
  if(e.key==='Enter'){e.preventDefault();const c=crMatches[crIdx]||crMatches.find(c=>c.name===e.target.value.trim())||(crMatches.length===1?crMatches[0]:null);if(c)crPick(c.name)}});
async function crLoad(){if(CR.mode==='type')return crLoadType();if(!CR.l1){toast('请先在客户搜索框里选择客户');$('#crSearch')?.focus();return}const g=++CR.seq;CR.loading=true;CR.error=null;render();
  try{const d=await api('creport/report',crReq());if(g!==CR.seq)return;CR.data=d}catch(e){if(g===CR.seq){CR.error=e.message;CR.data=null}}finally{if(g===CR.seq){CR.loading=false;render()}}}
async function crLoadType(){const g=++CR.seq;CR.loading=true;CR.error=null;render();
  try{const d=await api('creport/typereport',{...crPer(),type:CR.type});if(g!==CR.seq)return;CR.tdata=d;CR.ttypes=d.types}catch(e){if(g===CR.seq){CR.error=e.message;CR.tdata=null}}finally{if(g===CR.seq){CR.loading=false;render()}}}
/* 类型汇总（可附单客户报告）：服务器后台生成一份 PDF，轮询进度 */
async function crBatch(){if(!CR.tdata||CR.pdfBusy)return;CR.pdfBusy=true;CR.pdfT0=Date.now();CR.prog=null;render();crPdfTimer=setInterval(crPdfTick,500);
  try{const {job}=await api('creport/batch',{...crPer(),type:CR.type,map:CR.map,attach:CR.attach==='none'?'':CR.attach});
    for(;;){await new Promise(r=>setTimeout(r,1500));const s=await api('creport/job',{job});CR.prog=s;crPdfTick();if(s.state==='error')throw Error(s.error||'生成 PDF 失败');if(s.state==='done')break}
    const res=await fetch('/api/v2/creport/jobfile',{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':st.token},body:JSON.stringify({job})});if(!res.ok)throw Error((await res.json()).error||'下载失败');
    const url=URL.createObjectURL(await res.blob()),a=document.createElement('a');a.href=url;a.download=`客户利润分析报告-${CR.tdata.typeLabel.replace(/（.*$/,'')}-${CR.tdata.period.label}.pdf`;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove()},1000);
    toast(`PDF 已生成，用时 ${Math.round((Date.now()-CR.pdfT0)/1000)} 秒`)}
  catch(e){toast(e.message)}finally{clearInterval(crPdfTimer);CR.pdfBusy=false;CR.prog=null;render()}}
function crGeo(){if(window.CReportGeo)return Promise.resolve();return new Promise((ok,no)=>{const s=document.createElement('script');s.src='/v34-chinamap.js?v='+(st.meta?.version||'');s.onload=ok;s.onerror=()=>no(Error('地图数据读取失败'));document.head.append(s)})}
let crPdfTimer=null;
function crPdfTick(){const el=$('#crPdfProg');if(!el||!CR.pdfBusy)return;const s=Math.round((Date.now()-CR.pdfT0)/1000),p=CR.prog;el.querySelector('b').textContent=s+' 秒';
  if(p&&p.total){el.querySelector('em').textContent=`，已读取 ${Math.min(p.done,p.total)} / ${p.total} 个客户的报告`;el.querySelector('i').style.width=Math.min(95,(p.done+1)/(p.total+1)*100)+'%'}
  else el.querySelector('i').style.width=Math.min(95,s/(CR.pdfEta||20)*100)+'%'}
async function crPdf(){if(!CR.data||CR.pdfBusy)return;CR.pdfBusy=true;CR.pdfT0=Date.now();render();crPdfTimer=setInterval(crPdfTick,500);
  try{const res=await fetch('/api/v2/creport/pdf',{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':st.token},body:JSON.stringify({...crReq(),map:CR.map})});
    if(!res.ok)throw Error((await res.json()).error||'生成 PDF 失败');const url=URL.createObjectURL(await res.blob()),a=document.createElement('a');a.href=url;a.download=`客户利润分析报告-${CR.data.name}-${CR.data.period.label}.pdf`;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove()},1000);
    CR.pdfEta=Math.max(8,Math.round((Date.now()-CR.pdfT0)/1000));toast(`PDF 已生成，用时 ${CR.pdfEta} 秒`)}
  catch(e){toast(e.message)}finally{clearInterval(crPdfTimer);CR.pdfBusy=false;render()}}
function crPrintUrl(){const q=CR.mode==='type'?new URLSearchParams({...crPer(),mode:'type',type:CR.type,map:CR.map,...(CR.attach==='none'?{}:{attach:CR.attach})}):new URLSearchParams({...crReq(),map:CR.map});return '/creport.html?'+q}
function renderCReport(){
  if(!CR.status&&!CR.loading&&!CR.error){crInit();return}
  const ms=crMonths(),qs=crQuarters(),types=Object.fromEntries(Object.entries(CR.data?.types||{K1:'K1 预付款充值客户',K2:'K2 月结客户',CK:'CK 窗口客户',OT:'其他直营客户',SM:'业务员',A:'承包区',XS:'其他下级网点',NO:'无对象'}).filter(([k])=>k!=='DW'&&k!=='ZL'));
  const isType=CR.mode==='type',has=isType?CR.tdata:CR.data;
  const per=CR.kind==='month'?`<select id="crMonth" class="btn" aria-label="月份">${ms.map(m=>opt(m,m===CR.month,m.replace('-',' 年 ')+' 月')).join('')}</select>`
    :CR.kind==='quarter'?`<select id="crQuarter" class="btn" aria-label="季度">${qs.map(q=>opt(q,q===CR.quarter,q.replace('-Q',' 年第 ')+' 季度')).join('')}</select>`
    :`<input id="crFrom" class="btn" type="date" value="${esc(CR.from)}" aria-label="开始日期"> 至 <input id="crTo" class="btn" type="date" value="${esc(CR.to)}" aria-label="结束日期">`;
  const pick=isType?`<div class="field"><span class="lab">类型</span><select id="crTypeSel" class="btn">${opt('ALL',CR.type==='ALL','全网点（全部类型）')}${Object.entries(CR.ttypes).map(([k,v])=>opt(k,k===CR.type,v)).join('')}</select></div>
    <div class="field"><span class="lab">导出 PDF 时附单客户报告</span><select id="crAttach" class="btn">${[['none','不附'],['main','主要客户（月票 ≥ 3,000 或月净利 ≥ ±2,000）'],['all','全部客户']].map(([k,v])=>opt(k,k===CR.attach,v)).join('')}</select></div>`:'';
  const head=`<section class="panel"><div class="panel-head"><h2>客户利润分析报告</h2><div class="seg">${[['cust','按客户'],['type','按类型']].map(([k,v])=>`<button data-crmode="${k}" aria-pressed="${CR.mode===k}">${v}</button>`).join('')}</div><span class="hint">${isType?'一类客户的汇总：排行、四象限、重量段、流向、主要客户；可附每个客户的单客户报告合成一份 PDF':'单个客户的价格、成本结构、重量段、流向和调价建议，并与上一期对比'}</span></div>
   <div class="cr-bar">${isType?pick:''}<div class="field cr-cust" ${isType?'hidden':''}><span class="lab">客户${CR.l1?`：<b>${esc(CR.l1)}</b>`:''}</span><div class="combo"><input id="crSearch" class="search" aria-label="搜索客户" role="combobox" aria-expanded="false" aria-controls="crList" aria-autocomplete="list" placeholder="${CR.l1?'换一个客户':'搜索客户'}（共 ${int((CR.list||[]).length)} 个，选中即生成）" autocomplete="off"><div id="crList" class="combo-list" role="listbox" hidden></div></div></div>
    <span class="seg">${[['day','按天'],['month','按月'],['quarter','按季度']].map(([k,v])=>`<button data-crkind="${k}" aria-pressed="${CR.kind===k}">${v}</button>`).join('')}</span>${per}
    <label>流向图 <select id="crMap" class="btn"><option value="tile" ${CR.map==='tile'?'selected':''}>省份方块图</option><option value="geo" ${CR.map==='geo'?'selected':''}>真实地图轮廓</option></select></label>
    ${btn(CR.loading?'正在生成…':'生成报告','data-crgen'+(CR.loading?' disabled':''))}
    ${has?btn(CR.pdfBusy?'正在生成 PDF…':'导出 PDF','data-crpdf'+(CR.pdfBusy?' disabled':''))+`<a class="btn" href="${esc(crPrintUrl())}" target="_blank" rel="noopener">打印</a>`+btn('导出 Excel','data-crxlsx'):''}</div>
   ${CR.pdfBusy?`<div class="cr-prog" id="crPdfProg" role="status"><span>正在服务器上生成 PDF… 已用 <b>0 秒</b><em>${isType&&CR.attach!=='none'?'，正在准备客户列表':''}</em>（${isType&&CR.attach!=='none'?'每个客户约 4 秒':'一般 10~20 秒；服务刚重启后的第一份会慢一些'}）</span><div class="bar"><i></i></div></div>`:''}
   ${!isType&&CR.data?`<div class="cr-bar hint">客户类型：<select id="crType" class="btn" aria-label="客户类型">${Object.entries(types).map(([k,v])=>opt(k,k===CR.data.type,v)).join('')}</select>${CR.data.typeManual?`（手工指定，${btn('恢复自动','data-crtypeauto')}）`:'（按名称和结算对象类型自动判断，可手工改）'}</div>`:''}</section>`;
  if(CR.error){$('#app').innerHTML=head+`<section class="panel" role="alert"><p>${esc(CR.error)}</p></section>`;return}
  if(!has){$('#app').innerHTML=head+`<section class="panel"><p class="hint" role="status">${CR.loading?'正在生成报告…':isType?'选择类型和期间后点「生成报告」。':'选择客户和期间后点「生成报告」。'}</p></section>`;return}
  CReport.ensureCss();$('#app').innerHTML=head+`<div class="cr-body${CR.loading?' pending':''}">${isType?CReport.typeHtml(CR.tdata,{map:CR.map}):CReport.html(CR.data,{map:CR.map})}</div>`;CReport.bindTips($('#app .cr-body'));
}
document.addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||t.disabled)return;const d=t.dataset;
  if(d.crgo!==undefined){st.page='creport';CR.l1=d.crgo;CR.data=null;if(!CR.status){await crInit()}crLoad();return}
  if(st.page!=='creport')return;
  if(d.crkind){CR.kind=d.crkind;CR.listKey=null;crList().then(render);render();return}
  if(d.crmode){CR.mode=d.crmode;render();return}
  if(d.crgen!==undefined){crLoad();return}
  if(d.crpdf!==undefined){CR.mode==='type'?crBatch():crPdf();return}
  if(d.crxlsx!==undefined){if(CR.mode==='type')pfDownload(CReport.typeSheets(CR.tdata),`客户利润分析-${CR.tdata.typeLabel.replace(/（.*$/,'')}-${CR.tdata.period.label}.xlsx`);else pfDownload(CReport.sheets(CR.data),`客户利润分析-${CR.data.name}-${CR.data.period.label}.xlsx`);return}
  if(d.crtypeauto!==undefined){try{await api('creport/type',{l1:CR.data.name,type:''});crLoad()}catch(x){toast(x.message)}return}
});
document.addEventListener('change',async e=>{if(st.page!=='creport')return;const id=e.target.id,v=e.target.value;
  if(id==='crMonth'){CR.month=v;CR.listKey=null;await crList();render()}else if(id==='crQuarter'){CR.quarter=v;CR.listKey=null;await crList();render()}
  else if(id==='crFrom'||id==='crTo'){CR[id==='crFrom'?'from':'to']=v;CR.listKey=null;await crList();render()}
  else if(id==='crMap'){CR.map=v;if(v==='geo'){try{await crGeo()}catch(x){toast(x.message);CR.map='tile'}}render()}
  else if(id==='crTypeSel'){CR.type=v;CR.tdata=null;crLoadType()}
  else if(id==='crAttach'){CR.attach=v;render()}
  else if(id==='crType'){try{await api('creport/type',{l1:CR.data.name,type:v});crLoad()}catch(x){toast(x.message)}}
});
