/* Data parser + shipped command/QR runtime. The only substituted action is the
 * photo-dialog opener: this suite asserts its selected message, not browser UI. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const Q=require('../../tavern-quick-replies-v025.js');
const source=process.env.MIZUKI_HTML||path.resolve(__dirname,'../../../release/index.html');
process.env.MIZUKI_HTML=source;
const {createEnv,normalized}=require('./app-harness.cjs');
const html=fs.readFileSync(source,'utf8'),directory=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-quick-v025-')),injected=path.join(directory,'index.html');
assert.match(html,/function tavernExecuteCommandsV025/);
const exported=`
globalThis.QuickRuntime025={
 execute:tavernExecuteCommandsV025,click:tavernClickQuickV025,buttons:tavernQuickButtonsV025,
 photoCalls:[],stubPhoto(){openPhotoDialog=m=>QuickRuntime025.photoCalls.push(m?.id||null);},
 async makeCompanion(){
  currentCharacter.mode='companion';currentCharacter.tracker.enabled=false;
  currentChat.messages=[];currentChat.companion={language:'zh',tail:[],relationship:'Synthetic friendship',recent:'',met:'',anniversaries:[]};
  currentChat.memory=freshMemory();delete currentChat.tavernUsed;delete currentChat.macroSnapshot;
  const a=emptyCompanionArchive();a.relationship={text:'Synthetic friendship'};await db.setMeta('companion:'+currentCharacter.id,a);
  companionReferences.set(currentChat,await getCompanionArchive(currentCharacter.id));await db.putCharacter(currentCharacter);await persistChat();
 }
};
`;
assert.equal(html.split('\nstart();').length,2);fs.writeFileSync(injected,html.replace('\nstart();',exported+'\nstart();'));
let passed=0,failed=0;const failures=[];
async function check(name,run){try{await run();passed++;console.log('PASS '+name);}catch(error){failed++;failures.push({name,error:String(error.stack||error)});console.error('FAIL '+name+'\n'+error.stack);}}
async function setup(){
 const e=await createEnv({htmlPath:injected,trackerEnabled:false});
 const c=normalized(e.api.character);delete c.od;c.builtIn=false;c.cardEdited=true;c.mode='rp';c.tavern={};c.lore=[];
 c.cardV2.data={...c.cardV2.data,name:'Lina',description:'Lina is a synthetic adult librarian.',personality:'Direct.',scenario:'In a library.',mes_example:'',system_prompt:'Synthetic conversation.',post_history_instructions:'',first_mes:'Lina waits.',alternate_greetings:[],extensions:{}};c.name='Lina';c.displayName='Lina';
 await e.api.seed(c,{userName:'Alex',userPersona:'A visitor.',autoMemoryInterval:'0'},e.store);e.calls.length=0;e.errors.length=0;e.toasts.length=0;return e;
}
const chatCalls=e=>e.calls.filter(c=>c.kind==='chat');
const value=(e,name)=>e.api.chat.tavernVariables?.[name];
(async()=>{
 await check('parser recognizes every allowed command and whitespace/case',()=>{
  const names=['send','continue','reroll','regen','photo','roll','setvar','getvar','addvar','incvar','echo'];
  assert.deepEqual(Object.keys(Q.COMMANDS),names);
  for(const name of names){const result=Q.parse(' \t /'+name.toUpperCase()+' \t value ');assert.equal(result.isCommand,true);assert.equal(result.commands[0].name,name);assert.equal(result.commands[0].arg,'value');}
  assert.equal(Q.parse('ordinary text').isCommand,false);assert.equal(Q.parse('/unknown text').unknown,true);assert.equal(Q.parse('/getglobalvar name').isCommand,false);
 });
 await check('pipes, multiline commands, escaped/quoted pipes and nested macro bodies',()=>{
  assert.deepEqual(Q.parse('/roll 1d20 | /send Result {{pipe}}').commands,[{name:'roll',arg:'1d20'},{name:'send',arg:'Result {{pipe}}'}]);
  assert.deepEqual(Q.parse('/setvar key=n 2\n/getvar n\n/echo {{pipe}}').commands.map(x=>x.name),['setvar','getvar','echo']);
  assert.equal(Q.parse('/send line one\nline two | /echo done').commands[0].arg,'line one\nline two');
  assert.equal(Q.parse('/echo a\\|b | /echo done').commands[0].arg,'a|b');
  assert.equal(Q.parse('/echo "a|b" | /echo done').commands.length,2);
  assert.equal(Q.parse('/echo {{random::a|b::c}} | /echo done').commands.length,2);
  assert.equal(Q.parse('/echo {{getvar::{{char}}_mood}} | /echo done').commands.length,2);
 });
 await check('pipe need not have whitespace and apostrophes in ordinary prose stay literal',()=>{
  assert.equal(Q.parse('/continue|/echo done').isCommand,true);assert.deepEqual(Q.parse('/continue|/echo done').commands.map(x=>x.name),['continue','echo']);
  const parsed=Q.parse("/send I'm home | /echo done");assert.equal(parsed.commands.length,2);assert.equal(parsed.commands[0].arg,"I'm home");
 });
 await check('unsupported chains are rejected before execution and variable names are safe',()=>{
  for(const text of ['/echo before | /if true','/echo before || /send after','/echo {: /echo nested :}','/echo $(bad)']){const p=Q.parse(text);assert.equal(p.isCommand,true);assert.ok(p.error);assert.deepEqual(p.commands,[]);}
  assert.ok(Q.parse(Array.from({length:65},()=>'/echo x').join(' | ')).error);
  assert.deepEqual(Q.variableArgument('key="hero name" Ada Lovelace',true),{name:'hero name',value:'Ada Lovelace'});
  assert.deepEqual(Q.variableArgument("'hero name'"),{name:'hero name',value:''});
  assert.deepEqual(Q.variableArgument('key=hp -2',true),{name:'hp',value:'-2'});
  for(const name of ['__proto__','constructor','prototype'])assert.throws(()=>Q.variableArgument('key='+name+' 1',true));
 });
 await check('official QR collection conversion preserves rows, disables unsupported scripting and ignores auto hooks',()=>{
  const input={version:2,name:'Lina synthetic buttons',disableSend:true,injectInput:true,placeBeforeInput:true,qrList:[
   {id:1,label:'Hello',title:'Greeting',message:'Hi {{user}}.',executeOnStartup:true,executeOnAi:true,contextList:[{set:'Other'}]},
   {id:2,label:'Roll',message:'/roll 1d20 | /send I rolled {{pipe}}'},
   {id:3,label:'Unsupported loop',message:'/while left=1 {: /echo unsafe :}'},
   {id:4,label:'Unsupported condition',message:'/if left=1 rule=eq right=1 /echo yes'},
   {id:5,label:'Hidden',message:'Manual only.',isHidden:true}
  ]};
  const r=Q.importCollection(JSON.stringify(input));assert.equal(r.buttons.length,5);assert.equal(r.buttons[0].behavior,'fill');assert.equal(r.buttons[0].disabled,false);assert.equal(r.buttons[0].injectInput,true);assert.equal(r.buttons[0].placeBeforeInput,true);
  assert.deepEqual(r.buttons[0].ignoredAutoTriggers,['executeOnStartup','executeOnAi']);assert.equal(Object.hasOwn(r.buttons[0],'executeOnStartup'),false);assert.equal(Object.hasOwn(r.buttons[0],'executeOnAi'),false);
  assert.equal(r.buttons[1].disabled,false);assert.equal(r.buttons[2].disabled,true);assert.equal(r.buttons[3].disabled,true);assert.equal(r.buttons[4].hidden,true);
  assert.deepEqual(r.buttons[0].source.row,input.qrList[0]);assert.equal(r.buttons[0].source.set.name,input.name);assert.equal(r.buttons[0].source.set.qrList,undefined);
  assert.ok(r.warnings.some(x=>x.includes('自动触发未启用')));assert.ok(r.warnings.some(x=>x.includes('上下文菜单绑定未启用')));assert.ok(r.warnings.filter(x=>x.includes('已禁用')).length>=2);
  assert.equal(Q.importCollection([{name:'One',qrList:[{message:'a'}]},{name:'Two',qrList:[{message:'b'}]}]).buttons.length,2);
  assert.throws(()=>Q.importCollection({message:'Not a collection'}));
 });
 await check('set/get/add/inc command pipeline retains named argument and sends only the resulting user text',async()=>{
  const e=await setup();await e.send('/setvar key="hero name" Ada Lovelace | /getvar "hero name" | /send Hello {{pipe}}');
  assert.deepEqual(e.errors,[]);assert.equal(value(e,'hero name'),'Ada Lovelace');assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'Hello Ada Lovelace');assert.equal(chatCalls(e).length,1);assert.ok(e.toasts.some(t=>t==='hero name = Ada Lovelace'));
  await e.send('/setvar key=hp 5 | /addvar key=hp 2 | /incvar hp | /getvar hp | /echo HP={{pipe}}');assert.equal(value(e,'hp'),8);assert.ok(e.toasts.includes('HP=8'));assert.equal(chatCalls(e).length,1);
 });
 await check('global variable macros work through command pipes without adding unsupported global commands',async()=>{
  const e=await setup();await e.send('/echo {{setglobalvar::visits::2}}{{addglobalvar::visits::1}}{{incglobalvar::visits}} | /send Global={{pipe}}');
  assert.deepEqual(e.errors,[]);assert.equal(e.api.settings.tavernGlobalVariables.visits,4);assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'Global=4');
  await e.send('/echo {{decglobalvar::visits}}/{{getglobalvar::visits}}');assert.equal(e.api.settings.tavernGlobalVariables.visits,3);assert.ok(e.toasts.includes('3/3'));
 });
 await check('roll to send pipeline and echo are local, ordered and deterministic with a d1 fixture',async()=>{
  const e=await setup();await e.send('/roll 2d1+1 | /send I rolled {{pipe}} | /echo sent');
  assert.deepEqual(e.errors,[]);assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'I rolled 3');assert.equal(chatCalls(e).length,1);assert.ok(e.toasts.some(t=>t.includes('2d1+1')&&t.endsWith('= 3')));assert.equal(e.toasts.at(-1),'sent');
 });
 await check('pipe strings beginning with commands remain literal /send content',async()=>{
  const e=await setup();await e.send('/setvar key=n 0 | /setvar key=payload /incvar n | /getvar payload | /send {{pipe}}');
  assert.deepEqual(e.errors,[]);assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'/incvar n');assert.equal(value(e,'n'),'0');assert.equal(chatCalls(e).length,1);
 });
 await check('/send macro side effects belong to its own archived message and roll back on deletion',async()=>{
  const e=await setup();await e.send('/setvar key=n 0');const prior=e.api.chat.messages.at(-1);assert.equal(prior.tavernVariableSnapshot.n,'0');
  await e.send('/send Increment {{incvar::n}}');const sent=e.api.chat.messages.findLast(m=>m.role==='user');assert.equal(sent.content,'Increment 1');assert.equal(value(e,'n'),1);assert.equal(prior.tavernVariableSnapshot.n,'0');
  await e.api.deleteFromMessage(sent.id);assert.equal(value(e,'n'),'0');
 });
 await check('explicit /send opts into macros on a macros-disabled role without changing ordinary input',async()=>{
  const e=await setup();e.api.character.tavern.macros=false;
  await e.send('Ordinary {{incvar::n}}');assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'Ordinary {{incvar::n}}');assert.equal(value(e,'n'),undefined);
  await e.send('/send Explicit {{incvar::n}}');assert.deepEqual(e.errors,[]);assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'Explicit 1');assert.equal(value(e,'n'),1);
  await e.send('Still ordinary {{incvar::n}}');assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'Still ordinary {{incvar::n}}');assert.equal(value(e,'n'),1);
 });
 await check('continue/reroll/regen reach their real lifecycle; photo receives last assistant',async()=>{
  const e=await setup();e.chatResponses.push({text:'First answer'});await e.send('Start');const userCount=e.api.chat.messages.filter(m=>m.role==='user').length,id=e.lastReply().id;
  e.chatResponses.push({text:' and more'});await e.send('/continue');assert.equal(e.lastReply().id,id);assert.ok(e.lastReply().content.includes('First answer'));assert.ok(e.lastReply().content.endsWith('and more'));
  e.chatResponses.push({text:'Rerolled'});await e.send('/reroll');assert.equal(e.lastReply().content,'Rerolled');
  e.chatResponses.push({text:'Regenerated'});await e.send('/regen');assert.equal(e.lastReply().content,'Regenerated');assert.equal(e.api.chat.messages.filter(m=>m.role==='user').length,userCount);
  e.context.QuickRuntime025.stubPhoto();await e.send('/photo');assert.deepEqual(normalized(e.context.QuickRuntime025.photoCalls),[e.lastReply().id]);assert.deepEqual(e.errors,[]);
 });
 await check('unknown command becomes ordinary user text with notice and invalid known chain does nothing',async()=>{
  const e=await setup();await e.send('/not-supported This is ordinary prose.');assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'/not-supported This is ordinary prose.');assert.equal(e.ui.tavernCommandNoticeV025.textContent,'不是可用命令，已按文字发送');assert.equal(e.ui.tavernCommandNoticeV025.hidden,false);
  const before=e.api.chat.messages.length,toastCount=e.toasts.length;await assert.rejects(e.context.QuickRuntime025.execute('/echo must-not-run | /while bad'),/不支持/);assert.equal(e.api.chat.messages.length,before);assert.equal(e.toasts.length,toastCount);
 });
 await check('role buttons precede global buttons; disabled/hidden rows cannot execute',async()=>{
  const e=await setup();e.api.character.quickReplies=[{id:'role',label:'Role',content:'Role text',behavior:'fill'},{id:'hidden',label:'Hidden',content:'hidden',hidden:true}];e.api.settings.quickReplies=[{id:'global',label:'Global',content:'Global text',behavior:'fill'},{id:'disabled',label:'Disabled',content:'{{incvar::n}}',disabled:true}];
  assert.deepEqual(normalized(e.context.QuickRuntime025.buttons()).map(b=>b.id),['role','global','disabled']);
  const old=e.ui.messageBox.value;await e.context.QuickRuntime025.click(e.api.settings.quickReplies[1]);assert.equal(e.ui.messageBox.value,old);assert.equal(value(e,'n'),undefined);
 });
 await check('fill and insert preserve macro source until send, without changing variables',async()=>{
  const e=await setup();await e.send('/setvar key=n 0');
  await e.context.QuickRuntime025.click({id:'fill',label:'Fill',content:'Count {{incvar::n}}',behavior:'fill'});
  assert.equal(e.ui.messageBox.value,'Count {{incvar::n}}');assert.equal(value(e,'n'),'0');assert.equal(chatCalls(e).length,0);
  e.ui.messageBox.value='before after';e.ui.messageBox.selectionStart=7;e.ui.messageBox.selectionEnd=7;
  await e.context.QuickRuntime025.click({id:'insert',label:'Insert',content:'{{incvar::n}} ',behavior:'insert'});
  assert.equal(e.ui.messageBox.value,'before {{incvar::n}} after');assert.equal(value(e,'n'),'0');
  await e.send(e.ui.messageBox.value);assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'before 1 after');assert.equal(value(e,'n'),1);
 });
 await check('direct-send QR archives macro writes once and deletion restores the preceding value',async()=>{
  const e=await setup();await e.send('/setvar key=n 0');const prior=e.api.chat.messages.at(-1);
  await e.context.QuickRuntime025.click({id:'direct',label:'Go',content:'QR {{incvar::n}} {{roll:1d1}}',behavior:'send'});
  assert.deepEqual(e.errors,[]);const m=e.api.chat.messages.findLast(m=>m.role==='user');assert.equal(m.content,'QR 1 1');assert.equal(prior.tavernVariableSnapshot.n,'0');assert.equal(value(e,'n'),1);
  await e.api.deleteFromMessage(m.id);assert.equal(value(e,'n'),'0');
 });
 await check('explicit companion QR supports macros while ordinary companion input keeps them literal',async()=>{
  const e=await setup();await e.context.QuickRuntime025.makeCompanion();
  await e.send('Ordinary {{incvar::n}}');assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'Ordinary {{incvar::n}}');assert.equal(value(e,'n'),undefined);
  await e.context.QuickRuntime025.click({id:'companion-qr',label:'Companion',content:'QR {{incvar::n}}',behavior:'send'});
  assert.deepEqual(e.errors,[]);assert.equal(e.api.chat.messages.findLast(m=>m.role==='user').content,'QR 1');assert.equal(value(e,'n'),1);
 });
 console.log(JSON.stringify({suite:'v025-quick-replies',passed,failed,failures,scope:'Pure deterministic parser and actual shipped command/QR runtime using original Node harness; photo opener only is observed through a stub, not claimed as browser UI.'},null,2));
 if(failed)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(directory,{recursive:true,force:true}));
