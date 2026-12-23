// "Z was updated successfully" (O 29.11, sketch approved 1:1: https://claude.ai/artifact/Gn5P7YpKxadXMVRY1Ba91H,
// board "Update installed"). Once, on the first start of a newer version than the one that ran before, a card in the
// middle of Z's main display says the update went well, with what is new and the fixes and security work of this
// version. It has one button, "Continue", and nothing opens it again.
// This file only decides; main.js shows it (updated.html), and only while Z is open: the lock is always on top.
const fs = require('node:fs');
const path = require('node:path');

const { product } = require('./product');

// Z's notes are in notes/, another product's in its own folder (notes/babi, Babi desktop L3).
const NOTES_DIR = path.join(__dirname, '..', ...product.notesDir.split('/'));
const NAME = product.name;

function parts(v) {
  const m = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/.exec(String(v || ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// a is a later version than b (plain x.y.z; anything else is never later)
function isNewer(a, b) {
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// Whether this start is the first one after an update.
//   prev: the version that ran last (prefs.lastRun), had: a preferences file was already there before this start.
// A first install has no file: nothing to say. Z 0.4.9 and older wrote the file but no version, so a file without
// one means Z was there before this version: an update (the first release with this card says it too).
function justUpdated({ prev, cur, had }) {
  if (!parts(cur)) return false;
  if (typeof prev === 'string' && prev) return isNewer(cur, prev);
  return had === true;
}

// The lines of this version, from notes/<version>.json packed in the app (no network): what is new, and the fixes and
// security work, in the person's language (English when a language is missing). Plain short lines, at most 8 each.
function updatedNotes(v, lang, dir = NOTES_DIR) {
  const out = { n: [], f: [] };
  if (!parts(v)) return out;
  let all = null;
  try {
    all = JSON.parse(fs.readFileSync(path.join(dir, `${v}.json`), 'utf8'));
  } catch {
    return out;
  }
  const clean = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((x) => typeof x === 'string')
      .map((x) => x.replace(/[\u0000-\u001f\u007f`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140))
      .filter(Boolean)
      .slice(0, 8);
  const pick = (o) => (o && typeof o === 'object' ? (Array.isArray(o[lang]) ? o[lang] : o.en) : null);
  out.n = clean(pick(all));
  out.f = clean(pick(all && all.fixes));
  return out;
}

// "Z - DNA · 0.4.10": the release name, then the number (as on the download page and the update notice).
function updatedName(releaseName, v) {
  const n = String(releaseName || '')
    .normalize('NFC')
    .replace(/[^\p{L}0-9 \-.]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30)
    .trim();
  return n ? `${NAME} - ${n} · ${v}` : `${NAME} · ${v}`;
}

module.exports = { isNewer, justUpdated, updatedNotes, updatedName, NOTES_DIR };
