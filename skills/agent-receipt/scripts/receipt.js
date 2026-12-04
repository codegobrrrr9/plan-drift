// The receipt chain. One JSON file per decision under <data>/receipts/, numbered 000001, 000002, ...
//   hash  = SHA-256 of the canonical JSON of the receipt without `hash` and `sig`
//   sig   = Ed25519 signature of that hash with the local private key (<data>/key.json, mode 0600)
//   prev  = the previous receipt's hash ("genesis" for the first), so editing, deleting or reordering one breaks every later receipt
//   head  = <data>/head.json, a signed pointer to the newest receipt, so deleting the newest ones is caught too
// The public key is in key.json and goes into an exported proof, so anyone can check a receipt without the private key.
// Limit, stated plainly: the private key lives on this machine, so anything that can run as you can sign. This is tamper-evidence
// for you and a record you can show, not proof that a particular person was at the keyboard.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign as edSign, verify as edVerify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync, openSync, closeSync, unlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { roots, guard } from './paths.js';

export const VERSION = '0.2.1';

export function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function atomicWrite(file, text, env, mode) {
  guard(file, env);
  const tmp = file + '.tmp-' + process.pid + '-' + randomBytes(3).toString('hex');
  writeFileSync(tmp, text, mode ? { mode } : undefined);
  renameSync(tmp, file);
}

// ---- keys ----
export function loadKey(env = process.env, { create = true } = {}) {
  const r = roots(env);
  guard(r.keyFile, env);
  if (existsSync(r.keyFile)) {
    const k = JSON.parse(readFileSync(r.keyFile, 'utf8'));
    return { ...k, priv: createPrivateKey(k.privateKey), pub: createPublicKey(k.publicKey) };
  }
  if (!create) return null;
  mkdirSync(r.data, { recursive: true });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
  const k = { v: 1, alg: 'ed25519', publicKey: pubPem, privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }), keyId: keyIdOf(pubPem), created: new Date().toISOString() };
  atomicWrite(r.keyFile, JSON.stringify(k, null, 2) + '\n', env, 0o600);
  return { ...k, priv: privateKey, pub: publicKey };
}
export function keyIdOf(publicPem) { return sha256(String(publicPem).trim()).slice(0, 16); }
export function publicInfo(env = process.env) { const k = loadKey(env, { create: false }); return k ? { publicKey: k.publicKey, keyId: k.keyId, alg: k.alg } : null; }

const signHex = (hex, priv) => edSign(null, Buffer.from(hex, 'hex'), priv).toString('base64');
export function verifySig(hex, sigB64, publicPem) {
  try { return edVerify(null, Buffer.from(hex, 'hex'), createPublicKey(publicPem), Buffer.from(String(sigB64), 'base64')); } catch { return false; }
}

// ---- storage ----
const pad = (n) => String(n).padStart(6, '0');
const name = (seq, id) => `${pad(seq)}-${id}.json`;

export function listFiles(env = process.env) {
  const r = roots(env);
  let names; try { names = readdirSync(guard(r.receipts, env)); } catch { return []; }
  return names.filter(n => /^\d{6}-r-[0-9a-f]+\.json$/.test(n)).sort();
}

export function readReceipts(env = process.env) {
  const r = roots(env), out = [];
  for (const n of listFiles(env)) {
    try { out.push({ file: n, receipt: JSON.parse(readFileSync(join(r.receipts, n), 'utf8')) }); }
    catch { out.push({ file: n, receipt: null, parseError: true }); }
  }
  return out;
}

function withLock(env, fn) {
  const r = roots(env);
  mkdirSync(r.data, { recursive: true });
  guard(r.lock, env);
  const start = Date.now();
  for (;;) {
    try { const fd = openSync(r.lock, 'wx'); closeSync(fd); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - statSync(r.lock).mtimeMs > 30000) { unlinkSync(r.lock); continue; } } catch { /* raced */ }
      if (Date.now() - start > 8000) throw new Error('could not lock the receipt store (another review is writing)');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    }
  }
  try { return fn(); } finally { try { unlinkSync(r.lock); } catch { /* already gone */ } }
}

function readHead(env) {
  const r = roots(env);
  try { return JSON.parse(readFileSync(r.head, 'utf8')); } catch { return null; }
}

// fields: { session, host, subject, verdict, annotations, general, reviewer }
export function createReceipt(fields, env = process.env) {
  const r = roots(env);
  return withLock(env, () => {
    const key = loadKey(env);                 // inside the lock: two first-time writers must not each make a key
    mkdirSync(r.receipts, { recursive: true });
    const existing = readReceipts(env).filter(x => x.receipt);
    const last = existing[existing.length - 1];
    const seq = last ? last.receipt.seq + 1 : 1;
    const body = {
      v: 1, id: 'r-' + randomBytes(4).toString('hex'), seq, time: new Date().toISOString(),
      session: fields.session, host: fields.host, subject: fields.subject, verdict: fields.verdict,
      annotations: fields.annotations || [], general: fields.general || '', reviewer: fields.reviewer || null,
      // optional, added in 0.2.0: how the decision was captured. An old receipt has neither field and verifies the same way.
      //   source 'review-page' (default, the reviewer answered in the page), 'observed' (a hook saw the app approve it),
      //   'observed-log' (reconstructed afterwards from the agent's own session log)
      ...(fields.source ? { source: fields.source } : {}), ...(fields.observed ? { observed: fields.observed } : {}),
      prev: last ? last.receipt.hash : 'genesis', keyId: key.keyId, tool: 'agent-receipt ' + VERSION,
    };
    const hash = sha256(canonical(body));
    const receipt = { ...body, hash, sig: signHex(hash, key.priv) };
    atomicWrite(join(r.receipts, name(seq, body.id)), JSON.stringify(receipt, null, 2) + '\n', env);
    const headBody = { seq, hash, keyId: key.keyId };
    atomicWrite(r.head, JSON.stringify({ ...headBody, sig: signHex(sha256(canonical(headBody)), key.priv) }, null, 2) + '\n', env);
    return receipt;
  });
}

// ---- verification ----
export function checkOne(receipt, publicPem) {
  const problems = [];
  const { hash, sig, ...body } = receipt;
  if (sha256(canonical(body)) !== hash) problems.push('content does not match its hash (edited)');
  if (!verifySig(hash || '', sig, publicPem)) problems.push('signature does not verify');
  return problems;
}

export function verifyChain(env = process.env, { publicKey } = {}) {
  const key = publicKey ? { publicKey } : publicInfo(env);
  const all = readReceipts(env);
  const out = { ok: true, count: all.length, receipts: [], problems: [], head: 'none' };
  if (!key) { out.ok = false; out.problems.push('no key found: nothing can be verified'); return out; }
  let prev = 'genesis', expect = 1, last = null;
  for (const { file, receipt } of all) {
    const entry = { file, id: receipt && receipt.id, seq: receipt && receipt.seq, problems: [] };
    if (!receipt) entry.problems.push('unreadable');
    else {
      entry.problems.push(...checkOne(receipt, key.publicKey));
      const fileSeq = Number(file.slice(0, 6)), fileId = file.slice(7, -5);
      if (receipt.seq !== fileSeq || receipt.id !== fileId) entry.problems.push('file name does not match its content');
      if (receipt.seq !== expect) entry.problems.push(`sequence ${receipt.seq} where ${expect} was expected (a receipt was removed or inserted)`);
      if (receipt.prev !== prev) entry.problems.push('does not follow the previous receipt (chain broken)');
      if (receipt.keyId && receipt.keyId !== keyIdOf(key.publicKey)) entry.problems.push('signed with a different key');
      prev = receipt.hash; last = receipt;
    }
    expect++;
    if (entry.problems.length) out.ok = false;
    out.receipts.push(entry);
  }
  const head = readHead(env);
  if (!head) { if (all.length) { out.head = 'missing'; out.problems.push('head pointer is missing, so removal of the newest receipts cannot be ruled out'); out.ok = false; } }
  else {
    const hb = { seq: head.seq, hash: head.hash, keyId: head.keyId };
    if (!verifySig(sha256(canonical(hb)), head.sig, key.publicKey)) { out.head = 'bad'; out.problems.push('head pointer signature does not verify'); out.ok = false; }
    else if (!last || last.seq !== head.seq || last.hash !== head.hash) { out.head = 'behind'; out.problems.push(`head points at receipt ${head.seq} but the newest receipt on disk is ${last ? last.seq : 'none'} (the newest were removed or replaced)`); out.ok = false; }
    else out.head = 'ok';
  }
  return out;
}

export function proofOf(receipt, env = process.env) {
  const k = publicInfo(env);
  return { format: 'agent-receipt-proof', v: 1, receipt, publicKey: k && k.publicKey, keyId: k && k.keyId, note: 'Verify with: agent-receipt verify --proof <this file>. This proves the receipt was signed by the holder of this key and not edited; it does not prove who held the key.' };
}
export function verifyProof(proof) {
  if (!proof || proof.format !== 'agent-receipt-proof' || !proof.receipt || !proof.publicKey) return { ok: false, problems: ['not an agent-receipt proof'] };
  const problems = checkOne(proof.receipt, proof.publicKey);
  if (proof.receipt.keyId && proof.receipt.keyId !== keyIdOf(proof.publicKey)) problems.push('the receipt names a different key than the one in this proof');
  return { ok: problems.length === 0, problems };
}
