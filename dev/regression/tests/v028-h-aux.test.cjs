'use strict';
// Actual delivered app send/generate/API/MVU lifecycle, deterministic mock HTTP.
// This is Node integration evidence, not a Chromium claim.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
process.env.MIZUKI_HTML ||= path.resolve(__dirname,'../../../release/index.html');
const {createEnv}=require('./app-harness.cjs');
const original=fs.readFileSync(process.env.MIZUKI_HTML,'utf8'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-h028-aux-'));
let html=original.replace('const CARD=JSON.parse',"globalThis.addEventListener??=()=>{};globalThis.removeEventListener??=()=>{};document.addEventListener??=()=>{};document.removeEventListener??=()=>{};\nconst CARD=JSON.parse");
html=html.replace('\nstart();',`\nglobalThis.H028Test={cancel:()=>activeRequest?.abort(),mvuWorldEntryPurposeV028,mvuWorldEntriesForRequestV028,mvuWorldPreviousV028,mvuRequestCharacterV028,mvuAuxMessagesV028,retryMvuAuxV028,mvuReplayAfterHistoryV026,tavernWorldTurnsV025,tavernAssemblyV025};\nstart();`);
const file=path.join(tmp,'index.html');fs.writeFileSync(file,html);const json=v=>JSON.parse(JSON.stringify(v));
function entries(){return [
 {id:1,name:'[InitVar] synthetic Lina',content:'{"hp":100,"day":1}',enabled:false,constant:true},
 {id:2,name:'[mvu_plot] primary',title:'[mvu_plot] primary',content:'PLOT_ONLY_SENTINEL',enabled:true,constant:true,worldBook:true},
 {id:3,name:'[mvu_update] vars',title:'[mvu_update] vars',content:'UPDATE_ONLY_SENTINEL',enabled:true,constant:true,worldBook:true},
 {id:4,name:'ordinary',title:'ordinary',content:'ORDINARY_SENTINEL',enabled:true,constant:true,worldBook:true}];}
async function setup({enabled=true,worldMode='tavern',history=2,lore=false}={}){
 const env=await createEnv({trackerEnabled:false,htmlPath:file}),c=env.api.character;c.cardV2.data.character_book={entries:entries()};c.cardV2.data.first_mes='Lina waits in the synthetic harbour.';c.lore=lore?entries().filter(e=>e.id!==1):[];
 c.tavern={mvu:true,mvuAuxUpdateV028:enabled,mvuAuxHistoryV028:history,worldMode};c.referenceSettings={...c.referenceSettings,mode:'keyword'};await env.api.store.putCharacter(c);await env.api.createChat();return env;
}
const text=packet=>JSON.stringify(packet.payload.messages),aux=env=>env.calls.filter(c=>c.payload.messages[0]?.content?.startsWith('MIZUKI-MVU-UPDATE'));
const tests=[];function test(name,fn){tests.push({name,fn});}
test('closed toggle retains a single primary request with both entry classes',async()=>{
 const env=await setup({enabled:false});env.chatResponses.push({text:'Lina speaks. <UpdateVariable>_.set("hp",90);</UpdateVariable>'});await env.send('Advance');assert.deepEqual(env.errors,[]);assert.equal(env.calls.length,1);assert.match(text(env.calls[0]),/PLOT_ONLY_SENTINEL/);assert.match(text(env.calls[0]),/UPDATE_ONLY_SENTINEL/);assert.equal(env.api.chat.tavernVariables.stat_data.hp,90);
});
test('enabled path sends two real request bodies with disjoint rules and separate usage',async()=>{
 const env=await setup();env.chatResponses.push({text:'Lina speaks.'},{text:'<UpdateVariable>_.set("hp",80);</UpdateVariable>'});await env.send('Advance');assert.deepEqual(env.errors,[]);assert.equal(env.calls.length,2);assert.match(text(env.calls[0]),/PLOT_ONLY_SENTINEL/);assert.match(text(env.calls[0]),/ORDINARY_SENTINEL/);assert.doesNotMatch(text(env.calls[0]),/UPDATE_ONLY_SENTINEL/);assert.match(text(aux(env)[0]),/UPDATE_ONLY_SENTINEL/);assert.doesNotMatch(text(aux(env)[0]),/PLOT_ONLY_SENTINEL|ORDINARY_SENTINEL/);
 const latest=env.lastReply();assert.equal(latest.content,'Lina speaks.');assert.equal(latest.mvuAuxV028.status,'done');assert.equal(latest.mvuAuxV028.attempts,1);assert.equal(latest.usageRequests.filter(r=>r.kind==='mvu-update').length,1);assert.equal(latest.tavernVariableSnapshot.stat_data.hp,80);assert.equal(latest.tavernVariableSnapshot.delta_data.hp,'100->80 ');const body=JSON.parse(aux(env)[0].payload.messages.at(-1).content);assert.equal(body.recent.length,2);assert.equal(body.current_reply,'Lina speaks.');
});
test('turning on after frozen constants filters previous snapshots before recursion and budget',async()=>{
 const env=await setup({enabled:false});env.chatResponses.push({text:'First story.'});await env.send('First turn');const old=env.lastReply().tavernWorldSnapshot;assert.match(JSON.stringify(old),/UPDATE_ONLY_SENTINEL/);
 env.api.character.tavern.mvuAuxUpdateV028=true;env.chatResponses.push({text:'Second story.'},{text:'<UpdateVariable>_.set("hp",85);</UpdateVariable>'});await env.send('Second turn');assert.deepEqual(env.errors,[]);assert.doesNotMatch(text(env.calls[1]),/UPDATE_ONLY_SENTINEL/);assert.match(JSON.stringify(old),/UPDATE_ONLY_SENTINEL/);assert.doesNotMatch(JSON.stringify(env.lastReply().tavernWorldSnapshot.constantRows),/UPDATE_ONLY_SENTINEL/);
});
test('librarian frozen worldBookSnapshot projection never mutates stored original',async()=>{
 const env=await setup({enabled:false,worldMode:'librarian',lore:true}),chat=env.api.chat;assert.match(JSON.stringify(chat.worldBookSnapshot),/UPDATE_ONLY_SENTINEL/);const snapshot=json(chat.worldBookSnapshot);env.api.character.tavern.mvuAuxUpdateV028=true;const messages=env.api.promptMessages(chat,{showLore:false,preview:true});assert.doesNotMatch(JSON.stringify(messages),/UPDATE_ONLY_SENTINEL/);assert.match(JSON.stringify(messages),/PLOT_ONLY_SENTINEL/);assert.deepEqual(json(chat.worldBookSnapshot),snapshot);
});
test('one automatic retry records both attempts and keeps stable auxiliary prefix',async()=>{
 const env=await setup();env.chatResponses.push({text:'Story one.'},{status:503,error:'synthetic transient'},{text:'<UpdateVariable>_.set("hp",80);</UpdateVariable>'});await env.send('One');assert.deepEqual(env.errors,[]);assert.equal(aux(env).length,2);assert.equal(env.lastReply().mvuAuxV028.attempts,2);assert.equal(env.lastReply().usageRequests.filter(r=>r.kind==='mvu-update').length,2);
 const prefix=aux(env)[0].payload.messages[0].content;assert.equal(aux(env)[1].payload.messages[0].content,prefix);env.chatResponses.push({text:'Story two.'},{text:'<UpdateVariable>_.set("hp",75);</UpdateVariable>'});await env.send('Two');assert.equal(aux(env)[2].payload.messages[0].content,prefix);assert.notEqual(aux(env)[2].payload.messages.at(-1).content,aux(env)[0].payload.messages.at(-1).content);
});
test('two failures preserve state; explicit retry commits once with cumulative usage',async()=>{
 const env=await setup(),before=json(env.api.chat.tavernVariables);env.chatResponses.push({text:'Lina saved story.'},{status:503,error:'synthetic one'},{status:503,error:'synthetic two'});await env.send('Advance');assert.deepEqual(env.errors,[]);assert.equal(env.lastReply().content,'Lina saved story.');assert.deepEqual(json(env.api.chat.tavernVariables),before);assert.equal(env.lastReply().mvuAuxV028.status,'failed');assert.equal(env.lastReply().mvuAuxV028.attempts,2);
 env.chatResponses.push({text:'<UpdateVariable>_.set("hp",88);</UpdateVariable>'});await env.context.H028Test.retryMvuAuxV028(env.lastReply());assert.equal(env.api.chat.tavernVariables.stat_data.hp,88);assert.equal(env.lastReply().mvuAuxV028.attempts,3);assert.equal(env.lastReply().usageRequests.filter(r=>r.kind==='mvu-update').length,3);const count=env.calls.length;await env.context.H028Test.retryMvuAuxV028(env.lastReply());assert.equal(env.calls.length,count);
});
test('manual retry rejects changed base state before spending a request',async()=>{
 const env=await setup();env.chatResponses.push({text:'Lina saved story.'},{status:503,error:'synthetic one'},{status:503,error:'synthetic two'});await env.send('Advance');env.api.chat.tavernVariables.stat_data.hp=50;const count=env.calls.length;await env.context.H028Test.retryMvuAuxV028(env.lastReply());assert.equal(env.calls.length,count);assert.equal(env.api.chat.tavernVariables.stat_data.hp,50);
});
test('history zero sends no past rows and entry conflicts are excluded from both phases',async()=>{
 const env=await setup({history:0});env.api.character.cardV2.data.character_book.entries.push({id:5,name:'[mvu_update] [mvu_plot] conflict',content:'CONFLICT_SENTINEL',enabled:true,constant:true},{id:6,name:'[mvu_update] disabled',content:'DISABLED_SENTINEL',enabled:false,constant:true});env.chatResponses.push({text:'Lina current reply.'},{text:'<UpdateVariable></UpdateVariable>'});await env.send('Advance');assert.deepEqual(env.errors,[]);assert.doesNotMatch(text(env.calls[0])+text(aux(env)[0]),/CONFLICT_SENTINEL|DISABLED_SENTINEL/);const body=JSON.parse(aux(env)[0].payload.messages.at(-1).content);assert.deepEqual(body.recent,[]);
});
test('stopping an auxiliary request preserves completed story and never auto-retries',async()=>{
 const env=await setup(),originalFetch=env.context.fetch;let started,auxStarts=0;const hit=new Promise(resolve=>started=resolve);
 env.context.fetch=async(url,options)=>{const body=JSON.parse(options.body);if(body.messages[0]?.content?.startsWith('MIZUKI-MVU-UPDATE')){auxStarts++;started();return new Promise((resolve,reject)=>{const stop=()=>reject(Object.assign(new Error('Stopped'),{name:'AbortError'}));if(options.signal.aborted)stop();else options.signal.addEventListener('abort',stop,{once:true});});}return originalFetch(url,options);};
 env.chatResponses.push({text:'The completed story stays.'});const send=env.send('Advance');await hit;env.context.H028Test.cancel();await send;assert.equal(auxStarts,1);assert.deepEqual(env.errors,[]);assert.equal(env.lastReply().content,'The completed story stays.');assert.equal(env.lastReply().mvuAuxV028.status,'failed');assert.equal(env.api.chat.tavernVariables.stat_data.hp,100);assert.equal(env.api.loading,false);
});
test('historical replay uses saved auxiliary output without another model request',async()=>{
 const env=await setup();env.chatResponses.push({text:'Story.'},{text:'<UpdateVariable>_.set("hp",80);</UpdateVariable>'});await env.send('Advance');const n=env.calls.length,last=env.lastReply();env.context.H028Test.mvuReplayAfterHistoryV026(env.api.chat,0);assert.equal(env.calls.length,n);assert.equal(env.api.chat.tavernVariables.stat_data.hp,80);assert.equal(last.content,'Story.');
});
(async()=>{for(const t of tests){await t.fn();console.log('PASS',t.name);}console.log('PASS',tests.length,'H5 real app/API integration tests');})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
