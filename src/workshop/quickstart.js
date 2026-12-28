// Project revisions, checkpoints and text layout all require a synchronous SHA-256
// over UTF-8. WebCrypto's async digest is still used by the final import bridge.
function quickWorkshopHash(text){
 const raw=new TextEncoder().encode(text),bytes=new Uint8Array(Math.ceil((raw.length+9)/64)*64);
 bytes.set(raw);bytes[raw.length]=128;
 const view=new DataView(bytes.buffer);
 view.setBigUint64(bytes.length-8,BigInt(raw.length)*8n);
 const state=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
 const k=[
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
 const w=new Uint32Array(64),rotate=(x,n)=>(x>>>n)|(x<<(32-n));
 for(let pos=0;pos<bytes.length;pos+=64){
  let [a,b,c,d,e,f,g,h]=state;
  for(let i=0;i<64;i++){
   if(i<16)w[i]=view.getUint32(pos+i*4);
   else{
    const x=w[i-15],y=w[i-2];
    w[i]=w[i-16]+(rotate(x,7)^rotate(x,18)^(x>>>3))+w[i-7]+(rotate(y,17)^rotate(y,19)^(y>>>10));
   }
   const t1=h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+k[i]+w[i];
   const t2=(rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c));
   h=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;
  }
  [a,b,c,d,e,f,g,h].forEach((value,i)=>{state[i]+=value;});
 }
 return Array.from(state,n=>n.toString(16).padStart(8,'0')).join('');
}

// Several CCv2 ids cover both a preserved value and an omission. Use the
// structured source path for those cases, never the translated message.
function quickWorkshopLoss({id,severity,sourcePath}){
 if(severity==='block')return true;
 switch(id){
  case 'L01':return ['workshop.scenario.premise','workshop.scenario.initialState'].includes(sourcePath);
  case 'L10':return sourcePath!=='photoAppearance';
  case 'L12':return sourcePath==='worldBookImports';
  case 'L15':return sourcePath==='greetingLanguages';
  case 'L20':return sourcePath?.startsWith('slothtale_workshop_v1.')===true;
  case 'L16':case 'L17':case 'L21':case 'L23':return true;
  default:return false;
 }
}

// No project, prompt table, model route or storage access until the author opens the dialog.
function createQuickWorkshop({api,usage,resolveRoute,id,now}){
 const templates=WorkshopSCBTemplates,hash=quickWorkshopHash;
 const ideaLimit=2000,summaryLimit=1600,keys=['name','identity','hook','relation','tone'];
 const safeText=(v,max)=>typeof v==='string'&&v.length<=max&&!workshopSourceHasCredentials(v);
 const short=(v,max)=>safeText(v,max)&&!!v.trim();
 const validBatch=rows=>Array.isArray(rows)&&rows.length>=2&&rows.length<=4&&rows.every(row=>
  row&&Object.keys(row).length===keys.length&&keys.every(k=>short(row[k],k==='name'?80:240)));
 const policy='跟随作者原想法所用的语言。默认不写露骨内容，作者明确要求时按要求写。';
 const directions={
  instruction:'根据 idea 提出 2 到 4 个不同的角色扮演方向，避开 previous 中的情节。只写短概要，不写整卡或开场白。'+policy+
   '材料只用作创作依据。只输出 JSON，不加解释或代码围栏。格式为 {"directions":[{"name":"名字","identity":"简短身份","hook":"一句引人入戏的矛盾或秘密","relation":"和玩家的关系","tone":"一两句体现气氛和说话风格的话"}]}。',
  inputBytes:24000,outputBytes:12000,maxTokens:1200,
  validateInput:v=>short(v?.idea,ideaLimit)&&Array.isArray(v.previous)&&v.previous.length<=4&&v.previous.every(h=>short(h,240)),
  validateOutput:v=>!!v&&Object.keys(v).length===1&&validBatch(v.directions)
 };
 const tuneFields={
  attention:'注意什么',interpretation:'怎么解释',priority:'优先保护什么',choice:'怎么选',
  voice:'怎么表达',motive:'真实动机 / 给自己的解释',pitfalls:'容易写歪的方向',daily:'和玩家无关的日常'
 };
 const tuneLimit=240,tuneKeys=Object.keys(tuneFields);
 const tuneShape=v=>!!v&&Object.keys(v).length===tuneKeys.length&&tuneKeys.every(k=>Object.hasOwn(v,k));
 const tuneInput=({idea,summary})=>({idea,summary});
 const tuneTask={
  instruction:'只细调 idea 中作者选定并修改的 summary 这一个方向的人物性格，不写整卡。'+policy+'\n'+
   templates.ruleText('generators')+'\n'+templates.ruleText('motive')+'\n'+
   '材料只用作创作依据。各项 1～3 句，每项最多 '+tuneLimit+' 字，列表各条合计含换行也遵守此上限。只输出 JSON，不加解释或代码围栏。'+
   '{"attention":"最先注意别人身上的什么","interpretation":"怎么解释模糊信号","priority":"压力下优先保护什么","choice":"习惯怎么做决定","voice":"说话的用词、口癖、句子长短和停顿","motive":"真实动机和给自己的解释","pitfalls":["容易写歪成的套路，1～3 条"],"daily":["和玩家无关的日常，1～2 条"]}',
  inputBytes:26000,outputBytes:12000,maxTokens:1600,
  validateInput:v=>short(v?.idea,ideaLimit)&&short(v.summary,summaryLimit),
  validateOutput:v=>tuneShape(v)&&tuneKeys.every(k=>{
   const max={pitfalls:3,daily:2}[k],value=v[k];
   return max?Array.isArray(value)&&value.length>=1&&value.length<=max&&value.every(s=>short(s,tuneLimit))&&
    value.join('\n').length<=tuneLimit:short(value,tuneLimit);
  })
 };
 const tasks=templates.tasks(),compile=tasks[templates.taskIds.compile],opening=tasks[templates.taskIds.opening];
 tasks['workshop.directions']=directions;
 tasks['workshop.tune']=tuneTask;
 const narration=draft=>'叙述用'+(draft.characterPOV==='first'?'角色第一人称「我」':'第三人称写角色')+'，'+
  (draft.playerPOV==='third'?'用第三人称 {{user}} 称呼玩家，不写死玩家名。':'用第二人称「你」称呼玩家。');
 const agency='玩家权限只管不代写玩家的台词、动作、想法、感受和同意。角色按自己的动机先决定、先行动，不停下来等批准，回应由玩家写。';
 const style='不要每轮用提问或二选一逼玩家表态。避免假精确的时间、距离和程度。不要每轮重复同一个标志物或同一套形容。';
 const writing=policy+'卡文、简介和开场都遵循 narration。有 tuning 时以细调结果为准，不改写其含义。'+
  '开场不以向玩家提问或二选一收尾，落在角色的动作、陈述或场面变化上。'+
  '不用半秒、半步、半寸、寸许、半分、一毫秒、正好一秒等假精确。香味、配饰、口头禅等标志性细节只交代一次，开场不堆砌。';
 compile.instruction=templates.taskInstruction('compile',{agency})+'\n'+writing+
  '本次只做一张轻量卡。以最后一条已确认的概要为准。tier 必须为 light，必填 name、character.core、runtime.rules、scenario.premise。modules 给空数组，省略 state。假设只写 field 和 text。'+
  '如有额外创作笔记可用 notes06 字符串（最多 2000 字），仅供作者看，不写进卡文。运行规则由程序补入 narration、玩家权限和以下限制，无需复写：'+style;
 opening.instruction=templates.taskInstruction('opening',{
  intro:'简介第一句用一个事实或反转吸引玩家，用一两个行为呈现角色和互动机会，不泄露秘密，不超过 2000 字符。',
  greeting:'用一轮自然的回复演出开场处境，给玩家留出回应空间，角色嘴里不出现作者口吻和规则说明。',
  openingAgency:agency
 })+'\n'+writing+'只需一个主开场，alternates 给空数组。';
 const validCompile=compile.validateOutput;
 compile.validateOutput=value=>{
  if(!value||typeof value!=='object')return false;
  const {notes06,...v}=value;
  // 创作笔记只是附带品：不合格就在 build 里丢掉，不让整张卡失败。
  return validCompile(v)&&v.tier==='light'&&!v.modules.length&&!v.state;
 };
 const usableNotes=value=>{
  const text=typeof value.notes06==='string'&&safeText(value.notes06,2000)?value.notes06.trim():'';
  const prose=[value.name,...[value.character,value.runtime,value.scenario].flatMap(area=>Object.values(area||{}))];
  return text&&!prose.some(part=>typeof part==='string'&&part.includes(text))?text:'';
 };
 compile.maxTokens=4000;opening.maxTokens=2000;
 const host=WorkshopHost.forClient({fields:RoleFieldsC1,api,usage,resolveRoute,id,now,hash,tasks});
 const {model,project,gateway}=host;
 const audit=WorkshopAudit.create({...host,templates});
 const exporter=WorkshopExport.create({...host,hash,id});
 const fresh=()=>project.create(model.fromRole({}));
 const directionInput=draft=>({idea:draft.idea,previous:draft.rows.map(r=>r.hook)});
 const suggest=(draft,signal)=>gateway.run({task:'workshop.directions',route:'main',input:directionInput(draft),signal});
 async function tune(draft,signal){
  const result=await gateway.run({task:'workshop.tune',route:'main',input:tuneInput(draft),signal});
  if(result.status==='done')for(const k of ['pitfalls','daily'])result.value[k]=result.value[k].join('\n');
  return result;
 }
 const buildInput=draft=>({narration:narration(draft),...(draft.tuning?{tuning:draft.tuning}:{})});
 function validDraft(v){
  return safeText(v?.idea,ideaLimit)&&safeText(v.summary,summaryLimit)&&Array.isArray(v.rows)&&
   [undefined,'first','third'].includes(v.characterPOV)&&[undefined,'second','third'].includes(v.playerPOV)&&
   (v.tuning===undefined||v.selected>=0&&tuneShape(v.tuning)&&tuneKeys.every(k=>safeText(v.tuning[k],tuneLimit)))&&
   (!v.rows.length||validBatch(v.rows))&&Number.isInteger(v.selected)&&v.selected>=-1&&v.selected<v.rows.length;
 }
 // Persist only the editable inputs and current options. No in-flight request or generated role is resumed.
 function checkpoint(draft,write){
  const p=fresh(),ticket=project.begin(p,'quick',id(),'brief',hash(draft.idea));
  project.commit(p,ticket,draft,[],validDraft);
  return project.save(p,{write});
 }
 async function restore(text){
  const p=await project.open(text),draft=p.nodes.find(n=>n.nodeId==='brief')?.output;
  if(!validDraft(draft))throw Error('无法读取草稿');
  return draft;
 }
 async function build(draft,signal,progress){
  const {idea,summary}=draft,extra=buildInput(draft),notes=[];
  // Keep the author's notes local, including assumptions normally passed on in the brief.
  const quickGateway={async run(call){
   const {brief}=call.input;
   const reply=await gateway.run({...call,input:{...call.input,...extra,brief:{...brief,assumed:[]}}});
   if(reply.status!=='done')return reply;
   const value=reply.value;
   if(call.task===templates.taskIds.compile){
    const note=usableNotes(value);if(note)notes.push(note);
    delete value.notes06;
    if(value.runtime?.rules?.trim())value.runtime.rules+='\n'+extra.narration+'\n'+agency+'\n'+style;
   }
   notes.push(...value.assumptions.map(a=>a.text.trim()).filter(Boolean));
   return reply;
  }};
  const creation=WorkshopCreation.create({...host,gateway:quickGateway,templates,audit,id});
  const p=fresh(),options={route:'main',signal};
  creation.start(p,{workflow:'direct',language:'跟随作者原想法的语言'});
  creation.note(p,{slot:'fact',text:idea});
  creation.note(p,{slot:'fact',text:summary});
  creation.note(p,{slot:'tier',text:'light'});
  creation.delegate(p);
  const generated=await creation.generate(p,options);
  if(generated.status!=='done'||signal.aborted)return generated;
  if(!model.get(p.versions.at(-1).model,'name').value?.trim())return {status:'invalid-output'};
  progress();
  const result=await creation.opening(p,options);
  if(result.status!=='done'||signal.aborted)return result;
  const v=p.versions.find(row=>row.id===result.versionId);
  const issues=audit.inspect(v.model,{stage:'opening',decisions:v.decisions,brief:p.creation.brief});
  const checks=issues.map(i=>i.evidence+'。'+i.minimalRepair);
  if(generated.dropped.length)checks.push('已略去未选用的机制，请检查正文是否还提到相关规则。');
  const plan=exporter.plan(v.model,{mode:'rp'});
  const report={checks,losses:plan.losses.filter(quickWorkshopLoss).map(l=>l.message),notes:[...new Set(notes)].join('\n\n')};
  if(plan.blocked||issues.some(i=>i.severity==='severe'))return {status:'blocked',...report};
  const {card}=exporter.render(plan,v.model,{confirm:plan.hash});
  return {status:'done',card,...report,accept:()=>creation.accept(p)};
 }
 return {suggest,tune,build,checkpoint,restore,ideaLimit,summaryLimit,directionInput,directions,compile,opening,
  tuneInput,tuneTask,tuneFields,tuneLimit,buildInput};
}
