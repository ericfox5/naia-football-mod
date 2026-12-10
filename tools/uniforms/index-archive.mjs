// node index-archive.mjs <qkl_fe2ig.ast> <out.json>: list every nested bigfile in an archive (read only).
import fs from 'node:fs'; import path from 'node:path';
import { openArchive, indexArchive } from './src/archive.mjs';
const [file, out] = process.argv.slice(2);
if (!file || !out) { console.error('usage: node index-archive.mjs <archive> <out.json>'); process.exit(1); }
const arc = openArchive(file); const t = Date.now();
const rows = indexArchive(arc, (i, n) => process.stderr.write(`\r${i}/${n}`));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ archive: file, size: fs.statSync(file).size, entries: arc.entries.length, rows }, null, 0));
console.error(`\n${rows.length} nested bigfiles of ${arc.entries.length} entries in ${((Date.now() - t) / 1000).toFixed(1)} s -> ${out}`);
