// Observe mode: record plan decisions without getting in their way. No page, no prompt, nothing printed to the agent.
//   PreToolUse   a plan was proposed: write a pending note (redacted plan text, hashes, session, transcript path)
//   PostToolUse  the app approved it: sign a receipt (source "observed") and drop the note
//   Stop, SessionStart, SessionEnd, the next PreToolUse, and the `settle`, `receipts` and `verify` commands:
//                settle anything still pending by reading the agent's own session log. A rejection fires no hook event, so this is the
//                only way to see one: the receipt is written afterwards (its time is the settle time; observed.decidedAt is the log's
//                time for the decision), marked source "observed-log" (reconstructed, not witnessed).
// It never answers a permission request, so the app's own approve/reject is untouched. Every failure prints nothing and exits 0.
// What it cannot capture: your comments (the app does not pass them to hooks), and a decision made while no hook was installed.

import { readdirSync, readFileSync, writeFileSync, unlinkSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { roots, guard } from './paths.js';
import { parseObserveInput } from './adapters/claude-code.js';
import { buildReceiptFields } from './hook.js';
import { createReceipt, readReceipts } from './receipt.js';
import { readPlanCalls } from './log.js';
import { leaks } from './redact.js';

const WEEK = 7 * 24 * 3600 * 1000;
const dir = (env) => join(roots(env).data, 'pending');
const safe = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);

const recorded = (env, toolUseId) => readReceipts(env).some(x => x.receipt && x.receipt.session && x.receipt.session.toolUseId === toolUseId);

function fieldsFor(h, verdict) {
  const f = buildReceiptFields(h, { verdict, annotations: [], general: '' });
  f.session.toolUseId = h.toolUseId;
  return f;
}

function write(fields, verdict, source, observed, env) {
  const out = { ...fields, verdict, source, observed };
  const bad = leaks(JSON.stringify(out));
  if (bad.count) throw new Error('a secret-shaped value is still in the receipt text; not written');
  return createReceipt(out, env);
}

export function savePending(h, env) {
  const d = guard(dir(env), env);
  mkdirSync(d, { recursive: true });
  const note = { toolUseId: h.toolUseId, transcriptPath: h.transcriptPath, ts: Date.now(), fields: fieldsFor(h, 'pending') };
  writeFileSync(join(d, safe(h.toolUseId) + '.json'), JSON.stringify(note), { mode: 0o600 });
}

function claim(file) {
  const c = file + '.claim-' + process.pid;
  try { renameSync(file, c); return c; } catch { return null; }          // another process got it first
}

export function pendingCount(env) {
  try { return readdirSync(dir(env)).filter(n => n.endsWith('.json')).length; } catch { return 0; }
}

// Decide every pending note from the session log. Returns what it wrote or left alone.
export async function settle(env = process.env, log = () => {}) {
  const d = dir(env), done = [], left = [];
  let names; try { names = readdirSync(guard(d, env)).filter(n => n.endsWith('.json')); } catch { return { done, left }; }
  for (const n of names) {
    const file = join(d, n), mine = claim(file);
    if (!mine) continue;
    let keep = true;
    try {
      const note = JSON.parse(readFileSync(mine, 'utf8'));
      if (recorded(env, note.toolUseId)) { keep = false; continue; }
      const calls = note.transcriptPath && existsSync(note.transcriptPath) ? await readPlanCalls(note.transcriptPath) : [];
      const c = calls.find(x => x.toolUseId === note.toolUseId);
      if (!c || !c.result) { if (Date.now() - note.ts > WEEK) keep = false; left.push(note.toolUseId); continue; }
      const verdict = c.result.isError ? 'rejected' : 'approve';
      const r = write(note.fields, verdict, 'observed-log', { event: 'settle', decidedAt: c.result.ts || null, evidence: c.result.isError ? 'the session log has an is_error result for this plan call' : 'the session log has an approval result for this plan call' }, env);
      done.push({ id: r.id, verdict });
      keep = false;
    } catch (e) { log('agent-receipt: could not settle one decision: ' + (e && e.message || e)); }
    finally { if (keep) { try { renameSync(mine, file); } catch {} } else { try { unlinkSync(mine); } catch {} } }
  }
  return { done, left };
}

// raw: the hook JSON on stdin. Prints nothing; returns a short note for tests.
export async function observe({ raw, env = process.env, log = () => {} }) {
  const h = parseObserveInput(raw);
  if (!h.ok) { log('agent-receipt observe: ignoring this call (' + h.reason + ')'); return { did: 'ignored' }; }
  if (h.event === 'Stop' || h.event === 'SessionStart' || h.event === 'SessionEnd') { const s = await settle(env, log); return { did: 'settle', ...s }; }
  if (h.event === 'PreToolUse') { await settle(env, log); savePending(h, env); return { did: 'pending' }; }       // a new plan is a good moment to settle the old ones
  if (h.event === 'PostToolUse') {
    if (recorded(env, h.toolUseId)) return { did: 'already recorded' };
    const file = join(dir(env), safe(h.toolUseId) + '.json');
    let fields = null, mine = null;
    if (existsSync(file)) { mine = claim(file); if (mine) { try { fields = JSON.parse(readFileSync(mine, 'utf8')).fields; } catch {} } }
    if (!fields) { if (!h.plan.trim()) { if (mine) try { unlinkSync(mine); } catch {} return { did: 'ignored', reason: 'no plan text' }; } fields = fieldsFor(h, 'approve'); }
    try {
      const r = write(fields, 'approve', 'observed', { event: 'PostToolUse', mode: h.targetMode || h.permissionMode || null }, env);
      if (mine) try { unlinkSync(mine); } catch {}
      return { did: 'approve', id: r.id };
    } catch (e) { if (mine) try { renameSync(mine, file); } catch {} throw e; }
  }
  return { did: 'ignored' };
}
