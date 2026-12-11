/* v0.29 E. The public prompt assembler stays synchronous. Actual requests and
 * the assembly preview first fill the same frozen-depth cache asynchronously.
 * Only the request projection changes; saved message text is never rewritten.
 */
const tavernPromptRegexEngineV029='ordered-worker-v029';
async function tavernPreparePromptRegexV029(chat,options={}){
 // Every actual assembly, including refusal retries, passes through this hook.
 // Revalidate the selected boundary after asynchronous retrieval, without advancing.
 const prior=chat&&companionWindowTurns.get(chat);
 if(prior?.startId&&prior.archive&&boundedCompanionWindow(chat)){
  const signal=options.preview?undefined:activeRequest?.signal;
  await prepareCompanionWindow(chat,{preview:true,preserve:true,signal,boundary:{chatId:chat.id,startId:prior.startId}});
  if(signal?.aborted)throw signal.reason;
  const live=companionWindowTurns.get(chat);
  if(prior.startId!==live?.startId||prior.archive!==live?.archive)companionAssemblySendCache.delete(chat);
 }
 if(!chat||!tavernRegexAllowedV025(chat)||!TavernRegexV025.hasScripts(tavernScriptsV025()))return;
 const character=currentCharacter,tail=ContextWindow.tail(chat,companionWindowStart(chat));
 const epoch=companionWindowStart(chat)||tail[0]?.id||'initial';
 const scripts=tavernScriptsV025(),signature=JSON.stringify(scripts);
 const depths=TavernRegexV025.depthSnapshot(chat,tail,epoch);
 const previous=chat.tavernPromptCache;
 const rows=previous?.epoch===epoch&&previous?.signature===signature?{...previous.rows}:{};
 const pendingDiagnostics=[],resolved=[];
 const rawOf=m=>autoUser(m)?AUTO_PLAYER_PROMPT:m.tavernArchived?contextText(m.content):macroText(contextText(m.content),chat);
 const guard=()=>{
  if(currentCharacter!==character||JSON.stringify(tavernScriptsV025())!==signature)
   throw appError('处理提示词时角色或正则设置已改变，请重新发送。','PROMPT_CHANGED');
 };
 for(const message of tail){
  guard();
  const raw=rawOf(message),key=String(message.id),old=Object.hasOwn(rows,key)?rows[key]:null,depth=depths[key];
  if(old?.raw===raw&&old.depth===depth&&old.engine===tavernPromptRegexEngineV029)continue;
  const context=tavernRegexContextV025(chat,message,'prompt',depth),expand=context.expandMacros;
  context.expandMacros=(text,meta)=>{guard();return expand(text,meta);};
  const result=await TavernRegexV025.applyPrompt(raw,context);
  guard();
  if(rawOf(message)!==raw||chat.regexDepthSnapshot?.epoch!==String(epoch)||chat.regexDepthSnapshot.depths[key]!==depth)
   throw appError('处理提示词时对话内容已改变，请重新发送。','PROMPT_CHANGED');
  Object.defineProperty(rows,key,{value:{raw,depth,text:result.text,engine:tavernPromptRegexEngineV029},writable:true,configurable:true,enumerable:true});
  pendingDiagnostics.push(...result.diagnostics);
  resolved.push({messageId:message.id,failed:new Set(result.diagnostics.map(row=>row.id))});
 }
 guard();
 chat.tavernPromptCache={epoch,signature,rows};
 // Remove obsolete estimate-only refusals after this exact message/rule has
 // been evaluated successfully. Real timeout/invalid-input records stay visible.
 if(Array.isArray(chat.tavernDiagnostics)&&resolved.length){
  chat.tavernDiagnostics=chat.tavernDiagnostics.filter(row=>{
   if(row?.module!=='regex'||row.mode!=='prompt'||!['unsafe_pattern','work_limit','worker_unavailable'].includes(row.code))return true;
   const hit=resolved.find(item=>item.messageId===row.messageId);return !hit||hit.failed.has(row.id);
  });
 }
 tavernDiagnosticsV025(chat,pendingDiagnostics);
}
const tavernRequestBeforePromptRegexV029=companionRequestMessages;
companionRequestMessages=async function(chat,options={}){
 await tavernPreparePromptRegexV029(chat,options);
 return tavernRequestBeforePromptRegexV029(chat,options);
};


