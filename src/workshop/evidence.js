// Source coordinates are UTF-16. Decoded JSON string offsets are explicitly distinguished
// from serialized record offsets, including JSONL records with the same JSON pointer.
function createWorkshopEvidence(messages,sourceHash,hash) {
  function locate(row,start,end,quote) {
    const {rawText,sourceRange,visibleProjection}=row;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=end||
       end>visibleProjection.length||typeof quote!=='string'||quote.length>1024||
       visibleProjection.slice(start,end)!==quote)throw Error('原话或区间不匹配');
    const base={sourceHash,locator:row.locator,sourceMessageId:row.sourceMessageId,entry:row.entry,
      record:{...sourceRange},visibleStart:start,visibleEnd:end,quote};
    // Map W4 trimming, CRLF normalization and omitted comments back to the same occurrence.
    function projection(s) {
      const spans=[],parts=[];
      for(const m of s.matchAll(/<!--[\s\S]*?(?:-->|$)|\r\n?|\n|[^<\r\n]+|</g)) {
        if(m[0].startsWith('<!--'))continue;
        parts.push(m[0][0]==='\r'?'\n':m[0]);spans.push([m.index,parts.at(-1).length]);
      }
      const joined=parts.join(''),trimmed=joined.trim();
      function original(from,to) {
        const offset=joined.length-joined.trimStart().length;
        let cursor=0;
        for(const [pos,len] of spans){
          if(from+offset<cursor+len){
            const at=pos+from+offset-cursor;
            return s.slice(at,at+to-from)===trimmed.slice(from,to)?at:-1;
          }
          cursor+=len;
        }
        return -1;
      }
      return {text:trimmed,original};
    }
    const body=projection(rawText);
    const decoded=()=>body.text===visibleProjection?body.original(start,end):-1;
    if(sourceRange.pointer===undefined) {
      const pos=decoded();
      if(pos<0)throw Error('无法唯一定位原文，请选取块内较短原话');
      const from=sourceRange.end-rawText.length+pos;
      if(from<sourceRange.start||from+quote.length>sourceRange.end)throw Error('原件坐标越界');
      Object.assign(base,{unit:'source-utf16',start:from,end:from+quote.length});
    } else {
      // W4 structured exports retain a serialized message object. Custom JSON rules retain
      // the decoded body and a pointer directly to its source string.
      let record;
      try{record=JSON.parse(rawText);}catch{}
      const candidates=[];
      if(body.text===visibleProjection){
        const pos=decoded();if(pos>=0)candidates.push({pointer:sourceRange.pointer,start:pos,end:pos+quote.length});
      } else {
        const add=(value,suffix)=>{
          if(typeof value!=='string')return;
          const part=projection(value);
          const base=visibleProjection.indexOf(part.text);
          if(!part.text||base<0||visibleProjection.indexOf(part.text,base+1)>=0||start<base||end>base+part.text.length)return;
          const pos=part.original(start-base,end-base);
          if(pos>=0)candidates.push({pointer:sourceRange.pointer+suffix,start:pos,end:pos+quote.length});
        };
        if(record?.message?.content) {
          const c=record.message.content,parts=Array.isArray(c.parts)?c.parts:[c];
          parts.forEach((v,i)=>{
            const path='/message/content'+(Array.isArray(c.parts)?'/parts/'+i:'');
            if(typeof v==='string')add(v,path);
            else if(!v?.type&&!v?.content_type||['text','input_text','output_text','multimodal_text'].includes(v?.content_type??v?.type))add(v?.text,path+'/text');
          });
        } else if(Array.isArray(record?.fragments)) {
          record.fragments.forEach((v,i)=>{if(['REQUEST','RESPONSE'].includes(v.type))add(v.content,'/fragments/'+i+'/content');});
        } else if(record?.sender) {
          if(record.content?.length)record.content.forEach((v,i)=>{if(v.type==='text')add(v.text,'/content/'+i+'/text');});
          else add(record.text,'/text');
        }
      }
      if(candidates.length!==1)throw Error('无法唯一定位 JSON 原话');
      Object.assign(base,{unit:'decoded-string-utf16',...candidates[0]});
    }
    const id=hash(JSON.stringify([sourceHash,row.locator,base.pointer??null,base.start,base.end]));
    return {id,...base};
  }
  const kinds=['support','counter','turn','agreement'];
  const keys=(obj,allowed)=>obj&&typeof obj==='object'&&Object.keys(obj).length===allowed.length&&allowed.every(k=>Object.hasOwn(obj,k));
  function leaf(answer,fragments) {
    if(!keys(answer,['summary','claims'])||typeof answer.summary!=='string'||!answer.summary.trim()||!Array.isArray(answer.claims)||answer.claims.length>64)
      throw Error('摘要不符合结构');
    const claims=answer.claims.map(c=>{
      if(!keys(c,['kind','text','refs'])||!kinds.includes(c.kind)||typeof c.text!=='string'||!c.text.trim()||!Array.isArray(c.refs)||
         !c.refs.length||c.refs.length>16)throw Error('论断需要块内证据');
      const refs=new Map();
      for(const r of c.refs) {
        if(!keys(r,['message','start','end','quote'])||!fragments.some(f=>f.message===r.message&&f.start<=r.start&&r.end<=f.end))throw Error('证据超出当前块');
        const e=locate(messages[r.message],r.start,r.end,r.quote);refs.set(e.id,e);
      }
      const claimId=hash(JSON.stringify([c.kind,c.text]));
      return {claimId,kind:c.kind,text:c.text,refs:[...refs.values()]};
    });
    return {summary:answer.summary,claims};
  }
  function index(outputs) {
    const claims=new Map(),evidence=new Map(),groups=Object.fromEntries(kinds.map(k=>[k,new Set()]));
    for(const output of outputs)for(const c of output.claims) {
      if(!claims.has(c.claimId))claims.set(c.claimId,{kind:c.kind,text:c.text,ids:new Set()});
      groups[c.kind].add(c.claimId);
      for(const ref of c.refs){claims.get(c.claimId).ids.add(ref.id);evidence.set(ref.id,ref);}
    }
    function review(claimId,limit=4) {
      if(!Number.isInteger(limit)||limit<1||limit>8)throw Error('每次仅允许复查 1–8 条');
      return [...(claims.get(claimId)?.ids??[])].slice(0,limit).map(id=>structuredClone(evidence.get(id)));
    }
    return {claims,evidence,groups,review};
  }
  return {locate,leaf,index};
}
