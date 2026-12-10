// Convert every XPR2 texture in Xbox bigfiles (or loose .xpr files) to PNG + DDS.
// usage: node xpr2png.mjs <outDir> <file.ast|file.xpr>[#entryIndex] ...   (--mips also writes each mip level as PNG)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import * as X from './xpr.mjs';
const C = createRequire(import.meta.url)('./codec.cjs');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const wantMips = process.argv.includes('--mips');
const outDir = args.shift(); fs.mkdirSync(outDir, { recursive: true });
for (const arg of args) {
  const [file, pick] = arg.split('#');
  const u8 = new Uint8Array(fs.readFileSync(file));
  const items = [];
  if (C.ascii(u8, 0, 4) === 'XPR2') items.push({ name: path.basename(file).replace(/\.[^.]+$/, ''), data: u8 });
  else {
    const big = C.parseBigfile(u8, file);
    for (let i = 0; i < big.entries.length; i++) {
      if (pick !== undefined && Number(pick) !== i) continue;
      const e = big.entries[i]; await C.loadEntry(e);
      if (C.ascii(e.data, 0, 4) === 'XPR2') items.push({ name: e.name || `${path.basename(file).replace(/\.[^.]+$/, '')}-entry${i}`, data: e.data });
    }
  }
  for (const it of items) {
    const xpr = X.parseXPR2(it.data, it.name);
    for (const tex of xpr.resources.filter((r) => r.type === 'TX2D')) {
      const lv = X.decodeLevel(xpr, tex, 0);
      fs.writeFileSync(path.join(outDir, `${it.name}.png`), X.encodePNG(lv.rgba, lv.width, lv.height));
      fs.writeFileSync(path.join(outDir, `${it.name}.dds`), X.encodeDDS(lv.blocks, lv.width, lv.height, tex.format.fourcc));
      console.log(`${it.name}: ${X.describe(tex)} (resource "${tex.name}")`);
      if (wantMips) for (let m = 1; m < tex.mips; m++) {
        const l = X.decodeLevel(xpr, tex, m);
        fs.writeFileSync(path.join(outDir, `${it.name}.mip${m}.png`), X.encodePNG(l.rgba, l.width, l.height));
      }
    }
  }
}
