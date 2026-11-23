// Benchmark 1 and 2 of PREREGISTRATION.md: tamper detection (200 seeded trials, 8 edit types, plus the out-of-scope stolen-key attack) and overhead.
//   node benchmarks/tamper.js [--json]

import { mkdtempSync, readFileSync, writeFileSync, readdirSync, unlinkSync, renameSync, copyFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createReceipt, verifyChain, loadKey, sha256, canonical } from '../skills/agent-receipt/scripts/receipt.js';
import { createHash, sign } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', 'skills', 'agent-receipt', 'scripts', 'agent-receipt.js');
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry32(20261123);
const ri = (n) => Math.floor(rnd() * n);
const VERDICTS = ['approve', 'request_changes', 'deny'];

function makeStore(n) {
  const root = mkdtempSync(join(tmpdir(), 'ar-bench-'));
  const env = { ...process.env, HOME: root, USERPROFILE: root, AGENT_RECEIPT_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'c') };
  for (let i = 0; i < n; i++) createReceipt({ session: { id: 's' + i, project: 'p' }, host: { name: 'claude-code' }, subject: { kind: 'plan', sha256: sha256('plan' + i + ri(1e9)), chars: 10, title: 'Plan ' + i }, verdict: VERDICTS[ri(3)], annotations: [{ quote: 'q' + ri(99), block: 0, comment: 'c' + ri(1e6) }], general: 'g' + ri(1e6), reviewer: 'me' }, env);
  const rdir = join(root, 'data', 'receipts');
  return { root, env, rdir, files: () => readdirSync(rdir).sort() };
}
const edit = (s, i, fn) => { const f = join(s.rdir, s.files()[i]); const o = JSON.parse(readFileSync(f, 'utf8')); fn(o); writeFileSync(f, JSON.stringify(o, null, 2)); };

const EDITS = [
  ['change a verdict', (s) => edit(s, ri(s.files().length), o => { o.verdict = VERDICTS[(VERDICTS.indexOf(o.verdict) + 1 + ri(2)) % 3]; })],
  ['edit a comment', (s) => edit(s, ri(s.files().length), o => { o.annotations[0].comment += ' (edited)'; })],
  ['change the plan hash', (s) => edit(s, ri(s.files().length), o => { o.subject.sha256 = sha256('other' + ri(1e9)); })],
  ['delete a middle receipt', (s) => { const f = s.files(); unlinkSync(join(s.rdir, f[1 + ri(f.length - 2)])); }],
  ['delete the newest receipt(s)', (s) => { const f = s.files(); const k = 1 + ri(Math.min(2, f.length - 1)); for (let i = 0; i < k; i++) unlinkSync(join(s.rdir, f[f.length - 1 - i])); }],
  ['insert a forged receipt', (s) => { const f = s.files(); const src = f[ri(f.length - 1)]; const o = JSON.parse(readFileSync(join(s.rdir, src), 'utf8')); const at = 1 + ri(f.length); o.seq = at; o.id = 'r-' + ri(1e9).toString(16).padStart(8, '0').slice(0, 8); writeFileSync(join(s.rdir, String(at).padStart(6, '0') + '-' + o.id + '.json'), JSON.stringify(o)); }],
  ['swap two receipts', (s) => { const f = s.files(); const i = ri(f.length - 1); const a = join(s.rdir, f[i]), b = join(s.rdir, f[i + 1]), t = a + '.x'; renameSync(a, t); renameSync(b, a); renameSync(t, b); }],
  ['replace the key', (s) => { const o = makeStore(1); copyFileSync(join(o.root, 'data', 'key.json'), join(s.root, 'data', 'key.json')); rmSync(o.root, { recursive: true, force: true }); }],
];

// out of scope: the attacker has the private key and rewrites the whole chain consistently
function stolenKeyForge(s) {
  const key = loadKey(s.env);
  const f = s.files();
  let prev = 'genesis';
  f.forEach((name, i) => {
    const p = join(s.rdir, name);
    const o = JSON.parse(readFileSync(p, 'utf8'));
    if (i === 0) o.verdict = o.verdict === 'deny' ? 'approve' : 'deny';
    const { hash, sig, ...body } = o;
    body.prev = prev;
    const h = sha256(canonical(body));
    const out = { ...body, hash: h, sig: sign(null, Buffer.from(h, 'hex'), key.priv).toString('base64') };
    writeFileSync(p, JSON.stringify(out, null, 2));
    prev = h;
  });
  const last = JSON.parse(readFileSync(join(s.rdir, f[f.length - 1]), 'utf8'));
  const hb = { seq: last.seq, hash: last.hash, keyId: last.keyId };
  writeFileSync(join(s.root, 'data', 'head.json'), JSON.stringify({ ...hb, sig: sign(null, Buffer.from(sha256(canonical(hb)), 'hex'), key.priv).toString('base64') }));
}

const per = Object.fromEntries(EDITS.map(([n]) => [n, { trials: 0, caught: 0 }]));
let trials = 0, caught = 0;
for (let t = 0; t < 200; t++) {
  const s = makeStore(3 + ri(6));
  if (!verifyChain(s.env).ok) throw new Error('a clean store failed to verify: the benchmark itself is broken');
  const [name, fn] = EDITS[ri(EDITS.length)];
  fn(s);
  const ok = verifyChain(s.env).ok;
  per[name].trials++; trials++;
  if (!ok) { per[name].caught++; caught++; }
  rmSync(s.root, { recursive: true, force: true });
}
let forged = 0, forgedTrials = 20;
for (let t = 0; t < forgedTrials; t++) { const s = makeStore(3 + ri(6)); stolenKeyForge(s); if (!verifyChain(s.env).ok) forged++; rmSync(s.root, { recursive: true, force: true }); }

// overhead
const ms = (a) => a.sort((x, y) => x - y);
const med = (a) => ms(a)[Math.floor(a.length / 2)];
const store = makeStore(0);
const times = [];
for (let i = 0; i < 200; i++) { const t0 = process.hrtime.bigint(); createReceipt({ session: { id: 'x', project: 'p' }, host: { name: 'claude-code' }, subject: { kind: 'plan', sha256: sha256('p' + i), chars: 1, title: 't' }, verdict: 'approve', annotations: [], general: '', reviewer: 'me' }, store.env); times.push(Number(process.hrtime.bigint() - t0) / 1e6); }
const first = times[0];
const hookTimes = [];
for (let i = 0; i < 20; i++) {
  const t0 = process.hrtime.bigint();
  const raw = JSON.stringify({ session_id: 'b' + i, cwd: 'C:/x', transcript_path: 'x', permission_mode: 'plan', hook_event_name: 'PermissionRequest', tool_name: 'ExitPlanMode', tool_input: { plan: '# Plan\n\n1. do it\n' } });
  await new Promise((res) => {
    const c = spawn(process.execPath, [CLI, 'hook'], { env: { ...process.env, ...store.env, AGENT_RECEIPT_OPEN: '0', AGENT_RECEIPT_TIMEOUT_SECONDS: '5' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let done = false, buf = '';
    c.stderr.on('data', d => { buf += d; if (!done && /127\.0\.0\.1:\d+\/\?t=/.test(buf)) { done = true; hookTimes.push(Number(process.hrtime.bigint() - t0) / 1e6); c.kill(); } });
    c.on('close', () => res());
    c.stdin.end(raw);
  });
}
rmSync(store.root, { recursive: true, force: true });

const result = {
  tamper: { trials, caught, perEdit: per, stolenKeyRewrite: { trials: forgedTrials, caught: forged } },
  receiptWriteMs: { median: +med(times).toFixed(2), worst: +Math.max(...times).toFixed(2), firstCallWithKeyCreation: +first.toFixed(2) },
  hookToUrlMs: { runs: hookTimes.length, median: +med(hookTimes).toFixed(0), worst: +Math.max(...hookTimes).toFixed(0) },
  node: process.version, platform: process.platform,
};
if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`tamper detection: ${caught} of ${trials} caught`);
  for (const [n, v] of Object.entries(per)) console.log(`  ${n.padEnd(30)} ${v.caught}/${v.trials}`);
  console.log(`stolen key, whole chain re-signed (out of scope): ${forged} of ${forgedTrials} caught`);
  console.log(`receipt write: median ${result.receiptWriteMs.median} ms, worst ${result.receiptWriteMs.worst} ms (first call with key creation ${result.receiptWriteMs.firstCallWithKeyCreation} ms)`);
  console.log(`hook start to review URL: median ${result.hookToUrlMs.median} ms, worst ${result.hookToUrlMs.worst} ms over ${result.hookToUrlMs.runs} runs`);
}
