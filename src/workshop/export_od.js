function workshopODFiles(built,opts,loss,writeTracker,rp){
  const {card,currentOD}=built,d=card.data,files=[], actions=[];
  const def=d.extensions.mizuki_smallpack_v06?.tracker?.definition;
  const values=[['01_APD',currentOD.fields.apd??d.description],['02_ED',currentOD.fields.ed],
    ['03_Scenario',currentOD.fields.scenario??d.scenario],['04_Intro',currentOD.fields.intro??d.extensions.mizuki_smallpack_v06?.intro]];
  const nativeGreetings=[d.first_mes,...(Array.isArray(d.alternate_greetings)?d.alternate_greetings:[])];
  const hasOD=Object.hasOwn(currentOD,'greetings');
  let greetings=nativeGreetings.map(text=>({text}));
  if(hasOD){
    if(!Array.isArray(currentOD.greetings)||currentOD.greetings.some(g=>typeof g?.text!=='string')){
      loss('L22','F05','od.greetings','OD 开场需要文字条目','block');greetings=[];
    }else{
      greetings=currentOD.greetings;
      if(built.hasV2Greetings&&JSON.stringify(greetings.map(g=>g.text))!==JSON.stringify(nativeGreetings))
        loss('L15','F05','od.greetings','采用 OD 开场；独立 V2 开场保留在工程中');
    }
  }
  for(const k of ['personality','mes_example','creator_notes'])if(d[k]&&!(k==='creator_notes'&&rp))
    loss('L18','F04','cardV2.data.'+k,'此原生字段没有已确认的 OD 对应位置，原文保留在工程中');
  if(currentOD.fields.apd!==undefined&&d.description&&currentOD.fields.apd!==d.description)
    loss('L01','F04','cardV2.data.description','01 采用 OD APD，独立 V2 正文保留在工程中');
  for(const [i,g] of greetings.entries())values.push(['05_Greeting_'+(i+1),g.text]);
  for(const [name,text] of values)if(text!==undefined){
    if(typeof text==='string')files.push({name:name+'.txt',text});
    else loss('L22','F03',name,'适配字段需要文字','block');
  }
  if(currentOD.header.personality){
    loss('L27','F03','od.header.personality','可选人格材料需要手工指定');
    if(opts.customPersonality)files.push({name:'08_Personality.txt',text:currentOD.header.personality});
  }
  if(def){
    const output=structuredClone(def),rows=Array.isArray(output.fields)?output.fields:[];
    for(const row of rows){
      const derived=row.derived;
      if(derived?.kind==='threshold'){
        const source=def.fields.find(f=>f.key===derived.from);
        const supported=source&&!source.derived&&['number','counter'].includes(source.type)&&Array.isArray(derived.bands)&&derived.bands.length>0&&derived.bands.every(b=>Number.isFinite(b.upTo)&&typeof b.value==='string');
        loss('L25','F08',row.key,supported?'阈值需手工设置，已生成 Text 占位和操作单':'数字来源缺失或为不支持的计算字段',supported?'manual':'block');
        row.type='text';delete row.derived;row.guidance='保持当前文字原值';row.initial=typeof row.initial==='string'?row.initial:(derived.bands?.[0]?.value??derived.above??'');
        actions.push({field:row.key,source:derived.from,bands:derived.bands,above:derived.above,start:row.initial,rule:'保持原值，手工设置分段后启用'});
      }
      if(row.derived&&!opts.capabilities?.supportedRules?.includes(row.derived.kind)){
        actions.push({field:row.key,manualRule:structuredClone(row.derived)});delete row.derived;
      }
      for(const k of ['rollover','evidence'])if(Object.hasOwn(row,k)&&!opts.capabilities?.supportedRules?.includes(k)){
        actions.push({field:row.key,manualRule:{[k]:row[k]}});delete row[k];
      }
      if(opts.odMode==='Add'&&opts.existingKeys?.includes(row.key)){
        loss('L26','F08',row.key,'同名 key 会被跳过，请手工合并引用','manual');
        actions.push({field:row.key,conflict:'同名 key',rule:'核对现有字段、名称与引用，再手工合并'});
      }
    }
    if(opts.odMode==='Add')for(const key of ['instructions','userEditable'])if(Object.hasOwn(output,key)){
      loss('L26','F08',key,'追加模式需要手工合并全局设置','manual');actions.push({field:key,value:output[key]});
    }
    if(writeTracker)files.push({name:'07_State_Tracker.json',text:JSON.stringify(output,null,2)});
    else actions.push({field:'tracker',definition:structuredClone(def),rule:'仅作手工对照，未生成 07 文件'});
  }
  return {files,actions,importMode:opts.odMode==='Add'?'Add':'Replace',status:'复制或手工配置材料'};
}
