// Public GitHub recovery. The persistent record belongs to one dataset and branch.
let syncGithubDiagnosticClient = null;
const syncGithubBlockWrites = new Map();
const syncGithubScanGenerations = new WeakMap();
function syncGithubScope(config) {
  const {repoId,datasetId,defaultBranch}=config;
  return {backend:'github',account:'github:'+repoId,repoId,datasetId,defaultBranch};
}
function syncGithubRecoveryKey(config) {
  return 'sync-github-recovery:v1:'+config.repoId+':'+config.datasetId+':'+encodeURIComponent(config.defaultBranch);
}
function syncGithubValidRecord(record,config) {
  const scope=syncGithubScope(config);
  if (!record || record.schema!==1 || !Object.keys(scope).every(k=>record.scope?.[k]===scope[k]) ||
      !Number.isSafeInteger(record.generation) || !['blocked','reviewing','verifying','ready'].includes(record.phase)) {
    throw syncGithubError(423,'UnknownFormat');
  }
  return record;
}
// Use only the host's scoped stores. The adapter never receives local store handles.
async function syncGithubReadRecord(config,key) {
  let value;
  await syncGithubStorageV030(config.repoId).reconcile(meta=>{
    const request=meta.get(key);
    request.onsuccess=()=>{value=request.result?.value;};
  });
  return value;
}
async function syncGithubLocalRoles(config) {
  let rows=[];
  await syncGithubStorageV030(config.repoId).reconcile((_meta,roles)=>{
    const request=roles.getAll();
    request.onsuccess=()=>{rows=request.result;};
  });
  return rows;
}
function syncGithubCheckScope(config) {
  const current=syncGithubConfigV030();
  if (!config || !current || syncGithubRecoveryKey(current)!==syncGithubRecoveryKey(config) || !mzMe?.github ||
      mzMe.email!=='github:'+config.repoId) throw syncGithubError(503,'IdentityMismatch');
}
async function syncGithubBarrier(config) {
  syncGithubCheckScope(config);
  const key=syncGithubRecoveryKey(config);
  if (syncGithubBlockWrites.has(key)) await syncGithubBlockWrites.get(key);
  const record=await syncGithubReadRecord(config,key);
  return record==null ? null : syncGithubValidRecord(record,config);
}
async function syncGithubCheckWritable(config) {
  const record=await syncGithubBarrier(config);
  if (record && record.phase!=='ready') throw syncGithubError(423,record.reason);
}
function syncGithubBlock(config,reason,onlyIfAbsent=false) {
  const key=syncGithubRecoveryKey(config);
  const done=syncGithubStorageV030(config.repoId).reconcile(meta=>{
    const read=meta.get(key);
    read.onsuccess=()=>{
      const previous=read.result?.value;
      if (previous) syncGithubValidRecord(previous,config);
      if (previous && (onlyIfAbsent || previous.phase!=='ready')) return;
      meta.put({key,value:{schema:1,scope:syncGithubScope(config),excluded:{},detachedChatRefs:{},results:[],
        ...previous,generation:(previous?.generation||0)+1,phase:'blocked',reason,
        head:previous?.head||null}});
    };
  });
  syncGithubBlockWrites.set(key,done);
  const settled=()=>{if(syncGithubBlockWrites.get(key)===done)syncGithubBlockWrites.delete(key);};
  done.then(settled,settled);
  return done;
}
async function syncGithubKnownV035(config) {
  await mzLoadManifest();
  const known=[], copies=new Map();
  function add(kind,id,seq,confirmed,local,extra={}) {
    if (!id) return;
    known.push({kind,id,seq,confirmed,...extra});
    if (local) {
      const key=kind+'/'+id, rows=copies.get(key)||[];
      if (!rows.some(r=>r.localId===local.localId)) rows.push(local);
      copies.set(key,rows);
    }
  }
  for (const role of await syncGithubLocalRoles(config)) {
    const link=await syncGithubReadRecord(config,mzCardKey(role.id))||{};
    const local={localId:role.id,title:role.displayName||role.name||role.id,subtype:'role'};
    const source=role.cloudSource?.scope==='github:'+config.repoId?role.cloudSource:null;
    const ids=new Set([link.remoteId,link.sourceId,source?.id].filter(Boolean));
    for (const id of ids) {
      add('cards',id,Math.max(id===link.remoteId?link.rev||0:0,id===link.sourceId?link.sourceRev||0:0,
        id===source?.id?source.rev||0:0),true,local);
      const appearance=await privateAppearanceIdV027(id);
      add('cards',appearance,0,false,privateAppearanceBodyV027(role,id)?{...local,subtype:'appearance'}:null,{parentCardId:id});
    }
    add('cards',link.pendingId,0,false,local);
  }
  for (const row of cloudStubRowsV029(await syncGithubReadRecord(config,cloudStubKeyV029('github:'+config.repoId)))) {
    add('cards',row.remoteId,row.rev,true,null);
  }
  for (const [kind,entries] of [['chats',mzManifest.chats],['companion',mzManifest.companions]]) {
    for (const [id,entry] of Object.entries(entries||{})) {
      // The existing host exposes no stored-chat reader. An open, fully loaded
      // conversation is positive local evidence; a manifest link alone is not.
      const value=kind==='chats'?(currentChat?.id===entry.localId && !isDraft(currentChat)?currentChat:null):
        await syncGithubReadRecord(config,'companion:'+entry.localId);
      const complete=kind==='chats'?Array.isArray(value?.messages):!!value;
      const local=complete?{localId:entry.localId,title:value.title||entry.localId,subtype:kind==='chats'?'chat':'archive'}:
        kind==='chats' && entry.localId?{localId:entry.localId,title:entry.localId,subtype:'unverifiedChat'}:null;
      add(kind,id,entry.rev,entry.rev>0,local);
    }
  }
  return {known,copies};
}
function syncGithubDiagnoseV035(options={}) {
  return mzExclusive(async()=>{
    const config=syncGithubConfigV030();
    if (!config || !mzMe?.github || mzMe.email!=='github:'+config.repoId) throw syncGithubError(503,'IdentityMismatch');
    let barrier=await syncGithubBarrier(config);
    if (!barrier) {
      const status=syncGithubStatusV030();
      if (status.state!=='readonly' || !status.reason) throw syncGithubError();
      await syncGithubBlock(config,status.reason,true);
      barrier=await syncGithubBarrier(config);
    }
    if (!barrier || barrier.phase==='ready') throw syncGithubError();
    if (options.continuation && syncGithubScanGenerations.get(options.continuation)!==barrier.generation)
      throw syncGithubError(423,'IdentityMismatch');
    const adapter=await syncGithubOpen(config,true);
    const {known,copies}=await syncGithubKnownV035(config);
    const priorHeads=[mzManifest.cursor,mzManifest.companionCursor].filter(v=>/^gh1:[a-f0-9]{40}$/.test(v)).map(v=>v.slice(4));
    const result=await adapter.diagnose({expected:config,known,priorHeads,signal:options.signal,
      maxGets:options.maxGets,continuation:options.continuation});
    syncGithubCheckScope(config);
    if (result.continuation) syncGithubScanGenerations.set(result.continuation,barrier.generation);
    if (result.head && !result.cancelled && !result.continuation) {
      const key=syncGithubRecoveryKey(config);
      await syncGithubStorageV030(config.repoId).reconcile(meta=>{
        const read=meta.get(key);
        read.onsuccess=()=>{
          const current=read.result?.value;
          if (!current || syncGithubValidRecord(current,config).phase==='ready' ||
              current.generation!==barrier.generation || current.head===result.head) return;
          meta.put({key,value:{...current,head:result.head,generation:current.generation+1}});
        };
      });
    }
    const unresolvedHistory=barrier.reason==='HistoryRewritten' && result.complete;
    return {...result,...(unresolvedHistory?{complete:false,coverage:'partial',reason:'HistoryRewritten'}:{}),
      barrierReason:barrier.reason,issues:result.issues.map(i=>({...i,copies:copies.get(i.kind+'/'+i.id)||[]}))};
  });
}
