/* v0.28 E: display provenance without renaming; transactional conversation moves. */
cloudSourceBadgeV024=roleSourceBadgeV028;
const roleMergeJournalKeyV028=()=> 'roleMergeV028:'+(mzMe?.email||'local');
const roleMergeEqualV028=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function roleMergePayloadV028(row,body,reference){
 return {baseRev:row.rev,characterRef:reference,title:row.title||body.title||MizukiStore.untitledChat,preview:row.preview||'',lastAt:row.lastAt||body.updatedAt,body};
}
async function roleMergeRemotePlanV028(localPlan){
 const sourceId=localPlan.source.id,chats=localPlan.chats;
 if(mzMe)await mzLoadManifest();
 const remote= mzMe?(await syncAdapterV030().list('chats')).rows.filter(row=>!row.deleted&&!row.withdrawn):[];
 const sourceRemote=mzCards.get(sourceId)?.remoteId;
 const refs=remote.filter(row=>mzManifest?.chats[row.id]?.localId&&chats.some(chat=>chat.id===mzManifest.chats[row.id].localId)||sourceRemote&&row.characterRef===sourceRemote);
 return {...localPlan,remote:refs,cloudCount:refs.length};
}
async function roleMergeRollbackV028(journal){
 if(journal.stage==='committed'){await db.setMeta(roleMergeJournalKeyV028(),null);return true;}
 let failed=false;const next=mzManifest?clone(mzManifest):null;
 for(const op of [...journal.operations].reverse()){
  if(!op.attempted)continue;
  try{
   const current=await syncAdapterV030().get('chats',op.id);
   const already=current.characterRef===op.before.characterRef&&roleMergeEqualV028(current.body,op.before.body);
   if(!already){
    if(current.deleted||current.characterRef!==op.after.characterRef||!roleMergeEqualV028(current.body,op.after.body))throw appError(cloudHookText('对话在另一台设备被修改，不能覆盖它。'));
    const restored=await syncAdapterV030().put('chats',op.id,roleMergePayloadV028(current,op.before.body,op.before.characterRef));
    current.rev=restored.rev;
   }
   if(next?.chats[op.id]){next.chats[op.id].rev=current.rev;next.chats[op.id].digest=await mzDigest(op.before.body);}
   op.attempted=false;await db.setMeta(roleMergeJournalKeyV028(),journal);
  }catch{failed=true;}
 }
 if(next)await mzCommit(next);
 if(failed){await db.setMeta(roleMergeJournalKeyV028(),journal);return false;}
 await db.setMeta(roleMergeJournalKeyV028(),null);return true;
}
async function recoverRoleMergeV028(){
 const journal=await db.getMeta(roleMergeJournalKeyV028());if(!journal)return;
 if(!await roleMergeRollbackV028(journal))throw appError(cloudHookText('上次合并的云端回滚尚未完成；请联网后重试同步。原角色和本机对话均已保留。'));
}
async function mergeRoleChatsSiteV028(sourceId,targetId,expected){
 await recoverRoleMergeV028();
 const plan=await roleMergePlanV028(sourceId,targetId);
 if(expected&&(JSON.stringify(plan.chats.map(row=>row.id).sort())!==JSON.stringify([...expected.localIds].sort())||JSON.stringify(plan.remote.map(row=>row.id).sort())!==JSON.stringify([...expected.remoteIds].sort())))
  throw appError(cloudHookText('待移动的对话有变化，请重新打开合并面板确认数量。'));
 const before=plan.chats.map(clone),after=before.map(chat=>({...clone(chat),characterId:targetId}));
 const targetRef=plan.remote.length?await mzEnsureCard(targetId):null;
 const journal={version:1,sourceId,targetId,stage:'prepared',at:iso(),operations:[]};
 const manifest=mzManifest?clone(mzManifest):null;
 for(const listed of plan.remote){
  const row=await syncAdapterV030().get('chats',listed.id);
  if(row.deleted||row.rev!==listed.rev)throw appError(cloudHookText('云端对话刚有变化，请同步后重新合并。'));
  const linked=manifest?.chats[listed.id],local=linked&&before.find(chat=>chat.id===linked.localId);
  if(local&&linked.digest&&await mzDigest(mzBody(local,listed.id,linked.characterRef))!==linked.digest)
   throw appError(cloudHookText('有对话尚未同步，请先同步后再合并。'));
  if(linked&&linked.rev!==row.rev)throw appError(cloudHookText('云端版本较新，请先同步后再合并。'));
  const body=local?mzBody(after.find(chat=>chat.id===local.id),listed.id,targetRef):{...clone(row.body),characterId:targetRef};
  journal.operations.push({id:listed.id,before:row,after:roleMergePayloadV028(row,body,targetRef),attempted:false});
 }
 if(journal.operations.length)await db.setMeta(roleMergeJournalKeyV028(),journal);
 try{
  for(const op of journal.operations){
   op.attempted=true;await db.setMeta(roleMergeJournalKeyV028(),journal);
   const saved=await syncAdapterV030().put('chats',op.id,op.after);
   op.appliedRev=saved.rev;await db.setMeta(roleMergeJournalKeyV028(),journal);
   if(manifest.chats[op.id])manifest.chats[op.id]={...manifest.chats[op.id],characterRef:targetRef,rev:saved.rev,digest:await mzDigest(op.after.body)};
  }
  journal.stage='committed';
  await db.commitRoleMergeV028(before,after,mzMe?mzManifestKey:null,manifest,roleMergeJournalKeyV028(),journal);
  if(mzMe)mzManifest=manifest;
 }catch(error){
  journal.stage='rollback';
  const restored=await roleMergeRollbackV028(journal);
  throw appError(restored?cloudHookText('合并未完成，已回滚；原角色和所有对话均保留。'):cloudHookText('合并未完成，本机对话未移动。云端回滚将在联网后重试，原角色已保留。'));
 }
 await db.setMeta(roleMergeJournalKeyV028(),null).catch(()=>{});
 await roleMergeFinishV028(sourceId,plan,after);
 return {local:after.length,cloud:journal.operations.length};
}
const roleMergeOldPassV028=mzPass;
mzPass=async function(){await recoverRoleMergeV028();return roleMergeOldPassV028();};


