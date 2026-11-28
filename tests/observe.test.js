import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { isolate, planLog, PLAN, K, CLI, APPROVED, REJECTED } from './helpers.js';
import { observe, settle, pendingCount } from '../skills/agent-receipt/scripts/observe.js';
import { readReceipts, verifyChain, createReceipt, sha256 } from '../skills/agent-receipt/scripts/receipt.js';
import { crossCheck } from '../skills/agent-receipt/scripts/verify.js';
import { planSetup } from '../skills/agent-receipt/scripts/agent-receipt.js';

const pre = (o = {}) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'ExitPlanMode', session_id: 'sess-obs', cwd: 'C:/shop', transcript_path: o.log || 'x', permission_mode: 'plan', tool_use_id: o.id || 'tp0', tool_input: { plan: o.plan || PLAN, planFilePath: 'C:/x/.claude/plans/p.md' } });
const post = (o = {}) => JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'ExitPlanMode', session_id: 'sess-obs', cwd: 'C:/shop', transcript_path: o.log || 'x', permission_mode: 'auto', tool_use_id: o.id || 'tp0', tool_input: { _targetMode: 'auto' }, tool_response: { plan: o.plan === undefined ? PLAN : o.plan, isAgent: false, filePath: 'C:/x/.claude/plans/p.md' } });
const stop = (o = {}) => JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-obs', cwd: 'C:/shop', transcript_path: o.log || 'x' });
const all = (env) => readReceipts(env).filter(x => x.receipt).map(x => x.receipt);

test('approve: PreToolUse leaves a pending note, PostToolUse signs a receipt and clears it; verify and the log agree', async () => {
  const t = isolate();
  const log = planLog(t.projects, 'sess-obs', [{ plan: PLAN, result: APPROVED, after: [{ name: 'Edit', input: { file_path: 'C:/shop/src/webhook.js' } }, { name: 'Write', input: { file_path: 'C:/shop/src/extra.js' } }] }]);
  await observe({ raw: pre({ log }), env: t.env });
  assert.equal(pendingCount(t.env), 1); assert.equal(all(t.env).length, 0);
  const r = await observe({ raw: post({ log }), env: t.env });
  assert.equal(r.did, 'approve');
  const [rc] = all(t.env);
  assert.equal(rc.verdict, 'approve'); assert.equal(rc.source, 'observed'); assert.equal(rc.observed.mode, 'auto'); assert.equal(rc.session.toolUseId, 'tp0');
  assert.equal(pendingCount(t.env), 0);
  assert.equal(verifyChain(t.env).ok, true);
  const c = await crossCheck(rc, t.env);
  assert.equal(c.status, 'DELIVERED'); assert.equal(c.drift, 'DRIFT'); assert.match(c.detail, /not in the plan/);
  assert.equal((await observe({ raw: post({ log }), env: t.env })).did, 'already recorded');           // a repeated event adds nothing
  assert.equal(all(t.env).length, 1);
});

test('reject: no event fires, so the Stop hook reconstructs it from the log, marked as such, and verify says FOLLOWED', async () => {
  const t = isolate();
  const log = planLog(t.projects, 'sess-obs', [{ plan: PLAN, result: REJECTED, isError: true }]);
  await observe({ raw: pre({ log }), env: t.env });
  const s = await observe({ raw: stop({ log }), env: t.env });
  assert.equal(s.done.length, 1);
  const [rc] = all(t.env);
  assert.equal(rc.verdict, 'rejected'); assert.equal(rc.source, 'observed-log'); assert.equal(rc.annotations.length, 0);
  assert.equal(pendingCount(t.env), 0);
  const c = await crossCheck(rc, t.env);
  assert.equal(c.status, 'DELIVERED'); assert.equal(c.follow, 'FOLLOWED'); assert.match(c.detail, /rejected/);
  await observe({ raw: stop({ log }), env: t.env });
  assert.equal(all(t.env).length, 1);                                                                    // settling twice adds nothing
});

const sessionStart = (o = {}) => JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'sess-new', cwd: 'C:/shop', transcript_path: o.log || 'x' });

test('a rejection that ended its session (no Stop fired) is settled by the next session start, and by receipts/verify', async () => {
  const t = isolate();
  const log = planLog(t.projects, 'sess-obs', [{ plan: PLAN, result: REJECTED, isError: true }]);
  await observe({ raw: pre({ log }), env: t.env });
  assert.equal(all(t.env).length, 0);
  const s = await observe({ raw: sessionStart(), env: t.env });
  assert.equal(s.done.length, 1); assert.equal(all(t.env)[0].verdict, 'rejected');
  assert.ok(all(t.env)[0].observed.decidedAt, 'the log time of the decision is kept');
  // the CLI settles first as well
  const t2 = isolate();
  const log2 = planLog(t2.projects, 'sess-obs', [{ plan: PLAN, result: REJECTED, isError: true }]);
  await observe({ raw: pre({ log: log2 }), env: t2.env });
  const v = spawnSync(process.execPath, [CLI, 'verify'], { env: { ...process.env, ...t2.env }, encoding: 'utf8' });
  assert.match(v.stdout, /settled 1 pending decision/); assert.match(v.stdout, /rejected/); assert.equal(v.status, 0);
});

test('the app writes each tool call into the log more than once: a repeat is not a new plan, and edits still attach to the approved one', async () => {
  const { readPlanCalls } = await import('../skills/agent-receipt/scripts/log.js');
  const { writeFileSync } = await import('node:fs');
  const t = isolate();
  const line = (o) => JSON.stringify({ uuid: 'u', sessionId: 'sess-dup', timestamp: new Date().toISOString(), cwd: 'C:/shop', ...o }) + '\n';
  const use = (id, name, input) => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
  const res = (id, content) => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const file = join(t.projects, 'sess-dup.jsonl');
  writeFileSync(file, use('p1', 'ExitPlanMode', { plan: PLAN }) + res('p1', APPROVED) + use('p1', 'ExitPlanMode', { plan: PLAN }) + use('e1', 'Edit', { file_path: 'C:/shop/src/webhook.js' }) + use('e1', 'Edit', { file_path: 'C:/shop/src/webhook.js' }) + use('b1', 'Bash', { command: 'npm test' }) + use('b1', 'Bash', { command: 'npm test' }));
  const calls = await readPlanCalls(file);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].result && !calls[0].result.isError);
  assert.deepEqual(calls[0].after.edits, ['C:/shop/src/webhook.js']); assert.equal(calls[0].after.commands, 1);
});

test('a plan still undecided in the log stays pending; settle is safe to run twice at once', async () => {
  const t = isolate();
  const log = planLog(t.projects, 'sess-obs', [{ plan: PLAN }]);                                         // no result yet
  await observe({ raw: pre({ log }), env: t.env });
  const s = await settle(t.env);
  assert.deepEqual(s.done, []); assert.equal(s.left.length, 1); assert.equal(pendingCount(t.env), 1);
  const log2 = planLog(t.projects, 'sess-obs', [{ plan: PLAN, result: REJECTED, isError: true }]);
  assert.equal(log2, log);                                                                               // same file, now with the result
  const [a, b] = await Promise.all([settle(t.env), settle(t.env)]);
  assert.equal(a.done.length + b.done.length, 1); assert.equal(all(t.env).length, 1);
});

test('PostToolUse with no pending note (hook installed mid-plan) still records, from the plan in tool_response', async () => {
  const t = isolate();
  const r = await observe({ raw: post({ id: 'tp9' }), env: t.env });
  assert.equal(r.did, 'approve');
  assert.equal(all(t.env)[0].subject.sha256, sha256(PLAN));
  assert.equal((await observe({ raw: post({ id: 'tpA', plan: '' }), env: t.env })).did, 'ignored');
});

test('secrets in a plan never reach the pending note or the receipt', async () => {
  const t = isolate();
  const key = K.stripe(7), plan = PLAN + '\nThe key is ' + key + '\n';
  await observe({ raw: pre({ plan }), env: t.env });
  const pend = readdirSync(join(t.data, 'pending')).map(n => join(t.data, 'pending', n));
  const { readFileSync } = await import('node:fs');
  assert.ok(!readFileSync(pend[0], 'utf8').includes(key));
  await observe({ raw: post({ plan }), env: t.env });
  assert.ok(!JSON.stringify(all(t.env)[0]).includes(key));
  assert.ok(all(t.env)[0].subject.redacted && Object.keys(all(t.env)[0].subject.redacted).length > 0);
});

test('other events, other tools and bad input are ignored without throwing', async () => {
  const t = isolate();
  for (const raw of ['not json', '{}', JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'x', tool_input: {} }), JSON.stringify({ hook_event_name: 'Notification', tool_name: 'ExitPlanMode' })])
    assert.equal((await observe({ raw, env: t.env })).did, 'ignored');
  assert.equal(all(t.env).length, 0);
});

test('the observe command prints nothing and exits 0, even on junk', async () => {
  const t = isolate();
  for (const raw of [pre(), 'junk']) {
    const c = spawn(process.execPath, [CLI, 'observe'], { env: { ...process.env, ...t.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let o = ''; c.stdout.on('data', d => o += d); c.stdin.end(raw);
    const code = await new Promise(r => c.on('close', r));
    assert.equal(code, 0); assert.equal(o, '');
  }
});

test('a receipt written before 0.2.0 (no source field) still verifies', () => {
  const t = isolate();
  createReceipt({ session: { id: 's' }, host: { name: 'claude-code' }, subject: { kind: 'plan', sha256: 'a', chars: 1, title: 't' }, verdict: 'approve', annotations: [], general: '', reviewer: 'me' }, t.env);
  assert.equal(all(t.env)[0].source, undefined); assert.equal(verifyChain(t.env).ok, true);
});

test('setup observe adds Pre, Post and Stop once, keeps other hooks, and never touches PermissionRequest', () => {
  const cur = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }], PermissionRequest: [{ matcher: 'ExitPlanMode', hooks: [{ type: 'command', command: 'other' }] }] } };
  const p = planSetup(cur, 'observe');
  assert.deepEqual(p.added.sort(), ['PostToolUse', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop']);
  assert.equal(p.next.hooks.PreToolUse.length, 2); assert.deepEqual(p.next.hooks.PermissionRequest, cur.hooks.PermissionRequest);
  assert.equal(p.conflict, null);
  assert.equal(planSetup(p.next, 'observe').change, 'none');
});
