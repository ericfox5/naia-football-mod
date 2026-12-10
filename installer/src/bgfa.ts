// BGFA 1.05 containers: the game archives (qkl_*.ast) and the bigfiles stored inside them (the logo bigfile).
// Ported from football-sim-project bridge/src/archive-entry.ts (entry rewrite / append + TOC repoint) and
// bridge/src/swap/logos.ts (logo bigfile), with these differences:
//   - one TOC reader for both levels, taking the flag width from the header (2 bytes in the archives, 1 in the logo
//     bigfile) instead of assuming it;
//   - it only ever works on the D3 COPY's archives (the caller passes the path), never on the user's game;
//   - backups go to a folder the caller picks: the original entry bytes, the TOC record before and after, and the
//     archive's length before, in <backupDir>/manifest.json.
// Header: "BGFA1.05", u32 count at 12, TOC offset at 16, TOC size at 24, prefix words at 40, name width at 44, and one
// byte each at 33..38: flags width - 1 (33), hash width (34), offset width (35), csize width (36), usize - csize width
// (37), offset shift (38: the stored offset is the real offset >> shift). A record is flags, hash, offset >> shift,
// csize, usize - csize, name, little endian. Seen: game archives and the team logo bigfile 4/4/4 with shift 0; the
// conference logo bigfile offset 2 / csize 2 / delta 2, shift 3; the title-game logo bigfile 3 / 2 / 3, shift 3
// (see tools/conference/bgfa.py). Until 2026-11-30 this file read bytes 36 and 37 the other way round and ignored the
// shift, which only worked because every file it met had equal widths and shift 0.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { ID } from './division.ts';

export const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
export const hex16 = (h: bigint) => h.toString(16).padStart(16, '0');

export interface Widths { flagsW: number; hashW: number; offW: number; csW: number; usW: number; nw: number; shift: number }
export interface Rec { index: number; hash: bigint; off: number; csize: number; usize: number; recOff: number; name?: string }
export interface Toc { count: number; tocOff: number; tocSize: number; widths: Widths; rec: number; entries: Rec[] }

/** Parses the TOC from a buffer that holds at least the header and the TOC (offsets are relative to the buffer). */
export function parseToc(b: Uint8Array): Toc {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (buf.length < 64 || buf.toString('latin1', 0, 8) !== 'BGFA1.05') throw new Error('not a BGFA 1.05 container');
  const count = buf.readUInt32LE(12), tocOff = buf.readUInt32LE(16), tocSize = buf.readUInt32LE(24);
  const pw = buf.readUInt32LE(40), nw = buf.readUInt32LE(44);
  const widths: Widths = { flagsW: buf[33]! + 1, hashW: buf[34]!, offW: buf[35]!, csW: buf[36]!, usW: buf[37]!, shift: buf[38]!, nw };
  const rec = widths.flagsW + widths.hashW + widths.offW + widths.csW + widths.usW + nw;
  if (widths.shift > 16) throw new Error(`offset shift ${widths.shift} is not plausible`);
  if (tocOff + tocSize > buf.length) throw new Error(`TOC (${tocOff}+${tocSize}) runs past the ${buf.length} bytes read`);
  const num = (p: number, w: number) => { let v = 0n; for (let i = w - 1; i >= 0; i--) v = (v << 8n) | BigInt(buf[p + i]!); return v; };
  const entries: Rec[] = [];
  for (let k = 0, p = tocOff + pw * 4; k < count && p + rec <= tocOff + tocSize; k++, p += rec) {
    let q = p + widths.flagsW; const hash = num(q, widths.hashW); q += widths.hashW;
    const off = Number(num(q, widths.offW)) * 2 ** widths.shift; q += widths.offW; const csize = Number(num(q, widths.csW)); q += widths.csW;
    const usize = csize + Number(num(q, widths.usW)); q += widths.usW;
    let name: string | undefined; if (nw) { let e = q; while (e < q + nw && buf[e]) e++; name = buf.toString('latin1', q, e); }
    entries.push({ index: k, hash, off, csize, usize, recOff: p, ...(name !== undefined ? { name } : {}) });
  }
  return { count, tocOff, tocSize, widths, rec, entries };
}
/** A copy of a TOC record with new offset / csize / usize. The offset must be a multiple of 1 << shift. */
export function recordWith(record: Buffer, w: Widths, off: number, csize: number, usize: number): Buffer {
  const out = Buffer.from(record), unit = 2 ** w.shift;
  if (off % unit) throw new Error(`offset ${off} is not a multiple of ${unit} (offset shift ${w.shift})`);
  const put = (o: number, n: number, v: number, what: string) => { if (v < 0 || v >= 2 ** (8 * n)) throw new Error(`${what} ${v} does not fit a ${n}-byte TOC field`); for (let i = 0; i < n; i++) out[o + i] = Math.floor(v / 2 ** (8 * i)) & 255; };
  const o = w.flagsW + w.hashW;
  put(o, w.offW, off / unit, 'offset'); put(o + w.offW, w.csW, csize, 'csize'); put(o + w.offW + w.csW, w.usW, usize - csize, 'usize - csize');
  return out;
}
/** Where the next stream goes when appended to a bigfile: 16-aligned, and on a multiple of 1 << shift. */
export const appendOffset = (length: number, w: Widths) => { const a = Math.max(16, 2 ** w.shift); return Math.ceil(length / a) * a; };
/** Appends `stream` to bigfile `big` and points slot `r` at it; returns the new bigfile (the TOC is inside `big`). */
export function putStream(big: Buffer, toc: Toc, r: Rec, stream: Buffer, usize: number): Buffer {
  const at = appendOffset(big.length, toc.widths);
  const rec = recordWith(big.subarray(r.recOff, r.recOff + toc.rec) as Buffer, toc.widths, at, stream.length, usize); // throws before anything changes
  const out = Buffer.concat([big, Buffer.alloc(at - big.length), stream]);
  rec.copy(out, r.recOff);
  toc.entries[r.index] = { ...r, off: at, csize: stream.length, usize };
  return out;
}
/** Bytes of bigfile `big` that no TOC record points at: the old streams putStream leaves behind. */
export function bigfileDeadBytes(big: Buffer): number {
  const toc = parseToc(big); const seen = new Set<number>(); let live = toc.tocOff + toc.tocSize;
  for (const e of toc.entries) if (e.csize && !seen.has(e.off)) { seen.add(e.off); live += e.csize; }
  return Math.max(0, big.length - live);
}
/** Bigfile `big` rebuilt with only its live streams: header and TOC, then each stream a record points at (in offset order,
 *  each at appendOffset), records repointed, everything else dropped. Read back before it is returned. Use it for a bigfile
 *  the game loads whole: it keeps the complete GAMEMODE bigfile of qkl_boot.ast in its DB memory pool, so every dead
 *  template copy there costs the dynasty that much memory (out-of-memory abort in the week sim, 2026-12-07). */
export function compactBigfile(big: Buffer): Buffer {
  const toc = parseToc(big), w = toc.widths; const head = Buffer.from(big.subarray(0, toc.tocOff + toc.tocSize));
  const parts: Buffer[] = [head]; let len = head.length; const moved = new Map<number, number>();
  for (const e of [...toc.entries].sort((a, b) => a.off - b.off)) {
    if (e.off + e.csize > big.length) throw new Error(`bigfile entry ${hex16(e.hash)} runs past the end`);
    let at = moved.get(e.off);
    if (at === undefined) {
      at = appendOffset(len, w); parts.push(Buffer.alloc(at - len), Buffer.from(big.subarray(e.off, e.off + e.csize))); len = at + e.csize;
      if (e.csize) moved.set(e.off, at);
    }
    recordWith(big.subarray(e.recOff, e.recOff + toc.rec) as Buffer, w, at, e.csize, e.usize).copy(head, e.recOff);
  }
  const out = Buffer.concat(parts); const back = parseToc(out);
  back.entries.forEach((r, i) => {
    const o = toc.entries[i]!;
    if (r.hash !== o.hash || r.csize !== o.csize || r.usize !== o.usize || !out.subarray(r.off, r.off + r.csize).equals(big.subarray(o.off, o.off + o.csize))) throw new Error(`compacted bigfile: entry ${hex16(o.hash)} does not read back`);
  });
  return out;
}
/** putStream, then compactBigfile: the slot gets the new stream and no dead copy stays behind. */
export function putStreamCompact(big: Buffer, toc: Toc, r: Rec, stream: Buffer, usize: number): Buffer {
  return compactBigfile(putStream(big, toc, r, stream, usize));
}

// ---- texture headers ---------------------------------------------------------------------------------------------------
// A DDS ("DDS ") or the game's p3R texture ("p3R"): height @12, width @16, mip count @28, fourcc @84.
export interface TexInfo { width: number; height: number; fourcc: string; mips: number }
export function texInfo(b: Uint8Array): TexInfo | null {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (buf.length < 128 || !(buf.toString('latin1', 0, 4) === 'DDS ' || buf.toString('latin1', 0, 3) === 'p3R')) return null;
  return { height: buf.readUInt32LE(12), width: buf.readUInt32LE(16), mips: buf.readUInt32LE(28) || 1, fourcc: buf.toString('latin1', 84, 88) };
}
/** Same size and format (what a slot must keep for the game to read new art in it). */
export const sameFormat = (a: TexInfo | null, b: TexInfo | null) => !!a && !!b && a.width === b.width && a.height === b.height && a.fourcc === b.fourcc;
export const texLabel = (t: TexInfo | null) => (t ? `${t.width}x${t.height} ${t.fourcc}` : 'not a texture');

// ---- archive files -----------------------------------------------------------------------------------------------
const readAt = (fd: number, off: number, len: number) => { const b = Buffer.alloc(len); let got = 0; while (got < len) { const n = fs.readSync(fd, b, got, len - got, off + got); if (!n) throw new Error(`short read at ${off + got}`); got += n; } return b; };
const writeAt = (fd: number, b: Buffer, off: number) => { let put = 0; while (put < b.length) put += fs.writeSync(fd, b, put, b.length - put, off + put); };
export function archiveToc(fd: number): Toc { const h = readAt(fd, 0, 64); if (h.toString('latin1', 0, 8) !== 'BGFA1.05') throw new Error('not a BGFA 1.05 archive'); return parseToc(readAt(fd, 0, h.readUInt32LE(16) + h.readUInt32LE(24))); }
const findEntry = (t: Toc, hash: bigint, file: string) => { const e = t.entries.find((x) => x.hash === hash); if (!e) throw new Error(`${path.basename(file)}: no entry ${hex16(hash)}`); return e; };

/** The entry's stored bytes and their sha256. */
export function readEntry(file: string, hash: bigint): { rec: Rec; bytes: Buffer; sha: string } {
  const fd = fs.openSync(file, 'r');
  try { const e = findEntry(archiveToc(fd), hash, file); const bytes = readAt(fd, e.off, e.csize); return { rec: e, bytes, sha: sha256(bytes) }; } finally { fs.closeSync(fd); }
}

export interface BackupItem {
  archive: string; entry: string; kind: 'in place' | 'appended'; offset: number; length: number; shaBefore: string; shaAfter: string; backupFile: string;
  recordOffset: number; recordBefore: string; recordAfter: string; fileLengthBefore: number; note?: string;
}
function addToManifest(backupDir: string, item: BackupItem) {
  fs.mkdirSync(backupDir, { recursive: true });
  const mf = path.join(backupDir, 'manifest.json');
  const m = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) as { created: string; tool: string; items: BackupItem[] } : { created: new Date().toISOString(), tool: ID.installerExe.replace(/\.exe$/i, ''), items: [] as BackupItem[] };
  m.items.push(item); fs.writeFileSync(mf, JSON.stringify(m, null, 1));
}
function saveOriginal(backupDir: string, name: string, bytes: Buffer): string {
  fs.mkdirSync(backupDir, { recursive: true });
  const f = path.join(backupDir, name);
  if (fs.existsSync(f)) throw new Error(`${f} exists; use a new backup folder`);
  fs.writeFileSync(f, bytes); return f;
}

export type EntryStatus = 'written' | 'already' | 'refused' | 'would write';
/** Puts `bytes` in place of the entry `hash` of archive `file`.
 *  - same stored length and size: rewritten in place, TOC record untouched;
 *  - shorter, with `shrinkInPlace`: written at the entry's own offset and the record's csize / usize set to the new
 *    lengths (the rest of the old slot stays as dead bytes);
 *  - otherwise: written at the end of the archive (16-aligned) and the record repointed; the old bytes stay where they
 *    were.
 *  `usize` is the entry's unpacked size when `bytes` is a compressed stream (default: stored as is).
 *  Refused when the entry's current bytes are not one of `replaces` (the originals this replacement was made for).
 *  The original stored bytes and the TOC record are backed up before anything is written; the result is read back. */
// `anyBase`: an entry that is not one of `replaces` (a base this payload was not built from) is replaced anyway when
// `accept(current stored bytes)` says it is the same kind of entry; the result then says baseDiffers.
export function replaceEntry(file: string, hash: bigint, bytes: Buffer, opts: { replaces: readonly string[]; backupDir: string; dry?: boolean; note?: string; usize?: number; shrinkInPlace?: boolean; anyBase?: boolean; accept?: (cur: Buffer, rec: Rec) => string | null }): { status: EntryStatus; note: string; how?: 'in place' | 'appended'; baseDiffers?: boolean } {
  const shaAfter = sha256(bytes), usize = opts.usize ?? bytes.length, fd = fs.openSync(file, opts.dry ? 'r' : 'r+');
  if (usize < bytes.length) throw new Error(`${path.basename(file)} ${hex16(hash)}: usize ${usize} is smaller than the ${bytes.length} stored bytes`);
  try {
    const t = archiveToc(fd), e = findEntry(t, hash, file), cur = readAt(fd, e.off, e.csize), shaBefore = sha256(cur);
    if (shaBefore === shaAfter && e.usize === usize) return { status: 'already', note: `already holds the new bytes (sha ${shaAfter.slice(0, 12)})` };
    let baseDiffers = false;
    if (!opts.replaces.map((x) => x.toLowerCase()).includes(shaBefore)) {
      const why = `holds sha ${shaBefore.slice(0, 12)}, not an original this replacement was made for (${opts.replaces.map((x) => x.slice(0, 12)).join(', ') || 'none listed'})`;
      if (!opts.anyBase) return { status: 'refused', note: why };
      const problem = opts.accept ? opts.accept(cur, e) : null;
      if (problem) return { status: 'refused', note: `${why}, and ${problem}` };
      baseDiffers = true;
    }
    const same = bytes.length === e.csize && usize === e.usize, inPlace = same || (!!opts.shrinkInPlace && bytes.length <= e.csize);
    const size = fs.fstatSync(fd).size, newOff = inPlace ? e.off : appendOffset(size, t.widths);
    const recordBefore = readAt(fd, e.recOff, t.rec), recordAfter = recordWith(recordBefore, t.widths, newOff, bytes.length, usize); // throws (nothing written) when it does not fit
    const how = same ? `rewritten in place at ${e.off} (${bytes.length} bytes)` : inPlace ? `written in place at ${e.off} (${bytes.length} of the slot's ${e.csize} bytes; record updated)` : `moved from ${e.off} (${e.csize} bytes) to the end of the archive at ${newOff} (${bytes.length} bytes)`;
    const tag = baseDiffers ? 'base differs, replacing the whole entry: ' : '';
    if (opts.dry) return { status: 'would write', note: tag + how, how: inPlace ? 'in place' : 'appended', baseDiffers };
    const backupFile = saveOriginal(opts.backupDir, `${path.basename(file)}.${hex16(hash)}.orig`, cur);
    addToManifest(opts.backupDir, { archive: file, entry: hex16(hash), kind: inPlace ? 'in place' : 'appended', offset: e.off, length: e.csize, shaBefore, shaAfter, backupFile, recordOffset: e.recOff, recordBefore: recordBefore.toString('hex'), recordAfter: recordAfter.toString('hex'), fileLengthBefore: size, ...(opts.note ? { note: opts.note } : {}) });
    const putBack = () => { writeAt(fd, recordBefore, e.recOff); if (inPlace) writeAt(fd, cur, e.off); fs.ftruncateSync(fd, size); };
    if (inPlace) writeAt(fd, bytes, e.off);
    else { if (newOff > size) writeAt(fd, Buffer.alloc(newOff - size), size); writeAt(fd, bytes, newOff); }
    if (!recordAfter.equals(recordBefore)) writeAt(fd, recordAfter, e.recOff);
    const now = findEntry(archiveToc(fd), hash, file);
    if (now.off !== newOff || now.csize !== bytes.length || now.usize !== usize || sha256(readAt(fd, now.off, now.csize)) !== shaAfter) {
      putBack();
      throw new Error(`${path.basename(file)}: entry ${hex16(hash)} did not read back; the original bytes, record and length were put back`);
    }
    return { status: 'written', note: tag + how, how: inPlace ? 'in place' : 'appended', baseDiffers };
  } finally { fs.closeSync(fd); }
}

// ---- bigfiles stored in an archive (logo bigfiles) --------------------------------------------------------------------
const ddsOf = (raw: Uint8Array) => (raw[0] === 0x78 ? inflateSync(raw) : Buffer.from(raw));
const ddsSha = (raw: Uint8Array) => sha256(ddsOf(raw));
/** A stored bigfile entry of an archive, read (and parsed) for changes. */
export function readBigfile(file: string, hash: bigint): { bytes: Buffer; sha: string; toc: Toc } {
  const r = readEntry(file, hash);
  if (r.rec.csize !== r.rec.usize) throw new Error(`${path.basename(file)}: bigfile ${hex16(hash)} is stored compressed`);
  return { bytes: r.bytes, sha: r.sha, toc: parseToc(r.bytes) };
}
/** One DDS stream of a bigfile (inflated). */
export const slotDds = (big: Buffer, r: Rec) => ddsOf(big.subarray(r.off, r.off + r.csize));

/** Writes a grown bigfile `big` back as archive entry `hash`: at the end of the archive (in place when the entry is
 *  already the last thing in it, after backing its old bytes up), the archive's TOC record repointed, read back. */
export function writeBigfile(file: string, hash: bigint, big: Buffer, opts: { backupDir: string; dry?: boolean; note?: string }): string {
  const fd = fs.openSync(file, opts.dry ? 'r' : 'r+');
  try {
    const outer = archiveToc(fd), e = findEntry(outer, hash, file), orig = readAt(fd, e.off, e.csize);
    const size = fs.fstatSync(fd).size, atEnd = e.off + e.csize === size, newOff = atEnd ? e.off : appendOffset(size, outer.widths);
    const recordBefore = readAt(fd, e.recOff, outer.rec), recordAfter = recordWith(recordBefore, outer.widths, newOff, big.length, big.length);
    const where = `${big.length}-byte bigfile at ${newOff}${atEnd ? ' (in place: it was already at the end of the archive)' : ' (end of the archive)'}`;
    if (opts.dry) return `would write a ${where}`;
    const backupFile = atEnd ? saveOriginal(opts.backupDir, `${path.basename(file)}.${hex16(hash)}.orig`, orig) : '';
    addToManifest(opts.backupDir, { archive: file, entry: hex16(hash), kind: 'appended', offset: e.off, length: e.csize, shaBefore: sha256(orig), shaAfter: sha256(big), backupFile, recordOffset: e.recOff, recordBefore: recordBefore.toString('hex'), recordAfter: recordAfter.toString('hex'), fileLengthBefore: size, note: `${opts.note ? `${opts.note}; ` : ''}${atEnd ? 'bigfile rewritten in place at the end of the archive; original bytes in backupFile' : 'original bigfile left in place; only the record moved'}` });
    if (newOff > size) writeAt(fd, Buffer.alloc(newOff - size), size);
    writeAt(fd, big, newOff);
    if (atEnd && newOff + big.length < size) fs.ftruncateSync(fd, newOff + big.length);
    writeAt(fd, recordAfter, e.recOff);
    const now = findEntry(archiveToc(fd), hash, file);
    if (now.off !== newOff || now.csize !== big.length || sha256(readAt(fd, newOff, big.length)) !== sha256(big)) {
      writeAt(fd, recordBefore, e.recOff);
      if (atEnd) writeAt(fd, orig, e.off);
      fs.ftruncateSync(fd, size);
      throw new Error(`${path.basename(file)}: bigfile ${hex16(hash)} did not read back; the archive was put back`);
    }
    return `wrote a ${where}`;
  } finally { fs.closeSync(fd); }
}

// ---- the team logo bigfile in qkl_interface.ast -----------------------------------------------------------------------
// 1,024 zlib-compressed DDS streams. Entry TLGL is a team's menu logo, SCOREBUG_LOGO + TLGL its score bug logo.
// Stock and the FCS mod both hold 512x512 DXT5 with 10 mip levels (349,680-byte DDS).
export const LOGO_BIGFILE = 0x094ba24caa97c28dn;
export const SCOREBUG_LOGO = 340;
export const LOGO_SLOTS = 1024;
export interface Logo { tlgl: number; team: string; raw: Buffer; usize: number }
function checkStream(label: string, raw: Buffer, usize: number): string {
  const dds = inflateSync(raw);
  if (dds.toString('latin1', 0, 4) !== 'DDS ' || dds.length !== usize) throw new Error(`${label}: stream is not a ${usize}-byte DDS`);
  if (raw.length > usize) throw new Error(`${label}: the compressed stream is larger than the DDS`);
  return sha256(dds);
}

/** Sets the menu and score bug logo of each team. New streams are appended inside the bigfile; the grown bigfile is
 *  written at the end of the archive and the archive's record repointed. Logos that already match are left alone. */
export function insertLogos(file: string, logos: Logo[], opts: { backupDir: string; dry?: boolean; scorebug?: boolean }): { written: string[]; already: number; skipped: string[]; note: string } {
  const { bytes: orig, toc: inner } = readBigfile(file, LOGO_BIGFILE);
  if (inner.entries.length !== LOGO_SLOTS) throw new Error(`${path.basename(file)}: the logo bigfile has ${inner.entries.length} entries, not ${LOGO_SLOTS}`);
  let big: Buffer = Buffer.from(orig); const written: string[] = [], skipped: string[] = []; let already = 0;
  for (const l of logos) {
    if (!Number.isInteger(l.tlgl) || l.tlgl < 0 || l.tlgl >= SCOREBUG_LOGO) throw new Error(`${l.team}: TLGL ${l.tlgl} is outside 0..${SCOREBUG_LOGO - 1}`);
    const want = checkStream(`${l.team} logo`, l.raw, l.usize);
    for (const index of opts.scorebug === false ? [l.tlgl] : [l.tlgl, SCOREBUG_LOGO + l.tlgl]) {
      const r = inner.entries[index]!;
      const curDds = slotDds(big, r);
      if (sha256(curDds) === want) { already++; continue; }
      const newInfo = texInfo(inflateSync(l.raw)), curInfo = texInfo(curDds);
      if (!sameFormat(curInfo, newInfo)) { skipped.push(`${l.team} #${index} (the slot is ${texLabel(curInfo)}, the logo ${texLabel(newInfo)})`); continue; }
      big = putStream(big, inner, r, l.raw, l.usize);
      written.push(`${l.team} ${index === l.tlgl ? 'menu' : 'score bug'} (#${index})`);
    }
  }
  if (!written.length) return { written, already, skipped, note: skipped.length ? 'nothing written' : 'every logo already in place' };
  for (const r of parseToc(big).entries) if (r.off + r.csize > big.length) throw new Error('logo bigfile: an entry runs past its end');
  return { written, already, skipped, note: writeBigfile(file, LOGO_BIGFILE, big, { backupDir: opts.backupDir, dry: opts.dry, note: 'team logos' }) };
}
/** The DDS (inflated) of one team logo slot, for checks. */
export function logoDds(file: string, index: number): Buffer {
  const { bytes, toc } = readBigfile(file, LOGO_BIGFILE); return slotDds(bytes, toc.entries[index]!);
}

// ---- slot replacement found by inner hash (conference logos, title-game logos) ------------------------------------
/** `acceptDds`: DDS sha256s of earlier D3 versions of this slot, which may be replaced like the original. */
export interface SlotStream { innerHash: bigint; label: string; raw: Buffer; usize: number; ddsSha256: string; originalDdsSha256: string; acceptDds?: string[] }
export type SlotsStatus = 'written' | 'would write' | 'already' | 'refused';
/** Replaces slots of bigfile entry `hash`, each found by its inner hash. Guarded twice: the whole entry must be one of
 *  `replaces` (the original it was built from), and each slot must still hold its original DDS. An entry whose slots
 *  all hold the new DDS already counts as installed. Nothing is written unless every slot is accepted. */
// With `slotGuard`, an entry that is not one of `replaces` is still accepted when every slot to write holds its original,
// an earlier D3 version (acceptDds) or the new art: that is the same entry after an earlier, partial or older D3 install
// (for example one that held some slots back). Without it, the whole entry must be an original.
export function replaceSlots(file: string, hash: bigint, slots: SlotStream[], opts: { replaces: readonly string[]; backupDir: string; dry?: boolean; note?: string; slotGuard?: boolean; anyBase?: boolean }): { status: SlotsStatus; note: string; skipped: string[]; baseDiffers: boolean } {
  const { bytes: orig, sha, toc } = readBigfile(file, hash);
  const baseDiffers = !opts.replaces.map((x) => x.toLowerCase()).includes(sha);
  const skipped: string[] = [];
  // a slot the base does not have is skipped (any base) or refused (strict)
  const found = slots.map((s) => ({ s, r: toc.entries.find((x) => x.hash === s.innerHash) }));
  const missing = found.filter((x) => !x.r);
  if (missing.length && !opts.anyBase) throw new Error(`${path.basename(file)} ${hex16(hash)}: no slot ${missing.map((x) => `${hex16(x.s.innerHash)} (${x.s.label})`).join(', ')}`);
  for (const x of missing) skipped.push(`${x.s.label} (not in this game)`);
  const now = found.filter((x): x is { s: SlotStream; r: Rec } => !!x.r).map((x) => { const d = slotDds(orig, x.r); return { ...x, curDds: d, cur: sha256(d) }; });
  if (now.length && now.every((x) => x.cur === x.s.ddsSha256)) return { status: 'already', note: `all ${now.length} slots already hold the new art${skipped.length ? `; ${skipped.length} skipped` : ''}`, skipped, baseDiffers };
  const known = (x: (typeof now)[number]) => x.cur === x.s.originalDdsSha256 || x.cur === x.s.ddsSha256 || !!x.s.acceptDds?.includes(x.cur);
  let write = now;
  if (opts.anyBase) {
    // any original content is fine as long as the slot keeps its size and format
    write = now.filter((x) => {
      if (known(x)) return true;
      const ok = sameFormat(texInfo(x.curDds), texInfo(inflateSync(x.s.raw)));
      if (!ok) skipped.push(`${x.s.label} (the slot is ${texLabel(texInfo(x.curDds))}, the new art ${texLabel(texInfo(inflateSync(x.s.raw)))})`);
      return ok;
    });
  } else {
    if (baseDiffers && !(opts.slotGuard && now.every(known))) return { status: 'refused', note: `the entry holds sha ${sha.slice(0, 12)}, not the original the art was made for (${opts.replaces.map((x) => x.slice(0, 12)).join(', ')})${opts.slotGuard ? ', and some of its slots are neither the original nor a D3 version' : ''}`, skipped, baseDiffers };
    const moved = now.filter((x) => !known(x));
    if (moved.length) return { status: 'refused', note: `slots changed since: ${moved.map((x) => x.s.label).join(', ')}`, skipped, baseDiffers };
  }
  let big: Buffer = Buffer.from(orig); let n = 0;
  for (const { s, r, cur } of write) {
    if (checkStream(s.label, s.raw, s.usize) !== s.ddsSha256) throw new Error(`${s.label}: the stream does not inflate to its dds_sha256`);
    if (cur === s.ddsSha256) continue;
    big = putStream(big, toc, r, s.raw, s.usize); n++;
  }
  if (!n) return { status: 'refused', note: `no slot could be written (${skipped.join('; ')})`, skipped, baseDiffers };
  // read back from a fresh parse: written slots hold the new DDS, every other slot is unchanged
  const back = parseToc(big), before = parseToc(orig), want = new Map(write.map((x) => [x.s.innerHash, x.s.ddsSha256]));
  back.entries.forEach((r, i) => {
    const w = want.get(r.hash), got = sha256(slotDds(big, r));
    if (w ? got !== w : got !== sha256(slotDds(orig, before.entries[i]!))) throw new Error(`${path.basename(file)} ${hex16(hash)}: slot ${hex16(r.hash)} does not read back`);
  });
  const how = writeBigfile(file, hash, big, { backupDir: opts.backupDir, dry: opts.dry, note: opts.note });
  return { status: opts.dry ? 'would write' : 'written', note: `${n} slots${skipped.length ? ` (${skipped.length} skipped)` : ''}${baseDiffers ? ' (base differs)' : ''}; ${how}`, skipped, baseDiffers };
}
/** Whether archive `file` has an entry `hash`. */
export function hasEntry(file: string, hash: bigint): boolean {
  const fd = fs.openSync(file, 'r'); try { return archiveToc(fd).entries.some((e) => e.hash === hash); } finally { fs.closeSync(fd); }
}

/** The real size of an archive file (for the 4-byte offset limit). */
export const archiveSize = (file: string) => fs.statSync(file).size;
export { archiveToc as archiveTocOf };
