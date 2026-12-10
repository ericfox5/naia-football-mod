import { archiveEntry, parseTdb } from '../../league/lib.ts';
const usr = 'C:/Users/YOU/Games/D3 Football/D3 Football/PS3_GAME/USRDIR/';
for (const [f, h] of [['qkl_misc.ast', 0x90790d429152c000n], ['qkl_boot.ast', 0x092f677e439a5110n]] as const) {
  let db; try { db = parseTdb(archiveEntry(usr + f, h)); } catch (e) { console.log(f, String(e)); continue; }
  const S = db.table('STAD'); console.log(f, 'STAD rows', S.recordCount);
  for (let i = 0; i < S.recordCount; i++) { const r = S.row(i) as any; if (r.EZTA || r.EZTB || r.SUGB || r.SFUT || r.EZBG || r.EZTC || r.EZTT || String(r.FLID).startsWith('CAS') || String(r.FLID).startsWith('HS') || String(r.STAA).startsWith('HS')) console.log(' ', r.SGID, r.STAA, r.FLID, r.SNAM, '|EZ', r.EZTA, r.EZTB, r.EZBG, r.EZTC, r.EZTT, 'SFFT', r.SFFT, 'SFBM', r.SFBM, 'SMFS', r.SMFS, 'SFBS', r.SFBS, 'SFSP', r.SFSP, 'SFUT', r.SFUT, 'SUGB', r.SUGB, 'SFTY', r.SFTY, 'STYP', r.STYP); }
}
