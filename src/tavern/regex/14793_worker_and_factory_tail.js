  function workerMatches(text,pattern,timeout=LIMITS.timeout) {
    if(typeof Worker==='undefined'||typeof Blob==='undefined'||typeof URL==='undefined'||typeof URL.createObjectURL!=='function')return Promise.resolve({error:'worker_unavailable'});
    return new Promise(resolve=>{let worker,url,done=false,timer;const finish=value=>{if(done)return;done=true;clearTimeout(timer);worker?.terminate();if(url)URL.revokeObjectURL(url);resolve(value);};try{url=URL.createObjectURL(new Blob([WORKER_SOURCE],{type:'text/javascript'}));worker=new Worker(url);timer=setTimeout(()=>finish({error:'worker_unavailable'}),2000);worker.onmessage=e=>{if(e.data.ready){clearTimeout(timer);timer=setTimeout(()=>finish({error:'timeout',message:'单条正则超过 50ms，已终止并跳过；聊天可继续。'}),Math.max(1,Math.min(250,timeout)));worker.postMessage({...pattern,text,max:LIMITS.matches});}else finish(e.data);};worker.onerror=()=>finish({error:'worker_unavailable'});}catch{finish({error:'worker_unavailable'});}});
  }
  async function applyAsync(text,ctx={}) {
    text=str(text);const diagnostics=[],applied=[];let regions=(ctx.displayRegions||[]).map(r=>r.slice()),statusRegions=(ctx.displayStatusRegions||[]).map(r=>r.slice());
    for(const script of list(ctx)) {
      if(!matchesMode(script,ctx)||!text)continue;
      const pattern=preparePattern(script,ctx);
      let reason=pattern.error?pattern:text.length>LIMITS.input?{error:'input_length',message:'单条文本超过 65536 字，正则已跳过。'}:script.replaceString.length>LIMITS.replacement?{error:'replacement_length',message:'替换文本 '+script.replaceString.length.toLocaleString('en-US')+' 字超过上限 '+LIMITS.replacement.toLocaleString('en-US')+' 字，已跳过。'}:null;
      if(reason){diagnostics.push(diagnostic(script,reason,ctx));continue;}
      const result=await workerMatches(text,pattern,ctx.timeout);
      if(result.error==='worker_unavailable') {const fallback=apply(text,{...ctx,globalScripts:[],characterScripts:[script],displayRegions:regions,displayStatusRegions:statusRegions});text=fallback.text;regions=fallback.regions||regions;statusRegions=fallback.statusRegions||statusRegions;applied.push(...fallback.applied);diagnostics.push(...fallback.diagnostics);continue;}
      if(result.error){diagnostics.push(diagnostic(script,{...result,message:result.message||'正则执行失败，已跳过。'},ctx));continue;}
      try {let next='',at=0;const edits=[];const trims=script.trimStrings.map(t=>expand(t,ctx,{kind:'regex-trim',script}));for(const match of result.matches){const output=replacement(script.replaceString,match.values,match.groups,trims,ctx,script);next+=text.slice(at,match.index)+output;edits.push({start:match.index,end:match.index+match.values[0].length,text:output,status:/StatusPlaceHolderImpl/i.test(script.findRegex)});at=match.index+match.values[0].length;if(next.length>LIMITS.output)throw Error('正则结果过长，已跳过。');}next+=text.slice(at);if(next.length>LIMITS.output)throw Error('正则结果过长，已跳过。');if(ctx.displayProvenance){regions=mapRegions(regions,edits,text.length);statusRegions=mapRegions(statusRegions,edits,text.length,true);}text=next;if(result.matches.length)applied.push({id:script.id,name:script.scriptName,matches:result.matches.length,cache:cacheImpact(script)});}
      catch(error){diagnostics.push(diagnostic(script,{error:'output_limit',message:error.message},ctx));}
    }
    return {text,applied,diagnostics,...(ctx.displayProvenance?{regions,statusRegions}:{})};
  }

  async function applyPrompt(text,ctx={}) {
    const raw=str(text),context={...ctx,mode:ctx.mode||'prompt'};
    // A speculative sync pass must not freeze a macro from a later rule on
    // text that an earlier Worker-only rule would have changed. Such chains
    // execute once, in order, directly in Workers.
    const macroChain=raw.includes('{{')||list(context).some(s=>matchesMode(s,context)&&(s.substituteRegex||s.replaceString.includes('{{')||s.trimStrings.some(t=>t.includes('{{'))));
    const sync=macroChain?null:apply(raw,context);
    if(sync&&!sync.diagnostics.some(row=>['unsafe_pattern','work_limit'].includes(row.code)))return sync;
    // Restart from the original text, not the partially transformed result.
    // A later simple rule can depend on an earlier Worker-only replacement.
    const result=await applyAsync(raw,context);
    result.diagnostics=result.diagnostics.map(row=>['unsafe_pattern','work_limit'].includes(row.code)?{
      ...row,code:'worker_unavailable',message:'当前浏览器无法启动隔离正则处理，复杂提示词正则未执行；已保留该条处理前的文本。'
    }:row);
    return result;
  }

  function mapRegions(regions,edits,size,statusOnly=false) {
    const out=[];let source=0,target=0;
    function copy(end){for(const [left,right] of regions){const a=Math.max(left,source),b=Math.min(right,end);if(a<b)out.push([target+a-source,target+b-source]);}target+=end-source;source=end;}
    for(const edit of edits){copy(edit.start);if(edit.text.length&&(!statusOnly||edit.status||regions.some(([a,b])=>a<edit.end&&b>edit.start)))out.push([target,target+edit.text.length]);target+=edit.text.length;source=edit.end;}
    copy(size);return out;
  }
  // Scheduling heuristic only, never a proof that a RegExp is safe on the UI
  // thread. Sequential work is summed; a repeated group multiplies its body's
  // work. Even a small score (e.g. a*a*a*b) can backtrack; only Worker timeouts
  // admit patterns rejected by the unchanged syncGuard above.
  function displayWorkEstimate(pattern,length=0) {
    const source=typeof pattern==='string'?pattern:pattern?.source||'';
    const cap=Number.MAX_SAFE_INTEGER,n=Math.max(1,Math.min(LIMITS.input,Number(length)||0))+1;
    const sum=(a,b)=>Math.min(cap,a+b),mul=(a,b)=>Math.min(cap,a*b);
    const frames=[{sum:0,last:0}];let escaped=false,inClass=false;
    const atom=cost=>{const f=frames.at(-1);f.sum=sum(f.sum,f.last);f.last=cost;};
    for(let i=0;i<source.length;i++){
      const c=source[i];
      if(escaped){escaped=false;atom(1);continue;}
      if(c==='\\'){escaped=true;continue;}
      if(inClass){if(c===']'){inClass=false;atom(1);}continue;}
      if(c==='['){inClass=true;continue;}
      if(c==='('){frames.push({sum:0,last:0});if(source[i+1]==='?'){if([':', '=', '!'].includes(source[i+2]))i+=2;else if(source[i+2]==='<'){const end=source.indexOf('>',i+3);if(['=','!'].includes(source[i+3]))i+=3;else if(end>=0)i=end;}}continue;}
      if(c===')'&&frames.length>1){const f=frames.pop();atom(Math.max(1,sum(f.sum,f.last)));continue;}
      if(c==='|'||c==='^'||c==='$')continue;
      if(c==='*'||c==='+'||c==='?'||c==='{'){
        let count=c==='?'?2:n;
        if(c==='{'){const m=/^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(i));if(!m){atom(1);continue;}count=Math.min(n,m[2]===undefined?Number(m[1])+1:m[2]===''?n:Number(m[2])+1);i+=m[0].length-1;}
        const f=frames.at(-1);f.last=mul(Math.max(1,f.last),count);if(source[i+1]==='?')i++;continue;
      }
      atom(1);
    }
    while(frames.length>1){const f=frames.pop();atom(sum(f.sum,f.last));}
    return Math.max(1,sum(frames[0].sum,frames[0].last));
  }
  function hasDepth(script) {const s=normalize(script);return s.minDepth!==null||s.maxDepth!==null&&s.maxDepth>=0;}
  function cacheImpact(script) {const s=normalize(script);return !s.markdownOnly&&!s.promptOnly?'入档时执行':s.promptOnly&&hasDepth(s)?'裁剪时更新深度':'不影响';}
  function depthSnapshot(chat,messages,epoch='initial') {
    const key=str(epoch),rows=Array.isArray(messages)?messages:[];
    if(!chat.regexDepthSnapshot||chat.regexDepthSnapshot.epoch!==key)chat.regexDepthSnapshot={epoch:key,depths:{}};
    const depths=chat.regexDepthSnapshot.depths;
    for(let i=0;i<rows.length;i++){const id=str(rows[i]?.id);if(id&&!own(depths,id)&&!['__proto__','constructor','prototype'].includes(id))depths[id]=rows.length-1-i;}
    return depths;
  }
  function hasScripts(ctx={}) {return list(ctx).some(s=>!s.disabled&&s.findRegex);}
  return Object.freeze({version:'0.29.0',fixedLazyEnvelope,fixedLazyWorkEstimate,applyPrompt,displayWorkEstimate,mapRegions,PLACEMENT,LIMITS,normalize,importScripts,parsePattern,syncGuard,keywordGuard,workerMatches,escapeRegex,apply,applyAsync,cacheImpact,hasDepth,hasScripts,depthSnapshot});
});


