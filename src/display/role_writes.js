let tavernRenderDisplayV027;


function photoBlockForTargetV027(message){
 const content=safe(message?.content);
 const visible=Content.splitHidden(content);
 const snippets=[];
 for(const item of visible){
  const tags=item.text.matchAll(/<(photo|image[-_]?prompt|image|illustration|draw)\b[^>]*>([\s\S]*?)<\/\1>/gi);
  for(const entry of tags)if(entry[2].trim())snippets.push(entry[2].trim());
  if(item.hidden){
   const comment=item.text.match(/<!--\s*(?:image|photo|draw|illustration|生图|图片)(?:[ _-]?prompt)?\s*[:：]([\s\S]*?)-->/i);
   if(comment?.[1].trim())snippets.push(comment[1].trim());
  }
 }
 return takeAttachmentChars(snippets.join('\n'),3000).text;
}


function roleRecordObjectV027(value){
 return value!==null&&typeof value==='object'&&!Array.isArray(value);
}
function roleChangesV027(before,after,path=[],changes=[]){
 if(Object.is(before,after))return changes;
 if(roleRecordObjectV027(before)&&roleRecordObjectV027(after)){
  for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
   if(['__proto__','prototype','constructor'].includes(key))continue;
   roleChangesV027(before[key],after[key],[...path,key],changes);
  }
 }else if(JSON.stringify(before)!==JSON.stringify(after)){
  changes.push({path,value:after});
 }
 return changes;
}
async function roleWriteV027(id,mutate,source='card-save',options={}){
 checkReplyRole(id);
 const current=await db.updateCharacter(id,mutate,null,source,options);
 if(current&&currentCharacter?.id===id)currentCharacter=current;
 return current;
}
