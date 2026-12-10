// The painted-field step on a synthetic qkl_fe2ig.ast: in place when shorter, appended when longer, already, refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readEntry, replaceEntry, sha256 } from '../src/bgfa.ts';
import { Changes } from '../src/changes.ts';
import { setPayloadRoot, store } from '../src/payload.ts';
import { StepRefused, fieldsStep } from '../src/payload-steps.ts';
import type { Ctx } from '../src/steps.ts';
import { makeBgfa } from './bgfa-fixture.ts';

const H = { a: 0xa1n, b: 0xb2n, c: 0xc3n, d: 0xd4n, other: 0xeen };
const hex = (h: bigint) => h.toString(16).padStart(16, '0');

function world() {
  const root = fs.mkdtempSync(path.join(import.meta.dirname, '..', '..', '.scratch', 'fields-')), usr = path.join(root, 'copy', 'PS3_GAME', 'USRDIR');
  fs.mkdirSync(usr, { recursive: true });
  const orig = { a: randomBytes(3000), b: randomBytes(1000), c: randomBytes(2000), d: randomBytes(1500), other: randomBytes(500) };
  const next = { a: randomBytes(2200), b: randomBytes(1600), c: orig.c, d: randomBytes(900) };
  const f = path.join(usr, 'qkl_fe2ig.ast');
  fs.writeFileSync(f, makeBgfa([{ hash: H.a, data: orig.a }, { hash: H.b, data: orig.b }, { hash: H.c, data: next.c }, { hash: H.d, data: orig.d }, { hash: H.other, data: orig.other }]));
  const pay = path.join(root, 'payload', 'fields'); fs.mkdirSync(pay, { recursive: true });
  const entries = (['a', 'b', 'c', 'd'] as const).map((k) => {
    fs.writeFileSync(path.join(pay, `${k}.bin`), next[k]);
    const replaces = k === 'd' ? ['00'.repeat(32)] : [sha256(orig[k])];
    return { flid: k.toUpperCase(), team: `Team ${k}`, hash: hex(H[k]), file: `${k}.bin`, sha256: sha256(next[k]), bytes: next[k].length, usize: next[k].length, replaces, fitsInPlace: next[k].length <= orig[k].length };
  });
  fs.writeFileSync(path.join(pay, 'manifest.json'), JSON.stringify({ archive: 'qkl_fe2ig.ast', entries }));
  setPayloadRoot(path.join(root, 'payload'));
  const log: string[] = [];
  const ctx = (over: Partial<Ctx> = {}): Ctx => ({
    src: { rpcs3: root, gamesYml: '', disc: path.join(root, 'orig'), hdd: '', hdd0: '' }, dest: path.join(root, 'copy'), destHdd: '', dry: false,
    changes: new Changes(false, 'stamp', (s) => log.push(s)), patches: [], say: (s = '') => log.push(s), differ: (s: string) => log.push(`DIFF ${s}`), payload: (s) => store(s),
    backupDir: (w) => path.join(root, 'backups', w), force: false, rosterPrefix: 'target', ...over,
  });
  return { root, f, orig, next, ctx, log, pay, entries };
}

test('replaceEntry shrinkInPlace: a shorter stream goes into the old slot and the record gets the new lengths', () => {
  const w = world(), before = readEntry(w.f, H.a).rec, size = fs.statSync(w.f).size;
  const r = replaceEntry(w.f, H.a, w.next.a, { replaces: [sha256(w.orig.a)], backupDir: path.join(w.root, 'bk'), shrinkInPlace: true });
  assert.equal(r.how, 'in place');
  const now = readEntry(w.f, H.a);
  assert.equal(now.rec.off, before.off); assert.equal(now.rec.csize, 2200); assert.equal(now.rec.usize, 2200);
  assert.equal(now.sha, sha256(w.next.a)); assert.equal(fs.statSync(w.f).size, size);
  const m = JSON.parse(fs.readFileSync(path.join(w.root, 'bk', 'manifest.json'), 'utf8'));
  assert.ok(fs.readFileSync(m.items[0].backupFile).equals(w.orig.a)); assert.notEqual(m.items[0].recordBefore, m.items[0].recordAfter);
  // without shrinkInPlace a shorter stream is appended (the league step's behaviour)
  const w2 = world(), r2 = replaceEntry(w2.f, H.a, w2.next.a, { replaces: [sha256(w2.orig.a)], backupDir: path.join(w2.root, 'bk') });
  assert.equal(r2.how, 'appended');
  setPayloadRoot(null);
});
test('fields step: in place, appended, already; an entry that is not a field is refused and listed, the rest goes on', () => {
  const w = world(), other = readEntry(w.f, H.other).sha;
  const dry = w.ctx({ dry: true }), before = fs.readFileSync(w.f);
  fieldsStep(dry); assert.ok(fs.readFileSync(w.f).equals(before), 'dry run writes nothing');
  assert.match(w.log.find((l) => /4 fields:/.test(l))!, /1 would be written in place, 1 appended, 1 already in place, 1 refused/);
  fieldsStep(w.ctx());
  assert.ok(w.log.some((l) => /^DIFF painted fields NOT written for 1 teams/.test(l)));
  assert.equal(readEntry(w.f, H.a).sha, sha256(w.next.a));
  const b = readEntry(w.f, H.b); assert.equal(b.sha, sha256(w.next.b)); assert.ok(b.rec.off >= before.length, 'longer field appended at the end');
  assert.equal(readEntry(w.f, H.d).sha, sha256(w.orig.d), 'refused entry untouched');
  assert.equal(readEntry(w.f, H.other).sha, other);
  // fix the refused entry's guard and run again: a and b are already done, d is written
  const m = JSON.parse(fs.readFileSync(path.join(w.pay, 'manifest.json'), 'utf8')); m.entries[3].replaces = [sha256(w.orig.d)];
  fs.writeFileSync(path.join(w.pay, 'manifest.json'), JSON.stringify(m)); w.log.length = 0;
  fieldsStep(w.ctx());
  assert.match(w.log.find((l) => /4 fields:/.test(l))!, /1 written in place, 0 appended, 3 already in place, 0 refused/);
  assert.equal(readEntry(w.f, H.d).sha, sha256(w.next.d));
  setPayloadRoot(null);
});
test('fields step: a payload file that does not match its manifest stops before writing', () => {
  const w = world(), before = fs.readFileSync(w.f);
  fs.writeFileSync(path.join(w.pay, 'a.bin'), randomBytes(2200));
  assert.throws(() => fieldsStep(w.ctx()), /does not match its manifest/);
  assert.ok(fs.readFileSync(w.f).equals(before));
  setPayloadRoot(null);
});
