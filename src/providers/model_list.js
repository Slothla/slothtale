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
 for(const [value,label] of [['xhigh',t('超高')],['max',t('最高')]]){
  const option=document.createElement('option');
  option.value=value;option.textContent=label;option.hidden=true;
  $('reasoning').append(option);
 }
 for(const preset of API.profiles.deepseek.presets){
  MODEL_PRESETS.deepseek.find(m=>m.id===preset.id).context_length=preset.context_length;
 }
 const official=MODEL_PRESETS.deepseek.find(m=>m.id==='deepseek-flash');
 official.label=t('DeepSeek Flash（官方当前版本）');
 official.note=t('别名会自动指向官方最新 Flash。便宜、快，推荐。');
 const previous=MODEL_PRESETS.openrouter.find(m=>m.id==='deepseek/deepseek-v4.1-flash-1017');
 previous.label=t('DeepSeek V4.1 Flash 1017（旧版）');
 previous.note=t('旧版 Flash，仍可继续使用。');
 AUX_DEFAULT.openrouter=defaultSettings.profiles.openrouter.model;
 MODEL_PRESETS.openrouter.unshift({id:AUX_DEFAULT.openrouter,label:t('DeepSeek V4.1 Flash 1214（默认）'),shortLabel:'DeepSeek V4.1 Flash 1214',note:t('推荐使用，支持长上下文。')});
}

function autoAuxProfile(p){
 if(keyFor(API.profiles.deepseek))return {...state.settings.profiles.deepseek,model:AUX_DEFAULT.deepseek};
 return {...p,model:AUX_DEFAULT[p.id]};
}
// 缺省沿用旧设置。旧追踪器只填了 ID 时，服务商是对话服务商。
stringFields.push('auxProvider','trackerProvider');
function auxProviderProfile(){
 return state.settings.profiles[state.settings.auxProvider]||profile();
}
function auxModelDefault(p){return AUX_DEFAULT[p.id]||p.model}
function trackerMode(s){
 return s.trackerProvider||(safe(s.trackerModel).trim()?'chat':'aux');
}
const currentProviderAux=auxProfile;
auxProfile=function(){
 const s=state.settings,p=auxProviderProfile(),model=safe(s.auxModel).trim();
 if(!s.auxProvider&&(model||!API.officialIds.includes(p.id)))return currentProviderAux();
 const aux=s.auxProvider?{...p,model:model||auxModelDefault(p)}:autoAuxProfile(p);
 if(aux.id!==profile().id)separateAuxProfiles.add(aux);
 return aux;
};
function trackerProfile(){
 const s=state.settings,model=safe(s.trackerModel).trim(),p=trackerBaseProfile();
 return model?{...p,model}:p;
}
function modelRoutes(){
 const s=state.settings,tracker=trackerProfile(),world=s.profiles[s.worldProvider];
 return {aux:auxProfile(),tracker,world:world?{...world,model:safe(s.worldModel).trim()||world.model}:tracker};
}
function trackerFailure(error,p){
 const message=API.redact(safe(error.message)||t('状态请求失败'),keyFor(p));
 const explanation=error.code==='missing_key'?t('没有填 Key'):
  error.status===404?t('HTTP 404，找不到模型或接口'):
  [401,403].includes(error.status)?t('Key 无效或无权使用该模型'):
  /model[_ -]?(not[_ -]?found|unavailable)|invalid[_ -]?model|model.*(does not exist|not supported)|模型.*(不存在|不可用|不支持)/i.test([error.code,message,error.detail].join(' '))?t('模型不存在或不可用'):'';
 return explanation?t('{provider} · {model}：{reason}。去设置改追踪器模型。',{provider:providerName(p.id),model:p.model,reason:explanation}):message;
}

function renderRouteProviders(){
 const s=state.settings;
 for(const [id,value,choices] of [
  ['auxProvider',s.auxProvider||'',[['',t('自动')]]],
  ['trackerProvider',trackerMode(s),[['aux',t('跟随辅助模型')],['chat',t('跟随对话模型')]]]
 ]){
  const sel=$(id);
  sel.replaceChildren();
  for(const [key,name] of choices)wsEl(sel,'option',name).value=key;
  for(const p of Object.values(s.profiles)){
   if(!keyFor(p)&&value!==p.id)continue;
   const option=wsEl(sel,'option',providerName(p.id));
   option.value=p.id;
   option.disabled=!keyFor(p);
  }
  sel.value=value;
 }
}
const renderRouteSettings=renderSettings;
renderSettings=function(){
 renderRouteProviders();
 renderRouteSettings();
 // 冻结片段会把缺省值写回控件。
 $('auxProvider').value=state.settings.auxProvider||'';
 $('trackerProvider').value=trackerMode(state.settings);
};
const routeLists=new Map(),routeWarnings=new Set();
function routeIssue(p,rows){
 const name=providerName(p.id);
 if(!keyFor(p))return t('{name} 没有填 Key',{name});
 if(!rows)return null;
 return rows.some(row=>row.id===p.model)?'':t('{name} 里没有这个模型',{name});
}
// 「实际会使用」跟着正在输入的值即时变化（和以前一样），检查和请求仍以已保存的设置为准。
function liveRoutes(){
 const saved=state.settings,v=id=>$(id)?.value;
 state.settings={...saved};
 for(const id of ['auxProvider','auxModel','trackerProvider','trackerModel','worldProvider','worldModel'])if(v(id)!==undefined)state.settings[id]=v(id);
 try{return modelRoutes()}finally{state.settings=saved}
}
function renderRoutes(){
 const routes=liveRoutes();
 for(const [role,p] of Object.entries(routes)){
  const entry=routeLists.get(secretId(p));
  const issue=routeIssue(p,entry?.rows);
  // 取不到模型列表时不显示任何提示，只在确实有问题时标出。
  const suffix=issue?' ⚠ '+issue:'';
  // 保留原来的费用提醒：辅助模型和聊天模型是同一个时，辅助请求按聊天模型计费。
  const same=role==='aux'&&p.id===profile().id&&p.model&&p.model===profile().model?t('（和聊天模型相同，费用按聊天模型算）'):'';
  $(role+'Effective').textContent=t('实际会使用：{provider} · {model}{same}{issue}',{provider:providerName(p.id),model:p.model||t('（未设置）'),same,issue:suffix});
 }
 const list=$('trackerPresets');
 if(list.dataset.provider!==routes.tracker.id){
  list.dataset.provider=routes.tracker.id;
  list.replaceChildren();
  for(const m of MODEL_PRESETS[routes.tracker.id]||[])wsEl(list,'option',m.label).value=m.id;
 }
 $('trackerModel').placeholder=t('留空使用 {model}',{model:trackerBaseProfile().model});
}
function trackerBaseProfile(){
 const mode=trackerMode(state.settings);
 return mode==='aux'?auxProfile():{...(state.settings.profiles[mode]||profile())};
}
const renderProviderWorld=renderWorldModel;
renderWorldModel=function(){renderProviderWorld();renderRoutes()};
const renderProviderAux=renderAuxModel;
renderAuxModel=function(){renderProviderAux();renderRoutes()};

// 只保留目录和正在进行的请求。自动检查不写入影响请求参数的持久能力缓存。
function loadRouteList(p,manual=false,signal){
 const id=secretId(p);
 if(!manual&&routeLists.has(id))return routeLists.get(id).promise;
 const entry={};
 routeLists.set(id,entry);
 entry.promise=getModelList(p,undefined,manual,signal||AbortSignal.timeout(15000),!manual).then(data=>{
  entry.rows=data.rows;
  entry.done=true;
  if(manual&&routeLists.get(id)===entry)renderRoutes();
  return data;
 });
 return entry.promise;
}
function newRouteWarnings(routes){
 const messages=[];
 for(const [role,p] of Object.entries(routes)){
  const issue=routeIssue(p,routeLists.get(secretId(p))?.rows);
  const key=JSON.stringify([secretId(p),p.model,issue]);
  // 和聊天同一家却没填 Key 时，聊天本身就会先提示，这里不再重复弹。
  if(!issue||routeWarnings.has(key)||!keyFor(p)&&p.id===profile().id)continue;
  routeWarnings.add(key);
  messages.push({role,text:t('{role}模型 {model} 用不了（{issue}）',{role:({aux:t('辅助'),tracker:t('追踪器'),world:t('世界')})[role],model:p.model,issue})});
 }
 return messages;
}
let routeRevision=0;
async function checkModelRoutes(switched=false){
 const revision=++routeRevision,routes=modelRoutes();
 renderRoutes();
 await Promise.all(Object.values(routes).filter(p=>keyFor(p)).map(p=>loadRouteList(p)));
 if(revision!==routeRevision)return;
 renderRoutes();
 if(!switched)return;
 const dialog=$('mzChoice');
 if(dialog.open)await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
 if(revision!==routeRevision)return;
 const warnings=newRouteWarnings(routes);
 if(!warnings.length)return;
 showActionToastV030(t('切到 {provider} 后，{warnings}。',{provider:providerName(profile().id),warnings:warnings.map(w=>w.text).join(slothLanguage==='en'?'; ':'；')}),[
  {label:t('去设置'),run:()=>wsGo('settings',warnings[0].role+'Provider')}
 ]);
}
function routeSelection(){
 const s=state.settings;
 return [s.auxProvider||'',s.auxModel,trackerMode(s),s.trackerModel,s.worldProvider,s.worldModel];
}
const readRouteSettings=readSettings;
readSettings=async function(){
 const before=profile().model,previous=routeSelection();
 await readRouteSettings();
 if($('provider').value!==profile().id)return;
 if(before!==profile().model||routeSelection().some((value,i)=>value!==previous[i])){
  renderAuxModel();renderWorldModel();refreshAuxCostHint();
  checkModelRoutes(before!==profile().model);
 }
};
function officialAuxNotice(){
 const p=profile();
 if(state.settings.auxProvider||!API.officialIds.includes(p.id)||!keyFor(p)||keyFor(API.profiles.deepseek))return;
 const seen='sloth-aux-cost:'+p.id;
 if(localStorage.getItem(seen))return;
 const name=API.profiles[p.id].name;
 askChoice(t('请留意辅助模型费用'),t("总结、追踪器、世界模型、记忆整理等辅助请求也会按 {name} 所用模型的价格计费。建议在辅助模型设置中选择这家价格较低的型号。",{name}),[['ok',t('知道了')]]);
 localStorage.setItem(seen,'1');
}
const switchModelProvider=switchProvider;
switchProvider=async function(id){
 await switchModelProvider(id);
 if(profile().id===id){officialAuxNotice();checkModelRoutes(true)}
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
 $('thinkingHeadHint').textContent=official?t('填在思考最前，仅DeepSeek官方有效；建议短中性词，避开「用户」与指令词。'):t('当前接口不支持预填思考开头，仅 DeepSeek 官方支持。');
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
  if(option.value==='low')option.textContent=capability?.binary?t('开启@@思考'):t('低');
 }
 if(capability?.binary&&['medium','high'].includes(control.value))control.value='low';
 if(['xhigh','max'].includes(control.value)&&!capability?.levels?.[control.value])control.value=capability?.binary?'low':'high';
 control.dataset.unsupported=String(unsupported);
 control.disabled=settingsBusy()||unsupported;
 $('reasoningOff').textContent=capability?.usesDefault?t('按模型默认'):t('关闭@@思考');
 if(direct){
  hint.textContent=unsupported?t('尚未核实此模型的思考档位，按模型默认运行。'):
    control.value==='off'&&capability.usesDefault?t('按模型默认运行，仍可能产生思考费用。'):t('可在此选择思考强度，档位越高可能越慢、越贵。');
 }else if(unsupported)hint.textContent=t('OpenRouter 的模型列表显示该模型不支持思考强度设置。');
 else if(capability?.binary)hint.textContent=t('此模型仅支持开启或关闭思考。');
 else if(capability?.usesDefault){
  const label=model==='google/gemini-4-neon'?t('按模型默认（Neon 默认高）'):t('按模型默认');
  hint.textContent=control.value==='off'?t('{label}，仍可能产生思考费用。',{label}):t('将发送所选的思考强度。');
 }
};
window.samplingNotice=message=>showToast(message);
// 同一接口的不同账户可能有不同目录。换 Key 就失效，不存 Key 或其指纹。
function invalidateModelList(p){
 routeLists.delete(secretId(p));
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
  const context=item.context_length??item.context_window??item.max_input_tokens??item.inputTokenLimit;
  if(Number.isSafeInteger(context)&&context>0)row.context_length=context;
  if(router&&Array.isArray(item.supported_parameters)){
   row.supportsReasoning=item.supported_parameters.includes('reasoning');
   row.supported_parameters=API.generationFields.filter(([key,field])=>key!=='maxTokens'&&item.supported_parameters.includes(field)).map(([,field])=>field);
  }
  rows.push(row);
 }
 return rows;
}

async function getModelList(p,setupKey,refresh,signal,checkOnly=false){
 let url;
 try{url=API.modelsEndpoint(p)}catch{return {error:t('请检查接口地址。地址里不能带账号、查询参数或 #。')}}
 const router=url===API.modelsEndpoint(API.profiles.openrouter);
 const key=router?'':(setupKey??keyFor(p));
 if(key){
  try{
   if(url.includes(key)||decodeURIComponent(url).includes(key))return {error:t('请从接口地址中移除 Key。')};
  }catch{return {error:t('请检查接口地址的编码。')}}
 }
 const cacheKey=modelListCacheKey(url);
 if(!refresh&&!checkOnly){
  try{
   const cached=JSON.parse(localStorage.getItem(cacheKey));
   const age=Date.now()-cached?.at;
   if(age>=0&&age<modelListTTL&&Array.isArray(cached.rows)&&cached.rows.length&&
      cached.rows.every(row=>typeof row?.id==='string'&&typeof row.detail==='string'))return {rows:cached.rows,cached:true};
  }catch{}
 }
 if(!checkOnly)try{localStorage.removeItem(cacheKey)}catch{}
 const unsupported=t('接口不支持 /models 或地址有误，请检查服务商的接口文档。');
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
   if(response.status===401||response.status===403)return {error:t('Key 无效或无权读取模型列表，请检查该服务商的 API Key。')};
   if(!response.ok)return {error:t('暂时无法获取模型列表（HTTP {status}），请稍后刷新。',{status:response.status})};
   const body=await response.json().catch(()=>null);
   if(!Array.isArray(gemini?body?.models:body?.data))return {error:unsupported};
   page='';
   if(gemini){
    for(const item of body.models)if(item?.supportedGenerationMethods?.includes('generateContent')&&typeof item.name==='string')
     items.push({...item,id:item.name.replace(/^models\//,'')});
    if(body.nextPageToken){
     if(key&&body.nextPageToken.includes(key))return {error:t('模型列表分页标记无效。')};
     page=url+'?pageToken='+encodeURIComponent(body.nextPageToken);
    }
   }else items.push(...body.data);
  }
  const rows=modelListRows(items,router,key,p.id);
  if(!rows.length)return {error:t('接口没有返回可用的模型 ID。')};
  if(!checkOnly)try{localStorage.setItem(cacheKey,JSON.stringify({at:Date.now(),rows}))}catch{}
  return {rows};
 }catch(error){
  if(p.id==='openai'&&error.name==='TypeError')return {error:API.openaiCors};
  return {error:signal.aborted?t('获取模型列表超时，请稍后刷新。'):t('浏览器直连失败，可能被服务商的跨域限制（CORS）拦截，也请检查网络和接口地址。')};
 }
}

function bindModelList(input){
 const button=document.createElement('button');
 button.type='button';button.className='model-list-open';button.textContent=t('从接口获取模型列表');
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
   input.id==='auxModel'||!input.id?auxProviderProfile():
   input.id==='trackerModel'?trackerProfile():
   input.id==='worldModel'?state.settings.profiles[$('worldProvider').value]:profile();
  if(!p)return;
  const load=(refresh,signal)=>{
   if(setup&&$('setupKey').value&&keyScope!==secretId(p))return {error:t('接口地址已变更，请重新填写这个地址的 Key。')};
   if(setup)return getModelList(p,$('setupKey').value.trim(),refresh,signal);
   if(['webHelperCustom','rerollModelId'].includes(input.id))return getModelList(p,undefined,refresh,signal);
   return loadRouteList(p,true,signal);
  };
  showModelList(input,load);
 };
}

// The 24-hour cache retains its original detail strings across language changes.
// Only format the numeric fields written by modelListRows, never the ID or free text.
function modelListDisplayDetail(detail){
 if(slothLanguage!=='en')return detail;
 return detail.split(' · ').map(part=>{
  const tokens=/^(上下文|最大输出) ([\d,]+)$/.exec(part);
  if(tokens){
   const count=fmtNumber(Number(tokens[2].replaceAll(',','')));
   return tokens[1]==='上下文'?t('上下文 {tokens}',{tokens:count}):t('最大输出 {tokens}',{tokens:count});
  }
  const rate=/^(输入|输出) \$([\d.e+-]+)\/百万 token$/.exec(part);
  return rate?t('{label} ${price}/百万 token',{label:rate[1]==='输入'?t('输入'):t('输出'),price:rate[2]}):part;
 }).join(' · ');
}
function showModelList(input,load){
 const dialog=wsEl(document.body,'dialog',null,'sheet model-list');
 dialog.setAttribute('aria-label',t('选择模型'));
 const head=wsEl(dialog,'div',null,'dialog-head');
 wsEl(head,'h2',t('选择模型'));
 const close=wsEl(head,'button',t('关闭'));
 close.onclick=()=>dialog.close();
 const body=wsEl(dialog,'div',null,'dialog-body'),tools=wsEl(body,'div',null,'model-list-tools');
 const search=wsEl(tools,'input');search.type='search';search.placeholder=t('搜索模型 ID');search.autofocus=true;
 search.setAttribute('aria-label',search.placeholder);
 const refresh=wsEl(tools,'button',t('刷新'));
 const status=wsEl(body,'p','','help');status.setAttribute('role','status');
 const results=wsEl(body,'div',null,'model-list-results');
 let rows=[],cached=false;
 function render(){
  const query=search.value.trim().toLowerCase();
  const matches=rows.filter(row=>row.id.toLowerCase().includes(query));
  status.textContent=(matches.length?t('找到 {count} 个模型',{count:fmtNumber(matches.length,{useGrouping:false})}):t('没有匹配的模型'))+(cached?t(' · 本机缓存（24 小时）'):'');
  results.replaceChildren();results.scrollTop=0;
  for(const {id,detail} of matches){
   const choice=wsEl(results,'button',id);
   if(detail)wsEl(choice,'small',modelListDisplayDetail(detail),'help');
   choice.onclick=()=>{
    if(input.maxLength>=0&&id.length>input.maxLength){status.textContent=t('该模型 ID 超过输入框的长度限制。');return}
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
  refresh.disabled=true;rows=[];results.replaceChildren();status.textContent=t('正在获取模型列表…');
  const data=await load(force,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
  if(!dialog.open)return;
  refresh.disabled=false;
  if(data.error){status.textContent=t('{error} 关闭后仍可手动输入模型 ID。',{error:data.error});return}
  rows=data.rows;cached=data.cached;render();
 }
 search.oninput=()=>{if(rows.length)render()};
 refresh.onclick=()=>update(true);
 dialog.showModal();
 update(false);
}
