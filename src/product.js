'use strict';

// Which product this app is (Babi desktop plan, O 22.12: one base, two products). Everything that names the product
// (its name, its address, its sign-in scheme, where its updates come from) is read from src/products/<id>.json, so the
// shared core never names a product itself. package.json "zProduct" picks the product; without it the app is Z, as
// every release before 0.4.39 was. An unknown or malformed product stops the app at start instead of guessing.
//
// Babi desktop L2 (O 22.12): "window" says how the product's window behaves. "full" is Z: it opens in full screen and
// owns every display (span, extend, the Windows key, its own window bar, the page API). "normal" is Babi: a normal
// window of the system (resize, minimize, maximize, move between displays, remembered), with the system's own title
// bar showing "title", and no page API. Run from source, `electron . --product=babi` picks another product; a
// packaged app reads package.json only (an argument or the environment can never switch it).

const pkg = require('../package.json');

const PRODUCTS = Object.freeze({ z: require('./products/z.json'), babi: require('./products/babi.json') });

const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const SCHEME_RE = /^[a-z][a-z0-9.+-]*$/;
const WORD_RE = /^[A-Za-z][A-Za-z0-9]*$/;
const FILE_RE = /^[a-z0-9-]+\.json$/;
const ICON_RE = /^build\/([a-z]+\/)?icon\.png$/;
const DIR_RE = /^[A-Za-z][A-Za-z0-9]{0,29}$/;
const WINDOWS = ['full', 'normal'];
// Babi desktop L5 (O 23.12, way B): "bar" says who draws a normal window's title bar. "system" is the system's own
// bar; "own" is the product's own bar (src/babibar.html, frame:false) over a strip the page leaves free
// (docs/babi-bar.md). Z's window is full and keeps its own window bar, so Z is always "system".
const BARS = ['system', 'own'];
// Babi desktop L3 (packaging): the installers are made from the same file (scripts/product-build.mjs).
const APPID_RE = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/;
const PKG_RE = /^[a-z][a-z0-9-]{0,40}$/;
const NOTES_RE = /^notes(\/[a-z]+)?$/;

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
  if (typeof p.title !== 'string' || !p.title.trim() || p.title.length > 30) bad('title');
  if (!WINDOWS.includes(p.window)) bad('window');
  if (typeof p.icon !== 'string' || !ICON_RE.test(p.icon)) bad('icon');
  if (typeof p.dataDir !== 'string' || !DIR_RE.test(p.dataDir)) bad('dataDir');
  // packaged, the folder follows the name (productName); from source, dataDir: they must be one (Closure-old on #83)
  if (p.dataDir !== p.name) bad('dataDir must equal name');
  if (!Array.isArray(p.appHosts) || !p.appHosts.length || !p.appHosts.every((h) => typeof h === 'string' && HOST_RE.test(h))) bad('appHosts');
  const start = httpsUrl(p.startUrl);
  if (!start || !p.appHosts.includes(start.hostname)) bad('startUrl');
  if (typeof p.zidHost !== 'string' || !HOST_RE.test(p.zidHost)) bad('zidHost');
  // Z ID's one issuer (id.orvalen.me). A product with its own Z ID host (Babi: id.babi.chat) hands each sign-in to it
  // and back (z: src/lib/auth/zidHost.js), so the window keeps both in the chain (Babi 0.1.0 test, O 23.12).
  if (typeof p.zidIssuer !== 'string' || !HOST_RE.test(p.zidIssuer)) bad('zidIssuer');
  // the start screen's mark while the update check runs: Z's Tide Z, or the product's own (O 23.12: no Z in Babi)
  if (typeof p.boot !== 'string' || !/^boot(-[a-z]+)?\.html$/.test(p.boot)) bad('boot');
  if (typeof p.signinScheme !== 'string' || !SCHEME_RE.test(p.signinScheme)) bad('signinScheme');
  const page = httpsUrl(p.signinPage);
  if (!page || !p.appHosts.includes(page.hostname)) bad('signinPage');
  if (typeof p.releasesRepo !== 'string' || !REPO_RE.test(p.releasesRepo)) bad('releasesRepo');
  if (typeof p.userAgentToken !== 'string' || !WORD_RE.test(p.userAgentToken)) bad('userAgentToken');
  if (typeof p.prefsFile !== 'string' || !FILE_RE.test(p.prefsFile)) bad('prefsFile');
  if (typeof p.appId !== 'string' || !APPID_RE.test(p.appId)) bad('appId');
  if (typeof p.packageName !== 'string' || !PKG_RE.test(p.packageName)) bad('packageName');
  if (typeof p.notesDir !== 'string' || !NOTES_RE.test(p.notesDir)) bad('notesDir');
  if (typeof p.setup !== 'boolean') bad('setup');
  if (!BARS.includes(p.bar) || (p.bar === 'own' && p.window !== 'normal')) bad('bar');
  // optional (30.12, a Wi-Fi filter blocked babi.chat while Z's address opened): the same product on Z's own address,
  // offered as "Open in Z" when a network blocks the product's host. Only Z's address, one path segment.
  if (p.zAddress !== undefined) {
    const z = httpsUrl(p.zAddress);
    if (!z || z.hostname !== 'z-os.base44.app' || !/^\/[a-z-]+$/.test(z.pathname) || z.search || z.hash) bad('zAddress');
  }
  return Object.freeze({ ...p, appHosts: Object.freeze([...p.appHosts]) });
}

function pickProduct(id) {
  const key = id === undefined ? 'z' : id;
  if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(PRODUCTS, key)) throw new Error(`product: unknown ${String(key)}`);
  return checkProduct(PRODUCTS[key]);
}

// From source only (`electron . --product=babi`): process.defaultApp is set by Electron's own default app, never in
// a packaged app, and plain node (the checks) has no such flag.
function fromSource(argv, defaultApp) {
  if (!defaultApp || !Array.isArray(argv)) return undefined;
  const a = argv.find((x) => typeof x === 'string' && x.startsWith('--product='));
  return a ? a.slice('--product='.length) : undefined;
}

// From source only, the own bar can be tried while the product's flag is still off: `--bar=own`.
function barFromSource(argv, defaultApp) {
  return !!defaultApp && Array.isArray(argv) && argv.includes('--bar=own');
}

const picked = fromSource(process.argv, process.defaultApp);
const product = pickProduct(picked === undefined ? pkg.zProduct : picked);
// The package's own product (today Z): only it carries package.json's release name ("DNA").
const isPackageProduct = product.id === (pkg.zProduct === undefined ? 'z' : pkg.zProduct);

// The own title bar (L5): only a normal window, when its product says so or, from source, `--bar=own` asks for it.
const ownBar = product.window === 'normal' && (product.bar === 'own' || barFromSource(process.argv, process.defaultApp));

module.exports = { product, isPackageProduct, ownBar, pickProduct, checkProduct, fromSource, barFromSource, PRODUCTS };
