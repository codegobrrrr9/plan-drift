#!/usr/bin/env node
// agent-receipt: review your agent's plan in a local page, and keep a signed receipt of every decision.
//   agent-receipt setup   [--apply] [--scope user|project]   show (or write) the Claude Code hook
//   agent-receipt hook                                       run by Claude Code on ExitPlanMode (reads the hook JSON on stdin)
//   agent-receipt receipts [--n 20]                          list decisions
//   agent-receipt show <id|seq>                              one receipt
//   agent-receipt verify  [--no-log] [--json] [--proof file] check the chain, then check each decision against the agent's own log
//   agent-receipt export <id|seq> [--out file]               a standalone proof anyone can verify with the public key inside
//   agent-receipt demo    [--no-open]                        the review page on a made-up plan (nothing is recorded in your real store)

import { realpathSync, readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, mkdtempSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { roots, guard } from './paths.js';
import { runHook, openBrowser } from './hook.js';
import { readReceipts, verifyChain, proofOf, verifyProof, VERSION, publicInfo } from './receipt.js';
import { crossCheck } from './verify.js';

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
  return `agent-receipt ${VERSION}: review your agent's plan in a local page, and keep a signed receipt of every decision.

  setup [--apply] [--scope user|project]   show the Claude Code hook; --apply writes it (nothing is written without --apply)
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

export function planSetup(current) {
  const next = JSON.parse(JSON.stringify(current || {}));
  next.hooks = next.hooks || {};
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
  const plan = planSetup(current);
  out(`settings file: ${file}`);
  if (plan.change === 'none') { out(plan.note); return 0; }
  out('hook to add under hooks.PermissionRequest:\n' + JSON.stringify(hookEntry(), null, 2));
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

function cmdReceipts(f, env) {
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
  if (cmd === 'setup') return cmdSetup(a.flags, env, cwd);
  if (cmd === 'receipts') return cmdReceipts(a.flags, env);
  if (cmd === 'show') return cmdShow(a, env);
  if (cmd === 'export') return cmdExport(a, env, cwd);
  if (cmd === 'verify') return cmdVerify(a, env, cwd);
  if (cmd === 'demo') return cmdDemo(a.flags, env);
  err(`unknown command "${cmd}". Run agent-receipt help.`); return 2;
}

const samePath = (x, y) => { try { return realpathSync(x) === realpathSync(y); } catch { return x === y; } };
const isMain = process.argv[1] && samePath(SELF, resolve(process.argv[1]));
if (isMain) main(process.argv.slice(2)).then(c => { if (c !== undefined) process.exitCode = c; }).catch(e => { err('agent-receipt: ' + (e && e.message ? e.message : e)); process.exitCode = 1; });
