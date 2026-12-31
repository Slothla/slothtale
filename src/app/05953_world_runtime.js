// The dice, validation, and replay are kept independent of networking and UI.
globalThis.MizukiWorld = (()=>{
 const tiers=[
  {id:'none',name:'无事',weight:70},
  {id:'minor',name:'小事',weight:20},
  {id:'mid',name:'中事',weight:8},
  {id:'major',name:'大事',weight:2,globalCooldown:8}
 ];
 const levels={quiet:5,normal:10,lively:18};
 const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const token=x=>typeof x==='string'&&/^[\p{L}\p{N}_-]{1,60}$/u.test(x)&&!['__proto__','constructor','prototype'].includes(x);
 const limit=(x,n)=>Array.from(typeof x==='string'?x:'').slice(0,n).join('');
 const scalar=x=>['string','number','boolean'].includes(typeof x);
 function validate(w){
  const check=(ok,path)=>{if(!ok)throw Error(path+' 格式无效')};
  const weight=x=>Number.isFinite(x)&&x>=0&&x<=10000&&Math.abs(x*100-Math.round(x*100))<1e-7;
  const cooldown=x=>Number.isSafeInteger(x)&&x>=0&&x<=10000;
  check(object(w)&&w.version===1,'version');
  check(w.enabled===undefined||typeof w.enabled==='boolean','enabled');
  check(w.setting===undefined||typeof w.setting==='string','setting');
  const table=w.tiers??tiers;
  check(Array.isArray(table)&&table.length===4,'tiers');
  for(const [i,t] of table.entries()){
   check(object(t)&&t.id===tiers[i].id&&typeof t.name==='string'&&t.name.trim()&&weight(t.weight),'tiers['+i+']');
   check(t.globalCooldown===undefined||cooldown(t.globalCooldown),'tiers['+i+'].globalCooldown');
  }
  check(table.some(t=>t.weight>0),'tiers 权重总和');
  check(object(w.state??{}),'state');
  for(const [k,v] of Object.entries(w.state??{}))check(token(k)&&scalar(v),'state.'+k);
  const visible=w.visibleFields??[];
  check(Array.isArray(visible)&&visible.every(token),'visibleFields');
  check(Array.isArray(w.events)&&w.events.length<=200,'events');
  const ids=new Set();
  for(const [i,e] of w.events.entries()){
   const path='events['+i+']';
   check(object(e)&&token(e.id)&&!ids.has(e.id)&&table.slice(1).some(t=>t.id===e.tier),path+'.id / tier');
   ids.add(e.id);
   check(weight(e.weight)&&cooldown(e.cooldown??0)&&typeof e.prompt==='string'&&e.prompt.trim(),path+'.weight / cooldown / prompt');
   if(e.when!==undefined){
    check(object(e.when),path+'.when');
    for(const [type,valid] of [['state',Object.keys(w.state??{})],['fields',visible]]){
     const refs=e.when[type]??{};check(object(refs),path+'.when.'+type);
     for(const [k,v] of Object.entries(refs))check(valid.includes(k)&&(scalar(v)||Array.isArray(v)&&v.every(scalar)),path+'.when.'+type+'.'+k);
    }
   }
  }
  check(w.stateNote===undefined||typeof w.stateNote==='string','stateNote');
  const sc=w.sceneExcerpt;
  check(sc===undefined||object(sc)&&typeof sc.enabled==='boolean'&&(sc.chars===undefined||Number.isSafeInteger(sc.chars)&&sc.chars>=1&&sc.chars<=4000),'sceneExcerpt');
  return w;
 }
 function integer(n,fill=a=>crypto.getRandomValues(a)){
  if(!Number.isSafeInteger(n)||n<1||n>2**32)throw RangeError('无效的骰子范围');
  const word=new Uint32Array(1),ceiling=Math.floor(2**32/n)*n;
  do {fill(word)} while(word[0]>=ceiling);
  return word[0]%n;
 }
 function weighted(rows,weight,fill){
  const weights=rows.map(weight),sum=weights.reduce((a,b)=>a+b,0);
  if(!sum)return null;
  const roll=integer(sum,fill);
  let remainder=roll;
  for(let i=0;i<rows.length;i++){
   if(remainder<weights[i])return {value:rows[i],roll,total:sum};
   remainder-=weights[i];
  }
 }
 function choose(w,turns,state,fields,level,fill){
  const table=w.tiers??tiers;
  const drawn=weighted(table,t=>Math.round(t.weight*100)*(t.id==='none'?10:(levels[level]??10)),fill);
  const blocked=(rule,read)=>Object.entries(rule||{}).some(([k,v])=>!Object.hasOwn(read,k)||!(Array.isArray(v)?v:[v]).some(x=>String(x)===String(read[k])));
  const recent=(n,test)=>n>0&&turns.slice(-n).some(t=>t.world?.text&&test(t.world));
  const result={roll:drawn.roll,rollTotal:drawn.total,drawnTier:drawn.value.id,tier:'none',tierName:table[0].name,eventId:null,candidates:0};
  for(let i=table.indexOf(drawn.value);i>0;i--){
   const t=table[i];
   if(recent(t.globalCooldown??(t.id==='major'?8:0),e=>e.tier===t.id))continue;
   const candidates=w.events.filter(e=>e.tier===t.id&&e.weight>0&&!recent(e.cooldown,v=>v.eventId===e.id)&&!blocked(e.when?.state,state)&&!blocked(e.when?.fields,fields));
   const item=weighted(candidates,e=>Math.round(e.weight*100),fill);
   if(item)return {...result,tier:t.id,tierName:t.name,eventId:item.value.id,candidates:candidates.length,eventRoll:item.roll,eventTotal:item.total};
  }
  return result;
 }
 function cleanDelta(initial,delta){
  const clean=Object.create(null);
  if(object(delta))for(const [k,v] of Object.entries(delta)){
   if(!Object.hasOwn(initial,k))continue;
   const text=object(v)||Array.isArray(v)?JSON.stringify(v):String(v);
   clean[k]=limit(text,200);
  }
  return clean;
 }
 function replay(initial,messages){
  const state=Object.fromEntries(Object.entries(initial).map(([k,v])=>[k,limit(String(v),200)]));
  for(const m of messages)if(m.role==='user'&&m.world?.text)Object.assign(state,cleanDelta(initial,m.world.stateDelta));
  return state;
 }
 function parseLoose(text){
  const source=String(text??'').replace(/^\uFEFF/,'').trim();
  try{return JSON.parse(source)}catch{}
  const unfenced=source.replace(/^```[a-zA-Z]*\s*\n?/,'').replace(/\n?```\s*$/,'').trim();
  try{return JSON.parse(unfenced)}catch{}
  const first=unfenced.indexOf('{'),last=unfenced.lastIndexOf('}');
  if(first<0||last<=first)throw Error('世界模型没有返回 JSON 对象');
  for(let start=first;start<last;start=unfenced.indexOf('{',start+1)){
   if(start<0)break;
   let depth=0,inString=false,escaped=false;
   for(let i=start;i<=last;i++){
    const c=unfenced[i];
    if(inString){
     if(escaped)escaped=false;
     else if(c.charCodeAt(0)===92)escaped=true;
     else if(c==='"')inString=false;
    }else if(c==='"')inString=true;
    else if(c==='{')depth++;
    else if(c==='}'&&--depth===0){try{return JSON.parse(unfenced.slice(start,i+1))}catch{break}}
   }
  }
  throw Error('世界模型没有返回可识别的 JSON 对象');
 }
 function output(text,initial){
  const data=parseLoose(text);
  if(object(data)&&data.stateDelta===undefined)data.stateDelta={};
  if(!object(data)||typeof data.text!=='string'||!data.text.trim()||!object(data.stateDelta))throw Error('世界模型 JSON 格式无效');
  return {text:limit(data.text.trim(),400),stateDelta:cleanDelta(initial,data.stateDelta),hint:limit(data.hint,200)};
 }
 const template=()=>({version:1,enabled:true,setting:'',tiers:structuredClone(tiers),state:{},visibleFields:[],events:[],stateNote:'',sceneExcerpt:{enabled:false,chars:400}});
 return {validate,integer,choose,replay,output,parseLoose,template,limit};
})();

const World=globalThis.MizukiWorld;
const worldKey='mizuki_world';
async function worldRequest(messages,parentSignal,onUsage){
 const s=state.settings,follow=s.worldProvider==='follow',p=follow?trackerProfile():clone(s.profiles[s.worldProvider]||profile());
 if(!follow)p.model=s.worldModel?.trim()||p.model;
 const key=keyFor(p)||(p.rememberKey?await db.getSecret(secretId(p)):'');
 const controller=new AbortController(),abort=()=>controller.abort();
 if(parentSignal?.aborted)abort();else parentSignal?.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(abort,Number(s.worldTimeoutMs)||20000);
 try{
  const r=await API.request({profile:p,settings:{worldTemperature:s.worldTemperature},key,kind:'world',stream:false,maxTokens:Number(s.worldMaxTokens)||800,messages,signal:controller.signal,onUsage});
  if(!r.text?.trim()||r.refusal||['length','content_filter'].includes(r.finishReason))throw Error('世界模型未返回完整 JSON');
  return {response:r,model:r.model||p.model,configuredModel:p.model,provider:p.id};
 }finally{clearTimeout(timer);parentSignal?.removeEventListener('abort',abort)}
}
function worldUsage(event){
 if(!event?.model)return '';
 let cost=typeof event.cost==='number'?' · US$'+event.cost.toFixed(6):t(' · 费用未返回');
 const u=event.usage;
 if(event.cost==null&&Number.isFinite(u?.prompt_tokens)&&Number.isFinite(u?.completion_tokens)){
  const hit=u.prompt_cache_hit_tokens??0,miss=u.prompt_tokens-hit,out=u.completion_tokens;
  const price=(input,cache,output)=>(miss*input+hit*cache+out*output)/1e6;
  if(event.provider==='deepseek'&&event.configuredModel==='deepseek-flash')cost=t(' · 估算 US$')+price(.15,.003,.6).toFixed(6)+'–'+price(.3,.006,1.2).toFixed(6);
  if(event.provider==='openrouter'&&event.configuredModel==='xiaomi/mimo-v2.6-pro')cost=t(' · Xiaomi 路由参考 US$')+price(.435,.0036,.87).toFixed(6)+t('（实际路由价格可能不同）');
 }
 return t('世界 · ')+event.model+' · '+Usage.format(event.usage)+cost;
}
function worldCard(container,chat,user){
 const table=worldTable(),event=user.world;
 if(!table||!event?.text)return;
 const card=wsEl(container,'details',null,'world-event');
 wsEl(card,'summary',t('🌍 世界事件（{tier}） · {text}',{tier:event.tierName,text:event.text}));
 wsEl(card,'p',t('骰子 {roll} / {max} · 抽中档位 {tier} · 候选 {choices} · 事件 {id}',{roll:event.roll,max:event.rollTotal-1,tier:event.drawnTier,choices:event.candidates,id:event.eventId}));
 if(event.eventRoll!==undefined)wsEl(card,'p',t('事件骰子 {roll} / {max}',{roll:event.eventRoll,max:event.eventTotal-1}));
 wsEl(card,'p',Object.entries(event.stateDelta||{}).map(([k,v])=>k+' → '+v).join(' · ')||t('世界状态无变化'));
 wsEl(card,'p',worldUsage(event),'help');
 wsButton(card,t('编辑事件'),async()=>{
  if(!idle())return;
  const text=(await sitePrompt(t('编辑这一轮的世界事件'),event.text,t('编辑世界事件'),{multiline:true}))?.trim();if(!text)return;
  await db.snapshotChat(chat,SnapshotReason.editEvent);event.text=World.limit(text,400);await persistChat(chat);renderAll();
 });
 wsButton(card,t('删除事件'),async()=>{
  if(!idle()||!(await siteConfirm(t('删除该事件及其世界状态变化？'),undefined,undefined,{danger:true})))return;
  await db.snapshotChat(chat,SnapshotReason.deleteEvent);
  user.world={...event,tier:'none',tierName:'无事',text:'',stateDelta:{},hint:'',deleted:true};diceInvalidate(chat);await persistChat(chat);renderAll();await diceRecalculate(chat,currentCharacter);
 },'danger');
}
