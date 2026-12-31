async function allowPrivateCard(){
 if(mzPrefs.autoPrivate)return true;
 const answer=await askChoice(mzMe?.github?t('上传角色卡'):t('私人卡上传'),mzMe?.github?t('这张卡会一起上传，否则另一台设备打不开这段对话。'):t('这张卡会作为私人卡一起上传，否则另一台设备打不开这段对话。'),[
  ['cancel',t('这段对话只存本地')],['yes',t('上传并发送')]
 ],{remember:true});
 if(answer.value!=='yes')return false;
 if(answer.remember){mzPrefs.autoPrivate=true;mzSavePrefs()}
 return true;
}

async function showCloudCard(row,own,render){
 const remote=await syncAdapterV030().get('cards',row.id),body=$('cloudCardPreview'),card=remote.body;
 body.replaceChildren();
 avatarInto(wsEl(body,'span',null,'avatar'),card);
 wsEl(body,'h3',row.title);
 wsEl(body,'p',
  mzMe?.github?[String(row.owner||'').split('@')[0],'v'+row.rev,(slothLanguage==='en'&&row.updatedAt?fmtDateTime(row.updatedAt):fmtWhen(row.updatedAt))].filter(Boolean).join(' · '):String(row.owner||'').split('@')[0]+' · v'+row.rev+' · '+(slothLanguage==='en'&&row.updatedAt?fmtDateTime(row.updatedAt):fmtWhen(row.updatedAt)),'help');
 if(card.intro)wsEl(body,'p',card.intro);
 const greeting=roleGreetings(card)[0]?.text;
 if(greeting)wsEl(body,'p',greeting.split(/\r?\n/).filter(Boolean).slice(0,3).join('\n'),'cloud-greeting');
 const matches=cloudLocalMatchesV024(row.id),dialog=$('cloudCardDialog');
 if(own)for(const c of characters)if(!c.roleArchived&&mzCards.get(c.id)?.remoteId===row.id&&!matches.includes(c))matches.push(c);
 if(matches.length){
  for(const role of matches)wsButton(body,t('打开本地角色 · {name}',{name:role.displayName||role.name}),()=>{dialog.close();return wsGo('character/'+encodeURIComponent(role.id))});
 }
 wsButton(body,matches.length?t('更新到本地'):t('导入'),async()=>{
  dialog.close();const id=await cloudImportCardV024({...remote,id:row.id},own);if(id){const saved=await db.getCharacter(id);showToast(photoAppearance(saved).references.length?t('导入完成'):t('导入完成。这张卡没有附带参考照。'));await render();}
 },'primary');
 dialog.showModal();
}
async function renderCloudCards(container,own,search=false){
 const rows=((await syncAdapterV030().list('cards')).rows).filter(row=>!row.deleted&&!isPrivateAppearanceIdV027(row.id)&&!row.id.startsWith('mz_personas_v1_'));
 container.replaceChildren();
 wsEl(container,'h3',t('我的云端卡'));
 const searchHost=wsEl(container,'div'),grid=wsEl(container,'div',null,'ws-role-grid');
 let observer;
 const draw=()=>{
  observer?.disconnect();grid.replaceChildren();
  const needle=(wsQueries.characters||'').trim().toLowerCase();
  for(const row of rows.filter(r=>wsMatch(needle,r.title))){
   const item=wsEl(grid,'article',null,'ws-role-card');
   const main=wsButton(item,'',()=>showCloudCard(row,own,()=>renderCloudCards(container,own,search)),'ws-card-main');
   const avatar=wsEl(main,'span',null,'avatar');avatarInto(avatar,{name:row.title});
   wsEl(main,'strong',row.title);
   if(!mzMe?.github||String(row.owner||'').split('@')[0])wsEl(main,'small',String(row.owner||'').split('@')[0]);
   wsEl(main,'small',t('私人')+' · v'+row.rev+' · '+(slothLanguage==='en'&&row.updatedAt?fmtDateTime(row.updatedAt):fmtWhen(row.updatedAt)),'help');
   const linked=[...mzCards.values()].find(link=>link.sourceId===row.id||own&&link.remoteId===row.id);
   if(linked)wsEl(main,'small',((linked.remoteId===row.id?linked.rev:linked.sourceRev)<row.rev?t('有更新'):t('已导入')),'tag');
   if(own)wsButton(item,t('删除'),()=>deleteCloudCardV028(row,()=>renderCloudCards(container,own,search)),'danger cloud-card-delete-v028');
   const load=async()=>{
    const detail=await syncAdapterV030().get('cards',row.id);if(!main.isConnected)return;
    avatarInto(avatar,detail.body);roleIntro(main,detail.body?.intro);
   };
   if(typeof IntersectionObserver!=='undefined'){
    observer??=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){observer.unobserve(entry.target);entry.target.loadCard()}});
    main.loadCard=()=>load().catch(()=>{});observer.observe(main);
   }else load().catch(()=>{});
  }
  if(!grid.children.length)wsEl(grid,'p',t('没有符合条件的角色。'),'help');
 };
 if(search)wsSearch(searchHost,'characters',draw);
 draw();
}
