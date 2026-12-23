// 合成 Lina。使用交付页的模型设置、列表缓存和请求构造，不访问网络。
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
process.env.MIZUKI_HTML ||= path.resolve(__dirname,'../../../release/index.html');
const {createEnv,HTML}=require('./app-harness.cjs');
const bridge=`
globalThis.efforts={
 MODEL_PRESETS,auxProfile,cachePriceV029,profile,persistSettings,resetModelGeneration,renderBudget,getModelList,
 load:input=>{state.settings=normalizeSettings(input)},
 select:async(provider,model)=>{
  state.settings.provider=provider;profile().model=model;
  await persistSettings();
  renderBudget();
 },
 settings:(p=profile())=>chatRequestSettings(currentChat,p)
};`;
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lina-effort-')),htmlPath=path.join(dir,'index.html');
 fs.writeFileSync(htmlPath,HTML.replace('\nstart();',bridge+'\nstart();'));
 let env;
 try{env=await createEnv({htmlPath})}
 finally{fs.unlinkSync(htmlPath);fs.rmdirSync(dir)}
 const {api,context,ui}=env,m=context.efforts;
 const body=()=>JSON.stringify(api.API.buildRequest({profile:m.profile(),settings:m.settings(),kind:'chat',
  stream:false,sessionId:'lina',messages:[{role:'user',content:'Lina'}]}).payload);
 m.load({});
 assert.equal(api.settings.reasoning,'off');
 assert.deepEqual(JSON.parse(body()).thinking,{type:'disabled'});
 assert.ok(!Object.hasOwn(JSON.parse(body()),'reasoning_effort'));
 m.load({provider:'deepseek',reasoning:'high'});
 assert.equal(JSON.parse(body()).reasoning_effort,'high');
 m.load({provider:'deepseek',reasoning:'off'});
 assert.equal(api.settings.reasoning,'off');
 assert.deepEqual(JSON.parse(body()).thinking,{type:'disabled'});
 await m.select('deepseek','deepseek-v4-pro');
 assert.equal(api.settings.reasoning,'off');
 await m.select('deepseek','deepseek-flash');
 assert.equal(api.settings.reasoning,'off');
 const router={...api.defaultSettings.profiles.openrouter,model:'deepseek/lina'};
 assert.equal(m.settings(router).reasoning,'off');
 await m.select('openrouter',router.model);
 assert.deepEqual(JSON.parse(body()).reasoning,{enabled:false});
 api.settings.reasoning='low';
 await m.persistSettings();
 m.load(await api.store.getSettings());
 assert.equal(api.settings.reasoning,'low');
 await m.select('openrouter','synthetic/deepseek-lina');
 assert.equal(api.settings.reasoning,api.defaultSettings.reasoning);
 await m.select('openrouter',router.model);
 assert.equal(api.settings.reasoning,'low');
 await m.resetModelGeneration();
 assert.equal(api.settings.reasoning,'off');
 console.log('PASS DeepSeek off on first use and reset, saved high/off/low, one-shot and global fallback');

 for(const [provider,model,expected] of [
  ['gemini','gemini-4-neon','low'],['anthropic','claude-opus-5-5','low'],
  ['anthropic','claude-sonnet-5-5','off'],['openai','gpt-6.2-sol','low'],
  ['openai','gpt-5.5','off'],['custom','gemini-4-neon','off'],
  ['custom','google/gemini-4-neon','off']
 ]){
  await m.select(provider,model);
  assert.equal(api.settings.reasoning,expected,provider+':'+model);
 }
 console.log('PASS official capability defaults and custom fallback');

 const v32='deepseek/deepseek-v3.2',flash='gemini-3.8-flash';
 for(const [provider,first,aux] of [
  ['openai','gpt-6.2-sol','gpt-6.2-sol'],['anthropic','claude-sonnet-5-5','claude-haiku-5-5'],
  ['gemini','gemini-4-neon','gemini-helium'],['openrouter','deepseek/deepseek-v4.1-flash-1214','deepseek/deepseek-v4.1-flash-1214']
 ]){
  assert.equal(m.MODEL_PRESETS[provider][0].id,first);
  await m.select(provider,first);
  assert.equal(m.auxProfile().model,aux);
 }
 const rp=(reasoning,route)=>api.API.buildRequest({profile:m.profile(),settings:{reasoning,openRouterRoutingV029:route},
  messages:[{role:'user',content:'Lina'}],maxTokens:512});
 for(const [provider,model,extra,initial] of [
  ['openai','gpt-5.6-sol',['xhigh','max'],'off'],['openai','gpt-6.3-astra',['xhigh'],'low'],
  ['anthropic','claude-sonnet-4-6',['max'],'off'],['gemini',flash,[],'low'],['openrouter','google/'+flash,[],'low']
 ]){
  await m.select(provider,model);
  assert.equal(api.settings.reasoning,initial);
  assert.ok(m.cachePriceV029().read>0);
  const off=rp('off');
  if(initial==='low'){
   assert.equal(ui.reasoningOff.textContent,'按模型默认');
   assert.ok(off.budgetInfo.reserve>0);
   assert.equal(off.payload.reasoning,undefined);
   assert.equal(off.payload.reasoning_effort,undefined);
   assert.equal(off.payload.generationConfig?.thinkingConfig.thinkingLevel,undefined);
  }else if(provider==='anthropic')assert.equal(off.payload.thinking.type,'disabled');
  else assert.equal(off.payload.reasoning_effort,'none');
  for(const level of ['low','medium','high',...extra]){
   const {payload,budgetInfo}=rp(level);
   assert.ok(budgetInfo.reserve>0);
   if(provider==='anthropic'){
    assert.equal(payload.thinking.type,'adaptive');
    assert.equal(payload.output_config.effort,level);
   }else if(provider==='gemini')assert.equal(payload.generationConfig.thinkingConfig.thinkingLevel,level);
   else if(provider==='openrouter')assert.equal(payload.reasoning.effort,level);
   else assert.equal(payload.reasoning_effort,level);
  }
 }
 // A level only some models offer must fall back to high on a model without it, not to off.
 await m.select('anthropic','claude-sonnet-5-5');
 const kept=rp('xhigh').payload;
 assert.equal(kept.output_config.effort,'high');
 assert.ok(!JSON.stringify(kept).includes('xhigh'));
 await m.select('gemini','gemini-4-neon');
 assert.equal(rp('max').payload.generationConfig.thinkingConfig.thinkingLevel,'high');
 await m.select('openrouter',v32);
 assert.equal(api.settings.reasoning,'off');
 assert.equal(rp('off').payload.reasoning.enabled,false);
 assert.equal(rp('low').payload.reasoning.enabled,true);
 assert.equal(rp('low').payload.provider,undefined);
 assert.throws(()=>rp('off',{mode:'only',providers:['DeepSeek']}),/官方已不提供.*取消锁定/);
 assert.equal(rp('off',{mode:'prefer',providers:['deepseek']}).payload.provider.allow_fallbacks,true);
 const lock=rp('off',{mode:'only',providers:['deepseek','deepinfra']}).payload.provider;
 assert.equal(lock.allow_fallbacks,false);
 assert.deepEqual([...lock.order],['deepseek','deepinfra']);
 console.log('PASS RP presets, defaults, reasoning fields, reserves and V3.2 provider lock');

 const argon='google/gemini-4-argon',helium='gemini-helium',hydrogen='gemini-4-hydrogen';
 assert.equal(m.MODEL_PRESETS.openrouter.find(row=>row.id===argon).label,'Gemini 4 Argon（仅 Google Vertex）');
 for(const id of [helium,hydrogen])assert.ok(m.MODEL_PRESETS.gemini.some(row=>row.id===id));
 await m.select('gemini',hydrogen);
 assert.equal(api.settings.reasoning,'low');
 Object.assign(api.settings,{reasoning:'medium',temperature:'0.71',topP:'0.88',auxModel:hydrogen});
 await m.persistSettings();
 m.load(await api.store.getSettings());
 assert.equal(m.profile().model,hydrogen);
 assert.equal(m.auxProfile().model,hydrogen);
 api.settings.auxModel='';
 assert.equal(m.auxProfile().model,helium);
 await m.select('gemini',helium);
 assert.equal(m.cachePriceV029().read,.075);
 Object.assign(api.settings,{temperature:'0.7',topP:'0.9'});
 const config=JSON.parse(body()).generationConfig;
 assert.equal(config.thinkingConfig.thinkingLevel,'medium');
 assert.ok(!('temperature' in config||'topP' in config||'top_p' in config));
 const request=(kind,settings)=>api.API.buildRequest({profile:m.profile(),kind,settings,
  messages:[{role:'system',content:'Synthetic Lina'},{role:'user',content:'Lina'}]});
 async function saveLowAndReload(){
  api.settings.reasoning='low';
  await m.persistSettings();
  m.load(await api.store.getSettings());
  assert.equal(api.settings.reasoning,'low');
 }
 await saveLowAndReload();
 assert.equal(JSON.parse(body()).generationConfig.thinkingConfig.thinkingLevel,'low');
 assert.equal(request('tracker',{}).payload.generationConfig.thinkingConfig.thinkingLevel,'medium');
 await m.select('gemini',hydrogen);
 assert.deepEqual([api.settings.reasoning,api.settings.temperature,api.settings.topP],['medium','0.71','0.88']);
 await m.select('openrouter','google/'+helium);
 const packet=request('chat',{...m.settings(),temperature:.7,topP:.9}).payload;
 assert.equal(packet.reasoning.effort,'medium');
 assert.ok(!('temperature' in packet||'top_p' in packet||JSON.stringify(packet).includes('cache_control')));
 assert.equal(request('chat',{...m.settings(),reasoning:'off'}).payload.max_tokens,8192);
 await saveLowAndReload();
 assert.equal(JSON.parse(body()).reasoning.effort,'low');
 assert.equal(request('tracker',{}).payload.reasoning.effort,'medium');
 await m.select('openrouter',argon);
 for(const [mode,providers,blocked] of [['only',['other'],true],['only',['google-vertex'],false],['prefer',['other'],false]]){
  const r=request('chat',{...m.settings(),openRouterRoutingV029:{mode,providers}});
  assert.equal(r.warnings.some(w=>w.includes('Google Vertex')),blocked);
  assert.equal(r.payload.reasoning.effort,'low');
 }
 console.log('PASS Helium medium defaults, saved low, medium auxiliary and sampling, saved Hydrogen settings, Argon Vertex routing');

 const storage=new Map();
 context.localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
 const data=[{id:'lina/plain',supported_parameters:['temperature']},{id:'lina/empty',supported_parameters:[]},
  {id:'lina/thinking',supported_parameters:['reasoning']},{id:'lina/unknown'}];
 context.fetch=async()=>Response.json({data});
 await m.getModelList(router,undefined,true,new AbortController().signal);
 for(const {id} of data){
  await m.select('openrouter',id);
  const disabled=['lina/plain','lina/empty'].includes(id);
  assert.equal(ui.reasoning.disabled,disabled,id);
  assert.equal(ui.reasoningHint.textContent.includes('不支持思考强度'),disabled,id);
 }
 await m.select('deepseek','lina/plain');
 assert.equal(ui.reasoning.disabled,false);
 const key=api.API.modelListCacheKey(api.API.modelsEndpoint(router));
 const cached=JSON.parse(storage.get(key));
 cached.at-=api.API.modelListTTL;
 storage.set(key,JSON.stringify(cached));
 await m.select('openrouter','lina/plain');
 assert.equal(ui.reasoning.disabled,false);
 storage.set(key,JSON.stringify({at:Date.now(),rows:[{id:'lina/plain',detail:'',supported_parameters:[]}]}));
 m.renderBudget();
 assert.equal(ui.reasoning.disabled,false);
 console.log('PASS OpenRouter explicit capability, unknown/old/expired lists and direct provider');

 for(const name of ['neon','carbon']){
  const model='google/gemini-4-'+name;
  await m.select('openrouter',model);
  assert.equal(ui.reasoningOff.textContent,'按模型默认');
  assert.equal(api.settings.reasoning,'low');
  assert.deepEqual(JSON.parse(body()).reasoning,{effort:'low'});
  ui.reasoning.value=api.settings.reasoning='off';
  await m.persistSettings();
  m.load(await api.store.getSettings());
  assert.equal(api.settings.reasoning,'off');
  m.renderBudget();
  assert.match(ui.reasoningHint.textContent,/按模型默认/);
  assert.equal(ui.reasoningHint.textContent.includes('Neon 默认高'),name==='neon');
  for(const [effort,fields] of Object.entries({
   off:name==='neon'?'"max_tokens":20480':'"max_tokens":8192',
   low:'"max_tokens":6144,"reasoning":{"effort":"low"}',
   medium:'"max_tokens":8192,"reasoning":{"effort":"medium"}',
   high:'"max_tokens":20480,"reasoning":{"effort":"high"}'
  })){
   ui.reasoning.value=api.settings.reasoning=effort;
   await m.persistSettings();
   m.renderBudget();
   assert.equal(ui.reasoningHint.textContent.includes('按模型默认'),effort==='off');
   assert.equal(body(),`{"model":"${model}","messages":[{"role":"user","content":"Lina"}],"stream":false,${fields},"temperature":0.85,"session_id":"mizuki-lina"}`);
  }
  await m.resetModelGeneration();
  assert.equal(api.settings.reasoning,'low');
  assert.deepEqual(JSON.parse(body()).reasoning,{effort:'low'});
  console.log('PASS',model,'off/low/medium/high payload snapshots and default hint');
 }
}
main().catch(error=>{console.error(error);process.exitCode=1});
