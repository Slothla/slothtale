// 合成 Lina。使用交付 HTML 中的设置、请求构造和备份流程，不访问网络。
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
process.env.MIZUKI_HTML ||= path.resolve(__dirname,'../../../release/index.html');
const {createEnv,HTML,normalized}=require('./app-harness.cjs');
const bridge=`
globalThis.models={
 profile,persistSettings,resetModelGeneration,
 load:input=>{state.settings=normalizeSettings(input)},
 select:async(provider,model)=>{
  state.settings.provider=provider;profile().model=model;
  await persistSettings();
 },
 request:(model,chat=currentChat)=>chatRequestSettings(chat,rerollTargetProfile(model))
};`;
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lina-models-')),htmlPath=path.join(dir,'index.html');
 fs.writeFileSync(htmlPath,HTML.replace('\nstart();',bridge+'\nstart();'));
 const a={reasoning:'low',thinkingHead:' 合成 Lina ',thinkingHeadDisabled:true,temperature:'0',topP:'0.75',topK:'12',frequencyPenalty:'-0.1',
  presencePenalty:'0.2',repetitionPenalty:'1.1',maxTokens:1536};
 const globals={auxModel:'aux',trackerModel:'tracker',worldModel:'world',minReplyTokens:256};
 let env;
 try{env=await createEnv({htmlPath,settings:{...a,...globals}})}
 finally{fs.unlinkSync(htmlPath);fs.rmdirSync(dir)}
 const {api,context:{models:m}}=env;
 const pick=s=>Object.fromEntries(Object.keys(a).map(k=>[k,s[k]]));
 const defaults=pick(api.defaultSettings),A=m.profile().model,B='synthetic/lina-b';
 const body=(profile,settings)=>JSON.stringify(api.API.buildRequest({profile,settings,kind:'chat',
  messages:[{role:'user',content:'合成 Lina'}]}).payload);
 const old={...api.defaultSettings,provider:'openrouter',streaming:false,...a};
 const p={...old.profiles.openrouter,model:'synthetic/lina-a'};
 old.profiles={...old.profiles,openrouter:p};
 const initial=normalized(api.settings);
 m.load(old);
 assert.equal(body(m.profile(),m.request()),body(p,old));
 assert.deepEqual(pick(api.settings),a);
 const once=normalized(api.settings.modelGenerationV1);
 m.load(api.settings);
 assert.deepEqual(normalized(api.settings.modelGenerationV1),once);
 m.load(initial);
 assert.equal(body(m.profile(),m.request()),'{"model":"chat-test","messages":[{"role":"user","content":"合成 Lina"}],"stream":false,"max_tokens":1536,"temperature":0,"frequency_penalty":-0.1,"presence_penalty":0.2,"top_p":0.75}');
 console.log('PASS migration preserves RP request bytes and is idempotent');

 const edited={...a,reasoning:'high',temperature:'1.25'};
 Object.assign(api.settings,edited);
 await m.persistSettings();
 await m.select('custom',B);
 assert.deepEqual(pick(api.settings),defaults);
 const b={...defaults,reasoning:'medium',maxTokens:3072};
 Object.assign(api.settings,b);
 await m.persistSettings();
 await m.select('custom',A);
 assert.deepEqual(pick(api.settings),edited);
 assert.deepEqual(pick(m.request(B)),b);
 assert.deepEqual(pick(m.request('new')),defaults);
 assert.deepEqual(pick(api.settings),edited);
 await m.select('deepseek','deepseek-flash');
 api.settings.reasoning='low';
 await m.persistSettings();
 assert.equal(m.request('',{...api.chat,thinkingEnabled:false}).reasoning,'off');
 assert.equal(m.request('').reasoning,'low');
 await m.select('openrouter',A);
 assert.deepEqual(pick(api.settings),defaults);
 await m.select('custom',A);
 assert.deepEqual(pick(api.settings),edited);
 for(const [k,v] of Object.entries(globals))assert.equal(api.settings[k],v);
 console.log('PASS profile + ID isolation, new model defaults, round trip and one-shot reroll');

 api.character.generationParams={temperature:0,maxTokens:512};
 assert.deepEqual(pick(m.request()),edited);
 api.character.useCardGenerationParams=true;
 assert.deepEqual(pick(m.request()),{...edited,temperature:0,maxTokens:512});
 assert.deepEqual(pick(m.request(B)),{...b,temperature:0,maxTokens:512});
 api.character.useCardGenerationParams=false;
 assert.deepEqual(pick(m.request()),edited);
 const backup=await api.fullBackup();
 for(const row of Object.values(backup.settings.modelGenerationV1.byModel))
  assert.deepEqual(Object.keys(row).sort(),Object.keys(a).sort());
 const injected=normalized(backup.settings);
 injected.modelGenerationV1.byModel[injected.modelGenerationV1.active].auxModel='unrelated';
 assert.deepEqual(normalized(api.normalizeSettings(injected).modelGenerationV1),normalized(backup.settings.modelGenerationV1));
 await m.resetModelGeneration();
 assert.deepEqual(pick(api.settings),defaults);
 assert.deepEqual(pick(m.request(B)),b);
 await m.select('custom',B);
 assert.deepEqual(pick(m.request(A)),defaults);
 await m.resetModelGeneration();
 console.log('PASS card overrides stay transient and reset affects only the selected model');

 await api.importBackup(new File([JSON.stringify(backup)],'lina.json',{type:'application/json'}));
 assert.equal(m.profile().model,A);
 assert.deepEqual(pick(api.settings),edited);
 await m.select('custom',B);
 assert.deepEqual(pick(api.settings),b);
 assert.deepEqual(pick(api.normalizeSettings(await api.store.getSettings())),b);
 console.log('PASS full backup export, settings restore and reload retain both models');
}
main().catch(error=>{console.error(error);process.exitCode=1});
