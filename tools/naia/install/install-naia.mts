// install-naia.mts: league install into the NAIA Football 138 TEST copy, modelled on d3-138-engine\d3-230\install-230.mts.
// Writes only inside ${GAMES}\NAIA Football 138 (disc folder + staged update folder). RPCS3's folders are
// not touched (activate-naia.sh does that later). Run from football-sim-project:
//   npx tsx ${NAIA_WORK}/install/install-naia.mts
// - disc + staged update PARAM.SFO -> NAIA00026 / "NAIA Football"
// - qkl_boot default roster entry 092f677e439a5110 <- the roster save's DB (trimmed to dbSize)
// - qkl_misc template 90790d429152c000 <- league-138\template-naia-138-coach600.bin (coach tables at 600 rows)
// - qkl_boot bundle 4660d3046479f490 GAMEMODE copy <- the same template, written compact (no dead bytes: the game
//   keeps that whole bigfile in its DB pool)
// - qkl_misc schedule DB 0a8fec9ef535d9ac <- league-138\sched-db-naia.bin
// - staged saves: <root>\savedata\NAIA00026-ROSTER-NAIAFB138 (roster) for activate-naia.sh
// Refuses to write a hard-linked file. Backups of every replaced entry: ${NAIA_WORK}\install\backup\<time>.
import { readFileSync, writeFileSync, statSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { inflateSync, deflateSync } from 'node:zlib'; import { createHash } from 'node:crypto';
import { readEntry, replaceEntry, readBigfile, putStreamCompact, compactBigfile, bigfileDeadBytes, writeBigfile, parseToc } from 'file:///${REPO}/installer/src/bgfa.ts';
import { parseTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
import { retitle } from 'file:///${REPO}/installer/src/sfo.ts';
const ROOT = '${GAMES}/NAIA Football 138', DISC = `${ROOT}/NAIA Football 138`, USR = `${DISC}/PS3_GAME/USRDIR`, UPD = `${ROOT}/update-NAIA00026`;
const LG = '${NAIA_WORK}/league-138', ROS = '${NAIA_WORK}/Rosters/naia-2026/out/BLUS31159-ROSTER-NAIAFB138';
const BK = `${NAIA_WORK}/install/backup/${new Date().toISOString().replace(/[:.]/g, '-')}`;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const own = (f: string) => { if (statSync(f).nlink > 1) throw new Error(`${f} is hard-linked: refusing to write`); };
for (const f of [`${DISC}/PS3_GAME/PARAM.SFO`, `${UPD}/PARAM.SFO`]) { own(f); writeFileSync(f, retitle(readFileSync(f), 'NAIA00026', 'NAIA Football')); console.log('retitled', f); }
const rosFile = readFileSync(`${ROS}/USR-DATA`); const db = rosFile.subarray(0, parseTdb(new Uint8Array(rosFile)).header.dbSize);   // the boot entry holds the DB without the save padding
const tpl = readFileSync(`${LG}/template-naia-138-coach600.bin`); const sched = readFileSync(`${LG}/sched-db-naia.bin`);
for (const [ast, hash, bytes, what] of [['qkl_boot.ast', 0x092f677e439a5110n, db, 'default roster'], ['qkl_misc.ast', 0x90790d429152c000n, tpl, 'dynasty template'], ['qkl_misc.ast', 0x0a8fec9ef535d9acn, sched, 'schedule DB']] as const) {
  const f = `${USR}/${ast}`; own(f); const cur = readEntry(f, hash);
  if (cur.bytes.length === bytes.length && sha(cur.bytes) === sha(bytes)) { console.log(ast, what, 'already installed'); continue; }
  const r = replaceEntry(f, hash, Buffer.from(bytes), { replaces: [cur.sha], backupDir: BK, usize: bytes.length, shrinkInPlace: true, note: `NAIA ${what}` });
  console.log(ast, hash.toString(16), what, r.status, r.note ?? '');
  let back = readEntry(f, hash).bytes; if (back.length !== bytes.length) back = inflateSync(back); if (sha(back) !== sha(bytes)) throw new Error(`${what} does not read back`);
}
{ const f = `${USR}/qkl_boot.ast`; const BUNDLE = 0x4660d3046479f490n, TPL = 0x90790d429152c000n;
  const { bytes: big, toc } = readBigfile(f, BUNDLE); const r = toc.entries.find((e: any) => e.hash === TPL); if (!r) throw new Error('no GAMEMODE slot');
  const cur = inflateSync(big.subarray(r.off, r.off + r.csize)); const dead = bigfileDeadBytes(big);
  if (sha(cur) === sha(tpl) && dead < 64) console.log('GAMEMODE already the NAIA template, no dead bytes');
  else { const out = sha(cur) === sha(tpl) ? compactBigfile(Buffer.from(big)) : putStreamCompact(Buffer.from(big), toc, r, deflateSync(tpl, { level: 9 }), tpl.length);
    const back = parseToc(out).entries.find((e: any) => e.hash === TPL)!; if (sha(inflateSync(out.subarray(back.off, back.off + back.csize))) !== sha(tpl)) throw new Error('GAMEMODE does not read back');
    console.log('GAMEMODE', cur.length, '->', tpl.length, `bigfile ${big.length} -> ${out.length} bytes (${dead} dead bytes dropped)`, writeBigfile(f, BUNDLE, out, { backupDir: BK, note: 'NAIA GAMEMODE' })); } }
const sd = `${ROOT}/savedata/NAIA00026-ROSTER-NAIAFB138`; mkdirSync(sd, { recursive: true });
for (const n of ['USR-DATA', 'PARAM.SFO', 'ICON0.PNG', 'HED-DATA']) if (existsSync(`${ROS}/${n}`)) copyFileSync(`${ROS}/${n}`, `${sd}/${n}`);
console.log('roster save staged ->', sd, statSync(`${sd}/USR-DATA`).size, 'sha256', sha(readFileSync(`${sd}/USR-DATA`)).slice(0, 16));
console.log('roster TEAM rows', (parseTdb(new Uint8Array(rosFile)) as any).table('TEAM').recordCount);
