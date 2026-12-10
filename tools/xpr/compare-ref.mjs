// Compare Xbox bigfiles with their PS3 counterparts entry by entry: scenes byte for byte, kerning text,
// and every texture mip level (untiled Xbox blocks vs p3R blocks). usage: node compare-ref.mjs <xbox.ast> <ps3.ast> ...pairs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import * as X from './xpr.mjs';
const C = createRequire(import.meta.url)('./codec.cjs');
const a = process.argv.slice(2);
for (let i = 0; i < a.length; i += 2) {
  const xb = C.parseBigfile(new Uint8Array(fs.readFileSync(a[i])), a[i]), ps = C.parseBigfile(new Uint8Array(fs.readFileSync(a[i + 1])), a[i + 1]);
  console.log(`== ${a[i].split(/[\/]/).pop()}  vs  ${a[i + 1].split(/[\/]/).pop()}`);
  for (const xe of xb.entries) {
    const pe = ps.entries.find((e) => e.name === xe.name);
    if (!pe) { console.log(`   ${xe.name}: no PS3 entry`); continue; }
    await C.loadEntry(xe); await C.loadEntry(pe);
    const flags = `flags xbox ${xe.flags.toString(16)} ps3 ${pe.flags.toString(16)}`;
    if (C.ascii(xe.data, 0, 4) !== 'XPR2') {
      let diff = 0; const n = Math.min(xe.data.length, pe.data.length); let first = -1;
      for (let k = 0; k < n; k++) if (xe.data[k] !== pe.data[k]) { diff++; if (first < 0) first = k; }
      console.log(`   ${xe.name}: ${xe.data.length} vs ${pe.data.length} B, ${diff} differing bytes${first >= 0 ? ` (first at 0x${first.toString(16)})` : ''}; ${flags}`);
      continue;
    }
    const xpr = X.parseXPR2(xe.data, xe.name), tex = xpr.resources[0], t = C.parseTexture(pe.data, pe.name);
    const res = [];
    if (tex.format.name !== t.fourcc || tex.width !== t.width || tex.height !== t.height) { console.log(`   ${xe.name}: xbox ${X.describe(tex)} vs ps3 ${t.fourcc} ${t.width}x${t.height} mips ${t.mips}; ${flags}`); continue; }
    for (let m = 0; m < Math.min(tex.mips, t.mips); m++) {
      const lv = X.levelBlocks(xpr, tex, m); const o = C.mipOffset(t, m); const pb = t.data.subarray(o, o + lv.blocks.length);
      let same = 0; const bs = tex.format.blockBytes, nb = lv.blocks.length / bs;
      for (let b = 0; b < nb; b++) { let eq = true; for (let k = 0; k < bs; k++) if (lv.blocks[b * bs + k] !== pb[b * bs + k]) { eq = false; break; } if (eq) same++; }
      res.push(`${m}:${same === nb ? 'same' : `${(100 * same / nb).toFixed(1)}%`}`);
    }
    console.log(`   ${xe.name}: ${t.fourcc} ${t.width}x${t.height} xbox mips ${tex.mips} ps3 mips ${t.mips} trailer ${t.trailer.length}; identical blocks per level ${res.join(' ')}; ${flags}`);
  }
}
