// 合成 Lina，假 key。模拟 JSON 与 SSE，经过成品的解析器和生成流程。
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createEnv}=require('./app-harness.cjs');
const key='test-key-not-real';
const input='合成输入不应写入诊断';

async function failure(streaming,packets,refusalRetry='off'){
 const env=await createEnv({trackerEnabled:false,settings:{streaming,refusalRetry}});
 const errors=[];
 env.context.testUI.error=e=>errors.push(e);
 env.context.fetch=async()=>{
  const {message,finish_reason,native_finish_reason,...data}=packets.shift();
  const end={finish_reason,native_finish_reason};
  if(!streaming)return Response.json({...data,choices:[{...end,message}]});
  const chunks=[{model:data.model,provider:data.provider,choices:[{delta:message}]},
   {usage:data.usage,error:data.error,choices:[{delta:{},...end}]}];
  return new Response(chunks.map(c=>'data: '+JSON.stringify(c)+'\n\n').join('')+'data: [DONE]\n\n',
   {headers:{'Content-Type':'text/event-stream'}});
 };
 await env.send(input);
 assert.equal(packets.length,0);
 assert.equal(errors.length,1);
 const e=errors[0];
 assert.notEqual(e.detail,e.message);
 assert.ok(!e.detail.includes(key)&&!e.detail.includes(input)&&!e.detail.includes('Lina Hart'));
 return e;
}

for(const streaming of [false,true]){
 const kind=streaming?'SSE':'JSON';
 test(kind+' 过滤、实际路由、用量、结构化拒绝和脱敏',async()=>{
  const e=await failure(streaming,[{model:'google/synthetic',provider:'Google',finish_reason:'content_filter',
   native_finish_reason:'SAFETY',message:{refusal:'Synthetic refusal '+key},
   usage:{prompt_tokens:12034,completion_tokens:0,completion_tokens_details:{reasoning_tokens:0}}}]);
  assert.equal(e.code,'REFUSAL');
  for(const s of ['结束原因：content_filter（上游：SAFETY）','服务商：Google 模型：google/synthetic','用量：输入 12034 / 输出 0 / 思考 0','Synthetic refusal [Key 已隐藏]'])assert.ok(e.detail.includes(s),e.detail);
 });
 test(kind+' 每次询问空回复，无路由、用量或上游信息时省略',async()=>{
  const e=await failure(streaming,[{finish_reason:'stop',message:{content:''}}],'ask');
  assert.equal(e.code,'REFUSAL');
  assert.equal(e.detail,'结束原因：stop');
 });
 test(kind+' 含蓄重试保留两次原因',async()=>{
  const e=await failure(streaming,[{finish_reason:'stop',message:{}},
   {finish_reason:'content_filter',native_finish_reason:'SAFETY',message:{}}],'auto');
  assert.equal(e.code,'REFUSAL');
  assert.match(e.detail,/结束原因：stop\n含蓄重试：已重试 1 次.*\n结束原因：content_filter（上游：SAFETY）/);
 });
 test(kind+' 短拒绝只截取前 200 字',async()=>{
  const content="I'm sorry, but I can't help with that request."+'字'.repeat(180)+'末尾';
  const e=await failure(streaming,[{finish_reason:'stop',message:{content}}]);
  assert.equal(e.code,'REFUSAL');
  assert.equal(e.detail.split('\n').at(-1),'模型返回的文字（前 200 字）：'+content.slice(0,200));
 });
 test(kind+' 空正文不摘录思考',async()=>{
  const e=await failure(streaming,[{finish_reason:'length',message:{reasoning_content:'合成思考'}}]);
  assert.equal(e.emptyBody,true);
  assert.equal(e.detail,'结束原因：length');
 });
 test(kind+' 接口错误保留实际路由与原因，仍走接口错误流程',async()=>{
  const e=await failure(streaming,[{model:'reported',provider:'Synthetic',finish_reason:'error',
   native_finish_reason:'FAILED',message:{},error:{message:'Synthetic error '+key,code:502}}]);
  assert.equal(e.finishReason,'error');assert.equal(e.nativeFinishReason,'FAILED');
  assert.equal(e.provider,'Synthetic');assert.equal(e.responseModel,'reported');
  assert.notEqual(e.code,'REFUSAL');
 });
}
