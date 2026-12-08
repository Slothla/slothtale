/* Two isolated devices exercise the real v0.21 sync module against a CAS transport. */
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {webcrypto,randomUUID}=require('node:crypto');
const dev=path.resolve(__dirname,'..');
const sync=fs.readFileSync(path.join(dev,'sync.js'),'utf8');
const memory=fs.readFileSync(path.join(dev,'companion-memory-v021.js'),'utf8');
const copy=value=>value===undefined?undefined:structuredClone(value);
function archive(text='Lina remembers the walk.',at='2026-12-01T12:00:00.000Z'){
 return {schema:2,settings:{emotion:true,workOpening:false,ownLife:'unset'},updatedAt:at,
  days:{'2026-12-01':{date:'2026-12-01',summary:text,quotes:[],refs:[],emotion:4}},
  topics:{},months:{},relationship:null,proposals:[],migration:[],status:null,
  open:[],hits:{},pins:[],corrections:{raw:[],rules:[],history:[]},voice:{raw:[],rules:[],history:[]}};
}
function server(){
 const records=new Map(),requests=[];let tick=2000;
 const api=async(url,method='GET',payload)=>{
  requests.push({url,method,payload:copy(payload)});
  if(url.startsWith('/chats'))return [];
  const [base,query='']=url.split('?');assert.ok(base.startsWith('/companion'));
  if(base==='/companion')return [...records.values()].filter(row=>row.updatedAt>Number(new URLSearchParams(query).get('since')||0)).map(({body,...row})=>copy(row));
  const id=base.split('/')[2],old=records.get(id);
  if(method==='GET')return copy(old);
  if((old?.rev||0)!==payload.baseRev||old?.deleted&&!payload.revive)throw Object.assign(Error('conflict'),{status:409});
  const row={id,rev:(old?.rev||0)+1,updatedAt:++tick,deleted:method==='DELETE',visibility:'private',
   body:method==='DELETE'?null:copy(payload.body)};records.set(id,row);return copy(row);
 };
 return {api,records,requests};
}
function device(server,localId='lina-local'){
 const meta=new Map(),characters=new Map([[localId,{id:localId,name:'Lina',mode:'companion'}]]),snapshots=[],notices=[];
 const links=new Map([[localId,{remoteId:'lina-cloud'}]]);
 const context=vm.createContext({crypto:webcrypto,TextEncoder,structuredClone,clone:copy,uid:randomUUID,Event,
  iso:()=>new Date().toISOString(),safe:x=>x==null?'':String(x),setTimeout:()=>1,clearTimeout(){},setInterval(){},
  window:{addEventListener(){},dispatchEvent(){}},document:{querySelector:()=>false},navigator:{onLine:true},
  mzMe:{email:'a@example.test'},mzCards:links,mzApi:server.api,
  loading:false,summarizing:false,operationBusy:false,pendingWrites:0,memoTimer:null,summaryTimer:null,uiReady:true,
  currentChat:null,currentCharacter:null,state:{},showToast:s=>notices.push(s),renderList(){},renderAll(){},updateButtons(){},refreshList:async()=>{},$(){return {inert:false}},
  mzLocalCard:async id=>{assert.equal(id,'lina-cloud');return localId;},
  db:{getMeta:async key=>copy(meta.get(key)),setMeta:async(key,value)=>meta.set(key,copy(value)),
   getCharacter:async id=>copy(characters.get(id)),listCharacters:async()=>[...characters.values()].map(copy),
   saveCloudChanges:async(key,value)=>meta.set(key,copy(value)),
   saveCompanionSnapshot:async(id,value,reason)=>snapshots.push({id,archive:copy(value),reason})}
 });
 vm.runInContext(memory,context);vm.runInContext(sync,context);
 context.changeCompanionArchive=async(id,apply,chat,options={})=>{
  const value=context.normalizeCompanionArchive({...archive(),settings:{emotion:false,workOpening:false,ownLife:'unset'},...copy(meta.get('companion:'+id)||{})});
  const result=apply(value);value.schema=2;value.updatedAt=options.remote?options.updatedAt:new Date().toISOString();
  meta.set('companion:'+id,copy(value));if(!options.remote)context.mzNoteCompanionSave(id);return result;
 };
 return {meta,characters,snapshots,notices,context,links,id:localId,
  set(value){meta.set('companion:'+localId,copy(value));},get(){return copy(meta.get('companion:'+localId));},
  run(source){return vm.runInContext(source,context);},async pass(){await this.run('mzSync()');}};
}
test('whole archive uploads and a second device downloads using the cloud character ID',async()=>{
 const s=server(),a=device(s),b=device(s,'lina-phone');const value=archive();
 value.pins=['day:2026-12-01'];value.hits={'day:2026-12-01':{n:2,last:'2026-12-01'}};
 a.set(value);await a.pass();assert.deepEqual(s.records.get('lina-cloud').body,value);
 await b.pass();assert.deepEqual(b.get(),value);assert.equal(b.snapshots.length,0);
 const rev=s.records.get('lina-cloud').rev;await a.pass();await b.pass();assert.equal(s.records.get('lina-cloud').rev,rev);
});
test('source chat references are mapped between local IDs and cloud IDs without drift',async()=>{
 const s=server(),a=device(s),b=device(s,'lina-phone');
 await a.run('mzLoadManifest()');await b.run('mzLoadManifest()');
 a.run("mzManifest.chats={'cloud-chat':{localId:'desktop-chat'}}");
 b.run("mzManifest.chats={'cloud-chat':{localId:'phone-chat'}}");
 const value=archive();value.days['2026-12-01'].refs=[{chatId:'desktop-chat',id:'message-1'}];
 value.corrections.raw=[{id:'one',chatId:'desktop-chat',quote:'wrong',at:value.updatedAt}];
 value.voice.sourceKinds={'desktop-chat':'work'};value.voice.ruleSources={'短句':['desktop-chat']};
 value.voice.importSources={'A hand-edited sample.':['desktop-chat']};
 a.set(value);await a.run('mzCompanionPass()');await b.run('mzCompanionPass()');
 assert.equal(s.records.get('lina-cloud').body.days['2026-12-01'].refs[0].chatId,'cloud-chat');
 assert.equal(b.get().days['2026-12-01'].refs[0].chatId,'phone-chat');
 assert.equal(b.get().corrections.raw[0].chatId,'phone-chat');
 assert.deepEqual(b.get().voice.sourceKinds,{'phone-chat':'work'});assert.deepEqual(b.get().voice.ruleSources,{'短句':['phone-chat']});
 assert.deepEqual(b.get().voice.importSources,{'A hand-edited sample.':['phone-chat']});
 const rev=s.records.get('lina-cloud').rev;await b.run('mzCompanionPass()');assert.equal(s.records.get('lina-cloud').rev,rev);
});
test('explicit continuation references map on both cloud directions and leave RP objects identical',async()=>{
 const s=server(),a=device(s);await a.run('mzLoadManifest()');a.run("mzManifest.chats={'cloud-prior':{localId:'local-prior'}}");
 const chat={id:'chat',companion:{recentExcludeId:'local-prior',recent:'frozen'}};
 const uploaded=a.context.mzCompanionChatReferences(chat,'upload');assert.equal(uploaded.companion.recentExcludeId,'cloud-prior');
 assert.equal(a.context.mzCompanionChatReferences(uploaded,'download').companion.recentExcludeId,'local-prior');
 assert.equal(chat.companion.recentExcludeId,'local-prior');const rp={id:'rp',messages:[]};assert.equal(a.context.mzCompanionChatReferences(rp),rp);
});
test('newer remote wins and the conflicting local archive is retained in snapshots',async()=>{
 const s=server(),a=device(s),b=device(s,'phone');a.set(archive());await a.pass();await b.pass();
 a.set(archive('remote latest','2026-12-02T18:00:00Z'));b.set(archive('local pending','2026-12-02T17:00:00Z'));
 await a.pass();await b.pass();assert.equal(b.get().days['2026-12-01'].summary,'remote latest');
 assert.equal(b.snapshots.at(-1).archive.days['2026-12-01'].summary,'local pending');
});
test('newer local wins a simultaneous revision and is uploaded with the current CAS token',async()=>{
 const s=server(),a=device(s),b=device(s,'phone');a.set(archive());await a.pass();await b.pass();
 a.set(archive('server','2026-12-02T17:00:00Z'));b.set(archive('phone newer','2026-12-02T18:00:00Z'));
 await a.pass();await b.pass();await a.pass();
 assert.equal(a.get().days['2026-12-01'].summary,'phone newer');assert.equal(b.snapshots.length,1);
 assert.equal(s.records.get('lina-cloud').body.days['2026-12-01'].summary,'phone newer');
});
test('15 MiB client limit blocks PUT, reports the role, preserves local data, and retries after reduction',async()=>{
 const s=server(),a=device(s);const value=archive('x'.repeat(15*1024*1024));a.set(value);await a.pass();
 assert.equal(s.requests.filter(r=>r.method==='PUT').length,0);assert.equal(a.get().days['2026-12-01'].summary.length,15*1024*1024);
 const info=a.context.mzCompanionSyncInfo(a.id);assert.equal(info.blocked,true);assert.match(info.message,/Lina.*15\.00 MiB.*本机数据完好/);
 assert.equal(a.run('mzSyncStatus()'),'记忆档案未同步');
 a.set(archive('smaller','2026-12-02T12:00:00Z'));await a.pass();assert.equal(s.records.size,1);assert.equal(a.context.mzCompanionSyncInfo(a.id).blocked,false);
});
test('offline/local version performs no API calls; unlinked local characters are not uploaded',async()=>{
 const s=server(),a=device(s);a.set(archive());a.context.mzMe=null;await a.pass();assert.equal(s.requests.length,0);
 a.context.mzMe={email:'a@example.test'};a.context.navigator.onLine=false;await a.pass();assert.equal(s.requests.length,0);
 a.context.navigator.onLine=true;a.links.clear();await a.pass();assert.equal(s.requests.filter(r=>r.method==='PUT').length,0);
});
test('deleting a character durably queues archive deletion while preserving the local archive',async()=>{
 const s=server(),a=device(s);a.set(archive());await a.pass();a.context.navigator.onLine=false;
 await a.context.mzDeleteCompanionForCharacter(a.id);a.characters.get(a.id).roleArchived=true;
 assert.equal(a.run("mzManifest.companions['lina-cloud'].deleting"),true);await a.pass();assert.equal(s.records.get('lina-cloud').deleted,false);
 a.context.navigator.onLine=true;await a.pass();assert.equal(s.records.get('lina-cloud').deleted,true);assert.ok(a.get().days['2026-12-01']);
 const deletedRev=a.run("mzManifest.companions['lina-cloud'].rev");await a.pass();assert.equal(s.requests.filter(r=>r.method==='DELETE').length,1);
 assert.equal(a.run("mzManifest.companions['lina-cloud'].rev"),deletedRev);
});
test('lost upload response recovers the revision without a duplicate conflict snapshot',async()=>{
 const s=server(),a=device(s);a.set(archive());let dropped=false;
 a.context.mzApi=async(...args)=>{const response=await s.api(...args);if(args[1]==='PUT'&&!dropped){dropped=true;throw Error('connection lost');}return response;};
 await a.pass();a.context.mzApi=s.api;await a.pass();assert.equal(s.records.get('lina-cloud').rev,1);assert.equal(a.snapshots.length,0);
 assert.equal(a.run('mzSyncStatus()'),'已同步');
});
test('edits made during an upload are retained and sent by the following pass',async()=>{
 const s=server(),a=device(s);a.set(archive());await a.pass();a.set(archive('first','2026-12-02T10:00:00Z'));
 let wake,started;const begin=new Promise(resolve=>started=resolve);
 a.context.mzApi=async(...args)=>{if(args[1]==='PUT'){started();await new Promise(resolve=>wake=resolve);}return s.api(...args);};
 const flight=a.pass();await begin;a.set(archive('second','2026-12-02T11:00:00Z'));a.context.mzNoteCompanionSave(a.id);wake();await flight;
 a.context.mzApi=s.api;await a.pass();assert.equal(s.records.get('lina-cloud').body.days['2026-12-01'].summary,'second');
});
test('cloud-known-but-undownloaded archive is visible after a failed body download',async()=>{
 const s=server(),a=device(s),b=device(s,'phone');a.set(archive());await a.pass();
 b.context.mzApi=async(url,...rest)=>{if(url==='/companion/lina-cloud')throw Error('connection lost');return s.api(url,...rest);};
 await b.pass();assert.equal(b.context.mzCompanionSyncInfo('phone').remotePending,true);assert.match(b.context.mzCompanionSyncInfo('phone').message,/云端有档案未下载/);
 b.context.mzApi=s.api;await b.pass();assert.equal(b.context.mzCompanionSyncInfo('phone').remotePending,false);assert.ok(b.get());
});
test('an archive write after the read comparison is not overwritten by cloud apply',async()=>{
 const s=server(),a=device(s),b=device(s,'phone');a.set(archive());await a.pass();await b.pass();
 a.set(archive('remote','2026-12-02T16:00:00Z'));b.set(archive('pending','2026-12-02T15:00:00Z'));await a.pass();
 const original=b.context.db.saveCompanionSnapshot;let intervened=false;
 b.context.db.saveCompanionSnapshot=async(...args)=>{await original(...args);if(!intervened){intervened=true;b.set(archive('fresh local','2026-12-02T18:00:00Z'));}};
 await b.pass();assert.equal(b.get().days['2026-12-01'].summary,'fresh local');await b.pass();assert.equal(s.records.get('lina-cloud').body.days['2026-12-01'].summary,'fresh local');
});
test('pre-v0.21 archive defaults do not cause false compare-and-swap conflicts',async()=>{
 const s=server(),a=device(s),b=device(s,'phone');const old={days:{},topics:{},months:{},relationship:null,proposals:[],migration:[],status:null};
 b.set(old);a.set(archive());await a.pass();await b.pass();assert.equal(b.get().schema,2);
 assert.equal(b.get().days['2026-12-01'].summary,'Lina remembers the walk.');assert.equal(b.run('mzLastError'),'');
});
test('a fresh empty archive never overwrites established cloud memories just because it has a new timestamp',async()=>{
 const s=server(),a=device(s),b=device(s,'phone');a.set(archive());await a.pass();
 const empty=archive();empty.days={};empty.updatedAt='2099-12-31T23:59:59Z';b.set(empty);await b.pass();
 assert.equal(b.get().days['2026-12-01'].summary,'Lina remembers the walk.');assert.equal(s.records.get('lina-cloud').rev,1);
});
test('equal updatedAt conflicts deterministically keep the committed remote version',async()=>{
 const s=server(),a=device(s),b=device(s,'phone');a.set(archive());await a.pass();await b.pass();
 a.set(archive('remote same ms','2026-12-02T18:00:00.123Z'));b.set(archive('local same ms','2026-12-02T18:00:00.123Z'));
 await a.pass();await b.pass();assert.equal(b.get().days['2026-12-01'].summary,'remote same ms');assert.equal(b.snapshots.length,1);
});
test('only the archive preference whitelist is eligible for the settings credential-guard exemption',()=>{
 const a=device(server());assert.equal(a.context.mzCompanionSettingsSafe({emotion:true,ownLife:'unset'}),true);
 for(const prefs of [{apiKey:'secret'},{emotion:'true'},{ownLife:'anything'},{model:'provider'},{profiles:{}}])
  assert.equal(a.context.mzCompanionSettingsSafe(prefs),false);
});
test('compiled mzApi sends archive preferences but blocks real keys and connection settings before fetch',async()=>{
 const html=fs.readFileSync(process.env.MIZUKI_HTML||path.join(dev,'../release/index.html'),'utf8');
 const start=html.indexOf('async function mzApi('),end=html.indexOf('function mzDefaultCloud()',start);
 const hostStart=html.indexOf('async function syncSerializeV030(');
 const host=hostStart<0?'':html.slice(hostStart,html.indexOf('\n}\n',hostStart)+3);
 const code=host+html.slice(start,end);assert.ok(code.includes('archiveOnlySettings'),'Run against the built v0.21 artifact');
 const a=device(server()),packets=[];a.context.db._all=async()=>[{value:'sk-companion-test-secret'}];a.context.liveKeys=new Map();
 a.context.fetch=async(url,request)=>{packets.push({url,...request});return {ok:true,json:async()=>({ok:true})};};
 vm.runInContext(code,a.context);
 await a.context.mzApi('/companion/lina','PUT',{baseRev:0,body:archive()});
 assert.equal(packets.length,1);assert.deepEqual(JSON.parse(packets[0].body).body.settings,archive().settings);
 assert.equal(packets[0].headers['X-Mizuki-Account'],'a@example.test');
 for(const [url,body] of [
  ['/companion/lina',{...archive(),note:'sk-companion-test-secret'}],
  ['/companion/lina',{...archive(),settings:{apiKey:'unexpected'}}],
  ['/cards/lina',{name:'Lina',settings:{emotion:true}}],
  ['/companion/lina',{...archive(),profile:{authorization:'Bearer secret'}}]
 ])await assert.rejects(a.context.mzApi(url,'PUT',{baseRev:0,body}),/凭据/);
 assert.equal(packets.length,1);
});
