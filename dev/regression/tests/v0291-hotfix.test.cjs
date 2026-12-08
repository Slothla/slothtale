'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {createEnv}=require('./app-harness.cjs');

const page=process.env.MIZUKI_HTML||path.join(__dirname,'../../../release/index.html');
let runtime;
async function libraries(){
 if(!runtime){
  runtime=createEnv({htmlPath:page,trackerEnabled:false}).then(env=>{
   const vm=require('node:vm');
   return vm.runInContext('({mvu:MvuV026,regex:TavernRegexV025,world:TavernWorldbookV025})',env.context);
  });
 }
 return runtime;
}

test('block YAML accepts unquoted commas and keeps flow collections and unsafe tags distinct',async()=>{
 const {mvu}=await libraries();
 const parse=content=>mvu.init([{id:'lina-init',name:'[InitVar] synthetic',content}]);
 const result=parse('Lina:\n  appearance: tall, calm, precise\n  city: Paris, France\n  tags: [a, b]\n  map: {k: v}\nactors:\n  - name: Lina, keeper\n');
 assert.equal(result.skipped,0,JSON.stringify(result.diagnostics));
 assert.deepEqual(JSON.parse(JSON.stringify(result.stat_data)),{
  Lina:{appearance:'tall, calm, precise',city:'Paris, France',tags:['a','b'],map:{k:'v'}},
  actors:[{name:'Lina, keeper'}],
 });
 assert.ok(parse('value: !tag a, b').skipped);
});

test('large display replacement succeeds and limit diagnostics name the size',async()=>{
 const {regex}=await libraries();
 const ctx={mode:'display',placement:2,depth:0,characterScripts:[{id:'large',findRegex:'/LINA/g',replaceString:'x'.repeat(211880),placement:[2],markdownOnly:true}]};
 assert.equal(regex.apply('LINA',ctx).text.length,211880);
 assert.equal(regex.LIMITS.replacement,1048576);
 assert.ok(regex.LIMITS.output>=2097152);
 ctx.characterScripts[0].replaceString='x'.repeat(1048577);
 assert.match(regex.apply('LINA',ctx).diagnostics[0].message,/1,048,577.*1,048,576/);
 ctx.characterScripts[0].replaceString='x'.repeat(1048576);
 assert.equal(regex.apply('LINALINALINA',ctx).diagnostics[0].code,'output_limit');
});

test('combined world-book budget preserves six trigger slots and warns on constant overflow',async()=>{
 const {world}=await libraries();
 const constants=Array.from({length:20},(_,i)=>({id:'c'+i,content:'Lina permanent',constant:true,enabled:true}));
 const triggers=Array.from({length:8},(_,i)=>({id:'t'+i,content:'Lina recall',keys:['port'],enabled:true}));
 const entries=constants.concat(triggers);
 const chosen=world.evaluate({entries,messages:[{role:'user',content:'port'}],maxChars:300,maxEntries:6,splitConstantBudget:true,constantMaxChars:900});
 assert.equal(chosen.constants.length,20);
 assert.equal(chosen.triggered.length,6);
 assert.equal(chosen.remainingEntries,0);
 const strict=world.evaluate({entries,messages:[{role:'user',content:'port'}],maxChars:150,maxEntries:50,reportConstantBudget:true});
 const warning=strict.warnings.find(row=>row.code==='constant_budget_overflow');
 assert.match(warning.message,/150 字.*2,000,000.*英文.*中文/);
});
