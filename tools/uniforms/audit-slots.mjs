// Fall-through audit. For every slot we dress, decode the game archive's own <SLOT>_MIXANDMATCH (read only) and list
// each part it names, of any type, with where that bigfile resolves: a stock archive entry (qkl_fe2ig or qkl_misc), one
// of our files, or nowhere (MISSING: loading it crashes). Then check our XML for that slot declares parts of every type
// the archive XML uses for every official we declare, so nothing can fall through to the archive's parts.
//   node audit-slots.mjs [out dir] [--archive <qkl_fe2ig.ast>] [--extra <XML>,<XML>] [--extra-dir <dir>,<dir>]
// Writes <out dir>/audit-slots.csv.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { RUN, DLC_PREFIX, DEFAULT_ARCHIVE } from './src/paths.mjs'; import { openArchive } from './src/archive.mjs';
const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const OUT = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) || path.join(RUN, 'out');
const fe2ig = arg('--archive') || DEFAULT_ARCHIVE, arcs = [openArchive(fe2ig), openArchive(fe2ig.replace(/qkl_fe2ig\.ast$/i, 'qkl_misc.ast'))];
const extraXml = (arg('--extra') || '').split(',').filter(Boolean), extraDirs = (arg('--extra-dir') || '').split(',').filter(Boolean);
// our files: the generated DLC folders plus any extra set folders (WPU)
const ours = new Set();
for (const d of [...fs.readdirSync(OUT).filter((f) => f.startsWith(DLC_PREFIX)).map((f) => path.join(OUT, f)), ...extraDirs]) for (const f of fs.readdirSync(d)) ours.add(f.replace(/\.ast$/i, '').toUpperCase());
const parse = (x) => ({ officials: [...x.matchAll(/<officialType name="([^"]+)"/g)].map((m) => m[1]),
  parts: [...x.matchAll(/<part name="([^"]*)"[^>]*type="(\w+)"[^>]*>([\s\S]*?)<\/part>/g)].map((m) => ({ name: m[1], type: m[2], bigfile: /<bigfile name="([^"]+)"/.exec(m[3])?.[1], officials: [...m[3].matchAll(/<official name="([^"]+)"/g)].map((o) => o[1]) })) });
const resolve = (bf) => (ours.has(bf.toUpperCase()) ? 'ours' : arcs[0].find(bf) ? 'stock qkl_fe2ig' : arcs[1].find(bf) ? 'stock qkl_misc' : 'MISSING');
const ourXmls = new Map();
for (const d of fs.readdirSync(OUT).filter((f) => f.startsWith(DLC_PREFIX))) for (const f of fs.readdirSync(path.join(OUT, d))) { const m = /^([A-Z0-9]{6})_Pack0_MixAndMatch\.XML$/i.exec(f); if (m) ourXmls.set(m[1].toUpperCase(), path.join(OUT, d, f)); }
for (const f of extraXml) ourXmls.set(path.basename(f).slice(0, 6).toUpperCase(), f);
const afterFile = arg('--archive-xml'), afterInstall = afterFile ? JSON.parse(fs.readFileSync(afterFile, 'utf8')) : null;
const rows = [], summary = { slots: 0, archiveParts: 0, missing: 0, fallThrough: 0, replaced: 0, pickerMissing: [] };
for (const [slot, file] of [...ourXmls].sort()) {
  summary.slots++;
  const mine = parse(fs.readFileSync(file, 'latin1')), e = arcs[0].find(`${slot}_MIXANDMATCH`);
  for (const p of mine.parts) { const r = resolve(p.bigfile); if (r === 'MISSING') rows.push({ slot, source: 'ours', officials: p.officials.join('/'), type: p.type, part: p.name, bigfile: p.bigfile, resolves: r, fallsThrough: '' }); }
  if (!e) { rows.push({ slot, source: 'archive', officials: '', type: '', part: '', bigfile: '', resolves: 'no archive XML for this slot', fallsThrough: '' }); continue; }
  // --archive-xml <manifest>: the archive entry as it will be after install (the replacement from build-archive-xml.mjs)
  const repl = afterInstall?.entries.find((x) => x.entry === `${slot}_MIXANDMATCH`);
  const archBytes = repl ? zlib.inflateSync(fs.readFileSync(path.join(path.dirname(afterFile), repl.file))) : arcs[0].bytes(e);
  if (afterInstall && repl) summary.replaced++;
  const arch = parse(archBytes.toString('latin1'));
  // the picker lists every part of every type, officials or not: count those that resolve nowhere
  for (const p of arch.parts) if (resolve(p.bigfile) === 'MISSING') summary.pickerMissing.push(`${slot} ${p.type}:${p.bigfile}`);
  for (const p of arch.parts) {
    summary.archiveParts++; const r = resolve(p.bigfile); if (r === 'MISSING') summary.missing++;
    // would this archive part be used? only if one of our officials has no part of this type in our XML
    const gaps = mine.officials.filter((o) => !mine.parts.some((q) => q.type === p.type && q.officials.includes(o)));
    if (gaps.length) summary.fallThrough++;
    // the same question for our XMLs as they were before glove parts were added (2026-11-30 crash)
    const before = mine.officials.filter((o) => !mine.parts.some((q) => q.type !== 'gloves' && q.type === p.type && q.officials.includes(o)));
    rows.push({ slot, source: 'archive', officials: p.officials.join('/'), type: p.type, part: p.name, bigfile: p.bigfile, resolves: r, fallsThrough: gaps.join('/'), fellThroughBefore: before.join('/') });
  }
}
const cols = ['slot', 'source', 'officials', 'type', 'part', 'bigfile', 'resolves', 'fallsThrough', 'fellThroughBefore'], q = (v) => (/[",\n]/.test(v ?? '') ? `"${String(v).replace(/"/g, '""')}"` : v ?? '');
fs.writeFileSync(path.join(OUT, 'audit-slots.csv'), [cols.join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n') + '\n');
const missing = rows.filter((r) => r.resolves === 'MISSING'), falls = rows.filter((r) => r.fallsThrough), before = rows.filter((r) => r.fellThroughBefore);
console.log(`before glove parts: ${before.length} archive parts could fall through, on ${new Set(before.map((r) => r.slot)).size} slots; ${before.filter((r) => r.resolves === 'MISSING').length} of them resolve nowhere (crash):`);
for (const r of before) console.log(`  ${r.slot} ${r.type} ${r.bigfile} -> ${r.resolves}`);
console.log(`${summary.slots} slots; archive XMLs name ${summary.archiveParts} parts, ${summary.missing} of them resolve nowhere (MISSING)`);
console.log(`archive parts that could still be used (a type/official our XML leaves open): ${falls.length}`);
for (const r of falls.slice(0, 30)) console.log(`  ${r.slot} ${r.type} ${r.bigfile} (${r.resolves}) for ${r.fallsThrough}`);
const bySlot = {}; for (const r of missing.filter((x) => x.source === 'archive')) (bySlot[r.slot] ??= []).push(`${r.type}:${r.bigfile}`);
console.log(`archive parts that resolve nowhere, by slot (${Object.keys(bySlot).length} slots):`); for (const [s, l] of Object.entries(bySlot)) console.log(`  ${s}: ${l.join(' ')}`);
const oursMissing = missing.filter((x) => x.source === 'ours'); console.log(oursMissing.length ? `OUR parts that resolve nowhere: ${oursMissing.map((r) => `${r.slot} ${r.bigfile}`).join(', ')}` : 'every part our XMLs name resolves');
console.log(`written ${path.join(OUT, 'audit-slots.csv')}`);
if (afterInstall) console.log(`after install (${summary.replaced} archive entries replaced from ${afterFile}): ${summary.pickerMissing.length} parts of any type, in archive or DLC definitions, resolve nowhere${summary.pickerMissing.length ? ':\n  ' + summary.pickerMissing.join('\n  ') : ''}`);
else console.log(`picker reach (every part of every type in the current archive XMLs): ${summary.pickerMissing.length} resolve nowhere`);
process.exit(falls.length || oursMissing.length || (afterInstall && summary.pickerMissing.length) ? 1 : 0);
