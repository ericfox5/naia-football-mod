// Dynasty saves made with an earlier version of an engine build (division.json install.repairSaves: { rows }).
// Why: the first release's dynasty template had 511 rows in the coach tables (COCH, CPRF, CSKL). A 160-team dynasty starts
// with 495 coaches, the first off-season wants about 55 new ones and gets 16, and about 37 coordinator jobs stay empty.
// The fixed build starts new dynasties with bigger tables; a dynasty saved before that still has the small ones.
// What this does to such a save (same work as d3-138-engine coach-table-fix.mts repair-save, which made the checked
// reference output): the three tables grow to <rows>, and every team without an offensive or defensive coordinator gets
// a coach restored from a deleted row (same job first, then the other coordinator job, then a former head coach), written
// as a new row with skill, profile and contract rows. The save file keeps its size. The save folder is copied to the
// backups first. RPCS3 does not check save signatures; a real PS3 would need the save re-signed.
import fs from 'node:fs';
import path from 'node:path';
import { TARGET } from './constants.ts';
import { ENGINE } from './division.ts';
import { parseTdb, serializeTdb, verifyTdb } from './lib/tdb/index.ts';
import { homeUser } from './rpcs3.ts';
import type { Ctx, Step } from './steps.ts';

const TABLES = ['COCH', 'CPRF', 'CSKL'];
export interface Repaired { out: Uint8Array; grown: string[]; filled: number; stillEmpty: string[]; /** saved while the off-season's coaching carousel is running: the tables grew and no job was filled here */ carousel: boolean }
/** The repaired save (USR-DATA), or null when its coach tables already have <rows> rows. Throws on a file it cannot read. */
export function repairSave(src: Uint8Array, rows: number): Repaired | null {
  const db: any = parseTdb(new Uint8Array(src));
  for (const n of [...TABLES, 'TEAM', 'CONT']) if (!db.tables.some((t: any) => t.name === n)) throw new Error(`not a dynasty save (no ${n} table)`);
  const small = TABLES.some((n) => db.table(n).header.maxRecords < rows);
  const counts = new Map<string, number>(db.tables.map((t: any) => [t.name, t.recordCount]));
  const grown = !small ? [] : TABLES.map((n) => { const t = db.table(n), was = t.header.maxRecords; if (was < rows) t.growTable(rows); return `${n} ${was} -> ${t.header.maxRecords}`; });
  const C = db.table('COCH'), T = db.table('TEAM'), K = db.table('CSKL'), P = db.table('CPRF'), N = db.table('CONT');
  const teams: number[] = []; for (let i = 0; i < T.recordCount; i++) if (Number(T.get(i, 'TTYP')) === 0) teams.push(Number(T.get(i, 'TGID')));
  // Deleted rows: a table header keeps (count << 16 | first deleted row); each deleted row holds the next one's index in
  // its first two bytes (0xffff ends the list). A coach who lost his job is a deleted row; the game skips it. A restored
  // coach is written as a NEW row and the deleted lists are left alone.
  const deleted = (t: any) => { const u = t.header.unknown2 >>> 0, cnt = u >>> 16, len = t.header.lengthBytes; let r = u & 0xffff; const s: number[] = [];
    while (s.length < cnt) { if (r >= t.recordCount || s.includes(r)) throw new Error(`${t.name}: deleted-row list is broken`); s.push(r); r = (t.data[r * len] << 8) | t.data[r * len + 1]; }
    if (r !== 0xffff) throw new Error(`${t.name}: deleted-row list does not end where the header says`); return s; };
  const dC = deleted(C), dK = new Set(deleted(K)), dP = new Set(deleted(P)), dN = new Set(deleted(N)); const dCs = new Set(dC);
  const live = (t: any, d: Set<number>) => [...Array(t.recordCount).keys()].filter((i) => !d.has(i));
  const staff = live(C, dCs).map((i) => ({ i, cc: Number(C.get(i, 'CCID')), tg: Number(C.get(i, 'TGID')), pos: Number(C.get(i, 'COPS')) })); const liveCc = new Set(staff.map((c) => c.cc));
  const pool = dC.map((i) => ({ i, cc: Number(C.get(i, 'CCID')), pos: Number(C.get(i, 'COPS')) })).filter((c) => !liveCc.has(c.cc)).sort((a, b) => a.i - b.i);
  const stillEmpty: string[] = []; let filled = 0;
  const hasLive = (t: any, d: Set<number>, cc: number) => live(t, d).some((i) => Number(t.get(i, 'CCID')) === cc);
  // skill and profile rows for a restored coach are copied from the lowest-level working coordinator of the same job
  const donor = (pos: number) => { let best = -1, lvl = 1e9; for (const i of live(K, dK)) { const cc = Number(K.get(i, 'CCID')); const c = staff.find((x) => x.cc === cc); if (!c || c.pos !== pos || !teams.includes(c.tg) || !hasLive(P, dP, cc)) continue; const l = Number(K.get(i, 'CLVL')); if (l < lvl) { lvl = l; best = cc; } } if (best < 0) throw new Error('no coordinator to copy skill rows from'); return best; };
  const copyRow = (t: any, d: Set<number>, from: number, cc: number) => { const i = live(t, d).find((j) => Number(t.get(j, 'CCID')) === from); if (i === undefined) throw new Error('no donor row'); t.appendRecord({ ...t.row(i), CCID: cc }); };
  const hire = (from: number, tg: number, pos: number) => { const cc = Number(C.get(from, 'CCID')); const was = Number(C.get(from, 'COPS'));
    // first team and previous team stay; the rest is what the game itself changes on a hire
    const i = C.appendRecord({ ...C.row(from), NCID: 0, TGID: tg, COPS: pos, CFRE: 0, CLTF: 1023, CCTF: 1, CCFY: 4, CCYR: 0, CTYR: 0, ...(was !== 0 && was !== pos ? { CSPC: pos } : {}) });
    const d = donor(pos); if (!hasLive(K, dK, cc)) copyRow(K, dK, d, cc); if (!hasLive(P, dP, cc)) copyRow(P, dP, d, cc);
    // the team's open contract for this job, if it has one, goes to the restored coach; otherwise he gets a new one
    let id = -1; for (const j of live(N, dN)) { if (Number(N.get(j, 'TGID')) !== tg || Number(N.get(j, 'COPS')) !== pos || Number(N.get(j, 'CCIE')) !== 0) continue;
      if (id < 0) { N.set(j, 'CCID', cc); id = Number(N.get(j, 'CNID')); } else N.set(j, 'CCIE', 1); }
    if (id < 0) { const used = new Set<number>(); for (let j = 0; j < N.recordCount; j++) used.add(Number(N.get(j, 'CNID'))); id = used.has(N.recordCount) ? 0 : N.recordCount; while (used.has(id)) id++; if (id >= 1023) throw new Error('no free contract id');
      N.appendRecord({ CCID: cc, TGID: tg, CNID: id, SIND: 1, CCIE: 0, ROCI: 65535, CCYR: 3, COPS: pos, VALU: 1, CIEX: 0 }); }
    C.set(i, 'CNID', id); staff.push({ i, cc, tg, pos }); liveCc.add(cc); };
  // A team without a head coach: the save was made while the off-season's coaching carousel is running. Its open jobs are
  // the carousel's own, with the coaches who lost theirs still waiting for one; the game fills them now that the tables have
  // room, as it does in a dynasty started with this version. Nothing is filled here.
  // (Seen in the game: the carousel then fills only the jobs it opened itself. The jobs that were empty before stay empty,
  // so such a save comes here a second time after the off-season, with tables that are already big: it is repaired then.)
  const carousel = teams.some((tg) => !staff.some((c) => c.tg === tg && c.pos === 0));
  if (!small && (carousel || [1, 2].every((pos) => teams.every((tg) => staff.some((c) => c.tg === tg && c.pos === pos))))) return null;
  for (const pos of carousel ? [] : [1, 2]) for (const tg of teams) { if (staff.some((c) => c.tg === tg && c.pos === pos)) continue;
    let k = pool.findIndex((c) => c.pos === pos); if (k < 0) k = pool.findIndex((c) => c.pos !== 0); if (k < 0) k = pool.length ? 0 : -1;
    if (k < 0) { stillEmpty.push(`${tg}/${pos === 1 ? 'OC' : 'DC'}`); continue; } const c = pool.splice(k, 1)[0]!;
    hire(c.i, tg, pos); filled++; }
  const out = serializeTdb(db, { padTo: src.length }); if (out.length !== src.length) throw new Error(`the save would grow from ${src.length} to ${out.length} bytes`);
  const back: any = parseTdb(out); if (verifyTdb(out, back).length) throw new Error('the repaired save does not verify');
  for (const t of back.tables) if (!['COCH', 'CSKL', 'CPRF', 'CONT'].includes(t.name) && t.recordCount !== counts.get(t.name)) throw new Error(`${t.name} row count changed`);
  return { out, grown, filled, stillEmpty, carousel };
}

/** The install step: every dynasty save of this game in the user's RPCS3. A save that cannot be repaired is left as it is. */
export function saveRepairStep(): Step {
  return { n: 0, title: 'Dynasty saves from an earlier version: coach tables', run(ctx: Ctx) {
    const rows = ENGINE?.repairSaves?.rows; if (!rows) return;
    if (process.argv.includes('--no-save-repair')) { ctx.say('  skipped (--no-save-repair)'); return; }
    const u = homeUser(ctx.src.rpcs3, ctx.src.hdd0, ctx.user); if ('error' in u) { ctx.say(`  skipped: ${u.error}`); return; }
    const dir = path.join(ctx.src.hdd0, 'home', u.id, 'savedata'); let names: string[] = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(`${TARGET.serial}-DYNASTY-`)).map((e) => e.name).sort(); } catch { /* no saves */ }
    if (!names.length) { ctx.say(`  no ${TARGET.title} dynasty saves here`); return; }
    for (const name of names) {
      const file = path.join(dir, name, 'USR-DATA');
      try {
        const src = fs.readFileSync(file), r = repairSave(new Uint8Array(src.buffer, src.byteOffset, src.length), rows);
        if (!r) { ctx.say(`  ${name}: nothing to do (made with this version, or updated before)`); continue; }
        // plain words first (the wizard's finish page shows this line), the table sizes after
        const jobs = `${r.filled} empty coordinator jobs filled${r.stillEmpty.length ? ` (${r.stillEmpty.length} still empty)` : ''}`;
        const what = r.carousel ? `room for more coaches. It was saved during the coaching carousel: finish the off-season in the game, save, then run this installer again to fill the coordinator jobs that are still empty then; ${r.grown.join(', ')}`
          : r.grown.length ? `room for more coaches, and ${jobs}; ${r.grown.join(', ')}` : jobs;
        if (ctx.dry) { ctx.say(`  ${name}: would be updated for this version after a copy is kept (${what})`); continue; }
        const keep = path.join(ctx.backupDir('saves-before-repair'), name); fs.rmSync(keep, { recursive: true, force: true }); fs.cpSync(path.join(dir, name), keep, { recursive: true });
        if (!fs.readFileSync(path.join(keep, 'USR-DATA')).equals(src)) throw new Error('the backup copy is not the same as the save');
        fs.writeFileSync(`${file}.part`, r.out); fs.renameSync(`${file}.part`, file);
        ctx.say(`  ${name}: updated for this version (${what}). A copy of the save as it was: ${keep}`);
      } catch (e) { fs.rmSync(`${file}.part`, { force: true }); ctx.say(`  ${name}: left as it is (${e instanceof Error ? e.message : String(e)})`); }
    }
  } };
}
