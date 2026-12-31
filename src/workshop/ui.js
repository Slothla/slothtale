// Format display values only. Keep the original ungrouped Chinese counts and fixed prices.
function workshopNumber(n){
 return slothLanguage==='zh'?String(n):fmtCount(n);
}
function workshopPrice(value,digits=5){
 return slothLanguage==='zh'?value.toFixed(digits):fmtNumber(value,{minimumFractionDigits:digits,maximumFractionDigits:digits});
}
function workshopDate(value){
 if(slothLanguage==='zh'||!value)return value;
 // Source dates are calendar days. Keep UTC timestamps and their precision intact.
 const [day,time]=value.split('T');
 const date=fmtDate(day+'T12:00:00');
 return time?date+' '+time:date;
}
function workshopEstimate(price){
 return Number.isFinite(price)?t('参考费用 US$0–{amount}。',{amount:workshopPrice(price)}):t('单价未知，无法估算费用。');
}

// A single native modal, including when opened over the quick creation preview.
let openWorkshop;
function bindWorkshop(){
 if(openWorkshop)return;
 const dialog=$('cardWorkshop'),key='sloth-workshop-review-v1';
 const header=wsEl(dialog,'header'),heading=wsEl(header,'div');
 const area=wsEl(heading,'small',t('创作工坊'));
 let rebuild,rebuilding=false;
 const title=wsEl(heading,'h2',t('卡体检'));title.id='workshopTitle';title.tabIndex=-1;
 const close=button(header,t('关闭'),leave);
 const body=wsEl(dialog,'section'),status=wsEl(body,'p',null,'wk-status'),content=wsEl(body,'div',null,'wk-stack');
 status.setAttribute('role','status');status.tabIndex=-1;
 const notice=wsEl(body,'small');
 let engine,draft,entry,pending,committing=false,stored=true;
 function button(parent,label,action,klass){
  const b=wsEl(parent,'button',label,klass);
  b.type='button';b.onclick=action;return b;
 }
 function layout(label,message=''){
  title.textContent=label;content.replaceChildren();status.textContent=message;
  body.scrollTop=0;
  if(dialog.open)title.focus({preventScroll:true});
  return content;
 }
 function tell(message){
  status.textContent=message;body.scrollTop=0;status.focus({preventScroll:true});
 }
 function viewport(){
  const view=window.visualViewport;
  dialog.style.setProperty('--wk-height',(view?.height??innerHeight)+'px');
  dialog.style.setProperty('--wk-top',(view?.offsetTop??0)+'px');
 }
 function leave(){
  if(committing)return;
  if(rebuilding)rebuild.close();
  pending?.abort();pending=null;dialog.close();entry?.focus({preventScroll:true});
  content.replaceChildren();
  window.visualViewport?.removeEventListener('resize',viewport);
  window.visualViewport?.removeEventListener('scroll',viewport);
 }
 dialog.oncancel=e=>{e.preventDefault();leave();};
 dialog.onkeydown=e=>e.stopPropagation();
 window.addEventListener('hashchange',()=>{if(dialog.open)leave();});
 function storageNotice(){
  const message=stored?t('只在此浏览器暂存一份体检草稿，关闭后可继续。'):
   t('浏览器无法暂存。关闭面板仍可继续，刷新或离开网站会丢失最新修改，请先复制。');
  notice.textContent=message;
 }
 function save(){
  const {model,...state}=draft;
  // An unvalidated dialogue response can echo any part of a conversation. Keep that copy in memory.
  if(state.failure?.dialogue)state.failure={...state.failure,raw:'',summary:''};
  if(state.reviewChat&&state.discarded)state.discarded=state.discarded.map(({reason})=>({reason}));
  function failed(){stored=false;storageNotice();}
  try{
   if(workshopSourceHasCredentials(JSON.stringify({model,...state})))return failed();
   const {project}=engine,p=project.create(model);
   const ticket=project.begin(p,'review',uid(),'panel',quickWorkshopHash(state.origin));
   project.commit(p,ticket,state,[],validState);
   project.save(p,{write:text=>{localStorage.setItem(key,text);stored=true;storageNotice();}}).catch(failed);
  }catch{failed();}
 }
 function validState(v){
  return typeof v?.origin==='string'&&typeof v.name==='string'&&['rp','companion'].includes(v.mode)&&
   ['od','ccv2'].includes(v.target)&&Array.isArray(v.selected)&&Array.isArray(v.changes)&&
   (v.issues===null||Array.isArray(v.issues));
 }
 async function restore(){
  const text=localStorage.getItem(key);
  if(!text)return;
  const p=await engine.project.open(text),state=p.nodes.find(n=>n.nodeId==='panel')?.output;
  if(!validState(state)||workshopSourceHasCredentials(text))throw Error();
  draft={...state,model:p.versions[0].model};
 }
 // A job owns its signal and a detached result. Only the current job can publish.
 async function run(label,job,done,back,failure,paid=false){
  if(pending||committing)return;
  const controller=pending=new AbortController(),{signal}=controller;
  const page=layout(rebuilding?t('重建角色'):t('卡体检'),label);
  button(page,t('取消'),()=>{
   controller.abort();pending=null;
   back(paid?t('已取消。已经发出的请求可能计费。'):t('已取消。'));
  });
  const progress=text=>{if(!signal.aborted)status.textContent=text;};
  try{
   const result=await job(signal,progress);
   if(!signal.aborted)done(result);
  }catch{
   if(!signal.aborted)back(failure);
  }finally{if(pending===controller)pending=null;}
 }
 async function commit(job){
  if(committing||pending)return;
  committing=true;close.disabled=true;content.inert=true;
  try{await job();}
  finally{committing=false;close.disabled=false;content.inert=false;}
 }
 function discard(){
  const page=layout(t('放弃体检草稿'));
  wsEl(page,'p',t('将清除此浏览器里「{name}」的体检记录与修改。原角色和已另存的角色都会保留。',{name:draft.name}));
  const bar=wsEl(page,'div',null,'wk-bar');
  button(bar,t('继续体检'),()=>show());
  button(bar,t('确认放弃草稿'),()=>{
   try{localStorage.removeItem(key);}catch{return tell(t('未能清除草稿，请检查浏览器存储权限。'));}
   draft=null;notice.textContent='';leave();
  },'danger');
 }
 const ui={button,layout,tell,run,save,commit,discard,leave,get engine(){return engine;},get draft(){return draft;}};
 const show=message=>workshopReviewPage(ui,message);
 function offer(next,chatId){
  const use=()=>{draft=next;save();show();};
  if(!draft)return use();
  if(draft.origin===next.origin){
   draft.roleId=next.roleId;draft.hasScripts=next.hasScripts;
   if(chatId&&!draft.changes.length&&!draft.manual){
    if(draft.reviewChat?.id===chatId)return show(t('已恢复这张卡的体检草稿。'));
    draft.selection=next.selection;save();
    return workshopConsent(ui,layout(t('带对话体检')),engine.audit.rows(draft.model),[]);
   }
   return show(t('已恢复这张卡的体检草稿。'));
  }
  const page=layout(t('切换体检对象'));
  wsEl(page,'p',t('继续检查「{next}」会替换「{previous}」的本机草稿。原角色和文件都不会改变。',{next:next.name,previous:draft.name}));
  const bar=wsEl(page,'div',null,'wk-bar');
  button(bar,t('继续原草稿'),()=>show());
  button(bar,t('替换草稿'),use,'primary');
 }
 function choose(source,message=''){
  const page=layout(t('卡体检'),message);
  if(draft){
   const bar=wsEl(page,'div',null,'wk-bar');
   button(bar,t('继续体检 · {name}',{name:draft.name}),()=>show(),'wk-resume');
   button(bar,t('放弃草稿'),discard);
  }
  const label=wsEl(page,'label',null,'wk-stack');
  wsEl(label,'strong',t('选择一张卡，只在本机读取'));
  wsEl(label,'span',t('支持酒馆 V2 JSON / PNG、V3 / CHARX、OD 卡包 ZIP。选文件不会导入角色或调用模型。'));
  const file=wsEl(label,'input');file.type='file';file.accept='.json,.png,.charx,.zip';
  file.onchange=()=>{if(file.files[0])read({...source,file:file.files[0]});};
 }
 function read(source){
  run(t('正在本机读取角色卡…'),()=>workshopReadCard(engine,source),next=>offer(next,source.chatId),
   message=>choose({mode:source.mode},message),t('无法读取这张卡。请核对文件格式、OD 文件分类和重复项，移除受限配置后再试。'));
 }
 openWorkshop=async source=>{
  if(dialog.open||!idle())return;
  entry=document.activeElement;
  engine??=workshopReviewEngine();
  viewport();
  window.visualViewport?.addEventListener('resize',viewport);
  window.visualViewport?.addEventListener('scroll',viewport);
  rebuilding=!!source.rebuild;
  const areaName=rebuilding?t('重建工坊'):t('创作工坊');
  area.textContent=areaName;
  notice.textContent='';
  dialog.showModal();
  if(rebuilding){
   rebuild??=workshopRebuildUI({...ui,notice});
   return rebuild.open(source);
  }
  let message='';
  if(!draft)try{await restore();}catch{message=t('上次的体检草稿无法读取。');}
  if(!dialog.open||rebuilding)return;
  if(draft)storageNotice();else notice.textContent='';
  if(source.chatId&&source.role?.mode==='group'){
   const page=layout(t('选择要体检的群聊成员'));
   wsEl(page,'p',t('只发所选成员的卡文，其他成员的发言仅作上下文。'));
   for(const {roleId} of source.role.group.members){
    const role=groupMember(roleId);
    if(role)button(page,role.name,()=>read({role,chatId:source.chatId}));
   }
  }else if(source.role||source.card)read(source);
  else choose(source,message);
 };
}

function workshopReviewEngine(){
 const templates=WorkshopSCBTemplates,tasks=templates.tasks(),hash=quickWorkshopHash;
 const host=WorkshopHost.forClient({fields:RoleFieldsC1,api:API,usage:Usage,id:uid,now:iso,hash,tasks,
  resolveRoute:()=>{const p=profile();return {profile:p,key:keyFor(p)};}});
 const services={...host,id:uid,hash,templates};
 return {...services,tasks,audit:WorkshopAudit.create(services),
  codec:WorkshopCardCodec.create({...services,validateCard:Content.validateCard})};
}

async function workshopReadCard(engine,{file,role,card,mode='rp',chatId}){
 const {model,codec,hash}=engine;
 let od,tracker,source='',warnings=[],m;
 if(role){
  const saved=await db.getCharacter(role.id);
  mode=saved.mode||'rp';od=roleOD(saved);card=saved.cardV2;tracker=saved.tracker?.definition;
  role=saved;
 }else if(file&&/\.zip$/i.test(file.name)){
  const entries=await ODImport.readFiles([file]);
  const name=entries.find(e=>e.detectedName)?.detectedName||file.name.replace(/\.zip$/i,'');
  const prepared=ODImport.prepare(entries,{},{name});
  if(prepared.conflicts.length)throw Error();
  od=prepared.od;
  if(prepared.trackerText){
   try{tracker=ODTracker.parse(prepared.trackerText).definition;}
   catch{warnings.push('追踪器无法解析，请保留原始文件。');}
  }
 }else if(file){
  const decoded=await Content.importCardFile(file,{openZip:Zip.open});
  card=decoded.cardV2;
  if(['V3','CHARX'].includes(decoded.report?.format))source='v3';
  if(source||/\.png$/i.test(file.name))warnings.push('仅处理卡文，头像、素材和原容器请保留在原文件中。');
 }
 if(card)WorkshopImportBridge.classify(card);
 const target=od?'od':'ccv2';
 if(od){
  // OD sourceId is a local attachment reference. W1 deliberately excludes it.
  const clean={header:od.header,fields:{...od.fields},greetings:od.greetings.map(({text,language})=>({text,language}))};
  if(clean.fields.notes)warnings.push('作者笔记不写入卡文，请保留原件。');
  delete clean.fields.notes;
  m=codec.read(JSON.stringify(clean),{format:'od'}).model;
  if(tracker)m=model.edit(m,'tracker.definition',{present:true,value:tracker});
 }else{
  const result=codec.read(JSON.stringify(card));
  m=result.model;
  warnings.push(...result.losses.map(l=>l.message));
  const pack=card.data.extensions?.mizuki_smallpack_v06;
  if(role){
   for(const path of ['displayName','supplement','lore','voiceSamples','quickReplies']){
    if(role[path]!==undefined)m=model.edit(m,path,{present:true,value:role[path]});
   }
   // Retrieval preferences belong to individual F07 cells, never to a writable container.
   if(role.referenceSettings)for(const {path} of engine.fields.inventory()){
    if(!path.startsWith('referenceSettings.'))continue;
    const cell=engine.fields.read(role,path.split('.'));
    if(cell.present)m=model.edit(m,path,cell);
   }
   if(tracker)m=model.edit(m,'tracker.definition',{present:true,value:tracker});
   if(role.avatar)warnings.push('头像未随卡文导出，请保留原图。');
  }
  const intro=role?.intro??pack?.intro;
  if(intro!==undefined){
   m=model.edit(m,'intro',{present:true,value:intro});
   if(pack?.intro===intro)m=model.link(m,['intro','cardV2.data.extensions.mizuki_smallpack_v06.intro'],'卡内简介与显示简介一致');
  }
 }
 if(workshopSourceHasCredentials(JSON.stringify(m)))throw Error();
 const name=od?.header.name??card.data.name;
 const origin=hash(JSON.stringify([role?.id,mode,target,source,warnings,{...m,greetingIds:null}]));
 const ext=card?.data?.extensions;
 const hasScripts=['regex_scripts','tavern_helper','TavernHelper_scripts'].some(k=>ext?.[k]&&Object.keys(ext[k]).length>0);
 return {origin,name,mode,target,warnings,model:m,issues:null,selected:[],changes:[],usage:[],repairClosed:false,
  roleId:role?.id||'',hasScripts,selection:chatId?{id:chatId,limit:30}:null};
}

function workshopSharing(value){
 switch(value){
/*@if:site*/
  case '新对话默认云端保存。此卡先存本机，关联后的档案按现有设置处理。':return t('新对话默认云端保存。此卡先存本机，关联后的档案按现有设置处理。');
  case '新对话默认本机保存。':return t('新对话默认本机保存。');
/*@else*/
  case '当前仅在本机保存。':return t('当前仅在本机保存。');
/*@endif*/
  default:return value;
 }
}
