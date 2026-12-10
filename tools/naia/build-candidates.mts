// build-candidates.mts: the award popup and award wording into the CANDIDATE archives in ${NAIA_WORK}\candidates\usrdir
// (copies; the frozen test copy is never written). Same-size entries, written in place, read back.
//   qkl_boot.ast      = test copy's + larger-script credits (fallback-boot-credits) + standard data (award wording)
//   qkl_fe2ig.ast     = the compacted copy (fallback-fe2ig) + standard data (award wording)
//   qkl_interface.ast = test copy's + award popup bigfile 0d5a69c5ff57dc51 (title + white cup + name)
//   npx tsx ${NAIA_WORK}/tools/build-candidates.mts
import fs from 'node:fs'; import { createHash } from 'node:crypto'; import { readEntry, replaceEntry } from 'file:///${REPO}/installer/src/bgfa.ts';
const C = '${NAIA_WORK}/candidates', A = `${C}/award-popup`, U = `${C}/usrdir`, BK = `${C}/backup-entries`; const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
for (const [ast, hash, file, what] of [['qkl_boot.ast', 0xb57b5e0ae8e74714n, `${A}/standard-data-boot.db`, 'standard data'], ['qkl_fe2ig.ast', 0xb57b5e0ae8e74714n, `${A}/standard-data-fe2ig.db`, 'standard data'], ['qkl_interface.ast', 0x0d5a69c5ff57dc51n, `${A}/popup-bigfile-0d5a69c5ff57dc51.bin`, 'award popup']] as const) {
  const f = `${U}/${ast}`; if (fs.statSync(f).nlink > 1) throw new Error(f + ' is hard-linked'); const bytes = fs.readFileSync(file); const cur = readEntry(f, hash); const size0 = fs.statSync(f).size;
  if (cur.bytes.length !== bytes.length) throw new Error(`${ast} ${what}: stored ${cur.bytes.length} B, new ${bytes.length} B (must be the same size)`);
  if (sha(cur.bytes) === sha(bytes)) { console.log(ast, what, 'already installed'); continue; }
  const r = replaceEntry(f, hash, bytes, { replaces: [cur.sha], backupDir: BK, usize: bytes.length, shrinkInPlace: true, note: `NAIA ${what}` }); const back = readEntry(f, hash);
  if (sha(back.bytes) !== sha(bytes) || fs.statSync(f).size !== size0) throw new Error(`${ast} ${what}: did not read back, or the archive changed size`); console.log(ast, what, r.status, r.note ?? '', 'archive size unchanged', size0); }
