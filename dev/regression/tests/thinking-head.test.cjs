// 合成 Lina。交付页的请求构造、主回复和设置控件，全部使用内存传输。
'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path'),fs=require('node:fs'),os=require('node:os');
process.env.MIZUKI_HTML ||= path.resolve(__dirname,'../../../release/index.html');
const {createEnv,HTML,normalized}=require('./app-harness.cjs');
const profiles=['deepseek','openrouter','openai','anthropic','gemini',
 {id:'custom',baseUrl:'https://synthetic.invalid/v1',model:'deepseek-flash',apiFlavor:'deepseek'}];
const messages=[{role:'system',content:'Lina'},{role:'user',content:'Hi'},{role:'assistant',content:'Hello'},{role:'user',content:'next'},{role:'system',content:'D'}];
// 改动前按上述顺序生成的非思考请求 SHA-256。自定义接口也测试 DeepSeek 兼容协议。
const off=[
 'dcf0a0a6fc0e8eada91e6ea481bf14dbf6f9a5df2640fa2fdb8e5a0be6e47f32',
 '299ad2a42487d25ec17bca1f7df89d58ed0959fa80bc9a39c7126acb4484ea8d',
 'fca29aa95ececf8fdd5ec9b17722e6297168e887149e9be449d4b53ca2c24857',
 // Claude 5.x：#271 起「关」发 thinking:{type:'between_tools'}。
 '28e7ff5e0aa7e08a6176bcab99c976a9dee5578d24d8e991e139bb562502713d',
 'cf039630a511f8dea685ef404f513b08df03ac77325bbafa0d9293d962ad6865',
 'dcf0a0a6fc0e8eada91e6ea481bf14dbf6f9a5df2640fa2fdb8e5a0be6e47f32'
];
const normal='https://api.deepseek.com/chat/completions',beta='https://api.deepseek.com/beta/chat/completions';
const prefix=reasoning_content=>({role:'assistant',content:'',prefix:true,reasoning_content});
const custom='  合成 Lina\n  ';
const hash=payload=>crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lina-head-')),htmlPath=path.join(dir,'index.html');
 fs.writeFileSync(htmlPath,HTML.replace('\nstart();','\nglobalThis.renderHead=updateThinkingHeadControls;\nstart();'));
 let env;
 try{env=await createEnv({htmlPath,trackerEnabled:false,settings:{provider:'deepseek',reasoning:'high',replyLanguage:'auto'}})}
 finally{fs.unlinkSync(htmlPath);fs.rmdirSync(dir)}
 const {api,ui,context}=env,{API}=api;
 const build=(settings={},extra={})=>API.buildRequest({profile:'deepseek',messages,sessionId:'lina',
  settings:{streaming:false,reasoning:'high',...settings},...extra});
 for(const [i,profile] of profiles.entries()){
  const disabled=build({reasoning:'off',thinkingHead:custom},{profile});
  assert.equal(hash(disabled.payload),off[i]);
  assert.ok(!disabled.url.includes('/beta/'));
  if(profile==='deepseek')continue;
  const active=build({thinkingHead:custom},{profile});
  assert.equal(active.url,disabled.url);
  assert.equal(JSON.stringify(active.payload),JSON.stringify(build({thinkingHeadDisabled:true},{profile}).payload));
  assert.ok(!JSON.stringify(active.payload).includes('reasoning_content'));
  api.settings.provider=profile.id||profile;
  context.renderHead();
  assert.equal(ui.thinkingHeadSettings.hidden,true);
  assert.ok(ui.thinkingHead.disabled&&ui.thinkingHeadDisabled.disabled);
  assert.match(ui.thinkingHeadHint.textContent,/不支持/);
 }
 api.settings.provider='deepseek';
 env.dom.getElementById('reasoning').value='off';
 context.renderHead();
 assert.ok(ui.thinkingHeadSettings.hidden&&ui.thinkingHead.disabled);
 ui.reasoning.value='high';
 context.renderHead();
 assert.ok(!ui.thinkingHeadSettings.hidden&&!ui.thinkingHead.disabled&&!ui.thinkingHeadDisabled.disabled);
 assert.equal(ui.thinkingHeadHint.textContent,'填在思考最前，仅DeepSeek官方有效；建议短中性词，避开「用户」与指令词。');
 assert.match(HTML,/id="thinkingHead"[^>]+placeholder="留空跟随回复语言（对方 \/ The user）"/);
 ui.thinkingHeadDisabled.checked=true;
 context.renderHead();
 assert.ok(ui.thinkingHead.disabled&&!ui.thinkingHeadDisabled.disabled);
 assert.match(HTML,/id="thinkingHead"[^>]+maxlength="200"/);
 console.log('PASS six non-thinking byte snapshots, provider isolation and disabled controls');

 const optOut=build({thinkingHead:custom,thinkingHeadDisabled:true});
 assert.equal(optOut.url,normal);
 assert.equal(hash(optOut.payload),'af45662fb7a2ad8bafd02c9361290f1615b5f440524524ab9080b16fe917a36c');
 for(const kind of ['split','tracker','world','caption','test']){
  const aux=build({thinkingHead:custom},{kind});
  assert.equal(aux.url,normal);
  assert.equal(JSON.stringify(aux.payload.messages),JSON.stringify(messages));
 }
 const before=JSON.stringify(messages);
 for(const companion of [false,true])for(const reasoning of ['low','medium','high']){
  for(const [replyLanguage,thinkingHead,expected] of [
   ['zh','','对方'],['zh','用户','用户'],['en','','The user'],['auto','','The user'],['zh',custom,custom],['en','  ','  ']
  ]){
   const {payload,url}=build({reasoning,replyLanguage,thinkingHead},{companion});
   assert.equal(url,beta);
   assert.equal(JSON.stringify(payload.messages.slice(0,-1)),before);
   assert.deepEqual(normalized(payload.messages.at(-1)),prefix(expected));
  }
 }
 assert.equal(JSON.stringify(messages),before);
 const tail=[...messages,{role:'user',content:[{type:'text',text:'Hi 你'}]},{role:'system',content:'continue'}];
 for(const last of [{role:'assistant',content:'partial'},{role:'assistant',content:'partial',prefix:true}]){
  const part=build({replyLanguage:'auto'},{messages:[...tail,last]}).payload.messages;
  assert.deepEqual(normalized(part),[...tail,{...prefix('对方'),content:'partial'}]);
  assert.ok(!Object.hasOwn(last,'reasoning_content'));
 }
 console.log('PASS RP and companion prefix bytes, defaults, verbatim input, continuation, opt-out and helpers');

 await env.send('合成灯塔');
 const last=()=>env.calls.filter(c=>c.kind==='chat').at(-1);
 assert.equal(last().url,beta);
 assert.deepEqual(last().payload.messages.at(-1),prefix('对方'));
 await api.generate('continue');
 assert.equal(last().payload.messages.filter(m=>m.prefix).length,1);
 assert.ok(last().payload.messages.some(m=>m.content.includes('[Continue the interrupted response]')));
 await api.reroll('合成重写');
 assert.deepEqual(last().payload.messages.at(-1),prefix('对方'));
 assert.ok(last().payload.messages.at(-2).content.includes('合成重写'));
 const model='deepseek-v4-pro';
 api.settings.modelGenerationV1.byModel['deepseek:'+model]={...api.settings.modelGenerationV1.byModel['deepseek:deepseek-flash'],
  reasoning:'low',thinkingHead:custom,thinkingHeadDisabled:false};
 await api.reroll('',false,undefined,model);
 assert.equal(last().payload.model,model);
 assert.deepEqual(last().payload.messages.at(-1),prefix(custom));
 await env.send('Please answer in English about 灯');
 assert.deepEqual(last().payload.messages.at(-1),prefix('The user'));
 api.chat.thinkingEnabled=false;
 await env.send('合成关思考');
 assert.equal(last().url,normal);
 assert.equal(last().payload.thinking.type,'disabled');
 assert.deepEqual(env.errors,[]);
 console.log('PASS send, continue, reroll, one-shot target settings and chat override');

 const profile=API.profiles.deepseek;
 const options={profile,messages,kind:'chat',key:'synthetic-lina',settings:{reasoning:'high',replyLanguage:'zh'},stream:false};
 const signal=new AbortController().signal,capture=API.captureReview(signal);
 await API.request({...options,signal});
 capture.seal();
 await capture.correct({...options,signal:new AbortController().signal},'合成纠正');
 assert.equal(last().url,beta);
 assert.deepEqual(last().payload.messages,[...messages,{role:'user',content:'合成纠正'},prefix('对方')]);
 capture.close();
 const usage={prompt_tokens:12,completion_tokens:3,completion_tokens_details:{reasoning_tokens:2},cost:0.01};
 for(const stream of [false,true])for(const [settings,text,expected,first] of [
  [{},'说了','对方说了','对方说'],
  [{},'对方说','对方说','对方'],
  [{thinkingHead:custom},'说了',custom+'说了',custom+'说'],
  [{thinkingHeadDisabled:true},'说了','说了','说'],
  [{reasoning:'off'},'说了','说了','说'],
  [{},'','','']
 ]){
  context.fetch=async()=>stream?new Response([...text].map(reasoning_content=>
   'data: '+JSON.stringify({choices:[{delta:{reasoning_content}}]})+'\n\n').join('')+
   'data: '+JSON.stringify({choices:[{delta:{content:'合成'},finish_reason:'stop'}],usage})+'\n\ndata: [DONE]\n\n',
   {headers:{'content-type':'text/event-stream'}}):
   Response.json({choices:[{message:{content:'合成',reasoning_content:text},finish_reason:'stop'}],usage});
  const updates=[];
  const result=await API.request({...options,settings:{...options.settings,...settings},stream,onUpdate:u=>updates.push(u.reasoning)});
  assert.equal(updates[0],stream?first:expected);
  assert.equal(updates.at(-1),expected);
  assert.equal(result.reasoning,expected);
  assert.equal(result.text,'合成');
  assert.equal(result.usage.completion_tokens,3);
  assert.equal(result.reasoningTokens,2);
  assert.equal(result.cost,0.01);
  if(!expected)continue;
  const row=api.originalUI.messageNode({role:'assistant',content:result.text,reasoning:result.reasoning});
  assert.equal(row.querySelector('.reasoning').querySelector('pre').textContent,expected);
 }
 console.log('PASS correction, JSON and stream restore the head once, first update, opt-out and usage');
}
main().catch(error=>{console.error(error);process.exitCode=1});
