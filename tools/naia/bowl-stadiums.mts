// bowl-stadiums.mts (NAIA Football, 2026-12-08; Eric's decisions on bowl / title / Open Slot stadiums and playoff names).
// Replaces the dry-run bowl-stadium-plan.mts. Works on the dynasty template (BOWL + STAD) and the roster save (STAD copy).
//
// 1. Title game: BOWL BIDX 39 has no stadium row (SGID 1023); the engine gives it one of the four BCS rows per season
//    (150, 176, 173, 168: seen on D2/D3). No safe data-only way to pin one row is known, so ALL FOUR become
//    "Crowley ISD Multi-Purpose Stadium", Fort Worth, 8,000 seats (the real venue 2025 and 2026), model HSSWSM: the only
//    real Southwest school field, and the model Texas Wesleyan's own Crowley ISD home row has.
// 2. Every other stadium row a BOWL row uses (39): a real school-field model by region (conference title games by the
//    conference's region, the rest by city), name "<City> Stadium" (second row of a city "<City> Field", third
//    "<City> Athletic Field"), 5,000 seats.
//    Field: HSSWSM on all 43 rows. It is the ONLY plain field among the seven school-field ids in this copy (the other
//    six carry Camping World, DePauw, CFP 2023, Pac-12, John Carroll and Advocare Texas art:
//    build\fields\hs-generic-fields.jpg). Field art follows FLID and is independent of the model.
//    Conference title games sit in a city of the conference's footprint (CONF below); Heart North gets its own row 276.
//    Non-playoff bowls are "<City> Bowl".
// 3. Playoff game names (BOWL.BNME, 29 characters): Fang's code picks at run time which bowl rows host which round.
//    Aligned to the D2 trace of the 12-team bracket (same engine; no evidence NAIA differs): four First Round rows,
//    Quarterfinal = Peach, Rose, Fiesta, Sugar; Semifinal = Cotton, Orange. The other 23 rows carry the series name.
//    Conference title games and the national title row keep their names.
// 4. Open Slot home rows not shared with a NAIA team: plain name by model, STAD.TDNA = the Open Slot's name, 4,000 seats.
// 5. Stadium nicknames (STNN: "The Swamp", "Death Valley" ... left from the FBS slots) cleared on every home row.
//   npx tsx ${NAIA_WORK}/tools/bowl-stadiums.mts [--apply] [--tsv out.tsv]
// Dry run without --apply. Keeps <file>.before-bowls once. A second run changes nothing. Run after generic-stadiums.mts
// (both LAST after any run-naia / transplant-naia / stage-league), then install-naia.mts.
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs'; import { createHash } from 'node:crypto';
import { parseTdb, serializeTdb, verifyTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
const apply = process.argv.includes('--apply'); const ti = process.argv.indexOf('--tsv'); const tsv = ti >= 0 ? process.argv[ti + 1]! : '${NAIA_WORK}/build/bowl-stadium-plan-naia.tsv';
const ROSTER = '${NAIA_WORK}/Rosters/naia-2026/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA', TEMPLATE = '${NAIA_WORK}/league-138/template-naia-138-coach600.bin';
const REAL = ['HSNEMD', 'HSNESM', 'HSMWMD', 'HSMWSM', 'HSNWMD', 'HSNWSM', 'HSSWSM']; const PLAIN_FIELD = 'HSSWSM'; const TITLE_ROWS = [150, 176, 173, 168];
const SW = ['El Paso', 'Fort Worth', 'San Antonio', 'Glendale', 'San Diego', 'Houston', 'Los Angeles', 'Arlington', 'Dallas', 'Pasadena', 'Tucson', 'Tempe', 'Las Vegas', 'Albuquerque'], NE = ['Annapolis'], NW = ['Boise', 'Honolulu', 'Colorado Springs'];
// Conference title games: a city in the conference's footprint (Eric 2026-12-08). scyd/stat = the template CITY row (CYID / CYSI);
// where the city itself is not in that list, the nearest listed city of the same state (noted) so the ids stay valid.
const CONF: Record<string, { city: string; scyd: number; stat: number; model: string; name?: string; sgid?: number }> = {
  'KCAC Championship': { city: 'Wichita', scyd: 34, stat: 15, model: 'HSMWMD' },                 // ids: Manhattan, Kansas
  'Heart South Championship': { city: 'Kansas City', scyd: 309, stat: 24, model: 'HSMWMD' },
  'Heart North Championship': { city: 'Des Moines', scyd: 126, stat: 14, model: 'HSMWMD', sgid: 276 },   // ids: Ames, Iowa; own row (it shared 174 with Mid-States)
  'GPAC Championship': { city: 'Sioux City', scyd: 126, stat: 14, model: 'HSNWMD' },             // ids: Ames, Iowa
  'Mid-States Championship': { city: 'Indianapolis', scyd: 317, stat: 13, model: 'HSMWMD' },
  'Mid-South Championship': { city: 'Lexington', scyd: 38, stat: 16, model: 'HSNEMD' },
  'Appalachian Championship': { city: 'Knoxville', scyd: 110, stat: 41, model: 'HSNEMD' },
  'Sun Conference Championship': { city: 'Lakeland', scyd: 222, stat: 8, model: 'HSMWMD' },      // ids: Tampa, Florida
  'Sooner Championship': { city: 'Oklahoma City', scyd: 42, stat: 35, model: 'HSSWSM' },         // ids: Norman, Oklahoma
  'Frontier East Championship': { city: 'Billings', scyd: 10, stat: 25, model: 'HSNWMD' },       // ids: Bozeman, Montana
  'Frontier West Championship': { city: 'Boise', scyd: 95, stat: 11, model: 'HSNWMD', name: 'Boise Field' } };   // "Boise Stadium" is the bowl row
const SECOND: Record<number, string> = { 20: 'Central Florida Bowl', 23: 'Tampa Bay Bowl' };   // second Orlando / Tampa game, as the D2 job names them
// 12-team bracket as the D2 job traced it back from the champion of a played season (HANDOFF-engine-138.md, d2-160\bowl-post.mts):
// First Round = LendingTree, Las Vegas, Armed Forces, LA; Quarterfinal = Peach, Rose, Fiesta, Sugar; Semifinal = Cotton, Orange.
const FIRST = new Set([0, 1, 2, 3]), QUARTER = new Set([12, 25, 26, 27]), SEMI = new Set([17, 28]), TITLE = 39;   // BOWL.BIDX
const OPEN_NAME: Record<string, string> = { HSNEMD: 'Northeast Stadium', HSNESM: 'Northeast Field', HSMWMD: 'Midwest Stadium', HSMWSM: 'Midwest Field', HSNWMD: 'Northwest Stadium', HSNWSM: 'Northwest Field', HSSWSM: 'Southwest Field' };
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const tp: any = parseTdb(new Uint8Array(readFileSync(TEMPLATE))); const ros: any = parseTdb(new Uint8Array(readFileSync(ROSTER)));
const find = (t: any, sg: number) => { for (let i = 0; i < t.recordCount; i++) if (Number(t.get(i, 'SGID')) === sg) return i; return -1; };
// ---- plan
type Row = Record<string, string | number>; const stad = new Map<number, Row>(); const bowl = new Map<number, string>(); const bowlSg = new Map<number, number>(); const lines = ['kind\tgame / team\tBIDX or TGID\tSGID\tname now\tname planned\tcity\tmodel now\tmodel planned\tfield now\tfield planned\tcapacity now\tcapacity planned\tgame name planned'];
const B = tp.table('BOWL'), S = tp.table('STAD'); const cityCount = new Map<string, number>(); let bad = 0;
const T = ros.table('TEAM'), RS = ros.table('STAD'); const teamRows = new Set<number>(), openRows = new Map<number, string[]>();
for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; const n = String(T.get(i, 'TDNA')), sg = Number(T.get(i, 'SGID')); if (n.startsWith('Open Slot')) openRows.set(sg, [...(openRows.get(sg) ?? []), n]); else teamRows.add(sg); }
const order = [...Array(B.recordCount).keys()].sort((a, b) => Number(B.get(a, 'BIDX')) - Number(B.get(b, 'BIDX')));
for (const i of order) { const name = String(B.get(i, 'BNME')), bidx = Number(B.get(i, 'BIDX')), wk = Number(B.get(i, 'SEWN')); const sg0 = Number(B.get(i, 'SGID')); const sg = CONF[name]?.sgid ?? sg0; if (sg !== sg0) bowlSg.set(bidx, sg);
  let nn = bidx === TITLE || wk === 16 ? name : FIRST.has(bidx) ? 'NAIA First Round' : QUARTER.has(bidx) || SEMI.has(bidx) ? 'NAIA Playoffs'   /* the six later-round rows rotate by season (quarterfinal one year, semifinal the next): neutral name, Eric 2026-12-08 */ : 'NAIA Championship Series'; if (nn === 'NAIA Championship Series') nn = SECOND[bidx] ?? ((find(S, sg) >= 0 ? String(S.get(find(S, sg), 'SCIT')) : '') + ' Bowl'); if (nn.length > 29) throw new Error('name too long ' + nn); if (nn !== name) bowl.set(bidx, nn);
  const r = find(S, sg); if (r < 0) { lines.push(['title', name, bidx, sg, '(no stadium row: the engine uses rows ' + TITLE_ROWS.join(', ') + ' in turn)', '', '', '', '', '', '', '', '', nn].join('\t')); continue; }
  if (teamRows.has(sg) || openRows.has(sg)) { console.log('BOWL ROW ON A HOME ROW', name, sg); bad++; continue; }
  const city = String(S.get(r, 'SCIT')); let v = stad.get(sg);
  if (!v) { if (TITLE_ROWS.includes(sg)) v = { SNAM: 'Crowley ISD Multi-Purpose Stadium', SCIT: 'Fort Worth', SCYD: 108, STAT: 42, STAA: 'HSSWSM', FLID: PLAIN_FIELD, SCAP: 8000, STNN: '' };
    else if (CONF[name]) { const c = CONF[name]!; v = { SNAM: c.name ?? `${c.city} Stadium`, SCIT: c.city, SCYD: c.scyd, STAT: c.stat, STAA: c.model, FLID: PLAIN_FIELD, SCAP: 5000, STNN: '' }; }
    else { const k = (cityCount.get(city) ?? 0) + 1; cityCount.set(city, k); v = { SNAM: `${city} ${k === 1 ? 'Stadium' : k === 2 ? 'Field' : 'Athletic Field'}`, STAA: (SW.includes(city) ? 'HSSWSM' : NE.includes(city) ? 'HSNEMD' : NW.includes(city) ? 'HSNWMD' : 'HSMWMD'), FLID: PLAIN_FIELD, SCAP: 5000, STNN: '' }; }
    stad.set(sg, v); }
  if (!REAL.includes(String(v.STAA))) { console.log('NOT A REAL MODEL', name); bad++; }
  lines.push([TITLE_ROWS.includes(sg) ? 'title rotation + playoff' : wk === 16 ? 'conference title' : 'playoff', name, bidx, sg, S.get(r, 'SNAM'), v.SNAM, v.SCIT ?? city, S.get(r, 'STAA'), v.STAA, S.get(r, 'FLID'), v.FLID, S.get(r, 'SCAP'), v.SCAP, nn].join('\t')); }
for (const [sg, names] of [...openRows].sort((a, b) => a[0] - b[0])) { if (teamRows.has(sg)) { lines.push(['open slot (row shared with a NAIA team: left)', names.join(' + '), '', sg, RS.get(find(RS, sg), 'SNAM'), '', '', '', '', '', '', '', '', ''].join('\t')); continue; }
  const r = find(RS, sg); const m = String(RS.get(r, 'STAA')); if (!OPEN_NAME[m]) { console.log('OPEN SLOT ROW NOT ON A REAL MODEL (run generic-stadiums.mts first)', names[0], m); bad++; continue; }
  const v: Row = { SNAM: OPEN_NAME[m]!, TDNA: names[0]!, SCAP: 4000, STNN: '' }; stad.set(sg, v);
  lines.push(['open slot', names.join(' + '), '', sg, RS.get(r, 'SNAM'), v.SNAM, RS.get(r, 'SCIT'), m, m, RS.get(r, 'FLID'), RS.get(r, 'FLID'), RS.get(r, 'SCAP'), v.SCAP, ''].join('\t')); }
for (const sg of teamRows) if (!stad.has(sg)) { const r = find(RS, sg); if (String(RS.get(r, 'STNN')) !== '' || String(S.get(find(S, sg), 'STNN')) !== '') { stad.set(sg, { STNN: '' }); lines.push(['nickname cleared', RS.get(r, 'TDNA'), '', sg, `${RS.get(r, 'SNAM')} ("${RS.get(r, 'STNN')}")`, '', '', '', '', '', '', '', '', ''].join('\t')); } }
writeFileSync(tsv, lines.join('\n') + '\n'); console.log(`plan: ${stad.size} stadium rows (${[...stad.values()].filter((v) => v.FLID).length} bowl/title, ${[...stad.values()].filter((v) => v.TDNA).length} Open Slot, ${[...stad.values()].filter((v) => Object.keys(v).length === 1).length} nickname only), ${bowl.size} game names -> ${tsv}`);
if (bad) { console.log('PROBLEMS', bad, '- nothing written'); process.exit(1); }
// ---- apply
function patch(p: string, isSave: boolean): void { const b0 = readFileSync(p); const x: any = parseTdb(new Uint8Array(b0)); const X = x.table('STAD'); let n = 0, g = 0;
  for (let i = 0; i < X.recordCount; i++) { const v = stad.get(Number(X.get(i, 'SGID'))); if (!v) continue; let c = false; for (const [k, val] of Object.entries(v)) if (String(X.get(i, k)) !== String(val)) { X.set(i, k, val); c = true; } if (c) n++; }
  if (!isSave) { const BB = x.table('BOWL'); for (let i = 0; i < BB.recordCount; i++) { const nn = bowl.get(Number(BB.get(i, 'BIDX'))); if (nn && String(BB.get(i, 'BNME')) !== nn) { BB.set(i, 'BNME', nn); g++; } const ns = bowlSg.get(Number(BB.get(i, 'BIDX'))); if (ns !== undefined && Number(BB.get(i, 'SGID')) !== ns) { BB.set(i, 'SGID', ns); g++; } } }
  if (!n && !g) { console.log('  already right:', p, 'sha256', sha(b0)); return; } if (!apply) { console.log(`  would change ${n} stadium rows${isSave ? '' : ` and ${g} game names`} in`, p); return; }
  if (!existsSync(p + '.before-bowls')) copyFileSync(p, p + '.before-bowls'); const out = isSave ? serializeTdb(x, { padTo: b0.length }) : serializeTdb(x);
  if (out.length !== b0.length || verifyTdb(out, parseTdb(out)).length) throw new Error('write check failed: ' + p); writeFileSync(p, out); console.log(`  wrote ${n} stadium rows${isSave ? '' : `, ${g} game names`}:`, p, 'sha256', sha(out)); }
patch(ROSTER, true); patch(TEMPLATE, false);
