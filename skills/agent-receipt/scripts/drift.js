// Plan drift: did the agent stay inside the plan it was approved for?
// It compares the files the plan names with the files the agent then edited (and read), from the agent's own session log.
// This is a heuristic on file names, nothing more:
//   outside   files edited that the plan does not name (a name match, a path-suffix match or a directory the plan names counts as named)
//   untouched files the plan names that the agent neither edited nor read
// A plan that says "the auth module" names no file, so it cannot be checked: the result is NO FILES NAMED, not a pass.

const EXT = /\.[A-Za-z][A-Za-z0-9]{0,7}$/;

const DOTFILES = new Set(['.gitignore', '.env', '.env.example', '.npmrc', '.nvmrc', '.eslintrc', '.prettierrc', '.dockerignore', '.editorconfig', '.babelrc', '.gitattributes']);
const KNOWN_EXT = new Set('js mjs cjs ts tsx jsx json md mdx html htm css scss less py rb go rs java kt swift c h cpp cs php sh bash ps1 bat yml yaml toml txt csv xml svg png jpg jpeg gif webp ico pdf lock env sql glb gltf obj mp3 mp4 wav ini cfg conf vue svelte astro gradle plist'.split(' '));
const LIBRARY = /^[A-Z][A-Za-z0-9]*\.(js|ts|io|net|py)$/;                // a capitalised bare name like Three.js; App.js only counts when the plan wrote it in backticks

const clean = (s) => String(s).replace(/\\/g, '/').replace(/^\.\//, '').replace(/[),.;:'"`]+$/, '').replace(/^[('"`]+/, '');

// File-like tokens in plan text: `src/a.js`, README.md, lib/, C:/x/y.ts. URLs, versions and plain words are skipped.
export function extractPlanFiles(plan) {
  const found = new Set();
  const text = String(plan || '').replace(/https?:\/\/\S+/g, ' ');
  const backticked = new Set([...text.matchAll(/`([^`\n]+)`/g)].map(m => clean(m[1])));
  for (const m of text.matchAll(/[A-Za-z0-9_@.~\-/\\:]+/g)) {
    let t = clean(m[0]);
    if (!t || t.length > 200) continue;
    if (/^[\d.]+$/.test(t)) continue;                                   // 3.2.1
    if (t.endsWith('/') && t.length > 1 && /[A-Za-z]/.test(t)) { found.add(t); continue; }
    if (/^\.[A-Za-z]/.test(t) && !t.includes('/') && t.lastIndexOf('.') === 0) { if (DOTFILES.has(t.toLowerCase())) found.add(t); continue; }   // ".html" or ".glb" alone is an extension, not a file
    if (!EXT.test(t)) continue;
    if (/^(e\.g|i\.e|etc|vs)\.?$/i.test(t)) continue;
    // a bare name (no slash, not in backticks) must carry a file extension we know: window.print and obj.method are code, not files
    if (!t.includes('/') && !backticked.has(t) && !KNOWN_EXT.has(t.slice(t.lastIndexOf('.') + 1).toLowerCase())) continue;
    if (LIBRARY.test(t) && !backticked.has(t)) continue;                  // Three.js, Node.js: a library, unless the plan wrote it as `code`
    found.add(t);
  }
  return [...found];
}

const norm = (p) => String(p).replace(/\\/g, '/').toLowerCase();
const base = (p) => p.slice(p.lastIndexOf('/') + 1);

export function isNamed(path, planned) {
  const e = norm(path);
  for (const raw of planned) {
    const p = norm(raw);
    if (p.endsWith('/')) { if (('/' + e).includes('/' + p) || ('/' + e + '/').includes('/' + p)) return true; continue; }
    if (e === p || e.endsWith('/' + p)) return true;
    if (!p.includes('/') && base(e) === p) return true;
  }
  return false;
}

const short = (p, cwd) => {
  const e = String(p).replace(/\\/g, '/');
  const c = cwd ? String(cwd).replace(/\\/g, '/').replace(/\/$/, '') : '';
  if (c && e.toLowerCase().startsWith(c.toLowerCase() + '/')) return e.slice(c.length + 1);
  return e.split('/').slice(-3).join('/');
};

// call: one entry from readPlanCalls (planFiles, cwd, after.edits, after.reads)
export function driftOf(call) {
  const planned = call.planFiles || [];
  const edits = (call.after && call.after.edits) || [];
  const reads = (call.after && call.after.reads) || [];
  if (!planned.length) return { status: 'NO FILES NAMED', planned: 0, edited: edits.length, outside: [], untouched: [], summary: `the plan names no files, so drift cannot be checked; the agent edited ${edits.length} file(s)` };
  const outside = edits.filter(e => !isNamed(e, planned));
  const touched = [...edits, ...reads];
  const untouched = planned.filter(p => !touched.some(t => isNamed(t, [p])));
  const status = outside.length ? 'DRIFT' : 'IN PLAN';
  const parts = [`plan names ${planned.length} file(s), agent edited ${edits.length}`];
  if (outside.length) parts.push(`${outside.length} not in the plan: ${outside.slice(0, 5).map(p => short(p, call.cwd)).join(', ')}${outside.length > 5 ? ', …' : ''}`);
  if (untouched.length) parts.push(`${untouched.length} named but never touched: ${untouched.slice(0, 5).join(', ')}${untouched.length > 5 ? ', …' : ''}`);
  return { status, planned: planned.length, edited: edits.length, outside: outside.map(p => short(p, call.cwd)), untouched, summary: parts.join('; ') };
}
