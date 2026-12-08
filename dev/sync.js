// Metadata is per signed-in member. Remote IDs never double as local keys.
// Compare against the last acknowledged snapshot, including after a tab crash.
let mzManifest = null, mzManifestKey = '', mzTimer, mzRunning = null;
let mzLastError = '', mzSyncStarted = false, mzMaybeDirty = false;
let mzSerial = Promise.resolve();
function mzExclusive(task) {
  const result = mzSerial.then(task);
  mzSerial = result.catch(()=>{});
  return result;
}
function mzChatEntry(localId) {
  return mzManifest && Object.values(mzManifest.chats).find(entry => entry.localId === localId);
}
function mzChatCloud(localId) { return !!mzChatEntry(localId); }
function mzSyncStatus() {
  if (!navigator.onLine) return '离线';
  if (mzRunning) return '同步中';
  if(mzCompanionBlocked.size)return '记忆档案未同步';
  return mzMaybeDirty || mzLastError ? '未同步' : '已同步';
}
function mzReport() { window.dispatchEvent(new Event('mizuki-sync-status'));mzRenderCompanionSyncStatus(); }
function mzSchedule(delay = 2200) {
  clearTimeout(mzTimer);
  mzTimer = setTimeout(()=>{ mzSync().catch(()=>{}); }, delay);
}
function mzNoteChatSave(id) {
  if (!mzChatCloud(id)) return;
  mzMaybeDirty = true;
  mzReport();
  mzSchedule();
}
async function mzLoadManifest() {
  const key = 'site.chats.v1:' + mzMe.email;
  if (mzManifestKey === key && mzManifest) return;
  if(mzManifestKey&&mzManifestKey!==key){mzCompanionDirty.clear();mzCompanionBlocked.clear();}
  mzManifest = await db.getMeta(key) || {cursor: '', chats: {}};
  mzManifestKey = key;
}
async function mzCommit(next, chats = []) {
  await db.saveCloudChanges(mzManifestKey, next, chats);
  mzManifest = next;
}
async function mzDigest(body) {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), n=>n.toString(16).padStart(2, '0')).join('');
}
function mzBody(chat, remoteId, cardRef) {
  const body = clone(chat);
  body.id = remoteId;
  body.characterId = cardRef;
  delete body.archivedAt;
  return body;
}
async function mzSetCloud(chat) {
  await mzExclusive(async()=>{
    await mzLoadManifest();
    if (mzChatCloud(chat.id)) return;
    const characterRef = await mzEnsureCard(chat.characterId);
    if (!characterRef) return;
    const next = clone(mzManifest), remoteId = uid();
    next.chats[remoteId] = {localId:chat.id, characterRef, rev:0, digest:''};
    await mzCommit(next);
    mzNoteChatSave(chat.id);
    renderList();
  });
}
async function mzWithdraw(chat) {
  await mzExclusive(async()=>{
    await mzLoadManifest();
    const entry = mzChatEntry(chat.id);
    if (!entry) return;
    const copy = await db.getChat(chat.id);
    if (!copy || !Array.isArray(copy.messages)) throw new Error('本机尚未保存完整对话，请同步后重试。');
    const next = clone(mzManifest);
    const id = Object.keys(next.chats).find(id=>next.chats[id].localId === chat.id);
    next.chats[id].withdrawing = true;
    await mzCommit(next);
    mzNoteChatSave(chat.id);
  });
}
function mzBusy() {
  return loading || summarizing || operationBusy || pendingWrites || memoTimer || summaryTimer ||
    !!document.querySelector('.message-edit');
}
function mzRetryLater() {
  mzMaybeDirty = true;
  mzSchedule(2500);
  const error = new Error('本机编辑正在保存。');
  error.defer = true;
  throw error;
}
async function mzApplyRemote(row) {
  const old = mzManifest.chats[row.id];
  if (old && old.rev >= row.rev) return;
  const listedRemoved = !!(row.deleted || row.withdrawn);
  if (listedRemoved && !old) return;
  const remote = listedRemoved ? row : await mzApi('/chats/' + encodeURIComponent(row.id));
  const removed = !!(remote.deleted || remote.withdrawn);
  if (removed && !old) return;
  const characterId = removed ? null : await mzLocalCard(remote.characterRef);
  const fetchedDigest = removed ? null : await mzDigest(remote.body);
  if (mzBusy()) mzRetryLater();

  // Keep the write lock short. Downloading large cards and chat bodies happens above.
  // runUI / normal input cannot change the active conversation during local commit.
  const app = $('app'), priorInert = app.inert;
  app.inert = true;
  operationBusy = true;
  try {
    const next = clone(mzManifest);
    const localId = old?.localId || uid();
    const saved = old ? await db.getChat(localId) : null;
    const local = currentChat?.id === localId ? clone(currentChat) : saved;
    const digest = local && await mzDigest(mzBody(local,row.id,old.characterRef));
    const changed = local && digest !== old.digest && digest !== fetchedDigest;
    const writes = [];
    let branch;
    // Pending removal against a newer remote revision preserves the latest
    // original and retains the local copy on this device.
    if (local && (old.withdrawing ? !removed : changed)) {
      branch = clone(local);
      delete branch.archivedAt;
      branch.id = uid();
      branch.title = (branch.title || '未命名对话') + '（另一台设备的分支）';
      branch.updatedAt = iso();
      writes.push(branch);
      if (!old.withdrawing) {
        next.chats[uid()] = {localId:branch.id, characterRef:old.characterRef, rev:0, digest:''};
      }
    }
    let replacement;
    if (removed) {
      delete next.chats[row.id];
      if (local) {
        replacement = clone(local);
        if (!old.withdrawing) replacement.archivedAt ||= iso();
        writes.push(replacement);
      }
    } else {
      replacement = {...remote.body, id:localId, characterId};
      delete replacement.archivedAt;
      next.chats[row.id] = {localId, characterRef:remote.characterRef, rev:remote.rev,
        digest:await mzDigest(mzBody(replacement,row.id,remote.characterRef))};
      writes.push(replacement);
    }
    await mzCommit(next, writes);
    if (currentChat?.id === localId) {
      if (replacement?.archivedAt) {
        currentChat = null;
        state.activeId = null;
        await db.setMeta('activeId',null);
        setHome(true);
      } else {
        currentChat = replacement;
        currentCharacter = await db.getCharacter(replacement.characterId) || currentCharacter;
      }
    }
    await refreshList();
    renderAll();
    if (branch) showToast('另一台设备上有新内容，你在这台设备上的修改已另存为分支。');
  } finally { operationBusy = false; app.inert = priorInert; updateButtons(); }
}
async function mzPushOne(id) {
  const entry = mzManifest.chats[id];
  if (!entry) return;
  const chat = await db.getChat(entry.localId);
  if (!chat) throw new Error('本机缺少对话副本，请从备份恢复。');
  const removing = chat.archivedAt || entry.withdrawing;
  const body = mzBody(chat,id,entry.characterRef);
  const digest = await mzDigest(body);
  if (!removing && digest === entry.digest) return;
  if (mzBusy()) mzRetryLater();
  const path = '/chats/' + encodeURIComponent(id);
  try {
    if (removing) {
      // An unacknowledged first PUT may have actually succeeded. Check for
      // a server revision before dropping a queued create.
      if (!entry.rev) {
        const row = (await mzApi('/chats')).find(item=>item.id === id);
        if (row) { await mzApplyRemote(row); return; }
      } else {
        await mzApi(path,'DELETE',{baseRev:entry.rev, withdrawn:!!entry.withdrawing});
      }
      const next = clone(mzManifest);
      delete next.chats[id];
      await mzCommit(next);
      renderList();
      return;
    }
    const meta = (await db.listChats({includeDeleted:true})).find(c=>c.id === chat.id);
    if (mzBusy()) mzRetryLater();
    const saved = await mzApi(path,'PUT',{baseRev:entry.rev,characterRef:entry.characterRef,
      title:chat.title || '未命名对话',preview:meta?.preview || '',body});
    const next = clone(mzManifest);
    next.chats[id] = {...entry,rev:saved.rev,digest};
    await mzCommit(next);
  } catch (error) {
    if (error.status !== 409) throw error;
    const row = (await mzApi('/chats')).find(item=>item.id === id);
    if (!row) throw error;
    await mzApplyRemote(row);
  }
}
async function mzPass() {
  await mzLoadManifest();
  if (!navigator.onLine) return;
  if (mzBusy()) mzRetryLater();
  mzMaybeDirty = false;
  const cursor = mzManifest.cursor;
  const rows = await mzApi('/chats' + (cursor ? '?since=' + encodeURIComponent(cursor) : ''));
  let latest = cursor;
  for (const row of rows) {
    await mzApplyRemote(row);
    if (Number(row.updatedAt) > Number(latest)) latest = row.updatedAt;
  }
  if (latest !== cursor) { const next = clone(mzManifest); next.cursor = latest; await mzCommit(next); }
  let failed;
  for (const id of Object.keys(mzManifest.chats)) {
    try { await mzPushOne(id); }
    catch (error) {
      if (error.defer || !navigator.onLine || (!error.status && !error.localValidation) || error.status === 401 || error.status === 403) throw error;
      failed ||= error;
    }
  }
  try{await mzCompanionPass();}catch(error){failed??=error;}
  if (failed) throw failed;
  // An edit during a slow request or a branch created by a 409 needs
  // another pass even if the original debounce timer has already fired.
  if (mzMaybeDirty || Object.values(mzManifest.chats).some(entry=>!entry.rev)) {
    mzMaybeDirty = true;
    mzSchedule();
  }
  mzLastError = '';
}
function mzSync() {
  if (!mzMe || !uiReady) return Promise.resolve();
  if (mzRunning) return mzRunning;
  mzRunning = mzExclusive(mzPass).catch(error=>{
    if (!error.defer) {
      const message = error.message || '小站暂时无法连接';
      if (mzLastError !== message && navigator.onLine) showToast(message,true);
      mzLastError = message;
    }
  }).finally(()=>{mzRunning = null; mzReport();});
  mzReport();
  return mzRunning;
}
async function mzStartSync() {
  if (!mzMe) return;
  await mzExclusive(mzLoadManifest);
  if (!mzSyncStarted) {
    mzSyncStarted = true;
    window.addEventListener('focus', ()=>mzSchedule(150));
    window.addEventListener('online', ()=>mzSchedule(100));
    window.addEventListener('offline', mzReport);
    setInterval(()=>mzSync(), 180000);
  }
  await mzSync();
}

/* v0.21 · Private companion archives share the owner's cloud character ID.
   Chat links remain device-local; API credentials never enter this object. */
const mzCompanionUploadLimit=15*1024*1024;
const mzCompanionDirty=new Set(), mzCompanionBlocked=new Map();
const mzCompanionTypes=Object.freeze({companion:'companion'});
function mzCompanionEntry(localId){
 return mzManifest&&Object.entries(mzManifest.companions||{}).find(([,entry])=>entry.localId===localId);
}
function mzCompanionSyncInfo(localId){
 const entry=mzCompanionEntry(localId)?.[1],blocked=mzCompanionBlocked.get(localId);
 const remotePending=!!entry?.remotePending;
 return {pending:!!(remotePending||blocked||mzCompanionDirty.has(localId)||entry?.deleting),remotePending,
  blocked:!!blocked,deleted:!!entry?.deleted,
  message:blocked||(remotePending?'云端有档案未下载，请先同步。':entry?.deleting?'记忆档案等待从云端删除。':'')};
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
  key==='emotion'||key==='workOpening'?typeof item==='boolean':key==='ownLife'&&['unset','none','small','free'].includes(item));
}
function mzRenderCompanionSyncStatus(){
 if(!mzMe||typeof document==='undefined'||typeof document.querySelectorAll!=='function')return;
 const lines=[...mzCompanionBlocked.values()];
 const pending=Object.values(mzManifest?.companions||{}).some(entry=>entry.remotePending);
 if(pending)lines.push('云端有档案未下载，请先同步。');
 const target=$('mzCompanionSyncStatus');
 if(target){target.textContent=lines.join('\n');target.hidden=!lines.length;}
 const button=$('mzSiteBtn');if(button)button.title=lines.join('\n');
 for(const field of document.querySelectorAll('[data-companion-sync-role]')){
  const info=mzCompanionSyncInfo(field.dataset.companionSyncRole);field.textContent=info.message;field.hidden=!info.message;
 }
}
async function mzDiscoverCompanions(){
 if(typeof mzCards==='undefined'||!db.listCharacters)return;
 const next=clone(mzManifest);next.companions??={};let changed=false;
 for(const c of await db.listCharacters()){
  const id=mzCards.get(c.id)?.remoteId;if(!id)continue;
  const prior=next.companions[id],archive=await db.getMeta('companion:'+c.id);
  if(c.roleArchived){
   if(prior&&!prior.deleted&&!prior.deleting){prior.deleting=true;changed=true;}
   continue;
  }
  if(archive&&!prior){next.companions[id]={localId:c.id,rev:0,digest:''};changed=true;}
 }
 if(changed)await mzCommit(next);
}
async function mzCompanionApplyRemote(row){
 let old=mzManifest.companions?.[row.id];
 if(old&&old.rev>=row.rev&&!old.remotePending)return;
 if(row.deleted){
  if(!old)return;
  const local=await db.getMeta('companion:'+old.localId);
  if(local&&old.digest&&await mzDigest(mzCompanionBody(local))!==old.digest)
   await db.saveCompanionSnapshot(old.localId,local,'云端档案删除前的本机副本');
  const next=clone(mzManifest);
  next.companions[row.id]={...old,rev:row.rev,deleted:true,deleting:false,remotePending:false,deletedAt:row.updatedAt};
  await mzCommit(next);mzCompanionDirty.delete(old.localId);mzCompanionBlocked.delete(old.localId);return;
 }
 const localId=old?.localId||await mzLocalCard(row.id);
 if(old?.deleting){
  const next=clone(mzManifest);next.companions[row.id]={...old,rev:row.rev};await mzCommit(next);return;
 }
 {const next=clone(mzManifest);next.companions??={};
  next.companions[row.id]={...(old||{rev:0,digest:''}),localId,remotePending:true};await mzCommit(next);mzReport();}
 const remote=await mzApi('/companion/'+encodeURIComponent(row.id));
 if(remote.deleted)return mzCompanionApplyRemote({...remote,id:row.id});
 if(!remote.body||typeof remote.body!=='object'||Array.isArray(remote.body))throw Error('云端记忆档案格式无效，本机数据未改动。');
 if(mzBusy())mzRetryLater();
 const local=await db.getMeta('companion:'+localId),localWire=local&&mzCompanionBody(local);
 const remoteDigest=await mzDigest(remote.body),localDigest=localWire&&await mzDigest(localWire);
 const differs=!!local&&localDigest!==remoteDigest;
 const conflict=differs&&(!old?.digest||localDigest!==old.digest);
 if(conflict)await db.saveCompanionSnapshot(localId,local,'云同步冲突 · 本机档案副本');
 // A fresh device may have materialized an empty default archive while offline.
 // Its initialization timestamp is not an edit to the established cloud memories.
 const firstEmpty=!old?.rev&&!old?.digest&&!mzCompanionHasMemory(local)&&mzCompanionHasMemory(remote.body);
 const localWins=differs&&!firstEmpty&&mzCompanionTimestamp(local)>mzCompanionTimestamp(remote.body);
 let acknowledged=remoteDigest;
 if((!localWins&&differs)||!local){
  const expected=local?mzCompanionStableJSON(mzCompanionComparableArchive(local,local)):null;
  const incoming=mzCompanionBody(remote.body,'download');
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
 if(conflict)showToast('记忆档案已同步，本机冲突副本已保留在档案恢复点。');
 mzReport();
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
 mzMaybeDirty=true;mzSchedule(2500);return Object.assign(Error('记忆档案正在保存，稍后继续同步。'),{defer:true});
}
async function mzCompanionPushOne(id){
 const entry=mzManifest.companions?.[id];if(!entry)return;
 const localId=entry.localId,character=await db.getCharacter(localId);
 const path='/companion/'+encodeURIComponent(id);
 if(entry.deleting||character?.roleArchived){
  if(entry.deleted&&!entry.deleting)return;
  try{
   const removed=entry.rev&&!entry.deleted?await mzApi(path,'DELETE',{baseRev:entry.rev}):null;
   const next=clone(mzManifest);next.companions[id]={...entry,deleting:false,deleted:true,remotePending:false,deletedAt:removed?.updatedAt||entry.deletedAt||Date.now(),rev:removed?.rev||entry.rev};
   await mzCommit(next);mzCompanionDirty.delete(localId);mzCompanionBlocked.delete(localId);return;
  }catch(error){
   if(error.status!==409)throw error;
   await mzCompanionApplyRemote(await mzApi(path));mzMaybeDirty=true;mzSchedule();return;
  }
 }
 if(entry.deleted&&!entry.revive)return;
 if(!character)return;
 const archive=await db.getMeta('companion:'+localId);if(!archive)return;
 const body=mzCompanionBody(archive),size=new TextEncoder().encode(JSON.stringify(body)).length;
 if(size>mzCompanionUploadLimit){
  mzCompanionBlocked.set(localId,(character.displayName||character.name||'这个角色')+'的记忆档案太大（'+(size/1048576).toFixed(2)+' MiB），暂未同步，本机数据完好');
  mzCompanionDirty.delete(localId);mzReport();return;
 }
 mzCompanionBlocked.delete(localId);
 const digest=await mzDigest(body);
 if(digest===entry.digest&&!entry.revive){mzCompanionDirty.delete(localId);return;}
 if(mzBusy())mzRetryLater();
 try{
  const saved=await mzApi(path,'PUT',{baseRev:entry.rev,body,title:character.displayName||character.name||'记忆档案',...(entry.revive?{revive:true}:{})});
  const next=clone(mzManifest);next.companions[id]={localId,rev:saved.rev,digest,remotePending:false};await mzCommit(next);
  const latest=await db.getMeta('companion:'+localId);
  if(await mzDigest(mzCompanionBody(latest))!==digest){mzCompanionDirty.add(localId);mzMaybeDirty=true;}
  else mzCompanionDirty.delete(localId);
 }catch(error){
  if(error.status!==409)throw error;
  await mzCompanionApplyRemote(await mzApi(path));mzMaybeDirty=true;mzSchedule();
 }
}
async function mzCompanionPass(){
 if(!mzMe||typeof mzCards==='undefined'||!db.listCharacters)return;
 await mzDiscoverCompanions();
 const cursor=mzManifest.companionCursor||'';
 let rows;
 try{rows=await mzApi('/companion'+(cursor?'?since='+encodeURIComponent(cursor):''));}
 catch(error){
  if(error.status===404)throw Object.assign(Error('小站还没有记忆档案接口，请按 v0.21 部署说明先升级数据库和 Worker。'),{localValidation:true});
  throw error;
 }
 let latest=cursor;
 for(const row of rows){await mzCompanionApplyRemote(row);if(Number(row.updatedAt)>Number(latest))latest=row.updatedAt;}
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
 if(!mzMe)return;
 await mzExclusive(async()=>{
  await mzLoadManifest();const id=mzCards.get(localId)?.remoteId||mzCompanionEntry(localId)?.[0];if(!id)return;
  const next=clone(mzManifest);next.companions??={};
  next.companions[id]={...(next.companions[id]||{rev:0,digest:''}),localId,deleting:true};await mzCommit(next);
  mzMaybeDirty=true;mzReport();mzSchedule(150);
 });
}
async function renderCompanionCloudSnapshots(host,c){
 if(!db.listCompanionSnapshots)return;
 const link=mzCompanionEntry(c.id),card=typeof mzCards==='undefined'?null:mzCards.get(c.id);
 if(link?.[1].deleted&&!c.roleArchived&&card?.remoteId===link[0]){
  const notice=wsEl(host,'p','云端的这份记忆档案已删除，本机副本仍然保留。','help');
  wsButton(notice,'重新同步这份档案',async()=>{
   if(!await siteConfirm('把本机记忆档案重新上传到自己的云端角色？','重新同步记忆','上传'))return;
   await mzExclusive(async()=>{const next=clone(mzManifest);next.companions[link[0]].revive=true;await mzCommit(next);});
   await changeCompanionArchive(c.id,()=>{});await wsRender();
  });
 }
 const records=await db.listCompanionSnapshots(c.id);
 if(!records.length)return;
 const detail=wsEl(host,'details',null,'companion-cloud-snapshots');wsEl(detail,'summary','云同步恢复点（'+records.length+'）');
 for(const record of records){
  const row=wsEl(detail,'details');wsEl(row,'summary',(record.createdAt||'')+' · '+record.reason);
  wsEl(row,'pre',JSON.stringify(record.archive,null,2));
  wsButton(row,'恢复这份档案',async()=>{
   if(!await siteConfirm('用这份恢复点替换当前记忆档案？当前档案也会先保留一份恢复点。','恢复记忆档案','恢复'))return;
   const current=await getCompanionArchive(c.id);await db.saveCompanionSnapshot(c.id,current,'手动恢复前');
   await changeCompanionArchive(c.id,target=>{for(const key of Object.keys(target))delete target[key];Object.assign(target,clone(record.archive));});
   await wsRender();showToast('记忆档案已恢复。');
  });
  wsButton(row,'删除这份恢复点',async()=>{
   if(!await siteConfirm('删除这份档案恢复点？','删除恢复点','删除'))return;
   await db.deleteCompanionSnapshot(record.id);await wsRender();
  });
 }
}
