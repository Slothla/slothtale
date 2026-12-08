/* Native shared-realm contracts. Browser acceptance is a separate real-browser gate. */
const test=require('node:test'),assert=require('node:assert/strict');
const {installSharedCoreV028:install,classifyMvuBundleUrlV028:classify}=require('../../shared-core-v028.js');
const Sandbox=require('../../script-sandbox-v028.js');
const helper=require('../../../plugins-v026/mizuki-tavern-helper.js');
const lodash=require('../../../plugins-v026/lodash-4.18.1.js');
function fixture(){
 const api={},calls=[],logs=[],root={setTimeout,clearTimeout,console:{warn(){},error(){}},_:lodash,jQuery:{fn:{jquery:'synthetic'}}};
 const rpc=(method,args)=>{const handled=core.intercept(method,args);if(handled)return handled.value;calls.push({method,args});return Promise.resolve({ok:true});};
 const core=install(api,{root,error:(code,message)=>Object.assign(Error(message),{code}),rpc,log:(level,message)=>logs.push({level,message})});
 const mirror={epoch:'synthetic-epoch',chatId:'chat',revision:4,total:3,lastFloor:2,activeFloor:1,activeMessageId:'m1',viewEpoch:1,
 rows:[{id:'m0',index:0,role:'assistant',name:'Lina',content:'合成开场白'},{id:'m1',index:1,role:'user',name:'测试者',content:'选择'},{id:'m2',index:2,role:'assistant',name:'Lina',content:'合成正文'}],
 snapshots:{m0:{stat_data:{hp:[100,'生命']}},m1:{stat_data:{hp:[90,'生命']}},m2:{stat_data:{hp:[80,'生命']},delta_data:{hp:'90->80 '}}},scopes:{chat:{stat_data:{hp:[80,'生命']}},global:{label:'合成'}}};
 core.seed(mirror);return {api,core,root,calls,logs,mirror,rpc};
}
test('native MVU preexists and mirrors provide plain synchronous values without aliases',()=>{
 const {api,root,mirror}=fixture();assert.equal(typeof root.Mvu.getMvuData,'function');assert.equal(typeof root.Mvu.replaceMvuData,'function');assert(Object.isFrozen(root.Mvu));
 assert.equal(api.getCurrentMessageIdSync(),1);assert.equal(api.getLastMessageIdSync(),2);
 const messages=api.getChatMessagesSync(-1);assert(Array.isArray(messages));assert.equal(messages[0].data.delta_data.hp,'90->80 ');
 messages[0].data.stat_data.hp[0]=1;assert.equal(api.getVariablesSync({type:'message',message_id:2}).stat_data.hp[0],80);assert.equal(mirror.snapshots.m2.stat_data.hp[0],80);
});
test('bounded mirror rejects missing bodies/snapshots and supports old Promise range argument',async()=>{
 const {api,core,mirror}=fixture();assert.equal((await api.getChatMessagesSync(Promise.resolve(1)))[0].message,'选择');
 delete mirror.snapshots.m0;core.seed({...mirror,revision:5});assert.throws(()=>api.getChatMessagesSync(0),{code:'MIRROR_MISS'});
 assert.throws(()=>api.getVariablesSync({type:'preset'}),{code:'INVALID_SCOPE'});assert.throws(()=>core.seed({...mirror,revision:3}),{code:'STALE_MIRROR'});
});
test('registry preserves frozen objects, synchronous methods, callbacks and true unsubscribe values',async()=>{
 const {api,root}=fixture();let callback;const unsubscribe=()=>{callback=null;};
 const engine=Object.freeze({spec:'synthetic',read:()=>42,register:fn=>{callback=fn;return unsubscribe;},call:async text=>callback(text)});
 const pending=api.waitGlobalInitialized('LinaEngine',100);assert.equal(api.initializeGlobal('LinaEngine',engine),engine);assert.equal(await pending,engine);assert.equal(root.LinaEngine,engine);
 assert.equal((await api.waitGlobalInitialized('LinaEngine')).read(),42);const cb=x=>x+' ok';assert.equal(root.LinaEngine.register(cb),unsubscribe);assert.equal(await root.LinaEngine.call('Lina'),'Lina ok');unsubscribe();assert.equal(callback,null);
 assert.throws(()=>api.initializeGlobal('LinaEngine',{}),{code:'GLOBAL_ALREADY_INITIALIZED'});assert.throws(()=>api.initializeGlobal('Mvu',{}),{code:'GLOBAL_ALREADY_INITIALIZED'});assert.equal(await api.waitGlobalInitialized('Mvu'),root.Mvu);
});
test('MVU hooks are mutable ordered awaited transactions; replace retains listener argument identity',async()=>{
 const {api,core,root}=fixture();const events=root.Mvu.events,order=[];
 api.onMutable(events.VARIABLE_UPDATE_STARTED,async function(vars){assert.equal(arguments.length,1);order.push('start');await root.Mvu.replaceMvuData({...vars,stat_data:{hp:[75,'生命']}});order.push('updated');});
 api.onMutable(events.VARIABLE_UPDATE_STARTED,vars=>{assert.equal(vars.stat_data.hp[0],75);order.push('next');});
 const result=await core.runMutable(events.VARIABLE_UPDATE_STARTED,[{stat_data:{hp:[80,'生命']}}],undefined,'t1');assert.deepEqual(order,['start','updated','next']);assert.equal(result.args[0].stat_data.hp[0],75);assert.equal(result.variables.stat_data.hp[0],75);
 api.onMutable(events.SINGLE_VARIABLE_UPDATED,async(stat,path,old,next)=>{assert.equal(old,100);assert.equal(next,80);await root.Mvu.replaceMvuData({stat_data:{hp:[70,'生命']}});assert.equal(stat.hp[0],70);});
 const single=await core.runMutable(events.SINGLE_VARIABLE_UPDATED,[{hp:[80,'生命']},'hp',100,80],{stat_data:{hp:[80,'生命']}},'t2');assert.equal(single.args[0].hp[0],70);
 api.onMutable(events.BEFORE_MESSAGE_UPDATE,ctx=>{ctx.message_content+=' 合成结算';ctx.variables.stat_data.hp[0]=65;});
 const before=await core.runMutable(events.BEFORE_MESSAGE_UPDATE,[{variables:{stat_data:{hp:[70,'生命']}},message_content:'正文'}],undefined,'t3');assert.equal(before.args[0].message_content,'正文 合成结算');assert.equal(before.variables.stat_data.hp[0],65);
});
test('MVU hook failures and canceled asynchronous work do not resolve a successful transaction',async()=>{
 const f=fixture(),name=f.root.Mvu.events.VARIABLE_UPDATE_ENDED;let release;
 f.api.onMutable(name,async()=>{assert.throws(()=>f.core.intercept('networkRequest',[{}]),{code:'HOOK_REENTRANT'});await new Promise(r=>release=r);});
 const pending=f.core.runMutable(name,[{stat_data:{}},{stat_data:{}}],null,'tx');f.core.cancelHook('tx');release();await assert.rejects(pending,{code:'ABORTED'});
 const g=fixture();g.api.onMutable(name,()=>{throw Error('synthetic listener failure')});await assert.rejects(g.core.runMutable(name,[{},{}],null,'x'),/synthetic listener failure/);
});
test('official MVU URL recognition is exact and returns one native stub diagnostic',()=>{
 for(const host of ['cdn.jsdelivr.net','testingcf.jsdelivr.net','fastly.jsdelivr.net'])assert(classify('https://'+host+'/gh/MagicalAstrogy/MagVarUpdate@0a730cd4a9b99689d1135a49b542c780b977c24c/artifact/bundle.js?mwg=0.5.155'));
 for(const u of ['http://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@0a730cd/artifact/bundle.js','https://user@testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@0a730cd/artifact/bundle.js','https://testingcf.jsdelivr.net:444/gh/MagicalAstrogy/MagVarUpdate@0a730cd/artifact/bundle.js','https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdateExtra@0a730cd/artifact/bundle.js','https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@0a730cd/artifact/other.js'])assert(!classify(u),u);
 const f=fixture();f.core.mvuStub();f.core.mvuStub();assert.equal(f.logs.length,1);
});
test('helper adapter exposes synchronous reads and strict MVU dispatch while retaining Async extensions',async()=>{
 const f=fixture();f.api.on=()=>()=>{};f.api.getVariables=()=>Promise.resolve({});f.api.getMessages=()=>Promise.resolve([]);f.root.Mizuki=f.api;
 const api=helper.install(f.root,f.api);await api.ready;assert.equal(api.getCurrentMessageId(),1);assert.equal(api.getLastMessageId(),2);assert.equal(api.getChatMessages(2)[0].message,'合成正文');assert.equal(api.getVariables().stat_data.hp[0],80);assert.equal(typeof api.getChatMessagesAsync,'function');
 let calls=0;api.eventOn(f.root.Mvu.events.VARIABLE_UPDATE_STARTED,vars=>{calls++;vars.stat_data.hp[0]=20;});const result=await f.core.runMutable(f.root.Mvu.events.VARIABLE_UPDATE_STARTED,[{stat_data:{hp:[30,'生命']}}],null,'a');assert.equal(result.args[0].stat_data.hp[0],20);assert.equal(calls,1);
 api.eventOn(f.root.Mvu.events.VARIABLE_UPDATE_ENDED,()=>{throw Error('strict')});await assert.rejects(f.core.runMutable(f.root.Mvu.events.VARIABLE_UPDATE_ENDED,[{},{}],null,'b'),/strict/);
});
test('native message append keeps small schema; new limits leave RPC caps unchanged',()=>{
 assert.equal(Sandbox.LIMITS.scripts,4*1024*1024);assert.equal(Sandbox.LIMITS.totalCode,12*1024*1024);assert.equal(Sandbox.LIMITS.input,262144);
 assert.deepEqual(Sandbox.validateCall('createChatMessages',[[{role:'user',message:'合成选择'}],{refresh:'affected'}]),[[{role:'user',message:'合成选择'}],{refresh:'affected'}]);
 assert.throws(()=>Sandbox.validateCall('createChatMessages',[[{role:'system',message:'no'}],{}]),{code:'BAD_ARGUMENT'});assert.throws(()=>Sandbox.validateCall('createChatMessages',[[{role:'user',message:'x',id:'spoof'}],{}]),{code:'BAD_ARGUMENT'});
 assert.equal(Sandbox.PERMISSION.createChatMessages,'editHistory');assert(!Sandbox.runtimeCSP().includes('allow-same-origin'));
});

test('actual code admission accepts 3 MiB and rejects >4 MiB per program and >12 MiB total by UTF-8 bytes',()=>{
 const code='/*'+'x'.repeat(3*1024*1024-4)+'*/';assert.equal(Buffer.byteLength(code),3*1024*1024);assert.equal(Sandbox.validateProgramsV028({scripts:[{id:'large-synthetic',code}]}).scripts[0].code,code);
 assert.throws(()=>Sandbox.validateProgramsV028({scripts:[{code:'x'.repeat(4*1024*1024+1)}]}),{code:'CODE_LIMIT'});
 assert.throws(()=>Sandbox.validateProgramsV028({scripts:[{code:'合'.repeat(2*1024*1024)}]}),{code:'CODE_LIMIT'});
 assert.throws(()=>Sandbox.validateProgramsV028({html:'x',scripts:Array.from({length:4},()=>({code}))}),{code:'CODE_LIMIT'});
});
test('hook envelope with no card listeners reports unhandled and does not create an empty settlement',async()=>{
 const f=fixture();f.api.on=()=>()=>{};f.api.getVariables=()=>Promise.resolve({});helper.install(f.root,f.api);const result=await f.core.runMutable(f.root.Mvu.events.VARIABLE_UPDATE_STARTED,[{stat_data:{hp:80}}],{stat_data:{hp:80}},'none');assert.equal(result.handled,false);
});

test('scope aliases avoid duplicated tables and omitted global scope is an explicit MIRROR_MISS',()=>{
 const f=fixture();f.mirror.scopes={chatRef:'m2'};f.core.seed({...f.mirror,revision:5});assert.equal(f.api.getVariablesSync().stat_data.hp[0],80);assert.throws(()=>f.api.getVariablesSync({type:'global'}),{code:'MIRROR_MISS'});
});
