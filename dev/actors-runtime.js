// v0.13 NPC and clock helpers. They share the existing settlement requests.
function actorHas(table){return !!(table&&((table.entities?.length||0)+(table.clocks?.length||0)))}
function actorCharacter(chat){
 if(currentCharacter?.id===chat?.characterId||!chat?.characterId)return currentCharacter;
 return characters.find(c=>c.id===chat.characterId)||currentCharacter;
}
function actorView(chat,message){
 return !message||chat.messages.some(m=>m===message||message.id&&m.id===message.id)?chat:{...chat,messages:[...chat.messages,message]};
}
function actorCurrent(chat,table=worldTable()){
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
 const table=worldTable(actorCharacter(chat)),fields=[...startFields];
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
 const table=worldTable(actorCharacter(chat));if(!table)return;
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
 const table=worldTable(actorCharacter(chat)),entity=table?.entities?.find(e=>e.id===id);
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
 const table=worldTable(actorCharacter(chat));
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
 const table=worldTable(actorCharacter(chat));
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
