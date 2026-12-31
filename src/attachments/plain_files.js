// Only plain chats on the official endpoint can send a DeepSeek file reference.
const plainOfficial=p=>p.id==='deepseek'&&p.baseUrl===API.profiles.deepseek.baseUrl;
const plainRemoteFiles=rows=>rows.flatMap(m=>(m.attachments||[]).filter(plainRemote));
const plainFilesUrl=API.profiles.deepseek.baseUrl+'/files';
const plainFileBlock=a=>({type:'file',file_id:a.file_id});
const plainFileIds=messages=>messages.flatMap(m=>Array.isArray(m.content)?
 m.content.filter(b=>b.type==='file').map(b=>b.file_id):[]);
const plainFileProfile=(p,files)=>files.length&&plainOfficial(p)?{...p,model:'deepseek-flash'}:p;
const plainReattach=t('请重新添加文件，或移除引用后改用本机解析。');
function plainContent(m,images){
 const base=attachmentContent(m,m.content,images);
 if(m.role!=='user'||!m.attachments?.some(plainRemote))return base;
 const blocks=Array.isArray(base)?base:base?[{type:'text',text:base}]:[];
 return [...m.attachments.filter(plainRemote).map(plainFileBlock),...blocks];
}
function plainFileProblem(p,ids){
 if(!ids.length)return '';
 if(!plainOfficial(p))return t('当前服务商无法读取 DeepSeek 文件。请切回 DeepSeek 官方。{hint}',{hint:plainReattach});
 if(ids.length>20)return t('一次请求最多引用 20 个文档。请减少附件、整理记忆或开新对话。');
 if(ids.some(id=>!id))return t('DeepSeek 文件引用已失效。{hint}',{hint:plainReattach});
 return '';
}
function plainFileError(chat,error){
 const text=[error.code,error.message,error.detail].join(' ');
 if(error.status===400&&/context.length|context window|maximum context|上下文/i.test(text))return plainLimitError(chat);
 if(error.status===404||[400,403,410,422].includes(error.status)&&/file|document|文件|文档/i.test(text))
  return appError(t("DeepSeek 无法读取文件，引用可能已失效或文档文字合计超过 8 MiB。{plainReattach}",{plainReattach}));
 return error;
}
// Only total prompt usage is reported. Charge the residual to the referenced files,
// keeping these estimates outside attachments (their bytes are part of the proof).
function plainCalibrate(chat,messages,ids,total){
 if(!Number.isFinite(total)||total<=0)return;
 const zero=Object.fromEntries(ids.map(id=>[id,0]));
 const remainder=Math.max(ids.length,total-plainTokens(messages,zero));
 const estimates=chat.plainFileTokens??={};
 const unknown=ids.filter(id=>!estimates[id]);
 const known=ids.reduce((n,id)=>n+(estimates[id]||0),0);
 const initial=unknown.length?Math.max(1,(remainder-known)/unknown.length):0;
 const weight=id=>estimates[id]??initial;
 const sum=ids.reduce((n,id)=>n+weight(id),0);
 Object.assign(estimates,Object.fromEntries(ids.map(id=>[id,Math.max(1,Math.round(remainder*weight(id)/sum))])));
}

function plainUploadSpec(file,mode){
 const ext=attachmentExtension(file);
 const text=attachmentTextExt.test(ext),data=text||/^(xlsx?|epub|mobi)$/.test(ext);
 const image=attachmentImageExt.test(ext)||/^(bmp|tiff?)$/.test(ext);
 if(!data&&!image&&!/^(pdf|docx?|pptx?)$/.test(ext))throw appError(t('文件格式不支持，请换用文档、图片、文本、表格或电子书。'));
 const max=data?32:image?64:100;
 if(file.size>max*1048576)throw appError(t("文件过大，此类文件上限为 {max} MiB。",{max}));
 if(text&&file.size>8*1048576)throw appError(t('文本内容超过 8 MiB。'));
 return {name:attachmentFileName(file,ext),purpose:data?'user_data':mode,size:file.size};
}
function plainUploadFailure(status){
 return ({
  400:t('文件格式不支持、文件有密码、超过 1000 页或文本超过 8 MiB。'),
  401:t('DeepSeek 鉴权失败，请检查连接设置。'),403:t('DeepSeek 拒绝访问，请检查账号权限。'),
  408:t('上传超时。'),413:t('文件过大，请缩小后再试。'),429:t('同时上传的文件太多，请稍后再试。'),
  500:t('文件解析不完整。'),503:t('服务繁忙，请稍后再试。'),504:t('文件解析超时。')
 })[status]||t('上传失败，请检查网络和文件格式。');
}
async function pickPlainAttachment(local){
 const chat=currentChat;
 const route=await askChoice(t('添加附件'),t('默认在本机读取。'),[
  ['yes',t('本机解析')],['remote',t('交给 DeepSeek 解析')],['cancel',t('取消')]]);
 if(route.value==='yes'){local.click();return;}
 if(route.value!=='remote')return;
 const mode=await askChoice(t('交给 DeepSeek 解析'),t('文档和图片可选解析方式。文本、表格和电子书自动按纯文本或 Markdown 读取。'),[
  ['text_recognition',t('只要文字')],['rich_layout_recognition',t('带图')],['cancel',t('取消')]]);
 if(mode.value==='cancel')return;
 const picker=document.createElement('input');
 picker.type='file';picker.multiple=true;
 picker.accept=attachmentAccept+',.doc,.ppt,.pptx,.xls,.xlsx,.epub,.mobi,.bmp,.tif,.tiff';
 picker.onchange=()=>runUI(()=>addPlainUploads(chat,Array.from(picker.files),mode.value));
 picker.click();
}
async function addPlainUploads(chat,files,mode){
 if(!files.length||chat!==currentChat||!plainOfficial(chatProfile(chat)))return;
 if(!keyFor(API.profiles.deepseek))throw appError(t('请先在 DeepSeek 官方设置里填写 API Key。'),'CONNECTION');
 // 每段对话第一次上传都提醒一次（用户要求）。本机不留副本，远端文件没了要用户自己重新添加。
 if(!chat.plainFilesAccepted){
  if(!await siteConfirm(t('文件会保存在 DeepSeek，默认永久有效。文档未说明删除后保留多久。原文件和解析结果不能下载。\n本机不留副本：文件如果在 DeepSeek 那边没了，需要你重新添加原文件，原文件请自己留好。\n文档解析成功按页收费，纯文本、表格和电子书上传免费。每次引用（含记忆整理）按输入 token 计费。\n取消等待后，服务器仍可能完成解析、保存并收费。'),t('上传到 DeepSeek'),t('同意并上传'),{danger:true}))return;
  chat.plainFilesAccepted=true;await persistChat(chat);
 }
 const {dialog,body,close}=companionFeedbackDialog(t('交给 DeepSeek 解析'));
 const status=wsEl(body,'p',null,'plain-summary'),progress=wsEl(body,'progress');
 dialog.id='plainUpload';status.setAttribute('role','status');
 const cancel=wsEl(wsEl(body,'div',null,'actions'),'button',t('取消'));cancel.type='button';
 close.onclick=()=>cancel.click();
 const errors=[];
 try{
  dialog.showModal();
  for(const file of files){
   if(attachmentItems(chat).length>=6){errors.push(t('一条消息最多添加 6 个附件。'));break;}
   if(chat!==currentChat||!plainOfficial(chatProfile(chat)))break;
   try{
    const spec=plainUploadSpec(file,mode);
    const id=await uploadPlainFile(file,spec,dialog,status,progress,cancel);
    if(!id){errors.push(t('已取消等待。DeepSeek 仍可能完成解析、保存并收费。'));break;}
    setAttachmentItems(chat,[...attachmentItems(chat),{...spec,id:uid(),kind:'deepseek-file',file_id:id}]);
   }catch(error){
    const ext=attachmentExtension(file);
    const local=attachmentTextExt.test(ext)||attachmentImageExt.test(ext)||['docx','pdf'].includes(ext);
    errors.push(local?t('{file}：{message}也可以改用本机解析。',{file:attachmentFileName(file,ext),message:error.message}):t('{file}：{message}',{file:attachmentFileName(file,ext),message:error.message}));
   }
  }
 }finally{dialog.close();}
 $('attachmentError').hidden=!errors.length;
 $('attachmentError').textContent=errors.join('\n');
}
function uploadPlainFile(file,spec,dialog,status,progress,cancel){
 const body=new FormData();
 body.append('purpose',spec.purpose);
 body.append('file',file);
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  xhr.open('POST',plainFilesUrl);
  xhr.setRequestHeader('Authorization','Bearer '+keyFor(API.profiles.deepseek));
  xhr.responseType='json';
  xhr.timeout=spec.purpose==='user_data'?610000:250000;
  progress.value=0;status.textContent=t('正在上传 {name}',{name:spec.name});
  xhr.upload.onprogress=e=>{
   if(e.lengthComputable){progress.value=e.loaded/e.total;status.textContent=t('正在上传 {percent}%',{percent:Math.floor(progress.value*100)});}
  };
  xhr.upload.onload=()=>{progress.removeAttribute('value');status.textContent=t('DeepSeek 正在解析 {name}',{name:spec.name});};
  cancel.onclick=()=>xhr.abort();
  dialog.oncancel=e=>{e.preventDefault();xhr.abort();};
  xhr.onabort=()=>resolve(null);
  xhr.ontimeout=()=>reject(appError(t('上传或解析超时。')));
  xhr.onerror=()=>reject(appError(plainUploadFailure(0)));
  xhr.onload=()=>{
   if(xhr.status>=200&&xhr.status<300&&xhr.response?.id)resolve(xhr.response.id);
   else reject(appError(plainUploadFailure(xhr.status)));
  };
  xhr.send(body);
 });
}

// Confirm before changing local data, then delete remotely only after local persistence.
async function plainRemoval(chat,rows,message,title,label,options){
 const ids=chat.plain?[...new Set(plainRemoteFiles(rows).map(a=>a.file_id))]:[];
 if(!ids.length)return await siteConfirm(message,title,label,options)?[]:null;
 const answer=await askChoice(title||t('确认操作'),t('{message}\n远端删除无法撤销，其他分支和恢复副本里的相同引用也会失效。',{message}),
  [['cancel',t('取消')],['yes',label||t('确认')]],{deleteFiles:ids.length,danger:true});
 return answer.value==='yes'?(answer.remember?ids:[]):null;
}
async function deletePlainFiles(ids){
 const key=keyFor(API.profiles.deepseek);
 let failed=0;
 for(const id of ids){
  try{
   if(!key){failed++;continue;}
   const response=await fetch(plainFilesUrl+'/'+encodeURIComponent(id),{method:'DELETE',redirect:'error',
    credentials:'omit',headers:{Authorization:'Bearer '+key}});
   if(!response.ok&&response.status!==404)failed++;
  }catch{failed++;}
 }
 if(failed)showError(appError(t("有 {failed} 个 DeepSeek 文件未能删除，请检查官方连接设置并在 DeepSeek 端处理。",{failed})));
}
