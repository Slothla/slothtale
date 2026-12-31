/* Card-script notices are transient and stay attached to their message. */
const scriptToastChatsV030=new Map();
function scriptHostToastV030(record,value){
 const raw=String(value||'');
 const prefix=/^\x1ftoast:(info|success|warning|error|dialog)\x1f/.exec(raw);
 const dialog=prefix?.[1]==='dialog',level=dialog?'info':prefix?.[1]||'info',text=raw.slice(prefix?.[0].length||0,1000);
 const messageId=record.messageId||currentChat?.messages.at(-1)?.id,chatId=currentChat?.id;
 if(chatId&&messageId&&text){
  const messages=scriptToastChatsV030.get(chatId)||new Map(),rows=messages.get(messageId)||[];
  messages.delete(messageId);
  messages.set(messageId,[...rows.slice(-19),{level,text,at:Date.now()}]);
  if(messages.size>200)messages.delete(messages.keys().next().value);
  scriptToastChatsV030.delete(chatId);scriptToastChatsV030.set(chatId,messages);
  if(scriptToastChatsV030.size>32)scriptToastChatsV030.delete(scriptToastChatsV030.keys().next().value);
 }
 if(dialog||level==='error'||currentCharacter?.scriptToastModeV030==='popup')showToast(text.slice(0,500),level==='error');
 return {ok:true};
}
const scriptToastBeforeDetailsV030=scriptDetailsBodyV026;
scriptDetailsBodyV026=function(body,role,options){
 const result=scriptToastBeforeDetailsV030(body,role,options);
 const mode=tavernSelectV025(body,t('脚本提示'),role.scriptToastModeV030==='popup'?'popup':'silent',[['silent',t('静默')],['popup',t('弹出')]]);
 mode.onchange=()=>runUI(async()=>{
  const selected=mode.value==='popup'?'popup':'silent';
  await roleWriteV027(role.id,latest=>{latest.scriptToastModeV030=selected;});
  await reloadCharacters();
 });
 return result;
};
const scriptToastBeforeMessageV030=messageNode;
messageNode=function(message){
 const row=scriptToastBeforeMessageV030.apply(this,arguments),chatId=currentChat?.id;
 const tools=row.querySelector('.message-tools');
 if(!tools||!message.id||!chatId)return row;
 const actions=tools.querySelector('.message-actions');
 if(!actions)return row;
 const render=()=>{
  actions.querySelector('.script-toast-log-v030')?.remove();
  const notices=scriptToastChatsV030.get(chatId)?.get(message.id);
  if(!notices?.length)return;
  let advanced=actions.querySelector('.menu-more-v024');
  if(!advanced){
   advanced=wsEl(actions,'details',null,'menu-more-v024');
   wsEl(advanced,'summary',t('更多 · 调试与高级'));
  }
  const log=wsEl(advanced,'details',null,'script-toast-log-v030');
  wsEl(log,'summary',t('脚本提示（{n} 条）',{n:fmtNumber(notices.length)}));
  const attention=advanced.querySelector('.mvu-report-v026');
  if(attention)advanced.insertBefore(log,attention.nextSibling);
  const levels={info:t('信息'),success:t('成功'),warning:t('警告'),error:t('错误')};
  for(const entry of notices){
   const time=slothLanguage==='en'?fmtTime(entry.at,true):new Date(entry.at).toLocaleTimeString();
   wsEl(log,'p',levels[entry.level]+' · '+time+' · '+entry.text,'help');
  }
 };
 tools.addEventListener('toggle',()=>{if(tools.open)render();});
 actions.addEventListener('beforetoggle',event=>{if(event.newState==='open')render();});
 render();
 return row;
};
