/* O6：首发前小修（外部盲审）。第 1、2、3、4、7、8 条的 Node 用例。
 * 只用 Lina 合成卡和内置公开示范卡（周迟）；假 key；fetch、DOM、IndexedDB 都是测试替身，不代替浏览器验收。
 * 第 5、6 条（界面尺寸、toast 位置）只能在真实浏览器里量，见 browser_v030_o6_prerelease.py。
 */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createEnv,HTML_PATH,HTML,MemoryDatabase,normalized}=require('./app-harness.cjs');
const plain=value=>JSON.parse(JSON.stringify(value));

// 这段在 start() 之前执行：此时 showError / showToast 还是成品里的原函数（测试台稍后才换成记录用的替身）。
const bridge=`
 window.o6=(()=>{
  const real={showError,showToast};
  const has=name=>{try{return typeof eval(name)==='function'}catch{return false}};
  const answers=[],asked=[];
  function arm(){
   siteConfirm=async(text,title,label)=>{asked.push({text,title,label});return answers.length?answers.shift():true;};
   reloadCharacters=async()=>{characters=await db.listCharacters();};renderCharacterSettings=()=>{};wsRender=async()=>{};wsGo=async()=>{};
   // 云端关联的扫描要用 IDBKeyRange 和游标，测试替身里没有；这里没有登录、没有任何云端关联，直接给空清单。
   if(typeof cardLifecycleBindingsV035==='function')cardLifecycleBindingsV035=async()=>[];
  }
  return {real,arm,answers,asked,has,
   call:(name,...args)=>eval(name)(...args),
   get chat(){return currentChat},get loading(){return loading},get uiReady(){return uiReady},set uiReady(v){uiReady=v},
   setCharacter:async role=>{await db.putCharacter(role);characters=await db.listCharacters();currentCharacter=await db.getCharacter(role.id);},
   role:id=>db.getCharacter(id),roles:()=>db.listCharacters(),meta:key=>db.getMeta(key),
   defaultCharacter,normalizeSettings,defaultSettings,appError,API,
   settings:values=>Object.assign(state.settings,values),
   stop:()=>activeRequest?.abort(),get active(){return !!activeRequest},
   attach:items=>setAttachmentItems(currentChat,items),
   jobs:()=>[...diceJobs.values()],
   // 给当前角色装一张骰子表，并为当前对话准备好世界状态（和 actors-runtime 测试的做法相同）。
   installWorld:async table=>{currentCharacter.cardV2.data.extensions??={};currentCharacter.cardV2.data.extensions[worldKey]=clone(table);await db.putCharacter(currentCharacter);currentCharacter=await diceMigrate(currentCharacter);worldInitial(currentChat,worldTable());worldReplay(currentChat);await persistChat(currentChat)},
   // 换成陪伴模式的 Lina 合成角色，开一段新的陪伴对话。
   companion:async()=>{const role={...clone(currentCharacter),id:'lina-companion-o6',mode:'companion',tracker:{...clone(currentCharacter.tracker),enabled:false}};await db.putCharacter(role);characters=await db.listCharacters();currentCharacter=await db.getCharacter(role.id);currentChat=null;await createChat();return currentChat},
   doc:document,el:id=>$(id)};
 })();\n`;

async function withApp(run,options={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'o6-')),file=path.join(dir,'index.html');
 try{
  const source=fs.readFileSync(HTML_PATH,'utf8');assert.ok(source.includes('\nstart();'),'bootstrap marker');
  fs.writeFileSync(file,source.replace('\nstart();',bridge+'\nstart();'));
  const env=await createEnv({htmlPath:file,...options});
  env.context.o6.arm();
  return await run(env,env.context.o6);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
const chatCalls=env=>env.calls.filter(call=>call.kind==='chat');
const roles=messages=>messages.map(m=>m.role);
function noConsecutiveUsers(messages){for(let i=1;i<messages.length;i++)assert.ok(!(messages[i].role==='user'&&messages[i-1].role==='user'),'consecutive user messages at '+i);}
const stored=env=>plain([...env.db.maps.chats.values()].find(chat=>chat.id===env.api.chat.id));
const users=chat=>chat.messages.filter(m=>m.role==='user');
const fail=env=>env.chatResponses.push({status:503,error:'合成的服务端失败'});

/* ---------- 第 2 条 ---------- */

test('第 2 条：连续三次发送失败后，第四次请求里没有连续的 user，也不含前三条；请求与“从没失败过”逐字节相同',async()=>{
 // 对照：没有失败过的同一段对话。
 const reference=await withApp(async env=>{
  await env.send('先打个招呼');await env.send('第四条：真正要说的话');
  return {chat:chatCalls(env).at(-1).rawRequest,tracker:env.calls.filter(c=>c.kind==='tracker-user').at(-1).rawRequest,values:env.values()};
 });
 await withApp(async(env,o6)=>{
  await env.send('先打个招呼');
  const afterFirst=env.values(),chatId=env.api.chat.id;
  for(const [index,text] of ['失败一','失败二','失败三'].entries()){
   fail(env);await env.send(text);
   assert.equal(env.errors.length,index+1,'each failure is reported once');
   const last=env.api.chat.messages.at(-1);
   assert.equal(last.role,'user');assert.equal(last.content,text);assert.equal(last.undelivered,true,'the failed message stays in the chat, marked');
   assert.equal(stored(env).messages.at(-1).undelivered,true,'the mark is saved');
   assert.equal(o6.loading,false);
  }
  // 每次新发送前，上一条未送达的已经移出 messages，所以这里只剩最后一条。
  assert.deepEqual(plain(users(env.api.chat).map(m=>m.content)),['先打个招呼','失败三']);
  assert.deepEqual(plain(env.api.chat.undelivered.map(row=>row.content)),['失败一','失败二']);
  await env.send('第四条：真正要说的话');
  const request=chatCalls(env).at(-1);
  noConsecutiveUsers(request.payload.messages);
  for(const text of ['失败一','失败二','失败三'])assert.ok(!request.rawRequest.includes(text),text+' must not be sent');
  assert.equal(request.rawRequest,reference.chat,'chat request bytes equal the never-failed conversation');
  assert.equal(env.calls.filter(c=>c.kind==='tracker-user').at(-1).rawRequest,reference.tracker,'state request bytes equal the never-failed conversation');
  assert.deepEqual(env.values(),reference.values);
  const chat=env.api.chat;
  assert.equal(chat.id,chatId);
  assert.deepEqual(plain(roles(chat.messages.filter(m=>m.kind!=='greeting'))),['user','assistant','user','assistant']);
  assert.ok(chat.messages.every(m=>!m.undelivered));
  assert.deepEqual(plain(chat.undelivered.map(row=>row.content)),['失败一','失败二','失败三']);
  assert.deepEqual(stored(env).undelivered.map(row=>row.content),['失败一','失败二','失败三']);
  assert.notDeepEqual(afterFirst,null);
 });
});

test('第 2 条：「重试」用原来那条消息重新生成，不新增消息；成功后标记去掉，请求与一次成功的发送逐字节相同',async()=>{
 const reference=await withApp(async env=>{await env.send('先打个招呼');await env.send('想再问一件事');return chatCalls(env).at(-1).rawRequest;});
 await withApp(async(env,o6)=>{
  await env.send('先打个招呼');
  fail(env);await env.send('想再问一件事');
  const failed=env.api.chat.messages.at(-1),count=env.api.chat.messages.length;
  assert.equal(failed.undelivered,true);
  // 再失败一次：还是同一条，仍然标着。
  fail(env);await o6.call('retryUndeliveredV030',failed.id);
  assert.equal(env.api.chat.messages.length,count);assert.equal(env.api.chat.messages.at(-1).id,failed.id);assert.equal(env.api.chat.messages.at(-1).undelivered,true);
  await o6.call('retryUndeliveredV030',failed.id);
  const chat=env.api.chat;
  assert.equal(chat.messages.length,count+1);assert.equal(chat.messages.at(-2).id,failed.id);assert.equal(chat.messages.at(-1).role,'assistant');
  assert.equal(users(chat).filter(m=>m.content==='想再问一件事').length,1,'no duplicate user message');
  assert.ok(!('undelivered' in chat.messages.at(-2)));assert.ok(!('undelivered' in chat));
  assert.ok(!JSON.stringify(stored(env)).includes('undelivered'));
  noConsecutiveUsers(chatCalls(env).at(-1).payload.messages);
  assert.equal(chatCalls(env).at(-1).rawRequest,reference);
 });
});

test('第 2 条：「删除」去掉未送达的消息并回滚状态；移出去的那几条也能删除或重发（重发沿用原 id，只有一条）',async()=>{
 await withApp(async(env,o6)=>{
  await env.send('先打个招呼');
  const values=env.values(),count=env.api.chat.messages.length;
  fail(env);await env.send('这条会被删掉');
  const failed=env.api.chat.messages.at(-1);
  // 取消确认：什么都不变。
  o6.answers.push(false);await o6.call('deleteUndeliveredV030',failed.id);
  assert.equal(env.api.chat.messages.at(-1).id,failed.id);
  await o6.call('deleteUndeliveredV030',failed.id);
  assert.equal(env.api.chat.messages.length,count);assert.equal(env.api.chat.messages.at(-1).role,'assistant');
  assert.deepEqual(env.values(),values,'state is back to the last settled reply');
  assert.ok(!JSON.stringify(stored(env)).includes('这条会被删掉'));
  // 两条失败，第二条发出时第一条被移出去；再成功一条。
  fail(env);await env.send('移出去的甲');
  const first=env.api.chat.messages.at(-1).id;
  fail(env);await env.send('移出去的乙');
  await env.send('正常的一条');
  assert.deepEqual(plain(env.api.chat.undelivered.map(row=>row.content)),['移出去的甲','移出去的乙']);
  const second=env.api.chat.undelivered[1].id;
  await o6.call('deleteUndeliveredV030',second);
  assert.deepEqual(plain(env.api.chat.undelivered.map(row=>row.id)),[first]);
  const before=env.api.chat.messages.length;
  await o6.call('retryUndeliveredV030',first);
  const chat=env.api.chat;
  assert.equal(chat.messages.length,before+2);assert.equal(chat.messages.at(-2).id,first);assert.equal(chat.messages.at(-2).content,'移出去的甲');assert.equal(chat.messages.at(-1).role,'assistant');
  assert.ok(!('undelivered' in chat));
  const request=chatCalls(env).at(-1);noConsecutiveUsers(request.payload.messages);
  assert.ok(request.rawRequest.includes('移出去的甲'));assert.ok(!request.rawRequest.includes('移出去的乙'));
  assert.equal(env.dom.getElementById('messageBox').value,'','resending does not touch the composer');
 });
});

test('第 2 条：断流保留已收到的文字——行为不变，用户消息不标未送达；正常对话里不出现新字段',async()=>{
 await withApp(async env=>{
  await env.send('先打个招呼');
  assert.ok(!JSON.stringify(stored(env)).includes('undelivered'));
  env.chatResponses.push({sseIncomplete:true,text:'断流前收到的半句'});
  await env.send('这条会断流');
  const chat=env.api.chat,partial=chat.messages.at(-1);
  assert.equal(partial.role,'assistant');assert.equal(partial.partial,true);assert.equal(partial.interrupted,true);assert.equal(partial.content,'断流前收到的半句');
  assert.ok(!('undelivered' in chat.messages.at(-2)));
  assert.ok(!JSON.stringify(stored(env)).includes('undelivered'));
  // 继续生成仍然可用。
  env.chatResponses.push({sse:true,text:'接上的后半句'});
  await env.api.generate('continue');
  assert.equal(env.api.chat.messages.at(-1).partial,false);assert.ok(env.api.chat.messages.at(-1).content.includes('断流前收到的半句'));
 },{settings:{streaming:true}});
});

/* ---------- 第 2 条：裁定后的补充 ---------- */

test('第 2 条：两种标签——接口 / 网络错误是“未送达”；拒答不重试、没有正文是“没有得到回复”',async()=>{
 await withApp(async env=>{
  await env.send('先打个招呼');
  fail(env);await env.send('接口失败的一条');
  let last=env.api.chat.messages.at(-1);
  assert.equal(last.undelivered,true);assert.ok(!('undeliveredKind' in last),'an interface error is plain 未送达');
  env.chatResponses.push({text:"I'm sorry, but I can't help with that request."});
  await env.send('会被拒答的一条');
  last=env.api.chat.messages.at(-1);
  assert.equal(last.content,'会被拒答的一条');assert.equal(last.undelivered,true);assert.equal(last.undeliveredKind,'noreply');
  assert.equal(env.errors.at(-1).code,'REFUSAL');
  env.chatResponses.push({text:''});
  await env.send('没有正文的一条');
  last=env.api.chat.messages.at(-1);
  assert.equal(last.content,'没有正文的一条');assert.equal(last.undelivered,true);assert.equal(last.undeliveredKind,'noreply');
  assert.deepEqual(plain(env.api.chat.undelivered.map(row=>[row.content,row.kind||''])),[['接口失败的一条',''],['会被拒答的一条','noreply']]);
  await env.send('正常的一条');
  noConsecutiveUsers(chatCalls(env).at(-1).payload.messages);
  assert.ok(!JSON.stringify(plain(env.api.chat.messages)).includes('undelivered'));
 },{settings:{refusalRetry:'off'}});
 for(const text of ["const undeliveredLabelV030=kind=>kind==='noreply'?'没有得到回复':'未送达';","'这条没有得到回复。':'这条没有送达。'","(entry.kind==='noreply'?'这条没有得到回复':'这条没有送达')+'，之后的对话里不包含它。'"])assert.ok(HTML.includes(text),text);
});

test('第 2 条：按了停止且一个字都没收到，也标出来（没有得到回复）；下一次请求与“从没失败过”逐字节相同',async()=>{
 const reference=await withApp(async env=>{await env.send('先打个招呼');await env.send('第二条：真正要说的话');return chatCalls(env).at(-1).rawRequest;});
 await withApp(async(env,o6)=>{
  await env.send('先打个招呼');
  // 聊天请求挂起，直到被中止；状态请求照常返回。
  const prior=env.context.fetch;let held=false;
  env.context.fetch=(url,opts)=>{
   const first=JSON.parse(opts.body).messages[0]?.content||'';
   if(String(first).startsWith('You update an external fictional state tracker.'))return prior(url,opts);
   held=true;return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError')),{once:true}));
  };
  const sending=env.send('会被停止的一条');
  for(let i=0;i<400&&!held;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(held,true);o6.stop();await sending;
  env.context.fetch=prior;
  assert.equal(o6.loading,false);assert.equal(env.toasts.at(-1),'已停止，这次没有得到回复。');assert.equal(env.errors.length,0,'stopping is not an error');
  const last=env.api.chat.messages.at(-1);
  assert.equal(last.content,'会被停止的一条');assert.equal(last.undelivered,true);assert.equal(last.undeliveredKind,'noreply');
  await env.send('第二条：真正要说的话');
  const request=chatCalls(env).at(-1);
  noConsecutiveUsers(request.payload.messages);assert.ok(!request.rawRequest.includes('会被停止的一条'));
  assert.equal(request.rawRequest,reference);
  assert.deepEqual(plain(env.api.chat.undelivered.map(row=>[row.content,row.kind])),[['会被停止的一条','noreply']]);
 });
});

// 三种对话各比一次：失败一条再发下一条，与“从没失败过”相比，下一次发送直到聊天请求为止的全部请求（含辅助模型请求）逐字节相同。
function fixedDate(when){return class extends Date{constructor(...args){super(...(args.length?args:[when]));}static now(){return new Date(when).getTime();}};}
function deterministic(env){
 env.context.Date=fixedDate('2026-11-02T03:20:00+01:00');
 env.context.crypto.getRandomValues=view=>{view.fill(7);return view;};
 env.context.mzSessionId=()=>'o6-synthetic-session';
}
async function drain(o6){for(let n=0;n<10;n++){const jobs=o6.jobs();if(!jobs.length)return;await Promise.allSettled(jobs);}assert.equal(o6.jobs().length,0);}
// 从 from 起，到下一次聊天请求（含）为止。
function untilChat(env,from){const rows=env.calls.slice(from),end=rows.findIndex(call=>call.kind==='chat');assert.ok(end>=0,'a chat request was sent');return rows.slice(0,end+1).map(call=>({kind:call.kind,raw:call.rawRequest}));}
async function compareWithNeverFailed({prepare,failed,options={},check=()=>{}}){
 const run=withFailure=>withApp(async(env,o6)=>{
  deterministic(env);await prepare(env,o6);
  await env.send('先打个招呼');await drain(o6);
  if(withFailure){
   fail(env);if(o6.chat.companion)fail(env); // 首次请求和唯一一次网关重试都失败
   await failed(env,o6);await drain(o6);
   assert.equal(o6.chat.messages.at(-1).undelivered,true);
  }
  const from=env.calls.length;
  await env.send('第二条：真正要说的话');
  const rows=untilChat(env,from);
  if(withFailure){
   // 移出发生在这次发送的开头：消息数只多了这一轮，原来那条在 chat.undelivered 里。
   assert.equal(o6.chat.undelivered.length,1);
   assert.ok(o6.chat.messages.every(m=>!m.undelivered&&!('undeliveredPending' in m)));
  }
  await drain(o6);
  return {rows,env,o6};
 },options);
 const clean=await run(false),broken=await run(true);
 assert.deepEqual(broken.rows.map(row=>row.kind),clean.rows.map(row=>row.kind),'same requests, no extra auxiliary request');
 for(const [index,row] of clean.rows.entries())assert.equal(broken.rows[index].raw,row.raw,'request '+index+' ('+row.kind+') bytes');
 check(clean,broken);
 return {clean,broken};
}

test('第 2 条：开了骰子的对话——移出未送达的消息不重掷、不重算、不调用辅助模型；待用的骰子原样回来',async()=>{
 const table=()=>{const t=JSON.parse(fs.readFileSync(path.join(__dirname,'../测试卡/Lina_cases/lina-dice-v2.json'),'utf8'));t.items=[{...t.items[1],chance:100,cooldown:0}];return t;};
 const world=env=>env.calls.filter(call=>call.kind==='world').length;
 const prepare=async(env,o6)=>{
  const prior=env.context.fetch;let count=0;
  env.context.fetch=async(url,opts)=>{
   const packet=JSON.parse(opts.body),first=packet.messages?.[0]?.content||'';
   if(!String(first).startsWith('MIZUKI-DICE-v2'))return prior(url,opts);
   count++;env.calls.push({kind:'world',payload:normalized(packet),rawRequest:opts.body});
   const chosen=JSON.parse(packet.messages[2].content);
   return new Response(JSON.stringify({model:packet.model,choices:[{message:{content:'```json\n'+JSON.stringify({items:chosen.map(i=>({id:i.id,text:'补给船在远处鸣笛，记录 '+count+'。'}))})+'\n```'},finish_reason:'stop'}],usage:{prompt_tokens:700,completion_tokens:80,total_tokens:780}}),{status:200,headers:{'content-type':'application/json'}});
  };
  await o6.installWorld(table());
 };
 // 单独一轮：直接调用移出，核对状态和请求数。
 await withApp(async(env,o6)=>{
  deterministic(env);await prepare(env,o6);
  await env.send('先打个招呼');await drain(o6);
  const pending=plain(o6.chat.pending),state=plain(o6.chat.world),values=env.values(),count=o6.chat.messages.length;
  assert.ok(pending?.items?.length,'dice are staged and waiting for the next message');
  fail(env);await env.send('会失败的一条');await drain(o6);
  const failed=o6.chat.messages.at(-1);
  assert.equal(failed.undelivered,true);assert.ok(failed.dice?.length,'the dice were consumed by the failed message');
  assert.deepEqual(plain(failed.undeliveredPending),pending,'the pre-send dice are kept with the message');
  const calls=env.calls.length;
  assert.equal(await o6.call('parkUndeliveredV030',o6.chat),true);await drain(o6);
  assert.equal(env.calls.length,calls,'moving the message out sends nothing');
  assert.deepEqual(plain(o6.chat.pending),pending);assert.deepEqual(plain(o6.chat.world),state);assert.deepEqual(env.values(),values);
  assert.equal(o6.chat.messages.length,count);assert.ok(!JSON.stringify(plain(o6.chat.messages)).includes('会失败的一条'));
  assert.ok(!('dice' in o6.chat.undelivered[0]),'the consumed dice left with the message');
 });
 const {clean,broken}=await compareWithNeverFailed({prepare,failed:env=>env.send('会失败的一条')});
 assert.ok(clean.rows.at(-1).raw.includes('补给船在远处鸣笛'),'the staged dice reach the next request');
 assert.equal(clean.rows.filter(row=>row.kind==='world').length,0);assert.equal(broken.rows.filter(row=>row.kind==='world').length,0);
 // 整段对话里，失败的那一轮没有多出任何世界 / 骰子请求。
 assert.equal(world(broken.env),world(clean.env));
});

test('第 2 条：陪伴对话——未送达的消息移出后，下一次请求与“从没失败过”逐字节相同，没有多余的辅助请求',async()=>{
 const {clean}=await compareWithNeverFailed({prepare:async(env,o6)=>{const chat=await o6.companion();assert.ok(chat.companion,'a companion conversation');},failed:env=>env.send('会失败的一条')});
 assert.ok(clean.rows.at(-1).raw.includes('第二条：真正要说的话'));
});

test('第 2 条：带附件的消息——未送达后移出，附件跟着保留在 chat.undelivered；下一次请求与“从没失败过”逐字节相同',async()=>{
 const note={id:'synthetic-note',kind:'text',name:'合成笔记.txt',size:36,text:'合成附件：灯塔值班表第三页。',chars:14};
 const {broken}=await compareWithNeverFailed({prepare:async()=>{},failed:async(env,o6)=>{o6.attach([plain(note)]);await env.send('带附件、会失败的一条');
  const failed=o6.chat.messages.at(-1);assert.equal(failed.attachments.length,1);
  assert.ok(chatCalls(env).at(-1).rawRequest.includes('灯塔值班表第三页'),'the attachment was part of the failed request');}});
 const parked=plain(broken.o6.chat.undelivered[0]);
 assert.equal(parked.content,'带附件、会失败的一条');assert.deepEqual(parked.attachments,[note]);
 assert.ok(!broken.rows.at(-1).raw.includes('灯塔值班表第三页'));
});

/* ---------- 第 1 条 ---------- */

test('第 1 条：内置卡可以移入回收站；记录仍在库里，所以启动时不会补建；「恢复内置示范卡」把它放回来',async()=>{
 assert.ok(HTML.includes("if(!(await db.getCharacter('mizuki')))await db.putCharacter(defaultCharacter());"),'start-up still creates the built-in only when no record exists');
 assert.ok(!HTML.includes("if(!c.builtIn)wsButton(menu,'删除角色'"),'the 更多 menu offers 删除角色 for the built-in role as well');
 assert.ok(HTML.includes("wsButton(wsActionGroup(menu),t('删除角色'),()=>archiveRoleV023(c),'danger');"));
 assert.ok(HTML.includes('这是内置示范卡，也可以在 设置 → 备份与恢复 里恢复内置示范卡。'));
 await withApp(async(env,o6)=>{
  const builtin=plain(o6.defaultCharacter());
  await o6.setCharacter(builtin);
  const role=await o6.role('mizuki'),expected=await o6.call('roleLifecycleExpectedV035',role);
  assert.equal(await o6.call('archiveLocalRoleV035',role,expected),true);
  const archived=plain(await o6.role('mizuki'));
  assert.ok(archived,'the record stays in the store');assert.ok(archived.roleArchived,'marked as in the recycle bin');assert.equal(archived.builtIn,true);
  assert.deepEqual({...archived,roleArchived:undefined},{...builtin,roleArchived:undefined},'nothing else changed');
  // 回收站清单的筛选条件：内置卡也列出来。
  assert.ok(HTML.includes('.filter(role=>role.roleArchived);'));assert.ok(!HTML.includes('role.roleArchived&&!role.builtIn'));
  // 恢复入口：从回收站放回角色库，不询问、不替换设定。
  const asked=o6.asked.length;
  await o6.call('restoreBuiltinCard');
  const back=plain(await o6.role('mizuki'));
  assert.ok(!('roleArchived' in back));assert.deepEqual(back,builtin);assert.equal(o6.asked.length,asked);
  assert.ok(env.toasts.at(-1).includes('从回收站恢复'));
  assert.equal(await o6.meta('builtInDismissed'),undefined,'no dismissal flag is needed or written');
  // 回收站自己的「恢复角色」同样可用。
  const again=await o6.role('mizuki');
  await o6.call('archiveLocalRoleV035',again,await o6.call('roleLifecycleExpectedV035',again));
  await o6.call('restoreLocalRoleV035',await o6.role('mizuki'));
  assert.ok(!('roleArchived' in plain(await o6.role('mizuki'))));
 });
});

test('第 1 条：新对话的兜底角色不会选中回收站里的内置卡',async()=>{
 await withApp(async(env,o6)=>{
  const builtin=plain(o6.defaultCharacter());await o6.setCharacter(builtin);
  const role=await o6.role('mizuki');await o6.call('archiveLocalRoleV035',role,await o6.call('roleLifecycleExpectedV035',role));
  assert.ok(HTML.includes("characters.find(c=>c.id==='mizuki'&&!c.roleArchived)||characters.find(c=>!c.roleArchived)||characters[0]"));
 });
});

/* ---------- 第 3 条 ---------- */

test('第 3 条：表单校验错误在输入框旁提示并把焦点移过去，不弹通用错误框',async()=>{
 await withApp(async(env,o6)=>{
  assert.ok(o6.has('fieldError'),'fieldError exists');
  const document=o6.doc,dialog=o6.el('errorDialog');
  const form=document.createElement('div');form._root=true;
  const label=document.createElement('label'),input=document.createElement('input');label.append(input);form.append(label);
  let focused=0;input.focus=()=>{focused++};
  // 没填名字就点「新建空白角色」：roleCreate 抛出带输入框的校验错误。
  const error=await o6.call('roleCreate','simple','   ','rp',input).then(()=>null,e=>e);
  assert.ok(error);assert.equal(error.code,'FIELD');assert.equal(error.field,input);assert.equal(error.message,'请输入角色名字。');
  assert.equal((await o6.roles()).filter(r=>r.id!=='lina').length,0,'nothing was created');
  o6.real.showError(error);
  assert.notEqual(dialog.open,true,'the generic error dialog stays closed');
  const hint=label.querySelector('.field-error-v030');
  assert.ok(hint);assert.equal(hint.textContent,'请输入角色名字。');assert.equal(hint.getAttribute('role'),'alert');
  assert.equal(input.getAttribute('aria-invalid'),'true');assert.equal(input.getAttribute('aria-describedby'),hint.id);assert.equal(focused,1);
  // 再报一次不叠加；开始输入后提示消失。
  o6.real.showError(error);assert.equal(label.querySelectorAll('.field-error-v030').length,1);
  for(const listener of [...input.listeners.input||[]])listener({target:input});
  assert.equal(label.querySelectorAll('.field-error-v030').length,0);
  // 找不到输入框时退回 toast，仍然不弹错误框。
  o6.real.showError(o6.call('fieldError','请填写数字；空白不会自动变成 0。'));
  assert.notEqual(dialog.open,true);assert.equal(env.toasts.at(-1),'请填写数字；空白不会自动变成 0。');
 });
 // 改成就地提示的校验点都在成品里。
 for(const text of ["throw fieldError('请输入角色名字。',field)","throw fieldError('角色名字不能为空。',name)","throw fieldError('请给角色起个名字。','icName')","throw fieldError('请填写角色名字。','odi_name')","throw fieldError('角色名字不能为空。','odc_name')","throw fieldError('请填写样本。',area)","throw fieldError('请填写角色名字。',name)","roleCreate(template.value,name.value,selected,name,editor.settings)"])
  assert.ok(HTML.includes(text),text);
 for(const id of ['icName','icDef','odi_name','odc_name'])assert.equal(HTML.split('id="'+id+'"').length,2,id);
});

test('第 3 条：通用错误框里的「打开连接设置」只在和连接有关的错误时出现',async()=>{
 await withApp(async(env,o6)=>{
  const {API,appError}=o6,button=o6.el('errorSettings'),dialog=o6.el('errorDialog');
  const visible=error=>{dialog.open=false;button.hidden=false;o6.real.showError(error);assert.equal(dialog.open,true);return !button.hidden;};
  // 与连接有关：缺 Key、鉴权、网络、接口地址或模型 ID、配置。
  assert.equal(visible(appError('还没有填写 API Key。请到设置里的“连接模型”粘贴 Key，然后点“测试连接”。','CONNECTION')),true);
  assert.equal(visible(new API.ApiError(401,'Unauthorized','bad key')),true);
  assert.equal(visible(new API.ApiError(404,'model not found','no such model')),true);
  assert.equal(visible(new API.ApiError(0,'Failed to fetch','network','network')),true);
  assert.equal(visible(new API.ApiError(0,'缺少接口地址','','configuration')),true);
  // 与连接无关：普通应用错误、存储、拒答、服务端繁忙、限流、断流。
  assert.equal(visible(appError('整理还没有完成。')),false);
  assert.equal(visible(appError('本地保存失败。','STORAGE')),false);
  assert.equal(visible(appError('模型没有给出可用正文，这次没有重试。','REFUSAL')),false);
  assert.equal(visible(new API.ApiError(503,'busy','upstream busy')),false);
  assert.equal(visible(new API.ApiError(429,'slow down','rate limit')),false);
  assert.equal(visible(new API.ApiError(0,'stream ended','','incomplete_stream')),false);
  assert.equal(visible(Object.assign(Error('unexpected'),{name:'TypeError'})),false);
 });
 assert.ok(HTML.includes("showError(appError('还没有填写 API Key。请到设置里的“连接模型”粘贴 Key，然后点“测试连接”。','CONNECTION'))"));
});

/* ---------- 第 4 条 ---------- */

test('第 4 条：手动新建角色提示「已创建角色」；导入仍是「导入完成」',async()=>{
 await withApp(async(env,o6)=>{
  o6.settings({diceAutoAnalyze:false});
  await o6.call('roleCreate','simple','合成新角色','rp');
  assert.equal(env.toasts.at(-1),'已创建角色');
  const created=(await o6.roles()).find(role=>role.name==='合成新角色');assert.ok(created);assert.equal(created.versionSource,'新建空白');
  await o6.call('wsSelectRoleAfterImport',created.id);
  assert.equal(env.toasts.at(-1),'导入完成');
 });
 assert.ok(HTML.includes("showToast('导入完成'+trackerNote)"),'OD import keeps its wording');
});

/* ---------- 第 7 条 ---------- */

test('第 7 条：自动分析骰子——新安装默认关；已存的值不变；缺这个键的老设置按开',async()=>{
 await withApp(async(env,o6)=>{
  const {normalizeSettings,defaultSettings}=o6;
  assert.equal(defaultSettings.diceAutoAnalyze,false);
  assert.equal(normalizeSettings({}).diceAutoAnalyze,false,'no stored settings at all: new default');
  assert.equal(normalizeSettings().diceAutoAnalyze,false);
  assert.equal(normalizeSettings({provider:'deepseek'}).diceAutoAnalyze,true,'stored settings without the key come from an older version');
  assert.equal(normalizeSettings({},true).diceAutoAnalyze,true,'legacy migration without the key');
  assert.equal(normalizeSettings({provider:'deepseek',diceAutoAnalyze:false}).diceAutoAnalyze,false);
  assert.equal(normalizeSettings({provider:'deepseek',diceAutoAnalyze:true}).diceAutoAnalyze,true);
  // 归一化两次结果稳定。
  assert.equal(normalizeSettings(plain(normalizeSettings({provider:'deepseek'}))).diceAutoAnalyze,true);
  assert.equal(normalizeSettings(plain(normalizeSettings({}))).diceAutoAnalyze,false);
  // 全新安装：存储层先把整份默认设置写进库，所以读到的键是 false。
  const store=new env.context.MizukiStore(new MemoryDatabase());
  const result=await store.migrateLegacy({storageKey:'o6-fresh-install',defaultSettings:structuredClone(normalized(defaultSettings)),defaultCharacter:normalized(env.api.character),onBeforeMigration:async()=>{}});
  assert.equal(result.status,'fresh');
  const fresh=normalized(await store.getSettings());
  assert.equal(fresh.diceAutoAnalyze,false);assert.equal(normalizeSettings(fresh).diceAutoAnalyze,false);
  // 同一个库里是旧版本写下的设置（开着）：升级后仍然开着。
  await store.putSettings({...fresh,diceAutoAnalyze:true});
  assert.equal(normalizeSettings(normalized(await store.getSettings())).diceAutoAnalyze,true);
 });
 assert.ok(HTML.includes('<input type="checkbox" id="diceAutoAnalyze">导入或新建后在后台分析是否适合加骰子（会额外调用一次辅助模型；默认关闭）</label>'));
 assert.ok(HTML.includes("const boolFields=['showReplyUsage','webSearchEnabled','diceAutoAnalyze',"),'the frozen settings list already carries the key');
});

test('第 7 条：存了 true 的设置照旧发一次分析请求，且与缺键的老设置逐字节相同；关着时不发',async()=>{
 const analyze=env=>env.calls.filter(call=>String(call.payload.messages[0]?.content).startsWith('MIZUKI-DICE-ANALYZE-v2'));
 const settle=()=>new Promise(resolve=>setTimeout(resolve,150));
 const run=settings=>withApp(async(env,o6)=>{
  o6.uiReady=true;
  o6.call('diceAnalyze',plain(env.api.character));await settle();
  return {on:env.api.settings.diceAutoAnalyze,requests:analyze(env).map(call=>call.rawRequest)};
 },{settings});
 const explicit=await run({diceAutoAnalyze:true}),missing=await run({}),off=await run({diceAutoAnalyze:false});
 assert.equal(explicit.on,true);assert.equal(explicit.requests.length,1);
 assert.equal(missing.on,true,'the harness seeds stored settings without the key: old-user behaviour');
 assert.deepEqual(missing.requests,explicit.requests);
 assert.equal(off.on,false);assert.equal(off.requests.length,0);
});

/* ---------- 第 8 条 ---------- */

test('第 8 条：拍照入口不再写死性别；静态文字是兜底的「让角色拍张照」',()=>{
 assert.ok(!HTML.includes('让他拍张照'));assert.ok(!HTML.includes('给他拍照'));
 const button=HTML.match(/<button[^>]*id="photoOpen"[\s\S]*?<\/button>/)[0];
 assert.ok(button.includes('aria-label="让角色拍张照"'));assert.ok(button.includes('title="让角色拍张照"'));assert.ok(button.includes('<span class="composer-label">让角色拍张照</span>'));
 assert.ok(/<dialog id="photoDialog"[^>]*>\s*<div class="dialog-head"><h2 id="photoDialogTitle">让角色拍张照<\/h2>/.test(HTML));
 assert.equal(HTML.split('id="photoDialogTitle"').length,2);
 assert.ok(HTML.includes("'只用来给角色拍照，不会发给聊天模型，也不会改动角色卡。'"));
 // 名字只经 textContent / setAttribute / title 写入。
 assert.ok(HTML.includes("button.setAttribute('aria-label',photoLabelText)"));assert.ok(HTML.includes("photoLabelSpan.textContent=photoLabelText"));
 assert.ok(HTML.includes("$('photoDialogTitle').textContent=photoActionLabelV030();"));
 // 14073 里按文字匹配的是消息菜单里的「拍照」按钮，不是这里改的入口。
 // I8 (#557) wraps the label in t() and checks the action id instead of the visible text.
 assert.ok(HTML.includes("wsButton(actions,t('拍照'),()=>{tools.open=false;openPhotoDialog(m);})"));
 assert.ok(HTML.includes("if(b.messageActionV024==='photo')b.disabled="));
});

test('第 8 条：按钮提示和对话框标题用当前角色的名字（不是显示名），切换角色跟着变；没有名字时退回「让角色拍张照」',async()=>{
 await withApp(async(env,o6)=>{
  const button=o6.el('photoOpen'),title=o6.el('photoDialogTitle');
  const lina=plain(env.api.character);
  const span=o6.doc.createElement('span');span.className='composer-label';button.append(span);
  const shown=()=>{o6.call('updatePhotoButton');o6.call('openPhotoDialog');return [button.getAttribute('aria-label'),button.title,span.textContent,title.textContent];};
  // Lina：名字和显示名相同。
  assert.deepEqual(shown(),Array(4).fill('让Lina Hart拍张照'));
  // 内置示范卡：显示名是「周迟 · Zhou Chi」，名字是 Zhou Chi。
  const builtin=plain(o6.defaultCharacter());
  assert.equal(builtin.displayName,'周迟 · Zhou Chi');assert.equal(builtin.name,'Zhou Chi');
  await o6.setCharacter(builtin);
  assert.deepEqual(shown(),Array(4).fill('让Zhou Chi拍张照'));
  // 带尖括号的名字按文字显示。
  await o6.setCharacter({...lina,id:'synthetic-markup',name:'<b>合成</b>',displayName:'合成显示名'});
  assert.deepEqual(shown(),Array(4).fill('让<b>合成</b>拍张照'));assert.equal(span.children.length,0);assert.equal(title.children.length,0);
  await o6.setCharacter(lina);
  assert.deepEqual(shown(),Array(4).fill('让Lina Hart拍张照'));
  assert.equal(o6.call('photoActionLabelV030',{name:'   ',displayName:'只有显示名'}),'让角色拍张照');
  assert.equal(o6.call('photoActionLabelV030',null),'让角色拍张照');
 });
});

test('回复语言：新安装默认跟随用户输入；缺这个键的老设置按中文；已存的值不变',async()=>{
 await withApp(async(env,o6)=>{
  const {normalizeSettings,defaultSettings}=o6;
  assert.equal(defaultSettings.replyLanguage,'auto');
  assert.equal(normalizeSettings({}).replyLanguage,'auto','no stored settings at all: new default');
  assert.equal(normalizeSettings().replyLanguage,'auto');
  assert.equal(normalizeSettings({provider:'deepseek'}).replyLanguage,'zh','stored settings without the key come from an older version');
  assert.equal(normalizeSettings({},true).replyLanguage,'zh','legacy migration without the key');
  for(const value of ['zh','en','auto'])assert.equal(normalizeSettings({provider:'deepseek',replyLanguage:value}).replyLanguage,value);
  assert.equal(normalizeSettings(normalizeSettings({})).replyLanguage,'auto','normalizing twice stays stable');
 });
});
