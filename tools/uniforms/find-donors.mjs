// Donor finder: lists the uniform bigfiles in an NCAA Football 14 archive that are still EA's own build, extracts
// them (read only) to .build/uniforms/donor-candidates, decodes the baked colour texture to PNG and writes contact sheets.
//   node find-donors.mjs [--archive <qkl_fe2ig.ast>] [--also <other copy>,<other copy>] [--all]
// "EA's own build" test (see README, Donor provenance): EA's packer writes the smallest TOC field widths that fit
// (3-byte offsets and sizes for a 1-2 MB bigfile: header words 0x03080100/0x303 or narrower); every community tool
// (and this one) writes 4-byte fields (0x04080100/0x404). A nested bigfile with narrow fields was never repacked.
// --also cross-checks that the same entry bytes sit in other archive copies (different mod builds).
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'; import { createRequire } from 'node:module';
import { openArchive, indexArchive } from './src/archive.mjs'; import { writePng, contactSheet, resize } from './src/img.mjs';
import { BUILD, DEFAULT_ARCHIVE } from './src/paths.mjs';
const C = createRequire(import.meta.url)('./src/codec.cjs');
const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const archive = arg('--archive') || DEFAULT_ARCHIVE, also = (arg('--also') || '').split(',').filter(Boolean), all = args.includes('--all');
const OUT = path.join(BUILD, 'donor-candidates');
const sha1 = (b) => createHash('sha1').update(b).digest('hex');

const arc = openArchive(archive), rows = indexArchive(arc), others = also.map((f) => openArchive(f));
const uni = rows.filter((r) => r.names.some((n) => /^[A-Z0-9]{6}_(JERSEY|HELMET|PANTSX)_\d{4}_[A-Z0-9]+$/i.test(n)));
const eaBuilt = (r) => !r.widths.startsWith('4080100');
console.log(`${archive}: ${rows.length} nested bigfiles, ${uni.length} uniform parts, ${uni.filter(eaBuilt).length} with EA-packer field widths`);
const report = [], sheets = { jersey: [], helmet: [], pantsx: [] };
for (const r of uni) {
  if (!all && !eaBuilt(r)) continue;
  const scene = r.names.find((n) => /^[A-Z0-9]{6}_(JERSEY|HELMET|PANTSX)_\d{4}_[A-Z0-9]+$/i.test(n)), type = scene.split('_')[1].toLowerCase();
  const e = arc.entries[r.index], bytes = arc.bytes(e), big = C.parseBigfile(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), scene);
  // entries all named for the scene (a mismatch means the entry was overwritten with another part's file)
  const consistent = r.names.every((n) => n.toUpperCase().startsWith(scene.toUpperCase()));
  // the archive must resolve <scene>_BIG to this very entry
  const resolves = arc.find(`${scene}_BIG`)?.index === r.index;
  const same = others.map((o) => { const oe = o.find(`${scene}_BIG`); try { return oe ? sha1(o.bytes(oe)) === sha1(bytes) : null; } catch { return false; } });
  const rec = { scene, type, index: r.index, widths: r.widths, eaBuilt: eaBuilt(r), consistent, resolves, bytes: bytes.length, sha1: sha1(bytes), sameInOtherCopies: same, textures: [] };
  const dir = path.join(OUT, scene); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${scene}_big.ast`), bytes);
  for (const en of big.entries) {
    await C.loadEntry(en); if (C.entryKind(en.name) !== 'texture') { rec.textures.push({ name: en.name, kind: C.entryKind(en.name), bytes: en.data.length }); continue; }
    let t; try { t = C.parseTexture(en.data, en.name); } catch (err) { rec.textures.push({ name: en.name, error: String(err.message), magic: Buffer.from(en.data.subarray(0, 4)).toString('hex') }); rec.unreadable = true; continue; }
    const img = C.decodeMip(t, 0); rec.textures.push({ name: en.name, fourcc: t.fourcc, width: t.width, height: t.height, mips: t.mips });
    writePng(path.join(dir, `${en.name}.png`), img);
    if (/BAKED_COL$/.test(en.name) && !/RIDDELL/.test(en.name)) sheets[type].push({ img: resize(img, img.width >> 2, img.height >> 2), label: `${scene.replace(/_(JERSEY|HELMET|PANTSX)_/, ' ')}${rec.eaBuilt ? '' : ' (repacked)'}`, opaque: true });
  }
  report.push(rec);
}
fs.writeFileSync(path.join(OUT, 'candidates.json'), JSON.stringify({ archive, crossChecked: also, candidates: report }, null, 1));
for (const [type, cells] of Object.entries(sheets)) for (let i = 0; i < cells.length; i += 48) {
  const sh = type === 'jersey' ? { cols: 8, cw: 200, ch: 400 } : { cols: 6, cw: 320, ch: 160 };
  writePng(path.join(OUT, `sheet-${type}-${1 + i / 48}.png`), contactSheet(cells.slice(i, i + 48), { ...sh, scale: 1 }));
}
console.log(`${report.length} parts extracted to ${OUT}; ${report.filter((r) => !r.consistent || !r.resolves).length} with mismatched names`);
