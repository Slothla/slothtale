/* Pure boundary validation. Runtime security is separately exercised in Chromium. */
const test=require('node:test');
const assert=require('node:assert/strict');
const S=require('../../script-sandbox-v026.js');

test('only a genuine deny-all network response policy satisfies the prerequisite',()=>{
  for(const s of ['()',' (); webrtc=block; redirects=block '])assert.equal(S.headerIsDenyAll(s),true);
  for(const s of [null,'','(response-origin)','("https://example.com")','(); webrtc=allow','(); redirects=allow','()\nConnection-Allowlist: (*)'])assert.equal(S.headerIsDenyAll(s),false);
});
test('domain grants are exact normalized HTTP origins and never the application origin',()=>{
  assert.deepEqual(S.normalizeDomains(['cdn.example','https://cdn.example/','https://app.example','https://user:pass@bad.example','https://*.example','https://bad.example/x','javascript:alert(1)','https://bad.example\n','https://cdn.example:8443'],'https://app.example'),['https://cdn.example','https://cdn.example:8443']);
});
test('permissions never inherit truthy card strings or enable an unconfirmed action',()=>{
  assert.deepEqual(S.normalizePermissions({run:'allow',generate:1,network:true,domains:['a.example']}),{run:false,generate:false,editHistory:false,injectPrompt:false,network:true,domains:['https://a.example']});
});
test('unknown methods, unexpected arguments and foreign data objects are refused',()=>{
  for(const [m,a] of [['getSettings',[]],['getMessages',[{chatId:'other'}]],['getVariables',[{type:'chat',characterId:'other'}]],['getCharacter',['other']],['setVariables',['chat',new Date()]],['generate',[{model:'other'}]]])assert.throws(()=>S.validateCall(m,a));
});
test('prototype pollution and secret-shaped bridge fields are rejected recursively',()=>{
  for(const key of ['__proto__','constructor','prototype','apiKey','settings','otherChats'])assert.throws(()=>S.validateCall('setVariables',['chat',JSON.parse('{"stat_data":{"'+key+'":"x"}}')]));
  assert.throws(()=>S.validateCall('deleteVariable',['chat','stat_data.__proto__.value']));
});
test('valid nested MVU values and explicit replace semantics survive validation',()=>{
  const args=['chat',{stat_data:{角色:{体力:[80,'0–100']}}},{replace:true}];
  assert.deepEqual(S.validateCall('setVariables',args),args);
  assert.throws(()=>S.validateCall('setVariables',['chat',{}, {replace:'true'}]));
});
test('read range is bounded to 200 and numeric historical indices remain supported',()=>{
  assert.deepEqual(S.validateCall('getMessages',[{last:400}]),[{last:200}]);
  assert.deepEqual(S.validateCall('getMessages',[{from:-1,to:-1}]),[{from:-1,to:-1}]);
  assert.throws(()=>S.validateCall('getMessages',[{last:-1}]));
  assert.deepEqual(S.validateCall('setHeight',[9000]),[1600]);
});
test('network requests cannot smuggle credentials, request settings, unsupported methods or headers',()=>{
  for(const request of [{url:'https://a.example',headers:{authorization:'Bearer x'}},{url:'https://a.example',headers:{cookie:'x'}},{url:'https://a.example',credentials:'include'},{url:'https://a.example',method:'CONNECT'}])assert.throws(()=>S.validateCall('networkRequest',[request]));
  assert.deepEqual(S.validateCall('networkRequest',[{url:'https://a.example',method:'post',headers:{'content-type':'application/json'},body:'{}'}])[0].method,'POST');
});
test('message and character results exclude settings, avatars, raw cards and extra conversations',()=>{
  const message=S.responseValue('getMessage',{id:'m1',index:2,role:'assistant',content:'Lina',apiKey:'SECRET',settings:{x:1},otherChats:[{content:'PRIVATE'}],reasoning:'hidden'});
  assert.deepEqual(message,{id:'m1',index:2,role:'assistant',content:'Lina'});
  const c=S.responseValue('getCharacter',{name:'Lina',description:'synthetic',apiKey:'SECRET',avatar:'PRIVATE',extensions:{scripts:'PRIVATE'},character_book:{entries:[{content:'station',apiKey:'SECRET'}]}});
  assert.deepEqual(c,{name:'Lina',description:'synthetic',character_book:{entries:[{content:'station'}]}});
});
test('result sanitation caps messages and strips accidental secret fields from variables',()=>{
  assert.equal(S.responseValue('getMessages',Array.from({length:250},(_,i)=>({id:i,content:'x'}))).length,200);
  assert.deepEqual(S.responseValue('getVariables',{stat_data:{hp:80,apiKey:'SECRET'},settings:{x:1}}),{stat_data:{hp:80}});
});
test('public scalar fields cannot carry nested objects from an accidental dispatcher response',()=>{
  assert.deepEqual(S.responseValue('getMessage',{id:'m1',content:{private:'nested data'},name:['other']}),{id:'m1'});
  assert.deepEqual(S.responseValue('getCharacter',{name:{private:'nested data'},greetings:['hello',{private:'nested data'}],character_book:{entries:[{content:{private:'nested data'},keys:['station',{private:'nested data'}]}]}}),{greetings:['hello'],character_book:{entries:[{keys:['station']}]}});
  assert.deepEqual(S.responseValue('networkRequest',{status:200,bodyBase64:'eA==',headers:{'content-type':'text/plain','set-cookie':'PRIVATE',authorization:'PRIVATE'}}),{status:200,bodyBase64:'eA==',headers:{'content-type':'text/plain'}});
  assert.deepEqual(S.eventValue('generation_ended',{requestId:'r1',status:{private:'nested data'}}),{requestId:'r1'});
});
test('generation ACK, cancellation IDs and public event IDs cross the exact permitted shape',()=>{
  assert.deepEqual(S.responseValue('generate',{started:true,requestId:'r1',apiKey:'SECRET'}),{started:true,requestId:'r1'});
  assert.deepEqual(S.responseValue('runCommand',{ok:true,pipe:'done',settings:{}}),{ok:true,pipe:'done'});
  assert.deepEqual(S.eventValue('generation_ended',{requestId:'r1',messageId:'m1',status:'success',settings:{}}),{messageId:'m1',requestId:'r1',status:'success'});
  assert.throws(()=>S.eventValue('settings_changed',{}));
});
test('native network policy stays deny-all even with network broker grants',()=>{
  const csp=S.runtimeCSP();
  assert.match(csp,/connect-src 'none'/);assert.match(csp,/worker-src 'none'/);assert.match(csp,/frame-src 'none'/);assert.match(csp,/form-action 'none'/);
  assert.doesNotMatch(csp,/https?:|unsafe-eval|\*/);
});
test('oversized strings, cycles and deep structured payloads are refused before business dispatch',()=>{
  assert.throws(()=>S.validateCall('toast',['x'.repeat(1001)]));
  assert.throws(()=>S.validateCall('setVariables',['chat',{value:'x'.repeat(200000)}]));
  const cycle={};cycle.self=cycle;assert.throws(()=>S.validateCall('setVariables',['chat',cycle]));
  let deep={};for(let i=0;i<30;i++)deep={child:deep};assert.throws(()=>S.validateCall('setVariables',['chat',deep]));
});
