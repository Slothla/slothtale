const WorkshopExport=Object.freeze({
  create({model,fields,hash,id}){
    const previews=new WeakMap(), adapters=new Map();let latest=null;
    const notice='这张角色卡是根据你自己的聊天记录重建的专属角色，仅供个人使用。如果原角色受版权保护，请勿对外发布或分享。';
    const kinds={L03:'运行语义不等价',L04:'运行语义不等价',L05:'运行语义不等价',L06:'需要手工设置',L10:'只保留材料',L16:'私有信息排除',L17:'私有信息排除',L23:'私有信息排除',L25:'需要手工设置',L26:'需要手工设置',L28:'私有信息排除'};
    function compile(m,options={}){
      model.validate(m);
      const opts=structuredClone({target:'ccv2',mode:'rp',...options});
      if(!['ccv2','personal','od'].includes(opts.target)||!['rp','companion'].includes(opts.mode))throw Error('目标格式或模式无效');
      const losses=[],loss=(id,fieldId,sourcePath,message,severity='info')=>losses.push({id,fieldId,sourcePath,target:opts.target,severity,kind:kinds[id]||'只保留材料',preservedAt:'工坊工程 / '+sourcePath,defaultAction:severity==='block'?'重新预览':severity==='manual'?'手工配置':'保留原材料',message});
      const built=WorkshopCCv2.build(m,opts,fields,hash,loss), d=built.card.data, e=d.extensions;
      const pack=e.mizuki_smallpack_v06, tracker=pack?.tracker;
      const cap=opts.capabilities||{};
      // An existing definition does not by itself authorize an external tracker file.
      const requested=String(opts.trackerMode??'').toLowerCase();
      const choice=requested==='inherit'?String(opts.previousTrackerMode??'').toLowerCase():requested;
      const external=['external','hybrid','delegated'].includes(choice) && cap.externalTracker===true;
      let writeTracker=external;
      if(tracker){
        tracker.enabled=external;
        if(!external)loss('L03','F08','tracker','外部运行能力或采用选择尚未确认，定义留作材料');
      }
      for(const row of tracker?.definition?.fields||[]){
        const p='tracker.'+row.key,owners=opts.owners?.[row.key]??row.owners;
        if(Array.isArray(owners)&&new Set(owners).size>1)loss('L05','F08',p,'同一字段有多个写入来源','block');
        if(!external)loss('L03','F08',p,'字段定义保留，外部追踪未启用');
        if(row.timing&&!cap.timings?.includes(row.timing)){
          loss('L04','F08',p,'结算时点未映射，已关闭追踪器');tracker.enabled=false;writeTracker=false;
        }
        for(const k of ['derived','rollover','evidence'])if(row[k]&&!cap.supportedRules?.includes(row[k]?.kind??k)){
          loss('L06','F08',p+'.'+k,'规则材料保留，目标未验证');tracker.enabled=false;
        }
      }
      if(opts.target==='od' && (d.system_prompt||d.post_history_instructions))loss('L02','F04','system_prompt/post_history_instructions','提示位置需人工核对');
      if(opts.target==='od'&&d.alternate_greetings?.length)loss('L15','F05','alternate_greetings','开场逐份输出，语言与用途保留在工程');
      if(d.extensions.mizuki_greeting_languages&&opts.target==='od')loss('L15','F05','mizuki_greeting_languages','语言索引需人工核对');
      if(d.character_book){
        loss('L12','F10','character_book','保留世界书规则，目标触发语义需核对');
        for(const [i,row] of (Array.isArray(d.character_book.entries)?d.character_book.entries:[]).entries())
          for(const k of ['keys','secondary_keys','selective','position','extensions'])if(row&&Object.hasOwn(row,k))
            loss('L12','F10','character_book.entries['+i+'].'+k,'保留原始规则，目标插入条件需核对');
      }
      if(e.mizuki_world)loss('L13','F09','mizuki_world','自动事件与时钟需目标支持');
      for(const k of ['regex_scripts','tavern_helper','TavernHelper_scripts','depth_prompt'])if(e[k])loss('L14','F11',k,'保留兼容材料，执行需本机许可');
      for(const asset of opts.missingAssets||[])loss('L10','F13',String(asset),'资源缺失，保留原引用');
      if(opts.target==='od'&&e.slothtale_workshop_v1?.photoAppearance)loss('L11','F13','photoAppearance','图像面板优先级需目标实测');
      if(opts.sourceFormat==='v3')loss('L21','F12','V3','原容器和资源清单保存在工程中');
      if(opts.hiddenFacts?.length)for(const path of opts.hiddenFacts)loss('L24','F13',path,'请确认隐藏信息已排除','block');
      if(opts.mode==='rp'&&opts.includeRelationship===true)loss('L16','F15','archive.relationship','RP 模式不能携带陪伴关系种子','block');
      const rp=opts.reconstruction===true&&opts.mode==='rp';
      const layout=e.slothtale_workshop_v1?.textLayout;
      const validLayout=layout&&WorkshopCCv2.layoutValid(layout,d,fields.stable,hash);
      if(rp&&typeof d.creator_notes==='string'&&!d.creator_notes.split(/\r?\n/).includes(notice)){
        d.creator_notes+=(d.creator_notes?'\n\n':'')+notice;
        if(validLayout)layout.compiledFromHash=WorkshopCCv2.layoutHash(layout,d,fields.stable,hash);
      }
      let output={card:built.card};
      if(opts.target==='personal')output={card:{spec:'slothtale_personal_card',schema_version:1,payload:{card:built.card,intent:{mode:opts.mode}}}};
      if(opts.target==='od'){output=workshopODFiles(built,opts,loss,writeTracker,rp);if(rp)output.files.push({name:'creator_notes.txt',text:d.creator_notes});}
      // L22 follows the text this target actually emits. OD emits files; source-only V2 text stays in the project.
      function inspectText(fieldId,path,text,emitted=true){
        if(typeof text!=='string')return;
        if(/<!--\s*(?:image|photo)\s*:/i.test(text))loss('L08',fieldId,path,'旧图像块原样保留');
        if(/{{(?!user}}|char}})[^}]+}}/i.test(text))loss('L19',fieldId,path,'未知占位符原样保留');
        if(opts.target==='od'&&text.includes('<!--'))loss('L09',fieldId,path,'隐藏块保持原文，目标展示需核对');
        if(emitted&&text.length>(cap.maxTextLength??Infinity))loss('L22',fieldId,path,'超出目标文字限额','block');
      }
      const written=new Set((output.files??[]).map(f=>f.text)),inOutput=v=>opts.target!=='od'||written.has(v);
      for(const k of WorkshopCCv2.textFields)inspectText('F04',k,d[k],inOutput(d[k]));
      if(Array.isArray(d.alternate_greetings))d.alternate_greetings.forEach((v,i)=>inspectText('F05','alternate_greetings['+i+']',v,inOutput(v)));
      for(const file of output.files??[])if(file.name.endsWith('.txt'))inspectText('F03',file.name,file.text);
      const size=new TextEncoder().encode(JSON.stringify(output.card??output)).length;
      if(opts.target==='personal'&&size>4194304)loss('L22','F12','file','个人卡超过'+/*@if:site*/'上传到小站的'+/*@endif*/'上限（4 MiB），请精简个人卡副本','block');
      else if(size>(opts.capabilities?.maxBytes??Infinity))loss('L22','F12','file','文件超出容量，请精简副本','block');
      const digest=hash(fields.stable(m)), key=hash(fields.stable([id(),digest,opts,output,losses]));
      const preview=Object.freeze({hash:key,target:opts.target,losses:structuredClone(losses),notice:rp?notice:null,bytes:size,blocked:losses.some(l=>l.severity==='block')});
      previews.set(preview,{digest,output});return preview;
    }
    function plan(m,options={}){
      if(latest)previews.delete(latest);
      if(!options.targets)return latest=compile(m,options);
      const {targets,...settings}=options;
      if(!Array.isArray(targets)||!targets.length||new Set(targets).size!==targets.length)throw Error('需列出唯一的输出目标');
      const parts=targets.map(target=>compile(m,{...settings,target}));
      const output=Object.fromEntries(parts.map(p=>[p.target,previews.get(p).output]));
      latest=Object.freeze({targets:[...targets],hash:hash(fields.stable(parts.map(p=>p.hash))),
        losses:parts.flatMap(p=>p.losses),notice:parts[0].notice,blocked:parts.some(p=>p.blocked),bytes:parts.reduce((sum,p)=>sum+p.bytes,0)});
      previews.set(latest,{digest:previews.get(parts[0]).digest,output});
      for(const p of parts)previews.delete(p);
      return latest;
    }
    function render(preview,current,{confirm}={}){
      const saved=previews.get(preview);
      if(!saved||!confirm||confirm!==preview.hash||preview.blocked||hash(fields.stable(current))!==saved.digest)throw Error('请重新预览并确认当前版本');
      previews.delete(preview);return structuredClone(saved.output);
    }
    return {plan,render,cancel:p=>previews.delete(p),registerV3(adapter){
      if(typeof adapter?.readV3!=='function'||typeof adapter.writeV3!=='function')throw Error('V3 适配器无效');adapters.set('v3',adapter);
    },adapter:format=>adapters.get(format)};
  }
});

const WorkshopCardCodec=Object.freeze({
  create({model,fields,hash,validateCard,readV3}){
    function read(input,{format='ccv2',name='card.json'}={}){
      const original=typeof input==='string'?new TextEncoder().encode(input):new Uint8Array(input);
      const text=new TextDecoder('utf-8',{fatal:true}).decode(original),doc=JSON.parse(text);
      if(fields.sourceHasCredentials(text))throw Error('原件含受限配置，请仅保留文件引用');
      let role,layout,scene,unknownPublic,resources=[],losses=[];
      const publicMaterials=Object.create(null),omittedPublic=[];
      if(format==='od'){
        if(!doc.fields||!doc.header||!Array.isArray(doc.greetings))throw Error('需要已识别的 OD 字段及开场');
        role={od:doc}; // No V2 projection yet: a derived intro cannot become public creator notes.
      }else if(doc.spec==='chara_card_v3'){
        if(typeof readV3!=='function')throw Error('需要 V3 读取适配器');
        const result=readV3(doc);role={cardV2:validateCard(result.cardV2)};resources=result.resources??[];
        losses=[{id:'L21',message:'仅生成 V2 投影，V3 原件与资源清单保留'}];
      }else{
        if(doc.spec!=='chara_card_v2')throw Error('需要通用 V2 卡');
        role={cardV2:validateCard(doc)};
        const ext=doc.data?.extensions;
        if(ext?.slothtale_workshop_v1?.schemaVersion===1){
          const w=ext.slothtale_workshop_v1;
          if(w.textLayout&&WorkshopCCv2.layoutValid(w.textLayout,doc.data,fields.stable,hash))layout=w.textLayout;
          else if(w.textLayout)losses.push({id:'L01',message:'分段索引已过期，保留原始正文'});
          if(w.sceneProtocol?.schema==='slothtale_scene_v1'&&w.sceneProtocol.enabled===true)scene={schema:'slothtale_scene_v1',enabled:true};
          for(const k of ['displayName','voiceSamples','referenceSettings'])if(Object.hasOwn(w,k))role[k]=structuredClone(w[k]);
          if(w.photoAppearance&&typeof w.photoAppearance==='object'){
            role.photoAppearance={};
            for(const [key,value] of Object.entries(w.photoAppearance)){
              if(['description','style'].includes(key)&&typeof value==='string')role.photoAppearance[key]=value;
              else omittedPublic.push('slothtale_workshop_v1.photoAppearance.'+key);
            }
          }
          for(const [key,value] of Object.entries(w)){
            if(['schemaVersion','displayName','voiceSamples','referenceSettings','photoAppearance','textLayout','sceneProtocol'].includes(key))continue;
            const path=['cardV2','data','extensions','slothtale_workshop_v1',key];
            try {
              fields.data({[key]:value});
              if(!WorkshopCCv2.publicCell(path,value))throw Error();
              publicMaterials[key]=structuredClone(value);
            } catch {omittedPublic.push(path.join('.'));}
          }
          for(const sourcePath of omittedPublic)losses.push({id:'L20',sourcePath,preservedAt:'原件',message:'此子项仅保留在原件'});

        }else if(ext&&Object.hasOwn(ext,'slothtale_workshop_v1')){
          // An unknown version is unsupported material: carry it verbatim or leave it in the original file.
          const w=ext.slothtale_workshop_v1,path='cardV2.data.extensions.slothtale_workshop_v1';
          let kept=false;
          try {
            fields.data({material:w});
            kept=WorkshopCCv2.publicCell(['cardV2','data','extensions','slothtale_workshop_v1'],w);
          } catch { kept=false; }
          if(kept)unknownPublic={value:structuredClone(w)};
          losses.push({id:'L20',sourcePath:path,preservedAt:kept?'卡内原样':'原件',message:kept?'未知版本的公共扩展原样保留，未启用':'未知版本的公共扩展仅保留在原件'});
        }
      }
      let current=model.fromRole(role);
      if(layout||unknownPublic||Object.keys(publicMaterials).length||omittedPublic.length){
        const hints={publicMaterials,omittedPublic};if(layout)hints.textLayout=layout;
        if(unknownPublic)hints.unknownPublic=unknownPublic;
        current=model.edit(current,['workshop','authoring','targetHints'],{present:true,value:hints});
      }
      if(scene)current=model.edit(current,['workshop','visual','sceneProtocol'],{present:true,value:scene});
      if(format!=='od')for(const key of Object.keys(doc))if(!['spec','spec_version','data'].includes(key))
        losses.push({id:'L20',sourcePath:key,message:'未知顶层材料保存在原件'});
      return {model:current,source:{name,size:original.length,hash:hash(original)},resources,losses};
    }
    function original(ref,bytes){
      const data=new Uint8Array(bytes);
      if(data.length!==ref.size||hash(data)!==ref.hash)throw Error('原件与工程引用不一致');
      return {name:ref.name,bytes:data,kind:'作者原件'};
    }
    return {read,original};
  }
});
