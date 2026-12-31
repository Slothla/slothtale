// Discover a finite rule, never messages. Only the W4 parser can interpret a rule or claim source ranges.
async function workshopDetectRules(raw,rules,parsers,out){
  const found=[];
  function suggest(spec,names,player,character,hits){
    if(!names.length||names.length>32)return;
    const user=names.find(n=>n===player)??names.find(n=>/^(?:user|human|you|me|我|你|用户|玩家)$/i.test(n))??
      names.find(n=>n!==character&&!/^(?:assistant|system|bot|系统|旁白)$/i.test(n));
    const speakers=names.map(literal=>({literal,speakerId:literal,role:literal===user?'user':'assistant'}));
    const rule=rules.validate({schemaVersion:1,...spec,speakers});
    found.push({rule,hits,character:names.includes(character)?character:null});
  }
  function structured(rows,inputKind,recordsPath,header){
    if(!rows.length)return;
    const times=['time','timestamp','created_at','send_date','date'];
    for(const [speaker,body] of [['role','content'],['sender','text'],['author','message'],['name','mes'],['speaker','text'],['from','body']]){
      const matches=rows.filter(v=>typeof v?.[speaker]==='string'&&typeof v[body]==='string');
      if(matches.length*2<=rows.length)continue;
      const active=matches.filter(v=>v.is_system!==true);
      const names=[...new Set(active.map(v=>v[speaker]))];
      if(names.some(n=>!n.trim()||n.length>80||/[\u0000-\u001f]/.test(n)))continue;
      const time=times.map(key=>[key,active.filter(v=>v[key]!=null).length]).sort((a,b)=>b[1]-a[1])[0];
      const player=names.includes(header?.user_name)?header.user_name:active.find(v=>v.is_user===true)?.[speaker];
      const ids=active.map(v=>v.id),useId=ids.every(id=>typeof id==='string'&&id.length>0||Number.isSafeInteger(id))&&
        new Set(ids.map(String)).size===ids.length;
      suggest({inputKind,recordsPath,speakerPath:[speaker],bodyPath:[body],metadata:'chat',
        ...(useId?{idPath:['id']}:{}),...(time[1]?{timePath:[time[0]]}:{})},names,player,header?.character_name,active.length);
    }
  }
  async function textRules(){
    const groups=new Map();
    let index=0;
    for(const m of raw.matchAll(/[^\r\n]+/g)){
      out.tick();
      if(++index%512===0)await out.pause();
      let line=m[0].trimEnd();
      if(!m.index)line=line.replace(/^\ufeff/,'');
      const stamp=rules.timePrefix(line);
      if(stamp)line=line.slice(stamp[0].length);
      const match=line.match(/^([\p{L}\d_][\p{L}\p{M}\d_ .·'’-]{0,39})([:：]|$)/u);
      if(!match||!/\p{L}/u.test(match[1]))continue;
      const [,name,suffix]=match,kind=stamp?(suffix?'timed-prefix':'timed-name'):(suffix?'named-prefix':'name-line');
      const key=kind+suffix;
      if(!groups.has(key))groups.set(key,{kind,suffix,lines:[],counts:new Map()});
      const {lines,counts}=groups.get(key);
      lines.push({name,index});counts.set(name,(counts.get(name)||0)+1);
    }
    for(const {kind,suffix,lines,counts} of groups.values()){
      // Bare names need a body line. Prefer frequent labels over adjacent repeated body text.
      const adjacent=new Map();
      if(!suffix)for(let i=1;i<lines.length;i++){
        const a=lines[i-1],b=lines[i];
        if(b.index!==a.index+1)continue;
        for(const [x,y] of [[a,b],[b,a]]){
          if(!adjacent.has(x.name))adjacent.set(x.name,new Set());
          adjacent.get(x.name).add(y.name);
        }
      }
      const accepted=new Set();
      for(const [name] of [...counts].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1])){
        if(![...accepted].some(s=>adjacent.get(name)?.has(s)))accepted.add(name);
        if(accepted.size>32)break;
      }
      const runs=new Map();
      let last,hits=0;
      for(const {name} of lines)if(accepted.has(name)){
        hits++;
        if(name!==last)runs.set(name,(runs.get(name)||0)+1);
        last=name;
      }
      const names=[...runs].filter(([,n])=>n>=2).map(([name])=>name);
      if(names.length>=2)suggest({inputKind:'text-lines',recordBoundary:{kind,suffix},
        body:{kind:'until-next-header'},timestamp:{kind:kind.startsWith('timed-')?'chat-time':'none'}},names,null,null,hits);
    }
  }
  if(/^\ufeff?Chat with [^\r\n]{1,120}[ \t]*(?:\r?\n|\r|$)/.test(raw))return {};
  const trim=raw.trimStart();
  // A short "[12:30] Name: …" exchange is still text when it has too few turns to infer a rule.
  let unknown=!!rules.timePrefix(trim);
  if(/^[{[]/.test(trim)&&!unknown){
    let value;
    try{value=JSON.parse(trim);}catch{}
    if(value!==undefined){
      if((Array.isArray(value)?value:[value]).some(parsers.detect))return {};
      if(Array.isArray(value))structured(value,'json',[],null);
      else for(const k of ['messages','chat','history','conversation'])
        if(Array.isArray(value[k]))structured(value[k],'json',[k],value);
    }else{
      // An unknown line-oriented export must still reach the local preview and sample picker.
      unknown=true;
      const rows=[];
      for(const m of trim.matchAll(/[^\r\n]+/g)){
        if(!m[0].trim())continue;
        out.tick();
        if(rows.length%512===511)await out.pause();
        try{rows.push(JSON.parse(m[0]));}catch{rows.length=0;break;}
      }
      const header=rows[0];
      if(header&&['user_name','character_name','chat_metadata','create_date'].some(k=>Object.hasOwn(header,k))&&
        !Object.hasOwn(header,'mes'))rows.shift();
      structured(rows,'jsonl',[],header);
      if(!rows.length)await textRules();
    }
  }else await textRules();
  if(!found.length)return {unknown};
  const choices=found.sort((a,b)=>b.hits-a.hits).slice(0,3);
  if(choices.length>1){
    for(const option of choices){
      let missed=0,gaps=0,empty=0,messages=0;
      await parsers.parse(raw,{...out,raw,format(){},issue(){},
        span(start,end,kind){if(kind==='unmatched'){missed+=end-start;gaps++;}},
        message(m){messages++;if(!m.rawText.trim())empty++;}
      },option);
      option.score=1-missed/raw.length-(gaps+empty)/Math.max(1,messages+gaps);
    }
    choices.sort((a,b)=>b.score-a.score);
    return {choices:choices.filter(c=>choices[0].score-c.score<=0.05)};
  }
  return {choices};
}
