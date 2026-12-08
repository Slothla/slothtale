/* Exercise real v0.28 merge/recovery code against deterministic DB/transport doubles. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'../../role-identity-v028.js'),'utf8');
const copy=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
function fixture({cloud=false,failPut=0,localFailure=false,rollbackOffline=false}={}){
 const roles=new Map([['a',{id:'a',name:'Lina',cardVersion:1}],['b',{id:'b',name:'Lina',cardVersion:1}]]);
 const chats=new Map([['one',{id:'one',characterId:'a',title:'合成一',messages:[]}],['two',{id:'two',characterId:'a',title:'合成二',messages:[]}]]),meta=new Map();
 const remote=new Map([...chats].map(([id,body])=>[id,{id,rev:1,characterRef:'cloud-a',title:body.title,preview:'',body:{...copy(body),characterId:'cloud-a'}}]));
 const links=new Map([['a',{remoteId:'cloud-a',rev:1}],['b',{remoteId:'cloud-b',rev:1}]]);let count=0;
 const context=vm.createContext({console,Map,Set,Date,JSON,structuredClone,clone:copy,characters:[...roles.values()],mzCards:links,mzMe:cloud?{email:'synthetic@example.test'}:null,
  mzManifestKey:'manifest',mzManifest:{chats:Object.fromEntries([...remote].map(([id,row])=>[id,{localId:id,characterRef:'cloud-a',rev:1,digest:JSON.stringify(row.body)}]))},
  currentChat:null,currentCharacter:null,operationBusy:false,iso:()=> '2026-12-04T00:00:00Z',appError:message=>Error(message),
  flushEdits:async()=>{},mzPass:async()=>{},mzExclusive:async fn=>fn(),mzLoadManifest:async()=>{},mzEnsureCard:async()=> 'cloud-b',
  mzBody:(chat,id,reference)=>({...copy(chat),id,characterId:reference}),mzDigest:async value=>JSON.stringify(value),
  reloadCharacters:async()=>{},refreshList:async()=>{},renderAll(){},updateButtons(){},
  db:{getCharacter:async id=>copy(roles.get(id)),listChats:async()=>[...chats.values()].map(copy),getChat:async id=>copy(chats.get(id)),
   getMeta:async key=>copy(meta.get(key)),setMeta:async(key,value)=>meta.set(key,copy(value)),
   commitRoleMergeV028:async(before,after,key,manifest,jk,journal)=>{if(localFailure)throw Error('disk full');for(const row of after)chats.set(row.id,copy(row));meta.set(jk,copy(journal));if(key)meta.set(key,copy(manifest));}},
  mzCommit:async next=>{context.mzManifest=copy(next);},
  mzApi:async(url,method='GET',payload)=>{
   if(url==='/chats')return [...remote.values()].map(copy);
   const id=url.split('/').at(-1),old=remote.get(id);
   if(method==='GET')return copy(old);
   if(method==='PUT'){
    count++;if(count===failPut)throw Error('synthetic request failure');if(rollbackOffline&&count>failPut)throw Error('offline');
    assert.equal(payload.baseRev,old.rev);const row={...old,...copy(payload),rev:old.rev+1};remote.set(id,row);return copy(row);
   }throw Error('unexpected request');
  }
 });
 vm.runInContext(src,context);return {context,chats,remote,meta,roles,count:()=>count};
}
(async()=>{
 let f=fixture();assert.equal(f.context.roleOriginV028({id:'i',name:'Lina',builtIn:true}).label,'内置');
 assert.equal(f.context.roleOriginV028({id:'i',name:'Lina',versionSource:'复制'}).label,'副本');
 assert.equal(f.context.roleOriginV028({id:'i',cloudSource:{id:'r',rev:7}}).label,'云端导入 · 第 7 版');
 await f.context.mergeRoleChatsV028('a','b');assert.ok([...f.chats.values()].every(row=>row.characterId==='b'));assert.equal(f.roles.size,2);
 console.log('PASS provenance labels and all-local merge preserve both roles and chat contents');
 f=fixture();f.context.currentChat={id:'unsaved-draft',characterId:'a',draft:true};f.context.currentCharacter=copy(f.roles.get('a'));await f.context.mergeRoleChatsV028('a','b');assert.equal(f.context.currentChat.characterId,'a');assert.equal(f.context.currentCharacter.id,'a');console.log('PASS an unmoved opening draft retains matching chat and character identity');
 f=fixture({cloud:true});await f.context.mergeRoleChatsV028('a','b');assert.ok([...f.remote.values()].every(row=>row.characterRef==='cloud-b'&&row.body.characterId==='cloud-b'));assert.ok([...f.chats.values()].every(row=>row.characterId==='b'));
 assert.ok(Object.values(f.context.mzManifest.chats).every(row=>row.characterRef==='cloud-b'&&row.rev===2));console.log('PASS cloud body, metadata reference and local manifest commit together');
 f=fixture({cloud:true,failPut:2});await assert.rejects(f.context.mergeRoleChatsV028('a','b'),/已回滚/);assert.ok([...f.chats.values()].every(row=>row.characterId==='a'));assert.ok([...f.remote.values()].every(row=>row.characterRef==='cloud-a'));assert.equal(f.context.mzManifest.chats.one.rev,3);console.log('PASS partial cloud failure compensates committed remote writes and preserves local state');
 f=fixture({cloud:true,localFailure:true});await assert.rejects(f.context.mergeRoleChatsV028('a','b'),/已回滚/);assert.ok([...f.remote.values()].every(row=>row.characterRef==='cloud-a'));console.log('PASS local transaction failure compensates all remote moves');
 f=fixture({cloud:true,failPut:2,rollbackOffline:true});await assert.rejects(f.context.mergeRoleChatsV028('a','b'),/联网后重试/);assert.ok(f.meta.get('roleMergeV028:synthetic@example.test'));await assert.rejects(f.context.recoverRoleMergeV028(),/回滚尚未完成/);assert.ok([...f.chats.values()].every(row=>row.characterId==='a'));console.log('PASS offline rollback remains durable and stops normal sync until resolved');
 f=fixture({cloud:true});f.chats.get('one').title='unsynced';await assert.rejects(f.context.mergeRoleChatsV028('a','b'),/尚未同步/);assert.equal(f.count(),0);console.log('PASS unsynced local changes fail before first remote mutation');
})().catch(error=>{console.error(error);process.exitCode=1;});

// SHA-256 of the raw synthetic request on input 4e9e8f9, identical for both site profiles.
{
 require('node:test')('REG-02 synthetic Lina sends the same model request bytes as the input build',async()=>{
  const {createEnv,HTML_PATH}=require('./app-harness.cjs');
  async function send(htmlPath){
   const env=await createEnv({htmlPath,trackerEnabled:false});
   await env.send('合成：沿海岸往前走。');
   const requests=env.calls.filter(c=>c.kind==='chat');
   assert.equal(requests.length,1);return Buffer.from(requests[0].rawRequest,'utf8');
  }
  const bytes=await send(HTML_PATH);
  assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'),'0988576ec8ad3360ab6e68246330e3129f30c78c1b5719e8bae09d17661ea9a0');
  if(process.env.MIZUKI_C1_INPUT_HTML)assert.deepEqual(bytes,await send(process.env.MIZUKI_C1_INPUT_HTML));
 });
}
