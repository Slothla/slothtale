// 在冻结的设置片段之后、首次渲染之前更新预设。已保存的模型 ID 始终由原设置逻辑读取。
{
 const official=MODEL_PRESETS.deepseek.find(m=>m.id==='deepseek-flash');
 official.label='DeepSeek Flash（官方当前版本）';
 official.note='别名会自动指向官方最新 Flash。便宜、快，推荐。';
 const previous=MODEL_PRESETS.openrouter.find(m=>m.id==='deepseek/deepseek-v4.1-flash-1017');
 previous.label='DeepSeek V4.1 Flash 1017（旧版）';
 previous.note='旧版 Flash，仍可继续使用。';
 AUX_DEFAULT.openrouter=defaultSettings.profiles.openrouter.model;
 MODEL_PRESETS.openrouter.unshift({id:AUX_DEFAULT.openrouter,label:'DeepSeek V4.1 Flash 1214（默认）',note:'推荐使用，支持长上下文。'});
}

const MODEL_LIST_TTL_MS=24*60*60*1000;
const modelListCacheKey=url=>'sloth-model-list:'+url;
// 同一接口的不同账户可能有不同目录。换 Key 就失效，不存 Key 或其指纹。
function invalidateModelList(p){
 try{
  const url=API.modelsEndpoint(p);
  if(url!==API.modelsEndpoint(API.profiles.openrouter))localStorage.removeItem(modelListCacheKey(url));
 }catch{}
}
function modelListRows(data,router,key){
 const rows=[],seen=new Set();
 if(!Array.isArray(data))return rows;
 for(const item of data){
  const id=typeof item?.id==='string'?item.id.trim():'';
  // 只缓存展示用的白名单字段，忽略服务端回显的凭据、错误详情和能力声明。
  if(!id||seen.has(id)||/[\u0000-\u001f\u007f]/.test(id)||(key&&id.includes(key)))continue;
  seen.add(id);
  const info=[];
  if(router){
   if(Number.isSafeInteger(item.context_length)&&item.context_length>0)info.push('上下文 '+item.context_length.toLocaleString('zh-CN'));
   for(const [field,label] of [['prompt','输入'],['completion','输出']]){
    const price=item.pricing?.[field];
    if((typeof price==='number'||typeof price==='string'&&price.trim())&&Number.isFinite(price*1e6)&&price>=0)
     info.push(label+' $'+Number((price*1e6).toPrecision(6))+'/百万 token');
   }
  }
  rows.push({id,detail:info.join(' · ')});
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
   if(age>=0&&age<MODEL_LIST_TTL_MS&&Array.isArray(cached.rows)&&cached.rows.length&&
      cached.rows.every(row=>typeof row?.id==='string'&&typeof row.detail==='string'))return {rows:cached.rows,cached:true};
  }catch{}
 }
 try{localStorage.removeItem(cacheKey)}catch{}
 const unsupported='接口不支持 /models 或地址有误，请检查服务商的接口文档。';
 try{
  const response=await fetch(url,{method:'GET',headers:key?{Authorization:'Bearer '+key}:{},
   credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
  if(response.status===401||response.status===403)return {error:'Key 无效或无权读取模型列表，请检查该服务商的 API Key。'};
  if(response.status===404||response.status===405)return {error:unsupported};
  if(!response.ok)return {error:'暂时无法获取模型列表（HTTP '+response.status+'），请稍后刷新。'};
  const body=await response.json().catch(()=>null);
  if(!Array.isArray(body?.data))return {error:unsupported};
  const rows=modelListRows(body.data,router,key);
  if(!rows.length)return {error:'接口没有返回可用的模型 ID。'};
  try{localStorage.setItem(cacheKey,JSON.stringify({at:Date.now(),rows}))}catch{}
  return {rows};
 }catch{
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
 dialog.onclose=()=>{controller.abort();dialog.remove()};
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
