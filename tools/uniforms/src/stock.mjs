// Loading stock bigfiles extracted by extract-stock.mjs, and small colour helpers shared by template and generator.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { BUILD } from './paths.mjs';
export const C = createRequire(import.meta.url)('./codec.cjs');
export const STOCK = path.join(BUILD, 'stock');
export function loadStock(scene) {
  const f = path.join(STOCK, `${scene}_big.ast`);
  if (!fs.existsSync(f)) throw new Error(`${f} missing: run node extract-stock.mjs first`);
  return C.parseBigfile(new Uint8Array(fs.readFileSync(f)), scene);
}
export const entry = (big, suffix) => { const e = big.entries.find((x) => x.name.toUpperCase().endsWith(suffix.toUpperCase())); if (!e) throw new Error(`${big.label}: no entry ending ${suffix}`); return e; };
export async function texture(big, suffix) { const e = entry(big, suffix); const t = C.parseTexture(await C.loadEntry(e), e.name); return { e, t, img: C.decodeMip(t, 0) }; }
export const lumOf = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
// Mean colour of pixels (optionally masked) within `radius` of a seed colour, iterated twice.
export function keyColour(img, seed, { radius = 40, mask = null } = {}) {
  let k = seed;
  for (let it = 0; it < 3; it++) {
    const acc = [0, 0, 0]; let n = 0;
    for (let i = 0, o = 0; o < img.rgba.length; i++, o += 4) {
      if (mask && !mask[i]) continue; const d = Math.hypot(img.rgba[o] - k[0], img.rgba[o + 1] - k[1], img.rgba[o + 2] - k[2]); if (d > radius) continue;
      acc[0] += img.rgba[o]; acc[1] += img.rgba[o + 1]; acc[2] += img.rgba[o + 2]; n++;
    }
    if (!n) return k; k = acc.map((v) => v / n);
  }
  return k;
}
export const pixel = (img, x, y) => { const o = (y * img.width + x) * 4; return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2], img.rgba[o + 3]]; };
// Two-means on the colours of masked pixels; returns keys sorted by luminance (lightest first) and counts.
export function twoMeans(img, mask) {
  const px = []; for (let i = 0; i < mask.length; i++) if (mask[i]) { const o = i * 4; px.push([img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]]); }
  if (!px.length) return null;
  let a = px.reduce((m, p) => (lumOf(...p) > lumOf(...m) ? p : m)), b = px.reduce((m, p) => (lumOf(...p) < lumOf(...m) ? p : m));
  let na = 0, nb = 0;
  for (let it = 0; it < 12; it++) {
    const sa = [0, 0, 0], sb = [0, 0, 0]; na = nb = 0;
    for (const p of px) { const da = Math.hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]), db = Math.hypot(p[0] - b[0], p[1] - b[1], p[2] - b[2]); if (da <= db) { na++; for (let j = 0; j < 3; j++) sa[j] += p[j]; } else { nb++; for (let j = 0; j < 3; j++) sb[j] += p[j]; } }
    if (na) a = sa.map((v) => v / na); if (nb) b = sb.map((v) => v / nb);
  }
  return lumOf(...a) >= lumOf(...b) ? { light: a, dark: b, nLight: na, nDark: nb } : { light: b, dark: a, nLight: nb, nDark: na };
}
