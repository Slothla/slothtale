// Read the selected versions in conversation order, including replies above the DOM window.
function spriteChoices(messages,names,detect){
 const available=new Map(names.map(name=>[normalizeAssetName(name),name]));
 const avatars=new Map();
 let latest=available.get('neutral')??null;
 for(const message of messages){
  if(message.role!=='assistant'||message.kind==='greeting')continue;
  if(detect)latest=available.get(normalizeAssetName(message.expression?.name))??latest;
  avatars.set(message.id,latest);
 }
 return {avatars,latest};
}

const spritePreference='sloth-sprite-collapsed';
let spriteView=null,spriteReroll=null;
function clearRoleSprites(){
 const view=spriteView;
 if(!view)return;
 spriteView=null;
 view.media.removeEventListener('change',refreshSpriteWidth);
 view.toggle?.remove();view.side?.remove();
 for(const image of $('chatContent').querySelectorAll('.role-icon > .sprite-avatar')){
  avatarInto(image.parentNode,view.role);
 }
 RoleAssets.release(view.role.id);
}
function refreshSpriteWidth(){refreshRoleSprites();}
function showSideSprite(view,asset){
 const {side,role}=view;
 const avatar=/^data:image\/(?:png|jpeg|webp);base64,/i.test(role.avatar)?role.avatar:null;
 const url=asset?.url||avatar;
 if(!url){
  side.textContent=(role.name||t('角'))[0];
  return;
 }
 const alt=t('角色立绘：{name}',{name:asset?.item.name||t('头像@@立绘')});
 const previous=side.lastElementChild;
 if(previous?.src===url){previous.alt=alt;return;}
 const image=new Image();
 image.alt=alt;
 const revision=view.revision;
 const live=()=>spriteView===view&&view.revision===revision&&currentCharacter?.id===role.id;
 image.onerror=()=>{
  if(!live())return;
  if(asset)showSideSprite(view,null);
  else side.textContent=(role.name||t('角'))[0];
 };
 image.onload=()=>{
  if(!live())return;
  if(!previous||matchMedia('(prefers-reduced-motion: reduce)').matches){
   side.replaceChildren(image);return;
  }
  side.replaceChildren(previous,image);
  previous.alt='';
  previous.animate([{opacity:1},{opacity:0}],150).onfinish=()=>previous.remove();
  image.animate([{opacity:0},{opacity:1}],150);
 };
 image.src=url;
}
function renderSpriteColumn(view,asset){
 if(view.role.spriteMode!=='side'||!view.media.matches){
  view.toggle?.remove();view.side?.remove();view.toggle=view.side=null;
  return;
 }
 if(!view.toggle){
  const button=view.toggle=wsEl($('wsChatHead'),'button');
  button.type='button';button.id='spriteToggle';
  button.setAttribute('aria-controls','roleSprite');
  view.side=wsEl($('app'),'aside');
  view.side.id='roleSprite';
  const collapse=closed=>{
   view.side.hidden=closed;
   button.textContent=closed?t('展开立绘'):t('收起立绘');
   button.setAttribute('aria-expanded',String(!closed));
  };
  let closed=false;
  try{closed=localStorage.getItem(spritePreference)==='1';}catch{}
  collapse(closed);
  button.onclick=()=>{
   collapse(!view.side.hidden);
   try{localStorage.setItem(spritePreference,view.side.hidden?'1':'0');}catch{}
  };
 }
 showSideSprite(view,asset);
}
async function paintRoleSprites(view,chat,revision){
 const {role}=view;
 const live=()=>spriteView===view&&view.revision===revision&&currentChat===chat&&currentCharacter?.id===role.id;
 let names=await RoleAssets.names(role.id,'emotion');
 if(!live())return;
 if(!names.length){clearRoleSprites();return;}
 const rows=[...$('chatContent').querySelectorAll('.bubble-row[data-message-id]')];
 const pictures=new Map();
 // Resolve once per distinct visible choice. A missing blob may have fallen
 // through to neutral inside resolve. Exclude that name and inherit again.
 let choices;
 while(true){
  choices=spriteChoices(chat.messages,names,['main','aux'].includes(role.expressionSource));
  const needed=new Set(rows.map(row=>choices.avatars.get(row.dataset.messageId)));
  needed.add(choices.latest);
  const missing=new Set();
  await Promise.all([...needed].filter(name=>name&&!pictures.has(name)).map(async name=>{
   const result=await RoleAssets.resolve(role.id,'emotion:'+name,{onMiss:'none'});
   if(result?.match==='name')pictures.set(name,result);
   else missing.add(name);
  }));
  if(!live())return;
  if(!missing.size)break;
  names=names.filter(name=>!missing.has(name));
 }
 for(const row of rows){
  const id=row.dataset.messageId;
  if(!choices.avatars.has(id))continue;
  const icon=row.querySelector(':scope > .role-icon');
  if(!icon)continue;
  const asset=pictures.get(choices.avatars.get(id));
  if(asset||icon.querySelector('.sprite-avatar'))renderMessageAvatarV028(icon,{role:'assistant'},asset);
 }
 renderSpriteColumn(view,pictures.get(choices.latest));
}
function refreshRoleSprites(inChat=!homeVisible){
 const role=currentCharacter,chat=currentChat;
 if(!inChat||!chat||chat.companion||chat.sourceTranscript||role?.mode==='companion'||
    chat.characterId!==role?.id||!['avatar','side'].includes(role?.spriteMode)){
  clearRoleSprites();return;
 }
 if(!spriteView||spriteView.chatId!==chat.id||spriteView.role.id!==role.id){
  clearRoleSprites();
  const media=matchMedia('(min-width: 1280px)');
  media.addEventListener('change',refreshSpriteWidth);
  spriteView={role,chatId:chat.id,revision:0,media};
 }
 const view=spriteView;
 view.role=role;
 if($('streamRow')||spriteReroll===chat&&chat.messages.at(-1)?.role==='user')return;
 const revision=++view.revision;
 paintRoleSprites(view,chat,revision).catch(()=>{
  if(view===spriteView&&revision===view.revision)clearRoleSprites();
 });
}

// Reroll temporarily removes the last answer before the stream even starts.
const beforeSpriteReroll=reroll;
reroll=async function(){
 if(!spriteView)return beforeSpriteReroll.apply(this,arguments);
 spriteReroll=currentChat;
 try{return await beforeSpriteReroll.apply(this,arguments);}
 finally{spriteReroll=null;refreshRoleSprites();}
};
