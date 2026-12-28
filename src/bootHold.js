// Babi 0.1.9 (O 28.12, card "keep the B"): a normal window's start screen stays on the screen until the product's page
// has really drawn itself, as Z's own boot screen does. Before, the start screen (boot-babi.html) was loaded into the
// page itself and replaced the moment the page began to load babi.chat: about 5 seconds of an empty window between the
// B and the chat (O's recording 28.12).
//
// Now the start screen is a view of its own over the page (under the window's bar), and the page loads underneath it.
// The view goes (a short fade) when the first of these happens:
//   - the page says it is Babi's and drawn: its bar colour, exactly one of the bar contract's colours (babiBar.js
//     barNightOf; babi.chat sets it from BabiFrame once the chat is on the screen). Electron reports the colour only
//     when it changes, and babi.chat's index may already carry the same one, so the mark the same call sets on the
//     root (data-bc-appbar="dark"|"light", z appBar.js paintAppBar) is also looked at every READY_STEP_MS after
//     the load, in an isolated world (the page's own scripts and globals are never touched);
//   - the page finished loading one of the app's own local pages (the update screen, the offline page): those
//     start in the start screen's look themselves;
//   - the page failed to load, or its process ended;
//   - AFTER_LOAD_MS after the page finished loading anything else (a page with no bar colour, or a very slow one), or
//     MAX_MS in all. (Measured 28.12 on a slow machine: the bar colour came 6 s after the load ended.)
// Nothing else from the page is read: the colour Electron reports, the address it loaded and that one attribute.
const AFTER_LOAD_MS = 12000;
const READY_STEP_MS = 200;
const READY_WORLD = 1291; // an isolated world of its own for the one read
const READY_CODE = "(document.documentElement.getAttribute('data-bc-appbar')||'')";
const MAX_MS = 20000;
const FADE_MS = 280;

function createBootHold({ WebContentsView, win, page, below, file, hash, ground, webPreferences, isReadyColor, timers = { setTimeout, clearTimeout }, log = () => {} }) {
  const view = new WebContentsView({ webPreferences });
  // the start screen's own ground until its page draws, so not one frame is white
  view.setBackgroundColor(ground);
  let state = 'shown'; // shown → fading → gone
  let afterLoad = null;
  let poll = null;
  const fit = () => {
    if (state === 'gone' || win.isDestroyed()) return;
    const b = win.getContentBounds();
    view.setBounds({ x: 0, y: 0, width: b.width, height: b.height });
  };
  const listeners = [];
  const on = (emitter, ev, fn) => {
    emitter.on(ev, fn);
    listeners.push(() => emitter.removeListener(ev, fn));
  };
  const remove = () => {
    if (state === 'gone') return;
    state = 'gone';
    timers.clearTimeout(afterLoad);
    timers.clearTimeout(poll);
    timers.clearTimeout(maxTimer);
    // a click on the start screen gave it the keyboard: back to the page before it goes (as main.js keyboardBackToZ)
    try {
      if (!view.webContents.isDestroyed() && view.webContents.isFocused() && !page.isDestroyed()) page.focus();
    } catch {
      /* closing */
    }
    for (const off of listeners.splice(0)) {
      try {
        off();
      } catch {
        /* the window is closing */
      }
    }
    try {
      if (!win.isDestroyed()) win.contentView.removeChildView(view);
    } catch {
      /* already gone with the window */
    }
    try {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    } catch {
      /* closed with the window */
    }
  };
  // a short fade: the page shows through as the start screen goes (the view turns see-through, its page fades)
  const drop = (why) => {
    if (state !== 'shown') return;
    state = 'fading';
    log('start screen goes:', why);
    try {
      view.setBackgroundColor('#00000000');
      view.webContents.insertCSS(`html,body{background:transparent!important}#day{transition:opacity ${FADE_MS}ms ease-out;opacity:0!important}`).catch(() => {});
    } catch {
      /* the view is closing: removed below */
    }
    timers.setTimeout(remove, FADE_MS + 40);
  };
  const maxTimer = timers.setTimeout(() => drop('max'), MAX_MS);
  // the root's mark (see above): one short read, again every READY_STEP_MS while the start screen is up
  const look = () => {
    if (state !== 'shown') return;
    let p;
    try {
      p = page.executeJavaScriptInIsolatedWorld(READY_WORLD, [{ code: READY_CODE }]);
    } catch {
      p = Promise.resolve('');
    }
    Promise.resolve(p)
      .catch(() => '')
      .then((v) => {
        if (state !== 'shown') return;
        if (v === 'dark' || v === 'light') return drop('page drawn (mark)');
        poll = timers.setTimeout(look, READY_STEP_MS);
      });
  };

  on(page, 'did-change-theme-color', (event, color) => {
    if (isReadyColor(color)) drop('page drawn');
  });
  on(page, 'did-finish-load', () => {
    let url = '';
    try {
      url = page.getURL();
    } catch {
      /* closing */
    }
    if (/^file:/i.test(url)) return drop('own page');
    timers.clearTimeout(afterLoad);
    afterLoad = timers.setTimeout(() => drop('after load'), AFTER_LOAD_MS);
    timers.clearTimeout(poll);
    look();
  });
  on(page, 'did-fail-load', (event, code, desc, url, isMainFrame) => {
    // -3 (ERR_ABORTED): a load replaced by the next one (a redirect, a sign-in hop), as main.js treats it: not a failure
    if (code === -3) return;
    if (isMainFrame !== false) drop('load failed');
  });
  on(page, 'render-process-gone', () => drop('page gone'));
  on(win, 'resize', fit);
  win.once('closed', remove);

  // over the window's own page (a BrowserWindow's page is a view of its content too), under the window's bar: just
  // below `below` when it is there, else on top
  const kids = win.contentView.children || [];
  const at = below ? kids.indexOf(below) : -1;
  if (at >= 0) win.contentView.addChildView(view, at);
  else win.contentView.addChildView(view);
  fit();
  view.webContents.loadFile(file, hash ? { hash } : {}).catch((e) => log('start screen did not load', e && e.message));

  return {
    view,
    drop,
    active: () => state === 'shown',
  };
}

module.exports = { createBootHold, AFTER_LOAD_MS, MAX_MS, FADE_MS, READY_STEP_MS, READY_CODE };
