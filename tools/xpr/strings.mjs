import { createRequire } from 'node:module'; import fs from 'node:fs';
const C = createRequire(import.meta.url)('./codec.cjs');
const big = C.parseBigfile(new Uint8Array(fs.readFileSync(process.argv[2])));
const e = big.entries[0]; await C.loadEntry(e);
const s = Buffer.from(e.data).toString('latin1');
const tags = new Set(); for (const m of s.matchAll(/[A-Z0-9]{4}(?=[\x00-\xff]{4})/g)) tags.add(m[0]);
console.log(e.name, e.data.length);
for (const m of s.matchAll(/[\x20-\x7e]{6,}/g)) console.log(m.index.toString(16).padStart(5), m[0]);
