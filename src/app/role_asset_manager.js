async function roleAssetThumbnail(hash){
 const cached=await db.getAssetBlob('thumb:'+hash);
 if(cached?.data)return cached.data;
 const source=await db.getAssetBlob(hash);
 if(!source)return null;
 const bitmap=await createImageBitmap(new Blob([source.bytes],{type:source.mime}));
 const canvas=document.createElement('canvas');
 try{
  const scale=Math.min(1,256/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));
  canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
 }finally{bitmap.close()}
 let data=canvas.toDataURL('image/webp',0.85);
 if(!data.startsWith('data:image/webp'))data=canvas.toDataURL('image/jpeg',0.85);
 try{await db.putAssetThumbnail(hash,data)}catch{ /* Cache is optional when storage is full. */ }
 return data;
}

async function renderRoleAssetManager(body,role,packFile=null){
 const box=wsEl(body,'section',null,'section role-media');
 const tabs=[['emotion',t('表情')],['background',t('背景')],['other',t('其他')]];
 const normalize=name=>String(name??'').normalize('NFKC').trim().toLowerCase();
 const size=n=>n<1024?(slothLanguage==='zh'?n+' B':fmtCount(n,'B')):n<1048576?roleAssetSize(n/1024)+' KB':roleAssetSize(n/1048576)+' MB';
 const title=wsEl(box,'div',null,'media-row');
 wsEl(title,'h3',t('素材'));
 const summary=wsEl(title,'span');
/*@if:site*/
 wsEl(box,'p',t('素材只保存在这台设备上，不随云同步。换设备请导出 CHARX 再导入。'));
/*@endif*/
 const notice=wsEl(box,'p'),nav=wsEl(box,'div',null,'media-row');
 const tools=wsEl(box,'div',null,'media-row'),result=wsEl(box,'p'),content=wsEl(box,'div');
 result.setAttribute('role','status');
 let type='emotion',directory=await db.getRoleAssets(role.id)||{roleId:role.id,items:[]};
 const group=key=>directory.items.filter(i=>Content.assetGroup(i.type)===key);
 const duplicate=(name,except)=>group(type).some(i=>i!==except&&normalize(i.name)===normalize(name));
 const warning=t('同栏有重名素材，使用时优先取第一张。');
 async function commit(items,upload){
  checkReplyRole(role.id);
  const next={...directory,items};
  await db.putRoleAssets(next,upload);
  directory=next;
 }
 async function remove(items){
  const prompt=items.length===1?t('删除「{name}」？',{name:items[0].name||t('未命名')}):t('删除这一套 {n} 张素材？',{n:roleNumber(items.length)});
  if(!await siteConfirm(prompt,t('删除素材'),t('删除'),{danger:true}))return;
  await commit(directory.items.filter(i=>!items.includes(i)));
  render(t('已删除 {n} 张。',{n:roleNumber(items.length)}));
 }
 async function edit(item,tags){
  const question=tags?t('用逗号分隔多个标签'):t('输入素材名称');
  const dialogTitle=tags?t('编辑标签'):t('改名');
  const input=await sitePrompt(question,tags?(item.tags||[]).join(slothLanguage==='en'?', ':'，'):item.name||'',dialogTitle);
  if(input===null)return;
  if(!tags&&!input.trim()){result.textContent=t('名称不能为空。');return}
  const change=tags?{tags:[...new Set(input.split(/[,，]/).map(s=>s.trim()).filter(Boolean))]}:{name:input.trim()};
  const repeated=!tags&&duplicate(change.name,item);
  await commit(directory.items.map(i=>i===item?{...i,...change}:i));
  render(repeated?warning:t('已保存。'));
 }
 async function setDefault(item){
  let items=directory.items.slice();
  if(type==='background'){
   const first=items.findIndex(i=>i.type===type);
   items.splice(items.indexOf(item),1);
   items.splice(first,0,item);
   // Imported cards may have a "main" which otherwise takes precedence over order.
   items=items.map(i=>i.type===type?{...i,firstBackground:i===item}:i);
  }else{
   const old=group(type).filter(i=>i!==item&&normalize(i.name)==='neutral');
   const changes=new Map([[item,'neutral']]);
   let n=1;
   for(const i of old){
    while(duplicate('neutral-'+n))n++;
    changes.set(i,'neutral-'+n++);
   }
   if(old.length&&!await siteConfirm(t('将「{name}」改名为 neutral。原来的 neutral 将改名为 {names}。',{name:item.name,names:tList(old.map(i=>changes.get(i)))}),t('设为默认表情')))return;
   items=items.map(i=>changes.has(i)?{...i,name:changes.get(i)}:i);
  }
  await commit(items);
  render(t('已设为默认。'));
 }
 async function upload(files,pack=false,replace=null){
  const zip=pack?await Zip.open(files[0]):null;
  const entries=zip?zip.names.filter(p=>!p.endsWith('/')).map(path=>({
   name:path.split('/').pop(),size:zip.size(path),read:()=>zip.bytes(path,Infinity),
   skip:/^(?:__MACOSX\/|\/)|(?:^|\/)\.\.?(?:\/|$)|[\\\0]|\/.*\//.test(path)
  })):Array.from(files,file=>({name:file.name,size:file.size,read:async()=>new Uint8Array(await file.arrayBuffer())}));
  const large=entries.filter(e=>!e.skip&&e.size>Content.assetLimits.single);
  if(large.length&&!await siteConfirm(t('有 {n} 个文件超过 30 MB，继续保存原图？',{n:roleNumber(large.length)}),t('大图提醒')))return;
  let count=0,repeated=false;
  try{
   for(const entry of entries){
    if(entry.skip)continue;
    let bytes;
    try{bytes=await entry.read()}catch{continue}
    const mime=Content.assetMime(bytes);
    if(!mime)continue;
    const name=replace?.name||entry.name.replace(/\.[^.]+$/,'').trim()||'未命名';
    const item={id:replace?.id||crypto.randomUUID(),type,name,ext:mime.slice(6),uri:'',
     origin:'upload',addedAt:new Date().toISOString()};
    if(replace?.tags)item.tags=replace.tags;
    if(replace?.firstBackground)item.firstBackground=true;
    const blob=await Content.prepareAssetBytes(item,bytes);
    if(!item.width)continue;
    repeated||=duplicate(name,replace);
    const items=replace?directory.items.map(i=>i===replace?item:i):[...directory.items,item];
    await commit(items,blob);
    count++;
   }
  }finally{
   render(t('导入 {added} 张，跳过 {skipped} 个。{warning}',{added:roleNumber(count),skipped:roleNumber(entries.length-count),warning:repeated?warning:''}));
  }
 }
 function picker(text,pack=false,replace=null,parent=tools){
  const input=wsEl(parent,'input');
  input.type='file';input.hidden=true;input.multiple=!pack&&!replace;
  input.accept=pack?'.zip':'image/png,image/jpeg,image/webp,image/gif,image/avif';
  input.onchange=()=>{
   const files=Array.from(input.files);
   input.value='';
   if(files.length)runUI(()=>upload(files,pack,replace));
  };
  wsButton(parent,text,()=>input.click());
 }
 box.ondragover=e=>e.preventDefault();
 box.ondrop=e=>{
  e.preventDefault();
  const files=Array.from(e.dataTransfer.files);
  if(type!=='other'&&files.length)runUI(()=>upload(files,type==='emotion'&&files.length===1&&/\.zip$/i.test(files[0].name)));
 };
 function render(message=''){
  const {items}=directory,local=new Map(items.filter(i=>i.hash).map(i=>[i.hash,i.size]));
  const away=items.filter(i=>['external','missing'].includes(i.status)).length;
  summary.textContent=t('共 {n} 张 · {size}{away}',{n:roleNumber(items.length),size:size([...local.values()].reduce((a,b)=>a+(b||0),0)),away:away?t(' · {n} 张不在本机',{n:roleNumber(away)}):''});
  const resources=role.cardImportReport?.resources;
  const missing=Array.isArray(resources)?resources.length:resources?.skipped||0;
  const missingMessage=!items.length&&missing?t('这张卡导入时有 {n} 个素材没有保存，用原文件做一次更新导入可以补上',{n:roleNumber(missing)}):'';
  notice.textContent=missingMessage;
  nav.replaceChildren();tools.replaceChildren();content.replaceChildren();
  result.textContent=message;
  for(const [key,label] of tabs){
   const b=wsButton(nav,label+' '+roleNumber(group(key).length),()=>{type=key;render()});
   b.setAttribute('aria-pressed',String(key===type));
  }
  if(type!=='other'){
   picker(t('上传图片'));
   if(type==='emotion')picker(t('导入表情包 ZIP'),true);
   wsEl(tools,'span',t('可多选或拖入图片'));
  }
  const visible=group(type),sets=new Map(),previews=[];
  const stored=visible.filter(i=>i.status==='stored');
  const primary=type==='emotion'?stored.find(i=>normalize(i.name)==='neutral'):
   stored[0]?.firstBackground?stored[0]:stored.find(i=>normalize(i.name)==='main')||stored[0];
  if(!visible.length)wsEl(content,'p',t('这一栏还没有素材。'));
  for(const item of visible){
   const set=item.set||'';
   if(!sets.has(set))sets.set(set,[]);
   sets.get(set).push(item);
  }
  for(const [set,members] of sets){
   if(set){
    const row=wsEl(content,'div',null,'media-row');
    wsEl(row,'strong',t('{set} · {n} 张',{set,n:roleNumber(members.length)}));
    wsButton(row,t('整套删除'),()=>remove(members));
   }
   const grid=wsEl(content,'div',null,'media-grid');
   for(const item of members){
    const tile=wsEl(grid,'div',null,'media-tile');
    const placeholder=item.status==='external'?t('外链'):item.status==='missing'?t('缺失'):t('暂无预览');
    const frame=wsEl(tile,'div',placeholder,'media-preview');
    if(item.status==='stored')previews.push([frame,item.hash]);
    const line=wsEl(tile,'div',null,'media-row');
    const itemName=item.name||t('未命名');
    wsEl(line,'strong',itemName);
    if(item===primary&&type!=='other')wsEl(line,'span',t('默认'),'tag');
    const originLabel=(item.origin==='upload'?t('上传'):item.origin==='generated'?t('生成'):t('随卡'));
    wsEl(tile,'span',originLabel+' · '+(item.hash?size(item.size):'—'));
    if(item.tags?.length)wsEl(tile,'span',item.tags.join(' · '));
    const actions=wsEl(tile,'div',null,'media-actions');
    if(type!=='other'){
     wsButton(actions,t('改名'),()=>edit(item,false));
     wsButton(actions,t('标签'),()=>edit(item,true));
     picker(t('换图'),false,item,actions);
     if(item.status==='stored'){
      const defaultLabel=item===primary?t('当前默认'):t('设为默认');
      const b=wsButton(actions,defaultLabel,()=>setDefault(item));
      b.disabled=item===primary;
     }
    }
    wsButton(actions,t('删除'),()=>remove([item]),'media-delete');
   }
  }
  // Decode one original at a time on cache misses. Stop when the tab changes.
  async function load(){
   for(const [frame,hash] of previews){
    if(!frame.isConnected)return;
    try{
     const src=await roleAssetThumbnail(hash);
     if(src){frame.replaceChildren();const img=wsEl(frame,'img');img.alt='';img.src=src}
    }catch{ /* Leave the placeholder for undecodable card assets. */ }
   }
  }
  requestAnimationFrame(load);
 }
 box.dataset.roleId=role.id;
 box.importEmotionPack=file=>{type='emotion';return upload([file],true)};
 if(packFile)await box.importEmotionPack(packFile);
 else render();
}
