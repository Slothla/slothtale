/* Synthetic Lina-only rule acceptance; no model/network is involved. */
const assert=require('node:assert/strict');
require('../../tavern-regex-v025.js');
const fs=require('node:fs');
const {CURRENT_VERSION,versionOf}=require('../../test-version.cjs');
const latest=!process.env.MIZUKI_HTML||versionOf(fs.readFileSync(process.env.MIZUKI_HTML,'utf8'))===CURRENT_VERSION;
const WI=require(latest?'../../tavern-worldbook-v027.js':'../../tavern-worldbook-v025.js');
let passed=0;
function test(name,fn){fn();passed++;console.log('PASS '+name);}
const entry=(id,extra={})=>({id,keys:['Lina'],content:'Content '+id,enabled:true,...extra});
const messages=(text='Lina',count=1)=>Array.from({length:count},(_,i)=>({id:'m'+i,role:i%2?'assistant':'user',content:i===count-1?text:'quiet'}));
const run=(entries,extra={})=>WI.evaluate({entries,messages:messages(),turnId:'user-turn',...extra});
const ids=r=>r.selected.map(e=>e.id);

test('CCv2 extension and native WI fields normalize without losing plugin data',()=>{
 const raw=entry(7,{secondary_keys:['night'],selective:true,insertion_order:25,position:'before_char',case_sensitive:true,extensions:{position:4,depth:8,role:2,selectiveLogic:3,probability:70,useProbability:true,exclude_recursion:true,prevent_recursion:true,delay_until_recursion:2,scan_depth:3,match_whole_words:false,group:'a,b',group_weight:55,group_override:true,sticky:3,cooldown:2,delay:1,plugin_unknown:{keep:'exact'}}});
 const original=JSON.stringify(raw),n=WI.normalizeEntries({entries:[raw]})[0];
 assert.equal(n.id,'7');assert.equal(n.position,4);assert.equal(n.role,'assistant');assert.equal(n.depth,8);assert.equal(n.selectiveLogic,3);assert.equal(n.scanDepth,3);assert.equal(n.excludeRecursion,true);assert.equal(n.preventRecursion,true);assert.equal(n.delayUntilRecursion,2);assert.equal(n.caseSensitive,true);assert.equal(n.matchWholeWords,false);assert.equal(n.groupWeight,55);assert.deepEqual(n.group,['a','b']);assert.equal(n.groupOverride,true);assert.deepEqual(n.raw,raw);assert.equal(JSON.stringify(raw),original);
 const native=WI.normalizeEntries({entries:{x:{uid:31,key:['Lina'],keysecondary:['night'],content:'Native',disable:false,order:70,position:5,role:1}}})[0];
 assert.equal(native.selective,true);assert.equal(native.insertionOrder,70);assert.equal(native.position,5);assert.equal(native.role,'user');assert.equal(native.id,'31');
});
test('V3 regex preserves constant and selective; source remains intact',()=>{
 const raw=entry('v3',{constant:true,selective:true,secondary_keys:['absent'],use_regex:true,keys:[]});
 const n=WI.normalizeEntries([raw])[0];assert.equal(n.constant,latest);assert.equal(n.selective,latest);assert.equal(n.raw.constant,true);
 assert.deepEqual(run([raw]).constants.map(row=>row.id),latest?['v3']:[]);
 const conditional=entry('conditional',{use_regex:true,selective:true,keys:['/Lina/'],secondary_keys:['/sun/']});
 if(latest){
  assert.deepEqual(ids(run([conditional],{includeNames:false,messages:messages('Lina rain')})),[]);
  assert.deepEqual(ids(run([conditional],{includeNames:false,messages:messages('Lina sun')})),['conditional']);
 }
});
test('enabled false, native disable and disabled, empty content never inject',()=>{
 assert.deepEqual(ids(run([entry('ok'),entry('off',{enabled:false}),entry('native',{disable:true}),entry('alias',{disabled:true}),entry('empty',{content:' '})])),['ok']);
});
test('all four official secondary logic enums',()=>{
 const check=(logic,text,expected)=>assert.equal(run([entry('x',{selective:true,secondary_keys:['night','rain'],extensions:{selectiveLogic:logic}})],{messages:messages(text)}).selected.length,expected?1:0);
 check(WI.LOGIC.AND_ANY,'Lina night',true);check(WI.LOGIC.AND_ANY,'Lina noon',false);
 check(WI.LOGIC.AND_ALL,'Lina night',false);check(WI.LOGIC.AND_ALL,'Lina night rain',true);
 check(WI.LOGIC.NOT_ANY,'Lina noon',true);check(WI.LOGIC.NOT_ANY,'Lina night',false);
 check(WI.LOGIC.NOT_ALL,'Lina night',true);check(WI.LOGIC.NOT_ALL,'Lina night rain',false);
 assert.equal(run([entry('x',{selective:false,secondary_keys:['absent']})]).selected.length,1);
 assert.equal(run([entry('x',{selective:true,secondary_keys:[]})]).selected.length,1);
});
test('case-sensitive, whole-word, multiword and punctuation keys',()=>{
 assert.equal(run([entry('x',{keys:['lina'],case_sensitive:true})]).selected.length,0);
 assert.equal(run([entry('x',{keys:['lina'],case_sensitive:false})]).selected.length,1);
 assert.equal(run([entry('x',{keys:['cat']})],{messages:messages('catalog')}).selected.length,0);
 assert.equal(run([entry('x',{keys:['cat'],extensions:{match_whole_words:false}})],{messages:messages('catalog')}).selected.length,1);
 assert.equal(run([entry('x',{keys:['night rain']})],{messages:messages('midnight rainstorm')}).selected.length,1);
 assert.equal(run([entry('x',{keys:['!']})],{messages:messages(' ! ')}).selected.length,1);
});
test('official default scan depth 2, per-entry overrides and zero-depth scan',()=>{
 const ms=[{role:'user',content:'Lina'},{role:'assistant',content:'quiet'},{role:'user',content:'quiet'}];
 assert.equal(run([entry('a')],{messages:ms}).selected.length,0);
 assert.deepEqual(ids(run([entry('a',{extensions:{scan_depth:3}})],{messages:ms})),['a']);
 assert.equal(run([entry('a',{extensions:{scan_depth:0}})]).selected.length,0);
 assert.deepEqual(ids(WI.evaluate({book:{scan_depth:3,entries:[entry('a')]},messages:ms})),['a']);
});
test('message scan names and macro keywords are deterministic',()=>{
 assert.equal(run([entry('a')],{messages:messages('quiet'),charName:'Lina',includeNames:true}).selected.length,0);
 assert.equal(run([entry('a')],{messages:[{role:'assistant',content:'quiet'}],charName:'Lina',includeNames:true}).selected.length,1);
 assert.equal(run([entry('a')],{messages:[{role:'assistant',content:'quiet'}],charName:'Lina',includeNames:false}).selected.length,0);
 assert.equal(run([entry('a',{keys:['{{char}}']})],{expandKey:t=>t.replace('{{char}}','Lina')}).selected.length,1);
});
test('regex keys support flags and reject invalid/catastrophic patterns before execution',()=>{
 assert.equal(run([entry('a',{keys:['/lina/i']})]).selected.length,1);
 const invalid=run([entry('a',{keys:['/[/']})]);assert.equal(invalid.selected.length,0);assert(invalid.warnings.some(w=>w.code==='invalid_regex'));
 const start=Date.now(),bad=run([entry('bad',{keys:['/(a+)+$/']})],{messages:messages('a'.repeat(10000)+'!')});
 assert(Date.now()-start<500);assert.equal(bad.selected.length,0);assert(bad.warnings.some(w=>w.code==='unsafe_pattern'));
});
test('probability retries are stable and rerolls get fresh deterministic seed',()=>{
 const rows=Array.from({length:6},(_,i)=>entry('p'+i,{extensions:{probability:50}}));
 const a=run(rows),retry=run(rows,{previousState:a.state});assert.deepEqual(ids(a),ids(retry));
 assert.deepEqual(a.state,retry.state);
 const outcomes=new Set(Array.from({length:12},(_,i)=>JSON.stringify(ids(run(rows,{rerollCount:i})))));assert(outcomes.size>1);
 assert.equal(run([entry('never',{extensions:{probability:0}})]).selected.length,0);
 assert.equal(run([entry('forced',{extensions:{probability:0,useProbability:false}})]).selected.length,1);
 assert.equal(run([entry('always',{extensions:{probability:100}})]).selected.length,1);
});
test('constants freeze data and probability across turns/reload; new chat recalculates',()=>{
 const rows=[entry('stable',{constant:true,content:'start {{time}}',extensions:{probability:100}})];
 const first=run(rows,{chatId:'chat-a',scanContent:t=>t.replace('{{time}}','09:00')});
 const state=JSON.parse(JSON.stringify(first.state));
 const next=run([entry('stable',{constant:true,content:'changed'})],{previousState:state,turnId:'later',messages:messages('quiet',3),scanContent:t=>t.replace('{{time}}','10:00')});
 assert.equal(next.constants[0].content,'start {{time}}');assert.equal(next.triggered.length,0);
 assert.equal(run([entry('stable',{constant:true,content:'changed'})],{chatId:'new'}).constants[0].content,'changed');
 const tiny=run(rows,{previousState:state,maxChars:1});assert.equal(tiny.constants.length,1);assert(tiny.warnings.some(w=>w.code==='frozen_budget'));
});
test('recursive macro expansion never replaces raw constant, D or depth contents',()=>{
 const rows=[entry('const',{constant:true,content:'{{clock}}'}),entry('trigger',{keys:['09:00'],content:'Triggered {{time}}'}),entry('depth',{keys:['Lina'],content:'Depth {{time}}',extensions:{position:4,depth:2}})];
 const r=run(rows,{scanContent:t=>t.replace('{{clock}}','09:00').replace('{{time}}','11:30')});
 assert.equal(r.constants[0].content,'{{clock}}');assert.equal(r.triggered[0].content,'Triggered {{time}}');assert.equal(r.depthEntries[0].content,'Depth {{time}}');
 assert.equal(r.state.constantRows[0].content,'{{clock}}');
});
test('recursion is bounded to three levels and records trigger reason',()=>{
 const rows=['A','B','C','D','E'].map((name,i)=>entry(name,{keys:[i?'key'+i:'Lina'],content:'key'+(i+1)}));
 const result=run(rows);assert.deepEqual(ids(result),['A','B','C','D']);assert.equal(result.recursionDepth,3);assert(result.selected.find(e=>e.id==='B').reasons[0].includes('递归 1'));
 assert.deepEqual(ids(run(rows,{recursive:false})),['A']);
});
test('exclude recursion, prevent recursion and delay until recursion work independently',()=>{
 const a=entry('a',{content:'target'}),b=entry('b',{keys:['target'],extensions:{exclude_recursion:true}});
 assert.deepEqual(ids(run([a,b])),['a']);assert.deepEqual(ids(run([a,b],{messages:messages('Lina target')})),['a','b']);
 assert.deepEqual(ids(run([{...a,extensions:{prevent_recursion:true}},entry('c',{keys:['target']})])),['a']);
 const delayed=entry('d',{keys:['Lina'],extensions:{delay_until_recursion:true}});
 assert.deepEqual(ids(run([delayed])),[]);assert.deepEqual(ids(run([a,delayed])),['a','d']);
 const levelTwo=entry('tier',{keys:['target'],extensions:{delay_until_recursion:2}});assert.equal(run([a,levelTwo]).selected.find(e=>e.id==='tier').recursionDepth,2);
});
test('delay is absolute message count, not consecutive keyword hits',()=>{
 const rows=[entry('d',{extensions:{delay:3}})];
 assert.equal(run(rows,{messages:messages('Lina',2)}).selected.length,0);
 assert.equal(run(rows,{messages:messages('Lina',3)}).selected.length,1);
});
test('sticky and cooldown count individual messages, do not refresh, and rollback',()=>{
 const rows=[entry('s',{extensions:{sticky:4,cooldown:2}})];
 const a=run(rows,{messages:messages('Lina',1)});assert.equal(a.state.effects.s.stickyUntil,5);
 const b=run(rows,{messages:messages('quiet',3),turnId:'t2',previousState:a.state});assert.equal(b.selected.length,1);assert.equal(b.state.effects.s.stickyUntil,5);assert(b.selected[0].reasons[0].includes('持续'));
 const c=run(rows,{messages:messages('Lina',5),turnId:'t3',previousState:b.state});assert.equal(c.selected.length,0);assert.equal(c.state.effects.s.cooldownUntil,7);
 const d=run(rows,{messages:messages('Lina',6),turnId:'t4',previousState:c.state});assert.equal(d.selected.length,0);
 const e=run(rows,{messages:messages('Lina',7),turnId:'t5',previousState:d.state});assert.equal(e.selected.length,1);
 const branch=run(rows,{messages:messages('quiet',3),turnId:'branch',previousState:JSON.parse(JSON.stringify(a.state))});assert.equal(branch.selected.length,1);assert.equal(branch.state.effects.s.stickyUntil,5);
 const rolledBack=run(rows,{messages:messages('quiet',1),previousState:a.state,rerollCount:1});assert.equal(rolledBack.selected.length,0);assert.equal(Object.keys(rolledBack.state.effects).length,0);
 const changed=run([entry('s',{content:'edited',extensions:{sticky:4,cooldown:2}})],{messages:messages('quiet',3),previousState:a.state});assert.equal(changed.selected.length,0);
});
test('sticky entry bypasses probability and retains its inclusion group',()=>{
 let initial;
 const rows=[entry('a',{extensions:{probability:50,sticky:5,group:'g'}}),entry('b',{extensions:{group:'g'}})];
 for(let i=0;i<50;i++){const r=run(rows,{turnId:'seed'+i});if(ids(r).includes('a')){initial=r;break;}}
 assert(initial);
 const next=run(rows,{messages:messages('Lina',3),turnId:'later',previousState:initial.state});assert.deepEqual(ids(next),['a']);
});
test('groups use weights, order priority, scoring and exclude all shared group names',()=>{
 const weight=run([entry('zero',{group:'g',groupWeight:0}),entry('yes',{group:'g',groupWeight:100})]);assert.deepEqual(ids(weight),['yes']);
 const order=run([entry('low',{group:'g',groupOverride:true,insertion_order:10}),entry('high',{group:'g',groupOverride:true,insertion_order:30})]);assert.deepEqual(ids(order),['high']);
 const score=run([entry('one',{group:'g',useGroupScoring:true,keys:['Lina']}),entry('two',{group:'g',keys:['Lina','night']})],{messages:messages('Lina night')});assert.deepEqual(ids(score),['two']);
 const overlap=run([entry('ab',{group:'a,b',groupOverride:true,insertion_order:100}),entry('a',{group:'a'}),entry('b',{group:'b'})]);assert.deepEqual(ids(overlap),['ab']);
 assert.equal(run([entry('a',{group:'g',groupWeight:0}),entry('b',{group:'g',groupWeight:0})]).selected.length,0);
});
test('position/order sorting, entry and Unicode character budgets',()=>{
 const rows=[entry('after',{position:'after_char',insertion_order:1}),entry('late',{position:'before_char',insertion_order:50}),entry('early',{position:'before_char',insertion_order:1})];
 assert.deepEqual(ids(run(rows)),['early','late','after']);
 const many=run(Array.from({length:9},(_,i)=>entry('e'+i,{insertion_order:i})));assert.equal(many.selected.length,6);assert.equal(many.remainingEntries,0);assert(many.warnings.some(w=>w.code==='budget'));
 const tiny=run([entry('a',{title:'一',content:'😀'.repeat(10)}),entry('b',{title:'二',content:'😀'.repeat(10)})],{maxChars:30});assert.equal(tiny.selected.length,1);assert(tiny.chars<=30);assert.equal(tiny.remainingChars,30-tiny.chars);
});
test('expanded content and titles obey budget while saved raw text and constant cost stay frozen',()=>{
 const large=entry('large',{content:'{{description}}',title:'{{char}}'});
 const rejected=run([large],{maxChars:100,measureContent:()=>('Long '.repeat(100)),measureTitle:()=>('Name '.repeat(30))});
 assert.equal(rejected.selected.length,0);assert(rejected.warnings.some(w=>w.code==='budget'));
 const small=run([large],{maxChars:100,measureContent:()=>('Short'),measureTitle:()=>('Lina')});
 assert.equal(small.selected[0].content,'{{description}}');assert.equal(small.selected[0].title,'{{char}}');
 assert.equal(small.chars,Array.from('【世界书 · Lina】\nShort').length);
 const rows=[entry('stable',{constant:true,content:'{{description}}'})],first=run(rows,{measureContent:()=>('frozen length')});
 const next=run(rows,{previousState:JSON.parse(JSON.stringify(first.state)),messages:messages('quiet',3),turnId:'next',measureContent:()=>('would be much longer '.repeat(400))});
 assert.equal(next.chars,first.chars);assert.equal(next.constants[0].content,'{{description}}');
});
test('depth position caps at 4, explicit 10 override, role and depth zero',()=>{
 const rows=[entry('d',{extensions:{position:4,depth:8,role:2}})];
 const a=run(rows);assert.equal(a.depthEntries[0].depth,4);assert.equal(a.depthEntries[0].requestedDepth,8);assert.equal(a.depthEntries[0].role,'assistant');assert.equal(a.triggered.length,0);assert(a.warnings.some(w=>w.code==='depth_cap'));
 assert.equal(run(rows,{depthLimits:{d:10}}).depthEntries[0].depth,8);
 assert.equal(run([entry('d',{extensions:{position:4,depth:99}})],{depthLimits:{d:10}}).depthEntries[0].depth,10);
 assert.equal(run([entry('d',{extensions:{position:4,depth:0}})]).depthEntries[0].depth,0);
 const constant=run([entry('c',{constant:true,extensions:{position:4,depth:2}})]);assert.equal(constant.constants.length,1);assert.equal(constant.depthEntries.length,1);assert.equal(constant.selected.length,1);
});
test('unknown fields and outlets stay in raw and appear in unsupported report',()=>{
 const book={token_budget:300,entries:[entry('x',{extensions:{vectorized:true,automation_id:'do-not-run',character_filter:{names:['Lina']},unknown_plugin:{x:1}}}),entry('outlet',{extensions:{position:7,outlet_name:'x'}})]};
 const problems=WI.describeUnsupported(book);assert(problems.some(x=>x.endsWith('token_budget')));assert(problems.some(x=>x.endsWith('vectorized')));assert(problems.some(x=>x.endsWith('automation_id')));assert(problems.some(x=>x.includes('Outlet')));assert.equal(run(book.entries).selected.some(e=>e.id==='outlet'),false);assert.equal(WI.normalizeEntries(book)[0].raw.extensions.automation_id,'do-not-run');
});
test('advanced-rule default detection excludes plain lore but includes active rules',()=>{
 assert.equal(WI.hasAdvancedRules([entry('ordinary')]),false);
 for(const change of [{constant:true},{secondary_keys:['x']},{extensions:{probability:20}},{extensions:{prevent_recursion:true}},{extensions:{position:4}},{keys:['/lina/i']}])assert.equal(WI.hasAdvancedRules([entry('advanced',change)]),true);
 assert.equal(WI.hasAdvancedRules({recursive_scanning:true,entries:[entry('x')]}),true);
});
test('evaluation is immutable, serialized state reproduces results, prototype keys are inert',()=>{
 const rows=[entry('__proto__',{extensions:{sticky:4}})],before=JSON.stringify(rows),a=run(rows),stateBefore=JSON.stringify(a.state);
 const b=run(rows,{previousState:JSON.parse(stateBefore),messages:messages('quiet',3)});assert.equal(b.selected[0].id,'__proto__');assert.equal(JSON.stringify(rows),before);assert.equal(JSON.stringify(a.state),stateBefore);assert.equal({}.stickyUntil,undefined);
 const clone=JSON.parse(JSON.stringify(a.state));assert.deepEqual(run(rows,{previousState:clone}).selected,a.selected);
});
console.log(JSON.stringify({suite:'v025-worldbook',passed,failed:0}));
