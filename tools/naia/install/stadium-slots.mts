// stadium-slots.mts: each NAIA team row against the pristine 14Forever default roster (qkl_boot entry 092f677e439a5110
// of Rosters\naia-2026\base\game): which stock school owned the slot, its stock stadium id/model and mascot id, and
// what the NAIA roster carries now. Read only.   npx tsx ${NAIA_WORK}/install/stadium-slots.mts [out.csv]
import fs from 'node:fs'; import { parseTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
import { readEntry } from 'file:///${REPO}/installer/src/bgfa.ts'; import { inflateSync } from 'node:zlib';
const HS = /^HS(TRAD|NEMD|NESM|MWMD|MWSM|NWMD|NWSM|MODX|SEMD|STAD|SWSM)$/;
let b = readEntry('${NAIA_WORK}/Rosters/naia-2026/base/game/PS3_GAME/USRDIR/qkl_boot.ast', 0x092f677e439a5110n).bytes; if (b[0] === 0x78) b = inflateSync(b);
const base: any = parseTdb(new Uint8Array(b)); const now: any = parseTdb(new Uint8Array(fs.readFileSync('${NAIA_WORK}/Rosters/naia-2026/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA')));
const idx = (t: any, f: string) => { const m = new Map<number, number>(); for (let i = 0; i < t.recordCount; i++) m.set(Number(t.get(i, f)), i); return m; };
const BT = base.table('TEAM'), BS = base.table('STAD'), T = now.table('TEAM'), S = now.table('STAD'); const bt = idx(BT, 'TGID'), bs = idx(BS, 'SGID'), s = idx(S, 'SGID');
const out = ['tgid,team,kind,stock_team,stock_sgid,stock_stadium,stock_staa,stock_msid,sgid,stadium,staa,flid,msid,sgid_kept,msid_kept']; const c: Record<string, number> = {}; const add = (k: string) => { c[k] = (c[k] ?? 0) + 1; };
const live: string[] = [];
for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; const g = Number(T.get(i, 'TGID')); const name = String(T.get(i, 'TDNA')); const kind = name.startsWith('Open Slot') ? 'open' : 'team';
  const bi = bt.get(g); const sg = Number(T.get(i, 'SGID')), r = s.get(sg)!; const m = Number(T.get(i, 'MSID'));
  const bsg = bi === undefined ? -1 : Number(BT.get(bi, 'SGID')), bm = bi === undefined ? -1 : Number(BT.get(bi, 'MSID')); const br = bs.get(bsg);
  add(`${kind}: SGID ${sg === bsg ? 'the slot\'s stock id' : 'another id'}`); add(`${kind}: MSID ${m === bm ? 'the slot\'s stock value' : 'changed'}${m === 0 ? ' (0)' : ''}`); add(`${kind}: STAA ${HS.test(String(S.get(r, 'STAA'))) ? 'HS model' : 'stock model'}`);
  out.push([g, `"${name}"`, kind, `"${bi === undefined ? '' : BT.get(bi, 'TDNA')}"`, bsg, `"${br === undefined ? '' : BS.get(br, 'SNAM')}"`, br === undefined ? '' : BS.get(br, 'STAA'), bm, sg, `"${S.get(r, 'SNAM')}"`, S.get(r, 'STAA'), S.get(r, 'FLID'), m, sg === bsg ? 'yes' : 'no', m === bm ? 'yes' : 'no'].join(',')); }
console.log(Object.entries(c).sort().map(([k, v]) => `${k}: ${v}`).join('\n')); if (process.argv[2]) fs.writeFileSync(process.argv[2], out.join('\n') + '\n');
