/* v0.29 C. Progressive settings; routing applies only to OpenRouter requests. */
let routingFocusPendingV029=false;
// Some auxiliary callers intentionally omit the legacy sampling settings.
// Expose only this feature's preferences so their opt-out is still respected.
window.getRoutingSettingsV029=()=>({openRouterCache:state.settings.openRouterCache,openRouterMetadataV029:state.settings.openRouterMetadataV029,openRouterRoutingV029:state.settings.openRouterRoutingV029});
function renderRoutingSettingsV029(){
 const group=$('advancedSettings'),parent=group?.querySelector(':scope > .advanced-body')||group?.querySelector('.advanced-body');if(!parent)return;
 $('routingSettingsV029')?.remove();
 const section=wsEl(parent,'section',null,'section');section.id='routingSettingsV029';
 wsEl(section,'h3','服务商偏好');
 const configured=MizukiRouterTransportV029.preference(state.settings),saved=state.settings.openRouterRoutingV029||{};
 const metadata=tavernCheckV025(section,'显示 OpenRouter 实际服务商',state.settings.openRouterMetadataV029===true);metadata.id='routingMetadataV029';
 wsEl(section,'p','开启后，在每次回复的用量旁显示实际接单的服务商。平台没有返回时显示“未知”。仅对 OpenRouter 生效。','help');
 const prefs=state.settings.openRouterCache||{};
 const field=wsEl(section,'div');
 const gpt=tavernCheckV025(field,'GPT-5.6 / GPT-6 显式缓存稳定前缀',prefs.gpt===true);
 const longer=tavernCheckV025(field,'固定前缀申请 12 小时（Sol 需实测）',prefs.gptLong===true);
 const claude=tavernCheckV025(field,'Claude 固定前缀申请 1 小时',prefs.claude===true);
 wsEl(field,'p','首次写入费用较高。停顿后多次复用相同前缀才可能省钱，实际保留时间和命中情况取决于服务商。','help');
 const refreshCache=()=>{
  const family=state.settings.provider==='openrouter'&&MizukiCacheTransportV029.cacheFamily($('model').value);
  field.hidden=!family;gpt.parentElement.hidden=family!=='gpt';longer.parentElement.hidden=family!=='gpt'||!gpt.checked;claude.parentElement.hidden=family!=='claude';
 };
 gpt.onchange=refreshCache;refreshCache();
 if(!$('model').dataset.cacheListener){
  $('model').dataset.cacheListener='1';
  for(const id of ['model','modelPreset'])$(id).addEventListener('input',()=>queueMicrotask(()=>$('routingSettingsV029')?.refreshCache?.()));
  $('modelPreset').addEventListener('change',()=>queueMicrotask(()=>$('routingSettingsV029')?.refreshCache?.()));
 }
 section.refreshCache=refreshCache;
 const mode=tavernSelectV025(section,'服务商偏好',configured.mode,[['none','不指定'],['prefer','优先某家'],['only','只用某家']]);mode.id='routingModeV029';
 const providers=tavernFieldV025(section,'服务商标识（slug，多家用逗号分隔）',Array.isArray(saved.providers)?saved.providers.join(', '):saved.providers||'');providers.id='routingProvidersV029';providers.placeholder='deepinfra, parasail, venice';
 const list=wsEl(section,'datalist');list.id='routingProviderHintsV029';for(const name of ['deepinfra','parasail','venice','anthropic','google-vertex']){const option=wsEl(list,'option');option.value=name;}
 providers.setAttribute('list',list.id);
 const help=wsEl(section,'p','','help'),status=wsEl(section,'p','','help');status.setAttribute('role','status');status.id='routingSavedV029';
 const update=()=>{
  providers.closest('label').hidden=mode.value==='none';
  help.textContent=mode.value==='none'?'由平台安排服务商。':mode.value==='prefer'?'先尝试填写的服务商；不可用时允许平台换一家。':'只尝试填写的服务商；不可用时停止并报错。主模型和辅助模型都需要这些服务商支持。请填写 OpenRouter 模型页列出的服务商标识，可手动输入其他值。';
 };
 mode.onchange=update;update();
 wsButton(section,'保存服务商设置',async()=>{
  const next={mode:mode.value,providers:providers.value};
  const checked=MizukiRouterTransportV029.preference({openRouterRoutingV029:next});
  if(checked.error)throw appError(checked.error);
  state.settings.openRouterCache={gpt:gpt.checked,gptLong:longer.checked,claude:claude.checked};
  state.settings.openRouterMetadataV029=metadata.checked;
  state.settings.openRouterRoutingV029={mode:checked.mode,providers:checked.mode==='none'?providers.value.split(/[,，;；\n]+/).map(x=>x.trim()).filter(Boolean):checked.order};
  await persistSettings();status.textContent='已保存；从下一次 OpenRouter 请求开始生效。';
 },'primary');
 if(routingFocusPendingV029&&$('app')?.dataset.wsPage==='settings'){
  routingFocusPendingV029=false;group.open=true;section.scrollIntoView?.({block:'center'});mode.focus();
 }
}
const routingPreviousSettingsV029=renderSettings;
renderSettings=function(){const result=routingPreviousSettingsV029.apply(this,arguments);renderRoutingSettingsV029();return result;};
window.openRoutingSettingsV029=function(){routingFocusPendingV029=true;wsGo('settings');if($('app')?.dataset.wsPage==='settings')renderRoutingSettingsV029();};
const routingPreviousReplyUsageV029=renderReplyUsage;
renderReplyUsage=function(parent,message,label=''){
 const detail=routingPreviousReplyUsageV029(parent,message,label),rows=Usage.recordsFor(message).filter(row=>row.kind==='chat'||!row.kind);
 const known=[...new Set(rows.map(row=>row.upstreamProvider).filter(Boolean))];
 if(known.length||rows.some(row=>row.provider==='openrouter')){
  const summary=detail.querySelector('summary');if(summary){
   const caption=known.length?known.join(' → '):'未知';
   const tag=wsEl(summary,'span',' · 服务商：'+caption,'routing-provider-v029');tag.dataset.provider=known.at(-1)||'';
  }
 }
 return detail;
};


