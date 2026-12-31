/* Design audit for workshop drafts: deterministic checks, one model audit, at most one minimal repair and one
   re-check per cycle. Everything external arrives through the injected services; nothing here reads app globals. */

// One planned request per step. `sent` is what the gateway actually dispatched (its usage ledger), so the budget
// report can be compared with the transport's own counter.
function workshopSpend(p,letter,step,result,extra={}) {
  const sent=Array.isArray(result?.usage)?result.usage.length:0;
  if(p.creation) {p.creation.ledger.push({step,letter,planned:1,sent,status:String(result?.status??'not-sent'),...extra});p.checkpointSeq++;}
  return sent;
}
async function workshopCall(gateway,p,letter,step,task,input,{route,signal}={},extra) {
  let result;
  try { result=await gateway.run({task,route,input,signal}); }
  catch { result={status:'input-rejected',usage:[]}; }
  workshopSpend(p,letter,step,result,extra);
  return result;
}
// A result belongs to the draft it was requested for. If the author edited or switched version meanwhile, the result
// is filed as a side branch (or dropped) and never becomes the working draft.
const workshopMark=p=>({base:p.activeRevision,head:p.creation.draft.head});
const workshopFresh=(p,mark)=>p.activeRevision===mark.base&&p.creation.draft.head===mark.head;
function workshopAdvance(project,p,mark,m,options,onStale='branch') {
  const fresh=workshopFresh(p,mark);
  if(!fresh&&onStale==='reject') return {versionId:null,branch:true,rejected:true};
  const versionId=project.propose(p,mark.base,m,fresh?options:{...options,reason:options.reason+WorkshopRevisionReason.late},'model');
  if(fresh) {p.creation.draft={head:versionId,base:mark.base,lineage:[...p.creation.draft.lineage,versionId]};p.checkpointSeq++;}
  return {versionId,branch:!fresh,rejected:false};
}

// Offsets always refer to the unmodified UTF-16 source, including for surrogate pairs and folded whitespace.
function workshopQuote(source,quote){
  if(!quote.trim())return null;
  const exact=source.indexOf(quote);
  if(exact>=0)return [exact,exact+quote.length];
  function fold(value){
    let text='',offset=0;
    const starts=[],ends=[];
    for(const ch of value){
      const start=offset;offset+=ch.length;
      const unit=ch.normalize('NFKC').replace(/[“”‘’「」『』«»„‟‹›'＂]/gu,'"').replace(/\s/gu,' ').replace(/⋯/gu,'...');
      if(unit===' '&&text.endsWith(' ')){ends[ends.length-1]=offset;continue;}
      text+=unit;
      for(let i=0;i<unit.length;i++){starts.push(start);ends.push(offset);}
    }
    return {text,starts,ends};
  }
  const {text,starts,ends}=fold(source),needle=fold(quote).text;
  const at=text.indexOf(needle);
  if(at>=0)return [starts[at],ends[at+needle.length-1]];
  const trim=s=>s.replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu,'');
  const pieces=trim(needle).split(/\.{3,}/).map(trim).filter(Boolean);
  if(!pieces.length)return null;
  let first,end=0;
  for(const piece of pieces){
    const from=text.indexOf(piece,end);
    if(from<0)return null;
    first??=from;end=from+piece.length;
  }
  return [starts[first],ends[end-1]];
}

function workshopChatMessages(chat,roleId,name){
  if(!chat||chat.plain||chat.archivedAt||!roleId)return [];
  const roster=chat.group?.roster;
  if(roster?!roster.some(r=>r.roleId===roleId):chat.characterId!==roleId)return [];
  return chat.messages.flatMap((m,index)=>{
    if(m.deleted||m.deletedAt||m.undelivered||!['user','assistant'].includes(m.role)||
      typeof m.content!=='string'||!m.content.trim())return [];
    const player=m.role==='user',target=!player&&(!roster||m.speakerId===roleId);
    const speaker=player?'玩家':m.speakerName||roster?.find(r=>r.roleId===m.speakerId)?.name||m.charName||(target?name:'其他成员');
    return [{messageIndex:index+1,speaker,text:m.content,target}];
  });
}

function workshopIntentional(issue,records){
  return records.some(r=>r.path===issue.path&&r.evidence===issue.evidence);
}

const WorkshopAudit=Object.freeze({
  create({model,fields,project,gateway,templates,readback}) {
    const claims=Object.freeze({kind:'design-audit',longRunTested:false,platformTested:false,independentReview:false});
    const alt='cardV2.data.alternate_greetings', notesPath=['workshop','authoring','notes'];
    const plain=[...templates.characterKeys.map(k=>['workshop.character.'+k,'character']),
      ...templates.runtimeKeys.map(k=>['workshop.runtime.'+k,'runtime']),...templates.scenarioKeys.map(k=>['workshop.scenario.'+k,'scenario']),
      ['cardV2.data.description','character'],['cardV2.data.personality','character'],['cardV2.data.mes_example','character'],
      ['cardV2.data.system_prompt','runtime'],['cardV2.data.post_history_instructions','runtime'],['cardV2.data.scenario','scenario'],
      ['od.fields.apd','character'],['od.fields.ed','runtime'],['od.fields.scenario','scenario'],
      ['intro','opening'],['od.fields.intro','opening'],['cardV2.data.first_mes','opening']];
    const hidden=s=>s.match(/<!--[\s\S]*?-->/g)??[];
    const count=(s,part)=>s.split(part).length-1;
    const issue=(ruleId,severity,path,evidence,minimalRepair)=>({ruleId,severity,path,evidence,minimalRepair,source:'static'});

    const bookPath='cardV2.data.character_book',depthPath='cardV2.data.extensions.depth_prompt';
    function book(m){
      const entries=model.get(m,bookPath).value?.entries,rows=[];
      let disabled=0,constant=0,chars=0;
      for(const [index,entry] of (Array.isArray(entries)?entries:[]).entries()){
        if(!entry||entry.enabled===false||entry.disable===true){disabled++;continue;}
        const text=typeof entry.content==='string'?entry.content:'';
        const always=!!entry.constant;
        if(always)constant++;
        const keywords=[entry.keys,entry.secondary_keys].flat().filter(k=>typeof k==='string'&&k.trim());
        chars+=text.length;
        rows.push({path:bookPath+'.entries['+index+'].content',text,owner:'knowledge',readOnly:true,
          trigger:always?'常驻':'按关键词触发',keywords:always?[]:keywords});
      }
      return {rows,disabled,constant,keyword:rows.length-constant,chars};
    }
    // Card-facing text, addressed by a dotted path. List items carry their index.
    function rows(m) {
      const out=[];
      for(const [path,owner] of plain) {
        const cell=model.get(m,path);
        if(cell.present&&typeof cell.value==='string') out.push({path,owner,text:cell.value,parts:fields.partsOf(path)});
      }
      for(const path of [alt,'od.greetings']) {
        const cell=model.get(m,path);
        if(cell.present&&Array.isArray(cell.value)) cell.value.forEach((v,index)=>{
          const text=typeof v==='string'?v:v?.text;
          if(typeof text==='string') out.push({path:path+'['+index+']',owner:'opening',text,parts:fields.partsOf(path),index});
        });
      }
      out.push(...book(m).rows);
      const depth=model.get(m,depthPath).value,prompt=typeof depth==='string'?depth:depth?.prompt;
      if(typeof prompt==='string'&&prompt.trim())out.push({path:depthPath,text:prompt,owner:'runtime',readOnly:true});
      const tracker=model.get(m,'tracker.definition').value;
      if(tracker)out.push({path:'tracker.definition',text:JSON.stringify(tracker),owner:'runtime',readOnly:true});
      return out;
    }
    function write(m,row,text) {
      if(row.readOnly)throw Error('只读材料');
      if(row.index===undefined) return model.edit(m,row.parts,{present:true,value:text});
      const list=model.greetings(m,row.parts), old=list[row.index].value;
      list[row.index]={...list[row.index],value:typeof old==='string'?text:{...old,text}};
      return model.editGreetings(m,row.parts,list);
    }
    // Generation warnings travel with every later version of the same draft until the author regenerates.
    const warningsOf=v=>structuredClone((v?.audit??[]).filter(a=>a.kind==='generation-warning'));
    const notesOf=m=>{const cell=model.get(m,notesPath);return cell.present&&fields.record(cell.value)?cell.value:{};};
    const protectedPaths=decisions=>new Set(decisions.filter(d=>d.locked||d.label==='confirmed'||d.label==='excluded').map(d=>fields.idOf(d.path)));

    /* Deterministic audit. It can show that a draft is malformed; it cannot show that a character is alive. */
    function inspect(m,{base=null,decisions=[],brief=[],probes=[],stage='draft',caps={}}={}) {
      const found=[];
      try { model.validate(m); } catch(error) { return [issue('schema','severe','(model)',String(error?.message??'模型无效'),'修正模型结构后再审计')]; }
      const list=rows(m), notes=notesOf(m), byPath=new Map(list.map(r=>[r.path,r]));
      const has=(...paths)=>paths.some(p=>byPath.get(p)?.text.trim());
      const need=(ok,path,what)=>{if(!ok)found.push(issue('field-missing','severe',path,'缺少'+what,'补上'+what));};
      const name=['name','cardV2.data.name','od.header.name'].some(p=>{const c=model.get(m,p);return c.present&&typeof c.value==='string'&&c.value.trim();});
      need(name,'name','角色名');
      const extraText=list.some(r=>(r.trigger||r.path===depthPath)&&r.text.trim());
      need(extraText||has('workshop.character.core','cardV2.data.description','od.fields.apd'),'workshop.character.core','人物核心');
      if(byPath.has('workshop.character.core')) {
        need(has('workshop.runtime.rules'),'workshop.runtime.rules','运行规则');
        need(has('workshop.scenario.premise','cardV2.data.scenario','od.fields.scenario'),'workshop.scenario.premise','剧情场景');
      }
      if(stage==='opening'&&!extraText) {
        need(has('intro','od.fields.intro'),'intro','简介');
        need(has('cardV2.data.first_mes','od.greetings[0]'),'cardV2.data.first_mes','开场');
      }
      for(const r of list) {
        if(!r.text.trim()&&!r.readOnly&&!(extraText&&r.path.startsWith('cardV2.data.')))
          found.push(issue('empty-section','severe',r.path,'字段存在但没有内容','删除空字段或写入内容'));
        if(r.text.length>(caps.maxTextLength??Infinity)) found.push(issue('length','severe',r.path,'长度 '+r.text.length,'精简到目标限额以内'));
        if(fields.sourceHasCredentials(r.text)) found.push(issue('private-data','severe',r.path,'文字中有凭据样式的内容','移除后再继续'));
        for(const token of r.text.match(/{{[^{}]+}}/g)??[]) {
          const key=token.slice(2,-2).trim();
          if(!/^(user|char)$/i.test(key)&&!(notes.state?.fields??[]).some(f=>f.key===key))
            found.push(issue('reference','minor',r.path,token,'改成已定义的状态字段，或去掉这个占位符'));
        }
      }
      const intro=byPath.get('intro')??byPath.get('od.fields.intro');
      if(intro&&intro.text.length>(caps.intro??2000)) found.push(issue('length','minor',intro.path,'简介 '+intro.text.length+' 字符','压到 2000 字符以内'));
      // Hidden blocks are carried as opaque strings.
      if(base) for(const old of rows(base)) for(const block of new Set(hidden(old.text))) {
        const now=byPath.get(old.path);
        if(now&&count(now.text,block)<count(old.text,block)) found.push(issue('hidden-block','severe',old.path,block.slice(0,80),'恢复原样的隐藏块'));
      }
      // Modules and state: every installed mechanism answers the admission test; every state field has one owner.
      const modules=Array.isArray(notes.modules)?notes.modules:[], state=Array.isArray(notes.state?.fields)?notes.state.fields:[];
      for(const mod of modules) if(![mod.solves,mod.readsWrites,mod.breaksIfRemoved].every(v=>typeof v==='string'&&v.trim()))
        found.push(issue('module-admission','severe','(modules).'+mod.id,'模块没有答全准入三问','答全三问，或移除这个模块'));
      const mechanisms=modules.filter(mod=>templates.moduleKinds[mod.kind]==='mechanism');
      if(notes.tier&&notes.tier!=='light'&&!mechanisms.length)
        found.push(issue('tier-unjustified','minor','(modules)','量级为 '+notes.tier+'，但没有任何已准入的机制模块','改回 light，或说明需要的机制'));
      if(state.length&&!modules.some(mod=>mod.kind==='state'))
        found.push(issue('module-admission','severe','(state)','有状态字段，但没有准入的状态模块','移除状态字段，或由作者确认状态需求'));
      const tracker=model.get(m,'tracker.definition'), tracked=new Set((tracker.present&&Array.isArray(tracker.value?.fields)?tracker.value.fields:[]).map(f=>f?.key));
      const keys=new Set();
      for(const f of state) {
        const at='(state).'+f.key;
        if(keys.has(f.key)) found.push(issue('state-owner','severe',at,'字段重复定义','每个状态只保留一个定义和一个维护方'));
        keys.add(f.key);
        if(!templates.stateFieldOK(f)) {found.push(issue('state-owner','severe',at,'缺少初值、证据、重置或维护方','补全字段定义'));continue;}
        if(f.owner==='external'&&!tracked.has(f.key)) found.push(issue('state-owner','severe',at,'标为外部维护，但外部定义里没有这个字段','补上外部定义，或改为内部维护'));
        if(f.owner==='internal'&&tracked.has(f.key)) found.push(issue('state-owner','severe',at,'同一字段内部和外部各有一份','只保留一个维护方'));
      }
      for(const f of tracker.present&&Array.isArray(tracker.value?.fields)?tracker.value.fields:[])
        if(f?.derived?.from&&!tracked.has(f.derived.from)) found.push(issue('reference','severe','tracker.definition.'+f.key,'计算来源 '+f.derived.from+' 不存在','改成已定义的字段'));
      // Author-side material stays out of the card: admission answers, the 06 memo and probe rehearsal.
      const authorOnly=[notes.memo,...modules.flatMap(mod=>[mod.solves,mod.readsWrites,mod.breaksIfRemoved]),
        ...probes.flatMap(p=>[...Object.values(p.trace??{}),p.finding])].filter(v=>typeof v==='string'&&v.trim().length>=12);
      for(const r of list) for(const text of authorOnly) if(r.text.includes(text.trim()))
        found.push(issue('author-leak','severe',r.path,text.trim().slice(0,80),'把作者笔记或探针排练内容移出卡文'));
      // Decisions. Locked and excluded facts are checked with the author's own literal anchors, when given.
      const all=list.map(r=>r.text).join('\n');
      for(const d of decisions) {
        if(d.label!=='assumed'&&/^model/i.test(d.source)) found.push(issue('assumption-promoted','severe',d.path.join('.'),'模型来源的决定被标为 '+d.label,'改回 assumed，等作者确认'));
        if(base&&(d.locked||d.label==='confirmed'||d.label==='excluded')&&fields.stable(model.get(base,d.path))!==fields.stable(model.get(m,d.path)))
          found.push(issue('decision-locked','severe',d.path.join('.'),'作者决定的字段被改动','恢复作者决定的内容'));
      }
      for(const b of brief) for(const anchor of b.match??[]) {
        if(b.label==='excluded'&&all.includes(anchor)) found.push(issue('excluded-present','severe','(brief).'+b.id,anchor,'删掉作者排除的内容'));
        if(b.label==='confirmed'&&b.locked&&list.length&&!all.includes(anchor)) found.push(issue('locked-missing','severe','(brief).'+b.id,anchor,'恢复作者锁定的内容'));
      }
      if(typeof readback==='function') {
        let result;
        try { result=readback(m); } catch(error) { result={ok:false,problems:[{path:'(export)',message:String(error?.message??'导出回读失败')}]}; }
        for(const problem of result?.ok?[]:(result?.problems??[{path:'(export)',message:'导出回读失败'}]))
          found.push(issue('export-readback','severe',String(problem.path),String(problem.message),'修正后重新预览导出'));
      }
      return found;
    }

    const context=(v,list)=>({modules:notesOf(v.model).modules??[],hasOpening:list.some(r=>r.owner==='opening'),
      hasScenario:list.some(r=>r.owner==='scenario'),hasDecisions:v.decisions.length>0});
    const lean=list=>list.map(({path,text})=>({path,text}));
    // Keep only issues that name a sent check, a sent field, and quote that field (or declare what is missing).
    function accept(raw,list,ruleIds,messages,invalid=[]) {
      const kept=[],discarded=[],seen=new Set();
      const bad=new Map(invalid.map(d=>[d.index,d]));
      for(let index=0,valid=0;index<raw.length+bad.size;index++) {
        if(bad.has(index)){discarded.push(bad.get(index));continue;}
        const i=raw[valid++],row=list.find(r=>r.path===i.path);
        const {quote,...issue}=i;
        const message=messages?.find(m=>m.target&&m.messageIndex===i.messageIndex);
        const span=message&&workshopQuote(message.text,quote);
        const evidence=row&&!i.missing&&workshopQuote(row.text,i.evidence);
        if(evidence)issue.evidence=row.text.slice(...evidence);
        const key=fields.stable([i.ruleId,i.path,issue.evidence,i.messageIndex,span]);
        const reason=!ruleIds.includes(i.ruleId)&&!(messages&&i.ruleId==='dialogue')?'unknown-rule':
          (!messages||i.cause==='card')&&!row?'unknown-path':seen.has(key)?'duplicate':
          messages&&!span||row&&!i.missing&&!evidence?'evidence-not-found':null;
        if(reason)discarded.push({index,reason,item:i});
        else {seen.add(key);kept.push({...issue,...(span?{span}:{}),source:'model'});}
      }
      return {kept,discarded};
    }
    function decisionsFor(p,v) {
      const brief=p.creation?.brief??[], pick=label=>brief.filter(b=>b.label===label).map(b=>({slot:b.slot,text:b.text}));
      return {confirmed:pick('confirmed'),delegated:pick('delegated'),assumed:pick('assumed'),excluded:pick('excluded'),
        lockedFields:[...protectedPaths(v.decisions)].map(id=>JSON.parse(id).join('.'))};
    }
    async function probe(p,v,list,options,calls,extra) {
      const selected=templates.selectProbes(context(v,list),options.probeCount??3);
      const result=await workshopCall(gateway,p,'P','probe',templates.taskIds.probe,{language:p.creation.language,fields:lean(list),probes:selected},options,extra);
      calls.P+=result.usage.length;
      if(result.status!=='done') return [];
      const known=new Set(selected.map(s=>s.id));
      return result.value.probes.filter(x=>known.has(x.id));
    }
    function inputFor(p,v,list,probes,{messages,intentional=[]}={}) {
      const checks=messages?templates.selectChatChecks():templates.selectChecks({...context(v,list),hasDecisions:v.decisions.length>0||(p.creation?.brief.length??0)>0});
      const fields=list.map(({path,text,trigger,keywords,readOnly})=>({path,text,...(trigger?{trigger,keywords}:{}),...(readOnly?{readOnly}:{})}));
      const input={language:p.creation.language,roleMode:p.creation.roleMode,tier:p.creation.tier,fields,checks,
        decisions:decisionsFor(p,v),findings:probes.map(x=>({id:x.id,finding:x.finding}))};
      if(intentional.length)input.intentional=intentional;
      if(messages)input.messages=messages;
      return input;
    }
    async function semantic(p,v,list,probes,options,calls,extra) {
      const input=inputFor(p,v,list,probes,options),selected=input.checks;
      const task=options.messages?templates.taskIds.chatAudit:templates.taskIds.audit;
      const result=await workshopCall(gateway,p,'A','audit',task,input,options,extra);
      calls.A+=result.usage.length;
      return {result,selected,...(result.status==='done'?accept(result.value.issues,list,selected.map(s=>s.ruleId),options.messages,result.discarded):{kept:[],discarded:[]})};
    }
    // Apply minimal patches. A patch that rewrites a field, touches an author decision, drops a hidden block
    // or brings back excluded content is refused; the issue then simply stays open.
    function patch(m,patches,targets,decisions,brief) {
      const locked=protectedPaths(decisions), applied=[], refused=[];
      const anchors=label=>brief.filter(b=>label==='excluded'?b.label==='excluded':b.label==='confirmed'&&b.locked).flatMap(b=>b.match??[]);
      let next=m;
      for(const change of patches) {
        const target=targets[change.issue], row=rows(next).find(r=>r.path===change.path);
        const refuse=reason=>refused.push({issue:change.issue,path:change.path,reason});
        if(!target||target.path!==change.path||!row) {refuse('not-the-issue-field');continue;}
        if(row.readOnly){refuse('read-only');continue;}
        if(locked.has(fields.idOf(row.parts))) {refuse('author-decision');continue;}
        let text;
        if(change.op==='append') text=row.text+(row.text&&!/\n$/.test(row.text)?'\n\n':'')+change.text;
        else {
          if(count(row.text,change.find)!==1) {refuse('find-not-unique');continue;}
          if(change.find.length>Math.max(120,row.text.length*0.6)) {refuse('rewrite');continue;}
          text=row.text.replace(change.find,()=>change.text);
        }
        if([...new Set(hidden(row.text))].some(block=>count(text,block)<count(row.text,block))) {refuse('hidden-block');continue;}
        if(anchors('locked').some(a=>row.text.includes(a)&&!text.includes(a))) {refuse('locked-content');continue;}
        if(anchors('excluded').some(a=>text.includes(a)&&!row.text.includes(a))) {refuse('excluded-content');continue;}
        try { next=write(next,row,text);applied.push({issue:change.issue,path:change.path,op:change.op}); }
        catch { refuse('invalid-edit'); }
      }
      return {model:next,applied,refused};
    }

    /* One cycle: static → (probes) → audit → at most one repair → one re-check. A draft that still has severe
       issues stays as it is with its issues attached; nothing further is sent until the author starts a new cycle. */
    async function run(p,versionId,options={}) {
      const c=p.creation, v=p.versions.find(x=>x.id===versionId);
      if(!c||!v) throw Error('需要已建立创作状态的工程和草稿版本');
      const {userInitiated=false,autoRepair=true,probeBatches=0,onStale='branch',caps}=options;
      const calls={P:0,A:0,R:0,V:0}, state=c.auditState;
      const done=(status,more={})=>({status,versionId,calls,claims,branch:false,...more});
      if((state.blocked||v.audit.some(a=>a.kind==='cycle'))&&!userInitiated)
        return done('stopped',{issues:v.audit.findLast(a=>a.kind==='cycle')?.issues??[]});
      if(!Number.isSafeInteger(probeBatches)||probeBatches<0||probeBatches>2) throw Error('探针批次只能是 0 到 2');
      const mark=workshopMark(p), base=p.versions.find(x=>x.id===v.parentRevision)?.model??null;
      const extra=state.cycle>0?{cycle:state.cycle+1,extra:true}:{cycle:1};
      const stage=model.get(v.model,'cardV2.data.first_mes').present||model.get(v.model,'intro').present?'opening':'draft';
      // A local adjustment is audited on the fields it touched.
      const list=rows(v.model).filter(r=>!Array.isArray(options.paths)||options.paths.includes(r.path));
      let staticIssues=inspect(v.model,{base,decisions:v.decisions,brief:c.brief,probes:v.audit.filter(a=>a.kind==='probe').flatMap(a=>a.probes),stage,caps});
      state.cycle++;state.blocked=false;state.status='running';p.checkpointSeq++;
      const file=(target,record)=>{target.audit.push({kind:'cycle',cycle:state.cycle,claims:{...claims},...record});p.checkpointSeq++;};
      if(staticIssues.some(i=>i.ruleId==='schema')||!list.length) {
        state.blocked=true;state.status='blocked';file(v,{status:'blocked',issues:staticIssues});
        return done('blocked',{issues:staticIssues});
      }
      const probes=[];
      for(let i=0;i<probeBatches;i++) {
        const batch=await probe(p,v,list,options,calls,extra);
        if(batch.length) {probes.push(...batch);v.audit.push({kind:'probe',cycle:state.cycle,probes:batch});p.checkpointSeq++;}
      }
      if(probes.length) staticIssues=inspect(v.model,{base,decisions:v.decisions,brief:c.brief,probes,stage,caps});
      state.audits++;
      const first=await semantic(p,v,list,probes,options,calls,extra);
      if(first.result.status!=='done') {
        state.status='audit-incomplete';file(v,{status:'audit-incomplete',reason:first.result.status,issues:staticIssues});
        return done(first.result.status==='cancelled'?'cancelled':'audit-incomplete',{reason:first.result.status,issues:staticIssues});
      }
      const issues=options.messages?first.kept:[...staticIssues,...first.kept], severe=issues.filter(i=>i.severity==='severe');
      if(!severe.length) {
        state.status='design-audit-passed';file(v,{status:'design-audit-passed',issues,discarded:first.discarded.length});
        return done('design-audit-passed',{issues,discarded:first.discarded});
      }
      const block=(target,id,remaining,more={})=>{
        state.blocked=true;state.status='blocked';file(target,{status:'blocked',issues:remaining,...more});
        return done('blocked',{versionId:id,issues:remaining,discarded:first.discarded,...more});
      };
      const textPaths=new Set(list.filter(r=>!r.readOnly).map(r=>r.path)), targets=severe.filter(i=>textPaths.has(i.path));
      if(!autoRepair||!targets.length) return block(v,versionId,issues);
      if(!workshopFresh(p,mark)) {file(v,{status:'superseded',issues});return done('superseded',{issues});}
      state.repairs++;
      const repair=await workshopCall(gateway,p,'R','repair',templates.taskIds.repair,{language:c.language,
        issues:targets.map((i,index)=>({index,ruleId:i.ruleId,path:i.path,evidence:i.evidence,minimalRepair:i.minimalRepair})),
        fields:lean(list.filter(r=>targets.some(i=>i.path===r.path))),decisions:decisionsFor(p,v)},options,extra);
      calls.R+=repair.usage.length;
      if(repair.status!=='done') return block(v,versionId,issues,{reason:'repair-'+repair.status});
      const fixed=patch(v.model,repair.value.patches,targets,v.decisions,c.brief);
      if(!fixed.applied.length) return block(v,versionId,issues,{refused:fixed.refused});
      const after=rows(fixed.model);
      const afterStatic=inspect(fixed.model,{base,decisions:v.decisions,brief:c.brief,probes,stage,caps});
      const record={kind:'cycle',cycle:state.cycle,claims:{...claims},status:'repaired-unverified',issues,applied:fixed.applied,refused:fixed.refused};
      const moved=workshopAdvance(project,p,mark,fixed.model,{decisions:structuredClone(v.decisions),reason:WorkshopRevisionReason.audit,
        capabilityId:String(options.route??'local'),templateVersion:templates.templateVersion,audit:[...warningsOf(v),record]},onStale);
      if(moved.branch) {
        // The author moved on while the repair was in flight: no re-check is spent on a side branch.
        state.status='superseded';
        return done('side-branch',{versionId:moved.versionId,branch:true,rejected:moved.rejected,issues});
      }
      const candidate=p.versions.find(x=>x.id===moved.versionId);
      state.verifies++;
      const touched=new Set(fixed.applied.map(a=>a.path));
      const check=await workshopCall(gateway,p,'V','recheck',templates.taskIds.recheck,{language:c.language,
        issues:targets.map((i,index)=>({index,ruleId:i.ruleId,path:i.path,evidence:i.evidence,minimalRepair:i.minimalRepair})),
        fields:lean(after.filter(r=>touched.has(r.path)||targets.some(i=>i.path===r.path))),oppositeDirection:true},options,extra);
      calls.V+=check.usage.length;
      candidate.audit.pop();
      if(check.status!=='done') return block(candidate,moved.versionId,[...afterStatic,...targets],{reason:'recheck-'+check.status,applied:fixed.applied,refused:fixed.refused});
      const resolved=new Set(check.value.results.filter(r=>r.resolved&&fixed.applied.some(a=>a.issue===r.issue)).map(r=>r.issue));
      const regressions=accept(check.value.regressions,after,templates.checkIds).kept;
      const open=targets.filter((t,index)=>t.source!=='static'&&!resolved.has(index));
      const remaining=[...afterStatic,...severe.filter(i=>!targets.includes(i)&&i.source!=='static'),...open,...regressions,
        ...issues.filter(i=>i.severity!=='severe'&&i.source!=='static')];
      const more={applied:fixed.applied,refused:fixed.refused,resolved:targets.filter((_,index)=>resolved.has(index))};
      if(remaining.some(i=>i.severity==='severe')) return block(candidate,moved.versionId,remaining,more);
      state.status='design-audit-passed';file(candidate,{status:'design-audit-passed',issues:remaining,...more});
      return done('design-audit-passed',{versionId:moved.versionId,issues:remaining,discarded:first.discarded,...more});
    }
    return {inspect,run,rows,book,inputFor,accept,write,patch,claims,notesOf,protectedPaths,warningsOf};
  }
});

// Re-run after any W3 repair. Every card-facing statement must still belong to its
// original layer, including the neutral runtime rules and explicitly chosen RP start.
function workshopEvidenceAudit(audit,m,layout,timeline,directory) {
  const issues=[],index=new Map(directory.map(r=>[r.id,r]));
  const issue=(ruleId,path,evidence)=>issues.push({ruleId,path,evidence,severity:'severe',source:'static',
    minimalRepair:'请对照原话和作者决议重新选择，不增补事实'});
  const seen=new Set(),byPath=new Map(audit.rows(m).map(row=>[row.path,row.text]));
  for(const [path,items] of Object.entries(layout)){
    const text=byPath.get(path);
    if(typeof text!=='string'||JSON.stringify(text.split('\n\n').sort())!==JSON.stringify(items.map(r=>r.text).sort()))
      issue('unverified-statement',path,'存在未核对的新增、改写或遗漏');
    byPath.delete(path);
    for(const item of items)if(item.id){
      const row=timeline.find(c=>c.id===item.id);
      if(!row?.selected||row.text!==item.text||seen.has(item.id)||!row.verified||!row.support.length||
        row.support.some(id=>!index.get(id)?.eligible||index.get(id).kind!==row.kind))
        issue('unsupported',path,item.id);
      else if(path.startsWith('workshop.character.')?!['trait','appearance'].includes(row.kind):
        !path.startsWith('workshop.scenario.')||row.scope!=='story')issue('layer',path,item.id);
      seen.add(item.id);
    }
  }
  for(const path of byPath.keys())issue('unverified-field',path,'不在证据目录内的字段');
  for(const row of timeline)if(row.selected&&(!row.verified||!row.support.length||
    row.support.some(id=>!index.get(id)?.eligible)||row.kind==='trait'&&!seen.has(row.id)))
    issue('unsupported',row.dimension,row.id);
  return issues;
}
