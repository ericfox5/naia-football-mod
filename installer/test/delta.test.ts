// delta.ts: a target is made from ranges of base files and of the data files, and checked by its sha256.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { applyTarget, basesUsed, fileReader, partsReader, sha256Of, type Delta } from '../src/delta.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
test('a target is written from base ranges and literal ranges, across data-file parts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-test-'));
  try {
    const base = randomBytes(5000), lit = randomBytes(3000), PART = 1024;
    fs.writeFileSync(path.join(dir, 'base.bin'), base);
    const parts: string[] = [];
    for (let i = 0; i * PART < lit.length; i++) { const f = path.join(dir, `data.${i}`); fs.writeFileSync(f, lit.subarray(i * PART, (i + 1) * PART)); parts.push(f); }
    const want = Buffer.concat([base.subarray(100, 2100), lit.subarray(500, 2900), base.subarray(0, 50)]);
    const t: Delta['targets'][number] = { name: 'out.bin', size: want.length, sha256: sha(want), ops: [[0, 100, 2000], [-1, 500, 2400], [0, 0, 50]] };
    const b = fileReader(path.join(dir, 'base.bin')), l = partsReader(parts, PART, lit.length);
    assert.equal(sha256Of(b), sha(base));
    assert.equal(applyTarget(t, [b], l, null), t.sha256, 'hash only');
    const out = path.join(dir, 'out.bin');
    assert.equal(applyTarget(t, [b], l, out), t.sha256);
    assert.ok(fs.readFileSync(out).equals(want));
    assert.deepEqual([...basesUsed([t])], [0]);
    // a range past the end of a base is refused, and a wrong length is noticed
    assert.throws(() => applyTarget({ ...t, ops: [[0, 4000, 2000]] }, [b], l, null), /ends after the end/);
    assert.throws(() => applyTarget({ ...t, size: want.length + 1 }, [b], l, null), /bytes made/);
    // an empty file
    const empty = path.join(dir, 'empty'); assert.equal(applyTarget({ name: 'e', size: 0, sha256: sha(Buffer.alloc(0)), ops: [] }, [b], l, empty), sha(Buffer.alloc(0))); assert.equal(fs.statSync(empty).size, 0);
    b.close(); l.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
