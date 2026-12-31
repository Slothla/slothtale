// Only this reserved comment belongs to SlothTale. Keep the archived message
// intact, including on version changes and after the conversation opts out.
// Escape the delimiter in inline JS so HTML's script tokenizer stays in data mode.
const actionOpen='\x3c!--sloth-actions';
const actionInstruction='在回复末尾另起一行，用 '+actionOpen+' 开始，用 --> 结束，两个标记各占一行。中间用对话语言写 3～5 条贴合当前剧情与文风、玩家能直接发送的下一条输入，每行一条，一两句话，动作和台词都可以。台词放进引号里直接说，不写「问她……」「告诉她……」这类转述。各条走不同方向，如顺从、对抗、转移话题、试探，不要把同一个意思换几种说法。不加编号，标记外不加任何相关说明。';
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

const inputStyles=[['','跟着我的写法'],['i-you','我 → 你'],['i-them','我 → 她/他'],['third','第三人称']];
function explicitInputStyle(chat){
 return inputStyles.find(([value])=>value===chat.inputStyle)?.[0]||'';
}
function inferInputStyle(history,player,character){
 const narrative=history.filter(m=>m.role==='user'&&!m.auto).slice(-3)
  .map(m=>String(m.content||'').replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g,' ')).join('\n');
 const first=narrative.includes('我'),named=!!player&&narrative.includes(player);
 const second=narrative.includes('你'),other=/她|他/.test(narrative)||!!character&&narrative.includes(character);
 if(first===named||second)return 'i-you';
 if(named)return 'third';
 return other?'i-them':'i-you';
}

// Outermost prompt hook, after depth prompts, scene layout and script injections.
const promptBeforeActions=promptMessages;
promptMessages=function(chat,options={}){
 const messages=promptBeforeActions(chat,options);
 if(chat.companion||chat.sourceTranscript)return messages;
 const explicit=explicitInputStyle(chat),enabled=actionsEnabled(chat);
 if(!explicit&&!enabled)return messages;
 let assembly=tavernAssemblyV025.get(chat);
 if(options.preview&&!assembly){
  assembly={messages,blocks:[]};
  tavernAssemblyV025.set(chat,assembly);
 }
 function append(id,text){
  if(assembly)assembly.blocks.push({id,index:messages.length,role:'system',layer:'D',stability:'dynamic',text});
  messages.push({role:'system',content:text});
 }
 const player=personaFor(chat).name,character=replyRole(chat).name;
 const style=explicit||inferInputStyle(ContextWindow.tail(chat,chat.contextWindow?.startId),player,character);
 const subject=style==='third'?player:'我';
 const object=style==='i-you'?'『你』':'『'+character+'』或『她/他』';
 if(explicit)append('我的输入写法','玩家的输入里，『'+subject+'』指玩家（'+player+'），'+object+'指角色（'+character+'）。');
 if(enabled)append('回复推荐',actionInstruction+'用『'+subject+'』指玩家（'+player+'），用'+object+'指角色（'+character+'）。');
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
 group.setAttribute('role','group');group.setAttribute('aria-label',t('回复推荐'));
 for(const line of items){
  const button=wsEl(group,'button',line);button.type='button';
  button.onclick=()=>{
   const box=$('messageBox');
   box.value+=(box.value&&!box.value.endsWith('\n')?'\n':'')+line;
   box.dispatchEvent(new Event('input',{bubbles:true}));box.focus();
  };
 }
}
