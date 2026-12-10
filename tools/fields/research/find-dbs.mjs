// research (read only): find every EA DB ("DB\0\x08") in an archive, outer entries and entries of nested bigfiles,
// and save each one to <outDir>\<archive>_<outer hash>[_<inner name>].db
//   node find-dbs.mjs <archive> <outDir> [--deep]   (--deep also inflates nested bigfiles over 4 MB)
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { createRequire } from 'node:module';
import { openArchive } from '../../uniforms/src/archive.mjs';
const C = createRequire(import.meta.url)('../../uniforms/src/codec.cjs');
const [file, out, ...rest] = process.argv.slice(2); const deep = rest.includes('--deep');
fs.mkdirSync(out, { recursive: true });
const arc = openArchive(file); const base = path.basename(file, '.ast');
const isDb = (b) => b.length > 8 && b[0] === 0x44 && b[1] === 0x42 && b[2] === 0 && b[3] === 8;
const inflate = (b) => { if (!C.isZlib(b)) return b; try { return zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return Buffer.alloc(0); } };
let n = 0;
for (const e of arc.entries) {
  const h = arc.head(e, 1024);
  const tag = `${base}_${C.hex64(e.hash)}`;
  if (isDb(h)) { fs.writeFileSync(path.join(out, `${tag}.db`), arc.bytes(e)); console.log(`#${e.index} ${C.hex64(e.hash)} DB ${e.csize + e.delta} B${e.delta ? ' (zlib)' : ''}`); n++; continue; }
  if (h.length < 8 || h.toString('latin1', 0, 8) !== 'BGFA1.05') continue;
  if (!deep && e.csize > 4e6) continue;
  const b = arc.bytes(e); let big; try { big = C.parseBigfile(new Uint8Array(b.buffer, b.byteOffset, b.length)); } catch { continue; }
  for (const x of big.entries) {
    const d = inflate(Buffer.from(x.raw));
    if (isDb(d)) { fs.writeFileSync(path.join(out, `${tag}_${x.name.replace(/[^\w.-]+/g, '_')}.db`), d); console.log(`#${e.index} ${C.hex64(e.hash)} / ${x.name} DB ${d.length} B`); n++; }
  }
}
console.log(`${n} DBs in ${file}`);
arc.close();
