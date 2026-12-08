/* v0.21 · Archive controls; all writes go through changeCompanionArchive. */
function companionPinControl(parent,c,archive,key) {
 const pinned=archive.pins?.includes(key);
 const button=wsButton(parent,pinned?'⭐ 已钉住':'☆ 钉住',async()=>{await toggleCompanionPin(c.id,key);await wsRender();},'companion-pin');
 button.setAttribute('aria-pressed',String(!!pinned));button.setAttribute('aria-label',(pinned?'取消钉住 ':'钉住 ')+key);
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
 wsEl(label,'span','记住情绪的轻重');emotion.onchange=()=>runUI(async()=>{await setCompanionArchiveSetting(c.id,'emotion',emotion.checked);await wsRender();});
 wsEl(controls,'p','关掉后保留已有分数，只是不再按情绪给记忆排序。重新打开即可继续使用。','help');
 wsButton(controls,'补算情绪分数',()=>openCompanionEmotionBackfill(c.id));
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
 if(!plan.days.length){showToast('所有日期都已有情绪分数。');return;}
 if(!await siteConfirm('将补算 '+plan.days.length+' 天，分 '+plan.batches+' 批（每批最多 20 天）。只发送每天的摘要，不发送原文。\n'+plan.estimateText+'\n可以中途停止，已完成的分数会保留。','补算情绪分数','开始补算'))return;
 const {dialog,body}=companionFeedbackDialog('补算情绪分数');dialog.dataset.emotionBackfill='true';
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
async function saveCompanionFeedbackManualRules(characterId,kind,rules) {
 const valid=validateCompanionFeedbackRules(rules,kind);
 await changeCompanionArchive(characterId,archive=>{
  const data=archive[kind]=companionFeedbackData(archive,kind),previous=data.rules;
  if(kind==='voice')data.ruleSources=Object.fromEntries(valid.map(rule=>[rule,previous.includes(rule)?data.ruleSources?.[rule]||[]:[]]));
  data.rules=valid;
 });await refreshCompanionFeedback(characterId,{render:false});
}
async function deleteCompanionFeedbackEntry(characterId,kind,bucket,entry) {
 const source=await db.getChat(entry.chatId),edited=source?clone(source):null,target=edited?.messages.find(row=>row.id===entry.messageId);
 await changeCompanionArchive(characterId,archive=>{
  const data=archive[kind]=companionFeedbackData(archive,kind);data[bucket]=data[bucket].filter(row=>row.id!==entry.id);
  if(target){const mark=companionFeedbackKind(edited,target,archive);if(mark)target.companionFeedback=mark;else delete target.companionFeedback;}
 },edited||undefined);
 if(edited&&typeof mzNoteChatSave==='function')mzNoteChatSave(edited.id);
 await refreshCompanionFeedback(characterId,{render:false});
}
function renderCompanionFeedbackArchive(host,c,archive,kind) {
 const data=companionFeedbackData(archive,kind),voice=kind==='voice',section=wsEl(host,'section',null,'section companion-feedback-section');
 section.dataset.archiveSection=kind;wsEl(section,'h3',voice?'语气样本 · 就是这个味儿':'修正记录 · 他不会这么说');
 wsEl(section,'p',voice?'最多带上最近 4 条原文样本。工作对话的赞会保留标记，不用于语气样本或提炼。':'每次只带上最近 6 条原文；更早的记录可以提炼成规则。','help');
 const area=wsEl(wsEl(section,'label',voice?'语气特征（每行一条）':'修正规则（每行一条）','field'),'textarea');area.rows=4;area.value=data.rules.join('\n');area.setAttribute('aria-label',voice?'语气特征':'修正规则');
 wsEl(section,'p','最多 '+companionFeedbackLimits[kind].rules+' 条，每条最多 40 字。修改文字后点保存。','help');
 const actions=wsEl(section,'div',null,'actions');
 wsButton(actions,'保存'+(voice?'语气特征':'修正规则'),async()=>{await saveCompanionFeedbackManualRules(c.id,kind,area.value.split('\n'));showToast('已保存。');await wsRender();});
 const distill=wsButton(actions,'提炼较早的'+(voice?'样本':'修正'),async()=>{await offerCompanionFeedbackDistill(c.id,kind);await wsRender();});distill.disabled=data.raw.length<=companionFeedbackLimits[kind].raw;
 if(voice&&data.rules.some(rule=>!companionVoiceRules(data).includes(rule)))wsEl(section,'p','部分规则的来源已改成工作对话，已暂停用于语气提示。你可以手动改写这些规则，或把来源对话改回陪伴。','help');
 if(!data.raw.length)wsEl(section,'p','还没有原文记录。可以在陪伴回复的“…”菜单里添加。','help');
 for(const entry of [...data.raw].reverse()){
  const detail=wsEl(section,'details',null,'companion-feedback-entry');
  wsEl(detail,'summary',companionDate(entry.at)+' · '+companionFeedbackText(voice?entry.text:entry.quote,60)+(voice&&!companionVoiceEligible(entry,data)?' · 工作，仅记录':''));
  const original=wsEl(wsEl(detail,'label','原文','field'),'textarea');original.rows=3;original.value=voice?entry.text:entry.quote;original.maxLength=voice?800:600;original.setAttribute('aria-label',voice?'语气样本原文':'修正原句');
  let reason;if(!voice){reason=wsEl(wsEl(detail,'label','为什么 / 他会怎么说','field'),'textarea');reason.rows=2;reason.maxLength=2000;reason.value=entry.reason||'';reason.setAttribute('aria-label','修正原因');}
  wsEl(detail,'small','来源对话：'+entry.chatId+' · '+fmtWhen(entry.at),'help');
  const row=wsEl(detail,'div',null,'actions');
  wsButton(row,'保存原文修改',async()=>{
   const text=companionFeedbackText(original.value,voice?400:300);if(!text)throw appError('原文不能为空。');
   await changeCompanionArchive(c.id,a=>{const target=a[kind].raw.find(r=>r.id===entry.id);if(!target)return;if(voice)target.text=text;else{target.quote=text;target.reason=companionFeedbackText(reason.value,2000);}target.editedAt=iso();});
   await refreshCompanionFeedback(c.id,{render:false});showToast('已保存原文修改。');await wsRender();
  });
  if(entry.messageId)wsButton(row,'查看来源',()=>openCompanionSource({chatId:entry.chatId,id:entry.messageId}));
  wsButton(row,'删除这条',async()=>{await deleteCompanionFeedbackEntry(c.id,kind,'raw',entry);await wsRender();});
 }
 const history=wsEl(section,'details',null,'companion-feedback-history');wsEl(history,'summary','提炼前的原文历史（'+data.history.length+'）');
 if(!data.history.length)wsEl(history,'p','提炼后，原文和来源会保留在这里。','help');
 for(const entry of [...data.history].reverse()){
  const row=wsEl(history,'section',null,'companion-feedback-entry');wsEl(row,'blockquote',voice?entry.text:entry.quote);
  if(entry.reason)wsEl(row,'p',entry.reason);
  wsEl(row,'small',companionDate(entry.at)+' · 来源对话：'+entry.chatId+(entry.retracted?' · 已撤销标记':''),'help');
  const actions=wsEl(row,'div',null,'actions');if(entry.messageId)wsButton(actions,'查看来源',()=>openCompanionSource({chatId:entry.chatId,id:entry.messageId}));
  wsButton(actions,'删除历史原文',async()=>{await deleteCompanionFeedbackEntry(c.id,kind,'history',entry);await wsRender();});
 }
}
/* End v0.21 feedback UI. */
