const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = readFileSync(process.env.MIZUKI_HTML || path.join(__dirname, '../../../release/index.html'), 'utf8');
const script = html.match(/const MvuV026 = \(\(\) => \{[\s\S]+?globalThis\.MvuV026 = MvuV026;/)?.[0];
assert.ok(script, 'The release must include the MVU interpreter');
const runtime = {};
vm.runInNewContext(script, runtime);
const mvu = runtime.MvuV026;

for (const [initial, oldValue, newValue, wanted] of [
  ['旧', ['旧'], ['新'], '新'],
  ['旧', ['旧', '旧说明'], ['新', '外部说明'], '新'],
  ['旧', [['旧'], '旧说明'], [['新'], '外部说明'], '新'],
  [['旧'], ['旧'], ['新'], ['新']],
  [['旧'], ['旧', '旧说明'], ['新', '外部说明'], ['新']],
  [['旧'], [['旧'], '旧说明'], [['新'], '外部说明'], ['新']],
  [['旧', '第二个'], ['旧', '第二个'], ['新', '另一个'], ['新', '另一个']]
]) {
  const original = {status: [initial, '保留说明']};
  const updates = `<UpdateVariable>_.set('status', ${JSON.stringify(oldValue)}, ${JSON.stringify(newValue)});</UpdateVariable>`;
  const result = mvu.applyUpdates(original, updates);
  assert.equal(result.success, 1);
  assert.equal(result.diagnostics.length, 0);
  assert.equal(JSON.stringify(result.stat_data.status), JSON.stringify([wanted, '保留说明']));
  assert.deepEqual(original.status, [initial, '保留说明']);
}
const mismatch = mvu.applyUpdates({status: ['旧', '保留说明']}, `<UpdateVariable>_.set('status', ['错'], ['新']);</UpdateVariable>`);
assert.equal(mismatch.diagnostics[0].code, 'old_value_mismatch');
assert.equal(mismatch.stat_data.status[1], '保留说明');
console.log('PASS MVU tuple normalization through the final release interpreter');
