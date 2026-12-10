// Any-base pieces: field entries checked by texture before a whole-entry replacement, the release zip reader and
// writer, texture headers, and the generic-roster re-key on a real standard-data DB when one is on this PC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readEntry, replaceEntry, sha256, texInfo, sameFormat } from '../src/bgfa.ts';
import { fieldProblem } from '../src/payload-steps.ts';
import { ZipFile, writeZip } from '../src/zip.ts';
import { fakeDds, makeBgfa, makeFieldBigfile } from './bgfa-fixture.ts';

const scratch = () => fs.mkdtempSync(path.join(import.meta.dirname, '..', '..', '.scratch', 'any-'));

test('fieldProblem: a field bigfile with the expected texture passes; another size, no texture or no bigfile do not', () => {
  const tex = { width: 1024, height: 2048, fourcc: 'DXT1' };
  assert.equal(fieldProblem(makeFieldBigfile('AKRONX'), 'AKRONX', tex), null);
  assert.match(fieldProblem(makeFieldBigfile('AKRONX', { width: 512, height: 1024, fourcc: 'DXT1' }), 'AKRONX', tex)!, /512x1024/);
  assert.equal(fieldProblem(makeFieldBigfile('AKRONX', { width: 1024, height: 2048, fourcc: 'DXT5' }), 'AKRONX', tex), null, 'another DXT format of the same size is fine');
  assert.match(fieldProblem(makeFieldBigfile('OTHERX'), 'AKRONX', tex)!, /no AKRONXFIELD_COL/);
  assert.match(fieldProblem(randomBytes(500), 'AKRONX', tex)!, /not a field bigfile/);
});
test('replaceEntry anyBase: an unknown original is replaced whole when accepted, refused when not', () => {
  const d = scratch(), f = path.join(d, 'qkl_fe2ig.ast');
  fs.writeFileSync(f, makeBgfa([{ hash: 0x10n, data: makeFieldBigfile('AKRONX', undefined, 5) }, { hash: 0x20n, data: randomBytes(100) }]));
  const next = makeFieldBigfile('AKRONX', undefined, 9), tex = { width: 1024, height: 2048, fourcc: 'DXT1' };
  const r = replaceEntry(f, 0x10n, next, { replaces: ['00'.repeat(32)], backupDir: path.join(d, 'bk'), anyBase: true, shrinkInPlace: true, accept: (cur) => fieldProblem(cur, 'AKRONX', tex) });
  assert.equal(r.status, 'written'); assert.ok(r.baseDiffers); assert.match(r.note, /base differs/);
  assert.equal(readEntry(f, 0x10n).sha, sha256(next));
  const r2 = replaceEntry(f, 0x20n, next, { replaces: ['00'.repeat(32)], backupDir: path.join(d, 'bk2'), anyBase: true, accept: (cur) => fieldProblem(cur, 'AKRONX', tex) });
  assert.equal(r2.status, 'refused'); assert.match(r2.note, /not a field bigfile/);
  const r3 = replaceEntry(f, 0x20n, next, { replaces: ['00'.repeat(32)], backupDir: path.join(d, 'bk3') });
  assert.equal(r3.status, 'refused', 'without anyBase the sha guard still refuses');
});
test('texInfo / sameFormat read DDS and p3R headers', () => {
  const a = texInfo(fakeDds(200, 1, { width: 256, height: 128, fourcc: 'DXT3' }))!;
  assert.deepEqual({ w: a.width, h: a.height, f: a.fourcc }, { w: 256, h: 128, f: 'DXT3' });
  assert.ok(sameFormat(a, texInfo(fakeDds(300, 2, { width: 256, height: 128, fourcc: 'DXT3' }))));
  assert.ok(!sameFormat(a, texInfo(fakeDds(300, 2, { width: 256, height: 128, fourcc: 'DXT5' }))));
  assert.equal(texInfo(Buffer.from('not a texture')), null);
});
test('zip: what writeZip writes, ZipFile reads back (stored and deflated entries, folders in names)', async () => {
  const d = scratch(), a = path.join(d, 'a.bin'), b = path.join(d, 'b.txt');
  fs.writeFileSync(a, randomBytes(70000)); fs.writeFileSync(b, 'x'.repeat(50000));
  const z = path.join(d, 'data.zip');
  await writeZip(z, [{ name: 'D3-Football-data/fields/a.bin', file: a }, { name: 'D3-Football-data/uniforms/manifest.json', file: b }]);
  const zf = new ZipFile(z);
  assert.ok(zf.read('D3-Football-data/fields/a.bin').equals(fs.readFileSync(a)));
  assert.equal(zf.read('D3-Football-data/uniforms/manifest.json').toString(), 'x'.repeat(50000));
  assert.ok(fs.statSync(z).size < 70000 + 2000, 'the text was deflated');
  assert.throws(() => zf.read('nope'), /no nope/);
  zf.close();
  // a damaged byte inside the first (stored, random) file is caught by its CRC
  const bad = path.join(d, 'bad.zip'), raw = fs.readFileSync(z), at = 30 + 'D3-Football-data/fields/a.bin'.length + 1000;
  raw.writeUInt8(raw.readUInt8(at) ^ 0xff, at); fs.writeFileSync(bad, raw);
  const zb = new ZipFile(bad); assert.throws(() => zb.read('D3-Football-data/fields/a.bin'), /damaged/); zb.close();
});

// the generic-roster re-key on a real standard-data DB (read from a local NCAA 14 copy; skipped when there is none)
const LOCAL = 'C:/Users/YOU/OneDrive/Desktop/FCS/FCS/BLUS31159-[NCAA Football 14]/PS3_GAME/USRDIR/qkl_boot.ast';
test('generic rosters: a standard-data DB keyed at 70 is re-keyed to 100 at the same length', { skip: !fs.existsSync(LOCAL) && 'no local NCAA 14 copy' }, async () => {
  const { parseTdb } = await import('../src/lib/tdb/index.ts');
  const { genericRosterStride, rewriteStandardData, STDA_ENTRY_HASH } = await import('../src/lib/ncaa14/stda.ts');
  const e = readEntry(LOCAL, STDA_ENTRY_HASH), bytes = new Uint8Array(e.bytes);
  const before = genericRosterStride(parseTdb(bytes));
  const rw = rewriteStandardData(bytes, { to: 100 });
  assert.equal(rw.bytes.length, bytes.length);
  assert.equal(genericRosterStride(parseTdb(rw.bytes)), 100);
  if (before === 70) assert.ok(rw.result.cells > 0);
  assert.equal(rewriteStandardData(rw.bytes, { to: 100 }).changed.length, 0, 'a second run changes nothing');
});
