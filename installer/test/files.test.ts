// PARAM.SFO, games.yml and copy rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readSfo, retitle, setSfoStrings } from '../src/sfo.ts';
import { findGame, gamePathValue, removeGame, setGame } from '../src/games-yml.ts';
import { discSkip, hddSkip } from '../src/copy.ts';

const fx = (f: string) => path.join(import.meta.dirname, 'fixtures', f);
const sfo = fs.readFileSync(fx('update-PARAM.SFO'));
const gamesYml = fs.readFileSync(fx('games.yml'), 'utf8');

test('sfo: reads strings and numbers', () => {
  assert.deepEqual(readSfo(sfo), { APP_VER: '01.02', CATEGORY: 'GD', PARENTAL_LEVEL: 3, TITLE: 'NCAA\u00ae Football 14', TITLE_ID: 'BLUS31159' });
});
test('sfo: retitle changes TITLE_ID and TITLE only, same file size', () => {
  const out = retitle(sfo, 'DIII00026', 'D3 Football');
  assert.equal(out.length, sfo.length);
  assert.deepEqual(readSfo(out), { ...readSfo(sfo), TITLE_ID: 'DIII00026', TITLE: 'D3 Football' });
  assert.deepEqual(readSfo(retitle(out, 'DIII00026', 'D3 Football')), readSfo(out), 'idempotent');
  assert.equal(Buffer.compare(retitle(out, 'DIII00026', 'D3 Football'), out), 0);
  assert.notEqual(Buffer.compare(out, sfo), 0);
  assert.equal(sfo.readUInt32LE(20 + 4 * 16 + 4), 10, 'the input buffer is not changed');
});
test('sfo: a shorter value leaves no old bytes behind', () => {
  const out = setSfoStrings(sfo, { TITLE: 'X' });
  assert.equal(readSfo(out).TITLE, 'X');
  assert.ok(!out.includes(Buffer.from('Football')));
});
test('sfo: refuses values that do not fit, unknown keys, number keys and other files', () => {
  assert.throws(() => setSfoStrings(sfo, { TITLE_ID: 'X'.repeat(16) }), /holds 15 bytes/);
  assert.throws(() => setSfoStrings(sfo, { NOPE: 'x' }), /no such key/);
  assert.throws(() => setSfoStrings(sfo, { PARENTAL_LEVEL: '1' }), /not a string/);
  assert.throws(() => readSfo(Buffer.from('not an sfo file at all')), /not a PARAM.SFO/);
});

test('games.yml: finds a game, adds the new line at the end, keeps the rest', () => {
  assert.equal(findGame(gamesYml, 'BLUS31159'), 'C:/Games/rpcs3/dev_hdd0/disc/BLUS31159-[NCAA Football 14]/');
  const r = setGame(gamesYml, 'DIII00026', 'C:\\Games\\D3 Football\\D3 Football');
  assert.ok(r.changed);
  assert.equal(r.text, gamesYml + 'DIII00026: C:/Games/D3 Football/D3 Football/\n');
  assert.deepEqual(setGame(r.text, 'DIII00026', 'C:/Games/D3 Football/D3 Football/'), { text: r.text, changed: false });
});
test('games.yml: moves an existing line in place, drops duplicates, keeps CRLF', () => {
  const crlf = gamesYml.replace(/\n/g, '\r\n') + 'DIII00026: C:/old/\r\nDIII00026: C:/older/\r\n';
  const r = setGame(crlf, 'DIII00026', 'D:/new');
  assert.equal(r.text, gamesYml.replace(/\n/g, '\r\n') + 'DIII00026: D:/new/\r\n');
  assert.equal(findGame(r.text, 'DIII00026'), 'D:/new/');
});
test('games.yml: quotes a path YAML would misread, and reads it back', () => {
  const r = setGame('', 'DIII00026', 'C:/a #b/');
  assert.equal(r.text, 'DIII00026: "C:/a #b/"\n');
  assert.equal(findGame(r.text, 'DIII00026'), 'C:/a #b/');
  assert.equal(gamePathValue('C:\\x\\y\\'), 'C:/x/y/');
});
test('games.yml: remove takes out only the serial', () => {
  const added = setGame(gamesYml, 'DIII00026', 'C:/x').text;
  assert.deepEqual(removeGame(added, 'DIII00026'), { text: gamesYml, removed: true });
  assert.deepEqual(removeGame(gamesYml, 'DIII00026'), { text: gamesYml, removed: false });
});

test('copy rules: disc folder', () => {
  assert.equal(discSkip('PS3_GAME', true), null);
  assert.equal(discSkip('PS3_GAME/USRDIR/qkl_fe2ig.ast', false), null);
  assert.match(discSkip('PS3_UPDATE', true)!, /system update/);
  for (const f of ['qkl_fe2ig.ast.prev', 'qkl_boot.ast.stock', 'EBOOT.elf', 'qkl_fe2ig.ast.pre-pioneer']) assert.ok(discSkip(`PS3_GAME/USRDIR/${f}`, false), f);
});
test('copy rules: update data', () => {
  for (const ok of ['PARAM.SFO', 'ICON0.PNG', 'TROPDIR', 'TROPDIR/NPWR04328_00/TROPHY.TRP', 'USRDIR/EBOOT.BIN']) assert.equal(hddSkip(ok, !ok.includes('.')), null, ok);
  for (const no of ['USRDIR/Highlight Directory.mlist', "USRDIR/Pic-y s00-x_10-29 14'08'01_00", 'USRDIR/mcache', 'USRDIR/DLC/FCS_DLC_CAA', 'USRDIR/DLC/CFBR_DLC_CUSTOM', 'USRDIR/DLC/qkl_patch.ast']) assert.ok(hddSkip(no, no.endsWith('CAA') || no.endsWith('CUSTOM')), no);
  assert.ok(hddSkip('USRDIR/hdcache', true));
});
