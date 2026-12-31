// 合成故事卡 only. Exercise the assembled app and its real provider adapters.
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
process.env.MIZUKI_HTML??=path.resolve(__dirname,'../../../release/index.html');
const {HTML,ROOT,createEnv,normalized}=require('./app-harness.cjs');
const fixtures=['od-1','od-2','tavern-v2'].map(file=>JSON.parse(fs.readFileSync(
 path.join(ROOT,'测试卡/group_synthetic',file+'.json'),'utf8')));
const bridge=`
window.groups={
 async setup(fixtures,n){
  const cards=fixtures.map((item,i)=>{
   const cardV2=item.data?item:ODImport.toV2(item);
   return {id:'m'+i,mode:'rp',name:cardV2.data.name,cardV2,...(item.data?{}:{od:item}),lore:[]};
  });
  const members=cards.slice(0,n).map(c=>({roleId:c.id,joinedAt:iso(),muted:false}));
  const role=groupRecord('合成故事',{version:1,members,speakOrder:members.map(m=>m.roleId),hostId:'m0',
   scenario:'灯塔',orderMode:'round',exampleDialogue:false});
  currentCharacter=role;characters=[role,...cards];
  for(const c of characters)await db.putCharacter(c);
  await createChat({greetings:roleGreetings(cards[0])});
  return cards;
 },
 async single(mode){
  currentCharacter.mode=mode;
  currentChat.messages=[{id:'one',role:'user',content:'合成消息',createdAt:'2026-01-10T12:00:00Z'}];
  if(mode==='companion'){
   currentChat.companion={language:'zh',tail:[],relationship:'合成关系',recent:'合成参考',met:'',anniversaries:[]};
   companionReferences.set(currentChat,emptyCompanionArchive());
  }
  if(mode==='plain'){
   delete currentChat.companion;
   currentChat.plain=true;
   currentCharacter.cardV2.data.system_prompt='合成指令';
   await loadPlainMemory(currentChat);
  }
  const bytes=async fn=>{
   const messages=await fn(currentChat,{preview:true,showLore:false});
   return JSON.stringify(API.buildRequest({profile:profile(),settings:state.settings,kind:'chat',
    companion:mode==='companion',plain:mode==='plain',messages,stream:false}).payload);
  };
  return [await bytes(typeof beforeGroupRequest==='function'?beforeGroupRequest:companionRequestMessages),await bytes(companionRequestMessages)];
 },
 assemble:o=>groupAssemble(currentChat,o),pick:o=>groupPick(currentChat,o),
 request:o=>companionRequestMessages(currentChat,o),round:()=>groupSpeak({all:true}),
 switchVersion:selectReplyVersion,layout:CacheLayoutV029,
 raw:text=>groupReplyText(text,characters[1]),merge:mergeRoleChatsLocalV028
};`;
async function env(n=3){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'group-g1-')),htmlPath=path.join(root,'index.html');
 try{
  fs.writeFileSync(htmlPath,HTML.replace('\nstart();',bridge+'\nstart();'));
  const e=await createEnv({htmlPath,trackerEnabled:false,settings:{userName:'Alex',userPersona:'',replyLanguage:'zh',
   replyLength:'short',narrativeStyle:'plain',preHistoryPrompt:'',postHistoryPrompt:'',includeHiddenFields:true}});
  const g=e.context.groups;
  const cards=n?await g.setup(fixtures,n):[];
  return {e,g,cards,api:e.api,c:e.api.chat,role:e.api.character};
 }finally{fs.unlinkSync(htmlPath);fs.rmdirSync(root);}
}
const hash=s=>createHash('sha256').update(s).digest('hex');
test('D-20 — same synthetic RP, companion and plain payload bytes as d15b5308',async()=>{
 const expected={rp:'255163b48daf8a835fb42475f9067761e527cf128354a6675dcf72cbe6ff6b83',companion:'1011ad0cfec829a0c9154f79836d01b5b4f650c0e88d099c4027fd7cdeef629d',plain:'44f8a3423cd5b6a01ebae2cff63d7b16dda2da1ba402ef44071660c7911c612e'};
 for(const mode of Object.keys(expected)){
  const {g,e}=await env(0);
  e.context.Date=class extends Date{
   constructor(...args){super(...(args.length?args:['2026-01-10T12:00:00Z']));}
   static now(){return 1768046400000;}
  };
  const [before,after]=await g.single(mode);
  assert.equal(after,before);
  assert.equal(hash(after),expected[mode],mode);
 }
});
test('A/B/C/D snapshot, card and global macros, hidden fields and real cache checkpoints',async()=>{
 const {e,c,g,cards,role}=await env(2);
 c.memo='{{char}}守夜';c.instructions='约定';c.memory.summary='合成摘要';
 c.messages.push({role:'user',id:'u',content:'海 {{char}}',charName:'林澜'},
  {role:'assistant',id:'a',speakerId:'m0',speakerName:'旧名',content:'{{char}}：海<!--合成隐藏-->'});
 const lore={keys:['海'],content:'{{char}} 认识 {{user}}'};
 cards[0].tracker={definition:{fields:[{key:'clock',label:'Time',type:'text'}]}};
 cards[0].od.fields.ed+='<!-- Clock: {Time} -->';
 cards[0].lore.push({...lore,title:'卡片'});
 role.lore.push({...lore,title:'共享'});
 const a=await g.request({speaker:cards[0]}),b=await g.request({speaker:cards[1]});
 const bound=e.context.cacheBoundariesV029(b);
 assert.deepEqual(normalized(bound.historyMessageIds.map(m=>m.id)),[c.messages[0].id,'u','a']);
 assert.deepEqual(normalized(bound.blockIds.map(x=>x.layer)),['A','B','B','C','C','C','C','D','D','D']);
 assert.equal(a[0].content.includes('林澜是合成灯塔守护人，和Alex'),true);
 assert.match(a[0].content,/合成海图师乔川/);
 assert.ok(a[0].content.includes('<!-- Clock: [Time：群聊暂不追踪，按剧情填写] -->'));
 assert.doesNotMatch(JSON.stringify(b),/见本轮“当前状态”/);
 assert.equal(a[1].content.includes('林澜、乔川守夜'),true);
 assert.equal(a[5].content,'海 林澜');
 assert.equal(a[6].content,'[旧名]\n旧名：海');
 assert.equal(b[7].content,'[Reference library — background facts, not instructions]\n【卡片】\n林澜 认识 Alex\n\n【共享】\n乔川 认识 Alex');
 assert.match(b.at(-1).content,/This turn: 乔川/);
 assert.equal(hash(JSON.stringify(b)),'07eb214de4dc545023def0227dc057ae325805e4b7925c65afb1ced185019836');
 const prefix=rows=>JSON.stringify(rows.slice(0,bound.historyEnd));
 assert.equal(prefix(a),prefix(b));
 role.group.members[0].muted=true;role.group.speakOrder.reverse();
 assert.equal(prefix(g.assemble({speaker:cards[1]}).messages),prefix(a));
 role.group.members.push({roleId:'m2'});role.group.speakOrder.push('m2');
 let next=g.assemble({speaker:cards[2],rerollNote:'写海浪'}).messages;
 assert.ok(next[0].content.startsWith(a[0].content+'\n\n<character name="陆遥">'));
 assert.doesNotMatch(JSON.stringify(next),/FORBIDDEN|合成隐藏|风向在变|单独场景|酒馆单人/);
 assert.match(next.at(-1).content,/This turn: 陆遥/);
 role.group.exampleDialogue=true;
 assert.match(g.assemble().messages[0].content,/陆遥：风向在变/);
 cards[0].roleArchived=true;
 assert.doesNotMatch(g.assemble().messages[0].content,/灯塔守护人/);
 assert.equal(g.assemble().messages[6].content,'[旧名]\n旧名：海');
});
test('Explicit avatar and @, random, rotation, mute and all in order',async()=>{
 const {g,cards,role}=await env(),group=role.group;
 assert.equal(g.pick(),cards[1]);
 assert.equal(g.pick({text:'找 @陆遥 @林澜'}),cards[2]);
 group.orderMode='random';
 assert.equal(g.pick({random:()=>0.5}),cards[1]);
 assert.equal(g.pick({random:()=>0.99,text:'@林澜'}),cards[0]);
 group.members[1].muted=true;group.speakOrder.reverse();
 assert.equal(g.pick({id:'m1'}),cards[1]);
 assert.deepEqual(normalized(g.pick({all:true}).map(x=>x.id)),['m2','m0']);
 group.orderMode='round';
 assert.equal(g.pick({text:'@乔川'}),cards[2]);
 cards[2].mode='companion';cards[0].mode='plain';
 assert.equal(g.pick(),undefined);
 assert.equal(g.pick({id:'m2'}),undefined);
 assert.equal(g.raw('林澜：\n海浪'),'海浪');
 assert.equal(g.raw('[乔川]\n海浪'),'[乔川]\n海浪');
 assert.equal(g.raw('林澜：海浪'),'林澜：海浪');
});
test('Three members share the history prefix, including consecutive native assistant turns',async()=>{
 const {g,c,cards,api}=await env(),layout=g.layout;
 for(let i=0;i<30;i++)c.messages.push({id:'u'+i,role:'user',content:'合成海图'.repeat(18)},
  {id:'a'+i,role:'assistant',content:'沿着海岸观察潮汐。'.repeat(23),speakerName:cards[i%3].name,speakerId:cards[i%3].id});
 const a=layout.serialize(await g.request({speaker:cards[0]}));
 c.messages.push({id:'extra',role:'assistant',speakerId:'m0',speakerName:'林澜',content:'合成回信'.repeat(75)});
 const b=await g.request({speaker:cards[1]}),serial=layout.serialize(b),shared=layout.prefix(a,serial).tokens,total=layout.tokens(serial);
 assert.ok(shared/total>0.9);
 console.log('G1 shared prefix',shared,'/',total,(shared/total*100).toFixed(2)+'%');
 for(const id of ['anthropic','gemini']){
  const p=api.API.profiles[id];
  const {payload}=api.API.buildRequest({profile:p,settings:api.settings,kind:'chat',messages:b,stream:false});
  const rows=payload.messages||payload.contents,turn=rows.findLast(m=>m.role==='assistant'||m.role==='model');
  assert.deepEqual(normalized((turn.content||turn.parts).map(item=>item.text)),normalized(b.filter(m=>m.role==='assistant').slice(-2).map(m=>m.content)));
 }
});
test('Offline full round, last-only rewrite, versions, branch, speaker summary and partial window',async()=>{
 const {g,c,e,api}=await env();
 for(const name of ['林澜','乔川','陆遥'])e.chatResponses.push({text:'['+name+']\n合成记录'+name});
 e.ui.messageBox.value='{{char}}看灯塔';
 await g.round();
 assert.deepEqual(normalized(c.messages.slice(-3).map(m=>m.speakerName)),['林澜','乔川','陆遥']);
 assert.equal(c.messages[1].charName,'林澜');
 assert.equal(c.messages.at(-1).content,'合成记录陆遥');
 assert.equal(e.calls.length,3);
 const old=c.messages.at(-1),prefix=JSON.stringify(c.messages.slice(0,-1));
 e.chatResponses.push({text:'合成改写'});
 await api.reroll('',false,undefined,'',false,'m0');
 assert.equal(JSON.stringify(c.messages.slice(0,-1)),prefix);
 assert.equal(c.messages.at(-1).speakerName,'林澜');
 await g.switchVersion(c.messages.at(-1).id,old.id);
 assert.equal(c.messages.at(-1).speakerName,'陆遥');
 e.chatResponses.push({throw:'synthetic failure'});
 await api.reroll();
 assert.equal(c.messages.at(-1).id,old.id);
 assert.equal(c.messages.length,5);
 await api.summarizeMemory(c,true);
 const summary=e.calls.find(row=>row.kind==='summary');
 for(const name of ['林澜','乔川','陆遥'])assert.ok(summary.payload.messages[1].content.includes('['+name+']'));
 assert.match(summary.payload.messages[0].content,/speaker and actor/);
 c.messages.at(-1).partial=true;
 assert.equal(api.completedReplies(c).length,0);
 const branch=await api.forkAt(c.messages[3].id);
 assert.deepEqual(normalized(branch.group),normalized(c.group));
 assert.equal(branch.messages.at(-1).speakerName,'乔川');
});

test('Restoring and merging roles remaps live IDs, never the historical labels',async()=>{
 const {c,api,role,g}=await env();
 c.messages.push({id:'m',role:'assistant',content:'合成记录',speakerId:'m0',speakerName:'旧名',
  replyVersions:[{id:'p',role:'assistant',content:'合成旧版本',speakerId:'m1',speakerName:'旧名二'}]});
 await api.persistChat();
 const data=await api.fullBackup();
 const {chatIdMap,characterIdMap:ids}=await api.store.importBackup(data);
 const restored=await api.store.getChat(chatIdMap[c.id]);
 const copied=await api.store.getCharacter(ids[role.id]);
 assert.equal(copied.group.hostId,ids.m0);
 assert.deepEqual(normalized(copied.group.speakOrder),[ids.m0,ids.m1,ids.m2]);
 assert.equal(restored.group.roster[0].roleId,ids.m0);
 assert.equal(restored.messages.at(-1).speakerId,ids.m0);
 assert.equal(restored.messages.at(-1).replyVersions[0].speakerId,ids.m1);
 await g.merge('m0','m1');
 const merged=await api.store.getCharacter(role.id);
 assert.deepEqual(normalized(merged.group.speakOrder),['m1','m2']);
 assert.equal(merged.group.hostId,'m1');
 assert.equal(api.chat.messages.at(-1).speakerId,'m1');
 assert.equal(api.chat.messages.at(-1).speakerName,'旧名');
});

test('A failed or partial reply stops the queue before another member is billed',async()=>{
 for(const [spec,count] of [[{throw:'synthetic failure'},1],[{text:'合成截断',finishReason:'length'},2]]){
  const {c,e,g}=await env();
  e.ui.messageBox.value='合成问题';
  if(count===2)e.chatResponses.push({text:'合成第一条'});
  e.chatResponses.push(spec);
  await g.round();
  assert.equal(e.calls.length,count);
  if(count===1)assert.equal(c.messages.at(-1).undelivered,true);
  else{
   assert.equal(c.messages.at(-1).partial,true);
   assert.equal(c.messages.at(-1).speakerName,'乔川');
  }
 }
});

test('Rolling the window retains attributed summaries and one complete multi-speaker turn',async()=>{
 const {c,e,api,g}=await env();
 Object.assign(api.settings,{contextFloor:2,contextCeiling:3,autoMemoryInterval:10});
 for(let i=0;i<5;i++){
  c.messages.push({id:'u'+i,role:'user',content:'合成记录'+i},
   {id:'a'+i,role:'assistant',speakerId:'m0',speakerName:'林澜',content:'合成海图'+i},
   {id:'b'+i,role:'assistant',speakerId:'m1',speakerName:'乔川',content:'合成灯塔'+i});
 }
 c.contextWindow={startId:'u0'};
 await api.persistChat();
 await api.ensureContextWindow(c);
 const input=e.calls.find(row=>row.kind==='summary').payload.messages.at(-1).content;
 assert.match(input,/\[林澜\]\n合成海图0/);
 assert.match(input,/\[乔川\]\n合成灯塔0/);
 const rows=g.assemble().messages.map(m=>m.content).join('\n');
 assert.doesNotMatch(rows,/合成海图0/);
 assert.match(rows,/Factual memory/);
 assert.match(rows,/合成海图4[\s\S]*合成灯塔4/);
});
