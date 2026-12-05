'use strict';

// Where Z lives. Only Z loads inside the Z window.
// Everything else opens in the person's normal browser.

const START_URL = 'https://orvalen.me/';

// Z itself, exact hosts only (no subdomains). The marketing site is not here on purpose: the window shows Z.
const APP_HOSTS = ['orvalen.me'];

// Google blocks sign-in inside embedded browsers such as this one, so Z's Google sign-in runs in the person's browser
// and comes back to the app (browserSignin.js). Its start: Base44's provider sign-in (/api/apps/auth/login, where
// Google is the default provider; on Z's own address or on base44.app) or Google's own page.
const GOOGLE_SIGNIN_HOSTS = ['accounts.google.com'];
const AUTH_HOSTS = ['orvalen.me', 'base44.app'];
const AUTH_LOGIN_PATH = '/api/apps/auth/login';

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

function isExternalSafe(url) {
  const u = parse(url);
  return !!u && (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:');
}

module.exports = {
  START_URL,
  isAppUrl,
  isInWindowUrl,
  isGoogleSignIn,
  isExternalSafe,
  hostMatches,
};
