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
 archive.relationship??=null;archive.status??=null;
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
// Calendar arithmetic uses civil dates, independent of DST and the machine running finalization.
const companionRelativeDay=/(大后天|后天|明天|今天|昨天|前天)(?:[（(]?(?:周|星期)[一二三四五六日天1-7][）)]?)?|(?<!每)(下下|下|这|本|上上|上)?(?:周|星期)([一二三四五六日天1-7])/gu;
function companionWeekDirection(text,index){
 const clause=text.slice(0,index).split(/[，,。！？!?；;\n]/u).at(-1)+text.slice(index).split(/[，,。！？!?；;\n]/u)[0];
 if(/上周|上星期|刚|那天|已经|之前|去了|去过|过了|完了|累瘫|睡昏|加班加到/u.test(clause))return -1;
 if(/约了|约好|要|打算|准备|计划|改到|挪到|推迟到|得去|将会|截止|前(?:交|提交|完成|发给)/u.test(clause))return 1;
 if(/了|过/u.test(clause))return -1;
 return companionPlanActions.test(clause)||/会|回家|上学/u.test(clause)?1:0;
}
function companionResolveDays(text,date,anchor,lookup=false){
 if(!date||!text||!Number.isFinite(Date.parse(date+'T12:00Z')))return text;
 // Bind weekdays within this message, never across speakers. Consume annotations
 // together with their date so an inconsistent label cannot create a second date.
 const anchors=new Map();
 const calendar=/(?:(\d{4})[年./-])?(\d{1,2})\s*[月./-]\s*(\d{1,2})(?!\d)\s*[日号]?|(?<!\d)(\d{1,2})\s*号(?=\s*[（(]?(?:周|星期))/u;
 const label=/\s*(?:[（(]?(?:周|星期)([一二三四五六日天1-7])[）)]?)/u;
 const tokens=new RegExp('(?:'+calendar.source+')('+label.source+')?|'+companionRelativeDay.source,'gu');
 const number=d=>Number(d)||'一二三四五六日'.indexOf(d.replace('天','日'))+1;
 const weekday=d=>(new Date(d+'T12:00Z').getUTCDay()+6)%7+1;
 const stamped=d=>d+'（'+companionWeekday(d)+'）';
 if(anchor)anchors.set(weekday(anchor),anchor);
 return text.replace(tokens,(word,year,month,dom,short,annotation,marked,day,week,dow,i)=>{
  if(month||short){
   const current=+date.slice(5,7);
   let m=short?current+(+short<+date.slice(8)?1:0):+month;
   if(m===13&&short)m=1;
   const value=(year||+date.slice(0,4)+(m<current?1:0))+'-'+String(m).padStart(2,'0')+'-'+String(short||dom).padStart(2,'0');
   if(!Number.isFinite(Date.parse(value))||companionShiftDay(value,0)!==value)return word;
   const actual=weekday(value);
   anchors.set(actual,value);
   if(short)return stamped(value);
   return marked&&number(marked)!==actual?word.slice(0,-annotation.length):word;
  }
  let offset={前天:-2,昨天:-1,今天:0,明天:1,后天:2,大后天:3}[day];
  if(!day){
   const index=number(dow);
   offset=index-weekday(date);
   if(week?.startsWith('下'))offset+=7*week.length;
   else if(week?.startsWith('上'))offset-=7*week.length;
   else if(!week){
    if(anchors.has(index))return stamped(anchors.get(index));
    const direction=lookup?1:companionWeekDirection(text,i);
    if(!direction)return word;
    if(direction*offset<0)offset+=7*direction;
   }
  }
  return stamped(companionShiftDay(date,offset));
 });
}
// Shared by daily facts and the aged-summary writer. A week alone is not a civil date.
function companionAbsoluteDays(text,date,keepVague=false,anchor){
 const expanded=safe(text).replace(/昨晚|今早|今晚|明早|明晚|后晚/gu,word=>
  ({昨:'昨天',今:'今天',明:'明天',后:'后天'}[word[0]]+(word[1]==='早'?'早上':'晚上')));
 const normalized=date&&Number.isFinite(Date.parse(date+'T12:00Z'))?
  companionResolveDays(expanded,date,anchor):expanded.replace(companionRelativeDay,'');
 if(keepVague)return normalized;
 return normalized.replace(/(?<!每)(?:这|本|下下?|上上?)?(?:周|星期)末|(?:这|本|下下?|上上?)(?:周|星期)(?![一二三四五六日天1-7])/gu,'');
}
function companionCalendarNumbers(text){
 const number=s=>{
  const digit=d=>'零一二三四五六七八九'.indexOf(d);
  if(/^\d+$/u.test(s))return Number(s);
  if(!s.includes('十'))return digit(s);
  const [tens,ones]=s.split('十');
  return (tens?digit(tens):1)*10+(ones?digit(ones):0);
 };
 return text.replace(/(\d{1,2}|[一二三四五六七八九十]{1,3})月(\d{1,2}|[一二三四五六七八九十]{1,3})[日号]/gu,
  (_,month,day)=>number(month)+'月'+number(day)+'日');
}
function companionVagueAfternoon(text){
 return /(?:周|星期)末下午|(?:下下?|本|这)(?:周|星期)下午/u.test(text);
}
// A date belongs to the event, never to the most recent reminder about it.
function companionTargetDate(text,since,targetDate) {
 const valid=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 const explicit=typeof targetDate==='string'&&valid(targetDate)?targetDate:'';
 if(!valid(since))return explicit;
 // A direct calendar lookup (e.g. the two endpoints of a move) supplies plan intent.
 if(/^(?:周|星期)[一二三四五六日天1-7]$/u.test(text))text=companionResolveDays(text,since,null,true);
 const source=companionCalendarNumbers(companionAbsoluteDays(safe(text),since).normalize('NFKC')).replace(/\s+/gu,'');
 const dates=[];
 let bounded=false,end=0;
 for(const m of source.matchAll(/(?<!\d)(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})(?!\d)[日号]?(?:[-—–~至到](\d{1,2})(?![\d月./-])[日号]?)?/gu)){
  const month=+m[2],day=+(m[4]||m[3]);
  const year=m[1]||(+since.slice(0,4)+(month<+since.slice(5,7)?1:0));
  const date=year+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
  if(!valid(date))continue;
  if(m[4]||end&&/^(?:\(周.\))?[-—–~至到]$/u.test(source.slice(end,m.index)))bounded=true;
  dates.push(date);
  end=m.index+m[0].length;
 }
 if(!bounded&&/每(?:天|日|周|星期|月|年)|\bevery\b/iu.test(text))return explicit;
 if(dates.length)return dates.sort().at(-1);
 if(explicit)return explicit;
 return /下午|今晚|今早|今夜/u.test(text)&&
  !/周|星期|[日号月年]|明天|后天|平时|通常|每天|经常|以后|下次|改天|昨天|前天/u.test(text)?since:'';
}
function companionOpenDue(item){
 return item.targetDate&&companionTargetDate('',item.since,item.targetDate)||companionTargetDate(item.text,item.since);
}
function companionOpenLive(item,archive,today) {
 const due=companionOpenDue(item);
 if(due)return due>=today;
 if(companionOpenPinned(item,archive))return true;
 const relative=companionPlanTimes.test(item.text)||/每周|每月|每年|星期|周末|下个月|next\b|every\b/iu.test(item.text);
 const limit=item.kind==='work'?5:relative?14:21;
 return companionAge(item.lastSeen||item.since,today)<=limit;
}
function expireCompanionOpen(archive,today) {
 let changed=false;
 for(const item of archive.open||[])if(item.status==='open'&&!companionOpenPinned(item,archive)&&!companionOpenLive(item,archive,today)) {
  item.status='dropped';changed=true;
 }
 return changed;
}
function companionOpenText(text) {
 return safe(text).normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
}
function companionEventKey(text){
 const plain=companionCalendarNumbers(safe(text).normalize('NFKC')).replace(companionRelativeDay,'')
  .replace(/(?:\d{4}[年./-])?\d{1,2}[月./-]\d{1,2}[日号]?(?:[-—–~至到]\d{1,2}[日号]?)?/gu,'');
 return companionTopicKey(companionOpenText(plain).replace(/^(?:重新安排|重新预约|改到|改期至|改至|挪到|挪至)/u,''))||companionOpenText(text);
}
// Normalize scheduling language while preserving distinct people, places and tasks.
function companionPlanPlain(text){
 return safe(text).replace(/^(?:(?:跟你说(?:个|件)事儿?|对了|还有|告诉你(?:一声|个事)|就按|想请你帮我个忙)[，,：:—\s]*)+/u,'')
  .replace(/^公司安排我/u,'我').replace(/^(?:用户|她|他)(?:将于|将|计划于|定于)/u,'我');
}
function companionOpenCore(text,keepPerson=false){
 const timed=companionPlanPlain(text).replace(/\s+(?=[月日号])|(?<=月)\s+/gu,'')
  .replace(/(?:出差)?(?:会见|见到|见)(?!面)([\p{Script=Han}]{2,4})[。！]?$/u,'与$1见面')
  .replace(/碰面|会面|面谈/gu,'见面')
  .replace(/(?:和|与|跟)(?=[\p{Script=Han}]{2,4}见面)/gu,keepPerson?'与':'')
  .replace(/\d\d?:\d\d|[零一二两三四五六七八九十\d]{1,3}点(?:半|钟|\d+分)?|凌晨|早上|上午|中午|下午|傍晚|晚上|今晚|今早/gu,'');
 const plain=companionEventKey(timed)
  .replace(/^(?:现在|用户|我(?:们)?|他|她|计划|安排|准备|打算|要|将|前往|去|赴|参加|预约|约好|约了|约|重新安排|和|跟|与|木工)+/u,'')
  .replace(/(?:吃|涮|聚餐吃)?(?:牛肉)?火锅/gu,'火锅')
  .replace(/^出差(?:去|到|前往)([\p{Script=Han}]{2,6})$/u,'$1出差')
  .replace(/(?:一起|前往|约好|上门(?=量|看|维修)|[来去](?=量|看|吃|见|开|办|出差|参加)|参加|改到|推迟到|改至|改期至|挪到|挪至|改约|定于|定在)/gu,'');
 return plain||companionEventKey(text);
}
function companionOpenKey(text,due){
 return JSON.stringify([due||'',companionOpenCore(text)]);
}
function migrateCompanionEvents(a,today){
 const previous=a.memoryCleanup.events;
 if(previous?.version>=2)return false;
 const seen=new Map(),before={};
 if(a.open.length)for(const key of ['open','pins','hits'])before[key]=clone(a[key]);
 a.memoryCleanup.events={version:2,at:today,before,...(previous?{previous}:{})};
 // Only bridge a missing date when there is exactly one dated occurrence.
 const dates=new Map();
 const identity=item=>item.status+':'+companionOpenCore(item.text);
 for(const item of a.open){
  if(!item.text||item.superseded)continue;
  const key=identity(item),due=companionOpenDue(item);
  if(!due)continue;
  if(!dates.has(key))dates.set(key,new Set());
  dates.get(key).add(due);
 }
 a.open=a.open.filter(item=>{
  if(!item.text||item.superseded)return true;
  const matches=dates.get(identity(item));
  const due=companionOpenDue(item)||companionTargetDate(item.text,item.since||today)||
   (matches?.size===1?[...matches][0]:'');
  if(!item.targetDate&&due&&companionAbsoluteDays(item.text,item.since)===item.text)item.targetDate=due;
  const key=item.status+':'+companionOpenKey(item.text,due);
  const prior=seen.get(key);
  if(!prior){seen.set(key,item);return true;}
  if(item.lastSeen>prior.lastSeen)prior.lastSeen=item.lastSeen;
  prior.shown=Math.max(item.shown||0,prior.shown||0);
  if(!prior.point&&item.point)prior.point=item.point;
  if(item.kind==='work')prior.kind='work';
  if(item.dueShown?.date){
   if(!prior.dueShown||item.dueShown.date>prior.dueShown.date)prior.dueShown=item.dueShown;
   else if(item.dueShown.date===prior.dueShown.date)
    prior.dueShown.chats=[...new Set([...(prior.dueShown.chats||[]),...(item.dueShown.chats||[])])];
  }
  const from='open:'+item.id,to='open:'+prior.id;
  a.pins=[...new Set(a.pins.map(k=>k===from?to:k))];
  if(a.hits[from]){
   if(!a.hits[to]||a.hits[to].last<a.hits[from].last)a.hits[to]=a.hits[from];
   delete a.hits[from];
  }
  return false;
 });
 return true;
}
// Only bridge a short travel description to a more specific business visit
// on the same day. A shared city alone is not evidence for other activities.
function companionTripCore(text){
 const core=companionOpenCore(text,true);
 const visit=core.match(/^([\p{Script=Han}]{2,6}?)(?:出差)?(?:与|跟|和)([\p{Script=Han}]{2,4}?)(?:当面)?(?:见面|(?:敲定|确认|商定|洽谈)(.+))$/u);
 if(visit)return {place:visit[1],person:visit[2],task:visit[3]};
 const trip=core.match(/^([\p{Script=Han}]{2,6}?)出差$/u);
 if(trip)return {place:trip[1]};
 if(/(?:去|赴|前往)[\p{Script=Han}]{2,6}[。！]?$/u.test(text)&&/^[\p{Script=Han}]{2,6}$/u.test(core))return {place:core};
}
function sameCompanionOpen(left,right,leftDate,rightDate) {
 if(companionOpenCore(left)===companionOpenCore(right))return true;
 if(!leftDate||leftDate!==rightDate)return false;
 const a=companionTripCore(left),b=companionTripCore(right);
 return !!(a&&b&&a.place===b.place&&(!a.person||!b.person||a.person===b.person)&&(!a.task||!b.task||a.task===b.task));
}
function mergeCompanionOpen(archive,updates,date,kind='life') {
 normalizeCompanionArchive(archive);
 for(const row of (Array.isArray(updates)?updates:[]).slice(0,40)) {
  if(!row||typeof row!=='object')continue;
  if(typeof row.close==='string') {
   const prior=archive.open.find(item=>item.id===row.close);
   if(prior?.status==='open'){
    prior.status=row.cancelled?'dropped':'done';prior.lastSeen=date;
    if(row.cancelled)prior.superseded={date,action:'cancelled'};
   }
   continue;
  }
  const raw=Array.from(safe(row.text).replace(/\s+/gu,' ').trim()).slice(0,200).join('');
  const text=companionAbsoluteDays(raw,date,true);
  if(!text)continue;
  if(/已(?:经)?取消(?:了)?[。.!！]?$|^(?:已取消|取消了)|\b(?:has been|was) cancel[l]?ed\b/iu.test(text)&&!/改约|改为|改到|改期/u.test(text)){
   const prior=archive.open.find(item=>item.status==='open'&&item.id===row.id);
   if(prior){prior.status='dropped';prior.superseded={date,action:'cancelled'};}
   continue;
  }
  // L4 supplies evidence computed from the user's clause, never a model-provided flag.
  const grounded=Object.hasOwn(row,'userDate');
  const targetDate=grounded?row.userDate||companionTargetDate(text,date):companionTargetDate(text,date,row.targetDate);
  const same=archive.open.filter(item=>sameCompanionOpen(item.text,text,companionOpenDue(item),targetDate));
  const byId=row.id&&archive.open.find(item=>item.id===row.id&&
   (!targetDate||companionOpenDue(item)||same.includes(item)||row.replacement));
  const key=companionOpenKey(text,targetDate);
  const exact=same.find(item=>item.status==='open'&&companionOpenKey(item.text,companionOpenDue(item))===key)||
   same.find(item=>targetDate&&companionOpenDue(item)===targetDate);
  const prior=exact||byId||same.find(item=>item.status==='open')||same.at(-1);
  const due=prior&&companionOpenDue(prior);
  const newPlan=targetDate&&targetDate>=date&&targetDate!==due&&
   (row.userDate||(!byId&&companionTargetDate(raw,date)&&!/(?:明天|后天|今天|昨天|周|星期)/u.test(raw)));
  if(prior?.status&&prior.status!=='open'){
   if(!newPlan&&(!row.replacement||same.includes(prior)))continue;
  }else if(prior&&due&&targetDate&&targetDate!==due){
   if(!newPlan){prior.lastSeen=date;continue;}
   // Separate explicitly dated occurrences can coexist. Only a linked move replaces one.
   if(byId===prior||row.rescheduled){
    prior.status='dropped';prior.superseded={date,action:'rescheduled'};
   }
  }else if(prior&&!same.includes(prior)){
   prior.status='dropped';prior.superseded={date,action:'replaced'};
  }else if(prior){
   prior.lastSeen=date;
   if(targetDate===due&&(row.replacement||targetDate&&companionTripCore(text)&&
    companionOpenCore(text).length>companionOpenCore(prior.text).length))prior.text=text;
   if(targetDate&&!prior.targetDate){
    if(!due)prior.text=text;
    prior.targetDate=due||targetDate;
   }
   continue;
  }
  archive.open.push({id:uid(),text,kind:row.kind==='work'?'work':row.kind==='life'?'life':kind,
   ...(targetDate?{targetDate}:{}),
   since:date,lastSeen:date,shown:0,status:'open',source:'day:'+date,...(typeof row.point==='string'?{point:row.point.slice(0,40)}:{})});
 }
}
function companionElapsedHours(chat,now=new Date()) {
 const history=[...(chat.companion?.tail||[]),...chat.messages];
 const previous=history.at(-1)?.role==='user'?history.at(-2):history.at(-1);
 const then=Date.parse(previous?.createdAt);
 return Number.isFinite(then)?Math.max(0,(now.getTime()-then)/3600000):0;
}
function companionOpeningCandidates(chat,archive,now=new Date()) {
  if(!chat.companion||companionElapsedHours(chat,now)<COMPANION_OPENING_HOURS||companionNeedsComfort(chat))return [];
  const today=companionDate(now),prefs=companionSettings(archive),cooling=companionReminderFilter(chat);
  return (archive.open||[]).filter(item=>item.status==='open'&&!cooling(item)&&
   companionOpenLive(item,archive,today)&&
  (item.kind!=='work'||prefs.workOpening)&&companionCanRemind(item,chat,today,true))
  .sort((a,b)=>Number(companionOpenPinned(b,archive))-Number(companionOpenPinned(a,archive))||
   (prefs.emotion?companionItemEmotion(b,archive)-companionItemEmotion(a,archive):0)||b.since.localeCompare(a.since))
  .slice(0,2).map(item=>({...item}));
}
function companionMemoryArchive(chat) {
 return companionReferences.get(chat)||(currentChat?.id===chat.id?companionReferences.get(currentChat):null);
}
function companionMemoryTurn(chat) {
 return companionMemoryTurns.get(chat)||(currentChat?.id===chat.id?companionMemoryTurns.get(currentChat):null);
}
function companionOpeningBlock(chat) {
 const archive=companionMemoryArchive(chat);
 if(!archive)return '';
 const rows=companionMemoryTurn(chat)?.opening||companionOpeningCandidates(chat,archive);
 if(!rows.length)return '';
 const en=chat.companion.language==='en';
 return (en?'[Things you may naturally ask about] (You may ask about some, or none.)':'【可以自然问起的事】（不必都问，也可以不问）')+
  '\n'+rows.map(row=>'· '+row.text+(row.kind==='work'?(en?' (work, background)':'（工作，背景）'):'')+
   (en?' (mentioned '+row.since.slice(5)+')':'（'+row.since.slice(5)+' 提到）')).join('\n');
}
async function setCompanionArchiveSetting(id,key,value) {
 if(!['emotion','workOpening','ownLife'].includes(key))throw appError('未知的陪伴设置。');
 if(key==='ownLife'&&!['unset','none','small','free'].includes(value))throw appError('请选择自己的日常范围。');
 return changeCompanionArchive(id,archive=>{archive.settings[key]=key==='ownLife'?value:value===true;});
}
async function toggleCompanionPin(id,key) {
 return changeCompanionArchive(id,archive=>{
  const at=archive.pins.indexOf(key);
  if(at>=0){archive.pins.splice(at,1);return false;}
  if(!/^(day|topic|open):.+/u.test(key))throw appError('这条记忆无法珍藏。');
  if(archive.pins.length>=COMPANION_PIN_LIMIT)throw appError('最多珍藏 30 条，请先取消几个。');
  archive.pins.push(key);return true;
 });
}
async function setCompanionOpenStatus(id,openId,status) {
 if(!['open','done','dropped'].includes(status))throw appError('未知的事项状态。');
 return changeCompanionArchive(id,a=>{const row=a.open.find(item=>item.id===openId);if(row)row.status=status;});
}
async function setCompanionOpenKind(id,openId,kind) {
 if(!['life','work'].includes(kind))throw appError('请选择生活或工作。');
 return changeCompanionArchive(id,a=>{const row=a.open.find(item=>item.id===openId);if(row)row.kind=kind;});
}
function companionWeightedCatalog(chat,archive,days,topics) {
 const today=companionDate(new Date()),opening=new Set((companionMemoryTurn(chat)?.opening||companionOpeningCandidates(chat,archive)).map(row=>row.id));
 const cooling=companionReminderFilter(chat);
 const open=(companionNeedsComfort(chat)?[]:archive?.open||[]).filter(row=>!cooling(row)&&row.status==='open'&&!opening.has(row.id)&&
  companionCanRemind(row,chat,today,false)&&
  companionOpenLive(row,archive,today))
  .map(row=>({id:'open:'+row.id,kind:'没做完的事',title:row.text,
   text:row.text+(row.kind==='work'?'（工作，背景）':'')+' · '+row.since,
   preview:row.text+(row.kind==='work'?'（工作，背景）':''),keys:[row.text,...row.text.match(/[\p{L}\p{N}]{2,}/gu)||[]],
   since:row.since,source:row.source,point:row.point,targetDate:companionOpenDue(row)}));
 const entries=[...days,...topics,...open];
 const query=Content.stripHidden(safe(chat.messages.findLast(m=>m.role==='user'&&!m.auto)?.content));
 const terms=foreignKeys(query).slice(0,80),schedule=companionScheduleQuery(query);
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
  safe(item.preview||item.text).replace(/\s+/gu,' ').slice(0,160)}));
}
function companionCatalogDirectory(items,budget) {
 const directory=[];let used=2;
 for(const {id,title,keys,kind,preview} of items) {
  const row={id,title,kind,...(preview?{preview}:kind==='章节'?{keys}:{} )};
  const size=chars(JSON.stringify(row))+(directory.length?1:0);
  if(used+size>Math.max(500,budget))break;
  used+=size;directory.push(row);
 }
 return directory;
}
async function prepareCompanionMemory(chat,{preview=false}={}) {
 let archive=await getCompanionArchive(chat.characterId);
 const today=companionDate(new Date());
 const evidence=await companionMigrationSources(archive,chat.characterId);
 const tidy=a=>{
  const migrated=migrateCompanionMemory(a,today);
  const dated=migrateCompanionDates(a,today,evidence);
  const events=migrateCompanionEvents(a,today);
  return expireCompanionOpen(a,today)||migrated||dated||events;
 };
 if(tidy(archive)&&!preview) {
  await changeCompanionArchive(chat.characterId,tidy);
  archive=await getCompanionArchive(chat.characterId);
 }
 companionReferences.set(chat,archive);
 const userId=chat.messages.findLast(row=>row.role==='user')?.id||'',previous=companionMemoryTurn(chat);
 const sameTurn=previous&&previous.userId===userId&&previous.chatId===chat.id;
 const opening=sameTurn?previous.opening.filter(row=>row.kind!=='work'&&archive.open.some(item=>item.id===row.id&&item.status==='open'&&companionOpenLive(item,archive,today)&&companionCanRemind(item,chat,today,false))):
  companionOpeningCandidates(chat,archive);
 companionMemoryTurns.set(chat,{chatId:chat.id,userId,opening,sent:sameTurn?previous.sent:false});
 // Reroll reuses retrieval, but a work reminder already sent must not reappear.
 const packed=librarianResults.get(chat);
 if(packed?.selected?.some(item=>item.id.startsWith('open:'))) {
  const ids=new Set(packed.selected.map(item=>item.id));
  const catalog=catalogFor(chat,archive,currentCharacter);
  const refreshed=packMemoryItems(catalog.filter(item=>ids.has(item.id)),referenceSettings(currentCharacter,chat).budget,chat,catalog);
  const foreign=packed.selected.filter(item=>item.id.startsWith('xchat:'));
  if(foreign.length){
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
 if(!turn){turn={chatId:chat.id,userId:chat.messages.findLast(row=>row.role==='user')?.id||'',opening:companionOpeningCandidates(chat,archive),sent:false};companionMemoryTurns.set(chat,turn);}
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
   for(const row of a.open)if(shown.has(row.id)){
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
 const cue=/提醒|记得|别忘|别等|别让|顺[手带嘴]|提一句|提前|看一眼|发你|拍好了|搁在手边|留个心|记着|别漏|别开|先把/u;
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
    if(!cue.test(clause)&&!response.includes(clause))continue;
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
  if(companionHardAttribute(s))return true;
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
  const key=companionOpenText(item.text),point=companionOpenText(item.point);
  if(!key)return false;
  return (plan||item.status==='open'?mentions:reminders).some(s=>{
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
const eventEstimateRates={"google/gemini-4-hydrogen": [1.5, 7.5], "google/gemini-4-carbon": [4.0, 20.0], "google/gemini-4-neon": [3.0, 15.0], "openai/gpt-5.6-sol": [5.0, 30.0], "openai/gpt-6.2-sol": [2.0, 10.0], "anthropic/claude-opus-5.5": [4.0, 20.0], "anthropic/claude-sonnet-5.5": [2.0, 10.0], "anthropic/claude-sonnet-4.6": [3.0, 15.0]};
function emotionBackfillPlan(archive) {
 const days=Object.values(archive.days||{}).filter(row=>safe(row.summary).trim()&&eventScoresMissing(row)).map(row=>row.date).sort();
 const batches=Math.ceil(days.length/20),model=auxProfile().model;
 const rate=importRatePerMillion[model]||eventEstimateRates[model];
 const input=days.reduce((sum,date)=>sum+companionAssemblyTokens({summary:archive.days[date].summary,points:archive.days[date].points||{}}),0)+batches*450;
 const output=days.reduce((sum,date)=>sum+Math.max(20,Object.keys(archive.days[date].points||{}).length*16),0);
 return {days,batches,model,estimateText:emotionEstimate({input,output,rate})};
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
 if(!body)throw appError('这条回复没有可记录的文字。');
 const latest=await db.getChat(chat.id);if(!latest)throw appError('这段对话还没有保存在本机。');
 const edited=clone(latest),target=edited.messages.find(row=>row.id===message.id);
 if(!target)throw appError('这条回复已经变化，请重新打开消息菜单。');
 target.companionFeedback=kind;edited.updatedAt=iso();
 const record={id:uid(),...(kind==='voice'?{text:body}:{quote:body,reason:companionFeedbackText(reason,2000)}),at:iso(),chatId:chat.id,messageId:message.id,kind:chat.companion.kind||'companion'};
 await changeCompanionArchive(chat.characterId,archive=>{
  deactivateCompanionFeedback(archive,chat.id,message.id);
  archive[kind].raw.push(record);
  if(kind==='corrections')refreshCompanionBans(archive.corrections);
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
 await refreshCompanionFeedback(chat.characterId);showToast('已撤销这条回复的标记。');
}
async function companionFeedbackChatKindChanged(chatId,kind,characterId) {
 await changeCompanionArchive(characterId,archive=>{
  const voice=archive.voice=companionFeedbackData(archive,'voice');voice.sourceKinds??={};voice.sourceKinds[chatId]=kind;
  for(const row of [...voice.raw,...voice.history])if(row.chatId===chatId)row.kind=kind;
 });
 await refreshCompanionFeedback(characterId,{render:false});
}
function validateCompanionFeedbackRules(raw,kind) {
 if(!Array.isArray(raw)||raw.some(rule=>typeof rule!=='string'))throw appError('辅助模型没有返回有效的规则列表。');
 const rules=[...new Set(raw.map(rule=>rule.trim()).filter(Boolean))],limit=companionFeedbackLimits[kind].rules;
 if(rules.length>limit||rules.some(rule=>chars(rule)>40))throw appError('规则需不超过 '+limit+' 条，每条最多 40 字。请调整后重试。');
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
  if(JSON.stringify(data.rules)!==JSON.stringify(proposal.before)||JSON.stringify(data.raw.filter(row=>ids.has(row.id)))!==JSON.stringify(proposal.older))throw appError('这些记录刚刚发生了变化。请重新提炼，避免覆盖新的修改。');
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
 const close=wsEl(header,'button','×');close.type='button';close.setAttribute('aria-label','关闭');close.onclick=()=>dialog.close('cancel');
 const body=wsEl(dialog,'div',null,'dialog-body');
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 return {dialog,body,close};
}
function reviewCompanionFeedbackRules(proposal) {
 const {dialog,body}=companionFeedbackDialog(proposal.kind==='voice'?'确认语气特征':'确认修正规则');
 dialog.dataset.feedbackReview=proposal.kind;
 wsEl(body,'p','先核对变化，再保存。原文会保留在历史记录里。','help');
 if(proposal.skippedWork)wsEl(body,'p',proposal.skippedWork+' 条工作对话记录只收进历史，不参与语气提炼。','help');
 const before=wsEl(body,'section',null,'feedback-comparison');wsEl(before,'h3','现在的规则');
 wsEl(before,'pre',proposal.before.join('\n')||'（无）');
 const after=wsEl(body,'section',null,'feedback-comparison');wsEl(after,'h3','提炼后的规则（可修改）');
 const area=wsEl(after,'textarea');area.value=proposal.rules.join('\n');area.rows=6;area.setAttribute('aria-label','提炼后的规则');
 reviewAbsoluteWording(after,area);
 const removed=proposal.before.filter(rule=>!proposal.rules.includes(rule)),added=proposal.rules.filter(rule=>!proposal.before.includes(rule));
 if(removed.length)wsEl(body,'p','移除 / 改写：'+removed.join('；'),'feedback-removed');
 if(added.length)wsEl(body,'p','新增 / 改写：'+added.join('；'),'feedback-added');
 const error=wsEl(body,'p','','bad');error.setAttribute('role','alert');
 const actions=wsEl(body,'div',null,'actions'),cancel=wsEl(actions,'button','暂不保存'),apply=wsEl(actions,'button','确认保存','primary');
 cancel.type=apply.type='button';cancel.onclick=()=>dialog.close('cancel');
 return new Promise(resolve=>{
  let chosen=null;apply.onclick=()=>{try{chosen=validateCompanionFeedbackRules(area.value.split('\n'),proposal.kind);dialog.close('yes');}catch(e){error.textContent=e.message;}};
  dialog.addEventListener('close',()=>resolve(dialog.returnValue==='yes'?chosen:null),{once:true});dialog.showModal();
 });
}
async function offerCompanionFeedbackDistill(characterId,kind) {
 const data=companionFeedbackData(await getCompanionArchive(characterId),kind),older=Math.max(0,data.raw.length-companionFeedbackLimits[kind].raw);
 if(!older)return false;
 const label=kind==='voice'?'语气样本':'修正';
 if(!await siteConfirm('有 '+older+' 条较早的'+label+'可以提炼成规则，要现在提炼吗？会使用当前辅助模型，费用按 token 计。', '提炼'+label,'现在提炼'))return false;
 const {dialog,body}=companionFeedbackDialog('正在提炼'+label),controller=new AbortController();
 wsEl(body,'p','使用当前辅助模型整理，完成后会先让你核对规则。','help');
 const stop=wsEl(body,'button','停止');stop.type='button';stop.onclick=()=>dialog.close('cancel');
 dialog.addEventListener('close',()=>controller.abort(),{once:true});dialog.showModal();
 let proposal;
 try{proposal=await requestCompanionFeedbackRules(characterId,kind,controller.signal);}
 catch(error){if(controller.signal.aborted){showToast('已停止提炼，原记录还在。');return false;}throw error;}
 finally{if(dialog.open)dialog.close('complete');}
 if(!proposal)return false;
 const rules=await reviewCompanionFeedbackRules(proposal);if(rules===null)return false;
 await applyCompanionFeedbackRules(characterId,proposal,rules);showToast('已保存规则，提炼前的原文留在历史记录里。');return true;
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
  if(!await siteConfirm('这条后面还有对话。会从这里创建分支再重写，原对话和后续消息保留。','重写这条回复','创建分支并重写'))return;
  if(!await forkAt(messageId,{silent:true}))return;
 }
 await reroll();
}
function openCompanionCorrection(chat,message,selected='') {
 if(!idle())return;
 const archive=companionFeedbackArchive(chat),previous=companionFeedbackData(archive,'corrections').raw.findLast(row=>companionFeedbackSame(row,chat.id,message.id));
 const {dialog,body}=companionFeedbackDialog('Ta不会这么说');dialog.dataset.feedbackEdit='corrections';
 const quote=wsEl(wsEl(body,'label','原句（可修改，最多 300 字）','field'),'textarea');quote.rows=4;quote.maxLength=600;quote.value=companionFeedbackText(selected||previous?.quote||message.content,300);quote.setAttribute('aria-label','修正原句');
 const reason=wsEl(wsEl(body,'label','为什么 / Ta 会怎么说（可空）','field'),'textarea');reason.rows=3;reason.maxLength=2000;reason.value=previous?.reason||'';reason.setAttribute('aria-label','为什么 / Ta 会怎么说');
 const check=wsEl(body,'label',null,'check'),regenerate=wsEl(check,'input');regenerate.type='checkbox';regenerate.checked=true;wsEl(check,'span','记下后重新生成这条');
 if(chat.sourceTranscript){regenerate.checked=false;regenerate.disabled=true;wsEl(body,'p','这是导入的原文存档，记录修正后可在新对话中使用。','help');}
 wsButton(body,'记下',async()=>{
  await saveCompanionFeedback(chat,message,'corrections',{quote:quote.value,reason:reason.value});dialog.close('saved');
  const redo=regenerate.checked;await offerCompanionFeedbackDistill(chat.characterId,'corrections');
  if(redo)await regenerateCompanionFeedbackReply(chat.id,message.id);
  else showToast('已记下这条修正。');
 },'primary');dialog.showModal();reason.focus();
}
function renderCompanionFeedbackMenu(actions,tools,summary,row,message) {
 const chat=currentChat;if(!chat?.companion||message.role!=='assistant'||message.kind==='greeting')return;
 let selected='';summary.addEventListener('pointerdown',()=>{selected=selectedCompanionFeedbackText(row);});
 const negative=wsButton(actions,'👎 Ta不会这么说',()=>openCompanionCorrection(chat,message,selected||selectedCompanionFeedbackText(row)));
 const positive=wsButton(actions,'👍 就是这个味儿',async()=>{
  await saveCompanionFeedback(chat,message,'voice',{text:selected||selectedCompanionFeedbackText(row)||message.content});
  await offerCompanionFeedbackDistill(chat.characterId,'voice');
  showToast(chat.companion.kind==='work'?'已标记；工作对话不作为语气样本。':'已记住这个说话的样子。');
 });negative.disabled=positive.disabled=loading;
}
function renderCompanionFeedbackMarker(meta,message) {
 const chat=currentChat,kind=companionFeedbackKind(chat,message);if(!kind)return;
 const marker=wsButton(meta,kind==='voice'?'👍':'👎',()=>undoCompanionFeedback(chat,message),'companion-feedback-marker');
 marker.title=kind==='voice'?'语气样本 · 点此撤销':'修正记录 · 点此撤销';marker.setAttribute('aria-label',kind==='voice'?'撤销点赞':'撤销修正');marker.disabled=loading;
}

/* v0.21 · Archive controls; all writes go through changeCompanionArchive. */
function companionPinControl(parent,c,archive,key) {
 const pinned=archive.pins?.includes(key);
 const button=wsButton(parent,pinned?'⭐ 已珍藏':'☆ 珍藏',async()=>{await toggleCompanionPin(c.id,key);await wsRender();},'companion-pin');
 button.setAttribute('aria-pressed',String(!!pinned));button.setAttribute('aria-label',(pinned?'取消珍藏 ':'珍藏 ')+key);
 button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();});return button;
}
function renderCompanionEmotionScore(parent,record) {
 if(!Number.isInteger(record.emotion)||record.emotion<1||record.emotion>5)return;
 const dot=wsEl(parent,'span','●'.repeat(record.emotion)+'○'.repeat(5-record.emotion),'companion-emotion-score');
 dot.title='情绪强度 '+record.emotion+'/5'+(record.emotionNote?' · '+record.emotionNote:'');dot.setAttribute('aria-label',dot.title);
}
function renderCompanionMemoryControls(host,c,archive) {
 companionFeedbackCache.set(c.id,archive);
 const controls=wsEl(host,'section',null,'section companion-memory-options');controls.dataset.memoryOptions='true';
 const label=wsEl(controls,'label',null,'check'),emotion=wsEl(label,'input');emotion.type='checkbox';emotion.checked=companionSettings(archive).emotion;emotion.id='companionEmotionEnabled';
 wsEl(label,'span','记住情绪强度');emotion.onchange=()=>runUI(async()=>{await setCompanionArchiveSetting(c.id,'emotion',emotion.checked);await wsRender();});
 wsEl(controls,'p','关掉后保留已有分数，只是不再按情绪给记忆排序。重新打开即可继续使用。','help');
 wsButton(controls,'补算情绪强度',()=>openCompanionEmotionBackfill(c.id));
 const plan=emotionBackfillPlan(archive);wsEl(controls,'p',plan.days.length?'还有 '+plan.days.length+' 天没有情绪分数。':'已有日期均已打分；新日期会在整理时按开关处理。','help');
 const open=wsEl(host,'section',null,'section companion-open-items');open.dataset.archiveSection='open';wsEl(open,'h3','没做完的事');
 const opening=wsEl(open,'label',null,'check'),work=wsEl(opening,'input');work.type='checkbox';work.checked=companionSettings(archive).workOpening;work.id='companionWorkOpening';
 wsEl(opening,'span','开场也可以提工作上没做完的事');work.onchange=()=>runUI(async()=>{await setCompanionArchiveSetting(c.id,'workOpening',work.checked);await wsRender();});
 const rerender=async fn=>{await fn();await wsRender();};
 for(const [kind,title] of [['life','生活'],['work','工作']]){
  const section=wsEl(open,'section',null,'companion-open-group');wsEl(section,'h4',title);
  const records=archive.open.filter(item=>item.kind===kind&&item.status==='open').sort((a,b)=>safe(b.since).localeCompare(safe(a.since)));
  if(!records.length)wsEl(section,'p','没有待处理的'+title+'事项。','help');
  for(const item of records){
   const card=wsEl(section,'div',null,'companion-open-item');card.dataset.openId=item.id;
   wsEl(card,'p',item.text,'companion-open-text');
   wsEl(card,'small','提到于 '+item.since+' · 最近提到 '+item.lastSeen+' · 来源 '+item.source,'help');
   const actions=wsEl(card,'div',null,'actions');companionPinControl(actions,c,archive,'open:'+item.id);
   wsButton(actions,'已解决',()=>rerender(()=>setCompanionOpenStatus(c.id,item.id,'done')));
   wsButton(actions,'不用再提',()=>rerender(()=>setCompanionOpenStatus(c.id,item.id,'dropped')));
   wsButton(actions,kind==='life'?'改成工作':'改成生活',()=>rerender(()=>setCompanionOpenKind(c.id,item.id,kind==='life'?'work':'life')));
   if(item.source?.startsWith('day:'))wsButton(actions,'查看来源日期',()=>{
    const target=$('companion-date-'+item.source.slice(4));if(target){target.hidden=false;target.open=true;target.scrollIntoView({block:'center'});}
   });
  }
 }
 const ended=archive.open.filter(item=>item.status!=='open');
 if(ended.length){const history=wsEl(open,'details');wsEl(history,'summary','已解决 / 不再提醒（'+ended.length+'）');for(const item of ended)wsEl(history,'p',(item.status==='done'?'已解决':'不再提醒')+' · '+item.text+' · '+item.since,'help');}
 renderCompanionFeedbackArchive(host,c,archive,'corrections');renderCompanionFeedbackArchive(host,c,archive,'voice');
}
async function openCompanionEmotionBackfill(characterId) {
 const plan=emotionBackfillPlan(await getCompanionArchive(characterId));
 if(!plan.days.length){showToast('所有日期都已有事件情绪强度。');return;}
 if(!await siteConfirm('将补算 '+plan.days.length+' 天，分 '+plan.batches+' 批（每批最多 20 天）。只发送每天的摘要和事件要点，不发送原文。\n'+plan.estimateText+'\n可以中途停止，已完成的分数会保留。','补算情绪强度','开始补算'))return;
 const {dialog,body}=companionFeedbackDialog('补算情绪强度');dialog.dataset.emotionBackfill='true';
 const status=wsEl(body,'p','正在准备…');status.setAttribute('role','status');
 const progress=wsEl(body,'progress');progress.max=plan.days.length;progress.value=0;
 const actions=wsEl(body,'div',null,'actions'),stop=wsEl(actions,'button','停止补算'),retry=wsEl(actions,'button','重试未完成的批次'),done=wsEl(actions,'button','关闭');
 for(const button of [stop,retry,done])button.type='button';retry.hidden=done.hidden=true;
 let controller=null,stopped=false;
 const run=async()=>{
  controller=new AbortController();stopped=false;stop.hidden=false;stop.disabled=false;retry.hidden=done.hidden=true;status.textContent='正在补算…';
  try{
   await backfillCompanionEmotion(characterId,{signal:controller.signal,onProgress:info=>{
    progress.value=info.completed;progress.max=info.total;status.textContent='已完成 '+info.completed+' / '+info.total+' 天 · 第 '+info.batch+' / '+info.batches+' 批';
   }});
   status.textContent=stopped?'已停止，完成的分数已保留。':'情绪分数已补算完成。';
  }catch(error){
   status.textContent=controller.signal.aborted?'已停止，完成的分数已保留。':'本批未完成：'+API.redact(safe(error.message),keyFor())+'。已经完成的分数仍在。';
  }finally{
   stop.hidden=true;done.hidden=false;const remaining=emotionBackfillPlan(await getCompanionArchive(characterId));retry.hidden=!remaining.days.length;
  }
 };
 stop.onclick=()=>{stopped=true;controller?.abort();stop.disabled=true;status.textContent='正在停止，已完成的分数会保留…';};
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
 if(manual)return RoleEditorsC6.stageManual(manual.draft,manual.node,manual.archive,{type:'rules',kind,rules:valid,label:kind==='voice'?'语气特征':'修正规则'});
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
 const independent=()=>{if(draft){RoleEditorsC6.assertView(draft,host);RoleEditorsC6.assertIndependent(draft,[kind]);}};
 const data=companionFeedbackData(archive,kind),voice=kind==='voice',section=wsEl(host,'section',null,'section companion-feedback-section');
 section.dataset.archiveSection=kind;wsEl(section,'h3',voice?'语气样本 · 就是这个味儿':'修正记录 · Ta不会这么说');
 wsEl(section,'p',voice?'最多带上最近 4 条原文样本。工作对话的赞会保留标记，不用于语气样本或提炼。':'每次只带上最近 6 条原文；更早的记录可以提炼成规则。','help');
 const area=wsEl(wsEl(section,'label',voice?'语气特征（每行一条）':'修正规则（每行一条）','field'),'textarea');area.rows=4;area.value=data.rules.join('\n');area.setAttribute('aria-label',voice?'语气特征':'修正规则');
 wsEl(section,'p','最多 '+companionFeedbackLimits[kind].rules+' 条，每条最多 40 字。修改文字后点保存。','help');
 const actions=wsEl(section,'div',null,'actions');
 wsButton(actions,(draft?'暂存':'保存')+(voice?'语气特征':'修正规则'),async()=>{await saveCompanionFeedbackManualRules(c.id,kind,area.value.split('\n'),manual);if(draft)return;showToast('已保存。');await wsRender();});
 const distill=wsButton(actions,'提炼较早的'+(voice?'样本':'修正'),async()=>{independent();await offerCompanionFeedbackDistill(c.id,kind);await wsRender();});distill.disabled=data.raw.length<=companionFeedbackLimits[kind].raw;
 if(voice&&data.rules.some(rule=>!companionVoiceRules(data).includes(rule)))wsEl(section,'p','部分规则的来源已改成工作对话，已暂停用于语气提示。你可以手动改写这些规则，或把来源对话改回陪伴。','help');
 if(!data.raw.length)wsEl(section,'p','还没有原文记录。可以在陪伴回复的“…”菜单里添加。','help');
 for(const entry of [...data.raw].reverse()){
  const detail=wsEl(section,'details',null,'companion-feedback-entry');
  wsEl(detail,'summary',companionDate(entry.at)+' · '+companionFeedbackText(voice?entry.text:entry.quote,60)+(voice&&!companionVoiceEligible(entry,data)?' · 工作，仅记录':''));
  const original=wsEl(wsEl(detail,'label','原文','field'),'textarea');original.rows=3;original.value=voice?entry.text:entry.quote;original.maxLength=voice?800:600;original.setAttribute('aria-label',voice?'语气样本原文':'修正原句');
  let reason;if(!voice){reason=wsEl(wsEl(detail,'label','为什么 / Ta 会怎么说','field'),'textarea');reason.rows=2;reason.maxLength=2000;reason.value=entry.reason||'';reason.setAttribute('aria-label','修正原因');}
  wsEl(detail,'small','来源对话：'+entry.chatId+' · '+fmtWhen(entry.at),'help');
  const row=wsEl(detail,'div',null,'actions');
  wsButton(row,draft?'暂存原文修改':'保存原文修改',async()=>{
   const text=companionFeedbackText(original.value,voice?400:300);if(!text)throw appError('原文不能为空。');
   if(draft)return RoleEditorsC6.stageManual(draft,host,manual.archive,{type:'raw',kind,id:entry.id,chatId:entry.chatId,messageId:entry.messageId,text,reason:reason?.value,label:'原文 · '+entry.id});
   await changeCompanionArchive(c.id,a=>{const target=a[kind].raw.find(r=>r.id===entry.id);if(!target)return;if(voice)target.text=text;else{target.quote=text;target.reason=companionFeedbackText(reason.value,2000);delete target.bansReviewed;refreshCompanionBans(a.corrections);}target.editedAt=iso();});
   await refreshCompanionFeedback(c.id,{render:false});showToast('已保存原文修改。');await wsRender();
  });
  if(entry.messageId)wsButton(row,'查看来源',()=>openCompanionSource({chatId:entry.chatId,id:entry.messageId}));
  wsButton(row,'删除这条',async()=>{independent();await deleteCompanionFeedbackEntry(c.id,kind,'raw',entry);await wsRender();});
 }
 const history=wsEl(section,'details',null,'companion-feedback-history');wsEl(history,'summary','提炼前的原文历史（'+data.history.length+'）');
 if(!data.history.length)wsEl(history,'p','提炼后，原文和来源会保留在这里。','help');
 for(const entry of [...data.history].reverse()){
  const row=wsEl(history,'section',null,'companion-feedback-entry');wsEl(row,'blockquote',voice?entry.text:entry.quote);
  if(entry.reason)wsEl(row,'p',entry.reason);
  wsEl(row,'small',companionDate(entry.at)+' · 来源对话：'+entry.chatId+(entry.retracted?' · 已撤销标记':''),'help');
  const actions=wsEl(row,'div',null,'actions');if(entry.messageId)wsButton(actions,'查看来源',()=>openCompanionSource({chatId:entry.chatId,id:entry.messageId}));
  wsButton(actions,'删除历史原文',async()=>{independent();await deleteCompanionFeedbackEntry(c.id,kind,'history',entry);await wsRender();});
 }
}
/* End v0.21 feedback UI. */

/* v0.21: user-selected companion options. No per-turn state enters the fixed prefix. */
const companionKinds={companion:'陪伴',work:'工作',mixed:'混合'};
const companionOwnLifeChoices={
 unset:['完全不指定（默认，交给模型和人设）','',''],
 none:['不编：只说档案里有的事','你自己的日常只说档案和对话里已有的；没有的就不编，可以说“今天没什么特别的”。','For your own daily life, mention only what is already in the archives or conversation. Do not invent missing details; you can say “Nothing special today.”'],
 small:['只编小事','你可以有些不影响设定的小日常（吃了什么、看了什么、天气让你想到什么），但不编重大事件、新的人物或新的经历。','You may invent small everyday details that do not change your established identity, such as a meal, something you read, or a thought prompted by the weather. Do not invent major events, new people, or new life experiences.'],
 free:['自由发挥','你可以自由地过自己的日子，编出合理的经历和小事，但要和人设、档案保持一致，说过的就算数。','You may freely imagine plausible experiences and everyday details in your own life. Keep them consistent with your persona and archives, and honor what you have already said happened.']
};
const companionPromptFuture='打开提示词组装';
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
 wsEl(panel,'legend','角色自己的日常');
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
   saved('已保存');
  });
 }
 wsEl(panel,'p','当下的互动（比如你说我回来了，角色抱你一下）不受这里影响。','help');
}
function companionArchiveHasContent(archive){
 return !!(Object.keys(archive?.days||{}).length||Object.keys(archive?.topics||{}).length||safe(archive?.relationship?.text).trim());
}
async function renderCompanionPersonaNotice(parent,c,{chat=false}={}){
 const archive=await getCompanionArchive(c.id);
 if(!parent.isConnected)return;
 const info=SlothCloud.companionStatus(c.id);
 const pending=!companionArchiveHasContent(archive)&&info?.remotePending;
 if(!companionPersonaEmpty(c,archive)&&!pending)return;
 const box=wsEl(parent,'aside',null,'companion-persona-warning');
 box.dataset.personaWarning='';box.setAttribute('role','status');
 if(!pending||!SlothCloud.renderPendingCompanionNotice(box,c,()=>chat?renderCompanionChatNotice():wsRender()))
  wsEl(box,'p','这个角色还没有人设，陪伴时角色没有可参考的人设。可以从导入的对话生成人设草稿，或者手写几句。');
 wsButton(box,'生成人设草稿 / 手写',async()=>{
  await wsGo('character/'+encodeURIComponent(c.id)+'/card');
  const button=[...$('wsPage').querySelectorAll('button')].find(x=>x.textContent==='从记忆档案生成草稿');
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
   else companionTopicAttributes(topic);
  }
  for(const month of Object.values(archive.months||{}))if(!month.sources?.length||(month.sources||[]).some(date=>affected.has(date)))month.stale=true;
  if(archive.relationship)archive.relationship.stale=true;
  for(const proposal of archive.proposals||[])if(!proposal.sources?.length||(proposal.sources||[]).some(date=>affected.has(date)))proposal.stale=true;
 }
 return affected.size;
}
async function setCompanionChatKinds(ids,kind){
 if(!Object.hasOwn(companionKinds,kind))throw appError('请选择陪伴、工作或混合。');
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
 await refreshList();showToast('已设为'+companionKinds[kind]+'。');
 scheduleCompanionArchives();
}
function renderCompanionKindSelect(parent,chat,{settings=false,rowMenu=false}={}){
 if(!chat?.companion)return;
 const label=wsEl(parent,'label',settings?'对话标签':rowMenu?'分类':null,settings?'field':rowMenu?'field companion-kind-label':'companion-kind-label');
 const select=wsEl(label,'select');select.dataset.chatKind=chat.id;select.setAttribute('aria-label','对话标签：'+(chat.title||'当前对话'));
 for(const [key,text] of Object.entries(companionKinds))select.add(new Option(text,key));
 select.value=companionChatKind(chat);
 select.onchange=()=>runUI(async()=>{
  const value=select.value;
  await setCompanionChatKinds([chat.id],value);
  if(wsPage.startsWith('chat/'))renderAll();else await wsRender();
 });
 if(settings)wsEl(label,'small','工作内容只保留一行概要，不作为人设或语气样本；混合对话会压缩其中的工作内容。','help');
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
 const details=wsEl(parent,'details',null,'companion-batch');wsEl(details,'summary','批量设置对话标签');
 wsEl(details,'p','默认全部是“陪伴”。只有干活用的对话需要改成“工作”或“混合”，改了以后它不会拿来提炼人设和语气。','help');
 const body=wsEl(details,'div',null,'companion-batch-body'),selected=new Set();
 for(const chat of eligible){
  const label=wsEl(body,'label',null,'companion-choice'),box=wsEl(label,'input');box.type='checkbox';
  label.append(document.createTextNode((chat.title||'未命名对话')+' · '+companionKinds[companionChatKind(chat)]));
  box.onchange=()=>{if(box.checked)selected.add(chat.id);else selected.delete(chat.id);};
 }
 const actions=wsEl(body,'div',null,'actions');
 for(const [kind,text] of Object.entries(companionKinds))wsButton(actions,'所选设为'+text,async()=>{
  if(!selected.size)throw appError('先勾选要修改的对话。');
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
 input.setAttribute('aria-label','记住情绪强度（推荐）');
 const content=wsEl(label,'span');wsEl(content,'strong','记住情绪强度（推荐）');
 wsEl(content,'span','每件事会有一个 1–5 的分数：吵架、表白、难过的那件事会更容易被想起，平淡的日子慢慢变淡。整理时多花一点点费用。之后可以在角色页关掉。','help');
 input.onchange=()=>{archive.settings.emotion=input.checked;if(onChange)runUI(onChange);};
 return input;
}
function renderImportCompanionKinds(panel,job){
 const sources=companionImportSources(job);
 if(!sources.length)return;
 const section=wsEl(panel,'details',null,'companion-batch');wsEl(section,'summary','导入的对话 · 陪伴 / 工作 / 混合');
 const body=wsEl(section,'div',null,'companion-batch-body'),selected=new Set();
 for(const source of sources){
  const label=wsEl(body,'label',null,'companion-choice'),box=wsEl(label,'input');box.type='checkbox';
  label.append(document.createTextNode(source.title+' · '+companionKinds[companionChatKind(source)]));
  box.onchange=()=>{if(box.checked)selected.add(source.id);else selected.delete(source.id);};
 }
 const apply=async kind=>{
  if(!selected.size)throw appError('先勾选要修改的对话。');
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
  showToast('标签已保存。可按新标签重新生成人设草稿。');
 };
 const actions=wsEl(body,'div',null,'actions');
 for(const [kind,text] of Object.entries(companionKinds))wsButton(actions,'所选设为'+text,()=>apply(kind));
}
function renderCompanionPromptFuture(parent,c=currentCharacter,job=null){
 if(!job&&c?.mode!=='companion')return;
 const button=wsButton(parent,companionPromptFuture,async()=>{
  if(job){await applyCompanionImport(job);await openCompanionAssembly(job.id);}
  else await openCompanionAssembly(c.id);
 },'link companion-prompt-link');
 button.title=job?'保存已整理的角色与档案，并打开提示词组装':'';
}

