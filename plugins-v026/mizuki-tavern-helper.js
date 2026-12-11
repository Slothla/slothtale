/* mizuki-plugin
{
  "id": "mizuki-tavern-helper",
  "name": "Mizuki 酒馆助手兼容层",
  "version": "0.28.1",
  "mizukiApi": 1,
  "description": "独立实现的同步读取镜像与异步写入兼容子集；原生 MVU、同卡共享对象仍受沙箱权限检查。",
  "license": "MIT",
  "provides": ["tavern-helper"],
  "requires": ["jquery", "lodash"]
}
*/
/* Copyright (c) 2026 Mizuki contributors. MIT; see LICENSE.txt.
 * Independent implementation from public API documentation. No TavernHelper
 * implementation code is included. This plugin receives no host privileges.
 */
(function (root, install) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = { install: install };
  else install(root, root.Mizuki);
})(typeof globalThis === 'object' ? globalThis : this, function install(root, Mizuki, testing) {
  'use strict';
  if (root.TavernHelper && root.TavernHelper.mizukiCompatibilityVersion === '0.28.0') return root.TavernHelper;
  const log = root.console || { warn: function () {}, error: function () {} };
  function failure(code, message) {
    const error = new Error('[mizuki-tavern-helper:' + code + '] ' + message);
    error.code = code;
    log.warn(error.message);
    return error;
  }
  if (!Mizuki || typeof Mizuki.getVariables !== 'function') throw failure('MIZUKI_REQUIRED', '需要 Mizuki 沙箱 API 1。');
  if (!root.jQuery || !root.jQuery.fn || typeof root.jQuery.fn.jquery !== 'string' || !root._ || typeof root._.toPath !== 'function') {
    throw failure('DEPENDENCY_REQUIRED', '请先启用独立的 jQuery 和 lodash 插件。');
  }
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  // Card front ends often read localStorage (UI toggles). The opaque sandbox has no storage and the
  // getter throws, so give the frame an in-memory Storage that is discarded with the frame.
  try { void root.localStorage; } catch (_) {
    const store = new Map();
    const memory = {
      get length() { return store.size; },
      key: i => Array.from(store.keys())[i] ?? null,
      getItem: k => store.has(String(k)) ? store.get(String(k)) : null,
      setItem: (k, v) => { store.set(String(k), String(v)); },
      removeItem: k => { store.delete(String(k)); },
      clear: () => store.clear()
    };
    try { Object.defineProperty(root, 'localStorage', { value: memory, configurable: true }); } catch (_) {}
  }
  const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
  let closed = false;
  let sequence = 0;
  let mutationTail = Promise.resolve();
  const listeners = new Map();
  const unsubscribers = [];
  const awaitingGenerations = new Map();
  const earlyGenerations = new Map();
  const activeGenerationIds = new Set();
  const injections = new Map();
  const setTimer = (root.setTimeout || setTimeout).bind(root);
  const clearTimer = (root.clearTimeout || clearTimeout).bind(root);
  const generationTimeoutMs = testing && testing.generationTimeoutMs || 120000;

  function text(value, label, maximum) {
    if (typeof value !== 'string' || value.length > (maximum || 100000)) throw failure('INVALID_ARGUMENT', label + ' 必须是长度受限的字符串。');
    return value;
  }
  function json(value) {
    let nodes = 0;
    function walk(item, depth) {
      if (++nodes > 50000 || depth > 40) throw failure('VARIABLE_LIMIT', 'JSON 数据过深或过大。');
      if (item === null || typeof item === 'boolean' || typeof item === 'string') return item;
      if (typeof item === 'number' && Number.isFinite(item)) return item;
      if (Array.isArray(item)) return item.map(v => walk(v, depth + 1));
      if (item && typeof item === 'object' && (Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null)) {
        const out = {};
        for (const key of Object.keys(item)) {
          if (forbidden.has(key)) throw failure('UNSAFE_KEY', '不允许原型相关的变量键。');
          out[key] = walk(item[key], depth + 1);
        }
        return out;
      }
      throw failure('NON_JSON_VALUE', '变量只支持 JSON 值；不支持函数、循环引用、特殊对象或非有限数值。');
    }
    return walk(value, 0);
  }
  function table(value) {
    const result = json(value);
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw failure('INVALID_VARIABLE_TABLE', '变量表必须是 JSON 对象。');
    return result;
  }
  function pathParts(path) {
    text(path, '变量路径', 1000);
    const parts = root._.toPath(path);
    if (!parts.length || parts.some(p => forbidden.has(String(p)) || String(p) === '')) throw failure('UNSAFE_PATH', '变量路径为空或含原型相关键。');
    return parts;
  }
  async function call(method) {
    if (closed) throw failure('DISPOSED', '此沙箱的兼容层已停止。');
    if (typeof Mizuki[method] !== 'function') throw failure('HOST_API_UNAVAILABLE', '宿主没有提供 Mizuki.' + method + '。');
    try { return await Mizuki[method].apply(Mizuki, Array.prototype.slice.call(arguments, 1)); }
    catch (error) {
      log.warn('[mizuki-tavern-helper:HOST_REJECTED] ' + method + ': ' + (error && error.message || String(error)));
      throw error;
    }
  }
  function unsupported(name, reason) {
    return function () { throw failure('UNSUPPORTED_API', name + ' 不受支持：' + reason); };
  }
  async function lastMessage() {
    const items = await call('getMessages', { last: 1 });
    if (!Array.isArray(items)) throw failure('HOST_RESPONSE', 'getMessages 必须返回数组。');
    return items.length ? checkedMessage(items[items.length - 1]) : null;
  }
  function checkedMessage(message) {
    if (!message || typeof message.id !== 'string' || !Number.isInteger(message.index) || message.index < 0) {
      throw failure('HOST_RESPONSE', '消息需要真实 id 和从 0 开始的安全 index。');
    }
    return message;
  }
  function integerId(value, last) {
    if (value === 'latest' || value === undefined) value = last;
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) value = Number(value.trim());
    if (!Number.isInteger(value)) throw failure('INVALID_MESSAGE_ID', '消息楼层必须是整数或 latest。');
    if (value < 0) value = last + 1 + value;
    if (value < 0 || value > last) throw failure('MESSAGE_OUT_OF_RANGE', '消息楼层超出当前对话范围。');
    return value;
  }
  async function messageAt(value, latest) {
    latest = latest === undefined ? await lastMessage() : latest;
    if (!latest) throw failure('MESSAGE_OUT_OF_RANGE', '当前对话没有消息。');
    const index = integerId(value, latest.index);
    if (index === latest.index) return latest;
    const messages = await call('getMessages', { from: index, to: index });
    const found = Array.isArray(messages) && messages.find(m => m.index === index);
    if (!found) throw failure('MESSAGE_OUT_OF_RANGE', '这条消息已不存在。');
    return checkedMessage(found);
  }
  async function scopeOf(option, writing) {
    option = option === undefined ? { type: 'chat' } : option;
    if (!option || typeof option !== 'object' || Array.isArray(option)) throw failure('INVALID_SCOPE', '需要变量类型选项。');
    const type = option.type;
    if (!['chat', 'global', 'message'].includes(type)) throw failure('UNSUPPORTED_SCOPE', '仅支持 chat、global、message 变量；不提供角色、预设、脚本或扩展存储。');
    const allowed = type === 'message' ? ['type', 'message_id'] : ['type'];
    if (Object.keys(option).some(k => !allowed.includes(k))) throw failure('UNSUPPORTED_SCOPE_OPTION', '变量选项包含不支持的字段。');
    if (type === 'global') return { write: 'global', read: 'global' };
    if (type === 'chat' && !writing) return { read: 'chat' };
    const latest = await lastMessage();
    if (type === 'chat') return { write: 'chat', read: latest ? { type: 'message', messageId: latest.id } : 'chat' };
    const message = await messageAt(option.message_id, latest);
    if (writing && message.id !== latest.id) throw failure('HISTORICAL_VARIABLE_WRITE', '变量写入只能落在当前最后一条消息；历史快照只读。');
    const scope = { type: 'message', messageId: message.id };
    return { read: scope, write: scope };
  }
  async function getVariables(option) {
    const scope = await scopeOf(option, false);
    return table(await call('getVariables', scope.read));
  }
  function mutate(option, operation) {
    const result = mutationTail.then(async () => {
      const scope = await scopeOf(option, true);
      if(typeof Mizuki.mirrorRevision==='function')scope.revision=Mizuki.mirrorRevision();
      return operation(scope);
    });
    mutationTail = result.catch(function () {});
    return result;
  }
  function writeOptions(scope){const opts={replace:true};if(Number.isSafeInteger(scope.revision))opts.expectedRevision=scope.revision;return opts;}
  function replaceVariables(value, option) {
    const next = table(value);
    return mutate(option, async scope => {
      await call('setVariables', scope.write, next, writeOptions(scope));
      return table(next);
    });
  }
  function updateVariablesWith(updater, option) {
    if (typeof updater !== 'function') return Promise.reject(failure('INVALID_UPDATER', 'updater 必须是本沙箱内的函数。'));
    return mutate(option, async scope => {
      const current = table(await call('getVariables', scope.read));
      const updated = await updater(current);
      const next = table(updated === undefined ? current : updated);
      await call('setVariables', scope.write, next, writeOptions(scope));
      return table(next);
    });
  }
  function mergeTables(target, addition, onlyMissing) {
    for (const key of Object.keys(addition)) {
      const incoming = addition[key];
      if (own(target, key) && onlyMissing) {
        if (isRecord(target[key]) && isRecord(incoming)) mergeTables(target[key], incoming, true);
        continue;
      }
      if (isRecord(target[key]) && isRecord(incoming)) mergeTables(target[key], incoming, onlyMissing);
      else target[key] = json(incoming);
    }
    return target;
  }
  function isRecord(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
  function insertOrAssignVariables(value, option) {
    const addition = table(value);
    return updateVariablesWith(current => mergeTables(current, addition, false), option);
  }
  function insertVariables(value, option) {
    const addition = table(value);
    return updateVariablesWith(current => mergeTables(current, addition, true), option);
  }
  function deleteVariable(path, option) {
    const parts = pathParts(path);
    return mutate(option, async scope => {
      const current = table(await call('getVariables', scope.read));
      const existed = root._.has(current, parts);
      if (existed) {
        if(Number.isSafeInteger(scope.revision)&&Mizuki.mirrorRevision()!==scope.revision)throw failure('REVISION_CONFLICT','变量已变化，请重新读取。');
        await call('deleteVariable', scope.write, path);
        root._.unset(current, parts);
      }
      return { variables: current, delete_occurred: existed };
    });
  }
  async function getAllVariables() {
    const global = await getVariables({ type: 'global' });
    const chat = await getVariables({ type: 'chat' });
    return mergeTables(global, chat, false);
  }

  async function getLastMessageId() { const item = await lastMessage(); return item ? item.index : -1; }
  async function getCurrentMessageId() {
    const id = await call('getCurrentMessageId');
    if (id === null || id === undefined || id === '') throw failure('NOT_MESSAGE_FRONTEND', 'getCurrentMessageId 仅在消息内前端可用。');
    const message = await call('getMessage', id);
    return checkedMessage(message).index;
  }
  async function getChatMessages(range, options) {
    // getCurrentMessageId() is async here; cards written for SillyTavern pass its result straight in.
    if (range && typeof range.then === 'function') range = await range;
    range = range === undefined ? -1 : range;
    options = options || {};
    if (Object.keys(options).some(k => !['role', 'hide_state', 'include_swipes'].includes(k)) || options.include_swipes) {
      throw failure('UNSUPPORTED_MESSAGE_OPTION', '只能读取当前正文；不提供 swipes 或其他内部消息字段。');
    }
    const role = options.role || 'all';
    const hide = options.hide_state || 'all';
    if (!['all', 'system', 'assistant', 'user'].includes(role) || !['all', 'hidden', 'unhidden'].includes(hide)) throw failure('INVALID_MESSAGE_OPTION', '不支持的 role 或 hide_state。');
    const latest = await lastMessage();
    if (!latest) return [];
    let from, to;
    if (typeof range === 'number') from = to = integerId(range, latest.index);
    else {
      const value = text(range, '消息范围', 200).replace(/\{\{lastMessageId\}\}/g, String(latest.index)).trim();
      const pair = value.match(/^(-?\d+)\s*-\s*(-?\d+)$/);
      if (pair) { from = integerId(pair[1], latest.index); to = integerId(pair[2], latest.index); }
      else from = to = integerId(value, latest.index);
    }
    if (from > to) throw failure('INVALID_MESSAGE_RANGE', '消息范围必须按楼层递增。');
    if (to - from + 1 > 200) throw failure('MESSAGE_RANGE_LIMIT', '一次最多读取 200 条；请分段读取。');
    const messages = await call('getMessages', { from: from, to: to });
    if (!Array.isArray(messages) || messages.length > 200) throw failure('HOST_RESPONSE', '消息响应超过范围。');
    return messages.map(checkedMessage).filter(m => m.index >= from && m.index <= to)
      .filter(m => role === 'all' || m.role === role)
      .filter(m => hide === 'all' || (hide === 'hidden') === !!m.isHidden)
      .sort((a, b) => a.index - b.index).map(m => ({
        message_id: m.index, name: String(m.name || m.displayName || ''), role: m.role,
        is_hidden: !!m.isHidden, message: String(m.content || ''), data: isRecord(m.variables) ? m.variables : {}, extra: {}
      }));
  }
  async function setChatMessages(updates, options) {
    if (!Array.isArray(updates) || updates.length > 200) throw failure('INVALID_MESSAGE_UPDATES', '需要不超过 200 条的修改列表。');
    if (options && Object.keys(options).some(k => k !== 'refresh')) throw failure('UNSUPPORTED_MESSAGE_OPTION', '不支持该消息修改选项。');
    if (options && options.refresh !== undefined && options.refresh !== 'affected') throw failure('UNSUPPORTED_REFRESH', '宿主始终刷新受影响的消息。');
    for (const update of updates) {
      if (!update || Object.keys(update).some(k => !['message_id', 'message'].includes(k)) || !own(update, 'message_id')) throw failure('UNSUPPORTED_MESSAGE_UPDATE', '只支持 message_id + message 正文修改。');
      text(update.message, '消息正文');
    }
    const latest = await lastMessage();
    const resolved = [];
    for (const update of updates) resolved.push({ id: (await messageAt(update.message_id, latest)).id, content: update.message });
    for (const update of resolved) await call('editMessage', update.id, update.content);
  }
  async function deleteChatMessages(ids) {
    if (!Array.isArray(ids) || ids.length > 200) throw failure('INVALID_MESSAGE_IDS', '需要不超过 200 个楼层号的数组。');
    const latest = await lastMessage();
    const resolved = new Map();
    for (const id of ids) { const message = await messageAt(id, latest); resolved.set(message.id, message); }
    for (const message of [...resolved.values()].sort((a, b) => b.index - a.index)) await call('deleteMessage', message.id);
  }

  const tavern_events = Object.freeze({
    MESSAGE_SENT: 'message_sent', MESSAGE_RECEIVED: 'message_received', MESSAGE_EDITED: 'message_edited',
    MESSAGE_UPDATED: 'message_updated', MESSAGE_DELETED: 'message_deleted', CHAT_CHANGED: 'chat_id_changed',
    GENERATION_STARTED: 'generation_started', GENERATION_ENDED: 'generation_ended'
  });
  const iframe_events = Object.freeze({ GENERATION_REQUESTED: 'js_generation_requested', GENERATION_STARTED: 'js_generation_started', GENERATION_ENDED: 'js_generation_ended' });
  const mizuki_events = Object.freeze({ VARIABLES_CHANGED: 'mizuki_variables_changed' });
  const nativeMvuEvents=root.Mvu?.events||{};
  const systemEvents = new Set([...Object.values(tavern_events), ...Object.values(iframe_events), ...Object.values(mizuki_events), ...Object.values(nativeMvuEvents)]);
  function eventName(name) { if (!text(name, '事件名', 200)) throw failure('INVALID_EVENT', '事件名不能为空。'); return name; }
  function eventOn(name, listener) {
    eventName(name);
    if (typeof listener !== 'function') throw failure('INVALID_LISTENER', '事件监听器必须是函数。');
    if (!listeners.has(name)) listeners.set(name, []);
    const list = listeners.get(name);
    if (!list.some(item => item.fn === listener)){list.push({fn:listener,run:typeof Mizuki.captureCallback==='function'?Mizuki.captureCallback(listener):listener,once:false});if(typeof Mizuki.registerViewCleanup==='function')Mizuki.registerViewCleanup(()=>eventRemoveListener(name,listener));}
    return { stop: () => eventRemoveListener(name, listener) };
  }
  function eventOnce(name, listener) {
    const result = eventOn(name, listener);
    listeners.get(name).find(item => item.fn === listener).once = true;
    return result;
  }
  function eventRemoveListener(name, listener) {
    const list = listeners.get(name);
    if (!list) return;
    listeners.set(name, list.filter(item => item.fn !== listener));
  }
  function eventMakeFirst(name, listener) {
    eventRemoveListener(name, listener); eventOn(name, listener);
    const list = listeners.get(name); list.unshift(list.pop());
    return { stop: () => eventRemoveListener(name, listener) };
  }
  function eventMakeLast(name, listener) {
    eventRemoveListener(name, listener); return eventOn(name, listener);
  }
  function eventClearEvent(name) { listeners.delete(eventName(name)); }
  function eventClearListener(listener) { for (const name of listeners.keys()) eventRemoveListener(name, listener); }
  function eventClearAll() { listeners.clear(); }
  async function dispatch(name, args, strict=false) {
    for (const item of [...(listeners.get(name) || [])]) {
      if (!(listeners.get(name) || []).includes(item)) continue;
      if (item.once) eventRemoveListener(name, item.fn);
      try { await (item.run||item.fn).apply(undefined, args); }
      catch (error) { log.error('[mizuki-tavern-helper:LISTENER_ERROR] ' + (error && error.message || String(error))); if(strict)throw error; }
    }
  }
  function localEmit(name, args) {
    eventName(name);
    if (systemEvents.has(name)) return Promise.reject(failure('SYSTEM_EVENT_READONLY', '不能伪造宿主或生成事件。'));
    return dispatch(name, args);
  }
  function eventEmit(name) { return localEmit(name, Array.prototype.slice.call(arguments, 1)); }
  function eventEmitAndWait(name) { return localEmit(name, Array.prototype.slice.call(arguments, 1)); }
  function rememberGeneration(payload) {
    if (!payload || typeof payload.requestId !== 'string') return;
    const waiter = awaitingGenerations.get(payload.requestId);
    if (waiter) { awaitingGenerations.delete(payload.requestId); waiter.resolve(payload); }
    else {
      earlyGenerations.set(payload.requestId, payload);
      if (earlyGenerations.size > 32) earlyGenerations.delete(earlyGenerations.keys().next().value);
    }
  }
  async function bridgeEvent(name, payload) {
    payload = payload || {};
    if (name === 'generation_ended') rememberGeneration(payload);
    if (name === 'variables_changed') return dispatch(mizuki_events.VARIABLES_CHANGED, [payload]);
    if (name === 'chat_changed') return dispatch(tavern_events.CHAT_CHANGED, [String(payload.chatId || payload.id || '')]);
    if (name === 'generation_started') return dispatch(tavern_events.GENERATION_STARTED, [String(payload.type || 'normal'), {}, false]);
    let index = payload.index;
    if (!Number.isInteger(index) && payload.messageId) {
      try { index = checkedMessage(await call('getMessage', payload.messageId)).index; } catch (_) { index = -1; }
    }
    if (!Number.isInteger(index)) index = -1;
    if (name === 'message_received') return dispatch(name, [index, String(payload.type || 'normal')]);
    if (name === 'message_edited') { await dispatch(name, [index]); return dispatch('message_updated', [index]); }
    return dispatch(name, [index]);
  }
  if(typeof Mizuki.onMutable==='function')for(const name of Object.values(nativeMvuEvents))unsubscribers.push(Mizuki.onMutable(name,(...args)=>dispatch(name,args,true),()=>!!listeners.get(name)?.length));
  const ready = Promise.all(['message_sent', 'message_received', 'message_edited', 'message_deleted', 'chat_changed', 'variables_changed', 'generation_started', 'generation_ended'].map(async name => {
    const unsubscribe = await call('on', name, payload => {
      if (!closed) bridgeEvent(name, payload).catch(error => log.error(error.message || String(error)));
    });
    if (typeof unsubscribe === 'function') unsubscribers.push(unsubscribe);
    else if (unsubscribe && typeof unsubscribe.stop === 'function') unsubscribers.push(() => unsubscribe.stop());
  }));
  // Observe installation failures even if a card never starts a generation.
  ready.catch(error => log.error('[mizuki-tavern-helper:EVENT_BRIDGE] ' + (error.message || String(error))));

  async function uninjectPrompts(ids) {
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw failure('INVALID_INJECTION_IDS', '提示词 id 必须为字符串数组。');
    for (const id of ids) {
      const receipt = injections.get(id);
      if (!receipt) continue;
      await call('removeInjection', receipt);
      injections.delete(id);
    }
  }
  function validatePrompts(prompts, once) {
    if (once !== true) throw failure('PERSISTENT_INJECTION_UNSUPPORTED', '只支持下一次请求的注入；请明确传入 { once: true }。');
    if (!Array.isArray(prompts) || prompts.length > 20) throw failure('INVALID_INJECTIONS', '需要不超过 20 条的提示词数组。');
    const seen = new Set();
    return prompts.map(prompt => {
      if (!prompt || typeof prompt !== 'object' || Object.keys(prompt).some(k => !['id', 'content', 'position', 'depth', 'role', 'filter', 'should_scan'].includes(k))) throw failure('UNSUPPORTED_INJECTION', '提示词包含不支持的字段。');
      const id = text(prompt.id, '提示词 id', 200);
      if (!id || seen.has(id) || injections.has(id)) throw failure('DUPLICATE_INJECTION_ID', '提示词 id 为空、重复或仍有待消费内容。');
      seen.add(id);
      text(prompt.content, '提示词正文', 64000);
      if (prompt.position !== undefined && prompt.position !== 'in_chat') throw failure('UNSUPPORTED_INJECTION_POSITION', '只支持 in_chat 的 D 层映射。');
      if (prompt.role !== undefined && prompt.role !== 'system') throw failure('UNSUPPORTED_INJECTION_ROLE', 'D 层注入不支持伪造 user 或 assistant 历史消息。');
      if (prompt.should_scan) throw failure('UNSUPPORTED_INJECTION_SCAN', '注入文本不参与世界书扫描。');
      const depth = prompt.depth === undefined ? 0 : prompt.depth;
      if (!Number.isInteger(depth) || depth < 0 || depth > 100) throw failure('INVALID_INJECTION_DEPTH', 'depth 必须为 0–100 的整数，只决定 D 层先后。');
      if (prompt.filter !== undefined && typeof prompt.filter !== 'function') throw failure('INVALID_INJECTION_FILTER', 'filter 必须是当前沙箱中的函数。');
      return { id: id, content: prompt.content, position: -depth, filter: prompt.filter };
    });
  }
  async function injectPrompts(prompts, options) {
    if (options && Object.keys(options).some(k => k !== 'once')) throw failure('UNSUPPORTED_INJECTION_OPTION', '不支持该注入选项。');
    const validated = validatePrompts(prompts, options && options.once);
    const selected = [];
    for (const prompt of validated) if (!prompt.filter || await prompt.filter()) selected.push(prompt);
    const created = [];
    try {
      for (const prompt of selected) {
        const receipt = await call('injectPrompt', prompt.content, { position: prompt.position });
        if (!receipt || typeof receipt.id !== 'string' || !receipt.id) throw failure('HOST_RESPONSE', '注入操作没有返回可撤销的 id。');
        injections.set(prompt.id, receipt.id); created.push(prompt.id);
      }
    } catch (error) {
      try { await uninjectPrompts(created); } catch (cleanup) { log.error('[mizuki-tavern-helper:INJECTION_CLEANUP] ' + cleanup.message); }
      throw error;
    }
    return { uninject: () => uninjectPrompts(created) };
  }
  function validateGenerate(config) {
    config = config === undefined ? {} : config;
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw failure('INVALID_GENERATE', 'generate 需要配置对象。');
    const allowed = ['user_input', 'generation_id', 'should_stream', 'should_silence', 'should_return_reasoning', 'injects'];
    if (Object.keys(config).some(k => !allowed.includes(k))) throw failure('UNSUPPORTED_GENERATE_OPTION', '不提供自定义 API、密钥、预设、历史或模型请求覆盖。');
    if (config.should_stream || config.should_return_reasoning || config.should_silence) throw failure('UNSUPPORTED_GENERATE_MODE', '仅支持当前对话的可见完整回复；不提供流式 token、思考过程或后台静默生成。');
    if (config.user_input !== undefined) text(config.user_input, 'user_input');
    if (config.generation_id !== undefined) text(config.generation_id, 'generation_id', 200);
    return config;
  }
  function waitGeneration(requestId) {
    if (earlyGenerations.has(requestId)) { const result = earlyGenerations.get(requestId); earlyGenerations.delete(requestId); return Promise.resolve(result); }
    return new Promise((resolve, reject) => {
      const timer = setTimer(() => {
        awaitingGenerations.delete(requestId);
        reject(failure('GENERATION_WAIT_TIMEOUT', '等待生成超过 120 秒；这不表示宿主已取消生成，请在聊天页确认状态。'));
      }, generationTimeoutMs);
      awaitingGenerations.set(requestId, { resolve: value => { clearTimer(timer); resolve(value); }, reject: error => { clearTimer(timer); reject(error); } });
    });
  }
  async function generate(config) {
    config = validateGenerate(config);
    const generationId = config.generation_id || 'mizuki-generation-' + (++sequence);
    if (activeGenerationIds.has(generationId)) throw failure('DUPLICATE_GENERATION_ID', '该 generation_id 仍在生成中。');
    const prompts = config.injects === undefined ? [] : config.injects;
    if (!Array.isArray(prompts)) throw failure('INVALID_INJECTIONS', 'injects 必须是数组。');
    const withIds = prompts.map((prompt, index) => Object.assign({}, prompt, { id: generationId + '-prompt-' + index }));
    validatePrompts(withIds, true);
    activeGenerationIds.add(generationId);
    let injection;
    try {
      await ready;
      if (withIds.length) injection = await injectPrompts(withIds, { once: true });
      await dispatch(iframe_events.GENERATION_REQUESTED, [generationId, 'generate', { user_input: config.user_input }]);
      const ack = config.user_input === undefined ? await call('generate') : await call('sendMessage', config.user_input);
      if (!ack || ack.started !== true || typeof ack.requestId !== 'string') throw failure('HOST_RESPONSE', '生成操作必须返回 started 和 requestId。');
      await dispatch(iframe_events.GENERATION_STARTED, [generationId]);
      const ended = await waitGeneration(ack.requestId);
      if (['error', 'failed', 'failure', 'cancelled', 'canceled', 'aborted'].includes(String(ended.status).toLowerCase()) || !ended.messageId) throw failure('GENERATION_FAILED', '宿主生成未成功完成；请查看聊天页错误记录。');
      const message = checkedMessage(await call('getMessage', ended.messageId));
      const result = String(message.content || '');
      await dispatch(iframe_events.GENERATION_ENDED, [result, generationId]);
      return result;
    } finally {
      activeGenerationIds.delete(generationId);
      if (injection) {
        try { await injection.uninject(); } catch (error) { log.error('[mizuki-tavern-helper:INJECTION_CLEANUP] ' + error.message); }
      }
    }
  }
  async function triggerSlash(command) {
    text(command, '斜杠命令', 20000);
    if (!command.trim().startsWith('/')) throw failure('COMMAND_REQUIRED', 'triggerSlash 只接受斜杠命令。');
    const result = await call('runCommand', command);
    if (typeof result === 'string') return result;
    if (result && typeof result.pipe === 'string') return result.pipe;
    if (result && typeof result.result === 'string') return result.result;
    return '';
  }
  async function substitudeMacros(value) { return call('substituteMacros', text(value, '宏文本')); }
  const toastr = {};
  for (const level of ['info', 'success', 'warning', 'error']) toastr[level] = async function (message, title) {
    const prefix = '\u001ftoast:' + level + '\u001f';
    const notice = (title ? text(title, '提示标题', 300) + '：' : '') + text(message, '提示', 4000);
    return call('toast', prefix + notice.slice(0, 1000 - prefix.length));
  };
  toastr.clear = unsupported('toastr.clear', '宿主不提供全局提示清除');
  toastr.remove = unsupported('toastr.remove', '宿主不提供全局提示清除');
  Object.freeze(toastr);
  function errorCatched(fn) {
    if (typeof fn !== 'function') throw failure('INVALID_CALLBACK', '需要函数。');
    return async function () {
      try { return await fn.apply(this, arguments); }
      catch (error) { await toastr.error(String(error && error.message || error)); throw error; }
    };
  }
  async function getCharacter(name) {
    if (name !== undefined && name !== 'current') throw failure('OTHER_CHARACTER_DENIED', '只能读取当前角色的公开字段。');
    return call('getCharacter');
  }
  function dispose() {
    if (closed) return;
    for (const unsubscribe of unsubscribers.splice(0)) {
      try { unsubscribe(); } catch (_) {}
    }
    for (const waiter of awaitingGenerations.values()) waiter.reject(failure('DISPOSED', '沙箱已关闭。'));
    awaitingGenerations.clear(); earlyGenerations.clear(); listeners.clear();
    // The host removes this sandbox's pending injections when it is destroyed.
    injections.clear(); closed = true;
  }
  let currentFallbackLogged=false;
  function syncCurrentMessageId(){
    if(typeof Mizuki.getCurrentMessageIdSync!=='function')return getCurrentMessageId();
    const value=Mizuki.getCurrentMessageIdSync();if(Number.isSafeInteger(value)&&value>=0)return value;
    if(!currentFallbackLogged){currentFallbackLogged=true;log.warn('[mizuki-tavern-helper:ASYNC_FALLBACK] 当前环境没有绑定消息楼层，请用 getCurrentMessageIdAsync。');}return getCurrentMessageId();
  }
  const api = {
    mizukiCompatibilityVersion: '0.28.0', ready: ready,
    getVariables: typeof Mizuki.getVariablesSync==='function'?(option)=>Mizuki.getVariablesSync(option):getVariables, getVariablesAsync:getVariables, replaceVariables: replaceVariables, updateVariablesWith: updateVariablesWith,
    insertVariables: insertVariables, insertOrAssignVariables: insertOrAssignVariables,
    deleteVariable: deleteVariable, getAllVariables: getAllVariables,
    getChatMessages: typeof Mizuki.getChatMessagesSync==='function'?(range,option)=>Mizuki.getChatMessagesSync(range,option):getChatMessages, getChatMessagesAsync:getChatMessages,
    getCurrentMessageId:syncCurrentMessageId,getCurrentMessageIdAsync:getCurrentMessageId,getLastMessageId:typeof Mizuki.getLastMessageIdSync==='function'?()=>Mizuki.getLastMessageIdSync():getLastMessageId,getLastMessageIdAsync:getLastMessageId,
    initializeGlobal:typeof Mizuki.initializeGlobal==='function'?(...args)=>Mizuki.initializeGlobal(...args):unsupported('initializeGlobal','需要 v0.28 原生共享运行环境'),
    waitGlobalInitialized:typeof Mizuki.waitGlobalInitialized==='function'?(...args)=>Mizuki.waitGlobalInitialized(...args):unsupported('waitGlobalInitialized','需要 v0.28 原生共享运行环境'),
    refreshOneMessage:typeof Mizuki.refreshOneMessage==='function'?id=>Mizuki.refreshOneMessage(id):unsupported('refreshOneMessage','宿主未提供显示刷新接口'),
    setChatMessages: setChatMessages, deleteChatMessages: deleteChatMessages,
    getCharacter: getCharacter, substitudeMacros: substitudeMacros, substituteMacros: substitudeMacros,
    eventOn: eventOn, eventOnce: eventOnce, eventMakeFirst: eventMakeFirst, eventMakeLast: eventMakeLast,
    eventRemoveListener: eventRemoveListener, eventClearEvent: eventClearEvent, eventClearListener: eventClearListener,
    eventClearAll: eventClearAll, eventEmit: eventEmit, eventEmitAndWait: eventEmitAndWait,
    tavern_events: tavern_events, iframe_events: iframe_events, mizuki_events: mizuki_events,
    injectPrompts: injectPrompts, uninjectPrompts: uninjectPrompts, generate: generate,
    triggerSlash: triggerSlash, toastr: toastr, errorCatched: errorCatched,
    generateRaw: unsupported('generateRaw', '无法替换宿主完整提示词或自定义 API'),
    registerVariableSchema: unsupported('registerVariableSchema', '本包没有 zod/MVU 执行框架'),
    getScriptId: unsupported('getScriptId', '同一角色脚本环境不伪造单个脚本身份'),
    getIframeName: unsupported('getIframeName', '不提供宿主 DOM 标识'),
    createChatMessages: typeof Mizuki.createChatMessages==='function'?(rows,options)=>Mizuki.createChatMessages(rows,options):unsupported('createChatMessages', '旧宿主未提供受控追加接口'),
    getPreset: unsupported('getPreset', '不暴露模型设置或预设'),
    // getTavernHelperVersion is intentionally absent: we do not claim an upstream version, and some
    // tavern cards only run their version gate when the function exists.
    stopGenerationById: unsupported('stopGenerationById', '请使用宿主聊天页停止生成'),
    stopAllGeneration: unsupported('stopAllGeneration', '请使用宿主聊天页停止生成')
  };
  for (const key of Object.keys(api)) if (!['ready', 'mizukiCompatibilityVersion'].includes(key)) root[key] = api[key];
  Object.defineProperty(api, 'dispose', { value: dispose, enumerable: false });
  root.TavernHelper = Object.freeze(api);
  if (typeof root.addEventListener === 'function') root.addEventListener('pagehide', dispose, { once: true });
  return root.TavernHelper;
});
