// Local ordering, source attribution and author decisions. No model confidence scores.
const WorkshopDrift=(()=>{
  const defaults=Object.freeze({stages:10,early:0.5,late:1,perScene:1,minTrait:3,minContexts:2,minBond:2});
  const actions=['keep','temporary','exclude','edit','unsure','lock','unlock'];
  const sources=['story','real','mixed-rel','work','mixed','ooc','dream','hypothesis','npc','player','narrator','quote','temporary','protocol'];
  const kinds=['trait','appearance','world','bond','agreement','event'];
  function chronology(messages,countText){
    const sizes=messages.map(m=>countText(m.visibleProjection)),total=sizes.reduce((a,b)=>a+b,0);
    const stages=Math.min(defaults.stages,sizes.length);
    let at=0;
    return messages.map((m,i)=>{
      const p=(at+sizes[i]/2)/total;
      at+=sizes[i];
      return {order:i+1,stage:1+Math.min(stages-1,Math.floor(stages*p)),weight:defaults.early+(defaults.late-defaults.early)*p,
        messageTime:m.time.quality==='explicit'?m.time.normalized:null};
    });
  }
  // W5 hashes kind + text. Including the message index keeps even repeated observations addressable.
  function observation(claim,ref,message,index,when,mode){
    const parts=claim.text.split('|').map(s=>s.trim()),[scope,kind,context,scene,number]=parts;
    if(parts.length!==5||!sources.includes(scope)||!kinds.includes(kind)||!context||!scene||number!==String(index)||
       !ref.quote.trim())throw Error('证据分类或来源无效');
    const target=message.targetRole==='target'&&message.role==='assistant';
    const consent=kind==='agreement'&&claim.kind==='agreement';
    const personal=scope==='mixed-rel'&&mode==='companion'&&kind==='bond'&&ref.quote!==message.visibleProjection;
    const validScope=scope===(mode==='rp'?'story':'real')||personal;
    const agreementSide=kind==='agreement'&&(consent||claim.kind==='counter')&&message.role==='user'&&message.targetRole==='other';
    const eligible=validScope&&(target||agreementSide)&&
      (kind!=='world'||mode==='rp')&&(kind!=='agreement'||consent||claim.kind==='counter');
    return {kind,scope,context:personal?'人际交流':context,scene:personal?'片段'+index:scene,
      role:target?'target':message.role,eligible,signal:claim.kind,quote:ref.quote,...when};
  }
  function weigh(rows){
    const messages=new Set(),scenes=new Set(),contexts=new Set();
    let weight=0;
    for(const r of [...rows].sort((a,b)=>b.order-a.order)){
      if(messages.has(r.order)||scenes.has(r.scene))continue;
      messages.add(r.order);scenes.add(r.scene);contexts.add(r.context);weight+=r.weight;
    }
    return {independent:messages.size,contexts:contexts.size,weight};
  }
  // Calendar/time literals must occur in the supporting words, not just in file metadata.
  function validateDates(text,support){
    for(const date of text.match(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|\d{1,2}月\d{1,2}日|\d{1,2}:\d{2}/g)??[])
      if(!support.some(r=>r.quote.includes(date)))throw Error('时间缺少原话');
  }
  function derive(conclusions,directory,prefix){
    const byId=new Map(directory.map(r=>[r.id,r]));
    return conclusions.map((c,i)=>{
      const support=c.support.map(id=>byId.get(id)),counter=c.counter.map(id=>byId.get(id));
      if([...support,...counter].some(r=>!r?.eligible||r.kind!==c.kind)||support.some(r=>r.signal==='counter')||
          counter.some(r=>support.some(s=>s.span===r.span)))throw Error('引用无效');
      if(c.kind==='agreement'&&!support.some(a=>a.role==='target'&&a.signal==='agreement'&&
        support.some(b=>b.role==='user'&&b.signal==='agreement'&&a.context===b.context)))
        throw Error('缺少双方明确同意');
      if(c.kind==='appearance'&&!support.some(r=>r.quote.includes(c.text)))throw Error('外貌缺少原话');
      validateDates(c.text,support);
      const stats=weigh(support),limited=c.kind==='trait'?
        stats.independent<defaults.minTrait||stats.contexts<defaults.minContexts:c.kind==='bond'&&stats.independent<defaults.minBond;
      const status=limited?'依据有限':counter.length?'存在冲突':'依据充分';
      const chronology=[...new Map(support.map(({order,stage,messageTime})=>[order,{order,stage,messageTime}])).values()]
        .sort((a,b)=>a.order-b.order);
      return {...c,id:prefix+(i+1),scope:support[0].scope,chronology,...stats,limited,status,
        confidenceReason:stats.independent+' 个独立场景，'+stats.contexts+' 类情境，'+counter.length+' 条反证'};
    });
  }
  function compare(timeline,claims,directory,seeds){
    const byId=new Map(directory.map(r=>[r.id,r])),changes=new Map(timeline.map(t=>[t.id,t]));
    if(changes.size!==timeline.length||changes.size!==claims.length)throw Error('时间线缺项或重复');
    return claims.map(c=>{
      const t=changes.get(c.id);
      if(!t||t.before.some(id=>byId.get(id)?.kind!==c.kind||!byId.get(id).eligible||
         byId.get(id).order>=c.chronology.at(-1).order||c.support.includes(id))||
         t.conflicts.some(id=>!seeds.some(s=>s.id===id)))throw Error('时间线引用无效');
      return {...c,...t,conflicts:t.conflicts.map(id=>seeds.find(s=>s.id===id)),
        prior:t.before.map(id=>({id,quote:byId.get(id).quote,order:byId.get(id).order}))};
    });
  }
  const key=c=>JSON.stringify([c.kind,c.dimension]);
  function resolve(timeline,changes){
    const rows=timeline.map(c=>({...c,action:'auto',locked:false}));
    for(const {id,action,text} of changes){
      const row=rows.find(c=>c.id===id);
      if(!row||!actions.includes(action)||row.locked&&action!=='unlock')throw Error('决议无效或已锁定');
      if(action==='unlock'){row.locked=false;continue;}
      if(['keep','edit','lock'].includes(action)){
        if(!row.verified||row.limited&&row.kind==='trait')throw Error('证据不足，不能当作稳定结论');
        for(const other of rows)if(other!==row&&key(other)===key(row)){
          if(other.locked)throw Error('同一维度已有锁定');
          if(['keep','edit'].includes(other.action))other.action='exclude';
        }
      }
      if(action==='edit'){
        if(typeof text!=='string'||!text.trim()||text.length>500||row.kind==='appearance')throw Error('改写无效');
        row.originalText??=row.text;row.text=text;
      }
      row.action=action==='lock'?'keep':action;row.locked=action==='lock';
    }
    // Explicit choice beats weight. A conflict or a single unusual reply never wins by recency alone.
    const winners=new Map();
    for(const row of rows){
      const chosen=['keep','edit'].includes(row.action);
      if(!chosen&&(row.action!=='auto'||!row.verified||row.limited||row.counter.length||
        !['stable','growth'].includes(row.classification)))continue;
      const old=winners.get(key(row));
      if(!old||chosen||old.action==='auto'&&row.weight>old.weight)winners.set(key(row),row);
    }
    for(const row of rows)row.selected=winners.get(key(row))===row;
    return rows;
  }
  return Object.freeze({defaults,chronology,observation,validateDates,derive,compare,resolve});
})();
