/* Creation flow for workshop projects: interview readiness and stopping, architecture tier and module admission,
   character / runtime / scenario drafts, intro and greeting, local adjustment, and version candidates.
   Model output only ever becomes a candidate; accepting, editing and locking are the author's actions. */
const WorkshopCreation=Object.freeze({
  create({model,fields,project,gateway,templates,audit,id,trackerEnvelope=definition=>definition}) {
    const critical=Object.keys(templates.slots).filter(s=>templates.slots[s].critical);
    const needKinds=[...Object.keys(templates.moduleKinds),'external-state'];
    const slotOK=s=>Object.hasOwn(templates.slots,s)||['fact','tier','summary'].includes(s)||
      s.startsWith('need:')&&needKinds.includes(s.slice(5));
    const single=s=>s!=='fact';
    const alt='cardV2.data.alternate_greetings', notesPath=['workshop','authoring','notes'];
    const state=p=>{if(!p.creation)throw Error('请先开始创作');return p.creation;};
    const touch=p=>{p.checkpointSeq++;};
    const resolved=(c,slot)=>c.brief.some(b=>b.slot===slot&&b.source==='user'&&(b.label==='confirmed'||b.label==='delegated'));
    const missing=c=>critical.filter(s=>!resolved(c,s));
    const needs=c=>new Set(c.brief.filter(b=>b.slot.startsWith('need:')&&b.source==='user'&&b.label!=='excluded'&&b.label!=='assumed').map(b=>b.slot.slice(5)));
    const briefFor=c=>{
      const pick=label=>c.brief.filter(b=>b.label===label&&!['summary'].includes(b.slot)).map(b=>({slot:b.slot,text:b.text,...(b.locked?{locked:true}:{})}));
      return {confirmed:pick('confirmed'),delegated:pick('delegated'),assumed:pick('assumed'),excluded:pick('excluded')};
    };
    const headVersion=p=>p.versions.find(v=>v.id===(state(p).draft.head??p.activeRevision));
    const none=(status,more={})=>({status,calls:0,...more});

    function start(p,{entry='idea',roleMode='rp',language='zh',workflow='unset'}={}) {
      project.migrate(p);
      const c=p.creation;
      if(c.ledger.length||c.brief.length) throw Error('创作已经开始，不能重设入口');
      Object.assign(c,{entry,roleMode,language,workflow,draft:{head:null,base:p.activeRevision,lineage:[]}});
      project.validate(p);touch(p);
      return readiness(p);
    }
    // The author's own statements. One entry per slot, except free facts; a later answer replaces the earlier one.
    function note(p,{slot,text,label='confirmed',locked=false,match}) {
      const c=state(p);
      if(!slotOK(slot)||typeof text!=='string'||!text.trim()||!['confirmed','delegated','excluded'].includes(label)) throw Error('决定内容无效');
      if(fields.sourceHasCredentials(text)) throw Error('决定内容含凭据样式的文字');
      const row={id:id(),slot,text,label,source:'user',locked:!!locked,...(match?{match:[...match]}:{})};
      if(single(slot)) c.brief=c.brief.filter(b=>b.slot!==slot);
      c.brief.push(row);
      if(slot==='tier') {if(!templates.tiers.includes(text))throw Error('量级无效');c.tier=text;}
      project.validate(p);touch(p);return row.id;
    }
    // "你决定 / 跳过 / 现在生成"：未定的关键项记为委托并显示出来，访谈到此为止，不再追问流程。
    function delegate(p,slots='rest') {
      const c=state(p), list=slots==='rest'?missing(c):slots;
      if(!Array.isArray(list)||list.some(s=>!Object.hasOwn(templates.slots,s))) throw Error('委托项无效');
      const added=list.filter(s=>!resolved(c,s)).map(slot=>({slot,id:note(p,{slot,text:'交给工坊决定',label:'delegated'})}));
      if(slots==='rest') {c.interview.stop='delegated';if(c.workflow==='unset')c.workflow='direct';}
      touch(p);return added;
    }
    function confirmAssumption(p,briefId) {
      const c=state(p), row=c.brief.find(b=>b.id===briefId);
      if(!row||row.label!=='assumed') throw Error('只能确认一条假设');
      if(single(row.slot)) c.brief=c.brief.filter(b=>b===row||b.slot!==row.slot);
      Object.assign(row,{label:'confirmed',source:'user'});project.validate(p);touch(p);
    }
    function chooseWorkflow(p,workflow) {
      if(!['summary','direct'].includes(workflow)) throw Error('工作方式无效');
      state(p).workflow=workflow;touch(p);return readiness(p);
    }
    function readiness(p) {
      const c=state(p), gaps=missing(c), ready=gaps.length===0;
      const seen=c.brief.some(b=>b.slot==='summary');
      const next=c.entry==='convert'?'export':c.entry==='review'?'audit':c.entry==='adjust'?'adjust':
        ready?(c.workflow==='unset'?'choose-workflow':c.workflow==='summary'&&!seen?'summary':'generate'):
        c.interview.rounds>=c.interview.granted?'checkpoint':'interview';
      return {ready,missing:gaps,next,round:c.interview.rounds,options:next==='checkpoint'?['generate','continue','deepen']:[],
        delegated:c.brief.filter(b=>b.label==='delegated').map(b=>b.slot),assumed:c.brief.filter(b=>b.label==='assumed').map(b=>b.id)};
    }
    // Local, 0 requests: what will be built, for authors who asked to see a brief plan first.
    function summary(p) {
      const c=state(p), b=briefFor(c);
      return {...b,needs:[...needs(c)],tier:c.tier,roleMode:c.roleMode,language:c.language,budget:plan(p)};
    }
    function approveSummary(p) {note(p,{slot:'summary',text:'已看过简要方案'});return readiness(p);}
    function continueInterview(p,mode='continue') {
      const c=state(p);
      if(!['continue','deepen'].includes(mode)||c.interview.rounds<c.interview.granted) throw Error('还没有到生成检查点');
      c.interview.granted+=mode==='continue'?2:1;c.interview.stop=null;touch(p);
    }

    /* N = I + G + O + A + R + V + P. Ranges, not promises; retries and author-requested extra rounds are counted apart. */
    function plan(p,{segments,probeBatches=0,store=false}={}) {
      const c=state(p), fixed=n=>({min:n,max:n}), zero=fixed(0);
      const g=segments??(c.tier==='runtime-heavy'?2:1);
      if(![1,2,3].includes(g)||![0,1,2].includes(probeBatches)) throw Error('调用计划无效');
      const letters=c.entry==='convert'?{I:zero,G:zero,O:zero,A:zero,R:zero,V:zero,P:zero}:
        c.entry==='review'?{I:zero,G:zero,O:zero,A:fixed(1),R:zero,V:zero,P:fixed(probeBatches)}:
        c.entry==='adjust'?{I:zero,G:fixed(1),O:zero,A:fixed(1),R:zero,V:zero,P:zero}:
        {I:{min:0,max:missing(c).length?Math.max(0,Math.max(c.interview.granted,4)-c.interview.rounds):0},
         G:fixed(g),O:fixed(1),A:fixed(1),R:{min:0,max:1},V:{min:0,max:1},P:fixed(probeBatches)};
      const sum=k=>Object.values(letters).reduce((n,v)=>n+v[k],0);
      const result={entry:c.entry,segments:g,letters,total:{min:sum('min'),max:sum('max')},alreadySent:sent(c).total};
      if(store) {c.ledger.push({step:'plan',letter:'-',planned:result.total.max,sent:0,status:'planned',letters});touch(p);}
      return result;
    }
    function sent(c) {
      const letters={I:0,G:0,O:0,A:0,R:0,V:0,P:0};let extra=0;
      for(const row of c.ledger) if(row.step!=='plan') {if(row.extra)extra+=row.sent;else letters[row.letter]+=row.sent;}
      return {letters,extra,total:Object.values(letters).reduce((a,b)=>a+b,0)+extra};
    }
    // Budget against what the gateway dispatched. `consistent` is false as soon as any letter exceeds its plan.
    function report(p) {
      const c=state(p), stored=c.ledger.findLast(r=>r.step==='plan')?.letters??plan(p).letters, actual=sent(c);
      const rows=Object.keys(actual.letters).map(letter=>({letter,planned:stored[letter],sent:actual.letters[letter],
        within:actual.letters[letter]<=stored[letter].max}));
      return {rows,extra:actual.extra,total:actual.total,consistent:rows.every(r=>r.within),
        steps:c.ledger.filter(r=>r.step!=='plan').map(({step,letter,sent,status,extra})=>({step,letter,sent,status,extra:!!extra}))};
    }

    /* Interview: only for gaps that change identity, the reason to keep interacting, reaction logic or the opening.
       Two to four questions a round; after the granted rounds the author chooses, the flow never asks on by itself. */
    async function interview(p,{route,signal,focus}={}) {
      const c=state(p), r=readiness(p);
      if(c.entry!=='idea') return none('not-applicable');
      if(c.interview.stop==='delegated') return none('stopped',{reason:'delegated'});
      if(focus!==undefined&&!Object.hasOwn(templates.slots,focus)) throw Error('深化项无效');
      const open=focus?[focus]:r.missing;
      if(!open.length) return none('ready',{next:r.next});
      if(c.interview.rounds>=c.interview.granted) {c.interview.stop='checkpoint';touch(p);return none('checkpoint',{options:['generate','continue','deepen']});}
      const asked=c.interview.asked.flatMap(a=>a.questions.map(q=>q.text));
      const result=await workshopCall(gateway,p,'I','interview',templates.taskIds.interview,{language:c.language,roleMode:c.roleMode,
        round:c.interview.rounds+1,open,guidance:open.map(s=>({slot:s,about:templates.slots[s].ask})),
        known:c.brief.filter(b=>b.slot!=='summary').map(b=>({slot:b.slot,text:b.text,label:b.label})),asked},{route,signal},
        c.interview.rounds>=4?{extra:true}:{});
      const calls=result.usage.length;
      if(result.status!=='done') return {status:'interview-incomplete',reason:result.status,calls};
      const qs=result.value.questions, least=open.length>=2?2:1;
      if(qs.length<least||qs.some(q=>!open.includes(q.slot)||asked.includes(q.text))||new Set(qs.map(q=>q.text)).size!==qs.length)
        return {status:'invalid-output',reason:'questions',calls};
      const round=++c.interview.rounds, questions=qs.map(q=>({id:id(),slot:q.slot,text:q.text}));
      c.interview.asked.push({round,questions});
      const checkpoint=round>=c.interview.granted;
      if(checkpoint) c.interview.stop='checkpoint';
      touch(p);
      return {status:'asked',round,questions,checkpoint,calls,options:checkpoint?['generate','continue','deepen']:[]};
    }
    function answer(p,answers) {
      const c=state(p), all=c.interview.asked.flatMap(a=>a.questions);
      return answers.map(a=>{
        const q=all.find(x=>x.id===a.questionId);
        if(!q) throw Error('找不到这个问题');
        return a.delegate?delegate(p,[q.slot])[0]?.id??null:note(p,{slot:q.slot,text:a.text,match:a.match,locked:a.locked});
      });
    }

    const segmentsFor={1:[['architecture','character','runtime','scenario']],2:[['architecture','character'],['runtime','scenario']],
      3:[['architecture','character'],['runtime'],['scenario']]};
    const areas={character:templates.characterKeys,runtime:templates.runtimeKeys,scenario:templates.scenarioKeys};
    const mainKey={character:'core',runtime:'rules',scenario:'premise'};
    const blank=v=>typeof v!=='string'||!v.trim();
    // Nothing optional is installed unless it earns its place. A mechanism needs complete admission answers; state, and any mechanism on a light
    // or companion build, also needs the author's stated need. Presentation modules never raise the tier.
    function admit(c,tier,proposed) {
      const wanted=needs(c), admitted=[], dropped=[];
      for(const m of proposed) {
        const mechanism=templates.moduleKinds[m.kind]==='mechanism';
        const reason=[m.solves,m.readsWrites,m.breaksIfRemoved].some(blank)?'admission-incomplete':
          admitted.some(a=>a.id===m.id)?'duplicate':
          mechanism&&!wanted.has(m.kind)&&(m.kind==='state'||tier==='light'||c.roleMode==='companion')?'no-stated-need':null;
        if(reason) dropped.push({id:m.id,kind:m.kind,reason});else admitted.push({...m});
      }
      return {admitted,dropped};
    }
    const trackerType=f=>f.kind==='number'?'number':f.kind==='text'?'text':typeof f.initial==='boolean'?'boolean':'enum';
    function assume(p,c,m,decisions,assumptions) {
      const taken=new Set(decisions.map(d=>fields.idOf(d.path))), kept=[];
      for(const a of assumptions) {
        const parts=a.field.split('.'), described=fields.describe(parts);
        if(described?.area&&model.get(m,parts).present&&!taken.has(fields.idOf(parts))) {
          decisions.push({path:parts,label:'assumed',source:'model',locked:false});taken.add(fields.idOf(parts));
        }
        // An assumption never replaces what the author already said, and it is never filed as confirmed.
        const slot=a.slot??'fact';
        if(single(slot)&&c.brief.some(b=>b.slot===slot)) continue;
        c.brief.push({id:id(),slot,text:a.text,label:'assumed',source:'model',locked:false});kept.push(a);
      }
      return kept;
    }
    const protectedBy=decisions=>audit.protectedPaths(decisions);
    function put(m,guard,path,value,skipped) {
      const parts=fields.partsOf(path);
      if(guard.has(fields.idOf(parts))) {skipped.push(parts.join('.'));return m;}
      return model.edit(m,parts,{present:true,value});
    }

    /* G: architecture tier, module admission and the three drafts. One request by default; a long build is split
       along a frozen outline only when the plan says so. A truncated answer asks for a new plan, not a silent retry. */
    async function generate(p,{route,signal,segments,onStale='branch'}={}) {
      const c=state(p), r=readiness(p);
      if(c.entry!=='idea') return none('not-applicable');
      if(!r.ready) return none('not-ready',{missing:r.missing,next:r.next});
      const g=segments??(c.tier==='runtime-heavy'?2:1), list=segmentsFor[g];
      if(!list) throw Error('分段数只能是 1 到 3');
      const mark=workshopMark(p), base=p.versions.find(v=>v.id===mark.base);
      const chosen=c.brief.find(b=>b.slot==='tier'&&b.source==='user')?.text??null;
      const merged={modules:[],assumptions:[]};let calls=0;
      for(const parts of list) {
        const input={language:c.language,roleMode:c.roleMode,parts,tierChoice:chosen,brief:briefFor(c),needs:[...needs(c)],
          ...(c.roleMode==='companion'?{usage:'长期陪伴：不默认加入剧情门槛、外部状态面板或兼容脚本。'}:{}),
          ...(merged.outline?{outline:merged.outline}:{}),...(merged.character?{prior:{character:merged.character,...(merged.runtime?{runtime:merged.runtime}:{})}}:{})};
        const result=await workshopCall(gateway,p,'G','compile',templates.taskIds.compile,input,{route,signal});
        calls+=result.usage.length;
        if(result.status!=='done') return {status:result.status==='cancelled'?'cancelled':'generation-incomplete',reason:result.status,calls,
          ...(result.status==='incomplete'&&g<3?{replan:{segments:g+1}}:{})};
        const v=result.value, wanted=parts.filter(x=>x!=='architecture');
        if(fields.stable([...v.parts].sort())!==fields.stable([...parts].sort())||wanted.some(a=>blank(v[a]?.[mainKey[a]]))||
           (chosen&&parts.includes('architecture')&&v.tier!==chosen)) return {status:'invalid-output',reason:'parts',calls};
        for(const a of wanted) merged[a]=v[a];
        if(parts.includes('architecture')) Object.assign(merged,{tier:v.tier,name:v.name,outline:v.outline,state:v.state});
        merged.modules.push(...v.modules);merged.assumptions.push(...v.assumptions);
      }
      // Tier follows the admitted mechanisms, never the amount of presentation text.
      let tier=chosen??merged.tier;
      let {admitted,dropped}=admit(c,tier,merged.modules);
      if(!chosen&&tier!=='light'&&!admitted.some(m=>templates.moduleKinds[m.kind]==='mechanism')) {
        dropped.push({id:'(tier)',kind:tier,reason:'no-mechanism-for-tier'});tier='light';
        ({admitted}=admit(c,tier,admitted));
      }
      let stateFields=[];
      if(merged.state) {
        const external=needs(c).has('external-state'), on=admitted.some(m=>m.kind==='state'), keys=new Set();
        for(const f of merged.state.fields) {
          const reason=!on?'state-not-admitted':keys.has(f.key)?'duplicate-owner':f.owner==='external'&&!external?'external-not-confirmed':null;
          if(reason) dropped.push({id:f.key,kind:'state-field',reason});else {keys.add(f.key);stateFields.push({...f});}
        }
      }
      const guard=protectedBy(base.decisions), skipped=[];
      let m=base.model;
      for(const [area,keys] of Object.entries(areas)) for(const k of keys)
        if(!blank(merged[area]?.[k])) m=put(m,guard,['workshop',area,k],merged[area][k],skipped);
      if(!blank(merged.name)&&!['name','cardV2.data.name','od.header.name'].some(x=>model.get(m,x).present)) m=put(m,guard,'name',merged.name,skipped);
      const outside=stateFields.filter(f=>f.owner==='external');
      if(outside.length) {
        m=put(m,guard,'tracker.definition',trackerEnvelope({fields:outside.map(f=>({key:f.key,label:f.label??f.key,type:trackerType(f),
          ...(f.options?{options:[...f.options]}:{}),initial:f.initial,guidance:f.evidence+' 不改变：'+f.never+' 重置：'+f.reset,visible:f.visible}))}),skipped);
        m=put(m,guard,'tracker.enabled',false,skipped);
      }
      const decisions=structuredClone(base.decisions), assumptions=assume(p,c,m,decisions,merged.assumptions);
      m=model.edit(m,notesPath,{present:true,value:{method:{name:'Stable Character Builder',version:templates.methodVersion,template:templates.templateVersion},
        tier,modules:admitted,...(stateFields.length?{state:{fields:stateFields}}:{}),assumptions:assumptions.map(a=>({field:a.field,text:a.text})),dropped}});
      c.tier=tier;c.modules=admitted;
      // Shown with the candidate: what was left out locally, and that the prose may still refer to it.
      const warnings=dropped.length?[{kind:'generation-warning',code:'dropped-parts',dropped:structuredClone(dropped),
        message:'这些模块或状态字段没有准入，已从草稿结构中去掉；正文里可能还有提到它们的句子，请在审计或手工检查时留意。'}]:[];
      const moved=workshopAdvance(project,p,mark,m,{decisions,reason:WorkshopRevisionReason.generate,capabilityId:String(route),
        methodVersion:templates.methodVersion,templateVersion:templates.templateVersion,audit:warnings},onStale);
      project.validate(p);
      return {status:moved.branch?'side-branch':'done',versionId:moved.versionId,branch:moved.branch,rejected:moved.rejected,
        tier,modules:admitted,dropped,warnings,skipped,assumptions,calls};
    }

    /* O: intro and greeting, derived from the finished draft in one request. */
    async function opening(p,{route,signal,onStale='branch'}={}) {
      const c=state(p), v=headVersion(p);
      if(c.entry!=='idea') return none('not-applicable');
      const source=audit.rows(v.model).filter(r=>r.owner!=='opening');
      if(!c.draft.head||!source.length) return none('no-draft');
      const mark=workshopMark(p);
      const result=await workshopCall(gateway,p,'O','opening',templates.taskIds.opening,{language:c.language,roleMode:c.roleMode,
        fields:source.map(({path,text})=>({path,text})),brief:briefFor(c)},{route,signal});
      const calls=result.usage.length;
      if(result.status!=='done') return {status:result.status==='cancelled'?'cancelled':'opening-incomplete',reason:result.status,calls};
      const guard=protectedBy(v.decisions), skipped=[];
      let m=put(put(v.model,guard,'intro',result.value.intro,skipped),guard,'cardV2.data.first_mes',result.value.greeting,skipped);
      if(result.value.alternates.length&&!guard.has(fields.idOf(fields.partsOf(alt)))) {
        const old=model.get(m,alt).present?model.greetings(m,alt):[];
        m=model.editGreetings(m,alt,[...old,...result.value.alternates.map(value=>({value}))]);
      }
      const decisions=structuredClone(v.decisions), assumptions=assume(p,c,m,decisions,result.value.assumptions);
      const moved=workshopAdvance(project,p,mark,m,{decisions,reason:WorkshopRevisionReason.opening,capabilityId:String(route),
        methodVersion:templates.methodVersion,templateVersion:templates.templateVersion,audit:audit.warningsOf(v)},onStale);
      project.validate(p);
      return {status:moved.branch?'side-branch':'done',versionId:moved.versionId,branch:moved.branch,rejected:moved.rejected,skipped,assumptions,calls};
    }

    /* Local adjustment of an existing card: one patch request limited to the fields the author named. */
    async function adjust(p,{paths,request,route,signal,onStale='branch'}={}) {
      const c=state(p), v=headVersion(p);
      if(c.entry!=='adjust') return none('not-applicable');
      const rows=audit.rows(v.model).filter(r=>Array.isArray(paths)&&paths.includes(r.path));
      if(!rows.length||typeof request!=='string'||!request.trim()) throw Error('请指定要修改的字段和要求');
      const mark=workshopMark(p), targets=rows.map(r=>({ruleId:'author-request',path:r.path,evidence:'',minimalRepair:request}));
      const result=await workshopCall(gateway,p,'G','adjust',templates.taskIds.repair,{language:c.language,
        issues:targets.map((t,index)=>({index,...t})),fields:rows.map(({path,text})=>({path,text})),brief:briefFor(c)},{route,signal});
      const calls=result.usage.length;
      if(result.status!=='done') return {status:result.status==='cancelled'?'cancelled':'adjust-incomplete',reason:result.status,calls};
      const fixed=audit.patch(v.model,result.value.patches,targets,v.decisions,c.brief);
      if(!fixed.applied.length) return {status:'no-change',refused:fixed.refused,calls};
      const moved=workshopAdvance(project,p,mark,fixed.model,{decisions:structuredClone(v.decisions),reason:WorkshopRevisionReason.adjust+request.slice(0,60),
        capabilityId:String(route),templateVersion:templates.templateVersion,audit:audit.warningsOf(v)},onStale);
      return {status:moved.branch?'side-branch':'done',versionId:moved.versionId,branch:moved.branch,rejected:moved.rejected,
        applied:fixed.applied,refused:fixed.refused,changed:model.diff(v.model,fixed.model).map(d=>d.parts.join('.')),calls};
    }
    // A/R/V/P. Review-only projects never repair on their own.
    const review=(p,options={})=>audit.run(p,headVersion(p).id,{...options,autoRepair:state(p).entry==='review'?false:options.autoRepair??true});

    // The author's own actions become accepted revisions at once, so a late model result can never overwrite them.
    function authorVersion(p,m,decisions,reason) {
      const c=state(p), versionId=project.propose(p,p.activeRevision,m,{decisions,reason,audit:audit.warningsOf(headVersion(p))},'user');
      project.decide(p,versionId,true);
      c.draft={head:versionId,base:versionId,lineage:[...c.draft.lineage,versionId]};touch(p);
      return versionId;
    }
    function edit(p,path,text) {
      const v=headVersion(p), row=audit.rows(v.model).find(r=>r.path===path);
      const m=row?audit.write(v.model,row,text):model.edit(v.model,path,{present:true,value:text});
      return authorVersion(p,m,structuredClone(v.decisions),'作者手工编辑');
    }
    function lock(p,path,{label='confirmed'}={}) {
      const v=headVersion(p), parts=fields.partsOf(path);
      if(!['confirmed','excluded'].includes(label)) throw Error('锁定标签无效');
      const decisions=[...structuredClone(v.decisions).filter(d=>fields.idOf(d.path)!==fields.idOf(parts)),{path:parts,label,source:'user',locked:true}];
      return authorVersion(p,v.model,decisions,label==='excluded'?'作者排除字段':'作者锁定字段');
    }
    function accept(p) {
      const c=state(p);
      if(!c.draft.head) throw Error('没有可接受的草稿');
      project.decide(p,c.draft.head,true);c.draft.base=c.draft.head;touch(p);return c.draft.head;
    }
    return {start,note,delegate,confirmAssumption,chooseWorkflow,readiness,summary,approveSummary,continueInterview,plan,report,
      interview,answer,generate,opening,adjust,review,edit,lock,accept};
  }
});
