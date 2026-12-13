/* v0.29 cache layout: pure local planning, no network, clock or card execution.
 * Prefix matching below is a deterministic text estimate, not a provider KV hit.
 */
(function(root,factory){
 const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;
 root.MizukiCacheLayoutV029=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const MODES=['history','worldbook','hybrid'];
 const DEFAULTS=Object.freeze({mode:'history',k:5,m:8,n:6,threshold:20});
 const own=(o,k)=>Object.prototype.hasOwnProperty.call(o||{},k);
 const copy=v=>JSON.parse(JSON.stringify(v));
 const str=v=>v==null?'':String(v);
 const number=(v,d,min,max)=>Number.isFinite(Number(v))&&v!==''&&v!=null?Math.min(max,Math.max(min,Number(v))):d;
 function settings(v={}){
  return {mode:MODES.includes(v.mode)?v.mode:'history',k:Math.trunc(number(v.k,5,1,100)),m:Math.trunc(number(v.m,8,1,100)),
   n:Math.trunc(number(v.n,6,2,24)),threshold:number(v.threshold,20,0,100)};
 }
 function label(entry){
  const saved=entry?.cacheClassV029??entry?.raw?.cacheClassV029??entry?.tavernRaw?.cacheClassV029;
  if(saved&&['background','conditional'].includes(saved.kind))return {kind:saved.kind,source:saved.source||'manual'};
  const text=str(entry?.content);
  const condition=/(检测到|当[^。\n]{0,100}时|如果|若(?:是|发现|用户|玩家|检测|出现)|一旦|仅当|除非|\b(?:if|whenever|unless|when)\b)/i.test(text);
  const instruction=/(必须|应当|应立即|需要|禁止|不得|不要|停止|立刻|立即|执行|切换|输出|回复|触发|只允许|必须避免|\b(?:must|shall|should|stop|never|do not|don't|respond|execute|switch|output|refuse|abort)\b)/i.test(text);
  return {kind:condition&&instruction?'conditional':'background',source:'heuristic'};
 }
 function exclusion(entry,{allowConditional=false}={}){
  if(entry?.constant)return '常驻条目保留在永久区';
  if(entry?.enabled===false)return '条目已停用';
  if(Number(entry?.position)===4||entry?.position==='atDepth'||entry?.position==='at_depth')return '深度注入保留原位';
  if((Array.isArray(entry?.group)?entry.group.length:str(entry?.group).trim()))return '互斥组保留原位';
  if(Number(entry?.probability??100)<100)return '概率条目保留原位';
  if(Number(entry?.sticky)>0||Number(entry?.cooldown)>0||Number(entry?.delay)>0)return '持续、冷却或延迟条目保留原位';
  if(!allowConditional&&label(entry).kind==='conditional')return '条件规则只在触发时发送';
  return '';
 }
 function fresh(mode='history',epoch=''){
  return {version:1,mode:MODES.includes(mode)?mode:'history',epoch,scene:[],stats:{},turnIds:[],revision:0,decisions:[]};
 }
 function observe(state,entries,selectedIds,turnId,at){
  const next=copy(state||fresh()),ids=new Set(selectedIds.map(str));
  if(next.turnIds.includes(str(turnId)))return next;
  for(const entry of entries){
   const id=str(entry.id),old=own(next.stats,id)?next.stats[id]:{},hit=ids.has(id);
   Object.defineProperty(next.stats,id,{enumerable:true,writable:true,configurable:true,value:{
    consecutive:hit?(Number(old.consecutive)||0)+1:0,misses:hit?0:(Number(old.misses)||0)+1,
    total:(Number(old.total)||0)+(hit?1:0),last:hit?at:old.last||null,
    region:next.scene.some(row=>row.id===id)?2:entry.constant?1:entry.position===4?3:4,
   }});
  }
  next.turnIds=[...next.turnIds,str(turnId)].slice(-1000);return next;
 }
 function retainedScene(state,entries){
  const byId=new Map(entries.map(e=>[str(e.id),e]));
  // An old frozen snapshot is no longer valid once its source changes or loses
  // scene eligibility. This is a semantic invalidation, not a cost optimization.
  return (state.scene||[]).filter(row=>{
   const entry=byId.get(str(row.id));
   return entry&&!exclusion(entry,{allowConditional:true})&&(!row.class||row.class.kind===label(entry).kind)&&entry.fingerprint===row.fingerprint&&str(row.source?.title??row.title)===str(entry.title);
  });
 }
 function candidate(state,entries,triggered,preferences){
  const prefs=settings(preferences),hits=new Set(triggered.map(e=>str(e.id)));
  if(prefs.mode==='history')return [];
  const keep=retainedScene(state,entries).filter(row=>{
   const stats=own(state.stats,row.id)?state.stats[row.id]:{};
   return prefs.mode==='hybrid'&&row.class?.kind!=='conditional'?Number(stats.misses||0)<prefs.m:hits.has(str(row.id));
  });
  const ids=new Set(keep.map(e=>str(e.id)));
  const add=triggered.filter(e=>!ids.has(str(e.id))&&!exclusion(e,{allowConditional:true})&&
   ((prefs.mode==='worldbook'&&label(e).kind!=='conditional')||Number(state.stats[str(e.id)]?.consecutive||0)>=prefs.k))
   .sort((a,b)=>(Number(a.index)||0)-(Number(b.index)||0));
  return [...keep,...add.map(e=>({id:str(e.id),index:e.index,fingerprint:e.fingerprint,title:e.title,
   source:{id:str(e.id),title:e.title,content:e.content},text:null,
   reason:prefs.mode==='worldbook'?'世界书优先 · 调整时触发':'连续触发 '+state.stats[str(e.id)].consecutive+' 轮',
   class:label(e)}))];
 }
 function textOnly(value){
  if(!Array.isArray(value))return value;
  if(value.every(part=>part&&part.type==='text'&&typeof part.text==='string'))return value.map(part=>part.text).join('');
  return value.map(part=>{if(!part||typeof part!=='object')return part;const v={...part};delete v.cache_control;delete v.prompt_cache_breakpoint;return v;});
 }
 function serialize(messages){
  return JSON.stringify((messages||[]).map(m=>{
   const row={...m,content:textOnly(m.content)};delete row.cache_control;delete row.prompt_cache_breakpoint;return row;
  }));
 }
 function tokens(value){
  const text=str(value),han=(text.match(/[\u3400-\u9fff\uf900-\ufaff]/g)||[]).length;
  return Math.ceil(han*1.3+(text.length-han)/3.7);
 }
 function prefix(previous,current){
  if(typeof previous!=='string')return {chars:0,tokens:0,available:false};
  let end=0,limit=Math.min(previous.length,current.length);
  while(end<limit&&previous.charCodeAt(end)===current.charCodeAt(end))end++;
  // Do not count half of a supplementary Unicode character.
  if(end&&end<current.length&&/[\uD800-\uDBFF]/.test(current[end-1]))end--;
  const text=current.slice(0,end);
  return {chars:Array.from(text).length,tokens:tokens(text),available:true,codeUnits:end};
 }
 function arrange(frame,scene=[]){
  if(!scene.length)return {messages:copy(frame.messages),blocks:copy(frame.blocks||[]),
   historyStart:frame.historyStart,historyEnd:frame.historyEnd,sceneEnd:null,permanentEnd:frame.historyStart-1};
  const ids=new Set(scene.map(row=>str(row.id))),remaining=frame.triggered.filter(e=>!ids.has(str(e.id)));
  const selected=new Map((frame.blocks||[]).map(b=>[b.index,b]));
  const messages=[],blocks=[];let historyStart=null,historyEnd=null,sceneEnd=null;
  const put=(message,block)=>{blocks.push({...block,index:messages.length,text:message.content,role:message.role});messages.push(copy(message));};
  for(let i=0;i<=frame.messages.length;i++){
   if(i===frame.historyStart){
    put({role:'system',content:'[场景世界书 · 背景资料]\n'+scene.map(e=>e.text).join('\n\n')},
     {id:'场景世界书（'+scene.length+' 条）',layer:'S',stability:'固定至下次调整'});
    sceneEnd=messages.length-1;historyStart=messages.length;
   }
   if(i===frame.historyEnd)historyEnd=messages.length;
   if(i===frame.messages.length)break;
   const block=selected.get(i)||{id:'消息 '+i,layer:'D'};
   if(i===frame.triggerIndex){
    if(remaining.length)put({role:'system',content:'[本轮世界书 · 背景资料]\n'+remaining.map(e=>e.tail).join('\n\n')},
      {...block,id:'触发世界书（'+remaining.length+' 条）'});
   }else put(frame.messages[i],block);
  }
  return {messages,blocks,historyStart,historyEnd,sceneEnd,permanentEnd:frame.historyStart-1};
 }
 function compare(frames,oldScene,newScene,price,{bootstrap=false}={}){
  if(price&&(![price.input,price.read,price.write].every(v=>Number.isFinite(v)&&v>=0)||price.read>=price.input))
   return {ok:false,reason:'缺少有效的模型缓存价格',samples:frames.length};
  if(frames.length<2)return {ok:false,reason:'本机可用样本不足，保持当前布局',samples:frames.length};
  const run=scene=>{
   let previous=null,cost=0,read=0,input=0;
   for(const frame of frames){
    const text=serialize(arrange(frame,scene).messages),total=tokens(text),common=prefix(previous,text).tokens;
    if(previous!==null){input+=total;read+=common;if(price)cost+=((total-common)*price.write+common*price.read)/1e6;}
    previous=text;
   }
   return {cost,read,input};
  };
  const keep=run(oldScene),change=run(newScene);
  if(!price){
   const share=result=>result.input?result.read/result.input:0;
   return {ok:true,samples:frames.length-1,bootstrap,keep,change,basis:'tokens',price:null,
    savings:100*(share(change)-share(keep))};
  }
  // A new scene has to be written once. Charging the full changed scene is a
  // conservative local estimate; it cannot promise provider retention or hits.
  const changed=serialize(oldScene.map(e=>({role:'system',content:e.text})))!==serialize(newScene.map(e=>({role:'system',content:e.text})));
  const rebuild=changed?tokens(newScene.map(e=>e.text).join('\n\n'))*Math.max(0,price.write-price.read)/1e6:0;
  change.cost+=rebuild;
  return {ok:true,samples:frames.length-1,bootstrap,keep,change,rebuild,
   savings:keep.cost>0?(keep.cost-change.cost)/keep.cost*100:0,price:copy(price)};
 }
 function decide(state,proposed,prefs,estimate,boundary,entries=null,triggered=null){
  const next=copy(state),options=settings(prefs);
  if(!boundary)return {state:next,changed:false,reason:'等待新对话、上下文裁剪或手动重新评估'};
  let retained=Array.isArray(entries)?retainedScene(next,entries):next.scene;
  if(triggered){
   const hits=new Set(triggered.map(entry=>str(entry.id)));
   retained=retained.filter(row=>row.class?.kind!=='conditional'||hits.has(str(row.id)));
  }
  const invalidated=next.scene.length-retained.length;
  next.scene=retained;
  const finish=(changed,reason)=>{
   if(changed){
    next.revision=(next.revision||0)+1;
    const byId=Array.isArray(entries)?new Map(entries.map(e=>[str(e.id),e])):null;
    for(const [id,value] of Object.entries(next.stats)){
     const entry=byId?.get(id);
     value.region=next.scene.some(e=>str(e.id)===id)?2:byId?(entry?.constant?1:Number(entry?.position)===4?3:4):value.region===2?4:value.region;
    }
   }
   return {state:next,changed,invalidated,reason:(invalidated?'已移除 '+invalidated+' 条已修改或不再符合资格的场景条目；':'')+reason};
  };
  const same=next.mode===options.mode&&JSON.stringify(next.scene)===JSON.stringify(proposed);
  if(same)return finish(invalidated>0,'场景区无需其他变化');
  const retreat=options.mode==='history'&&boundary==='manual-retreat';
  if(!retreat&&(!estimate?.ok||!Number.isFinite(estimate.savings)||estimate.savings<=options.threshold))
   return finish(invalidated>0,estimate?.reason||'换布局预计省不到 '+options.threshold+'%，先不换');
  next.mode=options.mode;next.scene=copy(proposed);
  return finish(true,retreat?'用户一键退回历史优先':(estimate.basis==='tokens'?'可缓存 token 占比预计提高 '+estimate.savings.toFixed(1)+' 个百分点':'预计节省 '+estimate.savings.toFixed(1)+'%')+' · '+boundary);
 }
 function pack(frames){
  const strings=[],index=new Map();
  const intern=text=>{if(!index.has(text)){index.set(text,strings.length);strings.push(text);}return index.get(text);};
  function walk(v){if(typeof v==='string')return {$text:intern(v)};if(Array.isArray(v))return v.map(walk);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,walk(x)]));return v;}
  return {version:1,frames:walk(frames),strings};
 }
 function unpack(value){
  if(value?.version!==1||!Array.isArray(value.strings)||!Array.isArray(value.frames))return [];
  let nodes=0;
  function walk(v){
   if(++nodes>150000)throw Error('cache sample limit');
   if(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===1&&own(v,'$text')){
    if(!Number.isSafeInteger(v.$text)||typeof value.strings[v.$text]!=='string')throw Error('invalid sample');
    return value.strings[v.$text];
   }
   if(Array.isArray(v))return v.map(walk);
   if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,walk(x)]));
   return v;
  }
  try{return walk(value.frames);}catch{return [];}
 }
 return Object.freeze({MODES,DEFAULTS,settings,label,exclusion,fresh,observe,retainedScene,candidate,serialize,tokens,prefix,arrange,compare,decide,pack,unpack});
});


