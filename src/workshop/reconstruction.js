// W4 permission and W5 evidence remain the sole route from a file to a reconstruction.
const WorkshopReconstruction=Object.freeze({
  create({services,fields,model,project,jobs,templates,exporter,readback}){
    const hash=v=>services.hash(fields.stable(v)),drift=WorkshopDrift;
    const table=workshopReconstructionTemplates(templates);
    const audit=WorkshopAudit.create({fields,model,project,templates,readback});
    const owners=new WeakMap();
    // The import bridge only gets material from a live, accepted W6 reconstruction.
    let companion;
    function memory(){
      return companion??=WorkshopCompanionSeed.create(p=>{
        const owner=owners.get(p);
        if(!owner?.materials)throw Error('请先打开陪伴重建工程并核对原件');
        return owner.materials();
      });
    }
    // Compile returns SCB slots containing IDs, never free-form assertions.
    function arrange(v,rows){
      if(fields.stable(v.parts)!==fields.stable(templates.parts)||v.tier!=='light'||v.modules.length||v.assumptions.length||
         v.name||v.outline||v.state||!v.character?.core||!v.scenario?.premise||v.runtime?.rules!=='standard'||
         Object.keys(v.runtime).length!==1)throw Error('编译结构无效');
      const remaining=new Map(rows.map(r=>[r.id,r]));
      const layout={'workshop.runtime.rules':['agency','knowledge','evidence'].map(k=>({text:templates.ruleText(k)}))};
      for(const area of ['character','scenario'])for(const [key,value] of Object.entries(v[area])){
        const path='workshop.'+area+'.'+key;
        if(area==='scenario'&&key==='premise'&&value==='neutral'){
          layout[path]=[{text:'{{char}} 与 {{user}} 开始交谈，具体处境由本次对话确定。'}];continue;
        }
        layout[path]=value.trim().split(/\s+/).map(id=>{
          const row=remaining.get(id);
          if(!row||(area==='character'?row.kind!==(key==='appearance'?'appearance':'trait'):
            row.scope!=='story'||['trait','appearance'].includes(row.kind)))throw Error('编译层或编号无效');
          remaining.delete(id);return {id,text:row.text};
        });
      }
      if(remaining.size)throw Error('编译遗漏结论');
      return layout;
    }
    function prepare(p,session,preview,token,options={}){
      const {roleMode:mode,fingerprint,sourceHash}=preview;
      const job='rebuild',ledger=hash([p.projectId,job]),group=hash([p.projectId,'w6']);
      const prefix=group+'/',node=step=>p.nodes.find(n=>n.nodeId===prefix+step);
      const resume=options.resume===true;
      const saved=resume?node('choices')?.output:null;
      const {name=saved?.name,language=saved?.language??'zh',seed,continueStory=saved?.continueStory??false}=options;
      if(!['rp','companion'].includes(mode)||typeof continueStory!=='boolean'||mode!=='rp'&&continueStory)throw Error('重建仅支持 RP 和陪伴');
      if(!name?.trim()||fields.sourceHasCredentials(name))throw Error('请填写新角色名');
      const seeds=seed===undefined&&saved?saved.seeds:seed?audit.rows(model.validate(seed))
        .filter(r=>r.owner==='character'||r.owner==='scenario').map(({path,text},i)=>({id:'s'+(i+1),path,text})):[];
      if(fields.sourceHasCredentials(JSON.stringify([seeds,language])))throw Error('材料含凭据');
      const summary={route:'aux',capabilityId:'economy',...options.summary};
      const strong={route:'main',capabilityId:'reasoning',context:8192,margin:512,output:2048,...options.strong};
      const budget=createWorkshopChunking(services.strongTokenizer??services,{...strong,body:strong.context});
      const capability=hash([strong.route,strong.capabilityId]);
      const handle=jobs.prepare(p,session,preview,token,{...summary,job,leafTemplate:table.leaf,resume});
      const messages=preview.messages.filter(r=>!r.excluded).map(({locator,visibleProjection,role,targetRole,time})=>
        ({locator,visibleProjection,role,targetRole,time}));
      const positions=drift.chronology(messages,services.countText);
      const lookup=new Map(messages.map((m,i)=>[m.locator,i]));
      let state='ready',reason=null,stage='summary',controller=null,directory=[],timeline=[],history=[],versionId=null;
      let verifiedRoot=null,analysisHash=null;
      const owner={};owners.set(p,owner);
      const active=()=>p.versions.find(v=>v.id===p.activeRevision);
      const choices={name,language,seeds,continueStory,fingerprint};
      const acceptedRules=model.get(active().model,'workshop.reconstruction.rules').value;
      if(resume&&acceptedRules?.fingerprint===fingerprint&&acceptedRules.choicesHash===hash(choices)&&
        hash(acceptedRules.decisions)===node('decisions')?.inputHash)versionId=p.activeRevision;
      const calls=()=> (p.jobCalls??[]).filter(r=>r.job===ledger);
      const resolved=()=>drift.resolve(timeline,history);
      const stop=why=>{throw Object.assign(Error(why),{pause:why});};
      function check(){
        if(controller?.signal.aborted||owners.get(p)!==owner)stop('cancelled');
        if(project.status(p).paused)stop('storage');
      }
      function plan(q=0){
        const {leaves,context,outputReserve,safetyMargin}=handle.status();
        let merges=0;
        // W5 carries a single trailing child to the next level without sending a merge.
        for(let n=leaves;n>1;n=Math.ceil(n/8))merges+=Math.floor(n/8)+(n%8>1?1:0);
        const summaries=leaves+merges,final=5+q;
        return {leaves,merges,final,requests:[summaries+final,summaries+final+2],
          inputTokens:[messages.reduce((n,r)=>n+services.countText(r.visibleProjection),0),
            summaries*(context-outputReserve-safetyMargin)+(final+2)*(budget.context-budget.output-budget.margin)],
          outputTokens:[0,summaries*outputReserve+(final+2)*budget.output],
          defaults:drift.defaults,routes:{summary:summary.capabilityId,final:strong.capabilityId},
          note:'按每组八份估算，含一次可选修复和复核。小窗口增组、失败重试与作者改稿另计。确认后正文分块发往所选接口。'};
      }
      function status(){
        const w5=handle.status(),rows=calls(),sum=k=>rows.reduce((n,r)=>n+(r[k]??0),0);
        const done=p.nodes.filter(n=>n.jobId===group&&n.status==='done'&&n.usage.length).length;
        return {...w5,state,stage,reason,versionId,summaryDone:w5.done,done:w5.done+done,
          planned:w5.planned+Math.max(5,done),promptTokens:sum('prompt'),completionTokens:sum('completion'),
          decisions:history.length,defaults:drift.defaults,strongContext:budget.context,strongOutput:budget.output};
      }
      async function checkpoint(files){
        if(!files?.write)return;
        try{await project.save(p,files);}catch(error){stop(error.code??'checkpoint-capacity');}
      }
      async function catalogue(){
        const idx=handle.evidence(),result=[];
        for(const [claimId,claim] of idx.claims){
          check();
          try{
            const refs=await handle.reviewOriginal(claimId,8);
            if(!refs.length||refs.length!==claim.ids.size)throw Error('引用数量不符');
            for(const ref of refs){
              const index=lookup.get(ref.locator),message=messages[index];
              if(message.visibleProjection.slice(ref.visibleStart,ref.visibleEnd)!==ref.quote)throw Error('引文与预览不符');
              const item=drift.observation(claim,ref,message,index,positions[index],mode);
              result.push({...item,id:'e'+(result.length+1),claimId,span:ref.id});
            }
          }catch{
            for(const n of p.nodes)if(n.jobId===ledger&&n.output?.claims.some(c=>c.claimId===claimId))project.invalidate(p,n.nodeId);
            stop('repair-leaf');
          }
        }
        return result;
      }
      async function evidence(id){
        const c=resolved().find(r=>r.id===id);
        if(!c)throw Error('未知结论');
        async function read(ids){
          const out=[];
          for(const key of ids){
            const r=directory.find(item=>item.id===key);
            const ref=(await handle.reviewOriginal(r.claimId,8)).find(v=>v.id===r.span);
            if(!ref)throw Error('请重新核对原件');
            out.push({...r,ref});
          }
          return out;
        }
        return {support:await read(c.support),counter:await read(c.counter),before:await read(c.before)};
      }
      // Only W1 nodes and jobCalls are persisted. W5 accounts for both tiers under the same ledger.
      function record(step,value,deps){
        const id=prefix+step;
        if(node(step))project.discard(p,[id]);
        const ticket=project.begin(p,group,services.id(),id,hash(value),deps,{sourceHash});
        function matches(v){return hash(v)===ticket.inputHash;}
        if(!project.commit(p,ticket,value,[],matches))stop('input-edited');
      }
      function update(next){
        if(controller||!timeline.length||owners.get(p)!==owner||node('drift')?.status!=='done')throw Error('请在时间线就绪后操作');
        check();
        const rows=drift.resolve(timeline,next);
        for(const row of rows)if(row.originalText)drift.validateDates(row.text,directory.filter(r=>row.support.includes(r.id)));
        record('decisions',next,[prefix+'drift']);
        history=next;versionId=null;state='ready';reason=null;stage='compile';
        return structuredClone(rows);
      }
      function decide(id,action,text){
        if(action==='edit'&&fields.sourceHasCredentials(text))throw Error('材料含凭据');
        return update([...history,{id,action,...(action==='edit'?{text}:{})}]);
      }
      function rollback(count){
        if(!Number.isInteger(count)||count<0||count>=history.length)throw Error('无效的决议版本');
        return update(history.slice(0,count));
      }
      function restore(id){
        const v=p.versions.find(item=>item.id===id);
        const rules=v&&model.get(v.model,'workshop.reconstruction.rules').value;
        if(!analysisHash||rules?.analysisHash!==analysisHash)throw Error('版本的来源或提炼依据不同');
        return update(structuredClone(rules.decisions));
      }
      function cancel(){
        controller?.abort();handle.cancel();
      }
      function invalidate(){
        cancel();handle.invalidate();if(owners.get(p)===owner)owners.delete(p);
      }

      async function runStages(settings={},months){
        if(controller||owners.get(p)!==owner)throw Error('任务已替换或仍在运行');
        const {until='audit',maxCalls=Infinity,maxCost=Infinity,costPerCall=null,files=services.files}=settings;
        if(!['summary','persona','relationship','drift','compile','audit'].includes(until))throw Error('步骤无效');
        const base=p.activeRevision,runId=services.id();
        controller=new AbortController();
        const {signal}=controller;
        state='running';reason=null;stage='summary';
        const fresh=()=>{check();if(p.activeRevision!==base)stop('input-edited');};
        const finish=()=>{state='done';return status();};
        // Each physical call reserves before dispatch. Invalid references retire only this task.
        async function request(step,task,input,deps,verify,repair=false){
          fresh();stage=step;
          const spec={...(task==='workshop.month'?WorkshopCompanionSeed.monthTask:table.tasks[task]),maxTokens:budget.output};
          const inputHash=hash([fingerprint,table.version,spec.instruction,input]);
          const old=node(step);
          function valid(value){
            try{return spec.validateOutput(value)===true&&!fields.sourceHasCredentials(JSON.stringify(value))&&verify(value)===true;}
            catch{return false;}
          }
          if(old?.status==='done'&&old.inputHash===inputHash&&valid(old.output))return structuredClone(old.output);
          if(new TextEncoder().encode(spec.instruction+JSON.stringify(input)).length>spec.inputBytes)stop('replan-window');
          if(old)project.discard(p,[old.nodeId]);
          const ticket=project.begin(p,group,runId,prefix+step,inputHash,deps,{sourceHash,capabilityId:capability,templateHash:hash(spec.instruction)});
          let charge;
          const gateway=createWorkshopGateway({...services,tasks:{[task]:spec},beforeWorkshopSend:({messages:wire})=>{
            if(!budget.fits(wire))return 'replan-window';
            const rows=calls();
            if(rows.length>=maxCalls)return 'call-limit';
            if(maxCost!==Infinity&&rows.reduce((n,r)=>n+(r.cost??r.reservedCost??Infinity),0)+costPerCall>maxCost)return 'cost-limit';
            charge={job:ledger,input:inputHash,capability,estimated:budget.measure(wire),state:'sent',
              prompt:null,completion:null,cost:null,reservedCost:costPerCall};
            p.jobCalls.push(charge);p.checkpointSeq++;
          }},fields);
          try{
            for(let attempt=0;;attempt++){
              charge=null;
              let abort;
              const cancelled=new Promise(resolve=>{
                abort=()=>resolve({status:'cancelled'});signal.addEventListener('abort',abort,{once:true});
              });
              let result;
              const material=attempt?{...input,repair:'上次结构或证据无效。只用目录中匹配的编号，逐条核对归属和原话后重做这一步。'}:input;
              try{result=await Promise.race([gateway.run({task,route:strong.route,input:material,signal}),cancelled]);}
              finally{signal.removeEventListener('abort',abort);}
              const fault=result.status==='done'&&!valid(result.value)?'invalid-output':result.status;
              if(charge){
                const u=result.usage?.at(-1);
                charge.prompt=u?.prompt_tokens??null;charge.completion=u?.completion_tokens??null;charge.cost=u?.cost??null;
                charge.state=['done','refused'].includes(fault)?fault:['cancelled','request-failed'].includes(fault)?'unknown':'failed';
                p.checkpointSeq++;
              }
              fresh();
              if(fault==='done'){
                if(!project.commit(p,ticket,result.value,[charge],valid))stop('input-edited');
                await checkpoint(files);fresh();return result.value;
              }
              if(!repair||attempt||!['invalid-json','invalid-output'].includes(fault))stop(fault);
            }
          }finally{
            if(node(step)?.status==='running'&&node(step).runId===runId)project.invalidate(p,prefix+step);
          }
        }
        try{
          check();
          session.dispatch(token,()=>true);
          if(months){
            for(const input of months){
              const step='month/'+input.month;
              await request(step,'workshop.month',input,[prefix+'decisions'],v=>WorkshopCompanionSeed.monthValid(input,v));
            }
            return finish();
          }
          if(node('choices')?.outputHash!==hash(choices))record('choices',choices,[]);
          const summaryStatus=await handle.run(settings);
          if(summaryStatus.state!=='done')stop(summaryStatus.reason??summaryStatus.state);
          fresh();
          if(until==='summary')return finish();
          const root=p.nodes.find(n=>n.nodeId===summaryStatus.rootId);
          if(verifiedRoot!==root.verifiedHash){
            directory=await catalogue();fresh();verifiedRoot=root.verifiedHash;
          }
          const usable=directory.filter(r=>r.eligible);
          const lean=rows=>rows.map(({id,kind,role,quote,stage,order,signal,context,scene,scope})=>
            ({id,kind,role,quote,stage,order,signal,context,scene,scope}));
          const common={language,roleMode:mode};
          async function extract(step,kinds){
            const list=usable.filter(r=>kinds.includes(r.kind)),prefixId=step[0];
            const derive=v=>drift.derive(v.conclusions,list,prefixId);
            const value=await request(step,'workshop.'+step,{...common,directory:lean(list)},[summaryStatus.rootId],v=>!!derive(v),true);
            return derive(value);
          }
          const persona=await extract('persona',['trait','appearance','world']);
          if(until==='persona')return finish();
          const relations=await extract('relationship',['bond','agreement','event']);
          if(until==='relationship')return finish();
          const claims=[...persona,...relations];
          const compare=v=>drift.compare(v.timeline,claims,usable,seeds);
          const changes=await request('drift','workshop.drift',{...common,directory:lean(usable),claims,seeds},
            [prefix+'persona',prefix+'relationship'],v=>!!compare(v),true);
          timeline=compare(changes);
          analysisHash=hash([fingerprint,timeline,directory.map(r=>[r.claimId,r.span])]);
          if(!node('decisions')?.output)record('decisions',[],[prefix+'drift']);
          history=structuredClone(node('decisions').output);
          const rows=resolved(),selected=rows.filter(c=>c.selected);
          if(until==='drift'){await checkpoint(files);return finish();}
          if(versionId===base&&acceptedRules?.analysisHash===analysisHash){
            stage='audit';return finish();
          }
          const cardRows=selected.filter(c=>['trait','appearance'].includes(c.kind)||continueStory);
          if(!cardRows.some(c=>c.kind==='trait'))stop('insufficient-persona');
          const brief=cardRows.map(({id,kind,text,locked})=>({id,kind,text,locked}));
          const proof=rows.map(({id,dimension,kind,text,selected,action,locked,support,counter,before,classification})=>
            ({id,dimension,kind,text,selected,action,locked,classification,support,counter,before}));
          const cited=new Set(rows.flatMap(r=>[...r.support,...r.counter,...r.before]));
          const evidenceRows=lean(usable.filter(r=>cited.has(r.id)));
          const stamp=hash([base,node('decisions').verifiedHash,choices,proof,analysisHash]);
          const prior=p.versions.findLast(v=>v.parentRevision===base&&v.state==='candidate'&&
            v.audit.some(a=>a.kind==='evidence'&&a.stamp===stamp));
          if(prior){
            stage='compile';
            versionId=prior.id;
            const cycle=prior.audit.findLast(a=>a.kind==='cycle');
            if(cycle)stage='audit';
            if(cycle?.status==='blocked')stop('audit-blocked');
            if(cycle?.status==='design-audit-passed'||until==='compile')return finish();
          }
          // W3 works on an isolated blank draft. Its control state and delegated slots never become
          // author decisions in the real project. No original card, history or companion seed is copied.
          const scratch=project.create(model.fromRole({name}));
          let layout,suspended=null,last=prefix+'decisions';
          const gateway={async run({task,input}){
            try{
              const step=Object.keys(templates.taskIds).find(k=>templates.taskIds[k]===task);
              const compiling=step==='compile';
              const body=compiling?{...common,parts:input.parts,directory:brief}:
                {...input,proof,directory:evidenceRows};
              const verify=v=>!compiling||!!arrange(v,cardRows);
              const result=await request(step,task,body,[last],verify,compiling);
              last=prefix+step;
              if(!compiling)return {status:'done',value:result,usage:[]};
              layout=arrange(result,cardRows);
              const value=structuredClone(result);
              for(const [path,items] of Object.entries(layout)){
                const [,area,key]=path.split('.');
                value[area][key]=items.map(r=>r.text).join('\n\n');
              }
              return {status:'done',value,usage:[]};
            }catch(error){suspended=error;return {status:'cancelled',usage:[]};}
          }};
          const wiring={model,fields,project,gateway,templates,readback,id:services.id};
          const reviewer=WorkshopAudit.create(wiring);
          const creation=WorkshopCreation.create({...wiring,audit:reviewer});
          creation.start(scratch,{workflow:'direct',roleMode:mode,language});
          creation.delegate(scratch);
          for(const row of cardRows.filter(c=>c.locked))creation.note(scratch,{slot:'fact',text:row.text,locked:true,match:[row.text]});
          const generated=await creation.generate(scratch,{route:strong.route,signal});
          if(suspended)throw suspended;
          if(generated.status!=='done')stop(generated.reason??generated.status);
          fresh();
          const draft=scratch.versions.at(-1);
          function candidate(m,records){
            const put=(path,value)=>{m=model.edit(m,path,{present:true,value});};
            put('workshop.reconstruction.timeline',rows);
            put('workshop.reconstruction.evidenceIndex',directory.filter(r=>cited.has(r.id)).map(({id,claimId,span})=>({id,claimId,span})));
            put('workshop.reconstruction.rules',{mode,fingerprint,seeds,continueStory,analysisHash,choicesHash:hash(choices),
              decisions:history,defaults:drift.defaults});
            if(mode==='companion'){
              const summary=selected.filter(c=>['bond','agreement'].includes(c.kind)).map(c=>c.text).join('\n');
              const events=selected.filter(c=>c.kind==='event').map(c=>({text:c.text,date:null}));
              if(summary||events.length){
                put('archive.relationship',summary);
                put('workshop.relationshipSeed.events',events);
              }
            }
            const trace={kind:'evidence',stamp,selected:selected.map(r=>r.id),locked:selected.filter(r=>r.locked).map(r=>r.id),
              decisions:history,layout};
            return project.propose(p,base,m,{reason:WorkshopRevisionReason.reconstruct,templateVersion:table.version,
              capabilityId:capability,audit:[trace,...records]});
          }
          if(!prior)versionId=candidate(draft.model,[]);
          await checkpoint(files);fresh();
          if(until==='compile')return finish();
          const review=await creation.review(scratch,{route:strong.route,signal});
          if(suspended)throw suspended;
          fresh();
          const reviewed=scratch.versions.find(v=>v.id===review.versionId);
          const problems=workshopEvidenceAudit(audit,reviewed.model,layout,rows,directory);
          const cycle=structuredClone(reviewed.audit.findLast(a=>a.kind==='cycle'));
          if(problems.length){cycle.issues.push(...problems);cycle.status='blocked';}
          if(!problems.length&&reviewed!==draft)versionId=candidate(reviewed.model,[cycle]);
          else {p.versions.find(v=>v.id===versionId).audit.push(cycle);p.checkpointSeq++;}
          if(cycle.status!=='design-audit-passed')stop('audit-blocked');
          await checkpoint(files);fresh();return finish();
        }catch(error){
          if(!error.pause)throw error;
          reason=error.pause;state=signal.aborted?'cancelled':'paused';
          if(!project.status(p).paused&&reason!=='checkpoint-capacity'){
            try{await checkpoint(files);}catch(e){reason=e.pause;}
          }
          return status();
        }finally{controller=null;}
      }
      function accept(){
        const v=p.versions.find(v=>v.id===versionId);
        if(controller||owners.get(p)!==owner||node('decisions')?.outputHash!==hash(history)||
           v?.audit.findLast(a=>a.kind==='cycle')?.status!=='design-audit-passed')
          throw Error('需要完成当前候选的证据和设计审计');
        project.decide(p,versionId,true);return versionId;
      }
      function accepted(){
        const v=active(),rules=model.get(v.model,'workshop.reconstruction.rules').value;
        if(!rules||rules.fingerprint!==fingerprint||rules.mode!==mode||v.id!==versionId||owners.get(p)!==owner)
          throw Error('请先接受当前候选版本');
        return v.model;
      }
      function planExport(options={}){
        const m=accepted();
        return exporter.plan(m,{...options,mode,reconstruction:true,includeRelationship:mode==='companion'&&
          model.get(m,'archive.relationship').present});
      }
      if(mode==='companion')owner.materials=()=>{
        const m=accepted(),v=active(),rows=resolved();
        const rules=model.get(m,'workshop.reconstruction.rules').value;
        if(controller||!analysisHash||rules.analysisHash!==analysisHash||v.state!=='accepted'||hash(m)!==v.contentHash||
           v.audit.findLast(a=>a.kind==='cycle')?.status!=='design-audit-passed'||node('decisions')?.status!=='done'||
           fields.stable(rows)!==fields.stable(model.get(m,'workshop.reconstruction.timeline').value))
          throw Error('请重新核对陪伴重建的证据和已接受版本');
        session.dispatch(token,()=>true);
        return {revision:v.id,projectId:p.projectId,rows,directory,plan,
          personal(){
            // A separate preview must not consume the author's open export plan.
            const out=WorkshopExport.create({model,fields,hash:services.hash,id:services.id});
            const preview=out.plan(m,{mode,target:'personal',reconstruction:true,includeRelationship:model.get(m,'archive.relationship').present});
            return JSON.stringify(out.render(preview,m,{confirm:preview.hash}).card);
          },
          month(input){
            const n=node('month/'+input.month);
            return n?.status==='done'&&n.inputHash===hash([fingerprint,table.version,WorkshopCompanionSeed.monthTask.instruction,input])&&
              WorkshopCompanionSeed.monthValid(input,n.output)?n.output:null;
          },
          compress:(months,options)=>runStages(options,months)};
      };
      return {plan:()=>plan(),run:settings=>runStages(settings),cancel,status,invalidate,decide,rollback,restore,accept,planExport,evidence,
        decisions:()=>structuredClone(history),
        timeline:()=>structuredClone(resolved()),directory:()=>structuredClone(directory),
        cancelExport:preview=>exporter.cancel(preview),render:(preview,confirm)=>exporter.render(preview,accepted(),{confirm})};
    }
    return {prepare,previewFile:jobs.previewFile,
      canCommitCompanion:p=>typeof WorkshopCompanionSeed!=='undefined'&&memory().canCommitCompanion(p),
      companionSeedPreview:(p,options)=>memory().companionSeedPreview(p,options),
      prepareCompanionMonths:(p,decisions,options)=>memory().prepareCompanionMonths(p,decisions,options),
      commitCompanion:(p,decisions)=>memory().commitCompanion(p,decisions)};
  }
});
