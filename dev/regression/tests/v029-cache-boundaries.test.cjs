/* Delivered companion/default-RP assembly -> boundary callback -> API adapter.
 * Synthetic Lina fixtures, deterministic application harness, no paid requests. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createEnv,HTML_PATH,normalized}=require('./app-harness.cjs');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-v029-boundaries-')),file=path.join(tmp,'index.html');
const bridge=`
globalThis.BoundaryTest029={
 async companion(){
  currentCharacter.mode='companion';currentCharacter.tavern={companionMacros:false,companionRegex:false};
  currentChat.companion={language:'zh',tail:[
   {id:'import-u',role:'user',content:'合成导入的灯塔问题。'},
   {id:'import-a',role:'assistant',content:'合成导入的 Lina 回答。'}
  ],relationship:'合成关系',recent:'合成参考',met:'',anniversaries:[]};
  currentChat.memory=freshMemory();
  const archive=emptyCompanionArchive();archive.settings.ownLife='unset';
  await db.setMeta('companion:'+currentCharacter.id,archive);companionReferences.set(currentChat,await getCompanionArchive(currentCharacter.id));
 },
 ordinary(){currentCharacter.mode='rp';currentCharacter.tavern={macros:false,regex:false,worldMode:'librarian',depthEnabled:false};delete currentChat.companion;},
 assemble:options=>companionRequestMessages(currentChat,{showLore:false,...options}),
 options:messages=>({profile:{id:'openrouter',model:'anthropic/claude-sonnet-4.6'},settings:{...state.settings,streaming:false},messages,sessionId:currentChat.id,kind:'chat',key:'synthetic-boundary-test-key'}),
 stored:()=>db.getMeta('companion:'+currentCharacter.id)
};
`;
fs.writeFileSync(file,fs.readFileSync(HTML_PATH,'utf8').replace('\nstart();',bridge+'\nstart();'));
const row=(id,role)=>({id,role,content:'Synthetic Lina '+id,createdAt:'2026-12-04T12:00:00Z'});
const marks=messages=>messages.flatMap((m,i)=>Array.isArray(m.content)&&m.content.some(p=>p?.cache_control)?[i]:[]);
const plain=messages=>messages.map(m=>({...m,content:Array.isArray(m.content)?m.content.map(p=>p.text||'').join(''):m.content}));
const tests=[];function test(name,fn){tests.push({name,fn});}
async function setup(){
 const env=await createEnv({htmlPath:file,trackerEnabled:false});env.context.AbortSignal=AbortSignal;
 const c=env.api.chat;c.messages=[row('discard-u','user'),row('discard-a','assistant'),row('u1','user'),row('a1','assistant'),row('u2','user'),row('a2','assistant'),row('u3','user')];c.contextWindow={startId:'u1'};
 return env;
}
test('companion boundaries bind imported tail and trimmed context IDs, retaining permanent and history checkpoints',async()=>{
 const e=await setup(),api=e.context.BoundaryTest029;await api.companion();
 const messages=await api.assemble({preview:false}),descriptor=e.context.cacheBoundariesV029(messages),before=JSON.stringify(messages);
 assert.deepEqual(normalized(descriptor.historyMessageIds.map(r=>r.id)),['import-u','import-a','u1','a1','u2','a2','u3']);
 assert.equal(descriptor.epoch,'u1');assert.equal(descriptor.sceneEnd,null);
 const index=id=>descriptor.historyMessageIds.find(r=>r.id===id).index;
 assert.equal(descriptor.historyStart,index('import-u'));assert.equal(descriptor.historyEnd,index('u3')+1);
 await e.api.API.request(api.options(messages));const first=e.calls.at(-1).payload.messages;
 assert.deepEqual(marks(first),[descriptor.permanentEnd-1,index('a1'),index('a2')]);
 assert.deepEqual(normalized(plain(first)),normalized(messages));assert.equal(JSON.stringify(messages),before);
 e.api.chat.messages.push(row('a3','assistant'),row('u4','user'));
 const grown=await api.assemble({preview:false}),next=e.context.cacheBoundariesV029(grown);await e.api.API.request(api.options(grown));
 const second=e.calls.at(-1).payload.messages,newIndex=id=>next.historyMessageIds.find(r=>r.id===id).index;
 assert.deepEqual(marks(second),[next.permanentEnd-1,newIndex('a1'),newIndex('a3')]);
 assert.equal(JSON.stringify(first[index('a1')]),JSON.stringify(second[newIndex('a1')]),'older-history checkpoint remains on the same content');
});
test('assembled companion messages send a long A prefix before the short history boundary',async()=>{
 const e=await setup(),api=e.context.BoundaryTest029;await api.companion();
 const messages=await api.assemble({preview:false}),descriptor=e.context.cacheBoundariesV029(messages);
 const o=api.options(messages);o.profile.model='openai/gpt-5.6-sol';
 o.settings.openRouterCache={gpt:true,gptLong:true};
 await e.api.API.request(o);
 const request=e.calls.at(-1).payload;
 assert.equal(request.prompt_cache_options.mode,'explicit');
 const marks=request.messages.flatMap((m,i)=>Array.isArray(m.content)?m.content.filter(p=>p.prompt_cache_breakpoint).map(p=>({i,ttl:p.prompt_cache_breakpoint.ttl})):[]);
 assert.equal(marks.length,2);assert.equal(marks[0].ttl,'12h');
 assert.equal(descriptor.blockIds.filter(b=>b.index<=marks[0].i).every(b=>b.layer==='A'),true);
 assert.ok(marks[1].i<descriptor.historyMessageIds.at(-1).index);
});
test('companion preview is read-only and cannot choose the later actual-request history pin',async()=>{
 const e=await setup(),api=e.context.BoundaryTest029;await api.companion();
 const full=e.api.chat.messages;e.api.chat.messages=full.slice(0,5);
 const before=JSON.stringify(e.api.chat),stored=normalized(await api.stored());
 const preview=await api.assemble({preview:true});e.api.API.buildRequest(api.options(preview));
 assert.equal(JSON.stringify(e.api.chat),before);assert.deepEqual(normalized(await api.stored()),stored);assert.equal(e.calls.length,0);
 e.api.chat.messages=full;const actual=await api.assemble({preview:false}),b=e.context.cacheBoundariesV029(actual);await e.api.API.request(api.options(actual));
 const i=id=>b.historyMessageIds.find(row=>row.id===id).index;
 assert.deepEqual(marks(e.calls.at(-1).payload.messages),[b.permanentEnd-1,i('a1'),i('a2')]);
});
test('ordinary RP without a tavern assembly returns no descriptor and receives generic history checkpoints',async()=>{
 const e=await setup(),api=e.context.BoundaryTest029;api.ordinary();
 const messages=await api.assemble({preview:false}),raw=JSON.stringify(messages);
 assert.equal(e.context.cacheBoundariesV029(messages),null);
 const firstHistory=messages.findIndex(m=>m.role!=='system'),a1=messages.findIndex(m=>m.content==='Synthetic Lina a1'),a2=messages.findIndex(m=>m.content==='Synthetic Lina a2');
 await e.api.API.request(api.options(messages));
 assert.deepEqual(marks(e.calls.at(-1).payload.messages),[firstHistory-1,a1,a2]);assert.equal(JSON.stringify(messages),raw);
});
(async()=>{for(const t of tests){await t.fn();console.log('PASS',t.name);}console.log(JSON.stringify({suite:'v029-cache-boundaries',passed:tests.length,failed:0}));})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
