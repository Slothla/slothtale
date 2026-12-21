const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const source=name=>fs.readFileSync(path.resolve(__dirname,'../../../src',name+'.js'),'utf8');
function host(){
  let seq=0;
  return new Function('services',['core/role_fields','workshop/fields_facade','workshop/model','workshop/export_ccv2','workshop/export_od','workshop/export_plan'].map(source).join('\n')+
    '\nconst fields=createWorkshopFields(RoleFieldsC1),model=createWorkshopModel(fields,services.id);return {model,fields,exp:WorkshopExport.create({model,fields,...services})}')({
      id:()=>String(++seq),hash:text=>createHash('sha256').update(text).digest('hex')});
}
test('WE-01/07 native text, unknown extension, cancellation and stale plan',()=>{
  const {exp,model}=host(), input={cardV2:{data:{name:'合成 Lina',description:'<!--合成-->正文',creator_notes:'公开',extensions:{opaque:{v:1}}}}};
  const m=model.fromRole(input), options={target:'ccv2',mode:'rp',reconstruction:true};
  const p=exp.plan(m,options);
  assert.throws(()=>exp.render(p,m,{}));
  assert.throws(()=>exp.render(p,model.edit(m,'cardV2.data.description',{present:true,value:''}),{confirm:p.hash}));
  const card=exp.render(p,m,{confirm:p.hash}).card;
  assert.equal(card.data.description,input.cardV2.data.description);assert.deepEqual(card.data.extensions.opaque,{v:1});
  assert.equal(card.data.creator_notes,'公开\n\n这张角色卡是根据你自己的聊天记录重建的专属角色，仅供个人使用。如果原角色受版权保护，请勿对外发布或分享。');
  assert.throws(()=>exp.render(p,m,{confirm:p.hash}));
});

test('WE-02/08 edit OD independently of original bytes and isolate every 06 copy',()=>{
 const {model,exp}=host();
 const original={name:'合成 Lina',od:{header:{name:'合成 Lina'},fields:{apd:'旧人物',ed:'旧规则',intro:'旧简介',notes:'合成06'},
  greetings:[{text:'旧开场'}],mapping:{'06.txt':'notes'},sources:[{name:'06.txt',text:'合成06',base64:'SYNTHETIC06'}]}};
 original.cardV2={data:{creator_notes:'公开',extensions:{mizuki_od_v08:{od:structuredClone(original.od)}}}};
 let m=model.fromRole(original);
 for(const [k,v] of [['od.fields.apd','新人物'],['od.fields.ed','新规则'],['od.fields.intro','新简介']])
   m=model.edit(m,k,{present:true,value:v});
 m=model.editGreetings(m,'od.greetings',[{...model.greetings(m,'od.greetings')[0],value:{text:'新开场'}}]);
 for(const target of ['ccv2','od','personal']){
   const p=exp.plan(m,{target});const out=exp.render(p,m,{confirm:p.hash}),str=JSON.stringify(out);
   assert.ok(p.losses.some(l=>l.id==='L28'));assert.doesNotMatch(str,/合成06|SYNTHETIC06|06\.txt/);
   for(const v of ['新人物','新规则','新开场','新简介'])assert.ok(str.includes(v));
   if(target==='ccv2')assert.equal(out.card.data.creator_notes,'公开');
 }
 assert.equal(original.od.fields.notes,'合成06');
});
test('WE-03/04 per-field owners, unsupported rules, threshold worksheet and Add collisions',()=>{
 const {model,exp}=host();
 const rows=[{key:'score',type:'number',initial:1},{key:'stage',type:'text',initial:'低',derived:{kind:'threshold',from:'score',bands:[{upTo:3,value:'低'}],above:'高'}}];
 const build=rows=>model.fromRole({name:'合成 Lina',tracker:{definition:{fields:rows,instructions:'合成说明',userEditable:false},enabled:true}});
 const m=build(rows),opt={target:'od',odMode:'Add',existingKeys:['score']};
 let p=exp.plan(m,{...opt,owners:{score:['external','internal']}});assert.ok(p.blocked);assert.throws(()=>exp.render(p,m,{confirm:p.hash}));
 p=exp.plan(m,opt);for(const id of ['L03','L06','L25','L26'])assert.ok(p.losses.some(l=>l.id===id));
 const material=exp.render(p,m,{confirm:p.hash});assert.ok(!material.files.some(f=>f.name.startsWith('07')));
 p=exp.plan(m,{...opt,trackerMode:'external',capabilities:{externalTracker:true}});
 const out=exp.render(p,m,{confirm:p.hash});assert.equal(out.importMode,'Add');assert.equal(out.actions.find(a=>a.field==='stage').above,'高');
 const f=JSON.parse(out.files.find(f=>f.name.startsWith('07')).text).fields[1];assert.equal(f.initial,'低');assert.ok(!f.derived);
 assert.ok(exp.plan(build([{...rows[0],derived:{kind:'other'}},rows[1]]),opt).blocked);
});
test('WE-05/06 compatibility materials and explicit personal fields',()=>{
 const {model,exp}=host(),m=model.fromRole({name:'合成 Lina',voiceSamples:['合成语气'],referenceSettings:{budget:600},photoAppearance:{description:'合成外貌',references:[]},
  companionSettings:{met:'2026-01-02'},cardV2:{data:{description:'<!-- 合成 --> {{custom}}',character_book:{entries:[]},extensions:{mizuki_world:{items:[]},regex_scripts:[]}}}});
 const p=exp.plan(m,{missingAssets:['Lina.png']});
 for(const id of ['L10','L12','L13','L14','L16','L18','L19'])assert.ok(p.losses.some(l=>l.id===id),id);
 assert.ok(!JSON.stringify(exp.render(p,m,{confirm:p.hash})).includes('2026-01-02'));
 assert.ok(exp.plan(m,{capabilities:{maxTextLength:3}}).blocked);
 const q=exp.plan(m,{target:'personal',privateFields:['companionSettings.met','photoAppearance.references'],reconstruction:true,mode:'companion'});
 const data=exp.render(q,m,{confirm:q.hash}).card.payload.card.data;
 assert.deepEqual(data.extensions.slothtale_private_v1.companionSettings,{met:'2026-01-02'});assert.equal(data.creator_notes,'');
});
test('original codec restores exactly the selected bytes and keeps derived fields out of native notes',()=>{
 const {model,fields}=host();const codec=new Function(source('workshop/export_plan')+';return WorkshopCardCodec')().create({
   model,fields,hash:v=>createHash('sha256').update(v).digest('hex'),validateCard:v=>v});
 const raw=Buffer.from(' { "header":{"name":"合成 Lina"}, "fields":{"intro":"合成简介"}, "greetings":[] }\r\n');
 const parsed=codec.read(raw,{format:'od'});assert.ok(!model.get(parsed.model,'cardV2.data.creator_notes').present);
 assert.deepEqual(Buffer.from(codec.original(parsed.source,raw).bytes),raw);assert.throws(()=>codec.original(parsed.source,Buffer.from('合成')));
});
test('W1 credential syntax and ordinary tracker/worldbook keys',()=>{
 const {fields}=host();for(const k of ['OPENAI_API_KEY','ANTHROPIC_API_KEY','X-API-Key','client_secret','clientSecret','private_key','privateKey']){
  assert.ok(fields.sourceHasCredentials(JSON.stringify({[k]:'SYNTHETIC-SENTINEL'})));assert.throws(()=>fields.data({[k]:'SYNTHETIC-SENTINEL'}));
 }
 for(const v of ['Authorization: Basic SYNTHETIC-SENTINEL','api_key: SYNTHETIC # fixture','KEY=SYNTHETIC','{"settings":{"key":"sentinel"}}'])assert.ok(fields.sourceHasCredentials(v),v);
 for(const v of ['key: gold','{"entries":[{"key":["magic"]}]}','{"fields":[{"key":"hp"}]}'])assert.equal(fields.sourceHasCredentials(v),false);
});
test('W1 gateway omits a negative reported cost',async()=>{
 const gateway=new Function(source('workshop/model_gateway').split('const WorkshopHost=')[0]+';return createWorkshopGateway;')();
 let cost;const {fields}=host();
 const api=gateway({tasks:{t:{instruction:'合成',inputBytes:512,outputBytes:512,maxTokens:20,validateInput:()=>true,validateOutput:()=>true}},
  request:async()=>({text:'{}',cost:-1}),collect:()=>({begin:()=>(u,m)=>{cost=m.cost},records:()=>[],total:()=>({})})},fields);
 await api.run({task:'t',input:{},route:'合成'});assert.equal(cost,undefined);
});

test('WE-07 one explicit confirmation covers the listed targets, invalidating a superseded preview',()=>{
 const {model,exp}=host(),m=model.fromRole({name:'合成 Lina'}),opts={mode:'rp',reconstruction:true};
 const old=exp.plan(m,opts),p=exp.plan(m,{...opts,targets:['ccv2','personal','od']});
 assert.throws(()=>exp.render(old,m,{confirm:old.hash}));const all=exp.render(p,m,{confirm:p.hash});
 assert.equal(all.ccv2.card.data.creator_notes,p.notice);assert.equal(all.personal.card.payload.card.data.creator_notes,p.notice);
 assert.ok(all.od.files.some(f=>f.name==='creator_notes.txt'&&f.text===p.notice));
 const c=exp.plan(m,opts);exp.cancel(c);assert.throws(()=>exp.render(c,m,{confirm:c.hash}));
});

test('WE-01 native presence, verified textLayout and stale bounds',()=>{
 const {model,fields,exp}=host(),hash=v=>createHash('sha256').update(v).digest('hex');
 const codec=new Function(source('workshop/export_ccv2')+source('workshop/export_plan')+';return WorkshopCardCodec;')().create({model,fields,hash,validateCard:v=>v});
 const text='合成 Lina<!-- hidden -->',layout={compiledFromHash:hash(fields.stable({description:{present:true,value:text}})),
  sections:[{id:'one',owner:'character',field:'description',start:0,end:text.length}]};
 const card={spec:'chara_card_v2',spec_version:'2.0',data:{name:'合成 Lina',description:text,alternate_greetings:[],extensions:{slothtale_workshop_v1:{schemaVersion:1,textLayout:layout}}}};
 let {model:m}=codec.read(JSON.stringify(card));let p=exp.plan(m);
 assert.deepEqual(exp.render(p,m,{confirm:p.hash}).card.data.extensions.slothtale_workshop_v1.textLayout,layout);
 m=model.edit(m,'cardV2.data.description',{present:true,value:''});p=exp.plan(m);
 assert.ok(p.losses.some(l=>l.id==='L01'&&l.message.includes('过期')));assert.equal(exp.render(p,m,{confirm:p.hash}).card.data.description,'');
 m=model.edit(m,'cardV2.data.description',{present:true,value:null});assert.ok(exp.plan(m).blocked);
});

test('R1 A2/A3 OD opening precedence, independent native fields and complete final-text limits',()=>{
 const {model,exp}=host();
 const data={name:'合成 Lina',description:'独立正文',personality:'性格',mes_example:'示例',creator_notes:'公开',first_mes:'第一',alternate_greetings:['第二']};
 for(const [od,expected] of [[undefined,['第一','第二']],[{header:{name:'合成 Lina'}},['第一','第二']],[{greetings:[]},[]],[{greetings:[{text:'OD'}]},['OD']]]){
  const m=model.fromRole({cardV2:{data},...(od?{od}:{})}),p=exp.plan(m,{target:'od'});
  assert.deepEqual(exp.render(p,m,{confirm:p.hash}).files.filter(f=>f.name.startsWith('05')).map(f=>f.text),expected);
  for(const k of ['personality','mes_example','creator_notes'])assert.ok(p.losses.some(l=>l.sourcePath==='cardV2.data.'+k && l.preservedAt.includes(k)));
  if(od?.greetings)assert.ok(p.losses.some(l=>l.sourcePath==='od.greetings'&&l.message.includes('采用 OD')));
 }
 const long='<!-- image: 合成 -->{{unknown}}',m=model.fromRole({cardV2:{data:{...data,alternate_greetings:[long]}},od:{fields:{apd:long}}});
 const p=exp.plan(m,{target:'od',reconstruction:true,capabilities:{maxTextLength:12}});
 for(const path of ['alternate_greetings[0]','01_APD.txt'])for(const id of ['L08','L09','L19','L22'])
  assert.ok(p.losses.some(l=>l.id===id&&l.sourcePath===path),id+' '+path);
 assert.ok(p.losses.some(l=>l.id==='L22'&&l.sourcePath==='creator_notes'));assert.throws(()=>exp.render(p,m,{confirm:p.hash}));
 const native=exp.plan(m);assert.equal(exp.render(native,m,{confirm:native.hash}).card.data.description,'独立正文');
});
test('R1 A4 actual runtime and 07 selection for a mirror-only tracker',()=>{
 const {model,exp}=host();
 const mFor=rows=>model.fromRole({name:'合成 Lina',cardV2:{data:{extensions:{mizuki_od_v08:{tracker:{fields:rows}}}}}});
 for(const [opts,on] of [[{},false],[{trackerMode:'External'},false],[{capabilities:{externalTracker:true}},false],
  ...['External','Hybrid','delegated','off','internal','inherit'].map(trackerMode=>[{trackerMode,previousTrackerMode:'External',capabilities:{externalTracker:true}},!['off','internal'].includes(trackerMode)])]){
  const m=mFor([]),p=exp.plan(m,{...opts,targets:['ccv2','od']}),out=exp.render(p,m,{confirm:p.hash});
  assert.equal(out.ccv2.card.data.extensions.mizuki_smallpack_v06.tracker.enabled,on);
  assert.equal(out.od.files.some(f=>f.name.startsWith('07')),on);
  if(!on)assert.ok(out.od.actions.some(a=>a.definition));
 }
 const options={capabilities:{externalTracker:true},trackerMode:'external'};
 for(const [row,id] of [[{timing:'post'},'L04'],[{derived:{kind:'unknown'}},'L06'],[{owners:['external','internal']},'L05']]){
  const m=mFor([{key:'score',...row}]),p=exp.plan(m,options);
  assert.ok(p.losses.some(x=>x.id===id));
  if(id==='L05')assert.ok(p.blocked);
  else assert.equal(exp.render(p,m,{confirm:p.hash}).card.data.extensions.mizuki_smallpack_v06.tracker.enabled,false);
 }
});
test('R1 A5 dotted extension names, edited pack fields and private source screening',()=>{
 const {model,exp}=host(),pack={intro:'旧',tracker:{definition:{fields:[{key:'old'}]},enabled:true}};
 const m=model.fromRole({name:'合成 Lina',intro:'新',tracker:{definition:{fields:[]}},
  photoAppearance:{references:[{name:'Authorization: Basic U1lOVEhFVElD'}]},companionSettings:{met:'api_key: SYNTHETIC'},
  cardV2:{data:{extensions:{'mizuki_smallpack_v06.custom':'字面键','mizuki_od_v08.od.tag':'另一字面键',mizuki_smallpack_v06:pack}}}});
 const p=exp.plan(m,{target:'personal',privateFields:['photoAppearance.references','companionSettings.met']});
 const e=exp.render(p,m,{confirm:p.hash}).card.payload.card.data.extensions;
 assert.equal(e['mizuki_smallpack_v06.custom'],'字面键');assert.equal(e['mizuki_od_v08.od.tag'],'另一字面键');
 assert.equal(e.mizuki_smallpack_v06.intro,'新');assert.deepEqual(e.mizuki_smallpack_v06.tracker.definition.fields,[]);
 assert.ok(!e.slothtale_private_v1);assert.ok(p.losses.filter(l=>l.id==='L23').length>=2);
});
test('R1 A7 credential source matrix with normal long tracker identifiers',()=>{
 const {fields}=host();
 for(const k of ['openaiApiKey','xApiKey','client-secret','private-key']){
  assert.ok(fields.sourceHasCredentials(JSON.stringify({[k]:'SYNTHETIC'})));assert.throws(()=>fields.data({[k]:'SYNTHETIC'}));
 }
 for(const v of ['header "Authorization: Basic U1lOVEhFVElD"','key: SYNTHETICABCDEFGHIJKLMNOP1234 # synthetic',
  'key: "SYNTHETICABCDEFGHIJKLMNOP1234"',JSON.stringify({key:'eyJTeW50aGV0aWMi.e30.Synthetic123'}),
  JSON.stringify({key:'U3ludGhldGljT25seUZpeHR1cmU+/='})])assert.ok(fields.sourceHasCredentials(v),v);
 for(const key of ['relationship_trust_level','character_emotional_state','gold','hp']){
  assert.equal(fields.sourceHasCredentials(JSON.stringify({fields:[{key}]})),false);
  assert.equal(fields.sourceHasCredentials('key: '+key),false);
 }
});
test('R1 C01/C02 valid final layout, stale layout, CRLF and opaque public material',()=>{
 const {model,fields,exp}=host(),hash=v=>createHash('sha256').update(v).digest('hex');
 const codec=new Function(source('workshop/fields_facade')+source('workshop/export_ccv2')+source('workshop/export_plan')+';return WorkshopCardCodec;')().create({model,fields,hash,validateCard:v=>v});
 const d={name:'合成 Lina',creator_notes:'公开',extensions:{slothtale_workshop_v1:{schemaVersion:1,displayName:'合成 Lina',
  extraMaterial:{count:3},photoAppearance:{description:'合成外貌',references:[{name:'合成私图'}]},
  textLayout:{compiledFromHash:hash(fields.stable({creator_notes:{present:true,value:'公开'}})),sections:[{field:'creator_notes',id:'part',owner:'character',start:0,end:2}]}}}};
 function read(){return codec.read(JSON.stringify({spec:'chara_card_v2',spec_version:'2.0',data:d})).model;}
 const opts={reconstruction:true},m=read(),p=exp.plan(m,opts),out=exp.render(p,m,{confirm:p.hash}).card.data,w=out.extensions.slothtale_workshop_v1;
 assert.equal(w.textLayout.compiledFromHash,hash(fields.stable({creator_notes:{present:true,value:out.creator_notes}})));
 assert.deepEqual(w.extraMaterial,{count:3});assert.deepEqual(w.photoAppearance,{description:'合成外貌'});
 assert.ok(p.losses.some(l=>l.sourcePath.endsWith('.extraMaterial')));assert.ok(p.losses.some(l=>l.sourcePath.endsWith('photoAppearance.references')));
 assert.ok(exp.plan(m,{target:'personal',mode:'rp',includeRelationship:true}).blocked);
 d.creator_notes='公开\r\n'+p.notice+'\r\n';const stale=read(),q=exp.plan(stale,opts),next=exp.render(q,stale,{confirm:q.hash}).card.data;
 assert.equal(next.creator_notes,d.creator_notes);assert.ok(!next.extensions.slothtale_workshop_v1.textLayout);
});
test('R1 L25 computed Start matches the placeholder, empty bands block and L26 includes conflicts',()=>{
 const {model,exp}=host(),rows=[{key:'score',type:'number'}, {key:'stage',type:'text',derived:{kind:'threshold',from:'score',bands:[{upTo:1,value:'初'}],above:'高'}}];
 const make=()=>model.fromRole({name:'合成 Lina',tracker:{definition:{fields:rows}}});
 const opts={target:'od',odMode:'Add',existingKeys:['score'],trackerMode:'external',capabilities:{externalTracker:true}};
 const m=make(),p=exp.plan(m,opts),out=exp.render(p,m,{confirm:p.hash});
 assert.equal(out.actions.find(a=>a.source==='score').start,JSON.parse(out.files.find(f=>f.name.startsWith('07')).text).fields[1].initial);
 assert.ok(out.actions.some(a=>a.field==='score'&&a.conflict));rows[1].derived.bands=[];assert.ok(exp.plan(make(),opts).blocked);
});

test('large CCv2 export allowed, personal upload and explicit destination limits retained',()=>{
 const {model,exp}=host(),description='x'.repeat(4194304);
 const m=model.fromRole({cardV2:{data:{name:'合成 Lina',description}}});
 const p=exp.plan(m,{target:'ccv2'});
 assert.equal(exp.render(p,m,{confirm:p.hash}).card.data.description,description);
 assert.ok(exp.plan(m,{target:'ccv2',capabilities:{maxBytes:4194304}}).blocked);
 const personal=exp.plan(m,{target:'personal'});
 assert.ok(personal.blocked&&personal.losses.some(l=>l.id==='L22'&&l.message.includes('上传到小站的上限（4 MiB）')));
});
