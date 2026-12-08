// The script reconciliation wrapper is already installed. Recovery must run before it.
const selectChatAfterRecovery=selectChat;
selectChat=async function(id,options){
 if(await SlothCloud.beforeSelectChat(id,options))return selectChatAfterRecovery(id,options);
};
