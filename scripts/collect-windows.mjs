// Puts the Windows release files side by side in dist/, the way the release and the update check expect them.
//   dist/nsis-web/  the small web installer, one package per processor type, and latest.yml (used for updates)
//   dist-full/      the full installer for computers without a steady connection (built separately so it does
//                   not overwrite latest.yml); only the installer itself is taken from there
import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

// node scripts/collect-windows.mjs [product]: Z without an argument, as before; Babi desktop L3: another product's
// files carry its own name (Babi-Web-Setup-…), and only a product with its own Setup needs one.
const { pickProduct } = createRequire(import.meta.url)('../src/product.js');
const p = pickProduct(process.argv[2] || 'z');
const N = p.name;

function take(dir, test, expectAtLeast) {
  const files = existsSync(dir) ? readdirSync(dir).filter(test) : [];
  if (files.length < expectAtLeast) {
    console.error(`expected at least ${expectAtLeast} file(s) in ${dir}/, found`, files);
    process.exit(1);
  }
  for (const f of files) {
    copyFileSync(join(dir, f), join('dist', f));
    console.log('collected', f);
  }
}

take(join('dist', 'nsis-web'), (f) => f.startsWith(`${N}-Web-Setup-`) && f.endsWith('.exe'), 1);
take(join('dist', 'nsis-web'), (f) => /\.nsis\.7z$/.test(f), 2); // x64 and arm64
take(join('dist', 'nsis-web'), (f) => /\.blockmap$/.test(f) || f === 'latest.yml', 0);
take('dist-full', (f) => f.startsWith(`${N}-Setup-`) && f.endsWith('.exe'), 1);
// Z Setup was built first (npm run dist:setup): the site's copy is still here and Z carries its own (layer 3).
// Babi Setup (L3b) is built first by product-build.mjs; Babi carries its own copy too (O 28.12, its updates' screen).
const setupFiles = !p.setup ? [] : p.id === 'z' ? [join('dist', 'Z-Setup.exe'), join('build', 'zsetup', 'ZSetup.exe')] : [join('dist', `${N}-Setup.exe`), join('build', `${p.id}setup`, `${N}Setup.exe`)];
for (const f of setupFiles) {
  if (!existsSync(f)) {
    console.error(`${f} is missing: run npm run dist:setup before npm run dist:win`);
    process.exit(1);
  }
}
if (!existsSync(join('dist', 'latest.yml'))) {
  console.error('latest.yml is missing: the apps would not find updates');
  process.exit(1);
}
