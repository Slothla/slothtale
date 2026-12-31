async function renderCompanionCloudSnapshots(host,c){
 if(!db.listCompanionSnapshots)return;
 await SlothCloud.renderCompanionRemoteRecovery(host,c);
 const records=await db.listCompanionSnapshots(c.id);
 if(!records.length)return;
 const detail=wsEl(host,'details',null,'companion-cloud-snapshots');wsEl(detail,'summary',/*@if:site*/t('云同步恢复点（{n}）',{n:companionDisplayCount(records.length)})/*@else*/t('自动恢复点（{n}）',{n:companionDisplayCount(records.length)})/*@endif*/);
 for(const record of records){
  const row=wsEl(detail,'details');wsEl(row,'summary',(record.createdAt||'')+' · '+record.reason);
  wsEl(row,'pre',JSON.stringify(record.archive,null,2));
  wsButton(row,t('恢复这份档案'),async()=>{
   if(!idle())return;
   if(!await siteConfirm(t('用这份恢复点替换当前记忆档案？当前档案也会先保留一份恢复点。'),t('恢复记忆档案'),t('恢复')))return;
   const current=await getCompanionArchive(c.id);await db.saveCompanionSnapshot(c.id,current,SnapshotReason.restoreArchive);
   await changeCompanionArchive(c.id,target=>{for(const key of Object.keys(target))delete target[key];Object.assign(target,clone(record.archive));});
   await wsRender();showToast(t('记忆档案已恢复。'));
  });
  wsButton(row,t('删除这份恢复点'),async()=>{
   if(!await siteConfirm(t('删除这份档案恢复点？'),t('删除恢复点'),t('删除'),{danger:true}))return;
   await db.deleteCompanionSnapshot(record.id);await wsRender();
  });
 }
}

/* Module F. ZIP handles/references are ephemeral; only opted-in thumbnails persist. */
const gptImageRefsV022=new WeakMap(),gptImageZipsV022=new WeakMap(),gptImageIndexesV022=new WeakMap();
const gptImageResourceLimitV022=35*1024*1024,gptImageObjectReserveV022=64*1024;
function gptAssetIdV022(value) {
 if(typeof value!=='string')return '';
 // Only known file-IDs, with an optional export URI prefix. Never fetch a URL.
 return /^(?:sediment:\/\/)?(file[-_][A-Za-z0-9]+)$/.exec(value)?.[1]||'';
}
function gptImageRefsFromPartsV022(parts,meta={}) {
 const refs=[],known=new Set();
 const add=part=>{
  if(!part||typeof part!=='object')return;
  const type=safe(part.content_type||part.type),mime=part.mime_type||part.mimeType||'';
  if(!/image/i.test(type)&&!/^image\//i.test(mime))return;
  const id=[part.asset_pointer,part.image_asset_pointer,part.file_id,part.id].map(gptAssetIdV022).find(Boolean)||'';
  if(!id||!known.has(id)){refs.push(id);if(id)known.add(id);}
 };
 parts.forEach(add);
 // Match the existing parser's metadata gate: unnamed metadata was never
 // rendered as a placeholder, so do not silently invent one during recovery.
 for(const part of Array.isArray(meta.attachments)?meta.attachments:[])if(part?.name||part?.file_name||part?.filename)add(part);
 return refs;
}
function rememberGPTImageRefsV022(message,refs) {
 if(!message||!refs.length)return;
 const prior=gptImageRefsV022.get(message)||[],seen=new Set(prior.filter(Boolean));
 gptImageRefsV022.set(message,[...prior,...refs.filter(id=>!id||!seen.has(id)&&(seen.add(id),true))]);
}
function gptImageIndexV022(zip) {
 if(!zip)return new Map();
 if(gptImageIndexesV022.has(zip))return gptImageIndexesV022.get(zip);
 const index=new Map();
 for(const name of zip.names){
  if(name.endsWith('/'))continue;
  const base=name.split('/').at(-1);
  // Match a complete alphanumeric file-ID token, not file-abc inside file-abc123.
  for(const match of base.matchAll(/(?:^|[^A-Za-z0-9])file[-_][A-Za-z0-9]+/g)){
   const id=match[0].slice(match[0].search(/file[-_]/));
   const names=index.get(id)||[];if(!names.includes(name))names.push(name);index.set(id,names);
  }
 }
 gptImageIndexesV022.set(zip,index);return index;
}
function gptImagePlanV022(session) {
 const zip=gptImageZipsV022.get(session),index=gptImageIndexV022(zip),items=[];
 for(const [messageIndex,message] of session.messages.entries()){
  for(const id of gptImageRefsV022.get(message)||[]){
   const names=id?index.get(id)||[]:[];
   items.push({messageIndex,id,name:names.length===1?names[0]:'',reason:names.length>1?'ambiguous':names.length?'':'missing'});
  }
 }
 return {zip,items};
}
function gptImageEstimateV022(sessions) {
 let requested=0,matched=0;
 for(const session of sessions.filter(s=>s.source==='gpt')){
  const plan=gptImagePlanV022(session);requested+=plan.items.length;matched+=plan.items.filter(item=>item.name).length;
 }
 return {requested,matched,bytes:matched*(40023+350)};
}
function gptImageMimeV022(bytes) {
 if(!bytes)return '';
 if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))return 'image/png';
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
 if(bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP')return 'image/webp';
 if(bytes.length>=6&&['GIF87a','GIF89a'].includes(String.fromCharCode(...bytes.slice(0,6))))return 'image/gif';
 return '';
}
function gptImageSizeV022(bytes) {
 return bytes<1024*1024?(bytes/1024).toFixed(0)+' KiB':(bytes/1024/1024).toFixed(2)+' MiB';
}
function renderGPTImageChoiceV022(host,selections) {
 if(!importState.sessions.some(s=>s.source==='gpt'))return {update(){},busy(){}};
 const section=wsEl(host,'section',null,'gpt-image-choice-v022');
 const label=wsEl(section,'label',null,'check'),input=wsEl(label,'input');
 input.type='checkbox';input.id='icRestoreImages';input.checked=exportSelection.restoreImages===true;
 label.append(document.createTextNode(t('恢复聊天里的图片（只存缩略图）')));
 const estimate=wsEl(section,'p','','help');estimate.id='icRestoreImagesEstimate';
 const update=()=>{
  estimate.hidden=!input.checked;if(!input.checked)return;
  const value=gptImageEstimateV022(selections());
  estimate.textContent=t('选中对话共引用 {requested} 张图片，文件名能匹配 {matched} 张；缩略图预计不超过 {size}。继续时检查格式；未匹配、重名或不支持的资源会保留 [图片] 占位。',{requested:companionDisplayCount(value.requested),matched:companionDisplayCount(value.matched),size:gptImageSizeV022(value.bytes)});
 };
 input.onchange=()=>{exportSelection.restoreImages=input.checked;update();};update();
 return {update,busy(value){input.disabled=value;}};
}
async function restoreGPTExportImagesV022(sessions,progress=()=>{},limit=cloudChatObjectLimit) {
 const restored=[];
 for(const session of sessions){
  if(session.source!=='gpt'){restored.push(session);continue;}
  const plan=gptImagePlanV022(session),messages=session.messages.map(m=>({...m}));
  const report={requested:plan.items.length,matched:0,restored:0,missing:0,ambiguous:0,unknown:0,failed:0,oversized:0,capacity:0,bytes:0};
  // Count the actual transcript shape, including per-message provenance, and
  // leave a small reserve for future title changes / sync identifiers.
  let used=cloudJsonBytes(makeSourceTranscript('00000000-0000-0000-0000-000000000000',session.title,normalizeTimeline([session]).messages,true))+gptImageObjectReserveV022;
  let full=used>=limit;
  for(const [at,item] of plan.items.entries()){
   progress(t('正在恢复《{title}》的图片 {current}/{total}…',{title:session.title,current:companionDisplayCount(at+1),total:companionDisplayCount(plan.items.length)}));
   if(!item.name){report[item.reason]++;continue;}
   report.matched++;
   if(full){report.capacity++;continue;}
   if(plan.zip.size(item.name)>gptImageResourceLimitV022){report.oversized++;continue;}
   try{
    const bytes=await plan.zip.bytes(item.name,gptImageResourceLimitV022),mime=gptImageMimeV022(bytes);
    if(!mime){report.unknown++;continue;}
    const extension=mime.slice('image/'.length),file=new Blob([bytes],{type:mime});
    // Reuse the shipped v0.19 compression/thumbnail pipeline. Neither the ZIP
    // body nor its normalized full-resolution data URL is stored in a message.
    const image=await readAttachmentImage(file,extension,256),thumb=await makeAttachmentThumb(image.data);
    if(!safeAttachmentThumb(thumb)){report.failed++;continue;}
    const attachment={id:uid(),kind:'image',source:'chatgpt-import',name:'聊天图片.jpg',caption:'[图片]',mime:'image/jpeg',
     thumb,thumbTried:true,width:image.width,height:image.height};
    const added=cloudJsonBytes(attachment)+20;
    if(used+added>limit){full=true;report.capacity++;continue;}
    const message=messages[item.messageIndex];
    message.attachments=[...(message.attachments||[]),attachment];used+=added;report.bytes+=added;report.restored++;
   }catch{report.failed++;}
  }
  restored.push({...session,messages,report:{...session.report,images:report}});
 }
 return restored;
}
function renderGPTImageReportV022(host,records) {
 if(!records?.length)return;
 const section=wsEl(host,'div',null,'gpt-image-report-v022');
 for(const row of records){
  wsEl(section,'p',t('《{title}》：已恢复 {restored}/{requested} 张图片（只存缩略图，约 {size}）。',{title:row.title,restored:companionDisplayCount(row.restored),requested:companionDisplayCount(row.requested),size:gptImageSizeV022(row.bytes)}));
  const skipped=[[t('未匹配'),row.missing],[t('匹配不唯一'),row.ambiguous],[t('未知格式'),row.unknown],[t('资源超过 35 MiB'),row.oversized],[t('读取或解码失败'),row.failed]].filter(([,n])=>n);
  if(skipped.length)wsEl(section,'p',t('{items}，已保留 [图片] 占位。',{items:skipped.map(([label,n])=>t('{label} {n} 张',{label,n:companionDisplayCount(n)})).join(slothLanguage==='en'?'; ':'；')}),'help');
  if(row.capacity)wsEl(section,'p',t('《{title}》对话有 {n} 张图片未恢复（容量）。',{title:row.title,n:companionDisplayCount(row.capacity)}),'help');
 }
}
function renderGPTReviewImagesV022(host,job) {
 host.querySelector('.gpt-image-report-v022')?.remove();
 if(job.report?.images)renderGPTImageReportV022(host,[{title:job.title,...job.report.images}]);
}

