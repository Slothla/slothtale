const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');
const source = fs.readFileSync(require('node:path').join(__dirname,'../sync.js'),'utf8');
function device(server) {
  const chats = new Map(), meta = new Map(), notices = [];
  const context = vm.createContext({
    crypto:require('node:crypto').webcrypto, TextEncoder, structuredClone, clone:structuredClone,
    uid:require('node:crypto').randomUUID, iso:()=>new Date().toISOString(), Event, showToast:msg=>notices.push(msg),
    setInterval:()=>{}, setTimeout:()=>1, clearTimeout:()=>{}, window:{addEventListener(){},dispatchEvent(){}},
    document:{querySelector:()=>false}, navigator:{onLine:true}, mzMe:{email:'member@example.com'},
    mzEnsureCard:async()=>'remote-card', mzLocalCard:async()=>'local-card',
    renderList(){}, updateButtons(){}, renderAll(){}, refreshList:async()=>{}, $:()=>({inert:false}), setHome(){},
    currentChat:null, state:{}, operationBusy:false, pendingWrites:0, loading:false, summarizing:false,
    memoTimer:null,summaryTimer:null,uiReady:true, mzApi:server.api,
    db:{
      getMeta:async key=>structuredClone(meta.get(key)), getChat:async id=>structuredClone(chats.get(id)),
      listChats:async()=>Array.from(chats.values()), getCharacter:async id=>({id}),
      async saveCloudChanges(key,manifest,bodies) {
        for (const chat of bodies) chats.set(chat.id,structuredClone(chat));
        meta.set(key,structuredClone(manifest));
      }
    }
  });
  vm.runInContext(source,context);
  return {chats,meta,notices,context,run(code){return vm.runInContext(code,context)}};
}
function server() {
  const rows = new Map();
  let sequence = 0;
  const api = async (path,method='GET',payload={})=>{
    const [root,query=''] = path.split('?');
    const id = root.slice('/chats/'.length);
    if (root === '/chats') {
      const since = Number(new URLSearchParams(query).get('since') || 0);
      return [...rows.values()].filter(row=>row.updatedAt>since).map(({body,...meta})=>meta);
    }
    assert.equal(root,'/chats/'+id);
    const previous = rows.get(id);
    if (method==='GET') return structuredClone(previous);
    if ((previous?.rev||0)!==payload.baseRev) throw Object.assign(Error('conflict'),{status:409});
    const row = {id, rev:payload.baseRev+1,updatedAt:++sequence, characterRef:payload.characterRef||previous?.characterRef};
    if (method==='DELETE') Object.assign(row,{deleted:true,withdrawn:payload.withdrawn,body:null});
    else row.body = structuredClone(payload.body);
    rows.set(id,row);
    return structuredClone(row);
  };
  return {api,rows};
}
async function setup(srv) {
  const a=device(srv),b=device(srv);
  const chat={id:'local-chat',characterId:'local-card',messages:[{id:'m',role:'assistant',content:'hello'}],title:'test'};
  a.chats.set(chat.id,chat);
  await a.run("mzSetCloud({id:'local-chat',characterId:'local-card'})");
  await a.run('mzSync()');await b.run('mzStartSync()');
  assert.equal(b.chats.size,1);
  return {a,b};
}
function append(chat,text) {chat.messages.push({id:text,content:text,role:'user'});}
test('concurrent offline changes fork; revisions converge and cleanup respects trash and withdrawal',async()=>{
  const srv=server(),{a,b}=await setup(srv);
  const original=a.chats.get('local-chat'), peer=[...b.chats.values()][0];
  append(original,'one');append(peer,'two');
  b.context.navigator.onLine=false;await b.run('mzSync()');
  await a.run('mzSync()'); b.context.navigator.onLine=true;
  await b.run('mzSync()');await a.run('mzSync()');
  const contents=dev=>[...dev.chats.values()].map(c=>c.messages.at(-1).content).sort();
  assert.deepEqual(contents(a),['one','two']);assert.deepEqual(contents(b),['one','two']);
  assert.ok(b.notices.some(n=>n.includes('分支')));
  const revisions=[...srv.rows.values()].map(r=>r.rev);
  await b.run('mzSync()');await a.run('mzSync()');
  assert.deepEqual([...srv.rows.values()].map(r=>r.rev),revisions);
  original.archivedAt=new Date().toISOString();
  await a.run('mzSync()');await b.run('mzSync()');
  assert.ok([...b.chats.values()].find(c=>c.messages.at(-1).content==='one').archivedAt);
  const branch=[...a.chats.values()].find(c=>c.messages.at(-1).content==='two');
  await a.context.mzWithdraw(branch);await a.run('mzSync()');await b.run('mzSync()');
  assert.equal(a.context.mzChatCloud(branch.id),false);assert.equal(branch.archivedAt,undefined);
  assert.ok([...b.chats.values()].every(c=>!!c.archivedAt));
  assert.ok([...srv.rows.values()].every(r=>r.deleted));
});
test('a crash after successful PUT and lost response recovers the acknowledged revision without forking',async()=>{
  const srv=server(),{a}=await setup(srv);
  const original = srv.api;
  append(a.chats.get('local-chat'),'latest');
  a.context.mzApi=async(...args)=>{
    const reply = await original(...args);
    if (args[1]==='PUT') throw Error('connection closed');
    return reply;
  };
  await a.run('mzSync()'); a.context.mzApi=original;await a.run('mzSync()');
  assert.equal(a.chats.size,1);
  assert.equal(a.context.mzSyncStatus(),'已同步');
  assert.equal([...srv.rows.values()][0].rev,2);
});
test('editing during a PUT retains the newly edited local snapshot for a subsequent save',async()=>{
  const srv=server(),{a}=await setup(srv);
  append(a.chats.get('local-chat'),'first');
  let wake,started;
  const startedPromise = new Promise(resolve=>{started=resolve});
  a.context.mzApi=async(...args)=>{
    if(args[1]==='PUT') {started(); await new Promise(resolve=>{wake=resolve});}
    return srv.api(...args);
  };
  const inFlight=a.run('mzSync()');await startedPromise;
  append(a.chats.get('local-chat'),'second');a.context.mzNoteChatSave('local-chat');
  wake();await inFlight;a.context.mzApi=srv.api;
  await a.run('mzSync()');
  assert.equal([...srv.rows.values()][0].body.messages.at(-1).content,'second');
});
test('a 409 between listing and PUT creates a durable branch and the next pass uploads it',async()=>{
  const srv=server(),{a,b}=await setup(srv);
  append(a.chats.get('local-chat'),'A');append([...b.chats.values()][0],'B');
  let intervened=false;
  b.context.mzApi=async(...args)=>{
    if(!intervened && args[1]==='PUT') {intervened=true;await a.run('mzSync()');}
    return srv.api(...args);
  };
  await b.run('mzSync()');assert.equal(b.chats.size,2);
  await b.run('mzSync()');await a.run('mzSync()');
  assert.deepEqual([...srv.rows.values()].map(r=>r.body.messages.at(-1).content).sort(),['A','B']);
});
test('remote deletion while this device is offline preserves edited messages in a new branch',async()=>{
  const srv=server(),{a,b}=await setup(srv);
  a.chats.get('local-chat').archivedAt='2026-11-25';
  append([...b.chats.values()][0],'offline');
  await a.run('mzSync()');await b.run('mzSync()');await a.run('mzSync()');
  assert.equal([...srv.rows.values()].filter(r=>r.deleted).length,1);
  assert.deepEqual([...srv.rows.values()].filter(r=>!r.deleted).map(r=>r.body.messages.at(-1).content),['offline']);
  assert.equal([...b.chats.values()].filter(c=>!!c.archivedAt).length,1);
});
test('no upload while streaming or editing; unchanged local saves do not advance revision',async()=>{
  const srv=server(),{a}=await setup(srv);
  const row=()=>[...srv.rows.values()][0];
  append(a.chats.get('local-chat'),'in progress');
  a.context.loading=true;await a.run('mzSync()');assert.equal(row().rev,1);
  a.context.loading=false;a.context.operationBusy=true;await a.run('mzSync()');assert.equal(row().rev,1);
  a.context.operationBusy=false;await a.run('mzSync()');assert.equal(row().rev,2);
  a.context.mzNoteChatSave('local-chat');await a.run('mzSync()');assert.equal(row().rev,2);
});
test('a blocked credential in one chat does not stall another queued chat',async()=>{
  const srv=server(), {a}=await setup(srv);
  const original=a.chats.get('local-chat');
  append(original,'blocked');
  const other=structuredClone(original);
  other.id='second';
  other.messages=[];
  a.chats.set(other.id,other);
  await a.run("mzSetCloud({id:'second',characterId:'local-card'})");
  a.context.mzApi=async(path,method,data)=>{
    if(method==='PUT' && data.body.messages.some(m=>m.content==='blocked'))
      throw Object.assign(Error('凭据'),{localValidation:true});
    return srv.api(path,method,data);
  };
  await a.run('mzSync()');
  assert.equal(srv.rows.size,2);
  assert.equal(a.run('mzSyncStatus()'),'未同步');
});
