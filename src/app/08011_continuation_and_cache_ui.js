const AUTO_PLAYER_TEXT='（玩家没有发言）';
function autoPlayerPrompt(chat){return '（玩家这一轮没有发言。请让场景自然地往下发展一小步：角色可以继续当前的动作、说话、观察或推进事件，但'+agencyClause(chat,'不要替玩家说话、行动或做决定，也')+'不要跳过大段时间。）';}
const AUTO_SEND_HELP=t('玩家不发言，让剧情继续');

function autoUser(message){return message?.role==='user'&&message.auto===true}
function autoCount(messages){
 let count=0;
 for(let i=messages.length-1;i>=0;i--){
  if(messages[i].role!=='user')continue;
  if(!autoUser(messages[i]))break;
  count++;
 }
 return count;
}
function updateComposer(){
 const button=$('send'),box=$('messageBox');
 const canContinue=!currentChat?.plain&&(!currentChat?.companion||currentChat.messages.at(-1)?.role==='user')&&state.settings.emptyInput==='continue'&&!attachmentItems().length;
 const continueScene=canContinue&&!box.value.trim();
 button.classList.toggle('continue-scene',continueScene);
 box.placeholder=currentChat?.plain?t('输入消息…'):canContinue?t('写下你的话，或一个动作……；不输入直接发送 = 让剧情继续'):t('写下你的话，或一个动作……');
 const label=button.querySelector('.composer-label')||button;label.textContent=continueScene?t('继续 ▸'):t('发送');
 button.title=continueScene?AUTO_SEND_HELP:t('发送');button.setAttribute('aria-label',continueScene?t('继续 ▸'):t('发送'));
 const hint=$('autoSendStreak'),count=autoCount(currentChat?.messages||[]);
 hint.hidden=count<3;
 hint.textContent=hint.hidden?'':t('已经连续让剧情继续 {n} 次了',{n:count});
 $('app').classList.toggle('mobile-role-bubbles',state.settings.mobileRoleBubbles!==false);
}
function bindContinuationHelp(){
 const button=$('send');
 let timer,longPress=false;
 const clear=()=>{clearTimeout(timer);timer=null};
 button.addEventListener('pointerdown',event=>{
  longPress=false;
  if(event.pointerType!=='mouse'&&button.title===AUTO_SEND_HELP)timer=setTimeout(()=>{
   longPress=true;showToast(AUTO_SEND_HELP);
  },500);
 });
 for(const event of ['pointerup','pointercancel','pointerleave'])button.addEventListener(event,clear);
 button.addEventListener('contextmenu',event=>{if(button.title===AUTO_SEND_HELP)event.preventDefault()});
 button.addEventListener('click',event=>{if(longPress&&event.detail){longPress=false;event.preventDefault();event.stopImmediatePropagation()}},true);
}
function openAutoTurnEditor(replyId){
 const dialog=$('autoTurnDialog'),input=$('autoTurnText');
 $('autoTurnForm').dataset.replyId=replyId;
 input.value='';dialog.showModal();input.focus();
}
async function convertAutoTurn(replyId,text){
 if(!idle()||!currentChat)return;
 if(!keyFor(chatProfile())){showError(appError(t('请先填写 API Key，再重写这轮发言。'),'CONNECTION'));return}
 const index=currentChat.messages.findIndex(m=>m.id===replyId);
 if(index<=0||!autoUser(currentChat.messages[index-1])||currentChat.messages[index].role!=='assistant')return;
 if(index<currentChat.messages.length-1){
  if(!(await siteConfirm(t('这一轮之后还有剧情。改成发言时会创建分支，原对话保留。继续吗？'))))return;
  if(!await forkAt(replyId,{silent:true}))return;
 }
 await reroll('',false,text);
}

function renderHiddenFields(host,fields){
 for(const [index,field] of fields.entries()){
  const section=wsEl(host,'section',null,'hidden-field-section');
  const inner=(t=>{t=String(t).trim();let m=t.match(/^<!--([\s\S]*?)-->$/);if(m)return m[1].trim();m=t.match(/^<([a-zA-Z][\w-]*)\b[^>]*>([\s\S]*)<\/\1>$/);return m?m[2].trim():t})(field.text);
  wsEl(section,'h4',t('隐藏字段 {n}',{n:index+1}));
  const raw=wsEl(section,'pre',inner,'hidden-field');
  if(inner!==String(field.text).trim()){const d=wsEl(section,'details');wsEl(d,'summary',t('原始写法'));wsEl(d,'pre',field.text,'hidden-field')}
  const button=wsEl(section,'button',t('复制'),'quiet');
  button.onclick=async()=>{
   try{await navigator.clipboard.writeText(raw.textContent);showToast(t('已复制隐藏字段。'))}
   catch{
    const selection=getSelection(),range=document.createRange();range.selectNodeContents(raw);
    selection.removeAllRanges();selection.addRange(range);showToast(t('已选中原文，可以复制。'));
   }
  };
 }
}
function showHiddenFields(fields){
 const host=$('hiddenFieldsBody');host.replaceChildren();
 renderHiddenFields(host,fields);$('hiddenFieldsDialog').showModal();
}
function renderText(el,raw,parts=Content.splitHidden(raw)){
 el.replaceChildren();
 for(const part of parts)if(!part.hidden)el.append(SafeHTML.render(part.text,{sourceMode:!!state.settings.htmlSource}));
 const fields=parts.filter(part=>part.hidden),mode=state.settings.hiddenFieldMode;
 if(!fields.length||mode==='menu')return;
 if(mode==='direct'){renderHiddenFields(el,fields);return}
 const details=wsEl(el,'details',null,'hidden-details');
 wsEl(details,'summary',t('隐藏字段（{n}）',{n:fields.length}));
 renderHiddenFields(details,fields);
}

const REQUEST_LABELS={
 'photo-prompt':t('拍照提示词'),'image':t('生图'),'web-helper':t('联网助手'),'mvu-update':t('变量辅助更新'),
 chat:t('聊天@@请求'),'tracker-user':t('追踪器 · 用户侧'),'tracker-character':t('追踪器 · 角色侧'),
 world:t('世界模型'),summary:t('摘要'),unknown:t('未分类')
};
const M1_REQUEST_LABELS={
 'day-draft':t('暂记'),librarian:t('图书管理员'),archive:t('每日整理'),'cross-chat':t('跨对话检索'),
 review:t('回复复核'),'review-fix':t('复核后改写'),expression:t('表情识别')
};

function addUsageRecords(message,records){
 if(!message||!records.length)return;
 message.usageRequests=[...Usage.recordsFor(message),...records.map(Usage.record)];
}
function recordTrackerUsage(message,round){
 const records=['user','character'].flatMap(side=>(round[side]?.attempts||[]).map(attempt=>attempt.usageRecord).filter(Boolean));
 if(!records.length)return;
 message.usageRequests=[
  ...Usage.recordsFor(message).filter(record=>!['tracker-user','tracker-character'].includes(record.kind)),
  ...records
 ];
}
function providerName(provider){return provider==='wavespeed'?'WaveSpeed':API.profiles[provider]?.name||t('服务商未知')}
function usageCost(records){
 const reported=records.filter(r=>Number.isFinite(r.cost)&&r.cost>=0);
 if(!reported.length)return records.some(r=>API.officialIds.includes(r.provider))?t('费用未知'):'';
 const total=reported.reduce((sum,r)=>sum+r.cost,0);
 return Number.isFinite(total)?(reported.length<records.length?t('已知费用 '):t('费用 '))+'US$'+total.toFixed(6):'';
}
function renderReplyUsage(parent,message,label=''){
 const records=Usage.recordsFor(message),detail=wsEl(parent,'details',null,'usage-details');
 detail.id='replyUsage-'+message.id;
 const primary=records.filter(r=>r.kind==='chat');
 detail.dataset.usageLabel=label;
 const totals=primary.length?primary:records.filter(r=>!r.kind||r.kind==='unknown');
 const usage=totals.length?totals:message.usage,summary=Usage.format(usage);
 const stats=Usage.stats(usage);
 const showSummary=label&&(stats.prompt_reported_count>0||stats.completion_reported_count>0||
  Object.hasOwn(stats,'prompt_cache_hit_tokens')||Object.hasOwn(stats,'prompt_cache_miss_tokens'));
 wsEl(detail,'summary',label?(showSummary?label+' · '+summary:label):summary,!label||showSummary?'help message-usage':'help');
 if(label&&!showSummary)wsEl(detail,'p',summary,'help message-usage');
 const body=wsEl(detail,'div',null,'usage-breakdown');
 for(const [kind,label] of Object.entries({...REQUEST_LABELS,...M1_REQUEST_LABELS})){
  const list=records.filter(record=>(record.kind||'unknown')===kind);
  if(!list.length&&(['unknown','photo-prompt','image','web-helper','mvu-update'].includes(kind)||Object.hasOwn(M1_REQUEST_LABELS,kind)))continue;
  const section=wsEl(body,'section',null,'usage-section');section.dataset.kind=kind;
  wsEl(section,'h4',label);
  if(!list.length){wsEl(section,'p',t('这一轮无此类请求'),'help');continue}
  if(kind==='web-helper'&&message.webHelperReused)wsEl(section,'p',t('已复用本轮资料，本次没有额外联网费用。'),'help');
  for(const record of list){
   const entry=wsEl(section,'div',null,'usage-entry');
   wsEl(entry,'p',[providerName(record.provider),record.model||t('模型未知'),record.upstreamProvider?t('上游 {provider}',{provider:record.upstreamProvider}):''].filter(Boolean).join(' · '));
   wsEl(entry,'p',[record.kind==='image'?t('生图 {n} 张',{n:record.imageCount||1}):Usage.format(record),
     usageCost([record])||(Number.isFinite(record.estimatedImageCost)?t('约 ${cost}（参考价）',{cost:record.estimatedImageCost}):''),webLookupUsage(record)].filter(Boolean).join(' · '),'help');
  }
 }
 return detail;
}
function refreshReplyUsage(id){
 const message=id&&currentChat?.messages.find(m=>m.id===id);
 if(!message)return;
 for(const key of ['replyUsage-','inlineReplyUsage-']){
  const display=$(key+id);if(!display?.parentElement||!display.replaceWith)continue;
  const host=document.createDocumentFragment(),next=renderReplyUsage(host,message,display.dataset.usageLabel);
  next.id=display.id;next.open=display.open;display.replaceWith(next);
 }
}
function cacheGroups(messages){
 const groups=new Map();
 const turns=messages.filter(m=>m.role==='assistant'&&m.kind!=='greeting').slice(-50);
 for(const [index,message] of turns.entries()){
  for(const record of Usage.recordsFor(message)){
   const kind=record.kind||'unknown',provider=record.provider||'unknown';
   if(!groups.has(kind))groups.set(kind,new Map());
   const group=groups.get(kind);
   for(const key of ['all',provider]){
    if(!group.has(key))group.set(key,new Map());
    const perTurn=group.get(key);
    if(!perTurn.has(index))perTurn.set(index,[]);
    perTurn.get(index).push(record);
   }
  }
 }
 return {groups,count:turns.length};
}
function usageRollup(perTurn=new Map()){
 const rounds=[...perTurn.values()],rates=rounds.map(Usage.ratio).filter(rate=>rate!==null);
 const average=rates.length?Math.round(rates.reduce((a,b)=>a+b,0)/rates.length*100)+'%':t('暂无命中率');
 return [t('{average} · {n}/{total} 轮有完整数据',{average,n:rates.length,total:rounds.length}),usageCost(rounds.flat())].filter(Boolean).join(' · ');
}
function showCacheBreakdown(){
 const {groups,count}=cacheGroups(currentChat?.messages||[]),host=$('cacheBreakdownBody');
 host.replaceChildren();
 wsEl(host,'p',t('最近 {count} 轮回复 · 按每轮命中率求平均',{count}),'help');
 const grid=wsEl(host,'div',null,'usage-groups');
 for(const [kind,label] of Object.entries({...REQUEST_LABELS,...M1_REQUEST_LABELS})){
  const groupsByProvider=groups.get(kind);
  if(!groupsByProvider&&(['unknown','web-helper'].includes(kind)||Object.hasOwn(M1_REQUEST_LABELS,kind)))continue;
  const section=wsEl(grid,'section',null,'usage-section');section.dataset.kind=kind;
  wsEl(section,'h3',label);
  wsEl(section,'p',usageRollup(groupsByProvider?.get('all')));
  for(const [provider,records] of groupsByProvider||[]){
   if(provider==='all')continue;
   wsEl(section,'p',providerName(provider)+' · '+usageRollup(records),'help usage-provider').dataset.provider=provider;
  }
 }
 $('cacheBreakdownDialog').showModal();
}

