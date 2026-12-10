// team-ratings-naia.mts: NAIA team ratings (TEAM TRQB TRRB TROL TRDL TRLB TRDB TRST TROF TRDE TROV) = the game's own values.
// Why (2026-12-10, release 1.0.0 job): Play Now shows the STORED ratings, and no NAIA build ever set them: every NAIA team
// kept the ratings of the stock team whose slot it took (Judson 93 OVR, Marian (IN) 95; a new dynasty computes Judson 45).
// Same fix as D3 (${ENGINE_TOOLS}\d3-160\team-ratings-160-d3.mts): a fresh NAIA dynasty at week 1 (RPCS3 save
// rp\saves\f1-week1, c3 data) holds the game's own values; a team whose depth-chart starters (POVR in the order of the
// rating model's slots) still match that save gets those values exactly; any other team gets D3's fitted model
// (d3-160\team-rating-model-d3.json) and is listed. Open Slot rows (TTYP 1, no players) are left alone.
//   npx tsx team-ratings-naia.mts --extract <dynasty USR-DATA>   writes team-ratings-game-naia.csv beside this file
//   npx tsx team-ratings-naia.mts <roster USR-DATA> [--dry]        rewrites the save in place (refuses a hard link)
// Run from football-sim-project, LAST on the roster save (after data-c3.mts), then put the DB into qkl_boot's built-in
// roster entry 092f677e439a5110.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { parseTdb, serializeTdb, verifyTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
const HERE = path.dirname(fileURLToPath(import.meta.url)), CSV = path.join(HERE, 'team-ratings-game-naia.csv');
const M = JSON.parse(fs.readFileSync('${ENGINE_TOOLS}/d3-160/team-rating-model-d3.json', 'utf8'));
const FIELDS = ['TRQB', 'TRRB', 'TROL', 'TRDL', 'TRLB', 'TRDB', 'TRST', 'TROF', 'TRDE', 'TROV'];
const rows = (t: any) => [...Array(t.recordCount).keys()].map((i) => t.row(i));
function starters(db: any) { // tgid -> starters' POVR in model slot order ('' when a slot is short)
  const P = new Map(rows(db.table('PLAY')).map((r: any) => [Number(r.PGID), r])), D = rows(db.table('DCHT')), out = new Map<number, number[] | null>();
  const T = db.table('TEAM'); for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; const tg = Number(T.get(i, 'TGID')), dc: Record<string, number[]> = {};
    for (const d of D.filter((d: any) => Number(d.TGID) === tg).sort((a: any, b: any) => Number(a.ddep) - Number(b.ddep))) { const pl: any = P.get(Number(d.PGID)); if (pl) (dc[String(d.PPOS)] ??= []).push(Number(pl.POVR)); }
    const f: number[] = []; let ok = true; for (const [pos, k] of M.slots as [string, number][]) { const v = dc[pos] ?? []; if (v.length < k) { ok = false; break; } f.push(...v.slice(0, k)); }
    out.set(tg, ok ? f : null); }
  return out; }
const args = process.argv.slice(2);
if (args[0] === '--extract') {
  const db: any = parseTdb(new Uint8Array(fs.readFileSync(args[1]!))), S = starters(db), T = db.table('TEAM'), lines = [['tgid', 'name', 'sig', ...FIELDS].join(',')];
  for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; const tg = Number(T.get(i, 'TGID')), s = S.get(tg);
    lines.push([tg, `"${String(T.get(i, 'TDNA')).replace(/"/g, '""')}"`, s ? s.join('-') : '', ...FIELDS.map((k) => Number(T.get(i, k)))].join(',')); }
  fs.writeFileSync(CSV, lines.join('\n') + '\n'); console.log(`${lines.length - 1} teams -> ${CSV} (from ${args[1]})`); process.exit(0);
}
const p = args[0]!, dry = args.includes('--dry');
if (!dry && fs.statSync(p).nlink > 1) throw new Error('shared hard link: refusing');
const [gh, ...gr] = fs.readFileSync(CSV, 'utf8').trim().split(/\r?\n/); const GH = gh!.split(',');
const game = new Map(gr.map((l) => { const c = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((x) => x.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')); const o: any = Object.fromEntries(GH.map((k, i) => [k, c[i] ?? ''])); return [Number(o.tgid), o]; }));
const bytes = fs.readFileSync(p), db: any = parseTdb(new Uint8Array(bytes)), S = starters(db), T = db.table('TEAM');
let exact = 0, same = 0; const modelled: string[] = [], skipped: string[] = [], all: [string, number, number][] = [];
for (let i = 0; i < T.recordCount; i++) {
  if (Number(T.get(i, 'TTYP')) !== 0) continue; const tg = Number(T.get(i, 'TGID')), f = S.get(tg), before = Number(T.get(i, 'TROV'));
  if (!f) { skipped.push(String(T.get(i, 'TDNA'))); continue; }
  const g = game.get(tg); const want: Record<string, number> = {};
  if (g && g.sig === f.join('-')) { for (const k of FIELDS) want[k] = Number(g[k]); exact++; }
  else { const x = [...f, 1]; for (const k of FIELDS) want[k] = Math.max(0, Math.min(99, Math.round((M.fields[k].w as number[]).reduce((s, v, j) => s + v * x[j]!, 0)))); modelled.push(String(T.get(i, 'TDNA'))); }
  if (FIELDS.every((k) => Number(T.get(i, k)) === want[k])) same++; for (const k of FIELDS) T.set(i, k, want[k]);
  all.push([String(T.get(i, 'TDNA')), before, Number(T.get(i, 'TROV'))]);
}
all.sort((a, b) => b[2] - a[2]);
console.log(`team ratings: ${exact} teams = the game's own dynasty values; ${modelled.length} by the D3 model${modelled.length ? ': ' + modelled.join(', ') : ''}; skipped (incomplete depth chart): ${skipped.join(', ') || 'none'}; already right: ${same}`);
console.log('top:', all.slice(0, 8).map((x) => `${x[0]} ${x[1]}->${x[2]}`).join(', ')); console.log('bottom:', all.slice(-6).map((x) => `${x[0]} ${x[1]}->${x[2]}`).join(', '));
const j = all.find((x) => x[0] === 'Judson'); if (j) console.log(`Judson TROV ${j[1]} -> ${j[2]}`);
if (dry) process.exit(0);
const out = serializeTdb(db, { padTo: bytes.length }); if (verifyTdb(out, parseTdb(out)).length) throw new Error('checksum');
const a: any = parseTdb(new Uint8Array(bytes)), b: any = parseTdb(out);
if (a.tables.length !== b.tables.length) throw new Error('table count');
for (const x of a.tables) { const name = x.name; if (name === 'TEAM') continue; const y = b.table(name); if (x.recordCount !== y.recordCount) throw new Error(name); for (let i = 0; i < x.recordCount; i++) if (JSON.stringify(x.row(i)) !== JSON.stringify(y.row(i))) throw new Error(`unexpected ${name} change`); }
{ const x = a.table('TEAM'), y = b.table('TEAM'); if (x.recordCount !== y.recordCount) throw new Error('TEAM rows'); for (let i = 0; i < x.recordCount; i++) { const r = x.row(i), s = y.row(i); for (const k of Object.keys(r)) if (!FIELDS.includes(k) && r[k] !== s[k]) throw new Error(`unexpected TEAM ${k} change on row ${i}`); if (Number(r.TTYP) !== 0) for (const k of FIELDS) if (r[k] !== s[k]) throw new Error(`TTYP ${r.TTYP} row ${i} changed`); } }
fs.writeFileSync(p, out); console.log('written', p);
