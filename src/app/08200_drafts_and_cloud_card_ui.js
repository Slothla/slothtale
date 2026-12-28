function isDraft(chat){return chat?.draft===true}
// Keep the same object while browsing so greeting selection and other per-chat state survive.
let parkedDraft=null;
function discardDraft(){
 const draft=parkedDraft||(isDraft(currentChat)?currentChat:null);
 if(!draft)return;
 delete draft.pending;
 attachmentDrafts.delete(draft.id);
 if(currentChat===draft)currentChat=null;
 parkedDraft=null;
 $('messageBox').value='';growBox();
}
let chatListCleanup=null;
function cleanedChatList(){
 return chatListCleanup??=(cleanEmptyChats().finally(()=>chatListCleanup=null));
}
async function cleanEmptyChats(){
 const assistants=new Set(characters.filter(c=>c.mode==='plain').map(c=>c.id));
 const all=(await db.listChats()).filter(row=>!row.plain&&!assistants.has(row.characterId));
 const empty=[];
 for(const row of all){
  if(row.sourceTranscript||row.id===currentChat?.id||(row.messageCount??row.count)>1)continue;
  const chat=await db.getChat(row.id);
  if(chat&&!chat.archivedAt&&chat.messages.every(m=>m.kind==='greeting')){
   await db.archiveChat(row.id);SlothCloud.noteChatSave(row.id);empty.push(row.id);
  }
 }
 if(empty.length)showToast('已清理 '+empty.length+' 段空对话');
 const removed=new Set(empty);
 return all.filter(row=>!removed.has(row.id));
}
function askChoice(title,message,options,{remember=false,deleteFiles=0,help='',details,danger=false,inputValue=null,multiline=false}={}){
 const dialog=$('mzChoice'),body=$('mzChoiceActions');
 let check=null;
 $('mzChoiceTitle').textContent=title;$('mzChoiceText').textContent=message;
 if(help)wsEl($('mzChoiceText'),'small',help,'help confirm-help');
 if(remember||deleteFiles){
  const label=wsEl(body.parentElement,'label',deleteFiles?'同时删除 DeepSeek 上的 '+deleteFiles+' 个文件':'以后都自动作为私人卡上传，不再询问','check');
  check=document.createElement('input');check.type='checkbox';check.id=deleteFiles?'plainDeleteFiles':'mzRememberPrivate';
  check.checked=!!deleteFiles;
  label.prepend(check);$('mzChoiceInputWrap').before(label);
 }
 const input=$('mzChoiceInput');$('mzChoiceInputWrap').hidden=inputValue===null;
 input.value=inputValue===null?'':String(inputValue);input.rows=multiline?4:1;
 input.setAttribute('aria-label',message);input.dataset.multiline=String(multiline);
 body.replaceChildren();dialog.returnValue='cancel';
 if(details){
  const button=wsEl(body,'button','查看明细');button.type='button';button.onclick=details;
 }
 const destructive=danger||/(?:删除|清空|恢复第|恢复到|全部恢复|覆盖|放弃)/.test(title+' '+message);
 for(const [value,label] of options){
  const button=wsEl(body,'button',label,value==='yes'?(destructive?'danger':'primary'):'');
  button.value=value;button.type='submit';
  if(value==='cancel')button.autofocus=true;
 }
 input.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!multiline){e.preventDefault();body.querySelector('button[value="yes"]')?.click();}
 };
 return new Promise(resolve=>{
  dialog.addEventListener('close',()=>{
   const result={value:dialog.returnValue,remember:!!check?.checked,input:input.value};
   check?.closest('label').remove();resolve(result);
  },{once:true});
  dialog.showModal();
  const cancel=body.querySelector('button[value="cancel"]');
  if(inputValue!==null&&!destructive)input.focus();else (cancel||body.querySelector('button'))?.focus();
 });
}
async function siteConfirm(text,title='确认操作',label='确认'){
 return (await askChoice(title,text,[['cancel','取消'],['yes',label]])).value==='yes';
}
async function sitePrompt(text,value='',title='输入内容',{multiline=false}={}){
 const answer=await askChoice(title,text,[['cancel','取消'],['yes','保存']],{inputValue:value,multiline});
 return answer.value==='yes'?answer.input:null;
}


// Display-only OD header suppression. Source greetings and request assembly never use this helper.
function odGreetingDisplay(text,character=currentCharacter){
 const raw=String(text??'');
 if(!character?.od||character.hideOdGreetingTitle===false)return raw;
 // Match only the exact, importer-recognized first-line metadata format. Filename guesses do not count.
 const detected=ODImport.classify('',raw);
 if(detected.detectedBy!=='header'||detected.type!=='greeting')return raw;
 const newline=raw.indexOf('\n');
 // A title without any following body is retained rather than turning a greeting blank.
 if(newline<0||!raw.slice(newline+1).trim())return raw;
 return raw.slice(newline+1).replace(/^\r?\n/,'');
}
function renderOdGreetingToggle(host,character,next,draft=null){
 if(!character?.od)return;
 const label=wsEl(host,'label',null,'check od-greeting-display');
 const toggle=wsEl(label,'input');toggle.type='checkbox';toggle.checked=character.hideOdGreetingTitle!==false;
 wsEl(label,'span','显示时隐藏 OD 标题行');
 toggle.addEventListener('change',()=>{
  if(draft){RoleDraftC6.set(draft,'hideOdGreetingTitle',toggle.checked?(draft.base.hideOdGreetingTitle===true?true:undefined):false);return;}
  if(toggle.checked)delete next.hideOdGreetingTitle;else next.hideOdGreetingTitle=false;
  wsDirty=true;
 });
 wsEl(host,'p','只影响聊天和开场白选择器的显示；原文与发给模型的内容保留。','help');
}

function roleGreetings(character){
 if(['plain','companion'].includes(character?.mode))return [];
 if(character.od)return clone(character.od.greetings||[]);
 const d=character.cardV2.data;
 if(builtInCardLive(character))return clone(roleOD(character).greetings);
 const texts=[d.first_mes,...(Array.isArray(d.alternate_greetings)?d.alternate_greetings:[])];
 const langs=d.extensions?.mizuki_greeting_languages||[];
 return texts.flatMap((text,index)=>typeof text==='string'&&text!==''?[{text,language:langs[index]||(index===0?'default':''),...(Number.isInteger(character.cardImportReport?.groupGreetingStart)&&index>character.cardImportReport.groupGreetingStart?{groupOnly:true}:{})}]:[])
  .map(g=>({...g,language:g.language||'default'}));
}
function updateRoleGreetings(card,greetings){
 const d=card.data;
 d.first_mes=greetings[0]?.text||'';
 d.alternate_greetings=greetings.slice(1).map(g=>g.text);
 d.extensions??={};
 d.extensions.mizuki_greeting_languages=greetings.map(g=>g.language);
}
function editRoleGreetings(parent,greetings,input,limit,character=null,next=character,draft=null){
 const host=wsEl(parent,'section',null,'section');wsEl(host,'h3','开场白');
 renderOdGreetingToggle(host,character,next,draft);
 const change=()=>{if(draft)RoleEditorsC6.greetingRows(draft,greetings);else wsDirty=true;};
 const list=wsEl(host,'div');
 function draw(){
  list.replaceChildren();
  for(const [i,g] of greetings.entries()){
   const row=wsEl(list,'section',null,'dice-edit-item');
   wsEl(row,'strong',i===0?'主开场白':'备选 '+i);
   const lang=input(row,'语言 · '+(i+1),g.language||'default',0,0);
   const text=input(row,'开场白 · '+(i+1),g.text,limit);
   lang.addEventListener('input',()=>{g.language=lang.value;change();});
   text.addEventListener('input',()=>{g.text=text.value;change();});
   const actions=wsEl(row,'div',null,'actions');
   for(const [offset,label] of [[-1,'上移'],[1,'下移']]){
    const button=wsButton(actions,label,()=>{
     [greetings[i],greetings[i+offset]]=[greetings[i+offset],greetings[i]];change();draw();
    });
    button.disabled=!greetings[i+offset];
   }
   wsButton(actions,'删除开场白',()=>{greetings.splice(i,1);change();draw()},'danger');
  }
 }
 wsButton(host,'添加开场白',()=>{greetings.push({language:'default',text:''});change();draw()});
 draw();
}
// P9-B2：选择框默认选中哪一条，跟着设置里的“新对话开场”走：先找这门语言，没有就找原始开场，再没有就第一条。
function greetingDefaultIndexV030(greetings){
 const wanted=state.settings.greetingChoice||'zh';
 let index=greetings.findIndex(g=>g.language===wanted);
 if(index<0)index=greetings.findIndex(g=>g.language==='default');
 return index<0?0:index;
}
function greetingLabel(g,index){
 const language={zh:'中文',en:'英文',ja:'日文',ko:'韩文',de:'德文',fr:'法文',es:'西班牙文',ru:'俄文',it:'意大利文',pt:'葡萄牙文'}[String(g.language).toLowerCase().split('-')[0]];
 const title=(typeof g.title==='string'&&g.title.trim())||'开场白 '+(index+1);
 return title+(language?'（'+language+'）':'')+(g.groupOnly?' · 群聊专用来源':'');
}
function greetingChoice(greetings,character=currentCharacter){
 if(greetings.length<2)return Promise.resolve(0);
 const preferred=greetingDefaultIndexV030(greetings);
 const dlg=$('greetingsDialog'),body=$('greetingsChoices');body.replaceChildren();dlg.returnValue='cancel';
 for(const [index,g] of greetings.entries()){
  const row=wsEl(body,'label',null,'greeting-choice');
  const radio=wsEl(row,'input');radio.type='radio';radio.name='greeting-index';radio.value=String(index);radio.checked=index===preferred;
  row.dataset.language=g.language;row.title=g.language;
  const info=wsEl(row,'span');wsEl(info,'strong',greetingLabel(g,index));
  wsEl(info,'small',odGreetingDisplay(g.text,character).split(/\r?\n/).filter(line=>line.trim()).slice(0,2).join('\n'));
 }
 return new Promise(resolve=>{
  dlg.addEventListener('close',()=>resolve(dlg.returnValue==='yes'?Number(body.querySelector(':checked').value):null),{once:true});
  dlg.showModal();
 });
}
function renderGreetingNavigation(bubble,chat){
 if(!isDraft(chat))return;
 const selected=draftGreetingIndices.get(chat)??0,choices=roleGreetings(currentCharacter);
 if(choices.length<2)return;
 const row=wsEl(bubble,'div',null,'greeting-nav');
 const prev=wsButton(row,'‹',()=>switchDraftGreeting(chat,selected-1));prev.setAttribute('aria-label','上一条开场白');prev.disabled=selected===0;
 wsEl(row,'span',(selected+1)+'/'+choices.length);
 const next=wsButton(row,'›',()=>switchDraftGreeting(chat,selected+1));next.setAttribute('aria-label','下一条开场白');next.disabled=selected===choices.length-1;
}
const draftGreetingIndices=new WeakMap();
async function switchDraftGreeting(chat,index,checkCurrent){
 const choice=roleGreetings(currentCharacter)[index];
 if(!isDraft(chat)||chat!==currentChat||!choice)return;
 // An unfinished settlement belongs to the original greeting instance.
 const next={...chat,messages:[{id:uid(),role:'assistant',kind:'greeting',content:choice.text,createdAt:iso()}]};
 delete next.pending;
 tavernRollbackV025(next,[]);mvuInitChatV026(next,currentCharacter,{greeting:choice.text,force:true});await tavernArchiveMessageV025(next,next.messages[0]);
 checkCurrent?.();
 if(chat!==currentChat||!isDraft(chat))return;
 currentChat=next;draftGreetingIndices.set(next,index);
 worldReplay(next);renderAll();
}

const APP_VERSION='v0.35.0',APP_VERSION_LINE='树懒物语 SlothTale '+APP_VERSION;
// Hotfix 0.31: tools/assemble.py replaces the token with a fingerprint of the built page, so testers can tell builds apart.
const APP_BUILD_V031='@SRCFP@';
const ROLE_TABS=[
 ['overview','概览','选择开场白、开始新对话，或继续这个角色的已有对话。'],
 ['memory','记忆档案','按实际日期保存关系说明和时间档案。'],
 ['card','角色卡','角色卡正文和开场白会用于这个角色的所有对话。'],
 ['compat','酒馆兼容','管理卡片的显示、世界书与脚本。'],
 ['assembly','提示词组装',''],
 ['supplement','补充设定与资料库','简介用于角色列表。补充设定与资料库条目由这个角色的所有对话共用。'],
 ['tracker','追踪器','这里定义字段和初始值。每段对话各自保存当前值。'],
 ['tools','骰子与世界','这里定义世界初始值、随机项、NPC 和进度钟。实际状态保存在各自对话里。'],
 ['history','版本历史','查看角色卡的历史版本，恢复时会另存为新版本。'],
 ['transfer','导入导出','在这里更新本机角色卡或导出文件。'],
];
function rolePanels(){
 RoleEditorsC6.attach(null,null);
 const parking=$('characterPanel').querySelector('.advanced-body');
 for(const id of ['characterIntro','characterSupplement']){const parent=$(id).closest('label');parent.hidden=false;parking.append(parent)}
 for(const id of ['saveCharacter','loreList','addLore'])parking.append($(id));
 for(const id of ['trackerEnabled','trackerEditor','trackerImportMode'])parking.append($(id).closest('label'));
 parking.append($('applyTracker').parentElement,$('trackerEditorStatus'));
 return parking;
}
function roleSupplementTab(body,draft=null){
 if(draft){
  RoleEditorsC6.supplement(body,draft);wsEl(body,'h3','资料库');
  const list=wsEl(body,'div');list.dataset.draftLore='';
  RoleEditorsC6.paintLore(list,draft);body.append($('addLore'));
  renderWorldBookActions(body,RoleDraftC6.view(draft));return;
 }
 for(const id of ['characterIntro','characterSupplement'])body.append($(id).closest('label'));
 body.append($('saveCharacter'));wsEl(body,'h3','资料库');
 body.append($('loreList'),$('addLore'));
}
function roleTrackerTab(body,c){
 if(c.mode==='companion')return;
 const draft=RoleEditorsC6.active(body);
 const node=wsEl(body,'div',null,'tracker-definition');
 for(const id of ['trackerEnabled','trackerEditor','trackerImportMode'])node.append($(id).closest('label'));
 node.append($('applyTracker').parentElement,$('trackerEditorStatus'));
 if(draft)renderODSettings();
 if(trackerDefinition(c)?.fields.length||draft?.pending.has('tracker'))return;
 const card=wsEl(body,'section',null,'section');node.hidden=true;
 wsEl(card,'p','追踪器用字段记录时间、地点或进度。每段对话从这里的初始值开始。');
 wsButton(card,'新建追踪器',()=>{
  node.hidden=false;card.hidden=true;
  if(!$('trackerEditor').value)$('trackerEditor').value=JSON.stringify({ourdreamTracker:1,fields:[{key:'location',label:'地点',type:'text',initial:'',evidence:'character'}]},null,2);
  $('trackerEditor').focus();
 });
}
async function showChatWorld(){
 const chat=currentChat,table=worldTable();
 if(!chat||!table)return;
 $('wsChatOptions').close();$('chatWorldDialog').showModal();worldOptions();
}
async function renderChatWorld(){
 const chat=currentChat,table=worldTable(),body=$('chatWorldState'),history=$('chatWorldHistory');
 body.replaceChildren();history.replaceChildren();
 if(!chat||!table)return;
 const world=Dice.replay(table,chat.messages);
 if(Object.keys(world).length){
  const state=wsEl(body,'section',null,'section');wsEl(state,'h3','现在的世界状态');
  const sources={initial:'初始值',dice:'掷出',story:'剧情',manual:'手动'};
  for(const [key,current] of Object.entries(world))wsEl(state,'p',(table.state[key]?.note||key)+' · '+current.value+' · '+(sources[current.source]||current.source));
 }
 const current=actorCurrent(chat,table);
 if(table.clocks?.length){
  const group=wsEl(body,'section',null,'section');wsEl(group,'h3','进度钟');
  let secret;
  for(const clock of table.clocks){
   if(!clock.visible&&!secret){secret=wsEl(group,'details');wsEl(secret,'summary','隐藏进度钟 · 可能剧透')}
   const value=current.clocks[clock.id];
   wsEl(clock.visible?group:secret,'p',clock.name+' · '+(value?.filled??clock.init??0)+'/'+clock.segments+(value?.disabled?' · 已停用':''));
  }
 }
 wsEl(history,'h3','这段对话的随机记录');
 await diceRecords(history,currentCharacter,chat);
}
function releaseVersion(parent){
 const button=wsButton(parent,APP_VERSION_LINE,()=>{
  const dialog=$('releaseHistoryDialog'),body=$('releaseHistoryBody');body.replaceChildren();
  const project='https://github.com/Slothla/slothtale';
  for(const [label,url] of [['项目地址',project],['下载本地包和自建站点包',project+'/releases']]){
   const link=wsEl(wsEl(body,'p'),'a',label);link.href=url;link.target='_blank';link.rel='noopener';
  }
  for(const entry of RELEASE_CHANGES){
   const section=wsEl(body,'section',null,'section');wsEl(section,'h3',entry[0]);wsEl(section,'p',entry[1]);
  }
  dialog.showModal();
 },'version-link');
 wsEl(button,'span',' · 构建 '+APP_BUILD_V031,'build-tag-v031');
 return button;
}

function roleIntro(parent,text){
 const brief=wsEl(parent,'small',text||'','role-intro');
 if(!text)return brief;
 parent.title=text;
 let timer;
 parent.addEventListener('pointerdown',event=>{
  if(event.pointerType!=='mouse')timer=setTimeout(()=>{longRolePress.add(parent);$('roleIntroText').textContent=text;$('roleIntroDialog').showModal()},500);
 });
 for(const event of ['pointerup','pointercancel','pointerleave'])parent.addEventListener(event,()=>clearTimeout(timer));
 parent.addEventListener('click',event=>{if(longRolePress.delete(parent)){event.preventDefault();event.stopImmediatePropagation()}},true);
 return brief;
}
const longRolePress=new WeakSet();


function cloudSetV024(obj,path,value){
 let dest=obj;for(const part of path.slice(0,-1)){if(!dest[part]||typeof dest[part]!=='object'||Array.isArray(dest[part]))dest[part]={};dest=dest[part];}
 if(value===undefined)delete dest[path.at(-1)];else dest[path.at(-1)]=clone(value);
}
function photoReferencePurposeV024(model,prefs=photoPrefs()){
 if(!model||!model.references)return 'none';
 const custom=prefs.referencePurposes?.[model.id];if(['identity','base','none'].includes(custom))return custom;
 return model.id==='wavespeed-ai/z-image/turbo'?'base':'identity';
}
function photoPurposeSettingV024(model){
 const select=$('photoReferencePurpose');if(!select)return;
 select.value=photoReferencePurposeV024(model);select.disabled=!model?.references;
 select.onchange=()=>runUI(async()=>{if(!model)return;await setPhotoPreference('referencePurposes',{...photoPrefs().referencePurposes,[model.id]:select.value});});
}
function assetCountText({emotion,background,other}){
 return (emotion+background+other)+' 张（表情 '+emotion+' 张、背景 '+background+' 张、其他 '+other+' 张）';
}
function renderAssetReport(body,counts){
 if(!counts)return;
 if(Array.isArray(counts)){
  if(counts.length)wsEl(body,'p','旧版报告中有 '+counts.length+' 条未导入资源。','help');
  return;
 }
 wsEl(body,'h3','素材保存情况');
 wsEl(body,'p','已保存 '+assetCountText(counts)+'。');
 if(counts.skipped)wsEl(body,'p','已选择只导入角色，未保存 '+counts.skipped+' 张素材。');
 if(counts.quota)wsEl(body,'p','本机空间不足，'+counts.quota+' 张未存上，已计入缺失。');
 wsEl(body,'p',counts.external+' 张是外部网址，未下载。'+counts.missing+' 张未找到或未能保存。','help');
 if(counts.unsupported)wsEl(body,'p','已保存的素材中有 '+counts.unsupported+' 个文件不支持显示。','help');
 if(counts.unreferenced)wsEl(body,'p','压缩包里另有 '+counts.unreferenced+' 个未引用文件，未保存。','help');
 if(counts.skippedBlocks)wsEl(body,'p','已跳过 '+counts.skippedBlocks+' 个关键字过长的 PNG 素材块。','help');
}
function showCardImportReportV024(report,c,focusRisks=false){
 const d=$('v016Details'),body=$('v016DetailsBody');body.replaceChildren();$('v016DetailsTitle').textContent='酒馆卡导入报告';
 if(c&&!focusRisks)importSummaryV028(body,report,c);
 renderAssetReport(body,report.resources);
 const risks=renderCardScriptRisks(body,report.scriptRisks);
 const detail=wsEl(body,'details',null,'advanced');
 wsEl(detail,'summary','技术明细');
 const technical=wsEl(detail,'div',null,'advanced-body');
 wsEl(technical,'p','来源格式：'+(c?.cardImportReport?.format||report.format));
 if(report.note)wsEl(technical,'p',report.note,'help');
 for(const [key,label] of [['normalized','已归一化'],['mapped','已映射'],['unimported','未用于对话的字段'],['unsupported','保留原值但不执行的内容']]){
  if(!report[key]?.length)continue;wsEl(technical,'h3',label);for(const value of report[key])wsEl(technical,'p',value,'help');
 }
 if(c&&!focusRisks)wsButton(body,'一键准备好这张卡',()=>tavernPrepareRoleV027(c,d),'primary');
 d.showModal();
 if(focusRisks&&risks){d.scrollTop=0;risks.tabIndex=-1;risks.focus({preventScroll:true});}
}
function localTimeV0282(at){const d=new Date(at);return Number.isNaN(d.getTime())?String(at||''):d.toLocaleString('zh-CN',{hour12:false});}
