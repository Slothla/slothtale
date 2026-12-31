/* Shortcut to the cross-conversation excerpts used for this reply. */
function updateCompanionCitationVisibility(list,chat){
 list.classList.toggle('show-companion-citations',!!chat?.companion&&
  (companionChatKind(chat)!=='companion'||currentCharacter?.referenceSettings?.showCompanionCitations===true));
}

function attachCompanionCitation(tools,message,chat){
 if(message.role!=='assistant'||!chat?.companion||chat.sourceTranscript)return;
 const count=(message.excerptSources||[]).filter(source=>source.chatId&&source.id).length;
 if(!count)return;
 const row=document.createElement('div');
 row.className='companion-citation-actions';
 tools.replaceWith(row);
 const button=wsEl(row,'button',t("↗ 引用了 {count} 段对话",{count}),'companion-citation');
 button.type='button';
 button.onclick=()=>runUI(()=>renderRetrievedMemories(message.retrievedEntries||[],message.excerptSources,{crossChat:true}));
 row.append(tools);
}
