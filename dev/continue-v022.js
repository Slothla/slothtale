/* v0.22 C: share the character archive and freeze a bounded source tail. */
async function continueCompanionFrom(messageId) {
 if(!idle()||!currentChat?.companion||isDraft(currentChat))return;
 await flushEdits();const source=currentChat,index=source.messages.findIndex(message=>message.id===messageId);
 if(index<0)return;
 const previous=clone(source);previous.messages=previous.messages.slice(0,index+1);
 // createChat delegates all tail/relationship/recent snapshots to the exact
 // initializeCompanionChat routine used by v0.17.1 explicit continuation.
 await createChat({previous,companionContinuation:true});
 const next=currentChat;if(!next||next===source)return;
 next.title='从〈'+(source.title||'未命名对话')+'〉接着聊';next.titleSet=true;
 next.companion.kind=companionChatKind(source);
 await persistChat(next);renderAll();wsChatTitle();
 showToast('已从这条消息接着聊，记忆档案共用，原对话保留。');
 return next;
}
