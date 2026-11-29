'use strict';

// Errors of Z's page, kept in a small file on this computer (O 29.11: "Something went wrong on this screen" after
// hiding the Dock once, and the installed app has no console to read the error from).
// - Only what Z's page logs as an error, and when its page process goes away. Nothing else.
// - The file stays on this computer: nothing here sends it anywhere. Someone helping on the computer reads it.
// - Small and bounded: one line each (cut to 4 KB), at most 30 a minute, at most 256 KB, then the file moves to
//   errors.1.log. Sign-in secrets in addresses or text are replaced with [redacted].
// - A failed write never stops Z.

const MAX_BYTES = 256 * 1024;
const MAX_LINE = 4096;
const FILE = 'errors.log';
// at most this many lines a minute; a storm (a render loop) writes one 'N more dropped' line instead (Closure S2)
const MAX_PER_MINUTE = 30;
const MINUTE_MS = 60000;
const OLD = 'errors.1.log';

function oneLine(s) {
  // control characters (terminal escapes, NUL, line/paragraph separators) become spaces (Audit N3)
  return String(s == null ? '' : s)
    .replace(/[\r\n]+/g, ' ⏎ ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .slice(0, MAX_LINE);
}

// Sign-in secrets never go to the file (Closure S1): a session token can sit in an address (?access_token=…) or in
// an error's text (Bearer …).
// a name, then = or : (with optional quotes and spaces), then the value (Audit S3 on r2: "token: …", "x-api-key: …")
const SECRET = /(\b(?:access_token|refresh_token|id_token|token|x-api-key|api[_-]?key|apikey|key|password|secret)["']?\s*[:=]\s*["']?)[^&\s"'#,;}]+/gi;
// a sign-in code only in an address ("status code: 404" stays readable)
const CODE = /([?&]code=)[^&\s"'#]+/gi;
const BEARER = /\b(Bearer|Basic)(\s+|%20)[A-Za-z0-9._~+/=%-]+/g;
// the same names inside JSON ("access_token":"…"), and any JWT standing alone (Closure N1 on r2)
const JSON_SECRET = /("(?:access_token|refresh_token|id_token|token|key|api_key|apikey|password|secret|code)"\s*:\s*")[^"]*"/gi;
const JWT = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g;
function redact(s) {
  return String(s == null ? '' : s)
    .replace(SECRET, '$1[redacted]')
    .replace(CODE, '$1[redacted]')
    .replace(BEARER, '$1$2[redacted]')
    .replace(JSON_SECRET, '$1[redacted]"')
    .replace(JWT, '[redacted]');
}
// a script's address without its query or hash
function bareUrl(u) {
  return String(u || '').split(/[?#]/)[0].slice(0, 200);
}

function createErrorLog({ fs, path, dir, now = () => new Date(), maxBytes = MAX_BYTES, perMinute = MAX_PER_MINUTE }) {
  const file = path.join(dir, FILE);
  const old = path.join(dir, OLD);
  let ready = false;
  let windowStart = -Infinity;
  let inWindow = 0;
  let dropped = 0;

  function append(line) {
    let size = 0;
    try {
      size = fs.statSync(file).size;
    } catch {
      size = 0;
    }
    if (size >= maxBytes) {
      try {
        fs.rmSync(old, { force: true });
      } catch {
        /* nothing to remove */
      }
      fs.renameSync(file, old);
    }
    fs.appendFileSync(file, line);
  }

  // `always`: the page process going away is written even in a storm, with the dropped count before it (Audit S2)
  function write(kind, text, always = false) {
    const at = now();
    const t = at.getTime();
    if (t - windowStart >= MINUTE_MS) {
      windowStart = t;
      inWindow = 0;
    }
    if (inWindow >= perMinute && !always) {
      dropped++;
      return false;
    }
    inWindow++;
    try {
      if (!ready) {
        fs.mkdirSync(dir, { recursive: true });
        ready = true;
      }
      const stamp = at.toISOString();
      if (dropped) {
        append(`${stamp} dropped ${dropped} more in the minute before\n`);
        dropped = 0;
      }
      append(`${stamp} ${kind} ${oneLine(redact(text))}\n`);
      return true;
    } catch {
      return false;
    }
  }

  // Electron 45: one details object (level, message, lineNumber, sourceId).
  function consoleMessage(details) {
    if (!details || details.level !== 'error') return false;
    const where = details.sourceId ? ` @${bareUrl(details.sourceId)}:${Number(details.lineNumber) || 0}` : '';
    return write('error', `${details.message || ''}${where}`);
  }

  function processGone(details) {
    const reason = details && typeof details.reason === 'string' ? details.reason : 'unknown';
    const code = details && Number.isFinite(details.exitCode) ? details.exitCode : '';
    return write('gone', `page process ${reason} ${code}`.trim(), true);
  }

  // A Z page: its errors and its process going away. Only Z's own top frame: app frames and sites opened inside
  // Z (ZeuS) log in the same page, and their errors are not Z's (Audit S2).
  function attach(webContents) {
    if (!webContents) return;
    webContents.on('console-message', (details) => {
      // a frame with a parent is inside Z's page (Closure N on r3: not an object comparison, which may never match)
      if (details && details.frame && details.frame.parent) return;
      consoleMessage(details);
    });
    webContents.on('render-process-gone', (_event, details) => processGone(details));
  }

  return { attach, consoleMessage, processGone, write, file };
}

module.exports = { createErrorLog, redact, MAX_BYTES, MAX_LINE, MAX_PER_MINUTE };
