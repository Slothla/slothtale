const UI_FEATURES_V028={"B": true, "D": true, "F": true, "G": true};
/* v0.28 presentation layer. The request builders and archived card text stay unchanged. */
function diagnosticRowsV028(rows){
 const seen=new Set();return (rows||[]).map(row=>typeof row==='string'?{message:row}:row).filter(row=>{if(!row?.message)return false;const key=JSON.stringify([row.code||'',row.id||row.entryId||'',row.message]);if(seen.has(key))return false;seen.add(key);return true;});
}
function diagnosticKeyV028(rows){return JSON.stringify(diagnosticRowsV028(rows).map(row=>[row.code||'',row.id||row.entryId||'',row.message]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));}
// v0.30.1：正则提示按规则计数（同一条规则在几处被跳过只算一条），世界书的正则关键词单独一组。
function isRegexDiagnosticV0301(row){
 return row?.module==='regex'||row?.code?.includes('regex')||
  row?.module==='worldbook'&&['unsafe_pattern','work_limit','timeout','worker_budget','worker_unavailable','input_length','pattern_length'].includes(row.code);
}
function diagnosticGroupsV0301(rows){
 const groups={budget:0,other:0,regex:new Map(),worldKeys:new Map(),plain:[]};
 const add=(map,key,row)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(row);};
 for(const row of diagnosticRowsV028(rows)){
  const id=row.id??row.entryId??'',named=id!==''&&id!==null;
  if(isRegexDiagnosticV0301(row)){if(row.module==='worldbook')add(groups.worldKeys,named?'id:'+id:'text:'+row.message,row);else add(groups.regex,named?'id:'+id:'text:'+row.message,row);}
  else{
   if(row.code==='budget'||row.code==='group_weight')groups.budget+=Number(row.count)||1;
   else groups.other++;
   groups.plain.push(row);
  }
 }
 return groups;
}
function diagnosticSummaryV028(rows){
 const groups=diagnosticGroupsV0301(rows),other=groups.other;
 return [groups.budget?t('世界书有 {count} 条没发送（超出预算）',{count:fmtNumber(groups.budget,{useGrouping:false})}):'',groups.regex.size?t('这张卡有 {count} 条酒馆正则这次没有执行',{count:fmtNumber(groups.regex.size,{useGrouping:false})}):'',groups.worldKeys.size?t('{count} 条世界书的正则关键词没有生效',{count:fmtNumber(groups.worldKeys.size,{useGrouping:false})}):'',other?t('{count} 条兼容提示',{count:fmtNumber(other,{useGrouping:false})}):''].filter(Boolean).join(' · ');
}
const DIAGNOSTIC_MODES_V0301={prompt:t('发给模型'),display:t('显示'),archive:t('写入对话')};
function diagnosticRuleNameV0301(id){
 try{const scripts=tavernScriptsV025();return [...scripts.globalScripts,...scripts.characterScripts].find(rule=>rule.id===id)?.scriptName||'';}catch{return '';}
}
function diagnosticEntryNameV0301(id){
 try{const entry=(currentCharacter?.lore||[]).find(item=>item.id===id);return String(entry?.title||entry?.name||entry?.comment||'');}catch{return '';}
}
// 明细：每条规则一行，写规则名、作用位置和原因。
function diagnosticLinesV0301(rows){
 const groups=diagnosticGroupsV0301(rows),unique=list=>[...new Set(list.filter(Boolean))],lines=groups.plain.map(row=>row.message);
 for(const list of groups.regex.values()){
  const first=list[0],name=unique(list.map(row=>row.name))[0]||diagnosticRuleNameV0301(first.id)||'',modes=unique(list.map(row=>DIAGNOSTIC_MODES_V0301[row.mode]));
  lines.push([name?'「'+name+'」':(first.module==='regex'?t('未命名规则'):''),tList(modes),unique(list.map(row=>row.message)).join(' ')].filter(Boolean).join(' · '));
 }
 for(const list of groups.worldKeys.values()){
  const name=diagnosticEntryNameV0301(list[0].id);
  lines.push([t('世界书关键词'),name?'「'+name+'」':'',unique(list.map(row=>row.message)).join(' ')].filter(Boolean).join(' · '));
 }
 return lines;
}
// 规则改过、删掉或停用之后，它留在这段对话里的旧记录不再显示；规则再出问题时会重新记录。
const regexRuleSeenV0301=new Map();
function regexDiagnosticRowsV0301(chat,character){
 const rows=Array.isArray(chat?.tavernDiagnostics)?chat.tavernDiagnostics:[];
 try{
  const scripts=tavernScriptsV025(character),rules=new Map([...scripts.globalScripts,...scripts.characterScripts].map(rule=>[rule.id,rule])),changed=new Set();
  for(const [id,rule] of rules){const signature=JSON.stringify(rule),seen=regexRuleSeenV0301.get(id);if(seen!==undefined&&seen!==signature)changed.add(id);regexRuleSeenV0301.set(id,signature);}
  const stale=row=>row?.module==='regex'&&row.id&&(changed.has(row.id)||!rules.has(row.id)||!!rules.get(row.id).disabled);
  if(rows.some(stale))chat.tavernDiagnostics=rows.filter(row=>!stale(row));
 }catch{}
 // 世界书关键词的提示以这一轮扫描的结果为准（调用处另外传入），存在对话里的旧记录不再重复显示。
 return (chat?.tavernDiagnostics||[]).filter(row=>row?.module!=='worldbook'&&isRegexDiagnosticV0301(row));
}
const diagnosticDismissedV028=new Map();
function renderDiagnosticsV028(chat,rows=[]){
 if(replyFor(chat)&&!replyVisible(chat))return;
 if(!UI_FEATURES_V028.B)return;
 const banner=$('loreBanner');if(!banner)return;
 const items=diagnosticRowsV028(rows),key=diagnosticKeyV028(items),chatId=chat?.id||'';
 banner.dataset.chatIdV028=chatId;banner.dataset.diagnosticKeyV028=key;
 let dismissed=diagnosticDismissedV028.get(chatId);
 if(dismissed===undefined){try{dismissed=localStorage.getItem('mizuki-diagnostic-dismiss:'+chatId)||'';}catch{dismissed='';}diagnosticDismissedV028.set(chatId,dismissed);}
 banner.hidden=!items.length||dismissed===key;banner.replaceChildren();if(banner.hidden)return;
 const details=wsEl(banner,'details',null,'diagnostic-detail-v028');wsEl(details,'summary',diagnosticSummaryV028(items));
 for(const line of diagnosticLinesV0301(items))wsEl(details,'p',line,'help');
 const groups=diagnosticGroupsV0301(items);
 if(groups.regex.size)wsEl(details,'p',t('没执行的酒馆正则：只是替换或美化没有生效，聊天照常。'),'help');
 if(groups.worldKeys.size){
  wsEl(details,'p',t('被跳过的世界书正则关键词：这些条目这次不会按关键词触发（常驻条目和其他关键词不受影响）。'),'help');
  const reasons={timeout:t('执行超时'),regex_length:t('扫描文字太长'),work_limit:t('表达式可能卡住页面'),unsafe_pattern:t('表达式可能卡住页面'),worker_unavailable:t('隔离执行环境不可用')};
  const codes=[...new Set([...groups.worldKeys.values()].flat().map(row=>reasons[row.code]).filter(Boolean))];
  if(codes.length)wsEl(details,'p',tList(codes)+(slothLanguage==='en'?'.':'。'),'help');
 }
 if(groups.budget)wsEl(details,'p',t('超出预算的条目没有发送。'),'help');
 renderWorldBudgetAdjustmentV030(details,items.find(row=>row.code==='constant_budget_overflow'));
 if(currentCharacter)wsButton(details,t('打开酒馆兼容'),()=>wsGo(tavernRolePathV027(currentCharacter)));
 const close=wsButton(banner,'×',()=>{diagnosticDismissedV028.set(chatId,key);try{localStorage.setItem('mizuki-diagnostic-dismiss:'+chatId,key);}catch{}banner.hidden=true;},'diagnostic-close-v028');close.setAttribute('aria-label',t('关闭这组诊断'));
}
function renderMessageAvatarV028(icon,m,sprite){
 if(sprite){
  if(icon.firstElementChild?.src===sprite.url)return;
  const image=document.createElement('img');
  image.className='sprite-avatar';image.alt='';
  image.onerror=()=>{if(image.parentNode===icon)renderMessageAvatarV028(icon,m);};
  image.src=sprite.url;icon.replaceChildren(image);return;
 }
 const persona=personaFor(),p=selectedPersona(currentChat);
 const avatar=m.role==='user'?p.avatarV028||(p.enabled?rolePersona(currentChat).avatarV028:''):currentCharacter?.avatar;
 avatarInto(icon,{name:m.role==='user'?persona.name:currentCharacter?.name,avatar});icon.setAttribute('aria-label',m.role==='user'?persona.name:currentCharacter?.name||t('角色'));
}
async function compressPersonaAvatarV028(file){
 if(!file)return '';
 if(file.size>15*1024*1024)throw appError(t('头像太大，请选 15 MB 以内的 PNG、JPG 或 WebP。'));
 if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw appError(t('请使用 PNG、JPG 或 WebP 头像。'));
 const bitmap=await createImageBitmap(file),ratio=Math.min(1,512/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
 canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();return canvas.toDataURL('image/png');
}
function personaAvatarEditorV028(parent,local=false){
 if(!parent||parent.querySelector('[data-persona-avatar-v028]'))return;
 const area=wsEl(parent,'div',null,'persona-avatar-v028');area.dataset.personaAvatarV028='';const preview=wsEl(area,'span',null,'avatar');
 const paint=()=>{
  const p=local?currentChat?.personaOverride:editedPersona();
  avatarInto(preview,{name:local?$('chatUserName').value:p.name,avatar:p?.avatarV028});
 };
 area.updateAvatarV028=paint;
 if(local)paint();
 async function save(avatar){
  if(local){
   if(!currentChat)return;
   currentChat.personaOverride={...currentChat.personaOverride,avatarV028:avatar};
   await persistChat();paint();resetChatWindowV024();renderChat();
  }else{
   const p=editedPersona();p.avatarV028=avatar;p.modified=Date.now();
   await savePersonaProfiles(p.id);
  }
 }
 const pick=wsEl(area,'input');pick.type='file';pick.accept='image/png,image/jpeg,image/webp';pick.hidden=true;
 pick.onchange=()=>runUI(async()=>{
  const file=pick.files?.[0];pick.value='';if(!file)return;
  const chatId=currentChat?.id,avatar=await compressPersonaAvatarV028(file);
  if(local&&chatId!==currentChat?.id)throw appError(t('对话已切换，请重新选择头像。'));
  await save(avatar);showToast(t('玩家头像已保存。'));
 });
 wsButton(area,local?t('更换本段头像'):t('更换头像'),()=>pick.click());
 wsButton(area,t('移除头像'),()=>save(''));
 wsEl(area,'small',t('头像只用于显示，不发送给模型。'),'help');
}
function settingsGroupV028(root,id,label){
 let group=$(id);if(!group){group=wsEl(root,'details',null,'advanced settings-group-v028');group.id=id;wsEl(group,'summary',label);wsEl(group,'div',null,'advanced-body');}
 group.classList.add('settings-group-v028');group.dataset.settingGroupV028=label;
 if(!group.dataset.settingBoundV028){group.dataset.settingBoundV028='true';try{const stored=localStorage.getItem('mizuki-settings-group:'+id);group.open=stored===null?id!=='advancedSettings':stored==='1';}catch{group.open=id!=='advancedSettings';}group.addEventListener('toggle',event=>{if(event.target!==group)return;try{localStorage.setItem('mizuki-settings-group:'+id,group.open?'1':'0');}catch{}});}
 return group;
}
function selectSettingsPanel(kind,value){
 const basic=kind==='basic',group=$(basic?'basicSettingsV028':'advancedSettings');
 const panels=group.querySelectorAll('[data-'+kind+']');
 if(!Array.from(panels).some(panel=>panel.dataset[kind]===value))value=panels[0].dataset[kind];
 for(const panel of panels)panel.hidden=panel.dataset[kind]!==value;
 for(const button of $(kind+'Menu').children)button.setAttribute('aria-pressed',String(button.value===value));
 try{localStorage.setItem('sloth-settings-panel:'+kind,value)}catch{}
}
function revealSetting(id){
 // 不支持联网的接口先定位到接口选择。
 const field=$(id==='webSearchEnabled'&&$('webLookupSetting').hidden?'provider':id);
 const panel=field.closest('[data-basic],[data-advanced]');
 if(panel?.dataset.basic)selectSettingsPanel('basic',panel.dataset.basic);
 if(panel?.dataset.advanced)selectSettingsPanel('advanced',panel.dataset.advanced);
 for(let node=field.parentElement;node;node=node.parentElement)if(node.tagName==='DETAILS')node.open=true;
 // 等 runUI 解除控件禁用后再聚焦。
 requestAnimationFrame(()=>{
  if(!field.getClientRects().length)return;
  if(field.id==='webSearchEnabled'){
   // 模型参数把接口选择和联网开关隔开了。尽量同时显示两者，窄屏优先露出开关。
   $('provider').closest('label').scrollIntoView({block:'start'});
   field.closest('label').scrollIntoView({block:'nearest'});
  }else field.scrollIntoView({block:'center'});
  field.focus({preventScroll:true});
 });
}
function mountSettingsMenu(body){
 const menu=wsEl(body,'div');menu.id='basicMenu';menu.setAttribute('role','group');menu.setAttribute('aria-label',t('基础设置'));
 const habits=$('emptyInput').closest('section');
 for(const id of ['showReplyUsage','greetingChoice','replyLanguage','streaming','followStream','narrativeStyle','autoMemoryInterval','autoMemoryMaxChars']){
  habits.append($(id).closest('label'));
 }
 const groups=[
  ['model',t('对话模型'),$('modelConnectionSettings')],
  ['aux',t('辅助和生图'),$('auxProvider').closest('label'),$('auxModel').closest('label'),$('specialModelSettings'),$('photoSettings')],
  ['appearance',t('外观和主题'),$('appearanceSettings')],
  ['persona',t('用户人设'),$('personaPanel')],
  ['habits',t('聊天习惯'),habits]
 ];
 function addButton(kind,key,name,panel){
  const button=wsEl($(kind+'Menu'),'button',name);button.type='button';button.value=key;
  if(!panel.id)panel.id=kind+'Panel-'+key;
  button.setAttribute('aria-controls',panel.id);
  button.onclick=()=>selectSettingsPanel(kind,key);
 }
 for(const [key,name,...fields] of groups){
  const panel=wsEl(body,'div');panel.dataset.basic=key;panel.append(...fields);
  addButton('basic',key,name,panel);
 }
 const advancedLabels={reply:t('模型与回复'),sampling:t('采样'),context:t('上下文与提示词'),lore:t('资料库匹配'),cost:t('费用与缓存'),routing:t('服务商偏好')};
 for(const panel of $('advancedSettings').querySelectorAll('[data-advanced]')){
  const key=panel.dataset.advanced;
  addButton('advanced',key,advancedLabels[key],panel);
 }
 for(const kind of ['basic','advanced']){
  let value;
  try{value=localStorage.getItem('sloth-settings-panel:'+kind)}catch{}
  selectSettingsPanel(kind,value);
 }
 $('customBaseUrl').addEventListener('input',refreshAuxCostHint);
 $('customBaseUrl').addEventListener('change',refreshAuxCostHint);
}
function refreshAuxCostHint(){
 const hint=$('auxCostHint');
 let host='';
 if($('provider').value==='custom'){
  try{host=new URL($('customBaseUrl').value).hostname.replace(/\.$/,'')}catch{}
 }
 const provider=new Map([
  ['api.openai.com','OpenAI'],['api.anthropic.com','Anthropic'],
  ['generativelanguage.googleapis.com','Gemini'],['api.x.ai','xAI'],
  ['api.mistral.ai','Mistral'],['api.moonshot.cn','Kimi'],['api.moonshot.ai','Kimi'],
  ['open.bigmodel.cn',t('智谱')],['api.z.ai',t('智谱')]
 ]).get(host);
 hint.hidden=!provider||!!state.settings.auxProvider;
 hint.textContent=provider?t('当前接口只能用 {provider} 系列模型做辅助。留空时跟随聊天模型，辅助请求按所用模型计费。建议选该系列中价格较低的型号。',{provider}):'';
}
function settingsLayoutV028(){
 if(!UI_FEATURES_V028.F)return;
 const root=$('wsSettingsPage')?.querySelector('.dialog-body')||$('settingsDialog')?.querySelector('.dialog-body');if(!root)return;
 const basic=settingsGroupV028(root,'basicSettingsV028',t('基础设置')),advanced=settingsGroupV028(root,'advancedSettings',t('高级设置')),compat=settingsGroupV028(root,'platformSettingsV028',t('角色卡显示与插件')),backup=settingsGroupV028(root,'backupSettingsV028',t('备份与恢复')),sync=settingsGroupV028(root,'syncSettingsV030',t('同步'));
 advanced.querySelector(':scope > summary').textContent=t('高级设置');
 const body=group=>group.querySelector(':scope > .advanced-body'),move=(el,group)=>{if(el&&el!==group&&!group.contains(el))body(group).append(el);};
 // Keep intact sections and existing element IDs so all save handlers keep their original binding.
 for(const child of [...root.children]){
  if(child.classList.contains('settings-group-v028')||['settingsError'].includes(child.id))continue;
  if(child.id==='mzSiteSettings')move(child,sync);
  else if(child.matches('section.section')&&!['backupFileSettingsV030','backupRecoverySettingsV030'].includes(child.id))move(child,child.querySelector('#backupNow')?backup:basic);
  else if(child.matches('label.check')&&child.querySelector('#showReplyUsage'))move(child,basic);
 }
 const auto=$('backupNow')?.closest('section');
 for(const el of [$('backupFileSettingsV030'),auto,$('backupRecoverySettingsV030')])if(el)body(backup).append(el);
 void refreshMigrationBackupV030();
 const syncHost=$('wsSiteSettings')||wsEl(body(sync),'section',null,'section');syncHost.id='wsSiteSettings';
 if(!syncHost.childElementCount)syncHost.hidden=true;
 move(syncHost,sync);move($('tavernHubV027'),compat);
 if(!$('odSettingsV028')){const od=wsEl(body(compat),'section',null,'section');od.id='odSettingsV028';od.hidden=true;wsEl(od,'h3',t('OD 导入'));wsButton(od,t('导入 OD 角色卡'),()=>wsStartOD());wsEl(od,'p',t('导入角色原文和追踪器；当前角色的 OD 字段在角色主页编辑。'),'help');}
 const storyWeb=$('webSearchRP').closest('label');
 if(storyWeb.parentElement!==$('webLookupSetting'))$('webLookupSetting').append(storyWeb);
 if(!$('basicMenu'))mountSettingsMenu(body(basic));
 refreshAuxCostHint();
 // 这些控件由各自的渲染器创建，重新渲染后仍归入同一组。
 const prices=$('cachePricesV029');
 if(prices)$('advancedCost').append(prices);
 const link=advanced.querySelector('[data-tavern-global-link]');
 if(link){
  advanced.querySelector('[data-advanced="lore"]').append(link);
  link.onclick=()=>{compat.open=true;tavernOpenHubV027();};
 }
 for(const id of ['htmlSource','hiddenFieldMode','includeHiddenFields'])move($(id)?.closest('label'),compat);
 const interval=$('backupInterval')?.closest('label');
 if(auto&&interval&&!auto.contains(interval))auto.append(interval);
 for(const label of advanced.querySelectorAll('h3.group-label'))if([t('OD 显示与状态'),t('自动记忆与备份')].includes(label.textContent))label.remove();
 // v0.30.1：高级设置放到最下面。
 root.append(basic,compat,backup,sync,advanced);
 if(!$('debugSettingsV028')){const debug=wsEl(body(advanced),'section',null,'section');debug.id='debugSettingsV028';wsEl(debug,'h3',t('调试'));if(typeof showAppearanceLogV028==='function')wsButton(debug,t('参考照写入记录'),showAppearanceLogV028);}
  move($('debugSettingsV028'),compat);
 personaAvatarEditorV028($('personaPhoto'));renderPersonaProfiles();personaAvatarEditorV028($('chatPersonaFields'),true);
}
const bottomPinV028={chatId:null,active:false,frame:0,installed:false,lastY:0,lastTop:0,userUntil:0};
function releaseBottomPinV028(){bottomPinV028.active=false;}
function requestBottomPinV028(){
 if(!bottomPinV028.active||bottomPinV028.frame)return;
 bottomPinV028.frame=requestAnimationFrame(()=>{bottomPinV028.frame=0;const sc=$('chatScroll');if(bottomPinV028.active&&sc&&currentChat?.id===bottomPinV028.chatId&&!homeVisible){sc.scrollTop=sc.scrollHeight;bottomPinV028.lastTop=sc.scrollTop;}});
}
function installBottomPinV028(){
 if(!UI_FEATURES_V028.F)return;
 const sc=$('chatScroll'),content=$('chatContent');if(!sc||!content)return;
 if(bottomPinV028.chatId!==currentChat?.id||(globalThis.__mizukiPinRearmV0281&&currentChat)){globalThis.__mizukiPinRearmV0281=false;bottomPinV028.userUntil=0;bottomPinV028.chatId=currentChat?.id||null;bottomPinV028.active=!!currentChat;}
 if(!bottomPinV028.installed){
  bottomPinV028.installed=true;
  sc.addEventListener('wheel',event=>{bottomPinV028.userUntil=performance.now()+800;if(event.deltaY<0)releaseBottomPinV028();},{passive:true});
  sc.addEventListener('touchstart',event=>{bottomPinV028.lastY=event.touches[0]?.clientY||0;bottomPinV028.userUntil=performance.now()+1200;},{passive:true});
  sc.addEventListener('touchmove',event=>{const y=event.touches[0]?.clientY||0;if(y>bottomPinV028.lastY+3)releaseBottomPinV028();bottomPinV028.lastY=y;},{passive:true});
  sc.addEventListener('pointerdown',()=>{bottomPinV028.userUntil=performance.now()+1200;},{passive:true});
  sc.addEventListener('keydown',event=>{if(['ArrowUp','PageUp','Home'].includes(event.key))releaseBottomPinV028();});
  sc.addEventListener('scroll',()=>{if(performance.now()<bottomPinV028.userUntil&&sc.scrollTop<bottomPinV028.lastTop-3)releaseBottomPinV028();bottomPinV028.lastTop=sc.scrollTop;},{passive:true});
  content.addEventListener('click',event=>{if(event.target.closest('.chat-window-more,.transcript-more'))releaseBottomPinV028();},true);
  content.addEventListener('load',requestBottomPinV028,true);
  if(typeof ResizeObserver==='function'){const observer=new ResizeObserver(()=>{requestBottomPinV028();layoutStatusPanelsV028();});observer.observe(content);observer.observe(sc);}
  if(typeof addEventListener==='function'){addEventListener('resize',()=>{layoutStatusPanelsV028();requestBottomPinV028();});addEventListener('mizuki-shared-layout-v028',requestBottomPinV028);}
 }
 requestBottomPinV028();
}
function statusPanelV028(panel,hasMvu=false){
 if(panel.status===true||panel.statusRuleIds?.length)return true;
 if(!hasMvu)return false;
 // Only explicit panel roots qualify. A status badge nested in a game or an
 // opening screen does not turn the whole interface into a sidebar.
 let html=String(panel.html||'').replace(/<!--[\s\S]*?-->/g,'').replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/i,'').trim();
 html=html.replace(/^<!doctype[^>]*>\s*/i,'').replace(/^<html\b[^>]*>\s*/i,'');
 const marked=attributes=>{
  for(const match of attributes.matchAll(/(?:^|\s)(id|class|data-(?:mizuki|mvu)-status-panel)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gi)){
   const name=match[1].toLowerCase(),value=match[2]??match[3]??match[4]??'';
   if(name.startsWith('data-')&&!/^(?:false|0|off)$/i.test(value))return true;
   if(value.split(/\s+/).some(token=>/^(?:(?:character|mvu)[-_])?status(?:[-_]?(?:panel|bar|container|board|wrapper))?$/i.test(token)))return true;
  }
  return false;
 };
 const body=html.match(/^<body\b([^>]*)>\s*/i);if(body){if(marked(body[1]))return true;html=html.slice(body[0].length);}
 const root=html.match(/^<(?:section|aside|main|div)\b([^>]*)>/i);return !!root&&marked(root[1]);
}
function tavernMarkStatusPanelV028(host,panel,m){
 if(!UI_FEATURES_V028.G)return;
 if(!statusPanelV028(panel,typeof mvuEnabledV026==='function'&&mvuEnabledV026(currentCharacter,currentChat)))return;
 host.dataset.statusPanelV028='true';host.dataset.statusAnchorV028='';host.dataset.statusMessageV028=m.id;
}
let layoutStatusPanelsV028;
function uiLayoutV028(){installBottomPinV028();layoutStatusPanelsV028();requestBottomPinV028();}
const promptLayerNames={A:t('角色与规则'),B:t('常驻资料与记忆'),C:t('对话上下文'),D:t('本轮补充')};
function promptLayerLegend(parent){
 const legend=wsEl(parent,'details');wsEl(legend,'summary',t('高级 · 提示词分层代号'));
 wsEl(legend,'p',tList(Object.entries(promptLayerNames).map(([code,name])=>t('{name}（{code} 层）',{name,code}))), 'help');
}
// 兼容旧组装结果与冻结区的脚本注入块。这些值不是显示文案。
const legacyStabilityV028={stable:'稳定',frozen:'冻结',dynamic:'每轮变化'};
function assemblyLabelV028(block,chat,c){
 let id=String(block.id||'');
 const index=chat?.messages?.findIndex(m=>block.messageId!==undefined?block.messageId===m.id:id===m.id||id.endsWith(':'+m.id)||id.includes(m.id))??-1;
 if(index>=0){const m=chat.messages[index];id=t('第 {number} 条 · {speaker} · {text}',{number:index+1,speaker:m.role==='user'?t('你'):c?.displayName||c?.name||t('角色'),text:String(m.content||'').replace(/\s+/g,' ').slice(0,20)});}
 const stability=Object.keys(legacyStabilityV028).find(k=>legacyStabilityV028[k]===block.stability)||block.stability;
 const label={stable:t('对话开头定下，之后不变'),frozen:t('你手动修改时才会变'),dynamic:t('每轮都会变')}[stability]||block.stability;
 return t('{layer} · {id} · {label} · {count} 字',{layer:promptLayerNames[block.layer]||block.layer,id,label,count:fmtNumber(chars(typeof block.text==='string'?block.text:JSON.stringify(block.text)),{useGrouping:false})});
}
function ensureCardScriptRisks(role){
 const report=role.cardImportReport??={format:role.cardV2?.spec};
 report.scriptRisks??=scanCardScriptRisks(role);
}
const cardRiskLabels=[
 ['editHistory',t('修改聊天记录'),t('可能请求修改聊天记录'),t('脚本可能请求切换开场白或修改消息，需要单独授权。')],
 ['code',t('远程或动态代码'),t('可能加载或生成代码'),t('信任模式下，从网上下载或临时生成的代码可能读到这段对话。')],
 ['host',t('改宿主页面'),t('可能改动页面'),t('脚本尝试访问外层页面，可能改动你看到的内容或按钮。')],
 ['network',t('联网'),t('可能联网'),t('脚本可能向其他网站发送数据，包括这段对话里的内容。')],
 ['frame',t('嵌入外部网页'),t('可能嵌入外部网页'),t('卡片里可能显示其他网站的内容，请谨慎填写个人信息。')],
 ['media',t('外部图片和媒体'),t('可能加载外部图片或媒体'),t('加载时，图片或媒体所在的网站能看到你的 IP 地址。')],
 ['unsupported',t('未实现的接口'),t('部分功能可能用不了'),t('当前版本没有提供这些接口，依赖它们的功能可能用不了。')],
 ['storage',t('本地存储'),t('尝试读写本地存储'),t('脚本可能尝试在浏览器里读取或保存数据。')]
];
function cardScriptRiskSummary(risks){
 const parts=[];
 for(const [key,,brief] of cardRiskLabels){
  const row=risks[key];if(!row?.count)continue;
  const n=row.domainCount??row.domains?.length;
  if(key==='code'&&n)parts.push(t('可能从网上加载代码'));
  else if(key==='network'&&n)parts.push(t('{brief}（{minimum}{count} 个外部网站{inferred}）',{brief,minimum:!row.domainCount&&n===10?t('至少 '):'',count:fmtNumber(n,{useGrouping:false}),inferred:row.inferred?t('，其中部分为推断'):''}));
  else if(key==='frame'&&n)parts.push(t('{brief}（{count} 个网站）',{brief,count:fmtNumber(n,{useGrouping:false})}));
  else if(key==='media'&&row.images){
   parts.push(t('可能加载外部图片（{count} 处，会向图床暴露你的 IP）',{count:fmtNumber(row.images,{useGrouping:false})}));
   if(row.count>row.images)parts.push(t('可能加载其他外部媒体'));
  }else parts.push(brief);
 }
 if(!parts.length&&risks.urls)parts.push(t('卡的脚本或正则含有外部网址（{count} 个网站）',{count:fmtNumber(risks.urls.count,{useGrouping:false})}));
 return parts.length?t('这张卡{risks}。',{risks:tList(parts)}):'';
}
function renderCardScriptRisks(body,risks){
 if(!risks||!cardScriptRiskSummary(risks))return;
 const section=wsEl(body,'section',null,'section');
 section.style.overflowWrap='anywhere';
 const title=wsEl(section,'h3',t('运行脚本前请注意'));
 wsEl(section,'p',t('以下是卡片文字中找到的线索，实际行为取决于脚本和授权。'),'help');
 for(const [key,label,,meaning] of cardRiskLabels){
  const row=risks[key];if(!row?.count)continue;
  const item=wsEl(section,'p');
  wsEl(item,'strong',t('{label} · {count} 处',{label,count:fmtNumber(row.count,{useGrouping:false})}));
  item.append('　'+meaning);
  if(row.calls)wsEl(section,'p',tList(Object.entries(row.calls).map(([name,n])=>name+' × '+n)),'help');
  if(row.domains?.length)wsEl(section,'p',row.inferred?t('候选域名（其中部分为推断）：{domains}',{domains:tList(row.domains)}):t('外部域名：{domains}',{domains:tList(row.domains)}),'help');
  if(row.sources?.length)wsEl(section,'p',t('来源：{sources}',{sources:tList(row.sources)}),'help');
 }
 if(risks.urls){
  wsEl(section,'strong',t('外部网址 · {count} 个网站',{count:fmtNumber(risks.urls.count,{useGrouping:false})}));
  wsEl(section,'p',tList(risks.urls.top.map(([host,n])=>host+' × '+n)),'help');
 }
 return title;
}
function importSummaryV028(body,report,c){
 const data=c?.cardV2?.data||{},entries=TavernWorldbookV025.normalizeEntries(data.character_book?.entries||[]),templates=entries.filter(row=>row.ejsSkipped).length;
 const regex=(data.extensions?.regex_scripts||[]).filter(row=>row&&typeof row==='object'),counts={display:0,prompt:0,both:0,archive:0};
 for(const row of regex)counts[row.markdownOnly&&row.promptOnly?'both':row.markdownOnly?'display':row.promptOnly?'prompt':'archive']++;
 const scripts=MizukiPluginFormatV026.scripts(c),hasFrontend=MizukiPluginFormatV026.textFields(c).some(MizukiPluginFormatV026.frontend);
 wsEl(body,'p',t('能正常用的：角色设定{lorebook}{regex}',{lorebook:entries.length?t('、世界书 {count} 条',{count:fmtNumber(entries.length-templates,{useGrouping:false})}):'',regex:regex.length?t('、正则 {count} 条（显示 {display} / 提示词 {prompt} / 两者 {both} / 存档 {archive}）',{count:fmtNumber(regex.length,{useGrouping:false}),display:fmtNumber(counts.display,{useGrouping:false}),prompt:fmtNumber(counts.prompt,{useGrouping:false}),both:fmtNumber(counts.both,{useGrouping:false}),archive:fmtNumber(counts.archive,{useGrouping:false})}):''}));
 const limits=[];
 if(templates)limits.push(t('{count} 条 EJS 模板世界书仅保留原文',{count:fmtNumber(templates,{useGrouping:false})}));
 const missing=report.scriptRisks?.unsupported?.calls;
 if(missing)limits.push(t('依赖 {names} 的功能可能用不了',{names:tList(Object.keys(missing))}));
 if(report.unsupported?.length)limits.push(t('具体限制见下方技术明细'));
 wsEl(body,'p',t('暂时不生效的：{limits}。',{limits:limits.join(slothLanguage==='en'?'; ':'；')||(scripts.length||hasFrontend?t('脚本需要授权后才能运行'):t('未发现不兼容的功能'))}));
 wsEl(body,'p',t('需要你做的：下一步，{action}',{action:scripts.length||hasFrontend?t('点击“一键准备好这张卡”，核对脚本和信任模式授权。'):t('可直接开始对话；兼容设置可按需调整。')}));
 if(typeof mvuAuxRecommendationV028==='function'&&mvuAuxRecommendationV028(c))wsEl(body,'p',t('建议：变量由辅助模型更新（每轮额外请求，需确认）。可在“一键准备好这张卡”中选择开启。'),'help');
 const large=scripts.map(s=>({name:s.name||s.id,bytes:new TextEncoder().encode(s.code||s.content||'').length})).filter(s=>s.bytes>1048576);
 for(const row of large)wsEl(body,'p',t('较大脚本「{name}」：{size} MiB，可能影响加载速度。',{name:row.name,size:(row.bytes/1048576).toFixed(2)}),'help');
}
const uiPreviousRenderChatV028=renderChat;
renderChat=function(){const value=uiPreviousRenderChatV028.apply(this,arguments);uiLayoutV028();refreshRoleSprites();return value;};
const uiPreviousRenderSettingsV028=renderSettings;
renderSettings=function(){const value=uiPreviousRenderSettingsV028.apply(this,arguments);settingsLayoutV028();return value;};
const uiPreviousPersonaV028=renderPersona;
renderPersona=function(){const value=uiPreviousPersonaV028.apply(this,arguments);if(!UI_FEATURES_V028.F)return value;personaAvatarEditorV028($('chatPersonaFields'),true);$('chatPersonaFields').querySelector('[data-persona-avatar-v028]')?.updateAvatarV028();return value;};

if(document.body?.dataset)document.body.dataset.uiV028=Object.keys(UI_FEATURES_V028).filter(key=>UI_FEATURES_V028[key]).join(' ');

function resourceDomainsV028(card){
 const found=new Set(),add=url=>{try{const u=new URL(url);if(/^https?:$/.test(u.protocol)&&!u.username&&!u.password)found.add(u.origin);}catch{}};
 const scriptTexts=MizukiPluginFormatV026.scripts(card).map(row=>row.code);
 for(const source of MizukiPluginFormatV026.textFields(card)){
  for(const hit of source.matchAll(/<(?:script|img|iframe|audio|video|source|link)\b[^>]*\b(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi))add(hit[1]);
  for(const hit of source.matchAll(/url\(\s*["']?(https?:\/\/[^\s"')]+)["']?\s*\)/gi))add(hit[1]);
  for(const hit of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi))scriptTexts.push(hit[1]);
 }
 for(const source of scriptTexts)for(const hit of source.matchAll(/https?:\/\/[^\s'"<>`\\)\]}]+/g))add(hit[0]);
 return [...found].sort().slice(0,100);
}
const uiPreviousShowChatV028=wsShowChat;
wsShowChat=function(path){const opening=homeVisible||!String(wsPage||'').startsWith('chat/');const value=uiPreviousShowChatV028.apply(this,arguments);if(UI_FEATURES_V028.F&&opening){bottomPinV028.chatId=currentChat?.id;bottomPinV028.active=!!currentChat;}uiLayoutV028();return value;};


