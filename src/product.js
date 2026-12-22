'use strict';

// Which product this app is (Babi desktop plan, O 22.12: one base, two products). Everything that names the product
// (its name, its address, its sign-in scheme, where its updates come from) is read from src/products/<id>.json, so the
// shared core never names a product itself. package.json "zProduct" picks the product; without it the app is Z, as
// every release before 0.4.39 was. An unknown or malformed product stops the app at start instead of guessing.

const pkg = require('../package.json');

const PRODUCTS = Object.freeze({ z: require('./products/z.json') });

const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const SCHEME_RE = /^[a-z][a-z0-9.+-]*$/;
const WORD_RE = /^[A-Za-z][A-Za-z0-9]*$/;
const FILE_RE = /^[a-z0-9-]+\.json$/;

function httpsUrl(v) {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.port === '' && !u.username && !u.password && HOST_RE.test(u.hostname) ? u : null;
  } catch {
    return null;
  }
}

// A product description is accepted only whole: every field present and of its exact shape.
function checkProduct(p) {
  const bad = (why) => {
    throw new Error(`product: ${why}`);
  };
  if (!p || typeof p !== 'object') bad('missing');
  if (typeof p.id !== 'string' || !/^[a-z]+$/.test(p.id)) bad('id');
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 30) bad('name');
  if (!Array.isArray(p.appHosts) || !p.appHosts.length || !p.appHosts.every((h) => typeof h === 'string' && HOST_RE.test(h))) bad('appHosts');
  const start = httpsUrl(p.startUrl);
  if (!start || !p.appHosts.includes(start.hostname)) bad('startUrl');
  if (typeof p.zidHost !== 'string' || !HOST_RE.test(p.zidHost)) bad('zidHost');
  if (typeof p.signinScheme !== 'string' || !SCHEME_RE.test(p.signinScheme)) bad('signinScheme');
  const page = httpsUrl(p.signinPage);
  if (!page || !p.appHosts.includes(page.hostname)) bad('signinPage');
  if (typeof p.releasesRepo !== 'string' || !REPO_RE.test(p.releasesRepo)) bad('releasesRepo');
  if (typeof p.userAgentToken !== 'string' || !WORD_RE.test(p.userAgentToken)) bad('userAgentToken');
  if (typeof p.prefsFile !== 'string' || !FILE_RE.test(p.prefsFile)) bad('prefsFile');
  return Object.freeze({ ...p, appHosts: Object.freeze([...p.appHosts]) });
}

function pickProduct(id) {
  const key = id === undefined ? 'z' : id;
  if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(PRODUCTS, key)) throw new Error(`product: unknown ${String(key)}`);
  return checkProduct(PRODUCTS[key]);
}

const product = pickProduct(pkg.zProduct);

module.exports = { product, pickProduct, checkProduct, PRODUCTS };
