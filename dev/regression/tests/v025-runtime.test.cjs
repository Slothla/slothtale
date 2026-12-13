/* Real shipped send/generate/delete/fork/reroll functions, under the existing
 * transport/DOM harness. These are integration assertions, not browser evidence. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const source=process.env.MIZUKI_HTML||path.resolve(__dirname,'../../../release/index.html');
process.env.MIZUKI_HTML=source;
const {createEnv,normalized,Element}=require('./app-harness.cjs');
const html=fs.readFileSync(source,'utf8');
assert.match(html,/const TavernMacrosV025/,'v0.25 macro implementation must be present in delivered HTML');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-runtime-v025-')),injected=path.join(directory,'index.html');
const exports025=`
globalThis.TavernRuntimeTest025={
 archive:tavernArchiveMessageV025,rollback:tavernRollbackV025,active:tavernActiveV025,applyCard:tavernApplyCardV025,
 assembly:chat=>tavernAssemblyV025.get(chat),context:()=>tavernMacroContextV025(),
 async makeCompanion(){
  currentCharacter.mode='companion';currentCharacter.tracker.enabled=false;
  currentChat.messages=[];currentChat.companion={language:'zh',tail:[],relationship:'Synthetic relationship',recent:'',met:'',anniversaries:[]};
  currentChat.memory=freshMemory();delete currentChat.tavernUsed;delete currentChat.tavernVariables;delete currentChat.tavernVariableInitial;delete currentChat.macroSnapshot;
  const a=emptyCompanionArchive();a.relationship={text:'Synthetic relationship'};await db.setMeta('companion:'+currentCharacter.id,a);
  companionReferences.set(currentChat,await getCompanionArchive(currentCharacter.id));await db.putCharacter(currentCharacter);await persistChat();
 }
};
`;
assert.equal(html.split('\nstart();').length,2);
fs.writeFileSync(injected,html.replace('\nstart();',exports025+'\nstart();'));
let passed=0;
async function check(name,run){await run();passed++;console.log('PASS '+name);}
async function setup({greeting='{{setvar::hp::10}}Welcome, {{user}}.',system='Keep your voice. Time={{isotime}} HP={{getvar::hp}}',tavern={}}={}){
 const env=await createEnv({htmlPath:injected,trackerEnabled:false});
 const c=normalized(env.api.character);delete c.od;c.builtIn=false;c.cardEdited=true;c.mode='rp';c.tavern={...tavern};c.lore=[];
 c.cardV2.data={...c.cardV2.data,name:'Lina',description:'Lina, a synthetic adult librarian.',personality:'Concise.',scenario:'A quiet library.',mes_example:'',system_prompt:system,post_history_instructions:'',first_mes:greeting,alternate_greetings:[],extensions:{}};
 c.name='Lina';c.displayName='Lina';
 await env.api.seed(c,{userName:'Alex',userPersona:'An ordinary visitor.',autoMemoryInterval:'0'},env.store);
 env.calls.length=0;env.errors.length=0;
 return env;
}
function chatCalls(e){return e.calls.filter(c=>c.kind==='chat');}
async function editThroughShippedHandler(e,id,text){
 const row=new Element('article'),bubble=new Element('div'),body=new Element('div'),tools=new Element('div');
 bubble.className='bubble';body.className='content';tools.className='message-tools';bubble.append(body,tools);row.append(bubble);
 e.api.editMessage(id,row);const input=row.querySelector('textarea');assert.ok(input,'real edit handler should create its textarea');input.value=text;
 const button=row.querySelectorAll('button').find(b=>b.textContent===(e.api.chat.messages.find(m=>m.id===id).role==='user'?'只保存':'保存原文'));assert.ok(button);await button.onclick();
}
(async()=>{
 await check('greeting, user and assistant macros are archived once and sent as saved text',async()=>{
  const e=await setup();
  assert.equal(e.api.chat.messages[0].content,'Welcome, Alex.');assert.equal(e.api.chat.tavernVariables.hp,'10');
  e.chatResponses.push({text:'Reply HP={{getvar::hp}}; global={{incglobalvar::visits}}.'});
  await e.send('{{addvar::hp::-2}}{{setglobalvar::visits::1}}I roll {{roll:1d1}} with {{char}}; HP={{getvar::hp}}.');
  assert.deepEqual(e.errors,[]);
  const user=e.api.chat.messages.findLast(m=>m.role==='user'),reply=e.lastReply();
  assert.equal(user.content,'I roll 1 with Lina; HP=8.');assert.equal(reply.content,'Reply HP=8; global=2.');
  assert.equal(user.tavernVariableSnapshot.hp,8);assert.equal(reply.tavernVariableSnapshot.hp,8);assert.equal(e.api.settings.tavernGlobalVariables.visits,2);
  const saved=normalized(e.api.chat),first=chatCalls(e)[0].payload.messages;
  assert.ok(first.some(m=>m.role==='user'&&m.content===user.content));
  assert.ok(first[0].content.includes('〔变量 hp，见末尾“当前状态”〕'));
  assert.ok(first.some(m=>typeof m.content==='string'&&m.content.includes('[当前状态 · 宏]')&&m.content.includes('变量 hp：8')));
  await e.api.reloadChat();assert.equal(e.api.chat.messages.at(-1).content,reply.content);assert.deepEqual(normalized(e.api.chat.macroSnapshot),saved.macroSnapshot);
  e.api.promptMessages(e.api.chat);e.api.promptMessages(e.api.chat);assert.equal(e.api.settings.tavernGlobalVariables.visits,2);assert.equal(e.api.chat.tavernVariables.hp,8);
 });
 await check('three requests retain all preceding history and stable time/getvar prefix',async()=>{
  const e=await setup({greeting:'{{random::HELLO::WELCOME}} {{char}} greets {{user}}.'});
  const savedGreeting=e.api.chat.messages[0].content;
  for(let i=1;i<=3;i++){e.chatResponses.push({text:'Synthetic answer '+i});await e.send('{{setvar::hp::'+i+'}}Turn '+i);}
  assert.deepEqual(e.errors,[]);const calls=chatCalls(e);assert.equal(calls.length,3);
  const end=calls[0].payload.messages.findIndex(m=>m.role==='user'&&m.content==='Turn 1')+1;assert.ok(end>1);
  const prefix=JSON.stringify(calls[0].payload.messages.slice(0,end));
  assert.equal(JSON.stringify(calls[1].payload.messages.slice(0,end)),prefix);assert.equal(JSON.stringify(calls[2].payload.messages.slice(0,end)),prefix);
  assert.equal(e.api.chat.messages[0].content,savedGreeting);
  for(let i=0;i<3;i++){assert.ok(calls[i].payload.messages[0].content.includes('〔当前时间（24小时），见末尾“当前状态”〕'));assert.ok(calls[i].payload.messages.some(m=>typeof m.content==='string'&&m.content.includes('变量 hp：'+(i+1))));}
 });
 await check('delete and historical branch restore local snapshots while global variables remain',async()=>{
  const e=await setup();
  e.chatResponses.push({text:'Answer one'});await e.send('{{addvar::hp::-2}}{{setglobalvar::visits::4}}First');
  const firstUser=e.api.chat.messages.findLast(m=>m.role==='user'),firstReply=e.lastReply();
  e.chatResponses.push({text:'{{incvar::hp}} Answer two'});await e.send('{{incvar::hp}}{{incglobalvar::visits}} Second');
  const secondUser=e.api.chat.messages.findLast(m=>m.role==='user');assert.equal(e.api.chat.tavernVariables.hp,10);assert.equal(e.api.settings.tavernGlobalVariables.visits,5);
  await e.api.deleteFromMessage(secondUser.id);assert.equal(e.api.chat.messages.at(-1).id,firstReply.id);assert.equal(e.api.chat.tavernVariables.hp,8);assert.equal(e.api.settings.tavernGlobalVariables.visits,5);
  const originalId=e.api.chat.id;await e.api.forkAt(firstUser.id,{silent:true});assert.notEqual(e.api.chat.id,originalId);assert.equal(e.api.chat.messages.at(-1).id,firstUser.id);assert.equal(e.api.chat.tavernVariables.hp,8);
  e.chatResponses.push({text:'Branch result {{getvar::hp}}'});await e.send('{{addvar::hp::3}}Branch move');assert.equal(e.api.chat.tavernVariables.hp,11);
  const original=await e.api.store.getChat(originalId);assert.equal(original.tavernVariables.hp,8);assert.equal(e.api.settings.tavernGlobalVariables.visits,5);
 });
 await check('reroll rolls local variables back to user and failed reroll restores prior result',async()=>{
  const e=await setup();e.chatResponses.push({text:'First {{incvar::hp}}'});await e.send('{{addvar::hp::-1}}Spend one');
  assert.equal(e.api.chat.tavernVariables.hp,10);assert.equal(e.lastReply().content,'First 10');
  e.chatResponses.push({text:'Second {{addvar::hp::2}}{{getvar::hp}}'});await e.api.reroll();
  assert.equal(e.api.chat.tavernVariables.hp,11);assert.equal(e.lastReply().content,'Second 11');
  const replyId=e.lastReply().id;e.chatResponses.push({throw:'synthetic transient transport failure'});await e.api.reroll();
  assert.equal(e.lastReply().id,replyId);assert.equal(e.api.chat.tavernVariables.hp,11);
 });
 await check('continuation evaluates only the new suffix and saves the combined snapshot',async()=>{
  const e=await setup();e.chatResponses.push({text:'First {{incvar::hp}}'});await e.send('Start');
  const original=e.lastReply().content,id=e.lastReply().id;assert.equal(e.api.chat.tavernVariables.hp,11);
  e.chatResponses.push({text:' Tail {{incvar::hp}}'});await e.api.generate('continue');
  assert.deepEqual(e.errors,[]);assert.equal(e.lastReply().id,id);assert.ok(e.lastReply().content.startsWith(original));assert.ok(e.lastReply().content.endsWith('Tail 12'));assert.equal(e.api.chat.tavernVariables.hp,12);assert.equal(e.lastReply().tavernVariableSnapshot.hp,12);
  await e.api.reloadChat();assert.equal(e.api.chat.tavernVariables.hp,12);
 });
 await check('actual edit handler re-evaluates current and historical message after rollback',async()=>{
  const e=await setup();e.chatResponses.push({text:'First {{incvar::hp}}'});await e.send('{{addvar::hp::-2}}Spend two');
  const firstUser=e.api.chat.messages.findLast(m=>m.role==='user'),firstReply=e.lastReply();assert.equal(e.api.chat.tavernVariables.hp,9);
  await editThroughShippedHandler(e,firstReply.id,'{{addvar::hp::4}}Edited {{getvar::hp}}');
  assert.deepEqual(e.errors,[]);assert.equal(e.api.chat.tavernVariables.hp,12);assert.equal(e.lastReply().content,'Edited 12');
  const originalId=e.api.chat.id;
  await editThroughShippedHandler(e,firstUser.id,'{{addvar::hp::-5}}Spend five');
  assert.deepEqual(e.errors,[]);assert.notEqual(e.api.chat.id,originalId);assert.equal(e.api.chat.messages.at(-1).role,'user');assert.equal(e.api.chat.tavernVariables.hp,5);assert.equal(e.api.chat.messages.at(-1).content,'Spend five');
  assert.equal((await e.api.store.getChat(originalId)).tavernVariables.hp,12);
 });
 await check('unknown nested macro remains exact in archive and every later request',async()=>{
  const e=await setup();const unknown='{{future::{{char}}}}';e.chatResponses.push({text:'Ack '+unknown});await e.send('Unrecognized '+unknown);
  assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'Unrecognized '+unknown);assert.equal(e.lastReply().content,'Ack '+unknown);
  e.chatResponses.push({text:'Next'});await e.send('Later');
  assert.ok(chatCalls(e).at(-1).payload.messages.some(m=>m.content==='Unrecognized '+unknown));assert.ok(chatCalls(e).at(-1).payload.messages.some(m=>m.content==='Ack '+unknown));
  assert.ok(e.api.chat.tavernDiagnostics.some(d=>d.code==='unknown_macro'));
 });
 await check('new optional fields survive full backup while companion macros default off',async()=>{
  const e=await setup();e.chatResponses.push({text:'Saved {{incvar::hp}}'});await e.send('{{setglobalvar::counter::7}}Remember');
  const backup=await e.api.fullBackup();
  assert.ok(JSON.stringify(backup).includes('tavernVariableSnapshot'));assert.ok(JSON.stringify(backup).includes('macroSnapshot'));assert.ok(JSON.stringify(backup).includes('tavernGlobalVariables'));
  await e.context.TavernRuntimeTest025.makeCompanion();
  const raw='{{setvar::hp::99}} {{isotime}} {{random::A::B}}',m={id:'companion-message',role:'user',content:raw,createdAt:new Date().toISOString()};
  await e.context.TavernRuntimeTest025.archive(e.api.chat,m);assert.equal(m.content,raw);assert.equal(e.api.chat.tavernVariables,undefined);assert.equal(e.context.TavernRuntimeTest025.active(e.api.chat),false);
 });
 await check('model macro follows the actual one-shot reroll model and returns to the main profile',async()=>{
  const e=await setup({system:'Lina speaks. Current model={{model}}'}),main=e.context.TavernRuntimeTest025.context().model;
  e.chatResponses.push({text:'Normal answer'});await e.send('First');
  e.chatResponses.push({text:'Generated by {{model}}'});await e.api.reroll('',false,undefined,'synthetic/one-shot');
  assert.deepEqual(e.errors,[]);const request=chatCalls(e).at(-1);
  assert.equal(request.payload.model,'synthetic/one-shot');assert.ok(request.payload.messages.some(m=>m.content.includes('synthetic/one-shot')));
  assert.equal(e.lastReply().content,'Generated by synthetic/one-shot');assert.equal(e.context.TavernRuntimeTest025.context().model,main);
 });
 await check('nested import reports give field locations and reserved permission data round-trips without executing',async()=>{
  const e=await setup(),card=normalized(e.api.character.cardV2),report={mapped:[],unsupported:[],unimported:[]};
  card.data.first_mes='{{setvar::hp::10}}Welcome.';
  card.data.extensions.depth_prompt={prompt:'{{setvar::hp::0}}<% future() %>',depth:2};
  card.data.character_book={entries:[{content:'<UpdateVariable>hp=9</UpdateVariable>{{setglobalvar::q::bad}}'}]};
  e.context.MizukiTavernImportV025.updateReport(card,report);
  assert.ok(report.unsupported.some(x=>x.startsWith('extensions.depth_prompt.prompt：')&&x.includes('写变量宏')));
  assert.ok(report.unsupported.some(x=>x.startsWith('extensions.depth_prompt.prompt：')&&x.includes('EJS')));
  if(html.includes('const FEATURES_V026='))assert.ok(report.mapped.some(x=>x.includes('MVU')));
  else assert.ok(report.unsupported.some(x=>x.startsWith('character_book.entries[0].content：')&&x.includes('MVU')));
  assert.ok(report.unsupported.some(x=>x.startsWith('character_book.entries[0].content：')&&x.includes('写变量宏')));
  assert.ok(!report.unsupported.some(x=>x.startsWith('first_mes：')&&x.includes('写变量宏')));
  const role=normalized(e.api.character);role.cardV2.data.extensions.mizuki_smallpack_v06={scriptPermission:'deny'};
  e.context.TavernRuntimeTest025.applyCard(role);assert.equal(role.scriptPermission,'deny');
  role.cardV2.data.extensions.mizuki_smallpack_v06.scriptPermission='execute';delete role.scriptPermission;
  e.context.TavernRuntimeTest025.applyCard(role);assert.equal(role.scriptPermission,'ask');
 });
 console.log(JSON.stringify({suite:'v025-runtime',passed,failed:0,scope:'Actual shipped runtime; deterministic transport and DOM test harness, not Chromium evidence.'}));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(directory,{recursive:true,force:true}));
