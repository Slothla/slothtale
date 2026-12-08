/* Actual delivered cache import/settings/statistics functions, using the
 * existing deterministic DOM/IDB/API harness. Not Chromium evidence. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createEnv,HTML_PATH,normalized}=require('./app-harness.cjs');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-v029-cache-ui-')),file=path.join(tmp,'index.html');
const bridge=`
globalThis.CacheUI029={
 classify:cacheClassifyImportV029,recommend:cacheRecommendationV029,review:cacheReviewImportV029,
 reviewFromImport:async c=>{let result;await runUI(async()=>{result=await cacheReviewImportV029(c);});return result;},
 roleControls:cacheRenderRoleV029,statistics:cacheStatisticsV029,pricing:cacheRenderPricingV029,
 price:cachePriceV029,priceKey:cachePriceKeyV029,label:CacheLayoutV029.label,
 recentRecommendation:cacheRecentRecommendationV029,
 editor:loreEditor,prepare:cachePrepareV029,role:()=>currentCharacter,
 setLocal:(id,value)=>cacheLocalV029.set(id,value),
 setAux:(model,key)=>{state.settings.auxModel=model;if(key!==undefined)liveKeys.set(secretId(auxProfile()),key);},
};
`;
fs.writeFileSync(file,fs.readFileSync(HTML_PATH,'utf8').replace('\nstart();',bridge+'\nstart();'));
const tests=[];async function test(name,fn){try{await fn();tests.push({name,status:'passed'});console.log('PASS',name);}catch(error){tests.push({name,status:'failed',error:String(error)});console.error('FAIL',name,error.stack);}}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const fixture=()=>({id:'synthetic-lina-import',mode:'rp',name:'Lina Synthetic',cardV2:{data:{name:'Lina Synthetic',description:'灯塔里的 Lina。合成卡。',personality:'Precise.',scenario:'灯塔。',first_mes:'Lina 在灯塔等候。',mes_example:'User: 灯塔如何？\nLina: 灯塔明亮。',character_book:{entries:[]}}},
 tavern:{worldMode:'tavern',worldBudgetChars:200000},lore:[
  {id:'world:background',worldBook:true,title:'合成背景',content:'灯塔有三层，使用铜制灯具。',enabled:true,keys:['灯塔'],constant:false},
  {id:'world:conditional',worldBook:true,title:'合成条件',content:'一旦玩家说暂停，必须立即停止剧情并询问。',enabled:true,keys:['灯塔'],constant:false},
 ]});
// v0.29 regression: the review modal now opens only when the local estimate does not keep
// history-first, so review tests use a card whose triggered background clearly outweighs the card body.
const bigFixture=()=>{const c=fixture();c.lore[0].content='灯塔有三层，使用铜制灯具。'.repeat(240);return c;};
const setup=()=>createEnv({htmlPath:file,trackerEnabled:false});
function dialog(e){return e.dom.body.querySelectorAll('dialog').at(-1);}

(async()=>{
await test('import defaults to local heuristic without an explicit auxiliary model or without a key',async()=>{
 const e=await setup(),api=e.context.CacheUI029,c=fixture();
 let result=await api.classify(c);assert.equal(e.calls.length,0);assert.equal(result.source,'保守启发式');assert.equal(result.attempted,false);
 assert.equal(c.lore[0].cacheClassV029.kind,'background');assert.equal(c.lore[1].cacheClassV029.kind,'conditional');
 api.setAux('synthetic-aux','');result=await api.classify(fixture());assert.equal(e.calls.length,0);assert.equal(result.attempted,false);
});
await test('configured auxiliary classification sends exactly one complete data request and reports actual token usage',async()=>{
 const e=await setup(),api=e.context.CacheUI029,c=fixture(),original=c.lore.map(x=>x.content);api.setAux('synthetic-aux');
 e.chatResponses.push({text:JSON.stringify({labels:c.lore.map(entry=>({id:entry.id,kind:entry.id.endsWith('conditional')?'conditional':'background'}))}),usage:{prompt_tokens:321,completion_tokens:45}});
 const result=await api.classify(c);assert.equal(e.calls.length,1);const call=e.calls[0];
 assert.equal(call.payload.model,'synthetic-aux');assert.equal(call.payload.stream,false);assert.equal(JSON.parse(call.payload.messages[1].content).length,2);
 assert.deepEqual(normalized(result.tokens),{input:321,output:45});assert.equal(result.source,'辅助模型（单次）');
 assert.deepEqual(c.lore.map(x=>x.content),original);assert.ok(c.lore.every(x=>x.cacheClassV029.source==='auxiliary'));
 await api.classify(c);assert.equal(e.calls.length,1,'already classified entries cannot trigger another auxiliary call');
});
await test('invalid, truncated, duplicate-label and failed auxiliary outputs retain conservative labels without retry',async()=>{
 for(const response of [{text:'not JSON'},
  {text:JSON.stringify({labels:[{id:'world:background',kind:'background'}]})},
  {text:JSON.stringify({labels:[{id:'world:background',kind:'background'},{id:'world:background',kind:'background'}]})},
  {text:JSON.stringify({labels:[{id:'world:background',kind:'background'},{id:'world:conditional',kind:'background'}]}),finishReason:'length'},
  {status:503,error:'Synthetic service unavailable'}]){
  const e=await setup(),api=e.context.CacheUI029,c=fixture();api.setAux('synthetic-aux');e.chatResponses.push(response);
  const result=await api.classify(c);assert.equal(e.calls.length,1);assert.equal(c.lore[1].cacheClassV029.kind,'conditional');assert.equal(result.source,'保守启发式');assert.match(result.note,/不会自动重试/);
 }
});
await test('oversized auxiliary input is not called and is not reported as an attempted model request',async()=>{
 const e=await setup(),api=e.context.CacheUI029,c=fixture();api.setAux('synthetic-aux');c.lore[0].content='合成'.repeat(1100000);
 const result=await api.classify(c);assert.equal(e.calls.length,0);assert.equal(result.attempted,false);assert.equal(result.tokens,null);assert.match(result.note,/没有发送/);
});
await test('manual worldbook label overrides heuristic and is retained through editor read/save',async()=>{
 const e=await setup(),api=e.context.CacheUI029,c=fixture(),entry=c.lore[1];entry.cacheClassV029={kind:'background',source:'manual'};
 await api.classify(c);assert.equal(api.label(entry).kind,'background');assert.equal(entry.cacheClassV029.source,'manual');
 let saved;const editor=api.editor(entry,value=>{saved=value;},()=>{}),selector=editor.querySelector('select');
 selector.value='conditional';const draft=editor.readDraft();assert.equal(draft.cacheClassV029.kind,'conditional');assert.equal(draft.cacheClassV029.source,'manual');
 await editor.querySelectorAll('button').find(b=>b.textContent==='保存条目').onclick();assert.equal(saved.cacheClassV029.kind,'conditional');assert.equal(saved.content,entry.content);
});
await test('import recommendation is deterministic local computation and excludes conditional material from movable savings',async()=>{
 const e=await setup(),api=e.context.CacheUI029,c=fixture();c.lore[1].content+='合成条件说明。'.repeat(10000);
 const before=JSON.stringify(c),a=api.recommend(c),b=api.recommend(c);
 assert.equal(JSON.stringify(a),JSON.stringify(b));assert.equal(JSON.stringify(c),before);assert.equal(e.calls.length,0);
 assert.equal(a.mode,'history');assert.equal(a.movableChars,c.lore[0].content.length);assert.equal(a.addedHitPercent,0);
});
await test('import review honors recommended default, explicit selection and all cancel/close paths',async()=>{
 const e=await setup(),api=e.context.CacheUI029,c=bigFixture();
 let pending=api.review(c);await tick();let modal=dialog(e),selector=modal.querySelector('select');assert.equal(selector.value,api.recommend(c).mode);
 selector.value='hybrid';await modal.querySelectorAll('button').find(b=>b.textContent==='按所选布局导入').onclick();assert.equal(await pending,true);assert.equal(c.tavern.cacheLayoutV029.mode,'hybrid');assert.equal(c.cacheImportV029.acceptedMode,'hybrid');
 for(const action of ['cancel','close']){
  const next=bigFixture();pending=api.review(next);await tick();modal=dialog(e);
  if(action==='cancel')await modal.querySelectorAll('button').find(b=>b.textContent==='取消导入').onclick();else modal.querySelectorAll('button').find(b=>b.getAttribute('aria-label')==='关闭').onclick();
  assert.equal(await pending,false);assert.equal(next.tavern.cacheLayoutV029,undefined);
 }
});
await test('real import review buttons remain usable while outer import runUI is awaiting a choice',async()=>{
 const e=await setup(),api=e.context.CacheUI029,c=bigFixture();let settled=false;
 const pending=api.reviewFromImport(c).then(value=>{settled=true;return value;});await tick();const modal=dialog(e);
 await modal.querySelectorAll('button').find(b=>b.textContent==='按所选布局导入').onclick();await tick();
 const worked=settled;if(!settled)modal.querySelectorAll('button').find(b=>b.getAttribute('aria-label')==='关闭').onclick();
 const result=await pending;assert.equal(worked,true,'accept must not be blocked by nested runUI while importing');assert.equal(result,true);
});
await test('importing a librarian card explains and applies keyword-world strategy only for a chosen scene layout',async()=>{
 for(const selected of ['history','worldbook','hybrid']){
  const e=await setup(),api=e.context.CacheUI029,c=bigFixture();c.tavern.worldMode='librarian';
  const pending=api.review(c);await tick();const modal=dialog(e);
  assert.match(modal.textContent,/同时启用酒馆关键词触发/);modal.querySelector('select').value=selected;
  await modal.querySelectorAll('button').find(b=>b.textContent==='按所选布局导入').onclick();assert.equal(await pending,true);
  assert.equal(c.tavern.worldMode,selected==='history'?'librarian':'tavern');assert.equal(c.tavern.cacheLayoutV029.mode,selected);assert.equal(e.calls.length,0);
 }
});
await test('companion imports and role controls have no layout prompt, classification request or scene mutation',async()=>{
 const e=await setup(),api=e.context.CacheUI029,c=fixture();c.mode='companion';api.setAux('synthetic-aux');
 assert.equal(await api.review(c),true);assert.equal(e.calls.length,0);assert.equal(e.dom.body.querySelectorAll('dialog').length,0);
 const host=e.dom.createElement('div');api.roleControls(host,c);assert.equal(host.childNodes.length,0);
 const chat={id:'synthetic-companion',companion:{},messages:[]};await api.prepare(chat);assert.equal(chat.cacheSceneV029,undefined);
});
await test('small or varied world books whose estimate keeps history-first import silently with no dialog or request',async()=>{
 const e=await setup(),api=e.context.CacheUI029,c=fixture();api.setAux('synthetic-aux','synthetic-key');
 assert.equal(api.recommend(c).mode,'history');assert.equal(await api.review(c),true);
 assert.equal(e.dom.body.querySelectorAll('dialog').length,0);assert.equal(e.calls.length,0);
});
await test('model price edits validate and persist under the exact provider/base/model key',async()=>{
 const e=await setup(),api=e.context.CacheUI029,advanced=e.ui.advancedSettings||e.dom.getElementById('advancedSettings'),body=e.dom.createElement('div');body.className='advanced-body';advanced.append(body);
 assert.equal(api.price(),null);api.pricing();let section=body.querySelector('details'),fields=section.querySelectorAll('input');
 const [input,read,write]=fields;input.value='2';read.value='0.2';write.value='2.5';await section.querySelectorAll('button').find(b=>b.textContent==='保存本模型价格').onclick();
 assert.deepEqual(normalized(e.api.settings.cachePricesV029[api.priceKey()]),{input:2,read:.2,write:2.5});
 e.api.settings.profiles.custom.model='different-synthetic-model';assert.equal(api.price(),null);
});
await test('statistics labels partial cache usage and unknown provider data instead of presenting a complete hit total',async()=>{
 const e=await setup(),api=e.context.CacheUI029,host=e.dom.createElement('div');
 const chat={messages:[{role:'assistant',cacheEstimateV029:{available:true,chars:100,tokens:100,totalTokens:200,at:'2026-12-04T12:00:00Z'},usageRequests:[
  {kind:'chat',provider:'openrouter',upstreamProvider:'DeepInfra',prompt_tokens:100,prompt_cache_hit_tokens:90},
  {kind:'chat',provider:'openrouter',prompt_tokens:200},
 ]}]};api.statistics(host,chat);
 const cells=host.querySelector('tbody').querySelector('tr').querySelectorAll('td');
 assert.match(cells[2].textContent,/部分|未知|未返回/);assert.match(cells[3].textContent,/未知|未返回/);
});
await test('repeated requests from the same provider do not falsely diagnose provider switching',async()=>{
 const e=await setup(),api=e.context.CacheUI029,host=e.dom.createElement('div');
 const record={kind:'chat',provider:'openrouter',upstreamProvider:'DeepInfra',prompt_tokens:100,prompt_cache_hit_tokens:10};
 const base={role:'assistant',cacheEstimateV029:{available:true,chars:2000,tokens:1000,totalTokens:2000,at:'2026-12-04T12:00:00Z'}};
 api.statistics(host,{messages:[{...base,usageRequests:[record,record]},{...base,usageRequests:[record]}]});
 assert.doesNotMatch(host.textContent,/请求在几家服务商之间切换/);
});
await test('runtime recommendation compares the recent N rounds, not one unusually favorable last pair',async()=>{
 const e=await setup(),api=e.context.CacheUI029,host=e.dom.createElement('div'),id=e.api.chat.id;
 e.api.settings.cachePricesV029={[api.priceKey()]:{input:1,read:.1,write:1}};
 const chat={id,messages:Array.from({length:6},(_,i)=>({role:'assistant',cacheEstimateV029:{
  mode:'history',model:'chat-test',available:true,chars:2000,tokens:1000,totalTokens:2000,at:'2026-12-04T12:0'+i+':00Z',
  alternatives:{worldbook:{available:true,activeMode:'worldbook',tokens:i===5?1900:100,totalTokens:2000}},
 },usageRequests:[]}))};
 api.setLocal(id,{frames:Array.from({length:6},()=>({})),virtual:{worldbook:{state:{scene:[]}}}});api.statistics(host,chat);
 // At this price, current layout costs 6*1100 units. Alternative costs
 // 5*1910 + 290, despite saving 73.6% in the final pair alone.
 assert.doesNotMatch(host.textContent,/本地数据提示：可以考虑/);
 assert.ok(!host.querySelectorAll('button').some(b=>b.textContent==='改为世界书优先'));
});
const recommendationRows=()=>Array.from({length:6},(_,i)=>({role:'assistant',cacheEstimateV029:{
 mode:'history',model:'chat-test',previousModel:'chat-test',available:true,chars:2000,tokens:1000,totalTokens:2000,at:'2026-12-04T12:0'+i+':00Z',
 alternatives:{worldbook:{available:true,activeMode:'worldbook',tokens:1900,totalTokens:2000}},
},usageRequests:[]}));
await test('recent N paired improvements can recommend a layout, including its rebuild cost and explicit confirmation',async()=>{
 const e=await setup(),api=e.context.CacheUI029,host=e.dom.createElement('div'),id=e.api.chat.id,price={input:1,read:.1,write:1};
 e.api.settings.cachePricesV029={[api.priceKey()]:price};const rows=recommendationRows(),virtual={worldbook:{state:{scene:[]}}};
 api.setLocal(id,{virtual});api.statistics(host,{id,messages:rows});
 assert.match(host.textContent,/最近 6 轮同模型、同布局/);assert.match(host.textContent,/73\.6%/);
 assert.ok(host.querySelectorAll('button').some(b=>b.textContent==='改为世界书优先'));
 assert.equal(e.calls.length,0);assert.equal(e.api.character.tavern?.cacheLayoutV029,undefined,'recommendation alone cannot change settings');
 const costly={worldbook:{state:{scene:[{text:'合成'.repeat(20000)}]}}};
 const candidate=api.recentRecommendation(rows,{n:6},price,'chat-test',costly);
 assert.ok(candidate.rebuild>0);assert.ok(candidate.saving<0,'large one-time scene rebuild must defeat the apparent recurring saving');
});
await test('insufficient, skipped, mixed-model, mixed-layout or missing-scene samples cannot recommend a switch',async()=>{
 const e=await setup(),api=e.context.CacheUI029,price={input:1,read:.1,write:1},virtual={worldbook:{state:{scene:[]}}};
 const variants=[
  rows=>rows.slice(1),
  rows=>{rows[2].cacheEstimateV029.alternatives.worldbook={skipped:true,reason:'synthetic timeout'};return rows;},
  rows=>{rows[2].cacheEstimateV029.model='other-model';return rows;},
  rows=>{rows[2].cacheEstimateV029.mode='hybrid';return rows;},
  rows=>{rows[2].cacheEstimateV029.previousModel='other-model';return rows;},
  rows=>{rows[2].cacheEstimateV029.alternatives.worldbook.tokens=3000;return rows;},
 ];
 for(const change of variants)assert.equal(api.recentRecommendation(change(recommendationRows()),{n:6},price,'chat-test',virtual),null);
 assert.equal(api.recentRecommendation(recommendationRows(),{n:6},price,'chat-test',{}),null);
 assert.equal(api.recentRecommendation(recommendationRows(),{n:6},{input:1,read:1,write:1},'chat-test',virtual),null);
 assert.equal(e.calls.length,0);
});
const failed=tests.filter(t=>t.status==='failed');console.log(JSON.stringify({suite:'v029-cache-ui',passed:tests.length-failed.length,failed:failed.length,tests},null,2));process.exitCode=failed.length?1:0;
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
