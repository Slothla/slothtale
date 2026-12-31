// The generic settings loop must never copy the profile being edited over the default.
for(const field of ['userName','userPersona'])stringFields.splice(stringFields.indexOf(field),1);

function personaBookV1(book){
 if(book?.version!==1||!Array.isArray(book.items)||!book.items.length||!book.items.some(p=>p.id===book.defaultId))
  throw appError(t('人设档案格式无效。'));
 const items=book.items.map(({id,name,text,gender='',genderText='',avatarV028='',modified=0})=>{
  if(![id,name,text,gender,genderText,avatarV028].every(v=>typeof v==='string')||!Number.isSafeInteger(modified))throw appError(t('人设档案字段无效。'));
  return {id,name,text,gender,genderText,avatarV028,modified};
 });
 const deleted=(book.deleted||[]).map(({id,modified})=>{
  if(typeof id!=='string'||!Number.isSafeInteger(modified))throw appError(t('人设删除记录无效。'));
  return {id,modified};
 });
 const ids=new Set(items.map(item=>item.id));
 if(ids.size!==items.length||ids.has('')||ids.has('custom')||!Number.isSafeInteger(book.defaultModified??0))throw appError(t('人设档案标识或时间无效。'));
 return {version:1,items,defaultId:book.defaultId,defaultModified:book.defaultModified||0,deleted};
}
function normalizePersonaProfiles(s){
 if(!s.personaProfiles){
  const first={id:uid(),name:s.userName||'User',text:safe(s.userPersona),gender:'',avatarV028:s.userAvatarV028||''};
  s.personaProfiles={version:1,items:[first],defaultId:first.id};
 }
 s.personaProfiles=personaBookV1(s.personaProfiles);
 // Keep reads and writes through the old global fields tied to the default.
 // structuredClone/IndexedDB serialize these enumerable properties as plain values.
 const current=()=>personaById(s.personaProfiles.defaultId,s.personaProfiles);
 for(const [key,field] of [['userName','name'],['userPersona','text'],['userAvatarV028','avatarV028']]){
  Object.defineProperty(s,key,{enumerable:true,configurable:true,get:()=>current()[field],set:value=>{current()[field]=value;}});
 }
}
function personaById(id,book=state.settings.personaProfiles){
 return book.items.find(item=>item.id===id);
}
function rolePersona(chat){
 const role=replyFor(chat)?.role||(chat?.characterId&&chat.characterId!==currentCharacter?.id?characters.find(c=>c.id===chat.characterId):currentCharacter);
 return personaById(role?.personaProfileId)||personaById(state.settings.personaProfiles.defaultId);
}
function selectedPersona(chat){
 if(chat?.personaOverride?.enabled)return chat.personaOverride;
 return personaById(chat?.personaProfileId)||rolePersona(chat);
}
function personaFor(chat=currentChat){
 const p=selectedPersona(chat);
 const name=p.enabled?safe(p.name).trim()||state.settings.userName||'User':p.name;
 const gender=p.gender==='custom'?safe(p.genderText):safe(p.gender);
 return {name,text:safe(p.text),gender};
}
function userDetails(chat){
 const {name,text,gender}=personaFor(chat);
 if(!gender.trim()&&!text.trim())return '';
 const lines=['<user_details>','Name: '+name];
 if(gender.trim())lines.push('Gender: '+gender);
 if(text.trim())lines.push(text);
 return lines.concat('</user_details>').join('\n');
}

function fillPersonaSelect(select,id,follow='',custom=false){
 const book=state.settings.personaProfiles;
 select.replaceChildren();
 const option=(value,label)=>{wsEl(select,'option',label).value=value;};
 if(follow)option('',follow);
 for(const p of book.items)option(p.id,p.id===book.defaultId?t('{name}（默认）',{name:p.name}):p.name);
 if(custom)option('custom',t('本对话自定义'));
 select.value=id;
}
function renderGender(prefix,p){
 const select=$(prefix+'Gender'),text=$(prefix+'GenderText');
 select.value=p.gender||'';text.value=p.genderText||'';
 $(prefix+'GenderField').hidden=select.value!=='custom';
}
function readGender(prefix){
 const gender=$(prefix+'Gender').value;
 return {gender,genderText:gender==='custom'?$(prefix+'GenderText').value:''};
}
function editedPersona(){return personaById($('personaList').value);}
function updatePersonaButtons(busy){
 const book=state.settings.personaProfiles;
 if(!book)return;
 $('personaDelete').disabled=busy||book.items.length===1;
 $('personaDefault').disabled=busy||book.defaultId===$('personaList').value;
}
function renderPersonaProfiles(id=$('personaList').value){
 const book=state.settings.personaProfiles;
 const p=personaById(id)||personaById(book.defaultId);
 fillPersonaSelect($('personaList'),p.id);
 $('userName').value=p.name;$('userPersona').value=p.text;
 renderGender('user',p);
 $('personaPhoto').querySelector('[data-persona-avatar-v028]')?.updateAvatarV028();
 updatePersonaButtons(settingsBusy());
 SlothCloud.renderPersonaSync($('personaPanel'));
}
async function savePersonaProfiles(id){
 await persistSettings();
 SlothCloud.notePersonaSave();
 renderPersonaProfiles(id);resetChatWindowV024();renderChat();
}
async function changePersonaProfile(action){
 const book=state.settings.personaProfiles,p=editedPersona();
 let id=p.id;
 if(action==='new'||action==='copy'){
  id=uid();
  const item=action==='copy'?{...p,name:p.name+' 副本'}:{name:'新档案',text:'',gender:'',genderText:'',avatarV028:''};
  book.items.push({...item,id,modified:Date.now()});
 }else if(action==='default'){
  book.defaultId=id;book.defaultModified=Date.now();
 }else if(action==='delete'){
  if(book.items.length===1)return;
  const next=book.items.filter(item=>item!==p),wasDefault=id===book.defaultId;
  const notice=wasDefault?t('新的默认档案是「{name}」。',{name:next[0].name}):'';
  if(!await siteConfirm(t('删除「{name}」？{notice}引用它的对话和角色将跟随默认。',{name:p.name,notice}),t('删除人设档案'),t('删除'),{danger:true}))return;
  book.items=next;
  book.deleted.push({id,modified:Date.now()});
  if(wasDefault){book.defaultId=next[0].id;book.defaultModified=Date.now();}
  id=book.defaultId;
  showToast(t("档案已删除。{notice}",{notice}));
 }
 await savePersonaProfiles(id);
 if(action==='new'||action==='copy')requestAnimationFrame(()=>$('userName').select());
}
function bindPersonaEditors(){
 $('personaList').onchange=()=>renderPersonaProfiles();
 for(const action of ['New','Copy','Default','Delete']){
  $('persona'+action).onclick=()=>runUI(()=>changePersonaProfile(action.toLowerCase()));
 }
 for(const field of ['Name','Persona','Gender','GenderText']){
  $('user'+field).onchange=()=>runUI(async()=>{
   const p=editedPersona();
   if(field==='Name')p.name=$('userName').value.trim()||'User';
   if(field==='Persona')p.text=$('userPersona').value;
   if(field.startsWith('Gender'))Object.assign(p,readGender('user'));
   p.modified=Date.now();
   await savePersonaProfiles(p.id);
  });
 }
 $('chatUserGender').onchange=()=>{$('chatUserGenderField').hidden=$('chatUserGender').value!=='custom';};
 $('personaOverride').onchange=()=>{$('chatPersonaFields').hidden=$('personaOverride').value!=='custom';};
 $('saveChatPersona').onclick=()=>runUI(saveChatPersona);
}
function renderRolePersonaSelect(body,c){
 const panel=wsEl(body,'section',null,'section');
 const label=wsEl(panel,'label',t('这个角色默认用哪份人设'),'field'),select=wsEl(label,'select');
 select.id='rolePersonaProfile';
 fillPersonaSelect(select,personaById(c.personaProfileId)?.id||'',t('跟随全局默认'));
 select.onchange=()=>runUI(async()=>{
  const id=select.value;
  await roleWriteV027(c.id,role=>{role.personaProfileId=id;role.personaModified=Date.now();});
  await reloadCharacters();SlothCloud.notePersonaSave();resetChatWindowV024();
  showToast(t('角色人设选择已保存。'));
 });
}
function renderPersona(){
 const select=$('personaOverride'),p=currentChat?.personaOverride||{},base=rolePersona(currentChat);
 const id=p.enabled?'custom':personaById(currentChat?.personaProfileId)?.id||'';
 fillPersonaSelect(select,id,t('跟随默认（{name}）',{name:base.name}),true);
 $('chatUserName').value=p.name||base.name;$('chatUserPersona').value=p.text??base.text;
 renderGender('chatUser',p.enabled||p.text!=null?p:base);
 $('chatPersonaFields').hidden=!p.enabled;select.disabled=$('saveChatPersona').disabled=!currentChat||loading;
}
async function saveChatPersona(){
 if(!idle()||!currentChat)throw appError(t('先打开一段对话，再设置这段对话的人设。'));
 const id=$('personaOverride').value;
 if(id==='custom'){
  currentChat.personaOverride={avatarV028:currentChat.personaOverride?.avatarV028,enabled:true,
   name:$('chatUserName').value.trim()||rolePersona(currentChat).name,text:$('chatUserPersona').value,...readGender('chatUser')};
 }else if(currentChat.personaOverride)currentChat.personaOverride.enabled=false;
 if(id&&id!=='custom')currentChat.personaProfileId=id;else delete currentChat.personaProfileId;
 delete currentChat.macroSnapshot?.static?.user;delete currentChat.macroSnapshot?.static?.persona;
 await persistChat();resetChatWindowV024();renderPersona();renderChat();showToast(t('本段对话的人设已保存。'));
}
