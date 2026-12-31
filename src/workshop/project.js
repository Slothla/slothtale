// 存储值与旧备份共用，只在显示时翻译。
const WorkshopRevisionReason=Object.freeze({
 edit:'合成或编辑',create:'建立工程',late:'（晚到结果，旁支候选）',
 audit:'审计最小修复',generate:'生成人物、运行规则与剧情场景',opening:'派生简介与开场',
 adjust:'局部修改：',reconstruct:'根据聊天证据重建候选卡'
});
// Adapts only user-selected File/FileSystemFileHandle capabilities.
function createWorkshopFileAdapter({handle,requestDownload}={}) {
  const adapter={async read(file,limit) {
    const source=typeof file?.getFile==='function'?await file.getFile():file;
    if(!Number.isSafeInteger(source?.size)||source.size<0||source.size>limit) throw Error('文件大小无效');
    return source.text();
  }};
  if(handle) adapter.write=async text=>{
    const stream=await handle.createWritable();
    try { await stream.write(text);await stream.close(); }
    catch(error) {
      try { await stream.abort(); } catch { /* The handle may already be closed. */ }
      throw error;
    }
  };
  if(requestDownload) adapter.download=requestDownload;
  return adapter;
}

function createWorkshopProject(services, model, fields) {
  const format='slothtale-workshop-project', limit=services.projectBytes??(16*1024*1024);
  const bytes=s=>new TextEncoder().encode(s).length;
  const live=new WeakMap();
  const ticketKeys=['jobId','runId','nodeId','inputHash','baseRevision'];
  const labels=['confirmed','delegated','assumed','excluded'];
  const own=(v,k)=>Object.hasOwn(v,k);
  function requireValue(ok) { if(!ok) throw Error('工程数据或检查点无效'); }
  function exact(obj,required,optional=[]) {
    requireValue(fields.record(obj) && required.every(k=>own(obj,k)) &&
      Object.keys(obj).every(k=>required.includes(k)||optional.includes(k)));
  }
  const integer=n=>Number.isSafeInteger(n)&&n>=0;
  const word=v=>typeof v==='string' && v.trim().length>0;
  const digest=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
  function hash(v) { const result=services.hash(v);requireValue(digest(result));return result; }
  const contentHash=v=>hash(fields.stable(v));
  function decisions(rows) {
    requireValue(Array.isArray(rows));
    const seen=new Set();
    for(const d of rows) {
      exact(d,['path','label','source','locked']);const f=fields.describe(d.path),key=JSON.stringify(d.path);
      requireValue(f?.area && labels.includes(d.label) && word(d.source) && typeof d.locked==='boolean' && !seen.has(key));
      seen.add(key);
    }
  }
  function revision(parentRevision,m,options={}) {
    model.validate(m);
    const v={id:services.id(),parentRevision,model:structuredClone(m),contentHash:contentHash(m),state:'candidate',
      decisions:[],methodVersion:'2026111703',templateVersion:'1',capabilityId:'local',reason:WorkshopRevisionReason.edit,
      audit:[],exportPlan:{},createdAt:services.now(),...options};
    checkVersion(v);return v;
  }
  function checkVersion(v) {
    exact(v,['id','parentRevision','model','contentHash','state','decisions','methodVersion','templateVersion',
      'capabilityId','reason','audit','exportPlan','createdAt']);
    requireValue([v.id,v.methodVersion,v.templateVersion,v.capabilityId,v.reason,v.createdAt].every(word) &&
      (v.parentRevision===null||word(v.parentRevision)) && ['accepted','candidate','rejected'].includes(v.state));
    model.validate(v.model);requireValue(contentHash(v.model)===v.contentHash);decisions(v.decisions);
    for(const d of v.decisions) if(d.label==='confirmed') requireValue(model.get(v.model,d.path).present);
    requireValue(Array.isArray(v.audit)&&fields.record(v.exportPlan));fields.data(v.audit);fields.data(v.exportPlan);
  }
  function attach(p) { live.set(p,{paused:false,writing:false});return p; }
  function create(m) {
    const v=revision(null,m,{state:'accepted',reason:WorkshopRevisionReason.create});
    return attach({format,schemaVersion:1,projectId:services.id(),activeRevision:v.id,versions:[v],
      sources:[],nodes:[],checkpointSeq:1,persistedSeq:0});
  }
  function status(p) {
    const state=live.get(p);requireValue(state);
    return {unsaved:p.checkpointSeq-p.persistedSeq,paused:state.paused,writing:state.writing};
  }
  function propose(p,parentId,m,options={},origin='model') {
    requireValue(['model','user'].includes(origin));
    const base=p.versions.find(v=>v.id===parentId);requireValue(base);
    exact(options,[],['decisions','methodVersion','templateVersion','capabilityId','reason','audit','exportPlan']);
    const v=revision(parentId,m,{decisions:structuredClone(base.decisions),...structuredClone(options)});
    const protectedDecision=d=>d.locked||d.label!=='assumed';
    if(origin==='model') {
      const previous=new Map(base.decisions.map(d=>[fields.idOf(d.path),d]));
      for(const d of v.decisions.filter(protectedDecision)) {
        const old=previous.get(fields.idOf(d.path));
        if(!old||fields.stable(old)!==fields.stable(d)) throw Error('模型只能提出未锁定的假设');
      }
    }
    for(const d of base.decisions.filter(d=>origin==='model' && protectedDecision(d))) {
      const current=v.decisions.find(other=>fields.stable(other.path)===fields.stable(d.path));
      requireValue(current && fields.stable(current)===fields.stable(d) &&
        (!d.locked && d.label==='delegated' || fields.stable(model.get(base.model,d.path))===fields.stable(model.get(m,d.path))));
    }
    requireValue(!p.versions.some(existing=>existing.id===v.id));
    p.versions.push(v);p.checkpointSeq++;return v.id;
  }
  function decide(p,id,accept) {
    const v=p.versions.find(v=>v.id===id);
    requireValue(typeof accept==='boolean' && v?.state==='candidate' && (!accept||v.parentRevision===p.activeRevision));
    v.state=accept?'accepted':'rejected';if(accept)p.activeRevision=id;p.checkpointSeq++;
  }
  function sourceOK(s) {
    exact(s,['id','name','hash','size'],['text','omittedReason']);
    if(own(s,'omittedReason')) requireValue(s.omittedReason==='credentials'&&!own(s,'text'));
    requireValue(word(s.id)&&word(s.name)&&integer(s.size)&&digest(s.hash));
    if(own(s,'text')) {
      requireValue(typeof s.text==='string'&&bytes(s.text)===s.size&&hash(s.text)===s.hash);
      if(fields.sourceHasCredentials(s.text)) throw Error('含凭据的原件只能保留引用');
    }
  }
  function addSource(p,input,{onRestricted='reject'}={}) {
    requireValue(['reject','reference'].includes(onRestricted));
    exact(input,['name'],['text','hash','size']);
    const s={id:services.id(),...input};
    if(own(s,'text')) {
      requireValue(typeof s.text==='string');
      const h=hash(s.text),n=bytes(s.text);
      requireValue((!own(s,'hash')||s.hash===h)&&(!own(s,'size')||s.size===n));s.hash=h;s.size=n;
    }
    if(own(s,'text') && fields.sourceHasCredentials(s.text)) {
      delete s.text;s.omittedReason='credentials';
    }
    sourceOK(s);
    const prior=s.omittedReason && p.sources.find(x=>x.omittedReason===s.omittedReason && x.name===s.name && x.hash===s.hash && x.size===s.size);
    if(!prior) {
      requireValue(!p.sources.some(x=>x.id===s.id));
      p.sources.push(s);p.checkpointSeq++;
    }
    const id=prior?prior.id:s.id;
    if(s.omittedReason && onRestricted==='reject') {
      const error=new Error('原件含凭据，已仅登记文件引用');error.code='source-reference-only';error.sourceId=id;throw error;
    }
    return id;
  }
  function matchSource(p,id,input) {
    const s=p.sources.find(v=>v.id===id);
    const n=typeof input==='string'?bytes(input):ArrayBuffer.isView(input)&&Object.prototype.toString.call(input)==='[object Uint8Array]'?input.byteLength:-1;
    return !!s && n===s.size && hash(input)===s.hash;
  }
  function verifiedHash(n) {
    return contentHash([ticketKeys.map(k=>n[k]),n.context,n.dependencies,n.dependencyHashes,n.outputHash,n.usage]);
  }
  function nodeOK(n) {
    exact(n,[...ticketKeys,'status','dependencies','dependencyHashes','context','output','outputHash','verifiedHash','usage']);
    requireValue(Array.isArray(n.dependencyHashes)&&n.dependencyHashes.length===n.dependencies.length&&n.dependencyHashes.every(digest));
    requireValue([n.jobId,n.runId,n.nodeId].every(word)&&digest(n.inputHash)&&integer(n.baseRevision));
    requireValue(Array.isArray(n.dependencies)&&n.dependencies.every(word)&&new Set(n.dependencies).size===n.dependencies.length);
    exact(n.context,[],['sourceHash','ruleHash','templateHash','capabilityId','speaker','branch']);
    for(const [k,v] of Object.entries(n.context)) requireValue(k.endsWith('Hash')?digest(v):word(v));
    fields.data(n.usage);requireValue(Array.isArray(n.usage));
    if(n.status==='done') {
      fields.data(n.output);requireValue(n.outputHash===contentHash(n.output)&&verifiedHash(n)===n.verifiedHash);
    } else requireValue(['running','pending'].includes(n.status)&&n.output===null&&n.outputHash===null&&n.verifiedHash===null);
  }
  // W3 creation state. Optional, so schema 1 files written before W3 stay valid as they are.
  const creationKeys=['schemaVersion','entry','roleMode','language','workflow','brief','interview','tier','modules','draft','auditState','ledger'];
  const creationDefaults=()=>({schemaVersion:1,entry:'idea',roleMode:'rp',language:'zh',workflow:'unset',brief:[],
    interview:{rounds:0,granted:4,stop:null,asked:[]},tier:null,modules:[],draft:{head:null,base:null,lineage:[]},
    auditState:{cycle:0,audits:0,repairs:0,verifies:0,blocked:false,status:'idle'},ledger:[]});
  function creationOK(c,versions) {
    exact(c,creationKeys);fields.data(c);
    requireValue(c.schemaVersion===1&&['idea','adjust','convert','review'].includes(c.entry)&&['rp','companion'].includes(c.roleMode)&&
      word(c.language)&&['unset','summary','direct'].includes(c.workflow)&&(c.tier===null||['light','standard','runtime-heavy'].includes(c.tier)));
    requireValue([c.brief,c.modules,c.ledger].every(Array.isArray));
    const ids=new Set();
    for(const b of c.brief) {
      exact(b,['id','slot','text','label','source','locked'],['match']);
      requireValue(word(b.id)&&!ids.has(b.id)&&word(b.slot)&&typeof b.text==='string'&&labels.includes(b.label)&&word(b.source)&&
        typeof b.locked==='boolean'&&(!own(b,'match')||Array.isArray(b.match)&&b.match.every(word)));
      // An assumption is never user-confirmed canon, and the model cannot sign a user decision.
      requireValue(b.source==='user'||b.label==='assumed'&&!b.locked);
      ids.add(b.id);
    }
    exact(c.interview,['rounds','granted','stop','asked']);
    requireValue(integer(c.interview.rounds)&&integer(c.interview.granted)&&c.interview.rounds<=c.interview.granted&&
      [null,'ready','delegated','checkpoint'].includes(c.interview.stop)&&Array.isArray(c.interview.asked));
    exact(c.draft,['head','base','lineage']);
    requireValue(Array.isArray(c.draft.lineage)&&[c.draft.head,c.draft.base,...c.draft.lineage].every(id=>id===null||versions.has(id)));
    exact(c.auditState,['cycle','audits','repairs','verifies','blocked','status']);
    requireValue(['cycle','audits','repairs','verifies'].every(k=>integer(c.auditState[k]))&&typeof c.auditState.blocked==='boolean'&&
      word(c.auditState.status)&&c.auditState.repairs<=c.auditState.cycle&&c.auditState.verifies<=c.auditState.repairs);
    for(const row of c.ledger) requireValue(fields.record(row)&&word(row.step)&&integer(row.planned)&&integer(row.sent)&&word(row.status));
  }
  // Adds the creation state to a project that predates it. Idempotent; existing state is left alone.
  function migrate(p) {
    validate(p);
    if(!own(p,'creation')) {p.creation=creationDefaults();p.checkpointSeq++;}
    return p;
  }
  function validate(p) {
    exact(p,['format','schemaVersion','projectId','activeRevision','versions','sources','nodes','checkpointSeq','persistedSeq'],['creation','jobCalls','jobPlans']);
    if(own(p,'jobPlans')) {
      requireValue(Array.isArray(p.jobPlans)&&new Set(p.jobPlans.map(x=>x.job)).size===p.jobPlans.length);
      for(const plan of p.jobPlans) {
        exact(plan,['job','fingerprint','sourceHash','ruleHash','selectionHash','leafTemplate','mergeTemplate','roleMode','leaves']);
        requireValue([plan.job,plan.fingerprint,plan.sourceHash,plan.ruleHash,plan.selectionHash,plan.leafTemplate,plan.mergeTemplate].every(digest));
        requireValue(['rp','companion'].includes(plan.roleMode)&&Array.isArray(plan.leaves)&&plan.leaves.every(digest));
      }
    }
    if(own(p,'jobCalls')) {
      requireValue(Array.isArray(p.jobCalls));
      for(const row of p.jobCalls) {
        exact(row,['job','input','capability','estimated','state','prompt','completion','cost','reservedCost']);
        requireValue([row.job,row.input,row.capability].every(digest)&&integer(row.estimated)&&
          ['sent','done','failed','unknown','refused'].includes(row.state)&&
          [row.prompt,row.completion].every(n=>n===null||integer(n))&&
          [row.cost,row.reservedCost].every(n=>n===null||Number.isFinite(n)&&n>=0));
      }
    }
    requireValue(p.format===format && p.schemaVersion===1 && word(p.projectId) && integer(p.checkpointSeq) &&
      integer(p.persistedSeq)&&p.persistedSeq<=p.checkpointSeq);
    requireValue([p.versions,p.sources,p.nodes].every(Array.isArray));
    const prior=new Set();
    for(const v of p.versions) {
      checkVersion(v);
      requireValue(!prior.has(v.id)&&(prior.size?prior.has(v.parentRevision):v.parentRevision===null));
      prior.add(v.id);
    }
    requireValue(p.versions.some(v=>v.id===p.activeRevision&&v.state==='accepted'));
    if(own(p,'creation')) creationOK(p.creation,prior);
    p.sources.forEach(sourceOK);requireValue(new Set(p.sources.map(s=>s.id)).size===p.sources.length);
    const nodes=new Map();
    for(const n of p.nodes) {
      nodeOK(n);
      requireValue(!nodes.has(n.nodeId)&&n.dependencies.every(id=>nodes.has(id) &&
        (n.status==='pending'||nodes.get(id).status==='done')));
      if(n.status!=='pending') requireValue(n.dependencies.every((id,i)=>nodes.get(id).outputHash===n.dependencyHashes[i]));
      nodes.set(n.nodeId,n);
    }
    return p;
  }
  function begin(p,jobId,runId,nodeId,inputHash,dependencies=[],context={}) {
    const old=p.nodes.find(n=>n.nodeId===nodeId);
    requireValue(!status(p).paused && (!old||old.status==='pending'));
    const ticket={jobId,runId,nodeId,inputHash,baseRevision:old?.baseRevision??0};
    const n={...ticket,status:'running',dependencies:[...dependencies],context:structuredClone(context),
      dependencyHashes:dependencies.map(id=>p.nodes.find(d=>d.nodeId===id)?.outputHash),
      output:null,outputHash:null,verifiedHash:null,usage:[]};
    nodeOK(n);
    const earlier=old?p.nodes.slice(0,p.nodes.indexOf(old)):p.nodes;
    requireValue(dependencies.every(id=>earlier.some(d=>d.nodeId===id&&d.status==='done')));
    if(old) Object.assign(old,n);else p.nodes.push(n);
    p.checkpointSeq++;return ticket;
  }
  function commit(p,ticket,output,usage=[],verify) {
    const node=p.nodes.find(n=>n.nodeId===ticket?.nodeId);
    if(!node || node.status!=='running'||!ticketKeys.every(k=>own(ticket,k)&&ticket[k]===node[k])) return false;
    if(typeof verify!=='function'||!verify.name.trim()||Object.prototype.toString.call(verify)!=='[object Function]')
      throw Error('节点提交需要具名且立即返回结果的校验函数');
    fields.data(output);
    const candidate=structuredClone(output);
    let valid;
    try { valid=verify(structuredClone(candidate)); } catch { throw Error('节点结果未通过校验'); }
    if(valid!==true) {
      if(valid && typeof valid.then==='function') Promise.resolve(valid).catch(()=>{});
      throw Error('节点结果校验未返回 true');
    }
    if(node.status!=='running'||!ticketKeys.every(k=>ticket[k]===node[k])) return false;
    const result={...node,status:'done',output:candidate,outputHash:contentHash(candidate),usage:structuredClone(usage)};
    result.verifiedHash=verifiedHash(result);
    nodeOK(result);Object.assign(node,result);p.checkpointSeq++;return true;
  }
  function invalidate(p,id) {
    requireValue(p.nodes.some(n=>n.nodeId===id));
    const invalid=new Set([id]);
    for(const n of p.nodes) if(invalid.has(n.nodeId)||n.dependencies.some(d=>invalid.has(d))) {
      invalid.add(n.nodeId);n.status='pending';n.baseRevision++;n.output=null;n.outputHash=null;n.verifiedHash=null;
    }
    p.checkpointSeq++;
  }
  function save(p,adapter=services.files??{},options={}) {return saveWithMode(p,adapter,options,false);}
  async function saveWithMode(p,adapter,options,recover) {
    validate(p);exact(options,[],['includeSources']);
    const selected=options.includeSources??[];requireValue(Array.isArray(selected)&&selected.every(id=>p.sources.some(s=>s.id===id)));
    const state=live.get(p);requireValue(state&&!state.writing);
    const seq=p.checkpointSeq, omitted=[];
    const doc={...p,persistedSeq:seq,sources:p.sources.map(({text,...ref})=>ref)};
    const encode=()=>JSON.stringify(doc);
    let remaining=limit-bytes(encode());
    if(remaining<0) throw Error('工程本体容量超限');
    for(const source of p.sources.filter(s=>selected.includes(s.id))) {
      const dest=doc.sources.find(s=>s.id===source.id);
      if(!own(source,'text')) {omitted.push({id:source.id,reason:source.omittedReason??'reference-only'});continue;}
      // The reference and original bytes were checked before selection.
      const cost=bytes(JSON.stringify(source.text))+8;
      if(cost>remaining) {omitted.push({id:source.id,reason:'capacity'});continue;}
      dest.text=source.text;remaining-=cost;
    }
    if(!adapter.write&&!adapter.download) {
      if(recover) state.paused=false;
      return {status:'memory',omitted,...status(p)};
    }
    const text=encode();if(bytes(text)>limit) throw Error('工程容量超限');
    state.writing=true;
    try {
      if(adapter.write) {
        await adapter.write(text);p.persistedSeq=seq;state.paused=false;
        return {status:'written',omitted,...status(p),writing:false};
      }
      const filename=p.projectId.replace(/[^a-zA-Z0-9_-]/g,'_')+'.workshop-project.json';
      await adapter.download(text,{filename,type:'application/json;charset=utf-8'});
      if(recover) state.paused=false;
      return {status:'download-requested',omitted,...status(p),writing:false};
    } catch(cause) {
      if(adapter.write) state.paused=true;
      const error=new Error(adapter.write?'工程写入失败，已暂停新任务':'工程下载请求失败');
      if(['EACCES','EPERM'].includes(cause?.code)||cause?.name==='NotAllowedError') error.code='permission-denied';
      else if(cause?.code==='ENOSPC'||cause?.name==='QuotaExceededError') error.code='storage-full';
      else error.code=adapter.write?'write-failed':'download-failed';
      throw error;
    } finally {state.writing=false;}
  }
  async function resumeStorage(p,mode,adapter={},options={}) {
    requireValue(status(p).paused && !status(p).writing);
    requireValue(mode==='memory' || mode==='download' && typeof adapter.download==='function');
    return saveWithMode(p,mode==='memory'?{}:{download:(...args)=>adapter.download(...args)},options,true);
  }
  async function open(input) {
    const text=typeof input==='string'?input:await services.files.read(input,limit);
    requireValue(typeof text==='string'&&bytes(text)<=limit);
    const p=validate(JSON.parse(text));
    // A validated file is a durable boundary. Interrupted requests need fresh tickets.
    p.persistedSeq=p.checkpointSeq;
    for(const call of p.jobCalls??[])if(call.state==='sent'){call.state='unknown';p.checkpointSeq++;}
    for(const n of p.nodes) if(n.status==='running') {n.status='pending';n.baseRevision++;p.checkpointSeq++;}
    return attach(p);
  }
  // Remove obsolete job nodes and all transitive consumers in one topological pass.
  function discard(p,ids) {
    const removed=new Set(ids);
    p.nodes=p.nodes.filter(n=>{
      if(!removed.has(n.nodeId)&&!n.dependencies.some(id=>removed.has(id)))return true;
      removed.add(n.nodeId);return false;
    });
    if(removed.size)p.checkpointSeq++;
  }
  return {create,validate,propose,decide,addSource,matchSource,begin,commit,invalidate,discard,status,save,open,resumeStorage,migrate};
}
