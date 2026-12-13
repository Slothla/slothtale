/* Pure cache planning contracts. All fixtures are synthetic Lina data. */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const C=require('../../../src/cache/20036_layout_engine.js'),WI=require('../../tavern-worldbook-v027.js');
const fixture=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../测试卡/v029_synthetic/Lina_v029_large_worldbook_synthetic.json'),'utf8'));
const entry=(id,index=0,extra={})=>({id,index,title:'Lina 合成资料 '+id,content:'合成背景 '+id,enabled:true,constant:false,position:1,group:[],probability:100,sticky:0,cooldown:0,delay:0,fingerprint:'version-one-'+id,...extra});
const filled=rows=>rows.map(row=>({...row,text:row.text??'【'+row.title+'】\n'+row.source.content}));
const profitable={ok:true,savings:80};
function frame(turn=0,{large=12000,changing=false}={}){
 const core='合成卡体。'.repeat(100),scene='合成稳定背景。'.repeat(large),history=[];
 for(let i=0;i<=turn;i++)history.push({role:'user',content:'合成提问 '+i}, {role:'assistant',content:'合成回答 '+i});
 if(changing)history[0].content+=' · 编辑 '+turn;
 const messages=[{role:'system',content:core},...history,{role:'system',content:'[本轮世界书 · 背景资料]\n'+scene},{role:'system',content:'当前合成变量 '+turn}];
 return {messages,blocks:messages.map((m,i)=>({id:i===0?'角色':i===history.length+1?'触发世界书（1 条）':i>history.length?'实时变量':'消息 · m'+i,index:i,layer:i===0?'A':i>history.length?'D':'C',role:m.role,text:m.content})),
  historyStart:1,historyEnd:history.length+1,triggerIndex:history.length+1,triggered:[{id:'one',tail:scene,prefix:scene}],turnId:'u'+turn};
}

test('the assembled client executes the same cache planner bytes as the Node unit tests',()=>{
 const source=fs.readFileSync(require.resolve('../../../src/cache/20036_layout_engine.js'));
 const client=fs.readFileSync(process.env.MIZUKI_HTML||path.join(__dirname,'../../../release/index.html'));
 const first=client.indexOf(source);
 assert.notEqual(first,-1,'rebuild the client from the current cache-layout fragment');
 assert.equal(client.indexOf(source,first+source.length),-1);
});

test('fixture dimensions are deterministic and match the large-worldbook acceptance shape',()=>{
 const d=fixture.data,rows=d.character_book.entries;
 assert.equal(['description','personality','scenario'].reduce((n,k)=>n+d[k].length,0),50000);
 assert.equal(rows.filter(row=>row.constant).length,20);assert.equal(rows.filter(row=>row.id.startsWith('stable-')).length,15);
 assert.equal(rows.filter(row=>row.id.startsWith('stable-')).reduce((n,row)=>n+row.content.length,0),74000);
 assert.equal(rows.filter(row=>row.id.startsWith('rare-')).length,90);assert.equal(rows.filter(row=>row.extensions.position===4).length,2);
 assert.match(d.creator_notes,/合成/);assert.match(C.exclusion(WI.normalizeEntries(rows).find(row=>row.id==='condition-stop')),/条件规则/);
});

test('missing settings preserve history-first and advanced values are bounded',()=>{
 assert.deepEqual(C.settings(),{mode:'history',k:5,m:8,n:6,threshold:20});
 assert.deepEqual(C.settings({mode:'automatic',k:0,m:999,n:1,threshold:-5}),{mode:'history',k:1,m:100,n:2,threshold:0});
 assert.equal(C.settings({mode:'hybrid'}).mode,'hybrid');
});

test('classification is conservative and a persisted manual label overrides the heuristic',()=>{
 const conditional=entry('rule',0,{content:'如果玩家发出停止信号，则必须立刻停止当前动作。'});
 assert.equal(C.label(conditional).kind,'conditional');assert.equal(C.label(entry('bg')).kind,'background');
 assert.equal(C.label({...conditional,cacheClassV029:{kind:'background',source:'manual'}}).kind,'background');
 assert.equal(C.label({...entry('bg'),raw:{cacheClassV029:{kind:'conditional',source:'auxiliary'}}}).kind,'conditional');
});

test('forbidden classes stay outside the scene even after many hits; eligible conditional rows follow their streak',()=>{
 const rows=[entry('plain'),entry('constant',1,{constant:true}),entry('depth',2,{position:4}),entry('group',3,{group:['mutually-exclusive']}),entry('chance',4,{probability:99}),entry('sticky',5,{sticky:1}),entry('cooldown',6,{cooldown:1}),entry('delay',7,{delay:1}),entry('conditional',8,{content:'当玩家说停止时，必须立即停止。'}),entry('disabled',9,{enabled:false})];
 let state=C.fresh();for(let i=0;i<10;i++)state=C.observe(state,rows,rows.map(r=>r.id),'turn-'+i,'synthetic-time');
 const selected=C.candidate(state,rows,rows,{mode:'worldbook'});assert.deepEqual(selected.map(row=>row.id),['plain','conditional']);
 assert.deepEqual(C.candidate(state,rows,rows,{mode:'hybrid'}).map(row=>row.id),['plain','conditional']);
});

test('K threshold is exact, with no mid-window promotion even on the fifth hit',()=>{
 const rows=[entry('one')];let state=C.fresh();
 for(let i=1;i<=4;i++){state=C.observe(state,rows,['one'],'u'+i,'time'+i);assert.deepEqual(C.candidate(state,rows,rows,{mode:'hybrid'}),[]);}
 state=C.observe(state,rows,['one'],'u5','time5');const proposed=filled(C.candidate(state,rows,rows,{mode:'hybrid'}));assert.equal(proposed.length,1);
 assert.equal(state.stats.one.consecutive,5);const before=JSON.stringify(state);
 const pending=C.decide(state,proposed,{mode:'hybrid'},profitable,null);
 assert.equal(pending.changed,false);assert.deepEqual(pending.state.scene,[]);assert.equal(JSON.stringify(state),before);
 const committed=C.decide(state,proposed,{mode:'hybrid'},profitable,'window-trim');assert.equal(committed.changed,true);assert.equal(committed.state.scene[0].id,'one');
});

test('M miss threshold and adjustment boundary are independent; scene bytes stay fixed between them',()=>{
 const rows=[entry('one')];let state=C.fresh('hybrid');state.scene=filled(C.candidate({...state,stats:{one:{consecutive:5}}},rows,rows,{mode:'hybrid'}));
 const frozen=JSON.stringify(state.scene);
 for(let i=1;i<=7;i++){state=C.observe(state,rows,[],'miss-'+i,'time'+i);assert.equal(JSON.stringify(state.scene),frozen);assert.equal(C.candidate(state,rows,[],{mode:'hybrid'}).length,1);}
 state=C.observe(state,rows,[],'miss-8','time8');assert.equal(C.candidate(state,rows,[],{mode:'hybrid'}).length,0);
 assert.equal(JSON.stringify(C.decide(state,[],{mode:'hybrid'},profitable,null).state.scene),frozen);
 assert.equal(C.decide(state,[],{mode:'hybrid'},profitable,'manual').state.scene.length,0);
});

test('retry does not increment streaks or totals and observing never mutates its input',()=>{
 const rows=[entry('one')],initial=C.fresh(),before=JSON.stringify(initial);
 const once=C.observe(initial,rows,['one'],'same-user','first-time'),twice=C.observe(once,rows,['one'],'same-user','later-time');
 assert.equal(JSON.stringify(initial),before);assert.deepEqual(twice,once);assert.equal(once.stats.one.total,1);assert.equal(once.stats.one.last,'first-time');
});

test('original order determines new promotions; existing scene members keep their positions',()=>{
 const a=entry('a',0),b=entry('b',1),c=entry('c',2),state=C.fresh('worldbook');
 const first=filled(C.candidate(state,[a,b,c],[c,b],{mode:'worldbook'}));assert.deepEqual(first.map(e=>e.id),['b','c']);
 state.scene=first;const next=C.candidate(state,[a,b,c],[c,a,b],{mode:'worldbook'});
 assert.deepEqual(next.map(e=>e.id),['b','c','a']);assert.deepEqual(next.slice(0,2),first);
});

test('changed background is invalidated before any optional re-promotion, preserving surviving order',()=>{
 const rows=[entry('edited',0),entry('second',1),entry('third',2)],state=C.fresh('worldbook');
 state.scene=filled(C.candidate(state,rows,rows,{mode:'worldbook'}));
 const changed={...rows[0],content:'用户修改后的合成背景',fingerprint:'version-two'},entries=[changed,...rows.slice(1)];
 assert.deepEqual(C.retainedScene(state,entries).map(row=>row.id),['second','third']);
 const proposed=C.candidate(state,entries,entries,{mode:'worldbook'});
 assert.deepEqual(proposed.map(row=>row.id),['second','third','edited']);
 assert.equal(proposed[2].source.content,changed.content);assert.equal(proposed[2].text,null);
 assert.equal(state.scene[0].source.content,rows[0].content,'candidate planning is pure');
 const updated=C.decide(state,filled(proposed),{mode:'worldbook'},profitable,'manual',entries);
 assert.equal(updated.invalidated,1);assert.deepEqual(updated.state.scene.map(row=>row.id),['second','third','edited']);
 assert.equal(updated.state.scene.at(-1).source.content,changed.content);
});

test('invalid scene snapshots leave at every allowed boundary even with unknown prices or insufficient savings',()=>{
 const ids=['left','conditional','depth','group','chance','sticky','cooldown','delay','disabled','deleted','edited','constant','right'];
 const rows=ids.map((id,i)=>entry(id,i)),state=C.fresh('worldbook');
 state.scene=filled(C.candidate(state,rows,rows,{mode:'worldbook'}));
 state.stats=Object.fromEntries(rows.map(row=>[row.id,{region:2,consecutive:5,misses:0}]));
 const updates={conditional:{cacheClassV029:{kind:'conditional',source:'manual'}},depth:{position:4},group:{group:['one']},chance:{probability:50},sticky:{sticky:1},cooldown:{cooldown:1},delay:{delay:1},disabled:{enabled:false},constant:{constant:true},edited:{content:'合成修改内容',fingerprint:'version-two'}};
 const entries=rows.filter(row=>row.id!=='deleted').map(row=>({...row,...updates[row.id]}));
 const proposed=filled(C.candidate(state,entries,entries,{mode:'hybrid'})),before=JSON.stringify(state);
 assert.deepEqual(proposed.map(row=>row.id),['left','right','conditional','edited']);
 for(const boundary of ['new-chat','window-trim','manual'])for(const estimate of [{ok:false,reason:'缺少有效的模型缓存价格'},{ok:true,savings:-50},{ok:true,savings:20}]){
  const result=C.decide(state,proposed,{mode:'hybrid'},estimate,boundary,entries);
  assert.equal(result.changed,true,boundary);assert.equal(result.invalidated,11);
  assert.equal(result.state.mode,'worldbook','an invalidation does not authorize an unprofitable mode switch');
  assert.deepEqual(result.state.scene.map(row=>row.id),['left','right']);
  assert.deepEqual(result.state.scene,[state.scene[0],state.scene.at(-1)],'surviving snapshots remain byte-identical');
  assert.equal(result.state.revision,1);assert.equal(result.state.stats.depth.region,3);assert.equal(result.state.stats.constant.region,1);
  assert.equal(result.state.stats.disabled.region,4);assert.match(result.reason,/已移除 11 条/);
 }
 const waiting=C.decide(state,proposed,{mode:'hybrid'},{ok:false},null,entries);
 assert.equal(waiting.changed,false);assert.equal(JSON.stringify(waiting.state),before,'no mid-window invalidation');
 assert.equal(JSON.stringify(state),before,'mandatory invalidation is also pure');
});

test('mandatory invalidation cannot smuggle an unrelated promotion past the cost gate',()=>{
 const old=entry('old'),eligible=entry('new',1),state=C.fresh('worldbook');
 state.scene=filled(C.candidate(state,[old],[old],{mode:'worldbook'}));
 const changed={...old,enabled:false},entries=[changed,eligible];
 const proposed=filled(C.candidate(state,entries,[eligible],{mode:'worldbook'}));
 const held=C.decide(state,proposed,{mode:'worldbook'},{ok:true,savings:20},'manual',entries);
 assert.equal(held.changed,true);assert.equal(held.invalidated,1);assert.deepEqual(held.state.scene,[]);
 const allowed=C.decide(state,proposed,{mode:'worldbook'},{ok:true,savings:20.01},'manual',entries);
 assert.equal(allowed.invalidated,1);assert.deepEqual(allowed.state.scene.map(row=>row.id),['new']);
});

test('a title-only edit invalidates the displayed frozen text even though the legacy fingerprint is unchanged',()=>{
 const row=entry('renamed'),state=C.fresh('worldbook');state.scene=filled(C.candidate(state,[row],[row],{mode:'worldbook'}));
 const edited={...row,title:'Lina 合成新标题'};assert.equal(edited.fingerprint,row.fingerprint);
 const proposed=filled(C.candidate(state,[edited],[edited],{mode:'worldbook'}));
 assert.deepEqual(C.retainedScene(state,[edited]),[]);assert.match(proposed[0].text,/Lina 合成新标题/);
 const result=C.decide(state,proposed,{mode:'worldbook'},{ok:false,reason:'unknown'},'manual',[edited]);
 assert.equal(result.invalidated,1);assert.deepEqual(result.state.scene,[]);assert.equal(result.changed,true);
});

test('token-based estimates apply when prices are unavailable, and a saving must exceed the threshold',()=>{
 const state=C.fresh(),rows=filled(C.candidate(state,[entry('one')],[entry('one')],{mode:'worldbook'}));
 for(const savings of [-5,0,19.99,20])assert.equal(C.decide(state,rows,{mode:'worldbook',threshold:20},{ok:true,savings},'manual').changed,false);
 assert.equal(C.decide(state,rows,{mode:'worldbook'},{ok:false,reason:'unknown'},'new-chat').state.mode,'history');
 assert.equal(C.decide(state,rows,{mode:'worldbook'},{ok:true,savings:20.01},'manual').changed,true);
 const tokenEstimate=C.compare([frame(0),frame(1)],[],rows,null);
 assert.equal(tokenEstimate.ok,true);
 assert.equal(tokenEstimate.basis,'tokens');
});

test('explicit one-click retreat restores original history-first request bytes without a price gate',()=>{
 const f=frame(),state=C.fresh('worldbook');state.scene=[{id:'one',text:f.triggered[0].prefix}];
 assert.notEqual(C.serialize(C.arrange(f,state.scene).messages),C.serialize(f.messages));
 const retreat=C.decide(state,[],{mode:'history'},null,'manual-retreat');assert.equal(retreat.changed,true);assert.equal(retreat.state.mode,'history');
 assert.equal(JSON.stringify(C.arrange(f,retreat.state.scene).messages),JSON.stringify(f.messages));
});

test('history-first arrange is byte-preserving and leaves frames untouched',()=>{
 const f=frame(),before=JSON.stringify(f),arranged=C.arrange(f,[]);
 assert.equal(JSON.stringify(arranged.messages),JSON.stringify(f.messages));assert.equal(JSON.stringify(f),before);
 arranged.messages[0].content='caller edit';assert.equal(JSON.stringify(f),before);
});

test('worldbook priority precedes history; growing tail preserves the complete scene prefix',()=>{
 const frames=[frame(0),frame(1),frame(2)],scene=[{id:'one',text:frames[0].triggered[0].prefix}];
 const arranged=frames.map(f=>C.arrange(f,scene));
 assert.equal(arranged[0].sceneEnd,1);assert.equal(arranged[0].historyStart,2);assert.match(arranged[0].messages[1].content,/场景世界书/);
 for(let i=1;i<arranged.length;i++){
  const before=C.serialize(arranged[i-1].messages),after=C.serialize(arranged[i].messages),prefix=C.prefix(before,after);
  const sceneEnd=after.indexOf('},{"role":"user"');assert(prefix.codeUnits>=sceneEnd);
 }
});

test('depth injections retain relative placement in history and temporary rules retain the realtime tail',()=>{
 const f=frame(),depth={role:'system',content:'合成倒数第二层提示'};
 f.messages.splice(f.historyEnd-2,0,depth);f.blocks.forEach(b=>{if(b.index>=f.historyEnd-2)b.index++;});f.historyEnd++;f.triggerIndex++;
 f.blocks.push({index:f.historyEnd-3,id:'世界书深度 · depth-2',layer:'C',text:depth.content,role:'system'});
 f.triggered.push({id:'conditional',tail:'仅当信号出现时才停止。'});f.messages[f.triggerIndex].content+='\n\n'+f.triggered[1].tail;
 const result=C.arrange(f,[{id:'one',text:f.triggered[0].prefix}]);
 const position=result.messages.findIndex(m=>m.content===depth.content);
 assert.equal(result.historyEnd-position,3);assert.equal(result.messages.at(-2).content,'[本轮世界书 · 背景资料]\n仅当信号出现时才停止。');
});

test('local LCP agrees with an independent code-point comparison and ignores cache marker representation',()=>{
 const original=[{role:'system',content:'中文🙂合成前缀'},{role:'user',content:'第一轮'}];
 const marked=[{role:'system',content:[{type:'text',text:'中文🙂合成前缀',cache_control:{type:'ephemeral'}}]},{role:'user',content:'第二轮'}];
 const a=C.serialize(original),b=C.serialize(marked),aa=Array.from(a),bb=Array.from(b);let chars=0;
 while(chars<Math.min(aa.length,bb.length)&&aa[chars]===bb[chars])chars++;
 const expected=aa.slice(0,chars).join(''),actual=C.prefix(a,b);
 assert.equal(actual.chars,chars);assert.equal(actual.tokens,C.tokens(expected));assert.equal(C.prefix(null,b).available,false);
 assert.equal(C.prefix('甲🙂','甲🙃').chars,1,'never count half a surrogate pair');
});

test('cost gate accounts for scene rewrite and predicts gain only from assembled reusable prefixes',()=>{
 const frames=Array.from({length:7},(_,i)=>frame(i)),scene=[{id:'one',text:frames[0].triggered[0].prefix}],price={input:1,read:.1,write:1.25};
 const estimate=C.compare(frames,[],scene,price);assert.equal(estimate.ok,true);assert(estimate.change.read>estimate.keep.read);assert(estimate.rebuild>0);assert(estimate.savings>20);
 let read=0;for(let i=1;i<frames.length;i++)read+=C.prefix(C.serialize(C.arrange(frames[i-1],scene).messages),C.serialize(C.arrange(frames[i],scene).messages)).tokens;
 assert.equal(estimate.change.read,read);
 const tiny=[frame(0,{large:1}),frame(1,{large:1})],small=[{id:'one',text:tiny[0].triggered[0].prefix}];
 const low=C.compare(tiny,[],small,price);assert(low.savings<20);assert.equal(C.decide(C.fresh(),small,{mode:'worldbook'},low,'manual').changed,false);
});

test('packed local samples round trip all message, boundary and trigger data with repeated strings deduplicated',()=>{
 const frames=[frame(0),frame(1)],before=JSON.stringify(frames),packed=C.pack(frames),restored=C.unpack(packed);
 assert.deepEqual(restored,frames);assert.equal(JSON.stringify(frames),before);assert(JSON.stringify(packed).length<before.length);
 assert.deepEqual(C.unpack({version:1,strings:['ok'],frames:[{$text:9}]}),[]);assert.deepEqual(C.unpack({version:2,frames:[],strings:[]}),[]);
});

test('条件条目跨轮保留，只在评估或裁剪边界退出场景并计入估算',()=>{
 const row=entry('conditional',0,{cacheClassV029:{kind:'conditional',source:'manual'}});
 let state=C.fresh('hybrid');
 for(let i=0;i<5;i++)state=C.observe(state,[row],[row.id],'conditional-'+i,'time');
 state.scene=filled(C.candidate(state,[row],[row],{mode:'hybrid',k:5}));
 assert.deepEqual(state.scene.map(value=>value.id),[row.id]);
 const hit=frame(0),miss={...frame(1),triggered:[]};
 hit.triggered=[{id:row.id,tail:state.scene[0].text,prefix:state.scene[0].text}];
 const result=C.compare([hit,miss],[],state.scene);
 assert.equal(result.change.input,C.tokens(C.serialize(C.arrange(miss,state.scene).messages)));
 for(const boundary of [null,'periodic','window-trim']){
  const decision=C.decide(state,[],{mode:'hybrid'},{ok:true,savings:0},boundary,[row],[]);
  assert.deepEqual(decision.state.scene,boundary?[]:state.scene);
  assert.equal(decision.changed,Boolean(boundary));
 }
});
