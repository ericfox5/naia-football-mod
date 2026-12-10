// research (read only): plan B inventory - the 126 home rows' original FLIDs (qkl_boot default roster), whether each
// has its own <FLID>_FIELD bigfile in qkl_fe2ig.ast, and its texture size
import { readFileSync } from 'node:fs';
import { parseTdb } from '../../league/lib.ts';
const db = parseTdb(new Uint8Array(readFileSync('C:/Users/YOU/OneDrive/Desktop/ncaa-14-d3-mod/.build/fields/dbs/qkl_boot_092f677e439a5110.db')));
const idx = JSON.parse(readFileSync('C:/Users/YOU/OneDrive/Desktop/ncaa-14-d3-mod/.build/uniforms/index/d3copy.json', 'utf8'));
const field = new Map<string, any>(); for (const r of idx.rows) for (const n of r.names) { const m = /^(\w{6})_FIELD$/.exec(n); if (m) field.set(m[1], r); }
const slots = readFileSync('C:/Users/YOU/OneDrive/Desktop/FCS/Rosters/d3-2026/control/slots.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
const S = db.table('STAD'); const fl = new Map<string, string[]>(); let big = 0, small = 0;
for (const s of slots) { const sg = Number(s[s.length - 3]); for (let i = 0; i < S.recordCount; i++) if (Number(S.get(i, 'SGID')) === sg) { const f = String(S.get(i, 'FLID')); fl.set(f, [...(fl.get(f) ?? []), s[0]!]); } }
const all = [...field.keys()];
console.log(`field bigfiles in qkl_fe2ig: ${all.length}`);
console.log(`126 home rows use ${fl.size} distinct FLIDs; shared: ${[...fl].filter(([, t]) => t.length > 1).map(([f, t]) => `${f}:${t.join('/')}`).join('; ') || 'none'}`);
for (const [f] of fl) { const r = field.get(f); if (!r) console.log('  no bigfile for', f); else if (r.usize > 2e6) big++; else small++; }
console.log(`  their bigfiles: ${big} with a 2048x4096 COL (~3-4 MB), ${small} with 1024x2048 (~0.7 MB)`);
const used = new Set<string>(); for (let i = 0; i < S.recordCount; i++) used.add(String(S.get(i, 'FLID')));
console.log(`field bigfiles no STAD row uses: ${all.filter((x) => !used.has(x)).join(' ')}`);
