// Research probe (read only): dump the entries of nested field bigfiles in qkl_fe2ig.ast and decode their textures.
//   node probe.mjs <archive> <outDir> <index> [<index> ...]
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { openArchive } from '../../uniforms/src/archive.mjs';
import { writePng } from '../../uniforms/src/img.mjs';
const C = createRequire(import.meta.url)('../../uniforms/src/codec.cjs');
const [file, out, ...idx] = process.argv.slice(2);
const arc = openArchive(file);
for (const i of idx.map(Number)) {
  const e = arc.entries[i]; const b = arc.bytes(e);
  const big = C.parseBigfile(new Uint8Array(b.buffer, b.byteOffset, b.length), `#${i}`);
  for (const x of big.entries) {
    const d = await C.loadEntry(x); const head = C.ascii(d, 0, 4);
    let info = `#${i} ${x.name} ${d.length} B head=${JSON.stringify(head)}`;
    fs.mkdirSync(out, { recursive: true });
    if (head.startsWith('p3R')) {
      const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      const fourcc = C.ascii(d, 84, 88);
      info += ` h=${dv.getUint32(12, true)} w=${dv.getUint32(16, true)} mips=${dv.getUint32(28, true)} fourcc=${JSON.stringify(fourcc)}`;
      try { const t = C.parseTexture(d, x.name); const m = C.decodeMip(t, 0); writePng(path.join(out, `${i}_${x.name}.png`), m); info += ' -> png'; }
      catch (err) { info += ` (${err.message}); header ${Buffer.from(d.subarray(0, 128)).toString('hex')}`; fs.writeFileSync(path.join(out, `${i}_${x.name}.bin`), d); }
    } else fs.writeFileSync(path.join(out, `${i}_${x.name}.bin`), d);
    console.log(info);
  }
}
arc.close();
