'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createEnv,normalized:norm,HTML,HTML_PATH,ROOT}=require('./app-harness.cjs');
const {assertRequest,typedChat}=require('./usage-assertions.cjs');
const tests=[];
const numbers=u=>u&&Object.values(u).every(v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0);
async function test(name,fn){try{await fn();tests.push({name,status:'passed'});console.log('PASS',name)}catch(e){tests.push({name,status:'failed',error:String(e),stack:e.stack});console.error('FAIL',name,String(e));}}
(async()=>{
for(const [mode,hit,label] of [['deepseek',900,'90%'],['openrouter',850,'85%'],['none',null,'接口未返回缓存数据']])await test(`实际回复 / 菜单 / 保存：${mode} usage`,async()=>{
 const e=await createEnv({usageMode:mode});await e.send('usage scenario');const m=e.lastReply();
 assert.equal(m.usage.prompt_tokens,1000);assert.equal(m.usage.completion_tokens,100);assert.ok(numbers(m.usage));m.usageRequests.forEach(assertRequest);assert.equal(typedChat(m).length,1);assert.deepEqual(norm(m.usageRequests.map(r=>r.kind)),['chat','tracker-user','tracker-character']);
 if(hit!==null){assert.equal(m.usage.prompt_cache_hit_tokens,hit);assert.equal(m.usage.prompt_cache_miss_tokens,1000-hit)}else assert.ok(!Object.hasOwn(m.usage,'prompt_cache_hit_tokens'));
 const menu=e.api.originalUI.messageNode(m).querySelector('.message-usage');assert.ok(menu);assert.ok(menu.textContent.includes(label));assert.ok(menu.textContent.includes('输入 1,000 tokens'));assert.ok(menu.textContent.includes('输出 100'));
 const saved=(await e.store.getChat(e.api.chat.id)).messages.find(x=>x.id===m.id);assert.deepEqual(norm(saved.usageRequests),norm(m.usageRequests));e.api.originalUI.renderMemory();assert.ok(e.ui.cacheStats.textContent.includes(mode==='none'?'接口未返回':label));
});
await test('SSE 最终 usage 块通过真实 API 适配器进入回复菜单与存储',async()=>{
 const e=await createEnv({settings:{streaming:true},usageMode:'openrouter'});e.chatResponses.push({sse:true,text:'Streaming content.'});await e.send('stream');assert.equal(e.lastReply().content,'Streaming content.');assert.equal(e.lastReply().usage.prompt_cache_hit_tokens,850);assert.equal(typedChat(e.lastReply()).length,1);assert.equal(e.errors.length,0);
});
await test('usage 未知字段、内容、金额、嵌套 metadata 不持久化',async()=>{
 const e=await createEnv();e.chatResponses.push({usage:{prompt_tokens:20,completion_tokens:5,prompt_cache_hit_tokens:15,prompt_cache_miss_tokens:5,cost:1.23,secret:'DO_NOT_PERSIST_USAGE',request:{prompt:'DO_NOT_PERSIST_USAGE'}}});await e.send('metadata');assert.ok(numbers(e.lastReply().usage));e.lastReply().usageRequests.forEach(assertRequest);assert.equal(typedChat(e.lastReply())[0].cost,1.23);assert.ok(!JSON.stringify(e.lastReply()).includes('DO_NOT_PERSIST_USAGE'));assert.ok(!Object.hasOwn(e.lastReply().usage,'cost'));
});
await test('fallback 两次请求累加用量，状态请求用量不混入正文',async()=>{
 const e=await createEnv();e.chatResponses.push({text:'',refusal:'blocked',usage:{prompt_tokens:100,completion_tokens:10,prompt_cache_hit_tokens:80}},{text:'Fallback result.',usage:{prompt_tokens:200,completion_tokens:20,prompt_cache_hit_tokens:160}});await e.send('fallback');const m=e.lastReply();assert.equal(m.usage.request_count,2);assert.equal(m.usage.prompt_tokens,300);assert.equal(m.usage.completion_tokens,30);assert.equal(m.usage.prompt_cache_hit_tokens,240);assert.equal(typedChat(m).length,2);assert.ok(e.api.originalUI.messageNode(m).textContent.includes('80%'));
});
await test('autoContinue 和手动 continue 累加各次用量；重写产生全新的请求计数',async()=>{
 const e=await createEnv({settings:{minReplyTokens:1000,autoContinue:true}});e.chatResponses.push({text:'First.'},{text:'Second.'});await e.send('continue');assert.equal(e.lastReply().usage.request_count,2);assert.equal(e.lastReply().usage.prompt_tokens,2000);e.api.settings.autoContinue=false;await e.api.generate('continue');assert.equal(e.lastReply().usage.request_count,3);assert.equal(e.lastReply().usage.prompt_tokens,3000);await e.api.reroll();assert.equal(e.lastReply().usage.request_count,1);assert.equal(e.lastReply().usage.prompt_tokens,1000);
});
await test('部分请求没有缓存字段时明确未知，不把缺失计作零命中或显示虚假总体百分比',async()=>{
 const e=await createEnv({settings:{minReplyTokens:1000,autoContinue:true}});e.chatResponses.push({text:'First.',usage:{prompt_tokens:100,completion_tokens:10,prompt_cache_hit_tokens:90}},{text:'Second.',usage:{prompt_tokens:200,completion_tokens:20}});await e.send('mixed');const text=e.api.originalUI.messageNode(e.lastReply()).querySelector('.message-usage').textContent;assert.ok(text.includes('部分接口未返回缓存数据'));assert.ok(!/\d+%/.test(text));assert.ok(text.includes('1/2'));
});
await test('最近20条回复平均命中率只用有完整数据的回复，不含开场与追踪器请求',async()=>{
 const e=await createEnv({trackerEnabled:false});for(let i=0;i<22;i++){e.usageMode=i<2?'none':i%2?'deepseek':'openrouter';await e.send('sample '+i)}e.api.originalUI.renderMemory();assert.ok(e.ui.cacheStats.textContent.includes('最近 20 次回复'));assert.ok(e.ui.cacheStats.textContent.includes('88%'));assert.ok(e.ui.cacheStats.textContent.includes('20/20'));assert.ok(e.ui.cacheStats.textContent.includes('按每条回复命中率平均'));
});
await test('追踪器详情与自动摘要详情显示真实返回的命中数字，各自保持数字usage',async()=>{
 const e=await createEnv({settings:{contextFloor:2,contextCeiling:3,autoMemoryInterval:'100'}});for(let i=0;i<4;i++)await e.send('usage details '+i);
 const round=e.api.chat.messages.filter(m=>m.role==='user').at(-1).trackerRound;for(const side of ['user','character']){const attempt=round[side].attempts.at(-1);assert.equal(attempt.usage.prompt_cache_hit_tokens,900);assert.ok(numbers(attempt.usage))}
 assert.equal(e.api.chat.memory.lastUsage.prompt_cache_hit_tokens,900);e.api.chat.memory.lastUsageRequests.forEach(assertRequest);e.api.originalUI.renderMemory();assert.ok(e.ui.summaryUsage.textContent.includes('缓存命中 900'));assert.ok(e.ui.summaryUsage.textContent.includes('90%'));
 e.api.originalUI.renderTrackerHUD();assert.ok(e.ui.trackerDetailsText.textContent.includes('缓存命中 900'),'HUD detail must include returned cache count');
});
const report={version:'v0.8.3',suite:'usage UI integration',artifact:HTML_PATH,artifactSHA256:crypto.createHash('sha256').update(HTML).digest('hex'),executedAt:new Date().toISOString(),scope:'Actual inline scripts/API adapter/messageNode/renderMemory/renderTrackerHUD with deterministic DOM and fetch/IDB doubles; not real browser layout or live API.',passed:tests.filter(t=>t.status==='passed').length,failed:tests.filter(t=>t.status==='failed').length,tests};fs.writeFileSync(path.join(ROOT,'reports/usage-ui-integration.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,failed:report.failed}));process.exitCode=report.failed?1:0;
})().catch(e=>{console.error(e);process.exitCode=1});
