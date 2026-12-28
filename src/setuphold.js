// O 29.11: Z Setup's update screen stays at least 30 seconds (installer/minshow.go), but Z's installer opens the new Z
// long before that. So the new Z waits, before it makes any window, while Z Setup says its screen is up: the file
// %TEMP%\ZSetup\hold holds Z Setup's process id. Z leaves waiting-<its pid> next to it (Z Setup then knows Z is
// there), and goes on the moment the hold is gone. It never waits for a screen that is not there: no hold, a hold
// left by a Z Setup that ended (or an old one), or more than WAIT_MAX_MS in all, and Z simply goes on.
const path = require('node:path');
const { setupDir } = require('./handover');

const WAIT_MAX_MS = 40000; // the minimum is 30 seconds from the screen's start, and Z starts after the install
const HOLD_STALE_MS = 9 * 60 * 1000; // longer than Z Setup's own hard cap (8 minutes): a hold older is left over
const STEP_MS = 250;

// A process with this id runs (signal 0 only asks; EPERM means it runs as someone else).
function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return !!e && e.code === 'EPERM';
  }
}

async function waitForSetup({ platform, packaged, tempDir, pid, fs, setup = 'ZSetup', alive = processAlive, now = Date.now, sleep, log = () => {} }) {
  if (platform !== 'win32' || !packaged) return 'none';
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let mine = null;
  try {
    const temp = typeof tempDir === 'function' ? tempDir() : tempDir;
    // each product waits for its own Setup's screen (%TEMP%\<Product>Setup, handover.js)
    const dir = setupDir(temp, setup);
    if (!dir) return 'none';
    const hold = path.join(dir, 'hold');
    const holder = () => {
      try {
        const st = fs.statSync(hold);
        if (now() - st.mtimeMs > HOLD_STALE_MS) return 0;
        const n = Number(String(fs.readFileSync(hold, 'utf8')).trim());
        return Number.isInteger(n) && n > 0 && alive(n) ? n : 0;
      } catch {
        return 0; // no hold
      }
    };
    if (!holder()) return 'none';
    mine = path.join(dir, `waiting-${pid}`);
    fs.writeFileSync(mine, '');
    const start = now();
    while (holder() && now() - start < WAIT_MAX_MS) await wait(STEP_MS);
    return 'waited';
  } catch (e) {
    log('install screen wait', e && e.message);
    return 'none';
  } finally {
    if (mine) {
      try {
        fs.rmSync(mine, { force: true });
      } catch {
        /* Z Setup stops looking when its screen ends */
      }
    }
  }
}

// The new Z has drawn its first frame (its boot screen) under Z Setup's screen: booted-<its pid> next to the hold
// tells Z Setup that its screen may go now, with nothing in between (installer/minshow.go zBooted, Closure-old M1).
function tellBooted({ tempDir, pid, fs, setup = 'ZSetup' }) {
  try {
    const temp = typeof tempDir === 'function' ? tempDir() : tempDir;
    const dir = setupDir(temp, setup);
    if (dir) fs.writeFileSync(path.join(dir, `booted-${pid}`), '');
  } catch {
    /* no Z Setup folder: nothing to tell */
  }
}

module.exports = { waitForSetup, tellBooted, processAlive, WAIT_MAX_MS, HOLD_STALE_MS };
