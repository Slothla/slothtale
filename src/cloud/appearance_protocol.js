function isPrivateAppearanceIdV027(id){return typeof id==='string'&&id.startsWith(privateAppearancePrefixV027);}
async function privateAppearanceIdV027(remoteId){
 const bytes=new TextEncoder().encode(mzMe.email+'\n'+remoteId);
 const hash=await crypto.subtle.digest('SHA-256',bytes);
 return privateAppearancePrefixV027+Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
function privateAppearanceBodyV027(role,remoteId){
 const appearance=photoAppearance(role);
 const stamp=typeof role?.photoReferenceStamp==='string'?role.photoReferenceStamp:null;
 if(!stamp&&!appearance.description&&!appearance.style&&!appearance.references.length)return null;
 return {kind:'mizuki-private-appearance-v027',cardId:remoteId,
  photoReferenceStamp:stamp||'1970-01-01T00:00:00.000Z',photoAppearance:appearance};
}
async function readPrivateAppearanceV027(appearanceId,remoteId){
 const row=await syncAdapterV030().get('cards',appearanceId).catch(error=>{if(error.status===404)return null;throw error;});
 if(row&&!row.deleted&&(row.visibility!=='private'||row.body?.kind!=='mizuki-private-appearance-v027'||row.body.cardId!==remoteId))
  throw appError(t('云端私有外貌的对应关系无法验证。'));
 return row;
}
function mergePrivateAppearanceV027(role,body,includeEqual=false){
 if(!body?.photoReferenceStamp)return false;
 if(!Number.isFinite(RoleFieldsC1.stampTime(body.photoReferenceStamp)))throw appError(t('外貌时间标记无效，请核对来源版本。'));
 if(Number.isFinite(RoleFieldsC1.stampTime(role.photoReferenceStamp))&&body.photoReferenceStamp<role.photoReferenceStamp
  ||(!includeEqual&&body.photoReferenceStamp===role.photoReferenceStamp))return false;
 role.photoAppearance=restorePhotoRole({photoAppearance:clone(photoAppearance(body))},role).photoAppearance;
 role.photoReferenceStamp=body.photoReferenceStamp;
 return true;
}
// Only the Worker returns HTTP 404 for absent objects. Keep GitHub's direct reads.
async function ownedAppearanceDirectoryV027(){
 const adapter=syncAdapterV030();
 if(adapter.id!=='cloudflare')return null;
 const account=cloudAccountV029();
 const {rows}=await adapter.list('cards');
 cloudAssertAccountV029(account);
 return new Map(rows.map(row=>[row.id,row]));
}
// Session-only evidence from validated reads. IDs already include the account.
const appearanceVersionsV027=new Map();
async function usePrivateAppearanceV027(role,remoteId,localId=role.id){
 if(!mzMe||await cardChannelBlockedV035(localId,remoteId))return role;
 const appearanceId=await privateAppearanceIdV027(remoteId);
 const cards=await ownedAppearanceDirectoryV027();
 if(cards&&!cards.has(appearanceId))return role;
 const row=await readPrivateAppearanceV027(appearanceId,remoteId);
 if(!await cardChannelBlockedV035(localId,remoteId))mergePrivateAppearanceV027(role,row?.body,true);
 return role;
}
async function syncPrivateAppearanceV027(id,remoteId,cards){
 if(!mzMe||!remoteId)return;
 const account=cloudAccountV029(),scope=cardScopeV035(remoteId);
 return mzCardJob('appearance:'+remoteId,async()=>{
  const appearanceId=await privateAppearanceIdV027(remoteId);
  for(let attempt=0;attempt<3;attempt++){
   if(await cardChannelBlockedV035(id,remoteId))return;
   cloudAssertAccountV029(account);
   let row=null;
   try{
    // A concurrent create yields 409 on baseRev 0. Always re-read on retry.
    if(!attempt&&cards===undefined)cards=await ownedAppearanceDirectoryV027();
    const meta=cards?.get(appearanceId);
    if(!attempt&&cards&&!meta){
     if(!privateAppearanceBodyV027(await db.getCharacter(id),remoteId))return;
    }else{
     const known=appearanceVersionsV027.get(appearanceId);
     if(!attempt&&known&&meta?.rev===known.rev&&!meta.deleted&&meta.visibility==='private'
      &&(await db.getCharacter(id))?.photoReferenceStamp===known.stamp)return;
     row=await readPrivateAppearanceV027(appearanceId,remoteId);
    }
   }catch(error){
    const failedRole=await db.getCharacter(id);
    if(failedRole)await appearanceSyncLogV028(failedRole,'pull','','failed');
    throw error;
   }
   const link=await db.getMeta(mzCardKey(id));if(link?.remoteId!==remoteId)return;
   const initial=await db.getCharacter(id);
   if(initial)await appearanceSyncLogV028(initial,'pull',row?.body?.photoReferenceStamp||'');
   if(!initial||initial.roleArchived||row?.deleted)return;
   const stamp=row?.body?.photoReferenceStamp;
   if(stamp&&!Number.isFinite(RoleFieldsC1.stampTime(stamp)))throw appError(t('外貌版本时间无效，请先核对。'));
   if(cards&&stamp&&row.rev)appearanceVersionsV027.set(appearanceId,{rev:row.rev,stamp});
   if(stamp&&(!Number.isFinite(RoleFieldsC1.stampTime(initial.photoReferenceStamp))||stamp>initial.photoReferenceStamp)){
    await cardReceiveFieldsC1(id,row.body,link,{},account);
    return;
   }
   const body=privateAppearanceBodyV027(initial,remoteId);
   if(!body||row?.body?.photoReferenceStamp===body.photoReferenceStamp)return;
   try{
    await cardDispatchV035(id,scope,'appearance',()=>syncAdapterV030().put('cards',appearanceId,
     {baseRev:row?.rev||0,body,visibility:'private',title:'私有外貌设定'}));
    await appearanceSyncLogV028(initial,'push',row?.body?.photoReferenceStamp||'');
    const latest=await db.getCharacter(id);
    if(latest?.photoReferenceStamp===body.photoReferenceStamp)return;
   }catch(error){await appearanceSyncLogV028(initial,'push',row?.body?.photoReferenceStamp||'',error.status===409?'conflict':'failed');if(error.status!==409||attempt===2)throw error;}
  }
 });
}
async function syncLinkedAppearancesV027(cards){
 let failure;
 for(const [id,link] of mzCards){
  if(link.remoteId)try{await syncPrivateAppearanceV027(id,link.remoteId,cards);}catch(error){failure??=error;}
 }
 if(failure)throw failure;
}
async function removePrivateAppearanceV027(remoteId){
 const scope=cardScopeV035(remoteId);
 const check=async()=>{
  const entry=cloudDeletionRowsV028(await db.getMeta(cloudDeletionKeyV028(scope.account))).find(e=>e.id===remoteId);
  cardCheckScopeV035(scope);
  if(!entry?.intent||entry.phase!=='cleanup'||!cardDeletionScopeMatchesV035(entry,scope))throw appError(t('删除意图尚待核对。'));
 };
 await check();
 const appearanceId=await privateAppearanceIdV027(remoteId);
 const row=await readPrivateAppearanceV027(appearanceId,remoteId);
 if(row&&!row.deleted){await check();await syncAdapterV030().remove('cards',appearanceId,{baseRev:row.rev});}
}

async function appearanceSyncLogV028(role,operation,peerStamp='',status='ok'){
 if(!role?.id)return;
 const log=MizukiAppearanceGuardV028.entry(role,role,role,'private-sync',[],{operation,peerStamp:typeof peerStamp==='string'?peerStamp:'',status});
 const tx=db.db.transaction('meta','readwrite');
 MizukiAppearanceGuardV028.append(tx,log);
 await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
}
