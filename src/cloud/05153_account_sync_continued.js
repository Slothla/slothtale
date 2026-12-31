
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
  if (!navigator.onLine) return t('离线');
  if (mzRunning) return t('同步中');
  if(mzCompanionBlocked.size)return t('记忆档案未同步');
  return mzMaybeDirty || mzLastError ? t('未同步') : t('已同步');
}
function mzReport() { window.dispatchEvent(new Event('mizuki-sync-status'));if(uiReady)renderCloudCapacity();mzRenderCompanionSyncStatus(); }
function mzSchedule(delay = 2200) {
  clearTimeout(mzTimer);
  mzTimer = setTimeout(()=>{ mzSync().catch(()=>{}); }, delay);
}
function noteSiteChatSave(id) {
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
  return prepareCloudChat(chat,remoteId,cardRef).body;
}
async function mzSetCloud(chat,options) {
  if(chat.group||isDraft(chat))return;
  await mzExclusive(async()=>{
    await mzLoadManifest();
    if (mzChatCloud(chat.id)) return;
    let characterRef;
    try { characterRef = await mzEnsureCard(chat.characterId,options); }
    catch (error) {
      if (error.code !== 'CARD_TOO_LARGE') throw error;
      showToast(error.message,true);
      return;
    }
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
    if (!copy || !Array.isArray(copy.messages)) throw new Error(t('本机尚未保存完整对话，请同步后重试。'));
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
  const error = new Error(t('本机编辑正在保存。'));
  error.defer = true;
  throw error;
}
async function mzApplyRemote(row) {
  const old = mzManifest.chats[row.id];
  if (old && old.rev >= row.rev) return;
  const listedRemoved = !!(row.deleted || row.withdrawn);
  if (listedRemoved && !old) return;
  const remote = listedRemoved ? row : await syncAdapterV030().get('chats', row.id);
  const removed = !!(remote.deleted || remote.withdrawn);
  if (removed && !old) return;
  const characterId = removed ? null : await cloudChatRoleIdV029(remote.characterRef,old);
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
      branch.title = (branch.title || MizukiStore.untitledChat) + '（另一台设备的分支）';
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
      replacement = mzCompanionChatReferences(restoreDeviceAttachmentImages({...remote.body, id:localId, characterId},local),'download');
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
    if (branch) showToast(t('另一台设备上有新内容，你在这台设备上的修改已另存为分支。'));
  } finally { operationBusy = false; app.inert = priorInert; updateButtons(); }
}
async function mzPushOne(id) {
  const entry = mzManifest.chats[id];
  if (!entry) return;
  let chat = await db.getChat(entry.localId);
  if (!chat) throw new Error(t('本机缺少对话副本，请从备份恢复。'));
  const removing = chat.archivedAt || entry.withdrawing;
  if(!removing)chat=await ensureAttachmentThumbs(chat,false);
  const {body,size,omitted}=prepareCloudChat(chat,id,entry.characterRef);
  if(!removing&&currentChat?.id===chat.id)renderCloudCapacity(size);
  if(!removing&&size>cloudChatObjectLimit){
    cloudBlockedChats.add(id);return;
  }
  cloudBlockedChats.delete(id);
  const digest = await mzDigest(body);
  if (!removing && digest === entry.digest) return;
  if (mzBusy()) mzRetryLater();
  try {
    if (removing) {
      // An unacknowledged first PUT may have actually succeeded. Check for
      // a server revision before dropping a queued create.
      if (!entry.rev) {
        const row = (await syncAdapterV030().list('chats')).rows.find(item=>item.id === id);
        if (row) { await mzApplyRemote(row); return; }
      } else {
        await syncAdapterV030().remove('chats',id,{baseRev:entry.rev, withdrawn:!!entry.withdrawing});
      }
      const next = clone(mzManifest);
      delete next.chats[id];
      await mzCommit(next);
      renderList();
      return;
    }
    const meta = (await db.listChats({includeDeleted:true})).find(c=>c.id === chat.id);
    if (mzBusy()) mzRetryLater();
    const saved = await syncAdapterV030().put('chats',id,{baseRev:entry.rev,characterRef:entry.characterRef,
      title:chat.title || MizukiStore.untitledChat,preview:meta?.preview || '',body});
    const next = clone(mzManifest);
    next.chats[id] = {...entry,rev:saved.rev,digest,thumbsOmitted:omitted};
    await mzCommit(next);
  } catch (error) {
    if (error.status !== 409) throw error;
    const row = (await syncAdapterV030().list('chats')).rows.find(item=>item.id === id);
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
  const {rows, cursor: latest} = await syncAdapterV030().list('chats', cursor);
  for (const row of rows) await mzApplyRemote(row);
  if (latest !== cursor) { const next = clone(mzManifest); next.cursor = latest; await mzCommit(next); }
  let failed;
  for (const id of Object.keys(mzManifest.chats)) {
    try { await mzPushOne(id); }
    catch (error) {
      if (error.defer || !navigator.onLine || (!error.status && !error.localValidation) || error.status === 401 || error.status === 403) throw error;
      failed ||= error;
    }
  }
  try{
    const cards=[...mzCards.values()].some(link=>link.remoteId)?await ownedAppearanceDirectoryV027():null;
    try{await pullCompanionRoleFields(cards);}catch(error){failed??=error;}
    await syncLinkedAppearancesV027(cards);
  }catch(error){failed??=error;}
  if(mzPrefs.syncPersonas&&state.settings.personaProfiles)try{await syncPersonaProfiles();}catch(error){failed??=error;}
  try{await mzCompanionPass();}catch(error){failed??=error;}
  if (failed) throw failed;
  // An edit during a slow request or a branch created by a 409 needs
  // another pass even if the original debounce timer has already fired.
  if (mzMaybeDirty || Object.entries(mzManifest.chats).some(([id,entry])=>!entry.rev&&!cloudBlockedChats.has(id))) {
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
      const message = error.message || (mzMe?.github?t('云端暂时无法连接'):t('小站暂时无法连接'));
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
