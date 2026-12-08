'use strict';
// Synthetic Lina data only. Pure engine, MVU state helpers and v0.25 snapshots.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const M = require('../../mvu-v026.js');
const T = require('../../tavern-macros-v025.js');
const cases = [];
const test = (name, fn) => cases.push({name, fn});
const entry = (value, extra={}) => ({id:'lina-init',name:'[InitVar] Lina synthetic',content:typeof value==='string'?value:JSON.stringify(value),...extra});
const init = (value, options={}) => M.init([entry(value)],options);
const block = text => '<UpdateVariable>\n'+text+'\n</UpdateVariable>';
const run = (state,text) => M.applyUpdates(state.stat_data, text.includes('<')?text:block(text), {schema:state.schema});
const openData = () => ({$meta:{extensible:true},Lina:{hp:[80,'体力，0–100'],affinity:5,flag:true,notes:'起点'},bag:['$__META_EXTENSIBLE__$','key','letter','coin'],obj:{$meta:{extensible:true},a:1,b:2},fixed:{a:1},completed:['$__META_EXTENSIBLE__$']});
const json = value => JSON.parse(JSON.stringify(value));
function runtimeHarness(){
  const initialized=init({Lina:{hp:10}}),chat={id:'runtime',mvuInitializedV026:true,messages:[],tavernVariables:{keep:'ordinary',stat_data:initialized.stat_data,schema:initialized.schema}};
  T.captureVariables(chat);
  const realm={MvuV026:M,TavernMacrosV025:T,currentChat:chat,currentCharacter:{mode:'rp'},clone:structuredClone,mvuEnabledV026:()=>true,mvuAvailableV026:()=>true,tavernWorldTurnsV025:new WeakMap(),tavernAssemblyV025:new WeakMap(),mvuEntriesV026:()=>{throw Error('Completed InitVar must not run again');},tavernVariableCheckpointV025:async c=>T.captureVariables(c,c.messages.at(-1))};
  const source=fs.readFileSync(path.resolve(__dirname,'../../mvu-runtime-v026.js'),'utf8'),start=source.indexOf('function mvuInitChatV026('),end=source.indexOf('const mvuLegacyMacroAllowedV026=');assert.ok(start>=0&&end>start);
  const context=vm.createContext(realm);vm.runInContext(source.slice(start,end),context);
  function append(id,content,role='assistant'){const m={id,role,content};context.mvuArchiveV026(chat,m);T.captureVariables(chat,m);chat.messages.push(m);return m;}
  return {chat,context,append,checkpoint:()=>context.tavernVariableCheckpointV025(chat),replay:index=>context.mvuReplayAfterHistoryV026(chat,index)};
}

test('exports are browser classic const/global and CommonJS with no browser state needed', () => {
  const source=fs.readFileSync(path.resolve(__dirname,'../../mvu-v026.js'),'utf8');
  const context=vm.createContext({});vm.runInContext(source,context);assert.equal(context.MvuV026.VERSION,1);
  assert.equal(vm.runInContext('MvuV026 === globalThis.MvuV026',context),true);
  assert.equal(Object.isFrozen(M),true);
  for(const name of ['detect','init','parseUpdates','applyUpdates','readPath','writePath','deletePath','readMacro'])assert.equal(typeof M[name],'function');
  assert.doesNotMatch(source,/\beval\s*\(|new\s+Function\s*\(|\bFunction\s*\(/);
});

test('detect matches case-insensitive disabled InitVar, card envelopes, update aliases, real macros and EJS', () => {
  const card={cardV2:{data:{name:'Lina',character_book:{entries:[entry('{}',{name:'[iNiTvAr] hidden',enabled:false}),{name:'normal',content:'example'}]},first_mes:'<UpdateVariable>_.set("hp",1);</UpdateVariable>',description:'{{get_message_variable::stat_data.Lina.hp}} <% if (x) { %>'}}};
  const d=M.detect(card);assert.equal(d.detected,true);assert.equal(d.initEntries.length,1);assert.equal(d.updateBlocks.length,1);assert.equal(d.macros[0].name,'get_message_variable');assert.equal(d.ejs,true);
  assert.equal(M.detect({data:{description:'Old Lina {{char}} {{user}}'}}).detected,false);
  assert.equal(M.detect({data:{description:'{{get_message_variable_quoted::stat_data.Lina.hp}}'}}).detected,false);
  assert.equal(M.detect('<JSON_Patch>[]</JSON_Patch>').detected,true);
  assert.equal(M.detect({lore:[{tavernRaw:entry('{}')}]}).initEntries.length,1);
});

test('JSON initialization merges named entries in order, ignores enabled flag and keeps existing root priority', () => {
  const entries=[entry({Lina:{hp:[80,'energy'],x:1},list:[1,2]},{enabled:false}),entry({Lina:{x:2,y:3},list:[3]},{id:'second'}),{name:'ordinary',content:'{"injected":true}'}];
  const before=JSON.stringify(entries),r=M.init(entries);assert.equal(r.success,2);assert.equal(r.skipped,0);
  assert.deepEqual(r.stat_data,{Lina:{hp:[80,'energy'],x:2,y:3},list:[3]});assert.equal(JSON.stringify(entries),before);
  const old=M.init(entries,{existing:{Lina:{only:'existing'}}});assert.deepEqual(old.stat_data.Lina,{only:'existing'});
  assert.equal(Object.prototype.hasOwnProperty.call(r.stat_data,'injected'),false);
});

test('safe JSON5-like init permits comments, single-quoted data and trailing commas; bad entry is diagnosed separately', () => {
  const r=M.init([entry('<initvar>\n```json\n{Lina: {hp: [80, "energy"],}, /*data*/ flag:true,}\n```\n</initvar>'),entry('{broken:',{id:'bad'})]);
  assert.equal(r.success,1);assert.equal(r.skipped,1);assert.deepEqual(r.stat_data.Lina.hp,[80,'energy']);
  assert.equal(r.diagnostics[0].entryId,'bad');assert.equal(typeof r.diagnostics[0].line,'number');
  assert.equal(M.parseLiteral("{'name':'Lina', 'text':'it\\'s data'}").text,"it's data");
});

test('YAML maps, sequences, flow literals, plain scalars and block strings are deterministic data', () => {
  const yaml=`---\nLina:\n  hp: [80, '体力']\n  truth: true\n  none: ~\n  yes_word: yes\n  hex_text: 0xff\n  scientific: 1.25e2\n  inline: {city: "港口", count: 2}\n  text: |-\n    Line one\n    Line two\n  folded: >-\n    Lina walks\n    to port\nactors:\n  - name: Lina\n    hp: 80\n  - name: user\n    hp: 70\nempty:\nquoted: 'Lina''s key' # comment\n`;
  const r=init(yaml);assert.equal(r.skipped,0,JSON.stringify(r.diagnostics));
  assert.deepEqual(r.stat_data.Lina.hp,[80,'体力']);assert.equal(r.stat_data.Lina.truth,true);assert.equal(r.stat_data.Lina.none,null);assert.equal(r.stat_data.Lina.yes_word,'yes');assert.equal(r.stat_data.Lina.hex_text,'0xff');assert.equal(r.stat_data.Lina.scientific,125);
  assert.equal(r.stat_data.Lina.text,'Line one\nLine two');assert.equal(r.stat_data.Lina.folded,'Lina walks to port');assert.deepEqual(r.stat_data.actors,[{name:'Lina',hp:80},{name:'user',hp:70}]);assert.equal(r.stat_data.quoted,"Lina's key");assert.equal(r.stat_data.empty,null);
});

test('YAML dangerous/ambiguous features are rejected without alias expansion or executable tags', () => {
  for(const text of ['x: !!js/function function() {}','x: &base {a: 1}\ny: *base','x:\n  <<: {a: 1}','x: 1\nx: 2','x:\n\ty: 1','x: 1\n---\nx: 2','%YAML 1.2\nx: 1']){
    const r=init(text);assert.equal(r.skipped,1,text);assert.deepEqual(r.stat_data,{});
  }
  assert.equal(init('x: "&quoted data"').stat_data.x,'&quoted data');
  assert.deepEqual(M.parseYaml('x: ["*not_an_alias", "!not_a_tag"]'),{x:['*not_an_alias','!not_a_tag']});
});

test('greeting initvar replaces book init only when valid; opening update remains separate', () => {
  const r=init({Lina:{hp:80},bookOnly:1},{greeting:'Lina arrives <initvar>\nLina:\n  hp: 90\n</initvar>\n'+block("_.set('Lina.hp',70);")});
  assert.deepEqual(r.stat_data,{Lina:{hp:90}});const updated=run(r,block("_.set('Lina.hp',70);"));assert.equal(updated.stat_data.Lina.hp,70);
  assert.deepEqual(init({hp:80},{greeting:'<initvar>{bad</initvar>'}).stat_data,{hp:80});
});

test('metadata compilation strips data annotations, retains schema flags and honors required/recursive boundaries', () => {
  const r=init({$meta:{recursiveExtensible:true,required:['fixed'],strictSet:true},fixed:{$meta:{extensible:false},x:1},nested:{x:1},arr:[{$arrayMeta:true,$meta:{extensible:true,template:{kind:'key'}}}]});
  assert.equal(r.skipped,0);assert.equal('$meta' in r.stat_data,false);assert.equal('$meta' in r.stat_data.fixed,false);assert.deepEqual(r.stat_data.arr,[]);
  assert.equal(r.schema.strictSet,true);assert.equal(r.schema.properties.fixed.required,true);assert.equal(r.schema.properties.fixed.extensible,false);assert.equal(r.schema.properties.nested.extensible,true);assert.equal(r.schema.properties.arr.extensible,true);
});

test('path parser supports dot/bracket Unicode and JSON Pointer escaping, preserves own-key semantics', () => {
  const data={角色:{体力:[80,'energy']},'a.b':{'x/y~z':7},'':5};
  for(const p of ['角色.体力[0]','["角色"]["体力"][0]','角色.体力.0','角色.体力.[0]'])assert.equal(M.readPath(data,p).value,80,p);
  assert.equal(M.readPath(data,'["a.b"]["x/y~z"]').value,7);
  assert.equal(M.readPath(data,'/a.b/x~1y~0z',{pointer:true}).value,7);assert.equal(M.readPath(data,'/',{pointer:true}).value,5);
  assert.deepEqual(M.readPath(data,'角色.体力').value,[80,'energy']);assert.equal(M.readPath(data,'角色.体力',{unwrap:true}).value,80);
  assert.equal(M.readPath(Object.create({inherited:4}),'inherited').found,false);
  for(const p of ['x..y','x[foo]','x[-1]','x[0]oops','a.','x[100000].x','/bad~2escape']){
    const r=p.startsWith('/')?M.readPath(data,p,{pointer:true}):M.readPath(data,p);assert.equal(r.found,false,p);
  }
});

test('generic read/write/delete are immutable; explicit create bounded; manual tuple edit preserves description', () => {
  const data={Lina:{hp:[80,'energy']},arr:[1,2,3]};const before=JSON.stringify(data);
  const r=M.writePath(data,'Lina.hp',60,{preserveDescription:true});assert.equal(r.ok,true);assert.deepEqual(r.data.Lina.hp,[60,'energy']);assert.equal(JSON.stringify(data),before);
  assert.equal(M.writePath(data,'missing.x',1).ok,false);const c=M.writePath(data,'new.x[0]',1,{create:true});assert.equal(c.ok,true);assert.deepEqual(c.data.new,{x:[1]});
  assert.equal(M.writePath(data,'arr[999999]',1,{create:true}).ok,false);assert.equal(M.writePath(data,'arr.length',0,{create:true}).ok,false);
  const d=M.deletePath(data,'arr[1]');assert.equal(d.ok,true);assert.deepEqual(d.data.arr,[1,3]);assert.equal(M.deletePath(data,'').ok,false);
});

test('legacy scanner parses nested objects/quotes/comments once and keeps archive text unchanged', () => {
  const body=`Lina says hello.\n<UpdateVariable>\n<Analysis>_.set('n',666); <JSONPatch>[{"op":"replace","path":"/n","value":777}]</JSONPatch></Analysis>\n_.set('text', "literal _.set('n',999); and </UpdateVariable>"); // text reason\n_.set('obj', { nested: [1, {x: 'a,b);'}] });\n_.add('n', 1);\n</UpdateVariable>`;
  const p=M.parseUpdates(body);assert.equal(p.skipped,0,JSON.stringify(p.diagnostics));assert.equal(p.commands.length,3);assert.equal(p.commands[0].reason,'text reason');
  const r=M.applyUpdates({n:1,text:'',obj:{}},p);assert.equal(r.success,3);assert.equal(r.stat_data.n,2);assert.equal(r.stat_data.obj.nested[1].x,'a,b);');assert.equal(r.stat_data.text,"literal _.set('n',999); and </UpdateVariable>");assert.equal(body.includes('999'),true);
  assert.equal(p.commands[0].line,4);assert.equal(p.commands[0].column,1);
});

test('set two/three args preserves tuples, coerces finite numeric strings and logs mismatch while applying', () => {
  const r=run(init(openData()),"_.set('Lina.hp',12,'75');\n_.set('Lina.affinity', '8');\n_.set('Lina.notes','A');");
  assert.equal(r.success,3);assert.equal(r.skipped,0);assert.deepEqual(r.stat_data.Lina.hp,[75,'体力，0–100']);assert.equal(r.stat_data.Lina.affinity,8);assert.equal(r.stat_data.Lina.notes,'A');
  assert.equal(r.diagnostics.filter(d=>d.code==='old_value_mismatch').length,1);assert.equal(r.diagnostics[0].skipped,false);
  const n=run(r,"_.set('Lina.hp',null);\n_.set('Lina.affinity','not number');");assert.deepEqual(n.stat_data.Lina.hp,[null,'体力，0–100']);assert.equal(n.success,1);assert.equal(n.skipped,1);assert.equal(n.stat_data.Lina.affinity,8);
});

test('strictSet affects implicit tuple write; explicit [0] and array-valued tuples have unambiguous rules', () => {
  const r=run(init({$meta:{strictSet:true},hp:[80,'energy']}),"_.set('hp',70);");assert.equal(r.stat_data.hp,70);
  const x=run(init({$meta:{strictSet:true},hp:[80,'energy']}),"_.set('hp[0]',70);");assert.deepEqual(x.stat_data.hp,[70,'energy']);
  const a=run(init({hp:['full','description']}),"_.set('hp',['low','new data']);");assert.deepEqual(a.stat_data.hp,[['low','new data'],'description']);
  const b=run(init({list:[[1,2],'description']}),"_.set('list[0]',[3,4]);");assert.deepEqual(b.stat_data.list,[[3,4],'description']);
});

test('add numeric deltas, stable decimal precision, tuple and ISO dates; boolean/string/calls are skipped', () => {
  const r=run(init({n:0.1,hp:[80,'energy'],when:'2026-01-01T00:00:00Z',flag:true,text:'80'}),"_.add('n',0.2);\n_.add('hp',-5);\n_.add('when',60000);\n_.add('flag',true);\n_.add('text',1);\n_.add('n',Math.random());");
  assert.equal(r.success,3);assert.equal(r.skipped,3);assert.equal(r.stat_data.n,0.3);assert.deepEqual(r.stat_data.hp,[75,'energy']);assert.equal(r.stat_data.when,'2026-01-01T00:01:00.000Z');assert.equal(r.stat_data.flag,true);assert.equal(r.stat_data.text,'80');
});

test('set/add/insert missing paths are skipped; known primitive target never becomes collection', () => {
  const r=run(init({n:1}),"_.set('missing',2);\n_.add('missing',1);\n_.insert('missing','x',1);\n_.insert('n','x',1);\n_.set('n',2);");
  assert.equal(r.success,1);assert.equal(r.skipped,4);assert.deepEqual(r.stat_data,{n:2});
});

test('insert/assign append, index, hyphen, object keys and merge respect schema default locks', () => {
  const r=run(init(openData()),"_.insert('bag','map');\n_.assign('bag',0,'lamp');\n_.insert('bag','-','end');\n_.insert('obj','new.key',3);\n_.assign('obj',{a:9,c:4});\n_.insert('fixed','new',3);\n_.assign('fixed',{a:2});\n_.insert('fixed','a',2);");
  assert.equal(r.success,6,JSON.stringify(r.diagnostics));assert.equal(r.skipped,2);assert.deepEqual(r.stat_data.bag,['lamp','key','letter','coin','map','end']);assert.equal(r.stat_data.obj['new.key'],3);assert.equal(r.stat_data.obj.a,9);assert.equal(r.stat_data.fixed.a,2);
  const locked=run(init({arr:[1,2,3]}),"_.insert('arr',4);");assert.equal(locked.skipped,1);
});

test('metadata templates merge inserted values and preserve strict/concat settings', () => {
  const r=run(init({$meta:{concatTemplateArray:false},obj:{$meta:{extensible:true,template:{kind:'key',qty:1}}},arr:[{$arrayMeta:true,$meta:{extensible:true,template:['fallback','note']}}]}),"_.insert('obj','new',{qty:2});\n_.insert('arr',['value']);");
  assert.equal(r.success,2);assert.deepEqual(r.stat_data.obj.new,{kind:'key',qty:2});assert.deepEqual(r.stat_data.arr,[['value','note']]);
  const x=run(init({arr:[{$arrayMeta:true,$meta:{extensible:true,template:['description']}}]}),"_.insert('arr',80);");assert.deepEqual(x.stat_data.arr,[[80,'description']]);
});

test('remove/delete/unset support full path, array value/index, object key/index and required protection', () => {
  const base=openData();base.obj.$meta.required=['a'];
  const r=run(init(base),"_.remove('bag','letter');\n_.delete('bag',0);\n_.unset('obj','b');\n_.remove('obj','a');\n_.remove('fixed.a');");
  assert.equal(r.success,3);assert.equal(r.skipped,2);assert.deepEqual(r.stat_data.bag,['coin']);assert.deepEqual(r.stat_data.obj,{a:1});
  const x=run(init(openData()),"_.remove('obj',1);\n_.remove('bag[1]');");assert.equal(x.success,2);assert.deepEqual(x.stat_data.obj,{a:1});assert.deepEqual(x.stat_data.bag,['key','coin']);
  const lock=run(init({arr:[1,2,3]}),"_.remove('arr[0]');");assert.equal(lock.skipped,1);assert.deepEqual(lock.stat_data.arr,[1,2,3]);
});

test('JSONPatch replace/delta/add/insert/remove/move use pointers and retain exact input order with legacy', () => {
  const raw={ $meta:{extensible:true},n:1,'a/b':{'~key':2},arr:['$__META_EXTENSIBLE__$','a','b','c'],done:['$__META_EXTENSIBLE__$'] };
  const patch=[{op:'replace',path:'/a~1b/~0key',value:4},{op:'delta',path:'/n',value:2},{op:'add',path:'/arr/-',value:'d'},{op:'insert',path:'/arr/1',value:'x'},{op:'remove',path:'/arr/0'},{op:'move',from:'/arr/0',path:'/done/-'}];
  const text=block("_.set('n',10);\n<JSONPatch>"+JSON.stringify(patch)+"</JSONPatch>\n_.add('n',1);");
  const r=run(init(raw),text);assert.equal(r.skipped,0,JSON.stringify(r.diagnostics));assert.equal(r.success,8);assert.equal(r.stat_data.n,13);assert.equal(r.stat_data['a/b']['~key'],4);assert.deepEqual(r.stat_data.arr,['b','c','d']);assert.deepEqual(r.stat_data.done,['x']);
});

test('JSONPatch strings never execute nested commands or prematurely terminate tags; unsupported operations skipped', () => {
  const patch=[{op:'replace',path:'/text',value:'</JSONPatch> _.set("n",999); <UpdateVariable>'},{op:'copy',from:'/n',path:'/other'},{op:'test',path:'/n',value:1},{op:'replace',path:'/n'},{op:'replace',path:'/bad~2x',value:2}];
  const text='<JSONPatch>'+JSON.stringify(patch)+'</JSONPatch>';const p=M.parseUpdates(text);assert.equal(p.commands.length,1);assert.equal(p.skipped,4);
  const r=M.applyUpdates({n:1,text:''},p);assert.equal(r.success,1);assert.equal(r.stat_data.n,1);assert.equal(r.stat_data.text,patch[0].value);assert.equal(r.diagnostics[0].patchIndex,1);
});

test('move is atomic, rejects parent-to-child, missing destination and protected source', () => {
  const raw={$meta:{extensible:true},source:{$meta:{extensible:true},x:1},locked:{x:2},target:{$meta:{extensible:true}}};
  for(const op of [{op:'move',from:'/source',path:'/source/nested'},{op:'move',from:'/source/x',path:'/missing/y'},{op:'move',from:'/locked/x',path:'/target/y'}]){
    const state=init(raw),r=run(state,'<JSONPatch>'+JSON.stringify([op])+'</JSONPatch>');assert.equal(r.skipped,1);assert.deepEqual(r.stat_data,state.stat_data);
  }
  const r=run(init(raw),'<JSONPatch>[{"op":"move","from":"/source/x","path":"/target/y"}]</JSONPatch>');assert.equal(r.success,1);assert.deepEqual(r.stat_data.source,{});assert.equal(r.stat_data.target.y,1);
});

test('analysis and incomplete blocks never apply; bare text is opt-in; known aliases work', () => {
  const text='<think><UpdateVariable>_.set("n",99);</UpdateVariable></think>\n<UpdateVariable>_.set("n",7);';
  const p=M.parseUpdates(text);assert.equal(p.commands.length,0);assert.equal(p.skipped,1);assert.equal(M.applyUpdates({n:1},p).stat_data.n,1);
  assert.equal(M.parseUpdates('_.set("n",7);').commands.length,0);assert.equal(M.parseUpdates('_.set("n",7);',{allowBare:true}).commands.length,1);
  assert.equal(M.parseUpdates('<VariableUpdate>_.set("n",2);</VariableUpdate><update>_.set("n",3);</update>').commands.length,2);
});

test('unsupported templates and nested code cannot smuggle a second recognized update', () => {
  const text=block("_.set('text',`string ); _.set('n',999); </UpdateVariable>`);\nif (true) _.set('n',777);\n(()=>{_.set('n',666);})();\n_.add('n',1);");
  const parsed=M.parseUpdates(text),result=M.applyUpdates({text:'',n:1},parsed);
  assert.equal(result.stat_data.n,2,JSON.stringify(result));assert.equal(result.stat_data.text,'');assert.equal(result.success,1);assert.equal(result.skipped,3);
  const fenced=run(init({n:1}),'<UpdateVariable>\n```js\n_.set("n",2);\n```\n</UpdateVariable>');assert.equal(fenced.stat_data.n,2);
});

test('YAML patch block scalars keep markup and command-looking text as data', () => {
  const text='<UpdateVariable>\n<JSONPatch>\n- op: replace\n  path: /text\n  value: |-\n    Lina writes </JSONPatch> _.set("n",999);\n    <UpdateVariable>literal</UpdateVariable>\n</JSONPatch>\n_.add("n",1);\n</UpdateVariable>';
  const r=run(init({text:'',n:1}),text);assert.equal(r.skipped,0,JSON.stringify(r.diagnostics));assert.equal(r.success,2);assert.equal(r.stat_data.n,2);assert.ok(r.stat_data.text.includes('_.set("n",999)'));
  assert.deepEqual(M.parseYaml('---\nx: 1\n...\n'),{x:1});
});

test('malformed/unknown/executable input receives reason+position and later valid commands still apply', () => {
  globalThis.__mvuAttack=0;
  const text=block("_.unknown('n',1);\n_.set('n',(()=>{globalThis.__mvuAttack=9;return 7;})());\n_.set('n',`${globalThis.__mvuAttack=8}`);\n_.set('n');\n_.set('n',3);");
  const p=M.parseUpdates(text),r=M.applyUpdates({n:1},p);assert.equal(globalThis.__mvuAttack,0);delete globalThis.__mvuAttack;
  assert.equal(r.success,1);assert.equal(r.skipped,4);assert.equal(r.stat_data.n,3);for(const d of r.diagnostics){assert.equal(typeof d.line,'number');assert.equal(typeof d.column,'number');assert.ok(d.code);assert.ok(d.message);}
  assert.equal(r.diagnostics[0].line,2);assert.equal(r.diagnostics[0].column,1);
});

test('prototype pollution is rejected at every input and path boundary including encoded pointers', () => {
  const badKeys=['__proto__','constructor','prototype'];
  for(const k of badKeys){
    assert.equal(init('{"'+k+'":{"polluted":true}}').skipped,1);
    assert.equal(M.writePath({},k+'.polluted',true,{create:true}).ok,false);
    assert.equal(M.readPath({},k+'.polluted').found,false);
    const state=init({$meta:{extensible:true},obj:{$meta:{extensible:true}}});
    assert.equal(run(state,"_.insert('obj',"+JSON.stringify(k)+",{polluted:true});").skipped,1);
    assert.equal(run(state,'<JSONPatch>'+JSON.stringify([{op:'add',path:'/'+k+'/polluted',value:true}])+'</JSONPatch>').skipped,1);
  }
  assert.equal(init('{"\\u005f\\u005fproto__":1}').skipped,1);assert.equal({}.polluted,undefined);assert.equal(Object.prototype.polluted,undefined);
  let getterCalls=0;const accessor={};Object.defineProperty(accessor,'x',{enumerable:true,get(){getterCalls++;return 1;}});assert.equal(M.writePath(accessor,'x',2).ok,false);assert.equal(M.readPath(accessor,'x').found,false);assert.equal(getterCalls,0);
});

test('limits bound depth, volume, commands, indices and nonfinite numbers without partial failed mutation', () => {
  let nested=0;for(let i=0;i<M.LIMITS.depth+2;i++)nested={x:nested};assert.equal(init(nested).skipped,1);
  assert.throws(()=>M.parseLiteral('1e999'));assert.throws(()=>M.parseData('x'.repeat(M.LIMITS.text+1)));
  const state=init({n:1,arr:['$__META_EXTENSIBLE__$']});const r=run(state,"_.insert('arr',999999,'x');\n_.set('n',1e999);\n_.add('n',1);");assert.equal(r.success,1);assert.equal(r.skipped,2);assert.deepEqual(r.stat_data.arr,[]);assert.equal(r.stat_data.n,2);
  const many=M.parseUpdates(block(Array.from({length:520},()=>"_.add('n',1);").join('\n')));assert.equal(many.commands.length,M.LIMITS.commands);assert.ok(many.diagnostics.some(d=>d.code==='command_limit'));
  const cycle={};cycle.self=cycle;assert.equal(M.writePath(cycle,'x',1,{create:true}).ok,false);
});

test('get/format macro reader uses explicit scopes, returns null for missing, raw tuple and filters metadata recursively', () => {
  const scopes={message:{stat_data:{Lina:{hp:[80,'energy'],name:'Lina',$hidden:1},$secret:2}},chat:{x:3},global:{x:4}};
  assert.equal(M.readMacro('get_message_variable','stat_data.Lina.hp',scopes).text,'[80,"energy"]');assert.equal(M.readMacro('get_message_variable','stat_data.Lina.hp[0]',scopes).text,'80');
  assert.equal(M.readMacro('get_chat_variable','x',scopes).text,'3');assert.equal(M.readMacro('get_global_variable','x',scopes).text,'4');assert.equal(M.readMacro('get_message_variable','missing',scopes).text,'null');
  assert.equal(M.readMacro('get_message_variable','stat_data.Lina.name',scopes).text,'Lina');assert.equal(M.readMacro('get_message_variable','stat_data',scopes).text.includes('$'),false);
  assert.equal(M.readMacro('get_message_variable','stat_data[&quot;Lina&quot;].hp[0]',scopes).text,'80');
  assert.equal(M.readMacro('getvar','x',scopes).supported,false);assert.equal(M.readMacro('get_message_variable','constructor.prototype',scopes).diagnostics[0].code,'unsafe_key');
  assert.equal(M.readMacro('get_message_variable_quoted','stat_data',scopes).supported,false);
  const formatted=M.readMacro('format_message_variable_quoted','stat_data',scopes);assert.equal(formatted.supported,true);assert.deepEqual(M.parseYaml(formatted.text),{Lina:{hp:[80,'energy'],name:'Lina'}});
});

test('v0.25 snapshots preserve stat_data+schema through delete, rewrite, branch; no globals or input mutation', () => {
  const initial=init(openData()),chat={messages:[],tavernVariables:{oldLocal:'kept',stat_data:initial.stat_data,schema:initial.schema}},settings={tavernGlobalVariables:{counter:99}};
  T.captureVariables(chat);
  function archive(id,text){const applied=M.applyUpdates(chat.tavernVariables.stat_data,text,{schema:chat.tavernVariables.schema});chat.tavernVariables.stat_data=applied.stat_data;chat.tavernVariables.schema=applied.schema;const message={id,role:'assistant',content:text,mvuReport:{success:applied.success,skipped:applied.skipped}};T.captureVariables(chat,message);chat.messages.push(message);return message;}
  const m1=archive('one',block("_.add('Lina.affinity',2);_.insert('bag','map');"));const original=m1.content;
  const m2=archive('two',block("_.add('Lina.affinity',3);"));assert.equal(chat.tavernVariables.stat_data.Lina.affinity,10);
  T.rollbackVariables(chat,[m1]);assert.equal(chat.tavernVariables.stat_data.Lina.affinity,7);assert.equal(chat.tavernVariables.oldLocal,'kept');assert.deepEqual(settings.tavernGlobalVariables,{counter:99});
  const branch={messages:[json(m1)]};T.forkVariables(chat,branch,branch.messages);const forkUpdate=M.applyUpdates(branch.tavernVariables.stat_data,block("_.insert('bag','branch map');"),{schema:branch.tavernVariables.schema});assert.equal(forkUpdate.success,1);assert.equal(chat.tavernVariables.stat_data.bag.includes('branch map'),false);
  T.rollbackVariables(chat,[]);chat.messages=[];archive('rewrite',block("_.set('Lina.affinity',50);"));assert.equal(chat.tavernVariables.stat_data.Lina.affinity,50);assert.equal(m1.content,original);assert.equal(m2.tavernVariableSnapshot.stat_data.Lina.affinity,10);
});

test('deepest accepted data and schema survive existing snapshot clone limits exactly', () => {
  let raw={value:1};for(let i=0;i<M.LIMITS.depth-1;i++)raw={child:raw};const r=init(raw);assert.equal(r.skipped,0,JSON.stringify(r.diagnostics));
  const chat={tavernVariables:{stat_data:r.stat_data,schema:r.schema}},message={};T.captureVariables(chat,message);
  assert.equal(JSON.stringify(message.tavernVariableSnapshot.stat_data),JSON.stringify(r.stat_data));assert.equal(JSON.stringify(message.tavernVariableSnapshot.schema),JSON.stringify(r.schema));
});

test('explicit stat_data deletion is recorded, replayed and not silently reinitialized on plain replies',async()=>{
  const h=runtimeHarness();h.append('u1','Lina synthetic','user');const changed=h.append('a1',block("_.add('Lina.hp',1);"));
  delete h.chat.tavernVariables.stat_data;await h.checkpoint();
  assert.deepEqual(json(changed.mvuManualV026.stat_data),[{path:[],remove:true}]);assert.equal(Object.hasOwn(changed.tavernVariableSnapshot,'stat_data'),false);
  assert.equal(h.context.mvuInitChatV026(h.chat),false);h.append('u2','continue','user');const plainReply=h.append('a2','Lina rests.');assert.equal(plainReply.mvuReportV026.skipped,0);
  h.replay(0);assert.equal(Object.hasOwn(h.chat.tavernVariables,'stat_data'),false);assert.equal(Object.hasOwn(plainReply.tavernVariableSnapshot,'stat_data'),false);assert.equal(h.chat.tavernVariables.keep,'ordinary');
  const failed=h.append('a3',block("_.set('Lina.hp',5);"));assert.equal(failed.mvuReportV026.success,0);assert.equal(failed.mvuReportV026.skipped,1);assert.equal(Object.hasOwn(h.chat.tavernVariables,'stat_data'),false);
  const fork={messages:json(h.chat.messages)};T.forkVariables(h.chat,fork,fork.messages);assert.equal(Object.hasOwn(fork.tavernVariables,'stat_data'),false);
});

test('replace with an empty variable table preserves both root removals and deleting that message restores baseline',async()=>{
  const h=runtimeHarness();h.append('u1','Lina synthetic','user');const removed=h.append('a1',block("_.add('Lina.hp',1);"));
  h.chat.tavernVariables={};await h.checkpoint();
  for(const field of ['stat_data','schema'])assert.deepEqual(json(removed.mvuManualV026[field]),[{path:[],remove:true}]);
  const last=h.append('a2','Lina rests.');h.replay(0);assert.deepEqual(json(h.chat.tavernVariables),{});assert.deepEqual(json(last.tavernVariableSnapshot),{});
  h.chat.messages.splice(1,1);h.replay(1);assert.equal(h.chat.tavernVariables.stat_data.Lina.hp,10);assert.ok(h.chat.tavernVariables.schema);assert.equal(last.content,'Lina rests.');
});

test('schema-only deletion persists until an actual update, and explicit root re-addition follows removal in order',async()=>{
  const h=runtimeHarness();const first=h.append('a1',block("_.add('Lina.hp',1);"));
  delete h.chat.tavernVariables.schema;await h.checkpoint();const plainReply=h.append('a2','Lina rests.');
  h.replay(0);assert.equal(Object.hasOwn(first.tavernVariableSnapshot,'schema'),false);assert.equal(Object.hasOwn(plainReply.tavernVariableSnapshot,'schema'),false);assert.equal(h.chat.tavernVariables.stat_data.Lina.hp,11);
  const update=h.append('a3',block("_.set('Lina.hp',12);"));assert.equal(update.mvuReportV026.success,1);assert.ok(h.chat.tavernVariables.schema);
  delete h.chat.tavernVariables.stat_data;await h.checkpoint();h.chat.tavernVariables.stat_data={Lina:{hp:30}};await h.checkpoint();
  h.replay(0);assert.equal(h.chat.tavernVariables.stat_data.Lina.hp,30);assert.equal(update.mvuManualV026.stat_data.at(-2).remove,true);assert.deepEqual(json(update.mvuManualV026.stat_data.at(-1).path),[]);
});

test('distributed Lina synthetic JSON/YAML fixtures produce the same declared legacy/JSONPatch result', () => {
  const root=path.resolve(__dirname,'../测试卡/v026_synthetic/mvu'),read=name=>fs.readFileSync(path.join(root,name),'utf8'),expected=JSON.parse(read('expected-after.json'));
  for(const initialization of ['init-json.json','init-yaml.yaml'])for(const update of ['updates-legacy.txt','updates-jsonpatch.txt']){
    const state=init(read(initialization));assert.equal(state.skipped,0,initialization+JSON.stringify(state.diagnostics));const result=run(state,read(update));assert.equal(result.success,5);assert.equal(result.skipped,0,update+JSON.stringify(result.diagnostics));assert.deepEqual(result.stat_data,expected);
  }
});

(async()=>{let passed=0;const results=[];for(const {name,fn} of cases){try{await fn();passed++;results.push({name,passed:true});console.log('PASS '+name);}catch(error){results.push({name,passed:false,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);}}console.log(`\n${passed}/${cases.length} MVU groups passed`);if(process.env.MIZUKI_MVU_REPORT){fs.mkdirSync(path.dirname(process.env.MIZUKI_MVU_REPORT),{recursive:true});fs.writeFileSync(process.env.MIZUKI_MVU_REPORT,JSON.stringify({synthetic:true,passed,total:cases.length,results},null,2));}process.exitCode=passed===cases.length?0:1;})();
