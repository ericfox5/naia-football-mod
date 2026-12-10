// NPD/EDAT files (version 3, free licence 3, flags 0x0C), as NCAA Football 14 checks them in its DLC folders.
//
// Why: on a real PS3 the game's DLC scan (MixAndMatchMgr, EBOOT 0x57db0) opens a DLC folder only after one file in it
// passes sceNpDrmIsAvailable(klicensee, path), and then reads the folder's other files as plain loose files. The FCS
// mod's uniform folders pass with their .edat files; the D3/D2 folders are plain files, so each one gets one small
// licence .edat made here. The klicensee is the game's own (read from the user's EBOOT at 0x1c80259), the EDAT keys
// come from the build (not in git). Format as RPCS3's Crypto/unedat.cpp (check_data, validate_npd_hashes) and
// make_npdata: re-encrypting the FCS mod's EWUXXX_GLOVES_2022_BLACK_BIG.ast.edat from its plaintext gives the same
// bytes (test/ps3.test.ts), and that file is what the console accepted on 2026-12-02. Both ECDSA signatures are left
// zero, as in that file.
import { createCipheriv, createDecipheriv } from 'node:crypto';

export interface EdatKeys { EDAT_KEY_0: Buffer; NP_OMAC_KEY_2: Buffer; NP_OMAC_KEY_3: Buffer }
const ZERO16 = Buffer.alloc(16);
const ecb = (key: Buffer, d: Buffer) => { const c = createCipheriv('aes-128-ecb', key, null); c.setAutoPadding(false); return Buffer.concat([c.update(d), c.final()]); };
const cbcEnc = (key: Buffer, iv: Buffer, d: Buffer) => { const c = createCipheriv('aes-128-cbc', key, iv); c.setAutoPadding(false); return Buffer.concat([c.update(d), c.final()]); };
const cbcDec = (key: Buffer, iv: Buffer, d: Buffer) => { const c = createDecipheriv('aes-128-cbc', key, iv); c.setAutoPadding(false); return Buffer.concat([c.update(d), c.final()]); };
const xor = (a: Buffer, b: Buffer) => { const o = Buffer.alloc(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i]! ^ b[i]!; return o; };

/** AES-CMAC (RFC 4493). */
export function cmac(key: Buffer, msg: Buffer): Buffer {
  const dbl = (b: Buffer) => { const o = Buffer.alloc(16); let c = 0; for (let i = 15; i >= 0; i--) { const v = (b[i]! << 1) | c; o[i] = v & 255; c = b[i]! >> 7; } if (b[0]! & 0x80) o[15]! ^= 0x87; return o; };
  const L = ecb(key, ZERO16), K1 = dbl(L), K2 = dbl(K1);
  const n = Math.max(1, Math.ceil(msg.length / 16)), complete = msg.length > 0 && msg.length % 16 === 0;
  let last = Buffer.alloc(16);
  if (complete) last = xor(msg.subarray((n - 1) * 16), K1);
  else { msg.copy(last, 0, (n - 1) * 16); last[msg.length - (n - 1) * 16] = 0x80; last = xor(last, K2); }
  let x = Buffer.alloc(16);
  for (let i = 0; i < n - 1; i++) x = ecb(key, xor(x, msg.subarray(i * 16, i * 16 + 16)));
  return ecb(key, xor(x, last));
}

const FLAGS = 0x0c, BLOCK = 0x4000;
const blockKey = (k: EdatKeys, klic: Buffer, devHash: Buffer, i: number) => {
  const b = Buffer.alloc(16); devHash.copy(b, 0, 0, 12); b.writeUInt32BE(i, 12);
  return cbcDec(k.EDAT_KEY_0, ZERO16, ecb(klic, b)); // flag 0x08: the block key is wrapped with EDAT_KEY_0
};
const titleHash = (k: EdatKeys, contentId30: Buffer, fileName: string) => cmac(k.NP_OMAC_KEY_3, Buffer.concat([contentId30, Buffer.from(fileName, 'latin1')]));
const devHash = (k: EdatKeys, header60: Buffer, klic: Buffer) => cmac(xor(klic, k.NP_OMAC_KEY_2), header60);

export interface EdatOptions { plain: Buffer; klic: Buffer; contentId: string; fileName: string; digest: Buffer; footer: Buffer }
/** An EDAT for `plain`, bound to `fileName` (the name it will have on disk) and `contentId`. */
export function encryptEdat(k: EdatKeys, o: EdatOptions): Buffer {
  if (o.klic.length !== 16 || o.digest.length !== 16) throw new Error('klicensee and digest are 16 bytes');
  if (o.contentId.length > 0x30) throw new Error('content id too long');
  if (!o.plain.length) throw new Error('an EDAT needs at least one byte');
  const blocks = Math.ceil(o.plain.length / BLOCK), dataStart = 0x100 + blocks * 0x10;
  const lastLen = o.plain.length - (blocks - 1) * BLOCK, total = dataStart + (blocks - 1) * BLOCK + ((lastLen + 15) & ~15);
  const out = Buffer.alloc(total);
  out.write('NPD\0', 0, 'latin1'); out.writeUInt32BE(3, 4); out.writeUInt32BE(3, 8); out.writeUInt32BE(0, 0x0c);
  out.write(o.contentId, 0x10, 'latin1'); o.digest.copy(out, 0x40);
  titleHash(k, out.subarray(0x10, 0x40), o.fileName).copy(out, 0x50);
  devHash(k, out.subarray(0, 0x60), o.klic).copy(out, 0x60);
  out.writeUInt32BE(FLAGS, 0x80); out.writeUInt32BE(BLOCK, 0x84); out.writeBigUInt64BE(BigInt(o.plain.length), 0x88);
  const dh = out.subarray(0x60, 0x70);
  for (let i = 0; i < blocks; i++) {
    const len = i === blocks - 1 ? lastLen : BLOCK, p = Buffer.alloc((len + 15) & ~15);
    o.plain.copy(p, 0, i * BLOCK, i * BLOCK + len);
    const key = blockKey(k, o.klic, dh, i), enc = cbcEnc(key, o.digest, p);
    enc.copy(out, dataStart + i * BLOCK);
    cmac(key, enc).copy(out, 0x100 + i * 16);
  }
  const hk = cbcDec(k.EDAT_KEY_0, ZERO16, o.klic);
  cmac(hk, out.subarray(0x100, dataStart)).copy(out, 0x90);
  cmac(hk, out.subarray(0, 0xa0)).copy(out, 0xa0);
  return Buffer.concat([out, o.footer]);
}

export interface EdatCheck { contentId: string; checks: Record<'titleHash' | 'devHash' | 'headerHash' | 'metaHash' | 'blockHashes', boolean>; plain: Buffer; footer: Buffer; digest: Buffer }
/** Reads an EDAT back the way RPCS3 validates one (every hash), and decrypts it. */
export function decryptEdat(k: EdatKeys, buf: Buffer, klic: Buffer, fileName: string): EdatCheck {
  if (buf.length < 0x100 || buf.toString('latin1', 0, 4) !== 'NPD\0') throw new Error('not an NPD file');
  const version = buf.readUInt32BE(4), flags = buf.readUInt32BE(0x80), blockSize = buf.readUInt32BE(0x84), size = Number(buf.readBigUInt64BE(0x88));
  if (version !== 3 || flags !== FLAGS || blockSize !== BLOCK) throw new Error(`EDAT version ${version} flags 0x${flags.toString(16)} block 0x${blockSize.toString(16)} not handled`);
  const blocks = Math.ceil(size / BLOCK), dataStart = 0x100 + blocks * 16, digest = buf.subarray(0x40, 0x50), dh = buf.subarray(0x60, 0x70);
  const hk = cbcDec(k.EDAT_KEY_0, ZERO16, klic), meta = buf.subarray(0x100, dataStart);
  const checks = {
    titleHash: titleHash(k, buf.subarray(0x10, 0x40), fileName).equals(buf.subarray(0x50, 0x60)),
    devHash: devHash(k, buf.subarray(0, 0x60), klic).equals(dh),
    headerHash: cmac(hk, buf.subarray(0, 0xa0)).equals(buf.subarray(0xa0, 0xb0)),
    metaHash: cmac(hk, meta).equals(buf.subarray(0x90, 0xa0)),
    blockHashes: true,
  };
  const parts: Buffer[] = []; let at = dataStart;
  for (let i = 0; i < blocks; i++) {
    const len = i === blocks - 1 ? size - i * BLOCK : BLOCK, padded = (len + 15) & ~15, enc = buf.subarray(at, at + padded);
    if (enc.length !== padded) throw new Error('truncated EDAT');
    const key = blockKey(k, klic, dh, i);
    if (!cmac(key, enc).equals(meta.subarray(i * 16, i * 16 + 16))) checks.blockHashes = false;
    parts.push(cbcDec(key, digest, enc).subarray(0, len)); at += padded;
  }
  return { contentId: buf.toString('latin1', 0x10, 0x40).replace(/\0+$/, ''), checks, plain: Buffer.concat(parts), footer: buf.subarray(at), digest: Buffer.from(digest) };
}
export const edatOk = (c: EdatCheck) => Object.values(c.checks).every(Boolean);
