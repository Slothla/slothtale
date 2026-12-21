/* v0.25 · deterministic, bounded text macros. No card-supplied JavaScript is executed.
 * Official syntax: https://docs.sillytavern.app/usage/core-concepts/macros/
 * Stable prompt values belong to the conversation. Message results belong to the
 * archived message: callers must not run this engine again over archived text.
 */
const TavernMacrosV025 = (() => {
  'use strict';
  const VERSION = 1;
  const MAX_DEPTH = 16, MAX_MACROS = 4096, MAX_TEXT = 1048576;
  const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
  const STATIC = new Set(['char', 'user', 'description', 'personality', 'scenario', 'persona', 'mesexamples', 'mesexamplesraw', 'newline', 'trim', 'noop', '//']);
  const FROZEN = new Set(['random', 'pick', 'roll']);
  const DYNAMIC = new Set(['time', 'date', 'weekday', 'isotime', 'isodate', 'idleduration', 'idle_duration', 'lastmessage', 'lastusermessage', 'lastcharmessage', 'model', 'getvar', 'getglobalvar', 'pipe']);
  const WRITES = new Set(['setvar', 'addvar', 'incvar', 'decvar', 'setglobalvar', 'addglobalvar', 'incglobalvar', 'decglobalvar']);
  const TRIM = '\uE000MIZUKI_TRIM_025\uE001';
  const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const stringify = value => value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  function dictionary(value) {
    const result = Object.create(null);
    if (record(value)) for (const [k, v] of Object.entries(value)) if (!FORBIDDEN.has(k)) result[k] = copy(v);
    return result;
  }
  function copy(value, depth = 0) {
    if (depth > 32) return null;
    if (Array.isArray(value)) return value.slice(0, 10000).map(v => copy(v, depth + 1));
    if (record(value)) {
      const result = Object.create(null);
      for (const [k, v] of Object.entries(value)) if (!FORBIDDEN.has(k)) result[k] = copy(v, depth + 1);
      return result;
    }
    return value == null || ['string', 'number', 'boolean'].includes(typeof value) ? value : String(value);
  }
  function hash(text) {
    let value = 2166136261;
    for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    return value >>> 0;
  }
  function unitRandom(random = Math.random) {
    const n = Number(random());
    return Number.isFinite(n) ? Math.min(1 - Number.EPSILON, Math.max(0, n)) : 0;
  }
  function rollDice(expression, random = Math.random) {
    const text = String(expression || '').replace(/\s+/g, '');
    const m = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(text);
    if (!m) throw Error('骰子写法应为 1d20、d20 或 2d6+1。');
    const count = Number(m[1] || 1), sides = Number(m[2]), modifier = Number(m[3] || 0);
    if (!Number.isSafeInteger(count) || count < 1 || count > 100 || !Number.isSafeInteger(sides) || sides < 1 || sides > 1000000 || !Number.isSafeInteger(modifier) || Math.abs(modifier) > 1000000000) throw Error('骰子超过上限：最多 100 颗、每颗最多 1000000 面。');
    const rolls = Array.from({length: count}, () => Math.floor(unitRandom(random) * sides) + 1);
    return {total: rolls.reduce((a, b) => a + b, modifier), rolls, count, sides, modifier, expression: text};
  }
  function validName(name) {
    name = String(name == null ? '' : name).trim();
    if (!name || name.length > 256 || FORBIDDEN.has(name) || /[\u0000-\u001f]/.test(name)) throw Error('变量名为空、过长或属于保留名称。');
    return name;
  }
  function variableStore(ctx, global = false, writing = false) {
    const owner = global ? ctx.settings : ctx.chat, key = global ? 'tavernGlobalVariables' : 'tavernVariables';
    if (!record(owner)) {
      if (writing) throw Error(global ? '没有可保存全局变量的设置。' : '没有可保存变量的对话。');
      return Object.create(null);
    }
    if (!record(owner[key])) {
      if (!writing) return Object.create(null);
      owner[key] = Object.create(null);
    }
    if (writing && !global && !record(owner.tavernVariableInitial)) owner.tavernVariableInitial = dictionary(owner[key]);
    return owner[key];
  }
  function getVariable(ctx, name, global = false) {
    name = validName(name);
    const values = variableStore(ctx, global);
    return own(values, name) ? values[name] : '';
  }
  function setVariable(ctx, name, value, global = false) {
    name = validName(name);
    const values = variableStore(ctx, global, true);
    // defineProperty also protects imported ordinary objects from inherited setters.
    Object.defineProperty(values, name, {value: copy(value), configurable: true, enumerable: true, writable: true});
    return values[name];
  }
  function addVariable(ctx, name, value, global = false) {
    const before = getVariable(ctx, name, global), a = Number(before), b = Number(value);
    if (Number.isFinite(a) && Number.isFinite(b) && String(value).trim() !== '') {
      if (!Number.isFinite(a + b)) throw Error('变量加法结果超出了数值范围。');
      return setVariable(ctx, name, a + b, global);
    }
    return setVariable(ctx, name, stringify(before) + stringify(value), global);
  }
  function captureVariables(chat, message) {
    const snapshot = dictionary(chat?.tavernVariables);
    if (message) message.tavernVariableSnapshot = snapshot;
    else if (chat) chat.tavernVariableInitial = snapshot;
    return snapshot;
  }
  function rollbackVariables(chat, messages = chat?.messages || []) {
    if (!chat) return Object.create(null);
    let snapshot = chat.tavernVariableInitial;
    for (let i = messages.length - 1; i >= 0; i--) if (record(messages[i]?.tavernVariableSnapshot)) { snapshot = messages[i].tavernVariableSnapshot; break; }
    chat.tavernVariables = dictionary(snapshot);
    return chat.tavernVariables;
  }
  function forkVariables(sourceChat, targetChat, messages = targetChat?.messages || []) {
    targetChat.tavernVariableInitial = dictionary(sourceChat?.tavernVariableInitial);
    targetChat.tavernVariables = dictionary(sourceChat?.tavernVariables);
    if (record(sourceChat?.macroSnapshot)) targetChat.macroSnapshot = copy(sourceChat.macroSnapshot);
    rollbackVariables(targetChat, messages);
    return targetChat;
  }
  function snapshot(chat) {
    if (!record(chat)) return {version: VERSION, frozen: Object.create(null), static: Object.create(null), messages: Object.create(null)};
    if (!record(chat.macroSnapshot)) chat.macroSnapshot = {version: VERSION};
    const s = chat.macroSnapshot;
    for (const key of ['frozen', 'static', 'messages']) if (!record(s[key])) s[key] = Object.create(null);
    s.version = VERSION;
    return s;
  }
  function resetMessage(chat, messageKey) {
    if (!record(chat?.macroSnapshot)) return;
    const s = snapshot(chat), id = String(messageKey);
    for (const [key, value] of Object.entries(s.messages)) if (value?.messageKey === id) delete s.messages[key];
    for (const key of Object.keys(s.frozen)) {
      try { if (JSON.parse(key)[0] === 'message:' + id) delete s.frozen[key]; } catch { /* Older opaque keys are kept. */ }
    }
  }
  function parse(inner) {
    const text = inner.trim();
    if (text.startsWith('//')) return {name: '//', args: [], text};
    const m = /^([a-zA-Z_][\w]*)([\s\S]*)$/.exec(text);
    if (!m) return {name: '', args: [], text};
    const name = m[1].toLowerCase(), rest = m[2].trimStart();
    if (!rest) return {name, args: [], text};
    let args;
    if (rest.startsWith('::')) args = rest.slice(2).split('::');
    else if (rest.startsWith(':')) {
      const body = rest.slice(1);
      if (name === 'random' || name === 'pick') args = body.includes('::') ? body.split('::') : body.split(',');
      else if (/^(set|add)(global)?var$/.test(name)) {
        const index = body.indexOf(':');
        args = index < 0 ? [body] : [body.slice(0, index), body.slice(index + 1).replace(/^:/, '')];
      } else args = [body];
    } else if (/^\s/.test(m[2])) args = [rest];
    else return {name: '', args: [], text};
    return {name, args: args.map(x => x.trim()), text};
  }
  const mvuReadNameV026 = name => /^(?:get_(?:message|chat|global)_variable|format_(?:message|chat|global)_variable(?:_quoted)?)$/.test(name);
  function kind(name) {
    if (STATIC.has(name)) return 'static';
    if (FROZEN.has(name)) return 'frozen';
    if (DYNAMIC.has(name) || mvuReadNameV026(name)) return 'dynamic';
    if (WRITES.has(name)) return 'sideEffect';
    if (name === 'original') return 'legacy';
    return 'unknown';
  }
  function closing(text, open) {
    let at = open + 2, depth = 1;
    while (at < text.length) {
      const a = text.indexOf('{{', at), b = text.indexOf('}}', at);
      if (b < 0) return -1;
      if (a >= 0 && a < b) { depth++; at = a + 2; }
      else { if (--depth === 0) return b + 2; at = b + 2; }
    }
    return -1;
  }
  function inspect(text) {
    text = stringify(text);
    const macros = [];
    function scan(part, base, depth) {
      if (depth > MAX_DEPTH || macros.length >= MAX_MACROS) return;
      let at = 0;
      while (at < part.length && macros.length < MAX_MACROS) {
        const start = part.indexOf('{{', at);
        if (start < 0) break;
        if (start > 0 && part[start - 1] === '\\') { at = start + 2; continue; }
        const end = closing(part, start);
        if (end < 0) break;
        const raw = part.slice(start, end), inner = raw.slice(2, -2), parsed = parse(inner);
        macros.push({name: parsed.name || inner.trim(), raw, kind: kind(parsed.name), start: base + start});
        if (parsed.name !== '//') scan(inner, base + start + 2, depth + 1);
        at = end;
      }
    }
    scan(text.slice(0, MAX_TEXT), 0, 0);
    return {macros, unknown: macros.filter(m => m.kind === 'unknown'), sideEffects: macros.filter(m => m.kind === 'sideEffect'), dynamic: macros.filter(m => m.kind === 'dynamic'), frozen: macros.filter(m => m.kind === 'frozen'), extended: macros.some(m => !['char', 'user', 'original'].includes(m.name))};
  }
  function hasExtendedMacros(text) { return inspect(text).extended; }
  function readStatic(name, ctx) {
    const c = ctx.character || {}, d = c.cardV2?.data || c.data || c, persona = ctx.persona || {};
    if (own(ctx.fields, name)) return stringify(ctx.fields[name]);
    switch (name) {
      case 'char': return stringify(c.name || d.name || ctx.characterName || 'Character');
      case 'user': return stringify(persona.name || ctx.settings?.userName || 'User');
      case 'persona': return stringify(persona.text ?? ctx.settings?.userPersona);
      case 'description': return stringify(d.description);
      case 'personality': return stringify(d.personality);
      case 'scenario': return stringify(c.od?.fields?.scenario ?? d.scenario);
      case 'mesexamples': return typeof ctx.formatExamples === 'function' ? stringify(ctx.formatExamples(stringify(d.mes_example))) : stringify(d.mes_example);
      case 'mesexamplesraw': return stringify(d.mes_example);
      default: return '';
    }
  }
  function lastMessage(ctx, role) {
    const messages = ctx.messages || ctx.chat?.messages || [];
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i] && (!role || messages[i].role === role)) {
      const row = messages[i];
      return ctx.messageBody ? {...row, content: ctx.messageBody(row)} : row;
    }
    return null;
  }
  function readableIdle(ctx, now) {
    const m = lastMessage(ctx, 'user'), stamp = m?.createdAt ?? m?.send_date ?? m?.timestamp;
    const since = typeof stamp === 'number' ? stamp : Date.parse(stamp || '');
    if (!Number.isFinite(since)) return 'just now';
    const seconds = Math.max(0, (now.getTime() - since) / 1000);
    if (seconds < 45) return 'a few seconds';
    if (seconds < 90) return 'a minute';
    if (seconds < 2700) return Math.round(seconds / 60) + ' minutes';
    if (seconds < 5400) return 'an hour';
    if (seconds < 79200) return Math.round(seconds / 3600) + ' hours';
    if (seconds < 129600) return 'a day';
    if (seconds < 2246400) return Math.round(seconds / 86400) + ' days';
    if (seconds < 3888000) return 'a month';
    if (seconds < 27648000) return Math.round(seconds / 2592000) + ' months';
    if (seconds < 47088000) return 'a year';
    return Math.round(seconds / 31536000) + ' years';
  }
  const pad = n => String(n).padStart(2, '0');
  function readDynamic(name, args, ctx, now) {
    if (mvuReadNameV026(name)) return ctx.readMvuMacroV026(name, args[0]);
    switch (name) {
      case 'time': return now.toLocaleTimeString(ctx.locale, {hour: 'numeric', minute: '2-digit'});
      case 'date': return now.toLocaleDateString(ctx.locale);
      case 'weekday': return now.toLocaleDateString(ctx.locale, {weekday: 'long'});
      case 'isotime': return pad(now.getHours()) + ':' + pad(now.getMinutes());
      case 'isodate': return String(now.getFullYear()) + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
      case 'idleduration': case 'idle_duration': return readableIdle(ctx, now);
      case 'lastmessage': return stringify(lastMessage(ctx)?.content);
      case 'lastusermessage': return stringify(lastMessage(ctx, 'user')?.content);
      case 'lastcharmessage': return stringify(lastMessage(ctx, 'assistant')?.content);
      case 'model': return stringify(ctx.model);
      case 'pipe': return stringify(ctx.pipe);
      case 'getvar': return stringify(getVariable(ctx, args[0]));
      case 'getglobalvar': return stringify(getVariable(ctx, args[0], true));
      default: return '';
    }
  }
  function label(name, args) {
    if (mvuReadNameV026(name)) return 'MVU 变量 ' + (args[0] || '');
    if (name === 'getvar') return '变量 ' + (args[0] || '');
    if (name === 'getglobalvar') return '全局变量 ' + (args[0] || '');
    return ({time:'当前时间',date:'当前日期',weekday:'星期',isotime:'当前时间（24小时）',isodate:'当前日期（ISO）',idleduration:'距上一条用户消息',idle_duration:'距上一条用户消息',lastmessage:'上一条消息',lastusermessage:'上一条用户消息',lastcharmessage:'上一条角色消息',model:'当前模型',pipe:'管道结果'})[name] || name;
  }
  function expand(text, ctx = {}, opts = {}) {
    const input = stringify(text), mode = ['prefix', 'tail', 'message'].includes(opts.mode) ? opts.mode : 'prefix';
    const sourceKey = String(opts.sourceKey || 'text'), messageKey = opts.messageKey ?? ctx.messageKey;
    const s = snapshot(ctx.chat), runKey = messageKey == null ? null : JSON.stringify([String(messageKey), sourceKey, hash(input), input.length, opts.allowSideEffects !== false]);
    if (mode === 'message' && runKey && own(s.messages, runKey) && s.messages[runKey].source === input) return copy(s.messages[runKey].result);
    const warnings = [], stateRows = new Map(), unknown = new Set();
    let count = 0, usedFrozen = false, usedDynamic = false;
    let now = ctx.now instanceof Date ? new Date(ctx.now.getTime()) : new Date(ctx.now == null ? Date.now() : ctx.now);
    if (!Number.isFinite(now.getTime())) now = new Date();
    const warn = (code, macro, message) => {
      const key = code + '\u0000' + macro;
      if (unknown.has(key) || warnings.length >= 100) return;
      unknown.add(key); warnings.push({code, macro, message});
    };
    const freeze = (path, raw, evaluate) => {
      usedFrozen = true;
      // An unkeyed message is a one-off expansion; archived callers supply an id.
      if (mode === 'message' && messageKey == null) return stringify(evaluate());
      const scope = mode === 'message' ? 'message:' + String(messageKey) : 'prefix';
      const key = JSON.stringify([scope, sourceKey, path, raw]);
      if (!own(s.frozen, key)) s.frozen[key] = stringify(evaluate());
      return s.frozen[key];
    };
    function substitute(part, path, chain, depth) {
      if (depth > MAX_DEPTH) { warn('macro_recursion', '', '宏嵌套过深，已保留未展开的文字。'); return part; }
      let output = '', at = 0;
      while (at < part.length) {
        const start = part.indexOf('{{', at);
        if (start < 0) { output += part.slice(at); break; }
        if (start > 0 && part[start - 1] === '\\') { output += part.slice(at, start + 2); at = start + 2; continue; }
        const end = closing(part, start);
        if (end < 0) { output += part.slice(at); break; }
        output += part.slice(at, start);
        const raw = part.slice(start, end), originalInner = raw.slice(2, -2), original = parse(originalInner);
        const position = path + '/' + start;
        if (++count > MAX_MACROS) { warn('macro_limit', raw, '宏数量超过 4096，剩余文字已保持原样。'); output += part.slice(start); break; }
        if (original.name === '//') { at = end; continue; }
        const originalKind = kind(original.name);
        if (ctx.mvuOnly && !mvuReadNameV026(original.name) && !['char','user','original'].includes(original.name)) { output += raw; at = end; continue; }
        if (originalKind === 'unknown' || mvuReadNameV026(original.name) && typeof ctx.readMvuMacroV026 !== 'function') {
          warn('unknown_macro', raw, '未识别的宏：' + raw); output += raw; at = end; continue;
        }
        if (originalKind === 'legacy') { output += raw; at = end; continue; }
        if (originalKind === 'sideEffect' && (mode !== 'message' || opts.allowSideEffects === false)) {
          warn('side_effect_in_prefix', raw, '写变量宏只在消息和快捷回复中执行，卡字段中的写入已跳过。'); at = end; continue;
        }
        const inner = originalInner.includes('{{') ? substitute(originalInner, position + '/args', chain, depth + 1) : originalInner;
        const parsed = parse(inner), name = parsed.name, args = parsed.args, type = kind(name);
        let value = raw;
        try {
          const noArguments = STATIC.has(name) && name !== 'newline' || DYNAMIC.has(name) && !['getvar', 'getglobalvar'].includes(name);
          const oneArgument = mvuReadNameV026(name) || ['roll', 'getvar', 'getglobalvar', 'incvar', 'decvar', 'incglobalvar', 'decglobalvar'].includes(name);
          if (noArguments && args.length || oneArgument && args.length !== 1 || name === 'newline' && args.length > 1) throw Error('此宏的参数写法不在本版支持范围内，已保留原文。');
          if (type === 'static') {
            if (name === 'noop' || name === '//') value = '';
            else if (name === 'trim') value = TRIM;
            else if (name === 'newline') {
              const n = args.length ? Number(args[0]) : 1;
              if (!Number.isInteger(n) || n < 0 || n > 1000) throw Error('换行数量须为 0–1000。');
              value = '\n'.repeat(n);
            } else {
              if (chain.includes(name)) { warn('macro_recursion', raw, '卡字段宏递归引用，已保留：' + raw); value = raw; }
              else {
                if (!own(s.static, name)) s.static[name] = readStatic(name, ctx);
                const field = stringify(s.static[name]);
                value = field.includes('{{') ? substitute(field, position + '/field:' + name, [...chain, name], depth + 1) : field;
              }
            }
          } else if (type === 'frozen') {
            value = freeze(position, raw, () => {
              if (name === 'roll') return rollDice(args[0], ctx.random || Math.random).total;
              let choices = args;
              if (choices.length === 1 && choices[0].includes(',')) choices = choices[0].split(',').map(x => x.trim());
              if (!choices.length) throw Error('随机宏缺少可选内容。');
              const random = name === 'pick' ? hash(String(ctx.chat?.id || '') + '\u0000' + sourceKey + '\u0000' + position + '\u0000' + raw) / 4294967296 : unitRandom(ctx.random || Math.random);
              return choices[Math.floor(random * choices.length)];
            });
          } else if (type === 'dynamic') {
            if (mode === 'prefix' && (opts.dynamicPolicy !== 'freeze' || mvuReadNameV026(name))) {
              usedDynamic = true;
              const key = JSON.stringify([name === 'idle_duration' ? 'idleduration' : name, args]), title = label(name, args);
              stateRows.set(key, {key, label: title, macro: '{{' + name + (args.length ? '::' + args.join('::') : '') + '}}', value: readDynamic(name, args, ctx, now)});
              value = '〔' + title + '，见末尾“当前状态”〕';
            } else if (mode === 'prefix') value = freeze(position, raw, () => readDynamic(name, args, ctx, now));
            else { usedDynamic = true; value = readDynamic(name, args, ctx, now); }
          } else if (type === 'sideEffect') {
            const global = name.includes('global'), variable = args[0];
            if (name.startsWith('set')) {
              if (args.length < 2) throw Error('写变量宏缺少值。');
              setVariable(ctx, variable, args.slice(1).join('::'), global); value = '';
            } else if (name.startsWith('add')) {
              if (args.length < 2) throw Error('变量加法缺少值。');
              addVariable(ctx, variable, args.slice(1).join('::'), global); value = '';
            } else {
              const before = Number(getVariable(ctx, variable, global));
              if (!Number.isFinite(before)) throw Error('递增或递减需要数值变量。');
              value = stringify(setVariable(ctx, variable, before + (name.startsWith('inc') ? 1 : -1), global));
            }
            usedFrozen = true;
          }
        } catch (error) {
          warn('invalid_macro', raw, String(error?.message || error)); value = raw;
        }
        output += stringify(value);
        if (output.length > MAX_TEXT) { warn('macro_size', raw, '宏展开超过 1 MB，已保留原始文字。'); return part; }
        at = end;
      }
      return output;
    }
    let output;
    if (input.length > MAX_TEXT) { warn('macro_size', '', '文字超过 1 MB，未进行宏处理。'); output = input; }
    else output = substitute(input, sourceKey, [], 0).replace(new RegExp('[\\r\\n]*' + TRIM + '[\\r\\n]*', 'g'), '');
    // Legacy aliases are deliberately the exact v0.29.1 spellings and matching rules.
    output = output.replace(/<USER>|<BOT>/gi, match => {
      const name = /user/i.test(match) ? 'user' : 'char';
      if (!own(s.static, name)) s.static[name] = readStatic(name, ctx);
      return stringify(s.static[name]);
    });
    const result = {text: output, currentState: [...stateRows.values()], warnings,
      stability: mode !== 'prefix' && usedDynamic ? '每轮变化' : usedFrozen ? '冻结' : '稳定'};
    if (mode === 'message' && runKey) s.messages[runKey] = {messageKey: String(messageKey), source: input, result: copy(result)};
    return result;
  }
  return Object.freeze({version: VERSION, expand, inspect, hasExtendedMacros, rollDice, getVariable, setVariable, addVariable, captureVariables, rollbackVariables, forkVariables, resetMessage});
})();
if (typeof globalThis !== 'undefined') globalThis.TavernMacrosV025 = TavernMacrosV025;
if (typeof module !== 'undefined' && module.exports) module.exports = TavernMacrosV025;


