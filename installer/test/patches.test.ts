// Patch merge / enable / uninstall on sample files, and the own-saves entry built from its table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OWN_SAVES, ownSavesBlock, mayShip } from '../src/constants.ts';
import { disablePatches, enablePatches, entryForGame, isEnabled, listedFor, mergePatches, unlistPatches } from '../src/patches.ts';

const fx = (f: string) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', f), 'utf8');
const HASH = 'PPU-62e25ebc1957382b34f2778554943e40d6d84e3c';
const OTHER = 'PPU-f4c713c703422fec291923adf79305b5626d171b';
const D3 = { serial: 'DIII00026', title: 'D3 Football', versions: ['01.00', '01.02'] };
const NCAA = { serial: 'BLUS31159', title: 'NCAA Football 14', versions: ['01.00', '01.02'] };
const shipped = fx('imported_patch.yml').split('\n').slice(3, 12).join('\n') + '\n'; // "Test: shipped fix" as in the file
const fresh = `  "Test: new fix":\n    Games:\n      "NCAA Football 14":\n        BLUS31159: [ 01.00, 01.02 ]\n    Author: "fixture"\n    Patch Version: 1.0\n    Patch:\n      - [ be32, 0x00300000, 0x60000000 ]\n`;
const entries = [{ name: OWN_SAVES.name, block: ownSavesBlock(D3), replace: true }, { name: 'Test: shipped fix', block: shipped }, { name: 'Test: new fix', block: fresh }];
const names = entries.map((e) => e.name);
const section = (text: string, hash: string) => { const i = text.indexOf(`${hash}:`); const j = text.indexOf('\nPPU-', i + 1); return text.slice(i, j < 0 ? undefined : j); };

test('own-saves entry: one utf8 line per patched row of the table, none for unpatched rows', () => {
  const b = ownSavesBlock(D3);
  for (const s of OWN_SAVES.strings) assert.equal(b.includes(`0x${s.addr.toString(16).padStart(8, '0')}, "DIII00026"`), s.patch, s.what);
  assert.match(b, /Patch Version: 1\.1/);
  assert.throws(() => ownSavesBlock({ ...D3, serial: 'D3' }), /9 characters/);
});
test('never ship the personal sign-in entry', () => {
  assert.equal(mayShip('FCS online: league sign-in (personal, do not share)'), false);
  assert.equal(mayShip('FCS mod: jersey #0'), true);
});
test('entryForGame: the shipped copy lists only the new game', () => {
  const e = entryForGame(fresh, D3);
  assert.match(e, /"D3 Football":\n {8}DIII00026: \[ 01\.00, 01\.02 \]/);
  assert.doesNotMatch(e, /BLUS31159/);
  assert.match(e, /0x00300000/);
});

test('merge: adds the game to existing entries, adds missing ones, keeps other games and hashes', () => {
  const before = fx('imported_patch.yml');
  const r = mergePatches(before, HASH, entries, D3);
  assert.deepEqual(r.results, { [OWN_SAVES.name]: 'added', 'Test: shipped fix': 'game added', 'Test: new fix': 'added' });
  assert.deepEqual(r.differs, []);
  assert.match(r.text, /"Test: shipped fix":\n {4}Games:\n {6}"NCAA Football 14":\n {8}BLUS31159: \[ 01\.00, 01\.02 \]\n {6}"D3 Football":\n {8}DIII00026: \[ 01\.00, 01\.02 \]/);
  assert.equal(section(r.text, OTHER), section(before, OTHER), 'other hash untouched');
  assert.ok(r.text.includes(`"Someone else's entry":\n    Games:\n      "NCAA Football 14":\n        BLUS31159: [ 01.02 ]`));
  assert.match(r.text, /0x00300000, 0x60000000 \]\n\nPPU-f4c7/, 'new entries go at the end of the section, blank line before the next section kept');
  assert.deepEqual(listedFor(r.text, HASH, names, D3), names);
  assert.deepEqual(listedFor(r.text, HASH, names, NCAA), ['Test: shipped fix']);
});
test('merge: idempotent', () => {
  const once = mergePatches(fx('imported_patch.yml'), HASH, entries, D3).text;
  const twice = mergePatches(once, HASH, entries, D3);
  assert.equal(twice.text, once);
  assert.ok(Object.values(twice.results).every((v) => v === 'already'));
});
test('merge: a different copy of a shared entry is kept and reported; the own-saves entry is replaced', () => {
  const once = mergePatches(fx('imported_patch.yml'), HASH, entries, D3).text;
  const changed = entries.map((e) => (e.name === 'Test: shipped fix' ? { ...e, block: e.block.replace('0x60000000', '0x7c000000') } : e));
  const old = once.replace(`[ utf8, 0x${OWN_SAVES.strings[5]!.addr.toString(16).padStart(8, '0')}, "DIII00026" ]`, '[ utf8, 0x01234567, "DIII00026" ]');
  const r = mergePatches(old, HASH, changed, D3);
  assert.deepEqual(r.differs, ['Test: shipped fix']);
  assert.equal(r.results[OWN_SAVES.name], 'replaced');
  assert.equal(r.text, once);
});
test('merge: empty or missing file', () => {
  const r = mergePatches(null, HASH, entries, D3);
  assert.ok(r.text.startsWith(`Version: 1.2\n\n${HASH}:\n  "${OWN_SAVES.name}":`));
  assert.equal(mergePatches(r.text, HASH, entries, D3).text, r.text);
});
test('merge then unlist gives the original file back', () => {
  const before = fx('imported_patch.yml');
  const merged = mergePatches(before, HASH, entries, D3).text;
  const u = unlistPatches(merged, HASH, names, D3);
  assert.deepEqual(u.removed.sort(), [OWN_SAVES.name, 'Test: new fix'].sort());
  assert.deepEqual(u.unlisted, ['Test: shipped fix']);
  assert.equal(u.text, before);
  assert.equal(unlistPatches(before, HASH, names, D3).text, before);
});

test('enable: switches the entries on for the new game only, idempotent', () => {
  const before = fx('patch_config.yml');
  const r = enablePatches(before, HASH, names, D3);
  assert.deepEqual(r.changed, names);
  for (const n of names) assert.ok(isEnabled(r.text, HASH, n, D3), n);
  assert.ok(isEnabled(r.text, HASH, 'Test: shipped fix', NCAA), 'NCAA switch kept');
  assert.ok(r.text.includes(`"Someone else's entry":\n    NCAA Football 14:\n      BLUS31159:\n        01.02:\n          Enabled: false`), 'other switches untouched');
  assert.ok(r.text.includes(`  "Test: shipped fix":\n    NCAA Football 14:\n      BLUS31159:\n        01.00:\n          Enabled: true\n        01.02:\n          Enabled: true\n    D3 Football:\n      DIII00026:\n        01.00:\n          Enabled: true\n        01.02:\n          Enabled: true\n`));
  assert.equal(section(r.text, OTHER), section(before, OTHER));
  const again = enablePatches(r.text, HASH, names, D3);
  assert.deepEqual(again, { text: r.text, changed: [] });
});
test('enable: turns a switched-off version back on', () => {
  const off = enablePatches(fx('patch_config.yml'), HASH, names, D3).text.replace(/(D3 Football:\n {6}DIII00026:\n {8}01\.00:\n {10}Enabled: )true/, '$1false');
  assert.ok(!isEnabled(off, HASH, 'Test: shipped fix', D3));
  assert.ok(isEnabled(enablePatches(off, HASH, names, D3).text, HASH, 'Test: shipped fix', D3));
});
test('enable then disable gives the original file back; CRLF kept', () => {
  const before = fx('patch_config.yml').replace(/\n/g, '\r\n');
  const on = enablePatches(before, HASH, names, D3).text;
  assert.ok(on.includes('\r\n') && !/[^\r]\n/.test(on));
  const off = disablePatches(on, HASH, names, D3);
  assert.equal(off.text, before);
  assert.deepEqual(off.changed, names);
});

// Division III and Division II side by side in one RPCS3: each game has its own own-saves entry and its own switches
test('side by side: D3 and D2 entries and switches live next to each other; removing one leaves the other', () => {
  const D2 = { serial: 'DTWO00026', title: 'D2 Football', versions: ['01.00', '01.02'] };
  const own = (g: typeof D3) => ({ name: `${g.title}: own save folders`, block: ownSavesBlock(g).replace(/"[^"]*: own save folders"/, `"${g.title}: own save folders"`), replace: true });
  const shared = [{ name: 'Test: shipped fix', block: shipped }];
  let pf = mergePatches(fx('imported_patch.yml'), HASH, [own(D3), ...shared], D3).text;
  pf = mergePatches(pf, HASH, [own(D2), ...shared], D2).text;
  let cf = enablePatches(fx('patch_config.yml'), HASH, [own(D3).name, 'Test: shipped fix'], D3).text;
  cf = enablePatches(cf, HASH, [own(D2).name, 'Test: shipped fix'], D2).text;
  // the D2 own-saves entry writes the same 7 addresses as D3's, with its own id
  const d3Lines = ownSavesBlock(D3).split('\n').filter((l) => /utf8/.test(l)), d2Lines = ownSavesBlock(D2).split('\n').filter((l) => /utf8/.test(l));
  assert.equal(d2Lines.length, 7);
  assert.deepEqual(d2Lines, d3Lines.map((l) => l.replace('DIII00026', 'DTWO00026')));
  assert.deepEqual(listedFor(pf, HASH, ['Test: shipped fix'], D3), ['Test: shipped fix']);
  assert.deepEqual(listedFor(pf, HASH, ['Test: shipped fix'], D2), ['Test: shipped fix']);
  for (const g of [D3, D2]) { assert.ok(isEnabled(cf, HASH, `${g.title}: own save folders`, g)); assert.ok(isEnabled(cf, HASH, 'Test: shipped fix', g)); }
  // taking D2 out leaves D3 working
  const pf2 = unlistPatches(pf, HASH, [own(D2).name, 'Test: shipped fix'], D2).text, cf2 = disablePatches(cf, HASH, [own(D2).name, 'Test: shipped fix'], D2).text;
  assert.deepEqual(listedFor(pf2, HASH, [own(D3).name, 'Test: shipped fix'], D3), [own(D3).name, 'Test: shipped fix']);
  assert.ok(isEnabled(cf2, HASH, own(D3).name, D3) && !isEnabled(cf2, HASH, own(D2).name, D2));
  assert.equal(listedFor(pf2, HASH, ['Test: shipped fix'], D2).length, 0);
});
