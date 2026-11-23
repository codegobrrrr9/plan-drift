// The local review server. Plannotator's open issue #956 is a local plan server with unauthenticated code-execution endpoints (no Origin,
// CSRF or auth check). This one is built the other way round:
//   - binds 127.0.0.1 only, on a random port
//   - the page needs a one-time token (in the URL, and sent back in a header); no token, no page, no API
//   - Host must be this server's own address (stops DNS rebinding); a POST must carry a same-origin Origin and a JSON content type
//   - one decision only; 1 MB body cap; no CORS headers; nothing is executed from a request
// It serves one plan and one decision, then closes.

import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { renderPage } from './page.js';

const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export function startReview({ plan, meta, onDecision, port = 0 }) {
  const token = randomBytes(16).toString('hex');
  let decided = false, srv, resolveDone;
  const done = new Promise(r => { resolveDone = r; });

  const handler = async (req, res) => {
    const addr = srv.address();
    const own = new Set([`127.0.0.1:${addr.port}`, `localhost:${addr.port}`]);
    const origins = new Set([`http://127.0.0.1:${addr.port}`, `http://localhost:${addr.port}`]);
    const send = (code, body, type = 'application/json; charset=utf-8', extra = {}) => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', ...extra });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (!own.has(String(req.headers.host || '').toLowerCase())) return send(421, { error: 'wrong host' });
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === 'GET' && url.pathname === '/') {
      if (!safeEq(url.searchParams.get('t') || '', token)) return send(403, { error: 'missing or wrong token' });
      const nonce = randomBytes(12).toString('base64');
      return send(200, renderPage({ plan, meta, nonce }), 'text/html; charset=utf-8', {
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        'x-frame-options': 'DENY',
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/decision') {
      if (!safeEq(req.headers['x-agent-receipt-token'] || '', token)) return send(403, { error: 'missing or wrong token' });
      if (!origins.has(String(req.headers.origin || ''))) return send(403, { error: 'bad origin' });
      if (!/^application\/json(?:;|$)/i.test(String(req.headers['content-type'] || ''))) return send(415, { error: 'json only' });
      if (decided) return send(409, { error: 'a decision was already made' });
      if (Number(req.headers['content-length'] || 0) > 1_000_000) return send(413, { error: 'too large' }, 'application/json; charset=utf-8', { connection: 'close' });
      let size = 0; const chunks = [];
      for await (const c of req) { size += c.length; if (size > 1_000_000) return send(413, { error: 'too large' }); chunks.push(c); }
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, { error: 'bad json' }); }
      if (!['approve', 'request_changes', 'deny'].includes(body.verdict)) return send(400, { error: 'bad verdict' });
      decided = true;
      try {
        const out = await onDecision({
          verdict: body.verdict,
          general: String(body.general || '').slice(0, 5000),
          annotations: (Array.isArray(body.annotations) ? body.annotations : []).slice(0, 200).map(a => ({ quote: String(a.quote || '').slice(0, 400), block: Number.isInteger(a.block) ? a.block : -1, comment: String(a.comment || '').slice(0, 2000) })),
        });
        send(200, { ok: true, verdict: body.verdict, receipt: out && out.id });
        resolveDone(out);
      } catch (e) { decided = false; send(500, { error: 'could not record the decision: ' + String(e && e.message || e).slice(0, 200) }); }
      return;
    }
    send(404, { error: 'not found' });
  };

  return new Promise((resolve, reject) => {
    srv = createServer((req, res) => { handler(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch { /* closed */ } }); });
    srv.on('error', reject);
    srv.listen(port, '127.0.0.1', () => {
      const { port: p } = srv.address();
      resolve({ url: `http://127.0.0.1:${p}/?t=${token}`, port: p, token, done, close: () => new Promise(r => { srv.close(() => r()); srv.closeAllConnections && srv.closeAllConnections(); }) });
    });
  });
}
