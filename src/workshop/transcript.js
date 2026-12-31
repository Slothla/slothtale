function createWorkshopTranscript(services) {
  const rules=createWorkshopParseRules(),parsers=createWorkshopTranscriptParsers(rules);
  const maxFile=8*1024*1024,maxEntry=4*1024*1024,maxTotal=12*1024*1024;
  const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  let generation=0,current=null,permit=null,reviewed=null,attempts=0,sampleSource=null;
  const digest=async data=>{
    const hex=await services.hash(data);
    if(typeof hex!=='string'||!/^[0-9a-f]{64}$/i.test(hex))throw Error('需要注入 SHA-256');
    return hex;
  };
  const stable=value=>JSON.stringify(value,(_,v)=>v && typeof v==='object'&&!Array.isArray(v)?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  const signature=value=>digest(encoder.encode(stable(value)));
  const stop=signal=>{if(signal?.aborted)throw Error('已取消');};
  function reset(){generation++;current=null;permit=null;}
  function sample(raw,start,end,budget,second) {
    reviewed=null;
    const ranges=[{start,end}];
    if(second)ranges.push({start:second.start,end:second.end});
    if(typeof raw!=='string'||raw.length>maxFile||ranges.some((r,i)=>!Number.isSafeInteger(r.start)||!Number.isSafeInteger(r.end)||
      r.start<0||r.end>raw.length||r.end<=r.start||r.end-r.start>6000||i&&r.start<=end)||end-start===raw.length)
      throw Error('请选择最多 6000 字符的局部样本');
    const material=ranges.map(r=>raw.slice(r.start,r.end)).join('\n…\n');
    if(material.length>6000)throw Error('请选择最多 6000 字符的局部样本');
    if(!Number.isSafeInteger(budget)||budget<=0||typeof services.estimateTokens!=='function')throw Error('样本预算无效');
    const cost=services.estimateTokens(material);
    if(!Number.isSafeInteger(cost)||cost<1||cost>budget)throw Error('样本超过模型预算');
    if(services.sourceHasCredentials?.(material)!==false || /\u0000|(?:^|[\s"{,])(?:account(?:_?id)?|email|手机号|账号|账户|authorization|cookie|api[_-]?key)\s*["']?\s*[:：=]/im.test(material))
      throw Error('请移除账号、凭据或二进制内容');
    if(raw!==sampleSource){attempts=0;sampleSource=raw;}
    reviewed=Object.freeze({sample:material,start,end,estimatedTokens:cost});return reviewed;
  }
  function defaultSample(raw,budget){
    // Prefer a middle window with a speaker change, even if turns are long.
    const middle=Math.floor(raw.length/2);
    function labels(text){
      return new Set([...text.matchAll(/^(?:[^\p{L}\r\n]{0,32})([\p{L}\p{M}_-]{1,40})/gmu)].map(m=>m[1]));
    }
    let size=Math.min(4000,Math.floor(raw.length*0.8));
    while(size>1){
      let end=Math.floor(size/2);
      const first=labels(raw.slice(0,end));
      let start=middle;
      for(const pos of [middle, middle-Math.floor(end/2),middle+Math.floor(end/2)]){
        if(pos<=end||pos+end>raw.length)continue;
        const line=raw.lastIndexOf('\n',pos-1)+1;
        const at=line>end&&pos-line<end/2?line:pos;
        if(pos===middle)start=at;
        if(first.size>1)break;
        const names=labels(raw.slice(at,at+end));
        if(new Set([...first,...names]).size>=2){start=at;break;}
      }
      if(/[\ud800-\udbff]/.test(raw[end-1]))end--;
      if(/[\udc00-\udfff]/.test(raw[start]))start++;
      let tail=Math.min(raw.length,start+end);
      if(/[\ud800-\udbff]/.test(raw[tail-1]))tail--;
      const cost=services.estimateTokens(raw.slice(0,end)+'\n…\n'+raw.slice(start,tail));
      if(cost<=budget)return sample(raw,0,end,budget,{start,end:tail});
      size=Math.floor(size*0.9*budget/cost);
    }
    throw Error('样本超过模型预算');
  }
  async function propose(ticket,{revise=false,signal}={}) {
    stop(signal);
    if(!reviewed||ticket!==reviewed||attempts>1||!!attempts!==revise)throw Error('请预览样本；仅允许一次主动修订');
    reviewed=null;attempts++;
    const answer=await services.suggest(ticket.sample,{signal});stop(signal);
    return rules.validate(answer);
  }
  async function preview(input,settings={}) {
    reset();const epoch=generation,{signal,...rest}=settings;stop(signal);
    let rule=rest.rule==null?null:rules.validate(rest.rule);
    const options=structuredClone({...rest,rule});
    const manual=options.manual??[];
    if(!Array.isArray(manual)||manual.length>2048||manual.some(m=>!m||!Number.isSafeInteger(m.start)||m.start<0||
      !['message','metadata','unmatched'].includes(m.kind))||new Set(manual.map(m=>m.start)).size!==manual.length)throw Error('人工边界无效');
    if(!['rp','companion'].includes(options.roleMode??'rp'))throw Error('角色模式无效');
    if(manual.length&&rule?.inputKind!=='text-lines')throw Error('人工行边界需要文本拆分规则');
    const check=()=>{stop(signal);if(epoch!==generation)throw Error('预览已变更');};
    let bytes;
    if(typeof input==='string'){
      if(input.length>maxFile)throw Error('文本超过上限，请按会话拆分');bytes=encoder.encode(input);
    }else if(input instanceof Uint8Array)bytes=input.slice(0,Math.min(input.length,maxFile+1));
    else if(Number.isSafeInteger(input?.size)&&input.size>=0&&input.size<=maxFile)bytes=new Uint8Array(await input.arrayBuffer());
    else throw Error('文件超过上限或无法读取，请按会话拆分');
    if(bytes.length>maxFile)throw Error('文件超过上限');
    const sourceHash=await digest(bytes);check();
    const messages=[],coverage=[],issues=[],formats=new Set(),entries=[],keys=new Set();
    let choices=[],character;
    const conversations=new Set(),identified=new Set();
    let steps=0;
    function tick(){check();if(++steps>250000)throw Error('扫描预算超过上限，请按会话拆分');}
    function issue(reason,range){if(issues.length<1024)issues.push({reason,...range});}
    async function parseOne(data,entry,rawOverride) {
      check();const raw=rawOverride??decoder.decode(data);
      const entryHash=entry?await digest(data):sourceHash;
      const session=entry?sourceHash+'#'+entry:sourceHash;
      const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,0));check();};
      if(!rule&&!entry){
        const detection=await workshopDetectRules(raw,rules,parsers,{session,tick,pause});
        options.unknown=detection.unknown;
        choices=detection.choices??[];
        if(choices.length){
          rule=options.rule=choices[0].rule;
          character=choices[0].character;
        }
      }
      const spans=[];
      function span(start,end,kind,reason,pointer){
        if(end>start)spans.push({entry,start,end,kind,reason,...(pointer===undefined?{}:{pointer})});
      }
      function message(m){
        tick();if(messages.length>=20000||m.rawText.length>131072)throw Error('消息数或单条消息过长，请按段拆分');
        const range=m.sourceRange,conversationId=m.conversationId;
        conversations.add(conversationId);
        const sourceMessageId=m.sourceMessageId??(entryHash+':'+range.start);
        const locator=JSON.stringify([entry,conversationId,sourceMessageId]);
        if(keys.has(locator))issue('同一会话存在重复消息 ID',{entry,...range});
        keys.add(locator);
        const speakerId=options.speakerMap && Object.hasOwn(options.speakerMap,locator)?options.speakerMap[locator]:m.speakerId;
        if(typeof speakerId!=='string'||!speakerId||speakerId.length>256)throw Error('说话人映射无效');
        const hiddenBlocks=[...(m.hiddenBlocks??[])];
        const shown=(m.visibleProjection??m.rawText).replace(/<!--[\s\S]*?(?:-->|$)/g,s=>{hiddenBlocks.push(s);return '';});
        const visibleProjection=shown.replace(/\r\n?/g,'\n').trim();
        if(!visibleProjection&&!m.excluded)issue('空消息或仅有隐藏内容',{entry,...range});
        const time=normalizeTime(m.date,options.timezoneOffset);
        messages.push({sourceHash,entryHash,entry,conversationId,sourceMessageId,locator,speakerId,
          role:m.role,targetRole:speakerId===options.targetSpeaker?'target':options.targetSpeaker?'other':'unassigned',
          sourceRange:range,rawText:m.rawText,visibleProjection,hiddenBlocks,time,sequence:messages.length,
          branchId:m.branchId,selectedBranch:m.selectedBranch??true,excluded:!!m.excluded,attachments:m.attachments??[]});
        if(range.pointer===undefined)span(range.start,range.end,'message',sourceMessageId);
      }
      const out={raw,session,tick,pause,span,message,format:name=>formats.add(name),issue:(s,r)=>issue(s,{entry,...r})};
      await parsers.parse(raw,out,options);
      let cursor=0;
      for(const row of spans.sort((a,b)=>a.start-b.start)){
        if(row.start<cursor||row.end>raw.length)throw Error('来源区间重叠或越界');
        if(cursor<row.start)coverage.push({entry,start:cursor,end:row.start,kind:'metadata',reason:'结构标点或空白'});
        coverage.push(row);cursor=row.end;
      }
      if(cursor<raw.length)coverage.push({entry,start:cursor,end:raw.length,kind:'metadata',reason:'结构标点或空白'});
      entries.push({name:entry,bytes:data.byteLength,characters:raw.length,hash:entryHash});
    }
    const zipped=bytes[0]===80&&bytes[1]===75&&((bytes[2]===3&&bytes[3]===4)||(bytes[2]===5&&bytes[3]===6));
    if(zipped){
      if(typeof services.openZip!=='function')throw Error('缺少 ZIP 读取服务');
      const archive=await services.openZip(new Blob([bytes]));check();
      if(archive.names.length>256)throw Error('ZIP 条目过多');
      let total=0;const directory=[];
      for(const name of archive.names){
        const clean=name.normalize('NFC').replace(/\\/g,'/'),parts=clean.replace(/\/$/,'').split('/');
        if(clean.length>512||parts.some(p=>!p||p==='.'||p==='..'||/[:\x00-\x1f]/.test(p)))throw Error('ZIP 路径无效');
        const identity=parts.join('/').toLowerCase();if(identified.has(identity))throw Error('ZIP 条目重复');
        identified.add(identity);const size=archive.size(name);
        if(!Number.isSafeInteger(size)||size<0||size>maxEntry||(total+=size)>maxTotal)throw Error('ZIP 展开量超过上限');
        directory.push({name,clean,size});
      }
      for(const {name,clean,size} of directory){
        check();
        if(clean.endsWith('/')||/(?:^|\/)(?:user|account)\.json$/i.test(clean)){
          entries.push({name:clean,bytes:size,kind:'metadata',reason:'目录或账号文件'});continue;
        }
        const data=await archive.bytes(name,size);check();
        if(!(data instanceof Uint8Array)||data.length!==size)throw Error('ZIP 条目长度不符');
        let raw;try{raw=decoder.decode(data);}catch{}
        if(raw===undefined||raw.includes('\u0000')){
          entries.push({name:clean,bytes:size,kind:'metadata',reason:'二进制附件占位'});continue;
        }
        // Recognize the DS index by its record shape; filenames are only source locators.
        if(/^\s*\[/.test(raw)&&!rule){
          let index;try{index=JSON.parse(raw);}catch{}
          if(Array.isArray(index)&&index.length&&index.every(v=>v&&typeof v==='object'&&'id' in v&&'title' in v&&
            Object.keys(v).every(k=>['id','title','inserted_at','updated_at'].includes(k)))){
            entries.push({name:clean,bytes:size,kind:'metadata',reason:'会话目录'});continue;
          }
        }
        await parseOne(data,clean,raw);
      }
    }else await parseOne(bytes,'',typeof input==='string'?input:undefined);
    check();
    const order=options.conversationOrder??[...conversations];
    if(!Array.isArray(order)||!order.length&&messages.length||new Set(order).size!==order.length||
      order.some(id=>!conversations.has(id)))throw Error('会话选择或顺序无效');
    const rank=new Map(order.map((id,i)=>[id,i]));
    for(const m of messages)if(!rank.has(m.conversationId))m.excluded=true;
    messages.sort((a,b)=>(rank.get(a.conversationId)??Infinity)-(rank.get(b.conversationId)??Infinity)||a.sequence-b.sequence);
    messages.forEach((m,i)=>{m.sequence=i;});
    const active=messages.filter(m=>!m.excluded),counts=new Map();
    for(const m of active)counts.set(m.speakerId,(counts.get(m.speakerId)??0)+1);
    const ranked=[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a));
    const users=new Set(active.filter(m=>m.role==='user').map(m=>m.speakerId));
    if((choices.length||options.chooseSpeakers)&&!options.playerSpeaker&&users.size!==1&&counts.size>1)
      options.playerSpeaker=[...users][0]??active[0].speakerId;
    if(options.playerSpeaker){
      for(const m of active)m.role=m.speakerId===options.playerSpeaker?'user':'assistant';
    }
    if(!active.length)issue('零条有效消息',{});
    if(new Set(active.map(m=>m.role)).size<2)issue('仅识别到单方发言',active[0]?.sourceRange??{});
    const candidates=new Set(active.filter(m=>m.role==='assistant').map(m=>m.speakerId));
    if(!options.targetSpeaker&&(choices.length||options.chooseSpeakers)&&candidates.size>1){
      options.targetSpeaker=candidates.has(character)?character:ranked.find(id=>candidates.has(id));
      for(const m of messages)m.targetRole=m.speakerId===options.targetSpeaker?'target':'other';
    }
    if(options.targetSpeaker&&!counts.has(options.targetSpeaker))issue('目标说话人未出现',{});
    if(!options.targetSpeaker&&candidates.size>1)issue('请选择目标说话人',{});
    if(!options.targetSpeaker&&candidates.size===1){
      const [target]=candidates;for(const m of messages)m.targetRole=m.speakerId===target?'target':'other';
    }
    if(Object.keys(options.branches??{}).some(id=>!conversations.has(id)))issue('所选分支的会话不存在',{});
    if(coverage.some(s=>s.kind==='unmatched'))issue('存在未匹配区间',{});
    const extremes=[0,Math.floor(active.length/2),active.length-1,Math.floor(active.length/4),Math.floor(3*active.length/4)];
    const summary={total:messages.length,active:active.length,speakers:Object.fromEntries(counts),unknownDates:active.filter(m=>m.time.quality==='unknown').length,
      attachments:active.reduce((a,m)=>a+m.attachments.length,0),hidden:messages.reduce((a,m)=>a+m.hiddenBlocks.length,0),
      skippedBranches:messages.filter(m=>!m.selectedBranch).length,samples:[...new Set(extremes)].map(i=>active[i]?.locator).filter(Boolean)};
    const parserVersion='w4.1',ruleHash=await signature(rule),canonicalParseResultHash=await signature({messages,coverage,issues,entries}),
      selectionAndOrderHash=await signature({order,targetSpeaker:options.targetSpeaker??null,branches:options.branches??{},
        playerSpeaker:options.playerSpeaker,speakerMap:options.speakerMap??{},manual,timezoneOffset:options.timezoneOffset??null});
    const binding={sourceHash,parserVersion,ruleHash,canonicalParseResultHash,selectionAndOrderHash,roleMode:options.roleMode??'rp'};
    const fingerprint=await signature(binding);check();
    current={...binding,fingerprint,messages,coverage,issues,entries,formats:[...formats],summary,order,choices,
      selection:{...(options.targetSpeaker?{targetSpeaker:options.targetSpeaker}:{}),
        ...(options.playerSpeaker?{playerSpeaker:options.playerSpeaker}:{})}};
    return structuredClone(current);
  }
  function normalizeTime(raw,offset) {
    const unknown={raw:raw??null,normalized:null,quality:'unknown',zoneSource:null};
    if(raw==null||raw==='')return unknown;
    let value,quality='explicit',zoneSource='source';
    if(typeof raw==='number'&&Number.isFinite(raw))value=new Date(raw*1000);
    else if(typeof raw==='string'){
      const m=raw.match(/^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?)(Z|[+-]\d\d:\d\d)?)?$/i);
      if(!m)return unknown;
      const day=new Date(m[1]+'T00:00:00Z');if(!Number.isFinite(+day)||day.toISOString().slice(0,10)!==m[1])return unknown;
      if(!m[2])return {raw,normalized:m[1],quality,zoneSource:'date-only'};
      if(!m[3]&&!/^(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(offset??''))return unknown;
      if(!m[3]){quality='inferred';zoneSource='user-offset';}value=new Date(m[1]+'T'+m[2]+(m[3]||offset));
    }else return unknown;
    return Number.isFinite(+value)?{raw,normalized:value.toISOString(),quality,zoneSource}:unknown;
  }
  function confirmPreview(fingerprint){
    if(!current||current.fingerprint!==fingerprint||current.issues.length)throw Error('请修正异常并重新确认预览');
    permit=Object.freeze({fingerprint,generation});return permit;
  }
  function dispatch(token,consume){
    if(!permit||token!==permit||!current)throw Error('正文尚未确认');
    const rows=current.messages.filter(m=>!m.excluded).map(m=>({locator:m.locator,speakerId:m.speakerId,role:m.role,
      targetRole:m.targetRole,sourceMessageId:m.sourceMessageId,conversationId:m.conversationId,sourceRange:m.sourceRange,
      time:m.time,sequence:m.sequence,text:m.visibleProjection}));
    return consume(structuredClone(rows));
  }
  return {preview,confirm:confirmPreview,dispatch,invalidate:reset,sample,defaultSample,propose,
    sampleAttempts:raw=>raw===sampleSource?attempts:0};
}
/* W4 end transcript */
