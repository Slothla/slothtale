  const CHANNEL = 'mizuki-sandbox-v1';
  const LIMITS = Object.freeze({ rpcMs: 10000, pingMs: 5000, perSecond: 50, logs: 50, height: 8000,
    input: 262144, output: 3145728, snapshot: 262144, scripts: 4194304, totalCode: 12582912 });
  const EVENTS = Object.freeze(['message_sent', 'message_received', 'message_edited', 'message_deleted',
    'chat_changed', 'variables_changed', 'generation_started', 'generation_ended']);
  const METHODS = Object.freeze(['getMessages', 'getMessage', 'getCurrentMessageId', 'getVariables', 'getCharacter',
    'getUserName', 'getChatId', 'substituteMacros', 'setVariables', 'deleteVariable', 'setPanelHtml', 'setHeight',
    'toast', 'sendMessage', 'generate', 'continue', 'reroll', 'editMessage', 'deleteMessage', 'injectPrompt', 'removeInjection', 'runCommand', 'networkRequest', 'createChatMessages', 'refreshOneMessage']);
  const PERMISSION = Object.freeze({ sendMessage: 'generate', generate: 'generate', continue: 'generate', reroll: 'generate',
    editMessage: 'editHistory', deleteMessage: 'editHistory', createChatMessages: 'editHistory', injectPrompt: 'injectPrompt', networkRequest: 'network' });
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
    } else if (['getMessage', 'deleteMessage', 'refreshOneMessage'].includes(method)) { arity(1); id(a[0]); }
    else if (method === 'getVariables') { arity(0, 1); if (!a.length) a.push('chat'); scope(a[0]); }
    else if (method === 'setVariables') { arity(2,3); scope(a[0]); if (!plain(a[1])) throw failure('BAD_ARGUMENT', '变量补丁必须是对象');if(a[2]!==undefined){onlyKeys(a[2],['replace','expectedRevision']);if(typeof a[2].replace!=='boolean')throw failure('BAD_ARGUMENT','replace 必须为布尔值');if(a[2].expectedRevision!==undefined&&!Number.isSafeInteger(a[2].expectedRevision))throw failure('BAD_ARGUMENT','变量修订号无效');} }
    else if (method === 'deleteVariable') { arity(2); scope(a[0]); text(a[1], 1024); if (/(?:^|[.\["'])\s*(?:__proto__|constructor|prototype)(?:$|[.\]"'])/.test(a[1])) throw failure('FORBIDDEN_FIELD', '禁止的变量路径'); }
    else if (method === 'setHeight') { arity(1); if (!Number.isFinite(a[0])) throw failure('BAD_ARGUMENT', '高度无效'); a[0] = Math.max(20, Math.min(LIMITS.height, Math.round(a[0]))); }
    else if (method === 'editMessage') { arity(2); id(a[0]); text(a[1]); }
    else if (method === 'injectPrompt') {
      arity(1, 2); text(a[0]);
      if (a[1] !== undefined) { onlyKeys(a[1], ['position']); if (a[1].position !== undefined && !['start', 'end', 'before', 'after'].includes(a[1].position) && !Number.isSafeInteger(a[1].position)) throw failure('BAD_ARGUMENT', 'D 层位置无效'); }
    } else if (method === 'createChatMessages') {
      arity(1,2);if(!Array.isArray(a[0])||!a[0].length||a[0].length>20)throw failure('BAD_ARGUMENT','每次只可追加 1–20 条消息');
      for(const row of a[0]){onlyKeys(row,['role','message']);if(!['user','assistant'].includes(row.role))throw failure('BAD_ARGUMENT','只允许 user / assistant 消息');text(row.message,65536);if(!row.message.trim())throw failure('BAD_ARGUMENT','消息不能为空');}
      if(a[1]!==undefined){onlyKeys(a[1],['refresh']);if(a[1].refresh!==undefined&&a[1].refresh!=='affected')throw failure('BAD_ARGUMENT','只支持 refresh: affected');}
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
    const r = primitivePick(m, ['id', 'index', 'role', 'name', 'displayName', 'content', 'createdAt', 'isGreeting', 'isFirstMessage']); if (plain(m.variables)) r.variables = m.variables; return r;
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
    else if(method==='createChatMessages')v=Array.isArray(value)?value.filter(Number.isSafeInteger):[];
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

