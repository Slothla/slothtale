/* v0.25: a deliberately small, data-only Quick Reply / command parser.
 * Source formats: SillyTavern QuickReplySet.js and QuickReply.js (release).
 * This module never executes JavaScript, STscript closures, or automatic hooks.
 */
(function(root){
 'use strict';
 const COMMANDS=Object.freeze({send:'发送文字',continue:'继续生成',reroll:'重写最后回复',regen:'重写最后回复',photo:'打开拍照',roll:'掷骰',setvar:'设置对话变量',getvar:'读取对话变量',addvar:'增加变量',incvar:'变量加一',echo:'本地提示'});
 const string=v=>typeof v==='string'?v:'';
 const clone=v=>JSON.parse(JSON.stringify(v));
 function commandName(text){return /^\s*\/([A-Za-z][\w-]*)(?=\s|\||$)/.exec(string(text))?.[1]?.toLowerCase()||'';}
 function splitCommands(text){
  const out=[];let part='',quote='',escaped=false,macro=0;
  for(let i=0;i<text.length;i++){
   const ch=text[i];
   if(escaped){part+=ch==='|'?'\uE025':('\\'+ch);escaped=false;continue;}
   if(ch==='\\'){escaped=true;continue;}
   if(ch==='"'||ch==="'"){if(quote===ch)quote='';else if(!quote&&(i===0||/[\s=|]/.test(text[i-1])))quote=ch;part+=ch;continue;}
   if(!quote&&text.slice(i,i+2)==='{{'){macro++;part+='{{';i++;continue;}
   if(!quote&&macro&&text.slice(i,i+2)==='}}'){macro--;part+='}}';i++;continue;}
   const newline=ch==='\n'&&/^\s*\/[A-Za-z]/.test(text.slice(i+1));
   if(!quote&&!macro&&(ch==='|'||newline)){if(part.trim())out.push(part.trim());part='';continue;}
   part+=ch;
  }
  if(escaped)part+='\\';if(part.trim())out.push(part.trim());
  return out.map(x=>x.replace(/\uE025/g,'|'));
 }
 function parse(text){
  text=string(text);const name=commandName(text);
  if(!Object.hasOwn(COMMANDS,name))return {isCommand:false,unknown:/^\s*\//.test(text),commands:[]};
  if(/\{:[\s\S]*|:\}|\|\||\$\(/.test(text))return {isCommand:true,commands:[],error:'不支持 STscript 条件、循环、闭包或双管道。'};
  const segments=splitCommands(text),commands=[];
  if(segments.length>64)return {isCommand:true,commands:[],error:'一次最多执行 64 条快捷命令。'};
  for(const segment of segments){
   const n=commandName(segment);
   if(!Object.hasOwn(COMMANDS,n))return {isCommand:true,commands:[],error:'不支持的命令：'+(n?'/'+n:segment.slice(0,40))};
   commands.push({name:n,arg:segment.replace(/^\s*\/[\w-]+(?:\s+|$)/,'')});
  }
  return {isCommand:true,commands};
 }
 function variableArgument(text,needsKey=false){
  const raw=string(text).trim(),re=needsKey?/^key=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s]+))(?:\s+([\s\S]*))?$/:/^(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s]+))(?:\s+([\s\S]*))?$/;
  const match=re.exec(raw);if(!match)throw Error(needsKey?'格式：/setvar key=名字 值':'请填写变量名。');
  const name=(match[1]??match[2]??match[3]??'').replace(/\\([\\"'])/g,'$1');
  if(!name||name.length>200||['__proto__','prototype','constructor'].includes(name))throw Error('变量名无效。');
  return {name,value:match[4]??''};
 }
 function normalize(row,index=0){
  row=row&&typeof row==='object'?row:{};
  const content=string(row.content??row.message),parsed=parse(content);
  const reasons=[];
  if(parsed.error)reasons.push(parsed.error);
  if(parsed.unknown)reasons.push('不支持的 STscript 命令：/'+(commandName(content)||'?'));
  if(/\{:[\s\S]*|:\}/.test(content))reasons.push('不支持 STscript 闭包。');
  const automatic=Object.keys(row).filter(k=>/^(executeOn|executeBeforeGeneration)/.test(k)&&!!row[k]);
  return {id:String(row.id??('qr-'+index)),label:string(row.label)||'快捷回复 '+(index+1),title:string(row.title),content,
   behavior:['send','fill','insert'].includes(row.behavior)?row.behavior:'send',hidden:row.hidden===true||row.isHidden===true,
   disabled:row.disabled===true||!!reasons.length,disabledReason:reasons.join('；')||string(row.disabledReason),
   ...(automatic.length?{ignoredAutoTriggers:automatic}:{}),...(row.source?{source:clone(row.source)}:{})};
 }
 function importCollection(input){
  const data=typeof input==='string'?JSON.parse(input):input;
  const sets=Array.isArray(data)?(data.every(x=>x&&Array.isArray(x.qrList))?data:[{name:'导入的快捷回复',qrList:data}]):[data];
  const buttons=[],warnings=[];
  for(const set of sets){
   if(!set||typeof set!=='object'||!Array.isArray(set.qrList??set.buttons))throw Error('请选择酒馆 Quick Reply 集合 JSON（qrList）或本包导出的快捷回复。');
   const list=set.qrList??set.buttons;
   for(const [index,raw] of list.entries()){
    const row=normalize({...raw,behavior:raw.behavior||(set.disableSend?'fill':'send')},buttons.length);
    row.id='qr-'+buttons.length+'-'+String(raw.id??index);row.source={set:clone(set),row:clone(raw)};delete row.source.set.qrList;delete row.source.set.buttons;
    row.injectInput=set.injectInput===true;row.placeBeforeInput=set.placeBeforeInput===true;
    if(row.disabledReason)warnings.push(row.label+'：已禁用，'+row.disabledReason);
    if(row.ignoredAutoTriggers?.length)warnings.push(row.label+'：自动触发未启用（'+row.ignoredAutoTriggers.join('、')+'）');
    if(raw.contextList?.length)warnings.push(row.label+'：上下文菜单绑定未启用，原值保留。');
    buttons.push(row);
   }
  }
  return {buttons,warnings};
 }
 const api={COMMANDS,commandName,splitCommands,parse,variableArgument,normalize,importCollection};
 root.TavernQuickRepliesV025=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis==='object'?globalThis:this);
