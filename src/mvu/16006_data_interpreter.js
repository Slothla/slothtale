/* Mizuki v0.26: independently implemented MVU data interpreter.
 * No card/model JavaScript, expressions, YAML tags or callbacks are executed.
 * Compatibility research and intentional limits: dev/v026-mvu-spec-notes.md.
 * Functions do not mutate their inputs or access application/browser state.
 */
const MvuV026 = (() => {
  'use strict';
  const VERSION = 1;
  const LIMITS = Object.freeze({text: 1048576, depth: 12, schemaDepth: 30, nodes: 50000, commands: 512, blocks: 128, array: 10000, path: 2048, segments: 32, key: 256});
  const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
  const EXTENSIBLE = '$__META_EXTENSIBLE__$';
  const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
  const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const collection = v => v !== null && typeof v === 'object';
  function fail(code, message, offset) { const e = new Error(message); e.code = code; if (offset !== undefined) e.offset = offset; throw e; }
  function keyCheck(key) {
    if (typeof key !== 'string' || key.length > LIMITS.key || FORBIDDEN.has(key) || /[\u0000-\u001f\u007f]/.test(key)) fail('unsafe_key', '路径或对象键含保留名称、控制字符或超过 256 字符。');
    return key;
  }
  function define(o, k, v) { keyCheck(String(k)); Object.defineProperty(o, k, {value: v, writable: true, enumerable: true, configurable: true}); }
  function clone(value, maxDepth = LIMITS.depth) {
    let nodes = 0;
    const seen = new Set();
    function walk(v, depth) {
      if (++nodes > LIMITS.nodes || depth > maxDepth) fail('data_limit', '变量数量或嵌套深度超过上限。');
      if (v === null || typeof v === 'boolean') return v;
      if (typeof v === 'string') { if (v.length > LIMITS.text) fail('data_limit', '字符串过长。'); return v; }
      if (typeof v === 'number') { if (!Number.isFinite(v)) fail('invalid_number', '只支持有限数值。'); return v; }
      if (!collection(v)) fail('invalid_value', '变量只支持 JSON 数据类型。');
      if (seen.has(v)) fail('cyclic_value', '变量不能包含循环引用。');
      seen.add(v);
      const out = Array.isArray(v) ? [] : {};
      if (Array.isArray(v) && v.length > LIMITS.array) fail('data_limit', '数组超过 10000 项。');
      for (const k of Object.keys(v)) {
        keyCheck(k);
        if (Array.isArray(v) && !/^(0|[1-9]\d*)$/.test(k)) fail('invalid_array_key', '数组只能含连续索引。');
        const d = Object.getOwnPropertyDescriptor(v, k);
        if (!d || !own(d, 'value')) fail('accessor_value', '变量不能包含访问器。');
        define(out, k, walk(d.value, depth + 1));
      }
      if (Array.isArray(v) && Object.keys(out).length !== v.length) fail('sparse_array', '不支持稀疏数组。');
      seen.delete(v);
      return out;
    }
    const out = walk(value, 0);
    if (JSON.stringify(out).length > LIMITS.text * 2) fail('data_limit', '变量序列化后超过 2 MiB。');
    return out;
  }
  function equal(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function diagnostic(error, location = {}, extra = {}) {
    return {code: error.code || 'parse_error', message: error.message || String(error), severity: 'warning', skipped: true, ...location, ...extra};
  }
  function locations(text) {
    const lines = [0]; for (let i = 0; i < text.length; i++) if (text[i] === '\n') lines.push(i + 1);
    return (offset = 0, end = offset) => {
      let a = 0, b = lines.length; while (a + 1 < b) { const m = (a + b) >>> 1; if (lines[m] <= offset) a = m; else b = m; }
      return {offset, end, line: a + 1, column: offset - lines[a] + 1};
    };
  }
  function checkedText(text) { if (typeof text !== 'string') fail('invalid_text', '输入必须为文本。'); if (text.length > LIMITS.text) fail('text_limit', '输入超过 1 MiB。'); return text; }

  // A small literal grammar, deliberately excluding calls, operators and interpolation.
  class Literal {
    constructor(text, yaml = false, offset = 0) { this.text = checkedText(text); this.i = 0; this.yaml = yaml; this.offset = offset; this.nodes = 0; }
    error(message, code = 'literal_syntax') { fail(code, message, this.offset + this.i); }
    space() {
      while (this.i < this.text.length) {
        if (/\s/.test(this.text[this.i])) { this.i++; continue; }
        if (this.text.startsWith('//', this.i) || (this.yaml && this.text[this.i] === '#')) { const n = this.text.indexOf('\n', this.i); this.i = n < 0 ? this.text.length : n + 1; continue; }
        if (this.text.startsWith('/*', this.i)) { const n = this.text.indexOf('*/', this.i + 2); if (n < 0) this.error('注释没有闭合。'); this.i = n + 2; continue; }
        break;
      }
    }
    string() {
      const quote = this.text[this.i++]; let out = '';
      while (this.i < this.text.length) {
        const c = this.text[this.i++];
        if (c === quote) {
          if (this.yaml && quote === "'" && this.text[this.i] === "'") { out += "'"; this.i++; continue; }
          return out;
        }
        if (c === '\\' && !(this.yaml && quote === "'")) {
          const e = this.text[this.i++];
          const escapes = {n:'\n', r:'\r', t:'\t', b:'\b', f:'\f', v:'\v', '\\':'\\', '/':'/', '"':'"', "'":"'"};
          if (own(escapes, e)) out += escapes[e];
          else if (e === 'u' || e === 'x') {
            const n = e === 'u' ? 4 : 2, hex = this.text.slice(this.i, this.i + n);
            if (!(new RegExp('^[0-9a-fA-F]{' + n + '}$')).test(hex)) this.error('无效 Unicode 转义。');
            out += String.fromCharCode(parseInt(hex, 16)); this.i += n;
          } else this.error('不支持该字符串转义。');
        } else { if ((c === '\n' || c === '\r') && !this.yaml) this.error('字符串中的换行需要转义。'); out += c; }
      }
      this.error('字符串没有闭合。');
    }
    value(depth = 0) {
      this.space(); if (++this.nodes > LIMITS.nodes || depth > LIMITS.depth) this.error('字面量超过大小或深度上限。', 'data_limit');
      const c = this.text[this.i];
      if (c === '"' || c === "'") return this.string();
      if (c === '[') {
        this.i++; const out = []; this.space(); if (this.text[this.i] === ']') { this.i++; return out; }
        while (this.i < this.text.length) {
          if (out.length >= LIMITS.array) this.error('数组超过 10000 项。', 'data_limit');
          out.push(this.value(depth + 1)); this.space(); const end = this.text[this.i++];
          if (end === ']') return out;
          if (end !== ',') this.error('数组项之间需要逗号。');
          this.space(); if (this.text[this.i] === ']') { this.i++; return out; }
        }
        this.error('数组没有闭合。');
      }
      if (c === '{') {
        this.i++; const out = {}; this.space(); if (this.text[this.i] === '}') { this.i++; return out; }
        while (this.i < this.text.length) {
          this.space(); let k;
          if (this.text[this.i] === '"' || this.text[this.i] === "'") k = this.string();
          else { const m = /^[^\s:{}\[\],"'`]+/.exec(this.text.slice(this.i)); if (!m) this.error('对象键无效。'); k = m[0]; this.i += k.length; }
          keyCheck(k); if (own(out, k)) this.error('重复的对象键：' + k, 'duplicate_key');
          this.space(); if (this.text[this.i++] !== ':') this.error('对象键后需要冒号。');
          define(out, k, this.value(depth + 1)); this.space(); const end = this.text[this.i++];
          if (end === '}') return out;
          if (end !== ',') this.error('对象成员之间需要逗号。');
          this.space(); if (this.text[this.i] === '}') { this.i++; return out; }
        }
        this.error('对象没有闭合。');
      }
      const start = this.i;
      while (this.i < this.text.length && !/[,\]}]/.test(this.text[this.i])) {
        if (this.text.startsWith('//', this.i) || this.text.startsWith('/*', this.i) || (this.yaml && this.text[this.i] === '#' && /\s/.test(this.text[this.i - 1] || ' '))) break;
        this.i++;
      }
      const raw = this.text.slice(start, this.i).trim();
      if (raw === 'true') return true; if (raw === 'false') return false; if (raw === 'null' || (this.yaml && raw === '~')) return null;
      if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) { const n = Number(raw); if (!Number.isFinite(n)) this.error('数值超出范围。', 'invalid_number'); return n; }
      if (this.yaml && raw && !/^[!&*%@`]|^<<\s*:/.test(raw)) return raw;
      this.error('仅支持数据字面量；表达式、函数调用和模板字符串不会执行。', 'unsupported_expression');
    }
    parse() { const result = this.value(); this.space(); if (this.i !== this.text.length) this.error('字面量后含额外内容。'); return result; }
  }
  function parseLiteral(text, options = {}) { return clone(new Literal(text, !!options.yaml).parse()); }
  function yamlComment(line) {
    let quote = '', escaped = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) { if (escaped) escaped = false; else if (c === '\\' && quote === '"') escaped = true; else if (c === quote) { if (quote === "'" && line[i + 1] === "'") i++; else quote = ''; } }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd();
    }
    return line.trimEnd();
  }
  function yamlColon(text) {
    let quote = '', depth = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quote) { if (c === '\\' && quote === '"') i++; else if (c === quote) { if (quote === "'" && text[i + 1] === "'") i++; else quote = ''; } continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === '[' || c === '{') depth++;
      else if (c === ']' || c === '}') depth--;
      else if (c === ':' && depth === 0 && (i + 1 === text.length || /\s/.test(text[i + 1]))) return i;
    }
    return -1;
  }
  function parseYaml(text) {
    checkedText(text); const starts = []; let off = 0;
    const lines = text.split('\n').map((raw, index) => {
      starts.push(off); off += raw.length + 1; raw = raw.replace(/\r$/, '');
      const ws = /^\s*/.exec(raw)[0]; if (ws.includes('\t')) fail('yaml_indent', 'YAML 缩进不能使用制表符。', starts[index]);
      const indent = /^ */.exec(raw)[0].length;
      return {raw, indent, body: yamlComment(raw.slice(indent)), offset: starts[index], index};
    });
    let pos = 0, nodes = 0;
    function skip() { while (pos < lines.length && !lines[pos].body.trim()) pos++; }
    function scalar(raw, line,blockValue=false) {
      raw = yamlComment(raw).trim();
      if (!raw) return null;
      if (/^[!&*%@`]|^<<\s*:/.test(raw) || /(?:^|\s)[&*][A-Za-z0-9_-]+(?:\s|$)/.test(raw)) fail('yaml_feature_unsupported', 'YAML 标签、锚点、别名、合并键和指令不受支持。', line.offset);
      if (/^\|[+-]?$|^>[+-]?$/.test(raw)) {
        const chunks = []; let min = Infinity, stop = pos;
        while (stop < lines.length && (!lines[stop].raw.trim() || lines[stop].indent > line.indent)) { if (lines[stop].raw.trim()) min = Math.min(min, lines[stop].indent); stop++; }
        for (; pos < stop; pos++) chunks.push(lines[pos].raw.trim() ? lines[pos].raw.slice(min) : '');
        let value = chunks.join('\n');
        if (raw[0] === '>') value = value.replace(/([^\n])\n(?=[^\n])/g, '$1 ');
        value += chunks.length ? '\n' : '';
        return raw.endsWith('-') ? value.replace(/\n+$/, '') : raw.endsWith('+') ? value : value.replace(/\n*$/, '\n');
      }
      if (/^[|>]/.test(raw)) fail('yaml_feature_unsupported', '只支持 YAML |、> 及 +/- 换行标记。', line.offset);
      if(blockValue&&raw.includes(',')&&!/^["'\[{]/.test(raw))return raw;
      try { return new Literal(raw, true, line.offset + line.indent).parse(); } catch (e) { if (e.offset === undefined) e.offset = line.offset; throw e; }
    }
    function mapEntry(out, body, line, indent, depth) {
      const at = yamlColon(body); if (at < 0) fail('yaml_syntax', 'YAML 映射项需要“键: 值”。', line.offset);
      const keyRaw = body.slice(0, at).trim();
      if (/^[!&*%@`?]|^<</.test(keyRaw)) fail('yaml_feature_unsupported', 'YAML 不支持标签、锚点、合并键或复合键。', line.offset);
      const k = /^["']/.test(keyRaw) ? new Literal(keyRaw, true, line.offset).parse() : keyRaw;
      if (typeof k !== 'string' || !k || k === '<<') fail('yaml_key', 'YAML 映射仅支持非空字符串键；不支持合并键。', line.offset);
      keyCheck(k); if (own(out, k)) fail('duplicate_key', '重复的 YAML 键：' + k, line.offset);
      const tail = body.slice(at + 1).trim(); let val;
      if (tail) val = scalar(tail, {...line, indent},true);
      else { skip(); val = pos < lines.length && lines[pos].indent > indent ? block(lines[pos].indent, depth + 1) : null; }
      define(out, k, val);
    }
    function block(indent, depth) {
      if (depth > LIMITS.depth) fail('data_limit', 'YAML 嵌套超过 12 层。', lines[pos]?.offset);
      skip(); const seq = /^-(?:\s|$)/.test(lines[pos]?.body || ''); const out = seq ? [] : {};
      while (pos < lines.length) {
        skip(); if (pos >= lines.length || lines[pos].indent < indent) break;
        const line = lines[pos]; if (line.indent !== indent) fail('yaml_indent', 'YAML 缩进不一致。', line.offset);
        if (++nodes > LIMITS.nodes) fail('data_limit', 'YAML 节点超过上限。', line.offset);
        if (line.body === '...' && indent === 0) break;
        if (line.body === '---' || line.body === '...' || line.body.startsWith('%')) fail('yaml_feature_unsupported', '不支持多文档 YAML 或指令。', line.offset);
        pos++;
        if (seq) {
          if (!/^-(?:\s|$)/.test(line.body)) fail('yaml_syntax', '列表与映射不能混用同一缩进。', line.offset);
          const tail = line.body.slice(1).trimStart(); let val;
          if (!tail) { skip(); val = pos < lines.length && lines[pos].indent > indent ? block(lines[pos].indent, depth + 1) : null; }
          else if (yamlColon(tail) >= 0 && !/^[{["']/.test(tail)) {
            val = {}; const childIndent = line.indent + 2; mapEntry(val, tail, line, childIndent, depth + 1);
            skip(); while (pos < lines.length && lines[pos].indent > indent) { const next = lines[pos++]; if (next.indent !== childIndent) fail('yaml_indent', '列表中的映射缩进不一致。', next.offset); mapEntry(val, next.body, next, childIndent, depth + 1); skip(); }
          } else val = scalar(tail, line);
          if (out.length >= LIMITS.array) fail('data_limit', 'YAML 数组过长。', line.offset); out.push(val);
        } else { if (/^-(?:\s|$)/.test(line.body)) fail('yaml_syntax', '映射中出现无键列表。', line.offset); mapEntry(out, line.body, line, indent, depth); }
      }
      return out;
    }
    skip(); if (lines[pos]?.body === '---') { pos++; skip(); }
    if (pos >= lines.length) return {};
    const first = lines[pos];
    if (!/^-(?:\s|$)/.test(first.body) && yamlColon(first.body) < 0) { pos++; const val = scalar(first.body, first); skip(); if (pos !== lines.length) fail('yaml_syntax', '标量后存在额外内容。', lines[pos]?.offset); return clone(val); }
    const val = block(first.indent, 0); skip();
    if (lines[pos]?.body === '...') { pos++; skip(); }
    if (pos < lines.length) fail('yaml_syntax', 'YAML 文档后存在额外内容。', lines[pos].offset);
    return clone(val);
  }
  function cleanEnvelope(text) {
    let start = 0, end = text.length;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    let body = text.slice(start, end);
    const xml = /^<initvar>\s*/i.exec(body);
    if (xml && /\s*<\/initvar>$/i.test(body)) { start += xml[0].length; end -= /\s*<\/initvar>$/i.exec(body)[0].length; body = text.slice(start, end); }
    const fence = /^```(?:json5?|ya?ml)?[^\S\n]*\r?\n/i.exec(body);
    if (fence && /\r?\n```\s*$/.test(body)) { start += fence[0].length; end -= /\r?\n```\s*$/.exec(body)[0].length; }
    return {body: text.slice(start, end), start};
  }
  function parseData(text) {
    checkedText(text); const {body, start} = cleanEnvelope(text);
    try { return /^[\[{]/.test(body.trimStart()) ? parseLiteral(body, {yaml:true}) : parseYaml(body); }
    catch (e) { e.offset = start + (e.offset || 0); throw e; }
  }

  function parsePath(path, options = {}) {
    let parts;
    if (Array.isArray(path)) parts = path.map(p => { if (!['string','number'].includes(typeof p)) fail('path_syntax', '路径段必须是字符串或索引。'); return String(p); });
    else {
      if (typeof path !== 'string' || path.length > LIMITS.path) fail('path_limit', '路径必须为不超过 2048 字符的字符串。');
      if (options.pointer) {
        if (!path) parts = [];
        else { if (!path.startsWith('/') || /~(?![01])/g.test(path)) fail('pointer_syntax', 'JSON Pointer 必须以 / 开头，转义仅支持 ~0 和 ~1。'); parts = path.slice(1).split('/').map(s => s.replace(/~1/g,'/').replace(/~0/g,'~')); }
      } else {
        parts = []; let i = 0, need = false; path = path.trim();
        while (i < path.length) {
          if (path[i] === '.') { if (!parts.length || need) fail('path_syntax', '点号路径中存在空段。'); need = true; i++; continue; }
          if (path[i] === '[') {
            i++; while (/\s/.test(path[i] || '') && i < path.length) i++;
            let p;
            if (path[i] === '"' || path[i] === "'") { const literal = new Literal(path.slice(i)); p = literal.string(); i += literal.i; }
            else { const m = /^(0|[1-9]\d*)/.exec(path.slice(i)); if (!m) fail('path_syntax', '方括号内需要字符串键或非负整数。'); p = m[0]; i += p.length; }
            while (/\s/.test(path[i] || '') && i < path.length) i++;
            if (path[i++] !== ']') fail('path_syntax', '方括号路径未闭合。'); parts.push(p); need = false;
          } else {
            if (parts.length && !need) fail('path_syntax', '路径段之间需要点号。');
            const m = /^[^.[\]\s]+/.exec(path.slice(i)); if (!m) fail('path_syntax', '路径格式无效。'); parts.push(m[0]); i += m[0].length; need = false;
          }
        }
        if (need) fail('path_syntax', '路径不能以点号结尾。');
      }
    }
    if (parts.length > LIMITS.segments) fail('path_limit', '路径层级超过上限。');
    parts.forEach(keyCheck); return parts;
  }
  function getAt(data, parts) {
    let value = data;
    for (const k of parts) {
      if (!collection(value) || !own(value, k)) return {found:false};
      if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(k)) return {found:false};
      const d = Object.getOwnPropertyDescriptor(value, k); if (!d || !own(d, 'value')) fail('accessor_value', '不读取访问器变量。'); value = d.value;
    }
    return {found:true, value};
  }
  const isTuple = v => Array.isArray(v) && v.length === 2 && typeof v[1] === 'string';
  function readPath(data, path, options = {}) {
    try { const parts = parsePath(path, options), result = getAt(data, parts); if (result.found && options.unwrap && isTuple(result.value)) result.value = result.value[0]; return {...result, parts}; }
    catch (e) { return {found:false, error:diagnostic(e)}; }
  }
  function setAt(data, parts, value, create = false) {
    if (!parts.length) return value;
    let parent = data;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i]; if (!collection(parent)) fail('path_missing', '路径父级不存在或不是容器。');
      if (Array.isArray(parent) && (!/^(0|[1-9]\d*)$/.test(k) || Number(k) > parent.length || Number(k) >= LIMITS.array)) fail('array_index', '数组索引无效，不能生成稀疏数组。');
      if (!own(parent, k)) { if (!create) fail('path_missing', '目标路径不存在。'); define(parent, k, /^(0|[1-9]\d*)$/.test(parts[i + 1]) ? [] : {}); }
      parent = parent[k];
    }
    if (!collection(parent)) fail('path_missing', '路径父级不存在或不是容器。');
    const k = parts[parts.length - 1];
    if (!create && !own(parent, k)) fail('path_missing', '目标路径不存在。');
    if (Array.isArray(parent) && (!/^(0|[1-9]\d*)$/.test(k) || Number(k) > parent.length || Number(k) >= LIMITS.array)) fail('array_index', '数组索引无效，不能生成稀疏数组。');
    define(parent, k, value); return data;
  }
  function writePath(data, path, value, options = {}) {
    try {
      let out = clone(data); const parts = parsePath(path, options); let v = clone(value); const old = getAt(out, parts);
      if (options.preserveDescription && old.found && isTuple(old.value)) { const tuple = old.value.slice(); tuple[0] = v; v = tuple; }
      out = clone(setAt(out, parts, v, !!options.create));
      return {ok:true, data:out, stat_data:out, value:v, diagnostics:[]};
    } catch (e) { return {ok:false, data, stat_data:data, diagnostics:[diagnostic(e)]}; }
  }
  function deletePath(data, path, options = {}) {
    try {
      const out = clone(data), parts = parsePath(path, options); if (!parts.length) fail('root_delete', '不能删除根变量表。');
      const found = getAt(out, parts); if (!found.found) fail('path_missing', '目标路径不存在。');
      const parent = getAt(out, parts.slice(0,-1)).value, k = parts.at(-1);
      if (Array.isArray(parent)) parent.splice(Number(k),1); else delete parent[k];
      return {ok:true,data:out,stat_data:out,diagnostics:[]};
    } catch (e) { return {ok:false,data,stat_data:data,diagnostics:[diagnostic(e)]}; }
  }
  function merge(a, b, arrayMode = 'replace') {
    if (Array.isArray(a) && Array.isArray(b) && arrayMode === 'index') { const out = a.slice(); b.forEach((v,i) => { out[i] = own(a,String(i)) ? merge(a[i],v,arrayMode) : v; }); return out; }
    if (!object(a) || !object(b)) return b;
    const out = {...a}; for (const k of Object.keys(b)) define(out,k,own(a,k) ? merge(a[k],b[k],arrayMode) : b[k]); return out;
  }
  function compileSchema(input, previous, inherited = false) {
    if (!collection(input)) return {data:input,schema:{type:input === null ? 'any' : typeof input}};
    let meta = object(input.$meta) ? input.$meta : {}, data;
    if (Array.isArray(input)) {
      data = []; let marker = false;
      for (const item of input) { if (item === EXTENSIBLE) marker = true; else if (object(item) && item.$arrayMeta === true && object(item.$meta)) meta = item.$meta; else data.push(item); }
      const ext = meta.extensible === false ? false : marker || meta.extensible === true || previous?.extensible === true || inherited;
      const recursive = ext && (meta.recursiveExtensible === true || previous?.recursiveExtensible === true || inherited);
      const items = data.map((v,i) => compileSchema(v,previous?.items?.[i] || previous?.elementType,recursive));
      const schema = {type:'array',extensible:ext,recursiveExtensible:recursive,elementType:items[0]?.schema || {type:'any'},items:items.map(x=>x.schema)};
      if (own(meta,'template')) schema.template = meta.template; else if (previous && own(previous,'template')) schema.template = previous.template;
      return {data:items.map(x=>x.data),schema};
    }
    const ext = meta.extensible === false ? false : meta.extensible === true || meta.recursiveExtensible === true || previous?.extensible === true || inherited;
    const recursive = ext && (meta.recursiveExtensible === true || previous?.recursiveExtensible === true || inherited);
    const schema = {type:'object',properties:{},extensible:ext,recursiveExtensible:recursive}; data = {};
    if (own(meta,'template')) schema.template = meta.template; else if (previous && own(previous,'template')) schema.template = previous.template;
    for (const k of Object.keys(input)) {
      if (k === '$meta') continue;
      const prev = previous?.properties?.[k], child = compileSchema(input[k],prev,recursive);
      const required = Array.isArray(meta.required) && meta.required.includes(k) ? true : typeof prev?.required === 'boolean' ? prev.required : !ext;
      define(data,k,child.data); define(schema.properties,k,{...child.schema,required});
    }
    for (const key of ['strictSet','strictTemplate','concatTemplateArray']) {
      if (typeof meta[key] === 'boolean') schema[key] = meta[key]; else if (typeof previous?.[key] === 'boolean') schema[key] = previous[key];
    }
    return {data,schema};
  }
  function schemaAt(schema, parts) {
    let s = schema;
    for (const k of parts) { if (!s) return undefined; s = s.type === 'array' && /^(0|[1-9]\d*)$/.test(k) ? s.items?.[Number(k)] || s.elementType : s.type === 'object' && own(s.properties,k) ? s.properties[k] : undefined; }
    return s;
  }
  function entriesOf(input) {
    if (Array.isArray(input)) return input;
    const d = input?.cardV2?.data || input?.data || input || {};
    const entries = d.character_book?.entries || d.entries || input?.character_book?.entries || input?.lore || [];
    return Array.isArray(entries) ? entries.map(e=>e?.tavernRaw || e) : Object.values(entries);
  }
  function initName(entry) { return [entry?.comment,entry?.name,entry?.entryName].filter(s=>typeof s==='string').join(' '); }
  function detect(input) {
    const entries = entriesOf(input), d = input?.cardV2?.data || input?.data || input || {}, initEntries = [], initBlocks = [], updateBlocks = [], macros = [];
    const fields = [];
    for (const k of ['description','personality','scenario','first_mes','mes_example','system_prompt','post_history_instructions']) if (typeof d[k] === 'string') fields.push({key:k,text:d[k]});
    for (const [i,text] of (Array.isArray(d.alternate_greetings)?d.alternate_greetings:[]).entries()) if (typeof text === 'string') fields.push({key:'alternate_greetings.'+i,text});
    entries.forEach((e,i)=>{ if (/\[initvar\]/i.test(initName(e))) initEntries.push({index:i,id:e?.id ?? e?.uid ?? i,name:initName(e)}); if (typeof e?.content === 'string') fields.push({key:'entries.'+i,text:e.content}); });
    if (typeof input === 'string') fields.push({key:'text',text:input});
    let ejs = false;
    for (const f of fields) {
      const text = f.text.slice(0,LIMITS.text); if (text.includes('<%')) ejs = true;
      for (const m of text.matchAll(/<initvar>/gi)) if (initBlocks.length < LIMITS.blocks) initBlocks.push({field:f.key,offset:m.index});
      for (const m of text.matchAll(/<(?:UpdateVariable|VariableUpdate|Update|JSON_?Patch)\b[^>]{0,256}>/gi)) { if (updateBlocks.length < LIMITS.blocks) updateBlocks.push({field:f.key,offset:m.index}); }
      for (const m of text.matchAll(/\{\{(get_(?:message|chat|character|preset|global)_variable|format_(?:message|chat|character|preset|global)_variable(?:_quoted)?)::([^{}]*)\}\}/gi)) { if (macros.length < LIMITS.commands) macros.push({field:f.key,offset:m.index,name:m[1].toLowerCase(),path:m[2]}); }
    }
    return {detected:!!(initEntries.length||initBlocks.length||updateBlocks.length||macros.length),initEntries,initBlocks,updateBlocks,macros,ejs,warnings:ejs?[{code:'ejs_unsupported',message:'EJS 模板需要执行代码，MVU 数据解析器不执行。'}]:[]};
  }
  function init(input, options = {}) {
    const entries = entriesOf(input), diagnostics = [], initializedEntries = []; let combined = {}, count = 0;
    for (const [index,e] of entries.entries()) {
      if (!/\[initvar\]/i.test(initName(e))) continue;
      const loc = {entryIndex:index,entryId:e?.id ?? e?.uid ?? index,entryName:initName(e)};
      if (++count > LIMITS.blocks) { diagnostics.push(diagnostic({code:'entry_limit',message:'初始化条目超过 128 条。'},loc)); break; }
      try {
        const value = parseData(e.content || ''); if (!object(value)) fail('init_root', '初始化根节点必须是对象。'); combined = clone(merge(combined,value)); initializedEntries.push(loc);
      } catch (error) { const at = typeof e.content === 'string' ? locations(e.content)(error.offset || 0) : {}; diagnostics.push(diagnostic(error,{...loc,...at})); }
    }
    // A greeting <initvar> explicitly replaces the character book initialization.
    if (typeof options.greeting === 'string') {
      const greeting = options.greeting.slice(0,LIMITS.text), re = /<initvar>([\s\S]*?)<\/initvar>/gi; let match, override = {}, applied = false, greetingCount = 0;
      while ((match = re.exec(greeting)) && greetingCount++ < LIMITS.blocks) {
        try { const value = parseData(match[1]); if (!object(value)) fail('init_root','开场初始化根节点必须是对象。'); override = clone(merge(override,value)); applied = true; }
        catch (e) { diagnostics.push(diagnostic(e,locations(options.greeting)(match.index + (e.offset || 0)),{entryName:'greeting <initvar>'})); }
      }
      if (applied) combined = override;
    }
    try {
      if (options.existing !== undefined) combined = {...combined,...clone(options.existing)};
      const compiled = compileSchema(combined, options.schema ? clone(options.schema,LIMITS.schemaDepth) : undefined);
      return {stat_data:clone(compiled.data),schema:clone(compiled.schema,LIMITS.schemaDepth),diagnostics,initializedEntries,success:initializedEntries.length,skipped:diagnostics.filter(d=>d.skipped).length};
    } catch (e) { diagnostics.push(diagnostic(e)); return {stat_data:{},schema:compileSchema({}).schema,diagnostics,initializedEntries:[],success:0,skipped:diagnostics.length}; }
  }

  // Markup scanner keeps offsets in the original message and never treats strings
  // inside data or analysis as a second command stream.
  function scanMarkup(text) {
    const blocks = [], ignored = [], stack = [], thinking = []; let quote = '', i = 0, comment = '', ignoredStart = -1, scalarIndent = null;
    while (i < text.length) {
      const c = text[i];
      if (thinking.length) {
        const t = /^<(\/?)\s*(think|thinking|reasoning|analysis|analyze)\b[^>]*>/i.exec(text.slice(i,i+512));
        if (t) { const name = t[2].toLowerCase(); if (!t[1]) thinking.push(name); else { const p = thinking.lastIndexOf(name); if (p >= 0) thinking.length = p; } i += t[0].length; if (!thinking.length) { ignored.push({start:ignoredStart,end:i}); ignoredStart = -1; } }
        else i++; continue;
      }
      if (quote) { if (c === '\\') i += 2; else if (c === quote) { if (quote === "'" && text[i+1] === "'") i += 2; else { quote = ''; i++; } } else i++; continue; }
      if (comment && c === '<' && /^<\/\s*(updatevariable|variableupdate|update|json_?patch)\b/i.test(text.slice(i,i+40))) { comment = ''; continue; }
      if (comment) { if (comment === 'line' && c === '\n') comment = ''; else if (comment === 'block' && text.startsWith('*/',i)) { comment = ''; i += 2; continue; } i++; continue; }
      if ((i === 0 || text[i-1] === '\n') && stack.at(-1)?.kind === 'patch') {
        const lineEnd = text.indexOf('\n',i), end = lineEnd < 0 ? text.length : lineEnd, line = text.slice(i,end), indent = /^ */.exec(line)[0].length;
        if (scalarIndent !== null) { if (!line.trim() || indent > scalarIndent) { i = end + 1; continue; } scalarIndent = null; }
        if (/^\s*(?:-\s+)?[^#\r\n]*:\s*[|>][+-]?\s*(?:#.*)?$/.test(line)) { scalarIndent = indent; i = end + 1; continue; }
      }
      const tag = c === '<' ? /^<(\/?)\s*(updatevariable|variableupdate|update|json_?patch|think|thinking|reasoning|analysis|analyze)\b[^>]*>/i.exec(text.slice(i,i+512)) : null;
      if (tag) {
        const name = tag[2].toLowerCase(), end = i + tag[0].length;
        if (/^(think|thinking|reasoning|analysis|analyze)$/.test(name)) { if (!tag[1]) { thinking.push(name); ignoredStart = i; } }
        else {
          const kind = name.startsWith('json') ? 'patch' : 'update';
          if (!tag[1]) { if (blocks.length >= LIMITS.blocks) fail('block_limit','更新块超过 128 个。',i); const block = {kind,start:i,contentStart:end,contentEnd:text.length,end:text.length,closed:false,parent:stack.at(-1)?.index ?? null,index:blocks.length}; blocks.push(block); stack.push(block); }
          else if (stack.at(-1)?.kind === kind) { const block = stack.pop(); block.contentEnd = i; block.end = end; block.closed = true; }
        }
        i = end; continue;
      }
      if (stack.length) {
        if (text.startsWith('```',i) && !text.slice(text.lastIndexOf('\n',i-1)+1,i).trim()) { const nl = text.indexOf('\n',i); i = nl < 0 ? text.length : nl + 1; continue; }
        if (c === '"' || c === "'" || c === '`') { quote = c; i++; continue; }
        if (text.startsWith('//',i)) { comment = 'line'; i += 2; continue; }
        if (text.startsWith('/*',i)) { comment = 'block'; i += 2; continue; }
        if (c === '#' && /\s/.test(text[i-1] || ' ')) { comment = 'line'; i++; continue; }
      }
      i++;
    }
    if (ignoredStart >= 0) ignored.push({start:ignoredStart,end:text.length});
    return {blocks,ignored};
  }
  function parseUpdates(text, options = {}) {
    const commands = [], diagnostics = []; let blocks = []; let at = () => ({});
    try {
      checkedText(text); at = locations(text); const scan = scanMarkup(text); blocks = scan.blocks;
      const inBadParent = b => { let p = b.parent; while (p !== null) { if (!blocks[p].closed) return true; p = blocks[p].parent; } return false; };
      const patches = blocks.filter(b=>b.kind==='patch'&&b.closed&&!inBadParent(b));
      for (const b of blocks.filter(b=>!b.closed)) diagnostics.push(diagnostic({code:'unclosed_block',message:'更新标签未闭合，内容未执行。'},at(b.start,b.end),{block:b.index}));
      function push(cmd) { if (commands.length >= LIMITS.commands) fail('command_limit','更新命令超过 512 条。',cmd.offset); commands.push(cmd); }
      for (const b of patches) {
        try {
          const payload = parseData(text.slice(b.contentStart,b.contentEnd)); if (!Array.isArray(payload)) fail('patch_array','JSONPatch 必须为操作数组。');
          for (let j = 0; j < payload.length; j++) {
            const op = payload[j], loc = {...at(b.start,b.end),block:b.index,patchIndex:j};
            try {
              if (!object(op) || typeof op.op !== 'string') fail('patch_operation','JSONPatch 操作需要 op。');
              const path = parsePath(op.path ?? op.to, {pointer:true}), base = {source:'jsonpatch',...loc,reason:typeof op.reason==='string'?op.reason:'json_patch',raw:JSON.stringify(op).slice(0,2048)};
              if (op.op === 'replace' || op.op === 'delta') { if (!own(op,'value')) fail('patch_value','该操作缺少 value。'); push({...base,type:op.op==='replace'?'set':'add',parts:path,args:[path,op.value]}); }
              else if (op.op === 'add' || op.op === 'insert') { if (!path.length) fail('root_insert','不支持 JSONPatch 根插入。'); if (!own(op,'value')) fail('patch_value','插入缺少 value。'); const key = path.at(-1); push({...base,type:'insert',parts:path.slice(0,-1),args:[path.slice(0,-1),/^(0|[1-9]\d*)$/.test(key)?Number(key):key,op.value]}); }
              else if (op.op === 'remove') push({...base,type:'delete',parts:path,args:[path]});
              else if (op.op === 'move') { const from = parsePath(op.from,{pointer:true}); push({...base,type:'move',parts:from,to:path,args:[from,path]}); }
              else fail('unsupported_command','不支持 JSONPatch 操作：'+op.op);
            } catch (e) { if (e.code==='command_limit') throw e; diagnostics.push(diagnostic(e,loc)); }
          }
        } catch (e) { if (e.code==='command_limit') throw e; diagnostics.push(diagnostic(e,{...at(b.contentStart+(e.offset||0),b.end),block:b.index})); }
      }
      const mask = text.split('');
      for (const range of [...scan.ignored,...blocks.filter(b=>b.kind==='patch')]) for (let p = range.start; p < range.end; p++) if (mask[p] !== '\n') mask[p] = ' ';
      const visible = mask.join(''); const ranges = blocks.filter(b=>b.kind==='update'&&b.closed&&b.parent===null);
      if (!ranges.length && options.allowBare && !blocks.length) ranges.push({contentStart:0,contentEnd:text.length,index:-1});
      for (const range of ranges) {
        let i = range.contentStart;
        while (i < range.contentEnd) {
          if (visible.startsWith('//',i)) { const n = visible.indexOf('\n',i); i = n<0?range.contentEnd:n+1; continue; }
          if (visible.startsWith('/*',i)) { const n = visible.indexOf('*/',i+2); i=n<0?range.contentEnd:n+2; continue; }
          if (visible.startsWith('```',i) && !visible.slice(visible.lastIndexOf('\n',i-1)+1,i).trim()) { const nl = visible.indexOf('\n',i); i = nl < 0 ? range.contentEnd : nl + 1; continue; }
          if (visible[i] === '"' || visible[i] === "'" || visible[i] === '`') { const l = new Literal(visible.slice(i)); try { l.string(); i+=l.i; } catch { i=range.contentEnd; } continue; }
          const match = /^_\.([A-Za-z_$][\w$]*)\s*\(/.exec(visible.slice(i));
          if (!match) { i++; continue; }
          const start=i, argsStart=i+match[0].length; let q='', depth=1, j=argsStart, blockComment=false, lineComment=false;
          let previous=i-1;while(previous>=range.contentStart&&/[ \t\r]/.test(visible[previous]))previous--;
          const standalone=previous<range.contentStart||visible[previous]==='\n'||visible[previous]===';';
          for (; j < range.contentEnd; j++) {
            const c=visible[j];
            if(q){if(c==='\\')j++;else if(c===q)q='';continue;}
            if(blockComment){if(visible.startsWith('*/',j)){blockComment=false;j++;}continue;}
            if(lineComment){if(c==='\n')lineComment=false;continue;}
            if(c==='"'||c==="'"||c==='`'){q=c;continue;}
            if(visible.startsWith('/*',j)){blockComment=true;j++;continue;}
            if(visible.startsWith('//',j)){lineComment=true;j++;continue;}
            if(c==='(')depth++;else if(c===')'&&--depth===0)break;
          }
          if (j>=range.contentEnd) { diagnostics.push(diagnostic({code:'command_syntax',message:'更新命令括号未闭合。'},at(start,range.contentEnd),{block:range.index})); break; }
          let end=j+1; while(/[ \t]/.test(visible[end]||'')&&end<range.contentEnd)end++; if(visible[end]===';')end++;
          let commentAt=end; while(/[ \t]/.test(visible[commentAt]||'')&&commentAt<range.contentEnd)commentAt++;
          let reason=''; if(visible.startsWith('//',commentAt)){const nl=visible.indexOf('\n',commentAt);reason=text.slice(commentAt+2,nl<0?range.contentEnd:nl).trim().slice(0,2048);end=nl<0?range.contentEnd:nl;}
          const loc={...at(start,end),block:range.index}; i=end;
          try {
            if(!standalone)fail('embedded_command','只处理独立更新语句，不处理其它表达式或代码中的嵌套命令。');
            const aliases={set:'set',insert:'insert',assign:'insert',remove:'delete',unset:'delete',delete:'delete',add:'add'};
            if(!own(aliases,match[1]))fail('unsupported_command','不支持命令：_.'+match[1]);
            const args=new Literal('['+text.slice(argsStart,j)+']',false,argsStart-1).parse(),type=aliases[match[1]];
            if(!Array.isArray(args)||!((type==='set'||type==='insert')?[2,3].includes(args.length):type==='delete'?[1,2].includes(args.length):args.length===2))fail('command_arity','更新命令的参数数量不正确。');
            if(typeof args[0]!=='string')fail('path_syntax','命令的路径参数必须为字符串。'); const parts=parsePath(args[0]);
            push({type,args,parts,source:'legacy',reason,raw:text.slice(start,j+1).slice(0,2048),...loc});
          } catch(e){if(e.code==='command_limit')throw e;diagnostics.push(diagnostic(e,loc));}
        }
      }
      commands.sort((a,b)=>a.offset-b.offset||(a.patchIndex||0)-(b.patchIndex||0));
    } catch(e){diagnostics.push(diagnostic(e,at(e.offset||0)));}
    return {commands,diagnostics,blocks,skipped:diagnostics.filter(d=>d.skipped).length};
  }
  function applyTemplate(value, template, schema) {
    if (template === undefined) return value;
    if (object(template) && object(value)) return merge(template,value,'index');
    if (Array.isArray(template)) {
      if (object(value) || (!Array.isArray(value) && schema.strictTemplate)) return value;
      const values = Array.isArray(value)?value:[value]; return schema.concatTemplateArray===false?merge(template,values,'index'):[...values,...template];
    }
    return value;
  }
  function setTupleValue(tuple, input) {
    const previous=tuple[0],arrayValue=Array.isArray(previous);
    let value=input;
    if(isTuple(value)&&(!arrayValue||Array.isArray(value[0])||value[1]===tuple[1]||previous.length<2))value=value[0];
    if(arrayValue)return Array.isArray(value)?value:[value];
    if(Array.isArray(value)&&value.length===1)return value[0];
    return value;
  }
  function applyUpdates(stat_data, input, options = {}) {
    const parsed=typeof input==='string'?parseUpdates(input,options):input; const diagnostics=(parsed?.diagnostics||[]).map(d=>({...d})); const changes=[]; let success=0,skipped=diagnostics.filter(d=>d.skipped).length,data,schema;
    try { data=clone(stat_data);if(!object(data))fail('state_root','stat_data 根节点必须为对象。');const compiled=compileSchema(data,options.schema?clone(options.schema,LIMITS.schemaDepth):undefined);data=compiled.data;schema=compiled.schema; }
    catch(e){diagnostics.push(diagnostic(e));return{stat_data,schema:options.schema,success:0,skipped:skipped+1,diagnostics,changes};}
    const commands=Array.isArray(parsed)?parsed:parsed?.commands||[];
    for(let i=0;i<Math.min(commands.length,LIMITS.commands);i++){
      const cmd=commands[i];let next;
      try{
        next=clone(data);const args=clone(cmd.args),type=cmd.type;
        if(!Array.isArray(args)||!((type==='set'||type==='insert')?[2,3].includes(args.length):type==='delete'?[1,2].includes(args.length):args.length===2))fail('command_arity','更新命令的参数数量不正确。');
        const parts=parsePath(cmd.parts??args[0]),found=getAt(next,parts),before=found.found?clone(found.value):null;
        if(type==='set'){
          if(!found.found)fail('path_missing','set 目标不存在；新增键请使用 insert/assign。');
          const tuple=!schema.strictSet&&isTuple(found.value),old=tuple?found.value[0]:found.value;
          let value=clone(tuple?setTupleValue(found.value,args.at(-1)):args.at(-1));
          const expected=tuple?setTupleValue(found.value,args[1]):args[1];
          if(args.length===3&&!equal(expected,old))diagnostics.push(diagnostic({code:'old_value_mismatch',message:'命令旧值与快照不一致；按 MVU 默认行为继续更新。'},cmd,{skipped:false,expected,actual:old,raw:cmd.raw}));
          if(typeof old==='number'&&value!==null&&(tuple||typeof value==='string')){value=Number(value);if(!Number.isFinite(value))fail('invalid_number','新值不能转换为有限数字。');}
          if(tuple){const v=found.value.slice();v[0]=value;value=v;} if(!parts.length&&!object(value))fail('state_root','stat_data 根节点必须为对象。');next=setAt(next,parts,value);
        }else if(type==='add'){
          if(!found.found)fail('path_missing','add 目标路径不存在。');
          const tuple=isTuple(found.value)&&typeof found.value[0]!=='object',old=tuple?found.value[0]:found.value,delta=args[1];
          if(typeof delta!=='number'||!Number.isFinite(delta))fail('numeric_delta','add 增量必须是有限数字。');let value;
          if(typeof old==='number')value=Number((old+delta).toPrecision(12));
          else if(typeof old==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(old)){const n=Date.parse(old)+delta;if(!Number.isFinite(n))fail('invalid_date','日期超出范围。');value=new Date(n).toISOString();}
          else fail('numeric_target','add 目标必须是数值或带时区的 ISO 日期。');
          if(typeof value==='number'&&!Number.isFinite(value))fail('invalid_number','数值增量导致溢出。');
          if(tuple){const v=found.value.slice();v[0]=value;value=v;}next=setAt(next,parts,value);
        }else if(type==='insert'){
          if(!found.found||!collection(found.value))fail('insert_container','insert 目标必须是已存在的对象或数组。');
          const target=found.value,s= schemaAt(schema,parts),v=clone(args.at(-1));
          if(Array.isArray(target)){
            if(s?.extensible!==true)fail('not_extensible','该数组未允许增删元素。');
            let index=args.length===2||args[1]==='-'?target.length:args[1];
            if(typeof index!=='number'||!Number.isSafeInteger(index)||index < -target.length||index>target.length)fail('array_index','插入索引无效。');
            if(index<0)index=Math.max(0,target.length+index);
            target.splice(index,0,applyTemplate(v,s?.template,schema));
          }else if(args.length===2){
            if(s?.extensible!==true)fail('not_extensible','该对象未允许合并新键。');if(!object(v))fail('merge_value','两参数 insert 到对象时值必须是对象。');next=setAt(next,parts,merge(target,v,'index'));
          }else{
            if(!['string','number'].includes(typeof args[1]))fail('insert_key','对象插入键必须是字符串或数字。');const k=keyCheck(String(args[1]));
            if(s?.extensible!==true&&!own(target,k))fail('not_extensible','该对象未允许新增键。');define(target,k,applyTemplate(v,s?.template,schema));
          }
        }else if(type==='delete'){
          if(!found.found)fail('path_missing','remove 目标路径不存在。');let parentParts,key,parent;
          if(args.length===1){if(!parts.length)fail('root_delete','不能删除 stat_data 根节点。');parentParts=parts.slice(0,-1);parent=getAt(next,parentParts).value;key=parts.at(-1);}
          else{parentParts=parts;parent=found.value;if(!collection(parent))fail('delete_container','remove 目标不是容器。');const v=args[1];
            if(Array.isArray(parent)){key=typeof v==='number'?v:parent.findIndex(x=>equal(x,v));}
            else{if(typeof v==='number'){if(!Number.isInteger(v))fail('array_index','对象索引必须为整数。');key=Object.keys(parent)[v];}else if(typeof v==='string')key=v;else fail('delete_key','对象删除需要键或索引。');}
          }
          if(key===undefined||!own(parent,String(key)))fail('path_missing','待删除元素不存在。');keyCheck(String(key));const s=schemaAt(schema,parentParts);
          if(Array.isArray(parent)){if(s?.extensible!==true)fail('not_extensible','该数组未允许删除元素。');const n=Number(key);if(!Number.isInteger(n)||n<0||n>=parent.length)fail('array_index','删除索引无效。');parent.splice(n,1);}
          else{if(s?.properties?.[String(key)]?.required===true||(s?.extensible!==true&&!own(s?.properties,String(key))))fail('required_key','该字段受 required 保护。');delete parent[key];}
        }else if(type==='move'){
          const to=parsePath(cmd.to??args[1]);if(!parts.length||!to.length)fail('root_move','不支持移动根变量表。');
          if(!found.found)fail('path_missing','move 来源不存在。');if(to.length>parts.length&&parts.every((p,j)=>to[j]===p))fail('move_descendant','不能把父节点移动到自身子节点。');
          if(!equal(parts,to)){
            const remove={type:'delete',args:[parts],parts},key=to.at(-1),insert={type:'insert',parts:to.slice(0,-1),args:[to.slice(0,-1),/^(0|[1-9]\d*)$/.test(key)?Number(key):key,found.value]};
            const result=applyUpdates(next,{commands:[remove,insert],diagnostics:[]},{schema});if(result.skipped||result.success!==2)fail('move_failed','move 已整体撤销：'+result.diagnostics.map(d=>d.message).join(' '));next=result.stat_data;
          }
        }else fail('unsupported_command','不支持命令：'+type);
        next=clone(next);const compiled=compileSchema(next,schema);const nextSchema=clone(compiled.schema,LIMITS.schemaDepth);next=clone(compiled.data);
        const after=getAt(next,parts);if(!equal(data,next))changes.push({type,path:parts,before,after:after.found?clone(after.value):null,reason:cmd.reason||'',offset:cmd.offset,end:cmd.end,line:cmd.line,column:cmd.column});
        data=next;schema=nextSchema;success++;
      }catch(e){skipped++;diagnostics.push(diagnostic(e,{offset:cmd.offset,end:cmd.end,line:cmd.line,column:cmd.column,block:cmd.block,patchIndex:cmd.patchIndex},{command:i,raw:cmd.raw,type:cmd.type}));}
    }
    if(commands.length>LIMITS.commands){skipped+=commands.length-LIMITS.commands;diagnostics.push(diagnostic({code:'command_limit',message:'超过 512 条的命令未执行。'}));}
    return{stat_data:data,schema,success,skipped,diagnostics,changes};
  }
  function omitMetadata(value) {
    if(Array.isArray(value))return value.map(omitMetadata);if(object(value)){const out={};for(const k of Object.keys(value))if(!k.startsWith('$'))define(out,k,omitMetadata(value[k]));return out;}return value;
  }
  function yamlFormat(value, level=0) {
    const indent='  '.repeat(level);if(!collection(value))return JSON.stringify(value);
    if(Array.isArray(value)){if(!value.length)return '[]';return value.map(v=>indent+'- '+(collection(v)?'\n'+yamlFormat(v,level+1):JSON.stringify(v))).join('\n');}
    const keys=Object.keys(value);if(!keys.length)return '{}';return keys.map(k=>indent+JSON.stringify(k)+':'+(collection(value[k])?'\n'+yamlFormat(value[k],level+1):' '+JSON.stringify(value[k]))).join('\n');
  }
  function readMacro(name,path,scopes={}) {
    const match=/^(get|format)_(message|chat|character|preset|global)_variable(_quoted)?$/i.exec(name||'');
    if(!match||match[1].toLowerCase()==='get'&&match[3])return{supported:false};
    try{
      if(typeof path!=='string')fail('path_syntax','宏路径必须是字符串。');
      const scope=match[2].toLowerCase(),decoded=path.replace(/&(amp|lt|gt|quot|#39);/g,(_,s)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"})[s]);
      const found=readPath(scopes[scope]??{},decoded);if(found.error)return{supported:true,found:false,text:'null',value:null,diagnostics:[found.error]};
      const value=found.found?omitMetadata(clone(found.value)):null;
      return{supported:true,found:found.found,scope,path:decoded,value,text:typeof value==='string'?value:match[1].toLowerCase()==='get'?JSON.stringify(value):yamlFormat(value),diagnostics:[]};
    }catch(e){return{supported:true,found:false,text:'null',value:null,diagnostics:[diagnostic(e)]};}
  }
  return Object.freeze({VERSION,LIMITS,detect,init,parseData,parseLiteral,parseYaml,parseUpdates,applyUpdates,parsePath,readPath,writePath,deletePath,isTuple,readMacro,clone});
})();
if (typeof globalThis !== 'undefined') globalThis.MvuV026 = MvuV026;
if (typeof module !== 'undefined' && module.exports) module.exports = MvuV026;


