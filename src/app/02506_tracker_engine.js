/* OD tracker engine, v0.8. Pure local calculations; no network or DOM access.
 * Definitions retain every JSON key. Runtime dictionaries are separate copies.
 * Rollover policy (OD detail unverified): a value strictly above max resets to
 * the bounded initial value, discards the overshoot and carries exactly 1.
 * A carry cycle is reported at import and its cyclic carry edges are disabled.
 * Text limits count Unicode code points; omitted maxLength uses OD's 100.
 */
const ODTracker = (() => {
  'use strict';
  const TYPES = new Set(['text','enum','multi_enum','meter','counter','boolean','time']);
  const NUMERIC = new Set(['meter','counter']);
  const DERIVED = new Set(['template','threshold','accumulate']);
  const RESERVED = new Set(['__proto__','prototype','constructor']);
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const record = o => !!o && typeof o === 'object' && !Array.isArray(o);
  const copy = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const safeKey = k => typeof k === 'string' && /^[a-z0-9_]+$/.test(k) && !RESERVED.has(k);
  const textLength = s => Array.from(s).length;
  const textLimit = f => Number.isInteger(f.maxLength) && f.maxLength >= 0 ? f.maxLength : 100;
  const fields = d => Array.isArray(d?.fields) ? d.fields.filter(f => record(f) && safeKey(f.key) && TYPES.has(f.type)) : [];
  const labelOf = f => typeof f.label === 'string' && f.label ? f.label : f.key;
  const isDerived = f => record(f.derived);
  const hasRollover = f => NUMERIC.has(f.type) && record(f.rollover) && finite(f.max);
  const warn = (log,msg) => { if (Array.isArray(log) && !log.includes(msg)) log.push(msg); };

  function bounds(f) {
    let min = finite(f.min) ? f.min : -Infinity, max = finite(f.max) ? f.max : Infinity;
    if (f.type === 'counter') { if (Number.isFinite(min)) min = Math.ceil(min); if (Number.isFinite(max)) max = Math.floor(max); }
    return {min,max};
  }
  function bounded(f,n,deferRollover=false) {
    const b = bounds(f);
    return Math.max(b.min, deferRollover && hasRollover(f) ? n : Math.min(b.max,n));
  }
  function defaultValue(f) {
    if (f.type === 'enum') return Array.isArray(f.options) && f.options.length ? f.options[0] : '';
    if (f.type === 'multi_enum') return [];
    if (f.type === 'boolean') return false;
    if (f.type === 'time') return '00:00';
    if (NUMERIC.has(f.type)) return bounded(f,0);
    return '';
  }

  function validateValue(f,value,options={}) {
    if (!record(f) || !TYPES.has(f.type)) return {valid:false,reason:'未知字段类型'};
    let v = value;
    if (f.type === 'text') {
      if (typeof v !== 'string') return {valid:false,reason:'Text 必须是字符串'};
      if (textLength(v) > textLimit(f)) return {valid:false,reason:`Text 超过 ${textLimit(f)} 个字符`};
    } else if (f.type === 'enum') {
      if (typeof v !== 'string' || !Array.isArray(f.options) || !f.options.includes(v)) return {valid:false,reason:'选项不在 options 中'};
    } else if (f.type === 'multi_enum') {
      if (!Array.isArray(v) || !Array.isArray(f.options) || v.some(x => typeof x !== 'string' || !f.options.includes(x))) return {valid:false,reason:'多选值必须是 options 的子集'};
      v = [...new Set(v)];
    } else if (NUMERIC.has(f.type)) {
      if (!finite(v)) return {valid:false,reason:'数值必须是有限数字，不能使用数字字符串'};
      if (f.type === 'counter' && !Number.isSafeInteger(v)) return {valid:false,reason:'Counter 必须是安全范围内的整数'};
      v = bounded(f,v,options.deferRollover === true);
      if (!finite(v) || (f.type === 'counter' && !Number.isSafeInteger(v))) return {valid:false,reason:'数值范围无法表示有效整数'};
    } else if (f.type === 'boolean') {
      if (typeof v !== 'boolean') return {valid:false,reason:'Boolean 必须是 true 或 false'};
    } else if (f.type === 'time') {
      if (typeof v !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)) return {valid:false,reason:'Time 必须是有效的 HH:MM（00:00—23:59）'};
    }
    return {valid:true,value:copy(v),normalized:JSON.stringify(v) !== JSON.stringify(value)};
  }

  function formatValue(v) {
    if (Array.isArray(v)) return v.map(x => typeof x === 'string' ? x : String(x)).join(', ');
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (v === null || v === undefined) return '';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  function labelsMap(definition) {
    const m = new Map();
    for (const f of fields(definition)) if (!m.has(labelOf(f))) m.set(labelOf(f),f.key);
    return m;
  }
  function substitute(text,mapper) {
    const s = String(text ?? '');
    return s.replace(/\{([^{}\r\n]+)\}/g,(whole,label,offset) => {
      // Leave {{user}} / {{char}} and all other double-brace macros alone.
      if (s[offset-1] === '{' || s[offset+whole.length] === '}') return whole;
      const value = mapper(label);
      return value === undefined ? whole : formatValue(value);
    });
  }
  function replaceLabels(text,definition,values) {
    const map = labelsMap(definition);
    return substitute(text,label => map.has(label) && own(values || {},map.get(label)) ? values[map.get(label)] : undefined);
  }
  function dependencies(f,byLabel) {
    const d = f.derived;
    if (!record(d)) return [];
    if (d.kind === 'accumulate') return Array.isArray(d.from) ? d.from : [];
    if (d.kind === 'threshold') return typeof d.from === 'string' ? [d.from] : [];
    if (d.kind === 'template') {
      const keys = [];
      substitute(d.pattern,label => { if (byLabel.has(label)) keys.push(byLabel.get(label)); return undefined; });
      return keys;
    }
    return [];
  }
  function ordered(definition,kinds,diagnostics) {
    const fs = fields(definition), byLabel = labelsMap(definition);
    const selected = fs.filter(f => record(f.derived) && kinds.has(f.derived.kind));
    const nodes = new Map(selected.map(f => [f.key,f]));
    const degrees = new Map(selected.map(f => [f.key,0])), outgoing = new Map();
    for (const f of selected) {
      for (const key of new Set(dependencies(f,byLabel))) {
        if (!nodes.has(key)) continue;
        degrees.set(f.key,degrees.get(f.key)+1);
        if (!outgoing.has(key)) outgoing.set(key,[]);
        outgoing.get(key).push(f.key);
      }
    }
    const queue = selected.filter(f => degrees.get(f.key) === 0).map(f => f.key), result = [];
    for (let i=0;i<queue.length;i++) {
      const key = queue[i]; result.push(nodes.get(key));
      for (const other of outgoing.get(key) || []) {
        degrees.set(other,degrees.get(other)-1);
        if (degrees.get(other) === 0) queue.push(other);
      }
    }
    const blocked = selected.filter(f => degrees.get(f.key) > 0).map(f => f.key);
    if (blocked.length) warn(diagnostics,`计算字段依赖存在循环；以下字段保留原值：${blocked.join(', ')}`);
    return result;
  }
  function carryCycles(definition) {
    const fs = fields(definition), byKey = new Map(fs.map(f => [f.key,f])), edges = new Map();
    for (const f of fs) if (hasRollover(f) && typeof f.rollover.carryTo === 'string' && NUMERIC.has(byKey.get(f.rollover.carryTo)?.type)) edges.set(f.key,f.rollover.carryTo);
    const visited = new Set(), cyclic = new Set();
    for (const start of edges.keys()) {
      if (visited.has(start)) continue;
      const path = [], positions = new Map();
      let node = start;
      while (edges.has(node) && !visited.has(node)) {
        if (positions.has(node)) { for (const key of path.slice(positions.get(node))) cyclic.add(key); break; }
        positions.set(node,path.length); path.push(node); node=edges.get(node);
      }
      for (const key of path) visited.add(key);
    }
    return cyclic;
  }

  function validateDefinition(input) {
    const errors=[], warnings=[];
    if (!record(input)) return {definition:null,errors:['追踪器必须是一个 JSON 对象'],warnings};
    let definition;
    try { definition=copy(input); } catch { return {definition:null,errors:['追踪器必须是可序列化的 JSON'],warnings}; }
    if (definition.ourdreamTracker !== 1) errors.push('缺少 ourdreamTracker: 1');
    if (!Array.isArray(definition.fields)) errors.push('fields 必须是数组');
    if (own(definition,'instructions') && typeof definition.instructions !== 'string') errors.push('instructions 必须是文字');
    if (own(definition,'userEditable') && typeof definition.userEditable !== 'boolean') errors.push('userEditable 必须是 true 或 false');
    const seen=new Set(), labels=new Set();
    for (const [i,f] of (Array.isArray(definition.fields) ? definition.fields : []).entries()) {
      const at=`字段 ${i+1}`;
      if (!record(f)) { errors.push(`${at} 必须是对象`); continue; }
      if (!safeKey(f.key)) errors.push(`${at} 的 key 只能含小写字母、数字、下划线，且不能是保留键`);
      if (seen.has(f.key)) errors.push(`重复的字段 key：${f.key}`); seen.add(f.key);
      if (!TYPES.has(f.type)) { errors.push(`${at} 的 type 不受支持：${String(f.type)}`); continue; }
      if (own(f,'label') && typeof f.label !== 'string') errors.push(`${at} 的 label 必须是文字`);
      if (labels.has(labelOf(f))) warnings.push(`重复的 label「${labelOf(f)}」：正文占位符使用第一个同名字段`); labels.add(labelOf(f));
      if (own(f,'guidance') && typeof f.guidance !== 'string') errors.push(`${at} 的 guidance 必须是文字`);
      if (own(f,'evidence') && !['user','character','both'].includes(f.evidence)) errors.push(`${at} 的 evidence 必须为 user、character 或 both`);
      for (const k of ['min','max']) if (own(f,k) && !finite(f[k])) errors.push(`${at} 的 ${k} 必须是有限数字`);
      if (finite(f.min) && finite(f.max) && f.min > f.max) errors.push(`${at} 的 min 不能大于 max`);
      if (f.type === 'counter' && bounds(f).min > bounds(f).max) errors.push(`${at} 的范围内没有可用整数`);
      if (own(f,'maxLength') && (!Number.isSafeInteger(f.maxLength) || f.maxLength<0)) errors.push(`${at} 的 maxLength 必须是非负整数`);
      if (['enum','multi_enum'].includes(f.type)) {
        if (!Array.isArray(f.options) || f.options.some(x => typeof x !== 'string') || (f.type === 'enum' && !f.options.length)) errors.push(`${at} 的 options 必须是有效文字选项数组`);
      }
      if (own(f,'derived')) {
        if (!record(f.derived)) errors.push(`${at} 的 derived 必须是对象`);
        else {
          const d=f.derived;
          if (!DERIVED.has(d.kind)) warnings.push(`${at} 的计算类型 ${String(d.kind)} 暂不支持：保留定义与初值，不交给状态模型`);
          if (d.kind === 'template') {
            if (f.type !== 'text' || typeof d.pattern !== 'string') errors.push(`${at} 的 template 需要 Text 类型和 pattern 文字`);
          } else if (d.kind === 'threshold') {
            if (f.type !== 'text' || typeof d.from !== 'string' || !Array.isArray(d.bands) || d.bands.some(b => !record(b) || !finite(b.upTo) || typeof b.value !== 'string') || (own(d,'above') && typeof d.above !== 'string')) errors.push(`${at} 的 threshold 结构无效`);
          } else if (d.kind === 'accumulate') {
            if (!NUMERIC.has(f.type) || !Array.isArray(d.from) || d.from.some(x => typeof x !== 'string')) errors.push(`${at} 的 accumulate 需要数值类型和 from 数组`);
          }
        }
      }
      if (own(f,'rollover')) {
        if (!record(f.rollover)) errors.push(`${at} 的 rollover 必须是对象`);
        else {
          if (!NUMERIC.has(f.type) || !finite(f.max)) warnings.push(`${at} 的 rollover 缺少数值类型或 max，将只保留定义`);
          if (own(f.rollover,'carryTo') && typeof f.rollover.carryTo !== 'string') errors.push(`${at} 的 carryTo 必须是字段 key`);
        }
      }
      if (!own(f,'initial')) warnings.push(`${at} 没有 initial，将使用该类型的空值或 0（并遵守数值范围）`);
      else {
        const checked=validateValue(f,f.initial);
        if (!checked.valid) errors.push(`${at} 的 initial 无效：${checked.reason}`);
        else if (checked.normalized) warnings.push(`${at} 的初值将按类型或 min/max 规范化；原始 JSON 保持原样`);
      }
    }
    if (!errors.length) {
      const fs=fields(definition), byKey=new Map(fs.map(f => [f.key,f])), byLabel=labelsMap(definition);
      for (const f of fs) {
        for (const key of dependencies(f,byLabel)) if (!byKey.has(key)) warnings.push(`${f.key} 引用了不存在的字段 ${key}；保留定义，无法读取的数值来源按 0 处理`);
        if (record(f.rollover) && f.rollover.carryTo && !NUMERIC.has(byKey.get(f.rollover.carryTo)?.type)) warnings.push(`${f.key} 的进位目标 ${f.rollover.carryTo} 不存在或不是数值字段，将不进位`);
      }
      ordered(definition,DERIVED,warnings);
      const cyclic=carryCycles(definition);
      if (cyclic.size) warnings.push(`进位关系存在循环：${[...cyclic].join(', ')}；循环中的进位边已停用`);
    }
    return {definition,errors,warnings};
  }
  function jsonEnvelope(text) {
    const source=String(text ?? '').replace(/^\uFEFF/,'');
    const first=source.indexOf('{'), last=source.lastIndexOf('}');
    if (first<0 || last<first) throw new Error('没有找到 JSON 对象，请粘贴完整的 07 追踪器代码。');
    const raw=source.slice(first,last+1);
    let object;
    try { object=JSON.parse(raw); } catch (e) { throw new Error(`JSON 解析失败：${e.message}`); }
    return {object,ignoredText:!!(source.slice(0,first).trim() || source.slice(last+1).trim())};
  }
  function parse(text) {
    const {object,ignoredText}=jsonEnvelope(text), checked=validateDefinition(object);
    if (checked.errors.length) {
      const error=new Error('追踪器定义无效：\n'+checked.errors.join('\n'));
      error.trackerErrors=checked.errors; throw error;
    }
    return {definition:checked.definition,ignoredText,warnings:checked.warnings};
  }
  function parseUpdates(text) {
    const {object,ignoredText}=jsonEnvelope(text);
    if (!record(object)) throw new Error('状态模型必须返回 JSON 对象。');
    let updates=object;
    if (Object.keys(object).length === 1) for (const wrapper of ['updates','changes']) if (own(object,wrapper) && record(object[wrapper])) updates=object[wrapper];
    return {updates,ignoredText};
  }
  function merge(previous,incoming,mode='replace') {
    const checked=validateDefinition(incoming);
    if (checked.errors.length) throw new Error('追踪器定义无效：\n'+checked.errors.join('\n'));
    if (mode === 'replace') return {definition:checked.definition,skipped:[],warnings:checked.warnings};
    if (mode !== 'append') throw new Error('导入模式必须是 replace 或 append。');
    const old=previous ? validateDefinition(previous) : {definition:{ourdreamTracker:1,fields:[]},errors:[],warnings:[]};
    if (old.errors.length) throw new Error('现有追踪器定义无效，无法追加。');
    const definition=old.definition, keys=new Set(definition.fields.map(f => f.key)), skipped=[];
    for (const f of checked.definition.fields) {
      if (keys.has(f.key)) { skipped.push(f.key); continue; }
      definition.fields.push(copy(f)); keys.add(f.key);
    }
    // Append changes only fields. Existing top-level instructions, permission and
    // every unknown extension remain exactly as before.
    return {definition,skipped,warnings:validateDefinition(definition).warnings};
  }
  function baseValues(definition,previous={}) {
    const result={};
    for (const f of fields(definition)) {
      let value=own(previous || {},f.key) ? previous[f.key] : (own(f,'initial') ? f.initial : defaultValue(f));
      let checked=validateValue(f,value,{deferRollover:true});
      if (!checked.valid) checked=validateValue(f,own(f,'initial') ? f.initial : defaultValue(f),{deferRollover:true});
      result[f.key]=checked.valid ? checked.value : defaultValue(f);
    }
    return result;
  }
  function computeField(f,definition,values,initializing,diagnostics) {
    const d=f.derived;
    let v;
    if (d.kind === 'template') v=replaceLabels(d.pattern,definition,values);
    else if (d.kind === 'threshold') {
      if (!finite(values[d.from])) { warn(diagnostics,`${f.key} 的 threshold 来源不是有效数值，保留原值`); return; }
      const band=d.bands.find(b => values[d.from] <= b.upTo);
      v=band ? band.value : (d.above ?? '');
    } else if (d.kind === 'accumulate' && initializing) {
      v=d.from.reduce((sum,key) => sum+(finite(values[key]) ? values[key] : 0),0);
    } else return;
    const checked=validateValue(f,v);
    if (checked.valid) values[f.key]=checked.value;
    else warn(diagnostics,`${f.key} 的本地计算结果无效，保留原值：${checked.reason}`);
  }
  function initial(definition,diagnostics=[]) {
    const values=baseValues(definition);
    for (const f of fields(definition)) if (NUMERIC.has(f.type)) values[f.key]=bounded(f,values[f.key]);
    for (const f of ordered(definition,DERIVED,diagnostics)) computeField(f,definition,values,true,diagnostics);
    return values;
  }
  function recalculate(definition,current,diagnostics=[]) {
    const values=baseValues(definition,current);
    for (const f of ordered(definition,new Set(['template','threshold']),diagnostics)) computeField(f,definition,values,false,diagnostics);
    return values;
  }
  function resetVolatile(definition,current,diagnostics=[]) {
    const values=baseValues(definition,current), starts=initial(definition,diagnostics);
    for (const f of fields(definition)) if (f.volatile === true) values[f.key]=copy(starts[f.key]);
    return recalculate(definition,values,diagnostics);
  }
  function fieldsForSide(definition,side,bothOnce=false) {
    if (!['user','character','manual','all'].includes(side)) throw new Error('状态结算侧必须是 user 或 character。');
    return fields(definition).filter(f => {
      if (isDerived(f)) return false;
      if (side === 'manual' || side === 'all') return true;
      const evidence=f.evidence || 'both';
      return evidence === side || (evidence === 'both' && !(bothOnce && side === 'character'));
    });
  }
  function applyUpdates(definition,current,updates,side='all',bothOnce=false) {
    const values=baseValues(definition,current), rejected=[], changed=[], normalized=[];
    const all=new Map(fields(definition).map(f => [f.key,f]));
    const eligible=new Set(fieldsForSide(definition,side,bothOnce).map(f => f.key));
    if (!record(updates)) return {values,rejected:[{key:'',reason:'状态模型返回的更新必须是对象'}],changed,normalized};
    for (const key of Object.keys(updates)) {
      const f=all.get(key), value=updates[key];
      if (!f) { rejected.push({key,reason:'未知字段',value:copy(value)}); continue; }
      if (!eligible.has(key)) { rejected.push({key,reason:isDerived(f) ? '计算字段只允许本地计算' : '此字段不读取本次结算侧',value:copy(value)}); continue; }
      const checked=validateValue(f,value,{deferRollover:side !== 'manual'});
      if (!checked.valid) { rejected.push({key,reason:checked.reason,value:copy(value)}); continue; }
      if (checked.normalized) normalized.push({key,value:copy(value),applied:copy(checked.value)});
      if (JSON.stringify(values[key]) !== JSON.stringify(checked.value)) changed.push(key);
      values[key]=checked.value;
    }
    return {values,rejected,changed,normalized};
  }
  function finishRound(definition,current,diagnostics=[]) {
    const values=baseValues(definition,current), before=copy(values), fs=fields(definition), byKey=new Map(fs.map(f => [f.key,f]));
    // Simultaneous accumulation: each source comes from the state before this
    // finishRound call. A caller must call finishRound once per committed turn.
    for (const f of fs) if (f.derived?.kind === 'accumulate' && NUMERIC.has(f.type)) {
      const value=(finite(before[f.key]) ? before[f.key] : 0)+f.derived.from.reduce((sum,key) => sum+(finite(before[key]) ? before[key] : 0),0);
      const checked=validateValue(f,value,{deferRollover:true});
      if (checked.valid) values[f.key]=checked.value;
      else warn(diagnostics,`${f.key} 的累加结果无效，保留原值：${checked.reason}`);
    }
    const cyclic=carryCycles(definition), rolled=new Set(), queue=fs.filter(f => NUMERIC.has(f.type)).map(f => f.key);
    if (cyclic.size) warn(diagnostics,`循环中的进位边已停用：${[...cyclic].join(', ')}`);
    for (let i=0;i<queue.length;i++) {
      const key=queue[i], f=byKey.get(key), raw=values[key], b=bounds(f);
      if (hasRollover(f) && raw>b.max && !rolled.has(key)) {
        rolled.add(key);
        const start=validateValue(f,own(f,'initial') ? f.initial : defaultValue(f));
        values[key]=start.valid ? start.value : defaultValue(f);
        const target=f.rollover.carryTo, tf=byKey.get(target);
        if (target && !cyclic.has(key) && tf && NUMERIC.has(tf.type)) {
          const next=values[target]+1;
          if (finite(next) && (tf.type !== 'counter' || Number.isSafeInteger(next))) { values[target]=next; queue.push(target); }
          else warn(diagnostics,`${target} 的进位超出可表示范围，保留原值`);
        }
      } else values[key]=bounded(f,raw);
    }
    return recalculate(definition,values,diagnostics);
  }
  function stateBlock(definition,values,characterName) {
    const title=String(characterName || 'Character');
    return `${title}'s current state — treat this as authoritative ground truth and stay consistent with it; you may reference it naturally in-character, but do not re-print it as a status block or HUD in your reply:\n`+
      fields(definition).map(f => `${labelOf(f)}: ${formatValue(values?.[f.key])}`).join('\n');
  }

  return Object.freeze({parse,parseUpdates,merge,validateDefinition,validateValue,initial,resetVolatile,applyUpdates,recalculate,finishRound,fieldsForSide,replaceLabels,stateBlock,formatValue});
})();

