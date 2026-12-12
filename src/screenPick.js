'use strict';

// Screen sharing in the installed Z (Zugether, calls, Zsnip; O 12.12).
// In a browser, getDisplayMedia shows the browser's own picker. Electron has none: without a display-media handler
// every request fails at once ("NotSupportedError"), so sharing did not work at all in the installed Z.
// This is that handler. Only Z's own page (Z's address, the top of its window, never a frame inside it) may ask.
// The person picks a whole screen or one window in Z's picker (screenpick.html, five languages); "Cancel" or closing
// the picker refuses. One picker at a time: a second request while one is open is refused, not queued.
// On macOS 15 and later the system's own picker is used instead (useSystemPicker), and this handler is not called.
// Sound is never shared: only the picture (Zugether and Zsnip ask for video only).

const THUMB = { width: 320, height: 180 };
const MAX_SOURCES = 40;

function isTopFrame(frame) {
  try {
    return !!frame && !frame.parent;
  } catch {
    return false; // the frame is gone
  }
}

// The list the picker shows: screens first, then windows. Plain data only (no ids leave the main process).
function pickList(sources) {
  const screens = [];
  const windows = [];
  for (const s of sources || []) {
    if (!s || typeof s.id !== 'string') continue;
    (s.id.startsWith('screen:') ? screens : windows).push(s);
  }
  return [...screens, ...windows].slice(0, MAX_SOURCES);
}

function thumbOf(s) {
  try {
    if (!s.thumbnail || s.thumbnail.isEmpty()) return '';
    return 'data:image/jpeg;base64,' + s.thumbnail.toJPEG(70).toString('base64');
  } catch {
    return '';
  }
}

// Screens and windows are read one kind at a time: a single call for both came back empty now and then (Linux, X11),
// and a failed window list must not hide the screens.
async function sourcesOf(desktopCapturer, type) {
  try {
    const list = await desktopCapturer.getSources({ types: [type], thumbnailSize: THUMB, fetchWindowIcons: false });
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// The picker's choice from its own page (?do=share&i=<index> or ?do=cancel). Anything else: null.
function pickAction(query, count) {
  const p = new URLSearchParams(query || '');
  const what = p.get('do');
  if (what === 'cancel') return { what };
  if (what === 'share') {
    const raw = p.get('i') || '';
    const i = /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
    return i >= 0 && i < count ? { what, i } : null;
  }
  return null;
}

// desktopCapturer: Electron's. openPicker(items, request) -> Promise<index | null>: shows Z's picker for that request.
// isAppUrl: Z's own address (config.js).
function createScreenPick({ desktopCapturer, openPicker, isAppUrl }) {
  let busy = false;

  return async function handle(request, callback) {
    let answered = false;
    const answer = (streams) => {
      if (answered) return;
      answered = true;
      try {
        callback(streams);
      } catch {
        // the page or its frame is gone: nothing to answer
      }
    };
    const frame = request && request.frame;
    const origin = (request && request.securityOrigin) || (frame && frame.url) || '';
    if (busy || !isAppUrl(origin) || !isTopFrame(frame) || !isAppUrl(frame.url)) return answer(null);
    busy = true;
    try {
      const sources = pickList([...(await sourcesOf(desktopCapturer, 'screen')), ...(await sourcesOf(desktopCapturer, 'window'))]);
      if (!sources.length) {
        await openPicker([], request);
        return answer(null);
      }
      let screenNo = 0;
      const items = sources.map((s) => {
        const screen = s.id.startsWith('screen:');
        return { kind: screen ? 'screen' : 'window', n: screen ? ++screenNo : 0, name: screen ? '' : String(s.name || '').slice(0, 120), thumb: thumbOf(s) };
      });
      const i = await openPicker(items, request);
      if (!Number.isInteger(i) || i < 0 || i >= sources.length) return answer(null);
      // the page may have left while the picker was open
      if (!isTopFrame(frame) || !isAppUrl(frame.url)) return answer(null);
      return answer({ video: sources[i] });
    } catch {
      return answer(null);
    } finally {
      busy = false;
    }
  };
}

module.exports = { createScreenPick, pickList, pickAction, isTopFrame, THUMB, MAX_SOURCES };
