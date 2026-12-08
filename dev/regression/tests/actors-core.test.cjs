// Pure v0.13 contracts, using only the synthetic Lina world fixture.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const t=require('node:test'),assert=require('node:assert/strict');
const dev=path.resolve(__dirname,'../..');
let source;
if(process.env.MIZUKI_HTML){
 const html=fs.readFileSync(process.env.MIZUKI_HTML,'utf8');
 source=html.slice(html.indexOf('globalThis.MizukiWorld ='),html.indexOf('const World=globalThis.MizukiWorld;'))+
  '\nconst World=globalThis.MizukiWorld;\n'+html.slice(html.indexOf('const Dice=(()=>'),html.indexOf('const diceJobs=new Map();'));
}else source=fs.readFileSync(path.join(dev,'world-core.js'),'utf8')+'\nconst World=globalThis.MizukiWorld;\n'+['reactive-core.js','actors-core.js'].map(n=>fs.readFileSync(path.join(dev,n),'utf8')).join('\n');
const c=vm.createContext({structuredClone,crypto:require('node:crypto').webcrypto});
vm.runInContext(source+'\nthis.D=Dice;this.A=Actors;',c);
const D=c.D,A=c.A,io=x=>JSON.parse(JSON.stringify(x));
const v2=()=>JSON.parse(fs.readFileSync(path.join(__dirname,'../测试卡/Lina_cases/lina-dice-v2.json'),'utf8'));
const table=()=>{
 const w=D.migrate(v2());
 w.entities=[{...A.entityTemplate('harbormaster'),name:'港务长 Oren',init:{status:'在港务室核对货单',location:'港口'},surface:{locationField:'location',manual:true}}];
 w.clocks=[{...A.clockTemplate('storm'),name:'风暴逼近',onFull:{inject:'风暴登陆',roll:'weather',surface:'harbormaster',writeState:{weather:'暴风雨'}}}];
 return w;
};
t('v2 upgrades structurally without mutating any original values or extensions',()=>{
 const old=v2();delete old.entities;delete old.clocks;old.extra={retained:['verbatim']};
 const before=io(old),next=D.migrate(old);
 assert.equal(next.version,3);assert.deepEqual(io(next),{...before,version:3,entities:[],clocks:[]});assert.deepEqual(old,before);
 assert.deepEqual(io(D.validate(old)),io(next));
 assert.equal(D.template().version,3);
});
t('same seed gives the recorded v0.12 range, chance, weighted, expression and classic draws',()=>{
 const w=D.migrate(v2());let n=918273;
 const rng=a=>{for(let i=0;i<a.length;i++)a[i]=(n=(Math.imul(1664525,n)+1013904223)>>>0)};
 const draws=[];
 for(let i=0;i<5;i++)for(const item of w.items){
  const r=D.draw(item,{weather:'阴',power:'正常'},{location:'Kitchen',clock:'09:00'},[],'normal',rng).result;
  draws.push([item.id,r.value,r.raw,r.classic?.tier??null]);
 }
 // Captured from the untouched user-supplied v0.12.0 development archive.
 const expected=[["weather","阴","72",null],["visitor",false,"91",null],["generator",15,[15],null],["classic",null,20261,"none"],["manual_radio",1,"0",null],["weather","阴","67",null],["visitor",false,"30",null],["generator",2,[2],null],["classic",null,59252,"none"],["manual_radio",1,"0",null],["weather","阴","46",null],["visitor",false,"33",null],["generator",5,[5],null],["classic",null,64999,"none"],["manual_radio",3,"2",null],["weather","晴","81",null],["visitor",false,"44",null],["generator",20,[20],null],["classic","radio",91182,"mid"],["manual_radio",3,"2",null],["weather","雨","35",null],["visitor",true,"14",null],["generator",18,[18],null],["classic",null,24356,"none"],["manual_radio",2,"1",null]];
 assert.deepEqual(io(draws),expected);
});
t('entity validation enforces field authorization, valid location refs and duplicate IDs',()=>{
 const w=table(),fields={location:{type:'text'},clock:{type:'time'},trust:{type:'meter'}};
 assert.ok(D.validate(w,fields));
 w.entities[0].tick.when.fields={trust:1};assert.throws(()=>D.validate(w,fields),/授权字段/);
 w.entities[0].reads=['trust'];assert.ok(D.validate(w,fields));
 w.entities[0].reads=['missing'];assert.throws(()=>D.validate(w,fields),/读取字段/);
 w.entities[0].reads=[];w.entities[0].tick.when={};w.entities[0].surface.locationField='missing';assert.throws(()=>D.validate(w,fields),/位置字段不存在/);
 w.entities[0].surface.locationField='weather';assert.ok(D.validate(w,fields));
 w.entities.push(io(w.entities[0]));assert.throws(()=>D.validate(w,fields),/ID 重复/);
});
t('clock validator accepts all five rules and rejects unknown references and invalid bounds',()=>{
 const w=table(),clock=w.clocks[0];
 clock.advance=[{by:'turns',n:2,step:-1},{by:'storyTime',n:240,timeField:'clock',step:1},{by:'dice',item:'weather',when:['雨','雪'],step:1},{by:'dice',item:'generator',when:{min:15,max:20},step:1},{by:'state',key:'power',equals:'故障',step:1},{by:'story',about:'灯塔防备变糟',max:2}];
 assert.ok(D.validate(w,{location:{type:'text'},clock:{type:'time'}}));
 for(const segments of [1,13,2.5])assert.throws(()=>A.validateClock({...clock,segments},w),/2–12/);
 assert.throws(()=>A.validateClock({...clock,advance:[{by:'dice',item:'missing',when:['雨']}]},w),/不存在/);
 assert.throws(()=>A.validateClock({...clock,advance:[{by:'state',key:'trust',equals:1}]},w),/状态键/);
 assert.throws(()=>A.validateClock({...clock,onFull:{surface:'missing'}},w),/NPC 不存在/);
 assert.throws(()=>A.validateClock({...clock,onFull:{roll:'missing'}},w),/随机项不存在/);
 assert.throws(()=>A.validateClock({...clock,onFull:{writeState:{unknown:1}}},w),/已声明/);
 assert.throws(()=>A.validateClock({...clock,advance:[{by:'dice',item:'weather',when:{min:1}}]},w),/整数和骰子/);
 assert.throws(()=>A.validateClock({...clock,advance:[{by:'story',about:'证据',max:-1}]},w),/最大推进/);
});
t('AI draft retains valid independent rows and explains each invalid NPC or clock',()=>{
 const input=table();
 input.entities.push({...A.entityTemplate('bad_npc'),init:null});
 input.clocks.push({...A.clockTemplate('bad_clock'),segments:13});
 input.items.push({...D.itemTemplate('surface_roll'),surface:'harbormaster'});
 const result=D.draft(input);
 assert.deepEqual(io(result.table.entities.map(x=>x.id)),['harbormaster']);
 assert.deepEqual(io(result.table.clocks.map(x=>x.id)),['storm']);
 assert.ok(result.table.items.some(x=>x.id==='surface_roll'));
 assert.equal(result.warnings.length,2);assert.ok(D.validate(result.table));
 const invalidReference=D.draft({items:[{...D.itemTemplate('bad_ref'),surface:'unknown'}],entities:[],clocks:[{...A.clockTemplate('bad_ref_clock'),onFull:{roll:'unknown'}}]});
 assert.equal(invalidReference.table.items.length,0);assert.equal(invalidReference.table.clocks.length,0);assert.equal(invalidReference.warnings.length,2);
});
t('presence uses nonempty normalized locations and explicit force, with tracker priority',()=>{
 const w=table(),e=w.entities[0],s=A.initialEntities(w).harbormaster;
 assert.equal(A.present(e,s,{location:' 港口 '},{}),true);
 s.location=' HARBOR ';assert.equal(A.present(e,s,{location:'harbor'},{}),true);
 assert.equal(A.present(e,s,{location:'lighthouse'},{location:'harbor'}),false);
 assert.equal(A.present(e,s,{}, {location:'harbor'}),true);
 s.location='';assert.equal(A.present(e,s,{location:''},{}),false);
 s.forced=true;assert.equal(A.present(e,s,{location:'lighthouse'},{}),true);
 assert.equal(A.present({...e,enabled:false},s,{},{}),false);
 s.forced=false;assert.equal(A.present(e,s,{location:'lighthouse'},{}),false);
});
t('entity replay retains tick, story and manual sources and reconstructs retained branches',()=>{
 const w=table(),messages=[{role:'assistant'},
  {role:'user'}, {role:'assistant',entities:[{id:'harbormaster',status:'在码头修船',location:'码头',note:'工具沾了水',source:'tick'}]},
  {role:'user',entities:[{id:'harbormaster',forced:true,present:true,source:'manual'}]},
  {role:'assistant',entities:[{id:'harbormaster',location:'镇上',forced:false,present:false,source:'story'},{id:'unknown',status:'不应存在'}]}];
 assert.deepEqual(io(A.replay(w,messages.slice(0,3)).entities.harbormaster),{status:'在码头修船',location:'码头',note:'工具沾了水',forced:false,present:false,source:'tick',round:1});
 assert.equal(A.replay(w,messages.slice(0,4)).entities.harbormaster.forced,true);
 const end=A.replay(w,messages).entities;assert.equal(end.harbormaster.source,'story');assert.equal(end.harbormaster.location,'镇上');assert.equal(end.harbormaster.present,false);assert.equal(end.harbormaster.forced,false);assert.equal(end.unknown,undefined);
 assert.equal(A.replay(w,messages.slice(0,1)).entities.harbormaster.location,'港口');
 const huge='潮'.repeat(130);assert.equal(A.replay(w,[{entities:[{id:'harbormaster',status:huge,location:huge,note:huge,source:'tick'}]}]).entities.harbormaster.status.length,120);
});
t('all contribution kinds add; negative net never goes below zero',()=>{
 const clock=table().clocks[0],rows=['turns','storyTime','dice','state','story'].map((by,index)=>({index,by,step:1}));
 const first=A.advance(clock,{filled:0},rows,1);
 assert.equal(first.after,5);assert.equal(first.total,5);assert.equal(first.full,false);assert.equal(first.contributions.length,5);
 const second=A.advance(clock,{filled:3},[{index:0,by:'turns',step:-9}],2);
 assert.equal(second.after,0);assert.equal(second.total,-9);assert.equal(second.full,false);
});
t('full clocks fire once, discard overflow, and obey reset/stay/disable',()=>{
 const base=table().clocks[0];
 for(const afterFull of ['reset','stay','disable']){
  const cfg={...base,afterFull};
  const full=A.advance(cfg,{filled:5},[{index:0,by:'turns',step:9}],1);
  assert.equal(full.full,true);assert.equal(full.after,afterFull==='reset'?0:6);assert.deepEqual(io(full.actions),io(base.onFull));
  const next=A.advance(cfg,{filled:full.after,disabled:full.disabled,stopped:full.stopped},[{index:0,by:'turns',step:1}],2);
  assert.equal(next.full,false);assert.equal(next.after,afterFull==='reset'?1:6);
  if(afterFull!=='reset')assert.equal(A.advance(cfg,{filled:6,disabled:full.disabled,stopped:full.stopped},[{index:0,by:'turns',step:-6}],3).after,6);
 }
});
t('dice rule enum values are exact and numeric ranges are inclusive',()=>{
 assert.equal(A.diceMatches({when:['雨','雪']},'雨'),true);assert.equal(A.diceMatches({when:['雨','雪']},'阴'),false);
 assert.equal(A.diceMatches({when:[15]},'15'),false);assert.equal(A.diceMatches({when:[15]},15),true);
 assert.equal(A.diceMatches({when:{min:15}},15),true);assert.equal(A.diceMatches({when:{min:15}},14),false);
 assert.equal(A.diceMatches({when:{max:3}},3),true);assert.equal(A.diceMatches({when:{max:3}},4),false);
 assert.equal(A.diceMatches({when:{min:2,max:4}},2),true);assert.equal(A.diceMatches({when:{min:2,max:4}},4),true);assert.equal(A.diceMatches({when:{min:2,max:4}},'3'),false);
});
t('clock replay restores exact retained values and stop flags',()=>{
 const w=table(),messages=[{role:'assistant'}, {role:'user'}, {role:'assistant',clocks:[{id:'storm',before:0,after:3,full:false,disabled:false,stopped:false}]}, {role:'user'}, {role:'assistant',clocks:[{id:'storm',before:3,after:6,full:true,disabled:true,stopped:false},{id:'unknown',after:9}]}];
 assert.deepEqual(io(A.replay(w,messages.slice(0,3)).clocks.storm),{filled:3,disabled:false,stopped:false,round:1});
 assert.deepEqual(io(A.replay(w,messages).clocks.storm),{filled:6,disabled:true,stopped:false,round:2});
 assert.equal(A.replay(w,messages).clocks.unknown,undefined);
 assert.equal(A.replay(w,messages.slice(0,1)).clocks.storm.filled,0);
});
