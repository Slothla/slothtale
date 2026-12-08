'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Worker:Thread}=require('node:worker_threads');
// Use real isolated Node threads for data-only regex Worker execution; this is
// deliberately not reported as browser/Chromium evidence.
class NodeRegexWorker{
 constructor(url){this.dead=false;this.ready=fetch(url).then(r=>r.text()).then(code=>{if(this.dead)return;this.thread=new Thread(`const {parentPort}=require('node:worker_threads');global.self={postMessage:value=>parentPort.postMessage(value)};parentPort.on('message',value=>self.onmessage({data:value}));\n${code}`,{eval:true});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.(error));});}
 postMessage(data){this.ready.then(()=>this.thread?.postMessage(data));}
 terminate(){this.dead=true;this.thread?.terminate();}
}
global.Worker=NodeRegexWorker;
const R=require('../../tavern-regex-v028.js');
const source=fs.readFileSync(path.join(__dirname,'../../tavern-regex-v025.js'),'utf8').replace("if(lastGroup)return {error:'unsafe_pattern'","if(lastGroup&&c!=='?')return {error:'unsafe_pattern'");const old={};vm.runInNewContext(source,old);const baseline=old.TavernRegexV025;
const rule=(findRegex,replaceString,extra={})=>({id:findRegex,scriptName:'synthetic Lina',findRegex,replaceString,placement:[2],markdownOnly:true,...extra});
const context=rows=>({mode:'display',placement:2,depth:0,characterScripts:rows,displayProvenance:true});
const tests=[];function test(name,fn){tests.push({name,fn});}
test('lookbehind rejected synchronously succeeds in isolated full ordered chain',async()=>{
 const raw='Lina: HP=100',rows=[rule('/(?<!x)HP=(\\d+)/g','energy=$1'),rule('/energy=(\\d+)/g','<div id="lina-status">$1</div>')],ctx=context(rows),sync=R.apply(raw,ctx);
 assert.equal(sync.text,raw);assert.equal(sync.diagnostics[0].code,'unsafe_pattern');const result=await R.applyAsync(raw,ctx);assert.equal(result.text,'Lina: <div id="lina-status">100</div>');assert.equal(result.applied.length,2);assert.deepEqual(result.regions,[[6,result.text.length]]);assert.equal(result.diagnostics.length,0);
});
test('sequential quantifier heuristic sums while nested groups multiply; Worker remains mandatory',async()=>{
 const sequential='/a*b*c*d*/',nested='/(a*)*/';assert.ok(R.displayWorkEstimate(sequential,36)<R.displayWorkEstimate(nested,36));
 const raw='aaaa bbbb cccc dddd',row=rule('/a+ b+ c+ d+/','Lina battle');assert.ok(R.syncGuard(R.parsePattern('/a*a*a*b/'),1000,'a'.repeat(1000)));const result=await R.applyAsync(raw,context([row]));assert.equal(result.text,'Lina battle');
});
test('status replacement provenance follows subsequent rewrites and never labels ordinary HTML',async()=>{
 const rows=[rule('/(?<!x)<StatusPlaceHolderImpl\\/>/g','<div>HP</div>'),rule('/HP/g','<span>100</span>')];const result=await R.applyAsync('Lina\n<StatusPlaceHolderImpl/>\n<section>ordinary</section>',context(rows));
 assert.equal(result.statusRegions.length,3);const ordinary=result.text.indexOf('<section>');assert.ok(result.statusRegions.every(([a,b])=>b<=ordinary));assert.ok(result.regions.some(([a,b])=>a<result.text.indexOf('100')&&b>result.text.indexOf('100')));
});
test('catastrophic patterns timeout without blocking host and preserve original',async()=>{
 const raw='a'.repeat(40000)+'!',start=Date.now();const task=R.applyAsync(raw,{...context([rule('/^(a+)+$/','never')]),timeout:10});let hostRan=false;await new Promise(r=>setTimeout(()=>{hostRan=true;r();},5));const result=await task;
 assert.equal(hostRan,true);assert.equal(result.text,raw);assert.ok(result.diagnostics.some(x=>x.code==='timeout'));assert.ok(Date.now()-start<3000);
});
test('Worker unavailable refuses unsupported patterns; never reruns them on main thread',async()=>{
 const saved=global.Worker;delete global.Worker;try{const result=await R.applyAsync('Lina',context([rule('/(?<!x)Lina/','wrong')]));assert.equal(result.text,'Lina');assert.equal(result.diagnostics[0].code,'unsafe_pattern');}finally{global.Worker=saved;}
});
test('prompt path is byte-equivalent to formal v0273 sync behavior',()=>{
 for(const pattern of ['/Lina/g','/(?:Lina)? Hart/','/(?<!x)Lina/','/(Lina)+/','/a*b*c*d*/','/^HP=(\\d+)$/'])for(const text of ['Lina Hart','HP=100','a'.repeat(300)+'b']){
  const ctx={mode:'prompt',placement:2,characterScripts:[rule(pattern,'same',{promptOnly:true})]};assert.equal(JSON.stringify(R.apply(text,ctx)),JSON.stringify(baseline.apply(text,ctx)),pattern);
 }
});
test('keyed cache deduplicates pending Worker work, hits completed result and discards stale updates',async()=>{
 const code=fs.readFileSync(path.join(__dirname,'../../display-runtime-v028.js'),'utf8'),head=code.slice(0,code.indexOf('function tavernRenderDisplayV028('));let resolve,starts=0,repaints=0;
 const chat={id:'chat',messages:[],tavernVariables:{x:1}},character={id:'lina',name:'Lina'},m={id:'m',role:'assistant'};
 const realm={TavernRegexV025:{apply:()=>({text:'raw',diagnostics:[{code:'unsafe_pattern'}],applied:[]}),applyAsync:()=>{starts++;return new Promise(r=>resolve=r);}},Map,Set,currentChat:chat,currentCharacter:character,state:{settings:{}},mvuEnabledV026:()=>true,tavernScriptsV025:()=>({globalScripts:[],characterScripts:[]}),tavernRegexContextV025:()=>({}),personaFor:()=>({name:'You'}),profile:()=>({model:'model'}),tavernRequestModelV025:'',tavernRenderDisplayV028:()=>repaints++};
 const c=vm.createContext(realm);vm.runInContext(head,c);c.tavernDisplayContextV028=()=>({});const target={isConnected:true};c.tavernDisplayResultV028(target,m,'raw',[],0);c.tavernDisplayResultV028(target,m,'raw',[],0);assert.equal(starts,1);resolve({text:'done',regions:[],applied:[{}],diagnostics:[]});await new Promise(r=>setTimeout(r,0));assert.equal(repaints,1);assert.equal(c.tavernDisplayResultV028(target,m,'raw',[],0).text,'done');assert.equal(starts,1);
 c.tavernDisplayResultV028(target,m,'second',[],0);chat.tavernVariables.x=2;resolve({text:'stale',regions:[],applied:[{}],diagnostics:[]});await new Promise(r=>setTimeout(r,0));assert.equal(repaints,1);
});
(async()=>{for(const t of tests){await t.fn();console.log('PASS',t.name);}console.log('PASS',tests.length,'H1 isolated display tests');})().catch(error=>{console.error(error);process.exitCode=1;});
