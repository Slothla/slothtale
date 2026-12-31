/* v0.26 application adapter. Untrusted code is never evaluated in this realm. */
const SCRIPT_PLUGIN_META_V026='mizuki:plugins:v026';
const scriptFramesV026=new Map(),scriptSnapshotsV026=new Map(),scriptLogsV026=new Map(),scriptOnceV026=new Set(),scriptStoppedV026=new Set(),scriptInjectionsV026=new Map();
const scriptAssembledInjectionsV026=new WeakMap();
let scriptPluginsV026=[],scriptReconcileQueuedV026=false,scriptActiveChatV026='',scriptGenerationV026=null,scriptGenerationBusyV026=false,scriptFocusedMessageV026='';
const scriptFeatureV026=key=>!!FEATURES_V026[key];
function scriptLogV026(characterId,row){const list=scriptLogsV026.get(characterId)||[];list.push({at:iso(),level:row?.level||'info',message:String(row?.message||row||'').slice(0,2000)});scriptLogsV026.set(characterId,list.slice(-50));}
function scriptPermissionsV026(c=currentCharacter,chat=currentChat){
 const saved=c?.scriptControlsV026||{},confirmed=saved.confirmed===true;
 return {run:scriptFeatureV026('B')&&!state.settings.disableCardScriptsV026&&((confirmed&&c?.scriptPermission==='allow')||scriptOnceV026.has(chat?.id)),generate:confirmed&&saved.generate===true,editHistory:confirmed&&saved.editHistory===true,injectPrompt:confirmed&&saved.injectPrompt===true,network:confirmed&&saved.network===true,domains:confirmed&&Array.isArray(saved.domains)?saved.domains.filter(x=>typeof x==='string'):[]};
}
function scriptModeV026(c=currentCharacter,chat=currentChat){if(scriptPermissionsV026(c,chat).run)return 'allow';if(c?.mode==='companion'||chat?.companion||c?.scriptPermission==='deny')return 'deny';return c?.scriptControlsV026?.confirmed?c.scriptPermission||'ask':'ask';}
function scriptResetImportedV026(c){
 if(!scriptFeatureV026('B'))return c;
 if(c.scriptControlsV026)c.scriptRestoredPermissionsV026=clone(c.scriptControlsV026);
 c.scriptPermission=c.mode==='companion'||c.scriptPermission==='deny'?'deny':'ask';c.scriptControlsV026={confirmed:false,generate:false,editHistory:false,injectPrompt:false,network:false,domains:[],disabledScripts:Array.isArray(c.scriptControlsV026?.disabledScripts)?c.scriptControlsV026.disabledScripts:[]};return c;
}
const importedGrantAwaitingPanel=new Set();
async function scriptSavePermissionV026(c,patch){
 const latest=await roleWriteV027(c.id,role=>{role.scriptControlsV026={...role.scriptControlsV026,...patch,confirmed:true};if(patch.run!==undefined){role.scriptPermission=patch.run?'allow':'deny';delete role.scriptControlsV026.run;}});
 if(!latest)throw appError(t('找不到这张角色卡。'));await reloadCharacters();
 for(const r of scriptFramesV026.values())if(r.characterId===c.id)r.sandbox?.setPermissions(scriptPermissionsV026(latest,currentChat));
 if(patch.run===true&&currentCharacter?.id===c.id){
  for(const key of [...scriptStoppedV026])if(key.startsWith(currentChat?.id+':'))scriptStoppedV026.delete(key);
  if(c.importedFromId&&currentChat)importedGrantAwaitingPanel.add(currentChat.id);
  resetChatWindowV024();renderAll();scriptScheduleV026();
 }
 return latest;
}
async function scriptLoadPluginsV026(){await scriptLoadTrustV027();scriptPluginsV026=scriptFeatureV026('C')?(await db.getMeta(SCRIPT_PLUGIN_META_V026)||[]):[];if(!Array.isArray(scriptPluginsV026))scriptPluginsV026=[];}
async function scriptStorePluginsV026(list){
 if(list.length>MizukiPluginFormatV026.MAX_PLUGINS||list.reduce((n,p)=>n+p.bytes,0)>MizukiPluginFormatV026.MAX_TOTAL)throw appError(t('最多安装 32 个插件，总大小 12 MB。'));
 await db.setMeta(SCRIPT_PLUGIN_META_V026,list);scriptPluginsV026=list;scriptDestroyAllV026('插件设置已更改');scriptScheduleV026();
}
async function scriptInstallPluginV026(code,source){
 const plugin=MizukiPluginFormatV026.parse(code,source),digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code));plugin.sha256=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
 await scriptStorePluginsV026([...scriptPluginsV026.filter(p=>p.id!==plugin.id),plugin]);return plugin;
}
function scriptPublicMessageV026(m,index){return {id:String(m.id),index,role:m.role,name:m.role==='user'?String(personaFor(currentChat)?.name||state.settings.userName||'你'):String(currentCharacter?.displayName||currentCharacter?.name||''),content:String(m.content||''),createdAt:String(m.createdAt||''),isGreeting:m.kind==='greeting'};}
function scriptCheckContextV026(record,ctx={}){
 if(ctx.signal?.aborted)throw Error('请求已取消。');
 if(!scriptFeatureV026('B')||state.settings.disableCardScriptsV026||!currentChat||record.chatId!==currentChat.id||record.characterId!==currentCharacter?.id||!String(wsPage||'').startsWith('chat/')||!scriptFramesV026.has(record.key)||!scriptPermissionsV026().run)throw Error('沙箱已离开当前对话或权限已撤回。');
}
function scriptSnapshotV026(record,scope='chat',chat=currentChat){
 const type=typeof scope==='object'?scope.type:scope;
 if(type==='global')return clone(state.settings.tavernGlobalVariables||{});
 if(!['chat','message',undefined].includes(type))throw Error('只支持 chat / global / message 变量。');
 const id=typeof scope==='object'?scope.messageId:record.messageId;
 const index=id?chat.messages.findIndex(m=>m.id===id):chat.messages.length-1;
 if(id&&index<0)throw Error('消息不在当前对话中。');
 if(index>=chat.messages.length-1)return clone(chat.tavernVariables||{});
 for(let i=index;i>=0;i--)if(chat.messages[i].tavernVariableSnapshot)return clone(chat.messages[i].tavernVariableSnapshot);
 return clone(chat.tavernVariableInitial||{});
}
function scriptWriteScopeV026(scope){
 const type=typeof scope==='object'?scope.type:scope;
 if(!['chat','message','global',undefined].includes(type))throw Error('不支持这个变量范围。');
 if(typeof scope==='object'&&scope.messageId&&scope.messageId!==currentChat.messages.at(-1)?.id)throw Error('不能写入历史消息快照；只能修改当前最后一条。');
 return type==='global'?'global':'chat';
}
function scriptCleanDataV026(value,max=1024*1024){const text=JSON.stringify(value);if(!text||text.length>max)throw Error('数据过大或无效。');return MizukiPluginFormatV026.json(JSON.parse(text));}
function scriptValidateVariablesV026(value,scope){
 const next=scriptCleanDataV026(value);
 if(scope==='chat'&&mvuEnabledV026(currentCharacter,currentChat))for(const field of ['stat_data','schema'])if(next[field]!==undefined)next[field]=MvuV026.clone(next[field],field==='schema'?MvuV026.LIMITS.schemaDepth:MvuV026.LIMITS.depth);
 return next;
}
function scriptDeletePathV026(data,path){
 const next=scriptCleanDataV026(data),parts=MvuV026.parsePath(path);if(!parts.length)throw Error('请指定要删除的变量路径。');let parent=next;
 for(const part of parts.slice(0,-1)){if(!parent||typeof parent!=='object'||!Object.prototype.hasOwnProperty.call(parent,part))return {data:next,deleted:false};parent=parent[part];}
 const last=parts.at(-1);if(!parent||typeof parent!=='object'||!Object.prototype.hasOwnProperty.call(parent,last))return {data:next,deleted:false};
 if(Array.isArray(parent)){if(!/^(0|[1-9]\d*)$/.test(String(last)))throw Error('数组索引无效。');parent.splice(Number(last),1);}else delete parent[last];
 return {data:next,deleted:true};
}
function scriptPermissionNameV026(permission){return {generate:t('替你发送和生成（会产生模型费用）'),editHistory:t('修改聊天记录（会改变历史前缀和缓存）'),injectPrompt:t('影响下一次发给模型的内容'),network:t('访问已选择的网络地址')}[permission]||permission;}
async function scriptAuthorizeV026(record,permission,method,args,ctx={}){
 if(activeReply?.chatId===record.chatId&&!replyVisible(activeReply.chat)){
  await waitForReplyPage(activeReply.chat,ctx.signal||activeReply.controller.signal);
 }
 scriptCheckContextV026(record,ctx);
 if(record.authorizing)throw Error('请先处理当前脚本授权。');
 record.authorizing=true;
 try{
  const decision=await scriptAskV026(t('脚本请求授权'),t('{name} 请求{action}。{warning}',{name:record.name,action:scriptPermissionNameV026(permission),warning:permission==='network'?t('允许后，它可能把可读取的聊天内容发送出去。'):''}),ctx.signal);
  scriptCheckContextV026(record,ctx);
  if(decision==='always'&&permission!=='rateLimit'){await scriptSavePermissionV026(currentCharacter,{[permission]:true});return true;}
  return decision==='once'||decision==='always';
 }finally{record.authorizing=false;}
}
function scriptEmitV026(name,payload={},chat=currentChat){
 if(!chat)return;for(const r of scriptFramesV026.values())if(r.chatId===chat.id)r.sandbox?.event(name,payload);
}
function scriptMessageEventV026(name,chat,m){if(m)scriptEmitV026(name,{id:m.id,index:chat.messages.findIndex(x=>x.id===m.id)},chat);}
function scriptQueueGenerationV026(record,kind,text,ctx){
 scriptCheckContextV026(record,ctx);if(scriptGenerationBusyV026||loading||summarizing||operationBusy)throw Error('当前已有生成或保存任务，请完成后重试。');
 if(!keyFor())throw Error('请先由你在设置中连接模型。');
 if(currentChat.sourceTranscript)throw Error('导入原文不能自动生成。');
 if(kind==='sendMessage'&&(!String(text||'').trim()||String(text).length>100000))throw Error('发送内容为空或过长。');
 if(kind==='sendMessage'&&($('messageBox').value.trim()||attachmentItems().length))throw Error('输入框已有草稿，请先由你处理后再让脚本发送。');
 if(kind==='continue'&&currentChat.messages.at(-1)?.role!=='assistant')throw Error('只有最后一条是角色回复时才能继续。');
 if(kind==='reroll'&&!currentChat.messages.some(m=>m.role==='user'))throw Error('当前没有可重写的回复。');
 const requestId=uid();scriptGenerationBusyV026=true;scriptGenerationV026={requestId,chatId:currentChat.id};
 void runUI(async()=>{
  try{
   scriptCheckContextV026(record);
   // Direct generate/continue can be called from the opening frontend before
   // the first user message. Persist that draft locally before spending tokens.
   if(kind!=='sendMessage'&&isDraft(currentChat)){
    const chat=currentChat;if(!chat.pending)diceGreeting(chat,currentCharacter,chat.messages.at(-1));delete chat.draft;
    try{await persistChat(chat);}catch(error){chat.draft=true;throw error;}
    scriptCheckContextV026(record);state.activeId=chat.id;await db.setMeta('activeId',chat.id);await db.setMeta('activeCharacterId',chat.characterId);scriptCheckContextV026(record);
   }
   if(kind==='sendMessage'){$('messageBox').value=String(text);tavernSendLiteralV025=true;try{await send();}finally{tavernSendLiteralV025=false;}}
   else if(kind==='reroll')await reroll();else await generate(kind==='continue'?'continue':'reply');
  }catch(error){scriptLogV026(record.characterId,{level:'error',message:error.message});scriptEmitV026('generation_ended',{requestId,status:'error',messageId:null});}
  finally{scriptGenerationBusyV026=false;scriptGenerationV026=null;}
 });
 return {started:true,requestId};
}
async function scriptHistoryV026(record,method,id,text,ctx){
 scriptCheckContextV026(record,ctx);if(loading||summarizing)throw Error('生成期间不能修改记录。');
 const chat=currentChat;let index=chat.messages.findIndex(m=>m.id===id);if(index<0)throw Error('消息不在当前对话中。');
 if(chat.messages[index].kind==='greeting')throw Error('脚本不能修改或删除开场白。');
 if(method==='editMessage'&&(!String(text||'').trim()||String(text).length>1024*1024))throw Error('消息为空或过长。');
 await db.snapshotChat(chat,SnapshotReason.scriptEdit);scriptCheckContextV026(record,ctx);scriptCheckBindingV028(record,ctx);index=chat.messages.findIndex(m=>m.id===id);if(index<0)throw Error('消息已经删除');
 rewindMemoryBeforeIndex(chat,index);
 if(method==='editMessage'){chat.messages[index].content=String(text);chat.messages[index].editedAt=iso();await tavernEditedV025(chat,index);if(mvuEnabledV026(currentCharacter,chat))mvuReplayAfterHistoryV026(chat,index+1);else tavernRollbackV025(chat);}
 else {chat.messages.splice(index,1);tavernRollbackV025(chat);if(mvuEnabledV026(currentCharacter,chat))mvuReplayAfterHistoryV026(chat,index);}
 diceInvalidate(chat);repairMemory(chat);repairContextWindow(chat,index);restoreTrackerAt(chat);chat.updatedAt=iso();chat.scriptHistoryChangedV026={at:iso(),index};
 await persistChat(chat);scriptEmitV026(method==='editMessage'?'message_edited':'message_deleted',{id,index},chat);renderAll();return {ok:true};
}
async function scriptNetworkV026(record,request,ctx){
 scriptCheckContextV026(record,ctx);
 const u=scriptPublicOriginV027(String(request?.url||''),location.origin);
 const permissions=scriptPermissionsV026();if(!permissions.network||!permissions.domains.includes(u.origin))throw Error('这个网络地址尚未授权，请在角色 → 高级 · 脚本中逐个选择。');
 const method=String(request.method||'GET').toUpperCase();if(!['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(method))throw Error('不支持此网络方法。');
 const headers={};for(const [key,value] of Object.entries(request.headers||{})){const k=key.toLowerCase();if(!['accept','content-type','accept-language','x-requested-with'].includes(k))throw Error('脚本联网不支持这个请求头。');headers[k]=String(value).slice(0,1000);}
 const body=request.body==null?undefined:String(request.body);if(body&&body.length>1024*1024)throw Error('网络请求正文超过 1 MB。');
 const response=await fetch(u.href,{method,headers,body:['GET','HEAD'].includes(method)?undefined:body,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:ctx.signal,cache:'no-store'});
 scriptCheckContextV026(record,ctx);const reader=response.body?.getReader(),chunks=[];let size=0;
 if(reader){try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2*1024*1024)throw Error('网络响应超过 2 MB。');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}}
 const bytes=new Uint8Array(size);let offset=0;for(const part of chunks){bytes.set(part,offset);offset+=part.length;}
 let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
 return {status:response.status,statusText:response.statusText,url:u.href,headers:{'content-type':response.headers.get('content-type')||'application/octet-stream'},bodyBase64:btoa(binary)};
}
async function scriptDispatchV026(record,method,args,ctx={}){
 scriptCheckContextV026(record,ctx);args=scriptCleanDataV026(args,2*1024*1024);
 const messages=currentChat.messages;
 switch(method){
  case 'getMessages':{const o=args[0]||{},n=messages.length;let from=Number.isInteger(o.from)?o.from:0,to=Number.isInteger(o.to)?o.to:n-1;if(from<0)from=n+from;if(to<0)to=n+to;from=Math.max(0,from);to=Math.min(n-1,to);if(o.last!==undefined)from=Math.max(from,to-Math.max(0,Math.min(200,Number(o.last)||0))+1);from=Math.max(from,to-199);return messages.slice(from,to+1).map((m,i)=>to-from<10?{...scriptPublicMessageV026(m,from+i),variables:scriptSnapshotV026(record,{type:'message',messageId:m.id})}:scriptPublicMessageV026(m,from+i));}
  case 'getMessage':{const i=messages.findIndex(m=>m.id===args[0]);if(i<0)throw Error('消息不在当前对话中。');return scriptPublicMessageV026(messages[i],i);}
  case 'getCurrentMessageId':return record.messageId||null;
  case 'getChatId':return currentChat.id;
  case 'getUserName':return String(personaFor(currentChat)?.name||state.settings.userName||'你');
  case 'getVariables':return scriptSnapshotV026(record,args[0]);
  case 'getCharacter':{const d=currentCharacter.cardV2?.data||{};return {name:String(d.name||currentCharacter.name||''),description:String(d.description||''),personality:String(d.personality||''),scenario:String(d.scenario||''),first_mes:String(d.first_mes||''),greetings:roleGreetings(currentCharacter).map(g=>g.text),character_book:{entries:(d.character_book?.entries||[]).slice(0,500).map(e=>({content:String(e.content||''),name:String(e.name||e.comment||'')}))}};}
  case 'substituteMacros':{const value=String(args[0]||'');if(value.length>1024*1024)throw Error('宏文本过长。');const chat=clone(currentChat);chat.tavernVariables=scriptSnapshotV026(record);return TavernMacrosV025.expand(value,{...tavernMacroContextV025(chat),settings:clone(state.settings)},{mode:'message',allowSideEffects:false,messageKey:'script-read',sourceKey:'script-read'}).text;}
  case 'setVariables':{const scope=scriptWriteScopeV026(args[0]),patch=scriptCleanDataV026(args[1]);if(!patch||Array.isArray(patch)||typeof patch!=='object')throw Error('变量补丁必须是 JSON 对象。');const old=scope==='global'?state.settings.tavernGlobalVariables||{}:currentChat.tavernVariables||{},next=scriptValidateVariablesV026(args[2]?.replace===true?patch:{...old,...patch},scope);if(scope==='global'){state.settings.tavernGlobalVariables=next;await persistSettings();}else{currentChat.tavernVariables=next;await tavernVariableCheckpointV025();}scriptEmitV026('variables_changed',{scope});return clone(next);}
  case 'deleteVariable':{const scope=scriptWriteScopeV026(args[0]),old=scope==='global'?state.settings.tavernGlobalVariables||{}:currentChat.tavernVariables||{},result=scriptDeletePathV026(old,String(args[1]||'')),next=scriptValidateVariablesV026(result.data,scope);if(scope==='global'){state.settings.tavernGlobalVariables=next;await persistSettings();}else{currentChat.tavernVariables=next;await tavernVariableCheckpointV025();}scriptEmitV026('variables_changed',{scope});return {ok:true,deleted:result.deleted};}
  case 'setPanelHtml':{const text=String(args[0]||'');if(text.length>1024*1024)throw Error('面板内容超过 1 MB。');record.panel=true;scriptShowPanelV026(record);return {ok:true};}
  case 'setHeight':return {height:Math.max(80,Math.min(8000,Number(args[0])||80))};
  case 'toast':return scriptHostToastV030(record,args[0]);
  case 'sendMessage':case 'generate':case 'continue':case 'reroll':return scriptQueueGenerationV026(record,method,args[0],ctx);
  case 'editMessage':case 'deleteMessage':return scriptHistoryV026(record,method,args[0],args[1],ctx);
  case 'injectPrompt':{if(!scriptFeatureV026('E'))throw Error('此构建未启用脚本提示词注入。');const text=String(args[0]||'');if(!text.trim()||text.length>32000)throw Error('提示词为空或超过 32000 字。');const existing=[...scriptInjectionsV026.values()].filter(x=>x.chatId===record.chatId);if(existing.length>=10)throw Error('待发送注入最多 10 条。');const id=uid(),position=args[1]?.position;scriptInjectionsV026.set(id,{id,text,chatId:record.chatId,sandboxId:record.key,position:Number.isSafeInteger(position)?Math.max(-10000,Math.min(10000,position)):['start','before'].includes(position)?-10000:10000});return {id};}
  case 'removeInjection':{const id=String(args[0]||''),item=scriptInjectionsV026.get(id);if(!item)return {ok:true,removed:false};if(item.sandboxId!==record.key)throw Error('只能移除自己尚未发送的注入。');scriptInjectionsV026.delete(id);return {ok:true,removed:true};}
  case 'runCommand':{const text=String(args[0]||''),parsed=TavernQuickRepliesV025.parse(text);if(!parsed.isCommand||parsed.error||parsed.unknown)throw Error(parsed.error||'这个命令不受支持。');const costs=parsed.commands.filter(c=>['send','continue','reroll','regen'].includes(c.name));if(costs.length){if(parsed.commands.length!==1)throw Error('包含生成的多段命令管道不受支持，请逐次申请生成。');const command=costs[0],kind=command.name==='send'?'sendMessage':['reroll','regen'].includes(command.name)?'reroll':'continue';await record.sandbox.guard('generate','runCommand',args,ctx);if(kind==='sendMessage')tavernComposerMacroV025.add(currentChat);return scriptQueueGenerationV026(record,kind,command.arg,ctx);}return tavernExecuteCommandsV025(text,{returnPipe:true});}
  case 'networkRequest':return scriptNetworkV026(record,args[0],ctx);
  default:throw Error('接口不存在或不在允许列表中。');
 }
}
function syncRolePanelV031(){
 const dock=$('wsRolePanelDock'),panel=dock.querySelector('#scriptPanelV026'),button=$('wsRolePanelOpen');
 const available=!!panel&&!panel.hidden&&$('app').dataset.wsPage==='chat';
 const expanded=available&&panel.open;
 if(dock.hidden===expanded)dock.hidden=!expanded;
 button.hidden=!available;button.setAttribute('aria-expanded',String(expanded));
}
function closeRolePanelV031(){
 const panel=$('wsRolePanelDock').querySelector('#scriptPanelV026');
 if(panel)panel.open=false;
 syncRolePanelV031();
}
function dockRolePanelV031(host){
 const dock=$('wsRolePanelDock'),panel=host.closest('#scriptPanelV026');
 if(!panel||panel.parentElement===dock)return;
 panel.open=false;panel.dataset.userToggledV0282='1';
 dock.append(panel);
}
function bindRolePanelV031(){
 const dock=$('wsRolePanelDock'),button=$('wsRolePanelOpen');
 new MutationObserver(syncRolePanelV031).observe(dock,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','open']});
 button.onclick=()=>{
  const panel=dock.querySelector('#scriptPanelV026:not([hidden])');
  if(panel){panel.open=!panel.open;syncRolePanelV031();}
 };
 document.addEventListener('pointerdown',event=>{
  if(!dock.hidden&&!dock.contains(event.target)&&!button.contains(event.target))closeRolePanelV031();
 });
 document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||dock.hidden||document.querySelector('dialog[open]'))return;
  try{if(document.querySelector(':popover-open'))return;}catch(error){if(error.name!=='SyntaxError')throw error;}
  closeRolePanelV031();button.focus();
 });
}
function scriptThemedHtmlV031(html){
 const theme=document.documentElement.dataset.theme;
 const scheme=theme==='dark'||theme==='light'?theme:'light dark';
 const doctype=html.match(/^\s*<!doctype\s+[^>]*>/i)?.[0]||'';
 // Let a full page lay out its own body children without an extra flex/grid item.
 const view=doctype?':where(#mizuki-shared-view){display:contents}':'';
 const defaults='<style>@layer sloth-panel-defaults{:where(html){color-scheme:'+scheme+'}:where(body){color:light-dark(#2b2721,#ebe6dd);background-color:light-dark(#ece6dc,#171b23)}'+view+'}</style>';
 return doctype+defaults+html.slice(doctype.length);
}
function scriptDestroyV026(key,reason='已停止',{retainInjections=false}={}){
 const r=scriptFramesV026.get(key);if(!r)return;scriptFramesV026.delete(key);r.sandbox?.destroy(reason);if(r.messageId&&r.host?.isConnected)scriptStaticV026(r.host,r.html,r.messageId,reason);else r.wrapper?.remove();
 if(!retainInjections)for(const [id,p] of scriptInjectionsV026)if(p.sandboxId===key)scriptInjectionsV026.delete(id);
}
function scriptDestroyAllV026(reason='已离开对话'){
 const keep=arguments.length===0&&activeReply;
 for(const [key,record] of scriptFramesV026)scriptDestroyV026(key,reason,{retainInjections:keep&&record.chatId===keep.chatId});
 for(const [id,p] of scriptInjectionsV026)if(!keep||p.chatId!==keep.chatId)scriptInjectionsV026.delete(id);
 scriptActiveChatV026='';$('scriptPanelV026')?.remove();
}
function scriptScheduleV026(){if(!scriptFeatureV026('B')||scriptReconcileQueuedV026)return;scriptReconcileQueuedV026=true;queueMicrotask(()=>{scriptReconcileQueuedV026=false;void scriptReconcileV026().catch(e=>scriptLogV026(currentCharacter?.id,{level:'error',message:e.message}));});}
async function scriptCreateV026(key,host,html,messageId,scripts,extra={}){
 const c=currentCharacter,chat=currentChat;if(scriptFramesV026.has(key)||!scriptPermissionsV026(c,chat).run)return;
 const attached=scriptFeatureV026('C')?MizukiPluginFormatV026.resolve(scriptPluginsV026,c):{plugins:[],warnings:[]};
 const record={key,host,html,messageId,chatId:chat.id,characterId:c.id,name:messageId?t('消息前端'):t('{name} 的角色脚本',{name:c.name}),panel:false,sandbox:null,epoch:uid(),viewEpoch:0,shared:extra.shared===true,part:extra.part||''};scriptFramesV026.set(key,record);host.replaceChildren();
 const status=wsEl(host,'p',t('正在检查脚本隔离条件…'),'help script-status-v026');record.status=status;
 for(const message of attached.warnings)scriptLogV026(c.id,{message});
 const trustFallback=await scriptTrustV027(c);
 if(scriptFramesV026.get(key)!==record)return;
 record.sandbox=MizukiSandboxV026.create({container:host,html:scriptThemedHtmlV031(html),scripts,plugins:scriptFramePlugins(attached.plugins,chat,c),permissions:scriptPermissionsV026(c,chat),trustFallback,messageId,shared:record.shared,mirror:scriptBuildMirrorV028(record,chat),
  sensitiveValues:()=>[...liveKeys.values()/*@if:site*/,...(SlothCloud.syncSensitiveValues?.()||[])/*@endif*/].filter(Boolean),forbiddenOrigins:[location.origin],
  dispatch:async(method,args,ctx)=>{try{return await scriptDispatchV026(record,method,args,ctx);}catch(e){scriptLogV026(c.id,{level:'warn',message:method+'：'+e.message});throw e;}},authorize:(permission,method,args,ctx)=>scriptAuthorizeV026(record,permission,method,args,ctx),
  onState:s=>{if(!scriptFramesV026.has(key))return;if(showScriptInitV0291(status,s,record))return;status.textContent=s.reason?s.reason:({running:t('脚本运行中'),unresponsive:t('脚本无响应，可停止'),blocked:t('未通过安全检查'),paused:t('脚本已暂停')}[s.state]||s.state);status.hidden=s.state==='running';if(['blocked','paused','unresponsive','error'].includes(s.state)){scriptLogV026(c.id,{level:'warn',message:status.textContent});if(!status.querySelector('button'))wsButton(status,t('停止'),()=>{scriptStoppedV026.add(key);scriptDestroyV026(key,'已停止；点击运行可重试');});}},
  onLog:row=>scriptLogV026(c.id,row),onSnapshot:text=>scriptFrameSnapshotV030(record,text),onHeight:px=>scriptFrameHeightV030(record,px)
 });
 const ready=await record.sandbox.ready;
 if(ready?.state==='blocked'&&scriptFramesV026.get(key)===record){scriptStoppedV026.add(key);scriptDestroyV026(key,scriptBlockedV027);
  if(currentChat===chat&&currentCharacter?.id===c.id&&importedGrantAwaitingPanel.delete(chat.id)&&await siteConfirm(scriptTrustNoticeV027(),t('开启这张卡的信任模式'),t('开启信任模式'))&&currentChat===chat&&currentCharacter?.id===c.id){
   await scriptSaveTrustV027(c,true);
   for(const stopped of [...scriptStoppedV026])if(stopped.startsWith(chat.id+':'))scriptStoppedV026.delete(stopped);
   scriptScheduleV026();
  }
 }else if(ready?.state==='running')importedGrantAwaitingPanel.delete(chat.id);
}
async function scriptReconcileV026(){
 if(!currentChat||!currentCharacter||!String(wsPage||'').startsWith('chat/')||currentChat.sourceTranscript||!scriptPermissionsV026().run){if(scriptFramesV026.size)scriptDestroyAllV026();scriptBannerV026();return;}
 if(scriptActiveChatV026&&scriptActiveChatV026!==currentChat.id)scriptDestroyAllV026();scriptActiveChatV026=currentChat.id;scriptBannerV026();
 for(const [key,r] of [...scriptFramesV026])if(r.chatId!==currentChat.id||!r.host.isConnected)scriptDestroyV026(key,'显示已刷新',{retainInjections:r.chatId===currentChat.id});
 const nodes=[...document.querySelectorAll('#chatContent .script-message-v026')];
 let chosen=nodes.slice(-3);if(scriptFocusedMessageV026){const node=nodes.find(x=>(x.dataset.scriptPart||x.dataset.messageId)===scriptFocusedMessageV026);if(node&&!chosen.includes(node))chosen=[...chosen.slice(-2),node];}
 const ids=new Set(chosen.map(n=>currentChat.id+':message:'+(n.dataset.scriptPart||n.dataset.messageId)));
 for(const [key,r] of [...scriptFramesV026])if(r.messageId&&!ids.has(key))scriptDestroyV026(key,'已保存静态快照，点击运行可交互',{retainInjections:true});
 for(const node of chosen){const key=currentChat.id+':message:'+(node.dataset.scriptPart||node.dataset.messageId);if(!scriptStoppedV026.has(key)&&!scriptFramesV026.has(key))void scriptCreateV026(key,node,node.scriptHTMLV026,node.dataset.messageId,[]);}
 const scripts=MizukiPluginFormatV026.scripts(currentCharacter).filter(s=>s.enabled&&!currentCharacter.scriptControlsV026?.disabledScripts?.includes(s.id));
 if(scripts.length&&scriptSharedDetectedV028(currentCharacter)&&!scriptSharedAskedV0283.has(currentCharacter.id)){const askedC=currentCharacter;scriptSharedAskedV0283.add(askedC.id);void scriptSharedAllowedV028(askedC).then(ok=>ok?false:siteConfirm(t("这张卡的界面需要和角色脚本互通才能正常显示。\n\n{scriptSharedWarningV028}",{scriptSharedWarningV028}),t('让界面与角色脚本互通'),t('开启互通'))).then(yes=>yes?scriptSaveSharedV028(askedC,true,{ask:false}):false).catch(()=>{});}
 const key=currentChat.id+':role';if(scripts.length&&!scriptStoppedV026.has(key)&&!scriptFramesV026.has(key)){
  const host=scriptRoleHostV026(key);dockRolePanelV031(host);void scriptCreateV026(key,host,'',null,scripts);
 }
}
function scriptReportV026(card,report){
 report.scriptRisks=scanCardScriptRisks(card);if(!scriptFeatureV026('D'))return report;
 const scripts=MizukiPluginFormatV026.scripts(card),frontend=MizukiPluginFormatV026.textFields(card).some(MizukiPluginFormatV026.frontend);
 report.unsupported=(report.unsupported||[]).filter(s=>!/(tavern_helper|脚本库)/.test(s));
 if(typeof mvuReportV026==='function')report.mapped.push(...mvuReportV026(card));
 if(scripts.length)report.mapped.push('酒馆助手脚本：已保留 '+scripts.length+' 个；需要酒馆助手兼容插件。首次打开时询问脚本运行权限，陪伴角色默认关闭。');
 if(frontend)report.mapped.push('前端卡：检测到消息内 HTML 脚本。授权且安全检查通过后可运行，否则保留静态显示。');
 const domains=resourceDomainsV028(card);if(domains.length)report.mapped.push('外部资源域名（尚未授权）：'+domains.join('、'));
 report.note='MVU 按确定性文本规则处理；脚本需要独立授权与安全检查。EJS 模板和未支持接口保留原文。';return report;
}
function scriptInstallHooksV026(){
 const oldRole=tavernApplyCardV025;tavernApplyCardV025=function(c){oldRole(c);scriptResetImportedV026(c);};
 const oldReport=tavernUpdateImportReportV025;tavernUpdateImportReportV025=function(card,report){return scriptReportV026(card,oldReport(card,report));};globalThis.MizukiTavernImportV025.updateReport=tavernUpdateImportReportV025;
 const roleDefaults=tavernApplyCardV025;
 tavernApplyCardV025=function(c){
  roleDefaults(c);
  const defaults=state.settings.tavernDefaultsV027;
  if(!defaults||!tavernRoleVisibleV027(c))return;
  if(defaults.mvu===false)c.tavern={...c.tavern,mvu:false};
  if(defaults.htmlPanels===false)c.tavern={...c.tavern,htmlPanels:false};
 };
 const oldRender=renderAll;renderAll=function(...args){const result=oldRender(...args);scriptScheduleV026();return result;};
 const oldChat=renderChat;renderChat=function(...args){const result=oldChat(...args);scriptScheduleV026();return result;};
 const oldShell=wsShell;wsShell=function(path,chat=false){if(!chat||scriptActiveChatV026&&scriptActiveChatV026!==currentChat?.id)scriptDestroyAllV026();const result=oldShell(path,chat);scriptScheduleV026();return result;};
 const oldSelect=selectChat;selectChat=async function(...args){if(scriptActiveChatV026&&scriptActiveChatV026!==args[0]){scriptEmitV026('chat_changed',{});scriptDestroyAllV026();}const result=await oldSelect(...args);scriptScheduleV026();return result;};
 const oldGenerate=generate;generate=async function(...args){
  const chat=currentChat;if(!chat||!scriptFramesV026.size)return oldGenerate(...args);
  const requestId=scriptGenerationV026?.requestId||uid(),prior=chat.messages.at(-1)?.id;scriptEmitV026('generation_started',{requestId},chat);let status='error';
  try{const result=await oldGenerate(...args);status=result==='sent'?'completed':result||'stopped';return result;}
  finally{const m=chat.messages.at(-1);if(m?.role==='assistant'&&(m.id!==prior||args[0]==='continue'))scriptMessageEventV026('message_received',chat,m);scriptEmitV026('generation_ended',{requestId,messageId:m?.role==='assistant'?m.id:null,status},chat);}
 };
 const oldPrompt=promptMessages;promptMessages=function(chat,options={}){
  const messages=oldPrompt(chat,options);if(!scriptFeatureV026('E'))return messages;
  const injections=[...scriptInjectionsV026.values()].filter(x=>x.chatId===chat.id).sort((a,b)=>a.position-b.position);if(!options.preview)scriptAssembledInjectionsV026.set(chat,injections.map(p=>p.id));if(!injections.length)return messages;
  const rows=injections.map(p=>({role:'system',content:'[Authorized card script · current turn]\n'+p.text})),result=[...messages,...rows],assembly=tavernAssemblyV025.get(chat)||companionAssemblyResults.get(chat);
  if(assembly){for(const [i,row] of rows.entries())assembly.blocks.push({layer:'D',id:'script-'+injections[i].id,stability:'每轮变化',role:'system',index:messages.length+i,text:row.content});assembly.messages=result;}
  return result;
 };
 const oldBefore=tavernBeforeRequestV025;tavernBeforeRequestV025=async function(chat,options={}){const used=options.preview?[]:[...(scriptAssembledInjectionsV026.get(chat)||[])];await oldBefore(chat,options);if(!options.preview)for(const id of used)scriptInjectionsV026.delete(id);};
 const oldBackup=fullBackup;fullBackup=async function(){const data=await oldBackup();if(scriptFeatureV026('C'))data.mizukiPluginsV026=clone(scriptPluginsV026);return data;};
 const oldDelete=deleteFromMessage;deleteFromMessage=async function(...args){const chat=currentChat,before=new Map(chat?.messages.map((m,index)=>[m.id,{m,index}]));const result=await oldDelete(...args);if(chat===currentChat)for(const [id,{index}] of before)if(!chat.messages.some(x=>x.id===id))scriptEmitV026('message_deleted',{id,index},chat);return result;};
}
globalThis.MizukiScriptsBackupV026={prepare:data=>scriptFeatureV026('C')?MizukiPluginFormatV026.backup(data.mizukiPluginsV026):null,resetRole:scriptResetImportedV026,didImport:async()=>{scriptDestroyAllV026('恢复备份后请重新确认脚本权限');await scriptLoadPluginsV026();}};
scriptInstallHooksV026();


