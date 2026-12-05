'use strict';
// 三条线报价：底线 / 全成本 / 建议价。新客户与老客户测算共用。
// 全成本 = 长期必须覆盖（含公共成本、实际平均政策）；底线 = 新增件真正多花的钱（新客户），或客户流失后网点的损失（老客户）；
// 建议价 = 全成本 + 目标利润。闲置费、普惠跳档按政策手册与本月进度计算（PF.policy.marginal）。
const LN={idle:true,tier:true};
const lnM=()=>PF.policy?.marginal||null;
// 普惠：按当天总票数分档，全部票按同一档结算
function lnRate(n){const m=lnM();if(!m?.tiers?.length)return 0;for(const t of m.tiers)if(t.hi==null||n<=t.hi)return t.rate;return m.tiers[m.tiers.length-1].rate}
function lnSite(){const m=lnM();return m?(m.avgDaily||m.dailyTickets||0):0}
// 新增一票的面单政策（正数为补贴）；没有政策手册时返回 null
function lnMarg(w){const m=lnM();if(!m)return null;const b=m.bands.find(x=>w<=x.w)||m.bands[m.bands.length-1];return b.total}
// 本月闲置费：缺口内每一票少罚 / 多罚 perTicket。新客户的量超过剩余天数的缺口时按比例折算。
function lnIdle(daily,retain){const m=lnM(),i=m?.idle?.[0];if(!LN.idle||!i||i.shortfall<=0)return 0;
  if(retain)return i.perTicket;const add=daily*(m.daysLeft||0);return add>0?i.perTicket*Math.min(1,i.shortfall/add):0}
// 普惠跳档：新客户让网点升档时存量件多拿的返利摊到新件；老客户流失让网点降档时剩下的件少拿的返利摊到该客户
function lnTier(daily,retain){if(!LN.tier||!daily||!lnM())return 0;const S=lnSite();
  return retain?Math.max(0,(S-daily)*(lnRate(S)-lnRate(S-daily)))/daily:Math.max(0,S*(lnRate(S+daily)-lnRate(S)))/daily}
function lnTarget(full,mode,val){return mode==='pct'?full*(+val||0)/100:(+val||0)}

// o: {isNew, full, marg, pub, polDiff, idle, tier, floor, sug, target, month, daily, cur}
function lnCards(o){const card=(l,v,c,s)=>`<div class="ln-card" style="--c:${c}"><span>${l}</span><b class="num">${v==null?'—':f3(v)}</b><i>${s}</i></div>`;
  const verdict=o.cur==null?'':o.cur>=o.full?'<span class="badge down">高于全成本：健康</span>':o.cur>=o.floor?'<span class="badge warn">在底线和全成本之间：只赚边际</span>':'<span class="badge up">低于底线：必须涨价</span>';
  return `<div class="ln-cards">${card(o.isNew?'底线（新增件真正多花的钱）':'挽留底线（客户走了网点的损失）',o.floor,'var(--r2)',o.isNew?'低于它，每多接一票就多亏':'低于它，不如让客户走')}
   ${card('全成本（长期必须覆盖）',o.full,'var(--accent)',`含线下操作、公共成本 ${f3(o.pub)}`)}
   ${card('建议价',o.sug,'var(--g2)',`全成本 + 目标利润 ${f3(o.target)}${o.month?`；每月约 ${int(o.target*o.month)} 元`:''}`)}
   ${o.cur!=null?card('当前实收',o.cur,'var(--ink2)',verdict):card('可让价空间',o.sug-o.floor,'var(--warn)',o.month?`建议价到底线；每月 ${int((o.sug-o.floor)*o.month)} 元`:'建议价到底线')}</div>`}
function lnSteps(o){return o.isNew?[['全成本',o.full,1],['− 公共成本（固定，不随件量变）',-o.pub],['政策：新客户只拿通用政策，没有一客一价等专属政策',o.polDiff],['= 新增件成本',o.marg,1],
    ['− 本月闲置费少罚',-o.idle],['− 普惠跳档：存量件多拿的返利摊到新件',-o.tier],['= 底线',o.floor,1]]
  :[['全成本',o.full,1],['− 公共成本（客户走了也省不掉）',-o.pub],['= 客户自己的变动成本',o.marg,1],['− 流失后闲置费多罚',-o.idle],['− 流失后普惠降档，剩下的件少拿',-o.tier],['= 挽留底线',o.floor,1]]}
function lnWaterfall(o){let run=0;const pts=lnSteps(o).map(([k,v,base])=>{if(base){run=v;return [k,0,v,v,1]}const a=run;run+=v;return [k,a,run,v,0]});
  const xs=pts.flatMap(p=>p[4]?[p[2]]:[p[1],p[2]]),lo=Math.min(...xs)-0.3,hi=Math.max(...xs)+0.05,X=v=>(Math.max(v,lo)-lo)/(hi-lo)*100;
  return `<div class="pfp-wf ln-wf">${pts.map(([k,a,b,v,base])=>{const l=X(Math.min(a,b)),w=Math.max(X(Math.max(a,b))-l,0.5);
    return `<span>${k}</span><div class="pfp-tr" title="${k}：${base?f3(v):signed(v)}"><i class="${base?(k.includes('底线')?'neg':'base'):v>0?'neg':'pos'}" style="left:${l}%;width:${w}%"></i></div><span class="num">${base?f3(v):signed(v)}</span>`}).join('')}</div>`}
function lnNotes(o){const m=lnM(),out=[],S=lnSite();
  if(!m)return ['尚未导入网点政策手册：新增件政策按实际平均值，闲置费、普惠跳档不计。'];
  if(o.isNew&&o.polDiff)out.push(`新客户按「新增一票」的通用政策算（普惠 ${f3(m.puhuiTier?.rate)}、1~1.5kg 补贴、1~3kg 超基数、燃油、通票），拿不到一客一价等专属政策，比实际平均${o.polDiff>0?'贵':'便宜'} ${f3(Math.abs(o.polDiff))} 元/票。`);
  const i=m.idle?.[0];
  if(LN.idle&&i&&i.shortfall>0)out.push(`本月闲置费：指标 ${int(i.target)} 票，按日均 ${int(i.avgDaily)} 预计差 ${int(i.shortfall)} 票（罚约 ${int(i.penalty)} 元）。${o.isNew?'新增':'客户少发'}的每一票${o.isNew?'少罚':'多罚'} ${f3(i.perTicket)} 元${o.isNew&&o.idle<i.perTicket?`；客户的量超过剩余 ${m.daysLeft} 天的缺口，折合 ${f3(o.idle)} 元/票`:''}。<b>只对 ${esc(m.month)} 有效</b>，下个月要看新指标。`);
  else if(LN.idle&&i)out.push('本月闲置费预计已达标，不计。');
  if(LN.tier&&o.daily){const d=o.daily,S2=o.isNew?S+d:S-d;
    out.push(lnRate(S2)!==lnRate(S)?`网点日均 ${int(S)} → ${int(S2)} 票，普惠 ${f3(lnRate(S))} → ${f3(lnRate(S2))}，${o.isNew?'存量件每天多拿':'剩下的件每天少拿'} ${int(Math.abs(o.tier*d))} 元，摊到每票 ${f3(o.tier)}。`
      :`网点日均 ${int(S)} 票，${o.isNew?'加上':'去掉'}这个客户（${int(d)} 票/天）后仍在同一普惠档，不计跳档。`)}
  return out}
function lnStrategies(o){const S=[['保守（全成本 + 0.20）',o.full+0.2],[`标准（全成本 + 目标利润 ${f3(o.target)}）`,o.sug],['守量（全成本）',o.full],['抢量（底线和全成本的中点）',(o.floor+o.full)/2],['极限（底线 + 0.02）',o.floor+0.02]];
  if(o.cur!=null)S.unshift(['维持现价',o.cur]);const m=o.month||0;
  return `<table class="list ln-strat"><thead><tr><th>策略</th><th>单票价</th><th>单票利润（全成本口径）</th><th>月利润</th><th>比底线多</th><th>月贡献（底线口径）</th></tr></thead><tbody>
   ${S.map(([k,p])=>`<tr><td>${k}</td><td class="num"><b>${f3(p)}</b></td><td class="num ${p<o.full?'up':'down'}">${signed(p-o.full)}</td><td class="num ${p<o.full?'up':'down'}">${int((p-o.full)*m)}</td><td class="num">${signed(p-o.floor)}</td><td class="num">${int((p-o.floor)*m)}</td></tr>`).join('')}</tbody></table>`}
function lnPanel(o){if(o.full==null||!Number.isFinite(o.full))return '';
  const m=lnM(),i=m?.idle?.[0];
  return `<section class="lnp"><div class="ln-head"><h3>三条线</h3><span class="hint">按${o.isNew?'预计':'实际'}件量结构加权，元/票</span>
   <label class="hint"><input type="checkbox" data-lnidle ${LN.idle?'checked':''} ${i?'':'disabled'}> 计入本月闲置费${i&&i.shortfall>0?'':'（本月预计达标）'}</label>
   <label class="hint"><input type="checkbox" data-lntier ${LN.tier?'checked':''} ${m?'':'disabled'}> 计入普惠${o.isNew?'跳档':'降档'}</label></div>
   ${lnCards(o)}<div class="ln-grid"><div>${lnWaterfall(o)}<ul class="pfp-say">${lnNotes(o).map(x=>`<li>${x}</li>`).join('')}</ul></div><div class="tw">${lnStrategies(o)}</div></div></section>`}
// 按件量加权汇总各格的三条线
function lnSum(rows){const w=rows.reduce((s,r)=>s+(r.full==null?0:r.n),0)||1,sum=k=>rows.reduce((s,r)=>s+(r.full==null||r[k]==null?0:r[k]*r.n),0)/w;
  return {full:sum('full'),marg:sum('marg'),floor:sum('floor'),sug:sum('sug'),cur:sum('cur'),polDiff:sum('polDiff'),n:w}}

document.addEventListener('change',e=>{const t=e.target;if(st.page!=='cquote')return;
  if(t.hasAttribute('data-lnidle')){LN.idle=t.checked;render();return}
  if(t.hasAttribute('data-lntier')){LN.tier=t.checked;render();return}});
