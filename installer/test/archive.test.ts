// Archive entry replacement and logo insertion on small synthetic archives in .scratch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { LOGO_BIGFILE, SCOREBUG_LOGO, archiveToc, insertLogos, logoDds, parseToc, readEntry, replaceEntry, sha256 } from '../src/bgfa.ts';
import { LEAGUE_HASH, fakeDds, makeArchives, makeBgfa } from './bgfa-fixture.ts';

const scratch = () => fs.mkdtempSync(path.join(import.meta.dirname, '..', '..', '.scratch', 'test-'));
const tocOf = (f: string) => { const fd = fs.openSync(f, 'r'); try { return archiveToc(fd); } finally { fs.closeSync(fd); } };
const others = (f: string, skip: bigint) => tocOf(f).entries.filter((e) => e.hash !== skip).map((e) => readEntry(f, e.hash).sha);

test('parseToc reads both flag widths', () => {
  const a = makeBgfa([{ hash: 5n, data: Buffer.from('hello') }], { flagsW: 2 }), b = makeBgfa([{ hash: 6n, data: Buffer.from('world!') }], { flagsW: 1, pw: 1 });
  const ta = parseToc(a), tb = parseToc(b);
  assert.equal(ta.widths.flagsW, 2); assert.equal(tb.widths.flagsW, 1);
  assert.equal(a.toString('latin1', ta.entries[0]!.off, ta.entries[0]!.off + 5), 'hello');
  assert.equal(b.toString('latin1', tb.entries[0]!.off, tb.entries[0]!.off + 6), 'world!');
});

test('replaceEntry: same length in place, then already; backup holds the original', () => {
  const d = scratch(), f = path.join(d, 'qkl_misc.ast'), { misc, league } = makeArchives(); fs.writeFileSync(f, misc);
  const before = others(f, LEAGUE_HASH), next = randomBytes(league.length), bk = path.join(d, 'bk');
  const dry = replaceEntry(f, LEAGUE_HASH, next, { replaces: [sha256(league)], backupDir: bk, dry: true });
  assert.equal(dry.status, 'would write'); assert.ok(fs.readFileSync(f).equals(misc), 'dry run changes nothing'); assert.ok(!fs.existsSync(bk));
  const r = replaceEntry(f, LEAGUE_HASH, next, { replaces: [sha256(league)], backupDir: bk });
  assert.equal(r.status, 'written'); assert.match(r.note, /in place/);
  assert.equal(fs.statSync(f).size, misc.length);
  assert.equal(readEntry(f, LEAGUE_HASH).sha, sha256(next));
  assert.deepEqual(others(f, LEAGUE_HASH), before);
  const m = JSON.parse(fs.readFileSync(path.join(bk, 'manifest.json'), 'utf8'));
  assert.equal(m.items[0].shaBefore, sha256(league));
  assert.ok(fs.readFileSync(m.items[0].backupFile).equals(league));
  assert.equal(replaceEntry(f, LEAGUE_HASH, next, { replaces: [sha256(league)], backupDir: bk }).status, 'already');
});
test('replaceEntry: refuses an entry that is not the expected original, and changes nothing', () => {
  const d = scratch(), f = path.join(d, 'qkl_misc.ast'), { misc } = makeArchives(); fs.writeFileSync(f, misc);
  const r = replaceEntry(f, LEAGUE_HASH, randomBytes(4096), { replaces: ['00'.repeat(32)], backupDir: path.join(d, 'bk') });
  assert.equal(r.status, 'refused'); assert.ok(fs.readFileSync(f).equals(misc));
});
test('replaceEntry: another length is appended at the end and the record repointed', () => {
  const d = scratch(), f = path.join(d, 'qkl_misc.ast'), { misc, league } = makeArchives(); fs.writeFileSync(f, misc);
  const before = others(f, LEAGUE_HASH), next = randomBytes(5000), oldOff = readEntry(f, LEAGUE_HASH).rec.off;
  const r = replaceEntry(f, LEAGUE_HASH, next, { replaces: [sha256(league)], backupDir: path.join(d, 'bk') });
  assert.equal(r.status, 'written'); assert.match(r.note, /end of the archive/);
  const now = readEntry(f, LEAGUE_HASH);
  assert.equal(now.sha, sha256(next)); assert.equal(now.rec.off % 16, 0); assert.ok(now.rec.off >= misc.length);
  assert.equal(now.rec.csize, 5000); assert.equal(now.rec.usize, 5000);
  assert.ok(fs.readFileSync(f).subarray(oldOff, oldOff + league.length).equals(league), 'old bytes stay as dead space');
  assert.deepEqual(others(f, LEAGUE_HASH), before);
});

test('insertLogos: menu and score bug slots set, others untouched, second run already; bigfile moved to the end', () => {
  const d = scratch(), f = path.join(d, 'qkl_interface.ast'), { iface } = makeArchives(); fs.writeFileSync(f, iface);
  const before = Array.from({ length: 6 }, (_, i) => sha256(logoDds(f, i)));
  const dds = fakeDds(500, 1), logos = [{ tlgl: 2, team: 'Test College', raw: deflateSync(dds), usize: dds.length }];
  const outerBefore = others(f, LOGO_BIGFILE);
  const dry = insertLogos(f, logos, { backupDir: path.join(d, 'bk'), dry: true });
  assert.equal(dry.written.length, 2); assert.ok(fs.readFileSync(f).equals(iface));
  const r = insertLogos(f, logos, { backupDir: path.join(d, 'bk') });
  assert.deepEqual(r.written, ['Test College menu (#2)', `Test College score bug (#${SCOREBUG_LOGO + 2})`]);
  assert.ok(logoDds(f, 2).equals(dds)); assert.ok(logoDds(f, SCOREBUG_LOGO + 2).equals(dds));
  for (const i of [0, 1, 3, 4, 5]) assert.equal(sha256(logoDds(f, i)), before[i], `slot ${i}`);
  assert.deepEqual(others(f, LOGO_BIGFILE), outerBefore, 'the other archive entries are untouched');
  assert.ok(readEntry(f, LOGO_BIGFILE).rec.off >= iface.length, 'the grown bigfile went to the end of the archive');
  const size = fs.statSync(f).size;
  const again = insertLogos(f, logos, { backupDir: path.join(d, 'bk2') });
  assert.equal(again.written.length, 0); assert.equal(again.already, 2); assert.equal(fs.statSync(f).size, size);
  // a third team: the bigfile is now at the end, so it is rewritten in place there and its old bytes backed up
  const dds2 = fakeDds(400, 2), r3 = insertLogos(f, [{ tlgl: 7, team: 'Other', raw: deflateSync(dds2), usize: dds2.length }], { backupDir: path.join(d, 'bk3'), scorebug: false });
  assert.deepEqual(r3.written, ['Other menu (#7)']);
  assert.ok(logoDds(f, 2).equals(dds) && logoDds(f, 7).equals(dds2));
  assert.equal(sha256(logoDds(f, SCOREBUG_LOGO + 7)), sha256(logoDds(path.join(d, 'qkl_interface.ast'), SCOREBUG_LOGO + 7)));
  const m3 = JSON.parse(fs.readFileSync(path.join(d, 'bk3', 'manifest.json'), 'utf8')); assert.ok(m3.items[0].backupFile);
});
test('insertLogos: rejects a TLGL outside the menu range and a stream that is not a DDS', () => {
  const d = scratch(), f = path.join(d, 'qkl_interface.ast'); fs.writeFileSync(f, makeArchives().iface);
  const dds = fakeDds(200, 4);
  assert.throws(() => insertLogos(f, [{ tlgl: SCOREBUG_LOGO, team: 'X', raw: deflateSync(dds), usize: dds.length }], { backupDir: path.join(d, 'bk') }), /outside/);
  assert.throws(() => insertLogos(f, [{ tlgl: 1, team: 'X', raw: deflateSync(Buffer.from('not a dds')), usize: 9 }], { backupDir: path.join(d, 'bk') }), /not a 9-byte DDS/);
});

test('gather: a PNG becomes a 512x512 DXT5 DDS with 10 mip levels, the stock logo form', async () => {
  // @ts-expect-error plain JS modules without types
  const { pngToLogoDds, checkLogoDds } = await import('../gather.mjs');
  // @ts-expect-error plain JS module without types
  const img = await import('../../tools/uniforms/src/img.mjs');
  const pic = img.blank(300, 150, [200, 30, 40, 255]);
  const dds: Buffer = await pngToLogoDds(img.encodePng(pic));
  checkLogoDds(dds, 'test');
  assert.equal(dds.length, 349680);
  assert.equal(dds.readUInt32LE(8), 0xa1007, 'header flags as in the game');
  assert.throws(() => checkLogoDds(fakeDds(300), 'x'), /512x512/);
});
