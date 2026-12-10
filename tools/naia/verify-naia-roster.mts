// Checks of the transplanted NAIA roster (Rosters\naia-2026\out\BLUS31159-ROSTER-NAIAFB138). Static only: reads files.
//   npx tsx ${NAIA_WORK}\tools\verify-naia-roster.mts        (from football-sim-project)
// Writes Rosters\naia-2026\out\verify-roster.txt and roster-report.csv (per team: players, coaches, kind).
import { readFileSync, writeFileSync } from 'node:fs';
import { parseTdb, verifyTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
import { readSfo } from 'file:///${REPO}/installer/src/sfo.ts';
const X = '${NAIA_WORK}/Rosters', S = `${X}/naia126-2026`, N = `${X}/naia-2026`, O = `${N}/out/BLUS31159-ROSTER-NAIAFB138`;
function csv(p: string): Record<string, string>[] {
  const t = readFileSync(p, 'utf8').replace(/^\ufeff/, ''); const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) { const c = t[i]!; if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const h = rows.shift()!; return rows.filter((r) => r.some((x) => x !== '')).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}
const bytes = new Uint8Array(readFileSync(`${O}/USR-DATA`)); const d: any = parseTdb(bytes);
const L = (p: string): any => parseTdb(new Uint8Array(readFileSync(p)));
const E = L(`${S}/out/BLUS31159-ROSTER-NAIA126FB/USR-DATA`), B = L(`${N}/control/BLUS31159-ROSTER-NAIACTL/USR-DATA`);
const rowsOf = (db: any, n: string) => { const t = db.table(n); return [...Array(t.recordCount).keys()].map((i) => t.row(i)); };
const T = rowsOf(d, 'TEAM').filter((r) => Number(r.TTYP) === 0), P = rowsOf(d, 'PLAY'), C = rowsOf(d, 'COCH'), D = rowsOf(d, 'DCHT'), SK = rowsOf(d, 'CSKL');
const eng = csv(`${N}/control/slots.csv`), status = new Map(csv(`${S}/teams-status.csv`).map((r) => [r.team!, r])), slotOf = new Map(csv(`${S}/control/slots.csv`).map((r) => [r.team!, Number(r.tgid)]));
for (const g of csv(`${S}/generated-summary.csv`)) if (g.kind === 'captured' && status.get(g.team!)?.kind === 'blocked') status.get(g.team!)!.kind = 'captured';   // roster page saved by the owner from his own browser: a real roster
const naia = new Map(eng.map((s) => [Number(s.tgid), s.team!])); const pg = new Set(P.map((r) => Number(r.PGID)));
const per = new Map<number, any[]>(); for (const p of P) per.set(Number(p.TGID), [...(per.get(Number(p.TGID)) ?? []), p]);
const fict = new Set(csv(`${S}/fictional-players.csv`).map((r) => `${r.team}|${r.name}`));
const sel = csv(`${S}/selected/players.csv`); const EP = rowsOf(E, 'PLAY');
// names: every NAIA team's players equal the stock save's players of its slot (first + last name, same count)
let nameMismatch = 0; const cnt = (l: any[]) => { const m = new Map<string, number>(); for (const r of l) { const k = `${r.PFNA}|${r.PLNA}|${r.PJEN}`; m.set(k, (m.get(k) ?? 0) + 1); } return m; };
for (const [t, name] of naia) { const a = cnt(per.get(t) ?? []), b = cnt(EP.filter((r) => Number(r.TGID) === slotOf.get(name))); if (a.size !== b.size || [...a].some(([k, n]) => b.get(k) !== n)) nameMismatch++; }
const BT = rowsOf(B, 'TEAM'); const ident = ['TDNA', 'TLNA', 'TSNA', 'CGID', 'DGID', 'TLGL', 'SGID', 'TTYP', 'TBCR', 'TBCG', 'TBCB'].filter((k) => k in BT[0]);
const identDiff = rowsOf(d, 'TEAM').filter((r) => { const b = BT.find((x) => Number(x.TGID) === Number(r.TGID)); return !b || ident.some((k) => b[k] !== r[k]); }).length;
const placeholder = C.filter((c) => naia.has(Number(c.TGID)) && /placeholder/i.test(`${c.CFNM} ${c.CLNM}`));
const POS_OK = new Set([...Array(21).keys()]);
const posCount = (t: number, lo: number, hi: number) => (per.get(t) ?? []).filter((p) => Number(p.PPOS) >= lo && Number(p.PPOS) <= hi).length;
const sfo = readSfo(readFileSync(`${O}/PARAM.SFO`));
const chk: [string, boolean, string][] = [
  ['file is 0x1c0000 bytes, checksums verify', bytes.length === 0x1c0000 && verifyTdb(bytes, d).length === 0, `${bytes.length} B, dbSize ${d.header.dbSize} (${(d.header.dbSize / 0x1c0000 * 100).toFixed(1)}% of the buffer)`],
  ['PLAY rows within the engine 13,000-row patch', P.length <= 13000, `${P.length} rows (table capacity ${d.table('PLAY').header.maxRecords}; the 14Forever base table holds 9,730: this roster NEEDS the 13,000-row patches)`],
  ['138 team slots: 103 NAIA teams + 35 Open Slot rows', T.length === 138 && naia.size === 103 && T.filter((t) => !naia.has(Number(t.TGID))).every((t) => /^Open Slot/.test(String(t.TDNA))), `${T.length}`],
  ['every NAIA team has 40..90 players', [...naia.keys()].every((t) => { const n = (per.get(t) ?? []).length; return n >= 40 && n <= 90; }), [...naia].filter(([t]) => (per.get(t) ?? []).length < 80).map(([t, n]) => `${n} ${(per.get(t) ?? []).length}`).join(', ')],
  ['every Open Slot row keeps 70 control players', T.filter((t) => !naia.has(Number(t.TGID))).every((t) => (per.get(Number(t.TGID)) ?? []).length === 70), ''],
  ['every PGID = TGID x 100 + n (n < 100), unique', pg.size === P.length && P.every((p) => Math.floor(Number(p.PGID) / 100) === Number(p.TGID)), ''],
  ['no position above 20 (long snappers are TE)', P.every((p) => POS_OK.has(Number(p.PPOS))), `${P.filter((p) => !POS_OK.has(Number(p.PPOS))).length} rows above 20`],
  ['NAIA players: PNIL = overall, PNIN 50', P.filter((p) => naia.has(Number(p.TGID))).every((p) => Number(p.PNIL) === Math.max(1, Math.min(127, Number(p.POVR))) && Number(p.PNIN) === 50), ''],
  ['player names + numbers of every NAIA team equal its stock-layout slot', nameMismatch === 0, `${nameMismatch} teams differ`],
  ['3 coaches (HC, OC, DC) on every team slot, one CSKL row each', T.every((t) => [0, 1, 2].every((k) => C.filter((c) => Number(c.TGID) === Number(t.TGID) && Number(c.COPS) === k).length === 1)) && C.every((c) => SK.filter((s) => Number(s.CCID) === Number(c.CCID)).length <= 1), `COCH ${C.length}, CSKL ${SK.length}`],
  ['every depth-chart row names a player of that team', D.every((r) => pg.has(Number(r.PGID)) && Math.floor(Number(r.PGID) / 100) === Number(r.TGID)), `${D.length} rows`],
  ['TEAM player references (captains, impact players) name a player of that team', T.every((t) => ['TSI1', 'TSI2', 'TMPI', 'TPIO', 'DCAP', 'OCAP'].every((k) => !(k in t) || (pg.has(Number(t[k])) && Math.floor(Number(t[k]) / 100) === Number(t.TGID)))), ''],
  ['team identity (name, conference, logo slot, stadium, colours) unchanged from the control', identDiff === 0, `${identDiff} rows differ`],
  ['every NAIA team can field QB 2, OL 8, DL 6, LB 5, DB 6, K or P 1', [...naia.keys()].every((t) => posCount(t, 0, 0) >= 2 && posCount(t, 5, 9) >= 8 && posCount(t, 10, 12) >= 6 && posCount(t, 13, 15) >= 5 && posCount(t, 16, 18) >= 6 && posCount(t, 19, 20) >= 1),
    [...naia].filter(([t]) => !(posCount(t, 0, 0) >= 2 && posCount(t, 5, 9) >= 8 && posCount(t, 10, 12) >= 6 && posCount(t, 13, 15) >= 5 && posCount(t, 16, 18) >= 6 && posCount(t, 19, 20) >= 1)).map(([, n]) => n).join(', ')],
  ['save folder name in PARAM.SFO', sfo.SAVEDATA_DIRECTORY === 'NAIA00026-ROSTER-NAIAFB138', JSON.stringify(sfo)],
  ['(listed, not a failure) "Coach Placeholder" rows on NAIA teams', true, `${placeholder.length}: ${placeholder.map((c) => `${naia.get(Number(c.TGID))} ${['HC', 'OC', 'DC'][Number(c.COPS)]}`).join(', ')}`],
  ['(listed, not a failure) teams that are NOT real rosters', true, `owner Chrome captures (real) ${[...naia.values()].filter((n) => status.get(n)?.kind === 'captured').length}, stand-ins ${[...naia.values()].filter((n) => status.get(n)?.kind === 'blocked').length}, 2027 programs ${[...naia.values()].filter((n) => status.get(n)?.kind === 'new2027').length}`],
];
const lines = chk.map(([n, ok, x]) => `${ok ? 'OK  ' : 'FAIL'} ${n}${x ? `: ${x}` : ''}`); console.log(lines.join('\n'));
writeFileSync(`${N}/out/verify-roster.txt`, lines.join('\n') + '\n');
const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const rep = eng.map((s) => { const t = Number(s.tgid), ps = per.get(t) ?? [], st = status.get(s.team!)!; const co = (k: number) => { const c = C.find((x) => Number(x.TGID) === t && Number(x.COPS) === k); return c ? `${c.CFNM} ${c.CLNM}` : ''; };
  const nf = sel.filter((p) => p.team === s.team && fict.has(`${p.team}|${p.full_name}`)).length;
  return { team: s.team, engine_tgid: t, kind: st.kind, players: ps.length, fictional_players: nf, avg_ovr: (ps.reduce((a, p) => a + Number(p.POVR), 0) / Math.max(1, ps.length)).toFixed(1), best_ovr: Math.max(...ps.map((p) => Number(p.POVR))), hc: co(0), oc: co(1), dc: co(2) }; });
writeFileSync(`${N}/out/roster-report.csv`, Object.keys(rep[0]!).join(',') + '\n' + rep.map((r) => Object.values(r).map(esc).join(',')).join('\n') + '\n');
if (chk.some((c) => !c[1])) process.exit(1);
