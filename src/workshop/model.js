function createWorkshopModel(fields, newId) {
  const {areas,describe,collect,partsOf,idOf,stable,record,data}=fields;
  const copy=structuredClone;
  const equal=(a,b)=>stable(a)===stable(b);
  const od='cardV2.data.extensions.mizuki_od_v08.od.', pack='cardV2.data.extensions.mizuki_smallpack_v06.';
  const families=[
    ['name','cardV2.data.name','od.header.name',od+'header.name'],
    ['intro',pack+'intro','od.fields.intro',od+'fields.intro','cardV2.data.creator_notes'],
    ['supplement',pack+'supplement'],['lore',pack+'lore'],['quickReplies',pack+'quickReplies'],
    ['tracker.enabled',pack+'tracker.enabled'],['tracker.definition',pack+'tracker.definition','cardV2.data.extensions.mizuki_od_v08.tracker'],
    ['cardV2.data.scenario','od.fields.scenario',od+'fields.scenario']
  ];
  const greetingPath=p=>p==='cardV2.data.alternate_greetings'||p==='od.greetings'||p===od+'greetings';
  function exact(obj,keys) {
    if(!record(obj)||Object.keys(obj).length!==keys.length||keys.some(k=>!Object.hasOwn(obj,k))) throw Error('模型结构无效');
  }
  function cellOK(field,cell) {
    if(typeof cell?.present!=='boolean') throw Error('缺少存在性');
    exact(cell,cell.present?['present','value']:['present']);
    if(cell.present && /(?:^|\.)od\.sources$/.test(field.parts.join('.'))) throw Error('原文件请通过工程附件登记');
    if(cell.present) data(cell.value);
  }
  function fieldAt(path) {
    const f=describe(partsOf(path));
    if(!f?.area) throw Error('此字段不属于工坊模型');
    return f;
  }
  function read(m,path) {
    const f=fieldAt(path), bag=m[f.area], key=idOf(f.parts);
    return Object.hasOwn(bag,key)?bag[key]:{present:false};
  }
  function set(m,f,cell,ids) {
    cellOK(f,cell);
    const key=idOf(f.parts);
    m[f.area][key]=copy(fields.normalizeCell(f,cell));
    if(greetingPath(f.parts.join('.'))) {
      if(cell.present && Array.isArray(cell.value)) m.greetingIds[key]=ids?[...ids]:cell.value.map(()=>newId());
      else delete m.greetingIds[key];
    }
  }
  function fromRole(role={}) {
    const m={schemaVersion:1,links:[],greetingIds:{},omissions:[]};
    for(const area of areas) m[area]={};
    const parsed=collect(role);
    m.omissions=parsed.omissions;
    for(const {field,cell} of parsed.cells) set(m,field,cell);
    return validate(m);
  }
  function verifyGroup(group) {
    exact(group,['paths','evidence']);
    if(typeof group.evidence!=='string'||!group.evidence.trim()||!Array.isArray(group.paths)||
       group.paths.length<2||new Set(group.paths).size!==group.paths.length) throw Error('镜像需要明确证据');
    const paths=group.paths;
    if(paths.some(p=>typeof p!=='string')) throw Error('镜像路径无效');
    const odPair=paths.length===2 && paths.some(p=>p.startsWith('od.') && paths.includes(od+p.slice(3)));
    if(!odPair && !families.some(f=>paths.every(p=>f.includes(p)))) throw Error('字段语义不兼容');
    paths.forEach(fieldAt);
  }
  const alt='cardV2.data.alternate_greetings', languagePath='cardV2.data.extensions.mizuki_greeting_languages';
  function validate(m) {
    const overflow=m?.languageOverflow;
    exact(m,['schemaVersion','links','greetingIds','omissions',...areas,...(overflow===undefined?[]:['languageOverflow'])]);
    if(m.schemaVersion!==1||!Array.isArray(m.links)||!record(m.greetingIds)||!Array.isArray(m.omissions)||
       !m.omissions.every(p=>Array.isArray(p)&&p.every(k=>typeof k==='string'))) throw Error('模型版本或元数据无效');
    const greetingKeys=new Set();
    for(const area of areas) {
      if(!record(m[area])) throw Error('模型分区无效');
      for(const [key,cell] of Object.entries(m[area])) {
        const f=fieldAt(JSON.parse(key));
        if(f.area!==area||idOf(f.parts)!==key) throw Error('字段分区无效');
        cellOK(f,cell);
        if(!equal(cell,fields.normalizeCell(f,cell))) throw Error('资料字段包含自动时间或来源戳');
        if(greetingPath(f.parts.join('.')) && cell.present && Array.isArray(cell.value)) {
          const ids=m.greetingIds[key];
          if(!Array.isArray(ids)||ids.length!==cell.value.length||new Set(ids).size!==ids.length||
            ids.some(id=>typeof id!=='string'||!id)) throw Error('开场条目标识无效');
          greetingKeys.add(key);
        }
      }
    }
    if(Object.keys(m.greetingIds).some(k=>!greetingKeys.has(k))) throw Error('孤立的开场条目标识');
    if(overflow!==undefined) {
      exact(overflow,['entries','tail']);
      const ids=m.greetingIds[idOf(partsOf(alt))], raw=read(m,languagePath).value;
      if(!Array.isArray(ids)||!Array.isArray(overflow.entries)||!Array.isArray(overflow.tail)) throw Error('开场语言记录无效');
      const seen=new Set(), prefix=Array.isArray(raw)?raw.length:0;
      for(const row of overflow.entries) {
        exact(row,['entryId','value']);
        const index=ids.indexOf(row.entryId);
        if(index<0||index+1<prefix||seen.has(row.entryId)) throw Error('开场语言记录冲突');
        seen.add(row.entryId);data(row.value);
      }
      data(overflow.tail);
    }
    const linked=new Set();
    for(const group of m.links) {
      verifyGroup(group);
      for(const p of group.paths) {
        if(linked.has(p)||!equal(read(m,p),read(m,group.paths[0]))) throw Error('镜像组冲突');
        linked.add(p);
      }
    }
    return m;
  }
  function link(m,paths,evidence) {
    if(!Array.isArray(paths)) throw Error('镜像路径必须是数组');
    const group={paths:[...paths],evidence};verifyGroup(group);
    if(paths.some(p=>!read(m,p).present)) throw Error('缺失字段不能证明同义');
    const next=copy(m);next.links.push(group);return validate(next);
  }
  function edit(m,path,cell,ids) {
    const f=fieldAt(path),next=copy(m);
    const canonical=f.parts.join('.');
    if((canonical===languagePath||canonical===alt)&&!equal(read(m,path),cell)) delete next.languageOverflow;
    const group=m.links.find(g=>g.paths.includes(canonical));
    for(const target of group?group.paths:[f.parts]) {
      const field=fieldAt(target),key=idOf(field.parts);
      let keepIds=ids;
      if(!ids && Object.hasOwn(m.greetingIds,key) && cell?.present && Array.isArray(cell.value)) {
        if(!equal(read(m,target),cell)) throw Error('请按条目标识编辑开场列表');
        keepIds=m.greetingIds[key];
      }
      set(next,field,cell,keepIds);
    }
    return validate(next);
  }
  function greetings(m,path) {
    const f=fieldAt(path),canonical=f.parts.join('.'), cell=read(m,f.parts);
    if(!greetingPath(canonical)||!Array.isArray(cell.value)) throw Error('需要开场列表');
    const ids=m.greetingIds[idOf(f.parts)];
    const raw=canonical===alt?read(m,languagePath).value:null;
    const overflow=new Map((canonical===alt?m.languageOverflow?.entries??[]:[]).map(r=>[r.entryId,r.value]));
    return cell.value.map((value,i)=>{
      const row={entryId:ids[i],value:copy(value)};
      if(Array.isArray(raw)&&Object.hasOwn(raw,i+1)) row.language=copy(raw[i+1]);
      else if(overflow.has(row.entryId)) row.language=copy(overflow.get(row.entryId));
      return row;
    });
  }
  function editGreetings(m,path,rows) {
    const f=fieldAt(path),canonical=f.parts.join('.');
    if(!greetingPath(canonical)||!Array.isArray(rows)||
       rows.some(r=>!record(r)||!Object.hasOwn(r,'value'))) throw Error('需要有效的开场条目');
    const ids=rows.map(r=>r.entryId??newId());
    const clean={...m};delete clean.languageOverflow;
    let next=edit(canonical===alt?clean:m,f.parts,{present:true,value:rows.map(r=>r.value)},ids);
    if(canonical!==alt) return next;
    const old=read(m,languagePath), raw=Array.isArray(old.value)?old.value:[];
    const previous=Array.isArray(read(m,f.parts).value)?greetings(m,f.parts):[];
    const byId=new Map(previous.map(row=>[row.entryId,row]));
    const tail=m.languageOverflow?.tail??raw.slice(previous.length+1);
    const prefix=raw.slice(0,1), entries=[];
    // JSON language arrays can only represent a dense prefix. Keep values after a gap by ID.
    rows.forEach((row,i)=>{
      const source=Object.hasOwn(row,'language')?row:byId.get(ids[i]);
      if(!source||!Object.hasOwn(source,'language')) return;
      if(prefix.length===i+1) prefix.push(copy(source.language));
      else entries.push({entryId:ids[i],value:copy(source.language)});
    });
    let remainder=tail;
    if(prefix.length===rows.length+1) {for(const value of tail) prefix.push(value);remainder=[];}
    if(Array.isArray(old.value)) next=edit(next,languagePath,{present:true,value:prefix});
    if(entries.length||remainder.length) next.languageOverflow={entries,tail:copy(remainder)};
    return validate(next);
  }
  function project(m,scope='content') {
    validate(m);
    if(scope==='project') return copy(m);
    if(scope!=='content') throw Error('投影范围无效');
    const out={};
    for(const area of ['character','runtime','scenario','presentation','knowledge','visual']) {
      out[area]={};
      for(const [k,v] of Object.entries(m[area])) {
        const p=JSON.parse(k).join('.');
        if(p==='photoAppearance.references') continue;
        out[area][k]=copy(v);
      }
    }
    if(m.languageOverflow) {
      out.greetingLanguages=greetings(m,alt);
      if(m.languageOverflow.tail.length) out.greetingLanguageTail=copy(m.languageOverflow.tail);
    }
    return out;
  }
  function diff(a,b) {
    validate(a);validate(b);const changes=[];
    for(const area of areas) for(const key of new Set([...Object.keys(a[area]),...Object.keys(b[area])])) {
      const parts=JSON.parse(key),from=read(a,parts),to=read(b,parts);
      if(!equal(from,to)) changes.push({area,parts,from:copy(from),to:copy(to)});
    }
    if(!equal(a.languageOverflow,b.languageOverflow)) changes.push({area:'scenario',parts:['languageOverflow'],
      from:Object.hasOwn(a,'languageOverflow')?{present:true,value:copy(a.languageOverflow)}:{present:false},
      to:Object.hasOwn(b,'languageOverflow')?{present:true,value:copy(b.languageOverflow)}:{present:false}});
    return changes;
  }
  function readDeclarations(m) {
    const world=read(m,'cardV2.data.extensions.mizuki_world').value, list=[];
    for(const kind of ['items','entities']) for(const item of Array.isArray(world?.[kind])?world[kind]:[]) {
      for(const field of Array.isArray(item?.reads)?item.reads:[])
        list.push({kind,id:item.id??null,name:item.name??null,field:copy(field),status:'declaration'});
    }
    return list;
  }
  return {validate,project,diff,fromRole,link,edit,get:(m,p)=>copy(read(m,p)),greetings,editGreetings,readDeclarations};
}
