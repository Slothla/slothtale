function modelRegionHintV0291(profile,model=profile?.model){
 const id=String(model||'').trim().toLowerCase();
 const recommendation=t('大陆用户推荐 DeepSeek、GLM、MiMo。');
 if(/^anthropic\/|^claude(?:[-_]|$)/.test(id))return t('Anthropic 官方不支持在中国大陆使用（包括通过 OpenRouter 等第三方渠道），在大陆使用可能导致账号被封。{recommendation}',{recommendation});
 if(/^(?:openai|google)\/|^(?:gpt(?:[-_.]|\d)|chatgpt|o[134](?:[-_]|$)|gemini(?:[-_.]|$)|gemma(?:[-_.]|$))/.test(id))return t('官方不支持中国大陆地区。{recommendation}',{recommendation});
 return '';
}
function showModelRegionV0291(parent,model,profile){
 if(!parent)return;
 let hint=parent.querySelector('[data-model-region-v0291]');
 if(!hint){hint=wsEl(parent,'p','','help model-region-v0291');hint.dataset.modelRegionV0291='';}
 const text=modelRegionHintV0291(profile,model);
 hint.hidden=!text;hint.textContent=text?'ⓘ '+text:'';
}
{
 const renderPresetV0291=renderModelPreset;
 renderModelPreset=function(...args){const result=renderPresetV0291.apply(this,args);showModelRegionV0291($('modelPresetHelp')?.parentElement,undefined,profile());return result;};
 document.addEventListener('input',event=>{if(event.target.id==='model')showModelRegionV0291($('modelPresetHelp')?.parentElement,event.target.value,profile());});
 const renderSetupV0291=renderSetup;
 renderSetup=function(...args){
  const result=renderSetupV0291.apply(this,args);
  if(setupStep===1&&$('setupModel'))bindModelList($('setupModel'));
  if(setupStep===1){const model=$('setupModel'),body=$('setupBody');if(model)model.addEventListener('input',()=>showModelRegionV0291(body,model.value,profile()));showModelRegionV0291(body,model?.value,profile());}
  return result;
 };
}
// P9-B14：引导第二步（填 Key 的那一页）。只包一层，不改原函数：
// - 自定义接口的地址、模型 ID 在这一页就地检查，不等到第三步；
// - 回去改地址时，刚刚在引导里亲手填的 Key 不清空（以前存下、自动带出来的 Key 仍按原规则清空并说明，避免把旧 Key 发给另一个服务）；
// - 这一页的提示都显示在引导里面，不再弹“这次没有完成”的通用错误框。
{
 let setupTypedKeyV030='';
 document.addEventListener('input',event=>{if(event.target?.id==='setupKey')setupTypedKeyV030=event.target.value});
 const setupAddressProblemV030=value=>{
  if(!value)return t('请填写接口地址，例如 https://你的接口/v1 。');
  let url;try{url=new URL(value)}catch{return t('接口地址要以 http:// 或 https:// 开头，例如 https://你的接口/v1 。')}
  if(!['https:','http:'].includes(url.protocol))return t('接口地址要以 http:// 或 https:// 开头，例如 https://你的接口/v1 。');
  if(url.username||url.password||url.hash||url.search)return t('地址里不要带账号、查询参数或 #；Key 填在下面的 Key 输入框里。');
  return '';
 };
 const setupNextV030=setupNext;
 setupNext=async function(...args){
  if(setupStep!==1){
   // P9-B8：点“开始聊天”收尾后，首页清单里的“连接模型”马上变成已完成，不用刷新页面。
   const finishing=setupStep===2&&setupPassed,result=await setupNextV030.apply(this,args);
   if(finishing&&!$('setupDialog').open&&wsReady&&wsPage==='chats')await wsRender();
   return result;
  }
  $('setupError').hidden=true;
  const custom=profile().id==='custom',key=$('setupKey');
  if(custom){
   const base=$('setupBase'),model=$('setupModel'),address=base.value.trim(),problem=setupAddressProblemV030(address);
   if(problem)throw fieldError(problem,base);
   if(!model.value.trim())throw fieldError(t('请填写模型 ID。服务商的文档或后台里能查到。'),model);
   // 地址变了，而输入框里是用户刚在引导里填的那个 Key：先把新地址记上，原函数就不会把它当成“别的服务的旧 Key”清掉。
   if(key.value.trim()&&key.value===setupTypedKeyV030&&'custom:'+address.replace(/\/+$/,'')!==secretId())profile().baseUrl=address;
  }
  if(!key.value.trim())throw fieldError(custom?t('请先粘贴 API Key。Key 要到你的接口服务商后台获取。'):t('请先粘贴 API Key。没有 Key 时，可以点下面的“去获取 API Key”。'),key);
  try{return await setupNextV030.apply(this,args)}
  catch(error){if(error?.code==='FIELD'||error?.name==='AbortError')throw error;appendError($('setupError'),error)}
 };
}
