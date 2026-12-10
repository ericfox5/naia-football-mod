// Read-only access to an NCAA Football 14 archive (qkl_fe2ig.ast): outer BGFA TOC (no names, FNV-1a 64 keys),
// entries by name, and an index of every nested uniform bigfile with the facts used to judge whether it is EA's
// original build (TOC field widths, zlib header, inner entry names). Never opens an archive for writing.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { createRequire } from 'node:module';
const C = createRequire(import.meta.url)('./codec.cjs');

export function openArchive(file) {
  const fd = fs.openSync(file, 'r'), head = Buffer.alloc(64); fs.readSync(fd, head, 0, 64, 0);
  const toc = Buffer.alloc(head.readUInt32LE(16) + head.readUInt32LE(24)); fs.readSync(fd, toc, 0, toc.length, 0);
  const big = C.parseBigfile(new Uint8Array(toc.buffer, toc.byteOffset, toc.length), file);
  const map = new Map(big.entries.map((e, i) => { e.index = i; return [C.hex64(e.hash), e]; }));
  const read = (e, n = e.csize) => { const b = Buffer.alloc(Math.min(n, e.csize)); fs.readSync(fd, b, 0, b.length, e.off); return b; };
  return {
    file, fd, entries: big.entries, map,
    find: (name) => map.get(C.hex64(C.fnv1a64(name.toUpperCase()))) || null,
    raw: (e) => read(e),
    head: (e, n = 65536) => { // first inflated bytes of an entry (enough for a nested bigfile's TOC)
      const b = read(e, n); if (!C.isZlib(b)) return b;
      try { return zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return Buffer.alloc(0); }
    },
    bytes: (e) => { const b = read(e); return C.isZlib(b) ? zlib.inflateSync(b) : b; },
    close: () => fs.closeSync(fd),
  };
}

// One row per archive entry that is a nested BGFA bigfile.
export function indexArchive(arc, onProgress) {
  const rows = [];
  for (const e of arc.entries) {
    if (onProgress && e.index % 500 === 0) onProgress(e.index, arc.entries.length);
    const z = arc.raw({ ...e, csize: Math.min(e.csize, 2) }); const h = arc.head(e, 16384);
    if (h.length < 64 || h.toString('latin1', 0, 8) !== 'BGFA1.05') continue;
    const tocEnd = h.readUInt32LE(16) + h.readUInt32LE(24);
    let hh = h; if (hh.length < tocEnd) hh = arc.head(e, 262144); if (hh.length < tocEnd) continue;
    let big; try { big = C.parseBigfile(new Uint8Array(hh.buffer, hh.byteOffset, tocEnd), `#${e.index}`); } catch { continue; }
    rows.push({ index: e.index, off: e.off, csize: e.csize, usize: e.csize + e.delta, flags: e.flags, hash: C.hex64(e.hash), zhdr: z.toString('hex'),
      widths: hh.readUInt32LE(32).toString(16) + '/' + hh.readUInt32LE(36).toString(16), nameWidth: hh.readUInt32LE(44), prefix: big.prefix.map((x) => x.toString(16)),
      names: big.entries.map((x) => x.name), innerZ: big.entries.map((x) => (x.off + 2 <= hh.length ? hh.toString('hex', x.off, x.off + 2) : '')) });
  }
  return rows;
}
