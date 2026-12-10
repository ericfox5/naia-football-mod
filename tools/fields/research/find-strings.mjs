// research: search every entry (inflated, nested bigfiles too) of an archive for byte strings (read only)
import fs from 'node:fs'; import zlib from 'node:zlib'; import { createRequire } from 'node:module';
import { openArchive } from '../../uniforms/src/archive.mjs';
const C = createRequire(import.meta.url)('../../uniforms/src/codec.cjs');
const [file, out, ...needles] = process.argv.slice(2);
const arc = openArchive(file); const N = needles.map((n) => Buffer.from(n, 'latin1'));
const inflate = (b) => { if (!C.isZlib(b)) return b; try { return zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return b; } };
function scan(buf, label) {
  for (const n of N) { const i = buf.indexOf(n); if (i >= 0) { console.log(label, JSON.stringify(n.toString()), '@', i, 'size', buf.length); if (out) fs.writeFileSync(`${out}/${label.replace(/[^\w#.-]+/g, '_')}.bin`, buf); } }
  if (buf.length > 64 && buf.toString('latin1', 0, 8) === 'BGFA1.05') {
    try { const big = C.parseBigfile(new Uint8Array(buf.buffer, buf.byteOffset, buf.length)); for (const e of big.entries) scan(inflate(Buffer.from(e.raw)), `${label}/${e.name}`); } catch { }
  }
}
for (const e of arc.entries) { if (e.csize > 64e6) continue; scan(inflate(arc.raw(e)), `#${e.index}`); }
