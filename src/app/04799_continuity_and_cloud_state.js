/* v0.8.2 — persistent windows and prepared continuity summaries. */
function stableTrackerLabels(text,definition){
 const references=Object.create(null);
 for(const field of definition?.fields||[])references[field.key]='['+(field.label||field.key)+'：见本轮“当前状态”]';
 return ODTracker.replaceLabels(text,definition,references);
}
function preparedMemory(chat){
 repairMemory(chat);
 const prepared=chat.memory.prepared;
 return prepared&&typeof prepared.text==='string'&&prepared.text.trim()?prepared:null;
}
function summarySource(chat){
 const prepared=preparedMemory(chat);
 return prepared||{text:chat.memory.summary,throughId:chat.memory.throughId,throughTurns:chat.memory.throughTurns};
}
function pendingSummaryReplies(chat){
 const source=summarySource(chat),all=completedReplies(chat),at=source.throughId?all.findIndex(m=>m.id===source.throughId):-1;
 return all.slice(at+1);
}
function activateSummaryRecord(chat,record){
 const memory=chat.memory;
 memory.history.push(clone(record));memory.history=memory.history.slice(-60);
 Object.assign(memory,{summary:record.text,throughId:record.throughId,throughTurns:record.throughTurns,savedAt:record.savedAt,lastError:''});
 delete memory.prepared;
}
function preparedCovers(chat,startId){
 const prepared=preparedMemory(chat);
 return !!prepared&&ContextWindow.coverage({...chat,memory:{...chat.memory,throughId:prepared.throughId}},startId).covered;
}
async function ensureContextWindow(chat,{preserve=false}={}){
 repairMemory(chat);
 if(chat.companion)return ContextWindow.info(chat,state.settings);
 const plan=ContextWindow.plan(chat,state.settings,{preserve});
 if(preserve){
  // Reroll and continuation must reuse the exact existing boundary. A legacy
  // conversation without one uses the full transcript until the next new turn.
  if(!plan.valid){chat.contextWindow={startId:plan.currentStartId};await persistChat(chat)}
  return ContextWindow.info(chat,state.settings);
 }
 if(plan.needsSummary&&!preparedCovers(chat,plan.startId)){
  await summarizeMemory(chat,false,{force:true,quiet:true,stageOnly:true});
  if(activeRequest?.signal.aborted)throw new DOMException('已停止','AbortError');
 }
 const canUsePrepared=plan.needsSummary&&preparedCovers(chat,plan.startId);
 if(plan.needsSummary&&!canUsePrepared&&!ContextWindow.coverage(chat,plan.startId).covered){
  const message='回忆整理未完成，本轮保留原来的原文窗口，聊天照常继续；下一轮会再试。';
  chat.contextWindow={startId:plan.fallbackStartId,deferred:true,lastError:message};
  await persistChat(chat);renderMemory();showToast(message);
  return ContextWindow.info(chat,state.settings);
 }
 if(plan.changed||canUsePrepared){
  const beforeWindow=clone(chat.contextWindow||null),beforeMemory=clone(chat.memory);
  if(canUsePrepared)activateSummaryRecord(chat,preparedMemory(chat));
  chat.contextWindow={startId:plan.startId};
  try{await persistChat(chat)}catch(error){chat.memory=beforeMemory;if(beforeWindow)chat.contextWindow=beforeWindow;else delete chat.contextWindow;throw error}
 }
 renderMemory();return ContextWindow.info(chat,state.settings);
}
function repairContextWindow(chat,affectedIndex){
 // Edits and deletions are reversible local operations; no network request is
 // needed here. A missing summary keeps more original text until next send.
 chat.contextWindow=ContextWindow.invalidate(chat,affectedIndex);
 const plan=ContextWindow.plan(chat,state.settings);
 if(plan.canCommit)chat.contextWindow={startId:plan.startId};
 else chat.contextWindow={startId:ContextWindow.rounds(chat)[0]?.id||null,deferred:true};
}

