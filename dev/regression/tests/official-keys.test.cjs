// 合成 Lina。只向内存里的模拟服务发送请求。
'use strict';
const assert=require('node:assert/strict'), crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.MIZUKI_HTML ||= path.resolve(__dirname,'../../../release/index.html');
const {createEnv,HTML,normalized}=require('./app-harness.cjs');
const inputs=[
  'deepseek','openrouter',
  {id:'custom',baseUrl:'https://synthetic.invalid/v1',model:'lina'},
  {id:'custom',baseUrl:'https://api.openai.com/v1',model:'gpt-6.2-sol'}
];
const settings={reasoning:'off',temperature:.8,topP:.9,topK:9,frequencyPenalty:.1,presencePenalty:.2,maxTokens:512};
const message=(role,content)=>({role,content});
const history=[message('system','Lina'),message('user','A'),message('assistant','B'),message('user','C'),message('system','D')];
function bodies(api,companion){
 const messages=companion?[message('system','Synthetic companion'),...history]:history;
 return inputs.map(profile=>JSON.stringify(api.buildRequest({profile,companion,settings,messages,sessionId:'lina'}).payload));
}
// SHA-256 of raw JSON bodies produced before the provider changes, in inputs order.
const golden=[
 '666165808e2226187fe149bf78d45f0ee76a1bc972a6d6db4506d690d4b151e2',
 '2bdc44535bb050d548870196abe315717b395292abf416cee9bca85d8d67bde5',
 '168151680bfdb86f907cfa7b43822ea6bce3489ee1cec0d4bbf87b240e50ed5f',
 '1ebf0acb984a2616f4400b7feb1382af842f6a0f186cd52b8f6e039fb059dd35',
 'e82ee09dd8b982b5346ee03e76c3bc1f64a6a1f6490c3c34a61dc8c6c26ad657',
 'ba9a9c7e4d7df32a4bbc0d1b7417ab159fe95f04a43173e99070962b75131bb3',
 '8bfa6ffe2bd2c109a242baac68111401f3bbf48f92196e2bc44e7ce6eb0113ac',
 '7705d27c537a09e48ce2525ac41aca86e826ace2892c22b89a68715ccf599eb8'
];
const key='synthetic-key-for-lina';
const bridge='globalThis.direct={getModelList,auxProfile,trackerProfile,liveKeys};';
const text=text=>({type:'text',text});
const usage={input_tokens:10,cache_creation_input_tokens:20,cache_read_input_tokens:70,output_tokens:8};
const gemini={modelVersion:'neon',candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'思'},{text:'灯'}]}}],
 usageMetadata:{promptTokenCount:100,cachedContentTokenCount:70,thoughtsTokenCount:3,candidatesTokenCount:5}};
const openai={model:'sol',choices:[{finish_reason:'stop',message:{content:'灯'}}],
 usage:{prompt_tokens:100,completion_tokens:8,prompt_tokens_details:{cached_tokens:70},completion_tokens_details:{reasoning_tokens:3}}};
const anthropic={model:'sonnet',content:[{type:'thinking',thinking:'思'},text('灯')],usage,stop_reason:'end_turn'};
const samples={anthropic,gemini,openai};
const headers={
 anthropic:{'x-api-key':key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},
 gemini:{'x-goog-api-key':key},openai:{Authorization:'Bearer '+key}
};
const endpoints={anthropic:'https://api.anthropic.com/v1/messages',openai:'https://api.openai.com/v1/chat/completions',
 gemini:'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:'};
const streams={
 anthropic:[{type:'message_start',message:{model:'sonnet',usage:{...usage,output_tokens:1}}},{type:'ping'},
  {type:'content_block_delta',delta:{type:'thinking_delta',thinking:'思'}},
  {type:'content_block_delta',delta:{type:'text_delta',text:'灯'}},
  {type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:8}},{type:'message_stop'}],
 gemini:[gemini],
 openai:[{model:'sol',choices:[{delta:{content:'灯'},finish_reason:'stop'}]},{choices:[],usage:openai.usage},'[DONE]']
};
function sse(events){
 const raw=events.map(item=>(item.type?'event: '+item.type+'\r\n':'')+'data: '+
  (typeof item==='string'?item:JSON.stringify(item))+'\r\n\r\n').join('');
 const bytes=new TextEncoder().encode(raw);
 return new Response(new ReadableStream({start(c){
  for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.slice(i,i+7));
  c.close();
 }}),{headers:{'Content-Type':'text/event-stream'}});
}
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lina-official-')),htmlPath=path.join(dir,'index.html');
 fs.writeFileSync(htmlPath,HTML.replace('\nstart();',bridge+'\nstart();'));
 let env;
 try{env=await createEnv({htmlPath,trackerEnabled:false})}
 finally{fs.unlinkSync(htmlPath);fs.rmdirSync(dir)}
 const {api:app,context}=env,api=app.API,m=context.direct;
 const storage=new Map(),notices=[];
 context.localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
 context.samplingNotice=x=>notices.push(x);
 assert.deepEqual([false,true].flatMap(c=>bodies(api,c)).map(s=>crypto.createHash('sha256').update(s).digest('hex')),golden);
 for(const companion of [false,true]){
  const messages=companion?[message('system','Synthetic companion'),...history]:history;
  const wire=profile=>JSON.stringify(api.buildRequest({profile,companion,settings,messages,sessionId:'lina'}).payload);
  assert.equal(wire('openai'),wire(inputs[3]));
 }
 console.log('PASS D-20 RP and companion, four legacy endpoints and default OpenAI bytes');
 const build=(id,reasoning='off',model=api.profiles[id].model,messages=history)=>normalized(api.buildRequest({
  profile:{id,model,baseUrl:'https://ignored.invalid'},settings:{...settings,reasoning},messages,sessionId:'lina'}));
 const options=(id,stream=false)=>({profile:id,kind:'chat',key,settings,stream,messages:history,sessionId:'lina'});
 for(const id of Object.keys(samples)){
  for(const stream of [false,true]){
   const updates=[];
   context.fetch=async (url,init)=>{
    assert.equal(url,endpoints[id]+(id==='gemini'?(stream?'streamGenerateContent?alt=sse':'generateContent'):''));
    assert.equal(url.includes(key)||init.body.includes(key),false);
    assert.deepEqual(normalized(init.headers),{'Content-Type':'application/json',...headers[id]});
    const body=JSON.parse(init.body);
    if(id==='gemini'){
     assert.equal(init.referrerPolicy,'strict-origin-when-cross-origin');
     assert.deepEqual(body,{systemInstruction:{parts:[{text:'Lina'}]},contents:[
      {role:'user',parts:[{text:'A'}]},{role:'model',parts:[{text:'B'}]},{role:'user',parts:[{text:'C'},{text:'D'}]}],
      generationConfig:{maxOutputTokens:8704,thinkingConfig:{includeThoughts:true}}});
    }else if(id==='anthropic'){
     const mark=s=>({...text(s),cache_control:{type:'ephemeral',ttl:'5m'}});
     assert.deepEqual(body,{model:'claude-sonnet-5-5',system:[mark('Lina')],messages:[
      message('user',[text('A')]),message('assistant',[mark('B')]),message('user',[text('C'),text('D')])],
      stream,max_tokens:512,thinking:{type:'between_tools'}});
    }else assert.deepEqual(body,{model:'gpt-6.2-sol',messages:history,stream,max_completion_tokens:512,
     ...(stream?{stream_options:{include_usage:true}}:{}),prompt_cache_key:'mizuki-lina'});
    return stream?sse(streams[id]):Response.json(samples[id]);
   };
   const r=await api.request({...options(id,stream),onUpdate:v=>updates.push(v)});
   assert.equal(r.text,'灯');assert.equal(r.reasoning,id==='openai'?'':'思');
   assert.equal(r.provider,id);assert.equal(r.finishReason,'stop');assert.ok(r.responseModel);
   assert.equal(updates.at(-1).text,'灯');
   assert.equal(r.usage.prompt_tokens,100);assert.equal(r.usage.completion_tokens,8);
   assert.equal(context.MizukiUsage.ratio(r.usage),.7);
   if(id==='anthropic')assert.equal(r.usage.cache_write_tokens,20);
   else assert.equal(r.reasoningTokens,3);
  }
  console.log('PASS',id,'headers, request snapshots, JSON, split SSE, usage and diagnostics');
 }
 assert.equal(notices.length,3);
 const web=api.buildRequest({profile:'deepseek',kind:'web-helper',webHelper:true,maxTokens:512,messages:history.slice(0,2)});
 assert.equal(web.url,'https://api.deepseek.com/anthropic/v1/messages');
 assert.equal(JSON.stringify(web.payload),'{"model":"deepseek-flash","system":"Lina","messages":[{"role":"user","content":"A"}],"stream":false,"max_tokens":512,"thinking":{"type":"disabled"},"tools":[{"type":"deepseek_web_search","name":"deepseek_web_search"}]}');
 for(const model of ['claude-sonnet-5-5','claude-haiku-5-5','claude-opus-5']){
  const test=api.buildRequest({profile:{id:'anthropic',model},kind:'test',settings:{...settings,reasoning:'low'},messages:history});
  for(const body of [build('anthropic','off',model).payload,normalized(test.payload)]){
   assert.deepEqual(body.thinking,{type:'between_tools'});
   assert.ok(!('output_config' in body));
  }
  const low=build('anthropic','low',model).payload;
  assert.deepEqual(low.thinking,{type:'adaptive',display:'summarized'});
  assert.deepEqual(low.output_config,{effort:'low'});
 }
 for(const minor of [6,7,8,9]){
  const body=build('anthropic','off','claude-sonnet-4-'+minor).payload;
  assert.deepEqual(body.thinking,{type:'disabled'});
  assert.ok(!('output_config' in body));
 }
 console.log('PASS Claude off, test and low, DeepSeek /anthropic request bytes');
 for(const effort of ['low','medium','high']){
  const a=build('anthropic',effort).payload;
  assert.deepEqual(a.thinking,{type:'adaptive',display:'summarized'});
  assert.equal(a.output_config.effort,effort);
  assert.equal(build('gemini',effort).payload.generationConfig.thinkingConfig.thinkingLevel,effort);
  const sol=build('openai',effort).payload;
  assert.equal(sol.reasoning_effort,effort);assert.ok(sol.max_completion_tokens>512);
  assert.ok(!('temperature' in sol));
 }
 assert.equal(build('openai','off','gpt-5.1').payload.reasoning_effort,'none');
 assert.equal(build('openai','off').payload.reasoning_effort,undefined);
 assert.equal(build('gemini','off','gemini-4-carbon').budgetInfo.reserve,4096);
 assert.equal(build('gemini','off','gemini-4-hydrogen').budgetInfo.reserve,8192);
 const opus=build('anthropic','off','claude-opus-5-5');
 assert.equal(opus.budgetInfo.reserve,4096);assert.equal(opus.payload.thinking.type,'adaptive');
 assert.equal(opus.payload.output_config,undefined);
 const messages=[message('developer','rules'),message('system','A'),message('assistant','B'),message('assistant','C'),
  message('user','D'),message('user',[text('E'),{type:'image_url',image_url:{url:'data:image/png;base64,QQ=='}}]),
  message('system','F')];
 for(const id of ['anthropic','gemini']){
  const p=build(id,'low',undefined,messages).payload,turns=p.messages||p.contents;
  assert.equal((p.system||p.systemInstruction.parts).length,2);
  assert.deepEqual(turns.map(t=>t.role),['user',id==='anthropic'?'assistant':'model','user']);
  assert.ok((JSON.stringify(p).match(/cache_control/g)||[]).length<=4);
  assert.ok(!JSON.stringify(turns.at(-1)).includes('cache_control'));
  const last=turns.at(-1),image=(last.content||last.parts)[2];
  assert.deepEqual(image,id==='anthropic'?{type:'image',source:{type:'base64',media_type:'image/png',data:'QQ=='}}:
   {inlineData:{mimeType:'image/png',data:'QQ=='}});
  const end=build(id,'off',undefined,messages.slice(0,4)).payload;
  assert.equal((end.messages||end.contents).at(-1).role,'user');
  assert.throws(()=>build(id,'off',undefined,[message('user',[{type:'audio'}])]),/附件/);
  assert.throws(()=>api.buildRequest({...options(id),webHelper:true}),e=>e.code==='WEB_UNSUPPORTED');
 }
 console.log('PASS effort defaults, sampling, cache boundaries, role folding, images, unsupported tools');
 async function finish(id,packet){
  context.fetch=async()=>Response.json(packet);
  return api.request(options(id));
 }
 for(const [id,packet] of [['anthropic',{stop_reason:'max_tokens'}],['gemini',{candidates:[{finishReason:'MAX_TOKENS'}]}],
    ['openai',{choices:[{finish_reason:'length'}]}]])assert.equal((await finish(id,packet)).finishReason,'length');
 const refusal=await finish('anthropic',{stop_reason:'refusal',stop_details:{explanation:'拒答'}});
 assert.equal(refusal.refusal,'拒答');assert.equal(refusal.finishReason,'content_filter');
 assert.equal((await finish('anthropic',{stop_reason:'refusal'})).refusal,'refusal');
 for(const [packet,raw] of [[{promptFeedback:{blockReason:'PROHIBITED_CONTENT'}},'prompt:PROHIBITED_CONTENT'],
   [{candidates:[{finishReason:'SAFETY'}]},'SAFETY']]){
  const result=await finish('gemini',packet);
  assert.equal(result.finishReason,'content_filter');assert.equal(result.nativeFinishReason,raw);
 }
 context.fetch=async()=>sse([...streams.anthropic.slice(0,4),{type:'error',error:{type:'overloaded_error',message:key}}]);
 await assert.rejects(api.request(options('anthropic',true)),e=>e.status===529&&e.code==='interrupted'&&!e.detail.includes(key));
 for(const [id,status,code,pattern] of [
  ['anthropic',402,'billing_error',/余额/],['anthropic',529,'overloaded_error',/过载/],['anthropic',401,'CORS',/组织/],
  ['openai',429,'insufficient_quota',/额度已用完/],['openai',429,'rate_limit_exceeded',/限流/],
  ['openai',403,'unsupported_country_region_territory',/地区/],['gemini',429,'RESOURCE_EXHAUSTED',/限流/],
  ['gemini',429,'requestsPerDay',/每日/],['gemini',403,'PERMISSION_DENIED',/Referrer/],['gemini',403,'FAILED_PRECONDITION',/地区/]]){
  context.fetch=async()=>Response.json({error:{code,message:key}},{status});
  await assert.rejects(api.request(options(id)),e=>{
   const info=api.humanize(e,id);
   assert.match(info.title+info.message,pattern);
   return !JSON.stringify([info,e]).includes(key)&&!e.message.includes(key);
  });
 }
 context.fetch=async()=>{throw new TypeError(key)};
 await assert.rejects(api.request(options('openai')),e=>api.humanize(e,'openai').message.includes('这不是 Key 的问题')&&!e.detail.includes(key));
 console.log('PASS length, refusal, safety, interruption, HTTP errors, CORS and redaction');
 const urls=[];
 context.fetch=async(url,init)=>{
  urls.push(url);assert.deepEqual(normalized(init.headers),headers.gemini);
  assert.equal(init.referrerPolicy,'strict-origin-when-cross-origin');
  return Response.json(urls.length===1?{models:[{name:'models/not-chat',supportedGenerationMethods:['embedContent']}],nextPageToken:'a+b'}:
   {models:[{name:'models/valid',displayName:key,supportedGenerationMethods:['generateContent']}]});
 };
 const rows=await m.getModelList(api.profiles.gemini,key,true,new AbortController().signal);
 assert.deepEqual(normalized(rows.rows).map(row=>row.id),['valid']);
 assert.deepEqual(urls,['','?pageToken=a%2Bb'].map(s=>'https://generativelanguage.googleapis.com/v1beta/models'+s));
 assert.ok(!JSON.stringify([...storage]).includes(key));
 const sent=[];
 context.fetch=async(_,init)=>{
  sent.push(JSON.parse(init.body).generationConfig);
  return sent.length===1?Response.json({error:{message:'topP not supported'}},{status:400}):Response.json(gemini);
 };
 for(let i=0;i<2;i++)await api.request({...options('gemini'),profile:{id:'gemini',model:'gemini-2.5-flash'}});
 assert.deepEqual(sent.map(row=>row.topP),[.9,undefined,undefined]);
 assert.ok(sent.every(row=>row.maxOutputTokens===512));
 app.settings.provider='anthropic';
 m.liveKeys.set('anthropic',key);
 assert.equal(m.auxProfile().model,'claude-haiku-5-5');
 m.liveKeys.set('deepseek','synthetic-deepseek-only');
 context.fetch=async(url,init)=>{
  assert.equal(url,'https://api.deepseek.com/chat/completions');
  assert.equal(init.headers.Authorization,'Bearer synthetic-deepseek-only');
  return Response.json(openai);
 };
 for(const profile of [m.auxProfile(),m.trackerProfile()])await api.request({...options('anthropic'),profile,kind:'split'});
 app.settings.auxModel='claude-opus-5-5';
 assert.equal(m.trackerProfile().id,'anthropic');
 await app.store.setSecret('anthropic',key);
 assert.ok(!JSON.stringify(await app.fullBackup()).includes(key));
 console.log('PASS model pagination, remembered retry, auxiliary provider credentials and backup');
}
main().catch(e=>{console.error(e);process.exitCode=1});
