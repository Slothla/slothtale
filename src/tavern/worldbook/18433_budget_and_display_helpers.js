function tavernWorldBudgetV027(c=currentCharacter){
 const value=Number(tavernPrefsV025(c).worldBudgetChars);
 return Number.isInteger(value)&&value>=0&&value<=2000000&&tavernPrefsV025(c).worldBudgetChars!=null?value:tavernDefaultWorldBudgetV027;
}
function renderWorldBudgetAdjustmentV030(parent,item,role=currentCharacter){
 if(!item||!Number.isFinite(item.demand))return;
 if(item.demand>2000000){wsEl(parent,'p',t('常驻条目超过世界书预算上限，需要精简条目。'),'help');return;}
 if(!role||!Number.isSafeInteger(item.suggested)||item.suggested<=item.budget)return;
 const target=item.suggested,label=t('{n} 字',{n:fmtNumber(target)});
 wsEl(parent,'p',t("建议把预算调到 {label}。",{label}),'help');
 const adjust=wsButton(parent,t("一键调整到 {label}",{label}),async()=>{
  if(!idle())return;
  const chat=currentChat;
  await tavernSaveRoleV025(role,latest=>{
   if(tavernWorldBudgetV027(latest)<target)latest.tavern={...tavernPrefsV025(latest),worldBudgetChars:target};
  });
  if(chat&&chat===currentChat&&chat.characterId===role.id){
   const world=tavernWorldTurnV025(chat);
   renderDiagnosticsV028(chat,[...(world?.warnings||[]),...regexDiagnosticRowsV0301(chat,currentCharacter)]);
  }
  adjust.disabled=true;adjust.textContent=t("已调整到 {label}",{label});
 });
}
function importedWorldBudgetWarningV031(role){
 if(tavernWorldModeV025(role,null)==='librarian')return null;
 const budget=tavernWorldBudgetV027(role);
 const world=TavernWorldbookV025.evaluate({entries:tavernWorldEntriesV025(role),reportConstantBudget:true,maxChars:budget,constantMaxChars:budget});
 return world.warnings.find(row=>row.code==='constant_budget_overflow')||null;
}
function importWorldBudgetNoticeV030(role){
 const warning=importedWorldBudgetWarningV031(role);
 if(!warning)return;
 const host=document.createElement('section');host.className='banner warning';host.setAttribute('role','status');
 wsEl(host,'p',t('导入完成：常驻世界书超过当前预算。'));
 renderWorldBudgetAdjustmentV030(host,warning,role);
 $('wsPage').prepend(host);
}
function tavernShowWorldBudgetV027(body,world){
 for(const item of world?.warnings||[])if(item.code==='constant_budget_overflow'){
  wsEl(body,'p',item.message,'help');renderWorldBudgetAdjustmentV030(body,item);
 }
 if(!world?.budgetDropped?.length&&!world?.templateSkipped?.length)return;
 const detail=wsEl(body,'details',null,'advanced');
 wsEl(detail,'summary',t('世界书未发送条目'));
 for(const item of world.budgetDropped||[])wsEl(detail,'p',t('{title} · {n} 字 · 超过预算',{title:item.title,n:fmtNumber(item.chars,{useGrouping:false})}),'help');
 for(const item of world.templateSkipped||[])wsEl(detail,'p',t('{title} · 包含未支持的 EJS 模板',{title:item.title}),'help');
}


const tavernPanelRootsV027=new Set(['article','aside','details','div','figure','footer','form','header','html','main','nav','section','table','style','script','ul','ol','h1','h2','h3','h4']);
const tavernVoidTagsV027=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);

function tavernHtmlEndV027(text,start){
 const tokens=/<\/?([a-z][\w:-]*)\b(?:[^"'><]|"[^"]*"|'[^']*')*>|<!--[\s\S]*?-->/gi;
 tokens.lastIndex=start;
 const stack=[];
 for(let token;(token=tokens.exec(text));){
  if(!token[1])continue;
  const name=token[1].toLowerCase();
  if(token[0][1]==='/'){
   const at=stack.lastIndexOf(name);
   if(at>=0)stack.length=at;
  }else if(!tavernVoidTagsV027.has(name)&&!token[0].endsWith('/>')){
   stack.push(name);
   if(name==='script'||name==='style'){
    const end=new RegExp('</'+name+'\\s*>','gi');end.lastIndex=tokens.lastIndex;
    const close=end.exec(text);if(!close)return 0;
    tokens.lastIndex=end.lastIndex;stack.pop();
   }
  }
  if(!stack.length)return tokens.lastIndex;
  if(stack.length>64)return 0;
 }
 return 0;
}
function tavernDisplayPartsV027(text,regions){
 const candidates=[],panels=[],children=/(?:^|\n)[ \t]*```[ \t]*(html)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*(?=\r?\n|$)|<([a-z][\w:-]*)\b/gi;
 for(let hit;(hit=children.exec(text));){
  const at=hit.index;
  let end=children.lastIndex;
  if(hit[2]!=null){
   if(!hit[1]&&!/^\s*(?:<!doctype\b|<[a-z]+\b)/i.test(hit[2]))continue;
  }else{
   const root=hit[3]?.toLowerCase();
   if(!tavernPanelRootsV027.has(root))continue;
   end=tavernHtmlEndV027(text,at);
   if(!end)continue;
  }
  const html=hit[2]??text.slice(at,end);
  const approved=hit[2]!=null||regions.some(([a,b])=>a<=at&&b>at)||MizukiPluginFormatV026.frontend(html);
  const prior=candidates.at(-1),gap=prior?text.slice(prior.end,at):'';
  if(prior&&!hit[2]&&!prior.fenced&&!gap.trim()){
   prior.html+=gap+html;prior.end=end;prior.approved||=approved;
  }else candidates.push({at,end,html,approved,fenced:hit[2]!=null});
  children.lastIndex=end;
 }
 let offset=0;
 for(const {at,end,html,approved} of candidates){
  if(!approved)continue;
  panels.push({plain:text.slice(offset,at),html,at,end});offset=end;
 }
 return {panels,rest:text.slice(offset)};
}
function tavernRemoveRepeatedHeadingV027(text,html){
 const title=html.match(/<h[1-6]\b[^>]*>\s*([^<>\n]{1,60})\s*<\/h[1-6]>|<summary\b[^>]*>\s*([^<>\n]{1,60})\s*<\/summary>/i);
 if(!title)return text;
 const lines=text.trimEnd().split('\n'),last=lines.at(-1)?.trim().replace(/^#{1,6}\s+|^\*\*|\*\*$/g,'');
 return last===(title[1]||title[2]).trim()?lines.slice(0,-1).join('\n'):text;
}
