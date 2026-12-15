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
  const KEYS=['prompt_tokens','completion_tokens','prompt_cache_hit_tokens','prompt_cache_miss_tokens','cache_write_tokens'];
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
    'day-draft','librarian','archive','cross-chat','review','review-fix'];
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
      for(const key of ['prompt_cache_hit_tokens','prompt_cache_miss_tokens','cache_write_tokens'])if(own(u,key))out[key]=(out[key]||0)+u[key];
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
  const fmt=n=>Number(n).toLocaleString('en-US');
  function format(usage){
    const u=stats(usage),n=u.request_count||0,parts=[];
    const input=own(u,'prompt_tokens')?`${u.prompt_reported_count<n?'已知':''}输入 ${fmt(u.prompt_tokens)} tokens`:'输入用量未返回';
    let cache='接口未返回缓存数据';const rate=ratio(u);
    if(u.cache_reported_count===n&&n>0&&own(u,'prompt_cache_hit_tokens'))cache=`缓存命中 ${fmt(u.prompt_cache_hit_tokens)}`+(rate===null?'':` · ${Math.round(rate*100)}%`)+(own(u,'prompt_cache_miss_tokens')?` · 未命中 ${fmt(u.prompt_cache_miss_tokens)}`:'');
    else if((u.cache_reported_count||0)>0)cache=`部分接口未返回缓存数据；${u.cache_reported_count}/${n} 次有数据，已知命中 ${fmt(u.prompt_cache_hit_tokens||0)}`;
    if(own(u,'cache_write_tokens')){
      const read=own(u,'prompt_cache_hit_tokens')?'缓存读取 '+fmt(u.prompt_cache_hit_tokens):'缓存读取未返回';
      cache=read+' · 已报告写入 '+fmt(u.cache_write_tokens)+(rate===null?'':' · 命中率 '+Math.round(rate*100)+'%');
    }
    parts.push(`${input}（${cache}）`);
    parts.push(own(u,'completion_tokens')?`${u.completion_reported_count<n?'已知':''}输出 ${fmt(u.completion_tokens)}`:'输出用量未返回');
    return parts.join(' · ')+(n>1?`（合计 ${n} 次请求）`:'');
  }
  function recent(messages,limit=20){
    const last=(Array.isArray(messages)?messages:[]).filter(m=>m?.role==='assistant'&&m.kind!=='greeting').slice(-Math.max(1,Math.floor(limit)||20));
    const rates=last.map(m=>ratio(m.usage??recordsFor(m).filter(r=>r.kind==='chat'||!r.kind))).filter(v=>v!==null);
    const caption=`这段对话最近 ${Math.min(limit,last.length)} 次回复的平均缓存命中率：`;
    if(!last.length)return '这段对话最近 20 次回复的平均缓存命中率：尚无回复。';
    if(!rates.length)return caption+'接口未返回可计算的缓存数据。';
    return caption+`${Math.round(rates.reduce((a,b)=>a+b,0)/rates.length*100)}%（${rates.length}/${last.length} 次有完整数据；按每条回复命中率平均）`;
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
  const long=options.longIndex??-1;
  const shortEnd=latest?latest.index-1:options.shortEnd;
  const selected=long<0?candidates:[long,...candidates.filter(i=>i>long&&i<=shortEnd)];
  const indices=[...new Set(selected.filter(index=>index>=0&&index<messages.length&&canMark(messages[index])))];
  // With all five points available, keep the long, scene and two history points.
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
  return {mode,order,error:invalid?'请填写有效的服务商标识（slug），多家用逗号分隔，最多 16 家；这里不填写 API Key。':''};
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
  error.message='指定的服务商暂时无法完成请求';
  error.detail=String(error.detail||text)+'\n当前只用：'+provider.order.join('、')+'。可在服务商偏好里改成“优先某家”，允许平台尝试其他服务商。';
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
  const profiles = Object.freeze({
    deepseek: Object.freeze({id:'deepseek', name:'DeepSeek 官方', baseUrl:'https://api.deepseek.com', model:'deepseek-flash', keyUrl:'https://platform.deepseek.com/api_keys', creditUrl:'https://platform.deepseek.com/top_up'}),
    openrouter: Object.freeze({id:'openrouter', name:'OpenRouter', baseUrl:'https://openrouter.ai/api/v1', model:'deepseek/deepseek-v4.1-flash-1214', keyUrl:'https://openrouter.ai/keys', creditUrl:'https://openrouter.ai/settings/credits'}),
    custom: Object.freeze({id:'custom', name:'自定义接口', baseUrl:'', model:'', keyUrl:'', creditUrl:''})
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
      super(plain(message)||'接口没有完成请求');
      this.name='ApiError'; this.status=Number(status)||0;
      this.detail=plain(detail)||this.message; this.code=code||'';
    }
  }
  function flavorOf(profile) {
    if(profile.id==='deepseek'||profile.id==='openrouter') return profile.id;
    return ['deepseek','openrouter'].includes(profile.apiFlavor)?profile.apiFlavor:'generic';
  }
  function profileOf(value) {
    const p = typeof value==='string'?{id:value}:(value||{});
    const base = profiles[p.id]||profiles.custom;
    return Object.assign({},base,p);
  }
  function endpoint(profile) {
    let url;
    try { url=new URL(plain(profile.baseUrl).trim()); }
    catch(_) { throw new ApiError(0,'接口地址还没填好','请填写完整的 http:// 或 https:// 接口地址。','configuration'); }
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.hash||url.search) {
      throw new ApiError(0,'接口地址格式不支持','仅支持 http:// 或 https:// 地址；请把 Key 填到单独的 Key 输入框，地址中不要带账号、查询参数或 #。','configuration');
    }
/*@if:site*/    if(typeof document!=='undefined' && document.querySelector?.('meta[name="mizuki-site"]') && url.origin===location.origin) throw new ApiError(0,'模型地址不能指向小站','请填写模型服务商的地址。','configuration');
/*@endif*/    let path=url.pathname.replace(/\/+$/,'');
    if(!/\/chat\/completions$/i.test(path)) path+='/chat/completions';
    url.pathname=path;
    return url.href;
  }
  function optionalNumber(payload,settings,key,field,min,max,integer,warnings) {
    const raw=settings[key];
    if(raw==null||raw===''||(typeof raw==='string'&&!raw.trim())) return;
    const n=Number(raw);
    if(!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isInteger(n))) {
      warnings.push(key+' 超出已核对范围，本次未发送。'); return;
    }
    payload[field]=n;
  }
  const vettedOpenRouterModels=new Map(Object.entries({"google/gemini-4-hydrogen": {"defaultEffort": "medium", "sampling": ["temperature", "topP"]}, "google/gemini-4-carbon": {"defaultEffort": "medium", "sampling": ["temperature", "topP"]}, "google/gemini-4-neon": {"defaultEffort": "medium", "sampling": ["temperature", "topP"]}, "openai/gpt-5.6-sol": {"defaultEffort": null, "sampling": []}, "openai/gpt-6.2-sol": {"defaultEffort": "medium", "sampling": []}, "anthropic/claude-opus-5.5": {"defaultEffort": "high", "sampling": [], "explicitCache": "anthropic"}, "anthropic/claude-sonnet-5.5": {"defaultEffort": "high", "sampling": [], "explicitCache": "anthropic"}, "anthropic/claude-sonnet-4.6": {"defaultEffort": "high", "sampling": [], "explicitCache": "anthropic"}}));
  function routerOptionsV029(settings){let inherited={};try{if(typeof root.getRoutingSettingsV029==='function')inherited=root.getRoutingSettingsV029()||{};}catch{}return {...inherited,...(settings||{})};}
  const forcedRouterReasoning=model=>/^(?:z-ai\/glm-5\.3|google\/gemini-4-argon)/.test(model);
  function canToggleReasoning(profile){
    const model=plain(profile.model).trim(),flavor=flavorOf(profile);
    const deepSeekToggle=id=>/^deepseek-(?:flash|v4(?:\.\d+)?-(?:flash|pro)(?:-[\w-]+)?)$/.test(id);
    if(flavor==='deepseek')return deepSeekToggle(model);
    if(flavor!=='openrouter'||forcedRouterReasoning(model))return false;
    const known=vettedOpenRouterModels.get(model);
    if(known)return !known.defaultEffort;
    return model==='xiaomi/mimo-v2.6-pro'||(model.startsWith('deepseek/')&&deepSeekToggle(model.slice(9)));
  }
  function buildRequest(options) {
    const o=options||{}, profile=profileOf(o.profile), s=o.settings||{}, warnings=[];
    const flavor=flavorOf(profile), kind=o.kind||'chat', isChat=kind==='chat';
    const effort=isChat&&['low','medium','high'].includes(s.reasoning)?s.reasoning:'off';
    const model=plain(profile.model).trim();
    if(!model) throw new ApiError(0,'还没有选择模型','请在设置中填写服务商提供的模型 ID。','configuration');
    if(!Array.isArray(o.messages)||!o.messages.length) throw new ApiError(0,'没有可发送的内容','请先输入一条消息。','configuration');
    if(kind==='web-helper'&&o.webHelper===true&&profile.id==='deepseek'){
      const tools=[{type:'deepseek_web_search',name:'deepseek_web_search'}];
      if(o.readUrl)tools.push({type:'deepseek_read_url',name:'deepseek_read_url'});
      const payload={model:profiles.deepseek.model,system:o.messages[0].content,messages:o.messages.slice(1),
        stream:false,max_tokens:o.maxTokens,thinking:{type:'disabled'},tools};
      return {url:profiles.deepseek.baseUrl+'/anthropic/v1/messages',payload,warnings,budgetInfo:{flavor},deepSeekWeb:true};
    }
    let requested=Number(o.maxTokens??s.maxTokens??4096);
    if(!Number.isFinite(requested)||requested<1) requested=4096;
    let base=Math.max(16,Math.min(APP_MAX_TOKENS,Math.round(requested)));
    if(requested>APP_MAX_TOKENS) warnings.push('本包单次生成预算上限为 65536 token，已限制到此值。');
    let total=base, reserve=0;
    // 已保存的 Argon 请求会转给 Carbon，仍沿用保守的推理设置。
    const forcedReasoning=flavor==='openrouter'&&forcedRouterReasoning(model);
    const capability=profile.id==='openrouter'?vettedOpenRouterModels.get(model):null;
    const providerDefault=effort==='off'&&capability?.defaultEffort;
    const budgetEffort=effort!=='off'?effort:providerDefault||(forcedReasoning?'low':'off');
    if(budgetEffort!=='off'&&flavor==='openrouter') {
      const share={low:.8,medium:.5,high:.2}[budgetEffort];
      const minimum={low:2048,medium:4096,high:8192}[budgetEffort];
      total=Math.max(base+minimum,Math.ceil(base/share));
    } else if(effort!=='off'&&flavor==='deepseek') {
      total=base+({low:4096,medium:8192,high:16384}[effort]);
    }
    if(total>APP_MAX_TOKENS) {total=APP_MAX_TOKENS;warnings.push('推理余量已达到本包 65536 token 上限；仍可能需要手动继续生成。');}
    reserve=total-base;
    // OpenAI 官方接口的新模型拒收 max_tokens，只认 max_completion_tokens；其他服务保持原字段。
    let officialOpenAI=false;try{officialOpenAI=flavor==='generic'&&new URL(plain(profile.baseUrl).trim()).hostname==='api.openai.com';}catch(_){}
    const payload={model,messages:o.messages,stream:o.stream===undefined?(isChat?s.streaming!==false:false):!!o.stream,[officialOpenAI?'max_completion_tokens':'max_tokens']:total};
    if(flavor==='deepseek') {
      payload.thinking={type:effort==='off'?'disabled':'enabled'};
      if(effort!=='off') {
        payload.reasoning_effort=effort==='low'?'low':'high';
        if(effort==='medium') warnings.push('DeepSeek 官方将“中”映射为 high，与“高”使用相同推理档位。');
      }
    } else if(flavor==='openrouter') {
      if(providerDefault){
        const label={medium:'中',high:'高'}[providerDefault];
        warnings.push('这个模型必须使用推理，已省略关闭参数，按平台默认“'+label+'”预留输出余量。');
      }else payload.reasoning=effort==='off'?(forcedReasoning?{effort:'low'}:{enabled:false}):{effort};
      if(forcedReasoning&&effort==='off') warnings.push('这个模型的推理不能关闭，本次按“低”推理发送，并预留了输出余量。');
      if(isChat) warnings.push('OpenRouter 的推理开关和档位取决于所选模型；强制推理模型可能不能关闭。');
    } else {
      warnings.push('通用兼容模式不发送推理开关，实际行为由服务商决定；如需控制，请按该服务文档选择兼容协议。');
    }
    const configuredSampling=isChat?s:{temperature:kind==='world'?s.worldTemperature:kind==='test'?0:.2};
    let sampling=configuredSampling;
    // OpenAI 官方的推理模型（GPT-5/6 系列、o 系列）只接受默认采样，发温度等参数会直接 400。
    const officialReasoning=officialOpenAI&&/^(?:gpt-[56](?:[.\-]|$)|o\d)/i.test(model);
    if(officialReasoning){
      const labels={temperature:'温度',topP:'Top P',frequencyPenalty:'频率惩罚',presencePenalty:'存在惩罚'};
      const omitted=Object.entries(labels).filter(([key])=>configuredSampling[key]!=null&&configuredSampling[key]!=='').map(([,label])=>label);
      if(omitted.length&&isChat)warnings.push('OpenAI 官方的推理模型只支持默认采样，本次已省略：'+omitted.join('、')+'。');
      sampling={};
    }
    if(capability){
      const labels={temperature:'温度',topP:'Top P',topK:'Top K',frequencyPenalty:'频率惩罚',
        presencePenalty:'存在惩罚',repetitionPenalty:'重复惩罚'};
      const omitted=Object.entries(labels).filter(([key])=>configuredSampling[key]!=null&&
        configuredSampling[key]!==''&&!capability.sampling.includes(key)).map(([,label])=>label);
      if(omitted.length)warnings.push('这个 OpenRouter 模型未列出部分采样参数支持，本次已省略：'+omitted.join('、')+'。');
      sampling=Object.fromEntries(capability.sampling.map(key=>[key,configuredSampling[key]]));
    }
    const dsThinking=flavor==='deepseek'&&effort!=='off';
    if(!dsThinking) {
      optionalNumber(payload,sampling,'temperature','temperature',0,2,false,warnings);
      optionalNumber(payload,sampling,'frequencyPenalty','frequency_penalty',-2,2,false,warnings);
      optionalNumber(payload,sampling,'presencePenalty','presence_penalty',-2,2,false,warnings);
    } else if(['temperature','frequencyPenalty','presencePenalty'].some(k=>sampling[k]!=null&&sampling[k]!=='')) {
      warnings.push('DeepSeek 思考模式会忽略温度与频率/存在惩罚，本次未发送这些参数。');
    }
    if(isChat) {
      if(flavor==='deepseek') {
        const flash=/^deepseek-(?:flash|v4-flash(?:-vision-exp)?)$/.test(model);
        const pro=model==='deepseek-v4-pro';
        if(flash&&dsThinking) {
          optionalNumber(payload,s,'topP','top_p',Number.MIN_VALUE,1,false,warnings);
          if(payload.top_p!==undefined&&payload.top_p<.95) { payload.top_p=.95;warnings.push('DeepSeek Flash 思考模式的 Top P 最低有效值为 0.95，已按文档调整。'); }
        } else if(pro&&!dsThinking) optionalNumber(payload,s,'topP','top_p',Number.MIN_VALUE,1,false,warnings);
        else if(s.topP!==''&&s.topP!=null) warnings.push('这个 DeepSeek 模型/模式的 Top P 无效或未验证，本次未发送。');
        if((s.topK!==''&&s.topK!=null)||(s.repetitionPenalty!==''&&s.repetitionPenalty!=null)) warnings.push('DeepSeek 官方未核实 Top K / 重复惩罚支持，本次未发送。');
      } else {
        optionalNumber(payload,sampling,'topP','top_p',0,1,false,warnings);
        if(flavor==='openrouter') {
          optionalNumber(payload,sampling,'topK','top_k',0,2147483647,true,warnings);
          optionalNumber(payload,sampling,'repetitionPenalty','repetition_penalty',0,2,false,warnings);
        } else if((s.topK!==''&&s.topK!=null)||(s.repetitionPenalty!==''&&s.repetitionPenalty!=null)) {
          warnings.push('通用兼容接口不发送未核实的 Top K / 重复惩罚扩展。');
        }
      }
    }
    if(o.webHelper===true&&profile.id==='openrouter')payload.tools=[
      {type:'openrouter:web_search',parameters:{engine:'exa',mode:'instant',max_uses:2,max_results:5,max_total_results:10}},
      {type:'openrouter:web_fetch',parameters:{engine:'exa',max_uses:2}}
    ];
    // Usage chunks are documented by both preset APIs. Unknown generic services may reject extensions.
    if(payload.stream&&(flavor!=='generic'||officialOpenAI)) payload.stream_options={include_usage:true};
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
      if(/^google\//.test(model)){
        const msgs=payload.messages.map(m=>({...m})),lastUser=msgs.map(m=>m.role).lastIndexOf('user');
        const mark=i=>{if(i>=0&&typeof msgs[i].content==='string'&&msgs[i].content)msgs[i].content=[{type:'text',text:msgs[i].content,cache_control:{type:'ephemeral'}}]};
        mark(msgs.findIndex(m=>m.role==='system'));
        let tail=-1;for(let i=0;i<lastUser;i++)if(msgs[i].role==='assistant')tail=i;mark(tail);
        payload.messages=msgs;
      }else if(root.MizukiCacheTransportV029.explicitCapability(model)==='anthropic'){
        payload.messages=root.MizukiCacheTransportV029.markAnthropic(o.messages,boundaries,{sessionId:sid,model,kind,longIndex:longClaude?prefix.long:-1,shortEnd:prefix?.end,afterSuccess:longClaude?o.cacheAfterSuccess:undefined,commit:o.cacheCommitV029===true});
      }
    }
    if(flavor==='openrouter'){const route=root.MizukiRouterTransportV029.preference(routerOptionsV029(s));if(route.error)throw new ApiError(0,route.error,'','configuration');if(route.mode!=='none')payload.provider={order:route.order,allow_fallbacks:route.mode!=='only'};}
    return {url:endpoint(profile),payload,warnings,budgetInfo:{base,reserve,total,reasoning:effort,flavor,applicationMax:APP_MAX_TOKENS,guaranteed:false}};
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
    const message=typeof e==='string'?e:plain(e&&e.message)||(status?'HTTP '+status:'接口返回错误');
    let detail;try{detail=JSON.stringify(data,null,2);}catch(_){detail=plain(data);}
    return new ApiError(statusCode,redact(message,key),redact(detail,key),plain(e&&e.metadata&&e.metadata.error_type));
  }
  function abortError() {
    if(typeof DOMException!=='undefined') return new DOMException('已停止生成','AbortError');
    const error=new Error('已停止生成');error.name='AbortError';return error;
  }
  const routerMetadataStatusV030=new Map();
  const reviewCaptures=new WeakMap(), reviewReplays=new WeakMap();
  function captureReview(signal){
    let snapshot=null,used=false;
    const handle={
      seal(){reviewCaptures.delete(signal);},
      includes(text){return !!text&&snapshot?.payload.messages.some(m=>contentText(m.content).includes(text));},
      async correct(options,append){
        if(!snapshot||used||signal.aborted||options.signal.aborted||typeof append!=='string'||!append.trim())throw abortError();
        const {payload,provider,budgetInfo}=snapshot;
        if(profileOf(options.profile).id!==provider||options.profile.model!==payload.model||endpoint(profileOf(options.profile))!==snapshot.destination)throw abortError();
        used=true;
        reviewReplays.set(options.signal,{budgetInfo,payload:{...payload,messages:[...payload.messages,{role:'user',content:append}]}});
        try{return await request({...options,kind:'chat'});}
        finally{reviewReplays.delete(options.signal);}
      },
      close(){handle.seal();snapshot=null;}
    };
    reviewCaptures.set(signal,(config,provider)=>{
      snapshot={provider,destination:config.url,budgetInfo:{...config.budgetInfo},payload:JSON.parse(JSON.stringify(config.payload))};
    });
    return handle;
  }
  async function request(options) {
    const o=options||{}, key=plain(o.key).trim();
    if(!key) throw new ApiError(401,'还没有填写 API Key','请打开设置，填写所选接口的 Key。','missing_key');
    if(/[^\x21-\x7e]/.test(key)) throw new ApiError(401,'API Key 里混入了空格或其他字符','请从服务商页面重新复制完整 Key，不要复制引号、中文说明或换行。','invalid_key');
    let commitPin;
    const replay=reviewReplays.get(o.signal),provider=profileOf(o.profile).id;
    const config=replay?{...replay,url:endpoint(profileOf(o.profile))}:buildRequest({...o,cacheCommitV029:true,cacheAfterSuccess:fn=>{commitPin=fn;}});
    if(o.kind==='chat')reviewCaptures.get(o.signal)?.(config,provider);
    const label=value=>typeof value==='string'&&value.trim()&&!value.includes(key)&&redact(value,key)===value?value.trim().slice(0,200):'';
    const metadata={provider,model:label(config.payload.model)||'[已隐藏]'};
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
    let response;
    try {
      try{if(typeof root.cacheRequestObservedV029==='function')root.cacheRequestObservedV029(config,o);}catch{}
      const headers={'Content-Type':'application/json','Authorization':'Bearer '+key};
      const metadataOrigin=config.budgetInfo.flavor==='openrouter'&&routerOptionsV029(o.settings).openRouterMetadataV029===true
        ?new URL(config.url).origin:'';
      const init={method:'POST',headers,body:JSON.stringify(config.payload),signal:o.signal,credentials:'omit',redirect:'error'};
      if(metadataOrigin&&routerMetadataStatusV030.get(metadataOrigin)!=='disabled'){
        try {
          response=await fetch(config.url,{...init,headers:{...headers,'X-OpenRouter-Metadata':'enabled'}});
          routerMetadataStatusV030.set(metadataOrigin,'available');
        } catch(error) {
          if(routerMetadataStatusV030.has(metadataOrigin)||!(error instanceof TypeError)||error.name==='AbortError'||o.signal?.aborted)throw error;
          response=await fetch(config.url,init);
          if(!routerMetadataStatusV030.has(metadataOrigin))routerMetadataStatusV030.set(metadataOrigin,'disabled');
        }
      }else response=await fetch(config.url,init);
    } catch(error) {
      if(error.name==='AbortError'||o.signal?.aborted) throw abortError();
      throw new ApiError(0,'连不上接口服务器',redact(error.message,key),'network');
    }
    if(config.deepSeekWeb){
      if(!response.ok)throw new ApiError(response.status,'DeepSeek 联网查询失败');
      const data=await response.json(),u=data?.usage||{};
      const valid=n=>Number.isSafeInteger(n)&&n>=0;
      const read=u.cache_read_input_tokens,write=u.cache_creation_input_tokens;
      const usage=root.MizukiUsage.normalize({
        prompt_tokens:valid(u.input_tokens)?u.input_tokens+(valid(read)?read:0)+(valid(write)?write:0):undefined,
        completion_tokens:u.output_tokens,prompt_cache_hit_tokens:read,cache_write_tokens:write
      });
      const count=u.server_tool_use?.web_search_requests;
      if(valid(count))metadata.webSearchCount=count;
      if(Number.isFinite(u.cost)&&u.cost>=0)metadata.cost=u.cost;
      publish(usage);
      const blocks=Array.isArray(data?.content)?data.content:[];
      if(data?.stop_reason==='refusal'||data?.refusal||blocks.some(b=>b?.type==='refusal'))
        throw new ApiError(0,'DeepSeek 拒绝了本次查询','','refusal');
      if(data?.error||!blocks.length)throw new ApiError(0,'联网返回格式不兼容','','invalid_response');
      return {webBlocks:blocks,usage,webSearchCount:metadata.webSearchCount};
    }
    if(!response.ok) {
      let raw='';try{raw=await response.text();}catch(error){if(o.signal?.aborted)throw abortError();raw=error.message;}
      let data;try{data=JSON.parse(raw);}catch(_){data={error:{message:raw||response.statusText}};}
      const failure=extractError(data,response.status,key);
      const hasImage=o.messages?.some(m=>Array.isArray(m.content)&&m.content.some(part=>part.type==='image_url'));
      if(response.status===400&&hasImage&&/images?|vision|图片/i.test(failure.message))failure.code='IMAGE_UNSUPPORTED';
      throw markWebError(failure);
    }
    const result={text:'',reasoning:'',finishReason:null,refusal:'',usage:null,model:config.payload.model};
    const update=()=>{if(typeof o.onUpdate==='function')o.onUpdate({text:result.text,reasoning:result.reasoning});};
    const consume=(data,streaming)=>{
      if(data.error||Array.isArray(data.choices)&&data.choices.some(c=>c.error)) throw markWebError(extractError(data,0,key));
      if(typeof data.model==='string'){result.model=label(data.model)||result.model;metadata.model=label(result.model)||'[已隐藏]';}
      if(config.budgetInfo.flavor==='openrouter'){const upstream=root.MizukiRouterTransportV029.selectedProvider(data,label);if(upstream){metadata.upstreamProvider=upstream;result.upstreamProvider=upstream;}}
      if(typeof data.usage?.cost==='number'&&Number.isFinite(data.usage.cost)&&data.usage.cost>=0){result.cost=data.usage.cost;metadata.cost=result.cost}
      if(webLookup){
        const details=data.usage?.server_tool_use_details;
        const count=details?.web_search_requests;
        if(Number.isSafeInteger(count)&&count>=0){metadata.webSearchCount=count;result.webSearchCount=count;}
      }
      if(data.usage)result.usage=root.MizukiUsage.update(result.usage,data.usage);
      publish(result.usage);
      const choice=Array.isArray(data.choices)?(data.choices.find(c=>c.index===0)||data.choices[0]):null;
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
      if(streaming){result.text+=text;result.reasoning+=reasoning;}else{result.text=text;result.reasoning=reasoning;}
      if(msg.refusal) result.refusal+=contentText(msg.refusal)||plain(msg.refusal);
      if(choice.finish_reason!=null) result.finishReason=plain(choice.finish_reason);
      if(webLookup&&result.finishReason==='tool_calls')throw new ApiError(400,'当前接口未完成联网工具调用','','WEB_UNSUPPORTED');
      if(result.finishReason==='error') throw new ApiError(0,'接口中途终止了回复',redact(JSON.stringify(data),key),'provider_error');
      if(result.finishReason==='insufficient_system_resource'||result.finishReason==='aborted') {
        update();throw new ApiError(503,'接口中途停止了生成','结束原因：'+result.finishReason+'。已经收到的部分请保留，可稍后继续。','interrupted');
      }
      // The caller decides how to suppress a content-filtered answer; do not destroy original data here.
      update();
    };
    try {
      const isSSE=(response.headers.get('content-type')||'').toLowerCase().includes('text/event-stream');
      if(!isSSE) {
        let data;try{data=await response.json();}catch(error){if(o.signal?.aborted)throw abortError();throw new ApiError(0,'接口返回的内容不是有效 JSON',redact(error.message,key),'invalid_response');}
        consume(data,false);
        if(!Array.isArray(data.choices))throw new ApiError(0,'接口返回格式不兼容',redact(JSON.stringify(data),key),'invalid_response');
        commitPin?.();return result;
      }
      if(!response.body)throw new ApiError(0,'接口没有返回可读取的内容','流式正文为空。请稍后重试，或在高级设置中关闭流式输出。','invalid_response');
      const reader=response.body.getReader(), decoder=new TextDecoder();
      let buffer='', eventLines=[], ended=false;
      function dispatch() {
        if(!eventLines.length)return;
        const dataText=eventLines.join('\n');eventLines=[];
        if(dataText.trim()==='[DONE]'){ended=true;return;}
        let data;try{data=JSON.parse(dataText);}catch(_){throw new ApiError(0,'接口的流式数据格式不完整',redact(dataText.slice(0,4000),key),'invalid_stream');}
        consume(data,true);
      }
      function line(value) {
        if(value.endsWith('\r'))value=value.slice(0,-1);
        if(value===''){dispatch();return;}
        if(value.startsWith(':'))return;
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
      if(!ended&&!result.finishReason) throw new ApiError(0,'连接在回复完成前断开了','没有收到结束标记。已收到的文字可以保留，请使用“继续生成”。','incomplete_stream');
      commitPin?.();return result;
    } catch(error) {
      if(error.name==='AbortError'||o.signal?.aborted) throw abortError();
      if(error instanceof ApiError) {error.message=redact(error.message,key);error.detail=redact(error.detail,key);throw error;}
      throw new ApiError(0,'读取回复时连接中断了',redact(error.message,key),'network');
    }
  }
  function humanize(error,profile) {
    const p=profileOf(profile), e=error||{}, status=Number(e.status)||0;
    const raw=redact(e.detail||e.message||String(error)), text=plain(e.message)+' '+raw;
    let title='这次没有收到完整回复', message='已保留现有聊天。请稍后重试；如果持续出现，打开设置检查接口和模型。', actionLabel='打开设置', actionUrl='';
    if(e.name==='AbortError'){title='已停止生成';message='已经收到的文字会保留，可以编辑或继续生成。';actionLabel='';}
    else if(e.code==='configuration'){title='接口设置还差一步';message=plain(e.message)+'。请打开设置，检查接口地址和模型 ID。';}
    else if(e.code==='provider_pinned_unavailable'){title='指定的服务商暂时不可用';message='本次设置为“只用某家”，因此没有自动换服务商。可稍后重试，或在设置 → 高级设置 → 服务商偏好里改成“优先某家”。';}
    else if(status===401){title='API Key 没有通过验证';message='Key 可能填错、已失效，或不属于当前接口。请重新复制完整 Key，确认没有空格，再点“测试连接”。';actionLabel=p.keyUrl?'去获取 Key':'打开设置';actionUrl=p.keyUrl;}
    else if(status===402||/insufficient[_\s-]*(?:balance|credits)|余额不足/i.test(text)){title='余额或本次可用额度不足';message='请检查所选接口账户的余额与 Key 限额；充值或调整额度后再试。';actionLabel=p.creditUrl?'去充值':'查看服务商余额';actionUrl=p.creditUrl;}
    else if(status===429){title='请求太频繁或额度受限';message='请稍等一会儿再发；也可以检查服务商的并发、速率或每日额度。';actionLabel='';}
    else if(/model[_\s-]*(?:not[_\s-]*found|does[_\s-]*not[_\s-]*exist)|unknown model|invalid model|no endpoints found|model.*(?:not available|unavailable|not exist)|模型.*(?:不存在|下线)/i.test(text)||status===404){title='没有找到模型或接口路径';message='模型 ID 可能已下线，或接口地址填错了。请在设置 → 高级设置检查模型 ID 和地址，再测试连接。';}
    else if(status===403){title='这个请求暂时没有权限执行';message='可能是 Key 权限、账户限额或服务商的内容限制。请展开详细信息确认原因，再检查账户设置或调整场景。';}
    else if(status===400||status===422){title='接口不接受这组设置';message='请先恢复高级设置中的采样参数，确认模型支持所选推理档位；仍失败时展开详细信息检查具体字段。';}
    else if(status===408||status===504){title='接口等得太久，没有完成回复';message='已保留聊天。请稍后重试，或降低推理强度后再试。';actionLabel='';}
    else if(status===500||status===502||status===503){title='模型服务暂时没有完成请求';message='这通常是服务端繁忙或中断。已保留聊天，请稍后重试。';actionLabel='';}
    else if(e.code==='incomplete_stream'||e.code==='interrupted'){title='回复中途断开了';message='已经收到的文字会保留。请稍后点“继续生成”，或在高级设置中关闭流式输出再试。';actionLabel='';}
    else if(e.code==='network'||(!status&&/fetch|network|cors|failed to fetch|连不上/i.test(text))){title='连不上接口服务器';message='可能是网络、跨域（CORS）或接口地址的问题。请检查网络和设置中的地址；自定义服务需要允许此本地网页访问。';}
    else if(e.code==='invalid_response'||e.code==='invalid_stream'){title='接口返回的格式暂时无法读取';message='请检查是否选择了 Chat Completions 兼容接口，也可以在高级设置关闭流式输出后再试。';}
    return {title,message,actionLabel,actionUrl,detail:raw};
  }
  const modelsEndpoint=profile=>endpoint(profile).replace(/\/chat\/completions$/i,'/models');
  root.MizukiAPI=Object.freeze({profiles,modelsEndpoint,canToggleReasoning,buildRequest,request,captureReview,humanize,ApiError,redact,APP_MAX_TOKENS});
})(typeof window!=='undefined'?window:globalThis);

