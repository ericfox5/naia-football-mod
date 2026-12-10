// check-tlgs.mts: TLGS (second logo field: loading screen and score bug main plate read it) against TLGL (team select,
// stat pop-out) for every TEAM row. Read only.   npx tsx ${NAIA_WORK}/install/check-tlgs.mts <USR-DATA or DB file> [...]
import fs from 'node:fs'; import { parseTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
for (const f of process.argv.slice(2)) { const T: any = (parseTdb(new Uint8Array(fs.readFileSync(f))) as any).table('TEAM'); const diff: string[] = []; let n = 0, has = true;
  for (let i = 0; i < T.recordCount; i++) { let s: number; try { s = Number(T.get(i, 'TLGS')); } catch { has = false; break; } const l = Number(T.get(i, 'TLGL')); n++;
    if (s !== l) diff.push(`TGID ${T.get(i, 'TGID')} ${T.get(i, 'TDNA')} (TTYP ${T.get(i, 'TTYP')}): TLGL ${l}, TLGS ${s}`); }
  console.log(f.slice(-70), has ? `TEAM rows ${n}, TLGS != TLGL on ${diff.length}` : 'no TLGS field'); for (const d of diff.slice(0, 60)) console.log('  ', d); }
