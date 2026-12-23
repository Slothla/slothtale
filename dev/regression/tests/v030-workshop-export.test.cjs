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

// W3-6 / W2 复核 N01：L22 按目标的实际输出判定。全部为合成 Lina 数据。
test('N01 source-only V2 text does not block OD output, while emitted text still does',()=>{
 const {model,exp}=host(),long='合成长正文'.repeat(8);
 const m=model.fromRole({name:'合成 Lina',od:{header:{name:'合成 Lina'},fields:{apd:'短人物',ed:'短规则',scenario:'短局势',intro:'短简介'},greetings:[{text:'短开场'}]},
  cardV2:{data:{name:'合成 Lina',description:long,creator_notes:long,scenario:'短局势'}}});
 const cap={capabilities:{maxTextLength:20}};
 const od=exp.plan(m,{target:'od',...cap});
 assert.equal(od.blocked,false);assert.ok(!od.losses.some(l=>l.id==='L22'));
 assert.ok(od.losses.some(l=>l.id==='L01'&&l.sourcePath==='cardV2.data.description'));
 const files=exp.render(od,m,{confirm:od.hash}).files;
 assert.ok(files.every(f=>!f.text.includes(long)));
 // 对照：同一字段进入 CCv2 时照常阻断；多目标按各自输出分别判定。
 const v2=exp.plan(m,{target:'ccv2',...cap});
 assert.ok(v2.blocked);assert.deepEqual(v2.losses.filter(l=>l.id==='L22').map(l=>l.sourcePath).sort(),['creator_notes','description']);
 const both=exp.plan(m,{targets:['od','ccv2'],...cap});
 assert.ok(both.blocked);assert.ok(both.losses.filter(l=>l.id==='L22').every(l=>l.target==='ccv2'));
 // 对照：实际写进 OD 文件的文字超限仍然阻断，RP 声明文件也计入。
 const emitted=exp.plan(model.edit(m,'od.fields.apd',{present:true,value:long}),{target:'od',...cap});
 assert.ok(emitted.blocked);assert.ok(emitted.losses.some(l=>l.id==='L22'&&l.sourcePath==='01_APD.txt'));
 const rp=exp.plan(m,{target:'od',mode:'rp',reconstruction:true,...cap});
 assert.ok(rp.losses.some(l=>l.id==='L22'&&l.sourcePath==='creator_notes.txt'));
});

// W3-6 / W2 复核 N02：只重建 schema 1；未知版本的公共扩展保持自己的版本号和内容。
test('N02 unknown public extension version is carried verbatim, schema 1 is still rebuilt',()=>{
 const {model,exp,fields}=host(),sha=v=>createHash('sha256').update(v).digest('hex');
 const codec=new Function('WorkshopCCv2','workshopRestrictedKey','workshopSourceHasCredentials',source('workshop/export_plan')+';return WorkshopCardCodec')(
   ...new Function(['workshop/fields_facade','workshop/export_ccv2'].map(source).join('\n')+';return [WorkshopCCv2,workshopRestrictedKey,workshopSourceHasCredentials]')())
   .create({model,fields,hash:sha,validateCard:v=>v});
 const card=ext=>JSON.stringify({spec:'chara_card_v2',spec_version:'2.0',data:{name:'合成 Lina',description:'合成正文',extensions:{slothtale_workshop_v1:ext}}});
 const future={schemaVersion:2,displayName:'合成别名',futureLayout:{rows:[1,2]}};
 const read=codec.read(card(future));
 assert.ok(read.losses.some(l=>l.id==='L20'&&/未知版本/.test(l.message)));
 assert.equal(model.get(read.model,'displayName').present,false);
 const p=exp.plan(read.model,{target:'ccv2'}),out=exp.render(p,read.model,{confirm:p.hash}).card.data.extensions.slothtale_workshop_v1;
 assert.deepEqual(out,future);assert.equal(out.schemaVersion,2);
 assert.ok(p.losses.some(l=>l.id==='L20'&&/未知版本/.test(l.message)));
 assert.ok(!p.losses.some(l=>l.id==='L23'&&l.sourcePath.endsWith('slothtale_workshop_v1')));
 // 工程里新增的 schema 1 项不会混进未知版本，也不会把版本号改成 1。
 const edited=model.edit(read.model,'displayName',{present:true,value:'工程别名'});
 const q=exp.plan(edited,{target:'ccv2'}),mixed=exp.render(q,edited,{confirm:q.hash}).card.data.extensions.slothtale_workshop_v1;
 assert.deepEqual(mixed,future);assert.ok(q.losses.some(l=>l.sourcePath==='slothtale_workshop_v1.displayName'));
 // 对照：schema 1 照旧重建并保留普通未知子项。
 const known=codec.read(card({schemaVersion:1,displayName:'合成别名',futureThing:{a:1}}));
 const r=exp.plan(known.model,{target:'ccv2'});
 assert.deepEqual(exp.render(r,known.model,{confirm:r.hash}).card.data.extensions.slothtale_workshop_v1,{schemaVersion:1,displayName:'合成别名',futureThing:{a:1}});
 // 对照：未知版本里带受限键时不进卡，只留在原件。
 const unsafe=codec.read(card({schemaVersion:3,relationshipSeed:{summary:'合成'}}));
 const s=exp.plan(unsafe.model,{target:'ccv2'});
 assert.equal(exp.render(s,unsafe.model,{confirm:s.hash}).card.data.extensions.slothtale_workshop_v1,undefined);
 assert.ok(unsafe.losses.some(l=>l.id==='L20'&&l.preservedAt==='原件'));
});

// W3 裁定 1：创作出的“当前局势”与“起始状态”一起进卡，分段清楚；目标用不上时列进损失清单。合成 Lina。
test('W3 authored premise and initialState both reach CCv2 and OD scenario output, or are named as losses',()=>{
 const {model,exp,fields}=host(),sha=v=>createHash('sha256').update(v).digest('hex');
 const cell=value=>({present:true,value}),premise='合成局势：玩家刚上岛，要住到下一班补给船。',initial='合成起始状态：傍晚，塔里只有一盏备用提灯。';
 let m=model.fromRole({name:'合成 Lina'});
 m=model.edit(m,['workshop','character','core'],cell('合成人物：Lina 重视守约。'));
 m=model.edit(m,['workshop','scenario','premise'],cell(premise));
 const only=exp.plan(m,{target:'ccv2'});
 assert.equal(exp.render(only,m,{confirm:only.hash}).card.data.scenario,premise);
 m=model.edit(m,['workshop','scenario','initialState'],cell(initial));
 const p=exp.plan(m,{target:'ccv2'}),d=exp.render(p,m,{confirm:p.hash}).card.data;
 assert.equal(d.scenario,premise+'\n\n'+initial);assert.equal(p.blocked,false);
 // 分段索引指明两段各在哪里，摘要绑定实际的正文和局势文字。
 const layout=d.extensions.slothtale_workshop_v1.textLayout,part=id=>layout.sections.find(s=>s.id===id);
 assert.deepEqual(layout.sections.map(s=>[s.id,s.owner,s.field]),[['core','character','description'],['premise','scenario','scenario'],['initialState','scenario','scenario']]);
 assert.equal(d.scenario.slice(part('premise').start,part('premise').end),premise);
 assert.equal(d.scenario.slice(part('initialState').start,part('initialState').end),initial);
 assert.equal(layout.compiledFromHash,sha(fields.stable({description:{present:true,value:d.description},scenario:{present:true,value:d.scenario}})));
 assert.ok(p.losses.some(l=>l.id==='L01'&&l.sourcePath==='scenario'));
 // OD / SCB：03 文件带上两段；个人卡同样。
 const od=exp.plan(m,{target:'od'}),files=exp.render(od,m,{confirm:od.hash}).files;
 assert.equal(files.find(f=>f.name==='03_Scenario.txt').text,premise+'\n\n'+initial);
 const personal=exp.plan(m,{target:'personal'});
 assert.equal(exp.render(personal,m,{confirm:personal.hash}).card.payload.card.data.scenario,premise+'\n\n'+initial);
 // 起始状态超过目标限额时照常阻断，不截断。
 assert.ok(exp.plan(m,{target:'od',capabilities:{maxTextLength:30}}).losses.some(l=>l.id==='L22'&&l.sourcePath==='03_Scenario.txt'));
 // 只有起始状态、没有前提：照样进卡。
 const alone=model.edit(m,['workshop','scenario','premise'],{present:false}),q=exp.plan(alone,{target:'ccv2'});
 assert.equal(exp.render(q,alone,{confirm:q.hash}).card.data.scenario,initial);
 // 已有独立的原生局势或 OD 局势：采用独立正文，工坊的两段逐项列为损失，不悄悄丢掉。
 for(const [path,text,target,read] of [['cardV2.data.scenario','合成原生局势','ccv2',o=>o.card.data.scenario],
   ['od.fields.scenario','合成 OD 局势','od',o=>o.files.find(f=>f.name==='03_Scenario.txt').text]]){
  const taken=model.edit(m,path,cell(text)),r=exp.plan(taken,{target});
  assert.equal(read(exp.render(r,taken,{confirm:r.hash})),text);
  assert.deepEqual(r.losses.filter(l=>l.sourcePath.startsWith('workshop.scenario.')).map(l=>[l.id,l.sourcePath,l.severity]),
   [['L01','workshop.scenario.premise','info'],['L01','workshop.scenario.initialState','info']]);
  assert.ok(r.losses.find(l=>l.sourcePath==='workshop.scenario.initialState').preservedAt.includes('workshop.scenario.initialState'));
 }
 // 不是文字的分段阻断导出。
 const bad=model.edit(m,['workshop','scenario','initialState'],cell({a:1}));
 assert.ok(exp.plan(bad,{target:'ccv2'}).blocked);
});
