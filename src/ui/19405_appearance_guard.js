/* v0.28: protect appearance at the atomic character-write boundary. No image bytes in logs. */
const MizukiAppearanceGuardV028=(()=>{
 const key='appearance-write-log-v028',limit=200;
 const copy=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
 const text=value=>typeof value==='string'?value:'';
 function stats(role){const a=role?.photoAppearance||{};return {references:Array.isArray(a.references)?a.references.length:0,descriptionLength:text(a.description).length,styleLength:text(a.style).length,photoReferenceStamp:text(role?.photoReferenceStamp)};}
 function allowed(source,options,field){
  return source==='appearance-save'||source==='appearance-remove'||(source==='cloud-update'||source==='role-edit')&&Array.isArray(options?.appearanceFields)&&options.appearanceFields.includes(field)||source==='version-restore'&&
   (Array.isArray(options?.appearanceFields)?options.appearanceFields.includes(field):options?.restoreAppearance===true);
 }
 function protect(before,next,source='character-write',options={}){
  const blocked=[];
  if(before){
   const old=before.photoAppearance||{},value=next.photoAppearance||{},out={...value};
   if(!allowed(source,options,'references')&&(Array.isArray(value.references)?value.references.length:0)<(Array.isArray(old.references)?old.references.length:0)){out.references=copy(old.references);blocked.push('references');}
   for(const field of ['description','style'])if(!allowed(source,options,field)&&text(old[field]).trim()&&!text(value[field]).trim()){out[field]=old[field];blocked.push(field);}
   if(blocked.length){next.photoAppearance=out;if(before.photoReferenceStamp!==undefined)next.photoReferenceStamp=before.photoReferenceStamp;else delete next.photoReferenceStamp;}
  }
  return blocked;
 }
 function entry(before,attempt,next,source,blocked=[],extra={}){
  const old=before?.photoAppearance||{},after=next?.photoAppearance||{},attempted=attempt?.photoAppearance||{};
  const changed=stats(before).references!==stats(next).references||text(old.description)!==text(after.description)||text(old.style)!==text(after.style)||text(before?.photoReferenceStamp)!==text(next?.photoReferenceStamp);
  if(!changed&&!blocked.length&&!extra.operation)return null;
  return {at:new Date().toISOString(),characterId:text(next?.id||before?.id),source:text(source).slice(0,80),before:stats(before),attempted:stats(attempt),after:stats(next),blocked:blocked.length>0,blockedFields:[...blocked],...extra};
 }
 function append(tx,record){if(!record)return;const store=tx.objectStore('meta'),read=store.get(key);read.onsuccess=()=>{const rows=Array.isArray(read.result?.value)?read.result.value:[];store.put({key,value:[...rows,record].slice(-limit)});};}
 function notify(record){if(record?.blocked&&typeof dispatchEvent==='function')dispatchEvent(new CustomEvent('mizuki-appearance-protected-v028',{detail:{characterId:record.characterId,source:record.source}}));}
 return {key,limit,stats,protect,entry,append,notify,copy};
})();
globalThis.MizukiAppearanceGuardV028=MizukiAppearanceGuardV028;
if(typeof module!=='undefined'&&module.exports)module.exports=MizukiAppearanceGuardV028;

async function showAppearanceLogV028(){
 const rows=await db.getMeta(MizukiAppearanceGuardV028.key)||[],{dialog,body}=companionFeedbackDialog(t('参考照与外貌写入记录'));
 wsEl(body,'p',t('最近 200 条记录只含数量、文字长度、来源和时间，不含图片、描述原文或 Key。'),'help');
 if(!rows.length)wsEl(body,'p',t('暂时没有外貌写入记录。'),'help');
 for(const row of [...rows].reverse()){
  const d=wsEl(body,'details',null,'advanced');wsEl(d,'summary',(slothLanguage==='en'?fmtDateTime(row.at):localTimeV0282(row.at))+' · '+row.source+(row.blocked?t(' · 已拦下清空'):''));
  wsEl(d,'pre',JSON.stringify(row,null,2),'hidden-field');
 }
 wsButton(body,t('导出记录'),()=>downloadJSON(rows,'SlothTale_appearance_log.json'));
 dialog.showModal();
}
if(typeof addEventListener==='function')addEventListener('mizuki-appearance-protected-v028',event=>{
 if(typeof showToast==='function')showToast(t('已保留参考照（{origin} 试图清空它）',{origin:event.detail?.source||t('某功能')}));
});


