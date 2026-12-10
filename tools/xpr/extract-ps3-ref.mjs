// Read-only: pull named entries out of a PS3 qkl_fe2ig.ast by FNV-1a 64 name hash, to use as format references.
// usage: node extract-ps3-ref.mjs <qkl_fe2ig.ast> <outDir> NAME...
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const C = createRequire(import.meta.url)('./codec.cjs');
const [arc, outDir, ...names] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const fd = fs.openSync(arc, 'r');
const head = Buffer.alloc(64); fs.readSync(fd, head, 0, 64, 0);
const tocOff = head.readUInt32LE(16), tocSize = head.readUInt32LE(24), pw = head.readUInt32LE(40), nw = head.readUInt32LE(44);
const w8 = head.readUInt32LE(32), w9 = head.readUInt32LE(36);
const offW = w8 >>> 24, hashW = (w8 >>> 16) & 255, csW = (w9 >>> 8) & 255, usW = w9 & 255;
const toc = Buffer.alloc(tocSize); fs.readSync(fd, toc, 0, tocSize, tocOff);
const rec = 2 + hashW + offW + csW + usW + nw;
const rd = (p, n) => { let v = 0n; for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(toc[p + i]); return v; };
const map = new Map();
let idx = 0;
for (let p = pw * 4; p + rec <= tocSize; p += rec, idx++) {
  map.set(rd(p + 2, hashW), { idx, flags: toc.readUInt16LE(p), off: Number(rd(p + 2 + hashW, offW)), csize: Number(rd(p + 2 + hashW + offW, csW)), delta: Number(rd(p + 2 + hashW + offW + csW, usW)) });
}
console.log(`${idx} entries, prefix words ${pw}, widths off${offW} hash${hashW} cs${csW} us${usW}`);
for (const n of names) {
  const e = map.get(C.fnv1a64(n.toUpperCase()));
  if (!e) { console.log(`${n}: not found`); continue; }
  let buf = Buffer.alloc(e.csize); fs.readSync(fd, buf, 0, e.csize, e.off);
  if (C.isZlib(buf)) buf = zlib.inflateSync(buf);
  const ext = buf.subarray(0, 4).toString('latin1') === 'BGFA' ? '.ast' : (buf[0] === 0x3c ? '.xml' : '.bin');
  fs.writeFileSync(path.join(outDir, `ps3-${String(e.idx).padStart(5, '0')}-${n}${ext}`), buf);
  console.log(`${n}: #${e.idx} flags ${e.flags.toString(16)} off ${e.off} csize ${e.csize} -> ${buf.length} B`);
}
