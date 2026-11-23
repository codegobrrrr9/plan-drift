// Secrets never reach a receipt. Plan text and annotations go through redactText() before they are stored; the finished receipt
// is scanned again by leaks(), and a receipt that still holds a secret-shaped value is not written. Detection is the agent-residue
// detector (heuristic; its first benchmark recall was 91.3% on a corpus its author wrote), so this is a strong filter, not a guarantee.

import { detect } from './detect.js';

export function redactText(text, tally) {
  if (typeof text !== 'string' || text.length < 8) return text;
  const found = detect(text, { low: true }).filter(f => !f.placeholder);
  if (!found.length) return text;
  let out = '', at = 0;
  for (const f of found) {
    out += text.slice(at, f.start) + `[redacted:${f.type}]`;
    at = f.end;
    if (tally) tally.set(f.type, (tally.get(f.type) || 0) + 1);
  }
  return out + text.slice(at);
}

export function leaks(text) {
  const found = detect(String(text), { low: false }).filter(f => !f.placeholder);
  const types = {};
  for (const f of found) types[f.type] = (types[f.type] || 0) + 1;
  return { count: found.length, types };
}
