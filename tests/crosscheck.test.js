import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isolate, planLog, PLAN, APPROVED, REJECTED, CLI, hookInput, startHook, decide } from './helpers.js';
import { createReceipt } from '../skills/agent-receipt/scripts/receipt.js';
import { planHashes } from '../skills/agent-receipt/scripts/log.js';
import { crossCheck, marker } from '../skills/agent-receipt/scripts/verify.js';

const mk = (iso, sid, plan, verdict) => createReceipt({ session: { id: sid, project: 'shop' }, host: { name: 'claude-code' }, subject: { kind: 'plan', ...planHashes(plan), chars: plan.length, title: 'Plan' }, verdict, annotations: [], general: '', reviewer: 'me' }, iso.env);
const PLAN2 = PLAN + '4. Update the docs.\n';

test('approved and the log agrees: DELIVERED, and what the agent did next is reported', async () => {
  const iso = isolate();
  planLog(iso.projects, 's1', [{ plan: PLAN, result: APPROVED, after: [{ name: 'Edit', input: { file_path: 'C:/shop/a.js' } }, { name: 'Bash', input: { command: 'npm test' } }] }]);
  const c = await crossCheck(mk(iso, 's1', PLAN, 'approve'), iso.env);
  assert.equal(c.status, 'DELIVERED');
  assert.match(c.detail, /1 file\(s\) edited, 1 command\(s\) run/);
});

test('rejected with this receipt\'s marker in the log: DELIVERED and FOLLOWED when the agent edited nothing', async () => {
  const iso = isolate();
  const r = mk(iso, 's2', PLAN, 'request_changes');
  planLog(iso.projects, 's2', [{ plan: PLAN, result: `${REJECTED} ${marker(r.id)} The reviewer asked for changes.`, isError: true, after: [{ name: 'Read', input: { file_path: 'C:/shop/a.js' } }] }, { plan: PLAN2, result: APPROVED }]);
  const c = await crossCheck(r, iso.env);
  assert.equal(c.status, 'DELIVERED'); assert.equal(c.follow, 'FOLLOWED');
  assert.match(c.detail, /your message is in the log/);
});

test('rejected, but the reviewer message is not visible in the log result: DELIVERED (no marker), said plainly', async () => {
  const iso = isolate();
  planLog(iso.projects, 's3', [{ plan: PLAN, result: REJECTED, isError: true }]);
  const c = await crossCheck(mk(iso, 's3', PLAN, 'deny'), iso.env);
  assert.equal(c.status, 'DELIVERED (no marker)');
  assert.match(c.detail, /not visible/);
});

test('rejected, then the agent edited source files with no new plan: DEVIATED. Revising the plan file does not count', async () => {
  const iso = isolate();
  const r = mk(iso, 's4', PLAN, 'deny');
  planLog(iso.projects, 's4', [{ plan: PLAN, result: `${REJECTED} ${marker(r.id)}`, isError: true, after: [{ name: 'Edit', input: { file_path: 'C:/shop/src/app.js' } }] }]);
  assert.equal((await crossCheck(r, iso.env)).follow, 'DEVIATED');
  const iso2 = isolate();
  const r2 = mk(iso2, 's5', PLAN, 'deny');
  planLog(iso2.projects, 's5', [{ plan: PLAN, result: `${REJECTED} ${marker(r2.id)}`, isError: true, after: [{ name: 'Edit', input: { file_path: 'C:/Users/me/.claude/plans/p.md' } }] }, { plan: PLAN2, result: APPROVED }]);
  assert.equal((await crossCheck(r2, iso2.env)).follow, 'FOLLOWED');
});

test('the log contradicts the receipt: MISMATCH (you approved, the log says rejected; you denied, the log says approved)', async () => {
  const iso = isolate();
  planLog(iso.projects, 's6', [{ plan: PLAN, result: REJECTED, isError: true }]);
  assert.equal((await crossCheck(mk(iso, 's6', PLAN, 'approve'), iso.env)).status, 'MISMATCH');
  const iso2 = isolate();
  planLog(iso2.projects, 's7', [{ plan: PLAN, result: APPROVED }]);
  assert.equal((await crossCheck(mk(iso2, 's7', PLAN, 'deny'), iso2.env)).status, 'MISMATCH');
});

test('the plan text in the log is not the text that was reviewed: PLAN DIFFERS', async () => {
  const iso = isolate();
  planLog(iso.projects, 's8', [{ plan: PLAN2, result: APPROVED }]);
  assert.equal((await crossCheck(mk(iso, 's8', PLAN, 'approve'), iso.env)).status, 'PLAN DIFFERS');
});

test('no log, or no plan call in it: NOT SEEN IN LOG', async () => {
  const iso = isolate();
  assert.equal((await crossCheck(mk(iso, 'nolog', PLAN, 'approve'), iso.env)).status, 'NOT SEEN IN LOG');
  planLog(iso.projects, 's9', []);
  assert.equal((await crossCheck(mk(iso, 's9', PLAN, 'approve'), iso.env)).status, 'NOT SEEN IN LOG');
});

test('whitespace-only differences in the plan still match through the normalised hash', async () => {
  const iso = isolate();
  planLog(iso.projects, 's10', [{ plan: PLAN.replace(/\n/g, '\r\n') + '\n', result: APPROVED }]);
  assert.equal((await crossCheck(mk(iso, 's10', PLAN, 'approve'), iso.env)).status, 'DELIVERED');
});

const run = (iso, args, opts = {}) => { const r = spawnSync(process.execPath, [opts.cli || CLI, ...args], { cwd: opts.cwd || iso.proj, env: { ...process.env, ...iso.env }, encoding: 'utf8', input: opts.input }); return { status: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr }; };

test('end to end: a real hook run, then a log that shows it, then verify reports DELIVERED; editing the receipt breaks verify', async () => {
  const iso = isolate();
  const h = startHook(iso.env, hookInput({ sessionId: 'e2e-1' }));
  const url = await h.url;
  const j = await (await decide(url, { verdict: 'request_changes', annotations: [{ quote: 'retry with 3 attempts', block: 1, comment: 'configurable please' }], general: '' })).json();
  const done = await h.exited;
  const msg = JSON.parse(done.stdout).hookSpecificOutput.decision.message;
  planLog(iso.projects, 'e2e-1', [{ plan: PLAN, result: REJECTED + ' ' + msg, isError: true }]);
  let v = run(iso, ['verify']);
  assert.equal(v.status, 0, v.all);
  assert.match(v.out, /request_changes\s+chain ok\s+log: DELIVERED \/ FOLLOWED/);
  assert.match(v.out, /chain ok: 1 receipt\(s\), head ok\./);
  assert.match(run(iso, ['receipts']).out, new RegExp(j.receipt));
  assert.match(run(iso, ['show', '1']).out, /configurable please/);
  const f = join(iso.data, 'receipts', readFileSyncDir(iso));
  writeFileSync(f, readFileSync(f, 'utf8').replace('request_changes', 'approve'));
  v = run(iso, ['verify']);
  assert.equal(v.status, 1);
  assert.match(v.out, /chain BROKEN/);
  assert.match(v.out, /edited/);
});
import { readdirSync } from 'node:fs';
function readFileSyncDir(iso) { return readdirSync(join(iso.data, 'receipts')).sort()[0]; }

test('export makes a proof anyone can check with the public key; an edited proof fails', async () => {
  const iso = isolate();
  mk(iso, 'p1', PLAN, 'approve');
  const out = join(iso.root, 'proof.json');
  assert.equal(run(iso, ['export', '1', '--out', out]).status, 0);
  assert.equal(run(iso, ['verify', '--proof', out]).status, 0);
  writeFileSync(out, readFileSync(out, 'utf8').replace('"approve"', '"deny"'));
  const bad = run(iso, ['verify', '--proof', out]);
  assert.equal(bad.status, 1); assert.match(bad.out, /FAILED/);
});

test('setup: a dry run writes nothing, --apply adds the hook with a backup, running twice changes nothing, another ExitPlanMode hook blocks it, invalid JSON is left alone', () => {
  const iso = isolate();
  const settings = join(iso.claude, 'settings.json');
  writeFileSync(settings, JSON.stringify({ theme: 'dark', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }] } }));
  const before = readFileSync(settings, 'utf8');
  const dry = run(iso, ['setup', '--mode', 'review']);
  assert.equal(dry.status, 0); assert.match(dry.out, /Dry run: nothing was written/);
  assert.equal(readFileSync(settings, 'utf8'), before);
  const applied = run(iso, ['setup', '--mode', 'review', '--apply']);
  assert.equal(applied.status, 0, applied.all);
  const j = JSON.parse(readFileSync(settings, 'utf8'));
  assert.equal(j.theme, 'dark'); assert.equal(j.hooks.PreToolUse.length, 1, 'existing hooks are kept');
  assert.equal(j.hooks.PermissionRequest[0].matcher, 'ExitPlanMode');
  assert.match(j.hooks.PermissionRequest[0].hooks[0].command, /agent-receipt\.js" hook$/);
  assert.equal(j.hooks.PermissionRequest[0].hooks[0].timeout, 86400);
  assert.equal(readFileSync(settings + '.bak-agent-receipt', 'utf8'), before, 'a backup of the original');
  assert.match(run(iso, ['setup', '--mode', 'review', '--apply']).out, /already installed/);
  // a conflicting ExitPlanMode hook from another tool
  const iso2 = isolate();
  writeFileSync(join(iso2.claude, 'settings.json'), JSON.stringify({ hooks: { PermissionRequest: [{ matcher: 'ExitPlanMode', hooks: [{ type: 'command', command: 'plannotator' }] }] } }));
  const c = run(iso2, ['setup', '--mode', 'review', '--apply']);
  assert.equal(c.status, 1); assert.match(c.out, /another PermissionRequest hook for ExitPlanMode/);
  // observe mode never answers a permission request, so another tool's hook is not a conflict
  const o = run(iso2, ['setup', '--apply']);
  assert.equal(o.status, 0, o.all); assert.match(o.out, /mode: observe/);
  const oj = JSON.parse(readFileSync(join(iso2.claude, 'settings.json'), 'utf8'));
  assert.deepEqual(Object.keys(oj.hooks).sort(), ['PermissionRequest', 'PostToolUse', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop']);
  assert.equal(oj.hooks.PermissionRequest[0].hooks[0].command, 'plannotator');
  assert.match(oj.hooks.Stop[0].hooks[0].command, /agent-receipt\.js" observe$/);
  rmSync(join(iso2.claude, 'settings.json.bak-agent-receipt'), { force: true });
  assert.ok(!existsSync(join(iso2.claude, 'settings.json.bak-agent-receipt')));
  // invalid JSON
  const iso3 = isolate();
  writeFileSync(join(iso3.claude, 'settings.json'), '{ not json');
  const bad = run(iso3, ['setup', '--mode', 'review', '--apply']);
  assert.equal(bad.status, 1); assert.equal(readFileSync(join(iso3.claude, 'settings.json'), 'utf8'), '{ not json');
});

test('runs through a junction (the way ~/.claude/skills links a skill), and help is printed', () => {
  const iso = isolate();
  const scripts = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'agent-receipt', 'scripts');
  const link = join(iso.root, 'linked');
  symlinkSync(scripts, link, 'junction');
  const r = run(iso, ['help'], { cli: join(link, 'agent-receipt.js') });
  assert.equal(r.status, 0, r.all);
  assert.match(r.out, /did your agent stay inside the plan you approved/);
});
