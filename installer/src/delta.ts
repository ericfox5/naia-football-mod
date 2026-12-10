// Applying a delta (tools/engine/make-delta.mjs): each target file is a list of ranges, either "these bytes of base
// file n" (a file the user already has) or "these bytes of the literals" (the data files shipped with the installer).
// A delta never holds bytes of a base file. Every target has its sha256, checked while it is written.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** [base index, offset in that base, length]; base index -1 = the literals */
export type Op = [number, number, number];
export interface DeltaFile { name: string; size: number; sha256: string }
/** A base that is a whole file (sha256), or the stock entries of a game archive one after the other
 *  (entries: [entry id, stored size, sha256 of the stored bytes]). */
export interface DeltaBase { name: string; size: number; sha256?: string; entries?: [string, number, string][] }
export interface Delta {
  format: 2; name: string;
  bases: DeltaBase[];
  targets: (DeltaFile & { ops: Op[] })[];
  literals: { size: number; partSize: number; parts: DeltaFile[] };
  /** a small update: the targets are only the files that changed since version `from`; `needs` = [name, size] of every
   *  other file of that version, which must be installed already */
  update?: { from: string; needs: [string, number][] };
}
export interface Reader { size: number; read(off: number, len: number, into: Buffer): Buffer; close(): void }

export function fileReader(file: string): Reader {
  const fd = fs.openSync(file, 'r');
  return {
    size: fs.fstatSync(fd).size,
    read(off, len, into) { let g = 0; while (g < len) { const n = fs.readSync(fd, into, g, len - g, off + g); if (!n) throw new Error(`${file}: the file ends at ${off + g}, ${len - g} bytes early`); g += n; } return into.subarray(0, len); },
    close() { fs.closeSync(fd); },
  };
}
/** The literals: files of partSize bytes each (the last one shorter), read as one. */
export function partsReader(files: string[], partSize: number, size: number): Reader {
  const fds = files.map((f) => fs.openSync(f, 'r'));
  return {
    size,
    read(off, len, into) {
      for (let g = 0; g < len;) { const p = Math.floor((off + g) / partSize), at = (off + g) % partSize, n = Math.min(len - g, partSize - at); const fd = fds[p]; if (fd === undefined) throw new Error(`the data files end before byte ${off + g}`); let d = 0; while (d < n) { const k = fs.readSync(fd, into, g + d, n - d, at + d); if (!k) throw new Error(`${path.basename(files[p]!)} is shorter than it should be`); d += k; } g += n; }
      return into.subarray(0, len);
    },
    close() { for (const fd of fds) fs.closeSync(fd); },
  };
}
export function sha256Of(r: Reader, onProgress?: (done: number, total: number) => void): string {
  const h = createHash('sha256'), buf = Buffer.alloc(8 << 20);
  for (let p = 0; p < r.size;) { const n = Math.min(buf.length, r.size - p); h.update(r.read(p, n, buf)); p += n; onProgress?.(p, r.size); }
  return h.digest('hex');
}

/** Writes one target (to `out`, or nowhere when out is null: the bytes are only hashed) and returns its sha256. */
export function applyTarget(t: Delta['targets'][number], bases: (Reader | null)[], lit: Reader, out: string | null, onProgress?: (done: number) => void): string {
  const h = createHash('sha256'), buf = Buffer.alloc(8 << 20), fd = out === null ? -1 : fs.openSync(out, 'w');
  let done = 0;
  try {
    for (const [b, off, len] of t.ops) {
      const r = b < 0 ? lit : bases[b]; if (!r) throw new Error(`${t.name}: base file ${b} is not open`);
      if (off + len > r.size) throw new Error(`${t.name}: a range ends after the end of ${b < 0 ? 'the data files' : `base file ${b}`}`);
      for (let p = 0; p < len;) { const n = Math.min(buf.length, len - p), d = r.read(off + p, n, buf); h.update(d); if (fd >= 0) { let w = 0; while (w < n) w += fs.writeSync(fd, d, w, n - w); } p += n; done += n; onProgress?.(done); }
    }
  } finally { if (fd >= 0) fs.closeSync(fd); }
  if (done !== t.size) throw new Error(`${t.name}: ${done} bytes made, ${t.size} expected`);
  return h.digest('hex');
}
/** Which bases a set of targets reads. */
export const basesUsed = (targets: Delta['targets']) => new Set(targets.flatMap((t) => t.ops.filter((o) => o[0] >= 0).map((o) => o[0])));


/** The stock entries of the user's archive as one base: each entry is found by its id in the archive's own table, so
 *  it does not matter where a mod moved it. An entry that is missing or has another size is `absent` (its range must
 *  not be read). at(i): where entry i is in the file. */
export interface EntriesReader extends Reader { start: number[]; absent: Set<number>; at(i: number): { off: number; size: number } | null }
export function entriesReader(file: string, entries: [string, number, string][], toc: { hash: bigint; off: number; csize: number }[]): EntriesReader {
  const f = fileReader(file), where = new Map(toc.map((e) => [e.hash.toString(16).padStart(16, '0'), e]));
  const start: number[] = [], offs: number[] = [], absent = new Set<number>(); let size = 0;
  entries.forEach((e, i) => { start.push(size); size += e[1]; const r = where.get(e[0]); if (!r || r.csize !== e[1] || r.off + r.csize > f.size) { absent.add(i); offs.push(-1); } else offs.push(r.off); });
  return {
    size, start, absent,
    at: (i) => (absent.has(i) ? null : { off: offs[i]!, size: entries[i]![1] }),
    read(off, len, into) {
      let lo = 0, hi = entries.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (start[m]! <= off) lo = m; else hi = m - 1; }
      for (let g = 0; g < len; lo++) { const e = entries[lo]; if (!e) throw new Error(`${path.basename(file)}: read past the last entry`); const at = off + g - start[lo]!, n = Math.min(len - g, e[1] - at); if (offs[lo]! < 0) throw new Error(`${path.basename(file)}: entry ${e[0]} is not in this archive`); f.read(offs[lo]! + at, n, into.subarray(g, g + n)); g += n; }
      return into.subarray(0, len);
    },
    close() { f.close(); },
  };
}
/** The entries (by index) of base b that the targets read. */
export function entriesUsed(targets: Delta['targets'], b: number, start: number[], size: number): Set<number> {
  const used = new Set<number>();
  for (const t of targets) for (const [bi, off, len] of t.ops) { if (bi !== b || !len) continue; let lo = 0, hi = start.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (start[m]! <= off) lo = m; else hi = m - 1; } for (let i = lo; i < start.length && start[i]! < off + len; i++) used.add(i); }
  void size; return used;
}
