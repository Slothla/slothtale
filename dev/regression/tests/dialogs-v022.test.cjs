const {atLeast}=require('../../test-version.cjs');
/* Module E static acceptance complements the actual DOM and cancellation tests. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {HTML}=require('./app-harness.cjs');
assert.ok(!/\b(?:confirm|prompt|alert)\s*\(/.test(HTML),'native blocking calls must be absent');
assert.match(HTML,/async function wsCanLeave\(\)/);
assert.equal((HTML.match(/!\(await wsCanLeave\(\)\)/g)||[]).length,atLeast(HTML,'v0.23.0')?4:3);
assert.match(HTML,/entity\.reads\.includes\(f\.key\),async v=>/);
assert.match(HTML,/item\.reads\.includes\(f\.key\),async v=>/);
assert.match(HTML,/await change\(type==='checkbox'/);
assert.match(HTML,/window\.addEventListener\('hashchange',async\(\)=>/);
assert.match(HTML,/const name=\(await sitePrompt\('修改对话标题'/);
assert.match(HTML,/sitePrompt\(t\('编辑这一轮的世界事件'\),event\.text,t\('编辑世界事件'\),\{multiline:true\}\)/);
assert.match(HTML,/return answer\.value==='yes'\?answer\.input:null/);
assert.match(HTML,/#mzChoiceActions\{[^}]*flex-direction:row;flex-wrap:nowrap/);
console.log('Module E: native scan, awaited navigation/input callers, prompt null semantics and responsive action CSS passed.');
