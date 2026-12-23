// 在冻结的设置片段之后、首次渲染之前更新预设。已保存的模型 ID 始终由原设置逻辑读取。
{
 for(const id of API.officialIds){
  const preset=API.profiles[id];
  MODEL_PRESETS[id]=preset.presets;
  AUX_DEFAULT[id]=preset.auxModel;
  for(const control of ['provider','worldProvider']){
   const option=document.createElement('option');
   option.value=id;option.textContent=preset.name;
   $(control).append(option);
  }
 }
 for(const [value,label] of [['xhigh','超高'],['max','最高']]){
  const option=document.createElement('option');
  option.value=value;option.textContent=label;option.hidden=true;
  $('reasoning').append(option);
 }
 const official=MODEL_PRESETS.deepseek.find(m=>m.id==='deepseek-flash');
 official.label='DeepSeek Flash（官方当前版本）';
 official.note='别名会自动指向官方最新 Flash。便宜、快，推荐。';
 const previous=MODEL_PRESETS.openrouter.find(m=>m.id==='deepseek/deepseek-v4.1-flash-1017');
 previous.label='DeepSeek V4.1 Flash 1017（旧版）';
 previous.note='旧版 Flash，仍可继续使用。';
 AUX_DEFAULT.openrouter=defaultSettings.profiles.openrouter.model;
 MODEL_PRESETS.openrouter.unshift({id:AUX_DEFAULT.openrouter,label:'DeepSeek V4.1 Flash 1214（默认）',note:'推荐使用，支持长上下文。'});
}

function autoAuxProfile(p){
 if(keyFor(API.profiles.deepseek))return {...state.settings.profiles.deepseek,model:AUX_DEFAULT.deepseek};
 return {...p,model:AUX_DEFAULT[p.id]};
}
const currentProviderAux=auxProfile;
auxProfile=function(){
 const p=profile();
 if(!API.officialIds.includes(p.id)||safe(state.settings.auxModel).trim())return currentProviderAux();
 const aux=autoAuxProfile(p);
 if(aux.id!==p.id)separateAuxProfiles.add(aux);
 return aux;
};
function trackerProfile(){
 const model=safe(state.settings.trackerModel).trim();
 return model?{...profile(),model}:auxProfile();
}
const renderProviderWorld=renderWorldModel;
renderWorldModel=function(){
 renderProviderWorld();
 const p=profile(),follow=$('worldProvider').value==='follow';
 const world=follow?p:state.settings.profiles[$('worldProvider').value];
 if(!API.officialIds.includes(world?.id))return;
 const tracker=$('trackerModel').value.trim(),aux=$('auxModel').value.trim();
 const effective=follow?(tracker||aux?{...p,model:tracker||aux}:autoAuxProfile(p)):
   {...world,model:$('worldModel').value.trim()||world.model};
 $('worldEffective').textContent='实际会使用：'+API.profiles[effective.id].name+' · '+effective.model;
};
const renderProviderAux=renderAuxModel;
renderAuxModel=function(){
 renderProviderAux();
 const p=profile();
 if(!API.officialIds.includes(p.id)||$('auxModel').value.trim())return;
 const aux=autoAuxProfile(p);
 $('auxEffective').textContent='实际会使用：'+API.profiles[aux.id].name+' · '+aux.model;
 if(!$('trackerModel').value.trim())$('trackerEffective').textContent=$('auxEffective').textContent;
};
function officialAuxNotice(){
 const p=profile();
 if(!API.officialIds.includes(p.id)||!keyFor(p)||keyFor(API.profiles.deepseek))return;
 const seen='sloth-aux-cost:'+p.id;
 if(localStorage.getItem(seen))return;
 const name=API.profiles[p.id].name;
 askChoice('请留意辅助模型费用','总结、追踪器、世界模型、记忆整理等辅助请求也会按 '+name+' 所用模型的价格计费。建议在辅助模型设置中选择这家价格较低的型号。',[['ok','知道了']]);
 localStorage.setItem(seen,'1');
}
const switchModelProvider=switchProvider;
switchProvider=async function(id){
 await switchModelProvider(id);
 if(profile().id===id)officialAuxNotice();
};
const {modelListCacheKey,modelListTTL}=API;
// 冻结设置片段负责通用提示和预算。模型列表缺失、过期或来自旧缓存时，能力未知。
stringFields.push('thinkingHead');
boolFields.push('thinkingHeadDisabled');
function updateThinkingHeadControls(){
 const official=profile().id==='deepseek',off=$('reasoning').value==='off';
 $('thinkingHeadSettings').hidden=!official||off;
 $('thinkingHeadDisabled').disabled=settingsBusy()||!official||off;
 $('thinkingHead').disabled=$('thinkingHeadDisabled').disabled||$('thinkingHeadDisabled').checked;
 $('thinkingHeadHint').textContent=official?'填在思考最前，仅DeepSeek官方有效；建议短中性词，避开「用户」与指令词。':'当前接口不支持预填思考开头，仅 DeepSeek 官方支持。';
}
const renderProviderBudget=renderBudget;
renderBudget=function(){
 renderProviderBudget();
 updateThinkingHeadControls();
 const p=profile(),model=safe(p.model).trim();
 for(const id of ['temperature','topP']){
  const label=$(id).closest('label');
  if(label)label.hidden=API.isHelium(p);
 }
 const direct=API.officialIds.includes(p.id);
 const capability=p.id==='openrouter'?API.routerReasoning(model):direct?API.officialReasoningFor(p):null;
 const control=$('reasoning'),hint=$('reasoningHint'),unsupported=capability?.supported===false;
 for(const option of control.options||[]){
  if(['xhigh','max'].includes(option.value))option.hidden=!capability?.levels?.[option.value];
  if(['medium','high'].includes(option.value))option.hidden=!!capability?.binary;
  if(option.value==='low')option.textContent=capability?.binary?'开启':'低';
 }
 if(capability?.binary&&['medium','high'].includes(control.value))control.value='low';
 if(['xhigh','max'].includes(control.value)&&!capability?.levels?.[control.value])control.value=capability?.binary?'low':'high';
 control.dataset.unsupported=String(unsupported);
 control.disabled=settingsBusy()||unsupported;
 $('reasoningOff').textContent=capability?.usesDefault?'按模型默认':'关闭';
 if(direct){
  hint.textContent=unsupported?'尚未核实此模型的思考档位，按模型默认运行。':
    control.value==='off'&&capability.usesDefault?'按模型默认运行，仍可能产生思考费用。':'可在此选择思考强度，档位越高可能越慢、越贵。';
 }else if(unsupported)hint.textContent='OpenRouter 的模型列表显示该模型不支持思考强度设置。';
 else if(capability?.binary)hint.textContent='此模型仅支持开启或关闭思考。';
 else if(capability?.usesDefault){
  const label=model==='google/gemini-4-neon'?'按模型默认（Neon 默认高）':'按模型默认';
  hint.textContent=control.value==='off'?label+'，仍可能产生思考费用。':'将发送所选的思考强度。';
 }
};
window.samplingNotice=message=>showToast(message);
// 同一接口的不同账户可能有不同目录。换 Key 就失效，不存 Key 或其指纹。
function invalidateModelList(p){
 try{
  const url=API.modelsEndpoint(p);
  if(url!==API.modelsEndpoint(API.profiles.openrouter))localStorage.removeItem(modelListCacheKey(url));
 }catch{}
}
function modelListRows(data,router,key,provider){
 const rows=[],seen=new Set();
 if(!Array.isArray(data))return rows;
 for(const item of data){
  const id=typeof item?.id==='string'?item.id.trim():'';
  // 只缓存展示字段、采样键和思考能力，不保留原始参数列表。
  if(!id||seen.has(id)||/[\u0000-\u001f\u007f]/.test(id)||(key&&id.includes(key)))continue;
  seen.add(id);
  const info=[];
  if(provider==='anthropic'||provider==='gemini'){
   const name=item.display_name??item.displayName;
   if(typeof name==='string'&&name)info.push(API.redact(name,key));
   const context=item.max_input_tokens??item.inputTokenLimit,output=item.max_tokens??item.outputTokenLimit;
   if(Number.isSafeInteger(context)&&context>0)info.push('上下文 '+context.toLocaleString('zh-CN'));
   if(Number.isSafeInteger(output)&&output>0)info.push('最大输出 '+output.toLocaleString('zh-CN'));
  }
  if(router){
   if(Number.isSafeInteger(item.context_length)&&item.context_length>0)info.push('上下文 '+item.context_length.toLocaleString('zh-CN'));
   for(const [field,label] of [['prompt','输入'],['completion','输出']]){
    const price=item.pricing?.[field];
    if((typeof price==='number'||typeof price==='string'&&price.trim())&&Number.isFinite(price*1e6)&&price>=0)
     info.push(label+' $'+Number((price*1e6).toPrecision(6))+'/百万 token');
   }
  }
  const row={id,detail:info.join(' · ')};
  if(router&&Array.isArray(item.supported_parameters)){
   row.supportsReasoning=item.supported_parameters.includes('reasoning');
   row.supported_parameters=API.generationFields.filter(([key,field])=>key!=='maxTokens'&&item.supported_parameters.includes(field)).map(([,field])=>field);
  }
  rows.push(row);
 }
 return rows;
}

async function getModelList(p,setupKey,refresh,signal){
 let url;
 try{url=API.modelsEndpoint(p)}catch{return {error:'请检查接口地址。地址里不能带账号、查询参数或 #。'}}
 const router=url===API.modelsEndpoint(API.profiles.openrouter);
 const key=router?'':(setupKey??keyFor(p));
 if(key){
  try{
   if(url.includes(key)||decodeURIComponent(url).includes(key))return {error:'请从接口地址中移除 Key。'};
  }catch{return {error:'请检查接口地址的编码。'}}
 }
 const cacheKey=modelListCacheKey(url);
 if(!refresh){
  try{
   const cached=JSON.parse(localStorage.getItem(cacheKey));
   const age=Date.now()-cached?.at;
   if(age>=0&&age<modelListTTL&&Array.isArray(cached.rows)&&cached.rows.length&&
      cached.rows.every(row=>typeof row?.id==='string'&&typeof row.detail==='string'))return {rows:cached.rows,cached:true};
  }catch{}
 }
 try{localStorage.removeItem(cacheKey)}catch{}
 const unsupported='接口不支持 /models 或地址有误，请检查服务商的接口文档。';
 try{
  const gemini=p.id==='gemini',items=[];
  const init={method:'GET',headers:key?API.authHeaders(p.id,key):{},credentials:'omit',redirect:'error',cache:'no-store',
   ...(gemini?API.geminiReferrer:{referrerPolicy:'no-referrer'}),signal};
  let page=url;
  while(page){
   const response=await fetch(page,init);
   if(response.status===404||response.status===405)return {error:unsupported};
   if(!response.ok&&API.officialIds.includes(p.id)){
    const body=await response.json().catch(()=>null);
    const error=new API.ApiError(response.status,'',API.redact(JSON.stringify(body),key),API.redact(body?.error?.code,key));
    const {title,message}=API.humanize(error,p);
    return {error:title+'。'+message};
   }
   if(response.status===401||response.status===403)return {error:'Key 无效或无权读取模型列表，请检查该服务商的 API Key。'};
   if(!response.ok)return {error:'暂时无法获取模型列表（HTTP '+response.status+'），请稍后刷新。'};
   const body=await response.json().catch(()=>null);
   if(!Array.isArray(gemini?body?.models:body?.data))return {error:unsupported};
   page='';
   if(gemini){
    for(const item of body.models)if(item?.supportedGenerationMethods?.includes('generateContent')&&typeof item.name==='string')
     items.push({...item,id:item.name.replace(/^models\//,'')});
    if(body.nextPageToken){
     if(key&&body.nextPageToken.includes(key))return {error:'模型列表分页标记无效。'};
     page=url+'?pageToken='+encodeURIComponent(body.nextPageToken);
    }
   }else items.push(...body.data);
  }
  const rows=modelListRows(items,router,key,p.id);
  if(!rows.length)return {error:'接口没有返回可用的模型 ID。'};
  try{localStorage.setItem(cacheKey,JSON.stringify({at:Date.now(),rows}))}catch{}
  return {rows};
 }catch(error){
  if(p.id==='openai'&&error.name==='TypeError')return {error:API.openaiCors};
  return {error:signal.aborted?'获取模型列表超时，请稍后刷新。':'浏览器直连失败，可能被服务商的跨域限制（CORS）拦截，也请检查网络和接口地址。'};
 }
}

function bindModelList(input){
 const button=document.createElement('button');
 button.type='button';button.className='model-list-open';button.textContent='从接口获取模型列表';
 button.setAttribute('aria-haspopup','dialog');
 input.after(button);
 const setup=input.id==='setupModel';
 // 引导页尚未保存地址。旧地址带出的 Key 不得发往新地址。
 let keyScope;
 const setupProfile=()=>({id:'custom',baseUrl:$('setupBase').value.trim()});
 if(setup){
  keyScope=secretId();
  $('setupKey').addEventListener('input',()=>{
   const p=setupProfile();
   keyScope=secretId(p);
   invalidateModelList(p);
  });
 }
 button.onclick=()=>{
  if(input.disabled||input.hidden)return;
  const p=setup?setupProfile():
   input.id==='worldModel'?state.settings.profiles[$('worldProvider').value]:profile();
  if(!p)return;
  const load=(refresh,signal)=>{
   if(setup&&$('setupKey').value&&keyScope!==secretId(p))return {error:'接口地址已变更，请重新填写这个地址的 Key。'};
   return getModelList(p,setup?$('setupKey').value.trim():undefined,refresh,signal);
  };
  showModelList(input,load);
 };
}

function showModelList(input,load){
 const dialog=wsEl(document.body,'dialog',null,'sheet model-list');
 dialog.setAttribute('aria-label','选择模型');
 const head=wsEl(dialog,'div',null,'dialog-head');
 wsEl(head,'h2','选择模型');
 const close=wsEl(head,'button','关闭');
 close.onclick=()=>dialog.close();
 const body=wsEl(dialog,'div',null,'dialog-body'),tools=wsEl(body,'div',null,'model-list-tools');
 const search=wsEl(tools,'input');search.type='search';search.placeholder='搜索模型 ID';search.autofocus=true;
 search.setAttribute('aria-label',search.placeholder);
 const refresh=wsEl(tools,'button','刷新');
 const status=wsEl(body,'p','','help');status.setAttribute('role','status');
 const results=wsEl(body,'div',null,'model-list-results');
 let rows=[],cached=false;
 function render(){
  const query=search.value.trim().toLowerCase();
  const matches=rows.filter(row=>row.id.toLowerCase().includes(query));
  status.textContent=(matches.length?'找到 '+matches.length+' 个模型':'没有匹配的模型')+(cached?' · 本机缓存（24 小时）':'');
  results.replaceChildren();results.scrollTop=0;
  for(const {id,detail} of matches){
   const choice=wsEl(results,'button',id);
   if(detail)wsEl(choice,'small',detail,'help');
   choice.onclick=()=>{
    if(input.maxLength>=0&&id.length>input.maxLength){status.textContent='该模型 ID 超过输入框的长度限制。';return}
    dialog.close();
    if(!input.isConnected||input.disabled)return;
    input.focus();input.value=id;
    for(const type of ['input','change'])input.dispatchEvent(new Event(type,{bubbles:true}));
   };
  }
 }
 const controller=new AbortController();
 dialog.onclose=()=>{controller.abort();dialog.remove();renderBudget()};
 async function update(force){
  refresh.disabled=true;rows=[];results.replaceChildren();status.textContent='正在获取模型列表…';
  const data=await load(force,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
  if(!dialog.open)return;
  refresh.disabled=false;
  if(data.error){status.textContent=data.error+' 关闭后仍可手动输入模型 ID。';return}
  rows=data.rows;cached=data.cached;render();
 }
 search.oninput=()=>{if(rows.length)render()};
 refresh.onclick=()=>update(true);
 dialog.showModal();
 update(false);
}
