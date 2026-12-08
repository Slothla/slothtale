/* Actual delivered send/reroll/API/Store paths with deterministic transports. */
const assert=require('node:assert/strict');
const {createEnv,normalized}=require('./app-harness.cjs');
let passed=0;
async function test(name,fn){await fn();passed++;console.log('PASS '+name)}
(async()=>{
 await test('One-shot target reaches actual API request, persists model/cost/versions and leaves next turn unchanged',async()=>{
  const e=await createEnv({trackerEnabled:false});await e.send('Lina，合成灯塔日志。');
  const initial=normalized(e.lastReply()),settings=normalized(e.api.settings);
  e.chatResponses.push({text:'Lina 的合成重写。',usage:{prompt_tokens:1200,completion_tokens:40,cost:.123}});
  const outcome=await e.api.reroll('保留 Lina 的语气。',false,undefined,'lina-synthetic-target');
  assert.equal(outcome,'sent');assert.equal(e.calls.at(-1).payload.model,'lina-synthetic-target');
  assert.deepEqual(normalized(e.api.settings),settings);
  const current=e.lastReply();assert.equal(current.model,'lina-synthetic-target');
  assert.equal(current.usageRequests[0].model,'lina-synthetic-target');assert.equal(current.usageRequests[0].cost,.123);
  assert.equal(current.replyVersions.length,2);assert.equal(current.replyVersions[0].id,initial.id);
  assert.equal(current.replyVersions[1].model,'lina-synthetic-target');
  const backup=await e.api.fullBackup(),chat=backup.chats.find(item=>item.id===e.api.chat.id);
  assert.equal(chat.messages.at(-1).replyVersions[1].model,'lina-synthetic-target');
  await e.send('下一轮继续。');assert.equal(e.calls.at(-1).payload.model,'chat-test');
 });
 await test('Selected model network failure has exactly one attempt and restores original reply',async()=>{
  const e=await createEnv({trackerEnabled:false});await e.send('Lina 合成原话。');
  const initial=normalized(e.api.chat.messages),count=e.calls.length;
  e.chatResponses.push({status:503});await e.api.reroll('重写内容必须保留。',false,undefined,'lina-synthetic-missing');
  assert.equal(e.calls.length,count+1);assert.equal(e.calls.at(-1).payload.model,'lina-synthetic-missing');
  assert.deepEqual(normalized(e.api.chat.messages),initial);assert.ok(e.errors.length);
 });
 await test('Selected model refusal does not trigger a softened retry on default or any model',async()=>{
  const e=await createEnv({trackerEnabled:false});await e.send('Lina 合成原话。');
  const initial=normalized(e.api.chat.messages),count=e.calls.length;
  e.chatResponses.push({text:'A nonempty synthetic refusal body must never become a reply version.',refusal:'Synthetic refusal.'});await e.api.reroll('合成重写。',false,undefined,'lina-synthetic-target');
  assert.equal(e.calls.length,count+1);assert.deepEqual(normalized(e.api.chat.messages),initial);
  assert.equal(e.errors.at(-1).code,'REFUSAL');
 });
 await test('Existing ordinary fallback remains active when no one-shot model is selected',async()=>{
  const e=await createEnv({trackerEnabled:false});await e.send('Lina 合成原话。');const count=e.calls.length;
  e.chatResponses.push({text:'',refusal:'Synthetic refusal.'},{text:'Lina 调整后的语句。'});await e.api.reroll();
  assert.equal(e.calls.length,count+2);assert.ok(e.calls.slice(count).every(call=>call.payload.model==='chat-test'));
  assert.equal(e.lastReply().content,'Lina 调整后的语句。');
 });
 await test('Existing API capability logic controls forced reasoning and unsupported sampling on the target',async()=>{
  const e=await createEnv({trackerEnabled:false});
  const result=e.api.API.buildRequest({profile:{id:'openrouter',model:'anthropic/claude-opus-5.5'},settings:{reasoning:'off',temperature:.85,topP:.9,maxTokens:4096},messages:[{role:'user',content:'Lina 合成测试。'}]});
  assert.equal(result.payload.model,'anthropic/claude-opus-5.5');assert.equal(result.payload.temperature,undefined);
  assert.equal(result.payload.reasoning,undefined);assert.ok(result.payload.max_tokens>4096);
  assert.ok(result.warnings.some(warning=>warning.includes('必须使用推理')));
 });
 console.log(JSON.stringify({passed,failed:0,realBrowser:false,realAPI:false}));
})().catch(error=>{console.error(error);process.exit(1)});
