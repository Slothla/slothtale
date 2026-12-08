const assert=require('node:assert/strict'), test=require('node:test');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const html=fs.readFileSync(process.env.MIZUKI_HTML,'utf8');
const code=html.slice(html.indexOf('globalThis.MizukiWorld ='),html.indexOf('const World=globalThis.MizukiWorld;'));
assert.ok(code.startsWith('globalThis.MizukiWorld ='));
assert.doesNotMatch(code,/Math\.random/);
const context=vm.createContext({structuredClone,crypto:require('node:crypto').webcrypto});
vm.runInContext(code,context);
const W=context.MizukiWorld;
const table=JSON.parse(fs.readFileSync(path.join(__dirname,'../测试卡/Lina_cases','lina-world.json'),'utf8'));
test('100,000 real draws within one percentage point of the tier weights',()=>{
 const counts={};
 for(let i=0;i<100000;i++){
  const tier=W.choose(table,[],table.state,{location:'Kitchen'},'normal').drawnTier;
  counts[tier]=(counts[tier]||0)+1;
 }
 for(const t of table.tiers)assert.ok(Math.abs(counts[t.id]/1000-t.weight)<=1,JSON.stringify(counts));
});
test('rejection sampling rejects the high word before applying modulo',()=>{
 const words=[0xffffffff,0xfffffffe,9];
 assert.equal(W.integer(10,a=>{a[0]=words.shift()}),9);
 assert.equal(words.length,0);
});
test('activity, cooldown and predicates fall back in order',()=>{
 const t=structuredClone(table);
 for(const e of t.events.filter(v=>v.tier==='mid'))e.when={fields:{location:['Beacon','Shore']}};
 t.tiers.forEach((v,i)=>v.weight=i===3?1:0);
 const prior=[{world:{tier:'major',text:'past',eventId:'generator'}}];
 assert.equal(W.choose(t,prior,t.state,{location:'Shore'},'lively',a=>a[0]=0).tier,'mid');
 assert.equal(W.choose(t,prior,t.state,{location:'Kitchen'},'lively',a=>a[0]=0).tier,'minor');
 assert.equal(W.choose(t,prior,{power:'断电'},{},'quiet',a=>a[0]=0).eventId,'radio');
});
test('model output only updates defined state keys and replay follows retained turns',()=>{
 const event=W.output(JSON.stringify({text:'雨'.repeat(405),stateDelta:{weather:'风'.repeat(220),power:false,mood:'must ignore'}}),table.state);
 assert.equal(event.text.length,400);assert.equal(event.stateDelta.weather.length,200);
 assert.equal(event.stateDelta.power,'false');assert.equal(event.stateDelta.mood,undefined);
 assert.equal(W.replay(table.state,[{role:'user',world:event}]).power,'false');
 assert.equal(W.replay(table.state,[]).power,'正常');
 assert.equal(W.replay(table.state,[{role:'user',world:{text:'',stateDelta:{power:'deleted'}}}]).power,'正常');
 assert.throws(()=>W.validate({...table,events:[{...table.events[0],when:{fields:{relationship:'x'}}}]}),/relationship/);
});

test('model output tolerates fences, preamble and a missing stateDelta',()=>{
 const body='{"text":"海鸥撞上玻璃","stateDelta":{"weather":"雨"}}';
 for(const raw of [body,'```json\n'+body+'\n```','```\n'+body+'\n```','好的：'+body,'\uFEFF'+body+'\n以上。']){
  const e=W.output(raw,table.state);assert.equal(e.text,'海鸥撞上玻璃');assert.equal(e.stateDelta.weather,'雨');
 }
 assert.deepEqual({...W.output('{"text":"无线电杂音"}',table.state).stateDelta},{});
 assert.throws(()=>W.output('没有 JSON',table.state));
 assert.throws(()=>W.output('{"stateDelta":{}}',table.state));
});
