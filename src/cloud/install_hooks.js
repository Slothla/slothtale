// Resolve live bindings at call time. Installation itself does no I/O or DOM work.
// 独立的旧版 roleSave 接口仍按旧版标签路由。
const legacyCloudWrite={source:'云端更新',note:'云端更新前'};
let wsPublic=false;
function installSiteHooks(){
 if(Object.isFrozen(SlothCloud))throw Error('Site hooks already installed');
 Object.assign(SlothCloud,{
  async beforeBootstrap(){
   if(!document.querySelector('meta[name="mizuki-site"]'))return syncGithubBeforeBootstrapV030();
   try{
    const me=await mzApi('/me');
    if(!me.email)throw Error('无有效身份');
    const account=localStorage.getItem('mizuki.site.account');
    if(account&&account!==me.email){
     showBlock(cloudHookText('当前浏览器保存着另一位成员的数据'),cloudHookText('请使用独立浏览器个人资料进入这个账号。'));
     return false;
    }
    localStorage.setItem('mizuki.site.account',me.email);
    mzMe=me;
   }catch{
    showBlock(cloudHookText('小站登录暂时不可用'),cloudHookText('请检查网络，在 Cloudflare Access 重新登录后刷新。'));
    return false;
   }
   return true;
  },
  async allowRestoreActiveChat(c){return !mzMe||!!await db.getCharacter(c.characterId||'mizuki');},
  async afterBootstrap(){if(mzMe?.github)await syncGithubStartV030();else if(mzMe)await mzStartSite();},
  siteAssetsEnabled(){return !!document.querySelector('meta[name="mizuki-site"]');},
  renderChatCapacity(chat){renderCloudCapacity();},
  bindCapacityAction(host){host.onclick=()=>runUI(()=>wsNewChat(currentChat.characterId));},
  afterAppearanceSaved(roleId){if(mzCards.get(roleId)?.remoteId)mzSchedule();},
  async afterCompanionFieldsSaved(id,fields,stamp){
   try{await pushCompanionRoleFields(id,fields,stamp);}
   catch(error){throw appError(cloudHookText('本机已保存，云端同步失败：{error}',{error:syncRedactV030(safe(error?.message)||cloudHookText('请稍后重试。'))}));}
  },
  roleLifecycleBindings(meta,id){return cardLifecycleBindingsV035(meta,id);},
  checkRestoredRole(record){return mzExclusive(()=>cardResumeLifecycleV035(record));},
  async beforeArchiveRole(role){
   const account=cloudAccountV029(),link=account?await db.getMeta('site-card:'+account+':'+role.id):null;
   if(!link?.remoteId)return {handled:false};
   const result=await cloudDeleteChoiceV029({remoteId:link.remoteId,name:role.displayName||role.name,rev:link.rev,visibility:link.visibility},role.id);
   return {handled:true,result};
  },
  renderArchiveRoleNotice(body,role){
   wsEl(body,'p',cloudHookText('云端角色卡、陪伴档案和私有外貌都会保留。勾选下方选项会将所列对话移入回收站，已关联的云端对话将按现有规则同步移除；不勾选则保留全部对话。'),'help');
  },
  async afterArchiveRole(roleId){mzCompanionDirty.delete(roleId);},
  async renderCompanionRemoteRecovery(host,c){
   const link=mzCompanionEntry(c.id),card=typeof mzCards==='undefined'?null:mzCards.get(c.id);
   if(link?.[1].deleted&&!c.roleArchived&&card?.remoteId===link[0]){
    const notice=wsEl(host,'p',cloudHookText('云端的这份记忆档案已删除，本机副本仍然保留。'),'help');
    wsButton(notice,cloudHookText('重新同步这份档案'),async()=>{
     if(typeof idle==='function'&&!idle())return;
     if(!await siteConfirm(cloudHookText('把本机记忆档案重新上传到自己的云端角色？'),cloudHookText('重新同步记忆'),cloudHookText('上传@@动作')))return;
     await mzExclusive(async()=>{const next=clone(mzManifest);next.companions[link[0]].revive=true;await mzCommit(next);});
     await changeCompanionArchive(c.id,()=>{});await wsRender();
    });
   }
  },
  companionStatus(roleId){return mzCompanionSyncInfo(roleId);},
  renderCompanionArchiveStatus(host,c){
   const cloudInfo=mzCompanionSyncInfo(c.id),cloudNote=wsEl(host,'p',cloudInfo.message,'help');
   cloudNote.dataset.companionSyncRole=c.id;cloudNote.setAttribute('role','status');cloudNote.hidden=!cloudInfo.message;
  },
  renderPendingCompanionNotice(box,role,refresh){
   wsEl(box,'p',cloudHookText('云端有记忆档案还没下载，请先同步，再开始陪伴。'));
   wsButton(box,cloudHookText('先同步'),async()=>{await mzSync();await refresh();});
   return true;
  },
  available(){return !!mzMe;},
  noteChatSave(id){noteSiteChatSave(id);},
  renderPersonaSync(panel){renderPersonaSync(panel);},
  notePersonaSave(){if(mzMe&&mzPrefs.syncPersonas){mzMaybeDirty=true;mzSchedule();}},
  noteCompanionSave(id){mzNoteCompanionSave(id);},
  async afterCreateChat(chat){if(mzMe&&mzDefaultCloud())await mzSetCloud(chat);},
  shouldAutoUploadDraft(chat,draft){return !!(draft&&mzMe&&mzDefaultCloud()&&!chat?.group);},
  async authorizeDraftUpload(chat,eligible){
   if(!eligible)return false;
   if((await db.getMeta(mzCardKey(chat.characterId)))?.remoteId)return true;
   return allowPrivateCard();
  },
  async uploadDraft(chat,approved){
   if(!approved)return;
   try{await mzSetCloud(chat,{approvedPrivate:true})}catch{showToast(cloudHookText('云端上传暂未完成，对话已保存在本机。'),true)}
  },
  renderChatStorage(host,chat,surface){
   if(chat.group){if(surface==='title')host.hidden=true;return;}
   if(surface==='title'){
    host.hidden=!mzMe||isDraft(chat);
    host.textContent=mzChatCloud(chat.id)?cloudHookText('☁️ 改为仅本地'):cloudHookText('💻 改为云端');
    return;
   }
   if(!mzMe)return;
   if(surface==='list'){
    const loc=document.createElement('span');
    loc.className='mz-location';loc.tabIndex=0;loc.setAttribute('role','button');
    loc.title=mzChatCloud(chat.id)?cloudHookText('改为仅本地'):cloudHookText('改为云端');loc.setAttribute('aria-label',loc.title);
    loc.textContent=mzChatCloud(chat.id)?'☁️':'💻';
    loc.onclick=e=>{e.stopPropagation();runUI(()=>mzToggleChat(chat.id))};
    loc.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();loc.click()}};
    host.append(loc);
   }else{
    const cloud=mzChatCloud(chat.id),label=cloud?cloudHookText('改为仅本地'):cloudHookText('改为云端');
    const toggle=wsButton(host,surface==='mobile'?label:cloud?'☁️':'💻',async()=>{await mzToggleChat(chat.id);await wsRender()});
    if(surface==='row')toggle.title=cloudHookText('切换保存位置');
   }
  },
  bindChatStorage(host){host.onclick=()=>runUI(async()=>{await mzToggleChat(currentChat.id);wsChatTitle()});},
  renderRoleStorageBadge(host,role,surface){
   if(surface!=='origin'&&mzMe)wsEl(host,'small',mzCardBadge(role.id),surface==='overview'?'tag':undefined);
   if(surface==='origin')cloudOriginBadgeV029(host,role);
   if(surface==='overview'&&mzMe&&!role.roleArchived)cloudReviewEntryV035(host,role.id,()=>wsRender());
  },
  roleOrigin(role,localOrigin){
   if(!role)return localOrigin;
   const source=role.cloudSource,link=mzCards.get(role.id);
   if(localOrigin.kind==='copy')return {...localOrigin,remoteId:source?.id||null};
   if(source?.id||link?.sourceId)return {label:syncText('云端导入 · 第 {version} 版',{version:source?.rev||link?.sourceRev||1}),kind:'import',revision:source?.rev||link?.sourceRev||1,remoteId:source?.id||link?.sourceId,};
   if(link?.remoteId)return {label:syncText('云端 · 第 {version} 版',{version:link.rev||1}),kind:'published',revision:link.rev||1,remoteId:link.remoteId};
   return localOrigin;
  },
  formatImportOption(role,label){
   const source=role.cloudSource||cloudSourceLinkV024(role);
   return label+(source?syncText(' · 云端第 {version} 版 · {id}',{version:source.rev||'?',id:role.id.slice(-6)}):'');
  },
  renderRoleOriginDetails(body,fresh,origin,dialog){
   wsEl(body,'p',syncText('所在云端卡：{id}',{id:origin.remoteId||syncText('未关联')}));
   if(origin.remoteId&&mzMe&&(origin.kind==='published'||origin.remoteId!==fresh.cloudSource?.id||cloudSourceInScopeV030(fresh.cloudSource)))wsButton(body,syncText('查看云端卡'),async()=>{const row=await syncAdapterV030().get('cards',origin.remoteId);dialog.close();await showCloudCard({...row,id:origin.remoteId},origin.kind==='published',()=>wsRender());});
  },
  missingRoleName(chat,id,fallback){return cloudRemoteForChatV029(chat)?cloudRecoveryNameV029(id):fallback;},
  renderMissingChatAction(host,chat,surface){cloudMissingChatV029(host,chat,surface);},
  appendRemoteRoleOptions(select){cloudAppendRoleOptionsV029(select);},
  async beforeSelectChat(id){
   if(!idle('browse'))return false;
   const chat=await db.getChat(id);
   if(chat&&!chat.archivedAt&&cloudAccountV029()&&!await db.getCharacter(chat.characterId||'mizuki')){
    if(!idle())return false;
    await mzLoadManifest();await cloudLoadStubsV029(cloudAccountV029(),true);
    if(cloudRemoteForChatV029(chat)){
     // Opening a chat downloads the user's own cloud card directly (agreed rule:
     // download on open / when chatting). The explicit restore button still exists on the chat row.
     try{if(!await cloudRestoreChatV029(chat,{ask:false})){if(wsReady)await wsReplaceHome();return false;}}
     catch(error){showToast(error.message||cloudHookText('角色卡暂未恢复，请联网后重试。'),true);if(wsReady)await wsReplaceHome();return false;}
    }
   }
   return true;
  },
  async resolveNewRoleId(id){
   if(typeof id==='string'&&id.startsWith('cloud-v029:'))return cloudHydrateRoleV029(id.slice('cloud-v029:'.length));
   return id;
  },
  mountWorkspace({nav,onStatus}){
   if(nav)nav.append($('mzSiteBtn'));
   if(onStatus)window.addEventListener('mizuki-sync-status',onStatus);
  },
  placeWorkspaceSettings({host}){
   const privacy=wsEl(host,'label',null,'check');
   const autoPrivate=wsEl(privacy,'input');autoPrivate.type='checkbox';autoPrivate.id='mzAutoPrivate';
   privacy.append(document.createTextNode(mzMe?.github?cloudHookText('以后自动上传对应角色卡'):cloudHookText('以后自动作为私人卡上传')));
  },
  renderWorkspaceSettings(host){
   if(!document.querySelector('meta[name="mizuki-site"]'))return syncGithubRenderSettingsV030(host,renderPreferences);
   function renderPreferences(){
   if(!mzMe)return false;
   host.hidden=false;
   const select=$('wsDefault');select.value=mzDefaultCloud()?'cloud':'local';
   select.onchange=async e=>{if(e.target.value==='cloud'&&!await mzConsent()){e.target.value='local';return}mzPrefs.defaultCloud=e.target.value==='cloud';mzSavePrefs()};
   const setting=$('mzAutoPrivate');
   setting.checked=!!mzPrefs.autoPrivate;
   setting.onchange=()=>{mzPrefs.autoPrivate=setting.checked;mzSavePrefs()};
   return true;
   }
   if(!renderPreferences())return;
   $('wsExport').onclick=()=>runUI(mzExportData);
   $('mzSiteSettings').onclick=()=>runUI(()=>mzOpenPanel());
  },
  async renderRoleDirectory(root,bar){
    if(mzMe)for(const [label,mode] of [[cloudHookText('我的'),false],[cloudHookText('我的云端卡'),'own']]){
     const button=wsButton(bar,label,async()=>{wsPublic=mode;await wsRender()});
     if(wsPublic===mode)button.setAttribute('aria-current','page');
    }
    if(wsPublic!=='own')wsPublic=false;
    if(wsPublic&&mzMe){await renderCloudCards(wsEl(root,'section'),wsPublic==='own',true);return true}
   return false;
  },
  appendRemoteRoleStubs(grid){cloudAppendStubsV029(grid);},
  roleTabs(baseTabs){return [...baseTabs,['publish',cloudHookText('云端'),cloudHookText('管理这张卡的云端副本。')]];},
  async renderRoleTab(body,role,tab){
   if(tab!=='publish')return false;
    if(mzMe)await mzCardPanel(body,'publish');else wsEl(body,'p',document.querySelector('meta[name="mizuki-site"]')?cloudHookText('登录小站后可以上传'):cloudHookText('绑定云端同步后可以上传'),'help');
   return true;
  },
  extendNav(baseNav){return baseNav;},
  async renderExtraRoute(root,route){
   
   return false;
  },
  resolveRecentExcludeId(id){return mzManifest?.chats?.[id]?.localId||id;},
  extendRoleMergePlan(localPlan){return roleMergeRemotePlanV028(localPlan);},
  async executeRoleMerge(sourceId,targetId,expected,runLocal){
   // Original dispatch: queue when signed in, run directly when not. Site builds never use runLocal.
   return mzMe?mzExclusive(()=>mergeRoleChatsSiteV028(sourceId,targetId,expected)):mergeRoleChatsSiteV028(sourceId,targetId,expected);
  },
  formatRoleMergePreview(plan){return cloudHookText('将移动 {local} 段本机对话；同时更新 {cloud} 段云端对话。',{local:plan.localCount,cloud:plan.cloudCount});},
  formatRoleMergeResult(result){return cloudHookText('已合并 {local} 段本机对话，并更新 {cloud} 段云端对话。',{local:result.local,cloud:result.cloud});},
  beforeRoleVersionWrite(current,entries,source){
   if(source===legacyCloudWrite.source&&JSON.stringify(entries.at(-1).card)!==JSON.stringify(roleSnapshot(current)))
    entries.push({number:entries.at(-1).number+1,at:iso(),source:RoleSource.localSnapshot,note:legacyCloudWrite.note,card:roleSnapshot(current)});
  },
  roleWriteSource(source,fallback){return source===legacyCloudWrite.source?'cloud-update':fallback;},
  suppressAutoBackupDownload(){return !!mzMe&&!mzMe.github;},
  // 和本地构建一致：一律用页面内确认框（原生弹窗在 Safari 里可能不显示却卡住页面）。
  async confirmBackup(message){return siteConfirm(message,cloudHookText('导入备份'),cloudHookText('继续'));}
 });
 Object.freeze(SlothCloud);
}
installSiteHooks();
