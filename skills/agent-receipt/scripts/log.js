// Reads a Claude Code session log for ExitPlanMode calls: which plan was proposed (hashed, never kept), what the result said, and what
// the agent did until the next plan. Shapes confirmed on a real install by printing key paths and result prefixes only (2026-11-23):
//   assistant tool_use {name:'ExitPlanMode', id, input:{plan, planFilePath}}
//   user tool_result {tool_use_id, content:string, is_error}
//     approved: is_error false, "User has approved your plan. You can now start coding. ..."
//     rejected: is_error true,  "The user doesn't want to proceed with this tool use. The tool use was rejected ..."
// What a hook-issued deny looks like in the log has NOT been confirmed live (see docs/hook-contract.md); verify treats any is_error
// result as a rejection and looks for the receipt's marker in it.

import { createHash } from 'node:crypto';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readLines, MAX_LINE } from './read.js';
import { roots, guard } from './paths.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');
export const normPlan = (s) => String(s).replace(/\s+/g, ' ').trim();
export const planHashes = (plan) => ({ sha256: sha(String(plan)), normSha256: sha(normPlan(plan)) });

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const resultText = (c) => typeof c === 'string' ? c : (Array.isArray(c) ? c.map(b => (b && b.type === 'text' ? b.text : '')).join('\n') : '');

export function findLog(sessionId, env = process.env) {
  if (!sessionId) return null;
  const base = roots(env).projects;
  let dirs; try { dirs = readdirSync(guard(base, env)); } catch { return null; }
  for (const d of dirs) { const f = join(base, d, sessionId + '.jsonl'); if (existsSync(f)) return f; }
  return null;
}

export async function readPlanCalls(file) {
  const calls = [], byId = new Map();
  let current = null;
  for await (const { text } of readLines(file)) {
    if (text.length > MAX_LINE) continue;
    if (!text.includes('"tool_use"') && !text.includes('"tool_result"')) continue;
    let o; try { o = JSON.parse(text); } catch { continue; }
    if (o.isSidechain) continue;
    const c = o.message && o.message.content;
    if (!Array.isArray(c)) continue;
    for (const b of c) {
      if (!b) continue;
      if (b.type === 'tool_use') {
        if (b.name === 'ExitPlanMode') {
          const plan = String(b.input && b.input.plan || '');
          const call = { toolUseId: b.id, ts: o.timestamp || null, ...planHashes(plan), planChars: plan.length, planFilePath: (b.input && b.input.planFilePath) || null, result: null, after: { edits: [], commands: 0, tools: 0, prompts: 0 } };
          calls.push(call); byId.set(b.id, call); current = call;
        } else if (current) {
          current.after.tools++;
          if (EDIT_TOOLS.has(b.name)) {
            const p = b.input && (b.input.file_path || b.input.notebook_path);
            const isPlanFile = p && (p === current.planFilePath || /[\\/]\.claude[\\/]plans[\\/]/.test(p));   // revising the plan file after a rejection is expected
            if (p && !isPlanFile && !current.after.edits.includes(p)) current.after.edits.push(p);
          }
          else if (b.name === 'Bash' || b.name === 'PowerShell') current.after.commands++;
        }
      } else if (b.type === 'tool_result' && byId.has(b.tool_use_id)) {
        byId.get(b.tool_use_id).result = { text: resultText(b.content), isError: !!b.is_error, ts: o.timestamp || null };
      }
    }
  }
  return calls;
}
