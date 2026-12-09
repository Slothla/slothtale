/* Exact delivered A/B/F helpers and atomic database writes. Node IDB/DOM doubles;
   browser behavior is independently covered in browser_v028_ui.py. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createEnv,HTML_PATH,normalized}=require('./app-harness.cjs');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-v028-ui-'));
const bridge=`
globalThis.UI028={guard:MizukiAppearanceGuardV028,summary:diagnosticSummaryV028,key:diagnosticKeyV028,resources:resourceDomainsV028,label:assemblyLabelV028,status:statusPanelV028,
 async write(id,source,options={}){return roleWriteV027(id,role=>{role.photoAppearance={description:'',style:'',references:[]};role.supplement='changed by '+source;},source,options);},
 async restore(before,next,explicit){return roleSave(before,next,'恢复版本','synthetic',{restoreAppearance:explicit});},
 async put(c,source,options){return db.putCharacter(c,source,options);},
 request:()=>JSON.stringify(promptMessages(currentChat,{showLore:false})),setAvatar(value){state.settings.userAvatarV028=value;currentCharacter.avatar=value;currentChat.personaOverride={enabled:true,name:'Alex',text:'I am {{user}}.',avatarV028:value};},
};
`;
const target=path.join(tmp,'ui.html');fs.writeFileSync(target,fs.readFileSync(HTML_PATH,'utf8').replace('\nstart();',bridge+'\nstart();'));
const checks=[];async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);}
(async()=>{
 const e=await createEnv({htmlPath:target,trackerEnabled:false}),api=e.context.UI028,store=e.store;
 const base=structuredClone(normalized(e.api.character));base.photoAppearance={description:'Lina synthetic appearance',style:'synthetic ink',references:[{id:'one',data:'IMAGE-SECRET-DO-NOT-LOG'},{id:'two',data:'SECOND-IMAGE'}]};base.photoReferenceStamp='2026-12-04T10:00:00.000Z#synthetic';
 const restore=async()=>{await store.putCharacter(structuredClone(base),'appearance-save');};
 await check('A every non-appearance source preserves shrinking fields, records attempted lengths and saves other fields',async()=>{
  for(const source of ['card-save','card-import','cloud-import','cloud-update','cloud-publish','private-sync','version-restore','role-merge','character-put','character-update']){
   await restore();await api.write(base.id,source);
   const saved=await store.getCharacter(base.id),rows=await store.getMeta(api.guard.key),last=rows.at(-1);
   assert.deepEqual(normalized(saved.photoAppearance),base.photoAppearance);assert.equal(saved.supplement,'changed by '+source);assert.equal(last.source,source);assert.equal(last.blocked,true);assert.equal(last.attempted.references,0);assert.equal(last.after.references,2);
   assert.ok(!JSON.stringify(rows).includes('IMAGE-SECRET'));assert.ok(!JSON.stringify(rows).includes('Lina synthetic appearance'));
  }
 });
 await check('A stale whole-object write is guarded against the latest committed role',async()=>{
  await restore();const stale=await store.getCharacter(base.id);stale.photoAppearance={description:'',style:'',references:[]};stale.photoReferenceStamp='2026-12-03T00:00:00.000Z#stale';
  await api.put(stale,'cloud-publish');const saved=await store.getCharacter(base.id);
  assert.equal(saved.photoAppearance.references.length,2);assert.equal(saved.photoReferenceStamp,base.photoReferenceStamp);assert.equal(stale.photoAppearance.references.length,2);
 });
 await check('A explicit appearance removal and consented version restore may clear; unconsented restore cannot',async()=>{
  for(const [source,options] of [['appearance-save',{}],['appearance-remove',{}],['version-restore',{restoreAppearance:true}]]){await restore();await api.write(base.id,source,options);assert.equal((await store.getCharacter(base.id)).photoAppearance.references.length,0);assert.equal((await store.getMeta(api.guard.key)).at(-1).blocked,false);}
  await restore();const before=await store.getCharacter(base.id),next=structuredClone(normalized(before));next.photoAppearance={description:'',style:'',references:[]};await api.restore(before,next,false);assert.equal((await store.getCharacter(base.id)).photoAppearance.references.length,2);
  const history=await store.getMeta('role-history:'+base.id);assert.equal(history.at(-1).card.photoAppearance.references.length,2);
 });
 await check('A ring retains exactly 200 newest successful or blocked changes',async()=>{
  for(let i=0;i<205;i++)await store.updateCharacter(base.id,role=>{role.photoAppearance.description='synthetic-'+i;},null,'appearance-save');
  const rows=await store.getMeta(api.guard.key);assert.equal(rows.length,200);assert.equal(rows.at(-1).after.descriptionLength,'synthetic-204'.length);
 });
 await check('A new role import does not overwrite identity; equal-size legitimate image replacement is kept',async()=>{
  await restore();await store.updateCharacter(base.id,role=>{role.photoAppearance.references=[{id:'replacement-a'},{id:'replacement-b'}];role.photoReferenceStamp='2026-12-04T11:00:00.000Z#replacement';},null,'private-sync');assert.equal((await store.getCharacter(base.id)).photoAppearance.references[0].id,'replacement-a');
 });
 await check('B diagnostic grouping and stable dismissal identity change only for different diagnostics',async()=>{
  const rows=[...Array.from({length:5},(_,i)=>({id:i,code:'budget',message:'未选入：'+i})),...Array.from({length:4},(_,i)=>({id:i,code:'regex_timeout',message:'正则被跳过 '+i}))];
  assert.equal(api.summary(rows),'世界书有 5 条没发送（超出预算） · 这张卡有 4 条酒馆正则这次没有执行');assert.equal(api.key(rows),api.key([...rows].reverse()));assert.equal(api.key([...rows,rows[0]]),api.key(rows));assert.notEqual(api.key(rows),api.key([...rows,{message:'新增提示'}]));
 });
 await check('F ordinary links are not resource claims; real image/script/CSS resources are',async()=>{
  const card={data:{description:'https://documentation.example.test/a [help](https://link.example.test) <a href="https://link.example.test">help</a>',first_mes:'<img src="https://image.example.test/a.png"><link href="https://css.example.test/a.css"><script src="https://js.example.test/a.js"></script>'}};
  assert.deepEqual(normalized(api.resources(card)),['https://css.example.test','https://image.example.test','https://js.example.test']);
 });
 await check('F avatar image data never enters ordinary RP prompt; assembly label shows role/text without UUID',async()=>{
  const before=api.request();api.setAvatar('data:image/png;base64,PRIVATE-AVATAR');const after=api.request();assert.equal(after,before);assert.ok(!after.includes('PRIVATE-AVATAR'));
  const chat={messages:[{id:'9bfa-long-uuid',role:'assistant',content:'Lina turns on the light.'}]};const label=api.label({id:'message:9bfa-long-uuid',layer:'C',stability:'稳定',text:'text'},chat,{name:'Lina'});assert.ok(label.includes('第 1 条 · Lina · Lina turns'));assert.ok(!label.includes('uuid'));
 });
 await check('G explicit status provenance or MVU status root qualifies; nested game badges and ordinary panels do not',async()=>{
  assert.equal(api.status({status:true,html:'<section>state</section>'},false),true);
  assert.equal(api.status({html:'<!doctype html><html><head><style>.x{color:red}</style></head><body><main class="status-panel">state</main></body></html>'},true),true);
  assert.equal(api.status({html:'<section data-mizuki-status-panel>state</section>'},true),true);
  assert.equal(api.status({html:'<div class="status-panel">state</div>'},false),false);
  assert.equal(api.status({html:'<main class="battle"><aside class="status-panel">badge</aside></main>'},true),false);
  assert.equal(api.status({html:'<main class="opening-screen"><button>Start</button></main>'},true),false);
  assert.equal(api.status({html:'<section data-mizuki-status-panel="false">ordinary</section>'},true),false);
 });
 console.log(JSON.stringify({passed:checks.length,failed:0,tests:checks,scope:'Exact delivered code with Node transport and DOM/IDB doubles, not Chromium'},null,2));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
