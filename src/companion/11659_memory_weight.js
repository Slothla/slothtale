/* v0.21 · Weighted companion memory. No RP prompt or fixed prefix is changed here. */
const COMPANION_OPENING_HOURS = 6;
const COMPANION_PIN_LIMIT = 30;
const companionMemoryTurns = new WeakMap();
const companionEmotionJobs = new Map();
function companionSettings(archive) {
 const prefs=archive?.settings||{};
 return {emotion:prefs.emotion===true,workOpening:prefs.workOpening===true,
  ownLife:['unset','none','small','free'].includes(prefs.ownLife)?prefs.ownLife:'unset'};
}
function normalizeCompanionArchive(archive) {
 archive=archive&&typeof archive==='object'&&!Array.isArray(archive)?archive:{};
 archive.schema=archive.schema===2?2:1;
 for(const key of ['days','topics','months','hits'])if(!archive[key]||typeof archive[key]!=='object'||Array.isArray(archive[key]))archive[key]={};
 for(const key of ['proposals','migration','open','pins'])if(!Array.isArray(archive[key]))archive[key]=[];
 archive.pins=[...new Set(archive.pins.filter(id=>typeof id==='string'))];
 archive.relationship??=null;archive.userProfile??=null;archive.status??=null;
 for(const item of archive.open)if(item.status==='open'){
  item.lastSeen??=item.since;item.shown??=0;
 }
 archive.settings={...(archive.settings||{}),...companionSettings(archive)};
 for(const key of ['corrections','voice']) {
  if(!archive[key]||typeof archive[key]!=='object'||Array.isArray(archive[key]))archive[key]={};
  for(const field of ['raw','rules','history'])if(!Array.isArray(archive[key][field]))archive[key][field]=[];
 }
 return archive;
}
function companionAge(date,today) {
 const left=Date.parse(safe(date).slice(0,10)+'T12:00:00Z'),right=Date.parse(safe(today).slice(0,10)+'T12:00:00Z');
 return Number.isFinite(left)&&Number.isFinite(right)?Math.max(0,(right-left)/86400000):365;
}
function companionItemPinned(item,archive) {
 const id=typeof item==='string'?item:item.id;
 return !!archive?.pins?.includes(id)||!!(typeof item==='object'&&id?.startsWith('open:')&&archive?.pins?.includes(item.source));
}
function companionItemDate(item,archive) {
 if(item.date)return item.date;
 if(item.id?.startsWith('day:'))return item.id.slice(4);
 if(item.since)return item.since;
 if(item.id?.startsWith('topic:')) {
  const topic=Object.values(archive?.topics||{}).find(row=>row.name===item.id.slice(6));
  return (topic?.points||[]).map(row=>row.date).sort().at(-1)||'';
 }
 return '';
}
function companionItemEmotion(item,archive) {
 return emotionForMemory(item,archive);
}
function memoryWeight(item,archive,today) {
 if(companionItemPinned(item,archive))return Infinity;
 const hit=archive?.hits?.[item.id]||{},n=Math.max(0,Number(hit.n)||0);
 const frequent=Math.log2(1+n)*Math.pow(.5,companionAge(hit.last,today)/60);
 const emotion=companionSettings(archive).emotion?(companionItemEmotion(item,archive)-3)*.4:0;
 const recency=Math.max(0,1-companionAge(companionItemDate(item,archive),today)/365);
 return frequent+emotion+recency;
}
function companionOpenPinned(item,archive) {
 return companionItemPinned({id:'open:'+item.id,source:item.source},archive);
}
function companionShiftDay(date,days){
 return new Date(Date.parse(date+'T12:00Z')+days*86400000).toISOString().slice(0,10);
}
// Use the civil day of the conversation, including when finalizing old imports.
function companionCalendar(date,language){
 const en=language==='en'&&new Intl.DateTimeFormat('en',{weekday:'long',timeZone:'UTC'});
 const entry=date=>({date,weekday:en?en.format(new Date(date)):companionWeekday(date)});
 const first=companionShiftDay(date,-7-(new Date(date+'T12:00Z').getUTCDay()+6)%7);
 return {today:entry(date),days:Array.from({length:28},(_,i)=>entry(companionShiftDay(first,i)))};
}
function companionCivilDate(value){
 return typeof value==='string'&&/^\d{4}-\d\d-\d\d$/u.test(value)&&Number.isFinite(Date.parse(value))&&companionShiftDay(value,0)===value;
}
function companionTargetDate(value,today,weekday){
 if(!companionCivilDate(value)||value<companionShiftDay(today,-365)||value>companionShiftDay(today,365*5))return '';
 if(typeof weekday==='string')weekday=weekday.replace('星期','周');
 if(weekday!==undefined&&weekday!==new Date(value).getUTCDay()&&weekday!==companionWeekday(value)&&
    weekday!==new Intl.DateTimeFormat('en',{weekday:'long',timeZone:'UTC'}).format(new Date(value)))return '';
 return value;
}
function companionNextRepeat(rule,start){
 // Skip nonexistent civil dates (including Feb 29), never roll the 31st into the next month.
 if(!companionCivilDate(start))return '';
 const within=date=>rule.endDate&&date>rule.endDate?'':date;
 if(rule.unit==='day')return within(start);
 if(rule.unit==='week')return within(companionShiftDay(start,(rule.weekday-new Date(start+'T12:00Z').getUTCDay()+7)%7));
 const y=+start.slice(0,4),m=+start.slice(5,7);
 for(let i=0;i<=8;i++){
  const year=rule.unit==='year',date=new Date(Date.UTC(y+(year?i:0),year?rule.month-1:m-1+i,rule.day));
  const next=date.toISOString().slice(0,10);
  if(date.getUTCDate()===rule.day&&next>=start)return within(next);
 }
 return '';
}
// Model operations carry a calendar rule. The client owns the occurrence date.
function companionRepeatPatch(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return;
 const fields=['unit','weekday','month','day','time','endDate'].filter(k=>value[k]!==undefined);
 if(fields.length)return Object.fromEntries(fields.map(k=>[k,value[k]]));
}
function companionRepeatFields(value,previous){
 if(!value)return;
 const {unit=previous?.unit,time=previous?.time,endDate=previous?.endDate,
  weekday=unit==='week'?previous?.weekday:undefined,
  month=unit==='year'?previous?.month:undefined,
  day=unit==='year'||unit==='month'?previous?.day:undefined}=value;
 if(!['day','week','month','year'].includes(unit))return;
 const valid=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
 if(unit==='week'?!valid(weekday,0,6):weekday!==undefined)return;
 if(unit==='year'?!valid(month,1,12):month!==undefined)return;
 if(unit==='year'||unit==='month'){
  if(!valid(day,1,new Date(Date.UTC(2000,month||1,0)).getUTCDate()))return;
 }else if(day!==undefined)return;
 if(time!==undefined&&(typeof time!=='string'||!/^(?:[01]?\d|2[0-3]):[0-5]\d$/u.test(time)))return;
 if(endDate!==undefined&&!companionCivilDate(endDate))return;
 return companionRepeatPatch({unit,weekday,month,day,time,endDate});
}
const companionVagueHabit=/每(?:天|日|周|月|年|星期)|经常|常常|习惯|总是|\b(?:every|often|usually|weekly|monthly|daily)\b/iu;
function companionOpenDue(item){
 return item.repeat?.next||item.targetDate||'';
}
// Old clients see a retired calendar entry. Only awaiting keeps it actionable.
function companionInFlight(item){return item.status==='open'||!!item.awaiting&&!item.awaiting.rolled;}
function companionCanAnswer(item,date){
 return item.since<=date&&(companionInFlight(item)||
  item.status==='unconfirmed'&&!item.repeat&&item.followedOn===date);
}
function companionMention(item,date){
 if(date<=item.lastSeen)return;
 item.lastSeen=date;
 if(item.awaiting)item.awaiting={shown:false};
}
function companionFinishOpen(archive,item,status,date){
 item.status=status;delete item.awaiting;
 if(status==='unconfirmed')item.followedOn=date;
 if(!item.repeat||status==='dropped'||status==='open')return;
 companionAdvanceRepeat(archive,item,date);
}
function companionAdvanceRepeat(archive,item,date){
 const due=companionOpenDue(item);
 const start=due>=date?companionShiftDay(due,1):date;
 const next=companionNextRepeat(item.repeat,start);
 if(!next)return;
 for(const field of ['dueShown','superseded','awaiting','followedOn'])delete item[field];
 Object.assign(item,{targetDate:next,repeat:{...item.repeat,next},advancedOn:date,status:'open',shown:0});
}
function companionGraceDays(archive,today){
 const days=new Set(archive.dialogDays||[]);
 for(const day of Object.values(archive.days||{})){
  if(day.kind==='work'||day.hasDialogue===false)days.delete(day.date);
  else if(!day.pendingSummary||day.provisional)days.add(day.date);
 }
 return [...days].filter(d=>d<today).sort().slice(-3);
}
function companionRepeatEnded(item,today){
 const end=item.repeat?.endDate;
 return end&&(today>end||companionOpenDue(item)>end);
}
function companionOpenLive(item,archive,today,days){
 if(companionRepeatEnded(item,today))return false;
 const due=companionOpenDue(item);
 if(due){
  if(due>=today||item.remind||companionOpenPinned(item,archive))return true;
  return (days||companionGraceDays(archive,today)).filter(d=>d>due&&d>(item.lastSeen||item.since)).length<3;
 }
 if(companionOpenPinned(item,archive))return true;
 const relative=companionPlanTimes.test(item.text)||companionVagueHabit.test(item.text)||/星期|周末|下个月|next\b/iu.test(item.text);
 const limit=item.kind==='work'?5:relative?14:21;
 return companionAge(item.lastSeen||item.since,today)<=limit;
}
function expireCompanionOpen(archive,today){
 let changed=false;
 const days=companionGraceDays(archive,today);
 for(const item of archive.open||[]){
  if(!companionInFlight(item)&&!item.awaiting?.rolled)continue;
  const live=companionOpenLive(item,archive,today,days);
  if(item.awaiting?.rolled||companionRepeatEnded(item,today)){
   if(!live){item.status='lapsed';delete item.awaiting;changed=true;}
   continue;
  }
  const due=companionOpenDue(item);
  if(due&&due<today){
   // Advance the series once, even after several missed occurrences.
   const rollover=item.repeat&&companionNextRepeat(item.repeat,companionShiftDay(due,1));
   if(!live||rollover&&rollover<=today){
    companionFinishOpen(archive,item,'lapsed',today);changed=true;
   }else if(!item.awaiting){
    item.awaiting={shown:false};
    if(!companionOpenPinned(item,archive))item.status='dropped';
    changed=true;
   }
  }else if(!live){
   item.status='dropped';changed=true;
  }
 }
 return changed;
}
function companionOpenText(text) {
 return safe(text).normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
}
function companionOpenInput(archive,date){
 return (archive.open||[]).filter(row=>companionCanAnswer(row,date)&&companionOpenLive(row,archive,date))
  .map(item=>({id:item.id,text:item.text,kind:item.kind,...(companionOpenDue(item)||item.targetDate===null?{targetDate:companionOpenDue(item)||null}:{}),
   ...(item.outcome?{outcome:item.outcome}:{}),...(item.dependsOn?{dependsOn:item.dependsOn}:{}),
   ...(item.remind?{remind:true}:{}),...(item.dateHistory?.length?{retiredDates:[...new Set(companionRetiredDates(item).map(old=>old.previous))]}:{}),awaiting:!!item.awaiting,repeat:companionRepeatPatch(item.repeat)||false}));
}
// Verified spans are local to the operation, never fields on an open item.
const companionOpenProofs=new WeakMap();
// Parse only calendar fields. Which event changed, and which text
// states the new date, are supplied by the extractor.
function companionCalendarEvidence(text,today){
 const number=s=>{
  if(!s||/^\d+$/u.test(s))return Number(s);
  const digit=n=>'零一二三四五六七八九'.indexOf(n);
  if(!s.includes('十'))return Number([...s].map(digit).join(''));
  const [a,b]=s.split('十');
  return (a?digit(a):1)*10+(b?digit(b):0);
 };
 let date='',time='';
 const rest=text.normalize('NFKC').replaceAll('两','二')
  .replace(/\b\d{4}-\d\d-\d\d\b|(?:(\d{4})年)?(?:([0-9一二三四五六七八九十]{1,3})月)?([0-9一二三四五六七八九十]{1,3})[日号]|下(?:周|星期)([一二三四五六日天])/gu,(raw,y,m,d,w)=>{
   if(w)date=companionShiftDay(today,7-(new Date(today).getUTCDay()+6)%7+'一二三四五六日天'.indexOf(w.replace('天','日')));
   else if(d)date=(y?y+'-':'')+(m?String(number(m)).padStart(2,'0')+'-':'')+String(number(d)).padStart(2,'0');
   else date=raw;
   return '';
  })
  .replace(/(上午|下午|早上|晚上|中午|凌晨)?([0-9零一二三四五六七八九十]{1,3})(?:点(?:([0-9零一二三四五六七八九十]{1,3})分|半)?|:(\d\d))/gu,(raw,period,h,m,mm)=>{
   let hour=number(h);
   if(hour<12&&['下午','晚上','中午'].includes(period))hour+=12;
   if(hour===12&&period==='凌晨')hour=0;
   time=String(hour).padStart(2,'0')+':'+String(raw.endsWith('半')?30:number(mm||m||'0')).padStart(2,'0');
   return '';
  }).trim();
 return {date,time,rest};
}
function companionScheduleEvidence(quote,value,today,targetDate,time){
 if(value&&typeof value!=='string'||time!==undefined&&typeof time!=='string')return false;
 const literal=value&&quote.includes(value);
 const stated=companionCalendarEvidence(quote,today),field=value&&companionCalendarEvidence(value,today);
 const matches=(a,b)=>a.endsWith(b)||b.endsWith(a);
 if(value&&!literal&&(field.rest||!field.date&&!field.time||
  field.date&&(!stated.date||!matches(stated.date,field.date))||field.time&&field.time!==stated.time))return false;
 const date=literal&&field.date||stated.date,clock=literal&&field.time||stated.time;
 return (!targetDate||(!date||matches(targetDate,date))&&(!field?.date||matches(targetDate,field.date)))&&
  (!time||!clock||time.padStart(5,'0')===clock);
}
// A whole-item certificate must cover the goal itself, in order. A shared
// object or project name cannot certify a different handoff or a subtask.
function companionCompletedGoal(quote,item,source){
 const goal=companionOpenText(item.outcome||item.text);
 const before=source.slice(0,source.indexOf(quote)).split(/[,，;；。.!！?？\n]/u).at(-1);
 const clause=companionOpenText(before+quote);
 let at=0;
 for(const ch of goal){
  at=clause.indexOf(ch,at);
  if(at<0)return false;
  at++;
 }
 return !!goal;
}
function companionOpenEvidence(row,proofs){
 const first=proofs?.[0];
 return {text:row?.text||first?.text,quote:first?.evidence?.text??first?.quote??row?.quote,value:row?.value??first?.value};
}
function companionOpenOps(result,existing,date,rejectedOps,proofs){
 const known=new Set(),duplicates=new Set(),ops=[];
 for(const {id} of existing)if(id){
  if(known.has(id))duplicates.add(id);
  known.add(id);
 }
 for(const id of duplicates)known.delete(id);
 for(const row of Array.isArray(result?.open)?result.open:[]){
  const op=row?.op;
  const occurrence=row?.occurrence!==undefined?{occurrence:row.occurrence}:{};
  const reject=(reason,ids,details,source=proofs)=>companionReject(rejectedOps,{op,id:row?.id,ids,factIds:row?.factIds,reason,...details},companionOpenEvidence(row,source));
  // Only an explicit user span about this item may change it. For done,
  // the span must belong to the very fact certifying completion.
  const matches=(id,text)=>{
   if(!proofs)return true;
   const item=existing.find(o=>o.id===id);
   let cited=op==='done'?proofs.filter(f=>f.completedIds?.includes(id)||f.whole===true):proofs;
   if(!cited.length){reject('missing_completion',[id]);return false;}
   const span=f=>f.evidence?.text??f.quote;
   const move=op==='reschedule'||op==='update'&&(row.targetDate!==undefined||row.repeat?.time!==undefined);
   if(text&&!companionOverlap(text,item.text)){reject('different_event',[id],undefined,cited);return false;}
   let reason='different_event';
   const other=s=>existing.some(o=>o.id!==id&&companionOverlap(s,o.text));
   for(const f of cited){
    const quote=span(f);
    const sentences=quote.split(/[。;；！!?\n]/u).filter(s=>companionOverlap(s,item.text));
    const statement=sentences.length===1?sentences[0]:quote;
    const clauses=statement.split(/[，,]/u);
    const named=clauses.filter(s=>companionOverlap(s,item.text));
    const separate=clauses.some(s=>!named.includes(s)&&other(s))&&!named.some(other);
    if(move){
     const scoped=separate&&named.length?named.join('，'):statement;
     if(!f.value&&f.assistantId||!companionScheduleEvidence(scoped,f.value,date,row.targetDate,row.repeat?.time)){
      reason='value_mismatch';continue;
     }
    }else if(f.value&&!f.evidence&&!quote.includes(f.value)){
     reason='value_mismatch';continue;
    }
    if(companionOverlap(quote,item.text)){
     // Shared names and weekday labels cannot identify a second booking
     // when only the other booking has distinct evidence on that date.
     if(existing.some(o=>o.id!==id&&companionOpenDue(o)===companionOpenDue(item)&&
      quote.includes(o.text)&&companionOverlap(quote,o.text,item.text)&&!companionOverlap(quote,item.text,o.text))){
      reason='ambiguous_event';continue;
     }
     const jointlyCompleted=op==='done'&&f.completedIds?.length>1&&
      existing.every(o=>!companionOverlap(quote,o.text)||f.completedIds.includes(o.id));
     if(!move&&!jointlyCompleted&&(separate||statement!==quote&&other(quote)&&!other(statement))){
      reason='ambiguous_event';continue;
     }
     if(op==='done'&&!item.repeat&&(item.outcome||companionOpenDue(item)>date)&&!companionCompletedGoal(quote,item,f.source)){
      reason='missing_completion';continue;
     }
     if(f.evidence&&other(quote)&&!companionOverlap(f.text,item.text))continue;
     return true;
    }
    // An isolated topic immediately before a date may name the event.
    // Never use a different clause as proof of completion or cancellation.
    if(!move||other(quote))continue;
    const prefix=f.source.slice(0,f.source.indexOf(quote)).trim().replace(/[,，]$/u,'');
    if(prefix&&item.text.includes(prefix)&&companionOverlap(prefix,item.text)&&!other(prefix))return true;
    if(existing.some(o=>companionOverlap(f.source,o.text)))continue;
    if(!f.assistant||!companionOverlap(f.assistant,item.text))continue;
    if(!other(f.assistant))return true;
    reason='ambiguous_event';
   }
   reject(reason,[id],undefined,cited);return false;
  };
  if(op==='done'||op==='cancel'){
   if(!Array.isArray(row.ids)||!row.ids.length){reject('missing_ids',row.ids);continue;}
   const ids=[],invalid=[];
   for(const id of new Set(row.ids))(known.has(id)?ids:invalid).push(id);
   if(invalid.length)reject('invalid_ids',invalid);
   const matched=ids.filter(id=>matches(id));
   if(matched.length)ops.push({op,ids:matched,...occurrence});
   continue;
  }
  if(!['add','reschedule','update'].includes(op)){reject('invalid_op');continue;}
  if(op!=='add'&&!known.has(row.id)){reject('invalid_id');continue;}
  const targetDate=op!=='add'&&(row.targetDate===null||row.targetDate==='待定')?null:companionTargetDate(row.targetDate,date,row.weekday);
  if((op==='reschedule'||proofs&&op==='update'&&row.targetDate!==undefined)&&targetDate===''){
   reject('invalid_target_date',undefined,{targetDate:row.targetDate,weekday:row.weekday});continue;
  }
  const text=typeof row.text==='string'?Array.from(row.text.trim()).slice(0,200).join(''):'';
  if(op==='add'&&(!text||row.id!==undefined)){
   reject(!text?'missing_text':'unexpected_id');
   continue;
  }
  if(op!=='add'&&!matches(row.id,text))continue;
  const patch=companionRepeatPatch(row.repeat);
  const repeat=op==='update'?patch:op==='reschedule'?
   (patch?.time!==undefined?{time:patch.time}:undefined):companionRepeatFields(patch);
  if(op==='add'&&row.replaces!==undefined){
   if(!known.has(row.replaces)){reject('invalid_id',[row.replaces]);continue;}
   if(!matches(row.replaces))continue;
   ops.push({op:'cancel',ids:[row.replaces],...occurrence});
  }
  ops.push({op,...(op==='add'?{kind:row.kind,...(row.awaiting===true?{awaiting:true}:{})}:{id:row.id}),
   ...(op==='add'&&Number.isInteger(row.dependsOn)?{dependsOn:row.dependsOn}:{}),
   ...(op==='add'&&typeof row.outcome==='string'&&row.outcome.trim()&&text.includes(row.outcome)?{outcome:row.outcome}:{}),
   ...(typeof row.point==='string'&&row.point.length<=40?{point:row.point}:{}),
   ...(typeof row.remind==='boolean'?{remind:row.remind}:{}),...(repeat?{repeat}:{}),
   ...(text?{text}:{}),...(targetDate!==''?{targetDate}:{})});
 }
 return ops;
}
function companionAuditDay(archive,date){
 return archive.days[date]??={date,at:iso(),summary:'',quotes:[],tags:[],points:{},refs:[],history:[],pendingSummary:true};
}
function mergeCompanionOpen(archive,updates,date,kind='life',input) {
 normalizeCompanionArchive(archive);
 const existing=archive.open.filter(item=>companionCanAnswer(item,date)&&(!input||
  input.some(row=>row.id===item.id&&row.text===item.text&&(row.targetDate||'')===companionOpenDue(item))));
 const byId=new Map(existing.map(item=>[item.id,item])),links=new Map();
 const dependencies=[];
 const link=(row,item,cited,cancelled=false)=>{
  const keys=cited?cited.filter(f=>Number.isInteger(f.factId)&&(cited.length===1||companionOverlap(f.text,item.text)))
   .map(f=>f.factId):row.point?[row.point]:[];
  for(const key of keys){
   const prior=links.get(key);
   const event=cancelled?{cancelledId:item.id}:{openId:item.id,targetDate:companionOpenDue(item)};
   links.set(key,links.has(key)&&(prior?.openId||prior?.cancelledId)!==item.id?null:event);
  }
 };
 const errors=[];
 const normalized=(Array.isArray(updates)?updates:[]).flatMap(update=>{
  const cited=companionOpenProofs.get(update);
  return companionOpenOps({open:[update]},existing,date,cited?errors:null,cited).map(row=>({row,cited}));
 });
 for(const {row,cited} of normalized){
  const reject=(reason,id,targetDate)=>companionReject(errors,{op:row.op,id,targetDate,reason},
   companionOpenEvidence(row,cited||[byId.get(id)]));
  const {op,text,remind,targetDate}=row;
  if(op==='add'){
   // A replacement may cite both the cancelled item and its successor.
   // The cancellation alone cannot supply evidence for a new agreement.
   if(cited?.length&&cited.every(f=>archive.open.some(o=>o.superseded?.action==='cancelled'&&o.superseded.date===date&&
    (links.get(f.factId)?.cancelledId===o.id||o.superseded.messageId&&o.superseded.messageId===f.evidence?.id)&&
    companionOverlap(text,o.text)))){
    reject('cancelled_evidence');continue;
   }
   const repeat=row.repeat,due=targetDate||(repeat&&companionNextRepeat(repeat,date))||'';
   if(repeat?.endDate&&(!due||due>repeat.endDate)){reject('after_end',undefined,due);continue;}
   const category=['life','work'].includes(row.kind)?row.kind:kind;
   const duplicate=cited&&repeat&&archive.open.find(o=>companionInFlight(o)&&o.text===text&&companionOpenDue(o)===due&&
    o.kind===category&&o.point===row.point&&JSON.stringify(companionRepeatPatch(o.repeat))===JSON.stringify(repeat));
   if(duplicate){
    if(remind)duplicate.remind=true;
    link(row,duplicate,cited);continue;
   }
   const item={id:uid(),text,kind:category,
    ...(row.outcome?{outcome:row.outcome}:{}),
    ...(repeat?{repeat:{...repeat,next:due}}:{}),...(due?{targetDate:due}:{}),...(row.point?{point:row.point}:{}),
    ...(row.awaiting?{awaiting:{shown:false}}:{}),...(remind?{remind}:{}),
    since:date,lastSeen:date,shown:0,status:'open',source:'day:'+date};
   archive.open.push(item);link(row,item,cited);
   if(row.dependsOn!==undefined)dependencies.push({item,parent:row.dependsOn});
   continue;
  }
  for(const id of row.ids||[row.id]){
   const item=byId.get(id);
   if(!item||!companionCanAnswer(item,date)){if(cited)reject('invalid_id',id);continue;}
   const due=companionOpenDue(item);
   // A close aimed at the previous occurrence must not consume a move
   // applied earlier in this batch or by live OPEN before daily archival.
   if((op==='cancel'||op==='done')&&(row.occurrence!==undefined||input&&item.dateHistory?.at(-1)?.date===date)&&
    row.occurrence!==(due||null)){
    reject('occurrence_mismatch',id,due);
    continue;
   }
   if(op==='done'&&item.repeat&&due>date){
    reject('future',id,due);
    continue;
   }
   if(op==='done'||op==='cancel'){
    if(op==='cancel'){
     item.superseded=companionRetireDate(archive,item,date,'cancelled');
     link(row,item,cited,true);
     const proof=cited?.find(f=>f.messageId);
     if(proof)item.superseded.messageId=proof.messageId;
     for(const child of existing)if(child.dependsOn===id&&companionInFlight(child)&&companionOpenDue(child)===due){
      child.superseded=companionRetireDate(archive,child,date,'cancelled');
      child.lastSeen=date;
      companionFinishOpen(archive,child,'dropped',date);
     }
    }
    item.lastSeen=date;
    companionFinishOpen(archive,item,op==='done'?'done':'dropped',date);
    continue;
   }
   const repeat=companionRepeatFields(row.repeat,item.repeat);
   const end=repeat?.endDate??item.repeat?.endDate;
   if(end&&(targetDate===undefined?due:targetDate)>end){reject('after_end',id,targetDate);continue;}
   if(targetDate!==undefined&&targetDate!==(due||null)){
    if(item.repeat&&item.advancedOn>=date&&due>date){reject('future',id,due);continue;}
    if(item.dateHistory?.some(old=>old.previous===targetDate)){
     if(op!=='reschedule'){reject('retired_date',id,targetDate);continue;}
     companionRestoreDate(archive,id,targetDate);
    }
    if(due)(item.dateHistory??=[]).push(companionRetireDate(archive,item,date,'rescheduled'));
    item.targetDate=targetDate;
    if(item.repeat)item.repeat.next=targetDate;
    item.status='open';item.shown=0;
    delete item.awaiting;delete item.dueShown;delete item.followedOn;
   }
   if(text){
    item.text=text;
    if(item.outcome&&!text.includes(item.outcome))delete item.outcome;
   }
   if(remind!==undefined)item.remind=remind;
   // Apply patches in order, against the rule as it stands at this operation.
   if(repeat){
    const first=item.repeat?null:companionNextRepeat(repeat,date);
    item.targetDate=targetDate===undefined?due||first:targetDate;
    item.repeat={...repeat,next:item.targetDate};
   }
   companionMention(item,date);link(row,item,cited);
  }
 }
 // Resolve same-batch fact references only after all new IDs are assigned.
 for(const {item,parent} of dependencies){
  const id=links.get(parent)?.openId;
  const owner=archive.open.find(o=>o.id===id&&o!==item&&o.since===date&&!dependencies.some(d=>d.item===o));
  if(owner&&companionOpenDue(owner)===companionOpenDue(item))item.dependsOn=id;
  else companionReject(errors,{op:'add',id:item.id,reason:'invalid_dependency'},item);
 }
 if(errors.length){
  const day=companionAuditDay(archive,date);
  day.rejectedOps=[...(day.rejectedOps||[]),...errors].slice(-COMPANION_REJECTION_LIMIT);
 }
 return links;
}
function companionElapsedHours(chat,now=new Date()) {
 const history=[...(chat.companion?.tail||[]),...chat.messages];
 const previous=history.at(-1)?.role==='user'?history.at(-2):history.at(-1);
 const then=Date.parse(previous?.createdAt);
 return Number.isFinite(then)?Math.max(0,(now.getTime()-then)/3600000):0;
}
function companionDueReminder(item,today){
 return item.remind&&companionOpenDue(item)===today&&item.dueShown?.date!==today;
}
function companionOpeningCandidates(chat,archive,now=new Date()) {
 if(!chat.companion||companionNeedsComfort(chat))return [];
 const today=companionDate(now),prefs=companionSettings(archive),cooling=companionReminderFilter(chat);
 const due=[],optional=[],opening=companionElapsedHours(chat,now)>=COMPANION_OPENING_HOURS;
 for(const item of archive.open||[]){
  if(!companionInFlight(item)||companionOpenDue(item)>today||!companionOpenLive(item,archive,today)||!companionCanRemind(item,chat,today,true))continue;
  if(companionDueReminder(item,today)){due.push({...item,dueRequest:true});continue;}
  if(cooling(item))continue;
  if(item.awaiting){
   if((opening||chat.messages.length===1)&&(item.remind||item.kind!=='work'||prefs.workOpening))optional.push({...item,followUp:true});
  }
  else if(opening&&(item.kind!=='work'||prefs.workOpening))optional.push(item);
 }
 optional.sort((a,b)=>Number(!!b.followUp)-Number(!!a.followUp)||
  Number(companionOpenPinned(b,archive))-Number(companionOpenPinned(a,archive))||
  (prefs.emotion?companionItemEmotion(b,archive)-companionItemEmotion(a,archive):0)||b.since.localeCompare(a.since));
 return [...due,...optional.slice(0,Math.max(0,2-due.length)).map(item=>({...item}))];
}
function companionMemoryArchive(chat) {
 const archive=companionReferences.get(chat)||(currentChat?.id===chat.id&&currentChat?.characterId===chat.characterId?companionReferences.get(currentChat):null);
 return companionScheduleView(archive,chat);
}
function companionMemoryTurn(chat) {
 const turn=companionMemoryTurns.get(chat)||(currentChat?.id===chat.id&&currentChat?.characterId===chat.characterId?companionMemoryTurns.get(currentChat):null);
 return turn?.date&&turn.date!==companionDate(new Date())?null:turn;
}
function companionDueText(item,today,en){
 const date=companionOpenDue(item);
 if(!date)return '';
 const days=companionAge(today,date),{time,endDate}=item.repeat||{};
 const relative=date<today?'':en?(days===0?'today':days===1?'tomorrow':'in '+days+' days'):
  days===0?'今天':days===1?'明天':days+'天后';
 return date+(relative?(en?' ('+relative+')':'（'+relative+'）'):'')+(time?' '+time:'')+
  (endDate?(en?' through '+endDate:' 截止 '+endDate):'');
}
function companionOpeningBlock(chat) {
 const archive=companionMemoryArchive(chat);
 if(!archive)return '';
 const turn=companionMemoryTurn(chat);
 const rows=turn?turn.opening.filter(row=>(!turn.sent||!row.followUp&&!row.dueRequest)&&
  archive.open.some(o=>o.id===row.id&&companionInFlight(o))):companionOpeningCandidates(chat,archive);
 if(!rows.length)return '';
 const en=chat.companion.language==='en',today=companionDate(new Date());
 const lines=[];
 for(const required of [true,false]){
  const group=rows.filter(row=>!!row.dueRequest===required);
  if(!group.length)continue;
  lines.push(required?(en?'[Requested reminders due today]':'【用户要求今天提醒】'):
   en?'[Things you may naturally ask about] (You may ask about some, or none.)':'【可以自然问起的事】（不必都问，也可以不问）');
  for(const row of group){
   const date=companionDueText(row,today,en);
   const cue=required?(en?'Requested reminder due today, even if recently mentioned: ':'用户要求今天提醒，近期提过也请提醒：'):
    row.followUp?(en?'Past due, ask once without assuming the outcome: ':'已过期，只自然问一次近况，不预设结果：'):'';
   lines.push('· '+cue+row.text+(date?' · '+date:(en?' (mentioned '+row.since+')':'（'+row.since+' 提到）'))+
    (row.kind==='work'&&!required?(en?' (work, background)':'（工作，背景）'):''));
  }
 }
 return lines.join('\n');
}
async function setCompanionArchiveSetting(id,key,value) {
 checkReplyRole(id);
 if(!['emotion','workOpening','ownLife'].includes(key))throw appError(t('未知的陪伴设置。'));
 if(key==='ownLife'&&!['unset','none','small','free'].includes(value))throw appError(t('请选择自己的日常范围。'));
 return changeCompanionArchive(id,archive=>{archive.settings[key]=key==='ownLife'?value:value===true;});
}
async function toggleCompanionPin(id,key) {
 checkReplyRole(id);
 return changeCompanionArchive(id,archive=>{
  const at=archive.pins.indexOf(key);
  if(at>=0){archive.pins.splice(at,1);return false;}
  if(!/^(day|topic|open):.+/u.test(key))throw appError(t('这条记忆无法珍藏。'));
  if(archive.pins.length>=COMPANION_PIN_LIMIT)throw appError(t('最多珍藏 30 条，请先取消几个。'));
  archive.pins.push(key);return true;
 });
}
async function setCompanionOpenStatus(id,openId,status) {
 checkReplyRole(id);
 if(!['open','done','dropped'].includes(status))throw appError(t('未知的事项状态。'));
 return changeCompanionArchive(id,a=>{
  const today=companionDate(new Date()),row=a.open.find(item=>item.id===openId);
  if(status==='done')mergeCompanionOpen(a,[{op:'done',ids:[openId]}],today);
  else if(row)companionFinishOpen(a,row,status,today);
 });
}
async function setCompanionOpenKind(id,openId,kind) {
 checkReplyRole(id);
 if(!['life','work'].includes(kind))throw appError(t('请选择生活或工作。'));
 return changeCompanionArchive(id,a=>{const row=a.open.find(item=>item.id===openId);if(row)row.kind=kind;});
}
function companionOpenMentioned(text,terms){
 return terms.some(k=>k.length>=2&&text.toLowerCase().includes(k));
}
function companionWeightedCatalog(chat,archive,days,topics) {
 const today=companionDate(new Date()),opening=new Set((companionMemoryTurn(chat)?.opening||companionOpeningCandidates(chat,archive)).map(row=>row.id));
 const cooling=companionReminderFilter(chat);
 const query=Content.stripHidden(safe(chat.messages.findLast(m=>m.role==='user'&&!m.auto)?.content));
 const terms=foreignKeys(query).slice(0,80),schedule=companionScheduleQuery(query);
 // A direct weekly lookup may retrieve work already reminded once. Keep
 // proactive openings, comfort, and recent-message cooldowns unchanged.
 const week=schedule&&/这周|本周|这星期|这礼拜|\bthis week\b/iu.test(query);
 const nextWeek=week&&companionShiftDay(today,7);
 const inWeek=due=>week&&due>=today&&due<nextWeek;
 const open=(companionNeedsComfort(chat)?[]:archive?.open||[]).filter(row=>companionInFlight(row)&&!cooling(row)&&!opening.has(row.id)&&
  (!row.awaiting||companionOpenMentioned(row.text,terms))&&
  (companionCanRemind(row,chat,today,false)||inWeek(companionOpenDue(row)))&&
  companionOpenLive(row,archive,today))
  .map(row=>({id:'open:'+row.id,kind:'没做完的事',title:row.text,
   text:row.text+(row.kind==='work'?'（工作，背景）':'')+' · '+
    (companionOpenDue(row)?(row.awaiting?'已过期，只自然问一次近况，不预设结果 ':row.repeat?'下次 ':'到期 ')+
     companionDueText(row,today,chat.companion.language==='en'):row.since),
   preview:row.text+(row.kind==='work'?'（工作，背景）':''),keys:[row.text,...row.text.match(/[\p{L}\p{N}]{2,}/gu)||[]],
   since:row.since,source:row.source,point:row.point,targetDate:companionOpenDue(row)}));
 // Retired occurrences are reference data only for an explicit lookup, never opening material.
 const past=(archive?.open||[]).filter(row=>(['lapsed','unconfirmed'].includes(row.status)||row.superseded?.action==='cancelled')&&
  terms.some(k=>k.length>=2&&row.text.toLowerCase().includes(k)))
  .map(row=>({
   id:'past:'+row.id,kind:'历史事项',title:row.text,text:row.text+' · '+companionOpenDue(row)+
    (row.superseded?.action==='cancelled'?'（已取消）'+(row.dateHistory||[]).flatMap(move=>
     (archive.days[move.date]?.facts||[]).filter(f=>f.openId===row.id).map(f=>' '+f.text+'（已取消）')).join(''):'（结果未知，不再提醒）'),
   keys:[row.text],since:row.since,source:row.source}));
 const months=companionMonths(archive).map(([month,{summary}])=>{
  const [year,monthNumber]=month.split('-').map(Number);
  return {id:'month:'+month,kind:'月度记忆',title:month+' · '+companionPreviewText(summary,50),
   text:summary,keys:[month],date:companionDate(Date.UTC(year,monthNumber,0),'UTC')};
 });
 const entries=[...days,...topics,...open,...past,...months];
 if(week)for(const item of open.filter(o=>inWeek(o.targetDate)).sort((a,b)=>a.targetDate.localeCompare(b.targetDate)).slice(0,8))
  item.recall=item.text;
 const scores=new Map();
 for(const item of entries){
  const text=(item.title+' '+item.text+' '+item.keys.join(' ')).toLowerCase();
  const relevance=terms.reduce((n,k)=>n+(text.includes(k)?Math.min(3,k.length):0),0);
  const age=companionAge(companionItemDate(item,archive),today);
  // Cap the popularity advantage even if yesterday's selection refreshed hit.last.
  const weight=memoryWeight(item,archive,today);
  const recent=2*Math.pow(.5,age/7);
  const upcoming=schedule&&item.targetDate&&item.targetDate>=today?3/(1+companionAge(today,item.targetDate)/7):0;
  scores.set(item,weight===Infinity?Infinity:relevance*3+upcoming+recent+Math.min(weight,3)*.35);
 }
 entries.sort((a,b)=>scores.get(b)-scores.get(a));
 return entries.map((item,index)=>({...item,preview:(companionItemPinned(item,archive)?'[⭐] ':index<8?'[常] ':'')+
  (item.id.startsWith('day:')?item.preview:safe(item.preview||item.text).replace(/\s+/gu,' ').slice(0,160))}));
}
function companionWindowDiary(item,today){
 return item.id.startsWith('day:')&&companionAge(item.date,today)<=COMPANION_DIARY_DAYS;
}
function companionCatalogDirectory(items,budget,ranked=[],{archive,prior=new Set(),truncated}={}) {
 const today=companionDate(new Date());
 const project=({id,title,keys,kind,preview})=>({id,title,kind,...(preview?{preview}:kind===catalogKind.chapter?{keys}:{})});
 const days=[],priority=[],rest=[];
 let topics=0,open=0;
 for(const item of items){
  const {id}=item;
  if(prior.has(id)||companionWindowDiary(item,today))days.push(item);
  else if(id.startsWith('month:')||companionItemPinned(item,archive)||item.important||
   id.startsWith('day:')&&companionImportantDay(item,archive)||
   id.startsWith('topic:')&&topics++<2||id.startsWith('open:')&&open++<2)priority.push(item);
  else rest.push(item);
 }
 // 每行连同一个逗号计费，数组两端合计再占一字。小预算也先留出每个日号。
 const rows=new Map(),full=days.map(project),cost=row=>companionDirectorySize(row)+1;
 const reserve=days.length?Math.min(budget-1,companionDirectorySize(companionGroupedDays(days))-1+5*days.length):0;
 let remaining=budget-1-reserve;
 function add(row){
  const size=cost(row);
  if(size>remaining)return;
  remaining-=size;
  rows.set(row.id,row);
 }
 function addForeign(item){
  const row=project(item);
  if(cost(row)>remaining&&row.preview){
   const room=remaining-cost({...row,preview:''});
   if(room<=Math.max(4,chars(item.work||'')+3))return;
   row.preview=companionDirectoryPreview(row.preview,room);
  }
  add(row);
 }
 if(ranked.length)addForeign(ranked[0]);
 // 目录拥挤时去掉重复标题，并限制单条保底预览，避免长置顶日独占预算。
 const preferred=priority.map(project);
 if(priority.length&&companionDirectorySize([...preferred,...full])>remaining+reserve+1){
  const fixed=priority.reduce((n,{id})=>n+cost({id,preview:''}),0);
  const width=Math.min(96,Math.max(0,Math.floor((remaining-fixed)/priority.length)));
  for(const item of priority)add({id:item.id,preview:companionDirectoryPreview(item.preview||item.title,width)});
 }else preferred.forEach(add);
 remaining+=reserve;
 const diary=companionDiaryDirectory(days,remaining+1,{today,full,truncated,prior});
 remaining-=companionDirectorySize(diary)-1;
 for(const item of rest)add(project(item));
 for(const item of ranked.slice(1))addForeign(item);
 // 保持原排名和跨对话首条的位置，按月合并时每组只列一次。
 const groups=new Map();
 for(const row of diary)if(row.month)groups.set(row.month,row);else rows.set(row.id,row);
 const ordered=ranked.length?[ranked[0],...items,...ranked.slice(1)]:items;
 const directory=[];
 for(const item of ordered){
  if(rows.has(item.id))directory.push(rows.get(item.id));
  else if(groups.size&&days.includes(item)){
   const month=item.date.slice(0,7);
   if(groups.has(month))directory.push(groups.get(month));
   groups.delete(month);
  }
 }
 return directory;
}
function companionTurnExpiry(archive,chat,today){
 const user=chat.messages.at(-1);
 let changed=expireCompanionOpen(archive,today);
 if(user?.role!=='user'||user.auto||user.undelivered)return changed;
 if(companionChatKind(chat)!=='work'&&!archive.dialogDays?.includes(today)){
  archive.dialogDays=[...(archive.dialogDays||[]),today].sort().slice(-4);changed=true;
 }
 return changed;
}
const companionOpenJobs=new Map();
async function companionLiveOps(chat,signal){
 const job=runCompanionLiveOps(chat,signal);
 companionOpenJobs.set(chat.id,job);
 try{await job;}finally{if(companionOpenJobs.get(chat.id)===job)companionOpenJobs.delete(chat.id);}
}
async function runCompanionLiveOps(chat,signal){
 const user=chat.messages.at(-2);
 if(user?.role!=='user'||user.auto||user.undelivered)return;
 const {id,content}=user,date=companionDate(user.createdAt),open=companionOpenInput(companionMemoryArchive(chat),date);
 if(!open.length)return;
 const deadline=deadlineSignal(signal,8000),usage=Usage.collect();
 let result;
 try{
  result=await companionAsk('OPEN','Return {open:[]} for changes. Copy quote verbatim from the last user statement. Never add. If replaced by a different event, only cancel the old id. Leave the new event to L4. Use the final assistant reply only to detect a clarification awaiting user confirmation, never as evidence. '+companionOpenGuide,
   {calendar:companionCalendar(date,chat.companion.language),open,messages:chat.messages.slice(-3).map(({role,content})=>
    ({role,content:Content.stripHidden(safe(content))}))},deadline.signal,700,true,()=>usage.begin('librarian'));
 }catch{ /* L4 can process the same report when the day is finalized. */
 }finally{deadline.close();}
 const latest=replyFor(chat)?.chat||(currentChat?.id===chat.id?currentChat:await db.getChat(chat.id));
 const index=latest?.messages.findIndex(m=>m.id===id&&m.role==='user'&&m.content===content);
 if(!latest||latest.archivedAt||index<0||signal.aborted)return;
 const reply=latest.messages[index+1],records=usage.records();
 if(reply?.role==='assistant'&&records.length){
  addUsageRecords(reply,records);
  if(reply.review)reply.usage=Usage.total(reply.usageRequests);
  await persistChat(latest);
 }
 const source=Content.stripHidden(content),prior=latest.messages[index-1];
 const assistant=prior?.role==='assistant'?Content.stripHidden(safe(prior.content)):'';
 const errors=[],changes=[];
 for(const row of Array.isArray(result?.open)?result.open:[]){
  const reject=reason=>companionReject(errors,{op:row?.op,id:row?.id,ids:row?.ids,reason},row);
  if(!row||typeof row!=='object'||row.op==='add'){reject('invalid_op');continue;}
  if(row.op==='done'&&!(row.whole===true&&row.ids?.length===1)){reject('missing_completion');continue;}
  const end=companionStatementEnd(source,row.quote);
  if(end===null){reject(row.quote&&source.includes(row.quote)?'question':'quote_missing');continue;}
  if(row.value&&typeof row.value!=='string'){reject('value_mismatch');continue;}
  companionOpenProofs.set(row,[{quote:row.quote,value:row.value,whole:row.whole,text:row.text,source,assistant,messageId:id}]);
  changes.push(row);
 }
 if((changes.length||errors.length)&&!deadline.signal.aborted)await changeCompanionArchive(chat.characterId,a=>{
  const row=latest.messages[index];
  if(row?.id!==id||row.content!==content)return;
  if(errors.length){
   const day=companionAuditDay(a,date);
   day.rejectedOps=[...(day.rejectedOps||[]),...errors].slice(-COMPANION_REJECTION_LIMIT);
  }
  mergeCompanionOpen(a,changes,date,'life',open);
 });
}
async function prepareCompanionMemory(chat,{preview=false}={}) {
 let archive=await getCompanionArchive(chat.characterId);
 const today=companionDate(new Date());
 const userId=chat.messages.findLast(row=>row.role==='user')?.id||'',previous=companionMemoryTurn(chat);
 const sameTurn=previous&&previous.userId===userId&&previous.chatId===chat.id;
 const prepare=a=>{const migrated=migrateCompanionMemory(a,today);return companionTurnExpiry(a,chat,today)||migrated;};
 if(prepare(archive)&&!preview){
  await changeCompanionArchive(chat.characterId,prepare);
  archive=await getCompanionArchive(chat.characterId);
 }
 companionReferences.set(chat,archive);
 const opening=sameTurn?previous.opening.filter(row=>!companionNeedsComfort(chat)&&row.kind!=='work'&&archive.open.some(item=>
  item.id===row.id&&companionOpenDue(item)===companionOpenDue(row)&&companionInFlight(item)&&companionOpenLive(item,archive,today)&&companionCanRemind(item,chat,today,false))):
  companionOpeningCandidates(chat,archive);
 companionMemoryTurns.set(chat,{chatId:chat.id,userId,date:today,opening,sent:sameTurn?previous.sent:false});
 // Reroll reuses retrieval, but a work reminder already sent must not reappear.
 const packed=librarianResults.get(chat);
 if(packed?.selected?.some(item=>item.id.startsWith('open:'))) {
  const ids=new Set(packed.selected.map(item=>item.id));
  const months=sameTurn&&chat.messages.findLast(row=>row.role==='user')?.companionRecall?.months;
  let catalog=catalogFor(chat,archive,replyRole(chat));
  if(months){
   const diaries=companionDiaryItems(chat,archive,'exhaustive',today,companionLifeReminderFilter(chat),{months});
   const expanded=new Set(diaries.map(row=>row.id));
   catalog=[...diaries,...catalog.filter(row=>!expanded.has(row.id))];
  }
  const refreshed=packMemoryItems(catalog.filter(item=>ids.has(item.id)),referenceSettings(replyRole(chat),chat).budget,chat,catalog);
  if(refreshed.quoteSpans)await trackArchiveQuotes(refreshed,archive,companionExcerptContext(chat),chat,replyRole(chat),preview);
  const foreign=packed.selected.filter(item=>item.id.startsWith('xchat:'));
  if(foreign.length||months){
   const sources=packed.excerptSources||[],picks=packed.excerptCheck?.recipe.chosen||[];
   const emitted=new Set(picks.filter(p=>sources.some(s=>s.chatId===p.chatId&&p.ids.includes(s.id))).map(p=>p.id));
   refreshed.selected.push(...foreign.filter(item=>emitted.has(item.id)));
   Object.assign(refreshed,{excerpts:packed.excerpts,excerptSources:sources,excerptCheck:packed.excerptCheck,archiveQuoteCheck:packed.archiveQuoteCheck});
  }
  librarianResults.set(chat,refreshed);
 }
}
function companionAgentLine(kind,text,domains=[]) {
 const line=Array.from(safe(text).replace(/\s+/gu,' ').trim()).slice(0,kind==='photo'?60:120).join('');
 const cleanDomains=[...new Set(domains.map(value=>safe(value).toLowerCase()).filter(value=>/^[a-z0-9.-]+$/.test(value)))].slice(0,5);
 return {text:(kind==='photo'?'发了一张照片：':'查了：')+line+(cleanDomains.length?'（'+cleanDomains.join('、')+'）':''),domains:cleanDomains};
}
function appendCompanionAgent(archive,kind,text,domains=[],at=iso(),eventId='') {
 if(!['web','photo'].includes(kind)||!safe(text).trim())return false;
 const date=companionDate(at);if(!date)return false;
 const record=archive.days[date]??={date,at,summary:'',quotes:[],tags:[],points:{},refs:[],history:[],pendingSummary:true};
 const logs=record.agentLog??=[];
 if(eventId&&logs.some(row=>row.id===eventId))return false;
 if(kind==='web'&&logs.filter(row=>row.kind==='web').length>=3)return false;
 const line=companionAgentLine(kind,text,domains);
 if(!eventId&&logs.some(row=>row.kind===kind&&row.text===line.text))return false;
 logs.push({at,kind,text:line.text,...(line.domains.length?{domains:line.domains}:{}),...(eventId?{id:eventId}:{})});
 return true;
}
async function recordCompanionAgent(id,kind,text,domains=[],at=iso(),eventId='') {
 return changeCompanionArchive(id,a=>appendCompanionAgent(a,kind,text,domains,at,eventId));
}
async function companionRequestMessages(chat,options={}) {
 const messages=promptMessages(chat,options);
 await tavernBeforeRequestV025(chat,options);
 if(!chat.companion||options.preview)return messages;
 const archive=companionMemoryArchive(chat)||await getCompanionArchive(chat.characterId);
 let turn=companionMemoryTurn(chat);
 if(!turn){turn={chatId:chat.id,userId:chat.messages.findLast(row=>row.role==='user')?.id||'',date:companionDate(new Date()),opening:companionOpeningCandidates(chat,archive),sent:false};companionMemoryTurns.set(chat,turn);}
 const packed=selectedMemories(chat),included=packed?.text&&messages.some(row=>typeof row.content==='string'&&row.content==='[Reference library · selected memories]\n'+packed.text);
 const ids=included?packed.selected.map(row=>row.id):[];
 const opening=companionOpeningBlock(chat);
 const opened=opening&&messages.some(row=>row.content===opening)?turn.opening.map(row=>row.id):[];
 const web=options.webHelper,webUsed=web?.items?.length&&messages.some(row=>row.content===webHelperPrompt(chat,web));
 const today=companionDate(new Date());
 const webEvent='web:'+safe(latestTrackerUser(chat)?.id)+':'+safe(web?.fetchedAt);
 const newWeb=webUsed&&!archive.days?.[today]?.agentLog?.some(row=>row.id===webEvent);
 if(!turn.sent&&(ids.length||opened.length)||newWeb)await changeCompanionArchive(chat.characterId,a=>{
  if(!turn.sent) {
   for(const id of ids)if(a.hits[id]?.last!==today)a.hits[id]={n:Math.max(0,Number(a.hits[id]?.n)||0)+1,last:today};
   const shown=new Set([...opened,...ids.filter(id=>id.startsWith('open:')).map(id=>id.slice(5))]);
   for(const row of a.open)if(shown.has(row.id)&&companionInFlight(row)){
    if(row.awaiting){
     if(row.remind)companionFinishOpen(a,row,'unconfirmed',today);
     else row.awaiting.shown=true;
     continue;
    }
    if(row.kind==='work'||opened.includes(row.id))row.shown=Math.min(row.kind==='work'?1:3,(Number(row.shown)||0)+1);
    if(companionOpenDue(row)===today){
     if(row.dueShown?.date!==today)row.dueShown={date:today,chats:[]};
     if(!row.dueShown.chats.includes(chat.id))row.dueShown.chats.push(chat.id);
    }
   }
  }
  if(newWeb) {
   const domains=web.items.flatMap(item=>{try{return [new URL(item.url).hostname];}catch{return [];}});
   const summary=safe(web.items[0]?.summary||web.items[0]?.title);
   appendCompanionAgent(a,'web',summary,domains,iso(),webEvent);
  }
 });
 turn.sent=true;
 return messages;
}
function companionCanRemind(item,chat,today,opening){
 if(item.awaiting)return !item.awaiting.shown;
 if(item.remind&&companionOpenDue(item)===today)return companionDueReminder(item,today);
 if(companionOpenDue(item)===today)return item.dueShown?.date!==today||!item.dueShown.chats?.includes(chat.id);
 return item.kind==='work'?item.shown<1:!opening||item.shown<3;
}
function companionReminderTitles(chat,archive){
 if(!archive)return [];
 const cooling=companionReminderFilter(chat),titles=new Set();
 const add=value=>{
  const title=safe(value).split(/[，,。！？!?\n；;]/u)[0].trim().slice(0,16);
  if(title)titles.add(title);
 };
 for(const row of archive.open||[])if(row.status==='open'&&cooling(row))add(row.point||row.text);
 for(const topic of Object.values(archive.topics||{})){
  if(topic.stale)continue;
  if([topic.name,...(topic.aliases||[])].some(text=>text.length>=2&&cooling({text}))||
   topic.points?.slice(-8).some(p=>!p.superseded&&companionPlanCooling(topic,p,cooling)))add(topic.name);
 }
 return [...titles].slice(0,12);
}
function companionPlanCooling(topic,point,cooling,query=''){
 const names=[topic.name,...(topic.aliases||[])],text=safe(point.text);
 if(!/待办|计划|安排|准备|打算|记得|需要|还要|要带|要去|明[天早晚]|下周|再去|才动手|清单|TODO|\b(?:plan|pending|need to)\b/iu.test(topic.name+' '+text)&&
  !companionDatedPlan(text))return false;
 if(query&&foreignSearchKeys(query,[]).some(k=>text.toLowerCase().includes(k)))return false;
 return cooling({text},true)||names.some(name=>name.length>=2&&cooling({text:name},true));
}
// Ordinary life reminders need both a cue and a subsequent user response in
// this chat. Filter only the matching memory sentence, never the history.
function companionLifeReminderFilter(chat){
 const cooled=new Set(),messages=chat.messages;
 const cue=/最好先|到货先|先验货|晾.{1,4}再|提醒|记得|别忘|别等|别让|顺[手带嘴]|提一句|提前|看一眼|发你|拍好了|搁在手边|留个心|记着|别漏|别开|先把/u;
 const question=/[?？]|怎么|哪[里个天儿]|什么|啥|再说|再提|给我看|发我|提醒我/u;
 let response='',latest='',count=0;
 for(let i=messages.length-1;i>=0&&count<6;i--){
  const m=messages[i];
  if(m.undelivered||m.auto||m.kind==='greeting')continue;
  const text=Content.stripHidden(safe(m.content));
  if(m.role==='user'){response=text;latest||=text;continue;}
  if(m.role!=='assistant')continue;
  count++;
  if(!response)continue;
  const acknowledged=/嗯|好[的啊呀，。！]|行[吧啊呀，。！]|知道了|记住|记下|明白|收到|我会|我来|我打算|这么定|没问题|放心|^(?:好|行)$/u.test(response);
  for(const sentence of text.split(/[。！？!?；;\n]/u)){
   if(!cue.test(sentence))continue;
   for(const clause of sentence.split(/[，,]/u)){
    if(!cue.test(clause)&&!response.includes(clause)&&!(acknowledged&&clause.length>=4&&foreignKeys(clause).some(k=>k.length===3&&response.includes(k))))continue;
    const keys=foreignSearchKeys(clause.split(cue).join(' '),[]);
    for(const k of keys){
     if(!acknowledged&&(!response.includes(k)||question.test(response)))continue;
     if(/^(?:好了|还有|那边|这边|有空|一眼|那事|到时候|的话|明早|不用|一次|之前|之后|先看|手边|回头|到时)$/u.test(k))continue;
     cooled.add(k);
    }
   }
  }
  response='';
 }
 if(!cooled.size)return text=>text;
 const asks=question.test(latest);
 return text=>safe(text).split(/(?<=[。！？!?；;\n])/u).filter(s=>{
  const hits=foreignSearchKeys(s,[]).filter(k=>cooled.has(k));
  if(!hits.length||asks&&hits.some(k=>latest.includes(k)))return true;
  // Avoid dropping an unrelated fact for one shared pair (e.g. a name).
  return hits.length===1&&s.trim().length>hits[0].length+1&&!cue.test(s)&&
   !/想看|等.{0,6}发|发给|顺口|提.{0,4}事|看下|留意|准备|打算|要去|要带|记下|叮嘱|提醒|别忘|待办|订位/u.test(s);
 }).join('');
}
// A plan may be repeated as a bare list with no imperative verb. Only allow
// this broader evidence for an actual open item or plan, not for ordinary topics.
function companionReminderFilter(chat){
 const reminders=companionRecentReminders(chat).map(companionOpenText);
 const mentions=companionRecentReplies(chat,6).flatMap(text=>text.split(/[。！？!?；;\n]/u)).map(companionOpenText);
 return (item,plan=false)=>{
  if(item.remind&&companionDueReminder(item,companionDate(new Date())))return false;
  const key=companionOpenText(item.text),point=companionOpenText(item.point);
  if(!key)return false;
  return (plan||companionInFlight(item)?mentions:reminders).some(s=>{
   if(s.includes(key)||point.length>=2&&s.includes(point))return true;
   // Allow a shortened paraphrase, but require a shared phrase or two distinct pairs.
   const pairs=new Set();
   for(let i=0;i<key.length-1;i++){
    const pair=key.slice(i,i+2);
    if(s.includes(pair))pairs.add(pair);
    if(pairs.size>=2&&(/[\u3400-\u9fff]/u.test(pair)||pairs.size>=5))return true;
   }
   return false;
  });
 };
}
function companionDayKind(rows) {
 if(!rows.length)return 'companion';
 const kinds=new Set(rows.map(row=>['work','mixed'].includes(row.kind)?row.kind:'companion'));
 return kinds.size===1?[...kinds][0]:'mixed';
}
function companionEmotionResult(result) {
 const score=Number(result?.emotion??result?.score);
 return Number.isInteger(score)&&score>=1&&score<=5?
  {emotion:score,emotionNote:Array.from(safe(result.emotionNote??result.note).replace(/\s+/gu,' ').trim()).slice(0,20).join('')}:{};
}
const eventEstimateRates={...rpPresetRates,"gemini-helium": [1.5, 7.5], "google/gemini-helium": [1.5, 7.5], "google/gemini-4-argon": [4.0, 20.0], "google/gemini-4-hydrogen": [1.5, 7.5], "google/gemini-4-carbon": [4.0, 20.0], "google/gemini-4-neon": [3.0, 15.0], "openai/gpt-5.6-sol": [5.0, 30.0], "openai/gpt-6.2-sol": [2.0, 10.0], "anthropic/claude-opus-5.5": [4.0, 20.0], "anthropic/claude-sonnet-5.5": [2.0, 10.0], "anthropic/claude-sonnet-4.6": [3.0, 15.0]};
function emotionEstimateDisplay(estimate){
 if(slothLanguage==='zh')return emotionEstimate(estimate);
 const {input,output,rate}=estimate;
 if(!rate)return t('输入约 {input} 千 token、输出约 {output} 千 token，按所选模型的单价计费',{input:fmtNumber(input/1000,{minimumFractionDigits:1,maximumFractionDigits:1}),output:fmtNumber(output/1000,{minimumFractionDigits:1,maximumFractionDigits:1})});
 const cost=(input*rate[0]+output*rate[1])/1000000;
 return cost<.0001?t('参考费用不到 US$0.0001'):t('参考费用约 US${cost}',{cost:fmtNumber(cost,{minimumFractionDigits:4,maximumFractionDigits:4})});
}
function emotionBackfillPlan(archive) {
 const days=Object.values(archive.days||{}).filter(row=>safe(row.summary).trim()&&eventScoresMissing(row)).map(row=>row.date).sort();
 const batches=Math.ceil(days.length/20),model=auxProfile().model;
 const rate=importRatePerMillion[model]||eventEstimateRates[model];
 const input=days.reduce((sum,date)=>sum+companionAssemblyTokens({summary:archive.days[date].summary,points:archive.days[date].points||{}}),0)+batches*450;
 const output=days.reduce((sum,date)=>sum+Math.max(20,Object.keys(archive.days[date].points||{}).length*16),0);
 return {days,batches,model,estimateText:emotionEstimateDisplay({input,output,rate})};
}
async function backfillCompanionEmotion(id,{signal,onProgress}={}) {
 if(companionEmotionJobs.has(id))throw appError('这个角色的情绪分数正在补算。');
 const job=(async()=>{
  const archive=await getCompanionArchive(id),plan=emotionBackfillPlan(archive);
  let completed=0,batch=0;
  const check=()=>{if(signal?.aborted)throw new DOMException('已停止','AbortError');};
  const progress=()=>onProgress?.({completed,total:plan.days.length,batch,batches:plan.batches});
  progress();
  for(let offset=0;offset<plan.days.length;offset+=20) {
   check();
   const dates=plan.days.slice(offset,offset+20),rows=dates.map(date=>({date,summary:archive.days[date].summary,points:archive.days[date].points||{}}));
   const result=await companionAsk('EMOTION',eventEmotionGuide.zh+'\n'+eventEmotionGuide.en+
    ' Return {date:{tag:score}} with every supplied point tag scored. Use only these summaries and points.',{days:rows},signal,4000);
   check();
   const scores=new Map(rows.map(({date,points})=>[date,eventEmotion(points,result?.[date])]));
   if(rows.some(({date,points})=>Object.keys(scores.get(date).point_emotion||{}).length!==Object.keys(points).length))
    throw appError('辅助模型没有为每件事返回有效分数，请重试这批。');
   await changeCompanionArchive(id,a=>{for(const [date,value] of scores)applyEventEmotion(a,date,value);});
   completed+=dates.length;batch++;progress();
  }
  return {completed,total:plan.days.length,batches:plan.batches};
 })();
 companionEmotionJobs.set(id,job);
 try{return await job;}finally{companionEmotionJobs.delete(id);}
}

/* v0.21 · User-authored voice feedback. The archive is the source of truth. */
 const feedbackNotice=typeof t==='function'?t:(key,vars)=>key.replace(/\{(\w+)\}/g,(_,name)=>vars[name]);
const companionFeedbackCache=new Map();
const companionFeedbackLimits={corrections:{raw:6,rules:12},voice:{raw:8,rules:8}};
const companionFeedbackText=(text,max)=>Array.from(Content.stripHidden(safe(text)).trim()).slice(0,max).join('');
function companionFeedbackData(archive,kind) {
 const data=archive?.[kind]||{};
 return {...data,raw:Array.isArray(data.raw)?data.raw:[],rules:Array.isArray(data.rules)?data.rules:[],history:Array.isArray(data.history)?data.history:[]};
}
function companionFeedbackArchive(chat) {
 return companionReferences.get(chat)||(currentChat?.id===chat?.id?companionReferences.get(currentChat):null)||companionFeedbackCache.get(chat?.characterId);
}
function companionVoiceEligible(row,voice) {
 return !row.retracted&&(voice.sourceKinds?.[row.chatId]||row.kind||'companion')!=='work';
}
function companionVoiceRules(voice) {
 return voice.rules.filter(rule=>!(voice.ruleSources?.[rule]||[]).some(id=>voice.sourceKinds?.[id]==='work'));
}
// Only explicit quoted negatives become immediate rules. Never mine the reply itself.
function companionBans(reason){
 const bans=new Set();
 for(const part of safe(reason).split(/[，,。；;！？\n]/u)){
  const negative=part.trim().match(/^([\p{L}]{0,10}?)(?:(?:别|不要|不许|禁止|不会|从来不|从不|不准|避免|不再|禁)(?:再)?(?:用|叫我?|喊我?|称呼我?|说|带|加)|还用什么|还带(?=.+语气词)|\b(?:never|do not|don't) (?:use|say|call me)\b)/iu);
  if(!negative)continue;
  if(/没|不是|并不|如果|假如|是否|并非|从未|不要|别|禁止/u.test(negative[1]))continue;
  let list=part.trim().slice(negative[0].length).trim();
  if(/^(?:别用|别说|不要说|别叫我|不要叫我)$/u.test(negative[0])&&/^[\p{L}\p{N}]{1,4}$/u.test(list))bans.add(list);
  while(list){
   const match=/^(?:这种|语气词|称呼|或者|以及|[、或和及])?\s*[「『“"‘']([\p{L}\p{N} ·_-]{1,12})[」』”"’']/u.exec(list);
   if(!match)break;
   bans.add(match[1].trim());
   list=list.slice(match[0].length).trim();
  }
 }
 return [...bans].filter(Boolean).map(word=>'禁用「'+word+'」');
}
function confirmCompanionBans(data){
 // User-reviewed rules supersede extraction from the existing examples.
 data.autoRules=[];
 for(const row of data.raw)row.bansReviewed=true;
}
function refreshCompanionBans(data){
 const owned=new Set(Array.isArray(data.autoRules)?data.autoRules:[]);
 const fixed=data.rules.filter(rule=>!owned.has(rule));
 const generated=new Set();
 for(const row of data.raw){
  if(row.retracted||row.bansReviewed)continue;
  for(const rule of companionBans(row.reason))if(!fixed.includes(rule))generated.add(companionParticleRule(rule));
 }
 const room=companionFeedbackLimits.corrections.rules-fixed.length;
 data.autoRules=room>0?[...generated].slice(-room):[];
 data.rules=[...fixed,...data.autoRules];
}
function companionCorrectionData(archive){
 const data=companionFeedbackData(archive,'corrections');
 // Legacy raw feedback predates local bans. Derive a view without writing during preview.
 if(data.raw.length)refreshCompanionBans(data);
 return data;
}
function companionParticleRule(rule){
 return /^禁用「[呢哒啦哦嘛呀呐哟喔噢嗷嘞]」$/u.test(rule)?rule+'（仅限句末卖萌语气，正常疑问除外）':rule;
}
function companionParticleHit(rule,body,quote){
 const word=/^禁用「(.)」（仅限句末卖萌语气，正常疑问除外）$/u.exec(rule)?.[1];
 if(!word)return false;
 for(const match of body.matchAll(/[^。！？!?\n]+[。！？!?]*/gu)){
  const line=match[0].trim();
  if(/[?？]|(?:谁|哪|怎么|什么|几时|多少|为何|是不是|要不要|^那|^你|^我)[^。]*呢$/u.test(line))continue;
  const end=line.replace(/[。！!~～…♡❤」”\s]+$/gu,'');
  if(end.endsWith(word)&&(!quote||quote.includes(word)&&line.includes(quote)))return true;
 }
 return false;
}
function checkCompanionCorrections(chat,text){
 const data=companionCorrectionData(companionFeedbackArchive(chat));
 const body=Content.stripHidden(safe(text));
 let hits=0;
 for(const rule of data.rules){
  const word=/^禁用「(.+)」$/u.exec(safe(rule))?.[1];
  if(word?body.includes(word):companionParticleHit(rule,body))hits++;
 }
 if(hits)console.debug?.('[companion] correction hits',hits);
 return hits;
}
function companionFeedbackBlocks(chat) {
 if(!chat?.companion)return [];
 const archive=companionFeedbackArchive(chat);
 if(!archive)return [];
 const result=[],voice=companionFeedbackData(archive,'voice'),corrections=companionCorrectionData(archive);
 const voiceRules=companionVoiceRules(voice).slice(0,8),samples=voice.raw.filter(row=>companionVoiceEligible(row,voice)).slice(-4);
 if(voiceRules.length||samples.length)result.push({role:'system',literal:true,content:'【他说话的样子】以下只用来参考语气，不作为已经发生的事，也不要照抄原句。'+
  (voiceRules.length?'\n语气特征：\n'+voiceRules.map(rule=>'· '+rule).join('\n'):'')+
  (samples.length?'\n原文样本：\n'+samples.map(row=>'· '+companionFeedbackText(row.text,400)).join('\n'):'')});
 const rules=corrections.rules.slice(0,12),raw=corrections.raw.filter(row=>!row.retracted).slice(-6);
 if(rules.length||raw.length)result.push({role:'system',literal:true,content:'【语气修正】以下是用户指出“他不会这么说”的地方，照这个调整，不要提起这些修正本身。'+
  (rules.length?'\n规则：\n'+rules.map(rule=>'· '+rule).join('\n'):'')+
  (raw.length?'\n最近的例子：\n'+raw.map(row=>'· 不会说「'+companionFeedbackText(row.quote,300)+'」'+(row.reason?'——因为'+row.reason:'')).join('\n'):'')});
 return result;
}
function companionFeedbackKind(chat,message,archive=companionFeedbackArchive(chat)) {
 if(!chat?.companion||message?.role!=='assistant'||message.kind==='greeting')return '';
 if(!archive)return ['voice','corrections'].includes(message.companionFeedback)?message.companionFeedback:'';
 let found=null;
 for(const kind of ['voice','corrections']){
  const data=companionFeedbackData(archive,kind);
  for(const entry of [...data.history,...data.raw])if(!entry.retracted&&entry.chatId===chat.id&&entry.messageId===message.id&&(!found||safe(entry.at)>=safe(found.at)))found={kind,at:entry.at};
 }
 return found?.kind||'';
}
async function refreshCompanionFeedback(characterId,{render=true}={}) {
 const archive=await getCompanionArchive(characterId);companionFeedbackCache.set(characterId,archive);
 if(currentChat?.characterId===characterId){
  companionReferences.set(currentChat,archive);
  for(const message of currentChat.messages){
   const kind=companionFeedbackKind(currentChat,message,archive);
   if(kind)message.companionFeedback=kind;else delete message.companionFeedback;
  }
  if(render){const before=holdScroll;holdScroll=true;try{renderAll();}finally{holdScroll=before;}}
 }
 return archive;
}
function companionFeedbackSame(row,chatId,messageId) {return row.chatId===chatId&&row.messageId===messageId;}
function deactivateCompanionFeedback(archive,chatId,messageId) {
 for(const kind of ['voice','corrections']){
  const data=archive[kind]=companionFeedbackData(archive,kind);
  data.raw=data.raw.filter(row=>!companionFeedbackSame(row,chatId,messageId));
  if(kind==='corrections'&&data.autoRules?.length)refreshCompanionBans(data);
  for(const row of data.history)if(companionFeedbackSame(row,chatId,messageId))row.retracted=true;
 }
}
async function saveCompanionFeedback(chat,message,kind,{quote='',reason='',text=''}={}) {
 if(!chat?.companion||message?.role!=='assistant'||message.kind==='greeting'||!companionFeedbackLimits[kind])return null;
 const body=companionFeedbackText(kind==='voice'?(text||message.content):(quote||message.content),kind==='voice'?400:300);
 if(!body)throw appError(feedbackNotice('这条回复没有可记录的文字。'));
 const latest=await db.getChat(chat.id);if(!latest)throw appError(feedbackNotice('这段对话还没有保存在本机。'));
 const edited=clone(latest),target=edited.messages.find(row=>row.id===message.id);
 if(!target)throw appError(feedbackNotice('这条回复已经变化，请重新打开消息菜单。'));
 target.companionFeedback=kind;edited.updatedAt=iso();
 const record={id:uid(),...(kind==='voice'?{text:body}:{quote:body,reason:companionFeedbackText(reason,2000)}),at:iso(),chatId:chat.id,messageId:message.id,kind:chat.companion.kind||'companion'};
 await changeCompanionArchive(chat.characterId,archive=>{
  deactivateCompanionFeedback(archive,chat.id,message.id);
  archive[kind].raw.push(record);
  if(kind==='corrections'){
   refreshCompanionBans(archive.corrections);
   archive.notesCorrection=record.id;
  }
  if(kind==='voice'){
   archive.voice.sourceKinds??={};archive.voice.sourceKinds[chat.id]=record.kind;
  }
 },edited);
 if(currentChat?.id===chat.id){const current=currentChat.messages.find(row=>row.id===message.id);if(current)current.companionFeedback=kind;}
 if(typeof SlothCloud!=='undefined')SlothCloud.noteChatSave(chat.id);
 await refreshCompanionFeedback(chat.characterId);
 return record;
}
async function undoCompanionFeedback(chat,message) {
 if(!idle())return;
 const latest=await db.getChat(chat.id),edited=latest?clone(latest):null;
 const target=edited?.messages.find(row=>row.id===message.id);
 if(target)delete target.companionFeedback;
 if(edited)edited.updatedAt=iso();
 await changeCompanionArchive(chat.characterId,archive=>deactivateCompanionFeedback(archive,chat.id,message.id),edited||undefined);
 if(typeof SlothCloud!=='undefined')SlothCloud.noteChatSave(chat.id);
 await refreshCompanionFeedback(chat.characterId);showToast(feedbackNotice('已撤销这条回复的标记。'));
}
async function companionFeedbackChatKindChanged(chatId,kind,characterId) {
 await changeCompanionArchive(characterId,archive=>{
  const voice=archive.voice=companionFeedbackData(archive,'voice');voice.sourceKinds??={};voice.sourceKinds[chatId]=kind;
  for(const row of [...voice.raw,...voice.history])if(row.chatId===chatId)row.kind=kind;
 });
 await refreshCompanionFeedback(characterId,{render:false});
}
function validateCompanionFeedbackRules(raw,kind) {
 if(!Array.isArray(raw)||raw.some(rule=>typeof rule!=='string'))throw appError(feedbackNotice('辅助模型没有返回有效的规则列表。'));
 const rules=[...new Set(raw.map(rule=>rule.trim()).filter(Boolean))],limit=companionFeedbackLimits[kind].rules;
 if(rules.length>limit||rules.some(rule=>chars(rule)>40))throw appError(feedbackNotice("规则需不超过 {limit} 条，每条最多 40 字。请调整后重试。",{limit}));
 return rules;
}
async function requestCompanionFeedbackRules(characterId,kind,signal) {
 const archive=await getCompanionArchive(characterId),data=companionFeedbackData(archive,kind),limit=companionFeedbackLimits[kind];
 const older=data.raw.slice(0,-limit.raw);
 if(!older.length)return null;
 const eligible=kind==='voice'?older.filter(row=>companionVoiceEligible(row,data)):older;
 const existingRules=kind==='voice'?companionVoiceRules(data):data.rules;
 const result=eligible.length?await companionAsk(kind==='voice'?'VOICE-FEEDBACK':'CORRECTIONS',
  (kind==='voice'?'Merge the existing rules with the older user-approved speech samples into concise speech-style traits, not biography or events. Return {rules:[strings]}. Use the source language. At most 8 rules, each at most 40 Unicode characters. Do not copy entire samples.':
  'Merge the existing rules with the older user corrections into clear speech-style rules. Do not invent preferences. Return {rules:[strings]}. Use the source language. At most 12 rules, each at most 40 Unicode characters.')+companionObservationRule,
  {rules:existingRules,older:eligible.map(row=>kind==='voice'?{id:row.id,text:row.text,date:safe(row.at).slice(0,10)}:{id:row.id,quote:row.quote,reason:row.reason,date:safe(row.at).slice(0,10)})},signal,1100):{rules:existingRules};
 const rules=validateCompanionFeedbackRules(result?.rules,kind);
 const sourceChatIds=kind==='voice'?[...new Set([...existingRules.flatMap(rule=>data.ruleSources?.[rule]||[]),...eligible.map(row=>row.chatId)])]:[];
 return {kind,older:clone(older),before:clone(data.rules),rules,sourceChatIds,skippedWork:older.length-eligible.length};
}
async function applyCompanionFeedbackRules(characterId,proposal,rules=proposal.rules) {
 const valid=validateCompanionFeedbackRules(rules,proposal.kind),ids=new Set(proposal.older.map(row=>row.id));
 await changeCompanionArchive(characterId,archive=>{
  const data=archive[proposal.kind]=companionFeedbackData(archive,proposal.kind);
  if(JSON.stringify(data.rules)!==JSON.stringify(proposal.before)||JSON.stringify(data.raw.filter(row=>ids.has(row.id)))!==JSON.stringify(proposal.older))throw appError(feedbackNotice('这些记录刚刚发生了变化。请重新提炼，避免覆盖新的修改。'));
  data.history.push(...data.raw.filter(row=>ids.has(row.id)).map(row=>({...row,distilledAt:iso()})));
  data.raw=data.raw.filter(row=>!ids.has(row.id));data.rules=valid;
  if(proposal.kind==='corrections')confirmCompanionBans(data);
  if(proposal.kind==='voice')data.ruleSources=Object.fromEntries(valid.map(rule=>[rule,[...proposal.sourceChatIds]]));
 });
 await refreshCompanionFeedback(characterId);
}
function companionFeedbackDialog(title) {
 const dialog=wsEl(document.body,'dialog',null,'sheet companion-feedback-dialog');
 const header=wsEl(dialog,'div',null,'dialog-head');wsEl(header,'h2',title);
 const close=wsEl(header,'button','×');close.type='button';close.setAttribute('aria-label',feedbackNotice('关闭'));close.onclick=()=>dialog.close('cancel');
 const body=wsEl(dialog,'div',null,'dialog-body');
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 return {dialog,body,close};
}
function reviewCompanionFeedbackRules(proposal) {
 const {dialog,body}=companionFeedbackDialog(proposal.kind==='voice'?feedbackNotice('确认语气特征'):feedbackNotice('确认修正规则'));
 dialog.dataset.feedbackReview=proposal.kind;
 wsEl(body,'p',feedbackNotice('先核对变化，再保存。原文会保留在历史记录里。'),'help');
 if(proposal.skippedWork)wsEl(body,'p',feedbackNotice('{n} 条工作对话记录只收进历史，不参与语气提炼。',{n:companionDisplayCount(proposal.skippedWork)}),'help');
 const before=wsEl(body,'section',null,'feedback-comparison');wsEl(before,'h3',feedbackNotice('现在的规则'));
 wsEl(before,'pre',proposal.before.join('\n')||feedbackNotice('（无）'));
 const after=wsEl(body,'section',null,'feedback-comparison');wsEl(after,'h3',feedbackNotice('提炼后的规则（可修改）'));
 const area=wsEl(after,'textarea');area.value=proposal.rules.join('\n');area.rows=6;area.setAttribute('aria-label',feedbackNotice('提炼后的规则'));
 reviewAbsoluteWording(after,area);
 const removed=proposal.before.filter(rule=>!proposal.rules.includes(rule)),added=proposal.rules.filter(rule=>!proposal.before.includes(rule));
 if(removed.length)wsEl(body,'p',feedbackNotice('移除 / 改写：{rules}',{rules:removed.join(slothLanguage==='en'?'; ':'；')}),'feedback-removed');
 if(added.length)wsEl(body,'p',feedbackNotice('新增 / 改写：{rules}',{rules:added.join(slothLanguage==='en'?'; ':'；')}),'feedback-added');
 const error=wsEl(body,'p','','bad');error.setAttribute('role','alert');
 const actions=wsEl(body,'div',null,'actions'),cancel=wsEl(actions,'button',feedbackNotice('暂不保存')),apply=wsEl(actions,'button',feedbackNotice('确认保存'),'primary');
 cancel.type=apply.type='button';cancel.onclick=()=>dialog.close('cancel');
 return new Promise(resolve=>{
  let chosen=null;apply.onclick=()=>{try{chosen=validateCompanionFeedbackRules(area.value.split('\n'),proposal.kind);dialog.close('yes');}catch(e){error.textContent=e.message;}};
  dialog.addEventListener('close',()=>resolve(dialog.returnValue==='yes'?chosen:null),{once:true});dialog.showModal();
 });
}
async function offerCompanionFeedbackDistill(characterId,kind) {
 if(!idle())return;
 const data=companionFeedbackData(await getCompanionArchive(characterId),kind),older=Math.max(0,data.raw.length-companionFeedbackLimits[kind].raw);
 if(!older)return false;
 const label=kind==='voice'?feedbackNotice('语气样本'):feedbackNotice('修正');
 if(!await siteConfirm(feedbackNotice("有 {older} 条较早的{label}可以提炼成规则，要现在提炼吗？会使用当前辅助模型，费用按 token 计。",{older,label}), feedbackNotice("提炼{label}",{label}),feedbackNotice('现在提炼')))return false;
 const {dialog,body}=companionFeedbackDialog(feedbackNotice('正在提炼{label}',{label})),controller=new AbortController();
 wsEl(body,'p',feedbackNotice('使用当前辅助模型整理，完成后会先让你核对规则。'),'help');
 const stop=wsEl(body,'button',feedbackNotice('停止'));stop.type='button';stop.onclick=()=>dialog.close('cancel');
 dialog.addEventListener('close',()=>controller.abort(),{once:true});dialog.showModal();
 let proposal;
 try{proposal=await requestCompanionFeedbackRules(characterId,kind,controller.signal);}
 catch(error){if(controller.signal.aborted){showToast(feedbackNotice('已停止提炼，原记录还在。'));return false;}throw error;}
 finally{if(dialog.open)dialog.close('complete');}
 if(!proposal)return false;
 const rules=await reviewCompanionFeedbackRules(proposal);if(rules===null)return false;
 await applyCompanionFeedbackRules(characterId,proposal,rules);showToast(feedbackNotice('已保存规则，提炼前的原文留在历史记录里。'));return true;
}
function selectedCompanionFeedbackText(row) {
 const selection=globalThis.getSelection?.(),content=row.querySelector('.content');
 if(!selection||selection.isCollapsed||!content?.contains(selection.anchorNode)||!content.contains(selection.focusNode))return '';
 return companionFeedbackText(selection.toString(),400);
}
async function regenerateCompanionFeedbackReply(chatId,messageId) {
 if(currentChat?.id!==chatId)return;
 const index=currentChat.messages.findIndex(row=>row.id===messageId);
 if(index<0)return;
 if(index<currentChat.messages.length-1){
  if(!await siteConfirm(feedbackNotice('这条后面还有对话。会从这里创建分支再重写，原对话和后续消息保留。'),feedbackNotice('重写这条回复'),feedbackNotice('创建分支并重写')))return;
  if(!await forkAt(messageId,{silent:true}))return;
 }
 await reroll();
}
function openCompanionCorrection(chat,message,selected='') {
 if(!idle())return;
 const archive=companionFeedbackArchive(chat),previous=companionFeedbackData(archive,'corrections').raw.findLast(row=>companionFeedbackSame(row,chat.id,message.id));
 const {dialog,body}=companionFeedbackDialog(feedbackNotice('Ta不会这么说'));dialog.dataset.feedbackEdit='corrections';
 const quote=wsEl(wsEl(body,'label',feedbackNotice('原句（可修改，最多 300 字）'),'field'),'textarea');quote.rows=4;quote.maxLength=600;quote.value=companionFeedbackText(selected||previous?.quote||message.content,300);quote.setAttribute('aria-label',feedbackNotice('修正原句'));
 const reasonInput=wsEl(wsEl(body,'label',feedbackNotice('为什么 / Ta 会怎么说（可空）'),'field'),'textarea');reasonInput.rows=3;reasonInput.maxLength=2000;reasonInput.value=previous?.reason||'';reasonInput.setAttribute('aria-label',feedbackNotice('为什么 / Ta 会怎么说'));
 const check=wsEl(body,'label',null,'check'),regenerate=wsEl(check,'input');regenerate.type='checkbox';regenerate.checked=true;wsEl(check,'span',feedbackNotice('记下后重新生成这条'));
 if(chat.sourceTranscript){regenerate.checked=false;regenerate.disabled=true;wsEl(body,'p',feedbackNotice('这是导入的原文存档，记录修正后可在新对话中使用。'),'help');}
 wsButton(body,feedbackNotice('记下'),async()=>{
  await saveCompanionFeedback(chat,message,'corrections',{quote:quote.value,reason:reasonInput.value});dialog.close('saved');
  const redo=regenerate.checked;await offerCompanionFeedbackDistill(chat.characterId,'corrections');
  if(redo)await regenerateCompanionFeedbackReply(chat.id,message.id);
  else showToast(feedbackNotice('已记下这条修正。'));
 },'primary');dialog.showModal();reasonInput.focus();
}
function renderCompanionFeedbackMenu(actions,tools,summary,row,message) {
 const chat=currentChat;if(!chat?.companion||message.role!=='assistant'||message.kind==='greeting')return;
 let selected='';summary.addEventListener('pointerdown',()=>{selected=selectedCompanionFeedbackText(row);});
 const negative=wsButton(actions,feedbackNotice('👎 Ta不会这么说'),()=>openCompanionCorrection(chat,message,selected||selectedCompanionFeedbackText(row)));
 const positive=wsButton(actions,feedbackNotice('👍 就是这个味儿'),async()=>{
  await saveCompanionFeedback(chat,message,'voice',{text:selected||selectedCompanionFeedbackText(row)||message.content});
  await offerCompanionFeedbackDistill(chat.characterId,'voice');
  showToast(chat.companion.kind==='work'?feedbackNotice('已标记；工作对话不作为语气样本。'):feedbackNotice('已记住这个说话的样子。'));
 });negative.disabled=positive.disabled=loading;
}
function renderCompanionFeedbackMarker(meta,message) {
 const chat=currentChat,kind=companionFeedbackKind(chat,message);if(!kind)return;
 const marker=wsButton(meta,kind==='voice'?'👍':'👎',()=>undoCompanionFeedback(chat,message),'companion-feedback-marker');
 marker.title=kind==='voice'?feedbackNotice('语气样本 · 点此撤销'):feedbackNotice('修正记录 · 点此撤销');marker.setAttribute('aria-label',kind==='voice'?feedbackNotice('撤销点赞'):feedbackNotice('撤销修正'));marker.disabled=loading;
}

/* v0.21 · Archive controls; all writes go through changeCompanionArchive. */
function companionPinControl(parent,c,archive,key) {
 const pinned=archive.pins?.includes(key);
 const button=wsButton(parent,pinned?feedbackNotice('⭐ 已珍藏'):feedbackNotice('☆ 珍藏'),async()=>{await toggleCompanionPin(c.id,key);await wsRender();},'companion-pin');
 button.setAttribute('aria-pressed',String(!!pinned));button.setAttribute('aria-label',pinned?feedbackNotice('取消珍藏 {key}',{key}):feedbackNotice('珍藏 {key}',{key}));
 button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();});return button;
}
function renderCompanionEmotionScore(parent,record) {
 if(!Number.isInteger(record.emotion)||record.emotion<1||record.emotion>5)return;
 const dot=wsEl(parent,'span','●'.repeat(record.emotion)+'○'.repeat(5-record.emotion),'companion-emotion-score');
 dot.title=feedbackNotice('情绪强度 {score}/5',{score:fmtNumber(record.emotion)})+(record.emotionNote?' · '+record.emotionNote:'');dot.setAttribute('aria-label',dot.title);
}
function renderCompanionMemoryControls(host,c,archive) {
 companionFeedbackCache.set(c.id,archive);
 const controls=wsEl(host,'section',null,'section companion-memory-options');controls.dataset.memoryOptions='true';
 const label=wsEl(controls,'label',null,'check'),emotion=wsEl(label,'input');emotion.type='checkbox';emotion.checked=companionSettings(archive).emotion;emotion.id='companionEmotionEnabled';
 wsEl(label,'span',feedbackNotice('记住情绪强度'));emotion.onchange=()=>runUI(async()=>{await setCompanionArchiveSetting(c.id,'emotion',emotion.checked);await wsRender();});
 wsEl(controls,'p',feedbackNotice('关掉后保留已有分数，只是不再按情绪给记忆排序。重新打开即可继续使用。'),'help');
 wsButton(controls,feedbackNotice('补算情绪强度'),()=>openCompanionEmotionBackfill(c.id));
 const plan=emotionBackfillPlan(archive);wsEl(controls,'p',plan.days.length?feedbackNotice('还有 {n} 天没有情绪分数。',{n:companionDisplayCount(plan.days.length)}):feedbackNotice('已有日期均已打分；新日期会在整理时按开关处理。'),'help');
 const open=wsEl(host,'section',null,'section companion-open-items');open.dataset.archiveSection='open';wsEl(open,'h3',feedbackNotice('没做完的事'));
 const opening=wsEl(open,'label',null,'check'),work=wsEl(opening,'input');work.type='checkbox';work.checked=companionSettings(archive).workOpening;work.id='companionWorkOpening';
 wsEl(opening,'span',feedbackNotice('开场也可以提工作上没做完的事'));work.onchange=()=>runUI(async()=>{await setCompanionArchiveSetting(c.id,'workOpening',work.checked);await wsRender();});
 const rerender=async fn=>{await fn();await wsRender();};
 for(const [kind,title] of [['life',feedbackNotice('生活')],['work',feedbackNotice('工作')]]){
  const section=wsEl(open,'section',null,'companion-open-group');wsEl(section,'h4',title);
  const records=archive.open.filter(item=>item.kind===kind&&companionInFlight(item)).sort((a,b)=>safe(b.since).localeCompare(safe(a.since)));
  if(!records.length)wsEl(section,'p',feedbackNotice("没有待处理的{title}事项。",{title}),'help');
  for(const item of records){
   const card=wsEl(section,'div',null,'companion-open-item');card.dataset.openId=item.id;
   wsEl(card,'p',item.text,'companion-open-text');
   const due=companionOpenDue(item);
   if(due||item.remind)wsEl(card,'small',[item.awaiting?feedbackNotice('待确认'):item.repeat?feedbackNotice('下次'):due?feedbackNotice('到期日'):'',companionDisplayDate(due),item.remind?feedbackNotice('已要求提醒'):''].filter(Boolean).join(' · '),'help');
   wsEl(card,'small',feedbackNotice('提到于 {since} · 最近提到 {last} · 来源 {from}',{since:companionDisplayDate(item.since),last:companionDisplayDate(item.lastSeen),from:item.source}),'help');
   const actions=wsEl(card,'div',null,'actions');companionPinControl(actions,c,archive,'open:'+item.id);
   wsButton(actions,feedbackNotice('已解决'),()=>rerender(()=>setCompanionOpenStatus(c.id,item.id,'done')));
   wsButton(actions,feedbackNotice('不用再提'),()=>rerender(()=>setCompanionOpenStatus(c.id,item.id,'dropped')));
   wsButton(actions,kind==='life'?feedbackNotice('改成工作'):feedbackNotice('改成生活'),()=>rerender(()=>setCompanionOpenKind(c.id,item.id,kind==='life'?'work':'life')));
   if(item.source?.startsWith('day:'))wsButton(actions,feedbackNotice('查看来源日期'),()=>{
    const target=$('companion-date-'+item.source.slice(4));if(target){target.hidden=false;target.open=true;target.scrollIntoView({block:'center'});}
   });
  }
 }
 const ended=archive.open.filter(item=>!companionInFlight(item));
 if(ended.length){const history=wsEl(open,'details');wsEl(history,'summary',feedbackNotice('已解决 / 不再提醒（{n}）',{n:companionDisplayCount(ended.length)}));for(const item of ended)wsEl(history,'p',({done:feedbackNotice('已解决'),lapsed:feedbackNotice('已过宽限期'),unconfirmed:feedbackNotice('未确认')}[item.status]||feedbackNotice('不再提醒'))+' · '+item.text+' · '+companionDisplayDate(companionOpenDue(item)||item.since),'help');}
 renderCompanionFeedbackArchive(host,c,archive,'corrections');renderCompanionFeedbackArchive(host,c,archive,'voice');
}
async function openCompanionEmotionBackfill(characterId) {
 if(!idle())return;
 const plan=emotionBackfillPlan(await getCompanionArchive(characterId));
 if(!plan.days.length){showToast(feedbackNotice('所有日期都已有事件情绪强度。'));return;}
 if(!await siteConfirm(feedbackNotice('将补算 {days} 天，分 {batches} 批（每批最多 20 天）。只发送每天的摘要和事件要点，不发送原文。\n{estimate}\n可以中途停止，已完成的分数会保留。',{days:companionDisplayCount(plan.days.length),batches:companionDisplayCount(plan.batches),estimate:plan.estimateText}),feedbackNotice('补算情绪强度'),feedbackNotice('开始补算')))return;
 const {dialog,body}=companionFeedbackDialog(t('补算情绪强度'));dialog.dataset.emotionBackfill='true';
 const status=wsEl(body,'p',feedbackNotice('正在准备…'));status.setAttribute('role','status');
 const progress=wsEl(body,'progress');progress.max=plan.days.length;progress.value=0;
 const actions=wsEl(body,'div',null,'actions'),stop=wsEl(actions,'button',feedbackNotice('停止补算')),retry=wsEl(actions,'button',feedbackNotice('重试未完成的批次')),done=wsEl(actions,'button',feedbackNotice('关闭'));
 for(const button of [stop,retry,done])button.type='button';retry.hidden=done.hidden=true;
 let controller=null,stopped=false;
 const run=async()=>{
  controller=new AbortController();stopped=false;stop.hidden=false;stop.disabled=false;retry.hidden=done.hidden=true;status.textContent=feedbackNotice('正在补算…');
  try{
   const onProgress=info=>{
    progress.value=info.completed;progress.max=info.total;status.textContent=feedbackNotice('已完成 {done} / {total} 天 · 第 {batch} / {batches} 批',{done:companionDisplayCount(info.completed),total:companionDisplayCount(info.total),batch:companionDisplayCount(info.batch),batches:companionDisplayCount(info.batches)});
   };
   await backfillCompanionEmotion(characterId,{signal:controller.signal,onProgress});
   status.textContent=stopped?feedbackNotice('已停止，完成的分数已保留。'):feedbackNotice('情绪分数已补算完成。');
  }catch(error){
   status.textContent=controller.signal.aborted?feedbackNotice('已停止，完成的分数已保留。'):feedbackNotice('本批未完成：{error}。已经完成的分数仍在。',{error:API.redact(safe(error.message),keyFor())});
  }finally{
   stop.hidden=true;done.hidden=false;const remaining=emotionBackfillPlan(await getCompanionArchive(characterId));retry.hidden=!remaining.days.length;
  }
 };
 stop.onclick=()=>{stopped=true;controller?.abort();stop.disabled=true;status.textContent=feedbackNotice('正在停止，已完成的分数会保留…');};
 retry.onclick=()=>run().catch(showError);done.onclick=()=>dialog.close('complete');
 dialog.addEventListener('close',()=>{controller?.abort();if(wsPage.endsWith('/memory'))wsRender().catch(showError);},{once:true});dialog.showModal();await run();
}
function applyCompanionManualRules(archive,kind,valid){
 const data=archive[kind]=companionFeedbackData(archive,kind),previous=data.rules;
 if(kind==='voice')data.ruleSources=Object.fromEntries(valid.map(rule=>[rule,previous.includes(rule)?data.ruleSources?.[rule]||[]:[]]));
 data.rules=valid;
 if(kind==='corrections')confirmCompanionBans(data);
}
async function saveCompanionFeedbackManualRules(characterId,kind,rules,manual=null) {
 const valid=validateCompanionFeedbackRules(rules,kind);
 if(manual)return RoleEditorsC6.stageManual(manual.draft,manual.node,manual.archive,{type:'rules',kind,rules:valid,label:kind==='voice'?feedbackNotice('语气特征'):feedbackNotice('修正规则')});
 await changeCompanionArchive(characterId,archive=>applyCompanionManualRules(archive,kind,valid));await refreshCompanionFeedback(characterId,{render:false});
}
async function deleteCompanionFeedbackEntry(characterId,kind,bucket,entry) {
 const source=await db.getChat(entry.chatId),edited=source?clone(source):null,target=edited?.messages.find(row=>row.id===entry.messageId);
 await changeCompanionArchive(characterId,archive=>{
  const data=archive[kind]=companionFeedbackData(archive,kind);data[bucket]=data[bucket].filter(row=>row.id!==entry.id);
  if(kind==='corrections'&&bucket==='raw')refreshCompanionBans(data);
  if(target){const mark=companionFeedbackKind(edited,target,archive);if(mark)target.companionFeedback=mark;else delete target.companionFeedback;}
 },edited||undefined);
 if(edited&&typeof SlothCloud!=='undefined')SlothCloud.noteChatSave(edited.id);
 await refreshCompanionFeedback(characterId,{render:false});
}
function renderCompanionFeedbackArchive(host,c,archive,kind) {
 const draft=RoleEditorsC6.active(host);
 const manual=draft?{draft,node:host,archive}:null;
 if(draft)archive=RoleEditorsC6.archiveView(draft,archive);
 const independent=()=>{checkReplyRole(c.id);if(draft){RoleEditorsC6.assertView(draft,host);RoleEditorsC6.assertIndependent(draft,[kind]);}};
 const data=companionFeedbackData(archive,kind),voice=kind==='voice',section=wsEl(host,'section',null,'section companion-feedback-section');
 section.dataset.archiveSection=kind;wsEl(section,'h3',voice?feedbackNotice('语气样本 · 就是这个味儿'):feedbackNotice('修正记录 · Ta不会这么说'));
 wsEl(section,'p',voice?feedbackNotice('最多带上最近 4 条原文样本。工作对话的赞会保留标记，不用于语气样本或提炼。'):feedbackNotice('每次只带上最近 6 条原文；更早的记录可以提炼成规则。'),'help');
 const area=wsEl(wsEl(section,'label',voice?feedbackNotice('语气特征（每行一条）'):feedbackNotice('修正规则（每行一条）'),'field'),'textarea');area.rows=4;area.value=data.rules.join('\n');area.setAttribute('aria-label',voice?feedbackNotice('语气特征'):feedbackNotice('修正规则'));
 wsEl(section,'p',feedbackNotice('最多 {n} 条，每条最多 40 字。修改文字后点保存。',{n:companionDisplayCount(companionFeedbackLimits[kind].rules)}),'help');
 const actions=wsEl(section,'div',null,'actions');
 wsButton(actions,draft?(voice?feedbackNotice('暂存语气特征'):feedbackNotice('暂存修正规则')):(voice?feedbackNotice('保存语气特征'):feedbackNotice('保存修正规则')),async()=>{checkReplyRole(c.id);await saveCompanionFeedbackManualRules(c.id,kind,area.value.split('\n'),manual);if(draft)return;showToast(feedbackNotice('已保存。'));await wsRender();});
 const distill=wsButton(actions,voice?feedbackNotice('提炼较早的样本'):feedbackNotice('提炼较早的修正'),async()=>{independent();await offerCompanionFeedbackDistill(c.id,kind);await wsRender();});distill.disabled=data.raw.length<=companionFeedbackLimits[kind].raw;
 if(voice&&data.rules.some(rule=>!companionVoiceRules(data).includes(rule)))wsEl(section,'p',feedbackNotice('部分规则的来源已改成工作对话，已暂停用于语气提示。你可以手动改写这些规则，或把来源对话改回陪伴。'),'help');
 if(!data.raw.length)wsEl(section,'p',feedbackNotice('还没有原文记录。可以在陪伴回复的“…”菜单里添加。'),'help');
 for(const entry of [...data.raw].reverse()){
  const detail=wsEl(section,'details',null,'companion-feedback-entry');
  wsEl(detail,'summary',companionDisplayDate(companionDate(entry.at))+' · '+companionFeedbackText(voice?entry.text:entry.quote,60)+(voice&&!companionVoiceEligible(entry,data)?feedbackNotice(' · 工作，仅记录'):''));
  const original=wsEl(wsEl(detail,'label',feedbackNotice('原文'),'field'),'textarea');original.rows=3;original.value=voice?entry.text:entry.quote;original.maxLength=voice?800:600;original.setAttribute('aria-label',voice?feedbackNotice('语气样本原文'):feedbackNotice('修正原句'));
  let reasonInput;if(!voice){reasonInput=wsEl(wsEl(detail,'label',feedbackNotice('为什么 / Ta 会怎么说'),'field'),'textarea');reasonInput.rows=2;reasonInput.maxLength=2000;reasonInput.value=entry.reason||'';reasonInput.setAttribute('aria-label',feedbackNotice('修正原因'));}
  wsEl(detail,'small',feedbackNotice('来源对话：{chat} · {when}',{chat:entry.chatId,when:slothLanguage==='en'?fmtDateTime(entry.at):fmtWhen(entry.at)}),'help');
  const row=wsEl(detail,'div',null,'actions');
  wsButton(row,draft?feedbackNotice('暂存原文修改'):feedbackNotice('保存原文修改'),async()=>{
   const text=companionFeedbackText(original.value,voice?400:300);if(!text)throw appError(feedbackNotice('原文不能为空。'));
   if(draft)return RoleEditorsC6.stageManual(draft,host,manual.archive,{type:'raw',kind,id:entry.id,chatId:entry.chatId,messageId:entry.messageId,text,reason:reasonInput?.value,label:feedbackNotice('原文 · {id}',{id:entry.id})});
   checkReplyRole(c.id);
   await changeCompanionArchive(c.id,a=>{const target=a[kind].raw.find(r=>r.id===entry.id);if(!target)return;if(voice)target.text=text;else{target.quote=text;target.reason=companionFeedbackText(reasonInput.value,2000);delete target.bansReviewed;refreshCompanionBans(a.corrections);}target.editedAt=iso();});
   await refreshCompanionFeedback(c.id,{render:false});showToast(feedbackNotice('已保存原文修改。'));await wsRender();
  });
  if(entry.messageId)wsButton(row,feedbackNotice('查看来源'),()=>openCompanionSource({chatId:entry.chatId,id:entry.messageId}));
  wsButton(row,feedbackNotice('删除这条'),async()=>{independent();await deleteCompanionFeedbackEntry(c.id,kind,'raw',entry);await wsRender();});
 }
 const history=wsEl(section,'details',null,'companion-feedback-history');wsEl(history,'summary',feedbackNotice('提炼前的原文历史（{n}）',{n:companionDisplayCount(data.history.length)}));
 if(!data.history.length)wsEl(history,'p',feedbackNotice('提炼后，原文和来源会保留在这里。'),'help');
 for(const entry of [...data.history].reverse()){
  const row=wsEl(history,'section',null,'companion-feedback-entry');wsEl(row,'blockquote',voice?entry.text:entry.quote);
  if(entry.reason)wsEl(row,'p',entry.reason);
  wsEl(row,'small',feedbackNotice('{date} · 来源对话：{chat}',{date:companionDisplayDate(companionDate(entry.at)),chat:entry.chatId})+(entry.retracted?feedbackNotice(' · 已撤销标记'):''),'help');
  const actions=wsEl(row,'div',null,'actions');if(entry.messageId)wsButton(actions,feedbackNotice('查看来源'),()=>openCompanionSource({chatId:entry.chatId,id:entry.messageId}));
  wsButton(actions,feedbackNotice('删除历史原文'),async()=>{independent();await deleteCompanionFeedbackEntry(c.id,kind,'history',entry);await wsRender();});
 }
}
/* End v0.21 feedback UI. */

/* v0.21: user-selected companion options. No per-turn state enters the fixed prefix. */
const companionKinds=typeof t==='function'?{companion:t('陪伴'),work:t('工作'),mixed:t('混合@@对话标签')}:{companion:'陪伴',work:'工作',mixed:'混合'};
const companionOwnLifeChoices={
 unset:[t('完全不指定（默认，交给模型和人设）'),'',''],
 none:[t('不编：只说档案里有的事'),'你自己的日常只说档案和对话里已有的；没有的就不编，可以说“今天没什么特别的”。','For your own daily life, mention only what is already in the archives or conversation. Do not invent missing details; you can say “Nothing special today.”'],
 small:[t('只编小事'),'你可以有些不影响设定的小日常（吃了什么、看了什么、天气让你想到什么），但不编重大事件、新的人物或新的经历。','You may invent small everyday details that do not change your established identity, such as a meal, something you read, or a thought prompted by the weather. Do not invent major events, new people, or new life experiences.'],
 free:[t('自由发挥'),'你可以自由地过自己的日子，编出合理的经历和小事，但要和人设、档案保持一致，说过的就算数。','You may freely imagine plausible experiences and everyday details in your own life. Keep them consistent with your persona and archives, and honor what you have already said happened.']
};
const companionPromptFuture=t('打开提示词组装');
function companionChatKind(chat){
 const kind=chat?.companion?.kind||chat?.companionKind;
 return Object.hasOwn(companionKinds,kind)?kind:'companion';
}
function companionPersonaEmpty(c,archive){
 const d=c?.cardV2?.data||{};
 const fields=[d.description,d.personality,c?.od?.fields?.apd,c?.persona,c?.personaDescription,c?.companionSettings?.persona]
  .filter(value=>typeof value==='string');
 const text=[...new Set(fields)].join('').replace(/\s/gu,'');
 const relationship=typeof archive?.relationship==='string'?archive.relationship:archive?.relationship?.text;
 return Array.from(text).length<40&&!safe(relationship).trim();
}
function companionArchiveForChat(chat){
 return companionReferences.get(chat)||(currentChat?.id===chat?.id?companionReferences.get(currentChat):null)||{};
}
function companionOwnLifeInstruction(chat){
 const value=companionArchiveForChat(chat).settings?.ownLife||'unset';
 const row=companionOwnLifeChoices[value]||companionOwnLifeChoices.unset;
 const text=row[chat.companion.language==='en'?2:1];
 return text?'\n'+text:'';
}
function companionIdentityGuard(chat){
 const c=currentCharacter?.id===chat.characterId?currentCharacter:characters.find(c=>c.id===chat.characterId);
 if(!companionPersonaEmpty(c,companionArchiveForChat(chat)))return '';
 return '\n'+(chat.companion.language==='en'
  ?"You have no established identity yet. Do not invent a job, home, family or past for yourself, and do not take the user's details as your own. If unsure, say so."
  :'你目前没有设定好的身份。不要给自己编职业、住址、家庭或经历，也不要把用户说过的事当成你自己的。不确定时就说不确定。');
}
async function renderCompanionOwnLife(parent,c){
 const panel=wsEl(parent,'fieldset',null,'companion-own-life');
 wsEl(panel,'legend',t('角色自己的日常'));
 const archive=await getCompanionArchive(c.id);
 if(!panel.isConnected)return;
 const value=archive.settings?.ownLife||'unset';const saved=fieldSaved(panel);
 for(const [key,[label]] of Object.entries(companionOwnLifeChoices)){
  const row=wsEl(panel,'label',null,'companion-choice');
  const input=wsEl(row,'input');input.type='radio';input.name='companion-own-life-'+c.id;input.value=key;
  input.checked=value===key;row.append(document.createTextNode(label));
  input.onchange=()=>runUI(async()=>{
   await setCompanionArchiveSetting(c.id,'ownLife',key);
   if(currentChat?.characterId===c.id)companionReferences.set(currentChat,await getCompanionArchive(c.id));
   saved(t('已保存'));
  });
 }
 wsEl(panel,'p',t('当下的互动（比如你说我回来了，角色抱你一下）不受这里影响。'),'help');
}
function companionArchiveHasContent(archive){
 return !!(Object.keys(archive?.days||{}).length||Object.keys(archive?.topics||{}).length||safe(archive?.relationship?.text).trim()||safe(archive?.userProfile?.text).trim());
}
async function renderCompanionPersonaNotice(parent,c,{chat=false}={}){
 const cardNotice=typeof t==='function'?t:key=>key;
 const archive=await getCompanionArchive(c.id);
 if(!parent.isConnected)return;
 const info=SlothCloud.companionStatus(c.id);
 const pending=!companionArchiveHasContent(archive)&&info?.remotePending;
 if(!companionPersonaEmpty(c,archive)&&!pending)return;
 const box=wsEl(parent,'aside',null,'companion-persona-warning');
 box.dataset.personaWarning='';box.setAttribute('role','status');
 if(!pending||!SlothCloud.renderPendingCompanionNotice(box,c,()=>chat?renderCompanionChatNotice():wsRender()))
  wsEl(box,'p',cardNotice('这个角色还没有人设，陪伴时角色没有可参考的人设。可以从导入的对话生成人设草稿，或者手写几句。'));
 wsButton(box,cardNotice('生成人设草稿 / 手写'),async()=>{
  await wsGo('character/'+encodeURIComponent(c.id)+'/card');
  const button=$('wsPage').querySelector('[data-persona-draft]');
  const section=button?.closest('details');if(section)section.open=true;
  (button?.closest('section')||$('wsPage').querySelector('[data-persona-description]'))?.scrollIntoView({block:'center'});
 });
}
let companionNoticeSequence=0;
async function renderCompanionChatNotice(){
 const sequence=++companionNoticeSequence,chat=currentChat,c=currentCharacter;
 let host=$('companionChatNotice');
 if(!host){host=document.createElement('div');host.id='companionChatNotice';$('chatScroll').prepend(host);}
 host.replaceChildren();host.hidden=!chat?.companion||homeVisible;
 if(host.hidden||!c)return;
 const archive=await getCompanionArchive(c.id);
 if(sequence!==companionNoticeSequence||currentChat!==chat)return;
 if(!companionPersonaEmpty(c,archive)&&!SlothCloud.companionStatus(c.id)?.remotePending)return;
 await renderCompanionPersonaNotice(host,c,{chat:true});
}
function companionWorkSummary(chat){
 const title=companionPreviewText(chat?.title||'工作事项',100);
 return '一起处理了「'+title+'」里的工作。';
}
/* A change of category is an explicit user edit; old daily evidence remains in history. */
function reclassifyCompanionDays(archive,chats,changedIds=null){
 const byId=new Map(chats.map(chat=>[chat.id,chat]));
 const affected=new Set();
 for(const record of Object.values(archive.days||{})){
  const sources=[...new Set((record.refs||[]).map(ref=>ref.chatId))].map(id=>byId.get(id)).filter(Boolean);
  if(!sources.length)continue;
  const kinds=sources.map(companionChatKind),allWork=kinds.every(kind=>kind==='work');
  const kind=allWork?'work':kinds.some(kind=>kind!=='companion')?'mixed':'companion';
  const sourceChanged=changedIds&&sources.some(source=>changedIds.has(source.id));
  if((record.kind||'companion')===kind&&!sourceChanged)continue;
  const {history=[],...previous}=clone(record);
  (record.history??=[]).push({...previous,at:iso(),change:'conversation-kind'});
  record.kind=kind;record.editedAt=iso();affected.add(record.date);
  const workIds=new Set(sources.filter(chat=>companionChatKind(chat)==='work').map(chat=>chat.id));
  record.quotes=(record.quotes||[]).filter(quote=>!workIds.has(quote.chatId));
  if(allWork){
   record.summary=companionWorkSummary(sources[0]);record.quotes=[];record.tags=[];record.points={};
   record.personaSummary='';record.workSummary=record.summary;delete record.voice;
   delete record.facts;delete record.summaryUnits;
   for(const item of archive.open||[])if(item.source==='day:'+record.date)item.kind='work';
  }else if(kind==='mixed'){
   record.personaSummary='';record.workSummary='一起处理了工作事项。';
   record.needsKindRefresh=true;
  }else record.needsKindRefresh=true;
 }
 if(affected.size){
  for(const [key,topic] of Object.entries(archive.topics||{})){
   topic.points=(topic.points||[]).filter(point=>archive.days?.[point.date]?.kind!=='work'&&!archive.days?.[point.date]?.needsKindRefresh);
   if(!topic.points.length)delete archive.topics[key];
   else companionTopicAttributes(topic,archive.days);
  }
  for(const month of Object.values(archive.months||{}))if(!month.sources?.length||(month.sources||[]).some(date=>affected.has(date)))month.stale=true;
  if(archive.relationship)archive.relationship.stale=true;
  for(const proposal of archive.proposals||[])if(!proposal.sources?.length||(proposal.sources||[]).some(date=>affected.has(date)))proposal.stale=true;
 }
 return affected.size;
}
async function setCompanionChatKinds(ids,kind){
 if(!idle())return;
 if(!Object.hasOwn(companionKinds,kind))throw appError(t('请选择陪伴、工作或混合。'));
 const roles=new Set(),changedIds=new Set();
 for(const id of [...new Set(ids)]){
  const chat=currentChat?.id===id?currentChat:await db.getChat(id);
  if(!chat?.companion)continue;
  if(companionChatKind(chat)===kind)continue;
  changedIds.add(id);
  chat.companion.kind=kind;chat.updatedAt=iso();
  if(!isDraft(chat))await db.putChat(chat);
  roles.add(chat.characterId);SlothCloud.noteChatSave(chat.id);
  if(typeof companionFeedbackChatKindChanged==='function')await companionFeedbackChatKindChanged(chat.id,kind,chat.characterId);
 }
 for(const id of roles){
  const rows=await db.listChats({characterId:id}),chats=[];
  for(const row of rows)if(row.companion){const chat=await db.getChat(row.id);if(chat)chats.push(chat);}
  await changeCompanionArchive(id,archive=>reclassifyCompanionDays(archive,chats,changedIds));
  const character=await db.getCharacter(id);
  // This is an explicit category edit. Refresh old fixed references once, here,
  // so a source newly marked as work cannot remain as raw text in a later chat.
  for(const saved of chats){
   if(saved.sourceTranscript)continue;
   const chat=currentChat?.id===saved.id?currentChat:saved;
   chat.companion.recent=await companionRecent(chat,character,chat.companion.language,chat.companion.recentExcludeId);
   if(chat.voiceSnapshot?.length){chat.voiceSnapshot=await companionPersonaVoice(id,chat.voiceSnapshot);if(!chat.voiceSnapshot.length)delete chat.voiceSnapshot;}
   chat.updatedAt=iso();await db.putChat(chat);SlothCloud.noteChatSave(chat.id);
  }
  if(currentChat?.characterId===id&&currentChat.companion&&isDraft(currentChat)){
   currentChat.companion.recent=await companionRecent(currentChat,character,currentChat.companion.language,currentChat.companion.recentExcludeId);
   if(currentChat.voiceSnapshot?.length){currentChat.voiceSnapshot=await companionPersonaVoice(id,currentChat.voiceSnapshot);if(!currentChat.voiceSnapshot.length)delete currentChat.voiceSnapshot;}
  }
  if(currentChat?.characterId===id){companionReferences.set(currentChat,await getCompanionArchive(id));librarianResults.delete(currentChat);}
 }
 await refreshList();showToast(t('已设为{kind}。',{kind:companionKinds[kind]}));
 scheduleCompanionArchives();
}
function renderCompanionKindSelect(parent,chat,{settings=false,rowMenu=false}={}){
 if(!chat?.companion)return;
 const label=wsEl(parent,'label',settings?t('对话标签'):rowMenu?t('分类'):null,settings?'field':rowMenu?'field companion-kind-label':'companion-kind-label');
 const select=wsEl(label,'select');select.dataset.chatKind=chat.id;select.setAttribute('aria-label',t('对话标签：{title}',{title:chat.title||t('当前对话')}));
 for(const [key,text] of Object.entries(companionKinds))select.add(new Option(text,key));
 select.value=companionChatKind(chat);
 select.onchange=()=>runUI(async()=>{
  const value=select.value;
  await setCompanionChatKinds([chat.id],value);
  if(wsPage.startsWith('chat/'))renderAll();else await wsRender();
 });
 if(settings)wsEl(label,'small',t('工作内容只保留一行概要，不作为人设或语气样本；混合对话会压缩其中的工作内容。'),'help');
}
function renderCompanionChatKindOptions(){
 const options=$('wsChatOptions').querySelector('.dialog-body');
 options.querySelector('[data-kind-options]')?.remove();
 if(!currentChat?.companion)return;
 const host=wsEl(options,'section');host.dataset.kindOptions='';options.prepend(host);
 renderCompanionKindSelect(host,currentChat,{settings:true});
}
function renderCompanionBatch(parent,chats){
 const eligible=chats.filter(chat=>chat.companion);
 if(eligible.length<2)return;
 const details=wsEl(parent,'details',null,'companion-batch');wsEl(details,'summary',t('批量设置对话标签'));
 wsEl(details,'p',t('默认全部是“陪伴”。只有干活用的对话需要改成“工作”或“混合”，改了以后它不会拿来提炼人设和语气。'),'help');
 const body=wsEl(details,'div',null,'companion-batch-body'),selected=new Set();
 for(const chat of eligible){
  const label=wsEl(body,'label',null,'companion-choice'),box=wsEl(label,'input');box.type='checkbox';
  label.append(document.createTextNode((chat.title||t('未命名对话'))+' · '+companionKinds[companionChatKind(chat)]));
  box.onchange=()=>{if(box.checked)selected.add(chat.id);else selected.delete(chat.id);};
 }
 const actions=wsEl(body,'div',null,'actions');
 for(const [kind,text] of Object.entries(companionKinds))wsButton(actions,t("所选设为{text}",{text}),async()=>{
  if(!selected.size)throw appError(t('先勾选要修改的对话。'));
  await setCompanionChatKinds([...selected],kind);await wsRender();
 });
}
function personaEligibleArchive(archive){
 const next={...archive,days:{},months:{},proposals:[]};
 const excluded=new Set();
 for(const [date,record] of Object.entries(archive.days||{})){
  if(record.kind==='work'||record.pendingSummary||record.needsKindRefresh){excluded.add(date);continue;}
  const summary=record.kind==='mixed'?safe(record.personaSummary):safe(record.summary);
  if(!summary.trim()){excluded.add(date);continue;}
  next.days[date]={...record,summary};
 }
 for(const [key,month] of Object.entries(archive.months||{}))
  if(!month.stale&&!(month.sources||[]).some(date=>excluded.has(date)||archive.days?.[date]?.kind==='mixed'))next.months[key]=month;
 const usable=item=>item&&!item.stale&&!(item.sources||[]).some(date=>excluded.has(date)||archive.days?.[date]?.kind==='mixed');
 next.relationship=usable(archive.relationship)?archive.relationship:null;
 next.proposals=(archive.proposals||[]).filter(usable);
 return next;
}
async function companionPersonaVoice(characterId,voice){
 const rows=(await db.listChats({characterId})).filter(row=>row.companion&&companionChatKind(row)==='work');
 if(!rows.length)return voice;
 const archive=await getCompanionArchive(characterId),workIds=new Set(rows.map(row=>row.id));
 const texts=[];
 for(const row of rows){const chat=await db.getChat(row.id);for(const m of chat?.messages||[])if(m.role==='assistant')texts.push(Content.stripHidden(safe(m.content)));}
 return voiceList(voice).filter(sample=>!(archive.voice?.importSources?.[sample]||[]).some(id=>workIds.has(id))&&!texts.some(text=>text.includes(sample)));
}
function renderImportEmotionOption(parent,archive,onChange){
 archive.settings??={};
 const label=wsEl(parent,'label',null,'companion-emotion-card');
 const input=wsEl(label,'input');input.type='checkbox';input.checked=archive.settings.emotion!==false;
 input.setAttribute('aria-label',t('记住情绪强度（推荐）'));
 const content=wsEl(label,'span');wsEl(content,'strong',t('记住情绪强度（推荐）'));
 wsEl(content,'span',t('每件事会有一个 1–5 的分数：吵架、表白、难过的那件事会更容易被想起，平淡的日子慢慢变淡。整理时多花一点点费用。之后可以在角色页关掉。'),'help');
 input.onchange=()=>{archive.settings.emotion=input.checked;if(onChange)runUI(onChange);};
 return input;
}
function renderImportCompanionKinds(panel,job){
 const sources=companionImportSources(job);
 if(!sources.length)return;
 const section=wsEl(panel,'details',null,'companion-batch');wsEl(section,'summary',t('导入的对话 · 陪伴 / 工作 / 混合'));
 const body=wsEl(section,'div',null,'companion-batch-body'),selected=new Set();
 for(const source of sources){
  const label=wsEl(body,'label',null,'companion-choice'),box=wsEl(label,'input');box.type='checkbox';
  label.append(document.createTextNode(source.title+' · '+companionKinds[companionChatKind(source)]));
  box.onchange=()=>{if(box.checked)selected.add(source.id);else selected.delete(source.id);};
 }
 const apply=async kind=>{
  if(!selected.size)throw appError(t('先勾选要修改的对话。'));
  const editedName=$('importPersonaName')?.value;
  const editedDescription=$('importPersonaDescription')?.value;
  const userEdited=editedDescription!==undefined&&editedDescription!==(job.personaDraft?.description||'');
  const voiceReview=panel.querySelector('.import-voice-review');
  const editedVoice=voiceReview?[...voiceReview.querySelectorAll('textarea')].map(area=>({text:area.value,original:area.dataset.originalVoice||area.value})):
   (job.voice||[]).map(text=>({text,original:job.voiceOrigins?.[text]||text}));
  if(voiceReview)job.voiceConfirmed=voiceReview.querySelector('input[type="checkbox"]')?.checked===true;
  for(const source of sources)if(selected.has(source.id))source.companion.kind=kind;
  reclassifyCompanionDays(job.archive,sources,selected);
  const workTexts=sources.filter(source=>companionChatKind(source)==='work').flatMap(source=>source.messages.filter(m=>m.role==='assistant').map(m=>Content.stripHidden(safe(m.content))));
  const kept=editedVoice.filter(sample=>!workTexts.some(text=>text.includes(sample.original)));
  job.voice=voiceList(kept.map(sample=>sample.text));
  job.voiceOrigins=Object.fromEntries(kept.map(sample=>[sample.text,sample.original]));
  if(userEdited)job.personaDraft={name:editedName||job.title,description:editedDescription};
  else{job.personaDraft=null;job.personaDraftFailed=true;}
  if(editedName?.trim())job.title=editedName.trim();
  await db.setMeta('importJob',job);showCompanionImportStatus(job);
  showToast(t('标签已保存。可按新标签重新生成人设草稿。'));
 };
 const actions=wsEl(body,'div',null,'actions');
 for(const [kind,text] of Object.entries(companionKinds))wsButton(actions,t("所选设为{text}",{text}),()=>apply(kind));
}
function renderCompanionPromptFuture(parent,c=currentCharacter,job=null){
 if(!job&&c?.mode!=='companion')return;
 const button=wsButton(parent,job?t('确认保存并打开提示词组装'):companionPromptFuture,async()=>{
  if(job){await applyCompanionImport(job);await openCompanionAssembly(job.id);}
  else await openCompanionAssembly(c.id);
 },'link companion-prompt-link');
 button.title=job?t('保存已整理的角色与档案，并打开提示词组装'):'';
}

