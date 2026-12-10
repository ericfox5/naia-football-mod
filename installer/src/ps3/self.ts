// PS3 SELF (signed ELF) reading and writing, for one kind of file: an APP SELF with key revision 0004, the kind NCAA
// Football 14's 01.02 update EBOOT.BIN is. Ported from fcs-ps3-patcher src/self.mjs (same code, with types); layout as
// RPCS3 (rpcs3/Crypto/unself.cpp) and scetool read it:
//
//   0x000 SCE header      magic "SCE\0", version 2, key revision, header type 1 (SELF), metadata offset, header length
//   0x020 extended header offsets of the app info, ELF header, program headers, section info, SCE version, control info
//   meta  metadata info   64 bytes, AES-256-CBC with the APP key (erk/riv): data key, data IV
//         metadata header 32 bytes, section headers 48 each, keys 16 each: AES-128-CTR with the data key/IV
//         signature       ECDSA r, s over SHA-1 of everything before it (header in plain form)
//   data  one block per program header (zlib, then AES-128-CTR with its own key/IV, HMAC-SHA1 checked), section headers
//
// No key is in this file: the caller passes the APP key and the loader curve (embedded in the exe at build time).
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export interface AppKey { erk: string; riv: string; pub: string; priv: string }
export interface Curve { p: string; a: string; b: string; n: string; gx: string; gy: string }

const u16 = (b: Buffer, o: number) => b.readUInt16BE(o), u32 = (b: Buffer, o: number) => b.readUInt32BE(o), u64 = (b: Buffer, o: number) => Number(b.readBigUInt64BE(o));
const aes = (mode: string, key: Buffer, iv: Buffer, data: Buffer, encrypt: boolean) => {
  const c = encrypt ? crypto.createCipheriv(mode, key, iv) : crypto.createDecipheriv(mode, key, iv); c.setAutoPadding(false);
  return Buffer.concat([c.update(data), c.final()]);
};
const ctr = (key: Buffer, iv: Buffer, data: Buffer) => aes('aes-128-ctr', key, iv, data, true);
const hmac = (key: Buffer, data: Buffer) => crypto.createHmac('sha1', key).update(data).digest();

export const KEY_REVISION = 4;
const METADATA_HEADER = 0x20, SECTION_HEADER = 0x30;

interface Phdr { type: number; flags: number; offset: number; va: number; filesz: number; memsz: number }
export function parseSelf(self: Buffer) {
  if (self.length < 0x200 || self.toString('latin1', 0, 4) !== 'SCE\0') throw new Error('not a PS3 SELF file (no "SCE" header)');
  const h = { version: u32(self, 4), keyRevision: u16(self, 8), headerType: u16(self, 10), metaOffset: u32(self, 12), headerLength: u64(self, 16), dataLength: u64(self, 24) };
  if (h.headerType !== 1) throw new Error(`not a SELF (SCE header type ${h.headerType})`);
  const x = { type: u64(self, 0x20), appInfo: u64(self, 0x28), elf: u64(self, 0x30), phdr: u64(self, 0x38), shdr: u64(self, 0x40), sectionInfo: u64(self, 0x48), sceVersion: u64(self, 0x50), control: u64(self, 0x58), controlSize: u64(self, 0x60) };
  const e = x.elf;
  if (e + 64 > self.length || self.toString('hex', e, e + 6) !== '7f454c460202') throw new Error('the SELF does not hold a 64-bit big-endian ELF');
  const elf = { phoff: u64(self, e + 32), shoff: u64(self, e + 40), phentsize: u16(self, e + 54), phnum: u16(self, e + 56), shentsize: u16(self, e + 58), shnum: u16(self, e + 60) };
  const phdrs: Phdr[] = Array.from({ length: elf.phnum }, (_, i) => {
    const p = x.phdr + i * 56;
    return { type: u32(self, p), flags: u32(self, p + 4), offset: u64(self, p + 8), va: u64(self, p + 16), filesz: u64(self, p + 32), memsz: u64(self, p + 40) };
  });
  return { header: h, ext: x, elf, phdrs };
}
type SelfInfo = ReturnType<typeof parseSelf>;
interface Section { offset: number; size: number; type: number; index: number; hashed: number; sha1Index: number; encrypted: number; keyIndex: number; ivIndex: number; compressed: number }

/** The header part (metadata, section headers, keys) in plain form, given the APP key. */
export function decryptHeader(self: Buffer, key: AppKey) {
  const info = parseSelf(self), off = 0x20 + info.header.metaOffset, end = info.header.headerLength;
  const meta = aes('aes-256-cbc', Buffer.from(key.erk, 'hex'), Buffer.from(key.riv, 'hex'), self.subarray(off, off + 0x40), false);
  if (!meta.subarray(16, 32).equals(Buffer.alloc(16)) || !meta.subarray(48, 64).equals(Buffer.alloc(16)))
    throw new Error(`the SELF metadata does not decrypt with the key for revision ${KEY_REVISION} (wrong key or not this kind of file)`);
  const rest = ctr(meta.subarray(0, 16), meta.subarray(32, 48), self.subarray(off + 0x40, end));
  const plain = Buffer.concat([self.subarray(0, off), meta, rest]);
  const m = off + 0x40;
  const mh = { sigInputLength: u64(plain, m), sectionCount: u32(plain, m + 12), keyCount: u32(plain, m + 16) };
  const sections: Section[] = Array.from({ length: mh.sectionCount }, (_, i) => {
    const p = m + METADATA_HEADER + i * SECTION_HEADER;
    return { offset: u64(plain, p), size: u64(plain, p + 8), type: u32(plain, p + 16), index: u32(plain, p + 20), hashed: u32(plain, p + 24), sha1Index: u32(plain, p + 28), encrypted: u32(plain, p + 32), keyIndex: u32(plain, p + 36), ivIndex: u32(plain, p + 40), compressed: u32(plain, p + 44) };
  });
  const keysAt = m + METADATA_HEADER + mh.sectionCount * SECTION_HEADER;
  const keys = Array.from({ length: mh.keyCount }, (_, i) => plain.subarray(keysAt + i * 16, keysAt + i * 16 + 16));
  return { info, plain, metaInfoOffset: off, metadataHeader: mh, sections, keysAt, keys };
}

/** The ELF inside a SELF: headers from the SELF, each program segment decrypted (and inflated) at its file offset. */
export function decryptSelf(self: Buffer, key: AppKey, { checkHashes = true } = {}): { elf: Buffer } {
  const d = decryptHeader(self, key), { info } = d;
  const segs: { ph: Phdr; data: Buffer }[] = [];
  for (const s of d.sections) {
    if (s.size && s.offset + s.size > self.length) throw new Error('the SELF is cut short (a data block runs past the end of the file)');
    let data = Buffer.from(self.subarray(s.offset, s.offset + s.size));
    if (s.encrypted === 3) data = ctr(d.keys[s.keyIndex]!, d.keys[s.ivIndex]!, data);
    if (checkHashes && s.hashed === 2) {
      const hk = Buffer.concat(d.keys.slice(s.sha1Index, s.sha1Index + 6));
      if (!hmac(hk.subarray(32, 96), data).equals(hk.subarray(0, 20))) throw new Error(`the SELF is damaged: data block ${s.index} (type ${s.type}) fails its hash`);
    }
    if (s.type === 2) {
      if (s.compressed === 2) data = zlib.inflateSync(data);
      const ph = info.phdrs[s.index];
      if (!ph) throw new Error(`the SELF names program header ${s.index}, which it does not have`);
      if (data.length !== ph.filesz) throw new Error(`segment ${s.index} has ${data.length} bytes, its header says ${ph.filesz}`);
      segs.push({ ph, data });
    }
  }
  const { elf } = info, e = info.ext.elf;
  let size = Math.max(64, elf.phoff + elf.phnum * elf.phentsize, elf.shnum ? elf.shoff + elf.shnum * elf.shentsize : 0);
  for (const { ph } of segs) size = Math.max(size, ph.offset + ph.filesz);
  const out = Buffer.alloc(size);
  self.copy(out, 0, e, e + 64);
  self.copy(out, elf.phoff, info.ext.phdr, info.ext.phdr + elf.phnum * elf.phentsize);
  for (const { ph, data } of segs) data.copy(out, ph.offset);
  if (elf.shnum) self.copy(out, elf.shoff, info.ext.shdr, info.ext.shdr + elf.shnum * elf.shentsize);
  return { elf: out };
}

// ---- ECDSA over the loader curve (SHA-1, 160-bit prime field, 161-bit order)
type Pt = [bigint, bigint] | null;
const big = (hex: string) => BigInt(`0x${hex}`);
const mod = (a: bigint, m: bigint) => ((a % m) + m) % m;
const inv = (a: bigint, m: bigint) => { let [r0, r1, s0, s1] = [mod(a, m), m, 1n, 0n]; while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; } if (r0 !== 1n) throw new Error('not invertible'); return mod(s0, m); };
function curveOps(c: Curve) {
  const p = big(c.p), a = big(c.a);
  const add = (P: Pt, Q: Pt): Pt => {
    if (!P) return Q; if (!Q) return P;
    if (P[0] === Q[0] && mod(P[1] + Q[1], p) === 0n) return null;
    const l = P[0] === Q[0] && P[1] === Q[1] ? mod((3n * P[0] * P[0] + a) * inv(2n * P[1], p), p) : mod((Q[1] - P[1]) * inv(Q[0] - P[0], p), p);
    const x = mod(l * l - P[0] - Q[0], p);
    return [x, mod(l * (P[0] - x) - P[1], p)];
  };
  const mul = (k: bigint, P: Pt): Pt => { let R: Pt = null; while (k > 0n) { if (k & 1n) R = add(R, P); P = add(P, P); k >>= 1n; } return R; };
  const onCurve = (P: [bigint, bigint]) => mod(P[1] * P[1] - P[0] * P[0] * P[0] - a * P[0] - big(c.b), p) === 0n;
  return { p, n: big(c.n), G: [big(c.gx), big(c.gy)] as [bigint, bigint], add, mul, onCurve };
}
const pubPoint = (pub: string): [bigint, bigint] => [big(pub.slice(0, 40)), big(pub.slice(40, 80))];
const be = (v: bigint, len: number) => Buffer.from(v.toString(16).padStart(len * 2, '0'), 'hex');

function ecdsaSign(curve: Curve, privHex: string, digest: Buffer): Buffer {
  const C = curveOps(curve), d = big(privHex), z = big(digest.toString('hex'));
  for (;;) {
    const k = mod(big(crypto.randomBytes(24).toString('hex')), C.n - 1n) + 1n;
    const R = C.mul(k, C.G); if (!R) continue;
    const r = mod(R[0], C.n); if (!r) continue;
    const s = mod(inv(k, C.n) * (z + r * d), C.n); if (!s) continue;
    return Buffer.concat([be(r, 21), be(s, 21)]);
  }
}
function ecdsaVerify(curve: Curve, pubHex: string, digest: Buffer, sig: Buffer): boolean {
  const C = curveOps(curve), Q = pubPoint(pubHex), z = big(digest.toString('hex'));
  if (!C.onCurve(C.G) || !C.onCurve(Q) || C.mul(C.n, Q) !== null) throw new Error('invalid curve or public key');
  const r = big(sig.subarray(0, 21).toString('hex')), s = big(sig.subarray(21, 42).toString('hex'));
  if (!(r > 0n && r < C.n && s > 0n && s < C.n)) return false;
  const w = inv(s, C.n), P = C.add(C.mul(mod(z * w, C.n), C.G), C.mul(mod(r * w, C.n), Q));
  return P !== null && mod(P[0], C.n) === r;
}
/** The public key must belong to the private key, or nothing signed would verify. */
export function checkKeyPair(curve: Curve, key: AppKey): boolean {
  const C = curveOps(curve), P = C.mul(big(key.priv), C.G), Q = pubPoint(key.pub);
  return !!P && P[0] === Q[0] && P[1] === Q[1];
}
export function verifySignature(self: Buffer, key: AppKey, curve: Curve): boolean {
  const d = decryptHeader(self, key), sig = d.metadataHeader.sigInputLength;
  if (!(d.metaInfoOffset + 0x40 < sig && sig + 42 <= d.plain.length)) throw new Error('invalid signature offset');
  const digest = crypto.createHash('sha1').update(d.plain.subarray(0, sig)).digest();
  return ecdsaVerify(curve, key.pub, digest, d.plain.subarray(sig, sig + 42));
}

// ---- writing
/** A new SELF for `elf`, laid out exactly like `template` (the user's own original EBOOT.BIN): same headers and
 *  metadata, each segment deflated again and encrypted with fresh keys, hashes recomputed, the ELF's SHA-1 in the
 *  control info updated, then signed with the APP key. The ELF must keep the original's headers (word patches only). */
export function encryptSelf(template: Buffer, elf: Buffer, key: AppKey, curve: Curve, { level = 9, random = crypto.randomBytes } = {}): Buffer {
  const t = decryptHeader(template, key), info: SelfInfo = t.info, ehdr = info.elf, x = info.ext;
  const same = (a: Buffer, aOff: number, b: Buffer, bOff: number, len: number) => a.subarray(aOff, aOff + len).equals(b.subarray(bOff, bOff + len));
  if (!same(elf, 0, template, x.elf, 64)) throw new Error('the ELF header differs from the original');
  if (!same(elf, ehdr.phoff, template, x.phdr, ehdr.phnum * 56)) throw new Error('the program headers differ from the original');
  if (!same(elf, ehdr.shoff, template, x.shdr, ehdr.shnum * ehdr.shentsize)) throw new Error('the section headers differ from the original');
  let end = t.info.header.headerLength;
  for (const s of t.sections) {
    if (s.offset !== alignUp(end, 16)) throw new Error('unexpected data layout in the original EBOOT');
    if (s.type === 2 ? s.index >= ehdr.phnum : !(s.type === 1 && s.offset === x.shdr && s.size === ehdr.shnum * ehdr.shentsize && s.encrypted !== 3 && s.compressed !== 2))
      throw new Error('unexpected data block in the original EBOOT');
    if (s.hashed !== 2 || (s.type === 2 && s.encrypted !== 3)) throw new Error('unexpected data block flags in the original EBOOT');
    end = s.offset + s.size;
  }
  if (end !== template.length) throw new Error('unexpected data after the last block of the original EBOOT');

  const plain = Buffer.from(t.plain), keys = t.keys.map((k) => Buffer.from(k)), m = t.metaInfoOffset + 0x40;
  let cursor = t.info.header.headerLength;
  const blocks = t.sections.map((s, i) => {
    let data: Buffer;
    if (s.type === 2) {
      const ph = info.phdrs[s.index]!, seg = elf.subarray(ph.offset, ph.offset + ph.filesz);
      data = s.compressed === 2 ? zlib.deflateSync(seg, { level }) : Buffer.from(seg);
    } else data = Buffer.from(elf.subarray(ehdr.shoff, ehdr.shoff + ehdr.shnum * ehdr.shentsize));
    const start = alignUp(cursor, 16); cursor = start + data.length;
    const hk = random(64), mac = hmac(hk, data);
    keys[s.sha1Index] = Buffer.from(mac.subarray(0, 16)); keys[s.sha1Index + 1] = Buffer.concat([mac.subarray(16, 20), Buffer.alloc(12)]);
    for (let j = 0; j < 4; j++) keys[s.sha1Index + 2 + j] = Buffer.from(hk.subarray(j * 16, j * 16 + 16));
    if (s.encrypted === 3) { keys[s.keyIndex] = random(16); keys[s.ivIndex] = random(16); data = ctr(keys[s.keyIndex]!, keys[s.ivIndex]!, data); }
    const p = m + METADATA_HEADER + i * SECTION_HEADER;
    plain.writeBigUInt64BE(BigInt(start), p); plain.writeBigUInt64BE(BigInt(data.length), p + 8);
    if (s.type === 2) { const q = x.sectionInfo + s.index * 32; plain.writeBigUInt64BE(BigInt(start), q); plain.writeBigUInt64BE(BigInt(data.length), q + 8); }
    else plain.writeBigUInt64BE(BigInt(start), 0x40);
    return { start, data };
  });
  keys.forEach((k, i) => k.copy(plain, t.keysAt + i * 16));
  for (let c = x.control; c < x.control + x.controlSize;) {
    const type = u32(plain, c), size = u32(plain, c + 4); if (!size) break;
    if (type === 2 && size === 0x40) crypto.createHash('sha1').update(elf).digest().copy(plain, c + 0x24);
    c += size;
  }
  plain.writeBigUInt64BE(BigInt(cursor - t.info.header.headerLength), 24);
  const metaKey = random(16), metaIv = random(16);
  Buffer.concat([metaKey, Buffer.alloc(16), metaIv, Buffer.alloc(16)]).copy(plain, t.metaInfoOffset);
  const sigAt = t.metadataHeader.sigInputLength;
  ecdsaSign(curve, key.priv, crypto.createHash('sha1').update(plain.subarray(0, sigAt)).digest()).copy(plain, sigAt);
  const out = Buffer.alloc(cursor);
  plain.copy(out, 0, 0, t.metaInfoOffset);
  aes('aes-256-cbc', Buffer.from(key.erk, 'hex'), Buffer.from(key.riv, 'hex'), plain.subarray(t.metaInfoOffset, m), true).copy(out, t.metaInfoOffset);
  ctr(metaKey, metaIv, plain.subarray(m, t.info.header.headerLength)).copy(out, m);
  for (const b of blocks) b.data.copy(out, b.start);
  return out;
}
const alignUp = (v: number, a: number) => Math.ceil(v / a) * a;
