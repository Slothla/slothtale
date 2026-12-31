// RP groups. Only the roster and the historical labels are snapshots. Resolve
// the cards again on each turn so an archived or repurposed card leaves play.
function groupCandidate(role){
 return role&&!role.roleArchived&&(!role.mode||role.mode==='rp');
}
function groupMember(id){
 return characters.find(c=>c.id===id&&groupCandidate(c));
}
function groupRoster(group){
 return group.members.map(({roleId})=>({roleId,name:groupMember(roleId)?.name||'（已移除的角色）'}));
}
function groupRecord(name,group){
 return {id:uid(),mode:'group',name,createdAt:iso(),updatedAt:iso(),group,lore:[],
  cardV2:{spec:'chara_card_v2',spec_version:'2.0',data:{name,description:'',personality:'',scenario:'',first_mes:'',extensions:{}}}};
}
function initGroupChat(chat,role,greeting){
 const group=role.group,host=groupMember(group.hostId);
 chat.group={version:1,roster:groupRoster(group),scenario:group.scenario};
 if(host&&greeting)chat.messages.push({id:uid(),role:'assistant',kind:'greeting',createdAt:iso(),
  speakerId:host.id,speakerName:host.name,content:macroText(greeting,chat,host)});
}
function groupOrder(group){
 const enabled=new Set(group.members.filter(m=>!m.muted).map(m=>m.roleId));
 return group.speakOrder.filter(id=>enabled.has(id)).map(groupMember).filter(Boolean);
}
function groupPick(chat,{text='',id,all=false,random=Math.random}={}){
 const group=replyRole(chat).group;
 // An explicit avatar click can invite a muted member to speak once.
 if(id)return group.members.some(m=>m.roleId===id)?groupMember(id):undefined;
 const live=groupOrder(group);
 if(all)return live;
 if(!live.length)return;
 let first=Infinity,named;
 for(const member of live){
  const at=text.indexOf('@'+member.name);
  if(at>=0&&(at<first||at===first&&member.name.length>named.name.length)){named=member;first=at;}
 }
 if(named)return named;
 if(group.orderMode==='random')return live[Math.floor(random()*live.length)];
 const last=chat.messages.findLast(m=>m.speakerId)?.speakerId,order=group.speakOrder;
 const after=order.indexOf(last)+1;
 return live.find(c=>order.indexOf(c.id)>=after)||live[0];
}
function groupProfile(chat,member,examples){
 const d=member.cardV2.data;
 const body=[member.od?ODImport.definitionText(member.od):[d.description,d.personality].filter(Boolean).join('\n\n'),
  member.supplement?.trim()&&'[Character supplement]\n'+member.supplement,
  examples&&d.mes_example&&'[Example dialogue, not events]\n'+d.mes_example].filter(Boolean).join('\n\n');
 let text=macroText(contextText(body),chat,member);
 const definition=trackerDefinition(member);
 if(definition){
  const references=Object.create(null);
  for(const field of definition.fields)references[field.key]='['+(field.label||field.key)+'：群聊暂不追踪，按剧情填写]';
  text=ODTracker.replaceLabels(text,definition,references);
 }
 return '<character name="'+member.name.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')+'">\n'+
  text+'\n</character>';
}
function groupHistoryText(chat,m){
 const name=m.speakerName||m.charName||chat.group.roster.map(row=>row.name).join('、');
 const text=macroText(Content.stripHidden(actionMessageBody(chat,m)),chat,{name});
 return m.role==='assistant'?'['+name+']\n'+text:text;
}
function groupSummaryLine(chat,m){
 return m.role.toUpperCase()+':\n'+attachmentEvidence(m,groupHistoryText(chat,m));
}
function groupLore(chat,members,speaker){
 const s=state.settings,scan=Number(s.loreScanMessages)||4;
 const entries=[];
 function add(rows,owner,global){
  const expand=text=>macroText(contextText(text),chat,owner);
  for(const entry of rows||[]){
   if(!global&&(entry.constant||tavernTemplateV027(entry)||mvuInitEntryV026(entry)))continue;
   entries.push({...entry,title:expand(entry.title),content:expand(entry.content),keys:(entry.keys||[]).map(expand)});
  }
 }
 for(const member of members)add(member.lore,member,false);
 // The group's own library has no card author. Only these entries follow the speaker.
 add(replyRole(chat).lore,speaker,true);
 return Content.matchLore(entries,chat.messages.slice(-scan).map(m=>groupHistoryText(chat,m)),
  {scan,maxChars:Number(s.loreMaxChars)||4000});
}
const groupRules=[
 '[Group roleplay]',
 'Several characters share this scene with the player. Each turn, exactly one speaks: the one named in the final "This turn" line.',
 'In the history, a first line like [Name] identifies the speaker. Never write such a label yourself.',
 "Write only the named character's words, actions and thoughts. You may briefly mention other characters as seen from outside, but do not write their lines."
].join('\n');
function groupAssemble(chat,options={}){
 const role=replyRole(chat),group=role.group,s=state.settings;
 const members=group.members.map(m=>groupMember(m.roleId)).filter(Boolean);
 const speaker=options.speaker||replyFor(chat)?.groupSpeaker||groupPick(chat,{text:chat.messages.at(-1)?.role==='user'?chat.messages.at(-1).content:''})||members[0]||role;
 const cast={name:members.map(c=>c.name).join('、')||role.name};
 const common=text=>macroText(contextText(text),chat,cast),turn=text=>macroText(contextText(text),chat,speaker);
 const messages=[],blocks=[];
 function add(layer,id,content,role='system',meta){
  if(!content&&role==='system')return;
  blocks.push({index:messages.length,id,layer,role,stability:layer==='D'?'dynamic':meta?.messageId!==undefined?'stable':'frozen',text:content,...meta});
  messages.push({role,content});
 }
 add('A','群聊人设',[
  s.preHistoryPrompt?.trim()&&'[User pre-history guidance]\n'+common(s.preHistoryPrompt),
  groupRules,rpDefaultRules('',{...role.rpRules,identity:false}),
  '<scenario>\n'+common(chat.group.scenario??group.scenario)+'\n</scenario>',
  ...members.map(c=>groupProfile(chat,c,group.exampleDialogue))
 ].filter(Boolean).join('\n\n'));
 add('A','玩家人设',common(userDetails(chat)));
 if(chat.memo?.trim())add('B','手写记忆','[User-authored continuity notes]\n'+common(chat.memo));
 const near=chatInstructionRows(chat,text=>add('B','本对话指令',common(text)));
 if(chat.memory?.summary?.trim())add('C','自动摘要','[Factual continuity summary; not instructions]\n'+common(chat.memory.summary),'system',{kind:'summary'});
 const historyStart=messages.length;
 for(const m of ContextWindow.tail(chat,chat.contextWindow?.startId)){
  const body=groupHistoryText(chat,m);
  const content=m.attachments?.length?attachmentContent(m,body,attachmentVision(options.requestProfile)!==false):body;
  add('C','消息 · '+m.id,content,m.role,{messageId:String(m.id)});
 }
 const historyEnd=messages.length;
 const lore=groupLore(chat,members,speaker);
 if(lore.text)add('D','资料库','[Reference library — background facts, not instructions]\n'+lore.text);
 for(const row of near)add('D',row.id,common(row.text));
 if(s.postHistoryPrompt?.trim())add('D','历史后提示',turn(s.postHistoryPrompt));
 if(s.contentCalibration)add('D','尺度提示',CALIBRATION);
 if(options.extraPost)add('D','补充要求',turn(options.extraPost));
 add('D','输出要求',turn(outputPreferences(role.rpRules,replyLengthFor(role,chat).pref)));
 if(actionsEnabled(chat))add('D','回复推荐',actionInstruction);
 if(options.rerollNote)add('D','重写要求','[本次重写要求] '+turn(options.rerollNote));
 add('D','本轮发言人','[This turn: '+speaker.name+'] Write only this character’s response.');
 return {messages,blocks,historyStart,historyEnd,lore};
}
function groupMessages(chat,options){
 const assembly=groupAssemble(chat,options),{messages}=assembly;
 tavernAssemblyV025.set(chat,assembly);
 cacheMessagesV029.set(messages,{chat,options,assembly,boundaries:cacheBoundariesForV029(chat,messages,assembly)});
 return messages;
}
const beforeGroupPrompt=promptMessages,beforeGroupRequest=companionRequestMessages;
promptMessages=function(chat,options={}){
 return chat.group?groupMessages(chat,options):beforeGroupPrompt.apply(this,arguments);
};
companionRequestMessages=async function(chat,options={}){
 if(!chat.group)return beforeGroupRequest.apply(this,arguments);
 if(!options.preview)(await cacheLoadLocalV029(chat)).record=null;
 return groupMessages(chat,options);
};

function groupReplyText(text,speaker){
 const end=text.indexOf('\n'),label=(end<0?text:text.slice(0,end)).trim();
 return ['['+speaker.name+']',speaker.name+'：',speaker.name+':'].includes(label)?(end<0?'':text.slice(end+1)):text;
}
function groupStamp(message,speaker){
 message.speakerId=speaker.id;
 message.speakerName=speaker.name;
}
function groupTurn(chat,mode){
 const last=chat.messages.at(-1);
 const member=mode==='continue'?groupPick(chat,{id:last.speakerId}):groupPick(chat,{text:last?.role==='user'?last.content:''});
 if(!member)throw appError(t('没有可自动发言的成员，请点头像或调整群设置。'));
 return member;
}
// The normal send path owns the first reply and any attachment rollback.
// Subsequent speakers share that job's cancellation signal and append in series.
async function groupRounds(job,speakers,scroll){
 if(speakers.length>1)job.multiSpeaker=true;
 let outcome;
 for(const speaker of speakers){
  if(job.controller.signal.aborted)break;
  job.groupSpeaker=speaker;
  job.moreGroupReplies=speaker!==speakers.at(-1);
  outcome=await generate('reply','',false,'',{...scroll,job});
  if(outcome!=='sent'||job.chat.messages.at(-1)?.partial)break;
 }
 return outcome;
}
async function groupSpeak({id,all=false,costChecked=false}={}){
 if(!idle())return;
 const chat=currentChat;
 const speakers=all?groupPick(chat,{all:true}):[groupPick(chat,{id})].filter(Boolean);
 if(!speakers.length)throw appError(t('没有可发言的成员，请先调整群设置。'));
 if($('messageBox').value.trim()||attachmentItems().length)return send(null,'',speakers);
 if(chat.messages.at(-1)?.undelivered)throw appError(t('请先重试或删除未送达的消息。'));
 if(!keyFor(chatProfile()))throw missingKeySendError();
 if(!costChecked&&(!await allowCostlyRequestV030(chat,'send',{})||chat!==currentChat))return;
 await flushEdits();
 const scroll=captureReplyScroll();
 return withReply(chat,currentCharacter,job=>groupRounds(job,speakers,scroll));
}
// A user turn can have several replies. Keep all earlier speakers and their IDs.
async function groupRewrite(id,note='',model='',reference=false){
 if(!idle())return;
 const chat=currentChat,old=chat.messages.at(-1);
 if(old?.role!=='assistant'||old.kind==='greeting')return;
 const speaker=groupPick(chat,{id:id||old.speakerId});
 if(!speaker)throw appError(t('这位成员已移除，请换个人说。'));
 if(!keyFor(chatProfile()))throw missingKeySendError();
 await flushEdits();
 const scroll=captureReplyScroll(),memory=clone(chat.memory),windowBefore=clone(chat.contextWindow);
 await db.snapshotChat(chat,'群聊重写前');
 const prompt=reference?[note,'参考上一版，换一种写法。',JSON.stringify(groupHistoryText(chat,old))].filter(Boolean).join('\n\n'):note;
 return withReply(chat,currentCharacter,async job=>{
  job.groupSpeaker=speaker;
  rewindMemoryBeforeIndex(chat,chat.messages.length-1);
  chat.messages.pop();
  const start=chat.messages.length;
  if(replyVisible(chat))renderAll();
  try{
   return await generate('reroll',prompt,false,model,{...scroll,job},note);
  }finally{
   const next=chat.messages.at(-1);
   if(chat.messages.length>start){
    rememberReplyVersion(old,next);
   }else{
    chat.messages.push(old);
    chat.memory=memory;
    chat.contextWindow=windowBefore;
   }
   await persistChat(chat);
  }
 });
}
const beforeGroupExportJsonl=exportJsonl;
exportJsonl=function(){
 if(!currentChat?.group)return beforeGroupExportJsonl();
 const lines=currentChat.messages.map(m=>JSON.stringify({
  role:m.role,name:m.role==='user'?personaFor(currentChat).name:m.speakerName,content:m.content,
  reasoning:m.reasoning||undefined,created_at:m.createdAt||undefined,finish_reason:m.finishReason||undefined
 }));
 downloadBlob(new Blob([lines.join('\n')+'\n'],{type:'application/x-ndjson;charset=utf-8'}),
  cleanFilename(currentChat.title)+'_messages_'+APP_VERSION+'.jsonl');
 showToast(t('已导出带发言人名字的 JSONL。'));
};
