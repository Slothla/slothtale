/* v0.28: pre-archive mutable MVU transaction and deterministic history replay. */
const mvuArchiveInFlightV028=new WeakMap(),mvuPendingCommitV028=new WeakMap();
function mvuFieldsV028(variables={}){const out={};for(const key of ['stat_data','schema','display_data','delta_data'])if(Object.hasOwn(variables,key)&&variables[key]!==undefined)out[key]=clone(variables[key]);return out;}
mvuStateFieldsV026=mvuFieldsV028;
mvuReplaceStateFieldsV026=function(variables,current){const out=clone(variables||{});for(const key of ['stat_data','schema','display_data','delta_data'])delete out[key];return Object.assign(out,mvuFieldsV028(current));};
const mvuApplyStateLegacyV028=mvuApplyStateUpdatesV026;
mvuApplyStateUpdatesV026=function(variables,source){
 if(!variables?.stat_data||typeof variables.stat_data!=='object')return mvuApplyStateLegacyV028(variables,source);
 const result=MvuV028.apply(variables,source);Object.assign(variables,mvuFieldsV028(result.variables));return result.report;
};
function mvuHookDiagnosticV028(error){return {module:'mvu',code:error.code||'hook_failed',message:API.redact(String(error.message||'变量脚本未完成。'),keyFor()).slice(0,600),severity:'warning',skipped:true};}
async function mvuTransactionV028(chat,message,source,before,{hooks=true}={}){
 const parsed=MvuV026.parseUpdates(source),original=MvuV028.validate(before),deadline=Date.now()+10000,transactionId=uid();
 let variables=MvuV028.start(original),content=String(message.content||''),commands=MvuV028.toOfficial(parsed),usedHooks=false;
 const report={success:0,skipped:parsed.skipped||0,diagnostics:[...(parsed.diagnostics||[])],changes:[]};
 const call=async(name,args)=>{
  if(!hooks||typeof scriptsMvuHookV028!=='function')return {args,variables,editHistory:false};
  const remainingMs=deadline-Date.now();if(remainingMs<=0)throw MvuV028.error('hook_timeout','变量脚本超过本轮 10 秒限时，已使用原始更新。');
  const response=await scriptsMvuHookV028(chat,name,args,{variables,transactionId,remainingMs:Math.min(1000,remainingMs),messageId:message.id});
  if(!response)return {args,variables,editHistory:false};usedHooks=true;
  if(!Array.isArray(response.args)||response.args.length!==args.length)throw MvuV028.error('hook_response','变量脚本回传参数无效。');
  return response;
 };
 const rejectSchema=issues=>{
  const diagnostics=issues.slice(0,12).map(issue=>({module:'mvu',code:'schema_validation',message:API.redact('Mizuki 内置兼容实现（非官方） · '+String(issue.path)+' · '+String(issue.message),keyFor()).slice(0,600),severity:'warning',skipped:true}));
  const deterministic=MvuV028.apply(original,{commands:[],diagnostics:[],skipped:0}).variables;
  const ledger={version:1,base:mvuFieldsV028(original),commands:[],patches:MvuV028.diff(mvuFieldsV028(deterministic),mvuFieldsV028(original)),source};
  return {variables:original,content,report:{success:0,skipped:parsed.commands.length||1,diagnostics,changes:[]},ledger,usedHooks:false};
 };
 // A ledger stores the exact precondition, not merely a hash. Keep it bounded
 // before running arbitrary callbacks so every accepted settlement can replay.
 if(hooks&&JSON.stringify(mvuFieldsV028(original)).length>131072)hooks=false;
 if(!chat.mvuInitializedEventV028){const init=await call(MvuV028.events.VARIABLE_INITIALIZED,[variables,0]);if(init.schemaIssues?.length)return rejectSchema(init.schemaIssues);variables=MvuV028.validate(init.args[0]);}
 const started=await call(MvuV028.events.VARIABLE_UPDATE_STARTED,[variables]);variables=MvuV028.validate(started.args[0]);variables.display_data=clone(variables.stat_data);variables.delta_data={};
 const resolved=await call(MvuV028.events.COMMAND_PARSED,[variables,commands,content]);variables=MvuV028.validate(resolved.args[0]);commands=resolved.args[1];
 const normalized=MvuV028.fromOfficial(commands);
 for(const command of normalized){
  const result=MvuV028.step(variables,command);variables=result.variables;report.success+=result.report.success;report.skipped+=result.report.skipped;report.diagnostics.push(...result.report.diagnostics);report.changes.push(...result.report.changes);
  if(result.event){
   const event=result.event,prior=clone(variables),single=await call(MvuV028.events.SINGLE_VARIABLE_UPDATED,[variables.stat_data,event.path,event.before,event.after]);
   const changed=single.variables?MvuV028.validate(single.variables):clone(variables);changed.stat_data=single.args[0];variables=MvuV028.settle(prior,changed);
  }
 }
 const endedBefore=clone(variables),ended=await call(MvuV028.events.VARIABLE_UPDATE_ENDED,[variables,clone(original)]);if(ended.schemaIssues?.length)return rejectSchema(ended.schemaIssues);variables=MvuV028.settle(endedBefore,ended.args[0]);
 const contextBefore=clone(variables),final=await call(MvuV028.events.BEFORE_MESSAGE_UPDATE,[{variables,message_content:content}]);
 if(final.schemaIssues?.length)return rejectSchema(final.schemaIssues);
 const context=final.args[0];if(!context||typeof context.message_content!=='string'||context.message_content.length>MvuV026.LIMITS.text)throw MvuV028.error('hook_text_limit','变量脚本回传的正文无效或过长。');
 variables=MvuV028.settle(contextBefore,context.variables);
 if(context.message_content!==content){
  if(final.editHistory)content=context.message_content;
  else report.diagnostics.push({module:'mvu',code:'hook_text_denied',message:'未授权修改历史，已保留原正文；变量结算继续。',severity:'warning',skipped:false});
 }
 let ledger=null;
 if(usedHooks){
  const deterministic=MvuV028.apply(original,{commands:normalized,diagnostics:parsed.diagnostics,skipped:parsed.skipped}).variables;
  const patches=MvuV028.diff(mvuFieldsV028(deterministic),mvuFieldsV028(variables));
  ledger={version:1,base:mvuFieldsV028(original),commands:MvuV028.toOfficial(normalized),patches,source};
  if(JSON.stringify(ledger).length>262144)throw MvuV028.error('hook_ledger_limit','本轮脚本结算记录超过 256 KiB，已使用原始更新。');
 }
 return {variables,content,report,ledger,usedHooks};
}
async function mvuArchiveV028(chat,message,{isEdit=false}={}){
 if(!mvuEnabledV026(currentCharacter,chat)||message.role!=='assistant')return;
 const raw=String(message.content||'');
 if(!isEdit&&message.mvuSourceV026===raw&&message.mvuReportV026)return;
 const existing=mvuArchiveInFlightV028.get(chat);if(existing)throw MvuV028.error('mvu_busy','这段对话的变量正在结算，请稍后重试。');
 const token={};mvuArchiveInFlightV028.set(chat,token);
 const before=clone(chat.tavernVariables||{}),beforeChat=clone(chat);
 try{
  let source=(message.mvuCarryV026||'')+raw;
  if(mvuAuxEnabledV028(currentCharacter,chat)&&message.kind!=='greeting'){
   if(isEdit){source=message.mvuAuxV028?.status==='done'?message.mvuAuxV028.source:'';}
   else if(!message.partial){
    const aux=await requestMvuAuxV028({chat,message,replyText:raw,baseVariables:before,signal:typeof activeRequest!=='undefined'?activeRequest?.signal:null});
    message.mvuAuxV028=aux;addUsageRecords(message,aux.usage||[]);source=aux.status==='done'?aux.source:'';
   }else{message.mvuAuxV028={status:'partial',error:'回复尚未完成；继续生成完成后再更新变量。',source:'',attempts:0};source='';}
  }
  if(message.mvuAuxV028&&message.mvuAuxV028.status!=='done'&&mvuAuxEnabledV028(currentCharacter,chat)){message.mvuSourceV026=raw;message.mvuReportV026={success:0,skipped:0,diagnostics:[]};return;}
  if(!before.stat_data||typeof before.stat_data!=='object'){
   const report=mvuApplyStateLegacyV028(chat.tavernVariables,source);message.mvuSourceV026=raw;message.mvuReportV026=report;return;
  }
  let result;
  try{result=await mvuTransactionV028(chat,message,source,before,{hooks:!isEdit});}
  catch(error){
   const fallback=MvuV028.apply(before,source);fallback.report.diagnostics.push(mvuHookDiagnosticV028(error));fallback.report.skipped++;
   result={variables:fallback.variables,content:raw,report:fallback.report,ledger:null,usedHooks:false};
  }
  // The host commits the complete transaction only here; hooks never write DB.
  if(!mvuPendingCommitV028.has(chat))mvuPendingCommitV028.set(chat,beforeChat);
  chat.tavernVariables=result.variables;message.content=result.content;message.mvuSourceV026=raw;
  message.mvuReportV026={success:result.report.success,skipped:result.report.skipped,diagnostics:result.report.diagnostics};
  if(message.mvuAuxV028&&MvuV026.parseUpdates(raw).commands.length)message.mvuReportV026.diagnostics.push({module:'mvu',code:'aux_primary_ignored',message:'已启用辅助变量更新；主回复自带的变量命令未重复执行。',severity:'info',skipped:false});
  if(result.ledger)message.mvuHookLedgerV028=result.ledger;else delete message.mvuHookLedgerV028;
  if(result.usedHooks)chat.mvuInitializedEventV028=true;
  if(isEdit&&message.mvuManualV026)mvuApplyManualV026(chat.tavernVariables,message.mvuManualV026);
 }catch(error){chat.tavernVariables=before;throw error;}
 finally{if(mvuArchiveInFlightV028.get(chat)===token)mvuArchiveInFlightV028.delete(chat);}
}
function mvuReplaySingleV028(variables,message){
 const source=message.mvuAuxV028?message.mvuAuxV028.status==='done'?message.mvuAuxV028.source:'':(message.mvuCarryV026||'')+(message.mvuSourceV026??message.tavernArchived?.source??message.content??'');
 const ledger=message.mvuHookLedgerV028;
 if(ledger?.version===1&&ledger.source===source&&JSON.stringify(ledger.base)===JSON.stringify(mvuFieldsV028(variables))){
  try{
   const normalized=MvuV028.fromOfficial(ledger.commands),result=MvuV028.apply(variables,{commands:normalized,diagnostics:[]});
   const fields=MvuV028.applyPatches(mvuFieldsV028(result.variables),ledger.patches);Object.assign(variables,fields);return result.report;
  }catch(error){const result=mvuApplyStateUpdatesV026(variables,source);result.diagnostics.push(mvuHookDiagnosticV028(error));return result;}
 }
 const result=mvuApplyStateUpdatesV026(variables,source);
 if(ledger)result.diagnostics.push({module:'mvu',code:'hook_replay_conflict',message:'历史前置变量已变化，未重放旧脚本结算；请检查本轮状态。',severity:'warning',skipped:true});
 return result;
}
mvuReplayAfterHistoryV026=function(chat,index=0){
 if(!mvuEnabledV026(currentCharacter,chat)||!chat)return {replayed:0};
 index=Math.max(0,Math.min(chat.messages.length,Math.trunc(index)||0));
 const baseline=index?chat.messages[index-1].tavernVariableSnapshot:chat.tavernVariableInitial;
 let current=mvuFieldsV028(baseline||{}),replayed=0;
 for(let i=index;i<chat.messages.length;i++){
  const message=chat.messages[i];if(message.role==='assistant'){const result=mvuReplayMessageV028(current,message);message.mvuReportV026={success:result.success,skipped:result.skipped,diagnostics:result.diagnostics};replayed++;}
  if(message.mvuManualV026)mvuApplyManualV026(current,message.mvuManualV026);
  message.tavernVariableSnapshot=mvuReplaceStateFieldsV026(message.tavernVariableSnapshot,current);
 }
 chat.tavernVariables=mvuReplaceStateFieldsV026(chat.messages.at(-1)?.tavernVariableSnapshot||chat.tavernVariableInitial,current);
 tavernWorldTurnsV025.delete(chat);tavernAssemblyV025.delete(chat);delete chat.tavernPromptCache;return {replayed};
};
// Continue archives only the suffix. Preserve its sidecar and settlement ledger
// alongside the existing merged source/report, without re-running earlier hooks.
const mvuContinueLegacyV028=mvuContinueV026;
mvuContinueV026=function(message,previous,suffix){
 mvuContinueLegacyV028(message,previous,suffix);
 if(previous.mvuHookLedgerV028||suffix.mvuHookLedgerV028||previous.mvuAuxV028||suffix.mvuAuxV028||previous.mvuContinueLedgersV028){
  const parts=previous.mvuContinueLedgersV028||[{content:previous.content,mvuSourceV026:previous.mvuSourceV026,mvuCarryV026:previous.mvuCarryV026,mvuAuxV028:previous.mvuAuxV028,mvuHookLedgerV028:previous.mvuHookLedgerV028}];
  message.mvuContinueLedgersV028=[...clone(parts),{content:suffix.content,mvuSourceV026:suffix.mvuSourceV026,mvuCarryV026:suffix.mvuCarryV026,mvuAuxV028:suffix.mvuAuxV028,mvuHookLedgerV028:suffix.mvuHookLedgerV028}];delete message.mvuHookLedgerV028;
 }
 if(suffix.mvuAuxV028){message.mvuAuxV028=suffix.mvuAuxV028;addUsageRecords(message,suffix.mvuAuxV028.usage||[]);}
};
function mvuReplayMessageV028(variables,message){
 if(!message.mvuContinueLedgersV028)return mvuReplaySingleV028(variables,message);
 const total={success:0,skipped:0,diagnostics:[],changes:[]};
 for(const part of message.mvuContinueLedgersV028){const report=mvuReplaySingleV028(variables,part);total.success+=report.success;total.skipped+=report.skipped;total.diagnostics.push(...report.diagnostics);}
 return total;
}

const mvuPersistLegacyV028=persistChat;
persistChat=async function(chat=currentChat){
 const before=mvuPendingCommitV028.get(chat);
 try{const result=await mvuPersistLegacyV028(chat);mvuPendingCommitV028.delete(chat);return result;}
 catch(error){if(before){mvuPendingCommitV028.delete(chat);for(const key of Object.keys(chat))delete chat[key];Object.assign(chat,before);}throw error;}
};


