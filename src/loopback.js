'use strict';

// The way back from the browser's sign-in page without the browser's "Open Z?" box (O 13.12, plan-gdesk-loopback-r0 +
// Closure-old's plan review): RFC 8252 §7.3 loopback, the return every desktop app uses.
//
// While one sign-in attempt waits (browserSignin.js), the app listens on 127.0.0.1 only, on a port the system picks, and
// the page is opened with &lp=<port>. After the person's own click on "Continue to the Z app as …" (the click stays:
// 127.0.0.1 is shared by every account on a computer, so the person must see that the flow is theirs), the page
// replaces itself with http://127.0.0.1:<lp>/zid-signin?n=<nonce>&d=<sealed>, exactly the n and d of the
// me.orvalen.z://signin address. The listener hands that address to the same take() the system address goes through:
// only this attempt's private key opens it, one use. Nothing else changes; without lp (an older page) the z:// address
// still works.
//
// The listener answers one GET on this exact path, with the Host header exactly 127.0.0.1:<port> (no DNS rebinding),
// no CORS headers, and a static page without script. Anything else gets 404 and the listener stays (a stray request or a
// forged address cannot cancel the real attempt). It closes after the address was taken, when the attempt ended, when
// a new attempt starts, and after the attempt's ten minutes.

const PATH = '/zid-signin';
const HOST = '127.0.0.1';
const TTL_MS = 10 * 60 * 1000;
const MAX_URL = 8192 + 64;

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  Connection: 'close',
};

/**
 * @param {{ http: object, scheme: string, onLink: (link: string) => ({ ok: boolean, why?: string }), page: (kind: 'done'|'again') => string, ttl?: number }} o
 */
function createLoopback({ http, scheme, onLink, page, ttl = TTL_MS }) {
  let cur = null; // { server, port, timer }

  function close() {
    if (!cur) return;
    const c = cur;
    cur = null;
    clearTimeout(c.timer);
    try {
      c.server.close();
    } catch {
      /* already closed */
    }
  }

  function send(res, code, body) {
    res.writeHead(code, { ...HEADERS, 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  }

  function handle(me, req, res) {
    if (cur !== me || !me.port) return send(res, 404, '');
    const url = String(req.url || '');
    if (req.method !== 'GET' || req.headers.host !== `${HOST}:${me.port}` || !url.startsWith(PATH + '?') || url.length > MAX_URL) return send(res, 404, '');
    let u;
    try {
      u = new URL(url, `http://${HOST}:${me.port}`);
    } catch {
      return send(res, 404, '');
    }
    if (u.pathname !== PATH || [...u.searchParams.keys()].join() !== 'n,d') return send(res, 404, '');
    const n = u.searchParams.get('n') || '';
    const d = u.searchParams.get('d') || '';
    const r = onLink(`${scheme}://signin?n=${encodeURIComponent(n)}&d=${encodeURIComponent(d)}`) || {};
    if (r.ok) {
      send(res, 200, page('done'));
      return close();
    }
    if (r.why === 'none' || r.why === 'expired') {
      send(res, 410, page('again'));
      return close();
    }
    return send(res, 404, '');
  }

  /** A new listener for a new attempt (any earlier one closes). Resolves to its port. */
  function open() {
    close();
    return new Promise((resolve, reject) => {
      const server = http.createServer();
      const me = { server, port: 0, timer: null };
      cur = me;
      server.on('request', (req, res) => handle(me, req, res));
      server.on('error', (e) => {
        if (cur === me) close();
        reject(e);
      });
      server.listen(0, HOST, () => {
        if (cur !== me) {
          try {
            server.close();
          } catch {
            /* closed */
          }
          return reject(new Error('replaced'));
        }
        me.port = server.address().port;
        me.timer = setTimeout(() => {
          if (cur === me) close();
        }, ttl);
        if (me.timer && me.timer.unref) me.timer.unref();
        resolve(me.port);
      });
    });
  }

  return { open, close, port: () => (cur && cur.port) || 0 };
}

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The tab's page after the return: static, no script, in the app's language. */
function pageHtml({ lang, dir, title, body }) {
  return `<!doctype html><html lang="${esc(lang)}" dir="${dir === 'rtl' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>html{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f5f5f7;color:#1d1d1f}@media(prefers-color-scheme:dark){body{background:#1c1c1e;color:#f5f5f7}}main{max-width:26rem;padding:2rem;text-align:center}h1{font-size:1.3rem;margin:0 0 .5rem}p{margin:0;opacity:.75}</style></head><body><main><h1>${esc(title)}</h1><p>${esc(body)}</p></main></body></html>`;
}

module.exports = { PATH, HOST, TTL_MS, createLoopback, pageHtml };
