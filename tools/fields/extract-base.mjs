// Decode the game's plain CAS field textures to PNG for the previews (read only).
//   node extract-base.mjs [<qkl_fe2ig.ast>] [<outDir>]
// Writes <outDir>\<FLID>.png (1024x2048, end zones at rows 74-219 and 1699-1843, sidelines at x 201-986) for CASTRF,
// CASGRS, CASBLU and CASMUL. Default archive and out folder: the division config's (inventory.mjs).
import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
import { openArchive } from '../uniforms/src/archive.mjs';
import { writePng } from '../uniforms/src/img.mjs';
import { FE2IG, BUILD } from './inventory.mjs';
const C = createRequire(import.meta.url)('../uniforms/src/codec.cjs');
const here = path.dirname(fileURLToPath(import.meta.url));
const file = process.argv[2] ?? FE2IG;
const out = process.argv[3] ?? path.join(BUILD, 'base');
const arc = openArchive(file);
try {
  for (const id of ['CASTRF', 'CASGRS', 'CASBLU', 'CASMUL']) {
    // the outer entry is the nested bigfile named "<FLID>_FIELD" (field bigfiles are found by their inner names)
    let done = false;
    for (const e of arc.entries) {
      if (e.csize > 4e6) continue;
      const h = arc.head(e, 4096); if (h.length < 64 || h.toString('latin1', 0, 8) !== 'BGFA1.05' || !h.includes(Buffer.from(`${id}FIELD_COL`))) continue;
      const b = arc.bytes(e); const big = C.parseBigfile(new Uint8Array(b.buffer, b.byteOffset, b.length));
      const t = big.entries.find((x) => x.name === `${id}FIELD_COL`); const d = await C.loadEntry(t);
      writePng(path.join(out, `${id}.png`), C.decodeMip(C.parseTexture(d, t.name), 0)); console.log(`${id}: archive entry #${e.index} -> ${path.join(out, `${id}.png`)}`); done = true; break;
    }
    if (!done) console.log(`${id}: not found`);
  }
} finally { arc.close(); }
