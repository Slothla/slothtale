/* Positive content projection. Paths are also the presence map for schema 1 snapshots. */
// 手动编辑的存储来源，保持旧版值。
const RoleEditSource=Object.freeze({beforeUpgrade:'升级前原文',manual:'手动编辑',blank:'新建空白'});
const RoleFieldsC1=(()=>{
 const roleFieldText=typeof t==='function'?t:(key,values)=>key.split('@@',1)[0].replace(/\{(\w+)\}/g,(_,k)=>values[k]);
 const data='cardV2.data',ext=data+'.extensions',pack=ext+'.mizuki_smallpack_v06',odm=ext+'.mizuki_od_v08';
 const fields=[],companion=['met','tailRounds','anniversaries','weatherCity'];
 const groups=(id,labelId,label,prefix,keys)=>{for(const key of keys.split(' '))fields.push({id,labelId,label,path:prefix?prefix+'.'+key:key});};
 groups('F01','name',roleFieldText('名字'),'','name displayName');groups('F01','name',roleFieldText('名字'),data,'name');
 groups('F02','listIntro',roleFieldText('列表简介'),'','intro');groups('F02','listIntro',roleFieldText('列表简介'),pack,'intro');
 for(const root of ['od',odm+'.od']){
  groups('F01','name',roleFieldText('名字'),root+'.header','name');
  groups('F02','intro',roleFieldText('简介'),root+'.fields','intro');
  groups('F03','profile',roleFieldText('头部设定'),root+'.header','personality age occupation relationship hobby fetish');
  groups('F03','character',roleFieldText('角色设定'),root+'.fields','apd ed notes');
  groups('F05','storyScenario',roleFieldText('剧情场景'),root+'.fields','scenario');groups('F05','greeting',roleFieldText('开场白'),root,'greetings');
  groups('F12','material',roleFieldText('导入材料'),root,'sources mapping version');
 }
 groups('F04','card',roleFieldText('卡文'),data,'description personality mes_example creator_notes system_prompt post_history_instructions');
 groups('F04','rpRules',roleFieldText('RP 默认规则'),'rpRules','identity agency');
 groups('F05','storyScenarioGreetings',roleFieldText('剧情场景与开场白'),data,'scenario first_mes alternate_greetings');groups('F05','greetingLanguage',roleFieldText('开场白语言'),ext,'mizuki_greeting_languages');
 groups('F06','extras',roleFieldText('补充与形象'),'','supplement avatar voiceSamples');groups('F06','supplement',roleFieldText('补充'),pack,'supplement');
 groups('F07','retrieval',roleFieldText('检索设置'),'referenceSettings','mode companionMode workMode mixedMode showCompanionCitations budget excerptBudget timeout chapterEvery companionWindow dayDraft crossChat review reviewPrefilter reviewFix dayDraftTuning');
 groups('F08','tracker',roleFieldText('追踪器'),'tracker','definition enabled');groups('F08','tracker',roleFieldText('追踪器'),pack+'.tracker','definition enabled');groups('F08','trackerDefinition',roleFieldText('追踪器定义'),odm,'tracker');
 groups('F09','world',roleFieldText('世界表'),ext,'mizuki_world');groups('F10','library',roleFieldText('资料库@@角色字段'),'','lore worldBookImports');groups('F10','library',roleFieldText('资料库@@角色字段'),pack,'lore');groups('F10','worldBook',roleFieldText('世界书'),data,'character_book');
 groups('F11','compatibility',roleFieldText('兼容内容'),ext,'regex_scripts depth_prompt tavern_helper TavernHelper_scripts');groups('F11','quickReplies',roleFieldText('快捷回复'),'','quickReplies');groups('F11','quickReplies',roleFieldText('快捷回复'),pack,'quickReplies');
 groups('F12','author',roleFieldText('作者资料'),data,'tags creator character_version');groups('F12','format',roleFieldText('格式'),'cardV2','spec spec_version');groups('F12','importFormat',roleFieldText('导入格式'),odm,'version');
 groups('F13','appearance',roleFieldText('外貌'),'photoAppearance','description style references');groups('F14','companion',roleFieldText('陪伴设置'),'companionSettings',companion.join(' '));
 const localFields=[];
 function local(id,label,scope,prefix,keys){
  for(const key of keys.split(' '))localFields.push({id,label,scope,path:prefix?prefix+'.'+key:key});
 }
 local('F15',roleFieldText('陪伴人工档案'),'companion','archive','relationship days voice corrections settings.emotion settings.workOpening settings.ownLife settings.assembly');
 local('F16',roleFieldText('角色用途'),'local','','mode');
 for(const root of ['tavern',pack+'.tavern']){
  local('F17',roleFieldText('兼容与显示偏好'),'local',root,'macros regex htmlPanels dynamicPolicy worldMode worldBudgetChars depthEnabled cacheLayoutV029 statusPlacementV029');
  local('F18',roleFieldText('MVU 配置'),'local',root,'mvu mvuAuxHistoryV028');
  local('F23',roleFieldText('辅助模型请求'),'authorization',root,'mvuAuxUpdateV028');
  local('F24',roleFieldText('陪伴兼容与深度许可'),'authorization',root,'companionMacros companionRegex depthLimit depthLimits');
  local('F26',roleFieldText('共享运行域'),'authorization',root,'sharedRealmV028');
 }
 local('F17',roleFieldText('显示偏好'),'local','','hideOdGreetingTitle statusSidebarCollapsedV028 cacheImportV029');
 local('F17',roleFieldText('历史隐藏字段'),'local','','hiddenLatestOnly');
 local('F17',roleFieldText('角色回复长度'),'local','','replyLengthPref');
 local('F17',roleFieldText('表情识别'),'local','','expressionSource');
 local('F17',roleFieldText('立绘'),'local','','spriteMode');
 local('F17',roleFieldText('角色采样参数'),'local','','generationParams useCardGenerationParams');
 local('F18',roleFieldText('本机脚本与插件选择'),'local','','scriptControlsV026.disabledScripts scriptPluginsV026 scriptToastModeV030');
 local('F19',roleFieldText('版本与运行状态'),'metadata','','tracker.revision photoReferenceStamp companionFieldStamps cardVersion updatedAt');
 local('F19',roleFieldText('版本与运行状态'),'metadata',pack+'.tracker','revision');
 local('F20',roleFieldText('身份与管理'),'metadata','','id builtIn cardEdited createdAt sourceId cloudSource copyOfV028 cardImportReport versionSource roleArchived appearanceSharingV027');
 local('F20',roleFieldText('卡片来源'),'metadata',ext,'mizuki_source_id');
 local('F21',roleFieldText('全局设置'),'global','','settings provider profiles secrets');
 for(const prefix of ['',pack]){
  local('F22',roleFieldText('脚本授权'),'authorization',prefix,'scriptPermission scriptControlsV026.confirmed scriptControlsV026.generate scriptControlsV026.editHistory scriptControlsV026.injectPrompt scriptControlsV026.network scriptControlsV026.domains');
 }
 local('F25',roleFieldText('本机信任账本'),'authorization','','scriptRestoredPermissionsV026 meta.mizuki:local-script-trust:v027');
 local('F26',roleFieldText('共享运行域账本'),'authorization','meta','mizuki:local-shared-realm:v028');
 local('F27',roleFieldText('敏感追踪器读取'),'confirmation',ext+'.mizuki_world','items[].reads entities[].reads');
 const unsafe=new Set(['__proto__','constructor','prototype']);
 const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 function stable(x){
  if(x===undefined)return 'u';
  if(Array.isArray(x))return '['+x.map(stable).join(',')+']';
  if(record(x))return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+stable(x[k])).join(',')+'}';
  return JSON.stringify(x);
 }
 function read(obj,path){
  for(const key of path){if(!record(obj)||!Object.hasOwn(obj,key))return {present:false};obj=obj[key];}
  return {present:true,value:obj};
 }
 function write(obj,path,cell){
  if(path.some(k=>unsafe.has(k)))throw Error(roleFieldText('无效的字段路径'));
  for(const k of path.slice(0,-1)){if(!record(obj[k])){if(!cell.present)return;obj[k]={};}obj=obj[k];}
  if(cell.present)obj[path.at(-1)]=structuredClone(cell.value);else delete obj[path.at(-1)];
 }
 const reserved=new Set('mizuki_source_id mizuki_od_v08 mizuki_smallpack_v06 scriptPermission scriptControlsV026 scriptPluginsV026 scriptRestoredPermissionsV026 tavern settings secrets companionSettings'.split(' '));
 function entries(...roles){
  const paths=fields.map(f=>({...f,parts:f.path.split('.')}));
  for(const prefix of [data,ext]){
   const base=prefix.split('.'),known=new Set(paths.filter(f=>f.path.startsWith(prefix+'.')).map(f=>f.parts[base.length]));
   for(const role of roles)for(const k of Object.keys(read(role,base).value||{})){
    if(unsafe.has(k)||reserved.has(k)||known.has(k))continue;
    paths.push({id:'F12',labelId:'extensions',label:roleFieldText('其他卡片扩展'),path:[...base,k].join('.'),parts:[...base,k],unknown:true});known.add(k);
   }
  }
  return paths;
 }
 // Preserve opaque children of recognized extension containers outside the live role.
 function originals(role){
  const found={};
  function scan(prefix){
   const parts=prefix.split('.'),node=read(role,parts).value;
   if(!record(node))return;
   const known=[...fields,...localFields].map(f=>f.path);
   for(const [key,value] of Object.entries(node)){
    if(unsafe.has(key)||reserved.has(key))continue;
    const path=prefix+'.'+key;
    if(known.includes(path))continue;
    if(known.some(p=>p.startsWith(path+'.'))){scan(path);continue;}
    found[JSON.stringify([...parts,key])]=structuredClone(value);
   }
  }
  scan(pack);scan(odm);return found;
 }
 // These values are shown as text and stored only in metadata.
 function originalChanges(previous={},next={}){
  previous??={};next??={};
  const messages=[];
  let remaining=2048;
  function fits(value,depth){
   if(--remaining<0||depth>48)return false;
   if(value&&typeof value==='object'){
    for(const key in value)if(Object.hasOwn(value,key)&&!fits(value[key],depth+1))return false;
   }
   return true;
  }
  const describe=(value,limited)=>{
   if(value===undefined)return roleFieldText('缺失，0 字节');
   const type=value===null?'null':Array.isArray(value)?roleFieldText('数组'):typeof value;
   if(limited)return roleFieldText('{type}，字节数未统计',{type});
   return roleFieldText('{type}，{size} 字节',{type,size:new TextEncoder().encode(JSON.stringify(value)).length});
  };
  const keys=[...new Set([...Object.keys(previous),...Object.keys(next)])];
  for(const [index,key] of keys.entries()){
   const a=previous[key],b=next[key];
   if(a===b)continue;
   const details=[];let total=0,truncated=!fits(a,0)||!fits(b,0);
   function visit(left,right,path){
    if(left===right||truncated)return;
    if(--remaining<0||path.length>48){truncated=true;return;}
    const array=Array.isArray(left)||Array.isArray(right);
    const container=v=>array?Array.isArray(v):record(v);
    if((left===undefined||container(left))&&(right===undefined||container(right))){
     const keys=new Set([...Object.keys(left||{}),...Object.keys(right||{})]);
     if(keys.size){
      for(const k of keys){
       visit(left&&Object.hasOwn(left,k)?left[k]:undefined,right&&Object.hasOwn(right,k)?right[k]:undefined,[...path,k]);
       if(truncated)break;
      }
      return;
     }
     if(left!==undefined&&right!==undefined)return;
    }
    total++;if(details.length===3)return;
    const show=v=>v===undefined?roleFieldText('（无）'):JSON.stringify(v);
    const from=show(left),to=show(right);
    let i=0;while(i<from.length&&from[i]===to[i])i++;
    const start=Math.max(0,i-18);
    const clip=t=>(start?'…':'')+t.slice(start,start+75)+(t.length>start+75?'…':'');
    details.push(path.join('.')+'：'+clip(from)+' → '+clip(to));
   }
   visit(a,b,JSON.parse(key));
   if(!total&&!truncated)continue;
   const lines=[roleFieldText('其他卡片扩展 {path}（JSON UTF-8：{before} → {after}）',{path:JSON.parse(key).join('.'),before:describe(a,truncated),after:describe(b,truncated)}),...details];
   if(truncated)lines.push(roleFieldText('另有 {count}+ 处待核对',{count:Math.max(1,total-details.length)}));
   else if(total>details.length)lines.push(roleFieldText('另有 {count} 处',{count:total-details.length}));
   messages.push(lines.join('\n'));
   if(truncated&&remaining<=0){
    const rest=keys.length-index-1;
    if(rest)messages.push(roleFieldText('本次比较预算已用尽，后续 {count} 个扩展键未展开。',{count:rest}));
    break;
   }
  }
  return messages;
 }
 // Only entry classifications carry automatic at/source metadata. Unknown extensions remain opaque.
 function cacheEntries(input,previous){
  const result=structuredClone(input);
  function visit(value,old){
   if(Array.isArray(value)){
    const id=x=>x?.id??x?.uid;
    const index=new Map((Array.isArray(old)?old:[]).filter(x=>id(x)!=null).map(x=>[id(x),x]));
    value.forEach((v,i)=>visit(v,id(v)==null?old?.[i]:index.get(id(v))));return;
   }
   if(!record(value))return;
   for(const [k,v] of Object.entries(value)){
    if(k!=='cacheClassV029'||!record(v)){visit(v,old?.[k]);continue;}
    const prior=old?.[k];
    for(const key of ['at','source']){
     if(previous===undefined)delete v[key];
     else if(record(prior)&&prior.kind===v.kind){if(Object.hasOwn(prior,key))v[key]=prior[key];else delete v[key];}
    }
   }
  }
  visit(result,previous);return result;
 }
 // These V2 containers may be present even when no child survives content filtering.
 function preserveExtensionContainers(source,result){
  const containers=new Set([ext,pack]);
  for(const f of fields){
   const parts=f.path.split('.');
   for(let n=1;n<parts.length;n++)containers.add(parts.slice(0,n).join('.'));
  }
  for(const path of [...containers].sort((a,b)=>b.length-a.length)){
   const parts=path.split('.');
   if(record(read(source,parts).value)&&!record(read(result,parts).value))
    write(result,parts,{present:true,value:{}});
   else if(!read(source,parts).present&&record(read(result,parts).value)&&!Object.keys(read(result,parts).value).length)
    write(result,parts,{present:false});
  }
 }
 function snapshot(role){
  const out={fieldSchema:1};
  for(const f of entries(role)){
   const cell=read(role,f.parts);if(!cell.present)continue;
   if(f.id==='F10')cell.value=cacheEntries(cell.value);
   write(out,f.parts,cell);
  }
  preserveExtensionContainers(role,out);
  return out;
 }
 function target(r){
  const material=MizukiPluginFormatV026;
  return stable([material.scripts(r),material.textFields(r).filter(x=>material.frontend(x)),
   r.cardV2?.data?.extensions?.regex_scripts,r.scriptControlsV026?.disabledScripts,r.scriptPluginsV026,r.mode]);
 }
 function cleanMirror(role){
  const mirror=read(role,pack.split('.')).value;if(!record(mirror))return;
  delete mirror.scriptPermission;delete mirror.scriptControlsV026;delete mirror.scriptRestoredPermissionsV026;
  if(record(mirror.tavern)){
   for(const f of localFields.filter(f=>f.scope==='authorization'&&f.path.startsWith(pack+'.tavern.')))delete mirror.tavern[f.path.split('.').at(-1)];
   // The legacy initializer replaces the complete settings object from this mirror.
   // Preserve only active local preferences, including existing locally confirmed capabilities.
   if(!Object.keys(mirror.tavern).length||tavernGrants.some(k=>Object.hasOwn(role.tavern||{},k)))delete mirror.tavern;
  }
 }
 const tavernGrants=localFields.filter(f=>f.scope==='authorization'&&f.path.startsWith('tavern.')).map(f=>f.path.slice(7));
 const controlKeys=['confirmed','generate','editHistory','injectPrompt','network','domains'];
 function assertSafe(before,next){
  const changed=before&&target(before)!==target(next),mirror=read(next,pack.split('.')).value||{};
  function check(ok){if(!ok)throw Error(roleFieldText('许可与本机执行目标不一致，请重新核对'));}
  const restricted=next.mode==='companion'||before?.scriptPermission==='deny';
  const permission=r=>r?.scriptPermission||'ask';
  const expected=restricted?'deny':changed?'ask':permission(before);
  check(permission(next)===expected||(!changed&&before&&restricted&&permission(next)===permission(before)&&permission(next)!=='allow'));
  for(const key of ['scriptPermission','scriptControlsV026','scriptRestoredPermissionsV026'])check(!Object.hasOwn(mirror,key));
  const equivalent=(a,b)=>stable(a)===stable(b);
  for(const key of controlKeys){
   const fallback=key==='domains'?[]:false;
   check(equivalent(next.scriptControlsV026?.[key]??fallback,(!changed&&before?.scriptControlsV026?.[key])||fallback));
  }
  for(const key of tavernGrants){
   const local=changed?undefined:before?.tavern?.[key];
   check(!Object.hasOwn(mirror.tavern||{},key));
   // tavernApplyCardV025 replaces the entire preference object when the mirror exists.
   for(const effective of [next.tavern,mirror.tavern||next.tavern])
    check(equivalent(effective?.[key]??false,local??false));
  }
  for(const path of [['scriptRestoredPermissionsV026'],['meta','mizuki:local-script-trust:v027'],['meta','mizuki:local-shared-realm:v028']])
   check(equivalent(read(next,path),read(changed?null:before,path)));
 }
 // Import initialization resets grants on the file object. Only the persisted role
 // supplies local authority, including the complete controls and disabled-script list.
 const importGrantPaths=[...new Set(localFields.filter(f=>f.scope==='authorization'&&!f.path.startsWith(pack+'.'))
  .map(f=>f.path.startsWith('scriptControlsV026.')?'scriptControlsV026':f.path))].map(p=>p.split('.'));
 function keepLocalAuthorization(before,next){
  for(const path of importGrantPaths)write(next,path,read(before,path));
 }
 function invalidate(before,after){
  cleanMirror(after);
  if(!before||target(before)===target(after))return;
  after.scriptPermission=after.mode==='companion'||after.scriptPermission==='deny'?'deny':'ask';
  after.scriptControlsV026={...after.scriptControlsV026,confirmed:false,generate:false,editHistory:false,injectPrompt:false,network:false,domains:[]};
  delete after.scriptRestoredPermissionsV026;
  if(after.meta){delete after.meta['mizuki:local-script-trust:v027'];delete after.meta['mizuki:local-shared-realm:v028'];}
  if(after.tavern){
   after.tavern={...after.tavern,sharedRealmV028:false,mvuAuxUpdateV028:false,companionMacros:false,companionRegex:false};
   delete after.tavern.depthLimit;delete after.tavern.depthLimits;
  }
 }
 function rename(before,out){
  if(!before||before.name===out.name)return;
  const alias=before.displayName;
  if((!alias||alias===before.name)&&(!out.displayName||out.displayName===alias))out.displayName=out.name;
  else if(alias&&alias!==before.name&&out.displayName===out.name)out.displayName=alias;
 }
 function reads(role){
  const world=read(role,(ext+'.mizuki_world').split('.')).value||{};
  const definition=role?.tracker?.definition||{};
  const labels=new Map();
  function visit(o){if(!o||typeof o!=='object')return;if(typeof o.key==='string')labels.set(o.key,o.label||o.key);Object.values(o).forEach(visit);}
  visit(definition);
  const out=new Set();
  for(const kind of ['items','entities'])for(const item of Array.isArray(world[kind])?world[kind]:[]){
   for(const key of Array.isArray(item?.reads)?item.reads:[]){
    const label=labels.get(key)||key;
    if(!labels.has(key)||diceProgressField({key,label}))out.add(JSON.stringify([kind,item.id,item.name,key,label]));
   }
  }
  return out;
 }
 function mirrorGroups(before){
  // Propagate an edit only between mirrors which agreed before and have one unambiguous new value.
  const mirrors=[
   ['name',data+'.name','od.header.name',odm+'.od.header.name'],
   ['intro',pack+'.intro'],['supplement',pack+'.supplement'],['lore',pack+'.lore'],
   ['quickReplies',pack+'.quickReplies'],['tracker.enabled',pack+'.tracker.enabled'],
   ['tracker.definition',pack+'.tracker.definition',odm+'.tracker']
  ];
  if(before.od){
   mirrors.push(['od.fields.intro',odm+'.od.fields.intro',data+'.creator_notes','intro',pack+'.intro'],
    ['od.fields.scenario',odm+'.od.fields.scenario',data+'.scenario']);
   for(const f of fields.filter(f=>f.path.startsWith('od.')))mirrors.push([f.path,odm+'.'+f.path]);
  }
  return mirrors;
 }
 function derivedMirrors(role){
  const od=role?.od,d=role?.cardV2?.data,paths=new Set();
  if(!od||!d)return paths;
  if(od.fields&&od.header&&typeof ODImport!=='undefined'&&typeof d.description==='string'&&d.description===ODImport.definitionText(od))
   paths.add(data+'.description');
  if(Array.isArray(od.greetings)){
   if(d.first_mes===od.greetings[0]?.text&&Object.hasOwn(d,'first_mes'))paths.add(data+'.first_mes');
   if(Array.isArray(d.alternate_greetings)&&stable(d.alternate_greetings)===stable(od.greetings.slice(1).map(g=>g.text)))paths.add(data+'.alternate_greetings');
  }
  return paths;
 }
 function reconcile(before,out,planned=false){
  if(!before)return;
  for(const group of planned?[]:mirrorGroups(before)){
   const paths=group.map(p=>p.split('.')),originals=new Map();
   for(const path of paths){
    const was=read(before,path);if(!was.present)continue;
    const k=stable(was);if(!originals.has(k))originals.set(k,[]);originals.get(k).push(path);
   }
   for(const [old,members] of originals){
    const changed=new Map();
    for(const path of members){const cell=read(out,path),key=stable(cell);if(key!==old)changed.set(key,cell);}
    if(changed.size===1)for(const path of members)write(out,path,changed.values().next().value);
   }
  }
  const old=before.od,od=out.od,d=out.cardV2?.data,previous=before.cardV2?.data;
  if(!old||!od||!d||!previous||stable(old)===stable(od))return;
  if(previous.description===ODImport.definitionText(old)&&d.description===previous.description)d.description=ODImport.definitionText(od);
  if(Array.isArray(old.greetings)&&Array.isArray(od.greetings)&&stable(old.greetings)!==stable(od.greetings)){
   if(previous.first_mes===old.greetings[0]?.text&&d.first_mes===previous.first_mes)d.first_mes=od.greetings[0]?.text||'';
   const alternatives=gs=>gs.slice(1).map(g=>g.text);
   if(stable(previous.alternate_greetings)===stable(alternatives(old.greetings))&&stable(d.alternate_greetings)===stable(previous.alternate_greetings))
    d.alternate_greetings=alternatives(od.greetings);
  }
 }
 function plan(before,input,{legacy=false,appearance=true,keepManaged=false,confirmReads=false,planned=false}={}){
  const out=structuredClone(before||{}),pending=[];
  const add=(code,message)=>{if(!pending.some(p=>p.code===code&&p.message===message))pending.push({code,message});};
  for(const field of entries(before,input)){
   if(keepManaged&&['lore',pack+'.lore','supplement',pack+'.supplement','avatar'].includes(field.path))continue;
   const cell=read(input,field.parts),old=read(before,field.parts);
   if(legacy&&!cell.present||!appearance&&field.id==='F13'||stable(cell)===stable(old))continue;
   if(before&&field.id==='F08'&&field.parts.at(-1)!=='enabled'){add('tracker',roleFieldText('追踪器定义变更需与对话恢复点一起保存'));continue;}
   if(before&&field.id==='F12'&&field.parts[0]==='cardV2'&&field.parts.length===2){if(old.present&&cell.present)add('format',roleFieldText('卡片格式变更需单独导入'));if(old.present||!cell.present)continue;}
   if(field.parts[0]==='rpRules'&&cell.present&&typeof cell.value!=='boolean'){add('settings',roleFieldText('请核对 RP 默认规则开关'));continue;}
   if(field.id==='F07'&&cell.present){
    const key=field.parts.at(-1),v=cell.value;
    const limits={budget:[500,16000],excerptBudget:[1,16000],timeout:[1,30],chapterEvery:[5,200]};
    let valid;
    if(key==='mode')valid=['keyword','standard','detailed'].includes(v);
    else if(Object.hasOwn(limits,key))valid=Number.isInteger(v)&&v>=limits[key][0]&&v<=limits[key][1];
    else{
     try{validateRoleReference(key,v,out);valid=true;}catch{valid=false;}
    }
    if(!valid){add('settings',roleFieldText('检索设置需要核对：{key}',{key}));continue;}
   }
   if(field.id==='F10'&&cell.present&&old.present)cell.value=cacheEntries(cell.value,old.value);
   write(out,field.parts,cell);
  }
  if(!legacy)preserveExtensionContainers(input,out);
  if(!legacy)reconcile(before,out,planned);
  rename(before,out);
  const prior=reads(before);
  for(const item of reads(out))if(!prior.has(item)){
   const [,id,name,key,label]=JSON.parse(item);
   add('reads',roleFieldText('允许骰子/NPC「{name}」读取追踪器字段「{label}」（{key}）',{name:name||id,label,key}));
  }
  if(!confirmReads&&pending.some(p=>p.code==='reads')){
   const path=(ext+'.mizuki_world').split('.');write(out,path,read(before,path));
  }
  invalidate(before,out);
  return {role:out,pending};
 }
 // Accept persisted UTC ISO stamps, with or without the legacy nonce. Invalid or
 // unrepresentable evidence must never enter a lexical merge or its high-water map.
 function stampTime(value){
  if(typeof value!=='string')return NaN;
  const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{3})?Z(?:#[^\s#]+)?$/.exec(value);
  if(!m)return NaN;
  const iso=m[1]+(m[2]||'.000')+'Z',t=Date.parse(iso);
  return Number.isFinite(t)&&new Date(t).toISOString()===iso?t:NaN;
 }
 function observed(history,additions={}){
  const result={};
  const invalid=new Set();
  for(const values of [...history.map(row=>row.observedStamps),additions]){
   for(const k of Array.isArray(values?.unreliable)?values.unreliable:[])if(k==='appearance'||companion.includes(k))invalid.add(k);
   for(const [k,v] of Object.entries(values||{})){
    if((k!=='appearance'&&!companion.includes(k))||v==null||v==='')continue;
    if(!Number.isFinite(stampTime(v)))invalid.add(k);
    else if(!result[k]||v>result[k])result[k]=v;
   }
  }
  if(invalid.size)result.unreliable=[...invalid].sort();
  return result;
 }
 function stamp(known,now,suffix){
  if(!Number.isFinite(now))throw Error(roleFieldText('本机时间无效，请核对后恢复'));
  let timestamp=now;
  for(const value of known){
   if(value==null||value==='')continue;
   const time=stampTime(value);if(!Number.isFinite(time))throw Error(roleFieldText('时间标记无效，请先核对版本'));
   // Without milliseconds, Z sorts after the dot of the same second.
   timestamp=Math.max(timestamp,time+(value[19]==='Z'?1000:1));
  }
  if(timestamp>Date.UTC(9999,11,31,23,59,59,999))throw Error(roleFieldText('时间标记超出可递增范围，请核对版本'));
  const next=new Date(timestamp).toISOString()+'#'+suffix;
  if(!Number.isFinite(stampTime(next))||known.some(v=>v&&next<=v))throw Error(roleFieldText('无法生成更高的时间标记'));
  return next;
 }
 function losses(before,next){
  const a=before?.photoAppearance||{},b=next?.photoAppearance||{},list=[];
  if((a.references?.length||0)>(b.references?.length||0))list.push(['references',roleFieldText('参考照从 {before} 张减少到 {after} 张',{before:a.references.length,after:b.references?.length||0})]);
  for(const [key,label] of [['description',roleFieldText('外貌描述')],['style',roleFieldText('画风')]])if(String(a[key]||'').trim()&&!String(b[key]||'').trim())list.push([key,roleFieldText('清空{label}',{label})]);
  return list;
 }
 function preview(before,card){
  const result=[],groups=new Set(),families={
   name:['name',data+'.name','od.header.name',odm+'.od.header.name'],
   intro:['od.fields.intro',odm+'.od.fields.intro',data+'.creator_notes'],listIntro:['intro',pack+'.intro']
  };
  const hasOD=!!(before.od||card.od||read(before,(odm+'.od').split('.')).value||read(card,(odm+'.od').split('.')).value);
  for(const f of entries(before,card)){
   const from=read(before,f.parts),to=read(card,f.parts);
   if(f.id==='F10')for(const cell of [from,to])if(cell.present)cell.value=cacheEntries(cell.value);
   const a=stable(from),b=stable(to);
   if(a===b)continue;
   let label=f.label+' · '+f.parts.at(-1),group=null;
   if(families.name.includes(f.path)){label=roleFieldText('名字');group='name';}
   if(f.path==='displayName')label=roleFieldText('显示名');
   const odIntro=families.intro;
   if(odIntro.includes(f.path)||families.listIntro.includes(f.path)){
    if(f.path===data+'.creator_notes'&&!hasOD)label=roleFieldText('作者备注');
    else{
     const isOD=hasOD&&(odIntro.includes(f.path)||(a===stable(read(before,['od','fields','intro']))&&b===stable(read(card,['od','fields','intro']))));
     label=isOD?roleFieldText('简介'):roleFieldText('列表简介');group=isOD?'intro':'listIntro';
    }
   }
   const key=stable([group||f.parts,a,b]);if(groups.has(key))continue;groups.add(key);
   result.push({field:f,label,group,from,to});
  }
  const sources={'name':roleFieldText('角色'),'cardV2.data.name':'V2','od.header.name':roleFieldText('顶层 OD'),[odm+'.od.header.name']:roleFieldText('OD 镜像'),
   'intro':roleFieldText('角色列表'),[pack+'.intro']:roleFieldText('扩展包列表'),'od.fields.intro':roleFieldText('顶层 OD'),[odm+'.od.fields.intro']:roleFieldText('OD 镜像'),[data+'.creator_notes']:roleFieldText('V2 作者备注')};
  for(const [group,paths] of Object.entries(families)){
   const pairs=new Map();
   for(const path of paths){
    const from=read(before,path.split('.')),to=read(card,path.split('.'));if(!from.present&&!to.present)continue;
    const pair=stable([from,to]);if(!pairs.has(pair))pairs.set(pair,[]);
    pairs.get(pair).push(sources[path]);
   }
   if(pairs.size>1)for(const row of result.filter(row=>row.group===group)){
    const names=pairs.get(stable([row.from,row.to]));
    if(names)row.label+=' · '+names.join(' / ');
   }
  }
  return result;
 }
 return {fields,localFields,companion,entries,stable,read,write,snapshot,plan,mirrorGroups,derivedMirrors,reconcile,invalidate,cleanMirror,rename,stamp,stampTime,observed,originals,originalChanges,assertSafe,keepLocalAuthorization,preview,losses};
})();
