/* O1: "恢复内置示范卡" in 设置 → 备份与恢复.
 * Start-up never replaces an existing id 'mizuki' record; this is the only way an
 * existing record takes the current built-in card. The built-in role is identified
 * by its id alone, never by a name. Chats and the companion archive are not touched.
 */
const builtinRestoreFieldsO1=['name','displayName','intro','od','cardV2','tracker','builtInRev'];
// A record without OD data (an older built-in) or with user edits is never "current":
// absent fields on both sides must not count as equal content.
function builtinCardCurrentO1(role,fresh=defaultCharacter()){
 if(!role||role.id!=='mizuki'||!role.avatar||role.cardEdited||!role.od||!role.cardV2||!role.tracker)return false;
 return builtinRestoreFieldsO1.every(key=>RoleFieldsC1.stable(role[key])===RoleFieldsC1.stable(fresh[key]));
}
async function restoreBuiltinCard(){
 if(!idle())return;
 await flushEdits();
 const fresh=defaultCharacter(),prev=await db.getCharacter('mizuki');
 if(!prev){
  await db.putCharacter(fresh);await reloadCharacters();
  showToast('已恢复内置示范卡（周迟）。');return;
 }
 // O6：内置角色可以删除（移入回收站）。这里把它从回收站放回角色库，走和回收站「恢复角色」相同的路径；不在同一步里替换设定。
 if(prev.roleArchived){
  if(await restoreLocalRoleV035(prev)==='waiting')return;
  const back=await db.getCharacter('mizuki');
  showToast(builtinCardCurrentO1(back,fresh)?'已把内置示范卡（周迟）从回收站恢复到角色库。':'已把内置角色从回收站恢复到角色库，设定保持删除前的样子。要换成当前版本的示范卡，请再点一次「恢复内置示范卡」。');
  return;
 }
 if(builtinCardCurrentO1(prev,fresh)){showToast('内置示范卡已经是当前版本，不需要恢复。');return;}
 const draft=RoleDraftC6.open(prev);
 if(draft.busy||RoleDraftC6.dirty(draft)||draft.note||(wsDirty&&currentCharacter?.id===prev.id)){
  showToast('这个角色还有未保存的修改。请先保存或放弃修改，再恢复内置示范卡。');return;
 }
 const generation=draft.generation;
 if(!await siteConfirm('用当前版本的内置示范卡（周迟）替换角色『'+(prev.displayName||prev.name)+'』的设定？聊天记录保留；替换前的设定会存进版本历史。','恢复内置示范卡','替换'))return;
 const draftUnchanged=()=>{
  RoleDraftC6.check(draft);
  if(draft.busy||draft.generation!==generation||RoleDraftC6.dirty(draft)||draft.note)throw appError('这个角色的修改草稿已改变，请先保存或放弃修改。');
 };
 // 1. Record the settings as they are now. Any failure stops here, before the replacement.
 draftUnchanged();
 let before;
 try{
  before=await db.updateCharacter(prev.id,(role,history)=>{
   if(RoleFieldsC1.stable(role)!==RoleFieldsC1.stable(prev))throw appError('角色内容已改变，请重新操作。');
   const entries=history?.length?history:[roleInitial(role,role.versionSource||'升级前原文')];
   const entry={number:entries.at(-1).number+1,at:iso(),source:'恢复内置示范卡前',note:'',card:roleSnapshot(role)};
   if(entries.at(-1).originals)entry.originals=entries.at(-1).originals;
   role.cardVersion=entry.number;
   return [entries[0],...entries.slice(1).slice(-29),entry];
  },roleHistoryKey(prev.id),'card-save');
  const kept=await db.getMeta(roleHistoryKey(prev.id));
  if(!before||kept?.at(-1)?.source!=='恢复内置示范卡前'||RoleFieldsC1.stable(kept.at(-1).card)!==RoleFieldsC1.stable(roleSnapshot(before)))throw appError('版本记录没有写入。');
 }catch(error){
  throw appError('没能把替换前的设定记进版本历史，已中止，角色没有被替换。\n'+safe(error?.message));
 }
 // 2. Replace the card through the same write path as "导入更新"; everything not named here is kept.
 draftUnchanged();
 const next=clone(before);
 for(const key of builtinRestoreFieldsO1)next[key]=clone(fresh[key]);
 if(!next.avatar)next.avatar=fresh.avatar;
 delete next.cardEdited;
 const saved=await roleSave(before,next,'导入更新','恢复内置示范卡',{expectedRole:before});
 try{RoleDraftC6.independent(draft,saved);}catch{}
 showToast('已换成当前版本的内置示范卡（周迟）。聊天记录没有改动；替换前的设定在这个角色的版本历史里。');
}
