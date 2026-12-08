/* v0.22 B pure-state tests. Synthetic Lina replies, no external services. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ctx=vm.createContext({console,structuredClone,clone:structuredClone,
 MODEL_PRESETS:{deepseek:[{id:'deepseek-v4-pro',label:'DeepSeek V4 Pro'}],openrouter:[{id:'anthropic/claude-opus-5.5',label:'Claude Opus 5.5'}]},
 profile:()=>({id:'deepseek',model:'deepseek-flash',baseUrl:'https://api.deepseek.com'})});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../../reroll-v022.js'),'utf8'),ctx);
const run=s=>vm.runInContext(s,ctx);let passed=0;
function test(name,fn){fn();passed++;console.log('PASS '+name)}
test('Target override leaves default, provider and endpoint intact',()=>{
 run("globalThis.original=profile();globalThis.target=rerollTargetProfile('deepseek-v4-pro',original)");
 assert.equal(run('target.model'),'deepseek-v4-pro');assert.equal(run('original.model'),'deepseek-flash');
 assert.equal(run('target.id'),'deepseek');assert.equal(run('target.baseUrl'),'https://api.deepseek.com');
 assert.equal(run('target===original'),false);assert.equal(run('rerollTargetProfile().model'),'deepseek-flash');
});
test('Labels derive only from existing presets or supplied ID',()=>{
 assert.equal(run("rerollModelLabel('anthropic/claude-opus-5.5')"),'Opus 5.5');
 assert.equal(run("rerollModelLabel('synthetic/lina-model')"),'lina-model');
 assert.equal(run("rerollModelLabel('')"),'');
});
test('Versions preserve original reply and model, without recursive copies',()=>{
 run("globalThis.a={id:'a',role:'assistant',content:'Lina 原回复'};globalThis.b={id:'b',role:'assistant',content:'Lina 新回复',model:'deepseek-v4-pro'};rememberReplyVersion(a,b)");
 const result=JSON.parse(run('JSON.stringify(b.replyVersions)'));
 assert.equal(result.length,2);assert.equal(result[0].content,'Lina 原回复');assert.equal('model' in result[0],false);
 assert.equal(result[1].model,'deepseek-v4-pro');assert.equal('replyVersions' in result[1],false);
 assert.equal(run('a.replyVersions'),undefined);
 run("globalThis.c={id:'c',role:'assistant',content:'Lina 第三版',model:'anthropic/claude-opus-5.5'};rememberReplyVersion(b,c)");
 assert.equal(run('c.replyVersions.length'),3);
 assert.equal(run('c.replyVersions.some(item=>item.replyVersions)'),false);
});
test('Edited current version is updated when versions are captured again',()=>{
 run("c.content='Lina 已编辑';globalThis.entries=replyVersionEntries(c)");
 assert.equal(run("entries.find(item=>item.id==='c').content"),'Lina 已编辑');
 assert.equal(run("c.replyVersions.find(item=>item.id==='c').content"),'Lina 第三版');
});
test('Each variant keeps its own preceding tracker round without duplicating attachments or mutating the source',()=>{
 run("globalThis.userA={id:'u',role:'user',trackerRound:{assistantId:'a'},attachments:[{data:'BLOB_NOT_TO_COPY'}]};globalThis.userB={id:'u',role:'user',trackerRound:{assistantId:'b'}};rememberReplyVersion(a,b,captureReplyVersionState(userA),captureReplyVersionState(userB));userA.trackerRound.assistantId='changed'");
 assert.equal(run("b.replyVersions[0].replyVersionState.user.trackerRound.assistantId"),'a');
 assert.equal(run("b.replyVersions[1].replyVersionState.user.trackerRound.assistantId"),'b');
 assert.equal(run('a.replyVersionState'),undefined);
 assert.equal(run('JSON.stringify(b.replyVersions).includes("BLOB_NOT_TO_COPY")'),false);
});
console.log(JSON.stringify({passed,failed:0}));
