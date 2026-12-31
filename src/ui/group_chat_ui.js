// Group pages deliberately do not open a character card editor or publishing menu.
function groupCreationEntry(root){
 const grid=root.querySelector('.creation-actions');
 const card=wsEl(grid,'section',null,'group-create');
 wsEl(card,'h2',t('故事群聊'));
 wsEl(card,'p',t('邀请 2–8 位故事角色，共用一个场景。仅保存在本机。'),'help');
 wsButton(card,t('建一个群聊'),()=>openGroupEditor(),'primary');
}
function groupRoleActions(menu,c){
 wsButton(wsActionGroup(menu),t('群设置'),()=>openGroupEditor({role:c}));
 wsButton(wsActionGroup(menu),t('导出群定义'),()=>{
  const roster=groupRoster(c.group);
  const ref=id=>{
   const member=groupMember(id);
   return {name:member?.name||'（已移除的角色）',source:member?.source_hash||member?.sourceId||id};
  };
  downloadJSON({name:c.name,group:{...c.group,hostId:ref(c.group.hostId),
   members:roster.map(({roleId},i)=>({...ref(roleId),muted:c.group.members[i].muted})),
   speakOrder:c.group.speakOrder.map(ref)}},cleanFilename(c.name)+'_group.json');
 });
 wsButton(wsActionGroup(menu),t('移入回收站'),()=>archiveRoleV023(c),'danger');
}
function groupPage(root,role,all){
 wsEl(root,'h1',role.name);
 wsEl(root,'p',t('故事群聊 · 仅保存在本机。'),'help');
 wsEl(root,'p',tList(groupRoster(role.group).map(m=>m.name)));
 const actions=wsEl(root,'div',null,'actions');
 wsButton(actions,t('开始新对话'),()=>wsNewChat(role.id),'primary');
 groupRoleActions(actions,role);
 wsEl(root,'h2',t('群对话'));
 for(const row of all.filter(row=>row.characterId===role.id))wsChatRow(root,row);
}
function groupDialog(id,title){
 const dialog=wsEl(document.body,'dialog',null,'sheet group-sheet');dialog.id=id;
 const body=wsEl(dialog,'div',null,'dialog-body');
 const h=wsEl(body,'h2',title);h.id=id+'Title';dialog.setAttribute('aria-labelledby',h.id);
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 return {dialog,body};
}
function groupDefaultName(names){
 return names.length>1?names.slice(0,-1).join('、')+' 和 '+names.at(-1):'';
}
function openGroupEditor({role,host,chat}={}){
 if(!idle())return;
 const group=role?clone(role.group):{version:1,members:[],speakOrder:[],orderMode:'round',exampleDialogue:false,scenario:''};
 const {dialog,body}=groupDialog('groupEditor',role?t('群设置'):t('建一个群聊'));
 const storageNote=/*@if:site*/slothLanguage==='zh'?'仅保存在本机，不参与云同步。群聊暂不支持追踪器、骰子、NPC、表情和立绘。':/*@endif*/t('仅保存在本机。群聊暂不支持追踪器、骰子、NPC、表情和立绘。');
 wsEl(body,'p',storageNote,'help');
 const fields=wsEl(body,'div',null,'group-fields');
 const name=wsEl(wsEl(fields,'label',t('群名'),'field'),'input');name.id='groupName';name.value=role?.name||'';
 const mode=wsEl(wsEl(fields,'label',t('没点名时'),'field'),'select');mode.id='groupOrderMode';
 mode.add(new Option(t('轮流'),'round'));mode.add(new Option(t('随机'),'random'));mode.value=group.orderMode;
 const members=wsEl(body,'section',null,'group-selection');
 const counter=wsEl(members,'h3'),list=wsEl(members,'div',null,'group-members');
 const notice=wsEl(members,'p',null,'help');
 wsEl(members,'p',t('第一位加入的是发起人，提供开场和初始场景。上下调整发言顺序，不改加入顺序。点头像或 @名字可点名，静音后仍可点头像邀请发言。全员一轮按顺序每人请求一次。'),'help');
 const search=wsEl(body,'input');search.type='search';search.placeholder=t('搜索故事角色');search.setAttribute('aria-label',search.placeholder);
 const choices=wsEl(body,'div',null,'group-choices');
 wsEl(body,'p',t('只列出故事角色。增删成员后，下一次回复可能重新计费。'),'help');
 const scene=wsEl(wsEl(body,'label',chat?t('本段群场景'):t('群场景'),'field'),'textarea');
 scene.id='groupScenario';scene.rows=3;scene.value=chat?.group.scenario??group.scenario;
 wsEl(body,'p',chat?t('只修改本段的场景。成员和发言设置对全群生效。'):t('大家共用的时间、地点和规则。成员卡各自的场景不会另外加入。'),'help');
 const sceneHint=wsEl(body,'p',t('这里建议直接写角色名。{{char}} 会展开成全体成员名字。'),'help');
 scene.oninput=()=>{sceneHint.hidden=!/\{\{char\}\}|<BOT>/i.test(scene.value);};scene.oninput();
 const examples=wsEl(wsEl(body,'label',null,'check'),'input');examples.type='checkbox';examples.checked=group.exampleDialogue;
 examples.after(document.createTextNode(t('包括成员卡的示例对话')));
 const agency=wsEl(wsEl(body,'label',null,'check'),'input');agency.type='checkbox';agency.checked=role?.rpRules?.agency!==false;
 agency.after(document.createTextNode(t('保留玩家的发言和选择权')));
 const library=wsEl(body,'details',null,'advanced');
 wsEl(library,'summary',t('群共享资料库'));
 wsEl(library,'p',t('关键词命中后加入本轮请求。这里的 {{char}} 代表本轮发言人。'),'help');
 const entries=wsEl(library,'div');
 function addEntry(entry){
  const row=loreEditor(entry,null,null,true);entries.append(row);
  wsButton(row,t('移除条目'),()=>row.remove());
 }
 for(const entry of role?.lore||[])addEntry(entry);
 wsButton(library,t('添加资料'),()=>addEntry({id:uid(),keys:[]}));
 const footer=wsEl(dialog,'footer',null,'actions group-save');
 wsButton(footer,t('取消'),()=>dialog.close()).id='groupCancel';
 const save=wsButton(footer,role?t('保存'):t('开始'),commit,'primary');save.id='groupSave';
 function addMember(c){
  group.members.push({roleId:c.id,joinedAt:iso(),muted:false});
  group.speakOrder.push(c.id);
  if(group.members.length===1){
   group.hostId=c.id;
   scene.value=c.od?.fields?.scenario??c.cardV2.data.scenario??'';
   scene.oninput();
  }
  paint();
 }
 function candidates(){
  choices.replaceChildren();
  const q=search.value.trim().toLowerCase();
  for(const c of characters){
   if(!groupCandidate(c)||group.speakOrder.includes(c.id)||!wsMatch(q,c.name,c.displayName))continue;
   const b=wsButton(choices,'',()=>addMember(c));b.dataset.add=c.id;b.disabled=group.members.length>=8;
   avatarInto(wsEl(b,'span',null,'avatar'),c);
   wsEl(b,'span',c.name);wsEl(b,'span','＋');
  }
  if(!choices.childElementCount)wsEl(choices,'small',q?t('没有符合条件的故事角色。'):t('没有其他故事角色可加。'),'help');
 }
 function paint(){
  list.replaceChildren();
  const roster=groupRoster(group),order=group.speakOrder;
  counter.textContent=t('发言顺序 · {n} / 8',{n:order.length});
  const live=group.members.map(m=>groupMember(m.roleId)).filter(Boolean);
  save.disabled=live.length<2||order.length>8;
  name.placeholder=groupDefaultName(live.map(c=>c.name))||t('选好成员后自动命名');
  const tokens=live.reduce((sum,c)=>sum+CacheLayoutV029.tokens(groupProfile(chat||{},c,examples.checked)),0);
  notice.textContent=tokens>12000?t('成员设定比较长，每条回复会贵一些。'):'';
  notice.hidden=!notice.textContent;
  order.forEach((id,index)=>{
   const c=groupMember(id),m=group.members.find(row=>row.roleId===id);
   const item=wsEl(list,'div',null,'group-entry'),row=wsEl(item,'div',null,'group-row');
   avatarInto(wsEl(row,'span',null,'avatar'),c||{name:'?'});
   const info=wsEl(row,'div',null,'group-identity');
   const label=c?.name||t('（已移除的角色）');
   wsEl(info,'strong',label);
   wsEl(info,'small',t('{host}第 {n} 位加入',{host:id===group.hostId?t('发起人 · '):'',n:roster.findIndex(r=>r.roleId===id)+1}));
   for(const [delta,text,key] of [[-1,'↑','up'],[1,'↓','down']]){
    const target=index+delta;
    const b=wsButton(row,text,()=>{[order[index],order[target]]=[order[target],order[index]];paint();});
    b.dataset[key]=id;b.disabled=target<0||target>=order.length;
    b.setAttribute('aria-label',delta<0?t('上移{label}',{label}):t('下移{label}',{label}));
   }
   const mute=wsButton(row,m.muted?t('取消静音'):t('静音'),()=>{m.muted=!m.muted;paint();});
   mute.dataset.mute=id;mute.disabled=!c;mute.setAttribute('aria-pressed',String(m.muted));
   const remove=wsButton(row,t('移除'),()=>{
    group.members.splice(group.members.indexOf(m),1);order.splice(index,1);
    if(group.hostId===id)group.hostId=group.members[0]?.roleId;
    paint();
   });
   remove.setAttribute('aria-label',t('移除{label}',{label}));
   if(!c)return;
   if(!c.od)wsEl(item,'small',t('酒馆卡只带人设。系统提示、脚本、正则、MVU、状态栏在群里不生效。'),'help');
   const d=c.cardV2.data;
   if(/\{\{char\}\}/i.test([d.description,d.personality,c.od?.fields?.apd,c.od?.fields?.ed].join(' ')))
    wsEl(item,'small',t('{{char}} 已按这张卡自己的名字处理。'),'help');
  });
  candidates();
 }
 async function commit(){
  if(!idle()||save.disabled)return;
  await flushEdits();
  const title=name.value.trim()||name.placeholder;
  group.orderMode=mode.value;group.exampleDialogue=examples.checked;
  if(!chat)group.scenario=scene.value;
  const next=role?clone(role):groupRecord(title,group);
  next.name=next.cardV2.data.name=title;next.group=group;next.updatedAt=iso();
  next.rpRules={...next.rpRules,agency:agency.checked};
  next.lore=[...entries.children].map(row=>row.readDraft()).filter(row=>row.content.trim());
  await db.putCharacter(next);
  if(chat){chat.group.scenario=scene.value;await persistChat(chat);}
  await reloadCharacters();
  if(currentCharacter?.id===next.id)currentCharacter=next;
  dialog.close();
  if(!role){await wsRememberSection('rp');await wsNewChat(next.id);}
  else if(chat)renderAll();
  else await wsRender();
 }
 search.oninput=candidates;examples.onchange=paint;
 if(host)addMember(host);else paint();
 dialog.showModal();
}
function groupMemberMenu(member){
 const role=currentCharacter;
 const {dialog,body}=groupDialog('groupMemberMenu',member.name);
 const m=role.group.members.find(m=>m.roleId===member.id);
 wsButton(body,m.muted?t('取消静音'):t('静音'),async()=>{
  if(!idle())return;
  const next=clone(role);
  next.group.members.find(row=>row.roleId===member.id).muted=!m.muted;
  await db.putCharacter(next);await reloadCharacters();
  currentCharacter=next;dialog.close();renderAll();
 });
 wsButton(body,t('查看角色卡'),()=>{dialog.close();return wsGo('character/'+encodeURIComponent(member.id));});
 wsButton(body,t('关闭'),()=>dialog.close());
 dialog.showModal();
}
function groupReplaceMenu(){
 const {dialog,body}=groupDialog('groupReplaceMenu',t('换个人说'));
 for(const m of currentCharacter.group.members){
  const c=groupMember(m.roleId);
  if(!c||c.id===currentChat.messages.at(-1).speakerId)continue;
  const b=wsButton(body,m.muted?t('{name} · 已静音',{name:c.name}):c.name,()=>{
   dialog.close();return reroll('',false,undefined,'',false,c.id);
  });
  b.dataset.replace=c.id;
 }
 wsButton(body,t('取消'),()=>dialog.close());
 dialog.showModal();
}
// Only completed replies whose text has not entered the viewport are unread.
const groupUnread=new WeakMap();
function groupNewReply(chat,id){
 if(!groupUnread.has(chat))groupUnread.set(chat,new Set());
 groupUnread.get(chat).add(id);
}
function updateGroupUnread(){
 const button=$('groupUnread'),ids=groupUnread.get(currentChat);
 if(!button)return;
 if(!ids?.size){button.hidden=true;return;}
 const pane=$('chatScroll'),bottom=pane.getBoundingClientRect().bottom;
 for(const id of ids){
  const row=chatWindowV024.nodes.get(id)?.node;
  if(!row||row.querySelector('.content').getBoundingClientRect().top<bottom)ids.delete(id);
 }
 button.hidden=!ids.size;
 if(ids.size)button.textContent=t('↓ 新回复 {n}',{n:ids.size});
}
$('chatScroll').addEventListener('scroll',updateGroupUnread,{passive:true});
function groupBar(chat){
 let bar=$('groupBar');
 if(!chat?.group){bar?.remove();$('groupUnread')?.remove();return;}
 if(!bar){
  bar=wsEl($('composerWrap'),'div');bar.id='groupBar';$('composerWrap').prepend(bar);
  const unread=wsEl($('composerWrap'),'button',null,'primary');
  unread.id='groupUnread';unread.type='button';
  unread.onclick=()=>{
   const first=groupUnread.get(currentChat).values().next().value;
   const row=chatWindowV024.nodes.get(first).node,pane=$('chatScroll');
   pane.scrollTop+=row.getBoundingClientRect().top-pane.getBoundingClientRect().top;
   updateGroupUnread();
  };
 }
 updateGroupUnread();
 const offset=bar.querySelector('.group-strip')?.scrollLeft||0;
 bar.replaceChildren();
 const strip=wsEl(bar,'div',null,'group-strip'),group=currentCharacter.group;
 const next=group.orderMode==='random'?null:groupPick(chat);
 for(const id of group.speakOrder){
  const c=groupMember(id),member=group.members.find(m=>m.roleId===id);
  if(!c){wsEl(strip,'small',t('（已移除的角色）'),'help');continue;}
  let timer,longPress=false;
  const b=wsButton(strip,'',()=>{if(!longPress)return groupSpeak({id});});
  b.dataset.speak=id;b.setAttribute('aria-label',member.muted?t('{name} · 静音',{name:c.name}):c.name);b.title=t('让{name}说一句，长按或右键查看更多',{name:c.name});
  b.classList.toggle('muted',member.muted);b.classList.toggle('next',next?.id===id);
  avatarInto(wsEl(b,'span',null,'avatar'),c);wsEl(b,'span',member.muted?t('{name} · 静音',{name:c.name}):c.name);
  if(member.muted)wsEl(b,'small',t('静'),'group-muted');
  b.oncontextmenu=e=>{e.preventDefault();clearTimeout(timer);if(!$('groupMemberMenu'))groupMemberMenu(c);};
  b.onpointerdown=e=>{
   longPress=false;
   if(e.pointerType==='touch')timer=setTimeout(()=>{longPress=true;groupMemberMenu(c);},550);
  };
  b.onpointercancel=b.onpointerup=b.onpointerleave=()=>clearTimeout(timer);
 }
 strip.scrollLeft=offset;
 const round=wsButton(bar,t('全员一轮'),()=>groupSpeak({all:true}));
 round.id='groupRound';round.title=t('按顺序邀请未静音成员，每人一次请求');
 wsButton(bar,t('群设置'),()=>openGroupEditor({role:currentCharacter,chat})).id='groupSettings';
 for(const b of bar.querySelectorAll('button'))b.disabled=loading;
}
// The transcript renderer reuses nodes as the window slides. Update last-only
// controls on every render, including after a fork, deletion or version switch.
const beforeGroupNode=messageNode;
messageNode=function(m){
 const row=beforeGroupNode.apply(this,arguments);
 const live=!m.id?activeReply?.groupSpeaker:null;
 if((!currentChat?.group&&!live)||m.role!=='assistant')return row;
 const name=m.speakerName||live?.name||t('（已移除的角色）');
 const icon=row.querySelector('.role-icon'),meta=row.querySelector('.meta');
 avatarInto(icon,{name,avatar:groupMember(m.speakerId||live?.id)?.avatar});
 icon.setAttribute('aria-label',name);
 meta.firstChild.textContent=name;
 return row;
};
const beforeGroupRender=renderChat;
renderChat=function(){
 const value=beforeGroupRender.apply(this,arguments);
 const chat=currentChat;
 $('app').classList.toggle('group-chat',!!chat?.group);
 groupBar(chat);
 if(!chat?.group)return value;
 $('groupLastActions')?.remove();
 const last=chat.messages.at(-1);
 for(const row of $('chatContent').querySelectorAll('.bubble-row')){
  const latest=row.dataset.messageId===last?.id;
  const versions=row.querySelector('.reply-versions');
  if(versions)versions.hidden=!latest;
  if(!latest||last.role!=='assistant'||last.kind==='greeting'||loading)continue;
  const actions=wsEl(row.querySelector('.bubble'),'div',null,'group-last');actions.id='groupLastActions';
  wsButton(actions,t('重写'),()=>reroll()).id='groupRewrite';
  wsButton(actions,t('换个人说'),groupReplaceMenu).id='groupReplace';
 }
 return value;
};
