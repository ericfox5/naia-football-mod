// generic-stadiums.mts (NAIA Football, 2026-12-08; Eric: "I want generic HS stadiums since these are very small schools mostly").
// Mirrors ${ENGINE_TOOLS}\d3-230\fix-stadiums.mts (recipe in HANDOFF-engine-138.md): on this base four of the eleven
// "high-school" model names are real FBS stadiums (HSTRAD = Colorado State, HSSTAD = UNLV, HSMODX = New Mexico, HSSEMD = an
// orange "BW_" stadium). The model shown follows STAD.STAA. This puts every HOME row (103 teams + 35 Open Slots) on one of the
// seven real school fields. Field art follows FLID: untouched. (It used to set TEAM.MSID = 0 as well: REMOVED, see patch().)
//
// NAIA mapping (by where the school is):
//   HSTRAD (Kentucky)                              -> HSNEMD when SCAP >= 4000, else HSNESM
//   HSMODX / HSSEMD (Florida, Georgia, Alabama)    -> HSMWMD when SCAP >= 4000, else HSMWSM   (no real Southeast model exists)
//   HSMODX / HSSEMD in Tennessee                   -> HSNEMD / HSNESM (as their Kentucky neighbours)
//   HSSTAD in Texas / Arizona                      -> HSSWSM
//   HSSTAD in Kansas / Louisiana (plains, green)   -> HSMWMD when SCAP >= 4000, else HSMWSM
//   HSSTAD Simpson (Redding, northern California)  -> HSNWMD when SCAP >= 4000, else HSNWSM
//   Open Slot on a stock school model              -> the seven real models in turn (by TGID order)
// The plan is made from the roster (TEAM.SGID -> STAD) and applied by SGID to the roster and every template given.
// Refuses to touch a row that the template's BOWL table uses.
//   npx tsx ${NAIA_WORK}/tools/generic-stadiums.mts [--apply] [--tsv out.tsv] [<roster USR-DATA> <template.bin> ...]
// Dry run without --apply. Keeps <file>.before-stadiums once. A second run changes nothing. Run it LAST after every
// run-naia / transplant-naia / stage-league (they put the old values back), then install-naia.mts.
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs'; import { createHash } from 'node:crypto';
import { parseTdb, serializeTdb, verifyTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
const args = process.argv.slice(2); const apply = args.includes('--apply'); const ti = args.indexOf('--tsv'); const tsv = ti >= 0 ? args[ti + 1] : null;
const files = args.filter((a, i) => !a.startsWith('--') && (ti < 0 || i !== ti + 1));
const roster = files[0] ?? '${NAIA_WORK}/Rosters/naia-2026/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA';
const templates = files.length > 1 ? files.slice(1) : ['${NAIA_WORK}/league-138/template-naia-138-coach600.bin'];
const REAL = ['HSNEMD', 'HSNESM', 'HSMWMD', 'HSMWSM', 'HSNWMD', 'HSNWSM', 'HSSWSM']; const FOUR = ['HSTRAD', 'HSSTAD', 'HSMODX', 'HSSEMD'];
const TENNESSEE = new Set(['Cumberland (TN)', 'Bethel (TN)']); const SOUTHWEST = new Set(['OUAZ', 'Wayland Baptist', 'Texas Wesleyan']); const NORTHWEST = new Set(['Simpson (CA)']);
const pair = (cap: number, md: string, sm: string) => cap >= 4000 ? md : sm;
function to(team: string, staa: string, cap: number): string {
  if (staa === 'HSTRAD') return pair(cap, 'HSNEMD', 'HSNESM');
  if (staa === 'HSMODX' || staa === 'HSSEMD') return TENNESSEE.has(team) ? pair(cap, 'HSNEMD', 'HSNESM') : pair(cap, 'HSMWMD', 'HSMWSM');
  if (staa === 'HSSTAD') return SOUTHWEST.has(team) ? 'HSSWSM' : NORTHWEST.has(team) ? pair(cap, 'HSNWMD', 'HSNWSM') : pair(cap, 'HSMWMD', 'HSMWSM');
  return staa; }
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const src = readFileSync(roster); const d: any = parseTdb(new Uint8Array(src)); const T = d.table('TEAM'), S = d.table('STAD'); const row = new Map<number, number>(); for (let i = 0; i < S.recordCount; i++) row.set(Number(S.get(i, 'SGID')), i);
const plan = new Map<number, string>(); const lines = ['team\tkind\tTGID\tSGID\tstadium\tcapacity\tmodel now\tmodel after\tMSID now\tMSID after']; const before = new Map<string, number>(), after = new Map<string, number>(); let bad = 0, msid = 0, turn = 0;
const rows: number[] = []; for (let i = 0; i < T.recordCount; i++) if (Number(T.get(i, 'TTYP')) === 0) rows.push(i);
const isOpen = (i: number) => String(T.get(i, 'TDNA')).startsWith('Open Slot');
// teams first, so a row an Open Slot shares with a NAIA team follows the team
for (const i of [...rows.filter((i) => !isOpen(i)), ...rows.filter(isOpen)]) { const name = String(T.get(i, 'TDNA')); const sg = Number(T.get(i, 'SGID')); const r = row.get(sg); if (r === undefined) { console.log('NO STAD ROW', name, sg); bad++; continue; }
  const cur = String(S.get(r, 'STAA')); const cap = Number(S.get(r, 'SCAP')); let nw = plan.get(sg);
  if (!nw) nw = REAL.includes(cur) ? cur : FOUR.includes(cur) ? to(name, cur, cap) : isOpen(i) ? REAL[turn++ % REAL.length]! : cur;
  before.set(cur, (before.get(cur) ?? 0) + 1); after.set(nw, (after.get(nw) ?? 0) + 1); if (!REAL.includes(nw)) { console.log('NOT A REAL SCHOOL-FIELD MODEL', name, cur); bad++; }
  const m = Number(T.get(i, 'MSID')); if (m !== 0) msid++; if (nw !== cur) plan.set(sg, nw);
  lines.push([name, isOpen(i) ? 'open' : 'team', T.get(i, 'TGID'), sg, S.get(r, 'SNAM'), cap, cur, nw, m, 0].join('\t')); }
const fmt = (m: Map<string, number>) => [...m].sort().map(([k, v]) => `${k}:${v}`).join(' ');
console.log(`${roster}\n  home rows now:   ${fmt(before)}\n  home rows after: ${fmt(after)}\n  stadium rows to change: ${plan.size}; TEAM rows with MSID != 0: ${msid} of ${rows.length}${bad ? '  PROBLEMS: ' + bad : ''}`);
if (tsv) writeFileSync(tsv, lines.join('\n') + '\n');
for (const t of templates) { const x: any = parseTdb(new Uint8Array(readFileSync(t))); const B = x.table('BOWL'); for (let i = 0; i < B.recordCount; i++) if (plan.has(Number(B.get(i, 'SGID')))) { console.log('BOWL ROW USES A PLANNED STADIUM ROW', B.get(i, 'BNME'), B.get(i, 'SGID'), t); bad++; }
  const X = x.table('STAD'); const have = new Set<number>(); for (let i = 0; i < X.recordCount; i++) have.add(Number(X.get(i, 'SGID'))); for (const sg of plan.keys()) if (!have.has(sg)) { console.log('TEMPLATE HAS NO STAD ROW', sg, t); bad++; } }
function patch(p: string, isSave: boolean): void { const b0 = readFileSync(p); const x: any = parseTdb(new Uint8Array(b0)); const X = x.table('STAD'); let n = 0, m = 0;
  for (let i = 0; i < X.recordCount; i++) { const nw = plan.get(Number(X.get(i, 'SGID'))); if (!nw || String(X.get(i, 'STAA')) === nw) continue; X.set(i, 'STAA', nw); n++; }
  // MSID is NOT touched any more. 2026-12-08: the D3 job proved on RPCS3 that TEAM.MSID = 0 on every team makes the game load hang on the
  // LOADING screen forever (2 of 2; with the old ids back the same game loads). Do not set a mascot value here until the safe value is
  // written in HANDOFF-engine-138.md. tools/restore-msid.mts puts the previous ids back from USR-DATA.before-stadiums.
  if (!n && !m) { console.log('  already right:', p, 'sha256', sha(b0)); return; } if (!apply) { console.log(`  would change ${n} stadium rows${isSave ? ` and ${m} MSID values` : ''} in`, p); return; }
  if (!existsSync(p + '.before-stadiums')) copyFileSync(p, p + '.before-stadiums'); const out = isSave ? serializeTdb(x, { padTo: b0.length }) : serializeTdb(x);
  if (out.length !== b0.length || verifyTdb(out, parseTdb(out)).length) throw new Error('write check failed: ' + p); writeFileSync(p, out); console.log(`  wrote ${n} stadium rows${isSave ? `, ${m} MSID values` : ''}:`, p, 'sha256', sha(out)); }
if (bad) { console.log('nothing written'); process.exit(1); } patch(roster, true); for (const t of templates) patch(t, false);
