// Builds Z Setup (installer/), the small branded program the site offers: dist/Z-Setup.exe, and the copy Z carries
// for its updates (build/zsetup/ZSetup.exe). Runs before `npm run dist:win`.
// It always installs the newest release, so the same name works from every release
// (https://github.com/orvalen-X/z-desktop-releases/releases/latest/download/Z-Setup.exe).
// The same file is also saved under the release's name and number, e.g. dist/Z-DNA-0.3.5.exe (O): the download
// page offers that one, so the downloaded file says which version it installs. Z-Setup.exe stays for old links.
// x64 only: Windows on ARM runs it as it runs the full x64 installer it downloads.
// Needs Go (go.mod picks the exact version). Unsigned, like the other installers, until signing is turned on.
// Babi desktop L3b (O 23.12): `node scripts/build-setup.mjs babi` builds Babi Setup from the same program:
// dist/Babi-Setup.exe, with Babi's name, icon and page (installer/product.go, -X main.productID=babi). No named copy
// (Babi has no release name yet); Babi carries a copy for its updates as Z does (O 28.12):
// build/babisetup/BabiSetup.exe (scripts/product-build.mjs). Without an argument everything below is Z's, as before.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dir = join(root, 'installer');
const { pickProduct } = createRequire(import.meta.url)('../src/product.js');
const p = pickProduct(process.argv[2] || 'z');
const isZ = p.id === 'z';
if (!p.setup) {
  console.error(`${p.id}: its product file has no branded Setup ("setup": false)`);
  process.exit(1);
}
const out = join(root, 'dist', `${p.name}-Setup.exe`);
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = isZ ? pkg.version : pkg.productVersions && pkg.productVersions[p.id];
// "Setup" is refused: Z-Setup-<version>.exe is the full installer, and Windows file names ignore case.
if (!/^\d+\.\d+\.\d+$/.test(version || '')) {
  console.error(`package.json needs the ${p.name} version like 1.2.3`);
  process.exit(1);
}
if (isZ && (!/^[A-Za-z]{1,16}$/.test(pkg.zReleaseName || '') || /^setup$/i.test(pkg.zReleaseName))) {
  console.error('package.json needs "version" like 1.2.3 and "zReleaseName" of 1 to 16 Latin letters, not "Setup"');
  process.exit(1);
}
const named = join(root, 'dist', `Z-${pkg.zReleaseName}-${version}.exe`);
const v4 = `${version}.0`;

function go(args, env = {}) {
  console.log('> go', args.join(' '));
  execFileSync('go', args, { cwd: dir, stdio: 'inherit', env: { ...process.env, ...env } });
}

go(['vet', './...']);
go(['test', './...']);
const win = { GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' };
go(['vet', './...'], win);
// Icon (id 1, used by the window), manifest (no admin prompt, sharp on high-DPI screens) and file details.
// Another product: Z's resource file with the product's names and icon, written next to it for this build only.
let res = 'winres/winres.json';
if (!isZ) {
  res = `winres/${p.id}.gen.json`;
  writeFileSync(join(dir, res), JSON.stringify(winres(JSON.parse(readFileSync(join(dir, 'winres', 'winres.json'), 'utf8')), p), null, 2));
}
go(['run', 'github.com/tc-hib/go-winres@v0.3.3', 'make', '--in', res, '--arch', 'amd64',
  '--file-version', v4, '--product-version', v4]);
mkdirSync(join(root, 'dist'), { recursive: true });
const ldflags = isZ ? '-s -w -H windowsgui' : `-s -w -H windowsgui -X main.productID=${p.id}`;
try {
  go(['build', '-trimpath', '-ldflags', ldflags, '-o', out, '.'], win);
} finally {
  rmSync(join(dir, 'rsrc_windows_amd64.syso'), { force: true });
  if (!isZ) rmSync(join(dir, res), { force: true });
}
if (!isZ) {
  // the copy the product carries for its updates (resources/<Name>Setup.exe, src/handover.js)
  mkdirSync(join(root, 'build', `${p.id}setup`), { recursive: true });
  copyFileSync(out, join(root, 'build', `${p.id}setup`, `${p.name}Setup.exe`));
  console.log(`built ${out} (${(statSync(out).size / 1048576).toFixed(1)} MB)`);
  process.exit(0);
}
// When signing is switched on, the signing step must sign this copy too (dist/*.exe), not only Z-Setup.exe.
copyFileSync(out, named);
// Z carries a copy for its updates (layer 3: Z Setup shows the install from 10%, installer/update.go), so this
// runs before the Windows installers are built; electron-builder packs it as resources/ZSetup.exe.
mkdirSync(join(root, 'build', 'zsetup'), { recursive: true });
copyFileSync(out, join(root, 'build', 'zsetup', 'ZSetup.exe'));
const mb = (statSync(out).size / 1048576).toFixed(1);
console.log(`built ${out} and ${named} (${mb} MB)`);

// The product's resource file: Z's, with its name, icon and file names (only Z's names are swapped, so a new field
// in Z's file is carried as it is).
function winres(z, p) {
  const r = JSON.parse(JSON.stringify(z));
  r.RT_GROUP_ICON['#1']['0000'] = `../../${p.icon}`;
  const m = r.RT_MANIFEST['#1']['0409'];
  m.identity.name = `Orvalen.${p.name}.Setup`;
  m.description = `${p.name} Setup`;
  const info = r.RT_VERSION['#1']['0000'].info['0409'];
  Object.assign(info, { FileDescription: `${p.name} Setup`, InternalName: `${p.name}-Setup`, OriginalFilename: `${p.name}-Setup.exe`, ProductName: p.name });
  return r;
}
