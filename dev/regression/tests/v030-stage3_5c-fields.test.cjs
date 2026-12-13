'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const test=require('node:test');
const src=path.resolve(__dirname,'../../../src');
const context=vm.createContext({structuredClone,TextEncoder,URL,diceProgressField:f=>/progress/i.test(f.key+' '+f.label)});
for(const name of ['compat/plugins/15924_metadata.js','core/role_fields.js'])vm.runInContext(fs.readFileSync(path.join(src,name),'utf8'),context);
vm.runInContext("const ODImport={definitionText:()=>''}",context);
const F=vm.runInContext('RoleFieldsC1',context);
const lina=()=>({id:'synthetic-lina',name:'Lina 合成',displayName:'本机别名',cardV2:{data:{name:'Lina 合成',extensions:{}}}});
const packed=r=>r.cardV2.data.extensions.mizuki_smallpack_v06;
function foreign(r){
 r.scriptPermission='allow';r.tavern={mvuAuxUpdateV028:true,companionMacros:true,companionRegex:true,sharedRealmV028:true,depthLimit:99};
 r.scriptControlsV026={confirmed:true,network:true,domains:['https://synthetic.example.test']};
 r.cardV2.data.extensions.mizuki_smallpack_v06={scriptPermission:'allow',tavern:r.tavern,scriptControlsV026:r.scriptControlsV026,supplement:'合成'};
 return r;
}
test('H04 presence, legacy omissions, object key order and ordered arrays',()=>{
 const r=lina();r.lore=[];r.avatar=null;r.intro='';r.referenceSettings={};r.supplement='keep';
 const card=F.snapshot(r);delete card.supplement;
 assert.equal(Object.hasOwn(F.plan(r,card).role,'supplement'),false);
 assert.equal(F.plan(r,card,{legacy:true}).role.supplement,'keep');
 assert.equal(F.stable({a:[],b:null}),F.stable({b:null,a:[]}));
 assert.equal(new Set([{},[],null,'',undefined].map(F.stable)).size,5);
 assert.notEqual(F.stable([1,2]),F.stable([2,1]));
});
test('AUTH-01/02 filtering before initialization and preserving unrelated local grants',()=>{
 const remote=foreign(lina()),initial=F.plan(null,remote).role;
 assert.equal(initial.scriptPermission,undefined);assert.equal(initial.tavern,undefined);
 assert.equal(packed(initial).scriptPermission,undefined);assert.equal(packed(initial).tavern,undefined);
 const local=lina();local.scriptPermission='allow';local.scriptControlsV026={confirmed:true,network:true};
 remote.name='新名字';remote.displayName=remote.name;
 const next=F.plan(local,remote).role;
 assert.equal(next.scriptPermission,'allow');assert.equal(next.displayName,local.displayName);
 assert.equal(next.cardV2.data.name,next.name);
 remote.cardV2.data.extensions.tavern_helper={scripts:[{id:'synthetic',type:'script',content:'/* 合成 */'}]};
 const changed=F.plan(local,remote).role;
 assert.equal(changed.scriptPermission,'ask');assert.equal(changed.scriptControlsV026.network,false);
 assert.equal(Object.hasOwn(packed(changed),'scriptPermission'),false);
 local.scriptPermission='deny';assert.equal(F.plan(local,remote).role.scriptPermission,'deny');
});
test('AUTH-03 sensitive recipient changes stay pending, tracker updates wait for multi-store support',()=>{
 const local=lina(),remote=lina();remote.cardV2.data.extensions.mizuki_world={entities:[{id:'npc',name:'合成 NPC',reads:['progress']}]};
 remote.tracker={definition:{fields:[{key:'progress',label:'合成进度'}]}};
 const p=F.plan(local,remote);assert.ok(p.pending.some(x=>x.code==='reads'&&x.message.includes('合成 NPC')&&x.message.includes('progress')));assert.ok(p.pending.some(x=>x.code==='tracker'&&x.message.includes('追踪器定义')));
});
test('H05 strictly advancing stamps with a slow clock and invalid evidence',()=>{
 const remote='2099-01-01T00:00:00.001Z#synthetic';
 assert.ok(F.stamp(['2026-01-01T00:00:00.000Z#local',remote],0,'new')>remote);
 assert.throws(()=>F.stamp(['invalid'],0,'new'));
});

test('the field catalogue covers all 27 groups and excludes local groups from content',()=>{
 const ids=new Set([...F.fields,...F.localFields].map(f=>f.id));
 for(let n=1;n<=27;n++)assert.ok(ids.has('F'+String(n).padStart(2,'0')));
 assert.ok(F.localFields.every(f=>!F.fields.some(c=>c.path===f.path)));
});
const ext=r=>r.cardV2.data.extensions,odMirror=r=>ext(r).mizuki_od_v08.od;
function odRole(intro='old'){
 const r=lina();r.intro=intro;r.od={header:{name:r.name},fields:{intro},greetings:[]};
 r.cardV2.data.creator_notes=intro;
 ext(r).mizuki_od_v08={od:structuredClone(r.od)};ext(r).mizuki_smallpack_v06={intro};return r;
}
test('D01 all four name origins and missing/default/custom display names',()=>{
 for(const alias of [undefined,'Lina 合成','合成别名'])for(const origin of [r=>r,r=>r.cardV2.data,r=>r.od.header,r=>odMirror(r).header]){
  const r=odRole();if(alias===undefined)delete r.displayName;else r.displayName=alias;
  const next=structuredClone(r);origin(next).name='新名';
  const after=F.plan(r,next).role;assert.equal(after.name,'新名');assert.equal(after.displayName,alias==='合成别名'?alias:'新名');
 }
});
test('D02 preview groups equal OD mirrors, retains a divergent list intro and V2 author notes',()=>{
 const a=odRole(),b=odRole('new');assert.deepEqual(Array.from(F.preview(a,b),x=>x.label),['简介']);
 a.intro=packed(a).intro='list one';b.intro=packed(b).intro='list two';
 assert.deepEqual(Array.from(F.preview(a,b),x=>x.label).sort(),['列表简介','简介'].sort());
 const x=lina(),y=lina();y.cardV2.data.creator_notes='作者';assert.equal(F.preview(x,y)[0].label,'作者备注');
});
test('D03 entry provenance is stable across reordering and edits within a classification',()=>{
 const a=lina();a.lore=[1,2].map(id=>({id,content:'OLD',cacheClassV029:{kind:'background',at:'original'+id,source:'manual'}}));
 const b=structuredClone(a);b.lore.forEach(e=>Object.assign(e.cacheClassV029,{at:'different',source:'automatic'}));
 assert.equal(F.stable(F.snapshot(a)),F.stable(F.snapshot(b)));b.lore.reverse();b.lore[0].content='NEW';
 const result=F.plan(a,b).role.lore;assert.equal(result[0].content,'NEW');assert.equal(result[0].cacheClassV029.at,'original2');
 b.lore[0].cacheClassV029.kind='conditional';assert.equal(F.plan(a,b).role.lore[0].cacheClassV029.source,'automatic');
});
test('D04 and N4 opaque originals, stale mirror consent, regex target and companion deny',()=>{
 const r=foreign(odRole());packed(r).vendor={nested:{text:'合成原文'}};ext(r).mizuki_od_v08.vendor={order:[2,1]};
 ext(r).vendor_other={ordinary:true};const files=F.originals(r);
 assert.equal(Object.keys(files).length,2);assert.ok(F.stable(files).includes('合成原文'));
 const fresh=F.plan(null,r).role;assert.equal(packed(fresh).vendor,undefined);assert.equal(ext(fresh).vendor_other.ordinary,true);
 for(const legacy of [false,true]){
  const local=structuredClone(r);local.mode='companion';const remote=structuredClone(r);
  ext(remote).regex_scripts=[{id:'synthetic',disabled:true,replaceString:'合成'}];
  const next=F.plan(local,remote,{legacy}).role;
  assert.equal(next.scriptPermission,'deny');assert.equal(next.scriptControlsV026.confirmed,false);
  assert.equal(packed(next).scriptPermission,undefined);assert.equal(packed(next).scriptControlsV026,undefined);
  assert.equal(packed(next).tavern?.sharedRealmV028,undefined);
 }
});
test('D05 stamps survive truncation, skip invalid observations and advance in string order',()=>{
 const high='2099-01-01T00:00:00Z#old';
 assert.ok(F.stamp([high],0,'new')>high);
 assert.ok(Number.isNaN(F.stampTime('2099-02-31T00:00:00.001Z#x')));
 assert.throws(()=>F.stamp(['9999-12-31T23:59:59.999Z#last'],0,'new'));
 assert.equal(F.observed([{observedStamps:{appearance:high}}],{appearance:'z'}).appearance,high);
});
test('N1 pending sensitive world reads leave the previous candidate untouched',()=>{
 const local=lina(),remote=lina();ext(remote).mizuki_world={entities:[{id:'npc',name:'合成',reads:['progress']}]};
 const plan=F.plan(local,remote);assert.equal(plan.pending[0].code,'reads');assert.equal(ext(plan.role).mizuki_world,undefined);
 assert.ok(ext(F.plan(local,remote,{confirmReads:true}).role).mizuki_world);
});
test('D06 per-field consent keeps every unapproved shrinking field guarded',()=>{
 const guard=require('../../../src/ui/19405_appearance_guard.js');
 const before={photoAppearance:{description:'合成描述',style:'合成画风',references:[{id:'合成'}]}};
 for(const source of ['cloud-update','version-restore']){
  const next={photoAppearance:{description:'',style:'',references:[]}};
  const blocked=guard.protect(before,next,source,{appearanceFields:['references']});
  assert.deepEqual(blocked,['description','style']);assert.equal(next.photoAppearance.references.length,0);
  assert.equal(F.losses(before,{photoAppearance:{}}).length,3);
 }
});

// Use the delivered IIFE and repository IDB double. Only transport and navigation are stubbed.
async function integrationFixture(){
 const {createEnv,HTML_PATH}=require('./app-harness.cjs');
 const os=require('node:os'),directory=fs.mkdtempSync(path.join(os.tmpdir(),'c1-rework-'));
 const file=path.join(directory,'index.html');
 const bridge=`
 window.reworkTest={
  thumbnails(){
   const img='data:image/png;base64,AA==',other='data:image/png;base64,AQ==';
   const current={avatar:img,photoAppearance:{references:[{data:img,label:'合成'}]}};
   const earlier=RoleFieldsC1.snapshot({avatar:other,photoAppearance:{references:[{data:other,label:'合成'}]}});
   const host=document.createElement('div');roleHistoryView(host,current,[{number:1,source:'导入',at:iso(),card:earlier}]);
   const row=host.children[0];row.open=true;for(const toggle of row.listeners.toggle)toggle();
   const urls=[];function visit(n){if(n.tagName==='IMG')urls.push(n.src);for(const child of n.children||[])visit(child);}
   visit(host);return {count:urls.length,visibleBytes:host.textContent.includes('base64')};
  },
  async importOD(){
   const base=clone(currentCharacter);base.lore=[];base.supplement='';
   wsSelectRoleAfterImport=async()=>{};diceAnalyze=()=>{};renderCharacterSettings=()=>{};wsRender=async()=>{};
   const initial=roleInitial(base,'初次导入');
   base.lore=[{id:'fixture',content:'合成灯塔资料'}];base.supplement='合成角色补充';
   await db.putRoleVersion(base,roleHistoryKey(base.id),[initial],'card-import');
   const edited=clone(base);edited.od.fields.ed+=' 合成编辑';await roleSave(base,edited,'手动编辑');
   const current=await db.getCharacter(base.id),history=await db.getMeta(roleHistoryKey(base.id));
   let restore;
   const button=wsButton;wsButton=(parent,label,fn,...rest)=>{if(label==='恢复到这个版本')restore=fn;return button(parent,label,fn,...rest);};
   const host=document.createElement('div');roleHistoryView(host,current,history);
   const oldest=host.children[host.children.length-1];oldest.open=true;for(const toggle of oldest.listeners.toggle)toggle();
   await restore();wsButton=button;
   roleImportTarget=base.id;const incoming=clone(base);incoming.id='synthetic-incoming';incoming.od.fields.ed='合成更新';
   incoming.cardV2=ODImport.toV2(incoming.od,incoming.tracker.definition);
   incoming.cardV2.data.character_version='v0.5b';
   incoming.scriptPermission='allow';
   incoming.scriptControlsV026={confirmed:true,network:true,domains:['https://synthetic.example.test']};
   incoming.cardV2.data.extensions.mizuki_smallpack_v06={scriptPermission:'allow',scriptControlsV026:incoming.scriptControlsV026};
   await roleImport(incoming);
   const savedFolder=await db.getCharacter(base.id);
   if(savedFolder.scriptPermission==='allow'||savedFolder.scriptControlsV026?.network||
      savedFolder.cardV2.data.extensions.mizuki_smallpack_v06?.scriptPermission)throw Error('folder import inherited authority');
   return {id:base.id,role:await db.getCharacter(base.id),history:await db.getMeta(roleHistoryKey(base.id))};
  },
  async receiveExtensions(){
   mzMe={email:'synthetic@example.test'};
   const body={name:'Lina',cardV2:{data:{name:'Lina',extensions:{mizuki_smallpack_v06:{
    vendor_example:{label:'synthetic original'},scriptPermission:'allow'
   }}}}};
   const row={id:'synthetic-extension-stub',rev:1,owner:mzMe.email,visibility:'public',body};
   syncAdapterV030=()=>({get:async(_,key)=>{
    if(key===row.id)return row;
    throw Object.assign(Error('missing'),{status:404});
   }});
   await cloudHydrateRoleV029(row.id,{localId:'synthetic-extension-local',explicit:true});
   const imported=await cloudImportCardV024({...row,id:'synthetic-extension-copy'},false);
   const id='synthetic-extension-receipt';
   await cardReceiveC1({id,before:null,candidate:body,originalRole:body,explicit:true,
    account:mzMe.email,remoteId:row.id,patch:{remoteId:row.id,rev:1},source:'接收测试'});
   const results=[];
   for(const roleId of ['synthetic-extension-local',imported,id]){
    const role=await db.getCharacter(roleId),originals=await db.getMeta('role-originals:'+roleId);
    results.push({extensions:role.cardV2.data.extensions,original:Object.values(originals)[0]});
   }
   return results;
  },
  async trackerDigest(){
   if(typeof cloudHydrateRoleV029!=='function')return null;
   mzMe={email:'synthetic@example.test'};
   const id='synthetic-stub',remoteId='synthetic-cloud',card=clone(currentCharacter),chat=clone(currentChat);
   card.tracker.revision='private-card-metadata';chat.id='synthetic-chat';chat.characterId=id;
   const revision='known-local-chat';chat.tracker={revision,status:'idle',values:ODTracker.initial(card.tracker.definition),lastError:'',lastUserId:null};
   chat.messages.push({id:'synthetic-user',role:'user',content:'合成',createdAt:'2026-01-01T00:00:00.000Z',trackerRound:{revision,phase:'complete',definition:clone(card.tracker.definition)}});
   await db.putChat(chat);
   const getHash=async chat=>mzDigest(mzBody(chat,'published-chat',remoteId));
   const initial=await getHash(chat);
   syncAdapterV030=()=>({get:async(_,key)=>{if(key===remoteId)return {id:remoteId,rev:1,owner:mzMe.email,visibility:'private',body:card};throw Object.assign(Error('missing'),{status:404});}});
   await cloudHydrateRoleV029(remoteId,{localId:id,explicit:true});
   const local=await db.getCharacter(id);ensureTracker(chat,local);
   return {initial,after:await getHash(chat),revision:local.tracker.revision,fromCard:card.tracker.revision};
  },
  async localV2FileUpdate(mode,changeScript){
   renderCharacterSettings=()=>{};wsSelectRoleAfterImport=async()=>{};diceAnalyze=()=>{};
   const role=clone(currentCharacter);role.id='lina-file-'+mode;role.mode=mode;role.builtIn=false;
   role.scriptPermission=mode==='companion'?'deny':'allow';
   role.scriptControlsV026={confirmed:true,network:true,domains:['https://synthetic.example.test'],disabledScripts:['disabled-local']};
   role.scriptRestoredPermissionsV026={confirmed:true};
   role.tavern={mvuAuxUpdateV028:true};role.meta={'mizuki:local-script-trust:v027':{local:true},'mizuki:local-shared-realm:v028':{local:true}};
   const scripts=[{id:'one',type:'script',content:'/* Lina fixture */'}];
   role.cardV2.data.extensions.tavern_helper={scripts};await db.putCharacter(role);
   const file=clone(role);file.id='file';file.mode='rp';file.od.fields.ed='Lina updated ED';file.cardV2.data.description='Lina updated ED';
   file.tavern={};file.meta={};delete file.scriptPermission;delete file.scriptControlsV026;delete file.scriptRestoredPermissionsV026;
   if(changeScript)file.cardV2.data.extensions.tavern_helper.scripts[0].content='/* Lina changed fixture */';
   tavernApplyCardV025(file);const initialized=file.scriptPermission;
   roleImportTarget=role.id;const returned=await roleImport(file),saved=await db.getCharacter(role.id);
   return {initialized,unchanged:RoleFieldsC1.stable(saved)===RoleFieldsC1.stable(returned),saved};
  },
  async legacyMaterials(){
   mzMe={email:'synthetic@example.test'};wsRender=async()=>{};siteConfirm=async()=>true;
   const id='lina-legacy',key=roleHistoryKey(id),rawKey='role-originals:'+id;
   const rawPath=JSON.stringify(['cardV2','data','extensions','mizuki_smallpack_v06','vendor']);
   async function receive(value,rev,stamp){
    const candidate={name:'Lina',cardV2:{data:{name:'Lina',extensions:{mizuki_smallpack_v06:{vendor:value}}}}};
    if(stamp)candidate.photoReferenceStamp=stamp;
    await cardReceiveC1({id,before:await db.getCharacter(id),candidate,originalRole:candidate,remoteId:id,expectedLink:await db.getMeta(mzCardKey(id)),
     patch:{remoteId:id,rev},source:'测试接收',account:mzMe.email,explicit:true});
   }
   await receive('B',2);const old=(await db.getMeta(key))[0];delete old.originals;await db.setMeta(key,[old]);
   await receive('B',2);const replay=await db.getMeta(key);
   const stamp='2099-01-01T00:00:00.001Z#lina';
   await receive('B',2,stamp);const water=await db.getMeta(key);
   await receive('C',3,stamp);const history=await db.getMeta(key);
   const latest=await db.getCharacter(id);
   function oldest(entries,role=latest){
    const host=document.createElement('div');roleHistoryView(host,role,entries);
    const row=host.children[host.children.length-1];row.open=true;for(const toggle of row.listeners.toggle)toggle();return row;
   }
   const notice=entries=>oldest(entries).textContent.includes('未记录原件材料');
   const notices=[notice(history),notice([old,{...old,originals:{}}]),notice([{...old,originals:{}},history.at(-1)])];
   await oldest(history).querySelector('button').onclick();
   const raw=(await db.getMeta(rawKey))[rawPath];
   const explicit=[{...old,originals:{}},...(await db.getMeta(key)).slice(1)];
   await db.setMeta(key,explicit);await oldest(explicit,await db.getCharacter(id)).querySelector('button').onclick();
   return {replay,water,history,notices,raw,rawPath,empty:await db.getMeta(rawKey)};
  },
  async savedPermissions(){
   const role=clone(currentCharacter);role.id='grant-gate';role.scriptPermission='allow';role.scriptControlsV026={confirmed:true,network:false};
   role.tavern={mvuAuxUpdateV028:true};role.cardV2.data.extensions.mizuki_smallpack_v06={tavern:{macros:false,sharedRealmV028:true}};
   await db.putCharacter(role);
   const saved=await roleSave(role,{...clone(role),displayName:'合成别名'},'手动编辑');
   const initialized=clone(saved);tavernApplyCardV025(initialized);
   const bad=clone(saved);bad.tavern.sharedRealmV028=true;
   let refused=false;try{await roleSave(saved,bad,'手动编辑');}catch{refused=true;}
   const persisted=await db.getCharacter(role.id);
   return {refused,unchanged:RoleFieldsC1.stable(saved)===RoleFieldsC1.stable(persisted),
    aux:initialized.tavern.mvuAuxUpdateV028,shared:initialized.tavern.sharedRealmV028,storedPermission:persisted.scriptPermission,confirmed:persisted.scriptControlsV026.confirmed,importPermission:initialized.scriptPermission};
  },
  async originalVersions(){
   mzMe={email:'synthetic@example.test'};wsRender=async()=>{};
   const id='original-versions',remoteId='original-remote',rawKey='role-originals:'+id,historyKey=roleHistoryKey(id);
   const prompts=[];let refuse='';
   siteConfirm=async text=>{prompts.push(text);return !refuse||!text.includes(refuse);};
   async function receive(value,rev){
    const pack={};if(value!==null)pack.vendor={label:value};
    const candidate={name:'Lina',cardV2:{data:{name:'Lina',extensions:{mizuki_smallpack_v06:pack}}}};
    return cardReceiveC1({id,remoteId,account:mzMe.email,source:'测试',patch:{remoteId,rev},
     before:await db.getCharacter(id),candidate,originalRole:candidate,explicit:true});
   }
   const state=async()=>({role:await db.getCharacter(id),history:await db.getMeta(historyKey),
    raw:await db.getMeta(rawKey),link:await db.getMeta(mzCardKey(id))});
   await receive('A',1);await receive('B',2);
   db=new MizukiStore(db.db);
   const two=await state();
   await receive('B',2);const replay=await state();
   refuse='其他卡片扩展';let declined=false;try{await receive(null,3);}catch{declined=true;}
   const canceled=await state();refuse='';await receive(null,3);const deleted=await state();
   const entries=deleted.history;entries[0].observedStamps={appearance:'bad-old'};
   await db.setMeta(historyKey,entries);
   const host=document.createElement('div');roleHistoryView(host,await db.getCharacter(id),entries);
   const row=host.children[host.children.length-1];row.open=true;for(const toggle of row.listeners.toggle)toggle();
   const start=await state();refuse='时间证据';await row.querySelector('button').onclick();
   const declinedTime=await state();refuse='确认恢复这些原件';await row.querySelector('button').onclick();
   const declinedRaw=await state();refuse='';await row.querySelector('button').onclick();
   return {two,replay,declined,canceled,deleted,start,declinedTime,declinedRaw,restored:await state(),prompts,preview:row.textContent};
  },
  async historyAndConsent(){
   renderCharacterSettings=()=>{};mzMe={email:'synthetic@example.test'};
   const id='synthetic-receipt',remoteId='remote',stamp='2099-01-01T00:00:00.001Z#old';
   const candidate={name:'Lina 合成',cardV2:{data:{name:'Lina 合成',extensions:{}}},photoReferenceStamp:stamp,
    photoAppearance:{description:'合成',style:'合成画风',references:[{id:'one'}]}};
   candidate.cardV2.data.extensions.mizuki_smallpack_v06={vendor:{meaning:'合成原文'},scriptPermission:'allow'};
   async function receive(body,rev,explicit){
    return cardReceiveC1({id,remoteId,account:mzMe.email,originalRole:body,candidate:body,before:await db.getCharacter(id),source:'云端更新',patch:{remoteId,rev},explicit});
   }
   const first=await receive(candidate,1,true);
   const saved=await roleSave(first,{...clone(first),intro:'合成改动'},'手动编辑');
   const h1=await db.getMeta(roleHistoryKey(id));
   const update={...clone(candidate),intro:'第二次改动'};await receive(update,2,true);
   const h2=await db.getMeta(roleHistoryKey(id));
   const clear={...update,photoAppearance:{description:'',style:'',references:[]},photoReferenceStamp:'2099-01-01T00:00:01.001Z#new'};
   const prior=await db.getCharacter(id);siteConfirm=async()=>false;
   let canceled=false;try{await receive(clear,3,true);}catch{canceled=true;}
   const revAfterCancel=(await db.getMeta(mzCardKey(id))).rev,unchanged=RoleFieldsC1.stable(prior)===RoleFieldsC1.stable(await db.getCharacter(id));
   const prompts=[];siteConfirm=async text=>{prompts.push(text);return true;};await receive(clear,3,true);
   const h3=await db.getMeta(roleHistoryKey(id));
   let invalidBlocked=false;try{await receive({...clear,photoReferenceStamp:'z'},4,true);}catch{invalidBlocked=true;}
   const revAfterInvalid=(await db.getMeta(mzCardKey(id))).rev;
   return {invalidBlocked,revAfterInvalid,originals:await db.getMeta('role-originals:'+id),first,oldStamp:h1.at(-1).card.photoReferenceStamp,
    savedIntro:saved.intro,extra:h2.length-h1.length,canceled,revAfterCancel,unchanged,prompts,actual:h3.at(-1).card.photoAppearance};
  }
 };
 `;
 try{
  fs.writeFileSync(file,fs.readFileSync(HTML_PATH,'utf8').replace('\nstart();',bridge+'\nstart();'));
  const env=await createEnv({htmlPath:file});
  return {api:env.context.reworkTest,cloud:fs.readFileSync(HTML_PATH,'utf8').includes('function cardReceiveC1(')};
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
}
test('D02 history shows both avatar and reference thumbnails without exposing their encoding',async()=>{
 const f=await integrationFixture(),result=f.api.thumbnails();assert.equal(result.count,4);assert.equal(result.visibleBytes,false);
});
test('V2 hydration, import and receipt retain empty extension containers after separating originals',async t=>{
 const f=await integrationFixture();if(!f.cloud)return t.skip('site profile only');
 const results=await f.api.receiveExtensions();
 for(const [index,entry] of results.entries()){
  const route=['hydrate','import','receive'][index];
  assert.deepEqual(JSON.parse(JSON.stringify(entry)),{
   extensions:{mizuki_smallpack_v06:{}},original:{label:'synthetic original'}
  },route);
 }
});
test('V2 projection distinguishes absent containers, empty containers and known contents',()=>{
 for(const extensions of [undefined,{}, {mizuki_smallpack_v06:{}},{mizuki_smallpack_v06:{intro:'kept',vendor:{note:'inert'}}}]){
  const input=lina(),data=input.cardV2.data;
  if(extensions===undefined)delete data.extensions;else data.extensions=extensions;
  const expected=extensions?.mizuki_smallpack_v06?.intro?{mizuki_smallpack_v06:{intro:'kept'}}:extensions;
  const existing=lina();delete existing.cardV2.data.extensions;
  for(const result of [F.snapshot(input),F.plan(null,input).role,F.plan(existing,input).role]){
   const actual=result.cardV2.data;
   assert.equal(Object.hasOwn(actual,'extensions'),extensions!==undefined);
   if(extensions!==undefined)assert.deepEqual(JSON.parse(JSON.stringify(actual.extensions)),expected);
  }
 }
});
test('X1 selecting a newly hydrated card preserves the existing published chat digest',async t=>{
 const f=await integrationFixture();if(!f.cloud)return t.skip('site profile only');
 const data=await f.api.trackerDigest();assert.equal(data.after,data.initial);
 assert.equal(data.revision,'known-local-chat');assert.notEqual(data.revision,data.fromCard);
});
test('X2 local OD import commits the note and ED on the selected existing role',async()=>{
 const f=await integrationFixture(),data=await f.api.importOD();
 assert.equal(data.role.id,data.id);assert.equal(data.role.od.fields.ed,'合成更新');
 assert.equal(data.role.lore[0]?.content,'合成灯塔资料');assert.equal(data.role.supplement,'合成角色补充');
 assert.ok(data.history.length>=2);assert.equal(data.history.at(-1).note,'v0.5b');assert.equal(data.history.at(-1).source,'导入更新');
});
test('N3 D04 D06 normal save then receive has one version and consent is atomic',async t=>{
 const f=await integrationFixture();if(!f.cloud)return t.skip('site profile only');
 const r=await f.api.historyAndConsent();assert.equal(r.savedIntro,'合成改动');assert.equal(r.extra,1);
 assert.equal(r.oldStamp,undefined);assert.equal(Object.values(r.originals)[0].meaning,'合成原文');
 assert.equal(r.first.cardV2.data.extensions?.mizuki_smallpack_v06?.vendor,undefined);
 assert.ok(r.invalidBlocked);assert.equal(r.revAfterInvalid,3);
 assert.ok(r.canceled&&r.unchanged);assert.equal(r.revAfterCancel,2);assert.equal(r.prompts.length,3);
 assert.deepEqual(JSON.parse(JSON.stringify(r.actual)),{description:'',style:'',references:[]});
});


test('R01 R02 originals survive reopening, deletion and restore; cancellation and replay are atomic',async t=>{
 const f=await integrationFixture();if(!f.cloud)return t.skip('site profile only');
 const r=JSON.parse(JSON.stringify(await f.api.originalVersions())),label=raw=>Object.values(raw)[0]?.label;
 assert.deepEqual(r.two.history.map(e=>label(e.originals)),['A','B']);assert.deepEqual(r.two,r.replay);
 assert.ok(r.declined);assert.deepEqual(r.canceled,r.replay);assert.deepEqual(r.deleted.raw,{});
 assert.deepEqual(r.start,r.declinedTime);assert.deepEqual(r.start,r.declinedRaw);
 assert.equal(label(r.restored.raw),'A');assert.equal(label(r.restored.history.at(-1).originals),'A');
 assert.equal(r.restored.role.cardV2.data.extensions.mizuki_smallpack_v06.vendor,undefined);
 assert.equal(r.restored.link.rev,3);assert.ok(r.prompts.some(x=>x.includes('vendor.label')&&x.includes('"A"')&&x.includes('"B"')));
 assert.match(r.preview,/vendor/);assert.ok(r.prompts.some(x=>x.includes('时间证据')));
});
test('R02 invalid evidence survives clipping separately from valid watermarks',()=>{
 const stamp='2099-01-01T00:00:00.001Z#good';
 const mixed=F.observed([{observedStamps:{appearance:'z',met:stamp}}]);
 assert.equal(mixed.appearance,undefined);assert.deepEqual([...mixed.unreliable],['appearance']);
 assert.deepEqual([...F.observed([{observedStamps:mixed}],{appearance:stamp}).unreliable],['appearance']);
 assert.equal(F.observed([]).unreliable,undefined);assert.throws(()=>F.stamp([],NaN,'nonce'),/本机时间/);
});
test('R03 final grant checks preserve local settings and reject a grant introduced after cleanup',()=>{
 const local=lina();local.scriptPermission='allow';local.tavern={mvuAuxUpdateV028:true,depthLimit:3};
 const remote=foreign(lina());packed(remote).tavern.macros=false;
 const dirty=structuredClone(local);dirty.cardV2.data.extensions=structuredClone(remote.cardV2.data.extensions);
 const next=F.plan(dirty,remote).role;F.assertSafe(dirty,next);assert.equal(next.scriptPermission,'allow');
 assert.equal(next.tavern.mvuAuxUpdateV028,true);assert.equal(packed(next).tavern,undefined);
 for(const mutate of [r=>r.tavern.sharedRealmV028=true,r=>packed(r).scriptPermission='allow',r=>r.scriptControlsV026={network:true},r=>r.meta={'mizuki:local-script-trust:v027':true}]){
  const copy=structuredClone(next);mutate(copy);assert.throws(()=>F.assertSafe(dirty,copy));
 }
 for(const [mode,permission,expected] of [['rp','allow','ask'],['rp','deny','deny'],['companion','deny','deny']]){
  const old=structuredClone(local);old.mode=mode;old.scriptPermission=permission;
  const change=structuredClone(old);change.cardV2.data.extensions.regex_scripts=[{id:'synthetic'}];
  F.invalidate(old,change);F.assertSafe(old,change);assert.equal(change.scriptPermission,expected);
 }
 const old=lina();old.scriptPermission='allow';old.od={header:{},fields:{apd:'old'}};
 old.cardV2.data.description='';const after=structuredClone(old);after.od.fields.apd='new';
 // Reconcile obtains the derived description from ODImport before the execution target is compared.
 vm.runInContext("ODImport.definitionText=od=>od.fields.apd==='old'?'':'<script>/* synthetic */</script>'",context);
 try{F.reconcile(old,after);assert.match(after.cardV2.data.description,/synthetic/);
  F.invalidate(old,after);F.assertSafe(old,after);assert.equal(after.scriptPermission,'ask');
 }finally{vm.runInContext("ODImport.definitionText=()=>''",context);}
});
test('R04 name and intro previews separate divergent origins and ignore cache bookkeeping',()=>{
 const a=lina();a.od={header:{name:a.name},fields:{intro:'old'}};
 const ex=a.cardV2.data.extensions;ex.mizuki_od_v08={od:structuredClone(a.od)};a.cardV2.data.creator_notes='old';
 const b=structuredClone(a);b.name=b.cardV2.data.name=b.od.header.name=b.cardV2.data.extensions.mizuki_od_v08.od.header.name='new';
 b.displayName='other';b.od.fields.intro='one';b.cardV2.data.extensions.mizuki_od_v08.od.fields.intro='two';b.cardV2.data.creator_notes='three';
 const labels=F.preview(a,b).map(row=>row.label);assert.equal(labels.filter(x=>x==='名字').length,1);assert.ok(labels.includes('显示名'));
 for(const label of ['简介 · 顶层 OD','简介 · OD 镜像','简介 · V2 作者备注'])assert.ok(labels.includes(label));
 a.lore=[{id:'one',cacheClassV029:{kind:'stable',at:'old',source:'manual'}}];assert.equal(F.preview(a,F.snapshot(a)).length,0);
});
test('R05 nested opaque names use the complete path; tracker revision and format evidence stay local',()=>{
 const r=lina(),ex=r.cardV2.data.extensions;
 for(const k of ['mizuki_smallpack_v06','mizuki_od_v08'])ex[k]={id:'i',mode:'m',createdAt:'c',provider:'p'};
 ex.mizuki_smallpack_v06.tracker={revision:'local metadata'};
 const keys=Object.keys(F.originals(r)).map(s=>JSON.parse(s).at(-1)).sort();
 assert.deepEqual(keys,['createdAt','createdAt','id','id','mode','mode','provider','provider']);
 const update=structuredClone(r);update.cardV2.spec='chara_card_v2';update.cardV2.spec_version='2.0';
 const plan=F.plan(r,update);assert.equal(plan.pending.length,0);assert.equal(plan.role.cardV2.spec_version,'2.0');
});

test('R03 roleSave enforces the final check and benign initialization retains the local grant',async()=>{
 const f=await integrationFixture(),r=await f.api.savedPermissions();
 assert.ok(r.refused&&r.unchanged);assert.equal(r.aux,true);assert.notEqual(r.shared,true);assert.equal(r.storedPermission,'allow');assert.equal(r.confirmed,true);assert.equal(r.importPermission,'ask');
});

test('B1 legacy replay and a higher watermark preserve missing evidence; restoring the oldest version retains current C',async t=>{
 const f=await integrationFixture();if(!f.cloud)return t.skip('site profile only');
 const r=JSON.parse(JSON.stringify(await f.api.legacyMaterials()));
 for(const rows of [r.replay,r.water]){assert.equal(rows.length,1);assert.equal(Object.hasOwn(rows[0],'originals'),false);}
 assert.match(r.water[0].observedStamps.appearance,/2099/);assert.equal(r.history.length,3);
 assert.equal(Object.hasOwn(r.history[0],'originals'),false);assert.equal(r.history[1].source,'更新前本地快照');
 assert.equal(r.history[1].originals[r.rawPath],'B');assert.equal(r.history[2].originals[r.rawPath],'C');
 assert.deepEqual(r.notices,[true,false,false]);assert.equal(r.raw,'C');assert.deepEqual(r.empty,{});
});
for(const [mode,changed,expected] of [['rp',false,'allow'],['rp',true,'ask'],['companion',false,'deny']]){
 test('B2 local file update preserves authority or invalidates it on script change: '+mode+' / '+expected,async()=>{
  const f=await integrationFixture(),r=JSON.parse(JSON.stringify(await f.api.localV2FileUpdate(mode,changed)));
  assert.equal(r.initialized,'ask');assert.ok(r.unchanged);
  const c=r.saved;assert.equal(c.od.fields.ed,'Lina updated ED');assert.equal(c.scriptPermission,expected);
  assert.equal(c.scriptControlsV026.confirmed,!changed);assert.equal(c.scriptControlsV026.network,!changed);
  assert.deepEqual(c.scriptControlsV026.disabledScripts,['disabled-local']);assert.equal(c.tavern.mvuAuxUpdateV028,!changed);
  assert.deepEqual(c.scriptControlsV026.domains,changed?[]:['https://synthetic.example.test']);
  assert.deepEqual(c.scriptRestoredPermissionsV026,changed?undefined:{confirmed:true});
  for(const key of ['mizuki:local-script-trust:v027','mizuki:local-shared-realm:v028'])assert.deepEqual(c.meta[key],changed?undefined:{local:true});
 });
}
test('S1 S2 opaque changes include JSON byte counts and at most three leaf excerpts per original',()=>{
 const path=JSON.stringify(['vendor']),before={a:'甲',b:[0,1],e:true},after={a:'乙',b:[2,3],e:false};
 const [summary]=F.originalChanges({[path]:before},{[path]:after});
 for(const value of [before,after])assert.ok(summary.includes('object，'+Buffer.byteLength(JSON.stringify(value))+' 字节'));
 for(const key of ['vendor.a','vendor.b.0','vendor.b.1','另有 1 处','UTF-8'])assert.ok(summary.includes(key));
 assert.ok(!summary.includes('vendor.e'));assert.equal(F.originalChanges({[path]:before},{[path]:before}).length,0);
 assert.equal(F.originalChanges(null,{[path]:undefined}).length,0);
 const deep=Array.from({length:64}).reduce(o=>({child:o}),{end:true});
 assert.match(F.originalChanges(null,{[path]:deep})[0],/另有 \d+\+ 处/);
 assert.match(F.originalChanges(null,{[path]:Array(3000).fill(1)})[0],/另有 \d+\+ 处/);
 const nested=Array.from({length:10000}).reduce(value=>({child:value}),1);
 const later=JSON.stringify(['later']);
 const summaries=F.originalChanges({[path]:null,[later]:1},{[path]:nested,[later]:2});
 assert.equal(summaries.length,2);assert.match(summaries[1],/later.*1 → 2/s);
 const exhausted=F.originalChanges({}, {[path]:Array(3000).fill(1),[later]:2});
 assert.match(exhausted.at(-1),/1 个扩展键未展开/);
 for(const [a,b] of [[null,nested],[nested,[]],[false,nested]]){
  const [limited]=F.originalChanges({[path]:a},{[path]:b});
  assert.match(limited,/字节数未统计/);assert.match(limited,/另有 [1-9]\d*\+ 处/);assert.ok(!limited.includes('\n\n'));
 }
 const [removed]=F.originalChanges({[path]:[0]},{});
 assert.match(removed,/数组，3 字节 → 缺失，0 字节/);assert.match(removed,/vendor.0/);
});

test('C6 fields and generations use the shipped draft and commit functions',async()=>{
 const context=vm.createContext({structuredClone,TextEncoder,URL});
 for(const name of ['compat/plugins/15924_metadata.js','core/role_fields.js','app/role_draft.js','app/role_commit.js'])
  vm.runInContext(fs.readFileSync(path.join(src,name),'utf8'),context);
 // A synchronous commit double exercises field policy only. The browser suite owns IDB evidence.
 const result=await vm.runInContext(`(async()=>{
  let serial=0,writes=0,refreshes=0,notifications=0;
  const uid=()=>String(++serial),iso=()=>new Date().toISOString();
  const roleSnapshot=r=>RoleFieldsC1.snapshot(r),roleInitial=r=>({number:1,card:roleSnapshot(r)});
  const currentCharacter=null,currentChat=null;
  const reloadCharacters=async()=>{refreshes++;};
  let stored={id:'synthetic-lina',name:'Lina',displayName:'Alias',mode:'rp',cardV2:{data:{name:'Lina',extensions:{}}},
   lore:[{id:'one',cacheClassV029:{kind:'A',source:'import',at:'old'}}],scriptPermission:'allow',scriptControlsV026:{confirmed:true}};
  let versions=[];
  const db={async commitRoleEdit(plan,apply,validate){
   const change=apply(structuredClone(stored),versions);
   if(change){validate(stored,change.role);stored=change.role;versions=change.history;writes++;}
   return structuredClone(stored);
  }};
  Object.assign(globalThis,{uid,iso,roleSnapshot,roleInitial,currentCharacter,currentChat,reloadCharacters,db});
  const D=RoleDraftC6,C=RoleCommitC6,s=D.open(stored);
  C.connect(()=>{notifications++;});
  const result=[];
  D.stage(s,'lore',[{id:'one',cacheClassV029:{kind:'A',source:'manual',at:'new'}}]);
  result.push(!D.dirty(s));
  try{D.set(s,'scriptPermission','allow');result.push(false);}catch{result.push(true);}
  D.set(s,'name','Lina A');D.set(s,'name','Lina');result.push(!D.dirty(s)&&!writes);
  D.set(s,'name','Lina A');
  const job=C.save(s,async()=>{D.set(s,'name','Lina');return true;});
  const [a,b]=await Promise.all([job,C.save(s)]);
  result.push(a===b&&writes===1&&versions.length===2&&D.dirty(s)&&D.view(s).name==='Lina');
  result.push(stored.name==='Lina A'&&stored.cardV2.data.name==='Lina A'&&stored.displayName==='Alias'&&stored.scriptPermission==='allow');
  await C.save(s);result.push(stored.name==='Lina'&&writes===2&&refreshes===2&&notifications===2&&!D.dirty(s));
  D.set(s,'intro','local');stored.supplement='peer';await C.save(s);
  result.push(stored.intro==='local'&&stored.supplement==='peer');
  D.set(s,'intro','changed');stored.intro='concurrent';
  try{await C.save(s);result.push(false);}catch{result.push(D.dirty(s)&&stored.intro==='concurrent'&&writes===3);}
  return result;
 })()`,context);
 assert.deepEqual(Array.from(result),Array(8).fill(true));
});


// Exercise the shipped IIFE against the existing DOM/IDB doubles. The browser
// suite separately drives native image decoding, form events and IndexedDB.
async function runC6ReworkCase(body){
 const {createEnv,HTML_PATH}=require('./app-harness.cjs'),os=require('node:os');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'c6-rework-')),file=path.join(dir,'index.html');
 const bridge=`
 window.c6Rework=async()=>{
  const D=RoleDraftC6,C=RoleCommitC6,F=RoleFieldsC1,assert=window.c6Assert;
  const read=id=>db.getCharacter(id),history=id=>db.getMeta(roleHistoryKey(id));
  const writes=()=>db.db.events.filter(e=>e.mode==='readwrite').length;
  reloadCharacters=async()=>{};renderAll=()=>{};renderCharacterSettings=()=>{};
  const simple=id=>({id,name:'Lina',intro:'A',mode:'rp',cardV2:{data:{name:'Lina',extensions:{}}}});
  const seed=async role=>{await db.putCharacter(role);return D.open(await read(role.id));};
  const control=(host,key)=>[...host.querySelectorAll('input,textarea')].find(el=>el.getAttribute('aria-label')===key);
  const input=(el,v)=>{assert.ok(el);el.value=v;for(const fn of el.listeners.input||[])fn({target:el});};
  return (${body.toString()})();
 };\n`;
 try{
  fs.writeFileSync(file,fs.readFileSync(HTML_PATH,'utf8').replace('\nstart();',bridge+'\nstart();'));
  const e=await createEnv({htmlPath:file});e.context.c6Assert=assert;await e.context.c6Rework();
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}

test('C6 B1 independent changes and later edit generations',()=>runC6ReworkCase(async()=>{
 const s=await seed(simple('synthetic-lina-rebase'));
 D.set(s,'intro','B');D.set(s,'intro','A');
 await db.updateCharacter(s.id,r=>{r.intro='C';});
 assert.equal(D.independent(s,await read(s.id)).overlap.length,0);
 assert.equal(D.view(s).intro,'C');assert.ok(!D.dirty(s)&&!s.touched.has('intro'));
 const n=writes();await C.save(s);assert.equal(writes(),n);
 D.set(s,'supplement','local');D.set(s,'intro','B');D.set(s,'intro','C');
 await db.updateCharacter(s.id,r=>{r.intro='D';});
 assert.equal(D.independent(s,await read(s.id)).overlap.length,0);
 assert.equal(D.view(s).intro,'D');assert.equal(D.view(s).supplement,'local');
 await db.updateCharacter(s.id,r=>{r.supplement='peer';});
 assert.ok(D.independent(s,await read(s.id)).overlap.includes('supplement'));
 D.close(s);const next=D.open(await read(s.id));
 D.set(next,'intro','E');await C.save(next,async()=>{D.set(next,'intro','D');return true;});
 assert.equal((await read(s.id)).intro,'E');assert.equal(D.view(next).intro,'D');assert.ok(D.dirty(next));
 await C.save(next);assert.equal((await read(s.id)).intro,'D');assert.ok(!next.touched.size);
}));

test('C6 B3 builtin editor uses synthetic defaults and materializes complete OD and V2 once',()=>runC6ReworkCase(async()=>{
 Object.assign(CARD,{apd:'Synthetic APD',ed:'Synthetic ED',scenario:'Scene',intro:'Synthetic listing',greeting_en:'Hello',greeting_zh:'合成问候'});
 // O1 (approved): only a record carrying the current builtInRev edits through the built-in CARD defaults.
 const role={...simple('synthetic-builtin'),builtIn:true,builtInRev:BUILTIN_CARD_REV};delete role.intro;
 const s=await seed(role),host=document.createElement('main');
 const paint=()=>{host.replaceChildren();roleEditor(host,role,s);};
 paint();assert.ok(!D.dirty(s));assert.equal(control(host,'补充性格细节 Additional Personality Details（APD）').value,'Synthetic APD');
 input(control(host,'补充性格细节 Additional Personality Details（APD）'),'Edit');paint();assert.equal(control(host,'补充性格细节 Additional Personality Details（APD）').value,'Edit');
 input(control(host,'补充性格细节 Additional Personality Details（APD）'),'Synthetic APD');assert.ok(!D.dirty(s));
 const n=writes();await C.save(s);assert.equal(writes(),n);assert.ok(!(await read(s.id)).od);
 input(control(host,'补充性格细节 Additional Personality Details（APD）'),'New synthetic APD');input(control(host,'开场白 · 1'),'New synthetic greeting');
 paint();assert.equal(control(host,'开场白 · 1').value,'New synthetic greeting');
 await C.save(s);const saved=await read(s.id),od=saved.od;
 assert.equal(od.header.name,'Lina');assert.equal(od.fields.ed,'Synthetic ED');assert.equal(od.greetings[1].text,'合成问候');
 assert.equal(od.greetings[0].text,'New synthetic greeting');assert.equal(saved.cardV2.data.first_mes,od.greetings[0].text);
 assert.equal(saved.cardV2.data.description,ODImport.definitionText(od));assert.equal(od.fields.apd,'New synthetic APD');
 assert.equal(F.stable(ODImport.fromV2(saved.cardV2).od),F.stable(od));assert.equal((await history(s.id)).length,2);
 const separate=await seed({...role,id:'synthetic-builtin-listing',intro:'Independent listing'});
 D.set(separate,'od.fields.apd','Edited');await C.save(separate);
 assert.equal((await read(separate.id)).intro,'Independent listing');
}));

test('C6 B4 invalid retrieval values are rejected before writes',()=>runC6ReworkCase(async()=>{
 const role=simple('synthetic-retrieval'),s=await seed(role),n=writes();
 for(const [k,v] of [['mode','unknown'],['mode','constructor'],['budget',499],['budget',16001],['budget',800.5],['budget',NaN],
  ['excerptBudget',0],['excerptBudget',16001],['timeout',31],['timeout',Infinity],['chapterEvery',4],['chapterEvery',201],['timeout',' ']]){
  const path='referenceSettings.'+k;D.set(s,path,v);
  await assert.rejects(C.save(s),/检索/);assert.equal(writes(),n);D.set(s,path,undefined);
 }
 D.set(s,'referenceSettings.budget',500);D.set(s,'referenceSettings.timeout',30);await C.save(s);
 assert.equal((await read(s.id)).referenceSettings.budget,500);
 const companion=await seed({...role,id:'synthetic-companion-retrieval',mode:'companion',scriptPermission:'deny'});
 D.set(companion,'referenceSettings.chapterEvery',40);const m=writes();await assert.rejects(C.save(companion),/RP/);assert.equal(writes(),m);
}));

test('C6 B5 mirrored intro follows both editors and preserves an independent listing',()=>runC6ReworkCase(async()=>{
 const od={version:1,header:{name:'Lina'},fields:{apd:'Synthetic',ed:'Synthetic',intro:'A',scenario:'Scene',notes:''},greetings:[],sources:[],mapping:{}};
 for(const independent of [false,true]){
  const role={...simple('synthetic-intro-'+independent),od,cardV2:ODImport.toV2(od,null),intro:independent?'listing':'A'};
  const s=await seed(role),host=document.createElement('main');
  const card=()=>{host.replaceChildren();roleEditor(host,role,s);return control(host,'公开简介 Public Description（Intro）');};
  const supplement=()=>{host.replaceChildren();RoleEditorsC6.supplement(host,s);return host.querySelector('textarea');};
  input(card(),'B');assert.equal(supplement().value,independent?'listing':'B');
  if(!independent){input(supplement(),'A');assert.equal(card().value,'A');assert.ok(!D.dirty(s));input(card(),'B');}
  input(supplement(),'C');assert.equal(card().value,independent?'B':'C');await C.save(s);
  const saved=await read(s.id);assert.equal(saved.intro,'C');assert.equal(saved.od.fields.intro,independent?'B':'C');
  assert.equal(saved.cardV2.data.creator_notes,saved.od.fields.intro);
 }
}));

test('C6 N1 zero-write normalization and immutable per-generation authorization receipts',()=>runC6ReworkCase(async()=>{
 const s=await seed(simple('synthetic-noop')),n=writes();
 D.set(s,'name','Lina ');const noop=await C.save(s);assert.equal(noop.status,'没有待保存的修改');assert.ok(!D.dirty(s));assert.equal(n,writes());
 D.set(s,'name','Lina ');const busy=C.save(s);D.set(s,'name','Later');await busy;
 assert.equal(writes(),n);assert.equal(D.view(s).name,'Later');assert.ok(D.dirty(s));
 s.authorization.add('network');const receipt=await C.save(s);assert.equal(await C.save(s),receipt);
 s.authorization.clear();assert.ok(receipt.authorization.has('network'));assert.notEqual(await C.save(s),receipt);
 s.authorization.add('network');D.set(s,'name','Later ');assert.notEqual(await C.save(s),receipt);
 D.set(s,'name',undefined);await assert.rejects(C.save(s),/名字/);
}));

test('C6 R1 intro controls follow the saved generation and independent changes',()=>runC6ReworkCase(async()=>{
 const od={version:1,header:{name:'Lina'},fields:{apd:'Synthetic',ed:'Synthetic',intro:'A',scenario:'Scene',notes:''},greetings:[],sources:[],mapping:{}};
 const open=(id,shared=false)=>seed({...simple('synthetic-r1-'+id),od,cardV2:ODImport.toV2(od,null),intro:shared?'A':'listing'});
 const host=document.createElement('main');
 const listing=s=>{host.replaceChildren();RoleEditorsC6.supplement(host,s);return host.querySelector('textarea');};
 const card=s=>{host.replaceChildren();roleEditor(host,s.base,s);return control(host,'公开简介 Public Description（Intro）');};
 const pair=(role,a,b)=>{assert.equal(role.intro,a);assert.equal(role.od.fields.intro,b);};
 const saved=await open('commit');
 input(listing(saved),'A');
 await C.save(saved,async()=>{input(listing(saved),'local');return true;});
 pair(await read(saved.id),'A','A');assert.equal(card(saved).value,'local');assert.equal(listing(saved).value,'local');
 assert.ok(D.dirty(saved));assert.ok(!saved.touched.has('intro'));input(listing(saved),'A');
 assert.equal(card(saved).value,'A');assert.equal(listing(saved).value,'A');assert.ok(!D.dirty(saved));
 const committed=await read(saved.id),versions=await history(saved.id),w=writes();
 assert.equal(versions.length,2);await C.save(saved);assert.equal(writes(),w);
 assert.equal(F.stable(await read(saved.id)),F.stable(committed));assert.equal(F.stable(await history(saved.id)),F.stable(versions));

 for(const shared of [false,true]){
  const s=await open('independent-'+shared,shared);
  input(listing(s),'local');
  await db.updateCharacter(s.id,r=>{r.od.fields.intro=shared?'split':'listing';});
  const latest=await read(s.id),before=writes();
  assert.ok(D.independent(s,latest).overlap.includes('intro'));
  assert.equal(listing(s).value,'local');assert.ok(D.dirty(s));assert.equal(writes(),before);
  input(listing(s),s.base.intro);assert.ok(!D.dirty(s));input(controlForSupplement(s),'other');
  assert.equal(D.independent(s,latest).overlap.length,0);
  assert.equal(listing(s).value,latest.intro);assert.equal(card(s).value,latest.od.fields.intro);
  assert.equal(D.view(s).supplement,'other');input(controlForSupplement(s),'');assert.ok(!D.dirty(s));
  const h=F.stable(await history(s.id));await C.save(s);assert.equal(writes(),before);
  assert.equal(F.stable(await read(s.id)),F.stable(latest));assert.equal(F.stable(await history(s.id)),h);
 }
 function controlForSupplement(s){listing(s);return host.querySelectorAll('textarea')[1];}
 // A disjoint peer change can split the shared field while this generation saves.
 for(const [label,edit] of [['list',listing],['od',card]]){
  const s=await open('split-'+label,true);input(controlForSupplement(s),'saved sibling');
  await C.save(s,async()=>{
   input(edit(s),'typed');
   await db.updateCharacter(s.id,r=>{r.intro='peer';});
   return true;
  });
  pair(await read(s.id),'peer','A');pair(D.view(s),label==='list'?'typed':'peer',label==='od'?'typed':'A');
  const n=writes(),h=F.stable(await history(s.id));input(edit(s),label==='list'?'peer':'A');
  assert.ok(!D.dirty(s));await C.save(s);assert.equal(writes(),n);assert.equal(F.stable(await history(s.id)),h);
 }
 // Two independent later values include an explicit return to the OLD listing.
 for(const choice of ['使用列表简介','使用OD 简介','恢复已保存的简介']){
  const s=await open('collision-'+choice);input(listing(s),'A');
  await C.save(s,async()=>{input(card(s),'OD candidate');input(listing(s),'listing');return true;});
  const n=writes();assert.ok(D.dirty(s));await assert.rejects(C.save(s),/核对/);assert.equal(writes(),n);
  runUI=fn=>fn();listing(s);assert.ok(host.textContent.includes('listing')&&host.textContent.includes('OD candidate'));
  await host.querySelectorAll('button').find(b=>b.textContent===choice).onclick();
  const value=choice==='使用列表简介'?'listing':choice==='使用OD 简介'?'OD candidate':'A';
  assert.equal(card(s).value,value);assert.equal(listing(s).value,value);assert.equal(D.dirty(s),value!=='A');
  await C.save(s);pair(await read(s.id),value,value);assert.equal((await history(s.id)).length,value==='A'?2:3);
 }
}));

test('C6 local preference, legacy adapter, OD header and independent blockers',()=>runC6ReworkCase(async()=>{
 const od={version:1,header:{name:'Lina'},fields:{apd:'Synthetic',ed:'Synthetic',intro:'A'},greetings:[],sources:[],mapping:{}};
 const s=await seed({...simple('synthetic-narrow'),od,cardV2:ODImport.toV2(od,null)}),before=await read(s.id);
 D.set(s,'hideOdGreetingTitle',true);await C.save(s);
 const after=await read(s.id);assert.equal(after.hideOdGreetingTitle,true);assert.equal(after.cardVersion,before.cardVersion);
 assert.ok(!(await history(s.id))?.length);
 const n=writes(),options={draft:s};
 await assert.rejects(roleSave(after,{...after,name:'Changed'},'恢复版本','',options),/手动/);
 await assert.rejects(roleSave(after,{...after,scriptPermission:'allow'},'手动编辑','',options),/不能保存/);
 assert.equal(writes(),n);assert.ok(!D.dirty(s));
 const root=document.createElement('main');document.body.append(root);
 root.contains=el=>{for(;el;el=el.parentElement)if(el===root)return true;return false;};
 for(const id of ['saveODHeader','odc_name','odc_age'])root.append($(id));
 currentCharacter=after;RoleEditorsC6.attach(root,s);RoleEditorsC6.bindHeader(s);
 $('odc_age').value='30';$('odc_age').oninput();$('odc_name').value='Header Lina';
 $('odc_occupation').value='Detached';await saveODHeader();
 assert.equal(D.view(s).name,'Header Lina');assert.equal(D.view(s).od.header.age,'30');
 assert.ok(!D.view(s).od.header.occupation);assert.equal(writes(),n);
 assert.ok(D.independent(s,{...after,mode:'companion'}).overlap.includes('mode'));
 let release;const task=D.file(s,'avatar',()=>new Promise(r=>release=r),()=>{});
 await Promise.resolve();assert.ok(D.independent(s,after).overlap.includes('files'));release();await task;
 assert.equal(writes(),n);assert.equal((await read(s.id)).name,'Lina');
}));


test('C6 B2 and N2 redraw while reference photo is pending',()=>runC6ReworkCase(async()=>{
 const role=simple('synthetic-lina-photo');
 const make=id=>({id,name:id+'.png',label:id,data:'data:image/jpeg;base64,/9j/2Q==',width:1,height:1});
 role.photoAppearance={description:'',style:'',references:[make('old'),make('remove')]};
 const s=await seed(role),host=document.createElement('main');document.body.append(host);
 currentCharacter=await read(s.id);host.contains=el=>{for(;el;el=el.parentElement)if(el===host)return true;return false;};
 runUI=fn=>fn();
 const paint=()=>{host.replaceChildren();RoleEditorsC6.attach(host,s);renderPhotoAppearance(host,role,s);};
 const rows=()=>host.querySelectorAll('.sent-attachment');
 const labels=()=>rows().map(row=>row.querySelector('input'));
 const list=()=>D.view(s).photoAppearance.references;
 let finish;readReferencePhoto=()=>new Promise(resolve=>{finish=resolve;});
 paint();const stale=labels()[0],picker=host.querySelectorAll('input').find(el=>el.type==='file');
 picker.files=[{name:'synthetic.png'}];picker.onchange();const pending=s.tasks.get('photoAppearance.references').promise;
 await Promise.resolve();paint();assert.equal(rows().length,2);finish(make('new'));await pending;
 assert.equal(rows().length,3);stale.value='outdated';stale.oninput();assert.equal(list()[0].label,'old');
 const current=labels()[0];current.value='  edited  ';current.oninput();
 await rows()[1].querySelector('button').onclick();
 assert.equal(list().length,2);assert.equal(list()[0].label,'  edited  ');assert.equal(list()[1].id,'new');
 assert.equal(labels()[0].value,'  edited  ');assert.equal(labels()[1].value,'new');
 assert.equal((await read(s.id)).photoAppearance.references[1].id,'remove');
 await C.save(s);const saved=(await read(s.id)).photoAppearance.references;
 assert.equal(saved[0].label,'edited');assert.equal(saved[1].id,'new');
 // Confirmation belongs to the mounted panel that opened it.
 D.set(s,'avatar','data:image/png;base64,AA==');paint();
 let confirm;siteConfirm=()=>new Promise(resolve=>{confirm=resolve;});
 const n=writes(),epoch=s.inputEpoch;
 const pendingConfirm=host.querySelectorAll('button').find(b=>b.textContent==='用头像当参考照').onclick();
 paint();confirm(true);await pendingConfirm;
 assert.equal(s.tasks.size,0);assert.equal(s.inputEpoch,epoch);assert.equal(writes(),n);
 assert.equal(list().length,2);
}));
test('F12 unknown top-level card data keys do not break the extension scan',()=>{
 const role={name:'Lina',cardV2:{data:{name:'Lina',nickname:'合成昵称',extensions:{vendor:{a:1}}}}};
 const rows=F.entries(role);
 assert.ok(rows.some(f=>f.unknown&&f.parts.join('.')==='cardV2.data.nickname'));
 assert.ok(rows.some(f=>f.unknown&&f.parts.join('.')==='cardV2.data.extensions.vendor'));
 assert.ok(rows.every(f=>typeof f.path==='string'));
});
