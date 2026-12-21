/* v0.27 · deterministic, data-only SillyTavern world-book rules.
 * Source field names follow CCv2/CCv3 and SillyTavern world-info.js.
 * Prefix constants are frozen once per conversation; triggered entries are D
 * material. The caller owns persistence and restores state from message history.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TavernWorldbookV025 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  const POSITION = Object.freeze({before:0, after:1, ANTop:2, ANBottom:3, atDepth:4, EMTop:5, EMBottom:6, outlet:7});
  const LOGIC = Object.freeze({AND_ANY:0, NOT_ALL:1, NOT_ANY:2, AND_ALL:3});
  const DEFAULTS = Object.freeze({scanDepth:2, recursive:true, caseSensitive:false, matchWholeWords:true, includeNames:true, depth:4, groupWeight:100, maxEntries:6, maxChars:4000, maxRecursion:3});
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o||{},k);
  const object = v => v && typeof v === 'object' && !Array.isArray(v);
  const str = v => v == null ? '' : String(v);
  const clone = v => JSON.parse(JSON.stringify(v));
  const integer = (v, fallback, min=0, max=10000) => v == null || v === '' || !Number.isFinite(Number(v)) ? fallback : Math.max(min,Math.min(max,Math.trunc(Number(v))));
  const bool = (v,fallback=false) => v == null ? fallback : v === true || v === 1 || v === 'true';
  const length = v => Array.from(str(v)).length;
  function hash(text) {let h=2166136261;for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);return h>>>0;}
  function random(seed) {let n=hash(str(seed));n+=0x6D2B79F5;n=Math.imul(n^(n>>>15),n|1);n^=n+Math.imul(n^(n>>>7),n|61);return ((n^(n>>>14))>>>0)/4294967296;}
  const fingerprint = entry => hash(JSON.stringify([entry.id,entry.content,entry.keys,entry.secondaryKeys,entry.constant,entry.enabled,entry.position,entry.insertionOrder,entry.depth,entry.role,entry.selective,entry.selectiveLogic,entry.probability,entry.useProbability,entry.scanDepth,entry.caseSensitive,entry.matchWholeWords,entry.excludeRecursion,entry.preventRecursion,entry.delayUntilRecursion,entry.sticky,entry.cooldown,entry.delay,entry.group,entry.groupWeight,entry.groupOverride])).toString(36);
  function sourceBook(input) {
    if(Array.isArray(input))return {entries:input};
    if(!object(input))return {entries:[]};
    if(input.spec==='lorebook_v3'&&object(input.data))return input.data;
    if(input.cardV2?.data?.character_book)return input.cardV2.data.character_book;
    if(input.data?.character_book)return input.data.character_book;
    return input;
  }
  function sourceRows(input) {
    const book=sourceBook(input),entries=book.entries;
    if(Array.isArray(entries))return entries.map((row,i)=>[String(i),row]);
    return object(entries)?Object.entries(entries):[];
  }
  function keys(value) {
    if(typeof value==='string')value=value.split(',');
    return (Array.isArray(value)?value:[]).filter(v=>typeof v==='string').map(v=>v.trim()).filter(Boolean);
  }
  function read(raw,names,fallback) {
    for(const name of names)if(own(raw,name)&&raw[name]!=null)return raw[name];
    const ext=object(raw.extensions)?raw.extensions:{};
    for(const name of names)if(own(ext,name)&&ext[name]!=null)return ext[name];
    return fallback;
  }
  function position(raw) {
    const v=raw.extensions?.position??raw.position;
    if(v==='before_char')return POSITION.before;
    if(v==='after_char')return POSITION.after;
    if(typeof v==='string'&&own(POSITION,v))return POSITION[v];
    return integer(v,own(raw,'keys')?POSITION.after:POSITION.before,0,99);
  }
  function role(value) {return ['system','user','assistant'].includes(value)?value:['system','user','assistant'][integer(value,0,0,2)];}
  function normalizeEntries(input, options={}) {
    const book=sourceBook(input),ids=new Set();
    return sourceRows(input).filter(([,row])=>object(row)).map(([key,row],index)=>{
      if(row.__tavernWorldbookV025===1)return clone(row);
      const original=object(row.tavernRaw)?row.tavernRaw:object(row.raw)?row.raw:row;
      const raw=original===row?row:{...original,...row,extensions:{...(original.extensions||{}),...(row.extensions||{})}};
      const native=own(raw,'key')||own(raw,'uid');
      let id=str(row.id??row.uid??key);if(options.idPrefix)id=options.idPrefix+id;
      if(ids.has(id))id+=':'+index;ids.add(id);
      const entry={
        __tavernWorldbookV025:1,id,index,raw:clone(original),...(raw.cacheClassV029?{cacheClassV029:clone(raw.cacheClassV029)}:{}),
        title:str(raw.title||raw.name||raw.comment||'资料条目 '+key),content:str(raw.content),
        keys:keys(read(raw,['keys','key'],[])),secondaryKeys:keys(read(raw,['secondaryKeys','secondary_keys','keysecondary'],[])),
        enabled:raw.enabled!==false&&raw.disable!==true&&raw.disabled!==true,
        constant:bool(raw.constant),selective:bool(raw.selective,native),
        selectiveLogic:integer(read(raw,['selectiveLogic','selective_logic'],0),0,0,3),
        useRegex:bool(read(raw,['use_regex','useRegex'],false)),
        insertionOrder:integer(read(raw,['insertionOrder','insertion_order','order','priority'],100),100,-1000000,1000000),
        priority:integer(raw.priority,integer(read(raw,['insertionOrder','insertion_order','order'],100),100,-1000000,1000000),-1000000,1000000),
        position:position(raw),depth:integer(read(raw,['depth'],4),4,0,1000),role:role(read(raw,['role'],0)),
        scanDepth:integer(read(raw,['scanDepth','scan_depth'],book.scan_depth??options.scanDepth),null,0,1000),
        caseSensitive:read(raw,['caseSensitive','case_sensitive'],null)==null?null:bool(read(raw,['caseSensitive','case_sensitive'],false)),
        matchWholeWords:read(raw,['matchWholeWords','match_whole_words'],null)==null?null:bool(read(raw,['matchWholeWords','match_whole_words'],false)),
        useProbability:bool(read(raw,['useProbability','use_probability'],true),true),
        probability:integer(read(raw,['probability'],100),100,0,100),
        excludeRecursion:bool(read(raw,['excludeRecursion','exclude_recursion'],false)),
        preventRecursion:bool(read(raw,['preventRecursion','prevent_recursion'],false)),
        delayUntilRecursion:integer(read(raw,['delayUntilRecursion','delay_until_recursion'],0),0,0,1000),
        sticky:integer(read(raw,['sticky'],0),0),cooldown:integer(read(raw,['cooldown'],0),0),delay:integer(read(raw,['delay'],0),0),
        group:keys(read(raw,['group'],[])),groupWeight:integer(read(raw,['groupWeight','group_weight'],100),100,0,1000000),
        groupOverride:bool(read(raw,['groupOverride','group_override'],false)),
        useGroupScoring:bool(read(raw,['useGroupScoring','use_group_scoring'],false)),
        worldBook:raw.worldBook!==false,
      };
      // CCv3 use_regex explicitly overrides constant/selective. Delimited ST
      // regex keys work independently without requiring this optional flag.
      if(/<%[\s\S]*?%>/.test(entry.content)){entry.enabled=false;entry.ejsSkipped=true;}
      entry.fingerprint=fingerprint(entry);return entry;
    });
  }
  const SUPPORTED=new Set(['id','uid','keys','key','secondaryKeys','secondary_keys','keysecondary','title','name','comment','content','enabled','disable','disabled','constant','selective','selectiveLogic','selective_logic','use_regex','useRegex','insertionOrder','insertion_order','order','priority','position','depth','role','scanDepth','scan_depth','caseSensitive','case_sensitive','matchWholeWords','match_whole_words','probability','useProbability','use_probability','excludeRecursion','exclude_recursion','preventRecursion','prevent_recursion','delayUntilRecursion','delay_until_recursion','sticky','cooldown','delay','group','groupWeight','group_weight','groupOverride','group_override','useGroupScoring','use_group_scoring','extensions','worldBook','raw','tavernRaw','__tavernWorldbookV025','index','fingerprint','displayIndex','display_index','addMemo','cacheClassV029']);
  const meaningful=v=>v!=null&&v!==false&&v!==''&&(!Array.isArray(v)||v.length>0)&&(!object(v)||Object.keys(v).length>0);
  function describeUnsupported(input) {
    const unsupported=[],book=sourceBook(input);
    for(const key of Object.keys(book))if(!['name','description','scan_depth','recursive_scanning','entries','extensions','spec','data'].includes(key)&&meaningful(book[key]))unsupported.push('character_book.'+key);
    for(const [key,value] of Object.entries(book.extensions||{}))if(meaningful(value))unsupported.push('character_book.extensions.'+key);
    for(const [index,row] of sourceRows(input)) {
      if(!object(row))continue;
      const raw=row.tavernRaw||row.raw||row;
      for(const [key,value] of Object.entries(raw))if(!SUPPORTED.has(key)&&meaningful(value))unsupported.push('entries['+index+'].'+key);
      for(const [key,value] of Object.entries(raw.extensions||{}))if(!SUPPORTED.has(key)&&meaningful(value))unsupported.push('entries['+index+'].extensions.'+key);
      if(position(raw)===7)unsupported.push('entries['+index+'].position：Outlet 未实现，条目保留但不自动注入');
      else if(position(raw)>7)unsupported.push('entries['+index+'].position：未知位置，条目保留但不自动注入');
      if(/^\s*@@/m.test(str(raw.content)))unsupported.push('entries['+index+'].content：世界书 decorators 未实现，保留原文');
    }
    return [...new Set(unsupported)];
  }
  function hasAdvancedRules(input) {
    const book=sourceBook(input);
    if(book.recursive_scanning===true||book.scan_depth!=null)return true;
    return normalizeEntries(input).some(e=>e.constant||e.secondaryKeys.length||e.useRegex||e.keys.some(k=>/^\/.+\/[a-z]*$/i.test(k))||e.probability!==100||e.excludeRecursion||e.preventRecursion||e.delayUntilRecursion||e.sticky||e.cooldown||e.delay||e.group.length||e.position>1||e.scanDepth!=null||e.caseSensitive===true||e.matchWholeWords===false);
  }
  function compare(a,b) {return a.position-b.position||a.insertionOrder-b.insertionOrder||a.index-b.index||a.id.localeCompare(b.id);}
  function priority(a,b) {return Number(!!b._sticky)-Number(!!a._sticky)||b.priority-a.priority||b.insertionOrder-a.insertionOrder||a.index-b.index||a.id.localeCompare(b.id);}
  const warn = (list,id,code,message) => {if(!list.some(w=>w.id===id&&w.code===code&&w.message===message))list.push({module:'worldbook',id,code,message});};
  let keywordResolver;
  function withKeywordResolver(resolve,callback) {
    const previous=keywordResolver;keywordResolver=resolve;
    try{return callback();}finally{keywordResolver=previous;}
  }
  function regexTest(key,text,entry,warnings,force=false,level=0) {
    const delimited=/^\/(.*)\/([a-z]*)$/is.exec(key);
    if(!delimited&&!force)return null;
    const lengthWarning={error:'regex_length',message:'世界书正则关键词或扫描文字超过处理上限，已跳过该关键词。'};
    if(key.length>2048){warn(warnings,entry.id,lengthWarning.error,lengthWarning.message);return false;}
    const api=root.TavernRegexV025;
    const pattern=api?.parsePattern?api.parsePattern(key):{source:delimited?delimited[1]:key,flags:delimited?delimited[2]:''};
    let reason=api?.syncGuard?api.syncGuard(pattern,text.length,text.length<=65536?text:undefined):null;
    // The standalone worldbook build retains its conservative fallback.
    if(!api?.syncGuard&&/[+*?{]|\\[1-9]|\\k</.test(pattern.source))reason={error:'unsafe_pattern',message:'复杂世界书正则需要正则模块的安全检查，已跳过。'};
    if(text.length>65536&&(!reason||reason.error==='work_limit'))reason=lengthWarning;
    if(reason?.error==='work_limit'&&api?.keywordGuard)reason=api.keywordGuard(pattern,text,reason);
    if(['work_limit','regex_length'].includes(reason?.error)){
      const resolution=keywordResolver?.(pattern,text,level);
      if(typeof resolution==='boolean')return resolution;
      if(resolution?.error)reason={error:resolution.error,message:{
        timeout:'世界书关键词正则执行超时，已跳过。',
         worker_budget:'本轮世界书隔离扫描已达到关键词数量上限，已跳过该关键词。',
        worker_unavailable:'世界书关键词正则的隔离执行环境不可用，已跳过。',
        invalid_regex:'世界书关键词正则无效，已跳过。',
      }[resolution.error]||'世界书关键词正则未能在隔离环境执行，已跳过。'};
    }
    if(reason){warn(warnings,entry.id,reason.error,reason.message||'世界书正则不满足安全执行条件，已跳过。');return false;}
    try {return new RegExp(pattern.source,pattern.flags).test(text);}
    catch {warn(warnings,entry.id,'invalid_regex','世界书关键词正则无效，已跳过：'+key);return false;}
  }
  function matchKey(key,text,entry,options,warnings,level) {
    if(typeof options.expandKey==='function')key=str(options.expandKey(key,entry));
    if(!key.trim())return false;
    const regex=regexTest(key,text,entry,warnings,entry.useRegex,level);if(regex!==null)return regex;
    const sensitive=entry.caseSensitive??options.caseSensitive??DEFAULTS.caseSensitive;
    if(!sensitive){key=key.toLowerCase();text=text.toLowerCase();}
    if(!(entry.matchWholeWords??options.matchWholeWords??DEFAULTS.matchWholeWords)||key.split(/\s+/).length>1)return text.includes(key);
    // Same custom \W boundary as ST, rather than JavaScript \b (which fails
    // on punctuation keywords). Escaping makes this generated pattern linear.
    const escaped=key.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return new RegExp('(?:^|\\W)('+escaped+')(?:$|\\W)').test(text);
  }
  function scanBuffer(messages,depth,options) {
    if(!depth)return '';
    return messages.slice(-depth).reverse().map(m=>{
      const name=str(m.name||(m.role==='user'?options.userName:options.charName));
      return '\x01'+((options.includeNames??DEFAULTS.includeNames)&&name?name+': ':'')+str(m.content??m.mes);
    }).join('\n');
  }
  function conditions(entry,text,options,warnings,level) {
    const matched=entry.keys.filter(k=>matchKey(k,text,entry,options,warnings,level));
    if(!matched.length)return null;
    let secondary=[];
    if(entry.selective&&entry.secondaryKeys.length) {
      secondary=entry.secondaryKeys.filter(k=>matchKey(k,text,entry,options,warnings,level));
      const any=secondary.length>0,all=secondary.length===entry.secondaryKeys.length;
      if(![any,!all,!any,all][entry.selectiveLogic])return null;
    }
    return {matched,secondary,score:matched.length+secondary.length};
  }
  function groupFilter(candidates,selected,seed,warnings) {
    let rows=[...candidates];
    const taken=new Set(selected.flatMap(e=>e.group));
    rows=rows.filter(e=>!e.group.some(g=>taken.has(g)));
    const groups=[...new Set(rows.flatMap(e=>e.group))].sort();
    for(const group of groups) {
      let members=rows.filter(e=>e.group.includes(group));if(members.length<2)continue;
      const stickies=members.filter(e=>e._sticky);
      if(stickies.length)members=stickies;
      else if(members.some(e=>e.useGroupScoring)){const top=Math.max(...members.map(e=>e._score||0));members=members.filter(e=>(e._score||0)===top);}
      const overrides=members.filter(e=>e.groupOverride).sort((a,b)=>b.insertionOrder-a.insertionOrder||a.index-b.index);
      let winner=overrides[0];
      if(!winner){const total=members.reduce((n,e)=>n+e.groupWeight,0);if(total>0){let roll=random(seed+'|group|'+group)*total;for(const e of members){roll-=e.groupWeight;if(roll<0){winner=e;break;}}}}
      if(winner){winner.reasons.push('互斥组 '+group+'：'+(overrides.length?'按顺序优先':stickies.length?'持续状态优先':'权重选择'));rows=rows.filter(e=>e===winner||!e.group.includes(group));}
      else {rows=rows.filter(e=>!e.group.includes(group));warn(warnings,'group:'+group,'group_weight','互斥组 '+group+' 的权重均为 0，未选入条目。');}
    }
    return rows;
  }
  function cost(entry,hasPrevious) {return length('【世界书 · '+entry.title+'】\n'+entry.content)+(hasPrevious?2:0);}
  function probability(entry,seed,warnings) {
    if(entry._sticky||!entry.useProbability||entry.probability===100)return true;
    const value=random(seed+'|probability|'+entry.id)*100;
    if(value<entry.probability){entry.reasons.push('概率命中 '+entry.probability+'%');return true;}
    warn(warnings,entry.id,'probability_miss','概率未命中 '+entry.probability+'%，本轮跳过。');return false;
  }
  function publicEntry(entry,options,warnings) {
    const row={...entry};delete row._sticky;delete row._score;
    if(row.position===POSITION.atDepth){const limit=integer(options.depthLimits?.[row.id]??row.raw?.mizukiDepthLimit,4,0,10);row.requestedDepth=row.depth;row.depth=Math.min(row.depth,limit,10);if(row.requestedDepth>row.depth)warn(warnings,row.id,'depth_cap','深度大于 4 会降低缓存命中；此条深度 '+row.requestedDepth+' 已按 '+row.depth+' 处理，可在角色设置逐条放开到 10。');}
    return row;
  }
  function evaluate(options={}) {
    const book=sourceBook(options.book||options.entries||[]);
    const entries=normalizeEntries(options.entries||book),messages=Array.isArray(options.messages)?options.messages:[];
    const count=integer(options.messageCount,messages.length,0,10000000);
    const turnId=str(options.turnId??messages.findLast?.(m=>m.role==='user')?.id??messages.at(-1)?.id??count);
    const rerollCount=integer(options.rerollCount,0,0,1000000),seed=turnId+'|rewrite:'+rerollCount;
    const maxEntries=integer(options.maxEntries,6,0,1000),maxChars=integer(options.maxChars,4000,0,2000000);
    const warnings=[],selected=[],budgetDropped=new Map(),effects=Object.create(null),previous=object(options.previousState)?options.previousState:{};
    const defaultScan=integer(options.scanDepth??book.scan_depth,2,0,1000);
    const recursive=options.recursive??book.recursive_scanning??DEFAULTS.recursive;
    const limit=integer(options.maxRecursion,3,0,3);let used=0,usedConstants=0,constantCount=0;
    const split=options.splitConstantBudget===true,constantMax=integer(options.constantMaxChars,maxChars,0,2000000);
    const entryById=new Map(entries.map(e=>[e.id,e]));
    for(const [id,value] of Object.entries(previous.effects||{})){
      const entry=entryById.get(id);if(!entry||!object(value)||value.fingerprint!==entry.fingerprint||count<=value.startedAt)continue;
      const effect=clone(value);
      if(effect.stickyUntil&&count>=effect.stickyUntil){effect.stickyUntil=0;effect.cooldownUntil=entry.cooldown?count+entry.cooldown:0;}
      if(effect.cooldownUntil&&count>=effect.cooldownUntil)effect.cooldownUntil=0;
      if(effect.stickyUntil||effect.cooldownUntil)effects[id]=effect;
    }
    // Keep prompt data raw. Recursive scanning may need expanded macros, but
    // doing that on returned content would bake dynamic values into C/@depth
    // before the assembler can move them into the D current-state block.
    const prepared=entry=>({...entry,reasons:[]});
    const scanContent=entry=>typeof options.scanContent==='function'?str(options.scanContent(entry.content,entry)):entry.content;
    const measuredCost=entry=>cost({...entry,
      content:typeof options.measureContent==='function'?str(options.measureContent(entry.content,entry)):entry.content,
      title:typeof options.measureTitle==='function'?str(options.measureTitle(entry.title,entry)):entry.title,
    },false);
    const take=(rows,probabilitySeed,constant=false)=>{
      const accepted=[];
      for(const entry of groupFilter(rows.sort(priority),selected,probabilitySeed,warnings)){
        if(!probability(entry,probabilitySeed,warnings))continue;
        const baseChars=measuredCost(entry),bucketCount=split?(constant?constantCount:selected.length-constantCount):selected.length;
        const needed=baseChars+(bucketCount?2:0),cost=split?(constant?usedConstants:used-usedConstants):used;
        if(((!split||!constant)&&bucketCount>=maxEntries)||cost+needed>(split&&constant?constantMax:maxChars)){budgetDropped.set(entry.id,{id:entry.id,title:entry.title,chars:baseChars});warn(warnings,entry.id,'budget','超过本轮世界书与资料引用上限，未选入：'+entry.title);continue;}
        const row=publicEntry(entry,options,warnings);row.budgetChars=baseChars;used+=needed;if(constant){usedConstants+=needed;constantCount++;}selected.push(row);accepted.push(row);
        if(!constant&&!entry._sticky&&(entry.sticky||entry.cooldown))effects[entry.id]={fingerprint:entry.fingerprint,startedAt:count,stickyUntil:entry.sticky?count+entry.sticky:0,cooldownUntil:entry.cooldown?count+entry.cooldown:0};
      }
      return accepted;
    };
    const enabledConstants=entries.filter(e=>e.enabled&&e.constant&&e.content.trim()&&e.position<=6);
    const constantDemand=options.reportConstantBudget?enabledConstants.reduce((sum,e,i)=>sum+measuredCost(e)+(i?2:0),0):0;
    if(constantDemand>constantMax){
      const nice=n=>n.toLocaleString('en-US');
      warn(warnings,'constants','constant_budget_overflow','常驻条目共 '+nice(constantDemand)+' 字，已超过世界书预算 '+nice(constantMax)+' 字；可在角色页提高预算（最高 2,000,000）。每轮完整发送粗估：英文约 '+nice(Math.ceil(constantDemand/4))+' tokens，中文约 '+nice(Math.ceil(constantDemand/1.5))+' tokens。');
      Object.assign(warnings.at(-1),{demand:constantDemand,budget:constantMax,suggested:Math.min(2000000,Math.ceil(constantDemand*1.1/10000)*10000)});
    }
    const suppliedSnapshot=Array.isArray(options.constantsSnapshot)?options.constantsSnapshot:null;
    const frozen=suppliedSnapshot||(!options.resetConstants&&previous.constantsInitialized&&Array.isArray(previous.constantRows)?previous.constantRows:null);
    let constantRows;
    if(frozen){constantRows=clone(frozen).filter(row=>!/<%[\s\S]*?%>/.test(row.content));for(const row of constantRows){const baseChars=Number.isSafeInteger(row.budgetChars)&&row.budgetChars>=0?row.budgetChars:measuredCost(row);row.budgetChars=baseChars;const needed=baseChars+(selected.length?2:0);used+=needed;usedConstants+=needed;constantCount++;selected.push(row);}if((!split&&selected.length>maxEntries)||usedConstants>constantMax)warn(warnings,'constants','frozen_budget','常驻世界书已在本段对话冻结；缩小引用上限将在新对话生效。');}
    else {
      const constants=enabledConstants.map(prepared);
      for(const row of constants)row.reasons.push('常驻（对话内冻结）');
      constantRows=take(constants,str(options.chatId||turnId)+'|constants',true);
    }
    const selectedIds=new Set(selected.map(e=>e.id)),failed=new Set();
    let recursionContents=selected.filter(e=>!e.preventRecursion).map(scanContent),maxLevel=0;
    for(let level=0;level<=limit;level++) {
      if(level>0&&(!recursive||!recursionContents.length))break;
      const candidates=[];
      for(const entry of entries){
        if(!entry.enabled||entry.constant||!entry.content.trim()||entry.position>6||selectedIds.has(entry.id)||failed.has(entry.id))continue;
        const effect=effects[entry.id],sticky=!!(effect?.stickyUntil&&count<effect.stickyUntil);
        if(count<entry.delay||!sticky&&effect?.cooldownUntil&&count<effect.cooldownUntil)continue;
        if(!sticky&&(level===0&&entry.delayUntilRecursion||level>0&&(entry.excludeRecursion||entry.delayUntilRecursion>level)))continue;
        const text=scanBuffer(messages,entry.scanDepth??defaultScan,options)+(level>0?'\n'+recursionContents.join('\n'):'');
        const matches=sticky?{matched:[],secondary:[],score:0}:conditions(entry,text,options,warnings,level);
        if(!matches)continue;
        const row=prepared(entry);row._sticky=sticky;row._score=matches.score;
        row.recursionDepth=level;row.matchedKeys=matches.matched;
        row.reasons.push(sticky?'持续状态（不重复抽概率）':(level>0?'递归 '+level+'：':'关键词：')+matches.matched.join('、'));
        if(matches.secondary.length)row.reasons.push('次级关键词：'+matches.secondary.join('、'));
        candidates.push(row);
      }
      const beforeWarnings=warnings.length,added=take(candidates,seed);
      for(const item of warnings.slice(beforeWarnings))if(['probability_miss','budget'].includes(item.code))failed.add(item.id);
      for(const row of added)selectedIds.add(row.id);
      if(added.length)maxLevel=level;
      const feed=added.filter(e=>!e.preventRecursion).map(scanContent);
      if(level>0&&!feed.length){
        // Numeric delay-until-recursion levels may legitimately be the next
        // eligible tier even when this tier activated no new content.
        if(!entries.some(e=>e.delayUntilRecursion>level&&e.delayUntilRecursion<=limit&&!selectedIds.has(e.id)))break;
      }
      recursionContents.push(...feed);
      if(!recursionContents.length)break;
    }
    if(maxLevel===limit&&limit>0)warn(warnings,'recursion','recursion_limit','世界书递归最多 3 层；更深的递归链留待以后轮次触发。');
    const ordered=selected.sort(compare),constants=ordered.filter(e=>e.constant),depthEntries=ordered.filter(e=>e.position===4),triggered=ordered.filter(e=>!e.constant&&e.position!==4);
    const carried=object(previous.constantBudgetDropped)?Object.values(previous.constantBudgetDropped):[];
    if(frozen)for(const item of carried)if(entryById.has(item.id)&&entryById.get(item.id).constant)budgetDropped.set(item.id,item);
    const constantBudgetDropped=Object.fromEntries([...budgetDropped].filter(([id])=>entryById.get(id)?.constant));
    const state={version:1,turnId,rerollCount,messageCount:count,constantsInitialized:true,constantRows:clone(constantRows),effects,...(Object.keys(constantBudgetDropped).length?{constantBudgetDropped}:{})};
    return {constants,triggered,depthEntries,selected:ordered,state,reasons:ordered.map(e=>({id:e.id,title:e.title,reasons:[...e.reasons],constant:e.constant,recursionDepth:e.recursionDepth||0})),warnings,budgetDropped:[...budgetDropped.values()],templateSkipped:entries.filter(row=>row.ejsSkipped).map(({id,title})=>({id,title})),chars:used,triggerChars:used-usedConstants,constantChars:usedConstants,remainingEntries:Math.max(0,maxEntries-ordered.length+(split?constantCount:0)),remainingChars:Math.max(0,maxChars-used+(split?usedConstants:0)),recursionDepth:maxLevel};
  }
  return Object.freeze({POSITION,LOGIC,DEFAULTS,sourceBook,normalizeEntries,hasAdvancedRules,describeUnsupported,evaluate,withKeywordResolver,compare,random,fingerprint});
});


/* v0.25: a deliberately small, data-only Quick Reply / command parser.
 * Source formats: SillyTavern QuickReplySet.js and QuickReply.js (release).
 * This module never executes JavaScript, STscript closures, or automatic hooks.
 */
(function(root){
 'use strict';
 const COMMANDS=Object.freeze({send:'发送文字',continue:'继续生成',reroll:'重写最后回复',regen:'重写最后回复',photo:'打开拍照',roll:'掷骰',setvar:'设置对话变量',getvar:'读取对话变量',addvar:'增加变量',incvar:'变量加一',echo:'本地提示'});
 const string=v=>typeof v==='string'?v:'';
 const clone=v=>JSON.parse(JSON.stringify(v));
 function commandName(text){return /^\s*\/([A-Za-z][\w-]*)(?=\s|\||$)/.exec(string(text))?.[1]?.toLowerCase()||'';}
 function splitCommands(text){
  const out=[];let part='',quote='',escaped=false,macro=0;
  for(let i=0;i<text.length;i++){
   const ch=text[i];
   if(escaped){part+=ch==='|'?'\uE025':('\\'+ch);escaped=false;continue;}
   if(ch==='\\'){escaped=true;continue;}
   if(ch==='"'||ch==="'"){if(quote===ch)quote='';else if(!quote&&(i===0||/[\s=|]/.test(text[i-1])))quote=ch;part+=ch;continue;}
   if(!quote&&text.slice(i,i+2)==='{{'){macro++;part+='{{';i++;continue;}
   if(!quote&&macro&&text.slice(i,i+2)==='}}'){macro--;part+='}}';i++;continue;}
   const newline=ch==='\n'&&/^\s*\/[A-Za-z]/.test(text.slice(i+1));
   if(!quote&&!macro&&(ch==='|'||newline)){if(part.trim())out.push(part.trim());part='';continue;}
   part+=ch;
  }
  if(escaped)part+='\\';if(part.trim())out.push(part.trim());
  return out.map(x=>x.replace(/\uE025/g,'|'));
 }
 function parse(text){
  text=string(text);const name=commandName(text);
  if(!Object.hasOwn(COMMANDS,name))return {isCommand:false,unknown:/^\s*\//.test(text),commands:[]};
  if(/\{:[\s\S]*|:\}|\|\||\$\(/.test(text))return {isCommand:true,commands:[],error:'不支持 STscript 条件、循环、闭包或双管道。'};
  const segments=splitCommands(text),commands=[];
  if(segments.length>64)return {isCommand:true,commands:[],error:'一次最多执行 64 条快捷命令。'};
  for(const segment of segments){
   const n=commandName(segment);
   if(!Object.hasOwn(COMMANDS,n))return {isCommand:true,commands:[],error:'不支持的命令：'+(n?'/'+n:segment.slice(0,40))};
   commands.push({name:n,arg:segment.replace(/^\s*\/[\w-]+(?:\s+|$)/,'')});
  }
  return {isCommand:true,commands};
 }
 function variableArgument(text,needsKey=false){
  const raw=string(text).trim(),re=needsKey?/^key=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s]+))(?:\s+([\s\S]*))?$/:/^(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s]+))(?:\s+([\s\S]*))?$/;
  const match=re.exec(raw);if(!match)throw Error(needsKey?'格式：/setvar key=名字 值':'请填写变量名。');
  const name=(match[1]??match[2]??match[3]??'').replace(/\\([\\"'])/g,'$1');
  if(!name||name.length>200||['__proto__','prototype','constructor'].includes(name))throw Error('变量名无效。');
  return {name,value:match[4]??''};
 }
 function normalize(row,index=0){
  row=row&&typeof row==='object'?row:{};
  const content=string(row.content??row.message),parsed=parse(content);
  const reasons=[];
  if(parsed.error)reasons.push(parsed.error);
  if(parsed.unknown)reasons.push('不支持的 STscript 命令：/'+(commandName(content)||'?'));
  if(/\{:[\s\S]*|:\}/.test(content))reasons.push('不支持 STscript 闭包。');
  const automatic=Object.keys(row).filter(k=>/^(executeOn|executeBeforeGeneration)/.test(k)&&!!row[k]);
  return {id:String(row.id??('qr-'+index)),label:string(row.label)||'快捷回复 '+(index+1),title:string(row.title),content,
   behavior:['send','fill','insert'].includes(row.behavior)?row.behavior:'send',hidden:row.hidden===true||row.isHidden===true,
   disabled:row.disabled===true||!!reasons.length,disabledReason:reasons.join('；')||string(row.disabledReason),
   ...(automatic.length?{ignoredAutoTriggers:automatic}:{}),...(row.source?{source:clone(row.source)}:{})};
 }
 function importCollection(input){
  const data=typeof input==='string'?JSON.parse(input):input;
  const sets=Array.isArray(data)?(data.every(x=>x&&Array.isArray(x.qrList))?data:[{name:'导入的快捷回复',qrList:data}]):[data];
  const buttons=[],warnings=[];
  for(const set of sets){
   if(!set||typeof set!=='object'||!Array.isArray(set.qrList??set.buttons))throw Error('请选择酒馆 Quick Reply 集合 JSON（qrList）或本包导出的快捷回复。');
   const list=set.qrList??set.buttons;
   for(const [index,raw] of list.entries()){
    const row=normalize({...raw,behavior:raw.behavior||(set.disableSend?'fill':'send')},buttons.length);
    row.id='qr-'+buttons.length+'-'+String(raw.id??index);row.source={set:clone(set),row:clone(raw)};delete row.source.set.qrList;delete row.source.set.buttons;
    row.injectInput=set.injectInput===true;row.placeBeforeInput=set.placeBeforeInput===true;
    if(row.disabledReason)warnings.push(row.label+'：已禁用，'+row.disabledReason);
    if(row.ignoredAutoTriggers?.length)warnings.push(row.label+'：自动触发未启用（'+row.ignoredAutoTriggers.join('、')+'）');
    if(raw.contextList?.length)warnings.push(row.label+'：上下文菜单绑定未启用，原值保留。');
    buttons.push(row);
   }
  }
  return {buttons,warnings};
 }
 const api={COMMANDS,commandName,splitCommands,parse,variableArgument,normalize,importCollection};
 root.TavernQuickRepliesV025=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis==='object'?globalThis:this);


