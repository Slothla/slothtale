"""C6 workspace editors, isolated Chromium and native IndexedDB. Synthetic Lina only."""

import argparse

import os

from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]

SETUP = r"""
const check=(condition,message)=>{if(!condition)throw Error(message);};
const same=(a,b)=>RoleFieldsC1.stable(a)===RoleFieldsC1.stable(b);
const failure=async(fn,pattern)=>{try{await fn();}catch(e){if(!pattern.test(e.message))throw e;return;}throw Error('expected rejection: '+pattern);};
db=await MizukiStore.open({name:'c6-synthetic-'+crypto.randomUUID()});
state.settings=normalizeSettings({...defaultSettings});
const id='c6-synthetic-lina';
const role={id,name:'Lina',displayName:'Synthetic alias',intro:'Synthetic listing',mode:'rp',
 cardV2:{data:{name:'Lina',description:'Synthetic persona',first_mes:'Synthetic greeting',extensions:{}}},
 photoAppearance:{description:'Synthetic face',style:'Ink',references:[]},
 scriptPermission:'allow',scriptControlsV026:{confirmed:true}};
await db.putCharacter(role);
currentCharacter=await db.getCharacter(id);characters=[currentCharacter];
currentChat={id:'synthetic-chat',characterId:id,title:'Synthetic',messages:[{id:'m1',role:'assistant',kind:'greeting',content:'Synthetic greeting'}],
 language:'en',memory:{},createdAt:'2026-01-01T00:00:00.000Z'};
await db.putChat(currentChat);currentChat=await db.getChat(currentChat.id);
let reloadCount=0;
reloadCharacters=async()=>{reloadCount++;characters=await db.listCharacters();};
renderCharacterSettings=()=>{};renderAll=()=>{};runUI=fn=>fn();
const D=RoleDraftC6,C=RoleCommitC6,s=D.open(currentCharacter);
const get=()=>db.getCharacter(id),history=()=>db.getMeta(roleHistoryKey(id));
"""

SAVE = r"""
const host=document.createElement('main');document.body.append(host);RoleEditorsC6.attach(host,s);
const paint=()=>{host.replaceChildren();roleEditor(host,role,s);renderRoleVoice(host,role,s);renderReferenceSettings(host,role,s);renderPhotoAppearance(host,role,s);};
const field=label=>host.querySelector('[aria-label="'+label+'"]');
const input=(el,v)=>{el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));};
paint();check(!D.dirty(s)&&!await history(),'opening wrote defaults');
const request=()=>JSON.stringify(promptMessages(currentChat,{showLore:false}));
const bytes=request(),live=currentCharacter;input(field('角色名字'),'Unsent synthetic');
check(D.dirty(s)&&currentCharacter===live&&characters[0]===live&&request()===bytes,'draft entered runtime request');
paint();check(field('角色名字').value==='Unsent synthetic','lost edit on redraw');
input(field('角色名字'),'Lina');check(!D.dirty(s),'revert should clear');
input(field('角色名字'),'Saved Lina');input(field('设定 · description'),'Synthetic edited persona');
input(field('开场白 · 1'),'Synthetic revised greeting');
input(field('语言 · 1'),'EN');input(field('版本备注（可选）'),'Synthetic note');
const button=(node,label)=>[...node.querySelectorAll('button')].find(b=>b.textContent===label);
await button(host,'添加语气样本').onclick();input(field('语气样本原文'),'Synthetic voice');
const mode=field('记忆调取');mode.value='detailed';mode.dispatchEvent(new Event('change'));
const before=await get();
const avatar=document.createElement('canvas');avatar.width=2;avatar.height=1;
const image=new File([await new Promise(r=>avatar.toBlob(r))],'synthetic.png',{type:'image/png'});
RoleEditorsC6.pickAvatar(s);await RoleEditorsC6.avatar(image);
check((await get()).avatar===undefined,'avatar persisted early');
s.authorization.add('synthetic-request');
const receipt=await C.save(s);
check(receipt.status.includes('权限尚未确认'),'pending authorization lost');
let r=await get();check(r.name==='Saved Lina'&&r.cardV2.data.name===r.name&&r.displayName==='Synthetic alias','rename/mirror');
check(r.cardV2.data.first_mes==='Synthetic revised greeting'&&r.cardV2.data.extensions.mizuki_greeting_languages[0]==='en','greetings');
check(r.voiceSamples[0]==='Synthetic voice'&&r.referenceSettings.mode==='detailed'&&Object.keys(r.referenceSettings).length===1,'voice/retrieval defaults');
check(r.avatar.startsWith('data:image/png')&&r.scriptPermission==='allow'&&r.photoReferenceStamp===before.photoReferenceStamp,'grant or unrelated stamp changed');
check((await history()).length===2&&(await history()).at(-1).note==='Synthetic note','incorrect history count/note');
D.set(s,'intro','Synthetic overlap');await db.updateCharacter(id,c=>{c.intro='Concurrent';});
await failure(()=>C.save(s),/改变/);check(D.dirty(s)&&(await get()).intro==='Concurrent','overlap overwrote');
D.close(s);const next=D.open(await get());
D.set(next,'photoAppearance.description','');
await db.updateCharacter(id,c=>{c.supplement='Concurrent sibling';});
await C.save(next);r=await get();
check(!r.photoAppearance.description&&r.photoAppearance.style==='Ink'&&r.photoReferenceStamp&&r.supplement==='Concurrent sibling','appearance/disjoint merge');
const oldStamp=r.photoReferenceStamp;D.set(next,'companionSettings.tailRounds',8);await C.save(next);r=await get();
check(r.photoReferenceStamp===oldStamp&&Object.keys(r.companionFieldStamps).join()==='tailRounds','unrelated stamp');
let resolve;const read=D.file(next,'avatar',()=>new Promise(r=>resolve=r),v=>D.set(next,'avatar',v));
await Promise.resolve();D.close(next);const fresh=D.open(r);resolve('late');await read;check(!D.dirty(fresh),'late file');
await failure(()=>D.file(fresh,'avatar',async()=>{throw Error('decode failure');},()=>{}),/decode failure/);
await failure(()=>C.save(fresh),/decode failure/);D.cancelFile(fresh,'avatar');
D.set(fresh,'cardV2.data.description','<script>/* synthetic marker */</'+'script>');
await C.save(fresh);r=await get();check(r.scriptPermission==='ask'&&!r.scriptControlsV026.confirmed,'new execution target kept old grant');
const od={version:1,header:{name:'Lina'},fields:{apd:'Synthetic',ed:'Synthetic',intro:'OD intro',scenario:'Scene',notes:''},greetings:[{text:'Hello',language:'en'}],sources:[],mapping:{}};
const other={...role,id:'synthetic-od',od,cardV2:ODImport.toV2(od,null),intro:'Independent list'};
await db.putCharacter(other);const os=D.open(other);D.set(os,'od.fields.intro','New OD intro');await C.save(os);
const odSaved=await db.getCharacter(other.id);check(odSaved.intro==='Independent list'&&odSaved.od.fields.intro==='New OD intro','OD independent fields');
const legacy=document.createElement('div');roleEditor(legacy,other);
check([...legacy.querySelectorAll('button')].filter(b=>b.textContent==='保存角色卡').length===1&&!host.textContent.includes('保存角色卡'),'duplicate form binding');
const priorN=(await db.getMeta(roleHistoryKey(other.id))).length;
input(legacy.querySelector('[aria-label="角色名字"]'),'Lina legacy');
wsRender=async()=>{};await button(legacy,'保存角色卡').onclick();
check((await db.getMeta(roleHistoryKey(other.id))).length===priorN+1,'legacy saved twice');

"""

PHOTO_REWORK = r"""
{
 const synthetic=document.createElement('canvas');synthetic.width=2;synthetic.height=2;
 const avatarData=synthetic.toDataURL('image/png');
 const file=new File([await new Promise(done=>synthetic.toBlob(done,'image/png'))],'synthetic-new.png',{type:'image/png'});
 for(const kind of ['picker','avatar','drop-unmounted']){
  const initial=clone(role);initial.id='c6-rework-'+kind;initial.avatar=avatarData;
  initial.photoAppearance.references=['first','second'].map(id=>({id,name:id+'.png',label:id,data:synthetic.toDataURL('image/jpeg'),width:2,height:2}));
  await db.putCharacter(initial);currentCharacter=await db.getCharacter(initial.id);
  const draft=D.open(currentCharacter),root=document.createElement('main');document.body.append(root);
  const rows=()=>[...root.querySelectorAll('.sent-attachment')];
  const values=()=>D.view(draft).photoAppearance.references;
  const redraw=()=>{root.replaceChildren();RoleEditorsC6.attach(root,draft);renderPhotoAppearance(root,initial,draft);};
  redraw();
  let started,release,timer;
  const arrived=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
  const nativeBitmap=window.createImageBitmap,confirmBefore=siteConfirm;
  window.createImageBitmap=async(...args)=>{started();await gate;return nativeBitmap.apply(window,args);};
  siteConfirm=async()=>true;
  try{
   if(kind==='avatar')button(root,'用头像当参考照').click();
   else{
    const transfer=new DataTransfer();transfer.items.add(file);
    if(kind==='picker'){
     const pick=root.querySelector('input[type=file]');pick.files=transfer.files;
     pick.dispatchEvent(new Event('change',{bubbles:true}));
    }else root.querySelector('[aria-label="参考照拖放区"]').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:transfer}));
   }
   await Promise.race([arrived,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(kind+' never reached decode')),5000);})]);
   const pending=draft.tasks.get('photoAppearance.references').promise;
   const stale=rows()[0].querySelector('input');
   redraw();check(rows().length===2,kind+' redraw lost baseline');
   if(kind==='drop-unmounted'){RoleEditorsC6.attach(null,null);root.replaceChildren();}
   release();await pending;
   if(kind==='drop-unmounted'){check(values().length===3,kind+' lost unmounted result');redraw();}
   const added=values()[2];
   check(rows().length===3&&added?.id&&rows()[2].textContent.includes(added.name),kind+' failed to refresh mounted view');
   input(stale,'detached');check(values()[0].label==='first',kind+' stale listener wrote');
   input(rows()[0].querySelector('input'),'  retained  ');
   await button(rows()[1],'移除参考图').onclick();
   check(same(values().map(r=>r.id),['first',added.id])&&values()[0].label==='  retained  ',kind+' lost raw label or new image');
   check(rows().length===2&&rows()[0].querySelector('input').value==='  retained  '&&rows()[1].textContent.includes(added.name),kind+' panel differs from draft');
   const stored=await db.getCharacter(initial.id);check(same(stored.photoAppearance.references,initial.photoAppearance.references),kind+' wrote early');
   await C.save(draft);
   const saved=(await db.getCharacter(initial.id)).photoAppearance.references;
   check(saved.length===2&&saved[0].label==='retained'&&saved[1].id===added.id&&saved[1].data===added.data,kind+' save lost image or label');
  }finally{clearTimeout(timer);release();window.createImageBitmap=nativeBitmap;siteConfirm=confirmBefore;D.close(draft);root.remove();}
 }
}
"""

INTRO_REWORK = r"""
{
 const od={version:1,header:{name:'Lina'},fields:{apd:'Synthetic',ed:'Synthetic',intro:'A',scenario:'Scene',notes:''},greetings:[],sources:[],mapping:{}};
 const root=document.createElement('main');document.body.append(root);
 const make=async(key,shared=false)=>{
  const r={...role,id:'synthetic-intro-'+key,od,cardV2:ODImport.toV2(od,null),intro:shared?'A':'listing'};
  await db.putCharacter(r);return D.open(await db.getCharacter(r.id));
 };
 const list=d=>{root.replaceChildren();RoleEditorsC6.supplement(root,d);return root.querySelector('textarea');};
 const card=d=>{root.replaceChildren();roleEditor(root,d.base,d);return root.querySelector('[aria-label="公开简介 Public Description（Intro）"]');};
 const stateOf=async d=>[await db.getCharacter(d.id),await db.getMeta(roleHistoryKey(d.id))];
 const d=await make('commit');input(list(d),'A');
 await C.save(d,async()=>{input(list(d),'local');return true;});
 const [record,versions]=await stateOf(d);
 check(record.intro==='A'&&record.od.fields.intro==='A'&&versions.length===2,'first intro generation');
 check(list(d).value==='local'&&card(d).value==='local'&&D.dirty(d),'later intro lost on redraw');
 input(list(d),'A');check(list(d).value==='A'&&card(d).value==='A'&&!D.dirty(d),'revert left stale intro');
 await C.save(d);check(same(await stateOf(d),[record,versions]),'revert changed native IDB role or history');
 for(const shared of [false,true]){
  const s=await make('independent-'+shared,shared);input(list(s),'local');
  await db.updateCharacter(s.id,r=>{r.od.fields.intro=shared?'split':'listing';});
  const before=await stateOf(s),latest=before[0];
  check(D.independent(s,latest).overlap.includes('intro')&&list(s).value==='local'&&D.dirty(s),'missing independent review');
  input(list(s),s.base.intro);check(!D.dirty(s)&&!D.independent(s,latest).overlap.length,'false intro conflict');
  check(list(s).value===latest.intro&&card(s).value===latest.od.fields.intro,'independent redraw disagrees');
  await C.save(s);check(!D.dirty(s)&&same(before,await stateOf(s)),'independent revert persisted');
 }
 for(const [key,editor] of [['list',list],['od',card]]){
  const s=await make('split-'+key,true);list(s);input(root.querySelectorAll('textarea')[1],'saved sibling');
  await C.save(s,async()=>{
   input(editor(s),'later');await db.updateCharacter(s.id,r=>{r.intro='peer';});return true;
  });
  const before=await stateOf(s);
  check(list(s).value===(key==='list'?'later':'peer')&&card(s).value===(key==='od'?'later':'A'),'split lost input origin');
  input(editor(s),key==='list'?'peer':'A');await C.save(s);
  check(!D.dirty(s)&&same(before,await stateOf(s)),'split revert persisted');
 }
 const collision=await make('collision');input(list(collision),'A');
 await C.save(collision,async()=>{input(card(collision),'OD candidate');input(list(collision),'listing');return true;});
 const beforeReview=await stateOf(collision);
 await failure(()=>C.save(collision),/核对/);
 list(collision);check(root.textContent.includes('listing')&&root.textContent.includes('OD candidate'),'missing candidate');
 await button(root,'恢复已保存的简介').onclick();
 check(list(collision).value==='A'&&card(collision).value==='A'&&!D.dirty(collision),'review revert failed');
 await C.save(collision);check(same(beforeReview,await stateOf(collision)),'review revert created history');
 root.remove();
}
"""

C7A = r"""
const mount=document.createElement('main');document.body.append(mount);RoleEditorsC6.attach(mount,s);
const press=(root,label)=>{const b=[...root.querySelectorAll('button')].find(x=>x.textContent===label);check(b,'missing '+label);return b.onclick();};
populateSampling();bind();roleSupplementTab(mount,s);
await $('addLore').onclick();let panel=document.querySelector('dialog[open] .lore-entry');
check(panel&&!(await get()).lore?.length,'new lore written before confirmation');
panel.querySelector('textarea').value='Synthetic lore';
await press(panel.closest('dialog'),'暂存并返回');
const row=s.pending.get('lore').value[0];check(row.id&&!row.cacheClassV029,'untouched classification became manual');
const embedded={entries:[{keys:['port'],content:'Synthetic pier',name:'Port'}]};
const source=structuredClone(currentCharacter);source.cardV2.data.character_book=embedded;
const bookHost=wsEl(mount,'div');renderWorldBookActions(bookHost,source);
const waitDialog=async title=>{for(let i=0;i<120;i++){const dlg=[...document.querySelectorAll('dialog[open]')].find(x=>x.querySelector('h3')?.textContent.includes(title));if(dlg)return dlg;await new Promise(r=>setTimeout(r,25));}throw Error('missing dialog '+title);};
for(const action of ['放弃本次修改','暂存并返回','暂存并返回']){
 const job=press(bookHost,'转换卡里保存的世界书'),dlg=await waitDialog('世界书导入预览');
 await press(dlg,action);await job;
 check((s.pending.get('worldBookImports')?.value.length||0)===(action==='暂存并返回'?1:0),'world-book cancel/dedup');
}
check(RoleEditorsC6.loreRows(s).length===2&&!((await get()).worldBookImports||[]).length,'world book leaked or duplicated');
const picker=bookHost.querySelector('input[type=file]'),upload=new File([JSON.stringify(embedded)],'Lina-book.json',{type:'application/json'});
for(let repeat=0;repeat<2;repeat++){
 const transfer=new DataTransfer();transfer.items.add(upload);picker.files=transfer.files;
 const job=picker.onchange(),dlg=await waitDialog('世界书导入预览');
 await press(dlg,'暂存并返回');await job;
}
const imports=s.pending.get('worldBookImports').value;
check(imports.length===2&&same(imports.find(x=>x.name==='Lina-book.json').original,embedded)&&imports.every(x=>Array.isArray(x.report)),'file original/report/dedup');
const editor=loreEditor(row,null,null,true);check(same(editor.readDraft(),editor.readDraft()),'unstable reader');
roleTrackerTab(mount,currentCharacter);bindV08();
$('trackerEditor').value=JSON.stringify({ourdreamTracker:1,fields:[{key:'location',label:'Location',type:'text',initial:'Lina',evidence:'character'}]});
$('trackerImportMode').value='replace';await $('applyTracker').onclick();
D.set(s,'supplement','RP combined');const snapshot=await get();
const review=async plan=>{check(plan.labels.some(x=>x.includes('新条目'))&&plan.labels.some(x=>x.includes('恢复点')),'missing summary');return false;};
await C.save(s,review);check(same(snapshot,await get())&&!await db.getMeta('beforeTrackerDefinitionChange'),'cancel wrote');
await C.save(s,async()=>true);check((await get()).lore[0].id===row.id&&(await history()).length===2,'RP combined version');
const builtin={...role,id:'synthetic-od-tracker',builtIn:true,builtInRev:BUILTIN_CARD_REV};await db.putCharacter(builtin);
const bs=D.open(await db.getCharacter(builtin.id));currentCharacter=await db.getCharacter(bs.id);currentChat=null;
D.set(bs,'od.fields.apd','Synthetic OD and tracker');D.stage(bs,'tracker',RoleEditorsC6.trackerCandidate(bs,$('trackerEditor').value,'replace',null));
const plan=C.prepare(bs),paths=plan.changes.filter(x=>x.field.id==='F08').map(x=>x.field.path);
check(paths.length&&new Set(paths).size===paths.length,'built-in F08 duplicate');
await C.save(bs,async()=>true);const materialized=await db.getCharacter(bs.id);
check(same(ODImport.fromV2(materialized.cardV2).tracker,materialized.tracker.definition),'built-in OD tracker mirror');
const companion={...role,id:'manual-lina',mode:'companion',scriptPermission:'deny',scriptControlsV026:{confirmed:false}};
await db.putCharacter(companion);currentCharacter=await db.getCharacter(companion.id);currentChat=null;
const cs=D.open(currentCharacter);rolePanels();mount.replaceChildren();RoleEditorsC6.attach(mount,cs);
await renderCompanionArchive(mount,currentCharacter);const area=mount.querySelector('[aria-label="关系说明"]');area.value='Synthetic relationship';
await press(mount,'暂存关系说明');const key='companion:'+cs.id;check(!await db.getMeta(key),'archive written before save');
D.set(cs,'supplement','Companion combined');roleSupplementTab(mount,cs);await $('addLore').onclick();panel=document.querySelector('dialog[open] .lore-entry');panel.querySelector('textarea').value='Companion lore';await press(panel.closest('dialog'),'暂存并返回');
await C.save(cs,async()=>true);check((await db.getMeta(key)).relationship.text===area.value&&(await db.getCharacter(cs.id)).lore.length===1,'companion combined');
const handoff=await db.getMeta(key);
handoff.days['2026-01-02']={date:'2026-01-02',summary:'Before',tags:[],quotes:[],refs:[],history:[]};
handoff.voice.raw.push({id:'voice-A',text:'Lina before',chatId:'source-A',messageId:'m-A',at:iso()});
await db.setMeta(key,handoff);
const first=await db.getMeta(roleHistoryKey(cs.id));mount.replaceChildren();await renderCompanionArchive(mount,currentCharacter);
mount.querySelector('[aria-label="关系说明"]').value='Next';await press(mount,'暂存关系说明');
const dayNode=document.getElementById('companion-date-2026-01-02');dayNode.open=true;dayNode.dispatchEvent(new Event('toggle'));
dayNode.querySelector('[aria-label="当天摘要"]').value='After';await press(dayNode,'暂存人工修订');
mount.querySelector('[aria-label="语气特征"]').value='Lina rule';await press(mount,'暂存语气特征');
const original=mount.querySelector('[aria-label="语气样本原文"]');original.value='Lina after';await press(original.closest('details'),'暂存原文修改');
const external=await db.getMeta(key);external.days['2026-01-03']={date:'2026-01-03',summary:'Other day'};await db.setMeta(key,external);
await C.save(cs,async preview=>{check(preview.labels.some(l=>l.includes('底本已更新')),'old archive preview');return false;});
check(same(external,await db.getMeta(key)),'cancel rewrote background day');
await C.save(cs,async()=>true);const latest=await db.getMeta(key);
check(latest.days['2026-01-03'].summary==='Other day'&&latest.days['2026-01-02'].history[0].summary==='Before','day history lost');
check(latest.voice.raw[0].text==='Lina after'&&latest.voice.rules[0]==='Lina rule','manual feedback');

check(same(first,await db.getMeta(roleHistoryKey(cs.id)))&&(await db.getMeta(key)).relationship.history.at(-1).text==='Synthetic relationship','archive next generation');
"""

REWORK1 = r"""
{
const pass=async()=>true,E=RoleEditorsC6;
const host=document.createElement('main');document.body.append(host);
async function openRole(name,extra={}){
 const r={...structuredClone(role),id:'rw1-'+name,...extra};
 await db.putCharacter(r);currentCharacter=await db.getCharacter(r.id);currentChat=null;
 const session=D.open(currentCharacter);E.attach(host,session);return session;
}
const current=s=>db.getCharacter(s.id);
const gate=()=>{let unlock;const wait=new Promise(r=>unlock=r);return {wait,unlock};};
const entry=text=>({id:'stable',title:'Lina',content:text});
const field=key=>({key,label:key,type:'text',initial:'Lina',evidence:'character'});
const def=(...keys)=>ODTracker.parse(JSON.stringify({ourdreamTracker:1,fields:keys.map(field)})).definition;
async function stageTracker(keys,mode){
 $('trackerEditor').value=JSON.stringify(def(...keys));$('trackerImportMode').value=mode;
 await $('applyTracker').onclick();
}
const expectedKeys=(definition,keys)=>same(definition.fields.map(f=>f.key),keys);
for(const result of ['success','cancel','failure']){
 for(const edit of ['restore','replace','remove']){
  const base=edit==='remove'?[]:[entry('A')],next=edit==='replace'?[entry('C')]:base;
  const draft=await openRole(result+edit,{lore:base});
  D.stage(draft,'lore',[entry('B')]);
  const entered=gate(),release=gate(),write=db.commitRoleEdit;
  if(result==='failure')db.commitRoleEdit=async()=>{throw Error('synthetic write failure');};
  try{
   const saving=C.save(draft,async()=>{entered.unlock();await release.wait;return result!=='cancel';});
   await entered.wait;D.stage(draft,'lore',next);release.unlock();
   if(result==='failure')await failure(()=>saving,/synthetic write/);else await saving;
  }finally{db.commitRoleEdit=write;}
  const stored=(await current(draft)).lore;
  check(same(stored,result==='success'?[entry('B')]:base),'wrong persisted '+result+edit);
  check(D.dirty(draft)===!same(stored,next),'wrong next generation '+result+edit);
  await C.save(draft,pass);check(same((await current(draft)).lore,next),'lost next value '+result+edit);
 }
}
for(const state of [false,true,undefined])for(const changed of [false,true]){
 const tracker={definition:def('one')};if(state!==undefined)tracker.enabled=state;
 const draft=await openRole('switch-'+state+changed,{tracker});
 roleTrackerTab(host,currentCharacter);bindV08();
 await stageTracker([changed?'two':'one'],'replace');
 for(const intended of [true,false,true,false]){
  const control=$('trackerEnabled');control.checked=intended;await control.onchange();
  renderODSettings();check(control.checked===intended,'switch redrew wrong '+state+changed);
 }
 await C.save(draft,pass);
 check((await current(draft)).tracker.enabled===false,'switch saved wrong '+state+changed);
}
const ts=await openRole('append',{tracker:{definition:def('zero'),enabled:true}});
roleTrackerTab(host,currentCharacter);
await stageTracker(['one'],'append');await stageTracker(['one','two'],'append');
const candidate=ts.pending.get('tracker').value;
check(expectedKeys(candidate.definition,['zero','one','two'])&&candidate.skipped.includes('one'),'append revision/duplicate key');
currentChat={id:'unsaved-rw1',characterId:ts.id,draft:true};
await C.save(ts,async preview=>{check(preview.labels.some(l=>l.includes('完整备份'))&&!preview.labels.some(l=>l.includes('聊天快照')),'draft chat included');return true;});
check(!(await db.getChat('unsaved-rw1'))&&expectedKeys((await current(ts)).tracker.definition,['zero','one','two']),'unsaved chat prevented role save');
renderODSettings();check(expectedKeys(JSON.parse($('trackerEditor').value),['zero','one','two']),'old append text remained');
async function chat(id){await db.putChat({id,characterId:ts.id,title:id,messages:[],memory:{},createdAt:iso()});return db.getChat(id);}
const a=await chat('rw-chat-A'),b=await chat('rw-chat-B');currentChat=a;
await stageTracker(['three'],'append');currentChat=b;
await failure(()=>C.save(ts,async preview=>{check(preview.labels.some(l=>l.includes(b.id)),'preview pinned to old chat');currentChat=a;return true;}),/关联聊天已切换/);
const entered=gate(),release=gate();
const saving=C.save(ts,async preview=>{check(preview.labels.some(l=>l.includes(a.id)),'cannot re-preview');entered.unlock();await release.wait;return true;});
await entered.wait;await stageTracker(['four'],'append');release.unlock();await saving;
check(ts.trackerInput?.includes('four'),'earlier finish cleared later input');
await C.save(ts,pass);check(expectedKeys((await current(ts)).tracker.definition,['zero','one','two','three','four']),'older append lost');
const fs=await openRole('files');
const bookHost=wsEl(host,'div');renderWorldBookActions(bookHost,currentCharacter);
const pick=bookHost.querySelector('input[type=file]');
const transfer=new DataTransfer();transfer.items.add(new File(['{}'],'bad.json',{type:'application/json'}));pick.files=transfer.files;
D.set(fs,'supplement','recovered');await failure(()=>pick.onchange(),/entries/);
check(!fs.tasks.size,'failed one-shot file survived');await C.save(fs);
check((await current(fs)).supplement==='recovered','bad world book blocked unrelated save');
for(const extraInput of [false,true]){
 const gateRead=gate(),read=D.file(fs,'file-test',()=>gateRead.wait,()=>D.stage(fs,'lore',[entry(extraInput?'second':'first')]));
 const job=C.save(fs,pass);if(extraInput)D.set(fs,'supplement','new input');gateRead.unlock();await read;
 if(extraInput){await failure(()=>job,/读取期间输入已改变/);await C.save(fs,pass);}else await job;
 check((await current(fs)).lore[0].content===(extraInput?'second':'first'),'normal file acceptance failed');
}
const cls=await openRole('classification',{lore:[{...entry('text'),cacheClassV029:{kind:'background',source:'auxiliary',at:'2026-01-01'}}]});
const list=wsEl(host,'div');
E.paintLore(list,cls);
const pressButton=(root,label)=>[...root.querySelectorAll('button')].find(x=>x.textContent===label).onclick();
for(const kind of ['conditional','background']){
 await pressButton(list,'Lina');const dlg=[...document.querySelectorAll('dialog[open]')].find(d=>d.querySelector('.lore-entry'));
 dlg.querySelector('select').value=kind;await pressButton(dlg,'暂存并返回');
}
check(!D.dirty(cls)&&E.loreRows(cls)[0].cacheClassV029.source==='auxiliary','classification revert changed source');
const stop=gate(),task=D.file(cls,'test-read',()=>stop.wait,()=>{});
await failure(()=>pressButton(list,'删除'),/先处理/);check((await current(cls)).lore.length===1,'deleted with outstanding task');stop.unlock();await task;
const ms=await openRole('manual',{mode:'companion',scriptPermission:'deny',scriptControlsV026:{confirmed:false}});
const key='companion:'+ms.id,date='2026-01-02',raw=emptyCompanionArchive();
raw.relationship={text:'initial',history:[]};
raw.days[date]={date,summary:'before',tags:[],quotes:[],refs:[],history:[]};
raw.corrections.raw=[{id:'raw1',chatId:'source1',messageId:'m1',quote:'before',reason:'before',at:iso()}];
await db.setMeta(key,raw);await renderCompanionArchive(host,currentCharacter);
const press=(root,label)=>{const button=[...root.querySelectorAll('button')].find(x=>x.textContent===label);check(button,label);return button.onclick();};
const area=host.querySelector('[aria-label="关系说明"]');
const relationship=async text=>{area.value=text;await press(host,'暂存关系说明');};
const originalConfirm=siteConfirm,originalWork=companionArchiveWork,originalError=showError;
let conflicts=0,workCalls=0,blocked=0;
siteConfirm=async()=>{conflicts++;return true;};companionArchiveWork=async()=>{workCalls++;};showError=()=>{blocked++;};
try{
 await relationship('first');await relationship('second');
 check(!conflicts,'own second edit looked external');
 const peer=await db.getMeta(key);peer.relationship.text='peer';await db.setMeta(key,peer);
 host.querySelector('[aria-label="修正规则"]').value='Synthetic rule';await press(host,'暂存修正规则');
 await C.save(ms,async preview=>{check(preview.labels.some(l=>l.includes('底本已更新'))&&preview.archive.some(r=>r.field==='relationship'&&r.from.value.text==='peer'),'lost peer update');return false;});
 check((await db.getMeta(key)).relationship.text==='peer','cancel overwrote peer');
 for(const label of ['现在整理今天','整理过去日期 / 重试'])await press(host,label);
 check(blocked===2&&workCalls===0,'manual archive work bypassed overlap');
 await relationship('peer');
 check(!ms.pending.get('manualArchive').value.ops.some(o=>o.type==='relationship'),'restored operation survived');
 const opsCount=ms.pending.get('manualArchive').value.ops.length;
 for(const label of ['现在整理今天','整理过去日期 / 重试'])await press(host,label);
 check(workCalls===2&&ms.pending.get('manualArchive').value.ops.length===opsCount,'independent work blocked or consumed unrelated input');
 host.replaceChildren();await renderCompanionArchive(host,currentCharacter);
 const dayNode=host.querySelector('#companion-date-'+date);dayNode.open=true;dayNode.dispatchEvent(new Event('toggle'));
 dayNode.querySelector('[aria-label="当天摘要"]').value='after';await press(dayNode,'暂存人工修订');
 const rel=host.querySelector('[aria-label="关系说明"]');rel.value='temporary';const previousConflicts=conflicts;
 await press(host,'暂存关系说明');rel.value='peer';await press(host,'暂存关系说明');
 check(conflicts===previousConflicts,'own day/stale change prompted');
 const quote=host.querySelector('[aria-label="修正原句"]');quote.value='new quote';host.querySelector('[aria-label="修正原因"]').value='new reason';
 await press(quote.closest('details'),'暂存原文修改');
 const nextPeer=await db.getMeta(key);nextPeer.relationship.text='keep this';await db.setMeta(key,nextPeer);
 await C.save(ms,async preview=>{check(!preview.labels.includes('关系说明'),'zombie label');return true;});
 const saved=await db.getMeta(key);
 check(saved.relationship.text==='keep this'&&saved.days[date].summary==='after','zombie overwrite');
 check(saved.corrections.rules[0]==='Synthetic rule'&&saved.corrections.raw[0].quote==='new quote'&&saved.corrections.raw[0].reason==='new reason','correction was lost');
}finally{siteConfirm=originalConfirm;companionArchiveWork=originalWork;showError=originalError;}
await db.setMeta(key,undefined);await E.stageManual(ms,host,emptyCompanionArchive(),{type:'relationship',label:'关系说明',text:'repair'});
await C.save(ms,pass);check((await db.getMeta(key)).relationship.text==='repair','present undefined key permanently blocked retry');
}

"""

REWORK2 = r"""
{
 const E=RoleEditorsC6,host=document.createElement('main');
 document.body.append(host);
 const gate=()=>{let unlock;const wait=new Promise(resolve=>unlock=resolve);return {wait,unlock};};
 async function mount(name,fields){
  const character={...structuredClone(role),id:'rw2-'+name,...fields};
  await db.putCharacter(character);currentCharacter=await db.getCharacter(character.id);currentChat=null;
  const draft=D.open(currentCharacter);E.attach(host,draft);return draft;
 }
 const date='2026-01-02',messages=[],prompts=[];
 const oldToast=showToast,oldConfirm=siteConfirm;
 showToast=text=>messages.push(text);
 siteConfirm=async text=>{prompts.push(text);return true;};
 try{
  async function archiveCase(type,order,outcome){
   const label=[type,order,outcome].join('-');
   const draft=await mount(label,{mode:'companion'}),key='companion:'+draft.id;
   const initial=emptyCompanionArchive();
   initial.relationship={text:'A',history:[]};
   initial.days[date]={date,summary:'A',tags:[],quotes:[],refs:[],history:[]};
   await db.setMeta(key,initial);
   const getText=a=>type==='day'?a.days[date].summary:a.relationship.text;
   const stage=text=>E.stageManual(draft,host,initial,{type,id:type==='day'?date:undefined,label:type,text});
   await stage('B');
   const read=db.getMeta,commit=db.commitRoleEdit,entered=gate(),release=gate();
   const review=gate(),finish=gate(),promptsBefore=prompts.length;
   let reads=0;
   try{
    if(outcome==='failure')db.commitRoleEdit=async()=>{throw Error('synthetic write failure');};
    db.getMeta=async function(k){
     const raw=await read.call(this,k);
     if(k===key&&++reads===1&&order.startsWith('read-')){entered.unlock();await release.wait;}
     return raw;
    };
    const save=()=>C.save(draft,async()=>{review.unlock();await finish.wait;return outcome!=='cancel';});
    let staging,saving;
    if(order==='serial'){await stage('A');finish.unlock();saving=save();}
    else if(order==='save-first'){saving=save();await review.wait;staging=stage('A');finish.unlock();}
    else{
     staging=stage('A');await entered.wait;saving=save();await review.wait;
     if(order==='read-late'){finish.unlock();await saving;release.unlock();}
     else{release.unlock();await Promise.resolve();finish.unlock();}
    }
    if(outcome==='failure')await failure(()=>saving,/synthetic write failure/);else await saving;
    await staging;
   }finally{db.getMeta=read;db.commitRoleEdit=commit;release.unlock();finish.unlock();}
   const saved=await db.getMeta(key),committed=outcome==='success'&&order!=='serial';
   check(getText(saved)===(committed?'B':'A'),label+' durable value');
   check(getText(E.archiveView(draft,saved))==='A'&&D.dirty(draft)===committed,label+' accepted intent');
   if(order.startsWith('read-'))check(reads>=2,label+' stale archive read reused');
   if(committed){
    const conflict=prompts.slice(promptsBefore).find(t=>t.includes('档案内容已改变'));
    check(conflict&&conflict.includes('\n')&&!conflict.includes('\\n'),label+' conflict newline');
    await C.save(draft,async()=>true);
    check(getText(await db.getMeta(key))==='A'&&!D.dirty(draft),label+' follow-up commit');
   }else check(messages.at(-1)==='已撤回修改。',label+' withdrawal toast');
  }
  for(const type of ['relationship','day']){
   for(const outcome of ['success','cancel','failure'])await archiveCase(type,'read-first',outcome);
   for(const order of ['read-late','save-first','serial'])await archiveCase(type,order,'success');
  }
  // Start and finish a save while the conflict prompt is still open.
  const draft=await mount('confirm',{mode:'companion'}),key='companion:'+draft.id;
  const seen=emptyCompanionArchive();seen.relationship={text:'A',history:[]};
  const op=text=>({type:'relationship',label:'关系说明',text});
  await db.setMeta(key,seen);await E.stageManual(draft,host,seen,op('B'));
  const other=structuredClone(seen);other.relationship.text='peer';await db.setMeta(key,other);
  const opened=gate(),confirmed=gate(),notices=[];
  siteConfirm=async text=>{notices.push(text);if(notices.length===1){opened.unlock();await confirmed.wait;}return true;};
  const staging=E.stageManual(draft,host,seen,op('A'));await opened.wait;
  await C.save(draft,async()=>true);confirmed.unlock();await staging;
  const raw=await db.getMeta(key);
  check(raw.relationship.text==='B'&&E.archiveView(draft,raw).relationship.text==='A'&&D.dirty(draft),'dialog overlap lost intent');
  check(notices.length===2&&notices[0].includes('peer')&&notices[1].includes('"B"'),'did not confirm latest value');
  const definition=k=>ODTracker.parse(JSON.stringify({ourdreamTracker:1,fields:[{key:k,label:k,type:'text',initial:'Lina',evidence:'character'}]})).definition;
  for(const outcome of ['success','cancel','failure']){
   const base=definition('one'),ts=await mount('tracker-'+outcome,{tracker:{definition:base,enabled:true}});
   const replace=k=>D.stage(ts,'tracker',E.trackerCandidate(ts,JSON.stringify(definition(k)),'replace'));
   replace('two');
   const inReview=gate(),done=gate(),commit=db.commitRoleEdit;
   try{
    if(outcome==='failure')db.commitRoleEdit=async()=>{throw Error('synthetic write failure');};
    const save=C.save(ts,async()=>{inReview.unlock();await done.wait;return outcome!=='cancel';});
    await inReview.wait;replace('one');done.unlock();
    if(outcome==='failure')await failure(()=>save,/synthetic write failure/);else await save;
   }finally{db.commitRoleEdit=commit;done.unlock();}
   const changed=outcome==='success';
   check(ts.pending.has('tracker')===changed&&D.dirty(ts)===changed,'tracker final dirty '+outcome);
   check((await db.getCharacter(ts.id)).tracker.definition.fields[0].key===(changed?'two':'one'),'tracker durable '+outcome);
  }
 }finally{showToast=oldToast;siteConfirm=oldConfirm;}
}
"""

REWORK3 = r"""
{
 const host=document.createElement('main');document.body.append(host);
 const E=RoleEditorsC6,pass=async()=>true;
 const gate=()=>{let unlock;const wait=new Promise(resolve=>unlock=resolve);return {wait,unlock};};
 async function overlap(outcome,blockedAt,laterValue){
  const scenario=[outcome,blockedAt,laterValue].join('-');
  const character={...structuredClone(role),id:'rw3-'+scenario,mode:'companion'};
  await db.putCharacter(character);currentCharacter=await db.getCharacter(character.id);currentChat=null;
  const draft=D.open(currentCharacter);E.attach(host,draft);
  const key='companion:'+draft.id,seen=emptyCompanionArchive();
  seen.relationship={text:'A',history:[]};await db.setMeta(key,seen);
  const stage=(view,text)=>E.stageManual(draft,host,view,{type:'relationship',label:'关系说明',text});
  await stage(seen,'B');
  const read=db.getMeta,confirm=siteConfirm,toast=showToast,write=db.commitRoleEdit;
  const entered=gate(),release=gate(),messages=[],prompts=[];
  try{
   if(blockedAt==='confirm'){
    const peer=structuredClone(seen);peer.relationship.text='peer';await db.setMeta(key,peer);
   }
   let delayed=false;
   db.getMeta=async function(k){
    const value=await read.call(this,k);
    if(k===key&&blockedAt==='read'&&!delayed){delayed=true;entered.unlock();await release.wait;}
    return value;
   };
   siteConfirm=async text=>{
    prompts.push(text);
    if(blockedAt==='confirm'&&prompts.length===1){entered.unlock();await release.wait;}
    return true;
   };
   showToast=text=>messages.push(text);
   const older=stage(seen,'A').then(()=>null,error=>error.message);
   await entered.wait;
   if(outcome==='failure'){
    db.commitRoleEdit=async()=>{throw Error('synthetic write failure');};
    await failure(()=>C.save(draft,pass),/synthetic write failure/);
    db.commitRoleEdit=write;
   }else await C.save(draft,async()=>outcome==='success');
   check(draft.busy===null,scenario+' save has not settled');
   const durable=await read.call(db,key),baseText=durable.relationship.text;
   check(baseText===(outcome==='success'?'B':blockedAt==='confirm'?'peer':'A'),scenario+' unexpected baseline');
   await stage(durable,laterValue);
   const pending=draft.pending.get('manualArchive'),dirty=laterValue!==baseText;
   const checkNewer=()=>{
    check(E.archiveView(draft,durable).relationship.text===laterValue&&D.dirty(draft)===dirty,scenario+' newer intent lost');
    check(draft.pending.get('manualArchive')===pending&&Boolean(pending)===dirty,scenario+' pending replaced');
   };
   checkNewer();
   const notices=messages.length,confirmations=prompts.length;
   release.unlock();
   check(/档案待办已改变/.test(await older),scenario+' older input did not explicitly stop');
   checkNewer();check(messages.length===notices&&prompts.length===confirmations,scenario+' stale feedback');
   check((await read.call(db,key)).relationship.text===baseText,scenario+' staging changed durable data');
   await C.save(draft,pass);
   check((await read.call(db,key)).relationship.text===laterValue&&!D.dirty(draft),scenario+' follow-up save');
  }finally{release.unlock();db.getMeta=read;siteConfirm=confirm;showToast=toast;db.commitRoleEdit=write;}
 }
 for(const outcome of ['cancel','success','failure'])await overlap(outcome,'read','C');
 await overlap('success','confirm','C');
 await overlap('cancel','read','A');  // later edit withdraws the sole pending operation
 await overlap('success','read','B'); // accepted no-op after save already cleared pending
}
"""

def run(body):
    from playwright.sync_api import sync_playwright
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, default=ROOT / "build/public/public/index.html")
    args = parser.parse_args()
    html = args.html.read_text(encoding="utf-8")
    assert html.count("\nstart();") == 1
    # Do not let a literal script end tag inside a test string close the HTML script.
    bridge = "window.runC6=async()=>{\n" + SETUP + body + "\nreturn true;};"
    html = html.replace("\nstart();", "\n" + bridge)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('MIZUKI_CHROME') or None, args=['--no-sandbox'])
        ctx = browser.new_context(service_workers="block")
        page = ctx.new_page()
        requests = []
        def route(request):
            if request.request.url == "https://c6.test/":
                request.fulfill(body=html, content_type="text/html; charset=utf-8")
            else:
                requests.append(request.request.url)
                request.abort()
        page.route("**/*", route)
        page.goto("https://c6.test/")
        assert page.evaluate("()=>Promise.race([runC6(),new Promise((_,reject)=>setTimeout(()=>reject(Error('测试超时')),90000))])")
        assert not requests, requests
        browser.close()
    print("PASS", args.html, "native Chromium IndexedDB")

if __name__ == "__main__":
    run(SAVE + PHOTO_REWORK + INTRO_REWORK)
    run(C7A + REWORK1)

    run(REWORK2)
    run(REWORK3)
