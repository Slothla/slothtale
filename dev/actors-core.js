// NPCs and progress clocks are pure data rules; no model, DOM, or storage access.
const Actors=(()=>{
 const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const scalar=x=>typeof x==='string'||typeof x==='boolean'||Number.isFinite(x);
 const int=x=>Number.isSafeInteger(x);
 const key=x=>typeof x==='string'&&/^[\p{L}\p{N}_-]{1,60}$/u.test(x)&&!['__proto__','constructor','prototype'].includes(x);
 const clone=x=>structuredClone(x);
 const check=(ok,message)=>{if(!ok)throw Error(message)};
 const knownFields=fields=>Array.isArray(fields)?Object.fromEntries(fields.map(f=>[f.key,f])):fields;
 const entityTemplate=id=>({id,name:'新 NPC',kind:'npc',about:'',init:{status:'',location:''},tick:{every:'turns',n:4,when:{state:{},fields:{}}},surface:{locationField:'',manual:true},conflict:'player',reads:[],enabled:true});
 const clockTemplate=id=>({id,name:'新进度钟',segments:6,init:0,advance:[{by:'turns',n:5,step:1}],onFull:{inject:'',roll:null,surface:null,writeState:{}},afterFull:'reset',visible:false,conflict:'world',enabled:true});
 const validConflict=x=>['player','world','character'].includes(x??'player');
 function validateWhen(when,state,reads){
  if(when===undefined)return;
  check(obj(when),'更新条件应为对象');
  for(const [type,allowed] of [['state',Object.keys(state||{})],['fields',reads]]){
   const refs=when[type]??{};
   check(obj(refs)&&Object.entries(refs).every(([k,v])=>allowed.includes(k)&&(Array.isArray(v)?v.every(scalar):scalar(v))),'更新条件只能读取已声明状态及授权字段');
  }
 }
 function validateTime(timeField,fields){
  if(!timeField)return;
  check(key(timeField),'故事时间字段 ID 无效');
  const f=knownFields(fields);
  if(f)check(own(f,timeField)&&['time','counter','number','meter'].includes(f[timeField].type),'故事时间字段须为已声明的时间或数字字段');
 }
 function validateEntity(entity,table,fields){
  check(obj(entity)&&key(entity.id)&&typeof entity.name==='string'&&!!entity.name.trim(),'NPC 需要有效的 ID 和名字');
  check(['npc','faction'].includes(entity.kind??'npc'),'NPC 类型应为 npc 或 faction');
  check(typeof (entity.about??'')==='string','NPC 简介应为文字');
  check(obj(entity.init)&&typeof entity.init.status==='string'&&typeof entity.init.location==='string','NPC 初始状态和初始位置应为文字');
  check(entity.enabled===undefined||typeof entity.enabled==='boolean','NPC 启用状态应为布尔值');
  check(validConflict(entity.conflict),'NPC 冲突策略无效');
  const reads=entity.reads??[],f=knownFields(fields);
  check(Array.isArray(reads)&&reads.every(k=>key(k)&&(!f||own(f,k)))&&new Set(reads).size===reads.length,'NPC 读取字段无效或不存在');
  const tick=entity.tick??{};
  check(obj(tick)&&['turns','storyTime'].includes(tick.every??'turns')&&int(tick.n??4)&&(tick.n??4)>0&&(tick.manual===undefined||typeof tick.manual==='boolean'),'NPC 更新频率无效');
  validateTime(tick.timeField,fields);
  validateWhen(tick.when,table.state,reads);
  const surface=entity.surface??{};
  check(obj(surface)&&(surface.manual===undefined||typeof surface.manual==='boolean'),'NPC 浮上方式无效');
  if(surface.locationField){
   check(key(surface.locationField),'NPC 位置字段 ID 无效');
   if(f)check(own(table.state||{},surface.locationField)||own(f,surface.locationField),'NPC 位置字段不存在');
  }else check(surface.locationField===undefined||surface.locationField===null||surface.locationField==='','NPC 位置字段应为文字');
  return entity;
 }
 function validateClock(clock,table,fields){
  check(obj(clock)&&key(clock.id)&&typeof clock.name==='string'&&!!clock.name.trim(),'进度钟需要有效的 ID 和名称');
  check(int(clock.segments)&&clock.segments>=2&&clock.segments<=12,'进度钟格数必须在 2–12 之间');
  check(int(clock.init??0)&&(clock.init??0)>=0&&(clock.init??0)<=clock.segments,'进度钟初始格数无效');
  for(const k of ['enabled','visible'])check(clock[k]===undefined||typeof clock[k]==='boolean','进度钟 '+k+' 应为布尔值');
  check(validConflict(clock.conflict),'进度钟冲突策略无效');
  check(['reset','stay','disable'].includes(clock.afterFull??'reset'),'满格后的处理方式无效');
  check(Array.isArray(clock.advance),'进度钟推进规则应为列表');
  for(const [index,rule] of clock.advance.entries()){
   const at='推进规则 '+(index+1)+' · ';
   check(obj(rule)&&['turns','storyTime','dice','state','story'].includes(rule.by),at+'类型无效');
   if(rule.by==='story'){
    check(typeof rule.about==='string'&&!!rule.about.trim()&&int(rule.max??1)&&(rule.max??1)>=0,at+'剧情说明或最大推进格数无效');
   }else check(int(rule.step??1),at+'推进量应为整数，可为负数');
   if(['turns','storyTime'].includes(rule.by)){
    check(int(rule.n)&&rule.n>0,at+'间隔应为正整数');
    if(rule.by==='storyTime')validateTime(rule.timeField,fields);
   }else if(rule.by==='dice'){
    const item=table.items?.find(i=>i.id===rule.item);
    check(!!item,at+'引用的随机项不存在');
    if(Array.isArray(rule.when))check(rule.when.length>0&&rule.when.every(scalar),at+'骰子匹配列表无效');
    else {
     check(obj(rule.when)&&Object.keys(rule.when).length>0&&Object.keys(rule.when).every(k=>['min','max'].includes(k))&&Object.values(rule.when).every(Number.isFinite),at+'骰子条件须为结果列表或 min/max 范围');
     check(['integer','dice'].includes(item.kind),at+'min/max 条件只适用于整数和骰子表达式');
     check(rule.when.min===undefined||rule.when.max===undefined||rule.when.min<=rule.when.max,at+'结果范围无效');
    }
   }else if(rule.by==='state')check(key(rule.key)&&own(table.state||{},rule.key)&&scalar(rule.equals),at+'世界状态键或匹配值无效');
  }
  const full=clock.onFull??{};
  check(obj(full),'满格动作应为对象');
  check(full.inject===undefined||typeof full.inject==='string','满格注入应为文字');
  if(full.roll!=null&&full.roll!=='')check(key(full.roll)&&table.items?.some(i=>i.id===full.roll),'满格掷骰引用的随机项不存在');
  if(full.surface!=null&&full.surface!=='')check(key(full.surface)&&table.entities?.some(e=>e.id===full.surface),'满格浮上引用的 NPC 不存在');
  check(full.writeState===undefined||obj(full.writeState)&&Object.entries(full.writeState).every(([k,v])=>own(table.state||{},k)&&scalar(v)),'满格写入只能修改已声明的世界状态');
  return clock;
 }
 function initialEntities(table){
  return Object.fromEntries((table.entities||[]).map(e=>[e.id,{status:World.limit(e.init.status,120),location:World.limit(e.init.location,120),note:'',forced:false,present:false,source:'initial',round:0}]));
 }
 function initialClocks(table){
  return Object.fromEntries((table.clocks||[]).map(c=>[c.id,{filled:c.init??0,disabled:false,stopped:false,round:0}]));
 }
 function replay(table,messages){
  const entities=initialEntities(table),clocks=initialClocks(table),clockDefs=Object.fromEntries((table.clocks||[]).map(c=>[c.id,c]));
  let round=0;
  for(const m of messages||[]){
   if(m.role==='user')round++;
   for(const change of Array.isArray(m.entities)?m.entities:[]){
    if(!obj(change)||!own(entities,change.id))continue;
    const current=entities[change.id];
    for(const k of ['status','location','note'])if(typeof change[k]==='string')current[k]=World.limit(change[k],120);
    if(typeof change.forced==='boolean')current.forced=change.forced;
    if(typeof change.present==='boolean')current.present=change.present;
    if(['tick','story','manual'].includes(change.source))current.source=change.source;
    current.round=round;
   }
   for(const change of Array.isArray(m.clocks)?m.clocks:[]){
    if(!obj(change)||!own(clocks,change.id)||!int(change.after))continue;
    const current=clocks[change.id],cfg=clockDefs[change.id];
    current.filled=Math.min(cfg.segments,Math.max(0,change.after));
    if(typeof change.disabled==='boolean')current.disabled=change.disabled;
    if(typeof change.stopped==='boolean')current.stopped=change.stopped;
    current.round=round;
   }
  }
  return {entities,clocks};
 }
 function present(entity,current,trackerValues={},worldValues={}){
  if(entity.enabled===false||!current)return false;
  if(current.forced===true)return true;
  const field=entity.surface?.locationField;
  if(!field)return false;
  const raw=own(trackerValues,field)?trackerValues[field]:own(worldValues,field)?worldValues[field]:undefined;
  const text=x=>String(x??'').trim().toLocaleLowerCase();
  const location=text(current.location),player=text(obj(raw)&&own(raw,'value')?raw.value:raw);
  return !!location&&!!player&&location===player;
 }
 function diceMatches(rule,value){
  const when=rule?.when;
  if(Array.isArray(when))return when.some(v=>v===value);
  return obj(when)&&Object.keys(when).length>0&&typeof value==='number'&&Number.isFinite(value)&&
   (when.min===undefined||value>=when.min)&&(when.max===undefined||value<=when.max);
 }
 function advance(clock,current,contributions,round=0){
  const before=Math.max(0,Math.min(clock.segments,current?.filled??clock.init??0));
  const stopped=!!current?.stopped,disabled=!!current?.disabled;
  const active=clock.enabled!==false&&!stopped&&!disabled;
  const rows=active?(contributions||[]).filter(r=>obj(r)&&int(r.index)&&r.index>=0&&int(r.step)&&['turns','storyTime','dice','state','story'].includes(r.by)).map(clone):[];
  const sum=rows.reduce((n,r)=>n+BigInt(r.step),0n),end=BigInt(before)+sum;
  const full=active&&sum>0n&&end>=BigInt(clock.segments);
  const mode=clock.afterFull??'reset';
  const after=full?(mode==='reset'?0:clock.segments):Number(end<0n?0n:end>BigInt(clock.segments)?BigInt(clock.segments):end);
  const total=sum<=BigInt(Number.MAX_SAFE_INTEGER)&&sum>=BigInt(Number.MIN_SAFE_INTEGER)?Number(sum):sum.toString();
  return {id:clock.id,before,after,contributions:rows,total,full,disabled:disabled||(full&&mode==='disable'),stopped:stopped||(full&&mode==='stay'),actions:full?clone(clock.onFull||{}):{},round};
 }
 return {entityTemplate,clockTemplate,validateEntity,validateClock,initialEntities,initialClocks,replay,present,diceMatches,advance};
})();
