function createWorkshopParseRules() {
  const fail=()=>{throw Error('不支持该规则，请修改字段或手工标记边界');};
  function keys(value,required,optional=[]) {
    if(!value || ![null,Object.prototype].includes(Object.getPrototypeOf(value)) ||
      Object.keys(value).some(k=>!required.includes(k)&&!optional.includes(k)) ||
      required.some(k=>!Object.hasOwn(value,k))) fail();
  }
  function literal(s,max=80) {return typeof s==='string' && s.length>0 && s.length<=max && !/[\u0000-\u001f]/.test(s);}
  function path(parts,root=false) {
    if(!Array.isArray(parts)||parts.length>8||(!root&&!parts.length)) fail();
    for(const k of parts) {
      if(Number.isSafeInteger(k)&&k>=0&&k<100000) continue;
      if(!literal(k,64)||!/^[\p{L}_][\p{L}\d_-]*$/u.test(k)||['__proto__','prototype','constructor'].includes(k)) fail();
    }
  }
  function validate(r) {
    const text=r?.inputKind==='text-lines';
    keys(r,['schemaVersion','inputKind','speakers',...(text?['recordBoundary','body','timestamp']:
      ['recordsPath','speakerPath','bodyPath'])],text?[]:['timePath','idPath','metadata']);
    if(r.schemaVersion!==1||!['text-lines','json','jsonl'].includes(r.inputKind)||
      !Array.isArray(r.speakers)||!r.speakers.length||r.speakers.length>32) fail();
    const seen=new Set(),ids=new Set();
    for(const s of r.speakers) {
      keys(s,['literal','speakerId','role']);
      if(!literal(s.literal)||!literal(s.speakerId)||!['user','assistant'].includes(s.role)||
        seen.has(s.literal)||ids.has(s.speakerId)) fail();
      seen.add(s.literal);ids.add(s.speakerId);
    }
    if(text) {
      keys(r.recordBoundary,['kind','suffix']);keys(r.body,['kind']);keys(r.timestamp,['kind']);
      const {kind,suffix}=r.recordBoundary,timed=kind==='timed-prefix'||kind==='timed-name';
      if(!['speaker-line','literal-prefix','timestamp-speaker','named-prefix','name-line','timed-prefix','timed-name'].includes(kind)||
        (kind==='name-line'||kind==='timed-name'?suffix!=='':!literal(suffix,8))||r.body.kind!=='until-next-header'||
        r.timestamp.kind!==(timed?'chat-time':kind==='timestamp-speaker'?'iso-date':'none')) fail();
      if(kind.endsWith('-prefix')){
        const prefixes=r.speakers.map(s=>s.literal+r.recordBoundary.suffix);
        if(prefixes.some(x=>prefixes.some(y=>x!==y&&x.startsWith(y))))fail();
      }
    } else {
      if('metadata' in r&&r.metadata!=='chat')fail();
      path(r.recordsPath,true);for(const k of ['speakerPath','bodyPath','timePath','idPath']) if(k in r)path(r[k]);
    }
    return structuredClone(r);
  }
  // Only these fixed timestamp shapes can introduce a timed header. A clock alone has no inferred date.
  function timePrefix(line){
    return line.match(/^(?:\[((?:\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T])?\d{1,2}:\d\d(?::\d\d)?|\d{4}-\d\d-\d\d)\][ \t]*|((?:\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T])?\d{1,2}:\d\d(?::\d\d)?|\d{4}-\d\d-\d\d)[ \t]+)/);
  }
  function lookup(value,parts) {
    for(const key of parts) {
      if(value===null||typeof value!=='object'||!Object.hasOwn(value,key)) return undefined;
      value=value[key];
    }
    return value;
  }
  async function scanText(raw,rule,out,odName,manual=[]) {
    const suffix=rule.recordBoundary.suffix,kind=rule.recordBoundary.kind;
    const timed=kind==='timed-prefix'||kind==='timed-name',bare=kind==='name-line'||kind==='timed-name';
    const names=new Map(rule.speakers.map(s=>[s.literal,s]));
    const repeated=new Map();
    if(odName){
      // A group export may use a title unrelated to its speakers. An isolated unfamiliar header needs review.
      for(const match of raw.matchAll(/(?:^|(?:\r?\n|\r)[ \t]*(?:\r?\n|\r))([^\r\n:]{1,80}):[ \t]*(?=[\r\n]|$)/g)){
        const name=match[1];repeated.set(name,(repeated.get(name)??0)+1);
      }
    }
    const header=(name)=>names.get(name) || (odName && repeated.get(name)>=2 ?
      {literal:name,speakerId:name,role:name==='You'?'user':'assistant'}:null);
    const marks=new Map(manual.map(m=>[m.start,m]));
    const offsets=new Map();
    let current=null,quoted='',fenced=false,metaPrefix=!!odName,previousBlank=true;
    function finish(end) {
      if(!current)return;
      const {speaker,start,bodyStart,date}=current,range={start,end};
      out.message({sourceRange:range,sourceMessageId:null,rawText:raw.slice(bodyStart,end),
        speakerId:speaker.speakerId,role:speaker.role,date,conversationId:out.session,branchId:'main'});
      current=null;
    }
    const pattern=/([^\r\n]*)(\r\n|[\r\n]|$)/g;
    let lines=0;
    for(const m of raw.matchAll(pattern)) {
      if(++lines%512===0)await out.pause();
      if(!m[0]) break;
      const start=m.index,end=start+m[0].length;
      out.tick();let line=m[1],offset=start,date=null,found=null,inline=-1;
      if(start===0&&line.startsWith('\ufeff')){line=line.slice(1);offset++;}
      if(odName&&start===0){out.span(start,end,'metadata','OD 标题');continue;}
      const mark=marks.get(start);
      if(mark) offsets.set(start,true);
      if(mark?.kind==='metadata'||mark?.kind==='unmatched') {
        finish(start);out.span(start,end,mark.kind,'人工边界');metaPrefix=false;quoted='';fenced=false;continue;
      }
      if(kind==='timestamp-speaker'){
        const stamp=line.match(/^(\d{4}-\d{2}-\d{2}) /);
        if(stamp){date=stamp[1];line=line.slice(stamp[0].length);offset+=stamp[0].length;}
      }
      if(timed){
        const stamp=timePrefix(line);
        if(stamp){date=stamp[1]||stamp[2];line=line.slice(stamp[0].length);offset+=stamp[0].length;}
      }
      const canSplit=mark || (!quoted&&!fenced&&(!odName||previousBlank));
      const clean=line.trimEnd(),candidate=bare?clean:clean.endsWith(suffix)?clean.slice(0,-suffix.length):'';
      if(mark?.kind==='message'){
        found=rule.speakers.find(s=>s.speakerId===mark.speakerId);
        if(!found) throw Error('人工说话人无效');
        quoted='';fenced=false;
      } else if(canSplit && (!(timed||kind==='timestamp-speaker')||date)) {
        if(kind.endsWith('-prefix')){
          found=rule.speakers.find(s=>line.startsWith(s.literal+suffix));
          if(found) inline=offset+found.literal.length+suffix.length;
        }else if(candidate && !/^[\s“"'「>\\]/.test(candidate)) found=header(candidate);
      }
      if(found) {
        finish(start);current={speaker:found,start,bodyStart:inline<0?end:inline,date};metaPrefix=false;
      } else if(canSplit && !mark && (!bare&&candidate || timed&&date || kind==='literal-prefix'&&/^[\p{L}\d _-]{1,80}[:：]/u.test(line)) &&
        !/^[\s“"'「>\\]/.test(line)){
        finish(start);metaPrefix=false;out.span(start,end,'unmatched','未知说话人或日期');
      } else if(!current) out.span(start,end,metaPrefix||!line.trim()?'metadata':'unmatched',metaPrefix?'OD 前言':'未匹配行或空行');
      // Treat block quotations and fenced samples as body. Ambiguous open quotes require review.
      if(!found||inline>=0){
        if(inline>=0)line=raw.slice(inline,start+m[1].length);
        if(/^\s*\x60\x60\x60/.test(line))fenced=!fenced;
        else if(!fenced) for(let i=0;i<line.length;i++){
          const ch=line[i];if(i && line[i-1]==='\\')continue;
          if(quoted){if(ch===quoted)quoted='';}
          else if(ch==='“'||ch==='「'||ch==='"')quoted=({'“':'”','「':'」','"':'"'})[ch];
        }
      }
      previousBlank=!line.trim()||/^\s*(?:={3,}|-{3,})\s*$/.test(line);
    }
    finish(raw.length);
    if(quoted||fenced)out.issue('未闭合引文或代码块', {end:raw.length});
    if(offsets.size!==marks.size)throw Error('人工边界必须位于行首');
  }
  return {validate,lookup,scanText,timePrefix};
}
