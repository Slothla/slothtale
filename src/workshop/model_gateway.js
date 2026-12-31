/* Application assembly passes bound request/usage services. Credentials stay in the transport closure. */
function createWorkshopGateway(services, fields) {
  function count(n,max) { return Number.isSafeInteger(n)&&n>0&&n<=max; }
  async function run({task,route,input,signal,repair=false,onFailure}) {
    const spec=Object.hasOwn(services.tasks??{},task)?services.tasks[task]:null;
    if(!spec||typeof route!=='string'||!route.trim()||typeof repair!=='boolean'||
       !count(spec.inputBytes,1024*1024)||!count(spec.outputBytes,1024*1024)||!count(spec.maxTokens,65536)||
       typeof spec.validateInput!=='function'||typeof spec.validateOutput!=='function'||typeof spec.instruction!=='string')
      throw Error('任务、路由或输出规则无效');
    fields.data(input);
    const pending=[input];
    while(pending.length) {
      const part=pending.pop();
      if(typeof part==='string' && fields.sourceHasCredentials(part)) throw Error('任务材料含凭据');
      if(part && typeof part==='object') for(const child of Object.values(part)) pending.push(child);
    }
    if(spec.validateInput(structuredClone(input))!==true) throw Error('任务输入不符合规则');
    const body=JSON.stringify(input),size=s=>new TextEncoder().encode(s).length;
    const ledger=services.collect();
    const result=status=>({status,usage:ledger.records(),total:ledger.total()});
    const routeId=route;
    for(let attempt=0;attempt<(repair?2:1);attempt++) {
      if(signal?.aborted) return result('cancelled');
      const instruction=spec.instruction+(attempt?'\n重新生成符合指定结构的 JSON。':'');
      if(size(instruction)+size(body)>spec.inputBytes) {
        if(attempt) return result('repair-capacity');
        throw Error('任务输入超过容量');
      }
      let send;
      try { send=services.prepareRequest?services.prepareRequest(routeId):args=>services.request(routeId,args); }
      catch { return result('route-unavailable'); }
      if(signal?.aborted) return result('cancelled');
      const messages=[{role:'system',content:instruction},{role:'user',content:body}];
      // The scheduler checks this exact envelope and reserves one call immediately before send.
      if(services.beforeWorkshopSend) {
        const denied=services.beforeWorkshopSend({messages,maxTokens:spec.maxTokens});
        if(denied)return result(denied);
      }
      const record=ledger.begin('workshop'), usage={}, metadata={};
      const onUsage=(u,meta)=>{
        for(const k of ['prompt_tokens','completion_tokens','prompt_cache_hit_tokens','prompt_cache_miss_tokens'])
          if(Number.isSafeInteger(u?.[k]) && u[k]>=0) usage[k]=u[k];
        if(Number.isSafeInteger(u?.prompt_tokens_details?.cached_tokens))
          usage.prompt_tokens_details={cached_tokens:u.prompt_tokens_details.cached_tokens};
        if(Number.isFinite(meta?.cost) && meta.cost>=0) metadata.cost=meta.cost;
      };
      let answer, failure;
      try {
        answer=await send({kind:'workshop',maxTokens:spec.maxTokens,signal,onUsage,
          messages});
        onUsage(answer?.usage,answer);
      } catch(error) { failure={message:error?.message,code:error?.code}; }
      // Transport callbacks and the final reply describe the same request.
      record({...usage},{...metadata});
      if(signal?.aborted) return result('cancelled');
      // Only the local review panel opts in. Never attach raw text to a result, ledger or job checkpoint.
      const fail=(status,detail={})=>{
        if(onFailure){
          const text=typeof answer?.text==='string'?answer.text:'';
          const raw=fields.sourceHasCredentials(text)||send.containsKey?.(text)?'':text;
          const bytes=new TextEncoder().encode(raw), truncated=bytes.length>65536;
          onFailure({status,...detail,raw:truncated?new TextDecoder().decode(bytes.subarray(0,65536),{stream:true}):raw,
            truncated,redacted:text!==raw});
        }
        return result(status);
      };
      if(failure){
        if(failure.code==='refusal')return fail('refused');
        const message=String(failure.message||'');
        const summary=(send.redact?send.redact(message):message).replace(/\s+/g,' ').trim();
        return fail('request-failed',{summary:fields.sourceHasCredentials(summary)?'':summary.slice(0,240)});
      }
      if(answer?.refusal || answer?.finishReason==='content_filter') return fail('refused');
      if(answer?.finishReason==='length'||typeof answer?.text!=='string'||size(answer.text)>spec.outputBytes)
        return fail('incomplete');
      let value;
      const reply=answer.text.trim().replace(/^\x60{3}(?:json)?|\x60{3}$/gi,'');
      try {
        // Keep valid arrays/primitives intact so the schema can reject the wrong top level.
        try { value=JSON.parse(reply); }
        catch { value=JSON.parse(reply.slice(reply.indexOf('{'),reply.lastIndexOf('}')+1)); }
      }
      catch { if(repair&&attempt===0) continue;return fail('invalid-json'); }
      const checks={};
      try {
        fields.data(value);
        if(spec.validateOutput(value,input,checks)!==true) return fail('invalid-output',checks.problem);
      } catch { return fail('invalid-output'); }
      return {...result('done'),value,...(checks.discarded?.length?{discarded:checks.discarded}:{})};
    }
  }
  return {run};
}

const WorkshopHost=Object.freeze({
  fileAdapter:createWorkshopFileAdapter,
  create(services) {
    const fields=createWorkshopFields(services.fields);
    const model=createWorkshopModel(fields,services.id);
    return Object.freeze({fields,model,project:createWorkshopProject(services,model,fields),
      gateway:createWorkshopGateway(services,fields)});
  },
  // Composition root for the existing client. Resolve the user's chosen route anew for each request.
  forClient({api,usage,resolveRoute,...services}) {
    return this.create({...services,collect:()=>usage.collect(),prepareRequest:id=>{
      const route=resolveRoute(id);
      if(!route?.profile || typeof route.key!=='string' || !route.key.trim()) throw Error('所选路由不可用');
      const send=args=>api.request({...args,profile:route.profile,key:route.key});
      send.containsKey=text=>text.includes(route.key);
      send.redact=text=>api.redact?api.redact(text,route.key):text.replaceAll(route.key,'[Key]');
      return send;
    }});
  }
});
