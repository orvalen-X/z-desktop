'use strict';

// Errors of Z's page, kept in a small file on this computer (O 29.11: "Something went wrong on this screen" after
// hiding the Dock once, and the installed app has no console to read the error from).
// - Only what Z's page logs as an error, and when its page process goes away. Nothing else.
// - The file stays on this computer: nothing here sends it anywhere. Someone helping on the computer reads it.
// - Small and bounded: one line each (cut to 4 KB), at most 256 KB, then the older half moves to errors.1.log.
// - A failed write never stops Z.

const MAX_BYTES = 256 * 1024;
const MAX_LINE = 4096;
const FILE = 'errors.log';
const OLD = 'errors.1.log';

function oneLine(s) {
  return String(s == null ? '' : s).replace(/[\r\n]+/g, ' ⏎ ').slice(0, MAX_LINE);
}

function createErrorLog({ fs, path, dir, now = () => new Date(), maxBytes = MAX_BYTES }) {
  const file = path.join(dir, FILE);
  const old = path.join(dir, OLD);
  let ready = false;

  function write(kind, text) {
    try {
      if (!ready) {
        fs.mkdirSync(dir, { recursive: true });
        ready = true;
      }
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
      fs.appendFileSync(file, `${now().toISOString()} ${kind} ${oneLine(text)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  // Electron 45: one details object (level, message, lineNumber, sourceId).
  function consoleMessage(details) {
    if (!details || details.level !== 'error') return false;
    const where = details.sourceId ? ` @${String(details.sourceId).slice(0, 200)}:${Number(details.lineNumber) || 0}` : '';
    return write('error', `${details.message || ''}${where}`);
  }

  function processGone(details) {
    const reason = details && typeof details.reason === 'string' ? details.reason : 'unknown';
    const code = details && Number.isFinite(details.exitCode) ? details.exitCode : '';
    return write('gone', `page process ${reason} ${code}`.trim());
  }

  // A Z page: its errors and its process going away.
  function attach(webContents) {
    if (!webContents) return;
    webContents.on('console-message', (details) => consoleMessage(details));
    webContents.on('render-process-gone', (_event, details) => processGone(details));
  }

  return { attach, consoleMessage, processGone, write, file };
}

module.exports = { createErrorLog, MAX_BYTES, MAX_LINE };
