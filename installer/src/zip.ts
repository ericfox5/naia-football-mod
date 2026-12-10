// A small read-only zip reader (no extraction to disk): the release ships the large payloads (uniforms, fields) as
// D3-Football-data.zip next to the exe, and the installer reads each file out of it when it needs it.
// Supports what build.mjs writes: stored or deflated entries, zip64 not needed (archive and entries under 4 GB).
import fs from 'node:fs';
import { inflateRawSync, crc32 } from 'node:zlib';

interface ZipEntry { name: string; method: number; csize: number; usize: number; crc: number; localOff: number }
export class ZipFile {
  readonly entries = new Map<string, ZipEntry>();
  private readonly fd: number;
  readonly file: string;
  constructor(file: string) {
    this.file = file;
    this.fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(this.fd).size, tail = Math.min(size, 65557), buf = Buffer.alloc(tail);
    fs.readSync(this.fd, buf, 0, tail, size - tail);
    const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) throw new Error(`${file}: not a zip file`);
    const count = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12), cdOff = buf.readUInt32LE(eocd + 16);
    if (cdOff === 0xffffffff || count === 0xffff) throw new Error(`${file}: zip64 is not supported`);
    const cd = Buffer.alloc(cdSize); fs.readSync(this.fd, cd, 0, cdSize, cdOff);
    for (let p = 0, i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error(`${file}: broken central directory`);
      const method = cd.readUInt16LE(p + 10), crc = cd.readUInt32LE(p + 16), csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
      const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32), localOff = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nl).replace(/\\/g, '/');
      if (!name.endsWith('/')) this.entries.set(name, { name, method, csize, usize, crc, localOff });
      p += 46 + nl + xl + cl;
    }
  }
  has(name: string): boolean { return this.entries.has(name.replace(/\\/g, '/')); }
  read(name: string): Buffer {
    const e = this.entries.get(name.replace(/\\/g, '/'));
    if (!e) throw new Error(`${this.file}: no ${name}`);
    const h = Buffer.alloc(30); fs.readSync(this.fd, h, 0, 30, e.localOff);
    if (h.readUInt32LE(0) !== 0x04034b50) throw new Error(`${this.file}: broken entry ${name}`);
    const data = Buffer.alloc(e.csize); fs.readSync(this.fd, data, 0, e.csize, e.localOff + 30 + h.readUInt16LE(26) + h.readUInt16LE(28));
    const out = e.method === 0 ? data : e.method === 8 ? inflateRawSync(data) : null;
    if (!out) throw new Error(`${this.file}: ${name} uses compression method ${e.method}`);
    if (out.length !== e.usize || crc32(out) >>> 0 !== e.crc >>> 0) throw new Error(`${this.file}: ${name} is damaged (size or CRC)`);
    return out;
  }
  close(): void { fs.closeSync(this.fd); }
}

/** Writes a zip of `files` (name in the zip -> file on disk): deflated when that is smaller, else stored. No zip64:
 *  refuses archives or entries over 4 GB and more than 65,534 files. */
export async function writeZip(out: string, files: { name: string; file: string }[]): Promise<void> {
  const { deflateRawSync } = await import('node:zlib');
  const fd = fs.openSync(out, 'w'); let off = 0; const central: Buffer[] = [];
  const put = (b: Buffer) => { fs.writeSync(fd, b, 0, b.length, off); off += b.length; };
  try {
    if (files.length > 0xfffe) throw new Error('too many files for a zip without zip64');
    for (const f of files) {
      const name = Buffer.from(f.name, 'utf8'), data = fs.readFileSync(f.file), crc = crc32(data) >>> 0, packed = deflateRawSync(data, { level: 6 });
      const stored = packed.length >= data.length, body = stored ? data : packed, method = stored ? 0 : 8;
      if (off + body.length > 0xfffffff0) throw new Error('the zip would need zip64 (over 4 GB)');
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(method, 8); local.writeUInt16LE(0x21, 12);
      local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
      const at = off; put(local); put(name); put(body);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(method, 10); c.writeUInt16LE(0x21, 14);
      c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
      central.push(Buffer.concat([c, name]));
    }
    const cdStart = off; for (const c of central) put(c);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(off - cdStart, 12); end.writeUInt32LE(cdStart, 16);
    put(end);
  } finally { fs.closeSync(fd); }
}
