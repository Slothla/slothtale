// The workspace owns navigation and the conversation list. The chat pane stays mounted.
function wsConversationPath(chat,plain=chat.plain){
 if(!plain)return 'chat/'+encodeURIComponent(chat.id);
 return 'assistant/'+encodeURIComponent(chat.characterId)+'/'+(isDraft(chat)?'new':encodeURIComponent(chat.id));
}
function assistantRoles(){return characters.filter(c=>c.mode==='plain'&&!c.roleArchived);}
async function openAssistant(roleId,chatId,seq=wsRendering){
 const roles=assistantRoles(),last=parkedDraft?.plain?parkedDraft:currentChat;
 const role=roles.find(c=>c.id===(roleId||last?.characterId))||roles[0]||await createPlainRole('AI助手',newPlainInstruction);
 const rows=await db.listChats({characterId:role.id});
 if(seq!==wsRendering)return;
 const draft=[parkedDraft,currentChat].find(c=>isDraft(c)&&c.characterId===role.id);
 const selected=chatId==='new'?null:rows.find(row=>row.id===(chatId||last?.id))||rows[0];
 if(draft&&(!chatId||chatId==='new')){
  changeComposer(currentChat,draft);currentChat=draft;parkedDraft=null;currentCharacter=role;
  await loadPlainMemory(draft);
  wsChatSelected();renderAll();growBox();
 }else if(selected)await selectChat(selected.id,{resumeDice:false});
 else await wsNewChat(role.id);
}
function showAssistantDrawer(open){
 const panel=$('assistantPanel');
 if(open&&!isMobile()){$('assistantSearch').focus();return;}
 panel.classList.toggle('drawer-open',open);
 $('assistantShade').hidden=!open;
 $('assistantToggle').setAttribute('aria-expanded',String(open));
 if(open&&isMobile())$('assistantClose').focus();
}
function mountAssistant(){
 const main=$('wsPage').parentElement,panel=wsEl($('app'),'aside');
 panel.id='assistantPanel';panel.setAttribute('aria-label',t('AI助手'));
 main.before(panel);
 const shade=wsEl($('app'),'div');shade.id='assistantShade';shade.hidden=true;
 shade.onclick=()=>showAssistantDrawer(false);
 const toggle=wsButton($('wsChatBack').parentElement,'☰',()=>showAssistantDrawer(true),'quiet');
 toggle.id='assistantToggle';toggle.setAttribute('aria-label',t('打开助手对话列表'));
 toggle.setAttribute('aria-controls',panel.id);$('wsChatBack').before(toggle);
 const welcome=wsEl(main,'h2',t('今天想聊点什么？'));
 welcome.id='assistantWelcome';$('composerWrap').before(welcome);
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&panel.classList.contains('drawer-open')&&!document.querySelector('dialog[open]')){
   showAssistantDrawer(false);toggle.focus();
  }
 });
}
function assistantShell(active){
 $('app').classList.toggle('assistant-page',active);
 $('chooseCharacter').title=active?t('助手设置'):t('打开角色主页');
 if(!active&&!$('assistantPanel'))return;
 if(!$('assistantPanel'))mountAssistant();
 showAssistantDrawer(false);
 const panel=$('assistantPanel');
 if(!active){panel.replaceChildren();return;}
 const role=currentCharacter,roles=assistantRoles();
 const search=panel.dataset.role===role.id?$('assistantSearch')?.value:'';
 panel.replaceChildren();panel.dataset.role=role.id;
 const header=wsEl(panel,'header');
 const select=wsEl(header,'select');select.setAttribute('aria-label',t('切换助手'));
 for(const c of roles)select.add(new Option(c.displayName||c.name,c.id));
 select.add(new Option(t('＋ 新建助手'),''));select.value=role.id;
 select.onchange=()=>{
  const id=select.value;select.value=role.id;
  runUI(()=>id?wsGo('assistant/'+encodeURIComponent(id)):newAssistant());
 };
 const settings=wsButton(header,'⚙',assistantSettings,'quiet');
 settings.id='assistantGear';settings.title=t('助手设置');settings.setAttribute('aria-label',settings.title);
 const close=wsButton(header,'×',()=>showAssistantDrawer(false),'quiet');
 close.id='assistantClose';close.setAttribute('aria-label',t('关闭对话列表'));
 wsButton(panel,t('开启新对话'),async()=>{
  showAssistantDrawer(false);
  await wsNewChat(role.id);
 },'primary').id='assistantNewChat';
 $('assistantNewChat').setAttribute('aria-label',t('开启新对话'));
 const input=wsEl(panel,'input');input.type='search';input.id='assistantSearch';
 input.placeholder=t('搜索标题或内容');input.setAttribute('aria-label',input.placeholder);
 input.value=search||'';
 const list=wsEl(panel,'div');list.id='assistantList';
 let timer;
 input.oninput=()=>{
  clearTimeout(timer);
  timer=setTimeout(()=>{if(input.isConnected)refreshAssistantList().catch(showError);},150);
 };
 const footer=wsEl(panel,'footer');
 wsButton(footer,t('导入以前的聊天'),()=>{showAssistantDrawer(false);return openImportChat('plain',role.id);},'quiet');
 refreshAssistantList().catch(showError);
}
async function newAssistant(){
 if(!idle())return;
 const name=await sitePrompt(t('助手名字'),'AI助手',t('新建助手'));
 if(name===null)return;
 if(!name.trim())throw appError(t('请输入助手名字。'));
 const role=await createPlainRole(name,newPlainInstruction);
 await wsNewChat(role.id);
}
function assistantGroup(row,now){
 if(row.plainPinned)return t('置顶');
 const date=new Date(row.lastAt||row.createdAt),days=(now-date)/86400000;
 if(days<7)return t('7 天内');
 if(days<30)return t('30 天内');
 return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');
}
let assistantListRevision=0;
async function refreshAssistantList(rows){
 const list=$('assistantList');
 if(!list||!currentChat?.plain)return;
 const revision=++assistantListRevision,roleId=currentChat.characterId;
 const q=$('assistantSearch').value.trim().toLowerCase(),now=Date.now();
 rows??=await db.listChats({characterId:roleId});
 const groups=new Map([[t('置顶'),[]]]);
 for(const row of rows){
  if(q&&!wsMatch(q,row.title)){
   const chat=await db.getChat(row.id);
   if(revision!==assistantListRevision||!list.isConnected)return;
   if(!chat?.messages.some(m=>wsMatch(q,m.content)))continue;
  }
  const key=assistantGroup(row,now);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(row);
 }
 if(revision!==assistantListRevision||!list.isConnected)return;
 const content=document.createDocumentFragment();
 for(const [key,items] of groups){
  if(!items.length)continue;
  wsEl(content,'h3',key);
  for(const row of items)assistantRow(content,row);
 }
 if(!content.childElementCount)wsEl(content,'p',q?t('没有匹配的对话'):t('发送第一条消息后，对话会保存在这里。'),'help');
 list.replaceChildren(content);
}
function assistantRow(parent,row){
 const item=wsEl(parent,'div',null,'assistant-row');
 const title=wsButton(item,row.title||t('未命名对话'),()=>{
  if($('assistantActions')?.open)return;
  showAssistantDrawer(false);return wsGo(wsConversationPath(row,true));
 },'quiet assistant-title');
 title.title=title.textContent;
 if(row.id===currentChat.id)title.setAttribute('aria-current','page');
 const more=wsButton(item,'•••',openMenu,'quiet assistant-more');
 more.setAttribute('aria-label',t('管理对话 {title}',{title:title.textContent}));
 function openMenu(){
  const {dialog,body}=companionFeedbackDialog(title.textContent);
  dialog.id='assistantActions';
  function action(label,fn,style){
   wsButton(body,label,()=>{dialog.close();return fn();},style);
  }
  action(t('重命名'),()=>renameChat(row.id));
  action(row.plainPinned?t('取消置顶'):t('置顶'),async()=>{
   if(!idle())return;
   const chat=currentChat.id===row.id?currentChat:await db.getChat(row.id);
   chat.plainPinned=!chat.plainPinned;
   await persistChat(chat);
  });
  action(t('删除'),()=>removeAssistantChat(row.id),'danger');
  dialog.showModal();
 }
 let timer;
 title.onpointerdown=e=>{
  if(e.pointerType==='touch')timer=setTimeout(openMenu,500);
 };
 title.onpointerup=title.onpointercancel=title.onpointerleave=()=>clearTimeout(timer);
 title.oncontextmenu=e=>{e.preventDefault();clearTimeout(timer);if(!$('assistantActions'))openMenu();};
}
async function removeAssistantChat(id){
 if(!idle())return;
 await flushEdits();
 const roleId=currentChat.characterId;
 if(!await archiveConversationV023(id,true))return;
 if(!currentChat){
  $('messageBox').value='';growBox();
  history.replaceState(null,'','#/assistant/'+encodeURIComponent(roleId));
  await openAssistant(roleId);
 }
 else await refreshList();
 showArchiveToastV030(id);
}
