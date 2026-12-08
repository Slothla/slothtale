/* v0.29 cache integration. Local samples live in meta, never in the prompt.
 * The legacy assembler is the only source of history/depth/world-book semantics.
 */
const CacheLayoutV029=window.MizukiCacheLayoutV029;
const cacheLocalV029=new Map(),cacheMessagesV029=new WeakMap(),cachePreparedV029=new WeakMap();
const cacheModesV029=[['history','历史优先'],['worldbook','世界书优先'],['hybrid','混合']];
const cacheModeNameV029=mode=>cacheModesV029.find(row=>row[0]===mode)?.[1]||'历史优先';
const cacheClockV029=()=>typeof performance==='object'?performance.now():Date.now();
const cachePrefsV029=(c=currentCharacter)=>CacheLayoutV029.settings(c?.tavern?.cacheLayoutV029);
const cachePriceKeyV029=(p=profile())=>[p.id,p.baseUrl,p.model].join('|');
function cachePriceV029(p=profile()){
 const own=state.settings.cachePricesV029?.[cachePriceKeyV029(p)];
 if(own&&['input','read','write'].every(k=>Number.isFinite(own[k])&&own[k]>=0))return {...own,source:'用户填写'};
 const model=p.model,flavor=p.apiFlavor||p.id;
 if(flavor==='deepseek'&&/^deepseek-(?:flash|v4-flash(?:-vision-exp)?)$/.test(model))return {input:.3,read:.006,write:.3,source:'DeepSeek 高峰参考价；实际价格以账单为准'};
 if(flavor==='deepseek'&&model==='deepseek-v4-pro')return {input:1.32,read:.044,write:1.32,source:'DeepSeek 高峰参考价；实际价格以账单为准'};
 if(flavor==='openrouter'&&/^anthropic\//.test(model)&&eventEstimateRates[model]){
  const input=eventEstimateRates[model][0];return {input,read:input*.1,write:input*1.25,source:'Claude 5 分钟缓存参考倍率；路由报价可手动覆盖'};
 }
 // OpenRouter does not have a single DeepSeek endpoint price. A reference is
 // explicitly labelled; unknown models do not silently inherit another price.
 if(flavor==='openrouter'&&model==='deepseek/deepseek-v4.1-flash-1017')
  return {input:.1,read:.01,write:.1,source:'DeepSeek V4.1 Flash 路由参考价；请按所用服务商覆盖'};
 return null;
}
async function cacheLoadLocalV029(chat){
 if(cacheLocalV029.has(chat.id))return cacheLocalV029.get(chat.id);
 let saved=null;try{saved=await db.getMeta('cacheSamplesV029:'+chat.id);}catch{}
 const value={frames:CacheLayoutV029.unpack(saved?.packed).slice(-25),last:typeof saved?.last==='string'?saved.last:null,
  virtual:saved?.virtual&&typeof saved.virtual==='object'?saved.virtual:{},at:saved?.at||null,lastModel:saved?.lastModel||null};
 cacheLocalV029.set(chat.id,value);
 // Bound transient sample memory across conversation switches.
 if(cacheLocalV029.size>8)cacheLocalV029.delete(cacheLocalV029.keys().next().value);
 return value;
}
async function cacheSaveLocalV029(chat,local){
 let frames=local.frames.slice(-(cachePrefsV029().n+1)),packed=CacheLayoutV029.pack(frames);
 while(JSON.stringify(packed).length>4*1024*1024&&frames.length>1){frames.shift();packed=CacheLayoutV029.pack(frames);}
 const saved={packed,virtual:local.virtual,at:local.at,lastModel:local.lastModel,last:local.last};
 if(JSON.stringify(saved).length>8*1024*1024){saved.packed=CacheLayoutV029.pack([]);saved.last=null;saved.virtual={};}
 try{await db.setMeta('cacheSamplesV029:'+chat.id,saved);}catch{local.notSaved=true;}
}
function cacheFrameV029(base,chat,{deadline=Infinity}={}){
 const current=()=>typeof performance==='object'?performance.now():Date.now();
 const shadow=clone(chat),triggered=[];
 for(const entry of base.world?.triggered||[]){
  if(current()>deadline)throw Error('cache_simulation_timeout');
  const dynamic=[];
  triggered.push({id:String(entry.id),index:entry.index,title:entry.title,
   excluded:CacheLayoutV029.exclusion(entry),class:CacheLayoutV029.label(entry),
   source:{id:entry.id,title:entry.title,content:entry.content},
   tail:tavernBookTextV025(entry,shadow,'tail',[]),
   prefix:tavernBookTextV025(entry,shadow,'prefix',dynamic),dynamic,
  });
 }
 return {messages:clone(base.messages),blocks:clone(base.blocks),historyStart:base.historyStart,historyEnd:base.historyEnd,
  triggerIndex:base.blocks.find(b=>/^触发世界书（/.test(b.id))?.index??-1,triggered,
  turnId:chat.messages.findLast(m=>m.role==='user')?.id||chat.id+':opening',
  epoch:chat.contextWindow?.startId||ContextWindow.tail(chat)[0]?.id||'initial',
  model:tavernRequestModelV025||profile().model,at:iso()};
}
function cacheFillSceneV029(rows,frame,chat){
 const current=new Map(frame.triggered.map(e=>[String(e.id),e]));
 return rows.map(row=>{
  if(typeof row.text==='string')return row;
  const known=current.get(String(row.id));
  return {...row,text:known?.prefix??tavernBookTextV025(row.source,clone(chat),'prefix',[])};
 });
}
function cacheBootstrapV029(frame,n){
 // No previous requests exist at a new conversation boundary. Repeat the
 // observed opening activation with a growing synthetic history, explicitly
 // marked as a bootstrap estimate in the decision record and UI.
 const frames=[];
 for(let i=0;i<=n;i++){
  const item=clone(frame),extra=[];
  for(let turn=0;turn<i;turn++)extra.push({role:'assistant',content:'[本地起步估算 '+turn+']'}, {role:'user',content:'[本地起步估算继续 '+turn+']'});
  const at=item.historyEnd;item.messages.splice(at,0,...extra);
  item.blocks=item.blocks.map(b=>({...b,index:b.index>=at?b.index+extra.length:b.index}));
  item.blocks.push(...extra.map((m,j)=>({id:'估算消息 '+i+':'+j,index:at+j,layer:'C',text:m.content,role:m.role,stability:'稳定'})));
  if(item.triggerIndex>=at)item.triggerIndex+=extra.length;item.historyEnd+=extra.length;frames.push(item);
 }
 return frames;
}
const cacheBaseAssembleV029=tavernAssembleRPV025;
async function cachePrepareV029(chat,options={}){
 if(chat.companion||currentCharacter?.mode==='companion'||!tavernActiveV025(chat)||tavernWorldModeV025(currentCharacter,chat)==='librarian')return;
 const local=await cacheLoadLocalV029(chat),prefs=cachePrefsV029(),world=tavernWorldTurnV025(chat);
 if(!world)return;
 const entries=TavernWorldbookV025.normalizeEntries(tavernWorldEntriesV025()),turn=chat.messages.findLast(m=>m.role==='user')?.id||chat.id+':opening';
 const epoch=chat.contextWindow?.startId||ContextWindow.tail(chat)[0]?.id||'initial';
 let state=chat.cacheSceneV029||CacheLayoutV029.fresh('history',epoch);
 // Existing conversations without settings remain history-first, including a
 // preview. A retry or rewritten answer never increments a turn twice.
 if(!options.manual)state=CacheLayoutV029.observe(state,entries,world.selected.map(e=>e.id),turn,iso());
 const newChat=!chat.messages.some(m=>m.role==='assistant'&&m.kind!=='greeting');
 const boundary=options.manual?'manual':state.epoch!==epoch?'window-trim':!state.initialized&&newChat?'new-chat':null;
 const base=cacheBaseAssembleV029(chat,{...options,showLore:false,preview:true});
 // Statistic preparation cannot turn an ordinary history-first send into an
 // unbounded counterfactual computation. The actual chosen scene may need a
 // full render; other layouts share a 50 ms local budget.
 const simulationStart=cacheClockV029(),deadline=prefs.mode==='history'&&!state.scene.length?simulationStart+50:Infinity;
 chat.cacheSceneV029=state;
 let frame;
 try{frame=cacheFrameV029(base,chat,{deadline});}
 catch{cachePreparedV029.delete(chat);local.simulationSkipped=true;return;}
 let decision={changed:false,reason:'等待下次调整时机'},estimate=null;
 if(boundary){
  const proposed=cacheFillSceneV029(CacheLayoutV029.candidate(state,entries,world.triggered,prefs),frame,chat);
  const sample=[...local.frames.filter(f=>f.turnId!==turn&&f.model===frame.model),frame].slice(-(prefs.n+1));
  const bootstrap=sample.length<2&&newChat,frames=bootstrap?cacheBootstrapV029(frame,prefs.n):sample;
  const selectedProfile={...profile(),model:frame.model};
  const retained=CacheLayoutV029.retainedScene(state,entries);
  estimate=CacheLayoutV029.compare(frames,retained,proposed,cachePriceV029(selectedProfile),{bootstrap});
  decision=CacheLayoutV029.decide(state,proposed,prefs,estimate,boundary,entries);state=decision.state;
  state.epoch=epoch;state.decisions=[...(state.decisions||[]),{at:iso(),boundary,changed:decision.changed,reason:decision.reason,estimate}].slice(-12);
 }
 state.initialized=true;state.desiredMode=prefs.mode;
 chat.cacheSceneV029=state;
 local.simulationSkipped=false;
 cachePreparedV029.set(chat,{frame,base,local,state,entries,world,boundary,estimate,options,simulationMs:cacheClockV029()-simulationStart});
 if(options.manual)await persistChat(chat);
}
function cacheSceneDynamicV029(result,scene,chat){
 if(!scene.length)return result;
 const dynamic=[...(result.currentState||[])];
 for(const row of scene)tavernBookTextV025(row.source,chat,'prefix',dynamic);
 const unique=[...new Map(dynamic.map(row=>[row.key,row])).values()];
 if(!unique.length)return result;
 const content='[当前状态 · 宏]\n'+unique.map(row=>(row.label||row.macro)+'：'+row.value).join('\n');
 let block=result.blocks.find(b=>b.id==='当前状态（宏）');
 if(block){result.messages[block.index]={role:'system',content};block.text=content;}
 else{
  const depthIds=new Set((result.depthRows||[]).filter(row=>!row.depth).map(row=>row.id));
  const at=result.blocks.find(b=>depthIds.has(b.id))?.index??result.messages.length;
  result.messages.splice(at,0,{role:'system',content});
  result.blocks.forEach(b=>{if(b.index>=at)b.index++;});
  result.blocks.push({id:'当前状态（宏）',index:at,layer:'D',text:content,role:'system',stability:'每轮变化'});
 }
 result.currentState=unique;return result;
}
tavernAssembleRPV025=function(chat,options={}){
 const base=cacheBaseAssembleV029(chat,options),scene=chat.cacheSceneV029?.scene||[];
 if(chat.companion||!scene.length||chat.cacheSceneV029?.mode==='history')return base;
 const frame=cacheFrameV029(base,chat);
 const result={...base,...CacheLayoutV029.arrange(frame,scene)};
 return cacheSceneDynamicV029(result,scene,chat);
};
function cacheBoundariesForV029(chat,messages,assembly){
 // Ordinary RP without an assembly must use B's generic history fallback;
 // a valid-looking descriptor with no IDs would suppress its checkpoints.
 if(!Array.isArray(assembly?.blocks))return null;
 const blocks=assembly.blocks,byIndex=new Map(blocks.map(b=>[b.index,b]));
 const source=chat.companion?[...(chat.companion.tail||[]),...ContextWindow.tail(chat,chat.contextWindow?.startId)]:[];
 let companionIndex=0;
 const history=blocks.filter(b=>/^消息 · /.test(b.id)||b.id==='history').map(b=>{
  const original=b.id==='history'?source[companionIndex++]:null;
  return {index:b.index,id:b.id==='history'?String(original?.id??'companion-history:'+companionIndex):b.id.slice(5),role:b.role||messages[b.index]?.role};
 });
 const firstDynamic=blocks.filter(b=>b.layer==='D').reduce((n,b)=>Math.min(n,b.index),messages.length);
 const start=Number.isInteger(assembly.historyStart)?assembly.historyStart:history[0]?.index??firstDynamic;
 const end=Number.isInteger(assembly.historyEnd)?assembly.historyEnd:history.length?history.at(-1).index+1:start;
 const scene=blocks.find(b=>b.layer==='S');
 return {chatId:chat.id,epoch:chat.contextWindow?.startId||source[0]?.id||chat.messages[0]?.id||'initial',
  permanentEnd:scene?scene.index:Math.max(0,start),sceneEnd:scene?scene.index+1:null,
  historyStart:Math.max(0,start),historyEnd:Math.max(0,end),historyMessageIds:history,
  blockIds:[...byIndex].map(([index,b])=>({index,id:b.id,layer:b.layer}))};
}
const cachePreviousRequestMessagesV029=companionRequestMessages;
companionRequestMessages=async function(chat,options={}){
 if(!options.preview){const local=await cacheLoadLocalV029(chat);local.record=null;await cachePrepareV029(chat,options);}
 const messages=await cachePreviousRequestMessagesV029(chat,options);
 const assembly=tavernAssemblyV025.get(chat)||companionAssemblyResults.get(chat);
 cacheMessagesV029.set(messages,{chat,options,assembly,boundaries:cacheBoundariesForV029(chat,messages,assembly)});
 return messages;
};
window.cacheBoundariesV029=messages=>cacheMessagesV029.get(messages)?.boundaries||null;
window.cacheRequestObservedV029=function(config,options){
 if(options.kind!=='chat')return;
 const context=cacheMessagesV029.get(options.messages);if(!context||context.options.preview)return;
 const {chat}=context,prepared=cachePreparedV029.get(chat);
 const local=prepared?.local||cacheLocalV029.get(chat.id);
 if(!local)return;
 const text=CacheLayoutV029.serialize(config.payload.messages),common=CacheLayoutV029.prefix(local.last,text);
 const record={at:iso(),mode:chat.cacheSceneV029?.mode||'history',model:config.payload.model,
  chars:common.chars,tokens:common.tokens,available:common.available,totalChars:Array.from(text).length,
  totalTokens:CacheLayoutV029.tokens(text),previousAt:local.at,previousModel:local.lastModel,alternatives:{}};
 const clock=cacheClockV029,deadline=clock()+Math.max(0,50-(prepared?.simulationMs||0));
 if(local.simulationSkipped)for(const mode of CacheLayoutV029.MODES)if(mode!==record.mode)record.alternatives[mode]={skipped:true,reason:'本地模拟超过 50 ms，已跳过'};
 if(prepared){
  const {frame,state,entries,world,boundary}=prepared,prefs=cachePrefsV029();
  for(const mode of CacheLayoutV029.MODES){
   if(mode===record.mode)continue;
   try{
    if(clock()>deadline)throw Error('timeout');
    let virtual=local.virtual[mode]?.state||CacheLayoutV029.fresh('history',frame.epoch);
    virtual.stats=clone(state.stats);virtual.turnIds=[...state.turnIds];
    if(boundary){
     const proposed=cacheFillSceneV029(CacheLayoutV029.candidate(virtual,entries,world.triggered,{...prefs,mode}),frame,clone(chat));
     let frames=[...local.frames.filter(f=>f.turnId!==frame.turnId&&f.model===frame.model),frame].slice(-(prefs.n+1));
     const bootstrap=frames.length<2&&boundary==='new-chat';if(bootstrap)frames=cacheBootstrapV029(frame,prefs.n);
     const retained=CacheLayoutV029.retainedScene(virtual,entries);
     const estimate=CacheLayoutV029.compare(frames,retained,proposed,cachePriceV029({...profile(),model:frame.model}),{bootstrap});
     virtual=CacheLayoutV029.decide(virtual,proposed,{...prefs,mode},estimate,boundary,entries).state;
    }
    const simulated=CacheLayoutV029.arrange(frame,mode==='history'?[]:virtual.scene);
    const computed=CacheLayoutV029.serialize(cacheSceneDynamicV029({...simulated,currentState:prepared.base.currentState,depthRows:prepared.base.depthRows},mode==='history'?[]:virtual.scene,clone(chat)).messages);
    const value=CacheLayoutV029.prefix(local.virtual[mode]?.last,computed);
    if(clock()>deadline)throw Error('timeout');
    record.alternatives[mode]={chars:value.chars,tokens:value.tokens,available:value.available,totalTokens:CacheLayoutV029.tokens(computed),activeMode:virtual.mode};
    local.virtual[mode]={state:virtual,last:computed};
   }catch{record.alternatives[mode]={skipped:true,reason:clock()>deadline?'本地模拟超过 50 ms，已跳过':'组装失败，已跳过'};}
  }
  // Keep the factual frame once per turn; retries may have different real-time
  // guidance but must not multiply promotion counters.
  local.frames=[...local.frames.filter(f=>f.turnId!==frame.turnId),frame].slice(-(prefs.n+1));
  local.virtual[record.mode]={state:clone(state),last:text};
 }
 local.last=text;local.at=record.at;local.lastModel=record.model;
 local.record=record;
 void cacheSaveLocalV029(chat,local);
};
const cachePreviousRetrievedV029=tavernRetrievedV025;
tavernRetrievedV025=function(chat,message){
 cachePreviousRetrievedV029(chat,message);
 const record=cacheLocalV029.get(chat.id)?.record;
 if(record)message.cacheEstimateV029=clone(record);
};
async function cacheReevaluateV029(){
 if(!currentChat||!idle())return;
 if(typeof tavernPreparePromptRegexV029==='function')await tavernPreparePromptRegexV029(currentChat,{preview:true});
 await cachePrepareV029(currentChat,{manual:true});
 showToast(currentChat.cacheSceneV029?.decisions?.at(-1)?.reason||'目前没有可重新评估的世界书。');
}
async function cacheRetreatV029(c=currentCharacter){
 if(!c||!idle())return;
 await roleWriteV027(c.id,role=>{role.tavern={...role.tavern,cacheLayoutV029:{...cachePrefsV029(role),mode:'history'}};});
 await reloadCharacters();
 if(currentChat?.characterId===c.id){
  const old=currentChat.cacheSceneV029||CacheLayoutV029.fresh();
  currentChat.cacheSceneV029=CacheLayoutV029.decide(old,[],{...cachePrefsV029(c),mode:'history'},null,'manual-retreat').state;
  currentChat.cacheSceneV029.desiredMode='history';cachePreparedV029.delete(currentChat);await persistChat(currentChat);
 }
 showToast('已退回历史优先，下一次发送恢复原来的世界书布局。');
}


