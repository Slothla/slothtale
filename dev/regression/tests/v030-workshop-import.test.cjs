const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const src = p => fs.readFileSync(path.resolve(__dirname,'../../../src',p),'utf8');
const storeCode=src('store/00901_indexeddb.js').replace(/\/\*@if:\w+\*\/([\s\S]*?)\/\*@else\*\/[\s\S]*?\/\*@endif\*\//g,'$1');
new Function(storeCode)();
const guard = {protect:()=>[],entry:()=>({source:'合成 Lina'}),append:(tx,value)=>tx.objectStore('meta').put({key:'guard',value})};
globalThis.MizukiAppearanceGuardV028=guard;

// Queue requests against a transaction-local snapshot. Only completion publishes writes.
function memory(fail) {
  const saved = new Map([['importJob',{key:'importJob',value:{done:true}}]]);
  function transaction() {
    const next = new Map(saved), queue=[];
    let aborted=false;
    const tx={abort(){aborted=true},objectStore(){return {get(key){
      const req={};queue.push(()=>{req.result=next.get(key);req.onsuccess?.()});return req;
    },add:row=>write(row,true),put:row=>write(row,false),delete:key=>next.delete(key)}}};
    function write(row,unique) {
      const key=row.id||row.key;
      queue.push(()=>{
        if(key===fail || unique&&next.has(key))throw Error('写入失败');
        next.set(key,structuredClone(row));
      });
    }
    queueMicrotask(()=>{
      try {while(queue.length&&!aborted)queue.shift()();} catch(e){tx.error=e;tx.abort();}
      if(aborted)return tx.onabort();
      saved.clear();for(const [k,v] of next)saved.set(k,v);tx.oncomplete();
    });
    return tx;
  }
  return {saved,db:{transaction}};
}
const draft=()=>({character:{id:'local1',name:'合成 Lina',mode:'companion'},archive:{days:{}},
  importJobPolicy:'preserve',workshopNew:{operationId:'op1',artifactHash:'a'.repeat(64),confirmedPlanHash:'b'.repeat(64),
  initialHistory:c=>[{number:1,card:{name:c.name}}]}});
const write=(store,d)=>MizukiStore.prototype.applyImportedDraft.call(store,d);
test('WI-03 five independent failures roll back every record',async()=>{
  for(const key of ['local1','role-history:local1','companion:local1','workshop-import:v1:op1','guard']){
    const store=memory(key);await assert.rejects(write(store,draft()));assert.deepEqual([...store.saved.keys()],['importJob']);
  }
});
test('WI-04/05 receipt replay, conflict, missing role and preserve',async()=>{
  const store=memory();await write(store,draft());await write(store,draft());assert.equal(store.saved.size,6);
  assert.deepEqual(store.saved.get('importJob').value,{done:true});
  for(const key of ['artifactHash','confirmedPlanHash']){
    const d=draft();d.workshopNew[key]='c'.repeat(64);await assert.rejects(write(store,d));
  }
  store.saved.delete('local1');await assert.rejects(write(store,draft()));assert.equal(store.saved.has('local1'),false);
});

const rawBridge=src('content/workshop_card_import.js').split('function workshopImportHost')[0];
const {bridge,fields}=new Function(src('workshop/fields_facade.js')+src('workshop/export_ccv2.js')+src('core/role_fields.js')+rawBridge+';return {bridge:WorkshopImportBridge,fields:RoleFieldsC1};')();
const fixture=()=>({spec:'slothtale_personal_card',schema_version:1,payload:{intent:{mode:'companion'},card:{spec:'chara_card_v2',spec_version:'2.0',data:{name:'合成 Lina',extensions:{slothtale_workshop_v1:{schemaVersion:1,voiceSamples:['合成语气'],referenceSettings:{mode:'keyword',budget:500},photoAppearance:{description:'合成外貌'}},slothtale_private_v1:{schemaVersion:1,companionSettings:{met:'2026-01-02'}}}}}}});
function client(extra={}){
 let i=0;const writes=[],services={id:()=>String(++i),now:()=>'2026-01-01T00:00:00Z',hash:v=>require('node:crypto').createHash('sha256').update(v).digest('hex'),
  stable:fields.stable,validateCard:v=>assert.equal(v.spec,'chara_card_v2'),assertSafe:fields.assertSafe,safePhoto:()=>false,validCity:()=>false,
  emptyArchive:()=>({days:{}}),initialHistory:c=>[{card:c}],write:async d=>{writes.push(d);return d.character;}};
 return {api:bridge.create({...services,...extra}),writes};
}
test('WI-01/02 invalid schema, bare, nested and repeated private carriers',()=>{
 let input=fixture();input.schema_version=2;assert.throws(()=>bridge.parse(JSON.stringify(input)));input=fixture();
 assert.throws(()=>bridge.classify(input.payload.card));input.payload.other={slothtale_private_v1:{schemaVersion:1}};assert.throws(()=>bridge.classify(input));
 const text=JSON.stringify(fixture()).replace('"slothtale_private_v1":','"slothtale_private_v1":{},"slothtale_private_v1":');assert.throws(()=>bridge.parse(text));
 assert.equal(bridge.classify({spec:'chara_card_v2',data:{name:'合成 Lina'}}),'legacy');
});
test('WI-04/06 fresh local identity, explicit mapping, double commit, stale artifact, changed choices',async()=>{
 const {api,writes}=client(),v=fixture();Object.assign(v,{id:'old',sourceId:'old',importJobPolicy:'legacy-consume',archive:{marker:'old'}});
 v.payload.card.data.extensions.mizuki_smallpack_v06={scriptPermission:'allow',tavern:{sharedRealmV028:true}};
 const t=JSON.stringify(v),p=await api.plan(t,{adopt:['voiceSamples','referenceSettings.mode','photoAppearance.description','companionSettings.met']});
 await assert.rejects(api.commitNew(p,undefined,t));await assert.rejects(api.commitNew(p,p.confirmedPlanHash,t+' '));

 const [a,b]=await Promise.all([api.commitNew(p,p.confirmedPlanHash,t),api.commitNew(p,p.confirmedPlanHash,t)]);
 assert.equal(a.id,b.id);assert.equal(writes.length,1);assert.equal(a.scriptPermission,'deny');assert.deepEqual(a.referenceSettings,{mode:'keyword'});
 assert.deepEqual(a.voiceSamples,['合成语气']);assert.equal(a.companionSettings.met,'2026-01-02');assert.ok(a.photoReferenceStamp);assert.ok(a.companionFieldStamps.met);
 assert.deepEqual(a.cardV2.data.extensions,{});assert.equal(a.sourceId,undefined);assert.equal(writes[0].importJobPolicy,'preserve');assert.deepEqual(writes[0].archive,{days:{}});
 const q=await api.plan(t,{adopt:[]});await assert.rejects(api.commitNew(q,p.confirmedPlanHash,t));api.cancel(q);await assert.rejects(api.commitNew(q,q.confirmedPlanHash,t));
 await assert.rejects(api.commitNew(p,p.confirmedPlanHash,t));
});
test('WI-07 even explicit adoption cannot commit a seed before W7',async()=>{
 const {api,writes}=client(),v=fixture();v.payload.card.data.extensions.slothtale_private_v1.relationshipSeed={summary:'合成关系',events:[]};
 for(const mode of ['rp','companion']){
  const t=JSON.stringify(v),p=await api.plan(t,{mode});assert.equal(p.status,'已解析，尚未迁入');await assert.rejects(api.commitNew(p,p.confirmedPlanHash,t));
 }
 assert.equal(writes.length,0);
});

test('WI-08 both compiled entry points clear update purpose; legacy card receives its original context',async()=>{
 const html=fs.readFileSync(process.env.MIZUKI_HTML||path.resolve(__dirname,'../../../release/index.html'),'utf8');
 const block=(from,to)=>{const a=html.indexOf(from),b=html.indexOf(to,a);assert.ok(a>=0&&b>a);return html.slice(a,b);};
 const code=block('let workshopImportQueue=','\n}')+'\n}';
 const take=block('let roleImportTarget=null;','async function roleImport(c)');
 const picker=html.match(/\$\('characterFile'\)\.onchange=e=>\{[^\n]*?\};/)[0];
 const drop=html.match(/if\(cardFiles\.length===files\.length\)\{[^\n]+?workshopDispatchFile\(cardFiles\[0\]\);\}/)[0];
 const ctx=new Function('WorkshopImportBridge','assert',`
 let loading=false,operationBusy=false,nextImportPurpose='';
 const node={},$=()=>node,questions=[];
 let accept=false;
 const siteConfirm=async msg=>{questions.push(msg);return accept;};
 const seen=[],errors=[],showToast=()=>{},appError=msg=>Error(msg),runUI=async fn=>{try{await fn()}catch(e){errors.push(e.message)}};
 const importCharacter=async f=>{seen.push([f.name,workshopLegacyContext.target,workshopLegacyContext.purpose]);};
 ${take}\n${code}\n${picker}
 return {seen,errors,questions,approve(){accept=true;},select(target,purpose){roleImportTarget=target;nextImportPurpose=purpose;},
 async pick(file){node.onchange({target:{files:[file]}});await workshopImportQueue;},
 async drop(file){const files=[file],cardFiles=files;${drop} await workshopImportQueue;},
 setBusy(v){operationBusy=v;},context:()=>[roleImportTarget,nextImportPurpose]};`)(bridge,assert);
 const f=v=>({name:'合成Lina.json',size:100,text:async()=>JSON.stringify(v)}), ordinary=f({spec:'chara_card_v2',data:{name:'合成 Lina'}});
 ctx.select('old','companion');await ctx.pick(f(fixture()));assert.match(ctx.errors.pop(),/新建/);assert.deepEqual(ctx.context(),[null,'']);
 await ctx.drop(f(fixture().payload.card));assert.match(ctx.errors.pop(),/私有/);
 await ctx.pick(ordinary);ctx.select('old','rp');ctx.setBusy(true);const waiting=ctx.pick(ordinary);await Promise.resolve();
 assert.equal(ctx.seen.length,1);ctx.setBusy(false);await waiting;
 assert.deepEqual(ctx.seen,[[ordinary.name,null,''],[ordinary.name,'old','rp']]);
 const card={name:'合成 Lina',description:''};
 const input=n=>new File([JSON.stringify({...card,description:'x'.repeat(n-Buffer.byteLength(JSON.stringify(card)))})],'Lina.json');
 const limit=4*1024*1024;
 await ctx.pick(input(limit));assert.equal(ctx.questions.length,0);assert.equal(ctx.seen.length,3);
 await ctx.drop(input(limit+1));assert.equal(ctx.questions.length,1);assert.equal(ctx.seen.length,3);
 ctx.approve();await ctx.pick(input(2*limit));assert.match(ctx.questions[1],/8\.0 MB/);
 await ctx.pick(input(5*limit+1));assert.equal(ctx.questions.length,3);assert.equal(ctx.seen.length,5);
 assert.deepEqual(ctx.errors,[]);
});

test('WI-05 paused and completed old jobs survive new transactions byte-for-byte',async()=>{
 for(const prior of [{index:3,done:false,title:'合成暂停任务'},{done:true,title:'合成待确认任务'}]){
  const store=memory();store.saved.set('importJob',{key:'importJob',value:prior});
  await write(store,draft());assert.deepEqual(store.saved.get('importJob').value,prior);
 }
});

test('WI-04 double selection and a failed refresh use one commit and retry the view',async()=>{
 const code=src('content/workshop_card_import.js').split('let workshopImportQueue=')[1];
 const pair=client(),seen=[];
 const dispatch=new Function('WorkshopImportBridge','api','seen',`
 let loading=false,operationBusy=false;
 const runUI=fn=>fn(),workshopTakeImportContext=()=>({target:null,purpose:'companion'});
 const workshopImportHost=()=>api,workshopChooseImport=async()=>({mode:'companion',adopt:[]});
 const siteConfirm=async()=>true,wsSelectRoleAfterImport=async id=>seen.push(id);
 let attempts=0;const reloadCharacters=async()=>{if(!attempts++)throw Error('合成刷新故障')};
 let workshopImportQueue=${code}
 return workshopDispatchFile;`)(bridge,pair.api,seen);
 const f={name:'合成Lina.json',size:500,text:async()=>JSON.stringify(fixture())};
 await Promise.all([dispatch(f),dispatch(f)]);
 assert.equal(pair.writes.length,1);assert.deepEqual(seen,[pair.writes[0].character.id]);
});

test('R1 A1 formatted cards tokenize colon-prefixed and escaped text as values',()=>{
 const ordinary={spec:'chara_card_v2',data:{name:'合成 Lina',tags:['friendly',':)'],alternate_greetings:['Hello',':waves:'],
  extensions:{':label':'quoted "relationshipSeed": text, backslash \\ and newline\n'}}};
 for(const spec of ['chara_card_v2','chara_card_v3']){
  ordinary.spec=spec;assert.deepEqual(bridge.parse(JSON.stringify(ordinary,null,2)),{raw:ordinary,kind:'legacy'});
 }
 const v=fixture();v.payload.card.data.extensions.slothtale_workshop_v1.voiceSamples=['合成',':合成语气','"quoted":','\\'];
 assert.equal(bridge.parse(JSON.stringify(v,null,2)).kind,'personal');
 const priv=v.payload.card.data.extensions.slothtale_private_v1;priv.relationshipSeed={summary:'合成',events:[]};
 const t=JSON.stringify(v,null,2);assert.equal(bridge.parse(t).kind,'personal');
 assert.throws(()=>bridge.parse(t.replace('"relationshipSeed":','"relationship\\u0053eed": {}, "relationshipSeed":')),/重复/);
 assert.throws(()=>bridge.parse('[]'),/对象/);
});
test('R1 A6 worldbook metadata round-trips while restricted materials stay out of proposed writes',async()=>{
 const v=fixture(),book={entries:[{keys:['合成'],content:'合成',extensions:{revision:1,sources:['合成'],mapping:{item:2},archive:'书目'}}]};
 v.payload.card.data.character_book=book;const {api,writes}=client(),t=JSON.stringify(v),p=await api.plan(t,{adopt:['character_book']});
 const r=await api.commitNew(p,p.confirmedPlanHash,t);assert.deepEqual(r.cardV2.data.character_book,book);
 for(const key of ['sharedRealmV028','mvuAuxUpdateV028','scriptRestoredPermissionsV026','scriptPluginsV026','companionMacros','companionRegex','depthLimits','settings','secrets','provider','profiles','openaiApiKey']){
  const candidate=structuredClone(v);candidate.payload.card.data.character_book.entries[0].extensions[key]='SYNTHETIC';
  await assert.rejects(api.plan(JSON.stringify(candidate),{adopt:['character_book']}),/受限/);
 }
 assert.equal(writes.length,1);
});
test('R1 structured settings reject malformed containers during preview',async()=>{
 const {api,writes}=client();
 for(const [ns,key] of [['slothtale_workshop_v1','referenceSettings'],['slothtale_workshop_v1','photoAppearance'],['slothtale_private_v1','companionSettings']]){
  const v=fixture();v.payload.card.data.extensions[ns][key]='synthetic';await assert.rejects(api.plan(JSON.stringify(v)),/对象/);
 }
 assert.equal(writes.length,0);
});

test('R1 C03 accepted settings reach local history and host consumers',async()=>{
 const html=fs.readFileSync(process.env.MIZUKI_HTML||path.resolve(__dirname,'../../../release/index.html'),'utf8');
 function declaration(start,end){
  const first=html.indexOf(start),last=html.indexOf(end,first+start.length);
  assert.ok(first>=0&&last>first,'missing host declaration '+start);
  return html.slice(first,last+end.length);
 }
 const names=['safePhotoReference','validWeatherCity','roleSnapshot','roleInitial','referenceSettings','photoAppearance','companionTime'];
 const content=new Function('window',src('content/02066_card_and_message_codec.js')+'\nreturn window.MizukiContent;')({});
 const source=[
  declaration('const attachmentDataPattern=',';\n'),declaration('const referenceRoleBytes=',';'),
  declaration('const memoryModes =','const DETAILED_MEMORY_RECENT_DAYS').split('const DETAILED_MEMORY_RECENT_DAYS')[0],
  declaration('const companionKinds=',';'),declaration('function companionChatKind(','\n}'),
  declaration('function companionShiftDay(','\n}'),
  declaration('const companionReferences =',';'),
  declaration('function companionScheduleView(','\n}'),
  declaration('function companionMemoryArchive(','\n}'),
  declaration('function companionReminderTitles(','\n}'),
  declaration('const WEATHER_GAP_HOURS=','\nfunction companionTime(').split('\nfunction companionTime(')[0],
  ...names.map(name=>declaration('function '+name+'(','\n}'))
 ].join('\n');
 const host=new Function('RoleFieldsC1','safe','companionDate','companionWeatherLine','Content','currentChat',
  source+'\nreturn {'+names.join(',')+'}')(fields,v=>v||'',()=>'2026-01-02',()=>'',content,null);
 const store=memory(),{api}=client({
  safePhoto:host.safePhotoReference,validCity:host.validWeatherCity,
  initialHistory:role=>[host.roleInitial(role,'工坊新建')],write:d=>write(store,d)
 });
 const data=fixture(),ext=data.payload.card.data.extensions;
 const photo='data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
 const city={displayName:'合成城市',timezone:'UTC',latitude:2,longitude:3};
 const anniversaries=[{date:'01-02',name:'合成纪念日'}];
 ext.slothtale_private_v1.photoReferences=[{id:'source-reference',name:'合成参考图',data:photo}];
 ext.slothtale_private_v1.companionSettings={weatherCity:city,anniversaries};
 const settings={mode:'keyword',budget:875,excerptBudget:51,timeout:9};
 ext.slothtale_workshop_v1.referenceSettings=settings;
 const adopt=['photoReferences','companionSettings.weatherCity','companionSettings.anniversaries',...Object.keys(settings).map(k=>'referenceSettings.'+k)];
 const text=JSON.stringify(data),p=await api.plan(text,{adopt});
 const role=await api.commitNew(p,p.confirmedPlanHash,text);
 const saved=store.saved.get(role.id),[history]=store.saved.get('role-history:'+role.id).value;
 assert.equal(history.number,1);
 for(const card of [saved,history.card]){
  const [ref]=host.photoAppearance(card).references;
  assert.ok(ref.id&&ref.id!=='source-reference');assert.equal(ref.data,photo);
  assert.equal(ref.id,saved.photoAppearance.references[0].id);
  assert.deepEqual(host.referenceSettings(card),{
   ...settings,companionMode:'keyword',workMode:'keyword',mixedMode:'keyword',showCompanionCitations:false,
   chapterEvery:40,dayDraft:false,crossChat:false,review:false,reviewPrefilter:false,reviewFix:'patch',
   dayDraftTuning:{idleMinutes:15,minNewMessages:4,minGapMinutes:20,maxPerDay:12}
  });
  assert.deepEqual(card.companionSettings.weatherCity,city);assert.equal(host.validWeatherCity(card.companionSettings.weatherCity),true);
  const prompt=host.companionTime({messages:[],companion:{language:'en',tail:[],anniversaries:card.companionSettings.anniversaries}});
  assert.match(prompt,/Anniversary today: 合成纪念日/);
 }
 const stamps=[saved.photoReferenceStamp,saved.companionFieldStamps.weatherCity,saved.companionFieldStamps.anniversaries];
 for(const stamp of stamps)assert.match(stamp,/^2026-01-01T00:00:00Z#.+/);
 assert.equal(new Set(stamps).size,3);
});

test('personal upload retains its 4 MiB limit',async()=>{
 const input=fixture();input.payload.card.data.description='x'.repeat(4194304);
 await assert.rejects(client().api.plan(JSON.stringify(input)),/上传到小站的上限（4 MiB）/);
});
