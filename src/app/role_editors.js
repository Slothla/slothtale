/* An explicit workspace mount is the only way parked legacy controls see a draft. */
const RoleEditorsC6=(()=>{
 const D=RoleDraftC6,F=RoleFieldsC1;
 let mount=null,avatarTarget=null,savingAvatar=null;
 const photoViews=new WeakMap();
 function attach(root,s){
  if(s)D.check(s);
  mount=s?{root,s}:null;
 }
 function active(control=null){
  if(!mount?.root.isConnected||currentCharacter?.id!==mount.s.id)return null;
  if(control&&!mount.root.contains(control))return null;
  try{D.check(mount.s);return mount.s;}catch{return null;}
 }
 function photoView(s,area,render){
  const view={area,render};photoViews.set(s,view);
  return ()=>photoViews.get(s)===view&&active(area)===s;
 }
 function refreshPhotos(s){
  const view=photoViews.get(s);if(view&&active(view.area)===s)view.render();
 }
 function value(s,path,v,fallback=''){
  const cell=F.read(s.formBase,(path==='intro'?s.introPath:path).split('.'));
  D.set(s,path,!cell.present&&F.stable(v)===F.stable(fallback)?undefined:v);
 }
 function text(s,node,path,fallback=''){
  if(s.introReview&&(path==='intro'||path==='od.fields.intro')){
   const review=s.introReview,panel=wsEl(node.parentElement.parentElement,'div');
   node.readOnly=true;
   wsEl(panel,'p',t('两处简介现已联动。请选择要保留的输入，或恢复已保存的简介。'));
   const choose=source=>{
    D.resolveIntro(s,review,source);
    node.value=D.view(s).intro??'';node.readOnly=false;panel.remove();
   };
   for(const row of review){
    const label=row.path==='intro'?t('列表简介'):t('OD 简介');
    wsEl(panel,'p',t('{label}：{value}',{label,value:row.cell.present?row.cell.value:t('（未设置）')}));
    wsButton(panel,t("使用{label}",{label}),()=>choose(row.path));
   }
   wsButton(panel,t('恢复已保存的简介'),()=>choose(null));
  }
  const binding=()=>value(s,path,node.value,fallback);
  node.addEventListener('input',binding);
 }
 function greetingRows(s,rows){
  if(s.formBase.od){value(s,'od.greetings',rows,[]);return;}
  const old=roleGreetings({...s.base,mode:'rp'});
  if(F.stable(old)===F.stable(rows)){
   for(const path of ['cardV2.data.first_mes','cardV2.data.alternate_greetings','cardV2.data.extensions.mizuki_greeting_languages'])
    D.set(s,path,F.read(s.base,path.split('.')).value);
  }else{
   value(s,'cardV2.data.first_mes',rows[0]?.text||'');
   value(s,'cardV2.data.alternate_greetings',rows.slice(1).map(g=>g.text),[]);
   value(s,'cardV2.data.extensions.mizuki_greeting_languages',rows.map(g=>g.language),[]);
  }
  s.greetingsAt=s.generation;
  s.greetings=F.stable(old)===F.stable(rows)?null:structuredClone(rows);
 }
 function pickAvatar(s){
  if(s)D.check(s);avatarTarget=s?{s}:null;$('avatarFile').click();
 }
 // setAvatar requests a workspace render. Keep the mounted form and its unsaved inputs.
 function refreshAvatar(){
  if(!savingAvatar||savingAvatar.path!==wsPath()||savingAvatar.id!==currentCharacter?.id||!savingAvatar.node.isConnected)return false;
  avatarInto(savingAvatar.node,currentCharacter);
  return true;
 }
 async function avatar(file){
  const target=avatarTarget;avatarTarget=null;
  if(!target){
   const node=$('wsPage').querySelector('.role-avatar-button .avatar');
   if(node)savingAvatar={node,path:wsPage,id:currentCharacter.id};
   try{return await setAvatar(file);}finally{savingAvatar=null;}
  }
  const {s}=target;if(!file)return;D.check(s);
  return D.file(s,'avatar',async()=>{
   if(file.size>15*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error(t('请选择 15 MB 以内的 PNG、JPG 或 WebP 头像'));
   const bitmap=await createImageBitmap(file);
   try{
    const ratio=Math.min(1,512/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/png');
   }finally{bitmap.close();}
  },v=>D.set(s,'avatar',v));
 }
 function supplement(body,s){
  const role=D.view(s);
  for(const [path,label] of [['intro',t('角色简介')],['supplement',t('补充设定')]]){
   const node=wsEl(wsEl(body,'label',label,'field'),'textarea');node.value=role[path]||'';text(s,node,path);
  }
 }
 function assertView(s,node){
  if(active(node)!==s)throw Error(t('编辑面板已切换，请重新打开'));
 }
 const same=(a,b)=>F.stable(a)===F.stable(b);
 function loreRows(s){return s.pending.get('lore')?.value||s.base.lore||[];}
 function loreDialog(s,host,id=null){
  assertView(s,host);
  const old=loreRows(s).find(row=>row.id===id);
  if(id&&!old)throw Error(t('条目已改变，请重新打开'));
  const entry=structuredClone(old||{id:uid(),title:'新条目',keys:[],content:'',enabled:false,constant:false,priority:0});
  const dialog=wsEl(document.body,'dialog'),editor=loreEditor(entry,null,null,true);
  const title=old?t('编辑资料条目'):t('新增资料条目');
  wsEl(dialog,'h3',title);dialog.append(editor);
  const original=editor.readDraft();
  wsButton(dialog,t('暂存并返回'),()=>{
   assertView(s,host);const rows=loreRows(s),current=rows.find(row=>row.id===entry.id);
   if(!same(old,current))throw Error(t('条目已改变，请重新打开核对'));
   const edited=editor.readDraft();
   if(!edited.content.trim())throw Error(t('资料库内容不能为空'));
   const result={...entry};
   for(const k of Object.keys(edited))if(!same(edited[k],original[k]))result[k]=edited[k];
   if(result.cacheClassV029&&!same(entry.cacheClassV029,result.cacheClassV029)){
    const base=s.base.lore?.find(row=>row.id===entry.id)||entry;
    if(result.cacheClassV029.kind===CacheLayoutV029.label(base).kind){
     if(base.cacheClassV029)result.cacheClassV029=base.cacheClassV029;else delete result.cacheClassV029;
    }else result.cacheClassV029={kind:result.cacheClassV029.kind,source:'manual',at:iso()};
   }
   D.stage(s,'lore',old?rows.map(row=>row.id===id?result:row):[...rows,result]);
   dialog.close();paintLore(host,s);
  });
  wsButton(dialog,t('放弃本次修改'),()=>dialog.close());
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
 }
 function paintLore(host,s){
  host.replaceChildren();
  for(const entry of loreRows(s)){
   const row=wsEl(host,'div');
   const entryLabel=entry.title||t('未命名条目');
   wsButton(row,entryLabel,()=>loreDialog(s,host,entry.id));
   wsButton(row,t('删除'),async()=>{
    assertView(s,host);
    const base=s.base.lore?.find(e=>e.id===entry.id);
    if(!base){D.stage(s,'lore',loreRows(s).filter(e=>e.id!==entry.id));paintLore(host,s);return;}
    const check=()=>{
     assertView(s,host);
     if(s.busy||s.tasks.size||s.pending.has('tracker')||s.pending.has('lore')||s.pending.has('worldBookImports'))throw Error(t('请先处理资料条目或追踪器草稿，再删除已保存条目'));
    };
    check();if(!await siteConfirm(t('删除资料条目「{title}」？将先备份。',{title:entry.title}),undefined,undefined,{danger:true}))return;
    check();await exportBackup(true);check();
    await roleWriteV027(s.id,role=>{
     check();if(!same(base,role.lore?.find(e=>e.id===entry.id)))throw Error(t('资料条目已改变，请重新核对'));
     role.lore=role.lore.filter(e=>e.id!==entry.id);
    });
    const latest=await db.getCharacter(s.id);const result=D.independent(s,latest);
    if(result.overlap.length)throw Error(t('条目已删除，其余草稿需要重新核对'));
    if(active(host)===s)paintLore(host,s);
   });
  }
 }
 function trackerCandidate(s,text,mode,chatId){
  D.check(s);
  if(s.base.mode==='companion'||!['append','replace'].includes(mode))throw Error(t('追踪器范围无效'));
  const parsed=ODTracker.parse(text),baseDefinition=s.base.tracker?.definition,prior=s.pending.get('tracker')?.value;
  const compatible=prior&&(same(prior.baseDefinition,baseDefinition)||same(prior.mergeBase,baseDefinition));
  const mergeBase=mode==='append'&&compatible&&prior.definition?prior.definition:baseDefinition;
  const base=mergeBase||{ourdreamTracker:1,fields:[],instructions:'',userEditable:false};
  const merged=ODTracker.merge(base,parsed.definition,mode);
  return {mode,text,chatId,baseDefinition,mergeBase,definition:merged.definition,skipped:merged.skipped||[],warnings:[...(parsed.ignoredText?[t('已忽略 JSON 以外的文字')]:[]),...(parsed.warnings||[]),...(merged.warnings||[])]};
 }
 function confirmWorldBook(result,budget){
  return new Promise(resolve=>{
   const dialog=wsEl(document.body,'dialog');
   wsEl(dialog,'h3',t('世界书导入预览 · {name}',{name:result.name}));
   wsEl(dialog,'p',t('{total} 条原始条目 · 新增 {added} 条',{total:roleNumber(result.total),added:roleNumber(result.added)}));
   for(const e of result.entries)wsEl(dialog,'p',e.title);
   for(const row of result.report)wsEl(dialog,'p',row.title+' · '+tList(row.fields));
   const choices=[[t('暂存并返回'),'stage'],[t('放弃本次修改'),'cancel']];
   if(budget?.demand>2000000)wsEl(dialog,'p',t('常驻条目超过世界书预算上限，需要精简条目。'),'help');
   else if(budget?.suggested>budget?.budget){
    const amount=t('{n} 字',{n:fmtNumber(budget.suggested)});
    wsEl(dialog,'p',t("建议把预算调到 {amount}。",{amount}),'help');
    choices.unshift([t('一键调整到 {amount}并暂存',{amount}),'stage-budget']);
   }
   for(const [label,value] of choices){
    const button=wsEl(dialog,'button',label);button.type='button';button.onclick=()=>dialog.close(value);
   }
   dialog.addEventListener('close',()=>{resolve(dialog.returnValue||'cancel');dialog.remove();},{once:true});
   dialog.showModal();
  });
 }
 function confirmPlan(summary){
  const sections=[...summary.labels];
  for(const row of summary.archive)sections.push(t('{field}\n原值 {before}\n新值 {after}',{field:row.field,before:JSON.stringify(row.from),after:JSON.stringify(row.to)}));
  if(summary.authorization.length)sections.push(t('脚本权限尚待单独确认'));
  return siteConfirm(t('确认保存以下修改？\n{sections}',{sections:sections.join('\n')}));
 }
 function archiveCandidate(raw,ops){
  const a=normalizeCompanionArchive(structuredClone(raw||emptyCompanionArchive()));
  for(const op of ops){
   if(op.type==='relationship'||op.type==='userProfile'){
    const [,,max]=companionNoteFields.find(([key])=>key===op.type);
    if(typeof op.text!=='string'||op.text.length>max)throw Error(t('{label}最多 {max} 字',{label:op.type==='relationship'?t('关系说明'):t('关于你'),max:roleNumber(max)}));
    updateCompanionNote(a,op.type,op);
   }else if(op.type==='day'){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(op.id)||!a.days[op.id]||!op.text.trim()||op.text.length>600)throw Error(t('请核对日期和当天摘要'));
    if(op.text!==a.days[op.id].summary)reviseCompanionDay(a,op.id,op.text,op.at);
   }else{
    if(!['voice','corrections'].includes(op.kind))throw Error(t('档案类别无效'));
    if(op.type==='rules'){
     const rules=validateCompanionFeedbackRules(op.rules,op.kind);
     if(!same(a[op.kind].rules,rules))applyCompanionManualRules(a,op.kind,rules);
    }else if(op.type==='raw'){
     const entry=a[op.kind].raw.find(row=>row.id===op.id);
     if(!entry||entry.chatId!==op.chatId||entry.messageId!==op.messageId)throw Error(t('原文来源已改变，请重新打开'));
     const voice=op.kind==='voice',key=voice?'text':'quote',text=companionFeedbackText(op.text,voice?400:300);
     if(!text)throw Error(t('原文不能为空'));
     const reason=voice?undefined:companionFeedbackText(op.reason,2000);
     if(entry[key]!==text||!voice&&reason!==(entry.reason||'')){
      entry[key]=text;entry.editedAt=op.at;
      if(!voice){entry.reason=reason;delete entry.bansReviewed;refreshCompanionBans(a.corrections);}
     }
    }else throw Error(t('不支持的人工档案操作'));
   }
  }
  return a;
 }
 function archiveDiff(raw,next){
  const base=normalizeCompanionArchive(structuredClone(raw||emptyCompanionArchive()));
  return ['relationship','userProfile','days','months','topics','voice','corrections'].flatMap(field=>
   same(base[field],next[field])?[]:[{field,from:F.read(base,[field]),to:F.read(next,[field])}]);
 }
 function archiveView(s,raw){return archiveCandidate(raw,s.pending.get('manualArchive')?.value.ops||[]);}
 function archiveTarget(raw,op){
  if(op.type==='relationship'||op.type==='userProfile')return raw?.[op.type]??null;
  if(op.type==='day')return raw?.days?.[op.id];
  if(op.type==='raw')return raw?.[op.kind]?.raw?.find(row=>row.id===op.id);
  return raw?.[op.kind]?.rules||[];
 }
 const observedViews=new WeakMap();
 async function stageManual(s,node,seen,input){
  const key=JSON.stringify([input.type,input.kind,input.id]);
  // Only an accepted manual action advances this revision. Saves can change pending independently.
  const revision=s.manualArchiveRevision??0;
  const checkInput=()=>{
   assertView(s,node);
   if((s.manualArchiveRevision??0)!==revision)throw Error(t('档案待办已改变，请重新操作'));
  };
  for(;;){
   checkInput();
   if(s.busy){
    // A failed save is reported to its caller. The edit can still use the unchanged archive.
    await s.busy.catch(()=>{});
    continue;
   }
   const attempt=s.saveAttempt,pending=s.pending.get('manualArchive');
   const raw=await db.getMeta('companion:'+s.id);
   const stillCurrent=()=>{
    checkInput();
    if(s.saveAttempt!==attempt)return false;
    if(pending!==s.pending.get('manualArchive'))throw Error(t('档案待办已改变，请重新打开'));
    return true;
   };
   if(!stillCurrent())continue;
   const previous=pending?.value.ops||[],op={...input,at:iso(),observed:structuredClone(archiveTarget(raw,input))};
   const observed=observedViews.get(seen)||new Map();
   const prior=observed.has(key)?observed.get(key):archiveTarget(seen,op);
   if(!same(prior,op.observed)){
    if(!await siteConfirm(t('档案内容已改变，是否在最新原值上重新预览本次修改？\n{observed}',{observed:JSON.stringify(op.observed)})))return;
    if(!stillCurrent())continue;
   }
   const ops=previous.filter(x=>x.type!==op.type||x.kind!==op.kind||x.id!==op.id);
   const without=archiveCandidate(raw,ops),next=archiveCandidate(without,[op]);
   if(archiveDiff(without,next).length)ops.push(op);
   observed.set(key,op.observed);observedViews.set(seen,observed);
   D.stage(s,'manualArchive',ops.length?{before:pending?pending.value.before:raw,ops}:null);
   s.manualArchiveRevision=revision+1;
   const notice=ops.length?t('已暂存，统一保存后生效。'):pending?t('已撤回修改。'):t('没有待暂存的修改。');
   showToast(notice);
   return;
  }
 }
 function assertIndependent(s,fields){
  if(s&&(s.busy||s.pending.get('manualArchive')?.value.ops.some(op=>fields.includes(op.kind||op.type))))
   throw Error(t('此操作与手工档案草稿重叠，请先保存或放弃相关修改'));
 }
 function bindHeader(s){
  if(!s?.base.od||active($('odc_name'))!==s)return;
  const header=D.view(s).od.header;fillODHeader('odc_',header);
  for(const key of odHeaderKeys){
   const el=$('odc_'+key);
   el.oninput=()=>{if(active(el)===s)value(s,key==='name'?'name':'od.header.'+key,el.value);};
  }
 }
 function header(s){
  const raw=readODHeader('odc_');
  if(!raw.name.trim())throw Error(t('角色名字不能为空'));
  for(const key of odHeaderKeys){
   const el=$('odc_'+key);if(active(el)!==s)continue;
   value(s,key==='name'?'name':'od.header.'+key,raw[key]);
  }
 }
 return {attach,active,photoView,refreshPhotos,value,text,greetingRows,pickAvatar,avatar,refreshAvatar,supplement,bindHeader,header,assertView,loreDialog,paintLore,loreRows,trackerCandidate,confirmWorldBook,confirmPlan,archiveView,archiveTarget,archiveCandidate,archiveDiff,stageManual,assertIndependent};
})();

