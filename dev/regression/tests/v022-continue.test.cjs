const {atLeast}=require('../../test-version.cjs');
/* v0.22 C: exercise the shipped continuation initializer with synthetic data. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(process.env.MIZUKI_HTML||path.join(__dirname,'../../../release/index.html'),'utf8');
const extract=(a,b)=>{const start=html.indexOf(a),end=html.indexOf(b,start);assert.ok(start>=0&&end>start);return html.slice(start,end)};
const archive={relationship:{text:'Lina 与伙伴的原有关系'},days:{},settings:{}};
const ctx=vm.createContext({console,structuredClone,clone:structuredClone,Math,Date,
 currentChat:null,currentCharacter:{id:'lina',companionSettings:{tailRounds:2}},characters:[],
 idle:()=>true,isDraft:c=>!!c.draft,flushEdits:async()=>{},getCompanionArchive:async()=>archive,
 companionLanguage:()=> 'zh',companionRecent:async()=> '',companionPersonaVoice:async(_,x)=>x,
 attachmentEvidence:m=>m.content,companionChatKind:c=>c.companion?.kind||'companion',
 persistChat:async()=>{},renderAll:()=>{},wsChatTitle:()=>{},showToast:()=>{}});
const run=s=>vm.runInContext(s,ctx);
if(atLeast(html,'v0.23.0'))run(extract('function tailPreviewMedia(', 'function renderContinuationTail('));
run(extract('function tailMessages(', '\nfunction importChunks('));
run(extract('function companionObsoleteFacts(', '\nfunction foreignGroups('));
run(extract('function companionRounds(', '\nfunction markCompanionMessage('));
run(fs.readFileSync(path.join(__dirname,'../../continue-v022.js'),'utf8'));
run(`globalThis.createChat=async({previous})=>{
 const next={id:'next-'+Math.random(),characterId:currentCharacter.id,messages:[]};
 await initializeCompanionChat(next,currentCharacter,previous);currentChat=next;
};`);
let passed=0;
async function test(name,fn){await fn();passed++;console.log('PASS '+name)}
(async()=>{
 await test('Tail uses existing v0171 round-boundary rule; source remains byte-identical',async()=>{
  run(`globalThis.source={id:'source',characterId:'lina',title:'Lina 灯塔日志',companion:{kind:'work',tail:[{role:'user',content:'更早参考'}]},messages:Array.from({length:12},(_,i)=>({id:'m'+i,role:i%2?'assistant':'user',content:'Lina '+i,createdAt:'2026-12-02T12:00:00Z'}))};globalThis.before=JSON.stringify(source);currentChat=source`);
  await run("continueCompanionFrom('m7')");
  assert.equal(run('JSON.stringify(source)===before'),true);
  assert.deepEqual(JSON.parse(run('JSON.stringify(currentChat.companion.tail.map(m=>m.content))')),['Lina 4','Lina 5','Lina 6','Lina 7']);
  assert.equal(run('currentChat.characterId'),'lina');assert.equal(run('currentChat.companion.kind'),'work');
  assert.equal(run('currentChat.title'),'从〈Lina 灯塔日志〉接着聊');assert.equal(run('currentChat.titleSet'),true);
  assert.equal(run('currentChat.messages.length'),0);assert.equal(run('currentChat.forkedFrom'),undefined);
  assert.equal(run('currentChat.companion.relationship'),archive.relationship.text);
 });
 await test('A user-message cut cannot contain subsequent replies',async()=>{
  run('currentChat=source');await run("continueCompanionFrom('m0')");
  assert.deepEqual(JSON.parse(run('JSON.stringify(currentChat.companion.tail.map(m=>m.content))')),['更早参考','Lina 0']);
 });
 await test('RP and missing message calls are no-ops',async()=>{
  run("currentChat={id:'rp',messages:[{id:'m0'}]}");await run("continueCompanionFrom('m0')");assert.equal(run('currentChat.id'),'rp');
  run('currentChat=source');await run("continueCompanionFrom('missing')");assert.equal(run('currentChat.id'),'source');
 });
 console.log(JSON.stringify({passed,failed:0}));
})().catch(error=>{console.error(error);process.exit(1)});
