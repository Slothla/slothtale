const cardEqualV035=(a,b)=>RoleFieldsC1.stable(a)===RoleFieldsC1.stable(b);
 const cardNotice=typeof t==='function'?t:(key,values)=>key.replace(/\{(\w+)\}/g,(_,k)=>values[k]);

// 存储值与旧备份共用，只在显示时翻译。
const CloudRoleSource=Object.freeze({
 cloudUpdate:'云端更新',cloudImport:'云端导入',privateFields:'私人卡字段更新',
 localSnapshot:'更新前本地快照',pendingReview:'本机保护，待核对'
});
async function cardHashV035(value){
 const bytes=new TextEncoder().encode(RoleFieldsC1.stable(value));
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
function cardScopeV035(remoteId){
 const account=cloudAccountV029();cloudAssertAccountV029(account);
 if(mzMe.github){
  const config=syncGithubConfigV030();
  if(!config||account!=='github:'+config.repoId)throw appError(cardNotice('绑定身份已变化，请重新核对。'));
  return {...syncGithubScope(config),remoteId};
 }
 return {backend:'cloudflare',account,remoteId};
}
// Capture durable associations even when this device is signed out.
function cardLifecycleBindingsV035(meta,id){
 return new Promise((resolve,reject)=>{
  const links=[],prefix='site-card:',suffix=':'+id;
  const scan=meta.openCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'));
  scan.onerror=()=>reject(scan.error);
  scan.onsuccess=()=>{
   const cur=scan.result;if(!cur){resolve(links);return;}
   if(cur.key.endsWith(suffix)){
    const account=cur.key.slice(prefix.length,-suffix.length),link=cur.value.value;
    const remoteId=link?.remoteId||link?.pendingId||link?.sourceId;
    if(account&&remoteId&&!link.localOnly){
     const scope=link.cardSyncV035?.scope;
     links.push(scope?.remoteId===remoteId&&scope.account===account?scope:
      {backend:account.startsWith('github:')?'unverified':'cloudflare',account,remoteId});
    }
   }
   cur.continue();
  };
 });
}
function cardDeletionScopeMatchesV035(entry,scope){
 return entry.scope?cardEqualV035(entry.scope,scope):scope.backend==='cloudflare';
}
const cardDeletionJournalV035=account=>'cloudCardDeletionV028:'+account;
function cardLifecycleCheckV035(id,scope,restoring=null,finish=false){
 return {journal:scope?.account?cardDeletionJournalV035(scope.account):null,finish,check(life,journal){
  if(restoring){
   if(!life||life.localId!==id||life.schema!==1||life.state!=='restore-check'||!restoring.token||
      life.token!==restoring.token||life.bindings.length!==1||!cardEqualV035(life.bindings[0],scope))
    throw appError(cardNotice('恢复记录已改变，请重新核对。'));
  }else if(life)throw appError(cardNotice('本机角色已归档或正在恢复核对。'));
  if(scope?.remoteId&&journal?.entries?.some(e=>e.id===scope.remoteId))throw appError(cardNotice('云端删除结果待核对。'));
 }};
}
// Serialize the final check and request dispatch with the archive transaction.
async function cardDispatchV035(id,scope,channel,send){
 const submit=async()=>{
  if(await cardChannelBlockedV035(id,scope.remoteId,channel))throw appError(cardNotice('角色已归档或等待核对。'));
  cardCheckScopeV035(scope);
  return {response:send()};
 };
 const dispatch=globalThis.navigator?.locks?await withRoleLifecycleV035(id,submit):await submit();
 return dispatch.response;
}
async function cardChannelBlockedV035(id,remoteId='',channel='card'){
 const account=cloudAccountV029();
 if(!account)return true;
 const [role,life,link,journal]=await Promise.all([id&&db.getCharacter(id),id&&db.getMeta('role-lifecycle:v035:'+id),
  id&&db.getMeta(mzCardKey(id)),db.getMeta(cardDeletionJournalV035(account))]);
 if(account!==cloudAccountV029()||role?.roleArchived||life||link?.localOnly)return true;
 if(channel==='companion'&&remoteId&&link?.companionLocalOnlyV035===remoteId)return true;
 const bound=link?.remoteId||link?.pendingId;
 if(remoteId&&link?.deletedRemoteV035?.remoteId===remoteId)return true;
 if(channel==='companion'&&remoteId&&bound&&bound!==remoteId)return true;
 const target=remoteId||bound;
 return !!target&&!!journal?.entries?.some(e=>e.id===target);
}
// Shared send leases do not block archive. A negative read is conclusive only when
// no local sender can still deliver that reservation. Recheck the intent on dispatch.
function cardFlightLeaseV035(id,scope,reading,task){
 const locks=globalThis.navigator?.locks;
 if(!locks)return reading?Promise.resolve(null):task();
 return locks.request('card-flight:v035:'+JSON.stringify([id,scope.account,scope.remoteId]),
  {mode:reading?'exclusive':'shared',ifAvailable:reading},lock=>lock?task():null);
}
async function cardRestoreFlightV035(id,scope,link,record){
 return cardFlightLeaseV035(id,scope,true,async()=>{
  const flight=link.cardSyncV035.inFlight;
  if(!cardValidStateV035(link.cardSyncV035,scope)||!flight.intentId||flight.remoteId!==scope.remoteId)return null;
  const result=await cardReadIntentV035(id,scope,link,record);
  if(result.confirmed)return result;
  if(!result.missing)return null;
  const first=flight.kind==='create'&&!link.remoteId&&link.pendingId===scope.remoteId&&!result.row;
  const update=flight.kind==='update'&&link.remoteId===scope.remoteId&&result.row;
  if(!first&&!update)return null;
  await cardLinkV035(id,scope,(_,fresh)=>{
   if(!cardEqualV035(link,fresh))throw appError(cardNotice('发送记录已改变。'));
   if(!first)return {...fresh,cardSyncV035:{...fresh.cardSyncV035,inFlight:null}};
   const next={...fresh,pendingId:null,manualFirstV035:true};delete next.cardSyncV035;return next;
  },null,record,first);
  return {row:result.row,manualFirst:first};
 });
}
const cardLifecycleJobsV035=new Map();
async function cardResumeLifecycleV035(record){
 if(!record||record.state!=='restore-check'||record.bindings?.length!==1||!navigator.onLine)return false;
 const {localId:id,token}=record,scope=record.bindings[0];
 if(cardLifecycleJobsV035.has(token))return cardLifecycleJobsV035.get(token);
 const job=(async()=>{
  cardCheckScopeV035(scope);
  const remoteId=scope.remoteId,key=mzCardKey(id);
  let link=await db.getMeta(key);
  const verifiedUnlink=link?.deletedRemoteV035&&cardEqualV035(link.deletedRemoteV035,scope)&&!link.remoteId&&!link.pendingId;
  if(!link||link.localOnly||!verifiedUnlink&&(link.remoteId||link.pendingId||link.sourceId)!==remoteId)return false;
  await cardLinkV035(id,scope,(_,fresh)=>{
   if(!cardEqualV035(fresh,link))throw appError(cardNotice('角色关联已改变。'));
  },null,record);
  const sourceOnly=!link.remoteId&&!link.pendingId&&link.sourceId===remoteId;
  let row;
  try{row=await syncAdapterV030().get('cards',remoteId);}
  catch(error){
   if(error.status!==404)throw error;
   if(verifiedUnlink){
    await cardLinkV035(id,scope,(_,fresh)=>{
     if(!cardEqualV035(link,fresh))throw appError(cardNotice('角色关联已改变。'));
    },null,record,true);return true;
   }
   if(link.cardSyncV035?.inFlight?.kind!=='create')return false;
   const result=await cardRestoreFlightV035(id,scope,link,record);
   if(result?.manualFirst)return true;
   if(!result?.confirmed)return false;
   row=result.row;link=await db.getMeta(key);
  }
  cardCheckScopeV035(scope);
  if(!row||row.id!==remoteId||(row.owner&&row.owner!==scope.account&&!(sourceOnly&&row.visibility==='public'))||!Number.isSafeInteger(row.rev)||row.rev<1||
     row.rev<Math.max(link.rev||0,link.sourceRev||0,link.cardSyncV035?.basis?.rev||0))return false;
  if(row.deleted===true||row.deleted===1){
   await cardLinkV035(id,scope,(_,fresh)=>{
    if(!cardEqualV035(link,fresh))throw appError(cardNotice('角色关联已改变。'));
    const next={...link,...(verifiedUnlink?{}:{localOnly:true}),remoteId:null,pendingId:null,rev:0,visibility:null};
    delete next.cardSyncV035;delete next.fieldRev;
    if(next.sourceId===remoteId){delete next.sourceId;delete next.sourceRev;}
    return next;
   },role=>{if(role.cloudSource?.id!==remoteId)return false;delete role.cloudSource;return true;},record,true);
   return true;
  }
  if(verifiedUnlink)return false;
  if(sourceOnly){
   const before=await db.getCharacter(id),source=before?.cloudSource;
   if(!source||source.id!==remoteId||!cloudSourceInScopeV030(source)||!row.body||!['private','public'].includes(row.visibility))return false;
   const basis=source.hashes?.complete&&cardEqualV035(source.hashes.scope,scope)?cloudSourceBasisV035(source):null;
   const plan=await cloudMergePlanV024(before,row.body,row.visibility,basis);
   if(plan.conflicts.length)return false;
   const next=clone(before);
   cardApplyItemsV035(next,plan.uploads,'L');cardApplyItemsV035(next,plan.changes,'R');
   RoleFieldsC1.reconcile(before,next,true);RoleFieldsC1.rename(before,next);
   cardAdoptCompanionStampsV035(next,plan.changes,row.body);
   if(plan.changes.some(item=>item.path[0]==='photoAppearance')&&row.body.photoReferenceStamp)
    next.photoReferenceStamp=row.body.photoReferenceStamp;
   const agreed=cardBasisV035(row.rev,plan.fields,basis);
   next.cloudSource={...source,rev:row.rev,hashes:{...plan.hashes,scope,mirrors:agreed.mirrors||{}}};
   const saved=await cardReceiveC1({id,before,candidate:next,remoteId,patch:{sourceId:remoteId,sourceRev:row.rev},
    scope,account:scope.account,expectedLink:link,source:CloudRoleSource.cloudUpdate,originalRole:row.body,planned:true,restoring:record,
    verifyRemote:()=>cardVerifyRowV035(row,scope)});
   await cardLinkV035(id,scope,(role,fresh)=>{
    if(!cardEqualV035(role,saved)||fresh.sourceId!==remoteId||fresh.sourceRev!==row.rev)throw appError(cardNotice('来源已改变。'));
   },null,record,true);
   return true;
  }
  cardOwnedRowV035(row,scope);
  if(link.cardSyncV035?.inFlight){
   const result=await cardRestoreFlightV035(id,scope,link,record);
   if(!result?.row)return false;
   row=result.row;
   link=await db.getMeta(key);
  }
  if(link.remoteId!==remoteId)return false;
  const before=await db.getCharacter(id);
  await mzLoadManifest();
  const persisted=await db.getMeta(mzManifestKey);cardCheckScopeV035(scope);
  if(persisted)mzManifest=persisted;
  const manifestEntry=mzManifest?.companions?.[remoteId];
  let archiveDeleted=false,archiveRow=null;
  if(before?.mode==='companion'||manifestEntry){
   const directory=await syncAdapterV030().list('companion');
   if(!Array.isArray(directory?.rows))return false;
   const entry=directory.rows.find(e=>e.id===remoteId);
   if(entry&&(entry.owner&&entry.owner!==scope.account||!Number.isSafeInteger(entry.rev)||entry.rev<1||entry.rev<(manifestEntry?.rev||0)))return false;
   archiveDeleted=entry?.deleted===true||entry?.deleted===1;archiveRow=entry;
   if(manifestEntry?.deleting&&!archiveDeleted)return false;
  }
  await cardPrepareOwnedV035(id,scope,before,link,row,record);
  await cardVerifyRowV035(row,scope);
  // A verified directory tombstone settles only this object's legacy deletion flag.
  const related=archiveDeleted?{key:mzManifestKey,update(manifest){
   const entry=manifest?.companions?.[remoteId];
   if(!entry)return false;
   if(entry.localId!==id||entry.rev>archiveRow.rev)throw appError(cardNotice('档案关联已改变，请重新核对。'));
   if(!entry.deleting)return false;
   entry.deleting=false;return true;
  }}:null;
  await cardLinkV035(id,scope,(_,fresh)=>{
   if(fresh.remoteId!==remoteId||fresh.cardSyncV035?.basis?.rev!==row.rev||fresh.cardSyncV035.pending||fresh.cardSyncV035.inFlight)
    throw appError(cardNotice('内容尚待核对。'));
   return archiveDeleted?{...fresh,companionLocalOnlyV035:remoteId}:fresh;
  },null,record,true,related);
  if(related&&mzManifestKey===related.key){
   const entry=mzManifest?.companions?.[remoteId];
   if(entry?.localId===id&&entry.rev<=archiveRow.rev)entry.deleting=false;
   const blocked=mzCompanionBlocked.get(id);
   if(blocked?.code==='pendingDeletion'||blocked===legacyArchiveDeletionV035)mzCompanionBlocked.delete(id);
  }
  // The directory cursor may already have passed this row while the role was archived.
  if(archiveRow&&!archiveDeleted)await mzCompanionApplyRemote(archiveRow);
  return true;
 })().catch(()=>false);
 cardLifecycleJobsV035.set(token,job);
 try{return await job;}finally{cardLifecycleJobsV035.delete(token);}
}
function cardStateV035(scope){return {schema:1,projectionVersion:1,scope,basis:null,pending:null,inFlight:null};}
function cardValidStateV035(state,scope){
 return state?.schema===1&&state.projectionVersion===1&&cardEqualV035(state.scope,scope);
}
function cardCheckScopeV035(scope){
 if(!cardEqualV035(cardScopeV035(scope.remoteId),scope))throw appError(cardNotice('卡片所属身份已改变，请重新核对。'));
}
async function cardLinkV035(id,scope,change,updateSource=null,restoring=null,finish=false,related=null){
 cardCheckScopeV035(scope);
 let barrierKey=null;
 if(scope.backend==='github'){
  if(syncGithubStatusV030().state!=='ready')throw syncGithubError(423,'BindingUnavailable');
  await syncGithubCheckWritable(scope);barrierKey=syncGithubRecoveryKey(scope);
 }
 const key=mzCardKey(id);
 const link=await db.updateCardAssociation(id,key,(role,old,barrier)=>{
  cardCheckScopeV035(scope);
  if(barrier&&scope.backend==='github')syncGithubValidRecord(barrier,scope);
  if(!role||role.roleArchived||old.localOnly||barrier&&barrier.phase!=='ready')
   throw appError(cardNotice('角色已归档、仅本机或处于只读状态。'));
  return change(role,old);
 },barrierKey,updateSource,{...cardLifecycleCheckV035(id,scope,restoring,finish),related});
 cardCheckScopeV035(scope);mzCards.set(id,link);
 return link;
}
// Hash positive content leaves and the presence of structural objects separately.
// Structural markers never carry the settings or grants inside those objects.
function cardCellsV035(role){
 const F=RoleFieldsC1,snap=F.snapshot(role),cells=new Map();
 for(const field of F.entries(role)){
  const path=field.parts,key=JSON.stringify(path);
  cells.set(key,{...field,path,key,cell:F.read(snap,path)});
  for(let n=1;n<path.length;n++){
   const parent=path.slice(0,n),k='object:'+JSON.stringify(parent);
   if(cells.has(k))continue;
   const node=F.read(role,parent);
   const present=node.present&&node.value!==null&&typeof node.value==='object'&&!Array.isArray(node.value);
   cells.set(k,{key:k,path:parent,labelId:field.labelId,label:cardNotice('{field}分组',{field:field.label}),container:true,cell:present?{present:true,value:true}:{present:false}});
  }
 }
 return cells;
}
async function cardFactsV035(cells){
 const cache=new Map();
 return Object.fromEntries(await Promise.all([...cells].map(async([key,{cell}])=>{
  if(!cell.present)return [key,{present:false}];
  const value=RoleFieldsC1.stable(cell.value);
  if(!cache.has(value))cache.set(value,cardHashV035(cell.value));
  return [key,{present:true,hash:await cache.get(value)}];
 })));
}
function cardApplyCellV035(target,item,cell){
 const F=RoleFieldsC1;
 if(!item.container){F.write(target,item.path,cell);return;}
 const old=F.read(target,item.path);
 if(cell.present&&!old.present)F.write(target,item.path,{present:true,value:{}});
 if(!cell.present&&old.present&&old.value&&Object.keys(old.value).length===0)F.write(target,item.path,{present:false});
}
function cardApplyItemsV035(role,items,side){
 const members=items.flatMap(item=>item.members||[item]);
 for(const f of members.filter(f=>!f.container))cardApplyCellV035(role,f,f[side]);
 for(const f of members.filter(f=>f.container).sort((a,b)=>b.path.length-a.path.length))cardApplyCellV035(role,f,f[side]);
}
async function cardPlanV035(local,remote,basis,visibility,groupMirrors=true){
 const F=RoleFieldsC1,lc=cardCellsV035(local),rc=cardCellsV035(remote);
 const [left,right]=await Promise.all([cardFactsV035(lc),cardFactsV035(rc)]);
 const absent={present:false},nodes=new Map(),groups=new Map();
 const localDerived=F.derivedMirrors(local),remoteDerived=F.derivedMirrors(remote);
 const hasBasis=basis?.complete===true&&basis.fields&&Number.isSafeInteger(basis.rev);
 for(const key of new Set([...lc.keys(),...rc.keys()])){
  const f=lc.get(key)||rc.get(key);
  
  if(localDerived.has(f.path.join('.'))&&remoteDerived.has(f.path.join('.')))continue;
  nodes.set(key,{...f,root:key,L:lc.get(key)?.cell||absent,R:rc.get(key)?.cell||absent,
   b:hasBasis?(basis.fields[key]??(f.unknown?absent:null)):null,l:left[key]||absent,r:right[key]||absent});
 }
 const root=f=>f.root===f.key?f:root(nodes.get(f.root));
 const families=F.mirrorGroups(local?.od?local:remote);
 if(local.displayName===local.name&&remote.displayName===remote.name)families[0].push('displayName');
 // Legacy source proofs contain values but no history for equal aliases. Each field can
 // advance independently when the entire equal-value cohort agrees on both sides.
 if(basis?.unproven?.size){
  const ambiguous=new Set();
  for(const family of families){
   const cohort=family.map(path=>nodes.get(JSON.stringify(path.split('.')))).filter(f=>f?.b?.present);
   for(const f of cohort)if(basis.unproven.has(f.key)&&cohort.some(other=>cardEqualV035(other.b,f.b)&&
    (!cardEqualV035(other.l,f.l)||!cardEqualV035(other.r,f.r))))ambiguous.add(f);
  }
  for(const f of ambiguous)f.b=null;
 }
 for(const family of groupMirrors?families:[]){
  const buckets=new Map();
  for(const path of family){
   const f=nodes.get(JSON.stringify(path.split('.')));if(!f)continue;
   if(!f.b?.present&&(!f.l.present||!f.r.present))continue;
   const token=basis?.unproven?.has(f.key)?f.key:F.stable(f.b?.present?[basis.mirrors?.[f.key],f.b]:[f.l,f.r]);
   if(buckets.has(token))root(f).root=root(buckets.get(token)).key;else buckets.set(token,f);
  }
 }
 for(const f of nodes.values()){
  const key=root(f).key;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(f);
 }
 const changes=[],conflicts=[],uploads=[];
 function decide(members){
  const f=members[0],b=f.b;
  function side(k){
   const changed=members.filter(m=>!cardEqualV035(m[k],b));
   if(changed.some(m=>!cardEqualV035(m[k],changed[0][k])))return null;
   return changed[0]||f;
  }
  const lm=side('l'),rm=side('r');
  if(!lm||!rm){for(const m of members)decide([m]);return;}
  if(cardEqualV035(lm.l,rm.r)&&members.every(m=>cardEqualV035(m.l,m.r)))return;
  const item={key:f.key,path:f.path,labelId:f.labelId,label:f.label,local:lm.L.value,remote:rm.R.value,
   members:members.map(m=>({...m,L:lm.L,R:rm.R}))};
  if(members.some(m=>m.id==='F02')){item.labelId='intro';item.label=cardNotice('简介');}
  if(f.path.join('.')==='cardV2.data.creator_notes'&&!local?.od&&!remote?.od){item.labelId='creatorNotes';item.label=cardNotice('作者备注');}
  if(f.path.join('.')==='displayName'){item.labelId='displayName';item.label=cardNotice('显示名');}
  const reviewed=f.unknown&&basis?.reviewed&&Object.hasOwn(basis.reviewed,f.key)&&cardEqualV035(basis.reviewed[f.key],lm.l)&&cardEqualV035(rm.r,b);
  if(b&&cardEqualV035(lm.l,b)&&!f.unknown)changes.push(item);
  else if(b&&cardEqualV035(rm.r,b)&&(!f.unknown||reviewed))uploads.push(item);
  else if(cardEqualV035(lm.l,rm.r))changes.push(item);
  else conflicts.push(item);
 }
 for(const members of groups.values())decide(members);
 const introductions=conflicts.filter(c=>c.labelId==='intro'&&!c.members[0].container);
 if(introductions.length>1){
  for(const item of introductions){
   const p=item.path.join('.');
   [item.labelId,item.label]=p==='intro'||p.endsWith('v06.intro')?['listIntro',cardNotice('列表简介')]:p.endsWith('creator_notes')?['creatorNotes',cardNotice('作者备注')]:
    p.startsWith('od.')?['roleIntro',cardNotice('角色简介')]:['extensionIntro',cardNotice('扩展中的简介')];
  }
 }
 return {changes,conflicts,uploads,hashes:{version:1,complete:true,fields:right},fields:right};
}
function cardTransportV035(body){
 return cardHashV035([body.photoReferenceStamp??null,...RoleFieldsC1.companion.map(k=>body.companionFieldStamps?.[k]??null)]);
}
function cardBasisV035(rev,fields,previous){
 const basis={rev,complete:true,fields};
 if(!previous?.complete)return basis;
 // Preserve proven forks when two independent values temporarily coincide.
 const families=RoleFieldsC1.mirrorGroups({od:true});
 families[0].push('displayName');
 const names=new Map();
 function representative(key){
  const parent=names.get(key);
  if(parent===key)return key;
  const root=representative(parent);names.set(key,root);return root;
 }
 for(const group of families){
  const partition=new Map();
  for(const path of group){
   const key=JSON.stringify(path.split('.')),old=previous.fields?.[key],next=fields[key];
   if(!next?.present)continue;
   if(!names.has(key))names.set(key,key);
   const token=JSON.stringify([previous.mirrors?.[key],old?.hash,next.hash]);
   if(partition.has(token))names.set(representative(key),representative(partition.get(token)));
   else partition.set(token,key);
  }
 }
 if(names.size)basis.mirrors=Object.fromEntries([...names.keys()].map(key=>[key,representative(key)]));
 for(const [key,decision] of Object.entries(previous.reviewed||{})){
  if(typeof decision?.present==='boolean'&&cardEqualV035(fields[key]||{present:false},previous.fields?.[key]||{present:false}))
   (basis.reviewed||={})[key]=decision;
 }
 return basis;
}
function cardOwnedRowV035(row,scope){
 if(!row||row.id!==scope.remoteId||row.owner&&row.owner!==scope.account||row.deleted||!row.body||
    !['private','public'].includes(row.visibility)||!Number.isSafeInteger(row.rev)||row.rev<1)throw appError(cardNotice('云端角色不可用或身份已变化。'));
}
async function cardWireHashV035(row){
 return cardHashV035({body:row.body,title:String(row.title??row.body?.name??'').slice(0,180),visibility:row.visibility});
}
async function cardVerifyRowV035(row,scope){
 cardCheckScopeV035(scope);
 const fresh=await syncAdapterV030().get('cards',scope.remoteId);
 if(!fresh||fresh.id!==row.id||fresh.deleted||fresh.rev!==row.rev||fresh.owner!==row.owner||
    await cardWireHashV035(fresh)!==await cardWireHashV035(row))throw appError(cardNotice('云端角色已改变，请重新打开核对。'));
 cardCheckScopeV035(scope);
}
async function cardReserveV035(id,scope,before,expected,draft){
 let mine=false;
 const link=await cardLinkV035(id,scope,(role,old)=>{
  const remoteId=old.remoteId||old.pendingId||scope.remoteId;
  const actualScope={...scope,remoteId};
  const state=old.cardSyncV035||cardStateV035(actualScope);
  if(!cardValidStateV035(state,actualScope))throw appError(cardNotice('旧关联属于其他身份或版本，请先核对。'));
  if(state.inFlight||!expected.remoteId&&old.remoteId&&state.basis?.receipt)return;
  if(!cardEqualV035(role,before)||!cardEqualV035(old,expected)||remoteId!==scope.remoteId)
   throw appError(cardNotice('角色或关联已改变，请重新发布。'));
  if(state.pending)throw appError(cardNotice('请先处理这张卡的待核对内容。'));
  mine=true;
  return {...old,...(!old.remoteId?{pendingId:remoteId}:{}),cardSyncV035:{...state,inFlight:draft}};
 });
 return {mine,link};
}
function cardAttemptsV035(active){
 return active?[active,...(active.alternatives||[])]:[];
}
// Competing drafts use the same conditional revision. Only one can win.
// Keep every submitted digest until the server identifies the winner.
async function cardRetryV035(id,scope,before,expected,draft){
 let attempt;
 const link=await cardLinkV035(id,scope,(role,old)=>{
  const active=old.cardSyncV035?.inFlight;
  if(!active||active.intentId!==expected.cardSyncV035.inFlight.intentId||
     !cardEqualV035(role,before)||!cardValidStateV035(old.cardSyncV035,scope)||
     (old.remoteId||old.pendingId)!==scope.remoteId||draft.baseRev!==active.baseRev)
   throw appError(cardNotice('发送证据已改变，请重新核对。'));
  attempt=cardAttemptsV035(active).find(item=>item.digest===draft.digest);
  if(attempt)return;
  attempt=draft;
  return {...old,cardSyncV035:{...old.cardSyncV035,inFlight:{...active,alternatives:[...(active.alternatives||[]),draft]}}};
 });
 return {link,attempt};
}
async function cardFinishV035(id,scope,intent,row,restoring=null){
 if(!row||row.id!==scope.remoteId||row.deleted||!Number.isSafeInteger(row.rev)||row.rev<=intent.baseRev)
  throw appError(cardNotice('服务端确认不完整，请稍后核实。'));
 return cardLinkV035(id,scope,(_,link)=>{
  const state=link.cardSyncV035;
  if(!cardValidStateV035(state,scope)||(link.remoteId||link.pendingId)!==scope.remoteId)throw appError(cardNotice('卡片绑定已改变。'));
  if(!cardAttemptsV035(state.inFlight).some(item=>item.intentId===intent.intentId)){
   if(!state.inFlight&&state.basis?.receipt===intent.intentId)return;
   throw appError(cardNotice('发送记录已改变，请重新核对。'));
  }
  return {...link,remoteId:scope.remoteId,pendingId:null,rev:row.rev,visibility:intent.visibility,updatedAt:row.updatedAt,
   cardSyncV035:{...state,basis:{...cardBasisV035(row.rev,intent.fields,state.basis),receipt:intent.intentId,digest:intent.digest,transport:intent.transport},inFlight:null,pending:null}};
 },role=>{
  const source=role.cloudSource;
  if(!source||source.id!==scope.remoteId||!cloudSourceInScopeV030(source)||source.rev>row.rev)return false;
  role.cloudSource={...source,rev:row.rev,hashes:{version:1,complete:true,scope,fields:intent.fields}};
  return true;
 },restoring);
}
async function cardPendingV035(id,scope,expected,row,reason,restoring=null){
 const digest=await cardWireHashV035(row);
 return cardLinkV035(id,scope,(_,link)=>{
  if(!cardEqualV035(link,expected))throw appError(cardNotice('关联已改变，请重新核对。'));
  const state=link.cardSyncV035||cardStateV035(scope);
  if(!cardValidStateV035(state,scope))throw appError(cardNotice('卡片绑定已改变。'));
  return {...link,cardSyncV035:{...state,inFlight:null,pending:{rev:row.rev,digest,reason}}};
 },null,restoring);
}
async function cardReadIntentV035(id,scope,link,restoring=null){
 const intent=link.cardSyncV035.inFlight;
 cardCheckScopeV035(scope);
 let row;
 try{row=await syncAdapterV030().get('cards',scope.remoteId);}
 catch(error){if(error.status===404&&intent.kind==='create')return {missing:true};throw error;}
 cardOwnedRowV035(row,scope);
 const digest=await cardWireHashV035(row);
 const fresh=await db.getMeta(mzCardKey(id)),state=fresh?.cardSyncV035;
 cardCheckScopeV035(scope);
 if(!cardValidStateV035(state,scope)||(fresh.remoteId||fresh.pendingId)!==scope.remoteId||fresh.localOnly)
  throw appError(cardNotice('卡片绑定已改变。'));
 if(!state.inFlight&&state.basis?.rev===row.rev&&state.basis.digest===digest)return {confirmed:true,row};
 if(state.inFlight?.intentId!==intent.intentId)throw appError(cardNotice('发送记录已改变，请重新核对。'));
 const winner=cardAttemptsV035(state.inFlight).find(item=>row.rev>item.baseRev&&item.digest===digest);
 if(winner){await cardFinishV035(id,scope,winner,row,restoring);return {confirmed:true,row};}
 if(intent.kind==='update'&&row.rev===intent.baseRev&&digest===intent.baseDigest)return {missing:true,row};
 await cardPendingV035(id,scope,fresh,row,'结果不同，重新对账',restoring);
 return {row};
}
function cardAdoptCompanionStampsV035(next,items,remote){
 for(const {path} of items){
  if(path.length!==2||path[0]!=='companionSettings'||!RoleFieldsC1.companion.includes(path[1]))continue;
  const key=path[1],stamp=remote.companionFieldStamps?.[key];
  if(stamp!=null)(next.companionFieldStamps||={})[key]=stamp;
  else if(next.companionFieldStamps)delete next.companionFieldStamps[key];
 }
}
async function cardPrepareOwnedV035(id,scope,before,link,row,restoring=null){
 cardOwnedRowV035(row,scope);
 if(before?.roleArchived||link.localOnly)throw appError(cardNotice('角色已归档或转为仅本机。'));
 const state=link.cardSyncV035;
 if(state&&!cardValidStateV035(state,scope))throw appError(cardNotice('卡片所属绑定已变化。'));
 const plan=await cardPlanV035(before,row.body,state?.basis,row.visibility);
 if(plan.conflicts.length){
  await cardPendingV035(id,scope,link,row,state?.basis?'字段冲突':'首次核对',restoring);
  const message=cloudReviewNoticeV035(before,scope,plan.conflicts.length,!state?.basis);
  throw appError(message,'CARD_REVIEW');
 }
 const basis=cardBasisV035(row.rev,plan.fields,state?.basis);
 basis.transport=await cardTransportV035(row.body);
 const next=clone(before);
 cardApplyItemsV035(next,plan.changes,'R');cardApplyItemsV035(next,plan.uploads,'L');
 RoleFieldsC1.reconcile(before,next,true);RoleFieldsC1.rename(before,next);
 if(plan.changes.some(item=>item.path[0]==='photoAppearance')&&row.body.photoReferenceStamp)
  next.photoReferenceStamp=row.body.photoReferenceStamp;
 cardAdoptCompanionStampsV035(next,plan.changes,row.body);
 const companionChanged=before.mode==='companion'&&mergeCloudRoleFields(next,row.body);
 const original=await db.getMeta('role-originals:'+id);
 const previous=original??RoleFieldsC1.originals(before);
 const localPlan=RoleFieldsC1.plan(before,next,{planned:true});
 if(!cardEqualV035(previous,RoleFieldsC1.originals(row.body))||localPlan.pending.length||
    RoleFieldsC1.losses(before,next).length){
  await cardPendingV035(id,scope,link,row,'内容需本机确认',restoring);
  throw appError(cardNotice('内容需本机确认，请在云端卡列表核对。'));
 }
 const changed=!cardEqualV035(before,next);
 if(changed&&(plan.changes.length||companionChanged)){
  await cardReceiveC1({id,before,candidate:next,originalRole:row.body,remoteId:row.id,patch:{rev:row.rev,visibility:row.visibility},
   source:CloudRoleSource.cloudUpdate,account:scope.account,expectedLink:link,scope,agreedBasis:basis,planned:true,restoring});
 }else if(changed||!state?.basis||state.basis.rev!==row.rev||!cardEqualV035(state.basis.fields,basis.fields)||state.pending){
  // Only local aliases need alignment. Commit that housekeeping with the link, without a remote version.
  const localMirror=changed?localPlan.role:null;
  if(localMirror){RoleFieldsC1.assertSafe(before,localMirror);assertReferenceRoleSize(localMirror);}
  await cardLinkV035(id,scope,(role,old)=>{
   if(!cardEqualV035(role,before)||!cardEqualV035(old,link))throw appError(cardNotice('角色已改变，请重新核对。'));
   return {...old,rev:row.rev,visibility:row.visibility,cardSyncV035:{...(state||cardStateV035(scope)),pending:null,basis}};
  },localMirror?role=>{
   for(const key of Object.keys(role))if(!Object.hasOwn(localMirror,key))delete role[key];
   Object.assign(role,localMirror);return true;
  }:null,restoring);
 }
}
async function cardRefreshDirtyV035(id,scope,visibility,sharePhotos,shareAppearance){
 const key=mzCardKey(id);
 // Another tab can edit between hashing and the association transaction.
 for(let attempt=0;attempt<3;attempt++){
  const role=await db.getCharacter(id),link=await db.getMeta(key);
  if(!role||role.roleArchived||!cardValidStateV035(link?.cardSyncV035,scope)||!link.cardSyncV035.basis)return;
  const fields=await cardFactsV035(cardCellsV035(photoPublicationV024(role,visibility,sharePhotos,shareAppearance)));
  let raced=false;
  await cardLinkV035(id,scope,(actual,old)=>{
   if(!cardEqualV035(role,actual)||!cardEqualV035(old,link)){raced=true;return;}
   const dirty=!cardEqualV035(fields,old.cardSyncV035.basis.fields);
   if(old.cardSyncV035.needsUpload===dirty)return;
   return {...old,cardSyncV035:{...old.cardSyncV035,needsUpload:dirty}};
  });
  if(!raced)return;
 }
}
async function cardOutgoingV035(id,remoteId,payload){
 const serialized=JSON.parse(await syncSerializeV030(mzCardURL(remoteId),payload));
 if(cardPhotoBytesV024(serialized.body)>16*1024*1024){
  const cardNotice=typeof t==='function'?t:key=>key;
  throw appError(cardNotice('角色卡超过云端单条上限（16 MiB），本次未上传，本机数据已保留。'),'CARD_TOO_LARGE');
 }
 return {transport:await cardTransportV035(serialized.body),fields:await cardFactsV035(cardCellsV035(serialized.body)),digest:await cardWireHashV035(serialized)};
}
/* One local transaction confirms the accepted content and its account-scoped association. */
function cardMergeContentC1(body){
 const content=RoleFieldsC1.snapshot(body);
 if(body.photoReferenceStamp)content.photoReferenceStamp=body.photoReferenceStamp;
 return content;
}
async function cardReceiveC1({id,before,candidate,remoteId,patch,source,account,expectedLink,explicit=false,originalRole,trackerRevision,agreedBasis,scope,verifyRemote,planned=!!agreedBasis,heldFields=false,restoring=null}){
 const key=mzCardKey(id),same=(a,b)=>RoleFieldsC1.stable(a)===RoleFieldsC1.stable(b);
 const expected=expectedLink===undefined?await db.getMeta(key):expectedLink;
 const owned=(patch.remoteId===remoteId||expected?.remoteId===remoteId)&&patch.rev!=null;
 const receiveScope=scope||(owned?cardScopeV035(remoteId):null);
 let manualReview=false;
 if(!restoring&&before&&explicit&&verifyRemote&&planned){
  const life=await db.getMeta('role-lifecycle:v035:'+id);
  if(life?.state==='restore-check'&&life.bindings?.length===1&&cardEqualV035(life.bindings[0],receiveScope)){restoring=life;manualReview=true;}
 }
 if(receiveScope)cardCheckScopeV035(receiveScope);
 const incomingBasis=agreedBasis??(owned&&originalRole?cardBasisV035(patch.rev,await cardFactsV035(cardCellsV035(originalRole))):null);
 const state=expected?.cardSyncV035;
 if(receiveScope&&state&&expected?.remoteId===remoteId&&!same(state.scope,receiveScope))throw appError(t('卡片所属绑定已变化。'));
 if(owned&&state&&!cardValidStateV035(state,receiveScope)&&!(explicit&&agreedBasis&&same(state.scope,receiveScope)))throw appError(t('卡片绑定已变化，请重新核对。'));
 if(expected?.localOnly)throw appError(t('这张卡已转为仅本机。'));
 if(owned&&state?.inFlight)throw appError(t('上次上传尚待核实。'));
 if(incomingBasis&&originalRole)incomingBasis.transport=await cardTransportV035(originalRole);
 if(!agreedBasis&&before&&incomingBasis&&state?.basis?.rev===incomingBasis.rev&&!state.pending&&
    same(state.basis.transport,incomingBasis.transport)&&
    same(state.basis.fields,incomingBasis.fields)&&same(RoleFieldsC1.originals(originalRole),(await db.getMeta('role-originals:'+id))??{})){
  const current=await db.getCharacter(id);
  if(!same(current,before)||!same(await db.getMeta(key),expected))throw appError(t('角色或绑定已改变。'));
  cardCheckScopeV035(receiveScope);return before;
 }
 let plan=RoleFieldsC1.plan(before,candidate,{planned});
 const hard=plan.pending.filter(item=>item.code!=='reads');
 if(hard.length)throw appError(hard.map(p=>p.message).join('、'));
 const review=plan.pending.map(p=>p.message);
 const originalsKey='role-originals:'+id;
 const stored=await db.getMeta(originalsKey);
 const previous=stored??RoleFieldsC1.originals(before),originals=originalRole?RoleFieldsC1.originals(originalRole):previous;
 review.push(...RoleFieldsC1.originalChanges(previous,originals));
 for(const f of RoleFieldsC1.entries(before,candidate).filter(f=>f.unknown)){
  const key=JSON.stringify(f.parts);
  review.push(...RoleFieldsC1.originalChanges({[key]:RoleFieldsC1.read(before,f.parts).value},{[key]:RoleFieldsC1.read(candidate,f.parts).value}));
 }
 if(review.length&&(!explicit||!await siteConfirm(t('{review}\n采用以上内容？',{review:review.join('\n')}))))throw appError(t('以下内容待核对：{review}',{review:tList(review)}));
 if(plan.pending.length)plan=RoleFieldsC1.plan(before,candidate,{confirmReads:true,planned});
 const role=plan.role;
 // C1 retains a known format when an incoming card omits its version marker.
 const formatHeld=!!before&&['spec','spec_version'].some(key=>
  !same(RoleFieldsC1.read(role,['cardV2',key]),RoleFieldsC1.read(candidate,['cardV2',key])));
 if(originalRole)for(const path of Object.keys(RoleFieldsC1.originals(role)))RoleFieldsC1.write(role,JSON.parse(path),{present:false});
 if(!before){
  role.id=id;role.builtIn=false;role.createdAt=iso();role.versionSource=source;role.cardVersion=1;
  if(['rp','companion','plain'].includes(candidate.mode))role.mode=candidate.mode;
  if(role.tracker&&trackerRevision)role.tracker.revision=trackerRevision;
  role.scriptPermission=['companion','plain'].includes(role.mode)?'deny':'ask';
  role.scriptControlsV026={confirmed:false,generate:false,editHistory:false,injectPrompt:false,network:false,domains:[]};
 }
 if(candidate.cloudSource)role.cloudSource=clone(candidate.cloudSource);
 const valid=value=>Number.isFinite(RoleFieldsC1.stampTime(value));
 const stamps=body=>[body?.photoReferenceStamp,...RoleFieldsC1.companion.map(k=>body?.companionFieldStamps?.[k])];
 let heldByStamp=false;
 const priorStamps=stamps(before);
 const incoming=[...stamps(originalRole),...stamps(candidate).filter((value,i)=>value!==priorStamps[i])];
 for(const value of incoming)if(value!=null&&value!==''&&!valid(value))throw appError(t('接收时间标记无效，请核对来源版本。'));
 if(!before||valid(candidate.photoReferenceStamp)&&(!valid(before.photoReferenceStamp)||candidate.photoReferenceStamp>=before.photoReferenceStamp)){
  if(valid(candidate.photoReferenceStamp))role.photoReferenceStamp=candidate.photoReferenceStamp;
 }else if(before.photoReferenceStamp){
  heldByStamp=!same(role.photoAppearance,before.photoAppearance);
  if(Object.hasOwn(before,'photoAppearance'))role.photoAppearance=clone(before.photoAppearance);else delete role.photoAppearance;
 }
 if(candidate.companionFieldStamps||before?.companionFieldStamps){
  role.companionFieldStamps={...before?.companionFieldStamps};
  for(const key of RoleFieldsC1.companion){
   const stamp=candidate.companionFieldStamps?.[key],local=before?.companionFieldStamps?.[key];
   if(valid(stamp)&&(!valid(local)||stamp>=local))role.companionFieldStamps[key]=stamp;
   else if(local){
    const path=['companionSettings',key],old=RoleFieldsC1.read(before,path);
    if(!same(RoleFieldsC1.read(role,path),old))heldByStamp=true;
    RoleFieldsC1.write(role,path,old);
   }
  }
 }
 const appearanceFields=[];
 if(explicit)for(const [field,message] of RoleFieldsC1.losses(before,role)){
  if(!await siteConfirm(t('{message}，确认采用？',{message}),undefined,undefined,{danger:field!=='references'}))throw appError(t('已取消接收。'));
  appearanceFields.push(field);
 }
 RoleFieldsC1.cleanMirror(role);
 assertReferenceRoleSize(role);
 let confirmed;
 const receipt={key,lifecycle:cardLifecycleCheckV035(id,receiveScope||cardScopeV035(remoteId),restoring),link:(old,actual,blocked)=>{
  confirmed={...old,...patch};
  if(incomingBasis){
   const previous=cardValidStateV035(state,receiveScope)?state:cardStateV035(receiveScope);
   const held=blocked?.length||heldByStamp||heldFields||formatHeld;
   confirmed.cardSyncV035=held?{...previous,pending:{rev:incomingBasis.rev,reason:CloudRoleSource.pendingReview}}:
    {...previous,basis:incomingBasis,pending:null};
  }
  return confirmed;
 },history:(current,next,history)=>{
  const snapshot=roleSnapshot(next);
  const highWater=RoleFieldsC1.observed(history,{...candidate.companionFieldStamps,appearance:candidate.photoReferenceStamp});
  if(!current)return [{...roleInitial(next,source),originals,observedStamps:highWater}];
  const beforeCard=roleSnapshot(current);
  if(same(beforeCard,snapshot)&&same(previous,originals)){
   if(!history.length)return [{...roleInitial(current),originals,observedStamps:highWater}];
   if(same(highWater,history.at(-1).observedStamps||{}))return null;
   return [...history.slice(0,-1),{...history.at(-1),observedStamps:highWater}];
  }
  const rows=history.length?[...history]:[{...roleInitial(current),originals:previous}];
  const append=(card,raw,label)=>rows.push({number:rows.at(-1).number+1,source:label,at:iso(),note:'',card,originals:raw});
  const tail=rows.at(-1);
  if(!same(tail.card?.fieldSchema===1?roleSnapshot(tail.card):tail.card,beforeCard)||!Object.hasOwn(tail,'originals')||!same(tail.originals,previous))
   append(beforeCard,previous,CloudRoleSource.localSnapshot);
  append(snapshot,originals,source);rows.at(-1).observedStamps=highWater;next.cardVersion=rows.at(-1).number;next.updatedAt=rows.at(-1).at;
  return [rows[0],...rows.slice(1).slice(-30)];
 }};
 if(receiveScope?.backend==='github'){
  receipt.barrierKey=syncGithubRecoveryKey(receiveScope);
  receipt.checkBarrier=record=>{if(record)syncGithubValidRecord(record,receiveScope);};
 }
 if(originalRole||stored){
  receipt.originals={key:originalsKey,value:originals,check:actual=>same(actual??null,stored??null)};
 }
 if(verifyRemote)await verifyRemote();
 const saved=await db.updateCharacter(id,(current,link)=>{
  cloudAssertAccountV029(account);
  if(receiveScope)cardCheckScopeV035(receiveScope);
  if(!same(current,before)||!same(link??null,expected??null)||current?.roleArchived||link?.localOnly||
     (patch.remoteId&&link?.remoteId&&link.remoteId!==remoteId)||
     ['rev','fieldRev','sourceRev'].some(k=>patch[k]!=null&&patch[k]<(link?.[k]||0)))
   throw appError(t('下载期间角色或关联已改变，请重新核对后接收。'));
  return role;
 },roleHistoryKey(id),before?'cloud-update':'cloud-import',{receipt,appearanceFields,validate:RoleFieldsC1.assertSafe});
 mzCards.set(id,confirmed);if(currentCharacter?.id===id)currentCharacter=saved;
 if(manualReview)showToast(t('已接收，下一次同步将继续核对恢复状态。'));
 return saved;
}
async function cardReceiveFieldsC1(id,body,link,patch,account,scope=cardScopeV035(link.remoteId)){
 const before=await db.getCharacter(id);if(!before||before.roleArchived)return;
 const candidate=clone(before);
 if(candidate.mode==='companion')mergeCloudRoleFields(candidate,body);
 mergePrivateAppearanceV027(candidate,body);
 return cardReceiveC1({id,before,candidate,remoteId:link.remoteId,patch,expectedLink:link,account,scope,source:CloudRoleSource.privateFields});
}
