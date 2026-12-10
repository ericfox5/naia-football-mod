// PS3 game save protection (PARAM.PFD): read and check the PFD, decrypt and encrypt its protected files, swap a file's
// contents and sign the PFD again. Ported from fcs-ps3-patcher src/pfd.mjs (same code, with types); layout as pfdtool
// 0.2.3 (flatz) and psdevwiki describe it.
//
//   PARAM.PFD  0x00 magic "PFDB", version (3 or 4); 0x10 header key (IV); 0x20 signature block (AES-128-CBC, syscon
//              manager key): bottom hash, top hash, hash key; 0x60 hash table, entries (0x110 bytes), bucket signatures
//   file key   AES-128-CBC decrypt (key: syscon manager key, IV: the first 16 bytes of the game's file hash key)
//   file data  per 16-byte block i: C = AES(k, P xor AES(k, i as a 64-bit big-endian counter)); zero padded to 16
//   file hash  HMAC-SHA1(file hash key, the stored, padded file)
//
// The PARAM.SFO entry also carries hashes keyed by the console and the account; those are only kept, never computed,
// so a re-signed save stays exactly as valid on its console as the save it came from. No key is in this file.
import crypto from 'node:crypto';

export interface SaveKeys { sysconManagerKey: Buffer; keygenKey: Buffer; secureFileId: Buffer }
const ENTRY = 0x110, HT = 0x60;
const aesCbc = (key: Buffer, iv: Buffer, data: Buffer, encrypt: boolean) => {
  const c = encrypt ? crypto.createCipheriv('aes-128-cbc', key, iv) : crypto.createDecipheriv('aes-128-cbc', key, iv); c.setAutoPadding(false);
  return Buffer.concat([c.update(data), c.final()]);
};
const hmac = (key: Buffer, ...parts: Buffer[]) => { const h = crypto.createHmac('sha1', key); for (const p of parts) h.update(p); return h.digest(); };

export function fileHashKey(secureFileId: Buffer): Buffer {
  if (secureFileId.length !== 16) throw new Error('secure file id must be 16 bytes');
  const k = Buffer.alloc(20);
  for (let i = 0, j = 0; i < 20; i++) k[i] = i === 1 ? 11 : i === 2 ? 15 : i === 5 ? 14 : i === 8 ? 10 : secureFileId[j++]!;
  return k;
}

export class Pfd {
  readonly b: Buffer; readonly keys: SaveKeys; readonly version: number; readonly headerKey: Buffer;
  bottom: Buffer; top: Buffer; readonly hashKey: Buffer; readonly pad: Buffer; readonly realKey: Buffer;
  readonly capacity: number; readonly reserved: number; readonly et: number; readonly st: number; readonly fileKeyHash: Buffer;
  constructor(raw: Buffer, keys: SaveKeys) {
    this.b = Buffer.from(raw); this.keys = keys;
    if (this.b.length < HT + 24 || this.b.readBigUInt64BE(0) !== 0x50464442n) throw new Error('PARAM.PFD is not a save protection file');
    this.version = Number(this.b.readBigUInt64BE(8));
    if (this.version !== 3 && this.version !== 4) throw new Error(`unknown PARAM.PFD version ${this.version}`);
    this.headerKey = this.b.subarray(0x10, 0x20);
    const sig = aesCbc(keys.sysconManagerKey, this.headerKey, this.b.subarray(0x20, 0x60), false);
    this.bottom = sig.subarray(0, 20); this.top = sig.subarray(20, 40); this.hashKey = sig.subarray(40, 60); this.pad = sig.subarray(60, 64);
    this.realKey = this.version === 4 ? hmac(keys.keygenKey, this.hashKey) : this.hashKey;
    this.capacity = Number(this.b.readBigUInt64BE(HT)); this.reserved = Number(this.b.readBigUInt64BE(HT + 8));
    this.et = HT + 24 + this.capacity * 8; this.st = this.et + this.reserved * ENTRY;
    if (!this.capacity || this.st + this.capacity * 20 > this.b.length) throw new Error('PARAM.PFD is damaged (table sizes)');
    this.fileKeyHash = fileHashKey(keys.secureFileId);
  }
  private bucketHead(i: number) { return Number(this.b.readBigUInt64BE(HT + 24 + i * 8)); }
  entryOffset(i: number) { return this.et + i * ENTRY; }
  private entryName(i: number) { const o = this.entryOffset(i) + 8, z = this.b.indexOf(0, o); return this.b.toString('latin1', o, z < 0 || z > o + 65 ? o + 65 : z); }
  entries(): Map<string, number> {
    const out = new Map<string, number>();
    for (let i = 0; i < this.reserved; i++) { const n = this.entryName(i); if (n) out.set(n, i); }
    return out;
  }
  entry(name: string): number { const i = this.entries().get(name); if (i === undefined) throw new Error(`the save has no ${name} in its PARAM.PFD`); return i; }
  private fileSize(i: number) { return Number(this.b.readBigUInt64BE(this.entryOffset(i) + 0x108)); }
  private hashOffset(i: number, k = 0) { return this.entryOffset(i) + 8 + 65 + 7 + 64 + k * 20; }
  private calcSignature(bucket: number) {
    const h = crypto.createHmac('sha1', this.realKey); let e = this.bucketHead(bucket), n = 0;
    while (e < this.reserved) {
      const o = this.entryOffset(e);
      h.update(this.b.subarray(o + 8, o + 73)); h.update(this.b.subarray(o + 80, o + ENTRY));
      e = Number(this.b.readBigUInt64BE(o));
      if (++n > this.reserved) throw new Error('PARAM.PFD is damaged (entry chain loops)');
    }
    return h.digest();
  }
  private storedSignature(i: number) { return this.b.subarray(this.st + i * 20, this.st + i * 20 + 20); }
  private calcTop() { return hmac(this.realKey, this.b.subarray(HT, this.et)); }
  private calcBottom() { return hmac(this.realKey, this.b.subarray(this.st, this.st + this.capacity * 20)); }
  verify(): { top: boolean; bottom: boolean; badSignatures: number[] } {
    const bad: number[] = [];
    for (let i = 0; i < this.capacity; i++) if (!this.calcSignature(i).equals(this.storedSignature(i))) bad.push(i);
    return { top: this.calcTop().equals(this.top), bottom: this.calcBottom().equals(this.bottom), badSignatures: bad };
  }
  fileHashOk(name: string, stored: Buffer): boolean { const o = this.hashOffset(this.entry(name)); return hmac(this.fileKeyHash, stored).equals(this.b.subarray(o, o + 20)); }
  private fileKey(i: number) {
    const o = this.entryOffset(i) + 80;
    return aesCbc(this.keys.sysconManagerKey, this.fileKeyHash.subarray(0, 16), this.b.subarray(o, o + 64), false).subarray(0, 16);
  }
  decryptFile(name: string, stored: Buffer): Buffer {
    const i = this.entry(name), size = this.fileSize(i);
    if (stored.length % 16 || stored.length < size) throw new Error(`${name} does not have the size PARAM.PFD gives it`);
    return fileCipher(this.fileKey(i), stored, false).subarray(0, size);
  }
  /** Encrypts `plain` with the file's key, records its size and hash; returns the bytes to store. */
  replaceFile(name: string, plain: Buffer): Buffer {
    const i = this.entry(name), padded = Buffer.alloc(Math.ceil(plain.length / 16) * 16);
    plain.copy(padded);
    const stored = fileCipher(this.fileKey(i), padded, true);
    hmac(this.fileKeyHash, stored).copy(this.b, this.hashOffset(i));
    this.b.writeBigUInt64BE(BigInt(plain.length), this.entryOffset(i) + 0x108);
    return stored;
  }
  /** Every bucket signature, the top and bottom hashes, the header signature block (same header key and hash key). */
  resign(): Buffer {
    for (let i = 0; i < this.capacity; i++) this.calcSignature(i).copy(this.b, this.st + i * 20);
    this.top = this.calcTop(); this.bottom = this.calcBottom();
    aesCbc(this.keys.sysconManagerKey, this.headerKey, Buffer.concat([this.bottom, this.top, this.hashKey, this.pad]), true).copy(this.b, 0x20);
    return Buffer.from(this.b);
  }
}

export function fileCipher(key: Buffer, data: Buffer, encrypt: boolean): Buffer {
  if (data.length % 16) throw new Error('protected file data must be a multiple of 16 bytes');
  const counters = Buffer.alloc(data.length);
  for (let i = 0; i < data.length / 16; i++) counters.writeBigUInt64BE(BigInt(i), i * 16);
  const ecb = (enc: boolean, d: Buffer) => { const c = enc ? crypto.createCipheriv('aes-128-ecb', key, null) : crypto.createDecipheriv('aes-128-ecb', key, null); c.setAutoPadding(false); return Buffer.concat([c.update(d), c.final()]); };
  const mask = ecb(true, counters);
  if (encrypt) { const x = Buffer.from(data); for (let i = 0; i < x.length; i++) x[i]! ^= mask[i]!; return ecb(true, x); }
  const x = ecb(false, data); for (let i = 0; i < x.length; i++) x[i]! ^= mask[i]!; return x;
}
