function plainFields(parent,c){
 const name=wsEl(wsEl(parent,'label',t('名字'),'field'),'input');
 name.value=c?.name||'助手';
 const instructionsLabel=wsEl(parent,'label',t('给模型的说明'),'field');
 const instruction=wsEl(instructionsLabel,'textarea');
 instruction.rows=5;instruction.value=c?(c.cardV2.data.system_prompt??plainDefaultInstruction):newPlainInstruction;
 return {name,instruction};
}
function createPlainRole(name,instruction){
 return roleCreate('simple',name.trim()||'助手','plain',null,{instruction});
}
async function assistantSettings(){
 if(!idle())return;
 const c=currentCharacter,prefs=(await getCompanionArchive(c.id)).plain||{};
 const {dialog,body}=companionFeedbackDialog(t('助手设置'));
 dialog.id='assistantSettings';
 SlothCloud.renderRoleStorageBadge(body,c,'overview');
 const form=wsEl(body,'section',null,'plain-fields');
 const label=wsEl(form,'label',null,'check assistant-memory'),enabled=wsEl(label,'input');
 enabled.type='checkbox';enabled.checked=plainEnabled(prefs);enabled.setAttribute('aria-label',t('记忆整理'));
 const status=wsEl(label,'strong');
 enabled.onchange=()=>{status.textContent=t('跨对话记忆 · {status}',{status:enabled.checked?t('已开启'):t('已关闭')});};
 enabled.onchange();
 wsEl(form,'small',t('超过预算后，后台整理最早的完整问答，保留约七成预算的原文。整理会调用模型，可能产生费用。各段对话共享摘要。关闭后发送整段原文，已存记忆保留。'),'help');
 if(prefs.summary){
  const details=wsEl(form,'details');wsEl(details,'summary',t('查看共享记忆'));
  wsEl(details,'p',prefs.summary,'plain-summary');
 }
 const {name,instruction}=plainFields(form,c);instruction.rows=3;
 const connection=wsEl(form,'div',null,'assistant-pair');
 const provider=wsEl(wsEl(connection,'label',t('服务商'),'field'),'select');
 provider.add(new Option(t('跟随全局对话模型'),''));
 for(const p of Object.values(API.profiles))provider.add(new Option(p.name,p.id));
 provider.value=prefs.provider||'';
 const field=wsEl(connection,'label',t('对话模型'),'field'),model=wsEl(field,'input');
 const presets=wsEl(form,'datalist');presets.id='assistantModels';model.setAttribute('list',presets.id);
 model.placeholder=t('选择或输入模型 ID');model.maxLength=200;
 const hint=wsEl(form,'small',null,'help');
 function setProvider(){
  const p=state.settings.profiles[provider.value];
  field.hidden=!p;
  model.value=p?(prefs.provider===p.id?prefs.model:p.model):'';
  presets.replaceChildren();
  if(p)for(const item of MODEL_PRESETS[p.id]||API.profiles[p.id].presets||[]){
   const opt=wsEl(presets,'option');opt.value=item.id;opt.label=item.label;
  }
  updateRange();
 }
 const limits=wsEl(form,'div',null,'assistant-pair');
 const limit=wsEl(wsEl(limits,'label',t('上下文上限（token，留空跟随模型）'),'field'),'input');
 limit.type='number';limit.min='1';limit.value=prefs.limit||'';
 const budget=wsEl(wsEl(limits,'label',t('原文预算（token）'),'field'),'input');
 budget.type='number';budget.min='8192';budget.value=prefs.budget||'';
 const range=wsEl(form,'small',null,'help');
 function updateRange(){
  const p=provider.value?{...state.settings.profiles[provider.value],model:model.value.trim()}:profile();
  hint.textContent=(keyFor(p)?'':t('请到「设置 → 连接模型」填写 {provider} 的 API Key。',{provider:API.profiles[p.id].name}))+
   (provider.value?'':t('当前使用 {provider} · {model}。',{provider:API.profiles[p.id].name,model:p.model}))+t('记忆整理使用全局辅助模型。');
  limit.placeholder=String(plainLimit(p,{}));
  const bounds=plainBudget(currentChat,p,{limit:limit.valueAsNumber});
  budget.placeholder=String(bounds.budget);
  range.textContent=t('默认 131072，至少 8192。扣除输出预留后，当前最多使用 {max} token，超出时按可用空间计算。',{max:uiAmount(bounds.max)});
 }
 provider.onchange=setProvider;limit.oninput=model.oninput=updateRange;setProvider();
 wsButton(form,t('保存设置'),async()=>{
  if(!idle())return;
  const title=name.value.trim();
  if(provider.value&&(!model.value.trim()||/\s/.test(model.value.trim())))throw fieldError(t('请输入有效的模型 ID。'),model);
  if(!title)throw fieldError(t('请输入名字。'),name);
  if(!limit.validity.valid||limit.value&&!Number.isSafeInteger(limit.valueAsNumber))throw fieldError(t('请填写正整数或留空。'),limit);
  if(!budget.validity.valid||budget.value&&!Number.isSafeInteger(budget.valueAsNumber))throw fieldError(t('请填写至少 8192 的整数或留空。'),budget);
  if(title!==c.name||instruction.value!==c.cardV2.data.system_prompt){
   const next=clone(c);next.name=next.displayName=next.cardV2.data.name=title;
   next.cardV2.data.system_prompt=instruction.value;
   await roleSave(c,next,RoleEditSource.manual,'',{expectedRole:c});
  }
  await changeCompanionArchive(c.id,archive=>{
   const plain=archive.plain??={};plain.enabled=enabled.checked;
   if(provider.value){plain.provider=provider.value;plain.model=model.value.trim();}
   else{delete plain.provider;delete plain.model;}
   if(limit.value)plain.limit=limit.valueAsNumber;else delete plain.limit;
   if(budget.value)plain.budget=budget.valueAsNumber;else delete plain.budget;
  });
  for(const chat of [currentChat,parkedDraft])if(chat?.characterId===c.id)await loadPlainMemory(chat);
  dialog.close();assistantShell(true);renderAll();showToast(t('AI助手设置已保存。'));
 },'primary');
 dialog.showModal();
}

let plainImportRoleId='';
function plainImportTarget(parent){
 const select=wsEl(wsEl(parent,'label',t('AI助手'),'field'),'select');
 select.add(new Option(t('新建助手'),''));
 const roles=assistantRoles();
 for(const c of roles){
  select.add(new Option(c.name,c.id));
  if(c.id===(plainImportRoleId||roles[0]?.id))select.value=c.id;
 }
 return select;
}
async function importPlainChats(sessions,id){
 const role=id?await db.getCharacter(id):await createPlainRole('助手',newPlainInstruction);
 if(role?.mode!=='plain'||role.roleArchived)throw appError(t('找不到这个助手，请重新选择。'));
 let first;
 for(const session of sessions){
  const {messages}=normalizeTimeline([session]);
  messages.sort((a,b)=>a.original.sequence-b.original.sequence);
  const chat={id:uid(),characterId:role.id,plain:true,title:session.title,titleSet:true,createdAt:messages[0].createdAt,
   updatedAt:iso(),memo:'',memory:freshMemory(),messages};
  await db.putChat(chat);SlothCloud.noteChatSave(chat.id);first??=chat.id;
 }
 $('importChatDialog').close();
 await wsGo('assistant/'+encodeURIComponent(role.id)+'/'+encodeURIComponent(first));
}

// A keystroke changes only the pending message. Recount history when the chat or settings render.
let plainHistoryUsage;
function renderPlainContext(typing=false){
 const chat=currentChat,composer=$('composerWrap');
 composer.classList.toggle('plain-chat',!!chat?.plain);
 let bar=$('plainContext');
 if(!chat?.plain){plainHistoryUsage=null;if(bar)bar.hidden=true;return;}
 if(!bar){
  bar=wsEl(composer,'div',null,'help');bar.id='plainContext';
  composer.querySelector('.composer').before(bar);
  wsEl(bar,'span').id='plainUsage';
  wsButton(bar,t('助手设置'),assistantSettings).id='plainSettings';
  const organize=wsButton(bar,t('立即整理'),()=>{if(idle())queuePlainMemory(currentChat,true,chatProfile());});
  organize.id='plainOrganize';
  wsButton(bar,t('新建对话'),()=>wsNewChat(currentChat.characterId)).id='plainNew';
  wsEl(bar,'span').id='plainWarning';
  wsButton(bar,t('不再提醒'),async()=>{
   const chat=currentChat;
   chat.plainBudgetDismissed=true;
   await persistChat(chat);renderPlainContext();
  }).id='plainDismiss';
  wsEl(bar,'span').id='plainFileHint';
  wsEl(bar,'span',t('当前服务商不支持联网搜索。')).id='plainWebHint';
 }
 bar.hidden=false;
 const p=chatProfile(chat);
 $('app').classList.toggle('assistant-empty',!chat.messages.length&&!chat.undelivered?.length);
 const content=$('messageBox').value,attachments=attachmentItems(chat);
 const pending=content||attachments.length?{role:'user',content,attachments}:null;
 if(!typing||plainHistoryUsage?.chat!==chat){
  plainHistoryUsage={chat,...plainUsage(chat,plainMessages(chat,{},p),p)};
 }
 const draft=pending?[{content:plainContent(pending,attachmentVision(p)!==false)}]:[];
 const extra=plainTokens(draft,chat.plainFileTokens),history=plainHistoryUsage;
 const files=history.files.concat(plainFileIds(draft));
 const usage={...history,used:history.used+extra,raw:history.raw+extra};
 if(files.length&&!history.files.length)Object.assign(usage,plainBudget(chat,plainFileProfile(p,files),plainOptions(chat)));
 const enabled=plainEnabled(plainOptions(chat)),warning=plainWarning(chat,usage);
 $('plainUsage').textContent=plainUsageText(usage);
 $('plainSettings').textContent=warning&&!enabled?t('开启记忆整理'):t('助手设置');
 $('plainFileHint').hidden=!files.length;
 $('plainFileHint').textContent=plainFileProblem(p,files)||t('文件随每轮请求交给 deepseek-flash，首次用量为估算。');
 $('plainWebHint').hidden=plainWebSupported();
 $('plainWarning').textContent=warning;
 $('plainWarning').hidden=$('plainNew').hidden=!warning;
 $('plainDismiss').hidden=!warning||usage.used>usage.limit;
 $('plainOrganize').hidden=!enabled||!chat.messages.length;
 $('plainOrganize').disabled=settingsBusy()||plainJobs.has(chat.id);
 $('plainOrganize').textContent=plainJobs.has(chat.id)?t('整理中…'):usage.used>usage.limit?t('重试整理'):t('立即整理');
}

function plainLimitActions(container,chat){
 const actions=wsEl(container,'div',null,'actions');
 wsButton(actions,t('开新对话'),()=>{$('errorDialog').close();return wsNewChat(chat.characterId);});
 if(plainEnabled(plainOptions(chat)))wsButton(actions,t('重试整理'),()=>{
  $('errorDialog').close();
  if(chat===currentChat)queuePlainMemory(chat,true);
 });
}
