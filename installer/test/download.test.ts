// download.ts: the one-file installer's list of downloads, which addresses it may ask, continuing and checking a
// download (against a server on 127.0.0.1; nothing here goes to the internet), and which small update fits an install.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { DownloadError, HOSTS, allowedUrl, checkManifest, chooseUpdate, fetchParts, partState, planDownload, testSource, urlOf, type InstallFacts, type Manifest, type PartFile, type UpdatePack } from '../src/download.ts';
import { fakeGitHub } from './download-server.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const part = (name: string, b: Buffer): PartFile => ({ name, size: b.length, sha256: sha(b) });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'download-test-'));
const good = (): Manifest => ({ format: 1, repo: 'someone/some-mod', version: '2.0.3', data: { tag: 'data-2.0.3', parts: [{ name: 'Mod-data.001', size: 10, sha256: 'a'.repeat(64) }, { name: 'Mod-data.002', size: 4, sha256: 'b'.repeat(64) }] }, updates: [{ id: 'from-2.0.2', from: ['2.0.2'], tag: 'data-2.0.3', delta: 'generated/update-from-2.0.2.delta.json', parts: [{ name: 'Mod-update-2.0.3.001', size: 3, sha256: 'c'.repeat(64) }], targets: ['hdd/USRDIR/EBOOT.BIN'] }] });

test('the download list: a good one is accepted, anything odd is refused before a URL is made from it', () => {
  const m = checkManifest(JSON.parse(JSON.stringify(good())));
  assert.deepEqual(m, good());
  assert.equal(urlOf(m, m.data.tag, m.data.parts[0]!.name), 'https://github.com/someone/some-mod/releases/download/data-2.0.3/Mod-data.001');
  const bad = (change: (m: any) => void, rx: RegExp) => { const x: any = JSON.parse(JSON.stringify(good())); change(x); assert.throws(() => checkManifest(x), rx); };
  bad((x) => { x.format = 2; }, /format/);
  bad((x) => { x.repo = 'https://evil.example/x'; }, /repo/);
  bad((x) => { x.repo = 'someone/../other'; }, /repo/);
  bad((x) => { x.data.tag = 'v1/../../x'; }, /data/);
  bad((x) => { x.data.parts[0].name = '../Mod-data.001'; }, /file name/);
  bad((x) => { x.data.parts[0].name = 'sub/Mod-data.001'; }, /file name/);
  bad((x) => { x.data.parts[0].name = 'Mod-data.001?x=1'; }, /file name/);
  bad((x) => { x.data.parts[0].name = 'Mod-data.001.part'; }, /file name/);
  bad((x) => { x.data.parts[0].size = 2 ** 31; }, /size/);
  bad((x) => { x.data.parts[0].size = 0; }, /size/);
  bad((x) => { x.data.parts[0].sha256 = 'xyz'; }, /sha256/);
  bad((x) => { x.data.parts[1].name = 'MOD-DATA.001'; }, /twice/);
  bad((x) => { x.updates[0].parts[0].name = 'Mod-data.002'; }, /twice/);
  bad((x) => { x.updates[0].delta = '../../etc/passwd'; }, /delta/);
  bad((x) => { x.updates[0].tag = ''; }, /tag/);
  bad((x) => { x.updates[0].targets = []; }, /targets/);
  bad((x) => { x.version = 'latest'; }, /version/);
  assert.throws(() => urlOf(m, 'x/y', 'a'), /not a release file/);
  assert.throws(() => urlOf(m, 'v1', '../a'), /not a release file/);
});

test('only GitHub is asked: https, the release hosts, nothing else; a test server only on 127.0.0.1', () => {
  assert.deepEqual([...HOSTS], ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
  for (const ok of ['https://github.com/a/b/releases/download/v1/x.001', 'https://release-assets.githubusercontent.com/github-production-release-asset/1/2?sig=abc', 'https://objects.githubusercontent.com/x']) assert.equal(allowedUrl(ok).href, ok);
  for (const no of ['http://github.com/a/b', 'https://github.com.evil.example/a', 'https://evil.example/github.com', 'https://raw.githubusercontent.com/a/b', 'https://github.com:8443/a', 'https://user:pw@github.com/a', 'ftp://github.com/a', 'file:///C:/x', 'http://127.0.0.1:8080/x', 'not a url']) {
    assert.throws(() => allowedUrl(no), (e: unknown) => e instanceof DownloadError && e.fatal, no);
  }
  // the test server: only its own origin, and only when one is given
  assert.equal(allowedUrl('http://127.0.0.1:8080/x', 'http://127.0.0.1:8080').pathname, '/x');
  assert.throws(() => allowedUrl('http://127.0.0.1:8081/x', 'http://127.0.0.1:8080'), /not GitHub/);
  assert.equal(testSource({}), null);
  assert.equal(testSource({ INSTALLER_TEST_SOURCE: 'http://127.0.0.1:5000/' }), 'http://127.0.0.1:5000');
  for (const no of ['http://localhost:5000', 'https://127.0.0.1:5000', 'http://192.168.1.5:5000', 'http://127.0.0.1:5000/path', 'http://example.com']) assert.throws(() => testSource({ INSTALLER_TEST_SOURCE: no }), /127\.0\.0\.1/, no);
});

test('a release build does not look at INSTALLER_TEST_SOURCE; only a build made with --test-source does', async () => {
  const dir = tmp();
  try {
    const { build } = await import('esbuild'), { createRequire } = await import('node:module');
    const made = async (flag: boolean) => { const out = path.join(dir, `dl-${flag}.cjs`); await build({ entryPoints: [path.join(import.meta.dirname, '..', 'src', 'download.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', define: { BUILD_TEST_SOURCE: String(flag) } }); return createRequire(import.meta.url)(out) as { testSource: typeof testSource }; };
    const env = { INSTALLER_TEST_SOURCE: 'http://127.0.0.1:5000' };
    assert.equal((await made(false)).testSource(env), null, 'a release build');
    assert.equal((await made(true)).testSource(env), 'http://127.0.0.1:5000', 'a --test-source build');
    // build.mjs sets it from that flag alone, names the exe ...-TEST.exe and stops before the release folder
    const b = fs.readFileSync(path.join(import.meta.dirname, '..', 'build.mjs'), 'utf8');
    assert.match(b, /BUILD_TEST_SOURCE: TEST_SOURCE \? 'true' : 'false'/); assert.match(b, /TEST_SOURCE = args\.includes\('--test-source'\)/); assert.match(b, /TEST_SOURCE \? '-TEST\.exe' : '\.exe'/); assert.match(b, /if \(TEST_SOURCE\) process\.exit\(0\);/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('what is on disk: complete by size, a .part to continue, or missing; the plan counts only what is left', () => {
  const dir = tmp(), other = tmp();
  try {
    const a = part('a.001', randomBytes(1000)), b = part('a.002', randomBytes(1000)), c = part('a.003', randomBytes(500)), d = part('a.004', randomBytes(500));
    fs.writeFileSync(path.join(dir, 'a.001'), Buffer.alloc(1000));          // complete (by size)
    fs.writeFileSync(path.join(dir, 'a.002.part'), Buffer.alloc(300));     // started
    fs.writeFileSync(path.join(dir, 'a.003'), Buffer.alloc(499));          // another version's file: not it
    fs.writeFileSync(path.join(other, 'a.004'), Buffer.alloc(500));        // complete, in the second folder
    assert.deepEqual(partState(dir, a), { state: 'there', have: 1000 });
    assert.deepEqual(partState(dir, b), { state: 'partial', have: 300 });
    assert.deepEqual(partState(dir, c), { state: 'missing', have: 0 });
    fs.writeFileSync(path.join(dir, 'a.003.part'), Buffer.alloc(501));     // longer than the file: not usable
    assert.deepEqual(partState(dir, c), { state: 'missing', have: 0 });
    const plan = planDownload([a, b, c, d], [dir, other]);
    assert.deepEqual(plan.files.map((p) => p.name), ['a.002', 'a.003']);
    assert.equal(plan.bytes, 700 + 500); assert.equal(plan.total, 1500); assert.equal(plan.dir, dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true }); }
});

const quick = { retries: 4, backoff: () => 5, everyMs: 0, idleMs: 3000 };
test('a download: redirect followed, every file checked, only a plain request sent; files already there are not asked for', async () => {
  const dir = tmp(), gh = await fakeGitHub();
  try {
    const A = randomBytes(300000), B = randomBytes(70000), a = part('Mod-data.001', A), b = part('Mod-data.002', B);
    gh.put('someone/some-mod', 'data-1', a.name, A); gh.put('someone/some-mod', 'data-1', b.name, B);
    const lines: string[] = [];
    const r = await fetchParts({ repo: 'someone/some-mod' }, 'data-1', [a, b], { dir, say: (l) => lines.push(l), source: gh.origin, ...quick });
    assert.deepEqual(r.downloaded.map((p) => p.name), [a.name, b.name]); assert.equal(r.bytes, A.length + B.length);
    assert.ok(fs.readFileSync(path.join(dir, a.name)).equals(A)); assert.ok(fs.readFileSync(path.join(dir, b.name)).equals(B));
    assert.deepEqual(fs.readdirSync(dir).sort(), [a.name, b.name], 'no .part left');
    assert.ok(lines.some((l) => /^\s+\[download\] file 2\/2 Mod-data\.002: [\d,]+ \/ [\d,]+ MB/.test(l)), lines.join('\n'));
    // what was sent: the release path with no query string, then the redirect; no cookies, no referer, a fixed User-Agent
    assert.deepEqual(gh.requests.map((q) => q.url), ['/someone/some-mod/releases/download/data-1/Mod-data.001', '/blob/data-1/Mod-data.001?signed=1', '/someone/some-mod/releases/download/data-1/Mod-data.002', '/blob/data-1/Mod-data.002?signed=1']);
    for (const q of gh.requests) { assert.equal(q.headers['user-agent'], 'installer'); for (const h of ['cookie', 'referer', 'authorization', 'range', 'origin']) assert.equal(q.headers[h], undefined, h); assert.deepEqual(Object.keys(q.headers).sort(), ['accept', 'connection', 'host', 'user-agent']); }
    // a second run asks for nothing
    gh.requests.length = 0;
    const again = await fetchParts({ repo: 'someone/some-mod' }, 'data-1', [a, b], { dir, say: () => {}, source: gh.origin, ...quick });
    assert.deepEqual(again.downloaded, []); assert.equal(gh.requests.length, 0);
  } finally { await gh.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a download that stopped continues from the .part (HTTP Range), also after the connection is cut', async () => {
  const dir = tmp(), gh = await fakeGitHub();
  try {
    const A = randomBytes(400000), a = part('Mod-data.001', A);
    gh.put('o/r', 't', a.name, A);
    fs.writeFileSync(path.join(dir, `${a.name}.part`), A.subarray(0, 150000)); // an earlier run got this far
    gh.cutAfter = 100000; // and this run's connection is cut once, 100,000 bytes in
    const lines: string[] = [];
    const r = await fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: (l) => lines.push(l), source: gh.origin, ...quick });
    assert.ok(fs.readFileSync(path.join(dir, a.name)).equals(A));
    assert.equal(r.bytes, 250000, 'only what was missing counts as downloaded');
    const ranges = gh.requests.filter((q) => q.url.startsWith('/blob/')).map((q) => q.headers.range);
    assert.equal(ranges[0], 'bytes=150000-'); assert.equal(ranges.length, 2);
    assert.equal(ranges[1], 'bytes=250000-', 'continued from where the line dropped, not restarted');
    assert.equal(gh.sent, 250000, 'no byte was sent twice: 100,000 before the cut, 150,000 after');
    assert.ok(lines.some((l) => /trying again in/.test(l)), lines.join('\n'));
  } finally { await gh.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a server that does not continue: the file is started again; a server that keeps failing: gives up, the .part stays', async () => {
  const dir = tmp(), gh = await fakeGitHub();
  try {
    const A = randomBytes(90000), a = part('Mod-data.001', A);
    gh.put('o/r', 't', a.name, A); gh.ignoreRange = true;
    fs.writeFileSync(path.join(dir, `${a.name}.part`), A.subarray(0, 40000));
    await fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: () => {}, source: gh.origin, ...quick });
    assert.ok(fs.readFileSync(path.join(dir, a.name)).equals(A));
    // every connection is cut before a byte arrives
    fs.rmSync(path.join(dir, a.name)); fs.writeFileSync(path.join(dir, `${a.name}.part`), A.subarray(0, 40000));
    gh.ignoreRange = false; gh.status = 503;
    await assert.rejects(fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: () => {}, source: gh.origin, ...quick }), (e: unknown) => e instanceof DownloadError && /answered 503/.test(e.message) && /Gave up after 4 tries/.test(e.message) && /kept/.test(e.message));
    assert.equal(fs.statSync(path.join(dir, `${a.name}.part`)).size, 40000, 'what was there is kept for the next run');
    assert.ok(!fs.existsSync(path.join(dir, a.name)));
  } finally { await gh.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a file with the wrong bytes is never accepted: downloaded again once, then refused; a wrong size or a missing file stops at once', async () => {
  const dir = tmp(), gh = await fakeGitHub();
  try {
    const A = randomBytes(50000), a = part('Mod-data.001', A), wrong = Buffer.from(A); wrong[777] = wrong[777]! ^ 0xff;
    gh.put('o/r', 't', a.name, wrong);
    const lines: string[] = [];
    await assert.rejects(fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: (l) => lines.push(l), source: gh.origin, ...quick }), (e: unknown) => e instanceof DownloadError && e.fatal && /damaged twice/.test(e.message));
    assert.deepEqual(fs.readdirSync(dir), [], 'neither the file nor a .part of the damaged download is left');
    assert.equal(gh.requests.filter((q) => q.url.startsWith('/blob/')).length, 2);
    assert.ok(lines.some((l) => /arrived damaged/.test(l)));
    // a damaged .part left by an earlier run is found out the same way, and the good file then arrives
    gh.put('o/r', 't', a.name, A); fs.writeFileSync(path.join(dir, `${a.name}.part`), wrong);
    await fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: () => {}, source: gh.origin, ...quick });
    assert.ok(fs.readFileSync(path.join(dir, a.name)).equals(A));
    // another file under the same name on the server (another size): not ours
    fs.rmSync(path.join(dir, a.name)); gh.put('o/r', 't', a.name, randomBytes(50001));
    await assert.rejects(fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: () => {}, source: gh.origin, ...quick }), /50001 bytes, this installer expects 50000/);
    // not on the server
    gh.requests.length = 0;
    await assert.rejects(fetchParts({ repo: 'o/r' }, 't', [part('Mod-data.009', A)], { dir, say: () => {}, source: gh.origin, ...quick }), (e: unknown) => e instanceof DownloadError && e.fatal && /not on GitHub/.test(e.message));
    assert.equal(gh.requests.length, 1, 'a missing file is not asked for again and again');
  } finally { await gh.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a redirect to another host is refused and nothing is sent there', async () => {
  const dir = tmp(), gh = await fakeGitHub(), elsewhere = await fakeGitHub();
  try {
    const A = randomBytes(1000), a = part('Mod-data.001', A);
    gh.put('o/r', 't', a.name, A); elsewhere.put('o/r', 't', a.name, A);
    gh.redirectTo = `${elsewhere.origin}/blob/t/${a.name}`;
    await assert.rejects(fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: () => {}, source: gh.origin, ...quick }), (e: unknown) => e instanceof DownloadError && e.fatal && /not GitHub/.test(e.message));
    assert.equal(elsewhere.requests.length, 0); assert.deepEqual(fs.readdirSync(dir), []);
    gh.redirectTo = 'https://example.com/x';
    await assert.rejects(fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: () => {}, source: gh.origin, ...quick }), /not GitHub/);
  } finally { await gh.close(); await elsewhere.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('files that are already in the folder: checked by sha256; another version\'s file of the same name is set aside and replaced', async () => {
  const dir = tmp(), gh = await fakeGitHub();
  try {
    const A = randomBytes(60000), B = randomBytes(60000), a = part('Mod-data.001', A), b = part('Mod-data.002', B);
    gh.put('o/r', 't', a.name, A); gh.put('o/r', 't', b.name, B);
    fs.writeFileSync(path.join(dir, a.name), A);                    // put there by hand: the right file
    fs.writeFileSync(path.join(dir, b.name), randomBytes(60000));   // last version's file, same name and size
    const lines: string[] = [];
    const r = await fetchParts({ repo: 'o/r' }, 't', [a, b], { dir, say: (l) => lines.push(l), source: gh.origin, ...quick });
    assert.deepEqual(r.downloaded.map((p) => p.name), [b.name]);
    assert.ok(fs.readFileSync(path.join(dir, b.name)).equals(B));
    assert.ok(fs.existsSync(path.join(dir, `${b.name}.not-this-version`)), 'the other file is kept under another name, not deleted');
    assert.ok(!gh.requests.some((q) => q.url.includes(a.name)), 'the good file was not downloaded');
    assert.ok(lines.some((l) => /\[verify\] file/.test(l)) && lines.some((l) => /is not this version's file/.test(l)));
  } finally { await gh.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('stopping a download leaves a .part that the next run continues', async () => {
  const dir = tmp(), gh = await fakeGitHub();
  try {
    const A = randomBytes(600000), a = part('Mod-data.001', A);
    gh.put('o/r', 't', a.name, A); gh.slow = true;
    const stop = new AbortController(); let seen = 0;
    const run = fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: (l) => { if (/\[download\]/.test(l) && ++seen === 6) stop.abort(); }, source: gh.origin, signal: stop.signal, ...quick });
    await assert.rejects(run, (e: unknown) => e instanceof DownloadError && /stopped/.test(e.message));
    const have = fs.statSync(path.join(dir, `${a.name}.part`)).size;
    assert.ok(have > 0 && have < A.length, `a part of the file is kept (${have})`); assert.ok(!fs.existsSync(path.join(dir, a.name)));
    gh.slow = false; gh.requests.length = 0;
    await fetchParts({ repo: 'o/r' }, 't', [a], { dir, say: () => {}, source: gh.origin, ...quick });
    assert.ok(fs.readFileSync(path.join(dir, a.name)).equals(A));
    assert.equal(gh.requests.find((q) => q.url.startsWith('/blob/'))!.headers.range, `bytes=${have}-`);
  } finally { await gh.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- fresh install, update or repair: decided by the files that are there
const F = (name: string, size: number, tag: string) => ({ name, size, sha256: sha(Buffer.from(`${name}:${tag}`)) });
// version 3 of a mod: the program changed in every version, the menu archive in version 2, a uniform file never
const V3 = [F('hdd/USRDIR/EBOOT.BIN', 500, 'v3'), F('disc/PS3_GAME/USRDIR/qkl_boot.ast', 900, 'v2'), F('hdd/USRDIR/DLC/uni.ast', 70, 'v1'), F('save/X-ROSTER/USR-DATA', 40, 'v3')];
const pack = (id: string, from: string[], bytes: number, targets: string[]): UpdatePack => ({ id, from, tag: 't', delta: `generated/update-${id}.delta.json`, parts: [{ name: `${id}.001`, size: bytes, sha256: 'd'.repeat(64) }], targets });
const FROM_V2 = pack('from-2', ['2'], 100, ['hdd/USRDIR/EBOOT.BIN', 'save/X-ROSTER/USR-DATA']), FROM_V1 = pack('from-1', ['1'], 300, ['hdd/USRDIR/EBOOT.BIN', 'disc/PS3_GAME/USRDIR/qkl_boot.ast', 'save/X-ROSTER/USR-DATA']);
/** an install as [name, size, version tag] rows */
function facts(rows: [string, number, string][], installed = true): InstallFacts & { hashed: string[] } {
  const by = new Map(rows.map((r) => [r[0], r])), hashed: string[] = [];
  return { installed, hashed, sizeOf: (n) => by.get(n)?.[1] ?? null, shaOf: (n) => { hashed.push(n); const r = by.get(n); return r ? sha(Buffer.from(`${n}:${r[2]}`)) : null; } };
}
const v = (eboot: string, boot: string, bootSize = 900): [string, number, string][] => [['hdd/USRDIR/EBOOT.BIN', 500, eboot], ['disc/PS3_GAME/USRDIR/qkl_boot.ast', bootSize, boot], ['hdd/USRDIR/DLC/uni.ast', 70, 'v1']];

test('fresh install, update or repair is decided by the installed files, not by a version number', () => {
  const packs = [FROM_V1, FROM_V2];
  // nothing installed: nothing to update (the wizard then offers a fresh install)
  assert.equal(chooseUpdate(V3, packs, facts([], false)).kind, 'none');
  // version 2 installed: the small pack fits (the menu archive is already version 3's), and it is the smaller download
  const c2 = chooseUpdate(V3, packs, facts(v('v2', 'v2')));
  assert.equal(c2.kind, 'pack'); assert.equal(c2.kind === 'pack' && c2.pack.id, 'from-2');
  // version 1 installed, and its menu archive has the SAME SIZE as the new one: only its content tells. The small
  // pack must not be picked (it would leave the old archive in place); the pack that writes the archive is
  const c1 = chooseUpdate(V3, packs, facts(v('v1', 'v1')));
  assert.equal(c1.kind === 'pack' && c1.pack.id, 'from-1');
  // version 1 with another size of that file: the same answer, without hashing it
  const f1 = facts(v('v1', 'v1', 880)); assert.equal((chooseUpdate(V3, packs, f1) as { pack: UpdatePack }).pack.id, 'from-1');
  // already version 3: nothing to do
  assert.equal(chooseUpdate(V3, packs, facts(v('v3', 'v2'))).kind, 'current');
  // only the few files some update writes are ever hashed, never the rest of the install
  const f = facts(v('v2', 'v2')); chooseUpdate(V3, packs, f);
  assert.deepEqual([...new Set(f.hashed)].sort(), ['disc/PS3_GAME/USRDIR/qkl_boot.ast', 'hdd/USRDIR/EBOOT.BIN']);
  // a file no update writes is missing, or has another size (too old, or damaged): no small update, a repair
  const gone = chooseUpdate(V3, packs, facts(v('v2', 'v2').slice(0, 2)));
  assert.equal(gone.kind, 'repair'); assert.match(gone.why, /1 of its files .* uni\.ast/);
  assert.equal(chooseUpdate(V3, packs, facts([...v('v2', 'v2').slice(0, 2), ['hdd/USRDIR/DLC/uni.ast', 69, 'v0']])).kind, 'repair');
  // version 1 and only the small pack offered (too old for it): a repair, not a wrong update
  assert.equal(chooseUpdate(V3, [FROM_V2], facts(v('v1', 'v1', 880))).kind, 'repair');
  // (an old file of the very same size that no offered pack writes is not seen here; the install's first step checks
  // every file by sha256 and refuses before anything is written: single-file.test.ts)
  // an installer with no update packs: installed and not current = repair; current stays current
  assert.match(chooseUpdate(V3, [], facts(v('v2', 'v2', 880))).why, /no small update/);
  assert.equal(chooseUpdate(V3, [], facts(v('v3', 'v2'))).kind, 'current');
  // the roster save is the player's: missing or edited, it changes nothing
  assert.equal(chooseUpdate(V3, packs, facts([...v('v3', 'v2'), ['save/X-ROSTER/USR-DATA', 41, 'edited']])).kind, 'current');
});
