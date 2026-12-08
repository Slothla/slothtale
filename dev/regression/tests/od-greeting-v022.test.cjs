/* Module D: original bytes and prompts remain untouched by the display preference. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createEnv,HTML}=require('./app-harness.cjs');
(async()=>{
 const env=await createEnv({trackerEnabled:false});
 const role=env.api.character,greeting=env.api.chat.messages[0],source=greeting.content;
 const before=JSON.stringify(env.api.promptMessages(env.api.chat));
 assert.match(source,/^\[05 Greeting/);
 const displayed=env.api.originalUI.messageNode(greeting).querySelector('.content').textContent;
 assert.ok(!displayed.includes('[05 Greeting'));
 assert.equal(greeting.content,source);
 role.hideOdGreetingTitle=false;
 assert.ok(env.api.originalUI.messageNode(greeting).querySelector('.content').textContent.includes('[05 Greeting'));
 assert.equal(JSON.stringify(env.api.promptMessages(env.api.chat)),before);
 delete role.hideOdGreetingTitle;
 const extracted=HTML.slice(HTML.indexOf('// Display-only OD header suppression.'),HTML.indexOf('function roleGreetings(character){'));
 const ctx=vm.createContext({ODImport:env.api.ODImport,currentCharacter:role});vm.runInContext(extracted,ctx);
 const display=(text,character=role)=>ctx.odGreetingDisplay(text,character);
 const known='[05 Greeting zh | Lina Hart | T1]\r\n\r\n你好，{{user}}。\r\n<!-- original -->';
 assert.equal(display(known),'你好，{{user}}。\r\n<!-- original -->');
 assert.equal(display('\uFEFF'+known),'你好，{{user}}。\r\n<!-- original -->');
 for(const raw of ['Lina Hart\n正文','[05 | Lina]\n正文','[05 Scenario | Lina | T1]\n正文','\n[05 Greeting | Lina | T1]\n正文','[05 Greeting | Lina | T1]','[05 Greeting | Lina | T1]\n\n','[Good evening | Lina]\n正文'])assert.equal(display(raw),raw);
 assert.equal(display(known,{cardV2:{data:{name:'Lina'}}}),known);
 assert.equal(display(known,{...role,hideOdGreetingTitle:false}),known);
 assert.ok(role.od.greetings.some(g=>g.text===source));
 console.log('Module D: 12 conservative cases; display toggle, unchanged source and byte-identical RP messages passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
