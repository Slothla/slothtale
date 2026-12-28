// v0.13 NPC and clock helpers. They share the existing settlement requests.
function actorHas(table){return !!(table&&((table.entities?.length||0)+(table.clocks?.length||0)))}
function actorCharacter(chat){
 if(replyFor(chat))return replyRole(chat);
 if(currentCharacter?.id===chat?.characterId||!chat?.characterId)return currentCharacter;
 return characters.find(c=>c.id===chat.characterId)||currentCharacter;
}
function actorView(chat,message){
 return !message||chat.messages.some(m=>m===message||message.id&&m.id===message.id)?chat:{...chat,messages:[...chat.messages,message]};
}
function actorCurrent(chat,table=worldTable(actorCharacter(chat),chat)){
 if(!chat||!table)return {entities:{},clocks:{},worldState:{},fields:{}};
 const value=Actors.replay(table,chat.messages),definition=trackerDefinition(actorCharacter(chat));
 const initial=definition?ODTracker.initial(definition):{};
 const saved=chat.messages.findLast(m=>m.trackerSnapshot?.values)?.trackerSnapshot.values;
 const fields={...initial,...(saved??chat.tracker?.values??{})};
 const worldState=Dice.values(Dice.replay(table,chat.messages));
 for(const entity of table.entities||[]){
  const current=value.entities[entity.id];
  current.recordedPresent=current.present;
  current.present=Actors.present(entity,current,fields,worldState);
 }
 return {...value,worldState,fields};
}
function actorEntry(entity,current,text,conflict){
 const description=[current.status,current.note].filter(Boolean).join('；');
 return {id:'entity:'+entity.id,entityId:entity.id,kind:'entity',name:entity.name,
  text:World.limit(text||entity.name+' 出现在这里：'+(description||'来到当前场景。'),400),
  output:'inject',status:'ready',conflict:conflict||entity.conflict||'player',writes:{},value:'在场',accepted:true,at:iso()};
}
function actorRefresh(chat,table,message,items,{source='story'}={}){
 if(!table||!message)return [];
 const view=actorView(chat,message),current=actorCurrent(view,table),changes=[];
 for(const entity of table.entities||[]){
  const value=current.entities[entity.id];
  if(value.present===value.recordedPresent)continue;
  const patch={id:entity.id,present:value.present,source:['tick','story','manual'].includes(source)?source:'story'};
  (message.entities??=[]).push(patch);changes.push(patch);
  if(value.present&&!items.some(i=>i.entityId===entity.id))items.push(actorEntry(entity,value));
  if(!value.present){
   // An already queued entrance is no longer valid if the character left before
   // the next player message consumes it.
   for(let i=items.length-1;i>=0;i--)if(items[i].entityId===entity.id)items.splice(i,1);
  }
 }
 return changes;
}
function actorForce(chat,table,message,id,items,text,conflict,source='story'){
 const entity=table?.entities?.find(e=>e.id===id&&e.enabled!==false);
 if(!entity||!message)return false;
 const view=actorView(chat,message),value=actorCurrent(view,table).entities[id];
 if(value.present)return false;
 (message.entities??=[]).push({id,forced:true,present:true,source:['tick','story','manual'].includes(source)?source:'story'});
 if(!items.some(i=>i.entityId===id))items.push(actorEntry(entity,value,text,conflict));
 return true;
}
function actorTimeField(chat,configured){
 if(configured)return configured;
 const fields=trackerDefinition(actorCharacter(chat))?.fields||[];
 return fields.find(f=>f.type==='time')?.key||fields.find(f=>['counter','number','meter'].includes(f.type))?.key;
}
function actorDue(entity,chat,end,state,facts){
 if(chat.messages[end]?.entityTicks?.includes(entity.id))return false;
 const trigger={every:'turns',n:4,...entity.tick};
 if(trigger.every==='storyTime')trigger.timeField=actorTimeField(chat,trigger.timeField);
 const messages=chat.messages.map(m=>({...m,diceTicks:m.entityTicks||[]}));
 return diceDue({id:entity.id,enabled:entity.enabled,trigger,cooldown:0},{...chat,messages},end,state,facts,false);
}
function actorClockContributions(clock,chat,end,chosen,worldState){
 const messages=chat.messages.slice(0,end+1),round=messages.filter(m=>m.role==='user').length;
 if(round===0)return [];
 const contributions=[];
 for(const [index,rule] of (clock.advance||[]).entries()){
  let due=false,step=rule.step??1;
  if(rule.by==='turns'||rule.by==='storyTime'){
   let last=-1;
   for(let i=0;i<end;i++)if(chat.messages[i].clocks?.some(c=>c.id===clock.id&&c.contributions?.some(r=>r.index===index)))last=i;
   const start=last<0?0:chat.messages.slice(0,last+1).filter(m=>m.role==='user').length;
   if(rule.by==='storyTime'){
    const field=actorTimeField(chat,rule.timeField),now=field?diceMinutes(chat.messages,field,end):null;
    due=now===null?round-start>=6:now-(last<0?0:diceMinutes(chat.messages,field,last)??0)>=rule.n;
   }else due=round-start>=rule.n;
  }else if(rule.by==='dice')due=chosen.some(draw=>{
   const result=draw.result??draw;
   return result.id===rule.item&&Actors.diceMatches(rule,result.value);
  });
  else if(rule.by==='state')due=Dice.own(worldState,rule.key)&&Dice.text(worldState[rule.key])===Dice.text(rule.equals);
  else if(rule.by==='story'){
   const raw=chat.messages[end]?.clockStory?.[clock.id]?.[index];
   step=typeof raw==='number'&&Number.isSafeInteger(raw)?Math.max(0,Math.min(rule.max??1,raw)):0;
   due=true;
  }
  if(due)contributions.push({index,by:rule.by,step});
 }
 return contributions;
}
function actorTrackerFields(chat,definition,startFields){
 const table=worldTable(actorCharacter(chat),chat),fields=[...startFields];
 if(!worldEnabled(chat,table)||!actorHas(table))return fields;
 const current=actorCurrent(chat,table),keys=new Set([...(definition?.fields||[]).map(f=>f.key),...fields.map(f=>f.id)]);
 const idFor=name=>{let id=name;while(keys.has(id))id+='_';keys.add(id);return id};
 for(const [index,entity] of (table.entities||[]).entries()){
  const value=current.entities[entity.id];
  if(entity.enabled===false||!value.present)continue;
  for(const property of ['status','location']){
   const id=idFor('mz_entity_'+index+'_'+property);
   fields.push({id,key:id,label:entity.name+'·'+(property==='status'?'状态':'位置'),value:value[property],type:'text',maxLength:120,readOnly:true,
    actorKind:'entity',entityId:entity.id,property,
    guidance:'Present NPC '+(property==='status'?'status':'location')+'. Update only from explicit actions or location in the character reply. If this NPC leaves, record its new location. Do not invent offstage activity.'});
  }
 }
 for(const [index,clock] of (table.clocks||[]).entries()){
  const value=current.clocks[clock.id];
  if(clock.enabled===false||value.disabled||value.stopped)continue;
  for(const [ruleIndex,rule] of (clock.advance||[]).entries())if(rule.by==='story'){
   const id=idFor('mz_clock_'+index+'_'+ruleIndex);
   fields.push({id,key:id,label:'clock·'+clock.name,value:0,type:'counter',min:0,max:rule.max??1,readOnly:true,
    actorKind:'clock',clockId:clock.id,ruleIndex,
    guidance:'Return the integer number of segments to advance from this reply only, from 0 to '+(rule.max??1)+'. Default 0. Do not return a cumulative total. Criterion: '+rule.about});
  }
 }
 // A single roster-free field lets explicit plot arrivals be recognized. It is
 // added only to a request that is already needed for another tracker field.
 if((table.entities||[]).some(e=>e.enabled!==false)&&(fields.length||(definition?.fields?.length||0))){
  const id=idFor('mz_scene_mentions');
  fields.push({id,key:id,label:'本轮新出现的人物或势力',value:'{"entities":[]}',type:'text',maxLength:1200,readOnly:true,actorKind:'mentions',
   guidance:'Only if the character reply explicitly shows a named person or faction newly entering the current scene, return JSON text {"entities":[{"name":"exact name from the reply","status":"explicit current action","location":"explicit location","present":true}]}. Otherwise return {"entities":[]}. Never infer who exists offstage, and never invent a name, event, status or location.'});
 }
 return fields;
}
function actorSplitTracker(updates,fields){
 const entities=new Map(),clocks={},mentions=[];
 for(const field of fields){
  if(!field.actorKind||!Dice.own(updates,field.id))continue;
  const raw=updates[field.id];delete updates[field.id];
  if(field.actorKind==='entity'&&typeof raw==='string'){
   const patch=entities.get(field.entityId)||{id:field.entityId};
   patch[field.property]=World.limit(raw,120);entities.set(field.entityId,patch);
  }else if(field.actorKind==='clock'){
   const value=typeof raw==='number'?raw:typeof raw==='string'&&/^\s*\d+\s*$/.test(raw)?Number(raw):NaN;
   if(Number.isSafeInteger(value))(clocks[field.clockId]??={})[field.ruleIndex]=Math.max(0,Math.min(field.max,value));
  }else if(field.actorKind==='mentions'){
   let parsed;
   try{parsed=typeof raw==='string'?World.parseLoose(raw):raw}catch{continue}
   if(!Dice.obj(parsed)||!Array.isArray(parsed.entities))continue;
   for(const row of parsed.entities.slice(0,12))if(Dice.obj(row)&&row.present===true&&typeof row.name==='string'&&row.name.trim()){
    const mention={name:World.limit(row.name.trim(),120),present:true};
    for(const k of ['status','location'])if(typeof row[k]==='string')mention[k]=World.limit(row[k],120);
    mentions.push(mention);
   }
  }
 }
 return {entities:[...entities.values()],clocks,mentions};
}
function actorApplyStory(chat,message,result){
 if(!result||!message)return;
 const table=worldTable(actorCharacter(chat),chat);if(!table)return;
 const view=actorView(chat,message),current=actorCurrent(view,table),normalize=x=>String(x??'').trim().toLowerCase();
 for(const change of result.entities||[]){
  const entity=table.entities?.find(e=>e.id===change.id&&e.enabled!==false),before=entity&&current.entities[entity.id];
  if(!entity||!before)continue;
  const patch={id:entity.id,source:'story'};
  for(const k of ['status','location'])if(typeof change[k]==='string'&&World.limit(change[k],120)!==before[k])patch[k]=World.limit(change[k],120);
  if(patch.location!==undefined){
   const field=entity.surface?.locationField;
   const player=field?(Dice.own(current.fields,field)?current.fields[field]:current.worldState[field]):undefined;
   if(!normalize(player)||normalize(patch.location)!==normalize(player))patch.forced=false;
  }
  if(Object.keys(patch).length>2)(message.entities??=[]).push(patch);
 }
 for(const mention of result.mentions||[]){
  const entity=table.entities?.find(e=>e.enabled!==false&&(normalize(e.name)===normalize(mention.name)||normalize(e.id)===normalize(mention.name)));
  if(!entity||actorCurrent(view,table).entities[entity.id].present)continue;
  const patch={id:entity.id,forced:true,source:'story'};
  for(const k of ['status','location'])if(typeof mention[k]==='string')patch[k]=World.limit(mention[k],120);
  (message.entities??=[]).push(patch);
 }
 for(const [id,values] of Object.entries(result.clocks||{})){
  const clock=table.clocks?.find(c=>c.id===id&&c.enabled!==false);if(!clock||!Dice.obj(values))continue;
  for(const [index,raw] of Object.entries(values)){
   const rule=clock.advance[Number(index)];
   if(rule?.by!=='story'||!Number.isSafeInteger(raw))continue;
   ((message.clockStory??={})[id]??={})[index]=Math.max(0,Math.min(rule.max??1,raw));
  }
 }
}
async function actorSurface(chat,id){
 if(!chat||!idle())return;
 const table=worldTable(actorCharacter(chat),chat),entity=table?.entities?.find(e=>e.id===id);
 if(!worldEnabled(chat,table)||!entity||entity.enabled===false||entity.surface?.manual!==true)return;
 const message=chat.messages.at(-1);if(!message)return;
 if(actorCurrent(chat,table).entities[id].present){showToast('这个 NPC 已经在场。');return}
 await db.snapshotChat(chat,'手动拉上 NPC 前');
 const pending=chat.pending??{afterMessageId:message.id,items:[],status:'ready'};
 pending.items??=[];
 if(!actorForce(chat,table,message,id,pending.items,undefined,undefined,'manual'))return;
 message.actorOutputs=[...(message.actorOutputs||[]).filter(i=>i.entityId!==id),...pending.items.filter(i=>i.entityId===id).map(i=>clone(i))];
 chat.pending=pending;pending.status=diceStatus(pending.items);
 await persistChat(chat);renderAll();
 showToast(entity.name+' 已在场，下一轮会带入这次登场。');
}

// Re-evaluate a reply from its pre-settlement state when the user explicitly
// retries the existing tracker request. Nothing here invokes a model.
function actorPrepareRetry(chat,message){
 const table=worldTable(actorCharacter(chat),chat);
 if(!message||!worldEnabled(chat,table)||!actorHas(table))return null;
 const names=['entities','clocks','clockStory','actorOutputs','actorRolls','diceStory','actorSettled','actorStageTicket','entityRequests'];
 const saved=Object.fromEntries(names.filter(k=>Dice.own(message,k)).map(k=>[k,clone(message[k])]));
 const pending=clone(chat.pending),manual=(message.entities||[]).filter(e=>e.source==='manual');
 const rowKey=row=>[row.ticket||'',row.modelId||row.id,!!row.forced].join('|');
 const pendingRolls=(chat.pending?.afterMessageId===message.id?chat.pending.items||[]:[]).filter(i=>!['entity','clock'].includes(i.kind));
 const source=message.actorRolls?.length?message.actorRolls:pendingRolls;
 const reuseItems=source.map(row=>clone(pendingRolls.findLast(i=>rowKey(i)===rowKey(row))||row));
 const checkpoint={messageId:message.id,saved,pending,hadPending:Dice.own(chat,'pending'),reuseItems,manual:clone(manual)};
 for(const key of names)delete message[key];
 if(manual.length)message.entities=clone(manual);
 if(chat.pending){
  // Existing dice text can still finish during the retry; keep its ticket. NPC
  // replies lose this turn's stage ticket and therefore cannot write stale state.
  const manualIds=new Set(manual.filter(e=>e.forced===true||e.present===true).map(e=>e.id));
  if(chat.pending.afterMessageId===message.id)chat.pending.items=(chat.pending.items||[]).filter(i=>!['entity','clock'].includes(i.kind)||i.kind==='entity'&&manualIds.has(i.entityId));
  chat.pending.entityWork=(chat.pending.entityWork||[]).filter(w=>w.messageId!==message.id);
  chat.pending.status=diceStatus(chat.pending.items||[]);
 }
 return checkpoint;
}
function actorFinishRetry(chat,message,checkpoint,successful){
 if(!checkpoint||!message||checkpoint.messageId!==message.id)return null;
 const names=['entities','clocks','clockStory','actorOutputs','actorRolls','diceStory','actorSettled','actorStageTicket','entityRequests'];
 const rowKey=row=>[row.ticket||'',row.modelId||row.id,!!row.forced].join('|');
 const fresh=chat.pending?.items||[];
 const latest=rows=>(rows||[]).map(row=>clone(fresh.findLast(i=>rowKey(i)===rowKey(row))||row));
 const reuseItems=latest(checkpoint.reuseItems);
 if(!successful){
  for(const key of names)delete message[key];
  for(const [key,value] of Object.entries(checkpoint.saved))message[key]=clone(value);
  for(const key of ['actorOutputs','actorRolls'])if(message[key])message[key]=latest(message[key]);
  if(checkpoint.hadPending){chat.pending=clone(checkpoint.pending);if(chat.pending)chat.pending.items=latest(chat.pending.items)}
  else delete chat.pending;
  return null;
 }
 const table=worldTable(actorCharacter(chat),chat);
 if(!table)return reuseItems;
 // A manual arrival was made after the old reply. Preserve that user choice
 // after replaying the reply's evidence, just like ordinary tracker overrides.
 if(checkpoint.manual.length)message.entities=[...(message.entities||[]).filter(e=>e.source!=='manual'),...clone(checkpoint.manual)];
 for(const patch of checkpoint.saved.entities||[]){
  if(patch.source!=='tick')continue;
  const value=actorCurrent(actorView(chat,message),table).entities[patch.id];
  const storyOverride=(message.entities||[]).some(e=>e.id===patch.id&&e.source==='story'&&(e.status!==undefined||e.location!==undefined));
  if(value&&!value.present&&!storyOverride)(message.entities??=[]).push(clone(patch));
 }
 if(checkpoint.saved.entityRequests)message.entityRequests=clone(checkpoint.saved.entityRequests);
 // Keep manual, still-unconsumed entrances available to the restaging pass.
 const manualIds=new Set(checkpoint.manual.map(e=>e.id));
 const manualOutputs=(checkpoint.saved.actorOutputs||[]).filter(i=>i.kind==='entity'&&manualIds.has(i.entityId));
 if(manualOutputs.length){
  chat.pending??={afterMessageId:message.id,items:[],status:'ready'};
  for(const item of manualOutputs)if(!chat.pending.items.some(i=>i.kind==='entity'&&i.entityId===item.entityId))chat.pending.items.push(clone(item));
  message.actorOutputs=clone(manualOutputs);
 }
 return reuseItems;
}

// Author-facing tables and journal readers. These helpers never construct model prompts.
function diceGridTable(parent,title,columns){
 const wrap=wsEl(parent,'div',null,'dice-table-wrap');wrap.tabIndex=0;wrap.setAttribute('aria-label',title+'表格');
 const table=wsEl(wrap,'table',null,'dice-table');
 const caption=wsEl(table,'caption',title);caption.className='dice-table-caption';
 const head=wsEl(wsEl(table,'thead'),'tr');for(const label of columns)wsEl(head,'th',label).scope='col';
 const body=wsEl(table,'tbody');
 return ()=>{
  const row=wsEl(body,'tr');return columns.map(label=>{const cell=wsEl(row,'td');cell.dataset.label=label;return cell});
 };
}
function diceScalarInput(parent,label,value,write,edit,select){
 let type=typeof value==='number'?'number':typeof value==='boolean'?'boolean':'string';
 const field=edit(parent,label,String(value??''),v=>write(type==='number'?Number(v):type==='boolean'?v==='true':v));
 select(parent,label+'类型',type,[['string','文字'],['number','数字'],['boolean','布尔值']],v=>{
  type=v;write(type==='number'?Number(field.value):type==='boolean'?field.value==='true':field.value);
 });
 return field;
}
function diceConditions(parent,owner,property,draft,allowed,edit,select,syncEditor){
 const condition=wsEl(parent,'details');wsEl(condition,'summary','触发条件');
 const nextRow=diceGridTable(condition,'触发条件',['来源','字段','匹配值','操作']);
 for(const kind of ['state','fields'])for(const [key,value] of Object.entries(owner[property]?.[kind]||{})){
  const [source,field,match,actions]=nextRow();wsEl(source,'span',kind==='state'?'世界状态':'已授权字段');wsEl(field,'span',key);
  edit(match,'匹配值（逗号分隔）',Array.isArray(value)?value.join('，'):String(value),v=>{
   const values=v.split(/[，,]/).map(x=>x.trim());owner[property][kind][key]=values.length===1?values[0]:values;
  });
  wsButton(actions,'删除',()=>syncEditor(()=>delete owner[property][kind][key]),'danger').setAttribute('aria-label','删除条件');
 }
 const add=wsEl(condition,'div',null,'dice-inline-controls');
 const options=[...Object.keys(draft.state||{}).map(k=>['state:'+k,'世界 · '+k]),...allowed.map(k=>['fields:'+k,'字段 · '+k])];
 const candidate=select(add,'添加匹配字段',options[0]?.[0]||'',options,()=>{});
 const button=wsButton(add,'添加条件',()=>syncEditor(()=>{
  const index=candidate.value.indexOf(':'),kind=candidate.value.slice(0,index),key=candidate.value.slice(index+1);
  if(!key)return;owner[property]??={};owner[property][kind]??={};owner[property][kind][key]='';
 }));button.disabled=!options.length;
 wsEl(condition,'p','留空表示没有附加条件；同一字段可填写多个值，以逗号分隔。','help');
}
function diceWeightedTable(parent,item,edit,select,syncEditor){
 const row=diceGridTable(parent,'加权选项',['选项值','权重','操作']);
 for(const [i,option] of (item.options||[]).entries()){
  const [value,weight,actions]=row();
  diceScalarInput(value,'选项值',option.value,v=>option.value=v,edit,select);
  const n=edit(weight,'选项权重',option.weight,v=>option.weight=v,'number');n.min='0';n.step='any';
  wsButton(actions,'删除',()=>syncEditor(()=>item.options.splice(i,1)),'danger').setAttribute('aria-label','删除选项');
 }
 wsButton(parent,'添加一行 · 选项',()=>syncEditor(()=>{item.options??=[];item.options.push({value:'新选项',weight:1})}));
}
function diceClassicTables(parent,item,draft,edit,select,syncEditor){
 item.table??={tiers:clone(World.template().tiers),events:[]};item.table.tiers??=clone(World.template().tiers);item.table.events??=[];
 const tierRow=diceGridTable(parent,'经典事件档位',['档位','名字','权重','全局冷却']);
 for(const tier of item.table.tiers){
  const [id,name,weight,cooldown]=tierRow();wsEl(id,'span',tier.id);
  edit(name,'档位名字',tier.name,v=>tier.name=v);
  const w=edit(weight,'档位权重',tier.weight,v=>tier.weight=v,'number');w.min='0';w.step='.01';
  if(tier.id!=='none'){const n=edit(cooldown,'档位全局冷却',tier.globalCooldown??(tier.id==='major'?8:0),v=>tier.globalCooldown=v,'number');n.min='0'}
 }
 const eventRow=diceGridTable(parent,'经典事件列表',['事件 ID','档位','权重 / 冷却','事件原型','操作']);
 for(const [i,event] of item.table.events.entries()){
  const [id,tier,weight,prompt,actions]=eventRow();edit(id,'事件 ID',event.id,v=>event.id=v);
  select(tier,'事件档位',event.tier,item.table.tiers.filter(t=>t.id!=='none').map(t=>[t.id,t.name]),v=>event.tier=v);
  const w=edit(weight,'事件权重',event.weight,v=>event.weight=v,'number');w.min='0';w.step='.01';
  const n=edit(weight,'事件冷却',event.cooldown??0,v=>event.cooldown=v,'number');n.min='0';
  edit(prompt,'事件原型',event.prompt,v=>event.prompt=v,'textarea');
  diceConditions(prompt,event,'when',draft,item.reads||[],edit,select,syncEditor);
  wsButton(actions,'删除',()=>syncEditor(()=>item.table.events.splice(i,1)),'danger').setAttribute('aria-label','删除事件');
 }
 wsButton(parent,'添加一行 · 事件',()=>syncEditor(()=>{
  let n=1;while(item.table.events.some(e=>e.id==='event_'+n))n++;
  item.table.events.push({id:'event_'+n,tier:'minor',weight:1,cooldown:0,prompt:'新事件'});
 }));
}
function actorEditTables(parent,draft,fields,edit,select,syncEditor){
 draft.entities??=[];draft.clocks??=[];
 const conflicts=Object.entries({player:'以玩家为准',world:'事件已发生',character:'由角色判断'});
 const times=Object.values(fields).filter(f=>['time','counter','number','meter'].includes(f.type));
 const timeOptions=[['','自动选择 / 缺失时每 6 轮'],...times.map(f=>[f.key,f.label||f.key])];
 const frequency=(cell,rule)=>{
  select(cell,'更新频率',rule.every||'turns',[['turns','每 N 轮'],['storyTime','每 N 个故事分钟']],v=>{rule.every=v;syncEditor(()=>{})});
  const n=edit(cell,'更新间隔 N',rule.n??4,v=>rule.n=v,'number');n.min='1';
  if(rule.every==='storyTime')select(cell,'NPC 故事时间字段',rule.timeField||'',timeOptions,v=>{if(v)rule.timeField=v;else delete rule.timeField});
 };
 const entities=wsEl(parent,'section',null,'actor-editor');entities.dataset.actorEditor='entities';entities.id='entitiesEditor';
 wsEl(entities,'h3','NPC 与势力');wsEl(entities,'p','幕后活动仅保存到这段对话；遇见玩家或被拉上台前时，才在下一轮登场。','help');
 for(const kind of ['npc','faction']){
  const name=kind==='npc'?'NPC':'势力';
  const row=diceGridTable(entities,name,['名字 / ID','简介','初始状态 / 位置','更新频率','浮上方式','启用 / 授权','操作']);
  for(const [i,entity] of draft.entities.entries()){
   if((entity.kind||'npc')!==kind)continue;
   entity.init??={status:'',location:''};entity.tick??={every:'turns',n:4};entity.surface??={manual:true};entity.reads??=[];
   const [identity,about,initial,tick,surface,options,actions]=row();
   edit(identity,name+' 名称',entity.name,v=>entity.name=v);edit(identity,name+' ID',entity.id,v=>entity.id=v);
   edit(about,name+' 简介',entity.about,v=>entity.about=v,'textarea');
   edit(initial,'初始状态',entity.init.status,v=>entity.init.status=v);edit(initial,'初始位置',entity.init.location,v=>entity.init.location=v);
   frequency(tick,entity.tick);
   const locations=[...new Set([...Object.keys(fields),...Object.keys(draft.state)])];
   select(surface,'玩家位置字段',entity.surface.locationField||'',[['','不按位置登场'],...locations.map(k=>[k,fields[k]?.label||draft.state[k]?.note||k])],v=>{if(v)entity.surface.locationField=v;else delete entity.surface.locationField});
   edit(surface,'允许手动拉上台前',entity.surface.manual===true,v=>entity.surface.manual=v,'checkbox');
   edit(options,'启用'+name,entity.enabled!==false,v=>entity.enabled=v,'checkbox');
   const access=wsEl(options,'details');access.dataset.editorKey='entity:'+entity.id+':access';wsEl(access,'summary','读取权限与条件');
   for(const f of Object.values(fields)){
    const sensitive=diceProgressField(f);
    const control=edit(access,(f.label||f.key)+(sensitive?' · 角色进度':''),entity.reads.includes(f.key),async v=>{
     if(v&&sensitive&&!(await siteConfirm('这样世界会知道角色的进度。允许「'+entity.name+'」读取「'+(f.label||f.key)+'」？'))){control.checked=false;return}
     entity.reads=entity.reads.filter(k=>k!==f.key);if(v)entity.reads.push(f.key);
     syncEditor(()=>{});
    },'checkbox');
   }
   diceConditions(access,entity.tick,'when',draft,entity.reads,edit,select,syncEditor);
   select(access,'登场冲突策略',entity.conflict||'player',conflicts,v=>entity.conflict=v);
   wsButton(actions,'删除',()=>syncEditor(()=>draft.entities.splice(i,1)),'danger').setAttribute('aria-label','删除'+name);
  }
  wsButton(entities,'添加一行 · '+name,()=>syncEditor(()=>{
   let n=1;while(draft.entities.some(e=>e.id===kind+'_'+n))n++;
   draft.entities.push({...Actors.entityTemplate(kind+'_'+n),kind,name:kind==='npc'?'新 NPC':'新势力'});
  }));
 }
 const clocks=wsEl(parent,'section',null,'actor-editor');clocks.dataset.actorEditor='clocks';clocks.id='clocksEditor';
 wsEl(clocks,'h3','进度钟');wsEl(clocks,'p','多条规则可以一起推进；负数步长会倒退。满格动作留给下一轮，超出的格数不会带入下一圈。','help');
 const row=diceGridTable(clocks,'进度钟',['名字 / ID','格数 / 初始','推进规则','满格动作','显示与后续','操作']);
 for(const [i,clock] of draft.clocks.entries()){
  clock.advance??=[];clock.onFull??={};
  const [identity,segments,rules,full,options,actions]=row();
  edit(identity,'进度钟名称',clock.name,v=>clock.name=v);edit(identity,'进度钟 ID',clock.id,v=>clock.id=v);
  const count=edit(segments,'总格数',clock.segments,v=>clock.segments=v,'number');count.min='2';count.max='12';
  const init=edit(segments,'初始格数',clock.init??0,v=>clock.init=v,'number');init.min='0';init.max=String(clock.segments);
  const ruleDetails=wsEl(rules,'details',null,'actor-rule-details');ruleDetails.dataset.editorKey='clock:'+clock.id+':rules';ruleDetails.open=i===0;wsEl(ruleDetails,'summary','推进规则 · '+clock.advance.length+' 条');
  actorRuleTable(ruleDetails,clock,draft,fields,edit,select,syncEditor);
  const fullDetails=wsEl(full,'details');fullDetails.dataset.editorKey='clock:'+clock.id+':full';wsEl(fullDetails,'summary','满格时做什么');
  edit(fullDetails,'满格注入文字',clock.onFull.inject||'',v=>clock.onFull.inject=v,'textarea');
  select(fullDetails,'满格强制掷骰',clock.onFull.roll||'',[['','不掷骰'],...draft.items.map(x=>[x.id,x.name])],v=>clock.onFull.roll=v||null);
  select(fullDetails,'满格拉上台前',clock.onFull.surface||'',[['','不指定 NPC'],...draft.entities.map(x=>[x.id,x.name])],v=>clock.onFull.surface=v||null);
  actorStateWrites(fullDetails,clock.onFull,draft,edit,select,syncEditor);
  edit(options,'启用进度钟',clock.enabled!==false,v=>clock.enabled=v,'checkbox');
  edit(options,'在 HUD 显示',clock.visible===true,v=>clock.visible=v,'checkbox');
  select(options,'满格之后',clock.afterFull||'reset',[['reset','清零重新开始'],['stay','停在满格'],['disable','停用']],v=>clock.afterFull=v);
  select(options,'满格冲突策略',clock.conflict||'world',conflicts,v=>clock.conflict=v);
  wsButton(actions,'删除',()=>syncEditor(()=>draft.clocks.splice(i,1)),'danger').setAttribute('aria-label','删除进度钟');
 }
 wsButton(clocks,'添加一行 · 进度钟',()=>syncEditor(()=>{
  let n=1;while(draft.clocks.some(c=>c.id==='clock_'+n))n++;
  draft.clocks.push(Actors.clockTemplate('clock_'+n));
 }));
}
function actorRuleTable(parent,clock,draft,fields,edit,select,syncEditor){
 const nextRow=diceGridTable(parent,'推进规则',['类型','条件','推进','操作']);
 const kinds=[['turns','按轮数'],['storyTime','按故事时间'],['dice','按骰子结果'],['state','按世界状态'],['story','按剧情']];
 for(const [i,rule] of clock.advance.entries()){
  const [type,condition,step,actions]=nextRow();
  select(type,'推进类型',rule.by,kinds,v=>syncEditor(()=>{
   const defaults={turns:{n:5,step:1},storyTime:{n:240,step:1},dice:{item:draft.items[0]?.id||'',when:['雨'],step:1},state:{key:Object.keys(draft.state)[0]||'',equals:'',step:1},story:{about:'',max:2}};
   clock.advance[i]={by:v,...defaults[v]};
  }));
  if(['turns','storyTime'].includes(rule.by)){
   const n=edit(condition,rule.by==='turns'?'轮数间隔':'故事分钟间隔',rule.n,v=>rule.n=v,'number');n.min='1';
   if(rule.by==='storyTime'){
    const times=Object.values(fields).filter(f=>['time','counter','number','meter'].includes(f.type));
    select(condition,'进度钟故事时间字段',rule.timeField||'',[['','自动选择 / 缺失时每 6 轮'],...times.map(f=>[f.key,f.label||f.key])],v=>{if(v)rule.timeField=v;else delete rule.timeField});
   }
  }else if(rule.by==='dice'){
   const parseValues=text=>{
    const item=draft.items.find(x=>x.id===rule.item);
    return text.split(/[，,]/).map(value=>{
     const x=value.trim();
     if(['integer','dice'].includes(item?.kind))return Number(x);
     if(item?.kind==='chance')return /^(true|是)$/i.test(x)?true:/^(false|否)$/i.test(x)?false:x;
     if(item?.kind==='weighted'){const option=item.options?.find(o=>String(o.value)===x);if(option)return option.value}
     return x;
    });
   };
   select(condition,'指定随机项',rule.item||'',[['','请选择随机项'],...draft.items.map(item=>[item.id,item.name])],v=>{rule.item=v;if(Array.isArray(rule.when))rule.when=parseValues(rule.when.join('，'))});
   const mode=Array.isArray(rule.when)?'values':Dice.own(rule.when||{},'min')&&Dice.own(rule.when||{},'max')?'range':Dice.own(rule.when||{},'min')?'min':'max';
   select(condition,'骰子匹配方式',mode,[['values','匹配值列表'],['min','不小于'],['max','不大于'],['range','数值范围']],v=>syncEditor(()=>{
    rule.when=v==='values'?['雨']:v==='range'?{min:1,max:6}:{[v]:1};
   }));
   if(mode==='values'){
    edit(condition,'骰子匹配值（逗号分隔）',rule.when.join('，'),v=>rule.when=parseValues(v));
    wsEl(condition,'p','数字直接填写；概率结果填 true / false。','help');
   }
   if(['min','range'].includes(mode))edit(condition,'最小结果',rule.when.min,v=>rule.when.min=v,'number');
   if(['max','range'].includes(mode))edit(condition,'最大结果',rule.when.max,v=>rule.when.max=v,'number');
  }else if(rule.by==='state'){
   select(condition,'世界状态键',rule.key||'',[['','请选择状态'],...Object.keys(draft.state).map(k=>[k,draft.state[k].note||k])],v=>rule.key=v);
   edit(condition,'状态等于',rule.equals??'',v=>rule.equals=v);
  }else if(rule.by==='story'){
   edit(condition,'剧情推进依据',rule.about||'',v=>rule.about=v,'textarea');
   const max=edit(step,'每轮最多推进',rule.max??2,v=>rule.max=v,'number');max.min='0';
  }
  if(rule.by!=='story')edit(step,'推进格数',rule.step??1,v=>rule.step=v,'number');
  wsButton(actions,'删除',()=>syncEditor(()=>clock.advance.splice(i,1)),'danger').setAttribute('aria-label','删除规则');
 }
 wsButton(parent,'添加一行 · 规则',()=>syncEditor(()=>clock.advance.push({by:'turns',n:5,step:1})));
}
function actorStateWrites(parent,full,draft,edit,select,syncEditor){
 const row=diceGridTable(parent,'满格改写世界状态',['状态键','新值','操作']);
 for(const [key,value] of Object.entries(full.writeState||{})){
  const [name,newValue,actions]=row();wsEl(name,'span',key);edit(newValue,'满格状态值',value,v=>full.writeState[key]=v);
  wsButton(actions,'删除',()=>syncEditor(()=>delete full.writeState[key]),'danger').setAttribute('aria-label','删除改写');
 }
 const choices=Object.keys(draft.state).filter(k=>!Dice.own(full.writeState||{},k));
 const add=wsEl(parent,'div',null,'dice-inline-controls');
 const key=select(add,'添加改写状态',choices[0]||'',choices.map(k=>[k,draft.state[k].note||k]),()=>{});
 const button=wsButton(add,'添加一行 · 改写',()=>syncEditor(()=>{if(key.value){full.writeState??={};full.writeState[key.value]=''}}));button.disabled=!choices.length;
}
function actorHud(host,chat,table){
 if(!table?.entities?.length&&!table?.clocks?.length)return false;
 const current=actorCurrent(chat,table),present=(table.entities||[]).filter(e=>e.enabled!==false&&current.entities[e.id]?.present);
 const visible=(table.clocks||[]).filter(c=>c.enabled!==false&&c.visible);
 if(present.length){const line=wsEl(host,'div','在场：'+present.map(e=>e.name).join('、'),'actor-hud-present');line.id='actorPresentHud'}
 for(const clock of visible){
  const state=current.clocks[clock.id]||{},filled=Math.max(0,Math.min(clock.segments,state.filled??state.value??clock.init??0));
  const line=wsEl(host,'div',null,'actor-hud-clock');line.dataset.clockId=clock.id;
  wsEl(line,'span',clock.name);const squares=wsEl(line,'span','■'.repeat(filled)+'□'.repeat(clock.segments-filled),'actor-clock-segments');squares.setAttribute('aria-hidden','true');
  wsEl(line,'span',filled+'/'+clock.segments+(state.disabled?' · 已停用':state.stopped?' · 已满格':''),'actor-clock-number');
  line.setAttribute('aria-label',clock.name+' '+filled+'/'+clock.segments);
 }
 return present.length>0||visible.length>0;
}
function actorOverview(node,chat,table,enabled){
 let panel=$('npcOverview');
 if(!table?.entities?.length){panel?.remove();return}
 if(!panel||panel.parentElement!==node){panel?.remove();panel=wsEl(node,'details',null,'advanced actor-overview');panel.id='npcOverview';wsEl(panel,'summary','NPC 一览 · 幕后信息，可能剧透');wsEl(panel,'div',null,'actor-overview-body')}
 const body=panel.querySelector('.actor-overview-body');body.replaceChildren();const current=actorCurrent(chat,table);
 const present=wsEl(body,'section'),backstage=wsEl(body,'details');wsEl(present,'h4','台前');wsEl(backstage,'summary','幕后 · 可能剧透');
 for(const kind of ['npc','faction']){
  const configs=table.entities.filter(e=>(e.kind||'npc')===kind);if(!configs.length)continue;
  for(const entity of configs){
   const value=current.entities[entity.id]||entity.init||{},row=wsEl(value.present?present:backstage,'section',null,'actor-overview-row');row.dataset.entityId=entity.id;
   wsEl(row,'strong',(kind==='faction'?'势力 · ':'')+entity.name+' · '+(entity.enabled===false?'已停用':value.present?'在场':'幕后'));
   wsEl(row,'p','状态：'+(value.status||'（空）'));wsEl(row,'p','位置：'+(value.location||'（空）'));
   if(value.note)wsEl(row,'p',value.note,'help');
   if(entity.surface?.manual){
    const button=wsButton(row,'拉上台前 · '+entity.name,async()=>{
     if(!idle())return;await actorSurface(chat,entity.id);worldOptions();renderAll();showToast(entity.name+' 将在下一轮登场。');
    });button.disabled=!enabled||entity.enabled===false||!!value.present;
   }
  }
 }
}
function actorHistoryDetails(parent,item,table){
 if(item.recordKind==='entity'){
  const config=table?.entities?.find(e=>e.id===item.id),sources={tick:'幕后更新',story:'剧情改写',manual:'手动'};
  wsEl(parent,'p',(config?.name||item.name||item.id)+' · '+(sources[item.source]||item.source||'更新'));
  if(item.status!==undefined)wsEl(parent,'p','状态：'+item.status);
  if(item.location!==undefined)wsEl(parent,'p','位置：'+item.location);
  if(item.present!==undefined)wsEl(parent,'p',item.present?'在场':'幕后');
  if(item.note)wsEl(parent,'p',item.note,'help');
 }else{
  const config=table?.clocks?.find(c=>c.id===item.id);
  wsEl(parent,'p',(config?.name||item.name||item.id)+' · '+item.before+' → '+item.after+(item.full?' · ⏰ 满格':''));
  for(const c of item.contributions||[])wsEl(parent,'p','规则 '+(Number(c.index??0)+1)+' · '+({turns:'轮数',storyTime:'故事时间',dice:'骰子',state:'世界状态',story:'剧情'}[c.by]||c.by)+' · '+(c.step>=0?'+':'')+c.step+' 格');
  if(item.full)wsEl(parent,'p','满格动作：'+JSON.stringify(item.actions||config?.onFull||{}));
 }
 if(item.modelDetails){const batch=wsEl(parent,'details');wsEl(batch,'summary','世界模型请求与回复');wsEl(batch,'pre',JSON.stringify(item.modelDetails,null,2),'ws-version-text')}
}

function diceForecast(){
 const box=$('diceForecast');if(!box)return;
 const chat=currentChat;
 const show=chat&&(chat.world?.forecast??state.settings.diceForecastDefault)&&worldEnabled(chat);
 const items=show?chat.pending?.items.filter(i=>i.status==='ready'&&i.output!=='state'&&i.text)||[]:[];
 box.hidden=homeVisible||!items.length;
 box.textContent=box.hidden?'':'预报 · '+items.map(i=>i.text).join(' · ');
}
function worldRenderHud(){
 const host=$('worldHud');if(!host)return;
 const table=worldTable(),chat=currentChat,show=!homeVisible&&worldEnabled(chat,table);
 const values=show?Dice.replay(table,chat.messages):{};
 host.hidden=!Object.keys(values).length;host.replaceChildren();
 if(!host.hidden){
  wsEl(host,'span','世界：');
  const names={initial:'初始',dice:'掷出',story:'剧情改写',manual:'手动',clock:'进度钟'};
  for(const [key,value] of Object.entries(values)){
   const b=wsEl(host,'button',value.value||'（空）','dice-state-value');
   const title=(table.state[key].note||key)+' · 第 '+value.round+' 轮 · '+names[value.source];
   b.title=title;
   b.onclick=()=>{
    if(!idle())return;
    const note=$('diceStateTitle');note.textContent=title;note.hidden=false;
    $('diceStateEdit').hidden=!chat.messages.length;
    $('diceStateInput').value=value.value;
    $('diceStateSave').onclick=()=>runUI(async()=>{
     await db.snapshotChat(chat,'手动编辑世界状态前');
     const m=chat.messages.at(-1);
     m.diceManual={...m.diceManual,[key]:World.limit($('diceStateInput').value,200)};
     diceInvalidate(chat);await persistChat(chat);
     $('diceStateDialog').close();renderAll();await diceRecalculate(chat,currentCharacter);
    });
    $('diceStateDialog').showModal();
   };
  }
 }
 if(show&&actorHud(host,chat,table))host.hidden=false;
 diceForecast();
}
function worldOptions(){
 const chat=currentChat,table=worldTable(),node=$('worldOptions');
 node.hidden=!chat||!table;if(node.hidden)return;
 const enabled=worldEnabled(chat,table);
 $('worldEnabled').checked=enabled;
 $('worldActivity').value=chat.world?.activity||'normal';
 $('diceForecastToggle').checked=chat.world?.forecast??state.settings.diceForecastDefault;
 $('worldRedraw').disabled=!enabled||!worldUser(chat);
 const host=$('diceManual');host.replaceChildren();
 for(const item of table.items.filter(i=>i.enabled!==false&&i.trigger?.manual)){
  const button=wsButton(host,'手动触发 · '+item.name,async()=>{
   if(!idle())return;
   const last=chat.messages.findLast(m=>m.role==='assistant'&&!m.partial);
   const result=await diceStage(chat,currentCharacter,last,{manualId:item.id});
   showToast(result.length?'已掷骰，结果留给下一轮。':'当前未满足该项的条件或仍在冷却。');
  });
  button.disabled=!enabled;
 }
 actorOverview(node,chat,table,enabled);
 if($('chatWorldDialog').open)renderChatWorld().catch(showError);
}
function diceBind(){
 $('diceForecastToggle').onchange=e=>runUI(async()=>{
  const chat=currentChat,table=worldTable();
  if(!chat||!table)return;
  worldInitial(chat,table).forecast=e.target.checked;
  await persistChat(chat);diceForecast();
 });
}
function diceDetails(host,item,includeBatch=true){
 if(item.kind==='clock'||item.kind==='entity'){
  wsEl(host,'p',(item.kind==='clock'?'⏰ '+item.name+'：满格':item.name+' · 登场'));
  if(item.text)wsEl(host,'p',item.text);
  if(Object.keys(item.writes||{}).length)wsEl(host,'p',Object.entries(item.writes).map(([k,v])=>k+' → '+v).join(' · '));
  return;
 }
 wsEl(host,'p',item.name+' · '+Dice.text(item.value??'无事')+' · 原始值 '+Dice.text(item.raw));
 const range=item.range?.join('–')||item.expr||'';
 wsEl(host,'p',[range,item.points?.join(' + '),item.output,Dice.conflicts[item.conflict],item.status==='failed'?'生成失败':''].filter(Boolean).join(' · '),'help');
 if(item.classic)wsEl(host,'p','档位 '+item.classic.tierName+' · 候选 '+item.classic.candidates+' · '+(item.classic.eventId||'无事件'));
 if(item.text)wsEl(host,'p',item.text);
 if(Object.keys(item.writes||{}).length)wsEl(host,'p',Object.entries(item.writes).map(([k,v])=>k+' → '+v).join(' · '));
 if(includeBatch&&item.modelDetails){
  const batch=wsEl(host,'details');wsEl(batch,'summary','世界模型请求与回复');
  wsEl(batch,'p',worldUsage(item.modelDetails)||item.modelDetails.error||'','help');
  wsEl(batch,'pre',JSON.stringify({messages:item.modelDetails.request,reply:item.modelDetails.reply,error:item.modelDetails.error},null,2),'ws-version-text');
 }
}
function diceCard(container,user){
 if(!user.dice?.length)return;
 const card=wsEl(container,'details',null,'world-event');
 wsEl(card,'summary','🎲 '+user.dice.map(i=>i.kind==='clock'?'⏰ '+i.name+'：满格':i.kind==='entity'?'👤 '+i.name+'：登场':i.name+'：'+(typeof i.value==='boolean'?(i.value?'是':'否'):Dice.text(i.value??'无事'))).join(' · '));
 for(const item of user.dice)diceDetails(card,item);
}
function worldRenderMessages(list,chat,start=0){
 let pending=null,last=start?chat.messages.slice(0,start).findLast(m=>m.role==='user')||null:null;
 if(start&&chat.messages[start-1]?.role==='user'&&chat.messages[start]?.role==='assistant')pending=last;
 const show=user=>{worldCard(list,chat,user);diceCard(list,user)};
 for(const m of chat.messages.slice(start)){
  if(m.role==='user'){
   if(pending)show(pending);
   pending=last=m;
  }else if(m.role==='assistant'&&pending){show(pending);pending=null}
  if(!autoUser(m))list.append(messageNode(m,last));
 }
 if(pending)show(pending);
}
function diceSource(character){
 const d=character.cardV2.data,o=character.od?.fields;
 return {scenario:o?.scenario??d.scenario,ed:o?.ed??d.description,lore:(character.lore||[]).map(({title,content})=>({title,content}))};
}
async function diceDraft(character){
 if(activeReply)throw appError(replyBusyText());
 const schema=Dice.template();schema.items=[Dice.itemTemplate('example')];
 schema.entities=[Actors.entityTemplate('example_npc')];schema.clocks=[Actors.clockTemplate('example_clock')];
 const {response}=await worldRequest([
  {role:'system',content:'MIZUKI-DICE-DRAFT-v2\nDraft a response dice world table for the fiction. Return one JSON object using the version 3 template. Available random kinds are integer, weighted, chance, dice and eventTable. You may also propose entities (NPCs or factions) and clocks where the existing fiction supports them; remove the illustrative example rows. Entities use init:{status,location}, tick:{every,n,when}, surface:{locationField,manual}, conflict, reads and enabled. Clocks have 2..12 segments, init, advance rules (turns, storyTime, dice, state or story), onFull:{inject,roll,surface,writeState}, afterFull (reset/stay/disable), visible:false by default, conflict and enabled. Only external world facts. Leave reads empty unless a clearly necessary field is explicitly allowed. Include sensible frequencies; keep backstage NPCs and hidden clocks out of ordinary dialogue. Never infer private relationship progress. All referenced IDs and world state keys must exist in this table.'},
  {role:'user',content:JSON.stringify({schema,source:diceSource(character)})}
 ]);
 return Dice.draft(World.parseLoose(response.text));
}
const diceDraftKey=id=>'mizuki.dice.draft:'+id;
function diceAnalyze(character){
 if(character.mode==='companion')return;
 if(activeReply||!state.settings.diceAutoAnalyze||!uiReady||character.cardV2.data.extensions?.[worldKey])return;
 const source=diceSource(character);
 if(!source.scenario?.trim()&&!source.ed?.trim()&&!source.lore.length)return;
 // Import is already saved. This task only writes an author-side draft.
 (async()=>{
  const {response}=await worldRequest([
   {role:'system',content:'MIZUKI-DICE-ANALYZE-v2\nDecide whether this card has an external setting with meaningful objective random incidents, independently acting NPCs or factions, or trackable event progress clocks. Return JSON with suitable (boolean) and reason (one short sentence in the card language).'},
   {role:'user',content:JSON.stringify(diceSource(character))}
  ]);
  const verdict=World.parseLoose(response.text);
  if(typeof verdict.suitable!=='boolean'||typeof verdict.reason!=='string')return;
  const reason=World.limit(verdict.reason,180);
  const draft=verdict.suitable?await diceDraft(character):null;
  const latest=await db.getCharacter(character.id);
  if(!latest||latest.cardV2.data.extensions?.[worldKey]||JSON.stringify(diceSource(latest))!==JSON.stringify(diceSource(character)))return;
  await db.setMeta(diceDraftKey(character.id),{reason,draft,suitable:verdict.suitable});
  if(wsPage==='character/'+encodeURIComponent(character.id)&&!wsDirty&&!operationBusy)await wsRender();
 })().catch(()=>{});
}
const diceProgressField=f=>/trust|affection|relationship|progress|romance|emotion|inner|intimacy|好感|关系|亲密|内心|进度|情绪/i.test(f.key+' '+f.label);
function diceEditRole(host,character,prepared,stateHost){
 const actual=character.cardV2.data.extensions?.[worldKey];
 const table=worldTable(character);
 const empty=table&&!table.setting?.trim()&&!Object.keys(table.state||{}).length&&!['items','entities','clocks'].some(key=>table[key]?.length);
 let draft=actual&&!empty?clone(table||actual):null,rawMode=!!actual&&!table,warnings=[];
 const openEditors=new Map();
 const fields=Object.fromEntries((trackerDefinition(character)?.fields||[]).map(f=>[f.key,f]));
 const edit=(p,label,value,change,type='text')=>{
  const l=wsEl(p,'label',label,type==='checkbox'?'check':'field');
  const el=wsEl(l,type==='textarea'?'textarea':'input');
  if(type==='textarea')el.rows=3;else el.type=type;
  el.setAttribute('aria-label',label);
  if(type==='checkbox')el.checked=!!value;else el.value=value??'';
  el.oninput=async()=>{try{await change(type==='checkbox'?el.checked:type==='number'?el.valueAsNumber:el.value);wsDirty=true}catch(error){showError(error)}};
  return el;
 };
 const select=(p,label,value,rows,change)=>{
  const el=wsEl(wsEl(p,'label',label,'field'),'select');el.setAttribute('aria-label',label);
  for(const [id,name] of rows)el.add(new Option(name,id));
  el.value=value;el.onchange=()=>{change(el.value);wsDirty=true};return el;
 };
 const start=value=>{draft=value;wsDirty=true;draw()};
 function draw(){
  const editorRoot=host.closest?.('.dice-role-grid')||host;
  for(const details of editorRoot.querySelectorAll('details[data-editor-key]'))openEditors.set(details.dataset.editorKey,details.open);
  for(const extra of editorRoot.querySelectorAll('[data-actor-editor]'))extra.remove();
  host.replaceChildren();stateHost.replaceChildren();
  stateHost.hidden=!draft;host.classList.toggle('section',!draft);
  if(!draft){
   wsEl(host,'p','骰子能让世界自己动起来，比如天气变化、NPC 来访、风暴逼近。所有对话共用这里的设定。');
   const example=wsEl(host,'details');wsEl(example,'summary','看看示例');
   wsEl(example,'p','每六轮抽取一次天气，港务长到达灯塔时登场，风暴进度钟满格后触发暴风雨。');
   if(prepared){
    wsEl(host,'p',prepared.reason,'help');
    if(prepared.draft)wsButton(host,'查看草稿',()=>{warnings=prepared.draft.warnings;start(clone(prepared.draft.table))});
   }
   wsButton(host,'手动新建',()=>start(Dice.template()));
   wsButton(host,'让 AI 起草',async()=>{
    try{const result=await diceDraft(character);warnings=result.warnings;start(result.table);showToast('骰子草稿已备好，检查后保存。')}
    catch(error){showToast('没有生成可用的草稿 · '+API.redact(error.message),true)}
   });
   return;
  }
  wsEl(stateHost,'h3','世界状态');wsEl(host,'h3','随机项');
  const error=wsEl(host,'p','', 'error-panel');error.hidden=true;error.id='worldValidation';error.setAttribute('role','alert');
  const showErrorHere=e=>{error.textContent=e.message;error.hidden=false;error.scrollIntoView?.({block:'center'})};
  if(warnings.length)wsEl(host,'p','草稿跳过 '+warnings.length+' 项\n'+warnings.join('\n'),'dice-warnings help');
  if(draft.items?.filter(i=>i.enabled!==false).length>5)wsEl(host,'p','随机项较多，需要模型处理的部分会变慢、变贵。','help');
  const commits=[];
  let raw;
  const read=()=>{
   if(raw){
    try{return Dice.validate(JSON.parse(raw.value),fields)}catch(e){throw Error('第 '+worldJsonLine(raw.value)+' 行附近 · '+e.message)}
   }
   for(const commit of commits)commit();
   return Dice.validate(draft,fields);
  };
  const syncEditor=doIt=>{
   try{for(const commit of commits)commit();doIt();wsDirty=true;draw()}catch(e){showErrorHere(e)}
  };
  wsButton(host,rawMode?'可视化编辑':'原始 JSON',()=>{
   try{draft=read();rawMode=!rawMode;draw()}catch(e){showErrorHere(e)}
  });
  if(rawMode){
   raw=edit(host,'世界表 JSON',JSON.stringify(draft,null,2),()=>{},'textarea');raw.rows=20;
  }else{
   draft.state??={};draft.items??=[];
   edit(stateHost,'世界设定',draft.setting,v=>draft.setting=v,'textarea');
   edit(stateHost,'新对话默认开启骰子',draft.enabled!==false,v=>draft.enabled=v,'checkbox');
   for(const [key,value] of Object.entries(draft.state)){
    const row=wsEl(stateHost,'section',null,'dice-edit-item');wsEl(row,'strong',key);
    edit(row,'初始值',value.init,v=>value.init=v);edit(row,'说明',value.note,v=>value.note=v);
    wsButton(row,'移除状态',()=>syncEditor(()=>delete draft.state[key]),'danger');
   }
   const key=edit(stateHost,'新状态键','',()=>{});
   wsButton(stateHost,'添加状态',()=>syncEditor(()=>{
    if(!Dice.key(key.value.trim())||Dice.own(draft.state,key.value.trim()))throw Error('请输入未使用的状态键。');
    draft.state[key.value.trim()]={init:'',note:''};
   }));
   for(const [i,item] of draft.items.entries()){
    item.trigger??={every:'turns',n:1};item.reads??=[];
    const row=wsEl(host,'details',null,'dice-edit-item');row.dataset.editorKey='item:'+item.id;row.open=i===0;
    wsEl(row,'summary',item.name||item.id);
    edit(row,'启用随机项',item.enabled!==false,v=>item.enabled=v,'checkbox');
    edit(row,'名称',item.name,v=>item.name=v);edit(row,'ID',item.id,v=>item.id=v);
    select(row,'类型',item.kind,[['integer','范围整数'],['weighted','加权抽取'],['chance','概率触发'],['dice','骰子表达式'],['eventTable','事件表']],v=>{
     syncEditor(()=>{
      item.kind=v;item.min??=1;item.max??=6;item.chance??=15;item.expr??='1d6';
      item.options??=[{value:'示例',weight:1}];item.table??={tiers:World.template().tiers,events:[]};
     });
    });
    if(item.kind==='integer'){edit(row,'最小值',item.min,v=>item.min=v,'number');edit(row,'最大值',item.max,v=>item.max=v,'number')}
    if(item.kind==='chance')edit(row,'概率 %',item.chance,v=>item.chance=v,'number').step='any';
    if(item.kind==='dice')edit(row,'表达式',item.expr,v=>item.expr=v);
    if(item.kind==='weighted')diceWeightedTable(row,item,edit,select,syncEditor);
    if(item.kind==='eventTable')diceClassicTables(row,item,draft,edit,select,syncEditor);
    edit(row,'含义',item.meaning,v=>item.meaning=v,'textarea');
    select(row,'频率类型',item.trigger.every??'turns',[['turns','每 N 轮'],['storyTime','每 N 个故事分钟']],v=>{item.trigger.every=v;syncEditor(()=>{})});
    edit(row,'间隔 N',item.trigger.n??1,v=>item.trigger.n=v,'number');
    if(item.trigger.every==='storyTime'){
     const time=Object.values(fields).filter(f=>['time','counter','number','meter'].includes(f.type));
     select(row,'故事时间字段',item.trigger.timeField||'',[['','请选择'],...time.map(f=>[f.key,f.label||f.key])],v=>{item.trigger.timeField=v;syncEditor(()=>{})});
     if(!time.some(f=>f.key===item.trigger.timeField))wsEl(row,'p','这一项需要时间字段。缺少时每 6 轮触发。','help');
    }
    edit(row,'仅手动触发',item.trigger.manual,v=>item.trigger.manual=v,'checkbox');
    edit(row,'冷却轮数',item.cooldown??0,v=>item.cooldown=v,'number');
    const when=wsEl(row,'details');when.dataset.editorKey='item:'+item.id+':access';wsEl(when,'summary','触发条件和授权');
    diceConditions(when,item.trigger,'when',draft,item.reads,edit,select,syncEditor);
    for(const f of Object.values(fields)){
     const sensitive=diceProgressField(f);
     const control=edit(when,(f.label||f.key)+(sensitive?' · 角色进度':''),item.reads.includes(f.key),async v=>{
      if(v&&sensitive&&!(await siteConfirm('这样世界会知道角色的进度。允许这项骰子读取「'+(f.label||f.key)+'」？'))){control.checked=false;return}
      item.reads=item.reads.filter(k=>k!==f.key);if(v)item.reads.push(f.key);
      syncEditor(()=>{});
     },'checkbox');
    }
    select(row,'输出',item.output,[['inject','直接注入'],['model','世界模型写内容'],['state','只写状态']],v=>item.output=v);
    edit(row,'模板（可用 {result}）',item.template,v=>item.template=v);
    select(row,'写入状态',item.writeState||'',[['','不写入'],...Object.keys(draft.state).map(k=>[k,k])],v=>{if(v)item.writeState=v;else delete item.writeState});
    select(row,'让 NPC 上台前',item.surface||'',[['','不指定 NPC'],...(draft.entities||[]).map(e=>[e.id,e.name])],v=>{if(v)item.surface=v;else delete item.surface});
    select(row,'冲突策略',item.conflict??'player',Object.entries({player:'以玩家为准',world:'事件已发生',character:'由角色判断'}),v=>item.conflict=v);
    wsButton(row,'移除随机项',()=>syncEditor(()=>draft.items.splice(i,1)),'danger');
   }
   wsButton(host,'添加随机项',()=>syncEditor(()=>{
    let n=1;while(draft.items.some(i=>i.id==='item_'+n))n++;
    draft.items.push(Dice.itemTemplate('item_'+n));
   }));
   actorEditTables(editorRoot,draft,fields,edit,select,syncEditor);
  }
  const save=async()=>{
   let value;try{value=read()}catch(e){showErrorHere(e);return}
   const newlyAllowed=['items','entities'].flatMap(kind=>(value[kind]||[]).flatMap(i=>(i.reads||[]).filter(k=>fields[k]&&diceProgressField(fields[k])&&!actual?.[kind]?.find(old=>old.id===i.id)?.reads?.includes(k))));
   if(newlyAllowed.length&&!(await siteConfirm('这样世界会知道角色的进度。保存对这些字段的授权？\n'+[...new Set(newlyAllowed)].join('、'))))return;
   const next=clone(character);
   next.cardV2.data.extensions={...next.cardV2.data.extensions,[worldKey]:clone(value)};
   await roleSave(character,next,'手动编辑','世界表 v3');
   await db.setMeta(diceDraftKey(character.id),null);
   if(currentChat?.characterId===next.id){diceInvalidate(currentChat);await persistChat(currentChat);await diceRecalculate(currentChat,next)}
   wsDirty=false;await wsRender();showToast('世界表已保存。');
  };
  wsButton(host,'保存世界表',save,'primary');
  if(!rawMode&&(draft.entities?.length||draft.clocks?.length)){
   const footer=wsEl(editorRoot,'div',null,'actor-editor-save');footer.dataset.actorEditor='save';
   wsButton(footer,'保存 NPC 与进度钟',save,'primary');
   wsEl(footer,'p','保存会同时写入本页的世界状态、随机项、NPC 和进度钟。','help');
  }
  for(const details of editorRoot.querySelectorAll('details[data-editor-key]'))if(openEditors.has(details.dataset.editorKey))details.open=openEditors.get(details.dataset.editorKey);
 }
 draw();
}
async function diceCollectRecords(character,conversation){
 const table=worldTable(character),groups=new Map();
 const add=(recordKind,item,number,c)=>{
  const row={...item,recordKind},key=recordKind+':'+item.id;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push({item:row,number,chat:c.title});
 };
 const chats=conversation?[conversation]:await Promise.all((await db.listChats({characterId:character.id,includeDeleted:true})).map(entry=>db.getChat(entry.id)));
 const pending=[];
 for(const c of chats.filter(Boolean)){
  let number=0;
  for(const m of c.messages){
   if(m.role==='user'){
    number++;
    for(const item of m.dice||[])pending.push(['dice',item,number,c]);
   }
   for(const item of m.entities||[])pending.push(['entity',{...item,at:item.at||m.createdAt},number,c]);
   for(const item of m.clocks||[])pending.push(['clock',{...item,at:item.at||m.createdAt},number,c]);
  }
 }
 if(conversation)pending.sort((a,b)=>String(b[1].at).localeCompare(String(a[1].at))).splice(50);
 for(const row of pending)add(...row);
 return {table,groups};
}
async function diceRecords(host,character,conversation){
 const {table,groups}=await diceCollectRecords(character,conversation);
 const rows=[];
 for(const [,events] of groups){
  const recordKind=events[0].item.recordKind,id=events[0].item.id;
  events.sort((a,b)=>String(b.item.at).localeCompare(String(a.item.at)));
  const latest=events.slice(0,50);rows.push(...latest);
  const config=recordKind==='entity'?table?.entities?.find(e=>e.id===id):recordKind==='clock'?table?.clocks?.find(c=>c.id===id):table?.items.find(i=>i.id===id);
  const panel=wsEl(host,'details',null,'advanced');panel.dataset.recordKind=recordKind;
  wsEl(panel,'summary',(recordKind==='entity'?'NPC · ':recordKind==='clock'?'进度钟 · ':'')+(config?.name||latest[0].item.name||id)+' · 最近 '+latest.length+' 次');
  if(recordKind==='dice'&&['integer','dice'].includes(latest[0].item.kind)){
   const numbers=latest.map(e=>e.item.value).filter(Number.isFinite);
   if(numbers.length)wsEl(panel,'p','平均 '+(numbers.reduce((a,b)=>a+b,0)/numbers.length).toFixed(2)+' · 最小 '+Math.min(...numbers)+' · 最大 '+Math.max(...numbers));
  }
  const options=recordKind!=='dice'?null:config?.kind==='weighted'?config.options.map((o,index)=>({title:o.value,weight:o.weight,match:item=>item.option===index})):
   config?.kind==='eventTable'?(config.table.tiers??World.template().tiers).map(t=>({title:t.name,weight:t.weight,match:item=>item.classic?.drawnTier===t.id})):null;
  if(options){
   const sum=options.reduce((a,o)=>a+o.weight,0);
   for(const o of options)wsEl(panel,'p',o.title+' · 实际 '+(latest.filter(r=>o.match(r.item)).length/latest.length*100).toFixed(1)+'% · 设定 '+(o.weight/sum*100).toFixed(1)+'%');
  }
  for(const record of latest){
   const row=wsEl(panel,'details',null,'dice-edit-item');
   wsEl(row,'summary',(record.chat||'对话')+' · 第 '+record.number+' 轮'+(record.item.full?' · ⏰ 满格':''));
   if(recordKind==='dice')diceDetails(row,record.item);else actorHistoryDetails(row,record.item,table);
  }
 }
 if(!rows.length)wsEl(host,'p','还没有随机记录。','help');
 else wsButton(host,'导出 CSV',()=>{
  downloadBlob(new Blob([diceRecordsCSV(rows,table)],{type:'text/csv;charset=utf-8'}),cleanFilename(character.name)+'_骰子记录_'+APP_VERSION+'.csv');
 });
}
function diceRecordsCSV(rows,table){
  const quote=input=>{
   let value=String(input??'');
   if(/^[=+@\-\t\r]/.test(value))value="'"+value;
   return '"'+value.replaceAll('"','""')+'"';
  };
  const data=[['时间','对话','轮次','随机项','类型','原始值','结果','输出方式','模型','费用','记录类别','来源','位置','在场','推进明细','满格动作']];
  for(const r of rows){
   const item=r.item,kind=item.recordKind,config=kind==='entity'?table?.entities?.find(e=>e.id===item.id):kind==='clock'?table?.clocks?.find(c=>c.id===item.id):null;
   data.push([item.at,r.chat,r.number,config?.name||item.name||item.id,item.kind||kind,
    kind==='clock'?item.before:Dice.text(item.raw??''),
    kind==='entity'?item.status:kind==='clock'?String(item.after)+(item.full?' · 满格':''):item.text||Dice.text(item.value??'无事'),
    item.output,item.modelDetails?.model,item.modelDetails?.cost,kind,item.source,item.location,
    item.present===undefined?'':item.present?'在场':'幕后',item.contributions?JSON.stringify(item.contributions):'',item.full?JSON.stringify(item.actions||config?.onFull||{}):'']);
  }
  return '\uFEFF'+data.map(line=>line.map(quote).join(',')).join('\r\n');
}

