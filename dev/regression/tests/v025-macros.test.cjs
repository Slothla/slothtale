'use strict';
const assert = require('node:assert/strict');
const M = require('../../tavern-macros-v025.js');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('PASS ' + name); }
function context(extra = {}) {
  return {chat:{id:'lina-synthetic-conversation',messages:[]},settings:{userName:'Alex',userPersona:'A visitor.'},character:{name:'Lina',cardV2:{data:{name:'Lina',description:'{{char}} is a librarian.',personality:'Precise and curious.',scenario:'At the library.',mes_example:'<START>\n{{char}}: Welcome, {{user}}.'}}},persona:{name:'Player',text:'An ordinary visitor.'},now:new Date(2026,11,3,14,7,30),model:'synthetic-model',locale:'en-GB',random:()=>0.23,...extra};
}
const prefix = (text,c,sourceKey='test',extra={}) => M.expand(text,c,{mode:'prefix',sourceKey,...extra});
const message = (text,c,messageKey,extra={}) => M.expand(text,c,{mode:'message',sourceKey:'message',messageKey,...extra});
test('legacy char/user and USER/BOT results remain byte-for-byte identical', () => {
  const c=context();
  for(const text of ['{{char}} / {{user}}','{{CHAR}} <uSeR> {{USER}} <BoT>',' literal {{character}} {{username}} ','{{char}}{{char}}{{user}}\n']) {
    const old=text.replace(/\{\{user\}\}|<USER>|\{\{char\}\}|<BOT>/gi,m=>/user/i.test(m)?'Player':'Lina');
    assert.equal(prefix(text,c).text,old);
  }
  assert.equal(M.hasExtendedMacros('{{char}} {{user}} <USER> <BOT> {{original}}'),false);
});
test('all static card fields, nested names, examples and persona', () => {
  const c=context();
  assert.equal(prefix('{{description}}|{{personality}}|{{scenario}}|{{persona}}|{{mesExamples}}',c).text,'Lina is a librarian.|Precise and curious.|At the library.|An ordinary visitor.|<START>\nLina: Welcome, Player.');
  c.character.cardV2.data.description='changed after conversation started';c.persona.name='Other';
  assert.equal(prefix('{{description}} {{user}}',c).text,'Lina is a librarian. Player');
  assert.equal(prefix('{{mesExamples}}',context({formatExamples:raw=>'FORMATTED\n'+raw})).text,'FORMATTED\n<START>\nLina: Welcome, Player.');
});
test('newline/noop/comments and trim use official newline-only semantics', () => {
  const c=context();
  assert.equal(prefix('A{{newline}}B{{newline::2}}C{{noop}}{{// hidden}}D',c).text,'A\nB\n\nCD');
  assert.equal(prefix('a\n\n{{trim}}\r\n\nb',c).text,'ab');
  assert.equal(prefix('a \n{{trim}}\n b',c).text,'a  b');
  assert.equal(prefix('{{// {{setvar::x::secret}} }}',c).text,'');
  assert.equal(M.getVariable(c,'x'),'');
});
test('random modern/legacy separators and seeded pick are frozen by source and position', () => {
  const c=context(),raw='{{random::a::b::c}}|{{random:a,b,c}}|{{pick::a::b}}';
  const first=prefix(raw,c);assert.equal(first.text.split('|')[0],'a');assert.equal(first.text.split('|')[1],'a');
  c.random=()=>0.99;assert.equal(prefix(raw,c).text,first.text);
  const reloaded={...c,chat:JSON.parse(JSON.stringify(c.chat))};assert.equal(prefix(raw,reloaded).text,first.text);
  const fresh=context({random:()=>0.99,chat:{id:'second-conversation',messages:[]}});assert.equal(prefix(raw,fresh).text.split('|')[0],'c');
  assert.equal(prefix('{{pick::one::two}}',context()).text,prefix('{{pick::one::two}}',context()).text);
  const values=Array.from({length:64},(_,i)=>prefix('{{pick::one::two}}',context({chat:{id:'pick-'+i,messages:[]}})).text);
  assert.equal(new Set(values).size,2);
});
test('roll 1d20, 2d6+1, d6 and bounded invalid dice', () => {
  assert.equal(prefix('{{roll:1d20}}',context({random:()=>0})).text,'1');
  assert.equal(prefix('{{roll::2d6+1}}',context({random:()=>0.99999})).text,'13');
  assert.equal(M.rollDice('d6',()=>0.5).total,4);
  assert.equal(M.rollDice('2d6-1',()=>0).total,1);
  for(const text of ['1000000d6','1d1000001','0d6','1d0','Math.random()','1d6+1000000001']) assert.throws(()=>M.rollDice(text));
  const bad=prefix('{{roll:process.exit()}}',context());assert.equal(bad.text,'{{roll:process.exit()}}');assert.equal(bad.warnings[0].code,'invalid_macro');
});
test('dynamic macros become fixed prefix markers with D-layer rows', () => {
  const c=context({chat:{id:'dynamic',messages:[{id:'u',role:'user',content:'User words',createdAt:'2026-12-03T10:00:00Z'},{id:'a',role:'assistant',content:'Lina words'}]}});
  M.setVariable(c,'hp',9);M.setVariable(c,'weather','rain',true);
  const raw='{{time}} {{date}} {{weekday}} {{isotime}} {{isodate}} {{idle_duration}} {{lastMessage}} {{lastUserMessage}} {{lastCharMessage}} {{model}} {{getvar::hp}} {{getglobalvar::weather}}';
  const a=prefix(raw,c);assert.equal(a.currentState.length,12);assert.ok(a.text.includes('〔变量 hp，见末尾“当前状态”〕'));
  assert.ok(!a.text.includes('synthetic-model'));assert.ok(!a.text.includes('Lina words'));assert.ok(!a.text.includes('rain'));
  assert.equal(a.currentState.find(r=>r.label==='变量 hp').value,'9');assert.equal(a.currentState.find(r=>r.label==='上一条角色消息').value,'Lina words');
  c.now=new Date(2026,11,3,15,12);M.setVariable(c,'hp',7);c.model='changed-model';
  const b=prefix(raw,c);assert.equal(b.text,a.text);assert.equal(b.currentState.find(r=>r.label==='变量 hp').value,'7');assert.notEqual(b.currentState.find(r=>r.label==='当前时间').value,a.currentState.find(r=>r.label==='当前时间').value);
});
test('dynamic freeze policy snapshots actual values and survives JSON reload', () => {
  const c=context();M.setVariable(c,'hp',9);
  const raw='{{isotime}} / {{getvar::hp}}',a=prefix(raw,c,'system_prompt',{dynamicPolicy:'freeze'});
  assert.equal(a.text,'14:07 / 9');assert.equal(a.currentState.length,0);
  c.now=new Date(2026,11,3,19,0);M.setVariable(c,'hp',1);c.chat=JSON.parse(JSON.stringify(c.chat));
  assert.equal(prefix(raw,c,'system_prompt',{dynamicPolicy:'freeze'}).text,a.text);
});
test('tail evaluates dynamic aliases and correct local ISO formats', () => {
  const c=context(), r=M.expand('{{time}}|{{date}}|{{weekday}}|{{isotime}}|{{isodate}}|{{model}}|{{idleDuration}}|{{pipe}}', {...c,pipe:'17'},{mode:'tail'});
  assert.equal(r.text,'14:07|03/12/2026|Thursday|14:07|2026-12-03|synthetic-model|just now|17');
  assert.equal(r.currentState.length,0);
  c.chat.messages=[{role:'user',content:'Hi',createdAt:new Date(2026,11,3,13,57,30).toISOString()}];
  assert.equal(M.expand('{{idle_duration}} {{idleDuration}}',c,{mode:'tail'}).text,'10 minutes 10 minutes');
});
test('message time/random evaluated exactly once; reset explicitly re-evaluates rewrite', () => {
  const c=context({random:()=>0}),raw='{{isotime}} {{random::A::B}} {{incvar::counter}}';
  const first=message(raw,c,'m1');assert.equal(first.text,'14:07 A 1');
  c.now=new Date(2026,11,3,17,0);c.random=()=>0.99;
  assert.equal(message(raw,c,'m1').text,first.text);assert.equal(M.getVariable(c,'counter'),1);
  c.chat=JSON.parse(JSON.stringify(c.chat));assert.equal(message(raw,c,'m1').text,first.text);
  M.resetMessage(c.chat,'m1');M.rollbackVariables(c.chat,[]);
  assert.equal(message(raw,c,'m1').text,'17:00 B 1');
  assert.equal(message(raw,c,'m2').text,'17:00 B 2');
});
test('local write/read/add/inc/dec macros and colon syntax follow official returns', () => {
  const c=context();
  const r=message('{{setvar::hp::10}}{{addvar::hp::2}}{{incvar::hp}}/{{decvar::hp}}/{{getvar::hp}}',c,'m1');
  assert.equal(r.text,'13/12/12');assert.equal(M.getVariable(c,'hp'),12);
  assert.equal(message('{{setvar:name:A}}{{addvar:name:B}}{{getvar:name}}',c,'m2').text,'AB');
  assert.equal(message('{{setvar::name::C}}{{addvar::name::D}}{{getvar name}}',c,'m3').text,'CD');
  assert.equal(message('{{setvar::{{char}}_mood::happy}}{{getvar::Lina_mood}}',c,'m4').text,'happy');
});
test('global write/read/add/inc/dec macros persist independently of chat rollback', () => {
  const c=context();
  assert.equal(message('{{setglobalvar::score::4}}{{addglobalvar::score::2}}{{incglobalvar::score}}/{{decglobalvar::score}}/{{getglobalvar::score}}',c,'g1').text,'7/6/6');
  M.rollbackVariables(c.chat,[]);assert.equal(M.getVariable(c,'score',true),6);
  const other=context({settings:c.settings});assert.equal(M.getVariable(other,'score',true),6);
});
test('prefix writes are removed with warnings, never mutate either store', () => {
  const c=context();
  const r=prefix('{{setvar::hp::1}}{{addvar::hp::1}}{{incvar::hp}}{{decvar::hp}}{{setglobalvar::score::2}}{{addglobalvar::score::1}}{{incglobalvar::score}}{{decglobalvar::score}}',c);
  assert.equal(r.text,'');assert.equal(r.warnings.length,8);assert.ok(r.warnings.every(x=>x.code==='side_effect_in_prefix'));
  assert.equal(M.getVariable(c,'hp'),'');assert.equal(M.getVariable(c,'score',true),'');
});
test('delete/rewind restore message snapshots and branch inherits only preceding state', () => {
  const c=context();M.setVariable(c,'base','initial');M.captureVariables(c.chat,null);
  const m1={id:'m1'},m2={id:'m2'};
  message('{{setvar::hp::10}}',c,'m1');M.captureVariables(c.chat,m1);
  message('{{addvar::hp::-2}}{{setglobalvar::score::7}}',c,'m2');M.captureVariables(c.chat,m2);c.chat.messages=[m1,m2];
  assert.equal(c.chat.tavernVariables.hp,8);
  M.rollbackVariables(c.chat,[m1]);assert.equal(c.chat.tavernVariables.hp,'10');assert.equal(c.settings.tavernGlobalVariables.score,'7');
  const branch={id:'branch',messages:JSON.parse(JSON.stringify([m1]))};M.forkVariables(c.chat,branch,branch.messages);assert.equal(branch.tavernVariables.hp,'10');
  branch.tavernVariables.hp=99;assert.equal(c.chat.tavernVariables.hp,'10');
  M.rollbackVariables(c.chat,[]);assert.equal(c.chat.tavernVariables.base,'initial');assert.equal(M.getVariable(c,'hp'),'');
});
test('manual last-message snapshot changes are retained on return to that point', () => {
  const c=context(),m={id:'manual'};M.setVariable(c,'hp',10);M.captureVariables(c.chat,m);
  M.setVariable(c,'hp',15);M.captureVariables(c.chat,m);M.setVariable(c,'hp',1);
  M.rollbackVariables(c.chat,[m]);assert.equal(M.getVariable(c,'hp'),15);
});
test('unknown macros are retained verbatim and recursively referenced fields are bounded', () => {
  const c=context();
  const raw='{{future::X}} and {{future::{{char}}}}';const r=prefix(raw,c);assert.equal(r.text,raw);assert.equal(r.warnings.length,2);
  c.character.cardV2.data.description='{{description}}';const recursion=prefix('{{description}}',c);assert.equal(recursion.text,'{{description}}');assert.equal(recursion.warnings[0].code,'macro_recursion');
  const scan=M.inspect('{{char}} {{roll:1d20}} {{time}} {{setvar::x::1}} {{missing}}');
  assert.equal(scan.extended,true);assert.equal(scan.macros.length,5);assert.equal(scan.frozen.length,1);assert.equal(scan.dynamic.length,1);assert.equal(scan.sideEffects.length,1);assert.equal(scan.unknown.length,1);
});
test('prototype names cannot read inherited state or pollute local/global records', () => {
  const c=context();
  for(const key of ['__proto__','constructor','prototype','']) {assert.throws(()=>M.setVariable(c,key,'x'));assert.throws(()=>M.getVariable(c,key));}
  const r=message('{{setvar::__proto__::polluted}}{{getvar::constructor}}{{setglobalvar::__proto__::polluted}}',c,'attack');
  assert.equal(r.warnings.length,3);assert.equal({}.polluted,undefined);assert.equal(Object.prototype.x,undefined);
  M.setVariable(c,'safe',JSON.parse('{"__proto__":{"polluted":true},"answer":42}'));assert.deepEqual(Object.keys(M.getVariable(c,'safe')),['answer']);
});
test('input limits preserve source without executing the overflow', () => {
  const c=context();const raw='x'.repeat(1048577)+'{{setvar::hp::1}}';const r=message(raw,c,'large');assert.equal(r.text,raw);assert.equal(M.getVariable(c,'hp'),'');assert.equal(r.warnings[0].code,'macro_size');
});
console.log(JSON.stringify({suite:'v025-macros',passed,failed:0}));
