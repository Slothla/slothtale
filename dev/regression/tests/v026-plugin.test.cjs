/* Contract tests for the independently implemented optional plugin. Browser
 * integration is separate: these host stubs test mapping and failure behavior. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const pack = path.resolve(__dirname, '../../../plugins-v026');
const { install } = require(path.join(pack, 'mizuki-tavern-helper.js'));
const lodash = require(path.join(pack, 'lodash-4.18.1.js'));
const copy = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(options = {}) {
  const messages = options.messages || [
    { id: 'm0', index: 0, role: 'assistant', name: 'Lina', content: '合成开场白', createdAt: 1, isGreeting: true },
    { id: 'm1', index: 1, role: 'user', name: '测试者', content: '散步', createdAt: 2 },
    { id: 'm2', index: 2, role: 'assistant', name: 'Lina', content: '合成回复', createdAt: 3 }
  ];
  const snapshots = new Map(messages.map(m => [m.id, { count: m.index, stat_data: { Lina: { stamina: [80 - m.index, '0–100'], mood: 'calm' } }, list: [1, 2, 3] }]));
  let global = { theme: 'green', count: 99, list: ['global'] };
  const current = own(options, 'current') ? options.current : 'm0';
  const callbacks = new Map();
  const calls = [];
  const logs = [];
  const receipts = new Map();
  let injectionCount = 0;
  const host = {};
  function def(name, fn) { host[name] = async (...args) => { calls.push({ method: name, args: copy(args) }); return fn(...args); }; }
  const latest = () => messages.at(-1);
  const scopeId = scope => typeof scope === 'object' ? scope.messageId : (current || latest()?.id);
  def('getMessages', opts => {
    const list = own(opts, 'last') ? messages.slice(-opts.last) : messages.filter(m => m.index >= opts.from && m.index <= opts.to);
    return copy(list);
  });
  def('getMessage', id => copy(messages.find(m => m.id === id) || null));
  def('getCurrentMessageId', () => current);
  def('getVariables', scope => copy(scope === 'global' ? global : snapshots.get(scopeId(scope)) || {}));
  def('setVariables', (scope, data, config) => {
    assert.deepEqual(config, { replace: true });
    if (scope === 'global') global = copy(data); else snapshots.set(latest().id, copy(data));
    return { ok: true };
  });
  def('deleteVariable', (scope, variablePath) => {
    const data = scope === 'global' ? global : snapshots.get(latest().id);
    lodash.unset(data, variablePath);
    return { deleted: true };
  });
  host.on = async (name, fn) => {
    if (!callbacks.has(name)) callbacks.set(name, new Set());
    callbacks.get(name).add(fn);
    return () => callbacks.get(name).delete(fn);
  };
  const emit = async (name, data) => {
    for (const fn of callbacks.get(name) || []) fn(copy(data));
    await tick();
  };
  def('substituteMacros', text => text.replace(/\{\{char\}\}/g, 'Lina'));
  def('toast', () => ({ shown: true }));
  def('getCharacter', () => ({ name: 'Lina', description: '成年合成角色', character_book: { entries: [] } }));
  def('editMessage', (id, content) => {
    if (!options.allowHistory) throw Object.assign(new Error('HISTORY_DENIED'), { code: 'PERMISSION_DENIED' });
    messages.find(m => m.id === id).content = content;
    return { edited: true };
  });
  def('deleteMessage', id => {
    if (!options.allowHistory) throw Object.assign(new Error('HISTORY_DENIED'), { code: 'PERMISSION_DENIED' });
    const index = messages.findIndex(m => m.id === id); messages.splice(index, 1);
    messages.forEach((m, i) => { m.index = i; });
    return { deleted: true };
  });
  def('injectPrompt', (content, position) => {
    if (!options.allowInject) throw Object.assign(new Error('INJECTION_DENIED'), { code: 'PERMISSION_DENIED' });
    if (options.failSecondInjection && injectionCount === 1) throw new Error('SECOND_INJECTION_FAILED');
    const id = 'receipt-' + (++injectionCount); receipts.set(id, { content, ...position }); return { id };
  });
  def('removeInjection', id => ({ removed: receipts.delete(id) }));
  let requestCount = 0;
  const gen = async () => {
    if (!options.allowGenerate) throw Object.assign(new Error('GENERATE_DENIED'), { code: 'PERMISSION_DENIED' });
    const requestId = 'request-' + (++requestCount);
    if (options.earlyGeneration) {
      await emit('generation_ended', { requestId, status: 'success', messageId: latest().id, index: latest().index });
    }
    return { started: true, requestId };
  };
  def('generate', gen); def('sendMessage', gen);
  def('runCommand', command => {
    if (command === '/echo synthetic') return 'synthetic';
    throw new Error('UNKNOWN_COMMAND');
  });
  const root = { jQuery: { fn: { jquery: '3.7.1' } }, _: lodash, setTimeout, clearTimeout,
    console: { warn: line => logs.push(line), error: line => logs.push(line) }, addEventListener() {} };
  const api = install(root, host, { generationTimeoutMs: options.generationTimeoutMs || 1000 });
  return { api, root, host, calls, logs, messages, snapshots, receipts, callbacks, emit, getGlobal: () => global };
}
function own(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
function count(f, method) { return f.calls.filter(c => c.method === method).length; }
function expectCode(code) { return error => error && error.code === code; }

test('three independent manifests and exact complete npm bytes carry source and MIT notices', () => {
  const provenance = JSON.parse(fs.readFileSync(path.join(pack, 'dependency-sources.json')));
  for (const source of provenance.sources) {
    const bytes = fs.readFileSync(path.join(pack, source.file));
    const split = bytes.indexOf(Buffer.from('*/\n')) + 3;
    const manifest = JSON.parse(bytes.subarray(0, split).toString().replace(/^\/\* mizuki-plugin\s*/, '').replace(/\*\/\s*$/, ''));
    assert.equal(manifest.id, source.package); assert.equal(manifest.version, source.version); assert.equal(manifest.license, 'MIT');
    assert.equal(crypto.createHash('sha256').update(bytes.subarray(split)).digest('hex'), source.sourceSha256);
    assert.equal(bytes.length - split, source.sourceBytes);
    assert(source.sourceBytes > 70000, 'the dependency is a full distribution, not a local imitation');
  }
  const helper = fs.readFileSync(path.join(pack, 'mizuki-tavern-helper.js'), 'utf8');
  const manifest = JSON.parse(helper.match(/^\/\* mizuki-plugin\s*([\s\S]*?)\*\//)[1]);
  assert.deepEqual(manifest.requires, ['jquery', 'lodash']);
  assert.deepEqual(manifest.provides, ['tavern-helper']);
  const notices = fs.readFileSync(path.join(pack, 'THIRD_PARTY_NOTICES.txt'), 'utf8');
  assert.match(notices, /PolyForm Noncommercial 1\.0\.0/); assert.match(notices, /OpenJS Foundation/); assert.match(notices, /Based on Underscore\.js, copyright Jeremy Ashkenas/);
});

test('installation supplies global and TavernHelper APIs only after dependency checks', async () => {
  const f = fixture(); await f.api.ready;
  assert.equal(f.root.getVariables, f.api.getVariables); assert.equal(f.root.tavern_events, f.api.tavern_events);
  assert.equal(install(f.root, f.host), f.api);
  assert.throws(() => install({ console: { warn() {} } }, f.host), expectCode('DEPENDENCY_REQUIRED'));
  assert.throws(() => f.api.registerVariableSchema({}), expectCode('UNSUPPORTED_API'));
  assert.equal(f.root.Mvu, undefined);
});

test('reads respect current snapshot and explicit latest / negative message indices', async () => {
  const f = fixture();
  assert.equal((await f.api.getVariables({ type: 'chat' })).count, 0);
  assert.equal((await f.api.getVariables({ type: 'message' })).count, 2);
  assert.equal((await f.api.getVariables({ type: 'message', message_id: -2 })).count, 1);
  assert.equal((await f.api.getVariables({ type: 'message', message_id: 0 })).count, 0);
  const data = await f.api.getVariables({ type: 'global' }); data.count = -100;
  assert.equal(f.getGlobal().count, 99);
  await assert.rejects(f.api.getVariables({ type: 'preset' }), expectCode('UNSUPPORTED_SCOPE'));
  await assert.rejects(f.api.getVariables({ type: 'message', message_id: 30 }), expectCode('MESSAGE_OUT_OF_RANGE'));
});

test('mutations read the latest snapshot, serialize local async updates and preserve tuple descriptions', async () => {
  const f = fixture();
  await Promise.all([
    f.api.updateVariablesWith(async data => { await tick(); data.count += 1; data.stat_data.Lina.stamina[0] = 70; return data; }, { type: 'chat' }),
    f.api.updateVariablesWith(data => { data.count += 10; return data; }, { type: 'chat' })
  ]);
  assert.equal(f.snapshots.get('m2').count, 13);
  assert.deepEqual(f.snapshots.get('m2').stat_data.Lina.stamina, [70, '0–100']);
  assert.equal(f.snapshots.get('m0').count, 0);
  const reads = f.calls.filter(c => c.method === 'getVariables');
  assert(reads.every(c => c.args[0].messageId === 'm2'));
});

test('replace is a single atomic host operation; merge overwrites arrays and insert preserves existing values', async () => {
  const f = fixture();
  await f.api.replaceVariables({ object: { keep: 1 }, list: [1, 2] }, { type: 'chat' });
  assert.equal(count(f, 'deleteVariable'), 0); assert.equal(count(f, 'setVariables'), 1);
  assert.deepEqual(f.snapshots.get('m2'), { object: { keep: 1 }, list: [1, 2] });
  await f.api.insertOrAssignVariables({ object: { add: 2 }, list: [9] }, { type: 'chat' });
  assert.deepEqual(f.snapshots.get('m2'), { object: { keep: 1, add: 2 }, list: [9] });
  const next = await f.api.insertVariables({ object: { keep: 100, new: 3 }, list: [8, 7] }, { type: 'chat' });
  assert.deepEqual(next, { object: { keep: 1, add: 2, new: 3 }, list: [9] });
});

test('historical writes, prototype paths and non-JSON values fail before any host mutation', async () => {
  const f = fixture();
  await assert.rejects(f.api.replaceVariables({ bad: true }, { type: 'message', message_id: 0 }), expectCode('HISTORICAL_VARIABLE_WRITE'));
  assert.throws(() => f.api.deleteVariable('stat_data.__proto__.polluted', { type: 'chat' }), expectCode('UNSAFE_PATH'));
  assert.throws(() => f.api.replaceVariables(JSON.parse('{"nested":{"constructor":{"prototype":{"polluted":true}}}}'), { type: 'chat' }), expectCode('UNSAFE_KEY'));
  assert.throws(() => f.api.replaceVariables({ bad: Infinity }, { type: 'chat' }), expectCode('NON_JSON_VALUE'));
  assert.equal(count(f, 'setVariables'), 0); assert.equal(count(f, 'deleteVariable'), 0); assert.equal({}.polluted, undefined);
});

test('deleteVariable reports existence and getAllVariables merges accessible tables without aliases', async () => {
  const f = fixture();
  const result = await f.api.deleteVariable('stat_data.Lina.mood', { type: 'chat' });
  assert.equal(result.delete_occurred, true); assert.equal(result.variables.stat_data.Lina.mood, undefined);
  assert.equal(f.snapshots.get('m0').stat_data.Lina.mood, 'calm');
  assert.equal((await f.api.deleteVariable('not.present', { type: 'chat' })).delete_occurred, false);
  assert.equal(count(f, 'deleteVariable'), 1);
  const all = await f.api.getAllVariables(); assert.equal(all.count, 0); assert.equal(all.theme, 'green'); assert.deepEqual(all.list, [1, 2, 3]);
  all.list[0] = 99; assert.equal(f.snapshots.get('m0').list[0], 1);
});

test('message ranges use logical indices, reject large/swipe reads and expose only documented safe projection', async () => {
  const f = fixture();
  assert.equal(await f.api.getCurrentMessageId(), 0); assert.equal(await f.api.getLastMessageId(), 2);
  const messages = await f.api.getChatMessages('0-{{lastMessageId}}', { role: 'assistant' });
  assert.deepEqual(messages.map(m => m.message_id), [0, 2]);
  assert.deepEqual(Object.keys(messages[0]).sort(), ['data', 'extra', 'is_hidden', 'message', 'message_id', 'name', 'role']);
  assert.deepEqual(messages[0].data, {}); assert.deepEqual(messages[0].extra, {});
  assert.deepEqual((await f.api.getChatMessages('-2--1')).map(m => m.message_id), [1, 2]);
  await assert.rejects(f.api.getChatMessages(0, { include_swipes: true }), expectCode('UNSUPPORTED_MESSAGE_OPTION'));
  const long = fixture({ messages: Array.from({ length: 205 }, (_, i) => ({ id: 'long-' + i, index: i, role: 'assistant', content: 'synthetic' })) });
  await assert.rejects(long.api.getChatMessages('0-204'), expectCode('MESSAGE_RANGE_LIMIT'));
  assert.equal((await long.api.getChatMessages('5-204')).length, 200);
  const empty = fixture({ messages: [], current: null }); assert.deepEqual(await empty.api.getChatMessages(-1), []); assert.equal(await empty.api.getLastMessageId(), -1);
  await assert.rejects(empty.api.getCurrentMessageId(), expectCode('NOT_MESSAGE_FRONTEND'));
});

test('history mutations resolve all indices before deleting and preserve host denials', async () => {
  const f = fixture({ allowHistory: true });
  await f.api.setChatMessages([{ message_id: -1, message: '新合成回复' }]);
  assert.equal(f.messages[2].content, '新合成回复');
  await assert.rejects(f.api.setChatMessages([{ message_id: 0, message: 'must not run' }, { message_id: 1, role: 'assistant' }]), expectCode('UNSUPPORTED_MESSAGE_UPDATE'));
  assert.equal(f.messages[0].content, '合成开场白');
  await f.api.deleteChatMessages([0, 1]); assert.deepEqual(f.messages.map(m => m.id), ['m2']);
  assert.deepEqual(f.calls.filter(c => c.method === 'deleteMessage').map(c => c.args[0]), ['m1', 'm0']);
  const denied = fixture(); await assert.rejects(denied.api.setChatMessages([{ message_id: -1, message: 'x' }]), expectCode('PERMISSION_DENIED'));
  assert.equal(denied.messages.at(-1).content, '合成回复');
});

test('event mapping supports ordered deduplicated/once listeners, cleanup and numeric message ids', async () => {
  const f = fixture(); await f.api.ready;
  const seen = []; const repeated = id => seen.push('repeat:' + id);
  f.api.eventOn(f.api.tavern_events.MESSAGE_RECEIVED, repeated);
  f.api.eventOn(f.api.tavern_events.MESSAGE_RECEIVED, repeated);
  const stop = f.api.eventOnce(f.api.tavern_events.MESSAGE_RECEIVED, id => seen.push('once:' + id));
  f.api.eventMakeFirst(f.api.tavern_events.MESSAGE_RECEIVED, id => seen.push('first:' + id));
  await f.emit('message_received', { id: 'm2', index: 2 });
  await f.emit('message_received', { id: 'm2', index: 2 });
  assert.deepEqual(seen, ['first:2', 'repeat:2', 'once:2', 'first:2', 'repeat:2']); stop.stop();
  let edited; f.api.eventOn(f.api.tavern_events.MESSAGE_UPDATED, id => { edited = id; });
  await f.emit('message_edited', { id: 'm1', index: 1 }); assert.equal(edited, 1);
  let chat; f.api.eventOn(f.api.tavern_events.CHAT_CHANGED, id => { chat = id; });
  await f.emit('chat_changed', { chatId: 'safe-chat' }); assert.equal(chat, 'safe-chat');
  f.api.eventClearListener(repeated); f.api.eventClearEvent(f.api.tavern_events.MESSAGE_RECEIVED);
  assert.equal(f.api.tavern_events.CHAT_CHANGED, 'chat_id_changed');
});

test('custom events remain local and cannot forge paid/system events; teardown unregisters the bridge', async () => {
  const f = fixture(); await f.api.ready;
  let value = 0; f.api.eventOn('synthetic_custom', n => { value = n; });
  await f.api.eventEmitAndWait('synthetic_custom', 8); assert.equal(value, 8);
  await assert.rejects(f.api.eventEmit('generation_started', {}), expectCode('SYSTEM_EVENT_READONLY'));
  assert.equal(count(f, 'generate'), 0); f.api.dispose();
  assert([...f.callbacks.values()].every(s => s.size === 0));
  await assert.rejects(f.api.getVariables({ type: 'chat' }), expectCode('DISPOSED'));
});

test('unsupported generate options and persistent injection fail before privileged calls', async () => {
  const f = fixture();
  await assert.rejects(f.api.generate({ custom_api: { key: 'synthetic-secret', url: 'https://invalid.example' } }), expectCode('UNSUPPORTED_GENERATE_OPTION'));
  await assert.rejects(f.api.generate({ overrides: { chat_history: [] } }), expectCode('UNSUPPORTED_GENERATE_OPTION'));
  await assert.rejects(f.api.generate({ should_stream: true }), expectCode('UNSUPPORTED_GENERATE_MODE'));
  await assert.rejects(f.api.injectPrompts([{ id: 'x', content: 'x' }]), expectCode('PERSISTENT_INJECTION_UNSUPPORTED'));
  await assert.rejects(f.api.injectPrompts([{ id: 'x', content: 'x', role: 'user' }], { once: true }), expectCode('UNSUPPORTED_INJECTION_ROLE'));
  assert.equal(count(f, 'generate'), 0); assert.equal(count(f, 'sendMessage'), 0); assert.equal(count(f, 'injectPrompt'), 0);
});

test('generate preserves permission denial and awaits the matching request completion, not the ACK', async () => {
  const denied = fixture(); await assert.rejects(denied.api.generate({ user_input: '合成发言' }), expectCode('PERMISSION_DENIED'));
  assert.equal(count(denied, 'sendMessage'), 1); assert.equal(count(denied, 'generate'), 0);
  const f = fixture({ allowGenerate: true }); await f.api.ready;
  let settled = false; const result = f.api.generate({ user_input: 'synthetic', generation_id: 'chosen' }).then(text => { settled = true; return text; });
  await tick(); assert.equal(settled, false);
  await f.emit('generation_ended', { requestId: 'unrelated', status: 'success', messageId: 'm0' }); assert.equal(settled, false);
  await f.emit('generation_ended', { requestId: 'request-1', status: 'success', messageId: 'm2' });
  assert.equal(await result, '合成回复');
});

test('generation completion arriving before ACK is buffered and failed status never returns a stale message', async () => {
  const early = fixture({ allowGenerate: true, earlyGeneration: true });
  let ended; early.api.eventOn(early.api.iframe_events.GENERATION_ENDED, (text, id) => { ended = [text, id]; });
  assert.equal(await early.api.generate({ generation_id: 'early' }), '合成回复'); assert.deepEqual(ended, ['合成回复', 'early']);
  const failed = fixture({ allowGenerate: true }); const result = failed.api.generate(); await tick();
  const rejection = assert.rejects(result, expectCode('GENERATION_FAILED'));
  await failed.emit('generation_ended', { requestId: 'request-1', status: 'failed', messageId: 'm2' }); await rejection;
  const timeout = fixture({ allowGenerate: true, generationTimeoutMs: 15 });
  await assert.rejects(timeout.api.generate(), expectCode('GENERATION_WAIT_TIMEOUT'));
});

test('one-shot injection maps depth only to D order, rolls back partial batches and removes only own ids', async () => {
  const f = fixture({ allowInject: true });
  const handle = await f.api.injectPrompts([{ id: 'a', content: '合成注入', depth: 2, role: 'system', position: 'in_chat' }, { id: 'skip', content: 'skip', filter: () => false }], { once: true });
  assert.deepEqual([...f.receipts.values()], [{ content: '合成注入', position: -2 }]);
  await f.api.uninjectPrompts(['someone-elses-id']); assert.equal(f.receipts.size, 1);
  await handle.uninject(); assert.equal(f.receipts.size, 0);
  const fail = fixture({ allowInject: true, failSecondInjection: true });
  await assert.rejects(fail.api.injectPrompts([{ id: 'a', content: 'one' }, { id: 'b', content: 'two' }], { once: true }), /SECOND_INJECTION_FAILED/);
  assert.equal(fail.receipts.size, 0); assert.equal(count(fail, 'removeInjection'), 1);
});

test('failed generation removes its pending own injection and does not retry through a different paid API', async () => {
  const f = fixture({ allowInject: true });
  await assert.rejects(f.api.generate({ injects: [{ content: 'synthetic', role: 'system', depth: 0, position: 'in_chat' }] }), expectCode('PERMISSION_DENIED'));
  assert.equal(f.receipts.size, 0); assert.equal(count(f, 'generate'), 1); assert.equal(count(f, 'sendMessage'), 0);
});

test('slash commands only delegate to the strict host executor; unknown commands never become chat', async () => {
  const f = fixture(); assert.equal(await f.api.triggerSlash('/echo synthetic'), 'synthetic');
  await assert.rejects(f.api.triggerSlash('/unknown must-not-send'), /UNKNOWN_COMMAND/);
  await assert.rejects(f.api.triggerSlash('ordinary text'), expectCode('COMMAND_REQUIRED'));
  assert.equal(count(f, 'sendMessage'), 0); assert.equal(count(f, 'generate'), 0);
  assert(f.logs.some(line => line.includes('UNKNOWN_COMMAND')));
});

test('official macro spelling and alias call the readonly host; toastr remains plain text', async () => {
  const f = fixture(); assert.equal(await f.api.substitudeMacros('{{char}}'), 'Lina');
  assert.equal(await f.api.substituteMacros('{{char}}'), 'Lina');
  for (const level of ['info','success','warning','error']) {
    await f.api.toastr[level]('<img src=x>', '合成提示');
    const {args}=f.calls.filter(c=>c.method==='toast').at(-1);
    assert.deepEqual(args,['\x1ftoast:'+level+'\x1f合成提示：<img src=x>']);
  }
  await f.api.toastr.warning('甲'.repeat(4000),'合成提示');
  const {args}=f.calls.filter(c=>c.method==='toast').at(-1);
  assert.equal(args.length,1);
  assert.equal(args[0].length,1000);
  assert.ok(args[0].startsWith('\x1ftoast:warning\x1f'));
  assert.equal((await f.api.getCharacter()).name, 'Lina');
  await assert.rejects(f.api.getCharacter('other'), expectCode('OTHER_CHARACTER_DENIED'));
});
