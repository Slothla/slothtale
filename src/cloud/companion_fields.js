const syncedCompanionFields=['met','tailRounds','anniversaries','weatherCity'];
function mergeCloudRoleFields(local,remote){
 if(!local||!remote)return false;
 const seen={...local.companionFieldStamps},updates={};
 for(const key of syncedCompanionFields){
  const stamp=remote.companionFieldStamps?.[key];
  if(stamp==null||stamp==='')continue;
  if(!Number.isFinite(RoleFieldsC1.stampTime(stamp)))throw appError(t("陪伴字段时间标记无效，请核对：{key}",{key}));
  if(Number.isFinite(RoleFieldsC1.stampTime(seen[key]))&&stamp<=seen[key])continue;
  seen[key]=stamp;updates[key]=remote.companionSettings?.[key]??null;
 }
 if(!Object.keys(updates).length)return false;
 applyCompanionFieldValues(local,updates);local.companionFieldStamps=seen;
 return true;
}
async function pushCompanionRoleFields(id,fields,stamp){
 const link=mzCards.get(id);
 if(!mzMe||!link?.remoteId||link.visibility!=='private')return;
 const scope=cardScopeV035(link.remoteId);
 await mzExclusive(async()=>{
  for(let attempt=0;attempt<2;attempt++){
   if(await cardChannelBlockedV035(id,link.remoteId))throw appError(t('该角色已归档或等待核对。'));
   cardCheckScopeV035(scope);
   const remote=await syncAdapterV030().get('cards',link.remoteId);
   if(remote.visibility!=='private'||remote.deleted||!remote.body)throw appError(t('私人云端角色卡已不可用。'));
   const body=clone(remote.body);
   applyCompanionFieldValues(body,fields);
   body.companionFieldStamps={...body.companionFieldStamps,...stamp};
   try{
    await cardLinkV035(id,scope,(_,fresh)=>{
     if(fresh.remoteId!==scope.remoteId||fresh.visibility!=='private'||fresh.cardSyncV035?.inFlight||
        fresh.cardSyncV035&&!cardValidStateV035(fresh.cardSyncV035,scope))throw appError(t('角色关联已改变或正在发送。'));
    });
    cardCheckScopeV035(scope);
    const row=await cardDispatchV035(id,scope,'fields',()=>syncAdapterV030().put('cards',link.remoteId,
     {baseRev:remote.rev,body,title:remote.title,visibility:'private'}));
    await cardLinkV035(id,scope,(_,fresh)=>{
     if(fresh.remoteId!==scope.remoteId)throw appError(t('角色关联已改变。'));
     return {...fresh,fieldRev:Math.max(fresh.fieldRev||0,row.rev)};
    });
    return;
   }catch(error){if(error.status!==409||attempt)throw error;}
  }
 });
}
async function pullCompanionRoleFields(cards){
 const account=cloudAccountV029();
 const linked=[...mzCards].filter(([,link])=>link.remoteId&&link.visibility==='private');
 if(!linked.length)return;
 const scopes=new Map(linked.map(([id,link])=>[id,cardScopeV035(link.remoteId)]));
 const rows=cards||new Map((await syncAdapterV030().list('cards')).rows.map(row=>[row.id,row]));
 for(const [id,link] of linked){
  if(await cardChannelBlockedV035(id,link.remoteId))continue;
  const row=rows.get(link.remoteId);
  if(!row||row.deleted||row.visibility!=='private'||row.rev<=(link.fieldRev||link.rev||0))continue;
  try{
   cloudAssertAccountV029(account);
   const remote=await syncAdapterV030().get('cards',link.remoteId);
   cardCheckScopeV035(scopes.get(id));
   await cardReceiveFieldsC1(id,remote.body,link,{fieldRev:remote.rev},account,scopes.get(id));
  }catch(error){
   cloudAssertAccountV029(account);
   console.warn('私人卡字段接收未完成',id,error?.message);
  }
 }
}
