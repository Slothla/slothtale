/* Mizuki script sandbox v0.28.0. No third-party code. See v026-sandbox-security.md.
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
/* Native, independently implemented v0.28 shared-realm data contract. No third-party code. */
function classifyMvuBundleUrlV028(value) {
  try {
    const u = new URL(String(value));
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return false;
    if (!['cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'testingcf.jsdelivr.net'].includes(u.hostname)) return false;
    return /^\/gh\/MagicalAstrogy\/MagVarUpdate@(?:[a-fA-F0-9]{7,40}|beta|master|main|v?\d+\.\d+(?:\.\d+)?)\/artifact\/bundle\.js$/.test(u.pathname);
  } catch (_) { return false; }
}
function installSharedCoreV028(api, helpers) {
  'use strict';
  const {root, error, rpc, log} = helpers;
  const events = Object.freeze({VARIABLE_INITIALIZED:'mag_variable_initialized', VARIABLE_UPDATE_STARTED:'mag_variable_update_started',
    COMMAND_PARSED:'mag_command_parsed', SINGLE_VARIABLE_UPDATED:'mag_variable_updated', VARIABLE_UPDATE_ENDED:'mag_variable_update_ended', BEFORE_MESSAGE_UPDATE:'mag_before_message_update'});
  const eventNames = new Set(Object.values(events)), registry = new Map(), waiting = new Map(), mutableListeners = new Map();
  let mirror = null, activeHook = null, nativeLogged = false;
  const forbidden = /^(?:__proto__|prototype|constructor)$/;
  function copy(value, maximum = 3145728) {
    let nodes=0,size=0;const seen=new Set();
    function walk(v,depth) {
      if(++nodes>12000||depth>20)throw error('PAYLOAD_LIMIT','数据层级或项数过多');
      if(v===null||typeof v==='boolean'){size+=8;return v;}
      if(typeof v==='number'&&Number.isFinite(v)){size+=24;return v;}
      if(typeof v==='string'){size+=v.length*2;if(size>maximum)throw error('PAYLOAD_LIMIT','数据过大');return v;}
      if(!v||typeof v!=='object'||seen.has(v)||(!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null))throw error('BAD_PAYLOAD','只接受有限 JSON 数据');
      seen.add(v);const out=Array.isArray(v)?[]:{};
      for(const k of Object.keys(v)){if(forbidden.test(k))throw error('FORBIDDEN_FIELD','禁止的变量字段');if(!Array.isArray(v))size+=k.length*2;out[k]=walk(v[k],depth+1);}seen.delete(v);return out;
    }
    const out=walk(value,0);if(size>maximum)throw error('PAYLOAD_LIMIT','数据过大');return out;
  }
  function seed(value) {
    if(!value||typeof value.epoch!=='string'||!Number.isSafeInteger(value.revision)||!Array.isArray(value.rows))throw error('BAD_MIRROR','宿主镜像无效');
    if(mirror&&value.epoch===mirror.epoch&&(value.revision<mirror.revision||value.viewEpoch<mirror.viewEpoch))throw error('STALE_MIRROR','忽略过期镜像');
    mirror=copy(value);return {epoch:mirror.epoch,revision:mirror.revision,viewEpoch:mirror.viewEpoch};
  }
  function requireMirror() {if(!mirror)throw error('MIRROR_NOT_READY','读取镜像尚未就绪');return mirror;}
  function indexOf(value, defaultFloor) {
    const m=requireMirror();let n=value;
    if(n===undefined||n==='latest')n=defaultFloor===undefined?m.lastFloor:defaultFloor;
    if(typeof n==='string'&&/^-?\d+$/.test(n.trim()))n=Number(n.trim());
    if(Number.isSafeInteger(n)&&n<0)n=m.total+n;
    if(!Number.isSafeInteger(n)||n<0||n>=m.total)throw error('MESSAGE_OUT_OF_RANGE','消息楼层超出当前对话范围');return n;
  }
  function rowAt(n) {
    const row=requireMirror().rows.find(x=>x.index===n);
    if(!row)throw error('MIRROR_MISS','这条消息不在同步镜像中，请用 getChatMessagesAsync 读取');return row;
  }
  function snapshot(n) {
    const row=rowAt(n),m=requireMirror();
    if(!Object.prototype.hasOwnProperty.call(m.snapshots||{},row.id))throw error('MIRROR_MISS','这条消息的变量快照不在同步镜像中，请用 getVariablesAsync 读取');
    return copy(m.snapshots[row.id]);
  }
  function getVariablesSync(option) {
    option=option===undefined?{type:'chat'}:option;
    if(typeof option==='string')option={type:option};
    if(!option||typeof option!=='object'||Array.isArray(option)||!['chat','global','message'].includes(option.type)||Object.keys(option).some(k=>!['type','message_id','messageId'].includes(k)))throw error('INVALID_SCOPE','仅支持 chat / global / message 变量');
    if(activeHook&&option.type!=='global')return copy(activeHook.variables);
    const m=requireMirror();
    if(option.type==='message'){
      const target=option.message_id??option.messageId;
      const floor=typeof target==='string'&&m.rows.some(x=>x.id===target)?m.rows.find(x=>x.id===target).index:indexOf(target);
      return snapshot(floor);
    }
    if(option.type==='chat'&&typeof m.scopes?.chatRef==='string'){
      if(!Object.prototype.hasOwnProperty.call(m.snapshots||{},m.scopes.chatRef))throw error('MIRROR_MISS','当前变量未进入镜像，请用 getVariablesAsync');
      return copy(m.snapshots[m.scopes.chatRef]);
    }
    if(!Object.prototype.hasOwnProperty.call(m.scopes||{},option.type))throw error('MIRROR_MISS','此变量表未进入同步镜像，请用 getVariablesAsync');
    return copy(m.scopes[option.type]);
  }
  function getChatMessagesSync(range, option={}) {
    const m=requireMirror();
    if(range&&typeof range.then==='function')return Promise.resolve(range).then(value=>getChatMessagesSync(value,option));
    if(!option||typeof option!=='object'||Array.isArray(option)||Object.keys(option).some(k=>!['role','hide_state','include_swipes'].includes(k)))throw error('UNSUPPORTED_MESSAGE_OPTION','不支持这个消息查询选项');
    if(option.include_swipes)throw error('UNSUPPORTED_SWIPES','没有历史 swipe 副本');
    const role=option.role||'all',hidden=option.hide_state||'all';
    if(!['all','user','assistant','system'].includes(role)||!['all','hidden','unhidden'].includes(hidden))throw error('INVALID_MESSAGE_FILTER','消息筛选无效');
    if(m.total===0)return [];
    let from,to;
    if(range===undefined){from=to=m.lastFloor;}
    else if(typeof range==='number')from=to=indexOf(range);
    else {
      const value=String(range).replace(/\{\{lastMessageId\}\}/g,String(m.lastFloor)).trim(),pair=value.match(/^(-?\d+)\s*-\s*(-?\d+)$/);
      if(pair){from=indexOf(pair[1]);to=indexOf(pair[2]);}else from=to=indexOf(value);
    }
    if(from>to||to-from>=200)throw error('MESSAGE_RANGE_LIMIT','一次最多读取 200 条递增楼层');
    const rows=[];
    for(let n=from;n<=to;n++){
      const row=rowAt(n);if(role!=='all'&&row.role!==role)continue;if(hidden!=='all'&&(hidden==='hidden')!==!!row.isHidden)continue;
      rows.push({message_id:n,name:row.name||row.displayName||'',role:row.role,is_hidden:!!row.isHidden,message:row.content||'',data:snapshot(n),extra:{}});
    }
    return rows;
  }
  const reserved = new Set(['Mizuki','TavernHelper','window','self','top','parent','document','location','globalThis','Mvu']);
  function globalName(name) {if(typeof name!=='string'||!name||name.length>200||forbidden.test(name))throw error('GLOBAL_NAME','共享对象名称无效');return name;}
  function initializeGlobal(name,value) {
    globalName(name);
    if(registry.has(name)){if(registry.get(name)===value)return value;throw error('GLOBAL_ALREADY_INITIALIZED','共享对象已登记；替换需要重启这张卡');}
    if(reserved.has(name)||Object.prototype.hasOwnProperty.call(root,name))throw error('GLOBAL_RESERVED','此共享名称已由运行环境占用');
    Object.defineProperty(root,name,{value,writable:false,configurable:false,enumerable:true});registry.set(name,value);
    for(const waiter of waiting.get(name)||[]){root.clearTimeout(waiter.timer);waiter.resolve(value);}waiting.delete(name);return value;
  }
  function waitGlobalInitialized(name,timeout=10000) {
    globalName(name);if(registry.has(name))return Promise.resolve(registry.get(name));
    if(!Number.isFinite(timeout)||timeout<1||timeout>60000)return Promise.reject(error('GLOBAL_TIMEOUT','等待时间须为 1–60000 ms'));
    return new Promise((resolve,reject)=>{const waiter={resolve,reject};waiter.timer=root.setTimeout(()=>{waiting.get(name)?.delete(waiter);reject(error('GLOBAL_TIMEOUT','等待共享对象超时：'+name));},timeout);if(!waiting.has(name))waiting.set(name,new Set());waiting.get(name).add(waiter);});
  }
  function onMutable(name,fn,hasListeners) {
    if(!eventNames.has(name)||typeof fn!=='function')throw error('UNKNOWN_EVENT','不支持的 MVU 事件');
    if(!mutableListeners.has(name))mutableListeners.set(name,new Set());const callback=helpers.captureCallback?helpers.captureCallback(fn):fn,entry={callback,hasListeners};mutableListeners.get(name).add(entry);const stop=()=>mutableListeners.get(name)?.delete(entry);if(helpers.trackCleanup)helpers.trackCleanup(stop);return stop;
  }
  function assignObject(target,next){for(const k of Object.keys(target))delete target[k];Object.assign(target,next);}
  function updateDraft(next) {
    if(!activeHook)throw error('NO_TRANSACTION','没有活动的变量事务');const clean=copy(next,262144);
    if(!clean||Array.isArray(clean)||typeof clean!=='object')throw error('BAD_PAYLOAD','变量必须是对象');
    assignObject(activeHook.variables,clean);
    if(activeHook.name===events.SINGLE_VARIABLE_UPDATED){assignObject(activeHook.args[0],copy(clean.stat_data||{}));activeHook.variables.stat_data=activeHook.args[0];}
    return copy(clean);
  }
  async function runMutable(name,args,variables,id) {
    if(activeHook)throw error('HOOK_REENTRANT','不允许嵌套变量事务');if(!eventNames.has(name)||!Array.isArray(args))throw error('UNKNOWN_EVENT','未知 MVU 事件');
    const entries=[...(mutableListeners.get(name)||[])].filter(item=>typeof item.hasListeners!=='function'||item.hasListeners());
    if(!entries.length)return {handled:false,args:copy(args,262144),variables:copy(variables||{},262144)};
    const data=copy(args,262144);let draft;
    if(name===events.BEFORE_MESSAGE_UPDATE)draft=data[0].variables;
    else if(name===events.SINGLE_VARIABLE_UPDATED){draft=copy(variables||getVariablesSync());draft.stat_data=data[0];}
    else draft=data[0];
    activeHook={name,args:data,variables:draft,id,cancelled:false};const ownHook=activeHook;
    try{
      for(const item of entries){if(ownHook.cancelled)throw error('ABORTED','变量事务已取消');await item.callback(...data);}
      if(ownHook.cancelled)throw error('ABORTED','变量事务已取消');
      return {handled:true,args:copy(data,262144),variables:copy(ownHook.variables,262144)};
    }finally{if(activeHook===ownHook)activeHook=null;}
  }
  function intercept(method,args) {
    if(!activeHook)return null;
    if(method==='getVariables')return {handled:true,value:Promise.resolve(getVariablesSync(args[0]))};
    if(method==='setVariables'){
      const scope=typeof args[0]==='string'?args[0]:args[0]?.type;
      if(scope==='global')throw error('HOOK_WRITE_DENIED','变量事务内不能写全局变量');
      return {handled:true,value:Promise.resolve(updateDraft(args[2]?.replace?args[1]:{...activeHook.variables,...args[1]}))};
    }
    if(!['getMessages','getMessage','getCurrentMessageId','getCharacter','getUserName','getChatId','substituteMacros','toast','setHeight'].includes(method))throw error('HOOK_REENTRANT','变量事务内不能生成、联网或修改聊天历史');
    return null;
  }
  const Mvu=Object.freeze({events,getMvuData:getVariablesSync,replaceMvuData:(data,option={type:'chat'})=>{
    const clean=copy(data,262144);
    if(activeHook)return Promise.resolve(updateDraft(clean));
    let scope=option.type||'chat';if(scope==='message'){const m=requireMirror(),row=rowAt(indexOf(option.message_id));if(row.index!==m.lastFloor)return Promise.reject(error('HISTORICAL_VARIABLE_WRITE','历史变量快照只读'));scope={type:'message',messageId:row.id};}
    return rpc('setVariables',[scope,clean,{replace:true,expectedRevision:requireMirror().revision}]);
  }});
  Object.defineProperty(root,'Mvu',{value:Mvu,writable:false,configurable:false,enumerable:true});registry.set('Mvu',Mvu);
  root.initializeGlobal=initializeGlobal;root.waitGlobalInitialized=waitGlobalInitialized;
  Object.assign(api,{getVariablesSync,getChatMessagesSync,getCurrentMessageIdSync:()=>requireMirror().activeFloor,
    getLastMessageIdSync:()=>requireMirror().lastFloor,mirrorRevision:()=>requireMirror().revision,initializeGlobal,waitGlobalInitialized,onMutable,
    refreshOneMessage:id=>rpc('refreshOneMessage',[rowAt(indexOf(id)).id]),createChatMessages:(rows,options)=>rpc('createChatMessages',[rows,options||{}])});
  function mvuStub(){if(!nativeLogged){nativeLogged=true;log('info','已使用 Mizuki 内置 MVU');}return '/* Mizuki native MVU already initialized. */';}
  return {seed,runMutable,intercept,mvuStub,hasHook:()=>!!activeHook,cancelHook:id=>{if(activeHook?.id===id)activeHook.cancelled=true;},
    binding:()=>mirror?{epoch:mirror.epoch,revision:mirror.revision,viewEpoch:mirror.viewEpoch,messageId:mirror.activeMessageId}:null,
    dispose:()=>{for(const waiters of waiting.values())for(const w of waiters){root.clearTimeout(w.timer);w.reject(error('DISPOSED','共享运行域已关闭'));}waiting.clear();mutableListeners.clear();}};
}

  const CHANNEL = 'mizuki-sandbox-v1';
  const LIMITS = Object.freeze({ rpcMs: 10000, pingMs: 5000, perSecond: 50, logs: 50, height: 1600,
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

  // This function is serialized into the opaque srcdoc. It contains only trusted
  // bootstrap code; untrusted HTML/plugins arrive after the host's safety gates.
  function bootstrap(cfg) {
    'use strict';
    const host = parent.parent, channel = 'mizuki-sandbox-v1', token = cfg.token;
    const nativeFetch = fetch.bind(window), pending = new Map(), listeners = new Map();
    const send = (kind, fields = {}) => host.postMessage({channel, token, kind, ...fields}, '*');
    const error = (code, message) => Object.assign(new Error(message || code), {code});
    let callId = 0, initialized = false, applying = false, snapshotTimer = 0, sharedCore = null, viewEpoch = 0, viewHead = [], currentViewOwner='';
    function rpc(method, args, signal) {
      const intercepted=sharedCore?.intercept(method,args);if(intercepted?.handled)return intercepted.value;
      return new Promise((resolve, reject) => {
        const id = String(++callId);
        const timer = setTimeout(() => { pending.delete(id); send('cancel', {id}); reject(error('TIMEOUT', '脚本接口调用超时')); }, 10000);
        const abort = () => { clearTimeout(timer); pending.delete(id); send('cancel', {id}); reject(error('ABORTED', '操作已取消')); };
        if (signal?.aborted) { abort(); return; }
        signal?.addEventListener('abort', abort, {once:true});
        pending.set(id, {resolve, reject, timer, signal, abort,owner,viewEpoch});
        send('call', {id, method, args, binding:sharedCore?.binding()||null});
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
      const callback=withOwnerCallback(fn);listeners.get(name).add(callback);
      return registerViewCleanup(()=>listeners.get(name)?.delete(callback));
    };
    const decode = s => Uint8Array.from(atob(s || ''), c => c.charCodeAt(0));
    async function fetchShim(input, init = {}) {
      const req = new Request(input instanceof Request ? input : new URL(String(input), cfg.baseURL).href, init);
      if(classifyMvuBundleUrlV028(req.url))return new Response(sharedCore.mvuStub(),{status:200,headers:{'content-type':'text/javascript'}});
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
    api.registerViewCleanup=fn=>registerViewCleanup(fn);api.captureCallback=fn=>withOwnerCallback(fn);
    sharedCore=installSharedCoreV028(api,{root:window,error,rpc,log,trackCleanup:fn=>registerViewCleanup(fn),captureCallback:fn=>withOwnerCallback(fn)});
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
    let executeError=null;
    addEventListener('error', e => {executeError=e.error||error('SCRIPT_ERROR',e.message);log('error',e.message);});
    let cspMvuLogged=false;addEventListener('securitypolicyviolation',e=>{if(classifyMvuBundleUrlV028(e.blockedURI)&&!cspMvuLogged){cspMvuLogged=true;log('info','MVU 动态模块由 CSP 阻止；已提供 Mizuki 内置 MVU');}});
    addEventListener('unhandledrejection', e => log('error', e.reason));
    for(const level of ['warn','error']) { const original=console[level].bind(console); console[level]=(...args)=>{original(...args);log(level,args.map(String).join(' '));}; }

    // Lifecycle tracking is a compatibility aid. Isolation remains the opaque document + CSP.
    let owner='host',viewWindowLoad=null,priorWindowLoad=null;const timerOwners=new Map(),eventRows=[],viewCleanups=new Map(),rafOwners=new Map();
    const nativeTimeout=window.setTimeout.bind(window),nativeInterval=window.setInterval.bind(window),nativeClearTimeout=window.clearTimeout.bind(window),nativeClearInterval=window.clearInterval.bind(window);
    const nativeAdd=EventTarget.prototype.addEventListener,nativeRemove=EventTarget.prototype.removeEventListener;
    const withOwner=(next,fn)=>{const prev=owner;owner=next;try{return fn();}finally{owner=prev;}};
    function withOwnerCallback(fn){const own=owner;return function(...args){return withOwner(own,()=>fn.apply(this,args));};}
    function registerViewCleanup(fn){if(typeof fn!=='function')throw error('BAD_CALLBACK','清理操作必须是函数');if(owner.startsWith('view:')){if(!viewCleanups.has(owner))viewCleanups.set(owner,[]);viewCleanups.get(owner).push(fn);}return fn;}
    const nativeRAF=window.requestAnimationFrame.bind(window),nativeCancelRAF=window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame=fn=>{const own=owner;let id;id=nativeRAF(time=>{rafOwners.delete(id);withOwner(own,()=>fn(time));});rafOwners.set(id,own);return id;};
    window.cancelAnimationFrame=id=>{rafOwners.delete(id);nativeCancelRAF(id);};
    for(const [name,native,repeat] of [['setTimeout',nativeTimeout,false],['setInterval',nativeInterval,true]])window[name]=(fn,delay,...args)=>{
      const own=owner;if(typeof fn!=='function')throw error('UNSUPPORTED','计时器只接受函数');
      let id;id=native(()=>{if(!repeat)timerOwners.delete(id);withOwner(own,()=>fn(...args));},delay);timerOwners.set(id,{owner:own,repeat});return id;
    };
    window.clearTimeout=id=>{timerOwners.delete(id);nativeClearTimeout(id);};window.clearInterval=id=>{timerOwners.delete(id);nativeClearInterval(id);};
    EventTarget.prototype.addEventListener=function(type,fn,opt){
      if(!fn)return nativeAdd.call(this,type,fn,opt);const capture=typeof opt==='boolean'?opt:!!opt?.capture;
      if(eventRows.some(r=>r.target===this&&r.type===type&&r.fn===fn&&r.capture===capture))return;
      const row={target:this,type,fn,capture,opt,owner};
      row.wrap=event=>{if(row.opt?.once){const i=eventRows.indexOf(row);if(i>=0)eventRows.splice(i,1);}return withOwner(row.owner,()=>typeof fn==='function'?fn.call(this,event):fn.handleEvent(event));};
      eventRows.push(row);return nativeAdd.call(this,type,row.wrap,opt);
    };
    EventTarget.prototype.removeEventListener=function(type,fn,opt){const capture=typeof opt==='boolean'?opt:!!opt?.capture;const row=eventRows.find(r=>r.target===this&&r.type===type&&r.fn===fn&&r.capture===capture);if(row){eventRows.splice(eventRows.indexOf(row),1);return nativeRemove.call(this,type,row.wrap,opt);}return nativeRemove.call(this,type,fn,opt);};
    function cleanupView(){
      if(!currentViewOwner)return;
      for(const [id,p] of [...pending])if(p.owner===currentViewOwner||p.viewEpoch===viewEpoch){clearTimeout(p.timer);pending.delete(id);p.signal?.removeEventListener('abort',p.abort);send('cancel',{id});p.reject(error('VIEW_CHANGED','交互界面已切换，旧操作已取消'));}
      for(const fn of viewCleanups.get(currentViewOwner)||[])try{fn();}catch(e){log('warn',e);}viewCleanups.delete(currentViewOwner);
      if(viewWindowLoad&&window.onload===viewWindowLoad)window.onload=priorWindowLoad;viewWindowLoad=null;priorWindowLoad=null;
      for(const [id,own] of rafOwners)if(own===currentViewOwner){nativeCancelRAF(id);rafOwners.delete(id);}
      for(const [id,t] of timerOwners)if(t.owner===currentViewOwner){(t.repeat?nativeClearInterval:nativeClearTimeout)(id);timerOwners.delete(id);}
      for(const row of [...eventRows])if(row.owner===currentViewOwner){nativeRemove.call(row.target,row.type,row.wrap,row.capture);eventRows.splice(eventRows.indexOf(row),1);}
      for(const node of viewHead)node.remove();viewHead=[];
      document.getElementById('mizuki-shared-view')?.remove();currentViewOwner='';
    }
    function fireViewReady(first){
      if(first){document.dispatchEvent(new Event('DOMContentLoaded',{bubbles:true}));window.dispatchEvent(new Event('load'));return;}
      if(viewWindowLoad&&window.onload===viewWindowLoad)withOwner(currentViewOwner,()=>viewWindowLoad.call(window,new Event('load')));
      for(const [target,type] of [[document,'DOMContentLoaded'],[window,'load']])for(const row of [...eventRows])if(row.owner===currentViewOwner&&row.target===target&&row.type===type){const ev=new Event(type);row.wrap(ev);if(row.opt?.once)nativeRemove.call(target,type,row.wrap,row.capture);}
    }
    const seenResources=new WeakMap();
    async function execute(code, name, type='') {
      const s=document.createElement('script');if(type==='module')s.type='module';
      s.textContent=String(code)+'\n//# sourceURL=mizuki-'+String(name || 'card').replace(/[^a-zA-Z0-9_.-]/g,'_')+'.js';
      if(type==='module'){await new Promise((resolve,reject)=>{const timer=nativeTimeout(()=>reject(error('MODULE_TIMEOUT','模块脚本加载超时')),10000);s.onload=()=>{nativeClearTimeout(timer);resolve();};s.onerror=()=>{nativeClearTimeout(timer);reject(error('MODULE_FAILED','模块脚本被阻止或执行失败'));};document.head.appendChild(s);});s.remove();return;}
      executeError=null;document.head.appendChild(s);s.remove();if(executeError)throw executeError;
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
      const copy=(cfg.shared?document.getElementById('mizuki-shared-view')||document.body:document.body).cloneNode(true);copy.querySelectorAll('script').forEach(n=>n.remove());
      send('snapshot',{html:copy.innerHTML.slice(0,262144)});
    }
    function changed() { clearTimeout(snapshotTimer); snapshotTimer=setTimeout(report,250); }
    async function mountView(html,{initial=false,epoch=0}={}) {
      cleanupView();currentViewOwner='view:'+epoch;viewEpoch=epoch;applying=true;priorWindowLoad=window.onload;
      const parsed=new DOMParser().parseFromString(html||'', 'text/html');
      const scripts=Array.from(parsed.querySelectorAll('script')).map(s=>({src:s.getAttribute('src'),code:s.textContent,type:s.getAttribute('type')}));
      parsed.querySelectorAll('script,base,meta').forEach(n=>n.remove());
      for(const n of Array.from(parsed.head.children)){const imported=document.importNode(n,true);document.head.appendChild(imported);viewHead.push(imported);}
      const view=document.createElement('main');view.id='mizuki-shared-view';view.append(...Array.from(parsed.body.childNodes,n=>document.importNode(n,true)));
      if(cfg.shared)document.body.appendChild(view);else document.body.replaceChildren(view);
      for(const s of scripts){
        if(s.type&&!['text/javascript','application/javascript','module'].includes(s.type))continue;
        if(s.src){try{const r=await fetchShim(s.src);if(r.ok){const code=await r.text();await withOwner(currentViewOwner,()=>execute(code,'external',s.type));}else log('warn','外链脚本请求失败');}catch(e){log('warn',e);}}
        else await withOwner(currentViewOwner,()=>execute(s.code,'inline',s.type));
      }
      if(window.onload!==priorWindowLoad)viewWindowLoad=window.onload;
      if(!initial)fireViewReady(false);applying=false;scanResources(view);report();
    }
    async function init(data) {
      if(initialized)return;
      initialized=true;applying=true;sharedCore.seed(data.mirror);
      const meta=document.createElement('meta');meta.httpEquiv='Content-Security-Policy';meta.content=cfg.runtimeCSP;document.head.prepend(meta);
      const style=document.createElement('style');style.textContent='html,body{margin:0;max-width:100%;overflow-wrap:anywhere}body{box-sizing:border-box;padding:8px}img{max-width:100%;height:auto}';document.head.appendChild(style);
      for(const p of data.plugins || [])await withOwner('plugin',()=>execute(p.code,p.id||p.name||'plugin'));
      const jq=window.jQuery;if(jq?.fn?.on){for(const key of ['on','one']){const old=jq.fn[key];jq.fn[key]=function(...args){const result=old.apply(this,args),collection=this,events=args[0],selector=typeof args[1]==='string'?args[1]:undefined,handler=args.at(-1);if(typeof events==='string'&&(typeof handler==='function'||handler===false))registerViewCleanup(()=>collection.off(events,selector,handler));else if(events&&typeof events==='object')for(const [event,fn] of Object.entries(events))registerViewCleanup(()=>collection.off(event,selector,fn));return result;};}}
      if(cfg.shared)for(const s of data.scripts||[])await withOwner('role',()=>execute(s.code,s.id||s.name||'card'));
      await mountView(data.html,{initial:true,epoch:data.mirror.viewEpoch||0});
      if(!cfg.shared)for(const s of data.scripts||[])await withOwner('role',()=>execute(s.code,s.id||s.name||'card'));
      try{fireViewReady(true);}catch(e){log('warn',e);}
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
      if(d.kind==='mirror'){try{const ack=sharedCore.seed(d.value);send('mirror-ack',{id:d.id,...ack});}catch(x){send('mirror-ack',{id:d.id,error:{code:x.code||'BAD_MIRROR',message:x.message}});}return;}
      if(d.kind==='view'){try{if(sharedCore.hasHook())throw error('HOOK_BUSY','变量事务尚未完成');sharedCore.seed(d.mirror);await mountView(d.html,{epoch:d.mirror.viewEpoch});send('view-ack',{id:d.id});}catch(x){log('error',x);send('view-ack',{id:d.id,error:{code:x.code||'VIEW_ERROR',message:x.message}});}return;}
      if(d.kind==='hook'){try{const result=await sharedCore.runMutable(d.name,d.args,d.variables,d.id);send('hook-result',{id:d.id,...result});}catch(x){send('hook-result',{id:d.id,error:{code:x.code||'HOOK_ERROR',message:x.message}});}return;}
      if(d.kind==='hook-cancel'){sharedCore.cancelHook(d.id);return;}
      if(d.kind==='response'){
        const p=pending.get(d.id);if(!p)return;pending.delete(d.id);clearTimeout(p.timer);p.signal?.removeEventListener('abort',p.abort);
        if(d.error)p.reject(error(d.error.code,d.error.message));else p.resolve(d.value);return;
      }
      if(d.kind==='event' && cfg.events.includes(d.name))for(const fn of listeners.get(d.name)||[])try{await fn(d.value)}catch(x){log('error',x)}
      if(d.kind==='snapshot')report();
    });
    (async()=>{
      if(document.readyState==='loading')await new Promise(r=>document.addEventListener('DOMContentLoaded',r,{once:true}));
      if(!cfg.probeURL){send('boot',{networkBlocked:false});return;}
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
    const work = new Map(), pushes = new Map(), lifecycle = new AbortController();let pushId=0, hookActive=false;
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
      for(const entry of pushes.values()){clearTimeout(entry.timer);entry.reject(failure('ABORTED','沙箱已关闭'));}pushes.clear();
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
    function ctx(signal,binding=null) { return {sandboxId,messageId:sourceMirror?.activeMessageId??options.messageId??null,signal,binding,permissions:{...p,domains:[...p.domains]}}; }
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
      if(permission==='generate'&&method!=='createChatMessages') {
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
        const binding=d.binding==null?null:jsonValue(d.binding,LIMITS.input);
        if(hookActive&&!['getMessages','getMessage','getCurrentMessageId','getVariables','getCharacter','getUserName','getChatId','substituteMacros','toast','setHeight'].includes(d.method))throw failure('HOOK_REENTRANT','变量事务期间禁止其他写入和联网');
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
        else value=await options.dispatch?.(d.method,args,ctx(abort.signal,binding));
        if(!work.has(d.id)||!alive||abort.signal.aborted)return;
        respond(d.id,noSecrets(responseValue(d.method,value)));
      } catch(e) { if(work.has(d.id)&&alive){log('warn',e.code?e.message:'脚本接口未完成',e.code||'DISPATCH_ERROR');respond(d.id,null,e.code?e:failure('FAILED','脚本接口未完成'));} }
      finally {if(work.get(d.id)===w){clearTimeout(w.timer);work.delete(d.id);}}
    }
    function initialize() {
      if(!alive)return;
      iframe.contentWindow.postMessage({channel:CHANNEL,token,kind:'isolation-complete'},'*');
      update('initializing');lastPong=performance.now();
      interval=setInterval(()=>{
        if(!alive)return;
        post('ping',{nonce:++nonce});
        if(performance.now()-lastPong>=LIMITS.pingMs&&state!=='unresponsive'){
          log('warn','脚本 5 秒未响应，可停止该脚本','UNRESPONSIVE');
          update('unresponsive','脚本无响应');
        }
      },1000);
      post('init',{html:sourceHTML,scripts:sourceScripts,plugins:sourcePlugins,mirror:sourceMirror});
    }
    function isolationUnavailable(message){
      if(options.trustFallback===true)initialize();
      else stop('blocked',message);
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
      const envelope={boot:['networkBlocked'],'cpu-done':[],pong:['nonce'],running:[],'init-error':[],call:['id','method','args','binding'],cancel:['id'],'mirror-ack':['id','epoch','revision','viewEpoch','error'],'view-ack':['id','error'],'hook-result':['id','args','variables','handled','error'],log:['level','message'],height:['height'],snapshot:['html']}[d.kind];
      if(!envelope||Object.keys(d).some(k=>!['channel','token','kind',...envelope].includes(k)))return;
      if(['mirror-ack','view-ack','hook-result'].includes(d.kind)){
        const item=pushes.get(d.id);if(!item||item.kind!==d.kind)return;
        pushes.delete(d.id);clearTimeout(item.timer);
        if(d.error)item.reject(failure(String(d.error.code||'FAILED').slice(0,80),String(d.error.message||'操作失败').slice(0,300)));
        else try{item.resolve(noSecrets(jsonValue(d,LIMITS.input,false)));}catch(x){item.reject(x);}return;
      }
      if(d.kind==='boot'&&state==='starting') {
        if(d.networkBlocked!==true){isolationUnavailable('浏览器未执行网络隔离策略，已保持静态显示');return;}
        update('probing');
        const probe=()=>new Promise(resolve=>{
          if(!alive){resolve();return;}
          const begin=performance.now();cpuTicks=[begin];loaderTicks=[begin];sentinelTicks=[begin];
          cpuTimer=setInterval(()=>cpuTicks.push(performance.now()),10);post('cpu-probe');
          setTimeout(()=>{
            clearInterval(cpuTimer);const end=performance.now();cpuTicks.push(end);loaderTicks.push(end);sentinelTicks.push(end);
            if(alive){
              const timely=ticks=>ticks.length>=15&&Math.max(...ticks.slice(1).map((t,i)=>t-ticks[i]))<=140;
              if(!cpuDone||!timely(cpuTicks))isolationUnavailable('当前浏览器无法隔离脚本 CPU，已保持静态显示');
              else if(!timely(loaderTicks)||!timely(sentinelTicks))isolationUnavailable('浏览器将多个沙箱放在同一 CPU 线程，无法保证单独停止，已保持静态显示');
              else {
                initialize();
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
    let sourceHTML='', sourceScripts=[], sourcePlugins=[], childDocument='',sourceMirror=null;
    function requestPush(kind,fields,reply,timeout=LIMITS.rpcMs){
      if(!alive||!['running','initializing'].includes(state))return Promise.reject(failure('NOT_RUNNING','运行域尚未就绪'));
      const id='h'+(++pushId);return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pushes.delete(id);if(kind==='hook')post('hook-cancel',{id});reject(failure('TIMEOUT','运行域响应超时'));},Math.max(1,Math.min(LIMITS.rpcMs,timeout)));pushes.set(id,{kind:reply,resolve,reject,timer});post(kind,{id,...fields});});
    }

    const controller={ready,get iframe(){return iframe;},getState:summary,getLogs:()=>logRows.map(x=>({...x})),getSnapshot:()=>lastSnapshot,guard,
      async updateMirror(value){sourceMirror=noSecrets(jsonValue(value,LIMITS.output,true));return requestPush('mirror',{value:sourceMirror},'mirror-ack');},
      async setView(html,mirror){sourceHTML=text(html,LIMITS.scripts);sourceMirror=noSecrets(jsonValue(mirror,LIMITS.output,true));return requestPush('view',{html:sourceHTML,mirror:sourceMirror},'view-ack');},
      async mutableEvent(name,args,{variables,timeout=LIMITS.rpcMs}={}){if(hookActive)throw failure('HOOK_REENTRANT','变量事务已在运行');hookActive=true;try{return await requestPush('hook',{name,args:noSecrets(jsonValue(args,LIMITS.input,false)),variables:variables===undefined?undefined:noSecrets(jsonValue(variables,LIMITS.input,false))},'hook-result',timeout);}finally{hookActive=false;}},
      destroy:(why='已停止')=>stop('destroyed',why),pause:(why='已暂停')=>stop('paused',why),
      setPermissions(next){p=permissions(next,ownOrigin);if(!p.run)stop('paused','脚本权限已关闭');return summary();},
      event(name,value={}){if(alive&&['running','initializing'].includes(state))post('event',{name,value:noSecrets(eventValue(name,value))});}};
    instances.add(controller);
    startupTimer=setTimeout(()=>{if(alive&&['checking','starting','probing'].includes(state))stop('blocked','浏览器安全检查超时，已保持静态显示');},LIMITS.rpcMs);
    (async()=>{
      try {
        if(disabled||!p.run){stop('blocked',disabled?'全局脚本开关已关闭':'尚未允许此卡运行脚本');return;}
        if(!['http:','https:'].includes(root.location.protocol)){stop('blocked','此环境不能提供网络隔离响应头，已保持静态显示');return;}
        const programs=validateProgramsV028(options);sourceHTML=programs.html;sourceScripts=programs.scripts;sourcePlugins=programs.plugins;
        sourceMirror=noSecrets(jsonValue(options.mirror||{epoch:token,revision:0,viewEpoch:0,total:0,lastFloor:-1,activeFloor:null,activeMessageId:null,rows:[],snapshots:{},scopes:{chat:{},global:{}}},LIMITS.output,true));
        const url=new URL(options.loaderURL||'sandbox-v026',root.location.href);
        if(url.origin!==ownOrigin||url.search||url.hash)throw failure('LOADER_URL','必须使用本站的可信隔离载入页');
        const response=await root.fetch(url.href,{credentials:'same-origin',redirect:'error',cache:'no-store',signal:lifecycle.signal});
        if(!response.ok)throw failure('NETWORK_HEADER','无法读取本站隔离载入页');
        const strict=headerIsDenyAll(response.headers.get('Connection-Allowlist'));
        if(!strict&&options.trustFallback!==true)throw failure('NETWORK_HEADER','部署未提供严格的网络隔离响应头');
        const loaderText=await response.text();
        if(!loaderText.includes('MIZUKI_SANDBOX_LOADER_V026'))throw failure('LOADER_ASSET','隔离载入页不是本版本可信资源');
        const checkURL=url.href+'?mizuki-network-probe=1';
        const control=strict&&await controlProbe(checkURL,lifecycle.signal);
        if(!control&&options.trustFallback!==true)throw failure('NETWORK_CONTROL','无法建立可达的网络正对照，已保持静态显示');
        if(!alive)return;
        const probeURL=control?checkURL:'';
        const initialCSP=control?runtimeCSP().replace("connect-src 'none'",'connect-src '+ownOrigin):runtimeCSP();
        const cfg={token,probeURL,baseURL:root.location.href,methods:METHODS,events:EVENTS,runtimeCSP:runtimeCSP(),shared:options.shared===true};
        childDocument='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+attr(initialCSP)+'"><script>'+classifyMvuBundleUrlV028.toString()+';'+installSharedCoreV028.toString()+';('+bootstrap.toString()+')('+js(cfg)+');<\/script></head><body></body></html>';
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

  function validateProgramsV028(options={}) {
    const codeText=code=>{if(typeof code!=='string')throw failure('BAD_ARGUMENT','脚本必须是文本');if(new TextEncoder().encode(code).byteLength>LIMITS.scripts)throw failure('CODE_LIMIT','单个脚本超过 4 MiB');return code;};
    const list=rows=>{if(!Array.isArray(rows)||rows.length>100)throw failure('CODE_LIMIT','脚本列表过大');return rows.map(s=>({id:String(s.id||''),name:String(s.name||''),code:codeText(s.code||'')}));};
    const html=codeText(options.html||''),scripts=list(options.scripts||[]),plugins=list(options.plugins||[]);
    if(new TextEncoder().encode(html).byteLength+[...scripts,...plugins].reduce((n,s)=>n+new TextEncoder().encode(s.code).byteLength,0)>LIMITS.totalCode)throw failure('CODE_LIMIT','脚本总大小超过 12 MiB');
    return {html,scripts,plugins};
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
  return Object.freeze({version:'0.28.0',apiVersion:1,create,destroyAll,setDisabled,isDisabled:()=>disabled,
    activeCount:()=>instances.size,LIMITS,EVENTS,METHODS,PERMISSION,normalizePermissions:permissions,normalizeDomains:domains,
    validateCall,responseValue,eventValue,headerIsDenyAll,runtimeCSP,classifyMvuBundleUrlV028,validateProgramsV028});
});

