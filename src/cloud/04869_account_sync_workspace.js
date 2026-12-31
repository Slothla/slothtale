let mzMe = null;
let mzPrefs = {};
const mzPrivacy = ()=>mzMe?.github?syncGithubSettingsText.privacy:t('云端内容保存在你部署的服务器上，服务器管理员技术上可以看到。API Key 和连接设置只保存在这台设备上。人设档案可单独开启同步。');
async function mzApi(path, method='GET', payload) {
  if (typeof mzMe !== 'undefined' && mzMe?.github) throw Object.assign(Error(syncText('站点接口不可用。')),{status:503,code:'BindingUnavailable'});
  if (!path.startsWith('/') || path.includes('..')) throw Error(syncText('小站接口地址无效。'));
  const headers = {Accept:'application/json'};
  if (mzMe) headers['X-Mizuki-Account'] = mzMe.email;
  let body;
  if (payload !== undefined) {
    body = await syncSerializeV030(path, payload);
    headers['Content-Type']='application/json';
  }
  const r=await fetch('/api'+path,{method,headers,body,mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store'});
  const data=await r.json().catch(()=>({}));
  if (!r.ok) throw Object.assign(Error(data.error||(syncText('小站请求失败（{status}）',{status:r.status}))),{status:r.status,rev:data.rev});
  return data;
}
function mzDefaultCloud(){return !!mzPrefs.defaultCloud}
function mzSavePrefs(){localStorage.setItem('mizuki.site.'+mzMe.email,JSON.stringify(mzPrefs))}
async function mzConsent(){
  if (mzPrefs.consent) return true;
  if (!await siteConfirm(mzPrivacy(),t('云端保存'),t('同意并继续'))) return false;
  mzPrefs.consent=true;mzSavePrefs();return true;
}
function mzUpdateStatus(){
  if (!mzMe) return;
  $('mzSiteBtn').textContent=mzMe.email+' · '+mzSyncStatus();
}
async function mzExportData(){
  const result={version:'v0.36.0',email:mzMe.email,chats:[],cards:[],companion:[]};
  for(const name of ['chats','cards','companion']){
    for(const item of (await syncAdapterV030().list(name)).rows){
      if(!item.deleted&&!item.withdrawn) result[name].push(await syncAdapterV030().get(name,item.id));
    }
  }
  downloadJSON(result,t('SlothTale_小站数据_')+day()+'.json');
}
async function mzOpenPanel(first=false){
  const dialog=$('mzDialog');
  const wrap=$('mzChats');wrap.replaceChildren();
  const chats=(await db.listChats({})).filter(c=>!c.group);
  const chosen=new Set();
  for (const c of chats) {
    const label=document.createElement('label'),box=document.createElement('input');
    box.type='checkbox';box.disabled=mzChatCloud(c.id);
    box.onchange=()=>box.checked?chosen.add(c.id):chosen.delete(c.id);
    label.append(box,document.createTextNode((box.disabled?' ☁️ ':' 💻 ')+(c.title||t('未命名对话'))));
    wrap.append(label);
  }
  if(!chats.length){const p=document.createElement('p');p.className='help';p.textContent=t('这个浏览器里还没有对话，不用上传，直接关闭就行。以后新开的对话会按下面的设置保存。');wrap.append(p)}
  $('mzUpload').hidden=!chats.length;
  $('mzUpload').disabled=!chats.some(c=>!mzChatCloud(c.id));
  $('mzUpload').onclick=()=>runUI(async()=>{
   if(!idle())return;
    if(!chosen.size){showToast(t('请先勾选要上传的对话。'));return}
    if(!await mzConsent())return;
    for(const id of chosen){const c=await db.getChat(id);if(c)await mzSetCloud(c)}
    await mzOpenPanel();
  });
  $('mzIntro').hidden=!first;
  $('mzDefault').value=mzDefaultCloud()?'cloud':'local';
  $('mzDefault').onchange=async e=>{
    if(e.target.value==='cloud'&&!await mzConsent()){e.target.value='local';return}
    mzPrefs.defaultCloud=e.target.value==='cloud';mzSavePrefs();
  };
  $('mzExport').onclick=()=>runUI(mzExportData);
  if(!dialog.open)dialog.showModal();
  if(typeof wsReady==='undefined'||!wsReady)await mzCardPanel($('mzCards'));
}
async function mzToggleChat(id){
  if(!idle())return;
  await flushEdits();
  const c=await db.getChat(id);
  if(!c)return;
  if(mzChatCloud(id)){
    if(await siteConfirm(t('改为仅本地？本机保留完整副本，其他设备的副本将进入可恢复区。'),t('保存位置'),t('改为仅本地')))await mzWithdraw(c);
  }else if(await mzConsent())await mzSetCloud(c);
  await refreshList();
}
async function mzStartSite(){
  if(!mzMe)return;
  mzPrefs=JSON.parse(localStorage.getItem('mizuki.site.'+mzMe.email)||'{}');
  $('mzSiteBtn').hidden=false;
  $('mzSiteSettings').hidden=false;
  $('mzSiteSettings').onclick=$('mzSiteBtn').onclick=()=>runUI(()=>mzOpenPanel());
  $('mzClose').onclick=()=>$('mzDialog').close();
  window.addEventListener('mizuki-sync-status',mzUpdateStatus);
  mzUpdateStatus();
  await mzInitCards();
  await mzStartSync();
  renderList();renderCharacters();mzUpdateStatus();
  if(typeof wsReady!=='undefined'&&wsReady&&['chats','characters','settings'].includes(wsPage))await wsRender();
  if(!mzPrefs.welcome){
    const welcome=()=>runUI(async()=>{
      await mzOpenPanel(true);mzPrefs.welcome=true;mzSavePrefs();
    });
    if($('setupDialog').open)$('setupDialog').addEventListener('close',welcome,{once:true});
    else welcome();
  }
}

// The local character ID and the server object ID have separate lifetimes.
// Keep ownership and import provenance outside the portable character itself.
const mzCards = new Map();
const mzCardJobs = new Map();

function mzCardKey(id) { return 'site-card:' + mzMe.email + ':' + id }
async function mzInitCards() {
  const account=cloudAccountV029(),loaded=new Map();
  for (const character of await db.listCharacters()) {
    cloudAssertAccountV029(account);
    const link=await db.getMeta(mzCardKey(character.id));if(link)loaded.set(character.id,link);
  }
  cloudAssertAccountV029(account);mzCards.clear();
  for(const [id,link] of loaded)mzCards.set(id,link);
}
async function mzRememberCard(id, patch) {
  const account=cloudAccountV029(),key=mzCardKey(id);
  const link=await db.updateCardAssociation(id,key,(_,old)=>{
   cloudAssertAccountV029(account);return {...old,...patch};
  });
  mzCards.set(id, link);
  renderCharacters();
}
function mzCardBadge(id) {
  const link = mzCards.get(id);
  return !link?.remoteId ? t('💻 仅本地') : t('🔒 私人');
}
function mzCardJob(key, task) {
  const scope=key.startsWith('write:')?cardScopeV035(null):null;
  if(scope)key=JSON.stringify([scope,key]);
  if (!mzCardJobs.has(key)) {
    mzCardJobs.set(key, Promise.resolve().then(task).then(result=>{
      if(scope)cardCheckScopeV035(scope);return result;
    }).finally(() => mzCardJobs.delete(key)));
  }
  return mzCardJobs.get(key);
}
function mzCardURL(id) { return '/cards/' + encodeURIComponent(id) }
async function mzPublishCard(id, visibility, sharePhotos=false,shareAppearance=sharePhotos) {
  if(visibility!=='private')throw appError(t('只能保存为私人卡。'));
  const account=cloudAccountV029();cloudAssertAccountV029(account);
  if(await cardChannelBlockedV035(id))throw appError(t('角色已归档或等待核对。'));
  let link=await db.getMeta(mzCardKey(id))||{};
  cloudAssertAccountV029(account);
  let remoteId=link.remoteId||link.pendingId||crypto.randomUUID();
  let scope=cardScopeV035(remoteId);
  if(link.localOnly)throw appError(t('这张卡已转为仅本机。'));
  let before=await db.getCharacter(id);
  if(before?.mode==='group')throw appError(t('群聊仅保存在本机。'));
  if(!before||before.roleArchived)throw appError(t('找不到可发布的本机角色。'));
  let retry=null,row=null;
  if(link.cardSyncV035?.inFlight){
   if(!cardValidStateV035(link.cardSyncV035,scope))throw appError(t('上次上传属于其他绑定。'));
   const recovery=await cardReadIntentV035(id,scope,link);
   if(recovery.missing){retry=link.cardSyncV035.inFlight;row=recovery.row||null;}
   else{
    if(recovery.row&&!recovery.confirmed&&!link.remoteId)throw appError(t('预留卡已有其他内容，请在云端卡列表核对。'));
    row=recovery.row;link=await db.getMeta(mzCardKey(id));
   }
  }
  if(link.remoteId&&!retry){
   row=row||await syncAdapterV030().get('cards',remoteId);
   await cardPrepareOwnedV035(id,scope,before,link,row);
   before=await db.getCharacter(id);link=await db.getMeta(mzCardKey(id));
   if(!before||before.roleArchived||link?.remoteId!==remoteId||link.cardSyncV035?.pending||
      link.cardSyncV035?.inFlight||link.cardSyncV035?.basis?.rev!==row.rev)throw appError(t('角色或绑定已改变，请重新核对。'));
  }
  let body=photoPublicationV024(before,visibility,sharePhotos,shareAppearance);
  if(row){
   // An update starts with the observed remote object. Preserve remote-only and opaque material.
   const basis=cardBasisV035(row.rev,await cardFactsV035(cardCellsV035(row.body)),link.cardSyncV035?.basis);
   const outgoing=await cardPlanV035(body,row.body,basis,undefined,false);
   if(outgoing.conflicts.length)throw appError(t('发布内容已变化，请重新核对。'));
   const merged=clone(row.body);
   cardApplyItemsV035(merged,outgoing.uploads,'L');
   RoleFieldsC1.reconcile(row.body,merged,true);
   if(!cardEqualV035(merged.photoAppearance,row.body.photoAppearance))merged.photoReferenceStamp=body.photoReferenceStamp;
   if(before.mode==='companion')mergeCloudRoleFields(merged,body);
   for(const k of ['appearanceSharingV027']){
    if(Object.hasOwn(body,k))merged[k]=body[k];else delete merged[k];
   }
   body=photoPublicationV024(merged,visibility,sharePhotos,shareAppearance);
  }
  const label=before.displayName||before.name;
  const title=row&&label===(row.body.displayName||row.body.name)?row.title??label:label;
  const payload={baseRev:retry?.baseRev??row?.rev??0,body,title,visibility};
  const evidence=await cardOutgoingV035(id,remoteId,payload);
  const finish=async()=>{
   await cardRefreshDirtyV035(id,scope,visibility,sharePhotos,shareAppearance);
   return remoteId;
  };
  if(!retry&&row&&evidence.digest===await cardWireHashV035(row))return finish();
  let intent={...evidence,intentId:crypto.randomUUID(),remoteId,kind:link.remoteId?'update':'create',
   baseRev:payload.baseRev,baseDigest:row?await cardWireHashV035(row):retry?.baseDigest||null,visibility,status:'unconfirmed'};
  if(retry){
   const reserved=await cardRetryV035(id,scope,before,link,intent);
   link=reserved.link;intent=reserved.attempt;
  }else{
   const reserved=await cardReserveV035(id,scope,before,link,intent);
   link=reserved.link;
   if(!reserved.mine){
    intent=link.cardSyncV035.inFlight;remoteId=link.remoteId||link.pendingId;scope={...scope,remoteId};
    cardCheckScopeV035(scope);
    if(!intent){
     if(link.cardSyncV035.basis?.digest===evidence.digest)return finish();
     throw appError(t('另一页面已完成发布，请重新核对本机修改。'));
    }
    const recovery=await cardReadIntentV035(id,scope,link);
    if(recovery.confirmed)return finish();
    if(!recovery.missing||evidence.digest!==intent.digest||payload.baseRev!==intent.baseRev)
     throw appError(t('另一页面的发送尚待核对，本机修改已保留。'));
   }
  }
  cardCheckScopeV035(scope);
  const adapter=syncAdapterV030();
  try{
   row=await cardFlightLeaseV035(id,scope,false,async()=>{
    const fresh=await db.getMeta(mzCardKey(id));
    if(!cardAttemptsV035(fresh?.cardSyncV035?.inFlight).some(item=>item.intentId===intent.intentId)){
     if(fresh?.cardSyncV035?.basis?.receipt===intent.intentId)return {id:remoteId,rev:fresh.rev};
     throw appError(t('发送记录已改变，请重新核对。'));
    }
    return cardDispatchV035(id,scope,'card',()=>adapter.put('cards',remoteId,payload));
   });
  }catch(error){
   if(error.status!==409)throw error;
   const recovery=await cardReadIntentV035(id,scope,link);
   if(recovery.confirmed)return finish();
   if(recovery.row&&link.remoteId)await cardPrepareOwnedV035(id,scope,await db.getCharacter(id),await db.getMeta(mzCardKey(id)),recovery.row);
   throw appError(t('云端版本已改变，请核对后重试。'));
  }
  await cardFinishV035(id,scope,intent,row);
  await finish();
  cardCheckScopeV035(scope);
  await syncPrivateAppearanceV027(id,remoteId);
  // An RP card without an archive has no companion job to clear a dirty flag.
  if(await db.getMeta('companion:'+id))mzNoteCompanionSave(id);
  return remoteId;
}
async function mzEnsureCard(characterId,{approvedPrivate=false}={}) {
 const cardNotice=typeof t==='function'?t:key=>key;

  return mzCardJob('write:' + characterId, async () => {
    const link = await db.getMeta(mzCardKey(characterId));
    if((link?.deletedRemoteV035||link?.manualFirstV035)&&!link.remoteId)throw appError(cardNotice('请先手动发布为新卡。'));
    if(await cardChannelBlockedV035(characterId)){
      const target=link?.remoteId;
      if(target&&!link.localOnly){
       const scope=cardScopeV035(target);
       // Legacy GitHub receipts can omit dataset fields. Only reuse the known ID as a chat reference.
       const compatible=saved=>cardEqualV035(saved,scope)||saved?.account===scope.account&&saved.remoteId===target&&
        (saved.backend==='unverified'||scope.backend==='github'&&(!saved.backend||saved.backend==='github'))&&
        ['repoId','datasetId','defaultBranch'].every(k=>saved[k]==null||saved[k]===scope[k]);
       const fresh=await db.updateCardAssociation(characterId,mzCardKey(characterId),(role,current)=>{
        cardCheckScopeV035(scope);
        if(!role||!cardEqualV035(current,link)||current.localOnly||
           current.cardSyncV035?.scope&&!compatible(current.cardSyncV035.scope))throw appError(cardNotice('关联已改变。'));
       },null,null,{journal:cardDeletionJournalV035(scope.account),check(life,journal){
        const blocksReference=e=>e.id===target&&(
         cardDeletionScopeMatchesV035(e,scope)||!e.scope||e.scope.remoteId!==target||
         Object.keys(scope).some(k=>e.scope[k]==null||e.scope[k]==='')||
         !Object.keys(scope).some(k=>e.scope[k]!==scope[k]));
        if(journal?.entries?.some(blocksReference))throw appError(cardNotice('云端删除结果待核对。'));
        if(life?.bindings?.length&&!life.bindings.some(compatible))throw appError(cardNotice('原绑定尚待核对。'));
       }});
       if(fresh?.remoteId===target)return target;
      }
      throw appError(cardNotice('该角色正在等待核对。'));
    }
    if(link?.remoteId&&!link.cardSyncV035?.inFlight){
      const scope=cardScopeV035(link.remoteId);
      await cardLinkV035(characterId,scope,(_,fresh)=>{
       if(fresh.remoteId!==scope.remoteId||fresh.cardSyncV035&&!cardValidStateV035(fresh.cardSyncV035,scope))
        throw appError(cardNotice('关联已改变，请重新核对。'));
      });
      return link.remoteId;
    }
    if (!link?.remoteId && !approvedPrivate && !await allowPrivateCard()) {
      throw Error(cardNotice('已取消上传。对话仍保存在本机。'));
    }
    return mzPublishCard(characterId, 'private');
  });
}
async function mzStoreDownloadedCard(row,id,ownership,expected,options={}){
  if(await cardChannelBlockedV035(id,row?.id))throw appError(t('角色已归档或等待核对。'));
  if(!row?.body?.cardV2?.data)throw Error(t('角色卡内容不完整，无法导入。'));
  const account=cloudAccountV029(),before=expected===undefined?await db.getCharacter(id):expected;
  const link=await db.getMeta(mzCardKey(id));
  if(before&&ownership&&link?.remoteId!==row.id)throw appError(t('角色关联已变更，请重新选择接收对象。'));
  const candidate=restorePhotoRole(clone(row.body),before);
  if(ownership)await usePrivateAppearanceV027(candidate,row.id,id);
  if(ownership&&row.visibility==='private'&&before)mergeCloudRoleFields(candidate,before);
  candidate.cloudSource={id:row.id,rev:row.rev,hashes:await cloudHashesV024(cardMergeContentC1(row.body)),...(mzMe?.github?{scope:mzMe.email}:{})};
  await cardReceiveC1({id,before,candidate,account,originalRole:row.body,...options,expectedLink:link,remoteId:row.id,source:before?CloudRoleSource.cloudUpdate:CloudRoleSource.cloudImport,
   patch:ownership?{remoteId:row.id,visibility:row.visibility,rev:row.rev}:{sourceId:row.id,sourceRev:row.rev}});
  await reloadCharacters();
  if(currentCharacter?.id===id){renderCharacterSettings();renderAll();}
  return id;
}
let mzLocalCard;
function mzCardText(parent, tag, value) {
  const el = document.createElement(tag);
  el.textContent = value;
  parent.append(el);
  return el;
}
function mzCardButton(parent, label, action) {
  const button = mzCardText(parent,'button', label);
  button.type = 'button';
  button.onclick = async () => {
    if (!idle() || button.disabled) return;
    button.disabled = true;
    try { await action(); }
    catch (error) { showToast(error.message || t('操作未完成，请重试。'), true); }
    finally { button.disabled = false; }
  };
}
async function mzCardPanel(container, mode) {
  container.replaceChildren();
  const id = currentCharacter?.id;
  const reload = () => mzCardPanel(container,mode);
  if (id) {
    const link = mzCards.get(id);
    mzCardText(container, 'h3', (currentCharacter.displayName || currentCharacter.name) + ' · ' + mzCardBadge(id));
    const review=wsEl(container,'div');
    cloudReviewEntryV035(review,id,reload);
    if(link?.remoteId){
      const remote=await syncAdapterV030().get('cards',link.remoteId).catch(()=>null),record=remote||link;
      const stamp=(slothLanguage==='en'&&record.updatedAt?fmtDateTime(record.updatedAt):fmtWhen(record.updatedAt));
      mzCardText(container,'p',t('云端 v{version}{stamp}',{version:record.rev,stamp:stamp?' · '+stamp:''}));
    }
    const visibility = document.createElement('select');
    visibility.setAttribute('aria-label',t('可见范围'));
    visibility.add(new Option(t('私人 · 只有自己可见'),'private'));
    visibility.value = 'private';
    container.append(visibility);
    wsEl(container,'p',t('未公开的外貌设定和参考照仍可在你自己的设备之间私有同步。'),'help');
    const size=wsEl(container,'p','','help');
    const preview=()=>{const bytes=cardPhotoBytesV024(photoPublicationV024(currentCharacter,'private'));size.textContent=t('这张卡约 {size} MB（上限 16 MB）{warning}',{size:(bytes/1048576).toFixed(1),warning:bytes>16*1048576?t(' · 超过上限，请减少参考照。'):''});size.classList.toggle('bad',bytes>=15*1048576);};
    preview();
    mzCardButton(container, link?.remoteId ? t('更新到云端') : mzMe?.github?t('上传到云端'):t('上传到小站'), async () => {
      if (!(await mzConsent())) return;
      try{
        await mzCardJob('write:' + id, () => mzPublishCard(id, 'private'));
      }catch(error){
        if(error.code!=='CARD_REVIEW')throw error;
        review.replaceChildren();
        cloudReviewEntryV035(review,id,reload);
        return;
      }
      showToast(mzMe?.github?t('角色卡已上传到云端。'):t('角色卡已保存到小站。'));
      await reload();
    });
    if(link?.remoteId)mzCardButton(container,t('删除云端卡'),()=>deleteCloudCardV028({id:link.remoteId,rev:link.rev,title:currentCharacter.displayName||currentCharacter.name},reload));
  }
  if(mode==='publish')return;
  const results = document.createElement('section');
  mzCardButton(container, t('我的云端卡'), () => mzListCards(results, true));
  container.append(results);
}
async function mzListCards(container,own){await renderCloudCards(container,own)}
