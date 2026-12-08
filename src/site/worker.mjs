import { createRemoteJWKSet, jwtVerify } from 'jose';

const MiB = 1024 * 1024;
const maxObject = 16 * MiB;
const jwksCache = new Map();
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const clock = 'MAX(?,COALESCE((SELECT MAX(updatedAt)+1 FROM objects),0))';
const columns = 'kind,id,owner,rev,title,preview,characterRef,lastAt,size,deleted,withdrawn,visibility,hidden,updatedAt';
class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function json(body, status = 200) {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Vary':'Origin, Cookie'
  } });
}
function keys(issuer) {
  if (!jwksCache.has(issuer)) {
    jwksCache.set(issuer, createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer)));
  }
  return jwksCache.get(issuer);
}
async function authenticate(request, env, getKeys) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) throw new HttpError(401, '需要先通过小站邮箱验证。');
  try {
    const issuer = new URL(env.TEAM_DOMAIN).origin;
    if (!issuer.startsWith('https://') || !env.AUD) throw Error();
    const { payload } = await jwtVerify(token, getKeys(issuer), {
      issuer, audience: env.AUD, algorithms: ['RS256'], requiredClaims: ['exp','email']
    });
    if (typeof payload.email !== 'string' || !payload.email.includes('@')) throw Error();
    const email = payload.email.trim().toLowerCase();
    return { email, admin: false };
  } catch { throw new HttpError(401, '登录已过期或无法验证，请重新登录。'); }
}
function sameOrigin(request, url) {
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if ((origin && origin !== url.origin) || (site && site !== 'same-origin') || (!origin && !site)) {
    throw new HttpError(403, '仅接受本站发出的请求。');
  }
}
async function payload(request, limit) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) {
    throw new HttpError(415, '请使用 JSON。');
  }
  const tooLarge = () => new HttpError(413, '单个对象上限为 16 MiB，请缩小头像或拆分对话。');
  if (Number(request.headers.get('Content-Length')) > limit) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, '请求缺少内容。');
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let bytes = 0, text = '';
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) { await reader.cancel(); throw tooLarge(); }
      text += decoder.decode(value,{stream:true});
    }
    const val = JSON.parse(text + decoder.decode());
    if (!val || Array.isArray(val) || typeof val !== 'object') throw Error();
    return val;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400,'JSON 格式无效。');
  }
}
function project(row, email) {
  const {blobKey, ...out} = row;
  out.author = row.owner.split('@')[0];
  if (row.owner !== email) out.owner = out.author;
  for (const key of ['deleted','withdrawn','hidden']) out[key] = Boolean(out[key]);
  return out;
}
function notFound() { return new HttpError(404, '找不到该内容或没有权限。'); }
function conflict(row) { return new HttpError(409, '服务器版本已变化。', {rev:row?.rev ?? 0}); }
function explain(e) {
  const message = String(e);
  if (message.includes('bytes >= 0')) return new HttpError(413, '已达到每人 256 MiB 的云端容量上限。');
  if (message.includes('card in use')) return new HttpError(422, '还有云端对话使用这张卡，请先撤回或删除相关对话。');
  if (message.includes('card required')) return new HttpError(422, '请先上传这段对话使用的角色卡。');
  return e;
}
const readRow = (db, kind, id) => db.prepare('SELECT * FROM objects WHERE kind=? AND id=?').bind(kind,id).first();

async function discard(env, blobKey) {
  await env.BUCKET.delete(blobKey);
  await env.DB.prepare('DELETE FROM garbage WHERE blobKey=?').bind(blobKey).run();
}
async function sweep(env) {
  const stale = await env.DB.prepare('SELECT blobKey FROM garbage WHERE due<=? ORDER BY due LIMIT 8').bind(Date.now()).all();
  for (const {blobKey} of stale.results) await discard(env,blobKey);
}

async function write(request, env, user, kind, id, row) {
  if (row && row.owner !== user.email) throw notFound();
  const removing = request.method === 'DELETE';
  const data = await payload(request, removing ? 1024 : maxObject + 8192);
  const base = data.baseRev;
  if (!Number.isSafeInteger(base) || base < 0) throw new HttpError(400, '缺少有效的版本号。');
  if (base !== (row?.rev ?? 0) || (row?.deleted && !(kind==='companion' && !removing && data.revive===true))) throw conflict(row);
  if (removing && !row) throw notFound();
  let sql, args, blobKey;
  if (removing) {
    sql = `UPDATE objects SET rev=rev+1,deleted=1,withdrawn=?,size=0,blobKey=NULL,preview='',updatedAt=${clock} WHERE kind=? AND id=? AND owner=? AND rev=? AND deleted=0 RETURNING ${columns}`;
    args = [Number(data.withdrawn === true),Date.now(),kind,id,user.email,base];
  } else {
    if (!data.body || typeof data.body !== 'object' || Array.isArray(data.body)) throw new HttpError(400,'缺少对象本体。');
    const body = JSON.stringify(data.body);
    const size = new TextEncoder().encode(body).length;
    if (size > maxObject) throw new HttpError(413, '单个对象上限为 16 MiB。');
    const vis = kind === 'cards' ? (data.visibility ?? 'private') : 'private';
    if (!['public','private'].includes(vis)) throw new HttpError(400,'可见范围无效。');
    if (vis === 'public') throw new HttpError(403,'本站只支持私人卡。');
    const ref = kind === 'chats' ? data.characterRef : kind === 'companion' ? id : '';
    if (kind === 'chats' && !idPattern.test(String(ref ?? ''))) throw new HttpError(422,'请选择已上传的角色卡。');
    const title = String(data.title ?? data.body.title ?? data.body.name ?? '').slice(0,180);
    const preview = String(data.preview ?? '').slice(0,200);
    const lastAt = String(data.lastAt ?? data.body.updatedAt ?? '').slice(0,40);
    blobKey = [encodeURIComponent(user.email),kind,id,crypto.randomUUID()].join('/');
    await env.DB.prepare('INSERT INTO garbage(blobKey,due) VALUES(?,?)').bind(blobKey,Date.now()+86400000).run();
    await env.BUCKET.put(blobKey,body,{httpMetadata:{contentType:'application/json'}});
    if (!row) {
      sql = `INSERT INTO objects(kind,id,owner,rev,title,preview,characterRef,lastAt,size,visibility,blobKey,updatedAt) VALUES(?,?,?,1,?,?,?,?,?,?,?,${clock}) ON CONFLICT(kind,id) DO NOTHING RETURNING ${columns}`;
      args = [kind,id,user.email,title,preview,ref,lastAt,size,vis,blobKey,Date.now()];
    } else {
      sql = `UPDATE objects SET rev=rev+1,title=?,preview=?,characterRef=?,lastAt=?,size=?,visibility=?,blobKey=?,deleted=0,withdrawn=0,updatedAt=${clock} WHERE kind=? AND id=? AND owner=? AND rev=? AND (deleted=0 OR kind='companion') RETURNING ${columns}`;
      args = [title,preview,ref,lastAt,size,vis,blobKey,Date.now(),kind,id,user.email,base];
    }
  }
  let result;
  try { result = await env.DB.prepare(sql).bind(...args).first(); }
  catch(e) {
    // A transport error can occur after D1 committed. Only clean up if D1
    // confirms this unique key is no longer referenced.
    if (blobKey && (await readRow(env.DB,kind,id))?.blobKey !== blobKey) await discard(env,blobKey);
    throw explain(e);
  }
  if (!result) {
    if (blobKey) await discard(env,blobKey);
    const latest = await readRow(env.DB,kind,id);
    if (latest && latest.owner !== user.email) throw notFound();
    throw conflict(latest);
  }
  if (row?.blobKey) await discard(env,row.blobKey);
  return json(project(result,user.email));
}

async function api(request, env, user, url) {
  const {email} = user;
  const db = env.DB;
  const [kind,id,extra] = url.pathname.slice(5).split('/');
  if (extra !== undefined || (id && !idPattern.test(id))) throw notFound();
  if (kind === 'library' || kind === 'admin') throw notFound();
  const now = Date.now();
  await db.prepare('INSERT INTO members(email,lastActive) VALUES(?,?) ON CONFLICT(email) DO UPDATE SET lastActive=excluded.lastActive WHERE lastActive < excluded.lastActive-60000').bind(email,now).run();
  if (kind === 'me' && !id && request.method === 'GET') return json({...user,features:[]});
  if (!['chats','cards','companion'].includes(kind)) throw notFound();
  if (!id && request.method === 'GET') {
    const since = Number(url.searchParams.get('since') || 0);
    if (!Number.isSafeInteger(since) || since < 0) throw new HttpError(400,'同步时间无效。');
    const rows = await db.prepare(`SELECT ${columns} FROM objects WHERE owner=? AND kind=? AND updatedAt>? ORDER BY updatedAt`).bind(email,kind,since).all();
    return json(rows.results.map(r=>project(r,email)));
  }
  if (!id) throw notFound();
  let row = await readRow(db,kind,id);
  if (['PUT','DELETE'].includes(request.method)) return write(request,env,user,kind,id,row);
  if (request.method !== 'GET') throw new HttpError(405,'不支持该操作。');
  for (let attempt=0; attempt<3; attempt++) {
    if (!row || row.owner !== email) throw notFound();
    if (row.deleted) return json({...project(row,email),body:null});
    const obj = await env.BUCKET.get(row.blobKey);
    if (obj) return json({...project(row,email),body:await obj.json()});
    row = await readRow(db,kind,id);
  }
  throw new HttpError(503,'内容正在更新，请稍后重试。');
}

export function createWorker(getKeys = keys) {
  return { async fetch(request,env,ctx) {
    try {
      const url = new URL(request.url);
      const user = await authenticate(request,env,getKeys);
      if (url.pathname.startsWith('/api/')) {
        sameOrigin(request,url);
        const expected = request.headers.get('X-Mizuki-Account');
        if (expected && expected.trim().toLowerCase() !== user.email) throw new HttpError(403,'登录身份已切换，请刷新小站。');
        if (url.pathname === '/api/me') ctx.waitUntil(sweep(env).catch(()=>{}));
        return await api(request,env,user,url);
      }
      const response = await env.ASSETS.fetch(request);
      if (!(response.headers.get('content-type') || '').includes('text/html')) return response;
      const result = new HTMLRewriter().on('head', { element(el) {
        el.prepend('<meta name="mizuki-site" content="1">',{html:true});
      }}).transform(response);
      result.headers.set('Cache-Control','private, no-store');
      return result;
    } catch(e) {
      if (e instanceof HttpError) return json({error:e.message,...e.extra},e.status);
      return json({error:'云端暂时不可用，请稍后重试。'},503);
    }
  }};
}
export default createWorker();
