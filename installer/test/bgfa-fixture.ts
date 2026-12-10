// Small synthetic BGFA 1.05 containers for the tests, in the layout the game uses (no game data):
// header 64 bytes (widths at bytes 33..38: flags - 1, hash, offset, csize, usize - csize, offset shift), TOC at 64 with
// `pw` prefix words, records of flags / 8-byte hash / offset >> shift / csize / usize - csize, then the entry data.
// Defaults are the game archives' 4/4/4 with shift 0; the conference bigfiles use other widths and shift 3.
import { deflateSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';

export interface FixtureEntry { hash: bigint; data: Buffer; usize?: number; name?: string }
export interface Layout { flagsW?: number; pw?: number; tail?: number; offW?: number; csW?: number; usW?: number; shift?: number; nameW?: number }
export function makeBgfa(entries: FixtureEntry[], opts: Layout = {}): Buffer {
  const flagsW = opts.flagsW ?? 2, pw = opts.pw ?? 2, offW = opts.offW ?? 4, csW = opts.csW ?? 4, usW = opts.usW ?? 4, shift = opts.shift ?? 0;
  const nw = opts.nameW ?? 0, rec = flagsW + 8 + offW + csW + usW + nw, tocOff = 64, tocSize = pw * 4 + rec * entries.length, align = Math.max(16, 2 ** shift);
  const head = Buffer.alloc(64);
  head.write('BGFA1.05', 0, 'latin1'); head.writeUInt32LE(entries.length + 1, 8); head.writeUInt32LE(entries.length, 12); head.writeUInt32LE(tocOff, 16); head.writeUInt32LE(tocSize, 24);
  head[32] = 0; head[33] = flagsW - 1; head[34] = 8; head[35] = offW; head[36] = csW; head[37] = usW; head[38] = shift;
  head.writeUInt32LE(pw, 40); head.writeUInt32LE(nw, 44);
  const put = (b: Buffer, at: number, n: number, v: number) => { if (v >= 2 ** (8 * n)) throw new Error(`fixture: ${v} does not fit ${n} bytes`); for (let i = 0; i < n; i++) b[at + i] = Math.floor(v / 2 ** (8 * i)) & 255; };
  const toc = Buffer.alloc(tocSize); let off = tocOff + tocSize; const datas: Buffer[] = [];
  entries.forEach((e, i) => {
    const p = pw * 4 + i * rec; toc.writeUInt8(1, p); toc.writeBigUInt64LE(e.hash, p + flagsW);
    const pad = (align - (off % align)) % align; datas.push(Buffer.alloc(pad)); off += pad;
    put(toc, p + flagsW + 8, offW, off / 2 ** shift); put(toc, p + flagsW + 8 + offW, csW, e.data.length); put(toc, p + flagsW + 8 + offW + csW, usW, (e.usize ?? e.data.length) - e.data.length);
    if (nw && e.name) toc.write(e.name, p + flagsW + 8 + offW + csW + usW, nw, 'latin1');
    datas.push(e.data); off += e.data.length;
  });
  return Buffer.concat([head, toc, ...datas, Buffer.alloc(opts.tail ?? 0, 0xee)]);
}
/** A fake DDS of `n` bytes (only the magic is real). */
export const fakeDds = (n = 300, fill?: number, fmt: { width?: number; height?: number; fourcc?: string } = {}) => {
  const b = Buffer.concat([Buffer.from('DDS ', 'latin1'), fill === undefined ? randomBytes(n - 4) : Buffer.alloc(n - 4, fill)]);
  if (n >= 128) { b.writeUInt32LE(fmt.height ?? 64, 12); b.writeUInt32LE(fmt.width ?? 64, 16); b.writeUInt32LE(1, 28); b.write(fmt.fourcc ?? 'DXT5', 84, 'latin1'); }
  return b;
};
/** A 1,024-slot logo bigfile of small zlib DDS streams (flags width 1, as in the game). */
export function makeLogoBigfile(): Buffer {
  return makeBgfa(Array.from({ length: 1024 }, (_, i) => { const d = fakeDds(144, i & 255); return { hash: BigInt(i + 1), data: deflateSync(d), usize: d.length }; }), { flagsW: 1, pw: 1 });
}
export const LEAGUE_HASH = 0x90790d429152c000n, LOGO_HASH = 0x094ba24caa97c28dn;
/** A fake qkl_misc.ast (league entry in the middle) and a fake qkl_interface.ast (logo bigfile not at the end). */
export function makeArchives() {
  const league = randomBytes(4096);
  const misc = makeBgfa([{ hash: 0x1111n, data: randomBytes(100) }, { hash: LEAGUE_HASH, data: league }, { hash: 0x2222n, data: randomBytes(50) }]);
  const iface = makeBgfa([{ hash: 0x3333n, data: randomBytes(64) }, { hash: LOGO_HASH, data: makeLogoBigfile() }, { hash: 0x4444n, data: randomBytes(64) }]);
  return { misc, iface, league };
}

/** A field bigfile as the game stores it: named entries, one of them the <FLID>FIELD_COL p3R texture. */
export function makeFieldBigfile(flid: string, tex = { width: 1024, height: 2048, fourcc: 'DXT1' }, fill = 1): Buffer {
  const p3r = Buffer.alloc(256, fill); p3r.write('p3R', 0, 'latin1'); p3r[3] = 2; p3r.writeUInt32LE(tex.height, 12); p3r.writeUInt32LE(tex.width, 16); p3r.writeUInt32LE(12, 28); p3r.write(tex.fourcc, 84, 'latin1');
  const z = deflateSync(p3r);
  return makeBgfa([{ hash: 1n, data: Buffer.alloc(40, fill), name: `${flid}_FIELD` }, { hash: 2n, data: z, usize: p3r.length, name: `${flid}FIELD_COL` }, { hash: 3n, data: Buffer.alloc(30, fill), name: `${flid}FIELD_VECTOR` }], { nameW: 64 });
}
