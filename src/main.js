'use strict';

const { app, BaseWindow, BrowserWindow, WebContentsView, Menu, dialog, shell, session, net, ipcMain, nativeTheme, screen, powerMonitor, desktopCapturer, webContents } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const fs = require('node:fs');
const cfg = require('./config');
const i18n = require('./i18n');
const { createPermissions } = require('./permissions');
const { createUpdates, localNotes, withTimeout, LAUNCH_CHECK_MS, RELEASES_API } = require('./updates');
const { createAutostart, autostartFromArgs, AUTOSTART_ARG } = require('./autostart');
const { createDisplays } = require('./displays');
const { createSurfaces } = require('./surfaces');
const { createDesks } = require('./desks');
const { createLockMirror } = require('./lockMirror');
const { createWindowMove } = require('./windowMove');
const { createWindowLive } = require('./windowLive');
const { createSpan } = require('./span');
const nodeCrypto = require('node:crypto');
const { randomBytes } = nodeCrypto;
const { createNavigationGuard, isPageFile, noticeAction, updatedAction } = require('./navGuard');
const { justUpdated, updatedNotes, updatedName } = require('./updated');
const { createHandOver, tellBack } = require('./handover');
const { waitForSetup, tellBooted } = require('./setuphold');
const { createBootHold } = require('./bootHold');
const { createWinKeys, isLeaveFullscreen } = require('./winKeys');
const { createErrorLog } = require('./errorLog');
const { createScreenPick, pickAction } = require('./screenPick');
const { SCHEME: SIGNIN_SCHEME, createBrowserSignin, linkOf: signinLinkOf, signedInUrl } = require('./browserSignin');
const { createLoopback, pageHtml: loopbackPage } = require('./loopback');
const pkg = require('../package.json');
const { product, isPackageProduct, ownBar } = require('./product');
const babiBar = require('./babiBar');
const { placeWindow, keepOf, readKept } = require('./windowMemory');
// The product's own name (Z), on its windows, boxes and menu.
const NAME = product.name;
// Z's window (full screen, every display) or a normal window of the system (Babi, L2). See product.js.
const FULL = product.window === 'full';

// Another product than the package's own (run from source): its own name and its own folder of data (sign-in,
// preferences, the one-instance lock), never Z's. The package's own product never moves its folder (Closure-old MUST
// on #82): its folder is the one named by package.json productName, as in every release before.
if (!isPackageProduct && product.dataDir !== app.getName()) {
  app.setName(product.name);
  app.setPath('userData', path.join(app.getPath('appData'), product.dataDir));
}

// One Z per computer: a second launch focuses the running one.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const isMac = process.platform === 'darwin';
// Reconnect attempts: quick at first, then calmer while the site stays unreachable.
const RETRY_STEPS_MS = [5000, 10000, 20000, 30000];
const OFFLINE_FILE = path.join(__dirname, 'offline.html');
const OFFLINE_URL = pathToFileURL(OFFLINE_FILE).href;
const TITLEBAR_FILE = path.join(__dirname, 'titlebar.html');
// Babi's own title bar (L5, only with product "bar": "own"; babiBar.js)
const BABIBAR_FILE = path.join(__dirname, 'babibar.html');
const BOOT_FILE = path.join(__dirname, product.boot);
// The update screen at start (O 28.11, sketch B): shown before Z loads when a newer version is ready.
const UPDATE_FILE = path.join(__dirname, 'update.html');
const onUpdatePage = () => !!zView && !zView.webContents.isDestroyed() && isPageFile(zView.webContents.getURL(), UPDATE_FILE);
// The update notice inside a running Z (O 29.11): a card over Z once a newer version has downloaded in the background.
const NOTICE_FILE = path.join(__dirname, 'notice.html');
const UPDATED_FILE = path.join(__dirname, 'updated.html');
// Z's screen-share picker (screenPick.js, O 12.12)
const PICK_FILE = path.join(__dirname, 'screenpick.html');
// "Update and open" pressed and the download stops moving for this long: Z opens instead (next start offers again).
const UPDATE_STALL_MS = 90 * 1000;
const UPDATE_DONE_STALL_MS = 5 * 60 * 1000;
// Height of the window bar shown when Z leaves full screen (sketch 3). In full screen it is 0.
const BAR_HEIGHT = 34;
// The name people see instead of a version number (O 26.11: "Z · DNA"); the number stays for updates.
const RELEASE_NAME = isPackageProduct && typeof pkg.zReleaseName === 'string' && pkg.zReleaseName.trim() ? pkg.zReleaseName.trim() : '';
// The window's title (Z: "Z DNA"; Babi: "Babi.Chat", O 22.12).
const TITLE = RELEASE_NAME ? `${product.title} ${RELEASE_NAME}` : product.title;
const ICON = path.join(__dirname, '..', ...product.icon.split('/'));

// The Z window holds two views: the window bar on top (only outside full screen) and Z below it.
let win = null;
let zView = null;
let barView = null;
// Babi's own title bar (L5): its view is barView too, placed and kept in step by babiBar.js
let ownBarCtl = null;
let offline = false;
let retryTimer = null;
let prefs = { lang: null, perms: {}, updSkipped: null, mainDisplay: null, span: false, winKeys: true, lastRun: null, barNight: null };
let prefsHad = false; // the preferences file was there before this start (Z ran here before)
const RESET_ARG = '--reset-permissions';
const UPDATE_ARG = '--check-updates';
// Leaves span mode from outside Z's page (it may be offline): the taskbar menu on Windows, or `z --one-display`.
const SPAN_OFF_ARG = '--one-display';
// Arguments that ask for something once: a restart never repeats them.
const ONCE_ARGS = new Set([RESET_ARG, UPDATE_ARG, SPAN_OFF_ARG]);
function restartArgs(argv) {
  return argv.slice(1).filter((a) => !ONCE_ARGS.has(a) && !a.startsWith(`${AUTOSTART_ARG}=`) && !signinLinkOf([a]));
}

// ---------- small preferences file (language, permission answers, a skipped update notice) ----------

function prefsPath() {
  return path.join(app.getPath('userData'), product.prefsFile);
}
function loadPrefs() {
  try {
    const p = JSON.parse(fs.readFileSync(prefsPath(), 'utf8'));
    if (p && typeof p.lang === 'string') prefs.lang = p.lang;
    if (p && p.perms && typeof p.perms === 'object') prefs.perms = p.perms;
    if (p && typeof p.updSkipped === 'string') prefs.updSkipped = p.updSkipped;
    if (p && typeof p.mainDisplay === 'string' && p.mainDisplay.length <= 40) prefs.mainDisplay = p.mainDisplay;
    if (p && p.span === true) prefs.span = true;
    // the Windows key is Z's in full screen unless the person switched it off (O 27.11)
    if (p && p.winKeys === false) prefs.winKeys = false;
    // the version that ran last: its first start after an update says so once (updated.js)
    if (p && typeof p.lastRun === 'string' && p.lastRun.length <= 20) prefs.lastRun = p.lastRun;
    // a normal window's place (windowMemory.js); only that exact shape is taken
    if (!FULL && p && readKept(p.win)) prefs.win = readKept(p.win);
    // Babi's own day or night as its page said it last run (babiBar.js): the window, the start screen and the bar open
    // in it (O 27.12 video: grey window, dark start screen, white page, light bar before Babi's colour)
    if (!FULL && p && typeof p.barNight === 'boolean') prefs.barNight = p.barNight;
    prefsHad = true;
  } catch {
    /* first run */
  }
}
function savePrefs() {
  try {
    fs.writeFileSync(prefsPath(), JSON.stringify(prefs));
  } catch {
    /* read-only disk: not important */
  }
}

// A normal window's ground before its page paints: Babi's own day or night as kept (prefs.barNight), else the
// system's, in the colours of Babi's bar, which babi.chat also paints under it (babiBar COLORS). Z keeps its grey.
function windowGround() {
  if (FULL) return '#2b2b2d';
  const night = typeof prefs.barNight === 'boolean' ? prefs.barNight : nativeTheme.shouldUseDarkColors;
  return night ? babiBar.COLORS.night : babiBar.COLORS.day;
}
function lang() {
  return i18n.pickLang(prefs.lang, app.getPreferredSystemLanguages());
}
function t() {
  return i18n.strings(lang(), NAME);
}

// ---------- the browser identity Z sees ----------

// Drop the "Electron" and app tokens so sites see a normal Chrome, and add one clear marker for Z.
let cachedUserAgent = null;
function userAgent() {
  if (cachedUserAgent) return cachedUserAgent;
  const base = app.userAgentFallback
    .replace(/\sElectron\/\S+/i, '')
    .replace(new RegExp('\\s' + app.getName() + '\\/\\S+', 'i'), '')
    .replace(new RegExp('\\s' + product.userAgentToken + '\\/\\S+', 'i'), '');
  // with Babi's own bar, babi.chat learns that it must leave the bar's strip free (docs/babi-bar.md)
  cachedUserAgent = `${base} ${product.userAgentToken}/${app.getVersion()}${ownBar ? ` ${babiBar.UA_TOKEN}` : ''}`;
  return cachedUserAgent;
}

// Every system message box goes through here, so RTL languages read right to left (i18n.boxText).
function showBox(parent, opts) {
  const l = lang();
  const o = { ...opts };
  for (const k of ['title', 'message', 'detail']) o[k] = i18n.boxText(l, o[k]);
  if (Array.isArray(o.buttons)) o.buttons = o.buttons.map((b) => i18n.boxText(l, b));
  return parent ? dialog.showMessageBox(parent, o) : dialog.showMessageBox(o);
}

// ---------- security for everything that loads ----------

function askPermission(origin, kinds) {
  const s = t();
  const names = kinds.map((k) => s['perm' + k[0].toUpperCase() + k.slice(1)]);
  const what = names.join(s.permJoin);
  return showBox(win && !win.isDestroyed() ? win : undefined, {
    type: 'question',
    title: NAME,
    message: s.permAsk.replace('{what}', what),
    detail: `${i18n.ltrRun(new URL(origin).host)}\n\n${s.permDetail}`,
    buttons: [s.permAllow, s.permDeny],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  }).then(({ response }) => response === 0);
}

const permissions = createPermissions({
  store: {
    get: (origin) => prefs.perms[origin],
    set: (origin, decisions) => {
      prefs.perms[origin] = decisions;
      savePrefs();
    },
    clear: () => {
      prefs.perms = {};
      savePrefs();
    },
  },
  ask: askPermission,
});

function resetPermissions() {
  const s = t();
  showBox(win && !win.isDestroyed() ? win : undefined, {
    type: 'question',
    title: s.resetTitle,
    message: s.resetTitle,
    detail: s.resetBody,
    buttons: [s.resetConfirm, s.cancel],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  }).then(({ response }) => {
    if (response !== 0) return;
    permissions.reset();
    // Reload so any camera or microphone already in use is released.
    if (zView && !zView.webContents.isDestroyed() && !offline) zView.webContents.reload();
  });
}

function hardenSession(ses) {
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const top = wc && !wc.isDestroyed() ? wc.getURL() : '';
    const url = details.requestingUrl || top;
    permissions
      .request(url, permission, details, details.isMainFrame === false ? top : '')
      .then(callback)
      .catch(() => callback(false));
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    // a cross-origin frame inside Z: Electron names the page that embeds it (O 25.11)
    const top = (details && details.embeddingOrigin) || (details && details.isMainFrame === false && wc && !wc.isDestroyed() ? wc.getURL() : '');
    return permissions.check(requestingOrigin, permission, details, top);
  });
  // Screen sharing (Zugether, calls, Zsnip; O 12.12): Electron has no picker of its own, and without this handler every
  // getDisplayMedia failed. Z's picker on Windows, Linux and older Macs; the system's own picker on macOS 15 and later.
  ses.setDisplayMediaRequestHandler(createScreenPick({ desktopCapturer, openPicker: openScreenPicker, isAppUrl: cfg.isAppUrl }), { useSystemPicker: true });
  // No downloads of programs into the wrapper's folder: files go to the normal Downloads folder with a save dialog.
  ses.on('will-download', (event, item) => {
    item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), item.getFilename()) });
  });
}

// Z's screen-share picker for one request: a small window over the Z window that asked, on the display under the
// mouse (the person just pressed "Share" there; in span mode Z's window covers every display). Resolves the index the
// person chose, or null for "Cancel", Esc, closing it, or the asking page going away.
function openScreenPicker(items, request) {
  return new Promise((resolve) => {
    let asker = null;
    try {
      asker = webContents.fromFrame(request.frame) || null;
    } catch {
      asker = null;
    }
    const owner = (asker && BrowserWindow.fromWebContents(asker)) || BaseWindow.getFocusedWindow() || win;
    if (!owner || owner.isDestroyed()) return resolve(null);
    const s = t();
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(760, Math.max(360, area.width - 40));
    const height = Math.min(560, Math.max(320, area.height - 40));
    const dark = nativeTheme.shouldUseDarkColors;
    const picker = new BrowserWindow({
      parent: owner,
      modal: true,
      show: false,
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + (area.height - height) / 2),
      width,
      height,
      minWidth: 360,
      minHeight: 320,
      title: s.spTitle,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      backgroundColor: dark ? '#1c1d22' : '#ffffff',
      webPreferences: secureWebPreferences(false),
    });
    if (!isMac) picker.setMenu(null);
    let done = false;
    const finish = (i) => {
      if (done) return;
      done = true;
      if (asker && !asker.isDestroyed()) asker.removeListener('destroyed', onGone);
      if (!picker.isDestroyed()) picker.close();
      resolve(i);
    };
    const onGone = () => finish(null);
    if (asker) asker.once('destroyed', onGone);
    const wc = picker.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    const onNavigate = (event, url) => {
      event.preventDefault();
      if (!isPageFile(url, PICK_FILE)) return;
      const a = pickAction(String(url).split('#')[0].split('?')[1] || '', items.length);
      if (a) finish(a.what === 'share' ? a.i : null);
    };
    wc.on('will-navigate', onNavigate);
    wc.on('will-redirect', onNavigate);
    picker.on('closed', () => finish(null));
    picker.once('ready-to-show', () => {
      if (done || picker.isDestroyed()) return;
      picker.show();
      picker.focus();
    });
    wc.loadFile(PICK_FILE, {
      query: {
        lang: lang(),
        dir: s.dir,
        dark: dark ? '1' : '0',
        title: s.spTitle,
        screens: s.spScreens,
        windows: s.spWindows,
        screenN: s.spScreen,
        share: s.spShare,
        cancel: s.cancel,
        none: s.spNone,
        hint: isMac ? s.spMacHint : '',
        items: JSON.stringify(items),
      },
    }).catch(() => finish(null));
  });
}

function openOutside(url) {
  if (cfg.isExternalSafe(url)) shell.openExternal(url);
}

// ---------- Google sign-in in the browser (browserSignin.js, O 05.12) ----------

const signin = createBrowserSignin({ crypto: nodeCrypto, openExternal: (url) => shell.openExternal(url), lang: () => lang() });
// One press of Google can reach here twice (the start and Google's own page): one browser tab per press.
const GOOGLE_AGAIN_MS = 3000;
let googleAt = 0;

// Z's own page in another Z window (a whole Z on an extra display, a Z window it opened): its top is on Z's address.
function onZPage(wc) {
  try {
    return !!wc && !wc.isDestroyed() && cfg.isAppUrl(wc.getURL());
  } catch {
    return false;
  }
}

// One sign-in for the whole app, made in Z's own window (sign-in unify L2a/L2b, like the one lock): bring it to the front.
function showMainWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// A Z ID address that strayed from a chain (navGuard onZidStray): Z's own window signs in, never Z ID's page in the browser.
function onZidStray(wc, url) {
  let where = '';
  try {
    const u = new URL(String(url || ''));
    where = u.hostname + u.pathname; // no query: it can carry a sign-in state
  } catch {
    where = '';
  }
  console.warn('[z-desktop] Z ID address outside a sign-in chain: dropped,', where, zView && wc === zView.webContents ? 'main' : 'other', 'window');
  showMainWindow();
}

// Only Z (its main view, or Z's own page in another Z window) starts Z's sign-in. Anything else that opens Google gets
// the browser, like any link. via 'zid': Z ID's email-code sign-in (O 06.12), the same page with &via=zid.
// Another Z window (L2b, 0.4.31): Google signs the app in from Z's own window (the return lands there, and every other
// Z window follows through the shared storage); a code start there goes to Z's own window, never to Z ID's page.
function onGoogle(wc, url, via) {
  const own = !!zView && wc === zView.webContents;
  if (!own && !onZPage(wc)) return openOutside(url);
  if (!own) {
    if (via === 'zid') return onZidStray(wc, url);
    showMainWindow();
  }
  const at = Date.now();
  if (at - googleAt < GOOGLE_AGAIN_MS) return;
  googleAt = at;
  startSignin(via === 'zid' ? 'zid' : undefined);
}

// 0.4.34 (O 13.12): the attempt's own listener on 127.0.0.1 first, so the page can return there after the person's click
// (no browser "Open Z?" box). No listener (the port refused): the page keeps the me.orvalen.z:// address, as before.
const loopback = createLoopback({
  http: require('node:http'),
  scheme: SIGNIN_SCHEME,
  onLink: (link) => onSigninLink(link),
  page: (kind) => {
    const s = t();
    return loopbackPage({ lang: lang(), dir: s.dir, title: kind === 'done' ? s.signinBackTitle : s.googleTitle, body: kind === 'done' ? s.signinBackBody : s.googleAgain });
  },
});

// Windows only (Audit-2 S1 on 0.4.34): the page address (k, n, lp) is on the browser's command line. On macOS and Linux
// any account on the computer can read other accounts' command lines and could seal its own sign-in to this listener
// (Z would open in the other person's account); a standard Windows account cannot read them. Elsewhere: z:// as before.
const LOOPBACK_ON = process.platform === 'win32';

function startSignin(via) {
  if (!LOOPBACK_ON) return signin.start(via);
  loopback.open().then(
    (port) => signin.start(via, port),
    (e) => {
      if (e && e.message === 'replaced') return; // a newer press already started its own attempt
      console.warn('[z-desktop] sign-in listener not opened', e && e.message);
      signin.start(via);
    },
  );
}

// The address the browser page opened (me.orvalen.z://signin?...): Z opens signed in, exactly like Google's return in a
// browser. Not ours or forged: nothing happens. Too late, or the app restarted in between: a short note to press again.
function onSigninLink(link) {
  const r = signin.take(link);
  if (r.why !== 'bad') loopback.close(); // taken, or no attempt waits any more: the listener has nothing left to wait for
  if (r.ok) {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    if (zView && !zView.webContents.isDestroyed()) {
      offline = false;
      clearTimeout(retryTimer);
      zView.webContents.loadURL(signedInUrl(cfg.START_URL, r.token, r.grant));
    }
    return r;
  }
  if (r.why === 'bad') {
    console.warn('[z-desktop] sign-in link refused');
    return r;
  }
  const s = t();
  showBox(win, { type: 'info', title: s.googleTitle, message: s.googleTitle, detail: s.googleAgain, buttons: [s.ok], defaultId: 0, cancelId: 0 });
  return r;
}

// The system sends me.orvalen.z:// addresses to this app. Packaged builds also declare it (package.json "protocols":
// macOS Info.plist, Linux .desktop); on Windows only this registration exists (the uninstaller removes it).
function registerSigninScheme() {
  try {
    if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(SIGNIN_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
    else app.setAsDefaultProtocolClient(SIGNIN_SCHEME);
  } catch (e) {
    console.warn('[z-desktop] sign-in address not registered', e && e.message);
  }
}

function guardContents(wc) {
  // the install's quit goes on even if a page asks to stay (quitForInstall)
  wc.on('will-prevent-unload', (event) => {
    if (quitForInstall) event.preventDefault();
  });
  // Navigation inside the window: the top stays on Z; frames inside Z navigate like in any browser (navGuard.js).
  const onNavigate = createNavigationGuard({
    cfg,
    offlineUrl: OFFLINE_URL,
    openOutside,
    onGoogle: (url, via) => onGoogle(wc, url, via),
    onZidStray: (url) => onZidStray(wc, url),
    onChainLost: () => (zView && wc === zView.webContents ? setTimeout(loadZ, 0) : undefined),
    updateFile: UPDATE_FILE,
    onUpdateAction: (what) => (zView && wc === zView.webContents ? onUpdateScreen(what) : undefined),
    // Z ID S1d: only Z's own view keeps a Z ID sign-in chain in its window (other Z windows hand it to the browser)
    // (read at each navigation: web-contents-created fires before zView is assigned)
    zidInWindow: () => !!(zView && wc === zView.webContents),
  });
  wc.on('will-navigate', onNavigate);
  wc.on('will-redirect', onNavigate);

  // New windows: Z's own pages stay in Z, everything else opens in the browser.
  // Blank windows are refused: Electron cannot tell whether Z or a third-party frame inside Z opened one
  // (the referrer is empty for both), and a blank window can be filled with a fake sign-in form.
  wc.setWindowOpenHandler(({ url, frameName }) => {
    const blank = url === 'about:blank' || url === '';
    // Extend: a blank window Z's own page prepared a moment ago (one-time name), only from Z's view.
    if (blank && surfaces && zView && wc === zView.webContents) {
      const s = surfaces.claim(frameName, secureWebPreferences(false));
      if (s) return { action: 'allow', overrideBrowserWindowOptions: s.options };
    }
    // Z ID's sign-in start is on Z's own address: checked before the Z-window rule, or it would open a Z window
    if (cfg.isZidSignIn(url)) {
      onGoogle(wc, url, 'zid');
      return { action: 'deny' };
    }
    if (cfg.isAppUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          backgroundColor: '#2b2b2d',
          webPreferences: secureWebPreferences(false),
        },
      };
    }
    if (blank) return { action: 'deny' };
    if (cfg.isGoogleSignIn(url)) onGoogle(wc, url);
    else openOutside(url);
    return { action: 'deny' };
  });

  // Never attach a <webview>.
  wc.on('will-attach-webview', (event) => event.preventDefault());
}

// display: the id of the display a whole Z runs on (extend, way A); empty for Z's own window.
// The window bar's button in span mode: 'minimize' or 'close' when url is the bar's own page asking for it, else null.
function barAction(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:' || path.normalize(fileURLToPath(u)) !== path.normalize(TITLEBAR_FILE)) return null;
    const what = u.searchParams.get('do');
    return what === 'minimize' || what === 'close' ? what : null;
  } catch {
    return null;
  }
}

function secureWebPreferences(withPreload, display) {
  return {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    spellcheck: true,
    ...(withPreload
      ? {
          preload: path.join(__dirname, 'preload.js'),
          additionalArguments: [
            `--z-desktop-version=${app.getVersion()}`,
            `--z-desktop-release=${RELEASE_NAME}`,
            ...(display ? [`--z-desktop-display=${display}`] : []),
            // Z ID S1d: only Z's own view (no display id) keeps a Z ID sign-in chain in its window (navGuard), so only
            // it tells its page that the code may be checked in the card (Closure-old z-desktop#72 SHOULD 1)
            ...(display ? [] : ['--z-desktop-zid-in-window=1']),
            ...(span && span.active() ? ['--z-desktop-span=1', `--z-desktop-span-bar=${BAR_HEIGHT}`] : []),
          ],
        }
      : {}),
  };
}

// ---------- updates of the app itself ----------

function ask(type, message, detail, buttons) {
  return showBox(win && !win.isDestroyed() ? win : undefined, {
    type,
    title: NAME,
    message,
    detail,
    buttons,
    defaultId: 0,
    cancelId: buttons.length - 1,
    noLink: true,
  }).then(({ response }) => response);
}

let lastRelease = null;

async function fetchLatestRelease() {
  const res = await net.fetch(RELEASES_API, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': `${product.userAgentToken}/${app.getVersion()}` },
  });
  if (res.status === 404) return null; // nothing published yet
  if (!res.ok) throw new Error(`releases ${res.status}`);
  const rel = await res.json();
  if (rel && typeof rel === 'object' && (!lastRelease || lastRelease.tag_name !== rel.tag_name || lastRelease.name !== rel.name || lastRelease.body !== rel.body)) {
    lastRelease = rel; // its name and notes for Z's Settings row (L2b)
    if (updates.pending()) sendUpdateState();
  }
  return rel;
}

// Layer 3 (O 29.11): on Windows, Z Setup shows the install from 10% while Z is closed (handover.js). Every product
// with its own Setup does the same with it (O 28.12, Babi: BabiSetup): resources/<SETUP>.exe, %TEMP%\<SETUP>.
const SETUP = `${product.name}Setup`;
const handOverToSetup = createHandOver({
  setup: SETUP,
  platform: process.platform,
  packaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  tempDir: () => app.getPath('temp'),
  pid: process.pid,
  fs,
  spawn,
  log: (...a) => console.warn('[z-desktop]', ...a),
});

// O 29.11: once Z Setup's screen is up, Z closes behind it, never in front of it. Every Z window leaves the screen
// at once (and stops sitting above other windows), so Windows has nothing of Z to bring forward or flash while Z
// quits. If Z is somehow still running a while later (the install did not start), its windows come back as they were.
let installing = false;
// Set once an install is handed over (the quit that installs follows): a page's "leave this page?" (beforeunload) in
// any Z window must not cancel that quit. It did on 0.4.33 → 0.4.34 (O 13.12): Z's window closed, another stayed, the
// quit stopped, and Setup never ran.
let quitForInstall = false;
const INSTALL_BACK_MS = 30000;
function hideForInstall() {
  installing = true;
  const hidden = [];
  for (const w of BaseWindow.getAllWindows()) {
    try {
      if (w.isDestroyed() || !w.isVisible()) continue;
      const top = w.isAlwaysOnTop();
      // hidden first: a window that stops sitting on top while still shown lets the taskbar over it for a moment
      w.hide();
      w.setAlwaysOnTop(false);
      hidden.push({ w, top });
    } catch {
      /* the window is closing */
    }
  }
  setTimeout(() => {
    installing = false;
    quitForInstall = false; // the install did not take over: pages ask "leave?" again (Closure-old S1 on #77)
    tellBack({ tempDir: () => app.getPath('temp'), pid: process.pid, fs, setup: SETUP });
    // each window as it was, also the desks and surfaces lifted above the taskbars (Closure-old S1 on #54)
    for (const { w, top } of hidden) {
      try {
        if (w.isDestroyed()) continue;
        // on top before it shows, so it never shows under the taskbar for a frame (Audit-2 NIT on #65)
        if (top) w.setAlwaysOnTop(true, 'screen-saver');
        w.show();
      } catch {
        /* closed meanwhile */
      }
    }
    liftSpan();
  }, INSTALL_BACK_MS).unref();
}

// The display Z's update screen is on, in screen pixels: the main display in span mode, else the one Z's window is on.
// A product in a normal window (Babi, O 28.12: "the size of Babi's window"): exactly that window, so its Setup's
// screen takes the window's place and the new window comes back to the same place (windowMemory.js).
function updateDisplayRect() {
  try {
    if (!FULL && win && !win.isDestroyed()) {
      // minimized: its place on the screen, not the parked minimized frame (Closure-old SHOULD on #95)
      const b = win.isMinimized() && typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds();
      return typeof screen.dipToScreenRect === 'function' ? screen.dipToScreenRect(win, b) : b;
    }
    const id = span && span.active() ? span.mainId() : null;
    const d =
      (id && screen.getAllDisplays().find((x) => String(x.id) === id)) ||
      (win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay());
    return typeof screen.dipToScreenRect === 'function' ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
  } catch {
    return null;
  }
}

const updates = createUpdates({
  app,
  version: app.getVersion(),
  platform: process.platform,
  env: process.env,
  fetchLatest: fetchLatestRelease,
  openExternal: (url) => shell.openExternal(url),
  ask,
  notice: (v, manual) => showNotice(v, manual),
  changed: () => sendUpdateState(),
  handOver: async (v) => {
    quitForInstall = true;
    clearTimeout(updateStall); // the install takes over now
    const up = await handOverToSetup(v, {
      lang: lang(),
      // the same night or day as the update screen it continues (showUpdateScreen)
      dark: FULL ? nativeTheme.shouldUseDarkColors : windowGround() === babiBar.COLORS.night,
      name: updatedName(pkg.zReleaseName, v),
      rect: updateDisplayRect(),
    });
    if (up) hideForInstall();
    // without Z Setup's window nothing hides; if Z is still here after the same wait, the install did not take over
    else setTimeout(() => (quitForInstall = false), INSTALL_BACK_MS).unref();
    return up;
  },
  prefs,
  savePrefs,
  strings: t,
  log: (...a) => console.warn('[z-desktop]', ...a),
});

// ---------- the update screen at start (O 28.11) ----------

// The new release's title as typed on GitHub ("Z · DNA 0.4.4"), when it is plain and its number is this version's.
function releaseTitle(raw, v) {
  if (typeof raw !== 'string') return `${NAME} ${v}`;
  const n = raw.normalize('NFC').replace(/[^\p{L}0-9 ·\-.,:()'_]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
  const nums = n.match(/\d+\.\d+\.\d+/g) || [];
  if (!n || nums.some((x) => x !== v) || n === v || n === `v${v}`) return `${NAME} ${v}`;
  return nums.length ? n : `${n} ${v}`;
}

let updateStall = null;

// At start: a short check first. A newer version → the update screen; anything else → Z, as before.
async function startZ() {
  if (updates.mode !== 'install' || !net.isOnline()) {
    if (net.isOnline()) loadZ();
    else showOffline();
    return;
  }
  // The Z logo of the boot screen while the check runs (a few hundred milliseconds, at most a few seconds).
  // A normal window (Babi) already shows its start screen in a view of its own over the page, until the page is drawn
  // (bootHold.js, O 28.12): the page stays free to load under it.
  if (FULL) zView.webContents.loadFile(BOOT_FILE);
  // Both answers within LAUNCH_CHECK_MS: a slow or half-open network never holds Z's start (no title/notes then).
  const [found, rel] = await Promise.all([updates.launchCheck(), withTimeout(fetchLatestRelease().catch(() => null), LAUNCH_CHECK_MS)]);
  if (!zView || zView.webContents.isDestroyed()) return;
  if (!found) return loadZ();
  // The screen is the offer now: no system box about the same update on top of it (the download goes on).
  updates.defer();
  showUpdateScreen(found.version, rel, false);
}

// The update screen in Z's view. auto: "Update and open" was already pressed on the notice inside Z, so the screen starts
// the update at once (update.html, ?auto=1); otherwise it offers it first.
function showUpdateScreen(v, rel, auto) {
  if (!zView || zView.webContents.isDestroyed()) return;
  const same = rel && typeof rel.tag_name === 'string' && rel.tag_name.replace(/^v/, '') === v;
  const s = t();
  zView.webContents.loadFile(UPDATE_FILE, {
    query: {
      mark: product.id,
      lang: lang(),
      dir: s.dir,
      // Babi: its own kept day or night (windowGround), the same as its start screen; Z: the system's
      dark: (FULL ? nativeTheme.shouldUseDarkColors : windowGround() === babiBar.COLORS.night) ? '1' : '0',
      name: releaseTitle(same ? rel.name : null, v),
      from: app.getVersion(),
      to: v,
      title: s.ulTitle,
      lead: s.ulLead,
      notes: s.ulNotes,
      update: s.ulUpdate,
      later: s.ulLater,
      keep: s.ulKeep,
      prep: s.ulPrep,
      prepSub: s.ulPrepSub,
      nooff: s.ulNoOff,
      // URLSearchParams turns an array into repeated keys: n=…&n=…
      n: same ? localNotes(rel.body, lang()) : [],
      // not started from the notice: Z's boot screen is on the screen, and its Z shrinks into the page's (O 29.11)
      ...(auto ? { auto: '1' } : { enter: 'boot' }),
    },
  });
}

// A button on the update screen: "update" (install now, Z restarts by itself) or "later" (Z opens; asked again next start).
function onUpdateScreen(what) {
  if (!onUpdatePage()) return;
  if (what === 'later') {
    updates.defer();
    loadZ();
    return;
  }
  if (what !== 'update') return;
  const giveUp = () => {
    clearTimeout(updateStall);
    updates.defer();
    loadZ();
  };
  const report = (pct) => {
    clearTimeout(updateStall);
    // 100: the download is done; verification and the hand-over follow (handOver clears the watch). A longer watch
    // there, so a download that never turns into an install still opens Z (Closure-old M1 on #77).
    updateStall = setTimeout(giveUp, Number(pct) < 100 ? UPDATE_STALL_MS : UPDATE_DONE_STALL_MS);
    if (onUpdatePage()) {
      zView.webContents.executeJavaScript(`window.zu && window.zu.progress(${Number(pct) || 0})`, true).catch(() => {});
    }
  };
  updateStall = setTimeout(giveUp, UPDATE_STALL_MS);
  updates.installNow({ progress: report, fail: giveUp });
}

// ---------- the waiting update, for Z's top bar and Settings (L2b, O 29.11, sketch approved 1:1) ----------
// After "Later" the update is not lost: Z shows a counter on its updates icon and a "Z for desktop" row in
// Settings > System updates. Its button does what the notice's does: "Update and open" (the update screen, which
// installs at once) on Windows and the AppImage; "Download" (the release page) where the app cannot install itself.

// What Z draws: null, or the waiting version with its name, mode ('install' | 'download') and notes in Z's language.
function updateState() {
  const p = updates.pending();
  if (!p) return { pending: null };
  const rel = lastRelease && typeof lastRelease.tag_name === 'string' && lastRelease.tag_name.replace(/^v/, '') === p.version ? lastRelease : null;
  return {
    pending: {
      version: p.version,
      from: app.getVersion(),
      name: noticeName(rel, p.version),
      fromName: updatedName(pkg.zReleaseName, app.getVersion()),
      mode: p.mode,
      notes: rel ? localNotes(rel.body, lang()) : [],
    },
  };
}

function sendUpdateState() {
  const st = updateState();
  if (zView && !zView.webContents.isDestroyed()) zView.webContents.send('zd:update', st);
  if (desks) desks.each((wc) => wc.send('zd:update', st));
}

// Z's button. true when the update screen (or the download page) opens. Only from Z's own open page: never over the
// lock, the sign-in or the boot screen (O 28.11: the lock is always on top; Audit-2 F1 on #52), as the notice.
function installFromZ() {
  const p = updates.pending();
  if (!p || !win || win.isDestroyed() || !zView || zView.webContents.isDestroyed()) return false;
  if (!cfg.isAppUrl(zView.webContents.getURL()) || spanBooting || lockMirror.get().locked !== false) return false;
  if (p.mode === 'download') {
    shell.openExternal(p.url);
    return true;
  }
  if (onUpdatePage()) return false;
  const rel = lastRelease && typeof lastRelease.tag_name === 'string' && lastRelease.tag_name.replace(/^v/, '') === p.version ? lastRelease : null;
  noticeFor = null;
  hideNotice();
  updates.defer(); // the update screen is the offer now: no system box on top of it
  showUpdateScreen(p.version, rel, true);
  return true;
}

// ---------- the update notice inside a running Z (O 29.11, sketch approved 1:1) ----------
// Once a newer version has downloaded in the background (checked 30 seconds after start, then every 6 hours), a card
// in the top corner of the main display says so, over Z, in place of the system box. It shows only over Z's own page
// while Z is open (never over the lock, the boot logo, the update or the offline screen); while Z is locked it waits.
// "Update and open" hands over to the update screen, which starts the update at once; "Later" closes it, and Z asks
// again the next time it opens (or from "Check for updates" in the menu).

// The card is 372 px wide with 16 px room around it for its shadow (notice.html); the view is exactly that size.
const NOTICE_W = 404;
// Under Z's own top bar.
const NOTICE_TOP = 28;
let noticeView = null;
let noticeFor = null; // the version the notice offers, until "Update and open" or "Later"
let noticeRel = null; // that version's release (name and notes): undefined while it is read, null if it could not be
let noticeH = 0;
let noticeFocus = false; // asked for from the menu ("Check for updates"): the card takes the keyboard once it shows

// The release name, then the number: "Z - DNA · 0.4.9" (O 29.11, as on the download page).
function noticeName(rel, v) {
  const same = rel && typeof rel.tag_name === 'string' && rel.tag_name.replace(/^v/, '') === v;
  const n = releaseTitle(same ? rel.name : null, v);
  return n.endsWith(` ${v}`) && !n.endsWith(`· ${v}`) ? `${n.slice(0, -v.length - 1)} · ${v}` : n;
}

function noticeAllowed() {
  if (!noticeFor || updatedFor || !win || win.isDestroyed() || !zView || zView.webContents.isDestroyed()) return false;
  if (!cfg.isAppUrl(zView.webContents.getURL()) || spanBooting) return false;
  // Only once Z's own page has said it is open: the lock starts locked on every new page and crash (lockMirror), so a
  // lock screen or sign-in that has not spoken yet is never covered (O 28.11: the lock is always on top; Closure-old
  // S1, Audit-2 F1 on #45). A Z page that never tells gets no card; the next start offers the update screen.
  return lockMirror.get().locked === false;
}

// Z's own window tells its lock state: the notice follows it from now on (it waits while Z is locked).
function setLock(state) {
  const r = lockMirror.set(state);
  syncNotice();
  return r;
}

// Called by updates.js when a version is ready and Z is running: the notice takes the system box's place. manual: the
// person asked ("Check for updates"), so the card also takes the keyboard and a screen reader reads it (Closure-old S2).
function showNotice(v, manual) {
  if (!win || win.isDestroyed()) return false;
  if (manual) noticeFocus = true;
  if (noticeFor === v) {
    syncNotice();
    focusNotice();
    return true;
  }
  noticeFor = v;
  noticeRel = undefined; // read below first (a few seconds at most), so the card opens with its name and notes
  withTimeout(fetchLatestRelease().catch(() => null), LAUNCH_CHECK_MS)
    .catch(() => null)
    .then((rel) => {
      if (noticeFor !== v) return;
      noticeRel = rel || null;
      syncNotice();
    });
  return true;
}

function hideNotice() {
  const v = noticeView;
  noticeView = null;
  noticeH = 0;
  if (!v) return;
  keyboardBackToZ(v);
  try {
    if (win && !win.isDestroyed()) win.contentView.removeChildView(v);
    if (!v.webContents.isDestroyed()) v.webContents.close();
  } catch {
    /* the window is closing */
  }
}

// Shows, places or hides the notice as Z's state allows (a new page, the lock, the layout).
function syncNotice() {
  syncUpdated();
  if (!noticeAllowed() || noticeRel === undefined) return hideNotice();
  if (!noticeView) makeNotice();
  placeNotice();
}

function makeNotice() {
  const v = noticeFor;
  const s = t();
  noticeView = new WebContentsView({ webPreferences: secureWebPreferences(false) });
  noticeView.setBackgroundColor('#00000000');
  bindWindowKeys(noticeView.webContents);
  noticeView.setVisible(false); // until the card tells its height
  const wc = noticeView.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  const onNavigate = (event, url) => {
    event.preventDefault();
    const a = noticeAction(url, NOTICE_FILE);
    if (!a || !noticeView || wc !== noticeView.webContents) return;
    if (a.what === 'size') {
      noticeH = a.h;
      placeNotice();
      focusNotice();
    } else if (a.what === 'later') {
      noticeFor = null;
      hideNotice();
      if (zView && !zView.webContents.isDestroyed()) zView.webContents.focus(); // back to where the person was
    } else if (a.what === 'update') {
      const rel = noticeRel;
      noticeFor = null;
      hideNotice();
      updates.defer(); // the update screen is the offer now: no system box on top of it
      showUpdateScreen(v, rel, true);
    }
  };
  wc.on('will-navigate', onNavigate);
  wc.on('will-redirect', onNavigate);
  wc.loadFile(NOTICE_FILE, {
    query: {
      mark: product.id,
      lang: lang(),
      dir: s.dir,
      dark: nativeTheme.shouldUseDarkColors ? '1' : '0',
      name: noticeName(noticeRel, v),
      title: s.znTitle,
      body: s.znBody,
      notes: s.ulNotes,
      update: s.ulUpdate,
      later: s.updLater,
      keep: s.ulKeep,
      n: noticeRel ? localNotes(noticeRel.body, lang()) : [],
    },
  });
  // Above Z's page, under the window bar.
  win.contentView.addChildView(noticeView);
  if (barView) win.contentView.addChildView(barView);
}

// The keyboard to the card's "Update and open", once, when the person asked from the menu and the card is showing.
function focusNotice() {
  if (!noticeFocus || !noticeView || !noticeH || noticeView.webContents.isDestroyed()) return;
  noticeFocus = false;
  noticeView.webContents.focus();
  noticeView.webContents.executeJavaScript("document.getElementById('go').focus()", true).catch(() => {});
}

// The top corner of the main display, at the end of the reading direction (left in Hebrew and Arabic).
function placeNotice() {
  if (!noticeView || !win || win.isDestroyed() || !zView) return;
  if (!noticeH) return noticeView.setVisible(false);
  const box = span && span.active() ? span.mainBox(BAR_HEIGHT) : zView.getBounds();
  if (!box) return noticeView.setVisible(false);
  const w = Math.min(NOTICE_W, box.width);
  const x = t().dir === 'rtl' ? box.x : box.x + box.width - w;
  noticeView.setBounds({ x: Math.round(x), y: Math.round(box.y + NOTICE_TOP), width: Math.round(w), height: Math.min(noticeH, Math.max(0, box.height - NOTICE_TOP)) });
  noticeView.setVisible(true);
}

// ---------- "Z was updated successfully": once, on the first start after an update ----------
// (O 29.11, sketch approved 1:1: https://claude.ai/artifact/Gn5P7YpKxadXMVRY1Ba91H, board "Update installed".)
// A card in the middle of Z's main display, over a dimmed Z, with this version's name, what is new and its fixes and
// security work (notes/<version>.json, packed in the app), and one button, "Continue". It waits while Z is locked or
// loading (the lock is always on top), and goes before the update notice. The version is written down the moment the
// card shows, so no later start shows it again; in this run it stays until "Continue" (a lock hides it for a while).
let updatedFor = null; // this version, from the first start after an update until "Continue"
let updatedView = null;
let updatedReady = false; // its page has loaded: until then it is not shown, so it never covers Z empty

function updatedAllowed() {
  if (!updatedFor || !win || win.isDestroyed() || !zView || zView.webContents.isDestroyed()) return false;
  if (!cfg.isAppUrl(zView.webContents.getURL()) || spanBooting) return false;
  return lockMirror.get().locked === false;
}

function hideUpdated() {
  const v = updatedView;
  updatedView = null;
  updatedReady = false;
  if (!v) return;
  keyboardBackToZ(v);
  try {
    if (win && !win.isDestroyed()) win.contentView.removeChildView(v);
    if (!v.webContents.isDestroyed()) v.webContents.close();
  } catch {
    /* the window is closing */
  }
}

function syncUpdated() {
  if (!updatedAllowed()) return hideUpdated();
  if (!updatedView) makeUpdated();
  placeUpdated();
}

function makeUpdated() {
  const v = updatedFor;
  const s = t();
  const lines = updatedNotes(v, lang());
  if (prefs.lastRun !== v) {
    prefs.lastRun = v; // shown: never again after this run
    savePrefs();
  }
  updatedView = new WebContentsView({ webPreferences: secureWebPreferences(false) });
  updatedView.setBackgroundColor('#00000000');
  bindWindowKeys(updatedView.webContents);
  updatedView.setVisible(false); // until its page has loaded
  const wc = updatedView.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  const onNavigate = (event, url) => {
    event.preventDefault();
    if (updatedAction(url, UPDATED_FILE) !== 'ok' || !updatedView || wc !== updatedView.webContents) return;
    updatedFor = null;
    hideUpdated();
    if (zView && !zView.webContents.isDestroyed()) zView.webContents.focus(); // on into Z
    syncNotice(); // an update that is ready may now offer itself
  };
  wc.on('will-navigate', onNavigate);
  wc.on('will-redirect', onNavigate);
  // Shown once its page is there, and the card takes the keyboard, so "Continue" is one Enter away and a screen
  // reader reads it.
  wc.once('did-finish-load', () => {
    if (!updatedView || updatedView.webContents !== wc) return;
    updatedReady = true;
    placeUpdated();
    wc.focus();
  });
  // A page that does not load or a crash never leaves a clear layer over Z: the card gives up for this run
  // (Audit-2 S1 on #47).
  const giveUp = () => {
    if (!updatedView || updatedView.webContents !== wc) return;
    updatedFor = null;
    hideUpdated();
    syncNotice();
  };
  wc.on('did-fail-load', giveUp);
  wc.on('render-process-gone', giveUp);
  wc.loadFile(UPDATED_FILE, {
    query: {
      mark: product.id,
      lang: lang(),
      dir: s.dir,
      dark: nativeTheme.shouldUseDarkColors ? '1' : '0',
      name: updatedName(pkg.zReleaseName, v),
      title: s.zuTitle,
      body: s.zuBody,
      notes: s.ulNotes,
      fixes: s.zuFixes,
      keep: s.zuKeep,
      go: s.zuGo,
      n: lines.n,
      f: lines.f,
    },
  });
  // Above Z's page, under the window bar.
  win.contentView.addChildView(updatedView);
  if (barView) win.contentView.addChildView(barView);
}

// All of Z's main display (the dim covers Z there), under the window bar.
function placeUpdated() {
  if (!updatedView || !win || win.isDestroyed() || !zView) return;
  if (!updatedReady) return updatedView.setVisible(false);
  const box = span && span.active() ? span.mainBox(BAR_HEIGHT) : zView.getBounds();
  if (!box) return updatedView.setVisible(false);
  updatedView.setBounds({ x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) });
  updatedView.setVisible(true);
}

// ---------- offline screen ----------

// Blocked or offline (30.12: a Wi-Fi filter blocked babi.chat; the app said only "something went wrong"). Not for
// "no internet" (-106): one HEAD to Z's own address, then one more to ours. The other answers and ours still does not
// → the network blocks this host: say so, and offer the product on Z's address (product.zAddress) when it has one.
const NO_INTERNET = -106;
function safeHost(u) {
  try {
    return new URL(u).hostname;
  } catch {
    return '?';
  }
}
function answers(url, ms = 5000) {
  return Promise.race([
    net.fetch(url, { method: 'HEAD', cache: 'no-store', redirect: 'manual' }).then(() => true, () => false),
    new Promise((resolve) => setTimeout(() => resolve(false), ms)),
  ]);
}
// -201: the certificate's dates are wrong, ours to fix (an expired certificate is not a network filter)
const NOT_A_BLOCK = new Set([NO_INTERNET, -201]);
async function isBlocked(code) {
  if (NOT_A_BLOCK.has(code) || !net.isOnline()) return false;
  return (await answers('https://z-os.base44.app/')) && !(await answers(cfg.START_URL));
}

let offlineSeq = 0;
// The offline page shows at once; when the probes find a block, the same page is drawn again with the blocked text.
function offlinePage(blocked) {
  const s = t();
  const host = new URL(cfg.START_URL).hostname;
  zView.webContents.loadFile(OFFLINE_FILE, {
    query: {
      lang: lang(),
      dir: s.dir,
      title: blocked ? s.blockedTitle.replace('{host}', host) : s.offlineTitle,
      body: blocked ? s.blockedBody : s.offlineBody,
      retry: s.offlineRetry,
      trying: s.offlineTrying,
      // the product's own name and address (Babi L2: "Try again" opened Z's address before)
      name: NAME,
      home: cfg.START_URL,
      // the same product on Z's address: offline.html opens it, and navGuard hands it to the person's browser. The label
      // comes from the plain strings: t() renames Z to the product's name, and this one must say Z.
      ...(blocked && product.zAddress ? { zhome: product.zAddress, zlabel: i18n.strings(lang()).blockedOpenInZ } : {}),
    },
  });
}

// the last verdict, kept across retries so a blocked page does not flash "No internet" on every retry; cleared when
// the product loads again (did-navigate)
let lastBlocked = false;
// main-frame loads of a web address started in Z's view ("Try again" on the offline page, a retry): counted in
// did-start-navigation, because a load the page itself starts still reports the file: page in getURL()
let webLoads = 0;
function showOffline(code = 0) {
  if (!win || win.isDestroyed()) return;
  offline = true;
  // a retry left from the previous verdict must not fire during this probe
  clearTimeout(retryTimer);
  const seq = ++offlineSeq;
  offlinePage(lastBlocked);
  const loadsBefore = webLoads;
  isBlocked(code).catch(() => false).then((blocked) => {
    // only the newest failure paints, and only while the window is still offline
    if (seq !== offlineSeq || !offline || !win || win.isDestroyed()) return;
    // a load the person started meanwhile ("Try again") is never cancelled by a repaint
    const loading = webLoads !== loadsBefore;
    if (!loading && blocked !== lastBlocked) offlinePage(blocked);
    lastBlocked = blocked;
    // the next retry starts once the verdict is in, so a slow probe is never thrown away by a retry
    scheduleRetry();
  });
}

let retryStep = 0;
function scheduleRetry() {
  clearTimeout(retryTimer);
  const wait = RETRY_STEPS_MS[Math.min(retryStep, RETRY_STEPS_MS.length - 1)];
  retryTimer = setTimeout(() => {
    if (!offline || !win || win.isDestroyed()) return;
    if (net.isOnline()) {
      retryStep++;
      loadZ();
    } else scheduleRetry();
  }, wait);
}

function loadZ() {
  // a late timer (the update stall, a retry) after the window closed: nothing to load into (0.4.34 crash, O 13.12)
  if (!zView || zView.webContents.isDestroyed()) return;
  offline = false;
  clearTimeout(retryTimer);
  zView.webContents.loadURL(cfg.START_URL);
}

// ---------- the Z window ----------

// Main display only (not span mode): once Z's window shows, it is on Z's main display (the one chosen in Settings >
// Displays > Main display, else the system's main display). O 30.11: Display 1 set as main, Z opened on the Mi.
const KEEP_MAIN_MS = 600;
function keepMainDisplay() {
  if (!win || win.isDestroyed() || !surfaces || surfaces.moving() || (span && span.active())) return;
  const want = surfaces.mainId();
  const here = mainDisplayId();
  if (want && here && here !== want) surfaces.moveMain(win, want, { remember: false });
}

function rememberZLanguage() {
  if (!zView || zView.webContents.isDestroyed() || !cfg.isAppUrl(zView.webContents.getURL())) return;
  zView.webContents
    .executeJavaScript('document.documentElement.lang', true)
    .then((l) => {
      const code = i18n.pickLang(l, []);
      if (l && code !== prefs.lang && i18n.SUPPORTED.includes(code)) {
        prefs.lang = code;
        savePrefs();
        buildMenu();
        buildIconMenu();
        // Babi's own bar speaks the new language at once (Closure-old SHOULD on #88)
        if (ownBarCtl) ownBarCtl.sync();
      }
    })
    .catch(() => {});
}

// ---------- full screen and the window bar ----------

// Z's own window's full screen, as the window's own events tell it. Not win.isFullScreen() inside those events: on
// Windows Electron sends enter-full-screen and leave-full-screen BEFORE the window changes (NativeWindowViews::
// SetFullScreen notifies, then calls widget()->SetFullscreen), so it still gives the old answer there. Reading it
// then never held the page, and the Windows key and Alt+Tab stayed with Windows (O 28.11, 0.4.3).
// macOS and Linux tell after the change, so there the window itself answers, as before.
let winFull = false;
const windowFull = () => (process.platform === 'win32' ? winFull : win.isFullScreen());
const isFullscreen = () => !!win && !win.isDestroyed() && (span && span.active() ? span.full() : windowFull());

// The Windows key belongs to Z while Z's own window is in full screen (winKeys.js, O 27.11), also in span mode (one Z
// over every display, O 28.11: the person's test was in span mode). There the window is not fullscreenable, so the
// page's own full screen (the hold) never resizes it: Electron only marks the page full screen, which is all the
// keyboard lock needs.
const winKeys = createWinKeys({
  // Z's only: a normal window (Babi) never holds the Windows key (no system answers 'none', so nothing is held)
  platform: FULL ? process.platform : 'none',
  enabled: () => prefs.winKeys !== false,
  wanted: () =>
    isFullscreen() &&
    !!zView &&
    !zView.webContents.isDestroyed() &&
    cfg.isAppUrl(zView.webContents.getURL()),
  contents: () => (zView ? zView.webContents : null),
});

const NO_WIN_KEYS = Object.freeze({ supported: false, enabled: false });
function winKeysState() {
  return winKeys.supported ? { supported: true, enabled: prefs.winKeys !== false } : NO_WIN_KEYS;
}
function setWinKeys(on) {
  if (winKeys.supported && on !== (prefs.winKeys !== false)) {
    prefs.winKeys = on;
    savePrefs();
    winKeys.changed();
  }
  return winKeysState();
}

function barColors() {
  const dark = nativeTheme.shouldUseDarkColors;
  return { color: dark ? '#1c1f26' : '#eef1f5', symbolColor: dark ? '#e9edf3' : '#1b2028', height: BAR_HEIGHT };
}

// Full screen: Z fills everything. Outside it: the window bar on top and Z below, never on top of each other.
function layout() {
  if (!win || win.isDestroyed() || !zView) return;
  // Span mode: the window's size is the one Z gave it (span.bounds, frameless), never what Windows reports on the way:
  // minimized (the taskbar icon) it reports a tiny window off screen, and while it crosses displays a passing size.
  // Laid out from those, the page shrank to nothing or to one display and stayed so (O 28.11: a grey Z after F11 or the
  // taskbar icon). Minimized there is nothing to place; 'restore' places it again (fitSpan).
  if (span && span.active() && win.isMinimized()) return;
  const own = span && span.active() ? span.bounds() : null;
  const { width, height } = own || win.getContentBounds();
  // Span mode out of full screen: the bar sits over the top of the primary display only, and Z's page (which covers
  // every display) keeps that strip free itself (api 8: span.bar).
  const spanBar = span && span.active() ? span.barRect(BAR_HEIGHT) : null;
  if (span && span.active()) {
    barView.setVisible(!!spanBar);
    if (spanBar) barView.setBounds(spanBar);
    // While Z's page loads it covers the main display only, and every other display shows the app's Z logo
    // (spanBoot below); then Z's page covers every display.
    const box = spanBooting ? span.mainBox(BAR_HEIGHT) : null;
    zView.setBounds(box || { x: 0, y: 0, width, height });
    placeBootViews(box ? span.bootRects() : []);
    sendSpanOrigin();
    syncNotice();
    return;
  }
  // Babi's own bar: over the top of the window's own page, which leaves that strip free itself
  if (ownBarCtl) {
    ownBarCtl.layout(width);
    syncNotice();
    return;
  }
  // a normal window: the system draws its title bar outside the content, so the page fills all of it
  const bar = !barView || isFullscreen() ? 0 : BAR_HEIGHT;
  if (barView) {
    barView.setVisible(bar > 0);
    barView.setBounds({ x: 0, y: 0, width, height: bar });
  }
  zView.setBounds({ x: 0, y: bar, width, height: Math.max(0, height - bar) });
  syncNotice();
}

// Span mode: where Z's page starts on the system's desk (DIP), from the window's content and the page's own view. Z
// places every display on its page from this (api 10: span.origin), not from window.screenX, which is the window's
// outer corner and can differ from where the page really starts (O 28.11: a strip of the other display at the seam).
let spanOrigin = null;
function viewOrigin() {
  if (!win || win.isDestroyed() || !zView) return null;
  try {
    const c = win.getContentBounds();
    const v = zView.getBounds();
    const o = { x: Math.round(c.x + v.x), y: Math.round(c.y + v.y) };
    return Number.isFinite(o.x) && Number.isFinite(o.y) ? o : null;
  } catch {
    return null;
  }
}
function sendSpanOrigin() {
  if (win.isMinimized()) return;
  const o = viewOrigin();
  if (!o || (spanOrigin && spanOrigin.x === o.x && spanOrigin.y === o.y)) return;
  spanOrigin = o;
  if (!zView.webContents.isDestroyed()) zView.webContents.send('zd:span:origin', o);
}

function tellZ() {
  const on = isFullscreen();
  if (zView && !zView.webContents.isDestroyed()) zView.webContents.send('zd:fs', on);
  if (desks) desks.each((wc) => wc.send('zd:fs', on));
}

// The one way full screen changes: F11, the Mac menu, and the top-bar button in Z all come here.
// Leaving full screen gives a maximized window (O 26.11: Z keeps its size, the system's bars appear around it).
function setFullscreen(on) {
  if (!win || win.isDestroyed()) return false;
  if (span && span.active()) {
    // Span mode: one window over every display, so full screen is the same everywhere (O 27.11: all together).
    if (on !== span.full()) {
      span.setFull(on);
      fitSpan();
      tellZ();
      liftSpan();
      winKeys.changed();
      // Out of full screen Z is no longer above everything, but it stays in front: on Windows, leaving the top level
      // dropped it behind the other windows (O 28.11: F11 looked like it minimized Z).
      if (!on && win.isFocused()) win.moveTop();
    }
    return on;
  }
  if (on !== isFullscreen()) win.setFullScreen(on);
  return on;
}
// Ctrl+Alt+Esc: out of full screen, back to Windows (O 27.11: with the Windows key and Alt+Tab Z's own, the one way
// back). Only in full screen, and not on a Mac (its keys come with the Mac layer).
function leaveFullscreenKey(input) {
  return !isMac && isLeaveFullscreen(input) && isFullscreen();
}
function toggleFullscreen() {
  return setFullscreen(!isFullscreen());
}

// The window's own keys, F11 and Ctrl+Alt+Esc, on every view of Z's windows, not only on Z's page (O 16.12: F11 stopped
// working). A card over Z (the update notice, "Z was updated") or the window bar can hold the keyboard; before, only
// Z's page heard the keys, so while a card or the bar had it F11 did nothing.
function bindWindowKeys(wc) {
  wc.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.alt && !input.control && !input.meta) {
      event.preventDefault();
      toggleFullscreen();
    } else if (leaveFullscreenKey(input)) {
      event.preventDefault();
      setFullscreen(false);
    }
  });
}

// A card that goes away while it holds the keyboard gives it back to Z's page (a lock that hides the card, a load):
// before, the keyboard stayed with a closed view and no key reached Z until a click.
function keyboardBackToZ(v) {
  try {
    if (!v || v.webContents.isDestroyed() || !v.webContents.isFocused()) return;
    if (zView && !zView.webContents.isDestroyed() && win && !win.isDestroyed() && win.isFocused()) zView.webContents.focus();
  } catch {
    /* the window is closing */
  }
}

// Span mode: Z's window covers every display (or every work area out of full screen) and follows display changes.
let span = null;

// Span mode, while Z's page loads (start, reload, sign-out; O 27.11: the loading logo in the centre of every display,
// even with 4): Z's page covers the main display only, so its own boot screen (whatever theme) is that display's size
// and centred on it, and every other display shows boot.html. Z's page says when its boot screen is gone
// (span.ready, api 8); a page that never says it gets every display after BOOT_MAX_MS, so nothing stays hidden.
const BOOT_MAX_MS = 60000;
let spanBooting = false;
let bootTimer = null;
const bootViews = [];
function spanBootStart(limit = true) {
  if (!span || !span.active()) return;
  spanBooting = true;
  clearTimeout(bootTimer);
  bootTimer = limit ? setTimeout(spanBootEnd, BOOT_MAX_MS) : null;
  layout();
}
function spanBootEnd() {
  clearTimeout(bootTimer);
  bootTimer = null;
  if (!spanBooting) return true;
  spanBooting = false;
  layout();
  return true;
}
// One boot.html view per other display: made when needed, taken away when the displays are fewer or Z is ready.
function placeBootViews(rects) {
  if (!win || win.isDestroyed()) return;
  while (bootViews.length > rects.length) {
    const v = bootViews.pop();
    try {
      win.contentView.removeChildView(v);
      v.webContents.close();
    } catch {
      /* the window is closing */
    }
  }
  while (bootViews.length < rects.length) {
    const v = new WebContentsView({ webPreferences: secureWebPreferences(false) });
    v.setBackgroundColor('#121316');
    v.webContents.on('will-navigate', (event) => event.preventDefault());
    bindWindowKeys(v.webContents);
    v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    v.webContents.loadFile(BOOT_FILE);
    win.contentView.addChildView(v);
    bootViews.push(v);
  }
  rects.forEach((r, i) => bootViews[i].setBounds(r));
}
function fitSpan() {
  if (!win || win.isDestroyed() || !span) return;
  const b = span.bounds();
  if (b) win.setBounds(b);
  layout();
}
// Span mode: the main display chosen by hand (O 29.11). The window stays over every display; only what sits on the main
// display moves (the bar, the boot box, Z's own desk on its page). Saved on this computer; a display that is not
// connected is refused.
function spanSetMain(id) {
  let found = null;
  try {
    found = screen.getAllDisplays().find((d) => String(d.id) === id) || null;
  } catch {
    found = null;
  }
  if (!found) return { ok: false };
  if (prefs.mainDisplay !== String(found.id)) {
    prefs.mainDisplay = String(found.id);
    savePrefs();
  }
  fitSpan();
  if (displays) displays.changed();
  return { ok: true };
}
// While Z has the focus and is full screen, its window sits above the taskbars (Windows and Linux draw a taskbar
// over a window that only covers it). Another app taking the focus lets them back.
function liftSpan() {
  if (installing || !win || win.isDestroyed() || !span || !span.active()) return;
  try {
    win.setAlwaysOnTop(span.full() && win.isFocused(), 'screen-saver');
  } catch {
    /* the window is closing */
  }
}

// After an update Z Setup's screen stays over the new Z until Z's window has drawn its first frame (Closure-old M1 on
// 0.4.23): the preload of Z's view says it once per page (zd:painted); the first one of the run, from the top frame of
// Z's own view, on the screen, is told to Z Setup. Nothing from the page itself, and nothing else is read or sent.
// A product with no preload (Babi: babi.chat sees a plain browser window) cannot say it: its view's first page that
// finished loading is its start screen (boot-babi.html, a static picture), told from the main process the same way
// (paintedFromMain, Closure-old MUST on #95). Nothing from the page is read.
let paintForSetup = false;
function setupPainted(wc) {
  const tell = () => {
    tellBooted({ tempDir: () => app.getPath('temp'), pid: process.pid, fs, setup: SETUP });
    paintForSetup = false;
    if (!wc.isDestroyed()) wc.setBackgroundThrottling(true);
    // Babi: the word comes from its start screen's view, but it was the page that drew unthrottled (Closure-old r1 #96)
    if (zView && zView.webContents !== wc && !zView.webContents.isDestroyed()) zView.webContents.setBackgroundThrottling(true);
  };
  if (win && !win.isDestroyed() && !win.isVisible()) win.once('show', () => setTimeout(tell, 100));
  else tell();
}
function tellSetupWhenPainted() {
  paintForSetup = true;
  if (!FULL) return; // no preload (only Z has it): the view tells it when it is made (paintedFromMain)
  const onPainted = (event) => {
    const wc = zView && zView.webContents;
    if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame) return;
    ipcMain.removeListener('zd:painted', onPainted);
    setupPainted(wc);
  };
  ipcMain.on('zd:painted', onPainted);
}
// No preload: the first main-frame page of the view that finished loading, then one frame's time to be drawn.
function paintedFromMain(wc) {
  if (FULL || !paintForSetup) return;
  wc.once('did-finish-load', () => setTimeout(() => !wc.isDestroyed() && setupPainted(wc), 100));
}

// ---------- requests from Z's page ----------

// Whole seconds since the last input anywhere on the computer (api 12, ZGems), or null when the system cannot say.
// Linux Wayland has no global idle time (Electron answers 0, "never idle"), so it says null there.
const IDLE_UNKNOWN = process.platform === 'linux' && String(process.env.XDG_SESSION_TYPE || '').toLowerCase() === 'wayland';
function idleSeconds() {
  if (IDLE_UNKNOWN) return null;
  try {
    const v = powerMonitor.getSystemIdleTime();
    return Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
  } catch {
    return null;
  }
}

// Only Z's own page may ask: the top frame of the Z view, on Z's address. App frames inside Z never get here
// (the preload runs only in the top frame), and this check refuses them even if they tried.
// The Z on another display (extend, way A) may ask too, except for what only Z's own window decides (fromMainZ).
function fromZ(event) {
  if (fromMainZ(event)) return true;
  const wc = event.sender;
  const frame = event.senderFrame;
  return !!desks && !!wc && desks.displayOf(wc) !== null && !!frame && frame === wc.mainFrame && cfg.isAppUrl(frame.url);
}
function fromMainZ(event) {
  const wc = zView && zView.webContents;
  const frame = event.senderFrame;
  return !!wc && event.sender === wc && !!frame && frame === wc.mainFrame && cfg.isAppUrl(frame.url);
}

const autostart = createAutostart({
  app,
  platform: process.platform,
  env: process.env,
  fs,
  path,
  homedir: app.getPath('home'),
  execPath: process.execPath,
});

// Displays (layer 0): read only. The screen module exists only after the app is ready, so this is made there.
let displays = null;
const NO_SPAN = Object.freeze({ supported: false, on: false, active: false, restarting: false });
const NO_DISPLAYS = { displays: [], system: { platform: process.platform, wayland: false, canOpenSettings: false, canChange: false } };
function sendDisplays(snap) {
  if (zView && !zView.webContents.isDestroyed()) zView.webContents.send('zd:displays', snap);
  if (desks) desks.each((wc) => wc.send('zd:displays', snap));
}
// The page's errors, kept on this computer (made with Z's first window).
let errorLog = null;
// Extend (way A): a whole Z on every extra display. Made after the app is ready.
let desks = null;
// The display Z's own window is on now.
function mainDisplayId() {
  // span mode: the main display the app keeps (chosen in Settings, else the primary), not the one the window overlaps most
  if (span && span.active()) return span.mainId();
  if (!win || win.isDestroyed()) return null;
  try {
    return String(screen.getDisplayMatching(win.getBounds()).id);
  } catch {
    return null;
  }
}
// Extend, way A, layer 3: one lock for every display. Z's own window locks and unlocks; the others only show it.
const lockMirror = createLockMirror({
  send: (state) => {
    if (desks) desks.each((wc) => wc.send('zd:lock', state));
    // the update notice waits while Z is locked, and goes away when it locks
    syncNotice();
  },
});
// Extend, way A, layer 4: a window dragged off one display opens on the display under the cursor. Made with the
// screen module, after the app is ready.
let windowMove = null;
// Layer 6: a window dragged across displays moves with the hand (made with windowMove).
let windowLive = null;
// A request from a Z on an extra display, passed on to Z's own window (which decides).
function askMainZ(channel) {
  if (!zView || zView.webContents.isDestroyed()) return false;
  zView.webContents.send(channel);
  return true;
}
// Extend (way B): Z draws on one plain window per extra display. Made with the displays, after the app is ready.
let surfaces = null;
// While Z (its own window or one on another display) has the focus, its windows stay above the taskbar. The check
// waits a moment, so moving the focus between two of Z's windows does not let the taskbar flash in.
let focusCheck = null;
function checkFocus() {
  clearTimeout(focusCheck);
  focusCheck = setTimeout(() => {
    if (!surfaces) return;
    const f = BrowserWindow.getFocusedWindow();
    const on = !!f && !!win && (f === win || surfaces.owns(f) || (!!desks && desks.owns(f)));
    surfaces.setActive(on, win && !win.isDestroyed() ? win : null);
    if (desks) desks.setActive(on);
  }, 120);
}
function startDisplays() {
  displays = createDisplays({
    screen,
    BrowserWindow,
    shell,
    spawn,
    platform: process.platform,
    env: process.env,
    identifyFile: path.join(__dirname, 'identify.html'),
    webPreferences: secureWebPreferences(false),
    zWindow: () => win,
    zMain: () => (span && span.active() ? span.mainId() : null),
    // Z's main display as set (span: span.mainId; else the choice, or the system's main): the Settings tick follows it
    chosenMain: () => (span && span.active() ? span.mainId() : surfaces ? surfaces.mainId() : null),
    send: (snap) => {
      if (span && span.active()) fitSpan();
      if (surfaces) surfaces.prune();
      if (desks) desks.sync();
      sendDisplays(snap);
    },
  });
  displays.listen();
}

function listenToZ() {
  ipcMain.handle('zd:fs:get', (e) => (fromZ(e) ? isFullscreen() : false));
  ipcMain.handle('zd:fs:set', (e, on) => (fromZ(e) && typeof on === 'boolean' ? setFullscreen(on) : isFullscreen()));
  ipcMain.handle('zd:fs:toggle', (e) => (fromZ(e) ? toggleFullscreen() : isFullscreen()));
  // api 9: the Windows key in full screen. Only Z's own window switches it.
  ipcMain.handle('zd:keys:get', (e) => (fromZ(e) ? winKeysState() : NO_WIN_KEYS));
  ipcMain.handle('zd:keys:set', (e, on) => (fromMainZ(e) && typeof on === 'boolean' ? setWinKeys(on) : winKeysState()));
  ipcMain.handle('zd:update:get', (e) => (fromZ(e) ? updateState() : { pending: null }));
  // api 12: OS idle seconds for ZGems (a time only); any Z may read it, nothing else
  ipcMain.handle('zd:idle:seconds', (e) => (fromZ(e) ? idleSeconds() : null));
  ipcMain.handle('zd:update:install', (e) => (fromMainZ(e) ? installFromZ() : false));
  ipcMain.handle('zd:autostart:get', (e) => (fromZ(e) ? autostart.get() : { supported: false, enabled: false }));
  ipcMain.handle('zd:autostart:set', (e, on) =>
    fromMainZ(e) && typeof on === 'boolean' ? autostart.set(on) : { supported: false, enabled: false },
  );
  ipcMain.handle('zd:displays:get', (e) => (fromZ(e) && displays ? displays.snapshot() : NO_DISPLAYS));
  // Identify windows open only when Z asks (never at start: Z Setup waits for Z's first visible window).
  ipcMain.handle('zd:displays:identify', (e) => (fromZ(e) && displays ? displays.identify() : { shown: 0 }));
  ipcMain.handle('zd:displays:settings', (e) => (fromZ(e) && displays ? displays.openSystemSettings() : { opened: false }));
  // Extend, way A: Z's own window turns a whole Z on every extra display on or off (its Multiple displays choice).
  // Layer 3: only Z's own window sets the lock; an extra display reads it, may ask to lock, and reports activity.
  ipcMain.handle('zd:lock:get', (e) => (fromZ(e) ? lockMirror.get() : { locked: true, profile: null }));
  ipcMain.handle('zd:lock:set', (e, state) => (fromMainZ(e) ? setLock(state) : lockMirror.get()));
  ipcMain.handle('zd:lock:request', (e) => (fromZ(e) && !fromMainZ(e) ? askMainZ('zd:lock:request') : false));
  ipcMain.handle('zd:lock:activity', (e) =>
    fromZ(e) && !fromMainZ(e) && lockMirror.activity() ? askMainZ('zd:lock:activity') : false,
  );
  // Layer 4: any Z may hand a window to the Z on the display under the cursor (windowMove checks the rest).
  ipcMain.handle('zd:window:send', (e, spec) => (fromZ(e) && windowMove ? windowMove.send(e.sender, spec) : { ok: false }));
  // r2: the target Z answers that it opened the window (or refused); only then does the Z it left close its own.
  // Layer 6: the answer for a window carried with the hand goes to windowLive, any other to windowMove.
  ipcMain.handle('zd:window:arrived', (e, answer) =>
    fromZ(e) && windowMove
      ? windowLive && answer && windowLive.owns(answer.token) ? windowLive.arrived(e.sender, answer) : windowMove.arrived(e.sender, answer)
      : { ok: false },
  );
  // Layer 6: the cursor left a Z's page while it drags a window (start), and the hand let go or came back (drop).
  ipcMain.handle('zd:window:drag', (e, spec) => (fromZ(e) && windowLive ? windowLive.start(e.sender, spec) : { ok: false }));
  ipcMain.handle('zd:window:drop', (e, answer) => (fromZ(e) && windowLive ? windowLive.drop(e.sender, answer) : { ok: false }));
  ipcMain.handle('zd:desks:set', (e, on) => (fromMainZ(e) && desks && typeof on === 'boolean' ? desks.setEnabled(on) : false));
  // api 8: one Z across all displays (span mode), read by any Z, switched only by Z's own window.
  ipcMain.handle('zd:span:get', (e) => (fromZ(e) && span ? span.get() : NO_SPAN));
  ipcMain.handle('zd:span:set', (e, on) => (fromMainZ(e) && span && typeof on === 'boolean' ? span.set(on) : NO_SPAN));
  // Z's page: its boot screen is gone, so it may cover every display now (span mode; a no-op otherwise)
  ipcMain.handle('zd:span:ready', (e) => (fromMainZ(e) && span && span.active() ? spanBootEnd() : false));
  // api 10: where Z's own page starts on the desk in span mode (null otherwise); changes come as zd:span:origin
  ipcMain.handle('zd:span:origin', (e) => (fromMainZ(e) && span && span.active() ? viewOrigin() : null));
  // Extend: a one-time window name for one display (Z then calls window.open('', name)).
  ipcMain.handle('zd:displays:surface', (e, id) =>
    fromMainZ(e) && surfaces && (typeof id === 'string' || typeof id === 'number') ? surfaces.prepare(String(id)) : null,
  );
  // The main display: Z's own window (and its Dock) moves there; remembered on this computer.
  // Span mode: the window stays over every display and only Z's main display changes (spanSetMain).
  ipcMain.handle('zd:displays:main', (e, id) =>
    fromMainZ(e) && surfaces && (typeof id === 'string' || typeof id === 'number')
      ? span && span.active() ? spanSetMain(String(id)) : surfaces.moveMain(win, String(id))
      : { ok: false },
  );
}

// ---------- the Z window ----------

// Span mode: no frame and no system full screen; Z's window is placed over every display and stays there.
function spanWindowOptions() {
  return {
    ...(span.bounds() || { width: 1440, height: 900 }),
    show: false,
    frame: false,
    fullscreen: false,
    fullscreenable: false,
    maximizable: false,
    resizable: false,
    movable: false,
    autoHideMenuBar: true,
    backgroundColor: '#2b2b2d',
    title: TITLE,
    icon: ICON,
  };
}

// ---------- a normal window (Babi, L2) ----------

// O 22.12: Babi is not full screen only: a normal window of the system, which opens where it was last (windowMemory.js).
const NORMAL_SIZE = Object.freeze({ width: 1100, height: 760 });
const NORMAL_MIN = Object.freeze({ width: 420, height: 560 });
// a moved or resized window is kept this long after the hand stops (and at once when it closes)
const KEEP_WINDOW_MS = 500;
let normalPlace = null;
let keepTimer = null;

// A normal window (Babi) is a BrowserWindow: the system sizes its own page together with the window, in the same frame.
// A page view inside a BaseWindow is placed by layout() only after the window has changed, so on maximize and back the
// old frame showed for a moment at the old size (O 23.12, Babi 0.1.0 on Windows: the sign-in card jumped; not in
// Chrome). zView then stands for that own page: its webContents, the window's content size, and nothing to place.
function ownPageView(w) {
  return {
    webContents: w.webContents,
    setBounds() {},
    getBounds() {
      const b = w.getContentBounds();
      return { x: 0, y: 0, width: b.width, height: b.height };
    },
    setBackgroundColor(c) {
      w.setBackgroundColor(c);
    },
  };
}

function normalWindowOptions() {
  let displays = [];
  let primary = null;
  try {
    displays = screen.getAllDisplays();
    primary = screen.getPrimaryDisplay();
  } catch {
    /* no displays to read: the default place */
  }
  normalPlace = placeWindow(prefs.win, { displays, primary, size: NORMAL_SIZE, min: NORMAL_MIN });
  return {
    ...normalPlace.bounds,
    minWidth: NORMAL_MIN.width,
    minHeight: NORMAL_MIN.height,
    show: false,
    fullscreenable: true,
    autoHideMenuBar: true,
    backgroundColor: windowGround(),
    title: TITLE,
    icon: ICON,
    // Babi's own title bar (L5): no system frame (a Mac keeps its three lights)
    ...(ownBar ? babiBar.windowOptions(isMac) : {}),
  };
}

// The window's size, place, maximized state and display, kept in the preferences file. Not while in full screen (its
// size then is the display's, and leaving it gives back the size it had).
function keepWindow(now) {
  clearTimeout(keepTimer);
  keepTimer = null;
  const save = () => {
    if (!win || win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
    let rec = null;
    try {
      const b = win.getNormalBounds();
      rec = keepOf(b, win.isMaximized(), screen.getDisplayMatching(b).id);
    } catch {
      rec = null;
    }
    if (!rec || JSON.stringify(rec) === JSON.stringify(prefs.win)) return;
    prefs.win = rec;
    savePrefs();
  };
  if (now) save();
  else keepTimer = setTimeout(save, KEEP_WINDOW_MS);
}

function createWindow() {
  // The display the person chose for Z (Settings > Displays > Main display), when it is still connected.
  const start = surfaces ? surfaces.startBounds() : null;
  const spanning = !!span && span.active();
  // the page API (preload) is Z's only: a normal window's own page gets the same safe settings without it
  win = !FULL ? new BrowserWindow({ ...normalWindowOptions(), webPreferences: secureWebPreferences(false) }) : new BaseWindow(spanning ? spanWindowOptions() : {
    width: 1440,
    height: 900,
    ...(start || {}),
    minWidth: 1024,
    minHeight: 640,
    show: false,
    // Z always opens in full screen, also when it starts with the computer (O 26.11).
    fullscreen: true,
    fullscreenable: true,
    autoHideMenuBar: true,
    backgroundColor: '#2b2b2d',
    title: TITLE,
    icon: ICON,
    // Our own window bar (sketch 3); the system keeps drawing its window buttons over it.
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 12, y: 10 } } : { titleBarOverlay: barColors() }),
  });
  // It opens in full screen (fullscreen: true above, before any listener); its own events tell every change after.
  winFull = FULL && !spanning;
  if (spanning) {
    win.on('focus', liftSpan);
    win.on('blur', liftSpan);
  }

  // A normal window (Babi) has the system's own title bar: no bar of ours (a bar of its own comes in a later layer).
  if (FULL) barView = new WebContentsView({ webPreferences: secureWebPreferences(false) });
  if (barView) barView.setBackgroundColor(barColors().color);
  // Span mode: the window has no system frame, so the bar draws its own minimize and close buttons (span mode is fixed
  // for the run). A button asks by trying to open the bar's own page with ?do=minimize or ?do=close; that is refused
  // like every other navigation here, and only that exact page and those two words do anything.
  if (barView) barView.webContents.loadFile(TITLEBAR_FILE, {
    query: { name: RELEASE_NAME || app.getVersion(), ...(spanning ? { controls: '1' } : {}) },
  });
  if (barView) barView.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (!spanning || !win || win.isDestroyed()) return;
    const what = barAction(url);
    if (what === 'minimize') win.minimize();
    else if (what === 'close') win.close();
  });

  // The page API (preload) is Z's only: babi.chat sees a plain browser window until it knows the app (L4).
  zView = FULL ? new WebContentsView({ webPreferences: secureWebPreferences(true) }) : ownPageView(win);
  if (!FULL && ownBar) {
    ownBarCtl = babiBar.createBabiBar({
      WebContentsView,
      Menu,
      nativeTheme,
      win,
      page: zView.webContents,
      file: BABIBAR_FILE,
      isMac,
      webPreferences: secureWebPreferences(false),
      // read at each change, so a new language reaches the bar without a restart
      labels: () => babiBar.barLabels(t()),
      isAppUrl: (u) => cfg.isAppUrl(u),
      isFullscreen,
      setFullscreen,
      relayout: () => layout(),
      lastNight: prefs.barNight,
      onNight: (night) => {
        prefs.barNight = night;
        savePrefs();
        // a day/night switch during the run: the window's ground follows at once (Closure-old SHOULD r1)
        if (zView && !zView.webContents.isDestroyed()) zView.setBackgroundColor(windowGround());
      },
      menu: {
        labels: () => {
          const s = t();
          return { reload: s.menuReload, fullscreen: s.menuFullscreen, checkUpdates: s.updCheck, quit: s.menuQuit };
        },
        reload: () => (offline ? loadZ() : zView && zView.webContents.reload()),
        fullscreen: toggleFullscreen,
        checkUpdates: () => updates.checkNow(),
        quit: () => app.quit(),
      },
    });
    barView = ownBarCtl.view;
  }
  zView.setBackgroundColor(windowGround());
  zView.webContents.setUserAgent(userAgent());
  // under Z Setup's screen (topmost, covering it) Windows may count Z as hidden and stop its frames: Z draws anyway
  // until it said its first frame is drawn (tellSetupWhenPainted, Closure-old S2 on 0.4.23)
  if (paintForSetup) zView.webContents.setBackgroundThrottling(false);
  // Extend: a window Z prepared for a display is locked down and covers that display.
  zView.webContents.on('did-create-window', (child, details) => {
    const id = surfaces && surfaces.displayOfOpening(details && details.frameName);
    if (id) surfaces.adopt(child, id);
  });
  // A new page of Z (reload, sign-out), a crash or a closed window: every display shows the lock until Z says again.
  zView.webContents.on('did-start-navigation', (details) => {
    if (details && details.isMainFrame && !details.isSameDocument) {
      lockMirror.reset();
      // span mode: a new page of Z boots on the main display, the others show the Z logo until it is ready. The
      // app's own offline page never says ready, so it gets every display at once (Closure NIT 1 on #26).
      // The app's start logo and update screen (O 28.11) stay on the main display too, centred there, with the Z logo
      // on the others; no time limit, since the update screen waits for the person's choice.
      if (cfg.isAppUrl(details.url)) spanBootStart();
      else if (isPageFile(details.url, BOOT_FILE) || isPageFile(details.url, UPDATE_FILE)) spanBootStart(false);
      else spanBootEnd();
      // the update notice and the "Z was updated" card go until the new page is Z, open again
      hideNotice();
      hideUpdated();
    }
  });
  // A new page of Z (reload, sign-out) opens its own windows: the old page's are closed.
  zView.webContents.on('did-navigate', () => surfaces && surfaces.closeAll());
  // Z's page is up: the update notice may show (when Z is open, see noticeAllowed).
  zView.webContents.on('did-finish-load', () => syncNotice());
  // Z's page crashed: the windows it drew on would stay frozen over the other displays. Close them.
  zView.webContents.on('render-process-gone', () => surfaces && surfaces.closeAll());
  zView.webContents.on('render-process-gone', () => lockMirror.reset());
  winKeys.attach(zView.webContents);
  // O 29.11: the page's errors go to a small file on this computer (userData/logs/errors.log), never anywhere else
  if (!errorLog) errorLog = createErrorLog({ fs, path, dir: path.join(app.getPath('userData'), 'logs') });
  errorLog.attach(zView.webContents);

  if (FULL) win.contentView.addChildView(zView);
  if (barView) win.contentView.addChildView(barView);
  if (spanning) spanBootStart();
  layout();
  // A normal window (Babi, O 28.12 "keep the B"): its start screen stays over the page until the page has drawn itself,
  // in Babi's own day (#day, boot-babi.html) or night. It is also the first frame Babi Setup waits for after an update.
  const hold = FULL
    ? null
    : createBootHold({
        WebContentsView,
        win,
        page: zView.webContents,
        below: barView,
        file: BOOT_FILE,
        hash: windowGround() === babiBar.COLORS.day ? 'day' : '',
        ground: windowGround(),
        webPreferences: secureWebPreferences(false),
        isReadyColor: (c) => babiBar.barNightOf(c) !== null,
        log: (...a) => console.warn('[z-desktop]', ...a),
      });
  if (hold) paintedFromMain(hold.view.webContents);

  // Show once Z has something to paint (or after a moment, so a slow network never hides the window).
  let shown = false;
  const show = () => {
    if (shown || !win || win.isDestroyed()) return;
    shown = true;
    // a normal window that was maximized opens maximized (maximize also shows it)
    if (!FULL && normalPlace && normalPlace.max) win.maximize();
    else win.show();
    // Some systems keep a new window inside one display: place it over all of them again once it shows.
    if (!FULL) return void zView.webContents.focus();
    if (spanning) fitSpan();
    // Main display only: Z is on its main display once it shows, also when Windows opened it elsewhere (O 30.11)
    else setTimeout(keepMainDisplay, KEEP_MAIN_MS);
    zView.webContents.focus();
  };
  zView.webContents.once('dom-ready', show);
  zView.webContents.once('did-fail-load', show);
  // Babi: the window shows with its start screen drawn (the page under it may still be blank)
  if (hold) hold.view.webContents.once('did-finish-load', show);
  setTimeout(show, 3000);

  win.on('resize', layout);
  if (spanning) {
    win.on('move', layout);
    // back from the taskbar: the window and the page get Z's own size again (layout skips a minimized window)
    win.on('restore', fitSpan);
  }
  win.on('enter-full-screen', () => {
    winFull = true;
    layout();
    tellZ();
    if (surfaces) surfaces.followFullScreen(true);
    if (desks) desks.followFullScreen(true);
    checkFocus();
    winKeys.changed();
  });
  win.on('leave-full-screen', () => {
    winFull = false;
    // On its way to another display (Main display), the move places the window itself. A normal window goes back
    // to the size it had.
    if (FULL && !win.isMaximized() && !(surfaces && surfaces.moving())) win.maximize();
    layout();
    tellZ();
    if (surfaces) surfaces.followFullScreen(false);
    if (desks && !(surfaces && surfaces.moving())) desks.followFullScreen(false);
    checkFocus();
    winKeys.changed();
  });
  win.on('focus', () => zView && !zView.webContents.isDestroyed() && zView.webContents.focus());

  if (FULL) nativeTheme.on('updated', () => {
    if (!win || win.isDestroyed()) return;
    barView.setBackgroundColor(barColors().color);
    if (!isMac && !spanning) win.setTitleBarOverlay(barColors());
  });

  // F11 everywhere (and Ctrl+Cmd+F on Mac through the menu) switches full screen.
  bindWindowKeys(zView.webContents);
  if (barView) bindWindowKeys(barView.webContents);

  zView.webContents.on('did-fail-load', (event, code, desc, url, isMainFrame) => {
    // -3 = a navigation was replaced by another one: not a failure.
    if (isMainFrame && code !== -3 && cfg.isInWindowUrl(url)) {
      // one line in errors.log: the host and Chromium's code (-2xx = certificate), never the page or the certificate
      if (errorLog) errorLog.write('load-failed', `${safeHost(url)} ${code} ${String(desc || '').slice(0, 60)}`);
      showOffline(code);
    }
  });
  zView.webContents.on('did-start-navigation', (details, legacyUrl, legacyInPlace, legacyMainFrame) => {
    const url = (details && details.url) || legacyUrl;
    const main = details && typeof details.isMainFrame === 'boolean' ? details.isMainFrame : legacyMainFrame;
    const same = details && typeof details.isSameDocument === 'boolean' ? details.isSameDocument : legacyInPlace;
    if (main && !same && /^https?:/.test(String(url || ''))) webLoads += 1;
  });
  zView.webContents.on('did-navigate', (event, url) => {
    if (cfg.isInWindowUrl(url)) {
      offline = false;
      lastBlocked = false;
      retryStep = 0;
      clearTimeout(retryTimer);
    }
  });
  zView.webContents.on('did-finish-load', rememberZLanguage);
  zView.webContents.on('did-navigate-in-page', rememberZLanguage);

  // Z moved to another display: tell Z which display it is on now.
  win.on('moved', () => {
    if (displays) displays.changed();
    // The display Z's own window is on gets no extra Z; the one it left gets one.
    if (desks) desks.sync();
  });
  if (!FULL) {
    for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, () => keepWindow(false));
    win.on('close', () => keepWindow(true));
  }
  win.on('closed', () => {
    clearTimeout(keepTimer);
    if (displays) displays.closeIdentify();
    hideNotice();
    hideUpdated();
    lockMirror.reset();
    if (surfaces) surfaces.closeAll();
    if (desks) desks.closeAll();
    // Views are not closed with the window: close them, so nothing keeps running.
    for (const v of [zView, barView]) if (v && !v.webContents.isDestroyed()) v.webContents.close();
    win = null;
    zView = null;
    barView = null;
    ownBarCtl = null;
    clearTimeout(retryTimer);
    clearTimeout(updateStall);
  });

  startZ();
}

// ---------- menu ----------

function buildMenu() {
  const s = t();
  if (!isMac) {
    // Windows and Linux: no menu bar at all. Copy, paste and F11 keep working.
    Menu.setApplicationMenu(null);
    return;
  }
  // Mac needs a menu for copy, paste and the usual shortcuts.
  const template = [
    {
      label: NAME,
      submenu: [
        { role: 'about', label: s.menuAbout },
        { label: s.updCheck, click: () => updates.checkNow() },
        { type: 'separator' },
        { label: s.resetTitle, click: resetPermissions },
        { type: 'separator' },
        { role: 'hide', label: s.menuHide },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: s.menuQuit },
      ],
    },
    {
      label: s.menuEdit,
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'selectAll' },
      ],
    },
    {
      label: s.menuView,
      submenu: [
        { label: s.menuReload, accelerator: 'Cmd+R', click: () => (offline ? loadZ() : zView && zView.webContents.reload()) },
        { type: 'separator' },
        { label: s.menuFullscreen, accelerator: 'Ctrl+Cmd+F', click: toggleFullscreen },
        ...(app.isPackaged ? [] : [{ label: 'Developer tools', click: () => zView && zView.webContents.toggleDevTools() }]),
      ],
    },
    { label: s.menuWindow, submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'front' }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Right-click on the Z icon: "Reset permissions" and "Check for updates" (Windows taskbar, Mac Dock and menu;
// Linux uses the .desktop actions).
function buildIconMenu() {
  const s = t();
  if (process.platform === 'win32') {
    app.setUserTasks([
      {
        program: process.execPath,
        arguments: RESET_ARG,
        iconPath: process.execPath,
        iconIndex: 0,
        title: s.resetTitle,
        description: s.resetBody,
      },
      {
        program: process.execPath,
        arguments: UPDATE_ARG,
        iconPath: process.execPath,
        iconIndex: 0,
        title: s.updCheck,
        description: s.updCheck,
      },
      // Only while span mode is chosen: the way back that works even when Z's page cannot load.
      ...(prefs.span === true
        ? [{ program: process.execPath, arguments: SPAN_OFF_ARG, iconPath: process.execPath, iconIndex: 0, title: s.spanOff, description: s.spanOff }]
        : []),
    ]);
  } else if (isMac && app.dock) {
    app.dock.setMenu(
      Menu.buildFromTemplate([
        { label: s.resetTitle, click: resetPermissions },
        { label: s.updCheck, click: () => updates.checkNow() },
      ]),
    );
  }
}

// ---------- app life ----------

app.on('second-instance', (event, argv) => {
  // a normal window on a Mac may be closed while the app runs: a second launch opens it again
  if (!win && !FULL && app.isReady()) createWindow();
  if (!win) return;
  // Windows and Linux: the browser page's me.orvalen.z:// address arrives as a launch of a second Z
  const link = signinLinkOf(argv);
  if (link) return onSigninLink(link);
  if (argv.includes(RESET_ARG)) resetPermissions();
  if (argv.includes(UPDATE_ARG)) updates.checkNow();
  if (argv.includes(SPAN_OFF_ARG) && span) span.set(false);
  const startWithComputer = autostartFromArgs(argv);
  if (startWithComputer !== null) autostart.set(startWithComputer);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

// macOS sends the browser page's me.orvalen.z:// address here (a cold start has no attempt waiting: the note says so)
app.on('open-url', (event, url) => {
  event.preventDefault();
  if (app.isReady() && !win && !FULL) createWindow();
  if (app.isReady() && win) onSigninLink(url);
});

// Every page, window and frame gets the same guards, once.
app.on('web-contents-created', (event, wc) => guardContents(wc));

// Extend, way A and way B (not in span mode). Made after the app is ready.
function startExtend() {
  surfaces = createSurfaces({
    screen,
    randomBytes,
    isMac,
    isWin: process.platform === 'win32',
    prefs,
    savePrefs,
    // Settings hears at once where Z's window is after a main display choice (a move is not a display change)
    onMainMoved: () => displays && displays.changed(),
  });
  desks = createDesks({
    BrowserWindow,
    screen,
    isMac,
    isWin: process.platform === 'win32',
    webPreferences: (id) => secureWebPreferences(true, id),
    startUrl: cfg.START_URL,
    userAgent: userAgent(),
    mainDisplayId,
    // F11 on any display switches full screen for all of them (Z's own window leads).
    onCreate: (w) => bindWindowKeys(w.webContents),
  });
}

app.whenReady().then(async () => {
  // Z Setup's update screen is still up (its minimum, O 29.11): no window of Z before it ends (setuphold.js)
  const held = await waitForSetup({ platform: process.platform, packaged: app.isPackaged, tempDir: () => app.getPath('temp'), pid: process.pid, fs, setup: SETUP, log: (...a) => console.warn('[z-desktop]', ...a) });
  // and that screen goes the moment Z's own window has drawn its first frame (the boot screen) under it
  if (held === 'waited') tellSetupWhenPainted();
  app.userAgentFallback = userAgent();
  loadPrefs();
  // `--one-display` at start: span mode off before any window is made (no restart needed).
  if (process.argv.includes(SPAN_OFF_ARG) && prefs.span === true) {
    prefs.span = false;
    savePrefs();
  }
  // The file also marks this folder as Z's: the Windows uninstaller deletes the folder only when it finds it.
  if (!fs.existsSync(prefsPath())) savePrefs();
  // The first start of a newer version than the one that ran before: Z says the update went well, once.
  if (app.isPackaged && justUpdated({ prev: prefs.lastRun, cur: app.getVersion(), had: prefsHad })) updatedFor = app.getVersion();
  else if (prefs.lastRun !== app.getVersion()) {
    prefs.lastRun = app.getVersion();
    savePrefs();
  }
  hardenSession(session.defaultSession);
  // The installer passes the person's "start with the computer" checkbox once, on the first start.
  const startWithComputer = autostartFromArgs(process.argv);
  if (startWithComputer !== null) autostart.set(startWithComputer);
  listenToZ();
  buildMenu();
  buildIconMenu();
  // Z's own window over every display (span, extend, moving windows between displays, the display list): Z's only. A
  // normal window (Babi) is moved between displays by the person, like any other window of the system.
  if (FULL) span = createSpan({
    screen,
    platform: process.platform,
    env: process.env,
    prefs,
    savePrefs,
    restart: () => {
      app.relaunch({ args: restartArgs(process.argv) });
      app.quit();
    },
  });
  // Span mode is the whole extend: no Z per display (way A) and no blank windows per display (way B) in this run.
  if (FULL && !span.active()) startExtend();
  const moveDeps = {
    screen,
    newToken: () => randomBytes(16).toString('hex'),
    isLocked: () => lockMirror.get().locked,
    profileOf: () => lockMirror.get().profile,
    senderDisplay: (wc) => (zView && wc === zView.webContents ? mainDisplayId() : desks ? desks.displayOf(wc) : null),
    targetOf: (id) =>
      id === mainDisplayId() ? (zView && !zView.webContents.isDestroyed() ? zView.webContents : null) : desks ? desks.webContentsOf(id) : null,
  };
  if (FULL) {
    windowMove = createWindowMove(moveDeps);
    windowLive = createWindowLive(moveDeps);
  }
  // Windows locked (Win+L, which no app can catch): Z's own window locks Z too (O 27.11). Only where the key is Z's.
  if (winKeys.supported) {
    powerMonitor.on('lock-screen', () => {
      if (prefs.winKeys !== false && zView && !zView.webContents.isDestroyed()) zView.webContents.send('zd:keys:oslock');
    });
  }
  app.on('browser-window-focus', checkFocus);
  app.on('browser-window-blur', checkFocus);
  createWindow();
  if (FULL) startDisplays();
  registerSigninScheme();
  // Z was closed when the browser page opened its address: no attempt waits any more (the note says to press again)
  if (signinLinkOf(process.argv)) onSigninLink(signinLinkOf(process.argv));
  if (process.argv.includes(RESET_ARG)) resetPermissions();
  if (process.argv.includes(UPDATE_ARG)) updates.checkNow();
  updates.start();

  app.on('activate', () => {
    if (!win) createWindow();
  });
});

// Closing the window quits Z (staying in the tray comes in a later layer). A normal window on a Mac (Babi) closes like
// any Mac app's: the app stays in the Dock and its icon opens the window again ('activate').
app.on('window-all-closed', () => {
  if (isMac && !FULL) return;
  app.quit();
});
