function tavernMountHubV027(){
 const settings=$('wsSettingsPage'),advanced=$('advancedSettings')?.querySelector('.advanced-body');
 if(!settings||!advanced)return;
 let hub=$('tavernHubV027');
 if(!hub){
  hub=document.createElement('details');hub.id='tavernHubV027';hub.className='section tavern-hub-v027';
  wsEl(hub,'summary',t('酒馆插件与导入默认值'));settings.querySelector('h1')?.after(hub);
 }
 const legacy=$('tavernGlobalSettingsV025'),scripts=$('scriptGlobalV026');
 hub.replaceChildren(hub.firstElementChild);
 if(!document.querySelector('[data-tavern-global-link]')){
  wsButton(advanced,t('打开酒馆兼容'),tavernOpenHubV027).dataset.tavernGlobalLink='';
 }
 const tools=wsEl(hub,'div',null,'actions');
 wsButton(tools,t('一键安装兼容插件'),async()=>{
  if(await tavernInstallDefaultsV027())showToast(t('兼容插件已安装。'));
  else showToast(t('请下方点“从文件导入插件”，选择随附的插件包。'));
 },'primary');
 if(scripts)hub.append(scripts);
 if(legacy)hub.append(legacy);
 const defaults=wsEl(hub,'section',null,'section');
 wsEl(defaults,'h3',t('新导入卡的默认值'));
 const prefs=state.settings.tavernDefaultsV027||{};
 const mvu=tavernCheckV025(defaults,t('检测到 MVU 时启用变量'),prefs.mvu!==false);
 const panels=tavernCheckV025(defaults,t('显示卡片的 HTML 面板'),prefs.htmlPanels!==false);
 const save=()=>runUI(async()=>{state.settings.tavernDefaultsV027={mvu:mvu.checked,htmlPanels:panels.checked};await persistSettings();showToast(t('默认值已保存。'));});
 mvu.onchange=panels.onchange=save;
}
let tavernInstallDefaultsV027;
async function tavernPrepareRoleV027(c,dialog){
 const installed=await tavernInstallDefaultsV027();
 const latest=await roleWriteV027(c.id,role=>{
  ensureCardScriptRisks(role);
  if(role.mode!=='companion'&&TavernWorldbookV025.hasAdvancedRules(role.cardV2?.data?.character_book))role.tavern={...role.tavern,worldMode:'tavern'};
  if(installed)role.scriptPluginsV026=[...new Set([...(role.scriptPluginsV026||[]),...tavernPluginIdsV027])];
 });
 if(!latest)throw appError(t('找不到这张角色卡。'));await reloadCharacters();
 dialog.close();
 const hasScripts=MizukiPluginFormatV026.scripts(latest).length||MizukiPluginFormatV026.textFields(latest).some(MizukiPluginFormatV026.frontend);
 if(hasScripts){
  const hasTrust=typeof scriptSaveTrustV027==='function';
  const warning=hasTrust?t('若浏览器未通过增强隔离，将使用信任模式。{warning}',{warning:scriptTrustNoticeV027()}):t('脚本会先检查浏览器的增强隔离能力。');
  const report=latest.cardImportReport,summary=cardScriptRiskSummary(report.scriptRisks);
  const answer=await askChoice(t('允许运行这张卡的脚本吗？'),warning,[['cancel',t('取消')],['yes',t('允许运行')]],{
   help:summary,details:summary?()=>showCardImportReportV024(report,latest,true):null
  });
  if(answer.value==='yes'){
   if(hasTrust)await scriptSaveTrustV027(latest,true);
   await scriptSavePermissionV026(latest,{run:true});
  }
 }
 if(!installed)showToast(t('角色设置已应用。可在设置的“角色卡显示与插件”里导入插件包。'));
 else showToast(t('兼容插件和角色设置已准备好。'));
}
function tavernRenderRoleTabV027(parent,c){
 tavernRenderRoleV025(parent,c);
 for(const details of parent.querySelectorAll('.tavern-role,.script-role-settings-v026'))details.open=true;
}

function tavernWorldBookTitleV027(c){
 const v3=c.cardV2?.spec==='chara_card_v3'||/V3|CHARX|chara_card_v3/i.test(c.cardImportReport?.format||c.report?.format||'');
 return (v3?'V3':'V2')+' 角色卡内的世界书';
}


const tavernDefaultWorldBudgetV027=120000;
function scriptTrustNoticeV027(){return t('信任模式会在你的浏览器里运行这张卡的脚本。脚本读不到你的 API Key 和其他对话。恶意脚本可能把本段对话内容传出去，脚本出错也可能让页面卡住，需要刷新。请只对你信任的卡开启。');}
