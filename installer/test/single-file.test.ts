// The one-file installer end to end, small: the command-line installer (src/main.ts) run as its own process against a
// throwaway RPCS3 tree, with a made-up three-file "game data" and one small update pack served by a stand-in for
// GitHub on 127.0.0.1 (download-server.ts). Nothing here touches a real RPCS3 or the internet. Covered: a fresh
// install that downloads its data, a second run that downloads nothing, an update that downloads only its pack, an
// install the small update does not fit (refused before anything is written, then repaired), data files put next to
// the installer by hand with no server at all, and what the wizard asks for each answer of its first page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fakeGitHub, type FakeGitHub } from './download-server.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const DIVISION = 'd2x160', SERIAL = 'DTWO00026', TITLE = 'D2 Football'; // a division with an engine install, as a separate game
const REPO = 'someone/fake-mod', TAG = 'data-2.0.3';
/** a division to run as: its key under divisions/, the title id and name its install block gives it */
interface Div { division: string; serial: string; title: string; /** FCS: the online league option, with made-up facts about the made-up game program */ online?: boolean }
const D2: Div = { division: DIVISION, serial: SERIAL, title: TITLE };
const here = import.meta.dirname, main = path.join(here, '..', 'src', 'main.ts');
// this repository holds only the NAIA division (and d3): the D2 and FCS cases run where their divisions are (the D3/D2 mod tree)
const skipNo = (key: string) => (fs.existsSync(path.join(here, '..', '..', 'divisions', key, 'division.json')) ? false : `no divisions/${key} in this repository`);

function sfo(keys: Record<string, [string, number]>): Buffer {
  const names = Object.keys(keys), kt = Buffer.concat(names.map((k) => Buffer.from(`${k}\0`, 'latin1'))), ktPad = Buffer.concat([kt, Buffer.alloc((4 - (kt.length % 4)) % 4)]);
  const keyTab = 20 + names.length * 16, dataTab = keyTab + ktPad.length, recs = Buffer.alloc(names.length * 16), data: Buffer[] = [];
  let ko = 0, d = 0;
  names.forEach((k, i) => { const [v, max] = keys[k]!, buf = Buffer.alloc(max); Buffer.from(v).copy(buf); recs.writeUInt16LE(ko, i * 16); recs.writeUInt16LE(0x204, i * 16 + 2); recs.writeUInt32LE(v.length + 1, i * 16 + 4); recs.writeUInt32LE(max, i * 16 + 8); recs.writeUInt32LE(d, i * 16 + 12); ko += k.length + 1; d += max; data.push(buf); });
  const h = Buffer.alloc(20); h.writeUInt32BE(0x00505346, 0); h.writeUInt32LE(0x101, 4); h.writeUInt32LE(keyTab, 8); h.writeUInt32LE(dataTab, 12); h.writeUInt32LE(names.length, 16);
  return Buffer.concat([h, recs, ktPad, ...data]);
}

/** The made-up mod: version 2.0.3's files, its data files, and the small update from 2.0.2 (whose program and menu
 *  archive were other files of the same sizes). */
function mod(SERIAL = D2.serial) {
  const stream = randomBytes(40000), lit = randomBytes(200000), PART = 80000;
  const boot = lit.subarray(0, 90000), eboot = lit.subarray(90000, 140000), uni = Buffer.concat([lit.subarray(140000, 170000), stream.subarray(10, 110)]), roster = lit.subarray(170000, 200000);
  const T = (name: string, b: Buffer, ops: [number, number, number][]) => ({ name, size: b.length, sha256: sha(b), ops });
  const targets = [T('disc/PS3_GAME/USRDIR/qkl_stream.ast', stream, [[0, 0, 40000]]), T('disc/PS3_GAME/USRDIR/qkl_boot.ast', boot, [[-1, 0, 90000]]), T('hdd/USRDIR/EBOOT.BIN', eboot, [[-1, 90000, 50000]]), T('hdd/USRDIR/DLC/uni.ast', uni, [[-1, 140000, 30000], [0, 10, 100]]), T(`save/${SERIAL}-ROSTER-TEST/USR-DATA`, roster, [[-1, 170000, 30000]])];
  const bases = [{ name: 'disc:PS3_GAME/USRDIR/qkl_stream.ast', size: stream.length, sha256: sha(stream) }];
  const parts = [0, 1, 2].map((i) => { const b = lit.subarray(i * PART, (i + 1) * PART); return { name: `Fake-data.00${i + 1}`, size: b.length, sha256: sha(b), bytes: b }; });
  const full = { format: 2, name: 'engine', bases, targets, literals: { size: lit.length, partSize: PART, parts: parts.map(({ bytes: _b, ...p }) => p) } };
  const ulit = Buffer.concat([boot, eboot]), upart = { name: 'Fake-update-2.0.3.001', size: ulit.length, sha256: sha(ulit), bytes: ulit };
  const ut = [T('disc/PS3_GAME/USRDIR/qkl_boot.ast', boot, [[-1, 0, 90000]]), T('hdd/USRDIR/EBOOT.BIN', eboot, [[-1, 90000, 50000]])];
  const update = { format: 2, name: 'engine', bases: [], targets: ut, literals: { size: ulit.length, partSize: ulit.length, parts: [{ name: upart.name, size: upart.size, sha256: upart.sha256 }] }, update: { from: '2.0.2', needs: targets.filter((t) => !ut.some((u) => u.name === t.name)).map((t) => [t.name, t.size]) } };
  const manifest = { format: 1, repo: REPO, version: '2.0.3', data: { tag: TAG, parts: full.literals.parts }, updates: [{ id: 'from-2.0.2', from: ['2.0.2'], tag: TAG, delta: 'generated/update-from-2.0.2.delta.json', parts: update.literals.parts, targets: ut.map((t) => t.name) }] };
  return { stream, files: { boot, eboot, uni, roster }, old: { boot: randomBytes(boot.length), eboot: randomBytes(eboot.length) }, parts, upart, full, update, manifest };
}
type Mod = ReturnType<typeof mod>;

/** A throwaway RPCS3 with NCAA Football 14 (update 1.02) in it, the installer's packed files, and an empty download folder. */
function world(m: Mod, gh: FakeGitHub | null, div: Div = D2, more: Record<string, string> = {}) {
  const { serial: SERIAL, title: TITLE } = div; let DIVISION = div.division;
  const root = fs.mkdtempSync(path.join(here, '..', '..', '.scratch', 'single-'));
  const rpcs3 = path.join(root, 'rpcs3'), hdd0 = path.join(rpcs3, 'dev_hdd0'), disc = path.join(root, 'games', 'NCAA Football 14'), hdd = path.join(hdd0, 'game', 'BLUS31159');
  const put = (f: string, b: Buffer | string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); };
  put(path.join(rpcs3, 'rpcs3.exe'), ''); put(path.join(rpcs3, 'games.yml'), `BLUS31159: ${disc.replace(/\\/g, '/')}/\n`);
  fs.mkdirSync(path.join(hdd0, 'home', '00000001', 'savedata'), { recursive: true });
  put(path.join(disc, 'PS3_GAME', 'PARAM.SFO'), sfo({ TITLE_ID: ['BLUS31159', 16], TITLE: ['NCAA Football 14', 128] }));
  for (const a of ['qkl_boot.ast', 'qkl_fe2ig.ast', 'qkl_interface.ast', 'qkl_misc.ast']) put(path.join(disc, 'PS3_GAME', 'USRDIR', a), randomBytes(2000));
  put(path.join(disc, 'PS3_GAME', 'USRDIR', 'qkl_stream.ast'), m.stream);
  put(path.join(hdd, 'PARAM.SFO'), sfo({ TITLE_ID: ['BLUS31159', 16], APP_VER: ['01.02', 8], TITLE: ['NCAA Football 14', 128] })); put(path.join(hdd, 'USRDIR', 'EBOOT.BIN'), randomBytes(3000));
  const meta = path.join(root, 'in-the-exe'), cache = path.join(root, 'Downloads');
  put(path.join(meta, 'engine.delta.json'), JSON.stringify(m.full)); put(path.join(meta, 'download.json'), JSON.stringify(m.manifest)); put(path.join(meta, 'update-from-2.0.2.delta.json'), JSON.stringify(m.update));
  fs.mkdirSync(cache);
  const calls = path.join(root, 'league-calls.jsonl'), stub = path.join(root, 'league-stub.cjs');
  if (div.online) {
    // the division as a build with the online option has it (build.mjs adds the program's two forms): a copy of the
    // division's file with made-up facts about the made-up program, and a stand-in for the league part that only notes
    // how it was called. Nothing of the real league is contacted.
    const j = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'divisions', div.division, 'division.json'), 'utf8')), off = m.files.eboot, on = Buffer.from(off), at = 128;
    for (let i = 0; i < 56; i++) on[at + i] = off[at + i]! ^ 0x5a;
    j.install.online = { ...j.install.online, file: 'USRDIR/EBOOT.BIN', size: off.length, headerOffset: at, offline: { sha256: sha(off), header: off.subarray(at, at + 56).toString('hex') }, online: { sha256: sha(on), header: on.subarray(at, at + 56).toString('hex') } };
    put(path.join(root, 'division', 'division.json'), JSON.stringify(j)); DIVISION = path.relative(path.join(here, '..', '..', 'divisions'), path.join(root, 'division'));
    put(stub, ["const fs = require('fs'); let input = ''; try { input = fs.readFileSync(0, 'utf8'); } catch {}", `fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args: process.argv.slice(2), input }) + String.fromCharCode(10)); console.log('league stand-in: ' + process.argv[2]);`, ''].join(String.fromCharCode(10)));
  }
  const env = { ...process.env, DIVISION, ENGINE_DATA_DIR: meta, D3_SCRATCH_TEST: '1', D3_BACKUP_ROOT: path.join(root, 'backups'), INSTALLER_TEST_SOURCE: gh ? gh.origin : 'http://127.0.0.1:9', INSTALLER_WIZARD_ONLY_UNDER: root, INSTALLER_WIZARD: '', ...(div.online ? { ENGINE_LEAGUE_BUNDLE: stub } : {}), ...Object.fromEntries(Object.entries(more).map(([k, v]) => [k, v.replace('<root>', root)])) };
  const dest = path.join(root, 'games', TITLE), destHdd = path.join(hdd0, 'game', SERIAL), save = path.join(hdd0, 'home', '00000001', 'savedata', `${SERIAL}-ROSTER-TEST`, 'USR-DATA');
  const at = { boot: path.join(dest, 'PS3_GAME', 'USRDIR', 'qkl_boot.ast'), stream: path.join(dest, 'PS3_GAME', 'USRDIR', 'qkl_stream.ast'), eboot: path.join(destHdd, 'USRDIR', 'EBOOT.BIN'), uni: path.join(destHdd, 'USRDIR', 'DLC', 'uni.ast'), roster: save };
  const node = (script: string, args: string[], input = '') => new Promise<{ code: number; out: string }>((res) => { const c = execFile(process.execPath, ['--experimental-transform-types', '--no-warnings', script, ...args], { env, windowsHide: true, maxBuffer: 8 << 20 }, (e, stdout, stderr) => res({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: `${stdout}\n${stderr}` })); c.stdin!.end(input); });
  const run = (...args: string[]) => node(main, ['--rpcs3', rpcs3, '--data', cache, ...args]);
  /** as run, with text on standard input (a join code) */
  const runWith = (input: string, ...args: string[]) => node(main, ['--rpcs3', rpcs3, '--data', cache, ...args], input);
  /** without a download folder named: the installer picks it */
  const bare = (...args: string[]) => node(main, ['--rpcs3', rpcs3, ...args]);
  const leagueCalls = (): { args: string[]; input: string }[] => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const wizard = async (values: Record<string, string>) => { const r = await node(path.join(here, 'wizard-check.ts'), [JSON.stringify({ rpcs3, dest: '', data: cache, ...values })]); assert.equal(r.code, 0, r.out); return JSON.parse(r.out.trim().split('\n').find((l) => l.startsWith('{'))!) as { ok: boolean; status: { kind: string; text: string }; nextLabel: string | null; info: [string, string][]; have: { heading: string; choices: { id: string; label: string }[] } | null; welcome: string[]; fields: { id: string; label: string; value: string; inline: boolean }[]; runStdin: string; asked: { text: string; yes: string; no: string; detail: string }[]; askedRepair: { text: string; yes: string }[]; run: string[]; runRepair: string[]; page: string; pageRepair: string }; };
  const installed = () => { assert.ok(fs.readFileSync(at.boot).equals(m.files.boot), 'qkl_boot.ast'); assert.ok(fs.readFileSync(at.eboot).equals(m.files.eboot), 'EBOOT.BIN'); assert.ok(fs.readFileSync(at.uni).equals(m.files.uni), 'uni.ast'); assert.ok(fs.readFileSync(at.stream).equals(m.stream), 'qkl_stream.ast'); assert.ok(fs.readFileSync(at.roster).equals(m.files.roster), 'roster'); assert.match(fs.readFileSync(path.join(rpcs3, 'games.yml'), 'utf8'), new RegExp(`^${SERIAL}: `, 'm')); };
  const tree = () => { const out: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(`${path.relative(root, p)}:${fs.statSync(p).size}:${sha(fs.readFileSync(p))}`); } }; walk(rpcs3); walk(path.join(root, 'games')); return out.sort().join('\n'); };
  return { root, rpcs3, cache, at, hdd, disc, dest, run, runWith, bare, leagueCalls, wizard, installed, tree, remove: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const serve = (gh: FakeGitHub, m: Mod) => { for (const p of [...m.parts, m.upart]) gh.put(REPO, TAG, p.name, p.bytes); };
const files = (gh: FakeGitHub) => gh.requests.filter((q) => q.url.startsWith('/blob/')).map((q) => q.url.replace(/^.*\//, '').replace(/\?.*$/, ''));

test('one file: a fresh install downloads its data; a second run downloads nothing; an update downloads only its pack; a misfit is refused and repaired', { skip: skipNo(DIVISION) }, async () => {
  const m = mod(), gh = await fakeGitHub(), w = world(m, gh);
  try {
    serve(gh, m);
    // ---- the wizard's first page, and a fresh install
    const before = w.tree();
    let wz = await w.wizard({ have: 'fresh' });
    assert.equal(wz.have!.heading, `Do you already have ${TITLE} installed?`); assert.deepEqual(wz.have!.choices.map((c) => c.label), ['No, this is a fresh install', 'Yes, update my install']);
    assert.match(wz.welcome.join(' '), /downloads about .* from GitHub/); assert.doesNotMatch(wz.welcome.join(' ') + JSON.stringify(wz.have), /league|join code/i);
    assert.ok(wz.ok); assert.equal(wz.nextLabel, 'Install'); assert.deepEqual(wz.asked, []); assert.match(wz.status.text, /^Ready to install/);
    assert.match(wz.info.find((i) => i[0] === 'Download')![1], /^1 MB from GitHub/);
    assert.deepEqual(wz.run.slice(-2), ['--download', '--yes']); assert.ok(!wz.run.includes('--update')); assert.equal(wz.page, `Installing ${TITLE}`);
    // "update" answered, but nothing is installed: said so, and a fresh install offered
    wz = await w.wizard({ have: 'update' });
    assert.ok(wz.ok); assert.equal(wz.status.kind, 'warn'); assert.match(wz.status.text, /was not found in this RPCS3/); assert.equal(wz.nextLabel, 'Install');
    assert.deepEqual(wz.asked.map((q) => [q.text, q.yes]), [[`${TITLE} was not found in this RPCS3. Install it now?`, 'Fresh install']]); assert.ok(!wz.run.includes('--update'));
    assert.equal(gh.requests.length, 0, 'looking at the plan asks the server nothing'); assert.equal(w.tree(), before, 'and changes nothing');
    // the command line without --download: says what is missing and how to get it
    let r = await w.run('--yes');
    assert.equal(r.code, 1); assert.match(r.out, /Run again with --download to get them from GitHub/); assert.equal(w.tree(), before);
    // the install
    r = await w.run('--download', '--yes');
    assert.equal(r.code, 0, r.out); w.installed();
    assert.deepEqual(files(gh), ['Fake-data.001', 'Fake-data.002', 'Fake-data.003']);
    assert.match(r.out, /Downloading the game data from GitHub: 3 files/); assert.match(r.out, /\[download\] file 3\/3 Fake-data\.003/); assert.match(r.out, /Downloaded files: 3 in /);
    assert.deepEqual(fs.readdirSync(w.cache).sort(), ['Fake-data.001', 'Fake-data.002', 'Fake-data.003']);

    // ---- again: nothing is downloaded, nothing is written
    gh.requests.length = 0; const after = w.tree();
    r = await w.run('--download', '--yes');
    assert.equal(r.code, 0, r.out); assert.equal(gh.requests.length, 0); assert.match(r.out, /0 written/);
    // the wizard, either answer: it is installed and up to date; only a repair is left to offer
    for (const have of ['fresh', 'update']) {
      wz = await w.wizard({ have });
      assert.match(wz.status.text, /is up to date: there is nothing to update/); assert.equal(wz.nextLabel, 'Repair');
      assert.deepEqual(wz.asked.map((q) => [q.text, q.yes, q.no]), [[`${TITLE} is already up to date. Check and repair it anyway?`, 'Repair', 'Cancel']]);
      assert.match(wz.info.find((i) => i[0] === 'Download')![1], /^nothing/);
    }
    r = await w.run('--update', '--yes'); assert.equal(r.code, 0, r.out); assert.match(r.out, /up to date: there is nothing to update/); assert.equal(gh.requests.length, 0);

    // ---- the install as version 2.0.2 left it (two files of the same sizes, other bytes); the full data is gone
    fs.writeFileSync(w.at.boot, m.old.boot); fs.writeFileSync(w.at.eboot, m.old.eboot);
    for (const f of fs.readdirSync(w.cache)) fs.rmSync(path.join(w.cache, f));
    r = await w.run('--dry-run', '--update');
    assert.match(r.out, /^NOTE: update: pack: from-2\.0\.2: 2 files change$/m); assert.match(r.out, /^NOTE: download: 1 files, 140000 bytes, /m);
    // the wizard: "update" goes straight on; "fresh install" is told it is installed and offered update or repair
    wz = await w.wizard({ have: 'update' });
    assert.ok(wz.ok); assert.equal(wz.nextLabel, 'Update'); assert.deepEqual(wz.asked, []); assert.match(wz.status.text, /^Ready to update: 1 MB to download/);
    assert.deepEqual(wz.run.slice(-3), ['--update', '--download', '--yes']); assert.equal(wz.page, `Updating ${TITLE}`);
    wz = await w.wizard({ have: 'fresh' });
    assert.match(wz.status.text, new RegExp(`^${TITLE} is already installed here\\. Ready to update`)); assert.equal(wz.nextLabel, 'Update');
    assert.deepEqual(wz.asked.map((q) => [q.yes, q.no]), [['Update', 'Repair']]); assert.match(wz.asked[0]!.text, /is already installed in this RPCS3/);
    assert.deepEqual(wz.askedRepair.map((q) => q.yes), ['Update', 'Repair']); assert.ok(wz.run.includes('--update')); assert.ok(!wz.runRepair.includes('--update')); assert.ok(wz.runRepair.includes('--download'));
    assert.equal(wz.pageRepair, `Repairing ${TITLE}`);
    // the update: only the pack is downloaded
    gh.requests.length = 0;
    r = await w.run('--update', '--download', '--yes');
    assert.equal(r.code, 0, r.out); w.installed(); assert.equal(w.tree(), after, 'the updated install is the fresh install, file for file');
    assert.deepEqual(files(gh), ['Fake-update-2.0.3.001']); assert.match(r.out, /is updated/); assert.equal(r.out.match(/ 1 written, 0 already there/g)?.length, 2, 'the two files of the pack, nothing else');

    // ---- an install the small update does not fit, in a way only a full check sees: an old program, and a uniform
    // file of the right size with other bytes. Refused in the first step, before anything is written
    fs.writeFileSync(w.at.eboot, m.old.eboot); fs.writeFileSync(w.at.uni, randomBytes(m.files.uni.length));
    const odd = w.tree(); gh.requests.length = 0;
    r = await w.run('--update', '--download', '--yes');
    assert.equal(r.code, 1, r.out); assert.match(r.out, /cannot be brought up to date with the small update: 1 of its other files .*uni\.ast/); assert.match(r.out, /choose Repair/);
    assert.equal(w.tree(), odd, 'nothing was changed'); assert.equal(gh.requests.length, 0, 'the pack was still there from before');
    // a file no update writes is missing: seen at once, and the wizard offers the repair
    fs.rmSync(w.at.uni);
    r = await w.run('--update', '--download', '--yes');
    assert.equal(r.code, 1); assert.match(r.out, /cannot be brought up to date with a small update: 1 of its files are missing/); assert.match(r.out, /Run again without --update: that repairs it/);
    wz = await w.wizard({ have: 'update' });
    assert.equal(wz.status.kind, 'warn'); assert.equal(wz.nextLabel, 'Repair'); assert.deepEqual(wz.asked.map((q) => q.yes), ['Repair']); assert.match(wz.asked[0]!.detail, /uni\.ast/);
    assert.ok(!wz.run.includes('--update')); assert.equal(wz.page, `Repairing ${TITLE}`); assert.match(wz.info.find((i) => i[0] === 'Download')![1], /^1 MB from GitHub/);
    // the repair: the full data is downloaded again (it was deleted), and the install is whole
    r = await w.run('--download', '--yes');
    assert.equal(r.code, 0, r.out); w.installed(); assert.equal(w.tree(), after); assert.deepEqual(files(gh), ['Fake-data.001', 'Fake-data.002', 'Fake-data.003']);
  } finally { await gh.close(); w.remove(); }
});

test('one file, offline: data files put in the folder by hand are used after the same check, with no server at all; a wrong one is named', { skip: skipNo(DIVISION) }, async () => {
  const m = mod(), w = world(m, null); // INSTALLER_TEST_SOURCE points at a port nothing listens on
  try {
    for (const p of m.parts) fs.writeFileSync(path.join(w.cache, p.name), p.bytes);
    let r = await w.run('--dry-run');
    assert.match(r.out, /^NOTE: download: none: the data files are in /m);
    r = await w.run('--yes'); // as before the one-file installer: no --download needed
    assert.equal(r.code, 0, r.out); w.installed();
    // one of the files is another version's (same name and size): with no server it cannot be replaced, and it is not used
    fs.rmSync(w.at.eboot); const bad = randomBytes(m.parts[1]!.size); fs.writeFileSync(path.join(w.cache, m.parts[1]!.name), bad);
    r = await w.run('--download', '--yes');
    assert.equal(r.code, 1, r.out); assert.match(r.out, /is not this version's file/); assert.match(r.out, /The download did not finish/);
    assert.ok(!fs.existsSync(w.at.eboot), 'nothing was installed from the wrong file');
    assert.ok(fs.readFileSync(path.join(w.cache, `${m.parts[1]!.name}.not-this-version`)).equals(bad));
  } finally { w.remove(); }
});

test('one file: with no folder named, the download goes to "<title> download" on the Desktop; files found elsewhere are still used; no Desktop, no such folder', { skip: skipNo(DIVISION) }, async () => {
  const m = mod(), gh = await fakeGitHub(), w = world(m, gh, D2, { INSTALLER_TEST_DESKTOP: '<root>/Desktop' });
  const desk = path.join(w.root, 'Desktop'), home = path.join(desk, `${TITLE} download`);
  try {
    serve(gh, m); fs.mkdirSync(desk);
    let r = await w.bare('--dry-run');
    assert.match(r.out, /^NOTE: download: 3 files, 200000 bytes, (.*)$/m); assert.equal(path.resolve(/^NOTE: download: 3 files, 200000 bytes, (.*)$/m.exec(r.out)![1]!.trim()), home);
    assert.match(r.out, /DRY RUN: the 3 data files above would be downloaded first/); assert.doesNotMatch(r.out, /Stopped at step/); assert.equal(r.code, 0);
    assert.deepEqual(fs.readdirSync(desk), [], 'looking at the plan leaves nothing on the Desktop');
    // the wizard's page: the folder is filled in, on one line
    const wz = await w.wizard({ have: 'fresh', data: '' }), f = wz.fields.find((x) => x.id === 'data')!;
    assert.equal(path.resolve(f.value), home); assert.equal(f.label, 'Download folder'); assert.ok(f.inline);
    r = await w.bare('--download', '--yes');
    assert.equal(r.code, 0, r.out); w.installed(); assert.deepEqual(fs.readdirSync(desk), [`${TITLE} download`]);
    assert.deepEqual(fs.readdirSync(home).sort(), ['Fake-data.001', 'Fake-data.002', 'Fake-data.003']); assert.match(r.out, /Downloaded files: 3 in .*download/);
    // the files are somewhere else the installer looks (next to the exe; here the folder that stands for it): used, nothing downloaded
    for (const p of m.parts) fs.renameSync(path.join(home, p.name), path.join(w.root, 'in-the-exe', p.name));
    gh.requests.length = 0; r = await w.bare('--dry-run');
    assert.match(r.out, /^NOTE: download: none: the data files are in .*in-the-exe$/m);
    r = await w.bare('--download', '--yes'); assert.equal(r.code, 0, r.out); assert.equal(gh.requests.length, 0); assert.deepEqual(fs.readdirSync(home), []);
  } finally { await gh.close(); w.remove(); }
  // a Desktop that is not there (or cannot be written): the folder is not used
  const w2 = world(m, null, D2, { INSTALLER_TEST_DESKTOP: '<root>/no-such-desktop' });
  try {
    const r = await w2.bare('--dry-run');
    assert.match(r.out, /^NOTE: download: 3 files, /m); assert.doesNotMatch(r.out, /no-such-desktop/); assert.ok(!fs.existsSync(path.join(w2.root, 'no-such-desktop')));
  } finally { w2.remove(); }
});

test('one file, NAIA Football: a separate game with no league anywhere; fresh install and small update', async () => {
  const NAIA: Div = { division: 'naiax138', serial: 'NAIA00026', title: 'NAIA Football' };
  const m = mod(NAIA.serial), gh = await fakeGitHub(), w = world(m, gh, NAIA);
  try {
    serve(gh, m);
    let wz = await w.wizard({ have: 'fresh' });
    assert.equal(wz.have!.heading, 'Do you already have NAIA Football installed?'); assert.match(wz.welcome.join(' '), /NAIA Football is a separate game in RPCS3/); assert.match(wz.welcome.join(' '), /downloads about .* from GitHub/);
    assert.doesNotMatch(JSON.stringify([wz.welcome, wz.have, wz.fields, wz.status, wz.info]), /league|join code|online/i);
    assert.deepEqual(wz.fields.map((f) => f.id), ['rpcs3', 'dest', 'data']); assert.ok(wz.ok); assert.equal(wz.nextLabel, 'Install');
    let r = await w.run('--download', '--yes');
    assert.equal(r.code, 0, r.out); w.installed(); assert.deepEqual(files(gh), ['Fake-data.001', 'Fake-data.002', 'Fake-data.003']); assert.doesNotMatch(r.out, /league/i);
    const after = w.tree();
    // as the earlier version left it; the full data is gone
    fs.writeFileSync(w.at.boot, m.old.boot); fs.writeFileSync(w.at.eboot, m.old.eboot); for (const f of fs.readdirSync(w.cache)) fs.rmSync(path.join(w.cache, f));
    wz = await w.wizard({ have: 'update' });
    assert.ok(wz.ok); assert.equal(wz.nextLabel, 'Update'); assert.deepEqual(wz.run.slice(-3), ['--update', '--download', '--yes']);
    gh.requests.length = 0; r = await w.run('--update', '--download', '--yes');
    assert.equal(r.code, 0, r.out); w.installed(); assert.equal(w.tree(), after); assert.deepEqual(files(gh), ['Fake-update-2.0.3.001']);
  } finally { await gh.close(); w.remove(); }
});

test('one file, FCS Football: in place, offline and with a join code; the small update keeps the league set-up; Restore puts the game back', { skip: skipNo('fcsx') }, async () => {
  // the join code is made up, and the league part is a stand-in that only notes how it was called: no league server
  // and no league site is contacted
  const FCS: Div = { division: 'fcsx', serial: 'BLUS31159', title: 'FCS Football', online: true }, CODE = 'MADE-UP-JOIN-CODE-0001';
  const m = mod(FCS.serial), gh = await fakeGitHub(), w = world(m, gh, FCS);
  const program = path.join(w.hdd, 'USRDIR', 'EBOOT.BIN'), original = fs.readFileSync(program), yml = () => fs.readFileSync(path.join(w.rpcs3, 'games.yml'), 'utf8');
  const online = Buffer.from(m.files.eboot); for (let i = 0; i < 56; i++) online[128 + i] = online[128 + i]! ^ 0x5a;
  try {
    serve(gh, m);
    const before = w.tree();
    // ---- the wizard: league text and the join-code field, no folder for the game (it is in place), everything on one line
    let wz = await w.wizard({ have: 'fresh' });
    assert.equal(wz.have!.heading, 'Do you already have FCS Football installed?'); assert.match(wz.welcome.join(' '), /league.*fcs-mod\.online.*Destination page/);
    assert.deepEqual(wz.fields.map((f) => [f.id, f.label, f.inline]), [['rpcs3', 'RPCS3 folder (the one with rpcs3.exe)', false], ['code', 'League join code (optional)', true], ['data', 'Download folder', true]]);
    assert.ok(wz.ok, JSON.stringify(wz.status)); assert.equal(wz.nextLabel, 'Install'); assert.match(wz.status.text, /takes the place of the FCS mod by TheFloridaManCustoms/);
    assert.ok(!wz.run.includes('--code')); assert.equal(wz.runStdin, '');
    // with a code: it goes on standard input, never on the command line
    wz = await w.wizard({ have: 'fresh', code: CODE });
    assert.deepEqual(wz.run.slice(-4), ['--download', '--code', '-', '--yes']); assert.ok(!wz.run.join(' ').includes(CODE)); assert.equal(wz.runStdin, `${CODE}\n`);
    assert.equal(gh.requests.length, 0); assert.equal(w.tree(), before);

    // ---- a fresh install, offline
    let r = await w.run('--download', '--yes');
    assert.equal(r.code, 0, r.out); w.installed(); assert.ok(fs.readFileSync(program).equals(m.files.eboot), 'the offline program');
    assert.match(yml(), /^BLUS31159: .*FCS Football/m); assert.deepEqual(w.leagueCalls(), [], 'offline: the league part is not started');
    assert.deepEqual(files(gh), ['Fake-data.001', 'Fake-data.002', 'Fake-data.003']);

    // ---- the same install, now with a join code: only the league step has work
    gh.requests.length = 0;
    r = await w.runWith(`${CODE}\n`, '--download', '--code', '-', '--yes');
    assert.equal(r.code, 0, r.out); assert.equal(gh.requests.length, 0);
    assert.ok(fs.readFileSync(program).equals(online), 'the online form of the program');
    let calls = w.leagueCalls();
    assert.equal(calls.length, 1); assert.equal(calls[0]!.args[0], 'join'); assert.ok(calls[0]!.args.includes('--code') && !calls[0]!.args.join(' ').includes(CODE)); assert.equal(calls[0]!.input.trim(), CODE);
    assert.ok(!r.out.includes(CODE), 'the code is not printed');

    // ---- the earlier version's menu file; the full data is gone. The small update: only its pack, and the league stays set up
    fs.writeFileSync(w.at.boot, m.old.boot); for (const f of fs.readdirSync(w.cache)) fs.rmSync(path.join(w.cache, f));
    wz = await w.wizard({ have: 'update' });
    assert.ok(wz.ok, JSON.stringify(wz.status)); assert.equal(wz.nextLabel, 'Update');
    assert.deepEqual(wz.asked.map((q) => [q.yes, q.no]), [['Update or repair', 'Restore']], 'in place: the way back to the game that was there is offered here');
    assert.deepEqual(wz.run.slice(-3), ['--update', '--download', '--yes']);
    r = await w.run('--update', '--download', '--yes');
    assert.equal(r.code, 0, r.out); assert.deepEqual(files(gh), ['Fake-update-2.0.3.001']);
    assert.ok(fs.readFileSync(w.at.boot).equals(m.files.boot)); assert.ok(fs.readFileSync(program).equals(online), 'still the online form');
    calls = w.leagueCalls(); assert.equal(calls.filter((c) => c.args[0] === 'join').length, 1, 'no second sign-in');

    // ---- Restore: the user's game is as it was
    r = await w.run('--undo', '--yes');
    assert.equal(r.code, 0, r.out); assert.ok(fs.readFileSync(program).equals(original), 'the program of the game that was there'); assert.match(yml(), /^BLUS31159: .*NCAA Football 14/m);
    assert.ok(w.leagueCalls().some((c) => c.args[0] === 'remove'));
  } finally { await gh.close(); w.remove(); }
});
