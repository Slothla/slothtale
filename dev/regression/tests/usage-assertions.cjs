const assert=require('node:assert/strict');
const types=['chat','tracker-user','tracker-character','world','summary'];
const fields=['prompt_tokens','completion_tokens','prompt_cache_hit_tokens','prompt_cache_miss_tokens'];
function assertRequest(record){
 assert.ok(record&&typeof record==='object'&&!Array.isArray(record));
 for(const [key,value] of Object.entries(record)){
  if(fields.includes(key)){assert.ok(Number.isSafeInteger(value)&&value>=0,key);continue}
  if(key==='kind'){assert.ok(types.includes(value),key);continue}
  if(key==='cost'){assert.ok(Number.isFinite(value)&&value>=0,key);continue}
  assert.ok(['provider','model','upstreamProvider'].includes(key)&&typeof value==='string'&&value.length<=200,key);
 }
}
const typedChat=message=>message.usageRequests.filter(record=>record.kind==='chat');
module.exports={assertRequest,typedChat};
