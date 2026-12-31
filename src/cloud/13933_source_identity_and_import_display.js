/* Cloud source identity is separate from local role id and publication ownership. */
const cloudFieldsV024=['name','displayName','intro','avatar','cardV2','od','tracker','supplement','lore','photoAppearance','photoReferenceStamp','voiceSamples','referenceSettings','worldBookImports','world','dice'];
const cloudAtomicV024=new Set(['tracker','lore','voiceSamples','referenceSettings','worldBookImports','world','dice','photoAppearance.references','cardV2.data.extensions','od.greetings','od.sources']);
function cloudLeafPathsV024(obj,prefix=[],output=new Map()){
 for(const [key,value] of Object.entries(obj||{})){
  if(['__proto__','constructor','prototype'].includes(key))continue;
  const path=[...prefix,key],joined=path.join('.');
  if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length&&!cloudAtomicV024.has(joined))cloudLeafPathsV024(value,path,output);
  else output.set(JSON.stringify(path),{path,value});
 }
 return output;
}
function cloudRoleFieldsV024(role){return Object.fromEntries(cloudFieldsV024.filter(k=>Object.hasOwn(role,k)).map(k=>[k,role[k]]));}
const cardTransientHashesV035=new WeakSet();
async function cloudHashesV024(role){
 const fields=await cardFactsV035(cardCellsV035(role));
 const initial=cardBasisV035(0,fields,{complete:true,fields});
 const proof={version:1,complete:true,fields,mirrors:initial.mirrors||{}};
 // Detached comparisons may consume their own freshly computed evidence only.
 if(!cloudAccountV029())cardTransientHashesV035.add(proof);
 return proof;
}
function cloudSourceBasisV035(source){
 const proof=source?.hashes;
 if(proof?.version!==1||proof.complete!==true||!proof.fields||!Number.isSafeInteger(source.rev))return null;
 const fields=proof.fields,mirrors={},unproven=new Set();
 // Old source records can prove field values, but equal digests cannot prove a shared editing history.
 const groups=RoleFieldsC1.mirrorGroups({od:true});
 groups[0].push('displayName');
 for(const paths of groups){
  const keys=paths.map(path=>JSON.stringify(path.split('.'))).filter(key=>proof.fields[key]?.present);
  for(const key of keys){
   const group=proof.mirrors?.[key];
   if(typeof group==='string'&&proof.mirrors[group]===group){mirrors[key]=group;continue;}
   mirrors[key]=key;
   unproven.add(key);
  }
 }
 return {rev:source.rev,complete:true,fields,mirrors,unproven};
}
async function cloudMergePlanV024(local,remote,visibility,basis){
 if(basis===undefined){
  const source=local.cloudSource;
  const proof=source?.hashes;
  const account=cloudAccountV029();
  const scoped=account?source?.id&&cardEqualV035(proof?.scope,cardScopeV035(source.id)):
   !proof?.scope&&cardTransientHashesV035.has(proof);
  basis=scoped&&cloudSourceInScopeV030(source)&&proof?.version===1&&proof.complete===true?
   cloudSourceBasisV035(source):null;
 }
 return cardPlanV035(local,remote,basis,visibility);
}
const cloudReviewLabelsV035={
 name:'Name',displayName:'Display name',listIntro:'List introduction',intro:'Introduction',profile:'Profile',character:'Character details',
 storyScenario:'Story scenario',roleIntro:'Character introduction',extensionIntro:'Introduction in extension',scenario:'Scenario',greeting:'Greeting',material:'Source material',card:'Card text',creatorNotes:'Creator notes',rpRules:'Default RP rules',
 storyScenarioGreetings:'Story scenario and greetings',scenarioGreetings:'Scenario and greetings',greetingLanguage:'Greeting language',extras:'Extra details and appearance',supplement:'Extra details',
 retrieval:'Retrieval settings',tracker:'Tracker',trackerDefinition:'Tracker definition',world:'World data',library:'Reference library',
 worldBook:'Lorebook',compatibility:'Compatibility',quickReplies:'Quick replies',author:'Author details',format:'Format',importFormat:'Import format',
 appearance:'Appearance',companion:'Companion settings',extensions:'Other card extensions'
};
function cloudReviewTextV035(){
 // Preserve the browser-language default of the original bilingual review dialog.
 const en=(typeof slothLanguage==='string'&&slothLanguage==='en')||!/^zh\b/i.test(globalThis.navigator?.language||'zh');
 const language=en?'en':'zh';
 return {en,language,review:cardNotice('去核对',{},language),later:cardNotice('先不处理',{},language),
  title:cardNotice('这张卡在本机和云端不一样',{},language),
  first:cardNotice('这是第一次和云端比对，所以两边不同的地方都会列出来。',{},language)};
}
function cloudReviewNoticeV035(role,scope,count,first){
 const {language,later,review,first:explanation}=cloudReviewTextV035();
 const message=cardNotice('这张卡在本机和云端有 {count} 处不一样。先不处理也不会丢东西，只会暂停同步这张卡。点「去核对」逐项挑选要保留的内容。',{count},language)+(first?' '+explanation:'');
 askChoice(role.displayName||role.name,message,[['cancel',later],['yes',review]]).then(({value})=>{
  if(value==='yes')runUI(()=>cloudReviewOwnedV035(role.id,scope,()=>wsRender()));
 });
 return message;
}
function cloudReviewEntryV035(host,id,refresh){
 const link=mzCards.get(id),state=link?.cardSyncV035;
 if(!link?.localOnly&&state?.pending&&state.scope?.account===cloudAccountV029())
  wsButton(host,cloudReviewTextV035().review,()=>cloudReviewOwnedV035(id,state.scope,refresh),'primary');
}
async function cloudReviewOwnedV035(id,scope,refresh){
 cardCheckScopeV035(scope);
 const row=await syncAdapterV030().get('cards',scope.remoteId);
 cardCheckScopeV035(scope);
 cardOwnedRowV035(row,scope);
 if(await cloudImportCardV024(row,true,id))await refresh();
}
async function cloudConflictChoiceV024(plan,first=false){
 if(!plan.conflicts.length)return new Set();
 plan.verifyChoice=plan.checkRemote;
 const dialog=document.createElement('dialog');dialog.className='sheet';document.body.append(dialog);
 const {en,language,title,later,first:explanation}=cloudReviewTextV035();
 const form=wsEl(dialog,'form',null,'dialog-body');form.method='dialog';wsEl(form,'h2',title);
 const help=cardNotice('每项默认保留本机的。点开可以对比两边；想用云端那份的，切到『用云端的』。',{},language);
 wsEl(form,'p',help+(first?' '+explanation:''),'help');
 const options=new Map(),bulk=wsEl(form,'div',null,'actions');
 for(const [value,text] of [['local',cardNotice('全部保留本机',{},language)],['remote',cardNotice('全部用云端',{},language)]]){
  const button=wsEl(bulk,'button',text);button.type='button';
  button.onclick=()=>{for(const select of options.values())select.value=value;};
 }
 const local=cardNotice('本机',{},language),remote=cardNotice('云端',{},language),colon=en?': ':'：';
 const preview=v=>{
  if(v===undefined)return cardNotice('（未提供）',{},language);
  if(v===null||typeof v!=='object')return String(v).slice(0,240);
  const size=new TextEncoder().encode(JSON.stringify(v)).length;
  return cardNotice('{type}，{size} 字节',{type:Array.isArray(v)?cardNotice('列表',{},language):cardNotice('对象',{},language),size},language);
 };
 for(const item of plan.conflicts){
  const translated=en&&cloudReviewLabelsV035[item.labelId];
  const name=translated?translated+(item.members[0].container?' group':''):item.label;
  const label=wsEl(form,'label',name,'field'),select=wsEl(label,'select');
  select.add(new Option(cardNotice('保留我的',{},language),'local'));select.add(new Option(cardNotice('用云端的',{},language),'remote'));options.set(item.key,select);
  const d=wsEl(label,'details');wsEl(d,'summary',cardNotice('查看两边内容',{},language));
  if(item.path?.length===1&&item.path[0]==='avatar'){
   for(const [name,value] of [[local,item.local],[remote,item.remote]]){
    const figure=wsEl(d,'figure');wsEl(figure,'figcaption',name);
    if(typeof value==='string'&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)){
     const img=wsEl(figure,'img');img.src=value;img.alt=cardNotice('{name}头像',{name},language);img.width=64;img.height=64;img.style.objectFit='contain';
    }else wsEl(figure,'span',value?(cardNotice('无法预览',{},language)):(cardNotice('未提供头像',{},language)));
   }
  }else if(item.members?.every(field=>field.container)){
   const status=v=>v?(cardNotice('已提供这个分组',{},language)):(cardNotice('未提供这个分组',{},language));
   wsEl(d,'p',local+colon+status(item.local)+' / '+remote+colon+status(item.remote));
  }else wsEl(d,'pre',local+colon+preview(item.local)+'\n'+remote+colon+preview(item.remote),'ws-version-text');
 }
 const actions=wsEl(form,'div',null,'actions');for(const [value,text] of [['cancel',later],['yes',cardNotice('确认',{},language)]]){const btn=wsEl(actions,'button',text,value==='yes'?'primary':'');btn.value=value;}
 dialog.returnValue='cancel';dialog.showModal();
 return new Promise(resolve=>dialog.addEventListener('close',()=>{const result=dialog.returnValue==='yes'?new Set([...options].filter(([,select])=>select.value==='remote').map(([key])=>key)):null;dialog.remove();resolve(result);},{once:true}));
}
function cloudSourceLinkV024(role){const link=mzCards.get(role.id);return (cloudSourceInScopeV030(role.cloudSource)&&role.cloudSource)|| (link?.sourceId?{id:link.sourceId,rev:link.sourceRev}:null);}
function cloudLocalMatchesV024(remoteId){return characters.filter(c=>!c.roleArchived&&cloudSourceLinkV024(c)?.id===remoteId);}
function cloudUniqueNameV024(name){const names=new Set(characters.map(c=>(c.displayName||c.name).toLowerCase()));let n=2;while(names.has((name+'（'+n+'）').toLowerCase()))n++;return name+'（'+n+'）';}
async function cloudImportCardV024(row,own,reviewId=null){
 if(!row?.body?.cardV2?.data)throw appError(t('角色卡内容不完整，无法导入。'));
 const account=cloudAccountV029();
 const scope=cardScopeV035(row.id);
 const matches=cloudLocalMatchesV024(row.id);if(own){for(const c of characters)if(!c.roleArchived&&(mzCards.get(c.id)?.remoteId===row.id||mzCards.get(c.id)?.pendingId===row.id)&&!matches.includes(c))matches.push(c);}
 const chosen=reviewId?{mode:'update',id:reviewId}:matches.length?await roleChooseImport(matches):{mode:'new'};
 if(!chosen)return null;
 if(chosen.mode==='new'){
  const id=uid(),role=clone(row.body);delete role.cloudSource;role.id=id;role.builtIn=false;
  if(own)await usePrivateAppearanceV027(role,row.id);
  const hashes={...await cloudHashesV024(row.body),scope};role.cloudSource={id:row.id,rev:row.rev,hashes,...(mzMe?.github?{scope:mzMe.email}:{})};
  // v0.28: provenance labels distinguish imports; preserve the authored name.
  role.cardVersion=1;role.versionSource=CloudRoleSource.cloudImport;role.createdAt=iso();
  await cardReceiveC1({id,before:null,candidate:role,originalRole:row.body,account,scope,expectedLink:null,remoteId:row.id,source:CloudRoleSource.cloudImport,explicit:true,
   patch:own&&!matches.length?{remoteId:row.id,visibility:row.visibility,rev:row.rev}:{sourceId:row.id,sourceRev:row.rev}});
  await reloadCharacters();return id;
 }
 const prev=await db.getCharacter(chosen.id);if(!prev)return null;
 const link=await db.getMeta(mzCardKey(prev.id));
 const owned=own&&(link?.remoteId===row.id||!link?.remoteId&&link?.pendingId===row.id);
 if(reviewId&&(!owned||prev.roleArchived||link.localOnly||!link.cardSyncV035?.pending))throw appError(t('关联已改变，请重新核对。'));
 if(owned)cardOwnedRowV035(row,scope);
 const state=link?.cardSyncV035;
 if(owned&&state&&!cardEqualV035(state.scope,scope))throw appError(t('卡片所属绑定已变化。'));
 const source=prev.cloudSource;
 const sourceBasis=source?.id===row.id&&cloudSourceInScopeV030(source)&&source.hashes?.version===1&&source.hashes.complete===true&&
  cardEqualV035(source.hashes.scope,scope)?cloudSourceBasisV035(source):null;
 const plan=await cloudMergePlanV024(prev,row.body,row.visibility,owned?(cardValidStateV035(state,scope)?state.basis:null):sourceBasis);
 plan.checkRemote=()=>cardVerifyRowV035(row,scope);
 if(reviewId&&!plan.conflicts.length){
  const {language,later}=cloudReviewTextV035();
  const message=cardNotice('已经没有需要逐项选择的差异了。继续更新这张卡吗？',{},language);
  if((await askChoice(prev.displayName||prev.name,message,[['cancel',later],['yes',cardNotice('确认',{},language)]])).value!=='yes')return null;
 }
 const selection=await cloudConflictChoiceV024(plan,owned?!state?.basis:!sourceBasis);if(selection===null)return null;
 const accepted=cardBasisV035(row.rev,plan.fields,owned?state?.basis:sourceBasis);
 for(const item of plan.conflicts.filter(f=>!selection.has(f.key))){
  for(const field of item.members.filter(f=>f.unknown)){
   (accepted.reviewed||={})[field.key]=field.l;
  }
 }
 const next=clone(prev);
 cardApplyItemsV035(next,[...plan.uploads,...plan.conflicts.filter(item=>!selection.has(item.key))],'L');
 const adopted=[...plan.changes,...plan.conflicts.filter(item=>selection.has(item.key))];
 cardApplyItemsV035(next,adopted,'R');
 RoleFieldsC1.reconcile(prev,next,true);RoleFieldsC1.rename(prev,next);
 if(adopted.some(item=>item.path[0]==='photoAppearance')&&row.body.photoReferenceStamp)
  next.photoReferenceStamp=row.body.photoReferenceStamp;
 cardAdoptCompanionStampsV035(next,adopted,row.body);
 if(own)await usePrivateAppearanceV027(next,row.id);
 if(own&&row.visibility==='private')mergeCloudRoleFields(next,row.body);
 const heldFields=adopted.some(item=>item.members.some(field=>
  !field.container&&['F13','F14'].includes(field.id)&&!cardEqualV035(RoleFieldsC1.read(next,field.path),field.R)));
 next.cloudSource={id:row.id,rev:row.rev,hashes:{...plan.hashes,scope,mirrors:accepted.mirrors||{}},...(mzMe?.github?{scope:mzMe.email}:{})};
 assertReferenceRoleSize(next);
 await cardReceiveC1({id:prev.id,before:prev,candidate:next,originalRole:row.body,remoteId:row.id,account,expectedLink:link,source:CloudRoleSource.cloudUpdate,explicit:true,
  scope,planned:true,heldFields,verifyRemote:owned?()=>cardVerifyRowV035(row,scope):plan.verifyChoice,
  agreedBasis:owned?accepted:null,
  patch:owned?{remoteId:row.id,pendingId:null,rev:row.rev,visibility:row.visibility}:{sourceId:row.id,sourceRev:row.rev}});
 await reloadCharacters();if(currentCharacter?.id===prev.id){renderCharacterSettings();renderAll();}
 return prev.id;
}
let cloudListCacheV024=null;
let cloudSourceBadgeV024;
function cardPhotoBytesV024(body){return new TextEncoder().encode(JSON.stringify(body)).length;}
function photoPublicationV024(character,visibility,sharePhotos=false,shareAppearance=sharePhotos){
 const result=clone(character);delete result.cloudSource;delete result.cardImportReport;
 delete result.personaProfileId;delete result.personaModified;
 delete result.appearanceSharingV027;
 return result;
}




