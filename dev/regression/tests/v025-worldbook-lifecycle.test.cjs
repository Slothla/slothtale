/* H7: exercise shipped message lifecycle functions with world-book snapshots.
 * Transport/DOM/IndexedDB use the existing deterministic app harness. This is
 * runtime integration evidence, not a Chromium or real-model claim. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const source=process.env.MIZUKI_HTML||path.resolve(__dirname,'../../../release/index.html');
process.env.MIZUKI_HTML=source;
const {createEnv,normalized}=require('./app-harness.cjs');
const html=fs.readFileSync(source,'utf8'),directory=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-world-lifecycle-v025-')),injected=path.join(directory,'index.html');
assert.match(html,/const TavernMacrosV025/);assert.equal(html.split('\nstart();').length,2);
fs.writeFileSync(injected,html.replace('\nstart();',`
globalThis.WorldLifecycleTest025={
 retryPreview:()=>{
  const copy=clone(currentChat),i=copy.messages.findLastIndex(m=>m.role==='user');
  copy.messages=copy.messages.slice(0,i+1);promptMessages(copy,{showLore:false,preview:true});
  return tavernAssemblyV025.get(copy).world;
 }
};
start();`));
let passed=0;
async function check(name,run){await run();passed++;console.log('PASS '+name);}
const row=(id,extensions={})=>({id,title:'Lina synthetic '+id,content:'Synthetic entry '+id,keys:['ignite'],enabled:true,constant:false,worldBook:true,extensions:{scan_depth:1,...extensions}});
const selected=e=>normalized(e.lastReply().tavernTriggered||[]).map(r=>r.id);
const snapshot=e=>normalized(e.lastReply().tavernWorldSnapshot);
async function turn(e,text){e.chatResponses.push({text:'Lina acknowledges the synthetic log.'});await e.send(text);assert.deepEqual(e.errors,[]);return e.lastReply();}

async function setup(entries){
 const e=await createEnv({htmlPath:injected,trackerEnabled:false}),c=normalized(e.api.character);
 delete c.od;c.builtIn=false;c.cardEdited=true;c.mode='rp';c.name=c.displayName='Lina';c.tavern={worldMode:'tavern'};
 c.referenceSettings={mode:'keyword',budget:4000};c.lore=entries;
 c.cardV2.data={...c.cardV2.data,name:'Lina',description:'Lina is a synthetic adult librarian, 28.',personality:'Quiet.',scenario:'A synthetic station.',mes_example:'',system_prompt:'Stay in character.',post_history_instructions:'',first_mes:'Lina opens the synthetic log.',alternate_greetings:[],extensions:{}};
 await e.api.seed(c,{userName:'Alex',userPersona:'A synthetic visitor.',autoMemoryInterval:'0'},e.store);
 e.calls.length=0;e.errors.length=0;return e;
}

(async()=>{
 await check('sticky/cooldown survive real sends, deletion, reroll and failed-reroll restoration',async()=>{
  const e=await setup([row('timed',{sticky:3,cooldown:2})]);
  await turn(e,'ignite');const first=snapshot(e);
  assert.deepEqual(selected(e),['timed']);assert.equal(first.messageCount,2);
  assert.equal(first.effects.timed.startedAt,2);assert.equal(first.effects.timed.stickyUntil,5);
  await turn(e,'quiet');const held=snapshot(e);
  assert.deepEqual(selected(e),['timed']);assert.equal(held.messageCount,4);assert.equal(held.effects.timed.stickyUntil,5);
  assert.ok(e.lastReply().tavernTriggered[0].reasons.some(r=>r.includes('持续')));
  await turn(e,'ignite');const cooling=snapshot(e),thirdReply=e.lastReply().id;
  assert.deepEqual(selected(e),[]);assert.equal(cooling.effects.timed.stickyUntil,0);assert.equal(cooling.effects.timed.cooldownUntil,8);
  await turn(e,'ignite');assert.deepEqual(selected(e),['timed']);
  const fourthUser=e.api.chat.messages.findLast(m=>m.role==='user');
  assert.equal(snapshot(e).effects.timed.startedAt,8);
  await e.api.deleteFromMessage(fourthUser.id);
  assert.equal(e.lastReply().id,thirdReply);assert.deepEqual(normalized(e.api.chat.tavernWorldState),cooling);
  await turn(e,'ignite');const beforeReroll=snapshot(e);
  e.chatResponses.push({text:'Lina gives the rewritten synthetic response.'});await e.api.reroll();
  assert.deepEqual(e.errors,[]);assert.deepEqual(selected(e),['timed']);
  const afterReroll=snapshot(e);
  assert.equal(afterReroll.rerollCount,beforeReroll.rerollCount+1);
  assert.equal(afterReroll.messageCount,8);assert.equal(afterReroll.effects.timed.startedAt,8);assert.equal(afterReroll.effects.timed.stickyUntil,11);
  const saved=normalized(e.api.chat),replyId=e.lastReply().id;
  e.chatResponses.push({throw:'synthetic world-book reroll transport failure'});await e.api.reroll();
  assert.equal(e.lastReply().id,replyId);assert.deepEqual(normalized(e.api.chat.messages),saved.messages);
  assert.deepEqual(normalized(e.api.chat.tavernWorldState),saved.tavernWorldState);
  assert.deepEqual(snapshot(e),afterReroll);
  await e.api.reloadChat();assert.deepEqual(normalized(e.api.chat.tavernWorldState),saved.tavernWorldState);
 });
 await check('delay follows actual message count and deleting earlier messages reinstates the threshold',async()=>{
  const e=await setup([row('delayed',{delay:6,sticky:2})]);
  await turn(e,'ignite');assert.deepEqual(selected(e),[]);
  await turn(e,'ignite');assert.deepEqual(selected(e),[]);const secondUser=e.api.chat.messages.findLast(m=>m.role==='user');
  await turn(e,'ignite');assert.deepEqual(selected(e),['delayed']);assert.equal(snapshot(e).messageCount,6);
  await e.api.deleteFromMessage(secondUser.id);assert.equal(e.api.chat.messages.length,3);
  assert.ok(!e.api.chat.tavernWorldState.effects.delayed);
  await turn(e,'ignite');assert.deepEqual(selected(e),[]);assert.equal(snapshot(e).messageCount,4);
 });
 await check('historical branch inherits the selected world snapshot without later cooldown state',async()=>{
  const e=await setup([row('timed',{sticky:3,cooldown:2})]);
  await turn(e,'ignite');const firstReply=e.lastReply().id,first=snapshot(e);
  await turn(e,'quiet');await turn(e,'ignite');const originalId=e.api.chat.id,originalState=normalized(e.api.chat.tavernWorldState);
  assert.deepEqual(selected(e),[]);
  await e.api.forkAt(firstReply,{silent:true});assert.notEqual(e.api.chat.id,originalId);
  assert.deepEqual(normalized(e.api.chat.tavernWorldState),first);
  await turn(e,'quiet');assert.deepEqual(selected(e),['timed']);assert.equal(snapshot(e).effects.timed.stickyUntil,5);
  assert.deepEqual((await e.api.store.getChat(originalId)).tavernWorldState,originalState);
 });
 await check('same user retry reproduces probability selection while real rerolls advance the stored salt',async()=>{
  const e=await setup(Array.from({length:6},(_,i)=>row('chance-'+i,{probability:50,useProbability:true})));
  await turn(e,'ignite');const original=selected(e),saved=snapshot(e);
  const retry=normalized(e.context.WorldLifecycleTest025.retryPreview());
  assert.deepEqual(retry.selected.map(r=>r.id),original);assert.equal(retry.state.rerollCount,saved.rerollCount);
  assert.deepEqual(normalized(e.api.chat.tavernWorldState),saved,'Preview must not overwrite committed chat state.');
  const outcomes=new Set([JSON.stringify(original)]);
  for(let i=1;i<=8;i++){
   e.chatResponses.push({text:'Lina synthetic reroll '+i});await e.api.reroll();assert.deepEqual(e.errors,[]);
   assert.equal(snapshot(e).rerollCount,i);assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').tavernReroll,i);
   outcomes.add(JSON.stringify(selected(e)));
  }
  assert.ok(outcomes.size>1,'Fresh reroll salts must be able to change percentage-rule selection.');
 });
 console.log(JSON.stringify({suite:'v025-worldbook-lifecycle',passed,failed:0,scope:'Actual shipped runtime; deterministic transport/DOM/IndexedDB harness, not Chromium evidence.'}));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(directory,{recursive:true,force:true}));
