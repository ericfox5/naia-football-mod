// Copy the 14Forever number-sheet donors out of an engine archive into .build/<division>/uniforms/stock.
// The bigfiles are repacked (4-byte TOC), so extract-stock.mjs will not take them. Read only.
//   node extract-ref-numbers.mjs --archive <qkl_fe2ig.ast> --stock <stock dir>
import fs from 'node:fs'; import path from 'node:path';
import { openArchive } from './src/archive.mjs';
import { NUMBER_STYLES } from './src/donors.mjs';

const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const archive = arg('--archive'), stock = arg('--stock');
if (!archive || !stock) throw new Error('need --archive <qkl_fe2ig.ast> --stock <dir>');
fs.mkdirSync(stock, { recursive: true });
const arc = openArchive(archive);
let n = 0;
for (const [style, def] of Object.entries(NUMBER_STYLES)) {
  if (!def.from.startsWith('REF14F_')) continue;
  const scene = def.from.slice('REF14F_'.length);
  const e = arc.find(`${scene}_BIG`);
  if (!e) throw new Error(`${scene}_BIG is not in ${archive}`);
  const bytes = arc.bytes(e);
  const out = path.join(stock, `${def.from}_big.ast`);
  fs.writeFileSync(out, bytes);
  n++;
  console.log(`${style}: ${scene} -> ${out} (${bytes.length} bytes)`);
}
arc.close();
console.log(`${n} reference bigfiles in ${stock}`);
