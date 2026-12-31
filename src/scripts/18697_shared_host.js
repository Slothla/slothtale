/* v0.28 shared opaque execution document and host-owned read mirrors. */
const scriptSharedLedgerKeyV028='mizuki:local-shared-realm:v028';
let scriptSharedLedgerV028={},scriptSharedAnchorV028=null,scriptSharedLayoutQueuedV028=false;
const scriptMirrorRevisionV028=new Map(),scriptWriteTailsV028=new Map();
const scriptSharedWarningV028=t('开启后，这张卡的角色脚本和聊天里的卡片界面在同一个环境里运行，可以互相读取对方的数据和界面（不少带游戏界面的酒馆卡需要这样）。同一时间只运行最新的界面，旧消息里的界面显示为静态快照。发送、生成、修改聊天记录和联网仍然分别授权。');
function scriptSharedDetectedV028(c){return MizukiPluginFormatV026.textFields(c).some(text=>/\b(?:initializeGlobal|waitGlobalInitialized)\s*\(/.test(text))||MizukiPluginFormatV026.scripts(c).some(s=>/\b(?:initializeGlobal|waitGlobalInitialized)\s*\(/.test(s.code));}
async function scriptLoadSharedConsentV028(){scriptSharedLedgerV028=await db.getMeta(scriptSharedLedgerKeyV028)||{};}
const scriptDefaultHashesV028={jquery:'f98eacdf812e8548fc0a6abe145bc605d21f49933e1c600a8288437f1200a9ea',lodash:'d7a5bd22e185d17d548d7a31757de59a702d3c780bdd3b9680e45f60a384f4e2','mizuki-tavern-helper':['99993f686860a367f1e36eb7ae8251d00865edf41245343e4551df16c38878e2','313ae40f0d12300d3f81f4907cb160443fbde33eeeb07c923e48f5b0da153e1d','be9100fc25e531a25a4c93c38df6325f1feb85dc8d5288502ee76ca2f8a21ee7']};
function scriptDefaultPluginV028(p){return tavernPluginIdsV027.includes(p.id)&&(p.defaultSiteV028===true||['本站兼容插件','本站插件'].includes(p.source)||[scriptDefaultHashesV028[p.id]].flat().includes(p.sha256));}
async function scriptSharedHashV028(c){
 const plugins=MizukiPluginFormatV026.resolve(scriptPluginsV026,c).plugins.map(p=>({id:p.id,sha256:scriptDefaultPluginV028(p)?undefined:p.sha256}));
 const material={topology:'single-document-v028',card:MizukiPluginFormatV026.textFields(c),scripts:MizukiPluginFormatV026.scripts(c).map(s=>({id:s.id,enabled:s.enabled,code:s.code})),disabled:c.scriptControlsV026?.disabledScripts||[],plugins};
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(material)));return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('');
}
async function scriptSharedAllowedV028(c=currentCharacter){return !!c&&c.mode!=='companion'&&c.tavern?.sharedRealmV028===true&&scriptSharedLedgerV028[c.id]?.fingerprint===await scriptSharedHashV028(c);}
const scriptSharedAskedV0283=new Set();
async function scriptSaveSharedV028(c,enabled,{ask=true}={}){
 if(enabled&&ask&&!await siteConfirm(scriptSharedWarningV028,t('让界面与角色脚本互通'),t('开启互通')))return false;
 const latest=await roleWriteV027(c.id,stored=>{
  const role=Object.keys(stored).length===1?clone(c):stored;
  role.tavern={...role.tavern,sharedRealmV028:!!enabled};return role;
 },'shared-realm',{create:true});
 const row=enabled?{fingerprint:await scriptSharedHashV028(latest),acceptedAt:iso()}:null;
 await reloadCharacters();
 await queueWrite(async()=>{const ledger={...scriptSharedLedgerV028};if(row)ledger[c.id]=row;else delete ledger[c.id];await db.setMeta(scriptSharedLedgerKeyV028,ledger);scriptSharedLedgerV028=ledger;});
 scriptDestroyAllV026('共享运行域设置已更改');scriptScheduleV026();return true;
}
function scriptBuildMirrorV028(record,chat=currentChat){
 const n=chat?.messages?.length||0,active=record.messageId?chat.messages.findIndex(m=>m.id===record.messageId):(record.shared?n-1:null);
 const value={epoch:record.epoch||(record.epoch=uid()),chatId:chat.id,revision:scriptMirrorRevisionV028.get(chat.id)||0,total:n,lastFloor:n-1,activeFloor:active,activeMessageId:Number.isInteger(active)&&active>=0?chat.messages[active].id:null,viewEpoch:record.viewEpoch||0,rows:[],snapshots:{},scopes:{}};
 const cost=(v,depth=0)=>{let nodes=1,size=0,deepest=depth;if(v===null||typeof v==='boolean')size=8;else if(typeof v==='number')size=24;else if(typeof v==='string')size=v.length*2;else for(const key of Object.keys(v)){if(!Array.isArray(v))size+=key.length*2;const part=cost(v[key],depth+1);nodes+=part.nodes;size+=part.size;deepest=Math.max(deepest,part.depth);}return {nodes,size,depth:deepest};};
 const preferred=Number.isInteger(active)&&active>=0?active:n-1;
 if(preferred>=0)value.scopes.chatRef=chat.messages[preferred].id;else value.scopes.chat={};
 const budget=cost(value),admit=(container,key,entry,depth)=>{const part=cost(entry),keyBytes=Array.isArray(container)?0:String(key).length*2;if(budget.nodes+part.nodes>12000||budget.size+part.size+keyBytes>3145728||depth+part.depth>20)return false;container[key]=entry;budget.nodes+=part.nodes;budget.size+=part.size+keyBytes;return true;};
 // A chat read is the same public snapshot as the active message (legacy contract).
 // Keep only one table in the transport so a large but valid table is not duplicated.
 const priority=[...new Set([preferred,n-1,...Array.from({length:Math.min(10,n)},(_,i)=>n-1-i)].filter(i=>i>=0))];
 for(const i of priority){const id=chat.messages[i].id;try{const vars=MizukiSandboxV026.responseValue('getVariables',scriptSnapshotV026(record,{type:'message',messageId:id},chat));admit(value.snapshots,id,vars,2);}catch(_){/* Explicit MIRROR_MISS in child; never a fake empty variable table. */}}
 try{admit(value.scopes,'global',MizukiSandboxV026.responseValue('getVariables',scriptSnapshotV026(record,'global',chat)),2);}catch(_){/* Explicit miss for omitted global table. */}
 const indexes=[...new Set([preferred,n-1,...Array.from({length:Math.min(200,n)},(_,i)=>n-1-i)].filter(i=>i>=0))];
 for(const i of indexes){const row=scriptPublicMessageV026(chat.messages[i],i);admit(value.rows,value.rows.length,row,2);}
 value.rows.sort((a,b)=>a.index-b.index);MizukiSandboxV026.responseValue('getVariables',value);record.mirror=value;return value;
}
function scriptsMirrorPublishV028(chat=currentChat){
 if(!chat||chat.id!==currentChat?.id)return Promise.resolve();
 return Promise.allSettled([...scriptFramesV026.values()].filter(r=>r.chatId===chat.id&&r.sandbox&&['running','initializing'].includes(r.sandbox.getState().state)).map(r=>queueMirrorV0291(r,chat)));
}
async function scriptsMvuHookV028(chat,name,args,context={}){
 if(!chat||chat.id!==currentChat?.id||!scriptPermissionsV026().run)return null;
 const records=[...scriptFramesV026.values()].filter(r=>r.chatId===chat.id&&r.sandbox?.getState().state==='running');
 const record=records.find(r=>r.shared)||records.find(r=>!r.messageId);if(!record)return null;
 const captured={epoch:record.epoch,chatId:record.chatId,viewEpoch:record.viewEpoch||0};
 const result=await record.sandbox.mutableEvent(name,args,{variables:context.variables,timeout:context.remainingMs||1000});
 scriptCheckContextV026(record);if(record.epoch!==captured.epoch||record.viewEpoch!==captured.viewEpoch)throw Object.assign(Error('变量事务期间视图已切换'),{code:'STALE_VIEW'});
 if(result.handled===false)return null;
 return {args:result.args,variables:result.variables,schemaIssues:result.schemaIssues,editHistory:scriptPermissionsV026().editHistory===true};
}
function scriptCheckBindingV028(record,ctx){
 const b=ctx.binding,m=record.mirror;
 if(!b||!m||b.epoch!==m.epoch||b.revision!==m.revision||b.viewEpoch!==m.viewEpoch||b.messageId!==m.activeMessageId)throw Object.assign(Error('对话或视图已变化，请重新读取后再操作'),{code:'REVISION_CONFLICT'});
}
async function scriptCreateMessagesV028(record,rows,opts,ctx){
 scriptCheckContextV026(record,ctx);scriptCheckBindingV028(record,ctx);
 if(loading||summarizing||(operationBusy&&!ctx.scriptWriteBusyV028))throw Error('当前仍有生成或保存任务，请稍后追加消息');
 scriptCheckContextV026(record,ctx);scriptCheckBindingV028(record,ctx);
 const old=currentChat,working=clone(old),added=[],priorGlobals=clone(state.settings.tavernGlobalVariables||{});
 if(!isDraft(old))await db.snapshotChat(old,SnapshotReason.scriptAppend);scriptCheckContextV026(record,ctx);scriptCheckBindingV028(record,ctx);
 try{
  for(const row of rows){const m={id:uid(),role:row.role,content:row.message,createdAt:iso()};await tavernArchiveMessageV025(working,m,{isEdit:true});working.messages.push(m);added.push(m);}
  scriptCheckContextV026(record,ctx);scriptCheckBindingV028(record,ctx);delete working.draft;working.updatedAt=iso();await persistChat(working);scriptCheckContextV026(record,ctx);
  Object.assign(old,working);delete old.draft;currentChat=old;state.activeId=old.id;await db.setMeta('activeId',old.id);
  void scriptsMirrorPublishV028(old);
  for(const m of added)scriptMessageEventV026(m.role==='user'?'message_sent':'message_received',old,m);
  renderAll();return added.map(m=>old.messages.findIndex(x=>x.id===m.id));
 }catch(error){state.settings.tavernGlobalVariables=priorGlobals;throw error;}
}
function scriptSharedLayoutV028(){
 if(scriptSharedLayoutQueuedV028)return;scriptSharedLayoutQueuedV028=true;
 requestAnimationFrame(()=>{
  scriptSharedLayoutQueuedV028=false;
  const dock=$('scriptSharedDockV028'),anchor=scriptSharedAnchorV028;
  if(!dock||!anchor?.isConnected){if(dock)dock.hidden=true;return;}
  const rect=anchor.getBoundingClientRect(),scroll=$('chatScroll')?.getBoundingClientRect();
  const top=Math.max(rect.top,scroll?.top||0,0),bottom=Math.min(rect.bottom,scroll?.bottom||innerHeight,innerHeight),left=Math.max(0,rect.left),right=Math.min(innerWidth,rect.right);
  const visible=right>left&&bottom>top&&!anchor.closest('details:not([open])');dock.hidden=!visible;if(!visible)return;
  dock.style.left=rect.left+'px';dock.style.top=rect.top+'px';dock.style.width=Math.max(1,rect.width)+'px';dock.style.height=rect.height+'px';
  dock.style.clipPath=`inset(${Math.max(0,top-rect.top)}px 0 ${Math.max(0,rect.bottom-bottom)}px)`;
 });
}
function scriptSharedDockV028(){
 let dock=$('scriptSharedDockV028');if(dock)return dock;
 dock=document.createElement('section');dock.id='scriptSharedDockV028';dock.className='script-shared-dock-v028';dock.style.cssText='position:fixed;z-index:25;overflow:hidden;pointer-events:auto;background:transparent;';dock.hidden=true;document.body.appendChild(dock);
 const controls=wsEl(dock,'div',null,'actions');controls.id='scriptSharedControlsV028';wsEl(controls,'small',t('卡片交互'),'help');
 wsButton(controls,t('停止'),()=>{const record=[...scriptFramesV026.values()].find(r=>r.shared);if(record){scriptStoppedV026.add(record.key);scriptDestroyV026(record.key,'共享脚本已停止');}dock.remove();scriptSharedAnchorV028=null;});
 const host=wsEl(dock,'div',null,'script-shared-host-v028');host.id='scriptSharedHostV028';
 return dock;
}
async function scriptReconcileSharedNowV028(){
 const chat=currentChat,c=currentCharacter;if(!chat||c?.tavern?.sharedRealmV028!==true||!String(wsPage||'').startsWith('chat/'))return;
 const allowed=await scriptSharedAllowedV028(c);if(chat!==currentChat||c!==currentCharacter)return;
 if(!allowed){
  for(const [key,r] of [...scriptFramesV026])if(r.chatId===chat.id)scriptDestroyV026(key,'共享授权需重新确认');
  if(!$('scriptSharedConfirmV028')){const note=wsEl($('chatContent'),'div',null,'script-banner-v026');note.id='scriptSharedConfirmV028';wsEl(note,'p',t('这张卡的共享运行域尚未确认，或卡片内容已改变。'));wsButton(note,t('确认共享运行域'),()=>scriptSaveSharedV028(c,true));}
  return;
 }
 $('scriptSharedConfirmV028')?.remove();
 const key=chat.id+':shared';if(scriptStoppedV026.has(key))return;
 const nodes=[...document.querySelectorAll('#chatContent .script-message-v026, [data-status-anchor-v028].script-message-v026')].filter(n=>!n.closest('.status-shell-v028[hidden]'));
 const node=(scriptFocusedMessageV026&&nodes.find(n=>(n.dataset.scriptPart||n.dataset.messageId)===scriptFocusedMessageV026))||nodes.at(-1);
 let record=scriptFramesV026.get(key);
 for(const [other] of [...scriptFramesV026])if(other!==key)scriptDestroyV026(other,'切换同卡共享运行域');
 if(!node&&!MizukiPluginFormatV026.scripts(c).some(s=>s.enabled))return;
 scriptSharedDockV028();const host=$('scriptSharedHostV028');
 const part=node?(node.dataset.scriptPart||node.dataset.messageId):'',html=node?.scriptHTMLV026||'';
 if(scriptSharedAnchorV028&&scriptSharedAnchorV028!==node&&scriptSharedAnchorV028.isConnected){const old=scriptSharedAnchorV028;scriptStaticV026(old,old.scriptHTMLV026,old.dataset.messageId,t('历史界面已保存快照，点运行可切换'));}
 scriptSharedAnchorV028=node||null;
 if(node){node.replaceChildren();node.classList.add('script-shared-anchor-v028');node.style.minHeight=(record?.height?record.height+40:120)+'px';node.setAttribute('aria-label',t('共享卡片交互区域'));}
 if(!record){
  const scripts=MizukiPluginFormatV026.scripts(c).filter(s=>s.enabled&&!c.scriptControlsV026?.disabledScripts?.includes(s.id));
  await scriptCreateV026(key,host,html,node?.dataset.messageId||null,scripts,{shared:true,part});record=scriptFramesV026.get(key);if(!record)return;
 }else if(record.sandbox?.getState().state==='paused'){scriptSharedLayoutV028();return;}
 else if(record.part!==part||record.html!==html){
  record.part=part;record.html=html;record.messageId=node?.dataset.messageId||null;record.viewEpoch=(record.viewEpoch||0)+1;
  try{await record.sandbox.setView(scriptThemedHtmlV031(html),scriptBuildMirrorV028(record,chat));}catch(error){scriptLogV026(c.id,{level:'warn',message:'视图无法热切换，已重建共享运行域：'+String(error.code||'VIEW_ERROR')});scriptDestroyV026(key,'视图重建');scriptStoppedV026.delete(key);scriptScheduleV026();return;}
 }else void queueMirrorV0291(record,chat);
 scriptSharedLayoutV028();
}
let scriptSharedReconcileTailV028=Promise.resolve();
function scriptReconcileSharedV028(){scriptSharedReconcileTailV028=scriptSharedReconcileTailV028.catch(()=>{}).then(scriptReconcileSharedNowV028);return scriptSharedReconcileTailV028;}
function scriptSharedRoleUIV028(parent,c){
 if(c.mode==='companion'||!tavernRoleVisibleV027(c))return;
 const group=wsEl(parent,'section',null,'section');wsEl(group,'h3',t('共享交互界面'));
 const toggle=tavernCheckV025(group,t('界面与角色脚本互通（有些带游戏界面的卡需要）'),c.tavern?.sharedRealmV028===true);
 wsEl(group,'p',scriptSharedWarningV028,'help');if(scriptSharedDetectedV028(c))wsEl(group,'p',t('这张卡的界面需要和角色脚本互通，推荐开启。'),'help');
 toggle.onchange=()=>runUI(async()=>{const desired=toggle.checked;toggle.disabled=true;try{if(!await scriptSaveSharedV028(c,desired))toggle.checked=!desired;}finally{toggle.disabled=false;}});
}
let scriptDefaultCheckV028=0,scriptDefaultUpgradeV028=null;
async function scriptUpgradeDefaultsV028({installMissing=false,quiet=false,force=false}={}){
 if(!scriptFeatureV026('C')||!SlothCloud.siteAssetsEnabled())return tavernPluginIdsV027.every(id=>scriptPluginsV026.some(p=>p.id===id&&p.enabled));
 if(scriptDefaultUpgradeV028)return scriptDefaultUpgradeV028;
 if(!force&&Date.now()-scriptDefaultCheckV028<3600000)return false;scriptDefaultCheckV028=Date.now();
 scriptDefaultUpgradeV028=(async()=>{
  const base=new URL('plugins/',location.href),response=await fetch(new URL('plugins.json',base),{credentials:'same-origin',cache:'no-store',redirect:'error'});if(!response.ok)throw Error('插件清单暂不可用');
  const raw=await response.text();if(raw.length>100000)throw Error('插件清单过大');const rows=JSON.parse(raw).plugins;if(!Array.isArray(rows))throw Error('插件清单无效');
  const next=scriptPluginsV026.map(p=>({...p})),changes=[];
  for(const id of tavernPluginIdsV027){
   const index=next.findIndex(p=>p.id===id),old=next[index],item=rows.find(p=>p.id===id);
   if(old?.enabled===false||(!old&&!installMissing))continue;
   if(!item||!/^[a-zA-Z0-9._-]+\.js$/.test(item.file)||!/^[a-f0-9]{64}$/.test(item.sha256))throw Error('插件清单校验失败');
   if(old?.sha256===item.sha256){if(scriptDefaultPluginV028(old))old.defaultSiteV028=true;continue;}
   // Only the known site defaults may update automatically. Manually imported overrides keep their SHA in the consent fingerprint.
   if(old&&!installMissing&&!scriptDefaultPluginV028(old))continue;
   const remote=await fetch(new URL(item.file,base),{credentials:'same-origin',cache:'no-store',redirect:'error'});if(!remote.ok)throw Error('插件下载暂不可用');
   const code=await remote.text(),parsed=MizukiPluginFormatV026.parse(code,'本站兼容插件'),digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code)),sha=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
   if(parsed.id!==id||sha!==item.sha256)throw Error('插件内容与清单不一致');const value={...parsed,sha256:sha,enabled:old?.enabled!==false,defaultSiteV028:true};
   if(index>=0)next[index]=value;else next.push(value);changes.push(id);
  }
  if(changes.length){await scriptStorePluginsV026(next);scriptLogV026(currentCharacter?.id||'system',{level:'info',message:'已后台升级默认插件：'+changes.join('、')});}
  else if(JSON.stringify(next)!==JSON.stringify(scriptPluginsV026)){await db.setMeta(SCRIPT_PLUGIN_META_V026,next);scriptPluginsV026=next;}
  if(!quiet)scriptPluginListV026();return tavernPluginIdsV027.every(id=>scriptPluginsV026.some(p=>p.id===id&&p.enabled));
 })();
 try{return await scriptDefaultUpgradeV028;}catch(error){if(!quiet)throw error;return false;}finally{scriptDefaultUpgradeV028=null;}
}
(function installSharedHostV028(){
 const previousDispatch=scriptDispatchV026;
 const dispatchShared=async function(record,method,args,ctx={}){
  const writes=['setVariables','deleteVariable','editMessage','deleteMessage','sendMessage','generate','continue','reroll','injectPrompt','removeInjection','createChatMessages'];
  if(writes.includes(method))scriptCheckBindingV028(record,ctx);
  if(method==='setVariables'&&args[2]?.expectedRevision!==undefined&&args[2].expectedRevision!==record.mirror.revision)throw Object.assign(Error('变量已变化，请重新读取后再更新'),{code:'REVISION_CONFLICT'});
  if(method==='createChatMessages')return scriptCreateMessagesV028(record,args[0],args[1],ctx);
  if(method==='editMessage'&&args[0]===0)return scriptSwitchGreeting(record,args[1],ctx);
  if(method==='refreshOneMessage'){scriptCheckContextV026(record,ctx);if(!currentChat.messages.some(m=>m.id===args[0]))throw Error('消息不在当前对话中');renderChat();return {ok:true};}
  if(method==='runCommand'){
   const command=String(args[0]||'').trim();
   if(/^\/pass(?:\s|$)/.test(command))return previousDispatch(record,'substituteMacros',[command.replace(/^\/pass\s?/,'')],ctx);
   if(command==='/trigger'){scriptCheckBindingV028(record,ctx);if(currentChat.messages.at(-1)?.role!=='user')throw Error('/trigger 需要最后一条是玩家消息');await record.sandbox.guard('generate','runCommand',args,ctx);scriptCheckBindingV028(record,ctx);return scriptQueueGenerationV026(record,'generate',null,ctx);}
  }
  const result=await previousDispatch(record,method,args,ctx);
  return result;
 };
 scriptDispatchV026=async function(record,method,args,ctx={}){
  const command=method==='runCommand'?String(args[0]||'').trim():'';
  const mutable=['setVariables','deleteVariable','editMessage','deleteMessage','sendMessage','generate','continue','reroll','injectPrompt','removeInjection','createChatMessages'].includes(method)||(method==='runCommand'&&!/^\/pass(?:\s|$)/.test(command));
  if(!mutable)return dispatchShared(record,method,args,ctx);
  if(method==='createChatMessages'&&args[0].some(row=>row.role==='user')){
   scriptCheckContextV026(record,ctx);scriptCheckBindingV028(record,ctx);
   await record.sandbox.guard('generate',method,args,ctx);
  }
  const prior=scriptWriteTailsV028.get(record.chatId)||Promise.resolve();
  const task=prior.catch(()=>{}).then(async()=>{
   scriptCheckContextV026(record,ctx);scriptCheckBindingV028(record,ctx);
   const holdsBusy=['setVariables','deleteVariable','editMessage','deleteMessage','createChatMessages'].includes(method)||(method==='runCommand'&&!/^\/(?:trigger|send|continue|reroll|regen)(?:\s|$)/.test(command));
   if(holdsBusy&&(loading||summarizing||operationBusy))throw Object.assign(Error('请等待当前生成或保存完成再修改数据'),{code:'WRITE_BUSY'});
   const beforeBusy=operationBusy;if(holdsBusy){operationBusy=true;updateButtons();}
   let result;
   try{result=await dispatchShared(record,method,args,{...ctx,scriptWriteBusyV028:holdsBusy});}
   finally{if(holdsBusy){operationBusy=beforeBusy;updateButtons();}}
   if(scriptFramesV026.get(record.key)===record)await scriptsMirrorPublishV028(currentChat);
   return result;
  });
  scriptWriteTailsV028.set(record.chatId,task);
  void task.finally(()=>{if(scriptWriteTailsV028.get(record.chatId)===task)scriptWriteTailsV028.delete(record.chatId);}).catch(()=>{});
  return task;
 };
 const previousPersist=persistChat;persistChat=async function(chat=currentChat,...args){const result=await previousPersist(chat,...args);if(chat&&chat.id===currentChat?.id&&!isDraft(chat)){scriptMirrorRevisionV028.set(chat.id,(scriptMirrorRevisionV028.get(chat.id)||0)+1);void scriptsMirrorPublishV028(chat);}return result;};
 const previousLoad=scriptLoadPluginsV026;scriptLoadPluginsV026=async function(){await previousLoad();await scriptLoadSharedConsentV028();void scriptUpgradeDefaultsV028({quiet:true,force:true});};
 tavernInstallDefaultsV027=()=>scriptUpgradeDefaultsV028({installMissing:true,force:true});
 const previousEmit=scriptEmitV026;scriptEmitV026=function(name,payload={},chat=currentChat){void scriptsMirrorPublishV028(chat).then(()=>previousEmit(name,payload,chat));};
 const previousReconcile=scriptReconcileV026;scriptReconcileV026=async function(){
  if(currentChat&&currentCharacter?.tavern?.sharedRealmV028===true&&currentCharacter.mode!=='companion'&&String(wsPage||'').startsWith('chat/')&&!currentChat.sourceTranscript&&scriptPermissionsV026().run){
   if(scriptActiveChatV026&&scriptActiveChatV026!==currentChat.id)scriptDestroyAllV026();scriptActiveChatV026=currentChat.id;scriptBannerV026();return scriptReconcileSharedV028();
  }
  $('scriptSharedDockV028')?.remove();scriptSharedAnchorV028=null;return previousReconcile();
 };
 const previousDestroy=scriptDestroyV026;scriptDestroyV026=function(key,...args){const shared=scriptFramesV026.get(key)?.shared;const result=previousDestroy(key,...args);if(shared){$('scriptSharedDockV028')?.remove();scriptSharedAnchorV028=null;}return result;};
 const previousRole=tavernRenderRoleTabV027;tavernRenderRoleTabV027=function(parent,c){const result=previousRole(parent,c);scriptSharedRoleUIV028(parent,c);return result;};
 const previousPrepare=tavernPrepareRoleV027;tavernPrepareRoleV027=async function(c,...args){const result=await previousPrepare(c,...args);const latest=await db.getCharacter(c.id);if(latest&&latest.mode!=='companion'&&scriptSharedDetectedV028(latest)&&!await scriptSharedAllowedV028(latest))await scriptSaveSharedV028(latest,true);return result;};
 const previousReport=scriptReportV026;scriptReportV026=function(c,report){const result=previousReport(c,report);const big=MizukiPluginFormatV026.scripts(c).filter(s=>s.bytes>1048576);if(big.length)result.mapped.push('较大脚本：'+big.map(s=>s.name+' '+(s.bytes/1048576).toFixed(2)+' MiB').join('、')+'，首次加载可能较慢；单个上限 4 MiB，总计 12 MiB。');if(scriptSharedDetectedV028(c))result.mapped.push('这张卡的界面需要和角色脚本互通，建议开启“界面与角色脚本互通”。');return result;};
 globalThis.addEventListener?.('scroll',scriptSharedLayoutV028,true);globalThis.addEventListener?.('resize',scriptSharedLayoutV028);globalThis.addEventListener?.('mizuki-shared-layout-v028',scriptSharedLayoutV028);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&Date.now()-scriptDefaultCheckV028>3600000)void scriptUpgradeDefaultsV028({quiet:true});});
})();

function ensureFrameSize(record){
 if(!record.frameSize||record.frameSize.epoch!==record.viewEpoch){
  record.frameSize={epoch:record.viewEpoch,snapshot:null,rises:[],frozen:false};
  record.height=undefined;
 }
 return record.frameSize;
}
function scriptFrameSnapshotV030(record,text){
 const size=ensureFrameSize(record),id=record.shared?record.part:(record.host.dataset.scriptPart||record.messageId);
 text=String(text).slice(0,1024*1024);
 if(id)scriptSnapshotsV026.set(record.chatId+':'+id,text);
 if(size.snapshot!==text){
  size.snapshot=text;size.rises.length=0;size.frozen=false;
 }
 statusSandboxMetricsV029(record,{html:text});
}
function scriptFrameHeightV030(record,px){
 const frame=record.sandbox?.iframe;if(!frame)return;
 const size=ensureFrameSize(record),report=Math.max(80,Math.min(8000,px));
 const delta=report-record.height;
 if(!size.frozen&&delta===0){frame.style.height=record.height+'px';return;}
 if(size.frozen&&(report<size.frozenAt||report>Math.max(size.frozenAt,size.rejected)+64)){
  size.frozen=false;size.rises.length=0;
 }else if(!size.frozen&&size.snapshot!==null&&delta>0){
  const steps=size.rises;steps.push(delta);if(steps.length>3)steps.shift();
  if(steps.length===3&&(Math.max(...steps)<=64||Math.max(...steps)-Math.min(...steps)<=4)){
   size.frozen=true;size.frozenAt=record.height;size.rejected=report;
   scriptLogV026(record.characterId,{level:'warn',message:'卡片内容未变，高度连续增长，已固定显示高度。'});
  }
 }else if(!size.frozen&&delta<0)size.rises.length=0;
 // The controller already applied the raw report, including rejected duplicates.
 const initial=record.height===undefined&&/(?:^|[\s;"'{])(?:min-)?height\s*:\s*100(?:d|s|l)?vh\b/i.test(
  String(record.html).replace(/<!--[\s\S]*?(?:-->|$)|\/\*[\s\S]*?(?:\*\/|$)|<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi,' '));
 const height=initial?Math.max(report,Math.min(8000,innerHeight)):size.frozen?size.frozenAt:report;
 frame.style.height=height+'px';
 if(record.height===height)return;
 record.height=height;statusSandboxMetricsV029(record,{height});
 if(record.shared&&scriptSharedAnchorV028){
  scriptSharedAnchorV028.style.minHeight=(height+40)+'px';
  scriptSharedLayoutV028();dispatchEvent(new Event('mizuki-shared-layout-v028'));
 }
}
