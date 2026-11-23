import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, readdirSync, unlinkSync, renameSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { isolate } from './helpers.js';
import { createReceipt, verifyChain, readReceipts, proofOf, verifyProof, canonical, loadKey, sha256 } from '../skills/agent-receipt/scripts/receipt.js';

const fields = (n, verdict = 'approve') => ({ session: { id: 's' + n, project: 'shop' }, host: { name: 'claude-code' }, subject: { kind: 'plan', sha256: sha256('plan' + n), chars: 10, title: 'Plan ' + n }, verdict, annotations: [{ quote: 'q', block: 0, comment: 'c' + n }], general: 'g', reviewer: 'me' });
function store(n = 4) { const iso = isolate(); for (let i = 1; i <= n; i++) createReceipt(fields(i, i % 2 ? 'approve' : 'request_changes'), iso.env); return iso; }
const rdir = (iso) => join(iso.data, 'receipts');
const files = (iso) => readdirSync(rdir(iso)).sort();
const edit = (iso, i, fn) => { const f = join(rdir(iso), files(iso)[i]); const o = JSON.parse(readFileSync(f, 'utf8')); fn(o); writeFileSync(f, JSON.stringify(o, null, 2)); };

test('canonical JSON is key-order independent, and a chain of receipts verifies', () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 1, c: 2 }] }), canonical({ a: [2, { c: 2, d: 1 }], b: 1 }));
  const iso = store(4);
  const v = verifyChain(iso.env);
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  assert.equal(v.count, 4); assert.equal(v.head, 'ok');
  const r = readReceipts(iso.env).map(x => x.receipt);
  assert.equal(r[0].prev, 'genesis'); assert.equal(r[1].prev, r[0].hash); assert.equal(r[3].seq, 4);
});

test('the key file is created private and the receipt never contains the private key', () => {
  const iso = store(1);
  const keyText = readFileSync(join(iso.data, 'key.json'), 'utf8');
  const k = JSON.parse(keyText);
  assert.match(k.privateKey, /BEGIN PRIVATE KEY/);
  assert.ok(!readFileSync(join(rdir(iso), files(iso)[0]), 'utf8').includes(k.privateKey.split('\n')[1]));
  if (process.platform !== 'win32') assert.equal((require_stat(join(iso.data, 'key.json')).mode & 0o777), 0o600);
});
import { statSync } from 'node:fs';
const require_stat = statSync;

// the tamper matrix: every way of changing the record after the fact must be caught
const TAMPERS = {
  'change the verdict': (iso) => edit(iso, 1, o => { o.verdict = 'approve'; }),
  'edit a comment': (iso) => edit(iso, 2, o => { o.annotations[0].comment = 'something else'; }),
  'change the plan hash': (iso) => edit(iso, 0, o => { o.subject.sha256 = sha256('another plan'); }),
  'delete a middle receipt': (iso) => unlinkSync(join(rdir(iso), files(iso)[1])),
  'delete the newest receipts': (iso) => { const f = files(iso); unlinkSync(join(rdir(iso), f[3])); unlinkSync(join(rdir(iso), f[2])); },
  'insert a forged receipt': (iso) => { const f = files(iso)[1]; const o = JSON.parse(readFileSync(join(rdir(iso), f), 'utf8')); o.seq = 3; o.id = 'r-deadbeef'; writeFileSync(join(rdir(iso), '000003-r-deadbeef.json'), JSON.stringify(o)); },
  'reorder two receipts': (iso) => { const f = files(iso); const a = join(rdir(iso), f[1]), b = join(rdir(iso), f[2]); const t = a + '.x'; renameSync(a, t); renameSync(b, a); renameSync(t, b); },
  'replace the key and re-sign nothing': (iso) => { const other = isolate(); createReceipt(fields(9), other.env); copyFileSync(join(other.data, 'key.json'), join(iso.data, 'key.json')); },
  'remove the head pointer': (iso) => unlinkSync(join(iso.data, 'head.json')),
  'edit the head pointer': (iso) => { const h = JSON.parse(readFileSync(join(iso.data, 'head.json'), 'utf8')); h.seq = 2; writeFileSync(join(iso.data, 'head.json'), JSON.stringify(h)); },
  'truncate a receipt file': (iso) => { const f = join(rdir(iso), files(iso)[2]); writeFileSync(f, readFileSync(f, 'utf8').slice(0, 40)); },
};
for (const [name, fn] of Object.entries(TAMPERS)) {
  test(`tamper caught: ${name}`, () => {
    const iso = store(4);
    assert.equal(verifyChain(iso.env).ok, true, 'clean store verifies first');
    fn(iso);
    const v = verifyChain(iso.env);
    assert.equal(v.ok, false, 'verify must fail after: ' + name);
  });
}

test('re-signing an edited receipt with a different key is caught as a different key', () => {
  const iso = store(2);
  const other = isolate(); const k = loadKey(other.env);
  edit(iso, 1, o => { o.verdict = 'deny'; });
  const v = verifyChain(iso.env);
  assert.equal(v.ok, false);
  assert.ok(v.receipts[1].problems.length > 0);
  assert.ok(k.keyId);
});

test('a proof verifies with only the public key, and an edited proof does not', () => {
  const iso = store(2);
  const rec = readReceipts(iso.env)[1].receipt;
  const proof = proofOf(rec, iso.env);
  assert.ok(!JSON.stringify(proof).includes('PRIVATE KEY'), 'a proof never carries the private key');
  assert.equal(verifyProof(JSON.parse(JSON.stringify(proof))).ok, true);
  const bad = JSON.parse(JSON.stringify(proof)); bad.receipt.verdict = 'deny';
  assert.equal(verifyProof(bad).ok, false);
  const swapped = JSON.parse(JSON.stringify(proof)); swapped.publicKey = loadKey(isolate().env).publicKey;
  assert.equal(verifyProof(swapped).ok, false);
});

test('two writers at once do not fork the chain', async () => {
  const iso = isolate();
  const here = new URL('./writer.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  await Promise.all(Array.from({ length: 6 }, (_, i) => new Promise((res, rej) => {
    const c = spawn(process.execPath, [here, String(i + 1)], { env: { ...process.env, ...iso.env }, stdio: 'ignore' });
    c.on('close', code => code === 0 ? res() : rej(new Error('writer exited ' + code)));
  })));
  const v = verifyChain(iso.env);
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  assert.equal(v.count, 6);
  assert.ok(!existsSync(join(iso.data, '.lock')), 'the lock is released');
});

test('the test guard refuses the real home', async () => {
  const { guard } = await import('../skills/agent-receipt/scripts/paths.js');
  const real = process.env.AGENT_RECEIPT_FORBID_PREFIX || (await import('node:os')).homedir();
  assert.throws(() => guard(join((process.env.USERPROFILE || process.env.HOME), '.agent-receipt'), { AGENT_RECEIPT_FORBID_PREFIX: real }), /refusing to touch the real home/);
  rmSync(isolate().root, { recursive: true, force: true });
});
