'use strict';

// Google sign-in through the person's own browser (O 05.12). Google refuses sign-in inside apps like this one, so the
// sign-in happens in the browser and comes back here (RFC 8252, the pattern every desktop app uses):
//
// 1. Z inside the window heads for Google. The app makes a one-time key pair and opens, in the browser,
//    https://orvalen.me/desktop-signin?k=<public key>&n=<nonce>&lang=<xx>.
// 2. That page signs in with Google there, seals the new sign-in to the public key (ECDH P-256 + HKDF-SHA256 +
//    AES-256-GCM, the nonce as salt and in the AAD) and, on the person's click, opens
//    me.orvalen.z://signin?n=<nonce>&d=<sealed>. The browser keeps no sign-in of its own.
// 3. The system hands that address to this app (second-instance on Windows and Linux, open-url on macOS). Only the
//    private key, kept in memory here, opens it: a program that catches or reads the address learns nothing, and a
//    made-up address is refused. One attempt at a time, ten minutes, one use. Nothing goes through Z's server.
//
// The page side is src/components/auth/desktopSignin/ in orvalen-X/z (sealSignin.js there is the other half of open()).

const SCHEME = 'me.orvalen.z';
const PAGE = 'https://orvalen.me/desktop-signin';
const TTL_MS = 10 * 60 * 1000;
const INFO = 'z-desktop-signin v1';
const AAD_PREFIX = 'zds1|';
const MAX_LINK = 8192;
const PUB_LEN = 65; // uncompressed P-256 point
const IV_LEN = 12;
const TAG_LEN = 16;
const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;
const DEV_RE = /^[0-9a-f]{64}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_TOKEN = 4096;

/** The sign-in address among a launch's arguments (Windows and Linux pass it as one argument), or ''. */
function linkOf(argv) {
  if (!Array.isArray(argv)) return '';
  const hit = argv.find((a) => typeof a === 'string' && a.length <= MAX_LINK && a.toLowerCase().startsWith(SCHEME + ':'));
  return hit || '';
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');

function createBrowserSignin({ crypto, openExternal, lang = () => 'en', now = () => Date.now() }) {
  let pending = null;

  /**
   * A new attempt (any earlier one ends) and the page opened in the browser. Returns the page address.
   * dev (Google only, 0.4.33, O 13.12): the Z window's own device hash (its zid_dev), so Z ID's Google on the page
   * approves this app's device; the email code never carries it (its forged-link risk keeps the approval screen).
   */
  function start(via, dev) {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const n = b64u(crypto.randomBytes(16));
    pending = { ecdh, n, at: now() };
    const url = `${PAGE}?k=${b64u(ecdh.getPublicKey())}&n=${n}&lang=${encodeURIComponent(String(lang() || 'en'))}${via === 'zid' ? '&via=zid' : ''}${via !== 'zid' && DEV_RE.test(String(dev || '')) ? '&dv=' + dev : ''}`;
    openExternal(url);
    return url;
  }

  /**
   * An address the system handed over. { ok: true, token } once; otherwise { ok: false, why }:
   * 'none' (no attempt waits: the app restarted, or it was used), 'expired' (over ten minutes), 'bad' (not ours or forged;
   * the waiting attempt stays, so a made-up address cannot cancel the real one).
   */
  function take(link) {
    if (typeof link !== 'string' || link.length > MAX_LINK) return { ok: false, why: 'bad' };
    let u;
    try {
      u = new URL(link);
    } catch {
      return { ok: false, why: 'bad' };
    }
    if (u.protocol !== SCHEME + ':' || u.hostname !== 'signin') return { ok: false, why: 'bad' };
    const n = u.searchParams.get('n') || '';
    const d = u.searchParams.get('d') || '';
    if (!NONCE_RE.test(n) || !/^[A-Za-z0-9_-]+$/.test(d)) return { ok: false, why: 'bad' };
    if (!pending) return { ok: false, why: 'none' };
    if (now() - pending.at > TTL_MS) {
      pending = null;
      return { ok: false, why: 'expired' };
    }
    if (n !== pending.n) return { ok: false, why: 'bad' };
    const raw = Buffer.from(d, 'base64url');
    if (raw.length < PUB_LEN + IV_LEN + TAG_LEN + 1) return { ok: false, why: 'bad' };
    let token;
    try {
      const shared = pending.ecdh.computeSecret(raw.subarray(0, PUB_LEN));
      const key = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.from(n, 'base64url'), INFO, 32));
      const iv = raw.subarray(PUB_LEN, PUB_LEN + IV_LEN);
      const body = raw.subarray(PUB_LEN + IV_LEN, raw.length - TAG_LEN);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(Buffer.from(AAD_PREFIX + n, 'utf8'));
      decipher.setAuthTag(raw.subarray(raw.length - TAG_LEN));
      token = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    } catch {
      return { ok: false, why: 'bad' };
    }
    if (token.length > MAX_TOKEN || !TOKEN_RE.test(token)) return { ok: false, why: 'bad' };
    pending = null;
    return { ok: true, token };
  }

  return { start, take, waiting: () => !!pending && now() - pending.at <= TTL_MS };
}

/** Where Z opens with the new sign-in: Z's own address with ?access_token=, exactly as Google's return reaches Z in a browser. */
function signedInUrl(startUrl, token) {
  const u = new URL(startUrl);
  u.searchParams.set('access_token', token);
  return u.href;
}

module.exports = { SCHEME, PAGE, TTL_MS, INFO, AAD_PREFIX, createBrowserSignin, linkOf, signedInUrl };
