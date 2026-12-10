// Decode every p3R texture of PS3 bigfiles to PNG (top level). usage: node p3r2png.mjs <outDir> <bigfile>...
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { encodePNG } from './xpr.mjs';
const C = createRequire(import.meta.url)('./codec.cjs');
const [outDir, ...files] = process.argv.slice(2); fs.mkdirSync(outDir, { recursive: true });
for (const f of files) {
  const big = C.parseBigfile(new Uint8Array(fs.readFileSync(f)), f);
  for (const e of big.entries) {
    await C.loadEntry(e); if (C.ascii(e.data, 0, 3) !== 'p3R') continue;
    const t = C.parseTexture(e.data, e.name), m = C.decodeMip(t, 0);
    fs.writeFileSync(path.join(outDir, `${e.name}.png`), encodePNG(m.rgba, m.width, m.height));
    console.log(`${e.name}: ${t.fourcc} ${t.width}x${t.height} mips ${t.mips}`);
  }
}
