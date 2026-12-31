/* v0.29 D — owned cloud cards, lazy local copies, and device-local hiding.
 * Stubs and hidden IDs live only in account-scoped meta records. A stub is never
 * a partial character. The existing card API already scopes /cards by owner.
 */
const cloudStubCacheV029=new Map(),cloudStubJobsV029=new Map();
const cloudStubKeyV029=account=>'cloudCardStubsV029:'+account;
const cloudHiddenKeyV029=account=>'cloudCardHiddenV029:'+account;
function cloudAccountV029(){return typeof mzMe!=='undefined'&&mzMe?.email||'';}
function cloudAssertAccountV029(account){if(!account||cloudAccountV029()!==account)throw appError(t('登录身份已变化，请刷新后重试。'));}
function cloudIdV029(value){return typeof value==='string'&&value.length>0&&value.length<=300&&!/[\x00-\x1f]/.test(value);}
function cloudThumbV029(value){return typeof value==='string'&&value.length<=65536&&/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value)?value:'';}
function cloudStubRowV029(row,previous={}){
 if(!row||typeof row!=='object'||Array.isArray(row))return null;
 const remoteId=row.remoteId||row.id;
 if(!cloudIdV029(remoteId)||remoteId.startsWith('mz_appearance_v027_')||remoteId.startsWith('mz_personas_v1_'))return null;
 return {remoteId,localId:cloudIdV029(previous.localId)?previous.localId:cloudIdV029(row.localId)?row.localId:'',
  name:String(row.title??row.name??previous.name??'云端角色').slice(0,500),
  thumb:cloudThumbV029(row.thumb)||cloudThumbV029(previous.thumb),
  updatedAt:String(row.updatedAt??previous.updatedAt??'').slice(0,60),rev:Number.isSafeInteger(Number(row.rev))?Math.max(0,Number(row.rev)):0,
  visibility:'private',deleted:!!row.deleted};
}
function cloudStubRowsV029(value){
 const rows=Array.isArray(value?.cards)?value.cards:[];const found=new Map();
 for(const raw of rows){const row=cloudStubRowV029(raw);if(row)found.set(row.remoteId,row);}
 return [...found.values()];
}
function cloudHiddenRowsV029(value){return [...new Set((Array.isArray(value)?value:[]).filter(cloudIdV029))];}
function cloudCachedV029(){return cloudStubCacheV029.get(cloudAccountV029())||{cards:[],hidden:[],loaded:false};}
async function cloudLoadStubsV029(account=cloudAccountV029(),force=false){
 if(!account)return {cards:[],hidden:[],loaded:false};
 if(!force&&cloudStubCacheV029.get(account)?.loaded)return cloudStubCacheV029.get(account);
 const [raw,hidden]=await Promise.all([db.getMeta(cloudStubKeyV029(account)),db.getMeta(cloudHiddenKeyV029(account))]);
 cloudAssertAccountV029(account);
 const value={cards:cloudStubRowsV029(raw),hidden:cloudHiddenRowsV029(hidden),loaded:true};cloudStubCacheV029.set(account,value);return value;
}
async function cloudChangeStubsV029(account,change,{removeLocalId='',remoteId=''}={}){
 cloudAssertAccountV029(account);
 const result=await new Promise((resolve,reject)=>{
  const tx=db.db.transaction(remoteId?['meta','characters']:['meta'],'readwrite'),meta=tx.objectStore('meta');
  const reads=[meta.get(cloudStubKeyV029(account)),meta.get(cloudHiddenKeyV029(account))];
  if(removeLocalId)reads.push(meta.get('site-card:'+account+':'+removeLocalId));
  let count=0,value,error;
  const ready=()=>{if(++count!==reads.length)return;try{
   cloudAssertAccountV029(account);
   const cards=cloudStubRowsV029(reads[0].result?.value),hidden=new Set(cloudHiddenRowsV029(reads[1].result?.value));
   if(removeLocalId&&reads[2].result?.value?.remoteId&&reads[2].result.value.remoteId!==remoteId)throw appError(t('这张卡的云端关联已变化，请重新打开后再移除。'));
   const known=cards.find(row=>row.remoteId===remoteId)?.localId;
   if(remoteId&&known&&removeLocalId&&known!==removeLocalId)throw appError(t('占位对应的角色已改变。'));
   const local=removeLocalId||known;
   if(remoteId&&local){
    const read=tx.objectStore('characters').get(local);
    read.onsuccess=()=>{if(read.result){error=appError(t('角色正文已就绪，请重新确认移入回收站。'));tx.abort();}};
   }
   change(cards,hidden);
   value={cards,hidden:[...hidden],loaded:true};
   meta.put({key:cloudStubKeyV029(account),value:{version:1,cards}});
   meta.put({key:cloudHiddenKeyV029(account),value:value.hidden});
  }catch(e){error=e;tx.abort();}};
  for(const request of reads)request.onsuccess=ready;
  tx.oncomplete=()=>resolve(value);tx.onerror=tx.onabort=()=>reject(error||tx.error||Error(t('云端角色记录保存失败。')));
 });
 if(cloudAccountV029()===account)cloudStubCacheV029.set(account,result);
 return result;
}
async function cloudRefreshStubsV029(){
 const account=cloudAccountV029();if(!account||!navigator.onLine)return cloudLoadStubsV029(account);
 const key='list:'+account;if(cloudStubJobsV029.has(key))return cloudStubJobsV029.get(key);
 const work=(async()=>{
  const rows=(await syncAdapterV030().list('cards')).rows;cloudAssertAccountV029(account);
  if(!Array.isArray(rows))throw appError(t('云端角色列表格式无效，请稍后同步重试。'));
  return cloudChangeStubsV029(account,(cards)=>{
   for(const raw of rows){
    if(raw?.owner&&raw.owner!==account)continue;
    const index=cards.findIndex(card=>card.remoteId===raw?.id),previous=index<0?{}:cards[index];
    const row=cloudStubRowV029(raw||{},previous);if(!row||row.rev<(previous.rev||0))continue;
    if(index<0)cards.push(row);else cards[index]=row;
   }
  });
 })();cloudStubJobsV029.set(key,work);
 try{return await work;}finally{if(cloudStubJobsV029.get(key)===work)cloudStubJobsV029.delete(key);}
}
async function cloudReserveRoleV029(remoteId,preferred=''){
 const account=cloudAccountV029();cloudAssertAccountV029(account);
 if(!cloudIdV029(remoteId))throw appError(t('这段对话缺少有效的云端角色引用。'));
 for(const [id,link] of mzCards)if(link.remoteId===remoteId&&await db.getCharacter(id))return id;
 if(preferred&&await db.getCharacter(preferred))preferred='';
 const value=await cloudChangeStubsV029(account,cards=>{
  let row=cards.find(item=>item.remoteId===remoteId);
  if(!row){row=cloudStubRowV029({id:remoteId,title:'云端角色'});if(!row)throw appError(t('这段对话引用的不是角色卡。'));cards.push(row);}
  row.localId||=cloudIdV029(preferred)?preferred:uid();
 });
 return value.cards.find(item=>item.remoteId===remoteId).localId;
}
async function cloudChatRoleIdV029(remoteId,previous){
 // Preserve a previously assigned ID, including after this device deliberately
 // removed its full copy. No role body is fetched while receiving chat updates.
 const chat=previous?.localId?await db.getChat(previous.localId):null;
 return cloudReserveRoleV029(remoteId,chat?.characterId||'');
}
function cloudRemoteForRoleV029(localId){
 const link=mzCards.get(localId);if(link?.remoteId)return link.remoteId;
 return cloudCachedV029().cards.find(row=>row.localId===localId)?.remoteId||'';
}
function cloudRemoteForChatV029(chat){return mzChatEntry(chat.id)?.characterRef||cloudRemoteForRoleV029(chat.characterId);}
function cloudRecoveryNameV029(localId){return cloudCachedV029().cards.find(row=>row.localId===localId)?.name||'云端角色';}
async function cloudHydrateRoleV029(remoteId,{localId='',unhide=true,explicit=unhide}={}){
 const account=cloudAccountV029();cloudAssertAccountV029(account);
 const key='hydrate:'+account+':'+remoteId;
 if(cloudStubJobsV029.has(key))return cloudStubJobsV029.get(key);
 const work=(async()=>{
  const id=await cloudReserveRoleV029(remoteId,localId);cloudAssertAccountV029(account);
  if(await cardChannelBlockedV035(id,remoteId))throw appError(t('本机角色已归档或等待核对。'));
  const existing=await db.getCharacter(id);
  if(existing&&mzCards.get(id)?.remoteId!==remoteId)throw appError(t('本机角色编号已被另一张卡使用，请从云端卡列表另存副本。'));
  if(!existing){
   let row;try{row=await syncAdapterV030().get('cards',remoteId);}catch(error){
    if(error.status===404)throw appError(t('云端已没有这张卡。对话仍保留，可从备份恢复角色卡。'));throw error;
   }
   cloudAssertAccountV029(account);
   if(!row||row.deleted)throw appError(t('这张云端卡已删除。对话仍保留，可从备份恢复角色卡。'));
   if(row.owner&&row.owner!==account)throw appError(t('这张卡不属于当前登录账号，请切回原账号恢复。'));
   // Reuse a locally stored tracker round only when its definition proves it belongs
   // to this card. Opening an unchanged chat must preserve its published digest.
   let trackerRevision;
   if(row.body?.tracker?.definition){
    const definition=RoleFieldsC1.stable(row.body.tracker.definition);
    for(const item of await db.listChats({characterId:id})){
     const chat=await db.getChat(item.id);
     const round=chat?.messages?.findLast(m=>m.trackerRound?.revision===chat.tracker?.revision)?.trackerRound;
     if(round?.revision&&RoleFieldsC1.stable(round.definition)===definition){trackerRevision=round.revision;break;}
    }
   }
   try{await mzStoreDownloadedCard({...row,id:remoteId},id,true,null,{explicit,trackerRevision});}
   catch(error){
    const raced=await db.getCharacter(id),link=await db.getMeta(mzCardKey(id));
    if(!raced||link?.remoteId!==remoteId||link.rev!==row.rev)throw error;
   }
  }
  if(await cardChannelBlockedV035(id,remoteId))throw appError(t('本机角色已归档或等待核对。'));
  if(unhide)await cloudChangeStubsV029(account,(_,hidden)=>hidden.delete(remoteId));
  return id;
 })();cloudStubJobsV029.set(key,work);
 try{return await work;}finally{if(cloudStubJobsV029.get(key)===work)cloudStubJobsV029.delete(key);}
}
async function cloudRestoreChatV029(chat,{ask=true}={}){
 const account=cloudAccountV029();if(!account)return false;
 await cloudLoadStubsV029(account,true);
 const remoteId=cloudRemoteForChatV029(chat);if(!remoteId)return false;
 if(ask&&!await siteConfirm(t('这段对话的角色卡尚未保存在这台设备上。下载你自己的云端副本后，就可以继续聊天。'),t('从云端恢复这张卡'),t('恢复角色卡')))return false;
 const localId=await cloudHydrateRoleV029(remoteId,{localId:chat.characterId});
 // All new placeholders share a stable local ID. Old inconsistent records can
 // still be repaired without changing their server-facing character reference.
 if(localId!==chat.characterId){
  await mzExclusive(async()=>{
   cloudAssertAccountV029(account);const latest=await db.getChat(chat.id);if(!latest)return;
   if(latest.characterId!==chat.characterId)throw appError(t('这段对话已更换角色，请重新打开。'));
   latest.characterId=localId;await db.putChat(latest);
  });
 }
 await reloadCharacters();return true;
}
async function cloudRemoveLocalV029({remoteId,localId='',name='云端角色',rev=0,visibility='private',expected=null}){
 const account=cloudAccountV029();cloudAssertAccountV029(account);
 const directory=await cloudLoadStubsV029(account,true);
 localId||=[...mzCards].find(([,link])=>link.remoteId===remoteId)?.[0]||directory.cards.find(c=>c.remoteId===remoteId)?.localId||'';
 const role=localId&&await db.getCharacter(localId);
 if(role){
  const scope=cardScopeV035(remoteId);
  return archiveRoleV023(role,{scope,expected:expected||await roleLifecycleExpectedV035(role)});
 }
 await cloudChangeStubsV029(account,(cards,hidden)=>{
  hidden.add(remoteId);let row=cards.find(item=>item.remoteId===remoteId);
  if(!row){row=cloudStubRowV029({id:remoteId,name,rev,visibility,localId});if(!row)throw appError(t('云端角色引用无效。'));cards.push(row);}
  if(localId)row.localId=localId;
 },{removeLocalId:localId,remoteId});
 if(localId)mzCards.delete(localId);
 if(currentCharacter?.id===localId){
  currentCharacter=null;if(currentChat?.characterId===localId){currentChat=null;state.activeId=null;await db.setMeta('activeId',null);}
 }
 await reloadCharacters();await cloudRefreshVisibleV029();
 showToast(t('已从这台设备移除；云端卡和对话仍保留。'));return true;
}
async function cloudDeleteChoiceV029(row,localId=''){
 const remoteId=row.remoteId||row.id,account=cloudAccountV029();cloudAssertAccountV029(account);
 const shown=localId&&await db.getCharacter(localId),expected=shown?await roleLifecycleExpectedV035(shown):null;
 const {dialog,body}=companionFeedbackDialog(t('移除云端角色卡'));
 wsEl(body,'p','「'+(row.name||row.title||t('云端角色'))+'」');
 wsEl(body,'p',t('只从这台设备移除：有本机正文的角色移入回收站，可恢复全部修改；仅占位的角色暂时隐藏。云端角色卡、陪伴档案、私有外貌和对话都会保留。'));
 wsEl(body,'p',t('从云端删除：所有设备都不再能下载这张云端卡。若仍有云端对话使用，系统会先列出这些对话。已经下载的本机副本保留。'));
 const actions=wsEl(body,'div',null,'actions');
 for(const [value,label] of [['cancel',t('取消')],['local',t('只从这台设备移除')],['cloud',t('从云端删除')]]){
  const button=wsEl(actions,'button',label,value==='cloud'?'danger':'');button.type='button';button.onclick=()=>dialog.close(value);
 }
 const selected=new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue),{once:true}));dialog.showModal();
 const choice=await selected;cloudAssertAccountV029(account);
 if(choice==='local')return cloudRemoveLocalV029({remoteId,localId,name:row.name||row.title,rev:row.rev,visibility:row.visibility,expected});
 if(choice==='cloud')return deleteCloudCardV028({id:remoteId,rev:row.rev,title:row.name||row.title},()=>cloudRefreshVisibleV029());
 return false;
}
function cloudOriginBadgeV029(parent,role){
 const link=mzCards.get(role.id),name=link?.remoteId?t('云端'):t('本机');
 return wsEl(parent,'small',name,'tag cloud-origin-v029');
}
function cloudMissingChatV029(row,chat,surface){
 if(!cloudAccountV029()||characters.some(role=>role.id===(chat.characterId||'mizuki'))||!cloudRemoteForChatV029(chat))return;
 wsButton(row,t('从云端恢复这张卡'),async()=>{if(!idle())return;if(await cloudRestoreChatV029(chat,{ask:false}))await wsGo('chat/'+encodeURIComponent(chat.id));},'cloud-restore-v029'+(surface==='desktop'?' ws-desktop-action-v030':''));
}
function cloudStubVisibleV029(){
 const cached=cloudCachedV029(),hidden=new Set(cached.hidden),locals=new Set(characters.map(role=>role.id));
 const linked=new Set([...mzCards].filter(([id])=>locals.has(id)).map(([,link])=>link.remoteId).filter(Boolean));
 return cached.cards.filter(row=>!row.deleted&&!hidden.has(row.remoteId)&&!linked.has(row.remoteId)&&!locals.has(row.localId));
}
function cloudAppendStubsV029(target){
 if(!cloudAccountV029())return;
 const q=(wsQueries.characters||'').trim().toLowerCase(),rows=cloudStubVisibleV029().filter(row=>wsMatch(q,row.name));
 rows.sort((a,b)=>wsRoleSort==='recent'?(b.updatedAt.localeCompare(a.updatedAt)||a.name.localeCompare(b.name,'zh-CN')):a.name.localeCompare(b.name,'zh-CN'));
 if(rows.length)for(const child of [...target.children])if(child.tagName==='P'&&child.classList.contains('help'))child.remove();
 for(const row of rows){
  const item=wsEl(target,'article',null,'ws-role-card cloud-stub-v029');item.dataset.remoteId=row.remoteId;
  const open=async()=>{if(!idle())return;const id=await cloudHydrateRoleV029(row.remoteId);await wsGo('character/'+encodeURIComponent(id));};
  const main=wsButton(item,'',open,'ws-card-main');avatarInto(wsEl(main,'span',null,'avatar'),{name:row.name,avatar:row.thumb});
  wsEl(main,'strong',row.name);wsEl(main,'small',t('云端'),'tag cloud-origin-v029');wsEl(main,'small',t('点开后下载到这台设备'),'help');
  if(row.updatedAt)wsEl(main,'small',(slothLanguage==='en'&&row.updatedAt?fmtDateTime(row.updatedAt):fmtWhen(row.updatedAt)),'help');
  wsButton(item,t('开始新对话'),async()=>idle()&&wsNewChat(await cloudHydrateRoleV029(row.remoteId)),'role-start');
  wsButton(item,t('移除'),()=>idle()&&cloudDeleteChoiceV029(row),'danger');
 }
 const cached=cloudCachedV029(),hidden=new Set(cached.hidden);
 if(cached.cards.some(row=>!row.deleted&&hidden.has(row.remoteId))){
  const bottom=wsEl(target,'div',null,'cloud-hidden-entry-v029');bottom.style.gridColumn='1 / -1';
  wsButton(bottom,t('显示已隐藏的云端卡'),cloudShowHiddenV029);
 }
}
async function cloudShowHiddenV029(){
 const account=cloudAccountV029();await cloudLoadStubsV029(account,true);cloudAssertAccountV029(account);
 const cached=cloudCachedV029(),hidden=new Set(cached.hidden),{dialog,body}=companionFeedbackDialog(t('这台设备已隐藏的云端卡'));
 const rows=cached.cards.filter(row=>!row.deleted&&hidden.has(row.remoteId));
 if(!rows.length)wsEl(body,'p',t('没有已隐藏的云端卡。'));
 for(const row of rows){
  const line=wsEl(body,'div',null,'ws-row');wsEl(line,'span',row.name);
  wsButton(line,t('重新显示'),async()=>{await cloudChangeStubsV029(account,(_,ids)=>ids.delete(row.remoteId));line.remove();await cloudRefreshVisibleV029();});
 }
 wsButton(body,t('关闭'),()=>dialog.close());dialog.showModal();
}
async function cloudRefreshVisibleV029(){
 if(typeof wsReady==='undefined'||!wsReady)return;
 if(wsPage==='characters'&&!wsPublic){
  const target=$('wsPage')?.querySelector('.ws-role-grid');if(!target)return;
  const all=await db.listChats();if(target.isConnected&&wsPage==='characters'&&!wsPublic)wsRoleGrid(target,all);
 }else if(wsPage==='chats')wsDataChanged();
}
function cloudAppendRoleOptionsV029(select){
 for(const row of cloudStubVisibleV029())select.add(new Option(t('{name} · 云端',{name:row.name}),'cloud-v029:'+row.remoteId));
}

const cloudInitCardsPreviousV029=mzInitCards;
mzInitCards=async function(){await cloudInitCardsPreviousV029();await cloudLoadStubsV029(cloudAccountV029(),true);};
const cloudStorePreviousV029=mzStoreDownloadedCard;
mzStoreDownloadedCard=async function(row,id,ownership,expected,options){
 const account=cloudAccountV029(),result=await cloudStorePreviousV029(row,id,ownership,expected,options);
 if(ownership&&account){cloudAssertAccountV029(account);await cloudChangeStubsV029(account,(cards)=>{
  const index=cards.findIndex(item=>item.remoteId===row.id),previous=index<0?{}:cards[index];
  const next=cloudStubRowV029({...row,thumb:row.body?.avatar},previous);if(!next)return;next.localId=id;
  if(index<0)cards.push(next);else cards[index]=next;
 });}
 return result;
};
mzLocalCard=remoteId=>cloudHydrateRoleV029(remoteId,{unhide:false});
const cloudPassPreviousV029=mzPass;
mzPass=async function(){
 // Card discovery runs for every sync, including when no chat revision changed.
 let listingError;try{await cloudRefreshStubsV029();}catch(error){listingError=error;}
 await cloudPassPreviousV029();await cloudRefreshVisibleV029();if(listingError)throw listingError;
};
const cloudDeletePreviousV029=deleteCloudCardV028;
deleteCloudCardV028=async function(row,reload=async()=>{}){
 const account=cloudAccountV029(),result=await cloudDeletePreviousV029(row,async()=>{});
 if(result){
  await cloudChangeStubsV029(account,(cards,hidden)=>{const entry=cards.find(item=>item.remoteId===row.id);if(entry)entry.deleted=true;hidden.delete(row.id);});
  await reload();await cloudRefreshVisibleV029();
 }
 return result;
};
