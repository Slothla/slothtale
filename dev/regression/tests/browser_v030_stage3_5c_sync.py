"""Chromium + native IndexedDB, synthetic Lina, two isolated profiles and an in-memory card service."""
import argparse
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
BRIDGE = r"""
window.personaPassTest=async()=>{
 db=await MizukiStore.open({name:'synthetic-persona-pass'});
 mzMe={email:'synthetic@example.test'};
 const requests=[];
 syncAdapterV030=()=>({
  list:async(kind,cursor)=>({rows:[],cursor}),
  get:async(kind,id)=>{requests.push(['get',kind,id]);throw Object.assign(Error('missing'),{status:404});},
  put:async(kind,id,data)=>{requests.push(['put',kind,id,data.body.kind]);}
 });
 // A saved opt-in alone cannot create a book while restoring legacy data.
 mzPrefs.syncPersonas=true;
 await mzPass();
 if(state.settings.personaProfiles||requests.length)throw Error('synced an absent book');
 state.settings=normalizeSettings({userName:'Lina 合成',userPersona:'旧人设'});
 const original=JSON.stringify(state.settings.personaProfiles);
 for(const prefs of [{},{syncPersonas:false}]){
  mzPrefs=prefs;
  await mzPass();
  if(requests.length||JSON.stringify(state.settings.personaProfiles)!==original)throw Error('persona sync without consent');
 }
 mzPrefs.syncPersonas=true;
 await mzPass();
 const key='mz_personas_v1_'+await mzDigest(mzMe.email);
 if(JSON.stringify(requests)!==JSON.stringify([['get','cards',key],['put','cards',key,'persona-v1']]))throw Error('first sync after opt-in');
};
window.c1Test=async function(stage,state={}){
 const check=(value,msg)=>{if(!value)throw Error(msg);};
 const account='synthetic@example.test',id='synthetic-lina',remoteId='synthetic-card';
 mzMe={email:account};
 db=await MizukiStore.open({name:'c1-synthetic-'+state.device});
 const rows=state.rows||{},linkKey=mzCardKey(id);
 syncAdapterV030=()=>({
  get:async(_,key)=>{if(!rows[key])throw Object.assign(Error('missing'),{status:404});return clone(rows[key]);},
  put:async(_,key,payload)=>{
   check((rows[key]?.rev||0)===payload.baseRev,'base revision');
   return rows[key]={...clone(payload),id:key,rev:payload.baseRev+1};
  },
  list:async()=>({rows:Object.values(rows)})
 });
 renderCharacters=()=>{};reloadCharacters=async()=>{};wsRender=async()=>{};
 mzSchedule=()=>{};siteConfirm=async()=>true;runUI=fn=>fn();flushEdits=async()=>{};
 const red={description:'红色 · 合成',style:'合成',references:[]},blue={...red,description:'蓝色 · 合成'};
 const old='2099-01-01T00:00:00.001Z#old',later='2099-01-01T00:00:00.002Z#later';
 const baseline={id,name:'Lina 合成',mode:'companion',cardV2:{data:{name:'Lina 合成',extensions:{}}},
  photoAppearance:red,photoReferenceStamp:old,companionSettings:{met:'2021-01-01',tailRounds:8,anniversaries:[],weatherCity:'合成甲'},
  companionFieldStamps:Object.fromEntries(RoleFieldsC1.companion.map(k=>[k,old]))};
 const latest={...clone(baseline),photoAppearance:blue,photoReferenceStamp:later,
  companionSettings:{met:'2022-01-01',tailRounds:9,anniversaries:[{date:'01-01',name:'合成'}],weatherCity:'合成乙'},
  companionFieldStamps:Object.fromEntries(RoleFieldsC1.companion.map(k=>[k,later]))};
 const dataRow=(body,rev)=>({id:remoteId,body,rev,owner:account,visibility:'private'});
 const get=()=>db.getCharacter(id);
 const receive=(body,rev,before)=>cardReceiveC1({id,before,candidate:body,account,remoteId,source:'云端更新',patch:{remoteId,visibility:'private',rev}});
 const blockedStamp='2199-12-30T00:00:00Z#guard';
 const checkRed=role=>{
  check(role.photoAppearance.description===red.description&&role.photoReferenceStamp>blockedStamp,'appearance reverted');
  for(const key of RoleFieldsC1.companion)check(RoleFieldsC1.stable(role.companionSettings[key])===RoleFieldsC1.stable(baseline.companionSettings[key])&&role.companionFieldStamps[key]>later,'reverted '+key);
 };
 if(stage==='owner'){
  const hostile=clone(baseline),grants={mvuAuxUpdateV028:true,sharedRealmV028:true,companionMacros:true,companionRegex:true,depthLimit:99};
  hostile.scriptPermission='allow';hostile.builtIn=true;hostile.tavern=grants;
  hostile.scriptControlsV026={confirmed:true,network:true,generate:true,editHistory:true,injectPrompt:true,domains:['https://synthetic.example.test']};
  hostile.cardV2.data.extensions.mizuki_smallpack_v06={vendor_example:{label:'合成原文'},scriptPermission:'allow',tavern:grants,scriptControlsV026:hostile.scriptControlsV026};
  const inspect=role=>{
   const copy=clone(role);tavernApplyCardV025(copy);
   check(copy.scriptPermission!=='allow'&&!copy.scriptControlsV026?.confirmed&&!copy.scriptControlsV026?.network,'inherited script consent');
   for(const key of Object.keys(grants))check(copy.tavern?.[key]!==grants[key],'inherited '+key);
  };
  const imported=await cloudImportCardV024({...dataRow(hostile,1),id:'synthetic-source'},false);
  inspect(await db.getCharacter(imported));
  check(!(await db.getMeta(mzCardKey(imported))).remoteId,'copy acquired ownership');
  const stub='synthetic-stub',stubLocal='synthetic-hydrated';
  rows[stub]={...dataRow(hostile,1),id:stub};
  await cloudHydrateRoleV029(stub,{localId:stubLocal,unhide:false,explicit:true});
  check(Object.values(await db.getMeta('role-originals:'+stubLocal)).some(v=>v.label==='合成原文'),'missing opaque original');
  check(!(await db.getCharacter(stubLocal)).cardV2.data.extensions.mizuki_smallpack_v06?.vendor_example,'opaque original active');
  inspect(await db.getCharacter(stubLocal));check((await db.getMeta(roleHistoryKey(stubLocal))).length===1,'missing initial history');
  const existing=await db.getCharacter(imported);characters=[existing];
  roleChooseImport=async()=>({mode:'update',id:imported});
  cloudConflictChoiceV024=async plan=>new Set(plan.conflicts.map(c=>c.key));
  await cloudImportCardV024({...dataRow({...hostile,intro:'接收测试'},2),id:'synthetic-source'},false);inspect(await db.getCharacter(imported));
  // Inspect the persisted result after the legacy import initializer too.
  check(!(await db.getCharacter(imported)).builtIn,'import marked built in');
  const current=await db.getCharacter(imported),unsafeHistory=[{number:1,at:old.split('#')[0],source:'合成旧版本',card:hostile}];
  await db.setMeta(roleHistoryKey(imported),unsafeHistory);
  const legacyView=document.createElement('div');roleHistoryView(legacyView,current,unsafeHistory);
  const oldRow=legacyView.querySelector('details');oldRow.open=true;oldRow.dispatchEvent(new Event('toggle'));
  await oldRow.querySelector('button').onclick();inspect(await db.getCharacter(imported));
  for(const target of ['characters','history','association']){
   const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,...args){
    if(this.name===target||this.name==='meta'&&value.key===(target==='history'?roleHistoryKey(id):target==='association'?linkKey:''))throw new DOMException('synthetic quota','QuotaExceededError');
    return put.call(this,value,...args);
   };
   let rejected=false;try{await receive(baseline,1,null);}catch(e){if(e.name!=='QuotaExceededError')throw e;rejected=true;}finally{IDBObjectStore.prototype.put=put;}
   check(rejected&&!await get()&&!await db.getMeta(linkKey)&&!await db.getMeta(roleHistoryKey(id)),'partial write '+target);
  }
  await receive(baseline,1,null);
  const stale=await get();
  await db.updateCharacter(id,r=>{r.intro='合成本机草稿';});
  let rejected=false;try{await receive(latest,2,stale);}catch{rejected=true;}
  check(rejected&&(await get()).intro==='合成本机草稿'&&(await db.getMeta(linkKey)).rev===1,'late download');
  await receive(latest,2,await get());await receive(latest,2,await get());
  const savedBefore=await get(),historyBefore=await db.getMeta(roleHistoryKey(id));
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(value,...args){
   if(this.name==='meta'&&value.key===linkKey)throw new DOMException('synthetic quota on update','QuotaExceededError');
   return put.call(this,value,...args);
  };
  let diskFull=false;try{await receive({...latest,intro:'未提交的合成值'},3,savedBefore);}catch(e){if(e.name!=='QuotaExceededError')throw e;diskFull=true;}
  finally{IDBObjectStore.prototype.put=put;}
  check(diskFull&&RoleFieldsC1.stable(savedBefore)===RoleFieldsC1.stable(await get())&&RoleFieldsC1.stable(historyBefore)===RoleFieldsC1.stable(await db.getMeta(roleHistoryKey(id)))&&(await db.getMeta(linkKey)).rev===2,'split update');
  const history=await db.getMeta(roleHistoryKey(id));
  check(history.length===3&&history[1].card.intro==='合成本机草稿','history/replay');
  const deletion={...clone(latest),photoAppearance:{...blue,description:''},photoReferenceStamp:blockedStamp};
  await receive(deletion,3,await get());
  check((await get()).photoAppearance.description===blue.description&&(await get()).photoReferenceStamp===later,'guard did not hold previous value');
  for(let n=0;n<35;n++){
   const current=await get();await roleSave(current,{...clone(current),intro:'合成轮次 '+n},'手动编辑');
  }
  const clipped=await db.getMeta(roleHistoryKey(id));
  check(clipped.length===31&&clipped.at(-1).observedStamps.appearance===blockedStamp,'watermark after clipping');
  check(clipped.every(e=>!Object.hasOwn(e.card,'photoReferenceStamp')),'stamp in content snapshot');
  rows[remoteId]=dataRow(latest,3);
  const photoId=await privateAppearanceIdV027(remoteId);
  rows[photoId]={...dataRow(privateAppearanceBodyV027(deletion,remoteId),1),id:photoId};
  const host=document.createElement('div');document.body.append(host);roleHistoryView(host,await get(),clipped);
  const row=host.querySelector('details:last-child');row.open=true;row.dispatchEvent(new Event('toggle'));
  row.querySelector('input').checked=true;await row.querySelector('button').onclick();
  checkRed(await get());inspect(await get());await syncPrivateAppearanceV027(id,remoteId);
  check(rows[remoteId].rev===4,'existing companion upload');return {rows,device:state.device};
 }
 if(stage==='reload'){checkRed(await get());return true;}
 if(stage==='peer'){
  await receive(latest,2,null);
  await pullCompanionRoleFields();await syncPrivateAppearanceV027(id,remoteId);
  checkRed(await get());return true;
 }
 throw Error('unknown stage');
};
"""

C2_BRIDGE = r"""
window.c2Open=async function(){
 mzMe={email:'synthetic@example.test'};
 db=await MizukiStore.open({name:'c2-shared-tabs'});
 const id='synthetic-race-lina';
 renderCharacters=()=>{};syncPrivateAppearanceV027=async()=>{};mzNoteCompanionSave=()=>{};
 const wait=name=>new Promise(resolve=>{window[name]=resolve;});
 const reserve=cardReserveV035;
 cardReserveV035=async(...args)=>{await wait('reserveNow');return reserve(...args);};
 syncAdapterV030=()=>({
  get:async(kind,key)=>{const row=await c2Service(['get',key]);if(!row)throw Object.assign(Error('missing'),{status:404});return row;},
  put:async(kind,key,payload)=>{
   const link=await db.getMeta(mzCardKey(id));
   if((link.remoteId||link.pendingId)!==key||!link.cardSyncV035?.inFlight)throw Error('PUT before durable reservation');
   window.networkEvidence=link;await wait('sendNow');
   const row=await c2Service(['put',key,payload]);
   if(row.conflict)throw Object.assign(Error('race'),{status:409});return row;
  }
 });
 window.c2Start=()=>{delete window.sendNow;delete window.reserveNow;window.c2Result=mzCardJob('write:'+id,()=>mzPublishCard(id,'private'));};
 window.c2Link=()=>db.getMeta(mzCardKey(id));
 window.c2Seed=()=>db.putCharacter({id,name:'Lina',intro:'v1',cardV2:{data:{name:'Lina'}}});
 window.c2Edit=(intro='v2')=>db.updateCharacter(id,r=>{r.intro=intro;});
};
"""

def concurrent_tabs(browser, html, late=None):
    rows, trace = {}, []
    def service(_, args):
        action, key, *rest = args
        if action == 'get':
            trace.append(('get',key,rows.get(key,{}).get('rev',0)))
            return rows.get(key)
        payload, = rest
        if payload['baseRev'] != rows.get(key, {}).get('rev', 0):
            trace.append(('409',key,payload['baseRev']))
            return {'conflict': True}
        rows[key] = {**payload, 'rev': payload['baseRev'] + 1, 'id': key}
        return rows[key]
    with browser.new_context(service_workers='block') as context:
        context.expose_binding('c2Service', service)
        context.route('**/*', lambda r: r.fulfill(body=html,content_type='text/html; charset=utf-8')
                      if r.request.url=='https://slothtale.test/' else r.abort())
        a,b=context.new_page(),context.new_page()
        for tab in (a,b):
            tab.goto('https://slothtale.test/')
            tab.evaluate('c2Open()')
        a.evaluate('c2Seed()')
        if late:
            def begin(tab, reserve=True):
                tab.evaluate('c2Start()')
                if reserve:
                    tab.wait_for_function('typeof reserveNow==="function"')
                    tab.evaluate('reserveNow()')
                tab.wait_for_function('typeof sendNow==="function"')
            def deliver(tab):
                tab.evaluate('sendNow()')
                return tab.evaluate('c2Result')
            base_rev=0
            if late=='update':
                a.evaluate("c2Edit('v0')")
                begin(a);deliver(a)
                a.evaluate("c2Edit('v1')")
                base_rev=1
            begin(a)
            initial=a.evaluate('c2Link()')['cardSyncV035']['inFlight']
            b.evaluate('c2Edit()')
            trace.clear()
            begin(b,reserve=False)
            rid=initial['remoteId']
            assert ('get',rid,base_rev) in trace
            held=b.evaluate('c2Link()')['cardSyncV035']['inFlight']
            assert all(held[k]==initial[k] for k in ('intentId','remoteId','digest','baseRev'))
            assert len(held['alternatives'])==1 and held['alternatives'][0]['digest']!=initial['digest']
            assert deliver(a)==rid and deliver(b)==rid and ('409',rid,base_rev) in trace
            state=b.evaluate('c2Link()')['cardSyncV035']
            assert state['pending'] is None and state['inFlight'] is None and state['needsUpload']
            assert state['basis']['receipt']==initial['intentId'] and rows[rid]['body']['intro']=='v1'
            b.reload();b.evaluate('c2Open()')
            begin(b);assert deliver(b)==rid
            assert list(rows)==[rid] and rows[rid]['rev']==base_rev+2 and rows[rid]['body']['intro']=='v2'
            print('PASS B1 late second tab',late)
            return
        for tab in (a,b):
            tab.evaluate('c2Start()')
            tab.wait_for_function('typeof reserveNow==="function"')
        for tab in (a,b):
            tab.evaluate('reserveNow()')
            tab.wait_for_function('typeof sendNow==="function"')
        first,second=(tab.evaluate('networkEvidence') for tab in (a,b))
        assert first['pendingId']==second['pendingId']
        assert first['cardSyncV035']['inFlight']==second['cardSyncV035']['inFlight'] and not rows
        b.evaluate('c2Edit()')
        a.evaluate('sendNow()')
        rid=a.evaluate('c2Result')
        b.evaluate('sendNow()')
        assert b.evaluate('c2Result')==rid
        state=b.evaluate('c2Link()')['cardSyncV035']
        assert list(rows)==[rid] and rows[rid]['body']['intro']=='v1'
        assert state['basis']['rev']==1 and state['inFlight'] is None and state['needsUpload']
        b.reload()
        b.evaluate('c2Open()')
        b.evaluate('c2Start()')
        b.wait_for_function('typeof reserveNow==="function"')
        b.evaluate('reserveNow()')
        b.wait_for_function('typeof sendNow==="function"')
        b.evaluate('sendNow()')
        assert b.evaluate('c2Result')==rid and rows[rid]['body']['intro']=='v2' and len(rows)==1
    print('PASS SYNC-05/06 real Chromium shared IDB, two tabs, conditional duplicate, reopen and v2')

C3_BRIDGE = r"""
window.c3Open=async function(seed){
 const id='lina-c3a',other='lina-c3a-target',remoteId='lina-owned-c3a',account='lina-c3a@example.test';
 delete document.body.dataset.opening;db=await MizukiStore.open({name:'c3a-native'});mzMe={email:account};
 mzManifest={chats:{},companions:{}};mzCards.clear();let offline=true,tombstone=false,trace=[];
 const role=()=>db.getCharacter(id),life=()=>db.getMeta('role-lifecycle:v035:'+id);
 const render=async()=>{characters=await db.listCharacters();};reloadCharacters=render;
 renderCharacterSettings=()=>{};renderAll=()=>{};refreshList=async()=>{};wsRender=async()=>{};
 mzSchedule=()=>{};flushEdits=async()=>{};siteConfirm=async()=>true;wsGo=async()=>{};
 runUI=async fn=>{try{return await fn();}catch(e){window.c3Error=e.message;throw e;}};
 const fixture={id,name:'Lina 合成角色',mode:'rp',cardV2:{data:{name:'Lina 合成角色',description:'合成灯塔日志'}},
  intro:'合成初稿',lore:[],createdAt:iso(),updatedAt:iso()};
 const peer={...fixture,id:other,name:'Lina 合成目标'};
 if(seed){
  await db.putCharacter(fixture);await db.putCharacter(peer);await db.setMeta('companion:'+id,{schema:2,open:[{text:'合成记忆'}]});
  await db.setMeta(mzCardKey(id),{remoteId,visibility:'private',rev:1});
  await db.putChat({id:'c3a-chat',title:'合成对话',characterId:id,messages:[],createdAt:iso(),updatedAt:iso()});
 }
 const link=await db.getMeta(mzCardKey(id));if(link)mzCards.set(id,link);
 await render();
 syncAdapterV030=()=>({
  get:async(kind,key)=>{trace.push(['get',kind,key]);if(offline)throw Error('offline');
   return {id:key,rev:tombstone?2:1,owner:account,visibility:'private',body:clone(fixture),deleted:tombstone};},
  list:async()=>({rows:[]}),
  put:async(kind,key)=>{trace.push(['put',kind,key]);throw Error('unexpected PUT');},
  remove:async(kind,key)=>{trace.push(['delete',kind,key]);throw Error('unexpected DELETE');}
 });
 const host=wsEl(document.body,'section');host.id='c3a-host';
 window.c3={
  state:async()=>({life:await life(),role:await role(),link:await db.getMeta(mzCardKey(id)),archive:await db.getMeta('companion:'+id),chat:await db.getChat('c3a-chat'),trace}),
  late:async()=>{
   const r={...fixture,id:'c3a-inflight',name:'Lina 合成在途'};await db.putCharacter(r);const adapter=syncAdapterV030;
   let started;const dispatched=new Promise(ok=>{started=ok;});
   syncAdapterV030=()=>({...adapter(),put:(kind,key,payload)=>new Promise(resolve=>{
    started();window.c3Reply=()=>resolve({id:key,rev:1,owner:account,visibility:'private',body:payload.body});
   })});
   window.c3LateResult=mzPublishCard(r.id,'private').then(()=>false,()=>true).finally(()=>{syncAdapterV030=adapter;});
   await dispatched;
  },
  prepareCF:async()=>{
   const r={...clone(fixture),id:'c3a-cf-prepare',name:'Lina 合成序列化'};await db.putCharacter(r);
   const adapter=syncAdapterV030,fetchBefore=window.fetch,read=db._all;
   let enter,release,paused=false;const entered=new Promise(ok=>{enter=ok;}),gate=new Promise(ok=>{release=ok;});
   window.c3CfRequests=[];window.c3ReleaseCF=release;
   db._all=async function(store,...args){
    if(store==='secrets'&&!paused&&(await db.getMeta(mzCardKey(r.id)))?.pendingId){
     paused=true;enter();await gate;
    }
    return read.call(this,store,...args);
   };
   syncAdapterV030=()=>syncCloudflareAdapterV030;
   window.fetch=async(path,options)=>{
    if(!String(path).startsWith('/api/cards/')||options.method!=='PUT')throw Error('unexpected request');
    const key=String(path).split('/').pop();window.c3CfRequests.push(key);
    return new Response(JSON.stringify({id:key,rev:1,owner:account,visibility:'private',body:JSON.parse(options.body).body}));
   };
   window.c3CFResult=mzPublishCard(r.id,'private').then(()=>false,()=>true).finally(()=>{
    db._all=read;window.fetch=fetchBefore;syncAdapterV030=adapter;
   });
   await Promise.race([entered,window.c3CFResult.then(()=>{throw Error('serializer gate was not reached');})]);
  },
  archiveCF:async()=>{const r=await db.getCharacter('c3a-cf-prepare');await archiveLocalRoleV035(r,await roleLifecycleExpectedV035(r));},
  cfState:async()=>({role:await db.getCharacter('c3a-cf-prepare'),link:await db.getMeta(mzCardKey('c3a-cf-prepare')),
   life:await db.getMeta('role-lifecycle:v035:c3a-cf-prepare')}),
  restoreLate:async()=>restoreLocalRoleV035(await db.getCharacter('c3a-inflight')),
  duplicateLate:async()=>{const roleId='c3a-inflight',link=await db.getMeta(mzCardKey(roleId)),intent=link.cardSyncV035.inFlight;
   try{await cardFinishV035(roleId,link.cardSyncV035.scope,intent,{id:link.pendingId,rev:1});return false;}catch{return true;}},
  pauseRead:()=>{const adapter=syncAdapterV030;let entered;window.c3Reading=new Promise(ok=>{entered=ok;});
   syncAdapterV030=()=>({...adapter(),get:async(...args)=>{syncAdapterV030=adapter;entered();await new Promise(ok=>{window.c3Continue=ok;});
    return adapter().get(...args);}});
  },
  archiveCompanion:async()=>{
   const r={...clone(fixture),id:'companion-c3a',name:'合成陪伴 Lina',mode:'companion'},rid='companion-owned-c3a';
   await db.putCharacter(r);await db.setMeta(mzCardKey(r.id),{remoteId:rid,rev:1,visibility:'private'});
   await db.setMeta('companion:'+r.id,{open:[{text:'保留的合成记忆'}]});
   await archiveLocalRoleV035(r,await roleLifecycleExpectedV035(r));
   const adapter=syncAdapterV030;let writes=0,lists=0;
   syncAdapterV030=()=>({get:async()=>({id:rid,owner:account,rev:1,visibility:'private',body:clone(r)}),
    list:async kind=>{if(kind!=='companion')throw Error('wrong directory');lists++;return {rows:[{id:rid,owner:account,rev:2,deleted:true}]};},
    put:async()=>{writes++;throw Error('unexpected write');}});
   try{
    await restoreLocalRoleV035(await db.getCharacter(r.id));
    const link=await db.getMeta(mzCardKey(r.id));
    (mzManifest.companions||={})[rid]={localId:r.id,rev:1,revive:true};await mzCompanionPushOne(rid);
    return {link,life:!!await db.getMeta('role-lifecycle:v035:'+r.id),memory:await db.getMeta('companion:'+r.id),writes,lists};
   }finally{syncAdapterV030=adapter;}
  },
  archiveLate:async()=>{const r=await db.getCharacter('c3a-inflight');await archiveLocalRoleV035(r,await roleLifecycleExpectedV035(r));
   return db.getMeta('role-lifecycle:v035:'+r.id);},
  lateState:async()=>({life:await db.getMeta('role-lifecycle:v035:c3a-inflight'),link:await db.getMeta(mzCardKey('c3a-inflight'))}),
  archive:async()=>{const r=await role();await archiveLocalRoleV035(r,await roleLifecycleExpectedV035(r));},
  queue:async()=>{trace=[];const late=await db.getMeta(mzCardKey('c3a-inflight'));mzManifest.companions??={};const c=await role(),before=mzManifest.companions[remoteId]={localId:id,rev:1,digest:'',deleting:false};
   mzCards.set(id,await db.getMeta(mzCardKey(id)));
   await mzDiscoverCompanions();await mzCompanionPushOne(remoteId);await SlothCloud.afterArchiveRole(id);
   await mzCompanionApplyRemote({id:remoteId,rev:2});await syncPrivateAppearanceV027(id,remoteId);
   try{await pushCompanionRoleFields(id,{},{});}catch{}
   for(const action of [()=>mzPublishCard(id,'private'),()=>cloudHydrateRoleV029(remoteId,{localId:id})]){
    let refused=false;try{await action();}catch{refused=true;}if(!refused)throw Error('missing barrier');
   }
   const ensured=await mzEnsureCard(id);
   // Sample only after every entry point, including mzEnsureCard, has finished. The one exemption is the
   // separate in-flight role verifying its own pending card; every other request (any write, any companion or
   // appearance read, any read of this role's card) fails the check.
   const appearance=await privateAppearanceIdV027(remoteId);
   const exempt=new Set([late?.pendingId,late?.remoteId,late?.cardSyncV035?.inFlight?.remoteId].filter(k=>k&&k!==remoteId&&k!==appearance));
   const bad=trace.filter(t=>!(t[0]==='get'&&t[1]==='cards'&&exempt.has(t[2])));
   if(ensured!==remoteId||before.deleting||bad.length)throw Error('archived channel sent or lost reference '+JSON.stringify(bad));
  },
  screen:async where=>{offline=true;host.replaceChildren();const r=await role();
   if(where==='recovery')await showRecovery();
   if(where==='group'){renderRemovedRoleChats(host,new Map([[r,[]]]));host.querySelector('details').open=true;}
   if(where==='detail')await wsRolePage(host,r,'overview',[]);
  },
  stale:async record=>{offline=false;tombstone=true;return cardResumeLifecycleV035(record);},
  edit:async()=>db.updateCharacter(id,r=>{r.intro='核对期间本机编辑';}),
  reconcile:async deleted=>{offline=false;tombstone=deleted;return cardResumeLifecycleV035(await life());},
  merge:async()=>{mzMe=null;await render();characters=characters.filter(r=>r.id===id||r.id===other);await openRoleMergeV028(await role());}
 };
};
"""

def c3_browser(browser, html):
    import time
    from playwright.sync_api import expect
    with browser.new_context(service_workers='block', viewport={'width':390,'height':900}) as context:
        context.route('**/*',lambda route:route.fulfill(body=html,content_type='text/html; charset=utf-8')
                      if route.request.url=='https://slothtale.test/' else route.abort())
        a,b=context.new_page(),context.new_page()
        for page,seed in ((a,True),(b,False)):
            page.set_default_timeout(10000)
            page.goto('https://slothtale.test/')
            page.evaluate('seed=>c3Open(seed)',seed)
        def until(predicate):
            deadline=time.monotonic()+10
            while time.monotonic()<deadline:
                state=b.evaluate('c3.state()')
                if predicate(state):return state
                time.sleep(.05)
            raise AssertionError(('C3a transition timed out',a.evaluate('window.c3Error')))
        a.evaluate('c3.prepareCF()')
        assert a.evaluate('c3CfRequests')==[]
        b.evaluate('c3.archiveCF()')
        prepared=b.evaluate('c3.cfState()')
        assert prepared['life']['state']=='archived-local' and prepared['role']['roleArchived']
        assert a.evaluate('c3CfRequests')==[]
        assert a.evaluate('()=>{c3ReleaseCF();return c3CFResult;}')
        assert a.evaluate('c3CfRequests')==[prepared['link']['pendingId']] and b.evaluate('c3.cfState()')==prepared
        a.evaluate('c3.late()')
        receipt=b.evaluate('c3.archiveLate()')
        held=b.evaluate('c3.lateState()')
        assert receipt['state']=='archived-local' and receipt['bindings'][0]['remoteId']==held['link']['pendingId']
        b.evaluate('c3.restoreLate()')
        waiting=b.evaluate('c3.lateState()')
        assert waiting['life']['state']=='restore-check' and waiting['link']==held['link']
        assert a.evaluate('async()=>{c3Reply();return c3LateResult;}') is True
        assert a.evaluate('c3.duplicateLate()') is True
        assert b.evaluate('c3.lateState()')==waiting
        previous=None
        for where in ('recovery','group','detail'):
            b.evaluate('c3.archive()')
            archived=until(lambda s:s.get('life',{}).get('state')=='archived-local')
            assert archived['role']['roleArchived']==archived['life']['token']
            if previous:
                assert a.evaluate('r=>c3.stale(r)',previous) is False
                assert b.evaluate('c3.state()')['life']==archived['life']
            a.evaluate('c3.queue()')
            a.evaluate('s=>c3.screen(s)',where)
            scope=a.locator('.restore-item',has_text='Lina 合成角色') if where=='recovery' else a
            button=scope.get_by_role('button',name='恢复到角色库' if where=='detail' else '恢复角色',exact=True)
            button.click()
            saved=until(lambda s:not s['role'].get('roleArchived') and (s.get('life') or {}).get('state')=='restore-check')
            assert saved['archive']['open'] and not saved['chat'].get('archivedAt')
            previous=saved['life']
        assert b.evaluate('c3.reconcile(false)') is True
        assert not b.evaluate('c3.state()').get('life')
        b.evaluate('c3.archive()')
        a.evaluate("c3.screen('group')")
        a.get_by_role('button',name='恢复角色',exact=True).click()
        until(lambda s:(s.get('life') or {}).get('state')=='restore-check')
        b.evaluate('()=>{c3.pauseRead();window.c3Live=c3.reconcile(false);}')
        b.evaluate('c3Reading')
        a.evaluate('c3.edit()')
        assert b.evaluate('async()=>{c3Continue();return await c3Live;}') is True
        assert a.evaluate('c3.state()')['role']['intro']=='核对期间本机编辑'
        companion=b.evaluate('c3.archiveCompanion()')
        assert companion['lists'] and not companion['life'] and companion['writes']==0
        assert companion['link']['companionLocalOnlyV035']==companion['link']['remoteId']=='companion-owned-c3a'
        assert companion['memory']['open']==[{'text':'保留的合成记忆'}]
        b.evaluate('c3.archive()')
        a.evaluate("c3.screen('group')")
        a.get_by_role('button',name='恢复角色',exact=True).click()
        until(lambda s:(s.get('life') or {}).get('state')=='restore-check')
        b.evaluate('c3.edit()')
        assert b.evaluate('c3.reconcile(true)') is True
        final=until(lambda s:not s.get('life') and s['link'].get('localOnly'))
        assert final['role']['intro']=='核对期间本机编辑' and not final['link'].get('remoteId')
        a.evaluate('c3.merge()')
        dialog=a.locator('dialog.role-merge-v028[open]')
        expect(dialog).to_contain_text('1 段本机对话')
        dialog.get_by_role('button',name='移动这些对话',exact=True).click()
        final=until(lambda s:(s.get('life') or {}).get('state')=='archived-local')
        assert final['chat']['characterId']=='lina-c3a-target' and final['archive']['open']
    print('PASS C3a three recovery controls, native IDB in two tabs, tombstone, and merge archive')


REVIEW_BRIDGE = r"""
window.reviewFixture=async()=>{
 finishOpening(true);
 const id='lina-review',remoteId='cloud-lina',account='synthetic@example.test';
 mzMe={email:account};mzPrefs.consent=true;
 db=await MizukiStore.open({name:'synthetic-review'});
 const role={id,name:'Lina 合成',intro:'本机简介',supplement:'本机补充',cardV2:{data:{name:'Lina 合成'}}};
 const row={id:remoteId,owner:account,title:role.name,rev:2,visibility:'private',
  body:{...clone(role),intro:'云端简介',supplement:'云端补充'}};
 const link={remoteId,rev:1,visibility:'private'};
 await db.putCharacter(role);await db.setMeta(mzCardKey(id),link);
 mzCards.set(id,link);characters=[role];currentCharacter=role;
 syncAdapterV030=()=>({list:async()=>({rows:[row]}),get:async(_,key)=>{
  if(key!==remoteId)throw Object.assign(Error('missing'),{status:404});
  return clone(row);
 }});
 const host=wsEl(document.body,'section');host.style='position:fixed;inset:0;z-index:10000;background:white';
 renderAll=renderCharacterSettings=mzSchedule=()=>{};
 reloadCharacters=async()=>{characters=[await db.getCharacter(id)]};
 wsRender=async()=>{host.replaceChildren();SlothCloud.renderRoleStorageBadge(host,characters[0],'overview');};
 window.reviewState=async()=>({role:await db.getCharacter(id),link:await db.getMeta(mzCardKey(id)),history:await db.getMeta(roleHistoryKey(id))});
 window.reviewOverview=wsRender;
 window.reviewDone=()=>!operationBusy&&mzCards.get(id).cardSyncV035?.pending===null;
 window.reviewLegacy=()=>showCloudCard(row,true,wsRender);
 await mzCardPanel(host,'publish');
};
"""

def card_review(browser,html):
    for locale,legacy in [('zh-CN',False),('zh-CN',True),('en-US',False)]:
        page=browser.new_page(locale=locale,viewport={'width':390,'height':844},service_workers='block')
        page.set_default_timeout(6000)
        url='http://127.0.0.1:18771/'
        page.route('**/*',lambda route:route.fulfill(body=html,content_type='text/html; charset=utf-8') if route.request.url==url else route.abort())
        page.goto(url)
        page.evaluate('reviewFixture()')
        en=locale=='en-US'
        first='This is the first comparison' if en else '这是第一次和云端比对，所以两边不同的地方都会列出来。'
        def click(text):
            page.get_by_role('button',name=text,exact=True).click()
        if legacy:
            page.evaluate('reviewLegacy()')
            click('更新到本地')
            assert page.locator('#wsImportMatch').input_value()=='lina-review'
            page.locator('#wsImportUpdate').click()
        else:
            click('更新到云端')
            notice=page.locator('#mzChoice[open]')
            assert first in notice.inner_text() and '2' in notice.inner_text()
            notice.get_by_role('button',name='Review differences' if en else '去核对').click()
        dialog=page.locator('dialog[open]').filter(has_text='This card differs' if en else '这张卡在本机和云端不一样')
        assert first in dialog.inner_text()
        options=dialog.locator('select')
        values=lambda: options.evaluate_all('items=>items.map(x=>x.value)')
        assert values()==['local','local']
        if en:
            assert 'Introduction' in dialog.inner_text()
            before=page.evaluate('reviewState()')
            click('Not now')
            page.wait_for_function('!document.querySelector("dialog[open]")')
            assert page.evaluate('reviewState()')==before
            page.evaluate('reviewOverview()')
            click('Review differences')
        bulk='Use all cloud versions' if en else '全部用云端'
        click(bulk)
        assert values()==['remote','remote']
        click('Keep all local versions' if en else '全部保留本机')
        assert values()==['local','local']
        click(bulk)
        click('Confirm' if en else '确认')
        page.wait_for_function('reviewDone()')
        result=page.evaluate('reviewState()')
        assert result['link']['cardSyncV035']['pending'] is None
        assert result['role']['intro']=='云端简介' and result['role']['supplement']=='云端补充'
        assert result['link']['cardSyncV035']['basis']['rev']==2
        page.close()
    print('PASS card review: first comparison, defer, overview, bulk choices, legacy update and English')

def instrument(path):
    html = path.read_text(encoding="utf-8")
    assert html.count("\nstart();")==1
    return html.replace("\nstart();","\n"+BRIDGE+C2_BRIDGE+C3_BRIDGE+REVIEW_BRIDGE)

def main():
    from playwright.sync_api import sync_playwright
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html",type=Path,default=ROOT/"build/public/public/index.html")
    args=parser.parse_args()
    html=instrument(args.html)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get("MIZUKI_CHROME") or None)
        def device():
            ctx=browser.new_context(service_workers="block")
            page=ctx.new_page()
            page.route("**/*",lambda route:route.fulfill(body=html,content_type="text/html; charset=utf-8") if route.request.url=="https://slothtale.test/" else route.abort())
            page.goto("https://slothtale.test/")
            return page
        card_review(browser,html)
        c3_browser(browser,html)
        concurrent_tabs(browser,html)
        for late in ('create','update'):
            concurrent_tabs(browser,html,late)
        device().evaluate('personaPassTest()')
        print('PASS absent persona book, default off, explicit off and first opt-in on legacy cloud')
        owner=device()
        state=owner.evaluate("()=>c1Test('owner',{device:'owner'})")
        owner.reload()
        assert owner.evaluate("s=>c1Test('reload',s)",state)
        state['device']='peer'
        assert device().evaluate("s=>c1Test('peer',s)",state)
        browser.close()
        print("PASS H02/H03/H05/H07/H08: atomic rollback, retry, restore, sync, reload and second device")
if __name__=="__main__":
    main()
