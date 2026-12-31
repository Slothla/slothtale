// A later message can complete or invalidate a card on an already mounted row.
function renderCardBlockButtons(list,chat){
 const cards=parseCardBlocks(chat.messages);
 const ids=new Set(cards.filter(card=>card.complete||card.conflict).flatMap(card=>card.messageIds));
 if(!ids.size&&!list.querySelector('.collect-card'))return;
 for(const row of list.querySelectorAll('.bubble-row[data-message-id]')){
  const bubble=row.querySelector(':scope > .bubble'),id=row.dataset.messageId;
  const button=bubble.querySelector(':scope > .collect-card');
  if(!ids.has(id)){button?.remove();continue;}
  if(!button)wsButton(bubble,t('收进角色库'),()=>openCardBlocks(id),'collect-card').disabled=settingsBusy();
 }
}

// A display name added for collection is separate from the author's APD.
const cardDisplaySeparator='\n<!-- 显示名结束，以下为 APD 原文 -->\n';

async function v2TextSections(c){
 const data=c.cardV2.data,sections=[];
 function add(key,text){
  if(typeof text==='string'&&text.trim())sections.push('=== '+key+' ===\n'+text);
 }
 for(const key of ['description','personality','scenario','first_mes'])add(key,data[key]);
 for(const [i,text] of (data.alternate_greetings||[]).entries())add('alternate_greetings '+(i+1),text);
 for(const key of ['mes_example','system_prompt','post_history_instructions','creator_notes','creator','character_version'])add(key,data[key]);
 if(Array.isArray(data.tags))add('tags',data.tags.join(', '));
 const book=data.character_book,rows=(c.lore||[]).filter(row=>row.worldBook);
 if(book){
  const token=await worldBookToken(book,'embedded');
  // Imported entries live in lore, including user edits and deletions.
  const imported=rows.some(row=>row.id.startsWith('world:'+token+':'))||(c.worldBookImports||[]).some(item=>item.token===token);
  if(!imported){
   for(const [key,entry] of worldBookRows(book)){
    if(typeof entry?.content==='string'&&entry.content.trim())rows.push({...worldBookFields(entry,key),tavernRaw:entry});
   }
  }
 }
 for(const [i,row] of rows.entries()){
  const secondary=row.tavernRaw?.secondary_keys??row.tavernRaw?.keysecondary??[];
  const keys=row.keys.concat(secondary).join(', ');
  add('character_book.entries '+(i+1),'条目名：'+row.title+'\n触发词：'+keys+'\n'+row.content);
 }
 return sections;
}

async function exportCardText(c){
 const name=(c.displayName||c.name).replace(/[\r\n]+/g,' ');
 const now=new Date(),date=[now.getFullYear(),now.getMonth()+1,now.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
 const od=c.od||roleOD(c);
 const versions=od?.fields.notes.match(/v\d{10}(?!\d)/g);
 const version=versions?.sort().at(-1)||'v'+date.replaceAll('-','')+'00';
 const lines=['# '+name+' · 整卡文本',
  '导出日期 '+date+'。只含当前生效内容，每个字段只出现一次，CARD_END 之前就是全部内容。不含原始来源、Base64、头像和图片、聊天记录、记忆、密钥或任何设置。',
  '','=== CARD_START '+version+' ==='];
 if(od){
  const fields=currentODFields({od,tracker:c.tracker}).sort((a,b)=>a.name.localeCompare(b.name));
  for(let {name:file,text} of fields){
   if(!text.trim())continue;
   if(file==='01_APD.txt'&&text.split(/\r?\n/,1)[0]!==name)text=name+cardDisplaySeparator+text;
   lines.push('=== '+file+' '+version+' ===',text,'=== end '+file+' ===');
  }
 }else lines.push(...await v2TextSections(c));
 lines.push('=== CARD_END '+version+' ===');
 const blob=new Blob([lines.join('\n').replace(/\r\n?/g,'\n')],{type:'text/markdown;charset=utf-8'});
 downloadBlob(blob,name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'')+'_'+version+'.md');
}

async function prepareCardBlock(card){
 const files=card.files.map(({name,text})=>{
  const prefix=card.name+cardDisplaySeparator;
  if(name==='01_APD.txt'&&text.startsWith(prefix))text=text.slice(prefix.length);
  return new File([text],name,{type:'text/plain'});
 });
 const entries=await ODImport.readFiles(files);
 // Protocol filenames take precedence over any OD-style title in the text.
 const mapping=Object.fromEntries(entries.map(e=>[e.id,cardBlockMapping(e.name)]));
 const source=entries.find(e=>e.name==='07_State_Tracker.txt');
 const warnings=[];
 let tracker=null;
 if(source){
  try{
   const parsed=ODTracker.parse(source.text);
   tracker={definition:parsed.definition,enabled:true,revision:uid()};
   if(parsed.ignoredText)warnings.push(t('已忽略追踪器 JSON 以外的文字。'));
   warnings.push(...parsed.warnings);
  }catch(error){
   mapping[source.id]={type:'ignore'};
   warnings.push(t('将跳过追踪器，保留原始文件。{message}',{message:error.message}));
  }
 }
 const draft=ODImport.prepare(entries,mapping,{name:card.name});
 draft.warnings.push(...warnings);
 return {draft,tracker};
}

function openCardBlocks(messageId){
 if(!idle())return;
 const messages=currentChat.messages;
 const cards=parseCardBlocks(messages,messageId).reverse();
 function title(c){
  const start=messages.findIndex(m=>m.id===c.messageIds[0])+1;
  return t('第 {n} 条消息起 · {name} · {version}',{n:roleNumber(start),name:c.name||t('未命名'),version:c.version});
 }
 const complete=cards.filter(c=>c.complete),initial=complete.findIndex(c=>c.messageIds.includes(messageId));
 const {dialog,body}=companionFeedbackDialog(t('收进角色库'));
 dialog.classList.add('card-blocks');
 const select=initial<0?null:tavernSelectV025(body,t('选择整卡'),String(initial),complete.map((c,i)=>[i,title(c)]));
 for(const c of cards.filter(c=>!c.complete)){
  const issue=c.conflict?t('文件冲突，不能收'):t('没交付完，不能收');
  const retry=t('。请让助手重新整卡交付。');
  wsEl(body,'p',t('{title}　{reason}（{problems}）{retry}',{title:title(c),reason:issue,problems:tList(c.problems),retry:c.conflict?retry:''}),'help');
 }
 if(!select){wsButton(body,t('关闭'),()=>dialog.close());dialog.showModal();return;}
 const preview=wsEl(body,'div',null,'card-files');
 const notice=wsEl(body,'div',null,'card-notice');
 notice.setAttribute('role','status');
 const name=tavernFieldV025(body,t('角色名'),'');
 const mode=tavernSelectV025(body,t('收录方式'),'new',[['new',t('新建角色（RP）')],['update',t('更新已有角色')]]);
 const eligible=c=>c&&!c.roleArchived&&c.mode!=='companion'&&c.mode!=='plain';
 const targets=characters.filter(eligible).map(c=>[c.id,(c.displayName||c.name)+' · '+roleOriginV028(c).label+' · '+c.id.slice(-6)]);
 const target=tavernSelectV025(body,t('要更新的 RP 角色'),'',[['',targets.length?t('请选择角色'):t('暂无可更新的 RP 角色')],...targets]);
 const actions=wsEl(body,'div',null,'actions');
 wsButton(actions,t('取消'),()=>dialog.close());
 const submit=wsButton(actions,t('确认收录'),async()=>{
  if(!idle()||submit.disabled)return;
  const {draft,tracker}=prepared;
  draft.name=draft.od.header.name=name.value.trim();
  const role=characterFromOD(draft,tracker);
  const note='从对话收录 '+complete[select.selectedIndex].version;
  const id=mode.value==='update'?target.value:'';
  dialog.close();
  if(id){
   const prev=await db.getCharacter(id);
   if(!eligible(prev))throw appError(t('所选角色已不可用，请重新选择 RP 角色。'));
   await updateImportedRole(prev,role,note);
  }else{
   Object.assign(role,{mode:'rp',sourceId:null,cardVersion:1,versionSource:RoleSource.imported});
   await saveNewImportedRole(role,note);
   diceAnalyze(role);
  }
 },'primary');
 let prepared=null;
 function validate(){
  const update=mode.value==='update';
  target.parentElement.hidden=!update;
  submit.disabled=!prepared||!!prepared.draft.conflicts.length||!name.value.trim()||(update&&!target.value);
  const actionLabel=update?t('确认更新'):t('确认收录');
  submit.textContent=actionLabel;
 }
 async function choose(){
  const card=complete[select.selectedIndex];
  prepared=null;name.value=card.name;target.value='';mode.value='new';validate();
  preview.replaceChildren();notice.textContent='';
  for(const file of card.files){
   const details=wsEl(preview,'details');
   const summary=wsEl(details,'summary',file.name);
   wsEl(summary,'span',t('{n} 字',{n:roleNumber(chars(file.text))}));
   wsEl(details,'pre',file.text);
  }
  try{
   const result=await prepareCardBlock(card);
   if(card!==complete[select.selectedIndex])return;
   prepared=result;
   const {warnings,conflicts}=result.draft;
   notice.textContent=[...warnings,...conflicts.map(c=>c.message)].join('\n');
   validate();
  }catch(error){
   if(card===complete[select.selectedIndex])notice.textContent=error.message;
  }
 }
 select.onchange=choose;mode.onchange=target.onchange=name.oninput=validate;
 void choose();dialog.showModal();
}
