// Builds a delta: each target file written as "copy these ranges of the base files" plus the bytes that are in no base
// file (the literals). The installer (installer/src/delta.ts) applies it to the user's own files, so a delta never
// carries bytes of a base file.
//   node tools/engine/make-delta.mjs --spec <spec.json> [--out <folder>] [--block 1024] [--part-mib 1900]
// spec: { "name": "d2", "bases": [{ "name": "disc:<rel>", "file": "C:/..." } | { "name": "stock:qkl_boot.ast", "file": "C:/...", "entries": [[id, size, sha256, offset]] }],
//         "targets": [{ "name": "disc/qkl_boot.ast", "file": "C:/.../qkl_boot.ast" }] }
// Without --out nothing is written: the sizes are measured and printed. With --out: <name>.delta.json and the
// literals as <litName>.001, .002 ... (spec.litName, default <name>-data; parts of --part-mib MiB, under GitHub's 2 GiB
// per release file). A target that is a base file byte for byte is one whole-file range. Bases no range uses are left
// out of the delta.
// Matching is rsync-like: every --block-sized block of the base files is indexed by two rolling hashes; the target is
// walked byte by byte, and a block found in a base is checked byte for byte and then extended both ways.
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { assertPackable } from './pack-guard.mjs';
const args = process.argv.slice(2); const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const spec = JSON.parse(fs.readFileSync(opt('spec'), 'utf8')); const outDir = opt('out'); const B = Number(opt('block') ?? 1024);
assertPackable(spec.targets.map((t) => t.name), `make-delta ${path.basename(opt('spec'))}`); // PS3_UPDATE and the like: never packed
const fileReader = (file) => { const fd = fs.openSync(file, 'r'); return { size: fs.fstatSync(fd).size, read(off, len, into) { const b = into ?? Buffer.alloc(len); let g = 0; while (g < len) { const n = fs.readSync(fd, b, g, len - g, off + g); if (!n) throw new Error(`short read in ${file}`); g += n; } return b.subarray(0, len); } }; };
const sha256Of = (r) => { const h = createHash('sha256'), buf = Buffer.alloc(8 << 20); for (let p = 0; p < r.size;) { const n = Math.min(buf.length, r.size - p); h.update(r.read(p, n, buf)); p += n; } return h.digest('hex'); };
// a base with "entries" ([id, size, sha256, offset in file]) is those ranges of the file, one after the other: the stock
// entries of a game archive, which the installer finds again in the user's archive by their ids
const entriesReader = (file, entries) => { const f = fileReader(file), start = []; let size = 0; for (const e of entries) { start.push(size); size += e[1]; }
  return { size, read(off, len, into) { const b = into ?? Buffer.alloc(len); let lo = 0, hi = entries.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (start[m] <= off) lo = m; else hi = m - 1; }
    for (let g = 0; g < len; lo++) { const at = off + g - start[lo], n = Math.min(len - g, entries[lo][1] - at); f.read(entries[lo][3] + at, n, b.subarray(g, g + n)); g += n; } return b.subarray(0, len); } }; };
const bases = spec.bases.filter((b) => fs.existsSync(b.file)).map((b) => { const r = b.entries ? entriesReader(b.file, b.entries) : fileReader(b.file); return { name: b.name, r, size: r.size, sha256: b.sha256 ?? null, entries: b.entries, used: false }; });
const NO_DATA = args.includes('--no-data'); // with --out: only <name>.delta.json is written; the data files' sizes and sha256 are still worked out
const PART = Number(opt('part-mib') ?? 1900) * 1048576, litName = spec.litName ?? `${spec.name}-data`;

// ---- index of the base blocks
const M1 = 0x01000193, M2 = 0x5bd1e995;
let total = 0; const firstBlock = bases.map((b) => { const f = total; total += Math.floor(b.size / B); return f; });
const weak = new Uint32Array(total), strong = new Uint32Array(total);
let bits = 20; while ((1 << bits) < total * 2) bits++; const mask = (1 << bits) - 1, table = new Int32Array(1 << bits).fill(-1);
const t0 = Date.now();
bases.forEach((b, bi) => {
  const chunk = B * 4096, buf = Buffer.alloc(chunk); let g = firstBlock[bi];
  for (let p = 0; p + B <= b.size; p += chunk) {
    const n = Math.min(chunk, b.size - p), d = b.r.read(p, n, buf), blocks = Math.floor(n / B);
    for (let k = 0; k < blocks; k++, g++) {
      let h1 = 0, h2 = 0; const e = k * B + B; for (let i = k * B; i < e; i++) { const c = d[i]; h1 = (Math.imul(h1, M1) + c) | 0; h2 = (Math.imul(h2, M2) + c) | 0; }
      h1 >>>= 0; h2 >>>= 0; weak[g] = h1; strong[g] = h2;
      let s = (h1 ^ (h1 >>> 15)) & mask, dup = false; while (table[s] !== -1) { const o = table[s]; if (weak[o] === h1 && strong[o] === h2) { dup = true; break; } s = (s + 1) & mask; }
      if (!dup) table[s] = g;
    }
  }
});
console.log(`base: ${bases.length} files, ${(bases.reduce((a, b) => a + b.size, 0) / 1048576).toFixed(0)} MB, ${total} blocks of ${B} indexed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
let MB1 = 1; for (let i = 0; i < B; i++) MB1 = Math.imul(MB1, M1); // M1^B: the weight of the byte that leaves the window
const where = (g) => { let bi = bases.length - 1; while (firstBlock[bi] > g) bi--; return [bi, (g - firstBlock[bi]) * B]; };

// ---- the targets
if (outDir) fs.mkdirSync(outDir, { recursive: true });
let litPos = 0, partFd = -1, partHash = null; const parts = [];
const partName = (i) => `${litName}.${String(i + 1).padStart(3, '0')}`;
const closePart = () => { if (partFd >= 0) { fs.closeSync(partFd); partFd = -1; } if (partHash) { parts[parts.length - 1].sha256 = partHash.digest('hex'); partHash = null; } };
const litWrite = (d) => { // literal bytes go to the current part; a part is exactly PART bytes, except the last
  for (let o = 0; o < d.length;) {
    if (!partHash || parts[parts.length - 1].size === PART) { closePart(); parts.push({ name: partName(parts.length), size: 0 }); partHash = createHash('sha256'); if (outDir && !NO_DATA) partFd = fs.openSync(path.join(outDir, partName(parts.length - 1)), 'w'); }
    const cur = parts[parts.length - 1], n = Math.min(d.length - o, PART - cur.size), piece = d.subarray(o, o + n);
    if (partFd >= 0) fs.writeSync(partFd, piece, 0, n); partHash.update(piece); cur.size += n; o += n;
  }
};
const out = { format: 2, name: spec.name, block: B, bases: [], targets: [] };
const CMP = 1 << 20, cb = Buffer.alloc(CMP), ct = Buffer.alloc(CMP);
for (const t of spec.targets) {
  const r = fileReader(t.file), size = r.size, ops = []; let copied = 0, literal = 0; const t1 = Date.now();
  const emitLit = (from, to) => { // target bytes [from, to)
    for (let p = from; p < to;) { const n = Math.min(CMP, to - p), d = r.read(p, n, ct); litWrite(d); p += n; }
    const last = ops[ops.length - 1]; if (last && last[0] === -1 && last[1] + last[2] === litPos) last[2] += to - from; else ops.push([-1, litPos, to - from]); litPos += to - from; literal += to - from;
  };
  const emitCopy = (bi, off, len) => { bases[bi].used = true; const last = ops[ops.length - 1]; if (last && last[0] === bi && last[1] + last[2] === off) last[2] += len; else ops.push([bi, off, len]); copied += len; };
  const W = 32 << 20, win = Buffer.alloc(W); let winAt = -1, winLen = 0;
  let p = 0, litFrom = 0; // [litFrom, p) is pending literal
  // the same file as a base, whole
  for (let bi = 0; bi < bases.length && p === 0 && size > 0; bi++) { const b = bases[bi]; if (b.size !== size) continue; let same = true; for (let q = 0; q < size && same;) { const n = Math.min(CMP, size - q); same = b.r.read(q, n, cb).equals(r.read(q, n, ct)); q += n; } if (same) { emitCopy(bi, 0, size); p = litFrom = size; } }
  while (p + B <= size) {
    if (winAt < 0 || p < winAt || p + B > winAt + winLen) { winAt = p; winLen = Math.min(W, size - p); r.read(p, winLen, win); }
    let i = p - winAt, h1 = 0; for (let k = i; k < i + B; k++) h1 = (Math.imul(h1, M1) + win[k]) | 0;
    let matched = false;
    for (;;) { // roll inside the window
      const hu = h1 >>> 0; let s = (hu ^ (hu >>> 15)) & mask;
      while (table[s] !== -1) {
        const g = table[s];
        if (weak[g] === hu) {
          let h2 = 0; for (let k = i; k < i + B; k++) h2 = (Math.imul(h2, M2) + win[k]) | 0;
          if ((h2 >>> 0) === strong[g]) {
            const [bi, boff] = where(g), b = bases[bi];
            if (b.r.read(boff, B, cb).equals(win.subarray(i, i + B))) {
              const tp = winAt + i; let len = B; // extend forward
              for (;;) { const n = Math.min(CMP, b.size - (boff + len), size - (tp + len)); if (n <= 0) break; const x = b.r.read(boff + len, n, cb), y = r.read(tp + len, n, ct); if (x.equals(y)) { len += n; continue; } let q = 0; while (x[q] === y[q]) q++; len += q; break; }
              let back = 0; { const n = Math.min(65536, boff, tp - litFrom); if (n > 0) { const x = Buffer.from(b.r.read(boff - n, n, cb)), y = r.read(tp - n, n, ct); while (back < n && x[n - 1 - back] === y[n - 1 - back]) back++; } }
              if (tp - back > litFrom) emitLit(litFrom, tp - back);
              emitCopy(bi, boff - back, len + back); p = tp + len; litFrom = p; matched = true;
            }
          }
          if (matched) break;
        }
        s = (s + 1) & mask;
      }
      if (matched) break;
      if (i + B >= winLen) { p = winAt + i + 1; break; } // window used up: reload at the next position
      h1 = (Math.imul(h1, M1) + win[i + B] - Math.imul(win[i], MB1)) | 0; i++;
      p = winAt + i;
    }
  }
  if (litFrom < size) emitLit(litFrom, size);
  const sha = sha256Of(r);
  out.targets.push({ name: t.name, size, sha256: sha, ops, ...(t.replaces ? { replaces: t.replaces } : {}) });   // replaces: sha256 of earlier shipped versions of a keep-if-changed file (a roster save)
  console.log(`${t.name}: ${(size / 1048576).toFixed(1)} MB = ${(copied / 1048576).toFixed(1)} MB from the base + ${(literal / 1048576).toFixed(2)} MB new, ${ops.length} ranges, ${((Date.now() - t1) / 1000).toFixed(0)} s`);
}
closePart();
// only the bases a range uses stay, renumbered; a file base is hashed now
const renum = new Map(); bases.forEach((b, i) => { if (b.used) { renum.set(i, out.bases.length); out.bases.push(b.entries ? { name: b.name, size: b.size, entries: b.entries.map((e) => [e[0], e[1], e[2]]) } : { name: b.name, size: b.size, sha256: b.sha256 ?? sha256Of(b.r) }); } });
for (const t of out.targets) for (const o of t.ops) if (o[0] >= 0) o[0] = renum.get(o[0]);
out.literals = { size: litPos, partSize: PART, parts };
if (outDir) fs.writeFileSync(path.join(outDir, `${spec.name}.delta.json`), JSON.stringify(out));
console.log(`bases used: ${out.bases.map((b) => b.name).join(', ')}`);
for (const pt of parts) console.log(`  ${pt.name} ${(pt.size / 1048576).toFixed(1)} MB sha256 ${pt.sha256}`);
console.log(`${spec.name}: ${(out.targets.reduce((a, t) => a + t.size, 0) / 1048576).toFixed(0)} MB of targets, ${(litPos / 1048576).toFixed(1)} MB of literals${outDir ? ` -> ${outDir}` : ' (measured only, nothing written)'}`);
