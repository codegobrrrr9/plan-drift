// Streaming reads. A real Claude Code session log can be over 100 MB (images, request blobs), so nothing here reads a file whole.
// Codex writes rollouts as .jsonl.zst; Node 22.15+ (or 23.8+) can read them, older Node reports the file as unreadable.

import { createReadStream, readdirSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import zlib from 'node:zlib';
import { guard } from './paths.js';

export const NEVER = /(?:^|[\\/])(?:auth\.json|\.credentials\.json|credentials\.json|\.netrc)$/i;
export const MAX_LINE = 25 * 1024 * 1024;           // a line longer than this (an inlined video, say) is skipped and counted

export async function* readLines(file) {
  guard(file);
  if (NEVER.test(file)) throw new Error('refusing to read a credentials file');
  let input = createReadStream(file);
  if (file.endsWith('.zst')) {
    if (typeof zlib.createZstdDecompress !== 'function') throw new Error('zstd needs Node 22.15 or newer');
    input = input.pipe(zlib.createZstdDecompress());
  }
  input.setEncoding('utf8');
  const rl = createInterface({ input, crlfDelay: Infinity });
  let n = 0;
  for await (const text of rl) { n++; yield { n, text }; }
}

export function walk(dir, { depth = 6, filter = () => true } = {}) {
  const out = [];
  const go = (d, left) => {
    let names; try { names = readdirSync(guard(d)); } catch { return; }
    for (const name of names) {
      const p = join(d, name);
      let st; try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { if (left > 0) go(p, left - 1); continue; }
      if (NEVER.test(p)) continue;
      if (filter(p, st)) out.push({ file: p, size: st.size, mtime: st.mtimeMs });
    }
  };
  go(dir, depth);
  return out;
}
