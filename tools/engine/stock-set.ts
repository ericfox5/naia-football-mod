// The stock set: the bytes every copy of the game has, whatever mod is on it. An install pack may read only these from
// the user's game; everything else ships in the pack.
//   node --experimental-transform-types --no-warnings tools/engine/stock-set.ts
// Compares the copies in tools/engine/variants.json and writes installer/generated-engine/stock-set.json:
//   archives: per game archive, the entries (id, stored size, sha256 of the stored bytes) that are in every copy with
//             the same bytes (4th value: where the entry is in the ref copy's archive, for build-pack.mjs only);
//   files:    the other disc files that are the same in every disc copy (speech banks, licence, trophy file ...).
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { parseToc, hex16 } from '../../installer/src/bgfa.ts';
import { loadDivision, REPO } from '../division/division.mjs';
import { openPack } from './pack-reader.mjs';
const DIV = loadDivision('d3'); const x = (s: string) => path.resolve(DIV.expand(s));
const V = JSON.parse(fs.readFileSync(path.join(REPO, 'tools', 'engine', 'variants.json'), 'utf8'));
const ARCHIVES = ['qkl_boot.ast', 'qkl_fe2ig.ast', 'qkl_interface.ast', 'qkl_misc.ast', 'qkl_stream.ast'];
type R = { size: number; read(off: number, len: number, into?: Buffer): Buffer };
const fileReader = (file: string): R => { const fd = fs.openSync(file, 'r'); return { size: fs.fstatSync(fd).size, read(off, len, into) { const b = into ?? Buffer.alloc(len); let g = 0; while (g < len) { const n = fs.readSync(fd, b, g, len - g, off + g); if (!n) throw new Error(`short read in ${file}`); g += n; } return b.subarray(0, len); } }; };
const toc = (r: R) => { const h = r.read(0, 64); return parseToc(r.read(0, h.readUInt32LE(16) + h.readUInt32LE(24))); };
const buf = Buffer.alloc(16 << 20);
const sha = (r: R, off: number, len: number) => { const h = createHash('sha256'); for (let p = 0; p < len;) { const n = Math.min(buf.length, len - p); h.update(r.read(off + p, n, buf)); p += n; } return h.digest('hex'); };
const others = V.others.map((o: { name: string; disc?: string; pack?: string }) => o.pack ? { name: o.name, pack: openPack(path.join(x(o.pack), '14Forever Installer.exe'), path.join(x(o.pack), '14Forever.data')) } : { name: o.name, disc: x(o.disc!) });
const ref = x(V.ref), out: { archives: Record<string, [string, number, string, number][]>; files: Record<string, { size: number; sha256: string }> } = { archives: {}, files: {} };
for (const a of ARCHIVES) {
  const rr = fileReader(path.join(ref, 'PS3_GAME', 'USRDIR', a)), rt = toc(rr);
  const os = others.map((o: any) => { const r: R = o.pack ? o.pack.reader(`game/${a}`) : fileReader(path.join(o.disc, 'PS3_GAME', 'USRDIR', a)); return { r, m: new Map(toc(r).entries.map((e) => [e.hash, e])) }; });
  const list: [string, number, string, number][] = []; let bytes = 0;
  for (const e of rt.entries) {
    if (!e.csize) continue;
    const m = os.map((o: any) => o.m.get(e.hash)); if (m.some((y: any) => !y || y.csize !== e.csize)) continue;
    const s = sha(rr, e.off, e.csize); if (os.some((o: any, i: number) => sha(o.r, m[i].off, e.csize) !== s)) continue;
    list.push([hex16(e.hash), e.csize, s, e.off]); bytes += e.csize;
  }
  list.sort((p, q) => (p[0] < q[0] ? -1 : 1)); out.archives[a] = list;
  console.log(`${a}: ${list.length} of ${rt.entries.length} entries are in every copy, ${(bytes / 1048576).toFixed(0)} of ${(rr.size / 1048576).toFixed(0)} MB`);
}
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const discs = others.filter((o: any) => o.disc).map((o: any) => o.disc as string);
for (const f of walk(ref)) {
  const rel = path.relative(ref, f).split(path.sep).join('/'); if (/\.ast(\.|$)/i.test(rel) || /\.(bak|prev|part)\b/i.test(rel)) continue;
  const size = fs.statSync(f).size; if (!discs.every((d) => fs.existsSync(path.join(d, rel)) && fs.statSync(path.join(d, rel)).size === size)) continue;
  const s = sha(fileReader(f), 0, size); if (discs.some((d) => sha(fileReader(path.join(d, rel)), 0, size) !== s)) continue;
  out.files[rel] = { size, sha256: s };
}
console.log(`${Object.keys(out.files).length} other disc files are the same in every disc copy, ${(Object.values(out.files).reduce((a, f) => a + f.size, 0) / 1048576).toFixed(0)} MB`);
const dest = path.join(REPO, 'installer', 'generated-engine', 'stock-set.json'); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, JSON.stringify(out)); console.log(dest.replace(REPO, '.'));
