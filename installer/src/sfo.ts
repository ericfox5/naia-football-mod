// PARAM.SFO (PSF): read every value, and change string values in place. Buffers in, buffers out, no file access.
// Layout: magic "\0PSF", version, key table offset (u32 LE at 8), data table offset (u32 at 12), entry count (u32 at
// 16), then one 16-byte record per entry {u16 key offset, u16 format, u32 used length, u32 max length, u32 data offset}.
// Ported from the UFL mod's sfo.py.
const MAGIC = 0x00505346; // "\0PSF" read big-endian
const FMT_STRING = 0x0204, FMT_INT = 0x0404;

interface Entry { key: string; record: number; fmt: number; len: number; max: number; at: number }
function entries(b: Buffer): Entry[] {
  if (b.length < 20 || b.readUInt32BE(0) !== MAGIC) throw new Error('not a PARAM.SFO');
  const keyTab = b.readUInt32LE(8), dataTab = b.readUInt32LE(12), n = b.readUInt32LE(16), out: Entry[] = [];
  if (20 + n * 16 > b.length) throw new Error('PARAM.SFO: entry table is cut short');
  for (let i = 0; i < n; i++) {
    const record = 20 + i * 16, k = keyTab + b.readUInt16LE(record), end = b.indexOf(0, k);
    if (end < 0) throw new Error('PARAM.SFO: key table is cut short');
    const e = { key: b.toString('latin1', k, end), record, fmt: b.readUInt16LE(record + 2), len: b.readUInt32LE(record + 4), max: b.readUInt32LE(record + 8), at: dataTab + b.readUInt32LE(record + 12) };
    if (e.at + e.max > b.length) throw new Error(`PARAM.SFO: ${e.key} points past the end of the file`);
    out.push(e);
  }
  return out;
}

export function readSfo(b: Buffer): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const e of entries(b)) out[e.key] = e.fmt === FMT_INT ? b.readUInt32LE(e.at) : b.toString('utf8', e.at, e.at + e.len).replace(/\0+$/, '');
  return out;
}

/** A copy of the file with the given string values replaced. Each value must fit its key's reserved length. */
export function setSfoStrings(b: Buffer, values: Record<string, string>): Buffer {
  const out = Buffer.from(b), left = new Map(Object.entries(values));
  for (const e of entries(out)) {
    const v = left.get(e.key); if (v === undefined) continue;
    left.delete(e.key);
    const bytes = Buffer.from(v, 'utf8');
    if (e.fmt !== FMT_STRING) throw new Error(`PARAM.SFO: ${e.key} is not a string`);
    if (bytes.length + 1 > e.max) throw new Error(`PARAM.SFO: ${e.key} holds ${e.max - 1} bytes, "${v}" is ${bytes.length}`);
    out.fill(0, e.at, e.at + e.max); bytes.copy(out, e.at);
    out.writeUInt32LE(bytes.length + 1, e.record + 4);
  }
  if (left.size) throw new Error(`PARAM.SFO: no such key: ${[...left.keys()].join(', ')}`);
  return out;
}

/** Only the keys the file has (the update's PARAM.SFO has no LICENSE etc.; both have TITLE_ID and TITLE). */
export function retitle(b: Buffer, serial: string, title: string): Buffer {
  const have = readSfo(b), want: Record<string, string> = {};
  if ('TITLE_ID' in have) want.TITLE_ID = serial; else throw new Error('PARAM.SFO has no TITLE_ID');
  if ('TITLE' in have) want.TITLE = title;
  return setSfoStrings(b, want);
}
