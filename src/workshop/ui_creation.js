
function workshopField(path){
 const entry=/^cardV2\.data\.character_book\.entries\[(\d+)\]\.content$/.exec(path);
 if(entry)return t('世界书条目 {n}',{n:workshopNumber(+entry[1]+1)});
 const labels={'cardV2.data.extensions.depth_prompt':t('深度提示'),'tracker.definition':t('追踪器定义'),'cardV2.data.description':t('角色设定@@体检字段'),'cardV2.data.personality':t('性格'),'cardV2.data.scenario':t('剧情场景'),
  'cardV2.data.mes_example':t('示例对话'),'cardV2.data.system_prompt':t('系统提示词'),'cardV2.data.post_history_instructions':t('对话后的指令'),
  'cardV2.data.first_mes':t('开场白'),'od.fields.apd':t('补充性格细节'),'od.fields.ed':t('额外细节'),'od.fields.scenario':t('剧情场景'),
  'od.fields.intro':t('公开简介'),intro:t('公开简介'),name:t('角色名'),'workshop.character.core':t('人物核心')};
 const list=/^(od\.greetings|cardV2\.data\.alternate_greetings)\[(\d+)\]$/.exec(path);
 if(list){
  const n=workshopNumber(Number(list[2])+1);
  return list[1]==='od.greetings'?t('开场白 {n}',{n}):t('备选开场白 {n}',{n});
 }
 const sections={'workshop.character.voice':t('说话方式'),'workshop.character.behavior':t('行为习惯'),'workshop.character.appearance':t('外貌'),
  'workshop.runtime.rules':t('互动规则'),'workshop.runtime.playerAgency':t('玩家选择'),'workshop.runtime.knowledgeBoundary':t('知识边界'),
  'workshop.scenario.premise':t('剧情起点'),'workshop.scenario.initialState':t('初始状态')};
 return labels[path]||sections[path]||t('卡片结构');
}

function workshopRuleLabel(id){
 const labels={
  'player-authorship':t('替玩家做决定'),'opening-player-agency':t('开场替玩家做决定'),
  'knowledge-boundary':t('知识边界'),'behavior-generation':t('行为依据'),
  'scenario-independence':t('局势独立性'),'story-opportunity':t('剧情机会'),recovery:t('偏离后的恢复'),
  proportionality:t('规则比例'),'no-padding':t('冗余内容'),'opening-playability':t('开场可玩性'),
  priming:t('开场示范'),'decision-coverage':t('作者决定'),'self-authorizing-gate':t('门槛条件'),
  'state-evidence':t('状态依据'),'mechanism-collision':t('规则冲突'),'secret-distribution':t('秘密归属'),
  'npc-function':t('配角作用'),'interaction-control':t('互动控制'),
  'out-of-character':t('出戏风险'),'rule-missed':t('规则没执行'),repetition:t('复读'),
  viewpoint:t('视角漂移'),language:t('语言混杂'),placeholder:t('占位符原样输出'),avoidance:t('回避')
 };
 return labels[id]||t('对话反馈');
}

function workshopWhy(issue){
 if(issue.why)return t('为什么 · {why}',{why:issue.why});
 const reasons={reference:t('引用了没有定义的占位符。'),
  unsupported:t('这条结论没有足够的原话支持。'),layer:t('这条结论放错了位置，请核对人物和剧情。'),
  'empty-section':t('这个字段留空了。'),'hidden-block':t('修改可能丢失原有的隐藏内容。')
 };
 return reasons[issue.ruleId]||issue.evidence;
}

function workshopText(parent,title,text){
 const details=wsEl(parent,'details');
 wsEl(details,'summary',title);
 const body=text||t('（空）');
 wsEl(details,'p',body,'wk-text');
 return details;
}

function workshopIntentions(ui){
 const d=ui.draft,key='sloth-workshop-keep-v1-'+(d.roleId||d.origin);
 let records=[];
 try{
  const saved=JSON.parse(localStorage.getItem(key)||'[]');
  if(Array.isArray(saved))records=saved.filter(r=>typeof r?.path==='string'&&typeof r.evidence==='string')
   .map(({path,evidence})=>({path,evidence}));
 }catch{}
 const update=next=>{
  try{localStorage.setItem(key,JSON.stringify(next));}
  catch{return ui.tell(t('无法保存保留记录，请检查浏览器存储权限。'));}
  d.selected=d.selected.filter(index=>!matches(d.issues[index],next));
  ui.save();workshopReviewPage(ui);
 };
 function matches(issue,list=records){
  return workshopIntentional(issue,list);
 }
 const keep=({path,evidence})=>update([...records,{path,evidence}]);
 function show(page,hidden=0){
  if(!records.length)return;
  if(hidden)wsEl(page,'small',t('已按你的选择隐藏 {n} 条',{n:workshopNumber(hidden)}));
  const list=wsEl(page,'details');wsEl(list,'summary',t('作者确认保留的写法 · {n} 条',{n:workshopNumber(records.length)}));
  for(const record of records){
   const item=wsEl(list,'div',null,'wk-stack');
   wsEl(item,'strong',workshopField(record.path));
   wsEl(item,'blockquote',record.evidence,'wk-text');
   ui.button(item,t('撤销保留'),()=>update(records.filter(r=>r!==record)));
  }
 }
 return {records,matches,keep,show};
}

function workshopDiscards(page,items=[]){
 for(const type of ['invalid','evidence-not-found','duplicate']){
  const rows=items.filter(i=>(['evidence-not-found','duplicate'].includes(i.reason)?i.reason:'invalid')===type);
  if(!rows.length)continue;
  const n=workshopNumber(rows.length);
  const title=type==='invalid'?t('另有 {n} 条格式不对，已略过',{n}):type==='duplicate'?t('另有 {n} 条重复反馈，已略过',{n}):
   t('{n} 条反馈的引文在原文里找不到，已略过',{n});
  if(rows.some(r=>Object.hasOwn(r,'item')))workshopText(page,title,rows.map(r=>JSON.stringify(r.item,null,2)).join('\n\n'));
  else wsEl(page,'p',title);
 }
}

function workshopIssues(page,d,byPath,changed,ui,source,intentions){
  const groups=d.reviewChat?[['card',t('可以改卡的')],['model',t('更像模型的问题')],['unclear',t('说不清')]]:
   [['severe',t('阻塞')],['minor',t('建议')],['info',t('提示@@体检分组')]];
  const level=i=>d.reviewChat?i.cause||'card':i.source==='static'&&i.severity==='minor'?'info':i.severity;
  for(const [key,label] of groups){
   const items=d.issues.filter(i=>level(i)===key&&!intentions?.matches(i));
   if(!items.length)continue;
   const group=wsEl(page,'div',null,'wk-stack');
   group.dataset.level=key;
   wsEl(group,'h3',label+' · '+workshopNumber(items.length));
   if(key==='model')wsEl(group,'small',t('可以试试换模型，或调整回复长度后再观察。'));
   for(const issue of items){
    const row=byPath.get(issue.path),index=d.issues.indexOf(issue);
    const item=wsEl(group,'article',null,'wk-stack');
    const line=wsEl(item,'label',null,'wk-line');
    if(row&&!d.repairClosed){
     const box=wsEl(line,'input');box.type='checkbox';box.checked=d.selected.includes(index);box.disabled=!!row.readOnly;
     box.onchange=()=>{
      d.selected=box.checked?[...d.selected,index]:d.selected.filter(i=>i!==index);
      changed();
     };
    }
    const position=issue.messageIndex?t('第 {n} 条消息',{n:workshopNumber(issue.messageIndex)}):'';
    wsEl(line,'strong',[position,issue.path?workshopField(issue.path):''].filter(Boolean).join(' · '));
    if(issue.source==='model')wsEl(line,'small',workshopRuleLabel(issue.ruleId),'tag');
    if(issue.span&&source){
     const text=source.chat.messages[issue.messageIndex-1].content;
     wsEl(item,'blockquote',text.slice(...issue.span),'wk-text');
     ui.button(item,t('在对话里看'),()=>workshopJump(ui,issue).catch(()=>ui.tell(workshopChatChanged())));
    }
    if(issue.evidence&&(issue.source==='model'||issue.ruleId==='reference')){
     wsEl(item,'blockquote',issue.evidence,'wk-text');
    }
    wsEl(item,'p',workshopWhy(issue));
    if(issue.minimalRepair){
     const advice=issue.source==='static'&&issue.ruleId==='empty-section'&&slothLanguage==='en'
      ?t('建议改法 · 删除空字段或写入内容@@体检空字段'):t('建议改法 · {repair}',{repair:issue.minimalRepair});
     wsEl(item,'p',advice,'wk-advice');
    }
    if(row?.readOnly)wsEl(item,'small',row.trigger?t('世界书条目请手工修改'):t('只读材料，请在原卡中手工修改。'));
    if(row)workshopText(item,t('查看字段全文'),row.text);
    if(intentions&&issue.path&&issue.evidence){
     const actions=wsEl(item,'div',null,'wk-bar');
     ui.button(actions,t('这是有意的'),()=>intentions.keep(issue));
    }
   }
  }
}

function workshopFailure(page,f){
 if(!f)return;
 const reasons={
  'request-failed':t('请求失败，可能未发出或服务商报错。请检查连接和模型设置。'),
  refused:t('模型拒绝回答。'),incomplete:t('回复被截断。请换输出上限更高的模型或减少材料。'),
  'invalid-json':t('模型回复不是可读的 JSON 结构。'),
  'invalid-output':t('模型回复的结构不符合要求。'),
  'input-rejected':t('卡文过长或字段不符合要求，请检查后再试。'),
  'route-unavailable':t('模型连接不可用，请检查设置。'),cancelled:t('已取消。已经发出的请求可能计费。')
 };
 const fields={path:t('卡文字段路径'),evidence:t('原文引文'),ruleId:t('检查项'),severity:t('严重程度'),why:t('具体理由'),
  minimalRepair:t('修改建议'),quote:t('对话引文'),messageIndex:t('待检查的消息序号'),cause:t('原因分类'),missing:t('缺失标记')};
 const detail=f.field==='issues'?t('需要 issues 问题清单，最多 48 条。'):
  f.field?t('第 {n} 条的{field}缺失或不符合要求。',{n:workshopNumber(f.index+1),field:fields[f.field]}):f.summary;
 wsEl(page,'p',[reasons[f.status]||reasons['invalid-output'],detail].filter(Boolean).join(' '),'wk-warning').setAttribute('role','alert');
 if(f.redacted)wsEl(page,'small',t('回复可能含有凭据，已隐藏。'));
 if(f.raw){
  const details=workshopText(page,t('查看模型原始回复'),f.raw);
  const note=wsEl(details,'small',f.dialogue?t('只保存在这个浏览器里。带对话的原始回复只保留到刷新前。'):t('只保存在这个浏览器里。放弃草稿时一并删除。'));
  if(f.truncated)note.textContent+=' '+t('已截断，仅保留前 64 KiB。');
  details.querySelector('summary').after(note);
 }
}

async function workshopReviewPage(ui,message=''){
 const {engine,draft:d,button,layout,save}=ui,{audit}=engine;
 const rows=audit.rows(d.model),byPath=new Map(rows.map(r=>[r.path,r]));
 const page=layout(t('卡体检'),message),reviewed=d.issues!==null;
 const again=msg=>workshopReviewPage(ui,msg);
 const card=wsEl(page,'div',null,'wk-identity');
 wsEl(card,'strong',d.name);
 const mode=d.mode==='rp'?t('故事@@体检模式'):t('陪伴'),format=d.target==='od'?t('OD 卡包'):t('酒馆 V2');
 wsEl(card,'span',mode+' · '+format);
 if(d.usage.length){
  const usage=Usage.collect(d.usage).total();
  const partial=usage.prompt_reported_count<d.usage.length||usage.completion_reported_count<d.usage.length;
  const tokens=n=>n==null?t('未知'):workshopNumber(n);
  wsEl(page,'small',t('已请求 {calls} 次 · {known}输入 {input} / 输出 {output} token',{
   calls:workshopNumber(d.usage.length),known:partial?t('已知用量 · '):'',input:tokens(usage.prompt_tokens),output:tokens(usage.completion_tokens)}));
 }
 if(d.hasScripts&&(reviewed||d.failure))wsEl(page,'p',t('这张卡有酒馆脚本或正则，体检只看文字，不看脚本效果。'),'wk-banner');
 workshopFailure(page,d.failure);
 if(d.changes.length)return workshopCompare(ui,page);
 if(!reviewed)return workshopConsent(ui,page,rows,[]);
 if(d.failure)wsEl(page,'small',t('以下保留上次完成的体检结果。'));
 const source=d.reviewChat?await workshopConversation(d,d.reviewChat).catch(()=>null):null;
 if(!card.isConnected)return;
 if(d.reviewChat&&!source){
  wsEl(page,'p',workshopChatChanged(),'wk-warning');
  button(page,t('重新选择对话'),()=>{d.selection=null;workshopConsent(ui,layout(t('重新体检')),rows,[]);},'primary');
  button(page,t('放弃草稿'),ui.discard);
  return;
 }
 const intentions=workshopIntentions(ui),visible=d.issues.filter(i=>!intentions.matches(i));
 workshopDiscards(page,d.discarded);
 if(d.checked)wsEl(page,'p',workshopChecked(d.checked),'wk-banner');
 if(d.edited)wsEl(page,'small',t('卡文已改动。下方保留上次检查的记录，需要时可重新体检。'));
 if(!d.issues.length){
  const heading=d.discarded?.length?t('未发现可核实的问题'):d.edited?t('上次检查没有遗留问题'):d.checked?t('未发现可核实的问题'):t('没发现问题');
  wsEl(page,'h3',heading);
 }else{
  const refresh=()=>{
   next.disabled=!d.selected.length||d.selected.length>48;
   const n=workshopNumber(d.selected.length);
   count.textContent=t('已选 {n} 项{limit}',{n,limit:d.selected.length>48?t('，每次最多选 48 项'):''});
  };
  workshopIssues(page,d,byPath,()=>{refresh();save();},ui,source,intentions);
  const bar=wsEl(page,'div',null,'wk-bar'),count=wsEl(bar,'small');
  const next=button(bar,t('生成修改'),()=>{
   const selected=d.issues.filter((item,i)=>d.selected.includes(i)&&!intentions.matches(item)&&!byPath.get(item.path)?.readOnly);
   workshopConsent(ui,layout(t('确认生成修改')),rows.filter(r=>selected.some(i=>i.path===r.path)),selected);
  },'primary');
  if(d.repairClosed||!visible.some(i=>byPath.has(i.path)&&!byPath.get(i.path).readOnly))bar.remove();else refresh();
 }
 intentions.show(page,d.issues.length-visible.length);
 const edit=wsEl(page,'details');wsEl(edit,'summary',t('手工修改卡文'));
 const fields=wsEl(edit,'div',null,'wk-stack');
 for(const row of rows)if(!row.readOnly)button(fields,workshopField(row.path),()=>manual(row));
 if(d.target==='ccv2'){
  for(const path of ['intro','cardV2.data.description','cardV2.data.first_mes']){
   if(!byPath.has(path))button(fields,t('补充{field}',{field:workshopField(path)}),()=>manual({path,parts:path.split('.'),text:''}));
  }
 }
 function manual(row){
  const page=layout(t('修改{field}',{field:workshopField(row.path)})),label=wsEl(page,'label',null,'wk-stack');
  wsEl(label,'strong',t('手工修改 · {field}',{field:workshopField(row.path)}));
  const input=wsEl(label,'textarea');input.rows=8;
  input.value=d.manual?.text??row.text;
  input.oninput=()=>{d.manual={row,text:input.value};save();};
  const bar=wsEl(page,'div',null,'wk-bar');
  button(bar,t('放弃手改'),()=>{delete d.manual;save();again();});
  button(bar,t('应用修改'),()=>{
   if(workshopSourceHasCredentials(input.value))return ui.tell(t('文字可能含有密钥，请移除后再试。'));
   const m=audit.write(d.model,row,input.value);
   if(audit.inspect(m,{base:d.model}).some(i=>i.ruleId==='hidden-block'))return ui.tell(t('请保留原有隐藏内容。'));
   d.model=m;delete d.manual;d.edited=true;d.selected=[];d.repairClosed=true;delete d.saved;
   save();again(t('已应用手工修改。'));
  },'primary');
  input.focus();
 }
 if(d.manual)return manual(d.manual.row);
 const bar=wsEl(page,'div',null,'wk-bar');
 button(bar,t('重新体检'),()=>workshopConsent(ui,layout(t('重新体检')),rows,[]));
 button(bar,d.saved?t('已另存为新角色'):t('另存为新角色'),()=>workshopOutputPage(ui,true)).disabled=!!d.saved;
 button(bar,t('下载卡文件'),()=>workshopOutputPage(ui,false),'primary');
 button(page,t('放弃草稿'),ui.discard);
}

function workshopConsent(ui,page,rows,targets){
 const {engine,draft:d,button}=ui,{templates,tasks}=engine;
 const fixing=targets.length>0,route=profile();
 const ordinary=rows.filter(r=>!r.trigger);
 if(ordinary.length)wsEl(page,'p',t('将发送{fields}。',{fields:tList([...new Set(ordinary.map(r=>workshopField(r.path)))])}));
 const book=engine.audit.book(d.model);
 if(!fixing&&(book.rows.length||book.disabled)){
  const length=book.chars>=10000&&slothLanguage==='zh'?t('{n} 万字',{n:workshopNumber(Math.round(book.chars/1000)/10)}):t('{n} 字',{n:workshopNumber(book.chars)});
  wsEl(page,'p',t('世界书：常驻 {constant} 条、按关键词 {keyword} 条（约 {length}），已停用 {disabled} 条不发送。',{
   constant:workshopNumber(book.constant),keyword:workshopNumber(book.keyword),length,disabled:workshopNumber(book.disabled)}));
 }
 const details=wsEl(page,'details');
 wsEl(details,'summary',t('预览将发送的卡文 · {n} 个字段',{n:workshopNumber(rows.length)}));
 for(const row of rows){
  const trigger=row.trigger==='常驻'?t('常驻'):row.trigger?t('按关键词触发 · {keys}',{keys:tList(row.keywords)}):'';
  workshopText(details,[workshopField(row.path),trigger].filter(Boolean).join(' · '),row.text);
 }
 const intentions=workshopIntentions(ui);
 function render(parent,source){
  const review=fixing?null:workshopReviewPlan(engine,d,rows,intentions.records,source,route);
  if(review?.range)d.selection=review.range;
  const valid=!source||workshopChatSummary(parent,review,d,route.model||t('未选择'));
  if(!source)wsEl(parent,'p',fixing?t('只发送所选问题、对应字段全文和修改后的文字。修复 1 次，复核 1 次。没有可用补丁时提前停止。'):
   t('这些字段中的隐藏注释也会发送。不会发送对话记录、记忆档案或附件。'));
  const names=fixing?['repair','recheck']:[source?'chatAudit':'audit'];
  const fields=rows.map(({path,text})=>({path,text}));
  const plan=wsEl(parent,'article',null,'wk-stack');
  wsEl(plan,'strong',t('主模型 · {model}',{model:route.model||t('未选择')}));
  const estimateLabel=fixing?t('生成修改 · 预计 2 次请求'):t('只审查 · 预计 1–3 次请求。本次 1 次，不做额外模拟。');
  wsEl(plan,'span',estimateLabel);
  const ready=route.model?.trim()&&!!keyFor(route);
  if(ready){
   let input=0,output=0;
   for(const name of names){
    const spec=tasks[templates.taskIds[name]];
    const body=fixing?{fields,issues:targets}:review.input;
    const messages=[{role:'system',content:spec.instruction},{role:'user',content:JSON.stringify(body)}];
    input+=CacheLayoutV029.tokens(CacheLayoutV029.serialize(messages));
    output+=API.buildRequest({kind:'workshop',profile:route,messages,maxTokens:spec.maxTokens}).budgetInfo.total;
   }
   const high=Math.ceil(input*1.25)+250+(fixing?tasks[templates.taskIds.repair].maxTokens:0);
   wsEl(plan,'span',t('预计输入 {low}–{high}，输出 0–{output} token（含输出预算）。',
    {low:workshopNumber(Math.floor(input*.75)),high:workshopNumber(high),output:workshopNumber(output)}));
   const local=cachePriceV029(route),catalog=openRouterCatalogPriceV031(route);
   const rates=importRatePerMillion[route.model]||eventEstimateRates[route.model];
   const incoming=local?.input??catalog?.input??rates?.[0],outgoing=catalog?.output??rates?.[1];
   const price=(high*incoming+output*outgoing)/1e6;
   const estimate=Number.isFinite(price)?t('按上述预算估算约 US${price}，请以服务商账单为准。',{price:workshopPrice(price)}):t('单价未知，请以服务商账单为准。');
   wsEl(plan,'small',estimate);
  }else wsEl(plan,'p',t('请先到设置里的“连接模型”选择主模型、填写 API Key，再使用卡体检。'),'wk-warning');
  const bar=wsEl(parent,'div',null,'wk-bar');
  const back=msg=>workshopReviewPage(ui,msg);
  if(d.issues!==null)button(bar,t('返回问题清单'),()=>back());
  if(d.issues===null)button(bar,t('放弃草稿'),ui.discard);
  const start=button(bar,fixing?t('确认生成修改'):t('确认体检'),()=>{
   if(profile().model!==route.model||!keyFor())return back(t('连接设置发生变化，请重新确认。'));
   const operation=fixing?t('正在生成修改候选…'):t('正在审查卡文…');
   ui.run(operation,async(signal,progress)=>{
    const ref=fixing?d.reviewChat:review.range;
    if(ref&&!await workshopConversation(d,ref))return {stale:true};
    return workshopReview(engine,d,targets,signal,progress,review);
   },result=>{
    if(result.stale)return back(workshopChatChanged());
    d.usage.push(...result.usage);
    d.failure=result.failure||null;
    if(!result.update){ui.save();return back();}
    Object.assign(d,result.update,{selected:[]});
    ui.save();back();
   },back,t('请求未完成。请检查连接和卡文长度后再试，草稿已保留。'),true);
  },'primary');
  start.disabled=!valid||!ready||!rows.length;
  if(!rows.length)wsEl(parent,'p',t('没有可供体检的卡文，请检查原文件。'));
 }
 if(!fixing&&d.roleId)workshopChatPicker(ui,page,render).catch(()=>ui.tell(workshopChatChanged()));
 else render(page,null);
 if(!fixing)intentions.show(page);

}

// W3 run() combines all severe repairs. Use its read-only pass, then its public
// patch validator and the same two task schemas for the author's exact subset.
async function workshopReview(engine,d,targets,signal,progress,plan){
 const {templates,audit,gateway}=engine,usage=[];
 let diagnostic;
 const options={signal,route:'main'};
 const meter={async run(call){
  let response;
  try{response=await gateway.run({...call,onFailure:detail=>{diagnostic=detail;}});}
  catch{response={status:'input-rejected',usage:[]};}
  usage.push(...response.usage);
  return response;
 }};
 const failure=status=>({usage,failure:{...(diagnostic||{status}),dialogue:!!plan?.range}});
 if(!targets.length){
  const {p}=plan;
  const result=await WorkshopAudit.create({...engine,gateway:meter}).run(p,p.activeRevision,
   {...options,...plan.options,userInitiated:true,autoRepair:false});
  if(!['blocked','design-audit-passed'].includes(result.status))return failure(result.reason);
  return {usage,update:{issues:result.issues,repairClosed:false,edited:false,checked:'',reviewChat:plan.range||null,
   discarded:result.discarded||[]}};
 }
 const issues=targets.map(({path,evidence,ruleId,minimalRepair},index)=>({index,path,evidence,ruleId,minimalRepair}));
 const lean=m=>audit.rows(m).filter(r=>targets.some(i=>i.path===r.path)).map(({path,text})=>({path,text}));
 const call=(name,input)=>meter.run({...options,task:templates.taskIds[name],input:{language:'zh',issues,...input}});
 const repair=await call('repair',{fields:lean(d.model),decisions:{confirmed:[],delegated:[],assumed:[],excluded:[],lockedFields:[]}});
 if(repair.status!=='done'||signal.aborted)return failure(repair.status);
 let candidate=d.model;
 const changes=[];
 for(const patch of repair.value.patches){
  const fixed=audit.patch(candidate,[patch],targets,[],[]);
  if(!fixed.applied.length||workshopSourceHasCredentials(patch.text))continue;
  candidate=fixed.model;
  changes.push({patch,text:patch.text,decision:''});
 }
 if(!changes.length)return {usage,update:{repairClosed:true,checked:'没有可安全应用的修改，已停止。可手工修改或重新体检。'}};
 progress(t('正在复核修改 · 2 / 2'));
 const fields=lean(candidate);
 const review=await call('recheck',{fields,oppositeDirection:true});
 const checked=review?.status==='done';
 const resolved=checked?review.value.results.filter(r=>r.resolved&&changes.some(c=>c.patch.issue===r.issue)).map(r=>r.issue):[];
 const regressions=checked?audit.accept(review.value.regressions,fields,templates.checkIds).kept:[];
 const remaining=targets.filter((_,i)=>!resolved.includes(i));
 const problems=[...remaining,...regressions];
 const summary=!checked?'复核未完成，已保留候选。':problems.length?'复核后仍有 '+problems.length+' 项问题，已停止。':'复核未发现所选问题。';
 return {usage,...(checked?{}:failure(review.status)),update:{changes,targets,problems,checked:summary+' 不会自动重试。',repairClosed:true}};
}

// Saved banners are part of the review draft. Translate only the rendered copy.
function workshopChecked(value){
 const unresolved=/^复核后仍有 (\d+) 项问题，已停止。 不会自动重试。$/.exec(value);
 if(unresolved)return t('复核后仍有 {n} 项问题，已停止。 不会自动重试。',{n:workshopNumber(+unresolved[1])});
 switch(value){
  case '已略过无法核对原文的反馈。':return t('已略过无法核对原文的反馈。');
  case '没有可安全应用的修改，已停止。可手工修改或重新体检。':return t('没有可安全应用的修改，已停止。可手工修改或重新体检。');
  case '复核未完成，已保留候选。 不会自动重试。':return t('复核未完成，已保留候选。 不会自动重试。');
  case '复核未发现所选问题。 不会自动重试。':return t('复核未发现所选问题。 不会自动重试。');
  case '未应用候选，保留原来的问题清单。':return t('未应用候选，保留原来的问题清单。');
  default:return value;
 }
}

function workshopCompareField(page,path,original){
 const item=wsEl(page,'article',null,'wk-stack');
 wsEl(item,'strong',workshopField(path));
 if(original){
  wsEl(item,'small',t('原文'));
  wsEl(item,'blockquote',original,'wk-text');
 }
 return item;
}

function workshopCompare(ui,page){
 const {draft:d,button,engine:{audit},save}=ui;
 wsEl(page,'h3',t('修改候选 · {n} 处',{n:workshopNumber(d.changes.length)}));
 wsEl(page,'p',workshopChecked(d.checked),'wk-banner');
 for(const issue of d.problems)wsEl(page,'p',workshopField(issue.path)+' · '+issue.evidence+' · '+issue.minimalRepair);
 wsEl(page,'small',t('复核针对整组候选。请逐条决定，手改或放弃部分内容后可重新体检。'));
 for(const change of d.changes){
  const {patch}=change,item=workshopCompareField(page,patch.path,patch.find);
  if(patch.op==='append')wsEl(item,'small',t('在末尾追加'));
  const label=wsEl(item,'label',null,'wk-stack');
  wsEl(label,'span',t('候选文字 · 可手工改'));
  const input=wsEl(label,'textarea');input.rows=3;input.value=change.text;
  const bar=wsEl(item,'div',null,'wk-bar');
  const accept=button(bar,t('接受'),()=>decide('accept'));
  const decline=button(bar,t('放弃'),()=>decide('decline'));
  function update(){
   accept.setAttribute('aria-pressed',String(change.decision==='accept'));
   decline.setAttribute('aria-pressed',String(change.decision==='decline'));
  }
  function decide(value){change.decision=value;update();save();refresh();}
  input.oninput=()=>{change.text=input.value;decide('');};
  update();
 }
 const bar=wsEl(page,'div',null,'wk-bar'),counter=wsEl(bar,'small');
 const done=button(bar,t('应用选择'),()=>{
  let model=d.model;
  for(const {patch,text,decision} of d.changes){
   if(decision!=='accept')continue;
   if(workshopSourceHasCredentials(text))return ui.tell(t('文字可能含有密钥，请移除后再试。'));
   const fixed=audit.patch(model,[{...patch,text}],d.targets,[],[]);
   if(!fixed.applied.length)return ui.tell(t('「{field}」与其他修改冲突或改动了隐藏内容。请放弃冲突项后手工修改。',{field:workshopField(patch.path)}));
   model=fixed.model;
  }
  d.edited=model!==d.model;
  if(d.edited)delete d.saved;
  if(d.changes.every(c=>c.decision==='accept'&&c.patch.text===c.text)){
   const unselected=d.issues.filter(i=>i.source==='model'&&!d.targets.some(t=>t.path===i.path&&t.ruleId===i.ruleId&&t.evidence===i.evidence&&t.messageIndex===i.messageIndex));
   const stage=['cardV2.data.first_mes','intro'].some(path=>ui.engine.model.get(model,path).present)?'opening':'draft';
   d.issues=[...(d.reviewChat?[]:audit.inspect(model,{base:d.model,stage})),...unselected,...d.problems.filter(i=>i.source==='model')];
  }
  if(!d.edited)d.checked='未应用候选，保留原来的问题清单。';
  d.model=model;d.changes=[];delete d.targets;delete d.problems;
  save();workshopReviewPage(ui,d.edited?t('已应用选中的修改，原角色未变。'):t('已保留原稿。'));
 },'primary');
 function refresh(){
  const n=d.changes.filter(c=>!c.decision).length;
  const status=n?t('还有 {n} 处待决定',{n:workshopNumber(n)}):t('已逐条确认');
  counter.textContent=status;
  done.disabled=!!n;
 }
 refresh();
}
