/* v0.25: progressively disclosed, keyboard-accessible compatibility controls. */
function tavernFieldV025(parent,label,value,{type='text',rows=3,min,max}={}){
 const field=wsEl(parent,'label',null,'field');wsEl(field,'span',label);
 const input=wsEl(field,type==='textarea'?'textarea':'input');if(type!=='textarea')input.type=type;
 input.setAttribute('aria-label',label);if(type==='textarea')input.rows=rows;
 if(min!==undefined)input.min=min;if(max!==undefined)input.max=max;input.value=value??'';return input;
}
function tavernCheckV025(parent,label,checked){const field=wsEl(parent,'label',null,'check'),input=wsEl(field,'input');input.type='checkbox';input.checked=!!checked;field.append(document.createTextNode(label));return input;}
function tavernSelectV025(parent,label,value,options){const field=wsEl(parent,'label',null,'field');wsEl(field,'span',label);const input=wsEl(field,'select');input.setAttribute('aria-label',label);for(const [v,t] of options)wsEl(input,'option',t).value=v;input.value=value;return input;}
async function tavernSaveRoleV025(c,mutate){
 if(!idle())return;await roleWriteV027(c.id,latest=>{mutate(latest);latest.scriptPermission||='ask';});await reloadCharacters();if(currentChat){tavernWorldTurnsV025.delete(currentChat);delete currentChat.tavernPromptCache;}
 showToast(t('已保存。'));await wsRender();tavernRenderQuickBarV025();if(currentChat&&currentCharacter?.id===c.id)renderChat();
}
function tavernReportV025(title,lines){const {dialog,body}=companionFeedbackDialog(title);for(const line of lines)wsEl(body,'p',line,'help');if(!lines.length)wsEl(body,'p',t('导入完成。'));dialog.showModal();}
function tavernFileV025(onRead){const input=document.createElement('input');input.type='file';input.accept='.json,application/json';input.hidden=true;document.body.append(input);input.onchange=()=>runUI(async()=>{try{const file=input.files?.[0];if(!file)return;if(file.size>4*1024*1024)throw appError(t('JSON 超过 4 MB，请精简后导入。'));await onRead(await file.text(),file.name);}finally{input.remove();}});input.addEventListener('cancel',()=>input.remove(),{once:true});input.click();}
function tavernRegexEditorV025(parent,c=null){
 const global=!c,group=wsEl(parent,'details',null,'section tavern-regex-group'),heading=wsEl(group,'summary',t('正则')),section=wsEl(group,'div',null,'tavern-regex-editor');
 wsEl(section,'p',global?t('先执行全局正则，再执行角色正则。陪伴角色默认关闭，需要在角色高级设置中开启。'):t('存档、显示与请求分别处理。只改显示的结果不会发送给模型。'),'help');
 const list=wsEl(section,'div',null,'tavern-editor-list'),source=global?state.settings.tavernRegex||[]:c.cardV2?.data?.extensions?.regex_scripts||[],rows=[];
 const updateCount=()=>{
  const scripts=[...list.children].map(node=>node.readTavernRow());
  const skipped=scripts.filter(s=>{
   if(s.disabled)return false;
   if(!s.findRegex||!s.placement.length||s.replaceString.length>TavernRegexV025.LIMITS.replacement)return true;
   const pattern=TavernRegexV025.parsePattern(s.findRegex);if(pattern.error)return true;
   if(s.substituteRegex===2&&s.findRegex.includes('{{'))return false;
   try{new RegExp(pattern.source,pattern.flags);return false;}catch{return true;}
  }).length;
  heading.textContent=t('{label} · 共 {n} 条 · 启用 {enabled} 条 · 跳过 {skipped} 条',{label:global?t('全局正则'):t('正则'),n:scripts.length,enabled:scripts.filter(s=>!s.disabled).length,skipped});
 };
 list.addEventListener('input',updateCount);
 new MutationObserver(updateCount).observe(list,{childList:true});
 const addRow=raw=>{
  const script=TavernRegexV025.normalize(raw),box=wsEl(list,'details',null,'advanced tavern-regex-row'),title=wsEl(box,'summary',script.scriptName+' · '+TavernRegexV025.cacheImpact(script)),body=wsEl(box,'div',null,'advanced-body');
  const enabled=tavernCheckV025(body,t('启用这条正则'),!script.disabled),name=tavernFieldV025(body,t('正则名称'),script.scriptName),find=tavernFieldV025(body,t('查找正则'),script.findRegex,{type:'textarea'}),replace=tavernFieldV025(body,t('替换文本'),script.replaceString,{type:'textarea',rows:5});
  const placement=wsEl(body,'div',null,'tavern-check-grid'),positions=[[t('用户输入'),1],[t('AI 输出'),2],[t('快捷命令'),3],[t('世界书'),5],[t('推理内容'),6]].map(([label,value])=>[value,tavernCheckV025(placement,label,script.placement.includes(value))]);
  const mode=tavernSelectV025(body,t('处理方式'),script.markdownOnly&&script.promptOnly?'both':script.markdownOnly?'display':script.promptOnly?'prompt':'archive',[
   ['archive',t('写入存档时处理一次')],['display',t('只改显示')],['prompt',t('只改提示词')],['both',t('同时改显示和提示词（不改存档）')]]);
  const onEdit=tavernCheckV025(body,t('编辑消息时也执行'),script.runOnEdit),sub=tavernSelectV025(body,t('查找正则中的宏'),String(script.substituteRegex),[['0',t('不替换')],['1',t('替换宏')],['2',t('替换宏并转义正则字符')]]);
  const range=wsEl(body,'div',null,'grid'),min=tavernFieldV025(range,t('最小深度'),script.minDepth??'',{type:'number',min:-1,max:99999}),max=tavernFieldV025(range,t('最大深度'),script.maxDepth??'',{type:'number',min:-1,max:99999});
  const trims=tavernFieldV025(body,t('捕获内容去除的字符串（每行一个）'),script.trimStrings.join('\n'),{type:'textarea'});
  const impact=wsEl(body,'p',t('缓存影响：{impact}',{impact:TavernRegexV025.cacheImpact(script)}),'help');
  const read=()=>({...script,id:script.id||uid(),scriptName:name.value||'未命名正则',findRegex:find.value,replaceString:replace.value,placement:positions.filter(([,el])=>el.checked).map(([v])=>v),disabled:!enabled.checked,
   markdownOnly:['display','both'].includes(mode.value),promptOnly:['prompt','both'].includes(mode.value),runOnEdit:onEdit.checked,substituteRegex:Number(sub.value),minDepth:min.value===''?null:Number(min.value),maxDepth:max.value===''?null:Number(max.value),trimStrings:trims.value.split(/\r?\n/).filter(Boolean)});
  for(const field of [name,mode,min,max])field.addEventListener('input',()=>{title.textContent=name.value+' · '+TavernRegexV025.cacheImpact(read());impact.textContent=t('缓存影响：{impact}',{impact:TavernRegexV025.cacheImpact(read())});});
  const actions=wsEl(body,'div',null,'actions');wsButton(actions,t('上移'),()=>{if(box.previousElementSibling)list.insertBefore(box,box.previousElementSibling);});wsButton(actions,t('下移'),()=>{if(box.nextElementSibling)list.insertBefore(box.nextElementSibling,box);});wsButton(actions,t('删除正则'),()=>box.remove(),'danger');box.readTavernRow=read;rows.push(box);return box;
 };
 for(const script of source)addRow(script);updateCount();
 const read=()=>[...list.children].map(row=>row.readTavernRow());
 const actions=wsEl(section,'div',null,'actions');wsButton(actions,t('添加正则'),()=>{const row=addRow({id:uid(),scriptName:'新正则',placement:[2],markdownOnly:true});row.open=true;});
 wsButton(actions,t('导入正则'),()=>tavernFileV025(async text=>{const r=TavernRegexV025.importScripts(text);for(const script of r.scripts)addRow(script);tavernReportV025(t('正则导入报告'),[t('已加入 {n} 条，请点“保存正则”保存。',{n:r.scripts.length}),...r.warnings]);}));
 wsButton(actions,t('导出正则'),()=>downloadJSON(read(),(global?t('全局@@文件名'):cleanFilename(c.name))+t('_正则_v0.36.0.json')));
 wsButton(actions,t('保存正则'),async()=>{const scripts=read();for(const script of scripts)if(script.minDepth!==null&&script.maxDepth!==null&&script.maxDepth>=0&&script.minDepth>script.maxDepth)throw appError(t('最小深度不能大于最大深度。'));
  if(global){state.settings.tavernRegex=scripts;await persistSettings();showToast(t('全局正则已保存。'));}
  else await tavernSaveRoleV025(c,latest=>{latest.cardV2.data.extensions={...(latest.cardV2.data.extensions||{}),regex_scripts:scripts};latest.tavern={...tavernPrefsV025(latest),htmlPanels:tavernPrefsV025(latest).htmlPanels??scripts.some(r=>r.markdownOnly)};});
 },'primary');
 return section;
}
function tavernQuickEditorV025(parent,c=null){
 const global=!c,section=wsEl(parent,'section',null,'section tavern-quick-editor');wsEl(section,'h3',global?t('全局快捷回复'):t('角色快捷回复'));
 wsEl(section,'p',t('拖动条目可以排序，也可以用上移、下移。角色按钮显示在全局按钮之前。填入文字中的宏在发送时求值。'),'help');
 const list=wsEl(section,'div',null,'tavern-editor-list');let dragged=null;
 const addRow=raw=>{
  const row=TavernQuickRepliesV025.normalize(raw),box=wsEl(list,'details',null,'advanced tavern-quick-row');box.draggable=true;box.dataset.quickId=row.id;wsEl(box,'summary',t('{label}{disabled}',{label:row.label,disabled:row.disabled?t('（禁用）'):''}));
  const body=wsEl(box,'div',null,'advanced-body'),label=tavernFieldV025(body,t('按钮标签'),row.label),title=tavernFieldV025(body,t('按钮说明'),row.title),content=tavernFieldV025(body,t('快捷回复内容'),row.content,{type:'textarea',rows:4});
  const behavior=tavernSelectV025(body,t('按钮行为'),row.behavior,[['send',t('直接发送')],['fill',t('填进输入框')],['insert',t('插到光标处')]]),hidden=tavernCheckV025(body,t('隐藏按钮'),row.hidden),disabled=tavernCheckV025(body,t('禁用按钮'),row.disabled);
  if(row.disabledReason)wsEl(body,'p',row.disabledReason,'help');if(row.ignoredAutoTriggers?.length)wsEl(body,'p',t('自动触发未启用。'),'help');
  label.oninput=()=>{box.querySelector('summary').textContent=label.value||t('快捷回复');};
  box.readTavernRow=()=>({...clone(raw||{}),...row,id:row.id||uid(),label:label.value||'快捷回复',title:title.value,content:content.value,behavior:behavior.value,hidden:hidden.checked,disabled:disabled.checked});
  box.addEventListener('dragstart',e=>{if(e.target!==box&&e.target.closest('input,textarea,select')){e.preventDefault();return;}dragged=box;e.dataTransfer?.setData('text/plain',box.dataset.quickId);});
  box.addEventListener('dragover',e=>{if(dragged&&dragged!==box)e.preventDefault();});box.addEventListener('drop',e=>{e.preventDefault();if(dragged&&dragged!==box)list.insertBefore(dragged,box);dragged=null;});box.addEventListener('dragend',()=>{dragged=null;});
  const actions=wsEl(body,'div',null,'actions');wsButton(actions,t('上移'),()=>{if(box.previousElementSibling)list.insertBefore(box,box.previousElementSibling);});wsButton(actions,t('下移'),()=>{if(box.nextElementSibling)list.insertBefore(box.nextElementSibling,box);});wsButton(actions,t('删除按钮'),()=>box.remove(),'danger');return box;
 };
 for(const row of global?state.settings.quickReplies||[]:c.quickReplies||[])addRow(row);
 const read=()=>[...list.children].map(row=>row.readTavernRow());const actions=wsEl(section,'div',null,'actions');
 wsButton(actions,t('添加快捷回复'),()=>{const row=addRow({id:uid(),label:'新按钮',content:'',behavior:'fill'});row.open=true;});
 wsButton(actions,t('导入快捷回复'),()=>tavernFileV025(async text=>{const r=TavernQuickRepliesV025.importCollection(text);for(const row of r.buttons)addRow(row);tavernReportV025(t('快捷回复导入报告'),[t('已加入 {n} 个按钮，请点“保存快捷回复”保存。',{n:r.buttons.length}),...r.warnings]);}));
 wsButton(actions,t('导出快捷回复'),()=>downloadJSON({version:1,name:global?'全局':c.name,buttons:read()},(global?t('全局@@文件名'):cleanFilename(c.name))+t('_快捷回复_v0.36.0.json')));
 wsButton(actions,t('保存快捷回复'),async()=>{
  const rows=read().map((row,i)=>({...row,...TavernQuickRepliesV025.normalize(row,i)}));
  if(global){state.settings.quickReplies=rows;await persistSettings();showToast(t('全局快捷回复已保存。'));tavernRenderQuickBarV025();}
  else await tavernSaveRoleV025(c,latest=>{latest.quickReplies=rows;});
 },'primary');return section;
}
function tavernRenderRoleV025(parent,c){
 const advanced=wsEl(parent,'details',null,'advanced tavern-role');wsEl(advanced,'summary',t('高级 · 酒馆兼容'));const body=wsEl(advanced,'div',null,'advanced-body'),prefs=tavernPrefsV025(c),companion=c.mode==='companion';
 const basic=wsEl(body,'section',null,'section');wsEl(basic,'h3',t('宏与显示'));
 const macros=tavernHasV025('A')?tavernCheckV025(basic,companion?t('在陪伴消息与提示词中启用宏'):t('启用酒馆宏'),companion?prefs.companionMacros===true:prefs.macros!==false):null;
 const dynamic=tavernSelectV025(basic,t('卡字段里的动态宏'),prefs.dynamicPolicy||'tail',[['tail',t('当前值放到请求末尾（推荐）')],['freeze',t('对话开始时冻结，以后不变')]]);
 const regex=tavernHasV025('B')?tavernCheckV025(basic,companion?t('在陪伴对话中启用正则'):t('启用正则'),companion?prefs.companionRegex===true:prefs.regex!==false):null;
 const panels=tavernHasV025('B')?tavernCheckV025(basic,t('允许这张卡显示 HTML 面板'),prefs.htmlPanels!==false):null;
 wsEl(basic,'p',t('静态宏保留在前缀；随机与骰子结果随对话冻结；当前时间、变量等值放在末尾。消息发送后保存的是已经处理的文字。'),'help');
 if(companion)wsEl(basic,'p',t('陪伴模式默认关闭宏与正则。世界书调取沿用图书管理员。'),'help');
 wsButton(basic,t('保存兼容设置'),()=>tavernSaveRoleV025(c,latest=>{latest.tavern={...tavernPrefsV025(latest),dynamicPolicy:dynamic.value,...(macros?{[companion?'companionMacros':'macros']:macros.checked}:{}),...(regex?{[companion?'companionRegex':'regex']:regex.checked}:{}),...(panels?{htmlPanels:panels.checked}:{})};}),'primary');
 if(!companion&&tavernHasV025('D')){
  const section=wsEl(body,'section',null,'section');wsEl(section,'h3',t('世界书调取'));const mode=tavernSelectV025(section,t('资料调取方式'),tavernWorldModeV025(c,null),[['librarian',t('图书管理员（沿用原设置）')],['tavern',t('酒馆规则')],['both',t('两者都用')]]);
  wsEl(section,'p',t('常驻条目进入 C 层；关键词触发条目进入 D 层。合用时先确定酒馆条目，剩余名额交给图书管理员；触发条目与图书管理员资料共用最多 6 条，常驻条目另计。'),'help');
  const budget=tavernFieldV025(section,t('世界书预算（字）'),tavernWorldBudgetV027(c),{type:'number',min:0,max:2000000});
  wsEl(section,'p',t('常驻条目每轮都会发送（走缓存），触发条目只在命中时发送。常驻预算在新的对话生效。合用时，常驻条目单用此字数预算。触发条目与图书管理员资料共用最多 6 条，按检索设置的字数计。'),'help');
  wsButton(section,t('保存调取方式'),()=>tavernSaveRoleV025(c,latest=>{const worldBudgetChars=Number(budget.value);
   if(!budget.value.trim()||!Number.isInteger(worldBudgetChars)||!budget.validity.valid)throw appError(t('请输入 0 到 2000000 的整数字数。'));
   latest.tavern={...tavernPrefsV025(latest),worldMode:mode.value,worldBudgetChars};}));
  const normalized=TavernWorldbookV025.normalizeEntries(tavernWorldEntriesV025(c));
  const depthRows=normalized.filter(e=>e.position===4),depthGroup=wsEl(section,'details',null,'advanced tavern-world-depth-v0291');
  wsEl(depthGroup,'summary',t('世界书插入深度 · {n} 条 · 原始深度超过 4 的条目共 {deep} 条',{n:depthRows.length,deep:depthRows.filter(e=>e.depth>4).length}));
  wsEl(depthGroup,'p',t('扫描深度决定查找关键词的消息范围，插入深度决定资料放在请求中的位置。'),'help');
  for(const entry of depthRows){
   const row=wsEl(depthGroup,'div',null,'section');wsEl(row,'p',t('{title} · 扫描深度 {scan} · 原始插入深度 {depth}',{title:entry.title,scan:entry.scanDepth??t('沿用世界书'),depth:entry.depth}),'help');
   if(entry.depth<=4)continue;
   const allow=tavernCheckV025(row,t('允许「{title}」的深度超过 4（最多 10）',{title:entry.title}),Number(prefs.depthLimits?.[entry.id])>4);
   wsButton(row,t('保存此条深度上限'),()=>tavernSaveRoleV025(c,latest=>{latest.tavern={...tavernPrefsV025(latest),depthLimits:{...(tavernPrefsV025(latest).depthLimits||{}),[entry.id]:allow.checked?10:4}};}));
  }
 }
 if(!companion&&tavernHasV025('C')){
  const section=wsEl(body,'section',null,'section');wsEl(section,'h3',t('深度注入'));const d=tavernDepthV025(c)||{};
  const enabled=tavernCheckV025(section,t('启用深度注入'),prefs.depthEnabled!==false),prompt=tavernFieldV025(section,t('深度注入文字'),d.prompt||'',{type:'textarea',rows:4}),depth=tavernFieldV025(section,t('插在倒数第几条消息前'),d.depth??0,{type:'number',min:0,max:10});
  const role=tavernSelectV025(section,t('注入身份'),typeof d.role==='string'?d.role:['system','user','assistant'][Number(d.role)]||'system',[['system','system'],['user','user'],['assistant','assistant']]);
  const allow=tavernCheckV025(section,t('允许这条注入超过 4（最多 10）'),Number(prefs.depthLimit)>4),warning=wsEl(section,'p','','help');
  const update=()=>{const n=Math.max(0,Number(depth.value)||0);warning.textContent=t('{hint} 当前有效深度：{depth}',{hint:n>4?t('深度大于 4 会降低缓存命中。'):t('深度 0 放在请求末尾。'),depth:Math.min(n,allow.checked?10:4)});};depth.oninput=update;allow.onchange=update;update();
  wsButton(section,t('保存深度注入'),()=>tavernSaveRoleV025(c,latest=>{if(!Number.isFinite(Number(depth.value))||Number(depth.value)<0)throw appError(t('请填写有效深度。'));latest.cardV2.data.extensions={...(latest.cardV2.data.extensions||{}),depth_prompt:{...d,prompt:prompt.value,depth:Math.min(10,Math.trunc(Number(depth.value))),role:role.value}};latest.tavern={...tavernPrefsV025(latest),depthEnabled:enabled.checked,depthLimit:allow.checked?10:4};}));
 }
 if(tavernHasV025('B'))tavernRegexEditorV025(body,c);
 if(tavernHasV025('E'))tavernQuickEditorV025(body,c);
 const diagnostics=currentChat?.characterId===c.id?currentChat.tavernDiagnostics||[]:[];
 if(diagnostics.length){const section=wsEl(body,'section',null,'section');wsEl(section,'h3',t('兼容处理记录'));for(const row of diagnostics.slice(-12))wsEl(section,'p',row.message||String(row),'help');}
}
function tavernRenderGlobalV025(){
 if(!tavernHasV025('B')&&!tavernHasV025('E'))return;
 const parent=$('advancedSettings')?.querySelector('.advanced-body');if(!parent)return;
 $('tavernGlobalSettingsV025')?.remove();const host=wsEl(parent,'details',null,'advanced');host.id='tavernGlobalSettingsV025';wsEl(host,'summary',t('酒馆兼容 · 全局正则与快捷回复'));
 const body=wsEl(host,'div',null,'advanced-body');if(tavernHasV025('B'))tavernRegexEditorV025(body);if(tavernHasV025('E'))tavernQuickEditorV025(body);
}
async function tavernViewVariablesV025(c){
 let chat=currentChat?.characterId===c.id?currentChat:null;
 if(!chat){const all=await db.listChats({characterId:c.id});const latest=all.find(x=>!x.archivedAt);if(latest)chat=await db.getChat(latest.id);}
 const {dialog,body}=companionFeedbackDialog(t('查看变量'));
 wsEl(body,'p',chat?t('对话：{title}',{title:chat.title||t('新的对话')}):t('这个角色还没有对话。可以先查看全局变量。'),'help');
 const local=tavernFieldV025(body,t('对话变量（JSON 对象）'),JSON.stringify(chat?.tavernVariables||{},null,2),{type:'textarea',rows:6});local.disabled=!chat;
 const global=tavernFieldV025(body,t('全局变量（JSON 对象）'),JSON.stringify(state.settings.tavernGlobalVariables||{},null,2),{type:'textarea',rows:6});
 wsEl(body,'p',t('对话变量的修改记在当前最后一条消息上。删除或回到较早位置时会回滚；全局变量跨对话保留。'),'help');
 wsButton(body,t('保存变量'),async()=>{if(!idle())return;let a,b;try{a=JSON.parse(local.value);b=JSON.parse(global.value);}catch{throw appError(t('请填写有效 JSON 对象。'));}
  for(const v of [a,b])if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>['__proto__','constructor','prototype'].includes(k)))throw appError(t('变量必须是普通 JSON 对象，不能包含保留名称。'));
  state.settings.tavernGlobalVariables=b;if(chat){chat.tavernVariables=a;TavernMacrosV025.captureVariables(chat,chat.messages.at(-1));chat.tavernUsed=true;await persistChat(chat);}await persistSettings();dialog.close();showToast(t('变量已保存。'));
 },'primary');dialog.showModal();
}
async function tavernRenderAssemblyV025(body,c){
 let chat=currentChat?.characterId===c.id?currentChat:null;if(!chat){const all=await db.listChats({characterId:c.id});if(all[0])chat=await db.getChat(all[0].id);}
 wsEl(body,'h2',t('提示词组装'));if(!chat){wsEl(body,'p',t('先开始一段对话，再查看这段对话的实际组装。'),'help');return;}
 const preview=clone(chat);await tavernPreparePromptRegexV029(preview,{preview:true});promptMessages(preview,{showLore:false,preview:true});const assembly=tavernAssemblyV025.get(preview);
 if(!assembly){wsEl(body,'p',t('本段对话没有启用新兼容功能，沿用原来的 A / B / C / D 组装。'),'help');return;}
 const cacheHelp=wsEl(body,'details',null,'assembly-help-v028');wsEl(cacheHelp,'summary',t('? 为什么要尽量保持对话开头不变'));wsEl(cacheHelp,'p',t('相同的前缀更容易命中服务商缓存。对话开头定下的内容会一直保留；冻结值首次求值后存档，你手动修改才改变；每轮动态资料放在请求末尾。'),'help');
 for(const block of assembly.blocks){const row=wsEl(body,'details',null,'advanced tavern-assembly-row');wsEl(row,'summary',assemblyLabelV028(block,chat,c));const pre=wsEl(row,'pre',typeof block.text==='string'?block.text:JSON.stringify(block.text,null,2),'hidden-field');pre.style.whiteSpace='pre-wrap';}
 for(const d of preview.tavernDiagnostics||[])wsEl(body,'p',d.message||String(d),'help');
 tavernShowWorldBudgetV027(body,assembly.world);
 wsButton(body,t('复制完整请求消息'),async()=>{await navigator.clipboard.writeText(JSON.stringify(assembly.messages,null,2));showToast(t('已复制。'));});
}
function tavernCommandNoticeV025(text){let el=$('tavernCommandNoticeV025');if(!el){const box=$('messageBox');if(!box?.parentElement)return;el=wsEl(box.parentElement,'small',null,'help');el.id='tavernCommandNoticeV025';el.setAttribute('role','status');}el.textContent=text;el.hidden=!text;}
function tavernCloseCommandMenuV025(clearNotice=true){const menu=$('tavernCommandMenuV025');if(menu)menu.hidden=true;const notice=$('tavernCommandNoticeV025');if(clearNotice&&notice){notice.textContent='';notice.hidden=true;}}
function tavernQuickButtonsV025(){return [...(currentCharacter?.quickReplies||[]),...(state.settings.quickReplies||[])].filter(r=>r&&!r.hidden&&!r.isHidden);}
async function tavernClickQuickV025(button){
 if(!idle()||!currentChat||button.disabled||tavernCommandBusyV025)return;
 tavernCloseCommandMenuV025();
 const box=$('messageBox');let text=safe(button.content??button.message);
 if(button.injectInput&&box.value)text=button.placeBeforeInput?text+' '+box.value:box.value+' '+text;
 if(button.behavior==='send'&&TavernQuickRepliesV025.parse(text).isCommand){tavernCommandBusyV025=true;try{await tavernExecuteCommandsV025(text);}finally{tavernCommandBusyV025=false;tavernRenderQuickBarV025();}return;}
 tavernComposerMacroV025.add(currentChat);
 if(button.behavior==='insert'){const start=box.selectionStart??box.value.length,end=box.selectionEnd??start;box.value=box.value.slice(0,start)+text+box.value.slice(end);box.focus();box.setSelectionRange?.(start+text.length,start+text.length);}
 else box.value=text;
 growBox();box.focus();if(button.behavior==='send'){tavernSendLiteralV025=true;try{await send();}finally{tavernSendLiteralV025=false;}}
}
function tavernRenderQuickBarV025(){
 if(!tavernHasV025('E'))return;
 const host=$('composerWrap'),composer=host?.querySelector('.composer');if(!host||!composer)return;
 let bar=$('tavernQuickBarV025');const buttons=tavernQuickButtonsV025();
 if(!buttons.length||!currentChat||currentChat.sourceTranscript){if(bar)bar.hidden=true;return;}
 if(!bar){bar=document.createElement('div');bar.id='tavernQuickBarV025';bar.className='tavern-quick-bar';host.insertBefore(bar,composer);}
 bar.hidden=false;bar.replaceChildren();const collapse=wsButton(bar,'⚡',async()=>{state.settings.quickRepliesCollapsed=!state.settings.quickRepliesCollapsed;await persistSettings();tavernRenderQuickBarV025();},'tavern-quick-toggle');collapse.setAttribute('aria-label',state.settings.quickRepliesCollapsed?t('展开快捷回复'):t('收起快捷回复'));collapse.setAttribute('aria-expanded',String(!state.settings.quickRepliesCollapsed));
 const strip=wsEl(bar,'div',null,'tavern-quick-strip');strip.hidden=!!state.settings.quickRepliesCollapsed;
 for(const qr of buttons){const b=wsButton(strip,qr.label||t('快捷回复'),()=>tavernClickQuickV025(qr));b.disabled=loading||tavernCommandBusyV025||qr.disabled;b.title=qr.disabledReason||qr.title||'';b.dataset.quickId=qr.id;
  let longPress; b.addEventListener('pointerdown',()=>{if(qr.title)longPress=setTimeout(()=>showToast(qr.title),550);});for(const ev of ['pointerup','pointercancel','pointerleave'])b.addEventListener(ev,()=>clearTimeout(longPress));}
}
function tavernInitComposerV025(){
 if(!tavernHasV025('E'))return;const box=$('messageBox');if(!box||box.dataset.tavernCommands)return;box.dataset.tavernCommands='true';
 const menu=document.createElement('div');menu.id='tavernCommandMenuV025';menu.className='tavern-command-menu';menu.hidden=true;menu.setAttribute('aria-label',t('命令补全'));box.parentElement.append(menu);
 box.addEventListener('input',()=>{tavernCloseCommandMenuV025();if(!box.value&&currentChat)tavernComposerMacroV025.delete(currentChat);const match=/^\/([A-Za-z]*)$/.exec(box.value.trim());menu.replaceChildren();if(!match){menu.hidden=true;return;}const matches=Object.entries(TavernQuickRepliesV025.COMMANDS).filter(([name])=>name.startsWith(match[1].toLowerCase()));menu.hidden=!matches.length;
  for(const [name,label] of matches){const button=wsButton(menu,'/'+name+' · '+label,()=>{box.value='/'+name+(['continue','reroll','regen','photo'].includes(name)?'':' ');menu.hidden=true;box.focus();growBox();});button.type='button';}
 });
 box.addEventListener('keydown',e=>{if(e.key==='Escape')menu.hidden=true;});
}
globalThis.MizukiTavernImportV025={updateReport:tavernUpdateImportReportV025};


const FEATURES_V026=Object.freeze({"A": true, "B": true, "C": true, "D": true, "E": true});

