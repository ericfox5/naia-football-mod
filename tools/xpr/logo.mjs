// Export one entry of the Xbox menu-logo bigfile (BGFA 1.05 with 1-byte flags and index hashes) as PNG + XPR + DDS.
// usage: node logo.mjs <File00122.AST> <entryIndex> <outDir> <baseName>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as X from './xpr.mjs';
const [file, idxArg, outDir, base] = process.argv.slice(2);
const u8 = fs.readFileSync(file);
const tocOff = u8.readUInt32LE(16), pw = u8.readUInt32LE(40), n = u8.readUInt32LE(12);
const rec = 1 + 8 + 4 + 4 + 4, p = tocOff + pw * 4 + Number(idxArg) * rec;
const id = u8.readUInt32LE(p + 1), off = u8.readUInt32LE(p + 9), csize = u8.readUInt32LE(p + 13), delta = u8.readUInt32LE(p + 17);
let d = u8.subarray(off, off + csize); if (d[0] === 0x78) d = zlib.inflateSync(d);
console.log(`${n} entries; #${idxArg}: id ${id}, off ${off}, csize ${csize}, usize ${d.length} (expected ${csize + delta}), magic ${d.subarray(0, 4).toString('latin1')}`);
fs.mkdirSync(outDir, { recursive: true });
const xpr = X.parseXPR2(new Uint8Array(d), base); const tex = xpr.resources[0];
console.log(X.describe(tex));
const lv = X.decodeLevel(xpr, tex, 0);
fs.writeFileSync(path.join(outDir, `${base}.png`), X.encodePNG(lv.rgba, lv.width, lv.height));
fs.writeFileSync(path.join(outDir, `${base}.dds`), X.encodeDDS(lv.blocks, lv.width, lv.height, tex.format.fourcc));
fs.writeFileSync(path.join(outDir, `${base}.xpr`), d);
