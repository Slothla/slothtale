// Host only. Read directory metadata separately from the original image bytes.
const normalizeAssetName=name=>String(name??'').normalize('NFKC').trim().toLowerCase();
window.RoleAssets=(()=>{
 const MAX_URLS=64;
 const urls=new Map(), pending=new Set();
 const normalize=normalizeAssetName;

 async function list(roleId,{type}={}){
  const directory=await db.getRoleAssets(roleId);
  return (directory?.items??[]).filter(item=>item.status==='stored'&&(type===undefined||item.type===type));
 }
 async function names(roleId,type){
  const unique=new Map();
  for(const item of await list(roleId,{type})){
   const key=normalize(item.name);
   if(key&&!unique.has(key))unique.set(key,item.name);
  }
  return [...unique.values()];
 }

 function* candidates(items,type,name){
  const key=normalize(name);
  const named=item=>normalize(item.name)===key;
  for(const item of items)if(named(item))yield [item,'name'];
  // Future tag matches belong here, after all exact names.
  if(type!=='emotion'&&type!=='background')return;
  if(type==='background'&&items[0]?.firstBackground){
   for(const item of items)if(!named(item))yield [item,'default'];
   return;
  }
  const fallback=type==='emotion'?'neutral':'main';
  for(const item of items)if(!named(item)&&normalize(item.name)===fallback)yield [item,'default'];
  if(type==='background'){
   for(const item of items)if(!named(item)&&normalize(item.name)!==fallback)yield [item,'default'];
  }
 }

 function revoke(url){
  urls.delete(url);
  URL.revokeObjectURL(url);
 }
 function release(roleId){
  // An outstanding IDB read must not recreate a released address.
  for(const read of pending)if(read.roleId===roleId)pending.delete(read);
  for(const [url,entry] of urls)if(entry.roleId===roleId)revoke(url);
 }
 function cached(roleId,hash){
  for(const [url,entry] of urls)if(entry.roleId===roleId&&entry.hash===hash)return url;
 }
 async function avatar(roleId){
  const data=(await db.getCharacter(roleId))?.avatar;
  const encoded=/^data:image\/[^;,]+;base64,(.+)$/i.exec(data)?.[1];
  if(!encoded)return null;
  let bytes;
  try{bytes=Content.decodeBase64(encoded)}catch{return null}
  const mime=Content.assetMime(bytes);
  return mime?{url:'data:'+mime+';base64,'+encoded,item:null,match:'avatar'}:null;
 }
 async function resolve(roleId,key,{onMiss='default'}={}){
  if(typeof key==='string'){
   const split=key.indexOf(':');
   if(split<0)return null;
   key={type:key.slice(0,split),name:key.slice(split+1)};
  }
  const {type,name}=key,read={roleId};
  pending.add(read);
  try{
   const items=await list(roleId,{type});
   for(const [item,match] of candidates(items,type,name)){
    if(!pending.has(read))return null;
    const {hash}=item;
    let url=cached(roleId,hash);
    if(!url){
     const blob=await db.getAssetBlob(hash);
     if(!pending.has(read))return null;
     if(!blob)continue;
     const mime=Content.assetMime(new Uint8Array(blob.bytes));
     if(!mime)continue;
     // Concurrent reads may have populated the cache during the await.
     url=cached(roleId,hash);
     if(!url){
      if(urls.size===MAX_URLS)revoke(urls.keys().next().value);
      url=URL.createObjectURL(new Blob([blob.bytes],{type:mime}));
      urls.set(url,{roleId,hash});
     }
    }
    return {url,item,match};
   }
   if(type!=='emotion'||onMiss!=='default')return null;
   const result=await avatar(roleId);
   return pending.has(read)?result:null;
  }finally{pending.delete(read)}
 }
 return Object.freeze({list,names,resolve,release});
})();
