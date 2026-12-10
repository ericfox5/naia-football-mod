// Pulls the stock scenes listed in src/donors.mjs out of the game archive (read only) into .build/uniforms/stock, after
// checking each is EA's own packing, and records the evidence in stock/provenance.json.
//   node extract-stock.mjs [--archive <qkl_fe2ig.ast>] [--also <copy>,<copy>]
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'; import { createRequire } from 'node:module';
import { openArchive } from './src/archive.mjs'; import { BUILD, DEFAULT_ARCHIVE } from './src/paths.mjs'; import { ALL_SCENES, MISC_SCENES } from './src/donors.mjs';
const C = createRequire(import.meta.url)('./src/codec.cjs');
const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const archive = arg('--archive') || DEFAULT_ARCHIVE, also = (arg('--also') || '').split(',').filter(Boolean);
const OUT = path.join(BUILD, 'stock'), sha1 = (b) => createHash('sha1').update(b).digest('hex');
// gloves live in qkl_misc.ast beside qkl_fe2ig.ast (same folder in every copy)
const misc = (f) => f.replace(/qkl_fe2ig\.ast$/i, 'qkl_misc.ast');
const arcs = { fe2ig: openArchive(archive), misc: openArchive(misc(archive)) }, otherArcs = { fe2ig: also.map(openArchive), misc: also.map((f) => openArchive(misc(f))) }, prov = { archive, crossChecked: also, scenes: {} };
fs.mkdirSync(OUT, { recursive: true });
for (const scene of ALL_SCENES) {
  const which = MISC_SCENES.has(scene) ? 'misc' : 'fe2ig', arc = arcs[which], others = otherArcs[which];
  const e = arc.find(`${scene}_BIG`); if (!e) throw new Error(`${scene}_BIG is not in ${arc.file}`);
  const bytes = arc.bytes(e), w8 = bytes.readUInt32LE(32), w9 = bytes.readUInt32LE(36);
  const big = C.parseBigfile(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), scene);
  const eaPacked = w8 !== 0x04080100 || w9 !== 0x404; // community tools (and codec.cjs) always write 4-byte fields
  const own = big.entries.filter((x) => x.name.toUpperCase().startsWith(scene.toUpperCase())).length;
  // qkl_misc's team gloves are nearly all 4-byte packed (119 of 127), so there the field test proves nothing; their
  // evidence is the cross-copy identity and the scene-named entries
  if (!eaPacked && which === 'fe2ig') throw new Error(`${scene}: 4-byte TOC fields, repacked after EA (not provably stock)`);
  if (!big.entries.some((x) => x.name.toUpperCase() === scene.toUpperCase())) throw new Error(`${scene}: the bigfile holds no scene of that name (entry overwritten)`);
  prov.scenes[scene] = { archive: arc.file, archiveIndex: e.index, bytes: bytes.length, sha1: sha1(bytes), tocWidths: `${w8.toString(16)}/${w9.toString(16)}`, eaPacked, entries: big.entries.map((x) => x.name),
    entriesNamedForScene: `${own}/${big.entries.length}`, identicalInOtherCopies: others.map((o) => { const oe = o.find(`${scene}_BIG`); try { return oe ? sha1(o.bytes(oe)) === sha1(bytes) : null; } catch { return false; } }) };
  fs.writeFileSync(path.join(OUT, `${scene}_big.ast`), bytes);
  console.log(`${scene}: #${e.index} ${prov.scenes[scene].tocWidths} ${own}/${big.entries.length} entries named for it, other copies ${prov.scenes[scene].identicalInOtherCopies.join(',') || '-'}`);
}
fs.writeFileSync(path.join(OUT, 'provenance.json'), JSON.stringify(prov, null, 1));
console.log(`${ALL_SCENES.length} stock scenes in ${OUT}`);
