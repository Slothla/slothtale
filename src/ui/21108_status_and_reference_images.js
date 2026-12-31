const UI_FEATURES_V029={"F": true, "G": true};
/* v0.29 F/G: status placement and local reference-image preview.
   This module reads display geometry only. It never rewrites archived card text,
   history, prompt assembly, sandbox permissions or the sandbox wire format. */
const statusViewsV029=new Map();
let statusLayoutFrameV029=0;
function statusPlacementV029(c=currentCharacter){
 const value=c?.tavern?.statusPlacementV029;
 return ['auto','sidebar','chat'].includes(value)?value:'auto';
}
function statusLayoutDecisionV029({desktop,preference='auto',height=0,viewportHeight=0,form=false,tall=false}={}){
 if(!desktop)return 'mobile';
 if(preference==='sidebar')return 'sidebar';
 if(preference==='chat')return 'chat';
 return form||tall||Number.isFinite(height)&&height>Math.max(1,viewportHeight)*1.2?'chat':'sidebar';
}
function statusControlsV029(root){
 if(!root?.querySelectorAll)return false;
 let buttons=0;
 for(const node of root.querySelectorAll('input,textarea,select,button,[role="button"],[contenteditable="true"]')){
  if(node.closest?.('[hidden]'))continue;
  const tag=String(node.tagName||'').toLowerCase(),type=String(node.getAttribute?.('type')||'').toLowerCase();
  if(tag==='input'&&type==='hidden')continue;
  if(tag==='button'||tag==='input'&&['button','submit','reset','image'].includes(type)||node.getAttribute?.('role')==='button')buttons++;
  else return true;
 }
 return buttons>1;
}
function statusHTMLControlsV029(html){
 // A template is inert: no scripts run, resources load, or untrusted nodes get
 // attached to the document while we inspect card controls.
 const template=document.createElement('template');
 template.innerHTML=String(html||'');
 return statusControlsV029(template.content)||statusWidePanelV029(template.content);
}
function statusQueueLayoutV029(){
 if(statusLayoutFrameV029)return;
 statusLayoutFrameV029=requestAnimationFrame(()=>{statusLayoutFrameV029=0;layoutStatusPanelsV028();requestBottomPinV028();});
}
function statusObserveV029(host,html){
 let view=statusViewsV029.get(host);
 if(view)return view;
 view={form:statusHTMLControlsV029(html),height:0,tall:false};statusViewsV029.set(host,view);
 if(typeof ResizeObserver==='function'){
  view.resize=new ResizeObserver(statusQueueLayoutV029);view.resize.observe(host);
 }
 if(typeof MutationObserver==='function'){
  view.mutations=new MutationObserver(statusQueueLayoutV029);
  view.mutations.observe(host,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','type','role','contenteditable']});
 }
 return view;
}
function statusWidePanelV029(root){
 if(root.querySelector('canvas'))return true;
 return [...root.querySelectorAll('table')].some(table=>{
  const measured=Math.max(table.getBoundingClientRect().width,table.scrollWidth);
  if(measured>0)return measured>328;
  return [table.style.width,table.style.minWidth,table.getAttribute('width')].some(width=>
   /^\d+(?:\.\d+)?(?:px)?$/i.test((width||'').trim())&&parseFloat(width)>328);
 });
}
function statusMeasureV029(host){
 const view=statusViewsV029.get(host)||statusObserveV029(host,host.scriptHTMLV026||'');
 if(!view.form&&!host.classList.contains('script-message-v026')){
  const root=host.querySelector('.tavern-html-v025')?.shadowRoot||host;
  view.form=statusControlsV029(host)||statusWidePanelV029(root);
 }
 const measured=Math.max(0,Number(host.getBoundingClientRect?.().height)||0,Number(host.scrollHeight)||0,view.height);
 // A tall result stays inline for this rendered view. Otherwise moving from
 // 328 px to chat width could shorten it, move it back, and oscillate forever.
 if(measured>Math.max(1,innerHeight)*1.2)view.tall=true;
 return {...view,height:measured};
}
function statusSandboxMetricsV029(record,metrics){
 if(!UI_FEATURES_V029.F||record.chatId!==currentChat?.id)return;
 const host=record.shared?scriptSharedAnchorV028:record.host;
 if(!host?.dataset.statusPanelV028)return;
 if(record.shared&&record.part!==(host.dataset.scriptPart||host.dataset.messageId))return;
 const view=statusViewsV029.get(host)||statusObserveV029(host,host.scriptHTMLV026||record.html||'');
 if(typeof metrics.html==='string')view.form=view.form||statusHTMLControlsV029(metrics.html);
 if(Number.isFinite(metrics.height))view.height=Math.max(0,Math.min(8000,metrics.height));
 statusQueueLayoutV029();
}
function statusSummaryV029(shell){
 const summary=shell.querySelector(':scope > summary');if(!summary)return;
 summary.textContent=(shell.dataset.statusKindV029==='game'?t('角色界面'):t('角色状态'))+(shell.open?' ▾':' ▸');
}
function statusLayoutV029(){
 if(!UI_FEATURES_V028.G)return;
 const sc=$('chatScroll'),list=$('chatContent');if(!sc||!list)return;
 for(const [host,view] of statusViewsV029)if(!host.isConnected){view.resize?.disconnect();view.mutations?.disconnect();statusViewsV029.delete(host);}
 const threshold=sc.classList.contains('has-status-sidebar-v028')?808:832;
 const desktop=matchMedia('(min-width:1100px)').matches&&sc.offsetWidth>=threshold,latest=currentChat?.messages?.filter(m=>m.role==='assistant').at(-1)?.id;
 const preference=statusPlacementV029(),hosts=[...list.querySelectorAll('[data-status-panel-v028]')];let sidebars=0,openSidebars=0;
 for(const host of hosts){
  const metrics=statusMeasureV029(host),mode=statusLayoutDecisionV029({desktop,preference,height:metrics.height,viewportHeight:innerHeight,form:metrics.form,tall:metrics.tall});
  let shell=host.closest('.status-shell-v028');
  if(!shell){
   shell=document.createElement('details');shell.className='status-shell-v028';wsEl(shell,'summary',t('角色状态 ▸'));host.before(shell);shell.append(host);
   shell.addEventListener('toggle',event=>{
    if(event.target!==shell)return;statusSummaryV029(shell);
    if(shell.dataset.viewportV028==='desktop'&&!shell.dataset.settingOpenV028&&currentCharacter){
     const roleId=currentCharacter.id;void roleWriteV027(roleId,role=>{role.statusSidebarCollapsedV028=!shell.open;},'status-sidebar').catch(showError);
    }
    statusQueueLayoutV029();
   });
  }
  const inline=mode==='chat',active=!homeVisible&&(inline||host.dataset.statusMessageV028===latest);
  shell.hidden=!active;shell.classList.toggle('status-sidebar-v028',mode==='sidebar');shell.classList.toggle('status-inline-v029',inline);
  shell.dataset.statusKindV029=inline&&(metrics.form||metrics.tall)?'game':'status';
  const viewport=mode==='sidebar'?'desktop':inline?'inline':'mobile';
  if(shell.dataset.viewportV028!==viewport){
   shell.dataset.settingOpenV028='true';shell.dataset.viewportV028=viewport;
   shell.open=mode==='sidebar'?!currentCharacter?.statusSidebarCollapsedV028:inline;
   setTimeout(()=>delete shell.dataset.settingOpenV028,0);
  }
  statusSummaryV029(shell);
  if(mode==='sidebar'){
   const rect=sc.getBoundingClientRect();shell.style.top=(rect.top+12)+'px';shell.style.right=Math.max(12,innerWidth-rect.right+12)+'px';shell.style.maxHeight=Math.max(100,rect.height-24)+'px';
   if(active){sidebars++;if(shell.open)openSidebars++;}
  }else{shell.style.top='';shell.style.right='';shell.style.maxHeight='';}
 }
 sc.classList.toggle('has-status-sidebar-v028',desktop&&sidebars>0);
 sc.classList.toggle('status-collapsed-v028',desktop&&sidebars>0&&!openSidebars);
 const sp=$('scriptPanelV026');
 if(sp&&desktop&&sidebars>0&&!sp.dataset.userToggledV0282&&!sp.dataset.autoCollapsedV0282){sp.dataset.autoCollapsedV0282='1';sp.open=false;}
 if(typeof scriptSharedLayoutV028==='function')scriptSharedLayoutV028();
}
function statusRoleControlsV029(parent,c){
 if(c.mode==='companion'||parent.querySelector('[data-status-settings-v029]'))return;
 const body=parent.querySelector('.tavern-role > .advanced-body')||parent;
 const section=wsEl(body,'section',null,'section status-settings-v029');section.dataset.statusSettingsV029='';wsEl(section,'h3',t('状态栏位置'));
 const select=tavernSelectV025(section,t('状态栏放在'),statusPlacementV029(c),[['auto',t('自动')],['sidebar',t('侧栏')],['chat',t('对话里')]]);select.dataset.statusPlacementV029='';
 wsEl(section,'p',t('自动：普通状态面板放在电脑侧栏；大块界面或带表单的界面留在对话里。手机仍在消息里折叠显示。'),'help');
 wsButton(section,t('保存状态栏位置'),async()=>{
  if(!['auto','sidebar','chat'].includes(select.value))throw appError(t('请选择状态栏位置。'));
  await roleWriteV027(c.id,role=>{role.tavern={...role.tavern,statusPlacementV029:select.value};},'status-placement');
  await reloadCharacters();layoutStatusPanelsV028();showToast(t('状态栏位置已保存。'));
 });
}
function photoReferencePreviewV029(entry,source,index=0){
 const src=safePhotoReference(entry?.data)||safePhotoReference(source)||safeAttachmentThumb(entry?.thumb);
 if(!src)return false;
 const name=String(entry?.label||entry?.name||t('参考照 {n}',{n:index+1}));
 const dialog=$('attachmentPreview'),body=$('attachmentPreviewBody');
 $('attachmentPreviewTitle').textContent=name;body.replaceChildren();
 const img=wsEl(body,'img');img.src=src;img.alt=name;img.className='photo-reference-full-v029';
 dialog.showModal();return true;
}
function photoReferencePreviewButtonV029(row,entry,source,index){
 const button=document.createElement('button');button.type='button';button.className='photo-reference-preview-v029';
 const name=String(entry.label||entry.name||t('参考照 {n}',{n:index+1}));button.setAttribute('aria-label',t('预览参考照：{name}',{name}));
 const thumb=wsEl(button,'img',null,'photo-ref-thumb-v0283');thumb.alt='';thumb.loading='lazy';thumb.src=safeAttachmentThumb(entry.thumb)||source;
 button.onclick=event=>{event?.preventDefault();event?.stopPropagation();photoReferencePreviewV029(entry,source,index);};
 // The preview is a sibling of the label, so both mouse and keyboard preview
 // leave the checkbox and selected-image Map exactly as they were.
 row.insertBefore(button,row.firstChild);return button;
}
if(UI_FEATURES_V029.F){
 const statusMarkBeforeV029=tavernMarkStatusPanelV028;
 tavernMarkStatusPanelV028=function(host,panel,m){statusMarkBeforeV029(host,panel,m);if(host.dataset.statusPanelV028)statusObserveV029(host,panel.html);};
 layoutStatusPanelsV028=statusLayoutV029;
 const statusRoleBeforeV029=tavernRenderRoleV025;
 tavernRenderRoleV025=function(parent,c){const value=statusRoleBeforeV029.apply(this,arguments);statusRoleControlsV029(parent,c);return value;};
}


