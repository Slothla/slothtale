const companionObservationRule=' 写成带场合的观察（例如“最近几次……时”），不要写“从不”“永远”或“就是这种人”等绝对定性；确实每次如此时，限于“目前记录里每次都……”。尽量写明有依据的日期或修正记录编号，禁止编造。 Express observations in context (“on the recent occasions when…”), avoid absolute judgments (“never”, “always”, “that kind of person”), and qualify consistent observations as limited to the records so far. Cite dates or correction IDs when available. Do not invent evidence.';
const companionConflictRequest=' Also return conflicts:[{old,new,dates:["YYYY-MM-DD"]}] for genuinely contradictory observations, with exact old and new excerpts and source dates when known. Leave the array empty if none.';
function reviewAbsoluteWording(parent,text) {
 const notice=wsEl(parent,'p','','review-absolute warning');
 const update=value=>{
  const hits=[...new Set(safe(value).match(/从不|永远|就是这种人|\bnever\b|\balways\b|that kind of person|will forever/gi)||[])];
  notice.hidden=!hits.length;
  notice.textContent=hits.length?'请核对绝对化措辞：'+hits.join('、')+'。可以改成有时间、场合和依据的观察。':'';
 };
 if(typeof text==='string')update(text);
 else{update(text.value);text.addEventListener('input',()=>update(text.value));}
}
function normalizeObservationConflicts(raw) {
 if(!Array.isArray(raw))return [];
 return raw.slice(0,20).flatMap(row=>{
  const old=safe(row?.old).trim().slice(0,800),fresh=safe(row?.new).trim().slice(0,800);
  const dates=(Array.isArray(row?.dates)?row.dates:[]).filter(date=>typeof date==='string'&&/^\d{4}(?:-\d\d(?:-\d\d)?)?$/.test(date)).slice(0,2);
  return old&&fresh&&old!==fresh?[{old,new:fresh,dates}]:[];
 });
}
function resolveObservationConflicts(text,rows,choices,language='zh') {
 let value=safe(text);
 for(const [index,row] of rows.entries()){
  const choice=choices[index],oldDate=row.dates[0],newDate=row.dates[1];
  const dated=(content,date)=>date?content+'（'+date+'）':content;
  const combined=language==='en'?'Earlier: '+dated(row.old,oldDate)+'; more recently: '+dated(row.new,newDate)+'.':
   '以前：'+dated(row.old,oldDate)+'；最近：'+dated(row.new,newDate)+'。';
  const keep=choice==='old'?row.old:choice==='new'?row.new:combined;
  const at=value.indexOf(row.new);
  if(at>=0){
   const before=value.slice(0,at).replace(row.old,''),after=value.slice(at+row.new.length).replace(row.old,'');
   value=before+keep+after;
  }else if(value.includes(row.old))value=value.replace(row.old,keep);
  else if(!value.includes(keep))value=[value,keep].filter(Boolean).join('\n\n');
 }
 return value.trim();
}
function renderObservationConflicts(parent,raw,read,language='zh') {
 const rows=normalizeObservationConflicts(raw);
 if(!rows.length)return (value=read())=>value;
 const box=wsEl(parent,'section',null,'observation-conflicts section');
 wsEl(box,'h4','前后不一致的地方');
 const choices=rows.map(()=> 'both');
 const preview=wsEl(box,'p','','help');
 const previewText=()=>{preview.textContent=resolveObservationConflicts('',rows,choices,language);};
 for(const [i,row] of rows.entries()){
  const body=wsEl(box,'div',null,'observation-conflict');
  wsEl(body,'p',row.old+' → '+row.new+(row.dates.length?' · '+row.dates.join(' / '):''));
  const select=wsEl(wsEl(body,'label','处理第 '+(i+1)+' 处','field'),'select');
  for(const [id,title] of [['both','两者都留'],['new','用新的'],['old','用旧的']])select.add(new Option(title,id));
  select.onchange=()=>{choices[i]=select.value;previewText();};
 }
 previewText();
 return (value=read())=>resolveObservationConflicts(value,rows,choices,language);
}
