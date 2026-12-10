// boot-roster.mts <qkl_boot.ast> <roster USR-DATA> <backup dir>: puts the roster save's DB (trimmed to dbSize, as
// install-naia.mts does) into qkl_boot's built-in roster entry 092f677e439a5110, reads it back, and changes nothing else
// (same installer replaceEntry call as install-naia.mts). Refuses a hard-linked boot file. 2026-12-10, NAIA 1.0.0 job.
//   npx tsx ${NAIA_WORK}/tools/boot-roster.mts <boot> <USR-DATA> <backup dir>      (from football-sim-project)
import { readFileSync, statSync } from 'node:fs'; import { inflateSync } from 'node:zlib'; import { createHash } from 'node:crypto';
import { readEntry, replaceEntry } from 'file:///${REPO}/installer/src/bgfa.ts';
import { parseTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
const [boot, save, bk] = process.argv.slice(2); if (!boot || !save || !bk) throw new Error('usage: <qkl_boot.ast> <USR-DATA> <backup dir>');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex'); const HASH = 0x092f677e439a5110n;
if (statSync(boot).nlink > 1) throw new Error(`${boot} is hard-linked: refusing to write`);
const ros = readFileSync(save); const db = ros.subarray(0, parseTdb(new Uint8Array(ros)).header.dbSize);
const cur = readEntry(boot, HASH); let curDb = cur.bytes; if (curDb.length !== db.length) { try { curDb = inflateSync(curDb); } catch { /* stored raw */ } }
console.log(`entry ${HASH.toString(16)}: now ${cur.bytes.length} B stored, DB sha256 ${sha(curDb).slice(0, 16)}; new DB ${db.length} B sha256 ${sha(db).slice(0, 16)}`);
if (sha(curDb) === sha(db)) { console.log('already installed'); process.exit(0); }
const r = replaceEntry(boot, HASH, Buffer.from(db), { replaces: [cur.sha], backupDir: bk, usize: db.length, shrinkInPlace: true, note: 'NAIA built-in roster: team ratings = the game\'s own values' });
console.log('replaceEntry', r.status, r.note ?? '');
let back = readEntry(boot, HASH).bytes; if (back.length !== db.length) back = inflateSync(back); if (sha(back) !== sha(db)) throw new Error('does not read back');
console.log('read back OK; boot', statSync(boot).size, 'B');
