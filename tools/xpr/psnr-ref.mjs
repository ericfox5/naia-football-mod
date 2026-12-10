// Decode every mip of matching Xbox and PS3 textures and report PSNR per level (validates untiling, mip layout and tail).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import * as X from './xpr.mjs';
const C = createRequire(import.meta.url)('./codec.cjs');
const a = process.argv.slice(2);
for (let i = 0; i < a.length; i += 2) {
  const xb = C.parseBigfile(new Uint8Array(fs.readFileSync(a[i])), a[i]), ps = C.parseBigfile(new Uint8Array(fs.readFileSync(a[i + 1])), a[i + 1]);
  for (const xe of xb.entries) {
    const pe = ps.entries.find((e) => e.name === xe.name); await C.loadEntry(xe); await C.loadEntry(pe);
    if (C.ascii(xe.data, 0, 4) !== 'XPR2') continue;
    const xpr = X.parseXPR2(xe.data, xe.name), tex = xpr.resources[0], t = C.parseTexture(pe.data, pe.name);
    if (tex.width !== t.width || tex.height !== t.height) continue;
    const res = [];
    for (let m = 0; m < Math.min(tex.mips, t.mips); m++) {
      const x = X.decodeLevel(xpr, tex, m), p = C.decodeMip(t, m);
      const se = [0, 0, 0, 0]; for (let k = 0; k < x.rgba.length; k++) se[k & 3] += (x.rgba[k] - p.rgba[k]) ** 2;
      const n = x.rgba.length / 4; res.push(`${m}:` + se.map((s) => (s === 0 ? 'inf' : (10 * Math.log10(65025 / (s / n))).toFixed(0))).join('/'));
    }
    console.log(`${xe.name} PSNR dB r/g/b/a per level: ${res.join('  ')}`);
  }
}
