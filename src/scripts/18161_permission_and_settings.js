/* Permission UI, static fallbacks and opt-in plugin installation. */
function scriptAskV026(title,message,signal){
 return new Promise(resolve=>{
  if(signal?.aborted){resolve('deny');return;}
  const dialog=document.createElement('dialog');dialog.className='script-permission-dialog-v026';dialog.id='scriptPermissionDialogV026';
  wsEl(dialog,'h2',title);wsEl(dialog,'p',message);const actions=wsEl(dialog,'div',null,'actions');let done=false;
  const finish=value=>{if(done)return;done=true;signal?.removeEventListener('abort',abort);if(dialog.open)dialog.close();dialog.remove();resolve(value);};
  const abort=()=>finish('deny');signal?.addEventListener('abort',abort,{once:true});dialog.addEventListener('cancel',e=>{e.preventDefault();finish('deny');});
  for(const [text,value] of [[t('这次允许'),'once'],[t('以后都允许'),'always'],[t('不允许'),'deny']]){
   const button=wsEl(actions,'button',text,value==='once'?'primary':'');button.type='button';button.onclick=()=>finish(value);
  }
  document.body.append(dialog);dialog.showModal();
 });
}
function scriptStaticV026(host,html,messageId,reason){
 const remembered=scriptSnapshotsV026.get(currentChat?.id+':'+(host.dataset.scriptPart||messageId)),source=remembered||html;
 host.replaceChildren();const body=wsEl(host,'div',null,'script-static-v026');body.append(TavernHTMLV025.render(source,{scope:'script-static-'+String(messageId).replace(/[^a-zA-Z0-9_-]/g,'-'),sourceMode:false}));
 const note=wsEl(host,'p',reason||scriptStaticIntroV027,'help script-status-v026');
 wsButton(note,t('运行'),async()=>{
  if(currentCharacter?.tavern?.sharedRealmV028===true&&!await scriptSharedAllowedV028(currentCharacter)&&!await scriptSaveSharedV028(currentCharacter,true))return;
  const mode=scriptModeV026();if(mode!=='allow'){scriptShowDetailsV026(currentCharacter);return;}
  if(reason===scriptBlockedV027&&!await scriptTrustV027(currentCharacter)){if(!await siteConfirm(scriptTrustWarningV027,t('开启这张卡的信任模式'),t('开启信任模式')))return;await scriptSaveTrustV027(currentCharacter,true);}
  const part=host.dataset.scriptPart||messageId,key=currentChat.id+':message:'+part;scriptStoppedV026.delete(key);scriptFocusedMessageV026=part;scriptScheduleV026();
 },'primary');
 if(reason===scriptBlockedV027)wsButton(note,t('打开酒馆兼容'),()=>scriptShowDetailsV026(currentCharacter));
}
function scriptShowPanelV026(record){
 const panel=record.host.closest('#scriptPanelV026');if(!panel)throw Error(t('脚本面板容器不可用。'));if(panel.hidden&&panel.dataset.userToggledV0282!=='1')panel.open=true;panel.hidden=false;record.host.hidden=false;record.wrapper=panel;
}
function scriptRoleHostV026(key){
 let panel=$('scriptPanelV026');if(!panel){panel=wsEl($('app'),'details',null,'script-panel-v026');panel.id='scriptPanelV026';panel.hidden=true;panel.open=true;{const placeV0281=()=>{const r=$('chatScroll')?.getBoundingClientRect();document.documentElement.style.setProperty('--script-top-v0281',((r&&r.height>0)?Math.round(r.top):62)+'px');};placeV0281();addEventListener('resize',placeV0281);panel.addEventListener('toggle',placeV0281);setTimeout(placeV0281,300);}wsEl(panel,'summary',t('角色面板')).addEventListener('click',()=>{panel.dataset.userToggledV0282='1';});const actions=wsEl(panel,'div',null,'actions');wsButton(actions,t('收起'),()=>{panel.dataset.userToggledV0282='1';panel.open=false;});wsButton(actions,t('停止脚本'),()=>{scriptStoppedV026.add(key);scriptDestroyV026(key,t('已停止'));panel.remove();});}
 const host=wsEl(panel,'div',null,'script-role-host-v026');return host;
}
function scriptBannerV026(){
 $('scriptBannerV026')?.remove();if(!scriptFeatureV026('B')||!currentChat||!currentCharacter||!String(wsPage||'').startsWith('chat/')||currentChat.sourceTranscript)return;
 const hasScripts=MizukiPluginFormatV026.scripts(currentCharacter).length||MizukiPluginFormatV026.textFields(currentCharacter).some(MizukiPluginFormatV026.frontend)||document.querySelector('.script-message-v026');
 if(!hasScripts||currentChat.companion||currentCharacter.mode==='companion'||state.settings.disableCardScriptsV026||scriptModeV026()!=='ask')return;
 const banner=document.createElement('section');banner.id='scriptBannerV026';banner.className='script-banner-v026';banner.setAttribute('aria-label',t('角色脚本授权'));
 wsEl(banner,'p',t('这张卡带有脚本，可能显示交互界面或自动更新变量。脚本运行在隔离环境里，读不到你的 Key 和其他对话。'));
 const actions=wsEl(banner,'div',null,'actions');wsButton(actions,t('允许'),async()=>{await scriptSavePermissionV026(currentCharacter,{run:true});scriptScheduleV026();},'primary');
 wsButton(actions,t('仅这次'),()=>{scriptOnceV026.add(currentChat.id);scriptScheduleV026();});wsButton(actions,t('不允许'),async()=>{await scriptSavePermissionV026(currentCharacter,{run:false});scriptScheduleV026();});wsButton(actions,t('查看详情'),()=>scriptShowDetailsV026(currentCharacter));
 $('chatScroll').before(banner);
}
function scriptDetailsBodyV026(body,c,{close}={}){
 const saved=c.scriptControlsV026||{},permissions=scriptPermissionsV026(c,currentChat),run=tavernCheckV025(body,t('运行脚本'),c.scriptPermission==='allow'&&saved.confirmed===true);
 wsEl(body,'p',t('脚本只能读取当前对话和角色的公开资料。发送和生成、修改历史、提示词注入、联网都要单独授权。'),'help');
 const trust=tavernCheckV025(body,t('信任模式'),Object.hasOwn(scriptTrustLedgerV027,c.id));
 wsEl(body,'p',t('为这张卡运行需要信任的交互界面。仅对认识来源的卡使用。'),'help');
 const generate=tavernCheckV025(body,t('允许替你发送和生成（会产生模型费用）'),permissions.generate),history=tavernCheckV025(body,t('允许修改聊天记录（自动保存恢复副本；修改点之后的前缀会变化）'),permissions.editHistory),inject=tavernCheckV025(body,t('允许影响下一次发给模型的内容（只进 D 层）'),permissions.injectPrompt),network=tavernCheckV025(body,t('允许联网'),permissions.network);
 wsEl(body,'p',t('允许联网后，脚本可能把它可读取的聊天内容发送出去。只选择你信任的完整来源地址。代理拒绝重定向、应用自身和本机地址。信任模式的风险见开启时的说明。'),'help');
 const domains=[...new Set([...MizukiPluginFormatV026.domains(c),...(saved.domains||[])].filter(x=>scriptOriginV027(x,location.origin)))];const selected=domains.map(domain=>[domain,tavernCheckV025(body,domain,permissions.domains.includes(domain))]);
 if(!domains.length)wsEl(body,'p',t('卡中未发现外部资源地址。'),'help');
 const additional=tavernFieldV025(body,t('补充授权来源（每行一个，如 https://cdn.example.com）'),'',{type:'textarea',rows:2});
 const scripts=MizukiPluginFormatV026.scripts(c),disabled=new Set(saved.disabledScripts||[]),scriptControls=[];
 const list=wsEl(body,'section',null,'section');wsEl(list,'h3',t('角色脚本'));
 if(!scripts.length)wsEl(list,'p',t('卡中没有角色脚本库。消息中的前端脚本仍受同一组权限控制。'),'help');
 for(const s of scripts){const row=wsEl(list,'div',null,'script-entry-v026'),enabled=tavernCheckV025(row,s.name,!disabled.has(s.id)&&s.enabled);enabled.disabled=!s.enabled;scriptControls.push([s.id,enabled]);wsEl(row,'small',s.source+' · '+Math.ceil(s.bytes/1024)+' KB'+(!s.enabled?t(' · 卡内已禁用'):''),'help');}
 const attached=wsEl(body,'section',null,'section');wsEl(attached,'h3',t('附加插件'));const pluginChecks=[];
 for(const plugin of scriptPluginsV026){const check=tavernCheckV025(attached,plugin.manifest.name+' '+plugin.manifest.version+(plugin.enabled?'':t('（全局停用）')),(c.scriptPluginsV026||[]).includes(plugin.id));check.disabled=!plugin.enabled;pluginChecks.push([plugin.id,check]);}
 const resolved=MizukiPluginFormatV026.resolve(scriptPluginsV026,c);for(const warning of resolved.warnings)wsEl(attached,'p',warning,'help');if(scripts.length)wsEl(attached,'p',t('检测到酒馆助手脚本时，会自动附加已启用的兼容插件及其依赖；这里还能手动附加其他插件。'),'help');
 const actions=wsEl(body,'div',null,'actions');wsButton(actions,t('保存脚本设置'),async()=>{
  const approved=selected.filter(([,el])=>el.checked).map(([domain])=>domain);
  for(const raw of additional.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)){
   try{approved.push(scriptPublicOriginV027(raw,location.origin).origin);}
   catch(error){throw appError(error instanceof TypeError?t('请填写完整的 http:// 或 https:// 来源地址。'):error.message);}
  }
  if(trust.checked&&!await scriptTrustV027(c)&&!await siteConfirm(scriptTrustWarningV027,t('开启这张卡的信任模式'),t('开启信任模式')))return;
  const latest=await scriptSavePermissionV026(c,{run:run.checked,generate:generate.checked,editHistory:history.checked,injectPrompt:inject.checked,network:network.checked,domains:[...new Set(approved)],disabledScripts:scriptControls.filter(([,el])=>!el.checked).map(([id])=>id)});
  await scriptSaveTrustV027(latest,trust.checked);
  await roleWriteV027(c.id,role=>{role.scriptPluginsV026=pluginChecks.filter(([,el])=>el.checked).map(([id])=>id);});await reloadCharacters();
  scriptDestroyAllV026(t('脚本权限已更改'));for(const key of [...scriptStoppedV026])if(key.startsWith(currentChat?.id+':'))scriptStoppedV026.delete(key);scriptOnceV026.delete(currentChat?.id);close?.();scriptScheduleV026();showToast(t('脚本设置已保存。'));
 },'primary');
 wsButton(actions,t('停止当前角色的脚本'),()=>{for(const [key,r] of [...scriptFramesV026])if(r.characterId===c.id){scriptStoppedV026.add(key);scriptDestroyV026(key,t('已停止'));}showToast(t('脚本已停止。'));});
 const logs=wsEl(body,'details',null,'advanced');wsEl(logs,'summary',t('脚本日志（最近 50 条）'));const logBody=wsEl(logs,'div',null,'advanced-body script-logs-v026');
 const renderLogs=()=>{logBody.replaceChildren();for(const log of scriptLogsV026.get(c.id)||[])wsEl(logBody,'p',localTimeV0282(log.at)+' · '+log.level+' · '+log.message,'help');if(!logBody.children.length)wsEl(logBody,'p',t('暂无脚本运行记录。'),'help');};renderLogs();wsButton(logs,t('刷新日志'),renderLogs);
}
function scriptShowDetailsV026(c){const {dialog,body}=companionFeedbackDialog(t('酒馆兼容 · 脚本'));scriptDetailsBodyV026(body,c,{close:()=>dialog.close()});dialog.showModal();}
function scriptRoleUIV026(parent,c){if(!scriptFeatureV026('B'))return;const section=wsEl(parent,'details',null,'advanced script-role-settings-v026');wsEl(section,'summary',t('高级 · 脚本'));const body=wsEl(section,'div',null,'advanced-body');scriptDetailsBodyV026(body,c);}
async function scriptImportFilesV026(files){
 const parsed=[];let total=0;for(const file of files){if(file.size>MizukiPluginFormatV026.MAX_TOTAL)throw appError(t('插件包最多 12 MB。'));
  if(/\.zip$/i.test(file.name)){const archive=await Zip.open(file),names=archive.names.filter(n=>/\.js$/i.test(n)&&!n.includes('__MACOSX/'));if(names.length>MizukiPluginFormatV026.MAX_PLUGINS)throw appError(t('插件包中的 JS 文件过多。'));for(const name of names){const code=await archive.text(name,MizukiPluginFormatV026.MAX_FILE);const plugin=MizukiPluginFormatV026.parse(code,file.name+' / '+name);total+=plugin.bytes;parsed.push(plugin);}}
  else{const plugin=MizukiPluginFormatV026.parse(await file.text(),file.name);total+=plugin.bytes;parsed.push(plugin);}
 }
 if(total>MizukiPluginFormatV026.MAX_TOTAL)throw appError(t('插件解压后总大小超过 12 MB。'));if(!parsed.length)throw appError(t('没有找到带 mizuki-plugin 清单的 JS 文件。'));
 const ids=new Set();for(const p of parsed){if(ids.has(p.id))throw appError(t('导入文件包含重复的插件 id：{id}',{id:p.id}));ids.add(p.id);const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(p.code));p.sha256=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');}
 await scriptStorePluginsV026([...scriptPluginsV026.filter(p=>!ids.has(p.id)),...parsed]);return parsed;
}
async function scriptSitePluginsV026(parent){
 parent.replaceChildren();wsEl(parent,'p',t('正在检查本站提供的插件清单…'),'help');
 try{
  const response=await fetch(new URL('plugins/plugins.json',location.href.split('#')[0]),{credentials:'same-origin',cache:'no-store'});if(!response.ok){parent.replaceChildren();wsEl(parent,'p',t('本站未提供插件清单，可从文件导入。'),'help');return;}
  const text=await response.text();if(text.length>100000)throw Error(t('清单过大'));const data=JSON.parse(text);if(!Array.isArray(data.plugins)||data.plugins.length>32)throw Error(t('清单格式无效'));parent.replaceChildren();
  for(const item of data.plugins){if(!item||typeof item.name!=='string'||typeof item.file!=='string'||!/^[a-zA-Z0-9._-]+\.js$/.test(item.file))continue;const row=wsEl(parent,'div',null,'script-entry-v026');wsEl(row,'strong',item.name+' '+String(item.version||''));wsEl(row,'small',String(item.license||t('未声明许可证')),'help');
   wsButton(row,t('安装'),async()=>{const r=await fetch(new URL('plugins/'+item.file,location.href.split('#')[0]),{credentials:'same-origin',cache:'no-store',redirect:'error'});if(!r.ok)throw appError(t('插件下载失败。'));const code=await r.text();const parsed=MizukiPluginFormatV026.parse(code,'本站插件');if(item.id&&parsed.id!==item.id)throw appError(t('插件与清单中的 id 不一致。'));if(item.sha256){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code)),hash=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');if(hash!==item.sha256)throw appError(t('插件校验值与清单不一致。'));}await scriptInstallPluginV026(code,'本站插件');scriptPluginListV026();showToast(t('插件已安装；运行仍受角色授权限制。'));});
  }
  if(!parent.children.length)wsEl(parent,'p',t('清单中没有可安装的插件。'),'help');
 }catch(error){parent.replaceChildren();wsEl(parent,'p',t('本站插件清单暂不可用：{error}',{error:String(error.message).slice(0,200)}),'help');}
}
function scriptPluginListV026(){
 const host=$('scriptPluginListV026');if(!host)return;host.replaceChildren();if(!scriptPluginsV026.length)wsEl(host,'p',t('尚未安装插件。底座不内置酒馆助手、jQuery 或 lodash。'),'help');
 for(const p of scriptPluginsV026){const row=wsEl(host,'div',null,'script-entry-v026');wsEl(row,'strong',p.manifest.name+' '+p.manifest.version);wsEl(row,'p',p.manifest.description,'help');wsEl(row,'small',p.manifest.license+' · '+Math.ceil(p.bytes/1024)+' KB · '+p.source,'help');const enabled=tavernCheckV025(row,t('启用 {name}',{name:p.manifest.name}),p.enabled);enabled.onchange=()=>runUI(async()=>{await scriptStorePluginsV026(scriptPluginsV026.map(x=>x.id===p.id?{...x,enabled:enabled.checked}:x));scriptPluginListV026();});
  wsButton(row,t('删除插件'),async()=>{await scriptStorePluginsV026(scriptPluginsV026.filter(x=>x.id!==p.id));scriptPluginListV026();});
 }
}
function scriptGlobalUIV026(){
 if(!scriptFeatureV026('B')&&!scriptFeatureV026('C'))return;const parent=$('advancedSettings')?.querySelector('.advanced-body');if(!parent)return;$('scriptGlobalV026')?.remove();
 const section=wsEl(parent,'details',null,'advanced');section.id='scriptGlobalV026';wsEl(section,'summary',t('脚本与插件'));const body=wsEl(section,'div',null,'advanced-body');
 if(scriptFeatureV026('B')){const disabled=tavernCheckV025(body,t('禁用所有卡的脚本'),state.settings.disableCardScriptsV026);disabled.onchange=async()=>{state.settings.disableCardScriptsV026=disabled.checked;MizukiSandboxV026.setDisabled(disabled.checked);if(disabled.checked)scriptDestroyAllV026(t('全局开关已禁用所有脚本'));try{await persistSettings();scriptScheduleV026();}catch(error){showError(error);}};wsEl(body,'p',t('开启后立即销毁所有卡脚本。MVU 的确定性变量解析独立于脚本开关。'),'help');}
 if(!scriptFeatureV026('C'))return;
 wsEl(body,'h3',t('插件'));const input=wsEl(body,'input');input.type='file';input.id='scriptPluginFileV026';input.accept='.js,.zip';input.multiple=true;input.hidden=true;input.onchange=()=>runUI(async()=>{try{const result=await scriptImportFilesV026([...input.files]);scriptPluginListV026();showToast(t('已安装 {n} 个插件。',{n:result.length}));}finally{input.value='';}});
 wsButton(body,t('从文件导入插件'),()=>input.click());wsEl(body,'div').id='scriptPluginListV026';scriptPluginListV026();
 const site=wsEl(body,'details',null,'advanced');wsEl(site,'summary',t('站点提供的插件'));const available=wsEl(site,'div',null,'advanced-body');let checked=false;site.addEventListener('toggle',()=>{if(site.open&&!checked){checked=true;void scriptSitePluginsV026(available);}});
}
const scriptPreviousRoleUIV026=tavernRenderRoleV025;tavernRenderRoleV025=function(parent,c){scriptPreviousRoleUIV026(parent,c);scriptRoleUIV026(parent,c);};
const scriptPreviousGlobalUIV026=tavernRenderGlobalV025;tavernRenderGlobalV025=function(){scriptPreviousGlobalUIV026();scriptGlobalUIV026();tavernMountHubV027();};
const scriptPreviousAssemblyV026=tavernRenderAssemblyV025;tavernRenderAssemblyV025=async function(body,c){await scriptPreviousAssemblyV026(body,c);if(currentChat?.characterId===c.id&&currentChat.scriptHistoryChangedV026)wsEl(body,'p',t('本轮前缀因脚本修改历史而变化'),'help script-cache-note-v026');};
const scriptPreviousCompanionAssemblyV026=renderCompanionAssembly;renderCompanionAssembly=async function(body,c){await scriptPreviousCompanionAssemblyV026(body,c);if(currentChat?.characterId===c.id&&currentChat.scriptHistoryChangedV026)wsEl(body,'p',t('本轮前缀因脚本修改历史而变化'),'help script-cache-note-v026');};


const scriptTrustWarningV027=t('信任模式会在你的浏览器里运行这张卡的脚本。脚本读不到你的 API Key 和其他对话。恶意脚本可能把本段对话内容传出去，脚本出错也可能让页面卡住，需要刷新。请只对你信任的卡开启。');
const scriptStaticIntroV027=t('这段是卡自带的交互界面，点运行后可以操作。');
const scriptBlockedV027=t('你的浏览器暂时不能安全运行这段脚本，先显示静态版本。可以在这张卡的“酒馆兼容”里开启信任模式。');
const scriptTrustKeyV027='mizuki:local-script-trust:v027';
let scriptTrustLedgerV027={};
async function scriptLoadTrustV027(){
 scriptTrustLedgerV027=await db.getMeta(scriptTrustKeyV027)||{};
}
async function scriptTrustHashV027(c){
 const bytes=new TextEncoder().encode(JSON.stringify(MizukiPluginFormatV026.textFields(c)));
 const hash=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
async function scriptTrustV027(c=currentCharacter){
 const hash=scriptTrustLedgerV027[c?.id];
 return typeof hash==='string'&&hash===await scriptTrustHashV027(c);
}
async function scriptSaveTrustV027(c,enabled){
 const hash=enabled?await scriptTrustHashV027(c):null;
 await queueWrite(async()=>{
  const ledger={...scriptTrustLedgerV027};
  if(hash)ledger[c.id]=hash;else delete ledger[c.id];
  await db.setMeta(scriptTrustKeyV027,ledger);
  scriptTrustLedgerV027=ledger;
 });
}
function scriptPublicOriginV027(value,own){
 const url=new URL(value);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.origin===own)throw Error('不支持这个授权来源。');
 const host=url.hostname.toLowerCase().replace(/\.$/,'');
 if(!host.includes('.')||host.includes(':')||/\.(?:localhost|local|internal|lan|home\.arpa)$/.test(host)
  ||/^(?:0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(?:1[6-9]|2\d|3[01])\.|^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host))
  throw Error('不允许脚本访问本机或私有网络地址。');
 return url;
}
function scriptOriginV027(value,own){
 try{return scriptPublicOriginV027(value,own).origin;}catch{return '';}
}


const tavernPluginIdsV027=['jquery','lodash','mizuki-tavern-helper'];
function tavernRoleVisibleV027(c){
 const d=c?.cardV2?.data,ext=d?.extensions;
 return c?.mode!=='companion'&&!!(ext?.regex_scripts?.length||ext?.depth_prompt?.prompt||
  TavernWorldbookV025.hasAdvancedRules(d?.character_book)||mvuDetectionV026(c).detected||
  MizukiPluginFormatV026.scripts(c).length||MizukiPluginFormatV026.textFields(c).some(MizukiPluginFormatV026.frontend));
}
function tavernRolePathV027(c){
 return 'character/'+encodeURIComponent(c.id)+'/compat';
}
function tavernOpenHubV027(){
 const hub=$('tavernHubV027');
 if(hub){hub.open=true;hub.scrollIntoView({block:'start'});}
}
