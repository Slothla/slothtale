const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const t=require('node:test'),assert=require('node:assert/strict');
const dev=path.resolve(__dirname,'../..'),io=x=>JSON.parse(JSON.stringify(x));
function env(){
 const c=vm.createContext({structuredClone,console,crypto:require('node:crypto').webcrypto});
 const modules=['world-core.js','reactive-core.js','actors-core.js','reactive-runtime.js','actors-runtime.js'];
 const code=modules.map((n,index)=>(index===1?'const World=globalThis.MizukiWorld;\n':'')+fs.readFileSync(path.join(dev,n),'utf8').replace('return {validate,integer,choose,replay,output,template,limit};','return {validate,integer,choose,replay,output,parseLoose,template,limit};')).join('\n');
 vm.runInContext(`const worldKey='mizuki_world';let currentCharacter,characters=[],currentChat;const clone=structuredClone,iso=()=> '2026-11-26T00:00:00Z';
 const ODTracker={initial:def=>Object.fromEntries(def.fields.map(f=>[f.key,f.initial??'']))};
 function trackerDefinition(c=currentCharacter){return c.tracker.definition}
 const db={snapshotChat:async()=>{}},idle=()=>true,persistChat=async()=>{},renderAll=()=>{},showToast=()=>{};
 `+code+`\nthis.T={Actors,Dice,actorCurrent,actorRefresh,actorForce,actorDue,actorClockContributions,actorTrackerFields,actorSplitTracker,actorApplyStory,actorSurface,actorPrepareRetry,actorFinishRetry,
 seed(table,chat,fields){currentCharacter={id:'lina',cardV2:{data:{extensions:{mizuki_world:table}}},tracker:{definition:{fields}}};characters=[currentCharacter];currentChat=chat}};`,c);
 const T=c.T,w=T.Dice.template();
 w.state={weather:{init:'阴'},power:{init:'正常'}};
 w.items=[{...T.Dice.itemTemplate('weather'),kind:'weighted',options:[{value:'雨',weight:1}]},{...T.Dice.itemTemplate('integer'),min:15,max:15}];
 w.entities=[{...T.Actors.entityTemplate('harbormaster'),name:'港务长 Oren',init:{status:'在港务室核对货单',location:'港口'},surface:{locationField:'location',manual:true}}];
 w.clocks=[{...T.Actors.clockTemplate('storm'),name:'风暴逼近',segments:12,advance:[{by:'turns',n:2,step:1},{by:'storyTime',n:20,step:1},{by:'dice',item:'weather',when:['雨'],step:1},{by:'dice',item:'integer',when:{min:15},step:1},{by:'state',key:'power',equals:'故障',step:1},{by:'story',about:'防备变糟',max:2}]}];
 const fields=[{key:'location',type:'text',initial:'灯塔'},{key:'clock',type:'time',initial:'09:00'},{key:'trust',type:'meter',initial:0}];
 const chat={id:'chat',characterId:'lina',world:{enabled:true},tracker:{values:{location:'灯塔',clock:'09:00'}},messages:[{id:'greeting',role:'assistant',trackerSnapshot:{values:{location:'灯塔',clock:'09:00'}}}]};
 T.seed(w,chat,fields);return {T,w,chat,fields};
}
t('presence journals one entrance, does not repeat it, then returns a story departure backstage',()=>{
 const {T,w,chat}=env(),last=chat.messages[0],items=[];
 last.trackerSnapshot.values.location=' 港口 ';
 T.actorRefresh(chat,w,last,items);T.actorRefresh(chat,w,last,items);
 assert.equal(items.length,1);assert.match(items[0].text,/港务长 Oren 出现在这里/);assert.equal(last.entities.length,1);
 assert.equal(T.actorCurrent(chat,w).entities.harbormaster.recordedPresent,true);
 T.actorApplyStory(chat,last,{entities:[{id:'harbormaster',location:'镇上',status:'去镇上买材料'}]});
 T.actorRefresh(chat,w,last,items);
 assert.equal(items.length,0);assert.equal(T.actorCurrent(chat,w).entities.harbormaster.present,false);assert.equal(last.entities.at(-2).source,'story');
});
t('manual force queues once and story location change clears force',()=>{
 const {T,w,chat}=env(),last=chat.messages[0],items=[];
 assert.equal(T.actorForce(chat,w,last,'harbormaster',items,undefined,undefined,'manual'),true);
 assert.equal(T.actorForce(chat,w,last,'harbormaster',items),false);assert.equal(items.length,1);
 T.actorApplyStory(chat,last,{entities:[{id:'harbormaster',location:'镇上'}]});T.actorRefresh(chat,w,last,items);
 const value=T.actorCurrent(chat,w).entities.harbormaster;
 assert.equal(value.forced,false);assert.equal(value.present,false);
});
t('tracker projects only onstage NPCs and scoped clock deltas with collision-safe IDs',()=>{
 const {T,w,chat,fields}=env();
 let projected=T.actorTrackerFields(chat,{fields},[]);
 assert.doesNotMatch(JSON.stringify(projected),/港务长|Oren|货单/);
 assert.equal(projected.filter(f=>f.actorKind==='clock').length,1);
 T.actorForce(chat,w,chat.messages[0],'harbormaster',[]);
 const collided=[...fields,{key:'mz_entity_0_status',type:'text'}];
 projected=T.actorTrackerFields(chat,{fields:collided},[]);
 const status=projected.find(f=>f.actorKind==='entity'&&f.property==='status'),location=projected.find(f=>f.actorKind==='entity'&&f.property==='location'),clock=projected.find(f=>f.actorKind==='clock');
 assert.equal(status.id,'mz_entity_0_status_');assert.equal(status.label,'港务长 Oren·状态');assert.equal(location.label,'港务长 Oren·位置');assert.equal(clock.label,'clock·风暴逼近');
 const updates={[status.id]:'潮'.repeat(150),[location.id]:'镇上',[clock.id]:99,unknown_actor:'must not apply'};
 const split=T.actorSplitTracker(updates,projected);
 assert.equal(split.entities[0].status.length,120);assert.equal(split.clocks.storm[5],2);assert.deepEqual(updates,{unknown_actor:'must not apply'});
});
t('story changes merge and explicit newcomer discovery uses a roster-free field',()=>{
 const {T,w,chat,fields}=env(),last=chat.messages[0],projected=T.actorTrackerFields(chat,{fields},[]),mentions=projected.find(f=>f.actorKind==='mentions');
 assert.ok(mentions);assert.doesNotMatch(mentions.guidance,/Oren|harbormaster/);
 const updates={[mentions.id]:JSON.stringify({entities:[{name:'港务长 Oren',status:'拿着新的货单进门',present:true},{name:'不存在的人',present:true}]})};
 T.actorApplyStory(chat,last,T.actorSplitTracker(updates,projected));
 const items=[];T.actorRefresh(chat,w,last,items);assert.equal(items.length,1);assert.match(items[0].text,/新的货单/);
 T.actorApplyStory(chat,last,{clocks:{storm:{5:1}}});T.actorApplyStory(chat,last,{entities:[],clocks:{}});
 assert.equal(last.clockStory.storm[5],1);
});
t('NPC ticks honor four-turn cadence and do not retry the same recorded turn',()=>{
 const {T,w,chat}=env(),e=w.entities[0];
 for(let n=1;n<=8;n++){
  chat.messages.push({id:'u'+n,role:'user'},{id:'a'+n,role:'assistant'});
  const end=chat.messages.length-1,due=T.actorDue(e,chat,end,{},{});
  assert.equal(due,n===4||n===8);
  if(due){chat.messages[end].entityTicks=[e.id];assert.equal(T.actorDue(e,chat,end,{},{}),false)}
 }
});
t('clock contributions use all five rule kinds and skip greeting advancement',()=>{
 const {T,w,chat}=env(),clock=w.clocks[0],chosen=[{result:{id:'weather',value:'雨'}},{result:{id:'integer',value:15}}];
 assert.equal(T.actorClockContributions(clock,chat,0,chosen,{power:'故障'}).length,0);
 chat.messages.push({id:'u1',role:'user'},{id:'a1',role:'assistant',trackerSnapshot:{values:{clock:'09:10',location:'灯塔'}},clockStory:{storm:{5:1}}});
 let rows=T.actorClockContributions(clock,chat,2,chosen,{power:'故障'});
 assert.deepEqual(io(rows.map(r=>r.by)),['dice','dice','state','story']);assert.equal(rows.reduce((s,r)=>s+r.step,0),4);
 chat.messages[2].clocks=[T.Actors.advance(clock,{filled:0},rows,1)];
 chat.messages.push({id:'u2',role:'user'},{id:'a2',role:'assistant',trackerSnapshot:{values:{clock:'09:20',location:'灯塔'}},clockStory:{storm:{5:1}}});
 rows=T.actorClockContributions(clock,chat,4,chosen,{power:'故障'});
 assert.deepEqual(io(rows.map(r=>r.by)),['turns','storyTime','dice','dice','state','story']);assert.equal(rows.reduce((s,r)=>s+r.step,0),6);
});
t('clock state actions precede manual writes in replay and do not require pending consumption',()=>{
 const {T,w}=env();
 const messages=[{role:'user'},{role:'assistant',diceStory:{weather:'晴'},clocks:[{id:'storm',full:true,actions:{writeState:{weather:'暴风雨',unknown:'ignored'}}}],diceManual:{weather:'雾'}}];
 assert.deepEqual(io(T.Dice.replay(w,messages).weather),{value:'雾',source:'manual',round:1});
 delete messages[1].diceManual;
 assert.deepEqual(io(T.Dice.replay(w,messages).weather),{value:'暴风雨',source:'clock',round:1});
 assert.equal(T.Dice.replay(w,messages).unknown,undefined);
});
t('manual UI helper retains the arrival in both pending and replayable outputs',async()=>{
 const {T,chat}=env();await T.actorSurface(chat,'harbormaster');
 assert.equal(chat.pending.items.length,1);assert.equal(chat.messages[0].actorOutputs.length,1);
 assert.equal(chat.messages[0].entities.at(-1).source,'manual');
 await T.actorSurface(chat,'harbormaster');assert.equal(chat.pending.items.length,1);
});

t('retry checkpoint removes prior full effects before projection and restores on failure',()=>{
 const {T,w,chat,fields}=env(),m=chat.messages[0];
 m.entities=[{id:'harbormaster',source:'story',forced:true,present:true}];
 m.clocks=[{id:'storm',before:11,after:0,full:true,contributions:[{index:5,by:'story',step:1}],actions:{writeState:{weather:'暴风雨'}}}];
 m.clockStory={storm:{5:1}};m.diceStory={power:'故障'};m.actorSettled=true;m.actorStageTicket='old';
 m.actorOutputs=[{id:'entity:harbormaster',entityId:'harbormaster',kind:'entity',text:'进入'}];
 m.actorRolls=[{id:'weather',kind:'weighted',value:'雨',status:'ready'}];
 chat.pending={afterMessageId:m.id,items:[...io(m.actorRolls),...io(m.actorOutputs)],entityWork:[{ticket:'old',messageId:m.id,ids:['harbormaster']}],status:'ready'};
 const before=io(m),pending=io(chat.pending),checkpoint=T.actorPrepareRetry(chat,m);
 assert.equal(T.actorCurrent(chat,w).entities.harbormaster.present,false);
 assert.doesNotMatch(JSON.stringify(T.actorTrackerFields(chat,{fields},[])),/港务长|货单/);
 assert.equal(m.actorStageTicket,undefined);assert.equal(chat.pending.entityWork.length,0);assert.equal(T.actorCurrent(chat,w).clocks.storm.filled,0);
 m.trackerSnapshot.status='failed';
 assert.equal(T.actorFinishRetry(chat,m,checkpoint,false),null);
 const after=io(m);delete before.trackerSnapshot.status;delete after.trackerSnapshot.status;
 assert.deepEqual(after,before);assert.deepEqual(io(chat.pending),pending);assert.equal(m.trackerSnapshot.status,'failed');
});
t('successful retry reuses rolls, adopts completed old dice text and restores only still-backstage ticks',()=>{
 const {T,w,chat}=env(),m=chat.messages[0];
 m.entities=[{id:'harbormaster',source:'tick',status:'检查旧货单',location:'港口'}];
 m.actorRolls=[{id:'weather',kind:'weighted',value:'雨',ticket:'old',status:'writing'}];
 chat.pending={afterMessageId:m.id,items:io(m.actorRolls),status:'writing'};
 const checkpoint=T.actorPrepareRetry(chat,m);
 chat.pending.items[0]={...chat.pending.items[0],status:'ready',text:'海上有雨'};
 m.clockStory={storm:{5:2}};
 const reused=T.actorFinishRetry(chat,m,checkpoint,true);
 assert.equal(reused[0].status,'ready');assert.equal(reused[0].text,'海上有雨');assert.equal(T.actorCurrent(chat,w).entities.harbormaster.status,'检查旧货单');
 assert.equal(m.clockStory.storm[5],2);assert.equal(m.actorSettled,undefined);
 const next=T.actorPrepareRetry(chat,m);
 m.entities=[{id:'harbormaster',source:'story',status:'来到灯塔',location:'灯塔',forced:true}];
 T.actorFinishRetry(chat,m,next,true);
 assert.equal(m.entities.some(e=>e.source==='tick'),false);assert.equal(T.actorCurrent(chat,w).entities.harbormaster.status,'来到灯塔');
});
t('retry keeps a manual arrival and its pending entrance',()=>{
 const {T,w,chat}=env(),m=chat.messages[0],items=[];
 T.actorForce(chat,w,m,'harbormaster',items,undefined,undefined,'manual');
 m.actorOutputs=io(items);m.actorSettled=true;
 chat.pending={afterMessageId:m.id,items:io(items),status:'ready'};
 const checkpoint=T.actorPrepareRetry(chat,m);
 assert.equal(T.actorCurrent(chat,w).entities.harbormaster.present,true);
 m.entities.push({id:'harbormaster',source:'story',forced:false,location:'镇上'});
 T.actorFinishRetry(chat,m,checkpoint,true);
 assert.equal(T.actorCurrent(chat,w).entities.harbormaster.present,true);
 assert.equal(chat.pending.items.filter(i=>i.entityId==='harbormaster').length,1);
 assert.equal(m.actorOutputs[0].entityId,'harbormaster');
});
