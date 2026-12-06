'use strict';

const path = require('path');
const { fileURLToPath } = require('url');

// Where a page inside the Z window may go.
// The top of the window (Z itself) stays on Z: anything else is stopped and opens in the person's browser.
// Z's Google sign-in (its start on Z's own address included) is stopped too and handed to onGoogle(url): the sign-in
// runs in the person's browser and comes back to the app (browserSignin.js).
// A frame inside Z (a site shown in ZeuS, an app) navigates and follows server redirects like in any browser:
// it cannot move the window (ZeuS frames have no allow-top-navigation, and a top navigation is a main-frame
// navigation, which this guard still stops), and its own headers decide whether it may show inside Z.
// Before this, a site that redirected inside a ZeuS frame (example.com -> www.example.com) was cut off and
// opened in the browser instead (Electron's will-redirect fires for frames too, will-navigate only for the top).

// The update screen at start (update.html) asks for its two buttons by trying to open itself with ?do=update or
// ?do=later (the page compared as a file path, see isPageFile): that navigation is always stopped, and only that exact page and those two words reach onUpdateAction.

// Is `url` the local page `file`? Compared as paths, not as URL text: Chromium and pathToFileURL can spell the same
// file differently (a Hebrew, Arabic or Russian Windows user name, spaces, %-hex case, drive-letter case). Windows
// paths compare without case.
function isPageFile(url, file, platform = process.platform) {
  if (!file || typeof url !== 'string' || !url.startsWith('file:')) return false;
  let p;
  try {
    p = fileURLToPath(url.split(/[?#]/)[0]);
  } catch {
    return false;
  }
  const a = path.resolve(p);
  const b = path.resolve(file);
  return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function updateAction(url, updateFile, platform) {
  if (!isPageFile(url, updateFile, platform)) return null;
  const query = String(url).split('#')[0].split('?')[1] || '';
  const what = new URLSearchParams(query).get('do');
  return what === 'update' || what === 'later' ? what : '';
}

// The update notice inside a running Z (notice.html, O 29.11) asks the same way: ?do=update, ?do=later, or its height
// ?do=size&h=<px> (60–900). Anything else, or another page: null.
function noticeAction(url, noticeFile, platform) {
  if (!isPageFile(url, noticeFile, platform)) return null;
  const query = String(url).split('#')[0].split('?')[1] || '';
  const p = new URLSearchParams(query);
  const what = p.get('do');
  if (what === 'update' || what === 'later') return { what };
  if (what === 'size') {
    const raw = p.get('h') || '';
    const h = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
    return h >= 60 && h <= 900 ? { what, h } : null;
  }
  return null;
}

// The "Z was updated" card (updated.html) asks only by opening its own page with ?do=ok ("Continue").
function updatedAction(url, updatedFile, platform) {
  if (!isPageFile(url, updatedFile, platform)) return null;
  const query = String(url).split('#')[0].split('?')[1] || '';
  return new URLSearchParams(query).get('do') === 'ok' ? 'ok' : null;
}

function createNavigationGuard({ cfg, offlineUrl, openOutside, onGoogle, updateFile, onUpdateAction }) {
  return function onNavigate(event, url) {
    if (event && event.isMainFrame === false) return;
    const what = updateAction(url, updateFile);
    if (what !== null) {
      event.preventDefault();
      if (what && onUpdateAction) onUpdateAction(what);
      return;
    }
    if (String(url).split('?')[0] === offlineUrl) return;
    if (cfg.isGoogleSignIn(url)) {
      event.preventDefault();
      onGoogle(url);
      return;
    }
    if (cfg.isZidSignIn && cfg.isZidSignIn(url)) {
      event.preventDefault();
      onGoogle(url, 'zid');
      return;
    }
    if (cfg.isInWindowUrl(url)) return;
    event.preventDefault();
    openOutside(url);
  };
}

module.exports = { createNavigationGuard, updateAction, noticeAction, updatedAction, isPageFile };
