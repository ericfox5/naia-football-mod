import { readFileSync, readdirSync, existsSync } from 'node:fs'; import { join } from 'node:path';
import { parseTdb } from '../../league/lib.ts';
const lib = 'C:/Users/YOU/OneDrive/Desktop/FCS_Team_Library'; let n = 0;
for (const conf of readdirSync(lib)) { const sd = join(lib, conf, 'PS3', 'SAVEDATA'); if (!existsSync(sd)) continue;
  for (const d of readdirSync(sd)) { const f = join(sd, d, 'USR-DATA'); if (!existsSync(f)) continue; const b = readFileSync(f); if (b.toString('latin1', 0, 4) !== 'DDS ') continue;
    let p = 0; while (b.toString('latin1', p, p + 4) === 'DDS ') { const h = b.readUInt32LE(p + 12), w = b.readUInt32LE(p + 16); p += 128 + w * h; }
    let db; try { db = parseTdb(new Uint8Array(b.subarray(p))); } catch (e) { console.log(d, 'parse fail', String(e).slice(0, 80)); continue; }
    const T = db.table('TEAM').row(0) as any, S = db.table('STAD'); const s = S.recordCount ? S.row(0) as any : {};
    if (n++ === 0) { console.log('TEAM fields', db.table('TEAM').fields.map(x => x.name).join(' ')); console.log('STAD row', JSON.stringify(s)); }
    console.log(conf.slice(0, 10), d, T.TDNA, T.TMNA, 'TEZ1', T.TEZ1, 'TEZ2', T.TEZ2, 'TSI1', T.TSI1, 'TSI2', T.TSI2, 'TMFL', T.TMFL, 'TLGL', T.TLGL, 'SGID', T.SGID, 'CSAT', T.CSAT, '| STAD', s.SGID, s.STAA, s.FLID, s.SNAM, 'EZ', JSON.stringify([s.EZTA, s.EZTB]), s.EZBG?.toString(16), s.EZTC?.toString(16), s.EZTT?.toString(16), 'SFFT', s.SFFT, 'SFBM', s.SFBM, 'SMFS', s.SMFS, 'SFBS', s.SFBS, 'SFSP', s.SFSP, 'SFUT', s.SFUT, 'SUGB', s.SUGB, 'SFTY', s.SFTY, 'STYP', s.STYP, 'STFN', s.STFN);
  } }
