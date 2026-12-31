// Keep the chat material in the open panel. A draft can only refer back to the local conversation.
async function workshopConversation(d,ref){
 const chat=await db.getChat(ref.id);
 const messages=workshopChatMessages(chat,d.roleId,d.name);
 if(!messages.length)return null;
 const digest=quickWorkshopHash(JSON.stringify(messages.map(m=>[chat.messages[m.messageIndex-1].id,m])));
 if(ref.digest&&ref.digest!==digest)return null;
 return {chat,messages,ref:{id:ref.id,limit:ref.limit,digest}};
}

function workshopChatChanged(){
 return t('这段对话已被修改、删除或不可用，请重新选择。');
}

async function workshopJump(ui,issue){
 const d=ui.draft,source=await workshopConversation(d,d.reviewChat);
 if(!source)return ui.tell(workshopChatChanged());
 const {chat}=source,id=chat.messages[issue.messageIndex-1].id;
 ui.leave();
 await openCompanionSource({chatId:chat.id,id});
 if(currentChat?.id!==chat.id)return;
 const row=$('chatContent').querySelector('[data-message-id="'+CSS.escape(id)+'"]');
 if(!row)return;
 requestAnimationFrame(()=>{
  row.scrollIntoView({block:'center',behavior:'instant'});
  row.animate([{outline:'3px solid var(--accent)'},{outline:'3px solid transparent'}],{duration:2200});
 });
}

// Preview and dispatch both use audit.inputFor. Trim whole messages, newest end fixed.
function workshopReviewPlan(engine,d,rows,intentional,source,route){
 const {audit,project,templates,tasks}=engine,p=project.create(d.model);
 WorkshopCreation.create({...engine,audit}).start(p,{entry:'review',roleMode:d.mode});
 const spec=tasks[source?templates.taskIds.chatAudit:templates.taskIds.audit];
 const options={intentional};
 if(source)options.messages=[];
 const input=audit.inputFor(p,p.versions[0],rows,[],options);
 if(!source)return {p,input,options};
 const {messages,ref}=source;
 const output=API.buildRequest({kind:'workshop',profile:route,messages:[{role:'user',content:'…'}],maxTokens:spec.maxTokens}).budgetInfo.total;
 const budget=(API.modelContextLength(route)||65536)-output-512;
 const fits=count=>{
  const body=JSON.stringify({...input,messages:messages.slice(messages.length-count)});
  if(new TextEncoder().encode(spec.instruction+body).length>spec.inputBytes)return false;
  const envelope=[{role:'system',content:spec.instruction},{role:'user',content:body}];
  return CacheLayoutV029.tokens(CacheLayoutV029.serialize(envelope))<=budget;
 };
 const requested=Math.min(ref.limit||messages.length,messages.length);
 let low=0,high=requested;
 while(low<high){
  const mid=Math.ceil((low+high)/2);
  if(fits(mid))low=mid;else high=mid-1;
 }
 input.messages=options.messages=messages.slice(messages.length-low);
 const range={...ref,first:input.messages[0]?.messageIndex||0,last:input.messages.at(-1)?.messageIndex||0};
 return {p,input,options,range,trimmed:requested-low};
}

async function workshopChatPicker(ui,page,render){
 const {draft:d}=ui;
 const pick=wsEl(page,'div',null,'wk-bar');
 const label=wsEl(pick,'label',t('附上一段对话'),'wk-stack'),select=wsEl(label,'select');
 select.add(new Option(t('只检查卡文'),''));
 const rangeLabel=wsEl(pick,'label',t('消息范围'),'wk-stack'),range=wsEl(rangeLabel,'select');
 for(const n of [10,30,60,0])range.add(new Option(n?t('最近 {n} 条',{n:workshopNumber(n)}):t('全部'),String(n)));
 const preview=wsEl(page,'div',null,'wk-stack');
 const groups=new Set(characters.filter(c=>c.mode==='group'&&!c.roleArchived&&
  c.group.members.some(m=>m.roleId===d.roleId)).map(c=>c.id));
 const list=await db.listChats();
 if(!pick.isConnected)return;
 for(const row of list){
  if(row.plain||!(row.group?groups.has(row.characterId):row.characterId===d.roleId))continue;
  const title=row.group?t('群聊 · {title}',{title:row.title}):row.title;
  select.add(new Option(title,row.id));
 }
 select.value=d.selection?.id||'';
 range.value=String(d.selection?.limit??30);
 let generation=0;
 async function show(ref){
  const job=++generation;
  rangeLabel.hidden=!ref;
  preview.replaceChildren();
  const source=ref&&await workshopConversation(d,ref);
  if(!pick.isConnected||job!==generation)return;
  if(ref&&!source){
   wsEl(preview,'p',workshopChatChanged(),'wk-warning');
   ui.button(preview,t('重新选择对话'),()=>{select.value='';show(null);});
   return;
  }
  d.selection=source?.ref||null;
  render(preview,source);
  ui.save();
 }
 select.onchange=range.onchange=()=>show(select.value?{id:select.value,limit:Number(range.value)}:null)
  .catch(()=>ui.tell(workshopChatChanged()));
 await show(d.selection);
}

function workshopChatSummary(parent,plan,d,model){
 const {range,trimmed,input:{messages}}=plan;
 if(!messages.some(m=>m.target)){
  wsEl(parent,'p',t('当前范围内没有可检查的角色回复，请调整范围或模型上下文。'),'wk-warning');
  return false;
 }
 wsEl(parent,'p',t('会发送这段对话的第 {a}–{b} 条消息（约 {n} 字）和卡文，给主模型 {model}。',{
  a:workshopNumber(range.first),b:workshopNumber(range.last),n:workshopNumber(messages.reduce((n,m)=>n+m.text.length,0)),model}));
 if(trimmed)wsEl(parent,'small',t('受请求预算限制，已从最早的消息起去掉 {n} 条。',{n:workshopNumber(trimmed)}));
 wsEl(parent,'small',t('只检查「{name}」的回复。保留正文和隐藏注释，不发送思考、未送达或已删除的消息、记忆档案和附件。',{name:d.name}));
 const preview=wsEl(parent,'details');
 wsEl(preview,'summary',t('预览将发送的对话 · {n} 条',{n:workshopNumber(messages.length)}));
 for(const m of messages){
  const speaker=m.speaker==='玩家'&&!m.target?t('玩家'):m.speaker;
  workshopText(preview,workshopNumber(m.messageIndex)+' · '+speaker,m.text);
 }
 return true;
}
