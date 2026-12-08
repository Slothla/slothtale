/* v0.21: user-selected companion options. No per-turn state enters the fixed prefix. */
const companionKinds={companion:'陪伴',work:'工作',mixed:'混合'};
const companionOwnLifeChoices={
 unset:['完全不指定（默认，交给模型和人设）','',''],
 none:['不编：只说档案里有的事','你自己的日常只说档案和对话里已有的；没有的就不编，可以说“今天没什么特别的”。','For your own daily life, mention only what is already in the archives or conversation. Do not invent missing details; you can say “Nothing special today.”'],
 small:['只编小事','你可以有些不影响设定的小日常（吃了什么、看了什么、天气让你想到什么），但不编重大事件、新的人物或新的经历。','You may invent small everyday details that do not change your established identity, such as a meal, something you read, or a thought prompted by the weather. Do not invent major events, new people, or new life experiences.'],
 free:['自由发挥','你可以自由地过自己的日子，编出合理的经历和小事，但要和人设、档案保持一致，说过的就算数。','You may freely imagine plausible experiences and everyday details in your own life. Keep them consistent with your persona and archives, and honor what you have already said happened.']
};
const companionPromptFuture='想精细调整陪伴时的底层提示词？高级设置里会有提示词组装（下个版本）。';
function companionChatKind(chat){
 const kind=chat?.companion?.kind||chat?.companionKind;
 return Object.hasOwn(companionKinds,kind)?kind:'companion';
}
function companionPersonaEmpty(c,archive){
 const d=c?.cardV2?.data||{};
 const fields=[d.description,d.personality,c?.od?.fields?.apd,c?.persona,c?.personaDescription,c?.companionSettings?.persona]
  .filter(value=>typeof value==='string');
 const text=[...new Set(fields)].join('').replace(/\s/gu,'');
 const relationship=typeof archive?.relationship==='string'?archive.relationship:archive?.relationship?.text;
 return Array.from(text).length<40&&!safe(relationship).trim();
}
function companionArchiveForChat(chat){
 return companionReferences.get(chat)||(currentChat?.id===chat?.id?companionReferences.get(currentChat):null)||{};
}
function companionOwnLifeInstruction(chat){
 const value=companionArchiveForChat(chat).settings?.ownLife||'unset';
 const row=companionOwnLifeChoices[value]||companionOwnLifeChoices.unset;
 const text=row[chat.companion.language==='en'?2:1];
 return text?'\n'+text:'';
}
function companionIdentityGuard(chat){
 const c=currentCharacter?.id===chat.characterId?currentCharacter:characters.find(c=>c.id===chat.characterId);
 if(!companionPersonaEmpty(c,companionArchiveForChat(chat)))return '';
 return '\n'+(chat.companion.language==='en'
  ?"You have no established identity yet. Do not invent a job, home, family or past for yourself, and do not take the user's details as your own. If unsure, say so."
  :'你目前没有设定好的身份。不要给自己编职业、住址、家庭或经历，也不要把用户说过的事当成你自己的。不确定时就说不确定。');
}
async function renderCompanionOwnLife(parent,c){
 const panel=wsEl(parent,'fieldset',null,'companion-own-life');
 wsEl(panel,'legend','他自己的日常');
 const archive=await getCompanionArchive(c.id);
 if(!panel.isConnected)return;
 const value=archive.settings?.ownLife||'unset';
 for(const [key,[label]] of Object.entries(companionOwnLifeChoices)){
  const row=wsEl(panel,'label',null,'companion-choice');
  const input=wsEl(row,'input');input.type='radio';input.name='companion-own-life-'+c.id;input.value=key;
  input.checked=value===key;row.append(document.createTextNode(label));
  input.onchange=()=>runUI(async()=>{
   await setCompanionArchiveSetting(c.id,'ownLife',key);
   if(currentChat?.characterId===c.id)companionReferences.set(currentChat,await getCompanionArchive(c.id));
   showToast('已保存自己的日常设置。');
  });
 }
 wsEl(panel,'p','当下的互动（比如你说我回来了，他抱你一下）不受这里影响。','help');
}
function companionArchiveHasContent(archive){
 return !!(Object.keys(archive?.days||{}).length||Object.keys(archive?.topics||{}).length||safe(archive?.relationship?.text).trim());
}
async function renderCompanionPersonaNotice(parent,c,{chat=false}={}){
 const archive=await getCompanionArchive(c.id);
 if(!parent.isConnected)return;
 const info=typeof mzCompanionSyncInfo==='function'?mzCompanionSyncInfo(c.id):{};
 const pending=!companionArchiveHasContent(archive)&&info?.remotePending;
 if(!companionPersonaEmpty(c,archive)&&!pending)return;
 const box=wsEl(parent,'aside',null,'companion-persona-warning');
 box.dataset.personaWarning='';box.setAttribute('role','status');
 wsEl(box,'p',pending?'云端有记忆档案还没下载，请先同步，再开始陪伴。':'这个角色还没有人设，陪伴时他不知道自己是谁。可以从导入的对话生成人设草稿，或者手写几句。');
 if(pending)wsButton(box,'先同步',async()=>{await mzSync();if(chat)await renderCompanionChatNotice();else await wsRender();});
 wsButton(box,'生成人设草稿 / 手写',async()=>{
  await wsGo('character/'+encodeURIComponent(c.id)+'/card');
  const button=[...$('wsPage').querySelectorAll('button')].find(x=>x.textContent==='从记忆档案生成草稿');
  (button?.closest('section')||$('wsPage').querySelector('[data-persona-description]'))?.scrollIntoView({block:'center'});
 });
}
let companionNoticeSequence=0;
async function renderCompanionChatNotice(){
 const sequence=++companionNoticeSequence,chat=currentChat,c=currentCharacter;
 let host=$('companionChatNotice');
 if(!host){host=document.createElement('div');host.id='companionChatNotice';$('chatScroll').prepend(host);}
 host.replaceChildren();host.hidden=!chat?.companion||homeVisible;
 if(host.hidden||!c)return;
 const archive=await getCompanionArchive(c.id);
 if(sequence!==companionNoticeSequence||currentChat!==chat)return;
 if(!companionPersonaEmpty(c,archive)&&!(typeof mzCompanionSyncInfo==='function'&&mzCompanionSyncInfo(c.id)?.remotePending))return;
 await renderCompanionPersonaNotice(host,c,{chat:true});
}
function companionWorkSummary(chat){
 const title=companionPreviewText(chat?.title||'工作事项',100);
 return '一起处理了「'+title+'」里的工作。';
}
/* A change of category is an explicit user edit; old daily evidence remains in history. */
function reclassifyCompanionDays(archive,chats,changedIds=null){
 const byId=new Map(chats.map(chat=>[chat.id,chat]));
 const affected=new Set();
 for(const record of Object.values(archive.days||{})){
  const sources=[...new Set((record.refs||[]).map(ref=>ref.chatId))].map(id=>byId.get(id)).filter(Boolean);
  if(!sources.length)continue;
  const kinds=sources.map(companionChatKind),allWork=kinds.every(kind=>kind==='work');
  const kind=allWork?'work':kinds.some(kind=>kind!=='companion')?'mixed':'companion';
  const sourceChanged=changedIds&&sources.some(source=>changedIds.has(source.id));
  if((record.kind||'companion')===kind&&!sourceChanged)continue;
  const {history=[],...previous}=clone(record);
  (record.history??=[]).push({...previous,at:iso(),change:'conversation-kind'});
  record.kind=kind;record.editedAt=iso();affected.add(record.date);
  const workIds=new Set(sources.filter(chat=>companionChatKind(chat)==='work').map(chat=>chat.id));
  record.quotes=(record.quotes||[]).filter(quote=>!workIds.has(quote.chatId));
  if(allWork){
   record.summary=companionWorkSummary(sources[0]);record.quotes=[];record.tags=[];record.points={};
   record.personaSummary='';record.workSummary=record.summary;delete record.voice;
   for(const item of archive.open||[])if(item.source==='day:'+record.date)item.kind='work';
  }else if(kind==='mixed'){
   record.personaSummary='';record.workSummary='一起处理了工作事项。';
   record.needsKindRefresh=true;
  }else record.needsKindRefresh=true;
 }
 if(affected.size){
  for(const [key,topic] of Object.entries(archive.topics||{})){
   topic.points=(topic.points||[]).filter(point=>archive.days?.[point.date]?.kind!=='work'&&!archive.days?.[point.date]?.needsKindRefresh);
   if(!topic.points.length)delete archive.topics[key];
  }
  for(const month of Object.values(archive.months||{}))if(!month.sources?.length||(month.sources||[]).some(date=>affected.has(date)))month.stale=true;
  if(archive.relationship)archive.relationship.stale=true;
  for(const proposal of archive.proposals||[])if(!proposal.sources?.length||(proposal.sources||[]).some(date=>affected.has(date)))proposal.stale=true;
 }
 return affected.size;
}
async function setCompanionChatKinds(ids,kind){
 if(!Object.hasOwn(companionKinds,kind))throw appError('请选择陪伴、工作或混合。');
 const roles=new Set(),changedIds=new Set();
 for(const id of [...new Set(ids)]){
  const chat=currentChat?.id===id?currentChat:await db.getChat(id);
  if(!chat?.companion)continue;
  if(companionChatKind(chat)===kind)continue;
  changedIds.add(id);
  chat.companion.kind=kind;chat.updatedAt=iso();
  if(!isDraft(chat))await db.putChat(chat);
  roles.add(chat.characterId);mzNoteChatSave(chat.id);
  if(typeof companionFeedbackChatKindChanged==='function')await companionFeedbackChatKindChanged(chat.id,kind,chat.characterId);
 }
 for(const id of roles){
  const rows=await db.listChats({characterId:id}),chats=[];
  for(const row of rows)if(row.companion){const chat=await db.getChat(row.id);if(chat)chats.push(chat);}
  await changeCompanionArchive(id,archive=>reclassifyCompanionDays(archive,chats,changedIds));
  const character=await db.getCharacter(id);
  // This is an explicit category edit. Refresh old fixed references once, here,
  // so a source newly marked as work cannot remain as raw text in a later chat.
  for(const saved of chats){
   if(saved.sourceTranscript)continue;
   const chat=currentChat?.id===saved.id?currentChat:saved;
   chat.companion.recent=await companionRecent(chat,character,chat.companion.language,chat.companion.recentExcludeId);
   if(chat.voiceSnapshot?.length){chat.voiceSnapshot=await companionPersonaVoice(id,chat.voiceSnapshot);if(!chat.voiceSnapshot.length)delete chat.voiceSnapshot;}
   chat.updatedAt=iso();await db.putChat(chat);mzNoteChatSave(chat.id);
  }
  if(currentChat?.characterId===id&&currentChat.companion&&isDraft(currentChat)){
   currentChat.companion.recent=await companionRecent(currentChat,character,currentChat.companion.language,currentChat.companion.recentExcludeId);
   if(currentChat.voiceSnapshot?.length){currentChat.voiceSnapshot=await companionPersonaVoice(id,currentChat.voiceSnapshot);if(!currentChat.voiceSnapshot.length)delete currentChat.voiceSnapshot;}
  }
  if(currentChat?.characterId===id){companionReferences.set(currentChat,await getCompanionArchive(id));librarianResults.delete(currentChat);}
 }
 await refreshList();showToast('已设为'+companionKinds[kind]+'。');
 scheduleCompanionArchives();
}
function renderCompanionKindSelect(parent,chat,{settings=false}={}){
 if(!chat?.companion)return;
 const label=wsEl(parent,'label',settings?'对话标签':null,settings?'field':'companion-kind-label');
 const select=wsEl(label,'select');select.dataset.chatKind=chat.id;select.setAttribute('aria-label','对话标签：'+(chat.title||'当前对话'));
 for(const [key,text] of Object.entries(companionKinds))select.add(new Option(text,key));
 select.value=companionChatKind(chat);
 select.onchange=()=>runUI(async()=>{
  const value=select.value;
  await setCompanionChatKinds([chat.id],value);
  if(wsPage.startsWith('chat/'))renderAll();else await wsRender();
 });
 if(settings)wsEl(label,'small','工作内容只保留一行概要，不作为人设或语气样本；混合对话会压缩其中的工作内容。','help');
}
function renderCompanionChatKindOptions(){
 const options=$('wsChatOptions').querySelector('.dialog-body');
 options.querySelector('[data-kind-options]')?.remove();
 if(!currentChat?.companion)return;
 const host=wsEl(options,'section');host.dataset.kindOptions='';options.prepend(host);
 renderCompanionKindSelect(host,currentChat,{settings:true});
}
function renderCompanionBatch(parent,chats){
 const eligible=chats.filter(chat=>chat.companion);
 if(eligible.length<2)return;
 const details=wsEl(parent,'details',null,'companion-batch');wsEl(details,'summary','批量设置对话标签');
 const body=wsEl(details,'div',null,'companion-batch-body'),selected=new Set();
 for(const chat of eligible){
  const label=wsEl(body,'label',null,'companion-choice'),box=wsEl(label,'input');box.type='checkbox';
  label.append(document.createTextNode((chat.title||'未命名对话')+' · '+companionKinds[companionChatKind(chat)]));
  box.onchange=()=>{if(box.checked)selected.add(chat.id);else selected.delete(chat.id);};
 }
 const actions=wsEl(body,'div',null,'actions');
 for(const [kind,text] of Object.entries(companionKinds))wsButton(actions,'所选设为'+text,async()=>{
  if(!selected.size)throw appError('先勾选要修改的对话。');
  await setCompanionChatKinds([...selected],kind);await wsRender();
 });
}
function personaEligibleArchive(archive){
 const next={...archive,days:{},months:{},proposals:[]};
 const excluded=new Set();
 for(const [date,record] of Object.entries(archive.days||{})){
  if(record.kind==='work'||record.pendingSummary||record.needsKindRefresh){excluded.add(date);continue;}
  const summary=record.kind==='mixed'?safe(record.personaSummary):safe(record.summary);
  if(!summary.trim()){excluded.add(date);continue;}
  next.days[date]={...record,summary};
 }
 for(const [key,month] of Object.entries(archive.months||{}))
  if(!month.stale&&!(month.sources||[]).some(date=>excluded.has(date)||archive.days?.[date]?.kind==='mixed'))next.months[key]=month;
 const usable=item=>item&&!item.stale&&!(item.sources||[]).some(date=>excluded.has(date)||archive.days?.[date]?.kind==='mixed');
 next.relationship=usable(archive.relationship)?archive.relationship:null;
 next.proposals=(archive.proposals||[]).filter(usable);
 return next;
}
async function companionPersonaVoice(characterId,voice){
 const rows=(await db.listChats({characterId})).filter(row=>row.companion&&companionChatKind(row)==='work');
 if(!rows.length)return voice;
 const archive=await getCompanionArchive(characterId),workIds=new Set(rows.map(row=>row.id));
 const texts=[];
 for(const row of rows){const chat=await db.getChat(row.id);for(const m of chat?.messages||[])if(m.role==='assistant')texts.push(Content.stripHidden(safe(m.content)));}
 return voiceList(voice).filter(sample=>!(archive.voice?.importSources?.[sample]||[]).some(id=>workIds.has(id))&&!texts.some(text=>text.includes(sample)));
}
function renderImportEmotionOption(parent,archive,onChange){
 archive.settings??={};
 const label=wsEl(parent,'label',null,'companion-emotion-card');
 const input=wsEl(label,'input');input.type='checkbox';input.checked=archive.settings.emotion!==false;
 input.setAttribute('aria-label','记住情绪的轻重（推荐）');
 const content=wsEl(label,'span');wsEl(content,'strong','记住情绪的轻重（推荐）');
 wsEl(content,'span','每天的记忆会多一个 1–5 的分数：吵架、表白、难过的那天会更容易被想起，平淡的日子慢慢变淡。整理时多花一点点费用。之后可以在角色页关掉。','help');
 input.onchange=()=>{archive.settings.emotion=input.checked;if(onChange)runUI(onChange);};
 return input;
}
function renderImportCompanionKinds(panel,job){
 const sources=companionImportSources(job);
 if(!sources.length)return;
 const section=wsEl(panel,'details',null,'companion-batch');wsEl(section,'summary','导入的对话 · 陪伴 / 工作 / 混合');
 const body=wsEl(section,'div',null,'companion-batch-body'),selected=new Set();
 for(const source of sources){
  const label=wsEl(body,'label',null,'companion-choice'),box=wsEl(label,'input');box.type='checkbox';
  label.append(document.createTextNode(source.title+' · '+companionKinds[companionChatKind(source)]));
  box.onchange=()=>{if(box.checked)selected.add(source.id);else selected.delete(source.id);};
 }
 const apply=async kind=>{
  if(!selected.size)throw appError('先勾选要修改的对话。');
  const editedName=$('importPersonaName')?.value;
  const editedDescription=$('importPersonaDescription')?.value;
  const userEdited=editedDescription!==undefined&&editedDescription!==(job.personaDraft?.description||'');
  const voiceReview=panel.querySelector('.import-voice-review');
  const editedVoice=voiceReview?[...voiceReview.querySelectorAll('textarea')].map(area=>({text:area.value,original:area.dataset.originalVoice||area.value})):
   (job.voice||[]).map(text=>({text,original:job.voiceOrigins?.[text]||text}));
  if(voiceReview)job.voiceConfirmed=voiceReview.querySelector('input[type="checkbox"]')?.checked===true;
  for(const source of sources)if(selected.has(source.id))source.companion.kind=kind;
  reclassifyCompanionDays(job.archive,sources,selected);
  const workTexts=sources.filter(source=>companionChatKind(source)==='work').flatMap(source=>source.messages.filter(m=>m.role==='assistant').map(m=>Content.stripHidden(safe(m.content))));
  const kept=editedVoice.filter(sample=>!workTexts.some(text=>text.includes(sample.original)));
  job.voice=voiceList(kept.map(sample=>sample.text));
  job.voiceOrigins=Object.fromEntries(kept.map(sample=>[sample.text,sample.original]));
  if(userEdited)job.personaDraft={name:editedName||job.title,description:editedDescription};
  else{job.personaDraft=null;job.personaDraftFailed=true;}
  if(editedName?.trim())job.title=editedName.trim();
  await db.setMeta('importJob',job);showCompanionImportStatus(job);
  showToast('标签已保存。可按新标签重新生成人设草稿。');
 };
 const actions=wsEl(body,'div',null,'actions');
 for(const [kind,text] of Object.entries(companionKinds))wsButton(actions,'所选设为'+text,()=>apply(kind));
}
function renderCompanionPromptFuture(parent){wsEl(parent,'p',companionPromptFuture,'help companion-prompt-future');}
