/* Application assembly passes bound request/usage services. Credentials stay in the transport closure. */
function createWorkshopGateway(services, fields) {
  function count(n,max) { return Number.isSafeInteger(n)&&n>0&&n<=max; }
  async function run({task,route,input,signal,repair=false}) {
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
      let answer, failed=false;
      try {
        answer=await send({kind:'workshop',maxTokens:spec.maxTokens,signal,onUsage,
          messages});
        onUsage(answer?.usage,answer);
      } catch { failed=true; }
      // Transport callbacks and the final reply describe the same request.
      record({...usage},{...metadata});
      if(failed) return result(signal?.aborted?'cancelled':'request-failed');
      if(signal?.aborted) return result('cancelled');
      if(answer?.refusal || answer?.finishReason==='content_filter') return result('refused');
      if(answer?.finishReason==='length'||typeof answer?.text!=='string'||size(answer.text)>spec.outputBytes)
        return result('incomplete');
      let value;
      try { value=JSON.parse(answer.text); }
      catch { if(repair&&attempt===0) continue;return result('invalid-json'); }
      try {
        fields.data(value);
        if(spec.validateOutput(value)!==true) return result('invalid-output');
      } catch { return result('invalid-output'); }
      return {...result('done'),value};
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
      return args=>api.request({...args,profile:route.profile,key:route.key});
    }});
  }
});
