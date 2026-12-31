/* v0.29 cache integration. Local samples live in meta, never in the prompt.
 * The legacy assembler is the only source of history/depth/world-book semantics.
 */
const CacheLayoutV029=window.MizukiCacheLayoutV029;
const cacheLocalV029=new Map(),cacheMessagesV029=new WeakMap(),cachePreparedV029=new WeakMap();
const cacheModesV029=[['history',t('历史优先')],['worldbook',t('世界书优先')],['hybrid',t('混合@@缓存')]];
const cacheModeNameV029=mode=>cacheModesV029.find(row=>row[0]===mode)?.[1]||t('历史优先');
const cacheClockV029=()=>typeof performance==='object'?performance.now():Date.now();
const cachePrefsV029=(c=currentCharacter)=>CacheLayoutV029.settings(c?.tavern?.cacheLayoutV029);
const cachePriceKeyV029=(p=profile())=>[p.id,p.baseUrl,p.model].join('|');
function cachePriceV029(p=profile()){
 const own=state.settings.cachePricesV029?.[cachePriceKeyV029(p)];
 if(own&&['input','read','write'].every(k=>Number.isFinite(own[k])&&own[k]>=0))return {...own,source:'用户填写'};
 const model=p.model,flavor=p.apiFlavor||p.id;
 if(p.id==='openai'&&model==='gpt-5.6-sol')return {input:5,read:.5,write:6.25,source:'OpenAI 标准参考价'};
 if(p.id==='openai'&&model==='gpt-6.3-astra')return {input:8,read:.4,write:10,source:'OpenAI 标准参考价'};
 if(p.id==='anthropic'&&model==='claude-sonnet-4-6')return {input:3,read:.3,write:3.75,source:'Claude 5 分钟缓存参考价'};
 if(p.id==='gemini'&&model==='gemini-3.8-flash'){
  const input=rpPresetRates[model][0];return {input,read:flash38Intro?.075:.15,write:input,source:'Gemini 3.8 Flash 隐式缓存参考价'};
 }
 if(flavor==='openrouter'&&model==='google/gemini-3.8-flash')return {input:.825,read:.0825,write:.825,source:'Gemini 3.8 Flash 路由参考价'};
 if(flavor==='openrouter'&&model==='deepseek/deepseek-v3.2')return {input:.26,read:.13,write:.26,source:'DeepSeek V3.2 路由参考价；实际价格取决于服务商'};
 if(API.isHelium(p))return {input:1.5,read:.075,write:1.5,source:'Gemini Helium 隐式缓存参考价'};
 if(flavor==='openrouter'&&model==='google/gemini-4-argon')return {input:4,read:.2,write:4,source:'Google Vertex Argon 参考价'};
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
 let frames=local.frames.slice(-(cachePrefsV029(replyRole(chat)).n+1)),packed=CacheLayoutV029.pack(frames);
 while(JSON.stringify(packed).length>4*1024*1024&&frames.length>1){frames.shift();packed=CacheLayoutV029.pack(frames);}
 const saved={packed,virtual:local.virtual,at:local.at,lastModel:local.lastModel,last:local.last};
 if(JSON.stringify(saved).length>8*1024*1024){saved.packed=CacheLayoutV029.pack([]);saved.last=null;saved.virtual={};}
 try{await db.setMeta('cacheSamplesV029:'+chat.id,saved);}catch{local.notSaved=true;}
}
function cacheFrameV029(base,chat,rendered=new Map()){
 const shadow=clone(chat),triggered=[];
 const scripts=tavernScriptsV025(replyRole(chat));
 const scriptMacros=[...scripts.globalScripts,...scripts.characterScripts].some(script=>
  [script?.findRegex,script?.replaceString].some(value=>String(value??'').includes('{{')));
 for(const entry of base.world?.triggered||[]){
  const previous=rendered.get(String(entry.id));
  if(previous){triggered.push(previous);continue;}
  const dynamic=[],tail=tavernBookTextV025(entry,shadow,'tail',[]);
  // Prefix and tail differ only for macros. Reuse plain text, including regex output.
  const hasMacros=scriptMacros||[entry.title,entry.content].some(value=>String(value??'').includes('{{'));
  const prefix=hasMacros?tavernBookTextV025(entry,shadow,'prefix',dynamic):tail;
  triggered.push({id:String(entry.id),index:entry.index,title:entry.title,
   excluded:CacheLayoutV029.exclusion(entry),class:CacheLayoutV029.label(entry),
   source:{id:entry.id,title:entry.title,content:entry.content},
   tail,prefix,dynamic,
  });
  rendered.set(String(entry.id),triggered.at(-1));
 }
 return {messages:clone(base.messages),blocks:clone(base.blocks),historyStart:base.historyStart,historyEnd:base.historyEnd,
  triggerIndex:base.blocks.find(b=>b.kind==='triggered')?.index??-1,triggered,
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
  item.blocks.push(...extra.map((m,j)=>({id:'估算消息 '+i+':'+j,index:at+j,layer:'C',text:m.content,role:m.role,stability:'stable'})));
  if(item.triggerIndex>=at)item.triggerIndex+=extra.length;item.historyEnd+=extra.length;frames.push(item);
 }
 return frames;
}
const CACHE_REEVALUATE_TURNS_V029=5;
const cacheBaseAssembleV029=tavernAssembleRPV025;
async function cachePrepareV029(chat,options={}){
 if(chat.companion||replyRole(chat)?.mode==='companion'||!tavernActiveV025(chat)||tavernWorldModeV025(replyRole(chat),chat)==='librarian')return;
 const local=await cacheLoadLocalV029(chat),prefs=cachePrefsV029(replyRole(chat)),world=tavernWorldTurnV025(chat);
 if(!world)return;
 const entries=TavernWorldbookV025.normalizeEntries(tavernWorldEntriesV025(replyRole(chat),chat)),turn=chat.messages.findLast(m=>m.role==='user')?.id||chat.id+':opening';
 const epoch=chat.contextWindow?.startId||ContextWindow.tail(chat)[0]?.id||'initial';
 let state=chat.cacheSceneV029||CacheLayoutV029.fresh('history',epoch);
 // Existing conversations without settings remain history-first, including a
 // preview. A retry or rewritten answer never increments a turn twice.
 const freshTurn=!options.manual&&!state.turnIds.includes(String(turn));
 if(state.pending&&(state.pending.turn!==turn||options.manual)){
  if(state.pending.mode===prefs.mode&&state.pending.epoch===epoch){
   state={...state,mode:state.pending.mode,scene:CacheLayoutV029.retainedScene({scene:state.pending.scene},entries),revision:(state.revision||0)+1};
  }
  delete state.pending;
 }
 if(!options.manual)state=CacheLayoutV029.observe(state,entries,world.selected.map(e=>e.id),turn,iso());
 const newChat=!chat.messages.some(m=>m.role==='assistant'&&m.kind!=='greeting');
 if(freshTurn)state.roundsSinceEval=(state.roundsSinceEval||0)+1;
 const crossed=freshTurn&&world.triggered.some(e=>state.stats[String(e.id)]?.consecutive===prefs.k);
 const periodic=freshTurn&&state.roundsSinceEval>=CACHE_REEVALUATE_TURNS_V029;
 const automatic=crossed?'streak':periodic?'periodic':null;
 const boundary=options.manual?'manual':state.epoch!==epoch?'window-trim':!state.initialized&&newChat?'new-chat':automatic;
 const base=cacheBaseAssembleV029(chat,{...options,showLore:false,preview:true});
 // Prepare factual data once. Only optional counterfactual layouts have a time budget.
 const simulationStart=cacheClockV029(),rendered=new Map();
 const sceneIds=new Set(state.scene.map(row=>String(row.id)));
 for(const [id,stats] of Object.entries(state.stats))if(stats.region===2&&!sceneIds.has(id))stats.region=4;
 chat.cacheSceneV029=state;
 const frame=cacheFrameV029(base,chat,rendered);
 let decision={changed:false,reason:'等待下次调整时机'},estimate=null;
 if(boundary)state.roundsSinceEval=0;
 if(boundary&&(prefs.mode!=='history'||!automatic||options.manual)){
  const proposed=cacheFillSceneV029(CacheLayoutV029.candidate(state,entries,world.triggered,prefs),frame,chat);
  const sample=[...local.frames.filter(f=>f.turnId!==turn&&f.model===frame.model),frame].slice(-(prefs.n+1));
  const bootstrap=sample.length<2&&newChat,frames=bootstrap?cacheBootstrapV029(frame,prefs.n):sample;
  const selectedProfile={...profile(),model:frame.model};
  const retained=CacheLayoutV029.retainedScene(state,entries);
  estimate=CacheLayoutV029.compare(frames,retained,proposed,cachePriceV029(selectedProfile),{bootstrap});
  decision=CacheLayoutV029.decide(state,proposed,prefs,estimate,boundary,entries,world.triggered);
  if((boundary==='streak'||boundary==='periodic')&&decision.changed){
   state.pending={turn,epoch,mode:decision.state.mode,scene:decision.state.scene};
  }else state=decision.state;
  state.epoch=epoch;state.decisions=[...(state.decisions||[]),{at:iso(),boundary,changed:decision.changed,reason:decision.reason,estimate}].slice(-12);
 }
 state.initialized=true;state.desiredMode=prefs.mode;
 chat.cacheSceneV029=state;
 cachePreparedV029.set(chat,{frame,rendered,base,local,state,entries,world,boundary,estimate,options,simulationMs:cacheClockV029()-simulationStart});
 if(options.manual)await persistChat(chat);
}
function cacheSceneDynamicV029(result,scene,chat,rendered){
 if(!scene.length)return result;
 const dynamic=[...(result.currentState||[])];
 for(const row of scene){
  const match=rendered?.get(String(row.id));
  if(match)dynamic.push(...match.dynamic);
  else tavernBookTextV025(row.source,chat,'prefix',dynamic);
 }
 const unique=[...new Map(dynamic.map(row=>[row.key,row])).values()];
 if(!unique.length)return result;
 const content='[当前状态 · 宏]\n'+unique.map(row=>(row.label||row.macro)+'：'+row.value).join('\n');
 let block=result.blocks.find(b=>b.kind==='macroState');
 if(block){result.messages[block.index]={role:'system',content};block.text=content;}
 else{
  const depthIds=new Set((result.depthRows||[]).filter(row=>!row.depth).map(row=>row.id));
  const at=result.blocks.find(b=>depthIds.has(b.id))?.index??result.messages.length;
  result.messages.splice(at,0,{role:'system',content});
  result.blocks.forEach(b=>{if(b.index>=at)b.index++;});
  result.blocks.push({id:'当前状态（宏）',kind:'macroState',index:at,layer:'D',text:content,role:'system',stability:'dynamic'});
 }
 result.currentState=unique;return result;
}
tavernAssembleRPV025=function(chat,options={}){
 const base=cacheBaseAssembleV029(chat,options),state=chat.cacheSceneV029;
 if(chat.companion||!state?.scene?.length||state.mode==='history')return base;
 const prepared=cachePreparedV029.get(chat),fresh=!options.preview&&prepared&&prepared.world===base.world;
 const entries=fresh?prepared.entries:TavernWorldbookV025.normalizeEntries(tavernWorldEntriesV025(replyRole(chat),chat));
 const scene=CacheLayoutV029.retainedScene(state,entries);
 if(!scene.length)return base;
 const rendered=fresh?prepared.rendered:new Map();
 const frame=cacheFrameV029(base,chat,rendered);
 const result={...base,...CacheLayoutV029.arrange(frame,scene)};
 return cacheSceneDynamicV029(result,scene,chat,rendered);
};
function cacheBoundariesForV029(chat,messages,assembly){
 // Ordinary RP without an assembly must use B's generic history fallback;
 // a valid-looking descriptor with no IDs would suppress its checkpoints.
 if(!Array.isArray(assembly?.blocks))return null;
 const blocks=assembly.blocks;
 const source=chat.companion?[...(chat.companion.tail||[]),...ContextWindow.tail(chat,companionWindowStart(chat))]:[];
 let companionIndex=0;
 const history=blocks.filter(b=>b.messageId!==undefined||b.id==='history').map(b=>{
  const original=b.id==='history'?source[companionIndex++]:null;
  return {index:b.index,id:b.id==='history'?String(original?.id??'companion-history:'+companionIndex):b.messageId,role:b.role||messages[b.index]?.role};
 });
 const firstDynamic=blocks.filter(b=>b.layer==='D').reduce((n,b)=>Math.min(n,b.index),messages.length);
 const start=Number.isInteger(assembly.historyStart)?assembly.historyStart:history[0]?.index??firstDynamic;
 const end=Number.isInteger(assembly.historyEnd)?assembly.historyEnd:history.length?history.at(-1).index+1:start;
 const scene=blocks.find(b=>b.layer==='S');
 const summary=blocks.find(b=>b.kind==='summary');
 return {chatId:chat.id,epoch:companionWindowStart(chat)||source[0]?.id||chat.messages[0]?.id||'initial',
  permanentEnd:summary?.index??(scene?scene.index:Math.max(0,start)),sceneEnd:scene?scene.index+1:null,
  historyStart:Math.max(0,start),historyEnd:Math.max(0,end),historyMessageIds:history,
  blockIds:blocks.map(({index,id,layer})=>({index,id,layer}))};
}
// Native wire formats merge turns and lift system blocks. The preview's layer
// indices still address the original messages. The complete JSON stays native.
const previewAssemblyV029=previewCompanionRequest;
previewCompanionRequest=async function(options){
 const result=await previewAssemblyV029(options);
 if(result.sourceMessages)result.messages=result.sourceMessages;
 return result;
};
const cachePreviousRequestMessagesV029=companionRequestMessages;
companionRequestMessages=async function(chat,options={}){
 if(!options.preview){const local=await cacheLoadLocalV029(chat);local.record=null;await cachePrepareV029(chat,options);}
 const messages=await cachePreviousRequestMessagesV029(chat,options);
 const assembly=tavernAssemblyV025.get(chat)||companionAssemblyResults.get(chat);
 if(options.preview&&chat.companion&&assembly&&['anthropic','gemini'].includes(profile().id))assembly.sourceMessages=messages;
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
 const native=['anthropic','gemini'].includes(config.budgetInfo?.flavor);
 const text=CacheLayoutV029.serialize(native?options.messages:config.payload.messages),common=CacheLayoutV029.prefix(local.last,text);
 const record={at:iso(),mode:chat.cacheSceneV029?.mode||'history',model:config.payload.model??options.profile.model,
  chars:common.chars,tokens:common.tokens,available:common.available,totalChars:Array.from(text).length,
  totalTokens:CacheLayoutV029.tokens(text),previousAt:local.at,previousModel:local.lastModel,alternatives:{}};
 const clock=cacheClockV029,deadline=clock()+Math.max(0,50-(prepared?.simulationMs||0));
 if(prepared){
  const {frame,state,entries,world,boundary}=prepared,prefs=cachePrefsV029(replyRole(chat));
  for(const mode of CacheLayoutV029.MODES){
   if(mode===record.mode)continue;
   try{
    if(clock()>deadline)throw Error('timeout');
    let virtual=local.virtual[mode]?.state?clone(local.virtual[mode].state):CacheLayoutV029.fresh('history',frame.epoch);
    if(virtual.pending&&virtual.pending.turn!==frame.turnId){
     if(virtual.pending.epoch===frame.epoch){virtual.scene=virtual.pending.scene;virtual.mode=virtual.pending.mode;}
     delete virtual.pending;
    }
    virtual.stats=clone(state.stats);virtual.turnIds=[...state.turnIds];
    if(boundary){
     const proposed=cacheFillSceneV029(CacheLayoutV029.candidate(virtual,entries,world.triggered,{...prefs,mode}),frame,clone(chat));
     let frames=[...local.frames.filter(f=>f.turnId!==frame.turnId&&f.model===frame.model),frame].slice(-(prefs.n+1));
     const bootstrap=frames.length<2&&boundary==='new-chat';if(bootstrap)frames=cacheBootstrapV029(frame,prefs.n);
     const retained=CacheLayoutV029.retainedScene(virtual,entries);
     const estimate=CacheLayoutV029.compare(frames,retained,proposed,cachePriceV029({...profile(),model:frame.model}),{bootstrap});
     const choice=CacheLayoutV029.decide(virtual,proposed,{...prefs,mode},estimate,boundary,entries,world.triggered);
     if((boundary==='streak'||boundary==='periodic')&&choice.changed){
      virtual.pending={turn:frame.turnId,epoch:frame.epoch,mode:choice.state.mode,scene:choice.state.scene};
     }else virtual=choice.state;
    }
    const scene=mode==='history'?[]:CacheLayoutV029.retainedScene(virtual,entries);
    const simulated=CacheLayoutV029.arrange(frame,scene);
    const computed=CacheLayoutV029.serialize(cacheSceneDynamicV029({...simulated,currentState:prepared.base.currentState,depthRows:prepared.base.depthRows},scene,clone(chat),prepared.rendered).messages);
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
 showToast(cacheReasonTextV029(currentChat.cacheSceneV029?.decisions?.at(-1)?.reason)||t('目前没有可重新评估的世界书。'));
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
 showToast(t('已退回历史优先，下一次发送恢复原来的世界书布局。'));
}


