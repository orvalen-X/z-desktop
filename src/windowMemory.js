'use strict';

// A normal window remembers where it was (Babi desktop L2, O 22.12: "like any app window of the system").
// What is kept, in the product's preferences file: the window's size and place when not maximized (in the system's
// device-independent pixels), whether it was maximized, and the display it was on. Nothing else.
//
// Opening again:
// - its display is still connected and the window is still reachable there (its top strip, where the title bar is,
//   lies inside that display's work area): the same size and place;
// - its display is still there but the window is not reachable on it (the display's resolution or layout changed):
//   the same size, centred on that display;
// - its display is gone (unplugged): the same size, centred on the primary display;
// - nothing kept yet, or something unreadable: the default size, centred on the primary display.
// A size is never larger than the work area it opens in, and never smaller than the window's minimum.
// Pure functions: main.js passes the displays in (screen.getAllDisplays / getPrimaryDisplay).

const MAX_SIDE = 100000;
// how much of the window's top strip must lie on the display for the window to count as reachable there
const GRIP_W = 120;
const GRIP_H = 24;

const isInt = (v) => Number.isInteger(v) && Math.abs(v) <= MAX_SIDE;

/** The kept record, or null when it is missing or not exactly of its shape. */
function readKept(v) {
  if (!v || typeof v !== 'object') return null;
  const { x, y, width, height, max, display } = v;
  if (![x, y, width, height].every(isInt) || width <= 0 || height <= 0) return null;
  if (typeof max !== 'boolean') return null;
  if (display !== null && (typeof display !== 'string' || !/^-?[0-9]{1,20}$/.test(display))) return null;
  return { x, y, width, height, max, display };
}

function area(d) {
  const a = d && (d.workArea || d.bounds);
  return a && [a.x, a.y, a.width, a.height].every(Number.isFinite) && a.width > 0 && a.height > 0 ? a : null;
}

function fit(size, min, room) {
  return Math.max(Math.min(size, room), Math.min(min, room));
}

function centred(width, height, a, min) {
  const w = fit(width, min.width, a.width);
  const h = fit(height, min.height, a.height);
  return { x: Math.round(a.x + (a.width - w) / 2), y: Math.round(a.y + (a.height - h) / 2), width: w, height: h };
}

function reachable(b, a) {
  const left = Math.max(b.x, a.x);
  const right = Math.min(b.x + b.width, a.x + a.width);
  const top = Math.max(b.y, a.y);
  const bottom = Math.min(b.y + GRIP_H, a.y + a.height);
  return right - left >= Math.min(GRIP_W, b.width) && bottom - top >= GRIP_H && b.y >= a.y;
}

/**
 * Where the window opens.
 * @param {*} kept the record from the preferences file (anything)
 * @param {{ displays: Array<{id:number|string, workArea:object}>, primary: object, size: {width:number,height:number}, min: {width:number,height:number} }} o
 * @returns {{ bounds: {x:number,y:number,width:number,height:number}, max: boolean, why: 'kept'|'centred'|'primary'|'default' }}
 */
function placeWindow(kept, { displays, primary, size, min }) {
  const pa = area(primary) || { x: 0, y: 0, width: size.width, height: size.height };
  const k = readKept(kept);
  if (!k) return { bounds: centred(size.width, size.height, pa, min), max: false, why: 'default' };
  const d = k.display === null ? null : (displays || []).find((x) => x && String(x.id) === k.display);
  const a = area(d);
  if (!a) return { bounds: centred(k.width, k.height, pa, min), max: k.max, why: 'primary' };
  const w = fit(k.width, min.width, a.width);
  const h = fit(k.height, min.height, a.height);
  const b = { x: k.x, y: k.y, width: w, height: h };
  if (reachable(b, a)) {
    // still reachable, but a corner may hang off the work area after a size change: pulled back inside
    b.x = Math.min(Math.max(b.x, a.x - w + GRIP_W), a.x + a.width - GRIP_W);
    b.y = Math.min(b.y, a.y + a.height - GRIP_H);
    return { bounds: b, max: k.max, why: 'kept' };
  }
  return { bounds: centred(k.width, k.height, a, min), max: k.max, why: 'centred' };
}

/** The record to keep for a window now: its normal (not maximized) bounds, maximized or not, and its display. */
function keepOf(normalBounds, maximized, displayId) {
  const b = normalBounds || {};
  const rec = {
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.round(b.width),
    height: Math.round(b.height),
    max: maximized === true,
    display: displayId === null || displayId === undefined ? null : String(displayId),
  };
  return readKept(rec);
}

module.exports = { placeWindow, keepOf, readKept };
