// research (read only): does each target field texture use the CAS layout (scaled)? For every team's FLID, decode
// mip 2 of the original FIELD_COL and compare how white the expected 5-yard line rows are against the rows halfway
// between them, inside the expected side lines. Prints one line per field and writes thumbnails of the odd ones.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { createRequire } from 'node:module';
import { openArchive } from '../../uniforms/src/archive.mjs';
import { writePng } from '../../uniforms/src/img.mjs';
import { FE2IG, fieldEntries } from '../inventory.mjs';
const C = createRequire(import.meta.url)('../../uniforms/src/codec.cjs');
const csvPath = 'C:\\\\Users\\\\YOU\\OneDrive\\Desktop\\FCS\\Rosters\\d3-2026\\control\\stadiums\\stadiums.csv';
const lines = fs.readFileSync(csvPath, 'utf8').trim().split(/\r?\n/); const h = lines.shift().split(','); const fi = h.indexOf('FLID');
const flids = lines.map((l) => l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, ''))[fi]);
const out = process.argv[2];
const arc = openArchive(FE2IG); const F = fieldEntries(arc); const res = [];
// CAS layout at 1024x2048: goal lines 220 and 1698, 5-yard lines every 73.8 rows; side lines x 186 and 1001
const yard = (k) => 220 + k * 73.8;
for (const id of flids) {
  const e = F.get(id); const raw = arc.raw(e); const inner = C.isZlib(raw) ? zlib.inflateSync(raw) : raw;
  const big = C.parseBigfile(new Uint8Array(inner.buffer, inner.byteOffset, inner.length));
  const col = big.entries.find((x) => x.name === `${id}FIELD_COL`); const t = C.parseTexture(await C.loadEntry(col), col.name);
  const lvl = t.width === 2048 && t.mips > 1 ? 1 : 0; const m = C.decodeMip(t, lvl); const sc = m.width / 1024;
  const wh = (y) => { y = Math.round(y * sc); let n = 0, k = 0; for (let x = Math.round(260 * sc); x < Math.round(930 * sc); x++) { const o = (y * m.width + x) * 4; k++; if (Math.min(m.rgba[o], m.rgba[o + 1], m.rgba[o + 2]) > 130) n++; } return n / k; };
  let on = 0, off = 0; for (let k = 1; k < 20; k++) { on += Math.max(wh(yard(k) - 1), wh(yard(k)), wh(yard(k) + 1)); off += wh(yard(k) + 36); }
  const side = (x) => { x = Math.round(x * sc); let n = 0; for (let y = Math.round(300 * sc); y < Math.round(1600 * sc); y++) { const o = (y * m.width + x) * 4; if (Math.min(m.rgba[o], m.rgba[o + 1], m.rgba[o + 2]) > 150) n++; } return n / (1300 * sc); };
  const sides = Math.max(side(185), side(190), side(195)) + Math.max(side(992), side(997), side(1002));
  const r = { id, w: t.width, lines: on / 19, between: off / 19, sides: sides / 2 }; res.push(r);
  const odd = r.lines < 0.5 || r.sides < 0.5;
  console.log(`${id} ${t.width} lines ${r.lines.toFixed(2)} between ${r.between.toFixed(2)} sides ${r.sides.toFixed(2)}${odd ? '  <-- check' : ''}`);
  if (odd && out) writePng(path.join(out, `${id}.png`), m);
}
arc.close();
console.log(`${res.filter((r) => r.lines >= 0.5 && r.sides >= 0.5).length}/${res.length} fields match the CAS layout`);
