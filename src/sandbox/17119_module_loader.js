function createModuleLoaderV0291({cfg,fetchShim,sharedCore,error,log}) {
 const parser=makeAcornV0291();
 const resolveURL=URL, createBlobURL=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL);
 const makeBlob=Blob, cache=new Map(), urls=new Set();
 const limit=64, maximumBytes=8*1024*1024;
 let bytes=0;
 function syntax(code,explicit=false) {
  if(!explicit&&!/\b(?:import|export)\b/.test(code))return null;
  try{
   const program=parser.parse(code,{ecmaVersion:'latest',sourceType:'module'});
   return explicit||program.body.some(node=>/^(?:ImportDeclaration|Export)/.test(node.type))?program:null;
  }catch(moduleError){
   if(explicit)throw error('MODULE_SYNTAX',moduleError.message);
   try{parser.parse(code,{ecmaVersion:'latest',sourceType:'script'});return null;}
   catch{throw error('SCRIPT_SYNTAX',moduleError.message);}
  }
 }
 function urlFor(code){const url=createBlobURL(new makeBlob([code],{type:'text/javascript'}));urls.add(url);return url;}
 function qualify(specifier,base){
  if(!/^(?:https?:\/\/|\/[^/]|\.\.?\/)/i.test(specifier))throw error('IMPORT_UNSUPPORTED','不支持模块说明符 '+String(specifier).slice(0,120));
  if(!base&&!/^https?:\/\//i.test(specifier))throw error('IMPORT_UNSUPPORTED','内联脚本的模块依赖需使用完整网址');
  const url=new resolveURL(specifier,base||undefined);
  if(!/^https?:$/.test(url.protocol)||url.username||url.password)throw error('IMPORT_UNSUPPORTED','不支持这个模块网址');
  url.hash='';return url;
 }
 const label=url=>url.host+url.pathname;
 const isZod=url=>url.protocol==='https:'&&['cdn.jsdelivr.net','fastly.jsdelivr.net','testingcf.jsdelivr.net'].includes(url.hostname)&&!url.port&&/^\/gh\/StageDog\/tavern_resource(?:@[^/]+)?\/dist\/util\/mvu_zod\.js$/.test(url.pathname);
 const allowed=url=>cfg.network?.network===true&&cfg.network.domains?.includes(url.origin);
 function blocked(url){return error('IMPORT_BLOCKED','需要联网加载 '+label(url)+'；可在卡的脚本设置里允许联网并加入白名单');}
 async function rewrite(code,program,base,chain){
  const edits=[];
  for(const node of program.body){
   if(!node.source||!/^(?:ImportDeclaration|Export)/.test(node.type))continue;
   if(node.attributes?.length)throw error('IMPORT_UNSUPPORTED','只支持 JavaScript 模块，不支持 import 属性');
   const url=qualify(node.source.value,base);
   edits.push({start:node.source.start,end:node.source.end,url:await dependency(url,chain)});
  }
  for(const item of edits.reverse())code=code.slice(0,item.start)+JSON.stringify(item.url)+code.slice(item.end);
  return code;
 }
 async function dependency(url,chain){
  const key=url.href;
  if(chain.includes(key))throw error('IMPORT_CYCLE','检测到循环模块依赖：'+label(url));
  if(cache.has(key))return cache.get(key);
  if(chain.length>=12||cache.size>=limit)throw error('IMPORT_LIMIT','模块依赖数量或层级超过上限');
  const pending=(async()=>{
   if(classifyMvuBundleUrlV028(key))return urlFor(sharedCore.mvuStub());
   const zod=isZod(url);
   if(zod&&!allowed(url)){
    log('info','已使用 Mizuki 内置兼容实现（非官方） · mvu_zod');
    return urlFor('export const registerMvuSchema=globalThis.__mizukiMvuSchemaV0291;');
   }
   if(!allowed(url))throw blocked(url);
   let response;
   try{response=await fetchShim(key);}
   catch(e){if(['PERMISSION_DENIED','NETWORK_DENIED'].includes(e?.code))throw blocked(url);throw error('IMPORT_FETCH','无法加载模块 '+label(url)+'：'+(e?.code||'NETWORK_ERROR'));}
   if(!response.ok)throw error('IMPORT_HTTP','模块 '+label(url)+' 返回 HTTP '+response.status);
   const code=await response.text();bytes+=new TextEncoder().encode(code).byteLength;
   if(bytes>maximumBytes)throw error('IMPORT_LIMIT','模块依赖总大小超过 8 MiB');
   const rewritten=await rewrite(code,syntax(code,true),key,[...chain,key]);
   if(zod)log('info','已加载卡授权的线上 mvu_zod · '+label(url));
   return urlFor(rewritten);
  })();
  cache.set(key,pending);
  try{return await pending;}catch(e){cache.delete(key);throw e;}
 }
 async function prepare(code,type,base){
  const program=syntax(code,type==='module');
  return program?{module:true,code:await rewrite(code,program,base,base?[base]:[])}:{module:false,code};
 }
 return {prepare,dispose:()=>{for(const url of urls)revoke(url);urls.clear();cache.clear();}};
}

