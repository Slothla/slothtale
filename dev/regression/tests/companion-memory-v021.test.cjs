const {atLeast}=require('../../test-version.cjs');
/* Exercise the actual delivered memory functions, not a second implementation. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createEnv}=require('./app-harness.cjs');
const source=process.env.MIZUKI_HTML||path.resolve(__dirname,'../../../release/index.html');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-memory-v021-'));
const injected=path.join(directory,'index.html');
const exported=`
globalThis.MemoryTest={archiveCandidate:RoleEditorsC6.archiveCandidate,emptyCompanionArchive,normalizeCompanionArchive,companionSettings,memoryWeight,companionAge,
 companionOpeningCandidates,expireCompanionOpen,mergeCompanionOpen,toggleCompanionPin,companionOpenPinned,
 getCompanionArchive,changeCompanionArchive,appendCompanionDay,writeCompanionDay,catalogFor,librarianPack,
 prepareCompanionMemory,companionRequestMessages,companionOpeningBlock,recordCompanionAgent,
 emotionBackfillPlan,backfillCompanionEmotion,companionDate,companionCatalogDirectory,
 setCompanionArchiveSetting,setCompanionOpenStatus,setCompanionOpenKind,
 startPhoto,companionArchiveWork,
 setAsk(fn){companionAsk=fn},setSelected(chat,value){librarianResults.set(chat,value)},
 setArchive(chat,value){companionReferences.set(chat,value)},getArchive(chat){return companionReferences.get(chat)},
 setWebResult(data){prepareWebHelper=async()=>({data,records:[],reused:false})},
 setPhotoTest(fail=false){
  state.settings.photo={enabled:true,provider:'wavespeed',model:'wavespeed-ai/z-image/turbo',ratio:'1:1',limit:20,review:false};
  liveKeys.set(photoWaveSecret,'offline-photo-key');renderPhotoUpdate=()=>{};
  writePhotoPrompt=async()=>({prompt:'adult Lina at the lighthouse window',caption:'窗边的照片',usage:[]});
  requestPhotoImage=async()=>{if(fail)throw appError('synthetic image failure');return {data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6YjUAAAAASUVORK5CYII=',thumb:'',mime:'image/png',width:1,height:1,cost:.01}};
 }
};
`;
const html=fs.readFileSync(source,'utf8');
const v023=atLeast(html,'v0.23.0');
assert.equal(html.split('\nstart();').length,2);
fs.writeFileSync(injected,html.replace('\nstart();',exported+'\nstart();'));
let passed=0;
async function check(name,run){await run();passed++;console.log('PASS '+name);}
const plain=value=>JSON.parse(JSON.stringify(value));
(async()=>{
 const env=await createEnv({htmlPath:injected,trackerEnabled:false}),m=env.context.MemoryTest;
 // CET 00:30 is still the previous UTC day. Keep the fixture and VM on one clock.
 const now=Date.parse('2026-12-16T23:30:00Z');
 env.context.Date=class extends Date{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};
 const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
 const at=new Date(now).toISOString(),today=m.companionDate(at,zone);
 await check('manual day revision keeps raw storage isolated and marks linked history stale',async()=>{
  const base=m.emptyCompanionArchive(),date='2026-01-02';
  base.days[date]={date,summary:'Lina before',history:[]};
  base.months['2026-01']={};base.topics.t={points:[{date}]};base.relationship={text:'linked'};
  const op={type:'day',id:date,text:'Lina after',at:'2026-02-01T00:00:00Z'};
  const result=m.archiveCandidate(base,[op]);
  assert.equal(base.days[date].summary,'Lina before');assert.equal(base.relationship.stale,undefined);
  assert.equal(result.days[date].history[0].summary,'Lina before');
  assert.ok(result.months['2026-01'].stale&&result.topics.t.stale&&result.relationship.stale);
  assert.throws(()=>m.archiveCandidate(base,[{...op,text:'   '}]));
  assert.throws(()=>m.archiveCandidate(base,[{...op,id:'2026-01-03'}]));
 });
 await check('legacy normalization retains optional data and defaults emotion off',async()=>{
  const legacy=m.normalizeCompanionArchive({days:{old:{summary:'kept'}},relationship:null});
  assert.equal(legacy.schema,1);assert.equal(legacy.settings.emotion,false);assert.equal(legacy.settings.ownLife,'unset');
  assert.equal(legacy.days.old.summary,'kept');assert.deepEqual(plain(legacy.corrections),{raw:[],rules:[],history:[]});
  assert.equal(m.emptyCompanionArchive().schema,2);
 });
 await check('weight: pins, log frequency, 60-day half-life, emotion switch, recency',async()=>{
  const a=m.emptyCompanionArchive(),item={id:'day:2026-01-01',date:'2026-01-01',emotion:5};
  a.hits[item.id]={n:7,last:'2026-01-01'};
  const first=m.memoryWeight(item,a,'2026-01-01')-1;
  const second=m.memoryWeight(item,a,'2026-03-02')-(1-60/365);
  assert.equal(first,3);assert.ok(Math.abs(second-first/2)<1e-12);
  const before=m.memoryWeight(item,a,'2026-01-01');a.hits[item.id].n=8;assert.ok(m.memoryWeight(item,a,'2026-01-01')>before);
  assert.equal(m.memoryWeight({...item,emotion:1},a,'2026-01-01'),m.memoryWeight({...item,emotion:5},a,'2026-01-01'));
  a.settings.emotion=true;assert.ok(m.memoryWeight({...item,emotion:5},a,'2026-01-01')>m.memoryWeight({...item,emotion:1},a,'2026-01-01'));
  a.pins=[item.id];assert.equal(m.memoryWeight(item,a,'2030-01-01'),Infinity);
  assert.equal(m.memoryWeight({id:'day:2020-01-01'},m.emptyCompanionArchive(),'2026-01-01'),0);
 });
 await check('open merge retains identity, deduplicates, closes only existing rows',async()=>{
  const a=m.emptyCompanionArchive();
  m.mergeCompanionOpen(a,[{op:'add',text:'下周二去看牙',kind:'life'},{op:'add',text:'周五前交季度报表',kind:'work'}],'2026-11-28');
  const original=a.open[0].id;m.mergeCompanionOpen(a,[{op:'update',id:original,text:'下周二去看牙。',kind:'life'}],'2026-11-29');
  assert.equal(a.open.length,2);assert.equal(a.open[0].id,original);assert.equal(a.open[0].lastSeen,'2026-11-29');
  m.mergeCompanionOpen(a,[{op:'done',ids:[original,'not-an-id']}],'2026-11-30');
  assert.equal(a.open[0].status,'done');assert.equal(a.open[1].status,'open');
 });
 await check('opening threshold, top two, emotion order, lifetime caps, optional work',async()=>{
  const a=m.emptyCompanionArchive(),now=new Date('2026-12-02T18:00:00Z');
  const chat={companion:{tail:[],language:'zh'},messages:[{role:'assistant',createdAt:'2026-12-02T12:00:00Z'},{role:'user',createdAt:now.toISOString()}]};
  m.mergeCompanionOpen(a,[{op:'add',text:'生活事项一',kind:'life'},{op:'add',text:'生活事项二',kind:'life'},{op:'add',text:'生活事项三',kind:'life'},{op:'add',text:'工作事项四',kind:'work'}],'2026-12-01');
  assert.equal(m.companionOpeningCandidates(chat,a,now).length,2);assert.ok(m.companionOpeningCandidates(chat,a,now).every(row=>row.kind==='life'));
  assert.equal(m.companionOpeningCandidates(chat,a,new Date('2026-12-02T17:59:59Z')).length,0);
  a.open[0].shown=3;assert.ok(m.companionOpeningCandidates(chat,a,now).every(row=>row.id!==a.open[0].id));
  a.settings.workOpening=true;a.pins=['open:'+a.open[3].id];
  assert.equal(m.companionOpeningCandidates(chat,a,now)[0].id,a.open[3].id);
  a.open[3].shown=1;assert.ok(m.companionOpeningCandidates(chat,a,now).every(row=>row.id!==a.open[3].id));
  a.open[1].source='day:2026-11-30';a.days['2026-11-30']={emotion:5};a.settings.emotion=true;
  assert.equal(m.companionOpeningCandidates(chat,a,now)[0].id,a.open[1].id);
 });
 await check('expiry is strictly after 21/5 days and respects open/day pins',async()=>{
  const a=m.emptyCompanionArchive();m.mergeCompanionOpen(a,[{op:'add',text:'看牙',kind:'life'},{op:'add',text:'报表',kind:'work'},{op:'add',text:'钉住生活',kind:'life'}],'2026-11-01');
  a.pins=['open:'+a.open[2].id];m.expireCompanionOpen(a,'2026-11-06');assert.equal(a.open[1].status,'open');
  m.expireCompanionOpen(a,'2026-11-07');assert.equal(a.open[1].status,'dropped');assert.equal(a.open[0].status,'open');
  m.expireCompanionOpen(a,'2026-11-22');assert.equal(a.open[0].status,'open');
  m.expireCompanionOpen(a,'2026-11-23');assert.equal(a.open[0].status,'dropped');assert.equal(a.open[2].status,'open');
  const b=m.emptyCompanionArchive();m.mergeCompanionOpen(b,[{op:'add',text:'很早的事',kind:'work'}],'2020-01-01');b.pins=['day:2020-01-01'];m.expireCompanionOpen(b,today);assert.equal(b.open[0].status,'open');
 });
 await check('unique archive writer stamps writes, preserves remote time and atomically saves chat',async()=>{
  await m.changeCompanionArchive('lina',a=>{a.relationship={text:'Shared test relationship'};});
  let a=await m.getCompanionArchive('lina');const first=a.updatedAt;
  await m.changeCompanionArchive('lina',a=>{a.settings.emotion=true;},env.api.chat);
  a=await m.getCompanionArchive('lina');assert.ok(a.updatedAt>first);assert.equal(a.schema,2);
  await m.changeCompanionArchive('lina',a=>{a.settings.emotion=false;},undefined,{remote:true,updatedAt:''});
  assert.equal((await m.getCompanionArchive('lina')).updatedAt,'');
 });
 await check('pin cap is 30 and unpin remains possible',async()=>{
  await m.changeCompanionArchive('pin-test',a=>{a.pins=Array.from({length:30},(_,i)=>'topic:'+i);});
  await assert.rejects(m.toggleCompanionPin('pin-test','topic:overflow'),/30/);
  assert.equal(await m.toggleCompanionPin('pin-test','topic:0'),false);assert.equal(await m.toggleCompanionPin('pin-test','topic:new'),true);
 });
 await check('catalog retains lore/chapters order, weights memory and marks pins/frequent',async()=>{
  const a=m.emptyCompanionArchive(),chat={messages:[],chapters:[],companion:{tail:[],language:'zh'}};
  a.days={'2020-01-01':{date:'2020-01-01',summary:'很早的记忆',quotes:[],tags:[]},[today]:{date:today,summary:'今天的记忆',quotes:[],tags:[],agentLog:[{text:'查了：会下雨'}]}};
  a.pins=['day:2020-01-01'];
  const catalog=m.catalogFor(chat,a,{lore:[{id:'one',title:'Front',content:'Library front',keys:[]} ]});
  assert.equal(catalog[0].id,'lore:one');assert.equal(catalog[1].id,'day:2020-01-01');assert.match(catalog[1].preview,/^\[⭐\]/);assert.match(catalog[2].preview,/^\[常\]/);assert.match(catalog[2].text,/会下雨/);
  const directory=m.companionCatalogDirectory(catalog,500);assert.equal(directory[0].id,'lore:one');
  const packed=m.librarianPack(catalog,45);assert.ok(packed.selected.some(row=>row.id==='day:2020-01-01')||packed.selected.length===1);
 });
 await check('same-call daily extraction, work compression and no work quotes/voice',async()=>{
  const calls=[],a=m.emptyCompanionArchive();a.settings.emotion=true;
  m.mergeCompanionOpen(a,[{op:'add',text:'复诊',kind:'life'}],today);
  a.days[today]={agentLog:[{at,kind:'web',text:'查了：天气要下雨'}]};
  m.setAsk(async(kind,prompt,data)=>{calls.push({kind,prompt,data:plain(data)});return {facts:[{id:'f',text:'改简历',tag:'工作',kind:'event',subject:'user',durable:false,assertion:'stated',change:'new',evidence:{id:'u',text:'一起改简历'}}],
   summaryUnits:[{text:'一起改了简历。\n确定下一步。',factIds:['f']}],quotes:[{id:'u',text:'私密工作原话'}],voice_samples:[{id:'r',text:'任务细节'}],open:[{op:'add',text:'发送简历',factIds:['f']}],emotion:2,emotionNote:'一般的工作日'};});
  const rows=[{id:'u',chatId:'test',role:'user',content:'私密工作原话，一起改简历。',kind:'work',createdAt:at},{id:'r',chatId:'test',role:'assistant',content:'任务细节',kind:'work',createdAt:at}];
  const record=await m.writeCompanionDay(today,rows,undefined,zone,true,a);
  assert.equal(calls.length,1);assert.match(calls[0].prompt,/1 ordinary routine/);assert.match(calls[0].prompt,v023?/只看两人之间发生了什么/:/只看这一天里两人之间/);
  assert.deepEqual(Object.keys(calls[0].data.open[0]).sort(),['awaiting','id','kind','repeat','text']);assert.equal(calls[0].data.agentLog[0].kind,'web');
  assert.equal(record.kind,'work');assert.equal(record.quotes.length,0);assert.equal(record.voice.length,0);assert.ok(!record.summary.includes('\n'));assert.equal(record.emotion,2);
  assert.equal(m.appendCompanionDay({...a,days:{}},record),true);
  const workArchive=m.emptyCompanionArchive();m.appendCompanionDay(workArchive,record);assert.equal(workArchive.open[0].kind,'work');
 });
 await check('daily placeholders and retagging retain factual logs/history without duplicate topics',async()=>{
  const a=m.emptyCompanionArchive();
  a.days[today]={date:today,summary:'',quotes:[],tags:[],refs:[],points:{},history:[],pendingSummary:true,agentLog:[{at:'now',kind:'photo',text:'发了一张照片：海边'}]};
  const record={date:today,summary:'今天在一起聊天。',quotes:[],tags:['日常'],points:{日常:'一起聊天'},refs:[],history:[],kind:'companion'};
  assert.equal(m.appendCompanionDay(a,record),true);assert.equal(a.days[today].agentLog.length,1);assert.equal(a.days[today].pendingSummary,undefined);
  a.days[today].needsKindRefresh=true;m.appendCompanionDay(a,{...record,summary:'一起完成工作',kind:'work'});
  assert.equal(a.days[today].history.length,1);assert.equal(a.days[today].agentLog.length,1);assert.equal(a.topics['tag:日常'].points.length,1);
 });
 await check('backfill uses 20-day summary-only batches, preserves completed work on stop and retries',async()=>{
  await m.changeCompanionArchive('emotion-test',a=>{
   for(let i=1;i<=41;i++){const date='2026-10-'+String(i<=31?i:i-31).padStart(2,'0');const key=i<=31?date:date.replace('-10-','-11-');a.days[key]={date:key,summary:'摘要 '+i,...(v023?{points:{灯塔:'一起和好'}}:{}),quotes:[{text:'DO-NOT-SEND-RAW'}],agentLog:[{text:'DO-NOT-SEND-AGENT'}]};}
  });
  const plan=m.emotionBackfillPlan(await m.getCompanionArchive('emotion-test'));assert.equal(plan.days.length,41);assert.equal(plan.batches,3);assert.match(plan.estimateText,/无法估算|参考费用|按所选模型的单价计费/);
  const calls=[],control=new AbortController();
  m.setAsk(async(kind,prompt,data)=>{calls.push(plain(data));assert.equal(kind,'EMOTION');assert.ok(data.days.length<=20);assert.ok(data.days.every(row=>Object.keys(row).sort().join(',')===(v023?'date,points,summary':'date,summary')));return v023?Object.fromEntries(data.days.map(row=>[row.date,{灯塔:4}])):{days:data.days.map(row=>({date:row.date,score:4,note:'一起和好'}))};});
  await assert.rejects(m.backfillCompanionEmotion('emotion-test',{signal:control.signal,onProgress:p=>{if(p.completed===20)control.abort();}}),{name:'AbortError'});
  assert.equal(Object.values((await m.getCompanionArchive('emotion-test')).days).filter(row=>row.emotion===4).length,20);assert.equal(calls.length,1);
  await m.backfillCompanionEmotion('emotion-test');assert.equal(calls.length,3);assert.equal(calls[2].days.length,1);
  await m.setCompanionArchiveSetting('emotion-test','emotion',false);assert.equal(Object.values((await m.getCompanionArchive('emotion-test')).days).filter(row=>row.emotion===4).length,41);
 });
 await check('prompt preview does not count; actual packing counts hits once/day and work once/lifetime',async()=>{
  const chat=env.api.chat;chat.companion={language:'zh',tail:[],relationship:'',met:'',anniversaries:[]};chat.messages=[{id:'last',role:'assistant',content:'上次的谈话',createdAt:new Date(now-7*3600000).toISOString()},{id:'new',role:'user',content:'我回来了',createdAt:at}];
  await m.changeCompanionArchive('lina',a=>{
   a.open=[];a.days={[today]:{date:today,summary:'一起喝茶。',quotes:[],tags:[]}};a.settings.workOpening=false;
   m.mergeCompanionOpen(a,[{op:'add',text:'明天看牙',kind:'life'},{op:'add',text:'完成报告',kind:'work'}],today);
  });
  await m.prepareCompanionMemory(chat);let a=await m.getCompanionArchive('lina');
  const catalog=m.catalogFor(chat,a,env.api.character),packed=m.librarianPack(catalog,4000);m.setSelected(chat,packed);
  env.api.promptMessages(chat);assert.equal((await m.getCompanionArchive('lina')).open[0].shown,0);
  const messages=await m.companionRequestMessages(chat);assert.ok(messages.some(row=>String(row.content).includes('【可以自然问起的事】')));
  a=await m.getCompanionArchive('lina');assert.equal(a.open[0].shown,1);assert.equal(a.open[1].shown,1);assert.equal(a.hits['day:'+today].n,1);
  await m.companionRequestMessages(chat);a=await m.getCompanionArchive('lina');assert.equal(a.open[0].shown,1);assert.equal(a.open[1].shown,1);assert.equal(a.hits['day:'+today].n,1);
  await m.prepareCompanionMemory(chat);const next=m.catalogFor(chat,await m.getCompanionArchive('lina'),env.api.character);assert.ok(!next.some(row=>row.id==='open:'+a.open[1].id));
  await m.companionRequestMessages(chat);assert.equal((await m.getCompanionArchive('lina')).open[0].shown,1,'same-user reroll must not consume another opening');
  chat.messages.at(-1).id='new-turn';await m.prepareCompanionMemory(chat);await m.companionRequestMessages(chat);
  assert.equal((await m.getCompanionArchive('lina')).open[0].shown,2,'a new user message gets its own accounting');
 });
 await check('agent logs: successful facts, web daily cap, photo prompt cap and summarizable day',async()=>{
  for(let i=0;i<5;i++)await m.recordCompanionAgent('agent-test','web','天气结果 '+i,['example.org'],at,'web-'+i);
  await m.recordCompanionAgent('agent-test','photo','p'.repeat(100),[],at,'photo-1');
  await m.recordCompanionAgent('agent-test','photo','p'.repeat(100),[],at,'photo-1');
  const a=await m.getCompanionArchive('agent-test'),day=a.days[today];
  assert.equal(day.agentLog.filter(row=>row.kind==='web').length,3);assert.equal(day.agentLog.filter(row=>row.kind==='photo').length,1);assert.equal(day.agentLog.at(-1).text,'发了一张照片：'+'p'.repeat(60));assert.equal(day.pendingSummary,true);
 });
 await check('actual generation path logs used web results once across refusal fallback',async()=>{
  const chat=env.api.chat;await env.api.setChat(chat);
  const data={fetchedAt:at,timezone:zone,items:[{title:'Lina 灯塔公告',summary:'灯塔今天从东门进入。',date:today,url:'https://example.test/lina'}]};
  m.setWebResult(data);env.chatResponses.push({refusal:'synthetic refusal',text:''},{text:'Lina 告诉你今天从东门进去。'});
  const before=env.calls.length;await env.api.generate();
  assert.equal(env.calls.length-before,2);assert.equal(env.errors.length,0);
  const logs=(await m.getCompanionArchive('lina')).days[today].agentLog;
  assert.equal(logs.filter(row=>row.kind==='web').length,1);assert.match(logs[0].text,/灯塔今天从东门进入/);
  assert.deepEqual(plain(logs[0].domains),['example.test']);
 });
 await check('actual successful photo pipeline writes an agent fact; failure never does',async()=>{
  const chat=env.api.chat,target={chatId:chat.id,characterId:chat.characterId,messageId:chat.messages.at(-1).id};
  m.setPhotoTest();await m.startPhoto(target,'窗边照片');
  const archive=await m.getCompanionArchive('lina'),logs=archive.days[today].agentLog;
  assert.equal(logs.filter(row=>row.kind==='photo').length,1);assert.match(logs.find(row=>row.kind==='photo').text,/adult Lina at the lighthouse window/);
  assert.equal((await env.store.getChat(chat.id)).messages.at(-1).attachments[0].source,'generated');
  m.setPhotoTest(true);await m.startPhoto(target,'失败照片');
  assert.equal((await m.getCompanionArchive('lina')).days[today].agentLog.filter(row=>row.kind==='photo').length,1);
  assert.match(env.errors.at(-1).message,/synthetic image failure/);
 });
 console.log(JSON.stringify({version:'v0.21.0',passed,failed:0,artifact:source}));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(directory,{recursive:true,force:true}));
