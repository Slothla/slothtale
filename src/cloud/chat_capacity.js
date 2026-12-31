const cloudChatWarningLimit=12*1024*1024;
const cloudBlockedChats=new Set();
function prepareCloudChat(chat,remoteId,cardRef) {
 const body=mzCompanionChatReferences(stripLocalAttachmentImages(clone(chat)),'upload');
 body.id=remoteId;body.characterId=cardRef;
 delete body.archivedAt;
 const thumbs=[];
 for(const m of body.messages||[])for(const attachment of m.attachments||[])for(const a of photoVersionList(attachment)){
  if(!imageAttachment(a))continue;
  delete a.thumbTried;
  if(safeAttachmentThumb(a.thumb))thumbs.push({a,at:m.createdAt||'',bytes:cloudJsonBytes(a.thumb)+9});
  else delete a.thumb;
 }
 let size=cloudJsonBytes(body),omitted=0;
 const threshold=cloudChatWarningLimit;
 if(size>threshold&&size-thumbs.reduce((n,t)=>n+t.bytes,0)<=threshold) {
  thumbs.sort((a,b)=>a.at.localeCompare(b.at));
  for(const item of thumbs){
   if(size<=threshold)break;
   delete item.a.thumb;size-=item.bytes;omitted++;
  }
  size=cloudJsonBytes(body);
 }
 return {body,size,omitted};
}
function renderCloudCapacity(size) {
 const bar=$('cloudCapacityBanner'),chat=currentChat,entry=chat&&mzChatEntry(chat.id);
 if(homeVisible||!chat||!entry||entry.withdrawing){bar.hidden=true;return;}
 const remoteId=Object.keys(mzManifest.chats).find(id=>mzManifest.chats[id]===entry);
 const bytes=size??prepareCloudChat(chat,remoteId,entry.characterRef).size;
 const blocked=bytes>cloudChatObjectLimit;
 bar.hidden=bytes<=cloudChatWarningLimit;
 $('cloudCapacityAction').hidden=blocked||!chat.companion;
 $('cloudCapacityText').textContent=blocked
  ?cloudHookText('这段对话已超过云端上限，只保存在这台设备上。其他对话照常同步。')
  :cloudHookText('这段对话快到云端上限了。建议开新对话，记忆不会断。');
}
