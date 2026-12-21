'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createEnv,normalized,HTML,HTML_PATH,ROOT}=require('./app-harness.cjs');
const {assertRequest}=require('./usage-assertions.cjs');
const results=[];
async function test(name,fn){try{await fn();results.push({name,pass:true});}catch(error){results.push({name,pass:false,error:error.stack});}}
const numericObject=value=>{assert.ok(value&&typeof value==='object'&&!Array.isArray(value));assert.ok(Object.values(value).every(v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0),'usage contains nonnumeric metadata: '+JSON.stringify(value));};
const deepseek=(prompt=1000,hit=900,out=100)=>({prompt_tokens:prompt,completion_tokens:out,prompt_cache_hit_tokens:hit,prompt_cache_miss_tokens:prompt-hit});
async function main(){
 await test('Actual generate saves numeric-only DeepSeek message usage and backup roundtrip',async()=>{
  const e=await createEnv({trackerEnabled:false});e.chatResponses.push({text:'A brief test reply.',usage:{...deepseek(),cost:1,request:{content:'must not be copied'},label:'unknown metadata'}});
  await e.send('test');const m=e.lastReply();numericObject(m.usage);m.usageRequests.forEach(assertRequest);assert.equal(m.usage.prompt_cache_hit_tokens,900);assert.equal(m.usage.request_count,1);
  const row=e.api.originalUI.messageNode(m);assert.match(row.querySelector('.message-usage').textContent,/缓存命中 900 · 90%/);
  const all=await e.api.fullBackup(),copy=all.chats.find(c=>c.id===e.api.chat.id).messages.find(x=>x.id===m.id);assert.deepEqual(normalized(copy.usageRequests),[{...deepseek(),kind:'chat',provider:'custom',model:'chat-test',cost:1}]);assert.doesNotMatch(JSON.stringify(copy.usage),/cost|must not|label/);
 });
 await test('Actual generate displays official OpenRouter hit fields and current conversation average',async()=>{
  const e=await createEnv({trackerEnabled:false,usageMode:'openrouter'});await e.send('test');const m=e.lastReply();assert.equal(m.usage.prompt_cache_hit_tokens,850);assert.equal(m.usage.prompt_cache_miss_tokens,150);
  e.api.originalUI.renderMemory();assert.match(e.ui.cacheStats.textContent,/85%/);assert.match(e.ui.cacheStats.textContent,/1\/1/);
 });
 await test('Actual generate without cache fields keeps unknown distinct from zero hits',async()=>{
  const e=await createEnv({trackerEnabled:false,usageMode:'none'});await e.send('test');const m=e.lastReply();assert.equal(m.usage.cache_reported_count,0);assert.equal(m.usage.prompt_cache_hit_tokens,undefined);assert.match(e.api.originalUI.messageNode(m).querySelector('.message-usage').textContent,/接口未返回缓存数据/);
 });
 await test('Actual fallback aggregates both returned usages without preserving rejected text',async()=>{
  const e=await createEnv({trackerEnabled:false});e.chatResponses.push({text:'',refusal:'No usable response.',usage:deepseek(1000,800,20)},{text:'A useful test reply.',usage:deepseek(1100,900,80)});await e.send('test');const m=e.lastReply();assert.equal(m.content,'A useful test reply.');assert.equal(m.usage.request_count,2);assert.equal(m.usage.prompt_tokens,2100);assert.equal(m.usage.prompt_cache_hit_tokens,1700);assert.equal(m.usage.completion_tokens,100);assert.equal(m.usageRequests.length,2);
 });
 await test('Actual automatic continuation aggregates both requests on the same reply',async()=>{
  const e=await createEnv({trackerEnabled:false,settings:{autoContinue:true,minReplyTokens:1000}});e.chatResponses.push({text:'First test paragraph.',usage:deepseek(1000,800,20)},{text:'Second test paragraph with new details.',usage:deepseek(1200,1000,40)});await e.send('test');const m=e.lastReply();assert.equal(e.calls.filter(c=>c.kind==='chat').length,2);assert.equal(m.usage.request_count,2);assert.equal(m.usage.prompt_tokens,2200);assert.match(m.content,/First test paragraph/);assert.match(m.content,/Second test paragraph/);
 });
 await test('Failed automatic continuation retains original text and counts unknown failed request',async()=>{
  const e=await createEnv({trackerEnabled:false,settings:{autoContinue:true,minReplyTokens:1000}});e.chatResponses.push({text:'First test paragraph.',usage:deepseek(1000,800,20)},{status:503});await e.send('test');const m=e.lastReply();assert.equal(m.content,'First test paragraph.');assert.equal(m.usage.request_count,2);assert.equal(m.usage.cache_reported_count,1);assert.match(e.api.originalUI.messageNode(m).querySelector('.message-usage').textContent,/部分接口未返回缓存数据/);
 });
 await test('Manual continuation preserves prior usage; reroll starts a fresh reply ledger',async()=>{
  const e=await createEnv({trackerEnabled:false});e.chatResponses.push({text:'First paragraph.',usage:deepseek(1000,800,20)});await e.send('test');const id=e.lastReply().id;e.chatResponses.push({text:'Continued paragraph.',usage:deepseek(1200,1000,40)});await e.api.generate('continue');assert.equal(e.lastReply().id,id);assert.equal(e.lastReply().usage.request_count,2);assert.equal(e.lastReply().usage.prompt_tokens,2200);
  e.chatResponses.push({text:'Replacement paragraph.',usage:deepseek(1300,1000,50)});await e.api.reroll();assert.notEqual(e.lastReply().id,id);assert.equal(e.lastReply().usage.request_count,1);assert.equal(e.lastReply().usage.prompt_tokens,1300);
 });
 await test('Actual stream interruption saves received body with normalized usage',async()=>{
  const e=await createEnv({trackerEnabled:false});e.context.fetch=async()=>new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:'Received partial body.'}}],usage:{...deepseek(1000,800,20),request:'never-store'}})+'\n\ndata: broken\n\n',{headers:{'content-type':'text/event-stream'}});
  await e.send('test');const m=e.lastReply();assert.equal(m.content,'Received partial body.');assert.equal(m.partial,true);assert.equal(m.usage.prompt_tokens,1000);assert.equal(m.usage.prompt_cache_hit_tokens,800);numericObject(m.usage);m.usageRequests.forEach(assertRequest);
 });
 await test('No-text manual continuation failure preserves original body and retains both returned attempt usages',async()=>{
  const e=await createEnv({trackerEnabled:false});await e.send('test');const before=normalized(e.lastReply());
  e.chatResponses.push({text:'',refusal:'Unavailable.',usage:deepseek(1100,900,10)},{text:'',refusal:'Still unavailable.',usage:deepseek(1200,1000,15)});
  await e.api.generate('continue');const m=e.lastReply();assert.equal(m.id,before.id);assert.equal(m.content,before.content);assert.equal(m.usage.request_count,3);assert.equal(m.usage.prompt_tokens,3300);assert.equal(m.usage.prompt_cache_hit_tokens,2800);assert.equal(m.usage.completion_tokens,125);m.usageRequests.forEach(assertRequest);assert.equal(e.errors.at(-1).code,'REFUSAL');
 });
 await test('No-text network failure during continuation keeps an unknown request, not a false cache percentage',async()=>{
  const e=await createEnv({trackerEnabled:false});await e.send('test');const before=normalized(e.lastReply());e.chatResponses.push({throw:'Injected network error'});await e.api.generate('continue');const m=e.lastReply();assert.equal(m.content,before.content);assert.equal(m.id,before.id);assert.equal(m.usage.request_count,2);assert.equal(m.usage.cache_reported_count,1);assert.match(e.api.originalUI.messageNode(m).querySelector('.message-usage').textContent,/部分接口未返回缓存数据/);
 });
 await test('Actual summary compression records both requests in current details and saved checkpoint',async()=>{
  const e=await createEnv({trackerEnabled:false,settings:{autoMemoryMaxChars:500}});await e.send('test');e.summaryResponses.push({text:'x'.repeat(600),usage:deepseek(1000,800,600)},{text:'A concise factual memory.',usage:deepseek(700,500,30)});assert.equal(await e.api.summarizeMemory(e.api.chat,true),true);const memory=e.api.chat.memory;assert.equal(memory.lastUsage.request_count,2);assert.equal(memory.lastUsage.prompt_tokens,1700);assert.equal(memory.lastUsage.completion_tokens,630);assert.equal(memory.history.at(-1).usage.request_count,2);numericObject(memory.lastUsage);memory.lastUsageRequests.forEach(assertRequest);
  e.api.originalUI.renderMemory();assert.match(e.ui.summaryUsage.textContent,/合计 2 次请求/);assert.match(e.ui.summaryUsage.textContent,/缓存命中 1,300/);
 });
 await test('Rejected summary retains old memory while recording returned numeric cache usage',async()=>{
  const e=await createEnv({trackerEnabled:false});await e.send('test');const before=e.api.chat.memory.summary;e.summaryResponses.push({text:'',refusal:'No summary.',usage:{...deepseek(700,600,10),request:'never-store'}});assert.equal(await e.api.summarizeMemory(e.api.chat,true),false);assert.equal(e.api.chat.memory.summary,before);assert.equal(e.api.chat.memory.lastUsage.prompt_cache_hit_tokens,600);numericObject(e.api.chat.memory.lastUsage);e.api.chat.memory.lastUsageRequests.forEach(assertRequest);
 });
 await test('Summary still over limit after compression retains old summary and reports all three paid responses',async()=>{
  const e=await createEnv({trackerEnabled:false,settings:{autoMemoryMaxChars:500}});await e.send('test');e.api.chat.memory.summary='Existing factual summary.';const before=e.api.chat.memory.summary;e.summaryResponses.push({text:'x'.repeat(600),usage:deepseek(1000,800,600)},{text:'y'.repeat(600),usage:deepseek(700,500,600)},{text:'z'.repeat(550),usage:deepseek(650,400,550)});assert.equal(await e.api.summarizeMemory(e.api.chat,true),false);assert.equal(e.api.chat.memory.summary,before);assert.equal(e.api.chat.memory.lastUsage.request_count,3);assert.equal(e.api.chat.memory.lastUsage.prompt_cache_hit_tokens,1700);assert.equal(e.api.chat.memory.history.length,0);numericObject(e.api.chat.memory.lastUsage);e.api.chat.memory.lastUsageRequests.forEach(assertRequest);
 });
 await test('Tracker details keep separate normalized requests, without inflating chat usage',async()=>{
  const e=await createEnv({trackerEnabled:true});await e.send('help test');const u=e.api.chat.messages.findLast(m=>m.role==='user');const attempts=[...u.trackerRound.user.attempts,...u.trackerRound.character.attempts];assert.equal(attempts.length,2);for(const a of attempts){numericObject(a.usage);assert.equal(a.usage.prompt_cache_hit_tokens,900)}assert.equal(e.lastReply().usage.request_count,1);e.api.originalUI.renderTrackerHUD();assert.match(e.ui.trackerDetailsText.textContent,/缓存命中 900/);
 });
 await test('Legacy raw usage stays intact in original records but new continuation writes only numbers',async()=>{
  const e=await createEnv({trackerEnabled:false});await e.send('test');const m=e.lastReply();delete m.usageRequests;m.usage={prompt_tokens:1000,completion_tokens:20,prompt_tokens_details:{cached_tokens:800},legacy_note:'keep original backup metadata'};await e.api.persistChat(e.api.chat);
  const row=e.api.originalUI.messageNode(m);assert.doesNotMatch(row.querySelector('.message-usage').textContent,/legacy_note|original backup/);assert.equal((await e.api.fullBackup()).chats.find(c=>c.id===e.api.chat.id).messages.at(-1).usage.legacy_note,'keep original backup metadata');
  await e.api.generate('continue');const updated=e.lastReply();numericObject(updated.usage);updated.usageRequests.forEach(assertRequest);assert.equal(updated.usage.request_count,2);assert.equal(updated.usage.prompt_cache_hit_tokens,1700);
 });
 const failures=results.filter(r=>!r.pass),report={suite:'v0.8.2 delivered inline lifecycle usage hooks',html_path:HTML_PATH,html_sha256:crypto.createHash('sha256').update(HTML).digest('hex'),checks:results.length,passed:results.length-failures.length,failed:failures.length,realAPI:false,realBrowser:false,results};fs.writeFileSync(path.join(ROOT,'reports/usage-hooks-results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));if(failures.length)process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
