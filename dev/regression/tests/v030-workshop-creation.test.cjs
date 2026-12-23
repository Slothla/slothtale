/* 工坊 W3：创作流程。验收 WC-01…04、WC-06，WF-03 / WF-04、WE-01 / WE-08 的创作侧。
 * 只用合成 Lina（dev/regression/测试卡/workshop_synthetic/合成Lina_W3_创作夹具.json）。
 * 模型调用全部走注入的假传输层：不发真实请求，不用真实 Key，哨兵是合成字符串。
 * 受控输出只验证流程；人物写得好不好由人工评审（见 docs/workshop/W3_notes.md），这里不用关键词断言代替。
 */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../../..');
const source=name=>fs.readFileSync(path.join(root,'src',name+'.js'),'utf8');
const fixture=()=>JSON.parse(fs.readFileSync(path.join(__dirname,'../测试卡/workshop_synthetic/合成Lina_W3_创作夹具.json'),'utf8'));
const SRC=['core/role_fields','workshop/fields_facade','workshop/model','workshop/project','workshop/model_gateway',
  'workshop/export_ccv2','workshop/export_od','workshop/export_plan','workshop/scb_templates','workshop/audit','workshop/creation'];
const KEY='SYNTHETIC-KEY-SENTINEL-W3';

// 假传输层：按任务排好受控输出，记录每一次“发出”的请求。Key 哨兵只存在于这个闭包里。
function host(){
  let seq=0;const sent=[],script={},credentials={key:KEY};
  const services={id:()=>'id'+(++seq),now:()=>'2026-12-08T00:00:00Z',hash:v=>createHash('sha256').update(v).digest('hex'),
    collect:()=>{const rows=[];return {begin:kind=>(u,m)=>rows.push({kind,...u,...m}),records:()=>rows.slice(),total:()=>({requests:rows.length})};},
    request:async(route,args)=>{
      assert.equal(typeof credentials.key,'string');
      const task=Object.entries(h.table).find(([,t])=>t.instruction===args.messages[0].content)?.[0];
      const input=JSON.parse(args.messages[1].content);
      sent.push({route,task,input,system:args.messages[0].content,body:args.messages[1].content});
      const next=(script[task]??[]).shift();
      if(next===undefined)throw Error('unexpected request '+task);
      const value=typeof next==='function'?await next(input,args):next;
      return value?.raw??{text:JSON.stringify(value),usage:{prompt_tokens:10,completion_tokens:5}};
    }};
  const h=new Function('services',SRC.map(source).join('\n')+`
    const table=WorkshopSCBTemplates.tasks();
    const host=WorkshopHost.create({...services,fields:RoleFieldsC1,tasks:table});
    const exp=WorkshopExport.create({model:host.model,fields:host.fields,hash:services.hash,id:services.id});
    const codec=WorkshopCardCodec.create({model:host.model,fields:host.fields,hash:services.hash,validateCard:v=>v});
    const audit=WorkshopAudit.create({...host,templates:WorkshopSCBTemplates});
    const creation=WorkshopCreation.create({...host,templates:WorkshopSCBTemplates,audit,id:services.id});
    return {...host,table,templates:WorkshopSCBTemplates,audit,creation,exp,codec};`)(services);
  return {...h,sent,script,count:task=>sent.filter(s=>s.task===task).length};
}
const T={interview:'workshop.interview',compile:'workshop.compile',opening:'workshop.opening',audit:'workshop.audit',
  repair:'workshop.repair',recheck:'workshop.recheck',probe:'workshop.probe'};
function begin(h,options={},role={}){
  const p=h.project.create(h.model.fromRole(role));
  h.creation.start(p,options);return p;
}
function fill(h,p,fx,slots=Object.keys(fx.brief)){for(const slot of slots)h.creation.note(p,{slot,text:fx.brief[slot]});}
const head=p=>p.versions.find(v=>v.id===p.creation.draft.head);
const cell=(h,m,k)=>h.model.get(m,k);
// 预算报告与传输层计数逐项对照。
function reconcile(h,p){
  const report=h.creation.report(p),by={I:T.interview,O:T.opening,A:T.audit,V:T.recheck,P:T.probe};
  for(const row of report.rows.filter(r=>by[r.letter]))
    assert.equal(row.sent+report.steps.filter(s=>s.extra&&s.letter===row.letter).reduce((n,s)=>n+s.sent,0),h.count(by[row.letter]),row.letter);
  const sum=letters=>report.steps.filter(s=>letters.includes(s.letter)).reduce((n,s)=>n+s.sent,0);
  assert.equal(sum(['G','R']),h.count(T.compile)+h.count(T.repair));
  assert.equal(report.total,h.sent.length);
  assert.equal(p.creation.ledger.filter(r=>r.step!=='plan').reduce((n,r)=>n+r.sent,0),h.sent.length);
  return report;
}

test('WC-01 enough material with direct generation: no interview, no second confirmation, visible delegation',async()=>{
  const h=host(),fx=fixture(),p=begin(h,{workflow:'direct'});
  fill(h,p,fx);
  const ready=h.creation.readiness(p);
  assert.deepEqual([ready.ready,ready.next,ready.missing],[true,'generate',[]]);
  assert.deepEqual(await h.creation.interview(p,{route:'合成路由'}),{status:'ready',calls:0,next:'generate'});
  assert.equal(h.sent.length,0);
  h.script[T.compile]=[fx.compileLight];
  const g=await h.creation.generate(p,{route:'合成路由'});
  assert.equal(g.status,'done');assert.equal(h.sent.length,1);assert.deepEqual(h.sent.map(s=>s.task),[T.compile]);

  // 中途说“你决定”：未定的关键项记为委托并可见，访谈立即停止，不再问流程。
  const q=host(),p2=begin(q);
  fill(q,p2,fx,['identity','attraction']);
  q.script[T.interview]=[{questions:[{slot:'gender',text:'合成问题：Lina 的性别？'},{slot:'premise',text:'合成问题：访客为什么留下？'}]}];
  const round=await q.creation.interview(p2,{route:'合成路由'});
  assert.equal(round.status,'asked');assert.equal(round.questions.length,2);
  const delegated=q.creation.delegate(p2);
  assert.deepEqual(delegated.map(d=>d.slot),['gender','premise','reaction','opening']);
  const after=q.creation.readiness(p2);
  assert.deepEqual([after.ready,after.next],[true,'generate']);assert.deepEqual(after.delegated,['gender','premise','reaction','opening']);
  assert.equal(p2.creation.workflow,'direct');
  assert.deepEqual(await q.creation.interview(p2,{route:'合成路由'}),{status:'stopped',calls:0,reason:'delegated'});
  for(const row of p2.creation.brief.filter(b=>b.label==='delegated'))assert.deepEqual([row.source,row.locked],['user',false]);
  q.script[T.compile]=[fx.compileLight];
  assert.equal((await q.creation.generate(p2,{route:'合成路由'})).status,'done');
  const input=q.sent.at(-1).input;
  assert.deepEqual(input.brief.delegated.map(b=>b.slot),['gender','premise','reaction','opening']);
  assert.deepEqual(input.brief.confirmed.map(b=>b.slot),['identity','attraction']);
  // 委托的性别没有被悄悄写成已确认资料。
  assert.equal(p2.creation.brief.find(b=>b.slot==='gender').label,'delegated');
  assert.equal(q.sent.length,2);reconcile(q,p2);

  // 选了“先看简要方案”：看一次就够，之后不再重复确认。
  const s=host(),p3=begin(s,{workflow:'summary'});fill(s,p3,fx);
  assert.equal(s.creation.readiness(p3).next,'summary');
  assert.equal(s.creation.summary(p3).confirmed.length,6);
  assert.equal(s.creation.approveSummary(p3).next,'generate');assert.equal(s.sent.length,0);
});

test('WC-02 sparse concept: two to four questions a round, a checkpoint near round four, confirmed items never re-asked',async()=>{
  const h=host(),fx=fixture(),p=begin(h);
  fill(h,p,fx,['identity']);
  const ask=(...slots)=>({questions:slots.map((slot,i)=>({slot,text:'合成问题 '+slot+' #'+h.sent.length+'.'+i}))});
  h.script[T.interview]=[()=>ask('gender','attraction')];
  let r=await h.creation.interview(p,{route:'r'});
  assert.deepEqual([r.status,r.round,r.checkpoint],['asked',1,false]);
  assert.deepEqual(h.sent[0].input.open,['gender','attraction','premise','reaction','opening']);
  h.creation.answer(p,[{questionId:r.questions[0].id,text:fx.brief.gender}]);
  // 已确认的 gender 不再出现在 open 里；模型若仍然问它，这一轮作废，不计入轮数。
  h.script[T.interview]=[()=>ask('gender','premise')];
  r=await h.creation.interview(p,{route:'r'});
  assert.deepEqual(h.sent[1].input.open,['attraction','premise','reaction','opening']);
  assert.deepEqual([r.status,p.creation.interview.rounds],['invalid-output',1]);
  // 只问一个（还有多个缺口时）或一次问五个，都不接受。
  h.script[T.interview]=[()=>ask('premise'),()=>ask('attraction','premise','reaction','opening','attraction')];
  assert.equal((await h.creation.interview(p,{route:'r'})).status,'invalid-output');
  assert.equal((await h.creation.interview(p,{route:'r'})).status,'interview-incomplete');
  assert.equal(p.creation.interview.rounds,1);
  // 重复上一轮的原问题同样作废。
  const repeated=p.creation.interview.asked[0].questions[1].text;
  h.script[T.interview]=[{questions:[{slot:'attraction',text:repeated},{slot:'premise',text:'合成新问题'}]}];
  assert.equal((await h.creation.interview(p,{route:'r'})).status,'invalid-output');
  for(const round of [2,3,4]){
    h.script[T.interview]=[()=>ask('attraction','premise','reaction')];
    r=await h.creation.interview(p,{route:'r'});
    assert.deepEqual([r.status,r.round,r.questions.length],['asked',round,3]);
  }
  assert.equal(r.checkpoint,true);assert.deepEqual(r.options,['generate','continue','deepen']);
  assert.equal(h.creation.readiness(p).next,'checkpoint');
  // 到检查点后不会自己接着问。
  const before=h.sent.length;
  assert.deepEqual(await h.creation.interview(p,{route:'r'}),{status:'checkpoint',calls:0,options:['generate','continue','deepen']});
  assert.equal(h.sent.length,before);
  // 作者选“继续聊”才追加轮次；追加的请求在报告里单列，不混进原预算。
  h.creation.continueInterview(p,'continue');
  h.script[T.interview]=[()=>ask('attraction','premise')];
  assert.equal((await h.creation.interview(p,{route:'r'})).status,'asked');
  const report=reconcile(h,p);
  assert.equal(report.steps.at(-1).extra,true);assert.equal(report.extra,1);
  assert.ok(report.rows.find(x=>x.letter==='I').sent>=4);
  // 选“现在生成”等于把剩下的交给工坊。
  h.creation.delegate(p);assert.equal(h.creation.readiness(p).next,'generate');
});

test('WC-03 light card without a continuity need: no empty sections, no tracker, no default affection, footer does not raise the tier',async()=>{
  const h=host(),fx=fixture(),p=begin(h,{workflow:'direct'});fill(h,p,fx);
  h.script[T.compile]=[fx.compileLight];
  const g=await h.creation.generate(p,{route:'r'}),m=head(p).model;
  assert.deepEqual([g.status,g.tier,g.modules,g.dropped],['done','light',[],[]]);
  // 模型没写的可选段落不落成空字段。
  for(const k of ['workshop.runtime.playerAgency','workshop.runtime.knowledgeBoundary','tracker.definition','tracker.enabled','cardV2.data.extensions.mizuki_world'])
    assert.equal(cell(h,m,k).present,false,k);
  for(const row of h.audit.rows(m))assert.ok(row.text.trim(),row.path);
  assert.deepEqual(h.audit.inspect(m,{decisions:head(p).decisions,brief:p.creation.brief}),[]);
  const notes=h.audit.notesOf(m);assert.deepEqual([notes.tier,notes.modules,notes.state],['light',[],undefined]);

  // 模型自作主张加了好感度数值和 HUD：没有作者的状态需求，状态模块和字段都不装；只有表现层模块时量级回到 light。
  const q=host(),p2=begin(q,{workflow:'direct'});fill(q,p2,fx);
  q.script[T.compile]=[fx.compileWithUnrequestedState];
  const g2=await q.creation.generate(p2,{route:'r'}),m2=head(p2).model;
  assert.equal(g2.tier,'light');assert.deepEqual(g2.modules.map(x=>x.id),['hud']);
  assert.deepEqual(g2.dropped.map(d=>[d.id,d.reason]),[['affection','admission-incomplete'],['(tier)','no-mechanism-for-tier'],['affection','state-not-admitted']]);
  assert.equal(cell(q,m2,'tracker.definition').present,false);assert.equal(q.audit.notesOf(m2).state,undefined);
  assert.ok(!JSON.stringify(q.model.project(m2,'content')).includes('affection'));
  // 候选版本带一条可见的警告：列出去掉了什么，并说明正文里可能还提到它们。之后的开场、手工编辑、修复都带着它。
  assert.deepEqual(g2.warnings.map(w=>[w.kind,w.code,w.dropped.map(d=>d.id)]),[['generation-warning','dropped-parts',['affection','(tier)','affection']]]);
  assert.match(g2.warnings[0].message,/正文里可能还有提到它们的句子/);
  assert.deepEqual(head(p2).audit,g2.warnings);assert.deepEqual(q.audit.warningsOf(head(p2)),g2.warnings);
  q.script[T.opening]=[fx.opening];await q.creation.opening(p2,{route:'r'});
  assert.deepEqual(head(p2).audit,g2.warnings);
  q.creation.edit(p2,'workshop.character.voice','合成：作者改过的声音。');
  assert.deepEqual(head(p2).audit,g2.warnings);
  // 没有去掉任何东西时不带警告。
  assert.deepEqual([g.warnings,head(p).audit],[[],[]]);
  const plan=q.exp.plan(m2,{target:'od'}),out=q.exp.render(plan,m2,{confirm:plan.hash});
  assert.ok(!out.files.some(f=>f.name.startsWith('07')));assert.ok(!plan.losses.some(l=>l.fieldId==='F08'));
  // 检查项也只发已安装模块对应的那些。
  q.script[T.audit]=[{issues:[]}];
  await q.creation.review(p2,{route:'r'});
  const sentChecks=q.sent.at(-1).input.checks.map(c=>c.ruleId);
  for(const id of ['state-evidence','self-authorizing-gate','mechanism-collision','secret-distribution','npc-function'])assert.ok(!sentChecks.includes(id),id);

  // 对照：作者说明了连续性需求，状态才被准入；内部维护的状态不生成外部定义。
  const s=host(),p3=begin(s,{workflow:'direct'});fill(s,p3,fx);
  s.creation.note(p3,{slot:'need:state',text:'提灯借出后有没有按约归还，要跨多轮记住'});
  s.script[T.compile]=[fx.compileStandard];
  const g3=await s.creation.generate(p3,{route:'r'}),m3=head(p3).model;
  assert.deepEqual([g3.tier,g3.modules.map(x=>x.kind),g3.dropped],['standard',['state'],[]]);
  assert.equal(cell(s,m3,'tracker.definition').present,false);
  assert.deepEqual(s.audit.notesOf(m3).state.fields.map(f=>[f.key,f.owner]),[['lantern_promise','internal']]);
  assert.deepEqual(s.audit.inspect(m3,{decisions:head(p3).decisions,brief:p3.creation.brief}),[]);
  assert.deepEqual(g3.warnings,[]);
  // 陪伴用途：没有作者需求时，门槛类机制同样不装。
  const c=host(),p4=begin(c,{workflow:'direct',roleMode:'companion'});fill(c,p4,fx);
  c.script[T.compile]=[{...fx.compileStandard,modules:[{id:'gate',kind:'gate',solves:'合成',readsWrites:'合成',breaksIfRemoved:'合成'}],state:undefined}];
  delete c.script[T.compile][0].state;
  const g4=await c.creation.generate(p4,{route:'r'});
  assert.deepEqual([g4.tier,g4.modules.length,g4.dropped[0].reason],['light',0,'no-stated-need']);
  assert.match(c.sent[0].input.usage,/陪伴/);
});

test('WC-04 swapping the scenario leaves character and runtime alone; assumptions stay assumptions',async()=>{
  const h=host(),fx=fixture(),p=begin(h,{workflow:'direct'});fill(h,p,fx);
  h.script[T.compile]=[fx.compileLight];
  const g=await h.creation.generate(p,{route:'r'}),first=head(p);
  // 假设：只以 assumed 记录，来源是模型，不锁定；作者没说过的事不进 confirmed。
  assert.deepEqual(first.decisions,[{path:['workshop','scenario','premise'],label:'assumed',source:'model',locked:false},
    {path:['workshop','character','appearance'],label:'assumed',source:'model',locked:false}]);
  const assumed=p.creation.brief.filter(b=>b.source==='model');
  assert.deepEqual(assumed.map(b=>[b.slot,b.label,b.locked]),[['fact','assumed',false],['appearance','assumed',false]]);
  assert.equal(g.assumptions.length,2);assert.deepEqual(h.creation.readiness(p).assumed,assumed.map(b=>b.id));
  // 模型不能自己签发作者决定（W1 的版本规则），工程状态也不接受“模型来源的已确认项”。
  assert.throws(()=>h.project.propose(p,p.activeRevision,first.model,{decisions:[{path:['workshop','character','core'],label:'confirmed',source:'model',locked:false}]}));
  assumed[0].label='confirmed';assert.throws(()=>h.project.validate(p));assumed[0].label='assumed';h.project.validate(p);
  // 下一次请求里，假设仍然单列，不混进已确认。
  h.script[T.opening]=[fx.opening];
  await h.creation.opening(p,{route:'r'});
  const brief=h.sent.at(-1).input.brief;
  assert.deepEqual(brief.assumed.map(b=>b.text),assumed.map(b=>b.text));assert.equal(brief.confirmed.length,6);
  // 只有作者确认才升格。
  h.creation.confirmAssumption(p,assumed[1].id);
  assert.deepEqual([assumed[1].label,assumed[1].source],['confirmed','user']);

  // 换剧本：作者手工换掉局势，人物和通用运行规则逐字不变。
  const before=head(p).model;
  h.creation.edit(p,'workshop.scenario.premise','合成新剧本：Lina 被调到内河的航标站代班一个月，玩家是来查航标记录的测量员。');
  h.creation.edit(p,'workshop.scenario.initialState','合成新剧本的起点：清晨，航标站的小船刚靠岸。');
  const after=head(p).model;
  assert.deepEqual(h.model.diff(before,after).map(d=>d.parts.join('.')),['workshop.scenario.premise','workshop.scenario.initialState']);
  for(const k of ['workshop.character.core','workshop.character.behavior','workshop.character.voice','workshop.runtime.rules'])
    assert.deepEqual(cell(h,after,k),cell(h,before,k));
  assert.equal(p.activeRevision,p.creation.draft.head);
  // 换剧本后的审计带上“局势独立性”检查，并把人物、运行规则原文一起送审。
  h.script[T.audit]=[{issues:[]}];
  const review=await h.creation.review(p,{route:'r'});
  assert.equal(review.status,'design-audit-passed');
  const input=h.sent.at(-1).input;
  assert.ok(input.checks.some(c=>c.ruleId==='scenario-independence'));
  assert.ok(input.fields.some(f=>f.path==='workshop.character.core')&&input.fields.some(f=>f.path==='workshop.runtime.rules'));
  reconcile(h,p);
});

test('WC-06 a late response never overwrites a newer edit or a switched version',async()=>{
  const h=host(),fx=fixture(),p=begin(h,{workflow:'direct'});fill(h,p,fx);
  h.creation.plan(p,{store:true});
  // 生成请求在途时，作者手工写了人物核心。
  let release;const gate=new Promise(r=>{release=r;});
  h.script[T.compile]=[async()=>{await gate;return fx.compileLight;}];
  const pending=h.creation.generate(p,{route:'r'});
  await new Promise(r=>setImmediate(r));
  assert.equal(h.sent.length,1);
  const mine=h.creation.edit(p,'workshop.character.core','作者手写：合成 Lina 的人物核心。');
  release();
  const late=await pending;
  assert.deepEqual([late.status,late.branch],['side-branch',true]);
  assert.equal(p.activeRevision,mine);assert.equal(p.creation.draft.head,mine);
  assert.equal(cell(h,head(p).model,'workshop.character.core').value,'作者手写：合成 Lina 的人物核心。');
  const branch=p.versions.find(v=>v.id===late.versionId);
  assert.equal(branch.state,'candidate');assert.notEqual(branch.parentRevision,p.activeRevision);assert.match(branch.reason,/旁支/);
  assert.throws(()=>h.project.decide(p,late.versionId,true));
  assert.equal(cell(h,p.versions.find(v=>v.id===p.activeRevision).model,'workshop.character.core').value,'作者手写：合成 Lina 的人物核心。');

  // 选择“拒收”时，晚到结果不留候选。
  const versions=p.versions.length;
  let release2;const gate2=new Promise(r=>{release2=r;});
  h.script[T.compile]=[async()=>{await gate2;return fx.compileLight;}];
  const pending2=h.creation.generate(p,{route:'r',onStale:'reject'});
  await new Promise(r=>setImmediate(r));
  const mine2=h.creation.edit(p,'workshop.character.voice','作者手写的声音。');
  release2();
  const late2=await pending2;
  assert.deepEqual([late2.status,late2.versionId,late2.rejected],['side-branch',null,true]);
  assert.equal(p.versions.length,versions+1);assert.equal(p.creation.draft.head,mine2);

  // 请求期间切版本：作者接受了当前草稿，晚到的开场只成为旁支。
  h.script[T.compile]=[fx.compileLight];
  const g=await h.creation.generate(p,{route:'r'});
  assert.equal(g.status,'done');
  // 作者锁定的字段，重新生成也不覆盖。
  assert.deepEqual(g.skipped,[]);
  let release3;const gate3=new Promise(r=>{release3=r;});
  h.script[T.opening]=[async()=>{await gate3;return fx.opening;}];
  const pending3=h.creation.opening(p,{route:'r'});
  await new Promise(r=>setImmediate(r));
  const accepted=h.creation.accept(p);
  release3();
  const late3=await pending3;
  assert.equal(late3.status,'side-branch');assert.equal(p.activeRevision,accepted);assert.equal(p.creation.draft.head,accepted);
  assert.equal(cell(h,head(p).model,'cardV2.data.first_mes').present,false);
  // 取消：信号已中止就不发请求。
  const stop=new AbortController();stop.abort();
  const cancelled=await h.creation.opening(p,{route:'r',signal:stop.signal});
  assert.deepEqual([cancelled.status,cancelled.calls],['cancelled',0]);
  // 调用数与预算报告一致：晚到的请求照样计入，没有藏起来的请求。
  const report=reconcile(h,p);
  assert.equal(h.sent.length,4);assert.equal(report.rows.find(r=>r.letter==='G').sent,3);
  h.project.validate(p);
});

test('call budget equals the requests the gateway dispatched, per flow',async()=>{
  const fx=fixture();
  // 素材完整、直接生成：3 次（G、O、A），落在 3–5 之内。
  const h=host(),p=begin(h,{workflow:'direct'});fill(h,p,fx);
  const plan=h.creation.plan(p,{store:true});
  assert.deepEqual(plan.total,{min:3,max:5});assert.deepEqual(plan.letters.I,{min:0,max:0});
  h.script[T.compile]=[fx.compileLight];h.script[T.opening]=[fx.opening];h.script[T.audit]=[{issues:[]}];
  await h.creation.generate(p,{route:'r'});await h.creation.opening(p,{route:'r'});
  const a=await h.creation.review(p,{route:'r'});
  assert.equal(a.status,'design-audit-passed');
  let report=reconcile(h,p);
  assert.deepEqual([report.total,report.consistent,report.extra],[3,true,0]);
  assert.deepEqual(report.rows.map(r=>r.letter+r.sent).join(' '),'I0 G1 O1 A1 R0 V0 P0');
  // 每个请求只带本任务的模板，不带整本方法书；系统指令按任务固定。
  for(const s of h.sent)assert.ok(s.system.length<4000,s.task);
  assert.equal(new Set(h.sent.map(s=>s.system)).size,3);

  // 大型机制卡：按冻结大纲分两段，第二段带上大纲和已写好的人物。
  const q=host(),p2=begin(q,{workflow:'direct'});fill(q,p2,fx);
  q.creation.note(p2,{slot:'tier',text:'runtime-heavy'});q.creation.note(p2,{slot:'need:state',text:'合成：跨多轮的约定状态'});
  assert.deepEqual(q.creation.plan(p2,{probeBatches:1,store:true}).total,{min:5,max:7});
  const heavy={...fx.compileStandard,tier:'runtime-heavy'};
  q.script[T.compile]=[{parts:['architecture','character'],tier:'runtime-heavy',name:heavy.name,outline:'合成冻结大纲：约定状态一项。',modules:heavy.modules,character:heavy.character,state:heavy.state,assumptions:[]},
    {parts:['runtime','scenario'],tier:'runtime-heavy',modules:[],runtime:heavy.runtime,scenario:heavy.scenario,assumptions:[]}];
  const g2=await q.creation.generate(p2,{route:'r'});
  assert.deepEqual([g2.status,g2.calls,g2.tier],['done',2,'runtime-heavy']);
  assert.deepEqual(q.sent.map(s=>s.input.parts),[['architecture','character'],['runtime','scenario']]);
  assert.equal(q.sent[1].input.outline,'合成冻结大纲：约定状态一项。');assert.ok(q.sent[1].input.prior.character.core);
  reconcile(q,p2);

  // 输出被截断：不偷偷重试，交回一份新的调用计划。
  const s=host(),p3=begin(s,{workflow:'direct'});fill(s,p3,fx);
  s.script[T.compile]=[{raw:{text:'{"parts":',finishReason:'length',usage:{prompt_tokens:10,completion_tokens:5}}}];
  const cut=await s.creation.generate(p3,{route:'r'});
  assert.deepEqual([cut.status,cut.reason,cut.calls,cut.replan],['generation-incomplete','incomplete',1,{segments:2}]);
  assert.equal(s.sent.length,1);assert.equal(p3.creation.draft.head,null);reconcile(s,p3);
  // 作者指定的量级，模型不能改。
  s.creation.note(p3,{slot:'tier',text:'light'});
  s.script[T.compile]=[{...fx.compileLight,tier:'standard'}];
  assert.equal((await s.creation.generate(p3,{route:'r',segments:1})).status,'invalid-output');
  // 还没准备好就不发请求。
  const n=host(),p4=begin(n);fill(n,p4,fx,['identity']);
  assert.deepEqual(await n.creation.generate(p4,{route:'r'}),{status:'not-ready',calls:0,missing:['gender','attraction','premise','reaction','opening'],next:'interview'});
  assert.equal(n.sent.length,0);

  // 纯格式转换：0 次模型。
  const c=host(),p5=begin(c,{entry:'convert'},{cardV2:{data:{name:'合成 Lina',description:'合成正文'}}});
  assert.deepEqual(c.creation.plan(p5).total,{min:0,max:0});
  for(const step of ['interview','generate','opening'])assert.deepEqual(await c.creation[step](p5,{route:'r'}),{status:'not-applicable',calls:0});
  assert.equal(c.sent.length,0);assert.equal(c.creation.readiness(p5).next,'export');
});

test('WF-03 / WE-01 local adjustment touches only the named field; native text, hidden blocks and unknown extensions survive',async()=>{
  const h=host();
  const role={displayName:'合成别名',cardV2:{data:{name:'合成 Lina',description:'<!-- 合成隐藏块 -->独立的原生正文。',creator_notes:'合成公开备注',
    extensions:{opaque_synthetic:{v:1}}}},od:{header:{name:'合成 Lina'},fields:{apd:'合成 OD 人物：Lina 重视守约。<!-- 合成隐藏块二 -->她话不多。',ed:'合成 OD 规则',intro:'合成 OD 简介'},greetings:[{text:'合成开场'}]}};
  const p=begin(h,{entry:'adjust'},role),base=p.versions[0].model;
  assert.deepEqual(h.creation.plan(p,{store:true}).total,{min:2,max:2});
  h.script[T.repair]=[input=>{
    assert.deepEqual(input.fields.map(f=>f.path),['od.fields.apd']);
    return {patches:[{issue:0,path:'od.fields.apd',op:'replace',find:'她话不多。',text:'她话不多，但答应的事会做完。'},
      {issue:0,path:'od.fields.apd',op:'replace',find:'<!-- 合成隐藏块二 -->',text:''},
      {issue:0,path:'cardV2.data.description',op:'append',text:'越界追加'}]};
  }];
  const r=await h.creation.adjust(p,{paths:['od.fields.apd'],request:'合成要求：补一句她怎么对待承诺',route:'r'});
  assert.equal(r.status,'done');assert.deepEqual(r.changed,['od.fields.apd']);
  assert.deepEqual(r.refused.map(x=>x.reason),['hidden-block','not-the-issue-field']);
  const m=head(p).model;
  assert.equal(cell(h,m,'od.fields.apd').value,'合成 OD 人物：Lina 重视守约。<!-- 合成隐藏块二 -->她话不多，但答应的事会做完。');
  // 原生 V2 正文、公开备注、别名、OD 简介各自保持原样，没有被 OD 视图或补丁覆盖，也没有凭空建立镜像。
  for(const k of ['cardV2.data.description','cardV2.data.creator_notes','displayName','od.fields.intro','od.fields.ed','cardV2.data.extensions.opaque_synthetic'])
    assert.deepEqual(cell(h,m,k),cell(h,base,k),k);
  assert.deepEqual(m.links,[]);
  // 相关审计只看改过的字段：补丁 1 + 审计 1 = 2 次。
  h.script[T.audit]=[input=>{assert.deepEqual(input.fields.map(f=>f.path),['od.fields.apd']);return {issues:[]};}];
  assert.equal((await h.creation.review(p,{route:'r',paths:['od.fields.apd'],autoRepair:false})).status,'design-audit-passed');
  assert.equal(h.sent.length,2);assert.equal(reconcile(h,p).consistent,true);
  // 导出后隐藏块字符串和未知扩展完全一致。
  const plan=h.exp.plan(m,{target:'ccv2'}),card=h.exp.render(plan,m,{confirm:plan.hash}).card;
  assert.equal(card.data.description,role.cardV2.data.description);assert.equal(card.data.creator_notes,'合成公开备注');
  assert.deepEqual(card.data.extensions.opaque_synthetic,{v:1});
  assert.ok(card.data.extensions.mizuki_od_v08.od.fields.apd.includes('<!-- 合成隐藏块二 -->'));
});

test('WF-04 no credential reaches requests, the project file or the card; creation state survives save and open',async()=>{
  const h=host(),fx=fixture(),p=begin(h,{workflow:'direct'});fill(h,p,fx);
  // 凭据样式的文字进不了决定清单，也进不了请求。
  for(const text of ['api_key: SYNTHETIC-SENTINEL-VALUE','Authorization: Bearer SYNTHETICSENTINEL123'])
    assert.throws(()=>h.creation.note(p,{slot:'fact',text}),/凭据/);
  p.creation.brief.push({id:'x',slot:'fact',text:'api_key: SYNTHETIC-SENTINEL-VALUE',label:'confirmed',source:'user',locked:false});
  const blocked=await h.creation.generate(p,{route:'r'});
  assert.deepEqual([blocked.status,blocked.reason,blocked.calls],['generation-incomplete','input-rejected',0]);
  assert.equal(h.sent.length,0);
  p.creation.brief.pop();
  h.script[T.compile]=[fx.compileLight];h.script[T.opening]=[fx.opening];h.script[T.audit]=[{issues:[]}];
  await h.creation.generate(p,{route:'合成路由'});await h.creation.opening(p,{route:'合成路由'});await h.creation.review(p,{route:'合成路由'});
  let written='';
  const saved=await h.project.save(p,{write:async text=>{written=text;}});
  assert.equal(saved.status,'written');
  const m=head(p).model,plan=h.exp.plan(m,{targets:['ccv2','od','personal']}),cards=JSON.stringify(h.exp.render(plan,m,{confirm:plan.hash}));
  for(const text of [written,cards,...h.sent.map(s=>s.body),...h.sent.map(s=>s.system)]){
    assert.ok(!text.includes(KEY));assert.equal(/api[_-]?key|authorization|bearer /i.test(text),false);
  }
  // 工程里只有路由标识，没有路由配置。
  assert.deepEqual([...new Set(p.versions.map(v=>v.capabilityId))],['local','合成路由']);
  // 模型输出里出现凭据样式的文字：静态审计判为严重问题。
  const leaked=h.model.edit(m,['workshop','runtime','rules'],{present:true,value:'合成规则\napi_key: SYNTHETIC-SENTINEL-VALUE'});
  assert.ok(h.audit.inspect(leaked).some(i=>i.ruleId==='private-data'&&i.severity==='severe'));
  // 保存再打开：访谈、决定、草稿指针、审计状态和调用账都在。
  const again=await h.project.open(written);
  assert.deepEqual(again.creation,p.creation);
  assert.equal(h.creation.report(again).total,3);
  // W3 之前的工程照旧能打开；migrate 只补默认状态，重复执行不变。
  const old=h.project.create(h.model.fromRole({name:'合成 Lina'}));
  let oldText='';await h.project.save(old,{write:async t=>{oldText=t;}});
  const reopened=await h.project.open(oldText);
  assert.equal(Object.hasOwn(reopened,'creation'),false);
  h.project.migrate(reopened);const once=JSON.stringify(reopened.creation);h.project.migrate(reopened);
  assert.equal(JSON.stringify(reopened.creation),once);assert.equal(reopened.creation.entry,'idea');
  // 创作状态里放不进受限键。
  reopened.creation.ledger.push({step:'x',planned:1,sent:0,status:'x',apiKey:'SYNTHETIC'});
  assert.throws(()=>h.project.validate(reopened));
});

test('WE-08 author notes, admission answers and assumptions stay in the project, never in any exported card',async()=>{
  const h=host(),fx=fixture(),p=begin(h,{workflow:'direct'});fill(h,p,fx);
  h.creation.note(p,{slot:'need:state',text:'合成：提灯约定要跨多轮记住'});
  h.script[T.compile]=[fx.compileStandard];h.script[T.opening]=[fx.opening];
  await h.creation.generate(p,{route:'r'});await h.creation.opening(p,{route:'r'});
  const m=head(p).model,notes=h.audit.notesOf(m);
  assert.equal(notes.method.version,'2026111703');assert.equal(notes.modules.length,1);
  const authorOnly=[notes.modules[0].solves,notes.modules[0].breaksIfRemoved,notes.state.fields[0].evidence,'交给工坊决定'];
  for(const target of ['ccv2','od','personal']){
    const plan=h.exp.plan(m,{target}),out=JSON.stringify(h.exp.render(plan,m,{confirm:plan.hash}));
    assert.ok(plan.losses.some(l=>l.id==='L28'&&l.sourcePath==='workshop.authoring.notes'),target);
    for(const text of authorOnly)assert.ok(!out.includes(text),target+' '+text.slice(0,12));
    assert.ok(out.includes('只认做到了的事'));
  }
  assert.equal(Object.hasOwn(h.model.project(m,'content'),'authoring'),false);
  // 作者笔记被抄进运行字段：静态审计拦下。
  const leak=h.model.edit(m,['workshop','runtime','rules'],{present:true,value:cell(h,m,'workshop.runtime.rules').value+'\n'+notes.modules[0].breaksIfRemoved});
  assert.ok(h.audit.inspect(leak).some(i=>i.ruleId==='author-leak'&&i.path==='workshop.runtime.rules'));
});

test('W3 modules reach external capabilities only through injected services, and are assembled once',()=>{
  const page=fs.readFileSync(process.env.MIZUKI_HTML||path.join(root,'release/index.html'),'utf8');
  for(const name of ['scb_templates','audit','creation']){
    const text=source('workshop/'+name);
    assert.equal(page.split(text.trim()).length-1,1,name+' assembled once');
    const code=text.replace(/\/\*[\s\S]*?\*\//g,'').replace(/(^|[^:])\/\/.*$/gm,'$1').replace(/'(?:[^'\\\n]|\\.)*'/g,"''");
    for(const banned of [/\bdb\./,/\bcurrentCharacter\b/,/\bcurrentChat\b/,/\bdocument\b/,/\bwindow\b/,/\blocalStorage\b/,/\bindexedDB\b/,/\bfetch\s*\(/,/\bMizukiAPI\b/,/\bstate\.settings\b/])
      assert.equal(banned.test(code),false,name+' '+banned);
  }
});
