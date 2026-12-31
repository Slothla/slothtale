/* 世界书关键词在组装前完成后台检查，预览和发送共用结果。 */
const worldbookKeywordRunsV030=new WeakMap();
const worldbookTurnBeforeKeywordsV030=tavernWorldTurnV025;
tavernWorldTurnV025=function(chat){
 const resolve=worldbookKeywordRunsV030.get(chat);
 return resolve?TavernWorldbookV025.withKeywordResolver(resolve,()=>worldbookTurnBeforeKeywordsV030(chat)):worldbookTurnBeforeKeywordsV030(chat);
};
async function prepareWorldbookKeywordsV030(chat,options){
 if(!chat||tavernWorldModeV025(replyRole(chat),chat)==='librarian')return;
 const entries=TavernWorldbookV025.normalizeEntries(tavernWorldEntriesV025(replyRole(chat),chat));
 if(!entries.some(entry=>entry.enabled&&!entry.constant&&(entry.useRegex||[...entry.keys,...entry.secondaryKeys].some(key=>key.startsWith('/')||key.includes('{{')))))return;
 const character=replyRole(chat),signal=options.preview?undefined:activeRequest?.signal;
 const sourceMessages=JSON.stringify(chat.messages),preview=clone(chat);
 const resolved=new Map(),limit=256,maxLength=1000000;
 let calls=0;
 // Keep individual jobs isolated and bounded even on cards with many distinct keywords.
 const find=(pattern,text)=>resolved.get(text)?.get(JSON.stringify([pattern.source,pattern.flags]));
 for(let pass=0;pass<=TavernWorldbookV025.DEFAULTS.maxRecursion&&calls<limit;pass++){
  const pending=new Map();let level=Infinity,count=0;
  worldbookKeywordRunsV030.set(preview,(pattern,text,depth)=>{
   const key=JSON.stringify([pattern.source,pattern.flags]),known=find(pattern,text);
   if(known!==undefined||text.length>maxLength||depth>level)return known;
   if(depth<level){level=depth;pending.clear();count=0;}
   if(count<limit-calls){
    if(!pending.has(text))pending.set(text,new Map());
    const candidates=pending.get(text);
    if(!candidates.has(key)){candidates.set(key,pattern);count++;}
   }
  });
  tavernWorldTurnsV025.delete(preview);
  tavernWorldTurnV025(preview);
  if(!pending.size)break;
  for(const [text,patterns] of pending){
   if(!resolved.has(text))resolved.set(text,new Map());
   for(const [key,pattern] of patterns){
    if(signal?.aborted)throw signal.reason;
    const result=await TavernRegexV025.workerMatches(text,{...pattern,flags:pattern.flags.replace(/[gd]/g,'')});
    resolved.get(text).set(key,result.error?{error:result.error}:Boolean(result.matches?.length));
    calls++;
   }
  }
 }
 if(!resolved.size)return;
 if(signal?.aborted)throw signal.reason;
 if(replyRole(chat)!==character||JSON.stringify(chat.messages)!==sourceMessages)throw appError(t('处理世界书关键词时对话已改变，请重新发送。'),'PROMPT_CHANGED');
 worldbookKeywordRunsV030.set(chat,(pattern,text)=>find(pattern,text)??
  (calls===limit&&text.length<=maxLength?{error:'worker_budget'}:undefined));
 tavernWorldTurnsV025.delete(chat);
 companionAssemblySendCache.delete(chat);
}
const worldbookPrepareBeforeKeywordsV030=tavernPreparePromptRegexV029;
tavernPreparePromptRegexV029=async function(chat,options={}){
 await worldbookPrepareBeforeKeywordsV030(chat,options);
 await prepareWorldbookKeywordsV030(chat,options);
};
