// Separate account-private object. Only the persona fields below cross this boundary.
function renderPersonaSync(panel){
 let box=$('personaSync');
 if(!box){
  const label=wsEl(panel,'label',null,'check');
  box=wsEl(label,'input');box.type='checkbox';box.id='personaSync';
  wsEl(label,'span',t('同步全部人设、头像和云端角色绑定'));
  box.onchange=()=>runUI(async()=>{
   if(box.checked&&!await mzConsent()){box.checked=false;return;}
   mzPrefs.syncPersonas=box.checked;mzSavePrefs();SlothCloud.notePersonaSave();
  });
 }
 box.parentElement.hidden=!mzMe;box.checked=!!mzPrefs.syncPersonas;
}
function mergePersonaBooks(local,remote){
 // A fresh device should not add an empty User on every first sync.
 const first=local.items[0];
 if(local.items.length===1&&!first.modified&&!local.deleted.length&&first.name==='User'&&!first.text&&!first.gender&&!first.avatarV028)return remote;
 const items=new Map(),deleted=new Map();
 for(const book of [remote,local]){
  for(const item of book.items)if(!items.has(item.id)||item.modified>items.get(item.id).modified)items.set(item.id,item);
  for(const item of book.deleted)if(!deleted.has(item.id)||item.modified>deleted.get(item.id).modified)deleted.set(item.id,item);
 }
 for(const [id,tombstone] of deleted){
  if(items.get(id)?.modified>tombstone.modified)deleted.delete(id);else items.delete(id);
 }
 if(!items.size)throw appError(t('两台设备删除了不同的最后一份人设，请新建档案后同步。'));
 const winner=local.defaultModified>remote.defaultModified?local:remote;
 const defaultId=items.has(winner.defaultId)?winner.defaultId:items.keys().next().value;
 return {version:1,items:[...items.values()],defaultId,defaultModified:winner.defaultModified,deleted:[...deleted.values()]};
}
async function syncPersonaProfiles(){
 const account=cloudAccountV029(),adapter=syncAdapterV030(),id='mz_personas_v1_'+await mzDigest(account);
 cloudAssertAccountV029(account);
 const row=await adapter.get('cards',id).catch(error=>{if(error.status===404)return null;throw error;});
 cloudAssertAccountV029(account);
 if(row&&(row.visibility!=='private'||row.body?.kind!=='persona-v1'))throw appError(t('无法验证云端人设档案。'));
 const roles=await db.listCharacters();
 cloudAssertAccountV029(account);
 if(!mzPrefs.syncPersonas)return;
 if(mzBusy()||document.activeElement?.matches('#userName,#userPersona,#userGenderText'))mzRetryLater();
 const local=personaBookV1(state.settings.personaProfiles);
 const book=row?mergePersonaBooks(local,personaBookV1(row.body.book)):local;
 const bindings=new Map();
 for(const {cardId,profileId,modified} of row?.body.bindings||[]){
  if(typeof cardId!=='string'||typeof profileId!=='string'||!Number.isSafeInteger(modified))throw appError(t('人设绑定字段无效。'));
  bindings.set(cardId,{cardId,profileId,modified});
 }
 let changed=false;
 for(const role of roles){
  const cardId=mzCards.get(role.id)?.remoteId;
  if(!cardId||role.roleArchived)continue;
  const remote=bindings.get(cardId);
  if(role.personaModified>(remote?.modified||0)){
   bindings.set(cardId,{cardId,profileId:role.personaProfileId,modified:role.personaModified});
  }else if(remote&&remote.modified>(role.personaModified||0)){
   await roleWriteV027(role.id,current=>{
    cloudAssertAccountV029(account);
    if(mzCards.get(role.id)?.remoteId!==cardId||current.personaModified>=remote.modified)return false;
    current.personaProfileId=remote.profileId;current.personaModified=remote.modified;
   });
   changed=true;
  }
 }
 if(changed)await reloadCharacters();
 cloudAssertAccountV029(account);
 if(!mzPrefs.syncPersonas)return;
 if(JSON.stringify(local)!==JSON.stringify(book)){
  if(mzBusy()||JSON.stringify(personaBookV1(state.settings.personaProfiles))!==JSON.stringify(local))mzRetryLater();
  state.settings.personaProfiles=book;
  await persistSettings();renderPersonaProfiles();changed=true;
 }
 if(changed){
  resetChatWindowV024();renderChat();
  const select=$('rolePersonaProfile');
  if(select)fillPersonaSelect(select,personaById(currentCharacter.personaProfileId)?.id||'',t('跟随全局默认'));
 }
 const body={kind:'persona-v1',book,bindings:[...bindings.values()]};
 if(JSON.stringify(body)===JSON.stringify(row?.body))return;
 cloudAssertAccountV029(account);
 if(mzPrefs.syncPersonas)await adapter.put('cards',id,{body,visibility:'private',title:'人设档案',baseRev:row?.rev||0});
}
