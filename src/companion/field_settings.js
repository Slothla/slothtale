function applyCompanionFieldValues(character,fields){
 const settings={...character.companionSettings};
 for(const [key,value] of Object.entries(fields)){
  if(value===null)delete settings[key];else settings[key]=value;
 }
 character.companionSettings=settings;
}
async function writeCompanionFields(role,fields) {
 const stamp=Object.fromEntries(Object.keys(fields).map(key=>[key,iso()+'#'+uid()]));
 await queueWrite(()=>roleWriteV027(role.id,latest=>{
  if(latest.mode!=='companion')throw appError(t('这张角色卡已无法保存陪伴设置。请重新打开角色页。'));
  applyCompanionFieldValues(latest,fields);
  latest.companionFieldStamps={...latest.companionFieldStamps,...stamp};
 }));
 await SlothCloud.afterCompanionFieldsSaved(role.id,fields,stamp);
}
function fieldSaved(label){
 const status=wsEl(label,'small','','help companion-field-status');
 status.setAttribute('role','status');
 let timer;
 return (message,error=false)=>{
  clearTimeout(timer);
  status.classList.toggle('bad',error);status.textContent=message;
  if(!error)timer=setTimeout(()=>{if(status.textContent===message)status.textContent='';},2800);
 };
}
function autosaveCompanionField(label,input,role,key,read){
 const feedback=fieldSaved(label);
 let previous=input.value;
 const save=async(force=false)=>{
  if(!force&&input.value===previous&&input.validity.valid)return true;
  const draft=input.value;
  try{
   const value=read();
   input.removeAttribute('aria-invalid');
   await writeCompanionFields(role,{[key]:value});
   previous=draft;feedback(t('已保存'));return true;
  }catch(error){input.setAttribute('aria-invalid','true');feedback(safe(error.message),true);return false;}
 };
 input.addEventListener('blur',()=>void save());
 return save;
}
function companionAnniversaryValues(text){
 return text.split('\n').map(line=>line.trim()).filter(Boolean).map(line=>{
  const match=line.match(/^(\d{2}-\d{2}|\d{4}-\d{2}-\d{2})\s+(.+)$/);
  const full=match&&(match[1].length===5?'2000-'+match[1]:match[1]);
  if(!full||companionDate(full+'T12:00:00Z','UTC')!==full)throw appError(t("请检查纪念日格式：{line}",{line}));
  return {date:match[1],name:match[2]};
 });
}


const referenceRoleBytes=15*1024*1024;
function safePhotoReference(value){
 return typeof value==='string'&&value.length<=referenceRoleBytes&&attachmentDataPattern.test(value)?value:'';
}
async function readReferencePhoto(file) {
 const extension=attachmentExtension(file);
 if(!attachmentImageExt.test(extension))throw appError(t('添加 PNG、JPG、WebP 或 GIF 参考照。'));
 if(file.size>35*1024*1024)throw appError(t('图片超过 35 MB，缩小图片后再试。'));
 const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
 try{
  const canvas=document.createElement('canvas'),scale=Math.min(1,1536/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const context=canvas.getContext('2d',{alpha:false});
  context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);
  const data=canvas.toDataURL('image/jpeg',.9);
  const thumbCanvas=document.createElement('canvas'),factor=Math.min(1,256/Math.max(canvas.width,canvas.height));
  thumbCanvas.width=Math.max(1,Math.round(canvas.width*factor));thumbCanvas.height=Math.max(1,Math.round(canvas.height*factor));
  thumbCanvas.getContext('2d').drawImage(canvas,0,0,thumbCanvas.width,thumbCanvas.height);
  let thumb='';
  for(const quality of [.6,.4,.25,.12]){thumb=safeAttachmentThumb(thumbCanvas.toDataURL('image/jpeg',quality));if(thumb)break;}
  return {id:uid(),kind:'image',name:attachmentFileName(file,extension),data,mime:'image/jpeg',width:canvas.width,height:canvas.height,thumb};
 }finally{bitmap.close();}
}
function assertReferenceRoleSize(role){
 if(new TextEncoder().encode(JSON.stringify(role)).length>referenceRoleBytes)
  throw appError(t('角色与参考照的大小超过 15 MiB。请移除一张参考照或缩小图片后再保存。'));
}
let photoReferenceSelection=null;
function renderPhotoReferencePick(role,model){
 const host=$('photoReferencePick');host.replaceChildren();
 const purpose=photoReferencePurposeV024(model),max=purpose==='none'?0:purpose==='base'?1:model?.references||0;
 $('photoAppearanceEdit').hidden=purpose==='identity';$('photoAppearanceInput').value=photoAppearance(role).description;
 photoReferenceSelection={selected:new Map(),max};
 if(!max){host.hidden=true;return;}
 host.hidden=false;
 const list=wsEl(host,'div'),note=wsEl(host,'p','','help');
 const state=photoReferenceSelection;
 const render=()=>{
  list.replaceChildren();
  for(const [index,entry] of (purpose==='identity'?photoAppearance(role).references:[]).entries()){
   const src=safePhotoReference(entry.data)||safeAttachmentThumb(entry.thumb);if(!src)continue;
   const row=wsEl(list,'div',null,'photo-reference-row-v029'),label=wsEl(row,'label',null,'check'),checkbox=wsEl(label,'input');
   checkbox.type='checkbox';checkbox.checked=state.selected.has(entry.id);
   photoReferencePreviewButtonV029(row,entry,src,index);label.append(document.createTextNode(entry.label||entry.name||t('参考照 {n}',{n:companionDisplayCount(index+1)})));
   checkbox.onchange=()=>{
    if(checkbox.checked&&state.selected.size>=max){checkbox.checked=false;note.textContent=t("此模型最多使用 {max} 张参考照。",{max});return;}
    if(checkbox.checked)state.selected.set(entry.id,src);else state.selected.delete(entry.id);
    status();
   };
  }
  for(const [key,name] of state.temp||[])wsButton(list,t("移除临时图 {name}",{name}),()=>{state.temp.delete(key);state.selected.delete(key);render();});
  status();
 };
 const status=()=>{
  note.textContent=t('{count} / {max} 张参考照',{count:companionDisplayCount(state.selected.size),max:companionDisplayCount(max)})+(model?.minimum&&!state.selected.size?t(' · 请先在角色页添加参考照，或本次临时上传一张。'):'');
 };
 for(const entry of (purpose==='identity'?photoAppearance(role).references:[])){
  const src=safePhotoReference(entry.data)||safeAttachmentThumb(entry.thumb);
  if(src&&state.selected.size<max)state.selected.set(entry.id,src);
 }
 const picker=wsEl(host,'input');picker.type='file';picker.accept='image/png,image/jpeg,image/webp,image/gif';picker.multiple=true;picker.hidden=true;
 if(purpose==='base')wsEl(host,'p',t('上传一张底图来修改（可选）。结果会很接近原图。'),'help');
 wsButton(host,purpose==='base'?t('上传一张底图'):t('本次临时上传'),()=>picker.click());
 picker.onchange=async()=>{
  const files=[...picker.files];picker.value='';
  if(state.selected.size+files.length>max){note.textContent=t("此模型最多使用 {max} 张参考照。",{max});return;}
  $('photoStart').disabled=true;picker.disabled=true;
  try{
   const images=await Promise.all(files.map(readReferencePhoto));
   if(photoReferenceSelection!==state||!$('photoDialog').open)return;
   if(state.selected.size+images.length>max){note.textContent=t("此模型最多使用 {max} 张参考照。",{max});return;}
   state.temp??=new Map();
   for(const image of images){state.temp.set(image.id,image.name);state.selected.set(image.id,image.data);}
   render();
  }catch(error){note.textContent=safe(error.message)||t('无法读取参考照。');}
  finally{picker.disabled=false;$('photoStart').disabled=false;}
 };
 render();
}


