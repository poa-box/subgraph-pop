const test = require('node:test');
const assert = require('node:assert/strict');
const { dockerArgs, assertTestResults, checkAsset } = require('./run-matchstick-ci.cjs');

test('Docker invocation is noninteractive, uses a digest pin and no network or credentials', () => {
  const args = dockerArgs('/runner/source', '/runner/binary', 1001, 1001);
  assert.ok(args.includes('--network=none'));
  assert.deepEqual(args.filter(x => ['-t', '-i', '-it', '--privileged'].includes(x)), []);
  assert.deepEqual(args.slice(args.indexOf('--env'), args.indexOf('--env') + 2), ['--env', 'HOME=/tmp']);
  assert.ok(args.includes('/runner/binary:/matchstick:ro'));
  assert.match(args.at(-2), /^node:20-bookworm@sha256:[a-f0-9]{64}$/);
});
test('requires actual nonzero test success and refuses a failing process', () => {
  assert.equal(assertTestResults('All 79 tests passed! 😎', '', 0), 79);
  assert.equal(assertTestResults('\x1b[32mAll 1 test passed!\x1b[0m', '', 0), 1);
  for (const text of ['', 'All 0 tests passed!', 'Unsupported platform: Linux x64 26']) {
    assert.throws(() => assertTestResults(text, '', 0), /nonzero/);
  }
  assert.throws(() => assertTestResults('All 79 tests passed!', '', 1), /failed/);
});
test('rejects altered or empty binaries', () => {
  for (const data of [Buffer.alloc(0), Buffer.from('wrong')]) {
    assert.throws(() => checkAsset(data), /digest mismatch/);
  }
});
