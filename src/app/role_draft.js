/* Workspace-only edit sessions. Values in a session are never runtime roles. */
const RoleDraftC6=(()=>{
 const sessions=new Map(), F=RoleFieldsC1;
 // Only fields with a C6 editor are accepted. Paths and labels come from C1.
 const fields=new Map([...F.fields.filter(f=>['F01','F02','F03','F04','F05','F06','F07','F13','F14'].includes(f.id)),
  ...F.fields.filter(f=>f.path==='tracker.enabled'),...F.localFields.filter(f=>['hideOdGreetingTitle','tavern.worldBudgetChars','generationParams','useCardGenerationParams','hiddenLatestOnly','replyLengthPref'].includes(f.path))].map(f=>[f.path,f]));
 function editBase(role){
  return role.builtIn&&!role.od&&roleOD(role)?{...role,od:roleOD(role)}:role;
 }
 // Ask the C1 reconciler whether editing OD intro changes this role's list intro.
 function introPath(role){
  if(!role.od)return 'intro';
  const base={od:{fields:{}}};
  for(const path of [['intro'],['od','fields','intro']])F.write(base,path,F.read(role,path));
  const probe=structuredClone(base),marker=String(base.intro??'')+'\u0000';
  probe.od.fields.intro=marker;F.reconcile(base,probe);
  return probe.intro===marker?'od.fields.intro':'intro';
 }
 function resetBase(s,role){
  s.base=structuredClone(role);s.formBase=editBase(s.base);s.introPath=introPath(s.formBase);
 }
 function open(role){
  if(!role?.id)throw Error(t('缺少角色 ID'));
  if(!sessions.has(role.id)){
   const s={id:role.id,token:uid(),generation:0,inputEpoch:0,saveAttempt:0,acceptingFile:false,
   edits:new Map(),touched:new Map(),tasks:new Map(),authorization:new Set(),note:'',pending:new Map(),busy:null,last:null};
   resetBase(s,role);sessions.set(role.id,s);
  }
  return sessions.get(role.id);
 }
 function check(s){if(sessions.get(s?.id)!==s)throw Error(t('草稿会话已切换'));}
 function syncReplyLength(s,saved){
  if(sessions.get(s.id)!==s)return;
  const path=['replyLengthPref'],cell=F.read(saved,path);
  F.write(s.base,path,cell);
  F.write(s.formBase,path,cell);
 }
 function independent(s,latest){
  check(s);if(s.busy||latest.id!==s.id)throw Error(t('草稿正在提交或角色不匹配'));
  const current=view(s),next=editBase(latest),overlap=[];
  if(s.tasks.size)overlap.push('files');
  if(dirty(s)&&s.base.mode!==latest.mode)overlap.push('mode');
  if(s.introReview||((s.edits.has('intro')||s.edits.has('od.fields.intro'))&&s.introPath!==introPath(next)))overlap.push('intro');
  for(const field of fields.values()){
   const p=field.path.split('.'),original=F.read(s.formBase,p);
   if(F.stable(original)!==F.stable(F.read(current,p))&&F.stable(original)!==F.stable(F.read(next,p)))overlap.push(field.path);
  }
  if(s.pending.has('tracker')&&F.stable(s.base)!==F.stable(latest))overlap.push('tracker');
  if(s.pending.has('worldBookImports')&&F.stable(s.base.worldBookImports)!==F.stable(latest.worldBookImports))overlap.push('worldBookImports');
   if(s.pending.has('lore')&&F.stable(s.base.lore)!==F.stable(latest.lore))overlap.push('lore');
  if(overlap.length)return {overlap};
  for(const path of s.touched.keys())if(!s.edits.has(path))s.touched.delete(path);
  resetBase(s,latest);s.generation++;return {overlap:[]};
 }
 function close(s){check(s);if(s.busy)throw Error(t('正在保存角色修改'));sessions.delete(s.id);}
 function set(s,path,value){
  check(s);if(!fields.has(path))throw Error(t('此字段不属于普通角色编辑'));
  const controlPath=path;
  const isIntro=path==='intro'||path==='od.fields.intro';
  if(isIntro&&s.introReview)throw Error(t('请先核对两处简介的输入'));
  if(path==='intro')path=s.introPath;
   if(path==='tracker.enabled'&&(s.base.mode==='companion'||typeof value!=='boolean'&&value!==undefined))throw Error(t('追踪器开关无效'));
  const cell=value===undefined?{present:false}:{present:true,value:structuredClone(value)};
  const original=F.read(s.formBase,path.split('.')),previous=s.edits.get(path)||original;
  if(F.stable(previous)===F.stable(cell))return;
  if(isIntro)s.introSource=controlPath;
  if(!s.acceptingFile)s.inputEpoch++;
  s.touched.set(path,++s.generation);
  if(F.stable(original)===F.stable(cell)){
   s.edits.delete(path);if(!s.busy)s.touched.delete(path);
  }
  else s.edits.set(path,cell);
 }
 function view(s){
  check(s);const value=structuredClone(s.formBase);
  for(const [path,cell] of s.edits)F.write(value,path.split('.'),cell);
  F.reconcile(s.formBase,value);F.rename(s.formBase,value);
  return value;
 }
 function dirty(s){
  check(s);return !!(s.edits.size||s.tasks.size||s.pending.size||s.introReview);
 }
 const listPending=kind=>kind==='lore'||kind==='worldBookImports';
 function sameList(kind,a,b){
  if(kind==='lore')return F.stable(F.snapshot({lore:a}).lore)===F.stable(F.snapshot({lore:b}).lore);
  return F.stable(a)===F.stable(b);
 }
 function settleLists(s,pending=s.pending){
  for(const [kind,row] of pending)if(listPending(kind)&&sameList(kind,row.value,s.base[kind]||[]))pending.delete(kind);
 }
 function trackerEnabled(s){return (s.edits.get('tracker.enabled')||F.read(s.base,['tracker','enabled'])).value!==false;}
 function stage(s,kind,candidate){
  check(s);if(!['tracker','archive','lore','worldBookImports','manualArchive'].includes(kind))throw Error(t('未知暂存类型'));
  if(listPending(kind)){
   candidate??=s.base[kind]||[];
   if(!s.busy&&sameList(kind,candidate,s.base[kind]||[]))candidate=null;
  }
  if(kind==='archive'&&Array.isArray(candidate)){candidate=candidate.filter(row=>F.stable(row.from)!==F.stable(row.to));if(!candidate.length)candidate=null;}
  if(candidate==null){if(s.pending.delete(kind)){s.generation++;if(!s.acceptingFile)s.inputEpoch++;}return;}
  if(F.stable(s.pending.get(kind)?.value)===F.stable(candidate))return;
  if(!s.acceptingFile)s.inputEpoch++;
  s.pending.set(kind,{value:structuredClone(candidate),generation:++s.generation});
 }
 function note(s,text){check(s);if(s.note!==text){s.note=text;s.generation++;s.inputEpoch++;s.noteAt=s.generation;}}
 function file(s,objectId,read,accept){
  check(s);s.inputEpoch++;const task={};s.tasks.set(objectId,task);s.generation++;
  const active=()=>sessions.get(s.id)===s&&s.tasks.get(objectId)===task;
  task.promise=Promise.resolve().then(read).then(value=>{
   if(active()){s.acceptingFile=true;try{accept(value);s.tasks.delete(objectId);}finally{s.acceptingFile=false;}}
  }).catch(error=>{if(active()){task.error=error;throw error;}});
  return task.promise;
 }
 function cancelFile(s,key){check(s);if(s.tasks.delete(key)){s.generation++;s.inputEpoch++;}}
 function rebase(s,role,generation){
  check(s);if(role.id!==s.id)throw Error(t('草稿角色不匹配'));
  const oldBase=s.formBase,oldPath=s.introPath;
  resetBase(s,role);
  const retained=new Map(),touched=new Map(),intros=[];
  function retain(path,cell,stamp){
   if(F.stable(cell)===F.stable(F.read(s.formBase,path.split('.'))))return;
   retained.set(path,cell);touched.set(path,stamp);
  }
  for(const [path,stamp] of s.touched){
   if(stamp<=generation)continue;
   // A later return to the old baseline has a stamp but no edit cell.
   const cell=s.edits.get(path)||F.read(oldBase,path.split('.'));
   if(oldPath!==s.introPath&&(path==='intro'||path==='od.fields.intro'))intros.push({path,cell,stamp});
   else retain(path,cell,stamp);
  }
  if(intros.length===2&&F.stable(intros[0].cell)!==F.stable(intros[1].cell)){
   // Two independent inputs cannot both occupy the new shared field.
   s.introReview=intros;
  }else if(intros.length){
   const latest=intros.reduce((a,b)=>a.stamp>b.stamp?a:b);
   // When a shared field splits, keep the input on its originating control.
   const target=s.introPath==='od.fields.intro'?s.introPath:s.formBase.od?s.introSource:'intro';
   retain(target,latest.cell,latest.stamp);
   if(oldPath==='intro')s.introSource=latest.path;
  }
  s.edits=retained;s.touched=touched;
 }
 function resolveIntro(s,review,path){
  check(s);if(!review||s.introReview!==review)throw Error(t('简介核对内容已改变'));
  const row=review.find(item=>item.path===path);
  if(path!==null&&!row)throw Error(t('未知简介输入'));
  s.introReview=null;s.generation++;s.inputEpoch++;
  if(row)set(s,path,row.cell.value);
 }
 return {open,close,check,set,view,note,file,cancelFile,rebase,independent,syncReplyLength,dirty,stage,settleLists,trackerEnabled,resolveIntro,fields};
})();

