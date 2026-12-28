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
function companionWindowConfig(chat) {
 return JSON.stringify([replyRole(chat)?.id,replyRole(chat)?.referenceSettings,ContextWindow.limits(memoryLimitSettings(chat)),
  tavernWorldModeV025(replyRole(chat),chat),dayDraftDate(),Intl.DateTimeFormat().resolvedOptions().timeZone]);
}
// OPEN can append usage and refresh its total while the window is being prepared.
function companionWindowHistory(messages) {
 return JSON.stringify(messages.map(({usageRequests,usage,...message})=>message));
}
// Only the optional boundary is patched. Read and compare the live records inside
// the same transaction so a concurrent edit cannot be overwritten by a stale chat.
async function commitCompanionWindow(chat,next,archive,valid,signal) {
 return queueWrite(()=>new Promise((resolve,reject)=>{
  const tx=db.db.transaction(['chats','characters','meta'],'readwrite');
  const chats=tx.objectStore('chats'),source=chats.get(chat.id),role=tx.objectStore('characters').get(chat.characterId);
  const proof=tx.objectStore('meta').get('companion:'+chat.characterId);
  let patched=false;
  proof.onsuccess=()=>{
   const stored=source.result;
   if(!valid()||signal?.aborted||!stored||stored.characterId!==chat.characterId||
    companionWindowHistory(stored.messages)!==companionWindowHistory(chat.messages)||
    JSON.stringify(role.result?.referenceSettings)!==JSON.stringify(replyRole(chat).referenceSettings)||
    JSON.stringify(proof.result?.value??null)!==archive)return;
   if(next)stored.companionWindowState=next;else delete stored.companionWindowState;
   chats.put(stored);patched=true;
  };
  tx.oncomplete=()=>resolve(patched);
  tx.onabort=()=>reject(tx.error||Error('窗口保存失败'));
 }));
}
async function prepareCompanionWindow(chat,{preserve=false,preview=false,signal,skipRetrieval=false,boundary}={}) {
 if(!boundedCompanionWindow(chat))return;
 const previous=boundary||((chat.companionWindowState?.chatId===chat.id)?chat.companionWindowState:null);
 // Keep the active slice until a replacement is validated, including on a cold load.
 if(!companionWindowTurns.has(chat))companionWindowTurns.set(chat,{startId:previous?.startId||null});
 const rounds=ContextWindow.rounds(chat),limits=ContextWindow.limits(memoryLimitSettings(chat));
 if(!previous&&rounds.length<=limits.ceiling){
  companionWindowTurns.set(chat,{startId:chat.contextWindow?.startId||null});
  return;
 }
 if(!previous&&preserve)return;
 const config=companionWindowConfig(chat),history=companionWindowHistory(chat.messages),kind=companionChatKind(chat);
 const valid=()=>!signal?.aborted&&boundedCompanionWindow(chat)&&config===companionWindowConfig(chat)&&
  history===companionWindowHistory(chat.messages)&&kind===companionChatKind(chat);
 try{
  const archive=await db.getMeta('companion:'+chat.characterId),snapshot=JSON.stringify(archive??null);
  const settings=archive?.settings?.assembly;
  const retrieve=!skipRetrieval&&!(companionAssemblySettingsSafe(settings)&&settings.off?.includes('librarian'))&&
   tavernWorldModeV025(replyRole(chat),chat)!=='tavern';
  let startId=null;
  if(retrieve&&rounds.length>limits.ceiling){
   const covered=await companionWindowCovered(chat,archive,referenceSettings(replyRole(chat)));
   if(!valid())return;
   const target=boundary?{...chat,companionWindowState:boundary}:chat;
   startId=ContextWindow.companionPlan(target,memoryLimitSettings(target),covered,preserve);
  }
  if(!valid())return;
  if(startId){
   // A preview adds a pending user and a continuation may stage the last reply.
   // Only the omitted prefix needs to match the currently stored conversation.
   const [stored,role]=await Promise.all([db.getChat(chat.id),db.getCharacter(chat.characterId)]);
   if(!stored||stored.characterId!==chat.characterId||companionChatKind(stored)!==kind||
    companionWindowMode(role)!=='bounded'||
    referenceSettings(role||{}).dayDraft!==referenceSettings(replyRole(chat)).dayDraft)return;
   const prefix=c=>{const index=c.messages.findIndex(m=>m.id===startId);return index<0?null:companionWindowHistory(c.messages.slice(0,index));};
   if(prefix(stored)!==prefix(chat))return;
  }
  if(JSON.stringify((await db.getMeta('companion:'+chat.characterId))??null)!==snapshot||!valid())return;
  const next=startId?{chatId:chat.id,startId}:null;
  if(!preview&&(chat===currentChat||replyFor(chat)?.chat===chat)&&(previous?.startId||null)!==startId){
   if(!await commitCompanionWindow(chat,next,snapshot,valid,signal)||!valid())return;
   if(next)chat.companionWindowState=next;else delete chat.companionWindowState;
  }
  companionWindowTurns.set(chat,{startId,archive:snapshot});
 }catch(error){if(signal?.aborted)throw signal.reason||error;}
}
async function ensureContextWindow(chat,{preserve=false}={}){
 repairMemory(chat);
 if(chat.companion){
  if(boundedCompanionWindow(chat))await prepareCompanionWindow(chat,{preserve:preserve||!!chat.messages.at(-1)?.undelivered,signal:activeRequest?.signal});
  return ContextWindow.info(chat,memoryLimitSettings(chat));
 }
 const plan=ContextWindow.plan(chat,memoryLimitSettings(chat),{preserve});
 if(preserve){
  // Reroll and continuation must reuse the exact existing boundary. A legacy
  // conversation without one uses the full transcript until the next new turn.
  if(!plan.valid){chat.contextWindow={startId:plan.currentStartId};await persistChat(chat)}
  return ContextWindow.info(chat,memoryLimitSettings(chat));
 }
 const running=summaryJobs.has(chat.id);
 if(plan.needsSummary&&!running&&!preparedCovers(chat,plan.startId)){
  activeRequest?.signal.throwIfAborted();
  await summarizeMemory(chat,false,{force:true,quiet:true,stageOnly:true,signal:activeRequest?.signal});
  if(activeRequest?.signal.aborted)throw new DOMException('已停止','AbortError');
 }
 const canUsePrepared=plan.needsSummary&&!running&&preparedCovers(chat,plan.startId);
 if(plan.needsSummary&&!canUsePrepared&&!ContextWindow.coverage(chat,plan.startId).covered){
  const message='回忆整理未完成，本轮保留原来的原文窗口，聊天照常继续。';
  chat.contextWindow={startId:plan.fallbackStartId,deferred:true,lastError:message};
  await persistChat(chat);if(replyVisible(chat))renderMemory();
  if(running||!chat.memory.lastError)showToast(message);
  return ContextWindow.info(chat,memoryLimitSettings(chat));
 }
 if(plan.changed||canUsePrepared){
  const beforeWindow=clone(chat.contextWindow||null),beforeMemory=clone(chat.memory);
  if(canUsePrepared)activateSummaryRecord(chat,preparedMemory(chat));
  chat.contextWindow={startId:plan.startId};
  try{await persistChat(chat)}catch(error){chat.memory=beforeMemory;if(beforeWindow)chat.contextWindow=beforeWindow;else delete chat.contextWindow;throw error}
 }
 if(replyVisible(chat))renderMemory();return ContextWindow.info(chat,memoryLimitSettings(chat));
}
function repairContextWindow(chat,affectedIndex){
 // Edits and deletions are reversible local operations; no network request is
 // needed here. A missing summary keeps more original text until next send.
 if(chat.companion)companionWindowTurns.delete(chat);
 chat.contextWindow=ContextWindow.invalidate(chat,affectedIndex);
 const plan=ContextWindow.plan(chat,memoryLimitSettings(chat));
 if(plan.canCommit)chat.contextWindow={startId:plan.startId};
 else chat.contextWindow={startId:ContextWindow.rounds(chat)[0]?.id||null,deferred:true};
}

