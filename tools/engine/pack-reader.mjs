// Random-access reader over a 14Forever pack (14Forever Installer.exe + 14Forever.data), read-only: the build PC's
// reference for the files a 14Forever install has. Used by make-delta.mjs and verify-delta.mjs only; nothing here
// goes into an installer. After football-sim-project spike/blaze/private/14forever-analysis/scripts/pack.mjs.
import fs from 'node:fs'; import crypto from 'node:crypto';
export function openPack(exe, pack) {
  const ex = fs.readFileSync(exe); const o = 0x5f2119 - 0x400000 - 0x19b000 + 0x199e00;
  const secHex = ex.subarray(o, o + 64).toString('latin1'); if (!/^[0-9a-f]{64}$/.test(secHex)) throw new Error('pack secret not found');
  const secret = Buffer.from(secHex, 'hex'); const fd = fs.openSync(pack, 'r');
  const hdr = Buffer.alloc(64); fs.readSync(fd, hdr, 0, 64, 0);
  const dataLen = Number(hdr.readBigUInt64LE(24)), idxLen = Number(hdr.readBigUInt64LE(32));
  const mk = (nonce) => { const key = crypto.createHash('sha256').update(Buffer.concat([Buffer.from('14Forever pack key v1'), secret, nonce])).digest().subarray(0, 16);
    const iv0 = crypto.createHash('sha256').update(Buffer.concat([Buffer.from('14Forever pack iv v1'), nonce])).digest().subarray(0, 16);
    return (off) => { const blk = BigInt(Math.floor(off / 16)); const iv = Buffer.alloc(16); let v = ((iv0.readBigUInt64BE(0) << 64n) | iv0.readBigUInt64BE(8)) + blk; v &= (1n << 128n) - 1n; iv.writeBigUInt64BE(v >> 64n, 0); iv.writeBigUInt64BE(v & 0xffffffffffffffffn, 8);
      const c = crypto.createDecipheriv('aes-128-ctr', key, iv); const skip = off % 16; if (skip) c.update(Buffer.alloc(skip)); return c; }; };
  const idxRaw = Buffer.alloc(idxLen); fs.readSync(fd, idxRaw, 0, idxLen, 64 + dataLen);
  let at, idx;
  outer: for (const nonce of [hdr.subarray(8, 24), hdr.subarray(8, 40), hdr.subarray(0, 64), hdr.subarray(8, 16)]) for (const base of [64 + dataLen, dataLen, 0]) { const a = mk(nonce); if (a(base).update(idxRaw.subarray(0, 64))[0] === 0x7b) { at = a; idx = a(base).update(idxRaw); break outer; } }
  if (!idx) throw new Error('pack index not readable'); const j = JSON.parse(idx.toString());
  const files = new Map(j.manifest.files.map((f, i) => [`${f.root}/${f.path}`, { ...f, offset: j.offsets[i] }]));
  return { files, reader(name) { const f = files.get(name); if (!f) throw new Error(`not in the pack: ${name}`);
    return { size: f.size, sha256: f.sha256, read(off, len, into) { const b = into ?? Buffer.alloc(len); let g = 0; while (g < len) { const n = fs.readSync(fd, b, g, len - g, 64 + f.offset + off + g); if (!n) throw new Error('short read'); g += n; } const p = at(f.offset + off).update(b.subarray(0, len)); p.copy(b, 0); return b.subarray(0, len); } }; } };
}
