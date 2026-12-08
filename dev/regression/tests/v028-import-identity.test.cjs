const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
let calls=0;
const c=vm.createContext({console,DOMException,Set,Content:{stripHidden:x=>x},safe:x=>String(x||''),
 companionImportSources:job=>job.sources,companionChatKind:source=>source.companion?.kind||'companion',
 renderImportCompanionKinds(){},companionAsk:async(kind,instruction,data)=>{calls++;assert.equal(kind,'IMPORT_KIND');assert.ok(instruction.includes('work|companion|mixed'));assert.ok(data.messages.length<=24);return {kind:'work'};},
 appError:x=>Error(x),db:{setMeta:async()=>{}}});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../../import-identity-v028.js'),'utf8'),c);
(async()=>{
 for(const [source,expected] of [['gpt','ChatGPT'],['ds','DeepSeek'],['claude','Claude']])assert.equal(c.companionDefaultNameV028([{source,title:'Pretend to be Lina',models:['model-x']}]),expected);
 assert.equal(c.companionDefaultNameV028([{source:'od',cardName:'Lina',title:'Old conversation'}]),'Lina');
 assert.equal(c.companionDefaultNameV028([{source:'od',id:'od:Lina',title:'Unrelated conversation title'}]),'Lina');
 assert.equal(c.companionDefaultNameV028([{source:'od',title:'Unrelated conversation title'}]),'OD 角色');
 assert.equal(c.companionDefaultNameV028([{source:'gpt'},{source:'claude'}]),'ChatGPT / Claude');
 console.log('PASS platform-derived companion names ignore titles and model versions');
 const source={id:'s',title:'Synthetic import',companion:{},messages:Array.from({length:300},(_,i)=>({role:i%2?'user':'assistant',content:'x'.repeat(2000)}))};
 const evidence=c.importKindEvidenceV028(source);assert.ok(evidence.messages.length<=24);assert.ok(evidence.messages.reduce((n,row)=>n+row.content.length,0)<=16000);assert.equal(evidence.sampled,true);
 const job={autoClassifyV028:true,sources:[source]};await c.classifyImportKindsV028(job);assert.equal(source.companion.kind,'work');await c.classifyImportKindsV028(job);assert.equal(calls,1);
 console.log('PASS bounded neutral classifier suggestions persist and do not repeat paid calls on resume');
 c.companionAsk=async()=>({kind:'invented'});const bad={autoClassifyV028:true,sources:[{...source,id:'new',companion:{}}]};await c.classifyImportKindsV028(bad);assert.equal(bad.kindSuggestionsV028.new.status,'review');
 const abort=new AbortController();abort.abort();await assert.rejects(c.classifyImportKindsV028({autoClassifyV028:true,sources:[source]},abort.signal),error=>error.name==='AbortError');
 console.log('PASS invalid classifications require review; cancellation does not silently continue');
 const fields={importPersonaName:{value:'My assistant'},importPersonaDescription:{value:'Manually edited identity'}};
 c.$=id=>fields[id];c.companionKinds={work:'工作',companion:'陪伴',mixed:'混合'};c.voiceList=x=>x;c.reclassifyCompanionDays=()=>{};c.showCompanionImportStatus=()=>{};
 const review={querySelectorAll:()=>[{value:'Edited social voice',dataset:{originalVoice:'social source'}},{value:'Edited work voice',dataset:{originalVoice:'work source'}}],querySelector:()=>({checked:true})};
 const panel={querySelector:()=>review};const s1={id:'s1',companion:{kind:'companion'},messages:[{role:'assistant',content:'work source'}]},s2={id:'s2',companion:{kind:'companion'},messages:[{role:'assistant',content:'social source'}]};
 const editedJob={title:'Old name',sources:[s1,s2],personaDraft:{name:'Old name',description:'Original draft'},voice:[]};
 await c.setImportKindV028(panel,editedJob,s1,'work');assert.equal(editedJob.title,'My assistant');assert.equal(editedJob.personaDraft.description,'Manually edited identity');assert.deepEqual(Array.from(editedJob.voice),['Edited social voice']);assert.equal(editedJob.voiceOrigins['Edited social voice'],'social source');assert.equal(editedJob.voiceConfirmed,true);
 await c.setImportKindV028(panel,editedJob,s2,'mixed');assert.equal(editedJob.personaDraft.description,'Manually edited identity');assert.equal(editedJob.personaEditedV028,true);
 console.log('PASS changing per-source labels preserves unsaved name, manual identity and edited voice across repeated redraws');
})().catch(error=>{console.error(error);process.exitCode=1;});
