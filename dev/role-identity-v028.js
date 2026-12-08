/* v0.28 E: display provenance without renaming; transactional conversation moves. */
function roleOriginV028(role){
 if(!role)return {label:'本地',kind:'local',revision:null,remoteId:null};
 const link=mzCards.get(role.id),source=role.cloudSource;
 if(role.versionSource==='复制'||role.copyOfV028)return {label:'副本',kind:'copy',revision:role.cardVersion||1,remoteId:source?.id||null};
 if(source?.id||link?.sourceId)return {label:'云端导入 · 第 '+(source?.rev||link?.sourceRev||1)+' 版',kind:'import',revision:source?.rev||link?.sourceRev||1,remoteId:source?.id||link?.sourceId};
 if(link?.remoteId)return {label:'云端 · 第 '+(link.rev||1)+' 版',kind:'published',revision:link.rev||1,remoteId:link.remoteId};
 if(role.builtIn)return {label:'内置',kind:'builtin',revision:role.cardVersion||1,remoteId:null};
 return {label:'本地',kind:'local',revision:role.cardVersion||1,remoteId:null};
}
function roleSourceBadgeV028(parent,role){
 const origin=roleOriginV028(role),name=role?.displayName||role?.name;
 const duplicate=characters.filter(row=>!row.roleArchived&&(row.displayName||row.name)===name).length>1;
 const label=wsEl(parent,'small',origin.label,'tag role-source-v028'+(duplicate?' conflict':''));
 label.dataset.roleId=role?.id||'';return label;
}
cloudSourceBadgeV024=roleSourceBadgeV028;
function roleHeaderSourceV028(){
 const host=$('chooseCharacter');if(!host||!currentCharacter)return;
 host.querySelector('.role-source-v028')?.remove();roleSourceBadgeV028(host,currentCharacter);
 host.title='查看角色来源与版本';
 host.onclick=()=>runUI(()=>showRoleOriginV028(currentCharacter));
}
async function showRoleOriginV028(role){
 const fresh=await db.getCharacter(role.id)||role,origin=roleOriginV028(fresh);
 const dialog=document.createElement('dialog');dialog.className='sheet role-origin-v028';
 const body=wsEl(dialog,'div',null,'dialog-body');wsEl(body,'h2',fresh.displayName||fresh.name);
 for(const [label,value] of [['来源',origin.label],['本地版本','第 '+(fresh.cardVersion||1)+' 版'],['最后修改',fmtWhen(fresh.updatedAt||fresh.createdAt)],['所在云端卡',origin.remoteId||'未关联']])wsEl(body,'p',label+'：'+value);
 if(origin.remoteId&&mzMe)wsButton(body,'查看云端卡',async()=>{const row=await mzApi(mzCardURL(origin.remoteId));dialog.close();await showCloudCard({...row,id:origin.remoteId},origin.kind==='published',()=>wsRender());});
 wsButton(body,'打开角色',()=>{dialog.close();return wsGo('character/'+encodeURIComponent(fresh.id));});
 wsButton(body,'关闭',()=>dialog.close());dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 document.body.append(dialog);dialog.showModal();
}
const roleMergeJournalKeyV028=()=> 'roleMergeV028:'+(mzMe?.email||'local');
const roleMergeEqualV028=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function roleMergePayloadV028(row,body,reference){
 return {baseRev:row.rev,characterRef:reference,title:row.title||body.title||'未命名对话',preview:row.preview||'',lastAt:row.lastAt||body.updatedAt,body};
}
async function roleMergePlanV028(sourceId,targetId){
 if(sourceId===targetId)throw appError('请选择另一个角色。');
 const source=await db.getCharacter(sourceId),target=await db.getCharacter(targetId);
 if(!source||!target||target.roleArchived)throw appError('角色不存在或已移入回收站。');
 const rows=(await db.listChats({includeDeleted:true})).filter(row=>row.characterId===sourceId);
 const chats=[];for(const row of rows){const chat=await db.getChat(row.id);if(!chat)throw appError('有对话尚未完整下载，请同步后重试。');chats.push(chat);}
 if(mzMe)await mzLoadManifest();
 const remote= mzMe?(await mzApi('/chats')).filter(row=>!row.deleted&&!row.withdrawn):[];
 const sourceRemote=mzCards.get(sourceId)?.remoteId;
 const refs=remote.filter(row=>mzManifest?.chats[row.id]?.localId&&chats.some(chat=>chat.id===mzManifest.chats[row.id].localId)||sourceRemote&&row.characterRef===sourceRemote);
 return {source,target,chats,remote:refs,localCount:chats.length,cloudCount:refs.length};
}
async function roleMergeRollbackV028(journal){
 if(journal.stage==='committed'){await db.setMeta(roleMergeJournalKeyV028(),null);return true;}
 let failed=false;const next=mzManifest?clone(mzManifest):null;
 for(const op of [...journal.operations].reverse()){
  if(!op.attempted)continue;
  try{
   const current=await mzApi('/chats/'+encodeURIComponent(op.id));
   const already=current.characterRef===op.before.characterRef&&roleMergeEqualV028(current.body,op.before.body);
   if(!already){
    if(current.deleted||current.characterRef!==op.after.characterRef||!roleMergeEqualV028(current.body,op.after.body))throw appError('对话在另一台设备被修改，不能覆盖它。');
    const restored=await mzApi('/chats/'+encodeURIComponent(op.id),'PUT',roleMergePayloadV028(current,op.before.body,op.before.characterRef));
    current.rev=restored.rev;
   }
   if(next?.chats[op.id]){next.chats[op.id].rev=current.rev;next.chats[op.id].digest=await mzDigest(op.before.body);}
   op.attempted=false;await db.setMeta(roleMergeJournalKeyV028(),journal);
  }catch{failed=true;}
 }
 if(next)await mzCommit(next);
 if(failed){await db.setMeta(roleMergeJournalKeyV028(),journal);return false;}
 await db.setMeta(roleMergeJournalKeyV028(),null);return true;
}
async function recoverRoleMergeV028(){
 const journal=await db.getMeta(roleMergeJournalKeyV028());if(!journal)return;
 if(!await roleMergeRollbackV028(journal))throw appError('上次合并的云端回滚尚未完成；请联网后重试同步。原角色和本机对话均已保留。');
}
async function mergeRoleChatsV028(sourceId,targetId,expected=null){
 await flushEdits();
 const execute=async()=>{
  await recoverRoleMergeV028();
  const plan=await roleMergePlanV028(sourceId,targetId);
  if(expected&&(JSON.stringify(plan.chats.map(row=>row.id).sort())!==JSON.stringify([...expected.localIds].sort())||JSON.stringify(plan.remote.map(row=>row.id).sort())!==JSON.stringify([...expected.remoteIds].sort())))
   throw appError('待移动的对话有变化，请重新打开合并面板确认数量。');
  const before=plan.chats.map(clone),after=before.map(chat=>({...clone(chat),characterId:targetId}));
  const targetRef=plan.remote.length?await mzEnsureCard(targetId):null;
  const journal={version:1,sourceId,targetId,stage:'prepared',at:iso(),operations:[]};
  const manifest=mzManifest?clone(mzManifest):null;
  for(const listed of plan.remote){
   const row=await mzApi('/chats/'+encodeURIComponent(listed.id));
   if(row.deleted||row.rev!==listed.rev)throw appError('云端对话刚有变化，请同步后重新合并。');
   const linked=manifest?.chats[listed.id],local=linked&&before.find(chat=>chat.id===linked.localId);
   if(local&&linked.digest&&await mzDigest(mzBody(local,listed.id,linked.characterRef))!==linked.digest)
    throw appError('有对话尚未同步，请先同步后再合并。');
   if(linked&&linked.rev!==row.rev)throw appError('云端版本较新，请先同步后再合并。');
   const body=local?mzBody(after.find(chat=>chat.id===local.id),listed.id,targetRef):{...clone(row.body),characterId:targetRef};
   journal.operations.push({id:listed.id,before:row,after:roleMergePayloadV028(row,body,targetRef),attempted:false});
  }
  if(journal.operations.length)await db.setMeta(roleMergeJournalKeyV028(),journal);
  try{
   for(const op of journal.operations){
    op.attempted=true;await db.setMeta(roleMergeJournalKeyV028(),journal);
    const saved=await mzApi('/chats/'+encodeURIComponent(op.id),'PUT',op.after);
    op.appliedRev=saved.rev;await db.setMeta(roleMergeJournalKeyV028(),journal);
    if(manifest.chats[op.id])manifest.chats[op.id]={...manifest.chats[op.id],characterRef:targetRef,rev:saved.rev,digest:await mzDigest(op.after.body)};
   }
   journal.stage='committed';
   await db.commitRoleMergeV028(before,after,mzMe?mzManifestKey:null,manifest,roleMergeJournalKeyV028(),journal);
   if(mzMe)mzManifest=manifest;
  }catch(error){
   journal.stage='rollback';
   const restored=await roleMergeRollbackV028(journal);
   throw appError(restored?'合并未完成，已回滚；原角色和所有对话均保留。':'合并未完成，本机对话未移动。云端回滚将在联网后重试，原角色已保留。');
  }
  await db.setMeta(roleMergeJournalKeyV028(),null).catch(()=>{});
  if(currentChat?.characterId===sourceId){
   const moved=after.find(chat=>chat.id===currentChat.id);
   if(moved){currentChat=moved;currentCharacter=plan.target;}
   else currentCharacter=await db.getCharacter(currentChat.characterId)||currentCharacter;
  }
  await reloadCharacters();await refreshList();renderAll();
  return {local:after.length,cloud:journal.operations.length};
 };
 const busy=operationBusy;operationBusy=true;
 try{return mzMe?await mzExclusive(execute):await execute();}
 finally{operationBusy=busy;updateButtons();}
}
async function openRoleMergeV028(source){
 const candidates=characters.filter(role=>role.id!==source.id&&!role.roleArchived);
 if(!candidates.length)throw appError('先创建或导入另一个角色。');
 const dialog=document.createElement('dialog');dialog.className='sheet role-merge-v028';
 const body=wsEl(dialog,'div',null,'dialog-body');wsEl(body,'h2','合并到……');
 wsEl(body,'p','把「'+(source.displayName||source.name)+'」的所有对话移到所选角色。对话内容保留；角色设定和陪伴记忆档案分别保留。');
 const select=wsEl(wsEl(body,'label','目标角色','field'),'select');
 candidates.sort((a,b)=>Number((b.displayName||b.name)===(source.displayName||source.name))-Number((a.displayName||a.name)===(source.displayName||source.name)));
 for(const role of candidates)select.add(new Option((role.displayName||role.name)+' · '+roleOriginV028(role).label+' · '+role.id.slice(-6),role.id));
 const preview=wsEl(body,'p','正在统计对话……','help');let seq=0,plan=null;
 const refresh=async()=>{const token=++seq;plan=null;preview.textContent='正在统计对话……';try{const next=await roleMergePlanV028(source.id,select.value);if(token!==seq)return;plan=next;preview.textContent='将移动 '+next.localCount+' 段本机对话；同时更新 '+next.cloudCount+' 段云端对话。';}catch(error){if(token!==seq)return;plan=null;preview.textContent=API.redact(error.message,keyFor());}};
 select.onchange=refresh;void refresh();
 wsButton(body,'移动这些对话',async()=>{
  if(!plan)throw appError('请等对话统计完成。');
  const targetId=plan.target.id,expected={localIds:plan.chats.map(row=>row.id),remoteIds:plan.remote.map(row=>row.id)};
  if(!await siteConfirm(preview.textContent+' 继续吗？','合并对话','合并'))return;
  const result=await mergeRoleChatsV028(source.id,targetId,expected);dialog.close();
  if(!source.builtIn&&!(await db.listChats({includeDeleted:true})).some(chat=>chat.characterId===source.id)&&await siteConfirm('对话已合并。是否把现在为空的原角色移入回收站？','删除空角色','移入回收站'))
   await roleWriteV027(source.id,role=>{role.roleArchived=iso();},'role-merge');
  await reloadCharacters();await wsGo('character/'+encodeURIComponent(targetId));showToast('已合并 '+result.local+' 段本机对话，并更新 '+result.cloud+' 段云端对话。');
 },'primary');
 wsButton(body,'取消',()=>dialog.close());dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
}
const roleMergeOldPassV028=mzPass;
mzPass=async function(){await recoverRoleMergeV028();return roleMergeOldPassV028();};
