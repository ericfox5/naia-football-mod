// Proves a built delta: every target file is made again from the base files and the data files with the installer's
// own code (installer/src/delta.ts), only hashed, never written, and its sha256 is compared with the working copy's
// file read fresh from disk. Read-only everywhere.
//   node --experimental-transform-types tools/engine/verify-pack.ts --division d2x160 [--release <folder>] [--data <folder;folder>] [--game <game folder>]
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { applyTarget, entriesReader, fileReader, partsReader, sha256Of, type Delta, type Reader } from '../../installer/src/delta.ts';
import { archiveToc } from '../../installer/src/bgfa.ts';
import { loadDivision, REPO } from '../division/division.mjs';
const args = process.argv.slice(2); const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const DIV = loadDivision(); const E = JSON.parse(fs.readFileSync(path.join(REPO, 'divisions', DIV.key, 'division.json'), 'utf8')).install;
const x = (s: string) => path.resolve(DIV.expand(s));
const rel = path.resolve(opt('release') ?? path.join(REPO, 'installer', 'dist', DIV.key, 'release'));
const d = JSON.parse(fs.readFileSync(path.join(rel, 'engine.delta.json'), 'utf8')) as Delta;
const spec = JSON.parse(fs.readFileSync(path.join(REPO, 'installer', `generated-${DIV.key}`, 'engine-spec.json'), 'utf8')) as { targets: { name: string; file: string }[] };
// the game the base is read from: --game <game folder> (any copy of BLUS31159), default the ref copy of variants.json
const V = JSON.parse(fs.readFileSync(path.join(REPO, 'tools', 'engine', 'variants.json'), 'utf8')), game = path.resolve(opt('game') ?? x(V.ref));
let bad = 0;
const dirs = (opt('data') ?? rel).split(';'), partFile = (n: string) => path.join(dirs.find((y) => fs.existsSync(path.join(y, n))) ?? rel, n);
for (const p of d.literals.parts) { const r = fileReader(partFile(p.name)); const ok = r.size === p.size && sha256Of(r) === p.sha256; r.close(); if (!ok) bad++; console.log(`${ok ? 'ok ' : 'BAD'} data file ${p.name} ${p.size} bytes`); }
const readers: Reader[] = d.bases.map((b) => {
  const kind = b.name.slice(0, b.name.indexOf(':')), r0 = b.name.slice(b.name.indexOf(':') + 1), file = kind === 'stock' ? path.join(game, 'PS3_GAME', 'USRDIR', r0) : kind === 'disc' ? path.join(game, r0) : path.join(x(E.userFilesRef ?? '.'), r0);
  if (b.entries) { const fd = fs.openSync(file, 'r'), toc = archiveToc(fd); fs.closeSync(fd); const r = entriesReader(file, b.entries, toc.entries); console.log(`${b.name}: ${b.entries.length - r.absent.size} of ${b.entries.length} stock entries found in ${file}`); return r; }
  const r = fileReader(file); if (r.size !== b.size || sha256Of(r) !== b.sha256) { bad++; console.log(`BAD base ${b.name}`); } return r;
});
const lit = partsReader(d.literals.parts.map((p) => partFile(p.name)), d.literals.partSize, d.literals.size);
let bytes = 0, fromBase = 0, fromLit = 0; const rows: string[] = [];
for (const t of d.targets) {
  const made = applyTarget(t, readers, lit, null);
  const src = spec.targets.find((y) => y.name === t.name)!.file, h = createHash('sha256'), fd = fs.openSync(src, 'r'), buf = Buffer.alloc(8 << 20);
  for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n)); fs.closeSync(fd);
  const disk = h.digest('hex'), ok = made === disk && made === t.sha256 && fs.statSync(src).size === t.size; if (!ok) bad++;
  const b = t.ops.filter((o) => o[0] >= 0).reduce((a, o) => a + o[2], 0); bytes += t.size; fromBase += b; fromLit += t.size - b;
  if (t.size >= 1 << 20 && !/\/DLC\//.test(t.name) || !ok) rows.push(`${ok ? 'identical' : 'DIFFERENT'} | ${t.name} | ${t.size} | ${(b / 1048576).toFixed(1)} | ${((t.size - b) / 1048576).toFixed(2)} | ${made.slice(0, 16)}`);
}
const dlc = d.targets.filter((t) => /\/DLC\//.test(t.name));
console.log('result | file | bytes | MB from the user\'s files | MB from the data files | sha256 (made = working copy)'); for (const r of rows) console.log(r);
console.log(`(${dlc.length} DLC files, ${(dlc.reduce((a, t) => a + t.size, 0) / 1048576).toFixed(1)} MB, and ${d.targets.length - dlc.length - rows.length} files under 1 MB: all compared the same way)`);
console.log(`${d.targets.length} files, ${(bytes / 1048576).toFixed(0)} MB: ${(fromBase / 1048576).toFixed(0)} MB from the user's files + ${(fromLit / 1048576).toFixed(0)} MB from the data files; ${bad ? `${bad} DIFFERENT` : 'every file byte-identical to the working copy'}`);
process.exit(bad ? 1 : 0);
