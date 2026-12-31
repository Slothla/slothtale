// W8. A subject ref is local to one scene. It never names a stored role.
const workshopScene = (()=>{
 const sceneText=typeof t==='function'?t:key=>key;
 const schema='slothtale_scene_v1',limit=12000;
 const keys=(o,names)=>o&&typeof o==='object'&&!Array.isArray(o)&&
  Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k));
 const field=s=>typeof s==='string'&&s.length<=512&&!/[\u0000-\u001f]|<!--/.test(s);
 const attributes=['pose','action','clothing','expression'];
 function valid(s){
  if(!keys(s,['schema','subjects','location','composition','visibleFacts','omissions'])||s.schema!==schema||
   !field(s.location)||!keys(s.composition,['shot'])||!field(s.composition.shot)||
   !Array.isArray(s.subjects)||!s.subjects.length||s.subjects.length>8||
   !Array.isArray(s.visibleFacts)||s.visibleFacts.length>16||!s.visibleFacts.every(field)||
   !Array.isArray(s.omissions)||s.omissions.length>32)return false;
  const refs=new Set();
  for(const p of s.subjects){
   if(!keys(p,['ref',...attributes])||typeof p.ref!=='string'||!/^[\w.-]{1,64}$/.test(p.ref)||
    refs.has(p.ref)||!attributes.every(k=>field(p[k])))return false;
   refs.add(p.ref);
  }
  return s.omissions.every(o=>keys(o,['field','reason'])&&typeof o.field==='string'&&
   /^(?:location|composition\.shot|visibleFacts|(?:subjects\.[0-7]\.)?(?:name|identity|face|appearance|pose|action|clothing|expression))$/.test(o.field)&&
   ['not_visible','unrevealed','unknown'].includes(o.reason));
 }
 function comment(s){
  if(!valid(s))throw Error('场景字段无效');
  const json=JSON.stringify(s).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('--','\\u002d\\u002d');
  if(json.length>limit)throw Error('场景过长');
  return '<!-- image: '+json+' -->';
 }
 function read(chat,role,target){
  const ext=role?.cardV2?.data?.extensions?.slothtale_workshop_v1;
  const protocol=role?.workshop?.visual?.sceneProtocol??(ext?.schemaVersion===1?ext.sceneProtocol:null);
  if(protocol?.schema!==schema||protocol.enabled!==true)return null;
  const rows=chat.messages.filter(m=>m.id===target.messageId);
  if(chat.id!==target.chatId||!role.id||role.id!==target.characterId||chat.characterId!==role.id||
   rows.length!==1||rows[0].role!=='assistant'||(rows[0].characterId&&rows[0].characterId!==role.id))
   throw appError(sceneText('拍照目标与角色不匹配。'));
  const raw=rows[0].content||'',scenes=[];
  let invalid=false,count=0;
  for(const match of raw.matchAll(/<!--([\s\S]*?)(?:-->|$)/g)){
   const body=match[1].replace(/^\s*image\s*[:：]\s*/i,'');
   if(body===match[1]||(!body.startsWith('{')&&!body.includes(schema)))continue;
   if(++count>8)return {scenes:[],invalid:true};
   if(body.length>limit+1||!match[0].endsWith('-->')){invalid=true;continue;}
   try{
    const scene=JSON.parse(body);
    if(valid(scene)&&!body.includes('--!>'))scenes.push(scene);
    else invalid=true;
   }catch{invalid=true;}
  }
  return count?{scenes,invalid}:null;
 }
 // Only project visible fields. Never expose the ref, omission paths or raw footer.
 function describe(scene,owner,appearance,wish,replaceOutfit){
  if(!scene)return wish;
  const hidden=new Set(scene.omissions.map(o=>o.field));
  const parts=[];
  const add=(label,value)=>{if(value)parts.push(label+'：'+value);};
  if(!hidden.has('location'))add('地点',scene.location);
  if(!hidden.has('composition.shot'))add('镜头',scene.composition.shot);
  scene.subjects.forEach((p,i)=>{
   parts.push('成年人物 '+(i+1));
   if(i===owner&&!hidden.size)add('固定外貌',appearance.description);
   const labels=['姿势','动作','当场衣着','表情'];
   attributes.forEach((k,j)=>{
    if(!hidden.has(k)&&!hidden.has('subjects.'+i+'.'+k)&&!(k==='clothing'&&replaceOutfit&&i===owner))
     add(labels[j],p[k]);
   });
  });
  if(!hidden.size){
   scene.visibleFacts.forEach(f=>add('可见细节',f));
   add('画风',appearance.style);
  }else parts.push('保持遮挡，不补全身份、面容或未知细节。');
  add('本次要求优先',wish);
  return parts.join('\n');
 }
 return {comment,read,describe};
})();
