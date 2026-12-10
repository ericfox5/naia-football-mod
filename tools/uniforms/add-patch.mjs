// Adds a one-colour conference patch to finished jerseys this generator did not make (the William Paterson port). Each
// jersey bigfile is read, its JERSEYBAKED_COL gets the patch, and a copy with the same name is written to --out (the
// original set is not touched). The box is in that jersey's own texture pixels (measure it: it mirrors the brand mark).
//   node add-patch.mjs <jersey_big.ast> [...] --logo <png> [--mode ink|silhouette] --colour #RRGGBB
//     --box cx,cy,maxW,maxH,bottom --out <dir>
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { C } from './src/stock.mjs'; import { readPng, writePng, hexToRgb, crop } from './src/img.mjs'; import { patchArt, placeAbove } from './src/paint.mjs';
const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const files = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))), out = arg('--out');
const [cx, cy, maxW, maxH, bottom] = arg('--box').split(',').map(Number), colour = hexToRgb(arg('--colour')), art = patchArt(readPng(arg('--logo')), arg('--mode') || 'ink');
fs.mkdirSync(out, { recursive: true });
const mf = path.join(out, 'manifest.json'), manifest = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : {};
for (const f of files) {
  const big = C.parseBigfile(new Uint8Array(fs.readFileSync(f)), f), e = big.entries.find((x) => /JERSEYBAKED_COL$/i.test(x.name));
  await C.loadEntry(e); const t = C.parseTexture(e.data, e.name), img = C.decodeMip(t, 0);
  placeAbove(img, art, { cx, cy, maxW, maxH, bottom }, colour, { rgbOnly: true });
  e.data = C.encodeTexture(t, img.rgba).bytes; e.dirty = true;
  const bytes = await C.buildBigfile(big), name = path.basename(f); fs.writeFileSync(path.join(out, name), bytes); manifest[name] = createHash('sha1').update(bytes).digest('hex');
  const prev = crop(img, [300, 1400, 724, 1720]); for (let o = 3; o < prev.rgba.length; o += 4) prev.rgba[o] = 255; writePng(path.join(out, 'previews', `${name.replace(/_big\.ast$/i, '')}-chest.png`), prev);
  console.log(`${name}: patch at ${cx},${cy} (max ${maxW}x${maxH}, bottom ${bottom}) in ${arg('--colour')}`);
}
fs.writeFileSync(mf, JSON.stringify(manifest, null, 1));
