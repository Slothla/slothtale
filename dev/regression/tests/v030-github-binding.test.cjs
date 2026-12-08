'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname,'../../..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const page = read('build/public/public/index.html');
const source = [
  read('src/sync/host.js'),
  read('src/sync/cloudflare.js'),
  page.slice(page.indexOf('async function mzApi('),page.indexOf('function mzDefaultCloud()')),
  read('src/sync/github_binding.js'),
  read('src/sync/github_recovery.js'),
  read('src/sync/github_ui.js')
].join('\n');
const config = {owner:'synthetic',repo:'sync',repoId:17,defaultBranch:'main',datasetId:'test_id'};
function fixture({site=false,stored=config,globals={}}={}) {
  const values = new Map([['mizuki.sync.github',JSON.stringify(stored)]]);
  const records=globals.records||new Map();
  const db={getMeta:async key=>records.get(key),db:{transaction(){
    const tx={objectStore:()=>({get(key){
      const req={result:records.has(key)?{key,value:records.get(key)}:undefined};
      queueMicrotask(()=>{req.onsuccess?.();tx.oncomplete?.();});
      return req;
    },put(row){records.set(row.key,row.value);}})};
    return tx;
  }}};
  const ctx = vm.createContext({db,loading:false,operationBusy:false,updateButtons(){},mzCommit(){}, mzPass(){}, mzSync(){}, mzEnsureCard(){}, mzCards:new Map(), $:()=>null, mzPrefs:{}, mzManifest:null,
    mzLoadManifest(){}, mzInitCards(){}, renderList(){}, renderCharacters(){}, uiReady:true, mzSyncStarted:true, mzMe:null, SlothCloud:{},
    Date, setTimeout, clearTimeout, mzReport(){},
    navigator:{onLine:true},
    window:{addEventListener(){},removeEventListener(){},fetch(){throw Error('unexpected transport');}},
    document:{querySelector:()=>site?{}:null},
    localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
    mzExclusive:fn=>fn(), location:{reload(){throw Error('unexpected reload');}}, ...globals
  });
  vm.runInContext(source,ctx);
  return ctx;
}
test('browser offline status respects read-only and manual sync skips transport',async()=>{
  let calls=0;
  const ctx=fixture({globals:{mzSync:()=>{calls++;}}});
  const status=()=>JSON.parse(JSON.stringify(ctx.syncGithubStatusV030()));
  ctx.navigator.onLine=false;
  assert.equal(status().state,'unbound');
  ctx.syncGithubBeforeBootstrapV030();
  const ready="syncGithubState={state:'ready',reason:null,retryAt:null}";
  vm.runInContext(ready,ctx);
  ctx.syncGithubOpen=async()=>{calls++;};
  assert.deepEqual(status(),{state:'paused',reason:'NetworkError',retryAt:null});
  await ctx.mzSync();
  assert.equal(calls,0);
  vm.runInContext("syncGithubState={state:'readonly',reason:'UnknownFormat',retryAt:null}",ctx);
  assert.deepEqual(status(),{state:'readonly',reason:'UnknownFormat',retryAt:null});
  vm.runInContext(ready,ctx);
  vm.runInContext("syncGithubAdapter={info:()=>({readOnly:'MissingDescriptor'})}",ctx);
  assert.deepEqual(status(),{state:'readonly',reason:'MissingDescriptor',retryAt:null});
  vm.runInContext("syncGithubAdapter=null;syncGithubState={state:'unbound',reason:null,retryAt:null}",ctx);
  assert.deepEqual(status(),{state:'unbound',reason:null,retryAt:null});
});
test('a sync queued while online does not mark the binding ready if it runs offline',async()=>{
  let release;
  const queue=new Promise(resolve=>{release=resolve;});
  const ctx=fixture({globals:{mzSync:()=>queue.then(()=>ctx.mzPass())}});
  ctx.syncGithubBeforeBootstrapV030();
  vm.runInContext("syncGithubAdapter={info:()=>({})};syncGithubState={state:'paused',reason:'NetworkError',retryAt:null}",ctx);
  const pending=ctx.mzSync();
  ctx.navigator.onLine=false;
  release();
  await pending;
  ctx.navigator.onLine=true;
  assert.equal(ctx.syncGithubStatusV030().state,'paused');
  await ctx.mzSync();
  assert.equal(ctx.syncGithubStatusV030().state,'ready');
});
test('bind and token replacement recover on failure and stay disabled after success',async()=>{
  for (const binding of [null,config]) {
    const elements={}, reports=[];
    const ctx=fixture({globals:{
      wsEl:(_,tag,textContent)=>{
        const element={textContent,append(){}};
        (elements[tag]??=[]).push(element);
        return element;
      },
      wsButton(){},runUI:action=>action()
    }});
    const password=ctx.syncGithubRenderBindForm({},binding,message=>reports.push(message));
    const [form]=elements.form, [submit]=elements.button;
    const submitLabel=submit.textContent;
    if (!binding) elements.input[0].value='synthetic/sync';
    const submitForm=()=>{
      password.value='synthetic-test-token';
      return form.onsubmit({preventDefault(){}});
    };
    ctx.syncGithubBindV030=async()=>{throw ctx.syncGithubError(401,'Unauthorized');};
    await submitForm();
    assert.match(reports.at(-1),/请检查令牌是否已过期/);
    assert.equal(submit.textContent,submitLabel);
    assert.equal(submit.disabled,false);
    ctx.syncGithubBindV030=async()=>{};
    await submitForm();
    assert.equal(submit.textContent,binding?submitLabel:'绑定中…');
    assert.equal(submit.disabled,true);
  }
});
test('upload toast only appears for a confirmed GitHub send that needs a card upload',async()=>{
  const toasts=[],calls=[];
  const cards=new Map();
  const ctx=fixture({globals:{showToast:message=>toasts.push(message),mzCards:cards,
    mzEnsureCard:async(...args)=>{calls.push(args);return 'remote';}}});
  const approved={approvedPrivate:true};
  await ctx.mzEnsureCard('card',approved);
  ctx.syncGithubBeforeBootstrapV030();
  await ctx.mzEnsureCard('card');
  assert.deepEqual(toasts,[]);
  const extra={source:'synthetic'};
  assert.equal(await ctx.mzEnsureCard('card',approved,extra),'remote');
  cards.set('card',{remoteId:'remote'});
  await ctx.mzEnsureCard('card',approved);
  assert.deepEqual(toasts,['正在上传角色卡，第一次会慢一点']);
  assert.deepEqual(calls,[['card',approved],['card',undefined],['card',approved,extra],['card',approved]]);
});
test('site priority, early account selection and unavailable GitHub methods',async()=>{
  for (const [site,stored] of [[true,config],[false,{...config,repoId:'17'}],[false,null]]) {
    const ctx = fixture({site,stored});
    assert.equal(ctx.syncGithubBeforeBootstrapV030(),true);
    assert.equal(ctx.mzMe,null);
    assert.equal(ctx.syncAdapterV030().id,'cloudflare');
  }
  const ctx = fixture();
  assert.equal(ctx.syncGithubBeforeBootstrapV030(),true);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.mzMe)),{email:'github:17',admin:false,features:[],github:true});
  for (const method of ['list','get','put','remove','ensureDataset']) {
    await assert.rejects(ctx.syncAdapterV030()[method](),{status:503,code:'BindingUnavailable'});
  }
  for (const method of ['beginPass','endPass','info']) {
    assert.throws(()=>ctx.syncAdapterV030()[method](),{status:503,code:'BindingUnavailable'});
  }
  const ready = {id:'github'};
  ctx.ready=ready;
  vm.runInContext('syncGithubAdapter=ready',ctx);
  assert.equal(ctx.syncAdapterV030(),ready);
  await assert.rejects(ctx.mzApi('/me'),{status:503,code:'BindingUnavailable'});
});
test('source scope admits legacy CF or the exact GitHub repository',()=>{
  const ctx = fixture(), scopes = [null,{}, {scope:'github:17'}, {scope:'github:18'}];
  ctx.mzMe={email:'member@example.test'};
  assert.deepEqual(scopes.map(s=>ctx.cloudSourceInScopeV030(s)),[false,true,false,false]);
  ctx.syncGithubBeforeBootstrapV030();
  assert.deepEqual(scopes.map(s=>ctx.cloudSourceInScopeV030(s)),[false,false,true,false]);
});
test('startup fails closed on absent credentials or changed repository identity',async()=>{
  const ctx=fixture();
  ctx.syncGithubBeforeBootstrapV030();
  const storage=ctx.syncGithubStorageV030;
  ctx.syncGithubStorageV030=id=>({...storage(id),read:async()=>''});
  await ctx.syncGithubStartV030();
  assert.equal(ctx.syncGithubStatusV030().reason,'MissingToken');
  ctx.syncGithubStorageV030=id=>({...storage(id),read:async()=>'synthetic-only'});
  for (const [remote,reason] of [[{...config,repoId:18},'IdentityMismatch'],
       [{...config,defaultBranch:'other'},'IdentityMismatch'],[{...config,datasetId:'other'},'UnknownFormat']]) {
    ctx.createGithubAdapterV030=()=>({ensureDataset:async()=>remote});
    await ctx.syncGithubStartV030();
    assert.equal(ctx.syncGithubStatusV030().reason,reason);
    await assert.rejects(ctx.syncAdapterV030().list('cards'),{status:503});
  }
});
test('unbinding during startup prevents stale connections, reports and state changes',async()=>{
  for (const step of ['mzLoadManifest','syncGithubOpen','mzStartSync']) {
    const ctx=fixture(), reports=[];
    ctx.location.reload=()=>{};
    ctx.mzReport=()=>reports.push(ctx.syncGithubStatusV030().state);
    ctx.syncGithubBeforeBootstrapV030();
    let connections=0;
    ctx.syncGithubOpen=async()=>{connections++;return {info:()=>({})};};
    let resume, entered;
    const waiting=new Promise(resolve=>{entered=resolve;});
    ctx[step]=()=>new Promise((resolve,reject)=>{
      if (step==='syncGithubOpen') connections++;
      resume=()=>step==='mzLoadManifest'?resolve():reject(Error('synthetic startup failure'));
      entered();
    });
    const startup=ctx.syncGithubStartV030();
    await waiting;
    await ctx.syncGithubUnbindV030();
    resume();
    await startup;
    assert.equal(connections,step==='mzLoadManifest'?0:1,step);
    assert.deepEqual(reports,[],step);
    assert.equal(ctx.syncGithubStatusV030().state,'unbound',step);
  }
});
test('local config write failure restores the previous credential',async()=>{
  const ctx=fixture();
  let saved='synthetic-previous';
  ctx.syncGithubStorageV030=()=>({read:async()=>saved,save:async v=>{saved=v;}});
  ctx.createGithubAdapterV030=()=>({ensureDataset:async()=>config});
  ctx.localStorage.setItem=()=>{throw Error('synthetic quota');};
  await assert.rejects(ctx.syncGithubBindV030({...config,token:'synthetic-next'}),{status:503});
  assert.equal(saved,'synthetic-previous');
  assert.equal(ctx.syncGithubConfigV030().repoId,17);
});
test('rollback preserves an absent credential, and restores a forgotten one',async()=>{
  for (const previous of [undefined,'synthetic-previous']) {
    const ctx=fixture(), secrets=new Map(previous ? [[17,previous]] : []);
    ctx.syncGithubStorageV030=()=>({read:()=>secrets.get(17),save:v=>secrets.set(17,v),forget:()=>secrets.delete(17)});
    ctx.createGithubAdapterV030=()=>({ensureDataset:async()=>config});
    ctx.localStorage.setItem=ctx.localStorage.removeItem=()=>{throw Error('synthetic quota');};
    await assert.rejects(ctx.syncGithubBindV030({...config,token:'synthetic-next'}),{status:503});
    assert.equal(secrets.has(17),!!previous);
    await assert.rejects(ctx.syncGithubUnbindV030({forgetToken:true}),{status:503});
    assert.equal(secrets.has(17),!!previous);
    assert.equal(secrets.get(17),previous);
  }
});
test('pass preserves the thrown error, releases the snapshot and classifies failures',async()=>{
  for (const [fields,state,reason,clear] of [
    [{defer:true},'ready',null,false],[{localValidation:true},'ready',null,false],
    [{status:413},'ready',null,false],[{status:422},'ready',null,false],
    [{status:401},'paused','Unauthorized',true],[{status:403},'paused','Forbidden',true],
    [{status:403,code:'RefRejected'},'paused','RefRejected',false],
    [{status:423,reason:'MissingDescriptor'},'readonly','MissingDescriptor',false],
    [{status:503},'paused','ServiceUnavailable',false],[{},'paused','NetworkError',false]
  ]) {
    const calls=[], error=Object.assign(Error('fixture'),fields);
    const ctx=fixture({globals:{mzPass:async()=>{calls.push('pass');throw error;}}});
    ctx.syncGithubBeforeBootstrapV030();
    ctx.adapter={beginPass:()=>calls.push('begin'),endPass:()=>calls.push('end'),info:()=>({})};
    vm.runInContext("syncGithubAdapter=adapter;syncGithubState={state:'ready',reason:null,retryAt:null}",ctx);
    await assert.rejects(ctx.mzPass(),e=>e===error);
    assert.deepEqual(calls,['begin','pass','end']);
    assert.equal(ctx.syncGithubStatusV030().state,state);
    assert.equal(ctx.syncGithubStatusV030().reason,reason);
    assert.equal(ctx.syncAdapterV030()===ctx.adapter,!clear);
    if (clear) {
      await assert.rejects(ctx.mzPass(),{defer:true});
      assert.equal(ctx.syncGithubStatusV030().reason,reason);
    }
  }
});
test('offline startup loads local state and an online event resumes startup',async()=>{
  const calls=[], ctx=fixture();
  ctx.syncGithubBeforeBootstrapV030();
  ctx.localStorage.setItem('mizuki.site.github:17','{"enabled":true}');
  ctx.mzInitCards=()=>{assert.equal(ctx.mzPrefs.enabled,true);calls.push('cards');};
  ctx.mzLoadManifest=()=>calls.push('manifest');
  ctx.mzStartSync=()=>calls.push('start');
  let online;
  ctx.window.addEventListener=(event,listener,opts)=>{
    assert.equal(event,'online');assert.equal(opts.once,true);online=listener;
  };
  ctx.syncGithubOpen=async()=>{calls.push('offline');throw Error('offline');};
  await ctx.syncGithubStartV030();
  assert.deepEqual(calls,['cards','manifest','offline']);
  ctx.syncGithubOpen=async()=>{calls.push('open');return {info:()=>({})};};
  await online();
  assert.deepEqual(calls,['cards','manifest','offline','cards','manifest','open','start']);
  assert.equal(ctx.syncGithubStatusV030().state,'ready');
});
test('startup reports connection failures and initialization exceptions',async()=>{
  const ctx=fixture(), reasons=[];
  ctx.syncGithubBeforeBootstrapV030();
  ctx.mzReport=()=>reasons.push(ctx.syncGithubStatusV030().reason);
  ctx.syncGithubOpen=async()=>{throw Error('offline');};
  await ctx.syncGithubStartV030();
  ctx.mzInitCards=()=>{throw Error('initialization failed');};
  await ctx.syncGithubStartV030();
  assert.deepEqual(reasons,['NetworkError','BindingUnavailable']);
});
test('unbind removes the online listener and cancels a scheduled retry',async()=>{
  const window=new EventTarget(), timers=new Map();
  const removed=[];
  window.removeEventListener=(type,listener)=>{
    removed.push([type,listener]);
    EventTarget.prototype.removeEventListener.call(window,type,listener);
  };
  let nextTimer=0, opens=0, reloads=0;
  const ctx=fixture({globals:{window,
    setTimeout:fn=>{timers.set(++nextTimer,fn);return nextTimer;},
    clearTimeout:id=>timers.delete(id),
    location:{reload(){reloads++;}}
  }});
  ctx.syncGithubBeforeBootstrapV030();
  ctx.syncGithubOpen=async()=>{
    opens++;
    throw Object.assign(Error('limited'),{status:429,retryAt:Date.now()+60000});
  };
  await ctx.syncGithubStartV030();
  window.dispatchEvent(new Event('online'));
  assert.equal(timers.size,1);
  await ctx.syncGithubStartV030(); // Register the listener again while the timer is pending.
  await ctx.syncGithubUnbindV030();
  assert.equal(timers.size,0);
  assert.deepEqual(removed,[['online',ctx.syncGithubOnline]]);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.syncGithubStatusV030())),
    {state:'unbound',reason:null,retryAt:null});
  window.dispatchEvent(new Event('online'));
  assert.equal(timers.size,0);
  assert.equal(opens,2);
  assert.equal(reloads,1);
});
function settingsFixture(){
  const elements=new Map(), buttons=new Map();
  const element=()=>({style:{},closest:element,querySelector:element,after(){},append(){},replaceChildren(){},setAttribute(){},classList:{toggle(){}}});
  for (const id of ['wsDefault','mzAutoPrivate','wsExport','mzSiteSettings']) elements.set(id,element());
  const ctx=fixture({globals:{
    $:id=>elements.get(id),
    document:{querySelector:()=>null,createElement:()=>({...element(),set id(id){elements.set(id,this);}})},
    AbortController,
    updateButtons(){for (const button of buttons.values()) button.disabled=ctx.operationBusy;},
    wsEl:(_,tag,label)=>{
      const el=element();
      if (tag==='button') buttons.set(label,el);
      return el;
    },
    mzSync:()=>ctx.mzPass()
  }});
  const runUI=read('src/app/04000_settings_archive_and_models.js').match(/^async function runUI\(task\).*$/m)[0];
  const wsButton=read('src/app/05419_role_workspace.js').match(/^function wsButton\([\s\S]*?^}/m)[0];
  vm.runInContext(runUI+'\n'+wsButton,ctx);
  ctx.syncGithubBeforeBootstrapV030();
  return {ctx,buttons,render:()=>ctx.syncGithubRenderSettingsV030(element(),()=>{})};
}
test('settings allow a manual NetworkError retry through mzSync',async()=>{
  const {ctx,buttons,render}=settingsFixture();
  vm.runInContext("syncGithubState={state:'paused',reason:'NetworkError',retryAt:null}",ctx);
  ctx.syncGithubOpen=async()=>({info:()=>({})});
  render();
  const sync=buttons.get('立即同步');
  assert.equal(sync.disabled,false);
  await sync.onclick();
  assert.equal(ctx.syncGithubStatusV030().state,'ready');
});
test('inspection reapplies live sync eligibility after completion, cancellation and errors',async()=>{
  const {ctx,buttons,render}=settingsFixture();
  const setState=state=>vm.runInContext('syncGithubState='+JSON.stringify(state),ctx);
  setState({state:'readonly',reason:'MissingDescriptor'});
  render();
  const sync=buttons.get('立即同步'), inspect=buttons.get('查看缺失清单'), cancel=buttons.get('取消检查');
  for (const outcome of ['complete','cancel','error','ready']) {
    let finish;
    ctx.syncGithubDiagnoseV035=({signal})=>new Promise((resolve,reject)=>{
      finish=()=>resolve({complete:true,issues:[]});
      signal.addEventListener('abort',()=>resolve({cancelled:true,issues:[]}));
      if (outcome==='error') finish=()=>reject(Error('synthetic inspection failure'));
    });
    const pending=inspect.onclick();
    assert.ok(ctx.operationBusy && sync.disabled && inspect.disabled);
    assert.equal(cancel.disabled,false);
    if (outcome==='ready') setState({state:'ready'});
    if (outcome==='cancel') cancel.onclick();
    else finish();
    await pending;
    assert.equal(ctx.operationBusy,false);
    assert.equal(sync.disabled,outcome!=='ready');
    assert.ok(cancel.hidden && !inspect.disabled);
  }
});
test('manual sync retries RefRejected with the retained adapter',async()=>{
  let passes=0;
  const ctx=fixture({globals:{mzSync:()=>ctx.mzPass(),mzPass:async()=>{
    if (++passes===1) throw Object.assign(Error('protected branch'),{status:403,code:'RefRejected'});
  }}});
  ctx.syncGithubBeforeBootstrapV030();
  ctx.adapter={info:()=>({})};
  vm.runInContext('syncGithubAdapter=adapter',ctx);
  await assert.rejects(ctx.mzSync(),{code:'RefRejected'});
  assert.equal(ctx.syncGithubStatusV030().reason,'RefRejected');
  await ctx.mzSync();
  assert.equal(ctx.syncAdapterV030(),ctx.adapter);
  assert.equal(ctx.syncGithubStatusV030().state,'ready');
});
test('sync reopens once before queuing a pass and defers blocked bindings',async()=>{
  const ctx=fixture({globals:{mzSync:()=>ctx.mzPass()}});
  ctx.syncGithubBeforeBootstrapV030();
  let opens=0, finish;
  ctx.syncGithubOpen=()=>{opens++;return new Promise(resolve=>{finish=resolve;});};
  vm.runInContext("syncGithubState={state:'paused',reason:'NetworkError',retryAt:null}",ctx);
  const runs=[ctx.mzSync(),ctx.mzSync()];
  assert.equal(opens,1);
  finish({info:()=>({})});
  await Promise.all(runs);
  assert.equal(ctx.syncGithubStatusV030().state,'ready');
  vm.runInContext("syncGithubAdapter=null;syncGithubState={state:'paused',reason:'ServiceUnavailable',retryAt:null}",ctx);
  ctx.syncGithubOpen=async()=>{opens++;throw Object.assign(Error(),{status:401});};
  await assert.rejects(ctx.mzSync(),{defer:true});
  assert.equal(ctx.syncGithubStatusV030().reason,'Unauthorized');
  for(const reason of ['Unauthorized','Forbidden','MissingToken','IdentityMismatch','MissingDataset']) {
    ctx.blockedReason=reason;
    vm.runInContext("syncGithubState={state:'paused',reason:blockedReason,retryAt:null}",ctx);
    await assert.rejects(ctx.mzSync(),{defer:true});
  }
  assert.equal(opens,2);
});
test('rebuild skips empty companion rediscoveries but commits relinks and pending chat writes',async()=>{
  const writes=[], ctx=fixture({globals:{mzCommit:(...args)=>writes.push(args)}});
  ctx.syncGithubBeforeBootstrapV030();
  ctx.mzCompanionDirty=new Set(['lina']);
  ctx.mzManifest={githubLocalCompanions:['remote'],companions:{}};
  const next=structuredClone(ctx.mzManifest);
  next.companions.remote={rev:0,localId:'lina'};
  await ctx.mzCommit(next);
  assert.deepEqual(next.companions,{});
  assert.equal(writes.length,0);
  assert.equal(ctx.mzCompanionDirty.size,0);
  next.companions.remote={rev:0,localId:'lina'};
  await ctx.mzCommit(next,[{id:'chat'}]);
  assert.equal(writes.length,1);
  next.companions.remote={rev:0,localId:'lina',remotePending:true};
  await ctx.mzCommit(next);
  assert.equal(next.companions.remote.remotePending,true);
  next.companions.remote.rev=2;
  await ctx.mzCommit(next);
  assert.equal(next.githubLocalCompanions.length,0);
  assert.equal(writes.length,3);
});
test('read-only verification lists three kinds in one snapshot and preserves every local baseline',async()=>{
  const f=blockedRebuildFixture(), calls=[];
  f.ctx.mzManifest={chats:{gone:{rev:3}},companions:{same:{rev:1},ahead:{rev:2},absent:{rev:1}}};
  f.ctx.mzCards.set('lina',{remoteId:'live',rev:9});
  const manifest=structuredClone(f.ctx.mzManifest), cards=structuredClone(f.ctx.mzCards);
  f.adapter.beginPass=()=>calls.push('begin');
  f.adapter.list=async kind=>{calls.push(kind);return {rows:[{id:'live',rev:2}]};};
  f.adapter.endPass=()=>calls.push('end');
  assert.equal((await f.ctx.syncGithubRebuildV030()).verified,true);
  assert.deepEqual(calls,['begin','cards','chats','companion','end']);
  assert.deepEqual(f.ctx.mzManifest,manifest);
  assert.deepEqual(f.ctx.mzCards,cards);
  assert.deepEqual(f.commits,[]);
});
function blockedRebuildFixture() {
  const ctx=fixture({globals:{structuredClone,mzManifest:{chats:{},companions:{}},mzManifestKey:'manifest',
    IDBKeyRange:{bound(){}},cloudStubKeyV029:()=>'stubs'}});
  ctx.syncGithubBeforeBootstrapV030();
  const key=ctx.syncGithubRecoveryKey(config);
  const blocked={schema:1,scope:{...ctx.syncGithubScope(config)},generation:8,phase:'blocked',
    reason:'MissingDescriptor',head:'previous',excluded:{},results:[]};
  const records=new Map([[key,structuredClone(blocked)]]), commits=[];
  let reloads=0;
  ctx.location.reload=()=>{reloads++;};
  const remote={...config}, adapters=[];
  const adapter={ensureDataset:async options=>{assert.equal(options.create,false);return remote;},
    beginPass(){},endPass(){},list:async()=>({rows:[]})};
  ctx.createGithubAdapterV030=options=>{adapters.push(options);return adapter;};
  ctx.syncGithubStorageV030=()=>({read:async()=>'synthetic-only',async reconcile(update){
    const pending=[], writes=new Map();
    let aborted=false;
    const request=result=>{const req={result};pending.push(req);return req;};
    const store={transaction:{abort(){aborted=true;}},put:row=>writes.set(row.key,structuredClone(row.value)),
      get:k=>request(records.has(k)?{key:k,value:structuredClone(records.get(k))}:undefined),
      openCursor:()=>request(null)};
    update(store,store);
    for (const req of pending) {
      req.onsuccess?.();
      if (aborted) throw Error('aborted');
    }
    if (writes.size) commits.push([...writes.keys()]);
    for (const [k,v] of writes) records.set(k,v);
  }});
  return {ctx,key,blocked,records,commits,remote,adapter,adapters,get reloads(){return reloads;}};
}
test('GH-R01/R02 live cards compare with old B under the blocked generation',async()=>{
 const f=blockedRebuildFixture(),c=f.ctx;
 c.TextEncoder=TextEncoder;c.crypto=require('node:crypto').webcrypto;c.appError=message=>Error(message);
 vm.runInContext(read('src/core/role_fields.js'),c);
 vm.runInContext(page.slice(page.indexOf('const cardEqualV035='),page.indexOf('/* One local transaction')),c);
 const scope={...c.syncGithubScope(config),remoteId:'x'},base={name:'Lina',intro:'B'},local={...base},remote={...base,intro:'R'};
 const oldBasis={rev:4,complete:true,fields:await c.cardFactsV035(c.cardCellsV035(base))};
 const link={remoteId:'x',rev:4,cardSyncV035:{schema:1,projectionVersion:1,scope,basis:oldBasis}};
 const storage=c.syncGithubStorageV030;
 c.syncGithubStorageV030=(...args)=>{
  const host=storage(...args);
  return {...host,reconcile:update=>host.reconcile((meta,roles)=>{
   const get=roles.get.bind(roles);
   update(meta,{get:id=>{const req=get(id);Object.defineProperty(req,'result',{get:()=>structuredClone(local)});return req;}});
  })};
 };
 f.records.set('card:lina',link);
 c.mzCardKey=id=>'card:'+id;f.adapter.get=async()=>({id:'x',rev:4,visibility:'private',body:remote});
 const verify=()=>c.syncGithubRebuildV030(config,[{localId:'lina',remoteId:'x'}]);
 let result=await verify();assert.equal(result.verified,true);assert.equal(result.state,'readonly');
 assert.equal(result.plans[0].plan.changes.length,1);assert.equal(result.plans[0].expectedLink.cardSyncV035.basis.rev,4);
 local.intro='L';assert.equal((await verify()).plans[0].plan.conflicts.length,1);
 delete link.cardSyncV035;assert.equal((await verify()).plans[0].plan.conflicts.length,1);
 link.localOnly=true;assert.equal((await verify()).verified,false);delete link.localOnly;
 f.adapter.get=async()=>{throw Error('interrupted');};result=await verify();assert.equal(result.verified,false);
 assert.equal(f.commits.length,0);assert.equal(f.records.get(f.key).phase,'blocked');
});
test('confirmed verification preserves the active barrier and ordinary open still rejects',async()=>{
  const f=blockedRebuildFixture();
  await assert.rejects(f.ctx.syncGithubOpen(config),{status:423,reason:'MissingDescriptor'});
  assert.equal(f.adapters.length,0);
  await f.ctx.syncGithubOpen(config,true);
  await assert.rejects(f.adapters[0].beforeWrite(),{status:423,reason:'MissingDescriptor'});
  const verified=await f.ctx.syncGithubRebuildV030();
  assert.equal(verified.state,'readonly'); assert.equal(verified.verified,true);
  assert.equal(f.reloads,0);
  assert.deepEqual(f.commits,[]);
  assert.deepEqual(f.records.get(f.key),f.blocked);
  await assert.rejects(f.adapters[1].beforeWrite(),{status:423});
  await assert.rejects(f.ctx.syncGithubOpen(config),{status:423});
});
test('legacy verification leaves an absent recovery record absent',async()=>{
  const f=blockedRebuildFixture();
  f.records.delete(f.key);
  vm.runInContext("syncGithubState={state:'readonly',reason:'MissingDescriptor',retryAt:null}",f.ctx);
  assert.equal((await f.ctx.syncGithubRebuildV030()).verified,true);
  assert.equal(f.records.has(f.key),false);
  assert.deepEqual(f.commits,[]);
});
test('rebuild rejects local and remote scope mismatches without updating either local store',async()=>{
  for (const [field,other] of [['repoId',18],['datasetId','other'],['defaultBranch','other']]) {
    for (const source of ['record','remote']) {
      const f=blockedRebuildFixture();
      if (source==='record') f.records.get(f.key).scope[field]=other;
      else f.remote[field]=other;
      const before=structuredClone(f.records.get(f.key));
      assert.equal((await f.ctx.syncGithubRebuildV030()).state,'readonly');
      assert.equal(f.reloads,0);
      assert.equal(f.adapters.length,source==='record'?0:1);
      assert.deepEqual(f.commits,[]);
      assert.deepEqual(f.records.get(f.key),before);
      await assert.rejects(f.ctx.syncGithubOpen(config),{status:423});
    }
  }
});
test('rebuild retains the barrier on read failure, concurrent change or transaction abort',async()=>{
  for (const fault of ['network','generation','rebind','abort']) {
    const f=blockedRebuildFixture();
    f.adapter.beginPass=()=>{
      if (fault==='network') throw TypeError('synthetic network failure');
      if (fault==='generation') f.records.get(f.key).generation++;
      if (fault==='rebind') f.ctx.localStorage.setItem('mizuki.sync.github',JSON.stringify({...config,datasetId:'other'}));
    };
    if (fault==='abort') f.adapter.endPass=()=>{
      f.ctx.syncGithubStorageV030=()=>({reconcile:async()=>{throw Error('synthetic transaction failure');}});
    };
    const result=await f.ctx.syncGithubRebuildV030();
    assert.equal(result.state,'readonly',fault);
    assert.equal(result.verified,false);
    assert.equal(f.ctx.syncGithubStatusV030().reason,f.blocked.reason);
    assert.equal(f.reloads,0);
    assert.deepEqual(f.commits,[]);
    assert.deepEqual(f.records.get(f.key),{...f.blocked,generation:fault==='generation'?9:8});
  }
});
test('reconcile propagates the callback exception after abort',async()=>{
  const ctx=fixture(), cause=Error('synthetic cursor failure');
  const tx={objectStore(){return {};},abort(){this.onabort();}};
  ctx.db={db:{transaction:()=>tx}};
  await assert.rejects(ctx.syncGithubStorageV030(17).reconcile(()=>{throw cause;}),e=>e===cause);
  assert.equal(ctx.syncGithubError(423,'UnknownFormat').code,'ReadOnly');
});
test('a foreign card keeps its provenance label without a view action for its remote ID',()=>{
  const ctx=fixture(), buttons=[], labels=[];
  ctx.wsEl=(_,tag,text)=>labels.push(text);
  ctx.wsButton=(_,label)=>buttons.push(label);
  const hooks=page.slice(page.indexOf('  roleOrigin(role,localOrigin){'),page.indexOf('  missingRoleName('));
  const actions=vm.runInContext('({'+hooks+'})',ctx);
  ctx.mzCards=new Map();
  ctx.syncGithubBeforeBootstrapV030();
  for (const [scope,allowed] of [['github:18',false],[undefined,false],['github:17',true]]) {
    buttons.length=0;
    const role={id:'lina',cloudSource:{id:'shared-id',scope,rev:3}};
    const origin=actions.roleOrigin(role,{kind:'local'});
    assert.equal(origin.label,'云端导入 · 第 3 版');
    actions.renderRoleOriginDetails({},role,origin,{});
    assert.equal(buttons.includes('查看云端卡'),allowed);
    assert.ok(labels.at(-1).includes('shared-id'));
  }
});

test('first read-only failure persists before inspection and survives a clean page and another writer',async()=>{
  const records=new Map(), first=fixture({globals:{records}});
  first.syncGithubBeforeBootstrapV030();
  first.original=Object.assign(Error('synthetic'),{status:423,reason:'MissingDescriptor'});
  await first.syncGithubFailure(first.original,config);
  const key=first.syncGithubRecoveryKey(config);
  assert.equal(records.get(key).phase,'blocked');
  assert.equal(records.get(key).scope.account,'github:17');
  for(const entry of [{...config,defaultBranch:'main/review'},{...config,datasetId:'other'}]){
    assert.notEqual(first.syncGithubRecoveryKey(entry),key);
  }
  const next=fixture({globals:{records}});
  next.syncGithubBeforeBootstrapV030();
  await next.syncGithubStartV030();
  assert.equal(next.syncGithubStatusV030().state,'readonly');
  await assert.rejects(next.syncGithubCheckWritable(config),{status:423,reason:'MissingDescriptor'});
  assert.equal(records.size,1);
});

test('read-only history reason survives a 429 and a failed verification',async()=>{
  const f=blockedRebuildFixture();
  f.records.get(f.key).reason='HistoryRewritten';
  f.adapter.beginPass=()=>{throw Object.assign(Error('limited'),{status:429,retryAt:Date.now()+60000});};
  const result=await f.ctx.syncGithubRebuildV030();
  assert.equal(result.reason,'RateLimited'); assert.equal(result.verified,false);
  vm.runInContext("syncGithubAdapter={info:()=>({pausedUntil:Date.now()+60000})}",f.ctx);
  assert.equal(f.ctx.syncGithubStatusV030().state,'readonly');
  assert.equal(f.ctx.syncGithubStatusV030().reason,'HistoryRewritten');
});
test('a failed barrier write releases pending readers and subsequent writes can retry', async()=>{
  const f=blockedRebuildFixture(), original=f.ctx.syncGithubStorageV030;
  f.ctx.syncGithubStorageV030=()=>({reconcile:async()=>{throw Error('synthetic IDB error');}});
  await assert.rejects(f.ctx.syncGithubBlock(config,'MissingDescriptor'));
  f.ctx.syncGithubStorageV030=original;
  assert.equal((await f.ctx.syncGithubBarrier(config)).phase,'blocked');
  f.records.delete(f.key);
  await f.ctx.syncGithubBlock(config,'HistoryRewritten');
  assert.equal(f.records.get(f.key).reason,'HistoryRewritten');
});
test('diagnostic head is saved only for the same still-active generation',async()=>{
  for (const change of ['none','ready','generation','initially ready']) {
    const f=blockedRebuildFixture(), initial=f.records.get(f.key);
    if (change==='initially ready') initial.phase='ready';
    f.ctx.syncGithubKnownV035=async()=>({known:[],copies:new Map()});
    f.adapter.diagnose=async()=>{
      if (change==='ready') initial.phase='ready';
      if (change==='generation') initial.generation++;
      return {head:'new',issues:[],complete:true};
    };
    if (change==='initially ready') await assert.rejects(f.ctx.syncGithubDiagnoseV035());
    else await f.ctx.syncGithubDiagnoseV035();
    assert.equal(f.records.get(f.key).head,change==='none'?'new':'previous');
    assert.equal(f.records.get(f.key).phase,change.includes('ready')?'ready':'blocked');
    assert.equal(f.commits.length,change==='none'?1:0);
  }
});
test('diagnosis waits for a pending barrier and cannot resume against a different generation',async()=>{
  const f=blockedRebuildFixture(), handle={}, key=f.key;
  f.ctx.syncGithubKnownV035=async()=>({known:[],copies:new Map()});
  let release, calls=0;
  f.ctx.pending=new Promise(resolve=>{release=resolve;});
  vm.runInContext('syncGithubBlockWrites.set(syncGithubRecoveryKey(syncGithubConfigV030()),pending)',f.ctx);
  f.adapter.diagnose=async()=>{calls++;return {head:'pinned',issues:[],continuation:handle,budgetReached:true};};
  const pending=f.ctx.syncGithubDiagnoseV035();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.adapters.length,0);
  release();
  assert.equal((await pending).continuation,handle);
  assert.deepEqual(f.commits,[]);
  f.records.get(key).generation++;
  await assert.rejects(f.ctx.syncGithubDiagnoseV035({continuation:handle}),{status:423});
  assert.equal(calls,1);
  assert.deepEqual(f.commits,[]);
});
