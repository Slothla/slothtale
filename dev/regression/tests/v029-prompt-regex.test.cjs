'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Worker:Thread}=require('node:worker_threads');
// Isolated native RegExp execution in real Node threads. These checks are not
// labeled as Chromium evidence; browser_v029_prompt_regex covers real Workers.
let workerStarts=0;
class NodeRegexWorker{
 constructor(url){workerStarts++;this.dead=false;this.ready=fetch(url).then(r=>r.text()).then(code=>{if(this.dead)return;this.thread=new Thread(`const {parentPort}=require('node:worker_threads');global.self={postMessage:value=>parentPort.postMessage(value)};parentPort.on('message',value=>self.onmessage({data:value}));\n${code}`,{eval:true});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.(error));});}
 postMessage(data){this.ready.then(()=>this.thread?.postMessage(data));}
 terminate(){this.dead=true;this.thread?.terminate();}
}
global.Worker=NodeRegexWorker;
const R=require('../../tavern-regex-v029.js'),old=require('../../tavern-regex-v028.js');
const rule=(findRegex,replaceString='',extra={})=>({id:'synthetic-'+findRegex,scriptName:'Lina 合成提示词清理',findRegex,replaceString,placement:[2],promptOnly:true,...extra});
const ctx=rows=>({mode:'prompt',placement:2,depth:3,messageId:'synthetic-m',characterScripts:rows});
const tests=[];function test(name,fn){tests.push({name,fn});}
const norm=x=>JSON.parse(JSON.stringify(x));

test('fixed-tag lazy cleanup admits a bounded 64k message rejected by old estimate',async()=>{
 const raw='Lina 正文 <UpdateVariable>'+'x'.repeat(64000)+'</UpdateVariable> 后文';
 const rules=[rule('/<UpdateVariable>[\\s\\S]*?<\\/UpdateVariable>/g')];
 assert.equal(old.apply(raw,ctx(rules)).diagnostics[0].code,'work_limit');
 const starts=workerStarts,result=await R.applyPrompt(raw,ctx(rules));
 assert.equal(result.text,'Lina 正文  后文');assert.deepEqual(result.diagnostics,[]);assert.equal(workerStarts,starts);
});
test('entire global and character chain restarts in order when Worker execution is needed',async()=>{
 const raw='Lina <UpdateVariable>old=1;</UpdateVariable> TOKEN';
 const global=[rule('/(?<!x)<UpdateVariable>[\\s\\S]*?<\\/UpdateVariable>/g','MARK')];
 const local=[rule('/MARK TOKEN/g','clean'),rule('/clean/g','done')];
 assert.equal(R.apply(raw,{...ctx(local),globalScripts:global}).text,raw);
 const starts=workerStarts,result=await R.applyPrompt(raw,{...ctx(local),globalScripts:global});
 assert.equal(result.text,'Lina done');assert.deepEqual(result.applied.map(x=>x.id),[...global,...local].map(x=>x.id));
 assert.equal(result.diagnostics.length,0);assert.equal(workerStarts-starts,3);
});
test('Worker capture substitution, literal dollar syntax, macro and trim order are retained',async()=>{
 const rules=[rule('/(?<!x)(apple)/g','{{char}}:$1:$0:$$:$&',{trimStrings:['{{trim}}']})];
 const result=await R.applyPrompt('apple',{...ctx(rules),expandMacros:t=>t.replaceAll('{{char}}','Lina').replaceAll('{{trim}}','le')});
 assert.equal(result.text,'Lina:app:app:$$:$&');assert.equal(result.diagnostics.length,0);
});
test('catastrophic rule times out off the host thread; the next rule still executes',async()=>{
 const raw='a'.repeat(40000)+'!',task=R.applyPrompt(raw,{...ctx([rule('/^(a+)+$/','never'),rule('/!$/',' END')]),timeout:10});
 let hostRan=false;await new Promise(resolve=>setTimeout(()=>{hostRan=true;resolve();},5));
 const result=await task;assert.equal(hostRan,true);assert.equal(result.text,'a'.repeat(40000)+' END');
 assert.equal(result.diagnostics.length,1);assert.equal(result.diagnostics[0].code,'timeout');assert.match(result.diagnostics[0].message,/50ms/);
});
test('Worker unavailable is explicit and never runs a rejected pattern on the host',async()=>{
 const saved=global.Worker;delete global.Worker;
 try{const result=await R.applyPrompt('Lina',{...ctx([rule('/(?<!x)Lina/','wrong'),rule('/Lina/','kept')])});
  assert.equal(result.text,'kept');assert.equal(result.diagnostics[0].code,'worker_unavailable');assert.doesNotMatch(result.diagnostics[0].message,/预计回溯/);
 }finally{global.Worker=saved;}
});
test('narrow lazy-envelope estimate does not exempt ambiguous groups, alternation or many openings',()=>{
 for(const source of ['/(a+)+<X>[\\s\\S]*?<\\/X>/','/<X>[\\s\\S]*?<\\/X>|(a+)+$/','/<X>[\\s\\S]*?[\\s\\S]*?<\\/X>/']){
  assert.equal(R.fixedLazyEnvelope(R.parsePattern(source)),null);assert.ok(R.syncGuard(R.parsePattern(source),30000,'a'.repeat(30000)+'!'));
 }
 const pattern=R.parsePattern('/<X>[\\s\\S]*?<\\/X>/g'),raw='<X>'.repeat(20000);
 assert.ok(R.fixedLazyWorkEstimate(pattern,raw)>R.LIMITS.syncWork);assert.equal(R.syncGuard(pattern,raw.length,raw).error,'work_limit');
 assert.deepEqual(R.fixedLazyEnvelope(R.parsePattern('/<X>([\\s\\S]*?)<\\/X>/g')),{prefix:'<X>',suffix:'</X>'});
});
test('ordinary prompt rules are byte equivalent to baseline and no applicable rules allocate no Worker',async()=>{
 for(const [text,pattern] of [['Lina Hart','/Lina/g'],['HP=100','/^HP=(\\d+)$/'],['abc','/z/'],['Lina','/(?:Lina)? Hart/']]){
  const context=ctx([rule(pattern,'same')]);assert.equal(JSON.stringify(await R.applyPrompt(text,context)),JSON.stringify(old.apply(text,context)));
 }
 const starts=workerStarts;assert.deepEqual(await R.applyPrompt('unchanged',ctx([rule('/(x+)+/','',{promptOnly:false,markdownOnly:true})])),{text:'unchanged',applied:[],diagnostics:[]});assert.equal(workerStarts,starts);
});
function runtimeEnv({rules=[rule('/(?<!x)<UpdateVariable>[\\s\\S]*?<\\/UpdateVariable>/g')],apply=R.applyPrompt}={}){
 const character={id:'synthetic-lina'},chat={id:'synthetic-chat',messages:[{id:'m1',role:'assistant',content:'Lina <UpdateVariable>old</UpdateVariable> stays'}],contextWindow:{startId:null}},calls=[];
 const context=vm.createContext({console,Map,Set,currentCharacter:character,TavernRegexV025:{...R,applyPrompt:apply},ContextWindow:{tail:chat=>chat.messages},
  tavernRegexAllowedV025:()=>true,tavernScriptsV025:()=>({globalScripts:[],characterScripts:rules}),
  tavernRegexContextV025:(chat,m,mode,depth)=>({...ctx(rules),mode,depth,messageId:m.id,expandMacros:t=>t}),
  autoUser:()=>false,contextText:t=>t,macroText:t=>t,AUTO_PLAYER_PROMPT:'auto',
  appError:(message,code)=>Object.assign(Error(message),{code}),
  tavernDiagnosticsV025:(chat,items)=>{if(items.length)(chat.tavernDiagnostics??=[]).push(...items);},
  companionRequestMessages:async chat=>{calls.push(norm(chat.tavernPromptCache));return Object.values(chat.tavernPromptCache.rows).map(row=>row.text);}
 });
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../../prompt-regex-v029.js'),'utf8'),context);
 return {context,chat,character,calls,rules};
}
test('actual-request wrapper awaits cleanup; original text remains untouched and results are reused',async()=>{
 const env=runtimeEnv(),raw=env.chat.messages[0].content,starts=workerStarts;
 const result=await env.context.companionRequestMessages(env.chat);assert.deepEqual(norm(result),['Lina  stays']);
 assert.equal(env.calls.length,1);assert.equal(env.chat.messages[0].content,raw);assert.equal(workerStarts-starts,1);
 await env.context.companionRequestMessages(env.chat);assert.equal(workerStarts-starts,1);
});
test('legacy skipped cache is refreshed once and stale estimate-only diagnostics are cleared',async()=>{
 const env=runtimeEnv(),raw=env.chat.messages[0].content;
 env.chat.tavernPromptCache={epoch:'m1',signature:JSON.stringify({globalScripts:[],characterScripts:env.rules}),rows:{m1:{raw,depth:0,text:raw}}};
 env.chat.tavernDiagnostics=[{module:'regex',mode:'prompt',messageId:'m1',id:env.rules[0].id,code:'work_limit',message:'old estimate skip'}];
 await env.context.companionRequestMessages(env.chat);assert.equal(env.chat.tavernPromptCache.rows.m1.text,'Lina  stays');assert.equal(env.chat.tavernDiagnostics.length,0);
});
test('prompt depth freezes on append and is refreshed only at context-window trim',async()=>{
 const rules=[rule('/Lina/','changed',{minDepth:1})],env=runtimeEnv({rules});
 await env.context.companionRequestMessages(env.chat);assert.equal(env.chat.tavernPromptCache.rows.m1.depth,0);assert.match(env.chat.tavernPromptCache.rows.m1.text,/Lina/);
 env.chat.messages.push({id:'m2',role:'user',content:'hi'});
 await env.context.companionRequestMessages(env.chat);assert.equal(env.chat.tavernPromptCache.rows.m1.depth,0);assert.match(env.chat.tavernPromptCache.rows.m1.text,/Lina/);
 env.chat.contextWindow.startId='trim-epoch';await env.context.companionRequestMessages(env.chat);
 assert.equal(env.chat.tavernPromptCache.rows.m1.depth,1);assert.match(env.chat.tavernPromptCache.rows.m1.text,/changed/);
});
test('stale async preparation cannot commit or send after the user edits a message',async()=>{
 let complete;const env=runtimeEnv({apply:()=>new Promise(resolve=>complete=resolve)});
 const pending=env.context.companionRequestMessages(env.chat);env.chat.messages[0].content='edited';complete({text:'stale',diagnostics:[],applied:[]});
 await assert.rejects(pending,{code:'PROMPT_CHANGED'});assert.equal(env.calls.length,0);assert.equal(env.chat.tavernPromptCache,undefined);
});
test('shipped application sends cleaned history while IndexedDB keeps original message text',async()=>{
 const {createEnv}=require('./app-harness.cjs');const env=await createEnv({trackerEnabled:false});env.context.Worker=NodeRegexWorker;
 const character=env.api.character;character.tavern={regex:true};character.cardV2.data.extensions={regex_scripts:[rule('/(?<!x)<UpdateVariable>[\\s\\S]*?<\\/UpdateVariable>/g')]};
 const oldMessage=env.api.chat.messages[0];oldMessage.content='Lina SYNTHETIC_KEEP <UpdateVariable>SYNTHETIC_OLD_UPDATE</UpdateVariable> END';
 await env.send('synthetic continue');assert.equal(env.errors.length,0,JSON.stringify(env.errors));
 const sent=env.calls.findLast(row=>row.kind==='chat');assert.ok(sent,'A real adapter-built request must be captured');
 assert.ok(sent.payload.messages.some(m=>m.role==='assistant'&&m.content==='Lina SYNTHETIC_KEEP  END'));
 assert.doesNotMatch(JSON.stringify(sent.payload.messages),/SYNTHETIC_OLD_UPDATE/);
 const stored=await env.api.store.getChat(env.api.chat.id);assert.match(stored.messages[0].content,/SYNTHETIC_OLD_UPDATE/);
 assert.ok(!stored.tavernDiagnostics?.some(d=>d.mode==='prompt'&&['unsafe_pattern','work_limit'].includes(d.code)));
});
(async()=>{for(const t of tests){await t.fn();console.log('PASS',t.name);}console.log(JSON.stringify({suite:'v029-prompt-regex',passed:tests.length,failed:0}));})().catch(error=>{console.error(error);process.exitCode=1;});
