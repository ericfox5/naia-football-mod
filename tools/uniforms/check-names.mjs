// Name clash check: no generated bigfile (or any entry inside one) may share a name with an archive entry, a bigfile
// nested in the archive, or a file already in a DLC folder. Reads only.
//   node check-names.mjs [out dir] [--archive a.ast,b.ast] [--dlc dir,dir]
import fs from 'node:fs'; import path from 'node:path';
import { RUN, DLC_PREFIX, DEFAULT_ARCHIVE } from './src/paths.mjs'; import { C } from './src/stock.mjs'; import { openArchive, indexArchive } from './src/archive.mjs';
const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const OUT = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) || path.join(RUN, 'out');
const archives = (arg('--archive') || DEFAULT_ARCHIVE).split(',').filter((f) => fs.existsSync(f)), dlcs = (arg('--dlc') || '').split(',').filter((d) => fs.existsSync(d));
const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
const mine = new Map(); // upper-case name -> file
for (const rel of Object.keys(manifest.files)) {
  if (!/_big\.ast$/i.test(rel)) { mine.set(path.basename(rel).toUpperCase(), rel); continue; }
  mine.set(path.basename(rel).replace(/\.ast$/i, '').toUpperCase(), rel);
  for (const e of C.parseBigfile(new Uint8Array(fs.readFileSync(path.join(OUT, rel)))).entries) if (!/METALLICPATTERN/.test(e.name)) mine.set(e.name.toUpperCase(), rel);
}
const clashes = [], slotsStock = new Map();
const slots = new Set(Object.keys(manifest.teams));
for (const f of archives) {
  const a = openArchive(f), inner = new Set();
  for (const [n, rel] of mine) if (a.find(n)) clashes.push(`${n} (${rel}) = an entry of ${f}`);
  for (const r of indexArchive(a)) for (const n of r.names) { inner.add(n.toUpperCase()); const s = n.slice(0, 6).toUpperCase(); if (slots.has(s) && /^[A-Z0-9]{6}_(HELMET|JERSEY|PANTSX)_\d{4}_[A-Z0-9]+$/i.test(n)) { if (!slotsStock.has(s)) slotsStock.set(s, new Set()); slotsStock.get(s).add(n.toUpperCase()); } }
  for (const [n, rel] of mine) if (inner.has(n)) clashes.push(`${n} (${rel}) = a name inside a bigfile of ${f}`);
  a.close();
}
// The division's own DLC folders (<prefix>*) in a DLC tree are an earlier install of this very set, not another mod's files
for (const d of dlcs) for (const sub of fs.readdirSync(d)) { const p = path.join(d, sub); if (!fs.statSync(p).isDirectory() || sub.toUpperCase().startsWith(DLC_PREFIX.toUpperCase())) continue; for (const f of fs.readdirSync(p)) { const n = f.replace(/\.ast$/i, '').toUpperCase(); if (mine.has(n) || mine.has(f.toUpperCase())) clashes.push(`${f} (${mine.get(n) ?? mine.get(f.toUpperCase())}) = ${path.join(sub, f)} in ${d}`); } }
const years = new Set([...slotsStock.values()].flatMap((s) => [...s].map((n) => n.split('_')[2])));
console.log(`${mine.size} generated names (bigfiles, their entries, XMLs) checked against ${archives.length} archive(s) and ${dlcs.length} DLC folder(s)`);
console.log(`stock parts of these ${slots.size} slots in the archive: ${[...slotsStock.values()].reduce((s, x) => s + x.size, 0)} names, years ${[...years].sort().join(', ')}; generated year(s) ${[...new Set([...mine.keys()].map((n) => /^[A-Z0-9]{6}_(?:HELMET|JERSEY|PANTSX)_(\d{4})_/.exec(n)?.[1]).filter(Boolean))].join(", ")}`);
// An XML's name is fixed by its slot (<CSAT>_Pack0_MixAndMatch.XML), so it can only "clash" with another mod's XML for the
// same slot: that is an install rule (no FCS_DLC_* folders beside this set), not a naming problem.
const xmlSame = clashes.filter((c) => /_Pack0_MixAndMatch\.XML/i.test(c)), real = clashes.filter((c) => !xmlSame.includes(c));
console.log(`${xmlSame.length} XML name(s) also in the DLC folders checked: those folders must not be installed beside this set`);
console.log(real.length ? `CLASHES:\n${real.join('\n')}` : 'no bigfile or entry name clashes');
process.exit(real.length ? 1 : 0);
