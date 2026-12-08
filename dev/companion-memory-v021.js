/* v0.21 · Weighted companion memory. No RP prompt or fixed prefix is changed here. */
const COMPANION_OPENING_HOURS = 6;
const COMPANION_PIN_LIMIT = 30;
const companionMemoryTurns = new WeakMap();
const companionEmotionJobs = new Map();
const COMPANION_EMOTION_GUIDE = {
 zh:'情绪强度：1 平淡日常；2 有点情绪；3 明显的开心、低落或争执；4 很重要的一天（和好、坦白、坏消息）；5 关系转折点。只看这一天里两人之间发生了什么，不按话题敏感程度打分。',
 en:'Emotional intensity: 1 ordinary routine; 2 some emotion; 3 clear happiness, sadness or disagreement; 4 an important day (reconciliation, confession or bad news); 5 a turning point in the relationship. Score only what happened between these two people that day, never how sensitive the topic is.'
};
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
 const score=item.emotion??archive?.days?.[item.source?.slice(4)||companionItemDate(item,archive)]?.emotion;
 return Number.isInteger(score)&&score>=1&&score<=5?score:3;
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
function expireCompanionOpen(archive,today) {
 let changed=false;
 for(const item of archive.open||[])if(item.status==='open'&&!companionOpenPinned(item,archive)&&
  companionAge(item.lastSeen||item.since,today)>(item.kind==='work'?5:21)) {
  item.status='dropped';changed=true;
 }
 return changed;
}
function companionOpenText(text) {
 return safe(text).normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
}
function sameCompanionOpen(left,right) {
 const a=companionOpenText(left),b=companionOpenText(right);
 if(a===b)return true;
 if(Math.min(a.length,b.length)<5)return false;
 if((a.includes(b)||b.includes(a))&&Math.min(a.length,b.length)/Math.max(a.length,b.length)>=.7)return true;
 const pairs=text=>new Set(Array.from(text).slice(1).map((_,i)=>Array.from(text).slice(i,i+2).join('')));
 const x=pairs(a),y=pairs(b),shared=[...x].filter(k=>y.has(k)).length;
 return 2*shared/(x.size+y.size)>=.85;
}
function mergeCompanionOpen(archive,updates,date,kind='life') {
 normalizeCompanionArchive(archive);
 for(const row of (Array.isArray(updates)?updates:[]).slice(0,40)) {
  if(!row||typeof row!=='object')continue;
  if(typeof row.close==='string') {
   const prior=archive.open.find(item=>item.id===row.close);
   if(prior?.status==='open'){prior.status='done';prior.lastSeen=date;}
   continue;
  }
  const text=Array.from(safe(row.text).replace(/\s+/gu,' ').trim()).slice(0,200).join('');
  if(!text)continue;
  const prior=archive.open.find(item=>item.status==='open'&&((row.id&&item.id===row.id)||sameCompanionOpen(item.text,text)));
  if(prior){prior.lastSeen=date;continue;}
  archive.open.push({id:uid(),text,kind:row.kind==='work'?'work':row.kind==='life'?'life':kind,
   since:date,lastSeen:date,shown:0,status:'open',source:'day:'+date});
 }
}
function companionElapsedHours(chat,now=new Date()) {
 const history=[...(chat.companion?.tail||[]),...chat.messages];
 const previous=history.at(-1)?.role==='user'?history.at(-2):history.at(-1);
 const then=Date.parse(previous?.createdAt);
 return Number.isFinite(then)?Math.max(0,(now.getTime()-then)/3600000):0;
}
function companionOpeningCandidates(chat,archive,now=new Date()) {
 if(!chat.companion||companionElapsedHours(chat,now)<COMPANION_OPENING_HOURS)return [];
 const today=companionDate(now),prefs=companionSettings(archive);
 return (archive.open||[]).filter(item=>item.status==='open'&&
  (companionOpenPinned(item,archive)||companionAge(item.lastSeen||item.since,today)<=(item.kind==='work'?5:21))&&
  (item.kind==='work'?prefs.workOpening&&item.shown<1:item.shown<3))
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
  if(!/^(day|topic|open):.+/u.test(key))throw appError('这条记忆无法钉住。');
  if(archive.pins.length>=COMPANION_PIN_LIMIT)throw appError('最多钉住 30 条，请先取消几个。');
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
 const open=(archive?.open||[]).filter(row=>row.status==='open'&&!opening.has(row.id)&&
  (row.kind!=='work'||row.shown<1)&&
  (companionOpenPinned(row,archive)||companionAge(row.lastSeen||row.since,today)<=(row.kind==='work'?5:21)))
  .map(row=>({id:'open:'+row.id,kind:'没做完的事',title:row.text,
   text:row.text+(row.kind==='work'?'（工作，背景）':'')+' · '+row.since,
   preview:row.text+(row.kind==='work'?'（工作，背景）':''),keys:[row.text,...row.text.match(/[\p{L}\p{N}]{2,}/gu)||[]],
   since:row.since,source:row.source}));
 const entries=[...days,...topics,...open];
 entries.sort((a,b)=>{
  const wa=memoryWeight(a,archive,today),wb=memoryWeight(b,archive,today);
  return wa===wb?0:wa>wb?-1:1;
 });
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
async function prepareCompanionMemory(chat) {
 let archive=await getCompanionArchive(chat.characterId);
 const today=companionDate(new Date());
 if(expireCompanionOpen(archive,today)) {
  await changeCompanionArchive(chat.characterId,a=>expireCompanionOpen(a,today));
  archive=await getCompanionArchive(chat.characterId);
 }
 companionReferences.set(chat,archive);
 const userId=chat.messages.findLast(row=>row.role==='user')?.id||'',previous=companionMemoryTurn(chat);
 const sameTurn=previous&&previous.userId===userId&&previous.chatId===chat.id;
 const opening=sameTurn?previous.opening.filter(row=>row.kind!=='work'&&archive.open.some(item=>item.id===row.id&&item.status==='open')):
  companionOpeningCandidates(chat,archive);
 companionMemoryTurns.set(chat,{chatId:chat.id,userId,opening,sent:sameTurn?previous.sent:false});
 // Reroll reuses retrieval, but a work reminder already sent must not reappear.
 const packed=librarianResults.get(chat);
 if(packed?.selected?.some(item=>item.id.startsWith('open:'))) {
  const ids=new Set(packed.selected.map(item=>item.id));
  const catalog=catalogFor(chat,archive,currentCharacter);
  librarianResults.set(chat,librarianPack(catalog.filter(item=>ids.has(item.id)),referenceSettings(currentCharacter).budget));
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
 if(!chat.companion)return messages;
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
   for(const row of a.open)if(shown.has(row.id)&&(row.kind==='work'||opened.includes(row.id)))row.shown=Math.min(row.kind==='work'?1:3,(Number(row.shown)||0)+1);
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
function emotionBackfillPlan(archive) {
 const days=Object.values(archive.days||{}).filter(row=>safe(row.summary).trim()&&!Number.isInteger(row.emotion)).map(row=>row.date).sort();
 const batches=Math.ceil(days.length/20),model=auxProfile().model,rate=typeof importRatePerMillion==='undefined'?null:importRatePerMillion[model];
 const input=days.reduce((sum,date)=>sum+chars(archive.days[date].summary),0)*.9+batches*450;
 const output=days.length*60;
 const amount=rate?(input*rate[0]+output*rate[1])/1000000:null;
 return {days,batches,model,estimateText:amount===null?'无法估算，按 token 计费':'参考费用约 US$'+amount.toFixed(4)+'（按当前辅助模型参考价格估算，实际按 token 计费）'};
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
   const dates=plan.days.slice(offset,offset+20),rows=dates.map(date=>({date,summary:archive.days[date].summary}));
   const result=await companionAsk('EMOTION',COMPANION_EMOTION_GUIDE.zh+'\n'+COMPANION_EMOTION_GUIDE.en+
    ' Return {days:[{date,score,note}]}, one score for every supplied date; note is at most 20 characters. Use only the daily summaries.',{days:rows},signal,2000);
   check();
   const entries=Array.isArray(result?.days)?result.days:Object.entries(result?.days||result?.scores||result||{}).map(([date,value])=>
    typeof value==='object'?{date,...value}:{date,score:value});
   const scores=new Map(entries.filter(row=>dates.includes(row.date)).map(row=>[row.date,companionEmotionResult(row)]));
   if(dates.some(date=>!scores.get(date)?.emotion))throw appError('第 '+(batch+1)+' 批情绪分数不完整。已完成的批次已保留，可再次点击补算重试。');
   await changeCompanionArchive(id,a=>{
    for(const date of dates)if(a.days[date]&&a.days[date].summary===archive.days[date].summary&&!Number.isInteger(a.days[date].emotion))Object.assign(a.days[date],scores.get(date));
   });
   completed+=dates.length;batch++;progress();
  }
  return {completed,total:plan.days.length,batches:plan.batches};
 })();
 companionEmotionJobs.set(id,job);
 try{return await job;}finally{companionEmotionJobs.delete(id);}
}
