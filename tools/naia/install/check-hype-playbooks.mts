// check-hype-playbooks.mts: two stock-slot leaks (found by the D3 job) checked for NAIA. Read only.
//   npx tsx ${NAIA_WORK}/install/check-hype-playbooks.mts [out.tsv]
// 1. run-out hype cards: table THBT in qkl_boot entry b57b5e0ae8e74714, keyed by team id
// 2. Play Now playbook names: TEAM playbook ids of the roster against the pristine 14Forever roster
import fs from 'node:fs'; import { inflateSync } from 'node:zlib';
import { parseTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
import { readEntry } from 'file:///${REPO}/installer/src/bgfa.ts';
const USR = '${GAMES}/NAIA Football 138/NAIA Football 138/PS3_GAME/USRDIR', BASE = '${NAIA_WORK}/Rosters/naia-2026/base/game/PS3_GAME/USRDIR';
const ent = (f: string, h: bigint) => { let b = readEntry(f, h).bytes; if (b[0] === 0x78) b = inflateSync(b); return parseTdb(new Uint8Array(b)) as any; };
const ros: any = parseTdb(new Uint8Array(fs.readFileSync('${NAIA_WORK}/Rosters/naia-2026/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA'))); const T = ros.table('TEAM');
const base = ent(`${BASE}/qkl_boot.ast`, 0x092f677e439a5110n); const BT = base.table('TEAM'); const bi = new Map<number, number>(); for (let i = 0; i < BT.recordCount; i++) bi.set(Number(BT.get(i, 'TGID')), i);
const h = ent(`${USR}/qkl_boot.ast`, 0xb57b5e0ae8e74714n); console.log('tables in b57b5e0ae8e74714:', h.tables.map((t: any) => `${t.name}:${t.recordCount}`).join(' '));
const H = h.table('THBT'); const hf: string[] = H.fields.map((f: any) => f.name); console.log('THBT fields:', hf.join(' '));
const key = 'FESI'; const byTeam = new Map<number, string[]>();   // THTH (the card texts) is a type-14 varchar field our TDB tool cannot read or write
for (let i = 0; i < H.recordCount; i++) { const g = Number(H.get(i, key)); byTeam.set(g, [...(byTeam.get(g) ?? []), 'row ' + i]); }
const pbf = T.fields.map((f: any) => f.name).filter((n: string) => ['TOPB', 'TDPB'].includes(n)); const out = ['team\tkind\tTGID\tstock team\thype rows\thype text\t' + pbf.map((n: string) => `${n} now\t${n} stock`).join('\t')]; let hy = 0, hyOpen = 0, pbSame = 0, teams = 0;
for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; const g = Number(T.get(i, 'TGID')); const name = String(T.get(i, 'TDNA')); const open = name.startsWith('Open Slot'); const b = bi.get(g); const rows = byTeam.get(g) ?? [];
  if (rows.length) open ? hyOpen++ : hy++; if (!open) { teams++; if (b !== undefined && pbf.every((n: string) => T.get(i, n) === BT.get(b, n))) pbSame++; }
  out.push([name, open ? 'open' : 'team', g, b === undefined ? '' : BT.get(b, 'TDNA'), rows.length, rows.join(' || ').slice(0, 200), ...pbf.flatMap((n: string) => [T.get(i, n), b === undefined ? '' : BT.get(b, n)])].join('\t')); }
console.log(`THBT: ${H.recordCount} rows, ${byTeam.size} team ids; NAIA teams with hype rows on their slot: ${hy} of ${teams}; Open Slots: ${hyOpen}`);
console.log(`playbook ids (${pbf.join(', ')}): ${pbSame} of ${teams} NAIA teams still carry the stock slot team's values`);
const d = new Map<string, number>(); for (let i = 0; i < T.recordCount; i++) if (Number(T.get(i, 'TTYP')) === 0 && !String(T.get(i, 'TDNA')).startsWith('Open Slot')) for (const n of pbf) { const k = `${n}=${T.get(i, n)}`; d.set(k, (d.get(k) ?? 0) + 1); }
console.log('values:', [...d].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => `${k}x${v}`).join(' ')); if (process.argv[2]) fs.writeFileSync(process.argv[2], out.join('\n') + '\n');
