// xpr.mjs: Xbox 360 XPR2 texture reader (NCAA Football 14 uniform textures).
// Parses the XPR2 header and its TX2D resource, untiles the surface (XGAddress2DTiledOffset on block
// coordinates for DXT formats), undoes the 8-in-16 byte swap, locates every mip level including the packed
// mip tail, and exports to PNG / DDS.
//
// File layout (all big-endian):
//   0x00 'XPR2', u32 headerSize (0x800), u32 dataSize, u32 resourceCount
//   0x10 per resource: char[4] type ('TX2D'), u32 offset, u32 size, u32 nameOffset   (offsets relative to 0x0C)
//   resource (0x34 B) = D3DBaseTexture: 0x1C bytes of D3DResource bookkeeping, then six GPUTEXTURE_FETCH_CONSTANT words
//     w0: bit31 tiled, bits22-30 pitch          w1: bits0-5 format, bits6-7 endian, bits12-31 base address (pages)
//     w2: bits0-12 width-1, bits13-25 height-1  w4: bits2-5 min mip, bits6-9 max mip
//     w5: bit11 packed mips, bits12-31 mip address (pages)
//   texture data starts at headerSize + 0x0C; base level at baseAddress<<12, mip chain at mipAddress<<12.
import { createRequire } from 'node:module';
import zlib from 'node:zlib';
const C = createRequire(import.meta.url)('./codec.cjs');

export const FORMATS = {
  0x12: { name: 'DXT1', blockBytes: 8, fourcc: 'DXT1' },
  0x13: { name: 'DXT3', blockBytes: 16, fourcc: 'DXT3' },
  0x14: { name: 'DXT5', blockBytes: 16, fourcc: 'DXT5' },
  0x31: { name: 'DXN', blockBytes: 16, fourcc: 'ATI2' },
  0x3a: { name: 'DXT3A', blockBytes: 8, fourcc: null },
  0x3b: { name: 'DXT5A', blockBytes: 8, fourcc: 'ATI1' },
};
const ascii = (u8, a, b) => String.fromCharCode(...u8.subarray(a, b));
const log2ceil = (v) => (v <= 1 ? 0 : 32 - Math.clz32(v - 1));
const align = (v, a) => Math.ceil(v / a) * a;

export function parseXPR2(u8, label = '') {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (ascii(u8, 0, 4) !== 'XPR2') throw new Error(`${label}: not an XPR2 file`);
  const headerSize = dv.getUint32(4), dataSize = dv.getUint32(8), count = dv.getUint32(12);
  const dataStart = headerSize + 12;
  const resources = [];
  for (let i = 0; i < count; i++) {
    const p = 16 + i * 16;
    const type = ascii(u8, p, p + 4), off = dv.getUint32(p + 4) + 12, size = dv.getUint32(p + 8), nameOff = dv.getUint32(p + 12) + 12;
    let name = ''; for (let q = nameOff; u8[q]; q++) name += String.fromCharCode(u8[q]);
    const r = { type, off, size, name };
    if (type === 'TX2D') {
      const w = []; for (let k = 0; k < 6; k++) w.push(dv.getUint32(off + 0x1c + k * 4));
      const fmtCode = w[1] & 0x3f;
      Object.assign(r, {
        words: w, tiled: w[0] >>> 31, pitch: (w[0] >>> 22) & 0x1ff, fmtCode, format: FORMATS[fmtCode] || null,
        endian: (w[1] >>> 6) & 3, baseAddress: w[1] >>> 12,
        width: (w[2] & 0x1fff) + 1, height: ((w[2] >>> 13) & 0x1fff) + 1,
        minMip: (w[4] >>> 2) & 15, maxMip: (w[4] >>> 6) & 15, packedMips: (w[5] >>> 11) & 1, mipAddress: w[5] >>> 12,
      });
      r.mips = r.maxMip + 1;
    }
    resources.push(r);
  }
  return { label, headerSize, dataSize, dataStart, resources, data: u8.subarray(dataStart, dataStart + dataSize) };
}

// ---- tiling (addresses are in blocks; log2Bpb = log2(bytes per block)) ----
function tiledRow(y, widthAligned, log2Bpb) {
  const macro = ((y >>> 5) * (widthAligned >>> 5)) << (log2Bpb + 7);
  const micro = ((y & 6) << 2) << log2Bpb;
  return macro + ((micro & ~0xf) << 1) + (micro & 0xf) + ((y & 8) << (3 + log2Bpb)) + ((y & 1) << 4);
}
function tiledColumn(x, y, log2Bpb, rowOffset) {
  const macro = (x >>> 5) << (log2Bpb + 7);
  const micro = (x & 7) << log2Bpb;
  const offset = rowOffset + (macro + ((micro & ~0xf) << 1) + (micro & 0xf));
  return ((offset & ~0x1ff) << 3) + ((offset & 0x1c0) << 2) + (offset & 0x3f) + ((y & 16) << 7) + (((((y & 8) >>> 2) + (x >>> 3)) & 3) << 6);
}
export function tiledOffset(x, y, widthAligned, log2Bpb) { return tiledColumn(x, y, log2Bpb, tiledRow(y, widthAligned, log2Bpb)); }

// Pull a wBlocks x hBlocks rectangle of blocks (at block offset ox,oy) out of a stored surface that is
// pitchBlocks wide, returning linear little-endian block data.
function extractBlocks(src, tiled, endian, pitchBlocks, storedRows, ox, oy, wBlocks, hBlocks, bs) {
  const out = new Uint8Array(wBlocks * hBlocks * bs); const log2 = Math.log2(bs);
  for (let y = 0; y < hBlocks; y++) {
    const sy = y + oy; const row = tiled ? tiledRow(sy, pitchBlocks, log2) : 0;
    for (let x = 0; x < wBlocks; x++) {
      const sx = x + ox;
      const so = tiled ? tiledColumn(sx, sy, log2, row) : (sy * pitchBlocks + sx) * bs;
      if (so + bs > src.length) throw new Error(`tiled read past the end (block ${sx},${sy} -> ${so} of ${src.length})`);
      const d = (y * wBlocks + x) * bs;
      if (endian === 1) for (let k = 0; k < bs; k += 2) { out[d + k] = src[so + k + 1]; out[d + k + 1] = src[so + k]; }
      else if (endian === 2) for (let k = 0; k < bs; k += 4) { out[d + k] = src[so + k + 3]; out[d + k + 1] = src[so + k + 2]; out[d + k + 2] = src[so + k + 1]; out[d + k + 3] = src[so + k]; }
      else for (let k = 0; k < bs; k++) out[d + k] = src[so + k];
    }
  }
  return out;
}

// Where mip `level` lives. Level 0 is at the base address. Levels 1.. are stored one after another from the mip
// address, each with power-of-two dimensions, a pitch aligned to 32 blocks and a size aligned to 4096 bytes, until
// the shorter side reaches 16 pixels: that level and all smaller ones share one 32x32-block "packed tail".
export function mipLocation(tex, level) {
  const bs = tex.format.blockBytes;
  const l2w = log2ceil(tex.width), l2h = log2ceil(tex.height), l2min = Math.min(l2w, l2h);
  const levelBlocks = (lv) => {
    const w = Math.max(1, (1 << l2w) >> lv), h = Math.max(1, (1 << l2h) >> lv);
    return [align(Math.ceil(w / 4), 32), align(Math.ceil(h / 4), 32)];
  };
  const packedBase = tex.packedMips ? Math.max(0, l2min - 4) : Infinity;   // first level that sits in the tail
  const w = Math.max(1, tex.width >> level), h = Math.max(1, tex.height >> level);
  const wBlocks = Math.max(1, Math.ceil(w / 4)), hBlocks = Math.max(1, Math.ceil(h / 4));
  if (level === 0 && packedBase > 0) {
    const [pb, rb] = levelBlocks(0);
    return { addr: tex.baseAddress << 12, pitchBlocks: pb, rows: rb, ox: 0, oy: 0, wBlocks, hBlocks, width: w, height: h };
  }
  const stored = Math.min(level, packedBase);
  let addr = (stored === 0 ? tex.baseAddress : tex.mipAddress) << 12;
  for (let lv = 1; lv < stored; lv++) { const [pb, rb] = levelBlocks(lv); addr += align(pb * rb * bs, 4096); }
  const [pb, rb] = levelBlocks(stored);
  let ox = 0, oy = 0;
  if (level >= packedBase) {
    const packed = level - packedBase; let px = 0, py = 0;
    if (packed < 3) { if (l2w > l2h) py = 16 >> packed; else px = 16 >> packed; }
    else if (l2w > l2h) px = (1 << (l2w - packedBase)) >> (packed - 2);
    else py = (1 << (l2h - packedBase)) >> (packed - 2);
    ox = px >> 2; oy = py >> 2;
  }
  return { addr, pitchBlocks: pb, rows: rb, ox, oy, wBlocks, hBlocks, width: w, height: h, packed: level >= packedBase };
}

// Linear, little-endian block data for one mip level.
export function levelBlocks(xpr, tex, level = 0) {
  if (!tex.format) throw new Error(`${xpr.label}: unsupported Xbox texture format 0x${tex.fmtCode.toString(16)}`);
  const loc = mipLocation(tex, level);
  const src = xpr.data.subarray(loc.addr);
  const blocks = extractBlocks(src, tex.tiled, tex.endian, loc.pitchBlocks, loc.rows, loc.ox, loc.oy, loc.wBlocks, loc.hBlocks, tex.format.blockBytes);
  return { ...loc, blocks };
}

// ---- decoding ----
function decodeBC4(data, p, out, stride, o0) {            // one 8-byte alpha-style block -> 16 values
  const a0 = data[p], a1 = data[p + 1];
  let bits = 0n; for (let i = 7; i >= 2; i--) bits = (bits << 8n) | BigInt(data[p + i]);
  for (let i = 0; i < 16; i++) {
    const k = Number((bits >> BigInt(3 * i)) & 7n);
    out[o0 + i * stride] = k === 0 ? a0 : k === 1 ? a1 : a0 > a1 ? Math.round(((8 - k) * a0 + (k - 1) * a1) / 7) : k < 6 ? Math.round(((6 - k) * a0 + (k - 1) * a1) / 5) : k === 6 ? 0 : 255;
  }
}
// DXN (BC5): returns RGBA with X in red, Y in green, reconstructed Z in blue.
export function decodeDXN(data, w, h) {
  const bw = Math.max(1, Math.ceil(w / 4)), bh = Math.max(1, Math.ceil(h / 4));
  const out = new Uint8ClampedArray(w * h * 4); const tmp = new Uint8Array(32);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const p = (by * bw + bx) * 16;
    decodeBC4(data, p, tmp, 2, 0); decodeBC4(data, p + 8, tmp, 2, 1);
    for (let i = 0; i < 16; i++) {
      const x = bx * 4 + (i & 3), y = by * 4 + (i >> 2); if (x >= w || y >= h) continue;
      const o = (y * w + x) * 4, nx = tmp[i * 2] / 127.5 - 1, ny = tmp[i * 2 + 1] / 127.5 - 1;
      out[o] = tmp[i * 2]; out[o + 1] = tmp[i * 2 + 1]; out[o + 2] = (Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) * 0.5 + 0.5) * 255; out[o + 3] = 255;
    }
  }
  return out;
}
export function decodeLevel(xpr, tex, level = 0) {
  const lv = levelBlocks(xpr, tex, level);
  const f = tex.format.name;
  let rgba;
  if (f === 'DXN') rgba = decodeDXN(lv.blocks, lv.width, lv.height);
  else if (f === 'DXT1' || f === 'DXT3' || f === 'DXT5') rgba = C.decodeDXT(lv.blocks, lv.width, lv.height, f);
  else throw new Error(`no decoder for ${f}`);
  return { width: lv.width, height: lv.height, rgba, blocks: lv.blocks };
}

// ---- exports ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function encodePNG(rgba, w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
// DDS with the given FourCC and a single level (or a chain if `mips` > 1 and data holds it).
export function encodeDDS(blocks, w, h, fourcc, mips = 1) {
  const hd = Buffer.alloc(128); hd.write('DDS ', 0, 'latin1'); hd.writeUInt32LE(124, 4);
  hd.writeUInt32LE(0x1 | 0x2 | 0x4 | 0x1000 | 0x80000 | (mips > 1 ? 0x20000 : 0), 8);
  hd.writeUInt32LE(h, 12); hd.writeUInt32LE(w, 16);
  const bs = fourcc === 'DXT1' || fourcc === 'ATI1' ? 8 : 16;
  hd.writeUInt32LE(Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * bs, 20); hd.writeUInt32LE(mips, 28);
  hd.writeUInt32LE(32, 76); hd.writeUInt32LE(4, 80); hd.write(fourcc, 84, 'latin1');
  hd.writeUInt32LE(0x1000 | (mips > 1 ? 0x400008 : 0), 108);
  return Buffer.concat([hd, Buffer.from(blocks.buffer, blocks.byteOffset, blocks.length)]);
}
export function describe(tex) {
  return `${tex.format ? tex.format.name : '0x' + tex.fmtCode.toString(16)} ${tex.width}x${tex.height} mips ${tex.mips} tiled ${tex.tiled} endian ${tex.endian} packed ${tex.packedMips} base ${tex.baseAddress} mipAddr ${tex.mipAddress}`;
}
