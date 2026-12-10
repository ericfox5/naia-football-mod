// The front-end art step and the slot-level guard, on synthetic archives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { parseToc, readBigfile, replaceSlots, sha256, slotDds, type SlotStream } from '../src/bgfa.ts';
import { Changes } from '../src/changes.ts';
import { setPayloadRoot, store } from '../src/payload.ts';
import { frontendStep } from '../src/payload-steps.ts';
import type { Ctx } from '../src/steps.ts';
import { fakeDds, makeBgfa } from './bgfa-fixture.ts';

const LEGAL = 0xa885092ba7c5454fn, MENU = 0x7c5020a4516d2ca3n, P = 0x494cb56163900000n, M = 0xadb9212f00000000n;
const hex = (h: bigint) => h.toString(16).padStart(16, '0');
const bigfile = (prefix: bigint, ids: number[], size: number, seed: number) => makeBgfa(ids.map((id) => { const d = fakeDds(size, seed + id); return { hash: prefix | BigInt(id), data: deflateSync(d), usize: d.length }; }), { flagsW: 1, pw: 1 });

function world(opts: { creditsHeld: boolean }) {
  const root = fs.mkdtempSync(path.join(import.meta.dirname, '..', '..', '.scratch', 'front-')), usr = path.join(root, 'copy', 'PS3_GAME', 'USRDIR');
  fs.mkdirSync(usr, { recursive: true });
  const legal = bigfile(P, [1, 2, 3, 4], 600, 10), menu = bigfile(M, [100, 101, 102], 800, 40);
  fs.writeFileSync(path.join(usr, 'qkl_boot.ast'), makeBgfa([{ hash: LEGAL, data: legal }, { hash: 0x55n, data: Buffer.alloc(30, 5) }]));
  fs.writeFileSync(path.join(usr, 'qkl_interface.ast'), makeBgfa([{ hash: MENU, data: menu }]));
  const pay = path.join(root, 'payload', 'frontend');
  const slot = (name: string, prefix: bigint, id: number, label: string, size: number, orig: Buffer) => {
    const d = fakeDds(size, 100 + id), raw = deflateSync(d), file = `${name}/${hex(prefix | BigInt(id))}.zdds`;
    fs.mkdirSync(path.join(pay, name), { recursive: true }); fs.writeFileSync(path.join(pay, file), raw);
    const r = parseToc(orig).entries.find((x) => x.hash === (prefix | BigInt(id)))!;
    return { innerHash: hex(prefix | BigInt(id)), label, file, sha256: sha256(raw), bytes: raw.length, usize: d.length, ddsSha256: sha256(d), originalDdsSha256: sha256(slotDds(orig, r)) };
  };
  const legalSlots = [slot('legal', P, 1, 'credits screen 256x512', 600, legal), slot('legal', P, 2, 'credits screen 1024x512', 600, legal), slot('legal', P, 3, 'loading screen 256x512', 600, legal)];
  const manifest = {
    format: 'zlib-dds', held: opts.creditsHeld ? ['legal credits screen 256x512', 'legal credits screen 1024x512'] : [],
    targets: [
      { name: 'legal', archive: 'qkl_boot.ast', entry: hex(LEGAL), replaces: [sha256(legal)], slots: opts.creditsHeld ? legalSlots.slice(2) : legalSlots },
      { name: 'menu', archive: 'qkl_interface.ast', entry: hex(MENU), replaces: [sha256(menu)], slots: [slot('menu', M, 100, '#100', 800, menu)] },
    ],
  };
  fs.writeFileSync(path.join(pay, 'manifest.json'), JSON.stringify(manifest));
  setPayloadRoot(path.join(root, 'payload'));
  const log: string[] = [];
  const ctx = (over: Partial<Ctx> = {}): Ctx => ({
    src: { rpcs3: root, gamesYml: '', disc: path.join(root, 'orig'), hdd: '', hdd0: '' }, dest: path.join(root, 'copy'), destHdd: '', dry: false,
    changes: new Changes(false, 'stamp', (s) => log.push(s)), patches: [], say: (s = '') => log.push(s), differ: (s: string) => log.push(`DIFF ${s}`), payload: (s) => store(s),
    backupDir: (w) => path.join(root, 'backups', w), force: false, rosterPrefix: 'target', ...over,
  });
  return { root, usr, legal, menu, manifest, legalSlots, ctx, log, pay };
}
const ddsAt = (file: string, entry: bigint, inner: bigint) => { const { bytes, toc } = readBigfile(file, entry); return sha256(slotDds(bytes, toc.entries.find((x) => x.hash === inner)!)); };

test('frontend: held credits stay original; enabling them later is accepted by the slot guard although the entry changed', () => {
  const w = world({ creditsHeld: true }), boot = path.join(w.usr, 'qkl_boot.ast');
  frontendStep(w.ctx());
  assert.ok(w.log.some((l) => /held back in this build: legal credits screen/.test(l)));
  assert.equal(ddsAt(boot, LEGAL, P | 3n), w.legalSlots[2]!.ddsSha256, 'loading screen installed');
  assert.equal(ddsAt(boot, LEGAL, P | 1n), w.legalSlots[0]!.originalDdsSha256, 'credits screen not touched');
  assert.notEqual(readBigfile(boot, LEGAL).sha, sha256(w.legal), 'the entry is no longer the original');
  // a later build that ships the credits: same replaces (the original entry), entry now differs -> slot guard
  const m = { ...w.manifest, held: [], targets: [{ ...w.manifest.targets[0]!, slots: w.legalSlots }, w.manifest.targets[1]!] };
  fs.writeFileSync(path.join(w.pay, 'manifest.json'), JSON.stringify(m)); w.log.length = 0;
  frontendStep(w.ctx());
  assert.ok(w.log.some((l) => /written\s+legal/.test(l)), w.log.join('\n'));
  for (const s of w.legalSlots) assert.equal(ddsAt(boot, LEGAL, BigInt(`0x${s.innerHash}`)), s.ddsSha256);
  assert.equal(ddsAt(boot, LEGAL, P | 4n), sha256(fakeDds(600, 14)), 'the untouched slot is still the original');
  frontendStep(w.ctx()); assert.ok(w.log.filter((l) => /already/.test(l)).length >= 2);
  setPayloadRoot(null);
});
test('slot guard: an earlier D3 version listed in acceptDds is replaced; an unknown slot is refused', () => {
  const w = world({ creditsHeld: false }), f = path.join(w.usr, 'qkl_interface.ast'), s0 = w.manifest.targets[1]!.slots[0]!;
  const v1 = fakeDds(800, 77), mk = (d: Buffer, accept?: string[]): SlotStream => ({ innerHash: M | 100n, label: '#100', raw: deflateSync(d), usize: d.length, ddsSha256: sha256(d), originalDdsSha256: s0.originalDdsSha256, acceptDds: accept });
  assert.equal(replaceSlots(f, MENU, [mk(v1)], { replaces: [sha256(w.menu)], backupDir: path.join(w.root, 'b1') }).status, 'written');
  const v2 = fakeDds(800, 78);
  assert.equal(replaceSlots(f, MENU, [mk(v2)], { replaces: [sha256(w.menu)], backupDir: path.join(w.root, 'b2'), slotGuard: true }).status, 'refused', 'v1 not declared as an earlier version');
  assert.equal(replaceSlots(f, MENU, [mk(v2, [sha256(v1)])], { replaces: [sha256(w.menu)], backupDir: path.join(w.root, 'b3') }).status, 'refused', 'without slotGuard the whole entry must be an original');
  assert.equal(replaceSlots(f, MENU, [mk(v2, [sha256(v1)])], { replaces: [sha256(w.menu)], backupDir: path.join(w.root, 'b4'), slotGuard: true }).status, 'written');
  assert.equal(ddsAt(f, MENU, M | 100n), sha256(v2));
  setPayloadRoot(null);
});
test('frontend: a target on another base is written slot by slot and listed', () => {
  const w = world({ creditsHeld: true });
  fs.writeFileSync(path.join(w.usr, 'qkl_interface.ast'), makeBgfa([{ hash: MENU, data: bigfile(M, [100, 101, 102], 800, 90) }]));
  frontendStep(w.ctx());
  assert.ok(w.log.some((l) => /^DIFF front-end art: menu in qkl_interface.ast was not the original/.test(l)), w.log.join('\n'));
  assert.equal(ddsAt(path.join(w.usr, 'qkl_interface.ast'), MENU, M | 100n), w.manifest.targets[1]!.slots[0]!.ddsSha256);
  assert.equal(ddsAt(path.join(w.usr, 'qkl_boot.ast'), LEGAL, P | 3n), w.legalSlots[2]!.ddsSha256, 'the other target was still written');
  setPayloadRoot(null);
});
