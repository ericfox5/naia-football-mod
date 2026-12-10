// Field texture payload (plan B): for every team of the division, its <FLID>_FIELD bigfile from qkl_fe2ig.ast with <FLID>FIELD_COL
// replaced by the painted field from render.py. Reads the archive only; writes .build\fields\payload.
//   node build.mjs [--only FLID,FLID] [--archive <qkl_fe2ig.ast>]
// Per field: the original nested bigfile is parsed, FIELD_COL re-encoded with the original texture as template (same
// size, DXT1, same mip count, same 128-byte header and trailer), FIELD_VECTOR and the scene kept byte for byte (their
// zlib streams are reused), the bigfile rebuilt and zlib-compressed like the original outer entry.
// Outputs: payload\<FLID>.bin (the new outer entry bytes), payload\manifest.json (entry hash, original sha256 of the
// stored entry, sizes), decoded\<FLID>.png (the texture decoded back from the payload, for review).
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
import { openArchive } from '../uniforms/src/archive.mjs';
import { readPng, writePng } from '../uniforms/src/img.mjs';
import { FE2IG, BUILD, STADIUMS_CSV as STADIUMS, DIV, fieldEntries } from './inventory.mjs';
const C = createRequire(import.meta.url)('../uniforms/src/codec.cjs');
const here = path.dirname(fileURLToPath(import.meta.url));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };

function csv(text) { const [h, ...rows] = text.trim().split(/\r?\n/).map((l) => { const o = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"') { if (l[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch; } o.push(c); return o; }); return rows.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? '']))); }

const archive = arg('--archive') ?? FE2IG; const only = arg('--only')?.split(',');
const teams = csv(fs.readFileSync(STADIUMS, 'utf8')).filter((r) => !only || only.includes(r.FLID));
const out = path.join(BUILD, 'payload'); fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(path.join(BUILD, 'decoded'), { recursive: true });
const mfPath = path.join(out, 'manifest.json');
const mf = fs.existsSync(mfPath) ? JSON.parse(fs.readFileSync(mfPath, 'utf8')) : { entries: {} };
const arc = openArchive(archive); const fields = fieldEntries(arc);
try {
  for (const t of teams) {
    const t0 = Date.now(); const e = fields.get(t.FLID); if (!e) throw new Error(`${t.team}: no ${t.FLID}_FIELD bigfile`);
    const raw = arc.raw(e); const outerZ = C.isZlib(raw); const inner = outerZ ? zlib.inflateSync(raw) : raw;
    const big = C.parseBigfile(new Uint8Array(inner.buffer, inner.byteOffset, inner.length), t.FLID);
    const col = big.entries.find((x) => x.name === `${t.FLID}FIELD_COL`); const tpl = C.parseTexture(await C.loadEntry(col), col.name);
    const png = readPng(path.join(BUILD, 'png', `${t.FLID}.png`));
    if (png.width !== tpl.width || png.height !== tpl.height) throw new Error(`${t.FLID}: render ${png.width}x${png.height}, texture ${tpl.width}x${tpl.height}`);
    const rgba = new Uint8ClampedArray(png.rgba); for (let o = 3; o < rgba.length; o += 4) rgba[o] = 255; // DXT1 opaque
    const tex = C.encodeTexture(tpl, rgba);
    col.data = tex.bytes; col.dirty = true;
    const nb = Buffer.from(await C.buildBigfile(big));
    const entry = outerZ ? zlib.deflateSync(nb, { level: 9 }) : nb;
    // read back: the rebuilt bigfile parses, the other entries are byte-identical, the texture decodes
    const back = C.parseBigfile(new Uint8Array(nb.buffer, nb.byteOffset, nb.length));
    for (const x of big.entries) { if (x === col) continue; const y = back.entries.find((z) => z.name === x.name); if (!y || Buffer.compare(Buffer.from(await C.loadEntry(y)), Buffer.from(await C.loadEntry({ ...x, data: null }))) !== 0) throw new Error(`${t.FLID}: ${x.name} changed`); }
    const bc = back.entries.find((z) => z.name === col.name); const bt = C.parseTexture(await C.loadEntry(bc), col.name);
    if (bt.width !== tpl.width || bt.height !== tpl.height || bt.mips !== tpl.mips || bt.fourcc !== tpl.fourcc || Buffer.compare(Buffer.from(bt.header), Buffer.from(tpl.header)) !== 0) throw new Error(`${t.FLID}: texture header differs`);
    const dec = C.decodeMip(bt, 0); writePng(path.join(BUILD, 'decoded', `${t.FLID}.png`), dec);
    fs.writeFileSync(path.join(out, `${t.FLID}.bin`), entry);
    mf.entries[t.FLID] = {
      team: t.team, flid: t.FLID, entryName: `${t.FLID}_FIELD`, entryHash: C.hex64(e.hash), indexInSource: e.index, flags: e.flags,
      original: { csize: e.csize, usize: e.csize + e.delta, sha256: sha(raw), zlib: outerZ },
      new: { file: `${t.FLID}.bin`, csize: entry.length, usize: nb.length, sha256: sha(entry) },
      fitsInPlace: entry.length <= e.csize,
      texture: { name: col.name, width: tpl.width, height: tpl.height, fourcc: tpl.fourcc, mips: tpl.mips },
    };
    fs.writeFileSync(mfPath, JSON.stringify(mf, null, 1));
    console.log(`${t.FLID} ${t.team}: ${tpl.width}x${tpl.height} mips ${tpl.mips}, entry ${(entry.length / 1e6).toFixed(2)} MB (original ${(e.csize / 1e6).toFixed(2)} MB${entry.length <= e.csize ? ', fits in place' : ''}) ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
} finally { arc.close(); }
const all = Object.values(mf.entries);
Object.assign(mf, {
  tool: `${DIV.identity.toolName} tools\\fields build.mjs`, created: new Date().toISOString(), archive: 'PS3_GAME/USRDIR/qkl_fe2ig.ast', sourceArchive: archive, sourceArchiveBytes: fs.statSync(archive).size,
  count: all.length, totalNewBytes: all.reduce((s, x) => s + x.new.csize, 0), totalOriginalBytes: all.reduce((s, x) => s + x.original.csize, 0), allFitInPlace: all.every((x) => x.fitsInPlace),
  method: 'per entry, by name hash: accept only if the stored entry sha256 = original.sha256 (or already new.sha256); write in place when new.csize <= original.csize (TOC csize/usize updated), else append at the end of the archive (16-aligned) and repoint the TOC record; back up the old TOC record first',
});
fs.writeFileSync(mfPath, JSON.stringify(mf, null, 1));
console.log(`${all.length} fields, payload ${(mf.totalNewBytes / 1e6).toFixed(1)} MB (originals ${(mf.totalOriginalBytes / 1e6).toFixed(1)} MB), all fit in place: ${mf.allFitInPlace}`);
