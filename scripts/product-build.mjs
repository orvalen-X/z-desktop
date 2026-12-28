// Babi desktop L3 (O 22.12): the installers of another product, made from its product file at build time.
//   node scripts/product-build.mjs <product> <win|mac|linux|config>
// Z is built exactly as before, from package.json "build" (npm run dist:win and the others). For any other product
// (today Babi) this script writes dist-config/<product>/builder.json: Z's own "build" with every field that names the
// product taken from src/products/<product>.json (appId, productName, sign-in scheme, file names, icon, files repo),
// and dist-config/<product>/installer.nsh: Z's build/installer.nsh with Z's names replaced by the product's. Then it
// runs electron-builder with that file. package.json itself is never changed: the packed copy gets the product's
// name, version and zProduct through extraMetadata, so the packaged app knows which product it is (src/product.js).
// The product's version is its own (package.json "productVersions"): its updates are read from its own files repo,
// so its numbers never mix with Z's.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const VERSION_RE = /^\d+\.\d+\.\d+$/;

export function productVersion(pkg, id) {
  const v = pkg.productVersions && pkg.productVersions[id];
  if (typeof v !== 'string' || !VERSION_RE.test(v)) throw new Error(`package.json productVersions.${id} must be like 1.2.3`);
  return v;
}

// Z's electron-builder settings, with the product's names. Only the fields listed here change.
export function builderConfig(pkg, p) {
  if (p.id === 'z') throw new Error('Z is built from package.json as before');
  const b = JSON.parse(JSON.stringify(pkg.build));
  const name = p.name;
  const exe = p.packageName;
  const version = productVersion(pkg, p.id);
  b.appId = p.appId;
  b.productName = name;
  b.artifactName = `${name}-\${version}-\${os}-\${arch}.\${ext}`;
  b.protocols = [{ name: `${name} sign-in`, schemes: [p.signinScheme] }];
  // its notes, and its icon, which main.js gives its window at run time (Closure-old SHOULD on #83)
  b.files = ['src/**/*', `${p.notesDir}/**/*`, p.icon, 'package.json'];
  b.win.icon = p.icon;
  // The product's own Setup (L3b, scripts/build-setup.mjs <product>) installs it the first time, and the app carries a
  // copy for its updates, as Z does (O 28.12: the install's screen stays from "update" until the new app is up,
  // src/handover.js). A product without its own Setup carries none and installs as before.
  if (p.setup) b.win.extraResources = [{ from: `build/${p.id}setup/${name}Setup.exe`, to: `${name}Setup.exe` }];
  else delete b.win.extraResources;
  b.nsis = { ...b.nsis, artifactName: `${name}-Setup-\${version}.\${ext}`, shortcutName: name, uninstallDisplayName: name, include: `dist-config/${p.id}/installer.nsh` };
  b.nsisWeb = { ...b.nsisWeb, artifactName: `${name}-Web-Setup-\${version}.\${ext}` };
  b.mac.icon = p.icon;
  b.mac.extendInfo = Object.fromEntries(Object.entries(b.mac.extendInfo).map(([k, v]) => [k, v.replace(/^Z /, `${name} `)]));
  b.dmg = { ...b.dmg, artifactName: `${name}-\${version}-mac-universal.\${ext}` };
  b.linux.icon = p.icon;
  b.linux.synopsis = `${name} for desktop`;
  b.linux.executableName = exe;
  b.linux.desktop.desktopActions = Object.fromEntries(
    Object.entries(b.linux.desktop.desktopActions).map(([k, a]) => [k, { ...a, Exec: a.Exec.replace(/^z-desktop /, `${exe} `) }]),
  );
  b.deb = { ...b.deb, artifactName: `${exe}_\${version}_\${arch}.\${ext}` };
  const [owner, repo] = p.releasesRepo.split('/');
  b.publish = [{ ...b.publish[0], owner, repo }];
  // the packed package.json: this product, its name and its own version; Z's release name is Z's only
  b.extraMetadata = { name: exe, productName: name, version, zProduct: p.id, zReleaseName: '', desktopName: `${exe}.desktop`, description: `${name} for desktop.` };
  return b;
}

// Z's uninstall steps (build/installer.nsh), with the product's program, scheme, folders and files.
// Every name must be found exactly as often as Z's file has it, so a change there is never half-carried.
export function installerNsh(template, p) {
  const swaps = [
    [/\bZ\.exe\b/g, `${p.name}.exe`, 8],
    [/me\.orvalen\.z/g, p.signinScheme, 3],
    [/\$APPDATA\\Z\\z-desktop\.json/g, `$APPDATA\\${p.dataDir}\\${p.prefsFile}`, 1],
    [/"\$APPDATA\\Z"/g, `"$APPDATA\\${p.dataDir}"`, 1],
    [/\$APPDATA\\z-desktop\\z-desktop\.json/g, `$APPDATA\\${p.packageName}\\${p.prefsFile}`, 1],
    [/"\$APPDATA\\z-desktop"/g, `"$APPDATA\\${p.packageName}"`, 1],
    [/z-desktop-updater/g, `${p.packageName}-updater`, 1],
    [/\$TEMP\\ZSetup/g, `$TEMP\\${p.name}Setup`, 1],
  ];
  let out = template;
  for (const [re, to, count] of swaps) {
    const n = (out.match(re) || []).length;
    if (n !== count) throw new Error(`installer.nsh: ${re} found ${n} times, expected ${count}`);
    out = out.replace(re, to);
  }
  // Z's own names give Z's file back unchanged (the checks run it so); any other product must keep none of them
  if (out === template) return out;
  const code = out.split('\n').filter((l) => !/^\s*;/.test(l)).join('\n');
  if (/Z\.exe|me\.orvalen\.z|z-desktop|ZSetup|\\Z\\|\\Z"/.test(code)) throw new Error('installer.nsh: a Z name is left');
  return `; Made by scripts/product-build.mjs from build/installer.nsh for ${p.name}. Do not edit.\n${out}`;
}

function run(cmd, args) {
  console.log('>', cmd, args.join(' '));
  execFileSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [id, target] = process.argv.slice(2);
  const { pickProduct } = await import('../src/product.js').then((m) => m.default || m);
  const p = pickProduct(id);
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const dir = join(root, 'dist-config', p.id);
  mkdirSync(dir, { recursive: true });
  const cfgFile = join(dir, 'builder.json');
  // the include as a full path, so electron-builder never falls back to Z's build/installer.nsh
  const config = () => {
    const c = builderConfig(pkg, p);
    c.nsis.include = join(root, c.nsis.include);
    return c;
  };
  writeFileSync(cfgFile, JSON.stringify(config(), null, 2) + '\n');
  writeFileSync(join(dir, 'installer.nsh'), installerNsh(readFileSync(join(root, 'build', 'installer.nsh'), 'utf8'), p));
  console.log(`wrote ${cfgFile} (${p.name} ${productVersion(pkg, p.id)})`);
  // the full installer goes to dist-full/, so it does not overwrite the web installer's latest.yml (as Z's dist:win)
  const fullFile = join(dir, 'builder-full.json');
  const full = config();
  full.directories = { ...full.directories, output: 'dist-full' };
  writeFileSync(fullFile, JSON.stringify(full, null, 2) + '\n');
  const eb = (args, file = cfgFile) => run('npx', ['electron-builder', '--config', file, ...args, '--publish', 'never']);
  if (target === 'win') {
    // as Z: its branded Setup first (L3b), the small web installer (x64 and arm64 packages, and latest.yml for
    // updates), then the full x64 installer
    if (p.setup) run(process.execPath, ['scripts/build-setup.mjs', p.id]);
    eb(['--win', 'nsis-web', '--x64', '--arm64']);
    eb(['--win', 'nsis', '--x64'], fullFile);
    run(process.execPath, ['scripts/collect-windows.mjs', p.id]);
  } else if (target === 'mac') eb(['--mac']);
  else if (target === 'linux') eb(['--linux']);
  else if (target !== 'config') {
    console.error('usage: node scripts/product-build.mjs <product> <win|mac|linux|config>');
    process.exit(1);
  }
}
