/* Boundary tests for identity and category changes; only synthetic Lina data. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const ctx=vm.createContext({console,structuredClone,clone:structuredClone,Date,Map,Set,WeakMap,Array,Object,
 safe:x=>typeof x==='string'?x:'',iso:()=> '2026-12-02T15:00:00Z',
 Content:{stripHidden:x=>String(x||'').replace(/<!--[\s\S]*?-->/g,'')},
 companionPreviewText:(s,n)=>Array.from(s||'').slice(0,n).join(''),
 characters:[],currentCharacter:null,currentChat:null,companionReferences:new WeakMap()});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../../companion-options-v021.js'),'utf8'),ctx);
const run=s=>vm.runInContext(s,ctx);let passed=0;
function test(name,fn){fn();passed++;console.log('PASS '+name);}
test('Whitespace and absent persona: <40 code points AND no relationship',()=>{
 assert.equal(run("companionPersonaEmpty({cardV2:{data:{description:' \\n '}}},{})"),true);
 assert.equal(run("companionPersonaEmpty({cardV2:{data:{description:'人'.repeat(39)}}},{})"),true);
 assert.equal(run("companionPersonaEmpty({cardV2:{data:{description:'人'.repeat(40)}}},{})"),false);
 assert.equal(run("companionPersonaEmpty({cardV2:{data:{description:''}}},{relationship:{text:'已有关系'}})"),false);
 assert.equal(run("companionPersonaEmpty({cardV2:{data:{}},od:{fields:{apd:'人'.repeat(40)}}},{})"),false);
 assert.equal(run("companionPersonaEmpty({cardV2:{data:{}},userPersona:'人'.repeat(100)},{})"),true);
});
test('Repeated copies of a short APD do not fake a complete identity',()=>{
 assert.equal(run("companionPersonaEmpty({cardV2:{data:{description:'人'.repeat(20)}},od:{fields:{apd:'人'.repeat(20)}}},{})"),true);
});
test('Unset own life is byte-empty; options have separate Chinese and English texts',()=>{
 run("globalThis.c={characterId:'lina',companion:{language:'zh'}};companionReferences.set(c,{})");
 assert.equal(run('companionOwnLifeInstruction(c)'),'');
 for(const key of ['none','small','free']){
  run(`companionReferences.set(c,{settings:{ownLife:'${key}'}})`);
  assert.match(run('companionOwnLifeInstruction(c)'),/^\n你/);
  run("c.companion.language='en'");assert.match(run('companionOwnLifeInstruction(c)'),/^\n(?:For|You)/);
  run("c.companion.language='zh'");
 }
});
test('Default category is companion, never inferred from subject matter',()=>{
 assert.equal(run("companionChatKind({title:'季度报表',companion:{}})"),'companion');
 assert.equal(run("companionChatKind({companion:true,companionKind:'work'})"),'work');
 assert.equal(run("companionChatKind({companion:{kind:'unknown'}})"),'companion');
});
test('Work summaries, quotations and source-derived persona data are excluded',()=>{
 run(`globalThis.a={days:{'2026-11-01':{date:'2026-11-01',summary:'Lina 工作记录',kind:'work'},'2026-11-02':{date:'2026-11-02',summary:'生活和工作',kind:'mixed',personaSummary:'Lina喜欢散步'}},months:{'2026-11':{summary:'含工作身份',sources:['2026-11-01']}},relationship:{text:'工作提炼身份',sources:['2026-11-01']},proposals:[{text:'工作',sources:['2026-11-01']}]}`);
 const result=JSON.parse(run('JSON.stringify(personaEligibleArchive(a))'));
 assert.equal(result.days['2026-11-01'],undefined);
 assert.equal(result.days['2026-11-02'].summary,'Lina喜欢散步');
 assert.deepEqual(result.months,{});assert.equal(result.relationship,null);assert.deepEqual(result.proposals,[]);
});
test('Explicit reclassification keeps prior evidence in history, removes work quotes',()=>{
 run(`globalThis.a={days:{'2026-11-01':{date:'2026-11-01',summary:'原始多句。第二句。',quotes:[{chatId:'w',text:'工作原话'}],refs:[{chatId:'w',id:'u'}],history:[],tags:['工作'],points:{工作:'原始'}}},topics:{'tag:工作':{points:[{date:'2026-11-01',text:'原始'}]}},open:[{source:'day:2026-11-01',kind:'life'}],months:{},relationship:null};reclassifyCompanionDays(a,[{id:'w',title:'合成报表',companion:{kind:'work'}}]);`);
 const result=JSON.parse(run('JSON.stringify(a)'));
 assert.equal(result.days['2026-11-01'].kind,'work');
 assert.equal(result.days['2026-11-01'].history[0].summary,'原始多句。第二句。');
 assert.deepEqual(result.days['2026-11-01'].quotes,[]);
 assert.equal(result.open[0].kind,'work');
 assert.deepEqual(result.topics,{});
});
test('A newly work source invalidates an already mixed day and preserves original evidence',()=>{
 run(`globalThis.sources=[
  {id:'new-work',title:'Lina 工作片段',companion:{kind:'work'},messages:[{id:'w1',role:'assistant',content:'NEW_WORK_ORIGINAL'}]},
  {id:'still-companion',title:'Lina 生活片段',companion:{kind:'companion'},messages:[{id:'c1',role:'assistant',content:'COMPANION_ORIGINAL'}]}
 ];globalThis.sourceBefore=JSON.stringify(sources);
 globalThis.mixedArchive={days:{'2026-11-02':{date:'2026-11-02',kind:'mixed',summary:'旧混合日的全部摘要',personaSummary:'SHOULD_REMOVE_WORK_IDENTITY',
  refs:[{chatId:'new-work',id:'w1'},{chatId:'still-companion',id:'c1'}],
  quotes:[{chatId:'new-work',text:'NEW_WORK_QUOTE'},{chatId:'still-companion',text:'COMPANION_QUOTE'}],
  agentLog:[{kind:'photo',text:'发了一张照片：Lina 在灯塔'}],history:[],tags:['灯塔'],points:{灯塔:'原始点'}}},topics:{},months:{},relationship:null,proposals:[],open:[]};
 globalThis.changed=reclassifyCompanionDays(mixedArchive,sources,new Set(['new-work']));`);
 const result=JSON.parse(run('JSON.stringify(mixedArchive)')),record=result.days['2026-11-02'];
 assert.equal(run('changed'),1);assert.equal(record.kind,'mixed');assert.equal(record.needsKindRefresh,true);
 assert.equal(record.personaSummary,'');assert.deepEqual(record.quotes,[{chatId:'still-companion',text:'COMPANION_QUOTE'}]);
 assert.equal(record.history[0].personaSummary,'SHOULD_REMOVE_WORK_IDENTITY');
 assert.equal(record.history[0].quotes[0].text,'NEW_WORK_QUOTE');
 assert.equal(record.agentLog[0].kind,'photo');assert.equal(record.refs.length,2);
 assert.equal(run('JSON.stringify(sources)===sourceBefore'),true,'reclassification must never edit source transcripts');
 assert.equal(run("personaEligibleArchive(mixedArchive).days['2026-11-02']"),undefined);
});
test('Unrelated source edits do not reprocess unchanged mixed days',()=>{
 run(`globalThis.unchanged=clone(mixedArchive);delete unchanged.days['2026-11-02'].needsKindRefresh;globalThis.unchangedBefore=JSON.stringify(unchanged);
 globalThis.unrelatedCount=reclassifyCompanionDays(unchanged,sources,new Set(['unrelated-chat']));`);
 assert.equal(run('unrelatedCount'),0);assert.equal(run('JSON.stringify(unchanged)===unchangedBefore'),true);
});
test('Stale relationships and proposals without source dates never feed persona drafts',()=>{
 run(`globalThis.staleArchive={days:{'2026-11-01':{date:'2026-11-01',kind:'work',summary:'工作概要'}},months:{},
  relationship:{text:'OLD_WORK_IDENTITY',stale:true,sources:[]},
  proposals:[{text:'STALE_WITHOUT_SOURCES',stale:true},{text:'STALE_WITH_EMPTY_SOURCES',stale:true,sources:[]}]};`);
 const result=JSON.parse(run('JSON.stringify(personaEligibleArchive(staleArchive))'));
 assert.equal(result.relationship,null);assert.deepEqual(result.proposals,[]);
 assert.equal(run("staleArchive.relationship.text"),'OLD_WORK_IDENTITY','filtering must preserve the stored original');
 assert.equal(run('staleArchive.proposals.length'),2);
});
test('Reclassifying back to companion retains raw sources, prior history and agent facts',()=>{
 run(`globalThis.backSources=[{id:'w',title:'Lina 重新归类',companion:{kind:'companion'},messages:[{id:'u',role:'user',content:'UNMODIFIED_USER_ORIGINAL'},{id:'r',role:'assistant',content:'UNMODIFIED_LINA_ORIGINAL'}]}];
 globalThis.backSourcesBefore=JSON.stringify(backSources);globalThis.backArchive=clone(a);
 backArchive.days['2026-11-01'].agentLog=[{at:'2026-11-01T12:00:00Z',kind:'web',text:'查了：灯塔时间'}];
 reclassifyCompanionDays(backArchive,backSources,new Set(['w']));`);
 const record=JSON.parse(run("JSON.stringify(backArchive.days['2026-11-01'])"));
 assert.equal(record.kind,'companion');assert.equal(record.needsKindRefresh,true);assert.equal(record.refs[0].id,'u');
 assert.equal(record.history.length,2);assert.equal(record.history[0].summary,'原始多句。第二句。');
 assert.equal(record.history[0].quotes[0].text,'工作原话');assert.equal(record.history[1].kind,'work');
 assert.equal(record.agentLog[0].text,'查了：灯塔时间');
 assert.equal(run('JSON.stringify(backSources)===backSourcesBefore'),true);
});
test('An explicit source edit invalidates legacy monthly material with unknown provenance',()=>{
 run(`globalThis.oldMonthArchive=clone(mixedArchive);oldMonthArchive.months={legacy:{summary:'UNPROVENANCED_WORK_IDENTITY'}};
 reclassifyCompanionDays(oldMonthArchive,sources,new Set(['new-work']));`);
 assert.equal(run('oldMonthArchive.months.legacy.stale'),true);
 assert.deepEqual(JSON.parse(run('JSON.stringify(personaEligibleArchive(oldMonthArchive).months)')),{});
 assert.equal(run('oldMonthArchive.months.legacy.summary'),'UNPROVENANCED_WORK_IDENTITY');
});
console.log(JSON.stringify({version:'v0.21.0',suite:'v021-options',passed,failed:0}));
