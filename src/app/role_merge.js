/* v0.28 E: local conversation moves. Remote planning and compensation are delegated to the site module. */
// Journal of the base-only merge path. Site builds run their own path for every account state.
const roleMergeLocalJournalKeyV028='roleMergeV028:local';
async function roleMergeLocalPlanV028(sourceId,targetId){
 if(sourceId===targetId)throw appError('请选择另一个角色。');
 const source=await db.getCharacter(sourceId),target=await db.getCharacter(targetId);
 if(!source||!target||target.roleArchived)throw appError('角色不存在或已移入回收站。');
 const rows=(await db.listChats({includeDeleted:true})).filter(row=>row.characterId===sourceId);
 const chats=[];for(const row of rows){const chat=await db.getChat(row.id);if(!chat)throw appError(/*@if:site*/'有对话尚未完整下载，请同步后重试。'/*@else*/'有对话读取失败，请刷新页面后重试。'/*@endif*/);chats.push(chat);}
 return {source,target,chats,localCount:chats.length};
}
async function roleMergePlanV028(sourceId,targetId){
 return SlothCloud.extendRoleMergePlan(await roleMergeLocalPlanV028(sourceId,targetId));
}
// Same traversal as the account rollback: spread, reverse, read each entry outside the try block.
async function roleMergeLocalRollbackV028(journal){
 if(journal.stage==='committed'){await db.setMeta(roleMergeLocalJournalKeyV028,null);return true;}
 let failed=false;
 for(const op of [...journal.operations].reverse()){
  if(!op.attempted)continue;
  // No server is reachable from the local path, so an attempted remote write cannot be compensated here.
  failed=true;
 }
 if(failed){await db.setMeta(roleMergeLocalJournalKeyV028,journal);return false;}
 await db.setMeta(roleMergeLocalJournalKeyV028,null);return true;
}
async function recoverRoleMergeLocalV028(){
 const journal=await db.getMeta(roleMergeLocalJournalKeyV028);if(!journal)return;
 if(!await roleMergeLocalRollbackV028(journal))throw appError(/*@if:site*/'上次合并的云端回滚尚未完成；请联网后重试同步。原角色和本机对话均已保留。'/*@else*/'上次合并没有完成。原角色和本机对话均已保留，请刷新页面后重试。'/*@endif*/);
}
async function roleMergeFinishV028(sourceId,plan,after){
 if(currentChat?.characterId===sourceId){
  const moved=after.find(chat=>chat.id===currentChat.id);
  if(moved){currentChat=moved;currentCharacter=plan.target;}
  else currentCharacter=await db.getCharacter(currentChat.characterId)||currentCharacter;
 }
 await reloadCharacters();await refreshList();renderAll();
}
async function mergeRoleChatsLocalV028(sourceId,targetId,expected){
 await recoverRoleMergeLocalV028();
 const plan=await roleMergePlanV028(sourceId,targetId);
 if(expected&&(JSON.stringify(plan.chats.map(row=>row.id).sort())!==JSON.stringify([...expected.localIds].sort())||JSON.stringify(plan.remote.map(row=>row.id).sort())!==JSON.stringify([...expected.remoteIds].sort())))
  throw appError('待移动的对话有变化，请重新打开合并面板确认数量。');
 const before=plan.chats.map(clone),after=before.map(chat=>({...clone(chat),characterId:targetId}));
 const journal={version:1,sourceId,targetId,stage:'prepared',at:iso(),operations:[]};
 try{
  journal.stage='committed';
  await db.commitRoleMergeV028(before,after,null,null,roleMergeLocalJournalKeyV028,journal);
 }catch(error){
  journal.stage='rollback';
  await db.setMeta(roleMergeLocalJournalKeyV028,null);
  throw appError('合并未完成，已回滚；原角色和所有对话均保留。');
 }
 await db.setMeta(roleMergeLocalJournalKeyV028,null).catch(()=>{});
 await roleMergeFinishV028(sourceId,plan,after);
 return {local:after.length,cloud:0};
}
async function mergeRoleChatsV028(sourceId,targetId,expected=null){
 await flushEdits();
 const busy=operationBusy;operationBusy=true;
 try{return await SlothCloud.executeRoleMerge(sourceId,targetId,expected,()=>mergeRoleChatsLocalV028(sourceId,targetId,expected));}
 finally{operationBusy=busy;updateButtons();}
}
async function openRoleMergeV028(source){
 const expectedLife=await roleLifecycleExpectedV035(source);
 const candidates=characters.filter(role=>role.id!==source.id&&!role.roleArchived&&role.mode!=='plain');
 if(!candidates.length)throw appError('先创建或导入另一个角色。');
 const dialog=document.createElement('dialog');dialog.className='sheet role-merge-v028';
 const body=wsEl(dialog,'div',null,'dialog-body');wsEl(body,'h2','合并到……');
 wsEl(body,'p','把「'+(source.displayName||source.name)+'」的所有对话移到所选角色。对话内容保留；角色设定和陪伴记忆档案分别保留。');
 const select=wsEl(wsEl(body,'label','目标角色','field'),'select');
 candidates.sort((a,b)=>Number((b.displayName||b.name)===(source.displayName||source.name))-Number((a.displayName||a.name)===(source.displayName||source.name)));
 for(const role of candidates)select.add(new Option((role.displayName||role.name)+' · '+roleOriginV028(role).label+' · '+role.id.slice(-6),role.id));
 const preview=wsEl(body,'p','正在统计对话……','help');let seq=0,plan=null;
 const refresh=async()=>{const token=++seq;plan=null;preview.textContent='正在统计对话……';try{const next=await roleMergePlanV028(source.id,select.value);if(token!==seq)return;plan=next;preview.textContent=SlothCloud.formatRoleMergePreview(next,'将移动 '+next.localCount+' 段本机对话。');}catch(error){if(token!==seq)return;plan=null;preview.textContent=API.redact(error.message,keyFor());}};
 select.onchange=refresh;void refresh();
 wsButton(body,'移动这些对话',async()=>{
  if(!idle())return;
  if(!plan)throw appError('请等对话统计完成。');
  const targetId=plan.target.id,expected={localIds:plan.chats.map(row=>row.id),remoteIds:plan.remote.map(row=>row.id)};
  if(!await siteConfirm(preview.textContent+' 继续吗？','合并对话','合并'))return;
  const result=await mergeRoleChatsV028(source.id,targetId,expected);dialog.close();
  if(!source.builtIn&&!(await db.listChats({includeDeleted:true})).some(chat=>chat.characterId===source.id)&&await siteConfirm('对话已合并。是否把现在为空的原角色移入回收站？','删除空角色','移入回收站'))
   await archiveLocalRoleV035(source,expectedLife);
  await reloadCharacters();await wsGo('character/'+encodeURIComponent(targetId));showToast(SlothCloud.formatRoleMergeResult(result,'已合并 '+result.local+' 段本机对话。'));
 },'primary');
 wsButton(body,'取消',()=>dialog.close());dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
}
