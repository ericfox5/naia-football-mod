// PS3_DISC.SFB: the disc folder's own id card. A PS3 (webMAN / the GAMES folder) reads the title id from here; with
// the disc's "BLUS-31159" the console treated the copy as NCAA Football 14 (2026-12-01). Layout: ".SFB", version, then
// 0x20-byte key records {key[16], offset u32, length u32} from 0x20; TITLE_ID's value is "BLUS-31159" (dash after 4).
const MAGIC = '.SFB';

function records(b: Buffer): { key: string; at: number; len: number }[] {
  if (b.length < 0x60 || b.toString('latin1', 0, 4) !== MAGIC) throw new Error('not a PS3_DISC.SFB file');
  const out = [];
  for (let r = 0x20; r + 0x20 <= 0x200; r += 0x20) {
    const key = b.toString('latin1', r, r + 0x10).replace(/\0+$/, '');
    if (!key) break;
    const at = b.readUInt32BE(r + 0x10), len = b.readUInt32BE(r + 0x14);
    if (at + len > b.length) throw new Error(`PS3_DISC.SFB: ${key} points past the end of the file`);
    out.push({ key, at, len });
  }
  return out;
}
export function sfbTitleId(b: Buffer): string {
  const r = records(b).find((x) => x.key === 'TITLE_ID');
  if (!r) throw new Error('PS3_DISC.SFB has no TITLE_ID');
  return b.toString('latin1', r.at, r.at + r.len).replace(/\0+$/, '');
}
/** A copy with TITLE_ID set to the new id, written like the disc's ("DIII-00026"). */
export function setSfbTitleId(b: Buffer, titleId: string): Buffer {
  if (!/^[A-Z]{4}[0-9]{5}$/.test(titleId)) throw new Error(`title id ${titleId} must be 4 letters and 5 digits`);
  const r = records(b).find((x) => x.key === 'TITLE_ID');
  if (!r) throw new Error('PS3_DISC.SFB has no TITLE_ID');
  const v = `${titleId.slice(0, 4)}-${titleId.slice(4)}`;
  if (v.length > r.len) throw new Error('PS3_DISC.SFB: TITLE_ID field is too short');
  const out = Buffer.from(b);
  out.fill(0, r.at, r.at + r.len); out.write(v, r.at, 'latin1');
  return out;
}
