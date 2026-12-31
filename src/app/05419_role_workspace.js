
// Keep the original ungrouped Chinese counts and compact timestamps.
function roleNumber(n){return fmtNumber(n,{useGrouping:slothLanguage==='en'});}
function roleAssetSize(n){
 return slothLanguage==='zh'?n.toFixed(1):fmtNumber(n,{minimumFractionDigits:1,maximumFractionDigits:1});
}
function roleWhen(value,original=fmtWhen){
 if(slothLanguage==='en'&&value&&Number.isFinite(new Date(value).getTime()))return fmtDateTime(value);
 return original(value);
}
const odRoleFields={
  apd:[t('补充性格细节'),t('角色怎么表现、说话和反应。')],
  ed:[t('额外细节'),t('世界规则和叙事规则。背景或配角如果随多条故事线共用，可以放这里。')],
  scenario:[t('剧情场景'),t('对话开始时的处境和故事走向。只服务于这条故事线的背景或配角可以放这里。换一条故事线只需换这里，角色本身的东西别放这里。')],
  intro:[t('公开简介'),t('卡片对外展示的简介。')],
 };
const roleV2Fields={description:t('设定'),personality:t('性格'),scenario:t('剧情场景'),first_mes:t('开场白'),mes_example:t('示例对话'),creator_notes:t('备注')};
const roleHistoryKey=id=>'role-history:'+id;
function roleSnapshot(c){
 return RoleFieldsC1.snapshot(c);
}
function roleInitial(c,source=RoleEditSource.beforeUpgrade){
 return {number:1,at:c.updatedAt||c.createdAt||iso(),source,note:'',card:roleSnapshot(c)};
}
async function roleHistory(c){
 const key=roleHistoryKey(c.id),old=await db.getMeta(key);
 if(old)return old;
 const entries=[roleInitial(c,c.versionSource||RoleEditSource.beforeUpgrade)];
 let found=entries;await db.updateCharacter(c.id,(role,history)=>{if(history){found=history;return false;}found=[roleInitial(role,role.versionSource||RoleEditSource.beforeUpgrade)];return found;},key);return found;
}
const roleSaveMessages={
 draft:t('草稿角色不匹配'),
 manual:t('此入口仅接受手动角色编辑'),
 fields:t('含当前草稿入口不能保存的字段'),
 role:t('角色内容已改变，请重新预览版本。'),
 history:t('版本记录已改变，请重新打开预览。'),
 missing:t('找不到这张角色卡。'),
};
async function roleSave(before,next,source,note='',writeOptions={}){
 if(typeof checkReplyRole==='function')checkReplyRole(next.id);
 if(writeOptions.draft){
  const draft=writeOptions.draft;RoleDraftC6.check(draft);
  if(before.id!==draft.id||next.id!==draft.id)throw Error(roleSaveMessages.draft);
  if(source!==RoleEditSource.manual)throw Error(roleSaveMessages.manual);
  const supported=structuredClone(before),changes=[];
  for(const field of RoleDraftC6.fields.values()){
   const p=field.path.split('.'),old=RoleFieldsC1.read(before,p),cell=RoleFieldsC1.read(next,p);
   if(RoleFieldsC1.stable(old)!==RoleFieldsC1.stable(cell)){RoleFieldsC1.write(supported,p,cell);changes.push([field.path,cell.value]);}
  }
  if(RoleFieldsC1.stable(supported)!==RoleFieldsC1.stable(next))throw Error(roleSaveMessages.fields);
  for(const [path,value] of changes)RoleDraftC6.set(draft,path,value);
  if(note)RoleDraftC6.note(draft,note);
  const receipt=await RoleCommitC6.save(draft,writeOptions.review);
  if(receipt.cancelled)return null;
  return receipt.role||await db.getCharacter(draft.id);
 }
 await flushEdits();
 const changes=roleChangesV027(before,next);
 const appearanceEdits=writeOptions.appearanceEdits||[];
 const writeSource=appearanceEdits.length?'role-edit':source===RoleSource.restore?'version-restore':source===RoleSource.importUpdate?'card-import':'card-save';
 const saved=await db.updateCharacter(next.id,(current,history,storedOriginals)=>{
  if(writeOptions.expectedRole&&RoleFieldsC1.stable(current)!==RoleFieldsC1.stable(writeOptions.expectedRole))
   throw appError(roleSaveMessages.role);
  if(writeOptions.expectedHistory&&RoleFieldsC1.stable(history)!==RoleFieldsC1.stable(writeOptions.expectedHistory))
   throw appError(roleSaveMessages.history);
  const entries=history?.length?history:[roleInitial(current,current.versionSource||undefined)];
  SlothCloud.beforeRoleVersionWrite(current,entries,source);
  const previous=current.cardV2?clone(current):null;
  for(const {path,value} of changes)cloudSetV024(current,path,value);
  if(appearanceEdits.length)applyPhotoAppearanceEdits(current,appearanceEdits);
  if(previous){
   // A local file update supplies an already assembled OD/V2 pair, including its import version.
   if(!writeOptions.expectedHistory&&source!==RoleSource.importUpdate)RoleFieldsC1.reconcile(previous,current);
   if(source===RoleSource.importUpdate)RoleFieldsC1.keepLocalAuthorization(previous,current);
   RoleFieldsC1.rename(previous,current);RoleFieldsC1.invalidate(previous,current);
  }
  const entry={number:entries.at(-1).number+1,at:iso(),source,note,card:roleSnapshot(current)};
  const raw=writeOptions.restoreOriginals?.value??storedOriginals??entries.at(-1).originals;
  if(raw)entry.originals=raw;
  if(entries.some(row=>row.observedStamps))entry.observedStamps=RoleFieldsC1.observed(entries);
  current.cardVersion=entry.number;current.updatedAt=entry.at;
  return [entries[0],...entries.slice(1).slice(-29),entry];
 },roleHistoryKey(next.id),SlothCloud.roleWriteSource(source,writeSource),{
  ...writeOptions,
  appearanceFields:appearanceEdits.length?appearanceEdits.map(edit=>edit.field):writeOptions.appearanceFields,
  validate:(prior,result)=>RoleFieldsC1.assertSafe(prior,result)
 });
 if(!saved)throw appError(roleSaveMessages.missing);
 if(currentCharacter?.id===saved.id){
  currentCharacter=saved;
  if(currentChat?.characterId===saved.id)ensureTracker(currentChat,saved);
  renderCharacterSettings();renderAll();
 }
 await reloadCharacters();
 return saved;
}
function roleOD(c){
 if(c.od)return clone(c.od);
 if(!c.builtIn||c.builtInRev!==BUILTIN_CARD_REV)return null;
 return {version:1,header:{name:c.name},fields:{apd:CARD.apd,ed:CARD.ed,scenario:CARD.scenario,intro:c.intro||CARD.intro,notes:''},
  greetings:[{language:'en',text:CARD.greeting_en},{language:'zh',text:CARD.greeting_zh}],sources:[],mapping:{}};
}
function replyLengthEditor(host,scope,save){
 const local=scope==='chat',label=wsEl(host,'label',null,'field');
 const lengthLabel=local?t('本段回复长度'):t('角色回复长度');
 wsEl(label,'span',lengthLabel);
 const select=wsEl(label,'select');
 select.id=scope+'ReplyLength';
 const inheritLabel=local?t('跟随角色'):t('跟随全局');
 wsEl(select,'option',inheritLabel).value='';
 const lengths={short:t('简短'),standard:t('标准'),detailed:t('详细'),custom:t('自定义')};
 for(const [key,text] of Object.entries(lengths))wsEl(select,'option',text).value=key;
 const custom=wsEl(host,'textarea');
 custom.id=scope+'CustomLength';custom.rows=2;
 custom.setAttribute('aria-label',t('自定义长度要求'));
 custom.placeholder=t('例如：3–4 段，约 500 字');
 const hint=wsEl(host,'small',null,'help');
 hint.setAttribute('role','status');
 let role;
 function describe(pref){
  custom.hidden=select.value!=='custom';
  const effective=local?replyLengthFor(role,{replyLengthPref:pref}):replyLengthFor({replyLengthPref:pref});
  const sourceLabel={'本段':t('本段'),'角色':t('角色'),'全局':t('全局')}[effective.source];
  const description=state.settings.minReplyTokens>0?t('全局已设最少 token，档位不生效'):
   t('当前：{length}（来自{source}）',{length:lengths[effective.pref.replyLength],source:sourceLabel});
  hint.textContent=description;
 }
 select.onchange=custom.onchange=()=>{
  const pref=select.value?{replyLength:select.value,customLength:select.value==='custom'?custom.value:''}:undefined;
  describe(pref);
  return save(pref).catch(showError);
 };
 return (character,chat)=>{
  role=character;
  const pref=(local?chat:role).replyLengthPref;
  select.value=pref?.replyLength||'';
  if(document.activeElement!==custom)custom.value=pref?.customLength||'';
  describe(pref);
 };
}
function roleSamplingEditor(parent,next,draft){
 const host=wsEl(parent,'div');host.id='roleReplyLengthField';
 const render=replyLengthEditor(host,'role',async pref=>{
  const saved=await roleWriteV027(next.id,role=>{
   if(pref)role.replyLengthPref=pref;
   else delete role.replyLengthPref;
   role.updatedAt=iso();
  });
  // Only advance the autosaved field. Other edits still need their original conflict checks.
  if(draft)RoleDraftC6.syncReplyLength(draft,saved);
  await reloadCharacters();
 });
 render(next);
 wsEl(host,'p',t('自动保存，下一轮生效。无需开启角色采样参数。'),'help');
 const panel=wsEl(parent,'details',null,'advanced');
 wsEl(panel,'summary',t('角色采样参数'));
 const body=wsEl(panel,'div',null,'advanced-body');
 const toggle=wsEl(body,'label',null,'check'),enabled=wsEl(toggle,'input');
 enabled.type='checkbox';enabled.id='useCardGenerationParams';enabled.checked=next.useCardGenerationParams===true;
 wsEl(toggle,'span',t('使用角色采样参数'));
 wsEl(body,'p',t('仅用于这个角色的扮演回复。留空沿用全局设置，保存后生效。导入预设不会自动开启。'),'help');
 function change(key,value){
  if(draft)RoleDraftC6.set(draft,key,value);
  else{next[key]=value;wsDirty=true;}
 }
 enabled.onchange=()=>change('useCardGenerationParams',enabled.checked);
 const inputs={},grid=wsEl(body,'div',null,'grid');
 function collect(){
  const {values,ignored}=API.generationParams(Object.fromEntries(Object.entries(inputs).map(([k,input])=>[k,input.value])));
  change('generationParams',Object.keys(values).length?values:undefined);
  const warning=ignored.length?t('无效或超出范围，保存时忽略：{params}',{params:tList(ignored)}):'';
  status.textContent=warning;
 }
 const paramNames={temperature:t('温度'),repetitionPenalty:t('重复惩罚'),frequencyPenalty:t('频率惩罚'),presencePenalty:t('存在惩罚'),maxTokens:t('正文输出预算（tokens）')};
 for(const [key,,min,max,integer,label] of API.generationFields){
  const wrap=wsEl(grid,'label',null,'field');
  wsEl(wrap,'span',paramNames[key]||label);
  const input=inputs[key]=wsEl(wrap,'input');
  input.type='number';input.min=min;input.max=max;input.step=integer?'1':'any';
  input.placeholder=min+' – '+max;input.value=next.generationParams?.[key]??'';
  input.oninput=collect;
 }
 const file=wsEl(body,'input');file.type='file';file.accept='.json,application/json';file.hidden=true;
 wsButton(body,t('从酒馆预设 JSON 导入采样参数'),()=>file.click());
 const status=wsEl(body,'p','','help');status.setAttribute('role','status');
 file.onchange=async()=>{
  const selected=file.files[0];file.value='';if(!selected)return;
  const read=async()=>API.generationParams(JSON.parse(await selected.text()),true);
  const apply=({values,ignored})=>{
   const keys=Object.keys(values);
   for(const key of keys)inputs[key].value=values[key];
   if(keys.length)collect();
   const imported=keys.length?t('已填入 {n} 项，保存后生效。',{n:fmtNumber(keys.length)}):t('没有可导入的采样参数。');
   const warning=ignored.length?t('无效或超出范围，已忽略：{params}',{params:tList(ignored)}):'';
   status.textContent=imported+warning;
  };
  try{
   if(draft)await RoleDraftC6.file(draft,'generationParams',read,apply);
   else apply(await read());
  }catch{
   if(draft)RoleDraftC6.cancelFile(draft,'generationParams');
   status.textContent=t('无法读取预设，请选择有效的 JSON 文件。');
  }
 };
}
function ruleSwitch(parent,label,enabled,change){
 const row=wsEl(parent,'label',null,'check'),input=wsEl(row,'input');
 input.type='checkbox';input.checked=enabled!==false;
 wsEl(row,'span',label);
 input.onchange=()=>change(input.checked);
 return input;
}
function renderRpRules(parent,next,name,draft){
 wsEl(parent,'h3',t('默认规则'));
 const rules={...next.rpRules};
 for(const [key,label] of [['identity',t('告诉模型它在扮演谁')],['agency',t('不替玩家写台词和选择')]]){
  ruleSwitch(parent,label,rules[key],value=>{
   rules[key]=value;
   if(draft)RoleEditorsC6.value(draft,'rpRules.'+key,value,true);
   else{next.rpRules=rules;wsDirty=true;}
   refresh();
  });
 }
 const preview=wsEl(parent,'p',null,'rp-rule-preview');
 wsEl(parent,'p',t('关闭「不替玩家写台词和选择」后，每轮输出要求也会移除对代写玩家决定、台词和内心活动的限制。空发、续写、补写、拒答重试和世界事件提示也会移除同类限制。'),'help');
 const refresh=()=>{preview.textContent=rpDefaultRules(name.value.trim(),rules);};
 name.addEventListener('input',refresh);refresh();
 wsEl(parent,'p',t('下方系统提示词非空时会整条替换默认规则；写 {{original}} 可以把默认规则嵌回'),'help');
}
function personaSection(parent,title){
 const details=wsEl(parent,'details',null,'advanced persona-section');
 wsEl(details,'summary',title);
 return wsEl(details,'div',null,'advanced-body');
}
function roleEditor(container,c,draft=null,photoEditor=null){
 if(draft)c=RoleDraftC6.view(draft);
 const od=roleOD(c),next=clone(c),data=next.cardV2.data;
 const count=(str)=>Array.from(str||'').length;
 function input(parent,label,value,lines=4){
  const wrap=wsEl(parent,'label',label,'field'),field=wsEl(wrap,lines?'textarea':'input');
  field.value=value||'';field.setAttribute('aria-label',label);
  if(lines){field.rows=lines;const hint=wsEl(wrap,'small','','help');const update=()=>{const n=count(field.value);hint.textContent=t('{n} 字',{n:roleNumber(n)})};field.addEventListener('input',update);update()}
  if(!draft)field.addEventListener('input',()=>wsDirty=true);return field;
 }
 const companion=c.mode==='companion';
 const fields=companion?personaSection(container,t('角色名字、背景与其他设定')):container;
 const name=input(fields,t('角色名字'),c.name,0);
 if(draft)RoleEditorsC6.text(draft,name,'name');
 const values=[];
 const bind=(spec,key,label,lines,help)=>{
  if(key==='scenario'&&c.mode==='companion'){
   label=t('长期背景（可选）');
   help=t('角色和你长期所处的情况，比如住在哪里、做什么工作、是不是异地。不要写具体的某个时刻或某一天的事，时间以现实为准。');
  }
  const primary=companion&&key==='description';
  const field=input(primary?container:fields,label,spec[key],primary?8:lines);
  field.title=key;
  if(primary)container.prepend(field.parentElement);
  if(help)wsEl(field.parentElement,'small',help,'help');
  if(key==='description')field.dataset.personaDescription='';
  if(key==='creator_notes')wsEl(field.parentElement,'small',t('只给你自己看，不会发给模型。'),'help');
  if(draft)RoleEditorsC6.text(draft,field,(spec===data?'cardV2.data.':spec===od?.header?'od.header.':'od.fields.')+key);
  values.push([spec,key,field]);
 };
 if(od){
  for(const [k,label] of Object.entries({personality:t('性格'),age:t('年龄'),occupation:t('职业'),relationship:t('关系'),hobby:t('爱好'),fetish:t('偏好')}))bind(od.header,k,label,k==='personality'?3:0);
  for(const [k,[label,help]] of Object.entries(odRoleFields))bind(od.fields,k,label,undefined,help);
  bind(od.fields,'notes',t('备注'));

  bind(data,'mes_example',t('玩家建议回复 / 示例对话'));
  if(c.mode==='companion')bind(data,'description',t('设定'));
 }else{
  for(const [k,label] of Object.entries(roleV2Fields))if(k!=='first_mes')bind(data,k,label);
 }
 const advanced=wsEl(container,'details',null,'advanced');
 wsEl(advanced,'summary',t('高级'));
 const fieldGuide=od?t('性格（Personality）、补充性格细节（Additional Personality Details，APD）、额外细节（Extra Details，ED）、剧情场景（Scenario）、公开简介（Public Description，Intro）、示例对话（mes_example）'):tList(Object.entries(roleV2Fields).map(([key,label])=>t('{label}（{key}）',{label,key})));
 wsEl(advanced,'p',fieldGuide,'help');
 const prompts=wsEl(advanced,'div',null,'advanced-body');
 if(c.mode!=='companion')renderRpRules(prompts,next,name,draft);
 for(const [key,label] of [['system_prompt',t('系统提示词 · system_prompt')],['post_history_instructions',t('历史后指令 · post_history_instructions')]]){
  const field=input(prompts,label,data[key]);
  if(draft)RoleEditorsC6.text(draft,field,'cardV2.data.'+key);
  else field.addEventListener('input',()=>{data[key]=field.value;});
 }
 if(c.mode!=='companion'&&state.settings.includeHiddenFields){
  const label=wsEl(container,'label',null,'check'),latest=wsEl(label,'input');
  latest.type='checkbox';latest.id='hiddenLatestOnly';latest.checked=next.hiddenLatestOnly===true;
  wsEl(label,'span',t('只发送最新一条回复的隐藏字段'));
  wsEl(container,'p',t('开启后，只有最新一条回复会带上状态块、画面标签等隐藏字段，更早的回复不再重发这些字段。适合每条回复都写完整状态的卡，能节省 token，也能减少模型反复描写相同的外形和衣着。如果卡里写的是增量（例如“+1”），或需要回看更早的隐藏记录，请不要开启。'),'help');
  latest.onchange=()=>{
   if(draft)RoleDraftC6.set(draft,'hiddenLatestOnly',latest.checked||undefined);
   else{if(latest.checked)next.hiddenLatestOnly=true;else delete next.hiddenLatestOnly;wsDirty=true;}
  };
 }
 if(c.mode!=='companion')roleSamplingEditor(container,next,draft);
 const greetings=draft?.greetings?structuredClone(draft.greetings):od?od.greetings:roleGreetings({...c,mode:'rp'});
 editRoleGreetings(companion?personaSection(container,t('开场白')):container,greetings,(parent,label,value,_limit,lines)=>input(parent,label,value,lines),0,c,next,draft);
 const note=input(fields,t('版本备注（可选）'),draft?.note||'',0);
 if(draft){note.oninput=()=>RoleDraftC6.note(draft,note.value);return;}
 wsButton(container,t('保存角色卡'),async()=>{
  const title=name.value.trim();
  if(!title){
   if(companion)fields.parentElement.open=true;
   if(slothLanguage==='zh')throw fieldError('角色名字不能为空。',name);
   throw fieldError(t('角色名字不能为空。'),name);
  }
  for(const [obj,key,field] of values)obj[key]=field.value;
  for(const g of greetings){
   g.language=g.language.trim().toLowerCase().replace(/_/g,'-').replace(/[^a-z0-9-]/g,'')||'default';
  }
  for(let i=greetings.length-1;i>=0;i--)if(!greetings[i].text.trim())greetings.splice(i,1);
  next.name=title;if(title!==c.name)next.displayName=title;
  if(od){
   od.header.name=title;next.od=od;if(c.intro===c.od?.fields?.intro||!c.od)next.intro=od.fields.intro;
   next.cardV2=ODImport.toV2(od,next.tracker?.definition||null,next.cardV2);
   if(c.mode==='companion'&&data.description!==c.cardV2.data.description)next.cardV2.data.description=data.description;
   else if(c.mode==='companion'&&c.od&&data.description!==ODImport.definitionText(c.od))next.cardV2.data.description=data.description;
  }else data.name=title;
  updateRoleGreetings(next.cardV2,greetings);
  next.cardEdited=true;
  const appearanceEdits=photoEditor?clone(photoEditor.changes()):[];
  const updated=await roleSave(c,next,RoleEditSource.manual,note.value.trim(),{appearanceEdits});
  if(appearanceEdits.length){photoEditor.saved(appearanceEdits);SlothCloud.afterAppearanceSaved(c.id);}
  if(c.versionSource===RoleEditSource.blank&&!c.cardEdited)diceAnalyze(updated);
  wsDirty=false;if(!photoEditor?.dirty())await wsRender();showToast(t('角色卡已保存。'));
 },'primary');
}
function roleVersionNote(c){
 const label=c.cardV2.data.character_version;
 if(label&&!label.startsWith('OD import'))return label;
 return (c.od?.sources||[]).flatMap(e=>[e.name,...e.text.slice(0,360).split('\n').slice(0,2)]).join(' ').match(/\bv\d+\.\d+(?:\.\d+)?[a-z]?\b/i)?.[0]||'';
}
function roleDiff(a,b){
 const suggestion=Symbol('suggestion');
 const compress=c=>{
  const o=roleOD(c);
  return o?{...o.header,...o.fields,Greeting:o.greetings.map(g=>g.text).join('\n'),[suggestion]:c.cardV2.data.mes_example}:Object.fromEntries(Object.keys(roleV2Fields).map(k=>[k,c.cardV2.data[k]]));
 };
 const left=compress(a),right=compress(b),lines=[];
 for(const k of new Set([...Reflect.ownKeys(left),...Reflect.ownKeys(right)]))if(safe(left[k])!==safe(right[k]))lines.push(t('{field} · {before} → {after} 字',{field:k===suggestion?t('玩家建议回复'):k,before:roleNumber(chars(left[k]||'')),after:roleNumber(chars(right[k]||''))}));
 const keys=c=>(c.tracker?.definition?.fields||[]).map(f=>f.key);
 const added=keys(b).filter(k=>!keys(a).includes(k)),removed=keys(a).filter(k=>!keys(b).includes(k));
 if(added.length)lines.push(t('追踪器新增 {fields}',{fields:tList(added)}));
 if(removed.length)lines.push(t('追踪器移除 {fields}',{fields:tList(removed)}));
 return lines.join('\n')||t('卡文字段与追踪器字段相同。');
}
let roleImportTarget=null;
let workshopLegacyContext=null;
function workshopInitialHistory(role){return [roleInitial(role,WORKSHOP_ROLE_SOURCE)];}
function workshopTakeImportContext(){
 const context={target:roleImportTarget,purpose:nextImportPurpose};
 roleImportTarget=null;nextImportPurpose='';return context;
}
async function workshopLegacyImport(file,context){
 workshopLegacyContext=context;
 try{return await importCharacter(file);}finally{workshopLegacyContext=null;}
}

async function roleImport(c){
 const {target,purpose}=workshopLegacyContext||workshopTakeImportContext();workshopLegacyContext=null;
 const source=c.sourceId||c.cardV2.data.extensions?.mizuki_source_id;
 const library=await db.listCharacters();
 const found=target?library.find(it=>it.id===target):library.find(it=>it.id===source);
 const matches=found?[found]:library.filter(it=>it.name.trim().toLowerCase()===c.name.trim().toLowerCase());
 const chosen=target&&found?{mode:'update',id:found.id}:matches.length?await roleChooseImport(matches):{mode:'new'};
 if(!chosen)return null;
 if(chosen.mode==='update')return updateImportedRole(matches.find(it=>it.id===chosen.id),c,roleVersionNote(c));
 if(matches.length)c.copyOfV028=matches[0].id;
 c.mode=purpose||(await chooseRoleMode())||null;if(!c.mode)return null;
 c.sourceId=source||null;c.cardVersion=1;c.versionSource=RoleSource.imported;
 if(worldBookSource(c))await addWorldBook(c,worldBookSource(c),tavernWorldBookTitleV027(c),true);
 if(c.mode!=='companion'&&!(await cacheReviewImportV029(c)))return null;
 const saved=await saveNewImportedRole(c);diceAnalyze(c);return saved;
}
async function confirmLargeAssets(count,total){
 const choice=await askChoice(t('保存角色素材'),t('共 {n} 张素材，合计 {size} MB。是否保存在本机？',{n:roleNumber(count),size:roleAssetSize(total/1048576)}),
  [['cancel',t('只导入角色，不存素材')],['yes',t('全部保存')]]);
 return choice.value==='yes';
}
async function updateImportedRole(prev,c,note){
  const source=c.sourceId||c.cardV2.data.extensions?.mizuki_source_id;
  const next={...prev,...c,id:prev.id,builtIn:prev.builtIn,cardEdited:true,createdAt:prev.createdAt,avatar:prev.avatar,lore:prev.lore,supplement:prev.supplement,mode:prev.mode||'rp',companionSettings:prev.companionSettings,sourceId:source||prev.sourceId};
  if(next.tracker&&prev.tracker)next.tracker.enabled=prev.tracker.enabled;
  next.photoAppearance=prev.photoAppearance;next.photoReferenceStamp=prev.photoReferenceStamp;
  next.voiceSamples=prev.voiceSamples;next.referenceSettings=prev.referenceSettings;next.worldBookImports=prev.worldBookImports;
  if(worldBookSource(next))await addWorldBook(next,worldBookSource(next),tavernWorldBookTitleV027(next),true);
  const summary=roleDiff(prev,next);
  const directory=await Content.prepareAssetsV3(db,c.cardV2,prev.id,confirmLargeAssets);
  const saved=await roleSave(prev,next,RoleSource.importUpdate,note);
  if(directory)await db.putRoleAssets(directory);
  await wsSelectRoleAfterImport(saved.id);diceAnalyze(saved);
  $('wsChangeText').textContent=summary;$('wsChanges').showModal();
  return saved;
}
async function saveNewImportedRole(c,note=roleVersionNote(c)){
 const directory=await Content.prepareAssetsV3(db,c.cardV2,c.id,confirmLargeAssets);
 await db.putRoleVersion(c,roleHistoryKey(c.id),[{...roleInitial(c,RoleSource.imported),note}],'card-import');
 if(directory)await db.putRoleAssets(directory);
 await reloadCharacters();await wsSelectRoleAfterImport(c.id);return c;
}
function roleOriginV028(role){
 const revision=role ? role.cardVersion||1 : null;
 const copy=role&&(role.versionSource===RoleSource.copy||role.copyOfV028);
 const kind=copy?'copy':role?.builtIn?'builtin':'local';
 const label=copy?t('副本'):role?.builtIn?t('内置'):t('本地');
 const origin=SlothCloud.roleOrigin(role,{kind,label,revision,remoteId:null});
/*@if:site*/
 if(origin.kind==='import')origin.label=t('云端导入 · 第 {n} 版',{n:roleNumber(origin.revision)});
 if(origin.kind==='published')origin.label=t('云端 · 第 {n} 版',{n:roleNumber(origin.revision)});
/*@endif*/
 return origin;
}
function roleSourceBadgeV028(parent,role){
 const origin=roleOriginV028(role),name=role?.displayName||role?.name;
 const duplicate=characters.filter(row=>!row.roleArchived&&(row.displayName||row.name)===name).length>1;
 const label=wsEl(parent,'small',origin.label,'tag role-source-v028'+(duplicate?' conflict':''));
 label.dataset.roleId=role?.id||'';return label;
}
function roleHeaderSourceV028(){
 const host=$('chooseCharacter');if(!host||!currentCharacter)return;
 host.querySelector('.role-source-v028')?.remove();roleSourceBadgeV028(host,currentCharacter);
 host.title=t('打开角色主页');
 host.onclick=()=>runUI(()=>wsGo('character/'+encodeURIComponent(currentCharacter.id)));
 const tagV0281=host.querySelector('.role-source-v028');if(tagV0281){tagV0281.title=t('查看角色来源与版本');tagV0281.style.cursor='pointer';tagV0281.onclick=event=>{event.stopPropagation();runUI(()=>showRoleOriginV028(currentCharacter));};}
}
async function showRoleOriginV028(role){
 const fresh=await db.getCharacter(role.id)||role,origin=roleOriginV028(fresh);
 const dialog=document.createElement('dialog');dialog.className='sheet role-origin-v028';
 const body=wsEl(dialog,'div',null,'dialog-body');wsEl(body,'h2',fresh.displayName||fresh.name);
 for(const [label,value] of [[t('来源'),origin.label],[t('本地版本'),t('第 {n} 版',{n:roleNumber(fresh.cardVersion||1)})],[t('最后修改'),roleWhen(fresh.updatedAt||fresh.createdAt)]])wsEl(body,'p',t('{label}：{value}',{label,value}));
 SlothCloud.renderRoleOriginDetails(body,fresh,origin,dialog);
 wsButton(body,t('打开角色'),()=>{dialog.close();return wsGo('character/'+encodeURIComponent(fresh.id));});
 wsButton(body,t('关闭'),()=>dialog.close());dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 document.body.append(dialog);dialog.showModal();
}
function roleChooseImport(matches){
 const dialog=$('wsImportChoice'),select=$('wsImportMatch');select.replaceChildren();
 for(const c of matches)select.add(new Option(SlothCloud.formatImportOption(c,c.displayName||c.name),c.id));
 dialog.returnValue='cancel';dialog.showModal();$('wsImportUpdate').focus();
 return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='cancel'?null:{mode:dialog.returnValue,id:select.value}),{once:true}));
}
async function roleCreate(template,name,purpose,field=null,rules=null){
 name=name.trim();
 if(!name){
  if(slothLanguage==='zh')throw fieldError('请输入角色名字。',field);
  throw fieldError(t('请输入角色名字。'),field);
 }
 const mode=purpose||await chooseRoleMode();if(!mode)return;
 const c={id:uid(),name,displayName:name,avatar:'',intro:'',supplement:'',lore:[],createdAt:iso(),cardVersion:1,versionSource:RoleEditSource.blank,mode,...(mode==='companion'?{referenceSettings:{...newCompanionMemoryModes}}:{})};
 if(template==='od'){
  c.od={version:ODImport.VERSION,header:{name},fields:{apd:'',ed:'',scenario:'',intro:'',notes:''},greetings:[],sources:[],mapping:{}};
  c.cardV2=ODImport.toV2(c.od);
 }else c.cardV2={spec:'chara_card_v2',spec_version:'2.0',data:{name,description:'',personality:'',scenario:'',first_mes:'',mes_example:''}};
 if(mode==='plain'){
  c.cardV2.data.system_prompt=rules.instruction;
  c.scriptPermission='deny';
 }
 await db.putRoleVersion(c,roleHistoryKey(c.id),[roleInitial(c,RoleEditSource.blank)],'card-create');
 if(mode==='plain'){
  await reloadCharacters();await wsRememberSection('plain');return c;
 }
 if(mode==='companion'&&rules&&(rules.override!==undefined||Object.keys(rules.general).length))
  await saveCompanionAssembly(c.id,value=>applyCompanionRules(value,companionLanguage(c),rules));
 await reloadCharacters();await wsSelectRoleAfterImport(c.id,t('已创建角色'));diceAnalyze(c);
}
// Only translate known field headings and sources at display time. Notes are user text.
/*@if:site*/
// Match the three stored labels without depending on the site module.
const roleSiteSourceLabels={'云端导入':t('云端导入'),'云端更新':t('云端更新'),'私人卡字段更新':t('私人卡字段更新')};
/*@endif*/
function roleVersionSourceLabel(value){
/*@if:site*/ if(Object.hasOwn(roleSiteSourceLabels,value))return roleSiteSourceLabels[value];/*@endif*/
 switch(value){
  case RoleEditSource.beforeUpgrade:return t('升级前原文');
  case RoleEditSource.manual:return t('手动编辑');
  case RoleEditSource.blank:return t('新建空白');
  case RoleSource.copy:return t('复制@@角色来源');
  case RoleSource.crossCopy:return t('跨区复制');
  case RoleSource.imported:return t('初次导入');
  case RoleSource.importUpdate:return t('导入更新');
  case RoleSource.restore:return t('恢复版本');
  case RoleSource.localSnapshot:return t('更新前本地快照');
  case RoleSource.beforeBuiltinRestore:return t('恢复内置示范卡前');
  case RoleSource.tracker:return t('追踪器修改');
  case RoleSource.diceMigration:return t('骰子迁移');
  case RoleSource.appendPersona:return t('追加基础人设草稿');
  case RoleSource.replacePersona:return t('替换基础人设草稿');
  case WORKSHOP_ROLE_SOURCE:return t('工坊新建');
  default:return value;
 }
}
const roleFieldLabels={
 name:t('名字'),listIntro:t('列表简介'),intro:t('简介'),profile:t('头部设定'),character:t('角色设定'),
 storyScenario:t('剧情场景'),greeting:t('开场白'),material:t('导入材料'),card:t('卡文'),rpRules:t('RP 默认规则'),
 storyScenarioGreetings:t('剧情场景与开场白'),greetingLanguage:t('开场白语言'),extras:t('补充与形象'),supplement:t('补充'),
 retrieval:t('检索设置'),tracker:t('追踪器'),trackerDefinition:t('追踪器定义'),world:t('世界表'),library:t('资料库@@角色字段'),
 worldBook:t('世界书'),compatibility:t('兼容内容'),quickReplies:t('快捷回复'),author:t('作者资料'),format:t('格式'),
 importFormat:t('导入格式'),appearance:t('外貌'),companion:t('陪伴设置'),extensions:t('其他卡片扩展'),
 hideOdGreetingTitle:t('显示偏好'),hiddenLatestOnly:t('历史隐藏字段'),replyLengthPref:t('角色回复长度'),
 generationParams:t('角色采样参数'),useCardGenerationParams:t('角色采样参数'),'tavern.worldBudgetChars':t('兼容与显示偏好')
};
function rolePreviewLabel(field,label){
 if(slothLanguage!=='en')return label;
 const [heading,...parts]=label.split(' · ');
 if(heading===field.label&&parts.length&&field.id!=='F01'&&field.id!=='F02')
  return [roleFieldLabels[field.labelId]||heading,...parts].join(' · ');
 const names={'名字':t('名字'),'显示名':t('显示名'),'作者备注':t('作者备注'),'简介':t('简介'),'列表简介':t('列表简介'),
  '角色':t('角色'),'顶层 OD':t('顶层 OD'),'OD 镜像':t('OD 镜像'),'角色列表':t('角色列表'),'扩展包列表':t('扩展包列表'),'V2 作者备注':t('V2 作者备注')};
 return [heading,...parts].map(part=>part.split(' / ').map(name=>names[name]||name).join(' / ')).join(' · ');
}
function roleHistoryView(container,c,entries){
 for(const entry of [...entries].reverse()){
  const row=wsEl(container,'details',null,'advanced');
  wsEl(row,'summary',t('第 {n} 版 · {source} · {time}{note}',{n:roleNumber(entry.number),source:roleVersionSourceLabel(entry.source),time:roleWhen(entry.at,worldTimestamp),note:entry.note?' · '+entry.note:''}));
  row.addEventListener('toggle',()=>{
   if(!row.open||row.children.length>1)return;
   const body=wsEl(row,'div',null,'advanced-body');
   const legacy=entry.card.fieldSchema!==1,preview=wsEl(body,'ul');
   const differences=RoleFieldsC1.preview(c,entry.card);
   for(const message of RoleFieldsC1.originalChanges(entries.at(-1).originals,entry.originals||entries.at(-1).originals))wsEl(preview,'li',message);
   if(!Object.hasOwn(entry,'originals')&&Object.keys(entries.at(-1).originals||{}).length)wsEl(preview,'li',t('此版本未记录原件材料，恢复时保留当前原件。'));
   for(const {field:f,label:rawLabel,from,to} of differences){
    const label=rolePreviewLabel(f,rawLabel);
    const images=f.path==='avatar'||f.path==='photoAppearance.references';
    const display=!to.present?(legacy?t('此版本未记录'):t('此版本未设置')):images?(Array.isArray(to.value)?t('{n} 张参考照',{n:roleNumber(to.value.length)}):t('头像')):JSON.stringify(to.value)?.slice(0,200);
    const li=wsEl(preview,'li',t('{label}：{value}',{label,value:display}));
    if(images)for(const [title,cell] of [[t('当前'),from],[t('此版本'),to]]){
     const rows=Array.isArray(cell.value)?cell.value:[cell.value];
     for(const image of rows){
      const src=typeof image==='string'?image:image?.thumb||image?.data;
      if(typeof src!=='string'||!/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(src))continue;
      const thumb=wsEl(li,'img');thumb.width=48;thumb.height=48;thumb.alt=title+' · '+(image?.label||label);thumb.src=src;
     }
    }
   }
   const restoreAppearance=wsEl(body,'label',null,'check'),appearanceChoice=wsEl(restoreAppearance,'input');appearanceChoice.type='checkbox';restoreAppearance.append(document.createTextNode(t('同时恢复这个版本的外貌和参考照')));
   // The original restore command keeps locally managed library entries, supplement and avatar.
   // Offer them explicitly when recorded, and include them for a pre-receive rollback.
   const managedDiff=differences.some(({field:f})=>['avatar','lore','supplement'].includes(f.parts.at(-1)));
   let managedChoice;
   if(managedDiff){
    const label=wsEl(body,'label',null,'check');managedChoice=wsEl(label,'input');managedChoice.type='checkbox';
    managedChoice.checked=entry.source===RoleSource.localSnapshot;
    label.append(document.createTextNode(t('同时恢复这个版本的资料库、补充设定和头像')));
   }
   const restoreLabel=entry.source===RoleSource.localSnapshot?t('恢复此次更新前的卡片内容'):t('恢复到这个版本');
   wsButton(body,restoreLabel,async()=>{
    if(!(await siteConfirm(t('恢复第 {n} 版记录的卡片内容？',{n:roleNumber(entry.number)}),undefined,undefined,{danger:true})))return;
    const latest=await db.getCharacter(c.id);
    if(!latest||RoleFieldsC1.stable(latest)!==RoleFieldsC1.stable(c))throw appError(t('角色内容已改变，请重新打开版本预览。'));
    const options={legacy,appearance:appearanceChoice.checked,keepManaged:!!managedChoice&&!managedChoice.checked};
    let plan=RoleFieldsC1.plan(c,entry.card,options);
    const hard=plan.pending.filter(p=>p.code!=='reads');if(hard.length)throw appError(tList(hard.map(p=>p.message)));
    if(plan.pending.length){
     if(!await siteConfirm(plan.pending.map(p=>p.message).join('\n')))return;
     plan=RoleFieldsC1.plan(c,entry.card,{...options,confirmReads:true});
    }
    const next=plan.role,appearanceFields=[];
    for(const [field,loss] of RoleFieldsC1.losses(c,next)){
     const message=field==='references'?t('参考照从 {before} 张减少到 {after} 张',{before:roleNumber(c.photoAppearance.references.length),after:roleNumber(next.photoAppearance?.references?.length||0)}):
      field==='description'?t('清空外貌描述'):field==='style'?t('清空画风'):loss;
     if(!await siteConfirm(t('{message}，确认恢复？',{message}),undefined,undefined,{danger:field!=='references'}))return;
     appearanceFields.push(field);
    }
    const appearanceChanged=RoleFieldsC1.stable(c.photoAppearance)!==RoleFieldsC1.stable(next.photoAppearance);
    const known=RoleFieldsC1.observed(entries);
    if(known.unreliable?.length&&!await siteConfirm(t('旧版本记录含无效观察时间（{fields}），缺少可靠的时间证据，恢复后需要核对。继续在本机恢复？',{fields:tList(known.unreliable)})))return;
    const restoreStamp=async(value,key)=>{
     if(value&&!Number.isFinite(RoleFieldsC1.stampTime(value))){
      if(!await siteConfirm(t('本机存在无法识别的旧时间标记。采用有效版本记录恢复？')))throw appError(t('已取消恢复。'));
      value=null;
     }
     return RoleFieldsC1.stamp([value,known[key]],Date.now(),uid());
    };
    if(appearanceChanged){
     next.photoReferenceStamp=await restoreStamp(c.photoReferenceStamp,'appearance');
    }
    const updates={},stamps={};
    for(const key of RoleFieldsC1.companion){
     const path=['companionSettings',key],value=RoleFieldsC1.read(next,path);
     if(RoleFieldsC1.stable(value)===RoleFieldsC1.stable(RoleFieldsC1.read(c,path)))continue;
     updates[key]=value.present?value.value:null;
     stamps[key]=await restoreStamp(c.companionFieldStamps?.[key],key);
    }
    if(Object.keys(stamps).length)next.companionFieldStamps={...c.companionFieldStamps,...stamps};
    let restoreOriginals;
    if(entry.originals){
     const expected=await db.getMeta('role-originals:'+c.id);
     const summary=RoleFieldsC1.originalChanges(expected,entry.originals);
     if(summary.length&&!await siteConfirm(t('{summary}\n确认恢复这些原件材料？',{summary:summary.join('\n')})))return;
     restoreOriginals={check:actual=>RoleFieldsC1.stable(actual)===RoleFieldsC1.stable(expected),value:entry.originals};
    }
    await roleSave(c,next,RoleSource.restore,'第 '+entry.number+' 版',{expectedRole:c,expectedHistory:entries,appearanceFields,restoreOriginals});
    if(appearanceChanged)SlothCloud.afterAppearanceSaved(c.id);
    if(Object.keys(stamps).length)try{await SlothCloud.afterCompanionFieldsSaved(c.id,updates,stamps);}
    catch{showToast(t('已在本机恢复，陪伴字段仍待发送。'));}
    await wsRender();
   });
  });
 }
}
function currentODFields(c){
 const {fields,greetings}=c.od;
 const entries=[{name:'01_APD.txt',text:fields.apd}];
 for(const [k,n] of [['ed','02_ED'],['scenario','03_Scenario'],['intro','04_Intro'],['notes','06_Notes']])if(fields[k])entries.push({name:n+'.txt',text:fields[k]});
 for(const [index,g] of greetings.entries()){
  const language=(g.language||'default').toLowerCase().replace(/_/g,'-').replace(/[^a-z0-9-]/g,'')||'default';
  entries.push({name:'05_Greeting_'+String(index+1).padStart(4,'0')+'_'+language+'.txt',text:g.text});
 }
 if(c.tracker)entries.push({name:'07_State_Tracker.txt',text:JSON.stringify(c.tracker.definition,null,2)});
 return entries;
}
function roleCurrentOD(c){
 const entries=currentODFields(c),header=c.od.header;
 entries.push({name:'mizuki-card-info.json',text:JSON.stringify({sourceId:c.id,header,version:roleVersionNote(c),mes_example:c.cardV2.data.mes_example})});
 return ODImport.zip(entries);
}

const workspaceNav=[['chats','≡',t('聊天')],['assistant','✧',t('AI助手')],['characters','📚',t('我的角色')],['create','＋',t('创建/导入')],['settings','⚙',t('设置')]];
let wsReady=false,wsPage='',wsDirty=false,wsRendering=0;
let wsPhotoEditor=null;
let wsRoleSort='recent';
const wsExpanded=new Set(),wsQueries={chats:'',characters:''};
function wsEl(parent,tag,text,klass){
 const el=document.createElement(tag);if(text!=null)el.textContent=text;if(klass)el.className=klass;
 parent.append(el);return el;
}
function wsButton(parent,label,action,klass){
 const b=wsEl(parent,'button',label,klass);b.type='button';b.onclick=()=>runUI(action);return b;
}
function wsPath(){return location.hash.replace(/^#\/?/,'')||'chats'}
function wsHasUnsavedEdits(){return wsDirty||!!wsPhotoEditor?.dirty();}
async function wsCanLeave(){return !wsHasUnsavedEdits()||(await siteConfirm(t('角色卡还有未保存的修改。放弃修改并离开？'),undefined,undefined,{danger:true}))}
// 从错误框进入设置时额外提供顶部返回按钮。
let settingsReturnChatV030=null;
// 引导和连接错误沿用 wsGo('settings')。侧栏传 null，保留上次选中的分组。
async function wsGo(path,settingId='apiKey'){
 if(path!==wsPage){
  if(!idle('browse')||!(await wsCanLeave()))return;
  await flushEdits();wsDirty=false;
  if(wsPath()!==path)history.pushState(null,'','#/'+path);
  await wsRender();
 }
 if(path==='settings'&&wsPage===path&&settingId)revealSetting(settingId);
}
function wsChatSelected(){
 if(!wsReady)return;
 const path=wsConversationPath(currentChat);
 if(wsPath()!==path){
  if(currentChat.plain&&wsPath()!==wsPage)history.replaceState(null,'','#/'+path);
  else history.pushState(null,'','#/'+path);
 }
 if(wsPage!==path){wsDirty=false;wsPhotoEditor=null;wsShowChat(path)}
}
function wsShell(path,chat=false){
 clearCreationDrop();
 if(chat&&(homeVisible||!String(wsPage||'').startsWith('chat/')))globalThis.__mizukiPinRearmV0281=true;wsPage=path;$('app').dataset.wsPage=chat?'chat':path.split('/')[0];
 assistantShell(chat&&!!currentChat?.plain);
 $('wsPage').hidden=chat||path==='settings';$('wsChatHead').hidden=!chat;
 $('wsSettingsPage').hidden=path!=='settings';
 for(const btn of $('wsNavItems').children){
  if(btn.dataset.path===(path.split('/')[0]==='character'?'characters':path.split('/')[0])||(chat&&!currentChat?.plain&&btn.dataset.path==='chats'))btn.setAttribute('aria-current','page');
  else btn.removeAttribute('aria-current');
 }
 renderAssemblyReturn(path);
 $('wsChatSwitcher')?.hidePopover?.();
 closeRolePanelV031();
 refreshRoleSprites(chat);
 for(const id of ['wsChatOptions','chatWorldDialog'])if($(id).open)$(id).close();
}
function wsShowChat(path){
 wsShell(path,true);setHome(false);wsChatTitle();updateReplyBar();void renderCompanionChatNotice().catch(()=>{});
}
function wsDisplayTitle(chat){
 if(!chat.titleSet&&chat.title==='新的对话')return t('新的对话');
 return chat.title||t('未命名对话');
}
function wsChatTitle(){
 if(wsReady&&currentChat){$('wsChatTitle').textContent=wsDisplayTitle(currentChat);if($('wsMobileChatTitle'))$('wsMobileChatTitle').textContent=$('wsChatTitle').textContent;SlothCloud.renderChatStorage($('wsChatStorage'),currentChat,'title')}
}
function renderChatSwitcherV031(panel,chat){
 panel.replaceChildren();
 const header=wsEl(panel,'header',null,'ws-switcher-header');
 const title=wsEl(header,'h2',wsDisplayTitle(chat));title.id='wsChatSwitcherTitle';
 const rename=wsButton(header,t('✎ 改名'),()=>{panel.hidePopover();return renameChat(chat.id);});
 rename.disabled=isDraft(chat);
 const recent=wsEl(panel,'div',null,'ws-switcher-recent');
 const footer=wsEl(panel,'footer',null,'actions');
 wsButton(footer,t('＋ 新对话'),()=>{panel.hidePopover();return wsNewChat(chat.characterId);},'primary');
 wsButton(footer,t('查看全部对话'),()=>{panel.hidePopover();return chat.plain?showAssistantDrawer(true):wsGo('chats');});
 return recent;
}
function bindChatSwitcherV031(){
 const panel=$('wsChatSwitcher'),title=$('wsChatTitle');
 if(typeof panel.showPopover!=='function'||typeof panel.hidePopover!=='function'){
  title.removeAttribute('popovertarget');title.removeAttribute('aria-haspopup');title.removeAttribute('aria-controls');
  title.onclick=()=>runUI(()=>{if(currentChat&&!isDraft(currentChat))return renameChat(currentChat.id);});
  return;
 }
 panel.addEventListener('beforetoggle',event=>{
  if(event.newState!=='open'||!currentChat)return;
  const chat=currentChat,head=$('wsChatHead').getBoundingClientRect();
  panel.style.setProperty('--switcher-top',Math.round(head.bottom+8)+'px');
  panel.style.setProperty('--switcher-right',Math.max(12,Math.round(innerWidth-head.right))+'px');
  const recent=renderChatSwitcherV031(panel,chat);
  db.listChats({characterId:chat.characterId}).then(rows=>{
   if(currentChat!==chat||!recent.isConnected||!panel.matches(':popover-open'))return;
   for(const row of rows.slice(0,8)){
    const button=wsButton(recent,'',()=>{panel.hidePopover();return wsGo(wsConversationPath(row,chat.plain));});
    wsEl(button,'strong',wsDisplayTitle(row));
    const meta=wsEl(button,'span',null,'ws-switcher-meta');
    wsEl(meta,'time',roleWhen(row.lastAt||row.updatedAt||row.createdAt));
    const kind=chat.plain?t('AI助手'):row.group?t('群聊'):row.companion?{companion:t('陪伴'),work:t('工作'),mixed:t('混合')}[companionChatKind(row)]:t('故事');
    wsEl(meta,'span',kind,'tag');
    if(row.id===chat.id)button.setAttribute('aria-current','true');
   }
   if(!recent.childElementCount)wsEl(recent,'p',t('还没有已保存的对话。'),'help');
  }).catch(showError);
 });
}
function wsSearch(container,page,render){
 const placeholder=page==='chats'?t('搜索标题、角色或最后一句'):t('搜索角色');
 const field=wsEl(container,'input',null,'ws-search');field.type='search';field.placeholder=placeholder;
 field.setAttribute('aria-label',field.placeholder);field.value=wsQueries[page];
 field.oninput=()=>{wsQueries[page]=field.value;render()};
}
const wsMatch=(needle,...values)=>values.some(value=>String(value||'').toLowerCase().includes(needle));
function wsChatRow(parent,c){
 const titleText=(c.forkedFrom?'→ ':'')+(c.sourceTranscript?t('导入原文 · {title}',{title:c.title}):c.companion&&!c.titleSet?companionChatTitle(c.createdAt,slothLanguage==='en'):wsDisplayTitle(c));
 const row=wsEl(parent,'div',null,'ws-row ws-subrow');const title=wsButton(row,titleText,()=>wsGo('chat/'+encodeURIComponent(c.id)),'ws-row-main');
 wsEl(title,'small',c.preview||'');wsEl(row,'time',roleWhen(c.lastAt||c.updatedAt));
 const desktopExtras=wsEl(row,'div',null,'ws-desktop-action-v030 ws-storage-v030');
 SlothCloud.renderChatStorage(desktopExtras,c,'row');
 renderChatRowActions(row,c,menu=>{
  SlothCloud.renderChatStorage(menu,c,'mobile');SlothCloud.renderMissingChatAction(menu,c);
 });
 SlothCloud.renderMissingChatAction(row,c,'desktop');
}
function wsGroups(target,all){
 target.replaceChildren();
 const q=wsQueries.chats.trim().toLowerCase(),groups=new Map(),ids=new Map(characters.map(c=>[c.id,c]));
 for(const c of all){
  const id=c.characterId||'mizuki',role=ids.get(id);
  if(!wsMatch(q,c.title,c.preview,role?.name,role?.displayName))continue;
  if(!groups.has(id))groups.set(id,[]);
  groups.get(id).push(c);
 }
 const removed=new Map();
 for(const [id,list] of groups){
  const role=ids.get(id),name=role?.displayName||role?.name||SlothCloud.missingRoleName(list[0],id,t('角色'));
  if(role?.roleArchived){removed.set(role,list);continue;}
  const entry=wsEl(target,'article',null,'ws-chat-group'),row=wsEl(entry,'div',null,'ws-row');
  const pick=wsButton(row,'',()=>wsGo('chat/'+encodeURIComponent(list[0].id)),'ws-row-main ws-identity');
  avatarInto(wsEl(pick,'span',null,'avatar'),role);const label=wsEl(pick,'span');
  if(role?.mode==='group')wsEl(label,'span',t('群聊 · 仅本机'),'group-badge');
  else if(role){const source=roleSourceBadgeV028(label,role);source.title=source.textContent;}
  wsEl(label,'strong',name).title=name;
  wsEl(label,'small',list.length===1?(list[0].title||list[0].preview):(list[0].preview||list[0].title));
  wsEl(row,'time',roleWhen(list[0].lastAt||list[0].updatedAt));
  const items=wsEl(entry,'div',null,'ws-sublist');
  const first=list[0],showExtra=menu=>SlothCloud.renderMissingChatAction(menu,first);
  if(list.length>1){
   items.hidden=!wsExpanded.has(id);
   const toggles=[];
   const addToggle=(host,text,klass)=>{
    const toggle=wsEl(host,'button',text,klass);toggle.type='button';
    toggle.setAttribute('aria-label',t("展开 {name} 的对话",{name}));
    toggle.setAttribute('aria-expanded',String(!items.hidden));
    toggle.onclick=()=>{
     items.hidden=!items.hidden;
     for(const button of toggles)button.setAttribute('aria-expanded',String(!items.hidden));
     if(items.hidden)wsExpanded.delete(id);else wsExpanded.add(id);
    };
    toggles.push(toggle);
   };
   addToggle(row,'▾ '+roleNumber(list.length),'ws-desktop-action-v030');
   renderChatRowActions(row,first,menu=>{addToggle(menu,t('展开或收起 {n} 段对话',{n:roleNumber(list.length)}));showExtra(menu);},true);
   for(const c of list)wsChatRow(items,c);
  }else{
   renderChatRowActions(row,first,menu=>{SlothCloud.renderChatStorage(menu,first,'mobile');showExtra(menu);});
   const desktopExtras=wsEl(row,'div',null,'ws-desktop-action-v030 ws-storage-v030');
   SlothCloud.renderChatStorage(desktopExtras,first,'group');
  }
  SlothCloud.renderMissingChatAction(row,first,'desktop');
  renderCompanionBatch(items,list);
 }
 renderRemovedRoleChats(target,removed);
 if(!groups.size){
  const emptyMessage=q?t('没有符合搜索条件的对话。'):t('去“我的角色”选一个角色开始聊天。');
  wsEl(target,'p',emptyMessage,'help');
  if(!q)wsButton(target,t('我的角色'),()=>wsGo('characters'));
 }
}
function wsNewChatPick(){
 const select=$('wsChatRole');select.replaceChildren();
 for(const c of characters.filter(c=>!c.roleArchived&&c.mode!=='plain'))select.add(new Option(c.displayName||c.name,c.id));
 SlothCloud.appendRemoteRoleOptions(select);
 if(currentCharacter&&!currentCharacter.roleArchived&&currentCharacter.mode!=='plain')select.value=currentCharacter.id;
 if(!select.options.length){wsGo('create');return}
 $('wsChatPick').showModal();
}
async function wsNewChat(id,previous){
 if(!idle()||!(await wsCanLeave()))return;
 id=await SlothCloud.resolveNewRoleId(id);
 const role=await db.getCharacter(id);if(!role)throw appError(t('找不到角色。'));
 const host=role.mode==='group'?groupMember(role.group.hostId):role;
 const greetings=host?roleGreetings(host):[],greetingIndex=await greetingChoice(greetings,host);
 if(greetingIndex===null)return;
 await flushEdits();wsDirty=false;
 if(role.mode==='plain'||role.mode==='group')changeComposer(currentChat);
 currentCharacter=role;
 await createChat({draft:role.mode!=='group',greetings,greetingIndex,previous});
}
function wsRoleSection(){
 return ['companion','plain'].includes(state.settings.roleSection)?state.settings.roleSection:'rp';
}
async function wsRememberSection(mode){
 if(wsRoleSection()===mode)return;
 state.settings.roleSection=mode;
 await persistSettings();
}
async function wsCopyAcross(c){
 const source=await db.getCharacter(c.id);
 if(!source||source.roleArchived)throw Error(t('找不到角色。'));
 const mode=c.mode==='companion'?'rp':'companion';
 // Project card content only. Local grants, identity and run state stay with the source.
 const copy=roleSnapshot(source);
 delete copy.fieldSchema;
 delete copy.companionSettings;
 delete copy.referenceSettings;
 if(source.builtIn&&!copy.od){
  const od=roleOD(source);
  if(od){copy.od=od;copy.cardV2=ODImport.toV2(od,copy.tracker?.definition||null,copy.cardV2)}
 }
 Object.assign(copy,{id:uid(),mode,createdAt:iso(),cardVersion:1,versionSource:RoleSource.crossCopy,builtIn:false});
 if(mode==='companion')copy.referenceSettings={...newCompanionMemoryModes};
 await db.putRoleVersion(copy,roleHistoryKey(copy.id),[roleInitial(copy,copy.versionSource)],'card-create');
 await db.copyRoleAssets(source.id,copy.id);
 await reloadCharacters();
 await wsRememberSection(mode);
 if(mode==='companion')scheduleCompanionArchives();
 await wsGo('character/'+encodeURIComponent(copy.id));
 showToast(t('已复制到{mode}，两份互不影响',{mode:mode==='companion'?t('陪伴'):'RP'}));
}
function wsCopyAcrossButton(parent,c){
 const copyLabel=c.mode==='companion'?t('复制一份到 RP'):t('复制一份到陪伴');
 wsButton(parent,copyLabel,()=>wsCopyAcross(c));
}
function wsActionGroup(menu){
 return menu.classList.contains('ws-role-more')?wsEl(menu,'div',null,'ws-action-group'):menu;
}
function wsRoleActions(parent,c){
 const menu=wsEl(parent,'details',null,'ws-role-more');
 menu.name='ws-role-actions';menu.dataset.roleId=c.id;
 wsEl(menu,'summary',t('更多'));
 if(c.mode==='group')return groupRoleActions(menu,c);
 if(groupCandidate(c))wsButton(wsActionGroup(menu),t('拉人建群'),()=>openGroupEditor({host:c}));
 if(c.mode!=='plain')wsCardActions(menu,c);
 wsButton(wsActionGroup(menu),t('删除角色'),()=>archiveRoleV023(c),'danger');
}
function wsExpandFormats(toggle,open){
 toggle.setAttribute('aria-expanded',String(open));
 toggle.nextElementSibling.hidden=!open;
}
function wsCardActions(menu,c){
 const tools=wsActionGroup(menu);
 wsButton(tools,t('卡体检'),()=>openWorkshop({role:c}));
 const copies=wsActionGroup(menu);
 wsButton(copies,t('复制为新角色'),async()=>{
  const copy={...clone(c),id:uid(),name:c.name,copyOfV028:c.id,builtIn:false,avatar:c.avatar,cardVersion:1,versionSource:RoleSource.copy,sourceId:c.id,createdAt:iso()};
  copy.displayName=c.displayName||copy.name;
  if(c.builtIn&&!c.od&&roleOD(c))copy.od=roleOD(c);
  if(copy.od){copy.od.header.name=copy.name;copy.cardV2=ODImport.toV2(copy.od,copy.tracker?.definition||null,copy.cardV2)}
  else copy.cardV2.data.name=copy.name;
  await db.putRoleVersion(copy,roleHistoryKey(copy.id),[roleInitial(copy,RoleSource.copy)]);
  await db.copyRoleAssets(c.id,copy.id);await reloadCharacters();await wsGo('character/'+encodeURIComponent(copy.id));
 });
 wsCopyAcrossButton(copies,c);
 wsButton(copies,t('合并到……'),()=>openRoleMergeV028(c));
 const group=wsActionGroup(menu),toggle=wsEl(group,'button',t('导出'),'ws-export-toggle');
 const formats=wsEl(group,'div',null,'ws-export-formats');
 toggle.type='button';
 wsExpandFormats(toggle,false);
 toggle.onclick=()=>wsExpandFormats(toggle,formats.hidden);
 formats.onclick=event=>{
  if(event.target.closest('button')){wsExpandFormats(toggle,false);toggle.focus({preventScroll:true});}
 };
 wsButton(formats,t('导出酒馆 PNG 角色卡'),()=>exportCharacter(c,'png'));
 wsButton(formats,t('导出 Chub V2 JSON'),()=>exportCharacter(c));
 wsButton(formats,t('导出 CHARX（含素材）'),()=>exportCharacter(c,'charx'));
 wsButton(formats,t('导出整卡文本'),()=>exportCardText(c));
 const settings=wsActionGroup(menu);
 wsButton(settings,t('酒馆兼容'),()=>wsGo(tavernRolePathV027(c)));
 if(tavernHasV025('A')||tavernHasV025('E'))wsButton(settings,t('查看变量'),()=>tavernViewVariablesV025(c));
}
const wsOpenRoleMenu='.ws-my-roles .ws-role-more[open]';
document.addEventListener('click',event=>{
 if(!event.isTrusted)return; // Export triggers a synthetic click on a download link.
 const menu=document.querySelector(wsOpenRoleMenu);
 if(menu&&!menu.contains(event.target)&&!event.target.closest('dialog'))menu.open=false;
},true);
document.addEventListener('keydown',event=>{
 if(event.key!=='Escape'||document.querySelector('dialog[open]'))return;
 const menu=document.querySelector(wsOpenRoleMenu);
 if(!menu)return;
 menu.open=false;
 menu.querySelector('summary').focus();
});
function wsRoleGrid(target,all){
 const open=target.querySelector('.ws-role-more[open]');
 const controls='summary,button';
 const focus=open?[...open.querySelectorAll(controls)].indexOf(document.activeElement):-1;
 const exporting=open?.querySelector('.ws-export-toggle')?.getAttribute('aria-expanded')==='true';
 target.replaceChildren();const q=wsQueries.characters.trim().toLowerCase();
 const counts=new Map(),latest=new Map();
 for(const c of all){
  counts.set(c.characterId,(counts.get(c.characterId)||0)+1);
  if(!latest.has(c.characterId))latest.set(c.characterId,c.lastAt||c.updatedAt||'');
 }
 const name=(a,b)=>(a.displayName||a.name).localeCompare(b.displayName||b.name,'zh-CN')||a.id.localeCompare(b.id);
 const recent=c=>latest.get(c.id)||c.updatedAt||c.createdAt||'';
 const mode=wsRoleSection();
 const filtered=characters.filter(c=>!c.roleArchived&&(c.mode==='group'?'rp':c.mode||'rp')===mode&&wsMatch(q,c.name,c.displayName,c.intro));
 filtered.sort((a,b)=>wsRoleSort==='recent'?(recent(b).localeCompare(recent(a))||name(a,b)):name(a,b));
 for(const c of filtered){
  const item=wsEl(target,'article',null,'ws-role-card');
  const main=wsButton(item,'',()=>wsGo((c.mode==='plain'?'assistant/':'character/')+encodeURIComponent(c.id)),'ws-card-main');
  avatarInto(wsEl(main,'span',null,'avatar'),c);
  wsEl(main,'strong',c.displayName||c.name);
  if(c.mode==='group')item.classList.add('group-card');
  const badgeLabel=c.mode==='group'?t('群聊 · 仅本机'):c.mode==='plain'?t('AI助手'):c.mode==='companion'?t('长期陪伴'):t('故事 / 角色扮演');
  wsEl(main,'small',badgeLabel,'ws-mode-badge');
  roleIntro(main,c.intro);
  const meta=wsEl(main,'span',null,'ws-role-meta');
  wsEl(meta,'small',t('{n} 段对话',{n:roleNumber(counts.get(c.id)||0)}));
  if(c.mode!=='group')SlothCloud.renderRoleStorageBadge(meta,c,'grid');
  const origin=roleOriginV028(c);
  if(origin.kind!=='local'){
   const badge=roleSourceBadgeV028(meta,c);
   if(origin.kind==='published')badge.textContent=t('我发布的 · 第 {n} 版',{n:roleNumber(origin.revision)});
   
  }
  const actions=wsEl(item,'div',null,'ws-role-actions');
  wsButton(actions,t('开始新对话'),()=>wsNewChat(c.id),'role-start');wsRoleActions(actions,c);
  if(open?.dataset.roleId===c.id){
   const menu=actions.querySelector('.ws-role-more');
   menu.open=true;
   if(exporting)wsExpandFormats(menu.querySelector('.ws-export-toggle'),true);
   if(focus>=0)menu.querySelectorAll(controls)[focus]?.focus({preventScroll:true});
  }
 }
 // Remote directory rows currently carry no mode.
 if(mode==='rp')SlothCloud.appendRemoteRoleStubs(target);
 if(!target.querySelector('.ws-role-card')){
  const emptyMessage=q?t('没有符合条件的角色。'):mode==='plain'?t('还没有AI助手，可以到「创建 / 导入」新建助手。'):mode==='companion'
  ?t('还没有陪伴角色，可以新建，或从 RP 区复制一张过来。')
  :t('还没有故事角色，可以新建，或从陪伴区复制一张过来。');
  wsEl(target,'p',emptyMessage,'help');
 }
}
async function wsSelectRoleAfterImport(id,message=t('导入完成')){
 await wsGo('character/'+encodeURIComponent(id));showToast(message);
 if(currentCharacter?.id===id)importWorldBudgetNoticeV030(currentCharacter);
}
function wsStartOD(target=null,purpose=''){roleImportTarget=target;nextImportPurpose=purpose;openODImport()}
function wsStartV2(target=null,purpose=''){roleImportTarget=target;nextImportPurpose=purpose;$('characterFile').click()}
async function withRoleLifecycleV035(id,task){
 return navigator.locks?navigator.locks.request('role-lifecycle:v035:'+id,task):task();
}
async function roleLifecycleExpectedV035(role){
 const old=await db.getMeta('role-lifecycle:v035:'+role.id);
 return {archived:role.roleArchived,token:old?.token||null};
}
async function archiveLocalRoleV035(role,expected,requiredBinding=null){
 checkReplyRole(role.id);
 const draft=RoleDraftC6.open(role),generation=draft.generation;
 if(draft.busy)throw appError(t('角色正在保存，请稍后重试。'));
 if((RoleDraftC6.dirty(draft)||draft.note)&&
    !await siteConfirm(t('这个角色还有未保存的修改。放弃修改并移入回收站？'),t('删除角色'),t('放弃并移除'),{danger:true}))return false;
 const binding=async(meta,id)=>{
  const links=await SlothCloud.roleLifecycleBindings(meta,id);
  if(requiredBinding&&!links.some(link=>RoleFieldsC1.stable(link)===RoleFieldsC1.stable(requiredBinding)))
   throw appError(t('角色关联已改变，请重新打开。'));
  return links;
 };
 await withRoleLifecycleV035(role.id,()=>db.changeRoleLifecycleV035(role.id,'archive',expected,binding,()=>{
  RoleDraftC6.check(draft);
  if(draft.busy||draft.generation!==generation)throw appError(t('草稿已改变，请重新确认。'));
 }));
 RoleDraftC6.close(draft);await SlothCloud.afterArchiveRole(role.id);return true;
}
async function restoreLocalRoleV035(role){
 const expected=await roleLifecycleExpectedV035(role);
 const record=await withRoleLifecycleV035(role.id,()=>db.changeRoleLifecycleV035(role.id,'restore',expected,(meta,id)=>SlothCloud.roleLifecycleBindings(meta,id),()=>{}));
 await reloadCharacters();
 // 返工 1：恢复后的关联核对还没通过时返回 'waiting'（仍是真值），调用方据此不再用自己的提示盖掉这一句。
 if(record.bindings.length&&!await SlothCloud.checkRestoredRole(record)){
  if(slothLanguage==='zh'){showToast('本机已恢复，等待核对');return 'waiting'}
  showToast(t('本机已恢复，等待核对'));return 'waiting';
 }
 return true;
}
async function wsRolePage(root,c,tab,all,draft=null){
 if(draft&&draft.id!==c.id)throw Error(t('草稿角色不匹配'));
 if(c.mode==='group')return groupPage(root,c,all);
 if(c.mode==='plain')return openAssistant(c.id);
 RoleEditorsC6.attach(root,draft);
 // v0.25: RP compatibility also has a prompt assembly view.
 if(tab==='memory'&&c.mode!=='companion')tab='overview';
 if(draft){c=await db.getCharacter(draft.id);if(!c)throw Error(t('找不到这张角色卡。'));}
 else c=await diceMigrate(c);
 if(tab==='world')tab='tools';
 const roleTabs=SlothCloud.roleTabs(ROLE_TABS);
 if(tab==='publish'&&!roleTabs.some(([key])=>key===tab))tab='overview';
 const history=draft?(await db.getMeta(roleHistoryKey(c.id))||[roleInitial(c)]):await roleHistory(c),base='character/'+encodeURIComponent(c.id);
 if(currentChat?.characterId!==c.id){if(currentChat)changeComposer(currentChat);currentChat=null;}
 currentCharacter=c;renderCharacterSettings();if(draft)RoleEditorsC6.bindHeader(draft);
 const top=wsEl(root,'header',null,'ws-role-header');
 const avatar=wsButton(top,'',()=>RoleEditorsC6.pickAvatar(draft),'role-avatar-button');
 avatar.setAttribute('aria-label',t('更换头像'));
 avatarInto(wsEl(avatar,'span',null,'avatar'),c);
 const labels=wsEl(top,'div');wsEl(labels,'h1',c.displayName||c.name);wsEl(labels,'p',t('第 {n} 版 · {time}',{n:roleNumber(history.at(-1).number),time:roleWhen(c.updatedAt||history.at(-1).at)}),'help');
 roleSourceBadgeV028(labels,c);
 if(c.mode==='companion')await renderCompanionPersonaNotice(root,c);
 const tabs=wsEl(root,'div',null,'ws-tabs');
 for(const [key,label] of roleTabs){
  if(key==='compat'&&!tavernRoleVisibleV027(c))continue;
  if(key==='memory'&&c.mode!=='companion')continue;
   // Assembly is available in both modes.
 if((key==='tools'||key==='tracker')&&c.mode==='companion')continue;
  let tabLabel=key==='card'&&c.mode==='companion'?t('基础人设'):label;
/*@if:site*/  if(key==='publish')tabLabel=t('云端');/*@endif*/

  const b=wsButton(tabs,tabLabel,()=>wsGo(base+(key==='overview'?'':'/'+key)));if(key===tab)b.setAttribute('aria-current','page');
 }
 // Hotfix 0.31: the compat entry only lives here when the 酒馆兼容 tab below is hidden; otherwise 更多 would just duplicate it.
 if(!tavernRoleVisibleV027(c)){
  const compatMore=wsEl(top,'details',null,'ws-role-more');
  wsEl(compatMore,'summary',t('更多'));
  wsButton(compatMore,t('酒馆兼容'),()=>wsGo(tavernRolePathV027(c)));
  wsButton(compatMore,t('导出 CHARX（含素材）'),()=>exportCharacter(c,'charx'));
 }
 const body=wsEl(root,'section',null,'ws-role-body');
 const help=roleTabs.find(row=>row[0]===tab)?.[2]??ROLE_TABS[0][2];
 const tabHelp=tab==='card'&&c.mode==='companion'?t('这里的人设会用于这个角色的所有对话。城市、日常和纪念日可在概览中修改。'):help;
 if(help)wsEl(body,'p',tabHelp,'help');
 if(c.cardImportReport&&(tab==='overview'||tab==='transfer'))wsButton(body,t('查看酒馆卡导入报告'),async()=>{
  const role=c.cardImportReport.scriptRisks?c:await roleWriteV027(c.id,ensureCardScriptRisks);
  if(role)showCardImportReportV024(role.cardImportReport,role);
 });
 if(tab==='overview'||(tab==='card'&&c.mode!=='companion'))renderRoleMode(body,c);
 if(tab==='overview'&&state.settings.personaProfiles)renderRolePersonaSelect(body,c);
 if(tab==='overview'&&c.mode!=='companion')await renderExpressionSetting(body,c);
 if(tab==='memory'&&c.mode==='companion')await renderCompanionArchive(body,c);
 else if(tab==='compat')tavernRenderRoleTabV027(body,c);
 else if(tab==='assembly'){
  if(c.mode==='companion')await renderCompanionAssembly(body,c);
  else{
   promptLayerLegend(body);
   if(c.expressionSource==='main')await prepareExpression(c);
   await tavernRenderAssemblyV025(body,c);
   // The legacy assembly renderer also describes the default layout when no blocks are available.
   for(const hint of body.querySelectorAll(':scope > p.help')){
    if(hint.textContent.includes('A / B / C / D'))hint.textContent=t('这段对话沿用默认的提示词组装方式。');
   }
  }
 }
 else if(tab==='card'){
  const section=title=>c.mode==='companion'?personaSection(body,title):body;
  if(c.mode==='companion')await renderRolePersonaDraft(section(t('从记忆档案生成草稿')),c);
  renderRoleVoice(section(t('语气样本')),c,draft);
  wsPhotoEditor=renderPhotoAppearance(section(t('外貌与参考照')),c,draft);
  if(c.mode!=='companion')await renderRoleAssetManager(body,c);
  roleEditor(body,c,draft,wsPhotoEditor);
 }
 else if(tab==='history')roleHistoryView(body,c,history);
 else if(tab==='supplement'){roleSupplementTab(body,draft);if(!draft)renderWorldBookActions(body,c);if(c.mode!=='companion')renderReferenceSettings(body,c,draft);}
 else if(tab==='tracker')roleTrackerTab(body,c);
 else if(tab==='tools'){
  const grid=wsEl(body,'div',null,'dice-role-grid'),world=wsEl(grid,'section'),items=wsEl(grid,'section');
  diceEditRole(items,c,await db.getMeta(diceDraftKey(c.id)),world);
 }
  else if(tab==='transfer'){
  wsButton(body,t('导入更新 · OD 包'),()=>wsStartOD(c.id));
  wsButton(body,t('导入更新 · Chub V2 JSON / PNG'),()=>wsStartV2(c.id));
  wsButton(body,t('导出 Chub V2 JSON'),()=>exportCharacter(c));
  wsButton(body,t('导出整卡文本'),()=>exportCardText(c));
  wsButton(body,t('导出酒馆 PNG 角色卡'),()=>exportCharacter(c,'png'));
  wsButton(body,t('导出 CHARX（含素材）'),()=>exportCharacter(c,'charx'));
  if(c.od){
   wsButton(body,t('导出 OD 原始文件'),()=>exportOD(true));
   wsButton(body,t('导出 OD 当前版本'),()=>exportOD(false));
  }
  }else if(!await SlothCloud.renderRoleTab(body,c,tab)){
   if(SlothCloud.available())SlothCloud.renderRoleStorageBadge(body,c,'overview');
   else wsEl(body,'small',t('本地'),'tag');
  if(c.intro)wsEl(body,'p',c.intro);
  for(const item of c.worldBookImports||[])wsButton(body,t('世界书报告 · {name}',{name:item.name}),()=>worldBookReport({...item,added:(c.lore||[]).filter(e=>safe(e.id).startsWith('world:'+item.token+':')).length}));

  if(c.roleArchived)wsButton(body,t('恢复到角色库'),async()=>{await restoreLocalRoleV035(c);await wsRender()});
  wsButton(body,t('开始新对话'),()=>wsNewChat(c.id),'primary');
  wsEl(body,'h2',t('对话'));
  wsButton(body,t('导入以前的聊天'),()=>openImportChat(c.mode==='companion'?'companion':'rp'));
  const chats=all.filter(ch=>ch.characterId===c.id);
  if(!chats.length)wsEl(body,'p',t('还没有对话。'),'help');
  renderCompanionBatch(body,chats);
  for(const chat of chats)wsChatRow(body,chat);
 }
}
async function wsSettings(){
 settingsGroupsV024();renderSettings();refreshModelFallbackLabelsV024();checkModelRoutes();$('settingsError').hidden=true;refreshStorageInfo().catch(()=>{});
 SlothCloud.renderWorkspaceSettings($('wsSiteSettings'));
 document.querySelectorAll('.settings-return-v030').forEach(button=>button.remove());
 if(settingsReturnChatV030&&(parkedDraft||currentChat)?.id===settingsReturnChatV030){const id=settingsReturnChatV030;$('wsSettingsPage').prepend(wsButton($('wsSettingsPage'),t('← 回到刚才的对话'),()=>wsGo('chat/'+encodeURIComponent(id)),'assembly-return settings-return-v030'))}
}
async function wsRender({archiveRefresh=false}={}){
 if(RoleEditorsC6.refreshAvatar())return;
 const seq=++wsRendering,path=wsPath(),[route,id,tab]=path.split('/');
 if(route==='assistant'){
  settingsReturnChatV030=null;
  return openAssistant(id&&decodeURIComponent(id),tab&&decodeURIComponent(tab),seq);
 }
 if(route==='chat'){
  if(!id)return wsReplaceHome();
  settingsReturnChatV030=null;
  try{
   const key=decodeURIComponent(id);
   if(parkedDraft?.id===key){
    const role=await db.getCharacter(parkedDraft.characterId);
    if(seq!==wsRendering||path!==wsPath())return;
    if(!role)return wsReplaceHome();
    changeComposer(currentChat,parkedDraft);currentCharacter=role;currentChat=parkedDraft;parkedDraft=null;
    if(currentChat.plain)wsChatSelected();else wsShowChat(path);
    renderAll();growBox();
   }else if(currentChat?.id!==key)await selectChat(key);
   else{
    const job=replyFor(currentChat);
    if(job)currentCharacter=job.role;
    if(currentChat.plain)wsChatSelected();else wsShowChat(path);
    renderAll();
   }
   return;
  }
  catch{showToast(t('这段对话已移入回收站或不可用。'));return wsReplaceHome()}
 }
 if(isDraft(currentChat)){changeComposer(currentChat);parkedDraft=currentChat;currentChat=null;}
 if(route!=='settings'||(parkedDraft||currentChat)?.id!==settingsReturnChatV030)settingsReturnChatV030=null;
 const root=$('wsPage'),all=route==='chats'?await cleanedChatList():await db.listChats();
 if(seq!==wsRendering||path!==wsPath())return;
 // An edit can arrive while a background archive refresh is awaiting listChats().
 if(archiveRefresh&&root.querySelector('[data-reference-edited]'))return;
 rolePanels();
 if($('characterPanel').parentNode!==$('wsParking'))$('wsParking').append($('characterPanel'));
 root.replaceChildren();wsPhotoEditor=null;wsShell(path);setHome(true);activeReply?.row?.remove();updateReplyBar();
 if(route==='settings'){await wsSettings();return}
 if(route==='chats'&&!loading)setTimeout(scheduleRPChapters,500);
 if(route==='chats'){
  wsEl(root,'h1',t('聊天'));const bar=wsEl(root,'div',null,'ws-toolbar'),target=wsEl(root,'div',null,'ws-groups');
  if(parkedDraft&&!parkedDraft.plain){
   const id=parkedDraft.id;
   wsButton(bar,t('返回未发送的对话'),()=>wsGo('chat/'+encodeURIComponent(id)));
  }
  wsSearch(bar,'chats',()=>wsGroups(target,all));wsButton(bar,t('新建对话'),wsNewChatPick,'primary');wsButton(bar,t('导入以前的聊天'),openImportChat);wsGroups(target,all);
  void renderOnboardingV024(root,all).catch(()=>{});
  wsButton(wsEl(root,'div',null,'actions'),t('回收站'),showRecovery);
 }else if(route==='characters'){
  wsEl(root,'h1',t('我的角色'));const bar=wsEl(root,'div',null,'ws-toolbar');
  if(await SlothCloud.renderRoleDirectory(root,bar,all))return;
  const imports=wsEl(root,'div',null,'actions');
  wsButton(imports,t('创建 / 导入'),()=>wsGo('create'));
  const quick=wsButton(imports,t('AI快速创建'),openQuickWorkshop);
  quick.hidden=wsRoleSection()!=='rp';
  wsButton(imports,t('示范卡'),openExampleCards);
  const sections=wsEl(root,'div',null,'ws-tabs');
  root.insertBefore(sections,bar);
  for(const [mode,label] of [['companion',t('陪伴')],['rp',t('故事 / RP')],['plain',t('AI助手')]]){
   const button=wsButton(sections,label,async()=>{
    await wsRememberSection(mode);
    quick.hidden=mode!=='rp';
    for(const tab of sections.children)tab.removeAttribute('aria-current');
    button.setAttribute('aria-current','page');
    wsRoleGrid(grid,all);
   });
   if(wsRoleSection()===mode)button.setAttribute('aria-current','page');
  }
  const grid=wsEl(root,'div',null,'ws-role-grid ws-my-roles');wsSearch(bar,'characters',()=>wsRoleGrid(grid,all));
  const sort=wsEl(bar,'select');sort.setAttribute('aria-label',t('角色排序'));sort.add(new Option(t('最近'),'recent'));sort.add(new Option(t('名字'),'name'));
  sort.value=wsRoleSort;sort.onchange=()=>{wsRoleSort=sort.value;wsRoleGrid(grid,all)};
  wsRoleGrid(grid,all);
 }else if(route==='character'){
  let c;try{c=await db.getCharacter(decodeURIComponent(id))}catch{}
  if(c)await wsRolePage(root,c,tab||'overview',all);else await wsReplaceHome();
 }else if(route==='create'){
  renderCreationV023(root);groupCreationEntry(root);
 }else if(!await SlothCloud.renderExtraRoute(root,route))await wsReplaceHome();
}
async function wsReplaceHome(){history.replaceState(null,'','#/chats');await wsRender()}
function wsDataChanged(){
 wsChatTitle();
 if(wsReady&&wsPage.startsWith('chat/')&&!currentChat){wsReplaceHome().catch(showError);return}
 if(wsReady&&wsPage==='chats'&&$('wsPage').querySelector('.ws-groups')){
  const host=$('wsPage').querySelector('.ws-groups');
  cleanedChatList().then(all=>{if(host.isConnected)wsGroups(host,all)}).catch(showError);
 }
}
async function wsInit(){
 const nav=$('wsNavItems'),config=SlothCloud.extendNav(workspaceNav);
 for(const [path,icon,name] of config){
  const b=wsButton(nav,'',()=>wsGo(path==='chats'&&parkedDraft&&!parkedDraft.plain?'chat/'+encodeURIComponent(parkedDraft.id):path,null));
  b.dataset.path=path;wsEl(b,'span',icon).setAttribute('aria-hidden','true');wsEl(b,'span',name);
 }
 SlothCloud.mountWorkspace({nav:$('wsNav')});
 const settings=$('settingsDialog').querySelector('.dialog-body');
 $('wsSettingsPage').append(settings);
 releaseVersion($('wsSettingsPage'));releaseVersion($('wsNav'));
 renderCompanionPromptFuture($('auxModel').closest('section')||$('auxModel').closest('label').parentElement); 
 SlothCloud.placeWorkspaceSettings({host:$('wsSiteSettings')});
 const options=$('wsChatOptions').querySelector('.dialog-body'),common=$('wsChatCommonActions');
 const mobileTitle=wsEl(options,'p','','help');mobileTitle.id='wsMobileChatTitle';options.prepend(mobileTitle);
 const backup=$('exportOne').closest('.ws-chat-action');
 for(const [id,text] of [
  ['backupOneWithoutImages',t('不包含原图（保留缩略图，文件更小）')],
  ['backupOneWithoutSnapshots',t('不含恢复点（发给别人看时用：恢复点里有已删除的旧消息）')]
 ]){
  const label=wsEl(backup,'label',null,'check'),input=wsEl(label,'input');
  input.type='checkbox';input.id=id;label.append(text);
 }
 const actions=wsEl(common,'div',null,'ws-chat-action');
 const label=wsEl(actions,'label',null,'check'),suggestions=wsEl(label,'input');
 suggestions.type='checkbox';suggestions.id='actionSuggestions';label.append(t('回复推荐'));
 wsEl(actions,'small',t('在最新回复下显示回复推荐。点击可填入输入框，编辑后再发送。'),'help');
 const style=wsEl(wsEl(actions,'label',t('我的输入写法'),'field'),'select');
 style.id='inputStyle';
 const styles={'':t('跟着我的写法'),'i-you':t('我 → 你'),'i-them':t('我 → 她/他'),third:t('第三人称')};
 for(const [value,text] of inputStyles)style.add(new Option(styles[value]||text,value));
 wsEl(actions,'small',t('回复推荐按这个写。选定后也会告诉模型怎么理解你的输入；默认跟着你的写法，不额外发提示。'),'help');
 style.onchange=()=>runUI(async()=>{
  const chat=currentChat;
  if(!chat||chat.companion||chat.sourceTranscript)return;
  if(style.value)chat.inputStyle=style.value;
  else delete chat.inputStyle;
  await persistChat(chat);
 });
 common.prepend(actions);
 suggestions.onchange=()=>runUI(async()=>{
  const chat=currentChat;
  if(!chat||chat.companion||chat.sourceTranscript)return;
  chat.actionSuggestions=suggestions.checked;
  renderActionSuggestions($('chatContent'),chat);
  await persistChat(chat);
 });
 const section=wsEl(common,'div',null,'ws-chat-action');
 const chapters=wsButton(section,t('章节'),()=>{$('wsChatOptions').close();renderRPChapters(currentChat);});chapters.id='rpChaptersOpen';
 wsEl(section,'small',t('管理故事模式的章节和摘要，供记忆检索使用。'),'help');
 const reviewChat=wsEl(common,'div',null,'ws-chat-action');
 wsButton(reviewChat,t('用这段对话体检'),()=>{
  $('wsChatOptions').close();
  return openWorkshop({role:currentCharacter,chatId:currentChat.id});
 }).id='workshopChatOpen';
 wsEl(reviewChat,'small',t('看角色在这段对话里哪里出戏、哪条规则没执行，再对应到卡里的写法'),'help');
 const cache=wsEl(common,'div',null,'ws-chat-action');
 cache.append($('cacheBreakdownOpen'));
 wsEl(cache,'small',t('查看本段对话的缓存命中和花费。'),'help');
 const preview=wsEl(common,'div',null,'ws-chat-action');
 wsButton(preview,t('预览本轮请求'),()=>openCompanionRequestPreview()).id='wsCompanionPreview';
 wsEl(preview,'small',t('查看本轮会发给模型的消息和记忆。'),'help');
 const persona=wsEl(common,'details',null,'advanced ws-chat-persona');
 wsEl(persona,'summary',t('本段人设')).id='chatPersonaSummary';
 const personaBody=wsEl(persona,'div',null,'advanced-body');
 wsEl(personaBody,'p',t('跟随默认时，优先使用角色绑定的人设。'),'help');
 personaBody.append($('personaOverride').closest('label'),$('chatPersonaFields'),$('saveChatPersona'));
 const continuation=wsButton(options,t('从这里接着聊'),continueCompanionChat);continuation.id='wsContinueCompanion';continuation.hidden=true;
 options.append($('memoryPanel'));
 const archive=$('wsChatArchive');archive.classList.add('danger');options.append(archive);
 $('sourceContinue').onclick=()=>runUI(continueCompanionChat);
 SlothCloud.bindCapacityAction($('cloudCapacityAction'));
 $('sourceNewChat').onclick=()=>runUI(()=>wsNewChat(currentChat.characterId));
 $('wsChatRename').onclick=()=>runUI(async()=>{$('wsChatOptions').close();await renameChat(currentChat.id);});
 bindChatSwitcherV031();bindRolePanelV031();
 $('chatWorldBody').prepend($('worldOptions'));
 $('wsParking').append($('characterPanel'));
 for(const id of ['characterIntro','importCharacter','settingsODImport','odCharacterFields','setAvatar','exportCard','exportODOriginal','exportODCurrent']){
  const el=$(id);(id==='characterIntro'?el.closest('label'):el).hidden=true;
 }
 $('wsOptionsOpen').onclick=()=>{
  const draft=isDraft(currentChat),source=!!currentChat.sourceTranscript,isCompanion=!!currentChat.companion;
  const archiveLabel=draft?t('放弃草稿'):t('移入回收站');
  archive.textContent=archiveLabel;
  actions.hidden=isCompanion||source||!!currentChat.plain;
  reviewChat.hidden=!!currentChat.plain||draft;
  persona.hidden=!!currentChat.plain;
  suggestions.checked=actionsEnabled(currentChat);
  style.value=explicitInputStyle(currentChat);
  style.disabled=suggestions.disabled=loading||operationBusy;
  preview.hidden=!isCompanion||source;
  continuation.hidden=!isCompanion||draft;
  renderCompanionChatKindOptions();
  persona.open=false;
  renderMemory();renderPersona();
  $('chatWorldOpen').hidden=!worldTable()||draft||source;
  const unavailable={exportOne:draft,exportJsonl:draft,wsChatRename:draft,wsChatFork:draft||source||!currentChat.messages.length,rpChaptersOpen:draft||isCompanion||source||currentChat.plain||currentChat.group};
  for(const [id,hidden] of Object.entries(unavailable))$(id).closest('.ws-chat-action').hidden=hidden;
  $('memoryPanel').hidden=draft||!!currentChat.plain||(isCompanion&&source);
  $('rpMemoryContext').hidden=$('rpMemorySummary').hidden=isCompanion;
  cache.hidden=draft||!!currentChat.plain;
  $('wsChatOptions').showModal();
 };
 $('wsChatOptions').addEventListener('close',()=>{if(memoTimer||summaryTimer)flushEdits().catch(showError)});
 $('chatWorldOpen').onclick=()=>runUI(showChatWorld);
 $('wsChatBack').onclick=()=>runUI(()=>wsGo('chats'));
 SlothCloud.bindChatStorage($('wsChatStorage'));
 $('wsChatFork').onclick=()=>runUI(async()=>{if(currentChat?.messages.length)await forkAt(currentChat.messages.at(-1).id)});
 $('wsChatArchive').onclick=()=>runUI(async()=>{
  if(!currentChat?.plain||isDraft(currentChat))return archiveCurrent();
  $('wsChatOptions').close();
  await removeAssistantChat(currentChat.id);
 });
 $('wsPickApply').onclick=()=>runUI(async()=>{const id=$('wsChatRole').value;$('wsChatPick').close();await wsNewChat(id)});
 $('chooseCharacter').title=t('打开角色主页');
 $('chooseCharacter').onclick=()=>runUI(()=>currentChat?.group?openGroupEditor({role:currentCharacter,chat:currentChat}):currentChat?.plain?assistantSettings():wsGo('character/'+encodeURIComponent(currentCharacter.id)));
 document.addEventListener('change',e=>{if(['worldProvider','provider','model','auxModel','trackerModel','worldModel','webHelperPreset'].includes(e.target.id))refreshModelFallbackLabelsV024();});
 $('settingsBtn').hidden=true;
 worldBind();diceBind();
 if(typeof ResizeObserver==='function'){
  const composer=$('composerWrap');
  new ResizeObserver(()=>document.body.style.setProperty('--mz-composer-height',composer.getBoundingClientRect().height+'px')).observe(composer);
 }
 SlothCloud.mountWorkspace({onStatus:wsChatTitle});
 window.addEventListener('hashchange',async()=>{
  if(!idle('browse')||!(await wsCanLeave())){history.replaceState(null,'','#/'+wsPage);return}
  wsDirty=false;runUI(async()=>{await flushEdits();await wsRender()});
 });
 window.addEventListener('beforeunload',e=>{if(wsHasUnsavedEdits()){e.preventDefault();e.returnValue=''}});
 wsReady=true;
 if(!location.hash)history.replaceState(null,'','#/chats');
 await wsRender();
 if(currentChat&&wsPage.startsWith('chat/'))diceResume(currentChat,currentCharacter);
}

