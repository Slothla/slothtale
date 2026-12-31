const providerText=typeof t==='function'?t:(key,values)=>key.replace(/\{(\w+)\}/g,(_,k)=>values[k]);
/* Mizuki v0.8.2: numeric-only usage accounting for Chat Completions.
 * Verified 2026-11-23:
 * https://api-docs.deepseek.com/zh-cn/guides/kv_cache/
 * https://openrouter.ai/docs/guides/best-practices/prompt-caching
 * https://openrouter.ai/docs/api_reference/overview
 * DeepSeek: prompt_cache_hit_tokens / prompt_cache_miss_tokens.
 * OpenRouter / compatible Chat Completions: prompt_tokens_details.cached_tokens.
 * cache_write_tokens is NOT a cache hit. Records store usage and reported price, plus routing labels.
 * Internally a missing cache-miss count is calculated as input minus cache hits;
 * it is not an invented provider field. Missing cache data stays unknown, not 0.
 */
(function(root){
  'use strict';
  const own=(v,k)=>v!==null&&typeof v==='object'&&Object.prototype.hasOwnProperty.call(v,k);
  const count=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:undefined;
  const KEYS=['prompt_tokens','completion_tokens','reasoning_tokens','prompt_cache_hit_tokens','prompt_cache_miss_tokens','cache_write_tokens'];
  const META=['request_count','prompt_reported_count','completion_reported_count','cache_reported_count'];
  function rawNumbers(raw){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return {};
    const out={};
    for(const key of KEYS){const value=count(raw[key]);if(value!==undefined)out[key]=value;}
    const writes=count(raw.prompt_tokens_details?.cache_write_tokens);
    if(writes!==undefined)out.cache_write_tokens=writes;
    const standard=count(raw.prompt_tokens_details?.cached_tokens);
    if(!own(out,'prompt_cache_hit_tokens')&&standard!==undefined)out.prompt_cache_hit_tokens=standard;
    return out;
  }
  function reconcile(out){
    const p=out.prompt_tokens,h=out.prompt_cache_hit_tokens,m=out.prompt_cache_miss_tokens;
    if(p===undefined&&h!==undefined&&m!==undefined&&Number.isSafeInteger(h+m))out.prompt_tokens=h+m;
    const total=out.prompt_tokens;
    // Inconsistent counters cannot support a meaningful percentage.
    if(total!==undefined&&((h!==undefined&&h>total)||(m!==undefined&&m>total)||(h!==undefined&&m!==undefined&&h+m!==total))){
      delete out.prompt_cache_hit_tokens;delete out.prompt_cache_miss_tokens;return out;
    }
    if(total!==undefined){
      if(h!==undefined&&m===undefined)out.prompt_cache_miss_tokens=total-h;
      if(m!==undefined&&h===undefined)out.prompt_cache_hit_tokens=total-m;
    }
    return out;
  }
  function normalize(raw){const out=reconcile(rawNumbers(raw));return Object.keys(out).length?out:null;}
  function update(previous,packet){
    const next=rawNumbers(packet),out={...(normalize(previous)||{}),...next};
    // Usage chunks are cumulative snapshots. Updating them must never add them.
    if(own(next,'prompt_cache_hit_tokens')&&!own(next,'prompt_cache_miss_tokens'))delete out.prompt_cache_miss_tokens;
    else if(own(next,'prompt_cache_miss_tokens')&&!own(next,'prompt_cache_hit_tokens'))delete out.prompt_cache_hit_tokens;
    else if(own(next,'prompt_tokens')&&!own(next,'prompt_cache_miss_tokens')&&own(out,'prompt_cache_hit_tokens'))delete out.prompt_cache_miss_tokens;
    reconcile(out);return Object.keys(out).length?out:null;
  }
  const kinds=['chat','tracker-user','tracker-character','world','summary','photo-prompt','image','web-helper','mvu-update',
    'day-draft','librarian','archive','cross-chat','review','review-fix','expression'];
  function record(raw){
    const out=normalize(raw)||{};
    if(kinds.includes(raw?.kind))out.kind=raw.kind;
    for(const key of ['provider','model','upstreamProvider'])if(typeof raw?.[key]==='string'&&raw[key].length&&raw[key].length<=200)out[key]=raw[key];
    if(out.kind==='image'){
      if(Number.isSafeInteger(raw.imageCount)&&raw.imageCount>=0)out.imageCount=raw.imageCount;
      if(Number.isFinite(raw.estimatedImageCost)&&raw.estimatedImageCost>=0)out.estimatedImageCost=raw.estimatedImageCost;
    }
    if(raw?.webLookup===true){
      out.webLookup=true;
      if(Number.isSafeInteger(raw.webSearchCount)&&raw.webSearchCount>=0)out.webSearchCount=raw.webSearchCount;
    }
    if(typeof raw?.cost==='number'&&Number.isFinite(raw.cost)&&raw.cost>=0)out.cost=raw.cost;
    return out;
  }
  function recordsFor(message){
    if(Array.isArray(message?.usageRequests))return message.usageRequests.map(record);
    return message?.usage?[normalize(message.usage)||{}]:(message&&message.kind!=='greeting'?[{}]:[]);
  }
  function total(records){
    const list=Array.isArray(records)?records:[],out={request_count:list.length,prompt_reported_count:0,completion_reported_count:0,cache_reported_count:0};
    for(const raw of list){
      const u=normalize(raw)||{};
      if(own(u,'prompt_tokens')){out.prompt_tokens=(out.prompt_tokens||0)+u.prompt_tokens;out.prompt_reported_count++;}
      if(own(u,'completion_tokens')){out.completion_tokens=(out.completion_tokens||0)+u.completion_tokens;out.completion_reported_count++;}
      if(own(u,'prompt_tokens')&&own(u,'prompt_cache_hit_tokens'))out.cache_reported_count++;
      for(const key of ['prompt_cache_hit_tokens','prompt_cache_miss_tokens','cache_write_tokens','reasoning_tokens'])if(own(u,key))out[key]=(out[key]||0)+u[key];
    }
    // Do not serialize unsafe sums. Missing values will display as unavailable.
    for(const key of [...KEYS,...META])if(own(out,key)&&count(out[key])===undefined)delete out[key];
    return out;
  }
  function collect(previous=[]){
    const values=Array.isArray(previous)?previous.map(record):[];
    return {
      begin(kind){
        const index=values.length;values.push(kind?{kind}:{});
        return (usage,metadata)=>{values[index]=kind?record({...usage,...metadata,kind}):normalize(usage)||{};};
      },
      records(){return values.map(u=>({...u}));},
      total(){return total(values);}
    };
  }
  function stats(usage){
    if(Array.isArray(usage))return total(usage);
    if(usage&&typeof usage==='object'&&count(usage.request_count)!==undefined){
      const out={};for(const key of [...KEYS,...META]){const value=count(usage[key]);if(value!==undefined)out[key]=value;}
      return out;
    }
    return total([normalize(usage)||{}]);
  }
  function ratio(usage){
    const u=stats(usage),n=u.request_count;
    return n>0&&u.prompt_reported_count===n&&u.cache_reported_count===n&&u.prompt_tokens>0&&count(u.prompt_cache_hit_tokens)!==undefined&&u.prompt_cache_hit_tokens<=u.prompt_tokens?u.prompt_cache_hit_tokens/u.prompt_tokens:null;
  }
  const fmt=n=>typeof fmtNumber==='function'?fmtNumber(Number(n)):Number(n).toLocaleString('en-US');
  function format(usage){
    const u=stats(usage),n=u.request_count||0,parts=[];
    const input=own(u,'prompt_tokens')?providerText('{known}输入 {tokens} tokens',{known:u.prompt_reported_count<n?providerText('已知'):'',tokens:fmt(u.prompt_tokens)}):providerText('输入用量未返回');
    let cache=providerText('接口未返回缓存数据');const rate=ratio(u);
    if(u.cache_reported_count===n&&n>0&&own(u,'prompt_cache_hit_tokens'))cache=providerText('缓存命中 {hits}{rate}{misses}',{hits:fmt(u.prompt_cache_hit_tokens),rate:rate===null?'':` · ${Math.round(rate*100)}%`,misses:own(u,'prompt_cache_miss_tokens')?providerText(' · 未命中 {count}',{count:fmt(u.prompt_cache_miss_tokens)}):''});
    else if((u.cache_reported_count||0)>0)cache=providerText('部分接口未返回缓存数据；{reported}/{total} 次有数据，已知命中 {hits}',{reported:u.cache_reported_count,total:n,hits:fmt(u.prompt_cache_hit_tokens||0)});
    if(own(u,'cache_write_tokens')){
      const read=own(u,'prompt_cache_hit_tokens')?providerText('缓存读取 {count}',{count:fmt(u.prompt_cache_hit_tokens)}):providerText('缓存读取未返回');
      cache=providerText('{read} · 已报告写入 {writes}{rate}',{read,writes:fmt(u.cache_write_tokens),rate:rate===null?'':providerText(' · 命中率 {percent}%',{percent:Math.round(rate*100)})});
    }
    parts.push(providerText('{input}（{cache}）',{input,cache}));
    parts.push(own(u,'completion_tokens')?providerText('{known}输出 {tokens}',{known:u.completion_reported_count<n?providerText('已知'):'',tokens:fmt(u.completion_tokens)}):providerText('输出用量未返回'));
    if(own(u,'reasoning_tokens'))parts.push(providerText('其中思考 {count} tokens',{count:fmt(u.reasoning_tokens)}));
    return parts.join(' · ')+(n>1?providerText('（合计 {count} 次请求）',{count:n}):'');
  }
  function recent(messages,limit=20){
    const last=(Array.isArray(messages)?messages:[]).filter(m=>m?.role==='assistant'&&m.kind!=='greeting').slice(-Math.max(1,Math.floor(limit)||20));
    const rates=last.map(m=>ratio(m.usage??recordsFor(m).filter(r=>r.kind==='chat'||!r.kind))).filter(v=>v!==null);
    const caption=providerText('这段对话最近 {count} 次回复的平均缓存命中率：',{count:Math.min(limit,last.length)});
    if(!last.length)return providerText('这段对话最近 20 次回复的平均缓存命中率：尚无回复。');
    if(!rates.length)return providerText('{caption}接口未返回可计算的缓存数据。',{caption});
    return providerText('{caption}{rate}%（{reported}/{total} 次有完整数据；按每条回复命中率平均）',{caption,rate:Math.round(rates.reduce((a,b)=>a+b,0)/rates.length*100),reported:rates.length,total:last.length});
  }
  const api=Object.freeze({normalize,update,record,recordsFor,total,collect,stats,ratio,format,recent});
  root.MizukiUsage=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);


/* v0.29 B. OpenRouter Anthropic block-level cache checkpoints.
 * Provider caching is prefix-based; these marks never reorder prompt content.
 * Only API.request commits the old-history checkpoint. Request previews are
 * read-only and cannot move it. Message objects supplied by callers stay intact.
 */
(function(root,factory){const api=factory();root.MizukiCacheTransportV029=api;if(typeof module==='object'&&module.exports)module.exports=api;})(typeof window!=='undefined'?window:globalThis,function(){
 'use strict';
 const pins=new Map();let pinBytes=0;
 const explicitCapability=model=>/^anthropic\//.test(String(model||''))?'anthropic':null;
 const signature=m=>JSON.stringify([m?.role,m?.content]);
 const canMark=m=>typeof m?.content==='string'?m.content.length>0:Array.isArray(m?.content)&&m.content.some(part=>part?.type==='text'&&typeof part.text==='string'&&part.text.length>0);
 function fallback(messages){
  let end=0;while(end<messages.length&&['system','developer'].includes(messages[end]?.role))end++;
  return {permanentEnd:end,sceneEnd:null,historyStart:end,historyEnd:messages.length,historyMessageIds:messages.map((m,index)=>({index,id:'fallback:'+index,role:m.role})).filter(row=>row.index>=end&&['assistant','user'].includes(row.role))};
 }
 function bounds(messages,value){
  if(!value||typeof value!=='object')return fallback(messages);
  const valid=n=>Number.isInteger(n)&&n>=0&&n<=messages.length;
  if(!valid(value.permanentEnd)||!valid(value.historyStart)||!valid(value.historyEnd)||value.permanentEnd>value.historyStart||value.historyStart>value.historyEnd)return fallback(messages);
  const scene=value.sceneEnd;
  if(scene!=null&&(!valid(scene)||scene<value.permanentEnd||scene>value.historyStart))return fallback(messages);
  const rows=Array.isArray(value.historyMessageIds)?value.historyMessageIds:[];
  return {...value,sceneEnd:scene,historyMessageIds:rows.filter(row=>Number.isInteger(row?.index)&&row.index>=value.historyStart&&row.index<value.historyEnd&&['assistant','user'].includes(row.role)&&messages[row.index]?.role===row.role).map(row=>({...row,id:String(row.id??row.index)}))};
 }
 function remember(key,value){
  const previous=pins.get(key);if(previous)pinBytes-=previous.bytes;
  const bytes=(key.length+value.text.length+value.id.length)*2;
  if(bytes>4*1048576){pins.delete(key);return;}
  pins.delete(key);pins.set(key,{...value,bytes});pinBytes+=bytes;
  while(pins.size>64||pinBytes>4*1048576){const [id,row]=pins.entries().next().value;pins.delete(id);pinBytes-=row.bytes;}
 }
 // Stop before any gap, dynamic component or image. Several blocks may share one index.
 function stablePrefix(messages,descriptor){
  const layers=new Map();
  for(const row of descriptor?.blockIds||[]){
   if(!layers.has(row.index))layers.set(row.index,[]);
   layers.get(row.index).push(row.layer);
  }
  const lastUser=descriptor?.historyMessageIds?.filter(row=>row.role==='user').at(-1)?.index;
  let end=-1,long=-1,allA=true;
  for(let i=0;i<messages.length;i++){
   const group=layers.get(i),content=messages[i].content;
   if(!group||group.some(layer=>!['A','B','C'].includes(layer))||i===lastUser)break;
   if(typeof content!=='string'&&!(Array.isArray(content)&&content.length&&content.every(p=>p?.type==='text'&&typeof p.text==='string')))break;
   allA=allA&&group.every(layer=>layer==='A');
   if(!canMark(messages[i]))break;
   end=i;if(allA)long=i;
  }
  return {end,long};
 }
 function markGPT(messages,index,ttl){
  const source=messages[index].content;
  const parts=typeof source==='string'?[{type:'text',text:source}]:source.slice();
  const last=parts.findLastIndex(p=>p.text.length>0);
  parts[last]={...parts[last],prompt_cache_breakpoint:{mode:'explicit',...(ttl?{ttl}:{})}};
  const result=messages.slice();result[index]={...messages[index],content:parts};return result;
 }
 function cacheFamily(model){
  if(/^openai\/gpt-(?:5\.6|6(?:\.\d+)*)(?:-[a-z0-9-]+)?$/.test(model))return 'gpt';
  return /^anthropic\/claude-/.test(model)?'claude':null;
 }
 function promptCacheKey(sessionId){
  const key='mizuki-'+sessionId;
  if(key.length<=64)return key;
  // Hash the full ID so IDs with a shared leading segment stay distinct.
  let hash=0xcbf29ce484222325n;
  for(let i=0;i<sessionId.length;i++)hash=BigInt.asUintN(64,(hash^BigInt(sessionId.charCodeAt(i)))*0x100000001b3n);
  return 'mizuki:'+hash.toString(16).padStart(16,'0');
 }
 function markAnthropic(messages,descriptor,options={}){
  if(!Array.isArray(messages))return messages;
  const b=bounds(messages,descriptor),rows=b.historyMessageIds;
  const users=rows.filter(row=>row.role==='user'),latest=users.at(-1),previous=users.at(-2);
  const key=(b.chatId||options.sessionId)?JSON.stringify([b.chatId||options.sessionId,b.epoch||'initial',options.model||'',options.kind||'chat']):'';
  const pinned=key?pins.get(key):null;
  let historyPin=pinned?rows.find(row=>row.id===pinned.id&&signature(messages[row.index])===pinned.text):null;
  if(!historyPin){
   // Before the preceding user turn; once committed this ID stays fixed until
   // the context epoch changes or the source message is edited/removed.
   const before=previous?.index??latest?.index??b.historyEnd;
   historyPin=rows.filter(row=>row.index<before&&canMark(messages[row.index])).at(-1)||null;
   if(historyPin&&key&&options.commit===true){
    const pin={id:historyPin.id,text:signature(messages[historyPin.index])};
    if(options.afterSuccess)options.afterSuccess(()=>remember(key,pin));else remember(key,pin);
   }
  }
  const candidates=[b.permanentEnd-1,b.sceneEnd==null?-1:b.sceneEnd-1,historyPin?.index??-1,latest?latest.index-1:-1];
  let long=options.longIndex??-1;
  if(options.nativeCompanion){
   long=stablePrefix(messages,b).long;
   // The chat-specific part of B begins at recent (or the chat notes if absent).
   // Companion has no RP scene. Use that slot for the shared B prefix.
   const local=b.blockIds.find(row=>row.layer==='B'&&['recent','memo','summary'].includes(row.id));
   const shared=b.blockIds.findLast(row=>row.layer==='B'&&row.index<(local?.index??b.historyStart));
   candidates[1]=shared?.index??-1;
  }
  const shortEnd=latest?latest.index-1:options.shortEnd;
  const selected=long<0?candidates:[long,...candidates.filter(i=>i>long&&i<=shortEnd)];
  const indices=[...new Set(selected.filter(index=>(options.nativeEnd==null||index<options.nativeEnd)&&index>=0&&index<messages.length&&canMark(messages[index])))];
  // Drop the system end before either history point (shared B or router scene stays).
  if(indices.length>4)indices.splice(1,1);
  const output=messages.map(message=>{
   const copy={...message};delete copy.cache_control;
   if(Array.isArray(message.content))copy.content=message.content.map(part=>{if(!part||typeof part!=='object')return part;const value={...part};delete value.cache_control;return value;});
   return copy;
  });
  for(const index of indices){
   const message=output[index],control=index===long?{type:'ephemeral',ttl:'1h'}:{type:'ephemeral'};
   if(typeof message.content==='string')message.content=[{type:'text',text:message.content,cache_control:control}];
   else{const last=message.content.findLastIndex(part=>part?.type==='text'&&typeof part.text==='string'&&part.text.length>0);if(last>=0)message.content[last]={...message.content[last],cache_control:control};}
  }
  return output;
 }
 return Object.freeze({explicitCapability,fallback,markAnthropic,cacheFamily,promptCacheKey,stablePrefix,markGPT});
});


/* v0.29 C. Verified official OpenRouter schema, 2026-12-04:
 * https://openrouter.ai/docs/guides/routing/routers/router-metadata
 * https://openrouter.ai/docs/guides/routing/provider-selection
 * Metadata opt-in is a header; openrouter_metadata is a RESPONSE field.
 */
(function(root,factory){const api=factory();root.MizukiRouterTransportV029=api;if(typeof module==='object'&&module.exports)module.exports=api;})(typeof window!=='undefined'?window:globalThis,function(){
 'use strict';
 function preference(settings={}){
  const value=settings.openRouterRoutingV029||{},mode=['prefer','only'].includes(value.mode)?value.mode:'none';
  if(mode==='none')return {mode,order:[]};
  const raw=Array.isArray(value.providers)?value.providers:typeof value.providers==='string'?value.providers.split(/[,，;；\n]+/):[];
  const order=[...new Set(raw.map(s=>typeof s==='string'?s.trim().toLowerCase():'').filter(Boolean))];
  const invalid=!order.length||order.length>16||order.some(s=>!/[a-z0-9]/i.test(s[0])||!/^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(s)||/^sk-(?:or-v1-)?/i.test(s));
  return {mode,order,error:invalid?providerText('请填写有效的服务商标识（slug），多家用逗号分隔，最多 16 家；这里不填写 API Key。'):''};
 }
 function selectedProvider(data,label){
  const available=data?.openrouter_metadata?.endpoints?.available;
  const selected=Array.isArray(available)?available.find(row=>row&&row.selected===true):null;
  return label(selected?.provider)||label(data?.provider)||'';
 }
 function decorateFailure(error,provider){
  if(!provider||provider.allow_fallbacks!==false||!provider.order?.length)return error;
  const text=String(error.message||'')+' '+String(error.detail||'');
  if(![404,429,500,502,503,504,529].includes(Number(error.status))&&!/no (?:allowed |available )?(?:providers|endpoints)|provider.*(?:unavailable|not available)/i.test(text))return error;
  if([401,402,403].includes(Number(error.status)))return error;
  error.code='provider_pinned_unavailable';
  error.message=providerText('指定的服务商暂时无法完成请求');
  error.detail=providerText('{detail}\n当前只用：{providers}。可在服务商偏好里改成“优先某家”，允许平台尝试其他服务商。',{detail:String(error.detail||text),providers:typeof tList==='function'?tList(provider.order):provider.order.join('、')});
  return error;
 }
 return Object.freeze({preference,selectedProvider,decorateFailure});
});


/* Mizuki SmallPack v0.8 – provider adapter. No dependencies, no telemetry.
 * Verified against the providers' official documentation.
 * The application budget is a local policy, not a provider guarantee.
 */
(function (root) {
  'use strict';
  const APP_MAX_TOKENS = 65536;
  // Official endpoints, presets and protocol capabilities. Keep model policy out of UI handlers.
  const official = {
    anthropic:{name:providerText('Claude 官方'),baseUrl:'https://api.anthropic.com/v1',chat:'/messages',keyHeader:'x-api-key',
      headers:{'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},
      keyUrl:'https://console.anthropic.com/settings/keys',creditUrl:'https://console.anthropic.com/settings/billing',
      presets:[['claude-sonnet-5-5','Claude Sonnet 5.5',1000000],['claude-sonnet-4-6','Claude Sonnet 4.6',1000000],
        ['claude-opus-5-5','Claude Opus 5.5',1000000],['claude-haiku-5-5','Claude Haiku 5.5',1000000]],aux:3},
    openai:{name:providerText('OpenAI 官方'),baseUrl:'https://api.openai.com/v1',
      keyUrl:'https://platform.openai.com/api-keys',creditUrl:'https://platform.openai.com/settings/organization/billing/overview',
      presets:[['gpt-6.2-sol','GPT-6.2 Sol',1050000,922000],['gpt-5.6-sol','GPT-5.6 Sol',1050000],
        ['gpt-6.3-astra','GPT-6.3 Astra',1050000,922000]],aux:0},
    gemini:{name:providerText('Gemini 官方 · Google AI Studio'),baseUrl:'https://generativelanguage.googleapis.com/v1beta',
      chat:':generateContent',streamChat:':streamGenerateContent?alt=sse',keyHeader:'x-goog-api-key',
      keyUrl:'https://aistudio.google.com/apikey',creditUrl:'https://aistudio.google.com/billing',
      presets:[['gemini-4-neon','Gemini 4 Neon',1048576],['gemini-4-carbon','Gemini 4 Carbon',1048576],
        ['gemini-4-hydrogen','Gemini 4 Hydrogen',1048576],['gemini-helium','Gemini Helium',1048576],
        ['gemini-3.8-flash','Gemini 3.8 Flash',1048576]],aux:3}
  };
  const officialIds=Object.freeze(Object.keys(official));
  const levels={low:'low',medium:'medium',high:'high'};
  // off is omitted for models with mandatory or uncertain reasoning.
  const effortRules={
    anthropic:[
      [/^claude-sonnet-4-6$/,'high',{...levels,max:'max',off:'disabled'}],
      [/^claude-opus-5-5\b/,'medium',levels],
      [/^claude-haiku-5-5\b/,'medium',{...levels,off:'between_tools'}],
      [/^claude-(?:sonnet|haiku|opus)-5\b/,'high',{...levels,off:'between_tools'}],
      [/^claude-(?:sonnet|haiku|opus)-4-[6-9]\b/,'high',{...levels,off:'disabled'}]
    ],
    gemini:[[/^gemini-3\.8-flash$/,'medium',levels],[/^gemini-4-carbon\b/,'medium',levels],[/^gemini-(?:[34]\b|helium$)/,'high',levels]],
    openai:[
      [/^gpt-5\.6-sol$/,'medium',{...levels,xhigh:'xhigh',max:'max',off:'none'}],
      // Chat Completions may reject max for Astra.
      [/^gpt-6\.3-astra$/,'medium',{...levels,xhigh:'xhigh'}],
      [/^gpt-5\.(?:1|2|4)(?:-\d{4}-\d\d-\d\d)?$/,'none',{...levels,off:'none'}],
      [/^gpt-5\.5(?:-\d{4}-\d\d-\d\d)?$/,'medium',{...levels,off:'none'}],
      [/^(?:gpt-[56](?:[.\-]|$)|o\d)/i,'medium',levels]
    ]
  };
  const isHelium=({id,model})=>id==='gemini'&&plain(model).trim()==='gemini-helium'||
    id==='openrouter'&&plain(model).trim()==='google/gemini-helium';
  const samplingRules={
    anthropic:{blocked:['frequencyPenalty','presencePenalty','minP','repetitionPenalty'],noSampling:/^claude-(?:sonnet|haiku|opus)-(?:5|4-[789])\b/,whenThinking:true},
    gemini:{blocked:['minP','repetitionPenalty'],noSampling:/^gemini-4\b/},
    openai:{blocked:['topK','minP','repetitionPenalty'],whenThinking:true}
  };
  function officialReasoningFor({id,model}){
    const row=effortRules[id]?.find(([pattern])=>pattern.test(plain(model).trim()));
    return row?{supported:true,defaultEffort:row[1],levels:row[2],usesDefault:!row[2].off}:{supported:false};
  }
  function authHeaders(id,key){
    const service=official[id];
    return service?.keyHeader?{[service.keyHeader]:key,...service.headers}:{Authorization:'Bearer '+key};
  }
  // The document itself has a no-referrer meta tag. Restore Chromium's default only for AI Studio.
  const geminiReferrer={referrerPolicy:'strict-origin-when-cross-origin'};
  const openaiCors=providerText('OpenAI 官方可能不允许网页直接连接，这不是 Key 的问题');
  const profiles = Object.freeze({
    ...Object.fromEntries(officialIds.map(id=>{
      const {name,baseUrl,keyUrl,creditUrl,presets,aux}=official[id];
      return [id,Object.freeze({id,name,baseUrl,keyUrl,creditUrl,model:presets[0][0],auxModel:presets[aux][0],
        presets:presets.map(([id,label,context_length,max_input_tokens])=>({id,label,note:name,context_length,max_input_tokens}))})];
    })),
    deepseek: Object.freeze({id:'deepseek', name:providerText('DeepSeek 官方'), baseUrl:'https://api.deepseek.com', model:'deepseek-flash', keyUrl:'https://platform.deepseek.com/api_keys', creditUrl:'https://platform.deepseek.com/top_up',
      presets:[{id:'deepseek-flash',context_length:1048576},{id:'deepseek-v4-pro',context_length:1048576}]}),
    openrouter: Object.freeze({id:'openrouter', name:'OpenRouter', baseUrl:'https://openrouter.ai/api/v1', model:'deepseek/deepseek-v4.1-flash-1214', keyUrl:'https://openrouter.ai/keys', creditUrl:'https://openrouter.ai/settings/credits'}),
    custom: Object.freeze({id:'custom', name:providerText('自定义接口'), baseUrl:'', model:'', keyUrl:'', creditUrl:''})
  });
  const plain = v => typeof v === 'string' ? v : (v == null ? '' : String(v));
  function redact(value, key) {
    let out=plain(value);
    if(key) out=out.split(key).join('[Key 已隐藏]');
    return out.replace(/Bearer\s+[^\s"',;}]+/gi,'Bearer [Key 已隐藏]')
      .replace(/sk-(?:or-v1-)?[a-zA-Z0-9_-]{12,}/g,'[Key 已隐藏]')
      .replace(/((?:api[_-]?key|authorization)\s*["']?\s*[:=]\s*["']?)[^\s"',;}]+/gi,'$1[Key 已隐藏]');
  }
  class ApiError extends Error {
    constructor(status, message, detail, code) {
      super(plain(message)||providerText('接口没有完成请求'));
      this.name='ApiError'; this.status=Number(status)||0;
      this.detail=plain(detail)||this.message; this.code=code||'';
    }
  }
  function flavorOf(profile) {
    if(profile.id==='deepseek'||profile.id==='openrouter') return profile.id;
    if(officialIds.includes(profile.id))return profile.id==='openai'?'generic':profile.id;
    return ['deepseek','openrouter'].includes(profile.apiFlavor)?profile.apiFlavor:'generic';
  }
  function profileOf(value) {
    const p = typeof value==='string'?{id:value}:(value||{});
    const base = profiles[p.id]||profiles.custom;
    return officialIds.includes(p.id)?{...base,model:p.model??base.model}:Object.assign({},base,p);
  }
  function endpoint(profile,stream=false,thinkingHead=false) {
    if(profile.id==='anthropic')return official.anthropic.baseUrl+official.anthropic.chat;
    if(profile.id==='gemini')return modelsEndpoint(profile)+'/'+encodeURIComponent(plain(profile.model).trim())+
      (stream?official.gemini.streamChat:official.gemini.chat);
    let url;
    try { url=new URL(plain(profile.baseUrl).trim()); }
    catch(_) { throw new ApiError(0,providerText('接口地址还没填好'),providerText('请填写完整的 http:// 或 https:// 接口地址。'),'configuration'); }
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.hash||url.search) {
      throw new ApiError(0,providerText('接口地址格式不支持'),providerText('仅支持 http:// 或 https:// 地址；请把 Key 填到单独的 Key 输入框，地址中不要带账号、查询参数或 #。'),'configuration');
    }
/*@if:site*/    if(typeof document!=='undefined' && document.querySelector?.('meta[name="mizuki-site"]') && url.origin===location.origin) throw new ApiError(0,providerText('模型地址不能指向小站'),providerText('请填写模型服务商的地址。'),'configuration');
/*@endif*/    let path=url.pathname.replace(/\/+$/,'');
    if(thinkingHead)path='/beta';
    if(!/\/chat\/completions$/i.test(path)) path+='/chat/completions';
    url.pathname=path;
    return url.href;
  }
  // Settings name, preset name, range, integer-only, editor label. The budget is never droppable.
  const generationFields=Object.freeze([
    ['temperature','temperature',0,2,false,providerText('温度')],
    ['topP','top_p',0,1,false,'Top P'],
    ['topK','top_k',0,2147483647,true,'Top K'],
    ['minP','min_p',0,1,false,'Min P'],
    ['repetitionPenalty','repetition_penalty',0,2,false,providerText('重复惩罚')],
    ['frequencyPenalty','frequency_penalty',-2,2,false,providerText('频率惩罚')],
    ['presencePenalty','presence_penalty',-2,2,false,providerText('存在惩罚')],
    ['maxTokens','openai_max_tokens',256,32768,true,providerText('正文输出预算（tokens）')]
  ].map(Object.freeze));
  const samplingFields=generationFields.filter(([key])=>key!=='maxTokens');
  function generationParams(source,preset=false){
    const values={},ignored=[];
    for(const [key,field,min,max,integer] of generationFields){
      const name=preset?field:key,raw=source?.[name];
      if(raw==null||typeof raw==='string'&&!raw.trim())continue;
      const n=typeof raw==='string'?Number(raw):raw;
      if(Number.isFinite(n)&&n>=min&&n<=max&&(!integer||Number.isInteger(n)))values[key]=n;
      else ignored.push(name);
    }
    return {values,ignored};
  }
  function optionalNumber(payload,settings,key,warnings,minimum) {
    const [,field,min,max,integer]=samplingFields.find(([name])=>name===key);
    const raw=settings[key];
    if(raw==null||raw===''||(typeof raw==='string'&&!raw.trim())) return;
    const n=Number(raw);
    if(!Number.isFinite(n)||n<(minimum??min)||n>max||(integer&&!Number.isInteger(n))) {
      warnings.push(providerText('{key} 超出已核对范围，本次未发送。',{key})); return;
    }
    payload[field]=n;
  }
  const vettedOpenRouterModels=new Map(Object.entries({
    'deepseek/deepseek-v3.2':{defaultEffort:null,binary:true,sampling:samplingFields.map(([key])=>key)},
    'google/gemini-3.8-flash':{defaultEffort:'medium',sampling:['temperature','topP']},
    "google/gemini-helium": {"defaultEffort": "medium", "sampling": []}, "google/gemini-4-argon": {"defaultEffort": "medium", "sampling": ["temperature", "topP"]}, "google/gemini-4-hydrogen": {"defaultEffort": "medium", "sampling": ["temperature", "topP"]}, "google/gemini-4-carbon": {"defaultEffort": "medium", "sampling": ["temperature", "topP"]}, "google/gemini-4-neon": {"defaultEffort": "high", "sampling": ["temperature", "topP"]}, "openai/gpt-5.6-sol": {"defaultEffort": null, "sampling": []}, "openai/gpt-6.2-sol": {"defaultEffort": "medium", "sampling": []}, "anthropic/claude-opus-5.5": {"defaultEffort": "high", "sampling": [], "explicitCache": "anthropic"}, "anthropic/claude-sonnet-5.5": {"defaultEffort": "high", "sampling": [], "explicitCache": "anthropic"}, "anthropic/claude-sonnet-4.6": {"defaultEffort": "high", "sampling": [], "explicitCache": "anthropic"}}));
  function routerOptionsV029(settings){let inherited={};try{if(typeof root.getRoutingSettingsV029==='function')inherited=root.getRoutingSettingsV029()||{};}catch{}return {...inherited,...(settings||{})};}
  const forcedRouterReasoning=model=>/^(?:z-ai\/glm-5\.3|google\/gemini-4-argon)/.test(model);
  function canToggleReasoning(profile){
    const model=plain(profile.model).trim(),flavor=flavorOf(profile);
    if(officialIds.includes(profile.id))return !!officialReasoningFor(profile).levels?.off;
    const deepSeekToggle=id=>/^deepseek-(?:flash|v4(?:\.\d+)?-(?:flash|pro)(?:-[\w-]+)?)$/.test(id);
    if(flavor==='deepseek')return deepSeekToggle(model);
    if(flavor!=='openrouter'||forcedRouterReasoning(model))return false;
    const known=vettedOpenRouterModels.get(model);
    if(known)return !known.defaultEffort;
    return model==='xiaomi/mimo-v2.6-pro'||(model.startsWith('deepseek/')&&deepSeekToggle(model.slice(9)));
  }
  const day=24*60*60*1000,modelListTTL=day,rejectionTTL=30*day;
  const modelListCacheKey=url=>'sloth-model-list:'+url;
  const rejectionCache='sloth-unsupported-params-v1';
  function readCache(key){
    try{return JSON.parse(root.localStorage?.getItem(key)??null)}catch{return null}
  }
  function modelContextLength(profile){
    const base=profiles[profile.id];
    const listed=base?.baseUrl&&modelListRow(profile.model,base);
    const preset=base?.presets?.find(row=>row.id===profile.model);
    return listed?.context_length||profile.context_length||preset?.context_length||base?.context_length;
  }
  function modelListRow(model,profile=profiles.openrouter){
    const list=readCache(modelListCacheKey(modelsEndpoint(profile)));
    const age=Date.now()-list?.at;
    if(age>=0&&age<modelListTTL&&Array.isArray(list.rows)){
      return list.rows.find(row=>row?.id===model);
    }
  }
  function routerSampling(model){
    const fields=modelListRow(model)?.supported_parameters;
    if(Array.isArray(fields))return samplingFields.filter(([,field])=>fields.includes(field)).map(([key])=>key);
  }
  function routerReasoning(model){
    const known=vettedOpenRouterModels.get(model);
    return {supported:modelListRow(model)?.supportsReasoning,usesDefault:!!known?.defaultEffort,binary:!!known?.binary};
  }
  function clearModelCache(){
    const storage=root.localStorage;
    storage.removeItem(rejectionCache);
    for(const key of Object.keys(storage))if(key.startsWith(modelListCacheKey('')))storage.removeItem(key);
  }
  function rejectionKey(flavor,url,model,effort){
    return JSON.stringify([flavor,new URL(url).origin,model,effort==='off'?'normal':'thinking']);
  }
  function remembered(){
    const now=Date.now();
    return Object.fromEntries(Object.entries(readCache(rejectionCache)||{}).filter(([,row])=>
      Array.isArray(row?.dropped)&&now-row.updatedAt>=0&&now-row.updatedAt<rejectionTTL));
  }
  function remember(key,rejection){
    const rows=remembered(),row=rows[key]||{dropped:[]};
    if(rejection.pair)row.mutuallyExclusive=true;
    else row.dropped=[...new Set([...row.dropped,...rejection.fields])];
    rows[key]={...row,updatedAt:Date.now()};
    try{root.localStorage.setItem(rejectionCache,JSON.stringify(rows));return true}catch{return false}
  }
  function samplingRejection(data,payload,gemini){
    const sent=samplingFields.map(([key,field])=>gemini?key:field).filter(field=>Object.hasOwn(payload,field));
    if(!sent.length)return;
    const error=data?.error??data;
    const message=typeof error==='string'?error:[error?.message,error?.detail].filter(v=>typeof v==='string').join(' ');
    const param=gemini?error?.param?.split('.').at(-1):error?.param;
    if(param&&!sent.includes(param))return;
    const named=sent.filter(field=>new RegExp('\\b'+field+'\\b').test(message));
    const topP=gemini?'topP':'top_p';
    if(/\bcannot both\b/i.test(message)&&named.includes('temperature')&&named.includes(topP))
      return {fields:[topP],pair:true};
    // A parameter name alone in a validation error can also identify an out-of-range value.
    if(!(/\b(?:unsupported|not supported|not allowed|does not support)\b/i.test(message)||
      error?.code==='unsupported_parameter'||(param&&!message.trim()&&!error?.code)))return;
    if(/[<>]|\b(?:range|between|greater than|less than)\b/i.test(message))return;
    const fields=param?[param]:named;
    if(fields.length)return {fields};
  }
  function nativePart(part,gemini){
    if(part?.type==='text'&&typeof part.text==='string'){
      if(gemini)return {text:part.text};
      return {type:'text',text:part.text,...(part.cache_control?{cache_control:{type:'ephemeral',ttl:part.cache_control.ttl??'5m'}}:{})};
    }
    const match=part?.type==='image_url'&&/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(part.image_url?.url);
    if(!match||gemini&&match[1].toLowerCase()==='image/gif')
      throw new ApiError(400,providerText('当前接口无法发送这种附件，请使用内嵌的 PNG、JPEG 或 WebP 图片。'),'','attachment_format');
    const [,mimeType,data]=match;
    return gemini?{inlineData:{mimeType,data}}:{type:'image',source:{type:'base64',media_type:mimeType,data}};
  }
  function anthropicLibrarian({data,stable,priorityIds,prior,priorPreviews,rules,expanded}){
    const {directory,...query}=data;
    // Keep a single JSON object. Expanded previews can refer to the same IDs
    // as the frozen catalog, so keep them distinct from ordinary rows.
    const head=JSON.stringify(stable).slice(0,-1);
    const dynamic=expanded?[]:directory;
    const tail=JSON.stringify(dynamic).slice(1);
    if(expanded)rules+=' Prefer expanded details for the same ID.';
    if(priorPreviews.length)rules+=' priorPreviews continue clipped entries.';
    const fields={...(expanded?{expanded:directory}:{}),priorityIds,prior,
      ...(priorPreviews.length?{priorPreviews}:{}),rules,...query};
    return [
      {type:'text',text:'{"directory":'+head,...(stable.length?{cache_control:{type:'ephemeral',ttl:'5m'}}:{})},
      {type:'text',text:(stable.length&&dynamic.length?',':'')+tail+','+JSON.stringify(fields).slice(1)}
    ];
  }
  function nativeMessages(o,model,gemini){
    const bounds=root.cacheBoundariesV029?.(o.messages);
    const dynamic=bounds?.blockIds?.reduce((end,b)=>b.layer==='D'?Math.min(end,b.index):end,o.messages.length)??o.messages.length;
    let latest=o.messages.findLastIndex(m=>m.role==='user');
    while(latest>0&&o.messages[latest-1].role==='user')latest--;
    const source=gemini?o.messages:root.MizukiCacheTransportV029.markAnthropic(o.messages,bounds,{
      model,kind:o.kind,sessionId:o.sessionId,commit:o.cacheCommitV029,afterSuccess:o.cacheAfterSuccess,
      nativeCompanion:o.companion&&(o.kind||'chat')==='chat'&&!!bounds?.blockIds,
      shortEnd:dynamic-1,
      nativeEnd:latest<0?dynamic:Math.min(dynamic,latest)
    });
    if(!gemini&&o.companion&&o.anthropicCatalog)source[1].content=anthropicLibrarian(o.anthropicCatalog);
    const system=[],turns=[],field=gemini?'parts':'content';
    function append(role,parts){
      if(turns.at(-1)?.role!==role)turns.push({role,[field]:[]});
      turns.at(-1)[field].push(...parts);
    }
    const text=value=>nativePart({type:'text',text:value},gemini);
    for(const [index,m] of source.entries()){
      const parts=typeof m.content==='string'?[text(m.content)]:m.content.map(part=>nativePart(part,gemini));
      if(!turns.length&&index<dynamic&&['system','developer'].includes(m.role)){
        if(parts.some(part=>part.text===undefined))throw new ApiError(400,providerText('系统提示不支持图片附件。'),'','attachment_format');
        system.push(...parts);
      }else if(m.role==='assistant'){
        if(!turns.length)append('user',[text(o.plain?'[对话开始]':'[Begin the roleplay.]')]);
        append(gemini?'model':'assistant',parts);
      }else append('user',parts);
    }
    if(turns.at(-1)?.role!=='user')append('user',[text('[Continue.]')]);
    return gemini?{...(system.length?{systemInstruction:{parts:system}}:{}),contents:turns}:
      {...(system.length?{system}:{}),messages:turns};
  }
  function nativePayload(o,payload,flavor,effort){
    const {model,stream,max_tokens}=payload;
    const gemini=flavor==='gemini',messages=nativeMessages(o,model,gemini);
    const rule=officialReasoningFor({id:flavor,model}),level=rule.levels?.[effort];
    if(gemini){
      const generationConfig={maxOutputTokens:max_tokens};
      for(const [key,field] of samplingFields)if(Object.hasOwn(payload,field))generationConfig[key]=payload[field];
      if(rule.supported)generationConfig.thinkingConfig={...(level?{thinkingLevel:level}:{}),includeThoughts:true};
      return {...messages,generationConfig};
    }
    const body={...payload,...messages};
    if(rule.supported){
      body.thinking=effort==='off'&&level?{type:level}:{type:'adaptive',display:'summarized'};
      if(effort!=='off'&&level)body.output_config={effort:level};
    }
    return body;
  }
  const thinkingHeads=Object.freeze({zh:'对方',en:'The user'});
  function defaultThinkingHead(language,playerText){
    return thinkingHeads[language]||thinkingHeads[/\p{Script=Han}/u.test(playerText)?'zh':'en'];
  }
  function withThinkingHead(messages,s){
    const last=messages.at(-1),merge=last.role==='assistant';
    const prefix=merge?last:{role:'assistant',content:''};
    const head=s.thinkingHead||defaultThinkingHead(s.replyLanguage,contentText(messages.findLast(m=>m.role==='user')?.content));
    const result=merge?messages.slice(0,-1):messages.slice();
    result.push({...prefix,prefix:true,reasoning_content:head});
    return result;
  }
  // Preview and toast text only. Keep the transport's warnings, payload and notice keys intact.
  function displayWarning(message){
    if(typeof slothLanguage==='undefined'||slothLanguage!=='en')return message;
    switch(message){
      case '本包单次生成预算上限为 65536 token，已限制到此值。':return providerText('本包单次生成预算上限为 65536 token，已限制到此值。');
      case '推理余量已达到本包 65536 token 上限；仍可能需要手动继续生成。':return providerText('推理余量已达到本包 65536 token 上限；仍可能需要手动继续生成。');
      case 'DeepSeek 官方将“中”映射为 high，与“高”使用相同推理档位。':return providerText('DeepSeek 官方将“中”映射为 high，与“高”使用相同推理档位。');
      case '这个模型的推理不能关闭，本次按“低”推理发送，并预留了输出余量。':return providerText('这个模型的推理不能关闭，本次按“低”推理发送，并预留了输出余量。');
      case 'OpenRouter 的推理开关和档位取决于所选模型；强制推理模型可能不能关闭。':return providerText('OpenRouter 的推理开关和档位取决于所选模型；强制推理模型可能不能关闭。');
      case '通用兼容模式不发送推理开关，实际行为由服务商决定；如需控制，请按该服务文档选择兼容协议。':return providerText('通用兼容模式不发送推理开关，实际行为由服务商决定；如需控制，请按该服务文档选择兼容协议。');
      case 'DeepSeek 思考模式会忽略温度与频率/存在惩罚，本次未发送这些参数。':return providerText('DeepSeek 思考模式会忽略温度与频率/存在惩罚，本次未发送这些参数。');
      case 'DeepSeek Flash 思考模式的 Top P 最低有效值为 0.95，已按文档调整。':return providerText('DeepSeek Flash 思考模式的 Top P 最低有效值为 0.95，已按文档调整。');
      case '这个 DeepSeek 模型/模式的 Top P 无效或未验证，本次未发送。':return providerText('这个 DeepSeek 模型/模式的 Top P 无效或未验证，本次未发送。');
      case 'DeepSeek 官方未核实 Top K / 重复惩罚支持，本次未发送。':return providerText('DeepSeek 官方未核实 Top K / 重复惩罚支持，本次未发送。');
      case '通用兼容接口不发送未核实的 Top K / 重复惩罚扩展。':return providerText('通用兼容接口不发送未核实的 Top K / 重复惩罚扩展。');
      case '本轮缺少可确认的稳定前缀，已跳过对应缓存写入标记。':return providerText('本轮缺少可确认的稳定前缀，已跳过对应缓存写入标记。');
      case '当前锁定的服务商不含 Google Vertex，无法调用 Argon。请加入 google-vertex 或取消锁定。':return providerText('当前锁定的服务商不含 Google Vertex，无法调用 Argon。请加入 google-vertex 或取消锁定。');
    }
    const level=message.match(/^这个模型必须使用推理，已省略关闭参数，按模型默认运行。本地按“([中高])”预留输出余量。$/u);
    if(level)return providerText('这个模型必须使用推理，已省略关闭参数，按模型默认运行。本地按“{level}”预留输出余量。',{level:level[1]==='中'?'medium':'high'});
    const params=message.split('：')[1]?.replace(/。$/u,'').replaceAll('、',', ');
    if(message.startsWith('当前模型不支持这些采样参数，本次已省略：'))return providerText('当前模型不支持这些采样参数，本次已省略：{params}。',{params});
    if(message.startsWith('OpenAI 官方的推理模型只支持默认采样，本次已省略：'))return providerText('OpenAI 官方的推理模型只支持默认采样，本次已省略：{params}。',{params});
    if(message.startsWith('这个 OpenRouter 模型未列出部分采样参数支持，本次已省略：'))return providerText('这个 OpenRouter 模型未列出部分采样参数支持，本次已省略：{params}。',{params});
    return message;
  }
  function previewRequest(options){
    const config=prepareRequest(options);
    config.warnings=config.warnings.map(displayWarning);
    return config;
  }
  function prepareRequest(options) {
    const o=options||{}, profile=profileOf(o.profile);
    let s=o.settings||{};
    const flavor=flavorOf(profile), kind=o.kind||'chat', isChat=kind==='chat';
    const extended=['xhigh','max'].includes(s.reasoning)&&officialIds.includes(profile.id)&&officialReasoningFor(profile).levels?.[s.reasoning];
    // A level kept from a model that offers xhigh or max falls back to high, never silently to off.
    const chosen=['xhigh','max'].includes(s.reasoning)&&!extended?'high':s.reasoning;
    const effort=isChat&&(extended||['low','medium','high'].includes(chosen))?chosen:!isChat&&isHelium(profile)?'medium':'off';
    const model=plain(profile.model).trim();
    if(!model) throw new ApiError(0,providerText('还没有选择模型'),providerText('请在设置中填写服务商提供的模型 ID。'),'configuration');
    if(!Array.isArray(o.messages)||!o.messages.length) throw new ApiError(0,providerText('没有可发送的内容'),providerText('请先输入一条消息。'),'configuration');
    if(kind==='web-helper'&&o.webHelper===true&&profile.id==='deepseek'){
      const tools=[{type:'deepseek_web_search',name:'deepseek_web_search'}];
      if(o.readUrl)tools.push({type:'deepseek_read_url',name:'deepseek_read_url'});
      const payload={model:profiles.deepseek.model,system:o.messages[0].content,messages:o.messages.slice(1),
        stream:false,max_tokens:o.maxTokens,thinking:{type:'disabled'},tools};
      return {url:profiles.deepseek.baseUrl+'/anthropic/v1/messages',payload,warnings:[],budgetInfo:{flavor},deepSeekWeb:true};
    }
    if((kind==='web-helper'||o.webHelper)&&['anthropic','gemini'].includes(flavor))
      throw new ApiError(400,providerText('当前接口不支持联网搜索。'),'','WEB_UNSUPPORTED');
    const stream=o.stream===undefined?(isChat&&s.streaming!==false):!!o.stream;
    const thinkingHead=profile.id==='deepseek'&&profile.baseUrl===profiles.deepseek.baseUrl&&effort!=='off'&&!s.thinkingHeadDisabled;
    const url=endpoint(profile,stream,thinkingHead);
    const prior=remembered()[rejectionKey(flavor,url,model,effort)];
    if(prior){
      s={...s};
      for(const [key,field] of samplingFields)if(prior.dropped.includes(flavor==='gemini'?key:field))delete s[key];
    }
    return buildRequest(o,{profile,url,flavor,model,kind,effort,s,prior,stream,thinkingHead});
  }
  function buildRequest(o,{profile,url,flavor,model,kind,effort,s,prior,stream,thinkingHead}){
    const warnings=[],isChat=kind==='chat';
    let requested=Number(o.maxTokens??s.maxTokens??4096);
    if(!Number.isFinite(requested)||requested<1) requested=4096;
    let base=Math.max(16,Math.min(APP_MAX_TOKENS,Math.round(requested)));
    if(requested>APP_MAX_TOKENS) warnings.push('本包单次生成预算上限为 65536 token，已限制到此值。');
    let total=base, reserve=0;
    let officialOpenAI=false;try{officialOpenAI=flavor==='generic'&&new URL(plain(profile.baseUrl).trim()).hostname==='api.openai.com';}catch(_){}
    const forcedReasoning=flavor==='openrouter'&&forcedRouterReasoning(model);
    const capability=profile.id==='openrouter'?vettedOpenRouterModels.get(model):null;
    const rule=officialIds.includes(profile.id)?officialReasoningFor(profile):null;
    const native=flavor==='anthropic'||flavor==='gemini';
    const providerDefault=effort==='off'&&(rule?.usesDefault?rule.defaultEffort:capability?.defaultEffort);
    const budgetEffort=effort!=='off'?effort:providerDefault||(forcedReasoning?'low':'off');
    // Keep default Chat Completions identical to the custom OpenAI endpoint.
    const addReasoningReserve=flavor==='openrouter'||rule?.supported&&(native||isChat&&(effort!=='off'||model==='gpt-6.3-astra'));
    if(budgetEffort!=='off'&&addReasoningReserve) {
      const share={low:.8,medium:.5,high:.2,xhigh:.2,max:.2}[budgetEffort];
      const minimum={low:2048,medium:4096,high:8192,xhigh:8192,max:8192}[budgetEffort];
      total=Math.max(base+minimum,Math.ceil(base/share));
    } else if(effort!=='off'&&flavor==='deepseek') {
      total=base+({low:4096,medium:8192,high:16384}[effort]);
    } else if(officialOpenAI&&!isChat) {
      total=base+8192;
    }
    if(total>APP_MAX_TOKENS) {total=APP_MAX_TOKENS;warnings.push('推理余量已达到本包 65536 token 上限；仍可能需要手动继续生成。');}
    reserve=total-base;
    // OpenAI 官方接口的新模型拒收 max_tokens，只认 max_completion_tokens；其他服务保持原字段。
    const payload={model,messages:o.messages,stream,[officialOpenAI?'max_completion_tokens':'max_tokens']:total};
    if(flavor==='deepseek') {
      if(thinkingHead)payload.messages=withThinkingHead(o.messages,s);
      payload.thinking={type:effort==='off'?'disabled':'enabled'};
      if(effort!=='off') {
        payload.reasoning_effort=effort==='low'?'low':'high';
        if(effort==='medium') warnings.push('DeepSeek 官方将“中”映射为 high，与“高”使用相同推理档位。');
      }
    } else if(flavor==='openrouter') {
      if(providerDefault){
        const label={medium:'中',high:'高'}[providerDefault];
        warnings.push('这个模型必须使用推理，已省略关闭参数，按模型默认运行。本地按“'+label+'”预留输出余量。');
      }else if(capability?.binary)payload.reasoning={enabled:effort!=='off'};
      else payload.reasoning=effort==='off'?(forcedReasoning?{effort:'low'}:{enabled:false}):{effort};
      if(forcedReasoning&&!providerDefault&&effort==='off') warnings.push('这个模型的推理不能关闭，本次按“低”推理发送，并预留了输出余量。');
      if(isChat) warnings.push('OpenRouter 的推理开关和档位取决于所选模型；强制推理模型可能不能关闭。');
    } else if(rule){
      if(profile.id==='openai'&&isChat&&rule.levels?.[effort])payload.reasoning_effort=rule.levels[effort];
    } else {
      warnings.push('通用兼容模式不发送推理开关，实际行为由服务商决定；如需控制，请按该服务文档选择兼容协议。');
    }
    const configuredSampling=isChat?s:prior?.dropped.includes('temperature')?{}:{temperature:kind==='world'?s.worldTemperature:kind==='test'?0:.2};
    let sampling=configuredSampling;
    // OpenAI 官方的推理模型（GPT-5/6 系列、o 系列）只接受默认采样，发温度等参数会直接 400。
    const officialReasoning=officialOpenAI&&/^(?:gpt-[56](?:[.\-]|$)|o\d)/i.test(model);
    let samplingWarning;
    if(rule){
      const policy=samplingRules[profile.id];
      const omitAll=policy.noSampling?.test(model)||policy.whenThinking&&rule.supported&&budgetEffort!=='off';
      const omitted=[];
      sampling={};
      for(const [key,,,,,label] of samplingFields){
        const value=configuredSampling[key];
        if(value==null||value==='')continue;
        if(omitAll||policy.blocked.includes(key)||isHelium(profile)&&['temperature','topP'].includes(key))omitted.push(label);
        else sampling[key]=value;
      }
      if(omitted.length&&isChat){
        samplingWarning='当前模型不支持这些采样参数，本次已省略：'+omitted.join('、')+'。';
        warnings.push(samplingWarning);
      }
    }else if(officialReasoning){
      const labels={temperature:'温度',topP:'Top P',frequencyPenalty:'频率惩罚',presencePenalty:'存在惩罚'};
      const omitted=Object.entries(labels).filter(([key])=>configuredSampling[key]!=null&&configuredSampling[key]!=='').map(([,label])=>label);
      if(omitted.length&&isChat)warnings.push('OpenAI 官方的推理模型只支持默认采样，本次已省略：'+omitted.join('、')+'。');
      sampling={};
    }
    const cardSampling=isChat&&s.useCardGenerationParams===true;
    const listed=cardSampling&&!isHelium(profile)&&flavor==='openrouter'&&modelsEndpoint(profile)===modelsEndpoint(profiles.openrouter)
      ?routerSampling(model):undefined;
    const allowed=listed??capability?.sampling;
    if(allowed){
      const labels=Object.fromEntries(samplingFields.map(([key,,,,,label])=>[key,label]));
      const omitted=Object.entries(labels).filter(([key])=>configuredSampling[key]!=null&&
        configuredSampling[key]!==''&&!allowed.includes(key)).map(([,label])=>label);
      if(omitted.length)warnings.push('这个 OpenRouter 模型未列出部分采样参数支持，本次已省略：'+omitted.join('、')+'。');
      sampling=Object.fromEntries(allowed.map(key=>[key,configuredSampling[key]]));
    }
    const dsThinking=flavor==='deepseek'&&effort!=='off';
    if(!dsThinking) {
      optionalNumber(payload,sampling,'temperature',warnings);
      optionalNumber(payload,sampling,'frequencyPenalty',warnings);
      optionalNumber(payload,sampling,'presencePenalty',warnings);
    } else if(['temperature','frequencyPenalty','presencePenalty'].some(k=>sampling[k]!=null&&sampling[k]!=='')) {
      warnings.push('DeepSeek 思考模式会忽略温度与频率/存在惩罚，本次未发送这些参数。');
    }
    if(isChat) {
      if(flavor==='deepseek') {
        const flash=/^deepseek-(?:flash|v4-flash(?:-vision-exp)?)$/.test(model);
        const pro=model==='deepseek-v4-pro';
        if(flash&&dsThinking) {
          optionalNumber(payload,s,'topP',warnings,Number.MIN_VALUE);
          if(payload.top_p!==undefined&&payload.top_p<.95) { payload.top_p=.95;warnings.push('DeepSeek Flash 思考模式的 Top P 最低有效值为 0.95，已按文档调整。'); }
        } else if(pro&&!dsThinking) optionalNumber(payload,s,'topP',warnings,Number.MIN_VALUE);
        else if(s.topP!==''&&s.topP!=null) warnings.push('这个 DeepSeek 模型/模式的 Top P 无效或未验证，本次未发送。');
        if((s.topK!==''&&s.topK!=null)||(s.repetitionPenalty!==''&&s.repetitionPenalty!=null)) warnings.push('DeepSeek 官方未核实 Top K / 重复惩罚支持，本次未发送。');
      } else {
        optionalNumber(payload,sampling,'topP',warnings);
        if(native)optionalNumber(payload,sampling,'topK',warnings);
        else if(flavor==='openrouter') {
          optionalNumber(payload,sampling,'topK',warnings);
          optionalNumber(payload,sampling,'repetitionPenalty',warnings);
          if(cardSampling)optionalNumber(payload,sampling,'minP',warnings);
        } else if(!rule&&((s.topK!==''&&s.topK!=null)||(s.repetitionPenalty!==''&&s.repetitionPenalty!=null))) {
          warnings.push('通用兼容接口不发送未核实的 Top K / 重复惩罚扩展。');
        }
      }
    }
    const claude=cardSampling&&/^(?:anthropic\/)?claude-(?:(?:opus|sonnet|haiku)-)?(\d+)(?:[.\-]|$)/i.exec(model);
    if(claude&&budgetEffort!=='off'){
      delete payload.temperature;delete payload.top_p;delete payload.top_k;
    }
    // A conflict only applies when both parameters survived the model's allowlist.
    if((prior?.mutuallyExclusive||flavor==='anthropic'||Number(claude?.[1])>=4)&&Object.hasOwn(payload,'temperature'))delete payload.top_p;
    if(o.webHelper===true&&profile.id==='openrouter')payload.tools=[
      {type:'openrouter:web_search',parameters:{engine:'exa',mode:'instant',max_uses:2,max_results:5,max_total_results:10}},
      {type:'openrouter:web_fetch',parameters:{engine:'exa',max_uses:2}}
    ];
    // Usage chunks are documented by both preset APIs. Unknown generic services may reject extensions.
    if(!native&&payload.stream&&(flavor!=='generic'||officialOpenAI)) payload.stream_options={include_usage:true};
    const sid=flavor==='openrouter'||officialOpenAI?plain(o.sessionId||(typeof root.mzSessionId==='function'?root.mzSessionId():'')||'').trim():'';
    if(sid&&flavor==='openrouter')payload.session_id=('mizuki-'+sid).slice(0,128);
    if(sid&&(officialOpenAI||model.startsWith('openai/')))payload.prompt_cache_key=root.MizukiCacheTransportV029.promptCacheKey(sid);
    if(flavor==='openrouter'){
      const transport=root.MizukiCacheTransportV029;
      const family=profile.id==='openrouter'?transport.cacheFamily(model):null;
      const prefs=routerOptionsV029(s).openRouterCache||{};
      const explicitGPT=family==='gpt'&&prefs.gpt===true;
      const longClaude=family==='claude'&&prefs.claude===true;
      let boundaries=null;
      if(explicitGPT||transport.explicitCapability(model)==='anthropic'){
        try{boundaries=root.cacheBoundariesV029?.(o.messages);}catch{}
      }
      const prefix=explicitGPT||longClaude?transport.stablePrefix(o.messages,boundaries):null;
      if(explicitGPT&&prefix.end>=0){
        payload.prompt_cache_options={mode:'explicit',ttl:'30m'};
        if(prefs.gptLong===true&&prefix.long>=0)payload.messages=transport.markGPT(payload.messages,prefix.long,'12h');
        if(prefs.gptLong!==true||prefix.end!==prefix.long)payload.messages=transport.markGPT(payload.messages,prefix.end);
      }
      if((explicitGPT&&prefix.end<0)||(longClaude&&prefix.long<0)||(explicitGPT&&prefs.gptLong===true&&prefix.long<0))warnings.push('本轮缺少可确认的稳定前缀，已跳过对应缓存写入标记。');
      if(/^google\//.test(model)&&!isHelium(profile)){
        const msgs=payload.messages.map(m=>({...m})),lastUser=msgs.map(m=>m.role).lastIndexOf('user');
        const mark=i=>{if(i>=0&&typeof msgs[i].content==='string'&&msgs[i].content)msgs[i].content=[{type:'text',text:msgs[i].content,cache_control:{type:'ephemeral'}}]};
        mark(msgs.findIndex(m=>m.role==='system'));
        let tail=-1;for(let i=0;i<lastUser;i++)if(msgs[i].role==='assistant')tail=i;mark(tail);
        payload.messages=msgs;
      }else if(root.MizukiCacheTransportV029.explicitCapability(model)==='anthropic'){
        payload.messages=root.MizukiCacheTransportV029.markAnthropic(o.messages,boundaries,{sessionId:sid,model,kind,longIndex:longClaude?prefix.long:-1,shortEnd:prefix?.end,afterSuccess:longClaude?o.cacheAfterSuccess:undefined,commit:o.cacheCommitV029===true});
      }
    }
    if(flavor==='openrouter'){const route=root.MizukiRouterTransportV029.preference(routerOptionsV029(s));if(route.error)throw new ApiError(0,route.error,'','configuration');if(route.mode!=='none')payload.provider={order:route.order,allow_fallbacks:route.mode!=='only'};
      if(model==='deepseek/deepseek-v3.2'&&route.mode==='only'&&route.order.every(slug=>slug.split('/')[0]==='deepseek'))
        throw new ApiError(0,'DeepSeek 官方已不提供 V3.2。请在服务商偏好中加入支持该模型的第三方服务商，或取消锁定。','','configuration');
      if(model==='google/gemini-4-argon'&&route.mode==='only'&&!route.order.includes('google-vertex'))
        warnings.push('当前锁定的服务商不含 Google Vertex，无法调用 Argon。请加入 google-vertex 或取消锁定。');
    }
    return {url,payload:native?nativePayload(o,payload,flavor,effort):payload,warnings,samplingWarning,budgetInfo:{base,reserve,total,reasoning:effort,flavor,applicationMax:APP_MAX_TOKENS,guaranteed:false}};
  }
  function contentText(value) {
    if(typeof value==='string') return value;
    if(Array.isArray(value)) return value.map(v=>typeof v==='string'?v:(v&&typeof v.text==='string'?v.text:'')).join('');
    return '';
  }
  function reasoningText(message) {
    if(typeof message.reasoning_content==='string'&&message.reasoning_content) return message.reasoning_content;
    if(typeof message.reasoning==='string'&&message.reasoning) return message.reasoning;
    if(!Array.isArray(message.reasoning_details)) return '';
    return message.reasoning_details.map(d=>{
      if(d&&d.type==='reasoning.text') return plain(d.text);
      if(d&&d.type==='reasoning.summary') return plain(d.summary);
      return ''; // Do not display encrypted reasoning data or guess unknown representations.
    }).join('');
  }
  function extractError(data,status,key) {
    const e=data&&data.error || data&&data.choices&&data.choices.find(c=>c.error)?.error;
    const statusCode=Number(e&&e.code)||status||0;
    const message=typeof e==='string'?e:plain(e&&e.message)||(status?'HTTP '+status:providerText('接口返回错误'));
    let detail;try{detail=JSON.stringify(data,null,2);}catch(_){detail=plain(data);}
    return new ApiError(statusCode,redact(message,key),redact(detail,key),redact(e?.metadata?.error_type||e?.code||e?.type,key));
  }
  function anthropicUsage(u){
    const valid=n=>Number.isSafeInteger(n)&&n>=0;
    const read=u.cache_read_input_tokens,write=u.cache_creation_input_tokens;
    return {
      prompt_tokens:valid(u.input_tokens)?u.input_tokens+(valid(read)?read:0)+(valid(write)?write:0):undefined,
      completion_tokens:u.output_tokens,prompt_cache_hit_tokens:read,cache_write_tokens:write
    };
  }
  // Normalize packets before the shared usage ledger, diagnostics and stream callbacks.
  function nativePacket(data,provider,streaming,event){
    if(!['anthropic','gemini'].includes(provider)||data.error)return data;
    const claude=provider==='anthropic',msg={};
    let native,finish,usage,model;
    if(claude){
      const type=data.type||event;
      const body=type==='message_start'?data.message:data;
      model=body.model;
      if(body.usage)usage=anthropicUsage(body.usage);
      const delta=body.delta;
      if(type==='content_block_delta'){
        if(delta.type==='text_delta')msg.content=delta.text;
        if(delta.type==='thinking_delta')msg.reasoning=delta.thinking;
      }else if(!streaming){
        if(!Array.isArray(body.content)&&!body.stop_reason)return data;
        msg.content=body.content?.filter(p=>p.type==='text');
        msg.reasoning=body.content?.filter(p=>p.type==='thinking').map(p=>p.thinking).join('');
      }
      native=delta?.stop_reason??body.stop_reason;
      if(native==='refusal'){
        msg.refusal=(delta?.stop_details??body.stop_details)?.explanation||'refusal';
        finish='content_filter';
      }else if(native)finish=native==='max_tokens'?'length':'stop';
    }else{
      const candidate=data.candidates?.[0],parts=candidate?.content?.parts||[];
      const blocked=data.promptFeedback?.blockReason;
      if(!candidate&&!blocked&&!streaming)return data;
      model=data.modelVersion;
      msg.content=parts.filter(p=>p.thought!==true);
      msg.reasoning=contentText(parts.filter(p=>p.thought===true));
      native=blocked?'prompt:'+blocked:candidate?.finishReason;
      if(blocked||['SAFETY','PROHIBITED_CONTENT','BLOCKLIST','RECITATION','SPII','IMAGE_SAFETY','IMAGE_PROHIBITED_CONTENT','IMAGE_RECITATION'].includes(native))finish='content_filter';
      else if(native)finish=native==='MAX_TOKENS'?'length':native==='STOP'?'stop':native;
      const u=data.usageMetadata;
      if(u)usage={prompt_tokens:u.promptTokenCount,prompt_cache_hit_tokens:u.cachedContentTokenCount,
        completion_tokens:u.candidatesTokenCount!=null||u.thoughtsTokenCount!=null?(u.candidatesTokenCount??0)+(u.thoughtsTokenCount??0):undefined,
        completion_tokens_details:{reasoning_tokens:u.thoughtsTokenCount},reasoning_tokens:u.thoughtsTokenCount};
    }
    return {provider,model,usage,choices:[{[streaming?'delta':'message']:msg,finish_reason:finish,native_finish_reason:native}]};
  }
  function abortError() {
    if(typeof DOMException!=='undefined') return new DOMException(providerText('已停止生成'),'AbortError');
    const error=new Error(providerText('已停止生成'));error.name='AbortError';return error;
  }
  const routerMetadataStatusV030=new Map(),samplingNotices=new Set();
  function appendReview(payload,provider,append,thinkingHead){
    if(thinkingHead){
      payload.messages.splice(-1,0,{role:'user',content:append});
      return payload;
    }
    if(provider!=='gemini'&&provider!=='anthropic')return {...payload,messages:[...payload.messages,{role:'user',content:append}]};
    const gemini=provider==='gemini',turns=gemini?payload.contents:payload.messages;
    turns.at(-1)[gemini?'parts':'content'].push(gemini?{text:append}:{type:'text',text:append});
    return payload;
  }
  const reviewCaptures=new WeakMap(), reviewReplays=new WeakMap();
  function captureReview(signal){
    let snapshot=null,used=false;
    const handle={
      seal(){reviewCaptures.delete(signal);},
      includes(text){return !!text&&snapshot?.messages.some(m=>contentText(m.content).includes(text));},
      async correct(options,append){
        if(!snapshot||used||signal.aborted||options.signal.aborted||typeof append!=='string'||!append.trim())throw abortError();
        const {payload,provider,budgetInfo}=snapshot;
        const thinkingHead=provider==='deepseek'&&payload.messages.at(-1)?.prefix===true;
        if(profileOf(options.profile).id!==provider||options.profile.model!==snapshot.model||endpoint(profileOf(options.profile),snapshot.stream,thinkingHead)!==snapshot.destination)throw abortError();
        used=true;
        reviewReplays.set(options.signal,{budgetInfo,url:snapshot.destination,payload:appendReview(payload,provider,append,thinkingHead)});
        try{return await request({...options,kind:'chat'});}
        finally{reviewReplays.delete(options.signal);}
      },
      close(){handle.seal();snapshot=null;}
    };
    reviewCaptures.set(signal,(config,provider,model,messages,stream)=>{
      snapshot={provider,model,messages,stream,destination:config.url,budgetInfo:{...config.budgetInfo},payload:JSON.parse(JSON.stringify(config.payload))};
    });
    return handle;
  }
  async function responseError(response,signal){
    let raw='';
    try{raw=await response.text()}catch(error){if(signal?.aborted)throw abortError();raw=error.message}
    try{return JSON.parse(raw)}catch{return {error:{message:raw||response.statusText}}}
  }
  async function request(options) {
    const o=options||{}, key=plain(o.key).trim();
    if(!key) throw new ApiError(401,providerText('还没有填写 API Key'),providerText('请打开设置，填写所选接口的 Key。'),'missing_key');
    if(/[^\x21-\x7e]/.test(key)) throw new ApiError(401,providerText('API Key 里混入了空格或其他字符'),providerText('请从服务商页面重新复制完整 Key，不要复制引号、中文说明或换行。'),'invalid_key');
    let commitPin;
    const replay=reviewReplays.get(o.signal),profile=profileOf(o.profile),provider=profile.id,model=plain(profile.model).trim();
    const config=replay||prepareRequest({...o,cacheCommitV029:true,cacheAfterSuccess:fn=>{commitPin=fn;}});
    if(o.kind==='chat')reviewCaptures.get(o.signal)?.(config,provider,model,o.messages,o.stream??o.settings?.streaming!==false);
    const label=value=>typeof value==='string'&&value.trim()&&!value.includes(key)&&redact(value,key)===value?value.trim().slice(0,200):'';
    if(officialIds.includes(provider)&&model.includes(key))
      throw new ApiError(0,providerText('请从模型 ID 中移除 Key。'),'','configuration');
    const metadata={provider,model:label(model)||'[已隐藏]'};
    // Workshop shows an explicit per-step request count before the user pays.
    const singleAttempt=o.kind==='expression'||o.kind==='workshop';
    if(!singleAttempt&&config.samplingWarning){
      const notice=JSON.stringify([provider,model,config.samplingWarning]);
      if(!samplingNotices.has(notice)){samplingNotices.add(notice);root.samplingNotice?.(displayWarning(config.samplingWarning));}
    }
    const webLookup=!!config.payload.tools;
    if(webLookup)metadata.webLookup=true;
    const markWebError=error=>{
      if(webLookup&&error.code!=='IMAGE_UNSUPPORTED'&&
       (error.status===0||[400,404,415,422].includes(error.status))&&
       /tools?|function.calling|requested parameters|工具/i.test(error.message+' '+error.detail))error.code='WEB_UNSUPPORTED';
      return root.MizukiRouterTransportV029.decorateFailure(error,config.budgetInfo.flavor==='openrouter'?config.payload.provider:null);
    };
    const publish=usage=>o.onUsage?.(usage,{...metadata});
    publish(null);
    let response,rejection,errorData;
    try {
      try{if(typeof root.cacheRequestObservedV029==='function')root.cacheRequestObservedV029(config,o);}catch{}
      const headers={'Content-Type':'application/json',...authHeaders(provider,key)};
      const metadataOrigin=config.budgetInfo.flavor==='openrouter'&&routerOptionsV029(o.settings).openRouterMetadataV029===true
        ?new URL(config.url).origin:'';
      let init={method:'POST',headers,body:JSON.stringify(config.payload),signal:o.signal,credentials:'omit',redirect:'error'};
      if(provider==='gemini')Object.assign(init,geminiReferrer);
      if(metadataOrigin&&routerMetadataStatusV030.get(metadataOrigin)!=='disabled'){
        const withMetadata={...init,headers:{...headers,'X-OpenRouter-Metadata':'enabled'}};
        try {
          response=await fetch(config.url,withMetadata);
          init=withMetadata;
          routerMetadataStatusV030.set(metadataOrigin,'available');
        } catch(error) {
          if(singleAttempt||routerMetadataStatusV030.has(metadataOrigin)||!(error instanceof TypeError)||error.name==='AbortError'||o.signal?.aborted)throw error;
          response=await fetch(config.url,init);
          if(!routerMetadataStatusV030.has(metadataOrigin))routerMetadataStatusV030.set(metadataOrigin,'disabled');
        }
      }else response=await fetch(config.url,init);
      if(!singleAttempt&&!config.deepSeekWeb&&[400,422].includes(response.status)){
        errorData=await responseError(response,o.signal);
        const parameters=provider==='gemini'?config.payload.generationConfig:config.payload;
        rejection=samplingRejection(errorData,parameters,provider==='gemini');
        if(rejection){
          for(const field of rejection.fields)delete parameters[field];
          if(o.kind==='chat')reviewCaptures.get(o.signal)?.(config,provider,model,o.messages,o.stream??o.settings?.streaming!==false);
          response=await fetch(config.url,{...init,body:JSON.stringify(config.payload)});
        }
      }else if(o.companion&&[502,503,504].includes(response.status)){
        response.body?.cancel();
        await new Promise((resolve,reject)=>{
          const stop=()=>{clearTimeout(timer);reject(abortError());};
          const timer=setTimeout(()=>{o.signal?.removeEventListener('abort',stop);resolve();},1500);
          if(o.signal?.aborted)stop();
          else o.signal?.addEventListener('abort',stop,{once:true});
        });
        response=await fetch(config.url,init);
      }
    } catch(error) {
      if(error.name==='AbortError'||o.signal?.aborted) throw abortError();
      if(provider==='openai'&&error.name==='TypeError')throw new ApiError(0,openaiCors,redact(error.message,key),'openai_cors');
      throw new ApiError(0,providerText('连不上接口服务器'),redact(error.message,key),'network');
    }
    if(config.deepSeekWeb){
      if(!response.ok)throw new ApiError(response.status,providerText('DeepSeek 联网查询失败'));
      const data=await response.json(),u=data?.usage||{};
      const usage=root.MizukiUsage.normalize(anthropicUsage(u));
      const count=u.server_tool_use?.web_search_requests;
      if(Number.isSafeInteger(count)&&count>=0)metadata.webSearchCount=count;
      if(Number.isFinite(u.cost)&&u.cost>=0)metadata.cost=u.cost;
      publish(usage);
      const blocks=Array.isArray(data?.content)?data.content:[];
      if(data?.stop_reason==='refusal'||data?.refusal||blocks.some(b=>b?.type==='refusal'))
        throw new ApiError(0,providerText('DeepSeek 拒绝了本次查询'),'','refusal');
      if(data?.error||!blocks.length)throw new ApiError(0,providerText('联网返回格式不兼容'),'','invalid_response');
      return {webBlocks:blocks,usage,webSearchCount:metadata.webSearchCount};
    }
    if(!response.ok) {
      const data=rejection||errorData===undefined?await responseError(response,o.signal):errorData;
      const failure=extractError(data,response.status,key);
      const hasImage=o.messages?.some(m=>Array.isArray(m.content)&&m.content.some(part=>part.type==='image_url'));
      if(response.status===400&&hasImage&&/images?|vision|图片/i.test(failure.message))failure.code='IMAGE_UNSUPPORTED';
      throw markWebError(failure);
    }
    const lastMessage=provider==='deepseek'&&config.payload.messages.at(-1);
    const thinkingHead=lastMessage?.prefix===true?lastMessage.reasoning_content:'';
    let rawReasoning='';
    const result={text:'',reasoning:'',finishReason:null,refusal:'',usage:null,model,...(officialIds.includes(provider)?{provider}:{})};
    function complete(){
      commitPin?.();
      if(rejection){
        const {flavor,reasoning}=config.budgetInfo;
        const id=rejectionKey(flavor,config.url,model,reasoning);
        const saved=redact(id,key)===id&&remember(id,rejection);
        const explanation=rejection.pair?providerText('温度与 Top P 不能同时使用'):providerText('当前模型不支持 {fields}',{fields:typeof tList==='function'?tList(rejection.fields):rejection.fields.join('、')});
        root.samplingNotice?.(providerText('{reason}，本次已自动去掉{field}{saved}。',{reason:explanation,field:rejection.pair?' top_p':'',saved:saved?providerText('并记住'):''}));
      }
      return result;
    }
    const update=()=>{
      // While an echoed head is still arriving, display it once even across SSE deltas.
      const partialHead=rawReasoning&&thinkingHead&&thinkingHead.startsWith(rawReasoning);
      if(typeof o.onUpdate==='function')o.onUpdate({text:result.text,reasoning:partialHead?thinkingHead:result.reasoning});
    };
    const consume=(packet,streaming,event)=>{
      const data=nativePacket(packet,provider,streaming,event);
      if(streaming&&provider==='anthropic'&&(data.type==='error'||event==='error')){
        const detail=extractError(data,0,key).detail;
        throw new ApiError(data.error?.type==='overloaded_error'?529:0,providerText('接口中途终止了回复'),detail,'interrupted');
      }
      const choice=Array.isArray(data.choices)?(data.choices.find(c=>c.index===0)||data.choices[0]):null;
      if(data.model){result.responseModel=label(data.model);result.model=result.responseModel||result.model;metadata.model=label(result.model)||'[已隐藏]';}
      if(data.provider)result.provider=label(data.provider);
      if(choice?.finish_reason!=null)result.finishReason=redact(choice.finish_reason,key);
      if(choice?.native_finish_reason!=null)result.nativeFinishReason=redact(choice.native_finish_reason,key);
      const refusal=choice?.delta?.refusal||choice?.message?.refusal;
      if(refusal)result.refusal=redact(result.refusal+(contentText(refusal)||plain(refusal)),key);
      const hasError=data.error||Array.isArray(data.choices)&&data.choices.some(c=>c.error);
      if(hasError||result.finishReason==='error'){
        const error=hasError?markWebError(extractError(data,0,key)):new ApiError(0,providerText('接口中途终止了回复'),redact(JSON.stringify(data),key),'provider_error');
        throw Object.assign(error,{finishReason:redact(result.finishReason,key),nativeFinishReason:redact(result.nativeFinishReason,key),provider:result.provider,responseModel:result.responseModel,refusal:redact(result.refusal,key)});
      }
      const thinking=data.usage?.completion_tokens_details?.reasoning_tokens;
      if(Number.isSafeInteger(thinking)&&thinking>=0)result.reasoningTokens=thinking;
      if(config.budgetInfo.flavor==='openrouter'){const upstream=root.MizukiRouterTransportV029.selectedProvider(data,label);if(upstream){metadata.upstreamProvider=upstream;result.upstreamProvider=upstream;}}
      if(typeof data.usage?.cost==='number'&&Number.isFinite(data.usage.cost)&&data.usage.cost>=0){result.cost=data.usage.cost;metadata.cost=result.cost}
      if(webLookup){
        const details=data.usage?.server_tool_use_details;
        const count=details?.web_search_requests;
        if(Number.isSafeInteger(count)&&count>=0){metadata.webSearchCount=count;result.webSearchCount=count;}
      }
      if(data.usage)result.usage=root.MizukiUsage.update(result.usage,data.usage);
      publish(result.usage);
      if(!streaming&&!Array.isArray(data.choices))throw new ApiError(0,providerText('接口返回格式不兼容'),redact(JSON.stringify(data),key),'invalid_response');
      if(!choice)return;
      const msg=(streaming?choice.delta:choice.message)||{};
      if(webLookup&&Array.isArray(msg.annotations)){
        const sources=result.webSources??=[];
        for(const entry of msg.annotations){
          if(entry?.type!=='url_citation')continue;
          const item=entry.url_citation||entry;
          if(typeof item.url!=='string'||item.url.length>4096||item.url.includes(key)||redact(item.url,key)!==item.url)continue;
          try{
            const link=new URL(item.url);
            if(!['http:','https:'].includes(link.protocol)||link.username||link.password||sources.some(s=>s.url===link.href))continue;
            sources.push({url:link.href,title:label(item.title)||link.hostname});
            if(sources.length>=100)break;
          }catch{}
        }
      }
      const text=contentText(msg.content), reasoning=reasoningText(msg);
      result.text=streaming?result.text+text:text;
      rawReasoning=streaming?rawReasoning+reasoning:reasoning;
      result.reasoning=thinkingHead&&rawReasoning&&!rawReasoning.startsWith(thinkingHead)?thinkingHead+rawReasoning:rawReasoning;
      if(webLookup&&result.finishReason==='tool_calls')throw new ApiError(400,providerText('当前接口未完成联网工具调用'),'','WEB_UNSUPPORTED');
      if(result.finishReason==='insufficient_system_resource'||result.finishReason==='aborted') {
        update();throw new ApiError(503,providerText('接口中途停止了生成'),providerText('结束原因：{reason}。已经收到的部分请保留，可稍后继续。',{reason:result.finishReason}),'interrupted');
      }
      // The caller decides how to suppress a content-filtered answer; do not destroy original data here.
      update();
    };
    try {
      const isSSE=(response.headers.get('content-type')||'').toLowerCase().includes('text/event-stream');
      if(!isSSE) {
        let data;try{data=await response.json();}catch(error){if(o.signal?.aborted)throw abortError();throw new ApiError(0,providerText('接口返回的内容不是有效 JSON'),redact(error.message,key),'invalid_response');}
        consume(data,false);
        return complete();
      }
      if(!response.body)throw new ApiError(0,providerText('接口没有返回可读取的内容'),providerText('流式正文为空。请稍后重试，或在高级设置中关闭流式输出。'),'invalid_response');
      const reader=response.body.getReader(), decoder=new TextDecoder();
      let buffer='', event='', eventLines=[], ended=false;
      function dispatch() {
        if(!eventLines.length)return;
        const dataText=eventLines.join('\n');eventLines=[];
        if(dataText.trim()==='[DONE]'){ended=true;return;}
        let data;try{data=JSON.parse(dataText);}catch(_){throw new ApiError(0,providerText('接口的流式数据格式不完整'),redact(dataText,key).slice(0,4000),'invalid_stream');}
        consume(data,true,event);
        if(provider==='anthropic'&&(data.type||event)==='message_stop')ended=true;
        event='';
      }
      function line(value) {
        if(value.endsWith('\r'))value=value.slice(0,-1);
        if(value===''){dispatch();return;}
        if(value.startsWith(':'))return;
        if(value.startsWith('event:'))event=value.slice(6).trim();
        if(value.startsWith('data:'))eventLines.push(value.slice(5).replace(/^ /,''));
      }
      try {
        while(!ended) {
          if(o.signal?.aborted)throw abortError();
          const chunk=await reader.read();
          buffer+=decoder.decode(chunk.value||new Uint8Array(),{stream:!chunk.done});
          let at;
          while(!ended&&(at=buffer.indexOf('\n'))!==-1) {line(buffer.slice(0,at));buffer=buffer.slice(at+1);}
          if(chunk.done){if(buffer)line(buffer);dispatch();break;}
        }
      } finally {try{await reader.cancel();}catch(_){}reader.releaseLock();}
      if(!ended&&(provider==='anthropic'||!result.finishReason)) throw new ApiError(0,providerText('连接在回复完成前断开了'),providerText('没有收到结束标记。已收到的文字可以保留，请使用“继续生成”。'),'incomplete_stream');
      return complete();
    } catch(error) {
      if(error.name==='AbortError'||o.signal?.aborted) throw abortError();
      if(error instanceof ApiError) {error.message=redact(error.message,key);error.detail=redact(error.detail,key);throw error;}
      throw new ApiError(0,providerText('读取回复时连接中断了'),redact(error.message,key),'network');
    }
  }
  function humanize(error,profile) {
    const p=profileOf(profile), e=error||{}, status=Number(e.status)||0;
    const raw=redact(e.detail||e.message||String(error)), text=plain(e.message)+' '+raw;
    let title=providerText('这次没有收到完整回复'), message=providerText('已保留现有聊天。请稍后重试；如果持续出现，打开设置检查接口和模型。'), actionLabel=providerText('打开设置'), actionUrl='';
    if(e.name==='AbortError'){title=providerText('已停止生成');message=providerText('已经收到的文字会保留，可以编辑或继续生成。');actionLabel='';}
    else if(e.code==='configuration'){title=providerText('接口设置还差一步');message=providerText('{message}。请打开设置，检查接口地址和模型 ID。',{message:plain(e.message)});}
    else if(e.code==='provider_pinned_unavailable'){title=providerText('指定的服务商暂时不可用');message=providerText('本次设置为“只用某家”，因此没有自动换服务商。可稍后重试，或在设置 → 高级设置 → 服务商偏好里改成“优先某家”。');}
    else if(e.code==='openai_cors'){title=providerText('无法直连 OpenAI');message=providerText('{reason}。请检查网络及浏览器的跨域提示。',{reason:openaiCors});}
    else if(e.code==='WEB_UNSUPPORTED'||e.code==='attachment_format'){title=providerText('当前接口不支持这项请求');message=e.message;}
    else if(p.id==='anthropic'&&status===401&&/CORS|ZDR/i.test(text)){title=providerText('组织设置不允许浏览器直连');message=providerText('请检查 Anthropic 组织的数据留存设置和网页直连权限。');}
    else if(p.id==='anthropic'&&status===529){title=e.code==='interrupted'?providerText('Claude 服务过载，回复中途断开了'):providerText('Claude 服务暂时过载');message=providerText('请稍后再试，已收到的文字会保留。');actionLabel='';}
    else if(status===403&&(p.id==='openai'&&e.code==='unsupported_country_region_territory'||
            p.id==='gemini'&&/FAILED_PRECONDITION|location is not supported/i.test(text))){
      title=providerText('当前地区不受支持');message=providerText('请查看服务商支持的国家和地区。');
    }
    else if(p.id==='openai'&&status===429&&/insufficient_quota|credit_balance_exhausted/.test(e.code)){
      title=providerText('OpenAI 可用额度已用完');message=providerText('请检查账户余额、用量上限和账单。');actionUrl=p.creditUrl;actionLabel=providerText('查看余额');
    }
    else if(p.id==='openai'&&status===429){title=providerText('OpenAI 请求已限流');message=providerText('请求太频繁，请稍后再试。');actionLabel='';}
    else if(p.id==='gemini'&&status===400&&/Input blocked:/i.test(text)){title=providerText('Gemini 拦截了输入内容');message=providerText('请检查本轮输入，展开详情查看拦截原因。');}
    else if(p.id==='gemini'&&status===403){title=providerText('Gemini 接口拒绝访问');message=providerText('请检查 Key、API 权限和 HTTP Referrer 网站来源限制。');}
    else if(p.id==='gemini'&&status===429){
      const daily=/per[ _-]?day|daily|RPD|free.?tier.{0,50}limit.?[:=]?\s*0/i.test(text);
      title=daily?providerText('Gemini 每日或免费额度已用完'):providerText('Gemini 请求限流或配额不足');
      message=daily?providerText('请检查 AI Studio 配额和计费状态。'):providerText('请稍后再试，并检查每分钟请求数、token 限制和每日额度。');
    }
    else if(status===401){title=providerText('API Key 没有通过验证');message=providerText('Key 可能填错、已失效，或不属于当前接口。请重新复制完整 Key，确认没有空格，再点“测试连接”。');actionLabel=p.keyUrl?providerText('去获取 Key'):providerText('打开设置');actionUrl=p.keyUrl;}
    else if(status===402||/insufficient[_\s-]*(?:balance|credits)|余额不足/i.test(text)){title=providerText('余额或本次可用额度不足');message=providerText('请检查所选接口账户的余额与 Key 限额；充值或调整额度后再试。');actionLabel=p.creditUrl?providerText('去充值'):providerText('查看服务商余额');actionUrl=p.creditUrl;}
    else if(status===429){title=providerText('请求太频繁或额度受限');message=providerText('请稍等一会儿再发；也可以检查服务商的并发、速率或每日额度。');actionLabel='';}
    else if(/model[_\s-]*(?:not[_\s-]*found|does[_\s-]*not[_\s-]*exist)|unknown model|invalid model|no endpoints found|model.*(?:not available|unavailable|not exist)|模型.*(?:不存在|下线)/i.test(text)||status===404){title=providerText('没有找到模型或接口路径');message=providerText('模型 ID 可能已下线，或接口地址填错了。请在设置 → 高级设置检查模型 ID 和地址，再测试连接。');}
    else if(status===403){title=providerText('这个请求暂时没有权限执行');message=providerText('可能是 Key 权限、账户限额或服务商的内容限制。请展开详细信息确认原因，再检查账户设置或调整场景。');}
    else if(status===400||status===422){title=providerText('接口不接受这组设置');message=providerText('请先恢复高级设置中的采样参数，确认模型支持所选推理档位；仍失败时展开详细信息检查具体字段。');}
    else if(status===408||status===504){title=providerText('接口等得太久，没有完成回复');message=providerText('已保留聊天。请稍后重试，或降低推理强度后再试。');actionLabel='';}
    else if(status===500||status===502||status===503){title=providerText('模型服务暂时没有完成请求');message=providerText('这通常是服务端繁忙或中断。已保留聊天，请稍后重试。');actionLabel='';}
    else if(e.code==='incomplete_stream'||e.code==='interrupted'){title=providerText('回复中途断开了');message=providerText('已经收到的文字会保留。请稍后点“继续生成”，或在高级设置中关闭流式输出再试。');actionLabel='';}
    else if(e.code==='network'||(!status&&/fetch|network|cors|failed to fetch|连不上/i.test(text))){title=providerText('连不上接口服务器');message=providerText('可能是网络、跨域（CORS）或接口地址的问题。请检查网络和设置中的地址；自定义服务需要允许此本地网页访问。');}
    else if(e.code==='invalid_response'||e.code==='invalid_stream'){title=providerText('接口返回的格式暂时无法读取');message=providerText('请检查是否选择了 Chat Completions 兼容接口，也可以在高级设置关闭流式输出后再试。');}
    return {title,message,actionLabel,actionUrl,detail:raw};
  }
  const modelsEndpoint=profile=>officialIds.includes(profile.id)?profiles[profile.id].baseUrl+'/models':endpoint(profile).replace(/\/chat\/completions$/i,'/models');
  root.MizukiAPI=Object.freeze({profiles,officialIds,officialReasoningFor,isHelium,authHeaders,geminiReferrer,openaiCors,modelsEndpoint,canToggleReasoning,buildRequest:previewRequest,request,captureReview,humanize,ApiError,redact,APP_MAX_TOKENS,
    generationFields,generationParams,modelListCacheKey,modelListTTL,modelContextLength,clearModelCache,routerReasoning,defaultThinkingHead});
})(typeof window!=='undefined'?window:globalThis);

