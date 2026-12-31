// Keep the preview and confirmation together. Every return or cancellation
// invalidates that preview, including the per-export RP reconstruction notice.
function workshopOutputPage(ui,create){
 const {draft:d,engine,button,layout}=ui,exporter=WorkshopExport.create(engine);
 const target=create?'personal':d.target;
 const {operation}=ui,back=operation?.back??(msg=>workshopReviewPage(ui,msg));
 let preview;
 try{
  preview=operation?.preview??exporter.plan(d.model,{mode:d.mode,target,reconstruction:d.reconstruction===true});
 }catch{return back(t('无法生成导出预览，请检查卡片结构。'));}
 const page=layout(create?t('另存为新角色'):t('下载卡文件'));
 const format=create?(d.mode==='companion'?t('陪伴角色'):t('故事角色')):target==='od'?t('OD 卡包 ZIP'):t('酒馆 V2 JSON');
 wsEl(page,'h3',d.name+' · '+format);
 if(create)wsEl(page,'p',t('仅新建独立角色，原角色和对话都不变。只采用新建支持的卡文和设置，脚本、追踪器与额外素材不会自动启用。'));
 if(d.issues.some(i=>i.severity==='severe'))wsEl(page,'p',t('上次检查有阻塞项，请核对后决定是否继续。'),'wk-warning');
 if(preview.notice)wsEl(page,'p',preview.notice,'wk-banner');
 const losses=preview.losses.filter(l=>quickWorkshopLoss(l)||l.severity==='manual'||
  l.sourcePath==='textLayout'||target==='od'&&['L01','L02','L03','L04','L06','L12','L14','L15','L18','L27'].includes(l.id));
 const messages=[...new Set([...d.warnings,...losses.map(l=>l.message)])];
 if(messages.length){
  const report=wsEl(page,'details');report.open=true;
  wsEl(report,'summary',t('损失报告 · {n} 项',{n:workshopNumber(messages.length)}));
  for(const message of messages)wsEl(report,'p',workshopReportText(message));
 }
 const bar=wsEl(page,'div',null,'wk-bar');
 button(bar,t('返回'),()=>{if(operation)operation.cancel();else exporter.cancel(preview);back();});
 if(preview.blocked)return;
 const confirm=button(bar,create?t('确认另存'):t('确认下载'),()=>{
  confirm.disabled=true;
  let output;
  try{output=operation?operation.render():exporter.render(preview,d.model,{confirm:preview.hash});}
  catch{return back(t('未能生成卡文件，请重新预览。'));}
  if(create){
   ui.commit(async()=>{
    try{
     const bridge=workshopImportHost(),text=JSON.stringify(output.card);
     const plan=await bridge.plan(text,{mode:d.mode});
     await bridge.commitNew(plan,plan.confirmedPlanHash,text);
    }catch{return back(t('未能另存，请检查卡片格式和浏览器剩余空间。草稿仍在。'));}
    if(operation)return operation.saved();
    d.saved=true;ui.save();
    try{await reloadCharacters();}
    catch{return back(t('已另存为新角色，请刷新后查看。'));}
    back(t('已另存为新角色。'));
   });
   return;
  }
  try{
   const filename=cleanFilename(d.name);
   if(target==='od'){
    const bytes=ODImport.zip(output.files);
    downloadBlob(new Blob([bytes],{type:'application/zip'}),filename+'.zip');
    if(output.actions.length)workshopText(page,t('查看手工操作单'),JSON.stringify(output.actions,null,2)).open=true;
   }else downloadJSON(output.card,filename+'.json');
   workshopDownloadNotice(page);
   ui.tell(operation?t('已请求下载 · {format}。请在浏览器下载列表中查看。',{format}):t('已下载 · {format}。请在浏览器下载列表中查看。',{format}));
  }catch{back(t('下载失败，请检查卡文件大小和浏览器权限。草稿仍在。'));}
 },'primary');
}

// Keep the fallback link in the page that initiated the download.
function workshopDownloadNotice(page){
 const fallback=$('mzDownloadPanel');
 if(fallback){
  page.append(fallback);
  fallback.querySelector('button:last-child').textContent=t('收起下载提示');
 }
}

// The memory bridge writes its messages for the author. Drop a tail that is only raw exception text.
function workshopReason(error,fallback){
 const parts=String(error?.message??'').split('：').filter(part=>/[\u4e00-\u9fff]/.test(part));
 return parts.map(workshopMemoryNotice).join(slothLanguage==='zh'?'：':': ')||fallback;
}

// Only the companion bridge may create a role with a memory archive. Every choice goes
// back through a fresh preview, and only that preview's own decisions are committed.
function workshopRebuildCompanion(ui,{bridge,project,name,saved,back,months}){
 const {button,layout,tell}=ui;
 const actions=[['adopt',t('采用')],['pending',t('暂不确定')],['exclude',t('排除')]];
 const kinds={companion:t('相处'),work:t('工作@@聊天内容'),mixed:t('相处和工作')};
 let view,content,busy,choices={timeZone:null,items:{},dates:{},months:{}};
 function picker(parent,label,options,value,key,edit){
  const input=wsEl(wsEl(parent,'label',label,'wk-stack'),'select');
  for(const [id,title] of options)input.add(new Option(title,id));
  input.value=value;input.dataset.wkChoice=key;
  input.onchange=()=>change(next=>edit(next,input.value),key);
 }
 function quotes(parent,item){
  const refs=[...item.evidence.map(r=>[t('原话'),r]),...(item.counter??[]).map(r=>[t('反证'),r])];
  if(refs.length){
   const detail=wsEl(parent,'details');
   wsEl(detail,'summary',t('查看原话证据 · {n}',{n:workshopNumber(refs.length)}));
   for(const [label,r] of refs){
    wsEl(detail,'small',t('{label} · 第 {n} 条 · {speaker}',{label,n:workshopNumber(r.order),speaker:r.role==='target'?name:r.role==='user'?t('你@@引文'):t('其他人')}));
    wsEl(detail,'blockquote',r.quote,'wk-text');
   }
  }
  for(const seed of item.conflicts??[])wsEl(parent,'small',t('与原卡不同 · {field}',{field:seed.text}));
 }
 function card(parent,title,text,reason,item){
  const row=wsEl(parent,'article',null,'wk-stack');
  if(title)wsEl(row,'strong',title);
  wsEl(row,'p',text,'wk-text');wsEl(row,'small',workshopMemoryNotice(reason));
  if(item)quotes(row,item);
  return row;
 }
 // An entry left out on the timeline can only change there. The bridge refuses it here.
 function entry(parent,item){
  const row=card(parent,'',item.text,item.reason,item),action=view.decisions.items[item.id];
  if(item.excluded)return;
  picker(row,t('决定'),actions,action,'item:'+item.id,(next,value)=>next.items[item.id]=value);
  if(action!=='exclude'&&item.dateOptions.length&&(!item.date||choices.dates[item.id]))
   picker(row,t('事件日期'),[['',t('不指定@@事件日期')],...item.dateOptions.map(d=>[d,workshopDate(d)])],choices.dates[item.id]??'','date:'+item.id,
    (next,value)=>{if(value)next.dates[item.id]=value;else delete next.dates[item.id];});
 }
 function group(title,list,draw,note){
  if(!list.length)return;
  wsEl(content,'h3',title+' · '+workshopNumber(list.length));
  if(note)wsEl(content,'small',note);
  for(const item of list)draw(content,item);
 }
 function show(message=''){
  const d=view.decisions;
  content=layout(t('选择陪伴记忆'),message);
  wsEl(content,'p',t('逐条核对后新建陪伴角色。每次改动都会重新预览，只有预览里列出的内容会写进记忆档案。'));
  const zone=wsEl(content,'label',null,'wk-line'),box=wsEl(zone,'input');
  box.type='checkbox';box.checked=!!d.timeZone;box.dataset.wkChoice='zone';
  box.onchange=()=>change(next=>next.timeZone=box.checked?view.localZone:null,'zone');
  wsEl(zone,'span',t('事件日期按本机时区 {zone} 计算，今天是 {date}',{zone:view.localZone,date:workshopDate(view.localDate)}));
  if(!d.timeZone)wsEl(content,'small',t('确认时区前，写明日期的经历只作待核对，不按天写入。'));
  for(const error of view.errors)wsEl(content,'p',workshopMemoryNotice(error),'wk-warning');
  if(view.q){
   const quote=wsEl(content,'article',null,'wk-stack');
   wsEl(quote,'strong',t('有 {n} 个月的材料太长，需要先提炼，或把该月设为排除',{n:workshopNumber(view.q)}));
   wsEl(quote,'p',t('将向主模型 {model} 再发 {n} 次请求，每月一次，内容是该月所选日子的摘要正文。{estimate}以服务商账单为准。',
    {model:months.model,n:workshopNumber(view.q),estimate:workshopEstimate(months.cost>0?view.q*months.cost:NaN)}));
   wsEl(quote,'small',t('这一步最多发 {n} 次，沿用之前的次数和费用上限。连同提炼，整个重建预计共 {range} 次请求。',
    {n:workshopNumber(view.q),range:view.budget.requests.map(workshopNumber).join('–')}));
   months.usage(quote);
   button(quote,t('开始提炼'),()=>load(choices,'',true),'primary');
  }
  group(t('关系说明'),view.relationship,entry);
  group(t('专题'),view.topics,(parent,topic)=>card(parent,topic.tag+' · '+workshopDate(topic.date),topic.text,topic.reason,topic),t('随所选的历史日子写入，不单独选择。'));
  if(view.days.length)wsEl(content,'h3',t('历史日子 · {n}',{n:workshopNumber(view.days.length)}));
  for(const day of view.days){
   wsEl(content,'strong',workshopDate(day.date)+' · '+kinds[day.kind]);
   wsEl(content,'small',workshopMemoryNotice(day.reason));
   for(const item of day.events)entry(content,item);
  }
  group(t('待核对'),view.pending,entry,t('只留作待确认的提议，不当作已定的事。'));
  group(t('丢弃'),view.discarded,entry,t('不写进记忆档案，只留在重建工程里。时间线上没选的内容要回时间线修改。'));
  const list=Object.keys(d.months).sort();
  group(t('月材料'),list,(parent,month)=>{
   const m=view.months.find(item=>item.month===month);
   const row=m?card(parent,month,m.summary??t('还没有提炼。'),t('覆盖 {dates} · {reason}',{dates:tList(m.sources.map(workshopDate)),reason:workshopMemoryNotice(m.reason)}),m):
    card(parent,month,d.months[month]==='exclude'?t('已排除，这个月的日子只留在工程里。'):t('这个月没有可写入的日子。'),'');
   picker(row,t('决定'),[['adopt',t('采用')],['exclude',t('排除')]],d.months[month],'month:'+month,(next,value)=>next.months[month]=value);
  },t('每个月的日期索引，和当月的历史日子一起写入。'));
  const bar=wsEl(content,'div',null,'wk-bar');
  button(bar,t('返回'),()=>back());
  if(view.blocked)wsEl(bar,'small',t('先处理上面的提示，才能新建。'));
  else button(bar,t('下一步，核对写入位置'),()=>reviewPage(),'primary');
 }
 function reviewPage(){
  const page=layout(t('确认新建陪伴角色'));
  wsEl(page,'h3',t('{name} · 陪伴角色',{name:view.name}));
  wsEl(page,'p',t('只新建一个独立角色，原角色和对话都不变，也不导入原始聊天消息。'));
  const list=wsEl(page,'article',null,'wk-stack');
  const line=(items,label)=>{if(items.length)wsEl(list,'p',label(workshopNumber(items.length)));};
  line(view.relationship,n=>t('{n} 条已采用 → 记忆档案 · 关系说明',{n}));
  line(view.pending,n=>t('{n} 条暂不确定 → 记忆档案 · 待确认提议',{n}));
  line(view.days,n=>t('{n} 天历史日子 → 记忆档案 · 日记录，时区 {zone}',{n,zone:view.localZone}));
  line(view.topics,n=>t('{n} 个专题 → 随日记录写入',{n}));
  line(view.months,n=>t('{n} 个月索引 → 记忆档案 · 月摘要',{n}));
  line(view.discarded,n=>t('{n} 条不写入 → 只留在重建工程里',{n}));
  if(!view.relationship.length&&!view.pending.length)wsEl(list,'p',t('这次不写入关系和经历，只新建角色。'));
  wsEl(page,'small',workshopSharing(view.sharing));
  const bar=wsEl(page,'div',null,'wk-bar');
  button(bar,t('返回修改'),()=>load(choices));
  button(bar,t('确认新建陪伴角色'),()=>ui.commit(async()=>{
   try{await bridge.commitCompanion(project,view.decisions);}
   catch(error){
    const failure=workshopReason(error,t('陪伴角色未能新建'));
    return tell(t('{reason}。选择仍在，可以重试。',{reason:failure}));
   }
   await saved();
  }),'primary');
 }
 // Keep the reader's place. A refused choice restores the last accepted preview.
 async function change(edit,key){
  const next=structuredClone(choices),scroller=content.parentElement,top=scroller.scrollTop;
  edit(next);
  let refused;
  await ui.commit(async()=>{
   try{view=await bridge.companionSeedPreview(project,next);choices=next;}
   catch(error){
    refused=workshopReason(error,t('这个选择无法预览。'));
    try{view=await bridge.companionSeedPreview(project,choices);}
    catch(again){view=null;back(workshopReason(again,refused));}
   }
  });
  if(!view)return;
  show(refused??t('已按新的选择重新预览。'));
  if(refused)return tell(refused);
  scroller.scrollTop=top;
  content.querySelector('[data-wk-choice="'+key+'"]').focus({preventScroll:true});
 }
 // A cancelled refinement is still unwinding in the job. Wait for it before reading again.
 function load(next,message='',refine=false){
  ui.run(refine?t('正在提炼月材料…'):t('正在核对陪伴记忆…'),async(signal,progress)=>{
   await busy;
   let note=message;
   try{
    if(refine){
     busy=months.run(view,signal,progress).then(why=>why||t('已提炼，请逐月核对。'),
      error=>workshopReason(error,t('月材料未能提炼。已发出的请求可能计费。')));
     note=await busy;
    }
    return {note,view:await bridge.companionSeedPreview(project,next)};
   }catch(error){return {error};}
  },result=>{
   if(result.error)return back(workshopReason(result.error,t('无法读取陪伴记忆，请核对已接受的候选。')));
   view=result.view;choices=next;show(result.note);
  },text=>refine?load(choices,text):view?show(text):back(text),'',refine);
 }
 load(choices);
}

function workshopMemoryNotice(value){
 switch(value){
  case '有多个日期，事件时间不确定':return t('有多个日期，事件时间不确定');
  case '未明示事件日期':return t('未明示事件日期');
  case '日历日期无效':return t('日历日期无效');
  case '日期缺少原话依据':return t('日期缺少原话依据');
  case '时间线未采用或已排除':return t('时间线未采用或已排除');
  case '工作原文，仅可明确选择写入工作日档':return t('工作原文，仅可明确选择写入工作日档');
  case '没有双方同意的共同约定':return t('没有双方同意的共同约定');
  case '时间异常候选，尚未发生':return t('时间异常候选，尚未发生');
  case '今天尚未结束':return t('今天尚未结束');
  case '未确认时区':return t('未确认时区');
  case '本次排除':return t('本次排除');
  case '来自所选日档':return t('来自所选日档');
  case '原话明示日期，已确认本地时区':return t('原话明示日期，已确认本地时区');
  case '本地日期索引':return t('本地日期索引');
  case '按日期提炼，请逐条核对':return t('按日期提炼，请逐条核对');
  case '月索引超过 3000 字符，需先提炼或排除该月':return t('月索引超过 3000 字符，需先提炼或排除该月');
  case '缺少关系说明或待确认的关系提议，仅留工程':return t('缺少关系说明或待确认的关系提议，仅留工程');
  case '未采用配套月材料，仅留工程':return t('未采用配套月材料，仅留工程');
  case '请确认当前本地时区':return t('请确认当前本地时区');
  case '条目已变化，请重新预览':return t('条目已变化，请重新预览');
  case '事件日期已变化，请重新预览':return t('事件日期已变化，请重新预览');
  case '月份已变化，请重新预览':return t('月份已变化，请重新预览');
  case '选择、工程或日期已变化，请重新预览':return t('选择、工程或日期已变化，请重新预览');
  case '请先处理预览中的超限或缺失月材料':return t('请先处理预览中的超限或缺失月材料');
  case '待确认提议超过 8 条':return t('待确认提议超过 8 条');
  case '迁移来源超过 8 条，请减少采用或待确认项':return t('迁移来源超过 8 条，请减少采用或待确认项');
  case '迁移来源总计超过 12000 字符':return t('迁移来源总计超过 12000 字符');
  case '陪伴角色未能新建':return t('陪伴角色未能新建');
  case '没有待提炼的月材料':return t('没有待提炼的月材料');
  case '月材料调用预算无效':return t('月材料调用预算无效');
  case '预览已替换':return t('预览已替换');
  default:return workshopConfidence(value);
 }
}

function workshopReportText(value){
 switch(value){
  case '追踪器无法解析，请保留原始文件。':return t('追踪器无法解析，请保留原始文件。');
  case '仅处理卡文，头像、素材和原容器请保留在原文件中。':return t('仅处理卡文，头像、素材和原容器请保留在原文件中。');
  case '作者笔记不写入卡文，请保留原件。':return t('作者笔记不写入卡文，请保留原件。');
  case '头像未随卡文导出，请保留原图。':return t('头像未随卡文导出，请保留原图。');
  case '已略去未选用的机制，请检查正文是否还提到相关规则。':return t('已略去未选用的机制，请检查正文是否还提到相关规则。');
  case '仅生成 V2 投影，V3 原件与资源清单保留':return t('仅生成 V2 投影，V3 原件与资源清单保留');
  case '分段索引已过期，保留原始正文':return t('分段索引已过期，保留原始正文');
  case '此子项仅保留在原件':return t('此子项仅保留在原件');
  case '未知版本的公共扩展原样保留，未启用':return t('未知版本的公共扩展原样保留，未启用');
  case '未知版本的公共扩展仅保留在原件':return t('未知版本的公共扩展仅保留在原件');
  case '未知顶层材料保存在原件':return t('未知顶层材料保存在原件');
  case '原始材料保存在工程中':return t('原始材料保存在工程中');
  case '受限私人材料已隔离':return t('受限私人材料已隔离');
  case '私人字段保存在工程中':return t('私人字段保存在工程中');
  case '原始字段隔离在工程中':return t('原始字段隔离在工程中');
  case '原始字段未进入卡':return t('原始字段未进入卡');
  case '分段正文需明确为文字':return t('分段正文需明确为文字');
  case '已采用独立的剧情场景正文，此段未并入，保留在工程中':return t('已采用独立的剧情场景正文，此段未并入，保留在工程中');
  case '剧情场景分段需明确为文字':return t('剧情场景分段需明确为文字');
  case '字段需要有效文字':return t('字段需要有效文字');
  case '字段需要文字列表':return t('字段需要文字列表');
  case '旧端：材料已保留、未生效':return t('旧端：材料已保留、未生效');
  case '头像原件保留在工程，JSON 不携带图像':return t('头像原件保留在工程，JSON 不携带图像');
  case '世界书源记录保留在工程':return t('世界书源记录保留在工程');
  case '稀疏语言与多余尾项保存在工程中':return t('稀疏语言与多余尾项保存在工程中');
  case '分段索引已过期，请根据当前正文重新确认':return t('分段索引已过期，请根据当前正文重新确认');
  case '原扩展是未知版本，本项未写入卡，保留在工程中':return t('原扩展是未知版本，本项未写入卡，保留在工程中');
  case '关系种子尚未确认':return t('关系种子尚未确认');
  case 'OD 开场需要文字条目':return t('OD 开场需要文字条目');
  case '采用 OD 开场；独立 V2 开场保留在工程中':return t('采用 OD 开场；独立 V2 开场保留在工程中');
  case '此原生字段没有已确认的 OD 对应位置，原文保留在工程中':return t('此原生字段没有已确认的 OD 对应位置，原文保留在工程中');
  case '01 采用 OD APD，独立 V2 正文保留在工程中':return t('01 采用 OD APD，独立 V2 正文保留在工程中');
  case '适配字段需要文字':return t('适配字段需要文字');
  case '可选人格材料需要手工指定':return t('可选人格材料需要手工指定');
  case '阈值需手工设置，已生成 Text 占位和操作单':return t('阈值需手工设置，已生成 Text 占位和操作单');
  case '数字来源缺失或为不支持的计算字段':return t('数字来源缺失或为不支持的计算字段');
  case '同名 key 会被跳过，请手工合并引用':return t('同名 key 会被跳过，请手工合并引用');
  case '追加模式需要手工合并全局设置':return t('追加模式需要手工合并全局设置');
  case '外部运行能力或采用选择尚未确认，定义留作材料':return t('外部运行能力或采用选择尚未确认，定义留作材料');
  case '同一字段有多个写入来源':return t('同一字段有多个写入来源');
  case '字段定义保留，外部追踪未启用':return t('字段定义保留，外部追踪未启用');
  case '结算时点未映射，已关闭追踪器':return t('结算时点未映射，已关闭追踪器');
  case '规则材料保留，目标未验证':return t('规则材料保留，目标未验证');
  case '提示位置需人工核对':return t('提示位置需人工核对');
  case '开场逐份输出，语言与用途保留在工程':return t('开场逐份输出，语言与用途保留在工程');
  case '语言索引需人工核对':return t('语言索引需人工核对');
  case '保留世界书规则，目标触发语义需核对':return t('保留世界书规则，目标触发语义需核对');
  case '保留原始规则，目标插入条件需核对':return t('保留原始规则，目标插入条件需核对');
  case '保留兼容材料，执行需本机许可':return t('保留兼容材料，执行需本机许可');
  case '资源缺失，保留原引用':return t('资源缺失，保留原引用');
  case '请确认隐藏信息已排除':return t('请确认隐藏信息已排除');
  case 'RP 模式不能携带陪伴关系种子':return t('RP 模式不能携带陪伴关系种子');
  case '超出目标文字限额':return t('超出目标文字限额');
/*@if:site*/
  case '个人卡超过上传到小站的上限（4 MiB），请精简个人卡副本':return t('个人卡超过上传到小站的上限（4 MiB），请精简个人卡副本');
/*@else*/
  case '个人卡超过上限（4 MiB），请精简个人卡副本':return t('个人卡超过上限（4 MiB），请精简个人卡副本');
/*@endif*/
  case '文件超出容量，请精简副本':return t('文件超出容量，请精简副本');
  default:return value;
 }
}
