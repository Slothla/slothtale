/* v0.26 A · MVU lifecycle, dynamic macro context and variable UI.
 * Loaded after v0.25 runtime/UI, before sandbox host and start().
 */
const mvuDetectionCacheV026=new WeakMap();
function mvuAvailableV026(){return FEATURES_V026.A===true;}
function mvuDetectionV026(c=currentCharacter){
 if(!c||typeof c!=='object')return MvuV026.detect(c||{});
 if(!mvuDetectionCacheV026.has(c))mvuDetectionCacheV026.set(c,MvuV026.detect(c));
 return mvuDetectionCacheV026.get(c);
}
function mvuEnabledV026(c=currentCharacter,chat=currentChat){
 if(!mvuAvailableV026()||!c||c.mode==='companion'||chat?.companion)return false;
 const setting=tavernPrefsV025(c).mvu;return setting===true||setting!==false&&mvuDetectionV026(c).detected;
}
function mvuInitEntryV026(entry){return /\[initvar\]/i.test([entry?.name,entry?.comment,entry?.entryName,entry?.title,entry?.tavernRaw?.name,entry?.tavernRaw?.comment].filter(x=>typeof x==='string').join(' '));}
function mvuEntriesV026(c=currentCharacter){
 const raw=c?.cardV2?.data?.character_book?.entries;
 // The imported v0.25 lore view intentionally omits disabled entries. InitVar
 // must also inspect the preserved raw card so a disabled initializer still works.
 const originals=Array.isArray(raw)?raw:raw&&typeof raw==='object'?Object.values(raw):[];
 const result=[...originals];const seen=new Set(originals.map(e=>JSON.stringify([e?.id??e?.uid, e?.content])));
 for(const row of c?.lore||[]){const e=row.tavernRaw||row,key=JSON.stringify([e?.id??e?.uid,e?.content]);if(mvuInitEntryV026(row)&&!seen.has(key)){result.push({...e,name:e.name||e.comment||row.title});seen.add(key);}}
 return result;
}
function mvuApplyCardV026(c){
 if(!mvuAvailableV026()||!c||c.mode==='companion')return;
 if(mvuDetectionV026(c).detected&&tavernPrefsV025(c).mvu===undefined)c.tavern={...tavernPrefsV025(c),mvu:true};
}
function mvuReportV026(c){
 if(!mvuAvailableV026())return [];const d=mvuDetectionV026(c);if(!d.detected)return [];
 const parts=[];if(d.initEntries.length)parts.push(d.initEntries.length+' 条初始化条目');if(d.initBlocks?.length)parts.push('开场初始化格式');if(d.updateBlocks.length)parts.push('变量更新格式');if(d.macros.length)parts.push('变量读取宏');
 return ['MVU：检测到'+parts.join('、')+'；'+(c?.mode==='companion'?'陪伴模式关闭':tavernPrefsV025(c).mvu===false?'已关闭，可在高级 · 酒馆兼容启用':'已启用确定性变量解析')+'。'];
}
function mvuMacroContextV026(ctx,messageId){
 const c=ctx.character||currentCharacter,chat=ctx.chat;
 if(!mvuEnabledV026(c,chat))return ctx;
 const at=messageId==null?null:chat?.messages?.find(m=>String(m.id)===String(messageId));
 const read=name=>name==='global'?state.settings.tavernGlobalVariables||{}:name==='message'&&at?.tavernVariableSnapshot?at.tavernVariableSnapshot:chat?.tavernVariables||{};
 return {...ctx,mvuOnly:!mvuLegacyMacroAllowedV026(chat,c),readMvuMacroV026:(name,path)=>{
  const result=MvuV026.readMacro(name,path,{message:read('message'),chat:read('chat'),global:read('global')});
  if(result.diagnostics?.length)tavernDiagnosticsV025(chat,result.diagnostics);return result.text??'null';
 }};
}
function mvuReadOnlyInitV026(value,chat,c,source='init',depth=0,budget={left:MvuV026.LIMITS.text*2,nodes:MvuV026.LIMITS.nodes}){
 if(depth>30)return value;
 if(--budget.nodes<0)throw Error('初始化宏展开后的节点超过上限。');
 if(typeof value==='string'&&value.includes('{{')){
  const result=TavernMacrosV025.expand(value,tavernMacroContextV025(chat,c),{mode:'tail',sourceKey:'mvu:'+source,allowSideEffects:false});
  tavernDiagnosticsV025(chat,result.warnings);budget.left-=result.text.length;if(budget.left<0)throw Error('初始化宏展开超过 2 MiB。');return result.text;
 }
 if(typeof value==='string'){budget.left-=value.length;if(budget.left<0)throw Error('初始化文字超过 2 MiB。');}
 if(Array.isArray(value))return value.map((v,i)=>mvuReadOnlyInitV026(v,chat,c,source+'.'+i,depth+1,budget));
 if(value&&typeof value==='object'){const out={};for(const [k,v] of Object.entries(value))Object.defineProperty(out,k,{value:mvuReadOnlyInitV026(v,chat,c,source+'.'+k,depth+1,budget),writable:true,configurable:true,enumerable:true});return out;}
 return value;
}
function mvuInitChatV026(chat,c=currentCharacter,{greeting='',force=false}={}){
 if(!mvuEnabledV026(c,chat)||!chat)return false;
 // A completed initialization also covers an explicit later deletion of its
 // fields. Do not silently restore deleted stat_data/schema from InitVar.
 if(!force&&chat.mvuInitializedV026)return false;
 const current=chat.tavernVariables||{},existing=!force&&current.stat_data&&typeof current.stat_data==='object'&&!Array.isArray(current.stat_data)?current.stat_data:undefined;
 const initialized=MvuV026.init(mvuEntriesV026(c),{greeting,...(existing?{existing,schema:current.schema}:{})});
 chat.tavernVariables={...current,stat_data:initialized.stat_data,schema:initialized.schema};
 try{
  const data=MvuV026.clone(mvuReadOnlyInitV026(initialized.stat_data,chat,c)),schema=MvuV026.clone(mvuReadOnlyInitV026(initialized.schema,chat,c,'schema'),MvuV026.LIMITS.schemaDepth);
  chat.tavernVariables.stat_data=data;chat.tavernVariables.schema=schema;
 }catch(error){initialized.diagnostics.push({code:'init_macro_limit',message:error.message,severity:'warning',skipped:true});initialized.skipped++;}
 chat.mvuInitializedV026=true;chat.mvuInitReportV026={success:initialized.success,skipped:initialized.skipped,diagnostics:initialized.diagnostics};
 tavernDiagnosticsV025(chat,initialized.diagnostics);chat.tavernUsed=true;
 if(!chat.messages?.length||force)TavernMacrosV025.captureVariables(chat);
 else{
  chat.tavernVariableInitial={...(chat.tavernVariableInitial||{}),stat_data:clone(chat.tavernVariables.stat_data),schema:clone(chat.tavernVariables.schema)};
  TavernMacrosV025.captureVariables(chat,chat.messages.at(-1));
 }
 return true;
}
let mvuStateFieldsV026;
let mvuReplaceStateFieldsV026;
function mvuApplyStateUpdatesV026(variables,source){
 const parsed=MvuV026.parseUpdates(source);
 // An ordinary reply must not manufacture a deleted field or schema. A real
 // command against absent stat_data is diagnosed by the pure engine.
 if(!parsed.commands.length)return {success:0,skipped:parsed.skipped||0,diagnostics:parsed.diagnostics||[],changes:[]};
 const result=MvuV026.applyUpdates(variables.stat_data,parsed,{schema:variables.schema});
 if(result.success>0){variables.stat_data=result.stat_data;variables.schema=result.schema;}
 return result;
}
function mvuArchiveV026(chat,m,{isEdit=false}={}){
 if(!mvuEnabledV026(currentCharacter,chat)||m.role!=='assistant')return;
 const raw=m.content||'';
 if(!isEdit&&m.mvuSourceV026===raw&&m.mvuReportV026)return;
 const result=mvuApplyStateUpdatesV026(chat.tavernVariables,(m.mvuCarryV026||'')+raw);
 if(isEdit&&m.mvuManualV026)mvuApplyManualV026(chat.tavernVariables,m.mvuManualV026);
 m.mvuSourceV026=raw;m.mvuReportV026={success:result.success,skipped:result.skipped,diagnostics:result.diagnostics};
}
function mvuCarryV026(m){
 if(!m||!mvuAvailableV026())return '';
 const text=m.mvuSourceV026??m.tavernArchived?.source??m.content??'',parsed=MvuV026.parseUpdates(text);
 const start=parsed.blocks.filter(b=>!b.closed).reduce((min,b)=>Math.min(min,b.start),text.length);
 return text.slice(start);
}
function mvuContinueV026(m,previous,suffix){
 if(!suffix.mvuReportV026)return;
 const old=previous.mvuReportV026||{success:0,skipped:0,diagnostics:[]},next=suffix.mvuReportV026,source=(previous.mvuSourceV026??previous.tavernArchived?.source??previous.content??'')+(suffix.mvuSourceV026??suffix.content??'');
 const discarded=(old.diagnostics||[]).filter(d=>d.code==='unclosed_block'),retained=(old.diagnostics||[]).filter(d=>d.code!=='unclosed_block');
 const delta=source.length-(suffix.mvuSourceV026||'').length-(suffix.mvuCarryV026||'').length;
 const shifted=(next.diagnostics||[]).map(d=>{const offset=Math.max(0,delta+(d.offset||0)),prefix=source.slice(0,offset),last=prefix.lastIndexOf('\n');return {...d,offset,end:delta+(d.end||0),line:prefix.split('\n').length,column:offset-last};});
 m.mvuSourceV026=source;m.mvuReportV026={success:(old.success||0)+(next.success||0),skipped:Math.max(0,(old.skipped||0)-discarded.filter(d=>d.skipped).length)+(next.skipped||0),diagnostics:[...retained,...shifted]};
}
function mvuManualDiffV026(before,after,parts=[],out=[]){
 if(JSON.stringify(before)===JSON.stringify(after))return out;
 if(before&&after&&typeof before==='object'&&typeof after==='object'&&!Array.isArray(before)&&!Array.isArray(after)){
  for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
   if(!Object.prototype.hasOwnProperty.call(after,key))out.push({path:[...parts,key],remove:true});
   else if(!Object.prototype.hasOwnProperty.call(before,key))out.push({path:[...parts,key],value:clone(after[key])});
   else mvuManualDiffV026(before[key],after[key],[...parts,key],out);
  }
 }else if(after!==undefined)out.push({path:parts,value:clone(after)});
 else if(before!==undefined)out.push({path:parts,remove:true});
 return out;
}
function mvuApplyManualV026(variables,ledger){
 // Ledgers are generated only by explicit checkpoint writes. They are never
 // inferred from a historical full snapshot after that history is changed.
 for(const field of ['stat_data','schema'])for(const operation of ledger?.[field]||[]){
  const parts=MvuV026.parsePath(operation.path);
  if(!parts.length){if(operation.remove)delete variables[field];else variables[field]=MvuV026.clone(operation.value,field==='schema'?MvuV026.LIMITS.schemaDepth:MvuV026.LIMITS.depth);continue;}
  if(operation.remove&&!Object.prototype.hasOwnProperty.call(variables,field))continue;
  let base=variables[field]||{};
  if(field==='schema'){
   // Schema can be deeper than data, but its source was bounded at checkpoint.
   let target=base;for(const key of parts.slice(0,-1)){if(!target[key]||typeof target[key]!=='object')target[key]={};target=target[key];}
   const key=parts.at(-1);if(operation.remove)delete target[key];else Object.defineProperty(target,key,{value:clone(operation.value),writable:true,configurable:true,enumerable:true});variables[field]=base;
  }else{
   const result=operation.remove?MvuV026.deletePath(base,operation.path):MvuV026.writePath(base,operation.path,operation.value,{create:true});
   if(result.ok)variables[field]=result.data;
  }
 }
}
const mvuLegacyCheckpointV026=tavernVariableCheckpointV025;
tavernVariableCheckpointV025=async function(chat=currentChat){
 if(mvuEnabledV026(currentCharacter,chat)&&chat?.messages?.length){
  const message=chat.messages.at(-1),before=message.tavernVariableSnapshot||chat.tavernVariableInitial||{},after=chat.tavernVariables||{};
  const ledger=clone(message.mvuManualV026||{stat_data:[],schema:[]});
  for(const field of ['stat_data','schema']){
   const safeAfter=after[field]===undefined?undefined:MvuV026.clone(after[field],field==='schema'?MvuV026.LIMITS.schemaDepth:MvuV026.LIMITS.depth);
   const diff=mvuManualDiffV026(before[field],safeAfter);if(diff.length)ledger[field]=[...(ledger[field]||[]),...diff];
   if(ledger[field]?.length>512)ledger[field]=[safeAfter===undefined?{path:[],remove:true}:{path:[],value:clone(safeAfter)}];
  }
  if(ledger.stat_data?.length||ledger.schema?.length)message.mvuManualV026=ledger;
 }
 return mvuLegacyCheckpointV026(chat);
};
let mvuReplayAfterHistoryV026;
const mvuLegacyMacroAllowedV026=tavernMacroAllowedV025;
tavernMacroAllowedV025=function(chat=currentChat,c=currentCharacter){return mvuLegacyMacroAllowedV026(chat,c)||mvuEnabledV026(c,chat);};
const mvuLegacyActiveV026=tavernActiveV025;
tavernActiveV025=function(chat=currentChat,c=currentCharacter){return mvuLegacyActiveV026(chat,c)||mvuEnabledV026(c,chat);};
const mvuLegacyMacroContextV026=tavernMacroContextV025;
tavernMacroContextV025=function(chat=currentChat,c=currentCharacter){return mvuMacroContextV026(mvuLegacyMacroContextV026(chat,c));};
const mvuLegacyWorldEntriesV026=tavernWorldEntriesV025;
tavernWorldEntriesV025=function(c=currentCharacter){const rows=mvuLegacyWorldEntriesV026(c);return mvuEnabledV026(c,null)?rows.filter(e=>!mvuInitEntryV026(e)):rows;};
const mvuLegacyStableCardDataV026=stableCardData;
stableCardData=function(chat,c){return mvuLegacyStableCardDataV026(chat,mvuEnabledV026(c,chat)?{...c,lore:(c.lore||[]).filter(e=>!mvuInitEntryV026(e))}:c);};
const tavernTemplateV027=entry=>entry?.worldBook&&/<%[\s\S]*?%>/.test(safe(entry.content));
const mvuLegacyCatalogV026=catalogFor;
catalogFor=function(chat,archive,c){return mvuLegacyCatalogV026(chat,archive,chat.companion?c:{...c,lore:(c.lore||[]).filter(e=>!tavernTemplateV027(e)&&(!mvuEnabledV026(c,chat)||!mvuInitEntryV026(e)))});};
const mvuLegacyPromptV026=promptMessages;
promptMessages=function(chat,options={}){
 if(!chat.companion&&chat.worldBookSnapshot?.some(row=>/<%[\s\S]*?%>/.test(safe(row.content))))
  chat.worldBookSnapshot=chat.worldBookSnapshot.filter(row=>!/<%[\s\S]*?%>/.test(safe(row.content)));
 if(mvuEnabledV026(currentCharacter,chat)){
  mvuInitChatV026(chat);
  if(chat.worldBookSnapshot)chat.worldBookSnapshot=chat.worldBookSnapshot.filter(e=>!mvuInitEntryV026(e));
 }
 return mvuLegacyPromptV026(chat,options);
};
function mvuStyleV026(){
 if($('mvuStyleV026'))return;const el=document.createElement('style');el.id='mvuStyleV026';el.textContent='.mvu-tree-v026{margin:10px 0;overflow-wrap:anywhere}.mvu-tree-v026 details{margin:6px 0 6px 10px;padding-left:9px;border-left:1px solid var(--line,#ddd)}.mvu-tree-v026 summary{cursor:pointer;padding:5px 0}.mvu-tree-v026 .field{margin:8px 0}.mvu-tree-v026 input,.mvu-tree-v026 textarea{max-width:100%;width:100%;box-sizing:border-box}.mvu-tree-v026 input[type=checkbox]{width:auto}.mvu-report-v026{white-space:normal;text-align:left}.mvu-diagnostic-v026{white-space:pre-wrap;overflow-wrap:anywhere}';document.head.append(el);
}
const mvuLegacyRenderRoleV026=tavernRenderRoleV025;
tavernRenderRoleV025=function(parent,c){
 mvuLegacyRenderRoleV026(parent,c);if(!mvuAvailableV026()||c.mode==='companion')return;
 const body=parent.querySelector('.tavern-role .advanced-body');if(!body)return;
 const section=wsEl(body,'section',null,'section mvu-role-v026');wsEl(section,'h3','MVU 变量');
 const enabled=tavernCheckV025(section,'启用 MVU 变量',mvuEnabledV026(c,null));enabled.setAttribute('data-mvu-enabled','true');
 wsEl(section,'p','初始化条目会写入新对话的 stat_data。回复中的变量更新只在入档时处理一次；删除、重写和分支会跟随快照回滚。当前值放在提示词末尾。','help');
 wsButton(section,'保存 MVU 设置',()=>tavernSaveRoleV025(c,latest=>{latest.tavern={...tavernPrefsV025(latest),mvu:enabled.checked};}));
};
const mvuLegacyViewVariablesV026=tavernViewVariablesV025;
tavernViewVariablesV025=async function(c){
 if(!mvuAvailableV026()||c.mode==='companion')return mvuLegacyViewVariablesV026(c);
 let chat=currentChat?.characterId===c.id?currentChat:null;
 if(!chat){const all=await db.listChats({characterId:c.id});const latest=all.find(x=>!x.archivedAt);if(latest)chat=await db.getChat(latest.id);}
 if(!chat||!mvuEnabledV026(c,chat)&&!chat.tavernVariables?.stat_data)return mvuLegacyViewVariablesV026(c);
 mvuInitChatV026(chat,c);mvuStyleV026();const {dialog,body}=companionFeedbackDialog('查看变量');
 wsEl(body,'p','对话：'+(chat.title||'新的对话'),'help');wsEl(body,'h3','stat_data · MVU 状态树');
 const tree=wsEl(body,'div',null,'mvu-tree-v026'),edits=[];let leaves=0;
 function row(parent,key,value,parts){
  const tuple=MvuV026.isTuple(value),shown=tuple?value[0]:value,target=tuple?[...parts,'0']:parts;
  if(shown&&typeof shown==='object'){
   const detail=wsEl(parent,'details');detail.open=parts.length<2;wsEl(detail,'summary',String(key)+(tuple?' · '+value[1]:Array.isArray(shown)?' ['+shown.length+']':''));
   for(const [k,v] of Object.entries(shown)){if(leaves>=400)break;row(detail,k,v,[...target,k]);}return;
  }
  if(++leaves>400)return;
  const label=wsEl(parent,'label',null,'field');wsEl(label,'span',String(key)+(tuple?' · '+String(shown)+' · '+value[1]:''));
  const input=wsEl(label,typeof shown==='string'?'textarea':'input');input.dataset.mvuPath=JSON.stringify(target);
  if(typeof shown==='boolean'){input.type='checkbox';input.checked=shown;}else{if(input.tagName==='INPUT')input.type=typeof shown==='number'?'number':'text';else input.rows=2;input.value=shown===null?'null':String(shown);}
  edits.push({parts:target,input,type:shown===null?'null':typeof shown});
 }
 const originalData=chat.tavernVariables.stat_data||{};for(const [k,v] of Object.entries(originalData))row(tree,k,v,[k]);
 if(leaves>=400)wsEl(body,'p','状态树显示前 400 个值；完整数据可在下面的 JSON 编辑器查看和修改。','help');
 const advanced=wsEl(body,'details',null,'advanced');wsEl(advanced,'summary','完整 JSON 与其他变量');const advancedBody=wsEl(advanced,'div',null,'advanced-body');
 const full=tavernFieldV025(advancedBody,'stat_data（完整 JSON）',JSON.stringify(originalData,null,2),{type:'textarea',rows:8}),fullBefore=full.value;
 const other={...chat.tavernVariables};delete other.stat_data;delete other.schema;
 const local=tavernFieldV025(advancedBody,'其他对话变量（JSON 对象）',JSON.stringify(other,null,2),{type:'textarea',rows:4});
 const global=tavernFieldV025(advancedBody,'全局变量（JSON 对象）',JSON.stringify(state.settings.tavernGlobalVariables||{},null,2),{type:'textarea',rows:4});
 wsEl(body,'p','修改记在当前最后一条消息上；回到更早位置时会回滚。二元组只改值，保留说明。全局变量跨对话保留。','help');
 wsButton(body,'保存变量',async()=>{
  if(!idle())return;try{
   let data=full.value!==fullBefore?MvuV026.parseData(full.value):MvuV026.clone(originalData);
   if(full.value===fullBefore)for(const e of edits){let value=e.type==='boolean'?e.input.checked:e.type==='number'?Number(e.input.value):e.type==='null'?MvuV026.parseLiteral(e.input.value):e.input.value;const result=MvuV026.writePath(data,e.parts,value);if(!result.ok)throw appError(result.diagnostics[0].message);data=result.data;}
   const a=MvuV026.clone(JSON.parse(local.value)),b=MvuV026.clone(JSON.parse(global.value));
   for(const value of [data,a,b])if(!value||typeof value!=='object'||Array.isArray(value))throw appError('变量根节点必须是 JSON 对象。');
   const prepared=MvuV026.applyUpdates(data,{commands:[],diagnostics:[]},{schema:chat.tavernVariables.schema});if(prepared.skipped)throw appError(prepared.diagnostics[0].message);
   chat.tavernVariables={...a,stat_data:prepared.stat_data,schema:prepared.schema};state.settings.tavernGlobalVariables=b;
   await tavernVariableCheckpointV025(chat);dialog.close();showToast('变量已保存。');
  }catch(e){showToast(e.message||'变量格式不正确。');}
 },'primary');dialog.showModal();
};
function mvuShowDiagnosticsV026(m){
 mvuStyleV026();const report=m.mvuReportV026||{success:0,skipped:0,diagnostics:[]},{dialog,body}=companionFeedbackDialog('变量更新记录');
 wsEl(body,'h3','变量更新：成功 '+report.success+' 条，跳过 '+report.skipped+' 条');
 if(!report.diagnostics.length)wsEl(body,'p','所有已识别的更新均已处理。','help');
 for(const d of report.diagnostics){const row=wsEl(body,'section',null,'section mvu-diagnostic-v026');wsEl(row,'p',(d.skipped?'跳过':'提示')+' · '+d.code+(d.line?' · 第 '+d.line+' 行，第 '+d.column+' 列':'')+(d.patchIndex!==undefined?' · 补丁 #'+(d.patchIndex+1):''));wsEl(row,'p',d.message);if(d.raw)wsEl(row,'pre',d.raw);}
 if(currentChat?.mvuInitReportV026?.diagnostics?.length){wsEl(body,'h3','初始化记录');for(const d of currentChat.mvuInitReportV026.diagnostics)wsEl(body,'p',(d.entryName||'初始化')+'：'+d.message,'help');}
 dialog.showModal();
}
const mvuLegacyMessageCommonV026=addMessageCommonV024;
function placeMvuReport(high,report){
 high.insertBefore(report,high.querySelector(':scope > .danger'));
}
function refreshMvuReportButton(actions,tools,m){
 const button=actions.querySelector('button.mvu-report-v026'),report=m.mvuReportV026;
 if(!mvuAvailableV026()||!report||(m.kind==='greeting'&&!/<UpdateVariable\b/i.test(m.tavernArchived?.source||m.content))){button?.remove();return;}
 const label='变量更新：成功 '+report.success+' 条，跳过 '+report.skipped+' 条';
 const open=()=>{tools.open=false;mvuShowDiagnosticsV026(currentChat?.messages.find(row=>row.id===m.id)||m);};
 if(button)button.textContent=label;
 else{
  const high=actions.querySelector('.menu-more-v024');
  const reportButton=wsButton(actions,label,open,'mvu-report-v026');
  if(high)placeMvuReport(high,reportButton);
 }
}
addMessageCommonV024=function(actions,tools,m){mvuLegacyMessageCommonV026(actions,tools,m);refreshMvuReportButton(actions,tools,m);};
const mvuMenuRecordV027=addMessageCommonV024;
addMessageCommonV024=function(actions,tools,m){
 mvuMenuRecordV027(actions,tools,m);
 const rewrite=actions.querySelector('[data-v024-latest-rewrite]');
 if(rewrite)rewrite.onclick=()=>{if(currentChat?.messages.at(-1)?.id===m.id){tools.open=false;rerollOpen();}};
 if(!mvuEnabledV026()||m.role!=='assistant'||m.kind==='greeting'||mvuSourceHasUpdateV027(m.content))return;
 const note=wsEl(actions,'div',null,'mvu-report-v026 mvu-missing-v027');
 wsEl(note,'p','这一轮没有变量更新','help');
 const last=currentChat?.messages.at(-1);
 if(last?.id===m.id)wsButton(note,'重写这一轮',()=>{tools.open=false;rerollOpen();});
 else wsButton(note,'重写这一轮',async()=>{
  if(!await siteConfirm('从这条回复建立分支并在分支中重写。原对话会保留。','重写较早的回复','建立分支并重写'))return;
  tools.open=false;await forkAt(m.id,{silent:true});rerollOpen();
 });
};
function mvuSourceHasUpdateV027(text){return /<UpdateVariable(?:\s[^>]*)?>/i.test(safe(text));}
const mvuLegacySplitMessageV026=splitMessageMenuV024;
splitMessageMenuV024=function(actions){
 mvuLegacySplitMessageV026(actions);const button=actions.querySelector('.mvu-report-v026');if(!button)return;
 let high=actions.querySelector('.menu-more-v024');if(!high){high=wsEl(actions,'details',null,'menu-more-v024');wsEl(high,'summary','更多 · 调试与高级');}placeMvuReport(high,button);
};


