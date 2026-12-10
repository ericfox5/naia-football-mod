// Builds an engine division's install data: the delta from "what the user has" to the working game copy.
//   node tools/engine/build-pack.mjs --division d2x160 [--out <folder>] [--measure]
//   --no-data: write only engine.delta.json (the data files are not written; a later full run makes the same ones)
// The division's "install" block (divisions/<key>/division.json) names the working copy (game folder, game data folder,
// roster save), the 14Forever pack that is the reference for a 14Forever install, and this PC's NCAA Football 14 as
// the reference for the user's own disc and update files. Every file of the working copy becomes a target; make-delta
// writes it as ranges of the base files plus new bytes. Output (default installer/dist/<key>/release/, the folder a release is made from):
//   engine.delta.json   the ranges (goes inside the exe)
//   <dataName>.001 ...  the new bytes (shipped next to the exe)
// --measure writes nothing and prints the sizes. Read-only on the working copy, the pack and the game.
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { loadDivision, REPO } from '../division/division.mjs';
import { assertPackable, neverPacked } from './pack-guard.mjs'; // PS3_UPDATE and anything else no division ever packs
const args = process.argv.slice(2); const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
// --config <file>: an install block that is not a division of this repo (the FCS mod's engine build); KEY names its folders
const DIV = loadDivision(opt('config') ? 'd3' : undefined); const CFG = opt('config') ? JSON.parse(fs.readFileSync(opt('config'), 'utf8')) : null, KEY = CFG ? CFG.key : DIV.key;
const E = CFG ? CFG.install : JSON.parse(fs.readFileSync(path.join(REPO, 'divisions', DIV.key, 'division.json'), 'utf8')).install; if (!E) throw new Error(`${KEY}: no "install" block`);
const x = (s) => path.resolve(DIV.expand(s)); const fwd = (s) => s.split(path.sep).join('/');
const walk = (dir, keep = () => true) => { const out = []; const go = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { const p = path.join(d, e.name), rel = fwd(path.relative(dir, p)); if (!keep(rel, e.isDirectory())) continue; if (e.isDirectory()) go(p); else out.push(rel); } }; go(dir); return out; };
const under = (list) => (rel) => list.some((i) => rel === i || rel.startsWith(`${i}/`) || i.startsWith(`${rel}/`));
const notArchive = (rel, isDir) => isDir || !/\.ast(\.|$)/i.test(rel);

const disc = x(E.copy.disc), hdd = x(E.copy.hdd);
// the base: only what every copy of the game has (tools/engine/stock-set.ts), read here from the ref copy
const V = JSON.parse(fs.readFileSync(path.join(REPO, 'tools', 'engine', 'variants.json'), 'utf8')), refDisc = x(V.ref);
const stockFile = path.join(REPO, 'installer', 'generated-engine', 'stock-set.json'); if (!fs.existsSync(stockFile)) throw new Error('run tools/engine/stock-set.ts first');
const STOCK = JSON.parse(fs.readFileSync(stockFile, 'utf8'));
const bases = [
  ...Object.entries(STOCK.archives).map(([a, entries]) => ({ name: `stock:${a}`, file: path.join(refDisc, 'PS3_GAME', 'USRDIR', a), entries })),
  ...Object.entries(STOCK.files).map(([rel, f]) => ({ name: `disc:${rel}`, file: path.join(refDisc, rel), sha256: f.sha256 })),
  // files the user must already have and that are never shipped (FCS: TheFloridaManCustoms' DLC), read here from a reference folder
  ...(E.userFiles ?? []).flatMap((g) => walk(x(g.dir)).map((rel) => ({ name: `${g.as}${rel}`, file: path.join(x(g.dir), rel) }))),
];
const leftOut = []; // a working copy's PS3_UPDATE (Sony's system update from the disc) stays where it is and is never packed
const targets = [
  ...walk(disc, (rel, isDir) => { if (neverPacked(`disc/${rel}`)) { leftOut.push(`disc/${rel}${isDir ? '/' : ''}`); return false; } return isDir || !/\.(bak|prev|part)\b|\.bak-/i.test(rel); }).map((rel) => ({ name: `disc/${rel}`, file: path.join(disc, rel) })),
  ...walk(hdd, under(E.copy.hddInclude)).filter((rel) => !(E.copy.hddExclude ?? []).some((r) => new RegExp(r, 'i').test(rel))).map((rel) => ({ name: `hdd/${rel}`, file: path.join(hdd, rel) })),
  ...E.copy.saves.flatMap((s) => walk(x(s)).map((rel) => ({ name: `save/${path.basename(x(s))}/${rel}`, file: path.join(x(s), rel) }))),
].filter((t) => { // tool backup folders (backup-*, undo) left inside a game folder hold local paths and old copies: never ship them
  const skip = /(^|[\/])(backup-[^\/]*|undo)[\/]/i.test(t.name);
  if (skip) console.log(`skipped (tool backup folder): ${t.name}`);
  return !skip;
});
for (const n of leftOut) console.log(`LEFT OUT (never packed): ${n} - ${neverPacked(n.replace(/\/$/, ''))}`);
assertPackable(targets.map((t) => t.name), `${KEY}: build-pack`); // stops if any other way ever adds one
if (E.eboot) { // the build's program, as built; it must be what the working copy runs
  const built = fs.readFileSync(x(E.eboot)), t = targets.find((t) => t.name === 'hdd/USRDIR/EBOOT.BIN');
  if (!t || !fs.readFileSync(t.file).equals(built)) throw new Error(`the working copy's EBOOT.BIN is not ${E.eboot}`);
}
const outDir = path.resolve(opt('out') ?? path.join(REPO, 'installer', 'dist', KEY, 'release'));
const specFile = path.join(REPO, 'installer', `generated-${KEY}`, 'engine-spec.json'); fs.mkdirSync(path.dirname(specFile), { recursive: true });
fs.writeFileSync(specFile, JSON.stringify({ name: 'engine', litName: E.dataName, bases, targets }));
console.log(`${KEY}: ${targets.length} target files, ${bases.length} base files`);
const r = spawnSync(process.execPath, ['--max-old-space-size=4096', path.join(REPO, 'tools', 'engine', 'make-delta.mjs'), '--spec', specFile, ...(args.includes('--measure') ? [] : ['--out', outDir]), ...(opt('part-mib') ? ['--part-mib', opt('part-mib')] : []), ...(args.includes('--no-data') ? ['--no-data'] : [])], { stdio: 'inherit' });
process.exit(r.status ?? 1);
