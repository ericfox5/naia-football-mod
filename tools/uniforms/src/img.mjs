// Small image toolkit (pure Node): PNG read/write, resampling, compositing, masks, distance transform, a 5x7 label font.
// Images are { width, height, rgba: Uint8ClampedArray }; masks are Float32Array (0..1) or Uint8Array of width*height.
import zlib from 'node:zlib'; import fs from 'node:fs'; import path from 'node:path';

const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function encodePng({ rgba, width: w, height: h }) {
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
// 8-bit grey / RGB / palette, with or without alpha, non-interlaced
export function decodePng(buf) {
  let p = 8, w, h, ct, plte = null, trns = null; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), t = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || d[12]) throw new Error('PNG must be 8-bit, non-interlaced'); }
    else if (t === 'PLTE') plte = Buffer.from(d); else if (t === 'tRNS') trns = Buffer.from(d); else if (t === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct]; if (!bpp) throw new Error(`PNG colour type ${ct} not supported`);
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, out = new Uint8ClampedArray(w * h * 4); let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0, pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
      line[x] = (line[x] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0)) & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, q = x * bpp;
      if (ct === 0) { out[o] = out[o + 1] = out[o + 2] = line[q]; out[o + 3] = 255; }
      else if (ct === 4) { out[o] = out[o + 1] = out[o + 2] = line[q]; out[o + 3] = line[q + 1]; }
      else if (ct === 3) { const k = line[q]; out[o] = plte[k * 3]; out[o + 1] = plte[k * 3 + 1]; out[o + 2] = plte[k * 3 + 2]; out[o + 3] = trns && k < trns.length ? trns[k] : 255; }
      else { out[o] = line[q]; out[o + 1] = line[q + 1]; out[o + 2] = line[q + 2]; out[o + 3] = bpp === 4 ? line[q + 3] : 255; }
    }
    prev = line;
  }
  return { rgba: out, width: w, height: h };
}
export const readPng = (file) => decodePng(fs.readFileSync(file));
export function writePng(file, img) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, encodePng(img)); }
export const blank = (w, h, c = [0, 0, 0, 0]) => { const rgba = new Uint8ClampedArray(w * h * 4); if (c.some((v) => v)) for (let o = 0; o < rgba.length; o += 4) { rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = c[3] ?? 255; } return { width: w, height: h, rgba }; };
export const clone = (img) => ({ width: img.width, height: img.height, rgba: new Uint8ClampedArray(img.rgba) });

// Area-average (shrinking) or bilinear (enlarging) resample, premultiplied by alpha.
export function resize(img, dw, dh) {
  const { width: sw, height: sh, rgba } = img, out = new Uint8ClampedArray(dw * dh * 4), sx = sw / dw, sy = sh / dh;
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    if (sx > 1 || sy > 1) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.min(sw, Math.ceil((x + 1) * sx))), y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.min(sh, Math.ceil((y + 1) * sy)));
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const o = (yy * sw + xx) * 4, al = rgba[o + 3]; r += rgba[o] * al; g += rgba[o + 1] * al; b += rgba[o + 2] * al; a += al; n++; }
    } else {
      const fx = Math.max(0, Math.min(sw - 1, (x + 0.5) * sx - 0.5)), fy = Math.max(0, Math.min(sh - 1, (y + 0.5) * sy - 0.5)), ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      for (const [xx, yy, wt] of [[ix, iy, (1 - tx) * (1 - ty)], [Math.min(sw - 1, ix + 1), iy, tx * (1 - ty)], [ix, Math.min(sh - 1, iy + 1), (1 - tx) * ty], [Math.min(sw - 1, ix + 1), Math.min(sh - 1, iy + 1), tx * ty]]) {
        const o = (yy * sw + xx) * 4, al = rgba[o + 3] * wt; r += rgba[o] * al; g += rgba[o + 1] * al; b += rgba[o + 2] * al; a += al; n += wt;
      }
    }
    const o = (y * dw + x) * 4; if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; } out[o + 3] = a / n;
  }
  return { width: dw, height: dh, rgba: out };
}
export function crop(img, [x0, y0, x1, y1]) {
  const w = x1 - x0, h = y1 - y0, out = blank(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = x0 + x, sy = y0 + y; if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue; const s = (sy * img.width + sx) * 4, d = (y * w + x) * 4; out.rgba[d] = img.rgba[s]; out.rgba[d + 1] = img.rgba[s + 1]; out.rgba[d + 2] = img.rgba[s + 2]; out.rgba[d + 3] = img.rgba[s + 3]; }
  return out;
}
// Tight box of pixels whose alpha exceeds `t`.
export function alphaBox(img, t = 8) {
  let x0 = img.width, y0 = img.height, x1 = 0, y1 = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.rgba[(y * img.width + x) * 4 + 3] > t) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x >= x1) x1 = x + 1; if (y >= y1) y1 = y + 1; }
  return x1 > x0 ? [x0, y0, x1, y1] : [0, 0, img.width, img.height];
}
// Source-over composite of `src` at (dx, dy); `opts.rgbOnly` leaves the destination alpha as it is (painting onto a texture
// whose alpha channel means something else).
export function blit(dst, src, dx, dy, opts = {}) {
  for (let y = 0; y < src.height; y++) { const ty = dy + y; if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) { const tx = dx + x; if (tx < 0 || tx >= dst.width) continue;
      const s = (y * src.width + x) * 4, d = (ty * dst.width + tx) * 4, a = (src.rgba[s + 3] / 255) * (opts.opacity ?? 1); if (a <= 0) continue;
      dst.rgba[d] = src.rgba[s] * a + dst.rgba[d] * (1 - a); dst.rgba[d + 1] = src.rgba[s + 1] * a + dst.rgba[d + 1] * (1 - a); dst.rgba[d + 2] = src.rgba[s + 2] * a + dst.rgba[d + 2] * (1 - a);
      if (!opts.rgbOnly) dst.rgba[d + 3] = Math.max(dst.rgba[d + 3], 255 * a + dst.rgba[d + 3] * (1 - a));
    } }
}
export function flipX(img) { const out = blank(img.width, img.height); for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const s = (y * img.width + x) * 4, d = (y * img.width + img.width - 1 - x) * 4; for (let j = 0; j < 4; j++) out.rgba[d + j] = img.rgba[s + j]; } return out; }
// Rotate by quarter turns clockwise (k = 1: 90 degrees clockwise).
export function rot90(img, k = 1) {
  k = ((k % 4) + 4) % 4; if (!k) return clone(img); const { width: w, height: h } = img, out = k === 2 ? blank(w, h) : blank(h, w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = (y * w + x) * 4; const [nx, ny] = k === 1 ? [h - 1 - y, x] : k === 2 ? [w - 1 - x, h - 1 - y] : [y, w - 1 - x]; const d = (ny * out.width + nx) * 4; for (let j = 0; j < 4; j++) out.rgba[d + j] = img.rgba[s + j]; }
  return out;
}
// A flat-colour image whose alpha is the given coverage (mask 0..1 or 0..255 bytes).
export function tint(maskImg, colour) { const out = blank(maskImg.width, maskImg.height); for (let o = 0; o < out.rgba.length; o += 4) { out.rgba[o] = colour[0]; out.rgba[o + 1] = colour[1]; out.rgba[o + 2] = colour[2]; out.rgba[o + 3] = maskImg.rgba[o + 3]; } return out; }
export function maskToImg(mask, w, h, colour = [255, 255, 255]) { const out = blank(w, h); const scale = mask instanceof Uint8Array ? 255 : 255; for (let i = 0; i < w * h; i++) { const o = i * 4, v = mask instanceof Uint8Array ? (mask[i] ? 1 : 0) : mask[i]; out.rgba[o] = colour[0] * v; out.rgba[o + 1] = colour[1] * v; out.rgba[o + 2] = colour[2] * v; out.rgba[o + 3] = scale; } return out; }
export function imgToMask(img) { const m = new Float32Array(img.width * img.height); for (let i = 0; i < m.length; i++) m[i] = img.rgba[i * 4] / 255; return m; }

// Separable box blur of a Float32 plane, `r` px radius, `passes` times (3 passes approximates a Gaussian).
export function boxBlur(src, w, h, r, passes = 3) {
  let a = Float32Array.from(src), b = new Float32Array(w * h); r = Math.max(1, Math.round(r));
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) { let s = 0; const row = y * w; for (let x = -r; x <= r; x++) s += a[row + Math.min(w - 1, Math.max(0, x))]; for (let x = 0; x < w; x++) { b[row + x] = s / (2 * r + 1); s += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)]; } }
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += b[Math.min(h - 1, Math.max(0, y)) * w + x]; for (let y = 0; y < h; y++) { a[y * w + x] = s / (2 * r + 1); s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; } }
  }
  return a;
}
// Euclidean distance (px) from every pixel to the nearest set pixel of `seed` (Felzenszwalb & Huttenlocher).
export function edt(seed, w, h) {
  const INF = 1e20, m = Math.max(w, h), g = new Float64Array(w * h), f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  const pass = (n) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) { let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); } k++; v[k] = q; z[k] = s; z[k + 1] = INF; }
    k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
  };
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = seed[y * w + x] ? 0 : INF; pass(h); for (let y = 0; y < h; y++) g[y * w + x] = d[y]; }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) f[x] = g[y * w + x]; pass(w); for (let x = 0; x < w; x++) g[y * w + x] = Math.sqrt(d[x]); }
  return g;
}
export const dilate = (mask, w, h, r) => { const d = edt(mask, w, h), out = new Uint8Array(w * h); for (let i = 0; i < out.length; i++) out[i] = d[i] <= r ? 1 : 0; return out; };
export const erode = (mask, w, h, r) => { const inv = new Uint8Array(w * h); for (let i = 0; i < inv.length; i++) inv[i] = mask[i] ? 0 : 1; const d = edt(inv, w, h), out = new Uint8Array(w * h); for (let i = 0; i < out.length; i++) out[i] = d[i] > r ? 1 : 0; return out; };
// 4-connected components of a binary mask: { label: Int32Array (-1 = unset), comps: [{ id, n, box }] }
export function components(mask, w, h) {
  const label = new Int32Array(w * h).fill(-1), comps = [], stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || label[i] >= 0) continue; const id = comps.length, c = { id, n: 0, box: [w, h, 0, 0] }; label[i] = id; stack.push(i);
    while (stack.length) { const p = stack.pop(), x = p % w, y = (p / w) | 0; c.n++; if (x < c.box[0]) c.box[0] = x; if (y < c.box[1]) c.box[1] = y; if (x >= c.box[2]) c.box[2] = x + 1; if (y >= c.box[3]) c.box[3] = y + 1;
      if (x > 0 && mask[p - 1] && label[p - 1] < 0) { label[p - 1] = id; stack.push(p - 1); } if (x < w - 1 && mask[p + 1] && label[p + 1] < 0) { label[p + 1] = id; stack.push(p + 1); }
      if (y > 0 && mask[p - w] && label[p - w] < 0) { label[p - w] = id; stack.push(p - w); } if (y < h - 1 && mask[p + w] && label[p + w] < 0) { label[p + w] = id; stack.push(p + w); } }
    comps.push(c);
  }
  return { label, comps };
}

// ---------- 5x7 label font (contact sheets) ----------
const F = { A: '0e11111f111111', B: '1e11111e11111e', C: '0e11101010110e', D: '1e11111111111e', E: '1f10101e10101f', F: '1f10101e101010', G: '0e11101713110f', H: '1111111f111111', I: '0e04040404040e', J: '0702020202120c', K: '11121418141211', L: '1010101010101f', M: '111b1515111111', N: '11191513111111', O: '0e11111111110e', P: '1e11111e101010', Q: '0e11111115120d', R: '1e11111e141211', S: '0f10100e01011e', T: '1f040404040404', U: '1111111111110e', V: '1111111111 0a04'.replace(' ', ''), W: '11111115151b11', X: '11110a040a1111', Y: '11110a04040404', Z: '1f01020408101f',
  0: '0e11131519110e', 1: '040c040404040e', 2: '0e11010204081f', 3: '1f02040201110e', 4: '02060a121f0202', 5: '1f101e0101110e', 6: '0608101e11110e', 7: '1f010204080808', 8: '0e11110e11110e', 9: '0e11110f01020c', '-': '0000001f000000', '.': '00000000000c0c', ':': '000c0c000c0c00', '/': '01010204081010', '#': '0a0a1f0a1f0a0a', '(': '02040808080402', ')': '08040202020408', '+': '0004041f040400', '&': '0c12140815120d', "'": '04040800000000', ',': '0000000000040408'.slice(0, 14), _: '0000000000001f' };
export function text(img, str, x, y, colour = [255, 255, 255], scale = 2) {
  let cx = x;
  for (const ch of String(str).toUpperCase()) {
    const g = F[ch];
    if (g) for (let r = 0; r < 7; r++) { const bits = parseInt(g.slice(r * 2, r * 2 + 2), 16); for (let c = 0; c < 5; c++) if (bits & (16 >> c)) for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) { const px = cx + c * scale + sx, py = y + r * scale + sy; if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue; const o = (py * img.width + px) * 4; img.rgba[o] = colour[0]; img.rgba[o + 1] = colour[1]; img.rgba[o + 2] = colour[2]; img.rgba[o + 3] = 255; } }
    cx += 6 * scale;
  }
  return cx;
}
// Grid of labelled thumbnails: cells [{ img, label }] fitted into cw x ch.
export function contactSheet(cells, { cols = 6, cw = 256, ch = 256, pad = 8, bg = [38, 40, 46], scale = 2, checker = false } = {}) {
  const rows = Math.ceil(cells.length / cols), lh = 9 * scale + 4, W = cols * (cw + pad) + pad, H = rows * (ch + lh + pad) + pad, out = blank(W, H, [...bg, 255]);
  cells.forEach((c, i) => {
    const x = pad + (i % cols) * (cw + pad), y = pad + Math.floor(i / cols) * (ch + lh + pad);
    if (c.img) { const s = Math.min(cw / c.img.width, ch / c.img.height), w = Math.max(1, Math.round(c.img.width * s)), h = Math.max(1, Math.round(c.img.height * s)); const t = resize(c.img, w, h); if (c.opaque) for (let o = 3; o < t.rgba.length; o += 4) t.rgba[o] = 255; blit(out, t, x + ((cw - w) >> 1), y + ((ch - h) >> 1)); }
    text(out, c.label || '', x, y + ch + 3, [225, 228, 235], scale);
  });
  return out;
}
export const hexToRgb = (s) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(s).trim()); if (!m) throw new Error(`bad colour ${JSON.stringify(s)} (want #RRGGBB)`); const v = parseInt(m[1], 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
export const lum = (c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// Zhang-Suen thinning of a binary mask to a 1-px skeleton.
export function thin(mask, w, h) {
  const m = Uint8Array.from(mask), del = [];
  for (let changed = true; changed; ) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      del.length = 0;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x; if (!m[i]) continue;
        const p = [m[i - w], m[i - w + 1], m[i + 1], m[i + w + 1], m[i + w], m[i + w - 1], m[i - 1], m[i - w - 1]];
        const b = p.reduce((s, v) => s + v, 0); if (b < 2 || b > 6) continue;
        let a = 0; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) a++; if (a !== 1) continue;
        if (pass === 0 ? (p[0] * p[2] * p[4] || p[2] * p[4] * p[6]) : (p[0] * p[2] * p[6] || p[0] * p[4] * p[6])) continue;
        del.push(i);
      }
      if (del.length) { changed = true; for (const i of del) m[i] = 0; }
    }
  }
  return m;
}
