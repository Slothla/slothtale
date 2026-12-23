// Runtime ownership is per project instance. Queues, model routes and source text never enter the file.
const workshopJobOwners=new WeakMap();
function createWorkshopJobs(services,{project,fields}) {
  const hash=v=>services.hash(fields.stable(v)),sourceReaders=new WeakMap();
  // W4 keeps its preview caps. W5 indexes the original selected file in small UTF-8 windows.
  async function previewFile(session,file,settings={}) {
    const preview=await session.preview(file,settings);
    const signature=new Uint8Array(await file.slice(0,4).arrayBuffer());
    const zipped=signature[0]===80&&signature[1]===75&&(signature[2]===3||signature[2]===5);
    let read=zipped?null:await workshopTextIndex(file,settings.signal),cached=null,archive=null;
    sourceReaders.set(preview,async ref=>{
      if(ref.sourceHash!==preview.sourceHash)throw Error('原件不匹配');
      if(zipped&&cached!==ref.entry){
        archive??=await services.openZip(file);
        const name=archive.names.find(n=>n.normalize('NFC').replace(/\\/g,'/')===ref.entry);
        const source=preview.entries.find(e=>e.name===ref.entry);
        if(!source||!name||source.bytes>4*1024*1024)throw Error('ZIP 原件不匹配');
        const bytes=await archive.bytes(name,source.bytes);
        if(await services.hash(bytes)!==source.hash)throw Error('ZIP 条目摘要不匹配');
        read=await workshopTextIndex(new Blob([bytes]),settings.signal);cached=ref.entry;
      }
      if(ref.unit==='source-utf16')return read(ref.start,ref.end);
      const raw=await read(ref.record.start,ref.record.end);
      let value=JSON.parse(raw);
      const suffix=ref.pointer.slice(ref.record.pointer.length);
      for(const key of suffix?suffix.slice(1).split('/'):[]){
        const part=key.replace(/~1/g,'/').replace(/~0/g,'~');
        if(!value||!Object.hasOwn(value,part))throw Error('JSON 定位不匹配');
        value=value[part];
      }
      if(typeof value!=='string')throw Error('JSON 引文未指向字符串');
      return value.slice(ref.start,ref.end);
    });
    return preview;
  }
  const leafInstruction='整理为 JSON {summary,claims:[{kind,text,refs:[{message,start,end,quote}]}]}。kind 为 support/counter/turn/agreement。引用本块原话，start/end 为消息内 UTF-16 坐标。';
  const mergeInstruction='汇总所给摘要，保留转折、约定及矛盾。只返回 JSON {summary,claims:[]}。原始证据另存。';
  function prepare(p,session,preview,token,options={}) {
    const {route,capabilityId,job='transcript',leafTemplate=leafInstruction,mergeTemplate=mergeInstruction}=options;
    const {fingerprint,sourceHash,ruleHash,roleMode}=preview;
    const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?
      Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
    const digest=v=>services.hash(stable(v));
    const binding={sourceHash,ruleHash,roleMode,parserVersion:preview.parserVersion,
      canonicalParseResultHash:preview.canonicalParseResultHash,selectionAndOrderHash:preview.selectionAndOrderHash};
    if(token?.fingerprint!==fingerprint||digest(binding)!==fingerprint||
       digest({messages:preview.messages,coverage:preview.coverage,issues:preview.issues,entries:preview.entries})!==binding.canonicalParseResultHash)
      throw Error('需要重新选择原件并确认预览');
    if([route,capabilityId,job,leafTemplate,mergeTemplate].some(s=>typeof s!=='string'||!s.trim()||fields.sourceHasCredentials(s)))
      throw Error('路由、能力档或模板无效');
    const budget=createWorkshopChunking(services,options),jobId=hash([p.projectId,job]),capability=hash([route,capabilityId]);
    const messages=(instruction,input)=>[{role:'system',content:instruction},{role:'user',content:JSON.stringify(input)}];
    const rows=session.dispatch(token,r=>r);
    const originals=structuredClone(preview.messages.filter(r=>!r.excluded));
    if(!rows.length||rows.length!==originals.length||rows.some((r,i)=>r.locator!==originals[i].locator||
       fields.sourceHasCredentials(JSON.stringify([r.text,r.speakerId,r.locator,r.sourceMessageId,originals[i].entry,r.sourceRange]))))
      throw Error('原件或角色材料不可调度');
    const ev=createWorkshopEvidence(originals,sourceHash,services.hash);
    const layout=budget.leaves(rows,input=>messages(leafTemplate,input));
    const active=new Map(),outputs=new Map();
    function node(kind,name,input,deps,template,more) {
      const templateHash=hash(template),id=jobId+'/'+name;
      const context={sourceHash,ruleHash,templateHash,capabilityId:capability};
      return {id,kind,deps,template,context,inputHash:hash([kind,sourceHash,ruleHash,templateHash,more,input]),input};
    }
    const leaves=layout.chunks.map((refs,i)=>{
      const input={fragments:refs.map(layout.material)};
      const item=node('leaf','leaf/'+i,input,[],leafTemplate,
        refs.map(f=>[rows[f.message].locator,rows[f.message].sourceRange,rows[f.message].time]));
      // Keep offsets only. Re-materialize the current window at the transport boundary.
      delete item.input;item.refs=refs;active.set(item.id,item);return item;
    });
    const savedPlan={job:jobId,fingerprint,sourceHash,ruleHash,selectionHash:binding.selectionAndOrderHash,
      roleMode,leafTemplate:hash(leafTemplate),mergeTemplate:hash(mergeTemplate),leaves:leaves.map(n=>n.inputHash)};
    const prior=(p.jobPlans??[]).find(plan=>plan.job===jobId);
    if(options.resume&&(!prior||prior.fingerprint!==fingerprint))throw Error('原件或选择与检查点不符');
    const owner=workshopJobOwners.get(p);
    if(owner?.busy())throw Error('请先取消并等待上一任务退出');
    let controller=null,running=false,state='ready',reason=null,rootId=null;
    const handle={busy:()=>running};
    workshopJobOwners.set(p,handle);
    if(!prior||fields.stable(prior)!==fields.stable(savedPlan)) {
      p.jobPlans=[...(p.jobPlans??[]).filter(plan=>plan.job!==jobId),savedPlan];p.checkpointSeq++;
    }
    const stale=p.nodes.filter(n=>n.jobId===jobId&&n.nodeId.startsWith(jobId+'/leaf/')&&
      (!active.has(n.nodeId)||active.get(n.nodeId).inputHash!==n.inputHash)).map(n=>n.nodeId);
    // A changed merge template or role mode never invalidates neutral extraction leaves.
    for(const n of p.nodes)if(n.jobId===jobId&&!n.nodeId.startsWith(jobId+'/leaf/')&&
      n.context.templateHash!==hash([mergeTemplate,roleMode]))stale.push(n.nodeId);
    if(stale.length)project.discard(p,stale);
    function status(){
      const completed=p.nodes.filter(n=>active.get(n.nodeId)?.inputHash===n.inputHash&&n.status==='done');
      const calls=(p.jobCalls??[]).filter(r=>r.job===jobId);
      return {state,reason,done:completed.length,planned:active.size,leaves:leaves.length,calls:calls.length,
        overlap:layout.chunks.reduce((n,refs,i)=>n+(i&&refs[0]===layout.chunks[i-1].at(-1)?1:0),0),
        capabilities:[...new Set(calls.map(r=>r.capability))],unknownUsage:calls.filter(r=>r.prompt===null||r.completion===null).length,
        context:budget.context,contextDefaulted:options.context===undefined,outputReserve:budget.output,safetyMargin:budget.margin,
        estimatedPrompt:calls.reduce((sum,c)=>sum+c.estimated,0),reportedCost:calls.reduce((sum,c)=>sum+(c.cost??0),0),
        unknownCost:calls.filter(c=>c.cost===null).length,
        billingUnknown:calls.some(r=>r.state==='unknown'||r.state==='sent'),checkpointSeq:p.checkpointSeq,persistedSeq:p.persistedSeq,
        ...project.status(p),rootId};
    }
    function cancel(){
      if(!running)return;
      state='cancelled';reason='费用状态未知，重试可能另计费';controller.abort();
      for(const n of p.nodes)if(n.jobId===jobId&&n.status==='running')project.invalidate(p,n.nodeId);
    }
    async function run(settings={}) {
      if(running||workshopJobOwners.get(p)!==handle)throw Error('任务已替换或仍在运行');
      const {concurrency=2,maxCalls=Infinity,maxCost=Infinity,costPerCall=null,files=services.files}=settings;
      if(![1,2].includes(concurrency)||!(maxCalls===Infinity||Number.isSafeInteger(maxCalls)&&maxCalls>=0)||
         !(costPerCall===null||Number.isFinite(costPerCall)&&costPerCall>0)||
         !(maxCost===Infinity||Number.isFinite(maxCost)&&maxCost>=0&&costPerCall!==null))
        throw Error('并发或调用预算无效');
      const adapter=files?.write?files:null,runId=services.id();
      if(project.status(p).paused){state='paused';reason='storage';return status();}
      controller=new AbortController();const {signal}=controller;running=true;state='running';reason=null;rootId=null;
      function pause(why){if(state==='running'){state='paused';reason=why;}}
      async function checkpoint() {
        if(adapter)try{await project.save(p,adapter);}catch(error){pause(error.code??'checkpoint-capacity');}
      }
      async function execute(item) {
        const old=p.nodes.find(n=>n.nodeId===item.id);
        if(old?.status==='done'&&old.inputHash===item.inputHash){outputs.set(item.id,old.output);return;}
        if(old&&old.inputHash!==item.inputHash)project.discard(p,[item.id]);
        const input=item.refs?{fragments:item.refs.map(layout.material)}:item.input;
        const ticket=project.begin(p,jobId,runId,item.id,item.inputHash,item.deps,item.context);
        let last=null;
        const spec={inputBytes:1024*1024,outputBytes:1024*1024,maxTokens:budget.output,instruction:item.template,
          validateInput:()=>true,validateOutput:v=>v&&Object.keys(v).length===2&&typeof v.summary==='string'&&Array.isArray(v.claims)};
        const gateway=createWorkshopGateway({...services,tasks:{summarize:spec},beforeWorkshopSend:({messages:wire})=>{
          if(signal.aborted||state!=='running')return 'stopped';
          if(!budget.fits(wire))return 'window';
          const calls=(p.jobCalls??=[]).filter(r=>r.job===jobId);
          if(calls.length>=maxCalls)return 'call-limit';
          if(maxCost!==Infinity&&calls.reduce((s,r)=>s+(r.cost??r.reservedCost??Infinity),0)+costPerCall>maxCost)return 'cost-limit';
          last={job:jobId,input:item.inputHash,capability,estimated:budget.measure(wire),state:'sent',prompt:null,completion:null,cost:null,reservedCost:costPerCall};
          p.jobCalls.push(last);p.checkpointSeq++;return null;
        }},fields);
        function complete(call,result) {
          if(!call)return;
          const u=result.usage?.at(-1)??{};
          call.prompt=Number.isSafeInteger(u.prompt_tokens)?u.prompt_tokens:null;
          call.completion=Number.isSafeInteger(u.completion_tokens)?u.completion_tokens:null;
          call.cost=Number.isFinite(u.cost)&&u.cost>=0?u.cost:null;
          call.state=result.status==='done'?'done':result.status==='refused'?'refused':
            ['request-failed','cancelled'].includes(result.status)?'unknown':'failed';p.checkpointSeq++;
        }
        try {
          for(let attempt=0;attempt<2&&!signal.aborted;attempt++) {
            last=null;
            let onAbort;
            const cancelled=new Promise(resolve=>{
              onAbort=()=>resolve({status:'cancelled'});signal.addEventListener('abort',onAbort,{once:true});
            });
            let result;
            try {result=await Promise.race([gateway.run({task:'summarize',route,input,signal}),cancelled]);}
            finally{signal.removeEventListener('abort',onAbort);}
            complete(last,result);
            if(signal.aborted)return;
            let fault=result.status;
            if(fault==='done') {
              try {
                if(fields.sourceHasCredentials(JSON.stringify(result.value))||
                   budget.countText(JSON.stringify(result.value))>Math.min(1024,budget.output))throw Error();
                let value;
                if(item.refs)value=ev.leaf(result.value,item.refs);
                else {
                  if(!result.value.summary.trim()||result.value.claims.length)throw Error();
                  value={summary:result.value.summary,claims:[]};
                }
                if(!project.commit(p,ticket,value,[structuredClone(last)],function verifiedSummary(v){return typeof v.summary==='string';}))
                  {pause('input-edited');return;}
                outputs.set(item.id,value);return;
              } catch {fault='invalid-output';if(last)last.state='failed';}
            }
            if(!attempt&&['invalid-json','invalid-output','request-failed'].includes(fault)&&state==='running')continue;
            pause(fault);return;
          }
        } finally {
          const n=p.nodes.find(n=>n.nodeId===item.id);
          if(n?.status==='running'&&n.runId===runId)project.invalidate(p,item.id);
        }
      }
      async function level(items) {
        // A wave finishes and durably checkpoints before the next wave can reserve calls.
        for(let i=0;i<items.length&&state==='running';i+=concurrency) {
          const wave=items.slice(i,i+concurrency);
          const settled=await Promise.allSettled(wave.map(execute));
          if(settled.some(r=>r.status==='rejected'))pause('invalid-material');
          if(wave.some(n=>p.nodes.find(v=>v.nodeId===n.id)?.runId===runId))await checkpoint();
        }
      }
      try {
        outputs.clear();
        let items=leaves,depth=0;
        while(state==='running'){
          await level(items);
          if(state!=='running')break;
          if(items.length===1){rootId=items[0].id;state='done';break;}
          const next=[];
          let batch=[];
          const mergeInput=b=>({roleMode,summaries:b.map(n=>outputs.get(n.id).summary)});
          function flush(){
            if(!batch.length)return;
            if(batch.length===1)next.push(batch[0]);
            else {
              const ids=batch.map(n=>n.id),summary=mergeInput(batch);
              const item=node('merge','merge/'+depth+'/'+next.length,summary,ids,mergeTemplate,
                batch.map(n=>[n.id,n.inputHash]));
              item.context.templateHash=hash([mergeTemplate,roleMode]);
              active.set(item.id,item);next.push(item);
            }
            batch=[];
          }
          for(const n of items) {
            if(batch.length===8||batch.length&&!budget.fits(messages(mergeTemplate,mergeInput([...batch,n]))))flush();
            batch.push(n);
          }
          flush();
          if(next.length>=items.length){pause('merge-window');break;}
          items=next;depth++;
        }
      } finally {running=false;}
      return status();
    }
    function evidence() {
      return ev.index(p.nodes.filter(n=>active.get(n.nodeId)?.kind==='leaf'&&n.status==='done'&&
        n.inputHash===active.get(n.nodeId).inputHash).map(n=>n.output));
    }
    async function reviewOriginal(claimId,limit=4) {
      const read=sourceReaders.get(preview);
      if(!read)throw Error('请用 previewFile 重新选择原件');
      const refs=evidence().review(claimId,limit);
      for(const ref of refs)if(await read(ref)!==ref.quote)throw Error('原件引文核对失败');
      return refs;
    }
    function invalidate(){cancel();session.invalidate();if(workshopJobOwners.get(p)===handle)workshopJobOwners.delete(p);}
    return {run,cancel,invalidate,status,evidence,reviewOriginal};
  }
  // Bind the ordinary W3 creation factory to a per-invocation checkpointing gateway.
  async function generate(p,makeCreation,{route,signal,segments,templateVersion,capabilityId,files=services.files,...limits}) {
    if(typeof makeCreation!=='function'||![templateVersion,capabilityId,route].every(s=>typeof s==='string'&&s.trim()&&!fields.sourceHasCredentials(s)))
      throw Error('需要指定创作模板、模型能力档及路由');
    const owner=workshopJobOwners.get(p);
    if(owner?.busy())throw Error('工程已有任务');
    let busy=true,previous=null;
    const job=hash([p.projectId,'creation-segments']),runId=services.id(),templateHash=hash(templateVersion);
    const mark=()=>hash([p.activeRevision,p.creation.draft.head,p.creation.brief,p.creation.roleMode,p.creation.language]);
    const baseline=mark(),empty=status=>({status,usage:[]});
    const wrapper={async run(args){
      const spec=services.tasks?.[args.task];
      if(!spec||!Array.isArray(args.input?.parts))throw Error('创作段缺少任务结构');
      if(mark()!==baseline||signal?.aborted)return empty('cancelled');
      if(project.status(p).paused)return empty('storage');
      const budget=createWorkshopChunking(services,{...limits,output:spec.maxTokens});
      const messages=[{role:'system',content:spec.instruction},{role:'user',content:JSON.stringify(args.input)}];
      if(!budget.fits(messages))return empty('replan-window');
      const id=job+'/'+args.input.parts.join('-'),inputHash=hash([baseline,templateHash,args.input,spec.instruction]);
      const old=p.nodes.find(n=>n.nodeId===id);
      if(old?.status==='done'&&old.inputHash===inputHash&&spec.validateOutput(old.output)===true){
        previous=id;return {status:'done',value:structuredClone(old.output),usage:[]};
      }
      if(old)project.discard(p,[id]);
      const ticket=project.begin(p,job,runId,id,inputHash,previous?[previous]:[],{templateHash,capabilityId:hash([route,capabilityId])});
      const gateway=createWorkshopGateway({...services,beforeWorkshopSend:({messages:wire})=>budget.fits(wire)?null:'replan-window'},fields);
      try{
        const result=await gateway.run(args);
        if(result.status!=='done')return result;
        if(signal?.aborted||mark()!==baseline)return {...empty('cancelled'),usage:result.usage};
        const parts=args.input.parts,keys={character:'core',runtime:'rules',scenario:'premise'};
        function validPart(v){
          return spec.validateOutput(v)===true&&!fields.sourceHasCredentials(JSON.stringify(v))&&
            fields.stable([...v.parts].sort())===fields.stable([...parts].sort())&&
            parts.every(k=>k==='architecture'?(!args.input.tierChoice||v.tier===args.input.tierChoice):
              typeof v[k]?.[keys[k]]==='string'&&!!v[k][keys[k]].trim());
        }
        if(!validPart(result.value))return {...empty('invalid-output'),usage:result.usage};
        if(!project.commit(p,ticket,result.value,result.usage,validPart))return {...empty('cancelled'),usage:result.usage};
        previous=id;return result;
      }finally{
        if(p.nodes.some(n=>n.nodeId===id&&n.status==='running'&&n.runId===runId))project.invalidate(p,id);
      }
    }};
    // By the next gateway call W3 has already registered the previous physical request in its ledger.
    const save=async()=>{if(files?.write)await project.save(p,files);};
    workshopJobOwners.set(p,{busy:()=>busy});
    try{
      const creation=makeCreation({async run(args){if(previous)await save();return wrapper.run(args);}});
      const result=await creation.generate(p,{route,signal,segments,onStale:'reject'});
      if(!project.status(p).paused)await save();
      return result;
    }finally{busy=false;}
  }
  return {prepare,previewFile,generate};
}
