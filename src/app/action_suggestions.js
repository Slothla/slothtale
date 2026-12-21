// Only this reserved comment belongs to SlothTale. Keep the archived message
// intact, including on version changes and after the conversation opts out.
// Escape the delimiter in inline JS so HTML's script tokenizer stays in data mode.
const actionOpen='\x3c!--sloth-actions';
const actionInstruction='在回复末尾另起一行，用 '+actionOpen+' 开始，用 --> 结束，两个标记各占一行。中间用对话语言写 3～5 条贴合当前剧情与文风的下一步建议，每行一句玩家要做的动作或要说的话，不加编号，标记外不加任何相关说明。';
function parseActionSuggestions(raw,streaming=false){
 const opener=actionOpen,close='-->';
 let body='',start=0,items=[];
 for(;;){
  const at=raw.indexOf(opener,start);
  if(at<0)break;
  const after=at+opener.length;
  body+=raw.slice(start,at);
  // Similar comments, including longer names, are ordinary card content.
  if(after<raw.length&&!/[\r\n]/.test(raw[after])&&!raw.startsWith(close,after)){
   body+=opener;start=after;continue;
  }
  const end=raw.indexOf(close,after);
  if(end<0)return {body:body.trimEnd(),items:[]};
  items=raw.slice(after,end).split(/\r\n?|\n/).map(line=>line.trim()).filter(Boolean).slice(0,5);
  start=end+close.length;
 }
 let tail=raw.slice(start);
 if(streaming){
  const at=tail.lastIndexOf('<');
  if(at>=0&&opener.startsWith(tail.slice(at)))tail=tail.slice(0,at);
 }
 if(start&&!tail.trim())return {body:body.trimEnd(),items};
 return {body:body+tail,items:[]};
}
function actionReplyBody(chat,text,partial=false){
 return !chat?.companion&&typeof text==='string'&&(partial||text.includes(actionOpen))
  ?parseActionSuggestions(text,partial).body:text;
}
function actionMessageBody(chat,m){
 return m?.role==='assistant'&&m.kind!=='greeting'?actionReplyBody(chat,m.content,m.partial&&actionsEnabled(chat)):m?.content;
}
function actionHistory(chat,rows){
 if(chat.companion)return rows;
 return rows.map(m=>{
  const content=actionMessageBody(chat,m);
  return content===m.content?m:{...m,content};
 });
}
function actionsEnabled(chat){
 return chat?.actionSuggestions===true&&!chat.companion&&!chat.sourceTranscript;
}

// Outermost prompt hook, after depth prompts, scene layout and script injections.
const promptBeforeActions=promptMessages;
promptMessages=function(chat,options={}){
 const messages=promptBeforeActions(chat,options);
 if(!actionsEnabled(chat))return messages;
 const assembly=tavernAssemblyV025.get(chat);
 if(assembly)assembly.blocks.push({id:'行动推荐',index:messages.length,role:'system',layer:'D',stability:'每轮变化',text:actionInstruction});
 messages.push({role:'system',content:actionInstruction});
 return messages;
};

function renderActionSuggestions(list,chat){
 // Windowed rendering reuses old rows even when the most recent ID changes.
 const last=chat.messages.at(-1);
 const target=actionsEnabled(chat)&&last?.role==='assistant'&&last.kind!=='greeting'
  ?list.querySelector('.bubble-row[data-message-id="'+CSS.escape(last.id)+'"]>.bubble'):null;
 for(const group of list.querySelectorAll('.bubble-row>.bubble>.action-suggestions')){
  if(group.parentElement!==target)group.remove();
 }
 if(!target||target.querySelector(':scope>.action-suggestions'))return;
 const {items}=parseActionSuggestions(last.content);
 if(!items.length)return;
 const group=wsEl(target,'div',null,'action-suggestions');
 target.querySelector(':scope>.content').after(group);
 group.setAttribute('role','group');group.setAttribute('aria-label','行动推荐');
 for(const line of items){
  const button=wsEl(group,'button',line);button.type='button';
  button.onclick=()=>{
   const box=$('messageBox');
   box.value+=(box.value&&!box.value.endsWith('\n')?'\n':'')+line;
   box.dispatchEvent(new Event('input',{bubbles:true}));box.focus();
  };
 }
}
