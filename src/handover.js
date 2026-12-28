// Layer 3 of the update (O 29.11): the screen of the install, from 10% until the new Z is on the screen.
// Z cannot draw while its own files are replaced, so on Windows it hands the screen over to Z Setup, which Z carries
// (resources/ZSetup.exe, installer/update.go). The copy runs from %TEMP%\ZSetup, so the installer can replace Z's
// folder. Z waits until Z Setup's window says it is up (an empty "ready" file next to the copy), at most a few
// seconds, and then installs exactly as before; if Z Setup is missing, cannot start or does not answer, nothing else
// changes. Only Windows installs this way (the AppImage replaces one file and restarts at once).
// Every product with its own Setup does the same (O 28.12: "exactly the same with Babi"): Babi carries
// resources/BabiSetup.exe and uses %TEMP%\BabiSetup; `setup` names the program and its folder (Z: ZSetup).
const path = require('node:path');

// The program's name, also its folder in %TEMP%: <Product>Setup (ZSetup, BabiSetup), letters only.
const SETUP_RE = /^[A-Za-z]{1,16}Setup$/;
function setupDir(temp, setup = 'ZSetup') {
  if (!temp || !SETUP_RE.test(String(setup))) return null;
  return path.join(temp, setup);
}

const READY_WAIT_MS = 5000;
const READY_STEP_MS = 100;

// The arguments Z Setup accepts in update mode (installer/update.go ParseUpdateArgs), or null when anything is off.
function setupArgs({ version, lang, dark, name, rect, ready }) {
  if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(String(version || ''))) return null;
  if (!['he', 'en', 'es', 'ar', 'ru'].includes(lang)) return null;
  if (typeof name !== 'string' || !name || [...name].length > 60 || !/^[\p{L}\p{Nd} \-.·()]+$/u.test(name)) return null;
  const r = rect && [rect.x, rect.y, rect.width, rect.height].map((n) => Math.round(Number(n)));
  if (!r || r.some((n) => !Number.isFinite(n))) return null;
  if (Math.abs(r[0]) > 40000 || Math.abs(r[1]) > 40000 || r[2] < 320 || r[2] > 20000 || r[3] < 240 || r[3] > 20000) return null;
  return ['--update', '--version', version, '--lang', lang, '--dark', dark ? '1' : '0', '--name', name, '--rect', r.join(','), '--ready', ready];
}

function createHandOver({ platform, packaged, resourcesPath, tempDir, pid, fs, spawn, sleep, setup = 'ZSetup', log = () => {} }) {
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  // true once Z Setup's window is up; false when Z installs as before
  return async function handOver(version, info) {
    if (platform !== 'win32' || !packaged || !resourcesPath) return false;
    try {
      const temp = typeof tempDir === 'function' ? tempDir() : tempDir;
      const dir = setupDir(temp, setup);
      if (!dir) return false;
      const src = path.join(resourcesPath, `${setup}.exe`);
      if (!fs.existsSync(src)) return false;
      fs.mkdirSync(dir, { recursive: true });
      // copies and answers left by earlier updates
      for (const f of fs.readdirSync(dir)) {
        if (new RegExp(`^${setup}-update-\\d+\\.exe$`).test(f) || /^(ready|back|waiting|booted)-\d+$/.test(f)) {
          try {
            fs.rmSync(path.join(dir, f), { force: true });
          } catch {
            /* still running from an earlier update: left for next time */
          }
        }
      }
      const exe = path.join(dir, `${setup}-update-${pid}.exe`);
      const ready = path.join(dir, `ready-${pid}`);
      const args = setupArgs({ ...info, version, ready });
      if (!args) return false;
      fs.copyFileSync(src, exe);
      const child = spawn(exe, args, { detached: true, stdio: 'ignore' });
      if (child && typeof child.on === 'function') child.on('error', (e) => log('Z Setup did not start', e && e.message));
      if (child && typeof child.unref === 'function') child.unref();
      for (let t = 0; t < READY_WAIT_MS; t += READY_STEP_MS) {
        if (fs.existsSync(ready)) return true;
        await wait(READY_STEP_MS);
      }
      log('Z Setup did not say it is up: installing as before');
      return false;
    } catch (e) {
      log('hand-over failed', e && e.message);
      return false;
    }
  };
}

// Z came back on its own (the install did not start, main.js hideForInstall): Z Setup sees this file next to "ready"
// and closes, so its screen never stays over Z (installer/start.go backPath, Audit-2 F1 on #56).
function tellBack({ tempDir, pid, fs, setup = 'ZSetup' }) {
  try {
    const temp = typeof tempDir === 'function' ? tempDir() : tempDir;
    const dir = setupDir(temp, setup);
    if (dir) fs.writeFileSync(path.join(dir, `back-${pid}`), '');
  } catch {
    /* no Z Setup folder: nothing to tell */
  }
}

module.exports = { createHandOver, setupArgs, setupDir, tellBack, READY_WAIT_MS };
