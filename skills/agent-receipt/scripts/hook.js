// The hook: Claude Code runs this when the agent asks to leave plan mode. It opens the review page, waits for a decision, writes the
// receipt, and only then prints the answer. Any failure (no browser, timeout, a leak in the receipt, a crash) prints nothing and exits 0,
// which leaves Claude Code to show its own permission prompt. It never allows by default.

import { spawn } from 'node:child_process';
import { userInfo } from 'node:os';
import { startReview } from './server.js';
import { createReceipt, sha256 } from './receipt.js';
import { redactText, leaks } from './redact.js';
import { planHashes } from './log.js';
import * as claude from './adapters/claude-code.js';

export function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url.replace(/&/g, '^&')]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { const c = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true, windowsVerbatimArguments: process.platform === 'win32' }); c.on('error', () => {}); c.unref(); return true; } catch { return false; }
}

export function buildReceiptFields(h, decision) {
  const tally = new Map();
  const cleanText = (t) => redactText(String(t || ''), tally);
  const hashes = planHashes(h.plan);
  const firstLine = (h.plan.split('\n').find(l => l.trim()) || '').replace(/^#+\s*/, '').trim();
  return {
    session: { id: h.sessionId, project: h.project, cwdSha256: h.cwd ? sha256(h.cwd) : null, transcriptSha256: h.transcriptPath ? sha256(h.transcriptPath) : null },
    host: { name: claude.name, permissionMode: h.permissionMode },
    subject: { kind: 'plan', sha256: hashes.sha256, normSha256: hashes.normSha256, chars: h.plan.length, title: cleanText(firstLine).slice(0, 160), planFilePath: h.planFilePath ? 'present' : null, text: cleanText(h.plan).slice(0, 200000), redacted: Object.fromEntries(tally) },
    verdict: decision.verdict,
    annotations: decision.annotations.map(a => ({ quote: cleanText(a.quote), block: a.block, comment: cleanText(a.comment) })),
    general: cleanText(decision.general),
    reviewer: (() => { try { return userInfo().username; } catch { return null; } })(),
  };
}

// returns the JSON text to print, or null to fall through to Claude Code's own prompt
export async function runHook({ raw, env = process.env, log = () => {}, open = openBrowser, timeoutMs }) {
  const h = claude.parseHookInput(raw);
  if (!h.ok) { log(`agent-receipt: ignoring this hook call (${h.reason})`); return null; }
  const limit = timeoutMs || Number(env.AGENT_RECEIPT_TIMEOUT_SECONDS || 3600) * 1000;
  let review;
  try {
    review = await startReview({
      plan: h.plan,
      meta: { project: h.project, session: h.sessionId ? String(h.sessionId).slice(0, 8) : null, hash: planHashes(h.plan).sha256.slice(0, 10) },
      onDecision: async (decision) => {
        const fields = buildReceiptFields(h, decision);
        const bad = leaks(JSON.stringify(fields));
        if (bad.count) throw new Error('a secret-shaped value is still in the comment text; remove it and try again');
        const receipt = createReceipt(fields, env);
        review.decision = { receipt, decision };
        return receipt;
      },
    });
  } catch (e) { log('agent-receipt: could not start the review server: ' + e.message); return null; }

  log(`agent-receipt: review this plan at ${review.url}`);
  if (env.AGENT_RECEIPT_OPEN !== '0') open(review.url);
  let timer;
  const timedOut = new Promise(r => { timer = setTimeout(() => r('timeout'), limit); });
  const result = await Promise.race([review.done, timedOut]);
  clearTimeout(timer);
  await new Promise(r => setTimeout(r, 50));                    // let the browser receive its answer before the server closes
  await review.close();
  if (result === 'timeout' || !review.decision) { log('agent-receipt: no decision before the timeout; Claude Code will ask as usual'); return null; }
  const { receipt, decision } = review.decision;
  return JSON.stringify(claude.formatDecision(receipt, { annotations: receipt.annotations, general: receipt.general, toolInput: h.toolInput }));
}
