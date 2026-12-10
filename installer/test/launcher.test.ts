// The launcher-art step on scratch files: replace the original, already, refuse an unknown file, create where the
// original is "absent", back up, never write into the source game's folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { sha256 } from '../src/bgfa.ts';
import { Changes } from '../src/changes.ts';
import { setPayloadRoot, store } from '../src/payload.ts';
import { launcherStep, launcherTarget } from '../src/payload-steps.ts';
import type { Ctx } from '../src/steps.ts';

const png = (n: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(n)]);
function world() {
  const root = fs.mkdtempSync(path.join(import.meta.dirname, '..', '..', '.scratch', 'launcher-'));
  const dest = path.join(root, 'copy'), destHdd = path.join(root, 'rpcs3', 'dev_hdd0', 'game', 'DIII00026'), disc = path.join(root, 'orig'), hdd = path.join(root, 'rpcs3', 'dev_hdd0', 'game', 'BLUS31159');
  for (const d of [path.join(dest, 'PS3_GAME'), destHdd, path.join(disc, 'PS3_GAME'), hdd]) fs.mkdirSync(d, { recursive: true });
  const orig = { icon: png(100), pic1: png(200), other: Buffer.from('not a picture') };
  fs.writeFileSync(path.join(dest, 'PS3_GAME', 'ICON0.PNG'), orig.icon); fs.writeFileSync(path.join(dest, 'PS3_GAME', 'PIC1.PNG'), orig.pic1);
  fs.writeFileSync(path.join(destHdd, 'ICON0.PNG'), orig.other); // not the original the art was made for
  for (const [d, f] of [[path.join(disc, 'PS3_GAME'), 'ICON0.PNG'], [hdd, 'ICON0.PNG']] as const) fs.writeFileSync(path.join(d, f), orig.icon);
  const next = { icon: png(120), pic1: png(220), pic2: png(30), hddIcon: png(90) };
  const pay = path.join(root, 'payload', 'launcher'); fs.mkdirSync(pay, { recursive: true });
  const entry = (target: string, b: Buffer, replaces: (string | null)[]) => { const file = target.replace('/', '__'); fs.writeFileSync(path.join(pay, file), b); return { target, file, sha256: sha256(b), bytes: b.length, replaces }; };
  const entries = [entry('PS3_GAME/ICON0.PNG', next.icon, [sha256(orig.icon)]), entry('PS3_GAME/PIC1.PNG', next.pic1, [sha256(orig.pic1)]), entry('PS3_GAME/PIC2.PNG', next.pic2, [null]), entry('game/ICON0.PNG', next.hddIcon, [sha256(orig.icon)])];
  fs.writeFileSync(path.join(pay, 'manifest.json'), JSON.stringify({ entries }));
  setPayloadRoot(path.join(root, 'payload'));
  const log: string[] = [];
  const ctx = (over: Partial<Ctx> = {}): Ctx => ({
    src: { rpcs3: path.join(root, 'rpcs3'), gamesYml: '', disc, hdd, hdd0: path.join(root, 'rpcs3', 'dev_hdd0') }, dest, destHdd, dry: false,
    changes: new Changes(false, 'stamp', (s) => log.push(s)), patches: [], say: (s = '') => log.push(s), differ: (s: string) => log.push(`DIFF ${s}`), payload: (s) => store(s),
    backupDir: (w) => { const d = path.join(root, 'backups', w); fs.mkdirSync(d, { recursive: true }); return d; }, force: false, rosterPrefix: 'target', ...over,
  });
  return { root, dest, destHdd, disc, hdd, orig, next, ctx, log, pay };
}

test('launcher: replaces originals, creates an absent file, refuses an unknown one, backs up, and a rerun is a no-op', () => {
  const w = world();
  launcherStep(w.ctx({ dry: true }));
  assert.ok(fs.readFileSync(path.join(w.dest, 'PS3_GAME', 'ICON0.PNG')).equals(w.orig.icon), 'dry run writes nothing');
  launcherStep(w.ctx());
  assert.ok(fs.readFileSync(path.join(w.dest, 'PS3_GAME', 'ICON0.PNG')).equals(w.next.icon));
  assert.ok(fs.readFileSync(path.join(w.dest, 'PS3_GAME', 'PIC1.PNG')).equals(w.next.pic1));
  assert.ok(fs.readFileSync(path.join(w.dest, 'PS3_GAME', 'PIC2.PNG')).equals(w.next.pic2), 'created where the original is absent');
  assert.ok(fs.readFileSync(path.join(w.destHdd, 'ICON0.PNG')).equals(w.orig.other), 'unknown file left alone');
  assert.ok(w.log.some((l) => /NOT replaced: .*game\/ICON0.PNG \(not a PNG\)/.test(l)));
  assert.ok(fs.readFileSync(path.join(w.root, 'backups', 'launcher', 'PS3_GAME_ICON0.PNG')).equals(w.orig.icon));
  for (const f of [path.join(w.disc, 'PS3_GAME', 'ICON0.PNG'), path.join(w.hdd, 'ICON0.PNG')]) assert.ok(fs.readFileSync(f).equals(w.orig.icon), 'the source game is untouched');
  w.log.length = 0; launcherStep(w.ctx());
  assert.match(w.log.find((l) => /4 files:/.test(l))!, /0 written, 3 already in place, 1 refused/);
  setPayloadRoot(null);
});
test('launcher: targets must be PS3_GAME/<name>.PNG or game/<name>.PNG of the copy', () => {
  const w = world(), c = w.ctx();
  assert.equal(launcherTarget(c, 'game/PIC1.PNG'), path.join(w.destHdd, 'PIC1.PNG'));
  for (const bad of ['PS3_GAME/../x.PNG', 'USRDIR/EBOOT.BIN', 'game/sub/x.PNG', 'PS3_GAME/PARAM.SFO']) assert.throws(() => launcherTarget(c, bad), /not PS3_GAME/);
  // a manifest whose target resolves into the source game is refused (copy and source in the same place)
  assert.throws(() => launcherStep(w.ctx({ dest: w.disc })), /inside NCAA Football 14's own folders/);
  setPayloadRoot(null);
});
