const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs'), path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../../src');
const sources = ['core/role_fields.js', ...['fields_facade','model','project','model_gateway'].map(n=>'workshop/'+n+'.js')];
const assemble = new Function('services', sources.map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n')+
  '\nreturn WorkshopHost.create({...services, fields:RoleFieldsC1});');
let serial = 0;
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const host = (extra={}) => assemble({id:()=> 'synthetic-'+(++serial), now:()=> '2026-01-01T00:00:00Z', hash, ...extra});

const ext = 'cardV2.data.extensions';
test('WF-02 presence, independent mirrors and explicit linkage survive edits',()=>{
  const {model} = host();
  let m = model.fromRole({name:'合成 Lina',displayName:'别名',intro:null,quickReplies:[],tracker:{enabled:false},
    od:{fields:{intro:'原简介'}},cardV2:{data:{name:'合成 Lina',creator_notes:'原简介',description:''}}});
  assert.deepEqual(model.get(m,'supplement'),{present:false});
  assert.deepEqual(model.get(m,'intro'),{present:true,value:null});
  assert.deepEqual(model.get(m,'quickReplies'),{present:true,value:[]});
  assert.deepEqual(model.get(m,'tracker.enabled'),{present:true,value:false});
  assert.deepEqual(model.get(m,'cardV2.data.description'),{present:true,value:''});
  m=model.edit(m,'name',{present:true,value:'新名'});
  assert.equal(model.get(m,'cardV2.data.name').value,'合成 Lina');
  assert.throws(()=>model.link(m,['name','supplement'],'explicit'));
  assert.throws(()=>model.link(m,['intro','od.fields.intro'],''));
  m=model.edit(m,'cardV2.data.name',{present:true,value:'新名'});
  m=model.link(m,['name','cardV2.data.name'],'用户确认同义');
  m=model.edit(m,'cardV2.data.name',{present:true,value:'新名2'});
  assert.equal(model.get(m,'name').value,'新名2');
  assert.equal(model.get(m,'displayName').value,'别名');
  assert.equal(model.get(model.edit(m,'od.fields.intro',{present:true,value:'独立'}),'cardV2.data.creator_notes').value,'原简介');
  assert.throws(()=>model.edit(m,'intro',{present:true,value:undefined}));
  assert.throws(()=>model.edit(m,'intro',{present:false,value:null}));
});
test('WF-01/03/04 content, private material and author notes have separate owners',()=>{
 const {model,fields}=host(); const marker='SYNTHETIC-CREDENTIAL-SENTINEL';
 const r={name:'合成 Lina',settings:{key:marker},sourceId:'cloud-id',scriptPermission:'allow',mode:'companion',
  archive:{relationship:'人工覆写'},od:{fields:{notes:'合成06',apd:'合成人格'},sources:[{text:'合成06'}]},
  cardV2:{data:{description:'原始<!--x-->',creator_notes:'独立',extensions:{
   'a.b':{raw:'合成'},slothtale_private_v1:{relationshipSeed:'私有'},mizuki_smallpack_v06:{scriptPermission:'allow',custom:{x:false}},
   danger:{apiKey:marker}}}}};
 const m=model.fromRole(r), publicView=model.project(m,'content');
 assert.equal(new Set(fields.inventory().map(f=>f.id)).size,27);
 assert.equal(JSON.stringify(m).includes(marker),false);
 assert.equal(JSON.stringify(publicView).includes('合成06'),false);
 assert.equal(JSON.stringify(publicView).includes('人工覆写'),false);
 assert.equal(JSON.stringify(publicView).includes('slothtale_private_v1'),false);
 assert.equal(model.get(m,'archive.relationship').value,'人工覆写');
 assert.equal(model.get(m,'cardV2.data.description').value,'原始<!--x-->');
 assert.equal(model.get(m,[...ext.split('.'),'a.b']).value.raw,'合成');
 assert.equal(model.get(m,ext+'.mizuki_smallpack_v06.custom').value.x,false);
 assert.throws(()=>model.edit(m,'settings',{present:true,value:{key:marker}}));
 const a=model.edit(m,'quickReplies',{present:true,value:['a','b']});
 assert.ok(model.diff(a,model.edit(a,'quickReplies',{present:true,value:['b','a']})).length);
 assert.deepEqual(model.diff(m,model.fromRole({...r,updatedAt:'later'})),[]);
});


test('WF-01 checks every actual C1 path and both sensitive read declarations',()=>{
  const {fields,model}=host();
  for(const item of fields.inventory()) {
    const parts=item.path.split('.');
    if(item.id==='F27') continue;
    const field=fields.describe(parts);assert.equal(field.id,item.id);
    const role={};let o=role;
    for(const k of parts.slice(0,-1)){o[k]={};o=o[k];}
    o[parts.at(-1)]='合成 Lina';
    const m=model.fromRole(role);
    if(item.scope && !['F15','F16'].includes(item.id)){
      assert.equal(field.area,null,item.path);
      assert.throws(()=>model.get(m,parts));
    }else if(!item.path.endsWith('od.sources')) {
      assert.deepEqual(model.get(m,parts),{present:true,value:'合成 Lina'},item.path);
    }
  }
  const world={items:[{id:'I',reads:['private-progress']}],entities:[{id:'E',reads:['unknown']}]};
  const m=model.fromRole({cardV2:{data:{extensions:{mizuki_world:world}}}});
  assert.deepEqual(model.readDeclarations(m).map(x=>[x.kind,x.field,x.status]),
    [['items','private-progress','declaration'],['entities','unknown','declaration']]);
});
test('WF-02 ordered greeting identities, languages and F10 timestamp neutrality',async()=>{
  const {model,project}=host(); const p='cardV2.data.alternate_greetings';
  const role={lore:[{id:'l',cacheClassV029:{kind:'static',at:'earlier'}}],
    cardV2:{data:{alternate_greetings:['same','same'],extensions:{mizuki_greeting_languages:['en','de','zh']}}}};
  let m=model.fromRole(role);
  const rows=model.greetings(m,p);assert.notEqual(rows[0].entryId,rows[1].entryId);
  m=model.editGreetings(m,p,[rows[1],rows[0]]);
  assert.deepEqual(model.greetings(m,p).map(r=>[r.entryId,r.language]),[[rows[1].entryId,'zh'],[rows[0].entryId,'de']]);
  let saved;await project.save(project.create(m),{write:async s=>{saved=s;}});
  assert.deepEqual((await project.open(saved)).versions[0].model,m);
  const a=model.fromRole(role);role.lore[0].cacheClassV029.at='later';
  assert.deepEqual(model.diff(a,model.fromRole(role)),[]);
});



test('presence cells roundtrip together, including an empty object, without default synthesis',async()=>{
 const {model,project}=host();const m=model.fromRole({name:'合成 Lina',intro:null,supplement:'',quickReplies:[],
   tracker:{enabled:false},cardV2:{data:{extensions:{'synthetic.empty':{}}}}});
 const p=project.create(m);let saved;await project.save(p,{write:async s=>{saved=s;}});
 const reopened=(await project.open(saved)).versions[0].model;
 for(const [path,expected] of [['displayName',{present:false}],['intro',{present:true,value:null}],
   ['supplement',{present:true,value:''}],['quickReplies',{present:true,value:[]}],['tracker.enabled',{present:true,value:false}],
   [[...ext.split('.'),'synthetic.empty'],{present:true,value:{}}]]) assert.deepEqual(model.get(reopened,path),expected);
 assert.throws(()=>project.propose(p,p.activeRevision,m,{decisions:[{path:['displayName'],label:'confirmed',source:'unknown',locked:false}]}));
});



test('B1 language presence and IDs roundtrip for both path representations',async()=>{
 const {model,project}=host();const alt='cardV2.data.alternate_greetings',lang='cardV2.data.extensions.mizuki_greeting_languages';
 for(const path of [alt,alt.split('.')]) for(const original of [undefined,null,[],['en'],['en',null],['en','de','zh'],['en','de','zh','extra']]) {
   const extensions=original===undefined?{}:{mizuki_greeting_languages:original};
   const m=model.fromRole({name:'合成 Lina',cardV2:{data:{alternate_greetings:['same','same'],extensions}}});
   const before=model.greetings(m,path),unchanged=model.editGreetings(m,path,before);
   assert.deepEqual(model.get(unchanged,lang),model.get(m,lang));
   const reverse=model.editGreetings(m,path,before.toReversed());
   assert.deepEqual(model.greetings(reverse,path),before.toReversed());
   let file;await project.save(project.create(reverse),{write:async text=>{file=text;}});
   const reopened=(await project.open(file)).versions[0].model;
   assert.deepEqual(model.greetings(reopened,path),before.toReversed());
   const back=model.editGreetings(reopened,path,model.greetings(reopened,path).toReversed());
   assert.deepEqual(model.get(back,lang),model.get(m,lang));
   // A caller may carry only the stable IDs and edited text.
   assert.deepEqual(model.greetings(model.editGreetings(m,path,before.toReversed().map(({entryId,value})=>({entryId,value}))),path),before.toReversed());
 }
 const empty=model.fromRole({name:'合成 Lina',cardV2:{data:{alternate_greetings:[],extensions:{mizuki_greeting_languages:[]}}}});
 const same=model.editGreetings(empty,alt,model.greetings(empty,alt));
 let file;await project.save(project.create(same),{write:async text=>{file=text;}});
 assert.deepEqual(model.get((await project.open(file)).versions[0].model,lang),{present:true,value:[]});
});
test('WF-01 representative structured ownership, omissions, link evidence and direct edit guard',()=>{
 const {model,fields}=host();const pack='cardV2.data.extensions.mizuki_smallpack_v06';
 const def={fields:[{key:'hp',label:'HP'}]}, world={items:[{id:'door',reads:['hp']}]};
 let m=model.fromRole({name:'合成 Lina',tracker:{definition:def},archive:{relationship:{text:'称呼'}},
   od:{sources:[{text:'原件'}],fields:{notes:'06'}},cardV2:{data:{name:'合成 Lina',alternate_greetings:['x'],
     extensions:{mizuki_smallpack_v06:{tracker:{definition:def}},mizuki_world:world,
       unsafeMaterial:{api_key:'SYNTHETIC-CREDENTIAL-SENTINEL'}}}}});
 for(const [p,area,v] of [['tracker.definition','runtime',def],[pack+'.tracker.definition','runtime',def],
   ['archive.relationship','relationshipSeed',{text:'称呼'}],['od.fields.notes','authoring','06'],
   ['cardV2.data.extensions.mizuki_world','runtime',world]]) {
   assert.equal(fields.describe(p.split('.')).area,area);
   assert.deepEqual(m[area][JSON.stringify(p.split('.'))],{present:true,value:v});
 }
 assert.ok(m.omissions.some(p=>p.join('.')==='od.sources'));
 assert.ok(m.omissions.some(p=>p.join('.')==='cardV2.data.extensions.unsafeMaterial'));
 assert.deepEqual(model.get(m,'od.sources'),{present:false});
 assert.throws(()=>model.link(m,['intro',pack+'.intro'],'同样缺失'));
 assert.throws(()=>model.edit(m,'cardV2.data.alternate_greetings',{present:true,value:['changed']}));
 m=model.link(m,['name','cardV2.data.name'],'作者确认');
 m=model.edit(m,'od.header.name',{present:true,value:'合成 Lina'});
 m=model.edit(m,'name',{present:true,value:'新名字'});
 assert.equal(model.get(m,'od.header.name').value,'合成 Lina');
});

