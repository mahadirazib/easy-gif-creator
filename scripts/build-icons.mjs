/**
 * Writes the free icon sets (from the @iconify-json/* dev dependencies) into
 * public/icons/ as plain files, so the app never bundles icon data:
 *
 *   public/icons/sets.json            set list: prefix, name, license, author, count, default size
 *   public/icons/<prefix>/names.json  sorted icon names (+ aliases) for search: names only
 *   public/icons/<prefix>/<n>.json    the drawings, CHUNK icons per file in name order
 *
 * The icon modal fetches sets.json and the names lists when it opens; a result
 * row loads only the chunk its icons sit in (icon i of a set is in chunk
 * floor(i / CHUNK)). One file per icon would be ~76k files: slow to write, copy
 * and deploy; ~800 chunks of 100 are not. Runs automatically before `dev` and `build` and skips the
 * work when the installed set versions haven't changed (public/icons/.stamp).
 *
 *   node scripts/build-icons.mjs [--force]
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'icons');

/** Free sets, in the order the modal lists them. Add or remove prefixes here (and the matching @iconify-json/* package). */
export const ICON_SETS = ['lucide', 'tabler', 'ph', 'mdi', 'material-symbols', 'fluent', 'heroicons', 'bi', 'ri', 'carbon', 'fa6-solid', 'fa6-regular', 'fa6-brands', 'simple-icons'];

export const CHUNK = 100;
const force = process.argv.includes('--force');
const versions = ICON_SETS.map((p) => `${p}@${require(`@iconify-json/${p}/package.json`).version}`).join('\n');
const stampFile = join(out, '.stamp');
if (!force && existsSync(stampFile) && readFileSync(stampFile, 'utf8') === versions) {
  console.log('icons: up to date');
  process.exit(0);
}

const started = Date.now();
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const sets = [];
let files = 0;
for (const prefix of ICON_SETS) {
  const data = require(`@iconify-json/${prefix}/icons.json`);
  const info = require(`@iconify-json/${prefix}/info.json`);
  const dir = join(out, prefix);
  mkdirSync(dir, { recursive: true });
  const dw = data.width ?? 16;
  const dh = data.height ?? 16;
  const names = Object.keys(data.icons).filter((n) => !data.icons[n].hidden).sort();
  // Chunk entry: the SVG body, or [body, width, height, left, top] when it differs from the set default.
  for (let c = 0; c * CHUNK < names.length; c++) {
    const entries = names.slice(c * CHUNK, (c + 1) * CHUNK).map((n) => {
      const i = data.icons[n];
      const w = i.width ?? dw;
      const h = i.height ?? dh;
      return w === dw && h === dh && !i.left && !i.top ? i.body : [i.body, w, h, i.left ?? 0, i.top ?? 0];
    });
    writeFileSync(join(dir, `${c}.json`), JSON.stringify(entries));
    files++;
  }
  // Plain aliases (other names for the same drawing) help search; flipped/rotated ones are skipped.
  const aliases = {};
  for (const [alias, a] of Object.entries(data.aliases ?? {})) {
    if (!a.rotate && !a.hFlip && !a.vFlip && data.icons[a.parent] && !data.icons[a.parent].hidden) aliases[alias] = a.parent;
  }
  writeFileSync(join(dir, 'names.json'), JSON.stringify({ names, aliases }));
  sets.push({
    prefix,
    name: info.name,
    total: names.length,
    width: dw,
    height: dh,
    author: info.author?.name ?? '',
    license: info.license?.title ?? '',
    licenseUrl: info.license?.url ?? '',
    attribution: /CC BY/i.test(info.license?.title ?? ''),
  });
}
writeFileSync(join(out, 'sets.json'), JSON.stringify({ chunk: CHUNK, sets }));
writeFileSync(stampFile, versions);
console.log(`icons: wrote ${sets.reduce((s, x) => s + x.total, 0)} icons in ${files} chunks from ${sets.length} sets in ${((Date.now() - started) / 1000).toFixed(1)}s`);
