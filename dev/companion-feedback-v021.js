/* v0.21 · User-authored voice feedback. The archive is the source of truth. */
const companionFeedbackCache=new Map();
const companionFeedbackLimits={corrections:{raw:6,rules:12},voice:{raw:8,rules:8}};
const companionFeedbackText=(text,max)=>Array.from(Content.stripHidden(safe(text)).trim()).slice(0,max).join('');
function companionFeedbackData(archive,kind) {
 const data=archive?.[kind]||{};
 return {...data,raw:Array.isArray(data.raw)?data.raw:[],rules:Array.isArray(data.rules)?data.rules:[],history:Array.isArray(data.history)?data.history:[]};
}
function companionFeedbackArchive(chat) {
 return companionReferences.get(chat)||(currentChat?.id===chat?.id?companionReferences.get(currentChat):null)||companionFeedbackCache.get(chat?.characterId);
}
function companionVoiceEligible(row,voice) {
 return !row.retracted&&(voice.sourceKinds?.[row.chatId]||row.kind||'companion')!=='work';
}
function companionVoiceRules(voice) {
 return voice.rules.filter(rule=>!(voice.ruleSources?.[rule]||[]).some(id=>voice.sourceKinds?.[id]==='work'));
}
function companionFeedbackBlocks(chat) {
 if(!chat?.companion)return [];
 const archive=companionFeedbackArchive(chat);
 if(!archive)return [];
 const result=[],voice=companionFeedbackData(archive,'voice'),corrections=companionFeedbackData(archive,'corrections');
 const voiceRules=companionVoiceRules(voice).slice(0,8),samples=voice.raw.filter(row=>companionVoiceEligible(row,voice)).slice(-4);
 if(voiceRules.length||samples.length)result.push({role:'system',literal:true,content:'【他说话的样子】以下只用来参考语气，不作为已经发生的事，也不要照抄原句。'+
  (voiceRules.length?'\n语气特征：\n'+voiceRules.map(rule=>'· '+rule).join('\n'):'')+
  (samples.length?'\n原文样本：\n'+samples.map(row=>'· '+companionFeedbackText(row.text,400)).join('\n'):'')});
 const rules=corrections.rules.slice(0,12),raw=corrections.raw.filter(row=>!row.retracted).slice(-6);
 if(rules.length||raw.length)result.push({role:'system',literal:true,content:'【语气修正】以下是用户指出“他不会这么说”的地方，照这个调整，不要提起这些修正本身。'+
  (rules.length?'\n规则：\n'+rules.map(rule=>'· '+rule).join('\n'):'')+
  (raw.length?'\n最近的例子：\n'+raw.map(row=>'· 不会说「'+companionFeedbackText(row.quote,300)+'」'+(row.reason?'——因为'+row.reason:'')).join('\n'):'')});
 return result;
}
function companionFeedbackKind(chat,message,archive=companionFeedbackArchive(chat)) {
 if(!chat?.companion||message?.role!=='assistant'||message.kind==='greeting')return '';
 if(!archive)return ['voice','corrections'].includes(message.companionFeedback)?message.companionFeedback:'';
 let found=null;
 for(const kind of ['voice','corrections']){
  const data=companionFeedbackData(archive,kind);
  for(const entry of [...data.history,...data.raw])if(!entry.retracted&&entry.chatId===chat.id&&entry.messageId===message.id&&(!found||safe(entry.at)>=safe(found.at)))found={kind,at:entry.at};
 }
 return found?.kind||'';
}
async function refreshCompanionFeedback(characterId,{render=true}={}) {
 const archive=await getCompanionArchive(characterId);companionFeedbackCache.set(characterId,archive);
 if(currentChat?.characterId===characterId){
  companionReferences.set(currentChat,archive);
  for(const message of currentChat.messages){
   const kind=companionFeedbackKind(currentChat,message,archive);
   if(kind)message.companionFeedback=kind;else delete message.companionFeedback;
  }
  if(render){const before=holdScroll;holdScroll=true;try{renderAll();}finally{holdScroll=before;}}
 }
 return archive;
}
function companionFeedbackSame(row,chatId,messageId) {return row.chatId===chatId&&row.messageId===messageId;}
function deactivateCompanionFeedback(archive,chatId,messageId) {
 for(const kind of ['voice','corrections']){
  const data=archive[kind]=companionFeedbackData(archive,kind);
  data.raw=data.raw.filter(row=>!companionFeedbackSame(row,chatId,messageId));
  for(const row of data.history)if(companionFeedbackSame(row,chatId,messageId))row.retracted=true;
 }
}
async function saveCompanionFeedback(chat,message,kind,{quote='',reason='',text=''}={}) {
 if(!chat?.companion||message?.role!=='assistant'||message.kind==='greeting'||!companionFeedbackLimits[kind])return null;
 const body=companionFeedbackText(kind==='voice'?(text||message.content):(quote||message.content),kind==='voice'?400:300);
 if(!body)throw appError('这条回复没有可记录的文字。');
 const latest=await db.getChat(chat.id);if(!latest)throw appError('这段对话还没有保存在本机。');
 const edited=clone(latest),target=edited.messages.find(row=>row.id===message.id);
 if(!target)throw appError('这条回复已经变化，请重新打开消息菜单。');
 target.companionFeedback=kind;edited.updatedAt=iso();
 const record={id:uid(),...(kind==='voice'?{text:body}:{quote:body,reason:companionFeedbackText(reason,2000)}),at:iso(),chatId:chat.id,messageId:message.id,kind:chat.companion.kind||'companion'};
 await changeCompanionArchive(chat.characterId,archive=>{
  deactivateCompanionFeedback(archive,chat.id,message.id);
  archive[kind].raw.push(record);
  if(kind==='voice'){
   archive.voice.sourceKinds??={};archive.voice.sourceKinds[chat.id]=record.kind;
  }
 },edited);
 if(currentChat?.id===chat.id){const current=currentChat.messages.find(row=>row.id===message.id);if(current)current.companionFeedback=kind;}
 if(typeof mzNoteChatSave==='function')mzNoteChatSave(chat.id);
 await refreshCompanionFeedback(chat.characterId);
 return record;
}
async function undoCompanionFeedback(chat,message) {
 if(!idle())return;
 const latest=await db.getChat(chat.id),edited=latest?clone(latest):null;
 const target=edited?.messages.find(row=>row.id===message.id);
 if(target)delete target.companionFeedback;
 if(edited)edited.updatedAt=iso();
 await changeCompanionArchive(chat.characterId,archive=>deactivateCompanionFeedback(archive,chat.id,message.id),edited||undefined);
 if(typeof mzNoteChatSave==='function')mzNoteChatSave(chat.id);
 await refreshCompanionFeedback(chat.characterId);showToast('已撤销这条回复的标记。');
}
async function companionFeedbackChatKindChanged(chatId,kind,characterId) {
 await changeCompanionArchive(characterId,archive=>{
  const voice=archive.voice=companionFeedbackData(archive,'voice');voice.sourceKinds??={};voice.sourceKinds[chatId]=kind;
  for(const row of [...voice.raw,...voice.history])if(row.chatId===chatId)row.kind=kind;
 });
 await refreshCompanionFeedback(characterId,{render:false});
}
function validateCompanionFeedbackRules(raw,kind) {
 if(!Array.isArray(raw)||raw.some(rule=>typeof rule!=='string'))throw appError('辅助模型没有返回有效的规则列表。');
 const rules=[...new Set(raw.map(rule=>rule.trim()).filter(Boolean))],limit=companionFeedbackLimits[kind].rules;
 if(rules.length>limit||rules.some(rule=>chars(rule)>40))throw appError('规则需不超过 '+limit+' 条，每条最多 40 字。请调整后重试。');
 return rules;
}
async function requestCompanionFeedbackRules(characterId,kind,signal) {
 const archive=await getCompanionArchive(characterId),data=companionFeedbackData(archive,kind),limit=companionFeedbackLimits[kind];
 const older=data.raw.slice(0,-limit.raw);
 if(!older.length)return null;
 const eligible=kind==='voice'?older.filter(row=>companionVoiceEligible(row,data)):older;
 const existingRules=kind==='voice'?companionVoiceRules(data):data.rules;
 const result=eligible.length?await companionAsk(kind==='voice'?'VOICE-FEEDBACK':'CORRECTIONS',
  kind==='voice'?'Merge the existing rules with the older user-approved speech samples into concise speech-style traits, not biography or events. Return {rules:[strings]}. Use the source language. At most 8 rules, each at most 40 Unicode characters. Do not copy entire samples.':
  'Merge the existing rules with the older user corrections into clear speech-style rules. Do not invent preferences. Return {rules:[strings]}. Use the source language. At most 12 rules, each at most 40 Unicode characters.',
  {rules:existingRules,older:eligible.map(row=>kind==='voice'?{id:row.id,text:row.text}:{id:row.id,quote:row.quote,reason:row.reason})},signal,1100):{rules:existingRules};
 const rules=validateCompanionFeedbackRules(result?.rules,kind);
 const sourceChatIds=kind==='voice'?[...new Set([...existingRules.flatMap(rule=>data.ruleSources?.[rule]||[]),...eligible.map(row=>row.chatId)])]:[];
 return {kind,older:clone(older),before:clone(data.rules),rules,sourceChatIds,skippedWork:older.length-eligible.length};
}
async function applyCompanionFeedbackRules(characterId,proposal,rules=proposal.rules) {
 const valid=validateCompanionFeedbackRules(rules,proposal.kind),ids=new Set(proposal.older.map(row=>row.id));
 await changeCompanionArchive(characterId,archive=>{
  const data=archive[proposal.kind]=companionFeedbackData(archive,proposal.kind);
  if(JSON.stringify(data.rules)!==JSON.stringify(proposal.before)||JSON.stringify(data.raw.filter(row=>ids.has(row.id)))!==JSON.stringify(proposal.older))throw appError('这些记录刚刚发生了变化。请重新提炼，避免覆盖新的修改。');
  data.history.push(...data.raw.filter(row=>ids.has(row.id)).map(row=>({...row,distilledAt:iso()})));
  data.raw=data.raw.filter(row=>!ids.has(row.id));data.rules=valid;
  if(proposal.kind==='voice')data.ruleSources=Object.fromEntries(valid.map(rule=>[rule,[...proposal.sourceChatIds]]));
 });
 await refreshCompanionFeedback(characterId);
}
function companionFeedbackDialog(title) {
 const dialog=wsEl(document.body,'dialog',null,'sheet companion-feedback-dialog');
 const header=wsEl(dialog,'div',null,'dialog-head');wsEl(header,'h2',title);
 const close=wsEl(header,'button','×');close.type='button';close.setAttribute('aria-label','关闭');close.onclick=()=>dialog.close('cancel');
 const body=wsEl(dialog,'div',null,'dialog-body');
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 return {dialog,body,close};
}
function reviewCompanionFeedbackRules(proposal) {
 const {dialog,body}=companionFeedbackDialog(proposal.kind==='voice'?'确认语气特征':'确认修正规则');
 dialog.dataset.feedbackReview=proposal.kind;
 wsEl(body,'p','先核对变化，再保存。原文会保留在历史记录里。','help');
 if(proposal.skippedWork)wsEl(body,'p',proposal.skippedWork+' 条工作对话记录只收进历史，不参与语气提炼。','help');
 const before=wsEl(body,'section',null,'feedback-comparison');wsEl(before,'h3','现在的规则');
 wsEl(before,'pre',proposal.before.join('\n')||'（无）');
 const after=wsEl(body,'section',null,'feedback-comparison');wsEl(after,'h3','提炼后的规则（可修改）');
 const area=wsEl(after,'textarea');area.value=proposal.rules.join('\n');area.rows=6;area.setAttribute('aria-label','提炼后的规则');
 const removed=proposal.before.filter(rule=>!proposal.rules.includes(rule)),added=proposal.rules.filter(rule=>!proposal.before.includes(rule));
 if(removed.length)wsEl(body,'p','移除 / 改写：'+removed.join('；'),'feedback-removed');
 if(added.length)wsEl(body,'p','新增 / 改写：'+added.join('；'),'feedback-added');
 const error=wsEl(body,'p','','bad');error.setAttribute('role','alert');
 const actions=wsEl(body,'div',null,'actions'),cancel=wsEl(actions,'button','暂不保存'),apply=wsEl(actions,'button','确认保存','primary');
 cancel.type=apply.type='button';cancel.onclick=()=>dialog.close('cancel');
 return new Promise(resolve=>{
  let chosen=null;apply.onclick=()=>{try{chosen=validateCompanionFeedbackRules(area.value.split('\n'),proposal.kind);dialog.close('yes');}catch(e){error.textContent=e.message;}};
  dialog.addEventListener('close',()=>resolve(dialog.returnValue==='yes'?chosen:null),{once:true});dialog.showModal();
 });
}
async function offerCompanionFeedbackDistill(characterId,kind) {
 const data=companionFeedbackData(await getCompanionArchive(characterId),kind),older=Math.max(0,data.raw.length-companionFeedbackLimits[kind].raw);
 if(!older)return false;
 const label=kind==='voice'?'语气样本':'修正';
 if(!await siteConfirm('有 '+older+' 条较早的'+label+'可以提炼成规则，要现在提炼吗？会使用当前辅助模型，费用按 token 计。', '提炼'+label,'现在提炼'))return false;
 const {dialog,body}=companionFeedbackDialog('正在提炼'+label),controller=new AbortController();
 wsEl(body,'p','使用当前辅助模型整理，完成后会先让你核对规则。','help');
 const stop=wsEl(body,'button','停止');stop.type='button';stop.onclick=()=>dialog.close('cancel');
 dialog.addEventListener('close',()=>controller.abort(),{once:true});dialog.showModal();
 let proposal;
 try{proposal=await requestCompanionFeedbackRules(characterId,kind,controller.signal);}
 catch(error){if(controller.signal.aborted){showToast('已停止提炼，原记录还在。');return false;}throw error;}
 finally{if(dialog.open)dialog.close('complete');}
 if(!proposal)return false;
 const rules=await reviewCompanionFeedbackRules(proposal);if(rules===null)return false;
 await applyCompanionFeedbackRules(characterId,proposal,rules);showToast('已保存规则，提炼前的原文留在历史记录里。');return true;
}
function selectedCompanionFeedbackText(row) {
 const selection=globalThis.getSelection?.(),content=row.querySelector('.content');
 if(!selection||selection.isCollapsed||!content?.contains(selection.anchorNode)||!content.contains(selection.focusNode))return '';
 return companionFeedbackText(selection.toString(),400);
}
async function regenerateCompanionFeedbackReply(chatId,messageId) {
 if(currentChat?.id!==chatId)return;
 const index=currentChat.messages.findIndex(row=>row.id===messageId);
 if(index<0)return;
 if(index<currentChat.messages.length-1){
  if(!await siteConfirm('这条后面还有对话。会从这里创建分支再重写，原对话和后续消息保留。','重写这条回复','创建分支并重写'))return;
  if(!await forkAt(messageId,{silent:true}))return;
 }
 await reroll();
}
function openCompanionCorrection(chat,message,selected='') {
 if(!idle())return;
 const archive=companionFeedbackArchive(chat),previous=companionFeedbackData(archive,'corrections').raw.findLast(row=>companionFeedbackSame(row,chat.id,message.id));
 const {dialog,body}=companionFeedbackDialog('他不会这么说');dialog.dataset.feedbackEdit='corrections';
 const quote=wsEl(wsEl(body,'label','原句（可修改，最多 300 字）','field'),'textarea');quote.rows=4;quote.maxLength=600;quote.value=companionFeedbackText(selected||previous?.quote||message.content,300);quote.setAttribute('aria-label','修正原句');
 const reason=wsEl(wsEl(body,'label','为什么 / 他会怎么说（可空）','field'),'textarea');reason.rows=3;reason.maxLength=2000;reason.value=previous?.reason||'';reason.setAttribute('aria-label','为什么 / 他会怎么说');
 const check=wsEl(body,'label',null,'check'),regenerate=wsEl(check,'input');regenerate.type='checkbox';regenerate.checked=true;wsEl(check,'span','记下后重新生成这条');
 if(chat.sourceTranscript){regenerate.checked=false;regenerate.disabled=true;wsEl(body,'p','这是导入的原文存档，记录修正后可在新对话中使用。','help');}
 wsButton(body,'记下',async()=>{
  await saveCompanionFeedback(chat,message,'corrections',{quote:quote.value,reason:reason.value});dialog.close('saved');
  const redo=regenerate.checked;await offerCompanionFeedbackDistill(chat.characterId,'corrections');
  if(redo)await regenerateCompanionFeedbackReply(chat.id,message.id);
  else showToast('已记下这条修正。');
 },'primary');dialog.showModal();reason.focus();
}
function renderCompanionFeedbackMenu(actions,tools,summary,row,message) {
 const chat=currentChat;if(!chat?.companion||message.role!=='assistant'||message.kind==='greeting')return;
 let selected='';summary.addEventListener('pointerdown',()=>{selected=selectedCompanionFeedbackText(row);});
 const negative=wsButton(actions,'👎 他不会这么说',()=>openCompanionCorrection(chat,message,selected||selectedCompanionFeedbackText(row)));
 const positive=wsButton(actions,'👍 就是这个味儿',async()=>{
  await saveCompanionFeedback(chat,message,'voice',{text:selected||selectedCompanionFeedbackText(row)||message.content});
  await offerCompanionFeedbackDistill(chat.characterId,'voice');
  showToast(chat.companion.kind==='work'?'已标记；工作对话不作为语气样本。':'已记住这个说话的样子。');
 });negative.disabled=positive.disabled=loading;
}
function renderCompanionFeedbackMarker(meta,message) {
 const chat=currentChat,kind=companionFeedbackKind(chat,message);if(!kind)return;
 const marker=wsButton(meta,kind==='voice'?'👍':'👎',()=>undoCompanionFeedback(chat,message),'companion-feedback-marker');
 marker.title=kind==='voice'?'语气样本 · 点此撤销':'修正记录 · 点此撤销';marker.setAttribute('aria-label',kind==='voice'?'撤销点赞':'撤销修正');marker.disabled=loading;
}
