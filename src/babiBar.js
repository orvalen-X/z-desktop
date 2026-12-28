'use strict';

// Babi's own title bar (Babi desktop L5, O 23.12 21:21Z, way B: frame:false, our own buttons; frozen canvas
// /mnt/project-files/babi-desktop/l5-titlebar/Main.dc.html). Only a normal window whose product asks for it
// (product.json "bar": "own", off for everyone until babi.chat leaves the strip free, docs/babi-bar.md).
//
// The page stays the window's own page (Babi 0.1.1: the system sizes it with the window, so nothing jumps on maximize).
// The bar is a small view of our own over the page's top 40 px, which babi.chat leaves free and paints in the bar's
// colour when it sees "BabiBar/1" in the user agent. The bar has no preload and reaches nothing: a button tries to open
// the bar's own page with ?do=<word>; every navigation there is refused, and only its own page and these words act.

const path = require('node:path');
const { fileURLToPath } = require('node:url');

const BAR_HEIGHT = 40;
const ACTIONS = Object.freeze(['apps', 'menu', 'sidebar', 'back', 'forward', 'minimize', 'maximize', 'close']);
// the page learns the bar is there from this token, and how tall it is from the number after the slash
const UA_TOKEN = 'BabiBar/1';
// the one event babi.chat hears from the bar (its corner and sidebar buttons), on its own window
const PAGE_EVENT = 'babi-app-bar';
const COLORS = Object.freeze({ night: '#1c1b1a', day: '#ecebe8' });

// The bar's button: one of ACTIONS when url is the bar's own page asking for it, else null.
function barAction(url, file) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:' || path.normalize(fileURLToPath(u)) !== path.normalize(file)) return null;
    const what = u.searchParams.get('do');
    return ACTIONS.includes(what) ? what : null;
  } catch {
    return null;
  }
}

// Night or day from the page's theme colour (<meta name="theme-color">): a dark colour is night. No colour (or one we
// cannot read): the system's choice.
function nightOf(color, systemDark) {
  const m = typeof color === 'string' ? /^#([0-9a-f]{6})$/i.exec(color.trim()) : null;
  if (!m) return !!systemDark;
  const n = parseInt(m[1], 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum < 128;
}

// The words on the bar's buttons (tooltips and screen readers), from the app's strings.
function barLabels(s) {
  return {
    apps: s.barApps,
    menu: s.barMenu,
    sidebar: s.barSidebar,
    back: s.barBack,
    forward: s.barForward,
    minimize: s.barMinimize,
    maximize: s.barMaximize,
    restore: s.barRestore,
    close: s.barClose,
  };
}

// The window's options for the own bar: no system frame on Windows and Linux; on a Mac the system's three lights stay,
// centred in the bar.
function windowOptions(isMac) {
  return isMac ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 13 } } : { frame: false };
}

// deps: { WebContentsView, Menu, nativeTheme, win, page (the window's own webContents), file, isMac, webPreferences,
//   labels(), isAppUrl, menu: { reload, fullscreen, checkUpdates, quit, labels() }, isFullscreen, setFullscreen }
function createBabiBar(deps) {
  const { WebContentsView, Menu, nativeTheme, win, page, file, isMac } = deps;
  const view = new WebContentsView({ webPreferences: deps.webPreferences });
  let pageColor = null;
  let htmlFull = false;
  const night = () => nightOf(pageColor, nativeTheme.shouldUseDarkColors);
  const alive = () => win && !win.isDestroyed() && !view.webContents.isDestroyed();

  view.setBackgroundColor(night() ? COLORS.night : COLORS.day);
  view.webContents.loadFile(file, { query: { ...(isMac ? { mac: '1' } : {}) } });

  function state() {
    const h = page.navigationHistory;
    return {
      max: win.isMaximized() || win.isFullScreen(),
      night: night(),
      back: !!h && h.canGoBack(),
      forward: !!h && h.canGoForward(),
      // the words go with every change (a language chosen in Babi reaches the bar at once)
      t: deps.labels(),
    };
  }
  function sync() {
    if (!alive()) return;
    view.setBackgroundColor(night() ? COLORS.night : COLORS.day);
    view.webContents.executeJavaScript(`window.babiBar && window.babiBar(${JSON.stringify(state())})`).catch(() => {});
  }

  function popMenu() {
    const m = deps.menu;
    const w = m.labels();
    Menu.buildFromTemplate([
      { label: w.reload, click: m.reload },
      { label: w.fullscreen, click: m.fullscreen },
      { type: 'separator' },
      { label: w.checkUpdates, click: m.checkUpdates },
      { type: 'separator' },
      { label: w.quit, click: m.quit },
    ]).popup({ window: win, x: isMac ? 80 : 12, y: BAR_HEIGHT });
  }

  function act(what) {
    if (!alive()) return;
    const h = page.navigationHistory;
    // only babi.chat itself hears the page's buttons (not the offline page, not a sign-in page on the way)
    const onApp = deps.isAppUrl(page.getURL());
    const tell = (word) => page.executeJavaScript(`window.dispatchEvent(new CustomEvent('${PAGE_EVENT}', { detail: { do: '${word}' } }))`).catch(() => {});
    if (what === 'menu') popMenu();
    else if (what === 'apps') {
      // the corner button opens and closes Babi's apps list (O 28.12); away from babi.chat it is the app's menu
      if (onApp) tell('apps');
      else popMenu();
    } else if (what === 'sidebar') {
      if (onApp) tell('sidebar');
    } else if (what === 'back') {
      if (h && h.canGoBack()) h.goBack();
    } else if (what === 'forward') {
      if (h && h.canGoForward()) h.goForward();
    } else if (what === 'minimize') win.minimize();
    else if (what === 'maximize') {
      if (deps.isFullscreen()) deps.setFullscreen(false);
      else if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    } else if (what === 'close') win.close();
  }

  view.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    const what = barAction(url, file);
    if (what) act(what);
  });
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('did-finish-load', sync);

  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore']) win.on(ev, sync);
  page.on('did-navigate', sync);
  page.on('did-navigate-in-page', sync);
  page.on('did-start-navigation', (d) => {
    if (d && d.isMainFrame && !d.isSameDocument) pageColor = null;
  });
  page.on('did-change-theme-color', (event, color) => {
    pageColor = color;
    sync();
  });
  // a video (or anything) the page puts in full screen covers the whole window, the bar too
  page.on('enter-html-full-screen', () => {
    htmlFull = true;
    deps.relayout();
  });
  page.on('leave-html-full-screen', () => {
    htmlFull = false;
    deps.relayout();
  });
  const onTheme = () => sync();
  nativeTheme.on('updated', onTheme);
  win.on('closed', () => nativeTheme.removeListener('updated', onTheme));

  return {
    view,
    sync,
    // over the top of the page, the window's width; hidden while the page shows something in full screen
    layout(width) {
      if (!alive()) return;
      view.setVisible(!htmlFull);
      view.setBounds({ x: 0, y: 0, width, height: BAR_HEIGHT });
    },
  };
}

module.exports = { createBabiBar, barAction, nightOf, barLabels, windowOptions, BAR_HEIGHT, ACTIONS, UA_TOKEN, PAGE_EVENT, COLORS };
