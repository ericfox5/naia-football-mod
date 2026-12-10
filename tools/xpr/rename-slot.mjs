// rename-slot.mjs: same-length slot rename across a uniform set (bigfiles + MixAndMatch XML).
//
// usage: node rename-slot.mjs <setDir> <outDir> <FROM6> <TO6>
//   e.g. node rename-slot.mjs .build/wpu/WPUXXX-set .build/wpu/WPUPAT-set OLDDOM WPUPAT
//
// Every *_big.AST: entry names renamed and rehashed (FNV-1a 64 of the upper-case name), scene texture paths patched
// (length-prefixed Maya paths, hence the same-length rule), file renamed. Every *.XML: text replaced case-preserving,
// file renamed. Other files are copied unchanged. outDir must differ from setDir (the source set is never touched).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const C = createRequire(import.meta.url)('./codec.cjs');

const [setDir, outDir, from, to] = process.argv.slice(2);
if (!to) { console.error('usage: node rename-slot.mjs <setDir> <outDir> <FROM6> <TO6>'); process.exit(2); }
if (from.length !== to.length) throw new Error(`slot codes must have the same length (${from} / ${to})`);
if (!/^[A-Z0-9]+$/i.test(to)) throw new Error('slot code: letters and digits only');
if (path.resolve(setDir) === path.resolve(outDir)) throw new Error('outDir must differ from setDir');
fs.mkdirSync(outDir, { recursive: true });
const re = new RegExp(from, 'gi');
const swap = (s) => s.replace(re, (m) => (m === m.toUpperCase() ? to.toUpperCase() : m === m.toLowerCase() ? to.toLowerCase() : to));

for (const f of fs.readdirSync(setDir)) {
  const src = path.join(setDir, f);
  if (!fs.statSync(src).isFile()) continue;
  const dst = path.join(outDir, swap(f));
  if (/_big\.ast$/i.test(f)) {
    const big = C.parseBigfile(new Uint8Array(fs.readFileSync(src)), f);
    const log = await C.renameBigfile(big, [{ from, to }]);
    fs.writeFileSync(dst, await C.buildBigfile(big));
    console.log(`${f} -> ${path.basename(dst)} (${log.length} changes)`);
  } else if (/\.xml$/i.test(f)) {
    const t = fs.readFileSync(src, 'latin1'), n = (t.match(re) || []).length;
    fs.writeFileSync(dst, swap(t), 'latin1');
    console.log(`${f} -> ${path.basename(dst)} (${n} references)`);
  } else { fs.copyFileSync(src, dst); console.log(`${f} copied`); }
}
