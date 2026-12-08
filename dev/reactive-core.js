// Pure response-dice rules. Crypto is the sole random source in production.
const Dice=(()=>{
 const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const scalar=x=>typeof x==='string'||typeof x==='boolean'||Number.isFinite(x);
 const key=x=>typeof x==='string'&&/^[\p{L}\p{N}_-]{1,60}$/u.test(x)&&!['__proto__','constructor','prototype'].includes(x);
 const text=x=>scalar(x)?String(x):JSON.stringify(x);
 const kinds=['integer','weighted','chance','dice','eventTable'];
 const outputs=['inject','model','state'];
 const conflicts={player:'（若与玩家本轮描述冲突，以玩家为准）',world:'（这件事已经发生；若与玩家描述冲突，用剧情合理地圆过去）',character:'（是否在意由角色自行判断）'};
 const template=()=>({version:3,enabled:true,setting:'',state:{},items:[],entities:[],clocks:[]});
 const itemTemplate=id=>({id,name:'新随机项',kind:'integer',min:1,max:6,meaning:'',trigger:{every:'turns',n:1,when:{state:{},fields:{}},manual:false},cooldown:0,output:'inject',template:'{result}',conflict:'player',reads:[],enabled:true});
 function migrate(old){
  if(old?.version===2)return validate({...structuredClone(old),version:3,entities:old.entities===undefined?[]:structuredClone(old.entities),clocks:old.clocks===undefined?[]:structuredClone(old.clocks)});
  if(old?.version===3)return validate(old);
  World.validate(old);
  const {tiers,events,visibleFields,state,enabled,setting,stateNote,sceneExcerpt}=old;
  const item={...itemTemplate('classic'),name:'经典世界事件',kind:'eventTable',output:'model',reads:visibleFields||[],table:{tiers:tiers||World.template().tiers,events}};
  return {...template(),enabled:enabled!==false,setting:setting||'',state:Object.fromEntries(Object.entries(state||{}).map(([k,init])=>[k,{init:text(init),note:k}])),items:[item],legacy:{stateNote:stateNote||'',sceneExcerpt:sceneExcerpt||{enabled:false,chars:400}}};
 }
 function expression(input){
  const m=String(input).replace(/\s/g,'').match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  if(!m)return null;
  const count=Number(m[1]),faces=Number(m[2]),modifier=Number(m[3]||0);
  if(count<1||count>20||faces<1||faces>1000||!Number.isSafeInteger(modifier)||!Number.isSafeInteger(count*faces+modifier))return null;
  return {count,faces,modifier};
 }
 function validateItem(item,state,fields){
  const fail=message=>{throw Error(message)};
  if(!obj(item)||!key(item.id)||typeof item.name!=='string'||!item.name.trim())fail('需要有效的 ID 和名称');
  if(!kinds.includes(item.kind))fail('随机类型无效');
  if(!outputs.includes(item.output)||!own(conflicts,item.conflict??'player'))fail('输出或冲突策略无效');
  if(item.enabled!==undefined&&typeof item.enabled!=='boolean')fail('启用状态应为布尔值');
  if(item.meaning!==undefined&&typeof item.meaning!=='string'||item.template!==undefined&&typeof item.template!=='string')fail('含义和模板应为文字');
  if(item.cooldown!==undefined&&(!Number.isSafeInteger(item.cooldown)||item.cooldown<0))fail('冷却应为非负整数');
  if(item.writeState&&!own(state,item.writeState))fail('写入的世界状态键不存在');
  if(item.stateValue!==undefined&&!scalar(item.stateValue))fail('固定写入值必须为文字、数字或布尔值');
  if(item.resultWhen!==undefined&&(!obj(item.resultWhen)||!Object.keys(item.resultWhen).length||Object.entries(item.resultWhen).some(([k,v])=>!['lte','gte','eq'].includes(k)||!scalar(v))))fail('结果条件支持 lte、gte 和 eq');
  if(!Array.isArray(item.reads??[])||!(item.reads??[]).every(key))fail('读取字段无效');
  const t=item.trigger??{};
  if(!obj(t)||!['turns','storyTime'].includes(t.every??'turns')||!Number.isSafeInteger(t.n??1)||(t.n??1)<1||t.manual!==undefined&&typeof t.manual!=='boolean')fail('触发频率或手动开关无效');
  if(t.timeField&&!key(t.timeField))fail('时间字段 ID 无效');
  if(fields&&t.every==='storyTime'&&t.timeField&&own(fields,t.timeField)&&!['time','counter','number','meter'].includes(fields[t.timeField].type))fail('故事时间字段要用时间或数字字段');
  validateWhen(t.when,state,item.reads??[]);
  if(item.kind==='integer'&&(!Number.isSafeInteger(item.min)||!Number.isSafeInteger(item.max)||item.min>item.max))fail('范围应为可精确表示的整数，且最大值不小于最小值');
  if(item.kind==='weighted'&&(!Array.isArray(item.options)||!item.options.length||item.options.some(o=>!obj(o)||!scalar(o.value)||!Number.isFinite(o.weight)||o.weight<0)||!item.options.some(o=>o.weight>0)))fail('选项必须有有效的值及非负权重，至少一项权重大于零');
  if(item.kind==='chance'&&(!Number.isFinite(item.chance)||item.chance<0||item.chance>100))fail('概率必须在 0–100 之间');
  if(item.kind==='dice'&&!expression(item.expr))fail('骰子表达式无效，每次最多 20 颗，每颗最多 1000 面');
  if(item.kind==='eventTable')World.validate({version:1,state:Object.fromEntries(Object.keys(state).map(k=>[k,''])),visibleFields:item.reads??[],...(item.table||{})});
  return item;
 }
 function validateWhen(when,state,fields){
  if(when===undefined)return;
  if(!obj(when))throw Error('触发条件应为对象');
  for(const [kind,allowed] of [['state',Object.keys(state)],['fields',fields]]){
   const refs=when[kind]??{};
   if(!obj(refs)||Object.entries(refs).some(([k,v])=>!allowed.includes(k)||!(Array.isArray(v)?v.every(scalar):scalar(v))))throw Error('触发条件可用等于或列表，并只能读取已授权字段');
  }
 }
 function validate(table,fields){
  if(obj(table)&&table.version===2)table={...table,version:3,entities:table.entities??[],clocks:table.clocks??[]};
  if(!obj(table)||table.version!==3||!obj(table.state)||!Array.isArray(table.items))throw Error('世界表须为 version 3，并含 state 与 items');
  if(table.enabled!==undefined&&typeof table.enabled!=='boolean'||table.setting!==undefined&&typeof table.setting!=='string')throw Error('世界表开关或设定格式无效');
  for(const [k,v] of Object.entries(table.state))if(!key(k)||!obj(v)||!scalar(v.init)||v.note!==undefined&&typeof v.note!=='string')throw Error('状态 '+k+' 必须包含初始值');
  if(!Array.isArray(table.entities??[])||!Array.isArray(table.clocks??[]))throw Error('NPC 与进度钟应为列表');
  const ids=new Set();
  for(const [i,item] of table.items.entries()){
   try{
    validateItem(item,table.state,fields);
    if(ids.has(item.id))throw Error('ID 重复');
    if(item.surface!=null&&(!key(item.surface)||!table.entities?.some(e=>e.id===item.surface)))throw Error('浮上引用的 NPC 不存在');
    ids.add(item.id);
   }catch(e){throw Error('随机项 '+(i+1)+'（'+(item?.name||item?.id||'未命名')+'） · '+e.message)}
  }
  for(const [type,label,validateRow] of [['entities','NPC',Actors.validateEntity],['clocks','进度钟',Actors.validateClock]]){
   const seen=new Set();
   for(const [i,row] of (table[type]||[]).entries())try{
    validateRow(row,table,fields);
    if(seen.has(row.id))throw Error('ID 重复');
    seen.add(row.id);
   }catch(e){throw Error(label+' '+(i+1)+'（'+(row?.name||row?.id||'未命名')+'） · '+e.message)}
  }
  return table;
 }
 function draft(value,fields){
  const warnings=[],out=template();
  if(!obj(value))throw Error('未找到可用的世界表');
  if(value.version===1&&Array.isArray(value.events)){
   const old={...World.template(),...value,events:[]};
   for(const e of value.events){
    try{World.validate({...old,events:[...old.events,e]});old.events.push(e)}
    catch(error){warnings.push((e?.id||'事件')+' · '+error.message)}
   }
   return {table:migrate(old),warnings};
  }
  out.enabled=value.enabled!==false;out.setting=typeof value.setting==='string'?value.setting:'';
  if(obj(value.state))for(const [k,v] of Object.entries(value.state)){
   if(key(k)&&(scalar(v)||obj(v)&&scalar(v.init)))out.state[k]=obj(v)?{...v,init:v.init,note:typeof v.note==='string'?v.note:''}:{init:v,note:''};
   else warnings.push('状态 '+k+' · 初始值无效');
  }
  const merge=(base,value)=>value===undefined?base:obj(value)?{...base,...value}:value;
  // Entities have no random-item dependencies, so keep valid NPCs first. This
  // permits forward references from random items and clocks without accepting
  // a reference to an NPC that was later discarded.
  if(Array.isArray(value.entities))for(const [i,row] of value.entities.entries()){
   if(!obj(row)){warnings.push('NPC '+(i+1)+' · 格式无效');continue}
   const base=Actors.entityTemplate(key(row.id)?row.id:'entity_'+(i+1));
   const prepared={...base,...row,init:merge(base.init,row.init),tick:merge(base.tick,row.tick),surface:merge(base.surface,row.surface)};
   try{
    Actors.validateEntity(prepared,out,fields);
    if(out.entities.some(e=>e.id===prepared.id))throw Error('ID 重复');
    out.entities.push(prepared);
   }catch(error){warnings.push((prepared.name||prepared.id)+' · '+error.message)}
  }
  if(Array.isArray(value.items))for(const [i,item] of value.items.entries()){
   const base=itemTemplate(key(item?.id)?item.id:'item_'+(i+1));
   if(!obj(item)){warnings.push('随机项 '+(i+1)+' · 格式无效');continue}
   const defaults={weighted:{options:[{value:'无事',weight:1}]},chance:{chance:15},dice:{expr:'1d6'},eventTable:{table:{tiers:World.template().tiers,events:[]}}};
   const prepared={...base,...defaults[item.kind],name:'随机项 '+(i+1),...item,trigger:merge(base.trigger,item.trigger)};
   try{
    if(prepared.kind==='eventTable'&&obj(prepared.table)&&Array.isArray(prepared.table.events)){
     const source=prepared.table.events;prepared.table={...prepared.table,events:[]};
     for(const event of source){
      const candidate={...prepared,table:{...prepared.table,events:[...prepared.table.events,event]}};
      try{validateItem(candidate,out.state,fields);prepared.table.events.push(event)}
      catch(error){warnings.push((event?.id||'事件')+' · '+error.message)}
     }
    }
    validateItem(prepared,out.state,fields);
    if(out.items.some(item=>item.id===prepared.id))throw Error('ID 重复');
    if(prepared.surface!=null&&(!key(prepared.surface)||!out.entities.some(e=>e.id===prepared.surface)))throw Error('浮上引用的 NPC 不存在');
    out.items.push(prepared);
   }catch(error){warnings.push((prepared.name||prepared.id)+' · '+error.message)}
  }
  if(Array.isArray(value.clocks))for(const [i,row] of value.clocks.entries()){
   if(!obj(row)){warnings.push('进度钟 '+(i+1)+' · 格式无效');continue}
   const base=Actors.clockTemplate(key(row.id)?row.id:'clock_'+(i+1));
   const prepared={...base,...row,onFull:merge(base.onFull,row.onFull)};
   try{
    Actors.validateClock(prepared,out,fields);
    if(out.clocks.some(c=>c.id===prepared.id))throw Error('ID 重复');
    out.clocks.push(prepared);
   }catch(error){warnings.push((prepared.name||prepared.id)+' · '+error.message)}
  }
  return {table:out,warnings};
 }
 function randomBelow(total,fill=a=>crypto.getRandomValues(a)){
  if(total<1n)throw RangeError('空骰子范围');
  if(total<=4294967296n)return BigInt(World.integer(Number(total),fill));
  const bits=(total-1n).toString(2).length,words=new Uint32Array(Math.ceil(bits/32)),mask=(1n<<BigInt(bits))-1n;
  let roll;
  do{
   fill(words);roll=0n;
   for(const word of words)roll=(roll<<32n)|BigInt(word);
   roll&=mask;
  }while(roll>=total);
  return roll;
 }
 function decimals(values){
  const parts=values.map(v=>{
   const [s,e='0']=String(v).split(/e/i),[whole,fraction='']=s.split('.');
   return [BigInt(whole+fraction),Number(e)-fraction.length];
  });
  const common=Math.min(...parts.map(x=>x[1]));
  return parts.map(([n,e])=>n*10n**BigInt(e-common));
 }
 function matches(rule,state,fields){
  for(const [k,read] of [['state',state],['fields',fields]]){
   if(Object.entries(rule?.[k]||{}).some(([name,required])=>!own(read,name)||!(Array.isArray(required)?required:[required]).some(v=>text(v)===text(read[name]))))return false;
  }
  return true;
 }
 function draw(item,state,facts,history,activity,fill){
  let value,raw,points,classic,chosen;
  if(item.kind==='integer'){
   const roll=randomBelow(BigInt(item.max)-BigInt(item.min)+1n,fill);
   value=Number(BigInt(item.min)+roll);raw=roll.toString();
  }else if(item.kind==='dice'){
   const {count,faces,modifier}=expression(item.expr);
   points=Array.from({length:count},()=>Number(randomBelow(BigInt(faces),fill))+1);
   value=points.reduce((sum,n)=>sum+n,modifier);raw=points;
  }else if(item.kind==='chance'){
   const [hit,total]=decimals([item.chance,100]);
   const roll=randomBelow(total,fill);value=roll<hit;raw=roll.toString();
  }else if(item.kind==='weighted'){
   const weights=decimals(item.options.map(o=>o.weight)),roll=randomBelow(weights.reduce((a,b)=>a+b,0n),fill);
   let remainder=roll;
   chosen=weights.findIndex(w=>{if(remainder<w)return true;remainder-=w;return false});
   value=item.options[chosen].value;raw=roll.toString();
  }else{
   classic=World.choose(item.table,history,state,facts,activity,fill);raw=classic.roll;
   value=classic.eventId;chosen=item.table.events.find(e=>e.id===value);
  }
  const pass=item.resultWhen===undefined||Object.entries(item.resultWhen).every(([k,v])=>k==='eq'?text(value)===text(v):typeof value==='number'&&(k==='lte'?value<=Number(v):value>=Number(v)));
  const shown=typeof value==='boolean'?(value?'是':'否'):value==null?'无事':text(value);
  const active=pass&&!(item.kind==='chance'&&value===false)&&!(item.kind==='eventTable'&&!value);
  const writes=pass&&item.writeState&&(active||item.kind==='chance')?{[item.writeState]:World.limit(text(item.stateValue??shown),200)}:{};
  const result={id:item.id,name:item.name,kind:item.kind,value,raw,output:item.output,conflict:item.conflict||'player',writes,at:new Date().toISOString(),status:active&&item.output==='model'?'writing':'ready',accepted:active};
  if(points)result.points=points;
  if(item.kind==='integer')result.range=[item.min,item.max];
  if(item.kind==='dice')result.expr=item.expr;
  if(classic)result.classic=classic;
  if(item.kind==='weighted')result.option=chosen;
  if(active&&item.output==='inject')result.text=World.limit((item.template||'{result}').replaceAll('{result}',shown),400);
  return {result,prototype:chosen?.prompt,meaning:item.meaning||''};
 }
 function initial(table){
  return Object.fromEntries(Object.entries(table.state).map(([k,v])=>[k,{value:World.limit(text(v.init),200),source:'initial',round:0}]));
 }
 function apply(state,delta,source,round){
  for(const [k,v] of Object.entries(delta||{}))if(own(state,k)&&scalar(v))state[k]={value:World.limit(text(v),200),source,round};
 }
 function replay(table,messages){
  const state=initial(table);let round=0;
  for(const m of messages){
   if(m.role==='user'){
    round++;
    if(m.world?.text)apply(state,m.world.stateDelta,'dice',round);
    for(const item of m.dice||[])apply(state,item.writes,'dice',round);
   }
   if(m.role==='assistant')apply(state,m.diceStory,'story',round);
   for(const clock of m.clocks||[])if(clock.full)apply(state,clock.actions?.writeState,'clock',round);
   apply(state,m.diceManual,'manual',round);
  }
  return state;
 }
 const values=state=>Object.fromEntries(Object.entries(state).map(([k,v])=>[k,v.value]));
 return {own,obj,scalar,key,text,template,itemTemplate,migrate,validate,draft,randomBelow,expression,matches,draw,initial,apply,replay,values,conflicts};
})();
