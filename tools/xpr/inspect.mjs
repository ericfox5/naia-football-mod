// Dump entries of BGFA bigfiles (Xbox or PS3): node inspect.mjs <file>...
import { createRequire } from 'node:module';
import fs from 'node:fs';
const C = createRequire(import.meta.url)('./codec.cjs');
for (const f of process.argv.slice(2)) {
  const u8 = new Uint8Array(fs.readFileSync(f));
  const big = C.parseBigfile(u8, f);
  console.log(`== ${f}\n   ${big.entries.length} entries, prefix ${big.prefix.map((x) => x.toString(16)).join(',')} widths ${JSON.stringify(big.widths)}`);
  for (const e of big.entries) {
    await C.loadEntry(e);
    const d = e.data;
    console.log(`   ${e.flags.toString(16).padStart(4, '0')} ${e.name} hashok=${C.fnv1a64(e.name) === e.hash} c=${e.csize} u=${d.length} zlib=${C.isZlib(e.raw)}`);
    console.log('      ' + Buffer.from(d.subarray(0, 64)).toString('hex').replace(/(.{8})/g, '$1 '));
    if (d[0] === 0x70 && d[1] === 0x33) console.log('      ' + Buffer.from(d.subarray(64, 128)).toString('hex').replace(/(.{8})/g, '$1 '));
  }
}
