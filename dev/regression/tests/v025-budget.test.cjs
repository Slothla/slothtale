/* D.1/B.2: measure the actual world-book text after macros and placement-5
 * regexes. Uses shipped send/assembly code with the existing transport harness;
 * this is integration evidence, not a real-browser claim. Synthetic Lina only. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const source=process.env.MIZUKI_HTML||path.resolve(__dirname,'../../../release/index.html');
process.env.MIZUKI_HTML=source;
const {createEnv,normalized}=require('./app-harness.cjs');
const html=fs.readFileSync(source,'utf8');
assert.match(html,/const TavernMacrosV025/);
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-world-budget-v025-')),injected=path.join(directory,'index.html');
assert.equal(html.split('\nstart();').length,2);
fs.writeFileSync(injected,html.replace('\nstart();','\nglobalThis.WorldBudgetTest025={assembly:chat=>tavernAssemblyV025.get(chat)};\nstart();'));
const BUDGET=500,oversized='LINA_OVERSIZED_RULE_CONTENT '.repeat(100),fitting='LINA_FIT_WORLD '+('星'.repeat(160));
let passed=0;
async function check(name,run){await run();passed++;console.log('PASS '+name);}

async function setup(constant,{mode='tavern',lore,description='BUDGET_SOURCE'}={}){
 const env=await createEnv({htmlPath:injected,trackerEnabled:false});
 const c=normalized(env.api.character);delete c.od;c.builtIn=false;c.cardEdited=true;c.mode='rp';c.name=c.displayName='Lina';
 c.tavern={worldMode:mode,worldBudgetChars:BUDGET};c.referenceSettings={mode:'keyword',budget:BUDGET}; // v0.26.3: pure tavern mode has its own budget (tavern.worldBudgetChars)
 c.lore=lore||[
  {id:'oversized',title:'Lina large rule',keys:['station'],content:'{{description}}',enabled:true,constant,priority:100,worldBook:true},
  {id:'fitting',title:'Lina fitting rule',keys:['station'],content:'FIT_SOURCE',enabled:true,constant,priority:50,worldBook:true},
 ];
 c.cardV2.data={...c.cardV2.data,name:'Lina',description,personality:'Synthetic adult librarian, 28.',scenario:'A synthetic station.',mes_example:'',system_prompt:'Stay in character.',post_history_instructions:'',first_mes:'Lina opens the station.',alternate_greetings:[],extensions:{regex_scripts:[
  {id:'large-world-regex',scriptName:'Expand after description macro',findRegex:'/BUDGET_SOURCE/g',replaceString:oversized,placement:[5],disabled:false,markdownOnly:false,promptOnly:true,trimStrings:[]},
  {id:'fit-world-regex',scriptName:'Fitting world replacement',findRegex:'/FIT_SOURCE/g',replaceString:fitting,placement:[5],disabled:false,markdownOnly:false,promptOnly:true,trimStrings:[]},
 ]}};
 await env.api.seed(c,{userName:'Alex',userPersona:'A synthetic visitor.',autoMemoryInterval:'0'},env.store);
 env.calls.length=0;env.errors.length=0;
 return env;
}

async function assertLibraryRegex(constant){
 const e=await setup(constant,{mode:'librarian',lore:[{id:'fitting',title:'Lina fitting rule',keys:['station'],content:'FIT_SOURCE',enabled:true,constant,priority:50,worldBook:true}]});
 e.chatResponses.push({text:'Lina confirms the test.'});await e.send('station visit');
 assert.deepEqual(e.errors,[]);
 const blocks=e.calls.filter(x=>x.kind==='chat').at(-1).payload.messages.filter(m=>String(m.content).includes('Lina fitting rule'));
 assert.equal(blocks.length,1);
 assert.ok(blocks[0].content.includes(fitting),'Librarian-mode world-book text must receive placement-5 regexes.');
 assert.ok(!blocks[0].content.includes('FIT_SOURCE'));
 if(constant)assert.ok(e.api.chat.worldBookSnapshot.length,'Exercise the actual permanent snapshot path.');
}

async function assertCombinedLibraryBudget(){
 const e=await setup(false,{mode:'both',description:'LINA_LONG_DESCRIPTION '.repeat(100),lore:[
  {id:'oversized',title:'Lina large macro',keys:['unmatched_key'],content:'{{description}}',enabled:true,constant:false,worldBook:true},
  {id:'fitting',title:'Lina fitting rule',keys:['unmatched_key'],content:'FIT_SOURCE',enabled:true,constant:false,worldBook:true},
 ]});
 // Supply only deterministic transport output. The real selection, packing,
 // macro expansion, regex processing and request serialization remain intact.
 const transport=e.context.fetch;
 e.context.fetch=async(url,opts)=>{
  const packet=JSON.parse(opts.body);
  if(packet.messages[0]?.content?.startsWith('MIZUKI-COMPANION-LIBRARIAN'))e.chatResponses.unshift({text:JSON.stringify({ids:['lore:oversized','lore:fitting']})});
  return transport(url,opts);
 };
 e.chatResponses.push({text:'Lina confirms the test.'});await e.send('station visit');
 assert.deepEqual(e.errors,[]);
 const call=e.calls.filter(x=>x.kind==='chat'&&!x.payload.messages[0]?.content?.startsWith('MIZUKI-COMPANION-LIBRARIAN')).at(-1);
 const prefix='[Reference library · selected memories]',block=call.payload.messages.find(m=>m.content.startsWith?.(prefix));
 assert.ok(block,'A fitting librarian candidate should still reach the actual request.');
 assert.ok(block.content.includes(fitting),'Librarian-selected world text must receive placement-5 processing.');
 assert.ok(!block.content.includes('LINA_LONG_DESCRIPTION'),'Macros must be expanded before the remaining budget is checked.');
 assert.ok(Array.from(block.content.slice(prefix.length+1)).length<=BUDGET);
 assert.deepEqual(normalized(e.lastReply().retrievedEntries).map(e=>e.id),['lore:fitting']);
}

async function assertBudget(constant){
 const e=await setup(constant),prefix=constant?'[常驻资料 · 世界书]':'[本轮世界书 · 背景资料]';
 for(let turn=1;turn<=2;turn++){
  e.chatResponses.push({text:'Lina responds '+turn});await e.send('station visit '+turn);
  assert.deepEqual(e.errors,[]);
  const call=e.calls.filter(x=>x.kind==='chat').at(-1);
  assert.ok(call,'Actual send should make a model request.');
  const blocks=call.payload.messages.filter(m=>typeof m.content==='string'&&m.content.startsWith(prefix));
  assert.equal(blocks.length,1);
  assert.ok(blocks[0].content.includes(fitting),'A fitting placement-5 replacement must appear in the request.');
  assert.ok(!blocks[0].content.includes('FIT_SOURCE'),'The raw world source must be replaced before injection.');
  assert.ok(!blocks[0].content.includes('LINA_OVERSIZED_RULE_CONTENT'),'An expanded entry must not bypass the character budget.');
  const assembly=e.context.WorldBudgetTest025.assembly(e.api.chat),world=assembly.world;
  assert.equal(world.selected.length,1);
  assert.equal(world.selected[0].id,'fitting');
  assert.ok(world.chars<=BUDGET);
  const actual=Array.from(blocks[0].content.slice(prefix.length+1)).length;
  assert.ok(actual<=BUDGET&&actual<=world.chars,'Budget accounting must cover the rendered entry text.');
  assert.ok(e.api.chat.tavernDiagnostics.some(d=>d.code==='budget'&&d.id==='oversized'));
 }
 if(constant){
  const calls=e.calls.filter(x=>x.kind==='chat');
  const first=calls[0].payload.messages.find(m=>m.content.startsWith?.(prefix));
  const second=calls[1].payload.messages.find(m=>m.content.startsWith?.(prefix));
  assert.deepEqual(second,first,'Freezing constant selection must retain the initially accepted rendered prefix.');
 }
}

(async()=>{
 await check('triggered world-book budget includes macro then placement-5 regex expansion',()=>assertBudget(false));
 await check('constant world-book budget includes regex expansion before freezing its accepted prefix',()=>assertBudget(true));
 await check('librarian keyword fallback applies world-book regex before injection',()=>assertLibraryRegex(false));
 await check('librarian permanent world-book snapshot receives world-book regex',()=>assertLibraryRegex(true));
 await check('combined mode budgets librarian macros and world regex before selecting fitting references',assertCombinedLibraryBudget);
 console.log(JSON.stringify({suite:'v025-budget',passed,failed:0,scope:'Actual shipped runtime; deterministic transport and DOM harness, not Chromium evidence.'}));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(directory,{recursive:true,force:true}));
