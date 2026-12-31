// 主界面只查看目录。各专用投放区继续由自己的导入器处理。
const singleZipDrop=files=>files?.length===1&&/\.zip$/i.test(files[0].name);
function bindZipDrop(importTheme){
 window.addEventListener('drop',event=>{
  const files=event.dataTransfer?.files;
  if(!singleZipDrop(files)||event.defaultPrevented)return;
  if(event.target.closest?.('dialog,.role-media'))return;
  event.preventDefault();event.stopPropagation();
  const purpose=$('app').dataset.wsPage==='create'
   ?document.querySelector('.creation-purpose-card[aria-pressed=true]')?.dataset.purpose:'';
  const file=files[0];
  runUI(async()=>{
   if(!idle())return;
   const zip=await Zip.open(file);
   const choice=await chooseZipImport(file.name,zip.names);
   if(!choice)return;
   const {kind,entry,role}=choice;
   const cardPurpose=purpose==='plain'?'':purpose;
   if(kind==='charx'){
    // 工坊有自己的 runUI 队列，不能在当前操作里等待。
    workshopDispatchFile(new File([file],file.name.replace(/\.zip$/i,'.charx')),{target:null,purpose:cardPurpose});
   }else if(kind==='od'){
    wsStartOD(null,cardPurpose);
    await loadODFiles([file]);
   }else if(kind==='history'){
    await openImportChat(purpose);
    await loadExportSelection([file]);
   }else if(kind==='emotion'){
    const manager=document.querySelector('#wsPage .role-media');
    if(manager?.dataset.roleId===role.id){
     await manager.importEmotionPack(file);
     manager.scrollIntoView({block:'nearest'});
     return;
    }
    const dialog=wsEl(document.body,'dialog');
    wsEl(dialog,'h2',t('{name} · 表情包',{name:role.name}));
    dialog.onclose=()=>dialog.remove();
    dialog.showModal();
    try{await renderRoleAssetManager(dialog,role,file)}
    catch(error){dialog.close();throw error}
    wsButton(dialog,t('关闭'),()=>dialog.close());
   }else{
    const theme=kind==='theme';
    const bytes=await zip.bytes(entry,theme?THEME_MAX_BYTES:500*1024*1024);
    const inner=new File([bytes],entry.split('/').pop());
    if(theme)await importTheme(inner);
    else await importBackup(inner);
   }
  });
 },true);
}

function chooseZipImport(filename,names){
 const paths=names.filter(n=>!n.endsWith('/')&&!/^(?:__MACOSX\/)|(?:^|\/)\.DS_Store$/.test(n));
 const leaves=paths.map(n=>n.split('/').pop());
 const json=paths.filter(n=>/\.json$/i.test(n));
 const backups=json.filter(n=>/^(?:SlothTale[_-]|Mizuki[_-]|backup\b|backup[_-])|备份/i.test(n.split('/').pop()));
 const themes=paths.filter(n=>/\.css$/i.test(n));
 const filesByMode={backup:backups.length?backups:json,theme:themes};
 const options=[
  ['charx',t('酒馆角色卡（CHARX）'),paths.includes('card.json')],
  ['history',t('聊天记录（ChatGPT / Claude / DeepSeek）'),leaves.some(n=>GPT_CONVERSATIONS.test(n))||isDeepSeekExport(paths)],
  ['od',t('OD 角色卡'),paths.includes('mizuki-card-info.json')||leaves.some(n=>
   /\.(?:txt|md|text|json)$/i.test(n)&&(/^0[1-7][_\s.-]/.test(n)||ODImport.classify(n,'').type!=='unknown'))],
  ['backup',t('树懒物语备份'),backups.length],
  ['theme',t('主题'),themes.length],
  ['emotion',t('表情包'),paths.length&&paths.every(n=>/\.(?:png|jpe?g|gif|webp|avif)$/i.test(n))]
 ];
 const matches=options.filter(([, ,hit])=>hit);
 const dialog=wsEl(document.body,'dialog',null,'zip-choice');
 const form=wsEl(dialog,'form');form.method='dialog';
 wsEl(form,'h2',t('导入 ZIP')).id='zipTitle';
 dialog.setAttribute('aria-labelledby','zipTitle');
 wsEl(form,'p',filename,'help');
 const field=title=>wsEl(wsEl(form,'label',title,'field'),'select');
 const mode=field(t('导入方式'));
 if(!matches.length)mode.add(new Option(t('没认出来，请选一种'),''));
 for(const [id,title] of matches.length?matches:options)mode.add(new Option(title,id));
 const entry=field(t('压缩包内的文件')),target=field(t('导入到角色'));
 target.add(new Option(t('请选择角色'),''));
 const roles=characters.filter(c=>!c.roleArchived&&(c.mode||'rp')==='rp');
 for(const role of roles)target.add(new Option(role.displayName||role.name,role.id));
 if(['character','chat'].includes($('app').dataset.wsPage)&&roles.some(c=>c.id===currentCharacter?.id))target.value=currentCharacter.id;
 const help=wsEl(form,'p','','help');
 const actions=wsEl(form,'footer');
 const cancel=wsEl(actions,'button',t('取消'));cancel.type='button';cancel.onclick=()=>dialog.close();
 const ok=wsEl(actions,'button',t('确认导入'),'primary');ok.value='confirm';
 function update(){
  const files=filesByMode[mode.value];
  entry.parentElement.hidden=!files?.length;
  target.parentElement.hidden=mode.value!=='emotion';
  help.textContent=files&&!files.length?t('压缩包内没有对应的 {type} 文件。',{type:mode.value==='theme'?'CSS':'JSON'}):
   mode.value==='emotion'&&!roles.length?t('请先创建一个角色扮演角色，再拖入表情包。'):'';
  help.hidden=!help.textContent;
  ok.disabled=!mode.value||!!help.textContent||(mode.value==='emotion'&&!target.value);
 }
 mode.onchange=()=>{
  entry.replaceChildren();
  for(const name of filesByMode[mode.value]||[])entry.add(new Option(name,name));
  update();
 };
 target.onchange=update;
 mode.onchange();
 return new Promise(resolve=>{
  dialog.onclose=()=>{
   dialog.remove();
   resolve(dialog.returnValue==='confirm'?{kind:mode.value,entry:entry.value,role:roles.find(c=>c.id===target.value)}:null);
  };
  dialog.showModal();
 });
}
