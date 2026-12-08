/* O8：拒答、空正文、输出额度用完时的提示和消息状态。
 * 三种情况各一组：拒答、空正文、finishReason 是 length 且正文为空；另加 length 且有正文时行为不变的对照。
 * 只用 Lina 合成卡和假 key；fetch、DOM、IndexedDB 都是测试替身，模型回复全部是离线合成文本。不代替浏览器验收。
 */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createEnv,HTML}=require('./app-harness.cjs');
const plain=value=>JSON.parse(JSON.stringify(value));

const HINT='可能的原因：服务商的内容过滤；思考型模型把输出额度用完了；中转服务异常。可以再点继续或重试，把设置里的“正文输出预算”调高，或者换一个模型或服务商。';
const OFF='模型没有给出可用正文，这次没有重试。可以在设置里打开“拒答后含蓄重试”。';
const STILL='模型仍无法继续这个场景，已停止自动重试。你可以改成更含蓄的描述、跳过这一幕，或在设置里换模型。';
const ONE_SHOT='指定的模型没有返回可用回复，已停止这次重写。重写要求和模型选择已保留。';
const LENGTH_EMPTY='模型的输出额度在写正文之前就用完了（常见于思考型模型）。这次没有得到回复。可以把设置里的“正文输出预算”调高，或者换一个模型，再重试。';
const TRUNCATED='回复被截断了，点消息下方“继续生成”接着写。';
const SOFTEN_TOAST='模型没有给出可用正文，正在尝试一次更含蓄的续写。';
const REFUSAL_EN="I'm sorry, but I can't help with that request.";

const chatCalls=env=>env.calls.filter(call=>call.kind==='chat');
const stored=env=>plain([...env.db.maps.chats.values()].find(chat=>chat.id===env.api.chat.id));
const replies=chat=>chat.messages.filter(m=>m.role==='assistant'&&m.kind!=='greeting');
function noConsecutiveUsers(messages){for(let i=1;i<messages.length;i++)assert.ok(!(messages[i].role==='user'&&messages[i-1].role==='user'),'consecutive user messages at '+i);}
async function app(settings={}){
 const env=await createEnv({trackerEnabled:false,settings:{refusalRetry:'off',...settings}});
 await env.send('先打个招呼');
 env.calls.length=0;env.errors.length=0;env.toasts.length=0;
 return env;
}
// 这次发送没有得到回复：用户那条留在对话里并标成“没有得到回复”，没有新的助手消息，标记已保存。
function assertNoReply(env,text,before){
 const chat=env.api.chat,last=chat.messages.at(-1);
 assert.equal(last.role,'user');assert.equal(last.content,text);
 assert.equal(last.undelivered,true);assert.equal(last.undeliveredKind,'noreply');
 assert.equal(replies(chat).length,before,'no assistant message is added');
 const saved=stored(env).messages.at(-1);
 assert.equal(saved.role,'user');assert.equal(saved.undelivered,true);assert.equal(saved.undeliveredKind,'noreply');
 assert.equal(env.api.loading,false);
}
// 之后正常发一条：没送达的那条不进请求，请求里没有连续的 user。
async function assertNextSendIsClean(env,parked){
 await env.send('接下来正常的一条');
 const request=chatCalls(env).at(-1);
 noConsecutiveUsers(request.payload.messages);
 assert.ok(!JSON.stringify(request.payload.messages).includes(parked),'the parked message is not sent');
 assert.equal(env.api.chat.messages.at(-1).role,'assistant');
 assert.ok(!JSON.stringify(plain(env.api.chat.messages)).includes('undelivered'));
 assert.deepEqual(plain(env.api.chat.undelivered.map(row=>[row.content,row.kind])),[[parked,'noreply']]);
}

test('提示文字写在成品里：原来的句子不变，后面补一行原因和做法',()=>{
 for(const text of [HINT,OFF,STILL,ONE_SHOT,LENGTH_EMPTY,TRUNCATED,'模型没有返回可显示的正文，请重试。'])assert.ok(HTML.includes(text),text);
 // 提示里说的设置项，界面上确实叫这个名字。
 assert.ok(HTML.includes('<span>正文输出预算（tokens）</span><input id="maxTokens"'));
 assert.ok(HTML.includes('拒答后含蓄重试'));
});

test('拒答（不重试）：提示是原句加原因一行；用户那条标成“没有得到回复”，不留助手消息',async()=>{
 const env=await app(),before=replies(env.api.chat).length;
 env.chatResponses.push({text:REFUSAL_EN});
 await env.send('会被拒答的一条');
 assert.equal(chatCalls(env).length,1,'no retry when the setting is off');
 assert.equal(env.errors.length,1);assert.equal(env.errors[0].code,'REFUSAL');
 assert.equal(env.errors[0].message,OFF+'\n'+HINT);
 assert.ok(env.errors[0].message.startsWith(OFF),'the existing sentence is unchanged');
 assert.ok(!env.toasts.includes(TRUNCATED));
 assertNoReply(env,'会被拒答的一条',before);
 await assertNextSendIsClean(env,'会被拒答的一条');
});

test('拒答（接口标明 content_filter）：同一条提示和同一个状态',async()=>{
 const env=await app(),before=replies(env.api.chat).length;
 env.chatResponses.push({text:'',finishReason:'content_filter'});
 await env.send('被过滤的一条');
 assert.equal(env.errors.length,1);assert.equal(env.errors[0].code,'REFUSAL');assert.equal(env.errors[0].message,OFF+'\n'+HINT);
 assertNoReply(env,'被过滤的一条',before);
});

test('拒答（自动重试后仍然拒答）：提示是原句加原因一行，状态相同',async()=>{
 const env=await app({refusalRetry:'auto'}),before=replies(env.api.chat).length;
 env.chatResponses.push({text:REFUSAL_EN},{text:REFUSAL_EN});
 await env.send('两次都被拒答的一条');
 assert.equal(chatCalls(env).length,2,'one softer retry');
 assert.ok(env.toasts.includes(SOFTEN_TOAST));
 assert.equal(env.errors.length,1);assert.equal(env.errors[0].code,'REFUSAL');
 assert.equal(env.errors[0].message,STILL+'\n'+HINT);
 assertNoReply(env,'两次都被拒答的一条',before);
});

test('换模型重写被拒答或没有正文：提示是原句加原因一行；不重试，原回复和状态不变',async()=>{
 for(const [label,response] of [['拒答',{text:REFUSAL_EN}],['空正文',{text:''}],['接口标明拒答',{text:'合成的拒答正文。',refusal:'Synthetic refusal.'}]]){
  for(const refusalRetry of ['off','auto']){
   const env=await app({refusalRetry}),initial=plain(env.api.chat.messages);
   env.chatResponses.push(response,{text:'不应该被请求。'});
   await env.api.reroll('合成的重写要求。',false,undefined,'lina-synthetic-target');
   const where=label+' / '+refusalRetry;
   assert.equal(chatCalls(env).length,1,where+': the one-shot rewrite stops before any softer retry');
   assert.equal(env.errors.length,1,where);assert.equal(env.errors[0].code,'REFUSAL');
   assert.equal(env.errors[0].message,ONE_SHOT+'\n'+HINT,where);
   assert.ok(!env.toasts.includes(SOFTEN_TOAST));
   assert.deepEqual(plain(env.api.chat.messages),initial,where+': the original reply is kept');
   assert.ok(!JSON.stringify(stored(env)).includes('undelivered'));
   assert.equal(env.api.loading,false);
  }
 }
});

test('空正文（正常结束但没有字）：提示是原句加原因一行；用户那条标成“没有得到回复”',async()=>{
 const env=await app(),before=replies(env.api.chat).length;
 env.chatResponses.push({text:''});
 await env.send('没有正文的一条');
 assert.equal(chatCalls(env).length,1);
 assert.equal(env.errors.length,1);assert.equal(env.errors[0].code,'REFUSAL');
 assert.equal(env.errors[0].message,OFF+'\n'+HINT);
 assertNoReply(env,'没有正文的一条',before);
 await assertNextSendIsClean(env,'没有正文的一条');
});

test('空正文（只有隐藏块，没有可显示的字）：同样按没有正文处理',async()=>{
 const env=await app(),before=replies(env.api.chat).length;
 env.chatResponses.push({text:'<div hidden>合成的隐藏文字</div>'});
 await env.send('只有隐藏块的一条');
 assert.equal(env.errors.length,1);assert.equal(env.errors[0].message,OFF+'\n'+HINT);
 assertNoReply(env,'只有隐藏块的一条',before);
});

test('length 且正文为空：明确提示额度用完；不留空的截断回复，按“没有得到回复”处理；不触发含蓄重试',async()=>{
 for(const refusalRetry of ['off','auto','ask']){
  const env=await app({refusalRetry}),before=replies(env.api.chat).length;
  env.chatResponses.push({text:'',finishReason:'length'});
  await env.send('额度用完的一条');
  assert.equal(chatCalls(env).length,1,refusalRetry+': a used-up budget is not treated as a refusal, so no softer retry');
  assert.equal(env.errors.length,1,refusalRetry);
  assert.equal(env.errors[0].message,LENGTH_EMPTY);assert.equal(env.errors[0].code,'APP_ERROR');
  assert.ok(!env.toasts.includes(TRUNCATED),'no "truncated" toast for a reply with no body');
  assert.ok(!env.toasts.includes(SOFTEN_TOAST));
  assertNoReply(env,'额度用完的一条',before);
  assert.ok(!env.api.chat.messages.some(m=>m.role==='assistant'&&!String(m.content||'').trim()),'no empty assistant message');
  assert.ok(!stored(env).messages.some(m=>m.role==='assistant'&&!String(m.content||'').trim()),'none saved either');
  await assertNextSendIsClean(env,'额度用完的一条');
 }
});

test('length 且正文为空（思考文字已经收到）：思考文字不单独存成一条回复',async()=>{
 const env=await app(),before=replies(env.api.chat).length;
 const prior=env.context.fetch;let served=0;
 // 合成一条“只有思考、没有正文、额度用完”的接口回复。
 env.context.fetch=async(url,opts)=>{
  const payload=JSON.parse(opts.body);
  if(String(payload.messages[0]?.content||'').startsWith('You update an external fictional state tracker.'))return prior(url,opts);
  served++;
  return new Response(JSON.stringify({id:'mock-thinking',object:'chat.completion',model:payload.model,choices:[{index:0,message:{role:'assistant',content:'',reasoning_content:'合成的思考文字，还没写到正文。'},finish_reason:'length'}],usage:{prompt_tokens:100,completion_tokens:4096,total_tokens:4196}}),{status:200,headers:{'content-type':'application/json'}});
 };
 await env.send('思考把额度用完的一条');
 env.context.fetch=prior;
 assert.equal(served,1);
 assert.equal(env.errors.length,1);assert.equal(env.errors[0].message,LENGTH_EMPTY);
 assertNoReply(env,'思考把额度用完的一条',before);
 assert.ok(!JSON.stringify(plain(env.api.chat.messages)).includes('合成的思考文字'),'the reasoning is not kept as a partial reply');
 assert.ok(!JSON.stringify(stored(env)).includes('合成的思考文字'));
});

test('length 且正文为空（只有没写完的隐藏块）：同样按额度用完处理',async()=>{
 const env=await app(),before=replies(env.api.chat).length;
 env.chatResponses.push({text:'<div hidden>合成的隐藏文字，还没写完',finishReason:'length'});
 await env.send('隐藏块里把额度用完的一条');
 assert.equal(env.errors.length,1);assert.equal(env.errors[0].message,LENGTH_EMPTY);
 assertNoReply(env,'隐藏块里把额度用完的一条',before);
 assert.ok(!JSON.stringify(stored(env)).includes('合成的隐藏文字'));
});

test('length 且正文为空（空输入“继续”）：自动写入的那条回滚，提示照常给出',async()=>{
 const env=await app(),count=env.api.chat.messages.length,before=plain(env.api.chat.messages);
 env.chatResponses.push({text:'',finishReason:'length'});
 await env.send('');
 assert.equal(chatCalls(env).length,1);
 assert.equal(env.errors.length,1);assert.equal(env.errors[0].message,LENGTH_EMPTY);
 assert.equal(env.api.chat.messages.length,count,'the automatic turn is rolled back');
 assert.deepEqual(plain(env.api.chat.messages),before);
 assert.ok(!JSON.stringify(stored(env)).includes('undelivered'));
 assert.equal(env.api.loading,false);
});

test('length 且有正文：行为不变——保存为截断的回复，可以继续生成',async()=>{
 const env=await app(),before=replies(env.api.chat).length;
 env.chatResponses.push({text:'Lina 把灯塔的门推开了一半。',finishReason:'length'});
 await env.send('写到一半会截断的一条');
 assert.equal(env.errors.length,0);
 assert.ok(env.toasts.includes(TRUNCATED));
 let chat=env.api.chat,reply=chat.messages.at(-1);
 assert.equal(replies(chat).length,before+1);
 assert.equal(reply.role,'assistant');assert.equal(reply.content,'Lina 把灯塔的门推开了一半。');
 assert.equal(reply.finishReason,'length');assert.equal(reply.partial,true);
 assert.ok(!('undelivered' in chat.messages.at(-2)));
 assert.ok(!JSON.stringify(stored(env)).includes('undelivered'));
 const id=reply.id;
 // 继续生成：接在同一条消息后面。
 env.chatResponses.push({text:'海风一下子灌了进来。'});
 await env.api.generate('continue');
 chat=env.api.chat;reply=chat.messages.at(-1);
 assert.equal(env.errors.length,0);
 assert.equal(replies(chat).length,before+1);assert.equal(reply.id,id);
 assert.ok(reply.content.includes('Lina 把灯塔的门推开了一半。')&&reply.content.includes('海风一下子灌了进来。'));
 assert.equal(reply.partial,false);
});

test('继续生成时又碰到 length 且这次没有新字：原来的正文还在，行为不变',async()=>{
 const env=await app(),before=replies(env.api.chat).length;
 env.chatResponses.push({text:'Lina 把灯塔的门推开了一半。',finishReason:'length'});
 await env.send('写到一半会截断的一条');
 env.chatResponses.push({text:'',finishReason:'length'});
 await env.api.generate('continue');
 const chat=env.api.chat,reply=chat.messages.at(-1);
 assert.equal(env.errors.length,0);
 assert.equal(replies(chat).length,before+1);
 assert.equal(reply.content,'Lina 把灯塔的门推开了一半。');assert.equal(reply.partial,true);assert.equal(reply.finishReason,'length');
});
