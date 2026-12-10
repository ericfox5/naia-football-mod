// NAIA Football: the 90-man roster on the 14Forever engine database layout (138 team slots).
// Run from football-sim-project:   npx tsx ${NAIA_WORK}\tools\transplant-naia.mts
// Models: ${ENGINE_TOOLS}\transplant-d2.mts and d3-230\transplant-230-real-d3.mts.
//   E = the stock-layout roster build (Rosters\naia126-2026\out\BLUS31159-ROSTER-NAIA126FB: the shared d3-2026 pipeline on
//       a 126-slot scaffold; PGID = slot TGID * 100 + n). Teams are matched BY NAME: naia126-2026\control\slots.csv
//       (team -> slot TGID) against naia-2026\control\slots.csv (team -> engine TGID); TEAM.TDNA of both saves is checked.
//   B = the engine-layout control DB (Rosters\naia-2026\control\BLUS31159-ROSTER-NAIACTL; identity, conference, stadium,
//       logo slot, coach ids of every team stay the control's). Read again on every run (the coordinator may rebuild it).
// The 103 NAIA teams: PLAY (engine fields PNIL = overall, PNIN 50, PNCV / PNRS / RCCB 0), DCHT, the three coaches (on the
// control's CCIDs) and the TEAM values of their E slot, player references re-keyed to PGID = engine TGID * 100 + n.
// Long snappers -> TE (PPOS 24 -> 4, overall capped one below the team's weakest real TE, floor 40; ls-to-te rule).
// The 35 "Open Slot" filler rows keep the control's (14Forever base) players, depth chart and coaches, re-keyed from the
// base's stride 70 to stride 100 (the engine program divides PGID by 100).
// teams-status.csv kind: real = scraped roster; new2027 = real published players + fictional fill; blocked = TEST
// STAND-IN (fictional players; NOT a roster, NOT shippable). The kind of every team is written to out\transplant-teams.csv.
// Limits checked: the 138 engine's roster save buffer 0x1c0000 and its 13,000-row PLAY table patch.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { parseTdb, serializeTdb, verifyTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
import { setSfoStrings, readSfo } from 'file:///${REPO}/installer/src/sfo.ts';
const BUF = 0x1c0000, PLAY_LIMIT = 13000, SAVE = 'NAIA00026-ROSTER-NAIAFB138';
const X = '${NAIA_WORK}/Rosters', S = `${X}/naia126-2026`, N = `${X}/naia-2026`;
const E_DIR = `${S}/out/BLUS31159-ROSTER-NAIA126FB`, B_DIR = `${N}/control/BLUS31159-ROSTER-NAIACTL`, OUT = `${N}/out/BLUS31159-ROSTER-NAIAFB138`;
const L = (p: string): any => parseTdb(new Uint8Array(readFileSync(p)));
const E = L(`${E_DIR}/USR-DATA`), B = L(`${B_DIR}/USR-DATA`);
function csv(p: string): Record<string, string>[] {
  const t = readFileSync(p, 'utf8').replace(/^\ufeff/, ''); const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) { const c = t[i]!; if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const h = rows.shift()!; return rows.filter((r) => r.some((x) => x !== '')).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}
const rows = (t: any) => [...Array(t.recordCount).keys()].map((i) => t.row(i));
const clear = (t: any) => { while (t.recordCount) t.removeRecord(t.recordCount - 1); };
const put = (t: any, r: Record<string, any>) => { const keep: Record<string, any> = {}; for (const k of t.fieldMap.keys()) if (k in r) keep[k] = r[k]; return t.appendRecord(keep); };

// ---- team map by name
const eng = csv(`${N}/control/slots.csv`), stock = csv(`${S}/control/slots.csv`), status = new Map(csv(`${S}/teams-status.csv`).map((r) => [r.team!, r]));
const slotOf = new Map(stock.map((s) => [s.team!, Number(s.tgid)]));
const tdnaE = new Map(rows(E.table('TEAM')).map((r) => [Number(r.TGID), String(r.TDNA)])), tdnaB = new Map(rows(B.table('TEAM')).map((r) => [Number(r.TGID), String(r.TDNA)]));
const tdnaWant = new Map(csv(`${S}/control/tdna.csv`).map((r) => [Number(r.slot_tgid), r.tdna!]));
const captured = new Set(csv(`${S}/generated-summary.csv`).filter((r) => r.kind === 'captured').map((r) => r.team!));   // blocked sites whose roster page the owner saved from his own browser: real rosters
const e2s = new Map<number, number>(); const info: Record<string, any>[] = [];
if (eng.length !== 103) throw new Error(`engine slots.csv has ${eng.length} teams, expected 103`);
for (const s of eng) {
  const slot = slotOf.get(s.team!); const st = status.get(s.team!);
  if (slot === undefined || !st) throw new Error(`team "${s.team}" of the engine slots.csv is not in the stock-layout build`);
  if (st.kind === 'filler') throw new Error(`${s.team}: filler`);
  if (tdnaE.get(slot) !== tdnaWant.get(slot)) throw new Error(`stock save slot ${slot}: TDNA "${tdnaE.get(slot)}", expected "${tdnaWant.get(slot)}"`);
  const bn = tdnaB.get(Number(s.tgid)); if (bn !== tdnaWant.get(slot) && bn !== s.team) console.log(`  note: control TDNA of TGID ${s.tgid} is "${bn}" (team "${s.team}")`);
  if (e2s.has(Number(s.tgid))) throw new Error(`engine TGID ${s.tgid} twice`);
  e2s.set(Number(s.tgid), slot); info.push({ team: s.team, engine_tgid: Number(s.tgid), slot_tgid: slot, kind: captured.has(s.team!) && st.kind === 'blocked' ? 'captured' : st.kind });
}
const realB = rows(B.table('TEAM')).filter((r) => Number(r.TTYP) === 0).map((r) => Number(r.TGID));
const FILL = new Set(realB.filter((t) => !e2s.has(t)));
if (realB.length !== 138 || FILL.size !== 35) throw new Error(`control: ${realB.length} team slots, ${FILL.size} without a team (expected 138 / 35)`);
for (const t of FILL) if (!/^Open Slot/.test(tdnaB.get(t) ?? '')) throw new Error(`TGID ${t} (${tdnaB.get(t)}) has no team in slots.csv and is not an Open Slot row`);

// ---- PLAY
const extra = (r: any) => ({ PNCV: 0, PNIL: Math.max(1, Math.min(127, Number(r.POVR) || 50)), PNIN: 50, PNRS: 0, RCCB: 0 });
const EP = rows(E.table('PLAY')), BP = rows(B.table('PLAY'));
const out: any[] = []; const remap = new Map<number, number>(); let ls = 0, lsCapped = 0;
for (const [engT, slot] of e2s) {
  const team = EP.filter((r) => Number(r.TGID) === slot); if (!team.length) throw new Error(`no players for slot ${slot}`);
  const tes = team.filter((r) => Number(r.PPOS) === 4).map((r) => Number(r.POVR)); const cap = Math.max(40, (tes.length ? Math.min(...tes) : 60) - 1);
  for (const r0 of team) { const r = { ...r0 }; const k = Number(r.PGID) - slot * 100; if (k < 0 || k > 99) throw new Error(`PGID ${r.PGID} outside slot ${slot}`);
    if (Number(r.PPOS) === 24) { ls++; r.PPOS = 4; if (Number(r.POVR) > cap) { r.POVR = cap; lsCapped++; } }
    const pg = engT * 100 + k; remap.set(Number(r.PGID), pg); out.push({ ...r, ...extra(r), PGID: pg, TGID: engT, ...('POID' in r ? { POID: pg } : {}) }); }
  info.find((x) => x.engine_tgid === engT)!.players = team.length;
}
// filler rows: the control's players, stride 70 -> 100
const fmap = new Map<number, number>(); const bStride = 70;
for (const t of [...FILL].sort((a, b) => a - b)) {
  const team = BP.filter((r) => Number(r.TGID) === t); if (!team.length) throw new Error(`Open Slot TGID ${t} has no players in the control`);
  for (const r of team) { const k = Number(r.PGID) - t * bStride; if (k < 0 || k >= bStride) throw new Error(`control PGID ${r.PGID} of TGID ${t} is not stride ${bStride}`);
    const pg = t * 100 + k; fmap.set(Number(r.PGID), pg); out.push({ ...r, PGID: pg, ...('POID' in r && Number(r.POID) === Number(r.PGID) ? { POID: pg } : {}) }); }
}
out.sort((a, b) => a.PGID - b.PGID);
if (out.length > PLAY_LIMIT) throw new Error(`PLAY ${out.length} rows > the engine's ${PLAY_LIMIT}`);
const P = B.table('PLAY'); clear(P); if (out.length > P.header.maxRecords) P.growTable(out.length + 60); for (const r of out) put(P, r);
// ---- DCHT
const ED = rows(E.table('DCHT')), BD = rows(B.table('DCHT')); const dOut: any[] = [];
for (const [engT, slot] of e2s) for (const r of ED.filter((x) => Number(x.TGID) === slot)) { const pg = remap.get(Number(r.PGID)); if (pg === undefined) throw new Error(`DCHT of slot ${slot} names PGID ${r.PGID}, not a player of that team`); dOut.push({ ...r, TGID: engT, PGID: pg }); }
for (const r of BD) { const t = Number(r.TGID); if (!FILL.has(t)) continue; const pg = fmap.get(Number(r.PGID)); if (pg === undefined) throw new Error(`control DCHT of Open Slot ${t} names PGID ${r.PGID}`); dOut.push({ ...r, PGID: pg }); }
const D = B.table('DCHT'); clear(D); if (dOut.length > D.header.maxRecords) D.growTable(dOut.length + 64); for (const r of dOut) put(D, r);
// ---- COCH / CSKL: the control's rows; the 103 teams' HC / OC / DC take the E slot's coach (names, ratings) on the control's CCID
const EC = rows(E.table('COCH')), ES = rows(E.table('CSKL')), BC = rows(B.table('COCH')), BS = rows(B.table('CSKL'));
const cAll: any[] = [], sAll: any[] = []; const replaced = new Set<number>();
for (const [engT, slot] of e2s) for (const cops of [0, 1, 2]) {
  const b = BC.filter((c) => Number(c.TGID) === engT && Number(c.COPS) === cops), e = EC.filter((c) => Number(c.TGID) === slot && Number(c.COPS) === cops);
  if (b.length !== 1 || e.length !== 1) throw new Error(`coach rows TGID ${engT} / slot ${slot} COPS ${cops}: control ${b.length}, stock ${e.length}`);
  const id = Number(b[0].CCID); replaced.add(id); cAll.push({ ...e[0], CCID: id, TGID: engT, ...('TOID' in e[0] ? { TOID: engT } : {}) });
  const sk = ES.filter((s) => Number(s.CCID) === Number(e[0].CCID)); if (sk.length !== 1) throw new Error(`CSKL rows for stock CCID ${e[0].CCID}: ${sk.length}`); sAll.push({ ...sk[0], CCID: id });
}
for (const c of BC) if (!replaced.has(Number(c.CCID))) cAll.push(c);
for (const s of BS) if (!replaced.has(Number(s.CCID))) sAll.push(s);
const ids = cAll.map((c) => Number(c.CCID)); if (new Set(ids).size !== ids.length) throw new Error('CCID collision');
cAll.sort((a, b) => Number(a.CCID) - Number(b.CCID)); sAll.sort((a, b) => Number(a.CCID) - Number(b.CCID));
for (const [n, list] of [['COCH', cAll], ['CSKL', sAll]] as const) { const t = B.table(n); clear(t); if (list.length > t.header.maxRecords) t.growTable(list.length + 8); for (const r of list) put(t, r); }
// ---- TEAM
const KEEP = new Set(['TDNA', 'TLNA', 'TMNA', 'TMNC', 'TSNA', 'TMCC', 'TBCR', 'TBCG', 'TBCB', 'TB2R', 'TB2G', 'TB2B', 'CGID', 'DGID', 'LGID', 'TCRK', 'TMRK', 'TORD', 'CSAT', 'SGID', 'TTYP', 'TGID', 'TOID', 'TSID', 'TLGL', 'TLGS',
  // MSID stays the engine slot's own (stock) mascot id: the run-out scene is chosen by the slot, and an id that is 0 or has no asset where the
  // slot has a mascot scene hangs the game load (D3 job, RPCS3, 2026-12-08). Eric: mascot ids stay stock. Checked by stock-msid.mts --check.
  'MSID']);
const PREF = ['TSI1', 'TSI2', 'TMPI', 'TPIO', 'DCAP', 'OCAP'];
const T = B.table('TEAM'); const et = new Map(rows(E.table('TEAM')).map((r) => [Number(r.TGID), r]));
for (let i = 0; i < T.recordCount; i++) {
  const tg = Number(T.get(i, 'TGID')); if (Number(T.get(i, 'TTYP')) !== 0) continue;
  if (FILL.has(tg)) { for (const k of PREF) if (T.fieldMap.has(k)) { const m = fmap.get(Number(T.get(i, k))); if (m === undefined) throw new Error(`Open Slot ${tg} ${k} = ${T.get(i, k)}: not a player of that team`); T.set(i, k, m); } continue; }
  const src = et.get(e2s.get(tg)!)!;
  for (const k of T.fieldMap.keys()) { if (KEEP.has(k) || !(k in src)) continue; let v: any = src[k];
    if (PREF.includes(k)) { const m = remap.get(Number(v)); if (m === undefined) throw new Error(`TEAM ${T.get(i, 'TDNA')} ${k} = ${v}: not a player of slot ${e2s.get(tg)}`); v = m; }
    T.set(i, k, v); }
}
const bytes = serializeTdb(B, { padTo: BUF }); if (bytes.length > BUF) throw new Error(`roster ${bytes.length} B exceeds the 0x${BUF.toString(16)} save buffer`);
const vp = verifyTdb(bytes, parseTdb(bytes)); if (vp.length) throw new Error('checksums ' + JSON.stringify(vp.slice(0, 2)));
const dbSize = (parseTdb(bytes) as any).header.dbSize ?? 0;
mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/USR-DATA`, bytes);
for (const f of ['ICON0.PNG', 'HED-DATA']) copyFileSync(`${B_DIR}/${f}`, `${OUT}/${f}`);
const sfo = readFileSync(`${B_DIR}/PARAM.SFO`); let list = SAVE.split('-ROSTER-')[1]!; let sfoOut: Buffer;
try { sfoOut = setSfoStrings(sfo, { SAVEDATA_DIRECTORY: SAVE, SAVEDATA_LIST_PARAM: list, SUB_TITLE: `ROSTER-${list}` }); }
catch (e) { console.log(`  note: ${(e as Error).message}; list name "NAIA138" used instead`); list = 'NAIA138'; sfoOut = setSfoStrings(sfo, { SAVEDATA_DIRECTORY: SAVE, SAVEDATA_LIST_PARAM: list, SUB_TITLE: `ROSTER-${SAVE.split('-ROSTER-')[1]}` }); }
writeFileSync(`${OUT}/PARAM.SFO`, sfoOut);
const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const SHIP: Record<string, string> = { real: 'built (real scraped roster)', captured: 'built (real roster, owner Chrome capture)', new2027: 'fictional + real published players (2027 program)', blocked: 'NOT BUILT: TEST STAND-IN (fictional players), not shippable' };
writeFileSync(`${OUT}/../transplant-teams.csv`, 'team,engine_tgid,slot_tgid,kind,players,status\n' + info.map((r) => [r.team, r.engine_tgid, r.slot_tgid, r.kind, r.players, SHIP[r.kind] ?? r.kind].map(esc).join(',')).join('\n') + '\n');
console.log(`PLAY ${P.recordCount}/${P.header.maxRecords} (engine limit ${PLAY_LIMIT}), DCHT ${D.recordCount}/${D.header.maxRecords}, COCH ${B.table('COCH').recordCount}, CSKL ${B.table('CSKL').recordCount}, TEAM ${T.recordCount}; DB ${dbSize} B of ${BUF} (${(dbSize / BUF * 100).toFixed(1)}%) -> ${OUT}`);
const kinds: Record<string, number> = {}; for (const r of info) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
console.log(`103 teams ${JSON.stringify(kinds)}, ${out.length - [...FILL].length * 70} players; 35 Open Slot rows keep the control's players (${[...FILL].length * 70}); long snappers -> TE ${ls} (${lsCapped} overalls capped); SFO ${JSON.stringify(readSfo(sfoOut))}`);
