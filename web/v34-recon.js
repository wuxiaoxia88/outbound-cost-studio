'use strict';
// 两套数据逐日对账（利润页）：出港账单 × 总部盈亏明细，差异按原因分类；超过阈值标红，可下载运单清单。
const RC={data:null,loading:false,error:null};
async function rcLoad(){if(RC.data||RC.loading)return;RC.loading=true;
  try{RC.data=await api('profit/recon')}catch(e){RC.error=e.message}RC.loading=false;pfRefresh()}
const RC_KIND={hqOnly:'总部有出港无',shipOnly:'出港有总部无',unexp:'说不清的中转费差额',dp:'派费不一致',heavy:'出港重量更重',vas:'拦截退改多扣中转费'};
function rcPanel(){const d=RC.data;if(RC.error)return `<section class="panel"><p class="hint">对账未读取：${esc(RC.error)}</p></section>`;
  if(!d)return '';if(!d.rows.length)return `<section class="panel"><div class="panel-head"><h2>两套数据对账</h2></div><p class="hint">还没有对账结果：盈亏明细重算后自动生成。</p></section>`;
  const rows=d.rows,sum=k=>rows.reduce((s,r)=>s+(r[k]||0),0),own=sum('own'),bad=rows.filter(r=>r.flags.length),last=rows[rows.length-1];
  const chip=(l,v,s,cls='')=>`<div class="kpi"><span class="k">${l}</span><span class="v num ${cls}">${v}</span><span class="s">${s}</span></div>`;
  const cell=(r,k,v,f)=>{const on=r.flags.includes(f);return `<td class="num ${on?'up':''}">${v}${on||(k&&(r[k]||0)>0&&f==='unexp')?` <button class="linkish hint" data-rcdl="${r.day}|${f}" title="下载运单清单">⤓</button>`:''}</td>`};
  const L=d.limits;
  return `<section class="panel rc"><details ${last.flags.length?'open':''}><summary class="panel-head"><h2>两套数据对账</h2><span class="hint">出港账单 × 总部盈亏明细，近 ${rows.length} 个明细日；${last.flags.length?`<b class="up">${esc(last.day)} 有 ${last.flags.length} 项超过阈值</b>`:`${esc(last.day)} 正常`}；点开看每日明细</span></summary>
   <section class="kpis pf-kpis">${chip('票数对得上',pct(own?1-sum('hqOnly')/own:1,2),`总部有出港无 ${int(sum('hqOnly'))} 票；出港有总部无 ${int(sum('shipOnly'))} 票`)}
    ${chip('拦截/退改多扣中转费',int(sum('vasAmt'))+' 元',`${int(sum('vasN'))} 票；网点自己承担，已计入成本`)}${chip('出港重量更重多扣',int(sum('heavyAmt'))+' 元',`${int(sum('heavyN'))} 票；重量以出港账单为准`)}
    ${chip('说不清的差额',int(sum('unexpAmt'))+' 元',`${int(sum('unexpN'))} 票`)}${chip('超过阈值的天数',bad.length+' 天','',bad.length?'up':'')}</section>
   <p class="hint">口径：出港中转费 = 总部中转费 − 包月费 − 出车费。提醒阈值：总部有出港无 > ${L.hqOnly} 票、出港有总部无 > ${L.shipOnly} 票、说不清 > ${L.unexpN} 票或 > ${L.unexpAmt} 元、派费不一致 > ${L.dpAmt} 元或 > ${pct(L.dpShare,0)}、出港更重多扣 > ${L.heavyAmt} 元、拦截退改多扣超过前 7 天中位数 ${L.vasRatio} 倍；超过时进每日 Bark。⤓ 下载当天该类运单。</p>
   <div class="tw pf-scroll" style="max-height:420px"><table class="list"><thead><tr><th>日期</th><th>本网点件</th><th>总部有出港无</th><th>出港有总部无</th><th>拦截/退改 票</th><th>多扣中转</th><th>出港更重 票</th><th>多扣中转</th><th>说不清 票</th><th>金额</th><th>派费不一致 票</th><th>金额</th><th>状态</th></tr></thead><tbody>
   ${rows.slice().reverse().map(r=>`<tr><td>${esc(r.day)}</td><td class="num">${int(r.own)}</td>${cell(r,'hqOnly',int(r.hqOnly),'hqOnly')}${cell(r,'shipOnly',int(r.shipOnly),'shipOnly')}<td class="num">${int(r.vasN)}</td>${cell(r,'',int(r.vasAmt),'vas')}
    <td class="num">${int(r.heavyN)}</td>${cell(r,'',int(r.heavyAmt),'heavy')}${cell(r,'unexpN',int(r.unexpN),'unexp')}<td class="num ${r.flags.includes('unexp')?'up':''}">${int(r.unexpAmt)}</td>${cell(r,'',int(r.dpN),'dp')}<td class="num ${r.flags.includes('dp')?'up':''}">${int(r.dpAmt)}</td>
    <td>${r.flags.length?`<span class="badge up" title="${esc(r.flags.map(f=>RC_KIND[f]).join('、'))}">提醒</span>`:'<span class="badge down">正常</span>'}</td></tr>`).join('')}</tbody></table></div></details></section>`}
async function rcDownload(day,kind){try{const d=await api('profit/recon/waybills',{day,kind});if(!d.rows.length){toast('这一天没有这类运单');return}
  pfDownload([{name:RC_KIND[kind].slice(0,31),headers:d.headers,rows:d.rows}],`对账_${day}_${RC_KIND[kind]}.xlsx`)}catch(e){toast(e.message)}}
document.addEventListener('click',e=>{if(st.page!=='profit')return;const t=e.target.closest('[data-rcdl]');if(!t)return;e.preventDefault();const [day,kind]=t.dataset.rcdl.split('|');rcDownload(day,kind)});
