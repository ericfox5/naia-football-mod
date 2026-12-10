// Painting on the template: fabric shading, coverage layers, mark stamping, text in a stock name font, number sheets.
import { blank, clone, resize, alphaBox, flipX, edt, lum, dist, boxBlur } from './img.mjs';

// Shaded fabric: colour x (1 + (S-1) k) with a little extra darkening detail on dark colours, so seams and mesh read on
// navy and black as well as on white (the Madden generator's "base x shade + detail" idea).
export function shadeColour(c, S) {
  // near-black is lifted to a stock black's level (D1AAWX 2007 black body is 33,32,33) so folds and mesh still show
  let L = lum(c); if (L < 0.1) { const k = 1 - L / 0.1; c = c.map((v) => v + Math.max(0, 30 - v) * k); L = lum(c); }
  const k = 1 - 0.45 * L, d = (S - 1) * 40 * (1 - L) ** 2, f = 1 + (S - 1) * k;
  return [c[0] * f + d, c[1] * f + d, c[2] * f + d];
}
// A colour canvas (Float32 RGB) the generator composites into before shading.
export function canvas(w, h, colour) { const c = new Float32Array(w * h * 3); for (let i = 0; i < w * h; i++) c.set(colour, i * 3); return c; }
export function layer(cv, cov, colour, gate = null) {
  for (let i = 0; i < cov.length; i++) { let a = cov[i]; if (gate) a *= gate[i]; if (a <= 0) continue; if (a > 1) a = 1; const p = i * 3; for (let j = 0; j < 3; j++) cv[p + j] = cv[p + j] * (1 - a) + colour[j] * a; }
}
// Soft coverage from a 0/255 mask image (1 px box blur: anti-aliased edges).
export function coverage(maskImg, soften = 1) { const m = new Float32Array(maskImg.width * maskImg.height); for (let i = 0; i < m.length; i++) m[i] = maskImg.rgba[i * 4] / 255; return soften ? boxBlur(m, maskImg.width, maskImg.height, soften, 1) : m; }
export const shadeMap = (img) => { const s = new Float32Array(img.width * img.height); for (let i = 0; i < s.length; i++) s[i] = img.rgba[i * 4] / 128; return s; };

// Fit art (by its opaque box) inside maxW x maxH centred on cx, cy; flat `colour` replaces its colours when given.
// Returns the stamped coverage (for alpha work). opts.rgbOnly keeps the destination alpha.
export function placeArt(dst, art, { cx, cy, maxW, maxH }, colour = null, opts = {}) {
  const [x0, y0, x1, y1] = alphaBox(art), s = Math.min(maxW / (x1 - x0), maxH / (y1 - y0)), w = Math.max(1, Math.round((x1 - x0) * s)), h = Math.max(1, Math.round((y1 - y0) * s));
  const cut = blank(x1 - x0, y1 - y0); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const s0 = (y * art.width + x) * 4, d = ((y - y0) * cut.width + x - x0) * 4; for (let j = 0; j < 4; j++) cut.rgba[d + j] = art.rgba[s0 + j]; }
  const r = resize(cut, w, h), ox = Math.round(cx - w / 2), oy = Math.round(cy - h / 2), cov = new Float32Array(dst.width * dst.height);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const tx = ox + x, ty = oy + y; if (tx < 0 || ty < 0 || tx >= dst.width || ty >= dst.height) continue;
    const s0 = (y * w + x) * 4, a = r.rgba[s0 + 3] / 255; if (a <= 0) continue; const d = (ty * dst.width + tx) * 4, c = colour || [r.rgba[s0], r.rgba[s0 + 1], r.rgba[s0 + 2]];
    for (let j = 0; j < 3; j++) dst.rgba[d + j] = c[j] * a + dst.rgba[d + j] * (1 - a);
    if (!opts.rgbOnly) dst.rgba[d + 3] = Math.max(dst.rgba[d + 3], a * 255);
    cov[ty * dst.width + tx] = a;
  }
  return cov;
}
// Add a solid outline of `px` pixels in `colour` around art (for logos and lettermarks on busy grounds).
export function outlined(art, colour, px) {
  const pad = px + 2, w = art.width + 2 * pad, h = art.height + 2 * pad, seed = new Uint8Array(w * h);
  for (let y = 0; y < art.height; y++) for (let x = 0; x < art.width; x++) if (art.rgba[(y * art.width + x) * 4 + 3] > 128) seed[(y + pad) * w + x + pad] = 1;
  const d = edt(seed, w, h), out = blank(w, h);
  for (let i = 0; i < w * h; i++) { const a = Math.max(0, Math.min(1, px + 0.5 - d[i])); out.rgba.set([...colour, Math.round(a * 255)], i * 4); }
  for (let y = 0; y < art.height; y++) for (let x = 0; x < art.width; x++) { const s = (y * art.width + x) * 4, o = ((y + pad) * w + x + pad) * 4, a = art.rgba[s + 3] / 255; for (let j = 0; j < 3; j++) out.rgba[o + j] = art.rgba[s + j] * a + out.rgba[o + j] * (1 - a); out.rgba[o + 3] = Math.max(out.rgba[o + 3], art.rgba[s + 3]); }
  return out;
}
export const mirrored = flipX;
// A logo reduced to one colour for a stitched patch: `ink` keeps the dark / saturated parts (white and very light parts
// are knocked out, so a badge's letters stay readable), `silhouette` keeps the whole opaque shape. White + alpha.
export function patchArt(logo, mode = 'ink') {
  const out = blank(logo.width, logo.height);
  for (let o = 0; o < out.rgba.length; o += 4) {
    const a = logo.rgba[o + 3] / 255, r = logo.rgba[o], g = logo.rgba[o + 1], b = logo.rgba[o + 2];
    const L = lum([r, g, b]), sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    // light: the light parts are the patch (marks whose letters are bright on a dark badge, e.g. Gulf South)
    const ink = mode === 'silhouette' ? 1 : mode === 'light' ? Math.max(0, Math.min(1, (L - 0.35) / 0.2)) : Math.max(0, Math.min(1, (0.9 - L) / 0.25 + sat * 0.8));
    out.rgba.set([255, 255, 255, Math.round(255 * a * Math.min(1, ink))], o);
  }
  return out;
}
// Fit art into a box like placeArt, but keep its bottom at or above `bottom` (centre moves up for tall marks).
export function placeAbove(dst, art, box, colour, opts) {
  // very wide marks (aspect > 2.5: one-line wordmarks) may use 30% more width; the patch box is clear of the collar there
  { const [a0, b0, a1, b1] = alphaBox(art); if ((a1 - a0) / (b1 - b0) > 2.5) box = { ...box, maxW: box.maxW * 1.3 }; }
  const [x0, y0, x1, y1] = alphaBox(art), s = Math.min(box.maxW / (x1 - x0), box.maxH / (y1 - y0)), h = (y1 - y0) * s;
  return placeArt(dst, art, { ...box, cy: box.bottom ? Math.min(box.cy, box.bottom - h / 2) : box.cy }, colour, opts);
}

// ---------- the stock name font (NAME_DECAL: 64x128 cells, two per row, order from the kerning table's 3rd line) ----------
export function fontGlyphs(font, text) {
  const order = new TextDecoder().decode(font.kerning).split(/\r?\n/)[2], top = 14, bottom = 107;
  return [...text.toUpperCase()].map((ch) => {
    const i = order.indexOf(ch); if (ch === ' ' || i < 0) return null;
    const cx = (i % 2) * 64, cy = ((i / 2) | 0) * 128; let l = 64, r = 0;
    for (let y = cy + top; y < cy + bottom; y++) for (let x = cx; x < cx + 64; x++) if (font.img.rgba[(y * font.img.width + x) * 4 + 3] > 64) { l = Math.min(l, x - cx); r = Math.max(r, x - cx + 1); }
    return r > l ? { x: cx + l, y: cy + top, w: r - l, h: bottom - top } : null;
  });
}
// Text as an RGBA image at the font's own size (93 px letters), white with alpha; tint with placeArt's colour.
export function textArt(font, text, { gap = 7, space = 34 } = {}) {
  const gl = fontGlyphs(font, text), h = 93, width = gl.reduce((a, g) => a + (g ? g.w : space) + gap, -gap), out = blank(Math.max(1, width), h);
  let ox = 0;
  for (const g of gl) { if (!g) { ox += space + gap; continue; } for (let y = 0; y < h; y++) for (let x = 0; x < g.w; x++) { const a = font.img.rgba[((g.y + y) * font.img.width + g.x + x) * 4 + 3]; if (a) out.rgba.set([255, 255, 255, a], (y * out.width + ox + x) * 4); } ox += g.w + gap; }
  return out;
}
// Two-colour text/mark: fill over an outline ring.
export function twoTone(art, fill, outline, px) { const f = blank(art.width, art.height); for (let o = 0; o < f.rgba.length; o += 4) f.rgba.set([...fill, art.rgba[o + 3]], o); return outline && px ? outlined(f, outline, px) : f; }

// ---------- numbers ----------
// layers: R = outline share, A = coverage (template/numbers/<style>-nums.png). An added outline (one-colour styles) is a
// ring `ring` px wide grown inside each 256 px digit cell.
export function numberSheet(layers, { fill, outline, ring = 0 }) {
  const { width: w, height: h } = layers, out = blank(w, h);
  let A = null;
  if (ring) { const seed = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) seed[i] = layers.rgba[i * 4 + 3] > 128 ? 1 : 0; A = edt(seed, w, h); }
  for (let i = 0; i < w * h; i++) {
    const o = i * 4, t = layers.rgba[o] / 255, a = layers.rgba[o + 3] / 255; let c = [0, 1, 2].map((j) => fill[j] * (1 - t) + (outline || fill)[j] * t), alpha = a;
    if (ring) { const r = Math.max(0, Math.min(1, ring + 0.5 - A[i])); if (r > 0 && a < 1) { c = [0, 1, 2].map((j) => c[j] * a + outline[j] * (1 - a)); alpha = Math.max(a, r); } }
    out.rgba.set([c[0], c[1], c[2], alpha * 255], o);
  }
  return out;
}
// A short number set from a sheet (cells of 256 px, digits 0-9) on a ground colour, for previews.
export function numberPreview(sheet, digits, ground) {
  const out = blank(128 * digits.length, 128, [...ground, 255]);
  [...digits].forEach((d, k) => { const cell = blank(256, 256); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const s = ((+d * 256 + y) * 256 + x) * 4; for (let j = 0; j < 4; j++) cell.rgba[(y * 256 + x) * 4 + j] = sheet.rgba[s + j]; } const r = resize(cell, 128, 128); for (let i = 0; i < 128 * 128; i++) { const a = r.rgba[i * 4 + 3] / 255, p = ((i / 128 | 0) * out.width + k * 128 + (i % 128)) * 4; for (let j = 0; j < 3; j++) out.rgba[p + j] = r.rgba[i * 4 + j] * a + out.rgba[p + j] * (1 - a); } });
  return out;
}
// Pick the candidate that reads best on a ground colour.
export const readable = (bg, cands) => cands.filter(Boolean).reduce((best, c) => (dist(c, bg) > dist(best, bg) ? c : best));
export { clone };

// A large side decal (a bolt): the art's two lower tips (art px, rear then front) are laid on `from` and `to` in the left
// half of the helmet texture; the right half gets the mirror image about `axis` (the front of the shell is at the texture
// centre). 3x3 supersampled; returns the coverage so the caller can mark it as a sticker.
export function helmetDecal(img, art, { tips, from, to, axis }) {
  const [[ax, ay], [bx, by]] = tips, la = Math.hypot(bx - ax, by - ay), ld = Math.hypot(to[0] - from[0], to[1] - from[1]), k = la / ld;
  const ca = (bx - ax) / la, sa = (by - ay) / la, cd = (to[0] - from[0]) / ld, sd = (to[1] - from[1]) / ld, S = 3, cov = new Float32Array(img.width * img.height);
  const px = (x, y) => { if (x < 0 || y < 0 || x >= art.width || y >= art.height) return null; const o = (y * art.width + x) * 4, a = art.rgba[o + 3] / 255; return [art.rgba[o] * a, art.rgba[o + 1] * a, art.rgba[o + 2] * a, a]; };
  const toArt = (tx, ty) => { const dx = tx - from[0], dy = ty - from[1], u = (dx * cd + dy * sd) * k, v = (dy * cd - dx * sd) * k; return [ax + u * ca - v * sa, ay + u * sa + v * ca]; };
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const mx = x + 0.5 > axis ? 2 * axis - (x + 0.5) : x + 0.5, [qx, qy] = toArt(mx, y + 0.5);
    if (qx < -2 * k || qy < -2 * k || qx > art.width + 2 * k || qy > art.height + 2 * k) continue;
    const p = [0, 0, 0, 0];
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      let tx = x + (i + 0.5) / S; if (tx > axis) tx = 2 * axis - tx;
      const [sx, sy] = toArt(tx, y + (j + 0.5) / S), fx = Math.floor(sx - 0.5), fy = Math.floor(sy - 0.5), wx = sx - 0.5 - fx, wy = sy - 0.5 - fy;
      for (const [xx, yy, wt] of [[fx, fy, (1 - wx) * (1 - wy)], [fx + 1, fy, wx * (1 - wy)], [fx, fy + 1, (1 - wx) * wy], [fx + 1, fy + 1, wx * wy]]) { const v = px(xx, yy); if (v) for (let c = 0; c < 4; c++) p[c] += v[c] * wt; }
    }
    if (!p[3]) continue;
    const o = (y * img.width + x) * 4, a = p[3] / (S * S); for (let c = 0; c < 3; c++) img.rgba[o + c] = p[c] / (S * S) + img.rgba[o + c] * (1 - a); cov[y * img.width + x] = a;
  }
  return cov;
}
// Under Armour-style chest bands: a tapered band each side of the front, from beside the brand mark out to the armhole
// seam. Centreline = quadratic Bezier p0 -> p2 (control p1), `width` px at p0 (cut square there) narrowing to `tip`,
// mirrored about the front's centre line; 4x4 supersampled. Geometry for the 2007 generic jersey template.
export const CHEST_BAND = { p0: [372, 1566], p1: [300, 1556], p2: [262, 1652], width: 19, tip: 4 };
export function chestBands(img, colour, centreX, B = CHEST_BAND) {
  const S = 4, N = 160, pts = [];
  for (let i = 0; i <= N; i++) { const t = i / N, a = (1 - t) ** 2, b = 2 * t * (1 - t), c = t * t; pts.push([a * B.p0[0] + b * B.p1[0] + c * B.p2[0], a * B.p0[1] + b * B.p1[1] + c * B.p2[1], (B.width + (B.tip - B.width) * t) / 2]); }
  const m = B.width, x0 = Math.floor(Math.min(...pts.map((q) => q[0])) - m), x1 = Math.ceil(Math.max(...pts.map((q) => q[0])) + m), y0 = Math.floor(Math.min(...pts.map((q) => q[1])) - m), y1 = Math.ceil(Math.max(...pts.map((q) => q[1])) + m);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    let n = 0;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const sx = x + (i + 0.5) / S, sy = y + (j + 0.5) / S; if ((sx - B.p0[0]) * (B.p1[0] - B.p0[0]) + (sy - B.p0[1]) * (B.p1[1] - B.p0[1]) >= 0 && pts.some(([qx, qy, hw]) => (sx - qx) ** 2 + (sy - qy) ** 2 <= hw * hw)) n++; }
    if (!n) continue; const a = n / (S * S);
    for (const xx of [x, Math.round(2 * centreX) - x]) { const o = (y * img.width + xx) * 4; for (let c = 0; c < 3; c++) img.rgba[o + c] = colour[c] * a + img.rgba[o + c] * (1 - a); }
  }
}
