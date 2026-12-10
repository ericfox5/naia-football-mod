// Base classification against a small table, the streamed hash, and the shipped table's shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { classify, loadTable, sha256File } from '../src/base.ts';
import { SOURCE } from '../src/constants.ts';

const table = loadTable(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'known-archives.json'), 'utf8')));
const h = (s: string) => s.padEnd(64, '0');
const m = (file: string, size: number, sha: string) => ({ file, size, sha256: sha });
const A1 = m('a.ast', 10, 'aa00000000000000000000000000000000000000000000000000000000000001');
const A2 = m('a.ast', 10, 'aa00000000000000000000000000000000000000000000000000000000000002');
const A3 = m('a.ast', 11, 'aa00000000000000000000000000000000000000000000000000000000000003');
const B1 = m('b.ast', 20, 'bb00000000000000000000000000000000000000000000000000000000000001');
const B3 = m('b.ast', 21, 'bb00000000000000000000000000000000000000000000000000000000000003');

test('stock when every archive is a stock file (and says which came from records)', () => {
  const c = classify([A1, B1], table);
  assert.equal(c.base, 'stock');
  assert.deepEqual(c.unverified, ['b.ast']);
});
test('fcs when the non-stock archives are all FCS files; a file shared with stock does not count against it', () => {
  assert.equal(classify([A2, B1], table).base, 'fcs');
});
test('cfbr', () => { assert.equal(classify([A3, B3], table).base, 'cfbr'); });
test('unknown: an unlisted hash, a size mismatch, a mix of mods, nothing measured', () => {
  assert.equal(classify([m('a.ast', 10, h('ff')), B1], table).base, 'unknown');
  assert.equal(classify([m('a.ast', 99, A1.sha256), B1], table).base, 'unknown');
  assert.equal(classify([A2, B3], table).base, 'unknown');
  assert.equal(classify([], table).base, 'unknown');
  assert.match(classify([m('a.ast', 10, h('ff'))], table).summary, /not a known file/);
});
test('file names compare without case, hashes too', () => {
  assert.equal(classify([{ ...A1, file: 'A.AST', sha256: A1.sha256.toUpperCase() }, B1], table).base, 'stock');
});
test('sha256File streams a file', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'd3-')), 'x.bin');
  const data = Buffer.alloc(9 << 20, 7); fs.writeFileSync(f, data);
  assert.equal(await sha256File(f), createHash('sha256').update(data).digest('hex'));
  fs.rmSync(path.dirname(f), { recursive: true });
});
test('the shipped table: every entry names a disc archive, a 64-digit hash and a known base', () => {
  const t = loadTable(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'data', 'known-archives.json'), 'utf8')));
  for (const f of t.files) {
    assert.ok((SOURCE.archives as readonly string[]).includes(f.file), f.file);
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.ok(f.bases.length && f.bases.every((b) => ['stock', 'cfbr', 'fcs'].includes(b)));
  }
  const keys = t.files.map((f) => f.sha256); assert.equal(new Set(keys).size, keys.length, 'no duplicates');
});
