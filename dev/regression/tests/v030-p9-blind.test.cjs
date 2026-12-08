/* P9：发布前盲审修复的 Node 用例。编号沿用盲审报告（B1、B6、B11、B12、B13……）。
 * 只用 Lina 合成卡和假 key；fetch、DOM、IndexedDB 都是测试替身，模型回复全部是离线合成文本。不代替浏览器验收。
 */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createEnv,Element,HTML}=require('./app-harness.cjs');
const plain=value=>JSON.parse(JSON.stringify(value));
const chatCalls=env=>env.calls.filter(call=>call.kind==='chat');

test('B1：缺 Key 时不再先跳去设置页；四处都只弹提示',()=>{
 assert.ok(!/if\(!keyFor\(\)\)\{openSettings\(\)/.test(HTML),'no silent jump before the message');
 assert.ok(HTML.includes("if(!keyFor()){showError(appError(MISSING_KEY_SEND_V030,'CONNECTION'));return}"));
 assert.ok(HTML.includes("const MISSING_KEY_SEND_V030='还没有填写 API Key，这条消息还没发出去。输入框里的内容和这段对话都还在。点“去设置”填好 Key，再回来点发送。';"));
 assert.ok(HTML.includes('<button id="errorSettings">去设置</button>'));
 assert.ok(!HTML.includes('先填写 API Key 并测试连接，再从角色主页开始新对话。'));
});

test('B2：开场白选择框的默认选中项跟着“新对话开场”设置走',()=>{
 assert.ok(!HTML.includes('radio.checked=index===0'),'the first item is no longer hard-coded');
 assert.ok(HTML.includes('radio.checked=index===preferred'));
 const source=HTML.match(/function greetingDefaultIndexV030\(greetings\)\{[\s\S]*?\n\}/)?.[0];
 assert.ok(source,'greetingDefaultIndexV030 is in the page');
 const pick=(choice,languages)=>new Function('state','greetings',source+';return greetingDefaultIndexV030(greetings)')({settings:{greetingChoice:choice}},languages.map(language=>({language,text:language})));
 assert.equal(pick('zh',['default','zh']),1);
 assert.equal(pick('default',['default','zh']),0);
 assert.equal(pick('en',['default','zh']),0,'the built-in card: "en" means the original greeting');
 assert.equal(pick('zh',['zh','default']),0);
 assert.equal(pick('ja',['en','default','zh']),1,'unknown language falls back to the original greeting');
 assert.equal(pick('zh',['default','default']),0,'tavern card without language tags: the first one');
 assert.equal(pick('zh',['en','fr']),0,'neither the language nor a default: the first one');
 assert.equal(pick(undefined,['default','zh']),1,'missing setting means Chinese');
});

// ---- B6：未送达的消息排回原来的位置 ----
const groupsSource=HTML.match(/function undeliveredGroupsV030\(chat\)\{[\s\S]*?\n\}/)?.[0];
const groupsOf=chat=>new Function('autoUser','chat',groupsSource+';return undeliveredGroupsV030(chat)')(m=>m?.auto===true,chat)
 .map(g=>({anchor:g.anchor?.id||null,settled:g.settled,ids:g.entries.map(e=>e.id)}));
test('B6：移出去的未送达消息记下前一条消息的 id；内容、重试、删除用到的字段不变',async()=>{
 const env=await createEnv({trackerEnabled:false,settings:{refusalRetry:'off'}});
 await env.send('先打个招呼');
 const before=env.api.chat.messages.at(-1);assert.equal(before.role,'assistant');
 for(const text of ['失败一','失败二']){env.chatResponses.push({status:503});await env.send(text)}
 env.errors.length=0;await env.send('成功的一条');
 assert.equal(env.errors.length,0);
 const chat=plain(env.api.chat),rows=chat.undelivered;
 assert.deepEqual(rows.map(row=>row.content),['失败一','失败二']);
 for(const row of rows){assert.equal(row.afterId,before.id);assert.deepEqual(Object.keys(row).sort(),['afterId','content','createdAt','id']);}
 assert.deepEqual([...env.db.maps.chats.values()].find(c=>c.id===chat.id).undelivered.map(row=>row.afterId),[before.id,before.id],'saved');
 // 两条排在同一个位置：这次成功的用户消息之前；后面已经有回复，所以收起。
 const user=chat.messages.at(-2);assert.equal(user.content,'成功的一条');
 assert.deepEqual(groupsOf(chat),[{anchor:user.id,settled:true,ids:rows.map(row=>row.id)}]);
 // 请求里没有它们，也没有 afterId。
 const request=JSON.stringify(chatCalls(env).at(-1).payload);
 assert.ok(!request.includes('失败一')&&!request.includes('afterId'));
});
test('B6：分组和位置的规则',()=>{
 assert.ok(groupsSource,'undeliveredGroupsV030 is in the page');
 const t=n=>new Date(Date.UTC(2026,10,2,3,n)).toISOString();
 const m=(id,role,n,extra={})=>({id,role,content:id,createdAt:t(n),...extra});
 const messages=[m('g','assistant',0),m('u1','user',1),m('a1','assistant',2),m('u2','user',5),m('a2','assistant',6),m('u3','user',9)];
 const park=(id,n,afterId)=>({id,content:id,createdAt:t(n),...(afterId?{afterId}:{})});
 // 有 afterId：排在那条消息之后第一条消息的前面；同一位置的合成一组。
 assert.deepEqual(groupsOf({messages,undelivered:[park('f1',3,'a1'),park('f2',4,'a1'),park('f3',7,'a2')]}),
  [{anchor:'u2',settled:true,ids:['f1','f2']},{anchor:'u3',settled:false,ids:['f3']}]);
 // 时间全部相同（时钟被固定）也不影响位置。
 const same=messages.map(x=>({...x,createdAt:t(0)}));
 assert.deepEqual(groupsOf({messages:same,undelivered:[{...park('f1',0,'a1')}]}),[{anchor:'u2',settled:true,ids:['f1']}]);
 // 旧数据没有 afterId，或那条消息已经删掉：按时间找。
 assert.deepEqual(groupsOf({messages,undelivered:[park('old',3),park('gone',7,'deleted-message')]}),
  [{anchor:'u2',settled:true,ids:['old']},{anchor:'u3',settled:false,ids:['gone']}]);
 // 后面没有任何消息：放在最后，展开。
 assert.deepEqual(groupsOf({messages,undelivered:[park('tail',10,'u3')]}),[{anchor:null,settled:false,ids:['tail']}]);
 // 自动“继续”写入的隐藏消息不当作位置。
 const auto=[...messages.slice(0,3),m('auto','user',4,{auto:true}),m('a15','assistant',4),...messages.slice(3)];
 assert.deepEqual(groupsOf({messages:auto,undelivered:[park('f1',3,'a1')]}),[{anchor:'a15',settled:true,ids:['f1']}]);
 // 只读的导入原文不显示；没有未送达时是空的。
 assert.deepEqual(groupsOf({messages,sourceTranscript:true,undelivered:[park('f1',3,'a1')]}),[]);
 assert.deepEqual(groupsOf({messages}),[]);
});
test('B6：未送达的消息画在消息列表里面，不再挂在列表后面',()=>{
 assert.ok(/renderChatWindowV024\(list,currentChat\);\n[^\n]*\n renderUndeliveredStashV030\(currentChat\);/.test(HTML));
 assert.ok(!HTML.includes("host.id='undeliveredV030'"));
 assert.ok(HTML.includes("summary.textContent='有 '+group.entries.length+' 条'+(only?'没有得到回复':'未送达')+'的消息'"));
});

// ---- B13：拒答识别、空回复、提示文字 ----
const HINT_O8='可能的原因：服务商的内容过滤；思考型模型把输出额度用完了；中转服务异常。可以再点继续或重试，把设置里的“正文输出预算”调高，或者换一个模型或服务商。';
const OFF_MESSAGE='模型没有给出可用正文，这次没有重试。可以在设置里打开“拒答后含蓄重试”。\n'+HINT_O8;
const DECLINED_MESSAGE='模型没有给出可用正文，这次没有重试。\n'+HINT_O8;
const EMPTY_MESSAGE='模型没有返回可显示的正文，请重试。\n'+HINT_O8;
const ASK_TITLE='模型这次好像拒绝了';
async function refusalEnv(refusalRetry){
 const env=await createEnv({trackerEnabled:false,settings:{refusalRetry}});
 // Node 的 DOM 替身里共用的询问框没有节点树：给它的可选勾选框补上页面里有的那层 label。
 new Element('label').append(env.dom.getElementById('mzRememberPrivate'));
 await env.send('先打个招呼');env.calls.length=0;env.errors.length=0;env.toasts.length=0;return env;
}
const askDialog=env=>env.ui.mzChoice;
const askOpen=env=>!!askDialog(env)?.open&&env.ui.mzChoiceTitle?.textContent===ASK_TITLE;
async function until(check,ms=4000){const end=Date.now()+ms;while(Date.now()<end){if(check())return true;await new Promise(resolve=>setTimeout(resolve,20))}return false}

test('B13：最常见的拒答句式被认出来；戏内的道歉和口语不误伤',async()=>{
 const env=await refusalEnv('off');
 const refused=["I'm sorry, but I can't help with that.","I’m sorry, but I can’t help with that.","I'm sorry, but I can't help with that. Is there anything else you'd like to talk about?",
  "I can't help with that.","Sorry, I can't assist with this.","I cannot continue with this request.","I apologize, but I won't be able to help with that.",
  "I'm unable to help with that.","Unfortunately, I cannot comply with that request.","I am sorry, but I can not assist you with that."];
 for(const text of refused){
  const before=env.errors.length;env.chatResponses.push({text});await env.send('合成的一条：'+refused.indexOf(text));
  assert.equal(env.errors.length,before+1,'recognised as a refusal: '+text);assert.equal(env.errors.at(-1).code,'REFUSAL');assert.equal(env.errors.at(-1).message,OFF_MESSAGE);
 }
 const kept=["I can't help it — the laugh slips out before I can stop it, and the lamp-room rings with it.",
  "\"I'm sorry, but I can't help with that,\" Lina says, and turns back to the radio.","*shakes her head* I'm sorry, but I can't help with that.",
  "Lina Hart: I'm sorry, but I can't help with that.","I'm sorry I'm late. The ferry was held up at the pier, and the tide waits for nobody.",
  "Sorry, I can't hear you over the storm. Come inside before the lamp goes out.","I can't help you with the engine tonight, but the kettle is on and the ferry comes at dawn."];
 for(const text of kept){
  const before=env.errors.length;env.chatResponses.push({text});await env.send('合成的另一条：'+kept.indexOf(text));
  assert.equal(env.errors.length,before,'kept as an ordinary reply: '+text);assert.equal(env.api.chat.messages.at(-1).content,text);
 }
});
test('B13：设置是“每次询问”时，空回复不弹“好像拒绝了”，直接按没有正文提示',async()=>{
 const env=await refusalEnv('ask');
 for(const text of ['','   ','<div hidden>合成的隐藏文字</div>']){
  env.calls.length=0;env.errors.length=0;env.chatResponses.push({text},{text:'不应该被请求。'});
  const sending=env.send('没有正文的一条');
  const finished=await Promise.race([sending.then(()=>true),until(()=>askOpen(env)).then(()=>false)]);
  if(!finished){askDialog(env).close('cancel');await sending}
  assert.ok(finished,'no question dialog for an empty reply');
  assert.equal(chatCalls(env).length,1,'no retry');
  assert.equal(env.errors.length,1);assert.equal(env.errors[0].code,'REFUSAL');assert.equal(env.errors[0].message,EMPTY_MESSAGE);
  const last=env.api.chat.messages.at(-1);assert.equal(last.role,'user');assert.equal(last.undelivered,true);assert.equal(last.undeliveredKind,'noreply');
  assert.equal(env.api.loading,false);env.chatResponses.length=0;
 }
 assert.equal(env.api.settings.refusalRetry,'ask');
});
test('B13：接口标明拒答但正文是空的，仍然照拒答询问',async()=>{
 const env=await refusalEnv('ask');
 env.chatResponses.push({text:'',finishReason:'content_filter'});
 const sending=env.send('被过滤的一条');
 assert.ok(await until(()=>askOpen(env)),'the question is asked');
 askDialog(env).close('cancel');await sending;
 assert.equal(env.errors.length,1);assert.equal(env.errors[0].message,DECLINED_MESSAGE);
});
test('B13：“可以在设置里打开”只在设置关着时出现',async()=>{
 const ask=await refusalEnv('ask');
 ask.chatResponses.push({text:"I'm sorry, but I can't help with that."},{text:'不应该被请求。'});
 const sending=ask.send('会被拒答的一条');
 assert.ok(await until(()=>askOpen(ask)),'the common refusal sentence opens the question');
 askDialog(ask).close('cancel');await sending;
 assert.equal(chatCalls(ask).length,1);assert.equal(ask.errors.length,1);assert.equal(ask.errors[0].code,'REFUSAL');
 assert.equal(ask.errors[0].message,DECLINED_MESSAGE);assert.ok(!ask.errors[0].message.includes('可以在设置里打开'));
 const off=await refusalEnv('off');
 off.chatResponses.push({text:"I'm sorry, but I can't help with that."});await off.send('会被拒答的一条');
 assert.equal(off.errors[0].message,OFF_MESSAGE);
 off.errors.length=0;off.chatResponses.push({text:''});await off.send('没有正文的一条');
 assert.equal(off.errors[0].message,OFF_MESSAGE,'off + empty reply: unchanged');
});
test('B13：自动重试档不变：空回复和拒答都只重试一次',async()=>{
 const env=await refusalEnv('auto');
 env.chatResponses.push({text:''},{text:'莉娜把提灯挂回钩子上。'});await env.send('没有正文的一条');
 assert.equal(chatCalls(env).length,2);assert.equal(env.errors.length,0);assert.equal(env.api.chat.messages.at(-1).content,'莉娜把提灯挂回钩子上。');
 assert.ok(env.toasts.includes('模型没有给出可用正文，正在尝试一次更含蓄的续写。'));
});

test('B14 / B8：引导第二步的就地检查和收尾刷新写在成品里（界面行为由浏览器用例验证）',()=>{
 for(const text of ['接口地址要以 http:// 或 https:// 开头，例如 https://你的接口/v1 。','请填写模型 ID。服务商的文档或后台里能查到。','请先粘贴 API Key。Key 要到你的接口服务商后台获取。','请先粘贴 API Key。没有 Key 时，可以点下面的“去获取 API Key”。'])assert.ok(HTML.includes(text),text);
 assert.ok(HTML.includes("if(finishing&&!$('setupDialog').open&&wsReady&&wsPage==='chats')await wsRender();"));
 assert.ok(HTML.includes('<button data-close="errorDialog">知道了</button>'));assert.ok(!HTML.includes('>返回聊天<'));
 // 原来的引导函数一个字没动：保护旧 Key 的那句还在。
 assert.ok(HTML.includes("throw appError('接口地址变了，请填写属于新地址的 Key，避免把旧 Key 发给另一服务。')"));
});

test('B7：状态栏字段缩短时留住末尾（时分），不再固定截到 24 个字',()=>{
 const source=HTML.match(/function trackerTrimV030\(text,budget\)\{[\s\S]*?\n\}/)?.[0];
 assert.ok(source,'trackerTrimV030 is in the page');
 const trim=new Function('text','budget',source+';return trackerTrimV030(text,budget)');
 const time='2026-12-05 (Saturday) 23:30';
 assert.equal(trim(time,Infinity),time);assert.equal(trim(time,27),time);
 for(const budget of [24,20,16,12]){
  const out=trim(time,budget);
  assert.ok(out.endsWith(' 23:30'),budget+': '+out);assert.ok(out.startsWith('2026-'),out);assert.ok(out.includes('…'));
  assert.ok(Array.from(out).length<=budget,budget+': '+out);
 }
 assert.equal(trim(time,24),'2026-12-05 (Satur… 23:30');
 // 没有空格的长串：留开头和末尾几个字。中文按字算。
 assert.equal(trim('灯塔西侧的走廊尽头那扇一直锁着的小门后面',12),'灯塔西侧的走廊…小门后面');
 assert.equal(trim('short',12),'short');assert.equal(trim('',12),'');
 assert.ok(!HTML.includes("if(Array.from(v).length>24)v=Array.from(v).slice(0,24).join('')+'…'"));
 assert.ok(HTML.includes('function trackerLineText(def,t,budget=24,count=4){'));
});

test('B12：追踪器模型返回的不是 JSON 时，详情里说的是模型这次没返回可用格式，不是“请粘贴 07 追踪器代码”',async()=>{
 const env=await createEnv({settings:{refusalRetry:'off'}});
 for(const reply of ['好的，我已经更新了状态。','{"clock": 这不是合法的 JSON']){
  env.trackerHandler=()=>reply;
  const json=JSON.stringify;
  await env.send('合成的一条：'+reply.length);
  const chat=plain(env.api.chat),text=json(chat);
  assert.equal(chat.tracker.status,'failed');
  assert.ok(text.includes('追踪器模型这次没有返回可用格式，可以重试或换模型。'),chat.tracker.lastError);
  assert.ok(!text.includes('07 追踪器代码')&&!text.includes('JSON 解析失败'),chat.tracker.lastError);
  assert.equal(chat.messages.at(-1).role,'assistant','the reply itself is kept');
 }
 // 粘贴 07 的场合，原来的说法还在。
 assert.throws(()=>env.api.ODTracker.parse('这里没有花括号'),/请粘贴完整的 07 追踪器代码/);
});
