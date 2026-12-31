/* v0.28 display-only async pipeline. No archive or prompt mutation. */
function mvuPlaceholderV0271(m,raw){
 if(m?.role!=='assistant'||m.kind==='greeting'||/<StatusPlaceHolderImpl\s*\/>/.test(raw)||!mvuEnabledV026())return raw;
 const rules=tavernScriptsV025(),all=[...rules.globalScripts,...rules.characterScripts];
 return all.some(r=>r&&!r.disabled&&r.markdownOnly&&String(r.findRegex||'').includes('StatusPlaceHolderImpl'))?String(raw).trimEnd()+'\n\n<StatusPlaceHolderImpl/>':raw;
}
function displayVariableValues(chat,m){
 if(!tavernRegexAllowedV025(chat))return null;
 const scripts=tavernScriptsV025(),values=[],scopes={
  message:m.tavernVariableSnapshot||chat.tavernVariables,chat:chat.tavernVariables,
  global:state.settings.tavernGlobalVariables,character:currentCharacter?.tavernVariables,
  preset:profile()?.tavernVariables
 };
 const fallback=()=>{
  const text=JSON.stringify(scopes);let hash=2166136261;
  for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
  return ['snapshot',text.length,hash>>>0];
 };
 for(const rule of [...scripts.globalScripts,...scripts.characterScripts]){
  if(rule.disabled||rule.promptOnly)continue;
  const source=(rule.findRegex||'')+'\n'+(rule.replaceString||'');
  const references=/\{\{\s*((?:getglobalvar|getvar)|(?:get|format)_\w+_variable(?:_quoted)?)\b/gi;
  for(const start of source.matchAll(references)){
   const tail=source.slice(start.index+start[0].length),arg=/^\s*::\s*([^{}]+?)\s*\}\}/.exec(tail);
   if(!arg)return fallback();
   const name=start[1].toLowerCase(),path=arg[1];
   if(name==='getvar'||name==='getglobalvar'){
    try{values.push(TavernMacrosV025.getVariable({chat,settings:state.settings},path,name==='getglobalvar'));}catch{return fallback();}
   }else{
    const scope=name.split('_')[1];
    if(!Object.hasOwn(scopes,scope))return fallback();
    const result=MvuV026.readMacro(name.replace('_'+scope+'_','_chat_'),path,{chat:scopes[scope]});
    if(!result.supported||result.diagnostics?.length)return fallback();
    values.push(result.text);
   }
  }
 }
 return values;
}
const displayRetries=new WeakMap();
const pendingDisplay={pending:true,text:"",regions:[],diagnostics:[],applied:[]};
const tavernDisplayCacheV028=new Map();
const tavernDisplayStatsV028={hits:0,runs:0,stale:0};
let tavernDisplayCacheBytesV028=0;
function tavernDisplayContextV028(chat,m,depth){
 const context=tavernRegexContextV025(chat,m,'display',depth),macro=mvuMacroContextV026(tavernMacroContextV025(chat),m.id);
 return {...context,displayProvenance:true,expandMacros:(text,meta)=>{
  if(!tavernMacroAllowedV025(chat))return macroText(String(text||''),chat,currentCharacter);
  const result=TavernMacrosV025.expand(String(text||''),macro,{mode:'tail',sourceKey:'regex:'+m.id+':'+(meta.script?.id||meta.script?.scriptName||'')+':'+meta.kind,allowSideEffects:false});
  tavernDiagnosticsV025(chat,result.warnings);return result.text;
 }};
}
function tavernDisplayKeyV028(chat,m,raw,depth,clock=Date.now()){
 const rules=tavernScriptsV025(),timeDependent=/\{\{(?:time|date|isotime|isodate|weekday|datetime|idle_?duration)(?:::|\}\})/i.test(JSON.stringify(rules));
 // The exact serialized key is intentional: no hash collision may reuse a
 // foreign card's HTML. Bounded LRU limits this to 24 MiB / 48 messages.
 return JSON.stringify([28,chat.id,m.id,raw,depth,m.role,tavernScriptsV025(),m.tavernVariableSnapshot||null,
  chat.tavernVariables||null,state.settings.tavernGlobalVariables||null,chat.macroSnapshot||null,timeDependent?Math.floor(clock/1000):null,
  currentCharacter.id,currentCharacter.name,personaFor(chat),tavernRequestModelV025||profile().model]);
}
function tavernDisplayCacheTrimV028(){
 while(tavernDisplayCacheV028.size>48||tavernDisplayCacheBytesV028>24*1048576){const [key,row]=tavernDisplayCacheV028.entries().next().value;tavernDisplayCacheV028.delete(key);tavernDisplayCacheBytesV028-=row.bytes;row.cancelled=true;}
}
function tavernDisplayResultV028(el,m,raw,parts,depth,reasoning=false){
 const chat=currentChat,clock=Date.now(),cacheKey=()=>(reasoning?'reasoning:':'')+tavernDisplayKeyV028(chat,m,raw,depth,clock);
 const key=cacheKey(),existing=tavernDisplayCacheV028.get(key);
 if(existing){tavernDisplayStatsV028.hits++;tavernDisplayCacheV028.delete(key);tavernDisplayCacheV028.set(key,existing);if(existing.result)return existing.result;existing.targets.add(el);return pendingDisplay;}
 const context=reasoning?{...tavernRegexContextV025(chat,m,'display',depth),placement:6}:tavernDisplayContextV028(chat,m,depth);
 const sync=TavernRegexV025.apply(raw,context);
 if(!sync.diagnostics.some(d=>['unsafe_pattern','work_limit'].includes(d.code)))return sync;
 const stableKey=cacheKey(),entry={bytes:stableKey.length*2,targets:new Set([el]),cancelled:false};
 tavernDisplayCacheV028.set(stableKey,entry);tavernDisplayCacheBytesV028+=entry.bytes;tavernDisplayCacheTrimV028();tavernDisplayStatsV028.runs++;
 // Restart the complete ordered chain on raw input. Running only rejected
 // rules after the sync result would violate dependent rule ordering.
 TavernRegexV025.applyAsync(raw,context).catch(()=>({text:raw,regions:[],applied:[],diagnostics:[{module:'regex',mode:'display',code:'worker_failed',message:t('显示正则 Worker 执行失败，已保留原文。')}]})).then(result=>{
  if(entry.cancelled)return;
  result.diagnostics=(result.diagnostics||[]).map(row=>['work_limit','unsafe_pattern','timeout'].includes(row.code)
   ?{...row,message:t('{message}（Worker 执行结论）',{message:row.message})}:row);
  entry.result=result;const extra=result.text.length*2;entry.bytes+=extra;tavernDisplayCacheBytesV028+=extra;tavernDisplayCacheTrimV028();
  const stale=currentChat!==chat||cacheKey()!==stableKey;
  const failed=result.diagnostics.some(d=>['timeout','worker_unavailable','worker_failed'].includes(d.code));
  if(stale||failed){
   if(tavernDisplayCacheV028.get(stableKey)===entry){tavernDisplayCacheV028.delete(stableKey);tavernDisplayCacheBytesV028-=entry.bytes;}
  }
  if(stale){
   tavernDisplayStatsV028.stale++;
   for(const target of entry.targets){
    const live=currentChat?.id===chat.id&&currentChat.messages.find(x=>x.id===m.id);
    if(!live||!target.isConnected)continue;
    const count=displayRetries.get(target)||0;
    if(count>=2){target.textContent=reasoning?live.reasoning:visibleReplyBody(actionMessageBody(currentChat,live));tavernDiagnosticsV025(currentChat,result.diagnostics);continue;}
    displayRetries.set(target,count+1);
    if(reasoning)target.textContent=tavernReasoningV025(live,target);
    else{
     const source=live.kind==='greeting'?nameSubs(odGreetingDisplay(live.content,currentCharacter)):actionMessageBody(currentChat,live);
     if(!tavernRenderDisplayV028(target,live,source,Content.splitHidden(source)))renderText(target,source,Content.splitHidden(source));
    }
   }
   entry.targets.clear();return;
  }
  for(const target of entry.targets){
   try{
    if(!target?.isConnected)continue;
    if(reasoning){target.textContent=result.text;tavernDiagnosticsV025(chat,result.diagnostics);}
    else if(!tavernRenderDisplayV028(target,m,raw,parts,result)){
     const text=failed?visibleReplyBody(result.text):raw;renderText(target,text,Content.splitHidden(text));
    }
   }catch(err){console.warn('tavernDisplayResultV028',err);}
  }
  entry.targets.clear();
  if(typeof uiLayoutV028==='function')uiLayoutV028();restoreReplyScroll();
 }).catch(err=>console.warn('tavernDisplayResultV028',err));
 return pendingDisplay;
}
function tavernRenderDisplayV028(el,m,raw,parts,suppliedResult=null){
 raw=mvuPlaceholderV0271(m,raw);
 const regex=tavernRegexAllowedV025()&&TavernRegexV025.hasScripts(tavernScriptsV025());
 const canRun=scriptFeatureV026('B')&&!!m.id&&!state.settings.htmlSource&&!currentChat?.sourceTranscript;
 if((!regex&&!canRun)||tavernPrefsV025().htmlPanels===false)return false;
 const at=currentChat?.messages.findIndex(x=>x.id===m.id)??-1,depth=at<0?0:Math.max(0,currentChat.messages.length-1-at);
 const result=regex?(suppliedResult||tavernDisplayResultV028(el,m,raw,parts,depth)):{text:raw,regions:[],diagnostics:[],applied:[]};
 if(result.pending){el.textContent=t('正在处理显示…');return true;}
 if(result.diagnostics.length)tavernDiagnosticsV025(currentChat,result.diagnostics);
 const display=tavernDisplayPartsV027(result.text,result.regions);
 if(!display.panels.length){
  if(!result.applied.length)return false;
  renderText(el,result.text,Content.splitHidden(result.text));
  return true;
 }
 el.replaceChildren();
 const hidden=[];
 const plain=text=>{
  for(const row of Content.splitHidden(text)){
   if(row.hidden)hidden.push(row);
   else el.append(SafeHTML.render(row.text,{sourceMode:!!state.settings.htmlSource}));
  }
 };
 const base=String(m.id||uid()).replace(/[^a-zA-Z0-9_-]/g,'-');
 let interactive=0;
 for(let k=0;k<display.panels.length;k++){const p=display.panels[k],src=result.text.slice(p.at,p.end);if(src!==p.html)continue;const reg=(result.statusRegions||[]).find(([a,b])=>a<p.end&&b>p.at);if(!reg)continue;const a=Math.max(reg[0],p.at),b=Math.min(reg[1],p.end);if(a<=p.at&&b>=p.end)continue;const pieces=[];if(src.slice(0,a-p.at).trim())pieces.push({plain:p.plain,html:src.slice(0,a-p.at),at:p.at,end:a});pieces.push({plain:pieces.length?'':p.plain,html:src.slice(a-p.at,b-p.at),at:a,end:b});if(src.slice(b-p.at).trim())pieces.push({plain:'',html:src.slice(b-p.at),at:b,end:p.end});display.panels.splice(k,1,...pieces);k+=pieces.length-1;}
 for(const [i,panel] of display.panels.entries()){
  panel.status=(result.statusRegions||[]).some(([a,b])=>a<panel.end&&b>panel.at);
  plain(tavernRemoveRepeatedHeadingV027(panel.plain,panel.html));
  if(canRun&&MizukiPluginFormatV026.frontend(panel.html)){
   const host=wsEl(el,'div',null,'script-message-v026');host.dataset.messageId=m.id;
   if(typeof tavernMarkStatusPanelV028==='function')tavernMarkStatusPanelV028(host,panel,m);
   if(interactive++)host.dataset.scriptPart=m.id+'#panel-'+interactive;
   host.scriptHTMLV026=panel.html;
   const block=typeof scriptStaticIntroV027==='string'?scriptStaticIntroV027:t('这段是卡自带的交互界面，点运行后可以操作。');
   scriptStaticV026(host,panel.html,m.id,scriptModeV026()==='allow'?t('等待运行'):block);
   scriptScheduleV026();
  }else{
   const host=wsEl(el,'div',null,'tavern-panel-v027');
   if(currentChat&&m.id)host.dataset.messageId=m.id;
   if(typeof tavernMarkStatusPanelV028==='function')tavernMarkStatusPanelV028(host,panel,m);
   host.append(TavernHTMLV025.render(panel.html,{scope:'mz027-'+base+'-'+i,sourceMode:!!state.settings.htmlSource,
    onDiagnostic:d=>tavernDiagnosticsV025(currentChat,[d])}));
  }
 }
 plain(display.rest);
 if(hidden.length&&state.settings.hiddenFieldMode==='direct')renderHiddenFields(el,hidden);
 else if(hidden.length&&state.settings.hiddenFieldMode==='fold'){
  const detail=wsEl(el,'details',null,'hidden-details');wsEl(detail,'summary',t('隐藏字段（{count}）',{count:fmtNumber(hidden.length,{useGrouping:false})}));renderHiddenFields(detail,hidden);
 }
 return true;
}

tavernRenderDisplayV027=tavernRenderDisplayV028;

const tavernDisplayDiagnosticsLegacyV028=tavernDiagnosticsV025;
tavernDiagnosticsV025=function(chat,items=[]){
 const scripts=tavernScriptsV025(),all=[...scripts.globalScripts,...scripts.characterScripts];
 const rows=items.map(row=>{
  if(row?.mode!=='prompt'||!['unsafe_pattern','work_limit'].includes(row.code))return row;
  const rule=all.find(s=>s.id===row.id);return {...row,message:rule?.markdownOnly?t('{message} 该正则仅在显示时生效，提示词路径仍跳过。',{message:row.message}):t('{message} 如需显示美化，可把这条正则改为“只改显示”。',{message:row.message})};
 });
 return tavernDisplayDiagnosticsLegacyV028(chat,rows);
};


