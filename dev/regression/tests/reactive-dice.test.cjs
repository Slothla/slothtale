const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const t=require('node:test'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.env.MIZUKI_HTML,'utf8');
const former=html.slice(html.indexOf('globalThis.MizukiWorld ='),html.indexOf('const World=globalThis.MizukiWorld;'));
const current=html.slice(html.indexOf('const Dice=(()=>'),html.indexOf('const diceJobs=new Map();'));
assert.doesNotMatch(former+current,/Math\.random/);
const c=vm.createContext({structuredClone,crypto:require('node:crypto').webcrypto});
vm.runInContext(former+'\nconst World=globalThis.MizukiWorld;\n'+current+'\nthis.D=Dice;',c);
const D=c.D,W=c.MizukiWorld;
const fixture=n=>JSON.parse(fs.readFileSync(path.join(__dirname,'../测试卡/Lina_cases',n),'utf8'));
const item=(kind,add)=>({...D.itemTemplate(kind),kind,...add});
const draw=(i,fill)=>D.draw(i,{}, {},[],'normal',fill).result;
function sample(input,count=100000){
 const results=new Map();
 for(let i=0;i<count;i++){const v=draw(input).value;results.set(v,(results.get(v)||0)+1)}
 return x=>(results.get(x)||0)/count;
}
function near(actual,expect){assert.ok(Math.abs(actual-expect)<.01,{actual,expect})}
t('100,000 range draws, including rejection of a high word and wide integers',()=>{
 const get=sample(item('integer',{min:-2,max:2}));
 for(let n=-2;n<=2;n++)near(get(n),.2);
 const sequence=[0xffffffff,7];
 assert.equal(draw(item('integer',{min:1,max:10}),a=>{a[0]=sequence.shift()}).value,8);
 assert.equal(draw(item('integer',{min:-Number.MAX_SAFE_INTEGER,max:Number.MAX_SAFE_INTEGER}),a=>a.fill(0)).value,-Number.MAX_SAFE_INTEGER);
});
t('100,000 weighted draws and 100,000 fractional chance draws',()=>{
 const get=sample(item('weighted',{options:[{value:'a',weight:.42},{value:'b',weight:.18},{value:'c',weight:.4}]}));
 near(get('a'),.42);near(get('b'),.18);near(get('c'),.4);
 const yes=sample(item('chance',{chance:15.25}));near(yes(true),.1525);near(yes(false),.8475);
});
t('100,000 expressions verify each die and triangular summed distribution',()=>{
 const spec=item('dice',{expr:'2d6+1'}),distribution=Array(14).fill(0),faces=[Array(7).fill(0),Array(7).fill(0)];
 for(let i=0;i<100000;i++){
  const r=draw(spec);
  assert.equal(r.value,r.points[0]+r.points[1]+1);
  for(const [j,p] of r.points.entries())faces[j][p]++;
  distribution[r.value]++;
 }
 for(const samples of faces)for(let v=1;v<=6;v++)near(samples[v]/100000,1/6);
 for(let v=3;v<=13;v++)near(distribution[v]/100000,(6-Math.abs(v-8))/36);
 assert.equal(D.expression('21d6'),null);assert.equal(D.expression('1d1001'),null);
});
t('v1 legacy table uses identical seeded draw, predicates and cooldowns',()=>{
 const old=fixture('lina-world.json'),v2=D.migrate(old),i=v2.items[0];
 const rng=()=>{let n=34567;return a=>{for(let j=0;j<a.length;j++)a[j]=(n=(Math.imul(1664525,n)+1013904223)>>>0)}};
 const a=rng(),b=rng(),history=[{world:{tier:'major',eventId:'generator',text:'prior'}}];
 for(let n=0;n<200;n++){
  assert.deepEqual(W.choose(old,history,old.state,{location:'Kitchen'},n%2?'quiet':'lively',a),D.draw(i,old.state,{location:'Kitchen'},history,n%2?'quiet':'lively',b).result.classic);
 }
});
t('draft completion keeps valid rows and lists rejected entries; loose envelopes',()=>{
 const draft=W.parseLoose('说明文字 {标记}\n```json\n{"items":[{"id":"fine","kind":"integer"},{"id":"bad","kind":"dice","expr":"21d6"}]}\n```');
 const out=D.draft(draft);
 assert.equal(out.table.items.length,1);assert.equal(out.table.items[0].max,6);assert.equal(out.warnings.length,1);
 assert.ok(D.validate(fixture('lina-dice-v2.json')));
});
t('replay tracks the source and ignores removed branches and undeclared keys',()=>{
 const io=x=>JSON.parse(JSON.stringify(x)), table=fixture('lina-dice-v2.json');
 const turns=[{role:'user',dice:[{writes:{weather:'雨',unauthorized:'x'}}]},{role:'assistant',diceStory:{weather:'晴'}},{role:'user',diceManual:{weather:'雾'}}];
 assert.deepEqual(io(D.replay(table,turns.slice(0,1)).weather),{value:'雨',round:1,source:'dice'});
 assert.deepEqual(io(D.replay(table,turns.slice(0,2)).weather),{value:'晴',round:1,source:'story'});
 assert.deepEqual(io(D.replay(table,turns).weather),{value:'雾',round:2,source:'manual'});
 assert.equal(D.replay(table,turns).unauthorized,undefined);
});
t('story time crosses midnight, story writes reset the timer and a missing clock falls back to six turns',()=>{
 const timeCode=html.slice(html.indexOf('function diceMinutes('),html.indexOf('function diceRequestMessages('));
 vm.runInContext(timeCode+'\nthis.isDue=diceDue;',c);
 const i=item('integer',{min:1,max:6,writeState:'weather',trigger:{every:'storyTime',n:15,timeField:'clock'}});
 const turn=clock=>({role:'assistant',trackerSnapshot:{values:{clock}}});
 const msgs=[turn('23:50'),{role:'user'},turn('00:05')];
 assert.equal(c.isDue(i,{messages:msgs},2,{}, {},false),true);
 msgs[2].diceStory={weather:'晴'};
 assert.equal(c.isDue(i,{messages:msgs},2,{}, {},false),false);
 msgs.push({role:'user'},turn('00:19'),{role:'user'},turn('00:20'));
 assert.equal(c.isDue(i,{messages:msgs},4,{}, {},false),false);
 assert.equal(c.isDue(i,{messages:msgs},6,{}, {},false),true);
 const missing=[{role:'assistant'}];
 for(let n=0;n<6;n++)missing.push({role:'user'},{role:'assistant'});
 assert.equal(c.isDue(i,{messages:missing},10,{}, {},false),false);
 assert.equal(c.isDue(i,{messages:missing},12,{}, {},false),true);
});
