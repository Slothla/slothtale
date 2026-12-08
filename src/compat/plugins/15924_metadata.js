/* Mizuki v0.26 plugin metadata. Parsing this file never executes a plugin. */
const MizukiPluginFormatV026=(()=>{
 'use strict';
 const MAX_FILE=2*1024*1024,MAX_TOTAL=12*1024*1024,MAX_PLUGINS=32;
 const bad=new Set(['__proto__','constructor','prototype']);
 const string=(v,n=240)=>typeof v==='string'?v.slice(0,n):'';
 function json(value,depth=0){
  if(depth>32)throw Error('数据嵌套过深。');
  if(value===null||typeof value==='boolean'||typeof value==='string')return value;
  if(typeof value==='number'&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(v=>json(v,depth+1));
  if(value&&typeof value==='object'){
   const out=Object.create(null);for(const [k,v] of Object.entries(value)){if(bad.has(k))throw Error('数据包含保留字段。');out[k]=json(v,depth+1);}return out;
  }
  throw Error('只接受 JSON 数据。');
 }
 function parse(code,source='文件'){
  if(typeof code!=='string'||new TextEncoder().encode(code).length>MAX_FILE)throw Error('每个插件最多 2 MB。');
  const found=/^\uFEFF?\s*\/\*\s*mizuki-plugin\s*\r?\n([\s\S]*?)\*\//.exec(code);
  if(!found||found[1].length>16384)throw Error('插件开头缺少 mizuki-plugin JSON 清单。');
  let raw;try{raw=json(JSON.parse(found[1]));}catch{throw Error('插件清单不是有效 JSON。');}
  if(!raw||Array.isArray(raw)||!/^[-a-z0-9][a-z0-9._-]{0,79}$/.test(raw.id||''))throw Error('插件 id 无效。');
  for(const key of ['name','version','description','license'])if(typeof raw[key]!=='string'||!raw[key].trim())throw Error('插件缺少 '+key+'。');
  if(raw.mizukiApi!==1)throw Error('插件需要未支持的 SlothTale 接口版本。');
  for(const key of ['provides','requires'])if(raw[key]!==undefined&&(!Array.isArray(raw[key])||raw[key].length>32||raw[key].some(x=>typeof x!=='string'||!/^[-a-zA-Z0-9_$:.]{1,80}$/.test(x))))throw Error('插件 '+key+' 无效。');
  const manifest={id:raw.id,name:string(raw.name,120),version:string(raw.version,60),mizukiApi:1,description:string(raw.description,2000),license:string(raw.license,200),provides:raw.provides||[],requires:raw.requires||[]};
  return {id:manifest.id,manifest,code,bytes:new TextEncoder().encode(code).length,source:string(source,300),enabled:true,installedAt:new Date().toISOString()};
 }
 function backup(value){
  if(value===undefined)return null;
  if(!Array.isArray(value)||value.length>MAX_PLUGINS)throw Error('备份插件列表超过限制或格式无效。');
  let bytes=0;const ids=new Set();return value.map(v=>{const p=parse(v?.code,'备份恢复');bytes+=p.bytes;if(bytes>MAX_TOTAL||ids.has(p.id))throw Error('备份插件过大或 id 重复。');ids.add(p.id);return {...p,enabled:false,restoredAt:new Date().toISOString()};});
 }
 function scripts(card){
  const ext=card?.cardV2?.data?.extensions||card?.data?.extensions||card?.extensions||{},helper=ext.tavern_helper;
  const out=[],seen=new Set();
  function visit(rows,parent=true,depth=0){if(!Array.isArray(rows)||depth>8)return;
   for(const [i,row] of rows.entries()){
    if(!row||typeof row!=='object'||out.length>=64)continue;
    const enabled=parent&&row.enabled!==false;
    if(row.type==='folder'){visit(row.scripts,enabled,depth+1);continue;}
    if(row.type&&row.type!=='script')continue;
    if(typeof row.content!=='string')continue;
    let id=string(row.id||('script-'+depth+'-'+i),120);while(seen.has(id))id+='-';seen.add(id);
    out.push({id,name:string(row.name||'未命名脚本',120),code:row.content,enabled,source:'角色卡 · tavern_helper',bytes:new TextEncoder().encode(row.content).length,info:string(row.info,1000)});
   }
  }
  visit(Array.isArray(helper)?helper:helper?.scripts);
  const legacy=ext.TavernHelper_scripts;
  visit(Array.isArray(legacy)?legacy:legacy?.scripts);
  return out;
 }
 function textFields(card){const data=card?.cardV2?.data||card?.data||card||{};return [data.description,data.personality,data.scenario,data.first_mes,data.system_prompt,data.post_history_instructions,...(Array.isArray(data.alternate_greetings)?data.alternate_greetings:[]),...(Array.isArray(data.character_book?.entries)?data.character_book.entries.map(e=>e.content):[]),...(Array.isArray(data.extensions?.regex_scripts)?data.extensions.regex_scripts.map(r=>r.replaceString):[]),...scripts(card).map(s=>s.code)].filter(x=>typeof x==='string');}
 function domains(card){
  const origins=new Set(),add=value=>{try{const u=new URL(value);if(!u.username&&!u.password)origins.add(u.origin);}catch{}};
  const scan=text=>{
   for(const hit of text.matchAll(/(?:\bfetch\s*\(|\$\.(?:get|post|ajax|getScript|getJSON)\s*\(|\.open\(\s*['"][A-Z]+['"]\s*,|\burl\s*:)\s*['"`](https?:\/\/[^'"\s`<>]+)['"`]/gi))add(hit[1]);
  };
  for(const field of textFields(card)){
   for(const hit of field.matchAll(/<(?:script|img)\b[^>]*?\bsrc\s*=\s*(['"])(https?:\/\/[^'"\s<>]+)\1|<link\b[^>]*?\bhref\s*=\s*(['"])(https?:\/\/[^'"\s<>]+)\3/gi))add(hit[2]||hit[4]);
   for(const hit of field.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi))scan(hit[1]);
  }
  for(const script of scripts(card))scan(script.code);
  return [...origins].sort().slice(0,100);
 }
 function frontend(text){return typeof text==='string'&&(/<script\b/i.test(text)||/\bon\w+\s*=/i.test(text));}
 function html(text){
  const blocks=[...String(text||'').matchAll(/```(?:html|HTML)\s*\n([\s\S]*?)```/g)];
  return blocks.length?blocks.map(m=>m[1]).join('\n'):String(text||'');
 }
 function resolve(installed,character){
  const available=installed.filter(p=>p.enabled),wanted=new Set(character?.scriptPluginsV026||[]),warnings=[];
  if(scripts(character).length){const helper=available.find(p=>p.manifest.provides.includes('tavern-helper'));if(helper)wanted.add(helper.id);else warnings.push('需要酒馆助手兼容插件。请在设置 → 插件中安装并启用。');}
  const result=[],visiting=new Set(),done=new Map();
  function add(id){if(done.has(id))return done.get(id);if(visiting.has(id)){warnings.push('插件依赖存在循环：'+id);return false;}const p=available.find(p=>p.id===id);if(!p){warnings.push('缺少或未启用插件：'+id);return false;}visiting.add(id);let ok=true;for(const requirement of p.manifest.requires||[]){const dep=available.find(x=>x.id===requirement||x.manifest.provides.includes(requirement));if(!dep){warnings.push(p.manifest.name+' 缺少依赖：'+requirement);ok=false;}else if(!add(dep.id))ok=false;}visiting.delete(id);done.set(id,ok);if(ok)result.push(p);return ok;}
  for(const id of wanted)add(id);return {plugins:result,warnings:[...new Set(warnings)]};
 }
 return Object.freeze({parse,backup,scripts,domains,textFields,frontend,html,resolve,json,MAX_FILE,MAX_TOTAL,MAX_PLUGINS});
})();
globalThis.MizukiPluginFormatV026=MizukiPluginFormatV026;


