import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { extractPlanFiles, isNamed, driftOf } from '../skills/agent-receipt/scripts/drift.js';
import { readPlanCalls } from '../skills/agent-receipt/scripts/log.js';
import { planLog, APPROVED, REJECTED } from './helpers.js';

const PLAN = '# Retry\n\n1. Read `src/webhook.js`.\n2. Edit `src/retry.js` and the files under `lib/net/`.\n3. Add `tests/retry.test.js`. See https://example.com/a/b.html and version 3.2.1, e.g. nothing.\n';

test('extractPlanFiles finds files and directories, skips urls and versions', () => {
  const f = extractPlanFiles(PLAN);
  assert.deepEqual(f.sort(), ['lib/net/', 'src/retry.js', 'src/webhook.js', 'tests/retry.test.js']);
});

test('extractPlanFiles skips bare extensions and library names, keeps real files and dotfiles', () => {
  const f = extractPlanFiles('Build it with Three.js and Node.js. Export a .glb or .html file. Edit `App.js`, index.html, .gitignore and src/main.js.');
  assert.deepEqual(f.sort(), ['.gitignore', 'App.js', 'index.html', 'src/main.js']);
  assert.deepEqual(extractPlanFiles('Call window.print and obj.method(), then edit `thing.custom` and src/a.weird.'), ['thing.custom', 'src/a.weird']);
});

test('isNamed: exact, suffix of an absolute path, basename, directory', () => {
  const p = ['src/retry.js', 'README.md', 'lib/net/'];
  assert.ok(isNamed('C:\\shop\\src\\retry.js', p));
  assert.ok(isNamed('/home/u/shop/README.md', p));
  assert.ok(isNamed('C:/shop/lib/net/http/client.js', p));
  assert.ok(!isNamed('C:/shop/src/other.js', p));
  assert.ok(!isNamed('C:/shop/mylib/net/x.js', p));
});

test('driftOf: in plan, drift, untouched, and a plan that names no files', () => {
  const call = (planFiles, edits, reads = []) => ({ planFiles, cwd: 'C:/shop', after: { edits, reads } });
  const ok = driftOf(call(['src/a.js', 'src/b.js'], ['C:/shop/src/a.js'], ['C:/shop/src/b.js']));
  assert.equal(ok.status, 'IN PLAN'); assert.deepEqual(ok.untouched, []);
  const d = driftOf(call(['src/a.js'], ['C:/shop/src/a.js', 'C:/shop/src/z.js', 'C:/shop/package.json']));
  assert.equal(d.status, 'DRIFT'); assert.deepEqual(d.outside, ['src/z.js', 'package.json']);
  const u = driftOf(call(['src/a.js', 'src/never.js'], ['C:/shop/src/a.js']));
  assert.deepEqual(u.untouched, ['src/never.js']);
  const n = driftOf(call([], ['C:/shop/x.js']));
  assert.equal(n.status, 'NO FILES NAMED');
});

test('readPlanCalls records edits and reads after an approved plan; plan-file edits are ignored', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ar-drift-'));
  const file = planLog(dir, 's1', [{ plan: PLAN, result: APPROVED, after: [
    { name: 'Read', input: { file_path: 'C:/shop/src/webhook.js' } },
    { name: 'Edit', input: { file_path: 'C:/shop/src/retry.js' } },
    { name: 'Write', input: { file_path: 'C:/shop/src/surprise.js' } },
    { name: 'Edit', input: { file_path: 'C:/x/.claude/plans/p.md' } },
  ] }, { plan: 'other', result: REJECTED, isError: true }]);
  const calls = await readPlanCalls(file);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].after.edits, ['C:/shop/src/retry.js', 'C:/shop/src/surprise.js']);
  assert.deepEqual(calls[0].after.reads, ['C:/shop/src/webhook.js']);
  const d = driftOf(calls[0]);
  assert.equal(d.status, 'DRIFT'); assert.equal(d.outside.length, 1); assert.match(d.outside[0], /src\/surprise\.js$/);
  assert.match(d.summary, /1 not in the plan/);
  assert.match(d.summary, /named but never touched/);
});
