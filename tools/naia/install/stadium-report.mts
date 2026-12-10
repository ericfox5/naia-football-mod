// stadium-report.mts: how every team row of a roster DB is seated. Read only.
//   npx tsx ${NAIA_WORK}/install/stadium-report.mts <USR-DATA> [out.csv]
// Per TTYP 0 TEAM row: TGID, name, TEAM.SGID -> STAD row (name, model STAA, field FLID, capacity), TEAM.MSID (mascot id).
import fs from 'node:fs'; import { parseTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
const HS = new Set(['HSTRAD', 'HSNEMD', 'HSNESM', 'HSMWMD', 'HSMWSM', 'HSNWMD', 'HSNWSM', 'HSMODX', 'HSSEMD', 'HSSTAD', 'HSSWSM']);
const db: any = parseTdb(new Uint8Array(fs.readFileSync(process.argv[2]!))); const T = db.table('TEAM'), S = db.table('STAD');
const srow = new Map<number, number>(); for (let i = 0; i < S.recordCount; i++) srow.set(Number(S.get(i, 'SGID')), i);
const out = ['tgid,team,kind,sgid,stadium,staa,flid,capacity,hs_model,msid']; const n: Record<string, number> = {}, ms: Record<string, number> = {}; const nz: string[] = [], nzOpen: string[] = [];
for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; const sg = Number(T.get(i, 'SGID')); const r = srow.get(sg); const name = String(T.get(i, 'TDNA')); const open = name.startsWith('Open Slot');
  const a = r === undefined ? '?' : String(S.get(r, 'STAA')); const g = HS.has(a); const m = Number(T.get(i, 'MSID')); const k = `${open ? 'open slot' : 'team'}: ${g ? 'HS model' : 'stock model'}`; n[k] = (n[k] ?? 0) + 1;
  const mk = `${open ? 'open slot' : 'team'}: MSID ${m === 0 ? '0' : 'non-zero'}`; ms[mk] = (ms[mk] ?? 0) + 1; if (m !== 0) (open ? nzOpen : nz).push(`${name}=${m}`);
  out.push([T.get(i, 'TGID'), `"${name}"`, open ? 'open' : 'team', sg, `"${r === undefined ? '?' : S.get(r, 'SNAM')}"`, a, r === undefined ? '?' : S.get(r, 'FLID'), r === undefined ? '' : S.get(r, 'SCAP'), g ? 'yes' : 'no', m].join(',')); }
console.log(JSON.stringify(n)); console.log(JSON.stringify(ms)); console.log('teams with MSID != 0:', nz.join('; ')); console.log('open slots with MSID != 0:', nzOpen.join('; '));
if (process.argv[3]) fs.writeFileSync(process.argv[3], out.join('\n') + '\n');
