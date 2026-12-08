/* v0.28 display-only async pipeline. No archive or prompt mutation. */
function mvuPlaceholderV0271(m,raw){
 if(m?.role!=='assistant'||m.kind==='greeting'||/<StatusPlaceHolderImpl\s*\/>/.test(raw)||!mvuEnabledV026())return raw;
 const rules=tavernScriptsV025(),all=[...rules.globalScripts,...rules.characterScripts];
 return all.some(r=>r&&!r.disabled&&r.markdownOnly&&String(r.findRegex||'').includes('StatusPlaceHolderImpl'))?String(raw).trimEnd()+'\n\n<StatusPlaceHolderImpl/>':raw;
}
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
function tavernDisplayResultV028(el,m,raw,parts,depth){
 const chat=currentChat,clock=Date.now(),key=tavernDisplayKeyV028(chat,m,raw,depth,clock),existing=tavernDisplayCacheV028.get(key);
 if(existing){tavernDisplayStatsV028.hits++;tavernDisplayCacheV028.delete(key);tavernDisplayCacheV028.set(key,existing);if(existing.result)return existing.result;existing.targets.add(el);return {text:raw,regions:[],diagnostics:[],applied:[]};}
 const context=tavernDisplayContextV028(chat,m,depth);
 const sync=TavernRegexV025.apply(raw,context);
 if(!sync.diagnostics.some(d=>['unsafe_pattern','work_limit'].includes(d.code)))return sync;
 const stableKey=tavernDisplayKeyV028(chat,m,raw,depth,clock),entry={bytes:stableKey.length*2,targets:new Set([el]),cancelled:false};
 tavernDisplayCacheV028.set(stableKey,entry);tavernDisplayCacheBytesV028+=entry.bytes;tavernDisplayCacheTrimV028();tavernDisplayStatsV028.runs++;
 // Restart the complete ordered chain on raw input. Running only rejected
 // rules after the sync result would violate dependent rule ordering.
 TavernRegexV025.applyAsync(raw,context).then(result=>{
  if(entry.cancelled)return;
  entry.result=result;const extra=result.text.length*2;entry.bytes+=extra;tavernDisplayCacheBytesV028+=extra;tavernDisplayCacheTrimV028();
  if(currentChat!==chat||tavernDisplayKeyV028(chat,m,raw,depth,clock)!==stableKey){tavernDisplayStatsV028.stale++;return;}
  for(const target of entry.targets){if(!target.isConnected)continue;tavernRenderDisplayV028(target,m,raw,parts,result);}
  entry.targets.clear();
  if(typeof uiLayoutV028==='function')uiLayoutV028();
 }).catch(error=>{entry.result={text:raw,regions:[],applied:[],diagnostics:[{module:'regex',mode:'display',code:'worker_failed',message:'显示美化未完成，已保留原文。'}]};entry.targets.clear();});
 return {text:raw,regions:[],diagnostics:[],applied:[]};
}
function tavernRenderDisplayV028(el,m,raw,parts,suppliedResult=null){
 raw=mvuPlaceholderV0271(m,raw);
 const regex=tavernRegexAllowedV025()&&TavernRegexV025.hasScripts(tavernScriptsV025());
 const canRun=scriptFeatureV026('B')&&!!m.id&&!state.settings.htmlSource&&!currentChat?.sourceTranscript;
 if((!regex&&!canRun)||tavernPrefsV025().htmlPanels===false)return false;
 const at=currentChat?.messages.findIndex(x=>x.id===m.id)??-1,depth=at<0?0:Math.max(0,currentChat.messages.length-1-at);
 const result=regex?(suppliedResult||tavernDisplayResultV028(el,m,raw,parts,depth)):{text:raw,regions:[],diagnostics:[],applied:[]};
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
 for(const [i,panel] of display.panels.entries()){
  panel.status=(result.statusRegions||[]).some(([a,b])=>a<panel.end&&b>panel.at);
  plain(tavernRemoveRepeatedHeadingV027(panel.plain,panel.html));
  if(canRun&&MizukiPluginFormatV026.frontend(panel.html)){
   const host=wsEl(el,'div',null,'script-message-v026');host.dataset.messageId=m.id;
   if(typeof tavernMarkStatusPanelV028==='function')tavernMarkStatusPanelV028(host,panel,m);
   if(interactive++)host.dataset.scriptPart=m.id+'#panel-'+interactive;
   host.scriptHTMLV026=panel.html;
   const block=typeof scriptStaticIntroV027==='string'?scriptStaticIntroV027:'这段是卡自带的交互界面，点运行后可以操作。';
   scriptStaticV026(host,panel.html,m.id,scriptModeV026()==='allow'?'等待运行':block);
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
  const detail=wsEl(el,'details',null,'hidden-details');wsEl(detail,'summary','隐藏字段（'+hidden.length+'）');renderHiddenFields(detail,hidden);
 }
 return true;
}

tavernRenderDisplayV027=tavernRenderDisplayV028;

const tavernDisplayDiagnosticsLegacyV028=tavernDiagnosticsV025;
tavernDiagnosticsV025=function(chat,items=[]){
 const scripts=tavernScriptsV025(),all=[...scripts.globalScripts,...scripts.characterScripts];
 const rows=items.map(row=>{
  if(row?.mode!=='prompt'||!['unsafe_pattern','work_limit'].includes(row.code))return row;
  const rule=all.find(s=>s.id===row.id);return {...row,message:row.message+(rule?.markdownOnly?' 该正则仅在显示时生效，提示词路径仍跳过。':' 如需显示美化，可把这条正则改为“只改显示”。')};
 });
 return tavernDisplayDiagnosticsLegacyV028(chat,rows);
};
