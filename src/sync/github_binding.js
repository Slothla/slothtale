// Public client only. Keep the token inside the application IIFE.
const syncGithubConfigKey = 'mizuki.sync.github';
let syncGithubAdapter = null, syncGithubToken = '';
let syncGithubOnlineTimer;
let syncGithubState = {state:'unbound',reason:null,retryAt:null};
function syncGithubError(status = 503, reason = 'BindingUnavailable') {
  return Object.assign(Error(syncText('GitHub 同步暂不可用。')),{status,code:status===423?'ReadOnly':'BindingUnavailable',reason});
}
function syncGithubReject() { throw syncGithubError(); }
async function syncGithubRejectAsync() { throw syncGithubError(); }
const syncGithubUnavailable = Object.freeze({id:'github',list:syncGithubRejectAsync,get:syncGithubRejectAsync,
  put:syncGithubRejectAsync,remove:syncGithubRejectAsync,ensureDataset:syncGithubRejectAsync,
  beginPass:syncGithubReject,endPass:syncGithubReject,info:syncGithubReject});
function syncGithubValidateConfig(config) {
  if (!config) return null;
  const {owner,repo,repoId,defaultBranch,datasetId} = config;
  const segment = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]+$/.test(value) && !['.','..'].includes(value);
  if (!segment(owner) || !segment(repo) || !Number.isSafeInteger(repoId) || repoId < 1 ||
      typeof datasetId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(datasetId) ||
      typeof defaultBranch !== 'string' || /[\s\x00-\x1f\x7f]/.test(defaultBranch) ||
      defaultBranch.split('/').some(s => !s || s === '.' || s === '..')) return null;
  return {owner,repo,repoId,defaultBranch,datasetId};
}
function syncGithubConfigV030() {
  try { return syncGithubValidateConfig(JSON.parse(localStorage.getItem(syncGithubConfigKey))); }
  catch { return null; }
}
function syncGithubBeforeBootstrapV030() {
  if (!document.querySelector('meta[name="mizuki-site"]')) {
    const config = syncGithubConfigV030();
    if (config) {
      mzMe = {email:'github:'+config.repoId,admin:false,features:[],github:true};
      syncGithubState = {state:'starting',reason:null,retryAt:null};
    }
  }
  return true;
}
function syncGithubStatusV030() {
  const info = syncGithubAdapter?.info();
  if (syncGithubState.state==='readonly') return {...syncGithubState};
  if (info?.readOnly) return {state:'readonly',reason:info.readOnly,retryAt:null};
  if (mzMe?.github && !navigator.onLine &&
      syncGithubState.state !== 'readonly' && syncGithubState.state !== 'unbound') {
    return {state:'paused',reason:'NetworkError',retryAt:null};
  }
  if (info?.pausedUntil > Date.now()) return {state:'paused',reason:'RateLimited',retryAt:info.pausedUntil};
  return {...syncGithubState};
}
function syncGithubFailure(error, config) {
  const known = ['UnknownFormat','MissingDescriptor','HistoryRewritten','ForkedObject','MissingToken',
    'MissingDataset','EmptyRepo','NotPrivate','Unavailable','IdentityMismatch','BindingUnavailable','RefRejected'];
  const reason = known.includes(error?.reason) ? error.reason : known.includes(error?.code) ? error.code :
    ({401:'Unauthorized',403:'Forbidden',429:'RateLimited'})[error?.status] ||
    (!error?.status ? 'NetworkError' : error.status >= 500 ? 'ServiceUnavailable' : 'BindingUnavailable');
  if (config && error?.status===423) return syncGithubBlock(config,reason);
  return {state:error?.status===423?'readonly':'paused',reason,retryAt:error?.retryAt||null};
}
const syncGithubCooldowns=new Map();
const syncGithubRebuildMode=Symbol('confirmed rebuild');
function syncGithubCreate(config, token, mode) {
  const bound=config.repoId ? config:null;
  let cooldown;
  if (bound) {
    const key=syncGithubRecoveryKey(bound);
    if (!syncGithubCooldowns.has(key)) syncGithubCooldowns.set(key,{until:0,backoff:60000});
    cooldown=syncGithubCooldowns.get(key);
  }
  return createGithubAdapterV030({cooldown,beforeWrite:async()=>{
    if (mode===syncGithubRebuildMode) throw syncGithubError(423,'BindingUnavailable');
    const current=syncGithubConfigV030();
    if (bound) await syncGithubCheckWritable(bound);
    else if (current && current.owner===config.owner && current.repo===config.repo) await syncGithubCheckWritable(current);
  },onReadOnly:bound && mode!==syncGithubRebuildMode?e=>syncGithubFailure(e,bound):undefined,owner:config.owner,repo:config.repo,token,fetch:window.fetch.bind(window),
    now:Date.now,sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms)),serialize:syncSerializeV030});
}
async function syncGithubOpen(config,mode) {
  const diagnostic=mode===true, rebuild=mode===syncGithubRebuildMode;
  if (!config || !mzMe?.github || mzMe.email !== 'github:'+config.repoId) throw syncGithubError();
  if (rebuild) syncGithubCheckScope(config);
  else if (!diagnostic) await syncGithubCheckWritable(config);
  const token = await syncGithubStorageV030(config.repoId).read().catch(()=>{ throw syncGithubError(); });
  if (!token) throw syncGithubError(503,'MissingToken');
  syncGithubToken = token;
  const key=syncGithubRecoveryKey(config);
  let adapter;
  if (rebuild) {
    adapter=syncGithubCreate(config,token,mode);
  } else {
    if ((!diagnostic && !(syncGithubDiagnosticClient?.adapter.info?.()?.pausedUntil>Date.now())) ||
      !syncGithubDiagnosticClient || syncGithubDiagnosticClient.key!==key || syncGithubDiagnosticClient.token!==token) {
      syncGithubDiagnosticClient={key,token,adapter:syncGithubCreate(config,token)};
    }
    adapter=syncGithubDiagnosticClient.adapter;
    if (diagnostic) return adapter;
  }
  const remote = await adapter.ensureDataset({create:false});
  if (remote.repoId !== config.repoId || remote.defaultBranch !== config.defaultBranch) throw syncGithubError(503,'IdentityMismatch');
  if (remote.datasetId !== config.datasetId) {
    const failure=syncGithubError(423,'UnknownFormat');
    if (!rebuild) await syncGithubFailure(failure,config);
    throw failure;
  }
  return adapter;
}
function syncGithubCanRetry() {
  return syncGithubState.state === 'paused' &&
    ['NetworkError','ServiceUnavailable','RateLimited'].includes(syncGithubState.reason);
}
let syncGithubOpening = null;
function syncGithubConnect() {
  if (syncGithubOpening) return syncGithubOpening;
  const config = syncGithubConfigV030(), before = syncGithubState;
  const current = () => before === syncGithubState && mzMe?.github &&
    JSON.stringify(config) === JSON.stringify(syncGithubConfigV030());
  syncGithubOpening = syncGithubOpen(config).then(adapter => {
    if (!current()) return false;
    syncGithubAdapter = adapter;
    syncGithubState = {state:'ready',reason:null,retryAt:null};
    return true;
  }, error => {
    if (current()) syncGithubState = syncGithubFailure(error);
    return false;
  }).finally(()=>{ syncGithubOpening = null; });
  return syncGithubOpening;
}
async function syncGithubStartV030() {
  if (!mzMe?.github) return;
  try {
    mzPrefs = JSON.parse(localStorage.getItem('mizuki.site.'+mzMe.email)||'{}');
    await mzInitCards();
    await mzLoadManifest();
    if (!syncGithubConfigV030()) return;
    if (await syncGithubConnect()) await mzStartSync();
    else {
      if (!syncGithubConfigV030()) return;
      if (syncGithubCanRetry()) window.addEventListener('online',syncGithubOnline,{once:true});
      mzReport();
    }
    renderList();renderCharacters();
    if (typeof wsReady !== 'undefined' && wsReady && ['chats','characters','settings'].includes(wsPage)) await wsRender();
  } catch (error) {
    if (!syncGithubConfigV030()) return;
    syncGithubState = {state:'paused',reason:'BindingUnavailable',retryAt:null};
    mzReport();
  }
}
function syncGithubOnline() {
  if (!mzMe?.github || syncGithubAdapter || !syncGithubCanRetry()) return;
  const delay = syncGithubState.retryAt - Date.now();
  if (delay > 0) {
    clearTimeout(syncGithubOnlineTimer);
    syncGithubOnlineTimer = setTimeout(syncGithubOnline,delay);
    return;
  }
  return syncGithubStartV030();
}
function syncGithubCheckSite() {
  if (document.querySelector('meta[name="mizuki-site"]')) throw syncGithubError();
}
function syncGithubBindV030({owner,repo,token,create=false}) {
  return mzExclusive(async () => {
    syncGithubCheckSite();
    try {
      const remote = await syncGithubCreate({owner,repo},token).ensureDataset({create});
      const config = syncGithubValidateConfig({owner,repo,...remote});
      if (!config) throw syncGithubError(503,'IdentityMismatch');
      const storage = syncGithubStorageV030(remote.repoId), previous = await storage.read();
      await storage.save(token);
      try { localStorage.setItem(syncGithubConfigKey,JSON.stringify(config)); }
      catch (error) { await (previous ? storage.save(previous) : storage.forget()); throw error; }
    } catch (error) {
      const safe = syncGithubFailure(error);
      throw syncGithubError(error?.status || 503,safe.reason);
    }
    location.reload();
  });
}
function syncGithubUnbindV030({forgetToken=false}={}) {
  return mzExclusive(async () => {
    syncGithubCheckSite();
    const config = syncGithubConfigV030();
    if (forgetToken && config) {
      const storage = syncGithubStorageV030(config.repoId), previous = await storage.read();
      await storage.forget();
      try { localStorage.removeItem(syncGithubConfigKey); }
      catch (error) { if (previous) await storage.save(previous); throw syncGithubError(); }
    } else localStorage.removeItem(syncGithubConfigKey);
    syncGithubToken = '';
    syncGithubAdapter = null;
    clearTimeout(syncGithubOnlineTimer);
    window.removeEventListener('online',syncGithubOnline);
    syncGithubState = {state:'unbound',reason:null,retryAt:null};
    location.reload();
  });
}
function syncGithubRebuildV030(config=syncGithubConfigV030(),liveCards=[]) {
  return mzExclusive(async () => {
    syncGithubCheckSite();
    try {
      const barrier=await syncGithubBarrier(config);
      const active=barrier && barrier.phase!=='ready';
      const status=syncGithubStatusV030();
      if (!active && (barrier || status.state!=='readonly')) throw syncGithubError();
      if (active) syncGithubState={state:'readonly',reason:barrier.reason,retryAt:null};
      const fresh=await syncGithubOpen(config,syncGithubRebuildMode);
      const plans=[];
      fresh.beginPass();
      try {
        for (const kind of ['cards','chats','companion']) await fresh.list(kind);
        for(const {localId,remoteId} of liveCards){
          syncGithubCheckScope(config);
          let role,link;
          await syncGithubStorageV030(config.repoId).reconcile((meta,roles)=>{
            const local=roles.get(localId),association=meta.get(mzCardKey(localId));
            local.onsuccess=()=>{role=local.result;};
            association.onsuccess=()=>{link=association.result?.value;};
          });
          const row=await fresh.get('cards',remoteId);
          const scope={...syncGithubScope(config),remoteId};
          cardOwnedRowV035(row,scope);
          if(!role||role.roleArchived||link?.localOnly||link?.remoteId!==remoteId)throw syncGithubError(423,'IdentityMismatch');
          const state=link.cardSyncV035;
          if(state&&!cardValidStateV035(state,scope))throw syncGithubError(423,'IdentityMismatch');
          const plan=await cardPlanV035(role,row.body,state?.basis,row.visibility);
          plans.push({localId,remoteId,scope,expectedLink:link,before:role,row,plan});
        }
      } finally { fresh.endPass(); }
      const current=await syncGithubBarrier(config);
      if (barrier?.generation!==current?.generation || barrier?.phase!==current?.phase)
        throw syncGithubError(423,'IdentityMismatch');
      return {state:'readonly',reason:active?barrier.reason:status.reason,verified:true,...(plans.length?{plans}:{})};
    } catch (error) {
      return {...syncGithubFailure(error),state:'readonly',verified:false};
    }
  });
}
// Local companion archives are normally discovered again through their card.
// Drop only such unacknowledged links after an explicit detach; a remote row may relink them.
const syncGithubPreviousCommit = mzCommit;
mzCommit = async function(next,...args) {
  if (mzMe?.github && next.githubLocalCompanions?.length) {
    let removed = false;
    next.githubLocalCompanions = next.githubLocalCompanions.filter(id=>{
      const entry = next.companions?.[id];
      if (entry?.rev >= 1) return false;
      if (entry && !entry.rev && !entry.remotePending) {
        mzCompanionDirty.delete(entry.localId);
        delete next.companions[id];
        removed = true;
      }
      return true;
    });
    if (removed && !args[0]?.length && JSON.stringify(next) === JSON.stringify(mzManifest)) return;
  }
  return syncGithubPreviousCommit(next,...args);
};
SlothCloud.syncSensitiveValues = () => syncGithubToken ? [syncGithubToken] : [];
// mzSync queues mzPass inside mzExclusive. Open before joining that queue.
const syncGithubPreviousSync = mzSync;
mzSync = function(...args) {
  if (mzMe?.github && !navigator.onLine) return Promise.resolve();
  if (!mzMe?.github || !uiReady || syncGithubAdapter || !syncGithubCanRetry() ||
      syncGithubState.retryAt > Date.now()) return syncGithubPreviousSync(...args);
  return syncGithubConnect().then(opened=>{
    if (opened && !mzSyncStarted) return mzStartSync();
    return syncGithubPreviousSync(...args);
  });
};
const syncGithubPreviousPass = mzPass;
mzPass = async function(...args) {
  if (mzMe?.github && !syncGithubAdapter) throw Object.assign(syncGithubError(),{defer:true});
  const adapter = syncAdapterV030();
  adapter.beginPass?.();
  try {
    if (mzMe?.github) await syncGithubCheckWritable(syncGithubConfigV030());
    const result = await syncGithubPreviousPass(...args);
    if (mzMe?.github && navigator.onLine) syncGithubState = {state:'ready',reason:null,retryAt:null};
    return result;
  } catch (error) {
    if (mzMe?.github && !error.defer && !error.localValidation && ![413,422].includes(error.status)) {
      if (error.status===423) await syncGithubFailure(error,syncGithubConfigV030());
      syncGithubState = syncGithubFailure(error);
      if (error.status === 401 || (error.status === 403 && syncGithubState.reason !== 'RefRejected')) {
        syncGithubAdapter = null;
      }
    }
    throw error;
  } finally { adapter.endPass?.(); }
};
