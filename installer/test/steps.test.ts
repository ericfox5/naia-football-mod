// The content steps (league, logos, uniforms, roster) against a scratch fake RPCS3 tree and a scratch payload folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { Changes } from '../src/changes.ts';
import { readEntry, logoDds, sha256 } from '../src/bgfa.ts';
import { setPayloadRoot, store } from '../src/payload.ts';
import { StepRefused, leagueStep, logosStep, rosterNames, rosterStep, saveFilesFor, uniformsStep } from '../src/payload-steps.ts';
import { homeUser } from '../src/rpcs3.ts';
import { readSfo, setSfoStrings } from '../src/sfo.ts';
import type { Ctx } from '../src/steps.ts';
import { LEAGUE_HASH, fakeDds, makeArchives } from './bgfa-fixture.ts';
import { TARGET } from '../src/constants.ts';
import { ID } from '../src/division.ts';
// the division under test (DIVISION=d2 npm test): its title id and DLC folder prefix
const SER = TARGET.serial, DLC = `${ID.dlcPrefix}TEST`;

const sha1 = (b: Buffer) => createHash('sha1').update(b).digest('hex');

function world(opts: { users?: string[] } = {}) {
  const root = fs.mkdtempSync(path.join(import.meta.dirname, '..', '..', '.scratch', 'steps-'));
  const rpcs3 = path.join(root, 'rpcs3'), hdd0 = path.join(rpcs3, 'dev_hdd0'), dest = path.join(root, 'D3 Football'), destHdd = path.join(hdd0, 'game', SER);
  for (const u of opts.users ?? ['00000001']) fs.mkdirSync(path.join(hdd0, 'home', u, 'savedata'), { recursive: true });
  fs.mkdirSync(path.join(dest, 'PS3_GAME', 'USRDIR'), { recursive: true }); fs.writeFileSync(path.join(rpcs3, 'rpcs3.exe'), '');
  const a = makeArchives();
  fs.writeFileSync(path.join(dest, 'PS3_GAME', 'USRDIR', 'qkl_misc.ast'), a.misc); fs.writeFileSync(path.join(dest, 'PS3_GAME', 'USRDIR', 'qkl_interface.ast'), a.iface);
  // payload
  const pay = path.join(root, 'payload'), put = (rel: string, b: Buffer | string) => { const f = path.join(pay, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); };
  const newLeague = randomBytes(a.league.length);
  put('league/qkl_misc.ast.90790d429152c000.bin', newLeague);
  put('league/manifest.json', JSON.stringify({ entries: [{ archive: 'qkl_misc.ast', hash: '90790d429152c000', replaces: [sha256(a.league)], file: 'qkl_misc.ast.90790d429152c000.bin', sha256: sha256(newLeague), bytes: newLeague.length, note: 'test template' }] }));
  const dds = fakeDds(600, 3), raw = deflateSync(dds);
  put('logos/logo-005.zdds', raw);
  put('logos/manifest.json', JSON.stringify({ format: 'zlib-dds', scorebug: true, logos: [{ tlgl: 5, team: 'Test College', file: 'logo-005.zdds', sha256: sha256(raw), bytes: raw.length, usize: dds.length }], missing: ['Nowhere State'] }));
  const u1 = randomBytes(3000), u2 = Buffer.from('<root/>');
  put(`uniforms/${DLC}/TESTXX_HELMET_2026_RED_big.ast`, u1); put(`uniforms/${DLC}/TESTXX_Pack0_MixAndMatch.XML`, u2);
  put('uniforms/manifest.json', JSON.stringify({ files: { [`${DLC}/TESTXX_HELMET_2026_RED_big.ast`]: { sha1: sha1(u1), bytes: u1.length }, [`${DLC}/TESTXX_Pack0_MixAndMatch.XML`]: { sha1: sha1(u2), bytes: u2.length } } }));
  const save = 'BLUS31159-ROSTER-TEST', usr = randomBytes(1000), sfo = setSfoStrings(saveSfo(), { SAVEDATA_DIRECTORY: save });
  put(`roster/${save}/USR-DATA`, usr); put(`roster/${save}/PARAM.SFO`, sfo);
  put('roster/manifest.json', JSON.stringify({ saves: [{ dir: save, files: { 'USR-DATA': { sha256: sha256(usr), bytes: usr.length }, 'PARAM.SFO': { sha256: sha256(sfo), bytes: sfo.length } } }] }));
  setPayloadRoot(pay);
  const log: string[] = [];
  const ctx = (over: Partial<Ctx> = {}): Ctx => ({
    src: { rpcs3, gamesYml: path.join(rpcs3, 'games.yml'), disc: path.join(root, 'orig'), hdd: path.join(hdd0, 'game', 'BLUS31159'), hdd0 }, dest, destHdd, dry: false,
    changes: new Changes(false, 'stamp', (s) => log.push(s)), patches: [], say: (s = '') => log.push(s), differ: (s: string) => log.push(`DIFF ${s}`), payload: (s) => store(s),
    backupDir: (w) => path.join(root, 'backups', w), force: false, rosterPrefix: 'target', ...over,
  });
  return { root, rpcs3, hdd0, dest, destHdd, ctx, log, a, newLeague, dds, u1, usr, save, pay };
}
// a synthetic save PARAM.SFO with the two string keys the roster step reads or changes
const saveSfo = () => buildSfo({ SAVEDATA_DIRECTORY: ['BLUS31159-ROSTER-TEST', 32], TITLE: ['NCAA Football 14', 128] });
function buildSfo(keys: Record<string, [string, number]>): Buffer {
  const names = Object.keys(keys), kt = Buffer.concat(names.map((k) => Buffer.from(`${k}\0`, 'latin1'))), ktPad = Buffer.concat([kt, Buffer.alloc((4 - (kt.length % 4)) % 4)]);
  const keyTab = 20 + names.length * 16, dataTab = keyTab + ktPad.length, recs = Buffer.alloc(names.length * 16), data: Buffer[] = [];
  let ko = 0, d = 0;
  names.forEach((k, i) => { const [v, max] = keys[k]!, buf = Buffer.alloc(max); Buffer.from(v).copy(buf); recs.writeUInt16LE(ko, i * 16); recs.writeUInt16LE(0x204, i * 16 + 2); recs.writeUInt32LE(v.length + 1, i * 16 + 4); recs.writeUInt32LE(max, i * 16 + 8); recs.writeUInt32LE(d, i * 16 + 12); ko += k.length + 1; d += max; data.push(buf); });
  const h = Buffer.alloc(20); h.writeUInt32BE(0x00505346, 0); h.writeUInt32LE(0x101, 4); h.writeUInt32LE(keyTab, 8); h.writeUInt32LE(dataTab, 12); h.writeUInt32LE(names.length, 16);
  return Buffer.concat([h, recs, ktPad, ...data]);
}

test('league: replaces the entry in the copy; rerun is a no-op; on another base the whole entry is replaced and listed', () => {
  const w = world();
  leagueStep(w.ctx());
  const f = path.join(w.dest, 'PS3_GAME', 'USRDIR', 'qkl_misc.ast');
  assert.equal(readEntry(f, LEAGUE_HASH).sha, sha256(w.newLeague));
  assert.ok(fs.existsSync(path.join(w.root, 'backups', 'league', 'manifest.json')));
  leagueStep(w.ctx()); assert.match(w.log.at(-1)!, /already/);
  const w2 = world(); const f2 = path.join(w2.dest, 'PS3_GAME', 'USRDIR', 'qkl_misc.ast');
  fs.writeFileSync(f2, makeArchives().misc); const before = fs.readFileSync(f2);
  leagueStep(w2.ctx());
  assert.equal(readEntry(f2, LEAGUE_HASH).sha, sha256(w2.newLeague));
  assert.ok(w2.log.some((l) => /^DIFF league data: 1 of 1/.test(l)));
  assert.notDeepEqual(fs.readFileSync(f2), before);
});
test('logos: menu and score bug set in the copy, missing teams reported', () => {
  const w = world(); logosStep(w.ctx());
  const f = path.join(w.dest, 'PS3_GAME', 'USRDIR', 'qkl_interface.ast');
  assert.ok(logoDds(f, 5).equals(w.dds)); assert.ok(logoDds(f, 345).equals(w.dds));
  assert.ok(w.log.some((l) => /Nowhere State/.test(l)));
  const size = fs.statSync(f).size; logosStep(w.ctx()); assert.equal(fs.statSync(f).size, size);
});
test('logos and league in a dry run change nothing', () => {
  const w = world(), files = ['qkl_misc.ast', 'qkl_interface.ast'].map((n) => path.join(w.dest, 'PS3_GAME', 'USRDIR', n)), before = files.map((f) => fs.readFileSync(f));
  leagueStep(w.ctx({ dry: true })); logosStep(w.ctx({ dry: true }));
  files.forEach((f, i) => assert.ok(fs.readFileSync(f).equals(before[i]!)));
  assert.ok(!fs.existsSync(path.join(w.root, 'backups')));
});
test('uniforms: copied into the copy DLC folder with sha1 checks; a damaged file is replaced on the next run', async () => {
  const w = world(); await uniformsStep(w.ctx());
  const f = path.join(w.destHdd, 'USRDIR', 'DLC', DLC, 'TESTXX_HELMET_2026_RED_big.ast');
  assert.ok(fs.readFileSync(f).equals(w.u1));
  fs.writeFileSync(f, Buffer.alloc(w.u1.length)); await uniformsStep(w.ctx());
  assert.ok(fs.readFileSync(f).equals(w.u1)); assert.match(w.log.at(-1)!, /1 copied/);
  fs.writeFileSync(path.join(w.pay, 'uniforms', DLC, 'TESTXX_HELMET_2026_RED_big.ast'), Buffer.alloc(w.u1.length));
  fs.rmSync(f);
  await assert.rejects(uniformsStep(w.ctx()), /sha1/);
});
test('roster: user detection', () => {
  const one = world(); assert.deepEqual(homeUser(one.rpcs3, one.hdd0), { id: '00000001', how: 'the only user' });
  const two = world({ users: ['00000001', '00000002'] });
  assert.equal((homeUser(two.rpcs3, two.hdd0) as { id: string }).id, '00000001');
  fs.mkdirSync(path.join(two.rpcs3, 'GuiConfigs'), { recursive: true }); fs.writeFileSync(path.join(two.rpcs3, 'GuiConfigs', 'persistent_settings.dat'), '[Meta]\nactive_user=00000002\n');
  assert.deepEqual(homeUser(two.rpcs3, two.hdd0), { id: '00000002', how: 'the active user in RPCS3' });
  assert.match((homeUser(two.rpcs3, two.hdd0, '00000009') as { error: string }).error, /no RPCS3 user 00000009/);
  const none = world({ users: ['00000003', '00000004'] }); assert.match((homeUser(none.rpcs3, none.hdd0) as { error: string }).error, /--user/);
});
test('roster: names and SAVEDATA_DIRECTORY follow the folder name', () => {
  assert.deepEqual(rosterNames('BLUS31159-ROSTER-X', 'both'), ['BLUS31159-ROSTER-X', `${SER}-ROSTER-X`]);
  assert.deepEqual(rosterNames('BLUS31159-ROSTER-X', 'target'), [`${SER}-ROSTER-X`]);
  const files = new Map([['PARAM.SFO', setSfoStrings(saveSfo(), { SAVEDATA_DIRECTORY: 'BLUS31159-ROSTER-X' })]]);
  assert.equal(readSfo(saveFilesFor(files, `${SER}-ROSTER-X`).get('PARAM.SFO')!).SAVEDATA_DIRECTORY, `${SER}-ROSTER-X`);
});
test('roster: the default installs only the new title id name', async () => {
  const w = world(); await rosterStep(w.ctx());
  const sd = path.join(w.hdd0, 'home', '00000001', 'savedata');
  assert.ok(fs.existsSync(path.join(sd, `${SER}-ROSTER-TEST`, 'USR-DATA')));
  assert.ok(!fs.existsSync(path.join(sd, 'BLUS31159-ROSTER-TEST')), 'nothing added to NCAA Football 14 saves');
});
test('roster: "both" installs both names; asks before replacing a different save; --force backs it up first', async () => {
  const w = world(), both = { rosterPrefix: 'both' as const }; await rosterStep(w.ctx(both));
  const sd = path.join(w.hdd0, 'home', '00000001', 'savedata');
  for (const n of ['BLUS31159-ROSTER-TEST', `${SER}-ROSTER-TEST`]) {
    assert.ok(fs.readFileSync(path.join(sd, n, 'USR-DATA')).equals(w.usr));
    assert.equal(readSfo(fs.readFileSync(path.join(sd, n, 'PARAM.SFO'))).SAVEDATA_DIRECTORY, n);
  }
  await rosterStep(w.ctx(both)); assert.match(w.log.at(-1)!, /already installed/);
  const mine = Buffer.from('a dynasty the player saved'); fs.writeFileSync(path.join(sd, `${SER}-ROSTER-TEST`, 'USR-DATA'), mine);
  await rosterStep(w.ctx(both)); assert.ok(w.log.some((l) => /kept as it is/.test(l)), 'nobody to ask: the save is kept');
  await rosterStep(w.ctx({ ...both, confirm: async () => false })); assert.ok(fs.readFileSync(path.join(sd, `${SER}-ROSTER-TEST`, 'USR-DATA')).equals(mine), 'answer no: kept');
  assert.ok(fs.readFileSync(path.join(sd, `${SER}-ROSTER-TEST`, 'USR-DATA')).equals(mine), 'not touched without --force');
  await rosterStep(w.ctx({ ...both, force: true }));
  assert.ok(fs.readFileSync(path.join(sd, `${SER}-ROSTER-TEST`, 'USR-DATA')).equals(w.usr));
  assert.ok(fs.readFileSync(path.join(w.root, 'backups', 'roster', `${SER}-ROSTER-TEST`, 'USR-DATA')).equals(mine));
});
test('a step whose payload is missing says so and does nothing', () => {
  const w = world(); fs.rmSync(path.join(w.pay, 'league'), { recursive: true });
  leagueStep(w.ctx()); assert.match(w.log.at(-1)!, /nothing to install/);
  setPayloadRoot(null);
});
