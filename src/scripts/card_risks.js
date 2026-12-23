// 名称取自酒馆助手文档的世界书、正则、聊天和脚本接口及 SillyTavern 的
// public/scripts/st-context.js。升级时核对 mizuki-tavern-helper.js 的 api、
// 沙箱加载插件后的全局覆盖和 getContext 返回字段，运行 script-risk-scan.test.cjs。
const cardScriptApi={
 helper:[
  'getWorldbook','getWorldbookNames','getGlobalWorldbookNames','getCharWorldbookNames','getChatWorldbookName',
  'getOrCreateChatWorldbook','createWorldbook','deleteWorldbook','replaceWorldbook','updateWorldbookWith',
  'createWorldbookEntries','deleteWorldbookEntries','rebindCharWorldbooks','rebindGlobalWorldbooks','rebindChatWorldbook',
  'getTavernRegexes','replaceTavernRegexes','updateTavernRegexesWith','isCharacterTavernRegexesEnabled','formatAsTavernRegexedString',
  'getTavernHelperVersion','getScriptButtons','replaceScriptButtons','getButtonEvent','getScriptId','getIframeName',
  'getVariables','getChatMessages','createChatMessages','getCharacter','generate','generateRaw','getPreset',
  'registerVariableSchema','stopGenerationById','stopAllGeneration'
 ],
 provided:[
  'getVariables','getVariablesAsync','replaceVariables','updateVariablesWith','insertVariables','insertOrAssignVariables',
  'deleteVariable','getAllVariables','getChatMessages','getChatMessagesAsync','getCurrentMessageId','getCurrentMessageIdAsync',
  'getLastMessageId','getLastMessageIdAsync','initializeGlobal','waitGlobalInitialized','refreshOneMessage',
  'setChatMessages','deleteChatMessages','createChatMessages','getCharacter','substitudeMacros','substituteMacros',
  'eventOn','eventOnce','eventMakeFirst','eventMakeLast','eventRemoveListener','eventClearEvent','eventClearListener',
  'eventClearAll','eventEmit','eventEmitAndWait','tavern_events','iframe_events','mizuki_events','injectPrompts',
  'uninjectPrompts','generate','triggerSlash','toastr','errorCatched'
 ],
 // 全局 registerVariableSchema 由沙箱补上。当前随包插件没有安装 SillyTavern.getContext。
 context:['chat','characters','characterId','name1','name2','chatMetadata','eventSource','eventTypes','extensionSettings',
  'getCurrentChatId','getRequestHeaders','saveChat','saveSettingsDebounced','saveMetadata','reloadCurrentChat',
  'generateQuietPrompt','generateRaw','addOneMessage','setExtensionPrompt','substituteParams','executeSlashCommandsWithOptions'],
 providedContext:[]
};
const cardImageHosts=['postimg.cc','postimg.org','postimages.org','imgur.com','catbox.moe','sm.ms','imgbb.com','ibb.co'];
function scanCardScriptRisks(card){
 const data=card.cardV2?.data||card.data||card,ext=data.extensions||{};
 const result={},missing=cardScriptApi.helper.filter(name=>!cardScriptApi.provided.includes(name));
 const helperCalls=new RegExp('\\b(?:(TavernHelper)\\s*\\??\\.\\s*)?('+missing.join('|')+')\\s*(?:\\?\\.)?\\(','g');
 const sites={},urls=new Map();
 let source,scriptText;
 function hit(kind){
  const row=result[kind]??={count:0};
  row.count++;
  if(kind!=='storage'&&kind!=='media'){
   const names=row.sources??=[];
   if(names.length<3&&!names.includes(source))names.push(source);
  }
  return row;
 }
 function parseExternal(url){
  if(!/^(?:(?:https?|wss?):)?\/\//i.test(url))return;
  let u;
  try{u=new URL(url.startsWith('//')?(globalThis.location?.protocol||'https:')+url:url);}catch{return;}
  if(u.origin===globalThis.location?.origin||/^(?:www\.)?w3\.org$/.test(u.hostname))return;
  return u;
 }
 function imageUrl(u){
  return /\.(?:png|jpe?g|webp|gif|avif)$/i.test(u.pathname)||cardImageHosts.some(h=>u.hostname===h||u.hostname.endsWith('.'+h));
 }
 function record(kind,host,image=false){
  const row=hit(kind);
  (sites[kind]??=new Set()).add(host);
  if(image)row.images=(row.images||0)+1;
 }
 function external(kind,url,image=false){
  const u=parseExternal(url);
  if(!u)return;
  // The literal pass already counts these images, including ones in markup.
  if(kind==='media'&&scriptText&&/^https?:/i.test(url)&&imageUrl(u))return;
  record(kind,u.hostname,image||kind==='media'&&imageUrl(u));
 }
 function call(kind,arg){
  // Literal relative paths stay local. An expression or interpolated host has no known destination.
  const literal=/^["'`]([^"'`\s<>]*)/.exec(arg);
  if(!literal||/^\$\{/.test(literal[1]))hit(kind);
  else external(kind,literal[1]);
 }
 function missingCall(name){
  const calls=hit('unsupported').calls??={};
  calls[name]=(calls[name]||0)+1;
 }
 function elementSource(tag,url){
  external(tag==='script'?'code':tag==='iframe'?'frame':'media',url,tag==='img');
 }
 function frameBase(value){
  const html=value.replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&(?:quot|#34);/gi,'"').replace(/&(?:apos|#39);/gi,"'");
  const base=/<base\b[^<>]*?\shref\s*=\s*["']?([^\s"'<>]+)/i.exec(html);
  if(base)external('frame',base[1]);
  return html;
 }
 function markup(text,embedded=false){
  for(const m of text.matchAll(/<(script|iframe|img|audio|video|source)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi)){
   const tag=m[1].toLowerCase();
   for(const a of m[2].matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)){
    const key=a[1].toLowerCase(),value=(a[2]??a[3]??a[4]).trim();
    if(tag==='iframe'&&key==='srcdoc'&&!embedded)markup(frameBase(value),true);
    if(key==='src'||(tag==='video'&&key==='poster'))elementSource(tag,value);
   }
  }
 }
 function literals(text){
  const candidates=new Set();
  for(const [raw] of text.matchAll(/https?:\/\/[^\s"'`<>\\)\]}]+/gi)){
   const u=parseExternal(raw.split(/&(?:quot|apos|lt|gt|#34|#39);/i,1)[0]);
   if(!u)continue;
   candidates.add(u.hostname);
   urls.set(u.hostname,(urls.get(u.hostname)||0)+1);
   if(imageUrl(u))record('media',u.hostname,true);
  }
  return candidates;
 }
 function inspect(label,text,script=false){
  if(typeof text!=='string'||!text)return;
  scriptText=script;
  source=typeof label==='string'?label.slice(0,80):'未命名';
  const candidates=script&&literals(text),beforeNetwork=result.network?.count||0,beforeFrame=result.frame?.count||0;
  for(const match of text.matchAll(/\b(?:window\s*\.\s*(?:parent|top)|(?:parent|top)\s*\.\s*document)\b/g))hit('host');
  for(const match of text.matchAll(/\b(?:localStorage|indexedDB)\b/g))hit('storage');
  for(const match of text.matchAll(/\bsetChatMessages?\s*(?:\?\.)?\s*\(/g))hit('editHistory');
  for(const match of text.matchAll(/\beval\s*\(|\bnew\s+Function\b/g))hit('code');
  for(const match of text.matchAll(/\b(import|importScripts|fetch|WebSocket|EventSource|sendBeacon)\s*\(\s*/g)){
   const arg=text.slice(match.index+match[0].length);
   if(match[1]==='import')external('code',/^["'`]([^"'`\s<>]+)/.exec(arg)?.[1]||'');
   else call(match[1]==='importScripts'?'code':'network',arg);
  }
  // Match open() to its XHR, without treating window.open as a request.
  if(text.includes('XMLHttpRequest')){
   const xhr=new Map();
   for(const m of text.matchAll(/\b(?:([\w$]+)\s*=\s*)?(?:new\s+)?\bXMLHttpRequest\b/g)){
    if(m[1])xhr.set(m[1],false);else hit('network');
   }
   for(const m of text.matchAll(/\b([\w$]+)\s*\.\s*open\s*\(\s*[^,()]*,\s*/g)){
    if(xhr.has(m[1])){call('network',text.slice(m.index+m[0].length));xhr.set(m[1],true);}
   }
   for(const opened of xhr.values())if(!opened)hit('network');
  }
  markup(text);
  for(const m of text.matchAll(/\.srcdoc\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/g))frameBase(m[1]??m[2]??m[3]);
  if(text.includes('createElement')){
   const elements=new Map();
   for(const m of text.matchAll(/\b([\w$]+)\s*=\s*document\.createElement\(\s*['"](iframe|script|img|audio|video)['"]\s*\)/gi))
    elements.set(m[1],m[2].toLowerCase());
   if(elements.size)for(const m of text.matchAll(/\b([\w$]+)\.src\s*=\s*["'`]([^"'`\s<>]+)/g)){
    const tag=elements.get(m[1]);
    if(tag)elementSource(tag,m[2]);
   }
  }
  for(const m of text.matchAll(/(?:\burl\(|!\[[^\[\]\n]*\]\()\s*["']?([^\s"')]+)/gi))external('media',m[1]);
  if(candidates?.size){
   function infer(kind){
    const hosts=sites[kind]??=new Set();
    for(const host of candidates)hosts.add(host);
    result[kind].inferred=true;
   }
   if(result.network?.count>beforeNetwork)infer('network');
   if(/<iframe\b|\bcreateElement\s*\(\s*['"`]iframe['"`]\s*\)/i.test(text)){
    if((result.frame?.count||0)===beforeFrame)hit('frame');
    infer('frame');
   }
  }
  const calls=text.replace(/\bSillyTavern\s*\??\.\s*getContext\s*\(\s*\)(?:\s*\??\.\s*(\w+))?/g,(_,field)=>{
   if(cardScriptApi.context.includes(field)){
    if(!cardScriptApi.providedContext.includes(field))missingCall('SillyTavern.getContext().'+field);
   }else if(!cardScriptApi.providedContext.length)missingCall('SillyTavern.getContext');
   return ' ';
  });
  for(const [,helper,name] of calls.matchAll(helperCalls)){
   if(name==='registerVariableSchema'&&!helper)continue;
   missingCall(name);
  }
 }
 const rows=value=>Array.isArray(value)?value:[];
 // Scan the full library, including disabled entries and folders beyond the runtime limits.
 for(const library of [ext.tavern_helper,ext.TavernHelper_scripts]){
  const pending=rows(library?.scripts??library).slice().reverse();
  while(pending.length){
   const s=pending.pop();
   if(s?.type==='folder'){
    const children=rows(s.scripts);
    for(let i=children.length-1;i>=0;i--)pending.push(children[i]);
   }else if(!s?.type||s.type==='script')inspect(s?.name||'未命名脚本',s?.content,true);
  }
 }
 for(const [i,r] of rows(ext.regex_scripts).entries()){
  if(typeof r?.findRegex==='string')literals(r.findRegex);
  inspect(r?.scriptName||r?.name||'正则 '+(i+1),r?.replaceString,true);
 }
 inspect('开场白',data.first_mes);
 for(const [i,value] of rows(data.alternate_greetings).entries())inspect('备选开场白 '+(i+1),value);
 for(const [i,e] of rows(data.character_book?.entries).entries())inspect(e?.name||e?.comment||'世界书 '+(i+1),e?.content);
 for(const key of ['description','personality','scenario','system_prompt','post_history_instructions','mes_example'])inspect(key,data[key]);
 inspect('深度注入',ext.depth_prompt?.prompt);
 for(const [kind,hosts] of Object.entries(sites)){
  result[kind].domains=[...hosts].slice(0,10).sort();
  if(hosts.size>=10)result[kind].domainCount=hosts.size;
 }
 if(urls.size)result.urls={count:urls.size,top:[...urls].sort((a,b)=>b[1]-a[1]).slice(0,10)};
 return result;
}
