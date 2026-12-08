'use strict';
// Synthetic Lina only. Exercise the shipped base interpreter + new pure layer.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(process.env.MIZUKI_HTML||path.join(__dirname,'../../../release/index.html'),'utf8');
const script=html.match(/const MvuV026 = \(\(\) => \{[\s\S]+?globalThis\.MvuV026 = MvuV026;/)?.[0];assert.ok(script);
const baseRealm={};vm.runInNewContext(script,baseRealm);const M=baseRealm.MvuV026;global.MvuV026=M;
const V=require('../../mvu-v028.js');
const normal=v=>JSON.parse(JSON.stringify(v));
const init=data=>{const r=M.init([{name:'[InitVar] synthetic Lina',content:JSON.stringify(data)}]);return {stat_data:r.stat_data,schema:r.schema};};
const block=text=>'<UpdateVariable>\n'+text+'\n</UpdateVariable>';
const tests=[];function test(name,fn){tests.push({name,fn});}
test('set display matches pinned tuple format and mandatory trailing space',()=>{
 const state=init({hp:[100,'体力'],day:1});const r=V.apply(state,block("_.set('hp',80); // 受到伤害\n_.set('day',2);"));
 assert.equal(r.report.success,2);assert.deepEqual(normal(r.variables.stat_data.hp),[80,'体力']);assert.equal(r.variables.display_data.hp,'100->80 (受到伤害)');assert.equal(r.variables.delta_data.hp,'100->80 (受到伤害)');assert.equal(r.variables.delta_data.day,'1->2 ');assert.equal(state.stat_data.hp[0],100);
});
test('display is full, delta resets each round, last write wins',()=>{
 const a=V.apply(init({hp:100,day:1,unchanged:'Lina'}),block("_.set('hp',90);\n_.set('hp',80); // last"));assert.equal(a.variables.delta_data.hp,'90->80 (last)');assert.equal(a.variables.display_data.unchanged,'Lina');
 const b=V.apply(a.variables,block("_.set('day',2);"));assert.equal(b.variables.display_data.hp,80);assert.deepEqual(normal(b.variables.delta_data),{day:'1->2 '});
});
test('boundary trim preserves interior escapes, quotes and whitespace',()=>{
 assert.equal(V.trimBoundary('  "Lina\\n船"  '),'Lina\\n船');assert.equal(V.trimBoundary('"a\\"b"'),'a\\"b');assert.equal(V.trimBoundary('\t"name"\t'),'\t"name"\t');
});
test('official command adapters allow rewrite/add/remove with literals only',()=>{
 const parsed=M.parseUpdates(block("_.set('hp',80);")),commands=V.toOfficial(parsed);assert.equal(typeof commands[0].args[1],'string');commands[0].args[0]='"day"';commands[0].args[1]='2';commands.push({type:'add',full_match:'synthetic',args:['"hp"','-10'],reason:'Lina action'});
 const normalized=V.fromOfficial(commands),r=V.apply(init({hp:100,day:1}),{commands:normalized});assert.equal(r.variables.stat_data.hp,90);assert.equal(r.variables.stat_data.day,2);
 for(const args of [['"hp"','alert(1)'],['"__proto__.x"','1'],['"hp"','(()=>7)()']])assert.throws(()=>V.fromOfficial([{type:'set',args,reason:''}]));
 assert.throws(()=>V.fromOfficial([{type:'set',args:['hp',80]}]));
});
test('insert delete add display annotations match read fixed source branches',()=>{
 const state=init({$meta:{extensible:true},hp:[100,'体力'],bag:['$__META_EXTENSIBLE__$','key'],obj:{$meta:{extensible:true},a:1,b:2},time:'2026-01-01T00:00:00Z'});
 let r=V.apply(state,block("_.insert('bag','map');\n_.insert('obj','c',3);\n_.add('hp',-10);\n_.add('time',60000);"));
 assert.equal(r.variables.delta_data.bag,"ASSIGNED \"map\" into array 'bag' ");assert.equal(r.variables.delta_data.obj,"ASSIGNED key 'c' with value 3 into object 'obj' ");assert.equal(r.variables.delta_data.hp,'100->90 ');assert.equal(r.variables.delta_data.time,'"2026-01-01T00:00:00Z"->"2026-01-01T00:01:00.000Z" ');
 r=V.apply(r.variables,block("_.remove('obj','b');\n_.remove('bag',0);"));assert.equal(r.variables.delta_data.obj,"REMOVED key 'b' from object 'obj' ");assert.equal(r.variables.delta_data.bag,"REMOVED item from 'bag' ");
});
test('one-argument array deletion follows upstream no-display early continuation',()=>{
 const r=V.apply(init({bag:['$__META_EXTENSIBLE__$','key','map']}),block("_.remove('bag[0]');"));assert.deepEqual(normal(r.variables.stat_data.bag),['map']);assert.deepEqual(normal(r.variables.delta_data),{});assert.deepEqual(normal(r.variables.display_data.bag),['key','map']);
});
test('settlement handles tuple data and persistent replay patches without callbacks',()=>{
 const before=init({hp:[100,'体力'],day:1}),pure=V.apply(before,block("_.set('hp',80);"));const changed=normal(pure.variables);changed.stat_data.hp[0]=75;
 const settled=V.settle(pure.variables,changed);assert.equal(settled.delta_data.hp,'80->75 (脚本结算)');const patches=V.diff(pure.variables,settled),replayed=V.applyPatches(pure.variables,patches);assert.equal(replayed.stat_data.hp[0],75);
 const conflict=normal(pure.variables);conflict.stat_data.hp[0]=90;assert.throws(()=>V.applyPatches(conflict,patches),/历史变量/);assert.equal(conflict.stat_data.hp[0],90);
});
test('mutable callback transaction commits commands, scalar event args and authorized body together',async()=>{
 const c=await runtime();const before=c.chat.tavernVariables;
 c.hooks.push((name,args)=>{if(name===V.events.VARIABLE_UPDATE_STARTED){assert.equal(args.length,1);args[0].stat_data.day=2;}if(name===V.events.COMMAND_PARSED)args[1][0].args[1]='80';if(name===V.events.SINGLE_VARIABLE_UPDATED){assert.equal(args[2],100);assert.equal(args[3],80);}if(name===V.events.VARIABLE_UPDATE_ENDED)args[0].stat_data.hp[0]=75;if(name===V.events.BEFORE_MESSAGE_UPDATE)args[0].message_content+='\nLina battle settled';return {args,editHistory:true};});
 const message={id:'a',role:'assistant',content:block("_.set('hp',90);")};const result=await c.context.mvuTransactionV028(c.chat,message,message.content,before);
 assert.equal(result.variables.stat_data.hp[0],75);assert.equal(result.variables.stat_data.day,2);assert.match(result.content,/Lina battle settled/);assert.equal(before.stat_data.hp[0],100);assert.ok(result.ledger);const replay=normal(before);c.context.mvuReplayMessageV028(replay,{...message,mvuSourceV026:message.content,mvuHookLedgerV028:result.ledger});assert.equal(replay.stat_data.hp[0],75);assert.equal(replay.stat_data.day,2);
});
test('denied text mutation retains original body while settling variables',async()=>{
 const c=await runtime();c.hooks.push((name,args)=>{if(name===V.events.BEFORE_MESSAGE_UPDATE){args[0].message_content='unauthorized';args[0].variables.stat_data.hp[0]=70;}return {args,editHistory:false};});
 const message={id:'a',role:'assistant',content:block("_.set('hp',80);")},result=await c.context.mvuTransactionV028(c.chat,message,message.content,c.chat.tavernVariables);assert.equal(result.content,message.content);assert.equal(result.variables.stat_data.hp[0],70);assert.ok(result.report.diagnostics.some(x=>x.code==='hook_text_denied'));
});
test('invalid/timeout hook discards partial mutations and applies original commands once',async()=>{
 for(const type of ['invalid','timeout']){
  const c=await runtime();c.hooks.push((name,args)=>{if(name===V.events.VARIABLE_UPDATE_STARTED)args[0].stat_data.day=8;if(name===V.events.VARIABLE_UPDATE_ENDED){if(type==='timeout')throw Object.assign(Error('synthetic timeout'),{code:'hook_timeout'});args[0].stat_data.hp=()=>1;}return {args,editHistory:true};});
  const message={id:'a',role:'assistant',content:block("_.add('hp',-20);")};await c.context.mvuArchiveV028(c.chat,message);assert.equal(c.chat.tavernVariables.stat_data.hp[0],80);assert.equal(c.chat.tavernVariables.stat_data.day,1);assert.equal(message.mvuHookLedgerV028,undefined);assert.ok(message.mvuReportV026.skipped>0);
 }
});
test('failed persistence rolls back the complete pre-transaction chat',async()=>{
 const c=await runtime({failSave:true}),initial=normal(c.chat);const message={id:'a',role:'assistant',content:block("_.add('hp',-20);")};await c.context.mvuArchiveV028(c.chat,message);c.chat.messages.push(message);await assert.rejects(()=>c.context.persistChat(c.chat),/synthetic disk/);assert.deepEqual(normal(c.chat),initial);
});
async function runtime({failSave=false}={}){
 const source=fs.readFileSync(path.join(__dirname,'../../mvu-runtime-v028.js'),'utf8'),hooks=[],chat={id:'lina-h028',messages:[],tavernVariables:init({hp:[100,'体力'],day:1}),mvuInitializedEventV028:true};
 const realm={MvuV026:M,MvuV028:V,currentChat:chat,currentCharacter:{id:'lina',mode:'rp'},clone:structuredClone,Date,JSON,WeakMap,API:{redact:s=>s},keyFor:()=>'',uid:()=>String(Math.random()),mvuEnabledV026:()=>true,mvuAuxEnabledV028:()=>false,mvuApplyStateUpdatesV026:()=>({success:0,skipped:0,diagnostics:[]}),mvuContinueV026:()=>{},mvuApplyManualV026:()=>{},mvuReplayAfterHistoryV026:()=>{},mvuStateFieldsV026:()=>{},mvuReplaceStateFieldsV026:()=>{},persistChat:async()=>{if(failSave)throw Error('synthetic disk');},tavernWorldTurnsV025:new WeakMap(),tavernAssemblyV025:new WeakMap(),addUsageRecords:()=>{},scriptsMvuHookV028:async(_chat,name,args)=>{let response=null;for(const hook of hooks)response=await hook(name,args);return response;}};
 const context=vm.createContext(realm);vm.runInContext(source,context);return {context,chat,hooks};
}
(async()=>{for(const t of tests){await t.fn();console.log('PASS',t.name);}console.log('PASS',tests.length,'H2 MVU transaction tests');})().catch(error=>{console.error(error);process.exitCode=1;});
