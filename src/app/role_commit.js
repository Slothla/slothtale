/* C6 commits are confined to one role and one reviewed edit generation. */
const RoleCommitC6=(()=>{
 const F=RoleFieldsC1,D=RoleDraftC6,equal=(a,b)=>F.stable(a)===F.stable(b);
 function normalize(path,cell,role){
  if(path==='name'&&(!cell.present||typeof cell.value!=='string'))throw Error(t('角色名字不能为空'));
  if(path.startsWith('referenceSettings.')){
   const key=path.split('.')[1];
   if(!cell.present&&['companionWindow','dayDraft','crossChat','review','reviewPrefilter','reviewFix','dayDraftTuning'].includes(key))return cell;
   return {present:true,value:validateRoleReference(key,cell.value,role)};
  }
  if(!cell.present)return cell;
  let v=cell.value;
  if(path==='name'){v=v.trim();if(!v)throw Error(t('角色名字不能为空'));}
  if(path==='photoAppearance.references')v=v.map(ref=>{
   const prior=ref.id&&role.photoAppearance?.references?.find(r=>r.id===ref.id);
   return typeof ref.label==='string'&&ref.label!==prior?.label?{...ref,label:ref.label.trim()}:ref;
  });
  if(path==='voiceSamples')v=voiceList(v);
  if(path==='od.greetings')v=greetings(v);
  return {present:true,value:v};
 }
 function greetings(rows){
  return rows.filter(g=>g.text.trim()).map(g=>({...g,language:g.language.trim().toLowerCase().replace(/_/g,'-').replace(/[^a-z0-9-]/g,'')||'default'}));
 }
 function relatedChat(id){return currentChat?.characterId===id&&!isDraft(currentChat)?currentChat.id:null;}
 function prepare(s){
  D.check(s);
  if(s.introReview)throw Error(t('列表简介和 OD 简介已合并，请在简介控件旁核对两份输入后再保存'));
  const old=s.base,input=structuredClone(s.formBase);
  for(const [path,cell] of s.edits)F.write(input,path.split('.'),normalize(path,cell,old));
  if(s.edits.has('tracker.enabled')&&!old.tracker?.definition&&!s.pending.has('tracker'))throw Error(t('请先暂存追踪器定义'));
  const implicitOD=s.formBase!==old;
  const materialize=implicitOD&&(input.name!==old.name||!equal(input.od,s.formBase.od));
  if(implicitOD&&!materialize)delete input.od;
  if(!s.formBase.od&&s.greetings){
   updateRoleGreetings(input.cardV2,greetings(s.greetings));
  }else if(old.od&&s.edits.has('od.greetings')){
   const langs=old.cardV2?.data?.extensions?.mizuki_greeting_languages;
   if(!langs||equal(langs,old.od.greetings.map(g=>g.language))){input.cardV2.data.extensions??={};input.cardV2.data.extensions.mizuki_greeting_languages=input.od.greetings.map(g=>g.language);}
  }
  const normalized=F.plan(old,input);
  if(normalized.pending.length)throw Error(normalized.pending.map(p=>p.message).join('\n'));
  const next=normalized.role;
  const pending=new Map(structuredClone([...s.pending]));
  D.settleLists(s,pending);
  const tracker=pending.get('tracker')?.value;
  let definition=old.tracker?.definition||null;
  if(tracker){
   if(old.mode==='companion'||!['append','replace'].includes(tracker.mode))throw Error(t('追踪器范围无效'));
   if(tracker.definition&&Object.hasOwn(tracker,'baseDefinition')&&!equal(tracker.baseDefinition,old.tracker?.definition)&&
      !equal(tracker.mergeBase,old.tracker?.definition))throw Error(t('追踪器底本已改变，请重新暂存并预览'));
   const result=tracker.definition?tracker:RoleEditorsC6.trackerCandidate(s,tracker.text,tracker.mode,tracker.chatId);
   if(tracker.definition){
    const checked=ODTracker.validateDefinition(result.definition);
    if(checked.errors.length)throw Error(t('追踪器定义无效：{errors}',{errors:checked.errors.join(slothLanguage==='en'?'. ':'；')}));
   }
   definition=result.definition;
   if(equal(definition,old.tracker?.definition))pending.delete('tracker');
   else {
    next.tracker={...next.tracker,definition,enabled:D.trackerEnabled(s)};
    pending.get('tracker').value={...result,chatId:result.chatId===undefined?relatedChat(s.id):result.chatId};
   }
  }
  if(materialize){
   const od=input.od;od.header.name=input.name;
   next.od=od;
   if(s.introPath==='od.fields.intro'||!Object.hasOwn(input,'intro'))next.intro=od.fields.intro;
   else next.intro=input.intro;
   next.cardV2=ODImport.toV2(od,definition,next.cardV2);
   if(old.mode==='companion'&&s.edits.has('cardV2.data.description'))next.cardV2.data.description=input.cardV2.data.description;
   updateRoleGreetings(next.cardV2,od.greetings);
  }
  // D3 also includes a local presentation preference. D1 intentionally omits it.
  for(const [path,cell] of s.edits)if(D.fields.get(path).scope==='local')F.write(next,path.split('.'),cell);
  if(s.edits.has('name')&&!old.cardV2?.data?.name&&next.cardV2?.data)next.cardV2.data.name=next.name;
  if(pending.has('tracker')&&!materialize&&next.od){
   const mirror=ODImport.toV2(next.od,definition,next.cardV2).data.extensions.mizuki_od_v08;
   F.write(next,['cardV2','data','extensions','mizuki_od_v08','tracker'],F.read(mirror,['tracker']));
  }
  const lore=pending.get('lore')?.value;
  if(lore){
   if(!Array.isArray(lore)||lore.some(e=>!e?.id)||new Set(lore.map(e=>e.id)).size!==lore.length)throw Error(t('条目 ID 无效'));
   const inputLore=structuredClone(old);inputLore.lore=lore;
   const candidate=F.plan(old,inputLore).role;
   for(const f of F.fields.filter(f=>f.id==='F10'&&f.path.endsWith('lore'))){const p=f.path.split('.');F.write(next,p,F.read(candidate,p));}
  }
  if(pending.has('worldBookImports'))next.worldBookImports=pending.get('worldBookImports').value;
  F.reconcile(old,next);
  const changes=[];
  const selected=new Map(D.fields);
  for(const field of F.fields){
   if(field.id==='F10'&&(lore||pending.has('worldBookImports'))||
      field.id==='F08'&&(materialize||tracker||s.edits.has('tracker.enabled'))||
      field.id==='F12'&&materialize)selected.set(field.path,field);
  }
  for(const field of selected.values()){
   const parts=field.path.split('.'),from=F.read(old,parts),to=F.read(next,parts);
   if(!equal(from,to))changes.push({field,parts,from:structuredClone(from),to:structuredClone(to)});
  }
  const appearance=changes.filter(c=>c.field.id==='F13').map(c=>c.parts.at(-1));
  if(appearance.length){
   const a=photoAppearance(next);
   if(a.description.length>2000||a.style.length>300||a.references.length>3)throw Error(t('请核对外貌文字长度和参考图数量'));
   if(appearance.includes('references')){
    for(const ref of a.references){
     const prior=old.photoAppearance?.references?.find(r=>r.id===ref.id);
     if(!equal(prior,ref)&&(!ref.id||(ref.label||'').length>50||(!prior||prior.data!==ref.data)&&
        (!safePhotoReference(ref.data)||!(ref.width>0&&ref.height>0)||Math.max(ref.width,ref.height)>1536)))
      throw Error(t('参考图无效，请重新选择'));
    }
   }
   assertReferenceRoleSize(next);
  }
  // The standalone draft engine also runs without the workspace.
  const labels=[...new Set(changes.map(({field})=>typeof roleFieldLabels==='undefined'
   ?field.label:roleFieldLabels[field.labelId||field.path]||field.label))];
  if(lore)for(const e of lore)if(!equal(e,(old.lore||[]).find(x=>x.id===e.id)))labels.push(t('资料条目 · {title}',{title:e.title}));
  if(pending.has('worldBookImports'))for(const r of next.worldBookImports)if(!(old.worldBookImports||[]).some(x=>equal(x,r)))labels.push(t('世界书 · {name}',{name:r.name}));
  if(pending.has('tracker')){
   const r=pending.get('tracker').value;
   labels.push(t('{action}追踪器 · {keys}',{action:r.mode==='append'?t('追加'):t('替换'),keys:tList(r.definition.fields.map(f=>f.key))}),
    r.chatId?t('恢复点 · 完整备份、聊天快照 {id}',{id:r.chatId}):t('恢复点 · 完整备份'));
   labels.push(...(r.warnings||[]));
   if(r.skipped?.length)labels.push(t('跳过重复 key · {keys}',{keys:tList(r.skipped)}));
  }
  if(changes.some(c=>c.field.id==='F08'))labels.push(D.trackerEnabled(s)?t('追踪器已开启'):t('追踪器已关闭'));
  if(pending.has('archive'))labels.push(t('手工档案'));
  return {id:s.id,token:s.token,generation:s.generation,note:s.note,changes,appearance,
   materialize,pending,labels,at:iso(),nonce:uid(),base:old};
 }
 async function prepareRelated(plan){
  const archive=plan.pending.get('archive')?.value;
  if(archive){
   if(plan.base.mode!=='companion')throw Error(t('手工档案需要陪伴角色'));
   const before=await db.getMeta('companion:'+plan.id);
   if(!before)throw Error(t('档案底本缺失，请重新预览'));
   const value=structuredClone(before);
   for(const item of archive){
    const contract=F.localFields.find(f=>f.scope==='companion'&&f.path==='archive.'+item.field);
    if(!contract||!['relationship','days','voice','corrections'].includes(item.field))throw Error(t('不支持的手工档案字段'));
    if(!equal(F.read(value,[item.field]),item.from))throw Error(t('档案字段已改变，请重新预览'));
    F.write(value,[item.field],item.to);
   }
   if(archive.some(row=>!equal(row.from,row.to))){value.updatedAt=plan.at;plan.archive={before,value,exists:true};}
  }
  const manual=plan.pending.get('manualArchive')?.value;
  if(manual){
   if(plan.base.mode!=='companion'||archive)throw Error(t('手工档案范围无效'));
   const record=await db._read('meta','companion:'+plan.id),before=record?.value;
   const value=RoleEditorsC6.archiveCandidate(before,manual.ops);
   const rows=RoleEditorsC6.archiveDiff(before,value);
   if(rows.length){
    const changedBase=!equal(before,manual.before)||manual.ops.some(op=>Object.hasOwn(op,'observed')&&
     !equal(op.observed,RoleEditorsC6.archiveTarget(before,op)));
    plan.labels.push(...manual.ops.map(op=>op.label));
    if(changedBase)plan.labels.push(t('档案底本已更新，请核对最新原值和本次修改'));
    value.schema=2;value.updatedAt=new Date(Math.max(Date.parse(plan.at),(Date.parse(before?.updatedAt)||0)+1)).toISOString();
    plan.archive={before,value,exists:!!record,rows};
   }else plan.pending.delete('manualArchive');
  }
  const request=plan.pending.get('tracker')?.value;
  if(request){
   // fullBackup waits for queued writes. Starting a new chat write here would escape the transaction.
   const backup=await fullBackup(),beforeRole=backup.characters.find(r=>r.id===plan.id);
   if(!beforeRole||!equal(beforeRole,plan.base))throw Error(t('追踪器备份底本已改变'));
   const chatId=request.chatId||null;
   if(chatId!==relatedChat(plan.id))throw Error(t('关联聊天已切换，请重新预览'));
   const beforeChat=chatId?backup.chats.find(c=>c.id===chatId):null;
   if(chatId&&beforeChat?.characterId!==plan.id)throw Error(t('缺少关联聊天'));
   const role=structuredClone(beforeRole);
   for(const c of plan.changes)F.write(role,c.parts,c.to);
   role.tracker.revision=plan.nonce;
   const chat=beforeChat&&structuredClone(beforeChat);
   if(chat){ensureTracker(chat,role);snapshotTracker(chat,chat.messages.at(-1));}
   plan.tracker={backup,beforeRole,beforeChat,chat,snapshotId:uid()};
  }
 }
 function apply(plan,current,history,originals){
  const before=structuredClone(current);
  if(before.mode!==plan.base.mode||plan.materialize&&(before.od||!before.builtIn||before.name!==plan.base.name||
    !equal(before.tracker?.definition,plan.base.tracker?.definition)))throw Error(t('角色编辑底本已改变，请重新预览'));
  for(const {parts,from,to} of plan.changes){
   if(!equal(F.read(before,parts),from))throw Error(t('角色字段已改变，请重新预览：{path}',{path:parts.join('.')}));
   F.write(current,parts,to);
  }
  if(!plan.changes.length)return null;
  F.reconcile(before,current);F.rename(before,current);
  // A concurrent edit can also change which mirrors agree. Confirm that the
  // transaction did not acquire an extra field that the preview never listed.
  const approved=new Map(plan.changes.map(c=>[c.field.path,c.to]));
  for(const f of [...D.fields.values(),...F.fields.filter(f=>f.id==='F10'||f.id==='F08')]){
   const p=f.path.split('.'),cell=F.read(current,p);
   if(!equal(cell,F.read(before,p))&&!equal(approved.get(f.path),cell))throw Error(t('关联字段已改变，请重新预览'));
  }
  if(plan.tracker)current.tracker.revision=plan.nonce;
  F.invalidate(before,current);
  if(plan.changes.every(c=>c.field.scope==='local'))return {role:current,history:null,appearanceFields:[]};
  const entries=history.length?history:[roleInitial(before,before.versionSource||RoleEditSource.beforeUpgrade)];
  const known=F.observed(entries);
  function fresh(key,previous){
   if(known.unreliable?.includes(key))throw Error(t('历史时间标记需要核对'));
   return F.stamp([previous,known[key]],Date.parse(plan.at),plan.nonce);
  }
  if(plan.appearance.length){assertReferenceRoleSize(current);current.photoReferenceStamp=fresh('appearance',before.photoReferenceStamp);}
  for(const {field,parts} of plan.changes)if(field.id==='F14'){
   const k=parts.at(-1);current.companionFieldStamps??={};current.companionFieldStamps[k]=fresh(k,before.companionFieldStamps?.[k]);
  }
  const textChanged=plan.changes.some(c=>['F01','F03','F04','F05'].includes(c.field.id));
  if(textChanged||plan.materialize)current.cardEdited=true;
  const entry={number:entries.at(-1).number+1,source:RoleEditSource.manual,at:plan.at,note:plan.note.trim(),card:roleSnapshot(current)};
  if(originals??entries.at(-1).originals)entry.originals=originals??entries.at(-1).originals;
  if(Object.keys(known).length)entry.observedStamps=known;
  current.updatedAt=plan.at;current.cardVersion=entry.number;
  return {role:current,history:[entries[0],...entries.slice(1).slice(-29),entry],appearanceFields:plan.appearance};
 }
 let onSaved=null;
 function connect(listener){if(listener!==null&&typeof listener!=='function')throw Error(t('保存通知接口无效'));onSaved=listener;}
 function effects(plan,saved){
  const actions=new Map();
  if(plan.archive){
   actions.set('archiveView',()=>refreshCompanionFeedback(saved.id,{render:false}));
   actions.set('archiveNotice',()=>notifyCompanionArchiveSave(saved.id));
  }
  if(plan.tracker?.chat)actions.set('relatedChat',async()=>{const id=plan.tracker.chat.id;if(currentChat?.id===id){const saved=await db.getChat(id);if(currentChat?.id===id)currentChat=saved;}});
  actions.set('roleList',async()=>{await reloadCharacters();});
  actions.set('currentRole',async()=>{
   if(currentCharacter?.id===saved.id){
    const latest=await db.getCharacter(saved.id);
    if(currentCharacter?.id===saved.id&&latest){currentCharacter=latest;renderCharacterSettings();renderAll();}
   }
  });
  if(plan.changes.some(c=>c.field.id==='F08'))actions.set('trackerView',()=>{if(currentCharacter?.id===saved.id)renderTrackerHUD();});
  if(plan.changes.some(c=>c.field.id==='F07'||c.field.id==='F10'))actions.set('retrieval',()=>{if(currentChat?.characterId===saved.id)librarianResults.delete(currentChat);});
  if(plan.base.versionSource===RoleEditSource.blank&&!plan.base.cardEdited&&saved.cardEdited)actions.set('newCardAnalysis',()=>diceAnalyze(saved));
  if(onSaved&&plan.changes.length){const notify=onSaved;actions.set('saveNotice',()=>notify({localId:saved.id,session:plan.token,generation:plan.generation,fields:plan.changes.map(c=>c.field.path)}));}
  return actions;
 }
 function refresh(receipt){
  if(receipt.refreshing)return receipt.refreshing;
  receipt.refreshing=(async()=>{
   for(const [key,run] of receipt.effects){
    try{await run();receipt.effects.delete(key);}catch(e){receipt.errors.set(key,String(e.message||e));continue;}
    receipt.errors.delete(key);
   }
   if(receipt.effects.size)receipt.status=receipt.effects.size===1&&receipt.effects.has('saveNotice')
    ?t('本机已保存 · 待处理'):t('内容已保存；此对话待刷新');
   else if(receipt.authorization.size)receipt.status=t('内容已保存；脚本权限尚未确认');
   else receipt.status=typeof t==='function'?t('本机已保存'):'本机已保存';
   return receipt;
  })().finally(()=>{receipt.refreshing=null;});
  return receipt.refreshing;
 }
 function finish(s,plan,role){
  if((s.trackerInputAt||0)<=plan.generation){delete s.trackerInput;delete s.trackerMode;}
  if((s.noteAt||0)<=plan.generation)s.note='';
  if((s.greetingsAt||0)<=plan.generation)s.greetings=null;
  for(const [kind,row] of s.pending)if(row.generation<=plan.generation)s.pending.delete(kind);
  D.rebase(s,role,plan.generation);
  D.settleLists(s);
 }
 function save(s,review){
  D.check(s);
  if(s.busy)return s.busy;
  s.saveAttempt++;
  const job=(async()=>{
   const inputEpoch=s.inputEpoch;
   while(s.tasks.size){
    const files=[...s.tasks.values()];await Promise.all(files.map(t=>t.promise));D.check(s);
   }
   if(s.inputEpoch!==inputEpoch)throw Error(t('读取期间输入已改变，请重新预览'));
   const plan=prepare(s);
   await prepareRelated(plan);
   if(!plan.changes.length&&!plan.archive){
    finish(s,plan,plan.base);
    if(s.last?.generation===plan.generation&&s.authorization.size===s.last.authorization.size&&
      [...s.authorization].every(item=>s.last.authorization.has(item)))return s.last;
    return {status:s.authorization.size?t('脚本权限尚未确认'):t('没有待保存的修改')};
   }
   if(plan.pending.size&&!review)review=RoleEditorsC6.confirmPlan;
   if(review){
    const summary={id:plan.id,generation:plan.generation,labels:plan.labels.slice(),
     fields:plan.changes.map(c=>({path:c.field.path,from:c.from,to:c.to})),
     pending:[...plan.pending].map(([kind,row])=>({kind,material:row.value})),
     archive:plan.archive?.rows||[],authorization:[...s.authorization]};
    if(!await review(structuredClone(summary)))return {cancelled:true,status:t('已取消')};
   }
   D.check(s);
   if(plan.tracker&&(plan.id!==currentCharacter?.id||(plan.tracker.beforeChat?.id||null)!==relatedChat(plan.id)))throw Error(t('关联聊天已切换，请重新预览'));
   const saved=await db.commitRoleEdit(plan,(...args)=>apply(plan,...args),F.assertSafe,equal);
   const receipt={id:saved.id,generation:plan.generation,role:saved,authorization:new Set(s.authorization),
    effects:effects(plan,saved),errors:new Map()};
   s.last=receipt;
   finish(s,plan,saved);
   return refresh(receipt);
  })();
  s.busy=job.finally(()=>{
   s.busy=null;
   D.settleLists(s);
   const tracker=s.pending.get('tracker')?.value;
   if(tracker?.definition&&equal(tracker.definition,s.base.tracker?.definition))s.pending.delete('tracker');
  });
  return s.busy;
 }
 return {prepare,save,refresh,connect};
})();

