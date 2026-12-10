// The roster save a pack installs must be the newest save: with no profile the game loads the roster save modified last.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveFoldersOf, stampNewest } from '../src/engine.ts';

test('save folders of a pack: one name per save, other targets ignored', () => {
  assert.deepEqual(saveFoldersOf(['disc/PS3_GAME/USRDIR/qkl_boot.ast', 'save/BLUS31159-ROSTER-FCS138/USR-DATA', 'save/BLUS31159-ROSTER-FCS138/PARAM.SFO', 'hdd/USRDIR/EBOOT.BIN']), ['BLUS31159-ROSTER-FCS138']);
  assert.deepEqual(saveFoldersOf(['disc/a']), []);
});
test('the installed roster becomes newer than an older roster save that was the newest', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-newest-'));
  try {
    const mod = path.join(root, 'BLUS31159-ROSTER-FCS138'), old = path.join(root, 'BLUS31159-ROSTER-FCS2026');
    for (const d of [mod, old]) { fs.mkdirSync(d); for (const f of ['USR-DATA', 'HED-DATA', 'PARAM.SFO']) fs.writeFileSync(path.join(d, f), 'x'); }
    const past = new Date(Date.now() - 86400e3 * 30), recent = new Date(Date.now() - 3600e3);
    for (const f of fs.readdirSync(mod)) fs.utimesSync(path.join(mod, f), past, past);   // the pack's files keep an old date
    for (const f of fs.readdirSync(old)) fs.utimesSync(path.join(old, f), recent, recent);
    const newest = (d: string) => Math.max(...fs.readdirSync(d).map((f) => fs.statSync(path.join(d, f)).mtimeMs));
    assert.ok(newest(old) > newest(mod), 'before: the old roster is the one the game would load');
    assert.equal(stampNewest(mod), 3);
    assert.ok(newest(mod) > newest(old)); assert.ok(fs.statSync(mod).mtimeMs > newest(old));
    assert.ok(Math.abs(newest(old) - recent.getTime()) < 2000, 'the other save is not touched');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
