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
 if(actorCurrent(chat,table).entities[id].present){showToast(t('这个 NPC 已经在场。'));return}
 await db.snapshotChat(chat,SnapshotReason.addNpc);
 const pending=chat.pending??{afterMessageId:message.id,items:[],status:'ready'};
 pending.items??=[];
 if(!actorForce(chat,table,message,id,pending.items,undefined,undefined,'manual'))return;
 message.actorOutputs=[...(message.actorOutputs||[]).filter(i=>i.entityId!==id),...pending.items.filter(i=>i.entityId===id).map(i=>clone(i))];
 chat.pending=pending;pending.status=diceStatus(pending.items);
 await persistChat(chat);renderAll();
 showToast(t('{name} 已在场，下一轮会带入这次登场。',{name:entity.name}));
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
 const wrap=wsEl(parent,'div',null,'dice-table-wrap');wrap.tabIndex=0;wrap.setAttribute('aria-label',t('{title}表格',{title}));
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
 select(parent,t('{label}类型',{label}),type,[['string',t('文字')],['number',t('数字')],['boolean',t('布尔值')]],v=>{
  type=v;write(type==='number'?Number(field.value):type==='boolean'?field.value==='true':field.value);
 });
 return field;
}
function diceConditions(parent,owner,property,draft,allowed,edit,select,syncEditor){
 const condition=wsEl(parent,'details');wsEl(condition,'summary',t('触发条件'));
 const nextRow=diceGridTable(condition,t('触发条件'),[t('来源'),t('字段'),t('匹配值'),t('操作')]);
 for(const kind of ['state','fields'])for(const [key,value] of Object.entries(owner[property]?.[kind]||{})){
  const [source,field,match,actions]=nextRow();wsEl(source,'span',kind==='state'?t('世界状态'):t('已授权字段'));wsEl(field,'span',key);
  edit(match,t('匹配值（逗号分隔）'),Array.isArray(value)?value.join('，'):String(value),v=>{
   const values=v.split(/[，,]/).map(x=>x.trim());owner[property][kind][key]=values.length===1?values[0]:values;
  });
  wsButton(actions,t('删除'),()=>syncEditor(()=>delete owner[property][kind][key]),'danger').setAttribute('aria-label',t('删除条件'));
 }
 const add=wsEl(condition,'div',null,'dice-inline-controls');
 const options=[...Object.keys(draft.state||{}).map(k=>['state:'+k,t('世界 · {key}',{key:k})]),...allowed.map(k=>['fields:'+k,t('字段 · {key}',{key:k})])];
 const candidate=select(add,t('添加匹配字段'),options[0]?.[0]||'',options,()=>{});
 const button=wsButton(add,t('添加条件'),()=>syncEditor(()=>{
  const index=candidate.value.indexOf(':'),kind=candidate.value.slice(0,index),key=candidate.value.slice(index+1);
  if(!key)return;owner[property]??={};owner[property][kind]??={};owner[property][kind][key]='';
 }));button.disabled=!options.length;
 wsEl(condition,'p',t('留空表示没有附加条件；同一字段可填写多个值，以逗号分隔。'),'help');
}
function diceWeightedTable(parent,item,edit,select,syncEditor){
 const row=diceGridTable(parent,t('加权选项'),[t('选项值'),t('权重'),t('操作')]);
 for(const [i,option] of (item.options||[]).entries()){
  const [value,weight,actions]=row();
  diceScalarInput(value,t('选项值'),option.value,v=>option.value=v,edit,select);
  const n=edit(weight,t('选项权重'),option.weight,v=>option.weight=v,'number');n.min='0';n.step='any';
  wsButton(actions,t('删除'),()=>syncEditor(()=>item.options.splice(i,1)),'danger').setAttribute('aria-label',t('删除选项'));
 }
 wsButton(parent,t('添加一行 · 选项'),()=>syncEditor(()=>{item.options??=[];item.options.push({value:'新选项',weight:1})}));
}
function diceClassicTables(parent,item,draft,edit,select,syncEditor){
 item.table??={tiers:clone(World.template().tiers),events:[]};item.table.tiers??=clone(World.template().tiers);item.table.events??=[];
 const tierRow=diceGridTable(parent,t('经典事件档位'),[t('档位'),t('名字'),t('权重'),t('全局冷却')]);
 for(const tier of item.table.tiers){
  const [id,name,weight,cooldown]=tierRow();wsEl(id,'span',tier.id);
  edit(name,t('档位名字'),tier.name,v=>tier.name=v);
  const w=edit(weight,t('档位权重'),tier.weight,v=>tier.weight=v,'number');w.min='0';w.step='.01';
  if(tier.id!=='none'){const n=edit(cooldown,t('档位全局冷却'),tier.globalCooldown??(tier.id==='major'?8:0),v=>tier.globalCooldown=v,'number');n.min='0'}
 }
 const eventRow=diceGridTable(parent,t('经典事件列表'),[t('事件 ID'),t('档位'),t('权重 / 冷却'),t('事件原型'),t('操作')]);
 for(const [i,event] of item.table.events.entries()){
  const [id,tier,weight,prompt,actions]=eventRow();edit(id,t('事件 ID'),event.id,v=>event.id=v);
  select(tier,t('事件档位'),event.tier,item.table.tiers.filter(t=>t.id!=='none').map(t=>[t.id,t.name]),v=>event.tier=v);
  const w=edit(weight,t('事件权重'),event.weight,v=>event.weight=v,'number');w.min='0';w.step='.01';
  const n=edit(weight,t('事件冷却'),event.cooldown??0,v=>event.cooldown=v,'number');n.min='0';
  edit(prompt,t('事件原型'),event.prompt,v=>event.prompt=v,'textarea');
  diceConditions(prompt,event,'when',draft,item.reads||[],edit,select,syncEditor);
  wsButton(actions,t('删除'),()=>syncEditor(()=>item.table.events.splice(i,1)),'danger').setAttribute('aria-label',t('删除事件'));
 }
 wsButton(parent,t('添加一行 · 事件'),()=>syncEditor(()=>{
  let n=1;while(item.table.events.some(e=>e.id==='event_'+n))n++;
  item.table.events.push({id:'event_'+n,tier:'minor',weight:1,cooldown:0,prompt:'新事件'});
 }));
}
function actorEditTables(parent,draft,fields,edit,select,syncEditor){
 draft.entities??=[];draft.clocks??=[];
 const conflicts=Object.entries({player:t('以玩家为准'),world:t('事件已发生'),character:t('由角色判断')});
 const times=Object.values(fields).filter(f=>['time','counter','number','meter'].includes(f.type));
 const timeOptions=[['',t('自动选择 / 缺失时每 6 轮')],...times.map(f=>[f.key,f.label||f.key])];
 const frequency=(cell,rule)=>{
  select(cell,t('更新频率'),rule.every||'turns',[['turns',t('每 N 轮')],['storyTime',t('每 N 个故事分钟')]],v=>{rule.every=v;syncEditor(()=>{})});
  const n=edit(cell,t('更新间隔 N'),rule.n??4,v=>rule.n=v,'number');n.min='1';
  if(rule.every==='storyTime')select(cell,t('NPC 故事时间字段'),rule.timeField||'',timeOptions,v=>{if(v)rule.timeField=v;else delete rule.timeField});
 };
 const entities=wsEl(parent,'section',null,'actor-editor');entities.dataset.actorEditor='entities';entities.id='entitiesEditor';
 wsEl(entities,'h3',t('NPC 与势力'));wsEl(entities,'p',t('幕后活动仅保存到这段对话；遇见玩家或被拉上台前时，才在下一轮登场。'),'help');
 for(const kind of ['npc','faction']){
  const name=kind==='npc'?'NPC':t('势力');
  const row=diceGridTable(entities,name,[t('名字 / ID'),t('简介@@NPC'),t('初始状态 / 位置'),t('更新频率'),t('浮上方式'),t('启用 / 授权'),t('操作')]);
  for(const [i,entity] of draft.entities.entries()){
   if((entity.kind||'npc')!==kind)continue;
   entity.init??={status:'',location:''};entity.tick??={every:'turns',n:4};entity.surface??={manual:true};entity.reads??=[];
   const [identity,about,initial,tick,surface,options,actions]=row();
   edit(identity,t('{name} 名称',{name}),entity.name,v=>entity.name=v);edit(identity,name+' ID',entity.id,v=>entity.id=v);
   edit(about,t('{name} 简介',{name}),entity.about,v=>entity.about=v,'textarea');
   edit(initial,t('初始状态'),entity.init.status,v=>entity.init.status=v);edit(initial,t('初始位置'),entity.init.location,v=>entity.init.location=v);
   frequency(tick,entity.tick);
   const locations=[...new Set([...Object.keys(fields),...Object.keys(draft.state)])];
   select(surface,t('玩家位置字段'),entity.surface.locationField||'',[['',t('不按位置登场')],...locations.map(k=>[k,fields[k]?.label||draft.state[k]?.note||k])],v=>{if(v)entity.surface.locationField=v;else delete entity.surface.locationField});
   edit(surface,t('允许手动拉上台前'),entity.surface.manual===true,v=>entity.surface.manual=v,'checkbox');
   edit(options,t('启用{name}',{name}),entity.enabled!==false,v=>entity.enabled=v,'checkbox');
   const access=wsEl(options,'details');access.dataset.editorKey='entity:'+entity.id+':access';wsEl(access,'summary',t('读取权限与条件'));
   for(const f of Object.values(fields)){
    const sensitive=diceProgressField(f);
    const control=edit(access,sensitive?t('{field} · 角色进度',{field:f.label||f.key}):(f.label||f.key),entity.reads.includes(f.key),async v=>{
     if(v&&sensitive&&!(await siteConfirm(t('这样世界会知道角色的进度。允许「{name}」读取「{field}」？',{name:entity.name,field:f.label||f.key})))){control.checked=false;return}
     entity.reads=entity.reads.filter(k=>k!==f.key);if(v)entity.reads.push(f.key);
     syncEditor(()=>{});
    },'checkbox');
   }
   diceConditions(access,entity.tick,'when',draft,entity.reads,edit,select,syncEditor);
   select(access,t('登场冲突策略'),entity.conflict||'player',conflicts,v=>entity.conflict=v);
   wsButton(actions,t('删除'),()=>syncEditor(()=>draft.entities.splice(i,1)),'danger').setAttribute('aria-label',t('删除{name}',{name}));
  }
  wsButton(entities,t('添加一行 · {name}',{name}),()=>syncEditor(()=>{
   let n=1;while(draft.entities.some(e=>e.id===kind+'_'+n))n++;
   draft.entities.push({...Actors.entityTemplate(kind+'_'+n),kind,name:kind==='npc'?'新 NPC':'新势力'});
  }));
 }
 const clocks=wsEl(parent,'section',null,'actor-editor');clocks.dataset.actorEditor='clocks';clocks.id='clocksEditor';
 wsEl(clocks,'h3',t('进度钟'));wsEl(clocks,'p',t('多条规则可以一起推进；负数步长会倒退。满格动作留给下一轮，超出的格数不会带入下一圈。'),'help');
 const row=diceGridTable(clocks,t('进度钟'),[t('名字 / ID'),t('格数 / 初始'),t('推进规则'),t('满格动作'),t('显示与后续'),t('操作')]);
 for(const [i,clock] of draft.clocks.entries()){
  clock.advance??=[];clock.onFull??={};
  const [identity,segments,rules,full,options,actions]=row();
  edit(identity,t('进度钟名称'),clock.name,v=>clock.name=v);edit(identity,t('进度钟 ID'),clock.id,v=>clock.id=v);
  const count=edit(segments,t('总格数'),clock.segments,v=>clock.segments=v,'number');count.min='2';count.max='12';
  const init=edit(segments,t('初始格数'),clock.init??0,v=>clock.init=v,'number');init.min='0';init.max=String(clock.segments);
  const ruleDetails=wsEl(rules,'details',null,'actor-rule-details');ruleDetails.dataset.editorKey='clock:'+clock.id+':rules';ruleDetails.open=i===0;wsEl(ruleDetails,'summary',t('推进规则 · {n} 条',{n:clock.advance.length}));
  actorRuleTable(ruleDetails,clock,draft,fields,edit,select,syncEditor);
  const fullDetails=wsEl(full,'details');fullDetails.dataset.editorKey='clock:'+clock.id+':full';wsEl(fullDetails,'summary',t('满格时做什么'));
  edit(fullDetails,t('满格注入文字'),clock.onFull.inject||'',v=>clock.onFull.inject=v,'textarea');
  select(fullDetails,t('满格强制掷骰'),clock.onFull.roll||'',[['',t('不掷骰')],...draft.items.map(x=>[x.id,x.name])],v=>clock.onFull.roll=v||null);
  select(fullDetails,t('满格拉上台前'),clock.onFull.surface||'',[['',t('不指定 NPC')],...draft.entities.map(x=>[x.id,x.name])],v=>clock.onFull.surface=v||null);
  actorStateWrites(fullDetails,clock.onFull,draft,edit,select,syncEditor);
  edit(options,t('启用进度钟'),clock.enabled!==false,v=>clock.enabled=v,'checkbox');
  edit(options,t('在 HUD 显示'),clock.visible===true,v=>clock.visible=v,'checkbox');
  select(options,t('满格之后'),clock.afterFull||'reset',[['reset',t('清零重新开始')],['stay',t('停在满格')],['disable',t('停用')]],v=>clock.afterFull=v);
  select(options,t('满格冲突策略'),clock.conflict||'world',conflicts,v=>clock.conflict=v);
  wsButton(actions,t('删除'),()=>syncEditor(()=>draft.clocks.splice(i,1)),'danger').setAttribute('aria-label',t('删除进度钟'));
 }
 wsButton(clocks,t('添加一行 · 进度钟'),()=>syncEditor(()=>{
  let n=1;while(draft.clocks.some(c=>c.id==='clock_'+n))n++;
  draft.clocks.push(Actors.clockTemplate('clock_'+n));
 }));
}
function actorRuleTable(parent,clock,draft,fields,edit,select,syncEditor){
 const nextRow=diceGridTable(parent,t('推进规则'),[t('类型'),t('条件'),t('推进'),t('操作')]);
 const kinds=[['turns',t('按轮数')],['storyTime',t('按故事时间')],['dice',t('按骰子结果')],['state',t('按世界状态')],['story',t('按剧情')]];
 for(const [i,rule] of clock.advance.entries()){
  const [type,condition,step,actions]=nextRow();
  select(type,t('推进类型'),rule.by,kinds,v=>syncEditor(()=>{
   const defaults={turns:{n:5,step:1},storyTime:{n:240,step:1},dice:{item:draft.items[0]?.id||'',when:['雨'],step:1},state:{key:Object.keys(draft.state)[0]||'',equals:'',step:1},story:{about:'',max:2}};
   clock.advance[i]={by:v,...defaults[v]};
  }));
  if(['turns','storyTime'].includes(rule.by)){
   const n=edit(condition,rule.by==='turns'?t('轮数间隔'):t('故事分钟间隔'),rule.n,v=>rule.n=v,'number');n.min='1';
   if(rule.by==='storyTime'){
    const times=Object.values(fields).filter(f=>['time','counter','number','meter'].includes(f.type));
    select(condition,t('进度钟故事时间字段'),rule.timeField||'',[['',t('自动选择 / 缺失时每 6 轮')],...times.map(f=>[f.key,f.label||f.key])],v=>{if(v)rule.timeField=v;else delete rule.timeField});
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
   select(condition,t('指定随机项'),rule.item||'',[['',t('请选择随机项')],...draft.items.map(item=>[item.id,item.name])],v=>{rule.item=v;if(Array.isArray(rule.when))rule.when=parseValues(rule.when.join('，'))});
   const mode=Array.isArray(rule.when)?'values':Dice.own(rule.when||{},'min')&&Dice.own(rule.when||{},'max')?'range':Dice.own(rule.when||{},'min')?'min':'max';
   select(condition,t('骰子匹配方式'),mode,[['values',t('匹配值列表')],['min',t('不小于')],['max',t('不大于')],['range',t('数值范围')]],v=>syncEditor(()=>{
    rule.when=v==='values'?['雨']:v==='range'?{min:1,max:6}:{[v]:1};
   }));
   if(mode==='values'){
    edit(condition,t('骰子匹配值（逗号分隔）'),rule.when.join('，'),v=>rule.when=parseValues(v));
    wsEl(condition,'p',t('数字直接填写；概率结果填 true / false。'),'help');
   }
   if(['min','range'].includes(mode))edit(condition,t('最小结果'),rule.when.min,v=>rule.when.min=v,'number');
   if(['max','range'].includes(mode))edit(condition,t('最大结果'),rule.when.max,v=>rule.when.max=v,'number');
  }else if(rule.by==='state'){
   select(condition,t('世界状态键'),rule.key||'',[['',t('请选择状态')],...Object.keys(draft.state).map(k=>[k,draft.state[k].note||k])],v=>rule.key=v);
   edit(condition,t('状态等于'),rule.equals??'',v=>rule.equals=v);
  }else if(rule.by==='story'){
   edit(condition,t('剧情推进依据'),rule.about||'',v=>rule.about=v,'textarea');
   const max=edit(step,t('每轮最多推进'),rule.max??2,v=>rule.max=v,'number');max.min='0';
  }
  if(rule.by!=='story')edit(step,t('推进格数'),rule.step??1,v=>rule.step=v,'number');
  wsButton(actions,t('删除'),()=>syncEditor(()=>clock.advance.splice(i,1)),'danger').setAttribute('aria-label',t('删除规则'));
 }
 wsButton(parent,t('添加一行 · 规则'),()=>syncEditor(()=>clock.advance.push({by:'turns',n:5,step:1})));
}
function actorStateWrites(parent,full,draft,edit,select,syncEditor){
 const row=diceGridTable(parent,t('满格改写世界状态'),[t('状态键'),t('新值'),t('操作')]);
 for(const [key,value] of Object.entries(full.writeState||{})){
  const [name,newValue,actions]=row();wsEl(name,'span',key);edit(newValue,t('满格状态值'),value,v=>full.writeState[key]=v);
  wsButton(actions,t('删除'),()=>syncEditor(()=>delete full.writeState[key]),'danger').setAttribute('aria-label',t('删除改写'));
 }
 const choices=Object.keys(draft.state).filter(k=>!Dice.own(full.writeState||{},k));
 const add=wsEl(parent,'div',null,'dice-inline-controls');
 const key=select(add,t('添加改写状态'),choices[0]||'',choices.map(k=>[k,draft.state[k].note||k]),()=>{});
 const button=wsButton(add,t('添加一行 · 改写'),()=>syncEditor(()=>{if(key.value){full.writeState??={};full.writeState[key.value]=''}}));button.disabled=!choices.length;
}
function actorHud(host,chat,table){
 if(!table?.entities?.length&&!table?.clocks?.length)return false;
 const current=actorCurrent(chat,table),present=(table.entities||[]).filter(e=>e.enabled!==false&&current.entities[e.id]?.present);
 const visible=(table.clocks||[]).filter(c=>c.enabled!==false&&c.visible);
 if(present.length){const line=wsEl(host,'div',t('在场：{names}',{names:tList(present.map(e=>e.name))}),'actor-hud-present');line.id='actorPresentHud'}
 for(const clock of visible){
  const state=current.clocks[clock.id]||{},filled=Math.max(0,Math.min(clock.segments,state.filled??state.value??clock.init??0));
  const line=wsEl(host,'div',null,'actor-hud-clock');line.dataset.clockId=clock.id;
  wsEl(line,'span',clock.name);const squares=wsEl(line,'span','■'.repeat(filled)+'□'.repeat(clock.segments-filled),'actor-clock-segments');squares.setAttribute('aria-hidden','true');
  const count=filled+'/'+clock.segments;
  wsEl(line,'span',state.disabled?t('{count} · 已停用',{count}):state.stopped?t('{count} · 已满格',{count}):count,'actor-clock-number');
  line.setAttribute('aria-label',clock.name+' '+filled+'/'+clock.segments);
 }
 return present.length>0||visible.length>0;
}
function actorOverview(node,chat,table,enabled){
 let panel=$('npcOverview');
 if(!table?.entities?.length){panel?.remove();return}
 if(!panel||panel.parentElement!==node){panel?.remove();panel=wsEl(node,'details',null,'advanced actor-overview');panel.id='npcOverview';wsEl(panel,'summary',t('NPC 一览 · 幕后信息，可能剧透'));wsEl(panel,'div',null,'actor-overview-body')}
 const body=panel.querySelector('.actor-overview-body');body.replaceChildren();const current=actorCurrent(chat,table);
 const present=wsEl(body,'section'),backstage=wsEl(body,'details');wsEl(present,'h4',t('台前'));wsEl(backstage,'summary',t('幕后 · 可能剧透'));
 for(const kind of ['npc','faction']){
  const configs=table.entities.filter(e=>(e.kind||'npc')===kind);if(!configs.length)continue;
  for(const entity of configs){
   const value=current.entities[entity.id]||entity.init||{},row=wsEl(value.present?present:backstage,'section',null,'actor-overview-row');row.dataset.entityId=entity.id;
   const status=entity.enabled===false?t('已停用'):value.present?t('在场'):t('幕后');
   wsEl(row,'strong',kind==='faction'?t('势力 · {name} · {status}',{name:entity.name,status}):entity.name+' · '+status);
   wsEl(row,'p',t('状态：{status}',{status:value.status||t('（空）')}));wsEl(row,'p',t('位置：{location}',{location:value.location||t('（空）')}));
   if(value.note)wsEl(row,'p',value.note,'help');
   if(entity.surface?.manual){
    const button=wsButton(row,t('拉上台前 · {name}',{name:entity.name}),async()=>{
     if(!idle())return;await actorSurface(chat,entity.id);worldOptions();renderAll();showToast(t('{name} 将在下一轮登场。',{name:entity.name}));
    });button.disabled=!enabled||entity.enabled===false||!!value.present;
   }
  }
 }
}
function actorHistoryDetails(parent,item,table){
 if(item.recordKind==='entity'){
  const config=table?.entities?.find(e=>e.id===item.id),sources={tick:t('幕后更新'),story:t('剧情改写'),manual:t('手动')};
  wsEl(parent,'p',(config?.name||item.name||item.id)+' · '+(sources[item.source]||item.source||t('更新')));
  if(item.status!==undefined)wsEl(parent,'p',t('状态：{status}',{status:item.status}));
  if(item.location!==undefined)wsEl(parent,'p',t('位置：{location}',{location:item.location}));
  if(item.present!==undefined)wsEl(parent,'p',item.present?t('在场'):t('幕后'));
  if(item.note)wsEl(parent,'p',item.note,'help');
 }else{
  const config=table?.clocks?.find(c=>c.id===item.id);
  wsEl(parent,'p',(config?.name||item.name||item.id)+' · '+item.before+' → '+item.after+(item.full?t(' · ⏰ 满格'):''));
  for(const c of item.contributions||[])wsEl(parent,'p',t('规则 {index} · {type} · {step} 格',{index:Number(c.index??0)+1,type:{turns:t('轮数'),storyTime:t('故事时间'),dice:t('骰子'),state:t('世界状态'),story:t('剧情')}[c.by]||c.by,step:(c.step>=0?'+':'')+c.step}));
  if(item.full)wsEl(parent,'p',t('满格动作：{actions}',{actions:JSON.stringify(item.actions||config?.onFull||{})}));
 }
 if(item.modelDetails){const batch=wsEl(parent,'details');wsEl(batch,'summary',t('世界模型请求与回复'));wsEl(batch,'pre',JSON.stringify(item.modelDetails,null,2),'ws-version-text')}
}

function diceForecast(){
 const box=$('diceForecast');if(!box)return;
 const chat=currentChat;
 const show=chat&&(chat.world?.forecast??state.settings.diceForecastDefault)&&worldEnabled(chat);
 const items=show?chat.pending?.items.filter(i=>i.status==='ready'&&i.output!=='state'&&i.text)||[]:[];
 box.hidden=homeVisible||!items.length;
 box.textContent=box.hidden?'':t('预报 · {forecast}',{forecast:items.map(i=>i.text).join(' · ')});
}
function worldRenderHud(){
 const host=$('worldHud');if(!host)return;
 const table=worldTable(),chat=currentChat,show=!homeVisible&&worldEnabled(chat,table);
 const values=show?Dice.replay(table,chat.messages):{};
 host.hidden=!Object.keys(values).length;host.replaceChildren();
 if(!host.hidden){
  wsEl(host,'span',t('世界：'));
  const names={initial:t('初始'),dice:t('掷出'),story:t('剧情改写'),manual:t('手动'),clock:t('进度钟@@来源')};
  for(const [key,value] of Object.entries(values)){
   const b=wsEl(host,'button',value.value||t('（空）'),'dice-state-value');
   const title=t('{name} · 第 {n} 轮 · {source}',{name:table.state[key].note||key,n:value.round,source:names[value.source]});
   b.title=title;
   b.onclick=()=>{
    if(!idle())return;
    const note=$('diceStateTitle');note.textContent=title;note.hidden=false;
    $('diceStateEdit').hidden=!chat.messages.length;
    $('diceStateInput').value=value.value;
    $('diceStateSave').onclick=()=>runUI(async()=>{
     await db.snapshotChat(chat,SnapshotReason.editWorld);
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
  const button=wsButton(host,t('手动触发 · {name}',{name:item.name}),async()=>{
   if(!idle())return;
   const last=chat.messages.findLast(m=>m.role==='assistant'&&!m.partial);
   const result=await diceStage(chat,currentCharacter,last,{manualId:item.id});
   showToast(result.length?t('已掷骰，结果留给下一轮。'):t('当前未满足该项的条件或仍在冷却。'));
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
function diceConflictLabel(conflict){
 if(slothLanguage==='zh')return Dice.conflicts[conflict];
 return {player:t('以玩家为准'),world:t('事件已发生'),character:t('由角色判断')}[conflict];
}
function diceDetails(host,item,includeBatch=true){
 if(item.kind==='clock'||item.kind==='entity'){
  wsEl(host,'p',(item.kind==='clock'?t('⏰ {name}：满格',{name:item.name}):t('{name} · 登场',{name:item.name})));
  if(item.text)wsEl(host,'p',item.text);
  if(Object.keys(item.writes||{}).length)wsEl(host,'p',Object.entries(item.writes).map(([k,v])=>k+' → '+v).join(' · '));
  return;
 }
 wsEl(host,'p',t('{name} · {result} · 原始值 {raw}',{name:item.name,result:Dice.text(item.value??t('无事')),raw:Dice.text(item.raw)}));
 const range=item.range?.join('–')||item.expr||'';
 wsEl(host,'p',[range,item.points?.join(' + '),item.output,diceConflictLabel(item.conflict),item.status==='failed'?t('生成失败'):''].filter(Boolean).join(' · '),'help');
 if(item.classic)wsEl(host,'p',t('档位 {tier} · 候选 {n} · {event}',{tier:item.classic.tierName,n:item.classic.candidates,event:item.classic.eventId||t('无事件')}));
 if(item.text)wsEl(host,'p',item.text);
 if(Object.keys(item.writes||{}).length)wsEl(host,'p',Object.entries(item.writes).map(([k,v])=>k+' → '+v).join(' · '));
 if(includeBatch&&item.modelDetails){
  const batch=wsEl(host,'details');wsEl(batch,'summary',t('世界模型请求与回复'));
  wsEl(batch,'p',worldUsage(item.modelDetails)||item.modelDetails.error||'','help');
  wsEl(batch,'pre',JSON.stringify({messages:item.modelDetails.request,reply:item.modelDetails.reply,error:item.modelDetails.error},null,2),'ws-version-text');
 }
}
function diceCard(container,user){
 if(!user.dice?.length)return;
 const card=wsEl(container,'details',null,'world-event');
 const labels=user.dice.map(i=>{
  if(i.kind==='clock')return t('⏰ {name}：满格',{name:i.name});
  if(i.kind==='entity')return t('👤 {name}：登场',{name:i.name});
  if(slothLanguage==='zh')return i.name+'：'+(typeof i.value==='boolean'?(i.value?'是':'否'):Dice.text(i.value??'无事'));
  const value=typeof i.value==='boolean'?(i.value?t('是'):t('否')):Dice.text(i.value??t('无事'));
  return t('{name}：{value}',{name:i.name,value});
 });
 wsEl(card,'summary','🎲 '+labels.join(' · '));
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
   wsEl(host,'p',t('骰子能让世界自己动起来，比如天气变化、NPC 来访、风暴逼近。所有对话共用这里的设定。'));
   const example=wsEl(host,'details');wsEl(example,'summary',t('看看示例'));
   wsEl(example,'p',t('每六轮抽取一次天气，港务长到达灯塔时登场，风暴进度钟满格后触发暴风雨。'));
   if(prepared){
    wsEl(host,'p',prepared.reason,'help');
    if(prepared.draft)wsButton(host,t('查看草稿'),()=>{warnings=prepared.draft.warnings;start(clone(prepared.draft.table))});
   }
   wsButton(host,t('手动新建'),()=>start(Dice.template()));
   wsButton(host,t('让 AI 起草'),async()=>{
    try{const result=await diceDraft(character);warnings=result.warnings;start(result.table);showToast(t('骰子草稿已备好，检查后保存。'))}
    catch(error){showToast(t('没有生成可用的草稿 · {error}',{error:API.redact(error.message)}),true)}
   });
   return;
  }
  wsEl(stateHost,'h3',t('世界状态'));wsEl(host,'h3',t('随机项'));
  const error=wsEl(host,'p','', 'error-panel');error.hidden=true;error.id='worldValidation';error.setAttribute('role','alert');
  const showErrorHere=e=>{error.textContent=e.message;error.hidden=false;error.scrollIntoView?.({block:'center'})};
  if(warnings.length)wsEl(host,'p',t('草稿跳过 {n} 项\n{warnings}',{n:warnings.length,warnings:warnings.join('\n')}),'dice-warnings help');
  if(draft.items?.filter(i=>i.enabled!==false).length>5)wsEl(host,'p',t('随机项较多，需要模型处理的部分会变慢、变贵。'),'help');
  const commits=[];
  let raw;
  const read=()=>{
   if(raw){
    try{return Dice.validate(JSON.parse(raw.value),fields)}catch(e){throw Error(t('第 {line} 行附近 · {error}',{line:worldJsonLine(raw.value),error:e.message}))}
   }
   for(const commit of commits)commit();
   return Dice.validate(draft,fields);
  };
  const syncEditor=doIt=>{
   try{for(const commit of commits)commit();doIt();wsDirty=true;draw()}catch(e){showErrorHere(e)}
  };
  wsButton(host,rawMode?t('可视化编辑'):t('原始 JSON'),()=>{
   try{draft=read();rawMode=!rawMode;draw()}catch(e){showErrorHere(e)}
  });
  if(rawMode){
   raw=edit(host,t('世界表 JSON'),JSON.stringify(draft,null,2),()=>{},'textarea');raw.rows=20;
  }else{
   draft.state??={};draft.items??=[];
   edit(stateHost,t('世界设定'),draft.setting,v=>draft.setting=v,'textarea');
   edit(stateHost,t('新对话默认开启骰子'),draft.enabled!==false,v=>draft.enabled=v,'checkbox');
   for(const [key,value] of Object.entries(draft.state)){
    const row=wsEl(stateHost,'section',null,'dice-edit-item');wsEl(row,'strong',key);
    edit(row,t('初始值'),value.init,v=>value.init=v);edit(row,t('说明'),value.note,v=>value.note=v);
    wsButton(row,t('移除状态'),()=>syncEditor(()=>delete draft.state[key]),'danger');
   }
   const key=edit(stateHost,t('新状态键'),'',()=>{});
   wsButton(stateHost,t('添加状态'),()=>syncEditor(()=>{
    if(!Dice.key(key.value.trim())||Dice.own(draft.state,key.value.trim()))throw Error(t('请输入未使用的状态键。'));
    draft.state[key.value.trim()]={init:'',note:''};
   }));
   for(const [i,item] of draft.items.entries()){
    item.trigger??={every:'turns',n:1};item.reads??=[];
    const row=wsEl(host,'details',null,'dice-edit-item');row.dataset.editorKey='item:'+item.id;row.open=i===0;
    wsEl(row,'summary',item.name||item.id);
    edit(row,t('启用随机项'),item.enabled!==false,v=>item.enabled=v,'checkbox');
    edit(row,t('名称'),item.name,v=>item.name=v);edit(row,'ID',item.id,v=>item.id=v);
    select(row,t('类型'),item.kind,[['integer',t('范围整数')],['weighted',t('加权抽取')],['chance',t('概率触发')],['dice',t('骰子表达式')],['eventTable',t('事件表')]],v=>{
     syncEditor(()=>{
      item.kind=v;item.min??=1;item.max??=6;item.chance??=15;item.expr??='1d6';
      item.options??=[{value:'示例',weight:1}];item.table??={tiers:World.template().tiers,events:[]};
     });
    });
    if(item.kind==='integer'){edit(row,t('最小值'),item.min,v=>item.min=v,'number');edit(row,t('最大值'),item.max,v=>item.max=v,'number')}
    if(item.kind==='chance')edit(row,t('概率 %'),item.chance,v=>item.chance=v,'number').step='any';
    if(item.kind==='dice')edit(row,t('表达式'),item.expr,v=>item.expr=v);
    if(item.kind==='weighted')diceWeightedTable(row,item,edit,select,syncEditor);
    if(item.kind==='eventTable')diceClassicTables(row,item,draft,edit,select,syncEditor);
    edit(row,t('含义'),item.meaning,v=>item.meaning=v,'textarea');
    select(row,t('频率类型'),item.trigger.every??'turns',[['turns',t('每 N 轮')],['storyTime',t('每 N 个故事分钟')]],v=>{item.trigger.every=v;syncEditor(()=>{})});
    edit(row,t('间隔 N'),item.trigger.n??1,v=>item.trigger.n=v,'number');
    if(item.trigger.every==='storyTime'){
     const time=Object.values(fields).filter(f=>['time','counter','number','meter'].includes(f.type));
     select(row,t('故事时间字段'),item.trigger.timeField||'',[['',t('请选择')],...time.map(f=>[f.key,f.label||f.key])],v=>{item.trigger.timeField=v;syncEditor(()=>{})});
     if(!time.some(f=>f.key===item.trigger.timeField))wsEl(row,'p',t('这一项需要时间字段。缺少时每 6 轮触发。'),'help');
    }
    edit(row,t('仅手动触发'),item.trigger.manual,v=>item.trigger.manual=v,'checkbox');
    edit(row,t('冷却轮数'),item.cooldown??0,v=>item.cooldown=v,'number');
    const when=wsEl(row,'details');when.dataset.editorKey='item:'+item.id+':access';wsEl(when,'summary',t('触发条件和授权'));
    diceConditions(when,item.trigger,'when',draft,item.reads,edit,select,syncEditor);
    for(const f of Object.values(fields)){
     const sensitive=diceProgressField(f);
     const control=edit(when,sensitive?t('{field} · 角色进度',{field:f.label||f.key}):(f.label||f.key),item.reads.includes(f.key),async v=>{
      if(v&&sensitive&&!(await siteConfirm(t('这样世界会知道角色的进度。允许这项骰子读取「{field}」？',{field:f.label||f.key})))){control.checked=false;return}
      item.reads=item.reads.filter(k=>k!==f.key);if(v)item.reads.push(f.key);
      syncEditor(()=>{});
     },'checkbox');
    }
    select(row,t('输出'),item.output,[['inject',t('直接注入')],['model',t('世界模型写内容')],['state',t('只写状态')]],v=>item.output=v);
    edit(row,t('模板（可用 {result}）'),item.template,v=>item.template=v);
    select(row,t('写入状态'),item.writeState||'',[['',t('不写入')],...Object.keys(draft.state).map(k=>[k,k])],v=>{if(v)item.writeState=v;else delete item.writeState});
    select(row,t('让 NPC 上台前'),item.surface||'',[['',t('不指定 NPC')],...(draft.entities||[]).map(e=>[e.id,e.name])],v=>{if(v)item.surface=v;else delete item.surface});
    select(row,t('冲突策略'),item.conflict??'player',Object.entries({player:t('以玩家为准'),world:t('事件已发生'),character:t('由角色判断')}),v=>item.conflict=v);
    wsButton(row,t('移除随机项'),()=>syncEditor(()=>draft.items.splice(i,1)),'danger');
   }
   wsButton(host,t('添加随机项'),()=>syncEditor(()=>{
    let n=1;while(draft.items.some(i=>i.id==='item_'+n))n++;
    draft.items.push(Dice.itemTemplate('item_'+n));
   }));
   actorEditTables(editorRoot,draft,fields,edit,select,syncEditor);
  }
  const save=async()=>{
   let value;try{value=read()}catch(e){showErrorHere(e);return}
   const newlyAllowed=['items','entities'].flatMap(kind=>(value[kind]||[]).flatMap(i=>(i.reads||[]).filter(k=>fields[k]&&diceProgressField(fields[k])&&!actual?.[kind]?.find(old=>old.id===i.id)?.reads?.includes(k))));
   if(newlyAllowed.length&&!(await siteConfirm(t('这样世界会知道角色的进度。保存对这些字段的授权？\n{fields}',{fields:tList([...new Set(newlyAllowed)])}))))return;
   const next=clone(character);
   next.cardV2.data.extensions={...next.cardV2.data.extensions,[worldKey]:clone(value)};
   await roleSave(character,next,RoleEditSource.manual,'世界表 v3');
   await db.setMeta(diceDraftKey(character.id),null);
   if(currentChat?.characterId===next.id){diceInvalidate(currentChat);await persistChat(currentChat);await diceRecalculate(currentChat,next)}
   wsDirty=false;await wsRender();showToast(t('世界表已保存。'));
  };
  wsButton(host,t('保存世界表'),save,'primary');
  if(!rawMode&&(draft.entities?.length||draft.clocks?.length)){
   const footer=wsEl(editorRoot,'div',null,'actor-editor-save');footer.dataset.actorEditor='save';
   wsButton(footer,t('保存 NPC 与进度钟'),save,'primary');
   wsEl(footer,'p',t('保存会同时写入本页的世界状态、随机项、NPC 和进度钟。'),'help');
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
  wsEl(panel,'summary',t('{type}{name} · 最近 {n} 次',{type:recordKind==='entity'?'NPC · ':recordKind==='clock'?t('进度钟 · '):'',name:config?.name||latest[0].item.name||id,n:latest.length}));
  if(recordKind==='dice'&&['integer','dice'].includes(latest[0].item.kind)){
   const numbers=latest.map(e=>e.item.value).filter(Number.isFinite);
   if(numbers.length)wsEl(panel,'p',t('平均 {mean} · 最小 {min} · 最大 {max}',{mean:(numbers.reduce((a,b)=>a+b,0)/numbers.length).toFixed(2),min:Math.min(...numbers),max:Math.max(...numbers)}));
  }
  const options=recordKind!=='dice'?null:config?.kind==='weighted'?config.options.map((o,index)=>({title:o.value,weight:o.weight,match:item=>item.option===index})):
   config?.kind==='eventTable'?(config.table.tiers??World.template().tiers).map(t=>({title:t.name,weight:t.weight,match:item=>item.classic?.drawnTier===t.id})):null;
  if(options){
   const sum=options.reduce((a,o)=>a+o.weight,0);
   for(const o of options)wsEl(panel,'p',t('{option} · 实际 {actual}% · 设定 {expected}%',{option:o.title,actual:(latest.filter(r=>o.match(r.item)).length/latest.length*100).toFixed(1),expected:(o.weight/sum*100).toFixed(1)}));
  }
  for(const record of latest){
   const row=wsEl(panel,'details',null,'dice-edit-item');
   wsEl(row,'summary',t('{chat} · 第 {n} 轮{full}',{chat:record.chat||t('对话@@单段'),n:record.number,full:record.item.full?t(' · ⏰ 满格'):''}));
   if(recordKind==='dice')diceDetails(row,record.item);else actorHistoryDetails(row,record.item,table);
  }
 }
 if(!rows.length)wsEl(host,'p',t('还没有随机记录。'),'help');
 else wsButton(host,t('导出 CSV'),()=>{
  downloadBlob(new Blob([diceRecordsCSV(rows,table)],{type:'text/csv;charset=utf-8'}),cleanFilename(character.name)+t('_骰子记录_')+APP_VERSION+'.csv');
 });
}
function diceRecordsCSV(rows,table){
  const quote=input=>{
   let value=String(input??'');
   if(/^[=+@\-\t\r]/.test(value))value="'"+value;
   return '"'+value.replaceAll('"','""')+'"';
  };
  const data=[[t('时间@@CSV'),t('对话@@CSV'),t('轮次@@CSV'),t('随机项@@CSV'),
   t('类型@@CSV'),t('原始值@@CSV'),t('结果@@CSV'),t('输出方式@@CSV'),
   t('模型@@CSV'),t('费用@@CSV'),t('记录类别@@CSV'),t('来源@@CSV'),
   t('位置@@CSV'),t('在场@@CSV'),t('推进明细@@CSV'),t('满格动作@@CSV')]];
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

