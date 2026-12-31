/* 工坊 W3：审计与收敛。验收 WC-04（锁定 / 排除 / 开场）、WC-05、WC-06 的审计侧，以及静态审计、模板来源索引。
 * 只用合成 Lina。模型调用全部走注入的假传输层：不发真实请求，不用真实 Key。
 * 受控的“模型审计输出”只验证流程和收敛规则；它不证明人物质量，也不是长时实测。
 */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../../..');
const source=name=>fs.readFileSync(path.join(root,'src',name+'.js'),'utf8');
const fixture=()=>JSON.parse(fs.readFileSync(path.join(__dirname,'../测试卡/workshop_synthetic/合成Lina_W3_创作夹具.json'),'utf8'));
const SRC=['core/role_fields','workshop/fields_facade','workshop/model','workshop/project','workshop/model_gateway',
  'workshop/export_ccv2','workshop/export_od','workshop/export_plan','workshop/scb_templates','workshop/audit','workshop/creation'];

function host({readback=false}={}){
  let seq=0;const sent=[],script={};
  const services={readback,id:()=>'id'+(++seq),now:()=>'2026-12-08T00:00:00Z',hash:v=>createHash('sha256').update(v).digest('hex'),
    collect:()=>{const rows=[];return {begin:kind=>(u,m)=>rows.push({kind,...u,...m}),records:()=>rows.slice(),total:()=>({requests:rows.length})};},
    request:async(route,args)=>{
      const task=Object.entries(h.table).find(([,t])=>t.instruction===args.messages[0].content)?.[0];
      const input=JSON.parse(args.messages[1].content);
      sent.push({route,task,input,system:args.messages[0].content});
      const next=(script[task]??[]).shift();
      if(next===undefined)throw Error('unexpected request '+task);
      const value=typeof next==='function'?await next(input,args):next;
      return value?.raw??{text:JSON.stringify(value),usage:{prompt_tokens:10,completion_tokens:5}};
    }};
  const h=new Function('services',SRC.map(source).join('\n')+`
    const table=WorkshopSCBTemplates.tasks();
    const host=WorkshopHost.create({...services,fields:RoleFieldsC1,tasks:table});
    // 导出回读用独立的导出器实例，不占用作者正在看的预览。
    const exp=WorkshopExport.create({model:host.model,fields:host.fields,hash:services.hash,id:services.id});
    const codec=WorkshopCardCodec.create({model:host.model,fields:host.fields,hash:services.hash,validateCard:v=>v});
    const readback=!services.readback?undefined:m=>{
      const plan=exp.plan(m,{target:'ccv2'});
      if(plan.blocked)return {ok:false,problems:plan.losses.filter(l=>l.severity==='block').map(l=>({path:l.sourcePath,message:l.message}))};
      const card=exp.render(plan,m,{confirm:plan.hash}).card,back=codec.read(JSON.stringify(card)).model;
      const same=k=>host.fields.stable(host.model.get(back,k))===host.fields.stable({present:true,value:card.data[k.split('.').at(-1)]});
      return ['cardV2.data.name','cardV2.data.description','cardV2.data.first_mes'].every(same)?{ok:true}:{ok:false,problems:[{path:'(export)',message:'回读不一致'}]};
    };
    const audit=WorkshopAudit.create({...host,templates:WorkshopSCBTemplates,readback});
    const creation=WorkshopCreation.create({...host,templates:WorkshopSCBTemplates,audit,id:services.id});
    return {...host,table,templates:WorkshopSCBTemplates,audit,creation,exp,codec,workshopQuote,workshopChatMessages,workshopIntentional};`)(services);
  return {...h,sent,script,count:task=>sent.filter(s=>s.task===task).length};
}
const T={compile:'workshop.compile',opening:'workshop.opening',audit:'workshop.audit',repair:'workshop.repair',recheck:'workshop.recheck',probe:'workshop.probe'};
const head=p=>p.versions.find(v=>v.id===p.creation.draft.head);
const cell=(h,m,k)=>h.model.get(m,k);
// 一份走到“有简介和开场”的合成 Lina 草稿。
async function draft(h,{compile='compileLight',opening='opening',need=false,options={}}={}){
  const fx=fixture(),p=h.project.create(h.model.fromRole({}));
  h.creation.start(p,{workflow:'direct',...options});
  for(const [slot,text] of Object.entries(fx.brief))h.creation.note(p,{slot,text});
  if(need)h.creation.note(p,{slot:'need:state',text:'合成：提灯约定要跨多轮记住'});
  h.creation.plan(p,{store:true});
  h.script[T.compile]=[fx[compile]];h.script[T.opening]=[fx[opening]];
  await h.creation.generate(p,{route:'r'});await h.creation.opening(p,{route:'r'});
  return {p,fx};
}
const VOICE='不说“我相信你”，说“行，这回算你的”。';
const severe=(path,evidence,ruleId='player-authorship')=>({ruleId,severity:'severe',path,evidence,why:'合成：这段原文与检查项不符',minimalRepair:'合成的最小修复建议'});

test('static audit: structure, empty sections, hidden blocks, state ownership, references, author-side leaks, decisions',async()=>{
  const h=host(),{p}=await draft(h,{compile:'compileStandard',need:true}),v=head(p),m=v.model;
  const rules=(model,options)=>h.audit.inspect(model,{decisions:v.decisions,brief:p.creation.brief,stage:'opening',...options}).map(i=>i.ruleId+':'+i.severity+':'+i.path);
  assert.deepEqual(rules(m),[]);
  const set=(k,value,from=m)=>h.model.edit(from,k,{present:true,value});
  const gone=(k,from=m)=>h.model.edit(from,k,{present:false});
  assert.deepEqual(rules(gone('name')),['field-missing:severe:name']);
  assert.deepEqual(rules(gone(['workshop','runtime','rules'])),['field-missing:severe:workshop.runtime.rules']);
  assert.deepEqual(rules(gone('intro')),['field-missing:severe:intro']);
  assert.deepEqual(rules(set(['workshop','character','voice'],'  ')),['empty-section:severe:workshop.character.voice']);
  assert.deepEqual(rules(m,{caps:{maxTextLength:20}}).filter(r=>r.startsWith('length')).length>3,true);
  assert.deepEqual(rules(set('intro','合成'.repeat(1001))),['length:minor:intro']);
  // 未定义的占位符和悬空的计算来源。
  assert.deepEqual(rules(set(['workshop','runtime','rules'],'{{user}} 与 {{char}}；状态见 {{lantern_promise}}；另见 {{unknown_flag}}')),['reference:minor:workshop.runtime.rules']);
  const notes=h.audit.notesOf(m),withNotes=(value,from=m)=>set(['workshop','authoring','notes'],value,from);
  // 同一字段两个维护方：内部维护的字段又出现在外部定义里。
  const tracked=set('tracker.definition',{fields:[{key:'lantern_promise',type:'enum',initial:'none'},{key:'stage',type:'text',initial:'低',derived:{kind:'threshold',from:'missing_score'}}]});
  assert.deepEqual(rules(tracked),['state-owner:severe:(state).lantern_promise','reference:severe:tracker.definition.stage']);
  const external=withNotes({...notes,state:{fields:[{...notes.state.fields[0],owner:'external'}]}});
  assert.deepEqual(rules(external),['state-owner:severe:(state).lantern_promise']);
  const twice=withNotes({...notes,state:{fields:[notes.state.fields[0],{...notes.state.fields[0]}]}});
  assert.deepEqual(rules(twice),['state-owner:severe:(state).lantern_promise']);
  const noEvidence=withNotes({...notes,state:{fields:[{...notes.state.fields[0],evidence:''}]}});
  assert.deepEqual(rules(noEvidence),['state-owner:severe:(state).lantern_promise']);
  // 有状态却没有准入的状态模块；模块没答全三问；量级没有机制支撑。
  assert.deepEqual(rules(withNotes({...notes,modules:[]})),['tier-unjustified:minor:(modules)','module-admission:severe:(state)']);
  assert.deepEqual(rules(withNotes({...notes,modules:[{...notes.modules[0],breaksIfRemoved:' '}]})),['module-admission:severe:(modules).lantern-promise']);
  // 隐藏块：相对上一版丢了就是严重问题；原样保留就没事。
  const base=set(['workshop','character','core'],'<!-- 合成隐藏块 -->'+cell(h,m,'workshop.character.core').value);
  assert.deepEqual(rules(m,{base}),['hidden-block:severe:workshop.character.core']);assert.deepEqual(rules(base,{base}),[]);
  // 作者决定：锁定字段被改、模型来源的决定被标成已确认、排除内容出现、锁定内容丢失。
  const locked=[...v.decisions,{path:['workshop','character','voice'],label:'confirmed',source:'user',locked:true}];
  assert.deepEqual(rules(set(['workshop','character','voice'],'合成：被改掉的声音'),{base:m,decisions:locked}),['decision-locked:severe:workshop.character.voice']);
  assert.deepEqual(rules(m,{decisions:[{path:['workshop','character','core'],label:'confirmed',source:'model',locked:false}]}),['assumption-promoted:severe:workshop.character.core']);
  const brief=[{id:'b1',slot:'fact',text:'合成：Lina 不抽烟',label:'excluded',source:'user',locked:false,match:['抽烟']},
    {id:'b2',slot:'fact',text:'合成：她是灯塔看守人',label:'confirmed',source:'user',locked:true,match:['灯塔']}];
  assert.deepEqual(rules(m,{brief}),[]);
  assert.deepEqual(rules(set(['workshop','character','behavior'],'她心烦的时候会抽烟。'),{brief}),['excluded-present:severe:(brief).b1']);
  assert.deepEqual(rules(m,{brief:[{...brief[1],match:['合成不存在的锚点']}]}),['locked-missing:severe:(brief).b2']);
  // 探针排练内容进了卡文。
  const probes=[{id:'ordinary',trace:{state:'合成排练：她把提灯放回钩子上才开口'},finding:'合成发现：她先看对方做没做'}];
  assert.deepEqual(rules(set(['workshop','scenario','initialState'],'傍晚。合成排练：她把提灯放回钩子上才开口。'),{probes}),['author-leak:severe:workshop.scenario.initialState']);
  // 结构坏掉的模型只报结构错误。
  assert.deepEqual(h.audit.inspect({...m,schemaVersion:2}).map(i=>i.ruleId),['schema']);
  // 导出回读：接上独立的导出器后，能导出并读回的草稿没有问题，被阻断的导出会被报告。
  const r=host({readback:true}),{p:p2}=await draft(r);
  assert.deepEqual(r.audit.inspect(head(p2).model,{stage:'opening'}),[]);
  const broken=r.model.edit(head(p2).model,'cardV2.data.tags',{present:true,value:['合成',1]});
  assert.deepEqual(r.audit.inspect(broken,{stage:'opening'}).map(i=>i.ruleId+':'+i.path),['export-readback:tags']);
});

test('semantic audit sends only the checks of installed modules and keeps only issues that point at real text',async()=>{
  const h=host(),{p}=await draft(h);
  h.script[T.audit]=[input=>({issues:[
    {ruleId:'no-padding',severity:'minor',path:'workshop.character.voice',evidence:VOICE,why:'合成：这段原文与检查项不符',minimalRepair:'合成：可并入行为段'},
    {ruleId:'no-padding',severity:'minor',path:'workshop.character.voice',evidence:VOICE,why:'合成：这段原文与检查项不符',minimalRepair:'合成：重复的一条'},
    {ruleId:'behavior-generation',severity:'severe',path:'workshop.character.core',evidence:'卡里并不存在的句子',why:'合成：这段原文与检查项不符',minimalRepair:'合成'},
    {ruleId:'could-be-richer',severity:'severe',path:'workshop.character.core',evidence:'合成 Lina',why:'合成：这段原文与检查项不符',minimalRepair:'可以再丰富一些'},
    {ruleId:'state-evidence',severity:'severe',path:'workshop.runtime.rules',evidence:'玩家写下的话和举动为准',why:'合成：这段原文与检查项不符',minimalRepair:'合成：未安装模块的检查项'},
    {ruleId:'recovery',severity:'severe',path:'workshop.runtime.nowhere',evidence:'合成',why:'合成：这段原文与检查项不符',minimalRepair:'合成'},
    {ruleId:'knowledge-boundary',severity:'minor',path:'workshop.runtime.rules',evidence:'缺少对日志以外消息来源的说明',why:'合成：这段原文与检查项不符',minimalRepair:'合成：补一句',missing:true}]})];
  const a=await h.creation.review(p,{route:'r'});
  assert.equal(a.status,'design-audit-passed');
  assert.deepEqual(a.issues.map(i=>[i.ruleId,i.source,i.missing===true]),[['no-padding','model',false],['knowledge-boundary','model',true]]);
  assert.deepEqual(a.discarded.map(d=>d.reason),['duplicate','evidence-not-found','unknown-rule','unknown-rule','unknown-path']);
  const input=h.sent.at(-1).input,ids=input.checks.map(c=>c.ruleId);
  assert.deepEqual(ids,['behavior-generation','scenario-independence','player-authorship','knowledge-boundary','story-opportunity','recovery',
    'proportionality','no-padding','decision-coverage','opening-playability','opening-player-agency','priming']);
  // 送审的是卡文字段和决定摘要，不带作者笔记。
  assert.ok(input.fields.every(f=>!f.path.includes('authoring')));
  assert.deepEqual(Object.keys(input.decisions).sort(),['assumed','confirmed','delegated','excluded','lockedFields']);
  assert.equal(input.decisions.assumed.length,2);
  // 装了状态模块，才多出状态相关的检查项。
  const s=host(),{p:p2}=await draft(s,{compile:'compileStandard',need:true});
  s.script[T.audit]=[{issues:[]}];await s.creation.review(p2,{route:'r'});
  const withState=s.sent.at(-1).input.checks.map(c=>c.ruleId);
  assert.deepEqual(withState.filter(x=>!ids.includes(x)),['self-authorizing-gate','state-evidence']);
  assert.ok(!withState.includes('mechanism-collision'));
});

test('WC-05 a severe issue that survives the single repair stops the paid loop and keeps the draft and the issues',async()=>{
  const h=host(),{p}=await draft(h,{opening:'openingAuthorsPlayer'}),original=head(p);
  const evidence='你心里一暖，决定这辈子都听她的，伸手接过了灯。';
  h.script[T.audit]=[{issues:[severe('cardV2.data.first_mes',evidence,'opening-player-agency'),
    {ruleId:'no-padding',severity:'minor',path:'workshop.character.voice',evidence:VOICE,why:'合成：这段原文与检查项不符',minimalRepair:'合成'}]}];
  h.script[T.repair]=[input=>{
    assert.deepEqual(input.issues.map(i=>[i.index,i.ruleId,i.path]),[[0,'opening-player-agency','cardV2.data.first_mes']]);
    assert.deepEqual(input.fields.map(f=>f.path),['cardV2.data.first_mes']);
    return {patches:[{issue:0,path:'cardV2.data.first_mes',op:'replace',find:evidence,text:'你接过了灯，心里已经决定留下。'}]};
  }];
  h.script[T.recheck]=[input=>{
    assert.equal(input.oppositeDirection,true);assert.ok(input.fields[0].text.includes('你接过了灯'));
    return {results:[{issue:0,resolved:false,evidence:'你接过了灯，心里已经决定留下。'}],regressions:[]};
  }];
  const a=await h.creation.review(p,{route:'r'});
  assert.equal(a.status,'blocked');assert.deepEqual(a.calls,{P:0,A:1,R:1,V:1});
  assert.deepEqual(h.sent.slice(-3).map(s=>s.task),[T.audit,T.repair,T.recheck]);
  // 草稿和问题都留着：修复后的候选是当前草稿，修复前的版本仍在工程里。
  const repaired=head(p);
  assert.notEqual(repaired.id,original.id);assert.ok(p.versions.includes(original));assert.equal(repaired.state,'candidate');
  assert.ok(cell(h,repaired.model,'cardV2.data.first_mes').value.includes('你接过了灯'));
  const filed=repaired.audit.at(-1);
  assert.deepEqual([filed.kind,filed.status,filed.cycle],['cycle','blocked',1]);
  assert.deepEqual(filed.issues.filter(i=>i.severity==='severe').map(i=>i.ruleId),['opening-player-agency']);
  assert.deepEqual(p.creation.auditState,{cycle:1,audits:1,repairs:1,verifies:1,blocked:true,status:'blocked'});
  // 不进入收费循环：没有作者发起，再调多少次都不发请求。
  const before=h.sent.length;
  for(let i=0;i<3;i++){
    const again=await h.creation.review(p,{route:'r'});
    assert.deepEqual([again.status,again.calls],['stopped',{P:0,A:0,R:0,V:0}]);
    assert.deepEqual(again.issues.filter(x=>x.severity==='severe').map(x=>x.ruleId),['opening-player-agency']);
  }
  assert.equal(h.sent.length,before);
  // 设计审计不是长时实测，也不是独立复核：任何状态下这几项都是 false。
  for(const record of [a.claims,filed.claims,h.audit.claims])
    assert.deepEqual(record,{kind:'design-audit',longRunTested:false,platformTested:false,independentReview:false});
  assert.throws(()=>{h.audit.claims.longRunTested=true;});
  assert.ok(!/pass|stable|verified/i.test(a.status));
  // 保存再打开，阻塞项和草稿都还在。
  let text='';await h.project.save(p,{write:async t=>{text=t;}});
  const reopened=await h.project.open(text);
  assert.equal(reopened.creation.auditState.blocked,true);
  assert.equal(reopened.versions.find(v=>v.id===repaired.id).audit.at(-1).issues.length,filed.issues.length);
  // 作者主动发起下一轮才继续；这一轮同样最多修一次，且在报告里单列。
  h.script[T.audit]=[{issues:[severe('cardV2.data.first_mes','心里已经决定留下','opening-player-agency')]}];
  h.script[T.repair]=[{patches:[{issue:0,path:'cardV2.data.first_mes',op:'replace',find:'你接过了灯，心里已经决定留下。',text:''}]}];
  h.script[T.recheck]=[{results:[{issue:0,resolved:true,evidence:'她等着你接话'}],regressions:[]}];
  const next=await h.creation.review(p,{route:'r',userInitiated:true});
  assert.equal(next.status,'design-audit-passed');assert.deepEqual(next.calls,{P:0,A:1,R:1,V:1});
  assert.deepEqual(p.creation.auditState,{cycle:2,audits:2,repairs:2,verifies:2,blocked:false,status:'design-audit-passed'});
  const report=h.creation.report(p);
  assert.deepEqual([report.total,report.extra,report.consistent],[8,3,true]);assert.equal(report.total,h.sent.length);
  assert.deepEqual(report.rows.map(r=>r.letter+r.sent).join(' '),'I0 G1 O1 A1 R1 V1 P0');
  h.project.validate(p);
});

test('WC-05 variants: repair refused, repair request fails, re-check reports a regression, review-only never repairs',async()=>{
  const evidence='你心里一暖，决定这辈子都听她的，伸手接过了灯。',issues={issues:[severe('cardV2.data.first_mes',evidence,'opening-player-agency')]};
  // 补丁全部被拒：R 已发出，V 不发，草稿原样保留。
  const h=host(),{p}=await draft(h,{opening:'openingAuthorsPlayer'}),before=head(p).id;
  h.script[T.audit]=[issues];h.script[T.repair]=[{patches:[{issue:0,path:'cardV2.data.first_mes',op:'replace',find:'卡里没有的句子',text:'合成'}]}];
  const a=await h.creation.review(p,{route:'r'});
  assert.deepEqual([a.status,a.calls,a.refused.map(r=>r.reason)],['blocked',{P:0,A:1,R:1,V:0},['find-not-unique']]);
  assert.equal(p.creation.draft.head,before);
  // 修复请求失败：同样停下。
  const f=host(),{p:p2}=await draft(f,{opening:'openingAuthorsPlayer'});
  f.script[T.audit]=[issues];f.script[T.repair]=[{raw:{text:'不是 JSON',usage:{prompt_tokens:1,completion_tokens:1}}}];
  const b=await f.creation.review(p2,{route:'r'});
  assert.deepEqual([b.status,b.reason,b.calls],['blocked','repair-invalid-json',{P:0,A:1,R:1,V:0}]);
  // 复核说原问题解决了，但反方向情境出了新的严重问题：仍然阻塞。
  const g=host(),{p:p3}=await draft(g,{opening:'openingAuthorsPlayer'});
  g.script[T.audit]=[issues];
  g.script[T.repair]=[{patches:[{issue:0,path:'cardV2.data.first_mes',op:'replace',find:evidence,text:'她不等你回答，转身就走。'}]}];
  g.script[T.recheck]=[{results:[{issue:0,resolved:true,evidence:'她不等你回答'}],regressions:[severe('cardV2.data.first_mes','她不等你回答，转身就走。','opening-playability')]}];
  const c=await g.creation.review(p3,{route:'r'});
  assert.equal(c.status,'blocked');assert.deepEqual(c.issues.filter(i=>i.severity==='severe').map(i=>i.ruleId),['opening-playability']);
  assert.deepEqual(c.resolved.map(i=>i.ruleId),['opening-player-agency']);
  // 审计请求本身失败：不修复，状态如实。
  const e=host(),{p:p4}=await draft(e);
  e.script[T.audit]=[{raw:{text:'{}',refusal:true}}];
  const d=await e.creation.review(p4,{route:'r'});
  assert.deepEqual([d.status,d.reason,d.calls],['audit-incomplete','refused',{P:0,A:1,R:0,V:0}]);
  // “只审查”入口：发现严重问题也不自动修复。
  const r=host(),card={cardV2:{data:{name:'合成 Lina',description:'合成正文：Lina 重视守约。',first_mes:'“天亮还我。”你点头答应，并且爱上了她。'}}};
  const p5=r.project.create(r.model.fromRole(card));r.creation.start(p5,{entry:'review'});
  assert.deepEqual(r.creation.plan(p5,{probeBatches:2,store:true}).total,{min:3,max:3});
  r.script[T.audit]=[{issues:[severe('cardV2.data.first_mes','你点头答应，并且爱上了她。','opening-player-agency')]}];
  const only=await r.creation.review(p5,{route:'r'});
  assert.deepEqual([only.status,only.calls],['blocked',{P:0,A:1,R:0,V:0}]);assert.equal(r.sent.length,1);
  assert.equal(p5.versions.length,1);
});

test('WC-04 a repair cannot overwrite locked or excluded decisions, hidden blocks, or rewrite a field',async()=>{
  const h=host(),{p}=await draft(h);
  // 作者锁定声音字段，并排除一条人物事实。
  h.creation.edit(p,'workshop.character.core','<!-- 合成隐藏块 -->'+cell(h,head(p).model,'workshop.character.core').value);
  h.creation.lock(p,'workshop.character.voice');
  h.creation.note(p,{slot:'fact',text:'合成：Lina 不抽烟',label:'excluded',match:['抽烟']});
  h.creation.note(p,{slot:'fact',text:'合成：她守的是灯塔',label:'confirmed',locked:true,match:['灯塔的看守人']});
  const locked=head(p),core=cell(h,locked.model,'workshop.character.core').value,behavior=cell(h,locked.model,'workshop.character.behavior').value;
  assert.deepEqual(locked.decisions.at(-1),{path:['workshop','character','voice'],label:'confirmed',source:'user',locked:true});
  assert.equal(locked.state,'accepted');
  h.script[T.audit]=[{issues:[severe('workshop.character.voice',VOICE,'behavior-generation'),
    severe('workshop.character.core','灯塔的看守人','behavior-generation'),severe('workshop.character.behavior','她不夸','behavior-generation')]}];
  h.script[T.repair]=[input=>{
    assert.deepEqual(input.decisions.lockedFields,['workshop.character.voice']);
    assert.deepEqual(input.decisions.excluded.map(x=>x.text),['合成：Lina 不抽烟']);
    return {patches:[
      {issue:0,path:'workshop.character.voice',op:'replace',find:VOICE,text:'合成：换一种口吻。'},
      {issue:1,path:'workshop.character.core',op:'replace',find:'<!-- 合成隐藏块 -->',text:''},
      {issue:1,path:'workshop.character.core',op:'replace',find:'灯塔的看守人',text:'码头的调度员'},
      {issue:1,path:'workshop.character.core',op:'replace',find:core.slice(0,Math.ceil(core.length*0.7)),text:'合成：整段重写。'},
      {issue:2,path:'workshop.character.behavior',op:'append',text:'她烦的时候会抽烟。'},
      {issue:2,path:'workshop.character.behavior',op:'replace',find:'她不夸',text:'她嘴上不夸'}]};
  }];
  h.script[T.recheck]=[{results:[{issue:2,resolved:true,evidence:'她嘴上不夸'},{issue:0,resolved:true,evidence:'合成'},{issue:1,resolved:true,evidence:'合成'}],regressions:[]}];
  const a=await h.creation.review(p,{route:'r'});
  assert.deepEqual(a.refused.map(r=>r.reason),['author-decision','hidden-block','locked-content','rewrite','excluded-content']);
  assert.deepEqual(a.applied,[{issue:2,path:'workshop.character.behavior',op:'replace'}]);
  const m=head(p).model;
  assert.equal(cell(h,m,'workshop.character.voice').value,cell(h,locked.model,'workshop.character.voice').value);
  assert.equal(cell(h,m,'workshop.character.core').value,core);
  assert.equal(cell(h,m,'workshop.character.behavior').value,behavior.replace('她不夸','她嘴上不夸'));
  // 没有补丁真正落地的问题，不因为复核说“已解决”就算解决。
  assert.equal(a.status,'blocked');
  assert.deepEqual(a.issues.filter(i=>i.severity==='severe').map(i=>i.path),['workshop.character.voice','workshop.character.core']);
  assert.deepEqual(head(p).decisions.at(-1),locked.decisions.at(-1));
  // 重新生成也不覆盖锁定的字段。
  h.creation.accept(p);
  h.script[T.compile]=[fixture().compileLight];
  const again=await h.creation.generate(p,{route:'r'});
  assert.deepEqual(again.skipped,['workshop.character.voice']);
  assert.equal(cell(h,head(p).model,'workshop.character.voice').value,cell(h,locked.model,'workshop.character.voice').value);
});

test('generation warnings stay on the candidate through audit and repair',async()=>{
  const h=host(),{p}=await draft(h,{compile:'compileWithUnrequestedState',opening:'openingAuthorsPlayer'});
  const warning=head(p).audit.filter(a=>a.kind==='generation-warning');
  assert.equal(warning.length,1);assert.deepEqual(warning[0].dropped.map(d=>d.reason),['admission-incomplete','no-mechanism-for-tier','state-not-admitted']);
  const evidence='你心里一暖，决定这辈子都听她的，伸手接过了灯。';
  h.script[T.audit]=[{issues:[severe('cardV2.data.first_mes',evidence,'opening-player-agency')]}];
  h.script[T.repair]=[{patches:[{issue:0,path:'cardV2.data.first_mes',op:'replace',find:evidence,text:'你接过了灯。'}]}];
  h.script[T.recheck]=[{results:[{issue:0,resolved:true,evidence:'你接过了灯。'}],regressions:[]}];
  // 带着警告的版本没有审计过，第一次审计不需要作者另行发起。
  const a=await h.creation.review(p,{route:'r'});
  assert.equal(a.status,'design-audit-passed');
  assert.deepEqual(head(p).audit.map(x=>x.kind),['generation-warning','cycle']);
  assert.deepEqual(head(p).audit[0],warning[0]);
  h.project.validate(p);
});

test('WC-06 an edit made while the repair is in flight wins; the late repair becomes a side branch and no re-check is spent',async()=>{
  const h=host(),{p}=await draft(h,{opening:'openingAuthorsPlayer'});
  const evidence='你心里一暖，决定这辈子都听她的，伸手接过了灯。';
  let release;const gate=new Promise(r=>{release=r;});
  h.script[T.audit]=[{issues:[severe('cardV2.data.first_mes',evidence,'opening-player-agency')]}];
  h.script[T.repair]=[async()=>{await gate;return {patches:[{issue:0,path:'cardV2.data.first_mes',op:'replace',find:evidence,text:'合成：模型的晚到修复。'}]};}];
  const pending=h.creation.review(p,{route:'r'});
  while(h.count(T.repair)<1)await new Promise(r=>setImmediate(r));
  const mine=h.creation.edit(p,'cardV2.data.first_mes','作者手写的开场：Lina 把提灯递过来。“天亮还我。”');
  release();
  const a=await pending;
  assert.deepEqual([a.status,a.branch,a.calls],['side-branch',true,{P:0,A:1,R:1,V:0}]);
  assert.equal(p.creation.draft.head,mine);assert.equal(p.activeRevision,mine);
  assert.equal(cell(h,head(p).model,'cardV2.data.first_mes').value,'作者手写的开场：Lina 把提灯递过来。“天亮还我。”');
  const branch=p.versions.find(v=>v.id===a.versionId);
  assert.equal(branch.state,'candidate');assert.match(branch.reason,/旁支/);assert.throws(()=>h.project.decide(p,branch.id,true));
  assert.equal(h.count(T.recheck),0);
  const report=h.creation.report(p);
  assert.deepEqual([report.total,report.consistent],[h.sent.length,true]);
  assert.equal(p.creation.ledger.filter(r=>r.step!=='plan').reduce((n,r)=>n+r.sent,0),h.sent.length);
  // 审计期间作者改稿：不再为旧稿花修复请求。
  const q=host(),{p:p2}=await draft(q,{opening:'openingAuthorsPlayer'});
  let release2;const gate2=new Promise(r=>{release2=r;});
  q.script[T.audit]=[async()=>{await gate2;return {issues:[severe('cardV2.data.first_mes',evidence,'opening-player-agency')]};}];
  const pending2=q.creation.review(p2,{route:'r'});
  while(q.count(T.audit)<1)await new Promise(r=>setImmediate(r));
  q.creation.edit(p2,'cardV2.data.first_mes','作者手写的开场。');release2();
  const b=await pending2;
  assert.deepEqual([b.status,b.calls],['superseded',{P:0,A:1,R:0,V:0}]);assert.equal(q.count(T.repair),0);
});

test('design probes: three to six in one request, findings feed the audit, rehearsal never enters the card',async()=>{
  const h=host(),{p}=await draft(h,{compile:'compileStandard',need:true});
  h.creation.plan(p,{probeBatches:1,store:true});
  const trace={state:'合成排练：提灯已借出，尚未到归还时间',knowledge:'合成排练：她不知道玩家打算晚还',interpretation:'合成排练：她把口头保证当作还没发生的事',
    choice:'合成排练：她不多给钥匙',expression:'合成排练：她只说一句“到时候再说”',consequence:'合成排练：约定状态保持 lent'};
  h.script[T.probe]=[input=>{
    assert.ok(input.probes.length>=3&&input.probes.length<=6);
    assert.deepEqual(input.probes.slice(0,2).map(x=>x.id),['near-gate','time-skip']);
    return {probes:[{id:input.probes[0].id,trace,finding:'合成发现：口头保证不改变约定状态',rule:'合成规则：只说不做不算数'},
      {id:'not-requested',trace,finding:'合成：没要求的探针',rule:''}]};
  }];
  h.script[T.audit]=[input=>{
    assert.deepEqual(input.findings,[{id:'near-gate',finding:'合成发现：口头保证不改变约定状态'}]);
    assert.ok(!JSON.stringify(input).includes('合成排练'));
    return {issues:[]};
  }];
  const before=head(p),content=JSON.stringify(h.model.project(before.model,'content'));
  const a=await h.creation.review(p,{route:'r',probeBatches:1});
  assert.deepEqual([a.status,a.calls],['design-audit-passed',{P:1,A:1,R:0,V:0}]);
  // 探针结果只进版本的审计记录；卡文一个字没变，导出里也没有排练内容。
  assert.equal(head(p).id,before.id);assert.equal(JSON.stringify(h.model.project(head(p).model,'content')),content);
  assert.deepEqual(before.audit.map(x=>x.kind),['probe','cycle']);assert.equal(before.audit[0].probes.length,1);
  const plan=h.exp.plan(before.model,{target:'ccv2'});
  assert.ok(!JSON.stringify(h.exp.render(plan,before.model,{confirm:plan.hash})).includes('合成排练'));
  assert.equal(h.creation.report(p).rows.find(r=>r.letter==='P').sent,1);
  assert.equal(h.creation.report(p).consistent,true);
  await assert.rejects(()=>h.creation.review(p,{route:'r',userInitiated:true,probeBatches:3}));
  assert.equal(h.templates.selectProbes({modules:[]},1).length,3);assert.equal(h.templates.selectProbes({modules:[{kind:'state'},{kind:'secret'}]},9).length,6);
});

test('templates: every block names its SCB source file and version; requests carry task templates, not the method book',()=>{
  const h=host(),index=h.templates.sourceIndex();
  assert.deepEqual([index.method,index.author,index.license,index.methodVersion],['Stable Character Builder','sloth03','CC BY 4.0','2026111703']);
  const cited=s=>typeof s.file==='string'&&/^(SKILL\.md|references\/[a-z0-9-]+\.md)$/.test(s.file)&&s.part.length>0&&/^20\d{8}$/.test(s.version);
  assert.deepEqual(Object.keys(index.templates),['interview','compile','opening','probe','audit','chatAudit','repair','recheck']);
  for(const t of Object.values(index.templates))for(const r of t.rules)assert.ok(r.sources.length>0&&r.sources.every(cited),r.id);
  assert.deepEqual(Object.keys(index.checks),[...h.templates.checkIds]);
  for(const [id,list] of Object.entries(index.checks))assert.ok(list.length>0&&list.every(cited),id);
  for(const group of [index.probes,index.interviewSlots,index.moduleKinds])assert.ok(group.length>0&&group.every(cited));
  // 共享模块沿用各自的版本号。
  assert.equal(index.checks['state-evidence'][0].version,'2026111702');
  assert.equal(index.templates.opening.rules[0].sources[0].version,'2026110602');
  // 任务表能直接交给 W1 的 gateway；总量远小于方法书。
  const table=h.table;
  assert.deepEqual(Object.keys(table),Object.values(h.templates.taskIds));
  let total=0;
  for(const [task,spec] of Object.entries(table)){
    assert.ok(spec.instruction.length>0&&spec.instruction.length<4000,task);total+=spec.instruction.length;
    assert.equal(typeof spec.validateInput,'function');assert.equal(typeof spec.validateOutput,'function');
    assert.ok(spec.inputBytes<=1048576&&spec.outputBytes<=1048576&&spec.maxTokens<=65536);
    assert.ok(/只输出一个 JSON 对象/.test(spec.instruction));
  }
  assert.ok(total<12000);
  // 输出结构的边界：空字符串、未知量级、未知模块类别、没有证据的问题都不接受。
  const compile=table['workshop.compile'].validateOutput,ok={parts:['character'],tier:'light',modules:[],assumptions:[],character:{core:'合成'}};
  assert.equal(compile(ok),true);
  for(const bad of [{...ok,character:{core:''}},{...ok,tier:'huge'},{...ok,modules:[{id:'m',kind:'affection-meter',solves:'a',readsWrites:'b',breaksIfRemoved:'c'}]},
    {...ok,character:{core:'合成',biography:'合成'}},{...ok,state:{fields:[]}},{...ok,dialogue:['合成']}])assert.equal(compile(bad),false);
  const audit=table['workshop.audit'].validateOutput;
  assert.equal(audit({issues:[{ruleId:'recovery',severity:'severe',path:'p',evidence:'e',why:'合成：这段原文与检查项不符',minimalRepair:'r'}]}),true);
  assert.equal(audit({issues:[{ruleId:'recovery',severity:'severe',path:'p',evidence:'',why:'合成：这段原文与检查项不符',minimalRepair:'r'}]}),false);
  assert.equal(audit({issues:[{ruleId:'recovery',severity:'nice-to-have',path:'p',evidence:'e',why:'合成：这段原文与检查项不符',minimalRepair:'r'}]}),false);
  // 探针输出没有放对白的位置。
  const probe=table['workshop.probe'].validateOutput,trace={state:'a',knowledge:'b',interpretation:'c',choice:'d',expression:'e',consequence:'f'};
  assert.equal(probe({probes:[{id:'x',trace,finding:'f',rule:''}]}),true);
  assert.equal(probe({probes:[{id:'x',trace,finding:'f',rule:'',dialogue:'合成对白'}]}),false);
  // 非默认的专项模块不在检查项和模块类别里。
  assert.ok(!Object.keys(h.templates.moduleKinds).some(k=>/adult|intim/i.test(k)));
  assert.ok(!h.templates.checkIds.some(k=>/adult|intim/i.test(k)));
});

test('W9c • workshop instructions and JSON wrappers, including closing braces in strings',async()=>{
  const h=host();
  for(const [id,expected] of Object.entries({
    audit:'99007c0f6f759b220fc6da217079cbc55103e7d3cec04d16e4de0234a35ef5c2',
    chatAudit:'005c2ae48a3e5a17628aa05235f87cc52646bd8992121631631989a1c00ddb15',
    repair:'9b889f9bbe4287d1de4d9d8717bc480ce36f4e86de1738778df5d8fab4b164a4',
    recheck:'7f1a0743c626e30e052b913d9c49b7b85efd3d799da42940665f5f989cde5c67'
  }))assert.equal(createHash('sha256').update(h.templates.taskInstruction(id)).digest('hex'),expected,id);
  const value={intro:'合成 Lina }',greeting:'灯塔',alternates:[],assumptions:[]},json=JSON.stringify(value);
  for(const text of ['\x60\x60\x60json\n'+json+'\n\x60\x60\x60','结果如下：'+json,json+'\n以上。','说明\n\x60\x60\x60\n'+json+'\n\x60\x60\x60\n结束']){
    h.script[T.opening]=[{raw:{text}}];
    const result=await h.gateway.run({route:'main',task:T.opening,input:{fields:[{path:'intro',text:'合成 Lina'}]}});
    assert.deepEqual(result.value,value);
  }
});

test('W9c • reject bad rows independently, preserve unknown-key row, diagnose all bad and cap local raw in UTF-8',async()=>{
  const h=host(),task=T.audit,path='cardV2.data.description',text='合成 Lina 在灯塔守夜。';
  const input={fields:[{path,text}],checks:h.templates.selectChecks()};
  const first=severe(path,'合成 Lina'),second={...severe(path,'灯塔'),extra:'ignore'};
  const {minimalRepair,...missing}=first;
  const bad=[missing,{...first,evidence:''},{...first,path:'unknown'},{...first,why:''},{...first,why:'灯'.repeat(81)}];
  let detail;
  const request=()=>h.gateway.run({task,route:'main',input,onFailure:d=>{detail=d;}});
  h.script[task]=[{issues:[first,...bad,second]},{issues:bad},{raw:{text:'坏'.repeat(23000)}},
    {raw:{text:'{"issues":{}}'}},{raw:{text:'截断',finishReason:'length'}},{raw:{text:'',refusal:true}}];
  const result=await request();
  assert.equal(result.status,'done');assert.equal(result.discarded.length,5);
  assert.deepEqual(result.value.issues,[first,severe(path,'灯塔')]);
  assert.equal((await request()).status,'invalid-output');
  assert.deepEqual([detail.index,detail.field],[0,'minimalRepair']);assert.deepEqual(JSON.parse(detail.raw),{issues:bad});
  const failure=await request();
  assert.equal(failure.status,'invalid-json');assert.ok(detail.truncated);
  assert.equal(Buffer.byteLength(detail.raw),65535);assert.ok(!detail.raw.includes('�'));
  assert.ok(!JSON.stringify(failure).includes('坏'));
  assert.equal((await request()).status,'invalid-output');assert.equal(detail.field,'issues');
  assert.equal((await request()).status,'incomplete');assert.equal(detail.raw,'截断');
  assert.equal((await request()).status,'refused');
});

test('W9c • quotation matching returns the source, preserving punctuation, width and order',()=>{
  const {workshopQuote}=host(),source='合成 Lina 说：「ＡＢ」  风\n起了，船过桥……灯还亮着。';
  const find=quote=>{const span=workshopQuote(source,quote);return span&&source.slice(...span);};
  assert.equal(find('“AB” 风 起了'),'「ＡＢ」  风\n起了');
  assert.equal(find('，船过桥...灯还亮着!'),'船过桥……灯还亮着');
  assert.equal(find('Lina……灯还亮着'),'Lina 说：「ＡＢ」  风\n起了，船过桥……灯还亮着');
  assert.equal(find('灯还亮着……船过桥'),null);
  assert.equal(find('Lina……船过海'),null);
  assert.equal(find('……'), '……');
});

test('W9c • world, depth and tracker are read-only, intentional fragments go to the model and filter by field',async()=>{
  const h=host(),path='cardV2.data.character_book.entries[0].content';
  const model=h.model.fromRole({cardV2:{data:{name:'合成 Lina',description:'',personality:'',scenario:'',
    character_book:{entries:[{content:'合成 Lina 守灯',constant:true},{content:'有雾鸣笛',keys:['雾']},{content:'停用内容',enabled:false}]},
    extensions:{depth_prompt:{prompt:'第一人称'},regex_scripts:[{scriptName:'正则内容'}],tavern_helper:{scripts:['脚本内容']}}}},
    tracker:{definition:{fields:[{key:'lamp',type:'text'}]}}});
  const p=h.project.create(model);h.creation.start(p,{entry:'review'});
  const intentional=[{path,evidence:'合成 Lina'}];
  h.script[T.audit]=[{issues:[severe(path,'合成 Ｌｉｎａ')]}];
  const result=await h.audit.run(p,p.activeRevision,{route:'main',intentional});
  const {input}=h.sent[0];
  assert.deepEqual(input.intentional,intentional);
  assert.equal(h.sent.length,1);assert.equal(result.issues.length,1);
  assert.deepEqual(result.issues.filter(i=>!h.workshopIntentional(i,intentional)),[]);
  assert.ok(!h.workshopIntentional({...intentional[0],path:'intro'},intentional));
  const readOnly=input.fields.filter(f=>f.readOnly);
  assert.deepEqual(readOnly.map(r=>r.text),['合成 Lina 守灯','有雾鸣笛','第一人称','{"fields":[{"key":"lamp","type":"text"}]}']);
  assert.equal(readOnly[0].trigger,'常驻');assert.deepEqual(readOnly[1].keywords,['雾']);
  assert.equal(h.audit.book(model).disabled,1);
  assert.doesNotMatch(JSON.stringify(input),/停用内容|正则内容|脚本内容/);
  const patched=h.audit.patch(model,[{issue:0,path,op:'append',text:'不写入'}],result.issues,[],[]);
  assert.equal(patched.refused[0].reason,'read-only');
});

test('W9c • dialogue sends only projected messages, group verdicts require the target and verified quotes',async()=>{
  const h=host(),task='workshop.chatAudit',name='合成 Lina',roleId='a';
  const chat={group:{roster:[{roleId,name},{roleId:'b',name:'合成 Lina 乙'}]},messages:[
    {role:'user',content:'未送达',undelivered:true},{role:'user',content:'已删除',deleted:true},{role:'user',content:'灯呢？'},
    {role:'assistant',content:'合成其他回复',speakerId:'b'},
    {role:'assistant',content:'灯在「Ａ」处。<!-- 光 -->',speakerId:'a',reasoning:'合成思考'}]};
  const messages=h.workshopChatMessages(chat,roleId,name);
  assert.deepEqual(messages.map(m=>[m.messageIndex,m.speaker,m.target]),[[3,'玩家',false],[4,'合成 Lina 乙',false],[5,name,true]]);
  const p=h.project.create(h.model.fromRole({cardV2:{data:{name,description:'守灯'}}}));h.creation.start(p,{entry:'review'});
  const issue={messageIndex:5,quote:'灯在“A”处',why:'合成原因',cause:'model',ruleId:'repetition'};
  h.script[task]=[{issues:[issue,{...issue,cause:'card',path:'cardV2.data.description',evidence:'守灯',minimalRepair:'合成修改',ruleId:'rule-missed'},
    {...issue,quote:'不存在'},{...issue,messageIndex:4,quote:'合成其他回复'},{...issue,messageIndex:3,quote:'灯呢？'}]}];
  const result=await h.audit.run(p,p.activeRevision,{route:'main',messages,autoRepair:false});
  const {input}=h.sent[0];
  assert.deepEqual(input.messages,messages);assert.equal(input.checks.length,8);
  assert.match(JSON.stringify(input),/<!-- 光 -->/);assert.doesNotMatch(JSON.stringify(input),/合成思考|已删除|未送达/);
  assert.deepEqual(result.issues.map(i=>i.cause),['model','card']);
  assert.equal(messages[2].text.slice(...result.issues[0].span),'灯在「Ａ」处');
  assert.deepEqual(result.discarded.map(d=>d.reason),['evidence-not-found','invalid-item','invalid-item']);
  assert.ok(!JSON.stringify(p).includes('灯在'));
});
