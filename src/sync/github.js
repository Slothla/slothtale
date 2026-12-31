function createGithubAdapterV030({owner, repo, token, fetch, now, sleep, serialize, beforeWrite, onReadOnly, cooldown={until:0,backoff:60000}}) {
 const githubText=typeof t==='function'?t:(key,values)=>key.replace(/\{(\w+)\}/g,(_,k)=>values[k]);
  const untitledChat='未命名对话'; // 写入同步记录的缺省标题。
  const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
  const validSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
  const segment = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]+$/.test(value) && !['.', '..'].includes(value);
  if (!segment(owner) || !segment(repo)) throw Error(githubText('仓库名称无效。'));
  if (typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token)) throw Error(githubText('GitHub 凭据无效。'));
  const url = 'https://api.github.com/repos/' + owner + '/' + repo;
  const prefix = 'mizuki-sync/v1';
  const limit = 16 * 1024 * 1024;
  const encoder = new TextEncoder();
  const blobs = new Map();
  const commits = new Map(), trees = new Map();
  let publishQueue = Promise.resolve(), publishing = false;
  let cacheBytes = 0, repoId = null, branch = '', datasetId = null, readOnly = null;
  let nextWrite = 0, writeQueue = Promise.resolve();
  let snapshot = null, expires = 0, explicitPass = false, previousHead = null;

  function error(status, message, fields = {}) {
    return Object.assign(Error(message), status ? {status} : {}, fields);
  }
  function unavailable(reason = 'Unavailable') {
    return error(503, reason === 'EmptyRepo' ? githubText('请先在 GitHub 网页上添加 README，再重新绑定。') : githubText('同步仓库或分支不可用。'),
      {code:'BindingUnavailable', reason});
  }
  function stop(reason, scan) {
    if (!scan) {
      readOnly = reason;
    }
    return error(423, githubText('同步数据需要只读核对。'), {code:'ReadOnly', reason});
  }
  function guard(scan) {
    if (cooldown.until > now()) throw error(429, githubText('GitHub 请求限流。'), {retryAt:cooldown.until});
    if (readOnly && !scan) throw stop(readOnly);
  }
  function conflict(rev) { return error(409, githubText('服务器版本已变化。'), {rev}); }
  function tooLarge() { return error(413, githubText('单个对象上限为 16 MiB。')); }
  function checkKey(kind, id, single = true) {
    if (!['cards','chats','companion'].includes(kind) || (single && !validId(id))) throw error(400, githubText('同步对象标识无效。'));
  }
  function throttleResponse(response, message) {
    const headers = response.headers;
    const retry = headers.get('retry-after'), reset = headers.get('x-ratelimit-reset');
    const exhausted = headers.get('x-ratelimit-remaining') === '0';
    if (response.status !== 429 && !(response.status === 403 &&
        (retry !== null || exhausted || /rate limit|abuse detection/i.test(message)))) return;
    let until = NaN;
    if (retry !== null) until = /^\d+$/.test(retry) ? now() + Number(retry)*1000 : Date.parse(retry);
    if (!Number.isFinite(until) && exhausted && /^\d+$/.test(reset)) until = Number(reset)*1000;
    if (!Number.isFinite(until)) {
      until = now() + cooldown.backoff;
      cooldown.backoff = Math.min(3600000, cooldown.backoff * 2);
    }
    const current = now();
    cooldown.until = Math.max(cooldown.until, until <= current ? current + 1000 : until);
    throw error(429, githubText('GitHub 请求限流。'), {retryAt:cooldown.until});
  }
  async function request(path, method = 'GET', body, options = {}) {
    guard(options.scan);
    if (options.scan && method !== 'GET') throw unavailable();
    const headers = {Authorization:'Bearer ' + token, 'X-GitHub-Api-Version':'2022-11-28',
      Accept:options.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json'};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    async function send() {
      guard(options.scan);
      if (method !== 'GET' && nextWrite > now()) await sleep(nextWrite - now());
      guard(options.scan);
      if (options.scan) await options.scan.beforeGet();
      if (method !== 'GET' && beforeWrite) await beforeWrite();
      guard(options.scan);
      if (method !== 'GET') nextWrite = now() + 1000;
      const uncertain = method === 'PATCH' || (method === 'POST' && path === '/git/commits');
      function transportError() {
        return uncertain ? error(null, githubText('写入结果待核对。'), {code:'UnknownOutcome'}) : Error(githubText('无法读取 GitHub 响应。'));
      }
      let response;
      const timeout=typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined;
      const cancel=options.scan?.signal;
      try {
        response = await fetch(url + path, {method, headers, mode:'cors', credentials:'omit', redirect:'error', cache:'no-store',
          signal:cancel && timeout && AbortSignal.any ? AbortSignal.any([cancel,timeout]) : cancel||timeout,
          body:body === undefined ? undefined : JSON.stringify(body)});
      } catch { if (cancel?.aborted) throw error(null,githubText('已取消检查。'),{code:'Cancelled'}); throw transportError(); }
      if (!response.ok) {
        const message = (await response.json().catch(() => ({})))?.message || '';
        throttleResponse(response, message);
        if (uncertain && [408,504].includes(response.status)) throw transportError();
        if ([404,409].includes(response.status) && options.ref) throw unavailable(options.empty ? 'EmptyRepo' : 'Unavailable');
        if (response.status === 404 && options.history) throw stop('HistoryRewritten',options.scan);
        if (response.status === 404) throw unavailable();
        throw error(response.status, githubText('GitHub 请求失败（{status}）。',{status:response.status}));
      }
      cooldown.backoff = 60000;
      if (options.raw) return response;
      try { return await response.json(); }
      catch { throw transportError(); }
    }
    if (method === 'GET') return send();
    const result = writeQueue.then(send);
    writeQueue = result.catch(() => {});
    return result;
  }
  async function digest(algorithm, bytes) {
    return Array.from(new Uint8Array(await crypto.subtle.digest(algorithm, bytes)), b => b.toString(16).padStart(2,'0')).join('');
  }
  async function gitSha(bytes) {
    const header = encoder.encode('blob ' + bytes.length + '\0');
    const data = new Uint8Array(header.length + bytes.length);
    data.set(header);
    data.set(bytes, header.length);
    return digest('SHA-1', data);
  }
  async function shard(id) { return (await digest('SHA-256', encoder.encode(id))).slice(0,2); }
  async function jsonBlob(entry, reason = 'UnknownFormat', scan) {
    if (!Number.isSafeInteger(entry.size) || entry.size < 0) throw stop(reason,scan);
    if (entry.size > limit) throw tooLarge();
    let cached = blobs.get(entry.sha);
    if (cached) {
      if (cached.size !== entry.size) throw stop(reason,scan);
      blobs.delete(entry.sha);
    } else {
      const response = await request('/git/blobs/' + entry.sha, 'GET', undefined, {raw:true,scan});
      const reader = response.body.getReader(), data = new Uint8Array(entry.size);
      let offset = 0;
      for (;;) {
        const {done, value} = await reader.read().catch(() => { throw Error(githubText('正文读取中断。')); });
        if (done) break;
        if (offset + value.length > entry.size) {
          await reader.cancel();
          throw stop(reason,scan);
        }
        data.set(value, offset);
        offset += value.length;
      }
      if (offset !== entry.size || await gitSha(data) !== entry.sha) throw stop(reason,scan);
      let value;
      try { value = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(data)); }
      catch { throw stop(reason,scan); }
      cached = {value, size:entry.size};
      // Concurrent reads may have installed the same immutable blob while parsing.
      cacheBytes += entry.size - (blobs.get(entry.sha)?.size ?? 0);
      blobs.delete(entry.sha);
      while (cacheBytes > 2 * limit && blobs.size) {
        const key = blobs.keys().next().value;
        cacheBytes -= blobs.get(key).size;
        blobs.delete(key);
      }
    }
    blobs.set(entry.sha, cached);
    return cached.value;
  }
  async function repository(scan) {
    const meta = await request('', 'GET', undefined, {scan});
    if (meta.private !== true) throw unavailable('NotPrivate');
    if (!meta.id || typeof meta.default_branch !== 'string' || meta.default_branch.split('/').some(s => !s || s === '.' || s === '..')) throw unavailable();
    if (scan) return {repoId:meta.id, defaultBranch:meta.default_branch};
    if (repoId !== null && (repoId !== meta.id || branch !== meta.default_branch)) throw unavailable();
    repoId = meta.id;
    branch = meta.default_branch;
  }
  function refPath(plural = false, name = branch) {
    return '/git/' + (plural ? 'refs' : 'ref') + '/heads/' + name.split('/').map(encodeURIComponent).join('/');
  }
  async function head(empty = false, reading = false, scan) {
    const ref = await request(refPath(false, scan?.scope.defaultBranch), 'GET', undefined, {ref:true,empty,scan});
    if (!validSha(ref.object?.sha) || ref.object.type !== 'commit') throw unavailable();
    if (!reading && snapshot && snapshot.sha !== ref.object.sha) snapshot = null;
    return ref.object.sha;
  }
  async function ancestor(old, current, scan) {
    if (!old || old === current) return;
    if (!validSha(old)) throw stop('HistoryRewritten',scan);
    const comparison = await request('/compare/' + old + '...' + current, 'GET', undefined, {history:true,scan});
    if (comparison.status !== 'ahead') throw stop('HistoryRewritten',scan);
  }
  async function cached(cache, key, capacity, load) {
    let value = cache.get(key);
    if (value === undefined) value = await load();
    cache.delete(key);
    cache.set(key,value);
    if (cache.size > capacity) cache.delete(cache.keys().next().value);
    return value;
  }
  async function context(sha, history = false, scan) {
    const root = await cached(commits,sha,256,async () => {
      const commit = await request('/git/commits/' + sha, 'GET', undefined, {history,scan});
      if (!validSha(commit.tree?.sha)) throw unavailable();
      return commit.tree.sha;
    });
    return {sha, root};
  }
  async function directory(sha, scan) {
    if (!sha) return new Map();
    return cached(trees,sha,512,async () => {
      const result = await request('/git/trees/' + sha, 'GET', undefined, {scan});
      if (!Array.isArray(result?.tree) || result.truncated) throw unavailable();
      return new Map(result.tree.map(entry => [entry.path, entry]));
    });
  }
  function typed(entry, type, scan) {
    if (entry && (entry.type !== type || entry.mode !== (type === 'tree' ? '040000' : '100644') || !validSha(entry.sha))) throw stop('UnknownFormat',scan);
    return entry;
  }
  async function lookup(ctx, path, type, scan) {
    const parts = path.split('/');
    let sha = ctx.root, entry;
    for (const [i, name] of parts.entries()) {
      entry = typed((await directory(sha,scan)).get(name), i === parts.length - 1 ? type : 'tree',scan);
      if (!entry) return null;
      sha = entry.sha;
    }
    return entry;
  }
  async function marker(ctx,scan) {
    const entry = await lookup(ctx, prefix + '/dataset.json', 'blob',scan);
    if (!entry) {
      if (datasetId || await lookup(ctx, 'mizuki-sync', 'tree',scan)) throw stop('UnknownFormat',scan);
      return null;
    }
    const value = await jsonBlob(entry,undefined,scan);
    if (value?.formatVersion !== 1 || !validId(value.datasetId) || (datasetId && value.datasetId !== datasetId)) throw stop('UnknownFormat',scan);
    return value.datasetId;
  }
  async function bound(ctx) {
    const id = await marker(ctx);
    if (!id) throw unavailable('MissingDataset');
    datasetId = id;
    return ctx;
  }
  function beginPass() { snapshot = null; explicitPass = true; }
  function endPass() { snapshot = null; explicitPass = false; }
  async function readContext() {
    guard();
    if (!snapshot || expires <= now()) {
      const prior = previousHead;
      expires = explicitPass ? Infinity : now() + 5000;
      const current = {};
      snapshot = current;
      current.ready = (async () => {
        await repository();
        const sha = await head(false,true);
        current.sha = sha;
        await ancestor(prior, sha);
        const ctx = await bound(await context(sha));
        if (!publishing && snapshot === current && previousHead === prior) previousHead = sha;
        return ctx;
      })();
    }
    const pending = snapshot;
    try { return await pending.ready; }
    catch (e) { if (pending === snapshot) snapshot = null; throw e; }
  }
  function filePath(group, kind, bucket, id) { return [prefix,group,kind,bucket,id + '.json'].join('/'); }
  async function descriptor(entry, kind, id, scan) {
    if (!entry) return null;
    const d = await jsonBlob(typed(entry,'blob',scan),undefined,scan);
    if (d?.id !== id || d.kind !== kind || !Number.isSafeInteger(d.seq) || d.seq < 1 ||
        !Number.isFinite(d.updatedAt) || typeof d.deleted !== 'boolean' || typeof d.withdrawn !== 'boolean' ||
        !Number.isSafeInteger(d.bodyBytes) || d.bodyBytes < 0 || (d.deleted ? d.bodySha !== null || d.bodyBytes !== 0 : !validSha(d.bodySha)) ||
        !['title','preview','characterRef','lastAt'].every(key => typeof d[key] === 'string') || d.visibility !== 'private') throw stop('UnknownFormat',scan);
    if (d.bodyBytes > limit) throw tooLarge();
    return d;
  }
  async function find(ctx, kind, id) {
    const bucket = await shard(id);
    const entry = await lookup(ctx,filePath('objects',kind,bucket,id),'blob');
    if (!entry && await lookup(ctx,filePath('bodies',kind,bucket,id),'blob')) throw stop('MissingDescriptor');
    return descriptor(entry,kind,id);
  }
  function row(d) {
    const {id, updatedAt, deleted, withdrawn, title, preview, characterRef, lastAt, visibility} = d;
    return {id, rev:d.seq, updatedAt, deleted, withdrawn, title, preview, characterRef, lastAt, visibility};
  }
  async function bodyEntry(ctx, d, bucket) {
    const entry = await lookup(ctx,filePath('bodies',d.kind,bucket,d.id),'blob');
    if (d.deleted ? !!entry : !entry || entry.sha !== d.bodySha || entry.size !== d.bodyBytes) throw stop('ForkedObject');
    return entry;
  }
  async function get(kind, id) {
    guard();
    checkKey(kind,id);
    const ctx = await readContext(), d = await find(ctx,kind,id);
    if (!d) throw error(404,githubText('找不到该内容或没有权限。'));
    const entry = await bodyEntry(ctx,d,await shard(id));
    return {...row(d), body:entry ? structuredClone(await jsonBlob(entry,'ForkedObject')) : null};
  }
  async function listed(entry, path, kind, prior) {
    const match = /^([a-f0-9]{2})\/([A-Za-z0-9_-]{1,128})\.json$/.exec(path);
    if (!match || await shard(match[2]) !== match[1]) throw stop('UnknownFormat');
    const d = await descriptor(entry,kind,match[2]);
    if (prior && d.seq <= (await descriptor(prior,kind,match[2])).seq) throw stop('ForkedObject');
    return row(d);
  }
  async function* fullTree(sha, scan) {
    if (!sha) return;
    // Keep recursive and direct views distinct in the same bounded tree cache.
    const entries = await cached(trees,sha + '?recursive=1',512,async () => {
      const result = await request('/git/trees/' + sha + '?recursive=1', 'GET', undefined, {scan});
      if (!Array.isArray(result?.tree)) throw unavailable();
      return result.truncated ? null : result.tree;
    });
    if (entries) {
      for (const entry of entries) {
        if (scan) { yield entry; continue; }
        if (entry.type === 'tree' && /^[a-f0-9]{2}$/.test(entry.path)) typed(entry,'tree');
        else yield typed(entry,'blob');
      }
      return;
    }
    for (const [bucket, folder] of await directory(sha,scan)) {
      if (scan) {
        yield folder;
        if (/^[a-f0-9]{2}$/.test(bucket) && folder.type === 'tree' && folder.mode === '040000' && validSha(folder.sha)) {
          for (const [name,entry] of await directory(folder.sha,scan)) yield {...entry,path:bucket+'/'+name};
        }
        continue;
      }
      if (!/^[a-f0-9]{2}$/.test(bucket)) throw stop('UnknownFormat');
      for (const [name, entry] of await directory(typed(folder,'tree').sha)) {
        yield {...typed(entry,'blob'), path:bucket + '/' + name};
      }
    }
  }
  async function changes(ctx, kind, before) {
    const path = prefix + '/objects/' + kind;
    const current = (await lookup(ctx,path,'tree'))?.sha;
    const old = before && (await lookup(before,path,'tree'))?.sha;
    const rows = [];
    if (!before || !old) {
      const descriptors = new Set();
      for await (const entry of fullTree(current)) {
        rows.push(await listed(entry,entry.path,kind));
        descriptors.add(entry.path);
      }
      const bodies = await lookup(ctx,prefix + '/bodies/' + kind,'tree');
      for await (const entry of fullTree(bodies?.sha)) {
        if (!descriptors.has(entry.path)) throw stop('MissingDescriptor');
      }
      return rows;
    }
    if (current === old) return rows;
    const nextDirs = await directory(current), oldDirs = old ? await directory(old) : new Map();
    for (const bucket of new Set([...oldDirs.keys(), ...nextDirs.keys()])) {
      if (!/^[a-f0-9]{2}$/.test(bucket)) throw stop('UnknownFormat');
      const a = typed(oldDirs.get(bucket),'tree'), b = typed(nextDirs.get(bucket),'tree');
      if (!b) throw stop('MissingDescriptor');
      if (a?.sha === b.sha) continue;
      const next = await directory(b.sha), prev = a ? await directory(a.sha) : new Map();
      for (const name of prev.keys()) if (!next.has(name)) throw stop('MissingDescriptor');
      for (const [name, entry] of next) {
        typed(entry,'blob');
        if (entry.sha !== prev.get(name)?.sha) rows.push(await listed(entry,bucket + '/' + name,kind,prev.get(name)));
      }
    }
    return rows;
  }
  async function list(kind, since) {
    guard();
    checkKey(kind,null,false);
    const ctx = await readContext(), cursor = 'gh1:' + ctx.sha;
    if (since === cursor) return {rows:[],cursor};
    let before;
    if (since) {
      if (typeof since !== 'string' || !/^gh1:[a-f0-9]{40}$/.test(since)) throw stop('HistoryRewritten');
      const old = since.slice(4);
      await ancestor(old,ctx.sha);
      before = await bound(await context(old,true));
    }
    return {rows:await changes(ctx,kind,before), cursor};
  }
  async function makeTree(ctx, edits) {
    const entries = edits.map(edit => ({mode:'100644', type:'blob', ...edit}));
    async function upload(entry) {
      entry.sha = (await request('/git/blobs','POST',{encoding:'utf-8',content:entry.content})).sha;
      delete entry.content;
    }
    for (const entry of entries) if (entry.content && encoder.encode(entry.content).length > 1048576) await upload(entry);
    const body = {base_tree:ctx.root, tree:entries};
    try { return (await request('/git/trees','POST',body)).sha; }
    catch (e) {
      if (![413,422].includes(e.status) || !entries.some(entry => entry.content !== undefined)) throw e;
      for (const entry of entries) if (entry.content !== undefined) await upload(entry);
      return (await request('/git/trees','POST',body)).sha;
    }
  }
  function publish(plan, empty = false) {
    const result = publishQueue.then(async () => {
      publishing = true;
      try { return await publishHead(plan,empty); }
      finally { snapshot = null; publishing = false; }
    });
    publishQueue = result.catch(() => {});
    return result;
  }
  async function publishHead(plan, empty) {
    await repository();
    let baseline = previousHead, sha = await head(empty);
    await ancestor(baseline,sha);
    for (let attempt = 0; ; attempt++) {
      const ctx = await context(sha);
      const before = baseline && baseline !== sha ? await context(baseline,true) : null;
      const {edits, result, rev} = await plan(ctx,before);
      if (!edits || attempt > 2) {
        if (edits) throw conflict(rev ?? 0);
        previousHead = sha;
        return result;
      }
      const tree = await makeTree(ctx,edits);
      const commit = await request('/git/commits','POST',{tree, parents:[sha], message:'Update sync data'});
      try {
        await request(refPath(true),'PATCH',{sha:commit.sha,force:false});
      } catch (e) {
        if (![422,409].includes(e.status)) throw e;
        const latest = await head();
        if (latest === sha) throw error(403,githubText('分支受保护或 GitHub 拒绝了更新，请检查仓库设置。'),{code:'RefRejected'});
        await ancestor(sha,latest);
        baseline = sha;
        sha = latest;
        continue;
      }
      previousHead = commit.sha;
      return result;
    }
  }
  async function ensureDataset({create = false} = {}) {
    guard();
    const id = await publish(async ctx => {
      const existing = await marker(ctx);
      if (existing) return {result:existing};
      if (create !== true) throw unavailable('MissingDataset');
      const result = crypto.randomUUID();
      return {edits:[{path:prefix + '/dataset.json',content:JSON.stringify({formatVersion:1,datasetId:result})}],result};
    },true);
    datasetId = id;
    return {repoId,defaultBranch:branch,datasetId};
  }
  async function write(kind, id, payload, removing) {
    guard();
    checkKey(kind,id);
    if (payload == null) throw error(400,githubText('缺少同步对象。'));
    const data = JSON.parse(await serialize('/' + kind + '/' + id,payload));
    if (!Number.isSafeInteger(data?.baseRev) || data.baseRev < 0) throw error(400,githubText('缺少有效的版本号。'));
    if (data.visibility === 'public') throw error(422,githubText('GitHub 同步只支持私人卡。'));
    let bodyText, bodySha = null, bodyBytes = 0;
    if (!removing) {
      if (!data.body || typeof data.body !== 'object' || Array.isArray(data.body)) throw error(400,githubText('缺少对象本体。'));
      if (data.visibility != null && data.visibility !== 'private') throw error(400,githubText('可见范围无效。'));
      bodyText = JSON.stringify(data.body);
      const bytes = encoder.encode(bodyText);
      bodyBytes = bytes.length;
      if (bodyBytes > limit) throw tooLarge();
      bodySha = await gitSha(bytes);
    }
    return publish(async (ctx,before) => {
      await bound(ctx);
      if (before) {
        await bound(before);
        const relevant = removing && kind === 'cards' ? ['cards','chats','companion'] : new Set([kind,'cards']);
        for (const related of relevant) await changes(ctx,related,before);
      }
      const old = await find(ctx,kind,id), rev = old?.seq ?? 0;
      if (rev !== data.baseRev || (old?.deleted && !(kind === 'companion' && !removing && data.revive === true))) throw conflict(rev);
      if (removing && !old) throw error(404,githubText('找不到该内容或没有权限。'));
      const ref = kind === 'companion' ? id : kind === 'chats' ? data.characterRef : '';
      if (!removing && kind !== 'cards') {
        const card = validId(ref) && await find(ctx,'cards',ref);
        if (!card || card.deleted) throw error(422,githubText('请先上传这段对话使用的角色卡。'));
      }
      const updatedAt = now(), bucket = await shard(id), edits = [];
      if (old) await bodyEntry(ctx,old,bucket);
      function stage(d, text) {
        edits.push({path:filePath('objects',d.kind,bucket,id),content:JSON.stringify(d)});
        edits.push({path:filePath('bodies',d.kind,bucket,id),...(d.deleted ? {sha:null} : {content:text})});
      }
      function tombstone(d, withdrawn = false) {
        const {id,kind,title,characterRef,lastAt,visibility} = d;
        return {id,kind,title,characterRef,lastAt,visibility, seq:d.seq+1, deleted:true, withdrawn, preview:'', bodyBytes:0, bodySha:null, updatedAt};
      }
      if (removing && kind === 'cards') {
        if ((await changes(ctx,'chats')).some(chat => !chat.deleted && chat.characterRef === id)) {
          throw error(422,githubText('还有云端对话使用这张卡，请先撤回或删除相关对话。'));
        }
        const companion = await find(ctx,'companion',id);
        if (companion && !companion.deleted) {
          await bodyEntry(ctx,companion,bucket);
          stage(tombstone(companion));
        }
      }
      const d = removing ? tombstone(old,data.withdrawn === true) : {
        id, kind, seq:rev+1, updatedAt, deleted:false, withdrawn:false, visibility:'private', characterRef:ref,
        title:String(data.title ?? data.body.title ?? data.body.name ?? (kind === 'chats' ? untitledChat : '')).slice(0,180),
        preview:String(data.preview ?? '').slice(0,200), lastAt:String(data.lastAt ?? data.body.updatedAt ?? '').slice(0,40),
        bodyBytes, bodySha
      };
      stage(d,bodyText);
      return {edits, result:row(d), rev};
    });
  }
  // A paused scan retains its stack at the next network boundary. Only its opaque
  // same-adapter handle can resume it; ordinary requests never inherit this context.
  let inspection = null;
  function diagnose(options = {}) {
    const {expected, signal, continuation} = options;
    if (!expected || !Number.isSafeInteger(expected.repoId) || !validId(expected.datasetId) ||
        typeof expected.defaultBranch !== 'string') throw error(400,githubText('缺少仓库身份。'));
    const scope = {backend:'github',account:'github:'+expected.repoId,repoId:expected.repoId,
      datasetId:expected.datasetId,defaultBranch:expected.defaultBranch};
    const budget = options.maxGets ?? 1000;
    if (!Number.isSafeInteger(budget) || budget < 1) throw error(400,githubText('检查预算无效。'));
    let scan = inspection;
    if (continuation) {
      if (!scan || continuation !== scan.handle || !scan.resume ||
          JSON.stringify(scan.scope) !== JSON.stringify(scope)) throw error(409,githubText('请重新检查当前仓库。'));
    } else {
      if (scan && !scan.resume) throw error(409,githubText('检查正在进行。'));
      if (scan) { scan.stale = true; scan.resume(); }
      scan = inspection = {scope,head:null,issues:[],gets:0,checked:0,trees:0,history:0,
        handle:Object.freeze({}),resume:null,stale:false};
    }
    scan.remaining = budget;
    scan.signal = signal;
    const result = flags => ({scope:{...scope},head:scan.head,complete:false,coverage:'partial',
      issues:scan.issues.map(i=>({...i})),counts:{gets:scan.gets,objects:scan.checked,trees:scan.trees,
        priorHeads:scan.history},cancelled:false,budgetReached:false,continuation:null,...flags});
    const check = () => {
      if (scan.stale || scan.signal?.aborted) throw error(null,githubText('已取消检查。'),{code:'Cancelled'});
    };
    async function checkpoint() {
      check();
      if (scan.remaining === 0) {
        await new Promise(resolve=>{
          scan.resume = resolve;
          scan.report(result({budgetReached:true,continuation:scan.handle}));
        });
        scan.resume = null;
        check();
      }
    }
    scan.beforeGet = async () => {
      await checkpoint();
      guard(scan);
      scan.remaining--;
      scan.gets++;
    };
    return new Promise(resolve=>{
      scan.report = resolve;
      if (continuation) { const resume=scan.resume; scan.resume=null; resume(); return; }
      async function run() {
        check();
        const identity = await repository(scan);
        if (identity.repoId !== scope.repoId || identity.defaultBranch !== scope.defaultBranch) throw unavailable('IdentityMismatch');
        scan.head = await head(false,true,scan);
        const ctx = await context(scan.head,false,scan);
        if (await marker(ctx,scan) !== scope.datasetId) throw unavailable('IdentityMismatch');
        const known = (options.known || []).map(k=>({...k}));
        const prior = new Set((options.priorHeads || []).filter(Boolean));
        const kinds = ['cards','chats','companion'];
        const issues = new Set();
        function issue(reason,kind,id,detail='') {
          const key = JSON.stringify([reason,kind,id,detail]);
          if (!issues.has(key)) { issues.add(key); scan.issues.push({reason,kind,id,detail}); }
        }
        async function inventory(snapshot,group,kind) {
          const files = new Map(), buckets = new Set(), invalid = new Set();
          const root = await lookup(snapshot,[prefix,group,kind].join('/'),'tree',scan);
          for await (const entry of fullTree(root?.sha,scan)) {
            check();
            const path = entry.path;
            if (/^[a-f0-9]{2}$/.test(path) && entry.type==='tree' && entry.mode==='040000' && validSha(entry.sha)) {
              buckets.add(path);
              continue;
            }
            const m = /^([a-f0-9]{2})\/([A-Za-z0-9_-]{1,128})\.json$/.exec(path);
            if (!m || await shard(m[2])!==m[1] || entry.type!=='blob' || entry.mode!=='100644' ||
                !validSha(entry.sha) || !Number.isSafeInteger(entry.size) || entry.size<0) {
              if (m) invalid.add(m[2]);
              issue('InvalidPath',kind,m?.[2]||'',(snapshot===ctx?'':githubText('旧快照 {sha} ',{sha:snapshot.sha.slice(0,12)}))+group+'/'+path);
              continue;
            }
            files.set(m[2],entry);
          }
          return {files,buckets,invalid};
        }
        const history = [];
        for (const sha of prior) {
          if (sha===scan.head) continue;
          await ancestor(sha,scan.head,scan);
          const old = await context(sha,true,scan);
          if (await marker(old,scan)!==scope.datasetId) throw unavailable('IdentityMismatch');
          history.push(old);
          scan.history++;
        }
        const liveCards = new Set(), refs = [];
        for (const kind of kinds) {
          const objects = await inventory(ctx,'objects',kind);
          const bodies = await inventory(ctx,'bodies',kind);
          scan.trees+=2;
          const previous = new Map(), missingBodyBuckets = new Set(), anomalousBuckets = new Set();
          const ids = new Set([...objects.files.keys(),...bodies.files.keys(),...objects.invalid,...bodies.invalid]);
          const facts = new Map();
          for (const k of known) if (k.kind===kind && validId(k.id)) {
            const f = facts.get(k.id)||{seq:0,parents:new Set()};
            if (k.confirmed===true) {
              ids.add(k.id);
              if (Number.isSafeInteger(k.seq)) f.seq=Math.max(f.seq,k.seq);
            }
            if (validId(k.parentCardId)) f.parents.add(k.parentCardId);
            facts.set(k.id,f);
          }
          for (const old of history) {
            for (const [group,current] of [['objects',objects],['bodies',bodies]]) {
              const before = await inventory(old,group,kind);
              for (const bucket of before.buckets) if (!current.buckets.has(bucket)) {
                if (group==='objects') issue('MissingBucket',kind,'',group+'/'+bucket);
                else missingBodyBuckets.add(bucket);
              }
              for (const [id,entry] of before.files) {
                ids.add(id);
                if (group==='objects' && objects.files.has(id) && entry.sha!==objects.files.get(id).sha) {
                  const rows=previous.get(id)||[];
                  rows.push(entry); previous.set(id,rows);
                }
              }
            }
          }
          for (const id of ids) {
            check();
            const obj=objects.files.get(id), body=bodies.files.get(id), fact=facts.get(id);
            const appearance = kind==='cards' && id.startsWith('mz_appearance_v027_');
            if (!obj && !objects.invalid.has(id) && (body || !bodies.invalid.has(id)))
              issue(body?'MissingDescriptor':'MissingBoth',kind,id);
            let tombstone=false;
            try {
              const d=await descriptor(obj,kind,id,scan);
              if (d) {
                tombstone=d.deleted && !body && !objects.invalid.has(id) && !bodies.invalid.has(id);
                if (fact && d.seq<fact.seq) issue('SeqRollback',kind,id);
                for (const old of previous.get(id)||[]) {
                  try {
                    const baseline=await descriptor(old,kind,id,scan);
                    if (d.seq<=baseline.seq) issue(d.seq===baseline.seq?'SameSeqChanged':'SeqRollback',kind,id);
                  } catch (e) {
                    if (e.status!==423 && e.status!==413) throw e;
                    issue('InvalidObject',kind,id,githubText('旧描述 {sha}',{sha:old.sha.slice(0,12)}));
                  }
                }
                if (d.deleted && body) issue('TombstoneBody',kind,id);
                if (!d.deleted && !body && !bodies.invalid.has(id)) issue('MissingBody',kind,id);
                if (!d.deleted && body && (body.sha!==d.bodySha || body.size!==d.bodyBytes)) issue('BodyMismatch',kind,id);
                if (!d.deleted && !d.withdrawn) {
                  if (kind==='cards' && !appearance && body && body.sha===d.bodySha && body.size===d.bodyBytes) liveCards.add(id);
                  if (kind==='chats' || kind==='companion') refs.push([kind,id,kind==='chats'?d.characterRef:id]);
                }
              }
              if (appearance && (!d?.deleted || body)) {
                let parent = fact?.parents.size===1 ? [...fact.parents][0] : null;
                if (body) {
                  const value=await jsonBlob(body,'ForkedObject',scan);
                  const candidate=value?.cardId;
                  if (value?.kind==='mizuki-private-appearance-v027' && validId(candidate) &&
                      id==='mz_appearance_v027_'+await digest('SHA-256',encoder.encode(scope.account+'\n'+candidate)) &&
                      (!parent || parent===candidate) && !(fact?.parents.size>1)) parent=candidate;
                  else parent=null;
                }
                if (!parent) issue('UnknownAppearance',kind,id);
                else refs.push([kind,id,parent]);
              }
            } catch (e) {
              if (e.status!==423 && e.status!==413) throw e;
              issue('InvalidObject',kind,id);
            }
            if (missingBodyBuckets.size && !tombstone) anomalousBuckets.add(await shard(id));
            scan.checked++;
          }
          for (const bucket of missingBodyBuckets) if (anomalousBuckets.has(bucket))
            issue('MissingBucket',kind,'','bodies/'+bucket);
        }
        for (const [kind,id,parent] of refs) if (!liveCards.has(parent)) issue('MissingParent',kind,id,parent);
        check();
        return result({complete:true,coverage:'repository'});
      }
      run().catch(e=>result({cancelled:scan.signal?.aborted || e.code==='Cancelled',reason:e.reason||e.code||
        ({401:'Unauthorized',403:'Forbidden',429:'RateLimited'})[e.status]||(e.status>=500?'ServiceUnavailable':'NetworkError'),retryAt:e.retryAt||null}))
        .then(value=>{if (inspection===scan) inspection=null; scan.report(value);});
    });
  }

  function ordinary(operation) {
    return async (...args)=>{
      try { return await operation(...args); }
      catch (e) { if (e.status===423 && onReadOnly) await onReadOnly(e); throw e; }
    };
  }
  return Object.freeze({id:'github',diagnose,list:ordinary(list),get:ordinary(get),
    put:ordinary((kind,id,payload)=>write(kind,id,payload,false)),
    remove:ordinary((kind,id,payload)=>write(kind,id,payload,true)),beginPass,endPass,ensureDataset:ordinary(ensureDataset),
    info:() => ({repoId,readOnly,pausedUntil:cooldown.until})});
}
