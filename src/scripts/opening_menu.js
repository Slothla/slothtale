// Runs in the opaque frame, after the optional compatibility plugins and before card code.
// Only the numeric selection is embedded. Card text still goes through the filtered RPC.
async function installFrameDialogsAndSwipes(initialIndex){
 const notice=value=>{
  const prefix='\x1ftoast:dialog\x1f';
  void Mizuki.toast(prefix+String(value).slice(0,1000-prefix.length)).catch(()=>{});
 };
 window.alert=notice;
 window.confirm=value=>{notice(value);return false;};
 window.prompt=value=>{notice(value);return null;};

 const helper=window.TavernHelper;
 if(!helper?.mizukiCompatibilityVersion)return;
 const fail=(code,message)=>{throw Object.assign(Error(message),{code});};
 const unsupported=()=>fail('UNSUPPORTED_SWIPES','只有开场白提供选项，其他楼层没有历史 swipe 副本。');
 let greetings=[];
 if(initialIndex>=0){
  try{greetings=(await Mizuki.getCharacter()).greetings||[];}
  catch(e){console.warn('无法读取开场白列表',e.code);}
 }
 function read(get,range,options){
  if(!options||typeof options!=='object'||Array.isArray(options)||
     !('include_swipe' in options||'include_swipes' in options))return get(range,options);
  const {include_swipe,include_swipes,...filters}=options;
  if(!include_swipe&&!include_swipes)return get(range,filters);
  function withSwipes(rows){
   if(!greetings.length||rows.some(row=>row.message_id!==0))unsupported();
   return rows.map(row=>{
    const matched=greetings.indexOf(row.message);
    const swipe_id=matched<0||greetings[initialIndex]===row.message?initialIndex:matched;
    return {...row,swipes:greetings.slice(),swipe_id};
   });
  }
  const rows=get(range,filters);
  return rows?.then?rows.then(withSwipes):withSwipes(rows);
 }
 async function select(id,n,options){
  if(options&&(Object.keys(options).some(k=>!['swipe_id','refresh'].includes(k))||
    ![undefined,'affected','display_and_render_current'].includes(options.refresh)))fail('UNSUPPORTED_MESSAGE_OPTION','不支持这个开场白刷新选项。');
  if((id!==0&&id!=='0')||Mizuki.getCurrentMessageIdSync()!==0||!greetings.length)fail('INVALID_GREETING','只能在开场楼层切换开场白。');
  if(!Number.isSafeInteger(n)||n<0||n>=greetings.length)fail('INVALID_GREETING','开场白序号超出范围。');
  if(Mizuki.getLastMessageIdSync()>0)fail('GREETING_LOCKED','已有后续消息，不能再切换开场白。');
  // Numeric floor zero is reserved for selection. Ordinary edits use opaque string IDs.
  try{await Mizuki.editMessage(0,'swipe:'+n);}
  catch(error){
   // A shared view seeds its new mirror, then cancels pending calls from the old view.
   // Only acknowledge the switch if the new opening actually matches the requested one.
   if(error.code!=='VIEW_CHANGED'||Mizuki.getCurrentMessageIdSync()!==0||
      Mizuki.getLastMessageIdSync()!==0||Mizuki.getChatMessagesSync(0)[0].message!==greetings[n])throw error;
  }
 }
 const methods={
  getChatMessages:(range,options)=>read(helper.getChatMessages,range,options),
  getChatMessagesAsync:async(range,options)=>read(helper.getChatMessagesAsync,range,options),
  setChatMessage:async(text,id,options)=>{
   if(typeof text!=='string'||text!==greetings[options?.swipe_id])fail('INVALID_GREETING','只能选择卡片已有的开场白。');
   return select(id,options.swipe_id,options);
  },
  setChatMessages:async(updates,options)=>{
   if(!Array.isArray(updates)||!updates.some(row=>row&&Object.hasOwn(row,'swipe_id')))return helper.setChatMessages(updates,options);
   const [row]=updates;
   if(updates.length!==1||Object.keys(row).some(k=>!['message_id','swipe_id'].includes(k)))fail('INVALID_GREETING','切换开场白时不能同时修改其他消息或正文。');
   return select(row.message_id,row.swipe_id,options);
  }
 };
 Object.assign(window,methods);
 const descriptors={...Object.getOwnPropertyDescriptors(helper),...Object.getOwnPropertyDescriptors(methods)};
 window.TavernHelper=Object.freeze(Object.defineProperties({},descriptors));
}

function scriptFramePlugins(plugins,chat,character){
 const result=plugins.map(p=>({id:p.id,name:p.manifest.name,code:p.code}));
 const message=chat.messages[0];
 const index=message?.kind==='greeting'?(draftGreetingIndices.get(chat)??
  roleGreetings(character).findIndex(g=>g.text===(message.tavernArchived?.source??message.content))):-1;
 const code='export {}; await ('+installFrameDialogsAndSwipes.toString()+')('+(Number.isSafeInteger(index)?index:-1)+');';
 result.push({id:'sloth-dialogs-and-swipes',name:'脚本提示和开场白',code});
 return result;
}

// Already guarded by editHistory, the per-chat write queue and the view binding.
// Never interpret script input as message text, even for direct calls to Mizuki.
async function scriptSwitchGreeting(record,value,ctx){
 const chat=currentChat,opening=chat.messages[0];
 const reject=message=>{throw Object.assign(Error(message),{code:'INVALID_GREETING'});};
 function check(){
  scriptCheckContextV026(record,ctx);
  scriptCheckBindingV028(record,ctx);
  if(currentChat!==chat||opening?.kind!=='greeting'||chat.messages[0]!==opening||
     record.messageId!==opening.id||ctx.binding.messageId!==opening.id)reject('只能在当前开场楼层切换开场白。');
  if(!isDraft(chat)||chat.messages.length!==1)reject('对话已经开始，不能再切换开场白。');
 }
 check();
 const match=/^swipe:(0|[1-9]\d*)$/.exec(value),index=Number(match?.[1]);
 if(!Number.isSafeInteger(index)||!roleGreetings(currentCharacter)[index])reject('开场白序号超出范围。');
 await switchDraftGreeting(chat,index,check);
 return {ok:true};
}
