/* v0.29: ordered, timed prompt and display regex execution.
 * No imported JavaScript is evaluated. Unsafe synchronous patterns are refused;
 * applyAsync uses a disposable, timed native-RegExp Worker for full syntax.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TavernRegexV025 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const PLACEMENT = Object.freeze({USER_INPUT:1, AI_OUTPUT:2, SLASH_COMMAND:3, WORLD_INFO:5, REASONING:6});
  const LIMITS = Object.freeze({pattern:2048, input:65536, replacement:131072, output:262144, scripts:200, matches:4096, timeout:50, syncWork:2000000});
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const str = v => v == null ? '' : String(v);
  const safeInt = (v, min=-1) => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(min, Math.min(99999,Math.trunc(Number(v))));
  function normalize(raw={}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw={};
    const copy={...raw};
    copy.id=str(raw.id);
    copy.scriptName=str(raw.scriptName || raw.name || '未命名正则');
    copy.findRegex=str(raw.findRegex);
    copy.replaceString=str(raw.replaceString);
    copy.trimStrings=(Array.isArray(raw.trimStrings)?raw.trimStrings:typeof raw.trimStrings==='string'?raw.trimStrings.split(/\r?\n/):[]).map(str).filter(Boolean);
    copy.placement=(Array.isArray(raw.placement)?raw.placement:[]).map(Number).filter(x=>Object.values(PLACEMENT).includes(x));
    for (const k of ['disabled','markdownOnly','promptOnly','runOnEdit']) copy[k]=!!raw[k];
    copy.substituteRegex=[0,1,2].includes(Number(raw.substituteRegex))?Number(raw.substituteRegex):0;
    copy.minDepth=safeInt(raw.minDepth);copy.maxDepth=safeInt(raw.maxDepth);
    return copy;
  }
  function importScripts(value) {
    const warnings=[];
    if (typeof value==='string') { try { value=JSON.parse(value); } catch { return {scripts:[],warnings:['正则 JSON 格式无效。']}; } }
    let rows=Array.isArray(value)?value:Array.isArray(value?.regex_scripts)?value.regex_scripts:Array.isArray(value?.scripts)?value.scripts:value?.findRegex!=null?[value]:[];
    if (!rows.length) warnings.push('没有识别到酒馆正则脚本。');
    if (rows.length>LIMITS.scripts) warnings.push('正则数量超过 200；只导入前 200 条。');
    const scripts=rows.slice(0,LIMITS.scripts).filter(r=>r&&typeof r==='object'&&!Array.isArray(r)).map((r,i)=>{
      const n=normalize(r);if(!n.id)n.id='import-regex-'+i+'-'+hash(n.scriptName+n.findRegex);
      if(Array.isArray(r.placement)&&r.placement.some(x=>![1,2,3,5,6].includes(Number(x))))warnings.push(n.scriptName+'：不支持的旧作用位置已忽略，原导入数据需另行保留。');
      return n;
    });
    return {scripts,warnings};
  }
  function hash(text) {let h=2166136261;for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);return (h>>>0).toString(36);}
  function escapeRegex(value) {
    return str(value).replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g,ch=>({'\n':'\\n','\r':'\\r','\t':'\\t','\v':'\\v','\f':'\\f','\0':'\\0'}[ch]||'\\'+ch));
  }
  function expand(value,ctx,meta) {
    if(typeof ctx.expandMacros!=='function')return str(value);
    const result=ctx.expandMacros(str(value),meta||{});
    return str(result&&typeof result==='object'&&'text' in result?result.text:result);
  }
  function preparePattern(script,ctx) {
    let raw=script.findRegex;
    if(script.substituteRegex===1)raw=expand(raw,ctx,{kind:'regex-find',script});
    if(script.substituteRegex===2)raw=raw.replace(/\{\{[^{}]*\}\}/g,m=>escapeRegex(expand(m,ctx,{kind:'regex-find',script})));
    return parsePattern(raw);
  }
  function parsePattern(value) {
    let source=str(value),flags='';
    if(source[0]==='/') {
      let end=-1,inClass=false,escaped=false;
      for(let i=1;i<source.length;i++) {const c=source[i];if(escaped){escaped=false;continue;}if(c==='\\'){escaped=true;continue;}if(c==='[')inClass=true;else if(c===']')inClass=false;else if(c==='/'&&!inClass)end=i;}
      if(end>0&&/^[a-z]*$/i.test(source.slice(end+1))){flags=source.slice(end+1);source=source.slice(1,end);}
    }
    if(source.length>LIMITS.pattern)return {error:'pattern_length',message:'查找正则超过 2048 字，已跳过。'};
    if(!/^[dgimsuvy]*$/.test(flags)||new Set(flags).size!==flags.length||flags.includes('u')&&flags.includes('v'))return {error:'invalid_regex',message:'正则标志无效，已跳过。'};
    return {source,flags};
  }
  // Synchronous work is confined to a deliberately small, structurally bounded
  // subset. Quantified groups, lookarounds and backreferences require a Worker.
  // Adjacent quantifiers and repeated alternatives cannot reach the UI thread.
  // Exactly one lazy wildcard between two fixed literals has no ambiguous
  // repeated groups. Bound it by literal starts × remaining scan × closing
  // literal length; do not discount repeated openings or missing closing tags.
  // Everything outside this narrow grammar keeps the conservative guard.
  function fixedLazyEnvelope(pattern) {
    if (!pattern || pattern.error) return null;
    const source=pattern.source;
    const wildcards=['[\\s\\S]*?', '[\\S\\s]*?', '[^]*?', ...(pattern.flags.includes('s')?['.*?']:[])];
    const literal=value=>{
      let out='';
      for(let i=0;i<value.length;i++){
        const ch=value[i];
        if(ch==='\\'){
          const next=value[++i];
          if(!next||!/[\\/.*+?{}()|^$[\]]/.test(next))return null;
          out+=next;
        }else{if(/[.*+?{}()|^$[\]]/.test(ch))return null;out+=ch;}
      }
      return out.length>=2&&out.length<=128?out:null;
    };
    for(const atom of wildcards){
      const at=source.indexOf(atom);if(at<0||source.indexOf(atom,at+atom.length)>=0)continue;
      let before=source.slice(0,at),after=source.slice(at+atom.length);
      if(before.endsWith('(')&&after.startsWith(')')){before=before.slice(0,-1);after=after.slice(1);}
      else if(before.endsWith('(?:')&&after.startsWith(')')){before=before.slice(0,-3);after=after.slice(1);}
      const prefix=literal(before),suffix=literal(after);
      if(prefix&&suffix)return {prefix,suffix};
    }
    return null;
  }
  function fixedLazyWorkEstimate(pattern,inputText) {
    const envelope=fixedLazyEnvelope(pattern);
    if(!envelope||typeof inputText!=='string')return null;
    try{
      const flags='g'+(pattern.flags.includes('i')?'i':'')+(pattern.flags.includes('u')?'u':pattern.flags.includes('v')?'v':'');
      const finder=new RegExp(escapeRegex(envelope.prefix),flags);let match,work=inputText.length;
      while((match=finder.exec(inputText))!==null){
        work+=(inputText.length-match.index)*Math.max(1,envelope.suffix.length);
        if(work>LIMITS.syncWork)return work;
        // Overlapping starts count too; case folding is delegated to RegExp.
        const cp=inputText.codePointAt(match.index);finder.lastIndex=match.index+((finder.unicode||finder.unicodeSets)&&cp>65535?2:1);
      }
      return work;
    }catch{return null;}
  }
  function syncGuard(pattern,inputLength,inputText) {
    if(pattern.error)return pattern;
    const linearWork=fixedLazyWorkEstimate(pattern,inputText);
    if(linearWork!==null&&linearWork<=LIMITS.syncWork)return null;
    const source=pattern.source;
    let stack=[],inClass=false,escaped=false,quantifiers=0,alternations=0,product=1,lastGroup=false,previousQuantifier=false;
    for(let i=0;i<source.length;i++) {
      const c=source[i];
      if(escaped){if(!inClass&&(/[1-9]/.test(c)||c==='k'))return {error:'unsafe_pattern',message:'带回溯引用的正则仅可在限时隔离环境执行，已跳过。'};escaped=false;lastGroup=false;previousQuantifier=false;continue;}
      if(c==='\\'){escaped=true;continue;}
      if(c==='['&&!inClass){inClass=true;lastGroup=false;continue;}
      if(inClass){if(c===']')inClass=false;continue;}
      if(c==='('){if(source[i+1]==='?'&&source[i+2]!==':'&&!(source[i+2]==='<'&&!['=','!'].includes(source[i+3])))return {error:'unsafe_pattern',message:'含前后查找的正则需隔离执行，已跳过。'};stack.push(i);lastGroup=false;if(source.slice(i,i+3)==='(?:')i+=2;else if(source.slice(i,i+3)==='(?<'){const e=source.indexOf('>',i+3);if(e<0)return {error:'invalid_regex',message:'命名分组无效。'};i=e;}continue;}
      if(c===')'){stack.pop();lastGroup=true;previousQuantifier=false;continue;}
      if(c==='|'){alternations++;lastGroup=false;previousQuantifier=false;continue;}
      if(c==='*'||c==='+'||c==='?'||c==='{') {
        if(c==='?'&&previousQuantifier){previousQuantifier=false;continue;}
        let count=0;
        if(c==='{'){const m=source.slice(i).match(/^\{(\d+)(?:,(\d*))?\}/);if(!m){lastGroup=false;continue;}const max=m[2]===undefined?Number(m[1]):m[2]===''?Infinity:Number(m[2]);if(max>10000&&Number.isFinite(max))return {error:'unsafe_pattern',message:'正则重复次数过大，已跳过。'};count=Math.min(inputLength+1,max+1);i+=m[0].length-1;}
        else count=c==='?'?2:inputLength+1;
        if(lastGroup&&c!=='?')return {error:'unsafe_pattern',message:'重复分组可能引起灾难性回溯，已跳过；未执行这条正则。'};
        product=Math.min(Number.MAX_SAFE_INTEGER,product*count);quantifiers++;previousQuantifier=true;lastGroup=false;continue;
      }
      lastGroup=false;previousQuantifier=false;
    }
    // Native regex search can retry every input position. Fixed/optional-only
    // patterns are cheap; one unbounded atom is permitted up to the work cap.
    const anchored=source[0]==='^'&&!pattern.flags.includes('m')&&!alternations;
    let starts=anchored?1:Math.max(1,inputLength);
    // A literal prefix permits a much tighter work bound on actual messages:
    // a status-tag extractor normally has one possible starting position.
    if(!anchored&&!alternations&&typeof inputText==='string'){
      let prefix='',at=source[0]==='^'?1:0;
      for(;at<source.length;at++){const c=source[at];if(c==='\\'){const next=source[++at];if(next&&/[\\/.*+?{}()|^$[\]]/.test(next))prefix+=next;else break;}else if(/[.*+?{}()|^$[\]]/.test(c))break;else prefix+=c;}
      if(source[at]==='*'||source[at]==='?'||/^\{0(?:,|\})/.test(source.slice(at)))prefix=Array.from(prefix).slice(0,-1).join('');
      if(prefix&&prefix.length<=128){
        let count=0;const stopAfter=LIMITS.syncWork/(product*Math.pow(2,alternations)*Math.max(1,source.length));
        try{const flags='g'+(pattern.flags.includes('i')?'i':'')+(pattern.flags.includes('u')?'u':pattern.flags.includes('v')?'v':'');const literal=new RegExp(escapeRegex(prefix),flags);let match;while((match=literal.exec(inputText))!==null){count++;if(count>stopAfter)break;const cp=inputText.codePointAt(match.index);literal.lastIndex=match.index+((literal.unicode||literal.unicodeSets)&&cp>65535?2:1);}starts=Math.max(1,count);}catch{/* Keep the original conservative work bound. */}
      }
    }
    const estimate=product*Math.pow(2,alternations)*starts*Math.max(1,source.length);
    if(estimate>LIMITS.syncWork)return {error:'work_limit',message:'正则预计回溯量超过界面处理上限，已跳过；可缩短文本或简化表达式。'};
    if(quantifiers>20||alternations>32)return {error:'unsafe_pattern',message:'正则分支或重复数量过多，已跳过。'};
    return null;
  }
  function matchesMode(script,ctx) {
    if(script.disabled||!script.findRegex||!script.placement.includes(Number(ctx.placement)))return false;
    const mode=ctx.mode||'archive';
    const applicable=mode==='display'?script.markdownOnly:mode==='prompt'?script.promptOnly:mode==='worldbook'?(script.promptOnly||!script.markdownOnly&&!script.promptOnly):!script.markdownOnly&&!script.promptOnly;
    if(!applicable||ctx.isEdit&&!script.runOnEdit)return false;
    if(typeof ctx.depth==='number'&&Number.isFinite(ctx.depth)) {
      if(script.minDepth!==null&&ctx.depth<script.minDepth)return false;
      if(script.maxDepth!==null&&script.maxDepth>=0&&ctx.depth>script.maxDepth)return false;
    }
    return true;
  }
  function list(ctx) {return [...(Array.isArray(ctx.globalScripts)?ctx.globalScripts:[]),...(Array.isArray(ctx.characterScripts)?ctx.characterScripts:[])].slice(0,LIMITS.scripts).map(normalize);}
  function diagnostic(script,reason,ctx) {return {module:'regex',id:script.id,name:script.scriptName,messageId:ctx.messageId||'',mode:ctx.mode||'archive',code:reason.error||'invalid_regex',message:reason.message||str(reason)};}
  function replacement(template,captures,groups,trims,ctx,script) {
    const clean=value=>{let text=str(value);for(const trim of trims)if(trim)text=text.split(trim).join('');return text;};
    // SillyTavern uses $0 / {{match}}, numbered and named groups; unlike the
    // browser's replacement-string grammar $& and $$ are left literal.
    let text=template.replace(/\{\{match\}\}/gi,'$0').replace(/\$(\d+)|\$<([^>]+)>/g,(_,n,name)=>clean(n!==undefined?captures[Number(n)]:groups&&own(groups,name)?groups[name]:''));
    return expand(text,ctx,{kind:'regex-replace',script});
  }
  function nativeReplace(text,pattern,script,ctx) {
    const regex=new RegExp(pattern.source,pattern.flags),trims=script.trimStrings.map(t=>expand(t,ctx,{kind:'regex-trim',script}));
    let count=0,overflow=false;const edits=ctx.displayProvenance?[]:null;
    const out=text.replace(regex,function(){const args=Array.from(arguments),last=args[args.length-1],groups=last&&typeof last==='object'?last:null;const countCaptures=args.length-(groups?3:2);const captures=args.slice(0,countCaptures);if(++count>LIMITS.matches){overflow=true;return captures[0];}const output=replacement(script.replaceString,captures,groups,trims,ctx,script);if(edits)edits.push({start:args[countCaptures],end:args[countCaptures]+captures[0].length,text:output,status:/StatusPlaceHolderImpl/i.test(script.findRegex)});return output;});
    if(overflow||out.length>LIMITS.output)throw Object.assign(Error('正则结果过长或匹配次数超过上限，已跳过。'),{code:'output_limit'});
    return {text:out,matches:count,edits};
  }
  function apply(text,ctx={}) {
    text=str(text);const diagnostics=[],applied=[];let regions=(ctx.displayRegions||[]).map(r=>r.slice()),statusRegions=(ctx.displayStatusRegions||[]).map(r=>r.slice());
    for(const script of list(ctx)) {
      if(!matchesMode(script,ctx)||!text)continue;
      let reason=null;
      if(text.length>LIMITS.input)reason={error:'input_length',message:'单条文本超过 65536 字，正则已跳过。'};
      else if(script.replaceString.length>LIMITS.replacement)reason={error:'replacement_length',message:'替换文本过长，正则已跳过。'};
      const pattern=reason?{}:preparePattern(script,ctx);
      reason=reason||syncGuard(pattern,text.length,text);
      if(reason){diagnostics.push(diagnostic(script,reason,ctx));continue;}
      try {const result=nativeReplace(text,pattern,script,ctx);if(result.edits?.length){regions=mapRegions(regions,result.edits,text.length);statusRegions=mapRegions(statusRegions,result.edits,text.length,true);}text=result.text;if(result.matches)applied.push({id:script.id,name:script.scriptName,matches:result.matches,cache:cacheImpact(script)});}
      catch(error){diagnostics.push(diagnostic(script,{error:error.code||'invalid_regex',message:error.message},ctx));}
    }
    return {text,applied,diagnostics,...(ctx.displayProvenance?{regions,statusRegions}:{})};
  }
  // The worker contains only application-owned code. Cards supply data to
  // RegExp; they never supply executable JavaScript or worker source.
  const WORKER_SOURCE=`self.postMessage({ready:true});self.onmessage=function(event){const x=event.data;try{const r=new RegExp(x.source,x.flags),matches=[];let m;while((m=r.exec(x.text))!==null){matches.push({index:m.index,values:Array.from(m),groups:m.groups||null});if(matches.length>x.max){self.postMessage({error:'output_limit'});return;}if(!r.global)break;if(m[0]===''){let i=r.lastIndex;if((r.unicode||r.unicodeSets)&&i<x.text.length&&x.text.charCodeAt(i)>=55296&&x.text.charCodeAt(i)<=56319)i++;r.lastIndex=i+1;}}self.postMessage({matches});}catch(e){self.postMessage({error:'invalid_regex',message:String(e.message)});}};`;
  function workerMatches(text,pattern,timeout=LIMITS.timeout) {
    if(typeof Worker==='undefined'||typeof Blob==='undefined'||typeof URL==='undefined'||typeof URL.createObjectURL!=='function')return Promise.resolve({error:'worker_unavailable'});
    return new Promise(resolve=>{let worker,url,done=false,timer;const finish=value=>{if(done)return;done=true;clearTimeout(timer);worker?.terminate();if(url)URL.revokeObjectURL(url);resolve(value);};try{url=URL.createObjectURL(new Blob([WORKER_SOURCE],{type:'text/javascript'}));worker=new Worker(url);timer=setTimeout(()=>finish({error:'worker_unavailable'}),2000);worker.onmessage=e=>{if(e.data.ready){clearTimeout(timer);timer=setTimeout(()=>finish({error:'timeout',message:'单条正则超过 50ms，已终止并跳过；聊天可继续。'}),Math.max(1,Math.min(250,timeout)));worker.postMessage({...pattern,text,max:LIMITS.matches});}else finish(e.data);};worker.onerror=()=>finish({error:'worker_unavailable'});}catch{finish({error:'worker_unavailable'});}});
  }
  async function applyAsync(text,ctx={}) {
    text=str(text);const diagnostics=[],applied=[];let regions=(ctx.displayRegions||[]).map(r=>r.slice()),statusRegions=(ctx.displayStatusRegions||[]).map(r=>r.slice());
    for(const script of list(ctx)) {
      if(!matchesMode(script,ctx)||!text)continue;
      const pattern=preparePattern(script,ctx);
      let reason=pattern.error?pattern:text.length>LIMITS.input?{error:'input_length',message:'单条文本超过 65536 字，正则已跳过。'}:script.replaceString.length>LIMITS.replacement?{error:'replacement_length',message:'替换文本过长，正则已跳过。'}:null;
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
  return Object.freeze({version:'0.29.0',fixedLazyEnvelope,fixedLazyWorkEstimate,applyPrompt,displayWorkEstimate,mapRegions,PLACEMENT,LIMITS,normalize,importScripts,parsePattern,syncGuard,escapeRegex,apply,applyAsync,cacheImpact,hasDepth,hasScripts,depthSnapshot});
});
