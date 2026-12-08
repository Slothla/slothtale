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

function validSummary(value) { return typeof value?.summary==='string'; }
function validFresh(value) { return value?.fresh===true; }

test('WJ-01 file roundtrip, explicit source inclusion, memory and write failure',async()=>{
 const {project,model}=host();const p=project.create(model.fromRole({name:'合成 Lina'}));
 const source='合成 Lina\r\n测试'; project.addSource(p,{name:'synthetic.txt',text:source});
 const a=project.begin(p,'job','run','chunk',hash(source));
 const b=project.begin(p,'job','run','sibling',hash('b'));
 assert.throws(()=>project.begin(p,'job','later','chunk',hash(source)));
 assert.equal(project.commit(p,{...a,runId:undefined},{summary:'错'}),false);
 assert.ok(project.commit(p,b,{summary:'另一个合成块'},[],validSummary));
 assert.ok(project.commit(p,a,{summary:'已核实'},[],validSummary));
 assert.equal(project.commit(p,a,{summary:'过期'}),false);
 const memory=await project.save(p);assert.equal(memory.status,'memory');assert.ok(project.status(p).unsaved>0);
 let file;
 await project.save(p,{download:async s=>{file=s;}});
 assert.equal(p.persistedSeq,0); assert.ok(!file.includes('测试'));
 const restored=await project.open(file);assert.equal(project.status(restored).unsaved,0);
 assert.equal(restored.nodes.find(n=>n.nodeId==='chunk').status,'done');
 assert.ok(project.matchSource(restored,restored.sources[0].id,source));
 assert.equal(project.matchSource(restored,restored.sources[0].id,'different'),false);
 const tampered=JSON.parse(file);tampered.nodes[0].output.summary='变更';
 await assert.rejects(project.open(JSON.stringify(tampered)));
 await assert.rejects(project.save(p,{write:async()=>{throw Error('denied');}}));
 assert.equal(project.status(p).paused,true);
 assert.throws(()=>project.begin(p,'job','r2','new',hash('n')));
 await project.save(p,{write:async s=>{file=s;}},{includeSources:[p.sources[0].id]});
 assert.equal(project.status(p).unsaved,0);
 assert.equal((await project.open(file)).sources[0].text,source);
});
test('late results cannot overwrite an edited input or a later run',()=>{
 const {project,model}=host();const p=project.create(model.fromRole({name:'合成 Lina'}));
 const old=project.begin(p,'j','r1','a',hash('input'));
 assert.equal(project.commit(p,{},{x:1}),false);
 project.invalidate(p,'a');
 const latest=project.begin(p,'j','r2','a',hash('input'));
 for(const key of Object.keys(latest)){
  const stale={...latest,[key]:null};assert.equal(project.commit(p,stale,{stale:true}),false);
 }
 assert.equal(project.commit(p,old,{}),false);assert.ok(project.commit(p,latest,{fresh:true},[],validFresh));
});


test('candidate parent and decision protection, rejected writes and stale revisions',async()=>{
 const {project,model}=host(),m=model.fromRole({name:'合成 Lina'}),p=project.create(m);
 const base=p.activeRevision, decisions=[{path:['name'],label:'confirmed',source:'作者选择',locked:true}];
 const a=project.propose(p,base,m,{decisions},'user'),b=project.propose(p,base,m);
 project.decide(p,a,true);assert.throws(()=>project.decide(p,b,true));project.decide(p,b,false);
 const edited=model.edit(m,'name',{present:true,value:'合成 Lina 变体'});
 assert.throws(()=>project.propose(p,a,edited));
 assert.ok(project.propose(p,a,edited,{decisions},'user'));
 const marker='SYNTHETIC-CREDENTIAL-SENTINEL';
 assert.throws(()=>project.propose(p,a,m,{secrets:marker}));
 assert.throws(()=>project.addSource(p,{name:'synthetic.json',text:JSON.stringify({settings:{apiKey:marker}})}));
 let finish;const transported=project.save(p,{write:()=>new Promise(r=>{finish=r;})});
 project.begin(p,'j','r','late',hash('late'));
 await assert.rejects(project.save(p,{write:async()=>{}}));finish();await transported;
 assert.equal(project.status(p).unsaved,1);
});
test('oversize source remains addressable, checkpoint DAG and verified results resist stale inputs',async()=>{
 const {project,model}=host({projectBytes:24000});const p=project.create(model.fromRole({name:'合成 Lina'}));
 const id=project.addSource(p,{name:'synthetic.txt',text:'L'.repeat(24000)});
 const first=project.begin(p,'j','r','a',hash('a'));project.commit(p,first,{summary:'合成'},[],validSummary);
 const second=project.begin(p,'j','r','b',hash('b'),['a'],{sourceHash:hash('source')});
 project.commit(p,second,{summary:'合成第二块'},[],validSummary);
 let file;const receipt=await project.save(p,{write:async text=>{file=text;}},{includeSources:[id]});
 assert.deepEqual(receipt.omitted,[{id,reason:'capacity'}]);assert.equal(receipt.writing,false);
 assert.equal(JSON.parse(file).sources[0].size,24000);assert.ok(project.matchSource(p,id,'L'.repeat(24000)));
 const wrong=JSON.parse(file);wrong.nodes[1].inputHash=hash('different');await assert.rejects(project.open(JSON.stringify(wrong)));
 const bad=JSON.parse(file);bad.versions[0].model.settings={apiKey:'SYNTHETIC-CREDENTIAL-SENTINEL'};
 await assert.rejects(project.open(JSON.stringify(bad)));
 project.invalidate(p,'a');assert.ok(p.nodes.every(n=>n.status==='pending'));
});
test('gateway uses actual usage collector, bounded retry, schema, refusal and late cancellation',async()=>{
 const vm=require('node:vm');const ctx={};vm.runInNewContext(fs.readFileSync(path.join(root,'providers/01509_api_transport_and_usage.js'),'utf8'),ctx);
 const tasks={summary:{instruction:'输出合成摘要 JSON',maxTokens:48,inputBytes:1024,outputBytes:128,
   validateInput:v=>typeof v.text==='string',validateOutput:v=>typeof v.summary==='string'}};
 let calls=0;
 const {gateway}=host({tasks,collect:ctx.MizukiUsage.collect,request:async(route,options)=>{
   assert.equal(route,'chosen');assert.equal(options.kind,'workshop');
   assert.equal(options.messages.length,2);assert.equal(options.maxTokens,48);calls++;
   options.onUsage({prompt_tokens:2},{cost:0.01});return {text:calls===1?'invalid':'{"summary":"合成 Lina"}',usage:{prompt_tokens:2},cost:0.01};
 }});
 const task={task:'summary',route:'chosen',input:{text:'合成 Lina'},repair:true};
 const result=await gateway.run(task);assert.equal(result.status,'done');assert.equal(result.total.request_count,2);assert.equal(result.total.prompt_tokens,4);
 assert.equal(result.usage.every(r=>r.cost===0.01),true);
 await assert.rejects(gateway.run({...task,input:{text:'x'.repeat(1025)}}));
 await assert.rejects(gateway.run({...task,input:{text:'合成',apiKey:'SYNTHETIC-CREDENTIAL-SENTINEL'}}));
 assert.equal(calls,2);
 for(const [response,status,count] of [[{refusal:'no'},'refused',1],[{text:'{}'},'invalid-output',1],[{text:'bad'},'invalid-json',2]]){
   let n=0;
   const h=host({tasks,collect:ctx.MizukiUsage.collect,request:async()=>{n++;return response;}});
   assert.equal((await h.gateway.run(task)).status,status);assert.equal(n,count);
 }
 const controller=new AbortController();let finish;
 const h=host({tasks,collect:ctx.MizukiUsage.collect,request:async(route,opts)=>{
   assert.equal(opts.signal,controller.signal);return new Promise(r=>{finish=r;});
 }});
 const pending=h.gateway.run({...task,signal:controller.signal});controller.abort();
 finish({text:'{"summary":"晚到"}'});assert.equal((await pending).status,'cancelled');
});



test('actual file close/open on separate hosts, source hash and interrupted requests',async t=>{
 const os=require('node:os');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'w1-synthetic-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'synthetic.workshop-project.json');
 const {project,model}=host(); const p=project.create(model.fromRole({name:'合成 Lina'}));
 const done=project.begin(p,'j','r1','a',hash('a'));
 assert.ok(project.commit(p,done,{summary:'合成已验证'},[],validSummary));
 const running=project.begin(p,'j','r1','b',hash('b'),['a']);
 const adapter=new Function(sources.map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n')+'\nreturn WorkshopHost.fileAdapter;')();
 const handle={async createWritable(){const stream=await fs.promises.open(file,'w');return {
   write:text=>stream.writeFile(text),close:()=>stream.close(),abort:()=>stream.close()};}};
 await project.save(p,adapter({handle}));
 const fresh=host({files:adapter()}).project;
 const loaded=await fresh.open({size:fs.statSync(file).size,text:()=>fs.promises.readFile(file,'utf8')});
 assert.equal(loaded.nodes[0].status,'done');assert.equal(loaded.nodes[1].status,'pending');
 assert.equal(fresh.commit(loaded,running,{summary:'过期'}),false);assert.equal(fresh.status(loaded).unsaved,1);
 let aborted=0;
 const fail=adapter({handle:{async createWritable(){return {write:async()=>{},close:async()=>{throw Error('close failed');},abort:async()=>{aborted++;}};}}});
 await assert.rejects(fresh.save(loaded,fail));assert.equal(aborted,1);assert.equal(fresh.status(loaded).paused,true);
});



test('client composition keeps route credentials outside messages, errors, usage and project data',async()=>{
 const marker='SYNTHETIC-CREDENTIAL-SENTINEL';let options;
 const vm=require('node:vm');const ctx={};vm.runInNewContext(fs.readFileSync(path.join(root,'providers/01509_api_transport_and_usage.js'),'utf8'),ctx);
 const bind=new Function('s',sources.map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n')+
   '\nreturn WorkshopHost.forClient({...s,fields:RoleFieldsC1});');
 const h=bind({id:()=> 'synthetic',now:()=> '2026-01-01',hash,usage:ctx.MizukiUsage,
  tasks:{inspect:{instruction:'读取合成卡',inputBytes:512,outputBytes:128,maxTokens:32,
   validateInput:v=>typeof v.name==='string',validateOutput:v=>v.ok===true}},
  resolveRoute:id=>{assert.equal(id,'explicit');return {profile:{id:'custom',model:'synthetic'},key:marker};},
  api:{request:async o=>{options=o;throw Error(marker);}}});
 const r=await h.gateway.run({task:'inspect',route:'explicit',input:{name:'合成 Lina'}});
 assert.equal(options.key,marker);assert.ok(!JSON.stringify(options.messages).includes(marker));
 assert.equal(r.status,'request-failed');assert.ok(!JSON.stringify(r).includes(marker));
 assert.equal(r.total.request_count,1);assert.equal(r.total.prompt_reported_count,0);
 let file;await h.project.save(h.project.create(h.model.fromRole({name:'合成 Lina'})),{write:async s=>{file=s;}});
 assert.ok(!file.includes(marker));
});



test('B2 source credential matrix keeps references, rejects embedded copies and protects the gateway',async t=>{
 const marker='SYNTHETIC-CREDENTIAL-SENTINEL';let requests=0;
 const diagnostics=[];
 for(const method of ['log','warn','error','debug']) t.mock.method(console,method,(...args)=>{diagnostics.push(args);});
 const {model,project,gateway}=host({tasks:{s:{instruction:'摘要',inputBytes:2048,outputBytes:128,maxTokens:32,
   validateInput:()=>true,validateOutput:()=>true}},request:()=>{requests++;},collect:()=>{throw Error('不应创建请求');}});
 const good=['合成 Lina whispered a secret: the orchard. Her password: a phrase. Her authorization: granted.',
   'secret: the hidden room\npassword: a story\nauthorization: pending',
   JSON.stringify({updatedAt:'2026',meta:{title:'合成聊天'},settings:{theme:'dark'},messages:[{content:'Lina: password: hush'}]}),
   '{"meta":{"updatedAt":"2026"}}\n{"message":"Lina told a secret: a story."}'];
 for(const text of good) {
   const p=project.create(model.fromRole({name:'合成 Lina'})), id=project.addSource(p,{name:'synthetic.log',text});
   let file;await project.save(p,{write:async data=>{file=data;}},{includeSources:[id]});
   assert.equal((await project.open(file)).sources[0].text,text);
 }
 const cases=['Authorization: Bearer '+marker,'Bearer '+marker,JSON.stringify({settings:{key:marker}}),
   '{"message":"合成"}\n'+JSON.stringify({settings:{key:marker}})];
 for(const name of ['KEY','API_KEY','API_KEYS','refresh_token','access_token','secret','password','credentials','token']) {
   const object=JSON.stringify({[name]:name==='credentials'?{key:marker}:marker});
   cases.push(name+'='+marker,object,'{"message":"合成 Lina"}\r\n'+object);
 }
 for(const text of cases) {
   const p=project.create(model.fromRole({name:'合成 Lina'}));let id;
   assert.throws(()=>project.addSource(p,{name:'synthetic.txt',text}),e=>{
     id=e.sourceId;return e.code==='source-reference-only'&&!e.message.includes(marker)&&!JSON.stringify(e).includes(marker);
   });
   assert.equal(project.addSource(p,{name:'synthetic.txt',text},{onRestricted:'reference'}),id);
   assert.equal(p.sources.length,1);assert.equal(p.sources[0].hash,hash(text));assert.equal(p.sources[0].size,Buffer.byteLength(text));
   let file;const receipt=await project.save(p,{write:async data=>{file=data;}},{includeSources:[id]});
   assert.deepEqual(receipt.omitted,[{id,reason:'credentials'}]);assert.ok(!file.includes(marker));
   const reopened=await project.open(file);assert.ok(!JSON.stringify(reopened).includes(marker));
   assert.ok(project.matchSource(reopened,id,text));
   const altered=JSON.parse(file);delete altered.sources[0].omittedReason;altered.sources[0].text=text;
   await assert.rejects(project.open(JSON.stringify(altered)),e=>!e.message.includes(marker));
   await assert.rejects(gateway.run({task:'s',route:'chosen',input:{text}}),/凭据/);
 }
 assert.equal(requests,0);
 assert.ok(!require('node:util').inspect(diagnostics,{depth:null}).includes(marker));
});
test('B3 only user may grant, delegate, exclude or lock; model inherits unchanged author decisions',()=>{
 const {model,project}=host();const m=model.fromRole({name:'合成 Lina'}),p=project.create(m),base=p.activeRevision;
 const row={path:['name'],label:'assumed',source:'模型假设',locked:false};
 const assumed=project.propose(p,base,m,{decisions:[row]});
 for(const parent of [base,assumed]) for(const label of ['assumed','confirmed','delegated','excluded']) for(const locked of [false,true]) {
   if(label==='assumed'&&!locked) continue;
   const before=p.checkpointSeq;assert.throws(()=>project.propose(p,parent,m,{decisions:[{...row,label,locked}]}));assert.equal(p.checkpointSeq,before);
 }
 for(const label of ['confirmed','delegated','excluded']) {
   const author=project.propose(p,base,m,{decisions:[{...row,label}]},'user');
   assert.ok(project.propose(p,author,m));assert.throws(()=>project.propose(p,author,m,{decisions:[row]}));
   assert.throws(()=>project.propose(p,author,m,{decisions:[]}));
 }
});
function sampleTask() {
 return {instruction:'合成 Lina',inputBytes:2048,outputBytes:512,maxTokens:64,validateInput:v=>typeof v==='object',validateOutput:v=>Array.isArray(v.fields)};
}
function usageStub() {
 const rows=[];return {begin(){const row={};rows.push(row);return (u,m)=>{assert.ok(!row.received,'one final ledger update per request');Object.assign(row,u,m,{received:true});};},
   records:()=>structuredClone(rows),total:()=>({request_count:rows.length})};
}
test('B4 and N2 tracker keys traverse gateway, verifier, checkpoint, audit and export plan',async()=>{
 const tracker={fields:[{key:'hp',label:'HP'}]},task=sampleTask();let calls=0;
 const {model,project,gateway}=host({tasks:{tracker:task},collect:usageStub,request:async()=>{calls++;return {text:JSON.stringify(tracker)};}});
 const args={task:'tracker',route:'chosen',input:tracker};const result=await gateway.run(args);assert.equal(result.status,'done');
 const m=model.fromRole({name:'合成 Lina',tracker:{definition:tracker}}),p=project.create(m);
 const t=project.begin(p,'j','r','tracker',hash('合成'));
 function falseCheck(){return false;} function thenable(){return Promise.resolve(true);}
 for(const verifier of [undefined,falseCheck,thenable,async function asynchronous(){return true;}]) {
   const before=JSON.stringify(p);assert.throws(()=>project.commit(p,t,result.value,result.usage,verifier));assert.equal(JSON.stringify(p),before);
 }
 function checkTracker(v){return v.fields.length===1 && v.fields[0].key==='hp';}
 const version=project.propose(p,p.activeRevision,m,{audit:[tracker],exportPlan:tracker});
 for(const k of ['apiKey','api_key','secret','token','settings','provider','profiles']) {
   const bad={fields:[{key:'hp',[k]:'SYNTHETIC-CREDENTIAL-SENTINEL'}]};
   await assert.rejects(gateway.run({...args,input:bad}));assert.throws(()=>project.commit(p,t,bad,[],checkTracker));
   assert.throws(()=>project.propose(p,version,m,{exportPlan:bad}));
   const out=host({tasks:{tracker:task},collect:usageStub,request:async()=>({text:JSON.stringify(bad)})});
   assert.equal((await out.gateway.run(args)).status,'invalid-output');
 }
 assert.ok(project.commit(p,t,result.value,result.usage,checkTracker));assert.equal(calls,1);
 let file;await project.save(p,{write:async s=>{file=s;}});assert.deepEqual((await project.open(file)).nodes[0].output,tracker);
});
test('gateway reports spent repair budget and settles each attempt exactly once',async()=>{
 const spec=sampleTask(),input={name:'合成 Lina'},args={task:'s',route:'chosen',input,repair:true};
 for(const [packet,repair,budget,status] of [
   [{text:'bad'},true,Buffer.byteLength(spec.instruction+JSON.stringify(input)),'repair-capacity'],
   [{text:'bad'},false,2048,'invalid-json'],[{finishReason:'length'},true,2048,'incomplete'],
   [{finishReason:'content_filter'},true,2048,'refused'],[{text:'x'.repeat(513)},true,2048,'incomplete']]) {
   let sent=0;const h=host({tasks:{s:{...spec,inputBytes:budget}},collect:usageStub,request:async(_,opts)=>{
     sent++;opts.onUsage({prompt_tokens:2},{cost:0.03});opts.onUsage({completion_tokens:3});
     return {...packet,usage:{prompt_tokens:2,completion_tokens:3}};
   }});
   const result=await h.gateway.run({...args,repair});assert.equal(result.status,status);assert.equal(sent,1);
   assert.equal(result.usage[0].cost,0.03);assert.equal(result.usage[0].completion_tokens,3);assert.equal(result.total.request_count,1);
 }
});
test('memory capacity, deliberate recovery and cross-realm source byte views',async()=>{
 const h=host({projectBytes:12}),p=h.project.create(h.model.fromRole({name:'合成 Lina'}));
 await assert.rejects(h.project.save(p),/容量超限/);
 const {model,project}=host({projectBytes:24000});const normal=project.create(model.fromRole({name:'合成 Lina'}));
 const id=project.addSource(normal,{name:'synthetic',text:'L'.repeat(24000)});
 const mem=await project.save(normal,{}, {includeSources:[id]});assert.deepEqual(mem.omitted,[{id,reason:'capacity'}]);
 const bytes=require('node:vm').runInNewContext('new Uint8Array(24000).fill(76)');
 assert.ok(project.matchSource(normal,id,bytes));
 for(const mode of ['download','memory']) {
   await assert.rejects(project.save(normal,{write:async()=>{const e=Error('private detail');e.code='ENOSPC';throw e;}}),e=>e.code==='storage-full'&&!e.message.includes('private detail'));
   assert.ok(project.status(normal).paused);
   await assert.rejects(project.resumeStorage(normal,'download',{download:async()=>{throw Error();}}));assert.ok(project.status(normal).paused);
   const receipt=await project.resumeStorage(normal,mode,{download:async()=>{}});
   assert.equal(receipt.status,mode==='download'?'download-requested':'memory');assert.equal(receipt.paused,false);
   assert.equal(normal.persistedSeq,0);
 }
});
test('independent host uses receiver-bound services; unavailable client routes start zero requests',async()=>{
 const factory=new Function(sources.slice(1).map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n')+'\nreturn WorkshopHost;')();
 const fields={fields:[{id:'F01',path:'name'}],localFields:[],entries(){return this.fields.map(f=>({...f,parts:[f.path]}));},
   read(o,p){for(const k of p){if(!o||!Object.hasOwn(o,k))return {present:false};o=o[k];}return {present:true,value:o};},
   snapshot(o){return o;},originals(){return {};},stable:v=>JSON.stringify(v)};
 const services={fields,now:()=> 'synthetic-time',id:()=> 'lina-'+(++serial),hash,tasks:{s:sampleTask()},collect:usageStub,
   request:async()=>({text:'{"fields":[]}'} )};
 const h=factory.create(services),m=h.model.fromRole({name:'合成 Lina'}),p=h.project.create(m);
 let saved;await h.project.save(p,{write:async x=>{saved=x;}});assert.equal((await h.project.open(saved)).versions[0].model.schemaVersion,1);
 const task={task:'s',route:'chosen',input:{name:'合成 Lina'}};assert.equal((await h.gateway.run(task)).status,'done');
 for(const resolveRoute of [()=>{throw Error('SYNTHETIC-CREDENTIAL-SENTINEL');},()=>({profile:{},key:'   '}),()=>({profile:{},key:''})]) {
   let sent=0;const client=factory.forClient({...services,usage:{collect:usageStub},resolveRoute,api:{request(){sent++;}}});
   const res=await client.gateway.run(task);assert.equal(res.status,'route-unavailable');assert.equal(res.total.request_count,0);
   assert.equal(sent,0);assert.ok(!JSON.stringify(res).includes('SYNTHETIC-CREDENTIAL-SENTINEL'));
 }
});

