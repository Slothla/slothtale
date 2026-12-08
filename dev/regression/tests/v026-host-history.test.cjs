/* Isolated host history regression: actual source functions + v0.25 macros.
 * UI, memory repair and persistence are stubs. This does not claim iframe/RPC
 * authorization coverage; those boundaries have their own Chromium suite.
 */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..');
const T=require(path.join(ROOT,'tavern-macros-v025.js'));
const host=fs.readFileSync(path.join(ROOT,'scripts-runtime-v026.js'),'utf8');
const old=fs.readFileSync(path.join(ROOT,'tavern-runtime-v025.js'),'utf8');
const mvu=fs.readFileSync(path.join(ROOT,'mvu-runtime-v026.js'),'utf8');
const pluginSource=fs.readFileSync(path.join(ROOT,'plugins-v026.js'),'utf8');
const M=require(path.join(ROOT,'mvu-v026.js'));
const plain=value=>JSON.parse(JSON.stringify(value));

function between(source,start,end){
 const at=source.indexOf(start),to=source.indexOf(end,at+start.length);
 assert.ok(at>=0&&to>at,'Unique source anchors must exist: '+start);
 assert.equal(source.indexOf(start,at+start.length),-1,'Source anchor must be unique: '+start);
 return source.slice(at,to);
}
const contextSource=between(host,'function scriptCheckContextV026(','function scriptSnapshotV026(');
const variableScopeSource=between(host,'function scriptSnapshotV026(','function scriptCleanDataV026(');
const cleanDataSource=between(host,'function scriptCleanDataV026(','function scriptPermissionNameV026(');
const authorizeSource=between(host,'function scriptPermissionNameV026(','function scriptEmitV026(');
const dispatchSource=between(host,'async function scriptDispatchV026(','function scriptDestroyV026(');
const injectionSource=between(host,' const oldPrompt=promptMessages;',' const oldBackup=fullBackup;');
const historySource=between(host,'async function scriptHistoryV026(','async function scriptNetworkV026(');
const rollbackSource=between(old,'function tavernRollbackV025(','async function tavernEditedV025(');
const editedSource=between(old,'async function tavernEditedV025(','function tavernWorldEntriesV025(');
const replaySource=between(mvu,'function mvuReplayAfterHistoryV026(','const mvuLegacyMacroAllowedV026=');

function harness({afterBackup,afterAsk,featureA=true,mvuEnabled=false}={}){
 const globals={count:20};
 const messages=[1,2,3].map(n=>({id:'m'+n,role:n===1?'user':'assistant',content:'Lina synthetic '+n,tavernVariableSnapshot:{count:n,keep:'same'},tavernWorldSnapshot:{turn:n}}));
 // A saved write macro in a later message must not run again after an earlier
 // edit/delete: only the existing later snapshot is restored for non-MVU data.
 messages[2].content+=' {{incglobalvar::count}}';
 const chat={id:'chat',characterId:'Lina',messages,tavernVariables:{count:3,keep:'same'},tavernVariableInitial:{count:0,keep:'same'}};
 const record={key:'frame',chatId:chat.id,characterId:chat.characterId};
 const calls={backups:[],persisted:0,events:[],archive:[],memory:0,permissionSaves:0};
 const realm={
  currentChat:chat,currentCharacter:{id:'Lina',mode:'rp'},state:{settings:{tavernGlobalVariables:globals}},TextEncoder,URL,MvuV026:M,
  loading:false,summarizing:false,wsPage:'chat/chat',scriptFramesV026:new Map([[record.key,record]]),
  scriptFeatureV026:key=>key==='A'?featureA:true,scriptPermissionsV026:()=>({run:true}),
  scriptAskV026:async()=>{await afterAsk?.(realm);return 'always';},scriptSavePermissionV026:async()=>{calls.permissionSaves++;},
  mvuEnabledV026:()=>mvuEnabled,TavernMacrosV025:T,clone:structuredClone,
  tavernWorldTurnsV025:new WeakMap(),tavernAssemblyV025:new WeakMap(),tavernActiveV025:()=>true,
  db:{snapshotChat:async c=>{calls.backups.push(structuredClone(c));await afterBackup?.(realm);}},
  rewindMemoryBeforeIndex:()=>calls.memory++,diceInvalidate(){},repairMemory(){},repairContextWindow(){},restoreTrackerAt(){},
  iso:()=> '2026-12-03T00:00:00Z',persistChat:async()=>{calls.persisted++;},tavernVariableCheckpointV025:async()=>{calls.persisted++;},
  scriptEmitV026:(name,payload)=>calls.events.push({name,payload}),renderAll(){},
  tavernArchiveMessageV025:async(c,m,options)=>{
   calls.archive.push(m.id);if(options?.isEdit)T.resetMessage(c,m.id);
   const result=T.expand(m.content,{chat:c,character:realm.currentCharacter,settings:realm.state.settings},{mode:'message',messageKey:m.id,allowSideEffects:true});
   m.content=result.text;T.captureVariables(c,m);
  },
 };
 const context=vm.createContext(realm);
 vm.runInContext(pluginSource+'\n'+contextSource+variableScopeSource+cleanDataSource+authorizeSource+dispatchSource+rollbackSource+editedSource+replaySource+historySource,context,{filename:'isolated-actual-host-history.js'});
 return {chat,record,calls,globals,realm,run:(method,id,text,ctx={})=>context.scriptHistoryV026(record,method,id,text,ctx),read:scope=>context.scriptSnapshotV026(record,scope),writeScope:scope=>context.scriptWriteScopeV026(scope),authorize:ctx=>context.scriptAuthorizeV026(record,'editHistory','editMessage',[],ctx),dispatch:(method,args,ctx={})=>context.scriptDispatchV026(record,method,args,ctx)};
}
const tests=[];function test(name,fn){tests.push({name,fn});}

test('delete latest message restores actual v0.25 local/world snapshot with MVU disabled',async()=>{
 const h=harness();await h.run('deleteMessage','m3');
 assert.deepEqual(h.chat.messages.map(m=>m.id),['m1','m2']);assert.deepEqual(plain(h.chat.tavernVariables),{count:2,keep:'same'});
 assert.deepEqual(h.chat.tavernWorldState,{turn:2});assert.equal(h.globals.count,20);
 assert.equal(h.calls.backups[0].messages.length,3);assert.equal(h.calls.persisted,1);assert.deepEqual(h.calls.archive,[]);
});
test('delete an earlier message keeps later text and later snapshot without repeating global macros',async()=>{
 const h=harness(),last=structuredClone(h.chat.messages[2]);await h.run('deleteMessage','m2');
 assert.deepEqual(h.chat.messages.map(m=>m.id),['m1','m3']);assert.deepEqual(h.chat.messages[1],last);
 assert.deepEqual(plain(h.chat.tavernVariables),last.tavernVariableSnapshot);assert.equal(h.globals.count,20);assert.deepEqual(h.calls.archive,[]);
});
test('historical edit archives the edited message once and restores the retained latest snapshot',async()=>{
 const h=harness(),last=structuredClone(h.chat.messages[2]);await h.run('editMessage','m2','Lina edited {{setvar::count::9}}');
 assert.equal(h.chat.messages.length,3);assert.equal(h.chat.messages[1].tavernVariableSnapshot.count,'9');
 assert.deepEqual(h.chat.messages[2],last);assert.deepEqual(plain(h.chat.tavernVariables),last.tavernVariableSnapshot);
 assert.equal(h.globals.count,20);assert.deepEqual(h.calls.archive,['m2']);assert.equal(h.calls.events[0].name,'message_edited');
});
test('editing the latest message retains its newly archived variable values',async()=>{
 const h=harness();await h.run('editMessage','m3','Lina edited {{setvar::count::9}}');
 assert.equal(h.chat.tavernVariables.count,'9');assert.equal(h.chat.messages[2].tavernVariableSnapshot.count,'9');
 assert.equal(h.globals.count,20);assert.deepEqual(h.calls.archive,['m3']);
});
test('feature A off still rolls local variables back when every ordinary message is deleted',async()=>{
 const h=harness({featureA:false});for(const id of ['m3','m2','m1'])await h.run('deleteMessage',id);
 assert.deepEqual(plain(h.chat.tavernVariables),{count:0,keep:'same'});assert.equal(h.chat.tavernWorldState,undefined);
 assert.equal(h.globals.count,20);assert.equal(h.chat.messages.length,0);
});
test('aborted context or changed chat after recovery snapshot does not edit or persist history',async()=>{
 for(const change of ['abort','chat']){
  const controller=new AbortController();const h=harness({afterBackup:r=>{if(change==='abort')controller.abort();else r.currentChat={id:'other',messages:[]};}}),before=structuredClone(h.chat);
  await assert.rejects(h.run('editMessage','m2','must not commit',{signal:controller.signal}),/取消|当前对话/);
  assert.deepEqual(h.chat,before);assert.equal(h.calls.persisted,0);assert.equal(h.calls.memory,0);assert.deepEqual(h.calls.archive,[]);
 }
});
test('older frame reads its saved message variables, while default writes target latest and explicit history writes fail',async()=>{
 const h=harness();h.record.messageId='m1';
 assert.equal(h.read().count,1);assert.equal(h.read('message').count,1);
 assert.equal(h.read({type:'message',messageId:'m2'}).count,2);assert.equal(h.read({type:'message',messageId:'m3'}).count,3);
 assert.equal(h.read('global').count,20);assert.equal(h.writeScope('message'),'chat');
 assert.equal(h.writeScope({type:'message',messageId:'m3'}),'chat');
 assert.throws(()=>h.writeScope({type:'message',messageId:'m1'}),/历史消息/);
 const copy=h.read();copy.count=999;assert.equal(h.chat.messages[0].tavernVariableSnapshot.count,1);
});
test('authorization rechecks cancellation and chat identity after the prompt before saving permission',async()=>{
 for(const change of ['abort','chat']){
  const controller=new AbortController();const h=harness({afterAsk:r=>{if(change==='abort')controller.abort();else r.currentChat={id:'other',messages:[]};}});
  await assert.rejects(h.authorize({signal:controller.signal}),/取消|当前对话/);
  assert.equal(h.calls.permissionSaves,0);assert.equal(h.record.authorizing,false);
 }
});
test('invalid MVU variable patch is rejected before live state or snapshots are modified',async()=>{
 const h=harness({mvuEnabled:true});h.chat.tavernVariables.stat_data={hp:10};h.chat.tavernVariables.schema={};
 const before=structuredClone(h.chat);let deep=1;for(let i=0;i<13;i++)deep={a:deep};
 await assert.rejects(h.dispatch('setVariables',['chat',{stat_data:deep}]),/深度|上限/);
 assert.deepEqual(h.chat,before);assert.equal(h.calls.persisted,0);
 await h.dispatch('setVariables',['chat',{stat_data:{hp:7}}]);assert.equal(h.chat.tavernVariables.stat_data.hp,7);assert.equal(h.calls.persisted,1);
});
test('D injection consumption removes only assembled IDs, preserves concurrent additions, and keeps default messages identical',async()=>{
 const chat={id:'chat'},base=[{role:'system',content:'unchanged prefix bytes'}];
 const map=new Map([['A',{id:'A',text:'Lina A',chatId:chat.id,position:0}]]);
 const realm={promptMessages:()=>base,tavernBeforeRequestV025:async()=>{map.set('B',{id:'B',text:'Lina B',chatId:chat.id,position:0});},scriptFeatureV026:()=>true,scriptInjectionsV026:map,scriptAssembledInjectionsV026:new WeakMap(),tavernAssemblyV025:new WeakMap(),companionAssemblyResults:new WeakMap()};
 const context=vm.createContext(realm);vm.runInContext(injectionSource,context);
 const result=context.promptMessages(chat,{});assert.equal(result.length,2);assert.equal(result[0],base[0]);assert.match(result[1].content,/Lina A/);
 await context.tavernBeforeRequestV025(chat,{});assert.equal(map.has('A'),false);assert.equal(map.has('B'),true);
 context.promptMessages(chat,{preview:true});await context.tavernBeforeRequestV025(chat,{preview:true});assert.equal(map.has('B'),true);
 map.clear();assert.equal(context.promptMessages(chat,{}),base);assert.equal(JSON.stringify(base),'[{"role":"system","content":"unchanged prefix bytes"}]');
});

(async()=>{
 const results=[];
 for(const {name,fn} of tests){try{await fn();results.push({name,passed:true});console.log('PASS '+name);}catch(error){results.push({name,passed:false,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);}}
 const hash=text=>crypto.createHash('sha256').update(text).digest('hex');
 const report={scope:'Actual host history, context, variable, authorization and injection functions in Node VM; real v0.25 macros and v0.26 data validators. Persistence, memory, authorization prompt and UI stubs. Not an iframe security test.',source_sha256:{'scripts-runtime-v026.js':hash(host),'tavern-runtime-v025.js':hash(old),'mvu-runtime-v026.js':hash(mvu),'plugins-v026.js':hash(pluginSource)},passed:results.filter(x=>x.passed).length,total:results.length,results};
 if(process.env.MIZUKI_HOST_HISTORY_REPORT)fs.writeFileSync(process.env.MIZUKI_HOST_HISTORY_REPORT,JSON.stringify(report,null,2)+'\n');
 console.log('\n'+report.passed+'/'+report.total+' host history groups passed');if(report.passed!==report.total)process.exitCode=1;
})();
