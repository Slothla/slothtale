/* v0.28 C: optional directory and deletion of owned cloud cards. */
async function cloudCardReferencesV028(id){
 return (await syncAdapterV030().list('chats')).rows.filter(row=>!row.deleted&&!row.withdrawn&&row.characterRef===id);
}
async function showCloudCardReferencesV028(card,rows){
 const dialog=document.createElement('dialog');dialog.className='sheet cloud-card-references-v028';
 const body=wsEl(dialog,'div',null,'dialog-body');wsEl(body,'h2',cardNotice('这张卡还有对话在使用'));
 wsEl(body,'p',cardNotice('云端还有 {count} 段对话用着这张卡，先删除或改存本地，再删卡。',{count:fmtNumber(rows.length,{useGrouping:false})}));
 for(const row of rows){
  wsButton(body,row.title||cardNotice('未命名对话'),async()=>{
   await mzLoadManifest();
   if(!mzManifest.chats[row.id])await mzExclusive(()=>mzApplyRemote(row));
   const id=mzManifest.chats[row.id]?.localId;
   if(!id)throw appError(cardNotice('这段对话暂时无法打开，请先完成同步。'));
   dialog.close();await wsGo('chat/'+encodeURIComponent(id));
  });
 }
 wsButton(body,cardNotice('关闭'),()=>dialog.close());dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 document.body.append(dialog);dialog.showModal();
}
const cloudDeletionKeyV028=account=>'cloudCardDeletionV028:'+account;
const cloudDeletionTasksV028=new Map();
function cloudDeletionRowsV028(value){
 return Array.isArray(value?.entries)?value.entries.filter(row=>row&&typeof row.id==='string'&&row.id.length<=300).map(row=>({...row})):[];
}
function cloudDeletionAccountV028(account){if(!mzMe||mzMe.email!==account)throw appError(cardNotice('登录身份已变化，请刷新后重试。'));}
function cloudDeletionErrorV028(error){return String(error?.status?'HTTP_'+error.status:error?.code||error?.name||'FAILED').slice(0,80);}
async function cloudDeletionUpdateV028(id,account,change){
 return new Promise((resolve,reject)=>{
  const tx=db.db.transaction('meta','readwrite'),store=tx.objectStore('meta'),key=cloudDeletionKeyV028(account),read=store.get(key);let result,error;
  read.onsuccess=()=>{try{
   const rows=cloudDeletionRowsV028(read.result?.value),index=rows.findIndex(row=>row.id===id);
   result=change(index<0?null:rows[index]);
   if(result===undefined)return;
   if(index>=0)rows.splice(index,1);if(result)rows.push(result);
   store.put({key,value:{version:1,entries:rows}});
  }catch(e){error=e;tx.abort();}};
  tx.oncomplete=()=>resolve(result);tx.onerror=tx.onabort=()=>reject(error||tx.error||Error(cardNotice('删除意图保存失败。')));
 });
}
async function cloudDeletionBeginV028(row,account){
 cloudDeletionAccountV028(account);
 const entry={id:row.id,intent:uid(),baseRev:row.rev,confirmedAt:iso(),phase:'verify',attempts:0,lastError:''};
 return cloudDeletionUpdateV028(row.id,account,()=>entry);
}
async function cloudDeletionMigrateV028(account){
 // Old versions recorded only already-deleted card IDs. Migrate both keys in
 // one transaction so another tab cannot lose a newly queued cleanup ID.
 return new Promise((resolve,reject)=>{
  const tx=db.db.transaction('meta','readwrite'),store=tx.objectStore('meta'),key=cloudDeletionKeyV028(account),oldKey='cloudAppearanceCleanupV028:'+account;
  const current=store.get(key),legacy=store.get(oldKey);let ready=0,result;
  const merge=()=>{
   if(++ready!==2)return;
   result=cloudDeletionRowsV028(current.result?.value);
   const old=legacy.result?.value;
   if(Array.isArray(old)&&old.length){
    for(const id of old)if(typeof id==='string'&&!result.some(row=>row.id===id))result.push({id,intent:uid(),confirmedAt:null,phase:'verify',attempts:0,lastError:'',legacy:true});
    store.put({key,value:{version:1,entries:result}});store.put({key:oldKey,value:[]});
   }
  };
  current.onsuccess=merge;legacy.onsuccess=merge;
  tx.oncomplete=()=>resolve(result||[]);tx.onerror=tx.onabort=()=>reject(tx.error||Error(cardNotice('清理记录迁移失败。')));
 });
}
async function cloudDeletionFinishV028(id,account){
 cloudDeletionAccountV028(account);
 // The durable link is authoritative. Never clear a role that was republished
 // to a different cloud card while cleanup was waiting for the network.
 const changed=await new Promise((resolve,reject)=>{
  const tx=db.db.transaction('meta','readwrite'),store=tx.objectStore('meta'),key=cloudDeletionKeyV028(account),read=store.get(key),keys=store.getAllKeys(),prefix='site-card:'+account+':',updated=[];
  const scope=cardScopeV035(id);
  let authorized=false;
  read.onsuccess=()=>{
   const rows=cloudDeletionRowsV028(read.result?.value),entry=rows.find(e=>e.id===id);
   if(!entry?.intent||entry.phase!=='unlink'||!cardDeletionScopeMatchesV035(entry,scope)){reject(appError(cardNotice('云端删除尚待核对。')));return;}
   try{cardCheckScopeV035(scope);}catch{tx.abort();return;}
   authorized=true;store.put({key,value:{version:1,entries:rows.filter(e=>e.id!==id)}});
  };
  keys.onsuccess=()=>{if(!authorized)return;for(const linkKey of keys.result.filter(key=>typeof key==='string'&&key.startsWith(prefix))){
   const link=store.get(linkKey);
   link.onsuccess=()=>{
    const value=link.result?.value;
    if(value?.remoteId!==id&&(value?.remoteId||value?.pendingId!==id)){if(value)updated.push({id:linkKey.slice(prefix.length),value});return;}
    if(value.cardSyncV035?.scope&&!cardEqualV035(value.cardSyncV035.scope,scope))return;
    const next={...value,remoteId:null,pendingId:null,rev:0,visibility:null,deletedRemoteV035:scope};
    delete next.cardSyncV035;delete next.fieldRev;delete next.companionLocalOnlyV035;
    store.put({key:linkKey,value:next});updated.push({id:linkKey.slice(prefix.length),value:next});
   };
  }};
  tx.oncomplete=()=>resolve(updated);tx.onerror=tx.onabort=()=>reject(tx.error||Error(cardNotice('本机关联尚未清理。')));
 });
 if(mzMe?.email===account){
  for(const row of changed){
   const cached=mzCards.get(row.id);
   if((cached?.remoteId||cached?.pendingId)===id)mzCards.set(row.id,row.value);
  }
  try{renderCharacters();}catch{}
 }
}
async function cloudRecoverDeletionV028(id,account){
 const key=account+'\n'+id;
 if(cloudDeletionTasksV028.has(key))return cloudDeletionTasksV028.get(key);
 const work=(async()=>{
  let deleted=null,phase='verify',intent=null;
  try{
   cloudDeletionAccountV028(account);
   const row=cloudDeletionRowsV028(await db.getMeta(cloudDeletionKeyV028(account))).find(row=>row.id===id);
   if(!row)return {deleted:null,complete:false};
   if(!cardDeletionScopeMatchesV035(row,cardScopeV035(id)))return {deleted:null,complete:false};
   intent=row.intent;
   await cloudDeletionUpdateV028(id,account,current=>current?.intent===intent?{...current,attempts:(current.attempts||0)+1,lastCheckedAt:iso(),phase:'verify',lastError:''}:undefined);
   let remote;
   try{remote=await syncAdapterV030().get('cards',id);}
   catch(error){if(error.status!==404)throw error;remote={deleted:true};}
   if(!remote||typeof remote!=='object')throw appError(cardNotice('尚无法确认云端卡的删除结果。'));
   deleted=remote.deleted===true||remote.deleted===1;
   if(!deleted){
    await cloudDeletionUpdateV028(id,account,current=>current?.intent===intent?{...current,phase:'verify',lastError:'CARD_STILL_ACTIVE',observedRev:remote.rev}:undefined);
    return {deleted:false,complete:false,active:true};
   }
   cloudDeletionAccountV028(account);phase='cleanup';
   await cloudDeletionUpdateV028(id,account,current=>current?.intent===intent?{...current,phase,lastError:''}:undefined);
   // This existing helper treats a private-object 404 as already absent, and
   // verifies its kind/cardId before deleting any private appearance record.
   await removePrivateAppearanceV027(id);
   cloudDeletionAccountV028(account);phase='unlink';
   await cloudDeletionUpdateV028(id,account,current=>current?.intent===intent?{...current,phase,lastError:''}:undefined);
   await cloudDeletionFinishV028(id,account);
   return {deleted:true,complete:true};
  }catch(error){
   try{await cloudDeletionUpdateV028(id,account,current=>current&&(!intent||current.intent===intent)?{...current,phase,lastCheckedAt:iso(),lastError:cloudDeletionErrorV028(error)}:undefined);}catch{}
   return {deleted,complete:false,error};
  }
 })();
 cloudDeletionTasksV028.set(key,work);
 try{return await work;}finally{if(cloudDeletionTasksV028.get(key)===work)cloudDeletionTasksV028.delete(key);}
}
async function cloudRetryCleanupV028(){
 if(!mzMe)return;const account=mzMe.email,pending=await cloudDeletionMigrateV028(account);
 for(const row of pending){if(mzMe?.email!==account)return;await cloudRecoverDeletionV028(row.id,account);}
}
async function deleteCloudCardV028(row,reload=async()=>{}){
 if(!mzMe||!row?.id)throw appError(document.querySelector('meta[name="mizuki-site"]')?cardNotice('请先登录小站。'):cardNotice('请先绑定云端同步。'));
 const scope=cardScopeV035(row.id);
 if(!await siteConfirm(cardNotice('删除云端角色卡「{name}」及其关联云端陪伴档案、私有外貌？本机角色、历史、照片和记忆都会保留。',{name:row.title||cardNotice('未命名角色')}),cardNotice('删除云端卡'),cardNotice('删除'),{danger:true}))return false;
 const refs=await cloudCardReferencesV028(row.id);
 if(refs.length){await showCloudCardReferencesV028(row,refs);return false;}
 const account=scope.account;cardCheckScopeV035(scope);
 await cloudDeletionUpdateV028(row.id,account,()=>({id:row.id,intent:uid(),baseRev:row.rev,confirmedAt:iso(),
  phase:'verify',attempts:0,lastError:'',scope}));
 cardCheckScopeV035(scope);
 let deletionError=null;
 try{cloudDeletionAccountV028(account);await syncAdapterV030().remove('cards',row.id,{baseRev:row.rev});}
 catch(error){deletionError=error;}
 const result=await cloudRecoverDeletionV028(row.id,account);
 if(result.deleted!==true){
  if(deletionError?.status===422){const fresh=await cloudCardReferencesV028(row.id);if(fresh.length){await showCloudCardReferencesV028(row, fresh);return false;}}
  if(result.active&&deletionError?.status)throw deletionError;
  showToast(cardNotice('删除结果尚待确认，已保留处理记录；联网后会核对，不会自动重复删除。'),true);return false;
 }
 cloudListCacheV024=null;
 try{await reload();}catch{showToast(cardNotice('云端列表暂未刷新，请联网后重试。'),true);}
 showToast(result.complete?cardNotice('云端卡已删除，本机角色与副本已保留。'):cardNotice('云端卡已删除；私有外貌和本机关联将在联网后继续清理。'),!result.complete);
 return true;
}
const cloudLegacyPassV028=mzPass;
mzPass=async function(){await cloudRetryCleanupV028();await cloudLegacyPassV028();};


