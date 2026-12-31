/* v0.21 · Private companion archives share the owner's cloud character ID.
   Chat links remain device-local; API credentials never enter this object. */
// 存储值与旧备份共用，只在显示时翻译。
const CompanionSnapshotReason={beforeDelete:'云端档案删除前的本机副本',conflict:'云同步冲突 · 本机档案副本'};
const mzCompanionUploadLimit=15*1024*1024;
const legacyArchiveDeletionV035='旧档案删除记录等待核对。';
const pendingArchiveDeletionV035={code:'pendingDeletion',message:typeof t==='function'?t('旧档案删除记录等待核对。'):legacyArchiveDeletionV035};
const mzCompanionDirty=new Set(), mzCompanionBlocked=new Map();
function mzCompanionEntry(localId){
 return mzManifest&&Object.entries(mzManifest.companions||{}).find(([,entry])=>entry.localId===localId);
}
function mzCompanionSyncInfo(localId){
 const entry=mzCompanionEntry(localId)?.[1],blocked=mzCompanionBlocked.get(localId);
 const remotePending=!!entry?.remotePending;
 return {pending:!!(remotePending||blocked||mzCompanionDirty.has(localId)||entry?.deleting),remotePending,
  blocked:!!blocked,deleted:!!entry?.deleted,
  message:blocked?.message||blocked||(remotePending?cloudHookText('云端有档案未下载，请先同步。'):entry?.deleting?pendingArchiveDeletionV035.message:'')};
}
function mzNoteCompanionSave(localId){
 if(!mzMe||typeof mzCards==='undefined'||!mzCards.get(localId)?.remoteId)return;
 mzCompanionDirty.add(localId);mzMaybeDirty=true;mzReport();mzSchedule();
}
function mzCompanionBody(archive,direction='upload'){
 const result=clone(archive),links=Object.entries(mzManifest?.chats||{});
 const ids=new Map(links.map(([remote,entry])=>direction==='upload'?[entry.localId,remote]:[remote,entry.localId]));
 const visit=value=>{
  if(!value||typeof value!=='object')return;
  if(typeof value.chatId==='string'&&ids.has(value.chatId))value.chatId=ids.get(value.chatId);
  if(value.sourceKinds&&typeof value.sourceKinds==='object'&&!Array.isArray(value.sourceKinds))
   value.sourceKinds=Object.fromEntries(Object.entries(value.sourceKinds).map(([id,kind])=>[ids.get(id)||id,kind]));
  for(const key of ['ruleSources','importSources'])if(value[key]&&typeof value[key]==='object'&&!Array.isArray(value[key]))
   value[key]=Object.fromEntries(Object.entries(value[key]).map(([text,refs])=>
    [text,Array.isArray(refs)?refs.map(id=>ids.get(id)||id):refs]));
  if(Array.isArray(value)){for(const item of value)visit(item);}
  else for(const child of Object.values(value))visit(child);
 };
 visit(result);return result;
}
function mzCompanionChatReferences(chat,direction='upload'){
 const id=chat.companion?.recentExcludeId;if(!id)return chat;
 const refs=Object.entries(mzManifest?.chats||{});
 const mapped=direction==='download'?mzManifest?.chats?.[id]?.localId:refs.find(([,entry])=>entry.localId===id)?.[0];
 return mapped?{...chat,companion:{...chat.companion,recentExcludeId:mapped}}:chat;
}
function mzCompanionTimestamp(archive){
 const time=Date.parse(archive?.updatedAt||'');return Number.isFinite(time)?time:0;
}
function mzCompanionHasMemory(archive){
 if(!archive)return false;
 return ['days','topics','months','hits'].some(key=>Object.keys(archive[key]||{}).length)||
  !!archive.relationship?.text?.trim()||['open','pins','migration','proposals'].some(key=>archive[key]?.length)||
  ['voice','corrections'].some(key=>['raw','rules','history'].some(field=>archive[key]?.[field]?.length));
}
function mzCompanionSettingsSafe(value){
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.entries(value).every(([key,item])=>
  key==='emotion'||key==='workOpening'?typeof item==='boolean':key==='ownLife'?['unset','none','small','free'].includes(item):key==='assembly'&&companionAssemblySettingsSafe(item));
}
function mzRenderCompanionSyncStatus(){
 if(!mzMe||typeof document==='undefined'||typeof document.querySelectorAll!=='function')return;
 const lines=[...mzCompanionBlocked.values()].map(item=>item.message||item);
 const pending=Object.values(mzManifest?.companions||{}).some(entry=>entry.remotePending);
 if(pending)lines.push(t('云端有档案未下载，请先同步。'));
 const target=$('mzCompanionSyncStatus');
 if(target){target.textContent=lines.join('\n');target.hidden=!lines.length;}
 const button=$('mzSiteBtn');if(button)button.title=lines.join('\n');
 for(const field of document.querySelectorAll('[data-companion-sync-role]')){
  const info=mzCompanionSyncInfo(field.dataset.companionSyncRole);field.textContent=info.message;field.hidden=!info.message;
 }
}
async function mzDiscoverCompanions(){
 if(typeof mzCards==='undefined'||!db.listCharacters)return;
 const roles=await db.listCharacters();
 for(const c of roles){
  const life=await db.getMeta('role-lifecycle:v035:'+c.id);
  if(life?.state==='restore-check')await cardResumeLifecycleV035(life);
 }
 const next=clone(mzManifest);next.companions??={};let changed=false;
 for(const c of roles){
  const id=mzCards.get(c.id)?.remoteId;if(!id||c.roleArchived||await cardChannelBlockedV035(c.id,id,'companion'))continue;
  const prior=next.companions[id],archive=await db.getMeta('companion:'+c.id);
  if(archive&&!prior){next.companions[id]={localId:c.id,rev:0,digest:''};changed=true;}
 }
 if(changed)await mzCommit(next);
}
async function mzCompanionApplyRemote(row,conflict=null){
 const allowed=async localId=>{
  if(await cardChannelBlockedV035(localId,row.id,'companion'))return false;
  return !conflict||await mzCompanionConflictCurrentV035(localId,conflict);
 };
 let old=mzManifest.companions?.[row.id];
 const boundId=old?.localId||[...mzCards].find(([,link])=>link.remoteId===row.id)?.[0];
 if(!await allowed(boundId))return;
 if(old?.deleting){
  mzCompanionBlocked.set(old.localId,pendingArchiveDeletionV035);return;
 }
 if(old&&old.rev>=row.rev&&!old.remotePending)return;
 if(row.deleted){
  if(!old)return;
  return withRoleLifecycleV035(old.localId,async()=>{
   if(!await allowed(old.localId))return;
   const local=await db.getMeta('companion:'+old.localId);
   if(local&&old.digest&&await mzDigest(mzCompanionBody(local))!==old.digest)
    await db.saveCompanionSnapshot(old.localId,local,CompanionSnapshotReason.beforeDelete);
   const next=clone(mzManifest);
   next.companions[row.id]={...old,rev:row.rev,deleted:true,deleting:false,remotePending:false,deletedAt:row.updatedAt};
   await mzCommit(next);mzCompanionDirty.delete(old.localId);mzCompanionBlocked.delete(old.localId);
  });
 }
 const localId=old?.localId||await cloudReserveRoleV029(row.id);
 const pending=await withRoleLifecycleV035(localId,async()=>{
  if(!await allowed(localId))return false;
  const next=clone(mzManifest);next.companions??={};
  next.companions[row.id]={...(old||{rev:0,digest:''}),localId,remotePending:true};await mzCommit(next);mzReport();return true;
 });
 if(!pending||!await allowed(localId))return;
 const remote=await syncAdapterV030().get('companion',row.id);
 if(!await allowed(localId))return;
 if(remote.deleted)return mzCompanionApplyRemote({...remote,id:row.id},conflict);
 await withRoleLifecycleV035(localId,async()=>{
  if(!await allowed(localId))return;
  if(!remote.body||typeof remote.body!=='object'||Array.isArray(remote.body))throw Error(t('云端记忆档案格式无效，本机数据未改动。'));
  if(mzBusy())mzRetryLater();
  const local=await db.getMeta('companion:'+localId),localWire=local&&mzCompanionBody(local);
  const remoteDigest=await mzDigest(remote.body),localDigest=localWire&&await mzDigest(localWire);
  const differs=!!local&&localDigest!==remoteDigest;
  const conflict=differs&&(!old?.digest||localDigest!==old.digest);
  if(conflict)await db.saveCompanionSnapshot(localId,local,CompanionSnapshotReason.conflict);
  // A fresh device may have materialized an empty default archive while offline.
  // Its initialization timestamp is not an edit to the established cloud memories.
  const firstEmpty=!old?.rev&&!old?.digest&&!mzCompanionHasMemory(local)&&mzCompanionHasMemory(remote.body);
  const localWins=differs&&!firstEmpty&&mzCompanionTimestamp(local)>mzCompanionTimestamp(remote.body);
  let acknowledged=remoteDigest;
  if((!localWins&&differs)||!local){
   const expected=local?mzCompanionStableJSON(mzCompanionComparableArchive(local,local)):null;
   const incoming=mzCompanionBody(remote.body,'download');
   if(!await allowed(localId))return;
   await changeCompanionArchive(localId,draft=>{
    // The archive queue can advance while a large body is being downloaded.
    // Refuse to overwrite a newer write that was not part of this comparison.
    const current=mzCompanionStableJSON(mzCompanionComparableArchive(draft,local));
    if(local&&current!==expected)throw mzCompanionChangedWhileReading();
    for(const key of Object.keys(draft))delete draft[key];Object.assign(draft,incoming);
   },undefined,{remote:true,updatedAt:remote.body.updatedAt||''});
   acknowledged=await mzDigest(mzCompanionBody(await db.getMeta('companion:'+localId)));
  }
  const next=clone(mzManifest);next.companions??={};
  next.companions[row.id]={localId,rev:remote.rev,digest:localWins?remoteDigest:acknowledged,remotePending:false};
  await mzCommit(next);
  if(localWins){mzCompanionDirty.add(localId);mzMaybeDirty=true;}else mzCompanionDirty.delete(localId);
  mzCompanionBlocked.delete(localId);
  if(conflict)showToast(t('记忆档案已同步，本机冲突副本已保留在档案恢复点。'));
  mzReport();
 });
}
function mzCompanionComparableArchive(normalized,raw){
 const result=normalizeCompanionArchive(clone(normalized));result.schema=2;
 // The existing store supplies a default timestamp to pre-v0.21 archives.
 if(raw&&!Object.hasOwn(raw,'updatedAt'))delete result.updatedAt;
 return result;
}
function mzCompanionStableJSON(value){
 return JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?
  Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
}
function mzCompanionChangedWhileReading(){
 mzMaybeDirty=true;mzSchedule(2500);return Object.assign(Error(t('记忆档案正在保存，稍后继续同步。')),{defer:true});
}
async function mzCompanionConflictCurrentV035(localId,scope){
 if(!localId||!scope.remoteId||cloudAccountV029()!==scope.account)return false;
 const link=await db.getMeta(mzCardKey(localId));
 if(!link||link.remoteId!==scope.remoteId||link.localOnly||link.cardSyncV035?.scope&&!cardEqualV035(link.cardSyncV035.scope,scope))return false;
 if(await cardChannelBlockedV035(localId,scope.remoteId,'companion'))return false;
 try{cardCheckScopeV035(scope);return true;}catch{return false;}
}
async function mzCompanionPushOne(id){
 const entry=mzManifest.companions?.[id];if(!entry)return;
 const localId=entry.localId,character=await db.getCharacter(localId);
 if(entry.deleting){
  mzCompanionBlocked.set(localId,pendingArchiveDeletionV035);mzCompanionDirty.delete(localId);return;
 }
 if(character?.roleArchived||await cardChannelBlockedV035(localId,id,'companion')){mzCompanionDirty.delete(localId);return;}
 if(entry.deleted&&!entry.revive)return;
 if(!character)return;
 const scope=cardScopeV035(id);
 const archive=await db.getMeta('companion:'+localId);if(!archive)return;
 const body=mzCompanionBody(archive),size=new TextEncoder().encode(JSON.stringify(body)).length;
 if(size>mzCompanionUploadLimit){
  mzCompanionBlocked.set(localId,t('{name}的记忆档案太大（{size} MiB），暂未同步，本机数据完好',{name:character.displayName||character.name||t('这个角色'),size:(size/1048576).toFixed(2)}));
  mzCompanionDirty.delete(localId);mzReport();return;
 }
 mzCompanionBlocked.delete(localId);
 const digest=await mzDigest(body);
 if(digest===entry.digest&&!entry.revive){mzCompanionDirty.delete(localId);return;}
 if(mzBusy())mzRetryLater();
 try{
  const saved=await cardDispatchV035(localId,scope,'companion',()=>syncAdapterV030().put('companion',id,
   {baseRev:entry.rev,body,title:character.displayName||character.name||'记忆档案',...(entry.revive?{revive:true}:{})}));
  if(await cardChannelBlockedV035(localId,id,'companion'))return;
  const next=clone(mzManifest);next.companions[id]={localId,rev:saved.rev,digest,remotePending:false};await mzCommit(next);
  const latest=await db.getMeta('companion:'+localId);
  if(await mzDigest(mzCompanionBody(latest))!==digest){mzCompanionDirty.add(localId);mzMaybeDirty=true;}
  else mzCompanionDirty.delete(localId);
 }catch(error){
  if(error.status!==409)throw error;
  const read=await withRoleLifecycleV035(localId,async()=>{
   if(!await mzCompanionConflictCurrentV035(localId,scope))return null;
   return {response:syncAdapterV030().get('companion',id)};
  });
  if(!read)return;
  const row=await read.response;
  if(row?.id!==id||!await mzCompanionConflictCurrentV035(localId,scope))return;
  await mzCompanionApplyRemote(row,scope);
  if(await mzCompanionConflictCurrentV035(localId,scope)){mzMaybeDirty=true;mzSchedule();}
 }
}
async function mzCompanionPass(){
 if(!mzMe||typeof mzCards==='undefined'||!db.listCharacters)return;
 await mzDiscoverCompanions();
 const cursor=mzManifest.companionCursor||'';
 let rows, latest;
 try{({rows, cursor: latest}=await syncAdapterV030().list('companion',cursor));}
 catch(error){
  if(error.status===404)throw Object.assign(Error(t('小站还没有记忆档案接口，请按 v0.21 部署说明先升级数据库和 Worker。')),{localValidation:true});
  throw error;
 }
 for(const row of rows)await mzCompanionApplyRemote(row);
 if(latest!==cursor){const next=clone(mzManifest);next.companionCursor=latest;await mzCommit(next);}
 let failed;
 for(const id of Object.keys(mzManifest.companions||{})){
  try{await mzCompanionPushOne(id);}catch(error){
   if(error.defer||!navigator.onLine||(!error.status&&!error.localValidation)||[401,403].includes(error.status))throw error;
   failed??=error;
  }
 }
 if(failed)throw failed;
 if(mzCompanionDirty.size){mzMaybeDirty=true;mzSchedule();}
 mzReport();
}
async function mzDeleteCompanionForCharacter(localId){
 // Cloud card deletion owns the cascade. This legacy entry may only resume its durable journal.
 const id=mzCards.get(localId)?.remoteId,account=cloudAccountV029();
 if(!id||!account)return;
 const entry=cloudDeletionRowsV028(await db.getMeta(cloudDeletionKeyV028(account))).find(e=>e.id===id);
 if(entry?.intent&&entry.confirmedAt&&cardDeletionScopeMatchesV035(entry,cardScopeV035(id)))
  return cloudRecoverDeletionV028(id,account);
}
