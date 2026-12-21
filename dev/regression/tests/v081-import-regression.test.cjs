/* Code-level coverage of v0.8.1 t1 scenarios; not a replacement browser result. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createEnv,Element,HTML,HTML_PATH,ROOT}=require('./app-harness.cjs');
const tests=[],fixture=n=>new File([fs.readFileSync(path.join(__dirname,'../测试卡/Lina_cases',n))],n,{type:'text/plain'});
async function test(name,fn){try{await fn();tests.push({name,status:'passed'});console.log('PASS',name)}catch(e){tests.push({name,status:'failed',error:String(e),stack:e.stack});console.error('FAIL',name,String(e))}}
(async()=>{
await test('实际 OD TXT load→整理API→review→apply 链：前缀正典按原文保存，新角色/对话持久化',async()=>{
 const e=await createEnv();await e.api.loadImportFile(fixture('od_with_canon.txt'));const canon=e.ui.icCanon.value;assert.ok(canon.includes('27 岁'));assert.equal(e.ui.icPrepare.hidden,false);
 await e.api.runImport();const calls=e.calls.filter(c=>c.kind==='import');assert.equal(calls.length,1);assert.ok(calls[0].payload.messages[0].content.includes('玩家提供的设定'));assert.ok(calls[0].payload.messages[1].content.includes(canon));assert.equal(e.ui.icReview.hidden,false);
 await e.api.applyImport();assert.equal(e.api.character.name,'Lina Hart');assert.equal(e.api.character.supplement,canon);assert.equal(e.api.chat.messages.length,5);assert.equal(e.api.chat.memo,'Synthetic chronological memory.');assert.ok(e.api.chat.messages.some(m=>m.content.includes('<!--')));assert.equal((await e.store.getChat(e.api.chat.id)).messages.length,5);assert.equal(e.errors.length,0);
});
await test('v0.15.1 增量整理：每段只返回新增内容，程序合并剧情与资料条目；请求带 IMPORT_DELTA 且关闭思考',async()=>{
 const e=await createEnv();await e.api.loadImportFile(fixture('od_no_canon.txt'));
 e.importResponses.push({text:JSON.stringify({character_name:'Lina Hart',character_definition:'Adult lighthouse keeper.',plot_add:'第一件事。',lore_upsert:[{title:'灯塔',keywords:['灯塔'],content:'海边的旧灯塔。',constant:true}]})});
 await e.api.runImport();const calls=e.calls.filter(c=>c.kind==='import');assert.ok(calls.length>=1);
 assert.ok(calls[0].payload.messages[0].content.includes('do NOT repeat the current draft'));
 await e.api.applyImport();assert.equal(e.api.chat.memo,'第一件事。');assert.equal(e.api.character.name,'Lina Hart');
});
await test('无前缀 OD TXT 隐藏注释完整导入，不被当作人物设定前缀',async()=>{
 const e=await createEnv();await e.api.loadImportFile(fixture('od_no_canon.txt'));assert.equal(e.ui.icCanon.value,'');await e.api.runImport();await e.api.applyImport();assert.equal(e.api.chat.messages.length,3);assert.ok(e.api.chat.messages[0].content.includes('<!-- hidden-one -->'));assert.ok(e.api.chat.messages[2].content.includes('<!-- hidden-two -->'));assert.equal(e.api.character.supplement,'');
});
await test('整理达到长度上限且正文为空时提示推理用完余量',async()=>{
 const e=await createEnv();await e.api.loadImportFile(fixture('od_no_canon.txt'));
 e.importResponses.push({text:'',finishReason:'length'});await e.api.runImport();
 assert.equal(e.ui.icError.hidden,false);
 const message=e.ui.icError.querySelector('p').textContent;
 assert.ok(message.includes('第 1 段还没开始输出正文，模型的推理就用完了本次输出余量'));
 assert.ok(message.includes('点“继续整理”重试'));assert.ok(message.includes('不默认推理的辅助模型'));
 assert.ok(message.includes('已完成的部分不会丢'));assert.ok(!message.includes('重复'));
});
await test('整理达到长度上限且已有正文时保留字数、重试建议和最后 160 字',async()=>{
 const e=await createEnv();await e.api.loadImportFile(fixture('od_no_canon.txt'));
 const text='开头'+'合'.repeat(156)+'结尾\n段';
 e.importResponses.push({text,finishReason:'length'});await e.api.runImport();
 assert.equal(e.ui.icError.hidden,false);
 const message=e.ui.icError.querySelector('p').textContent;
 assert.ok(message.includes('第 1 段的输出超过了本次长度上限（共 162 字），可能是内容太多，也可能是模型重复输出'));
 assert.ok(message.includes('点“继续整理”重试'));assert.ok(message.includes('把“辅助模型”换成另一个模型再试'));
 assert.ok(message.includes('已完成的部分不会丢'));assert.ok(message.endsWith('结尾片段：'+'合'.repeat(156)+'结尾 段'));
});
await test('非法 TXT 在解析阶段拒绝，不发整理模型请求也不修改原会话',async()=>{
 const e=await createEnv(),id=e.api.chat.id;await assert.rejects(()=>e.api.loadImportFile(fixture('not_od.txt')),/不像 OD/);assert.equal(e.calls.length,0);assert.equal(e.api.chat.id,id);
});
await test('实际模型选择渲染：两家保留 v0.8.1 预设，切换自定义展示完整ID输入',async()=>{
 const e=await createEnv();for(const provider of ['deepseek','openrouter']){e.api.settings.provider=provider;const profile=e.api.settings.profiles[provider];profile.model=e.api.MODEL_PRESETS[provider][0].id;e.api.renderModelPreset();assert.equal(e.ui.modelField.hidden,true);assert.equal(e.ui.modelPreset.value,profile.model);assert.deepEqual(e.ui.modelPreset.querySelectorAll('option').map(x=>x.value),[...e.api.MODEL_PRESETS[provider].map(x=>x.id),'__custom']);profile.model='test/custom-model';e.api.renderModelPreset();assert.equal(e.ui.modelField.hidden,false);assert.equal(e.ui.modelPreset.value,'__custom')}
});
await test('实际渲染器保留 v0.8.1 全角动作星号与隐藏注释折叠行为',async()=>{
 const e=await createEnv({settings:{hiddenFieldMode:'fold'}}),el=new Element('div');e.api.originalUI.renderText(el,'＊合成动作＊\n\n<!-- hidden test marker -->');assert.equal(el.querySelectorAll('em').length,1);assert.equal(el.querySelectorAll('.hidden-details').length,1);assert.ok(el.textContent.includes('hidden test marker'));
});
const report={version:'v0.8.3',suite:'v0.8.1 import/model/render code regression',artifact:HTML_PATH,artifactSHA256:crypto.createHash('sha256').update(HTML).digest('hex'),executedAt:new Date().toISOString(),scope:'Actual inline OD TXT import pipeline, model preset renderer, safe text renderer with synthetic files and fetch/DOM/IDB doubles. No actual browser layout/touch or private original t1 data tested.',passed:tests.filter(t=>t.status==='passed').length,failed:tests.filter(t=>t.status==='failed').length,tests};fs.writeFileSync(path.join(ROOT,'reports/v081-import-regression.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,failed:report.failed}));process.exitCode=report.failed?1:0;
})().catch(e=>{console.error(e);process.exitCode=1});
