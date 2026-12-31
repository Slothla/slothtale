function quickWorkshopEstimate(engine,draft,task){
 const p=profile(),building=task==='build',tuning=task==='tune';
 const specs=building?[engine.compile,engine.opening]:[tuning?engine.tuneTask:engine.directions];
 const body=building?{...engine.tuneInput(draft),...engine.buildInput(draft)}:tuning?engine.tuneInput(draft):engine.directionInput(draft);
 // For the second request allow for the generated character and the brief. Use the
 // provider's own output budget, including any reasoning reserve, for both steps.
 let input=building?engine.compile.maxTokens+600:0,output=0;
 for(const spec of specs){
  const messages=[{role:'system',content:spec.instruction},{role:'user',content:JSON.stringify(body)}];
  input+=CacheLayoutV029.tokens(CacheLayoutV029.serialize(messages));
  output+=API.buildRequest({kind:'workshop',profile:p,messages,maxTokens:spec.maxTokens}).budgetInfo.total;
 }
 const local=cachePriceV029(p),catalog=openRouterCatalogPriceV031(p);
 const rates=importRatePerMillion[p.model]||eventEstimateRates[p.model];
 const incoming=local?.input??catalog?.input??rates?.[0],outgoing=catalog?.output??rates?.[1];
 const estimate=(incoming*input+outgoing*output)/1e6;
 const price=Number.isFinite(estimate)?t('按输出预算估算约 US${price}',{price:workshopPrice(estimate)}):t('单价未知，请以服务商账单为准');
 return t('主模型 {model} · {n} 次请求\n{price}（输入约 {input}，输出预算 {output} token）',
  {model:p.model,n:workshopNumber(specs.length),price,input:workshopNumber(input),output:workshopNumber(output)});
}

async function openQuickWorkshop(){
 if(!idle()||document.querySelector('dialog.quick-workshop'))return;
 if(!profile().model?.trim()||!keyFor())throw appError(t('请先到设置里的“连接模型”选择主模型、填写 API Key，再使用 AI快速创建。'),'CONNECTION');
 const engine=createQuickWorkshop({api:API,usage:Usage,id:uid,now:iso,resolveRoute:()=>{
  const p=profile();
  return {profile:p,key:keyFor(p)};
 }});
 const storageKey='sloth-workshop-quick-v1';
 let draft={idea:'',rows:[],selected:-1,summary:''},storageNotice='';
 try{
  const saved=localStorage.getItem(storageKey);
  if(saved)draft=await engine.restore(saved);
 }catch{storageNotice=t('上次的草稿无法读取。');}
 const dialog=wsEl(document.body,'dialog',null,'quick-workshop');
 dialog.setAttribute('aria-labelledby','quick-title');
 const header=wsEl(dialog,'header'),title=wsEl(header,'h2',t('AI快速创建'));
 title.id='quick-title';
 const close=button(header,t('关闭'),()=>{request?.abort();dialog.close();});
 const steps=wsEl(dialog,'ol'),body=wsEl(dialog,'section'),message=wsEl(dialog,'p',null,'quick-error');
 message.setAttribute('role','alert');
 const cost=wsEl(dialog,'p',null,'quick-cost'),actions=wsEl(dialog,'footer');
 const savedNotice=t('草稿暂存于此浏览器，创建后清除。');
 const notice=wsEl(dialog,'small',storageNotice||(draft.idea?savedNotice:''));
 let request=null,saving=false,step=draft.selected>=0?2:draft.rows.length?1:0;
 const labels=[t('说几句'),t('挑方向'),t('改概要'),t('看成品')];
 for(const label of labels)wsEl(steps,'li',label);
 function button(parent,text,action,klass){
  const b=wsEl(parent,'button',text,klass);b.type='button';b.onclick=action;return b;
 }
 const hasCredentials=()=>[draft.idea,draft.summary,...Object.values(draft.tuning||{})].some(workshopSourceHasCredentials);
 function checkpoint(){
  if(!draft.idea&&!draft.rows.length){
   try{localStorage.removeItem(storageKey);notice.textContent='';}catch{notice.textContent=t('草稿未能清除。');}
   return;
  }
  if(hasCredentials()){
   notice.textContent=t('文字中可能有密钥，请移除后再保存和发送。');return;
  }
  try{
   engine.checkpoint(draft,text=>localStorage.setItem(storageKey,text)).catch(()=>{
    notice.textContent=t('草稿没有保存，关闭前请复制文字。');
   });
   notice.textContent=savedNotice;
  }catch{notice.textContent=t('草稿没有保存，关闭前请复制文字。');}
 }
 function layout(index){
  step=index;
  for(const [i,item] of Array.from(steps.children).entries()){
   if(i===step)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current');
  }
  body.replaceChildren();actions.replaceChildren();message.textContent=cost.textContent='';
  dialog.scrollTop=0;body.scrollTop=0;
 }
 function price(action,task='directions',target=cost){
  const value=task==='directions'?draft.idea:draft.summary;
  action.disabled=!value.trim()||hasCredentials();
  try{target.textContent=quickWorkshopEstimate(engine,draft,task);}
  catch{target.textContent=t('请先在设置中选好主模型。');action.disabled=true;}
 }
 function changeDirection(rows,selected=-1){
  const discarded=!!draft.tuning;
  delete draft.tuning;
  const row=rows[selected];
  const summary=row?[row.name+' · '+row.identity,row.hook,row.relation,row.tone].join('\n'):'';
  Object.assign(draft,{rows,selected,summary});
  return discarded?t('方向已更换，原来的细调结果已清除。'):'';
 }
 function perspective(key,title,options,update){
  const label=wsEl(body,'label',null,'field');
  wsEl(label,'strong',title);
  const select=wsEl(label,'select');
  for(const [value,text] of options)wsEl(select,'option',text).value=value;
  select.value=draft[key]??options[0][0];
  select.onchange=()=>{draft[key]=select.value;update();checkpoint();};
 }
 function personality(update){
  const heading=wsEl(body,'strong',t('细调性格'));
  wsEl(body,'small',t('生成时以这里的内容为准，每项最多 {limit} 字。',{limit:workshopNumber(engine.tuneLimit)}));
  const labels={attention:t('注意什么'),interpretation:t('怎么解释'),priority:t('优先保护什么'),choice:t('怎么选'),
   voice:t('怎么表达'),motive:t('真实动机 / 给自己的解释'),pitfalls:t('容易写歪的方向'),daily:t('和玩家无关的日常')};
  for(const key of Object.keys(engine.tuneFields)){
   const label=wsEl(body,'label',null,'field');
   wsEl(label,'span',labels[key]);
   const input=wsEl(label,'textarea');
   input.rows=2;input.maxLength=engine.tuneLimit;input.value=draft.tuning[key];
   input.oninput=()=>{draft.tuning[key]=input.value;update();checkpoint();};
  }
  return heading;
 }
 function edit(building){
  layout(building?2:0);
  const label=wsEl(body,'label',null,'field');
  const question=building?t('这个方向，哪里想改一改？'):t('想遇见一个什么样的人？');
  wsEl(label,'strong',question);
  const input=wsEl(label,'textarea');
  input.rows=building?4:5;input.maxLength=building?engine.summaryLimit:engine.ideaLimit;
  input.placeholder=t('写几句就好。对方是谁、你们是什么关系、想要什么样的气氛？');
  input.value=building?draft.summary:draft.idea;
  const count=wsEl(body,'small');
  let tuneButton,tuneCost,heading;
  if(building){
   perspective('characterPOV',t('角色的叙述人称'),[['third',t('第三人称')],['first',t('第一人称')]],update);
   perspective('playerPOV',t('怎么称呼玩家'),[['second',t('第二人称「你」')],['third',t('第三人称（用 {{user}}）')]],update);
   if(draft.tuning)heading=personality(update);
   else{
    tuneCost=wsEl(body,'small',null,'quick-cost');
    tuneButton=button(body,t('细调性格（多一次请求）'),()=>run('tune'));
   }
   button(actions,t('重新挑选'),choose);
  }
  else wsEl(body,'p',t('先给你 2～4 个方向，选定后再写整张卡。'),'help');
  const task=building?'build':'directions';
  const next=button(actions,building?t('生成角色卡'):t('看看方向'),()=>run(task),'primary');
  function update(){
   count.textContent=workshopNumber(input.value.length)+' / '+workshopNumber(input.maxLength);
   price(next,task);
   if(tuneButton){
    price(tuneButton,'tune',tuneCost);
    tuneCost.textContent=t('细调性格 · {cost}',{cost:tuneCost.textContent});
   }
   if(building)cost.textContent=t('生成角色卡 · {cost}',{cost:cost.textContent});
  }
  input.oninput=()=>{
   if(building)draft.summary=input.value;
   else{draft.idea=input.value;const hint=changeDirection([]);if(hint)message.textContent=hint;}
   update();checkpoint();
  };
  update();
  return heading;
 }
 function choose(){
  layout(1);
  wsEl(body,'strong',t('挑一个，再改改细节'));
  draft.rows.forEach((row,i)=>{
   const option=button(body,'',()=>{
    const hint=draft.selected===i?'':changeDirection(draft.rows,i);
    checkpoint();edit(true);message.textContent=hint;
   },'quick-option');
   wsEl(option,'strong',row.name+' · '+row.identity);
   wsEl(option,'span',row.hook);
   wsEl(option,'span',row.relation);
   wsEl(option,'small',row.tone);
  });
  button(actions,t('修改想法'),()=>edit(false));
  price(button(actions,t('换一批'),()=>run('directions')));
  cost.textContent=t('换一批 · {cost}',{cost:cost.textContent});
 }
 function failure(status){
  if(status==='request-failed')return t('请求没有成功，请检查网络和模型设置后重试。');
  if(status==='route-unavailable')return t('请先在设置里选好主模型并填入密钥。');
  if(status==='refused')return t('模型没有提供内容，可以调整想法再试。');
  if(status==='incomplete')return t('模型的回答没有写完，可以精简要求后重试。');
  return t('模型没按格式回答，可以重试。');
 }
 async function run(task){
  if(request||saving)return;
  const building=task==='build',tuning=task==='tune';
  const previous=step,controller=new AbortController(),signal=controller.signal;
  request=controller;
  const back=()=>previous===1?choose():edit(previous===2);
  layout(building?3:tuning?2:1);
  const statusLabel=building?t('1 / 2 · 正在写人设和故事背景…'):tuning?t('正在细调性格…'):t('正在构思方向…');
  const status=wsEl(body,'h3',statusLabel);
  status.setAttribute('role','status');
  const progress=wsEl(body,'progress');progress.max=2;progress.setAttribute('aria-label',t('生成进度'));
  button(actions,t('取消生成'),()=>{
   controller.abort();request=null;back();message.textContent=t('已取消。已经发出的请求可能计费。');
  });
  try{
   const result=building?await engine.build(draft,signal,()=>{
    status.textContent=t('2 / 2 · 正在写简介和开场白…');progress.value=1;
   }):tuning?await engine.tune(draft,signal):await engine.suggest(draft,signal);
   if(signal.aborted)return;
   if(result.status==='blocked'){reports(result);return;}
   if(result.status!=='done'){back();message.textContent=failure(result.reason||result.status);return;}
   if(tuning){
    draft.tuning=result.value;
    checkpoint();edit(true).scrollIntoView({block:'start'});return;
   }
   if(!building){
    const hint=changeDirection(result.value.directions);
    checkpoint();choose();message.textContent=hint;
    return;
   }
   const bridge=workshopImportHost(),text=JSON.stringify(result.card);
   const preview=await bridge.plan(text,{mode:'rp'});
   if(signal.aborted){bridge.cancel(preview);return;}
   reports(result);
   const data=result.card.data;
   wsEl(body,'h3',data.name);
   wsEl(body,'strong',t('开场白'));
   wsEl(body,'p',data.first_mes,'quick-text');
   wsEl(body,'strong',t('人设节选'));
   wsEl(body,'p',data.description.split(/\n\n/).slice(0,3).join('\n\n'),'quick-text');
   cost.textContent=workshopSharing(preview.sharing);
   button(actions,t('体检这张卡'),()=>openWorkshop({card:result.card}));
   button(actions,t('创建角色'),()=>runUI(async()=>{
    if(saving||!dialog.open)return;
    saving=true;close.disabled=true;
    for(const b of actions.children)b.disabled=true;
    try{
     await bridge.commitNew(preview,preview.confirmedPlanHash,text);
    }catch{
     saving=false;close.disabled=false;
     for(const b of actions.children)b.disabled=false;
     message.textContent=t('未能保存角色，请检查浏览器剩余空间后重试。');return;
    }
    try{localStorage.removeItem(storageKey);}catch{showToast(t('角色已保存，暂存的草稿未能清除。'));}
    dialog.close();
    try{
     result.accept();
     await reloadCharacters();await wsRememberSection('rp');
     await wsSelectRoleAfterImport(preview.id,t('已创建角色'));
    }catch{showToast(t('角色已保存，请刷新页面后在故事角色中查看。'));}
   }),'primary');
  }catch{
   if(!signal.aborted){back();message.textContent=failure('invalid-output');}
  }finally{if(request===controller)request=null;}
 }
 function reports(result){
  layout(3);
  const blocked=result.status==='blocked';
  for(const kind of ['checks','losses']){
   const rows=result[kind];
   if(kind==='losses'&&!rows.length)continue;
   const details=wsEl(body,'details');
   const n=workshopNumber(rows.length);
   const summary=kind==='losses'?t('损失报告：{n} 项说明',{n}):rows.length?t('检查：{n} 处提示',{n}):t('检查：未发现问题');
   wsEl(details,'summary',summary);
   for(const text of rows)wsEl(details,'p',workshopReportText(text));
   if(!rows.length)wsEl(details,'p',t('已在本机检查角色卡结构。'));
  }
  if(result.notes){
   const details=wsEl(body,'details');
   wsEl(details,'summary',t('创作笔记（不进卡，不发给模型）'));
   wsEl(details,'p',result.notes,'quick-text');
   const copy=button(details,t('复制创作笔记'),async()=>{
    try{await navigator.clipboard.writeText(result.notes);copy.textContent=t('已复制');}
    catch{copy.textContent=t('复制失败，请选中文字复制');}
   });
  }
  if(blocked)message.textContent=t('这张卡还有问题，请查看详情，返回修改后重试。');
  button(actions,t('返回概要'),()=>edit(true));
 }
 dialog.oncancel=e=>{if(saving)e.preventDefault();else request?.abort();};
 dialog.onclose=()=>{request?.abort();dialog.remove();};
 if(step===1)choose();else edit(step===2);
 dialog.showModal();
}
