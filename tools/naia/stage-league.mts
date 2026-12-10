// NAIA Football: stages the league files for a later install (nothing is installed). Run from football-sim-project:
//   npx tsx ${NAIA_WORK}/tools/stage-league.mts
// Reads the league tool outputs (control/, control/template, control/schedule) and writes ${NAIA_WORK}/league-138:
//   template-naia-138-coach600.bin  the dynasty template with COCH / CPRF / CSKL grown to 600 rows (the 138-team rule of FCS 2.0:
//                                   d3-138-engine/coach-table-fix, fcs-template-138-coach600.bin). Goes into qkl_misc entry
//                                   90790d429152c000 AND the GAMEMODE copy in qkl_boot (compact write: coach-table-fix.mts install).
//   sched-db-naia.bin               the 60-season schedule pool (qkl_misc entry 0a8fec9ef535d9ac)
//   control-db.bin                  the default roster DB (qkl_boot entry 092f677e439a5110) = the control save's DB
//   MANIFEST.txt                    sizes and sha256
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'; import { createHash } from 'node:crypto';
import { parseTdb, serializeTdb, verifyTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
const L = '${NAIA_WORK}/Rosters/naia-2026', OUT = '${NAIA_WORK}/league-138', ROWS = 600;
mkdirSync(OUT, { recursive: true }); const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex'); const lines: string[] = [];
const tpl: any = parseTdb(new Uint8Array(readFileSync(`${L}/control/template/qkl_misc.90790d429152c000.bin`)));
for (const n of ['COCH', 'CPRF', 'CSKL']) { const t = tpl.table(n); const was = t.header.maxRecords; if (was < ROWS) t.growTable(ROWS); lines.push(`template ${n}: ${was} -> ${t.header.maxRecords} rows (${t.recordCount} used)`); }
const tb = serializeTdb(tpl); const pr = verifyTdb(tb, parseTdb(tb)); if (pr.length) throw new Error('grown template does not verify: ' + JSON.stringify(pr.slice(0, 3)));
writeFileSync(`${OUT}/template-naia-138-coach600.bin`, tb); lines.push(`template-naia-138-coach600.bin ${tb.length} B sha256 ${sha(tb)}`);
const sc = readFileSync(`${L}/control/schedule/sched-db-naia.bin`); writeFileSync(`${OUT}/sched-db-naia.bin`, sc); lines.push(`sched-db-naia.bin ${sc.length} B sha256 ${sha(sc)}`);
const usr = readFileSync(`${L}/control/BLUS31159-ROSTER-NAIACTL/USR-DATA`); const db: any = parseTdb(new Uint8Array(usr));
const cb = serializeTdb(db); writeFileSync(`${OUT}/control-db.bin`, cb); lines.push(`control-db.bin ${cb.length} B sha256 ${sha(cb)} (TEAM ${db.table('TEAM').recordCount} rows)`);
const ros = `${L}/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA`; lines.push(existsSync(ros) ? `roster save present: ${ros} sha256 ${sha(readFileSync(ros))}` : 'roster save: NOT BUILT YET (transplant step)');
writeFileSync(`${OUT}/MANIFEST.txt`, lines.join('\n') + '\n'); console.log(lines.join('\n'));
