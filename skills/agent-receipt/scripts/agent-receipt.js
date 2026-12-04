#!/usr/bin/env node
// agent-receipt: did your agent stay inside the plan you approved? A drift check from its session log, and a signed receipt of each plan decision.
//   agent-receipt drift   [session-id|file.jsonl] [--json]   plan file names vs files the agent edited, from the log
//   agent-receipt setup   [--mode observe|review] [--apply] [--scope user|project]   show (or write) the Claude Code hooks
//   agent-receipt observe / settle                           observe mode: hook entry point (records, prints nothing) / settle pending plans from the log
//   agent-receipt hook                                       run by Claude Code on ExitPlanMode (reads the hook JSON on stdin)
//   agent-receipt receipts [--n 20]                          list decisions
//   agent-receipt show <id|seq>                              one receipt
//   agent-receipt verify  [--no-log] [--json] [--proof file] check the chain, then check each decision against the agent's own log
//   agent-receipt export <id|seq> [--out file]               a standalone proof anyone can verify with the public key inside
//   agent-receipt demo    [--no-open]                        the review page on a made-up plan (nothing is recorded in your real store)

import { realpathSync, readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { roots, guard } from './paths.js';
import { runHook, openBrowser } from './hook.js';
import { readReceipts, verifyChain, proofOf, verifyProof, VERSION, publicInfo } from './receipt.js';
import { crossCheck } from './verify.js';
import { findLog, readPlanCalls } from './log.js';
import { driftOf } from './drift.js';
import { observe, settle } from './observe.js';

const out = (s = '') => process.stdout.write(s + '\n');
const err = (s = '') => process.stderr.write(s + '\n');
export function parseArgs(argv) {
  const a = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t.startsWith('--')) { const k = t.slice(2), n = argv[i + 1]; a.flags[k] = (n === undefined || n.startsWith('--')) ? true : (i++, n); } else a._.push(t);
  }
  return a;
}
const SELF = fileURLToPath(import.meta.url);

function help() {
  return `agent-receipt ${VERSION}: did your agent stay inside the plan you approved? A drift check from its own session log, and a signed receipt of each plan decision.

  drift [session-id|file.jsonl] [--json]
        compare the files the approved plan names with the files the agent edited; needs no setup

  setup [--mode observe|review] [--apply] [--scope user|project]
        show the Claude Code hooks; --apply writes them (nothing is written without --apply). observe (default) records decisions in the
        background and leaves the app's own approve/reject alone; review opens a review page and answers for you
  settle               write receipts for plans still pending, from the agent's own session log (a Stop hook does this by itself in observe mode)
  receipts [--n 20]    list decisions            show <id|seq>   one receipt            export <id|seq> [--out f]   a standalone proof
  verify [--no-log] [--json] [--proof file]
        check the chain (edited, removed, reordered, re-signed receipts are named), then read the agent's own session log and say,
        for each decision, whether the log shows it was delivered and what the agent did next
  demo [--no-open]     the review page on a made-up plan; nothing goes in your real receipt store

Receipts are signed with a local Ed25519 key. That makes them tamper-evident and checkable by anyone with the public key; it does not
prove who was at the keyboard. Nothing is sent anywhere.`;
}

// ---- setup ----
export function hookEntry() { return { matcher: 'ExitPlanMode', hooks: [{ type: 'command', command: `node "${SELF.replace(/\\/g, '/')}" hook`, timeout: 86400 }] }; }

// observe mode: three small hooks that only record. They never answer a permission request, so the app's own approve/reject is untouched.
const observeCmd = () => `node "${SELF.replace(/\\/g, '/')}" observe`;
export function observeEntries() {
  const h = [{ type: 'command', command: observeCmd(), timeout: 20 }];
  return { PreToolUse: { matcher: 'ExitPlanMode', hooks: h }, PostToolUse: { matcher: 'ExitPlanMode', hooks: h }, Stop: { hooks: h }, SessionStart: { hooks: h }, SessionEnd: { hooks: h } };
}
const isOurs = (e) => e && (e.hooks || []).some(x => /agent-receipt/.test(x.command || ''));

export function planSetup(current, mode = 'review') {
  const next = JSON.parse(JSON.stringify(current || {}));
  next.hooks = next.hooks || {};
  if (mode === 'observe') {
    const want = observeEntries(), added = [];
    for (const [ev, entry] of Object.entries(want)) {
      const list = next.hooks[ev] = next.hooks[ev] || [];
      if (!list.some(isOurs)) { list.push(entry); added.push(ev); }
    }
    return { next, change: added.length ? 'add' : 'none', added, entries: want, note: added.length ? null : 'agent-receipt observe hooks are already installed.', conflict: null };
  }
  const list = next.hooks.PermissionRequest = next.hooks.PermissionRequest || [];
  const existing = list.filter(e => e && e.matcher && /ExitPlanMode/.test(e.matcher));
  const ours = existing.find(e => (e.hooks || []).some(h => /agent-receipt/.test(h.command || '')));
  if (ours) return { next, change: 'none', note: 'agent-receipt is already installed for ExitPlanMode.' };
  list.push(hookEntry());
  return { next, change: 'add', conflict: existing.length ? 'another PermissionRequest hook for ExitPlanMode is already installed (for example plannotator). Both would run and the first answer wins. Remove or disable that one first.' : null };
}

function cmdSetup(f, env, cwd) {
  const scope = f.scope === 'project' ? 'project' : 'user';
  const file = scope === 'project' ? join(cwd, '.claude', 'settings.json') : roots(env).settings;
  let current = {};
  if (existsSync(file)) { try { current = JSON.parse(readFileSync(file, 'utf8')); } catch { err(`${file} is not valid JSON, so nothing was changed. Fix it first.`); return 1; } }
  const mode = f.mode === 'review' ? 'review' : 'observe';
  const plan = planSetup(current, mode);
  out(`settings file: ${file}`);
  if (plan.change === 'none') { out(plan.note); return 0; }
  if (mode === 'observe') out(`mode: observe. Records plan decisions in the background; the app's own approve/reject is untouched. Hooks to add (${plan.added.join(', ')}):\n` + JSON.stringify(Object.fromEntries(plan.added.map(ev => [ev, [plan.entries[ev]]])), null, 2));
  else out('mode: review (opens a review page, answers the permission request). Hook to add under hooks.PermissionRequest:\n' + JSON.stringify(hookEntry(), null, 2));
  if (plan.conflict) { out('\nwarning: ' + plan.conflict); if (f.apply) { err('not applied because of that conflict.'); return 1; } }
  if (!f.apply) { out('\nDry run: nothing was written. Run again with --apply to add it (a backup of the file is kept next to it).'); return 0; }
  guard(file, env);
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file)) copyFileSync(file, file + '.bak-agent-receipt');
  writeFileSync(file, JSON.stringify(plan.next, null, 2) + '\n');
  out(`\nadded. Backup: ${existsSync(file + '.bak-agent-receipt') ? file + '.bak-agent-receipt' : '(file did not exist)'}. Restart Claude Code, then ask for a plan.`);
  return 0;
}

// ---- reading ----
const one = (env, ref) => { const all = readReceipts(env).filter(x => x.receipt); return all.find(x => x.receipt.id === ref || String(x.receipt.seq) === String(ref) || x.receipt.id === 'r-' + ref); };
const day = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

// a rejection fires no hook event, so reading receipts first settles whatever the log already shows
async function settleFirst(env) {
  try { const s = await settle(env, err); if (s.done.length) out(`(settled ${s.done.length} pending decision(s) from the agent's log first)\n`); } catch {}
}

async function cmdReceipts(f, env) {
  await settleFirst(env);
  const all = readReceipts(env).filter(x => x.receipt);
  if (!all.length) { out('no receipts yet.'); return 0; }
  for (const { receipt: r } of all.slice(-(Number(f.n) || 20))) out(`${String(r.seq).padStart(4)}  ${r.id}  ${day(r.time)}  ${r.verdict.padEnd(15)} ${(r.session.project || '').padEnd(16)} ${r.subject.title.slice(0, 50)}`);
  return 0;
}
function cmdShow(a, env) {
  const x = one(env, a._[1]);
  if (!x) { err('no such receipt'); return 1; }
  const r = x.receipt;
  out(`receipt ${r.id}  (#${r.seq})  ${day(r.time)}\nverdict: ${r.verdict}\nproject: ${r.session.project || '-'}   session: ${r.session.id || '-'}   host: ${r.host.name}\nplan: "${r.subject.title}"  sha256 ${r.subject.sha256.slice(0, 16)}…  ${r.subject.chars} chars`);
  if (r.general) out(`general comment: ${r.general}`);
  r.annotations.forEach((an, i) => out(`comment ${i + 1} on "${an.quote.slice(0, 80)}": ${an.comment}`));
  out(`hash ${r.hash.slice(0, 16)}…  prev ${String(r.prev).slice(0, 16)}…  key ${r.keyId}`);
  return 0;
}
function cmdExport(a, env, cwd) {
  const x = one(env, a._[1]);
  if (!x) { err('no such receipt'); return 1; }
  const text = JSON.stringify(proofOf(x.receipt, env), null, 2) + '\n';
  if (a.flags.out && a.flags.out !== true) { writeFileSync(resolve(cwd, a.flags.out), text); out(`wrote ${resolve(cwd, a.flags.out)}`); } else process.stdout.write(text);
  return 0;
}

async function cmdVerify(a, env, cwd) {
  if (a.flags.proof && a.flags.proof !== true) {
    const r = verifyProof(JSON.parse(readFileSync(resolve(cwd, a.flags.proof), 'utf8')));
    out(r.ok ? 'proof ok: the receipt is unedited and signed by the key in the file.' : 'proof FAILED: ' + r.problems.join('; '));
    return r.ok ? 0 : 1;
  }
  if (!a.flags.json && !a.flags['no-log']) await settleFirst(env);
  const chain = verifyChain(env);
  const rows = [];
  const cache = new Map();
  for (const e of chain.receipts) {
    const rc = readReceipts(env).find(x => x.file === e.file);
    const base = { seq: e.seq, id: e.id, chain: e.problems.length ? 'BROKEN' : 'ok', problems: e.problems };
    if (rc && rc.receipt && !a.flags['no-log']) { const c = await crossCheck(rc.receipt, env, cache); Object.assign(base, { verdict: rc.receipt.verdict, log: c.status, follow: c.follow || null, detail: c.detail }); }
    else if (rc && rc.receipt) base.verdict = rc.receipt.verdict;
    rows.push(base);
  }
  if (a.flags.json) { out(JSON.stringify({ ok: chain.ok, head: chain.head, problems: chain.problems, receipts: rows }, null, 2)); return chain.ok ? 0 : 1; }
  if (!chain.count) { out('no receipts yet.'); return 0; }
  for (const r of rows) {
    out(`${String(r.seq ?? '?').padStart(4)}  ${r.id || '(unreadable)'}  ${(r.verdict || '').padEnd(15)} chain ${r.chain}${r.log ? `  log: ${r.log}${r.follow ? ' / ' + r.follow : ''}` : ''}`);
    for (const p of r.problems) out(`        problem: ${p}`);
    if (r.detail) out(`        ${r.detail}`);
  }
  for (const p of chain.problems) out('problem: ' + p);
  out(chain.ok ? `\nchain ok: ${chain.count} receipt(s), head ${chain.head}.` : '\nchain BROKEN. The receipts above do not match what was signed.');
  out('A receipt shows what was decided and, with the log, what the agent was told. It does not prove who was at the keyboard.');
  return chain.ok ? 0 : 1;
}

// ---- drift: needs no receipts, reads only the agent's own log ----
function latestLog(env) {
  const base = roots(env).projects; let best = null;
  let dirs; try { dirs = readdirSync(guard(base, env)); } catch { return null; }
  for (const d of dirs) { let fs; try { fs = readdirSync(join(base, d)); } catch { continue; } for (const n of fs) if (n.endsWith('.jsonl')) { const p = join(base, d, n); const m = statSync(p).mtimeMs; if (!best || m > best.m) best = { p, m }; } }
  return best && best.p;
}
async function cmdDrift(a, env, cwd) {
  const ref = a._[1] || 'latest';
  const file = ref === 'latest' ? latestLog(env) : (existsSync(resolve(cwd, ref)) ? resolve(cwd, ref) : findLog(ref, env));
  if (!file) { err('no session log found for "' + ref + '". Give a session id, a .jsonl path, or nothing for the most recent log.'); return 1; }
  const calls = await readPlanCalls(file);
  if (a.flags.json) { out(JSON.stringify(calls.map(c => ({ ts: c.ts, result: c.result ? (c.result.isError ? 'rejected' : 'approved') : 'none', ...driftOf(c) })), null, 2)); return 0; }
  if (!calls.length) { out('no plan was proposed in this session.'); return 0; }
  calls.forEach((c, i) => {
    const verdict = !c.result ? 'no result' : c.result.isError ? 'rejected' : 'approved';
    if (verdict !== 'approved') { out(`plan ${i + 1}: ${verdict}`); return; }
    const d = driftOf(c);
    out(`plan ${i + 1}: approved, ${d.status}`); out('        ' + d.summary);
  });
  out('\nThis compares file names in the plan with files the agent edited. It cannot see what an edit did, and a plan that names no files cannot be checked.');
  return 0;
}

// ---- demo ----
async function cmdDemo(f, env) {
  const tmp = mkdtempSync(join(tmpdir(), 'agent-receipt-demo-'));
  const demoEnv = { ...env, AGENT_RECEIPT_HOME: tmp };
  const plan = '# Add retry to the webhook handler\n\n## Steps\n\n1. Read `src/webhook.js` and find where the request is handled.\n2. Wrap the call in a retry with **3 attempts** and exponential backoff.\n3. Add a test that fails twice and then succeeds.\n4. Run `npm test`.\n\n## Risks\n\n- A retried request may be processed twice, so the handler must be idempotent.\n\n> Nothing here touches the public handler signature.\n';
  const raw = JSON.stringify({ session_id: 'demo-session', cwd: 'C:/demo/shop', transcript_path: 'demo', permission_mode: 'plan', hook_event_name: 'PermissionRequest', tool_name: 'ExitPlanMode', tool_input: { plan, planFilePath: 'demo-plan.md' } });
  const o = await runHook({ raw, env: { ...demoEnv, AGENT_RECEIPT_OPEN: f['no-open'] ? '0' : '1' }, log: err, open: openBrowser });
  out(o ? 'what the agent would receive:\n' + o : 'no decision was made.');
  out(`(demo receipts live in ${tmp}, not in your real store)`);
  return 0;
}

export async function main(argv, env = process.env) {
  const a = parseArgs(argv), cmd = a._[0], cwd = process.cwd();
  if (!cmd || cmd === 'help' || a.flags.help) { out(help()); return 0; }
  if (cmd === 'hook') {
    let raw = ''; process.stdin.setEncoding('utf8');
    for await (const c of process.stdin) raw += c;
    try { const o = await runHook({ raw, env, log: err }); if (o) process.stdout.write(o); } catch (e) { err('agent-receipt: ' + (e && e.message || e)); }
    return 0;                                                    // always 0: on any failure Claude Code falls back to its own prompt
  }
  if (cmd === 'observe') {
    let raw = ''; process.stdin.setEncoding('utf8');
    for await (const c of process.stdin) raw += c;
    try { await observe({ raw, env, log: err }); } catch (e) { err('agent-receipt: ' + (e && e.message || e)); }
    return 0;                                                    // prints nothing, always 0: it only records
  }
  if (cmd === 'settle') {
    const s = await settle(env, err);
    out(s.done.length ? s.done.map(d => `wrote receipt ${d.id} (${d.verdict}, from the session log)`).join('\n') : 'nothing to settle.');
    if (s.left.length) out(`${s.left.length} plan(s) still undecided in the log.`);
    return 0;
  }
  if (cmd === 'setup') return cmdSetup(a.flags, env, cwd);
  if (cmd === 'receipts') return await cmdReceipts(a.flags, env);
  if (cmd === 'show') return cmdShow(a, env);
  if (cmd === 'export') return cmdExport(a, env, cwd);
  if (cmd === 'verify') return cmdVerify(a, env, cwd);
  if (cmd === 'drift') return cmdDrift(a, env, cwd);
  if (cmd === 'demo') return cmdDemo(a.flags, env);
  err(`unknown command "${cmd}". Run agent-receipt help.`); return 2;
}

const samePath = (x, y) => { try { return realpathSync(x) === realpathSync(y); } catch { return x === y; } };
const isMain = process.argv[1] && samePath(SELF, resolve(process.argv[1]));
if (isMain) main(process.argv.slice(2)).then(c => { if (c !== undefined) process.exitCode = c; }).catch(e => { err('agent-receipt: ' + (e && e.message ? e.message : e)); process.exitCode = 1; });
