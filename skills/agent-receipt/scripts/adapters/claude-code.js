// Host adapter for Claude Code. An adapter turns one agent's hook contract into the tool's own terms, so a second host (Codex, Gemini)
// is a second file, not a rewrite. describe() says what this host can do, so callers feature-detect instead of switching on a name.
//
// What the official docs establish (https://code.claude.com/docs/en/hooks, read 2026-11-23): PermissionRequest hooks receive session_id,
// transcript_path, cwd, permission_mode, hook_event_name, tool_name, tool_input; a hook answers with
//   {hookSpecificOutput:{hookEventName:'PermissionRequest', decision:{behavior:'allow'|'deny', updatedInput?, message?, interrupt?}}}
// and ExitPlanMode "needs" updatedInput on an allow. The docs do NOT give ExitPlanMode's tool_input shape (read from real logs: {plan,
// planFilePath}), do not show a full deny example, and give no channel for comments on an allow. docs/hook-contract.md lists what is
// still unconfirmed live.

import { basename } from 'node:path';
import { marker } from '../verify.js';

export const name = 'claude-code';

export function describe() {
  return { name, blocksOnReview: true, commentsReachAgent: 'on request_changes and deny only', approveNeedsUpdatedInput: true, logReadable: true, verifiedLive: false };
}

export function parseHookInput(raw) {
  let o; try { o = JSON.parse(raw); } catch { return { ok: false, reason: 'stdin is not JSON' }; }
  if (!o || o.hook_event_name !== 'PermissionRequest') return { ok: false, reason: 'not a PermissionRequest event' };
  if (o.tool_name !== 'ExitPlanMode') return { ok: false, reason: 'not ExitPlanMode' };
  const input = o.tool_input && typeof o.tool_input === 'object' ? o.tool_input : {};
  const plan = typeof input.plan === 'string' ? input.plan : '';
  if (!plan.trim()) return { ok: false, reason: 'the plan text is missing from tool_input' };
  return { ok: true, sessionId: o.session_id || null, cwd: o.cwd || null, project: o.cwd ? basename(String(o.cwd).replace(/\\/g, '/')) : null, transcriptPath: o.transcript_path || null, permissionMode: o.permission_mode || null, toolInput: input, plan, planFilePath: input.planFilePath || null };
}

function feedback(receipt, annotations, general) {
  const lines = [`${marker(receipt.id)} The reviewer ${receipt.verdict === 'deny' ? 'denied' : 'asked for changes to'} your plan. Do not start implementing. Revise the plan and call ExitPlanMode again.`];
  annotations.forEach((a, i) => lines.push(`${i + 1}. On "${a.quote.replace(/\s+/g, ' ').slice(0, 200)}": ${a.comment}`));
  if (general) lines.push(`General: ${general}`);
  return lines.join('\n');
}

// The JSON the hook prints. An approval echoes the original tool_input back as updatedInput, because the docs say ExitPlanMode needs it.
export function formatDecision(receipt, { annotations = [], general = '', toolInput }) {
  const decision = receipt.verdict === 'approve'
    ? { behavior: 'allow', updatedInput: toolInput }
    : { behavior: 'deny', message: feedback(receipt, annotations, general), interrupt: false };
  return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } };
}
