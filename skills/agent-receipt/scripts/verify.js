// The cross-check: for each receipt, find the same plan in the agent's own session log and say what the log shows.
//   DELIVERED          the log has this plan, and the result of the call matches the verdict (and, for a rejection, carries this receipt's marker)
//   DELIVERED (no marker)   a rejection is in the log but the reviewer's message is not visible in the result text
//   MISMATCH           the log shows the opposite verdict (you approved, the log says rejected, or the reverse)
//   PLAN DIFFERS       the log has a plan call at about that time, but not this plan text
//   NOT SEEN IN LOG    no log for the session, or no plan call in it
// For a rejection it also says FOLLOWED (no file edits before the next plan) or DEVIATED (the agent edited files without a new plan).
// It reports what the log shows. It cannot say the agent understood the feedback.

import { findLog, readPlanCalls } from './log.js';
import { driftOf } from './drift.js';

export const marker = (id) => `[agent-receipt:${id}]`;

export async function crossCheck(receipt, env = process.env, cache = new Map()) {
  const sid = receipt.session && receipt.session.id;
  const file = findLog(sid, env);
  if (!file) return { status: 'NOT SEEN IN LOG', detail: sid ? 'no session log found for this session id' : 'the receipt has no session id' };
  if (!cache.has(file)) cache.set(file, await readPlanCalls(file));
  const calls = cache.get(file);
  const t0 = Date.parse(receipt.time) || 0;
  const same = calls.filter(c => c.sha256 === receipt.subject.sha256 || (receipt.subject.normSha256 && c.normSha256 === receipt.subject.normSha256));
  if (!same.length) {
    const near = calls.some(c => c.ts && Math.abs(Date.parse(c.ts) - t0) < 15 * 60 * 1000);
    return near ? { status: 'PLAN DIFFERS', detail: 'the log has a plan call at about that time, but its text is not the text you reviewed' } : { status: 'NOT SEEN IN LOG', detail: calls.length ? 'no plan call in the log matches this plan' : 'the log has no plan call' };
  }
  // the matching call closest in time to the receipt
  const call = same.reduce((a, b) => Math.abs(Date.parse(b.ts) - t0) < Math.abs(Date.parse(a.ts) - t0) ? b : a);
  const idx = calls.indexOf(call);
  const r = call.result;
  const then = `then ${call.after.edits.length} file(s) edited, ${call.after.commands} command(s) run`;
  if (!r) return { status: 'NOT SEEN IN LOG', detail: 'the plan call is in the log but it has no result' };
  const approved = !r.isError && /approved your plan/i.test(r.text);
  const rejected = r.isError;
  if (receipt.verdict === 'approve') {
    if (approved) { const d = driftOf(call); return { status: 'DELIVERED', drift: d.status, detail: `the log shows the plan approved; ${then}; ${d.summary}` }; }
    return { status: 'MISMATCH', detail: 'you approved, but the log shows the plan call was ' + (rejected ? 'rejected' : 'not approved') };
  }
  if (approved) return { status: 'MISMATCH', detail: `you chose ${receipt.verdict}, but the log shows the plan approved` };
  const observed = /^observed/.test(receipt.source || '');                    // observe mode: no reviewer message, so no marker to look for
  const seen = observed || r.text.includes(marker(receipt.id));
  const nextPlan = calls[idx + 1];
  const deviated = call.after.edits.length > 0;                                // files (other than the plan file) edited before any new plan
  const followed = !deviated ? 'FOLLOWED' : 'DEVIATED';
  return { status: seen ? 'DELIVERED' : 'DELIVERED (no marker)', follow: followed, detail: `${observed ? 'the log shows the plan rejected' : seen ? 'your message is in the log' : 'a rejection is in the log, but your message is not visible in it'}; ${followed === 'FOLLOWED' ? (nextPlan ? 'the agent proposed a new plan' : 'no file edits followed') : 'the agent edited ' + call.after.edits.length + ' file(s) before any new plan'}` };
}
