/* Mizuki script sandbox v0.26.0. No third-party code. See v026-sandbox-security.md.
 * A trusted HTTP seed with Connection-Allowlist: () creates the opaque srcdoc.
 * Native network and CPU isolation are verified before untrusted code is sent.
 * CSP and JS API shims alone are NOT treated as an outbound network boundary.
 */
(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MizukiSandboxV026 = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';
  const CHANNEL = 'mizuki-sandbox-v1';
  const LIMITS = Object.freeze({ rpcMs: 10000, pingMs: 5000, perSecond: 50, logs: 50, height: 1600,
    input: 262144, output: 3145728, snapshot: 262144, scripts: 1048576, totalCode: 4194304 });
  const EVENTS = Object.freeze(['message_sent', 'message_received', 'message_edited', 'message_deleted',
    'chat_changed', 'variables_changed', 'generation_started', 'generation_ended']);
  const METHODS = Object.freeze(['getMessages', 'getMessage', 'getCurrentMessageId', 'getVariables', 'getCharacter',
    'getUserName', 'getChatId', 'substituteMacros', 'setVariables', 'deleteVariable', 'setPanelHtml', 'setHeight',
    'toast', 'sendMessage', 'generate', 'continue', 'reroll', 'editMessage', 'deleteMessage', 'injectPrompt', 'removeInjection', 'runCommand', 'networkRequest']);
  const PERMISSION = Object.freeze({ sendMessage: 'generate', generate: 'generate', continue: 'generate', reroll: 'generate',
    editMessage: 'editHistory', deleteMessage: 'editHistory', injectPrompt: 'injectPrompt', networkRequest: 'network' });
  const BAD_KEYS = /^(?:__proto__|prototype|constructor|api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|password|settings|backup|backups|cloudData|cloudSettings|otherChats|otherCharacters|requestBody|modelRequest)$/i;
  const instances = new Set();
  let disabled = false, cpuProbeChain = Promise.resolve();

  function failure(code, message) { const e = new Error(message || code); e.code = code; return e; }
  function plain(v) { return v !== null && typeof v === 'object' && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null); }
  function jsonValue(input, maximum = LIMITS.input, redact = false) {
    let size = 0, nodes = 0;
    const seen = new Set();
    function walk(v, depth) {
      if (++nodes > 12000 || depth > 20) throw failure('PAYLOAD_LIMIT', '数据层级或项数过多');
      if (v === null || typeof v === 'boolean') { size += 8; return v; }
      if (typeof v === 'number' && Number.isFinite(v)) { size += 24; return v; }
      if (typeof v === 'string') { size += v.length * 2; if (size > maximum) throw failure('PAYLOAD_LIMIT', '数据过大'); return v; }
      if (typeof v !== 'object' || (!plain(v) && !Array.isArray(v)) || seen.has(v)) throw failure('BAD_PAYLOAD', '只接受有限 JSON 数据');
      seen.add(v);
      let out;
      if (Array.isArray(v)) out = v.map(x => walk(x, depth + 1));
      else {
        out = {};
        for (const k of Object.keys(v)) {
          size += k.length * 2;
          if (BAD_KEYS.test(k)) { if (redact) continue; throw failure('FORBIDDEN_FIELD', '包含禁止字段'); }
          out[k] = walk(v[k], depth + 1);
        }
      }
      seen.delete(v);
      if (size > maximum) throw failure('PAYLOAD_LIMIT', '数据过大');
      return out;
    }
    return walk(input, 0);
  }
  function text(v, max = 65536) { if (typeof v !== 'string' || v.length > max) throw failure('BAD_ARGUMENT', '文本格式或长度无效'); return v; }
  function id(v) { if ((typeof v === 'string' && v.length <= 160) || (Number.isSafeInteger(v) && v >= 0)) return v; throw failure('BAD_ARGUMENT', '消息 ID 无效'); }
  function onlyKeys(o, keys) { if (!plain(o) || Object.keys(o).some(k => !keys.includes(k))) throw failure('BAD_ARGUMENT', '参数包含未知字段'); return o; }
  function scope(v) {
    if (['chat', 'global', 'message'].includes(v)) return v;
    onlyKeys(v, ['type', 'messageId']);
    if (!['chat', 'global', 'message'].includes(v.type)) throw failure('BAD_ARGUMENT', '变量范围无效');
    if (v.messageId !== undefined) id(v.messageId);
    return v;
  }
  function domains(list, ownOrigin = '') {
    if (!Array.isArray(list)) return [];
    const result = [];
    for (const item of list.slice(0, 32)) {
      if (typeof item !== 'string' || /[\s*'"<>\\]/.test(item)) continue;
      try {
        const u = new URL(item.includes('://') ? item : 'https://' + item);
        if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash || !['', '/'].includes(u.pathname) || u.origin === ownOrigin) continue;
        if (!result.includes(u.origin)) result.push(u.origin);
      } catch (_) { /* Invalid origins do not grant permissions. */ }
    }
    return result;
  }
  function permissions(p = {}, ownOrigin = '') {
    return { run: p.run === true, generate: p.generate === true, editHistory: p.editHistory === true,
      injectPrompt: p.injectPrompt === true, network: p.network === true, domains: domains(p.domains, ownOrigin) };
  }
  function validateCall(method, raw) {
    if (!METHODS.includes(method) || !Array.isArray(raw)) throw failure('UNKNOWN_METHOD', '不支持的脚本接口');
    const a = jsonValue(raw);
    const arity = (min, max = min) => { if (a.length < min || a.length > max) throw failure('BAD_ARGUMENT', '参数数量不正确'); };
    if (['getCurrentMessageId', 'getCharacter', 'getUserName', 'getChatId', 'generate', 'continue', 'reroll'].includes(method)) arity(0);
    else if (method === 'getMessages') {
      arity(0, 1);
      if (a.length) {
        onlyKeys(a[0], ['from', 'to', 'last']);
        for (const k of Object.keys(a[0])) if (!Number.isSafeInteger(a[0][k]) || (k==='last'&&a[0][k]<0)) throw failure('BAD_ARGUMENT', '消息范围必须为整数，last 不可为负数');
        if (a[0].last !== undefined) a[0].last = Math.min(200, a[0].last);
        if (a[0].from !== undefined && a[0].to !== undefined) a[0].to = Math.min(a[0].to, a[0].from + 199);
      }
    } else if (['getMessage', 'deleteMessage'].includes(method)) { arity(1); id(a[0]); }
    else if (method === 'getVariables') { arity(0, 1); if (!a.length) a.push('chat'); scope(a[0]); }
    else if (method === 'setVariables') { arity(2,3); scope(a[0]); if (!plain(a[1])) throw failure('BAD_ARGUMENT', '变量补丁必须是对象');if(a[2]!==undefined){onlyKeys(a[2],['replace']);if(typeof a[2].replace!=='boolean')throw failure('BAD_ARGUMENT','replace 必须为布尔值');} }
    else if (method === 'deleteVariable') { arity(2); scope(a[0]); text(a[1], 1024); if (/(?:^|[.\["'])\s*(?:__proto__|constructor|prototype)(?:$|[.\]"'])/.test(a[1])) throw failure('FORBIDDEN_FIELD', '禁止的变量路径'); }
    else if (method === 'setHeight') { arity(1); if (!Number.isFinite(a[0])) throw failure('BAD_ARGUMENT', '高度无效'); a[0] = Math.max(20, Math.min(LIMITS.height, Math.round(a[0]))); }
    else if (method === 'editMessage') { arity(2); id(a[0]); text(a[1]); }
    else if (method === 'injectPrompt') {
      arity(1, 2); text(a[0]);
      if (a[1] !== undefined) { onlyKeys(a[1], ['position']); if (a[1].position !== undefined && !['start', 'end', 'before', 'after'].includes(a[1].position) && !Number.isSafeInteger(a[1].position)) throw failure('BAD_ARGUMENT', 'D 层位置无效'); }
    } else if (method === 'networkRequest') {
      arity(1); onlyKeys(a[0], ['url', 'method', 'headers', 'body']); text(a[0].url, 4096);
      a[0].method = String(a[0].method || 'GET').toUpperCase();
      if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(a[0].method)) throw failure('BAD_ARGUMENT', '不支持此网络方法');
      a[0].headers = a[0].headers || {};
      onlyKeys(a[0].headers, ['accept', 'content-type', 'accept-language', 'x-requested-with']);
      for (const v of Object.values(a[0].headers)) if (typeof v !== 'string' || v.length > 1024 || /[\r\n]/.test(v)) throw failure('BAD_ARGUMENT', '网络请求头无效');
      if (a[0].body !== undefined && a[0].body !== null) text(a[0].body, 65536);
    } else { arity(1); text(a[0], method === 'setPanelHtml' ? LIMITS.snapshot : method === 'toast' ? 1000 : 65536); }
    return a;
  }
  function pick(o, keys) { const r = {}; if (!plain(o)) return r; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; }
  function primitivePick(o, keys) {const r={};if(!plain(o))return r;for(const k of keys){const v=o[k];if(v===null||typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))r[k]=v;}return r;}
  function publicMessage(m) {
    if (m === null || m === undefined) return null;
    return primitivePick(m, ['id', 'index', 'role', 'name', 'displayName', 'content', 'createdAt', 'isGreeting', 'isFirstMessage']);
  }
  function publicCharacter(c) {
    const r = primitivePick(c, ['id', 'name', 'description', 'personality', 'scenario', 'first_mes', 'firstMessage']);
    for(const k of ['alternate_greetings','greetings'])if(Array.isArray(c?.[k]))r[k]=c[k].filter(x=>typeof x==='string').slice(0,200);
    const entries = Array.isArray(c?.character_book?.entries) ? c.character_book.entries : Array.isArray(c?.lorebook) ? c.lorebook : Array.isArray(c?.entries) ? c.entries : [];
    r.character_book = { entries: entries.slice(0, 1000).map(e => {const o=primitivePick(e,['id','name','comment','content','enabled','constant']);for(const k of ['keys','secondary_keys'])if(Array.isArray(e?.[k]))o[k]=e[k].filter(x=>typeof x==='string').slice(0,200);return o;}) };
    return r;
  }
  function responseValue(method, value) {
    let v;
    if (method === 'getMessages') v = Array.isArray(value) ? value.slice(0, 200).map(publicMessage) : [];
    else if (method === 'getMessage') v = publicMessage(value);
    else if (method === 'getCharacter') v = publicCharacter(value);
    else if (method === 'networkRequest') {v = primitivePick(value, ['url', 'status', 'statusText', 'bodyBase64']);v.headers=primitivePick(value?.headers,['content-type','cache-control']);}
    else if (['getVariables', 'setVariables'].includes(method)) v = value === undefined ? null : value;
    else if (['getCurrentMessageId', 'getUserName', 'getChatId', 'substituteMacros'].includes(method)) v = typeof value === 'string' || typeof value === 'number' || value === null ? value : null;
    else if(method==='runCommand'&&typeof value==='string')v=value;
    else v = primitivePick(value, ['ok', 'id', 'messageId', 'height', 'queued', 'deleted', 'removed', 'started', 'requestId', 'status', 'pipe']);
    return jsonValue(v, LIMITS.output, true);
  }
  function eventValue(name, value) {
    if (!EVENTS.includes(name)) throw failure('UNKNOWN_EVENT', '不支持的脚本事件');
    const r = primitivePick(value, ['messageId', 'chatId', 'scope', 'reason', 'role', 'id', 'index', 'requestId', 'status', 'type']);
    if (value?.message) r.message = publicMessage(value.message);
    return jsonValue(r, LIMITS.input, true);
  }
  function runtimeCSP() {
    // Network is always brokered. Keeping native CSP unchanged on permission
    // grants prevents resource hints, fresh realms, redirects and RTC bypasses.
    return "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  }
  function headerIsDenyAll(s) { return typeof s === 'string' && /^\(\)\s*(?:;\s*(?:webrtc\s*=\s*block|redirects\s*=\s*block)\s*)*$/i.test(s.trim()); }
  function randomToken() {
    if (!root.crypto?.getRandomValues) throw failure('NO_CRYPTO', '浏览器无法产生安全令牌');
    return Array.from(root.crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, '0')).join('');
  }
  function attr(s) { return String(s).replace(/[&"<>]/g, c => ({'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;'}[c])); }
  function js(s) { return JSON.stringify(s).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); }

  // This function is serialized into the opaque srcdoc. It contains only trusted
  // bootstrap code; untrusted HTML/plugins arrive after the host's safety gates.
  function bootstrap(cfg) {
    'use strict';
    const host = parent.parent, channel = 'mizuki-sandbox-v1', token = cfg.token;
    const nativeFetch = fetch.bind(window), pending = new Map(), listeners = new Map();
    const send = (kind, fields = {}) => host.postMessage({channel, token, kind, ...fields}, '*');
    const error = (code, message) => Object.assign(new Error(message || code), {code});
    let callId = 0, initialized = false, applying = false, snapshotTimer = 0;
    function rpc(method, args, signal) {
      return new Promise((resolve, reject) => {
        const id = String(++callId);
        const timer = setTimeout(() => { pending.delete(id); send('cancel', {id}); reject(error('TIMEOUT', '脚本接口调用超时')); }, 10000);
        const abort = () => { clearTimeout(timer); pending.delete(id); send('cancel', {id}); reject(error('ABORTED', '操作已取消')); };
        if (signal?.aborted) { abort(); return; }
        signal?.addEventListener('abort', abort, {once:true});
        pending.set(id, {resolve, reject, timer, signal, abort});
        send('call', {id, method, args});
      });
    }
    function log(level, value) {
      let message; try { message = typeof value === 'string' ? value : String(value?.message || value); } catch (_) { message = '脚本错误'; }
      send('log', {level, message: message.slice(0, 2000)});
    }
    const api = {};
    for (const method of cfg.methods) if (method !== 'networkRequest') api[method] = (...args) => rpc(method, args);
    api.setPanelHtml = async html => {
      const result = await rpc('setPanelHtml', [html]);
      let panel = document.getElementById('mizuki-panel');
      if (!panel) { panel = document.createElement('div'); panel.id = 'mizuki-panel'; document.body.appendChild(panel); }
      panel.innerHTML = html; scanResources(panel); report(); return result;
    };
    api.on = (name, fn) => {
      if (!cfg.events.includes(name) || typeof fn !== 'function') throw error('UNKNOWN_EVENT', '不支持的脚本事件');
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name)?.delete(fn);
    };
    const decode = s => Uint8Array.from(atob(s || ''), c => c.charCodeAt(0));
    async function fetchShim(input, init = {}) {
      const req = new Request(input instanceof Request ? input : new URL(String(input), cfg.baseURL).href, init);
      const headers = {};
      req.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      let body = null;
      if (!['GET', 'HEAD'].includes(req.method)) body = await req.text();
      const r = await rpc('networkRequest', [{url: req.url, method: req.method, headers, body}], req.signal);
      const out = new Response(['HEAD'].includes(req.method) || [204, 205, 304].includes(r.status) ? null : decode(r.bodyBase64), {status:r.status, statusText:r.statusText || '', headers:r.headers || {}});
      Object.defineProperty(out, 'url', {value:r.url || req.url});
      return out;
    }
    api.fetch = fetchShim;
    Object.defineProperty(window, 'Mizuki', {value:Object.freeze(api), writable:false, configurable:false});
    // These are compatibility adapters, never the security boundary. The native
    // implementation remains denied by the inherited network policy in any realm.
    window.fetch = fetchShim;
    class BrokerXHR extends EventTarget {
      constructor() { super(); this.readyState=0; this.status=0; this.responseType=''; this.response=null; this.responseText=''; this.headers={}; this.withCredentials=false; }
      emit(type) { const e=new Event(type); this.dispatchEvent(e); if(typeof this['on'+type]==='function') this['on'+type](e); }
      open(method,url,async=true) { if(async===false) throw error('UNSUPPORTED','同步 XMLHttpRequest 不受支持'); this.method=method; this.url=url; this.readyState=1; this.emit('readystatechange'); }
      setRequestHeader(k,v) { this.headers[String(k).toLowerCase()]=String(v); }
      getAllResponseHeaders() { return this.responseHeaders || ''; }
      getResponseHeader(k) { return this.loadedHeaders?.get(k) || null; }
      abort() { this.controller?.abort(); this.emit('abort'); }
      async send(body=null) {
        this.controller=new AbortController();
        try {
          const r=await fetchShim(this.url,{method:this.method,headers:this.headers,body,signal:this.controller.signal});
          this.status=r.status;this.statusText=r.statusText;this.responseURL=r.url;this.loadedHeaders=r.headers;
          this.responseHeaders=Array.from(r.headers,(p)=>p.join(': ')).join('\r\n');this.readyState=2;this.emit('readystatechange');
          if(this.responseType==='arraybuffer')this.response=await r.arrayBuffer();
          else if(this.responseType==='blob')this.response=await r.blob();
          else {this.responseText=await r.text();this.response=this.responseType==='json'?JSON.parse(this.responseText):this.responseText;}
          this.readyState=4;this.emit('readystatechange');this.emit('load');this.emit('loadend');
        } catch(e) {this.readyState=4;this.emit('readystatechange');this.emit('error');this.emit('loadend');log('warn',e);}
      }
      overrideMimeType() { /* Response MIME type is authoritative. */ }
    }
    window.XMLHttpRequest=BrokerXHR;
    addEventListener('error', e => log('error', e.message));
    addEventListener('unhandledrejection', e => log('error', e.reason));
    for(const level of ['warn','error']) { const original=console[level].bind(console); console[level]=(...args)=>{original(...args);log(level,args.map(String).join(' '));}; }

    const seenResources=new WeakMap();
    async function execute(code, name) {
      const s=document.createElement('script');
      s.textContent=String(code)+'\n//# sourceURL=mizuki-'+String(name || 'card').replace(/[^a-zA-Z0-9_.-]/g,'_')+'.js';
      document.head.appendChild(s);s.remove();
    }
    async function remote(node, kind) {
      const url=node.getAttribute(kind==='style'?'href':'src');
      if(!url || /^(?:data:|blob:|#)/i.test(url) || seenResources.get(node)===url)return;
      seenResources.set(node,url);
      try {
        const r=await fetchShim(url);
        if(!r.ok)throw error('NETWORK_HTTP','外部资源返回 '+r.status);
        if(kind==='script') {await execute(await r.text(),'external');node.remove();}
        else if(kind==='style') {const s=document.createElement('style');s.textContent=await r.text();node.replaceWith(s);}
        else {const b=await r.blob();if(!b.type.startsWith('image/'))throw error('NETWORK_TYPE','图片响应类型无效');node.removeAttribute('srcset');node.src=URL.createObjectURL(b);}
      } catch(e) {log('warn',e);}
    }
    function scanResources(start) {
      for(const [selector,kind] of [['img[src]','image'],['link[rel="stylesheet"][href]','style'],['script[src]','script']]) {
        if(start.matches?.(selector))remote(start,kind);
        start.querySelectorAll?.(selector).forEach(n=>remote(n,kind));
      }
    }
    function report() {
      if(!initialized || applying || !document.body)return;
      send('height',{height:Math.min(1600,Math.max(20,document.body.scrollHeight,document.documentElement.scrollHeight))});
      const copy=document.body.cloneNode(true);copy.querySelectorAll('script').forEach(n=>n.remove());
      send('snapshot',{html:copy.innerHTML.slice(0,262144)});
    }
    function changed() { clearTimeout(snapshotTimer); snapshotTimer=setTimeout(report,250); }
    async function init(data) {
      if(initialized)return;
      initialized=true;applying=true;
      const meta=document.createElement('meta');meta.httpEquiv='Content-Security-Policy';meta.content=cfg.runtimeCSP;document.head.prepend(meta);
      const style=document.createElement('style');style.textContent='html,body{margin:0;max-width:100%;overflow-wrap:anywhere}body{box-sizing:border-box;padding:8px}img{max-width:100%;height:auto}';document.head.appendChild(style);
      for(const p of data.plugins || [])await execute(p.code,p.id || p.name || 'plugin');
      const parsed=new DOMParser().parseFromString(data.html || '', 'text/html');
      const scripts=Array.from(parsed.querySelectorAll('script')).map(s=>({src:s.getAttribute('src'),code:s.textContent,type:s.getAttribute('type')}));
      parsed.querySelectorAll('script,base,meta').forEach(n=>n.remove());
      for(const n of Array.from(parsed.head.children))document.head.appendChild(document.importNode(n,true));
      document.body.replaceChildren(...Array.from(parsed.body.childNodes,n=>document.importNode(n,true)));
      for(const s of scripts) {
        if(s.type && !['text/javascript','application/javascript','module'].includes(s.type))continue;
        if(s.type==='module'){log('warn','模块脚本目前不支持；请安装离线普通脚本插件');continue;}
        if(s.src) {try{const r=await fetchShim(s.src);if(r.ok)await execute(await r.text(),'external');else log('warn','外链脚本请求失败')}catch(e){log('warn',e)}}
        else await execute(s.code,'inline');
      }
      for(const s of data.scripts || [])await execute(s.code,s.id || s.name || 'card');
      applying=false;
      new MutationObserver(records=>{for(const r of records){if(r.type==='attributes')scanResources(r.target);for(const n of r.addedNodes)scanResources(n)}changed()}).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['src','href','style','class']});
      new ResizeObserver(changed).observe(document.body);
      scanResources(document);report();send('running');
    }
    addEventListener('message',async e=>{
      const d=e.data;
      if(e.source!==host || !d || d.channel!==channel || d.token!==token)return;
      if(d.kind==='ping'){send('pong',{nonce:d.nonce});return;}
      if(d.kind==='cpu-probe'){setTimeout(()=>{const until=performance.now()+220;while(performance.now()<until){}send('cpu-done');},25);return;}
      if(d.kind==='init'){try{await init(d)}catch(x){log('error',x);send('init-error')}return;}
      if(d.kind==='response'){
        const p=pending.get(d.id);if(!p)return;pending.delete(d.id);clearTimeout(p.timer);p.signal?.removeEventListener('abort',p.abort);
        if(d.error)p.reject(error(d.error.code,d.error.message));else p.resolve(d.value);return;
      }
      if(d.kind==='event' && cfg.events.includes(d.name))for(const fn of listeners.get(d.name)||[])try{await fn(d.value)}catch(x){log('error',x)}
      if(d.kind==='snapshot')report();
    });
    (async()=>{
      if(document.readyState==='loading')await new Promise(r=>document.addEventListener('DOMContentLoaded',r,{once:true}));
      let blocked=false, cspBlocked=false;
      const violation=()=>{cspBlocked=true};
      addEventListener('securitypolicyviolation',violation);
      try{await nativeFetch(cfg.probeURL,{mode:'no-cors',credentials:'include',cache:'no-store'});}catch(_){blocked=true;}
      // A CSP rejection (including an authentication redirect) is not evidence
      // that the network-layer header is enforced. Let queued CSP events arrive.
      await new Promise(r=>setTimeout(r,40));removeEventListener('securitypolicyviolation',violation);
      send('boot',{networkBlocked:blocked&&!cspBlocked});
    })();
  }

  function create(options = {}) {
    if (!root.document?.createElement) throw failure('NO_DOM', '需要真实浏览器环境');
    const ownOrigin = root.location.origin, token = randomToken(), sandboxId = token.slice(0, 16);
    let p = permissions(options.permissions, ownOrigin), state = 'checking', reason = '', iframe = null, child = null;
    let lastSnapshot = '', height = 20, lastPong = performance.now(), nonce = 0, interval = null, alive = true, loaded = false;
    let logRows = [], times = [], generationTimes = [], cpuTimer = null, startupTimer = null, cpuTicks = [], loaderTicks = [], sentinelTicks = [], cpuDone = false;
    const work = new Map(), lifecycle = new AbortController();
    let readyResolve; const ready = new Promise(r => { readyResolve = r; });
    const safeCallback = (name, ...args) => { try { options[name]?.(...args); } catch (_) { /* A UI callback cannot bypass the boundary. */ } };
    function summary() { return {id:sandboxId,state,reason,height,messageId:options.messageId ?? null,permissions:{...p,domains:[...p.domains]}}; }
    function log(level, message, code = '') {
      const row = {time:Date.now(),level,code,message:String(message).slice(0,2000)};
      logRows.push(row); if(logRows.length>LIMITS.logs)logRows.shift();safeCallback('onLog',row,controller);
    }
    function update(s, why = '') { state=s;reason=why;safeCallback('onState',summary(),controller); }
    function settle() { readyResolve(summary()); }
    function cleanup() {
      alive=false;lifecycle.abort();clearInterval(interval);clearInterval(cpuTimer);clearTimeout(startupTimer);root.removeEventListener('message',receive);
      for(const w of work.values()){clearTimeout(w.timer);w.abort.abort();}work.clear();
      iframe?.remove();child=null;instances.delete(controller);
    }
    function stop(s, why) { if(!alive)return;cleanup();update(s,why);settle(); }
    function post(kind, fields = {}) { if(!alive || !child)return;child.postMessage({channel:CHANNEL,token,kind,...fields},'*'); }
    function respond(callId, value, err) {
      if(err)post('response',{id:callId,error:{code:err.code || 'FAILED',message:err.code ? String(err.message).slice(0,300) : '操作未完成，请查看应用提示'}});
      else post('response',{id:callId,value});
    }
    function noSecrets(value) {
      let secrets=[];try{secrets=typeof options.sensitiveValues==='function'?options.sensitiveValues():options.sensitiveValues||[];}catch(_){}
      const encoded=JSON.stringify(value);
      if(secrets.some(s=>typeof s==='string' && s.length>=4 && encoded.includes(s)))throw failure('SENSITIVE_RESULT','返回内容包含禁止信息');
      return value;
    }
    function ctx(signal) { return {sandboxId,messageId:options.messageId ?? null,signal,permissions:{...p,domains:[...p.domains]}}; }
    async function guard(permission, method, args = [], context = {}) {
      const signal=context.signal||lifecycle.signal;
      if(!['generate','editHistory','injectPrompt','network'].includes(permission))throw failure('BAD_PERMISSION','未知权限');
      if(!alive||!p.run||signal.aborted||disabled)throw failure('ABORTED','操作已取消');
      if(!p[permission]) {
        const allowed=await options.authorize?.(permission,method,args,ctx(signal));
        if(allowed!==true&&allowed!=='once'&&allowed!=='always')throw failure('PERMISSION_DENIED','此操作需要额外授权');
        if(allowed==='always')p[permission]=true;
      }
      if(!alive||signal.aborted||!p.run)throw failure('ABORTED','操作已取消');
      if(permission==='generate') {
        generationTimes=generationTimes.filter(t=>performance.now()-t<60000);
        if(generationTimes.length>=3) {
          const allowed=await options.authorize?.('rateLimit',method,args,ctx(signal));
          if(allowed!==true&&allowed!=='once')throw failure('GENERATION_LIMIT','每分钟最多生成 3 次；继续需要再次确认');
        }
        if(!alive||signal.aborted||!p.run)throw failure('ABORTED','操作已取消');
        generationTimes.push(performance.now());
      }
      return true;
    }
    async function call(d) {
      if(typeof d.id!=='string'||d.id.length>64||work.has(d.id))return;
      const abort=new AbortController();
      const w={abort,timer:setTimeout(()=>{if(!work.has(d.id))return;work.delete(d.id);abort.abort();respond(d.id,null,failure('TIMEOUT','脚本接口调用超时'));},LIMITS.rpcMs)};
      work.set(d.id,w);
      try {
        const args=validateCall(d.method,d.args), permission=PERMISSION[d.method];
        if(permission)await guard(permission,d.method,args,ctx(abort.signal));
        if(abort.signal.aborted||!alive)throw failure('ABORTED','操作已取消');
        if(permission==='network') {
          let u;try{u=new URL(args[0].url);}catch(_){throw failure('NETWORK_DENIED','网络地址无效');}
          const forbidden=new Set([ownOrigin,...(options.forbiddenOrigins||[])]);
          if(!['http:','https:'].includes(u.protocol)||u.username||u.password||forbidden.has(u.origin)||!p.domains.includes(u.origin))throw failure('NETWORK_DENIED','此域名没有获得联网授权');
          u.hash='';args[0].url=u.href;
        }
        if(abort.signal.aborted||!alive)throw failure('ABORTED','操作已取消');
        let value;
        if(d.method==='setHeight'){height=args[0];if(iframe)iframe.style.height=height+'px';safeCallback('onHeight',height,controller);value={height};}
        else value=await options.dispatch?.(d.method,args,ctx(abort.signal));
        if(!work.has(d.id)||!alive||abort.signal.aborted)return;
        respond(d.id,noSecrets(responseValue(d.method,value)));
      } catch(e) { if(work.has(d.id)&&alive){log('warn',e.code?e.message:'脚本接口未完成',e.code||'DISPATCH_ERROR');respond(d.id,null,e.code?e:failure('FAILED','脚本接口未完成'));} }
      finally {if(work.get(d.id)===w){clearTimeout(w.timer);work.delete(d.id);}}
    }
    function receive(e) {
      if(!alive||!iframe)return;
      const d=e.data;
      if(e.source===iframe.contentWindow) {
        if(!plain(d)||d.channel!==CHANNEL||d.token!==token)return;
        if(d.kind==='loader-pulse'&&state==='probing')loaderTicks.push(performance.now());
        if(d.kind==='loader-ready'&&!loaded){loaded=true;iframe.contentWindow.postMessage({channel:CHANNEL,token,kind:'load',srcdoc:childDocument},'*');}
        if(d.kind==='child-created')try{child=iframe.contentWindow.frames[0];}catch(_){stop('blocked','无法验证子沙箱窗口');}
        return;
      }
      if(!child)try{child=iframe.contentWindow.frames[0]||null;}catch(_){}
      try{if(e.source===iframe.contentWindow.frames[1]){if(plain(d)&&d.channel===CHANNEL&&d.token===token&&d.kind==='sentinel-pulse'&&state==='probing')sentinelTicks.push(performance.now());return;}}catch(_){}
      if(e.source!==child)return;
      const now=performance.now();times=times.filter(t=>now-t<1000);times.push(now);
      if(times.length>LIMITS.perSecond){log('warn','脚本消息超过每秒 50 条，已暂停','MESSAGE_FLOOD');stop('paused','脚本消息过于频繁');return;}
      if(!plain(d)||d.channel!==CHANNEL||d.token!==token)return;
      const envelope={boot:['networkBlocked'],'cpu-done':[],pong:['nonce'],running:[],'init-error':[],call:['id','method','args'],cancel:['id'],log:['level','message'],height:['height'],snapshot:['html']}[d.kind];
      if(!envelope||Object.keys(d).some(k=>!['channel','token','kind',...envelope].includes(k)))return;
      if(d.kind==='boot'&&state==='starting') {
        if(d.networkBlocked!==true){stop('blocked','浏览器未执行网络隔离策略，已保持静态显示');return;}
        update('probing');
        const probe=()=>new Promise(resolve=>{
          if(!alive){resolve();return;}
          const begin=performance.now();cpuTicks=[begin];loaderTicks=[begin];sentinelTicks=[begin];
          cpuTimer=setInterval(()=>cpuTicks.push(performance.now()),10);post('cpu-probe');
          setTimeout(()=>{
            clearInterval(cpuTimer);const end=performance.now();cpuTicks.push(end);loaderTicks.push(end);sentinelTicks.push(end);
            if(alive){
              const timely=ticks=>ticks.length>=15&&Math.max(...ticks.slice(1).map((t,i)=>t-ticks[i]))<=140;
              if(!cpuDone||!timely(cpuTicks))stop('blocked','当前浏览器无法隔离脚本 CPU，已保持静态显示');
              else if(!timely(loaderTicks)||!timely(sentinelTicks))stop('blocked','浏览器将多个沙箱放在同一 CPU 线程，无法保证单独停止，已保持静态显示');
              else {
                iframe.contentWindow.postMessage({channel:CHANNEL,token,kind:'isolation-complete'},'*');
                update('initializing');lastPong=performance.now();
                interval=setInterval(()=>{if(!alive)return;post('ping',{nonce:++nonce});if(performance.now()-lastPong>=LIMITS.pingMs&&state!=='unresponsive'){log('warn','脚本 5 秒未响应，可停止该脚本','UNRESPONSIVE');update('unresponsive','脚本无响应');}},1000);
                post('init',{html:sourceHTML,scripts:sourceScripts,plugins:sourcePlugins});
              }
            }
            resolve();
          },430);
        });
        cpuProbeChain=cpuProbeChain.then(probe,probe);
      } else if(d.kind==='cpu-done'&&state==='probing')cpuDone=true;
      else if(d.kind==='pong'&&d.nonce===nonce){lastPong=now;if(state==='unresponsive')update('running');}
      else if(d.kind==='running'&&['initializing','unresponsive'].includes(state)){clearTimeout(startupTimer);update('running');settle();}
      else if(d.kind==='init-error'){stop('paused','脚本初始化未完成');}
      else if(d.kind==='call'&&['running','initializing'].includes(state)){call(d);}
      else if(d.kind==='cancel'&&typeof d.id==='string'){const w=work.get(d.id);if(w){clearTimeout(w.timer);w.abort.abort();work.delete(d.id);}}
      else if(d.kind==='log'&&typeof d.message==='string')log(['error','warn','info'].includes(d.level)?d.level:'info',d.message);
      else if(d.kind==='height'&&Number.isFinite(d.height)){height=Math.max(20,Math.min(LIMITS.height,Math.round(d.height)));iframe.style.height=height+'px';safeCallback('onHeight',height,controller);}
      else if(d.kind==='snapshot'&&typeof d.html==='string'&&d.html.length<=LIMITS.snapshot){lastSnapshot=d.html;safeCallback('onSnapshot',lastSnapshot,controller);}
    }
    let sourceHTML='', sourceScripts=[], sourcePlugins=[], childDocument='';
    const controller={ready,get iframe(){return iframe;},getState:summary,getLogs:()=>logRows.map(x=>({...x})),getSnapshot:()=>lastSnapshot,guard,
      destroy:(why='已停止')=>stop('destroyed',why),pause:(why='已暂停')=>stop('paused',why),
      setPermissions(next){p=permissions(next,ownOrigin);if(!p.run)stop('paused','脚本权限已关闭');return summary();},
      event(name,value={}){if(alive&&['running','initializing'].includes(state))post('event',{name,value:noSecrets(eventValue(name,value))});}};
    instances.add(controller);
    startupTimer=setTimeout(()=>{if(alive&&['checking','starting','probing'].includes(state))stop('blocked','浏览器安全检查超时，已保持静态显示');},LIMITS.rpcMs);
    (async()=>{
      try {
        if(disabled||!p.run){stop('blocked',disabled?'全局脚本开关已关闭':'尚未允许此卡运行脚本');return;}
        if(!['http:','https:'].includes(root.location.protocol)){stop('blocked','此环境不能提供网络隔离响应头，已保持静态显示');return;}
        sourceHTML=text(options.html||'',LIMITS.scripts);
        const sourceList=list=>{if(!Array.isArray(list)||list.length>100)throw failure('CODE_LIMIT','脚本列表过大');return list.map(s=>({id:String(s.id||''),name:String(s.name||''),code:text(s.code||'',LIMITS.scripts)}));};
        sourceScripts=sourceList(options.scripts||[]);sourcePlugins=sourceList(options.plugins||[]);
        if(sourceHTML.length+[...sourceScripts,...sourcePlugins].reduce((n,s)=>n+s.code.length,0)>LIMITS.totalCode)throw failure('CODE_LIMIT','脚本总大小过大');
        const url=new URL(options.loaderURL||'sandbox-v026',root.location.href);
        if(url.origin!==ownOrigin||url.search||url.hash)throw failure('LOADER_URL','必须使用本站的可信隔离载入页');
        const response=await root.fetch(url.href,{credentials:'same-origin',redirect:'error',cache:'no-store',signal:lifecycle.signal});
        if(!response.ok||!headerIsDenyAll(response.headers.get('Connection-Allowlist')))throw failure('NETWORK_HEADER','部署未提供严格的网络隔离响应头');
        const loaderText=await response.text();
        if(!loaderText.includes('MIZUKI_SANDBOX_LOADER_V026'))throw failure('LOADER_ASSET','隔离载入页不是本版本可信资源');
        const probeURL=url.href+'?mizuki-network-probe=1';
        const control=await controlProbe(probeURL,lifecycle.signal);
        if(!control)throw failure('NETWORK_CONTROL','无法建立可达的网络正对照，已保持静态显示');
        if(!alive)return;
        const initialCSP=runtimeCSP().replace("connect-src 'none'",'connect-src '+ownOrigin);
        const cfg={token,probeURL,baseURL:root.location.href,methods:METHODS,events:EVENTS,runtimeCSP:runtimeCSP()};
        childDocument='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+attr(initialCSP)+'"><script>('+bootstrap.toString()+')('+js(cfg)+');<\/script></head><body></body></html>';
        root.addEventListener('message',receive);
        iframe=document.createElement('iframe');iframe.className='mizuki-script-sandbox';iframe.title=options.title||'角色脚本隔离界面';
        // Only this fixed, trusted loader is same-origin. Origin-restricting it
        // would force nested srcdoc children into its renderer in Chromium,
        // defeating independent Stop. All card/plugin code lives exclusively
        // in the loader's strictly opaque sandbox="allow-scripts" child.
        iframe.setAttribute('sandbox','allow-scripts allow-same-origin');iframe.setAttribute('referrerpolicy','no-referrer');
        iframe.style.cssText='display:block;width:100%;height:20px;max-height:1600px;border:0;';
        iframe.src=url.href+'#'+token;
        update('starting');(options.container||document.body).appendChild(iframe);
      } catch(e) {if(alive){log('warn',e.code?e.message:'无法启动脚本隔离环境',e.code||'START_FAILED');stop('blocked',e.code?e.message:'无法启动脚本隔离环境');}}
    })();
    return controller;
  }

  function controlProbe(probeURL, signal) {
    // An ordinary opaque iframe must reach the SAME trusted URL. The restricted
    // child must fail. Offline/network-blocked environments cannot false-pass.
    return new Promise(resolve=>{
      const token=randomToken(),frame=document.createElement('iframe');
      frame.sandbox='allow-scripts';frame.style.display='none';frame.referrerPolicy='no-referrer';
      let finished=false;
      const done=value=>{if(finished)return;finished=true;clearTimeout(timer);root.removeEventListener('message',receive);signal?.removeEventListener('abort',abort);frame.remove();resolve(value);};
      const receive=e=>{if(e.source===frame.contentWindow&&plain(e.data)&&e.data.token===token&&e.data.kind==='network-control')done(e.data.ok===true);};
      const abort=()=>done(false),timer=setTimeout(()=>done(false),4000);
      root.addEventListener('message',receive);signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted){done(false);return;}
      const origin=new URL(probeURL).origin;
      const code='fetch('+js(probeURL)+',{mode:"no-cors",credentials:"include",cache:"no-store"}).then(()=>parent.postMessage({kind:"network-control",token:'+js(token)+',ok:true},"*"),()=>parent.postMessage({kind:"network-control",token:'+js(token)+',ok:false},"*"))';
      frame.srcdoc='<!doctype html><meta http-equiv="Content-Security-Policy" content="'+attr("default-src 'none'; script-src 'unsafe-inline'; connect-src "+origin)+ '"><script>'+code+'<\/script>';
      document.body.appendChild(frame);
    });
  }
  function destroyAll(reason='已停止全部脚本'){for(const c of [...instances])c.destroy(reason);}
  function setDisabled(value){disabled=value===true;if(disabled)destroyAll('全局脚本开关已关闭');return disabled;}
  return Object.freeze({version:'0.26.0',apiVersion:1,create,destroyAll,setDisabled,isDisabled:()=>disabled,
    activeCount:()=>instances.size,LIMITS,EVENTS,METHODS,PERMISSION,normalizePermissions:permissions,normalizeDomains:domains,
    validateCall,responseValue,eventValue,headerIsDenyAll,runtimeCSP});
});
