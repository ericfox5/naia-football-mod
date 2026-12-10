// League library (d3-league for Division III; the division comes from tools/division): roster-save plan, build, verify and research (cli.ts is the entry point).
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { parseTdb, serializeTdb, verifyTdb, archiveEntry, type TdbFile, type TdbTable } from './lib.ts';
import { patchSfoStrings, getSfoString } from '../../../FCS/Rosters/tools/src/sfo.ts';
import { planStadiums, loadStadiumNames, namesPath, STADIUM_FIELDS, CAS_FIELDS, HS_ART, REAL_HS, EZ_MAX, contrast, rgbHex, type StadiumOut } from './stadiums.ts';
import { CONFERENCES, LAYOUTS, DEFAULT_LAYOUT, ABBR, SHORT_TDNA, SHORT_TLNA, FIXED_SLOTS, REAL_TGIDS, GENERIC_TGIDS, TMCC_TEXT, DIV, SCRT_ROWS, ENGINE_TEAMS, type Layout } from './data.ts';

// Every path comes from the division config (divisions/<key>/division.json "paths" and "files").
const ID = DIV.identity, CTRL = ID.saves.control, N_REAL = REAL_TGIDS.length;
const opt = (name: string, ...more: string[]) => DIV.pathOrNull(name, ...more) ?? '';
export const PATHS = {
  base: DIV.pathOf('baseSave'),                                    // the roster save the league is built on (read only)
  fcs2026: opt('researchSaves.fcs2026'), fbs: opt('researchSaves.fbs'), fcsDynasty: opt('researchSaves.fcsDynasty'), // optional: name check, `research`
  miscAst: opt('gameCopy', 'PS3_GAME', 'USRDIR', 'qkl_misc.ast'),  // the installed copy's dynasty template (read only)
  baseMiscAst: opt('baseGame', 'PS3_GAME', 'USRDIR', 'qkl_misc.ast'), // the base game's archives (read only)
  baseBootAst: opt('baseGame', 'PS3_GAME', 'USRDIR', 'qkl_boot.ast'),
  teams: DIV.rosterFile('teams'),
  out: DIV.rosterDir('control'),
  fieldsBuild: DIV.buildDir('fields'),
};
export const CONTROL_SAVE = `BLUS31159-ROSTER-${CTRL}`;
export const TEMPLATE_HASH = 0x90790d429152c000n; // dynasty template DB in qkl_misc.ast (CONF, CSST, SCRT, CNFR, BOWL, DIVI ...)
const FORBIDDEN_WRITE = [/rpcs3-v0\.0\.29/i, /football-sim-project/i, /\\Rosters\\tools/i, /\\Rosters\\2026/i];
// never inside a game folder or RPCS3: the installed copy, the base game, the mod drop, the RPCS3 folder
const FORBIDDEN_ROOTS = ['gameCopy', 'baseGame', 'modDrop', 'rpcs3'].map((n) => DIV.pathOrNull(n)).filter((p): p is string => !!p).map((p) => p.toLowerCase());

// ---------------------------------------------------------------- small helpers
export const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift()!.map((h) => h.replace(/^\uFEFF/, ''));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function writeCsv(path: string, rows: Record<string, unknown>[], header?: string[]): void {
  guardWrite(path);
  const h = header ?? (rows[0] ? Object.keys(rows[0]) : []);
  writeFileSync(path, [h.join(','), ...rows.map((r) => h.map((k) => csvCell(r[k])).join(','))].join('\r\n') + '\r\n', 'utf8');
}
export function guardWrite(path: string): void { if (FORBIDDEN_WRITE.some((re) => re.test(path)) || FORBIDDEN_ROOTS.some((r) => resolve(path).toLowerCase().startsWith(r))) throw new Error(`refusing to write ${path}`); }
export const findRow = (t: TdbTable, col: string, v: number) => { for (let i = 0; i < t.recordCount; i++) if (Number(t.get(i, col)) === v) return i; return -1; };
export const recBytes = (t: TdbTable, i: number) => t.data.subarray(i * t.header.lengthBytes, (i + 1) * t.header.lengthBytes);
const bytesOf = (t: TdbTable, f: string) => t.field(f).bits / 8;
export function dumpTable(t: TdbTable, path: string): void {
  const rows: Record<string, unknown>[] = []; for (let i = 0; i < t.recordCount; i++) rows.push(t.row(i));
  writeCsv(path, rows, t.fields.map((f) => f.name));
}
export function readSave(dir: string): { bytes: Uint8Array; file: TdbFile } {
  const p = existsSync(join(dir, 'USR-DATA')) ? join(dir, 'USR-DATA') : dir;
  const bytes = new Uint8Array(readFileSync(p)); return { bytes, file: parseTdb(bytes) };
}
export function flags(argv: string[]): Map<string, string> {
  const m = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) if (argv[i]!.startsWith('--')) { const k = argv[i]!.slice(2); const v = argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[++i]! : 'true'; m.set(k, v); }
  return m;
}
function hexRgb(h: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim()); if (!m) return null; const n = parseInt(m[1]!, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance([r, g, b]: [number, number, number]): number {
  const c = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

// ---------------------------------------------------------------- the plan (pure: base + CSV + layout)
export interface TeamPlan {
  order: number; team: string; csvConf: string; confKey: string; tgid: number; csat: string; cgid: number; dgid: number; cnam: string;
  prior: string; newFlid?: string; fields: Record<string, string | number>; stadium: { sgid: number; snam: string; scit: string; plan?: StadiumOut };
  flags: string[];
}
// A real team slot the team list does not fill (a division with fewer teams than the game has real slots): a filler
// row, see divisions/README.md "Fewer than 126 teams". Division III has none.
export interface FillerPlan { tgid: number; csat: string; prior: string; fields: Record<string, string | number> }
export interface Plan { layout: Layout; teams: TeamPlan[]; fillers: FillerPlan[]; notes: string[]; flagRows: Record<string, unknown>[] }

function fit(team: string, field: string, value: string, bytes: number, shortMap: Record<string, string> | null, flagRows: Record<string, unknown>[]): string {
  let v = value;
  if (Buffer.byteLength(v, 'latin1') > bytes && shortMap?.[value]) { flagRows.push({ team, kind: 'shortened', field, value: shortMap[value], detail: `"${value}" is ${value.length} bytes, field holds ${bytes}` }); v = shortMap[value]!; }
  if (Buffer.byteLength(v, 'latin1') > bytes) { const cut = v.slice(0, bytes); flagRows.push({ team, kind: 'truncated', field, value: cut, detail: `"${v}" cut to ${bytes} bytes` }); v = cut; }
  return v;
}

// The layout member a team belongs to: its conference key (selected_as, or one of the conference's "aliases"), or
// "<key>|<division>" when the layout splits that conference into its own divisions (the division is division=<name>
// in the team's notes).
const memberId = (m: { key: string; division?: string }) => (m.division ? `${m.key}|${m.division}` : m.key);
export function memberIdOf(r: Record<string, string>, layout: Layout): string {
  const key = DIV.groupByName.get(r.selected_as!)?.key; if (!key) throw new Error(`${r.team}: unknown conference ${r.selected_as}`);
  if (!layout.slots.some((s) => s.members.some((m) => m.key === key && m.division))) return key;
  const d = /(?:^|;)\s*division=([^;]+)/.exec(r.notes ?? '')?.[1]?.trim();
  if (!d) throw new Error(`${r.team}: layout ${layout.name} splits ${key} into divisions, but the team's notes have no division=`);
  return `${key}|${d}`;
}

export function makePlan(base: TdbFile, layoutName: string = DEFAULT_LAYOUT, teamsCsv = PATHS.teams, controlDir = PATHS.out): Plan {
  const layout = LAYOUTS[layoutName]; if (!layout) throw new Error(`unknown layout ${layoutName} (${Object.keys(LAYOUTS).join(', ')})`);
  const csv = parseCsv(readFileSync(teamsCsv, 'utf8'));
  if (csv.length > N_REAL) throw new Error(`${teamsCsv}: ${csv.length} teams, the game has ${N_REAL} real team slots`);
  if (csv.length < N_REAL && DIV.unusedSlots?.treatment !== 'filler') throw new Error(`${teamsCsv}: ${csv.length} teams for ${N_REAL} real team slots; division.json needs "unusedSlots" to say what the other ${N_REAL - csv.length} become`);
  const T = base.table('TEAM'); const flagRows: Record<string, unknown>[] = []; const notes: string[] = [];
  // conference of each team -> layout slot (memberIdOf: a conference split into its own divisions by the layout)
  const slotOf = new Map<string, { cgid: number; dgid: number; cnam: string }>();
  for (const s of layout.slots) for (const m of s.members) slotOf.set(memberId(m), { cgid: s.cgid, dgid: m.dgid, cnam: s.cnam });
  const rows = csv.map((r, order) => {
    const id = memberIdOf(r, layout), key = id.split('|')[0]!;
    const s = slotOf.get(id); if (!s) throw new Error(`layout ${layoutName} has no slot for ${id}`);
    return { r, order, key, id, ...s };
  });
  // TGIDs: the fixed teams first, then conference by conference (slot order, division order) in list order
  const csatOf = new Map<number, string>(); const priorOf = new Map<number, string>();
  for (const tg of REAL_TGIDS) { const i = findRow(T, 'TGID', tg); if (i < 0 || Number(T.get(i, 'TTYP')) !== 0) throw new Error(`base has no real TEAM row ${tg}`); csatOf.set(tg, String(T.get(i, 'CSAT'))); priorOf.set(tg, String(T.get(i, 'TDNA'))); }
  const tgidOf = new Map<string, number>();
  for (const fx of FIXED_SLOTS) {
    const tg = REAL_TGIDS.find((t) => csatOf.get(t) === fx.csat);
    if (tg === undefined) { notes.push(`${fx.team}: no real slot has CSAT ${fx.csat}; placed with its conference`); continue; }
    tgidOf.set(fx.team, tg); notes.push(`${fx.team} -> TGID ${tg} (CSAT ${fx.csat}, was ${priorOf.get(tg)}): ${fx.why}`);
  }
  // a 138-slot build keeps every team of the 126-slot build on its slot (division.json "engine.keepSlots": that
  // build's slots.csv), so its uniforms, logos and fields still fit; teams new to the list take the slots left over
  const keep = (DIV as { engine?: { keepSlots?: string } }).engine?.keepSlots;
  if (keep) {
    const kept = parseCsv(readFileSync(DIV.resolve(keep), 'utf8')); let n = 0;
    for (const k of kept) { const tg = Number(k.tgid); if (!rows.some((x) => x.r.team === k.team) || tgidOf.has(k.team!)) continue; if (!REAL_TGIDS.includes(tg) || [...tgidOf.values()].includes(tg)) throw new Error(`${keep}: ${k.team} cannot keep TGID ${tg}`); tgidOf.set(k.team!, tg); n++; }
    notes.push(`${n} teams keep their slot of the 126-slot build (${keep})`);
  }
  // engine builds write the slot code (TEAM.CSAT, the name uniform files are found by) and the home stadium row
  // themselves: the 14Forever base reuses other teams' codes and stadium rows on its 12 added slots. A kept team keeps
  // the 126-slot build's code; a new team gets EXP<tgid> and the stadium row / field id of data/new-slots.csv.
  const keptCsat = new Map<string, string>(keep ? parseCsv(readFileSync(DIV.resolve(keep), 'utf8')).map((k) => [k.team!, k.csat!]) : []);
  // csat: a slot code that already has a uniform list in the archive (<CODE>_MIXANDMATCH); a code without one crashes the
  // in-game uniform picker (2026-12-03, Gustavus Adolphus on EXP121). Empty = EXP<tgid> (Fang's own codes, which do have one)
  const newSlot = new Map<number, { sgid: number; flid: string; csat: string }>(DIV.table('new-slots').map((r: Record<string, string>) => [Number(r.tgid), { sgid: Number(r.sgid), flid: r.flid!, csat: r.csat ?? '' }]));
  const ENGINE = ENGINE_TEAMS !== 126;
  const free = REAL_TGIDS.filter((t) => ![...tgidOf.values()].includes(t));
  const slotRank = new Map<string, number>(); layout.slots.forEach((s, si) => s.members.forEach((m, mi) => slotRank.set(memberId(m), si * 10 + mi)));
  const ordered = [...rows].sort((a, b) => slotRank.get(a.id)! - slotRank.get(b.id)! || a.order - b.order);
  for (const x of ordered) if (!tgidOf.has(x.r.team!)) tgidOf.set(x.r.team!, free.shift()!);
  // abbreviations
  const seen = new Map<string, string>();
  for (const x of rows) { const a = ABBR[x.r.team!]; if (!a) throw new Error(`no abbreviation for ${x.r.team}`); if (seen.has(a)) throw new Error(`abbreviation ${a} used by ${seen.get(a)} and ${x.r.team}`); seen.set(a, x.r.team!); }

  // preseason poll rank (TCRK / TMRK): the list order, which is the poll order in the stock-layout divisions. The engine
  // divisions' lists are alphabetical (Albany State was #1 until 2026-12-06), so there the rank is the massey_rank column.
  const byMassey = ENGINE && rows.every((x) => /^\d+$/.test(x.r.massey_rank ?? ''));
  const pollOf = new Map((byMassey ? [...rows].sort((a, b) => Number(a.r.massey_rank) - Number(b.r.massey_rank) || a.order - b.order) : rows).map((x, k) => [x.r.team!, byMassey ? k : x.order]));
  const teams: TeamPlan[] = rows.map((x) => {
    const r = x.r, team = r.team!, tgid = tgidOf.get(team)!, i = findRow(T, 'TGID', tgid); const f: TeamPlan['flags'] = [];
    const tdna = fit(team, 'TDNA', team, bytesOf(T, 'TDNA'), SHORT_TDNA, flagRows);
    const tlna = fit(team, 'TLNA', team, bytesOf(T, 'TLNA'), SHORT_TLNA, flagRows);
    const tmna = fit(team, 'TMNA', r.nickname!, bytesOf(T, 'TMNA'), null, flagRows);
    const tmnc = fit(team, 'TMNC', r.nickname!, bytesOf(T, 'TMNC'), null, flagRows);
    const tsna = fit(team, 'TSNA', ABBR[team]!, bytesOf(T, 'TSNA'), null, flagRows);
    const p = hexRgb(r.primary_hex ?? ''); if (!p) throw new Error(`${team}: bad primary colour ${r.primary_hex}`);
    let s = hexRgb(r.secondary_hex ?? '');
    if (!s) { s = luminance(p) > 0.35 ? [0, 0, 0] : [255, 255, 255]; f.push('secondary'); flagRows.push({ team, kind: 'missing secondary colour', field: 'TB2R/G/B', value: s[0] ? '#FFFFFF' : '#000000', detail: `primary ${r.primary_hex} (luminance ${luminance(p).toFixed(2)}); picked by contrast` }); }
    // a new-slots row also covers a kept team on one of the added slots (160 build: the 138 build's 12 keep their codes, and need their own stadium rows again)
    const ns = ENGINE ? newSlot.get(tgid) : undefined;
    if (ENGINE && !keptCsat.has(team) && !ns) throw new Error(`${team}: TGID ${tgid} is not in data/new-slots.csv`);
    const sgid = ns ? ns.sgid : Number(T.get(i, 'SGID'));
    const csat = ENGINE ? (keptCsat.get(team) ?? (ns?.csat || `EXP${tgid}`)) : csatOf.get(tgid)!;
    const S = base.table('STAD');
    const snam = fit(team, 'STAD.SNAM', `${tdna} Stadium`, bytesOf(S, 'SNAM'), null, flagRows);
    const scit = fit(team, 'STAD.SCIT', r.city!, bytesOf(S, 'SCIT'), null, flagRows);
    return {
      order: x.order, team, csvConf: r.selected_as!, confKey: x.key, tgid, csat, newFlid: ns?.flid, cgid: x.cgid, dgid: x.dgid, cnam: x.cnam, prior: priorOf.get(tgid)!,
      fields: { TDNA: tdna, TLNA: tlna, TMNA: tmna, TMNC: tmnc, TSNA: tsna, TMCC: TMCC_TEXT, TBCR: p[0], TBCG: p[1], TBCB: p[2], TB2R: s[0], TB2G: s[1], TB2B: s[2], CGID: x.cgid, DGID: x.dgid, TCRK: pollOf.get(team)! + 1, TMRK: pollOf.get(team)! + 1, ...(ENGINE ? { CSAT: csat, SGID: sgid } : {}) },
      stadium: { sgid, snam, scit }, flags: f,
    };
  });
  // TORD (alphabetical team order in menus): the base's own TORD values, handed out in alphabetical order of TDNA
  const tords = REAL_TGIDS.map((tg) => Number(T.get(findRow(T, 'TGID', tg), 'TORD'))).sort((a, b) => a - b);
  [...teams].sort((a, b) => String(a.fields.TDNA).localeCompare(String(b.fields.TDNA), 'en')).forEach((t, k) => { t.fields.TORD = tords[k]!; });
  // unused real slots: numbered filler rows after every team (last in the polls and in the menu order), parked on the
  // unlisted conference slot named in division.json "unusedSlots"
  const fillers: FillerPlan[] = free.map((tgid, k) => {
    const u = DIV.unusedSlots!; const p = hexRgb(u.primary)!, s = hexRgb(u.secondary)!; const name = `${u.name} ${k + 1}`;
    return { tgid, csat: csatOf.get(tgid)!, prior: priorOf.get(tgid)!, fields: { TDNA: name, TLNA: name, TMNA: u.nickname, TMNC: u.nickname, TSNA: `${u.abbr}${k + 1}`, TMCC: TMCC_TEXT, TBCR: p[0], TBCG: p[1], TBCB: p[2], TB2R: s[0], TB2G: s[1], TB2B: s[2], CGID: u.cgid, DGID: 30, TCRK: teams.length + k + 1, TMRK: teams.length + k + 1, TORD: tords[teams.length + k]! } };
  });
  if (fillers.length) notes.push(`${fillers.length} real team slots are not used by the team list: filler rows "${DIV.unusedSlots!.name} 1..${fillers.length}" on CGID ${DIV.unusedSlots!.cgid} (TGIDs ${fillers.map((x) => x.tgid).join(',')})`);
  // stadiums and fields (stadiums.ts): a high-school stadium model per team and a run-time composed CAS field
  const S = base.table('STAD'); const byTeam = new Map(csv.map((r) => [r.team!, r]));
  // engine.keepFields: the 126-slot build's stadiums.csv; a team listed there keeps that build's field id, so its
  // painted field still fits (the 14Forever base moved some stadium rows and field ids around)
  const keepFields = (DIV as { engine?: { keepFields?: string } }).engine?.keepFields;
  const keptFlid = new Map<string, string>(keepFields ? parseCsv(readFileSync(DIV.resolve(keepFields), 'utf8')).map((r) => [r.team!, r.FLID!]) : []);
  const sp = planStadiums(teams.map((t) => ({ team: t.team, nickname: byTeam.get(t.team)!.nickname!, state: byTeam.get(t.team)!.state!, rank: t.order + 1, sgid: t.stadium.sgid, flid: keptFlid.get(t.team) ?? t.newFlid ?? String(S.get(findRow(S, 'SGID', t.stadium.sgid), 'FLID')),
    primary: [Number(t.fields.TBCR), Number(t.fields.TBCG), Number(t.fields.TBCB)], secondary: [Number(t.fields.TB2R), Number(t.fields.TB2G), Number(t.fields.TB2B)] })), loadStadiumNames(namesPath(controlDir)), bytesOf(S, 'SNAM'));
  for (const t of teams) {
    const s = sp.find((x) => x.sgid === t.stadium.sgid)!; t.stadium.plan = s; t.stadium.snam = s.name;
    if (s.nameSource === 'placeholder') flagRows.push({ team: t.team, kind: 'placeholder stadium', field: 'STAD.SNAM', value: s.name, detail: `SGID ${t.stadium.sgid}; no reliable real name (control/stadiums/stadium-names.csv)` });
  }
  return { layout, teams, fillers, notes, flagRows };
}

// ---------------------------------------------------------------- apply the plan to a parsed copy of the base
export const TEAM_FIELDS = ['TDNA', 'TLNA', 'TMNA', 'TMNC', 'TSNA', 'TMCC', 'TBCR', 'TBCG', 'TBCB', 'TB2R', 'TB2G', 'TB2B', 'CGID', 'DGID', 'TCRK', 'TMRK', 'TORD', ...(ENGINE_TEAMS !== 126 ? ['CSAT', 'SGID'] : [])];
export const STAD_FIELDS = ['SNAM', 'SCIT', 'TDNA'];
export function applyPlan(file: TdbFile, plan: Plan): { conf: string[]; divi: string[] } {
  const T = file.table('TEAM'), S = file.table('STAD');
  for (const t of plan.teams) {
    const i = findRow(T, 'TGID', t.tgid);
    for (const [k, v] of Object.entries(t.fields)) T.set(i, k, v);
  }
  for (const x of plan.fillers) { const i = findRow(T, 'TGID', x.tgid); for (const [k, v] of Object.entries(x.fields)) T.set(i, k, v); }
  applyStadiums(file, plan);
  return applyConfDivi(file, plan);
}
// the home STAD rows (by SGID; 126 in Division III): name, city, team label, stadium model and the run-time field (stadiums.ts). Used
// for the roster save, the dynasty template and the qkl_boot default roster, so every STAD copy the game can read agrees
export function applyStadiums(file: TdbFile, plan: Plan): void {
  const S = file.table('STAD');
  for (const t of plan.teams) {
    const si = findRow(S, 'SGID', t.stadium.sgid); if (si < 0) throw new Error(`${t.team}: no STAD row ${t.stadium.sgid}`);
    for (const [k, v] of Object.entries(stadiumValues(t))) S.set(si, k, v);
  }
}
export function stadiumValues(t: TeamPlan): Record<string, string | number> {
  return { SNAM: t.stadium.snam, SCIT: t.stadium.scit, TDNA: String(t.fields.TDNA), ...(t.stadium.plan?.fields ?? {}) };
}
// CONF names / LGID and DIVI names of a layout (the roster save and the dynasty template carry the same two tables)
export function applyConfDivi(file: TdbFile, plan: Plan): { conf: string[]; divi: string[] } {
  const C = file.table('CONF'), D = file.table('DIVI');
  const conf: string[] = [], divi: string[] = [];
  for (const s of plan.layout.slots) {
    const i = findRow(C, 'CGID', s.cgid); if (i < 0) throw new Error(`no CONF row ${s.cgid}`);
    const before = `${C.get(i, 'CNAM')}/LGID ${C.get(i, 'LGID')}`;
    C.set(i, 'CNAM', s.cnam); C.set(i, 'LGID', 0);
    conf.push(`CGID ${s.cgid}: ${before} -> ${s.cnam}/LGID 0`);
  }
  // the slot the filler rows sit on, when it is not one of the layout's own: its name is kept, LGID 0 like the others
  if (plan.fillers.length && !plan.layout.slots.some((s) => s.cgid === DIV.unusedSlots!.cgid)) {
    const i = findRow(C, 'CGID', DIV.unusedSlots!.cgid); if (i < 0) throw new Error(`no CONF row ${DIV.unusedSlots!.cgid} for the unused slots`);
    C.set(i, 'LGID', 0); conf.push(`CGID ${DIV.unusedSlots!.cgid}: ${C.get(i, 'CNAM')} holds the ${plan.fillers.length} filler rows (name kept, LGID 0)`);
  }
  // DIVI rows keep their CGID/DGID pairing; a division a layout uses is named after its conference, the rest after
  // their slot's new name (no team sits in them); a conference's own division is "<conference> <division>" (short name
  // the division's)
  const max = bytesOf(D, 'DNAM');
  const used = new Map<number, { dnam: string; sdnm: string }>();
  for (const s of plan.layout.slots) for (const m of s.members) if (m.dgid !== 30) {
    const cn = CONFERENCES.find((c) => c.key === m.key)!.cnam;
    used.set(m.dgid, m.division ? { dnam: [`${cn} ${m.division}`, m.division].find((x) => Buffer.byteLength(x, 'latin1') <= max)!, sdnm: m.division } : { dnam: cn, sdnm: cn });
  }
  for (let i = 0; i < D.recordCount; i++) {
    const cg = Number(D.get(i, 'CGID')), dg = Number(D.get(i, 'DGID')); const ci = findRow(C, 'CGID', cg); const cn = String(C.get(ci, 'CNAM'));
    const before = `${D.get(i, 'DNAM')}|${D.get(i, 'SDNM')}`;
    const sd = String(D.get(i, 'SDNM')), u = used.get(dg);
    const dnam = u?.dnam ?? [`${cn} (${sd})`, `${cn} ${sd}`, sd].find((x) => Buffer.byteLength(x, 'latin1') <= max)!, sdnm = u?.sdnm ?? sd;
    D.set(i, 'DNAM', dnam); D.set(i, 'SDNM', sdnm.slice(0, bytesOf(D, 'SDNM')));
    if (`${D.get(i, 'DNAM')}|${D.get(i, 'SDNM')}` !== before) divi.push(`DGID ${dg} (CGID ${cg}): ${before} -> ${D.get(i, 'DNAM')}|${D.get(i, 'SDNM')}`);
  }
  for (const t of plan.teams) if (t.dgid !== 30) { const di = findRow(D, 'DGID', t.dgid); if (di < 0 || Number(D.get(di, 'CGID')) !== t.cgid) throw new Error(`${t.team}: DGID ${t.dgid} is not a division of CGID ${t.cgid}`); }
  return { conf, divi };
}

// ---------------------------------------------------------------- build
function saveDirName(f: Map<string, string>) { return `BLUS31159-ROSTER-${f.get('save-name') ?? CTRL}`; }
export function build(f: Map<string, string>): void {
  const layoutName = f.get('layout') ?? DEFAULT_LAYOUT, baseDir = f.get('base') ?? PATHS.base, out = f.get('out') ?? PATHS.out;
  const saveName = f.get('save-name') ?? CTRL;
  guardWrite(out); mkdirSync(out, { recursive: true });
  const { bytes: baseBytes, file: baseFile } = readSave(baseDir);
  if (verifyTdb(baseBytes, baseFile).length) throw new Error('base save fails its own checksums');
  const plan = makePlan(baseFile, layoutName, PATHS.teams, out);
  const file = parseTdb(new Uint8Array(baseBytes)); // fresh copy to edit
  const changes = applyPlan(file, plan);
  const bytes = serializeTdb(file, { padTo: baseBytes.length });
  if (bytes.length !== baseBytes.length) throw new Error(`serialized ${bytes.length} B, base ${baseBytes.length}`);
  const vp = verifyTdb(bytes, parseTdb(bytes)); if (vp.length) throw new Error(`output fails checksums: ${JSON.stringify(vp.slice(0, 3))}`);
  // save folder
  const dir = join(out, saveDirName(f)); guardWrite(dir); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'USR-DATA'), bytes);
  for (const x of ['ICON0.PNG', 'HED-DATA']) copyFileSync(join(baseDir, x), join(dir, x));
  const sfo = patchSfoStrings(new Uint8Array(readFileSync(join(baseDir, 'PARAM.SFO'))), { SAVEDATA_DIRECTORY: `BLUS31159-ROSTER-${saveName}`, SUB_TITLE: `ROSTER-${saveName}`, SAVEDATA_LIST_PARAM: saveName });
  writeFileSync(join(dir, 'PARAM.SFO'), sfo);
  // reports (the default layout's outputs at the top of --out; another save name gets its own sub folder)
  const rep = saveName === CTRL ? out : join(out, saveName); mkdirSync(rep, { recursive: true });
  writeCsv(join(rep, 'slots.csv'), [...plan.teams].sort((a, b) => a.tgid - b.tgid).map((t) => ({ team: t.team, tgid: t.tgid, csat: t.csat, cgid: t.cgid, dgid: t.dgid, conference: t.csvConf, conf_slot_name: t.cnam, prior_fcs_team: t.prior, poll_rank: t.order + 1, sgid: t.stadium.sgid, stadium_model: t.stadium.plan!.art.staa, stadium: t.stadium.snam })));
  writeStadiumReports(out, plan);
  if (plan.fillers.length) writeCsv(join(rep, 'filler-slots.csv'), plan.fillers.map((x) => ({ name: x.fields.TDNA, tgid: x.tgid, csat: x.csat, cgid: x.fields.CGID, prior_team: x.prior, poll_rank: x.fields.TCRK })));
  const back = parseTdb(new Uint8Array(readFileSync(join(dir, 'USR-DATA'))));
  dumpTable(back.table('TEAM'), join(rep, 'TEAM.csv')); dumpTable(back.table('CONF'), join(rep, 'CONF.csv')); dumpTable(back.table('DIVI'), join(rep, 'DIVI.csv'));
  writeCsv(join(rep, 'review-abbreviations.csv'), [...plan.teams].sort((a, b) => a.order - b.order).map((t) => ({ team: t.team, abbreviation: t.fields.TSNA, display_TDNA: t.fields.TDNA, long_TLNA: t.fields.TLNA, mascot_TMNA: t.fields.TMNA, menu_TMNC: t.fields.TMNC, conference: t.csvConf, tgid: t.tgid })));
  writeCsv(join(rep, 'review-flags.csv'), plan.flagRows, ['team', 'kind', 'field', 'value', 'detail']);
  writeCsv(join(rep, 'template-SCRT-proposal.csv'), templateScrt(plan));
  const count = (k: string) => plan.flagRows.filter((r) => r.kind === k).length;
  const summary = [
    `${ID.leagueTool} build ${new Date().toISOString()}`, `layout ${plan.layout.name}: ${plan.layout.note}`,
    `base ${baseDir} (sha256 ${sha(baseBytes)})`, `out  ${join(dir, 'USR-DATA')} (${bytes.length} B, sha256 ${sha(bytes)})`,
    `PARAM.SFO: ${getSfoString(sfo, 'SAVEDATA_DIRECTORY')} / ${getSfoString(sfo, 'SUB_TITLE')} / ${getSfoString(sfo, 'SAVEDATA_LIST_PARAM')}`,
    ...plan.notes, ...changes.conf, ...changes.divi,
    `flags: ${plan.teams.length} abbreviations to review; ${count('missing secondary colour')} missing secondary colours; ${count('shortened')} shortened names; ${count('truncated')} truncations; ${count('placeholder stadium')} placeholder stadiums`,
  ];
  writeFileSync(join(rep, 'build-summary.txt'), summary.join('\r\n') + '\r\n', 'utf8');
  console.log(summary.join('\n'));
  verify(f);
}
// control\stadiums\stadiums.csv (one row per team) and models.csv (teams per high-school model)
export function writeStadiumReports(out: string, plan: Plan): void {
  const dir = join(out, 'stadiums'); guardWrite(dir); mkdirSync(dir, { recursive: true });
  const rows = [...plan.teams].sort((a, b) => a.tgid - b.tgid).map((t) => { const s = t.stadium.plan!; return {
    team: t.team, tgid: t.tgid, sgid: s.sgid, region: s.region, STAA: s.art.staa, model: s.art.stock, FLID: s.fields.FLID, old_FLID: s.oldFlid, SNAM: s.name, name_source: s.nameSource,
    SCAP: s.capacity, capacity_source: s.capSource, SCIT: t.stadium.scit, end_zone_school: s.ezta, end_zone_nickname: s.eztb, painted_end_zone: s.look.fill ? 'yes' : 'no',
    end_zone_colour: s.look.ezbg ? rgbHex(s.look.ezbg) : '', text_colour: rgbHex(s.look.text), trim_colour: rgbHex(s.look.trim), colour_note: s.look.why }; });
  writeCsv(join(dir, 'stadiums.csv'), rows);
  writeCsv(join(dir, 'models.csv'), HS_ART.map((a) => { const m = rows.filter((r) => r.STAA === a.staa); return { STAA: a.staa, model: a.stock, region: a.region, size: a.size, teams: m.length, members: m.map((r) => r.team).join('; ') }; }));
}

// `stadiums` command: the stadium/field plan and its reports only (control\stadiums\*.csv); the save is written by build
export function stadiums(f: Map<string, string>): void {
  const out = f.get('out') ?? PATHS.out; const plan = makePlan(readSave(f.get('base') ?? PATHS.base).file, f.get('layout') ?? DEFAULT_LAYOUT, PATHS.teams, out);
  writeStadiumReports(out, plan);
  const per = new Map<string, number>(); for (const t of plan.teams) per.set(t.stadium.plan!.art.staa, (per.get(t.stadium.plan!.art.staa) ?? 0) + 1);
  const real = plan.teams.filter((t) => t.stadium.plan!.nameSource !== 'placeholder').length, painted = plan.teams.filter((t) => t.stadium.plan!.look.fill).length;
  console.log(`stadiums: ${[...per].map(([k, v]) => `${k} ${v}`).join(', ')}; ${real} real names, ${plan.teams.length - real} placeholders; ${painted} painted end zones; reports in ${join(out, 'stadiums')}`);
}

// proposed dynasty-template SCRT rows (CGID, TGID, TIDR, SLNU; 16 per slot, 0-padded like the template)
function templateScrt(plan: Plan): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const s of [...plan.layout.slots].sort((a, b) => a.cgid - b.cgid)) {
    // the at-large slot is not listed in SCRT (template.ts): its rows stay empty, however many teams it holds
    const m = s.atLarge ? [] : plan.teams.filter((t) => t.cgid === s.cgid).sort((a, b) => a.tgid - b.tgid);
    if (m.length > SCRT_ROWS) throw new Error(`CGID ${s.cgid} has ${m.length} teams; SCRT holds ${SCRT_ROWS} per conference`);
    for (let k = 0; k < SCRT_ROWS; k++) rows.push({ CGID: s.cgid, TGID: m[k]?.tgid ?? 0, TIDR: m[k]?.tgid ?? 0, SLNU: k, team: m[k]?.team ?? '' });
  }
  return rows;
}

// ---------------------------------------------------------------- verify
export function verify(f: Map<string, string>): void {
  const layoutName = f.get('layout') ?? DEFAULT_LAYOUT, baseDir = f.get('base') ?? PATHS.base, out = f.get('out') ?? PATHS.out;
  const dir = join(out, saveDirName(f));
  const { bytes: bb, file: base } = readSave(baseDir); const { bytes: ob, file: o } = readSave(dir);
  const plan = makePlan(base, layoutName, PATHS.teams, out);
  const fails: string[] = [], ok: string[] = [];
  const check = (cond: boolean, msg: string) => (cond ? ok : fails).push(msg);
  // file and checksums
  check(ob.length === bb.length, `file length ${ob.length} = base ${bb.length}`);
  check(o.header.dbSize === base.header.dbSize, `dbSize ${o.header.dbSize} = base ${base.header.dbSize}`);
  const vp = verifyTdb(ob, o); check(vp.length === 0, `checksums (verifyTdb): ${vp.length} problems`);
  const re = serializeTdb(parseTdb(ob), { padTo: ob.length }); check(Buffer.from(re).equals(Buffer.from(ob)), 're-serialize round trip is byte-identical');
  check(o.tables.length === base.tables.length && o.tables.every((t, i) => t.name === base.tables[i]!.name && t.recordCount === base.tables[i]!.recordCount && t.header.maxRecords === base.tables[i]!.header.maxRecords), `table list, record counts and capacities as base (${o.tables.map((t) => `${t.name} ${t.recordCount}/${t.header.maxRecords}`).join(', ')})`);
  // tables that must not change at all
  for (const t of o.tables) {
    if (['TEAM', 'CONF', 'DIVI', 'STAD'].includes(t.name)) continue;
    const b = base.table(t.name); check(Buffer.from(t.data).equals(Buffer.from(b.data)) && Buffer.from(t.fieldDefsRaw).equals(Buffer.from(b.fieldDefsRaw)), `${t.name} byte-identical to base`);
  }
  // TEAM
  const T = o.table('TEAM'), BT = base.table('TEAM');
  const real = REAL_TGIDS.map((tg) => findRow(T, 'TGID', tg));
  check(real.every((i) => i >= 0 && Number(T.get(i, 'TTYP')) === 0) && [...Array(T.recordCount).keys()].filter((i) => Number(T.get(i, 'TTYP')) === 0).length === N_REAL, `${N_REAL} real TEAM rows (TTYP 0) on the ${N_REAL} real TGIDs`);
  const tg = plan.teams.map((t) => t.tgid); const NT = plan.teams.length; check(new Set(tg).size === NT && NT + plan.fillers.length === N_REAL && tg.every((x) => REAL_TGIDS.includes(x)), 'unique TGIDs, all real slots');
  const ab = real.map((i) => String(T.get(i, 'TSNA'))); check(new Set(ab).size === N_REAL && ab.every((a) => a.length >= 2 && a.length <= 4), 'unique 2-4 character abbreviations (TSNA)');
  const fcsNames = new Set<string>(), fbsNames = new Set<string>();
  for (let i = 0; i < BT.recordCount; i++) if (Number(BT.get(i, 'TTYP')) === 0) for (const k of ['TDNA', 'TLNA']) fcsNames.add(String(BT.get(i, k)));
  if (existsSync(PATHS.fbs)) { const fb = readSave(PATHS.fbs).file.table('TEAM'); for (let i = 0; i < fb.recordCount; i++) if (Number(fb.get(i, 'TTYP')) === 0) for (const k of ['TDNA', 'TLNA']) fbsNames.add(String(fb.get(i, k))); }
  const left = real.flatMap((i) => ['TDNA', 'TLNA'].map((k) => String(T.get(i, k))).filter((n) => fcsNames.has(n) || fbsNames.has(n)));
  check(left.length === 0, `no FCS or FBS school names left in TTYP 0 rows (checked ${fcsNames.size} FCS + ${fbsNames.size} FBS names)${left.length ? ': ' + left.join(', ') : ''}`);
  const wrong: string[] = [];
  for (const t of plan.teams) { const i = findRow(T, 'TGID', t.tgid); for (const [k, v] of Object.entries(t.fields)) if (T.get(i, k) !== v) wrong.push(`${t.team} ${k}`); }
  for (const x of plan.fillers) { const i = findRow(T, 'TGID', x.tgid); for (const [k, v] of Object.entries(x.fields)) if (T.get(i, k) !== v) wrong.push(`filler ${x.tgid} ${k}`); }
  if (plan.fillers.length) ok.push(`note: ${plan.fillers.length} unused real slots are filler rows (${plan.fillers[0]!.fields.TDNA} ... on CGID ${plan.fillers[0]!.fields.CGID}, ranked last)`);
  check(wrong.length === 0, `all ${NT} rows carry the planned identity (${TEAM_FIELDS.join(' ')})${wrong.length ? ': ' + wrong.slice(0, 5).join(', ') : ''}`);
  const other: string[] = [];
  for (let i = 0; i < T.recordCount; i++) { const bi = findRow(BT, 'TGID', Number(T.get(i, 'TGID'))); for (const fd of T.fields) if (!TEAM_FIELDS.includes(fd.name) && T.get(i, fd.name) !== BT.get(bi, fd.name)) other.push(`${T.get(i, 'TGID')}.${fd.name}`); }
  check(other.length === 0, `no other TEAM field changed${other.length ? ': ' + other.slice(0, 5).join(', ') : ''}`);
  const fixed = REAL_TGIDS.concat(); const untouched = [...Array(T.recordCount).keys()].filter((i) => !fixed.includes(Number(T.get(i, 'TGID'))));
  check(untouched.every((i) => Buffer.from(recBytes(T, i)).equals(Buffer.from(recBytes(BT, findRow(BT, 'TGID', Number(T.get(i, 'TGID')))))) ), `generic (${GENERIC_TGIDS.join(',')}) and high-school rows byte-identical to base (${untouched.length} rows)`);
  const fillerRows = new Set(plan.fillers.map((x) => findRow(T, 'TGID', x.tgid)));
  const cg = real.filter((i) => !fillerRows.has(i)).map((i) => Number(T.get(i, 'CGID'))); const slots = plan.layout.slots.map((s) => s.cgid);
  check(cg.every((c) => slots.includes(c)), `every CGID in the layout's slots ${slots.join(',')}${plan.layout.cgidNote ?? ''}`);
  const in013 = cg.every((c) => c >= 0 && c <= 13);
  if (plan.layout.cgidRange) check(cg.every((c) => c >= plan.layout.cgidRange![0] && c <= plan.layout.cgidRange![1]), `every CGID in ${plan.layout.cgidRange[0]}..${plan.layout.cgidRange[1]}`);
  else ok.push(`note: CGIDs outside 0..13: ${in013 ? 'none' : [...new Set(cg.filter((c) => c > 13))].join(',') + ' (by design of layout ' + layoutName + ')'}`);
  const csv = parseCsv(readFileSync(PATHS.teams, 'utf8'));
  const want = new Map<string, number>(); for (const r of csv) { const id = memberIdOf(r, plan.layout); want.set(id, (want.get(id) ?? 0) + 1); }
  const got = new Map<string, number>(); for (const t of plan.teams) { const i = findRow(T, 'TGID', t.tgid); const key = `${T.get(i, 'CGID')}/${T.get(i, 'DGID')}`; got.set(key, (got.get(key) ?? 0) + 1); }
  const sizeLines: string[] = []; let sizesOk = true;
  for (const s of plan.layout.slots) for (const m of s.members) {
    const c = CONFERENCES.find((x) => x.key === m.key)!; const n = got.get(`${s.cgid}/${m.dgid}`) ?? 0; const w = want.get(memberId(m)) ?? 0;
    sizeLines.push(`${c.cnam}${m.division ? ' ' + m.division : ''} ${n}/${w}`); if (n !== w) sizesOk = false;
  }
  check(sizesOk && [...got.values()].reduce((a, b) => a + b, 0) === NT, `conference sizes match the CSV: ${sizeLines.join(', ')}`);
  const ranks = real.map((i) => Number(T.get(i, 'TCRK'))), mr = real.map((i) => Number(T.get(i, 'TMRK')));
  const perm = (v: number[]) => [...v].sort((a, b) => a - b).every((x, k) => x === k + 1);
  check(perm(ranks) && perm(mr), `TCRK and TMRK are each a permutation of 1..${N_REAL}`);
  // CONF / DIVI
  const C = o.table('CONF');
  check(plan.layout.slots.every((s) => { const i = findRow(C, 'CGID', s.cgid); return C.get(i, 'CNAM') === s.cnam && Number(C.get(i, 'LGID')) === 0; }), 'CONF names and LGID 0 on every used slot');
  const BC = base.table('CONF'); const confOther = [...Array(C.recordCount).keys()].filter((i) => !slots.includes(Number(C.get(i, 'CGID'))) && !(plan.fillers.length && Number(C.get(i, 'CGID')) === DIV.unusedSlots!.cgid) && !Buffer.from(recBytes(C, i)).equals(Buffer.from(recBytes(BC, i))));
  check(confOther.length === 0, 'unused CONF rows unchanged');
  const D = o.table('DIVI'), BD = base.table('DIVI');
  check([...Array(D.recordCount).keys()].every((i) => D.get(i, 'CGID') === BD.get(i, 'CGID') && D.get(i, 'DGID') === BD.get(i, 'DGID')), 'DIVI keeps its CGID/DGID pairs (names only)');
  // STAD
  const S = o.table('STAD'), BS = base.table('STAD'); const sg = plan.teams.map((t) => t.stadium.sgid);
  check(new Set(sg).size === NT, `each team has its own STAD row (${NT} distinct SGIDs)`);
  const stadOther: string[] = [];
  const allowed = [...new Set([...STAD_FIELDS, ...STADIUM_FIELDS])];
  for (let i = 0; i < S.recordCount; i++) for (const fd of S.fields) { if (sg.includes(Number(S.get(i, 'SGID'))) && allowed.includes(fd.name)) continue; if (S.get(i, fd.name) !== BS.get(i, fd.name)) stadOther.push(`${S.get(i, 'SGID')}.${fd.name}`); }
  check(stadOther.length === 0, `STAD: only ${allowed.join('/')} of the ${NT} home stadiums changed${stadOther.length ? ': ' + stadOther.slice(0, 5).join(', ') : ''}`);
  // stadiums and fields (stadiums.ts)
  const sWrong: string[] = [];
  for (const t of plan.teams) { const i = findRow(S, 'SGID', t.stadium.sgid); for (const [k, v] of Object.entries(t.stadium.plan!.fields)) if (S.get(i, k) !== v) sWrong.push(`${t.team} ${k}=${S.get(i, k)} (want ${v})`); }
  check(sWrong.length === 0, `all ${NT} STAD rows carry the planned stadium and field (${STADIUM_FIELDS.join(' ')})${sWrong.length ? ': ' + sWrong.slice(0, 5).join(', ') : ''}`);
  const sgRows = plan.teams.map((t) => findRow(S, 'SGID', t.stadium.sgid));
  const hs = REAL_HS; /* the seven real school fields; four of the eleven model names hold FBS stadiums (stadiums.ts) */
  check(sgRows.every((i) => hs.includes(String(S.get(i, 'STAA')))), `every home stadium uses a real school field (STAA in ${hs.join(',')})`);
  const used = new Map<string, number>(); for (const i of sgRows) used.set(String(S.get(i, 'STAA')), (used.get(String(S.get(i, 'STAA'))) ?? 0) + 1);
  check(hs.every((h) => (used.get(h) ?? 0) > 0), `all ${hs.length} high-school models used: ${hs.map((h) => `${h} ${used.get(h) ?? 0}`).join(', ')}`);
  const flids = sgRows.map((i) => String(S.get(i, 'FLID')));
  // rows that no game is played in do not count: the engine's retired neutral-site rows (division.json
  // "engine.retiredStadiums": their NEUT/NESG games are removed from the dynasty template) and the open slots' rows
  const retired = new Set<number>([...((DIV as { engine?: { retiredStadiums?: number[] } }).engine?.retiredStadiums ?? []), ...plan.fillers.map((x) => Number(T.get(findRow(T, 'TGID', x.tgid), 'SGID')))]);
  const otherFlids = new Set<string>(); for (let i = 0; i < S.recordCount; i++) { const g = Number(S.get(i, 'SGID')); if (!sg.includes(g) && !retired.has(g)) otherFlids.add(String(S.get(i, 'FLID'))); }
  if (retired.size) { const bw = existsSync(PATHS.baseMiscAst) ? parseTdb(archiveEntry(PATHS.baseMiscAst, TEMPLATE_HASH)).table('BOWL') : null; const sites = new Set<number>(); if (bw) for (let i = 0; i < bw.recordCount; i++) sites.add(Number(bw.get(i, 'SGID'))); const hit = [...retired].filter((g) => sites.has(g) && !plan.fillers.some((x) => Number(T.get(findRow(T, 'TGID', x.tgid), 'SGID')) === g)); check(true, `KNOWN ISSUE to fix before release: retired stadium rows that are bowl sites of the base template (a bowl there shows a team's painted field): ${hit.length ? hit.join(',') : 'none'}`); }
  check(new Set(flids).size === NT && flids.every((x) => !otherFlids.has(x) && !(CAS_FIELDS as readonly string[]).includes(x)), `every team has its own field id (${NT} distinct FLIDs, none used by another STAD row, no CAS id)`);
  const invPath = join(PATHS.fieldsBuild, 'inventory.json');
  if (existsSync(invPath)) { const inv = JSON.parse(readFileSync(invPath, 'utf8')); const miss = flids.filter((x) => !inv[x] || inv[x].missing || !inv[x].width); check(miss.length === 0, `every field id has a <FLID>_FIELD bigfile with a FIELD_COL texture in qkl_fe2ig.ast (inventory.json)${miss.length ? ': ' + miss.join(',') : ''}`); }
  const ez = plan.teams.flatMap((t) => [t.stadium.plan!.ezta, t.stadium.plan!.eztb]);
  check(ez.every((x) => x.length >= 2 && x.length <= EZ_MAX && /^[ -~]+$/.test(x)), `painted end zone words (school / nickname) present, ASCII, 2-${EZ_MAX} characters (longest ${Math.max(...ez.map((x) => x.length))}); the CAS-only STAD fields (EZTA ... SFUT) keep the base's values`);
  const lowC: string[] = [];
  for (const t of plan.teams) {
    const l = t.stadium.plan!.look, turf = [65, 84, 40] as [number, number, number];
    const good = l.fill ? contrast(l.text, l.ezbg!) >= 3 : contrast(l.text, l.trim) >= 3 && Math.max(contrast(l.text, turf), contrast(l.trim, turf)) >= 2;
    if (!good) lowC.push(t.team);
  }
  check(lowC.length === 0, `end zone text reads: contrast >= 3 on a painted end zone; on turf text/outline >= 3 and text or outline >= 2 against the turf${lowC.length ? ': ' + lowC.join(', ') : ''}`);
  const BSG = new Set(plan.teams.map((t) => t.stadium.sgid));
  const otherStad = [...Array(S.recordCount).keys()].filter((i) => !BSG.has(Number(S.get(i, 'SGID'))) && !Buffer.from(recBytes(S, i)).equals(Buffer.from(recBytes(BS, i))));
  check(otherStad.length === 0, `the ${S.recordCount - NT} other STAD rows (HS, bowls, neutral sites, practice) byte-identical to base`);
  if (existsSync(PATHS.miscAst) || existsSync(PATHS.baseMiscAst)) {
    const bowl = parseTdb(archiveEntry(existsSync(PATHS.miscAst) ? PATHS.miscAst : PATHS.baseMiscAst, TEMPLATE_HASH)).table('BOWL'); const bs = new Set<number>(); for (let i = 0; i < bowl.recordCount; i++) bs.add(Number(bowl.get(i, 'SGID')));
    const shared = sg.filter((x) => bs.has(x)); check(true, `home stadiums that are also a dynasty-template BOWL site: ${shared.length ? shared.join(',') : 'none'}`);
  }
  // PARAM.SFO
  const sfo = new Uint8Array(readFileSync(join(dir, 'PARAM.SFO'))); const nm = getSfoString(sfo, 'SAVEDATA_DIRECTORY');
  check(nm === saveDirName(f), `PARAM.SFO SAVEDATA_DIRECTORY ${nm}, SUB_TITLE ${getSfoString(sfo, 'SUB_TITLE')}, LIST_PARAM ${getSfoString(sfo, 'SAVEDATA_LIST_PARAM')}`);
  const lines = [`verify ${dir} (layout ${layoutName})`, ...ok.map((m) => `  ok   ${m}`), ...fails.map((m) => `  FAIL ${m}`), fails.length ? `${fails.length} FAILED` : 'all checks passed'];
  console.log(lines.join('\n'));
  const rep = (f.get('save-name') ?? CTRL) === CTRL ? out : join(out, f.get('save-name')!);
  writeFileSync(join(rep, 'verify.txt'), lines.join('\r\n') + '\r\n', 'utf8');
  if (fails.length) process.exitCode = 1;
}

// ---------------------------------------------------------------- research: CONF/DIVI and the schedule tables
export function research(f: Map<string, string>): void {
  const out = join(f.get('out') ?? PATHS.out, 'research'); guardWrite(out); mkdirSync(out, { recursive: true });
  const fcs = readSave(PATHS.base).file, fcs26 = readSave(PATHS.fcs2026).file, fbs = readSave(PATHS.fbs).file;
  const tpl = parseTdb(archiveEntry(existsSync(PATHS.miscAst) ? PATHS.miscAst : PATHS.baseMiscAst, TEMPLATE_HASH)); const dyn = readSave(PATHS.fcsDynasty).file;
  const conf = (file: TdbFile) => { const C = file.table('CONF'); const m = new Map<number, string>(); for (let i = 0; i < C.recordCount; i++) m.set(Number(C.get(i, 'CGID')), `${C.get(i, 'CNAM')}|${C.get(i, 'LGID')}|${C.get(i, 'CNPR')}`); return m; };
  const members = (file: TdbFile) => { const T = file.table('TEAM'); const m = new Map<number, number[]>(); for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; const c = Number(T.get(i, 'CGID')); m.set(c, [...(m.get(c) ?? []), Number(T.get(i, 'DGID'))]); } return m; };
  const style = new Map<number, string>(); const cs = tpl.table('CSST'); for (let i = 0; i < cs.recordCount; i++) style.set(Number(cs.get(i, 'CGID')), `${cs.get(i, 'STNA') || '(blank)'} rivals=${cs.get(i, 'RVPF')}`);
  const scrt = new Map<number, number>(); const sc = tpl.table('SCRT'); for (let i = 0; i < sc.recordCount; i++) { const c = Number(sc.get(i, 'CGID')); scrt.set(c, (scrt.get(c) ?? 0) + (Number(sc.get(i, 'TGID')) ? 1 : 0)); }
  const scrtRows = new Map<number, number>(); for (let i = 0; i < sc.recordCount; i++) { const c = Number(sc.get(i, 'CGID')); scrtRows.set(c, (scrtRows.get(c) ?? 0) + 1); }
  const titles = new Map<number, string>(); const S = dyn.table('SCHD'), DT = dyn.table('TEAM');
  const cgOf = (tg: number) => { const i = findRow(DT, 'TGID', tg); return i < 0 ? -1 : Number(DT.get(i, 'CGID')); };
  for (let i = 0; i < S.recordCount; i++) if (Number(S.get(i, 'SEWN')) === 16) { const h = Number(S.get(i, 'GHTG')), a = Number(S.get(i, 'GATG')); if (cgOf(h) === cgOf(a)) titles.set(cgOf(h), `${DT.get(findRow(DT, 'TGID', h), 'TDNA')} v ${DT.get(findRow(DT, 'TGID', a), 'TDNA')}`); }
  const bowl = tpl.table('BOWL'); const champ = new Map<number, string>(); for (let i = 0; i < bowl.recordCount; i++) if (/Championship/.test(String(bowl.get(i, 'BNME'))) && bowl.get(i, 'BCI1') === bowl.get(i, 'BCI2')) champ.set(Number(bowl.get(i, 'BCI1')), `${bowl.get(i, 'BNME')} (week ${bowl.get(i, 'SEWN')}, SGID ${bowl.get(i, 'SGID')})`);
  const fm = members(fcs), bm = members(fbs), cf = conf(fcs), cb = conf(fbs), ct = conf(tpl);
  const rows: Record<string, unknown>[] = [];
  for (let c = 0; c < 25; c++) {
    const dg = (m: Map<number, number[]>) => { const l = m.get(c) ?? []; const d = [...new Set(l)].sort((a, b) => a - b); return l.length ? `${l.length} (DGID ${d.join('/')})` : ''; };
    rows.push({ CGID: c, fbs_roster: cb.get(c) ?? '', fbs_teams: dg(bm), fcs_roster: cf.get(c) ?? '', fcs_teams: dg(fm), dynasty_template: ct.get(c) ?? '', template_CSST: style.get(c) ?? '(no row)', template_SCRT_rows: scrtRows.get(c) ?? 0, template_SCRT_teams: scrt.get(c) ?? 0, template_title_game_row: champ.get(c) ?? '', fcs_dynasty_week16_title_game: titles.get(c) ?? '' });
  }
  writeCsv(join(out, 'conf-compare.csv'), rows);
  const divi = (file: TdbFile) => { const D = file.table('DIVI'); const m = new Map<number, string>(); for (let i = 0; i < D.recordCount; i++) m.set(Number(D.get(i, 'DGID')), `${D.get(i, 'CGID')}|${D.get(i, 'DNAM')}|${D.get(i, 'SDNM')}`); return m; };
  const df = divi(fcs), db = divi(fbs), dt = divi(tpl);
  writeCsv(join(out, 'divi-compare.csv'), [...Array(22).keys()].map((d) => ({ DGID: d, fbs_roster: db.get(d) ?? '', fcs_roster: df.get(d) ?? '', dynasty_template: dt.get(d) ?? '', fcs_teams_in_division: [...fm.values()].flat().filter((x) => x === d).length })));
  dumpTable(tpl.table('CSST'), join(out, 'template-CSST.csv')); dumpTable(tpl.table('SCRT'), join(out, 'template-SCRT.csv')); dumpTable(tpl.table('CNFR'), join(out, 'template-CNFR.csv')); dumpTable(tpl.table('BOWL'), join(out, 'template-BOWL.csv')); dumpTable(tpl.table('LEAG'), join(out, 'template-LEAG.csv'));
  const T26 = fcs26.table('TEAM'); const sf = findRow(T26, 'TGID', 113);
  const lines = [`research written to ${out}`, `Saint Francis in BLUS31159-ROSTER-FCS2026: TGID ${T26.get(sf, 'TGID')}, CSAT ${T26.get(sf, 'CSAT')}, ${T26.get(sf, 'TDNA')} ${T26.get(sf, 'TMNA')}, CGID ${T26.get(sf, 'CGID')}`,
    `template tables (max rows): CSST ${cs.header.maxRecords}, SCRT ${sc.header.maxRecords}, CNFR ${tpl.table('CNFR').header.maxRecords}, CONF ${tpl.table('CONF').header.maxRecords}, DIVI ${tpl.table('DIVI').header.maxRecords}, BOWL ${bowl.header.maxRecords}, TEAM ${tpl.table('TEAM').recordCount}/${tpl.table('TEAM').header.maxRecords}`];
  writeFileSync(join(out, 'research-summary.txt'), lines.join('\r\n') + '\r\n', 'utf8'); console.log(lines.join('\n'));
}

