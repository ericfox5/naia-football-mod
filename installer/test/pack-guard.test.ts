// tools/engine/pack-guard.mjs: PS3_UPDATE (Sony's system update from the game disc) is never packed, shipped or
// installed. build-pack leaves it out, make-delta and build.mjs stop on it, and the installer drops it from any delta.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertPackable, neverPacked, packable } from '../../tools/engine/pack-guard.mjs';

const PUP = 'disc/PS3_UPDATE/UPDATE/PS3UPDAT.PUP';

test('PS3_UPDATE is never packed; everything else may be', () => {
  for (const n of [PUP, 'disc/PS3_UPDATE', 'disc/ps3_update/update/ps3updat.pup', 'disc\\PS3_UPDATE\\UPDATE\\PS3UPDAT.PUP']) assert.ok(neverPacked(n), n);
  for (const n of ['disc/PS3_GAME/USRDIR/qkl_boot.ast', 'disc/PS3_DISC.SFB', 'hdd/USRDIR/PS3_UPDATE/x', 'disc/PS3_UPDATED/x', 'save/BLUS31159-ROSTER-X/USR-DATA']) assert.equal(neverPacked(n), null, n);
  assert.deepEqual(packable([{ name: PUP }, { name: 'disc/PS3_GAME/USRDIR/qkl_boot.ast' }]).map((t) => t.name), ['disc/PS3_GAME/USRDIR/qkl_boot.ast']);
  assert.doesNotThrow(() => assertPackable(['disc/PS3_GAME/USRDIR/qkl_boot.ast', 'hdd/USRDIR/EBOOT.BIN'], 'test'));
  assert.throws(() => assertPackable(['hdd/USRDIR/EBOOT.BIN', PUP], 'test'), /test: 1 file\(s\) that are never packed: disc\/PS3_UPDATE\/UPDATE\/PS3UPDAT\.PUP\. PS3_UPDATE is Sony's PS3 system update/);
});

test('make-delta stops on a spec that names a PS3_UPDATE file, and writes nothing', () => {
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, '..', '..', '.scratch', 'pack-guard-'));
  try {
    const f = path.join(dir, 'PS3UPDAT.PUP'); fs.writeFileSync(f, Buffer.alloc(4096, 7));
    const spec = path.join(dir, 'spec.json'), out = path.join(dir, 'out');
    fs.writeFileSync(spec, JSON.stringify({ name: 'guard-test', bases: [], targets: [{ name: PUP, file: f }] }));
    const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', '..', 'tools', 'engine', 'make-delta.mjs'), '--spec', spec, '--out', out], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /never packed: disc\/PS3_UPDATE\/UPDATE\/PS3UPDAT\.PUP/);
    assert.equal(fs.existsSync(out), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
