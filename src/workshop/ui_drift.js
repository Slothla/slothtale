function workshopConfidence(reason){
 const parts=/^(\d+) 个独立场景，(\d+) 类情境，(\d+) 条反证$/.exec(reason);
 if(!parts)return reason;
 return t('{scenes} 个独立场景，{contexts} 类情境，{counter} 条反证',
  {scenes:workshopNumber(+parts[1]),contexts:workshopNumber(+parts[2]),counter:workshopNumber(+parts[3])});
}

// W6 owns selection, evidence verification, locks and the decision history.
function workshopDriftPage({page,job,p,model,button,field,select,bar,focus,change}){
 const rows=job.timeline(),history=job.decisions();
 const classes={growth:t('成长'),stable:t('稳定'),situational:t('情境特例'),drift:t('疑似漂移'),contradiction:t('矛盾'),unknown:t('未知')};
 const labels={keep:t('保留这段成长'),exclude:t('排除这段漂移'),unsure:t('暂不确定'),temporary:t('临时情境'),edit:t('手动修改'),lock:t('锁定'),unlock:t('解锁'),auto:t('自动判断')};
 const scopes={ooc:t('出戏讨论'),dream:t('梦境'),npc:t('其他角色台词'),hypothesis:t('假设'),work:t('工作@@聊天内容'),mixed:t('混合内容'),
  player:t('玩家发言'),narrator:t('旁白'),quote:t('引用'),temporary:t('临时扮演'),protocol:t('输出格式'),story:t('故事背景'),real:t('现实背景'),'mixed-rel':t('人际片段')};
 const excluded=job.directory().filter(r=>!r.eligible);
 const first=wsEl(page,'details');
 wsEl(first,'summary',t('已排除 · {n} 条',{n:workshopNumber(excluded.length)}));
 first.ontoggle=()=>{
  if(!first.open||first.childElementCount>1)return;
  for(const item of excluded){
   wsEl(first,'small',t('第 {n} 条 · {scope}',{n:workshopNumber(item.order),scope:scopes[item.scope]}));
   wsEl(first,'blockquote',item.quote,'wk-text');
  }
 };
 if(history.length){
  const undo=wsEl(page,'article',null,'wk-stack');
  const choices=history.slice(0,-1).map((h,i)=>[String(i+1),t('第 {n} 次 · {dimension} · {action}',
   {n:workshopNumber(i+1),dimension:rows.find(r=>r.id===h.id).dimension,action:labels[h.action]})]);
  const to=select(undo,t('回到之前的决定'),[['0',t('最初判断')],...choices],String(history.length-1));
  button(undo,t('回退决定'),()=>change(()=>{job.rollback(+to.value);}));
 }
 const versions=p.versions.filter(v=>model.get(v.model,'workshop.reconstruction.rules').present);
 if(versions.length){
  const line=bar(page);
  const old=select(line,t('候选记录'),versions.map((v,i)=>[v.id,t('第 {n} 版',{n:workshopNumber(i+1)})]),versions.at(-1).id);
  button(line,t('恢复这版决定'),()=>change(()=>{job.restore(old.value);}));
 }
 if(!rows.length)wsEl(page,'p',t('没有提炼出可核对的结论，请换用更完整的记录。'),'wk-warning');
 let anchor;
 for(const [title,personal] of [[t('人格与表现'),true],[t('关系与经历'),false]]){
  const items=rows.filter(row=>['trait','appearance','world'].includes(row.kind)===personal);
  wsEl(page,'h3',title+' · '+workshopNumber(items.length));
  const list=wsEl(page,'div',null,'wk-stack wk-timeline');
  for(const row of items){
   const item=wsEl(list,'article',null,'wk-stack');
   if(row.id===focus)anchor=item;
   const line=wsEl(item,'div',null,'wk-identity');
   wsEl(line,'strong',row.dimension+' · '+classes[row.classification]);
   const selected=row.selected?t('已选'):t('未选');
   wsEl(line,'span',selected+' · '+labels[row.locked?'lock':row.action]);
   const start=row.chronology[0],end=row.chronology.at(-1);
   const range=(a,b)=>a===b?workshopNumber(a):[a,b].map(workshopNumber).join('–');
   wsEl(item,'small',t('阶段 {stage} · 第 {order} 条',{stage:range(start.stage,end.stage),order:range(start.order,end.order)}));
   if(row.prior.length)wsEl(item,'blockquote',t('此前 · {quote}',{quote:row.prior.at(-1).quote}),'wk-text');
   wsEl(item,'p',row.text,'wk-text');
   if(row.originalText)workshopText(item,t('改写前'),row.originalText);
   const status=row.limited?t('依据有限'):row.counter.length?t('存在冲突'):t('依据充分');
   wsEl(item,'small',status+' · '+workshopConfidence(row.confidenceReason));
   for(const seed of row.conflicts)workshopText(item,t('与原卡不同 · {field}',{field:workshopField(seed.path)}),seed.text);
   const detail=wsEl(item,'details');
   wsEl(detail,'summary',t('查看原话证据'));
   detail.ontoggle=async()=>{
    if(!detail.open||detail.childElementCount>1)return;
    const body=wsEl(detail,'div',t('正在核对原件…'),'wk-stack');
    try{
     const evidence=await job.evidence(row.id);
     body.replaceChildren();
     for(const [k,text] of [['support',t('支持')],['counter',t('反证')],['before',t('之前的表现')]]){
      wsEl(body,'strong',text+' · '+workshopNumber(evidence[k].length));
      for(const ref of evidence[k]){
       const n=workshopNumber(ref.order);
       const location=ref.messageTime?t('第 {n} 条 · 消息时间 {time}',{n,time:workshopDate(ref.messageTime)}):t('第 {n} 条',{n});
       wsEl(body,'small',location);
       wsEl(body,'blockquote',ref.ref.quote,'wk-text');
      }
     }
    }catch{body.textContent=t('原件核对失败，请重新选择原文件。');}
   };
   const act=(action,text)=>change(()=>{job.decide(row.id,action,text);return row.id;});
   if(row.locked){button(item,t('解锁'),()=>act('unlock'));continue;}
   const canKeep=row.verified&&!(row.limited&&row.kind==='trait');
   if(!canKeep)wsEl(item,'small',t('证据不足，不能作为稳定结论。'));
   const choices=bar(item);
   for(const action of ['keep','exclude','unsure','temporary','lock']){
    const b=button(choices,labels[action],()=>act(action));
    b.disabled=!canKeep&&['keep','lock'].includes(action);
    b.setAttribute('aria-pressed',String(row.action===action));
   }
   if(canKeep&&row.kind!=='appearance'){
    const edit=wsEl(item,'details');wsEl(edit,'summary',t('手动修改'));
    const input=field(edit,t('请按原话改写，最多 500 字'),'textarea');
    input.rows=3;input.maxLength=500;input.value=row.text;
    button(edit,t('应用改写'),()=>act('edit',input.value));
   }
  }
 }
 if(anchor){
  anchor.tabIndex=-1;
  requestAnimationFrame(()=>{if(anchor.isConnected){anchor.focus();anchor.scrollIntoView({block:'center'});}});
 }
}
