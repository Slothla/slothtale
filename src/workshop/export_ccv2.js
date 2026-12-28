/* Build each exchange surface from the model's presence cells. */
const WorkshopCCv2=(()=>{
  const textFields='name description personality scenario first_mes mes_example creator_notes system_prompt post_history_instructions creator character_version'.split(' ');
  const strings=v=>Array.isArray(v)&&v.every(s=>typeof s==='string');
  const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  function put(root,parts,value){
    for(const k of parts.slice(0,-1)){if(!Object.hasOwn(root,k))root[k]={};root=root[k];}
    root[parts.at(-1)]=structuredClone(value);
  }
  const extPath=['cardV2','data','extensions'];
  const odPath=[...extPath,'mizuki_od_v08','od'];
  const packPath=[...extPath,'mizuki_smallpack_v06'];
  const starts=(path,prefix)=>prefix.every((k,i)=>path[i]===k);
  function publicCell(path,value){
    const denied=k=>workshopRestrictedKey(k) || /^(?:idSource|grants?|relationshipSeed|photoReferences|companionSettings|authoring|reconstruction|tavern)$/i.test(k);
    if(path.some(denied))return false;
    const pending=[[path,value]];
    while(pending.length){
      const [parts,v]=pending.pop(),k=parts.at(-1),parent=parts.slice(0,-1);
      const odRoot=parent.length===1&&parent[0]==='od' || parent.length===odPath.length&&starts(parent,odPath);
      if(denied(k??'') || odRoot&&['sources','mapping'].includes(k))return false;
      if(k==='revision'&&parent.at(-1)==='tracker' && (parent.length===1||starts(parent,packPath)))return false;
      if(k==='archive'&&(parts.length===1 || parent.length===extPath.length&&starts(parent,extPath)))return false;
      if(v&&typeof v==='object')for(const [key,child] of Object.entries(v))pending.push([[...parts,key],child]);
    }
    return !workshopSourceHasCredentials(JSON.stringify(value));
  }
  function layoutHash(layout,data,stable,hash){
    if(!obj(layout)||!Array.isArray(layout.sections)||!layout.sections.length)return false;
    const source={},ids=new Set();
    for(const row of layout.sections){
      if(!obj(row)||typeof row.id!=='string'||!row.id||ids.has(row.id)||!['character','runtime','scenario'].includes(row.owner))return false;
      ids.add(row.id);
      if(typeof row.field!=='string')return false;
      const greeting=/^alternate_greetings\[(0|[1-9]\d*)\]$/.exec(row.field);
      if(!greeting&&!textFields.includes(row.field))return false;
      const raw=greeting?data.alternate_greetings?.[Number(greeting[1])]:data[row.field];
      if(typeof raw!=='string'||!Number.isSafeInteger(row.start)||!Number.isSafeInteger(row.end)||row.start<0||row.start>row.end||row.end>raw.length)return false;
      source[row.field]={present:true,value:raw};
    }
    return hash(stable(source));
  }
  function layoutValid(layout,data,stable,hash){
    const digest=layoutHash(layout,data,stable,hash);
    return typeof digest==='string'&&layout.compiledFromHash===digest;
  }
  function build(m,opts,fields,hash,loss){
    const data={extensions:{}},role={},od={},pack={},extra={schemaVersion:1},privateData={schemaVersion:1};
    for(const area of fields.areas)for(const [encoded,cell] of Object.entries(m[area])){
      if(!cell.present)continue;
      const path=JSON.parse(encoded),p=path.join('.'),v=cell.value;
      const note=(id,reason,severity)=>loss(id,fields.describe(path)?.id||'F12',p,reason,severity);
      if(area==='authoring'||area==='reconstruction'||area==='relationshipSeed'||m.omissions.some(a=>fields.stable(a)===fields.stable(path))){
        if(p.endsWith('.notes'))note('L28','作者笔记保存在工程中');
        else if(p!=='mode')note('L17','原始材料保存在工程中');
        continue;
      }
      if(path.length===2&&starts(path,['photoAppearance','references'])||area==='companionConfig'){
        if(fields.sourceHasCredentials(JSON.stringify(v))){note('L23','受限私人材料已隔离');continue;}
        if(opts.target==='personal'&&opts.privateFields?.includes(p)){
          if(path.length===2&&starts(path,['photoAppearance','references']))privateData.photoReferences=structuredClone(v);
          else put(privateData,path,v);
        }else note(path[0]==='photoAppearance'?'L10':'L16','私人字段保存在工程中');
        continue;
      }
      if(!publicCell(path,v)||path.length===3&&starts(path,['cardV2','data','id'])){note(/sources|mapping|notes/.test(p)?'L28':'L23','原始字段隔离在工程中');continue;}
      if(path[0]==='od'){put(od,path.slice(1),v);continue;}
      if(starts(path,odPath)){
        put(role,['odMirror',...path.slice(5)],v);continue;
      }
      if(starts(path,packPath)){
        put(pack,path.slice(4),v);continue;
      }
      if(starts(path,['cardV2','data'])){
        if(area==='sourcePreservation')note('L20','保留原字段，目标行为未知');
        put(data,path.slice(2),v);continue;
      }
      if(path[0]!=='workshop')put(role,path,v);
      else if(v!=='' && v!=null)put(role,path,v);
    }
    const keptUnknown=m.authoring[JSON.stringify(['workshop','authoring','targetHints'])]?.value?.unknownPublic;
    const publicExt=fields.stable([...extPath,'slothtale_workshop_v1']);
    for(const p of m.omissions)if(!(keptUnknown&&fields.stable(p)===publicExt))loss(/sources|mapping|notes/.test(p.join('.'))?'L28':/tracker.*(?:revision|snapshot)/i.test(p.join('.'))?'L07':'L23','F12',p.join('.'),'原始字段未进入卡');
    const mirror=role.odMirror||{};
    const currentOD={version:1,sources:[],mapping:{},...mirror,...od,fields:{...mirror.fields,...od.fields},header:{...mirror.header,...od.header}};
    const layout=[];
    if(!Object.hasOwn(data,'description')){
      const authored=role.workshop||{};
      const segments=[['character','apd',currentOD.fields.apd],['runtime','ed',currentOD.fields.ed]];
      for(const area of ['character','runtime'])for(const [id,value] of Object.entries(authored[area]||{}))
        segments.push([area,id,value]);
      let body='';
      for(const [owner,id,value] of segments){
        if(value==null||value==='')continue;
        if(typeof value!=='string'){loss('L01','F03',id,'分段正文需明确为文字','block');continue;}
        if(body)body+='\n\n';
        const start=body.length;body+=value;layout.push({id,owner,field:'description',start,end:body.length});
      }
      data.description=body;
      if(layout.length)loss('L01','F03','description','分段已编译为正文');
    }
    // The authored situation is premise plus initial state. Both go into the scenario text as separate sections;
    // when an independent scenario text is used instead, each part that stays behind is named.
    const authoredScenario=[['premise',role.workshop?.scenario?.premise],['initialState',role.workshop?.scenario?.initialState]].filter(([,v])=>v!=null&&v!=='');
    if(authoredScenario.length){
      if(Object.hasOwn(data,'scenario')||currentOD.fields.scenario!==undefined){
        for(const [id] of authoredScenario)loss('L01','F05','workshop.scenario.'+id,'已采用独立的剧情场景正文，此段未并入，保留在工程中');
      }else{
        let body='';
        for(const [id,value] of authoredScenario){
          if(typeof value!=='string'){loss('L01','F05','workshop.scenario.'+id,'剧情场景分段需明确为文字','block');continue;}
          if(body)body+='\n\n';
          const start=body.length;body+=value;layout.push({id,owner:'scenario',field:'scenario',start,end:body.length});
        }
        data.scenario=body;
        if(layout.some(r=>r.id==='initialState'&&r.field==='scenario'))loss('L01','F05','scenario','剧情场景与起始状态已分段编译为剧情场景正文');
      }
    }
    if(layout.length)extra.textLayout={compiledFromHash:layoutHash({sections:layout},data,fields.stable,hash),sections:layout};
    const hasV2Greetings=Object.hasOwn(data,'first_mes')||Object.hasOwn(data,'alternate_greetings');
    const fallback={name:role.name??currentOD.header.name,scenario:currentOD.fields.scenario??role.workshop?.scenario?.premise,
      first_mes:currentOD.greetings?.[0]?.text,alternate_greetings:Array.isArray(currentOD.greetings)?currentOD.greetings.slice(1).map(g=>g?.text):undefined};
    for(const k of textFields){
      if(!Object.hasOwn(data,k))data[k]=fallback[k]??'';
      if(typeof data[k]!=='string'||k==='name'&&!data[k].trim())loss('L22','F04',k,'字段需要有效文字','block');
    }
    for(const k of ['alternate_greetings','tags']){
      if(!Object.hasOwn(data,k))data[k]=fallback[k]??[];
      if(!strings(data[k]))loss('L22','F05',k,'字段需要文字列表','block');
    }
    for(const k of ['intro','supplement','lore','tracker','quickReplies'])if(Object.hasOwn(role,k))
      pack[k]=k==='tracker'?{...pack.tracker,...role.tracker}:role[k];
    const odTracker=data.extensions.mizuki_od_v08?.tracker;
    if(odTracker!==undefined && !Object.hasOwn(pack.tracker||{},'definition'))
      pack.tracker={...pack.tracker,definition:odTracker};
    if(Object.keys(pack).length)data.extensions.mizuki_smallpack_v06=pack;
    if(Object.keys(od).length||Object.keys(mirror).length){
      const mappedGreetings=Array.isArray(data.alternate_greetings)?[data.first_mes,...data.alternate_greetings].map(text=>({text})):[];
      data.extensions.mizuki_od_v08={...data.extensions.mizuki_od_v08,version:1,od:{...currentOD,greetings:currentOD.greetings??mappedGreetings}};
    }
    if(data.extensions.mizuki_od_v08&&pack.tracker?.definition)data.extensions.mizuki_od_v08.tracker=structuredClone(pack.tracker.definition);
    for(const k of ['displayName','voiceSamples','referenceSettings','photoAppearance'])if(Object.hasOwn(role,k)){
      extra[k]=role[k];if(k!=='displayName')loss('L'+(k==='photoAppearance'?'10':'18'),k==='voiceSamples'?'F06':k==='referenceSettings'?'F07':'F13',k,'旧端：材料已保留、未生效');
    }
    if(role.avatar)loss('L10','F06','avatar','头像原件保留在工程，JSON 不携带图像');
    if(role.worldBookImports)loss('L12','F10','worldBookImports','世界书源记录保留在工程');
    if(m.languageOverflow)loss('L15','F05','greetingLanguages','稀疏语言与多余尾项保存在工程中');
    const hints=m.authoring[JSON.stringify(['workshop','authoring','targetHints'])]?.value;
    const incoming=data.extensions.slothtale_workshop_v1;
    const mappedKeys=['schemaVersion','displayName','voiceSamples','referenceSettings','photoAppearance','textLayout','sceneProtocol'];
    for(const [key,value] of Object.entries({...hints?.publicMaterials,...incoming})){
      if(mappedKeys.includes(key))continue;
      const path=[...extPath,'slothtale_workshop_v1',key];
      if(publicCell(path,value)){extra[key]=structuredClone(value);loss('L20','F12',path.join('.'),'公共材料原样随卡保存，未启用');}
      else loss('L23','F12',path.join('.'),'该子项仅保留在原件中');
    }
    for(const path of hints?.omittedPublic??[])loss('L20','F12',path,'该子项仅保留在原件中');
    if(hints?.textLayout){
      if(layoutValid(hints.textLayout,data,fields.stable,hash))extra.textLayout={compiledFromHash:hints.textLayout.compiledFromHash,sections:hints.textLayout.sections.map(({id,owner,field,start,end})=>({id,owner,field,start,end}))};
      else loss('L01','F04','textLayout','分段索引已过期，请根据当前正文重新确认');
    }
    const scene=role.workshop?.visual?.sceneProtocol;
    if(scene?.schema==='slothtale_scene_v1'&&scene.enabled===true)extra.sceneProtocol={schema:scene.schema,enabled:true};
    // Only schema 1 is rebuilt. An unknown public version keeps its own version identity and bytes of meaning.
    if(keptUnknown&&publicCell([...extPath,'slothtale_workshop_v1'],keptUnknown.value)){
      data.extensions.slothtale_workshop_v1=structuredClone(keptUnknown.value);
      loss('L20','F12',[...extPath,'slothtale_workshop_v1'].join('.'),'未知版本的公共扩展原样随卡保存，未启用');
      for(const k of Object.keys(extra))if(k!=='schemaVersion')
        loss('L20','F12','slothtale_workshop_v1.'+k,'原扩展是未知版本，本项未写入卡，保留在工程中');
    }else if(Object.keys(extra).length>1)data.extensions.slothtale_workshop_v1=extra;
    if(opts.target==='personal'){
      if(opts.includeRelationship===true && opts.mode==='companion'){
        const cell=parts=>m.relationshipSeed[JSON.stringify(parts)]||{present:false};
        const relation=cell(['archive','relationship']), events=cell(['workshop','relationshipSeed','events']);
        const summary=typeof relation.value==='string'?relation.value:relation.value?.text;
        if(!relation.present||typeof summary!=='string'||events.present&&!Array.isArray(events.value))
          loss('L16','F15','archive.relationship','关系种子尚未确认','block');
        else privateData.relationshipSeed={summary,events:structuredClone(events.present?events.value:[])};
      }
      if(Object.keys(privateData).length>1)data.extensions.slothtale_private_v1=privateData;
    }
    return {card:{spec:'chara_card_v2',spec_version:'2.0',data},currentOD,role,hasV2Greetings};
  }
  return {build,textFields,strings,publicCell,layoutValid,layoutHash};
})();
