"""C6 native IndexedDB rollback, one-version retry, and post-commit failures."""
from browser_v030_stage3_5c_save import run

ATOMIC = r"""
const snapshot=async()=>{const out={};for(const table of ['characters','meta','chats','chatIndex','snapshots'])out[table]=await db._all(table);return out;};
async function inject(store,key,test){
 const original=IDBObjectStore.prototype.put;let hit=false;
 IDBObjectStore.prototype.put=function(value,...rest){
  if(this.name===store&&(!key||value.key===key)){hit=true;throw new DOMException('synthetic quota','QuotaExceededError');}
  return original.call(this,value,...rest);
 };
 try{await failure(test,/synthetic quota|未完成|aborted/i);check(hit,'wrong fault site '+store);}
 finally{IDBObjectStore.prototype.put=original;}
}
D.set(s,'supplement','Synthetic draft');D.stage(s,'lore',[{id:'entry-A',title:'Synthetic A',content:'Synthetic entry'}]);
D.stage(s,'tracker',{mode:'replace',text:JSON.stringify({ourdreamTracker:1,fields:[{key:'location',label:'Location',type:'text',initial:'Synthetic town',evidence:'character'}],instructions:'',userEditable:false}),chatId:currentChat.id});
const initial=await snapshot(),yes=async()=>true;
check((await C.save(s,async()=>false)).status==='已取消'&&same(initial,await snapshot()),'cancel wrote');
for(const [store,key] of [['characters'],['meta',roleHistoryKey(id)],['meta','beforeTrackerDefinitionChange'],['snapshots'],['chats'],['chatIndex']]){
 await inject(store,key,()=>C.save(s,yes));
 check(same(await snapshot(),initial)&&s.edits.size&&s.pending.size===2,'partial write or lost draft '+store);
}
const parkedChat=currentChat;
await failure(()=>C.save(s,async()=>{currentChat=null;return true;}),/聊天|追踪器/);
check(same(initial,await snapshot()),'switch during review wrote');
currentChat=parkedChat;
const pendingChat=await db.getChat(currentChat.id);
await failure(()=>C.save(s,async()=>{await new Promise((ok,fail)=>{const tx=db.db.transaction('chats','readwrite');tx.oncomplete=ok;tx.onabort=()=>fail(tx.error);tx.objectStore('chats').delete(pendingChat.id);});return true;}),/聊天|追踪器/);
check(!await history()&&!(await db._all('snapshots')).length,'missing chat left partial state');
await db.putChat(pendingChat);
const [a,b]=await Promise.all([C.save(s,yes),C.save(s,yes)]);
check(a===b&&(await history()).length===2&&(await db._all('snapshots')).length===1&&reloadCount===1,'duplicate transaction/effects');
check((await db.getMeta('beforeTrackerDefinitionChange')).backup&&((await get()).lore[0].id==='entry-A'),'compound write');
D.set(s,'intro','Generation A');
let ready,release;const waiting=new Promise(r=>ready=r),gate=new Promise(r=>release=r);
const job=C.save(s,async()=>{ready();await gate;return true;});await waiting;D.set(s,'intro','Generation B');release();await job;
check((await get()).intro==='Generation A'&&D.view(s).intro==='Generation B'&&D.dirty(s),'lost next generation');
let calls=0;reloadCharacters=async()=>{if(++calls===1)throw Error('synthetic refresh');};
const receipt=await C.save(s),versions=(await history()).length;
check(receipt.status.includes('待刷新')&&(await get()).intro==='Generation B','wrong post-commit status');
await Promise.all([C.refresh(receipt),C.refresh(receipt)]);check(calls===2&&!receipt.effects.size&&(await history()).length===versions,'refresh rewrote history');
const companion={...role,id:'synthetic-companion',mode:'companion',scriptPermission:'deny',scriptControlsV026:{confirmed:false}};
await db.putCharacter(companion);const cs=D.open(companion),key='companion:'+cs.id;
const oldArchive=emptyCompanionArchive();await db.setMeta(key,oldArchive);
const change=[{field:'relationship',from:{present:true,value:oldArchive.relationship},to:{present:true,value:{text:'Synthetic relationship',history:[]}}}];
D.stage(cs,'archive',change);D.set(cs,'intro','Synthetic combined');
const missing={...companion,id:'missing-key'};await db.putCharacter(missing);
const ms=D.open(await db.getCharacter(missing.id));D.stage(ms,'archive',change);
await failure(()=>C.save(ms,yes),/档案底本缺失/);
check(await db.getMeta('companion:'+ms.id)===undefined&&!await db.getMeta(roleHistoryKey(ms.id)),'missing key matched a default');
D.stage(ms,'archive',null);
D.stage(ms,'manualArchive',{before:undefined,ops:[{type:'relationship',label:'关系说明',text:'Lina',at:iso()}]});
await failure(()=>C.save(ms,async()=>{await db.setMeta('companion:'+ms.id,undefined);return true;}),/档案已改变/);
check(!await db.getMeta(roleHistoryKey(ms.id))&&D.dirty(ms),'missing and present undefined were conflated');
const before=await snapshot();await inject('meta',key,()=>C.save(cs,yes));check(same(before,await snapshot()),'archive failure split role');
await C.save(cs,yes);const n=(await db.getMeta(roleHistoryKey(cs.id))).length;
D.stage(cs,'archive',[{field:'relationship',from:change[0].to,to:{present:true,value:null}}]);
await C.save(cs,yes);check((await db.getMeta(key)).relationship===null&&(await db.getMeta(roleHistoryKey(cs.id))).length===n,'archive-only role version');
"""

if __name__ == "__main__":
    run(ATOMIC)

