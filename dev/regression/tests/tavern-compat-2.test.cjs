// 合成 Lina. Exercise the delivered chat settings, codec and HTTP transport without a network.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
process.env.MIZUKI_HTML ||= path.resolve(__dirname,'../../../release/index.html');
const {createEnv,HTML,normalized}=require('./app-harness.cjs');
const bridge=`
globalThis.samplingTest={
 chatRequestSettings,getModelList,
 async selectLina(){profile().model='lina';await persistSettings()},
 async roundtrip(role){
  let card,imported;
  downloadJSON=value=>{card=value};
  await exportCharacter(role);
  roleImport=async value=>{imported=value};
  await importCharacter(new File([JSON.stringify(card)],'Lina.json'));
  return {card,imported};
 }
};`;
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lina-sampling-'));
 const htmlPath=path.join(dir,'index.html');
 fs.writeFileSync(htmlPath,HTML.replace('\nstart();',bridge+'\nstart();'));
 const {api,context,toasts}=await createEnv({htmlPath});
 fs.unlinkSync(htmlPath);fs.rmdirSync(dir);
 const {samplingTest:app,MizukiAPI:API}=context;
 await app.selectLina();
 Object.assign(api.settings,{temperature:.85,topP:.8,frequencyPenalty:.1});
 const storage=context.localStorage={
  getItem(k){return this[k]??null},setItem(k,v){this[k]=v},removeItem(k){delete this[k]}
 };
 const role=api.character,messages=[{role:'user',content:'合成 Lina'}];
 const profile={id:'custom',model:'lina',baseUrl:'https://synthetic.invalid/v1'};
 const router={id:'openrouter',model:'synthetic/lina'};
 const settings=()=>app.chatRequestSettings(api.chat,profile);
 const build=(p=profile,s=settings())=>normalized(API.buildRequest({profile:p,messages,settings:s}).payload);
 // Fixed raw body from the previous RP transport, including order and global sampling.
 const baseline='{"model":"lina","messages":[{"role":"user","content":"合成 Lina"}],"stream":false,"max_tokens":4096,"temperature":0.85,"frequency_penalty":0.1,"top_p":0.8}';
 assert.equal(JSON.stringify(build()),baseline);
 const parsed=API.generationParams({temperature:0,top_p:.6,top_k:31,min_p:.02,repetition_penalty:1.2,
  frequency_penalty:3,presence_penalty:-.5,openai_max_tokens:512,max_tokens:999,topP:1,prompts:['ignore']},true);
 assert.deepEqual(normalized(parsed),{values:{temperature:0,topP:.6,topK:31,minP:.02,repetitionPenalty:1.2,
  presencePenalty:-.5,maxTokens:512},ignored:['frequency_penalty']});
 assert.deepEqual(normalized(API.generationParams({temperature:3,top_k:1.5,min_p:-.1,openai_max_tokens:65536,top_p:false},true).values),{});
 role.generationParams=parsed.values;
 role.useCardGenerationParams=false;
 assert.equal(JSON.stringify(build()),baseline);
 role.useCardGenerationParams=true;
 assert.deepEqual(build(),{...JSON.parse(baseline),temperature:0,top_p:.6,presence_penalty:-.5,max_tokens:512});
 assert.equal(JSON.stringify(build(profile,app.chatRequestSettings({...api.chat,companion:true},profile))),baseline);
 assert.equal(build(router).min_p,.02);
 assert.equal(build(router).top_k,31);
 assert.equal(build(router).repetition_penalty,1.2);
 const {card,imported}=await app.roundtrip(role);
 assert.deepEqual(normalized(card.data.extensions.mizuki_smallpack_v06.generationParams),normalized(parsed.values));
 assert.deepEqual(normalized(imported.generationParams),normalized(parsed.values));
 assert.equal(imported.useCardGenerationParams,false);
 assert.ok(imported.cardImportReport.mapped.some(line=>line.includes('topK')));
 const plain=structuredClone(role);
 delete plain.generationParams;
 plain.cardV2.data.extensions.generationParams={temperature:1.75};
 const other=await app.roundtrip(plain);
 assert.equal(other.imported.generationParams,undefined);
 assert.equal(other.imported.useCardGenerationParams,undefined);
 const ai=build({...profile,baseUrl:'https://api.openai.com/v1',model:'o4-mini'});
 assert.deepEqual(Object.keys(ai),['model','messages','stream','max_completion_tokens','prompt_cache_key']);
 assert.equal(ai.max_completion_tokens,512);
 const ds=build('deepseek',{...settings(),reasoning:'high'});
 assert.equal(ds.top_p,.95);
 for(const field of ['temperature','frequency_penalty','presence_penalty','min_p','top_k'])assert.ok(!(field in ds));
 const claude={...router,model:'anthropic/claude-sonnet-4'};
 assert.equal(build(claude).temperature,0);
 assert.equal(build(claude).top_p,undefined);
 assert.equal(build(claude,{...settings(),reasoning:'high'}).top_k,undefined);
 const vetted={...router,model:'google/gemini-4-carbon'};
 context.fetch=async()=>Response.json({data:[{id:router.model,supported_parameters:['top_k','min_p','ignored-echo']},
  {id:vetted.model,supported_parameters:['top_k']},{id:'empty',supported_parameters:[]}]});
 await app.getModelList(API.profiles.openrouter,undefined,true,new AbortController().signal);
 assert.ok(!JSON.stringify(storage).includes('ignored-echo'));
 assert.equal(build(router).temperature,undefined);
 assert.equal(build(router).min_p,.02);
 assert.equal(build(vetted).top_k,31);
 assert.equal(build({...router,model:'empty'}).top_k,undefined);
 assert.equal(build({...router,model:'unlisted'}).top_k,31);
 const catalog=API.modelListCacheKey(API.modelsEndpoint(API.profiles.openrouter));
 const cached=JSON.parse(storage[catalog]);
 cached.at-=API.modelListTTL;storage[catalog]=JSON.stringify(cached);
 assert.equal(build(router).temperature,0);
 assert.equal(build(vetted).top_k,undefined);
 cached.at=Date.now();storage[catalog]=JSON.stringify(cached);
 role.useCardGenerationParams=false;
 assert.equal(build(router).temperature,.85);
 assert.equal(JSON.stringify(build()),baseline);
 console.log('PASS RP baseline bytes, opt-in overrides, preset guards, card roundtrip and provider capabilities');

 const calls=[],queue=[],fake='synthetic-credential-lina';
 context.fetch=async(url,init)=>{
  calls.push(init.body);
  const [status,error]=queue.shift()||[];
  return status?Response.json({error},{status}):Response.json({choices:[{message:{content:'ok'},finish_reason:'stop'}]});
 };
 const send=(extra={})=>API.request({kind:'chat',key:fake,profile,settings:settings(),messages,...extra});
 const unsupported={param:'temperature',message:'Unsupported parameter, top_p is supported'};
 queue.push([400,unsupported]);
 await send();
 const withoutTemp=JSON.parse(baseline);delete withoutTemp.temperature;
 assert.deepEqual(calls,[baseline,JSON.stringify(withoutTemp)]);
 assert.ok(toasts.at(-1).includes('temperature'));
 assert.ok(!JSON.stringify(storage).includes(fake));
 await send();
 assert.equal(calls.length,3);assert.equal(calls[2],calls[1]);
 assert.equal(build({...profile,baseUrl:'https://synthetic.invalid/v2'}).temperature,undefined);
 assert.equal(build({...profile,baseUrl:'https://another.invalid/v1'}).temperature,.85);
 assert.equal(build({...profile,model:'other'}).temperature,.85);
 assert.equal(build({...profile,apiFlavor:'openrouter'}).temperature,.85);
 assert.equal(build(profile,{...settings(),reasoning:'high'}).temperature,.85);
 const cache='sloth-unsupported-params-v1',rows=JSON.parse(storage[cache]);
 const row=rows[JSON.stringify(['generic','https://synthetic.invalid','lina','normal'])];
 row.updatedAt-=30*86400000;storage[cache]=JSON.stringify(rows);
 assert.equal(JSON.stringify(build()),baseline);
 queue.push([422,{detail:"'temperature' and 'top_p' cannot both be specified"}]);
 await send();
 assert.equal(calls.length,5);
 const pair=build();
 assert.equal(pair.temperature,.85);assert.equal(pair.top_p,undefined);
 assert.equal(calls.at(-1),JSON.stringify(pair));
 assert.equal(build(profile,{...settings(),temperature:''}).top_p,.8);
 API.clearModelCache();
 assert.equal(storage[cache],undefined);
 assert.equal(JSON.stringify(build()),baseline);
 assert.ok(!JSON.stringify(storage).includes('supported_parameters'));
 const reject=async(status,error,extra={})=>{
  calls.length=0;queue.push([status,error]);
  await assert.rejects(send(extra),e=>e.status===status);
  assert.equal(calls.length,1);assert.equal(storage[cache],undefined);
 };
 for(const status of [401,402,403,404,429,500,502,503,504])await reject(status,unsupported);
 await reject(400,{param:'temperature',message:'temperature > 2 is not allowed'});
 await reject(422,{param:'top_p',message:'Must be between 0 and 1'});
 await reject(400,{message:'unsupported user_temperature'});
 await reject(400,{message:'Content blocked',param:'temperature'});
 await reject(400,{param:'tools',message:'unsupported temperature'});
 await reject(400,{message:'unsupported top_k'});
 await reject(400,unsupported,{settings:{}});
 calls.length=0;queue.push([400,unsupported],[422,{message:'top_p not supported'}]);
 await assert.rejects(send(),e=>e.status===422);
 assert.equal(calls.length,2);assert.equal(storage[cache],undefined);
 calls.length=0;queue.push([400,{message:'presence_penalty not supported',detail:'top_p not supported'}]);
 await send();
 assert.equal(calls.length,2);assert.equal(build().top_p,undefined);assert.equal(build().temperature,.85);
 API.clearModelCache();
 const stream=body=>new Response(body,{headers:{'Content-Type':'text/event-stream'}});
 const denied=()=>Response.json({error:{param:'frequency_penalty',code:'unsupported_parameter',message:fake}},{status:400});
 const responses=[denied(),stream(''),denied(),stream('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')];
 context.fetch=async(url,init)=>{calls.push(init.body);return responses.shift()};
 await assert.rejects(send({stream:true}),e=>e.code==='incomplete_stream');
 assert.equal(storage[cache],undefined);
 assert.equal((await send({stream:true})).text,'ok');
 assert.equal(build().frequency_penalty,undefined);
 assert.ok(!JSON.stringify(storage).includes(fake));
 assert.equal(responses.length,0);
 console.log('PASS one retry, successful memory only, exact names, pair, TTL, scope, clear, no credentials or range retries');
}
main().catch(e=>{console.error(e);process.exitCode=1});
