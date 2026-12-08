/* Actual host adapter in a Node VM: persistence/DOM/permission prompts are test doubles.
 * These tests verify transaction ordering/CAS and mirror ACK behavior, not browser isolation. */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const DEV=path.resolve(__dirname,'../..'),runtime=fs.readFileSync(path.join(DEV,'scripts-runtime-v028.js'),'utf8'),shared=fs.readFileSync(path.join(DEV,'scripts-shared-v028.js'),'utf8');
const M=require('../../mvu-v026.js'),T=require('../../tavern-macros-v025.js'),S=require('../../script-sandbox-v028.js');
const clone=x=>JSON.parse(JSON.stringify(x));
function span(source,a,b){const start=source.indexOf(a),end=source.indexOf(b,start+a.length);assert(start>=0&&end>start,a);return source.slice(start,end);}
const used=span(runtime,'function scriptPublicMessageV026(', 'function scriptPermissionNameV026(')+span(runtime,'async function scriptHistoryV026(', 'async function scriptNetworkV026(')+span(runtime,'async function scriptDispatchV026(', 'function scriptDestroyV026(');
function harness({snapshot,save,ack}={}){
 const chat={id:'chat',characterId:'lina',messages:[{id:'a',role:'assistant',content:'A',tavernVariableSnapshot:{stat_data:{hp:100}}},{id:'b',role:'assistant',content:'B',tavernVariableSnapshot:{stat_data:{hp:90}}},{id:'c',role:'assistant',content:'C',tavernVariableSnapshot:{stat_data:{hp:80}}}],tavernVariables:{stat_data:{hp:80}},tavernVariableInitial:{stat_data:{hp:100}}};
 const role={id:'lina',name:'Lina Synthetic',mode:'rp',cardV2:{data:{name:'Lina Synthetic',description:'Synthetic',extensions:{}}},tavern:{}};
 const calls={saved:[],snapshots:[],mirrors:[],logs:[],guards:[],generation:[],pluginWrites:[]};let sequence=0;
 const record={key:'frame',characterId:'lina',chatId:'chat',messageId:'c',epoch:'epoch',viewEpoch:0};
 record.sandbox={getState:()=>({state:'running'}),updateMirror:async value=>{calls.mirrors.push(clone(value));await ack?.(value);},guard:async(...a)=>calls.guards.push(a),event(){}};
 const realm={TextEncoder,URL,AbortController,Map,Set,WeakMap,crypto:crypto.webcrypto,Date,clone,queueMicrotask,Promise,console,structuredClone,
 currentChat:chat,currentCharacter:role,wsPage:'chat/chat',loading:false,summarizing:false,operationBusy:false,homeVisible:false,
 state:{settings:{tavernGlobalVariables:{label:'synthetic'},userName:'合成玩家'}},scriptFramesV026:new Map([['frame',record]]),scriptSnapshotsV026:new Map(),scriptStoppedV026:new Set(),scriptInjectionsV026:new Map(),scriptPluginsV026:[],scriptActiveChatV026:'chat',scriptFocusedMessageV026:'',SCRIPT_PLUGIN_META_V026:'plugins',tavernPluginIdsV027:['jquery','lodash','mizuki-tavern-helper'],
 document:{querySelector:()=>null,addEventListener(){}},addEventListener(){},$(){return null;},requestAnimationFrame:fn=>fn(),updateButtons(){},renderAll(){},renderChat(){},
 scriptFeatureV026:()=>true,scriptPermissionsV026:()=>({run:true,editHistory:true,generate:true}),scriptLogV026:(id,row)=>calls.logs.push(row),personaFor:()=>null,
 MvuV026:M,TavernMacrosV025:T,MizukiSandboxV026:{responseValue:(method,value)=>S.responseValue(method,clone(value))},mvuEnabledV026:()=>false,
 iso:()=> '2026-12-04T00:00:00Z',uid:()=> 'new-'+(++sequence),isDraft:chat=>!!chat.draft,
 db:{snapshotChat:async c=>{calls.snapshots.push(clone(c));await snapshot?.(c);},setMeta:async()=>{}},queueWrite:fn=>fn(),
 persistChat:async c=>{await save?.(c);calls.saved.push(clone(c));},persistSettings:async()=>{},tavernVariableCheckpointV025:async()=>realm.persistChat(realm.currentChat),
 tavernArchiveMessageV025:async(c,m)=>{m.tavernVariableSnapshot=clone(c.tavernVariables);},tavernEditedV025:async()=>{},tavernRollbackV025:()=>{},
 scriptQueueGenerationV026:(r,kind,text)=>{calls.generation.push({kind,text});return {started:true,requestId:'synthetic'};},tavernMacroContextV025:c=>({chat:c,character:role,settings:realm.state.settings}),
 rewindMemoryBeforeIndex(){},diceInvalidate(){},repairMemory(){},repairContextWindow(){},restoreTrackerAt(){},
 scriptEmitV026(){},scriptMessageEventV026(){},scriptLoadPluginsV026:async()=>{},scriptReconcileV026:async()=>{},scriptDestroyV026(){},scriptDestroyAllV026(){},scriptScheduleV026(){},scriptReportV026:(c,r)=>r,
 tavernRenderRoleTabV027(){},tavernPrepareRoleV027:async()=>{},tavernInstallDefaultsV027:async()=>true,scriptPluginListV026(){},
 scriptStorePluginsV026:async list=>{realm.scriptPluginsV026=list;calls.pluginWrites.push(clone(list));},scriptTrustLedgerV027:{},location:{href:'https://synthetic.example.test/',origin:'https://synthetic.example.test'}
 };
 vm.createContext(realm);vm.runInContext(fs.readFileSync(path.join(DEV,'plugins-v026.js'),'utf8')+'\n'+used+'\n'+shared,realm);
 realm.scriptBuildMirrorV028(record,chat);
 return {realm,record,chat,role,calls,binding:()=>({epoch:record.mirror.epoch,revision:record.mirror.revision,viewEpoch:record.mirror.viewEpoch,messageId:record.mirror.activeMessageId}),run:(method,args,ctx)=>realm.scriptDispatchV026(record,method,args,ctx||{binding:{epoch:record.mirror.epoch,revision:record.mirror.revision,viewEpoch:record.mirror.viewEpoch,messageId:record.mirror.activeMessageId}})};
}
test('parallel delete/edit cannot mutate a shifted message after snapshot wait; stale queued write fails CAS',async()=>{
 let release;const h=harness({snapshot:()=>new Promise(r=>release=r)}),ctx={binding:hypotheticalBinding()};function hypotheticalBinding(){return {epoch:'epoch',revision:0,viewEpoch:0,messageId:'c'};}
 const first=h.run('deleteMessage',['a'],ctx);await new Promise(r=>setImmediate(r));const second=h.run('editMessage',['b','B edited'],ctx);const secondResult=second.catch(e=>e);
 assert.equal(h.calls.snapshots.length,1);release();await first;const error=await secondResult;assert.equal(error.code,'REVISION_CONFLICT');assert.deepEqual(h.chat.messages.map(m=>[m.id,m.content]),[['b','B'],['c','C']]);assert.equal(h.calls.saved.length,1);
});
test('history rechecks context after snapshot await before touching any message',async()=>{
 let release;const h=harness({snapshot:()=>new Promise(r=>release=r)}),before=clone(h.chat.messages);const pending=h.run('editMessage',['b','new']);await new Promise(r=>setImmediate(r));h.realm.currentChat={id:'other',messages:[]};release();await assert.rejects(pending,/当前对话/);assert.deepEqual(h.chat.messages,before);assert.equal(h.calls.saved.length,0);
});
test('committed variable writes publish mirror before RPC resolution; ACK failure does not roll back DB success',async()=>{
 let release,done=false;const h=harness({ack:()=>new Promise(r=>release=r)});const pending=h.run('setVariables',['chat',{stat_data:{hp:65}},{replace:true,expectedRevision:0}]).then(()=>done=true);await new Promise(r=>setImmediate(r));assert.equal(h.calls.saved.length,1);assert.equal(done,false);assert.equal(h.calls.mirrors[0].snapshots.c.stat_data.hp,65);release();await new Promise(r=>setImmediate(r));if(!done)release();await pending;assert(done);
 const fail=harness({ack:()=>Promise.reject(Error('synthetic ACK failure'))});await fail.run('setVariables',['chat',{stat_data:{hp:55}},{replace:true,expectedRevision:0}]);assert.equal(fail.calls.saved[0].tavernVariables.stat_data.hp,55);assert.equal(fail.chat.tavernVariables.stat_data.hp,55);assert(fail.calls.logs.some(r=>r.message.includes('同步镜像未确认')));
});
test('createChatMessages appends without generation; /pass is readonly and /trigger generates separately',async()=>{
 const h=harness();const out=await h.run('createChatMessages',[[{role:'user',message:'合成选择'}],{refresh:'affected'}]);assert.deepEqual(clone(out),[3]);assert.equal(h.chat.messages.at(-1).role,'user');assert.equal(h.calls.generation.length,0);assert(h.calls.guards.some(a=>a[0]==='generate'&&a[1]==='createChatMessages'));
 assert.equal(await h.run('runCommand',['/pass {{user}}']),'合成玩家');assert.equal(h.calls.generation.length,0);
 await h.run('runCommand',['/trigger']);assert.equal(h.calls.generation.length,1);assert.equal(h.calls.generation[0].kind,'generate');assert(h.calls.mirrors.some(m=>m.snapshots['new-1']?.stat_data.hp===80));
});
test('native writes reject a stale revision and block concurrent active generation',async()=>{
 const h=harness();await assert.rejects(h.run('setVariables',['chat',{stat_data:{hp:1}},{replace:true,expectedRevision:99}]),{code:'REVISION_CONFLICT'});assert.equal(h.chat.tavernVariables.stat_data.hp,80);h.realm.loading=true;await assert.rejects(h.run('deleteMessage',['a']),{code:'WRITE_BUSY'});assert.equal(h.calls.saved.length,0);
});
test('quiet site upgrade only replaces installed enabled defaults, retains disabled and custom imports',async()=>{
 const h=harness(),pack=path.join(DEV,'../plugins-v026'),catalog=JSON.parse(fs.readFileSync(path.join(pack,'plugins.json')));h.realm.document.querySelector=()=>({});
 const parse=(id,changes={})=>{const row=catalog.plugins.find(p=>p.id===id);const plugin=h.realm.MizukiPluginFormatV026.parse(fs.readFileSync(path.join(pack,row.file),'utf8'),'本站兼容插件');return {...plugin,sha256:row.sha256,defaultSiteV028:true,...changes};};
 h.realm.scriptPluginsV026=[parse('jquery',{enabled:false,sha256:'old-jquery'}),parse('mizuki-tavern-helper',{sha256:'old-helper'})];
 const hits=[];h.realm.fetch=async url=>{hits.push(String(url));const name=new URL(url).pathname.split('/').at(-1);return {ok:true,text:async()=>name==='plugins.json'?JSON.stringify(catalog):fs.readFileSync(path.join(pack,name),'utf8')};};
 await h.realm.scriptUpgradeDefaultsV028({quiet:true,force:true});assert.equal(h.calls.pluginWrites.length,1);assert.equal(h.realm.scriptPluginsV026.find(p=>p.id==='jquery').sha256,'old-jquery');assert(!h.realm.scriptPluginsV026.some(p=>p.id==='lodash'));assert.equal(h.realm.scriptPluginsV026.find(p=>p.id==='mizuki-tavern-helper').sha256,catalog.plugins.find(p=>p.id==='mizuki-tavern-helper').sha256);assert(!hits.some(x=>x.endsWith('jquery-3.7.1.js')));
 const before=clone(h.realm.scriptPluginsV026);h.realm.fetch=async()=>{throw Error('offline')};assert.equal(await h.realm.scriptUpgradeDefaultsV028({quiet:true,force:true}),false);assert.deepEqual(clone(h.realm.scriptPluginsV026),before);
});
test('shared consent ignores site default SHA changes but includes manually imported plugin SHA',async()=>{
 const h=harness();h.role.scriptPluginsV026=['custom'];const plugin={id:'custom',manifest:{provides:[],requires:[]},enabled:true,sha256:'a',source:'手动导入'};h.realm.scriptPluginsV026=[plugin];
 const first=await h.realm.scriptSharedHashV028(h.role);plugin.sha256='b';assert.notEqual(await h.realm.scriptSharedHashV028(h.role),first);
 plugin.id='jquery';plugin.defaultSiteV028=true;h.role.scriptPluginsV026=['jquery'];const second=await h.realm.scriptSharedHashV028(h.role);plugin.sha256='c';assert.equal(await h.realm.scriptSharedHashV028(h.role),second);
});

test('large valid snapshots retain current/latest before history and fit combined node/byte caps',()=>{
 const h=harness(),vars={stat_data:Object.fromEntries(Array.from({length:2500},(_,i)=>['field'+i,i]))};
 h.chat.messages=Array.from({length:12},(_,i)=>({id:'m'+i,role:'assistant',content:'synthetic '+i,tavernVariableSnapshot:clone(vars)}));h.chat.tavernVariables=clone(vars);h.record.messageId='m11';
 const mirror=h.realm.scriptBuildMirrorV028(h.record,h.chat);assert(mirror.snapshots.m11);assert.equal(mirror.scopes.chatRef,'m11');assert(Object.keys(mirror.snapshots).length<10);assert.doesNotThrow(()=>S.responseValue('getVariables',clone(mirror)));
 h.record.messageId='m0';const history=h.realm.scriptBuildMirrorV028(h.record,h.chat);assert(history.snapshots.m0);assert(history.snapshots.m11);assert.equal(history.scopes.chatRef,'m0');assert.doesNotThrow(()=>S.responseValue('getVariables',clone(history)));
});
