// stock-msid.mts: TEAM.MSID = the slot's stock value (Eric 2026-12-08: "mascot ids stay stock"). The D3 job proved on RPCS3
// that a team whose MSID differs from its slot's stock value can hang the game load (the run-out scene is chosen by the
// slot and waits for the costume MSID names): HANDOFF-engine-138.md "mascot ids". The NAIA roster build leaves 98 team rows
// on other ids (they come from the roster base, not from the slot). Stock values: the pristine 14Forever default roster
// (qkl_boot entry 092f677e439a5110 of Rosters\naia-2026\base\game), by TGID. Nothing else changes.
//   npx tsx ${NAIA_WORK}/tools/stock-msid.mts [--check | --apply]   (--check: exit 1 if any row is off-stock; transplant-naia.mts keeps MSID at source since 2026-12-08)
//   npx tsx ${NAIA_WORK}/tools/stock-msid.mts [--apply]      (dry run without --apply; keeps USR-DATA.before-stock-msid once)
// Run LAST with generic-stadiums.mts and bowl-stadiums.mts after any roster rebuild, then install-naia.mts.
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs'; import { createHash } from 'node:crypto'; import { inflateSync } from 'node:zlib';
import { parseTdb, serializeTdb, verifyTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
import { readEntry } from 'file:///${REPO}/installer/src/bgfa.ts';
const P = '${NAIA_WORK}/Rosters/naia-2026/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA'; const apply = process.argv.includes('--apply');
let b = readEntry('${NAIA_WORK}/Rosters/naia-2026/base/game/PS3_GAME/USRDIR/qkl_boot.ast', 0x092f677e439a5110n).bytes; if (b[0] === 0x78) b = inflateSync(b);
const base: any = parseTdb(new Uint8Array(b)); const BT = base.table('TEAM'); const stock = new Map<number, number>(); for (let i = 0; i < BT.recordCount; i++) stock.set(Number(BT.get(i, 'TGID')), Number(BT.get(i, 'MSID')));
const b0 = readFileSync(P); const cur: any = parseTdb(new Uint8Array(b0)); const T = cur.table('TEAM'); let n = 0, rows = 0, zero = 0; const lines = ['team\tTGID\tMSID now\tMSID stock'];
for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; rows++; const g = Number(T.get(i, 'TGID')); const s = stock.get(g); if (s === undefined) throw new Error('no stock row for TGID ' + g);
  if (s === 0) zero++; const m = Number(T.get(i, 'MSID')); lines.push([T.get(i, 'TDNA'), g, m, s].join('\t')); if (m !== s) { T.set(i, 'MSID', s); n++; } }
writeFileSync('${NAIA_WORK}/build/msid-plan-naia.tsv', lines.join('\n') + '\n'); console.log(`team rows ${rows}, stock value 0 on ${zero}, rows to set ${n}`); if (process.argv.includes('--check')) { if (n) { console.error('FAIL: ' + n + ' team rows carry a mascot id that is not the stock value of the slot (build/msid-plan-naia.tsv). transplant-naia.mts must keep MSID.'); process.exit(1); } console.log('OK   every team row carries the stock mascot id of its slot'); process.exit(0); }
if (!n || !apply) process.exit(0);
if (!existsSync(P + '.before-stock-msid')) copyFileSync(P, P + '.before-stock-msid'); const out = serializeTdb(cur, { padTo: b0.length });
if (out.length !== b0.length || verifyTdb(out, parseTdb(out)).length) throw new Error('write check failed'); writeFileSync(P, out); console.log('wrote', P, 'sha256', createHash('sha256').update(out).digest('hex'));
