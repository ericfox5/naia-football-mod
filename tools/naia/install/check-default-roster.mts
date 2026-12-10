// check-default-roster.mts: read back the built-in default roster of the NAIA test copy (qkl_boot entry 092f677e439a5110)
// and compare it with the NAIAFB138 roster save. Read only.   npx tsx ${NAIA_WORK}/install/check-default-roster.mts
import fs from 'node:fs'; import { inflateSync } from 'node:zlib'; import { createHash } from 'node:crypto';
import { readEntry } from 'file:///${REPO}/installer/src/bgfa.ts';
import { parseTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const ROOT = '${GAMES}/NAIA Football 138';
const save = fs.readFileSync('${NAIA_WORK}/Rosters/naia-2026/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA'), staged = fs.readFileSync(`${ROOT}/savedata/NAIA00026-ROSTER-NAIAFB138/USR-DATA`);
const db = save.subarray(0, (parseTdb(new Uint8Array(save)) as any).header.dbSize);
let e = readEntry(`${ROOT}/NAIA Football 138/PS3_GAME/USRDIR/qkl_boot.ast`, 0x092f677e439a5110n).bytes; if (e.length !== db.length) { try { e = inflateSync(e); } catch { /* stored raw */ } }
const t: any = parseTdb(new Uint8Array(e)); const T = t.table('TEAM'), P = t.table('PLAY'); const names: string[] = [];
for (let i = 0; i < T.recordCount; i++) if (Number(T.get(i, 'TTYP')) === 0) names.push(String(T.get(i, 'TDNA')));
console.log('boot entry 092f677e439a5110:', e.length, 'bytes sha256', sha(e).slice(0, 16), '| roster save DB:', db.length, 'bytes sha256', sha(db).slice(0, 16), '|', sha(e) === sha(db) ? 'IDENTICAL' : 'DIFFERENT');
console.log('staged save = built save:', sha(staged) === sha(save), '| entry: TEAM rows', T.recordCount, 'PLAY rows', P.recordCount, '| team rows (TTYP 0)', names.length, '| first names:', names.slice(0, 8).join(', '));
