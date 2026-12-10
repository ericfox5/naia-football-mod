// Inventory of field bigfiles in qkl_fe2ig.ast (read only).
//   node inventory.mjs <FLID,FLID,...|all> [<qkl_fe2ig.ast>] [--thumbs]
// For each <FLID>_FIELD bigfile: outer entry (index, hash, offset, csize, usize, sha256), inner entries, and the
// <FLID>FIELD_COL texture (size, fourcc, mips) with its line layout: the rows that are mostly white (sidelines, end
// lines, goal lines) and the columns of the side lines. Writes .build\fields\inventory.json (merged with earlier runs)
// and, with --thumbs, .build\fields\inventory\<FLID>.png (quarter size).
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
import { openArchive } from '../uniforms/src/archive.mjs';
import { writePng, resize } from '../uniforms/src/img.mjs';
const C = createRequire(import.meta.url)('../uniforms/src/codec.cjs');
const here = path.dirname(fileURLToPath(import.meta.url));
import { loadDivision } from '../division/division.mjs';
export const DIV = loadDivision();
export const BUILD = DIV.buildDir('fields');
// The archive the original fields are read from (read only): the base game's (division.json paths.baseGame), which
// no install changes; the installed copy's when there is no base game on this PC. --archive overrides it.
const firstThere = (...l) => l.find((p) => p && fs.existsSync(p)) ?? l.find(Boolean) ?? '';
export const FE2IG = firstThere(DIV.pathOrNull('baseGame', 'PS3_GAME', 'USRDIR', 'qkl_fe2ig.ast'), DIV.pathOrNull('gameCopy', 'PS3_GAME', 'USRDIR', 'qkl_fe2ig.ast'));
export const STADIUMS_CSV = DIV.rosterDir('control', 'stadiums', 'stadiums.csv');

export function fieldEntries(arc) {
  // every outer entry whose nested bigfile holds "<FLID>_FIELD"; names are read from the nested TOC
  const out = new Map();
  for (const e of arc.entries) {
    if (e.csize > 8e6) continue;
    const h = arc.head(e, 8192); if (h.length < 64 || h.toString('latin1', 0, 8) !== 'BGFA1.05') continue;
    const s = h.toString('latin1'); const m = /([A-Z0-9]{6})_FIELD\0/.exec(s); if (!m) continue;
    // the game opens "<FLID>_field_big" (ELF "_field_big"); an entry counts only when its name hash is that name's
    // (stock quirk: the entry named MEMPHI_FIELD_big holds ILLINO-named textures, so MEMPHI has no usable field)
    if (C.hex64(e.hash) !== C.hex64(C.fnv1a64(`${m[1]}_FIELD_BIG`))) continue;
    out.set(m[1], e);
  }
  return out;
}
export function layout(img) {
  const { width: w, height: h, rgba } = img; const rows = [], cols = [];
  const white = (o) => rgba[o] > 170 && rgba[o + 1] > 170 && rgba[o + 2] > 170;
  for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) if (white((y * w + x) * 4)) n++; if (n > w * 0.5) rows.push(y); }
  for (let x = 0; x < w; x++) { let n = 0; for (let y = 0; y < h; y++) if (white((y * w + x) * 4)) n++; if (n > h * 0.55) cols.push(x); }
  const runs = (a) => { const r = []; for (const v of a) { const l = r[r.length - 1]; if (l && v === l[1] + 1) l[1] = v; else r.push([v, v]); } return r; };
  return { rows: runs(rows), cols: runs(cols) };
}
export async function readField(arc, e) {
  const raw = arc.raw(e); const b = arc.bytes(e); const big = C.parseBigfile(new Uint8Array(b.buffer, b.byteOffset, b.length));
  return { raw, bytes: b, big };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [which, file = FE2IG] = process.argv.slice(2).filter((x) => !x.startsWith('--')); const thumbs = process.argv.includes('--thumbs');
  const arc = openArchive(file); const all = fieldEntries(arc);
  const want = which === 'all' ? [...all.keys()] : which.split(',');
  const invPath = path.join(BUILD, 'inventory.json'); const inv = fs.existsSync(invPath) ? JSON.parse(fs.readFileSync(invPath, 'utf8')) : {};
  for (const id of want) {
    const e = all.get(id); if (!e) { inv[id] = { missing: true }; console.log(id, 'no field bigfile'); continue; }
    const { raw, big } = await readField(arc, e);
    const rec = { index: e.index, hash: C.hex64(e.hash), off: e.off, csize: e.csize, usize: e.csize + e.delta, sha256: crypto.createHash('sha256').update(raw).digest('hex'), entries: big.entries.map((x) => x.name) };
    const col = big.entries.find((x) => x.name === `${id}FIELD_COL`);
    if (col) {
      const d = await C.loadEntry(col); const t = C.parseTexture(d, col.name); const img = C.decodeMip(t, 0);
      Object.assign(rec, { width: t.width, height: t.height, fourcc: t.fourcc, mips: t.mips, texBytes: d.length, trailer: t.trailer.length, header: Buffer.from(t.header).toString('hex'), ...layout(img) });
      if (thumbs) writePng(path.join(BUILD, 'inventory', `${id}.png`), resize(img, img.width / 4, img.height / 4));
    } else rec.noCol = true;
    inv[id] = rec; console.log(id, `#${rec.index}`, rec.width ? `${rec.width}x${rec.height} ${rec.fourcc} mips ${rec.mips}` : 'no COL', `csize ${rec.csize}`, 'rows', JSON.stringify(rec.rows ?? []).slice(0, 120), 'cols', JSON.stringify(rec.cols ?? []));
  }
  fs.mkdirSync(BUILD, { recursive: true }); fs.writeFileSync(invPath, JSON.stringify(inv, null, 1)); arc.close();
}
