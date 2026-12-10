// Check the field payload against the stadium plan and the archive (read only). Writes .build\fields\payload\verify.txt
//   node verify.mjs [--archive <qkl_fe2ig.ast>]
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
import { openArchive } from '../uniforms/src/archive.mjs';
import { FE2IG, BUILD, STADIUMS_CSV } from './inventory.mjs';
const C = createRequire(import.meta.url)('../uniforms/src/codec.cjs');
const dir = path.join(BUILD, 'payload');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const i = process.argv.indexOf('--archive'); const archive = i > 0 ? process.argv[i + 1] : FE2IG;
const mf = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); const E = Object.values(mf.entries);
const plan = fs.readFileSync(STADIUMS_CSV, 'utf8').trim().split(/\r?\n/);
const head = plan.shift().split(','); const fi = head.indexOf('FLID'); const flids = plan.map((l) => l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, ''))[fi]);
const ok = [], fails = []; const check = (c, m) => (c ? ok : fails).push(m);
const N = flids.length; // one painted field per team of the stadium plan
check(E.length === N && new Set(E.map((e) => e.flid)).size === N && flids.every((f) => mf.entries[f]), `${N} field entries, one per team, matching control\\stadiums\\stadiums.csv FLIDs`);
const arc = openArchive(archive); const bad = [], state = { original: 0, new: 0, other: 0 };
for (const e of E) {
  const b = fs.readFileSync(path.join(dir, e.new.file)); if (sha(b) !== e.new.sha256 || b.length !== e.new.csize) bad.push(`${e.flid} file sha`);
  const inner = e.original.zlib ? zlib.inflateSync(b) : b; if (inner.length !== e.new.usize) bad.push(`${e.flid} usize`);
  const big = C.parseBigfile(new Uint8Array(inner.buffer, inner.byteOffset, inner.length));
  const col = big.entries.find((x) => x.name === `${e.flid}FIELD_COL`); const t = C.parseTexture(await C.loadEntry(col), col.name);
  if (t.width !== e.texture.width || t.height !== e.texture.height || t.mips !== e.texture.mips || t.fourcc !== 'DXT1') bad.push(`${e.flid} texture`);
  const a = arc.entries.find((x) => C.hex64(x.hash) === e.entryHash); const s = a ? sha(arc.raw(a)) : '';
  if (s === e.original.sha256) state.original++; else if (s === e.new.sha256) state.new++; else { state.other++; bad.push(`${e.flid} archive entry is neither original nor new`); }
}
arc.close();
check(!bad.length, `every payload file matches its sha, inflates to a bigfile with a ${'DXT1'} FIELD_COL of the original size and mip count${bad.length ? ': ' + bad.slice(0, 6).join(', ') : ''}`);
check(true, `archive ${archive}: ${state.original} entries original, ${state.new} already new, ${state.other} other`);
const size = fs.statSync(archive).size, limit = 2 ** 32, appendAll = E.reduce((s, e) => s + Math.ceil(e.new.csize / 16) * 16, 0), appendSome = E.filter((e) => !e.fitsInPlace).reduce((s, e) => s + Math.ceil(e.new.csize / 16) * 16, 0);
check(size + appendAll < limit, `size: archive ${(size / 1e6).toFixed(1)} MB, 4-byte offset limit leaves ${((limit - size) / 1e6).toFixed(1)} MB; payload ${(mf.totalNewBytes / 1e6).toFixed(1)} MB (originals ${(mf.totalOriginalBytes / 1e6).toFixed(1)} MB). Append all: ${(appendAll / 1e6).toFixed(1)} MB; in place where it fits: ${E.filter((e) => e.fitsInPlace).length} in place + ${(appendSome / 1e6).toFixed(1)} MB appended (${E.filter((e) => !e.fitsInPlace).map((e) => e.flid).join(', ')})`);
const lines = [`fields verify ${dir}`, ...ok.map((m) => `  ok   ${m}`), ...fails.map((m) => `  FAIL ${m}`), fails.length ? `${fails.length} FAILED` : 'all checks passed'];
fs.writeFileSync(path.join(dir, 'verify.txt'), lines.join('\r\n') + '\r\n'); console.log(lines.join('\n')); if (fails.length) process.exitCode = 1;
