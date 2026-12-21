/* O1：内置示范卡（周迟）、examples/ 目录、“恢复内置示范卡”入口。
 * 只用公开示范卡（examples/、dev/demo_cards/）和 Lina 合成卡。
 * “旧内置卡”一律用 Lina 合成数据冒充 id 'mizuki' 的旧记录；不含任何私人卡内容。
 * Node 替身环境：DOM、IndexedDB 传输和 fetch 都是测试替身，不代替浏览器验收。
 */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createEnv,HTML_PATH,HTML,CARD_DIR}=require('./app-harness.cjs');
const REPO=path.resolve(__dirname,'../../..'),STARTER=path.join(REPO,'examples/starter/Zhou_Chi'),ADVANCED=path.join(REPO,'examples/advanced/Sola_Vale');
const STARTER_FILES=['01_APD.txt','02_ED.txt','03_Scenario.txt','04_Intro.txt','05_Greeting.txt','05_Greeting_ZH.txt','07_State_Tracker.txt'];
const ADVANCED_FILES=['01_APD.txt','02_ED.txt','03_Scenario.txt','03_Scenario_SlowBurn.txt','04_Intro.txt','05_Greeting_EN.txt','05_Greeting_ZH.txt','07_Tracker.txt'];
// 换卡前的最终键值。这里写死，不从产物里推导。
const LOCKED_STORAGE_KEY='mizuki_local_rp_v01_5b730e3d64ae';
const LOCKED_STORAGE_ID='5b730e3d64ae8f1fb8a87bc0a2e8545766822bf7e89b880e40f3fa38dff1599f';
const plain=value=>JSON.parse(JSON.stringify(value));
const node=id=>HTML.match(new RegExp('<script id="'+id+'" type="application/json">([\\s\\S]*?)</script>'))[1];
const starter=()=>STARTER_FILES.map(name=>[name,fs.readFileSync(path.join(STARTER,name))]);

const bridge=`
 window.o1=(()=>{
  const F=RoleFieldsC1;
  const answers=[],asked=[];let onConfirm=null;
  // The harness replaces renderCharacters with a no-op after this bridge runs; keep the shipped function for the picker check.
  const shippedRenderCharacters=renderCharacters;
  // The harness installs its own always-yes confirm after this bridge runs, so arm() is called once the app is up.
  function arm(){
   siteConfirm=async(text,title,label)=>{asked.push({text,title,label});if(onConfirm)await onConfirm();return answers.length?answers.shift():false;};
   reloadCharacters=async()=>{characters=await db.listCharacters();};renderCharacterSettings=()=>{};
   // 回收站恢复会扫描云端关联（IDBKeyRange + 游标），测试替身里没有；这里没有登录，直接给空清单。
   if(typeof cardLifecycleBindingsV035==='function')cardLifecycleBindingsV035=async()=>[];
  }
  // flushEdits() may persist the open chat; what must not happen is a write to the role store.
  const writes=()=>db.db.events.filter(e=>e.mode==='readwrite'&&e.stores.includes('characters')).length;
  // Same statements as applyODImport followed by the new-role branch of roleImport.
  function importedRole(files){
   const entries=files.map(([name,bytes],index)=>ODImport.entryFromBytes(name,bytes,index));
   const draft=ODImport.prepare(entries,{},{name:ODImport.prepare(entries,{},{}).name,personality:'',age:'',occupation:'',relationship:'',hobby:'',fetish:''});
   if(draft.conflicts.length)throw Error('conflicts');
   const parsed=ODTracker.parse(draft.trackerText),tracker={definition:parsed.definition,enabled:true,revision:uid()};
   const character={id:uid(),name:draft.name.trim(),displayName:draft.name.trim(),builtIn:false,od:draft.od,cardV2:ODImport.toV2(draft.od,tracker?.definition||null),tracker,avatar:'',intro:draft.od.fields.intro||'',supplement:'',lore:[],createdAt:iso()};
   character.mode='rp';character.sourceId=null;character.cardVersion=1;character.versionSource='初次导入';
   return character;
  }
  async function play(role,settings={}){
   Object.assign(state.settings,settings);
   if(!(await db.getCharacter(role.id)))await db.putCharacter(role);
   characters=await db.listCharacters();currentCharacter=await db.getCharacter(role.id);currentChat=null;
   await createChat();return currentChat;
  }
  async function rollback(id,number){
   const c=await db.getCharacter(id),entries=await db.getMeta(roleHistoryKey(id)),entry=entries.find(row=>row.number===number);
   const plan=F.plan(c,entry.card,{legacy:entry.card.fieldSchema!==1,appearance:false,keepManaged:true,confirmReads:true});
   const hard=plan.pending.filter(p=>p.code!=='reads');if(hard.length)return {blocked:hard};
   return roleSave(c,plan.role,'恢复版本','第 '+entry.number+' 版',{expectedRole:c,expectedHistory:entries});
  }
  async function neena(language){
   askChoice=async()=>({value:language});
   let saved;
   saveNewImportedRole=async role=>{saved=role;};
   await importNeenaExample();
   return saved;
  }
  return {neena,F,arm,answers,asked,writes,importedRole,play,rollback,defaultCharacter,restoreBuiltinCard,builtinCardCurrentO1,roleSnapshot,
   draft:{open:role=>RoleDraftC6.open(role),set:(s,p,v)=>RoleDraftC6.set(s,p,v),dirty:s=>RoleDraftC6.dirty(s),view:s=>RoleDraftC6.view(s)},
   // 返工 1：C6 统一提交（和编辑页“保存”走的是同一个函数），以及旧选择器里每张卡片显示的文字。
   commit:s=>RoleCommitC6.save(s),definitionText:od=>ODImport.definitionText(od),
   async pickerCards(){characters=await db.listCharacters();shippedRenderCharacters();return [...$('characterGrid').children].filter(b=>!String(b.className).includes('add')).map(b=>({title:b.querySelector('strong').textContent,intro:b.querySelector('small').textContent}));},
   set onConfirm(fn){onConfirm=fn;},
   get storageKey(){return STORAGE_KEY},get card(){return CARD},get v2(){return ORIGINAL_V2},
   role:id=>db.getCharacter(id),history:id=>db.getMeta(roleHistoryKey(id)),chat:id=>db.getChat(id),put:role=>db.putCharacter(role),
   failNextRoleWrite(){const real=db.updateCharacter;db.updateCharacter=async()=>{db.updateCharacter=real;throw Error('合成写入失败');};},
   greetingFor,promptMessages,roleOD,roleGreetings,editBase:role=>{const s=RoleDraftC6.open(role);return s.formBase===s.base;}};
 })();\n`;

async function withApp(run,settings={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'o1-builtin-')),file=path.join(dir,'index.html');
 try{
  const source=fs.readFileSync(HTML_PATH,'utf8');assert.ok(source.includes('\nstart();'),'bootstrap marker');
  fs.writeFileSync(file,source.replace('\nstart();',bridge+'\nstart();'));
  const env=await createEnv({htmlPath:file,settings});
  env.context.o1.arm();
  return await run(env,env.context.o1);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
// 冒充旧内置卡的合成记录：没有 od、没有 tracker、没有 cardEdited，和换卡前写进库里的形状一致。
function legacyBuiltin(env){
 const lina=plain(env.api.character);
 const v2=plain(lina.cardV2);v2.data.extensions={};
 return {id:'mizuki',name:'Lina Hart',displayName:'Lina Hart（合成旧内置）',builtIn:true,avatar:'',intro:'合成旧简介',supplement:'合成补充设定',
  lore:[{id:'lore-1',title:'合成条目',keys:['灯塔'],content:'合成资料',constant:false,enabled:true,priority:0}],cardV2:v2,createdAt:'2026-01-02T03:04:05.000Z'};
}
const firstRound=calls=>calls.filter(call=>!['summary'].includes(call.kind)).map(call=>({kind:call.kind,body:JSON.stringify(call.payload)}));

test('硬门槛 1：STORAGE_KEY 的最终值与换卡前逐字节相同，source_hash 原值未动',async()=>{
 const card=JSON.parse(node('card-json'));
 assert.equal(card.source_hash,LOCKED_STORAGE_ID);
 assert.deepEqual(Object.keys(card),['name','source_hash','apd','ed','scenario','intro','greeting_en','greeting_zh']);
 for(const key of Object.keys(card))assert.equal(typeof card[key],'string',key);
 await withApp(async(env,o1)=>{
  assert.equal(o1.storageKey,LOCKED_STORAGE_KEY);
  assert.equal(o1.card.source_hash,LOCKED_STORAGE_ID);
 });
 // source_hash 从此只是旧存储标识：它不等于任何当前原稿文件的摘要。
 for(const name of STARTER_FILES)assert.notEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(STARTER,name))).digest('hex'),LOCKED_STORAGE_ID);
});

test('examples/ 与原稿逐字节相同，不带 06_Notes；示范卡能按 README 说的方式导入',async()=>{
 const pairs=[[STARTER,path.join(REPO,'dev/demo_cards/Zhou_Chi_v0.5.1'),STARTER_FILES],[ADVANCED,path.join(REPO,'dev/demo_cards/Sola_Vale_Demo'),ADVANCED_FILES]];
 for(const [target,origin,names] of pairs){
  assert.deepEqual(fs.readdirSync(target).sort(),[...names].sort());
  if(fs.existsSync(origin))for(const name of names)assert.ok(fs.readFileSync(path.join(target,name)).equals(fs.readFileSync(path.join(origin,name))),name);
 }
 const readme=fs.readFileSync(path.join(REPO,'examples/README.md'),'utf8');
 assert.ok(!/ourdream/i.test(readme)&&!readme.includes('18+')&&readme.includes('角色均为成年人')&&readme.includes('every character is an adult')&&readme.includes('03_Scenario_SlowBurn.txt')&&readme.includes('MIT'));
 await withApp(async(env)=>{
  const {ODImport,ODTracker}=env.api;
  const zhou=ODImport.prepare(STARTER_FILES.map((n,i)=>ODImport.entryFromBytes(n,fs.readFileSync(path.join(STARTER,n)),i)),{},{});
  assert.equal(zhou.conflicts.length,0);assert.equal(zhou.warnings.length,0);assert.equal(zhou.name,'Zhou Chi');
  assert.equal(ODTracker.parse(zhou.trackerText).definition.fields.length,4);
  // Sola：两个 Scenario 文件必须二选一；文件没有标题行，名字要手填。
  const entries=ADVANCED_FILES.map((n,i)=>ODImport.entryFromBytes(n,fs.readFileSync(path.join(ADVANCED,n)),i));
  const both=ODImport.prepare(entries,{},{name:'Sola Vale'});
  assert.deepEqual(plain(both.conflicts).map(c=>[c.kind,c.type]),[['duplicate','scenario']]);
  for(const drop of ['03_Scenario.txt','03_Scenario_SlowBurn.txt']){
   const mapping={[entries.find(e=>e.name===drop).id]:{type:'ignore'}};
   const one=ODImport.prepare(entries,mapping,{name:'Sola Vale'});
   assert.equal(one.conflicts.length,0,drop);assert.equal(one.od.greetings.length,2);
   assert.ok(ODTracker.parse(one.trackerText).definition.fields.length>0);
  }
  assert.deepEqual(plain(ODImport.prepare(entries,{[entries[3].id]:{type:'ignore'}},{}).conflicts).map(c=>c.kind),['name']);
 });
});

test('两份内置数据等于“把 examples/starter/Zhou_Chi 拖进 OD 导入”的结果；扩展字段不套两层',async()=>{
 await withApp(async(env,o1)=>{
  const imported=plain(o1.importedRole(starter())),card=plain(o1.card),v2=plain(o1.v2);
  const expected=plain(imported.cardV2);
  // 导入器的默认标签由别的批次负责；内置数据的标签固定为 ['OD']，其余逐字节相同。
  assert.equal(expected.data.tags.length,1);
  expected.data.tags=['OD'];
  assert.deepEqual(v2,expected);
  assert.equal(JSON.stringify(v2),JSON.stringify(expected),'key order follows the importer');
  const od=imported.od;
  assert.deepEqual(card,{name:'Zhou Chi',source_hash:LOCKED_STORAGE_ID,apd:od.fields.apd,ed:od.fields.ed,scenario:od.fields.scenario,intro:od.fields.intro,
   greeting_en:od.greetings.find(g=>g.language==='default').text,greeting_zh:od.greetings.find(g=>g.language==='zh').text});
  // 字段对应：scenario / creator_notes / first_mes / alternate_greetings[0]
  assert.equal(v2.data.scenario,card.scenario);assert.equal(v2.data.creator_notes,card.intro);
  assert.equal(v2.data.first_mes,card.greeting_en);assert.deepEqual(v2.data.alternate_greetings,[card.greeting_zh]);
  assert.ok(card.intro.includes('Zhou Chi, 23,'));
  assert.equal(card.intro,fs.readFileSync(path.join(STARTER,'04_Intro.txt'),'utf8'));
  // 反例：对已生成的 V2 再跑一遍 toV2，扩展字段不能多套一层。
  assert.deepEqual(Object.keys(v2.data.extensions),['mizuki_od_v08']);
  const meta=v2.data.extensions.mizuki_od_v08;
  assert.deepEqual(Object.keys(meta),['version','od','tracker']);
  assert.ok(!('cardV2' in meta.od)&&!('extensions' in meta.od)&&!('data' in meta.od));
  assert.ok(!JSON.stringify(meta).includes('mizuki_od_v08'));
  assert.equal(meta.od.sources.some(e=>/06|notes/i.test(e.name)),false,'06_Notes 不随卡发布');
  assert.equal(meta.tracker.fields.length,4);
  const again=plain(env.api.ODImport.toV2(meta.od,meta.tracker,v2));
  assert.deepEqual(again,v2);
  // 默认角色：只认 id 与 builtIn；形状与导入器生成的角色一致。
  const role=plain(o1.defaultCharacter());
  assert.equal(role.id,'mizuki');assert.equal(role.builtIn,true);assert.equal(role.displayName,'周迟 · Zhou Chi');assert.equal(role.name,'Zhou Chi');
  assert.deepEqual(role.od,imported.od);assert.deepEqual(role.cardV2,v2);assert.deepEqual(role.tracker.definition,imported.tracker.definition);
  assert.equal(role.tracker.revision,'builtin-zhou-chi-v0.5.1');
  assert.equal(role.tracker.enabled,true);assert.equal(role.intro,imported.intro);
  assert.deepEqual({...plain(o1.defaultCharacter()),createdAt:''},{...role,createdAt:''},'two default records are equal apart from the timestamp');
  for(const raw of [node('card-json'),node('original-v2')]){
   assert.ok(!/ourdream(?!Tracker)/i.test(raw),'no platform full name');
   assert.ok(!raw.includes('\n')&&!/[<>&]/.test(raw),'one line, safely embedded');
  }
  // greetingFor 的 builtIn 分支只对带当前 builtInRev 的记录读 CARD，中英两个开场都合法。
  assert.equal(role.builtInRev,'zhou-chi-v0.5.1');
  const liveShape={builtIn:true,builtInRev:role.builtInRev,cardV2:{data:{first_mes:'合成 A',alternate_greetings:['合成 B']}}};
  const legacyShape={builtIn:true,cardV2:{data:{first_mes:'合成 A',alternate_greetings:['合成 B']}}};
  env.api.settings.greetingChoice='zh';assert.equal(o1.greetingFor(liveShape),card.greeting_zh);assert.equal(o1.greetingFor(role),card.greeting_zh);assert.equal(o1.greetingFor(legacyShape),'合成 B');
  env.api.settings.greetingChoice='en';assert.equal(o1.greetingFor(liveShape),card.greeting_en);assert.equal(o1.greetingFor(role),card.greeting_en);assert.equal(o1.greetingFor(legacyShape),'合成 A');
  assert.equal(o1.greetingFor({...liveShape,cardEdited:true}),'合成 A');assert.equal(o1.greetingFor({...liveShape,builtInRev:'older'}),'合成 A');
  assert.ok(card.greeting_zh.trim()&&card.greeting_en.trim());
 });
});

for(const [label,settings] of [['中文开场、稳定标签',{greetingChoice:'zh'}],['英文开场、旧式标签替换',{greetingChoice:'en',trackerLegacyLabels:true}]]){
 test('硬门槛 2：内置周迟与“导入 examples/starter/Zhou_Chi”的第一轮请求体逐字节一致（'+label+'）',async()=>{
  const run=build=>withApp(async(env,o1)=>{
   const role=build(o1),chat=await o1.play(role,settings);
   const greeting=plain(chat.messages.map(m=>m.content));
   const start=env.calls.length;await env.send('合成第一句：你好。');
   assert.equal(env.errors.length,0,JSON.stringify(env.errors));
   const calls=firstRound(env.calls.slice(start));
   return {calls,greeting,ids:[role.id,chat.id],tracker:plain(env.api.chat.tracker.values),prompt:JSON.stringify(plain(o1.promptMessages(env.api.chat)))};
  });
  const builtin=await run(o1=>o1.defaultCharacter()),imported=await run(o1=>o1.importedRole(starter()));
  assert.ok(builtin.calls.some(c=>c.kind==='chat')&&builtin.calls.some(c=>c.kind.startsWith('tracker-')),'chat and tracker requests were made: '+builtin.calls.map(c=>c.kind));
  assert.deepEqual(builtin.calls.map(c=>c.kind),imported.calls.map(c=>c.kind));
  // 请求体里不含角色 ID、对话 ID 或时间戳，所以这里不做任何归一化，直接逐字节比较。
  for(const id of [...builtin.ids,...imported.ids])for(const call of [...builtin.calls,...imported.calls])assert.ok(!call.body.includes(JSON.stringify(id).slice(1,-1)+'\\"')&&!call.body.includes('"'+id+'"'),id);
  for(let i=0;i<builtin.calls.length;i++)assert.equal(builtin.calls[i].body,imported.calls[i].body,builtin.calls[i].kind);
  assert.deepEqual(builtin.greeting,imported.greeting);assert.deepEqual(builtin.tracker,imported.tracker);
  assert.equal(builtin.prompt,imported.prompt);
  assert.ok(builtin.calls.find(c=>c.kind==='chat').body.includes('On Mind'),'tracker injection present');
 });
}

test('反例：缺省值碰巧相等不算“当前内置卡”；只认 id，不认显示名',async()=>{
 await withApp(async(env,o1)=>{
  const fresh=plain(o1.defaultCharacter()),legacy=legacyBuiltin(env);
  assert.equal(o1.builtinCardCurrentO1(fresh),true);
  assert.equal(o1.builtinCardCurrentO1(legacy),false,'旧记录没有 od / tracker / cardEdited');
  assert.equal(o1.builtinCardCurrentO1({id:'mizuki',builtIn:true}),false);
  assert.equal(o1.builtinCardCurrentO1({...fresh,od:undefined}),false);
  assert.equal(o1.builtinCardCurrentO1({...fresh,tracker:undefined}),false);
  assert.equal(o1.builtinCardCurrentO1({...fresh,builtInRev:undefined}),false);
  assert.equal(o1.builtinCardCurrentO1({...fresh,cardEdited:true}),false);
  assert.equal(o1.builtinCardCurrentO1({...legacy,displayName:fresh.displayName,name:fresh.name}),false,'显示名相同不代表内容相同');
  assert.equal(o1.builtinCardCurrentO1({...fresh,id:'other'}),false);
  assert.equal(o1.builtinCardCurrentO1({...fresh,displayName:'改过的名字'}),false);
  const edited=plain(fresh);edited.od.fields.ed+='\n合成改动';assert.equal(o1.builtinCardCurrentO1(edited),false);
  assert.equal(o1.builtinCardCurrentO1(null),false);
 });
});

test('硬门槛 4：已有旧内置卡的用户——启动不替换；取消不变；确认后设定换成周迟、聊天还在、版本历史记下替换前一版',async()=>{
 // 启动逻辑没有改：只有库里找不到 id 'mizuki' 时才写入默认角色。
 const guard="if(!(await db.getCharacter('mizuki')))await db.putCharacter(defaultCharacter());";
 assert.equal(HTML.split(guard).length,2,'start-up guard is present exactly once');
 assert.equal(HTML.split('putCharacter(defaultCharacter())').length,2,'no other unconditional default write');
 await withApp(async(env,o1)=>{
  const legacy=legacyBuiltin(env);legacy.avatar=JSON.parse(node('exampleNeena')).avatar;await o1.put(legacy);
  const chat=await o1.play(legacy);await env.send('合成旧对话。');
  const chatBefore=plain(await o1.chat(chat.id)),stored=plain(await o1.role('mizuki')),linaBefore=plain(await o1.role('lina'));
  const lookalike={...plain(o1.defaultCharacter()),id:'lookalike',builtIn:false};await o1.put(lookalike);
  const historyBefore=plain(await o1.history('mizuki')||null);
  // 取消
  let writes=o1.writes();o1.answers.push(false);await o1.restoreBuiltinCard();
  assert.equal(o1.asked.length,1);
  assert.equal(o1.asked[0].text,'用当前版本的内置示范卡（周迟）替换角色『Lina Hart（合成旧内置）』的设定？聊天记录保留；替换前的设定会存进版本历史。');
  assert.equal(o1.writes(),writes,'cancel writes nothing');
  assert.deepEqual(plain(await o1.role('mizuki')),stored);assert.deepEqual(plain(await o1.history('mizuki')||null),historyBefore);
  // 确认
  o1.answers.push(true);await o1.restoreBuiltinCard();
  assert.equal(env.errors.length,0,JSON.stringify(env.errors));
  const saved=plain(await o1.role('mizuki')),fresh=plain(o1.defaultCharacter());
  for(const key of ['name','displayName','intro','od','cardV2','tracker','builtInRev'])assert.deepEqual(saved[key],fresh[key],key);
  assert.equal(o1.builtinCardCurrentO1(saved),true);
  assert.equal(saved.id,'mizuki');assert.equal(saved.builtIn,true);assert.equal(saved.createdAt,legacy.createdAt);assert.ok(!('cardEdited' in saved));
  assert.equal(saved.supplement,legacy.supplement);assert.deepEqual(saved.lore,legacy.lore);assert.equal(saved.avatar,legacy.avatar);
  assert.deepEqual(Object.keys(saved.cardV2.data.extensions),['mizuki_od_v08']);
  assert.ok(!JSON.stringify(saved.cardV2.data.extensions.mizuki_od_v08).includes('mizuki_od_v08'),'not wrapped twice');
  // 聊天、别的角色都没动
  const chatAfter=plain(await o1.chat(chat.id));
  assert.deepEqual(chatAfter.messages,chatBefore.messages);assert.equal(chatAfter.characterId,'mizuki');
  assert.deepEqual(plain(await o1.role('lina')),linaBefore);assert.deepEqual(plain(await o1.role('lookalike')),lookalike);
  // 版本历史：替换前一版、替换后一版
  const history=plain(await o1.history('mizuki'));
  const pre=history.find(row=>row.source==='恢复内置示范卡前'),post=history.at(-1);
  assert.ok(pre,'snapshot entry');assert.deepEqual(pre.card,plain(o1.roleSnapshot(stored)));
  assert.equal(post.source,'导入更新');assert.equal(post.note,'恢复内置示范卡');assert.equal(post.number,pre.number+1);assert.equal(saved.cardVersion,post.number);
  assert.equal(post.card.name,'Zhou Chi');
  // 替换后的请求就是内置周迟的请求
  const again=await o1.play(saved);assert.equal(again.messages[0].content,fresh.od.greetings.find(g=>g.language===env.api.settings.greetingChoice||g.language==='zh').text);
  // 再点一次：已经是当前版本，不写入、不询问
  // （返工 1）恢复前先存快照，恢复后和快照比；角色表的写入次数也不能变。
  writes=o1.writes();const asked=o1.asked.length,beforeAgain=plain(await o1.role('mizuki'));
  assert.deepEqual(beforeAgain,saved,'nothing touched the role between the two restores');
  await o1.restoreBuiltinCard();
  assert.equal(o1.asked.length,asked);assert.ok(env.toasts.at(-1).includes('已经是当前版本'));
  assert.deepEqual(plain(await o1.role('mizuki')),beforeAgain);
  assert.equal(o1.writes(),writes,'already current: no role write');
  assert.deepEqual(plain(await o1.history('mizuki')),history);
  // 回退：这条旧记录没有追踪器，换成周迟后多了追踪器定义。现有“恢复到这个版本”有一条既有规则
  // （追踪器定义变更需与对话恢复点一起保存），所以这一步会被它拦下——快照在，但不能一键回退。
  // 这是既有规则的现状，记在 O1_notes.md 里等裁定；这里只锁“拦下的原因只有这一条、且什么都没写”。
  writes=o1.writes();const blocked=plain(await o1.rollback('mizuki',pre.number));
  assert.deepEqual(blocked,{blocked:[{code:'tracker',message:'追踪器定义变更需与对话恢复点一起保存'}]});
  assert.equal(o1.writes(),writes);
  assert.deepEqual(plain(await o1.chat(chat.id)).messages,chatBefore.messages);
 });
});

for(const [label,settings,pick] of [['中文开场',{greetingChoice:'zh'},d=>d.alternate_greetings[0]],['英文开场',{greetingChoice:'en'},d=>d.first_mes]]){
 test('裁定 1：没有 builtInRev 的旧内置记录按普通 V2 角色处理——请求和开场来自它自己的 cardV2，不出现周迟的任何字段（'+label+'）',async()=>{
  const run=asBuiltin=>withApp(async(env,o1)=>{
   const legacy=legacyBuiltin(env);
   const role=asBuiltin?legacy:{...legacy,id:'plain-v2',builtIn:false};
   assert.ok(!('builtInRev' in role)&&!('od' in role)&&!('cardEdited' in role));
   const chat=await o1.play(role,settings),greeting=plain(chat.messages.map(m=>m.content));
   const start=env.calls.length;await env.send('合成第一句：你好。');
   assert.equal(env.errors.length,0,JSON.stringify(env.errors));
   const calls=firstRound(env.calls.slice(start));
   return {calls,greeting,data:legacy.cardV2.data,card:plain(o1.card),od:o1.roleOD(role),greetings:plain(o1.roleGreetings(role)),same:o1.editBase(await o1.role(role.id)),stored:plain(await o1.role(role.id)),legacy};
  });
  const builtin=await run(true),ordinary=await run(false);
  // 开场和人设来自记录自己的 cardV2
  assert.deepEqual(builtin.greeting,[pick(builtin.data)]);
  assert.deepEqual(builtin.calls.map(c=>c.kind),['chat'],'旧记录没有追踪器');
  const body=builtin.calls[0].body,system=JSON.parse(body).messages[0].content;
  // 提示词里的宏会被展开，所以按展开后的文字比对。
  const expand=text=>text.replace(/\{\{user\}\}/g,'Alex').replace(/\{\{char\}\}/g,'Lina Hart');
  assert.ok(system.includes(expand(builtin.data.description)),'description comes from the stored cardV2');
  assert.ok(system.includes('<scenario>\n'+expand(builtin.data.scenario)+'\n</scenario>'),'scenario comes from the stored cardV2');
  // 不出现周迟的任何字段
  for(const key of ['apd','ed','scenario','intro','greeting_en','greeting_zh'])assert.ok(!body.includes(JSON.stringify(builtin.card[key]).slice(1,-1)),key);
  assert.ok(!body.includes('Zhou Chi')&&!body.includes('周迟'));
  assert.ok(!builtin.greeting.includes(builtin.card.greeting_zh)&&!builtin.greeting.includes(builtin.card.greeting_en));
  // 和同一份 V2 的普通角色逐字节相同
  assert.deepEqual(builtin.calls,ordinary.calls);assert.deepEqual(builtin.greeting,ordinary.greeting);
  // 编辑页、开场列表也不再借用内置卡的平铺字段；整个过程不改记录
  assert.equal(builtin.od,null);assert.equal(builtin.same,true);
  assert.deepEqual(builtin.greetings.map(g=>g.text),[builtin.data.first_mes,...builtin.data.alternate_greetings]);
  assert.deepEqual(builtin.stored,builtin.legacy);
 });
}

// 返工 1 第 1 条：旧选择器里的周迟专属简介只给当前内置卡。
test('返工 1：旧内置记录、编辑过的内置角色在选择器里显示自己的简介；只有当前内置卡显示周迟的专属简介',async()=>{
 const ZHOU='借住的学弟，雨夜里为你留了盏灯。',NEUTRAL='带着你的角色，继续自己的故事。';
 const shown=async(role)=>withApp(async(env,o1)=>{await o1.put(role(env,o1));const title=plain(await o1.role('mizuki')).displayName,card=(await o1.pickerCards()).filter(c=>c.title===title);assert.equal(card.length,1);return card[0].intro;});
 assert.equal(await shown((env,o1)=>o1.defaultCharacter()),ZHOU,'当前内置卡');
 assert.equal(await shown(env=>legacyBuiltin(env)),'合成旧简介','没有 builtInRev 的旧记录');
 assert.equal(await shown(env=>{const r=legacyBuiltin(env);delete r.intro;return r;}),NEUTRAL,'旧记录没有简介时用中性兜底');
 assert.equal(await shown((env,o1)=>({...plain(o1.defaultCharacter()),cardEdited:true,displayName:'合成改名',intro:'合成改过的简介'})),'合成改过的简介','编辑过的内置角色');
 assert.equal(await shown((env,o1)=>({...plain(o1.defaultCharacter()),builtInRev:'older',displayName:'合成旧版',intro:'合成旧版简介'})),'合成旧版简介','旧 revision');
});

// 返工 1 第 3 条：没有 builtInRev 的旧内置记录，经 C6 统一提交保存后，持久化结果、V2 镜像、下一轮请求都来自旧卡自己。
// IndexedDB 在这里是 app-harness 的传输替身（事务、存储、事件都走应用自己的 db 层）；真实浏览器里的写入不由本文件证明。
function assertNoZhou(text,card,label){
 for(const key of ['apd','ed','scenario','intro','greeting_en','greeting_zh'])assert.ok(!text.includes(JSON.stringify(card[key]).slice(1,-1))&&!text.includes(card[key]),label+' '+key);
 assert.ok(!text.includes('Zhou Chi')&&!text.includes('周迟')&&!text.includes('zhou-chi'),label+' name');
}
async function nextRound(env,o1,id){
 const role=await o1.role(id),chat=await o1.play(role,{greetingChoice:'en'}),greeting=plain(chat.messages.map(m=>m.content));
 const start=env.calls.length;await env.send('合成下一轮：你好。');
 assert.equal(env.errors.length,0,JSON.stringify(env.errors));
 const calls=firstRound(env.calls.slice(start));assert.ok(calls.some(c=>c.kind==='chat'));
 return {greeting,calls,system:JSON.parse(calls.find(c=>c.kind==='chat').body).messages[0].content};
}
test('返工 1（a）：旧内置记录没有 od——编辑并保存 V2 字段，写进库的仍是它自己的 V2，不物化 od，不出现周迟',async()=>{
 await withApp(async(env,o1)=>{
  const legacy=legacyBuiltin(env);await o1.put(legacy);
  const card=plain(o1.card),before=plain(await o1.role('mizuki')),historyBefore=plain(await o1.history('mizuki')||[]);
  const draft=o1.draft.open(await o1.role('mizuki'));
  o1.draft.set(draft,'cardV2.data.description','合成改写的人设：Lina 在灯塔值夜班。');
  o1.draft.set(draft,'cardV2.data.scenario','合成改写的场景：灯塔，退潮。');
  assert.equal(o1.draft.dirty(draft),true);
  const writes=o1.writes();await o1.commit(draft);
  assert.equal(env.errors.length,0,JSON.stringify(env.errors));
  assert.ok(o1.writes()>writes,'the commit wrote the role store');
  const saved=plain(await o1.role('mizuki'));
  // 持久化结果：只有改的两项变了，其余来自旧卡自己。
  assert.equal(saved.cardV2.data.description,'合成改写的人设：Lina 在灯塔值夜班。');
  assert.equal(saved.cardV2.data.scenario,'合成改写的场景：灯塔，退潮。');
  for(const key of ['name','first_mes','alternate_greetings','personality','mes_example'])assert.deepEqual(saved.cardV2.data[key],before.cardV2.data[key],key);
  for(const key of ['id','name','displayName','builtIn','intro','supplement','lore','avatar','createdAt'])assert.deepEqual(saved[key],before[key],key);
  assert.ok(!('od' in saved)||saved.od==null,'no OD materialized from the built-in card');
  assert.ok(!('builtInRev' in saved),'the record does not become a current built-in');
  assert.ok(!saved.tracker,'no tracker borrowed from the built-in card');
  assert.ok(!JSON.stringify(saved.cardV2.data.extensions||{}).includes('mizuki_od_v08'),'no OD mirror written into V2');
  assertNoZhou(JSON.stringify(saved),card,'stored role');
  const history=plain(await o1.history('mizuki'));assert.ok(history.length>historyBefore.length,'a version was recorded');
  assertNoZhou(JSON.stringify(history),card,'history');
  assert.equal(o1.roleOD(saved),null);assert.equal(o1.builtinCardCurrentO1(saved),false);
  // 下一轮请求
  const round=await nextRound(env,o1,'mizuki');
  assert.deepEqual(round.calls.map(c=>c.kind),['chat'],'旧记录没有追踪器');
  assert.deepEqual(round.greeting,[saved.cardV2.data.first_mes]);
  assert.ok(round.system.includes('合成改写的人设：Lina 在灯塔值夜班。'));
  assert.ok(round.system.includes('<scenario>\n合成改写的场景：灯塔，退潮。\n</scenario>'));
  for(const call of round.calls)assertNoZhou(call.body,card,'request');
  assertNoZhou(round.greeting.join('\n'),card,'greeting');
  assert.deepEqual(plain(await o1.role('mizuki')),saved,'playing does not rewrite the role');
 });
});
test('返工 1（b）：旧内置记录本来就有 od——编辑并保存 OD 字段，od、V2 镜像、下一轮请求都来自它自己，不出现周迟',async()=>{
 await withApp(async(env,o1)=>{
  const lina=plain(env.api.character);assert.ok(lina.od&&lina.od.fields&&lina.od.fields.apd,'the synthetic Lina card is an OD card');
  const legacy={...legacyBuiltin(env),od:plain(lina.od),cardV2:plain(lina.cardV2)};
  if(lina.tracker)legacy.tracker=plain(lina.tracker);
  assert.ok(!('builtInRev' in legacy)&&!('cardEdited' in legacy));
  await o1.put(legacy);
  const card=plain(o1.card),before=plain(await o1.role('mizuki'));
  assert.equal(before.cardV2.data.description,o1.definitionText(before.od),'fixture: V2 mirrors the OD definition');
  const draft=o1.draft.open(await o1.role('mizuki'));
  const apd=before.od.fields.apd+'\n合成追加的 APD：她习惯在退潮时散步。';
  o1.draft.set(draft,'od.fields.apd',apd);
  const writes=o1.writes();await o1.commit(draft);
  assert.equal(env.errors.length,0,JSON.stringify(env.errors));
  assert.ok(o1.writes()>writes);
  const saved=plain(await o1.role('mizuki'));
  // 持久化结果
  assert.equal(saved.od.fields.apd,apd);
  assert.deepEqual({...saved.od.fields,apd:''},{...before.od.fields,apd:''},'other OD fields untouched');
  assert.deepEqual(saved.od.greetings,before.od.greetings);assert.deepEqual(saved.od.header,before.od.header);
  for(const key of ['id','name','displayName','builtIn','intro','supplement','lore','avatar','createdAt'])assert.deepEqual(saved[key],before[key],key);
  assert.ok(!('builtInRev' in saved));
  // V2 镜像跟着它自己的 od 走
  assert.equal(saved.cardV2.data.description,o1.definitionText(saved.od));
  assert.ok(saved.cardV2.data.description.includes('合成追加的 APD：她习惯在退潮时散步。'));
  assert.equal(saved.cardV2.data.extensions.mizuki_od_v08.od.fields.apd,apd);
  assert.equal(saved.cardV2.data.first_mes,before.cardV2.data.first_mes);assert.equal(saved.cardV2.data.scenario,before.cardV2.data.scenario);
  assertNoZhou(JSON.stringify(saved),card,'stored role');
  assertNoZhou(JSON.stringify(plain(await o1.history('mizuki'))),card,'history');
  assert.equal(o1.builtinCardCurrentO1(saved),false);
  // 下一轮请求
  const round=await nextRound(env,o1,'mizuki');
  assert.ok(round.system.includes('合成追加的 APD：她习惯在退潮时散步。'));
  for(const call of round.calls)assertNoZhou(call.body,card,'request');
  assertNoZhou(round.greeting.join('\n'),card,'greeting');
  assert.ok(round.greeting.length===1&&saved.od.greetings.some(g=>g.text===round.greeting[0]),'greeting comes from the stored OD');
 });
});

test('硬门槛 4（回退）：改过的内置周迟恢复后，版本历史能一键回到恢复前的设定',async()=>{
 await withApp(async(env,o1)=>{
  // 用户改过内置周迟的 ED（追踪器定义没变）。
  const edited=plain(o1.defaultCharacter());edited.createdAt='2026-02-03T04:05:06.000Z';
  edited.od.fields.ed+='\n合成的用户改动。';edited.cardV2=plain(env.api.ODImport.toV2(edited.od,edited.tracker.definition,edited.cardV2));edited.cardEdited=true;
  edited.displayName='合成改名';await o1.put(edited);
  const chat=await o1.play(edited);await env.send('合成对话。');
  const chatBefore=plain(await o1.chat(chat.id)),stored=plain(await o1.role('mizuki'));
  assert.equal(o1.builtinCardCurrentO1(stored),false);
  o1.answers.push(true);await o1.restoreBuiltinCard();
  assert.equal(o1.asked.at(-1).text.includes('『合成改名』'),true);
  const saved=plain(await o1.role('mizuki'));assert.equal(o1.builtinCardCurrentO1(saved),true);
  assert.ok(!saved.od.fields.ed.includes('合成的用户改动'));
  const history=plain(await o1.history('mizuki')),pre=history.find(row=>row.source==='恢复内置示范卡前');
  assert.deepEqual(pre.card,plain(o1.roleSnapshot(stored)));
  const back=plain(await o1.rollback('mizuki',pre.number));
  assert.equal(back.blocked,undefined,JSON.stringify(back.blocked));
  assert.equal(back.displayName,'合成改名');assert.deepEqual(back.od,stored.od);assert.deepEqual(back.cardV2,stored.cardV2);assert.deepEqual(back.tracker,stored.tracker);
  assert.equal(o1.builtinCardCurrentO1(back),false);
  assert.deepEqual(plain(await o1.chat(chat.id)).messages,chatBefore.messages);
  assert.equal(plain(await o1.history('mizuki')).at(-1).source,'恢复版本');
 });
});

test('反例：角色有未保存草稿时不覆盖；确认期间草稿变了也中止',async()=>{
 await withApp(async(env,o1)=>{
  const legacy=legacyBuiltin(env);await o1.put(legacy);await o1.play(legacy);
  const stored=plain(await o1.role('mizuki')),draft=o1.draft.open(await o1.role('mizuki'));
  o1.draft.set(draft,'name','合成草稿名');assert.equal(o1.draft.dirty(draft),true);
  let writes=o1.writes();o1.answers.push(true);await o1.restoreBuiltinCard();
  assert.equal(o1.asked.length,0,'no confirmation while a draft is pending');
  assert.ok(env.toasts.at(-1).includes('未保存的修改'));
  assert.equal(o1.writes(),writes);assert.deepEqual(plain(await o1.role('mizuki')),stored);
  assert.equal(o1.draft.dirty(draft),true);assert.equal(o1.draft.view(draft).name,'合成草稿名');
  o1.answers.length=0;
  // 草稿在确认框打开期间才出现
  o1.draft.set(draft,'name',stored.name);assert.equal(o1.draft.dirty(draft),false);
  o1.onConfirm=()=>o1.draft.set(draft,'name','确认期间的合成草稿');o1.answers.push(true);
  writes=o1.writes();await assert.rejects(o1.restoreBuiltinCard(),/草稿已改变/);o1.onConfirm=null;
  assert.equal(o1.writes(),writes);assert.deepEqual(plain(await o1.role('mizuki')),stored);
  assert.equal(o1.draft.view(draft).name,'确认期间的合成草稿');
 });
});

test('版本历史记不进去就整个中止；角色不存在时新建；回收站里的只放回角色库、不替换',async()=>{
 await withApp(async(env,o1)=>{
  const legacy=legacyBuiltin(env);await o1.put(legacy);await o1.play(legacy);
  const stored=plain(await o1.role('mizuki'));
  o1.failNextRoleWrite();o1.answers.push(true);
  await assert.rejects(o1.restoreBuiltinCard(),/已中止，角色没有被替换/);
  assert.deepEqual(plain(await o1.role('mizuki')),stored);
  assert.equal((await o1.history('mizuki')||[]).some(row=>row.source==='导入更新'),false);
  // 回收站里的内置角色：不新建、不替换、不询问。
  // O6 起内置卡可以删除，所以这个入口会把它从回收站放回角色库（只去掉回收站标记，设定不动）；O1 时这里只给提示。
  const archived={...stored,roleArchived:true};await o1.put(archived);
  const asked=o1.asked.length;await o1.restoreBuiltinCard();
  assert.equal(o1.asked.length,asked);assert.ok(env.toasts.at(-1).includes('回收站'));
  assert.deepEqual(plain(await o1.role('mizuki')),stored);
  assert.equal((await o1.history('mizuki')||[]).some(row=>row.source==='导入更新'),false);
 });
 await withApp(async(env,o1)=>{
  assert.equal(await o1.role('mizuki'),null);
  await o1.restoreBuiltinCard();
  const created=plain(await o1.role('mizuki')),fresh=plain(o1.defaultCharacter());
  assert.deepEqual({...created,createdAt:''},{...fresh,createdAt:''});assert.equal(o1.asked.length,0);
  assert.equal(o1.builtinCardCurrentO1(created),true);
 });
});

test('界面文字：入口在“备份与恢复”里；默认角色名和简介已换；不出现平台全称',()=>{
 const panel=HTML.match(/<section class="section" id="backupRecoverySettingsV030">[\s\S]*?<\/section>/)[0];
 assert.ok(panel.includes('<button id="restoreBuiltinCard">恢复内置示范卡</button>'));
 assert.equal(HTML.split('id="restoreBuiltinCard"').length,2);
 assert.ok(HTML.includes("$('restoreBuiltinCard').onclick=()=>runUI(restoreBuiltinCard);"));
 assert.ok(HTML.includes('<strong id="characterName">周迟</strong>'));
 assert.ok(HTML.includes("displayName:'周迟 · Zhou Chi'"));
 // 返工 1：专属简介的条件从 c.builtIn 改成 builtInCardLive(c)（派发单第 1 条）；旧写法不能再出现。
 assert.equal(HTML.split('desc.textContent=c.builtIn?').length,1);
 assert.equal(HTML.split('desc.textContent=builtInCardLive(c)?').length,2);
 const blurb=HTML.match(/desc\.textContent=builtInCardLive\(c\)\?'([^']*)':/)[1];
 assert.ok(Array.from(blurb).length<=20&&/[一-鿿]/.test(blurb),blurb);
 const source=fs.readFileSync(path.join(REPO,'src/app/builtin_restore.js'),'utf8');
 assert.ok(!/ourdream/i.test(source));
 assert.ok(HTML.includes(source.trim().split('\n').at(-1)));
});

test('demo WebP avatars, old records and explicit restore',async()=>{
 await withApp(async(env,o1)=>{
  const fresh=plain(o1.defaultCharacter());
  assert.match(fresh.avatar,/^data:image\/webp;base64,UklGR/);
  const old={...fresh,avatar:''};
  await o1.put(old);
  assert.equal(o1.builtinCardCurrentO1(old),false);
  await o1.restoreBuiltinCard();
  assert.deepEqual(plain(await o1.role(old.id)),old);
  o1.answers.push(true);
  await o1.restoreBuiltinCard();
  assert.equal((await o1.role(old.id)).avatar,fresh.avatar);
  for(const lang of ['zh','en']){
   const role=plain(await o1.neena(lang));
   assert.match(role.avatar,/^data:image\/webp;base64,UklGR/);
   assert.notEqual(role.avatar,fresh.avatar);
   role.avatar='';
   await o1.put(role);
   o1.answers.push(true);
   const other=await o1.neena(lang);
   assert.notEqual(other.id,role.id);
   assert.deepEqual(plain(await o1.role(role.id)),role);
  }
 });
});
