// Before a release goes live (O 29.11: one place, straight to live, no draft to look at): every file the apps, Z Setup
// and the download page need must be in out/, or nothing is published (Closure-old S1 on #46).
//   node scripts/release-preflight.mjs <dir> <version> [releaseName] [product]
// Another product (Babi desktop L3) is checked by the same list with its own name (Babi-Web-Setup-<version>.exe),
// and without the branded Setup files while it has none (its product file says "setup": false).
// - latest.yml (Windows updates) and latest-linux.yml (AppImage updates), for this version, and every file they name
// - the web installer Z-Web-Setup-<version>.exe and its packages (*.nsis.7z, x64 and arm64)
// - Z-Setup.exe (old links and the site's fallback) and, with a release name, Z-<Name>-<version>.exe (download page)
// - SHA256SUMS.txt naming every installer with its right SHA-256
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function preflight(dir, version, releaseName, product = { name: 'Z', setup: true }) {
  const problems = [];
  const N = product.name;
  const has = (f) => existsSync(join(dir, f));
  const files = existsSync(dir) ? readdirSync(dir) : [];
  for (const yml of ['latest.yml', 'latest-linux.yml']) {
    if (!has(yml)) {
      problems.push(`${yml} is missing: the apps would not find this update`);
      continue;
    }
    const text = readFileSync(join(dir, yml), 'utf8');
    const v = /^version:\s*['"]?([^'"\s]+)/m.exec(text);
    if (!v || v[1] !== version) problems.push(`${yml} is for ${v ? v[1] : 'no version'}, not ${version}`);
    for (const m of text.matchAll(/^\s*(?:-\s*)?(?:url|path):\s*['"]?([^'"\s]+)/gm)) {
      if (!has(m[1])) problems.push(`${yml} names ${m[1]}, which is not in the release`);
    }
  }
  if (!has(`${N}-Web-Setup-${version}.exe`)) problems.push(`${N}-Web-Setup-${version}.exe is missing`);
  if (files.filter((f) => f.endsWith('.nsis.7z')).length < 2) problems.push('the web installer packages (*.nsis.7z, x64 and arm64) are missing');
  if (product.setup && !has(`${N}-Setup.exe`)) problems.push(`${N}-Setup.exe is missing (old links and the download page fall back to it)`);
  const name = String(releaseName || '').trim();
  if (name && !has(`${N}-${name}-${version}.exe`)) problems.push(`${N}-${name}-${version}.exe is missing (the download page offers it)`);
  if (!has('SHA256SUMS.txt')) problems.push('SHA256SUMS.txt is missing');
  else {
    const sums = new Map();
    for (const line of readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8').split('\n')) {
      const m = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line.trim());
      if (m) sums.set(m[2], m[1]);
    }
    for (const f of files.filter((x) => /\.(exe|7z|dmg|AppImage|deb)$/.test(x))) {
      const want = createHash('sha256').update(readFileSync(join(dir, f))).digest('hex');
      if (!sums.has(f)) problems.push(`SHA256SUMS.txt does not name ${f}`);
      else if (sums.get(f) !== want) problems.push(`SHA256SUMS.txt has the wrong SHA-256 for ${f}`);
    }
  }
  return problems;
}

// Run as a script (the release step): compared as file URLs of the real path, so a path with spaces or non-ASCII
// letters (Closure-old C on #46 r2) or through a link (macOS /var is /private/var; Audit-2 r3) still runs every check.
const mainPath = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && pathToFileURL(mainPath(process.argv[1])).href === import.meta.url) {
  const [dir, version, releaseName, id] = process.argv.slice(2);
  // Z (no product given) is checked exactly as before; another product's names come from its product file
  const product = id ? createRequire(import.meta.url)('../src/product.js').pickProduct(id) : undefined;
  const problems = preflight(dir, version, releaseName, product);
  if (problems.length) {
    for (const p of problems) console.error(`::error::${p}`);
    console.error('Nothing was published.');
    process.exit(1);
  }
  console.log(`All the files of ${version} are here; publishing.`);
}
