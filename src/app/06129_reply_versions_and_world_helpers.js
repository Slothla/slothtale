/* v0.22 B: an explicit one-request profile, with reply versions in the chat. */
function rerollTargetProfile(modelId='',current=chatProfile()) {
 const next=clone(current),model=String(modelId||'').trim();
 if(model)next.model=model;
 return next;
}
function rerollModelLabel(model,provider) {
 if(!model)return '';
 const lists=provider?[MODEL_PRESETS[provider]||[]]:Object.values(MODEL_PRESETS);
 const preset=lists.flat().find(item=>item.id===model);
 return (preset?.shortLabel||preset?.label||String(model).split('/').at(-1)).replace(/^Claude\s+/u,'').trim();
}
function replyVersionEntries(message) {
 const raw=Array.isArray(message?.replyVersions)?message.replyVersions:[];
 const entries=raw.filter(item=>item&&item.role==='assistant'&&typeof item.content==='string');
 const bare=clone(message||{});delete bare.replyVersions;
 if(bare.role==='assistant'&&typeof bare.content==='string'){
  const index=entries.findIndex(item=>item.id===bare.id);
  if(index<0)entries.push(bare);else entries[index]=bare;
 }
 return entries.map(item=>{const out=clone(item);delete out.replyVersions;return out;});
}
const replyVersionUserFields=['content','auto','trackerRound','world','dice','entities','clocks','webMode','webHelper','webHelperUsage','tavernVariableSnapshot','tavernWorldSnapshot'];
function captureReplyVersionState(user,pending) {
 const state={userId:user?.id||'',user:{},tavernSnapshots:true};
 for(const key of replyVersionUserFields)if(Object.hasOwn(user||{},key))state.user[key]=clone(user[key]);
 if(pending)state.pending=clone(pending);
 return state;
}
function rememberReplyVersion(previous,next,previousState,nextState) {
 if(!previous||!next||next.role!=='assistant')return;
 const prior=clone(previous);
 if(previousState)prior.replyVersionState=clone(previousState);
 if(nextState)next.replyVersionState=clone(nextState);
 const versions=replyVersionEntries(prior),bare=clone(next);delete bare.replyVersions;
 const index=versions.findIndex(item=>item.id===bare.id);
 if(index<0)versions.push(bare);else versions[index]=bare;
 next.replyVersions=versions;
}
function renderReplyVersions(parent,message) {
 if(message.role!=='assistant'||message.kind==='greeting'||!Array.isArray(message.replyVersions)||message.replyVersions.length<2)return;
 const versions=replyVersionEntries(message),current=versions.findIndex(item=>item.id===message.id);
 const group=wsEl(parent,'details',null,'reply-versions');
 const mixedModels=new Set(versions.map(entry=>entry.model).filter(Boolean)).size>1;
 wsEl(group,'summary',t('回复版本 {index} / {total}',{index:current+1,total:versions.length})+(mixedModels&&message.model?' · '+rerollModelLabel(message.model):''));
 for(const [index,entry] of versions.entries()){
  const button=wsButton(group,t('第 {n} 版',{n:index+1})+(mixedModels&&entry.model?' · '+rerollModelLabel(entry.model):'')+(entry.id===message.id?t('（当前）'):''),()=>selectReplyVersion(message.id,entry.id));
  button.title=entry.model||'';button.disabled=loading||entry.id===message.id;
 }
}
async function selectReplyVersion(messageId,versionId) {
 if(!idle()||!currentChat||currentChat.sourceTranscript)return;
 await flushEdits();const source=currentChat,index=source.messages.findIndex(item=>item.id===messageId);
 if(index<0)return;
 const message=source.messages[index],versions=replyVersionEntries(message),choice=versions.find(item=>item.id===versionId);
 if(!choice||choice.id===message.id)return;
 const historical=index<source.messages.length-1;
 if(historical&&!await siteConfirm(t('这条之后已有对话。切换回复时会创建独立分支，保留原来的后续对话。'),t('切换回复版本'),t('创建分支并切换')))return;
 const target=historical?await forkAt(messageId,{silent:true}):source;
 if(!target)return;
 await db.snapshotChat(target,SnapshotReason.switchReply);
 const at=target.messages.findIndex(item=>item.id===messageId);if(at<0)return;
 rewindMemoryBeforeIndex(target,at);
 const state=choice.replyVersionState;
 if(state?.user&&state.userId){
  const userIndex=target.messages.findIndex(item=>item.id===state.userId&&item.role==='user');
  if(userIndex>=0&&userIndex<at)for(const key of replyVersionUserFields){
   if(Object.hasOwn(state.user,key))target.messages[userIndex][key]=clone(state.user[key]);
   else if(state.tavernSnapshots||!['tavernVariableSnapshot','tavernWorldSnapshot'].includes(key))delete target.messages[userIndex][key];
  }
 }
 target.messages[at]={...clone(choice),replyVersions:versions};
 delete target.messages[at].partial;
 if(choice.partial)target.messages[at].partial=true;
 tavernRollbackV025(target);delete target.tavernPromptCache;
 const prior=target.messages.slice(0,at).findLastIndex(row=>row.tavernVariableSnapshot);
 mvuReplayAfterHistoryV026(target,prior+1);
 repairMemory(target);repairContextWindow(target,at+1);restoreTrackerAt(target);diceInvalidate(target);worldReplay(target);
 if(state?.pending)target.pending=clone(state.pending);
 target.updatedAt=iso();await persistChat(target);renderAll();
 showToast(historical?t('已在新分支中切换回复版本，原对话保留。'):t('已切换回复版本。'));
}
function rerollSelectedModel() {
 const selected=$('rerollModel').value;
 return selected==='__current'?'':selected==='__custom'?$('rerollModelId').value.trim():selected;
}
function renderRerollModelChoices(keep=false) {
 const select=$('rerollModel'),previous=keep?select.value:'__current';
 select.replaceChildren();select.add(new Option(t('当前模型（默认） · {model}',{model:rerollModelLabel(chatProfile().model,chatProfile().id)}),'__current'));
 for(const item of MODEL_PRESETS[chatProfile().id]||[])select.add(new Option(item.label,item.id));
 select.add(new Option(t('其他模型 ID…'),'__custom'));
 select.value=[...select.options].some(option=>option.value===previous)?previous:'__current';
 if(!keep)$('rerollModelId').value='';
 updateRerollModelHints();
}
function updateRerollModelHints() {
 const selected=$('rerollModel').value,custom=selected==='__custom',model=rerollSelectedModel();
 $('rerollModelIdField').hidden=!custom;
 $('rerollCacheHint').hidden=!model||model===chatProfile().model;
 const target=rerollTargetProfile(model),hint=$('rerollModelCapabilities');
 if(custom&&!model){hint.textContent=t('填写当前服务商提供的完整模型 ID。');return}
 try{
  const config=API.buildRequest({profile:target,settings:chatRequestSettings(currentChat,target),kind:'chat',messages:[{role:'user',content:'…'}]});
  hint.textContent=config.warnings.join(' ');
 }catch(error){hint.textContent=error.message||t('请检查模型 ID。')}
}
let rerollPanelChat='',rerollRetryId=null,rerollPanelRetry=false,rerollPanelApplying=false;
async function applyRerollModel() {
 if(rerollPanelApplying||operationBusy||!idle()||currentChat?.id!==rerollPanelChat)return;
 const note=World.limit($('rerollInput').value.trim(),1000),model=rerollSelectedModel();
 if($('rerollModel').value==='__custom'&&!model){$('rerollModelId').focus();showToast(t('请填写这次重写使用的模型 ID。'),true);return}
 if(model.length>200||/[\u0000-\u0020\u007f]/u.test(model)){showToast(t('模型 ID 不应含空格或控制字符，长度不能超过 200。'),true);return}
 $('rerollFailure').hidden=true;$('rerollFailure').replaceChildren();$('rerollDialog').close();
 if(rerollRetryId)return retryUndeliveredV030(rerollRetryId,model);
 let outcome;
 rerollPanelApplying=true;updateButtons();
 try{outcome=await reroll(note,false,undefined,model,$('rerollReference').checked)}finally{
  rerollPanelApplying=false;updateButtons();
  rerollPanelRetry=outcome!=='sent';
  if(rerollPanelRetry&&!homeVisible&&currentChat?.id===rerollPanelChat){
   const failure=$('rerollFailure');failure.hidden=false;
   if($('errorDialog').open){
    failure.replaceChildren(...[...$('errorContent').children].filter(node=>!node.classList.contains('actions')).map(node=>node.cloneNode(true)));
    $('errorDialog').close();
   }else failure.textContent=t('这次重写没有完成，重写要求和模型选择已保留。');
   renderRerollModelChoices(true);$('rerollDialog').showModal();$('rerollInput').focus();
  }
 }
}

function rerollOpen(){openRerollPanel(null)}
function openRerollPanel(retryId){
 if(!idle()||currentChat?.sourceTranscript||(!retryId&&!currentChat?.messages.some(m=>m.role==='user')))return;
 rerollRetryId=retryId;
 if(retryId)rerollPanelRetry=false;
 $('rerollInput').parentElement.hidden=$('rerollReference').parentElement.hidden=!!retryId;
 $('rerollDialog').querySelector('h2').textContent=retryId?t('换模型重试'):t('重写');
 $('rerollApply').textContent=retryId?t('重试'):t('重写');
 const keep=rerollPanelRetry&&rerollPanelChat===currentChat.id;
 if(!keep){$('rerollReference').checked=false;$('rerollInput').value='';$('rerollFailure').hidden=true;$('rerollFailure').replaceChildren();}
 rerollPanelChat=currentChat.id;renderRerollModelChoices(keep);
 $('rerollDialog').showModal();$(retryId?'rerollModel':'rerollInput').focus();
}
function worldBind(){
 $('worldEnabled').onchange=e=>runUI(async()=>{
  const chat=currentChat,table=worldTable();if(!chat||!table||!idle())return;
  worldInitial(chat,table).enabled=e.target.checked;diceInvalidate(chat);await persistChat(chat);if(e.target.checked)await diceRecalculate(chat,currentCharacter);worldOptions();worldRenderHud();
 });
 $('worldActivity').onchange=e=>runUI(async()=>{
  const chat=currentChat,table=worldTable();if(!chat||!table||!idle())return;
  worldInitial(chat,table).activity=e.target.value;await persistChat(chat);
 });
 $('worldRedraw').onclick=()=>runUI(async()=>{
  $('wsChatOptions').close();$('chatWorldDialog').close();await reroll('',true);
 });
 $('rerollExtra').onclick=rerollOpen;
 $('rerollApply').onclick=()=>applyRerollModel().catch(showError);
 $('rerollModel').onchange=updateRerollModelHints;
 $('rerollModelId').oninput=updateRerollModelHints;
 $('rerollInput').onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('rerollApply').click()}
 };
 $('toast').onclick=()=>{$('toast').hidden=true;clearTimeout(toastTimer)};
}

function worldTimestamp(value){
 const d=new Date(value);
 if(Number.isNaN(d.getTime()))return '—';
 if(slothLanguage==='en')return fmtDateTime(d);
 const pad=n=>String(n).padStart(2,'0');
 return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes());
}
// Chromium sometimes omits offsets in JSON.parse errors. Scan the exact
// input only on failures so the editor can still identify the offending line.
function worldJsonLine(source){
 let offset=0;
 const skip=()=>{while(/[ \t\r\n]/.test(source[offset]||''))offset++};
 function take(token){skip();if(source[offset]!==token)throw Error();offset++}
 function string(){
  take('"');
  while(offset<source.length){
   const c=source[offset++];
   if(c==='"')return;
   if(c.charCodeAt(0)<32){offset--;throw Error()}
   if(c==='\\'){
    const escape=source[offset++];
    if(escape==='u'){
     for(let i=0;i<4;i++){
      if(!/^[0-9a-f]$/i.test(source[offset]||''))throw Error();
      offset++;
     }
    }else if(!escape||!'"\\/bfnrt'.includes(escape)){offset--;throw Error()}
   }
  }
  throw Error();
 }
 function value(){
  skip();const char=source[offset];
  if(char==='"'){string();return}
  if(char==='{'||char==='['){
   const close=char==='{'?'}':']';
   offset++;skip();
   if(source[offset]===close){offset++;return}
   for(;;){
    if(char==='{'){string();take(':')}
    value();skip();
    if(source[offset]===close){offset++;return}
    take(',');
   }
  }
  const scalar=source.slice(offset).match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?)/);
  if(!scalar)throw Error();
  offset+=scalar[0].length;
 }
 try{value();skip()}catch{}
 return source.slice(0,offset).split('\n').length;
}

