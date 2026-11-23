// Test helpers. Two rules (same as the rest of the series):
//  1. No test touches the real home: the real home is FORBIDDEN, HOME/USERPROFILE/CLAUDE_CONFIG_DIR/AGENT_RECEIPT_HOME point at a temp
//     dir, and the tool's guard() throws if anything resolves under the real one.
//  2. No fake key is written as a literal (GitHub push protection blocks a push over anything key-shaped): every key is assembled at
//     run time, and tests/repo.test.js fails the build if a tracked file contains one.

import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CLI = join(HERE, '..', 'skills', 'agent-receipt', 'scripts', 'agent-receipt.js');
const REAL_HOME = homedir();

export function isolate() {
  const root = mkdtempSync(join(tmpdir(), 'ar-t-'));
  const home = join(root, 'home'), claude = join(home, '.claude'), data = join(home, '.agent-receipt'), proj = join(root, 'shop');
  for (const d of [home, join(claude, 'projects', 'C--shop'), proj]) mkdirSync(d, { recursive: true });
  const env = { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claude, AGENT_RECEIPT_HOME: data, AGENT_RECEIPT_FORBID_PREFIX: REAL_HOME, AGENT_RECEIPT_OPEN: '0' };
  return { root, home, claude, data, proj, env, projects: join(claude, 'projects', 'C--shop') };
}

function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const B62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const pick = (alphabet, n, seed) => { const r = mulberry32(seed); let s = ''; for (let i = 0; i < n; i++) s += alphabet[Math.floor(r() * alphabet.length)]; return s; };
export const body = (n, seed) => 'aB3' + pick(B62, n, seed).slice(3);
export const K = {
  stripe: (seed = 1) => ['sk', 'live', body(26, seed)].join('_'),
  github: (seed = 1) => 'gh' + 'p_' + body(36, seed),
  aws: (seed = 1) => 'AK' + 'IA' + pick('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 16, seed),
};

export const PLAN = '# Add retry to the webhook\n\n1. Read `src/webhook.js`.\n2. Wrap the call in a retry with 3 attempts.\n3. Add a test and run `npm test`.\n';

export function hookInput({ plan = PLAN, sessionId = 'sess-0001', cwd = 'C:/shop', event = 'PermissionRequest', tool = 'ExitPlanMode', extra = {} } = {}) {
  return JSON.stringify({ session_id: sessionId, cwd, transcript_path: 'x', permission_mode: 'plan', hook_event_name: event, tool_name: tool, tool_input: { plan, planFilePath: 'C:/x/.claude/plans/p.md', ...extra } });
}

// start the hook as a child process (the way Claude Code does), wait for the review URL on stderr
export function startHook(env, raw, { timeoutSeconds } = {}) {
  const child = spawn(process.execPath, [CLI, 'hook'], { env: { ...process.env, ...env, ...(timeoutSeconds ? { AGENT_RECEIPT_TIMEOUT_SECONDS: String(timeoutSeconds) } : {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', d => { stdout += d; }); child.stderr.on('data', d => { stderr += d; });
  const exited = new Promise(r => child.on('close', code => r({ code, stdout, stderr })));
  const url = new Promise((resolve, reject) => {
    const t = setInterval(() => { const m = /(http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+)/.exec(stderr); if (m) { clearInterval(t); resolve(m[1]); } }, 20);
    exited.then(() => { clearInterval(t); reject(new Error('hook exited before printing a URL: ' + stderr)); });
  });
  url.catch(() => {});                      // a hook that exits on purpose never prints a URL
  child.stdin.end(raw);
  return { child, url, exited };
}

export async function decide(url, body, { origin, token, headers = {} } = {}) {
  const u = new URL(url);
  return fetch(`${u.origin}/api/decision`, { method: 'POST', headers: { 'content-type': 'application/json', origin: origin ?? u.origin, 'x-agent-receipt-token': token ?? u.searchParams.get('t'), ...headers }, body: JSON.stringify(body) });
}

// a Claude Code log with one or more ExitPlanMode calls and their results
export function planLog(dir, sessionId, calls) {
  let n = 0;
  const t0 = Date.now();
  const l = (o) => JSON.stringify({ uuid: 'u' + (++n), sessionId, timestamp: new Date(t0 + n * 1000).toISOString(), ...o }) + '\n';
  const lines = [];
  calls.forEach((c, i) => {
    lines.push(l({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tp' + i, name: 'ExitPlanMode', input: { plan: c.plan, planFilePath: 'C:/x/.claude/plans/p.md' } }] } }));
    if (c.result) lines.push(l({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tp' + i, content: c.result, ...(c.isError ? { is_error: true } : {}) }] } }));
    (c.after || []).forEach((a, j) => lines.push(l({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `a${i}-${j}`, name: a.name, input: a.input }] } })));
  });
  const file = join(dir, sessionId + '.jsonl');
  writeFileSync(file, lines.join(''));
  return file;
}
export const APPROVED = 'User has approved your plan. You can now start coding. Start with updating your todo list if applicable';
export const REJECTED = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
