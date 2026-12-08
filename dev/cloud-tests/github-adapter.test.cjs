'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {readFileSync} = require('node:fs');
const {createHash, webcrypto} = require('node:crypto');
const {resolve} = require('node:path');
const vm = require('node:vm');
const root = resolve(__dirname, '../..');
const base = 'https://api.github.com/repos/synthetic/sync';
const source = readFileSync(resolve(root,'src/sync/github.js'),'utf8');
const factory = vm.runInNewContext(source + '\ncreateGithubAdapterV030', {
  TextEncoder, TextDecoder, AbortSignal, crypto:webcrypto, structuredClone
});
const token = 'synthetic-only-in-header';
const card = (baseRev, text = '合成卡') => ({baseRev, title:text, body:{text}, visibility:'private'});
const chat = (baseRev, characterRef = 'a') => ({baseRev, title:'合成对话', characterRef, preview:'片段', lastAt:'42', body:{turn:1}});
const archive = baseRev => ({baseRev, title:'合成档案', body:{updatedAt:123}});
const matches = (status, extra = {}) => e => {
  assert.equal(e.status, status);
  for (const [k,v] of Object.entries(extra)) assert.equal(e[k],v);
  assert.ok(!String(e).includes(token));
  return true;
};

async function fixture(t) {
  // Windows can run the mock with inherited file handles even when child-process
  // named pipes are unavailable. Each test still starts its own loopback server.
  const fs=require('node:fs'), windows=process.platform==='win32';
  const logfile=windows ? resolve(require('node:os').tmpdir(),'github-mock-'+require('node:crypto').randomUUID()+'.log') : null;
  const output=windows ? fs.openSync(logfile,'wx') : 'pipe';
  const child = spawn('python3',[resolve(__dirname,'mock_github.py'),'--serve'],
    {stdio:['ignore',output,'inherit']});
  if (windows) fs.closeSync(output);
  const exit = once(child,'exit');
  t.after(async () => { child.kill(); await exit; if (windows) fs.unlinkSync(logfile); });
  async function address() {
    if (!windows) return String((await once(child.stdout,'data'))[0]).trim();
    for (let attempt=0;attempt<500;attempt++) {
      const line=fs.readFileSync(logfile,'utf8');
      if (line.includes('\n')) return line.trim();
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    throw Error('mock startup timed out');
  }
  const url = await Promise.race([address(),exit.then(() => { throw Error('mock exited before startup'); })]);
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/repos\/synthetic\/sync$/);
  async function api(path, method = 'GET', body, scenario = 'normal', expectedStatus) {
    const response = await fetch(url + path,{method,headers:{'X-Mock-Scenario':scenario,'Content-Type':'application/json'},
      body:body === undefined ? undefined : JSON.stringify(body)});
    if (expectedStatus !== undefined) assert.equal(response.status,expectedStatus);
    else assert.ok(response.ok,path + ' ' + response.status);
    return response.json();
  }
  function client(serializer = async (_, data) => JSON.stringify(data)) {
    const f = {time:100000, scenario:() => 'normal', intercept:null};
    const adapter = factory({owner:'synthetic',repo:'sync',token,serialize:serializer,
      now:() => f.time,sleep:async ms => { f.time += ms; },
      fetch:async (target, options) => {
        assert.ok(target === base || target.startsWith(base + '/'));
        assert.equal(options.headers.Authorization, 'Bearer ' + token);
        assert.equal(options.cache,'no-store');
        assert.ok(!new Headers(options.headers).has('cache-control'));
        assert.equal(options.mode,'cors');
        assert.equal(options.credentials,'omit');
        assert.equal(options.redirect,'error');
        assert.ok(options.headers['X-GitHub-Api-Version']);
        const path = target.slice(base.length), headers = {...options.headers};
        delete headers.Authorization;
        assert.ok(![target,JSON.stringify(headers),options.body].join('').includes(token));
        if (f.intercept) await f.intercept(path,options.method);
        headers['X-Mock-Scenario'] = f.scenario(path,options.method);
        headers['X-Mock-Time'] = String(f.time);
        const response = await fetch(url + path,{...options,headers});
        if (options.method === 'GET' && (!path || path.startsWith('/git/ref/') || path.startsWith('/compare/'))) {
          assert.equal(response.headers.get('cache-control'),'private, max-age=60');
        }
        return f.filter ? f.filter(path,response) : response;
      }});
    return Object.assign(f,{adapter});
  }
  const head = async () => (await api('/git/ref/heads/main')).object.sha;
  const commit = sha => api('/git/commits/' + sha);
  async function files(sha) {
    const c = await commit(sha);
    return (await api('/git/trees/' + c.tree.sha + '?recursive=1')).tree.filter(e => e.type === 'blob');
  }
  async function manual(edits, parent, force = false) {
    parent ??= await head();
    const c = await commit(parent);
    const tree = await api('/git/trees','POST',{base_tree:c.tree.sha,tree:edits.map(e => ({mode:'100644',type:'blob',...e}))});
    const result = await api('/git/commits','POST',{tree:tree.sha,parents:[parent],message:'synthetic manual edit'});
    await api('/git/refs/heads/main','PATCH',{sha:result.sha,force},force ? 'force' : 'normal');
    return result.sha;
  }
  const records = () => api('/fixture/requests');
  const first = client();
  async function init() { await first.adapter.ensureDataset({create:true}); return first.adapter; }
  return {api,head,files,commit,manual,records,client,first,init};
}

test('private dataset, nonempty repository, explicit creation, marker identity and unrelated file preservation',async t => {
  const f = await fixture(t), a = f.first.adapter;
  for (const [scenario,reason] of [['public','NotPrivate'],['empty409','EmptyRepo'],['empty404','EmptyRepo']]) {
    f.first.scenario = () => scenario;
    await assert.rejects(a.ensureDataset({create:true}),e => {
      if (reason === 'EmptyRepo') assert.match(e.message,/README/);
      return matches(503,{code:'BindingUnavailable',reason})(e);
    });
  }
  f.first.scenario = () => 'normal';
  await f.manual([{path:'README.md',content:'synthetic fixture'}]);
  const start = await f.head();
  await assert.rejects(a.ensureDataset({create:false}),matches(503,{reason:'MissingDataset'}));
  await assert.rejects(a.ensureDataset({create:'false'}),matches(503,{reason:'MissingDataset'}));
  assert.equal(await f.head(),start);
  const dataset = await a.ensureDataset({create:true});
  assert.equal(dataset.repoId,17);
  assert.equal(dataset.defaultBranch,'main');
  assert.ok(dataset.datasetId);
  assert.deepEqual(await a.ensureDataset({create:true}),dataset);
  assert.ok((await f.files(await f.head())).some(e => e.path === 'README.md'));
  assert.ok((await f.records()).filter(r => r.method === 'PATCH').every(r => r.force === false));
});

test('three row projections, revisions, tombstones, withdrawal and explicit companion revival',async t => {
  const f = await fixture(t), a = await f.init();
  assert.ok(Object.isFrozen(a));
  for (const [kind,id,make] of [['cards','a',card],['chats','c',chat],['companion','a',archive]]) {
    let written = await a.put(kind,id,make(0));
    assert.deepEqual(Object.keys(written).sort(),['id','rev','updatedAt','deleted','withdrawn','title','preview','characterRef','lastAt','visibility'].sort());
    assert.equal(written.rev,1);
    assert.equal(written.id,id);
    assert.equal(written.deleted,false);
    assert.equal(written.withdrawn,false);
    assert.equal(typeof written.updatedAt,'number');
    assert.equal(written.visibility,'private');
    assert.equal(written.title,make(0).title);
    if (kind === 'chats') {
      assert.equal(written.preview,'片段');
      assert.equal(written.characterRef,'a');
      assert.equal(written.lastAt,'42');
    }
    written = await a.put(kind,id,make(1));
    assert.equal(written.rev,2);
    assert.deepEqual((await a.list(kind)).rows[0],written);
    const fetched = await a.get(kind,id);
    assert.ok(!('owner' in fetched));
    assert.deepEqual(fetched.body,make(1).body);
    await assert.rejects(a.remove(kind,id,{baseRev:1}),matches(409,{rev:2,message:'服务器版本已变化。'}));
  }
  const withdrawn = await a.remove('chats','c',{baseRev:2,withdrawn:true});
  assert.ok(withdrawn.withdrawn && withdrawn.deleted);
  assert.equal((await a.get('chats','c')).body,null);
  await assert.rejects(a.put('chats','c',chat(3)),matches(409,{rev:3}));
  await a.remove('companion','a',{baseRev:2});
  await assert.rejects(a.put('companion','a',archive(3)),matches(409,{rev:3}));
  assert.equal((await a.put('companion','a',{...archive(3),revive:true})).rev,4);
  assert.equal((await a.remove('cards','a',{baseRev:2})).rev,3);
  assert.equal((await a.get('companion','a')).rev,5);
  await assert.rejects(a.put('cards','a',card(3)),matches(409,{rev:3}));
});

test('reference constraints and atomic cascade only for an existing live archive',async t => {
  const f = await fixture(t), a = await f.init();
  for (const [kind,id,payload] of [['chats','c',chat(0)],['companion','a',archive(0)]]) {
    await assert.rejects(a.put(kind,id,payload),matches(422,{message:'请先上传这段对话使用的角色卡。'}));
  }
  await a.put('cards','a',card(0));
  await a.put('chats','c',chat(0));
  await assert.rejects(a.remove('cards','a',{baseRev:1}),matches(422,{message:'还有云端对话使用这张卡，请先撤回或删除相关对话。'}));
  await a.remove('chats','c',{baseRev:1});
  await a.put('companion','a',archive(0));
  const before = await f.head();
  await a.remove('cards','a',{baseRev:1});
  assert.equal((await f.commit(await f.head())).parents[0].sha,before);
  assert.ok((await a.get('companion','a')).deleted);
  await a.put('cards','alone',card(0));
  await a.remove('cards','alone',{baseRev:1});
  await assert.rejects(a.get('companion','alone'),matches(404));
});

test('same-parent ref races recheck versions and references on the winning head',async t => {
  const f = await fixture(t), a = await f.init(), b = f.client().adapter;
  function onPatch(action) {
    f.first.intercept = async (_,method) => {
      if (method === 'PATCH') { f.first.intercept = null; await action(); }
    };
  }
  onPatch(() => b.put('cards','b',card(0)));
  await a.put('cards','a',card(0));
  assert.equal((await a.list('cards')).rows.length,2);
  f.first.scenario = () => 'nonff409';
  onPatch(() => b.put('cards','a',card(1,'winner')));
  await assert.rejects(a.put('cards','a',card(1,'loser')),matches(409,{rev:2}));
  onPatch(() => b.put('chats','c',chat(0)));
  await assert.rejects(a.remove('cards','a',{baseRev:2}),matches(422));
  onPatch(() => b.remove('cards','b',{baseRev:1}));
  await assert.rejects(a.put('chats','orphan',chat(0,'b')),matches(422));
  assert.equal((await a.get('chats','c')).characterRef,'a');
  await assert.rejects(a.get('chats','orphan'),matches(404));
});

test('protected branch stops immediately, unrelated races retry at most twice',async t => {
  const f = await fixture(t), a = await f.init(), b = f.client().adapter;
  for (const scenario of ['protected409','protected']) {
    f.first.scenario = () => scenario;
    const n = (await f.records()).length;
    await assert.rejects(a.put('cards','a',card(0)),matches(403,{
      code:'RefRejected',message:'分支受保护或 GitHub 拒绝了更新，请检查仓库设置。'
    }));
    const calls = (await f.records()).slice(n);
    assert.equal(calls.filter(r => r.method === 'PATCH').length,1);
    assert.ok(calls.at(-1).path.startsWith('/git/ref/'));
  }
  f.first.scenario = () => 'normal';
  let count = 0;
  f.first.intercept = async (_,method) => { if (method === 'PATCH') await b.put('cards','r' + (++count),card(0)); };
  await assert.rejects(a.put('cards','a',card(0)),matches(409,{rev:0}));
  assert.equal(count,3);
});

test('incremental tree comparison, unchanged cursor, truncated recursive tree fallback',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  await a.put('cards','b',card(0));
  f.first.scenario = () => 'truncated';
  const start = (await f.records()).length;
  const {rows,cursor} = await a.list('cards','');
  assert.equal(rows.length,2);
  const calls = (await f.records()).slice(start);
  const recursive = calls.findIndex(r => r.path.endsWith('?recursive=1'));
  assert.ok(recursive >= 0);
  assert.ok(calls.slice(recursive+1).some(r => r.path.startsWith('/git/trees/') && !r.path.includes('?')));
  const n = (await f.records()).length;
  assert.equal((await a.list('cards',cursor)).rows.length,0);
  assert.equal((await f.records()).length,n);
  const oldFiles = await f.files(await f.head());
  await a.put('cards','a',card(1,'changed'));
  const files = await f.files(await f.head());
  const sha = files.find(e => e.path.includes('/objects/') && e.path.endsWith('/a.json')).sha;
  const mark = (await f.records()).length;
  const delta = await a.list('cards',cursor);
  assert.equal(delta.rows.length,1);
  assert.equal(delta.rows[0].id,'a');
  assert.notEqual(delta.cursor,cursor);
  const loaded = (await f.records()).slice(mark).filter(r => r.path.startsWith('/git/blobs/'));
  assert.deepEqual(loaded.map(r => r.path),['/git/blobs/' + sha]);
  assert.ok(oldFiles.some(e => e.path.endsWith('/b.json')));
});

for (const reason of ['HistoryRewritten','MissingDescriptor','ForkedObject','UnknownFormat']) {
  test('read-only state suppresses cursor and subsequent writes: ' + reason,async t => {
    const f = await fixture(t), a = await f.init(), initial = await f.head();
    await a.put('cards','a',card(0));
    const {cursor} = await a.list('cards');
    const entry = (await f.files(await f.head())).find(e => e.path.includes('/objects/'));
    if (reason === 'HistoryRewritten') await f.manual([{path:'other',content:'fork'}],initial,true);
    if (reason === 'MissingDescriptor') await f.manual([{path:entry.path,sha:null}]);
    if (reason === 'ForkedObject') {
      const blob = await f.api('/git/blobs/' + entry.sha);
      const d = JSON.parse(Buffer.from(blob.content,'base64'));
      d.title = 'changed without a revision';
      await f.manual([{path:entry.path,content:JSON.stringify(d)}]);
    }
    if (reason === 'UnknownFormat') await f.manual([{path:'mizuki-sync/v1/dataset.json',content:'{"formatVersion":2}'}]);
    const fresh = f.client().adapter;
    await assert.rejects(fresh.list('cards',cursor),matches(423,{code:'ReadOnly',reason}));
    assert.equal(fresh.info().readOnly,reason);
    const n = (await f.records()).length;
    await assert.rejects(fresh.put('cards','b',card(0)),matches(423,{reason}));
    assert.equal((await f.records()).length,n);
    if (reason === 'UnknownFormat') await assert.rejects(f.client().adapter.ensureDataset({create:true}),matches(423,{reason}));
  });
}

test('rate-limit headers, exponential fallback, zero network while paused',async t => {
  const f = await fixture(t);
  for (const [scenario,until] of [['limited',160000],['primary',900000],['secondary',160000]]) {
    const c = f.client(), a = c.adapter;
    c.scenario = () => scenario;
    await assert.rejects(a.list('cards'),matches(429,{retryAt:until}));
    assert.equal(a.info().pausedUntil,until);
    const n = (await f.records()).length;
    for (const action of [() => a.get('cards','a'),() => a.put('cards','a',card(0)),() => a.ensureDataset(),() => a.list('chats')]) {
      await assert.rejects(action(),matches(429,{retryAt:until}));
    }
    assert.equal((await f.records()).length,n);
    c.time = until;
    if (scenario === 'secondary') {
      await assert.rejects(a.list('cards'),matches(429,{retryAt:until+120000}));
      c.time += 120000;
    }
    c.scenario = () => 'normal';
    await a.ensureDataset({create:true});
  }
});

test('fake-clock write spacing, read-through blob cache, pinned and implicit pass lifetime',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  await a.put('cards','b',card(0));
  const writes = (await f.records()).filter(r => r.method !== 'GET');
  for (let i=1;i<writes.length;i++) assert.ok(writes[i].time - writes[i-1].time >= 1000);
  const c = f.client(), reader = c.adapter;
  const first = await reader.get('cards','a');
  first.body.text = 'local mutation';
  const mark = (await f.records()).length;
  assert.equal((await reader.get('cards','a')).body.text,'合成卡');
  assert.equal((await f.records()).length,mark);
  await reader.list('cards');
  await reader.list('cards');
  const refs = async () => (await f.records()).filter(r => r.path === '/git/ref/heads/main').length;
  const n = await refs();
  c.time += 5001;
  await reader.list('cards');
  assert.equal(await refs(),n+1);
  reader.beginPass();
  await reader.list('cards');
  await a.put('cards','a',card(1,'new'));
  const m = await refs();
  c.time += 10000;
  assert.equal((await reader.get('cards','a')).rev,1);
  assert.equal(await refs(),m);
  reader.beginPass();
  assert.equal((await reader.get('cards','a')).rev,2);
});

for (const method of ['PATCH','commit']) {
  for (const timing of ['before','after']) {
    test('lost response ' + timing + ' ' + method + ' converges with old baseRev',async t => {
      const f = await fixture(t), a = await f.init(), start = await f.head(), intended = card(0,'断线🌙');
      f.first.scenario = (path,verb) => {
        if (method === 'PATCH' ? verb === 'PATCH' : path === '/git/commits' && verb === 'POST') {
          f.first.scenario = () => 'normal';
          return 'disconnect-' + timing;
        }
        return 'normal';
      };
      await assert.rejects(a.put('cards','a',intended),matches(undefined,{code:'UnknownOutcome'}));
      if (timing === 'after' && method === 'PATCH') {
        await assert.rejects(a.put('cards','a',intended),matches(409,{rev:intended.baseRev+1}));
      } else {
        assert.equal(await f.head(),start);
        assert.equal((await a.put('cards','a',intended)).rev,1);
      }
      assert.equal((await f.commit(await f.head())).parents[0].sha,start);
      assert.deepEqual((await a.get('cards','a')).body,intended.body);
    });
  }
}

test('UTF-8 byte budget, content addressing and both inline/blob write paths',async t => {
  const f = await fixture(t), a = await f.init(), id = 'mz_appearance_v027_demo';
  const small = card(0,'小🌙'), big = {...card(1),body:{text:'测🌙'.repeat(160000)}};
  await a.put('cards',id,small);
  const tree = (await f.records()).filter(r => r.entries).at(-1);
  assert.ok(tree.entries.every(e => e.inline));
  const shard = createHash('sha256').update(id).digest('hex').slice(0,2);
  assert.ok(tree.entries.some(e => e.path === 'mizuki-sync/v1/objects/cards/' + shard + '/' + id + '.json'));
  await a.put('cards',id,big);
  assert.ok((await f.records()).filter(r => r.entries).at(-1).entries.some(e => e.path.includes('/bodies/') && !e.inline));
  assert.deepEqual(Buffer.from(JSON.stringify((await a.get('cards',id)).body)),Buffer.from(JSON.stringify(big.body)));
  const mark = (await f.records()).length;
  await assert.rejects(a.put('cards',id,{...card(2),body:{x:'x'.repeat(16*1024*1024)}}),matches(413));
  assert.equal((await f.records()).length,mark);
  f.first.scenario = () => 'no-inline';
  await a.put('cards',id,{...small,baseRev:2});
  assert.ok((await f.records()).filter(r => r.entries).at(-1).entries.every(e => !e.inline));
  assert.deepEqual((await a.get('cards',id)).body,small.body);
});

test('serializer and request boundaries, exact errors, only verified object absence is 404',async t => {
  const f = await fixture(t), a = await f.init(), secretError = Object.assign(Error('已拦截'),{localValidation:true});
  const c = f.client(async path => { assert.equal(path,'/companion/a'); throw secretError; });
  const count = (await f.records()).length;
  await assert.rejects(c.adapter.put('companion','a',archive(0)),e => e === secretError);
  await assert.rejects(a.put('cards','a',{...card(0),visibility:'public'}),matches(422,{message:'GitHub 同步只支持私人卡。'}));
  await assert.rejects(a.get('cards','../invalid'),matches(400));
  assert.equal((await f.records()).length,count);
  for (const [scenario,status] of [['missing',503],['branch404',503],['unauthorized',401],['denied',403]]) {
    f.first.scenario = () => scenario;
    await assert.rejects(a.put('cards','a',card(0)),matches(status));
  }
  f.first.scenario = () => 'normal';
  await assert.rejects(a.get('cards','a'),matches(404));
  await assert.rejects(a.remove('cards','a',{baseRev:0}),matches(404));
  assert.ok(!JSON.stringify([await f.records(),a.info(),Object.keys(a)]).includes(token));
});

test('successful publish refreshes the explicit pass and preserves the previous cursor for delta',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  a.beginPass();
  const prior = await a.list('cards');
  await f.client().adapter.put('cards','b',card(0));
  await a.put('cards','a',card(1));
  assert.equal((await a.get('cards','a')).rev,2);
  assert.notEqual((await a.list('cards')).cursor,prior.cursor);
  const delta = await a.list('cards',prior.cursor);
  assert.deepEqual(Array.from(delta.rows,r => r.id).sort(),['a','b']);
});

test('same-revision manual edit cannot be overwritten by a conditional writer',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  const entry = (await f.files(await f.head())).find(e => e.path.includes('/objects/'));
  const blob = await f.api('/git/blobs/' + entry.sha);
  const d = JSON.parse(Buffer.from(blob.content,'base64'));
  await f.manual([{path:entry.path,content:JSON.stringify({...d,title:'manual'})}]);
  await assert.rejects(a.put('cards','a',card(1)),matches(423,{reason:'ForkedObject'}));
});

test('body path must match descriptor SHA and size, rejected on read, update and removal',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  const entry = (await f.files(await f.head())).find(e => e.path.includes('/bodies/'));
  const start = await f.manual([{path:entry.path,content:'{"text":"different"}'}]);
  for (const action of [b => b.get('cards','a'), b => b.put('cards','a',card(1)), b => b.remove('cards','a',{baseRev:1})]) {
    await assert.rejects(action(f.client().adapter),matches(423,{reason:'ForkedObject'}));
  }
  assert.equal(await f.head(),start);
});

test('concurrent marker initialization adopts the winner and preserves unrelated files',async t => {
  const f = await fixture(t), a = f.first.adapter, b = f.client().adapter;
  await f.manual([{path:'README.md',content:'synthetic fixture'}]);
  let winner;
  f.first.intercept = async (_,method) => {
    if (method === 'PATCH') { f.first.intercept = null; winner = await b.ensureDataset({create:true}); }
  };
  const id = await a.ensureDataset({create:true});
  assert.equal(id.datasetId,winner.datasetId);
  assert.deepEqual((await f.files(await f.head())).map(r => r.path),['README.md','mizuki-sync/v1/dataset.json']);
});

test('32 MiB LRU evicts the least recently read body and admits an exact 16 MiB JSON body',async t => {
  const f = await fixture(t), a = await f.init();
  const mib = 1024*1024;
  for (const [id,size] of [['a',9*mib],['b',9*mib],['c',16*mib]]) {
    const body = {text:id.repeat(size - Buffer.byteLength(JSON.stringify({text:''})))};
    await a.put('cards',id,{baseRev:0,body});
  }
  const b = f.client().adapter;
  for (const id of ['a','b','a','c']) assert.ok((await b.get('cards',id)).body.text.startsWith(id));
  const bodyCalls = async id => {
    const files = await f.files(await f.head());
    const sha = files.find(e => e.path.includes('/bodies/') && e.path.endsWith('/' + id + '.json')).sha;
    return (await f.records()).filter(r => r.path === '/git/blobs/' + sha).length;
  };
  const n = await bodyCalls('a'), m = await bodyCalls('b');
  await b.get('cards','a');
  assert.equal(await bodyCalls('a'),n);
  await b.get('cards','b');
  assert.equal(await bodyCalls('b'),m+1);
});

test('native fetch timeout on commit or ref has no status and does not expose transport details',async t => {
  const f = await fixture(t), a = await f.init();
  for (const endpoint of ['/git/commits','/git/refs/heads/main']) {
    f.first.intercept = async path => {
      if (path === endpoint) throw new DOMException('synthetic timeout ' + token,'TimeoutError');
    };
    await assert.rejects(a.put('cards','a',card(0)),matches(undefined,{code:'UnknownOutcome'}));
  }
});

test('body without its descriptor blocks a cold read and conditional creation',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  const entry = (await f.files(await f.head())).find(e => e.path.includes('/objects/'));
  const h = await f.manual([{path:entry.path,sha:null}]);
  await assert.rejects(f.client().adapter.get('cards','a'),matches(423,{reason:'MissingDescriptor'}));
  await assert.rejects(f.client().adapter.put('cards','a',card(0)),matches(423,{reason:'MissingDescriptor'}));
  assert.equal(await f.head(),h);
});

test('lost PATCH response in an explicit pass immediately exposes the published body',async t => {
  const f = await fixture(t), a = await f.init();
  a.beginPass();
  await assert.rejects(a.get('cards','a'),matches(404));
  f.first.scenario = (_,method) => method === 'PATCH' ? 'disconnect-after' : 'normal';
  await assert.rejects(a.put('cards','a',card(0,'已发布')),matches(undefined,{code:'UnknownOutcome'}));
  assert.equal((await a.get('cards','a')).body.text,'已发布');
});

test('plan conflict inside the implicit window refreshes the revision',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  assert.equal((await a.get('cards','a')).rev,1);
  await f.client().adapter.put('cards','a',card(1));
  await assert.rejects(a.put('cards','a',card(1)),matches(409,{rev:2}));
  assert.equal((await a.get('cards','a')).rev,2);
});

test('endPass restores five-second expiry after a pinned pass',async t => {
  const f = await fixture(t), writer = await f.init(), c = f.client(), reader = c.adapter;
  reader.beginPass();
  assert.equal((await reader.list('cards')).rows.length,0);
  await writer.put('cards','a',card(0));
  reader.endPass();
  assert.equal((await reader.get('cards','a')).rev,1);
  await writer.put('cards','a',card(1));
  c.time += 4999;
  assert.equal((await reader.get('cards','a')).rev,1);
  c.time++;
  assert.equal((await reader.get('cards','a')).rev,2);
});

test('HTTP-date, invalid reset, expired reset and backoff after recovery',async t => {
  const f = await fixture(t), c = f.first, a = await f.init();
  for (const [scenario,until] of [['retry-date',180000],['bad-reset',240000],['past-reset',241000]]) {
    c.scenario = () => scenario;
    await assert.rejects(a.list('cards'),matches(429,{retryAt:until}));
    assert.doesNotThrow(() => a.beginPass());
    c.time = until;
  }
  c.scenario = () => 'normal';
  await a.list('cards');
  a.beginPass();
  c.scenario = () => 'secondary';
  await assert.rejects(a.list('cards'),matches(429,{retryAt:c.time+60000}));
});

test('warm full and incremental passes only read repo and ref, writes reuse unchanged subtrees',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  await a.put('chats','c',chat(0));
  const reader = f.client().adapter, {cursor} = await reader.list('cards');
  for (const since of [undefined,cursor]) {
    const n = (await f.records()).length;
    reader.beginPass();
    await reader.list('cards',since);
    assert.deepEqual((await f.records()).slice(n).map(r => r.path),['','/git/ref/heads/main']);
  }
  // Both chat updates must resolve their live card through the same immutable directory.
  const root = (await f.commit(await f.head())).tree.sha;
  const entries = (await f.api('/git/trees/' + root + '?recursive=1')).tree;
  const stable = entries.filter(e => e.type === 'tree' && e.path.startsWith('mizuki-sync/v1/objects/cards'))
    .map(e => '/git/trees/' + e.sha);
  assert.equal(stable.length,2);
  const c = f.client().adapter, count = async () => (await f.records()).filter(r => stable.includes(r.path)).length;
  const initial = await count();
  await c.put('chats','c',chat(1));
  assert.equal(await count(),initial+2);
  await c.put('chats','c',chat(2));
  assert.equal(await count(),initial+2);
});

test('same-instance publishes use a single parent chain without retrying',async t => {
  const f = await fixture(t), a = await f.init(), start = await f.head();
  const n = (await f.records()).length;
  await Promise.all(['a','b','c'].map(id => a.put('cards',id,card(0))));
  const calls = (await f.records()).slice(n);
  assert.equal(calls.filter(r => r.method === 'PATCH').length,3);
  assert.equal(calls.filter(r => r.path === '/git/commits' && r.method === 'POST').length,3);
  let head = await f.head();
  for (let i=0;i<3;i++) head = (await f.commit(head)).parents[0].sha;
  assert.equal(head,start);
  assert.equal((await a.list('cards')).rows.length,3);
});

test('full list finds orphan bodies in complete and truncated trees without fetching body blobs',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  const entries = await f.files(await f.head());
  const body = entries.find(e => e.path.includes('/bodies/'));
  await f.manual([{path:entries.find(e => e.path.includes('/objects/')).path,sha:null}]);
  for (const scenario of ['normal','truncated']) {
    const c = f.client(), n = (await f.records()).length;
    c.scenario = () => scenario;
    await assert.rejects(c.adapter.list('cards'),matches(423,{reason:'MissingDescriptor'}));
    assert.doesNotThrow(() => c.adapter.beginPass());
    assert.ok(!(await f.records()).slice(n).some(r => r.path === '/git/blobs/' + body.sha));
  }
});
test('a cursor before the first descriptors still checks for orphan bodies',async t => {
  const f = await fixture(t), a = await f.init();
  const {cursor} = await a.list('cards');
  assert.ok(!(await f.files(await f.head())).some(e => e.path.includes('/objects/cards/')));
  await a.put('cards','a',card(0));
  assert.equal((await a.list('cards',cursor)).rows[0].id,'a');
  await a.put('cards','orphan',card(0));
  const descriptor = (await f.files(await f.head())).find(e => e.path.includes('/objects/cards/') && e.path.endsWith('/orphan.json'));
  await f.manual([{path:descriptor.path,sha:null}]);
  await assert.rejects(f.client().adapter.list('cards',cursor),matches(423,{reason:'MissingDescriptor'}));
});

test('factory rejects invalid credentials, null writes fail before serialization, malformed trees fail closed',async t => {
  for (const bad of [null,'','  ',123,token+'\r',token+'\nline']) {
    assert.throws(() => factory({owner:'synthetic',repo:'sync',token:bad}),{message:'GitHub 凭据无效。'});
  }
  const f = await fixture(t), a = await f.init(), c = f.client(() => assert.fail('unexpected serialization'));
  const n = (await f.records()).length;
  await assert.rejects(c.adapter.put('cards','a',null),matches(400));
  await assert.rejects(c.adapter.remove('cards','a',undefined),matches(400));
  assert.equal((await f.records()).length,n);
  await a.put('cards','a',card(0));
  c.scenario = () => 'malformed-tree';
  await assert.rejects(c.adapter.list('cards'),matches(503,{code:'BindingUnavailable'}));
});

test('card deletion preserves a companion tombstone and prevents its revival',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  await a.put('companion','a',archive(0));
  const tombstone = await a.remove('companion','a',{baseRev:1});
  await a.remove('cards','a',{baseRev:1});
  const edits = (await f.records()).filter(r => r.entries).at(-1).entries;
  assert.ok(edits.every(e => !e.path.includes('/companion/')));
  assert.deepEqual((await a.list('companion')).rows[0],tombstone);
  await assert.rejects(a.put('companion','a',{...archive(tombstone.rev),revive:true}),matches(422));
});

test('compare without a common ancestor returns 404 and locks the adapter for history rewrite',async t => {
  const f = await fixture(t), a = await f.init(), {cursor} = await a.list('cards');
  const tree = (await f.commit(await f.head())).tree.sha;
  const orphan = await f.api('/git/commits','POST',{tree,parents:[],message:'unrelated root'});
  await f.api('/git/refs/heads/main','PATCH',{sha:orphan.sha,force:true},'force');
  const comparePath = '/compare/' + cursor.slice(4) + '...' + orphan.sha;
  await f.api(comparePath,'GET',undefined,'normal',404);
  const fresh = f.client().adapter;
  await assert.rejects(fresh.list('cards',cursor),matches(423,{code:'ReadOnly',reason:'HistoryRewritten'}));
  assert.equal((await f.records()).at(-1).path,comparePath);
});

test('publish invalidates a different pinned head before staging its commit',async t => {
  const f = await fixture(t), a = await f.init();
  await a.put('cards','a',card(0));
  a.beginPass();
  assert.equal((await a.get('cards','a')).rev,1);
  await f.client().adapter.put('cards','a',card(1));
  let revisionDuringPublish;
  f.first.intercept = async (path,method) => {
    if (path === '/git/trees' && method === 'POST') revisionDuringPublish = (await a.get('cards','a')).rev;
  };
  await a.put('cards','b',card(0));
  assert.equal(revisionDuringPublish,2);
});

test('diagnosis accumulates both trees and confirmed IDs at one H across budget slices',async t=>{
  const f=await fixture(t), a=await f.init(), expected=await a.ensureDataset();
  await a.put('cards','lina',card(0));
  await a.put('chats','log',chat(0,'lina'));
  await a.put('companion','lina',archive(0));
  const baseline=await f.head();
  const files=await f.files(baseline);
  const object=files.find(e=>e.path.includes('/objects/cards/'));
  const body=files.find(e=>e.path.includes('/bodies/chats/'));
  const H=await f.manual([object,body,...files.filter(e=>e.path.includes('/companion/'))].map(e=>({path:e.path,sha:null})));
  for (const scenario of ['normal','truncated']) {
    const c=f.client(), methods=[];
    c.scenario=()=>scenario;
    c.intercept=(_,method)=>methods.push(method);
    await assert.rejects(c.adapter.list('cards'),matches(423,{reason:'MissingDescriptor'}));
    methods.length=0;
    const input={expected,known:[{kind:'cards',id:'pending',confirmed:false}],priorHeads:[baseline],maxGets:2};
    let result=await c.adapter.diagnose(input);
    assert.ok(!result.complete && result.budgetReached);
    const fixed=result.head;
    if (scenario==='normal') await f.manual([{path:'README.md',content:'synthetic head advance'}]);
    for (let n=0;result.budgetReached && n<100;n++) {
      const count=methods.length;
      result=await c.adapter.diagnose({...input,continuation:result.continuation});
      assert.ok(methods.length-count<=2);
    }
    assert.equal(result.complete,true,JSON.stringify(result));
    assert.equal(result.coverage,'repository');
    assert.equal(result.head,fixed);
    if (scenario==='normal') assert.equal(result.head,H);
    assert.equal(result.counts.trees,6);
    assert.equal(result.counts.gets,methods.length);
    assert.ok(methods.every(m=>m==='GET'));
    for (const [kind,id,reason] of [['cards','lina','MissingDescriptor'],['chats','log','MissingBody'],
      ['companion','lina','MissingBoth'],['chats','log','MissingParent']]) {
      assert.ok(result.issues.some(i=>i.kind===kind && i.id===id && i.reason===reason),reason);
    }
    assert.ok(result.issues.some(i=>i.reason==='MissingBucket'));
    assert.ok(!result.issues.some(i=>i.id==='pending'));
    await assert.rejects(c.adapter.get('cards','lina'),matches(423,{reason:'MissingDescriptor'}));
  }
});

test('diagnosis checks tombstones, mismatched bodies, invalid paths, ambiguous appearance and version history',async t=>{
  const f=await fixture(t), a=await f.init(), expected=await a.ensureDataset();
  for (const id of ['lina','old','gone','mz_appearance_v027_collision']) await a.put('cards',id,card(0));
  await a.remove('cards','old',{baseRev:1});
  await a.remove('cards','gone',{baseRev:1});
  const baseline=await f.head(), files=await f.files(baseline);
  const obj=files.find(e=>e.path.includes('/objects/cards/') && e.path.endsWith('/lina.json'));
  const data=await f.api('/git/blobs/'+obj.sha);
  const d=JSON.parse(Buffer.from(data.content,'base64'));
  const old=files.find(e=>e.path.endsWith('/old.json'));
  await f.manual([{path:obj.path,content:JSON.stringify({...d,title:'synthetic changed'})},
    {path:obj.path.replace('/objects/','/bodies/'),content:'{}'},
    {path:old.path.replace('/objects/','/bodies/'),content:'{}'},
    {path:'mizuki-sync/v1/objects/cards/bad-path.json',content:'{}'}]);
  const result=await f.client().adapter.diagnose({expected,priorHeads:[baseline],known:[{kind:'cards',id:'lina',seq:7,confirmed:true}]});
  assert.equal(result.complete,true);
  for (const reason of ['BodyMismatch','TombstoneBody','InvalidPath','SameSeqChanged','SeqRollback','UnknownAppearance']) {
    assert.ok(result.issues.some(i=>i.reason===reason),reason);
  }
  assert.ok(!result.issues.some(i=>i.id==='gone'));
});

test('scope, cancellation and rate limits cannot turn into missing objects or lift the ordinary lock',async t=>{
  const f=await fixture(t), a=await f.init(), expected=await a.ensureDataset();
  const c=f.client(), methods=[];
  c.intercept=(_,m)=>methods.push(m);
  for (const changed of [{datasetId:'replacement'},{repoId:73},{defaultBranch:'other'}]) {
    const r=await c.adapter.diagnose({expected:{...expected,...changed}});
    assert.equal(r.complete,false);
    assert.equal(r.issues.length,0);
  }
  const controller=new AbortController();
  c.intercept=(_,m)=>{methods.push(m);controller.abort();};
  let r=await c.adapter.diagnose({expected,signal:controller.signal});
  assert.ok(r.cancelled && !r.complete && !r.continuation);
  c.intercept=(_,m)=>methods.push(m);
  c.scenario=()=>'unauthorized';
  r=await c.adapter.diagnose({expected});
  assert.equal(r.reason,'Unauthorized'); assert.ok(!r.complete && !r.issues.length);
  c.scenario=()=>'limited';
  r=await c.adapter.diagnose({expected});
  assert.equal(r.reason,'RateLimited'); assert.ok(!r.complete);
  const requests=methods.length;
  await assert.rejects(c.adapter.list('cards'),matches(429));
  r=await c.adapter.diagnose({expected});
  assert.equal(r.counts.gets,0); assert.equal(methods.length,requests);
  assert.ok(methods.every(m=>m==='GET'));
});

test('default diagnostic budget counts exactly 1000 actual GETs before continuing the pinned snapshot',async t=>{
  const f=await fixture(t); await f.init();
  const expected=await f.first.adapter.ensureDataset();
  const edits=[];
  for(let n=0;n<1001;n++){
    const id='synthetic_lina_'+n, bucket=createHash('sha256').update(id).digest('hex').slice(0,2);
    const d={id,kind:'cards',seq:1,title:'合成 Lina',preview:'',characterRef:'',lastAt:'',updatedAt:1,
      deleted:true,withdrawn:false,visibility:'private',bodySha:null,bodyBytes:0};
    edits.push({path:'mizuki-sync/v1/objects/cards/'+bucket+'/'+id+'.json',content:JSON.stringify(d)});
  }
  const H=await f.manual(edits);
  const c=f.client();let calls=0;
  c.intercept=(_,method)=>{assert.equal(method,'GET');calls++;};
  let r=await c.adapter.diagnose({expected});
  assert.equal(calls,1000);assert.equal(r.counts.gets,1000);
  assert.ok(r.budgetReached && !r.complete && r.head===H);
  r=await c.adapter.diagnose({expected,continuation:r.continuation});
  assert.ok(r.complete && !r.budgetReached);
  assert.equal(r.counts.objects,1001);assert.equal(r.issues.length,0);
  assert.equal(r.counts.gets,calls);
});

test('GET transport errors stay incomplete, invalid entry modes and types remain object issues',async t=>{
  const f=await fixture(t); await f.init();
  const expected=await f.first.adapter.ensureDataset();
  for (const [status,reason] of [[403,'Forbidden'],[500,'ServiceUnavailable'],[503,'ServiceUnavailable'],[0,'NetworkError']]) {
    const client=factory({owner:'synthetic',repo:'sync',token,now:Date.now,fetch:async(url,request)=>{
      assert.equal(request.method,'GET');assert.equal(url,base);
      if (!status) throw Error('synthetic offline');
      return Response.json({message:'insufficient permission'},{status});
    }});
    const result=await client.diagnose({expected});
    assert.ok(!result.complete);assert.equal(result.reason,reason);assert.equal(result.issues.length,0);
  }
  await f.first.adapter.put('cards','lina',card(0));
  const remote=f.client();
  remote.filter=async(path,response)=>{
    if (!path.endsWith('?recursive=1')) return response;
    const data=await response.json(),entry=data.tree.find(e=>e.path.endsWith('/lina.json'));
    if(entry){entry.mode='120000';entry.type='commit';}
    return Response.json(data);
  };
  const result=await remote.adapter.diagnose({expected,known:[{kind:'cards',id:'lina',confirmed:true}]});
  assert.ok(result.issues.some(i=>i.reason==='InvalidPath' && i.id==='lina'));
  assert.ok(!result.issues.some(i=>i.reason==='MissingBoth' && i.id==='lina'));
});

test('a legal post-baseline tombstone can remove the last body bucket; an exact GET budget completes',async t=>{
  const f=await fixture(t), a=await f.init(), expected=await a.ensureDataset();
  await a.put('cards','last',card(0));
  const prior=await f.head();
  const path=(await f.files(prior)).find(e=>e.path.includes('/bodies/cards/')).path;
  await a.remove('cards','last',{baseRev:1});
  const tree=await f.api('/git/trees/'+(await f.commit(await f.head())).tree.sha+'?recursive=1');
  assert.ok(!tree.tree.some(e=>e.path===path.slice(0,path.lastIndexOf('/'))));
  const options={expected,priorHeads:['',null,prior]};
  const result=await f.client().adapter.diagnose(options);
  assert.ok(result.complete);
  assert.equal(result.issues.length,0);
  const exact=await f.client().adapter.diagnose({...options,maxGets:result.counts.gets});
  assert.equal(exact.counts.gets,result.counts.gets);
  assert.ok(exact.complete && !exact.budgetReached && !exact.continuation);
});
test('a damaged historical descriptor does not invalidate current parents or genuine appearance IDs',async t=>{
  const f=await fixture(t), a=await f.init(), expected=await a.ensureDataset();
  await a.put('cards','lina',card(0));
  await a.put('chats','log',chat(0,'lina'));
  const appearance='mz_appearance_v027_'+createHash('sha256').update('github:'+expected.repoId+'\nlina').digest('hex');
  await a.put('cards',appearance,{...card(0),body:{kind:'mizuki-private-appearance-v027',cardId:'lina'}});
  const original=(await f.files(await f.head())).find(e=>e.path.includes('/objects/cards/') && e.path.endsWith('/lina.json'));
  const corrupt=await f.manual([{path:original.path,content:'{}'}]);
  await f.manual([{path:original.path,sha:original.sha}]);
  const result=await f.client().adapter.diagnose({expected,priorHeads:[corrupt]});
  assert.ok(result.complete);
  assert.equal(result.issues.length,1,JSON.stringify(result.issues));
  assert.equal(result.issues[0].reason,'InvalidObject');
  assert.equal(result.issues[0].id,'lina');
  assert.match(result.issues[0].detail,/旧描述/);
});
