// One live reply owns its conversation until the final write. Request assembly
// also uses copies of that conversation (e.g. automatic continuation).
let activeReply=null;
function replyFor(chat){
 return activeReply&&chat?.id===activeReply.chatId&&chat.characterId===activeReply.roleId?activeReply:null;
}
function replyRole(chat){return replyFor(chat)?.role||currentCharacter}
function replyVisible(chat){
 return !homeVisible&&currentChat===chat&&(!wsReady||wsPage===wsConversationPath(chat));
}
function replyBusyText(){
 return t('『{name}』正在回复，等它写完或先停止。',{name:activeReply.name});
}
function checkReplyRole(id){
 if(activeReply&&activeReply.roleId===id)throw appError(replyBusyText(),'REPLY_BUSY');
}
function replyNotice(chat,text,error=false){
 const job=replyFor(chat);
 showToast(job&&!replyVisible(chat)?'『'+job.name+'』'+(chat.title||'')+' · '+text:text,error);
}
function replyError(chat,error){
 // A pending dialog can outlive a change of selection on the same route.
 if(!homeVisible&&(!wsReady||wsPage===wsConversationPath(chat)))showError(error);
 else replyNotice(chat,humanize(error).message,true);
}

// runUI serializes foreground edits. Release that lock once the reply has
// taken ownership, while the caller still awaits the complete operation.
const runForeground=runUI;
let releaseForeground;
runUI=async function(task){
 let work;
 await runForeground(()=>{
  const handoff=new Promise(resolve=>{releaseForeground=resolve;});
  work=(async()=>task())().catch(error=>error.code==='REPLY_BUSY'?showToast(error.message):showError(error));
  return Promise.race([work,handoff]).finally(()=>{releaseForeground=null;});
 });
 await work;
};

function bindReplyBar(){
 const bar=document.createElement('aside');
 bar.id='replyBar';bar.hidden=true;
 document.body.insertBefore(bar,$('app'));
 const status=wsEl(bar,'span');status.id='replyStatus';status.setAttribute('role','status');
 wsEl(status,'span').id='replyName';
 wsEl(status,'span').id='replyState';
 const back=wsButton(bar,t('回到对话'),()=>wsGo(wsConversationPath(activeReply.chat)));
 back.id='replyReturn';
 const stop=wsEl(bar,'button',t('停止'));stop.type='button';stop.id='replyStop';
 stop.onclick=()=>activeReply?.controller.abort();
 const reason=wsEl($('composerWrap'),'small');reason.id='replyBusyReason';reason.hidden=true;
}
function updateReplyBar(){
 // updateButtons can run before the startup bindings create the bar.
 if(!$('replyBar'))return;
 const job=activeReply,away=!!job&&!replyVisible(job.chat);
 $('replyBar').hidden=!job;
 $('replyReturn').hidden=!away;
 $('replyName').textContent=job?'『'+job.name+'』':'';
 $('replyState').textContent=job?(job.waiters.size?t('需要你确认'):t('正在回复…')):'';
 $('replyBusyReason').hidden=!away||homeVisible;
 if(away){
  $('replyBusyReason').textContent=replyBusyText();
  $('send').setAttribute('aria-describedby','replyBusyReason');
 }else $('send').removeAttribute('aria-describedby');
 if(job&&!away)for(const resume of job.waiters)resume();
}
async function waitForReplyPage(chat,signal){
 const job=replyFor(chat);
 if(!job||replyVisible(chat))return;
 const stop=job.controller.signal;
 let resume;
 try{
  await new Promise(resolve=>{
   resume=resolve;job.waiters.add(resume);updateReplyBar();
   if(signal.aborted||stop.aborted)resolve();
   else{
    signal.addEventListener('abort',resume,{once:true});
    stop.addEventListener('abort',resume,{once:true});
   }
  });
  stop.throwIfAborted();signal.throwIfAborted();
 }finally{
  signal.removeEventListener('abort',resume);stop.removeEventListener('abort',resume);
  job.waiters.delete(resume);updateReplyBar();
 }
}
// The caller of generate may also need to restore a rejected image or record a version.
async function withReply(chat,role,work){
 const job=startReply(chat,role);
 try{return await work(job)}
 catch(error){
  if(replyVisible(job.chat))throw error;
  replyError(job.chat,error);
 }finally{
  finishReply(job);
  holdScroll=false;
  if(replyVisible(chat)&&job.scroll){replyScrollPosition=job.scroll;restoreReplyScroll()}
 }
}
function startReply(chat,role){
 const controller=new AbortController();
 activeReply={chat,role,chatId:chat.id,roleId:role.id,name:role.displayName||role.name,
  controller,waiters:new Set(),row:null,after:[]};
 loading=true;activeRequest=controller;
 releaseForeground?.();
 updateButtons();
 return activeReply;
}
function finishReply(job){
 job.row?.remove();
 if(!replyVisible(job.chat)){
  for(const [id,p] of scriptInjectionsV026)if(p.chatId===job.chatId)scriptInjectionsV026.delete(id);
 }
 activeReply=null;loading=false;activeRequest=null;
 if(replyVisible(job.chat))renderAll();
 else updateButtons();
 // 后台整理等收尾工作在这轮回复交还发送键之后再开始。
 for(const run of job.after){if(operationBusy)setTimeout(run,0);else run();}
}

// The composer is shared by all routes. Keep unsent text out of chat records.
const composerText=new Map();
function changeComposer(from,to=null){
 if(from?.id===to?.id)return;
 const box=$('messageBox');
 if(from&&box.value)composerText.set(from.id,box.value);
 box.value=composerText.get(to?.id)||'';
 composerText.delete(to?.id);growBox();
}
