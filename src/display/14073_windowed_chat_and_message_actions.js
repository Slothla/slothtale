/* Rendering window only; the conversation arrays and prompt builders are never sliced here. */
const chatWindowChunkV024=40;
let chatWindowV024=null;
function resetChatWindowV024(){chatWindowV024=null;}
function chatDisplayContextV024(chat){
 return JSON.stringify([currentCharacter?.id,currentCharacter?.name,currentCharacter?.displayName,currentCharacter?.avatar,state.settings.userAvatarV028,chat.personaOverride?.avatarV028,currentCharacter?.hideOdGreetingTitle,currentCharacter?.cardVersion,personaFor().name,state.settings.htmlSource,state.settings.hiddenFieldMode,state.settings.showReplyUsage,chat.companion?.language,!!chat.companion,!!isDraft(chat),draftGreetingIndices.get(chat),photoPrefs().enabled,tavernRegexAllowedV025(chat)?[tavernPrefsV025(),tavernScriptsV025()]:null]);
}
function chatWindowHeaderV024(list,chat,w){
 renderContinuationTail(list,chat);
 if(chat.forkedFrom)wsEl(list,'p',t('→ 独立分支 · 来自 {title} · 原线路保留',{title:chat.forkedFrom.title||t('另一段对话')}),'branch-note');
 const top=wsEl(list,'div',null,'transcript-more chat-window-more');w.top=top;
 w.button=wsEl(top,'button');w.button.type='button';
 w.button.onclick=()=>{
  if(chatWindowV024!==w||!currentChat||!w.start)return;
  const sc=$('chatScroll'),anchor=top.nextElementSibling,offset=anchor?.getBoundingClientRect().top??0;
  w.start=Math.max(0,w.start-chatWindowChunkV024);renderChat();
  if(anchor?.isConnected)sc.scrollTop+=anchor.getBoundingClientRect().top-offset;
  else if(w.nodes.size){const same=list.querySelector('[data-message-id="'+CSS.escape(anchor?.dataset.messageId||'')+'"]');if(same)sc.scrollTop+=same.getBoundingClientRect().top-offset;}
 };
}
function renderChatWindowV024(list,chat){
 const messages=chat.messages||[],world=!!worldTable()||messages.some(m=>m.world||m.dice),context=chatDisplayContextV024(chat);
 const header=JSON.stringify([chat.companion?.tail,chat.companion?.tailTitle,chat.forkedFrom]);
 let w=chatWindowV024;
 const fresh=!w||w.id!==chat.id||w.list!==list||!w.top?.isConnected;
 if(fresh){
  resetTranscriptDisplay();list.replaceChildren();w=chatWindowV024={id:chat.id,list,start:Math.max(0,messages.length-chatWindowChunkV024),nodes:new Map(),context,header,world};
  chatWindowHeaderV024(list,chat,w);
 }else if(w.header!==header||w.world!==world){
  const start=w.start;resetTranscriptDisplay();list.replaceChildren();w=chatWindowV024={id:chat.id,list,start,nodes:new Map(),context,header,world};chatWindowHeaderV024(list,chat,w);
 }
 w.start=Math.min(w.start,Math.max(0,messages.length-chatWindowChunkV024));
 w.top.hidden=!w.start;w.button.textContent=t('加载更早的 {n} 条',{n:Math.min(w.start,chatWindowChunkV024)});
 // World events carry inter-message semantics. Keep the existing renderer for this case.
 if(world){
  while(w.top.nextSibling)w.top.nextSibling.remove();w.nodes.clear();
  worldRenderMessages(list,chat,w.start);w.context=context;return;
 }
 const selected=messages.slice(w.start).filter(m=>!autoUser(m));
 const wanted=new Set(selected.map(m=>m.id)),lastId=messages.at(-1)?.id,hasUser=messages.some(x=>x.role==='user');
 for(const [id,entry] of w.nodes)if(!wanted.has(id)){entry.node.remove();w.nodes.delete(id);}
 let cursor=w.top.nextSibling;
 for(const [i,m] of messages.slice(w.start).entries()){
  if(autoUser(m))continue;
  const previous=messages[w.start+i-1];
  const signature=JSON.stringify([displayVariableValues(chat,m),Object.fromEntries(Object.entries(m).filter(([key])=>!['tavernVariableSnapshot','mvuReportV026','usage','usageRequests','cacheEstimateV029','backupCounted'].includes(key))),(m.finishReason==='length'||m.partial)&&lastId===m.id,previous?.id||null,m.kind==='greeting'?draftGreetingIndices.get(chat):null,!!(m.partial&&messages.at(-1)?.id===m.id),photoJob?.messageId===m.id&&photoJob?.chatId===chat.id,chat.companion?companionFeedbackKind(chat,m):null,tavernDisplayDepthV025(chat,m,w.start+i)]);
  let entry=w.nodes.get(m.id);
  if(!entry||entry.signature!==signature||w.context!==context||!entry.node.isConnected){
   const node=messageNode(m,previous);
   if(entry?.node.isConnected){if(cursor===entry.node)cursor=node;entry.node.replaceWith(node);}
   else if(entry){const old=list.querySelector('[data-message-id="'+CSS.escape(m.id)+'"]');if(old){if(cursor===old)cursor=node;old.replaceWith(node);}}
   entry={node,signature};w.nodes.set(m.id,entry);
  }
  if(entry.node!==cursor)list.insertBefore(entry.node,cursor);
  const rewrite=entry.node.querySelector('[data-v024-latest-rewrite]');if(rewrite)rewrite.hidden=lastId!==m.id||!hasUser;
  if(entry.loading!==!!loading){entry.loading=!!loading;for(const b of entry.node.querySelectorAll('.message-actions button,.bubble>.footer button')){if(b.messageActionV024==='photo')b.disabled=!!photoJob||!!loading||photoUsed()>=photoPrefs().limit;else if(!['copy','rewrite'].includes(b.messageActionV024))b.disabled=!!loading;}}
  cursor=entry.node.nextSibling;
 }
 // A stream row is transient and should survive unrelated state renders.
 while(cursor){const next=cursor.nextSibling;if(cursor.id!=='streamRow')cursor.remove();cursor=next;}
 w.context=context;
}
function revealChatMessageV024(id){
 if(!currentChat||currentChat.sourceTranscript)return;
 const index=currentChat.messages.findIndex(m=>m.id===id);
 if(index<0)return;
 if(chatWindowV024?.id!==currentChat.id)renderChat();
 if(chatWindowV024&&index<chatWindowV024.start){chatWindowV024.start=Math.max(0,index-8);renderChat();}
}


/* Lightweight onboarding, presentation-only setting groups and menu layering. */
async function renderOnboardingV024(root,all){
 if(all.length||await db.getMeta('v024OnboardingDismissed')||!root.isConnected)return;
 const roles=characters.filter(c=>!c.roleArchived&&(!c.builtIn||c.cardEdited));
 const tested=await db.getMeta('lastConnectionTest'),connected=!!keyFor()&&tested?.provider===profile().id&&tested?.model===profile().model;
 if(!root.isConnected||wsPath()!=='chats')return;
 const card=document.createElement('section');card.className='section onboarding-v024';root.prepend(card);
 wsEl(card,'h2',t('开始使用 SlothTale'));
 const steps=[[t('连接模型'),connected,()=>wsGo('settings'),t('前往设置，填写 Key 并测试连接。')],[t('创建或导入角色'),roles.length>0,()=>wsGo('create'),t('故事角色：剧情、追踪器、骰子；长期陪伴：日常聊天、跨对话记忆。')],[t('开始第一段对话'),false,wsNewChatPick,t('选择角色，发送第一条消息。')]];
 for(const [label,done,action,help] of steps){const row=wsEl(card,'div',null,'onboarding-step-v024');wsEl(row,'span',done?'✓':'○','onboarding-mark');const info=wsEl(row,'div');wsButton(info,label,action);wsEl(info,'small',help,'help');}
 wsButton(card,t('不再显示'),async()=>{await db.setMeta('v024OnboardingDismissed',true);card.remove();},'quiet');
}
function settingsGroupsV024(){
 const group=$('specialModelSettings'),summary=group?.querySelector('summary');if(!summary)return;
 const body=group.querySelector('.advanced-body');
 for(const id of ['trackerBothOnce','trackerLegacyLabels','webSearchRP']){
  const label=$(id)?.closest('label');if(label&&label.parentElement!==body)body.append(label);
 }
 const story=characters.some(c=>!c.roleArchived&&c.mode!=='companion'&&(!c.builtIn||c.cardEdited||state.chats?.some(ch=>ch.characterId===c.id)));
 summary.textContent=t('故事模式{note}',{note:!story?t(' · 目前没有故事角色'):''});
 if(!story&&group.dataset.v024Story!=='none')group.open=false;
 group.dataset.v024Story=story?'yes':'none';
 refreshModelFallbackLabelsV024();
}
function refreshModelFallbackLabelsV024(){
 const p=profile(),aux=$('auxModel'),tracker=$('trackerModel'),world=$('worldModel');
 if(aux)aux.placeholder=AUX_DEFAULT[p.id]?t('自动使用 {model}',{model:AUX_DEFAULT[p.id]}):t('跟随主模型');
 if(tracker)tracker.placeholder=t('跟随辅助模型');
 if(world){const prov=$('worldProvider')?.value||'follow';world.placeholder=prov==='follow'?t('跟随追踪器模型'):t('跟随所选服务商主模型');}
 const web=$('webHelperPreset');if(web){let hint=$('webFallbackV024');if(!hint){hint=wsEl(web.closest('label'),'small','','help');hint.id='webFallbackV024';}hint.textContent=t('留空时自动使用 {model}（OpenRouter）。',{model:webHelperDefault});}
}
function splitMessageMenuV024(actions){
 if(actions.dataset.layered)return;actions.dataset.layered='true';
 const high=wsEl(actions,'details',null,'menu-more-v024');wsEl(high,'summary',t('更多 · 调试与高级'));
 const danger=[];
 for(const el of [...actions.children]){
  if(el===high)continue;
  if(el.classList.contains('danger'))danger.push(el);
  else if(el.matches('.usage-details,.message-model-note,.message-turn-origin')||el.tagName==='P'&&!el.importantHelpV024&&el.previousElementSibling?.messageActionV024!=='important'||el.tagName==='BUTTON'&&['hidden','retrieved','convert'].includes(el.messageActionV024))high.append(el);
 }
 high.append(...danger);if(high.children.length===1)high.remove();
}
function splitChatMenuV024(options){
 if(options.dataset.layered)return;options.dataset.layered='true';
 const more=wsEl(options,'details',null,'menu-more-v024');wsEl(more,'summary',t('更多 · 调试与高级'));
 for(const id of ['wsCompanionPreview','wsChatFork','cacheBreakdownOpen','exportOne','exportJsonl','backupOneWithoutImages','memoryPanel','personaOverride','chatPersonaFields','saveChatPersona','rpChaptersOpen']){
  const el=$(id);if(!el)continue;more.append(['backupOneWithoutImages','personaOverride'].includes(id)?el.closest('label'):el);
 }
 const archive=$('wsChatArchive');archive.classList.add('danger');options.append(archive);
}
function addMessageCommonV024(actions,tools,m){
 const button=wsButton(actions,t('复制原文'),async()=>{await navigator.clipboard.writeText(m.content);tools.open=false;showToast(t('已复制。'));});
 messageActionIcon(button,'copy');
 if(!currentChat?.sourceTranscript&&m.role==='assistant'&&photoPrefs().enabled){
  const photo=wsButton(actions,t('拍照'),()=>{tools.open=false;openPhotoDialog(m);});messageActionIcon(photo,'photo');
  photo.disabled=!!photoJob||loading||photoUsed()>=photoPrefs().limit;
 }
 if(!currentChat?.sourceTranscript&&m.kind!=='greeting'&&m.role==='assistant'){
  const rewrite=wsButton(actions,t('重写 / 换模型'),()=>{if(currentChat.messages.at(-1)?.id!==m.id)return;tools.open=false;$('reroll').click();});messageActionIcon(rewrite,'rewrite');rewrite.dataset.v024LatestRewrite='true';rewrite.hidden=currentChat.messages.at(-1)?.id!==m.id||!currentChat.messages.some(x=>x.role==='user');
 }
}


