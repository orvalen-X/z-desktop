'use strict';

// Where Z lives. Only Z loads inside the Z window.
// Everything else opens in the person's normal browser.

const { product } = require('./product');

const START_URL = product.startUrl;

// Z itself, exact hosts only (no subdomains). The marketing site is not here on purpose: the window shows Z.
const APP_HOSTS = product.appHosts;

// Google blocks sign-in inside embedded browsers such as this one, so Z's Google sign-in runs in the person's browser
// and comes back to the app (browserSignin.js). Its start: Base44's provider sign-in (/api/apps/auth/login, where
// Google is the default provider; on Z's own address or on base44.app) or Google's own page.
const GOOGLE_SIGNIN_HOSTS = ['accounts.google.com'];
const AUTH_HOSTS = [...product.appHosts, 'base44.app'];
const AUTH_LOGIN_PATH = '/api/apps/auth/login';
// Z ID's email-code sign-in (O 06.12) starts as Base44's SSO sign-in for Z's app. Like Google it would end in the
// browser's Z, so it goes to the browser through the same page (desktop-signin with &via=zid).
const ZID_LOGIN_PATH = /^\/api\/apps\/[a-f0-9]{24}\/auth\/sso\/login$/;

function hostMatches(host, list) {
  const h = String(host || '').toLowerCase();
  return list.some((d) => h === d || h.endsWith('.' + d));
}

function parse(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function isAppUrl(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && u.port === '' && APP_HOSTS.includes(u.hostname.toLowerCase());
}

// Today the window shows exactly the Z hosts. Kept separate so later layers can widen one without the other.
function isInWindowUrl(url) {
  return isAppUrl(url);
}

function isGoogleSignIn(url) {
  const u = parse(url);
  if (!u || u.protocol !== 'https:') return false;
  if (hostMatches(u.hostname, GOOGLE_SIGNIN_HOSTS)) return true;
  return hostMatches(u.hostname, AUTH_HOSTS) && u.pathname.replace(/\/+$/, '') === AUTH_LOGIN_PATH;
}

// Babi 0.1.0 test (O 23.12: after Zpass the app opened in a browser tab): on a product's own Z ID host the in-page card
// finishes through <own host>/p (z: src/lib/auth/zidInpage.js), which hands over to the issuer (/far, then Base44's SSO
// start and the issuer's /authorize, which sends it back to <own host>/authorize). That hand-off is a sign-in start like
// Base44's SSO start, and the issuer's two hops are part of its chain. Z has no own host (its host is the issuer): no change.
const ZID_OWN_HOST = product.zidHost !== product.zidIssuer;
const ZID_ISSUER_PATHS = ['/far', '/authorize'];

function isZidSignIn(url) {
  const u = parse(url);
  if (!u || u.protocol !== 'https:' || u.port !== '') return false;
  const p = u.pathname.replace(/\/+$/, '');
  if (ZID_OWN_HOST && u.hostname.toLowerCase() === product.zidHost && p === '/p') return true;
  return hostMatches(u.hostname, AUTH_HOSTS) && ZID_LOGIN_PATH.test(p);
}

// Z ID in the window (S1d, O 08.12): a Z ID sign-in that starts on Z's own page (the code was already typed in Z's
// card) stays in the Z window for its whole SSO chain, so the code typed in the window counts there: Base44's SSO
// start and return on Z's address or base44.app, the Z ID Worker, and Base44's SSO callback. navGuard allows these only
// for a short while after that start; anything else still goes to the browser.
const ZID_HOST = product.zidHost;
const ZID_SSO_PATH = /^\/api\/apps\/[a-f0-9]{24}\/auth\/sso(\/[a-z]+)?$/;
const ZID_CALLBACK_HOST = 'app.base44.com';
// Base44's SSO start on Z's address now answers 307 to the same start on app.base44.com (seen 16.12: a code typed in the
// app went to the browser from there, which asked for a second code), so its start is part of the chain too.
const ZID_CALLBACK_PATH = /^\/api\/apps\/[a-f0-9]{24}\/auth\/sso\/(login|callback)$/;

function isZidChainUrl(url) {
  const u = parse(url);
  if (!u || u.protocol !== 'https:' || u.port !== '') return false;
  const h = u.hostname.toLowerCase();
  const p = u.pathname.replace(/\/+$/, '');
  if (h === ZID_HOST) return true;
  if (ZID_OWN_HOST && h === product.zidIssuer) return ZID_ISSUER_PATHS.includes(p);
  if (h === ZID_CALLBACK_HOST) return ZID_CALLBACK_PATH.test(p);
  return hostMatches(h, AUTH_HOSTS) && ZID_SSO_PATH.test(p);
}

// sign-in unify L2b: the addresses of a Z ID sign-in start only (Z ID's /authorize, Base44's SSO start and callback).
// A stray one is dropped and Z's own window signs in; Z ID's other pages (the "it wasn't me" lock link in its mails,
// Closure-old S1 on z-desktop#73) still open in the browser like any link.
function isZidStrayUrl(url) {
  if (!isZidChainUrl(url)) return false;
  const u = parse(url);
  if (u.hostname.toLowerCase() !== ZID_HOST) return true;
  return u.pathname.replace(/\/+$/, '') === '/authorize';
}

function isExternalSafe(url) {
  const u = parse(url);
  return !!u && (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:');
}

module.exports = {
  START_URL,
  isAppUrl,
  isInWindowUrl,
  isGoogleSignIn,
  isZidSignIn,
  isZidChainUrl,
  isZidStrayUrl,
  isExternalSafe,
  hostMatches,
};
