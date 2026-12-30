// Quick checks that run without Electron: syntax, the address rules, permissions, updates and the five languages.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let failed = 0;
const pending = []; // async checks finish before the result is counted
const fail = (name, e) => {
  failed++;
  console.log('FAIL', name, '\n     ', e.message);
};
const test = (name, fn) => {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') pending.push(r.then(() => console.log('ok  ', name), (e) => fail(name, e)));
    else console.log('ok  ', name);
  } catch (e) {
    fail(name, e);
  }
};

for (const f of ['src/main.js', 'src/preload.js', 'src/config.js', 'src/i18n.js', 'src/permissions.js', 'src/updates.js', 'src/autostart.js', 'src/displays.js', 'src/navGuard.js', 'src/surfaces.js', 'src/desks.js', 'src/winKeys.js', 'src/errorLog.js', 'src/setuphold.js', 'src/handover.js', 'src/browserSignin.js', 'src/loopback.js', 'src/screenPick.js', 'src/product.js', 'src/windowMemory.js']) {
  test(`syntax ${f}`, () => execFileSync(process.execPath, ['--check', f]));
}

const cfg = require('../src/config.js');
test('Z loads in the window', () => {
  assert.ok(cfg.isInWindowUrl('https://orvalen.me/'));
  assert.ok(cfg.isInWindowUrl('https://orvalen.me/m/chat?x=1'));
  assert.ok(cfg.isAppUrl('https://orvalen.me/pay'));
});
test('exact host only: no subdomains, no other ports', () => {
  for (const u of ['https://peek.orvalen.me/', 'https://x.orvalen.me/', 'https://orvalen.me:8443/'])
    assert.ok(!cfg.isInWindowUrl(u) && !cfg.isAppUrl(u), u);
});
test('other sites go to the browser', () => {
  for (const u of [
    'https://orvalen-official.com/',
    'https://evil-orvalen.me/',
    'https://orvalen.me.evil.com/',
    'http://orvalen.me/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://example.com/',
  ]) assert.ok(!cfg.isInWindowUrl(u), u);
});
test('Google sign-in is recognised', () => {
  assert.ok(cfg.isGoogleSignIn('https://accounts.google.com/o/oauth2/v2/auth?x'));
  assert.ok(!cfg.isGoogleSignIn('https://google.com.evil.com/'));
  assert.ok(cfg.isGoogleSignIn('https://orvalen.me/api/apps/auth/login?app_id=a&from_url=b'));
  assert.ok(cfg.isGoogleSignIn('https://base44.app/api/apps/auth/login/'));
  for (const u of ['https://orvalen.me/api/apps/auth/microsoft/login', 'https://orvalen.me/login', 'http://orvalen.me/api/apps/auth/login', 'https://evil.example/api/apps/auth/login', 'https://orvalen.me.evil.example/api/apps/auth/login'])
    assert.ok(!cfg.isGoogleSignIn(u), u);
});
test('Z ID email-code sign-in is recognised (O 06.12)', () => {
  const id = '0123456789abcdef01234567';
  assert.ok(cfg.isZidSignIn(`https://orvalen.me/api/apps/${id}/auth/sso/login?app_id=${id}&from_url=x`));
  assert.ok(cfg.isZidSignIn(`https://z-os.base44.app/api/apps/${id}/auth/sso/login/`));
  for (const u of [`http://orvalen.me/api/apps/${id}/auth/sso/login`, `https://orvalen.me:8443/api/apps/${id}/auth/sso/login`, `https://evil.example/api/apps/${id}/auth/sso/login`,
    `https://orvalen.me.evil.example/api/apps/${id}/auth/sso/login`, 'https://orvalen.me/api/apps/auth/login', `https://orvalen.me/api/apps/${id}/auth/sso/callback`, 'https://orvalen.me/api/apps/x/auth/sso/login'])
    assert.ok(!cfg.isZidSignIn(u), u);
  assert.ok(!cfg.isGoogleSignIn(`https://orvalen.me/api/apps/${id}/auth/sso/login`));
});
test('only web and mail links open outside', () => {
  assert.ok(cfg.isExternalSafe('https://wa.me/?text=hi'));
  assert.ok(cfg.isExternalSafe('mailto:a@b.c'));
  for (const u of ['file:///C:/Windows/system32/cmd.exe', 'smb://host/share', 'ms-msdt:/id', 'javascript:1'])
    assert.ok(!cfg.isExternalSafe(u), u);
});

const { createPermissions } = require('../src/permissions.js');
const permTest = async () => {
  const saved = {};
  let asked = 0, answer = true;
  const p = createPermissions({
    store: { get: (o) => saved[o], set: (o, d) => (saved[o] = d), clear: () => Object.keys(saved).forEach((k) => delete saved[k]) },
    ask: async () => (asked++, answer),
  });
  const Z = 'https://orvalen.me/call';
  // other sites never get anything, and are never asked about
  assert.equal(await p.request('https://evil.example/', 'media', { mediaTypes: ['video'] }), false);
  assert.equal(await p.request('https://sub.orvalen.me/', 'geolocation', {}), false);
  assert.equal(asked, 0);
  // first camera request asks once; the answer is remembered
  assert.equal(p.check(Z, 'media', { mediaType: 'video' }), false, 'nothing granted before asking');
  assert.equal(await p.request(Z, 'media', { mediaTypes: ['video'] }), true);
  assert.equal(await p.request(Z, 'media', { mediaTypes: ['video'] }), true);
  assert.equal(asked, 1);
  assert.equal(p.check(Z, 'media', { mediaType: 'video' }), true);
  // microphone is its own question; a "no" is remembered too
  answer = false;
  assert.equal(await p.request(Z, 'media', { mediaTypes: ['audio'] }), false);
  assert.equal(await p.request(Z, 'media', { mediaTypes: ['audio'] }), false);
  assert.equal(asked, 2);
  // two requests at once show one dialog
  answer = true;
  const [a, b] = await Promise.all([p.request(Z, 'geolocation', {}), p.request(Z, 'geolocation', {})]);
  assert.ok(a && b);
  assert.equal(asked, 3);
  // notifications need no dialog; unknown permissions are refused
  assert.equal(await p.request(Z, 'notifications', {}), true);
  assert.equal(await p.request(Z, 'hid', {}), false);
  // an app inside Z (cross-origin frame, O 25.11): camera, microphone and location follow Z's own answer, saved
  // under Z; nothing else, and nothing when the top page is not Z
  const APP = 'https://onlycalls.example.workers.dev/';
  assert.equal(await p.request(APP, 'geolocation', {}, Z), true, 'Z already allowed location');
  assert.equal(p.check(APP, 'geolocation', {}, 'https://orvalen.me'), true);
  assert.equal(await p.request(APP, 'media', { mediaTypes: ['audio'] }, Z), false, 'Z said no to the microphone');
  assert.equal(await p.request(APP, 'notifications', {}, Z), false, 'quiet permissions are for Z itself only');
  assert.equal(p.check(APP, 'notifications', {}, Z), false);
  assert.equal(await p.request(APP, 'geolocation', {}, 'https://evil.example/'), false, 'top page not Z');
  assert.equal(await p.request(APP, 'geolocation', {}), false, 'no top page');
  assert.equal(p.check(APP, 'geolocation', {}, 'https://sub.orvalen.me'), false);
  assert.equal(asked, 3, 'a frame never adds a dialog for what Z already answered');
  assert.equal(saved[APP] || saved['https://onlycalls.example.workers.dev'], undefined, 'nothing saved under the frame');
  assert.equal(await p.request(APP, 'media', { mediaTypes: ['video'] }, Z), true, 'camera: Z said yes above');
  delete saved['https://orvalen.me'].camera;
  assert.equal(await p.request(APP, 'media', { mediaTypes: ['video'] }, Z), false, 'Z has not answered: a frame gets no dialog');
  assert.equal(asked, 3, 'still no dialog from a frame');
  assert.equal(saved['https://orvalen.me'].camera, undefined, 'and adds no answer');
  // reset forgets everything
  p.reset();
  assert.equal(p.check(Z, 'media', { mediaType: 'video' }), false);
  await p.request(Z, 'media', { mediaTypes: ['video'] });
  assert.equal(asked, 4);
};
try {
  await permTest();
  console.log('ok   permissions: asked once per kind and origin, remembered, reset');
} catch (e) {
  failed++;
  console.log('FAIL permissions', '\n     ', e.message);
}

const i18n = require('../src/i18n.js');
const i18nEn = i18n.STRINGS.en;

test('message boxes: Hebrew and Arabic lines read right to left, others untouched', () => {
  assert.equal(i18n.boxText('he', 'Z 0.3.3\nשורה'), '\u202BZ 0.3.3\u202C\n\u202Bשורה\u202C');
  assert.ok(i18n.boxText('ar', 'x').startsWith('\u202B'));
  for (const l of ['en', 'es', 'ru']) assert.equal(i18n.boxText(l, 'Z 0.3.3'), 'Z 0.3.3');
  assert.equal(i18n.boxText('he', ''), '');
  // A web address in a permission question stays whole and left to right inside the Hebrew line.
  assert.equal(i18n.boxText('he', i18n.ltrRun('maps.example.com:8080')), '\u202B\u202Amaps.example.com:8080\u202C\u202C');
  assert.ok(/ltrRun\(new URL\(origin\)\.host\)/.test(require('node:fs').readFileSync(new URL('../src/main.js', import.meta.url), 'utf8')));
  assert.equal(i18n.boxText('he', undefined), undefined);
  const main = require('node:fs').readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const direct = main.match(/dialog\s*\.\s*showMessageBox\(/g) || [];
  assert.equal(direct.length, 2, 'every message box goes through showBox');
});

const upd = require('../src/updates.js');
test('updates: version order', () => {
  assert.ok(upd.isNewer('v0.2.1', '0.2.0'));
  assert.ok(upd.isNewer('1.0.0', '0.9.9'));
  assert.ok(upd.isNewer('0.10.0', '0.9.0'));
  assert.ok(!upd.isNewer('v0.2.0', '0.2.0'));
  assert.ok(!upd.isNewer('0.1.9', '0.2.0'));
  assert.ok(!upd.isNewer('0.3.0-beta', '0.2.0'), 'pre-release ignored');
  assert.ok(!upd.isNewer('garbage', '0.2.0'));
});
test('updates: install on Windows and AppImage, notice on Mac and DEB, nothing in development', () => {
  assert.equal(upd.updateMode({ platform: 'win32', isPackaged: true }), 'install');
  assert.equal(upd.updateMode({ platform: 'linux', isPackaged: true, appImage: true }), 'install');
  assert.equal(upd.updateMode({ platform: 'linux', isPackaged: true, appImage: false }), 'notify');
  assert.equal(upd.updateMode({ platform: 'darwin', isPackaged: true }), 'notify');
  assert.equal(upd.updateMode({ platform: 'win32', isPackaged: false }), 'off');
});
test('updates: every reader and the release run use the one files repo, z-desktop-releases (O 29.11)', () => {
  const pkgJson = require('../package.json');
  assert.deepEqual(pkgJson.build.publish.map((p) => `${p.provider}:${p.owner}/${p.repo}`), ['github:orvalen-X/z-desktop-releases']);
  assert.equal(upd.RELEASES_API, 'https://api.github.com/repos/orvalen-X/z-desktop-releases/releases/latest');
  assert.equal(upd.RELEASES_PAGE, 'https://github.com/orvalen-X/z-desktop-releases/releases/');
  assert.ok(readFileSyncSafe('installer/product.go').includes('Latest:    "https://github.com/orvalen-X/z-desktop-releases/releases/latest"'));
  assert.ok(readFileSyncSafe('installer/setup.go').includes('var releaseLatest = prod.Latest'));
  const wf = readFileSyncSafe('.github/workflows/release.yml');
  assert.ok(wf.includes('FILES_REPO: orvalen-X/z-desktop-releases') && wf.includes("FILES_TOKEN: ${{ inputs.product != 'babi' && secrets.Z_RELEASES_TOKEN || '' }}"));
  // one place, straight to live (O 29.11): every file on a draft first, then published as the latest, in the same step
  assert.ok(/GH_TOKEN="\$FILES_TOKEN" gh release create "\$tag" out\/\* --repo "\$FILES_REPO" --draft --title "\$title" --notes-file notes\.md\n\s+GH_TOKEN="\$FILES_TOKEN" gh release edit "\$tag" --repo "\$FILES_REPO" --draft=false --latest\n/.test(wf), 'files first, then live');
  assert.equal((wf.match(/gh release (create|edit)/g) || []).length, 2, 'nothing else is released');
  assert.ok(!/--repo "\$REPO"|github\.token|contents: write/.test(wf), 'this repo is never written; installs of 0.4.7 and older find 0.4.8 here');
  assert.equal((wf.match(/--title "\$title"/g) || []).length, 1, 'the release carries the release name');
  assert.ok(/rm out\/SHA256SUMS-\*\.txt\n\s+ls -l out\n(\s+#[^\n]*\n)\s+node scripts\/release-preflight\.mjs out "\$version" /.test(wf) && wf.indexOf('release-preflight') < wf.indexOf('gh release create'), 'every file checked before anything is published');
  assert.ok(wf.includes("n ? 'Z - ' + n : 'Z ' + require('./package.json').version") && pkgJson.zReleaseName === 'DNA', 'title "Z - DNA", the site adds the number (O 29.11)');
  assert.ok(wf.includes('clear_draft "$FILES_REPO" "$FILES_TOKEN"') && !wf.includes('clear_draft "$REPO"') && /if \[ "\$state" = "false" \]; then/.test(wf), 'published: refused; draft: removed and made again');
});
test('release: nothing goes live without every installer, update file and checksum (Closure-old S1 on #46)', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { createHash } = require('node:crypto');
  const { preflight } = await import('./release-preflight.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'zrel-'));
  try {
    const put = (f, body) => writeFileSync(join(dir, f), body);
    const files = { 'Z-Web-Setup-0.5.0.exe': 'w', 'z-desktop-0.5.0-x64.nsis.7z': 'a', 'z-desktop-0.5.0-arm64.nsis.7z': 'b', 'Z-Setup.exe': 's', 'Z-DNA-0.5.0.exe': 'd', 'Z-0.5.0-x86_64.AppImage': 'l' };
    for (const [f, b] of Object.entries(files)) put(f, b);
    put('latest.yml', 'version: 0.5.0\nfiles:\n  - url: Z-Web-Setup-0.5.0.exe\npath: Z-Web-Setup-0.5.0.exe\n');
    put('latest-linux.yml', 'version: 0.5.0\nfiles:\n  - url: Z-0.5.0-x86_64.AppImage\npath: Z-0.5.0-x86_64.AppImage\n');
    const sums = () => Object.entries(files).map(([f, b]) => `${createHash('sha256').update(b).digest('hex')}  ${f}`).join('\n') + '\n';
    put('SHA256SUMS.txt', sums());
    assert.deepEqual(preflight(dir, '0.5.0', 'DNA'), []);
    assert.ok(preflight(dir, '0.5.1', 'DNA').some((p) => /latest\.yml is for 0\.5\.0/.test(p)), 'another version');
    assert.ok(preflight(dir, '0.5.0', 'Helix').some((p) => /Z-Helix-0\.5\.0\.exe/.test(p)), 'the named installer');
    rmSync(join(dir, 'Z-Setup.exe'));
    assert.ok(preflight(dir, '0.5.0', 'DNA').some((p) => /Z-Setup\.exe is missing/.test(p)));
    put('Z-Setup.exe', 's');
    put('latest.yml', 'version: 0.5.0\npath: Z-Web-Setup-0.5.9.exe\n');
    assert.ok(preflight(dir, '0.5.0', 'DNA').some((p) => /names Z-Web-Setup-0\.5\.9\.exe/.test(p)), 'every file the update names');
    put('latest.yml', 'version: 0.5.0\npath: Z-Web-Setup-0.5.0.exe\n');
    put('Z-Setup.exe', 'changed');
    assert.ok(preflight(dir, '0.5.0', 'DNA').some((p) => /wrong SHA-256 for Z-Setup\.exe/.test(p)));
    rmSync(join(dir, 'latest-linux.yml'));
    assert.ok(preflight(dir, '0.5.0', 'DNA').some((p) => /latest-linux\.yml is missing/.test(p)));
    // as the release step runs it, from a folder whose name has a space and Hebrew letters: it still refuses
    const { execFileSync } = require('node:child_process');
    const { copyFileSync, mkdirSync } = require('node:fs');
    const odd = join(dir, 'תיקייה עם רווח');
    mkdirSync(odd);
    copyFileSync('scripts/release-preflight.mjs', join(odd, 'release-preflight.mjs'));
    assert.throws(() => execFileSync(process.execPath, [join(odd, 'release-preflight.mjs'), dir, '0.5.0', 'DNA'], { stdio: 'pipe' }), 'exit 1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('updates: download link stays on the Releases page', () => {
  const ok = 'https://github.com/orvalen-X/z-desktop-releases/releases/tag/v0.2.1';
  assert.equal(upd.safeReleaseUrl(ok), ok);
  for (const bad of ['https://evil.com/z.dmg', 'https://github.com/orvalen-X/z-desktop/releases/tag/v0.2.1', 'https://github.com/orvalen-X/z-desktop-releases-evil/releases/', 'file:///x', null])
    assert.equal(upd.safeReleaseUrl(bad), upd.RELEASES_PAGE + 'latest', String(bad));
});

// The notice flow (Mac, DEB), with a fake release.
async function noticeFlow() {
  const prefs = {};
  const shown = [];
  const opened = [];
  let release = { tag_name: 'v0.2.1', html_url: 'https://github.com/orvalen-X/z-desktop-releases/releases/tag/v0.2.1' };
  let answer = 1;
  const u = upd.createUpdates({
    app: { isPackaged: true },
    version: '0.2.0',
    platform: 'darwin',
    env: {},
    fetchLatest: async () => release,
    openExternal: (url) => opened.push(url),
    ask: async (type, title) => (shown.push(title), answer),
    prefs,
    savePrefs: () => {},
    strings: () => i18nEn,
    log: () => {},
  });
  assert.equal(u.mode, 'notify');
  await u.checkNow(); // "Later"
  assert.equal(shown.length, 1);
  assert.equal(prefs.updSkipped, '0.2.1');
  answer = 0;
  await u.checkNow(); // a manual check still shows it; "Download"
  assert.equal(opened[0], release.html_url);
  release = { tag_name: 'v0.2.0' };
  await u.checkNow(); // up to date
  assert.equal(shown.at(-1), i18nEn.updLatestTitle);
  release = { tag_name: 'v0.3.0', draft: true };
  shown.length = 0;
  await u.checkNow();
  assert.equal(shown[0], i18nEn.updLatestTitle, 'drafts are never offered');
}
test('five languages, same keys', () => {
  assert.deepEqual(i18n.SUPPORTED.sort(), ['ar', 'en', 'es', 'he', 'ru']);
  const keys = Object.keys(i18n.STRINGS.en).sort();
  for (const l of i18n.SUPPORTED) {
    assert.deepEqual(Object.keys(i18n.STRINGS[l]).sort(), keys, l);
    for (const k of keys) assert.ok(String(i18n.STRINGS[l][k]).trim(), `${l}.${k} empty`);
  }
  assert.equal(i18n.STRINGS.he.dir, 'rtl');
  assert.equal(i18n.STRINGS.ar.dir, 'rtl');
});
test('language choice', () => {
  assert.equal(i18n.pickLang(null, ['he-IL']), 'he');
  assert.equal(i18n.pickLang(null, ['iw']), 'he');
  assert.equal(i18n.pickLang('ru', ['he-IL']), 'ru');
  assert.equal(i18n.pickLang(null, ['fr-FR', 'es-ES']), 'es');
  assert.equal(i18n.pickLang(null, ['ja-JP']), 'en');
});

try {
  await noticeFlow();
  console.log('ok   updates: notice shown once, Download opens the release, drafts ignored');
} catch (e) {
  failed++;
  console.log('FAIL updates notice', '\n     ', e.message);
}

// ---------- start with the computer ----------
const auto = require('../src/autostart.js');
test('installer checkbox arrives as --autostart=on/off, nothing else counts', () => {
  assert.equal(auto.autostartFromArgs(['x', '--autostart=on']), true);
  assert.equal(auto.autostartFromArgs(['--autostart=off']), false);
  assert.equal(auto.autostartFromArgs(['--autostart', '--autostart=yes']), null);
});
test('Linux autostart entry: quoted path per the Desktop Entry spec, starts with --autostart', () => {
  const exec = (p) => auto.linuxEntry(p).split('\n').find((l) => l.startsWith('Exec='));
  assert.equal(exec('/opt/Z/z-desktop'), 'Exec="/opt/Z/z-desktop" --autostart');
  // $ and " get \ inside the quotes, and that \ is doubled by the string escape
  assert.equal(exec('/home/a b/Z $x".AppImage'), 'Exec="/home/a b/Z \\\\$x\\\\".AppImage" --autostart');
  // a literal backslash becomes four; % is never a field code
  assert.equal(exec('/h/a\\b%f'), 'Exec="/h/a\\\\\\\\b%%f" --autostart');
  assert.match(auto.linuxEntry('/opt/Z/z'), /^Type=Application$/m);
});
test('Linux autostart: a path with a line break or other control character is refused, nothing written', () => {
  for (const bad of ['/tmp/x\nExec=evil', '/tmp/x\rY', '/tmp/\tz', '/tmp/\u0000'])
    assert.throws(() => auto.linuxEntry(bad), /unsafe path/);
  const files = {};
  const fakeFs = { existsSync: (f) => f in files, mkdirSync: () => {}, writeFileSync: (f, d) => (files[f] = d), unlinkSync: (f) => delete files[f] };
  const a = auto.createAutostart({ app: { isPackaged: true }, platform: 'linux', env: { APPIMAGE: '/tmp/x\nExec=evil' }, fs: fakeFs, path: require('node:path').posix, homedir: '/home/u', execPath: '/opt/Z/z' });
  assert.deepEqual(a.set(true), { supported: true, enabled: false });
  assert.equal(Object.keys(files).length, 0);
});
test('autostart: never registered while developing, Linux file on and off', () => {
  const files = {};
  const fakeFs = {
    existsSync: (f) => f in files,
    mkdirSync: () => {},
    writeFileSync: (f, d) => (files[f] = d),
    unlinkSync: (f) => delete files[f],
  };
  const path = require('node:path').posix; // Linux paths, also when the checks run on Windows
  const mk = (isPackaged, env = {}) =>
    auto.createAutostart({ app: { isPackaged }, platform: 'linux', env, fs: fakeFs, path, homedir: '/home/u', execPath: '/opt/Z/z-desktop' });
  assert.deepEqual(mk(false).set(true), { supported: false, enabled: false });
  assert.equal(Object.keys(files).length, 0);
  const a = mk(true, { APPIMAGE: '/home/u/Z.AppImage' });
  assert.deepEqual(a.set(true), { supported: true, enabled: true });
  assert.match(files['/home/u/.config/autostart/z-desktop.desktop'], /Exec="\/home\/u\/Z\.AppImage" --autostart/);
  assert.deepEqual(a.set(false), { supported: true, enabled: false });
  assert.equal(Object.keys(files).length, 0);
});
test('autostart: Windows registers with --autostart, Mac without arguments', () => {
  const calls = [];
  const app = { isPackaged: true, setLoginItemSettings: (o) => calls.push(o), getLoginItemSettings: () => ({ openAtLogin: calls.at(-1)?.openAtLogin }) };
  const path = require('node:path');
  auto.createAutostart({ app, platform: 'win32', env: {}, fs: {}, path, homedir: 'C:\\u', execPath: 'C:\\Z\\Z.exe' }).set(true);
  assert.deepEqual(calls[0], { openAtLogin: true, args: ['--autostart'] });
  const r = auto.createAutostart({ app, platform: 'darwin', env: {}, fs: {}, path, homedir: '/Users/u', execPath: '/Applications/Z.app' }).set(false);
  assert.deepEqual(calls[1], { openAtLogin: false });
  assert.deepEqual(r, { supported: true, enabled: false });
});

// ---------- local pages: their one inline script must match the hash in their own CSP ----------
{
  const { readFileSync } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  for (const f of ['src/offline.html', 'src/titlebar.html', 'src/identify.html', 'src/update.html', 'src/notice.html', 'src/updated.html', 'src/screenpick.html', 'src/babibar.html']) {
    test(`${f}: CSP hash matches its script`, () => {
      const html = readFileSync(f, 'utf8');
      const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
      const hash = createHash('sha256').update(script).digest('base64');
      assert.ok(html.includes(`'sha256-${hash}'`), `expected sha256-${hash}`);
      assert.ok(!/<script\s+src=/i.test(html), 'no outside scripts');
    });
  }
}

// ---------- the page API: only these names, and the release name travels with the version ----------
test('preload exposes only the full-screen, autostart, display, extend and update calls', () => {
  const src = readFileSyncSafe('src/preload.js');
  for (const ch of src.match(/'zd:[a-z:]+'/g)) assert.ok(["'zd:fs'", "'zd:fs:get'", "'zd:fs:set'", "'zd:fs:toggle'", "'zd:autostart:get'", "'zd:autostart:set'", "'zd:displays'", "'zd:displays:get'", "'zd:displays:identify'", "'zd:displays:settings'", "'zd:displays:surface'", "'zd:displays:main'", "'zd:desks:set'", "'zd:lock'", "'zd:lock:get'", "'zd:lock:set'", "'zd:lock:request'", "'zd:lock:activity'", "'zd:window:send'", "'zd:window:arrived'", "'zd:window:receive'", "'zd:window:drag'", "'zd:window:drop'", "'zd:window:live'", "'zd:span:get'", "'zd:span:set'", "'zd:span:ready'", "'zd:span:origin'", "'zd:keys:get'", "'zd:keys:set'", "'zd:keys:oslock'", "'zd:update'", "'zd:update:get'", "'zd:update:install'", "'zd:idle:seconds'", "'zd:painted'"].includes(ch), ch);
  // zd:painted is sent by the preload itself, never offered to the page (Z Setup's screen, Closure-old M1 on 0.4.23)
  assert.ok(!/zd:painted'[^\n]*\n?[^\n]*exposeInMainWorld/.test(src) && (src.match(/zd:painted/g) || []).length === 1);
  assert.ok(/api: 12,/.test(src), 'api 12');
  assert.ok(!/require\('(?!electron')/.test(src), 'preload requires only electron');
});
test('span: Z learns where its page really starts from the window and its view, not from window.screenX (api 10)', () => {
  const src = readFileSyncSafe('src/main.js');
  assert.ok(src.includes('const c = win.getContentBounds();') && src.includes('const v = zView.getBounds();'));
  assert.ok(src.includes('const o = { x: Math.round(c.x + v.x), y: Math.round(c.y + v.y) };'));
  assert.ok(/placeBootViews\(box \? span\.bootRects\(\) : \[\]\);\n    sendSpanOrigin\(\);/.test(src), 'sent on every span layout (boot box, then every display)');
  assert.ok(src.includes("ipcMain.handle('zd:span:origin', (e) => (fromMainZ(e) && span && span.active() ? viewOrigin() : null));"), "Z's own window only, span mode only");
  assert.ok(src.includes("  if (spanning) {\n    win.on('move', layout);"));
  // The origin is in DIP; Z reads it as page px, which agree only while Z's page zoom stays 1 (Closure-old C1 on z#612).
  // Nothing in the app changes a page's zoom: no zoom calls, no zoom menu roles, no zoom-changed handler.
  for (const f of require('node:fs').readdirSync('src').filter((n) => n.endsWith('.js'))) {
    const code = readFileSyncSafe(`src/${f}`);
    assert.ok(!/setZoomFactor|setZoomLevel|zoom-changed|role: '(zoomIn|zoomOut|resetZoom)'/.test(code), `${f}: no page zoom`);
  }
});
test('span: the page keeps Z\'s own size through minimize, restore and leaving full screen (O 28.11: a grey Z)', () => {
  const src = readFileSyncSafe('src/main.js');
  // the size comes from the bounds Z gives the window, never from what Windows reports minimized or mid-move
  assert.ok(src.includes('  if (span && span.active() && win.isMinimized()) return;\n  const own = span && span.active() ? span.bounds() : null;\n  const { width, height } = own || win.getContentBounds();'));
  assert.ok(src.includes('function sendSpanOrigin() {\n  if (win.isMinimized()) return;'), 'no origin from a minimized window');
  assert.ok(src.includes("    win.on('restore', fitSpan);"), 'back from the taskbar: placed again');
  // leaving full screen keeps Z in front (Windows dropped it behind the other windows)
  assert.ok(/winKeys\.changed\(\);\n[^\n]*\n[^\n]*\n      if \(!on && win\.isFocused\(\)\) win\.moveTop\(\);/.test(src));
});
test('main checks every Z request comes from Z itself', () => {
  const src = readFileSyncSafe('src/main.js');
  const handlers = src.match(/ipcMain\.handle\('zd:[a-z:]+', \([^)]*\) =>\s*\(?\s*from(Main)?Z\(e\)/g) || [];
  assert.equal(handlers.length, (src.match(/ipcMain\.handle\(/g) || []).length);
  assert.equal(handlers.length, 28);
  // What only Z's own window decides: extend on/off, span mode, the one-time window names, the main display, autostart, the lock.
  for (const ch of ['zd:update:install', 'zd:desks:set', 'zd:displays:surface', 'zd:displays:main', 'zd:autostart:set', 'zd:lock:set', 'zd:span:set', 'zd:span:ready', 'zd:span:origin', 'zd:keys:set']) {
    assert.ok(new RegExp(`ipcMain\\.handle\\('${ch}', \\([^)]*\\) =>\\s*\\(?\\s*fromMainZ\\(e\\)`).test(src), ch);
  }
  // Asking to lock and reporting activity come only from a Z on an extra display, and go only to Z's own window.
  for (const ch of ['zd:lock:request', 'zd:lock:activity']) {
    assert.ok(new RegExp(`ipcMain\\.handle\\('${ch}', \\([^)]*\\) =>\\s*\\(?\\s*fromZ\\(e\\) && !fromMainZ\\(e\\)`).test(src), ch);
  }
  // A new page, a crash or a closed window of Z's own: every display shows the lock again.
  assert.equal((src.match(/lockMirror\.reset\(\)/g) || []).length, 3);
  // The Z on another display must be one of ours, its top frame, on Z's address.
  assert.ok(/desks\.displayOf\(wc\) !== null && !!frame && frame === wc\.mainFrame && cfg\.isAppUrl\(frame\.url\)/.test(src));
});

// ---------- displays (layer 0): read only, numbers only, fixed system-settings targets ----------
{
  const { createDisplays, describe, linuxSettingsTarget } = require('../src/displays.js');
  const listeners = {};
  const D = (id, x, w, h, scale, extra = {}) => ({ id, label: 'Mon ' + id, bounds: { x, y: 0, width: w, height: h }, workArea: { x, y: 0, width: w, height: h - 40 }, scaleFactor: scale, rotation: 0, displayFrequency: 60, internal: false, touchSupport: 'unknown', ...extra });
  let list = [D(1, 0, 1536, 960, 1.25, { internal: true, displayFrequency: 120 }), D(2, -1920, 1920, 1080, 1)];
  const fakeScreen = {
    getAllDisplays: () => list,
    getPrimaryDisplay: () => list[0],
    getDisplayMatching: () => list[1],
    on: (ev, fn) => (listeners[ev] = fn),
  };
  const timers = [];
  const fakeTimers = { setTimeout: (fn) => (timers.push(fn), timers.length), clearTimeout: () => {} };
  const sent = [], opened = [], spawned = [], made = [];
  class FakeWin {
    constructor(o) { this.o = o; this.destroyed = false; made.push(this); this.webContents = { on() {}, setWindowOpenHandler() {} }; }
    setIgnoreMouseEvents(v) { this.ignore = v; }
    once() {}
    loadFile(f, q) { this.file = f; this.query = q.query; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  const mk = (platform, env = {}) => createDisplays({
    screen: fakeScreen, BrowserWindow: FakeWin, platform, env, identifyFile: 'identify.html', webPreferences: { sandbox: true },
    shell: { openExternal: (u) => (opened.push(u), Promise.resolve()) },
    spawn: (cmd, args) => (spawned.push([cmd, ...args]), { on() {}, unref() {} }),
    zWindow: () => ({ isDestroyed: () => false, getBounds: () => ({}) }),
    send: (s) => sent.push(s), timers: fakeTimers,
  });
  test('displays: snapshot describes every display in DIP and pixels', () => {
    const s = mk('win32').snapshot();
    assert.equal(s.displays.length, 2);
    const [a, b] = s.displays;
    assert.deepEqual(a.pixels, { width: 1920, height: 1200 });
    assert.equal(a.primary, true); assert.equal(a.internal, true); assert.equal(a.refreshRate, 120);
    assert.equal(b.hasZ, true); assert.equal(b.id, '2'); assert.equal(b.bounds.x, -1920);
    assert.equal(s.system.canChange, false);
  });
  test('displays: in span mode hasZ marks the main display the app keeps, not the largest overlap (O 29.11)', () => {
    const m = createDisplays({
      screen: fakeScreen, BrowserWindow: FakeWin, platform: 'win32', env: {}, identifyFile: 'identify.html', webPreferences: { sandbox: true },
      shell: { openExternal: () => Promise.resolve() }, spawn: () => ({ on() {}, unref() {} }),
      zWindow: () => ({ isDestroyed: () => false, getBounds: () => ({}) }), zMain: () => '1',
      send: () => {}, timers: fakeTimers,
    });
    const s = m.snapshot();
    assert.deepEqual(s.displays.map((d) => d.hasZ), [true, false]);
    assert.equal(s.system.spanMain, true);
    assert.equal(mk('win32').snapshot().system.spanMain, false, 'outside span mode: as before');
  });
  test('displays: the main display as set rides with the snapshot, also when Z is elsewhere (O 30.11)', () => {
    let chosen = '1';
    const m = createDisplays({
      screen: fakeScreen, BrowserWindow: FakeWin, platform: 'win32', env: {}, identifyFile: 'identify.html', webPreferences: { sandbox: true },
      shell: { openExternal: () => Promise.resolve() }, spawn: () => ({ on() {}, unref() {} }),
      zWindow: () => ({ isDestroyed: () => false, getBounds: () => ({}) }), chosenMain: () => chosen,
      send: () => {}, timers: fakeTimers,
    });
    const s = m.snapshot();
    assert.equal(s.system.mainDisplay, '1');
    assert.deepEqual(s.displays.map((d) => d.hasZ), [false, true], 'hasZ still says where the window is');
    chosen = '9';
    assert.equal(m.snapshot().system.mainDisplay, null, 'not connected: null');
    assert.equal(mk('win32').snapshot().system.mainDisplay, null, 'older wiring: null');
  });
  test('displays: odd values are cleaned', () => {
    const d = describe({ id: 3, label: 'x'.repeat(200), bounds: { x: NaN }, scaleFactor: 0, rotation: 45 }, 1, 2);
    assert.equal(d.label.length, 80); assert.equal(d.scaleFactor, 1); assert.equal(d.rotation, 0); assert.equal(d.bounds.x, 0);
  });
  test('displays: a burst of system events reaches Z once', () => {
    const m = mk('win32'); m.listen();
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) assert.equal(typeof listeners[ev], 'function');
    sent.length = 0; timers.length = 0;
    listeners['display-added'](); listeners['display-metrics-changed'](); listeners['display-metrics-changed']();
    timers[timers.length - 1]();
    assert.equal(sent.length, 1);
  });
  test('displays: identify shows numbers 1..n, click-through, then closes', () => {
    made.length = 0; timers.length = 0;
    const m = mk('win32');
    assert.deepEqual(m.identify(), { shown: 2 });
    assert.deepEqual(made.map((w) => w.query.n), ['1', '2']);
    assert.ok(made.every((w) => w.ignore === true && w.o.focusable === false && w.o.frame === false));
    assert.deepEqual(m.identify(), { shown: 2 }, 'a second press while showing opens nothing new');
    assert.equal(made.length, 2);
    timers[timers.length - 1]();
    assert.ok(made.every((w) => w.destroyed));
  });
  test('displays: system settings open only fixed targets', () => {
    opened.length = 0; spawned.length = 0;
    mk('win32').openSystemSettings(); mk('darwin').openSystemSettings();
    assert.deepEqual(opened, ['ms-settings:display', 'x-apple.systempreferences:com.apple.Displays-Settings.extension']);
    assert.deepEqual(mk('linux', { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }).openSystemSettings(), { opened: true });
    assert.deepEqual(spawned[0], ['gnome-control-center', 'display']);
    assert.deepEqual(mk('linux', { XDG_CURRENT_DESKTOP: 'XFCE' }).openSystemSettings(), { opened: false });
    assert.equal(linuxSettingsTarget({ XDG_CURRENT_DESKTOP: 'KDE' }).cmd, 'systemsettings');
    assert.equal(mk('linux', { XDG_SESSION_TYPE: 'wayland' }).snapshot().system.wayland, true);
  });
  test('identify page shows only a small number', () => {
    const html = readFileSyncSafe('src/identify.html');
    assert.ok(html.includes("default-src 'none'"));
    assert.ok(html.includes('/^[1-9][0-9]?$/'));
    assert.ok(!/<script\s+src=/i.test(html));
  });
}

// ---------- extend (api 3): blank windows only with a fresh one-time name from Z, one per display ----------
{
  const { createSurfaces, NAME_TTL_MS } = require('../src/surfaces.js');
  const D = (id, x) => ({ id, bounds: { x, y: 0, width: 1920, height: 1080 }, workArea: { x, y: 0, width: 1920, height: 1040 } });
  let list = [D(1, 0), D(2, 1920)];
  let t = 1000;
  let n = 0;
  const prefs = { mainDisplay: null };
  let saved = 0;
  const mk = (isMac = false) => createSurfaces({
    screen: { getAllDisplays: () => list },
    randomBytes: (k) => Buffer.alloc(k, ++n),
    now: () => t,
    isMac,
    prefs,
    savePrefs: () => (saved += 1),
  });
  const fakeWin = () => {
    const ev = {};
    const w = {
      destroyed: false, fs: false, simple: false, shown: false, handlers: {}, deny: null,
      isDestroyed: () => w.destroyed, destroy: () => { w.destroyed = true; (ev.closed || (() => {}))(); },
      setFullScreen: (on) => (w.fs = on), setSimpleFullScreen: (on) => (w.simple = on), showInactive: () => (w.shown = true),
      top: false, setAlwaysOnTop: (on) => (w.top = on), b: null, setBounds: (b) => (w.b = b),
      on: (name, fn) => (ev[name] = fn),
      webContents: { on: (name, fn) => (w.handlers[name] = fn), setWindowOpenHandler: (fn) => (w.deny = fn) },
    };
    return w;
  };
  test('extend: a name works once, only fresh, only for a connected display', () => {
    const s = mk();
    assert.equal(s.prepare('9'), null, 'unknown display');
    const { name } = s.prepare('2');
    assert.match(name, /^zsurface-[0-9a-f]{32}$/);
    assert.equal(s.claim('zsurface-' + '0'.repeat(32), {}), null, 'a guessed name');
    assert.equal(s.claim('evil', {}), null);
    const c = s.claim(name, { sandbox: true });
    assert.equal(c.displayId, '2');
    assert.deepEqual([c.options.x, c.options.width, c.options.frame, c.options.skipTaskbar], [1920, 1920, false, true]);
    const w = createSurfaces({ screen: { getAllDisplays: () => list }, randomBytes: (k) => Buffer.alloc(k, 7), isMac: false, isWin: true, prefs, savePrefs: () => {} });
    assert.equal(w.claim(w.prepare('2').name, {}).options.skipTaskbar, false, 'Windows: the taskbar steps aside only for a window it knows');
    assert.deepEqual(c.options.webPreferences, { sandbox: true });
    assert.equal(s.claim(name, {}), null, 'single use');
    const late = s.prepare('2').name;
    t += NAME_TTL_MS + 1;
    assert.equal(s.claim(late, {}), null, 'expired');
  });
  test('extend: the window is locked down, covers its display, and goes with it', () => {
    const s = mk();
    const { name } = s.prepare('2');
    s.claim(name, {});
    assert.equal(s.displayOfOpening(name), '2');
    assert.equal(s.displayOfOpening(name), null, 'once');
    const w = fakeWin();
    s.adopt(w, '2');
    assert.ok(w.shown && w.fs && !w.simple);
    assert.equal(w.deny().action, 'deny');
    let stopped = false;
    w.handlers['will-navigate']({ preventDefault: () => (stopped = true) });
    assert.ok(stopped, 'no navigation');
    assert.equal(s.count(), 1);
    list = [D(1, 0)];
    s.prune();
    assert.ok(w.destroyed);
    assert.equal(s.count(), 0);
    list = [D(1, 0), D(2, 1920)];
    const m = mk(true);
    const w2 = fakeWin();
    m.adopt(w2, '2');
    assert.ok(w2.simple && !w2.fs, 'Mac keeps it on its display without a new Space');
    m.closeAll();
    assert.ok(w2.destroyed);
  });
  test('extend: the main display is remembered and Z starts there', () => {
    const s = mk();
    assert.equal(s.startBounds(), null);
    const ev = {};
    const win = { isDestroyed: () => false, isFullScreen: () => false, isMaximized: () => false, unmaximize() {}, setBounds: (b) => (win.b = b), maximize: () => (win.max = true), once: (k, f) => (ev[k] = f), setFullScreen() {} };
    assert.deepEqual(s.moveMain(win, '9'), { ok: false });
    assert.deepEqual(s.moveMain(win, '2'), { ok: true });
    assert.equal(prefs.mainDisplay, '2');
    assert.equal(saved, 1);
    assert.deepEqual(win.b, { x: 1920, y: 0, width: 1920, height: 1040 });
    assert.deepEqual(s.startBounds(), { x: 1920, y: 0, width: 1920, height: 1040 });
    list = [D(1, 0)];
    assert.equal(s.startBounds(), null, 'unplugged: start where the system puts it');
    list = [D(1, 0), D(2, 1920)];
  });
  test('extend: above the taskbar only while Z has the focus (not on Mac)', () => {
    const s = mk();
    const w = fakeWin();
    s.adopt(w, '2');
    assert.equal(w.top, false);
    const main = { fs: true, top: false, isDestroyed: () => false, isFullScreen: () => main.fs, setAlwaysOnTop: (on) => (main.top = on) };
    s.setActive(true, main);
    assert.ok(w.top && main.top);
    assert.ok(s.owns(w) && !s.owns(main));
    const w3 = fakeWin();
    s.adopt(w3, '1');
    assert.ok(w3.top, 'a window that opens while Z is active goes above too');
    s.setActive(false, main);
    assert.ok(!w.top && !w3.top && !main.top);
    main.fs = false;
    s.setActive(true, main);
    assert.ok(w.top && !main.top, 'a framed Z window keeps the taskbar');
    s.closeAll();
    const m = mk(true);
    const wm = fakeWin();
    m.adopt(wm, '2');
    m.setActive(true, null);
    assert.equal(wm.top, false, 'Mac: never lifted');
    m.closeAll();
  });
  test('extend: the displays follow Z in and out of full screen, together', () => {
    const s = mk();
    const w = fakeWin();
    s.adopt(w, '2');
    assert.ok(w.fs, 'Z opens full screen, so does every display');
    s.setActive(true, null);
    assert.ok(w.top);
    s.followFullScreen(false);
    assert.ok(!w.fs && !w.top, 'out of full screen: the taskbar shows again');
    assert.deepEqual(w.b, { x: 1920, y: 0, width: 1920, height: 1040 }, 'the work area of its display');
    const w3 = fakeWin();
    s.adopt(w3, '1');
    assert.ok(!w3.fs && w3.b.width === 1920, 'a display that joins now is not full screen either');
    s.followFullScreen(true);
    assert.ok(w.fs && w3.fs && w.top && w3.top);
    s.closeAll();
    const src = readFileSyncSafe('src/main.js');
    assert.ok(src.includes('if (surfaces) surfaces.followFullScreen(true);') && src.includes('if (surfaces) surfaces.followFullScreen(false);'));
  });
  test('extend: moving Z to the display it is on does nothing; a move fades and never stays hidden', () => {
    const s0 = createSurfaces({
      screen: { getAllDisplays: () => list, getDisplayMatching: (b) => list.find((d) => d.bounds.x === b.x) },
      randomBytes: (k) => Buffer.alloc(k, 1), isMac: false, prefs, savePrefs: () => {},
      later: (f) => turns.push(f),
    });
    const turns = [];
    const run = () => turns.splice(0).forEach((f) => f());
    const ev = {};
    const win = {
      b: { x: 0, y: 0, width: 1920, height: 1040 }, fs: true, op: [], isDestroyed: () => false, getBounds: () => win.b,
      isFullScreen: () => win.fs, isMaximized: () => false, unmaximize() {}, maximize() {}, setBounds: (b) => (win.b = b),
      setOpacity: (v) => win.op.push(v), once: (k, f) => (ev[k] = f), setFullScreen: (on) => (win.fs = on),
    };
    assert.deepEqual(s0.moveMain(win, '1'), { ok: true });
    assert.deepEqual(win.op, [], 'already there');
    assert.equal(prefs.mainDisplay, '1');
    s0.moveMain(win, '2');
    assert.deepEqual(win.op, [0]);
    assert.ok(s0.moving(), 'main skips its own maximize while moving');
    // Windows sends leave-full-screen before the window leaves full screen: nothing is placed inside the event
    ev['leave-full-screen']();
    assert.equal(win.b.x, 0, 'not inside the event: the system still restores the old bounds after it');
    win.fs = false; // the call that sent the event finishes leaving full screen
    run();
    assert.equal(win.b.x, 1920, 'one turn later: on the chosen display');
    assert.ok(win.fs);
    ev['enter-full-screen']();
    assert.deepEqual(win.op, [0], 'still hidden inside the enter event');
    run();
    assert.deepEqual(win.op, [0, 1]);
    assert.ok(!s0.moving());
    const src = readFileSyncSafe('src/main.js');
    assert.ok(src.includes("if (FULL && !win.isMaximized() && !(surfaces && surfaces.moving())) win.maximize();"));
    assert.ok(src.includes("app.on('browser-window-blur', checkFocus);"));
  });
  test('main display (O 30.11): one answer for the tick and the start; Settings told after every choice', () => {
    const turns = [];
    const run = () => turns.splice(0).forEach((f) => f());
    let told = 0;
    let primary = list[1];
    const p2 = { mainDisplay: null };
    const s1 = createSurfaces({
      screen: { getAllDisplays: () => list, getPrimaryDisplay: () => primary, getDisplayMatching: (b) => list.find((d) => d.bounds.x === b.x) },
      randomBytes: (k) => Buffer.alloc(k, 1), isMac: false, prefs: p2, savePrefs: () => {},
      later: (f) => turns.push(f), onMainMoved: () => (told += 1),
    });
    assert.equal(s1.mainId(), '2', 'nothing chosen: the system main display');
    assert.deepEqual(s1.startBounds(), { x: 1920, y: 0, width: 1920, height: 1040 }, 'and Z opens there');
    const back = {
      b: { x: 0, y: 0, width: 1920, height: 1040 }, isDestroyed: () => false, getBounds: () => back.b, isFullScreen: () => false,
      isMaximized: () => false, unmaximize() {}, maximize() {}, setBounds: (b) => (back.b = b), setOpacity() {}, once() {}, setFullScreen() {},
    };
    s1.moveMain(back, '2', { remember: false });
    assert.equal(back.b.x, 1920, 'the start check puts Z back on its main display');
    assert.equal(p2.mainDisplay, null, 'without saving the system main as a choice (Closure S1 on #67)');
    told = 0;
    const ev = {};
    const win = {
      b: { x: 0, y: 0, width: 1920, height: 1040 }, fs: true, isDestroyed: () => false, getBounds: () => win.b,
      isFullScreen: () => win.fs, isMaximized: () => false, unmaximize() {}, maximize() {}, setBounds: (b) => (win.b = b),
      setOpacity() {}, once: (k, f) => (ev[k] = f), setFullScreen: (on) => (win.fs = on),
    };
    s1.moveMain(win, '1');
    assert.equal(p2.mainDisplay, '1', 'choosing the display Z is on already saves it (dragged there by hand)');
    assert.equal(told, 1, 'and the page hears it');
    assert.equal(s1.mainId(), '1');
    s1.moveMain(win, '2');
    assert.equal(told, 1, 'not before the window arrived');
    ev['leave-full-screen']();
    win.fs = false;
    run();
    ev['enter-full-screen']();
    run();
    assert.equal(told, 2, 'once the move is done');
    list = [D(1, 0)];
    primary = list[0];
    assert.equal(s1.mainId(), '1', 'chosen display unplugged: the system main display');
    list = [D(1, 0), D(2, 1920)];
    const src = readFileSyncSafe('src/main.js');
    assert.ok(src.includes('onMainMoved: () => displays && displays.changed(),'));
    assert.ok(src.includes('else setTimeout(keepMainDisplay, KEEP_MAIN_MS);'));
    assert.ok(src.includes('if (want && here && here !== want) surfaces.moveMain(win, want, { remember: false });'));
    assert.ok(src.includes('chosenMain: () => (span && span.active() ? span.mainId() : surfaces ? surfaces.mainId() : null),'));
  });
  test('extend: main checks the blank window comes from Z view with a claimed name', () => {
    const src = readFileSyncSafe('src/main.js');
    assert.ok(/if \(blank && surfaces && zView && wc === zView\.webContents\) \{\s*const s = surfaces\.claim\(frameName, secureWebPreferences\(false\)\);/.test(src));
    assert.ok(src.includes("if (blank) return { action: 'deny' };"), 'every other blank window is refused');
    assert.ok(src.includes("zView.webContents.on('did-navigate', () => surfaces && surfaces.closeAll());"), 'a new page of Z closes them');
    assert.ok(src.includes("zView.webContents.on('render-process-gone', () => surfaces && surfaces.closeAll());"), 'a crashed Z closes them');
  });
}
// ---------- extend, way A (api 4): a whole Z on every extra display ----------
{
  const { createDesks } = require('../src/desks.js');
  const D = (id, x) => ({ id, bounds: { x, y: 0, width: 1920, height: 1080 }, workArea: { x, y: 0, width: 1920, height: 1040 } });
  const made = [];
  class FakeWin {
    constructor(o) {
      this.o = o; this.ev = {}; this.once_ = {}; this.destroyed = false; this.fs = false; this.simple = false; this.top = false; this.b = null; this.url = '';
      this.wcev = {}; this.reloads = 0;
      this.webContents = { on: (k, f) => (this.wcev[k] = f), reload: () => this.reloads++, setUserAgent: (u) => (this.ua = u), isDestroyed: () => this.destroyed, send() {} };
      made.push(this);
    }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; (this.ev.closed || (() => {}))(); }
    on(k, f) { this.ev[k] = f; }
    once(k, f) { this.once_[k] = f; }
    loadURL(u) { this.url = u; }
    showInactive() { this.shown = true; }
    setFullScreen(on) { this.fs = on; }
    setSimpleFullScreen(on) { this.simple = on; }
    setAlwaysOnTop(on) { this.top = on; }
    setBounds(b) { this.b = b; }
    getBounds() { return this.b || { x: 0, y: 0, width: 0, height: 0 }; }
  }
  const mk = (list, main, opts = {}) => createDesks({
    BrowserWindow: FakeWin, screen: { getAllDisplays: () => list.v }, isMac: false, isWin: false,
    webPreferences: (id) => ({ display: id }), startUrl: 'https://orvalen.me/', userAgent: 'ua', mainDisplayId: () => main.v, ...opts,
  });
  test('desks: off by default; on = a whole Z on every display but the main one', () => {
    made.length = 0;
    const list = { v: [D(1, 0), D(2, 1920), D(3, -1920)] };
    const main = { v: '1' };
    const d = mk(list, main);
    d.sync();
    assert.equal(d.count(), 0, 'off until Z turns it on');
    d.setEnabled(true);
    assert.equal(d.count(), 2);
    assert.deepEqual(made.map((w) => w.o.webPreferences.display).sort(), ['2', '3']);
    assert.ok(made.every((w) => w.url === 'https://orvalen.me/' && w.o.frame === false && w.o.show === false && w.o.skipTaskbar === true));
    made[0].once_['ready-to-show']();
    assert.ok(made[0].shown && made[0].fs, 'shown without focus, full screen like Z');
    assert.equal(d.displayOf(made[0].webContents), String(made[0].o.webPreferences.display));
    assert.equal(d.displayOf({}), null, 'a stranger web contents is not one of ours');
    d.setEnabled(false);
    assert.equal(d.count(), 0);
    assert.ok(made.every((w) => w.destroyed));
  });
  test('desks: follows the displays and the main display; a window the person closed stays closed', () => {
    made.length = 0;
    const list = { v: [D(1, 0), D(2, 1920)] };
    const main = { v: '1' };
    const d = mk(list, main);
    d.setEnabled(true);
    assert.equal(made.length, 1);
    main.v = '2';
    d.sync();
    assert.ok(made[0].destroyed, 'Z moved there: that display needs no extra Z');
    assert.equal(made[1].o.webPreferences.display, '1', 'the display it left gets one');
    made[1].destroy();
    d.sync();
    assert.equal(d.count(), 0, 'closed by the person: stays closed');
    list.v = [D(2, 1920)];
    d.sync();
    list.v = [D(1, 0), D(2, 1920)];
    d.sync();
    assert.equal(d.count(), 1, 'the display came back: a new Z');
    d.closeAll();
  });
  test('desks: a crashed Z loads again (3 times, then its window closes); a failed load tries again, waiting longer each time', () => {
    made.length = 0;
    const list = { v: [D(1, 0), D(2, 1920)] };
    const d = mk(list, { v: '1' });
    d.setEnabled(true);
    const w = made[0];
    for (let i = 0; i < 3; i++) w.wcev['render-process-gone']();
    assert.equal(w.reloads, 3);
    assert.equal(d.count(), 1);
    w.wcev['render-process-gone']();
    assert.ok(w.destroyed, 'the fourth crash closes it');
    assert.equal(d.count(), 0);
    d.sync();
    assert.equal(d.count(), 1, 'not counted as closed by the person: the next sync brings a new one');
    const w2 = made[1];
    const realSetTimeout = globalThis.setTimeout;
    const later = [];
    globalThis.setTimeout = (fn, ms) => later.push([fn, ms]);
    try {
      w2.url = '';
      w2.wcev['did-fail-load']({}, -3, '', '', true);
      w2.wcev['did-fail-load']({}, -105, '', '', false);
      assert.equal(later.length, 0, 'a replaced navigation or a frame inside is not a failure');
      w2.wcev['did-fail-load']({}, -105, '', '', true);
      w2.wcev['did-fail-load']({}, -105, '', '', true);
      assert.equal(later.length, 1, 'one try waits at a time');
      const run = () => later.splice(0).forEach(([fn]) => fn());
      run();
      assert.equal(w2.url, 'https://orvalen.me/');
      const waits = [5000];
      for (let i = 0; i < 6; i++) {
        w2.wcev['did-fail-load']({}, -105, '', '', true);
        waits.push(later[0][1]);
        run();
      }
      assert.deepEqual(waits, [5000, 10000, 20000, 40000, 60000, 60000, 60000], 'longer each time, a minute at most');
      w2.wcev['did-finish-load']();
      w2.wcev['did-fail-load']({}, -105, '', '', true);
      assert.equal(later[0][1], 5000, 'a load that finished starts the count again');
      run();
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    d.closeAll();
  });
  test('desks: full screen together, above the taskbar only while Z has the focus; Windows keeps the taskbar entry', () => {
    made.length = 0;
    const list = { v: [D(1, 0), D(2, 1920)] };
    const d = mk(list, { v: '1' });
    d.setEnabled(true);
    const w = made[0];
    w.once_['ready-to-show']();
    d.setActive(true);
    assert.ok(w.top);
    d.followFullScreen(false);
    assert.ok(!w.fs && !w.top);
    assert.deepEqual(w.b, { x: 1920, y: 0, width: 1920, height: 1040 });
    d.followFullScreen(true);
    assert.ok(w.fs && w.top);
    d.followFullScreen(false);
    list.v = [D(1, 0), { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } }];
    d.sync();
    assert.deepEqual(w.b, { x: 1920, y: 0, width: 2560, height: 1400 }, 'the display changed size: its Z covers it again');
    assert.equal(d.count(), 1, 'the same Z, not a new one');
    d.closeAll();
    made.length = 0;
    const win = mk(list, { v: '1' }, { isWin: true });
    win.setEnabled(true);
    assert.equal(made[0].o.skipTaskbar, false);
    win.closeAll();
  });
}
// ---------- extend, way A, layer 3 (api 5): one lock for every display, opened only on the main display ----------
{
  const { createLockMirror, ACTIVITY_EVERY_MS } = require('../src/lockMirror.js');
  test('lock: starts locked; only "unlocked by a profile" unlocks; anything else is locked', () => {
    const sent = [];
    const m = createLockMirror({ send: (s) => sent.push(s) });
    assert.deepEqual(m.get(), { locked: true, profile: null }, 'not knowing means locked');
    assert.deepEqual(m.set({ locked: false, profile: 'p_1' }), { locked: false, profile: 'p_1' });
    assert.equal(sent.length, 1);
    m.set({ locked: false, profile: 'p_1' });
    assert.equal(sent.length, 1, 'no change, nothing sent');
    for (const bad of [null, 'open', {}, { locked: 0 }, { locked: false }, { locked: false, profile: '' }, { locked: false, profile: 'a b' }, { locked: false, profile: 'x'.repeat(129) }, { locked: false, profile: 7 }]) {
      m.set({ locked: false, profile: 'p_1' });
      assert.deepEqual(m.set(bad), { locked: true, profile: null }, JSON.stringify(bad));
    }
    m.set({ locked: false, profile: 'p_2' });
    m.reset();
    assert.deepEqual(m.get(), { locked: true, profile: null });
    assert.ok(Object.isFrozen(m.get()));
  });
  test('lock: activity from an extra display reaches Z\'s own window at most once every few seconds', () => {
    let t = 1000;
    const m = createLockMirror({ send() {}, now: () => t });
    assert.equal(m.activity(), true);
    t += ACTIVITY_EVERY_MS - 1;
    assert.equal(m.activity(), false);
    t += 1;
    assert.equal(m.activity(), true);
  });
}
// ---------- extend, way A, layer 4 (api 6): a window dragged off one display opens on the display under the cursor ----------
{
  const { createWindowMove, cleanWindow, MAX_PARAMS, ARRIVE_MS, MIN_GAP_MS } = require('../src/windowMove.js');
  const d1 = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  const d2 = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 } };
  const setup = (opts = {}) => {
    const sent = [];
    const wc2 = { send: (ch, v) => sent.push([ch, v]), isDestroyed: () => false };
    let cursor = opts.cursor || { x: 2000, y: 100 };
    let t = 1000;
    const timers = [];
    let n = 0;
    const m = createWindowMove({
      screen: { getCursorScreenPoint: () => cursor, getDisplayNearestPoint: (p) => (p.x >= 1920 ? d2 : d1) },
      isLocked: () => opts.locked === true,
      profileOf: () => (opts.profile === undefined ? 'p1' : opts.profile),
      senderDisplay: (s) => (s === 'main' ? '1' : s === 'desk2' ? '2' : null),
      targetOf: (id) => (id === '2' ? wc2 : null),
      now: () => t,
      setTimer: (fn, ms) => { const h = { fn, ms, on: true }; timers.push(h); return h; },
      clearTimer: (h) => { h.on = false; },
      newToken: () => `tok${++n}`,
    });
    const fire = () => timers.filter((h) => h.on).forEach((h) => { h.on = false; h.fn(); });
    return { m, sent, wc2, move: (c) => (cursor = c), tick: (ms) => (t += ms), fire, timers };
  };
  const spec = { appId: 'zdocs', windowKey: 'zdocs:abc', title: 'Doc', params: { file: 'f1' }, w: 900, h: 600, grabX: 40, grabY: 12 };
  test('move: the window goes to the Z on the display under the cursor, placed where the cursor is, closed here only once it opened there', async () => {
    const { m, sent, wc2, timers } = setup();
    let done = null;
    const p = m.send('main', spec).then((r) => (done = r));
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], 'zd:window:receive');
    assert.deepEqual(sent[0][1], { appId: 'zdocs', windowKey: 'zdocs:abc', title: 'Doc', params: { file: 'f1' }, w: 900, h: 600, grabX: 40, grabY: 12, x: 80, y: 100, token: 'tok1', profile: 'p1' });
    await Promise.resolve();
    assert.equal(done, null, 'sent is not arrived');
    assert.deepEqual(m.arrived('main', { token: 'tok1', ok: true }), { ok: false }, 'only the Z it was sent to answers');
    assert.deepEqual(m.arrived(wc2, { token: 'tok9', ok: true }), { ok: false }, 'an unknown token');
    assert.deepEqual(m.arrived(wc2, { token: 'tok1', ok: true }), { ok: true });
    assert.deepEqual(await p, { ok: true });
    assert.equal(timers[0].on, false, 'the wait ends');
    assert.deepEqual(m.arrived(wc2, { token: 'tok1', ok: true }), { ok: false }, 'only once');
  });
  test('move: a target that refuses or does not answer keeps the window where it was; a late answer is told so', async () => {
    const a = setup();
    const pa = a.m.send('main', spec);
    assert.deepEqual(a.m.arrived(a.wc2, { token: 'tok1', ok: false }), { ok: true });
    assert.deepEqual(await pa, { ok: false }, 'refused');
    const b = setup();
    const pb = b.m.send('main', spec);
    assert.equal(b.timers[0].ms, ARRIVE_MS);
    b.fire();
    assert.deepEqual(await pb, { ok: false }, 'no answer in time');
    assert.deepEqual(b.m.arrived(b.wc2, { token: 'tok1', ok: true }), { ok: false }, 'too late: the target closes what it opened');
    const c = setup();
    c.wc2.send = () => { throw new Error('gone'); };
    assert.deepEqual(await c.m.send('main', spec), { ok: false }, 'the target went away');
  });
  test('move: one move in flight per sender, at most 5 a second', async () => {
    const { m, wc2, tick, sent } = setup();
    const first = m.send('main', spec);
    assert.deepEqual(await m.send('main', spec), { ok: false }, 'while one is in flight');
    m.arrived(wc2, { token: 'tok1', ok: true });
    await first;
    assert.deepEqual(await m.send('main', spec), { ok: false }, 'too soon after the last');
    tick(MIN_GAP_MS);
    m.send('main', spec);
    assert.equal(sent.length, 2);
  });
  test('move: nothing moves while locked, onto the same display, to a display without Z, or from a stranger', async () => {
    assert.deepEqual(await setup({ locked: true }).m.send('main', spec), { ok: false }, 'locked');
    assert.deepEqual(await setup({ profile: null }).m.send('main', spec), { ok: false }, 'no profile unlocked Z');
    const same = setup({ cursor: { x: 100, y: 100 } });
    assert.deepEqual(await same.m.send('main', spec), { ok: false }, 'cursor still on the sender display');
    assert.deepEqual(await setup().m.send('desk2', spec), { ok: false }, 'back onto its own display');
    assert.deepEqual(await setup().m.send('stranger', spec), { ok: false });
    const off = setup({ cursor: { x: 9000, y: 100 } });
    assert.deepEqual(await off.m.send('main', spec), { ok: false }, 'cursor outside every display');
    assert.equal(same.sent.length + off.sent.length, 0);
  });
  test('move: only a clean description crosses', () => {
    for (const bad of [null, 'x', {}, { appId: '../x' }, { appId: 'a'.repeat(65) }, { appId: 'ok', params: 'str' }, { appId: 'ok', params: { big: 'x'.repeat(MAX_PARAMS) } }]) {
      assert.equal(cleanWindow(bad), null, JSON.stringify(bad)?.slice(0, 40));
    }
    const loop = { appId: 'ok', params: {} };
    loop.params.self = loop.params;
    assert.equal(cleanWindow(loop), null, 'params that are not plain JSON');
    const c = cleanWindow({ appId: 'ok', windowKey: '', title: 5, w: 1e9, h: -3, grabX: NaN, extra: 'no', params: { f: () => 1, n: 2 } });
    assert.deepEqual(c, { appId: 'ok', windowKey: null, title: null, params: { n: 2 }, w: null, h: null, grabX: 0, grabY: 0 });
  });
}
// ---------- extend, layer 6 (api 7): a window dragged across displays moves with the hand ----------
{
  const { createWindowLive, FOLLOW_MS, LIVE_MAX_MS, MIN_GAP_MS: LIVE_GAP } = require('../src/windowLive.js');
  const { ARRIVE_MS } = require('../src/windowMove.js');
  const d1 = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  const d2 = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 } };
  const d3 = { id: 3, bounds: { x: -1280, y: 0, width: 1280, height: 1024 } };
  const setup = (opts = {}) => {
    const got = { 2: [], 3: [] };
    const wc2 = { send: (ch, v) => got[2].push([ch, v]), isDestroyed: () => false };
    const wc3 = { send: (ch, v) => got[3].push([ch, v]), isDestroyed: () => false };
    let cursor = opts.cursor || { x: 100, y: 100 };
    let t = 1000;
    let locked = opts.locked === true;
    const timers = [];
    let n = 0;
    const L = createWindowLive({
      screen: { getCursorScreenPoint: () => cursor, getDisplayNearestPoint: (p) => (p.x >= 1920 ? d2 : p.x < 0 ? d3 : d1) },
      isLocked: () => locked,
      profileOf: () => (opts.profile === undefined ? 'p1' : opts.profile),
      senderDisplay: (s) => (s === 'main' ? '1' : null),
      targetOf: (id) => (id === '2' ? wc2 : id === '3' ? wc3 : null),
      now: () => t,
      setTimer: (fn, ms) => { const h = { fn, ms, on: true }; timers.push(h); return h; },
      clearTimer: (h) => { h.on = false; },
      newToken: () => String(++n).padStart(32, 'a'),
    });
    // one follow tick (the newest one still waiting)
    const tick = () => { const h = timers.filter((x) => x.on && x.ms === FOLLOW_MS).pop(); if (h) { h.on = false; h.fn(); } };
    const fireArrive = () => timers.filter((x) => x.on && x.ms === ARRIVE_MS).forEach((h) => { h.on = false; h.fn(); });
    return { L, got, wc2, wc3, move: (c) => (cursor = c), later: (ms) => (t += ms), lock: () => (locked = true), tick, fireArrive, timers };
  };
  const spec = { appId: 'zdocs', windowKey: 'zdocs:abc', title: 'Doc', params: { file: 'f1' }, w: 900, h: 600, grabX: 40, grabY: 12 };
  const kinds = (list) => list.map(([ch, v]) => `${ch === 'zd:window:live' ? '' : ch + ' '}${v.kind}`);
  test('carry: enter when the cursor reaches the other display, follow while it moves there, land and close here only once it is there', async () => {
    const { L, got, wc2, move, tick } = setup();
    const r = L.start('main', spec);
    assert.equal(r.ok, true);
    const token = r.token;
    assert.equal(got[2].length, 0, 'nothing while the cursor is still on its own display');
    move({ x: 1930, y: 200 });
    tick();
    assert.deepEqual(got[2][0], ['zd:window:live', { kind: 'enter', appId: 'zdocs', windowKey: 'zdocs:abc', title: 'Doc', params: { file: 'f1' }, w: 900, h: 600, grabX: 40, grabY: 12, x: 10, y: 200, token, profile: 'p1' }]);
    tick();
    assert.equal(got[2].length, 1, 'no follow when the cursor did not move');
    move({ x: 1990, y: 210 });
    tick();
    assert.deepEqual(got[2][1][1], { kind: 'follow', token, x: 70, y: 210 });
    let done = null;
    const p = L.drop('main', { token, drop: true }).then((v) => (done = v));
    assert.deepEqual(got[2][2][1], { kind: 'land', token, x: 70, y: 210 });
    assert.equal(L.owns(token), true);
    await Promise.resolve();
    assert.equal(done, null, 'let go is not arrived');
    assert.deepEqual(L.arrived('main', { token, ok: true }), { ok: false }, 'only the Z it landed on answers');
    assert.deepEqual(L.arrived(wc2, { token, ok: true }), { ok: true });
    assert.deepEqual(await p, { ok: true });
    assert.deepEqual(L.arrived(wc2, { token, ok: true }), { ok: false }, 'only once');
    tick();
    assert.equal(got[2].length, 3, 'the carry stopped');
  });
  test('carry: back onto its own display or on to a third display, the Z it left closes what it opened', () => {
    const { L, got, move, tick } = setup();
    const { token } = L.start('main', spec);
    move({ x: 2000, y: 10 });
    tick();
    move({ x: 500, y: 10 });
    tick();
    assert.deepEqual(kinds(got[2]), ['enter', 'leave']);
    move({ x: -100, y: 10 });
    tick();
    assert.deepEqual(kinds(got[3]), ['enter']);
    move({ x: 2100, y: 10 });
    tick();
    assert.deepEqual(kinds(got[3]), ['enter', 'leave']);
    assert.deepEqual(kinds(got[2]), ['enter', 'leave', 'enter']);
    assert.ok(got[2].every(([, v]) => v.token === token));
  });
  test('carry: let go on its own display, no answer in time, or a refusal: the window stays here and the other Z closes its copy', async () => {
    const a = setup();
    const ta = a.L.start('main', spec).token;
    a.move({ x: 2000, y: 10 });
    a.tick();
    a.move({ x: 300, y: 10 });
    assert.deepEqual(await a.L.drop('main', { token: ta, drop: true }), { ok: false }, 'let go back home');
    assert.deepEqual(kinds(a.got[2]), ['enter', 'leave']);
    const b = setup();
    const tb = b.L.start('main', spec).token;
    b.move({ x: 2000, y: 10 });
    b.tick();
    const pb = b.L.drop('main', { token: tb, drop: true });
    b.fireArrive();
    assert.deepEqual(await pb, { ok: false }, 'no answer in time');
    assert.deepEqual(kinds(b.got[2]), ['enter', 'land', 'leave']);
    assert.deepEqual(b.L.arrived(b.wc2, { token: tb, ok: true }), { ok: false }, 'too late');
    const c = setup();
    const tc = c.L.start('main', spec).token;
    c.move({ x: 2000, y: 10 });
    c.tick();
    const pc = c.L.drop('main', { token: tc, drop: true });
    c.L.arrived(c.wc2, { token: tc, ok: false });
    assert.deepEqual(await pc, { ok: false }, 'refused');
    const l = setup();
    const tl = l.L.start('main', spec).token;
    l.move({ x: 2000, y: 10 });
    l.tick();
    const pl = l.L.drop('main', { token: tl, drop: true });
    l.lock();
    assert.deepEqual(l.L.arrived(l.wc2, { token: tl, ok: true }), { ok: false }, 'the target is told no: it closes its copy');
    assert.deepEqual(await pl, { ok: false }, 'locked while it landed');
    assert.deepEqual(kinds(l.got[2]), ['enter', 'land', 'leave']);
    const d = setup();
    const td = d.L.start('main', spec).token;
    d.move({ x: 2000, y: 10 });
    d.tick();
    assert.deepEqual(await d.L.drop('main', { token: td, drop: false }), { ok: false }, 'the drag ended without a let go');
    assert.deepEqual(kinds(d.got[2]), ['enter', 'leave']);
    assert.deepEqual(await d.L.drop('main', { token: td, drop: true }), { ok: false }, 'a carry ends once');
  });
  test('carry: locked, no profile, a stranger, a bad description or token, too often, or too long: nothing is carried', async () => {
    assert.equal(setup({ locked: true }).L.start('main', spec).ok, false, 'locked');
    assert.equal(setup({ profile: null }).L.start('main', spec).ok, false, 'no profile');
    assert.equal(setup().L.start('stranger', spec).ok, false, 'not a Z on a display');
    assert.equal(setup().L.start('main', { appId: '../x' }).ok, false, 'bad description');
    const s = setup();
    const t1 = s.L.start('main', spec).token;
    assert.equal(s.L.start('main', spec).ok, false, 'too soon');
    assert.deepEqual(await s.L.drop('main', { token: 'nope', drop: true }), { ok: false }, 'bad token');
    assert.deepEqual(await s.L.drop('other', { token: t1, drop: true }), { ok: false }, 'another Z');
    s.later(LIVE_GAP);
    const t2 = s.L.start('main', spec).token;
    assert.notEqual(t1, t2, 'a new start replaces the old carry');
    assert.deepEqual(await s.L.drop('main', { token: t1, drop: true }), { ok: false });
    s.move({ x: 2000, y: 10 });
    s.tick();
    s.later(LIVE_MAX_MS + 1);
    s.tick();
    assert.deepEqual(kinds(s.got[2]), ['enter', 'leave'], 'a carry that never ends stops by itself');
    const k = setup();
    const tk = k.L.start('main', spec).token;
    k.move({ x: 2000, y: 10 });
    k.tick();
    k.lock();
    k.tick();
    assert.deepEqual(kinds(k.got[2]), ['enter', 'leave'], 'Z locked mid-carry');
    assert.deepEqual(await k.L.drop('main', { token: tk, drop: true }), { ok: false });
  });
  test('carry: main sends the right answers to the right part and checks every request comes from Z', () => {
    const main = readFileSyncSafe('src/main.js');
    assert.ok(/ipcMain\.handle\('zd:window:drag', \(e, spec\) => \(fromZ\(e\) && windowLive \?/.test(main));
    assert.ok(/ipcMain\.handle\('zd:window:drop', \(e, answer\) => \(fromZ\(e\) && windowLive \?/.test(main));
    assert.ok(/windowLive\.owns\(answer\.token\) \? windowLive\.arrived\(e\.sender, answer\) : windowMove\.arrived\(e\.sender, answer\)/.test(main));
  });
}
test('navigation: the top stays on Z, frames inside Z follow their own redirects', () => {
  const { createNavigationGuard } = require('../src/navGuard.js');
  const opened = [];
  let google = 0;
  const guard = createNavigationGuard({ cfg, offlineUrl: 'file:///z/offline.html', openOutside: (u) => opened.push(u), onGoogle: () => google++ });
  const ev = (isMainFrame) => ({ isMainFrame, stopped: false, preventDefault() { this.stopped = true; } });
  const run = (url, main) => { const e = ev(main); guard(e, url); return e.stopped; };
  // a site in a ZeuS frame redirects (example.com -> www.example.com): it stays in its frame
  assert.equal(run('https://www.example.com/home', false), false);
  assert.equal(run('https://accounts.google.com/x', false), false);
  // the top of the window leaving Z is stopped and opens outside; Google's sign-in goes to onGoogle
  assert.equal(run('https://evil.example/', true), true);
  assert.equal(run('https://accounts.google.com/o/oauth2/auth', true), true);
  // the sign-in's start on Z's own address is stopped too (it would end at Google inside the window)
  assert.equal(run('https://orvalen.me/api/apps/auth/login?app_id=x&from_url=y', true), true);
  // and on base44.app (before: opened in the browser, and the sign-in ended in the browser's Z, O 05.12)
  assert.equal(run('https://base44.app/api/apps/auth/login?app_id=x', true), true);
  // no isMainFrame (unknown) counts as the top
  assert.equal(run('https://evil.example/2', undefined), true);
  // Z itself and the offline page stay
  assert.equal(run(cfg.START_URL, true), false);
  assert.equal(run('file:///z/offline.html?r=1', true), false);
  assert.deepEqual(opened, ['https://evil.example/', 'https://evil.example/2']);
  assert.equal(google, 3);
  // Z ID: the SSO start on Z's own address is stopped and handed on with 'zid' (it would end in the browser's Z)
  const vias = [];
  const g2 = createNavigationGuard({ cfg, offlineUrl: 'file:///z/offline.html', openOutside: (u) => opened.push(u), onGoogle: (_u, via) => vias.push(via) });
  const e2 = ev(true);
  g2(e2, 'https://orvalen.me/api/apps/0123456789abcdef01234567/auth/sso/login?app_id=x');
  assert.equal(e2.stopped, true);
  assert.deepEqual(vias, ['zid']);
  const main = readFileSyncSafe('src/main.js');
  assert.ok(main.indexOf('cfg.isZidSignIn(url)') < main.indexOf('if (cfg.isAppUrl(url)) {'));
  assert.ok(/zidSignin: true/.test(readFileSyncSafe('src/preload.js')));
  assert.ok(/wc\.on\('will-navigate', onNavigate\)/.test(main) && /wc\.on\('will-redirect', onNavigate\)/.test(main));
  assert.ok(/createNavigationGuard\(/.test(main));
});

test('sign-in unify L2b (0.4.31): a Z ID address outside a chain goes to Z\'s own window, never to the browser', () => {
  const { createNavigationGuard } = require('../src/navGuard.js');
  const id = '0123456789abcdef01234567';
  const START = `https://orvalen.me/api/apps/${id}/auth/sso/login?app_id=${id}&from_url=x`;
  const AUTH = 'https://id.orvalen.me/authorize?client_id=z-base44-sso&state=s';
  let t = 1000;
  const opened = [], strays = [], vias = [];
  const ev = () => ({ isMainFrame: true, stopped: false, preventDefault() { this.stopped = true; } });
  const mk = (inWin) => createNavigationGuard({ cfg, offlineUrl: 'file:///z/offline.html', openOutside: (u) => opened.push(u), onGoogle: (_u, via) => vias.push(via), onZidStray: (u) => strays.push(u), zidInWindow: inWin, now: () => t });
  const run = (g, url) => { const e = ev(); g(e, url); return e.stopped; };
  // another Z window: the start is stopped and handed on with 'zid' (main.js sends it to Z's own window)
  const other = mk(() => false);
  assert.equal(run(other, START), true);
  assert.equal(vias.at(-1), 'zid');
  // the Worker's address there (no chain): dropped, Z's window in front, nothing opens in the browser
  assert.equal(run(other, AUTH), true);
  assert.deepEqual(strays, [AUTH]);
  assert.equal(opened.length, 0);
  // Z's own view after the chain ran out: the same
  const g = mk(() => true);
  run(g, START); t += 15 * 60 * 1000 + 1;
  assert.equal(run(g, AUTH), true);
  assert.equal(strays.length, 2);
  assert.equal(opened.length, 0);
  // any other address still opens in the browser, Z ID's own other pages too (the lock link in its mails: Closure-old S1)
  assert.equal(run(other, 'https://example.com/'), true);
  assert.equal(run(other, 'https://id.orvalen.me/lock?t=x'), true);
  assert.equal(run(g, 'https://id.orvalen.me/lock?t=x'), true);
  assert.deepEqual(opened, ['https://example.com/', 'https://id.orvalen.me/lock?t=x', 'https://id.orvalen.me/lock?t=x']);
  assert.equal(strays.length, 2);
  // Base44's SSO start and callback outside a chain are strays too
  assert.ok(cfg.isZidStrayUrl(`https://app.base44.com/api/apps/${id}/auth/sso/callback?code=c`));
  assert.ok(cfg.isZidStrayUrl(START));
  assert.ok(!cfg.isZidStrayUrl('https://id.orvalen.me/human'));
  // main.js: another Z window's Google signs in from Z's own window; its code start goes to Z's window, not the browser
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/onZidStray: \(url\) => onZidStray\(wc, url\)/.test(main));
  assert.ok(/if \(!own && !onZPage\(wc\)\) return openOutside\(url\);/.test(main));
  assert.ok(/if \(via === 'zid'\) return onZidStray\(wc, url\);/.test(main));
});

test('Z ID in the window (S1d, O 08.12): a sign-in started on Z keeps its SSO chain in Z\'s own view only', () => {
  const { createNavigationGuard } = require('../src/navGuard.js');
  const id = '0123456789abcdef01234567';
  const START = `https://orvalen.me/api/apps/${id}/auth/sso/login?app_id=${id}&from_url=x`;
  const AUTH = 'https://id.orvalen.me/authorize?client_id=z-base44-sso&state=s';
  const CB = `https://app.base44.com/api/apps/${id}/auth/sso/callback?code=c&state=s`;
  let t = 1000;
  const opened = [], vias = [];
  const ev = () => ({ isMainFrame: true, stopped: false, preventDefault() { this.stopped = true; } });
  const mk = (inWin) => createNavigationGuard({ cfg, offlineUrl: 'file:///z/offline.html', openOutside: (u) => opened.push(u), onGoogle: (_u, via) => vias.push(via), zidInWindow: inWin, now: () => t });
  const run = (g, url) => { const e = ev(); g(e, url); return e.stopped; };
  // the chain's addresses alone, without a start on Z, still leave the window
  const g = mk(() => true);
  assert.equal(run(g, AUTH), true);
  assert.equal(run(g, CB), true);
  // started on Z: the start, the Worker, Base44's callback and the return stay in the window
  assert.equal(run(g, START), false);
  assert.equal(run(g, AUTH), false);
  assert.equal(run(g, 'https://id.orvalen.me/pre/verify'), false);
  assert.equal(run(g, CB), false);
  assert.equal(run(g, `https://z-os.base44.app/api/apps/${id}/auth/sso/callback`), false);
  // 0.4.36 (O 16.12): Base44's start on Z's address answers 307 to the same start on app.base44.com: still the chain
  run(g, START);
  assert.equal(run(g, `https://app.base44.com/api/apps/${id}/auth/sso/login?app_id=${id}&from_url=x`), false);
  assert.equal(run(g, AUTH), false);
  assert.equal(run(g, CB), false);
  // outside a chain that start is a stray (dropped, never the browser)
  assert.ok(cfg.isZidStrayUrl(`https://app.base44.com/api/apps/${id}/auth/sso/login?app_id=${id}`));
  // anything else during the chain goes to the browser and closes it
  assert.equal(run(g, 'https://evil.example/phish'), true);
  assert.equal(run(g, AUTH), true);
  // a stray address carrying a sign-in secret during the chain is dropped, not opened outside (Audit-2 N2)
  run(g, START);
  const before = opened.length;
  assert.equal(run(g, 'https://evil.example/cb?code=abc&state=s'), true);
  assert.equal(opened.length, before);
  // back on Z closes the chain too
  run(g, START);
  assert.equal(run(g, 'https://orvalen.me/?access_token=x'), false);
  assert.equal(run(g, CB), true);
  // 0.4.36 (O 16.12): a chain that ends on an address that leaves the window tells main (Z's view loads Z again: no
  // empty window left on the sign-in ending); a navigation with no chain does not
  {
    let lost = 0;
    const gl = createNavigationGuard({ cfg, offlineUrl: 'file:///z/offline.html', openOutside: () => {}, onGoogle: () => {}, onChainLost: () => { lost += 1; }, zidInWindow: () => true, now: () => t });
    assert.equal(run(gl, 'https://example.com/'), true);
    assert.equal(lost, 0);
    run(gl, START);
    assert.equal(run(gl, 'https://evil.example/phish'), true);
    assert.equal(lost, 1);
    run(gl, START);
    assert.equal(run(gl, 'https://evil.example/cb?code=abc'), true);
    assert.equal(lost, 2);
    run(gl, START);
    assert.equal(run(gl, 'https://orvalen.me/?access_token=x'), false);
    assert.equal(lost, 2);
    assert.ok(/onChainLost: \(\) => \(zView && wc === zView\.webContents \? setTimeout\(loadZ, 0\) : undefined\)/.test(readFileSyncSafe('src/main.js')));
  }
  // the chain expires (15 minutes)
  run(g, START); t += 15 * 60 * 1000 + 1;
  assert.equal(run(g, AUTH), true);
  // other Z windows (not Z's own view) still hand the start to the browser with 'zid'
  const other = mk(() => false);
  assert.equal(run(other, START), true);
  assert.equal(vias.at(-1), 'zid');
  for (const u of [`http://id.orvalen.me/authorize`, `https://id.orvalen.me:8443/authorize`, `https://app.base44.com/api/apps/${id}/auth/sso/logout`, `https://app.base44.com/api/apps/${id}/entities/x`, `https://evil.base44.com/api/apps/${id}/auth/sso/callback`, `https://orvalen.me.evil.example/api/apps/${id}/auth/sso/callback`])
    assert.ok(!cfg.isZidChainUrl(u), u);
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/zidInWindow: \(\) => !!\(zView && wc === zView\.webContents\)/.test(main));
  // only Z's own view says so to its page (other Z windows carry a display id; Closure-old SHOULD 1)
  assert.ok(/zidInWindow: arg\('z-desktop-zid-in-window'\) === '1'/.test(readFileSyncSafe('src/preload.js')));
  assert.ok(/\.\.\.\(display \? \[\] : \['--z-desktop-zid-in-window=1'\]\)/.test(main));
  // pages of the chain (id.orvalen.me, app.base44.com) load in Z's view with the bridge: every IPC handler checks that
  // the sender's frame is on Z's own address (fromZ / fromMainZ → cfg.isAppUrl), the paint signal only ends the setup wait
  const handlers = main.match(/ipcMain\.handle\('[^']+', \([^)]*\) =>\s*[^\n]*/g) || [];
  assert.ok(handlers.length > 20);
  for (const h of handlers) assert.ok(/fromZ\(e\)|fromMainZ\(e\)/.test(h), h);
  assert.ok(/function fromMainZ\(event\) \{[^}]*cfg\.isAppUrl\(frame\.url\)/.test(main));
  assert.ok(/function fromZ\(event\) \{[^}]*cfg\.isAppUrl\(frame\.url\)/.test(main));
  assert.deepEqual(main.match(/ipcMain\.on\('[^']+'/g), ["ipcMain.on('zd:painted'"]);
});

// ---------- Google sign-in in the browser (O 05.12) ----------
{
  const crypto = require('node:crypto');
  const bs = require('../src/browserSignin.js');
  const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4QGV4YW1wbGUuY29tIn0.c2lnbmF0dXJlX2hlcmU';
  // the browser page's half (orvalen-X/z src/components/auth/desktopSignin/sealSignin.js), with Web Crypto like a browser
  const seal = async (k, n, token, info = bs.INFO) => {
    const s = crypto.webcrypto.subtle;
    const pub = await s.importKey('raw', Buffer.from(k, 'base64url'), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const eph = await s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const bits = await s.deriveBits({ name: 'ECDH', public: pub }, eph.privateKey, 256);
    const hk = await s.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    const key = await s.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: Buffer.from(n, 'base64url'), info: Buffer.from(info) }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const iv = crypto.randomBytes(12);
    const ct = await s.encrypt({ name: 'AES-GCM', iv, additionalData: Buffer.from(bs.AAD_PREFIX + n) }, key, Buffer.from(token));
    const ephRaw = await s.exportKey('raw', eph.publicKey);
    return Buffer.concat([Buffer.from(ephRaw), iv, Buffer.from(ct)]).toString('base64url');
  };
  const make = (clock = { t: 1e6 }) => {
    const opened = [];
    const b = bs.createBrowserSignin({ crypto, openExternal: (u) => opened.push(u), lang: () => 'he', now: () => clock.t });
    const go = () => {
      b.start();
      const u = new URL(opened.at(-1));
      return { u, k: u.searchParams.get('k'), n: u.searchParams.get('n') };
    };
    return { b, go, opened, clock };
  };
  const link = (n, d) => `${bs.SCHEME}://signin?n=${n}&d=${d}`;
  test('browser sign-in: Z ID asks the same page with &via=zid, Google without it', () => {
    const { b, opened } = make();
    b.start('zid');
    assert.equal(new URL(opened.at(-1)).searchParams.get('via'), 'zid');
    b.start();
    assert.equal(new URL(opened.at(-1)).searchParams.get('via'), null);
    b.start('other');
    assert.equal(new URL(opened.at(-1)).searchParams.get('via'), null);
  });
  test('browser sign-in: Google asks the page for a grant (&g=1), the email code never does; no device id', () => {
    const { b, opened } = make();
    b.start();
    const u = new URL(opened.at(-1));
    assert.equal(u.searchParams.get('g'), '1');
    assert.equal(u.searchParams.get('dv'), null, 'no device id in the address');
    b.start('zid');
    assert.equal(new URL(opened.at(-1)).searchParams.get('g'), null, 'never with the code');
  });
  test('browser sign-in: a sealed {t,g} opens to the sign-in and the grant; Z gets ?zid_grant', async () => {
    const { b, go } = make();
    const G = 'G'.repeat(20) + '_-' + 'g'.repeat(21);
    let { k, n } = go();
    let r = b.take(link(n, await seal(k, n, JSON.stringify({ t: TOKEN, g: G }))));
    assert.deepEqual(r, { ok: true, token: TOKEN, grant: G });
    const url = new URL(bs.signedInUrl('https://orvalen.me/', r.token, r.grant));
    assert.equal(url.searchParams.get('access_token'), TOKEN);
    assert.equal(url.searchParams.get('zid_grant'), G);
    ({ k, n } = go());
    r = b.take(link(n, await seal(k, n, TOKEN)));
    assert.deepEqual(r, { ok: true, token: TOKEN }, 'older pages: the bare sign-in (no grant)');
    assert.equal(new URL(bs.signedInUrl('https://orvalen.me/', r.token, r.grant)).searchParams.get('zid_grant'), null);
    assert.equal(new URL(bs.signedInUrl('https://orvalen.me/', TOKEN, 'bad&x=1')).searchParams.get('zid_grant'), null, 'only a well-formed grant');
    for (const bad of [{ t: TOKEN, g: 'short' }, { t: TOKEN, g: G, x: 1 }, { t: 'not-a-token', g: G }, { g: G }, { t: TOKEN, g: 5 }, [TOKEN, G]]) {
      ({ k, n } = go());
      assert.equal(b.take(link(n, await seal(k, n, JSON.stringify(bad)))).ok, false, 'refused: ' + JSON.stringify(bad));
    }
  });
  test('browser sign-in: the page opens with a one-time public key, a nonce and the language', () => {
    const { go } = make();
    const { u, k, n } = go();
    assert.equal(u.origin + u.pathname, bs.PAGE);
    assert.equal(Buffer.from(k, 'base64url').length, 65);
    assert.match(n, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(u.searchParams.get('lang'), 'he');
    assert.notEqual(go().k, k, 'a new key every press');
  });
  test('browser sign-in: the sealed sign-in opens once, only with this attempt\'s key', async () => {
    const { b, go } = make();
    const { k, n } = go();
    const d = await seal(k, n, TOKEN);
    assert.deepEqual(b.take(link(n, d)), { ok: true, token: TOKEN });
    assert.deepEqual(b.take(link(n, d)), { ok: false, why: 'none' }, 'one use');
  });
  test('browser sign-in: forged, foreign or tampered addresses are refused and the real attempt stays', async () => {
    const { b, go } = make();
    const first = go();
    const old = await seal(first.k, first.n, TOKEN);
    const { k, n } = go(); // a second press ends the first attempt
    assert.equal(b.take(link(first.n, old)).why, 'bad');
    const other = crypto.createECDH('prime256v1');
    other.generateKeys();
    assert.equal(b.take(link(n, await seal(other.getPublicKey().toString('base64url'), n, TOKEN))).why, 'bad', 'sealed to another key');
    assert.equal(b.take(link(n, await seal(k, n, TOKEN, 'other v1'))).why, 'bad', 'another purpose');
    const good = await seal(k, n, TOKEN);
    const raw = Buffer.from(good, 'base64url');
    raw[raw.length - 20] ^= 1;
    assert.equal(b.take(link(n, raw.toString('base64url'))).why, 'bad', 'one bit changed');
    assert.equal(b.take(link(n, await seal(k, n, 'not a token'))).why, 'bad', 'not a sign-in');
    for (const l of ['me.orvalen.z://other?n=' + n + '&d=' + good, 'https://orvalen.me/?n=' + n + '&d=' + good, link('x', good), link(n, 'a b'), link(n, 'AAAA'), link(n, good) + 'A'.repeat(9000), 42])
      assert.equal(b.take(l).why, 'bad', String(l).slice(0, 40));
    assert.deepEqual(b.take(link(n, good)), { ok: true, token: TOKEN }, 'the real one still works');
  });
  test('browser sign-in: ten minutes, then the attempt ends', async () => {
    const { b, go, clock } = make();
    const { k, n } = go();
    const d = await seal(k, n, TOKEN);
    assert.ok(b.waiting());
    clock.t += bs.TTL_MS + 1;
    assert.ok(!b.waiting());
    assert.equal(b.take(link(n, d)).why, 'expired');
    assert.equal(b.take(link(n, d)).why, 'none');
  });
  test('browser sign-in: the address is found among launch arguments and never relaunched', () => {
    assert.equal(bs.linkOf(['Z.exe', '--x', 'me.orvalen.z://signin?n=a&d=b']), 'me.orvalen.z://signin?n=a&d=b');
    assert.equal(bs.linkOf(['Z.exe', 'ME.ORVALEN.Z://signin']), 'ME.ORVALEN.Z://signin');
    assert.equal(bs.linkOf(['Z.exe', 'https://orvalen.me/']), '');
    assert.equal(bs.linkOf(null), '');
    assert.equal(bs.signedInUrl('https://orvalen.me/', 'a.b.c'), 'https://orvalen.me/?access_token=a.b.c');
    const main = readFileSyncSafe('src/main.js');
    assert.ok(/!signinLinkOf\(\[a\]\)/.test(main), 'restartArgs drops it');
    assert.ok(/app\.on\('open-url'/.test(main) && /const link = signinLinkOf\(argv\);/.test(main));
    // only Z itself starts Z's sign-in: its main view, or Z's own page in another Z window (L2b); anything else gets the browser
    assert.ok(/const own = !!zView && wc === zView\.webContents;\s*if \(!own && !onZPage\(wc\)\) return openOutside\(url\);/.test(main), 'only Z itself starts Z\'s sign-in');
    assert.ok(/return !!wc && !wc\.isDestroyed\(\) && cfg\.isAppUrl\(wc\.getURL\(\)\);/.test(main), 'another Z window counts only with its top on Z');
    const pkgj = JSON.parse(readFileSyncSafe('package.json'));
    assert.deepEqual(pkgj.build.protocols, [{ name: 'Z sign-in', schemes: [bs.SCHEME] }]);
    assert.ok(readFileSyncSafe('build/installer.nsh').includes('Software\\Classes\\me.orvalen.z'));
  });
}

// ---------- the way back over 127.0.0.1, no browser box (0.4.34, O 13.12) ----------
{
  const http = require('node:http');
  const lb = require('../src/loopback.js');
  const bs = require('../src/browserSignin.js');
  // a raw request, so the checks can send any method, path and Host header
  const ask = (port, path, { method = 'GET', host = `127.0.0.1:${port}` } = {}) =>
    new Promise((resolve, reject) => {
      const rq = http.request({ host: '127.0.0.1', port, path, method, headers: { host }, agent: false }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, body }));
      });
      rq.on('error', reject);
      rq.end();
    });
  const make = (answer = () => ({ ok: true })) => {
    const links = [];
    const l = lb.createLoopback({ http, scheme: bs.SCHEME, onLink: (x) => (links.push(x), answer(x)), page: (k) => `<p>${k}</p>` });
    return { l, links };
  };
  const N = 'A'.repeat(22);
  test('loopback: 127.0.0.1 only; one exact GET hands the same n and d to take(), answers a static page, then closes', async () => {
    const { l, links } = make();
    const port = await l.open();
    assert.ok(port > 0 && l.port() === port);
    const r = await ask(port, `${lb.PATH}?n=${N}&d=abc_-123`);
    assert.equal(r.code, 200);
    assert.equal(r.body, '<p>done</p>');
    assert.deepEqual(links, [`${bs.SCHEME}://signin?n=${N}&d=abc_-123`]);
    assert.equal(r.headers['access-control-allow-origin'], undefined, 'no CORS');
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    assert.ok(!/script-src/.test(r.headers['content-security-policy']), 'no script allowed');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.equal(l.port(), 0, 'closed after the address was taken');
    await assert.rejects(ask(port, `${lb.PATH}?n=${N}&d=x`), 'nothing listens any more');
    const src = readFileSyncSafe('src/loopback.js');
    assert.ok(src.includes("server.listen(0, HOST, ") && src.includes("const HOST = '127.0.0.1';"), 'loopback address only, port from the system');
  });
  test('loopback: other methods, paths, Host headers (DNS rebinding) or extra fields get 404 and the real attempt stays', async () => {
    const { l, links } = make();
    const port = await l.open();
    for (const [path, o] of [
      [`${lb.PATH}?n=${N}&d=x`, { method: 'POST' }],
      [`${lb.PATH}?n=${N}&d=x`, { host: `evil.example:${port}` }],
      [`${lb.PATH}?n=${N}&d=x`, { host: `localhost:${port}` }],
      [`${lb.PATH}?n=${N}&d=x`, { host: '127.0.0.1' }],
      ['/favicon.ico', {}],
      [`${lb.PATH}/x?n=${N}&d=x`, {}],
      [`${lb.PATH}?n=${N}&d=x&n=B`, {}],
      [`${lb.PATH}?d=x&n=${N}`, {}],
      [`${lb.PATH}?n=${N}&d=x&e=1`, {}],
      [`${lb.PATH}?n=${N}&d=${'x'.repeat(9000)}`, {}],
    ]) {
      const r = await ask(port, path, o);
      assert.equal(r.code, 404, `${o.method || 'GET'} ${path.slice(0, 40)} ${o.host || ''}`);
    }
    assert.equal(links.length, 0, 'none reached take()');
    assert.equal(l.port(), port, 'still listening');
    l.close();
  });
  test('loopback: a forged or foreign address (take says bad) gets 404 and the listener stays; no attempt left closes it', async () => {
    let why = 'bad';
    const { l } = make(() => ({ ok: false, why }));
    const port = await l.open();
    assert.equal((await ask(port, `${lb.PATH}?n=${N}&d=x`)).code, 404);
    assert.equal(l.port(), port);
    why = 'expired';
    const r = await ask(port, `${lb.PATH}?n=${N}&d=x`);
    assert.equal(r.code, 410);
    assert.equal(r.body, '<p>again</p>');
    assert.equal(l.port(), 0);
  });
  test('loopback: a new press closes the earlier listener; the attempt\'s time closes it too', async () => {
    const { l } = make();
    const a = await l.open();
    const b = await l.open();
    assert.notEqual(a, b);
    await assert.rejects(ask(a, `${lb.PATH}?n=${N}&d=x`));
    l.close();
    const t = lb.createLoopback({ http, scheme: bs.SCHEME, onLink: () => ({ ok: true }), page: () => '', ttl: 20 });
    const c = await t.open();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(t.port(), 0);
    await assert.rejects(ask(c, `${lb.PATH}?n=${N}&d=x`));
    assert.equal(lb.TTL_MS, bs.TTL_MS, 'lives as long as the attempt');
  });
  test('loopback: the page gets &lp only for a real port; main opens the listener before the browser, falls back without it', () => {
    const opened = [];
    const b = bs.createBrowserSignin({ crypto: require('node:crypto'), openExternal: (u) => opened.push(u) });
    b.start(undefined, 51234);
    assert.equal(new URL(opened.at(-1)).searchParams.get('lp'), '51234');
    b.start('zid', 51234);
    assert.equal(new URL(opened.at(-1)).searchParams.get('lp'), '51234', 'the code returns the same way');
    for (const bad of [undefined, 0, 80, 70000, '5000', 1.5]) {
      b.start(undefined, bad);
      assert.equal(new URL(opened.at(-1)).searchParams.get('lp'), null, String(bad));
    }
    const main = readFileSyncSafe('src/main.js');
    assert.ok(main.includes('  loopback.open().then(\n    (port) => signin.start(via, port),'), 'listener first, then the page');
    assert.ok(main.includes("const LOOPBACK_ON = process.platform === 'win32';") && main.includes('  if (!LOOPBACK_ON) return signin.start(via);\n  loopback.open()'), 'Windows only: elsewhere other accounts can read the browser command line (Audit-2 S1)');
    assert.ok(/console\.warn\('\[z-desktop\] sign-in listener not opened'[^\n]*\n\s*signin\.start\(via\);/.test(main), 'no listener: the z:// address as before');
    assert.ok(main.includes("  if (r.why !== 'bad') loopback.close();"), 'taken through either way: the listener closes');
    assert.ok(main.includes('  startSignin(via === \'zid\' ? \'zid\' : undefined);'));
    const page = lb.pageHtml({ lang: 'he', dir: 'rtl', title: 'a<b', body: '"x"' });
    assert.ok(page.includes('dir="rtl"') && page.includes('a&lt;b') && page.includes('&quot;x&quot;') && !/<script/i.test(page));
  });
}

// ---------- no timer reaches into a closed window (0.4.35, O 13.12: crash box after 0.4.33 → 0.4.34) ----------
test('update: the stall watch stops once the install takes over and when the window closes; loadZ needs a live view', () => {
  const main = readFileSyncSafe('src/main.js');
  assert.ok(main.includes('function loadZ() {\n  // a late timer') && main.includes("  if (!zView || zView.webContents.isDestroyed()) return;\n  offline = false;"), 'loadZ guards a closed window');
  assert.ok(main.includes('updateStall = setTimeout(giveUp, Number(pct) < 100 ? UPDATE_STALL_MS : UPDATE_DONE_STALL_MS);'), 'a longer watch after 100');
  assert.ok(main.includes('const UPDATE_DONE_STALL_MS = 5 * 60 * 1000;'));
  assert.ok(/handOver: async \(v\) => \{\n\s+quitForInstall = true;\n\s+clearTimeout\(updateStall\);/.test(main), 'the hand-over ends the watch');
  assert.ok(/win\.on\('closed', \(\) => \{[\s\S]*?clearTimeout\(retryTimer\);\n    clearTimeout\(updateStall\);\n  \}\);/.test(main), 'window closed: no stall watch');
  // a page's beforeunload in any Z window never cancels the quit that installs
  assert.ok(main.includes("  wc.on('will-prevent-unload', (event) => {\n    if (quitForInstall) event.preventDefault();\n  });"), 'install quit ignores beforeunload');
  assert.ok(main.includes('  handOver: async (v) => {\n    quitForInstall = true;'), 'set before every install (handOver always runs before quitAndInstall)');
  assert.ok(/installing = false;\n\s+quitForInstall = false;/.test(main), 'windows back: pages ask again');
  assert.ok(main.includes('else setTimeout(() => (quitForInstall = false), INSTALL_BACK_MS).unref();'), 'no Setup window: reset after the same wait');
  assert.ok(readFileSyncSafe('src/updates.js').includes('    p.catch((e) => log(\'hand-over failed\', e && e.message)).then(go);'), 'go follows handOver');
});

// ---------- the update screen at start (O 28.11) ----------
test('update screen: only its own page and two words act; everything about it is stopped', () => {
  const { createNavigationGuard, updateAction, isPageFile } = require('../src/navGuard.js');
  const { pathToFileURL } = require('node:url');
  const F = '/z/update.html';
  const U = pathToFileURL(F).href;
  assert.equal(updateAction(U + '?do=update', F), 'update');
  assert.equal(updateAction(U + '?do=later', F), 'later');
  assert.equal(updateAction(U + '?do=rm', F), '');
  assert.equal(updateAction('file:///z/other.html?do=update', F), null);
  assert.equal(updateAction('https://orvalen.me/?do=update', F), null);
  // a Hebrew user name with a space, spelled the way Chromium does (upper %-hex) or not: the same file (Closure-old S1)
  const H = require('node:path').resolve('/home/משה כהן/Z/update.html');
  const hu = pathToFileURL(H).href;
  assert.equal(updateAction(hu + '?do=later', H), 'later');
  assert.equal(updateAction(hu.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()) + '?do=update', H), 'update');
  // Windows: drive letter and case do not matter
  assert.ok(isPageFile('file:///C:/Users/x/Z/update.html', 'C:\\Users\\X\\z\\update.html', 'win32') || process.platform !== 'win32');
  assert.ok(!isPageFile('file:///z/update.html.evil', F) && !isPageFile('https://orvalen.me/z/update.html', F) && !isPageFile(null, F));
  const acts = [], opened = [];
  const guard = createNavigationGuard({ cfg, offlineUrl: 'file:///z/offline.html', openOutside: (u) => opened.push(u), onGoogle() {}, updateFile: F, onUpdateAction: (w) => acts.push(w) });
  const ev = () => ({ isMainFrame: true, stopped: false, preventDefault() { this.stopped = true; } });
  for (const u of [U + '?do=update', U + '?do=later', U + '?do=x', U]) { const e = ev(); guard(e, u); assert.ok(e.stopped, u); }
  assert.deepEqual(acts, ['update', 'later']);
  assert.deepEqual(opened, []);
});
test('update screen: release notes are short plain lines', () => {
  const { releaseNotes } = require('../src/updates.js');
  assert.deepEqual(releaseNotes('## Title\n- **Bold** item\n* [link](https://x) two\n1. three `code`\nplain text\n'), ['Bold item', 'link two', 'three code']);
  assert.deepEqual(releaseNotes(null), []);
  assert.deepEqual(releaseNotes('- a‮b‏\u0007'), ['ab']);
  assert.equal(releaseNotes(Array.from({ length: 12 }, (_, i) => `- n${i}`).join('\n')).length, 8);
  assert.equal(releaseNotes('- ' + 'x'.repeat(300))[0].length, 140);
});
test('update screen: launch check finds a newer version, gives up quietly otherwise', async () => {
  const { createUpdates } = require('../src/updates.js');
  const base = { version: '0.4.3', platform: 'win32', env: {}, fetchLatest: async () => null, openExternal() {}, ask: async () => 1, prefs: {}, savePrefs() {}, strings: () => ({}), log() {} };
  const off = createUpdates({ ...base, app: { isPackaged: false } });
  assert.equal(await off.launchCheck(50), null);
  // a release fetch that never answers does not hold the start (Closure-old M1, Audit-2 F1)
  const { withTimeout } = require('../src/updates.js');
  const t0 = Date.now();
  assert.equal(await withTimeout(new Promise(() => {}), 80), null);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(await withTimeout(Promise.resolve(7), 80), 7);
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/startZ\(\);\n\}/.test(main), 'createWindow starts with the check');
  assert.ok(/updates\.mode !== 'install' \|\| !net\.isOnline\(\)/.test(main), 'no network or no install mode: Z as before');
  assert.ok(/if \(!found\) return loadZ\(\);/.test(main));
  assert.ok(/withTimeout\(fetchLatestRelease\(\)\.catch\(\(\) => null\), LAUNCH_CHECK_MS\)/.test(main), 'release fetch capped');
  assert.ok(!/UPDATE_URL/.test(main), 'the update page is compared as a file path');
  assert.ok(/UPDATE_STALL_MS/.test(main) && /updates\.defer\(\);\n\s+loadZ\(\);/.test(main), 'stalled or later: Z opens');
});
test('update screen: words in five languages', () => {
  const { STRINGS } = require('../src/i18n.js');
  for (const l of Object.keys(STRINGS)) for (const k of ['ulTitle', 'ulLead', 'ulNotes', 'ulUpdate', 'ulLater', 'ulKeep', 'ulPrep', 'ulPrepSub', 'ulNoOff']) assert.ok(STRINGS[l][k], `${l}.${k}`);
  for (const l of Object.keys(STRINGS)) assert.ok(STRINGS[l].ulLead.includes('{name}') && STRINGS[l].ulPrepSub.includes('{name}'), l);
});

test('update screen: notes in the person\'s language from the release\'s z-notes block, the plain list otherwise', () => {
  const { localNotes } = require('../src/updates.js');
  const block = (o) => 'Z for desktop\n\n- English line\n\n```z-notes\n' + JSON.stringify(o) + '\n```\n';
  assert.deepEqual(localNotes(block({ en: ['One'], he: ['אחת', 'שתיים'] }), 'he'), ['אחת', 'שתיים']);
  assert.deepEqual(localNotes(block({ en: ['One'], he: ['אחת'] }), 'ru'), ['One']);
  assert.deepEqual(localNotes(block({ en: ['a‮b', 7, '', '**x**'] }), 'en'), ['ab', 'x']);
  assert.deepEqual(localNotes('- plain\n```z-notes\n{broken\n```', 'he'), ['plain']);
  assert.deepEqual(localNotes('- plain', 'he'), ['plain']);
  assert.equal(localNotes(block({ en: Array.from({ length: 12 }, (_, i) => `n${i}`) }), 'en').length, 8);
  assert.deepEqual(localNotes(null, 'he'), []);
});
test('update screen: notes/<version>.json exists for this version, five languages, 1–8 short lines each', () => {
  const { isNewer } = require('../src/updated.js');
  const fs = require('node:fs');
  const { STRINGS } = require('../src/i18n.js');
  const v = require('../package.json').version;
  const files = fs.readdirSync('notes').filter((f) => f.endsWith('.json'));
  assert.ok(files.includes(`${v}.json`), `notes/${v}.json is missing: write what is new in ${v} (five languages) with the version bump`);
  for (const f of files) {
    assert.match(f, /^\d+\.\d+\.\d+\.json$/, f);
    const n = JSON.parse(fs.readFileSync(`notes/${f}`, 'utf8'));
    for (const l of Object.keys(STRINGS)) {
      assert.ok(Array.isArray(n[l]) && n[l].length >= 1 && n[l].length <= 8, `${f} ${l}: 1–8 lines`);
      for (const line of n[l]) assert.ok(typeof line === 'string' && line.trim() && line.length <= 140 && !/[\r\n`]/.test(line), `${f} ${l}: ${line}`);
    }
    // From 0.4.10 every version also says what it fixed and how it keeps people safe, short and plain (O 29.11).
    if (isNewer(f.slice(0, -5), '0.4.9')) {
      assert.ok(n.fixes && typeof n.fixes === 'object', `${f}: "fixes" is missing (fixes and security, five languages)`);
      for (const l of Object.keys(STRINGS)) {
        const x = n.fixes[l];
        assert.ok(Array.isArray(x) && x.length >= 1 && x.length <= 8, `${f} fixes ${l}: 1–8 lines`);
        for (const line of x) assert.ok(typeof line === 'string' && line.trim() && line.length <= 140 && !/[\r\n`]/.test(line), `${f} fixes ${l}: ${line}`);
      }
    }
  }
});
test('update screen: a ready update installs after the hand-off pause, once, so the preparation shows first', () => {
  const src = readFileSyncSafe('src/updates.js');
  assert.ok(/const HANDOFF_MS = 1500;/.test(src));
  assert.ok(/setTimeout\(\(\) => install\(v\), HANDOFF_MS\);/.test(src), 'press before the download ends');
  assert.ok(/if \(installing\) return true;\n\s+installing = true;/.test(src) && /setTimeout\(\(\) => install\(readyVersion\), HANDOFF_MS\);/.test(src), 'press after it');
  assert.equal((src.match(/quitAndInstall\(/g) || []).length, 1, 'one way to install: install(v), after the hand-over');
});
test('update screen: span mode keeps the start logo and the update screen on the main display, with no time limit', () => {
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/isPageFile\(details\.url, BOOT_FILE\) \|\| isPageFile\(details\.url, UPDATE_FILE\)\) spanBootStart\(false\)/.test(main));
  assert.ok(/bootTimer = limit \? setTimeout\(spanBootEnd, BOOT_MAX_MS\) : null;/.test(main));
  assert.ok(/n: same \? localNotes\(rel\.body, lang\(\)\) : \[\]/.test(main));
});

// ---------- the update notice inside a running Z (O 29.11, sketch approved 1:1) ----------
test('update notice: only its own page and three words act (a height only 60–900)', () => {
  const { noticeAction } = require('../src/navGuard.js');
  const { pathToFileURL } = require('node:url');
  const F = '/z/notice.html';
  const U = pathToFileURL(F).href;
  assert.deepEqual(noticeAction(U + '?do=update', F), { what: 'update' });
  assert.deepEqual(noticeAction(U + '?do=later', F), { what: 'later' });
  assert.deepEqual(noticeAction(U + '?do=size&h=312', F), { what: 'size', h: 312 });
  for (const bad of ['?do=size&h=20', '?do=size&h=5000', '?do=size&h=1e2', '?do=size&h=-90', '?do=size', '?do=rm', ''])
    assert.equal(noticeAction(U + bad, F), null, bad);
  assert.equal(noticeAction('file:///z/update.html?do=update', F), null);
  assert.equal(noticeAction('https://orvalen.me/z/notice.html?do=update', F), null);
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/const onNavigate = \(event, url\) => \{\n\s+event\.preventDefault\(\);\n\s+const a = noticeAction\(url, NOTICE_FILE\);/.test(main), 'every navigation of the notice is stopped');
  assert.ok(/wc\.setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\);/.test(main) && /noticeView = new WebContentsView\(\{ webPreferences: secureWebPreferences\(false\) \}\);/.test(main), 'no preload, no windows');
});
test('update notice: a ready version shows Z\'s notice; the system box only when Z cannot show it; none after "later" at start', async () => {
  const { EventEmitter } = await import('node:events');
  const Module = require('node:module');
  const key = require.resolve('electron-updater');
  const saved = require.cache[key];
  try {
    const run = async ({ notice, defer }) => {
      const fake = Object.assign(new EventEmitter(), { checkForUpdates: async () => ({ updateInfo: { version: '0.5.0' } }), quitAndInstall() {} });
      const m = new Module(key);
      m.exports = { autoUpdater: fake };
      m.loaded = true;
      require.cache[key] = m;
      delete require.cache[require.resolve('../src/updates.js')];
      const { createUpdates } = require('../src/updates.js');
      const asked = [];
      const shown = [];
      const manual = [];
      const u = createUpdates({ app: { isPackaged: true }, version: '0.4.9', platform: 'win32', env: {}, fetchLatest: async () => null, openExternal() {},
        ask: async (type, title) => (asked.push(title), 1), notice: notice && ((v, m) => (shown.push(v), manual.push(!!m), notice(v))), prefs: {}, savePrefs() {}, strings: () => i18nEn, log() {} });
      await u.launchCheck(200);
      if (defer) u.defer();
      fake.emit('update-downloaded', { version: '0.5.0' });
      await new Promise((r) => setTimeout(r, 10));
      return { asked, shown, manual, u };
    };
    let r = await run({ notice: () => true });
    assert.deepEqual(r.shown, ['0.5.0']);
    assert.deepEqual(r.asked, [], 'no system box under the notice');
    r = await run({ notice: () => false });
    assert.deepEqual(r.asked, [i18nEn.updReadyTitle.replace('{v}', '0.5.0')], 'no window: the box as before');
    r = await run({});
    assert.equal(r.asked.length, 1, 'no notice given: the box as before');
    r = await run({ notice: () => true, defer: true });
    assert.deepEqual(r.shown, [], '"Open without updating" at start: nothing more this run');
    await r.u.checkNow();
    assert.deepEqual(r.shown, ['0.5.0'], 'until the person asks from the menu');
    assert.deepEqual(r.manual, [true], 'asked from the menu: the card takes the keyboard');
    r = await run({ notice: () => true });
    assert.deepEqual(r.manual, [false], 'found by itself: the card never takes the keyboard');
  } finally {
    if (saved) require.cache[key] = saved;
    else delete require.cache[key];
    delete require.cache[require.resolve('../src/updates.js')];
  }
});
test('update notice: only over Z\'s own open page, never over the lock; "Update and open" starts the update screen at once', () => {
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/if \(!cfg\.isAppUrl\(zView\.webContents\.getURL\(\)\) \|\| spanBooting\) return false;\n(\s+\/\/[^\n]*\n)+\s+return lockMirror\.get\(\)\.locked === false;\n\}/.test(main), 'Z page, not booting, open: unknown counts as locked');
  assert.ok(!/lockReported/.test(main), 'no "not told yet = open"');
  assert.ok(/else spanBootEnd\(\);\n(\s+\/\/[^\n]*\n)\s+hideNotice\(\);/.test(main) && /if \(details && details\.isMainFrame && !details\.isSameDocument\) \{\n\s+lockMirror\.reset\(\);/.test(main), 'a new page of Z: locked again, the card goes until Z is open again');
  assert.ok(/ipcMain\.handle\('zd:lock:set', \(e, state\) => \(fromMainZ\(e\) \? setLock\(state\) : lockMirror\.get\(\)\)\);/.test(main) && /const r = lockMirror\.set\(state\);\n\s+syncNotice\(\);/.test(main) && /send: \(state\) => \{[\s\S]{0,200}syncNotice\(\);/.test(main), 'it follows the lock');
  assert.ok(/updates\.defer\(\);[^\n]*\n\s+showUpdateScreen\(v, rel, true\);/.test(main) && /\.\.\.\(auto \? \{ auto: '1' \} : \{ enter: 'boot' \}\)/.test(main), 'update: the screen, started');
  assert.ok(/noticeFor = null;\n\s+hideNotice\(\);\n[^\n]*focus\(\);[^\n]*\n\s+\} else if \(a\.what === 'update'\)/.test(main), 'later: closed, asked again next start');
  assert.ok(/notice: \(v, manual\) => showNotice\(v, manual\),/.test(main) && /if \(notice && notice\(v, again\) === true\) return;/.test(readFileSyncSafe('src/updates.js')));
  const page = readFileSyncSafe('src/update.html');
  assert.ok(/if \(q\.get\('auto'\) === '1'\) \$\('go'\)\.click\(\);\n\s+else \$\('go'\)\.focus\(\);/.test(page), 'the update screen starts by itself after the notice');
  const n = readFileSyncSafe('src/notice.html');
  assert.ok(/li\.textContent = l/.test(n) && !/innerHTML/.test(n), 'notes are plain text');
  assert.ok(/q\.getAll\('n'\)\.slice\(0, 8\)/.test(n));
});
test('update notice: words in five languages; the name reads "Z - DNA · 0.4.9"', () => {
  const { STRINGS } = require('../src/i18n.js');
  for (const l of Object.keys(STRINGS)) for (const k of ['znTitle', 'znBody', 'ulNotes', 'ulUpdate', 'updLater', 'ulKeep']) assert.ok(STRINGS[l][k], `${l}.${k}`);
  const main = readFileSyncSafe('src/main.js');
  const src = main.slice(main.indexOf('function releaseTitle('), main.indexOf('\n}\n', main.indexOf('function releaseTitle(')) + 3) +
    main.slice(main.indexOf('function noticeName('), main.indexOf('\n}\n', main.indexOf('function noticeName(')) + 3);
  const noticeName = new Function(`const NAME = 'Z'; ${src}; return noticeName;`)();
  assert.equal(noticeName({ tag_name: 'v0.4.9', name: 'Z - DNA' }, '0.4.9'), 'Z - DNA · 0.4.9');
  assert.equal(noticeName({ tag_name: 'v0.4.9', name: 'Z · DNA · 0.4.9' }, '0.4.9'), 'Z · DNA · 0.4.9');
  assert.equal(noticeName({ tag_name: 'v0.4.8', name: 'Z - DNA' }, '0.4.9'), 'Z · 0.4.9');
  assert.equal(noticeName(null, '0.4.9'), 'Z · 0.4.9');
});

// ---------- one Z across all displays (span mode, api 8) ----------
{
  const { createSpan, spanSupported, unionOf } = require('../src/span.js');
  const D = (x, y, w, h, wa) => ({ bounds: { x, y, width: w, height: h }, workArea: wa || { x, y, width: w, height: h - 40 } });
  test('span: offered on Windows and Linux X11 only', () => {
    assert.equal(spanSupported('win32', {}), true);
    assert.equal(spanSupported('linux', { XDG_SESSION_TYPE: 'x11' }), true);
    assert.equal(spanSupported('linux', { XDG_SESSION_TYPE: 'wayland' }), false);
    assert.equal(spanSupported('darwin', {}), false);
  });
  test('span: the rectangle around every display, also left of and above the main one', () => {
    assert.deepEqual(unionOf([D(0, 0, 1920, 1080), D(-1536, 200, 1536, 864)], 'bounds'), { x: -1536, y: 0, width: 3456, height: 1080 });
    assert.deepEqual(unionOf([D(0, 0, 1920, 1080), D(0, -1080, 1920, 1080)], 'workArea'), { x: 0, y: -1080, width: 1920, height: 2120 });
    assert.equal(unionOf([], 'bounds'), null);
    assert.equal(unionOf([{ bounds: { x: 'a', y: 0, width: 10, height: 10 } }, { bounds: { x: 0, y: 0, width: 0, height: 5 } }], 'bounds'), null);
    assert.equal(unionOf(null, 'bounds'), null);
  });
  const mk = (prefs, platform = 'win32', list = [D(0, 0, 1920, 1080), D(1920, 0, 1920, 1080)]) => {
    const log = { saved: 0, restarts: 0, timers: [] };
    const span = createSpan({
      screen: { getAllDisplays: () => list },
      platform,
      env: {},
      prefs,
      savePrefs: () => log.saved++,
      restart: () => log.restarts++,
      setTimer: (fn) => log.timers.push(fn),
    });
    return { span, log };
  };
  test('span: off by default, nothing placed', () => {
    const { span } = mk({});
    assert.deepEqual(span.get(), { supported: true, on: false, active: false });
    assert.equal(span.bounds(), null);
  });
  test('span: on covers every display in full screen, every work area out of it', () => {
    const { span } = mk({ span: true });
    assert.equal(span.active(), true);
    assert.deepEqual(span.bounds(), { x: 0, y: 0, width: 3840, height: 1080 });
    span.setFull(false);
    assert.deepEqual(span.bounds(), { x: 0, y: 0, width: 3840, height: 1040 });
  });
  test('span: out of full screen the window bar sits on the primary display (bottom-aligned, unequal heights)', () => {
    // O's displays 27.11: a 3440x1440 display on the left, the 1920x1200 primary one on the right, bottoms in line
    const wide = D(-3440, -240, 3440, 1440);
    const laptop = D(0, 0, 1920, 1200);
    const span = createSpan({
      screen: { getAllDisplays: () => [wide, laptop], getPrimaryDisplay: () => laptop },
      platform: 'win32', env: {}, prefs: { span: true }, savePrefs: () => {}, restart: () => {},
    });
    assert.equal(span.barRect(34), null, 'full screen: no bar');
    span.setFull(false);
    assert.deepEqual(span.barRect(34), { x: 3440, y: 240, width: 1920, height: 34 });
    const off = createSpan({ screen: { getAllDisplays: () => [laptop], getPrimaryDisplay: () => laptop }, platform: 'win32', env: {}, prefs: {}, savePrefs: () => {}, restart: () => {} });
    off.setFull(false);
    assert.equal(off.barRect(34), null, 'not span mode: no bar here');
  });
  test('span: while Z loads, its page covers the main display only and every other display gets the Z logo', () => {
    // O's displays 27.11, and two more: 4 displays (O: "even with 4 connected")
    const wide = D(-3440, -240, 3440, 1440);
    const laptop = D(0, 0, 1920, 1200);
    const above = D(0, -1080, 1920, 1080);
    const right = D(1920, 0, 1280, 1024);
    const span = createSpan({
      screen: { getAllDisplays: () => [wide, laptop, above, right], getPrimaryDisplay: () => laptop },
      platform: 'win32', env: {}, prefs: { span: true }, savePrefs: () => {}, restart: () => {},
    });
    // the window starts at (-3440, -1080): the union of all four
    assert.deepEqual(span.mainBox(34), { x: 3440, y: 1080, width: 1920, height: 1200 }, 'full screen: no bar');
    assert.deepEqual(span.bootRects(), [
      { x: 0, y: 840, width: 3440, height: 1440 },
      { x: 3440, y: 0, width: 1920, height: 1080 },
      { x: 5360, y: 1080, width: 1280, height: 1024 },
    ]);
    span.setFull(false);
    // out of full screen: work areas (40 px taskbar), and the main box starts below the window bar
    assert.deepEqual(span.mainBox(34), { x: 3440, y: 1080 + 34, width: 1920, height: 1160 - 34 });
    assert.equal(span.bootRects().length, 3);
    const off = createSpan({ screen: { getAllDisplays: () => [laptop], getPrimaryDisplay: () => laptop }, platform: 'win32', env: {}, prefs: {}, savePrefs: () => {}, restart: () => {} });
    assert.equal(off.mainBox(34), null);
    assert.deepEqual(off.bootRects(), []);
  });
  test('span: the main display chosen by hand moves the bar, the boot box and the logos (O 29.11)', () => {
    const wide = Object.assign(D(-3440, -240, 3440, 1440), { id: 22 });
    const laptop = Object.assign(D(0, 0, 1920, 1200), { id: 11 });
    const prefs = { span: true, mainDisplay: '22' };
    const span = createSpan({
      screen: { getAllDisplays: () => [wide, laptop], getPrimaryDisplay: () => laptop },
      platform: 'win32', env: {}, prefs, savePrefs: () => {}, restart: () => {},
    });
    assert.equal(span.mainId(), '22');
    assert.deepEqual(span.mainBox(34), { x: 0, y: 0, width: 3440, height: 1440 });
    assert.deepEqual(span.bootRects(), [{ x: 3440, y: 240, width: 1920, height: 1200 }]);
    span.setFull(false);
    assert.deepEqual(span.barRect(34), { x: 0, y: 0, width: 3440, height: 34 });
    // a chosen display that is gone: the primary one again
    prefs.mainDisplay = '99';
    assert.equal(span.mainId(), '11');
    delete prefs.mainDisplay;
    assert.equal(span.mainId(), '11');
    const off = createSpan({ screen: { getAllDisplays: () => [laptop], getPrimaryDisplay: () => laptop }, platform: 'win32', env: {}, prefs: { mainDisplay: '11' }, savePrefs: () => {}, restart: () => {} });
    assert.equal(off.mainId(), null, 'not span mode: no main id from here');
  });
  test('span: choosing the main display keeps the window over every display and tells Z again', () => {
    const main = readFileSyncSafe('src/main.js');
    assert.ok(/\? span && span\.active\(\) \? spanSetMain\(String\(id\)\) : surfaces\.moveMain\(win, String\(id\)\)\n/.test(main), 'span mode never moves the window to one display');
    assert.ok(/function spanSetMain\(id\) \{[\s\S]{0,260}if \(!found\) return \{ ok: false \};[\s\S]{0,160}savePrefs\(\);[\s\S]{0,20}\}\n  fitSpan\(\);\n  if \(displays\) displays\.changed\(\);/.test(main), 'saved, laid out again, snapshot sent');
    assert.ok(/if \(span && span\.active\(\)\) return span\.mainId\(\);/.test(main), 'mainDisplayId follows it');
    assert.ok(/zMain: \(\) => \(span && span\.active\(\) \? span\.mainId\(\) : null\),/.test(main), 'the snapshot marks it');
  });
  test('span: the boot covers start, reload and sign-out, ends when Z says so or after a minute, and its page is a picture', () => {
    const main = readFileSyncSafe('src/main.js');
    assert.ok(/if \(details && details\.isMainFrame && !details\.isSameDocument\) \{\n\s+lockMirror\.reset\(\);\n(\s+\/\/[^\n]*\n)+\s+if \(cfg\.isAppUrl\(details\.url\)\) spanBootStart\(\);\n\s+else if \(isPageFile\(details\.url, BOOT_FILE\) \|\| isPageFile\(details\.url, UPDATE_FILE\)\) spanBootStart\(false\);\n\s+else spanBootEnd\(\);/.test(main), 'every new page of Z; the offline page at once');
    assert.ok(/if \(spanning\) spanBootStart\(\);/.test(main), 'the first page');
    assert.ok(/const BOOT_MAX_MS = 60000;/.test(main) && /bootTimer = limit \? setTimeout\(spanBootEnd, BOOT_MAX_MS\) : null;/.test(main), 'never hidden for good');
    assert.ok(/ipcMain\.handle\('zd:span:ready', \(e\) => \(fromMainZ\(e\) && span && span\.active\(\) \? spanBootEnd\(\) : false\)\);/.test(main));
    assert.ok(/const v = new WebContentsView\(\{ webPreferences: secureWebPreferences\(false\) \}\);/.test(main), 'no preload for the logo views');
    assert.ok(/v\.webContents\.on\('will-navigate', \(event\) => event\.preventDefault\(\)\);/.test(main));
    assert.ok(/v\.webContents\.setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\);/.test(main));
    const html = readFileSyncSafe('src/boot.html');
    assert.ok(!/<script/i.test(html), 'no script at all');
    assert.ok(html.includes(`content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"`));
    assert.ok(!/https?:\/\//.test(html.replace(/xmlns='http:\/\/www\.w3\.org\/2000\/svg'/g, '')), 'no network');
  });
  test('span: the bar asks only through its own page, for minimize or close', () => {
    const main = readFileSyncSafe('src/main.js');
    assert.ok(/if \(u\.protocol !== 'file:' \|\| path\.normalize\(fileURLToPath\(u\)\) !== path\.normalize\(TITLEBAR_FILE\)\) return null;/.test(main));
    assert.ok(/return what === 'minimize' \|\| what === 'close' \? what : null;/.test(main));
    assert.ok(/barView\.webContents\.on\('will-navigate', \(event, url\) => \{\n    event\.preventDefault\(\);\n    if \(!spanning/.test(main));
    const html = readFileSyncSafe('src/titlebar.html');
    assert.ok(html.includes('href="?do=minimize"') && html.includes('href="?do=close"'));
  });
  test('span: switching saves the choice and restarts once; the same mode does not restart', () => {
    const prefs = {};
    const { span, log } = mk(prefs);
    assert.equal(span.set(true).restarting, true);
    assert.equal(span.set(true).restarting, true);
    assert.equal(prefs.span, true);
    assert.equal(log.saved, 1);
    assert.equal(log.timers.length, 1, 'one restart only');
    log.timers[0]();
    assert.equal(log.restarts, 1);
    assert.equal(span.active(), false, 'this run keeps its mode');
    const again = mk({ span: true });
    assert.equal(again.span.set(true).restarting, false);
    assert.equal(again.log.timers.length, 0);
  });
  test('span: Mac and Wayland never span, even with the choice saved', () => {
    const { span, log } = mk({ span: true }, 'darwin');
    assert.deepEqual(span.get(), { supported: false, on: false, active: false });
    assert.equal(span.set(true).restarting, false);
    assert.equal(log.timers.length, 0);
    assert.equal(span.bounds(), null);
  });
  test('span: a bad answer from the page changes nothing', () => {
    const prefs = {};
    const { span, log } = mk(prefs);
    assert.equal(span.set('yes').restarting, false);
    assert.equal(prefs.span, undefined);
    assert.equal(log.saved, 0);
  });
  test('span: main turns off both extend ways and follows display changes', () => {
    const src = readFileSyncSafe('src/main.js');
    assert.ok(/if \(FULL && !span\.active\(\)\) startExtend\(\);/.test(src));
    assert.ok(/send: \(snap\) => \{\n\s+if \(span && span\.active\(\)\) fitSpan\(\);/.test(src));
    assert.ok(/p && p\.span === true/.test(src), 'only a real true turns it on');
    // A way out that does not need Z's page (it may be offline), and a restart never repeats one-time arguments.
    assert.ok(/const SPAN_OFF_ARG = '--one-display';/.test(src));
    assert.ok(/arguments: SPAN_OFF_ARG/.test(src), 'Windows taskbar menu entry');
    assert.ok(/if \(argv\.includes\(SPAN_OFF_ARG\) && span\) span\.set\(false\);/.test(src), 'from a second start');
    assert.ok(/loadPrefs\(\);\n\s+\/\/ `--one-display` at start/.test(src), 'at start, before any window');
    assert.ok(/app\.relaunch\(\{ args: restartArgs\(process\.argv\) \}\)/.test(src));
  });
  test('span: a restart drops the one-time arguments and keeps the rest', () => {
    const src = readFileSyncSafe('src/main.js');
    const m = src.match(/const ONCE_ARGS[\s\S]*?\n}\n/);
    assert.ok(m);
    const f = new Function('RESET_ARG', 'UPDATE_ARG', 'SPAN_OFF_ARG', 'AUTOSTART_ARG', 'signinLinkOf', `${m[0]}; return restartArgs;`)('--reset-permissions', '--check-updates', '--one-display', '--autostart', require('../src/browserSignin.js').linkOf);
    assert.deepEqual(f(['z.exe', '--reset-permissions', '--check-updates', '--one-display', '--autostart=on', '.', '--x', 'me.orvalen.z://signin?n=a&d=b']), ['.', '--x']);
  });
}

// ---------- the Windows key in full screen (api 9, O 27.11) ----------
{
  const { createWinKeys, isLeaveFullscreen, HOLD_WORLD } = require('../src/winKeys.js');
  const fakeContents = () => {
    const on = {};
    const runs = [];
    return {
      on: (ev, fn) => {
        on[ev] = fn;
      },
      emit: (ev, ...a) => on[ev] && on[ev](...a),
      isDestroyed: () => false,
      executeJavaScriptInIsolatedWorld: (world, scripts, gesture) => {
        runs.push({ world, code: scripts[0].code, gesture });
        return Promise.resolve(true);
      },
      runs,
    };
  };
  const make = (over = {}) => {
    const c = fakeContents();
    const st = { enabled: true, wanted: true, t: 0, timers: [] };
    const k = createWinKeys({
      platform: 'win32',
      enabled: () => st.enabled,
      wanted: () => st.wanted,
      contents: () => c,
      now: () => st.t,
      setTimeout: (fn) => {
        st.timers.push(fn);
        return st.timers.length;
      },
      clearTimeout: () => {},
      ...over,
    });
    k.attach(c);
    const flush = () => {
      const fns = st.timers.splice(0);
      for (const fn of fns) fn();
    };
    return { c, st, k, flush };
  };
  test('win keys: full screen holds the page (own world, with a gesture), leaving lets go', () => {
    const { c, st, k } = make();
    k.changed();
    assert.equal(c.runs.length, 1);
    assert.equal(c.runs[0].world, HOLD_WORLD);
    assert.equal(c.runs[0].gesture, true);
    assert.match(c.runs[0].code, /requestFullscreen/);
    c.emit('enter-html-full-screen');
    k.changed();
    assert.equal(c.runs.length, 1, 'already held: nothing again');
    st.enabled = false;
    k.changed();
    assert.match(c.runs[1].code, /exitFullscreen/);
    assert.match(c.runs[1].code, /for \(/, 'all the way out, also a video over the hold (Closure-old M2)');
  });
  test('win keys: hold, a video over it, the window leaves full screen: the page leaves full screen too', async () => {
    const { c, st, k } = make();
    k.changed();
    c.emit('enter-html-full-screen');
    await new Promise((r) => setImmediate(r));
    // a video goes full screen over the hold (Chromium sends no new event), then the window leaves full screen
    st.wanted = false;
    k.changed();
    assert.equal(c.runs.length, 2);
    assert.match(c.runs[1].code, /exitFullscreen/);
  });
  test("win keys: a video's own full screen in a windowed Z is never ended", () => {
    const { c, st, k } = make();
    st.wanted = false;
    c.emit('enter-html-full-screen'); // the video, not the hold
    k.changed();
    assert.equal(c.runs.length, 0);
    assert.equal(k.isOurs(), false);
  });
  test('win keys: only on Windows, only when wanted', () => {
    const mac = make({ platform: 'darwin' });
    mac.k.changed();
    assert.equal(mac.c.runs.length, 0);
    assert.equal(mac.k.supported, false);
    const out = make();
    out.st.wanted = false;
    out.k.changed();
    assert.equal(out.c.runs.length, 0, 'out of full screen: no hold');
  });
  test('win keys: a lost hold comes back, but never in a loop', () => {
    const { c, st, k, flush } = make();
    k.changed();
    for (let i = 0; i < 10; i++) {
      c.emit('enter-html-full-screen');
      c.emit('leave-html-full-screen');
      flush();
    }
    assert.equal(c.runs.length, 5, 'at most 5 tries in 10 seconds');
    st.t = 20000;
    k.changed();
    assert.equal(c.runs.length, 6, 'a real change starts again');
  });
  test('win keys: a new page starts without the hold and is held once it loads', () => {
    const { c, k, flush } = make();
    k.changed();
    c.emit('enter-html-full-screen');
    c.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    assert.equal(k.isHeld(), false);
    c.emit('did-finish-load');
    flush();
    assert.equal(c.runs.length, 2);
  });
  test('win keys: Ctrl+Alt+Esc is the way out, nothing else', () => {
    const k = (over) => ({ type: 'keyDown', key: 'Escape', control: true, alt: true, meta: false, shift: false, ...over });
    assert.equal(isLeaveFullscreen(k()), true);
    for (const bad of [k({ type: 'keyUp' }), k({ control: false }), k({ alt: false }), k({ meta: true }), k({ shift: true }), k({ key: 'Delete' })])
      assert.equal(isLeaveFullscreen(bad), false);
  });
  test('win keys: wired in main (Z window only, a quiet keyboard lock, Windows lock tells Z)', () => {
    const src = readFileSyncSafe('src/main.js');
    assert.ok(/winKeys\.attach\(zView\.webContents\);/.test(src));
    assert.ok(/wanted: \(\) =>\n\s+isFullscreen\(\) &&/.test(src), 'full screen, also in span mode (O 28.11)');
    assert.ok(/span\.setFull\(on\);[\s\S]{0,80}winKeys\.changed\(\);/.test(src), 'span full screen changes tell the hold');
    assert.ok(/function spanWindowOptions[\s\S]{0,300}fullscreenable: false/.test(src), 'span window never resizes for the hold');
  });
  test('win keys: on Windows full screen comes from the window events, not isFullScreen() inside them (O 28.11)', () => {
    const src = readFileSyncSafe('src/main.js');
    assert.ok(/windowFull = \(\) => \(process\.platform === 'win32' \? winFull : win\.isFullScreen\(\)\)/.test(src));
    assert.ok(/win\.on\('enter-full-screen', \(\) => \{\n\s+winFull = true;/.test(src), 'set first, before anything reads it');
    assert.ok(/win\.on\('leave-full-screen', \(\) => \{\n\s+winFull = false;/.test(src), 'cleared first');
    assert.ok(/winFull = FULL && !spanning;/.test(src), 'it opens in full screen');
    assert.ok(!/wanted: \(\) =>[\s\S]{0,200}win\.isFullScreen\(\)/.test(src), 'the hold never asks the window inside its event');
    assert.ok(/const isFullscreen = \(\) => [^\n]*span\.full\(\) : windowFull\(\)/.test(src));
    assert.ok(/cfg\.isAppUrl\(zView\.webContents\.getURL\(\)\)/.test(src), 'never the offline page');
    assert.ok(/powerMonitor\.on\('lock-screen'/.test(src));
    assert.ok(/p && p\.winKeys === false/.test(src), 'only a real false turns it off');
    const { QUIET, createPermissions } = require('../src/permissions.js');
    assert.ok(QUIET.has('keyboardLock'));
    const perms = createPermissions({ store: { get: () => undefined, set: () => {}, clear: () => {} }, ask: () => true });
    assert.equal(perms.check('https://orvalen.me/', 'keyboardLock'), true, "Z's own page");
    assert.equal(perms.check('https://evil.example/', 'keyboardLock'), false, 'any other page');
    assert.equal(perms.check('https://x.workers.dev/', 'keyboardLock', {}, 'https://orvalen.me/'), false, 'an app frame inside Z');
  });
  test('pointer lock: a game frame inside Z keeps the mouse; a frame on another top page and other quiet asks stay refused (O 18.12)', async () => {
    const { FRAME_QUIET, createPermissions } = require('../src/permissions.js');
    assert.deepEqual([...FRAME_QUIET], ['pointerLock'], 'only pointer lock');
    let asked = 0;
    const perms = createPermissions({ store: { get: () => undefined, set: () => {}, clear: () => {} }, ask: () => { asked++; return true; } });
    const GAME = 'https://game.example.workers.dev/';
    assert.equal(perms.check(GAME, 'pointerLock', {}, 'https://orvalen.me/'), true, 'a frame inside Z');
    assert.equal(await perms.request(GAME, 'pointerLock', {}, 'https://orvalen.me/'), true, 'a frame inside Z');
    assert.equal(await perms.request('https://orvalen.me/', 'pointerLock', {}), true, "Z's own page");
    assert.equal(await perms.request(GAME, 'pointerLock', {}, 'https://evil.example/'), false, 'a frame on another top page');
    assert.equal(await perms.request(GAME, 'pointerLock', {}), false, 'the game as a top page');
    for (const q of ['notifications', 'fullscreen', 'clipboard-sanitized-write', 'keyboardLock', 'display-capture'])
      assert.equal(await perms.request(GAME, q, {}, 'https://orvalen.me/'), false, q);
    assert.equal(asked, 0, 'never a dialog');
  });
}

function readFileSyncSafe(f) {
  return require('node:fs').readFileSync(f, 'utf8');
}

// ---------- the page's errors, kept on this computer (O 29.11) ----------
{
  const { createErrorLog, redact, MAX_LINE, MAX_PER_MINUTE } = require('../src/errorLog.js');
  const fsx = require('node:fs');
  const os = require('node:os');
  const pathx = require('node:path');
  test('error log: only errors, one line each, bounded, on this computer only', () => {
    const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'zerr-'));
    const log = createErrorLog({ fs: fsx, path: pathx, dir, now: () => new Date('2026-11-29T12:00:00Z'), maxBytes: 300 });
    assert.equal(log.consoleMessage({ level: 'info', message: 'hello' }), false, 'info is not kept');
    assert.equal(log.consoleMessage({ level: 'warning', message: 'w' }), false, 'warnings are not kept');
    assert.equal(log.consoleMessage({ level: 'error', message: '[boundary:root] TypeError: x\n    at Dock', sourceId: 'https://orvalen.me/a.js', lineNumber: 7 }), true);
    const first = fsx.readFileSync(log.file, 'utf8');
    assert.equal(first.split('\n').filter(Boolean).length, 1, 'one line');
    assert.ok(first.startsWith('2026-11-29T12:00:00.000Z error [boundary:root] TypeError: x ⏎     at Dock @https://orvalen.me/a.js:7'));
    log.processGone({ reason: 'crashed', exitCode: 3 });
    assert.ok(/ gone page process crashed 3\n$/.test(fsx.readFileSync(log.file, 'utf8')));
    // past the limit, the older lines move to errors.1.log and a new file starts
    for (let i = 0; i < 6; i++) log.write('error', 'x'.repeat(80));
    assert.ok(fsx.existsSync(pathx.join(dir, 'errors.1.log')));
    assert.ok(fsx.statSync(log.file).size < 300 + MAX_LINE);
    // a long message is cut
    log.write('error', 'y'.repeat(MAX_LINE * 2));
    assert.ok(fsx.readFileSync(log.file, 'utf8').split('\n').every((l) => l.length <= MAX_LINE + 40));
    fsx.rmSync(dir, { recursive: true, force: true });
  });
  test('error log: sign-in secrets never reach the file, and a storm writes one dropped line (Closure S1, S2)', () => {
    const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'zerr-'));
    let t = Date.parse('2026-11-29T12:00:00Z');
    const log = createErrorLog({ fs: fsx, path: pathx, dir, now: () => new Date(t) });
    log.consoleMessage({ level: 'error', message: 'GET https://x.base44.app/api?access_token=eyJabc.def&x=1 failed, Authorization: Bearer eyJ.zzz key=sk_live_9', sourceId: 'https://orvalen.me/app.js?access_token=eyJsecret#h', lineNumber: 3 });
    const one = fsx.readFileSync(log.file, 'utf8');
    assert.ok(!/eyJ|sk_live/.test(one), 'no token in the file');
    assert.ok(/access_token=\[redacted\]&x=1/.test(one) && /Bearer \[redacted\]/.test(one) && /key=\[redacted\]/.test(one));
    assert.ok(/ @https:\/\/orvalen\.me\/app\.js:3\n$/.test(one), 'the script address without query or hash');
    assert.equal(redact('token=abc'), 'token=[redacted]');
    // 30 a minute, the rest counted and told once in the next minute
    for (let i = 0; i < 100; i++) log.write('error', 'loop ' + i);
    const lines = () => fsx.readFileSync(log.file, 'utf8').split('\n').filter(Boolean);
    assert.equal(lines().length, MAX_PER_MINUTE);
    t += 60000;
    log.write('error', 'next minute');
    const tail = lines().slice(-2);
    assert.ok(/ dropped 71 more in the minute before$/.test(tail[0]), tail[0]);
    assert.ok(/ error next minute$/.test(tail[1]));
    fsx.rmSync(dir, { recursive: true, force: true });
  });
  test('error log: only Z\'s own top frame, no control characters, tokens in JSON or alone (Audit S2, N3; Closure N1)', () => {
    const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'zerr-'));
    const log = createErrorLog({ fs: fsx, path: pathx, dir });
    const handlers = {};
    const main = { parent: null };
    const wc = { mainFrame: main, on: (ev, fn) => (handlers[ev] = fn) };
    log.attach(wc);
    handlers['console-message']({ level: 'error', message: 'from an app frame', frame: { parent: main } });
    assert.equal(fsx.existsSync(log.file), false, 'a frame inside Z is not Z');
    handlers['console-message']({ level: 'error', message: 'zero\u0000esc\u001b[31mred\u2028sep', frame: main });
    const line = fsx.readFileSync(log.file, 'utf8');
    assert.ok(!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(line.replace(/\n$/, '')), 'no control characters');
    assert.equal(redact('{"access_token":"abc.def","x":1}'), '{"access_token":"[redacted]","x":1}');
    assert.equal(redact('jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.sig-1 here'), 'jwt [redacted] here');
    fsx.rmSync(dir, { recursive: true, force: true });
  });
  test('error log: a crash is written even in a storm, and more token shapes are hidden (Audit S2, S3 on r2)', () => {
    const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'zerr-'));
    const log = createErrorLog({ fs: fsx, path: pathx, dir, now: () => new Date('2026-11-29T12:00:00Z') });
    for (let i = 0; i < 40; i++) log.write('error', 'loop');
    assert.equal(log.processGone({ reason: 'crashed', exitCode: 1 }), true);
    const tail = fsx.readFileSync(log.file, 'utf8').split('\n').filter(Boolean).slice(-2);
    assert.ok(/ dropped 10 more in the minute before$/.test(tail[0]), tail[0]);
    assert.ok(/ gone page process crashed 1$/.test(tail[1]));
    for (const [raw, safe] of [
      ['token: eyJabcdefgh.x.y', 'token: [redacted]'],
      ['x-api-key: sk_live_123', 'x-api-key: [redacted]'],
      ['Authorization=Bearer%20abc.def', 'Authorization=Bearer%20[redacted]'],
      ["{'apiKey': 'k1'}", "{'apiKey': '[redacted]'}"],
      ['ok text stays', 'ok text stays'],
      ['status code: 404', 'status code: 404'],
      ['/auth?code=abc&state=1', '/auth?code=[redacted]&state=1'],
    ]) assert.equal(redact(raw), safe, raw);
    fsx.rmSync(dir, { recursive: true, force: true });
  });
  test('error log: a failed write never throws', () => {
    const broken = { mkdirSync() { throw new Error('no disk'); } };
    const log = createErrorLog({ fs: broken, path: pathx, dir: '/nope' });
    assert.equal(log.write('error', 'x'), false);
  });
  test('error log: attached to Z\'s page, kept in userData/logs, and the module sends nothing', () => {
    const main = readFileSyncSafe('src/main.js');
    assert.ok(/errorLog = createErrorLog\(\{ fs, path, dir: path\.join\(app\.getPath\('userData'\), 'logs'\) \}\);\n  errorLog\.attach\(zView\.webContents\);/.test(main));
    const src = readFileSyncSafe('src/errorLog.js');
    assert.ok(!/require\('(node:)?(https?|net|electron)'\)|fetch\(|ipc/.test(src), 'no network, no IPC');
  });
}

// ---------- "Z was updated successfully": once, on the first start after an update (O 29.11) ----------
test('updated: only the first start of a newer version, and an older Z that kept no version counts as an update', () => {
  const { isNewer, justUpdated } = require('../src/updated.js');
  assert.ok(isNewer('0.4.10', '0.4.9') && isNewer('1.0.0', '0.9.99') && !isNewer('0.4.9', '0.4.9') && !isNewer('0.4.8', '0.4.9'));
  assert.ok(!isNewer('x', '0.4.9') && !isNewer('0.4.10', '') && !isNewer('0.4.10-beta', '0.4.9'));
  assert.equal(justUpdated({ prev: '0.4.9', cur: '0.4.10', had: true }), true);
  assert.equal(justUpdated({ prev: '0.4.10', cur: '0.4.10', had: true }), false, 'the same version: never again');
  assert.equal(justUpdated({ prev: '0.4.11', cur: '0.4.10', had: true }), false, 'an older version back: nothing');
  assert.equal(justUpdated({ prev: null, cur: '0.4.10', had: true }), true, 'Z 0.4.9 and older kept no version');
  assert.equal(justUpdated({ prev: null, cur: '0.4.10', had: false }), false, 'a first install says nothing');
  assert.equal(justUpdated({ prev: '0.4.9', cur: 'bad', had: true }), false);
});
test('updated: this version\'s lines from the notes packed in the app, in the person\'s language, plain and short', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { updatedNotes, updatedName } = require('../src/updated.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zu-'));
  const many = Array.from({ length: 12 }, (_, i) => `line ${i}`);
  fs.writeFileSync(path.join(dir, '9.9.9.json'), JSON.stringify({ en: ['new en'], he: ['חדש', 'a\u0007`b'], fixes: { en: many, ru: ['fix ru'] } }));
  assert.deepEqual(updatedNotes('9.9.9', 'he', dir), { n: ['חדש', 'a b'], f: many.slice(0, 8) });
  assert.deepEqual(updatedNotes('9.9.9', 'ru', dir), { n: ['new en'], f: ['fix ru'] });
  assert.deepEqual(updatedNotes('9.9.8', 'en', dir), { n: [], f: [] }, 'no file: the card without lines');
  assert.deepEqual(updatedNotes('../x', 'en', dir), { n: [], f: [] }, 'only a plain version names a file');
  fs.writeFileSync(path.join(dir, '9.9.7.json'), '{broken');
  assert.deepEqual(updatedNotes('9.9.7', 'en', dir), { n: [], f: [] });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(updatedName('DNA', '0.4.10'), 'Z - DNA · 0.4.10');
  assert.equal(updatedName('', '0.4.10'), 'Z · 0.4.10');
  assert.equal(updatedName('<b>DNA</b>', '0.4.10'), 'Z - bDNAb · 0.4.10');
  const pkg = require('../package.json');
  assert.ok(pkg.build.files.includes('notes/**/*'), 'the notes are packed in the app');
});
test('updated: the card asks only with its own page and "ok"', () => {
  const { updatedAction } = require('../src/navGuard.js');
  const { pathToFileURL } = require('node:url');
  const path = require('node:path');
  const file = path.resolve('src/updated.html');
  const url = pathToFileURL(file).href;
  assert.equal(updatedAction(`${url}?do=ok`, file), 'ok');
  assert.equal(updatedAction(`${url}?do=later`, file), null);
  assert.equal(updatedAction(`${url}`, file), null);
  assert.equal(updatedAction(`${pathToFileURL(path.resolve('src/notice.html')).href}?do=ok`, file), null);
  assert.equal(updatedAction('https://orvalen.me/?do=ok', file), null);
});
test('updated: once (written down when it shows), only while Z is open, before the update notice, one button', () => {
  const main = readFileSyncSafe('src/main.js');
  const words = require('../src/i18n.js').STRINGS;
  for (const l of Object.keys(words)) for (const k of ['zuTitle', 'zuBody', 'zuFixes', 'zuKeep', 'zuGo', 'ulNotes']) assert.ok(words[l][k], `${l}.${k}`);
  assert.ok(/function updatedAllowed\(\) \{[\s\S]*?spanBooting\) return false;\n\s+return lockMirror\.get\(\)\.locked === false;\n\}/.test(main), 'never over the lock or a loading Z');
  assert.ok(/function noticeAllowed\(\) \{\n\s+if \(!noticeFor \|\| updatedFor \|\|/.test(main), 'the update notice waits for it');
  assert.ok(/function syncNotice\(\) \{\n\s+syncUpdated\(\);/.test(main), 'follows the lock, the page and the layout');
  assert.ok(/function makeUpdated\(\) \{[\s\S]*?if \(prefs\.lastRun !== v\) \{\n\s+prefs\.lastRun = v;[^\n]*\n\s+savePrefs\(\);/.test(main), 'written down as it shows');
  assert.ok(/if \(app\.isPackaged && justUpdated\(\{ prev: prefs\.lastRun, cur: app\.getVersion\(\), had: prefsHad \}\)\) updatedFor = app\.getVersion\(\);/.test(main));
  assert.ok(/hideNotice\(\);\n\s+hideUpdated\(\);/.test(main), 'goes with a new page and a closed window');
  assert.ok(/if \(!updatedReady\) return updatedView\.setVisible\(false\);/.test(main) && /updatedView\.setVisible\(false\); \/\/ until its page has loaded/.test(main), 'shown only once its page loaded');
  assert.ok(/wc\.on\('did-fail-load', giveUp\);\n\s+wc\.on\('render-process-gone', giveUp\);/.test(main) && /const giveUp = \(\) => \{[\s\S]*?updatedFor = null;\n\s+hideUpdated\(\);\n\s+syncNotice\(\);/.test(main), 'a failed page or a crash leaves no layer over Z (Audit-2 S1)');
  assert.equal((main.match(/hideUpdated\(\);/g) || []).length >= 3, true);
  const html = readFileSyncSafe('src/updated.html');
  assert.equal((html.match(/<button/g) || []).length, 1, 'one button');
  assert.ok(/e\.key === 'Escape'\) e\.preventDefault\(\)/.test(html) && /li\.textContent = l/.test(html) && !/innerHTML/.test(html));
});

// ---------- layer 3: Z Setup shows the install from 10% (O 29.11) ----------
test('hand-over: only the arguments Z Setup accepts, or none', () => {
  const { setupArgs } = require('../src/handover.js');
  const ok = { version: '0.4.11', lang: 'he', dark: true, name: 'Z - DNA · 0.4.11', rect: { x: -1920, y: 0, width: 1920.4, height: 1080 }, ready: 'C:\\T\\ZSetup\\ready-7' };
  assert.deepEqual(setupArgs(ok), ['--update', '--version', '0.4.11', '--lang', 'he', '--dark', '1', '--name', 'Z - DNA · 0.4.11', '--rect', '-1920,0,1920,1080', '--ready', 'C:\\T\\ZSetup\\ready-7']);
  assert.equal(setupArgs({ ...ok, version: '0.4.11-beta' }), null);
  assert.equal(setupArgs({ ...ok, lang: 'fr' }), null);
  assert.equal(setupArgs({ ...ok, name: 'Z "x"' }), null);
  assert.equal(setupArgs({ ...ok, rect: null }), null);
  assert.equal(setupArgs({ ...ok, rect: { x: 0, y: 0, width: 100, height: 100 } }), null);
  assert.equal(setupArgs({ ...ok, dark: false })[6], '0');
});
test('hand-over: copies Z Setup to temp, starts it, and waits only until its window says it is up', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createHandOver } = require('../src/handover.js');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zho-'));
  const res = path.join(base, 'res');
  fs.mkdirSync(res);
  fs.writeFileSync(path.join(res, 'ZSetup.exe'), 'MZ');
  fs.mkdirSync(path.join(base, 'tmp', 'ZSetup'), { recursive: true });
  fs.writeFileSync(path.join(base, 'tmp', 'ZSetup', 'ZSetup-update-1.exe'), 'old');
  fs.writeFileSync(path.join(base, 'tmp', 'ZSetup', 'back-7'), '');
  const calls = [];
  const info = { lang: 'en', dark: false, name: 'Z - DNA · 0.4.11', rect: { x: 0, y: 0, width: 1920, height: 1080 } };
  const make = (over) =>
    createHandOver({ platform: 'win32', packaged: true, resourcesPath: res, tempDir: () => path.join(base, 'tmp'), pid: 42, fs, sleep: async () => {}, ...over });
  const up = make({
    spawn: (exe, args, opts) => {
      calls.push({ exe, args, opts });
      fs.writeFileSync(args[args.indexOf('--ready') + 1], '');
      return { on() {}, unref() {} };
    },
  });
  assert.equal(await up('0.4.11', info), true);
  const dir = path.join(base, 'tmp', 'ZSetup');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].exe, path.join(dir, 'ZSetup-update-42.exe'), 'runs from temp, never from Z\'s folder');
  assert.ok(fs.existsSync(calls[0].exe) && calls[0].opts.detached === true);
  assert.ok(!fs.existsSync(path.join(dir, 'ZSetup-update-1.exe')), 'an earlier copy is removed');
  assert.ok(!fs.existsSync(path.join(dir, 'back-7')), "an earlier update's back file is removed");
  // Z back on its own: the file Z Setup closes on, next to "ready" (installer/start.go backPath, Audit-2 F1 on #56)
  require('../src/handover.js').tellBack({ tempDir: () => path.join(base, 'tmp'), pid: 42, fs });
  assert.ok(fs.existsSync(path.join(dir, 'back-42')));
  require('../src/handover.js').tellBack({ tempDir: () => path.join(base, 'nope'), pid: 42, fs }); // no folder: quiet
  assert.equal(calls[0].args[calls[0].args.indexOf('--ready') + 1], path.join(dir, 'ready-42'), 'the answer sits next to the copy');
  let steps = 0;
  const silent = make({ spawn: () => ({ on() {}, unref() {} }), sleep: async () => { steps++; } });
  assert.equal(await silent('0.4.11', info), false, 'no answer: installs as before');
  assert.equal(steps, 50, 'at most 5 seconds');
  assert.equal(await make({ spawn: () => { throw new Error('blocked'); } })('0.4.11', info), false, 'cannot start: installs as before');
  assert.equal(await make({ platform: 'linux', spawn: () => assert.fail('only Windows') })('0.4.11', info), false);
  assert.equal(await make({ packaged: false, spawn: () => assert.fail('only the installed app') })('0.4.11', info), false);
  fs.rmSync(path.join(res, 'ZSetup.exe'));
  assert.equal(await make({ spawn: () => assert.fail('no copy, nothing to start') })('0.4.11', info), false);
  fs.rmSync(base, { recursive: true, force: true });
});
test("Babi's update (O 28.12): the same hand-over with Babi Setup, in Babi's own folder, over Babi's window, no minimum", async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createHandOver, tellBack, setupDir } = require('../src/handover.js');
  const { waitForSetup, tellBooted } = require('../src/setuphold.js');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zhb-'));
  const res = path.join(base, 'res');
  fs.mkdirSync(res);
  fs.writeFileSync(path.join(res, 'BabiSetup.exe'), 'MZ');
  fs.writeFileSync(path.join(res, 'ZSetup.exe'), 'MZ');
  fs.mkdirSync(path.join(base, 'tmp', 'BabiSetup'), { recursive: true });
  fs.mkdirSync(path.join(base, 'tmp', 'ZSetup'), { recursive: true });
  fs.writeFileSync(path.join(base, 'tmp', 'BabiSetup', 'BabiSetup-update-1.exe'), 'old');
  fs.writeFileSync(path.join(base, 'tmp', 'ZSetup', 'ZSetup-update-1.exe'), 'z');
  const calls = [];
  const up = createHandOver({ platform: 'win32', packaged: true, resourcesPath: res, tempDir: () => path.join(base, 'tmp'), pid: 42, fs, sleep: async () => {}, setup: 'BabiSetup',
    spawn: (exe, args) => { calls.push({ exe, args }); fs.writeFileSync(args[args.indexOf('--ready') + 1], ''); return { on() {}, unref() {} }; } });
  const info = { lang: 'he', dark: true, name: 'Babi · 0.1.8', rect: { x: 200, y: 120, width: 1100, height: 760 } };
  assert.equal(await up('0.1.8', info), true);
  const dir = path.join(base, 'tmp', 'BabiSetup');
  assert.equal(calls[0].exe, path.join(dir, 'BabiSetup-update-42.exe'), "Babi Setup runs from Babi's own temp folder");
  assert.ok(calls[0].args.includes('200,120,1100,760'), "over Babi's window, not the whole display");
  assert.ok(!fs.existsSync(path.join(dir, 'BabiSetup-update-1.exe')), "Babi's earlier copy is removed");
  assert.ok(fs.existsSync(path.join(base, 'tmp', 'ZSetup', 'ZSetup-update-1.exe')), "Z's folder is never touched");
  tellBack({ tempDir: () => path.join(base, 'tmp'), pid: 42, fs, setup: 'BabiSetup' });
  assert.ok(fs.existsSync(path.join(dir, 'back-42')));
  tellBooted({ tempDir: () => path.join(base, 'tmp'), pid: 43, fs, setup: 'BabiSetup' });
  assert.ok(fs.existsSync(path.join(dir, 'booted-43')) && !fs.existsSync(path.join(base, 'tmp', 'ZSetup', 'booted-43')));
  // the new Babi waits for Babi Setup's hold, never for Z Setup's
  fs.writeFileSync(path.join(base, 'tmp', 'ZSetup', 'hold'), String(process.pid));
  assert.equal(await waitForSetup({ platform: 'win32', packaged: true, tempDir: () => path.join(base, 'tmp'), pid: 43, fs, setup: 'BabiSetup', sleep: async () => {} }), 'none');
  let n = 0;
  fs.writeFileSync(path.join(dir, 'hold'), String(process.pid));
  const held = await waitForSetup({ platform: 'win32', packaged: true, tempDir: () => path.join(base, 'tmp'), pid: 43, fs, setup: 'BabiSetup',
    sleep: async () => { if (++n === 3) fs.rmSync(path.join(dir, 'hold')); } });
  assert.equal(held, 'waited');
  // only <Product>Setup names: nothing else becomes a folder or a program name
  for (const bad of ['', 'Setup', '../ZSetup', 'Z Setup', 'BabiSetup.exe', 'Babi']) assert.equal(setupDir('/t', bad), null, bad);
  assert.equal(await createHandOver({ platform: 'win32', packaged: true, resourcesPath: res, tempDir: () => path.join(base, 'tmp'), pid: 44, fs, sleep: async () => {}, setup: '../x', spawn: () => assert.fail('bad name') })('0.1.8', info), false);
  fs.rmSync(base, { recursive: true, force: true });
  // main.js: one name per product, a normal window's own place, its own day or night
  const main = readFileSyncSafe('src/main.js');
  assert.ok(main.includes('const SETUP = `${product.name}Setup`;') && main.includes('setup: SETUP,'));
  assert.ok(/if \(!FULL && win && !win\.isDestroyed\(\)\) \{\n\s+\/\/[^\n]*\n\s+const b = win\.isMinimized\(\) && typeof win\.getNormalBounds === 'function' \? win\.getNormalBounds\(\) : win\.getBounds\(\);\n\s+return typeof screen\.dipToScreenRect === 'function' \? screen\.dipToScreenRect\(win, b\) : b;/.test(main), "Babi's window, in screen pixels");
  assert.ok(main.includes('fs, setup: SETUP, log:'), 'the new app waits for its own Setup');
  // no preload in Babi: its view's first finished page (its start screen) tells Babi Setup, from the main process
  assert.ok(/function tellSetupWhenPainted\(\) \{\n\s+paintForSetup = true;\n\s+if \(!FULL\) return;/.test(main), "Babi never waits for the preload's word");
  assert.ok(/function paintedFromMain\(wc\) \{\n\s+if \(FULL \|\| !paintForSetup\) return;\n\s+wc\.once\('did-finish-load', \(\) => setTimeout\(\(\) => !wc\.isDestroyed\(\) && setupPainted\(wc\), 100\)\);/.test(main));
  assert.ok(/if \(hold\) paintedFromMain\(hold\.view\.webContents\);/.test(main), "hooked on the start screen's view (Babi 0.1.9), before its first page");
  assert.ok(/function setupPainted\(wc\) \{\n\s+const tell = \(\) => \{\n\s+tellBooted\([^\n]+\n\s+paintForSetup = false;\n\s+if \(!wc\.isDestroyed\(\)\) wc\.setBackgroundThrottling\(true\);/.test(main), 'throttling back on after the word');
  // Babi carries its copy (build-setup.mjs makes it, collect-windows.mjs requires it)
  assert.ok(readFileSyncSafe('scripts/build-setup.mjs').includes("copyFileSync(out, join(root, 'build', `${p.id}setup`, `${p.name}Setup.exe`));"));
  assert.ok(readFileSyncSafe('scripts/collect-windows.mjs').includes("join('build', `${p.id}setup`, `${N}Setup.exe`)"));
  // the Go side: Babi Setup's update screen, Babi's own updater folder and the page in Babi's look and words
  const uw = readFileSyncSafe('installer/update_windows.go');
  assert.ok(uw.includes('Title:  prod.Name,') && uw.includes('Min:     prod.UpdateMin,') && uw.includes('filepath.Join(base, prod.UpdaterDir, "pending")') && uw.includes('w.Init("window.zsProduct=" + jsString(prod.ID))'));
  const ui = readFileSyncSafe('installer/ui/update.html');
  assert.ok(ui.indexOf('window.zsProduct') < ui.indexOf('<style>'), 'Babi before the first paint');
  for (const l of ['he', 'en', 'es', 'ar', 'ru']) assert.ok(new RegExp(`\\n    ${l}: \\{ open: '[^']*Babi[^']*', lateSub: '[^']*Babi`).test(ui), `Babi words in ${l}`);
});
test("Babi 0.1.9 (O 28.12, keep the B): the start screen stays over the page until it is drawn, then goes", async () => {
  const { EventEmitter } = await import('node:events');
  const { createBootHold, AFTER_LOAD_MS, MAX_MS, FADE_MS, READY_STEP_MS } = require('../src/bootHold.js');
  const make = (mark = () => '') => {
    const q = [];
    const timers = { setTimeout: (f, ms) => { const t = { f, ms, on: true }; q.push(t); return t; }, clearTimeout: (t) => { if (t) t.on = false; } };
    const run = (ms) => { for (const t of q.filter((x) => x.on && x.ms === ms)) { t.on = false; t.f(); } };
    const kids = [];
    const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, getContentBounds: () => ({ x: 9, y: 9, width: 800, height: 600 }),
      contentView: { children: kids, addChildView: (v, i) => (i === undefined ? kids.push(v) : kids.splice(i, 0, v)), removeChildView: (v) => kids.splice(kids.indexOf(v), 1) } });
    const css = [];
    let loaded = null, closed = false, bounds = null, bg = null;
    class View { constructor() { this.webContents = { loadFile: async (f, o) => { loaded = { f, o }; }, insertCSS: async (c) => css.push(c), isDestroyed: () => closed, close: () => { closed = true; }, isFocused: () => true }; }
      setBackgroundColor(c) { bg = c; } setBounds(b) { bounds = b; } }
    const page = Object.assign(new EventEmitter(), { url: 'https://babi.chat/', focused: 0, focus() { this.focused++; }, isDestroyed: () => false, getURL() { return this.url; }, executeJavaScriptInIsolatedWorld: async (w, code) => mark(w, code) });
    const bar = { bar: true };
    kids.push({ page: true }, bar);
    const hold = createBootHold({ WebContentsView: View, win, page, below: bar, file: '/x/boot-babi.html', hash: 'day', ground: '#ecebe8', webPreferences: {}, isReadyColor: (c) => /^#(1c1b1a|ecebe8)$/i.test(c), timers });
    return { hold, win, page, kids, css, run, q, get loaded() { return loaded; }, get closed() { return closed; }, get bounds() { return bounds; }, get bg() { return bg; } };
  };
  const tick = () => new Promise((r) => setImmediate(r));
  // over the page, under the bar, the whole content, in Babi's ground, at #day
  let h = make();
  assert.equal(h.kids.indexOf(h.hold.view), 1, 'between the page and the bar');
  assert.deepEqual(h.bounds, { x: 0, y: 0, width: 800, height: 600 });
  assert.equal(h.bg, '#ecebe8');
  assert.deepEqual(h.loaded, { f: '/x/boot-babi.html', o: { hash: 'day' } });
  // the bar colour of the contract: fades, then the view is removed and closed
  h.page.emit('did-change-theme-color', {}, '#ECEBE8');
  assert.equal(h.hold.active(), false);
  assert.equal(h.bg, '#00000000');
  assert.ok(h.css[0].includes('opacity:0'));
  assert.ok(h.kids.includes(h.hold.view), 'still there while it fades');
  h.run(FADE_MS + 40);
  assert.ok(!h.kids.includes(h.hold.view) && h.closed);
  assert.equal(h.page.focused, 1, 'the keyboard goes back to the page');
  // another colour (a site's brand colour) says nothing
  h = make();
  h.page.emit('did-change-theme-color', {}, '#ff780b');
  assert.equal(h.hold.active(), true);
  // the root's mark after the load (the colour may never change): read in an isolated world, again until it is there
  let reads = 0;
  h = make((w, code) => { reads++; assert.ok(w > 0 && /data-bc-appbar/.test(code[0].code)); return reads < 3 ? '' : 'light'; });
  h.page.emit('did-finish-load');
  await tick();
  assert.equal(h.hold.active(), true);
  h.run(READY_STEP_MS); await tick();
  h.run(READY_STEP_MS); await tick();
  assert.equal(h.hold.active(), false, 'goes with the mark');
  // a page that never says it: AFTER_LOAD_MS after its load; and MAX_MS in all
  h = make();
  h.page.emit('did-finish-load');
  await tick();
  h.run(AFTER_LOAD_MS);
  assert.equal(h.hold.active(), false);
  h = make();
  h.run(MAX_MS);
  assert.equal(h.hold.active(), false);
  // the app's own pages (update screen, offline page) start in the start screen's look: at once
  h = make();
  h.page.url = 'file:///x/update.html?mark=babi';
  h.page.emit('did-finish-load');
  assert.equal(h.hold.active(), false);
  // a failed load or a gone page never leaves it up; a failed sub-frame does nothing
  h = make();
  h.page.emit('did-fail-load', {}, -2, 'x', 'https://a/', false);
  assert.equal(h.hold.active(), true);
  h.page.emit('did-fail-load', {}, -3, 'x', 'https://babi.chat/', true);
  assert.equal(h.hold.active(), true, 'a replaced load (-3) is not a failure');
  h.page.emit('did-fail-load', {}, -2, 'x', 'https://babi.chat/', true);
  assert.equal(h.hold.active(), false);
  h = make();
  h.page.emit('render-process-gone');
  assert.equal(h.hold.active(), false);
  // the window resizes: the view follows; the window closes: removed
  h = make();
  h.win.getContentBounds = () => ({ width: 1000, height: 700 });
  h.win.emit('resize');
  assert.deepEqual(h.bounds, { x: 0, y: 0, width: 1000, height: 700 });
  h.win.emit('closed');
  assert.ok(h.closed);
  // main.js: Babi only; the window shows with its start screen; Babi Setup waits for that first frame; Z unchanged
  const main = readFileSyncSafe('src/main.js');
  assert.ok(main.includes('const hold = FULL\n    ? null\n    : createBootHold({'));
  assert.ok(main.includes('isReadyColor: (c) => babiBar.barNightOf(c) !== null,') && main.includes('below: barView,'));
  assert.ok(main.includes('if (hold) paintedFromMain(hold.view.webContents);'));
  assert.ok(main.includes('if (zView && zView.webContents !== wc && !zView.webContents.isDestroyed()) zView.webContents.setBackgroundThrottling(true);'), "Babi's page throttled again after Babi Setup's word");
  assert.ok(main.includes("if (hold) hold.view.webContents.once('did-finish-load', show);"));
  assert.ok(main.includes('  if (FULL) zView.webContents.loadFile(BOOT_FILE);'), "Z's boot screen as before; Babi's is the hold");
});
test('install screen minimum: the new Z waits while Z Setup holds, never for a screen that is gone (O 29.11)', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { waitForSetup, WAIT_MAX_MS, HOLD_STALE_MS } = require('../src/setuphold.js');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zhold-'));
  const dir = path.join(base, 'ZSetup');
  fs.mkdirSync(dir);
  const hold = path.join(dir, 'hold');
  let t = Date.now();
  const opts = (over = {}) => ({ platform: 'win32', packaged: true, tempDir: () => base, pid: 42, fs, alive: (n) => n === 777, now: () => t, ...over });
  assert.equal(await waitForSetup(opts({ sleep: async () => assert.fail('no hold: no wait') })), 'none');
  fs.writeFileSync(hold, '777');
  let steps = 0;
  const seen = [];
  const r = await waitForSetup(opts({ sleep: async (ms) => { steps++; t += ms; seen.push(fs.existsSync(path.join(dir, 'waiting-42'))); if (steps === 8) fs.rmSync(hold); } }));
  assert.equal(r, 'waited');
  assert.equal(steps, 8, 'goes on the moment the hold is gone');
  assert.ok(seen.every(Boolean), 'Z Setup sees that Z waits');
  assert.ok(!fs.existsSync(path.join(dir, 'waiting-42')), 'and the mark goes when Z goes on');
  fs.writeFileSync(hold, '777');
  steps = 0;
  const start = t;
  await waitForSetup(opts({ sleep: async (ms) => { steps++; t += ms; } }));
  assert.ok(t - start >= WAIT_MAX_MS && t - start < WAIT_MAX_MS + 1000, 'a hold that never goes: Z goes on after the cap');
  assert.equal(await waitForSetup(opts({ alive: () => false, sleep: async () => assert.fail('dead holder') })), 'none', 'Z Setup ended: no wait');
  fs.writeFileSync(hold, 'abc');
  assert.equal(await waitForSetup(opts({ sleep: async () => assert.fail('bad hold') })), 'none');
  fs.writeFileSync(hold, '777');
  assert.equal(await waitForSetup(opts({ now: () => Date.now() + HOLD_STALE_MS + 1000, sleep: async () => assert.fail('stale') })), 'none', 'a left-over hold');
  assert.equal(await waitForSetup(opts({ platform: 'linux' })), 'none');
  assert.equal(await waitForSetup(opts({ packaged: false })), 'none');
  assert.equal(await waitForSetup(opts({ tempDir: () => { throw new Error('x'); } })), 'none', 'never throws');
  fs.rmSync(base, { recursive: true, force: true });
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/app\.whenReady\(\)\.then\(async \(\) => \{\n(\s+\/\/[^\n]*\n)?\s+const held = await waitForSetup\(\{ platform: process\.platform, packaged: app\.isPackaged, tempDir: \(\) => app\.getPath\('temp'\), pid: process\.pid, fs,/.test(main), 'before any window of Z');
  assert.ok(readFileSyncSafe('src/handover.js').includes('/^(ready|back|waiting|booted)-\\d+$/'), "an earlier update's marks are cleaned");
  // the new Z tells Z Setup when its first frame is drawn, only after it waited, only from Z's own view (Closure-old M1)
  const { tellBooted } = require('../src/setuphold.js');
  const b2 = fs.mkdtempSync(path.join(os.tmpdir(), 'zboot-'));
  fs.mkdirSync(path.join(b2, 'ZSetup'));
  tellBooted({ tempDir: () => b2, pid: 42, fs });
  assert.ok(fs.existsSync(path.join(b2, 'ZSetup', 'booted-42')));
  tellBooted({ tempDir: () => path.join(b2, 'nope'), pid: 42, fs }); // no folder: quiet
  fs.rmSync(b2, { recursive: true, force: true });
  assert.ok(main.includes("if (held === 'waited') tellSetupWhenPainted();"), 'only after Z waited for Z Setup');
  assert.ok(/if \(!wc \|\| event\.sender !== wc \|\| event\.senderFrame !== wc\.mainFrame\) return;\n\s+ipcMain\.removeListener\('zd:painted', onPainted\);/.test(main), "Z's own view, once");
  assert.ok(readFileSyncSafe('src/preload.js').includes("requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.send('zd:painted')))"), 'two frames after the page is parsed');
  assert.ok(main.includes('  if (paintForSetup) zView.webContents.setBackgroundThrottling(false);') && main.includes('    if (!wc.isDestroyed()) wc.setBackgroundThrottling(true);'), 'Z draws under the covering screen, only until it said so (Closure-old S2)');
});
test('start of an update: no taskbar over Z and no empty moment before Z Setup draws (O recording 29.11)', () => {
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/const top = w\.isAlwaysOnTop\(\);\n(\s+\/\/[^\n]*\n)?\s+w\.hide\(\);\n\s+w\.setAlwaysOnTop\(false\);/.test(main), 'hidden before it stops sitting on top');
  const upd = readFileSyncSafe('installer/update_windows.go');
  assert.ok(upd.includes('os.Setenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", webviewArgs())'), 'the update screen keeps drawing while covered');
  assert.ok(upd.indexOf('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS') < upd.indexOf('webview2.NewWithOptions('), 'before the engine starts');
  assert.ok(/endAway\(\)\n(\s+\/\/[^\n]*\n)?\s+os\.Unsetenv\("WEBVIEW2_DEFAULT_BACKGROUND_COLOR"\)\n\s+os\.Unsetenv\("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"\)/.test(upd), 'and gone right after it, never inherited by Z');
  assert.ok(/if \(top\) w\.setAlwaysOnTop\(true, 'screen-saver'\);\n\s+w\.show\(\);/.test(main), 'back: on top before it shows');
});
test("the boot screen's Z: one place for the install screen, the update screen and src/boot.html (Audit-2 NIT, Closure-old C1 on #63)", () => {
  // src/boot.html is the target of the install screen's move and the start of the update screen's: 26vmin at 42vh, glow 2.4x
  const boot = readFileSyncSafe('src/boot.html');
  assert.ok(boot.includes('--z: 26vmin;') && boot.includes('--cy: 42vh;') && boot.includes('width: calc(var(--z) * 2.4);'), 'boot.html geometry');
  const inst = readFileSyncSafe('installer/ui/update.html');
  assert.ok(inst.includes('var size = 0.26 * Math.min(w, h), k = size / 176, dy = 0.42 * h - (t + 88);') && inst.includes("(0.42 * h - (t + 76)) + 'px) scale(' + (2.4 * size / 420)"), 'install screen: the same place (Babi too: its pages use the whole window, the bar over their top)');
  assert.ok(!/\[data-product="babi"\] \{[^}]*--t:/.test(inst), "Babi's layout is the whole window's, as its own pages");
  assert.equal(require('../src/babiBar.js').BAR_HEIGHT, 40, "the install screen's Babi bar is Babi's bar");
  assert.ok(/width: 176px; height: 176px;/.test(inst) && /top: calc\(var\(--t\) \+ 76px\); width: 420px;/.test(inst));
  const upd = readFileSyncSafe('src/update.html');
  assert.ok(upd.includes('size = 0.26 * Math.min(w, h);') && upd.includes("(0.42 * h - (t + 66)) + 'px) scale(' + size / 132") && upd.includes("(0.42 * h - (t + 76)) + 'px) scale(' + 2.4 * size / 420"), 'update screen: the same place');
  assert.ok(/#offer > svg \{ width: 132px; height: 132px; \}/.test(upd) && /top: calc\(var\(--t\) \+ 76px\); width: 420px;/.test(upd));
  for (const page of [inst, upd]) assert.ok(page.includes('max(24px, calc(50vh - 190px))') && page.includes('Math.max(24, h / 2 - 190)'), 'one top');
});
test('hand-over: the update installs after it, whatever it answered; packed for Windows and built first', async () => {
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/handOver: async \(v\) => \{\n\s+quitForInstall = true;\n[^\n]*\n\s+const up = await handOverToSetup\(v, \{\n\s+lang: lang\(\),\n\s+\/\/[^\n]*\n\s+dark: FULL \? nativeTheme\.shouldUseDarkColors : windowGround\(\) === babiBar\.COLORS\.night,\n\s+name: updatedName\(pkg\.zReleaseName, v\),\n\s+rect: updateDisplayRect\(\),\n\s+\}\);/.test(main));
  assert.ok(/screen\.dipToScreenRect\(null, d\.bounds\)/.test(main), 'screen pixels for Z Setup');
  const src = readFileSyncSafe('src/updates.js');
  assert.ok(/p\.catch\(\(e\) => log\('hand-over failed', e && e\.message\)\)\.then\(go\);/.test(src), 'installs after the hand-over, also when it fails');
  const pkg = require('../package.json');
  assert.deepEqual(pkg.build.win.extraResources, [{ from: 'build/zsetup/ZSetup.exe', to: 'ZSetup.exe' }]);
  for (const wf of ['.github/workflows/release.yml', '.github/workflows/build.yml']) {
    assert.ok(readFileSyncSafe(wf).includes('cmd: npm run dist:setup && npm run dist:win }'), `${wf}: Z Setup is built before Z`);
  }
  assert.ok(readFileSyncSafe('scripts/build-setup.mjs').includes("copyFileSync(out, join(root, 'build', 'zsetup', 'ZSetup.exe'));"));
  assert.ok(readFileSyncSafe('scripts/collect-windows.mjs').includes("join('build', 'zsetup', 'ZSetup.exe')"));
});

test('waiting update (L2b): pending() after the download or the find, told to Z, installed only through the update screen', async () => {
  const { EventEmitter } = await import('node:events');
  const Module = require('node:module');
  const key = require.resolve('electron-updater');
  const saved = require.cache[key];
  try {
    const fake = Object.assign(new EventEmitter(), { checkForUpdates: async () => ({ updateInfo: { version: '0.5.0' } }), quitAndInstall() {} });
    const m = new Module(key);
    m.exports = { autoUpdater: fake };
    m.loaded = true;
    require.cache[key] = m;
    delete require.cache[require.resolve('../src/updates.js')];
    const { createUpdates, RELEASES_PAGE } = require('../src/updates.js');
    let told = 0;
    const base = { app: { isPackaged: true }, version: '0.4.9', env: {}, openExternal() {}, ask: async () => 1, notice: () => true, changed: () => told++,
      prefs: {}, savePrefs() {}, strings: () => i18nEn, log() {} };
    const win = createUpdates({ ...base, platform: 'win32', fetchLatest: async () => null });
    assert.equal(win.pending(), null, 'nothing before the download');
    await win.launchCheck(200);
    assert.equal(win.pending(), null, 'found is not ready');
    fake.emit('update-downloaded', { version: '0.5.0' });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(win.pending(), { version: '0.5.0', mode: 'install' });
    assert.equal(told, 1, 'Z is told once');
    fake.emit('update-downloaded', { version: '0.5.0' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(told, 1, 'the same version again: not told again');
    told = 0;
    const mac = createUpdates({ ...base, platform: 'darwin', fetchLatest: async () => ({ tag_name: 'v0.5.1', html_url: RELEASES_PAGE + 'tag/v0.5.1' }) });
    await mac.checkNow();
    assert.deepEqual(mac.pending(), { version: '0.5.1', mode: 'download', url: RELEASES_PAGE + 'tag/v0.5.1' });
    assert.equal(told, 1);
    const evil = createUpdates({ ...base, platform: 'darwin', fetchLatest: async () => ({ tag_name: 'v0.5.1', html_url: 'https://evil.example/x' }) });
    await evil.checkNow();
    assert.equal(evil.pending().url, RELEASES_PAGE + 'latest', 'the download link stays on the releases page');
    const old = createUpdates({ ...base, platform: 'darwin', fetchLatest: async () => ({ tag_name: 'v0.4.9', html_url: RELEASES_PAGE }) });
    await old.checkNow();
    assert.equal(old.pending(), null, 'the same version is not waiting');
  } finally {
    if (saved) require.cache[key] = saved;
    else delete require.cache[key];
    delete require.cache[require.resolve('../src/updates.js')];
  }
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/ipcMain\.handle\('zd:update:get', \(e\) => \(fromZ\(e\) \? updateState\(\) : \{ pending: null \}\)\);/.test(main), 'only Z reads it');
  assert.ok(/ipcMain\.handle\('zd:update:install', \(e\) => \(fromMainZ\(e\) \? installFromZ\(\) : false\)\);/.test(main), "only Z's own window asks to install");
  assert.ok(/function installFromZ\(\) \{\n\s+const p = updates\.pending\(\);\n[^\n]+\n\s+if \(!cfg\.isAppUrl\(zView\.webContents\.getURL\(\)\) \|\| spanBooting \|\| lockMirror\.get\(\)\.locked !== false\) return false;\n\s+if \(p\.mode === 'download'\)/.test(main), 'never over the lock, the sign-in or the boot screen, also for download (Audit-2 F1 on #52)');
  assert.ok(/if \(onUpdatePage\(\)\) return false;[\s\S]{0,400}updates\.defer\(\);[^\n]*\n\s+showUpdateScreen\(p\.version, rel, true\);/.test(main), 'install: the same update screen as the notice');
  assert.ok(/if \(p\.mode === 'download'\) \{\n\s+shell\.openExternal\(p\.url\);/.test(main), 'download: the release page');
  assert.ok(/changed: \(\) => sendUpdateState\(\),/.test(main));
  // O 29.11: Z leaves the screen behind Z Setup's screen, so nothing of Z flashes in front of it while Z quits
  assert.ok(/if \(up\) hideForInstall\(\);\n(\s+\/\/[^\n]*\n)?\s+else setTimeout[^\n]*\n\s+return up;/.test(main), 'Z hides only once Z Setup is up');
  assert.ok(/function hideForInstall\(\) \{[\s\S]{0,200}for \(const w of BaseWindow\.getAllWindows\(\)\)[\s\S]{0,260}w\.hide\(\);\n\s+w\.setAlwaysOnTop\(false\);/.test(main), 'every Z window hides and stops sitting above others');
  assert.ok(/const top = w\.isAlwaysOnTop\(\);[\s\S]{0,900}if \(top\) w\.setAlwaysOnTop\(true, 'screen-saver'\);/.test(main), 'a window that sat above others comes back above them');
  assert.ok(/\}, INSTALL_BACK_MS\)\.unref\(\);/.test(main) && /const INSTALL_BACK_MS = 30000;/.test(main), 'the windows come back if Z is still running');
  assert.ok(/function liftSpan\(\) \{\n\s+if \(installing \|\| /.test(main), 'nothing lifts Z back up while it installs');
  assert.ok(/installing = false;\n\s+quitForInstall = false;[^\n]*\n\s+tellBack\(\{ tempDir: \(\) => app\.getPath\('temp'\), pid: process\.pid, fs, setup: SETUP \}\);/.test(main), 'coming back tells Z Setup to close');
  const pre = readFileSyncSafe('src/preload.js');
  assert.ok(/api: 12,/.test(pre) && /update: Object\.freeze\(\{\n\s+get: \(\) => ipcRenderer\.invoke\('zd:update:get'\),\n\s+install: \(\) => ipcRenderer\.invoke\('zd:update:install'\),\n\s+onChange: \(fn\) => subscribe\(updateListeners, fn\),/.test(pre));
});
// ---------- OS idle time for ZGems (api 12): a time only, from any Z, never from another page ----------
test('idle: the page reads OS idle seconds through one call, and only Z gets an answer', () => {
  const pre = readFileSyncSafe('src/preload.js');
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/idle: Object\.freeze\(\{ seconds: \(\) => ipcRenderer\.invoke\('zd:idle:seconds'\) \}\),/.test(pre), 'one call, no arguments');
  assert.ok(/ipcMain\.handle\('zd:idle:seconds', \(e\) => \(fromZ\(e\) \? idleSeconds\(\) : null\)\);/.test(main), 'only Z reads it');
  assert.ok(/function idleSeconds\(\) \{\n\s+if \(IDLE_UNKNOWN\) return null;\n\s+try \{\n\s+const v = powerMonitor\.getSystemIdleTime\(\);\n\s+return Number\.isFinite\(v\) && v >= 0 \? Math\.floor\(v\) : null;/.test(main), 'whole seconds or null');
  assert.ok(/^const \{[^}]*\bpowerMonitor\b[^}]*\} = require\('electron'\);/m.test(main), 'powerMonitor comes from electron (else the try hides a ReferenceError and the answer is always null)');
  assert.ok(/const IDLE_UNKNOWN = process\.platform === 'linux' && String\(process\.env\.XDG_SESSION_TYPE \|\| ''\)\.toLowerCase\(\) === 'wayland';/.test(main), 'Wayland has no global idle time: null, never a fake 0');
  assert.ok(main.indexOf('function idleSeconds()') < main.indexOf('// Only Z\'s own page may ask'), "fromZ's comment stays on fromZ");
});
// ---------- screen sharing (O 12.12): Electron has no picker; Z's own, only for Z's own page ----------
test('screen share: Z\'s page gets the source the person picked; frames, other sites, cancel and a second ask get nothing', async () => {
  const { createScreenPick, pickList, pickAction } = require('../src/screenPick.js');
  const thumb = { isEmpty: () => false, toJPEG: () => Buffer.from('jpg') };
  const scr = [{ id: 'screen:1:0', name: 'Entire screen', thumbnail: thumb }, { id: 'screen:2:0', name: 'Screen 2', thumbnail: thumb }];
  const wins = [{ id: 'window:9:0', name: 'Notes', thumbnail: { isEmpty: () => true } }];
  const asked = [];
  const capturer = { getSources: async ({ types }) => { asked.push(types.join('+')); return types[0] === 'screen' ? scr : wins; } };
  let choice = 1;
  let shown = null;
  const openPicker = async (items) => { shown = items; return typeof choice === 'function' ? choice() : choice; };
  const h = createScreenPick({ desktopCapturer: capturer, openPicker, isAppUrl: cfg.isAppUrl });
  const top = { url: 'https://orvalen.me/', parent: null };
  const run = (req) => new Promise((res) => h(req, res));
  assert.equal((await run({ frame: top, securityOrigin: 'https://orvalen.me' })).video, scr[1]);
  assert.deepEqual(asked, ['screen', 'window'], 'one kind at a time');
  assert.deepEqual(shown.map((x) => [x.kind, x.n, x.name]), [['screen', 1, ''], ['screen', 2, ''], ['window', 0, 'Notes']]);
  assert.ok(shown[0].thumb.startsWith('data:image/jpeg;base64,') && shown[2].thumb === '');
  assert.ok(!JSON.stringify(shown).includes('screen:1:0'), 'source ids never leave the main process');
  choice = null;
  assert.equal(await run({ frame: top, securityOrigin: 'https://orvalen.me' }), null, 'cancel');
  choice = 7;
  assert.equal(await run({ frame: top, securityOrigin: 'https://orvalen.me' }), null, 'an index out of the list');
  choice = 0;
  shown = null;
  assert.equal(await run({ frame: { url: 'https://app.example/', parent: top }, securityOrigin: 'https://app.example' }), null, 'a frame inside Z');
  assert.equal(await run({ frame: { url: 'https://orvalen.me/x', parent: top }, securityOrigin: 'https://orvalen.me' }), null, 'a Z frame inside Z');
  assert.equal(await run({ frame: { url: 'https://evil.example/', parent: null }, securityOrigin: 'https://evil.example' }), null, 'another site');
  assert.equal(await run({ frame: null, securityOrigin: 'https://orvalen.me' }), null, 'no frame');
  assert.equal(shown, null, 'none of those saw a picker');
  // the page left while the picker was open
  const moving = { url: 'https://orvalen.me/', parent: null };
  choice = () => { moving.url = 'https://evil.example/'; return 0; };
  assert.equal(await run({ frame: moving, securityOrigin: 'https://orvalen.me' }), null);
  // one picker at a time
  let release;
  choice = () => new Promise((r) => { release = r; });
  const first = run({ frame: top, securityOrigin: 'https://orvalen.me' });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await run({ frame: top, securityOrigin: 'https://orvalen.me' }), null, 'a second ask while one is open');
  release(0);
  assert.equal((await first).video, scr[0]);
  // nothing found: the picker says so, and nothing is shared
  const empty = createScreenPick({ desktopCapturer: { getSources: async () => { throw new Error('x'); } }, openPicker: async (items) => { shown = items; return 0; }, isAppUrl: cfg.isAppUrl });
  assert.equal(await new Promise((res) => empty({ frame: top, securityOrigin: 'https://orvalen.me' }, res)), null);
  assert.deepEqual(shown, []);
  assert.equal(pickList(Array.from({ length: 60 }, (_, i) => ({ id: `window:${i}:0` }))).length, 40);
  assert.deepEqual(pickAction('do=share&i=2', 3), { what: 'share', i: 2 });
  for (const q of ['do=share&i=3', 'do=share&i=-1', 'do=share&i=1e1', 'do=share', 'do=other', '']) assert.equal(pickAction(q, 3), null, q);
  assert.deepEqual(pickAction('do=cancel', 0), { what: 'cancel' });
});
test('screen share: the session uses the picker, the system picker on new Macs, and display-capture is only Z\'s own page', () => {
  const main = readFileSyncSafe('src/main.js');
  assert.ok(/ses\.setDisplayMediaRequestHandler\(createScreenPick\(\{ desktopCapturer, openPicker: openScreenPicker, isAppUrl: cfg\.isAppUrl \}\), \{ useSystemPicker: true \}\);/.test(main));
  assert.ok(/^const \{[^}]*\bdesktopCapturer\b[^}]*\bwebContents\b[^}]*\} = require\('electron'\);/m.test(main));
  assert.ok(/function openScreenPicker\(items, request\) \{[\s\S]{0,3000}parent: owner,\n\s+modal: true,[\s\S]{0,1200}webPreferences: secureWebPreferences\(false\),/.test(main), 'a modal child without the preload');
  assert.ok(/if \(!isPageFile\(url, PICK_FILE\)\) return;\n\s+const a = pickAction\(/.test(main), 'only the picker page itself answers');
  assert.ok(/picker\.on\('closed', \(\) => finish\(null\)\);/.test(main), 'closing it refuses');
  const { createPermissions } = require('../src/permissions.js');
  const p = createPermissions({ store: { get: () => undefined, set: () => {}, clear: () => {} }, ask: () => true });
  assert.equal(p.check('https://orvalen.me/', 'display-capture', {}, ''), true);
  assert.equal(p.check('https://app.example/', 'display-capture', {}, 'https://orvalen.me/'), false, 'never a frame');
  assert.equal(p.check('https://evil.example/', 'display-capture', {}, ''), false);
  return Promise.all([
    p.request('https://orvalen.me/', 'display-capture', { mediaTypes: ['video'] }, '').then((v) => assert.equal(v, true)),
    p.request('https://app.example/', 'display-capture', { mediaTypes: ['video'], isMainFrame: false }, 'https://orvalen.me/').then((v) => assert.equal(v, false)),
  ]);
});
test('window keys: F11 and Ctrl+Alt+Esc on every view of Z, and a closed card gives the keyboard back (O 16.12)', () => {
  const main = require('node:fs').readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  // every WebContentsView of Z's window hears the window's keys (a card or the bar may hold the keyboard)
  const views = main.match(/new WebContentsView\(/g).length;
  assert.equal(views, 5, 'zView, barView, the notice, the updated card, boot views');
  for (const v of ['zView.webContents', 'barView.webContents', 'noticeView.webContents', 'updatedView.webContents', 'v.webContents']) {
    assert.ok(main.includes(`bindWindowKeys(${v});`), v);
  }
  assert.ok(/onCreate: \(w\) => bindWindowKeys\(w\.webContents\),/.test(main), 'extra displays too');
  assert.equal((main.match(/key === 'F11'/g) || []).length, 1, 'one place for F11');
  assert.ok(/function hideNotice\(\) \{[\s\S]{0,200}if \(!v\) return;\n\s+keyboardBackToZ\(v\);/.test(main));
  assert.ok(/function hideUpdated\(\) \{[\s\S]{0,200}if \(!v\) return;\n\s+keyboardBackToZ\(v\);/.test(main));
});
test('product: Z is the default product, with exactly the values it had before (Babi desktop L1, O 22.12)', () => {
  const pr = require('../src/product.js');
  const pkgJson = require('../package.json');
  assert.equal(pkgJson.zProduct, undefined, 'no product named: the app is Z');
  assert.deepEqual({ ...pr.product, appHosts: [...pr.product.appHosts] }, {
    id: 'z',
    name: 'Z',
    title: 'Z',
    window: 'full',
    icon: 'build/icon.png',
    dataDir: 'Z',
    startUrl: 'https://orvalen.me/',
    appHosts: ['orvalen.me'],
    zidHost: 'id.orvalen.me',
    signinScheme: 'me.orvalen.z',
    signinPage: 'https://orvalen.me/desktop-signin',
    releasesRepo: 'orvalen-X/z-desktop-releases',
    userAgentToken: 'ZDesktop',
    prefsFile: 'z-desktop.json',
    // packaging (Babi L3): what package.json already builds for Z
    appId: 'me.orvalen.z',
    packageName: 'z-desktop',
    notesDir: 'notes',
    setup: true,
    // Babi 0.1.0 test fixes (O 23.12): Z's host is the issuer (no hand-off), and Z keeps its boot.html
    zidIssuer: 'id.orvalen.me',
    boot: 'boot.html',
    // Babi L5: Z keeps the system's bar choice (its own window bar, full window)
    bar: 'system',
  });
  assert.ok(Object.isFrozen(pr.product) && Object.isFrozen(pr.product.appHosts));
  // the readers see the same values as before
  assert.equal(cfg.START_URL, 'https://orvalen.me/');
  assert.ok(cfg.isAppUrl('https://orvalen.me/x') && !cfg.isAppUrl('https://babi.chat/'));
  assert.ok(cfg.isZidChainUrl('https://id.orvalen.me/authorize'));
  assert.equal(require('../src/browserSignin.js').SCHEME, 'me.orvalen.z');
  // a product is taken only whole and exact; anything else stops the app
  assert.throws(() => pr.pickProduct('nope'), /unknown/);
  assert.throws(() => pr.pickProduct('__proto__'), /unknown/);
  assert.throws(() => pr.pickProduct(5), /unknown/);
  const z = pr.PRODUCTS.z;
  const bad = [
    { ...z, startUrl: 'https://evil.example/' },
    { ...z, startUrl: 'http://orvalen.me/' },
    { ...z, startUrl: 'https://orvalen.me:8443/' },
    { ...z, signinPage: 'https://evil.example/desktop-signin' },
    { ...z, appHosts: [] },
    { ...z, appHosts: ['orvalen.me/x'] },
    { ...z, zidHost: 'id orvalen.me' },
    { ...z, signinScheme: 'Me Orvalen' },
    { ...z, releasesRepo: 'a/b/c' },
    { ...z, userAgentToken: 'Z Desktop' },
    { ...z, prefsFile: '../x.json' },
    { ...z, name: '' },
    { ...z, title: '' },
    { ...z, window: 'kiosk' },
    { ...z, icon: '../icon.png' },
    { ...z, dataDir: '../Z' },
    (({ window: _w, ...rest }) => rest)(z),
    { ...z, appId: 'Me Orvalen' },
    { ...z, appId: 'z' },
    { ...z, packageName: '../z' },
    { ...z, notesDir: '../notes' },
    { ...z, notesDir: 'notes/' },
    { ...z, setup: 'yes' },
    { ...z, dataDir: 'Zed' },
    { ...z, zidIssuer: 'id orvalen.me' },
    { ...z, boot: '../boot.html' },
    (({ boot: _b, ...rest }) => rest)(z),
    (({ setup: _s, ...rest }) => rest)(z),
  ];
  for (const b of bad) assert.throws(() => pr.checkProduct(b), /product:/, JSON.stringify(b));
  // the shared core never names the product: its name, address, scheme and files repo come from the product file
  const core = ['config.js', 'updates.js', 'browserSignin.js', 'updated.js', 'main.js'].map((f) => [f, readFileSyncSafe(`src/${f}`)]);
  for (const [f, src] of core) {
    const code = src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    assert.ok(!/'Z'|`Z |me\.orvalen\.z'|z-desktop-releases|ZDesktop|z-desktop\.json|'https:\/\/orvalen\.me\/|'id\.orvalen\.me'/.test(code), f);
  }
});
test('product: Babi is a normal window on babi.chat, with its own name, scheme, folder and files (Babi desktop L2, O 22.12)', () => {
  const pr = require('../src/product.js');
  const b = pr.pickProduct('babi');
  assert.deepEqual({ ...b, appHosts: [...b.appHosts] }, {
    id: 'babi',
    name: 'Babi',
    title: 'Babi.Chat',
    window: 'normal',
    icon: 'build/babi/icon.png',
    dataDir: 'Babi',
    startUrl: 'https://babi.chat/',
    appHosts: ['babi.chat'],
    zidHost: 'id.babi.chat',
    signinScheme: 'chat.babi',
    signinPage: 'https://babi.chat/desktop-signin',
    releasesRepo: 'orvalen-X/babi-desktop-releases',
    userAgentToken: 'BabiDesktop',
    prefsFile: 'babi-desktop.json',
    appId: 'chat.babi.desktop',
    packageName: 'babi-desktop',
    notesDir: 'notes/babi',
    setup: true,
    zidIssuer: 'id.orvalen.me',
    boot: 'boot-babi.html',
    bar: 'own',
    zAddress: 'https://z-os.base44.app/babi',
  });
  // nothing of Z's is shared: another scheme, folder, preferences file, files repo and browser token
  const z = pr.PRODUCTS.z;
  for (const k of ['name', 'title', 'window', 'icon', 'dataDir', 'startUrl', 'zidHost', 'signinScheme', 'signinPage', 'releasesRepo', 'userAgentToken', 'prefsFile', 'appId', 'packageName', 'notesDir'])
    assert.notEqual(b[k], z[k], k);
  assert.ok(require('node:fs').existsSync(new URL('../build/babi/icon.png', import.meta.url)), 'its icon is there');
  // from source only: `--product=babi` counts when Electron's default app runs, never in a packaged app or plain node
  assert.equal(pr.fromSource(['electron', '.', '--product=babi'], true), 'babi');
  assert.equal(pr.fromSource(['Z.exe', '--product=babi'], undefined), undefined);
  assert.equal(pr.fromSource(['Z.exe', '--product=babi'], false), undefined);
  assert.equal(pr.fromSource(['electron', '.'], true), undefined);
  assert.equal(pr.isPackageProduct, true, 'the checks run as Z');
});
test('Babi bar (L5): Babi\'s own bar, Z never; its page asks only with its own words', async () => {
  const pr = require('../src/product.js');
  const bb = require('../src/babiBar.js');
  const path = require('node:path');
  const { pathToFileURL } = require('node:url');
  // the flag: on in Babi's file since 0.1.3 (babi.chat leaves the strip, z#1601), Z always the system's (its own
  // window bar); "own" only for a normal window
  assert.equal(pr.PRODUCTS.babi.bar, 'own');
  assert.equal(pr.PRODUCTS.z.bar, 'system');
  assert.equal(pr.ownBar, false, 'the checks run without the bar');
  const z = pr.PRODUCTS.z;
  for (const bar of ['own', 'yes', undefined, true]) assert.throws(() => pr.checkProduct({ ...z, bar }), /product: bar/, String(bar));
  assert.equal(pr.checkProduct({ ...pr.PRODUCTS.babi, bar: 'own' }).bar, 'own');
  // from source only: `--bar=own` with Electron's default app, never packaged
  assert.equal(pr.barFromSource(['electron', '.', '--product=babi', '--bar=own'], true), true);
  assert.equal(pr.barFromSource(['Babi.exe', '--bar=own'], undefined), false);
  assert.equal(pr.barFromSource(['electron', '.'], true), false);
  // a button: only the bar's own page, only its words
  const file = path.resolve('src/babibar.html');
  const u = pathToFileURL(file).href;
  for (const w of bb.ACTIONS) assert.equal(bb.barAction(`${u}?do=${w}`, file), w);
  for (const bad of [`${u}?do=quit`, `${u}?do=`, `${u}`, `${pathToFileURL(path.resolve('src/titlebar.html')).href}?do=close`, 'https://babi.chat/?do=close', 'nonsense'])
    assert.equal(bb.barAction(bad, file), null, bad);
  // night or day only from the page's two bar colours (paintAppBar); anything else says nothing (O 27.12 video)
  assert.equal(bb.barNightOf('#1c1b1a'), true);
  assert.equal(bb.barNightOf('#ECEBE8'), false);
  for (const other of [null, '', 'red', '#FF9F0A', '#2b2b2d', '#ffffff']) assert.equal(bb.barNightOf(other), null, String(other));
  // the bar keeps Babi's last day or night through every load of the page: the brand colour index.html sets before
  // Babi's code (#FF9F0A) and a new page (no colour) never turn it to the system's colour; a run starts with the
  // night kept from the last one, and each change of the page is kept for the next
  {
    const { EventEmitter } = require('node:events');
    const seen = [];
    const kept = [];
    class View {
      constructor() {
        this.webContents = Object.assign(new EventEmitter(), { loadFile() {}, isDestroyed: () => false, setWindowOpenHandler() {}, executeJavaScript: (js) => (seen.push(js), Promise.resolve()) });
      }
      setBackgroundColor(c) { seen.push(c); }
      setVisible() {}
      setBounds() {}
    }
    const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, isMaximized: () => false, isFullScreen: () => false });
    const page = Object.assign(new EventEmitter(), { navigationHistory: { canGoBack: () => false, canGoForward: () => false }, getURL: () => 'https://babi.chat/' });
    const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: false });
    bb.createBabiBar({ WebContentsView: View, Menu: {}, nativeTheme, win, page, file, isMac: false, webPreferences: {}, labels: () => ({}), isAppUrl: () => true, relayout() {}, isFullscreen: () => false, setFullscreen() {}, menu: {}, lastNight: true, onNight: (n) => kept.push(n) });
    const color = () => seen.filter((x) => x === bb.COLORS.night || x === bb.COLORS.day).pop();
    assert.equal(color(), bb.COLORS.night, 'the kept night, not the light system');
    page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    page.emit('did-change-theme-color', {}, '#FF9F0A');
    page.emit('did-change-theme-color', {}, null);
    page.emit('did-navigate');
    assert.equal(color(), bb.COLORS.night, 'a load and a brand colour keep the night');
    assert.deepEqual(kept, []);
    page.emit('did-change-theme-color', {}, bb.COLORS.day);
    assert.equal(color(), bb.COLORS.day);
    page.emit('did-change-theme-color', {}, bb.COLORS.day);
    assert.deepEqual(kept, [false], 'kept once per change');
  }
  // the live monitor button (E2, O 29.12): only from babi.chat's own top frame, only the exact line; a new page or a
  // gone page hides it; a press asks the page only while it offered the button; the page hears "monitor-here"
  {
    const L = bb.MONITOR_LINE;
    assert.equal(bb.monitorOf({ message: `${L}on`, frame: { parent: null } }, true), 'on');
    assert.equal(bb.monitorOf({ message: `${L}off`, frame: { parent: null } }, true), 'off');
    assert.equal(bb.monitorOf({ message: `${L}none`, frame: { parent: null } }, true), 'none');
    assert.equal(bb.monitorOf({ message: `${L}on` }, true), null, 'an unknown frame');
    for (const bad of [{ message: `${L}on`, frame: { parent: {} } }, { message: `${L}yes` }, { message: `x ${L}on` }, { message: 5 }, null])
      assert.equal(bb.monitorOf(bad, true), null, JSON.stringify(bad));
    assert.equal(bb.monitorOf({ message: `${L}on`, frame: { parent: null } }, false), null, 'not babi.chat');
    const { EventEmitter } = require('node:events');
    const told = [];
    const states = [];
    class View {
      constructor() {
        this.webContents = Object.assign(new EventEmitter(), { loadFile() {}, isDestroyed: () => false, setWindowOpenHandler() {}, executeJavaScript: (js) => { const m = /window\.babiBar\((.*)\)$/.exec(js); if (m) states.push(JSON.parse(m[1]).monitor); return Promise.resolve(); } });
      }
      setBackgroundColor() {}
      setVisible() {}
      setBounds() {}
    }
    const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, isMaximized: () => false, isFullScreen: () => false });
    let url = 'https://babi.chat/';
    const page = Object.assign(new EventEmitter(), { navigationHistory: { canGoBack: () => false, canGoForward: () => false }, getURL: () => url, executeJavaScript: (js) => (told.push(/do: '([a-z-]+)'/.exec(js)[1]), Promise.resolve()) });
    const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: false });
    const ctl = bb.createBabiBar({ WebContentsView: View, Menu: {}, nativeTheme, win, page, file, isMac: false, webPreferences: {}, labels: () => ({}), isAppUrl: (u) => u.startsWith('https://babi.chat/'), relayout() {}, isFullscreen: () => false, setFullscreen() {}, menu: {}, lastNight: true, onNight() {} });
    const top = { parent: null };
    const press = (w) => ctl.view.webContents.emit('will-navigate', { preventDefault() {} }, `${u}?do=${w}`);
    press('monitor');
    assert.deepEqual(told, [], 'no button offered: nothing asked');
    page.emit('console-message', { message: `${L}off`, frame: top });
    assert.equal(states.pop(), 'off');
    assert.deepEqual(told, ['monitor-here']);
    press('monitor');
    assert.deepEqual(told, ['monitor-here', 'monitor']);
    page.emit('did-navigate');
    press('monitor');
    assert.equal(told.length, 2, 'a new page: no button until it says so');
    page.emit('console-message', { message: `${L}on`, frame: top });
    url = 'https://example.com/';
    page.emit('console-message', { message: `${L}off`, frame: top });
    press('monitor');
    assert.equal(told.length, 3, 'away from babi.chat: nothing heard, nothing asked');
    url = 'https://babi.chat/';
    page.emit('render-process-gone', {}, {});
    assert.equal(states.pop(), 'none');
  }
  // the window: no system frame on Windows/Linux, the Mac keeps its lights
  assert.deepEqual(bb.windowOptions(false), { frame: false });
  assert.equal(bb.windowOptions(true).titleBarStyle, 'hidden');
  // its words in five languages
  const i18n = require('../src/i18n.js');
  for (const l of i18n.SUPPORTED) for (const [k, v] of Object.entries(bb.barLabels(i18n.strings(l, 'Babi')))) assert.ok(typeof v === 'string' && v.trim(), `${l}.${k}`);
  // the page: no preload, no network, one script; the canvas's glyphs and colours
  const html = readFileSyncSafe('src/babibar.html');
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'no network');
  assert.ok(html.includes('data-do="monitor" id="monitor"') && html.includes("label(mon, state.monitor === 'on' ? 'monitorHide' : 'monitorShow');"));
  for (const want of ['M19 17v-1.5a4.5 4.5 0 0 0-4.5-4.5H6M10 7l-4 4 4 4', 'M7 16.5h10', 'M7.5 7.5l9 9M16.5 7.5l-9 9', '#1c1b1a', '#ecebe8', '#EA7200', '#C96300', '-webkit-app-region: drag'])
    assert.ok(html.includes(want), want);
  // the corner button opens and closes Babi's apps list on babi.chat (O 28.12); the menu is a right-click on the bar
  // the corner button is the whole top-left corner, orange under the mouse like close (O 28.12)
  assert.ok(html.includes('<button class="cx" data-do="apps" id="apps">') && html.includes('.cx { width: 46px; height: 40px;') && html.includes('.cx:hover { background: #EA7200; color: #fff; }'));
  assert.ok(html.includes('data-do="apps" id="apps"') && !html.includes('data-do="menu"') && html.includes("location.assign('?do=menu');"));
  const bbSrc = readFileSyncSafe('src/babiBar.js');
  assert.ok(bbSrc.includes("if (onApp) tell('apps');\n      else popMenu();") && bbSrc.includes("if (onApp) tell('sidebar');"));
  // main: the bar only with ownBar, its view with no preload, the page told by the user agent only
  const main = readFileSyncSafe('src/main.js');
  assert.ok(main.includes('if (!FULL && ownBar) {') && main.includes('webPreferences: secureWebPreferences(false),\n      // read at each change, so a new language reaches the bar without a restart\n      labels: () => babiBar.barLabels(t()),'));
  assert.ok(main.includes("${ownBar ? ` ${babiBar.UA_TOKEN}` : ''}"));
  assert.ok(main.includes('...(ownBar ? babiBar.windowOptions(isMac) : {}),'));
  // a language chosen in Babi reaches the bar at once (Closure-old SHOULD on #88): the words travel with each state
  assert.ok(main.includes('if (ownBarCtl) ownBarCtl.sync();') && readFileSyncSafe('src/babiBar.js').includes('t: deps.labels(),'));
  assert.ok(html.includes("if (s.t && typeof s.t === 'object') labels = s.t;") && !html.includes("q.get('t')"));
});
test('product words: another product\'s name in every wrapper string, Z\'s own untouched (L2)', () => {
  const i18n = require('../src/i18n.js');
  for (const l of i18n.SUPPORTED) {
    const z = i18n.strings(l);
    assert.equal(i18n.strings(l, 'Z'), z, 'Z: the same object');
    const b = i18n.strings(l, 'Babi');
    assert.deepEqual(Object.keys(b), Object.keys(z));
    for (const [k, v] of Object.entries(b)) {
      if (typeof v !== 'string') continue;
      assert.ok(!/(^|[^A-Za-z0-9])Z(?![A-Za-z0-9])/.test(v), `${l}.${k} still names Z: ${v}`);
      // only the name changed: the same text with Babi back to Z
      assert.equal(v.replace(/Babi/g, 'Z'), z[k].replace(/Babi/g, 'Z'), `${l}.${k}`);
    }
    assert.ok(b.offlineBody.includes('Babi') && b.permAsk.includes('Babi'), l);
  }
  assert.equal(i18n.strings('en', 'Babi').menuQuit, 'Quit Babi');
  assert.equal(i18n.strings('he', 'Babi').menuQuit, 'יציאה מ-Babi');
});
test('window memory: the same size and place, the display gone falls back to the primary, never unreachable (L2)', () => {
  const { placeWindow, keepOf, readKept } = require('../src/windowMemory.js');
  const size = { width: 1100, height: 760 };
  const min = { width: 420, height: 560 };
  const A = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const B = { id: 2, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } };
  const L = { id: 3, workArea: { x: -1280, y: 200, width: 1280, height: 984 } };
  const o = (displays, primary = A) => ({ displays, primary, size, min });
  // first run: the default size, centred on the primary
  assert.deepEqual(placeWindow(undefined, o([A, B])), { bounds: { x: 410, y: 140, width: 1100, height: 760 }, max: false, why: 'default' });
  // ten round trips on three displays (left of the primary too): what was kept is what opens
  const kept = [
    [{ x: 100, y: 50, width: 900, height: 700 }, A, false],
    [{ x: 2000, y: 100, width: 1600, height: 1000 }, B, true],
    [{ x: -1200, y: 260, width: 800, height: 600 }, L, false],
    [{ x: 0, y: 0, width: 1920, height: 1040 }, A, false],
    [{ x: 1920, y: 0, width: 420, height: 560 }, B, false],
    [{ x: 1500, y: 600, width: 600, height: 600 }, A, true],
    [{ x: -500, y: 300, width: 1000, height: 700 }, A, false],
    [{ x: 3800, y: 700, width: 700, height: 650 }, B, false],
    [{ x: -1280, y: 200, width: 1280, height: 984 }, L, true],
    [{ x: 300, y: 300, width: 1200, height: 700 }, A, false],
  ];
  for (const [b, d, max] of kept) {
    const rec = readKept(JSON.parse(JSON.stringify(keepOf(b, max, d.id))));
    const p = placeWindow(rec, o([A, B, L]));
    assert.equal(p.why, 'kept', JSON.stringify(b));
    assert.deepEqual(p.bounds, b, JSON.stringify(b));
    assert.equal(p.max, max);
  }
  // the display is unplugged: the same size, centred on the primary, still maximized if it was
  for (const gone of [B, L]) {
    const p = placeWindow(keepOf({ x: gone.workArea.x + 50, y: gone.workArea.y + 50, width: 1000, height: 700 }, true, gone.id), o([A]));
    assert.deepEqual(p, { bounds: { x: 460, y: 170, width: 1000, height: 700 }, max: true, why: 'primary' });
  }
  // a kept window larger than the primary it falls back to: as large as the work area, never larger
  assert.deepEqual(placeWindow(keepOf({ x: 2000, y: 0, width: 2500, height: 1400 }, false, 2), o([A])).bounds, { x: 0, y: 0, width: 1920, height: 1040 });
  // the display is there but the window is off it (its layout changed) or its title bar above it: centred on it
  assert.equal(placeWindow(keepOf({ x: 5000, y: 100, width: 800, height: 600 }, false, 2), o([A, B])).why, 'centred');
  assert.equal(placeWindow(keepOf({ x: 100, y: -300, width: 800, height: 600 }, false, 1), o([A])).why, 'centred');
  // a small screen: never smaller than the minimum it has room for, never larger than the screen
  const tiny = { id: 9, workArea: { x: 0, y: 0, width: 1024, height: 520 } };
  assert.deepEqual(placeWindow(undefined, o([tiny], tiny)).bounds, { x: 0, y: 0, width: 1024, height: 520 });
  // anything unreadable is the default, never an error
  for (const bad of [null, 5, 'x', {}, { x: 1, y: 2, width: 0, height: 5, max: false, display: '1' }, { x: 1.5, y: 2, width: 9, height: 9, max: false, display: '1' }, { x: 1, y: 2, width: 9, height: 9, max: 'yes', display: '1' }, { x: 1, y: 2, width: 9, height: 9, max: false, display: '1; x' }])
    assert.equal(placeWindow(bad, o([A])).why, 'default', JSON.stringify(bad));
  assert.equal(keepOf({ x: NaN, y: 0, width: 1, height: 1 }, false, 1), null);
});
test('normal window (Babi L2): no span, extend, display list, Windows key, bar or page API; remembers its place', () => {
  const src = readFileSyncSafe('src/main.js');
  assert.ok(src.includes("const FULL = product.window === 'full';"));
  // Babi 0.1.1 (O 23.12, the card jumped on maximize): a normal window is a BrowserWindow, its own page sized by the system
  assert.ok(src.includes('win = !FULL ? new BrowserWindow({ ...normalWindowOptions(), webPreferences: secureWebPreferences(false) }) : new BaseWindow(spanning ? spanWindowOptions() : {'));
  assert.ok(src.includes('zView = FULL ? new WebContentsView({ webPreferences: secureWebPreferences(true) }) : ownPageView(win);'));
  assert.ok(src.includes('  if (FULL) win.contentView.addChildView(zView);'), 'its own page is not added again');
  // the own page stands in for zView only with what main.js asks of zView (Closure-old MUST on #86 r2)
  assert.deepEqual([...new Set(src.match(/\bzView\.[A-Za-z]+/g))].sort(), ['zView.getBounds', 'zView.setBackgroundColor', 'zView.setBounds', 'zView.webContents']);
  assert.ok(/^const \{ app, BaseWindow, BrowserWindow, WebContentsView,/m.test(src), 'BrowserWindow is imported');
  assert.ok(/function ownPageView\(w\) \{\n\s+return \{\n\s+webContents: w\.webContents,\n\s+setBounds\(\) \{\},/.test(src));
  assert.ok(src.includes('  if (FULL) span = createSpan({'));
  assert.ok(src.includes('  if (FULL) startDisplays();'));
  assert.ok(/if \(FULL\) \{\n\s+windowMove = createWindowMove\(moveDeps\);\n\s+windowLive = createWindowLive\(moveDeps\);\n\s+\}/.test(src));
  assert.ok(src.includes("platform: FULL ? process.platform : 'none',"), 'the Windows key is never held');
  assert.ok(src.includes('  if (FULL) barView = new WebContentsView('), 'the system title bar');
  assert.ok(src.includes('zView = FULL ? new WebContentsView({ webPreferences: secureWebPreferences(true) }) : ownPageView(win);'), 'no page API');
  assert.ok(/function normalWindowOptions\(\) \{[\s\S]{0,700}minWidth: NORMAL_MIN\.width,[\s\S]{0,200}fullscreenable: true,[\s\S]{0,120}title: TITLE,/.test(src));
  assert.ok(!/function normalWindowOptions\(\) \{[\s\S]{0,900}fullscreen: true/.test(src), 'never opens in full screen');
  assert.ok(src.includes("for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, () => keepWindow(false));"));
  assert.ok(src.includes("win.on('close', () => keepWindow(true));"));
  assert.ok(/function keepWindow\(now\) \{[\s\S]{0,300}win\.isFullScreen\(\) \|\| win\.isMinimized\(\)\) return;/.test(src), 'not kept in full screen or minimized');
  assert.ok(src.includes('if (!FULL && p && readKept(p.win)) prefs.win = readKept(p.win);'));
  assert.ok(!/let prefs = \{[^\n]*win:/.test(src), "Z's preferences file gets no new key");
  // its own folder of data and lock, before the one-instance lock; Z's stays as it was
  assert.ok(/if \(!isPackageProduct && product\.dataDir !== app\.getName\(\)\) \{\n\s+app\.setName\(product\.name\);\n\s+app\.setPath\('userData', path\.join\(app\.getPath\('appData'\), product\.dataDir\)\);\n\}\n\n[^\n]*\nif \(!app\.requestSingleInstanceLock\(\)\) \{/.test(src));
  // the package's product is named as its folder is (an update never moves Z's sign-in and preferences)
  const pkgJson = require('../package.json');
  const zp = require('../src/product.js').PRODUCTS.z;
  assert.equal(pkgJson.productName, zp.dataDir);
  assert.equal(pkgJson.productName, zp.name);
  assert.equal(pkgJson.build.productName, zp.dataDir);
  // the Dock icon opens a closed window again
  assert.ok(/app\.on\('activate', \(\) => \{\n\s+if \(!win\) createWindow\(\);\n\s+\}\);/.test(src));
  // Mac: closing the window keeps the app in the Dock; the Dock icon, a second launch or a sign-in link open it again
  assert.ok(/app\.on\('window-all-closed', \(\) => \{\n\s+if \(isMac && !FULL\) return;\n\s+app\.quit\(\);\n\}\);/.test(src));
  assert.ok(src.includes("  if (!win && !FULL && app.isReady()) createWindow();\n  if (!win) return;"));
  assert.ok(src.includes('  if (app.isReady() && !win && !FULL) createWindow();\n  if (app.isReady() && win) onSigninLink(url);'));
  // Z leaving full screen is maximized as before; a normal window goes back to its own size
  assert.ok(src.includes('if (FULL && !win.isMaximized() && !(surfaces && surfaces.moving())) win.maximize();'));
  // the release name is the package's product's only
  assert.ok(src.includes('const RELEASE_NAME = isPackageProduct && '));
});
test('offline page: "Try again" opens the product\'s own address, and shows its name (L2)', () => {
  const html = readFileSyncSafe('src/offline.html');
  assert.ok(html.includes("var home = q.get('home') || '';") && html.includes("if (!/^https:\\/\\/[a-z0-9.-]+\\/$/.test(home)) home = 'https://orvalen.me/';"));
  assert.ok(html.includes('location.href = home;') && !html.includes("location.href = 'https://"));
  const src = readFileSyncSafe('src/main.js');
  assert.ok(/offlineTrying,\n[^\n]*\n\s+name: NAME,\n\s+home: cfg\.START_URL,/.test(src));
});
test('packaging (Babi L3): Z\'s product file says what package.json builds, so both come from one place', () => {
  const pkgJson = require('../package.json');
  const z = require('../src/product.js').PRODUCTS.z;
  const b = pkgJson.build;
  assert.equal(b.appId, z.appId);
  assert.equal(pkgJson.name, z.packageName);
  assert.equal(b.linux.executableName, z.packageName);
  assert.equal(pkgJson.desktopName, `${z.packageName}.desktop`);
  assert.deepEqual(b.protocols.flatMap((p) => p.schemes), [z.signinScheme]);
  assert.deepEqual(b.publish.map((p) => `${p.owner}/${p.repo}`), [z.releasesRepo]);
  assert.equal(b.win.icon, z.icon);
  assert.equal(z.notesDir, 'notes');
  assert.equal(z.setup, true);
  assert.ok(!('zProduct' in pkgJson), 'the package is Z, as every release before');
});
test('packaging (Babi L3): Babi\'s installers carry only Babi\'s names, its own version, repo and notes', async () => {
  const { builderConfig, installerNsh, productVersion } = await import('./product-build.mjs');
  const pr = require('../src/product.js');
  const pkgJson = require('../package.json');
  const babi = pr.pickProduct('babi');
  assert.throws(() => builderConfig(pkgJson, pr.PRODUCTS.z), /package\.json/);
  const c = builderConfig(pkgJson, babi);
  assert.equal(c.appId, 'chat.babi.desktop');
  assert.equal(c.productName, 'Babi');
  assert.deepEqual(c.protocols, [{ name: 'Babi sign-in', schemes: ['chat.babi'] }]);
  assert.deepEqual(c.publish, [{ provider: 'github', owner: 'orvalen-X', repo: 'babi-desktop-releases', releaseType: 'draft' }]);
  assert.equal(c.nsis.artifactName, 'Babi-Setup-${version}.${ext}');
  assert.equal(c.nsisWeb.artifactName, 'Babi-Web-Setup-${version}.${ext}');
  assert.equal(c.nsis.include, 'dist-config/babi/installer.nsh');
  assert.equal(c.nsis.shortcutName, 'Babi');
  assert.equal(c.nsis.uninstallDisplayName, 'Babi');
  // Babi carries its own Setup for its updates' screen (O 28.12), never Z's
  assert.deepEqual(c.win.extraResources, [{ from: 'build/babisetup/BabiSetup.exe', to: 'BabiSetup.exe' }], "Babi Setup inside Babi");
  assert.deepEqual(c.files, ['src/**/*', 'notes/babi/**/*', 'build/babi/icon.png', 'package.json']);
  assert.equal(c.linux.executableName, 'babi-desktop');
  assert.deepEqual(c.extraMetadata, { name: 'babi-desktop', productName: 'Babi', version: productVersion(pkgJson, 'babi'), zProduct: 'babi', zReleaseName: '', desktopName: 'babi-desktop.desktop', description: 'Babi for desktop.' });
  // the packaged app opens as Babi, in Babi's own folder (src/product.js reads zProduct; main.js keeps it as named)
  assert.equal(c.extraMetadata.productName, babi.dataDir);
  for (const v of [c.win.icon, c.mac.icon, c.linux.icon]) assert.equal(v, babi.icon);
  // nothing in it names Z, Z's id, scheme, files repo or program, except the shared copyright and maintainer
  const text = JSON.stringify({ ...c, copyright: '', linux: { ...c.linux, maintainer: '' } });
  assert.ok(!/me\.orvalen\.z|z-desktop|ZSetup|"Z"|Z-|Z uses|\bZ\.exe/.test(text), text);
  // Z's build settings are untouched by making Babi's
  assert.equal(pkgJson.build.appId, 'me.orvalen.z');
  assert.equal(pkgJson.build.nsis.artifactName, 'Z-Setup-${version}.${ext}');
  // the uninstall steps: Z's file, Z's names give it back exactly; Babi's has none of them
  const tpl = readFileSyncSafe('build/installer.nsh');
  assert.equal(installerNsh(tpl, pr.PRODUCTS.z), tpl);
  const nsh = installerNsh(tpl, babi);
  const code = nsh.split('\n').filter((l) => !/^\s*;/.test(l)).join('\n');
  assert.ok(!/Z\.exe|me\.orvalen\.z|z-desktop|ZSetup|\\Z\\|\\Z"/.test(code));
  for (const want of ['"$INSTDIR\\Babi.exe"', 'Software\\Classes\\chat.babi', '"$APPDATA\\Babi\\babi-desktop.json"', 'RMDir /r "$APPDATA\\Babi"', '$LOCALAPPDATA\\babi-desktop-updater'])
    assert.ok(code.includes(want), want);
  // a changed Z file is never carried half: every name must be found as often as before
  assert.throws(() => installerNsh(tpl.replace('me.orvalen.z', 'x'), babi), /installer\.nsh/);
  assert.throws(() => productVersion({ productVersions: { babi: '1.0' } }, 'babi'), /productVersions/);
});
test('packaging (Babi L3): notes/babi/<version>.json for Babi\'s version, five languages, with fixes', () => {
  const fs = require('node:fs');
  const { STRINGS } = require('../src/i18n.js');
  const v = require('../package.json').productVersions.babi;
  const files = fs.readdirSync('notes/babi');
  assert.ok(files.includes(`${v}.json`), `notes/babi/${v}.json is missing`);
  for (const f of files) {
    assert.match(f, /^\d+\.\d+\.\d+\.json$/, f);
    const n = JSON.parse(fs.readFileSync(`notes/babi/${f}`, 'utf8'));
    for (const part of [n, n.fixes]) {
      for (const l of Object.keys(STRINGS)) {
        assert.ok(Array.isArray(part[l]) && part[l].length >= 1 && part[l].length <= 8, `${f} ${l}: 1–8 lines`);
        for (const line of part[l]) assert.ok(typeof line === 'string' && line.trim() && line.length <= 140 && !/[\r\n`]/.test(line), `${f} ${l}: ${line}`);
      }
    }
  }
  // the packaged Babi reads them from its own folder
  assert.ok(readFileSyncSafe('src/updated.js').includes("const NOTES_DIR = path.join(__dirname, '..', ...product.notesDir.split('/'));"));
});
test('Babi Setup (L3b): one Setup program, built per product; Z Setup keeps every name', () => {
  const pg = readFileSyncSafe('installer/product.go');
  for (const w of ['Latest:    "https://github.com/orvalen-X/babi-desktop-releases/releases/latest"', 'Installer: regexp.MustCompile(`^Babi-Setup-(\\d+\\.\\d+\\.\\d+)\\.exe$`)', 'Exe:       "Babi.exe"', 'FirstMin:  0,', 'Updates:   true,', 'UpdaterDir: "babi-desktop-updater"', 'UpdateMin:  0,', 'Round:      true,'])
    assert.ok(pg.includes(w), w);
  assert.ok(pg.includes('var productID = "z"'), 'the default build is Z Setup');
  const bs = readFileSyncSafe('scripts/build-setup.mjs');
  assert.ok(bs.includes("const ldflags = isZ ? '-s -w -H windowsgui' : `-s -w -H windowsgui -X main.productID=${p.id}`;"), 'Z is built with its old flags');
  assert.ok(readFileSyncSafe('scripts/product-build.mjs').includes("if (p.setup) run(process.execPath, ['scripts/build-setup.mjs', p.id]);"));
  // the page: Babi only when the Go side says so, before the first paint; Z's page otherwise as before
  const ui = readFileSyncSafe('installer/ui/index.html');
  assert.ok(ui.includes('if(window.zsProduct==="babi")document.documentElement.dataset.product="babi";'));
  assert.ok(ui.indexOf('window.zsProduct') < ui.indexOf('<style>'), 'set before the styles apply');
  assert.ok(readFileSyncSafe('installer/main_windows.go').includes('w.Init("window.zsProduct=" + jsString(prod.ID))'));
  for (const l of ['he', 'en', 'es', 'ar', 'ru']) assert.ok(new RegExp(`\\n ${l}:\\{welE:"Babi by Orvalen"`).test(ui), `Babi words in ${l}`);
});
test('release (Babi L3): one run makes one product; Babi in its own repo with its own token, Z as before', async () => {
  const wf = readFileSyncSafe('.github/workflows/release.yml');
  assert.ok(/inputs:\n\s+product:\n[\s\S]{0,120}type: choice\n\s+default: z\n\s+options:\n\s+- z\n\s+- babi\n/.test(wf));
  assert.ok(wf.includes("BABI_TOKEN: ${{ inputs.product == 'babi' && secrets.BABI_RELEASES_TOKEN || '' }}"), 'Babi\'s token only in a Babi run');
  assert.ok(wf.includes("run: ${{ inputs.product == 'babi' && matrix.babi || matrix.cmd }}"));
  assert.ok(wf.includes('FILES_REPO="$(node -p "require(\'./src/products/babi.json\').releasesRepo")"') && wf.includes('FILES_TOKEN="$BABI_TOKEN"'));
  assert.ok(wf.includes('node scripts/release-preflight.mjs out "$version" "$releasename" $preflight_product'));
  assert.equal((wf.match(/BABI_TOKEN/g) || []).length, 2, 'read once, used once');
  // the product's repo and token are chosen before any gh call, so a Babi run never touches z-desktop-releases
  const pick = wf.indexOf('if [ "$PRODUCT" = "babi" ]; then');
  assert.ok(pick > 0 && pick < wf.indexOf('clear_draft "$FILES_REPO"') && pick < wf.indexOf('gh release'), 'product switch first');
  for (const s of ['dist:babi:win', 'dist:babi:mac', 'dist:babi:linux']) assert.ok(wf.includes(`npm run ${s}`) && require('../package.json').scripts[s], s);
  // preflight with Babi's names and no Setup of its own
  const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { createHash } = require('node:crypto');
  const { preflight } = await import('./release-preflight.mjs');
  const babi = require('../src/product.js').pickProduct('babi');
  const dir = mkdtempSync(join(tmpdir(), 'brel-'));
  try {
    const files = { 'Babi-Web-Setup-0.1.0.exe': 'w', 'babi-desktop-0.1.0-x64.nsis.7z': 'a', 'babi-desktop-0.1.0-arm64.nsis.7z': 'b', 'Babi-Setup-0.1.0.exe': 'f', 'Babi-Setup.exe': 's', 'Babi-0.1.0-linux-x86_64.AppImage': 'l' };
    for (const [f, b] of Object.entries(files)) writeFileSync(join(dir, f), b);
    writeFileSync(join(dir, 'latest.yml'), 'version: 0.1.0\npath: Babi-Web-Setup-0.1.0.exe\n');
    writeFileSync(join(dir, 'latest-linux.yml'), 'version: 0.1.0\npath: Babi-0.1.0-linux-x86_64.AppImage\n');
    writeFileSync(join(dir, 'SHA256SUMS.txt'), Object.entries(files).map(([f, b]) => `${createHash('sha256').update(b).digest('hex')}  ${f}`).join('\n') + '\n');
    assert.deepEqual(preflight(dir, '0.1.0', '', babi), []);
    assert.ok(preflight(dir, '0.1.0', '').some((p) => /Z-Web-Setup-0\.1\.0\.exe is missing/.test(p)), 'Z is still checked as Z');
    // Babi Setup (L3b): the download page's small file must be in every Babi release
    rmSync(join(dir, 'Babi-Setup.exe'));
    assert.ok(preflight(dir, '0.1.0', '', babi).some((p) => /Babi-Setup\.exe is missing/.test(p)));
    rmSync(join(dir, 'Babi-Web-Setup-0.1.0.exe'));
    assert.ok(preflight(dir, '0.1.0', '', babi).some((p) => /Babi-Web-Setup-0\.1\.0\.exe is missing/.test(p)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('release: macOS builds on the Intel runner, the DMG stays universal (23.12, arm64 runner not given)', () => {
  for (const wf of ['.github/workflows/release.yml', '.github/workflows/build.yml']) {
    const src = readFileSyncSafe(wf);
    assert.ok(!src.includes('macos-latest') && /name: macOS, os: macos-15-intel,/.test(src), wf);
  }
  assert.deepEqual(require('../package.json').build.mac.target, [{ target: 'dmg', arch: ['universal'] }]);
});
test('Babi 0.1.0 test (O 23.12): the in-page Z ID finish stays in Babi\'s window; Z\'s chain is as before', () => {
  const pr = require('../src/product.js');
  const prKey = require.resolve('../src/product.js');
  const cfgKey = require.resolve('../src/config.js');
  const realPr = require.cache[prKey];
  const realCfg = require.cache[cfgKey];
  try {
    require.cache[prKey] = { ...realPr, exports: { ...pr, product: pr.pickProduct('babi') } };
    delete require.cache[cfgKey];
    const b = require('../src/config.js');
    // the card's finish on Babi's own Z ID host starts a chain (navGuard keeps it in the window)
    assert.ok(b.isZidSignIn('https://id.babi.chat/p?p=babi&to=%2F'));
    assert.ok(!b.isZidSignIn('https://id.babi.chat/px') && !b.isZidSignIn('https://id.babi.chat/') && !b.isZidSignIn('http://id.babi.chat/p'));
    // the issuer's two hops are in the chain; nothing else of it
    assert.ok(b.isZidChainUrl('https://id.orvalen.me/far?p=babi&to=%2F') && b.isZidChainUrl('https://id.orvalen.me/authorize?client_id=x'));
    assert.ok(!b.isZidChainUrl('https://id.orvalen.me/lock?t=x') && !b.isZidChainUrl('https://id.orvalen.me/'));
    assert.ok(b.isZidChainUrl('https://id.babi.chat/authorize?x=1') && b.isZidChainUrl('https://babi.chat/api/apps/0123456789abcdef01234567/auth/sso/login'));
    // the whole chain of Babi's finish, through the guard: nothing opens outside, the window lands back on babi.chat
    const { createNavigationGuard } = require('../src/navGuard.js');
    const outside = [];
    const nav = createNavigationGuard({ cfg: b, offlineUrl: 'file:///off.html', openOutside: (u) => outside.push(u), onGoogle: (u) => outside.push('g:' + u), zidInWindow: true });
    for (const u of [
      'https://id.babi.chat/p?p=babi&to=%2F',
      'https://id.orvalen.me/far?p=babi&to=%2F',
      'https://babi.chat/api/apps/0123456789abcdef01234567/auth/sso/login?from_url=x',
      'https://app.base44.com/api/apps/0123456789abcdef01234567/auth/sso/login',
      'https://id.orvalen.me/authorize?client_id=x',
      'https://id.babi.chat/authorize?client_id=x',
      'https://app.base44.com/api/apps/0123456789abcdef01234567/auth/sso/callback?code=c',
      'https://babi.chat/',
    ]) {
      let stopped = false;
      nav({ preventDefault: () => (stopped = true) }, u);
      assert.ok(!stopped, u);
    }
    assert.deepEqual(outside, []);
    // outside a chain the issuer's hop never stays in the window: main.js drops it as a stray start (onZidStray, Z's own
    // window signs in); this guard has no onZidStray, so here it would go outside (Audit-2 SHOULD on #86)
    nav({ preventDefault: () => {} }, 'https://id.orvalen.me/far?p=babi');
    assert.equal(outside.length, 1);
  } finally {
    require.cache[prKey] = realPr;
    if (realCfg) require.cache[cfgKey] = realCfg;
    else delete require.cache[cfgKey];
  }
  // Z: no own host, so neither rule exists for it
  const zc = require('../src/config.js');
  assert.ok(!zc.isZidSignIn('https://id.orvalen.me/p?p=z'));
  assert.ok(zc.isZidChainUrl('https://id.orvalen.me/lock?t=x'), 'Z\'s own host: every path, as before');
});
test('Babi 0.1.0 test (O 23.12): Babi\'s start screen shows its B, never the Z; Babi Setup fills the B in Z\'s orange', () => {
  const zb = readFileSyncSafe('src/boot.html');
  const bb = readFileSyncSafe('src/boot-babi.html');
  assert.ok(zb.includes("points='14,14 86,14") && !bb.includes("points='14,14") /* Z's mark; the liquid's wave is a clip-path polygon */ && bb.includes("fill-rule='evenodd' d='M61.7 85.1"));
  assert.ok(bb.includes("default-src 'none'") && !/<script/i.test(bb), 'a picture only, as boot.html');
  assert.ok(readFileSyncSafe('src/main.js').includes('const BOOT_FILE = path.join(__dirname, product.boot);'));
  const ui = readFileSyncSafe('installer/ui/index.html');
  assert.ok(!/\[data-product="babi"\][^{]*\{[^}]*(--or|background:|border-color)/.test(ui.replace(/-webkit-mask:url\([^)]*\)[^;}]*;?|mask:url\([^)]*\)[^;}]*/g, '')), 'no colour of its own: Z\'s orange');
  assert.ok(ui.includes('[data-product="babi"] .zfill{') && ui.includes('[data-product="babi"] .zedge{'), 'the B mark stays');
});
test('Babi opening (O 27.12 video): window, start screen and bar open in Babi\'s kept day or night; Z keeps its grey', () => {
  const m = readFileSyncSafe('src/main.js');
  assert.ok(m.includes("if (FULL) return '#2b2b2d';") && m.includes('return night ? babiBar.COLORS.night : babiBar.COLORS.day;'));
  assert.ok(m.includes('backgroundColor: windowGround(),') && m.includes('zView.setBackgroundColor(windowGround());'));
  assert.ok(m.includes("if (!FULL && p && typeof p.barNight === 'boolean') prefs.barNight = p.barNight;"));
  assert.ok(m.includes('lastNight: prefs.barNight,') && m.includes('prefs.barNight = night;'));
  // Babi 0.1.9: the start screen is the hold view over the page, in the same day or night (bootHold.js)
  assert.ok(m.includes("hash: windowGround() === babiBar.COLORS.day ? 'day' : '',") && m.includes('ground: windowGround(),'));
  const bb = readFileSyncSafe('src/boot-babi.html');
  assert.ok(bb.includes('<div id="day">') && bb.includes('#day:target { background: #ecebe8; }'));
  // the B fills with Z's orange liquid while Babi starts (O 27.12), CSS only, still calm with reduced motion
  assert.ok(bb.includes('<div class="liquid"></div>') && bb.includes('linear-gradient(#ffb36b, #ff780b 35%, #c94b00 85%)') && bb.includes('.liquid::before, .liquid::after { animation: none;'));
  // the update screen found at start opens in the same ground (Closure-old MUST r1)
  const up = readFileSyncSafe('src/update.html');
  assert.ok(up.includes(":root.babi .sky { background: #1c1b1a; }") && up.includes(":root.babi.light .sky { background: #ecebe8; }") && up.includes("root.classList.add('babi');"));
  assert.ok(m.includes("dark: (FULL ? nativeTheme.shouldUseDarkColors : windowGround() === babiBar.COLORS.night) ? '1' : '0',"));
  assert.ok(m.includes('if (zView && !zView.webContents.isDestroyed()) zView.setBackgroundColor(windowGround());'));
});
test('Babi 0.1.1 test (O 23.12 "Z ?"): the update screens show the product\'s mark; Z\'s stay as they were', () => {
  const m = readFileSyncSafe('src/main.js');
  for (const f of ['UPDATE_FILE', 'NOTICE_FILE', 'UPDATED_FILE']) {
    assert.ok(new RegExp('loadFile\\(' + f + ', \\{\\n\\s+query: \\{\\n\\s+mark: product\\.id,').test(m), f + ' gets the product');
  }
  for (const f of ['update', 'updated', 'notice']) {
    const h = readFileSyncSafe('src/' + f + '.html');
    assert.ok(h.includes("if (q.get('mark') === 'babi')") && h.includes('M61.7 85.1C65.1'), f + ': Babi\'s B');
    assert.ok(f !== 'update' || (h.includes("'BABI BY ORVALEN'") && h.includes('>Z BY ORVALEN<')), 'brand line');
    assert.ok(f === 'update' ? (h.match(/points="14,14 86,14/g) || []).length === 4 : h.includes('d="M9 9h18L9 27h18"'), f + ': Z\'s mark unchanged');
  }
});
test('blocked network (30.12): zAddress only on Z address, offline page offers it, main probes only when not offline', async () => {
  const pr = require('../src/product.js');
  const babi = JSON.parse(readFileSyncSafe('src/products/babi.json'));
  assert.equal(pr.checkProduct(babi).zAddress, 'https://z-os.base44.app/babi');
  for (const bad of ['https://evil.example/babi', 'https://z-os.base44.app/', 'https://z-os.base44.app/a/b', 'http://z-os.base44.app/babi', 'https://z-os.base44.app/babi?x=1']) {
    assert.throws(() => pr.checkProduct({ ...babi, zAddress: bad }), /zAddress/, bad);
  }
  const { zAddress, ...noZ } = babi;
  assert.equal(pr.checkProduct(noZ).zAddress, undefined);
  const html = readFileSyncSafe('src/offline.html');
  assert.ok(html.includes('id="zhome"') && html.includes('z-os\\.base44\\.app'), 'offline.html shows the Z address link only for Z\'s address');
  const main = readFileSyncSafe('src/main.js');
  assert.ok(main.includes('const NO_INTERNET = -106;') && main.includes("errorLog.write('load-failed'"), 'one log line per failed load; no probe on no internet');
  // the label is read from the plain strings: t() renames Z to the product's name ("Open in Babi" would be wrong)
  assert.ok(main.includes('zlabel: i18n.strings(lang()).blockedOpenInZ'), 'Open in Z keeps the name Z');
  assert.ok(main.includes('if (seq !== offlineSeq') , 'an older probe never paints over a newer failure');
  // review z-desktop#98 r2: the verdict survives retries, the retry waits for it, a started load is not cancelled
  assert.ok(main.includes('offlinePage(lastBlocked);') && main.includes('lastBlocked = false;'), 'blocked text kept across retries');
  const tail = main.slice(main.indexOf('isBlocked(code).catch'));
  assert.ok(tail.indexOf('scheduleRetry();') < tail.indexOf('\n}\n'), 'retry scheduled after the verdict');
  assert.ok(main.includes('const loading = webLoads !== loadsBefore;') && main.includes("'did-start-navigation'"), 'a started load is never cancelled by a repaint');
  // behaviour, not only text (review z-desktop#99 r1): run showOffline's code with stubs, a "Try again" load starting
  // while the probe runs must leave the page alone
  {
    const src = main.slice(main.indexOf('let offlineSeq = 0;'), main.indexOf('let retryStep = 0;'));
    const painted = [];
    let resolveProbe;
    const env = {
      win: { isDestroyed: () => false }, zView: { webContents: { loadFile: (_f, o) => painted.push(o.query.title) } },
      t: () => ({ dir: 'ltr', offlineTitle: 'OFF', blockedTitle: 'BLOCK {host}', blockedBody: 'b', offlineBody: 'o', offlineRetry: 'r', offlineTrying: 'y', blockedOpenInZ: 'Open in Z' }),
      lang: () => 'en', i18n: { strings: () => ({ blockedOpenInZ: 'Open in Z' }) }, NAME: 'Babi', OFFLINE_FILE: 'x',
      cfg: { START_URL: 'https://babi.chat/' }, product: {}, retryTimer: null, scheduleRetry: () => {},
      isBlocked: () => new Promise((r) => { resolveProbe = r; }),
    };
    const run = new Function(...Object.keys(env), 'let offline = false;' + src + '; return { showOffline, start: () => { webLoads += 1; } };');
    const api = run(...Object.values(env));
    api.showOffline(-202);
    api.start(); // the person pressed "Try again"
    resolveProbe(true);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(painted, ['OFF'], 'the repaint did not cancel the started load');
    api.showOffline(-202);
    resolveProbe(true);
    await new Promise((r) => setTimeout(r, 0));
    // the verdict is kept: the next failure opens on the blocked text at once, with no flash of "No internet"
    assert.deepEqual(painted, ['OFF', 'BLOCK babi.chat'], 'the kept verdict paints the blocked text');
    api.showOffline(-106);
    resolveProbe(false);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(painted, ['OFF', 'BLOCK babi.chat', 'BLOCK babi.chat', 'OFF'], 'no internet: back to the plain page');
  }
  const i18n = require('../src/i18n.js');
  for (const l of ['he', 'en', 'es', 'ar', 'ru']) {
    const s = i18n.STRINGS[l];
    assert.ok(s.blockedTitle.includes('{host}') && s.blockedBody && s.blockedOpenInZ, l);
    assert.ok(/Z$|Z\b/.test(i18n.strings(l).blockedOpenInZ), `${l}: "Open in Z" names Z`);
  }
});

await Promise.all(pending);
if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall checks passed');
