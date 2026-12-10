// The BGFA header fix (offset shift, csize / delta widths) and the conference slot replacement, on synthetic files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { appendOffset, bigfileDeadBytes, compactBigfile, hasEntry, parseToc, putStream, putStreamCompact, readBigfile, recordWith, replaceSlots, sha256, slotDds, type SlotStream } from '../src/bgfa.ts';
import { Changes } from '../src/changes.ts';
import { setPayloadRoot, store } from '../src/payload.ts';
import { StepRefused, conferenceStep } from '../src/payload-steps.ts';
import type { Ctx } from '../src/steps.ts';
import { fakeDds, makeBgfa } from './bgfa-fixture.ts';

const CONF = 0x305ae6dd00ddc25cn, BOWL = 0xe3f9a2f5efa33906n, CP = 0x945c232c00000000n, BP = 0xfed68f7a00000000n;
const scratch = () => fs.mkdtempSync(path.join(import.meta.dirname, '..', '..', '.scratch', 'conf-'));
const z = (d: Buffer) => deflateSync(d);
// conflogos: offset 2 / csize 2 / delta 2, shift 3; bowllogos: offset 3 / csize 2 / delta 3, shift 3 (as in the game)
const CONF_LAYOUT = { flagsW: 1, pw: 1, offW: 2, csW: 2, usW: 2, shift: 3 }, BOWL_LAYOUT = { flagsW: 1, pw: 1, offW: 3, csW: 2, usW: 3, shift: 3 };
const slotsOf = (prefix: bigint, ids: number[], size: number) => ids.map((id) => { const d = fakeDds(size, id + 1); return { hash: prefix | BigInt(id), data: z(d), usize: d.length }; });

test('parseToc: byte 36 is the csize width, byte 37 the delta width, byte 38 the offset shift', () => {
  const entries = [{ hash: 1n, data: z(fakeDds(5000, 1)), usize: 5000 }, { hash: 2n, data: z(fakeDds(70000, 2)), usize: 70000 }];
  const b = makeBgfa(entries, BOWL_LAYOUT), t = parseToc(b);
  assert.deepEqual([b[35], b[36], b[37], b[38]], [3, 2, 3, 3]);
  assert.deepEqual({ ...t.widths }, { flagsW: 1, hashW: 8, offW: 3, csW: 2, usW: 3, shift: 3, nw: 0 });
  t.entries.forEach((r, i) => {
    assert.equal(r.off % 8, 0);
    assert.equal(r.csize, entries[i]!.data.length); assert.equal(r.usize, entries[i]!.usize, 'usize over 65,535 needs the 3-byte delta');
    assert.ok(slotDds(b, r).equals(fakeDds(entries[i]!.usize, i + 1)));
  });
});
test('compactBigfile / putStreamCompact: dead streams are dropped, every slot still reads the same, offsets stay aligned', () => {
  const b = makeBgfa(slotsOf(CP, [0, 1, 2], 2000), CONF_LAYOUT), t = parseToc(b), d = fakeDds(3000, 9), e = fakeDds(2500, 7);
  assert.ok(bigfileDeadBytes(b) < 16 * 3, 'a fresh bigfile has only padding');
  let big = putStream(b, t, t.entries[1]!, z(d), d.length);
  big = putStream(big, parseToc(big), parseToc(big).entries[1]!, z(e), e.length);   // two dead copies of slot 1 now
  assert.ok(bigfileDeadBytes(big) >= t.entries[1]!.csize + z(d).length);
  const small = compactBigfile(big), back = parseToc(small);
  assert.ok(small.length < big.length && bigfileDeadBytes(small) < 16 * 3);
  assert.ok(slotDds(small, back.entries[1]!).equals(e));
  for (const i of [0, 2]) assert.ok(slotDds(small, back.entries[i]!).equals(slotDds(b, t.entries[i]!)));
  back.entries.forEach((r) => { assert.equal(r.off % 16, 0); assert.ok(r.off + r.csize <= small.length); });
  assert.ok(compactBigfile(small).equals(small), 'compacting twice changes nothing');
  const t2 = parseToc(b), one = putStreamCompact(b, t2, t2.entries[1]!, z(e), e.length);
  assert.ok(one.equals(small), 'putStreamCompact = putStream + compactBigfile');
});
test('putStream / recordWith: offsets stored >> shift, aligned to max(16, 1 << shift), and values that do not fit are refused', () => {
  const b = makeBgfa(slotsOf(CP, [0, 1, 2], 2000), CONF_LAYOUT), t = parseToc(b), d = fakeDds(3000, 9);
  const big = putStream(b, t, t.entries[1]!, z(d), d.length), back = parseToc(big);
  assert.equal(back.entries[1]!.off, appendOffset(b.length, t.widths));
  assert.ok(slotDds(big, back.entries[1]!).equals(d));
  assert.ok(slotDds(big, back.entries[0]!).equals(slotDds(b, t.entries[0]!)));
  assert.throws(() => recordWith(Buffer.alloc(t.rec), t.widths, 8 * 65536, 10, 10), /offset 65536 does not fit a 2-byte/);
  assert.throws(() => recordWith(Buffer.alloc(t.rec), t.widths, 12, 10, 10), /not a multiple of 8/);
  assert.throws(() => recordWith(Buffer.alloc(t.rec), t.widths, 16, 70000, 70000), /csize 70000 does not fit/);
});
test('the 4/4/4 shift-0 layout of the archives and the team logo bigfile still reads as before', () => {
  const b = makeBgfa([{ hash: 7n, data: Buffer.from('abc') }]), t = parseToc(b);
  assert.deepEqual([t.widths.offW, t.widths.csW, t.widths.usW, t.widths.shift], [4, 4, 4, 0]);
  assert.equal(b.toString('latin1', t.entries[0]!.off, t.entries[0]!.off + 3), 'abc');
});

// a fake copy: qkl_interface.ast with conflogos and bowllogos, qkl_fe2ig.ast with conflogos only
function world() {
  const root = scratch(), usr = path.join(root, 'copy', 'PS3_GAME', 'USRDIR'); fs.mkdirSync(usr, { recursive: true });
  const conf = makeBgfa(slotsOf(CP, [0, 1, 2, 3, 50], 1200), CONF_LAYOUT), bowl = makeBgfa(slotsOf(BP, [0, 1, 2, 27], 1800), BOWL_LAYOUT);
  fs.writeFileSync(path.join(usr, 'qkl_interface.ast'), makeBgfa([{ hash: 0x11n, data: Buffer.alloc(40, 1) }, { hash: CONF, data: conf }, { hash: BOWL, data: bowl }, { hash: 0x22n, data: Buffer.alloc(40, 2) }]));
  fs.writeFileSync(path.join(usr, 'qkl_fe2ig.ast'), makeBgfa([{ hash: CONF, data: conf }, { hash: 0x33n, data: Buffer.alloc(40, 3) }]));
  const pay = path.join(root, 'payload'), put = (rel: string, b: Buffer | string) => { const f = path.join(pay, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); };
  const art = (name: string, prefix: bigint, size: number, orig: Buffer, ids: number[]) => ids.map((id) => {
    const d = fakeDds(size, 100 + id), raw = z(d), file = `${name}/${id}.zdds`; put(file, raw);
    const o = parseToc(orig), r = o.entries.find((x) => x.hash === (prefix | BigInt(id)))!;
    return { id, innerHash: (prefix | BigInt(id)).toString(16).padStart(16, '0'), conference: `C${id}`, file, sha256: sha256(raw), bytes: raw.length, usize: d.length, ddsSha256: sha256(d), originalDdsSha256: sha256(slotDds(orig, r)) };
  });
  const manifest = { format: 'zlib-dds', shared: 'combined', targets: [
    { name: 'conflogos', entry: '305ae6dd00ddc25c', archives: ['qkl_interface.ast', 'qkl_fe2ig.ast'], replaces: [sha256(conf)], slots: art('conflogos', CP, 1200, conf, [0, 2]) },
    { name: 'bowllogos', entry: 'e3f9a2f5efa33906', archives: ['qkl_interface.ast', 'qkl_fe2ig.ast'], replaces: [sha256(bowl)], slots: art('bowllogos', BP, 1800, bowl, [1]) },
  ] };
  put('conference/manifest.json', JSON.stringify(manifest)); // the files above were written under payload/<name>/: move them under conference/
  for (const n of ['conflogos', 'bowllogos']) fs.renameSync(path.join(pay, n), path.join(pay, 'conference', n));
  setPayloadRoot(pay);
  const log: string[] = [];
  const ctx = (over: Partial<Ctx> = {}): Ctx => ({
    src: { rpcs3: root, gamesYml: '', disc: path.join(root, 'orig'), hdd: '', hdd0: '' }, dest: path.join(root, 'copy'), destHdd: '', dry: false,
    changes: new Changes(false, 'stamp', (s) => log.push(s)), patches: [], say: (s = '') => log.push(s), differ: (s: string) => log.push(`DIFF ${s}`), payload: (s) => store(s),
    backupDir: (w) => path.join(root, 'backups', w), force: false, rosterPrefix: 'target', ...over,
  });
  return { root, usr, conf, bowl, manifest, ctx, log };
}

test('replaceSlots: slots found by inner hash; others unchanged; second run already; a different original is refused', () => {
  const w = world(), f = path.join(w.usr, 'qkl_interface.ast'), t = w.manifest.targets[0]!;
  const slots: SlotStream[] = t.slots.map((s) => ({ innerHash: BigInt(`0x${s.innerHash}`), label: s.conference, raw: fs.readFileSync(path.join(w.root, 'payload', 'conference', s.file)), usize: s.usize, ddsSha256: s.ddsSha256, originalDdsSha256: s.originalDdsSha256 }));
  const before = fs.readFileSync(f);
  assert.equal(replaceSlots(f, CONF, slots, { replaces: t.replaces, backupDir: path.join(w.root, 'bk'), dry: true }).status, 'would write');
  assert.ok(fs.readFileSync(f).equals(before));
  const r = replaceSlots(f, CONF, slots, { replaces: t.replaces, backupDir: path.join(w.root, 'bk') });
  assert.equal(r.status, 'written');
  const { bytes, toc } = readBigfile(f, CONF), orig = parseToc(w.conf);
  for (const e of toc.entries) {
    const s = t.slots.find((x) => x.innerHash === e.hash.toString(16).padStart(16, '0'));
    if (s) assert.equal(sha256(slotDds(bytes, e)), s.ddsSha256);
    else assert.ok(slotDds(bytes, e).equals(slotDds(w.conf, orig.entries[e.index]!)), `slot ${e.hash.toString(16)} untouched`);
  }
  assert.equal(replaceSlots(f, CONF, slots, { replaces: t.replaces, backupDir: path.join(w.root, 'bk2') }).status, 'already');
  const g = path.join(w.usr, 'qkl_fe2ig.ast');
  assert.equal(replaceSlots(g, CONF, slots, { replaces: ['00'.repeat(32)], backupDir: path.join(w.root, 'bk3') }).status, 'refused');
});
test('conference step: conflogos into both archives, bowllogos where it exists, check files refused', () => {
  const w = world(); conferenceStep(w.ctx());
  for (const a of ['qkl_interface.ast', 'qkl_fe2ig.ast']) {
    const { bytes, toc } = readBigfile(path.join(w.usr, a), CONF), e = toc.entries.find((x) => x.hash === (CP | 2n))!;
    assert.equal(sha256(slotDds(bytes, e)), w.manifest.targets[0]!.slots[1]!.ddsSha256, a);
  }
  const { bytes, toc } = readBigfile(path.join(w.usr, 'qkl_interface.ast'), BOWL);
  assert.equal(sha256(slotDds(bytes, toc.entries.find((x) => x.hash === (BP | 1n))!)), w.manifest.targets[1]!.slots[0]!.ddsSha256);
  assert.ok(!hasEntry(path.join(w.usr, 'qkl_fe2ig.ast'), BOWL));
  assert.ok(w.log.some((l) => /bowllogos in qkl_fe2ig.ast: the archive has no entry/.test(l)));
  const size = fs.statSync(path.join(w.usr, 'qkl_interface.ast')).size; conferenceStep(w.ctx());
  assert.equal(fs.statSync(path.join(w.usr, 'qkl_interface.ast')).size, size, 'second run writes nothing');
  // a manifest pointing at a check file is refused before anything is read
  const m = JSON.parse(fs.readFileSync(path.join(w.root, 'payload', 'conference', 'manifest.json'), 'utf8')); m.targets[0].slots[0].file = 'check/conflogos.bin';
  fs.writeFileSync(path.join(w.root, 'payload', 'conference', 'manifest.json'), JSON.stringify(m));
  assert.throws(() => conferenceStep(w.ctx()), /never installed/);
});
test('conference step: on another base, slots of the same format are replaced and the difference is listed; a slot of another format is skipped', () => {
  const w = world(), f = path.join(w.usr, 'qkl_interface.ast');
  const other = makeBgfa(slotsOf(CP, [0, 1, 2, 3, 50], 1300), CONF_LAYOUT);
  fs.writeFileSync(f, makeBgfa([{ hash: CONF, data: other }, { hash: BOWL, data: w.bowl }]));
  const before = fs.readFileSync(f);
  conferenceStep(w.ctx());
  const { bytes, toc } = readBigfile(f, CONF);
  assert.equal(sha256(slotDds(bytes, toc.entries.find((x) => x.hash === (CP | 2n))!)), w.manifest.targets[0]!.slots[1]!.ddsSha256);
  assert.ok(w.log.some((l) => /^DIFF conference art: conflogos in qkl_interface.ast was not the original/.test(l)));
  assert.notDeepEqual(fs.readFileSync(f), before);
  // a slot of another size is skipped, the rest still written
  const odd = makeBgfa([0, 1, 2, 3, 50].map((id) => { const d = fakeDds(1200, 7 + id, id === 0 ? { width: 128 } : {}); return { hash: CP | BigInt(id), data: z(d), usize: d.length }; }), CONF_LAYOUT);
  fs.writeFileSync(f, makeBgfa([{ hash: CONF, data: odd }, { hash: BOWL, data: w.bowl }])); w.log.length = 0;
  conferenceStep(w.ctx());
  assert.ok(w.log.some((l) => /skipped: conflogos 0 C0 \(the slot is 128x64 DXT5/.test(l)), w.log.join('\n'));
  const after = readBigfile(f, CONF);
  assert.equal(sha256(slotDds(after.bytes, after.toc.entries.find((x) => x.hash === (CP | 2n))!)), w.manifest.targets[0]!.slots[1]!.ddsSha256);
  setPayloadRoot(null);
});
