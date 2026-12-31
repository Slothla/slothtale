/* Card files supply content. Host services supply identity, time, policy and persistence. */
// 存储值与旧备份共用，只在显示时翻译。
const WORKSHOP_ROLE_SOURCE='工坊新建';
const WorkshopImportBridge=(()=>{
  const cardNotice=typeof t==='function'?t:(key,vars)=>key.replace(/\{(\w+)\}/g,(_,name)=>vars[name]);
  const privateKey='slothtale_private_v1',publicKey='slothtale_workshop_v1',personal='slothtale_personal_card';
  const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const own=(v,k)=>record(v)&&Object.hasOwn(v,k);
  function check(ok,msg){if(!ok)throw Error(msg);}
  function classify(raw){
    check(record(raw),cardNotice('角色卡须为 JSON 对象'));
    const envelope=raw.spec===personal;
    if(envelope)check(raw.schema_version===1 && record(raw.payload?.card) && !own(raw,'name')&&!own(raw,'data'),cardNotice('个人卡版本或封套无效'));
    const card=envelope?raw.payload.card:raw,ext=card?.data?.extensions, stack=[[raw,0]];
    while(stack.length){
      const [v,depth]=stack.pop();check(depth<80,cardNotice('卡片嵌套过深'));
      if(!v||typeof v!=='object')continue;
      for(const [k,child] of Object.entries(v)){
        if(/^slothtale_private_/i.test(k)){
          check(envelope&&v===ext&&k===privateKey&&child?.schemaVersion===1,cardNotice('私有载荷须使用唯一的已知个人封套'));
        }
        check(!(k==='relationshipSeed'&&(!envelope||v!==ext?.[privateKey])),cardNotice('关系种子位置无效'));
        if(k==='spec'&&child===personal)check(v===raw,cardNotice('个人封套不能嵌套'));
        stack.push([child,depth+1]);
      }
    }
    return envelope?'personal':own(ext,publicKey)?'workshop':'legacy';
  }
  function parse(text){
    const raw=JSON.parse(text.replace(/^\uFEFF/,''));let count=0;
    let seeds=0;
    // JSON.parse already validated escapes. Scan strings without regex backtracking on large values.
    for(let start=0,end;(start=text.indexOf('"',start))!==-1;start=end+1){
      end=start+1;
      while(text[end]!=='"')end+=text[end]==='\\'?2:1;
      let next=end+1;
      while(/\s/.test(text[next]??''))next++;
      if(text[next]!==':')continue;
      const key=JSON.parse(text.slice(start,end+1));
      if(/^slothtale_private_/i.test(key))count++;
      if(key==='relationshipSeed')seeds++;
    }
    const kind=classify(raw);
    check(count===(kind==='personal'&&own(raw.payload.card.data?.extensions,privateKey)?1:0),cardNotice('私有载荷重复或位置错误'));
    check(seeds===(kind==='personal'&&own(raw.payload.card.data?.extensions?.[privateKey],'relationshipSeed')?1:0),cardNotice('关系种子重复或位置错误'));
    return {raw,kind};
  }
  const bytes=v=>new TextEncoder().encode(v).length;
  function create(s){
    const plans=new WeakMap();let generation=0;
    async function plan(text,choices={}){
      const version=++generation;
      check(typeof text==='string',cardNotice('卡片须为文字'));
      const {raw,kind}=parse(text);check(kind!=='legacy',cardNotice('请从普通卡入口导入'));
      const envelope=kind==='personal',card=envelope?raw.payload.card:raw;
      if(envelope){/*@if:site*/
        check(bytes(text)<=4194304,cardNotice('个人卡超过上传到小站的上限（4 MiB），请精简个人卡副本。'));/*@else*/
        check(bytes(text)<=4194304,cardNotice('个人卡超过上限（4 MiB），请精简个人卡副本。'));/*@endif*/
      }
      s.validateCard(card);
      const data=card.data,ext=data.extensions||{},priv=ext[privateKey]||{},pub=ext[publicKey]||{};
      const mode=choices.mode??(envelope?raw.payload.intent?.mode:undefined)??'rp';
      check(['rp','companion'].includes(mode),cardNotice('需要选择角色模式'));
      const adopted=new Set(choices.adopt??[]), material=[],mapped=[], seed=own(priv,'relationshipSeed');
      const id=s.id(),operationId=s.id(),at=s.now(), clean={extensions:{}};
      for(const k of [...WorkshopCCv2.textFields,'tags','alternate_greetings'])if(own(data,k))clean[k]=structuredClone(data[k]);
      const role={id,mode,name:clean.name,displayName:clean.name,builtIn:false,createdAt:at,updatedAt:at,
        cardVersion:1,versionSource:WORKSHOP_ROLE_SOURCE,scriptPermission:mode==='companion'?'deny':'ask',cardV2:{spec:'chara_card_v2',spec_version:'2.0',data:clean}};
      function selected(path){if(adopted.has(path)){mapped.push(path);return true;}material.push(path);return false;}
      function string(v,max=16000){check(typeof v==='string'&&v.length<=max,cardNotice('文字字段无效或超限'));return v;}
      function number(v,min,max){check(Number.isSafeInteger(v)&&v>=min&&v<=max,cardNotice('数值字段越界'));return v;}
      function date(v,short=false){
        string(v,10);if(v==='')return v;
        const full=short&&/^\d\d-\d\d$/.test(v)?'2000-'+v:v;
        check(/^\d{4}-\d\d-\d\d$/.test(full)&&!Number.isNaN(Date.parse(full))&&new Date(full).toISOString().slice(0,10)===full,cardNotice('日期无效'));return v;
      }
      const api=pub.schemaVersion===1?pub:{};
      for(const [container,key] of [[api,'referenceSettings'],[api,'photoAppearance'],[priv,'companionSettings']]){
        if(own(container,key))check(record(container[key]),cardNotice('{key} 需要对象',{key}));
      }
      for(const k of Object.keys(pub))if(!['schemaVersion','displayName','voiceSamples','referenceSettings','photoAppearance'].includes(k)||pub.schemaVersion!==1)material.push(publicKey+'.'+k);
      if(own(api,'displayName'))role.displayName=string(api.displayName,512);
      if(own(api,'voiceSamples')&&selected('voiceSamples')){
        check(Array.isArray(api.voiceSamples)&&api.voiceSamples.length<=20,cardNotice('语气样本超限'));
        role.voiceSamples=api.voiceSamples.map(v=>string(v,600));
      }
      const limits={budget:[500,16000],excerptBudget:[1,16000],timeout:[1,30],chapterEvery:[5,200]};
      if(own(api,'referenceSettings'))for(const [k,v] of Object.entries(api.referenceSettings||{})){
        const path='referenceSettings.'+k;
        if(['companionWindow','dayDraft','crossChat','review','reviewPrefilter','reviewFix','dayDraftTuning','companionMode','workMode','mixedMode','showCompanionCitations'].includes(k)){
          let value;
          try{value=validateRoleReference(k,v,role);}catch{material.push(path);continue;}
          (role.referenceSettings??={})[k]=value;
          mapped.push(path);
          continue;
        }
        if(!(k==='mode'||Object.hasOwn(limits,k))||k==='chapterEvery'&&mode==='companion'){material.push(path);continue;}
        if(!selected(path))continue;
        if(k==='mode')check(['keyword','standard','detailed','exhaustive'].includes(v),cardNotice('检索模式无效'));else number(v,...limits[k]);
        (role.referenceSettings??={})[k]=v;
      }
      if(own(api,'photoAppearance'))for(const [k,v] of Object.entries(api.photoAppearance||{})){
        const path='photoAppearance.'+k;
        if(!['description','style'].includes(k)){material.push(path);continue;}
        if(selected(path))(role.photoAppearance??={})[k]=string(v);
      }
      if(own(priv,'photoReferences')&&selected('photoReferences')){
        check(Array.isArray(priv.photoReferences)&&priv.photoReferences.length<=12,cardNotice('参考图数量无效'));
        (role.photoAppearance??={}).references=priv.photoReferences.map(ref=>{
          check(record(ref)&&s.safePhoto(ref.data),cardNotice('参考图缺失或格式无效'));
          const mime=ref.data.slice(5,ref.data.indexOf(';'));
          return {id:s.id(),kind:'image',name:string(ref.name??'参考图',200),mime,data:ref.data};
        });
      }
      if(role.photoAppearance)role.photoReferenceStamp=at+'#'+s.id();
      if(own(priv,'companionSettings'))for(const [k,v] of Object.entries(priv.companionSettings||{})){
        const path='companionSettings.'+k;
        if(mode!=='companion'||!['met','tailRounds','anniversaries','weatherCity'].includes(k)){material.push(path);continue;}
        if(!selected(path))continue;
        let val;
        if(k==='met')val=date(v);
        if(k==='tailRounds')val=number(v,1,60);
        if(k==='anniversaries'){
          check(Array.isArray(v)&&v.length<=100,cardNotice('纪念日过多'));
          val=v.map(row=>({name:string(row.name,200),date:date(row.date,true)}));
        }
        if(k==='weatherCity'){
          check(s.validCity(v),cardNotice('日期地点字段无效'));
          val={displayName:string(v.displayName,200),timezone:string(v.timezone,100),latitude:v.latitude,longitude:v.longitude};
        }
        (role.companionSettings??={})[k]=val;(role.companionFieldStamps??={})[k]=at+'#'+s.id();
      }
      const pack=ext.mizuki_smallpack_v06||{};
      for(const k of ['intro','supplement'])if(own(pack,k))role[k]=string(pack[k],4194304);
      if(own(pack,'tracker')&&s.validateTracker&&selected('tracker')){
        const checked=s.validateTracker(pack.tracker?.definition);
        check(!checked.errors?.length&&record(checked.definition),cardNotice('追踪器定义无效'));
        check(WorkshopCCv2.publicCell([],checked.definition),cardNotice('追踪器定义含受限配置'));
        role.tracker={definition:checked.definition,enabled:false,revision:s.id()};
      }
      if(own(pack,'lore')&&selected('lore')){
        check(Array.isArray(pack.lore),cardNotice('资料库格式无效'));
        role.lore=pack.lore.map(item=>{
          check(record(item)&&WorkshopCCv2.strings(item.keys??[]),cardNotice('资料条目格式无效'));
          return {id:s.id(),title:string(item.title??'',512),content:string(item.content,4194304),
            keys:structuredClone(item.keys??[]),constant:item.constant===true,enabled:item.enabled!==false};
        });
      }
      if(own(data,'character_book')&&selected('character_book')){
        check(record(data.character_book)&&Array.isArray(data.character_book.entries),cardNotice('世界书格式无效'));
        check(WorkshopCCv2.publicCell(['cardV2','data','character_book'],data.character_book),cardNotice('世界书含受限配置'));
        clean.character_book=structuredClone(data.character_book);
      }
      for(const k of Object.keys(pack))if(!['intro','supplement','tracker','lore'].includes(k))material.push('mizuki_smallpack_v06.'+k);
      for(const k of Object.keys(ext))if(![privateKey,publicKey,'mizuki_smallpack_v06'].includes(k))material.push(k);
      for(const k of Object.keys(priv))if(!['schemaVersion','relationshipSeed','photoReferences','companionSettings'].includes(k))material.push(k);
      for(const k of Object.keys(data))if(k!=='character_book'&&!own(clean,k))material.push('data.'+k);
      if(seed)check(record(priv.relationshipSeed)&&typeof priv.relationshipSeed.summary==='string'&&Array.isArray(priv.relationshipSeed.events),cardNotice('关系种子结构无效'));
      s.assertSafe(null,role);
      const artifactHash=await s.hash(text);
      // W7 maps the original envelope against the review. No archive is accepted from choices.
      const context={id,at,uid:s.id,artifactHash};
      const fileSeed=seed&&s.fileSeed&&raw.payload.intent?.mode==='companion'&&!s.mapCompanionSeed;
      const seedRows=fileSeed?s.fileSeed.fileEntries(priv.relationshipSeed):[];
      let memory=null;
      if(mode==='companion'&&envelope){
        if(s.mapCompanionSeed)memory=s.mapCompanionSeed(priv.relationshipSeed,context);
        else if(fileSeed&&choices.seedItems)memory=s.fileSeed.mapFile(priv.relationshipSeed,choices.seedItems,context);
      }
      const archive=memory?memory.archive:mode==='companion'&&!seed?s.emptyArchive():null;
      const confirmedPlanHash=await s.hash(s.stable([1,operationId,id,artifactHash,role,archive,mode,[...adopted].sort(),seed,
        ...(memory?[memory.selection]:[])]));
      const preview=Object.freeze({id,operationId,artifactHash,confirmedPlanHash,name:role.displayName,mode,mapped:Object.freeze(mapped),material:Object.freeze(material),seed,
        seedRows,proposals:memory?archive.proposals.map(r=>r.text):[],
        relationship:memory?archive.relationship?.text||'':seed?priv.relationshipSeed.summary:'',
        events:memory?Object.keys(archive.days).length:seed?priv.relationshipSeed.events.length:0,
        status:memory?cardNotice('待确认新建陪伴角色'):seed?cardNotice('已解析，尚未迁入'):cardNotice('待确认新建'),sharing:s.sharing?.(id)??''});
      check(version===generation,cardNotice('预览已被替换'));
      plans.set(preview,{role,archive,version});return preview;
    }
    async function commitNew(p,confirmation,currentText){
      const row=plans.get(p);
      check(row&&row.version===generation&&confirmation&&p.confirmedPlanHash===confirmation,cardNotice('请确认当前预览'));
      check(!p.seed||row.archive,cardNotice('已解析，尚未迁入'));
      check(typeof currentText==='string'&&await s.hash(currentText)===p.artifactHash,cardNotice('原卡已变化，请重新预览'));
      check(plans.has(p)&&row.version===generation,cardNotice('预览已取消或替换'));
      if(!row.pending)row.pending=Promise.resolve().then(()=>s.write({character:structuredClone(row.role),archive:structuredClone(row.archive),
        importJobPolicy:'preserve',workshopNew:{operationId:p.operationId,artifactHash:p.artifactHash,confirmedPlanHash:p.confirmedPlanHash,initialHistory:s.initialHistory}}))
        .finally(()=>{row.pending=null});
      return row.pending;
    }
    return {plan,commitNew,cancel:p=>plans.delete(p)};
  }
  return {create,parse,classify};
})();

function workshopImportHost(mapCompanionSeed){
  return WorkshopImportBridge.create({id:uid,now:iso,stable:RoleFieldsC1.stable,mapCompanionSeed,fileSeed:WorkshopCompanionSeed,
    hash:async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join(''),
    validateTracker:ODTracker.validateDefinition,validateCard:Content.validateCard,assertSafe:RoleFieldsC1.assertSafe,validCity:validWeatherCity,safePhoto:safePhotoReference,
    emptyArchive:emptyCompanionArchive,initialHistory:workshopInitialHistory,write:draft=>db.applyImportedDraft(draft),
    sharing:()=>{/*@if:site*/
      return (SlothCloud.shouldAutoUploadDraft(null,true)?t('新对话默认云端保存。此卡先存本机，关联后的档案按现有设置处理。'):t('新对话默认本机保存。'));/*@else*/
      return t('当前仅在本机保存。');/*@endif*/
    }
  });
}
function workshopChooseImport(preview){
  const dialog=document.createElement('dialog'),form=document.createElement('form');
  form.method='dialog';dialog.append(form);
  wsEl(form,'h2',t('新建角色 · {name}',{name:preview.name}));
  wsEl(form,'p',preview.status+'。'+preview.sharing);
  if(preview.seed)wsEl(form,'p',t('关系摘要：{text} · 事件 {n} 项',{text:preview.relationship,n:companionDisplayCount(preview.events)}));
  const label=wsEl(form,'label',t('角色模式 ')),mode=wsEl(label,'select');
  for(const [key,name] of [['rp',t('故事')],['companion',t('陪伴')]]){const opt=wsEl(mode,'option',name);opt.value=key;}mode.value=preview.mode;
  const inputs=[];
  const supported=/^(?:tracker|lore|character_book|voiceSamples|photoReferences|photoAppearance\.(?:description|style)|referenceSettings\.(?:mode|budget|excerptBudget|timeout|chapterEvery)|companionSettings\.(?:met|tailRounds|anniversaries|weatherCity))$/;
  for(const p of preview.material){
    if(supported.test(p)&&!preview.seed){
      const label=wsEl(form,'label',' '+p,'field'),input=document.createElement('input');input.type='checkbox';input.value=p;label.prepend(input);inputs.push(input);
    }else wsEl(form,'p',t('{item} · 材料已保留、未生效',{item:p}));
  }
  const decisions=[];
  if(preview.seedRows.length){
    wsEl(form,'p',t('个人卡没有原话索引。采用的内容写入关系说明。要生成历史日档，请在原重建工程中核对日期和时区。'));
    for(const row of preview.seedRows){
      const line=wsEl(form,'label',row.text+' ','field'),select=wsEl(line,'select');
      select.add(new Option(t('排除'),'exclude'));select.add(new Option(t('待确认'),'pending'));
      select.add(new Option(t('采用为关系背景'),'adopt'));
      decisions.push([row.id,select]);
    }
  }
  if(!preview.seed||decisions.length){
    const ok=wsEl(form,'button',t('核对新建内容'));ok.value='review';
    if(preview.seed){
      mode.onchange=()=>{ok.disabled=mode.value!=='companion';};
      mode.onchange();
    }
  }
  const cancel=wsEl(form,'button',preview.seed?t('关闭'):t('取消'));cancel.value='cancel';
  document.body.append(dialog);
  return new Promise(resolve=>{dialog.addEventListener('close',()=>{
    dialog.remove();
    const seedItems=Object.fromEntries(decisions.map(([id,select])=>[id,select.value]));
    resolve(dialog.returnValue==='review'?{mode:mode.value,adopt:inputs.filter(i=>i.checked).map(i=>i.value),seedItems}:null);
  },{once:true});dialog.showModal();});
}
let workshopImportQueue=Promise.resolve();
const workshopActiveFiles=new WeakMap();
function workshopDispatchFile(file,context=workshopTakeImportContext()){
  const cardNotice=typeof t==='function'?t:(key,vars)=>key.replace(/\{(\w+)\}/g,(_,name)=>vars[name]);
  if(!file)return Promise.resolve();
  if(workshopActiveFiles.has(file))return workshopActiveFiles.get(file);
  const task=workshopImportQueue.then(async()=>{
    while(operationBusy&&!loading)await new Promise(r=>setTimeout(r,100));
    if(loading&&!idle())return;
    await runUI(async()=>{
      let raw,kind,text,textBytes=file.size;
      if(/\.json$/i.test(file.name)){
        text=await file.text();({raw,kind}=WorkshopImportBridge.parse(text));
        if(raw.spec==='chara_card_v3')textBytes=Content.cardTextSize(file.size,raw.data?.assets);
      }else{
        const decoded=await Content.importCardFile(file,{openZip:Zip.open,onTextSize:size=>{textBytes=size;}});
        raw=decoded.cardV2;kind=WorkshopImportBridge.classify(raw);
        if(kind!=='legacy')text=JSON.stringify(raw);
      }
      if(kind!=='personal'&&textBytes>4*1024*1024&&!await siteConfirm(
        cardNotice('这张卡的文字约 {size} MB（一般在 1 MB 以内）。导入和打开会比较慢。{warning}继续吗？',{
         size:(textBytes/1048576).toFixed(1),
         /*@if:site*/warning:cardNotice('如果开着云同步，它可能超出云端单条上限，只留在本机。'),/*@else*/warning:'',/*@endif*/
        }),
        cardNotice('导入大卡'),cardNotice('继续导入')))return;
      if(kind==='legacy')return workshopLegacyImport(file,context);
      if(context.target)throw appError(cardNotice('工坊卡仅可新建，请从新建入口导入。'));
      const bridge=workshopImportHost(),first=await bridge.plan(text,context.purpose?{mode:context.purpose}:{});
      const choices=await workshopChooseImport(first);bridge.cancel(first);
      if(!choices)return;
      const p=await bridge.plan(text,choices);
      const review=p.seed?[cardNotice('关系说明：{text}',{text:p.relationship||cardNotice('无')}),cardNotice('待确认：{text}',{text:p.proposals.join('\n')||cardNotice('无')}),cardNotice('未采用的内容只留在原文件。')]:[];
      if(!await siteConfirm([p.name,p.mode,...review,...p.mapped,cardNotice('仅保留材料：{items}',{items:typeof tList==='function'?tList(p.material):p.material.join('、')}),p.sharing].join('\n'),cardNotice('确认新建角色'),cardNotice('新建'))){
        bridge.cancel(p);return;
      }
      await bridge.commitNew(p,p.confirmedPlanHash,text);
      for(;;){
        try{await reloadCharacters();await wsSelectRoleAfterImport(p.id);break;}
        catch{if(!await siteConfirm(cardNotice('角色已保存。现在重试刷新角色列表？'),cardNotice('等待刷新'),cardNotice('刷新')))break;}
      }
    });
  });
  workshopImportQueue=task.catch(()=>{});workshopActiveFiles.set(file,task);
  return task.finally(()=>workshopActiveFiles.delete(file));
}
