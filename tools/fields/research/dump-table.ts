// research (read only): dump tables of a DB file. usage: dump-table.ts <db file> <TABLE> [<TABLE> ...] | --list
import { readFileSync } from 'node:fs'; import { parseTdb } from '../../league/lib.ts';
const [f, ...ts] = process.argv.slice(2); const db = parseTdb(new Uint8Array(readFileSync(f!)));
if (ts[0] === '--list') console.log(db.tables.map((t) => `${t.name}${t.recordCount}`).join(' '));
else for (const t of ts) { const T = db.table(t); console.log(`== ${t} (${T.recordCount}/${T.header.maxRecords})`); for (let i = 0; i < T.recordCount; i++) console.log(JSON.stringify(T.row(i))); }
