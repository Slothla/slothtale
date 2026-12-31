function createWorkshopTranscriptParsers(rules) {
  const cardNotice=typeof t==='function'?t:(key,vars)=>key.replace(/\{(\w+)\}/g,(_,name)=>vars[name]);
  const pointer=(base,key)=>base+'/'+String(key).replace(/~/g,'~0').replace(/\//g,'~1');
  const joinPath=(base,path)=>path.reduce(pointer,base);
  const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const own=(o,k)=>object(o)&&Object.hasOwn(o,k)?o[k]:undefined;
  const text=x=>typeof x==='string'?x:'';
  // Index original UTF-16 offsets before interpreting JSON. Reject ambiguous duplicate keys.
  function document(raw,offset,out) {
    const ranges=new Map(),claimed=new Set();
    let at=raw.charCodeAt(0)===0xfeff?1:0,nodes=0;
    function space(){while(at<raw.length && /[\x20\r\n\t]/.test(raw[at]))at++;}
    function stringEnd(){
      if(raw[at++]!=='"')throw Error(cardNotice('JSON 字符串无效'));
      while(at<raw.length){const c=raw[at++];if(c==='"')return;if(c==='\\')at++;}
      throw Error(cardNotice('JSON 字符串不完整'));
    }
    function visit(p,depth){
      space();const start=at,c=raw[at],children=[];
      if(++nodes>80000||depth>32||p.length>1536)throw Error(cardNotice('JSON 结构超过上限，请按会话拆分'));
      out.tick();
      if(c==='{'||c==='['){
        const arr=c==='[',end=arr?']':'}',seen=new Set();at++;space();
        if(raw[at]!==end)for(;;){
          let key=children.length;
          if(!arr){const k=at;stringEnd();key=JSON.parse(raw.slice(k,at));if(seen.has(key))throw Error(cardNotice('JSON 属性重复'));seen.add(key);space();if(raw[at++]!==':')throw Error(cardNotice('JSON 缺少冒号'));}
          const child=pointer(p,key);children.push(child);visit(child,depth+1);space();
          if(raw[at]!==',')break;at++;space();
        }
        if(raw[at++]!==end)throw Error(cardNotice('JSON 容器不完整'));
      }else if(c==='"')stringEnd();
      else {while(at<raw.length && !/[\s,\]}]/.test(raw[at]))at++;if(at===start)throw Error(cardNotice('JSON 值无效'));}
      ranges.set(p,{start:start+offset,end:at+offset,children});
    }
    visit('',0);space();if(at!==raw.length)throw Error(cardNotice('JSON 尾部未匹配'));
    const value=JSON.parse(raw.replace(/^\ufeff/,''));
    function claim(p,kind,reason) {
      const r=ranges.get(p);if(!r)return;
      if(claimed.has(p))return;
      claimed.add(p);out.span(r.start,r.end,kind,reason,p);
    }
    function finish(p=''){
      if(claimed.has(p))return;
      const r=ranges.get(p);
      if(!r.children.length)claim(p,'unmatched','未识别 JSON 值');
      else for(const child of r.children)finish(child);
    }
    return {value,ranges,claim,finish};
  }
  function detect(v) {
    if(object(v?.mapping)&&Object.hasOwn(v,'current_node'))return 'chatgpt';
    if(Array.isArray(v?.chat_messages))return 'claude';
    if(Array.isArray(v?.messages)&&(Object.hasOwn(v,'current_message_id')||
      v.messages.some(m=>Array.isArray(m?.fragments)&&['USER','ASSISTANT'].includes(m.role))))return 'deepseek';
    return '';
  }
  async function project(v,p,doc,out,format,options) {
    const id=String(v.id??v.uuid??v.conversation_id??(out.session+':'+p));
    const key=format==='chatgpt'?'mapping':format==='claude'?'chat_messages':'messages';
    for(const field of ['id','uuid','conversation_id','name','title','current_node','current_message_id','create_time','update_time','created_at','updated_at','inserted_at','default_model_slug','model','is_archived','is_starred','conversation_template_id'])
      doc.claim(pointer(p,field),'metadata','会话元数据');
    const base=pointer(p,key);
    let list=format==='chatgpt'?Object.entries(v.mapping):v[key].map((x,i)=>[i,x]);
    const tree=format!=='claude', nodeId=([k,m])=>String(format==='deepseek'?m?.id??k:k);
    const byId=new Map(list.map(row=>[nodeId(row),row]));
    if(byId.size!==list.length)throw Error('源节点 ID 重复');
    let active=new Set(),leaf=own(options.branches,id)??(format==='chatgpt'?v.current_node:v.current_message_id);
    if(format==='deepseek'&&leaf==null){
      let last=-Infinity;for(const [,m] of list)if(Number.isSafeInteger(m?.id))last=Math.max(last,m.id);
      if(last!==-Infinity)leaf=last;
    }
    if(tree) {
      const chain=[];let cursor=leaf;
      while(cursor!=null){
        const k=String(cursor),row=byId.get(k);
        if(!row||active.has(k)){out.issue('分支路径缺失或循环',{pointer:base});break;}
        active.add(k);chain.push(row);cursor=format==='chatgpt'?row[1]?.parent:row[1]?.parent_id;
      }
      if(!chain.length)out.issue('需要选择有效分支',{pointer:base});
      list=chain.reverse().concat(list.filter(row=>!active.has(nodeId(row))));
    }
    let scanned=0;
    for(const row of list){
      if(++scanned%256===0)await out.pause();
      out.tick();const [index,node]=row,ref=pointer(base,index),range=doc.ranges.get(ref);
      const m=format==='chatgpt'?node?.message:node;
      if(!object(m)){doc.claim(ref,m==null?'metadata':'unmatched','空节点或无效记录');continue;}
      const parts=[],hidden=[],attachments=[];
      function attach(type,label) {
        const name=text(label);attachments.push({type,name,localRef:ref});
        parts.push(type==='image'?'[图片]':'[文件：'+(name||'未命名')+']');
      }
      let role,speaker,date,mid,blocked=false;
      if(format==='chatgpt'){
        role=m.author?.role;speaker=m.author?.id||m.author?.name||role;date=m.create_time;mid=m.id??index;
        const c=m.content??{},meta=m.metadata??{};
        blocked=(!['text','multimodal_text','image_asset_pointer','file','file_asset_pointer'].includes(c.content_type)||
          m.channel==='analysis'||meta.is_reasoning||meta.is_visually_hidden_from_conversation||meta.is_hidden||
          m.is_hidden||node.is_hidden||c.is_hidden||m.recipient&&!['all','user'].includes(m.recipient));
        if(!blocked)for(const part of Array.isArray(c.parts)?c.parts:[c]){
          const t=part?.content_type??part?.type;
          if(typeof part==='string')parts.push(part);
          else if(['image_asset_pointer','image'].includes(t))attach('image',part.name);
          else if(['file','file_asset_pointer','attachment'].includes(t))attach('file',part.name||part.file_name);
          else if((!t||['text','input_text','output_text','multimodal_text'].includes(t))&&typeof part?.text==='string')parts.push(part.text);
          else hidden.push(part);
        }
        if(!blocked)for(const a of Array.isArray(meta.attachments)?meta.attachments:[])attach(text(a?.mime_type).startsWith('image/')?'image':'file',a?.name||a?.file_name);
      }else if(format==='deepseek'){
        role=({USER:'user',ASSISTANT:'assistant'})[m.role];speaker=m.speaker_id??role;date=m.inserted_at;mid=m.id;
        blocked=['CONTENT_FILTER','FAILED','CONTEXT_LENGTH_EXCEEDED','TIMEOUT'].includes(m.status);
        for(const f of Array.isArray(m.fragments)?m.fragments:[]){
          if(['REQUEST','RESPONSE'].includes(f?.type)&&typeof f.content==='string')parts.push(f.content);
          else if(f?.type==='FILE')for(const a of Array.isArray(f.files)?f.files:[])attach('file',a?.file_name);
          else hidden.push(f);
        }
      }else{
        role=m.sender==='human'?'user':m.sender;speaker=m.sender_id??role;date=m.created_at;mid=m.uuid;
        if(Array.isArray(m.content)&&m.content.length){
          for(const b of m.content)if(b?.type==='text'&&typeof b.text==='string')parts.push(b.text);else hidden.push(b);
        }else parts.push(text(m.text));
        for(const a of Array.isArray(m.attachments)?m.attachments:[])attach('file',a?.file_name);
      }
      blocked=!!blocked||!['user','assistant'].includes(role);
      const selected=!tree||active.has(nodeId(row));
      doc.claim(ref,'message','完整源记录');
      out.message({conversationId:id,branchId:tree?String(selected?leaf:nodeId(row)):'main',selectedBranch:selected,
        sourceMessageId:mid==null?null:String(mid),speakerId:String(speaker??'unknown'),role:role||'unknown',
        rawText:out.raw.slice(range.start,range.end),visibleProjection:blocked?'':parts.join('\n'),
        hiddenBlocks:blocked?[ref]:hidden,attachments,excluded:blocked||!selected,date,
        sourceRange:{pointer:ref,start:range.start,end:range.end}});
    }
  }
  function byRule(doc,rule,out,single) {
    const records=rules.lookup(doc.value,rule.recordsPath),base=joinPath('',rule.recordsPath);
    const chat=rule.metadata==='chat';
    if(chat&&object(doc.value)&&(base||single&&doc.value.is_system!==true&&rules.lookup(doc.value,rule.bodyPath)===undefined)){
      for(const field of ['user_name','character_name','create_date','chat_metadata','title','id'])
        doc.claim(pointer('',field),'metadata','会话元数据');
    }
    const rows=single&&object(records)?[records]:records;
    if(!Array.isArray(rows))return;
    rows.forEach((v,i)=>{
      const p=single&&object(records)?base:pointer(base,i),name=rules.lookup(v,rule.speakerPath);
      if(chat&&v?.is_system===true){doc.claim(p,'metadata','系统消息');return;}
      const speaker=rule.speakers.find(s=>s.literal===name),body=rules.lookup(v,rule.bodyPath);
      if(!speaker||typeof body!=='string')return;
      const bodyPtr=joinPath(p,rule.bodyPath),r=doc.ranges.get(bodyPtr);
      doc.claim(bodyPtr,'message','正文');doc.claim(joinPath(p,rule.speakerPath),'metadata','说话人');
      if(chat){
        for(const field of ['is_user','is_system','id','time','timestamp','created_at','send_date','date'])
          doc.claim(pointer(p,field),'metadata','消息属性');
        if(rule.bodyPath.length===1&&rule.bodyPath[0]==='mes')
          for(const field of ['swipes','swipe_id','swipe_info','extra','force_avatar','original_avatar','is_name','gen_started','gen_finished'])
            doc.claim(pointer(p,field),'metadata','消息属性或未选版本');
      }
      for(const path of [rule.idPath,rule.timePath])if(path)doc.claim(joinPath(p,path),'metadata','消息属性');
      const id=rule.idPath?rules.lookup(v,rule.idPath):null;
      out.message({conversationId:out.session,branchId:'main',sourceMessageId:id==null?null:String(id),
        role:speaker.role,speakerId:speaker.speakerId,date:rule.timePath?rules.lookup(v,rule.timePath):null,
        sourceRange:{pointer:bodyPtr,start:r.start,end:r.end},rawText:body});
    });
  }
  async function parse(raw,out,options) {
    const rule=options.rule,trim=raw.trimStart();
    if(rule?.inputKind==='jsonl'){
      let lines=0;
      out.format('jsonl');for(const m of raw.matchAll(/[^\r\n]+/g)){
        if(!m[0].trim())continue;
        if(++lines%256===0)await out.pause();
        const doc=document(m[0],m.index,out);byRule(doc,rule,out,true);doc.finish();
      }return;
    }
    if(rule?.inputKind==='json'||(!rule&&!options.unknown&&/^[{[]/.test(trim))){
      const doc=document(raw,0,out);
      if(rule){out.format('json');byRule(doc,rule,out,false);}
      else{
        const arr=Array.isArray(doc.value),items=arr?doc.value:[doc.value];
        for(const [i,v] of items.entries()){const fmt=detect(v),p=arr?pointer('',i):'';
          if(fmt){out.format(fmt);await project(v,p,doc,out,fmt,options);}
          else if(!arr&&v?.export_format_version===3){out.format('deepseek-manifest');doc.claim('','metadata','v3 清单');}
          else {out.format('unknown');doc.claim(p,'unmatched','未知 JSON 结构');}
        }
      }
      doc.finish();return;
    }
    const head=raw.match(/^\ufeff?Chat with ([^\r\n]{1,120})[ \t]*(?:\r\n|[\n\r]|$)/);
    if(rule||head) {
      out.format(rule?'text-lines':'od');
      const name=head?.[1].trim(),od={recordBoundary:{kind:'speaker-line',suffix:':'},speakers:[
        {literal:'You',speakerId:'You',role:'user'},{literal:name,speakerId:name,role:'assistant'}]};
      await rules.scanText(raw,rule||od,out,rule?null:name,options.manual);
    }else{out.format('unknown');out.span(0,raw.length,'unmatched','请提供规则或手工标记');}
  }
  return {parse,detect};
}
