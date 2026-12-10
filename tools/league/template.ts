// The dynasty template half of the league: a rewritten copy of qkl_misc.ast entry 90790d429152c000 (the DB a new
// dynasty starts from: CONF, DIVI, CSST schedule styles, SCRT conference membership, CNFR conference rules/rivals, BOWL
// title games and bowls, plus ~170 tables this tool does not touch) for a layout, with the same slot assignment as the
// control roster save (D3CTRL for Division III). Output (written only under <out>\template):
//   qkl_misc.90790d429152c000.bin   the new entry, same length as the original (in-place rewrite)
//   manifest.json                   archive, entry hash, offset, size, original / new sha256, method
//   diff.csv, verify.txt, CSST.csv, SCRT.csv, CNFR.csv, BOWL.csv, CONF.csv, DIVI.csv, INSTALL.md
// The archive is only read (the installed copy, falling back to the base game: division.json paths); nothing is written into it.
import { existsSync, mkdirSync, readFileSync, writeFileSync, openSync, closeSync, statSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { parseTdb, serializeTdb, verifyTdb, type TdbFile, type TdbTable } from './lib.ts';
import { archiveToc } from '../../../football-sim-project/bridge/src/stda.ts';
import { PATHS, CONTROL_SAVE, TEMPLATE_HASH, makePlan, applyConfDivi, applyStadiums, stadiumValues, readSave, guardWrite, writeCsv, dumpTable, findRow, sha, parseCsv, type Plan } from './league.ts';
import { SCHEDULE_STYLES, KNOWN_STYLES, RIVAL_RUIDS, DEFAULT_LAYOUT, DIV, SCRT_ROWS } from './data.ts';

const RPCS3_MISC = PATHS.baseMiscAst; // the base game's qkl_misc.ast
const ID = DIV.identity, CTRL = ID.saves.control;
// Slots whose teams are not listed in SCRT (no conference schedule, like the FCS build's Independents): the at-large
// group's slot and the slot the filler rows of unused team slots sit on.
// every conference slot in use: the layout's, plus the filler slot when it is not one of them
const usedSlots = (plan: Plan) => [...new Set([...plan.layout.slots.map((s) => s.cgid), ...(plan.fillers.length ? [DIV.unusedSlots!.cgid] : [])])];
const unlistedSlots = (plan: Plan) => new Set([...plan.layout.slots.filter((s) => s.atLarge).map((s) => s.cgid), ...(plan.fillers.length ? [DIV.unusedSlots!.cgid] : [])]);
const ENTRY_FILE = `qkl_misc.${TEMPLATE_HASH.toString(16).padStart(16, '0')}.bin`;
const NONE = 1023;
const EDITED = ['CONF', 'DIVI', 'CSST', 'SCRT', 'CNFR', 'BOWL', 'STAD', 'NEUT', 'NESG'];

interface Source { archive: string; index: number; off: number; size: number; bytes: Uint8Array; sha: string }
function readTemplate(archive: string): Source {
  const fd = openSync(archive, 'r');
  try {
    const e = archiveToc(fd).find((x) => x.hash === TEMPLATE_HASH);
    if (!e) throw new Error(`${archive}: no entry ${TEMPLATE_HASH.toString(16)}`);
    if (e.csize !== e.usize) throw new Error(`${archive}: template entry is compressed`);
    const b = Buffer.alloc(e.csize); readSync(fd, b, 0, b.length, e.off);
    const bytes = new Uint8Array(b.buffer, b.byteOffset, b.length);
    return { archive, index: e.index, off: e.off, size: e.csize, bytes, sha: sha(bytes) };
  } finally { closeSync(fd); }
}

const NATL: string | undefined = (ID as any).nationalTitle;
const isNational = (t: TdbTable, i: number) => Number(t.get(i, 'BCI1')) === 17 && Number(t.get(i, 'BCI2')) === 17;
const isChampionship = (t: TdbTable, i: number) => Number(t.get(i, 'BCI1')) === Number(t.get(i, 'BCI2')) && /Championship/.test(String(t.get(i, 'BNME'))) && Number(t.get(i, 'BCI1')) !== 17;

// ---------------------------------------------------------------- the edit
export function applyTemplate(file: TdbFile, plan: Plan): string[] {
  const notes: string[] = [];
  const styles = SCHEDULE_STYLES[plan.layout.name]; if (!styles) throw new Error(`no schedule styles for layout ${plan.layout.name}`);
  const slots = usedSlots(plan); const unlisted = unlistedSlots(plan);
  // CONF / DIVI: exactly as in the roster save
  const cd = applyConfDivi(file, plan); notes.push(...cd.conf, ...cd.divi);
  // CSST: one row per slot (the table is full at 12 and covers exactly the 12 slots of slots12)
  const cs = file.table('CSST');
  for (const cg of slots) {
    const i = findRow(cs, 'CGID', cg); if (i < 0) throw new Error(`CSST has no row for CGID ${cg} (the table holds ${cs.header.maxRecords})`);
    const st = styles[cg] ?? (unlisted.has(cg) ? '' : undefined); if (st === undefined) throw new Error(`no schedule style for CGID ${cg}`);
    if (st && !KNOWN_STYLES.includes(st)) throw new Error(`unknown schedule style ${st}`);
    cs.set(i, 'STNA', st); cs.set(i, 'RVPF', 0);
  }
  // SCRT: 16 rows per slot, members in TGID order, zero padded; the at-large group stays unlisted like the FCS
  // build's Independents; a slot without rows (CGID 14) gets 16 appended (the table is fixed-size, 176 of 192 used)
  const sc = file.table('SCRT');
  for (const cg of slots) {
    const members = unlisted.has(cg) ? [] : plan.teams.filter((t) => t.cgid === cg).map((t) => t.tgid).sort((a, b) => a - b);
    if (members.length > SCRT_ROWS) throw new Error(`CGID ${cg}: ${members.length} members, SCRT holds ${SCRT_ROWS}`);
    let rows: number[] = []; for (let i = 0; i < sc.recordCount; i++) if (Number(sc.get(i, 'CGID')) === cg) rows.push(i);
    if (!rows.length) { for (let k = 0; k < SCRT_ROWS; k++) rows.push(sc.appendRecord({ CGID: cg })); notes.push(`SCRT: ${SCRT_ROWS} rows appended for CGID ${cg} (${sc.recordCount}/${sc.header.maxRecords})`); }
    if (rows.length !== SCRT_ROWS) throw new Error(`SCRT CGID ${cg}: ${rows.length} rows, expected ${SCRT_ROWS}`);
    rows.sort((a, b) => Number(sc.get(a, 'SLNU')) - Number(sc.get(b, 'SLNU')) || a - b);
    rows.forEach((i, k) => { const tg = members[k] ?? 0; sc.set(i, 'TGID', tg); sc.set(i, 'TIDR', tg); sc.set(i, 'SLNU', k); });
  }
  // CNFR: the protected-rival pairs (RUID 6..12, stock FBS crossover rivals the FCS mod never touched) cleared
  const cn = file.table('CNFR'); let cleared = 0;
  for (let i = 0; i < cn.recordCount; i++) if (RIVAL_RUIDS.includes(Number(cn.get(i, 'RUID')))) { if (cn.get(i, 'CRV1') !== NONE || cn.get(i, 'CRV2') !== NONE) cleared++; cn.set(i, 'CRV1', NONE); cn.set(i, 'CRV2', NONE); }
  notes.push(`CNFR: ${cleared} rival pairs cleared (RUID ${RIVAL_RUIDS.join(',')} -> ${NONE}/${NONE})`);
  // BOWL: championship rows renamed after their slot (only the divisional slots play one); rows, ids, sites, dates and
  // the bowl tie-ins are kept so the bowl structure stays the template's
  const bw = file.table('BOWL'); const max = bw.field('BNME').bits / 8;
  for (let i = 0; i < bw.recordCount; i++) {
    if (!isChampionship(bw, i)) continue;
    const cg = Number(bw.get(i, 'BCI1')); const s = plan.layout.slots.find((x) => x.cgid === cg); if (!s) continue;
    const name = `${s.cnam} Championship`; if (Buffer.byteLength(name, 'latin1') > max) throw new Error(`${name} exceeds ${max} bytes`);
    notes.push(`BOWL ${bw.get(i, 'BNME')} -> ${name}${s.members.length > 1 ? ' (divisions: played in week 16)' : ' (no divisions: not played)'}`); bw.set(i, 'BNME', name);
  }
  // the national title game (BCI1 = BCI2 = 17, stock "CFP National Championship") renamed when the division sets
  // identity.nationalTitle (D2-160: Eric 2026-12-06, no FBS wording left)
  if (NATL) { if (Buffer.byteLength(NATL, 'latin1') > max) throw new Error(`${NATL} exceeds ${max} bytes`);
    for (let i = 0; i < bw.recordCount; i++) if (isNational(bw, i)) { notes.push(`BOWL ${bw.get(i, 'BNME')} -> ${NATL}`); bw.set(i, 'BNME', NATL); } }
  const bad: string[] = []; for (let i = 0; i < bw.recordCount; i++) for (const k of ['BCI1', 'BCI2']) { const c = Number(bw.get(i, k)); if (c !== 17 && !slots.includes(c)) bad.push(`${bw.get(i, 'BNME')} ${k}=${c}`); }
  if (bad.length) throw new Error(`BOWL tie-ins to unused conference slots: ${bad.join(', ')}`);
  // STAD: the 126 home stadiums exactly as in the roster save (stadium model, run-time field, name), so a dynasty that
  // takes STAD from the template agrees with the roster
  applyStadiums(file, plan); notes.push(`STAD: ${plan.teams.length} home stadium rows set from the stadium plan (control/stadiums/stadiums.csv)`);
  // NEUT / NESG: the FCS mod's neutral-site classics (SGID, NSFT/NSST = the two TGIDs): Magic City Classic at Legion
  // Field (280), Florida Classic (278), Bayou Classic (184) and State Fair Classic (257). The game sends any meeting of
  // the pair there, Play Now included (seen 2026-11-30: UW-Stevens Point at Cortland, TGIDs 27 and 91, was played at
  // Legion Field). The slots now hold D3 teams with no neutral-site games, so every row is removed.
  for (const name of ['NEUT', 'NESG']) { const t = file.table(name); const gone: string[] = []; while (t.recordCount) { gone.push(`SGID ${t.get(0, 'SGID')} ${t.get(0, 'NSFT')}-${t.get(0, 'NSST')}`); t.removeRecord(0); } notes.push(`${name}: removed ${gone.length} neutral-site rows (${gone.join(', ')})`); }
  return notes;
}

// ---------------------------------------------------------------- build
function outDir(f: Map<string, string>) { return join(f.get('out') ?? PATHS.out, 'template'); }
function sourceArchive(f: Map<string, string>) { const a = f.get('archive') ?? (existsSync(RPCS3_MISC) ? RPCS3_MISC : PATHS.miscAst); return a; } // the base game first: the installed copy may already hold this build
export function templateBuild(f: Map<string, string>): void {
  const layoutName = f.get('layout') ?? DEFAULT_LAYOUT; const out = outDir(f); guardWrite(out); mkdirSync(out, { recursive: true });
  const src = readTemplate(sourceArchive(f));
  const plan = makePlan(readSave(f.get('base') ?? PATHS.base).file, layoutName);
  checkSlotsCsv(plan, f);
  if (verifyTdb(src.bytes, parseTdb(src.bytes)).length) throw new Error('original template entry fails its checksums');
  const file = parseTdb(new Uint8Array(src.bytes));
  const notes = applyTemplate(file, plan);
  const bytes = serializeTdb(file, { padTo: src.size });
  if (bytes.length !== src.size) throw new Error(`new entry is ${bytes.length} B, original ${src.size}`);
  writeFileSync(join(out, ENTRY_FILE), bytes);
  const alt = existsSync(RPCS3_MISC) && RPCS3_MISC !== src.archive ? readTemplate(RPCS3_MISC) : null;
  const manifest = {
    tool: `${ID.leagueTool} template`, created: new Date().toISOString(), layout: layoutName,
    archive: 'PS3_GAME/USRDIR/qkl_misc.ast', entryHash: TEMPLATE_HASH.toString(16).padStart(16, '0'), entryIndex: src.index,
    stored: 'uncompressed (csize = usize)', size: src.size, offsetInSource: src.off, sourceArchive: src.archive, sourceArchiveBytes: statSync(src.archive).size,
    originalSha256: src.sha, newSha256: sha(bytes), file: ENTRY_FILE,
    // earlier D3 builds of this entry that an installed copy may still hold: the installer may replace those too
    alsoReplaces: previousBuilds(join(out, 'manifest.json'), sha(bytes)),
    method: 'rewrite in place: same length, TOC untouched (football-sim-project bridge/src/archive-entry.ts rewriteEntry with replaces=[originalSha256, ...alsoReplaces])',
    otherCopiesSeen: alt ? [{ archive: alt.archive, offset: alt.off, size: alt.size, sha256: alt.sha, sameAsOriginal: alt.sha === src.sha }] : [],
    changedTables: EDITED,
  };
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  for (const t of EDITED) dumpTable(file.table(t), join(out, `${t}.csv`));
  writeCsv(join(out, 'diff.csv'), diffRows(parseTdb(src.bytes), parseTdb(bytes)), ['table', 'row', 'key', 'field', 'old', 'new']);
  writeFileSync(join(out, 'build-notes.txt'), [`template ${src.archive} entry #${src.index} @${src.off} (${src.size} B, sha256 ${src.sha})`, `new sha256 ${sha(bytes)}`, ...notes].join('\r\n') + '\r\n', 'utf8');
  console.log([`wrote ${join(out, ENTRY_FILE)} (${bytes.length} B = original, sha256 ${sha(bytes)})`, ...notes].join('\n'));
  templateVerify(f);
}
function previousBuilds(manifestPath: string, now: string): string[] {
  if (!existsSync(manifestPath)) return [];
  const m = JSON.parse(readFileSync(manifestPath, 'utf8')); return [...new Set([m.newSha256, ...(m.alsoReplaces ?? [])])].filter((x) => x && x !== now && x !== m.originalSha256);
}
// the plan must match what the roster save was built with (slots.csv of the default build)
function checkSlotsCsv(plan: Plan, f: Map<string, string>): void {
  const p = join(f.get('out') ?? PATHS.out, 'slots.csv'); if (!existsSync(p)) throw new Error(`${p} missing: build the roster save first`);
  const rows = parseCsv(readFileSync(p, 'utf8')); const by = new Map(rows.map((r) => [r.team!, r]));
  const off = plan.teams.filter((t) => { const r = by.get(t.team); return !r || Number(r.tgid) !== t.tgid || Number(r.cgid) !== t.cgid || Number(r.dgid) !== t.dgid; });
  if (rows.length !== plan.teams.length || off.length) throw new Error(`slots.csv disagrees with the plan: ${off.map((t) => t.team).slice(0, 5).join(', ')}`);
}
function keyOf(t: TdbTable, i: number): string {
  switch (t.name) {
    case 'CONF': return `CGID ${t.get(i, 'CGID')}`; case 'DIVI': return `DGID ${t.get(i, 'DGID')}`; case 'CSST': return `CGID ${t.get(i, 'CGID')}`;
    case 'SCRT': return `CGID ${t.get(i, 'CGID')} SLNU ${t.get(i, 'SLNU')}`; case 'CNFR': return `CGID ${t.get(i, 'CGID')} RUID ${t.get(i, 'RUID')}`;
    case 'BOWL': return `BIDX ${t.get(i, 'BIDX')}`; case 'STAD': return `SGID ${t.get(i, 'SGID')}`; default: return '';
  }
}
function diffRows(a: TdbFile, b: TdbFile): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const name of EDITED) {
    const ta = a.table(name), tb = b.table(name);
    for (let i = 0; i < tb.recordCount; i++) for (const fd of tb.fields) {
      const old = i < ta.recordCount ? ta.get(i, fd.name) : '(new row)'; const nw = tb.get(i, fd.name);
      if (old !== nw) out.push({ table: name, row: i, key: keyOf(tb, i), field: fd.name, old, new: nw });
    }
    for (let i = tb.recordCount; i < ta.recordCount; i++) out.push({ table: name, row: i, key: keyOf(ta, i), field: '(row)', old: JSON.stringify(ta.row(i)), new: '(removed)' });
  }
  return out;
}

// ---------------------------------------------------------------- verify
export function templateVerify(f: Map<string, string>): void {
  const layoutName = f.get('layout') ?? DEFAULT_LAYOUT; const out = outDir(f);
  const src = readTemplate(sourceArchive(f)); const nb = new Uint8Array(readFileSync(join(out, ENTRY_FILE)));
  const mf = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
  const o = parseTdb(src.bytes), n = parseTdb(nb); const plan = makePlan(readSave(f.get('base') ?? PATHS.base).file, layoutName);
  const ok: string[] = [], fails: string[] = []; const check = (c: boolean, m: string) => (c ? ok : fails).push(m);
  check(nb.length === src.size && n.header.dbSize === o.header.dbSize, `same length as the original entry (${nb.length} B, dbSize ${n.header.dbSize})`);
  check(mf.originalSha256 === src.sha && mf.newSha256 === sha(nb) && mf.size === nb.length, `manifest matches (original ${src.sha.slice(0, 12)}, new ${sha(nb).slice(0, 12)}, ${mf.size} B)`);
  const vp = verifyTdb(nb, n); check(vp.length === 0, `checksums (verifyTdb): ${vp.length} problems`);
  check(Buffer.from(serializeTdb(parseTdb(nb), { padTo: nb.length })).equals(Buffer.from(nb)), 're-serialize round trip is byte-identical');
  check(n.tables.length === o.tables.length && n.tables.every((t, i) => t.name === o.tables[i]!.name && t.header.maxRecords === o.tables[i]!.header.maxRecords && t.fields.length === o.tables[i]!.fields.length), `${n.tables.length} tables, same names, capacities and fields`);
  // every table re-read: row counts readable, values decode
  let cells = 0; for (const t of n.tables) for (let i = 0; i < t.recordCount; i++) for (const fd of t.fields) { if (fd.type === 13 || fd.type === 14) continue; t.get(i, fd.name); cells++; }
  ok.push(`every table decodes (${cells} cells read)`);
  const same = n.tables.filter((t) => !EDITED.includes(t.name)).filter((t) => { const u = o.table(t.name); return t.recordCount === u.recordCount && Buffer.from(t.data).equals(Buffer.from(u.data)) && Buffer.from(t.index).equals(Buffer.from(u.index)); });
  check(same.length === n.tables.length - EDITED.length, `the ${n.tables.length - EDITED.length} other tables are byte-identical to the original`);
  // CONF / DIVI = the control roster save's
  const ctrl = readSave(join(f.get('out') ?? PATHS.out, CONTROL_SAVE)).file;
  for (const name of ['CONF', 'DIVI']) { const a = n.table(name), b = ctrl.table(name); const diff: string[] = []; for (let i = 0; i < a.recordCount; i++) for (const fd of a.fields) if (a.get(i, fd.name) !== b.get(i, fd.name)) diff.push(`${i}.${fd.name}`); check(a.recordCount === b.recordCount && !diff.length, `${name} equals the ${CTRL} roster save's ${name}${diff.length ? ': ' + diff.slice(0, 4).join(', ') : ''}`); }
  // CSST
  const styles: Record<number, string> = { ...Object.fromEntries([...unlistedSlots(plan)].map((c) => [c, ''])), ...SCHEDULE_STYLES[layoutName]! }; const cs = n.table('CSST'); const slots = usedSlots(plan);
  const csOk = slots.every((c) => { const i = findRow(cs, 'CGID', c); return i >= 0 && cs.get(i, 'STNA') === styles[c] && Number(cs.get(i, 'RVPF')) === 0; }) && [...Array(cs.recordCount).keys()].every((i) => { const s = String(cs.get(i, 'STNA')); return s === '' || KNOWN_STYLES.includes(s); });
  check(csOk, `CSST: ${slots.map((c) => `${c}=${styles[c] || '(blank)'}`).join(', ')}; every style is one the 1.02 ELF names`);
  // SCRT
  const sc = n.table('SCRT'); const listed = new Map<number, number>(); const bySlot = new Map<number, number[]>(); let scrtOk = true;
  for (let i = 0; i < sc.recordCount; i++) { const c = Number(sc.get(i, 'CGID')), tg = Number(sc.get(i, 'TGID')); if (!slots.includes(c)) scrtOk = false; if (Number(sc.get(i, 'TIDR')) !== tg) scrtOk = false; if (tg) { listed.set(tg, (listed.get(tg) ?? 0) + 1); bySlot.set(c, [...(bySlot.get(c) ?? []), tg]); } }
  const unlisted = unlistedSlots(plan); const expect = plan.teams.filter((t) => !unlisted.has(t.cgid));
  for (const t of expect) if (listed.get(t.tgid) !== 1 || !bySlot.get(t.cgid)?.includes(t.tgid)) scrtOk = false;
  check(scrtOk && listed.size === expect.length, `SCRT: ${sc.recordCount}/${sc.header.maxRecords} rows; each of the ${expect.length} conference teams listed once on its slot, at-large unlisted, no other TGID (${[...bySlot].sort((a, b) => a[0] - b[0]).map(([c, l]) => `${c}:${l.length}`).join(' ')})`);
  const counts = new Map<number, number>(); for (let i = 0; i < sc.recordCount; i++) { const c = Number(sc.get(i, 'CGID')); counts.set(c, (counts.get(c) ?? 0) + 1); }
  check(slots.every((c) => counts.get(c) === SCRT_ROWS), `SCRT: ${SCRT_ROWS} rows on every slot (SLNU 0..${SCRT_ROWS - 1})`);
  // CNFR
  const cn = n.table('CNFR'), co = o.table('CNFR'); let cnOk = true;
  for (let i = 0; i < cn.recordCount; i++) { const r = Number(cn.get(i, 'RUID')); if (RIVAL_RUIDS.includes(r)) { if (cn.get(i, 'CRV1') !== NONE || cn.get(i, 'CRV2') !== NONE) cnOk = false; } else for (const fd of cn.fields) if (cn.get(i, fd.name) !== co.get(i, fd.name)) cnOk = false; }
  check(cnOk && cn.recordCount === co.recordCount, `CNFR: rival rows RUID ${RIVAL_RUIDS.join(',')} all ${NONE}/${NONE}, other rule rows unchanged`);
  // BOWL
  const bw = n.table('BOWL'), bo = o.table('BOWL'); let bwOk = bw.recordCount === bo.recordCount; const champs: string[] = [];
  for (let i = 0; i < bw.recordCount; i++) {
    for (const k of ['BCI1', 'BCI2']) { const c = Number(bw.get(i, k)); if (c !== 17 && !slots.includes(c)) bwOk = false; }
    for (const fd of bw.fields) if (fd.name !== 'BNME' && bw.get(i, fd.name) !== bo.get(i, fd.name)) bwOk = false;
    if (isChampionship(bw, i)) { const s = plan.layout.slots.find((x) => x.cgid === Number(bw.get(i, 'BCI1'))); if (!s || bw.get(i, 'BNME') !== `${s.cnam} Championship`) bwOk = false; champs.push(`${bw.get(i, 'BCI1')}:${bw.get(i, 'BNME')}`); }
    else if (NATL && isNational(bw, i)) { if (bw.get(i, 'BNME') !== NATL) bwOk = false; champs.push(`17:${NATL}`); }
    else if (bw.get(i, 'BNME') !== bo.get(i, 'BNME')) bwOk = false;
  }
  check(bwOk, `BOWL: ${bw.recordCount} rows kept with the same ids, sites, weeks and tie-ins (all to ${ID.wordShort} slots or the national title slot 17); championship rows: ${champs.join('; ')}`);
  // STAD: the home rows carry the roster save's values; every other STAD row and field is the original's
  { const st = n.table('STAD'), so = o.table('STAD'), cs = ctrl.table('STAD'); const sg = new Set(plan.teams.map((t) => t.stadium.sgid)); const bad: string[] = [];
    for (const t of plan.teams) { const i = findRow(st, 'SGID', t.stadium.sgid), c = findRow(cs, 'SGID', t.stadium.sgid); for (const k of Object.keys(stadiumValues(t))) if (st.get(i, k) !== cs.get(c, k)) bad.push(`${t.team}.${k}`); }
    for (let i = 0; i < st.recordCount; i++) for (const fd of st.fields) { const home = sg.has(Number(st.get(i, 'SGID'))); if (home && Object.keys(stadiumValues(plan.teams[0]!)).includes(fd.name)) continue; if (st.get(i, fd.name) !== so.get(i, fd.name)) bad.push(`SGID ${st.get(i, 'SGID')}.${fd.name}`); }
    check(st.recordCount === so.recordCount && !bad.length, `STAD: the ${plan.teams.length} home rows equal the ${CTRL} roster save's (${Object.keys(stadiumValues(plan.teams[0]!)).join(' ')}); all other rows and fields as the original${bad.length ? ': ' + bad.slice(0, 5).join(', ') : ''}`); }
  check(n.table('NEUT').recordCount === 0 && n.table('NESG').recordCount === 0, `NEUT and NESG empty (the FCS neutral-site classics removed; original ${o.table('NEUT').recordCount}/${o.table('NESG').recordCount} rows)`);
  const lines = [`template-verify ${join(out, ENTRY_FILE)} (layout ${layoutName})`, ...ok.map((m) => `  ok   ${m}`), ...fails.map((m) => `  FAIL ${m}`), fails.length ? `${fails.length} FAILED` : 'all checks passed'];
  writeFileSync(join(out, 'verify.txt'), lines.join('\r\n') + '\r\n', 'utf8'); console.log(lines.join('\n'));
  if (fails.length) process.exitCode = 1;
}
