import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { isolate, K, PLAN, hookInput, startHook, decide } from './helpers.js';
import { verifyChain, readReceipts } from '../skills/agent-receipt/scripts/receipt.js';

const iso = isolate();
const everything = (...parts) => parts.join('\n');
const allReceiptText = (i) => { const d = join(i.data, 'receipts'); return existsSync(d) ? readdirSync(d).map(f => readFileSync(join(d, f), 'utf8')).join('\n') : ''; };

test('approve: the agent gets an allow that echoes the original tool_input, and a receipt is on disk before the answer is printed', async () => {
  const h = startHook(iso.env, hookInput());
  const url = await h.url;
  const r = await decide(url, { verdict: 'approve', annotations: [], general: 'looks fine' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.verdict, 'approve'); assert.match(j.receipt, /^r-[0-9a-f]{8}$/);
  const done = await h.exited;
  assert.equal(done.code, 0);
  const out = JSON.parse(done.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PermissionRequest');
  assert.equal(out.hookSpecificOutput.decision.behavior, 'allow');
  assert.equal(out.hookSpecificOutput.decision.updatedInput.plan, PLAN);
  const rec = readReceipts(iso.env)[0].receipt;
  assert.equal(rec.id, j.receipt); assert.equal(rec.verdict, 'approve'); assert.equal(rec.session.id, 'sess-0001');
  assert.equal(verifyChain(iso.env).ok, true);
});

test('request changes: the agent gets a deny whose message carries the receipt marker, the quoted text and your comments', async () => {
  const h = startHook(iso.env, hookInput({ sessionId: 'sess-0002' }));
  const url = await h.url;
  const r = await decide(url, { verdict: 'request_changes', annotations: [{ quote: 'retry with 3 attempts', block: 1, comment: 'make it configurable' }], general: 'also add a rollback step' });
  const j = await r.json();
  const done = await h.exited;
  const d = JSON.parse(done.stdout).hookSpecificOutput.decision;
  assert.equal(d.behavior, 'deny'); assert.equal(d.interrupt, false);
  assert.ok(d.message.includes(`[agent-receipt:${j.receipt}]`));
  assert.match(d.message, /On "retry with 3 attempts": make it configurable/);
  assert.match(d.message, /General: also add a rollback step/);
  assert.match(d.message, /call ExitPlanMode again/);
});

test('deny: a deny, with the verdict recorded as deny', async () => {
  const h = startHook(iso.env, hookInput({ sessionId: 'sess-0003' }));
  const url = await h.url;
  await decide(url, { verdict: 'deny', annotations: [], general: 'wrong approach entirely' });
  const done = await h.exited;
  assert.equal(JSON.parse(done.stdout).hookSpecificOutput.decision.behavior, 'deny');
  const recs = readReceipts(iso.env).map(x => x.receipt);
  assert.equal(recs[recs.length - 1].verdict, 'deny');
  assert.equal(verifyChain(iso.env).ok, true);
});

test('planted secrets in the plan and the comments never reach a receipt, the hook output or stderr', async () => {
  const keys = [K.stripe(21), K.github(22), K.aws(23)];
  const plan = `# Rotate keys\n\nUse ${keys[0]} for billing and ${keys[1]} for deploys.\n`;
  const h = startHook(iso.env, hookInput({ plan, sessionId: 'sess-0004' }));
  const url = await h.url;
  await decide(url, { verdict: 'request_changes', annotations: [{ quote: `Use ${keys[0]} for billing`, block: 1, comment: `do not hard code ${keys[0]}` }], general: `the aws key ${keys[2]} is live` });
  const done = await h.exited;
  const text = everything(done.stdout, done.stderr, allReceiptText(iso));
  for (const k of keys) { assert.ok(!text.includes(k), 'a planted key leaked'); assert.ok(!text.includes(k.slice(-14)), 'a key body leaked'); }
  assert.match(allReceiptText(iso), /\[redacted:/);
  const rec = readReceipts(iso.env).map(x => x.receipt).find(r => r.session.id === 'sess-0004');
  assert.ok(rec.subject.sha256, 'the hash of the ORIGINAL plan is still recorded');
});

test('anything that is not an ExitPlanMode permission request is ignored: no output, exit 0, no receipt', async () => {
  const before = readReceipts(iso.env).length;
  for (const raw of [hookInput({ tool: 'Bash' }), hookInput({ event: 'PreToolUse' }), 'not json at all', hookInput({ plan: '   ' })]) {
    const h = startHook(iso.env, raw);
    const done = await h.exited.catch(() => null);
    assert.ok(done === null || (done.code === 0 && done.stdout === ''), 'prints nothing for: ' + raw.slice(0, 30));
  }
  assert.equal(readReceipts(iso.env).length, before);
});

test('no decision before the timeout: nothing is printed (Claude Code asks as usual) and nothing is allowed', async () => {
  const before = readReceipts(iso.env).length;
  const h = startHook(iso.env, hookInput({ sessionId: 'sess-timeout' }), { timeoutSeconds: 1 });
  await h.url;
  const done = await h.exited;
  assert.equal(done.code, 0); assert.equal(done.stdout, '');
  assert.match(done.stderr, /no decision before the timeout/);
  assert.equal(readReceipts(iso.env).length, before);
});

test('the server refuses what it should: no token, wrong token, foreign host, foreign or missing origin, wrong content type, bad verdict, oversize, a second decision', async () => {
  const h = startHook(iso.env, hookInput({ sessionId: 'sess-security' }));
  const url = await h.url;
  const u = new URL(url);
  const ok = { verdict: 'approve', annotations: [], general: '' };
  assert.equal((await fetch(u.origin + '/')).status, 403, 'page without a token');
  assert.equal((await fetch(u.origin + '/?t=' + 'a'.repeat(32))).status, 403, 'page with a wrong token');
  assert.equal((await fetch(u.origin + '/api/decision', { method: 'POST', headers: { 'content-type': 'application/json', origin: u.origin }, body: JSON.stringify(ok) })).status, 403, 'api without a token');
  assert.equal((await decide(url, ok, { token: 'b'.repeat(32) })).status, 403, 'api with a wrong token');
  assert.equal((await decide(url, ok, { origin: 'http://evil.example' })).status, 403, 'foreign origin');
  assert.equal((await fetch(u.origin + '/api/decision', { method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-receipt-token': u.searchParams.get('t') }, body: JSON.stringify(ok) })).status, 403, 'missing origin');
  assert.equal((await decide(url, ok, { headers: { 'content-type': 'text/plain' } })).status, 415, 'not json');
  assert.equal((await decide(url, { verdict: 'rm -rf', annotations: [] })).status, 400, 'bad verdict');
  const big = await decide(url, { ...ok, general: 'x'.repeat(1_100_000) }).then(r => r.status, () => 'reset');   // refused with 413, or the connection is cut: either way it is not accepted
  assert.ok(big === 413 || big === 'reset', 'oversize body refused, got ' + big);
  assert.equal((await fetch(u.origin + '/api/other', { headers: { 'x-agent-receipt-token': u.searchParams.get('t') } })).status, 404, 'unknown path');
  // a rebinding attack arrives with a foreign Host header; fetch cannot set Host, so use a raw request
  const { request } = await import('node:http');
  const status = await new Promise((res, rej) => { const q = request({ host: '127.0.0.1', port: u.port, path: '/' + u.search, headers: { host: 'evil.example:' + u.port } }, r => { r.resume(); res(r.statusCode); }); q.on('error', rej); q.end(); });
  assert.equal(status, 421, 'foreign Host header (DNS rebinding)');
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal((await decide(url, ok)).status, 200, 'the real decision still works after all the refused ones');
  assert.equal((await decide(url, ok)).status, 409, 'a second decision');
  await h.exited;
});

test('plan text cannot run as markup: a script tag in the plan only appears escaped inside the JSON data block', async () => {
  const evil = '# x\n\n</script><script>window.pwned=1</script><img src=x onerror=alert(1)>\n';
  const h = startHook(iso.env, hookInput({ plan: evil, sessionId: 'sess-xss' }));
  const url = await h.url;
  const html = await (await fetch(url)).text();
  assert.ok(!html.includes('</script><script>window.pwned'), 'the closing tag is escaped');
  assert.ok(html.includes('\\u003c/script\\u003e\\u003cscript\\u003ewindow.pwned'), 'it is present only as an escaped string');
  assert.ok(!/<img src=x/.test(html));
  await decide(url, { verdict: 'deny', annotations: [], general: 'x' });
  await h.exited;
});
