// The one-file installer gets its own data: the data files (<dataName>.001 ...) and the small update packs are
// assets of the mod's own GitHub releases, and the exe carries a list of them (generated/download.json, written by
// build.mjs): name, size and sha256 of every file, and which release tag each one is in.
//   - Only github.com is asked, and only the release-asset hosts GitHub redirects to are followed (HOSTS below);
//     https only. A redirect to anything else is refused.
//   - Nothing about the user or the PC is sent: a fixed User-Agent, the Range header when a download continues, no
//     cookies, no query strings of our own.
//   - Nothing that is downloaded is ever run. The files are data for the install steps (engine.ts), and are used only
//     after their size and sha256 match the list in the exe.
//   - A download that stops is kept as <name>.part and continues from there (HTTP Range); a file that is complete is
//     renamed to <name>. Files that are already there (put next to the exe by hand) are checked the same way and not
//     downloaded again.
// Node's own http/https only.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import sea from 'node:sea';
import { createHash, type Hash } from 'node:crypto';

export interface PartFile { name: string; size: number; sha256: string }
/** A small update: from = the versions it was made for (words for the user; what decides is the files, see
 *  chooseUpdate); delta = the asset with its ranges; targets = the files it writes. */
export interface UpdatePack { id: string; from: string[]; tag: string; delta: string; parts: PartFile[]; targets: string[] }
export interface Manifest {
  format: 1;
  /** owner/name of the mod's public GitHub repo */
  repo: string;
  version: string;
  /** the full data files, and the release tag they are in (a "data" release, apart from the one with the exe) */
  data: { tag: string; parts: PartFile[] };
  updates: UpdatePack[];
}

const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/, TAG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/, NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const MAX_ASSET = 2 ** 31; // GitHub's limit for one release asset
function checkPart(p: unknown, where: string): PartFile {
  const q = p as Partial<PartFile> | null;
  if (!q || typeof q.name !== 'string' || !NAME.test(q.name) || /\.part$/i.test(q.name) || q.name.includes('..')) throw new Error(`download list: ${where}: not a plain file name`);
  if (!Number.isSafeInteger(q.size) || q.size! <= 0 || q.size! >= MAX_ASSET) throw new Error(`download list: ${q.name}: size ${String(q.size)}`);
  if (typeof q.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(q.sha256)) throw new Error(`download list: ${q.name}: no sha256`);
  return { name: q.name, size: q.size!, sha256: q.sha256 };
}
/** The list as the installer accepts it: anything unexpected stops here, before a URL is made from it. */
export function checkManifest(v: unknown): Manifest {
  const m = v as Partial<Manifest> | null;
  if (!m || m.format !== 1) throw new Error('download list: unknown format');
  if (typeof m.repo !== 'string' || !REPO.test(m.repo) || m.repo.includes('..')) throw new Error('download list: repo must be owner/name');
  if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version)) throw new Error('download list: version');
  if (!m.data || typeof m.data.tag !== 'string' || !TAG.test(m.data.tag) || !Array.isArray(m.data.parts) || !m.data.parts.length) throw new Error('download list: data');
  const names = new Set<string>(), once = (p: PartFile) => { const k = p.name.toLowerCase(); if (names.has(k)) throw new Error(`download list: ${p.name} is listed twice`); names.add(k); return p; };
  const data = { tag: m.data.tag, parts: m.data.parts.map((p, i) => once(checkPart(p, `data file ${i + 1}`))) };
  const ids = new Set<string>();
  const updates = (Array.isArray(m.updates) ? m.updates : []).map((u: Partial<UpdatePack>, i): UpdatePack => {
    if (!u || typeof u.id !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,40}$/.test(u.id) || ids.has(u.id)) throw new Error(`download list: update ${i + 1}: id`);
    ids.add(u.id);
    if (typeof u.tag !== 'string' || !TAG.test(u.tag)) throw new Error(`download list: update ${u.id}: tag`);
    if (typeof u.delta !== 'string' || !/^generated\/update-[a-z0-9.-]+\.delta\.json$/.test(u.delta)) throw new Error(`download list: update ${u.id}: delta`);
    if (!Array.isArray(u.parts) || !u.parts.length || !Array.isArray(u.targets) || !u.targets.length || !u.targets.every((t) => typeof t === 'string')) throw new Error(`download list: update ${u.id}: parts and targets`);
    return { id: u.id, from: (Array.isArray(u.from) ? u.from : []).map(String), tag: u.tag, delta: u.delta, parts: u.parts.map((p, k) => once(checkPart(p, `update ${u.id} file ${k + 1}`))), targets: [...u.targets] };
  });
  return { format: 1, repo: m.repo, version: m.version, data, updates };
}

// ---- where the files are -------------------------------------------------------------------------------------------
/** The only hosts the installer talks to: github.com, and where GitHub sends a release-asset download. */
export const HOSTS: readonly string[] = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];
const GITHUB = 'https://github.com';
declare const BUILD_TEST_SOURCE: boolean | undefined;
const inExe = (): boolean => { try { return sea.isSea(); } catch { return false; } };
/** A test run's own server on this PC in place of GitHub: INSTALLER_TEST_SOURCE=http://127.0.0.1:<port>. Read only
 *  when the code runs from the repo (the tests), or in an exe built with build.mjs --test-source, which is named
 *  ...-TEST.exe and is never put in a release folder. A release build sets BUILD_TEST_SOURCE to false: the variable
 *  is not even looked at. */
/** True from source and in a --test-source build, never in a release build: what tests may switch. */
export const testBuild = (): boolean => (typeof BUILD_TEST_SOURCE === 'boolean' ? BUILD_TEST_SOURCE : !inExe());
export function testSource(env: NodeJS.ProcessEnv = process.env): string | null {
  const allowed = testBuild();
  const v = allowed ? (env.INSTALLER_TEST_SOURCE ?? '').trim().replace(/\/+$/, '') : '';
  if (!v) return null;
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(v)) throw new Error('INSTALLER_TEST_SOURCE must be http://127.0.0.1:<port>');
  return v;
}
export function urlOf(m: Pick<Manifest, 'repo'>, tag: string, name: string, source: string | null = null): string {
  if (!REPO.test(m.repo) || !TAG.test(tag) || !NAME.test(name)) throw new Error(`not a release file: ${m.repo} ${tag} ${name}`);
  return `${source ?? GITHUB}/${m.repo}/releases/download/${tag}/${name}`;
}
/** May this URL be asked? https on one of HOSTS; or the test run's own server. */
export function allowedUrl(url: string, source: string | null = null): URL {
  let u: URL; try { u = new URL(url); } catch { throw new DownloadError(`not a web address: ${url.slice(0, 80)}`, true); }
  if (source && u.origin === source) return u;
  if (u.protocol !== 'https:' || !HOSTS.includes(u.hostname) || (u.port !== '' && u.port !== '443') || u.username || u.password) throw new DownloadError(`refused: the download was sent to ${u.protocol}//${u.host}, which is not GitHub`, true);
  return u;
}

// ---- what is on disk -----------------------------------------------------------------------------------------------
export type PartState = { state: 'there' | 'partial' | 'missing'; have: number };
/** By size only (the sha256 is checked before a file is used): there = <name> with the right size; partial =
 *  <name>.part, to be continued. */
export function partState(dir: string, p: PartFile): PartState {
  const size = (f: string) => { try { const s = fs.statSync(f); return s.isFile() ? s.size : -1; } catch { return -1; } };
  if (size(path.join(dir, p.name)) === p.size) return { state: 'there', have: p.size };
  const part = size(path.join(dir, `${p.name}.part`));
  return part > 0 && part <= p.size ? { state: 'partial', have: part } : { state: 'missing', have: 0 };
}
/** What a run would download into dir: the files that are not in any of the folders, less what is there of them. */
export function planDownload(parts: PartFile[], dirs: string[]): { dir: string; files: PartFile[]; bytes: number; total: number } {
  const dir = dirs[0] ?? '.', files = parts.filter((p) => !dirs.some((d) => partState(d, p).state === 'there'));
  return { dir, files, bytes: files.reduce((a, p) => a + p.size - partState(dir, p).have, 0), total: files.reduce((a, p) => a + p.size, 0) };
}
// files whose sha256 this run has checked (path, size, time of last change): the install's own check does not read
// them a second time
const verified = new Set<string>();
const keyOf = (f: string) => { const s = fs.statSync(f); return `${path.resolve(f).toLowerCase()}|${s.size}|${s.mtimeMs}`; };
export const isVerified = (f: string): boolean => { try { return verified.has(keyOf(f)); } catch { return false; } };

// ---- downloading ---------------------------------------------------------------------------------------------------
/** fatal: trying again will not help (the file is not there, a refused address, the wrong file). */
export class DownloadError extends Error { fatal: boolean; constructor(msg: string, fatal = false) { super(msg); this.fatal = fatal; } }
class Restart extends Error {}
export interface FetchOpts {
  dir: string;
  say(line: string): void;
  signal?: AbortSignal;
  /** the test run's server (testSource()) */
  source?: string | null;
  /** tries per file without any new byte arriving, before giving up (default 8) */
  retries?: number;
  /** wait before try n (ms); default 1 s doubling to 30 s */
  backoff?: (attempt: number) => number;
  /** no byte for this long = a lost connection (default 60 s) */
  idleMs?: number;
  /** progress lines at most this often (ms; default 1000) */
  everyMs?: number;
}
const mb = (n: number) => Math.round(n / 1048576).toLocaleString('en-US');
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  if (signal?.aborted) { rej(new DownloadError('stopped', true)); return; }
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); res(); }, ms), stop = () => { clearTimeout(t); rej(new DownloadError('stopped', true)); };
  signal?.addEventListener('abort', stop, { once: true });
});
const USER_AGENT = 'installer';
/** GET with the redirects followed by hand, each one checked (allowedUrl). Resolves with the response of the file. */
function open(url: string, range: number, o: { source: string | null; signal?: AbortSignal; idleMs: number }, hops = 0): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    let u: URL; try { u = allowedUrl(url, o.source); } catch (e) { reject(e); return; }
    const req = (u.protocol === 'http:' ? http : https).request(u, { method: 'GET', headers: { 'User-Agent': USER_AGENT, Accept: 'application/octet-stream', ...(range ? { Range: `bytes=${range}-` } : {}) }, signal: o.signal }, (res) => {
      const code = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(code)) {
        res.resume();
        const to = res.headers.location;
        if (!to) { reject(new DownloadError(`a redirect without an address (${code})`)); return; }
        if (hops >= 5) { reject(new DownloadError('too many redirects', true)); return; }
        let next: string; try { next = new URL(to, u).href; } catch { reject(new DownloadError('a redirect to something that is not an address', true)); return; }
        open(next, range, o, hops + 1).then(resolve, reject);
        return;
      }
      resolve(res);
    });
    req.setTimeout(o.idleMs, () => req.destroy(new DownloadError('no answer from the server')));
    req.on('error', (e) => reject(o.signal?.aborted ? new DownloadError('stopped', true) : e instanceof DownloadError ? e : new DownloadError(netWords(e))));
    req.end();
  });
}
const netWords = (e: Error & { code?: string }) => (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN' ? 'github.com could not be found (is this PC online?)' : e.code === 'ECONNRESET' || e.code === 'EPIPE' ? 'the connection was cut' : e.code === 'ETIMEDOUT' ? 'the connection timed out' : e.code === 'ECONNREFUSED' ? 'the connection was refused' : e.message === 'aborted' ? 'the download stalled or was cut' : e.code && /^(CERT_|UNABLE_TO_|SELF_SIGNED|DEPTH_ZERO|ERR_TLS)/.test(e.code) ? `the secure connection could not be checked (${e.code}); a program on this PC or network may be changing it` : e.message);
const hashFile = async (h: Hash, file: string, len: number) => { if (!len) return; for await (const c of fs.createReadStream(file, { start: 0, end: len - 1, highWaterMark: 4 << 20 })) h.update(c as Buffer); };

/** One file: continue <name>.part (or start it), check the whole file's sha256, rename it to <name>. */
async function fetchOne(url: string, p: PartFile, o: Required<Pick<FetchOpts, 'dir' | 'say' | 'retries' | 'backoff' | 'idleMs'>> & { signal?: AbortSignal; source: string | null }, onBytes: (n: number) => void, onReset: (lost: number) => void): Promise<void> {
  const final = path.join(o.dir, p.name), tmp = `${final}.part`;
  let stuck = 0, damaged = 0;
  for (;;) {
    if (o.signal?.aborted) throw new DownloadError('stopped', true);
    let have = 0; try { have = fs.statSync(tmp).size; } catch { /* not started */ }
    if (have > p.size) { fs.rmSync(tmp, { force: true }); onReset(have); have = 0; }
    const h = createHash('sha256'); await hashFile(h, tmp, have);
    let got = 0;
    try {
      if (have < p.size) {
        const res = await open(url, have, o);
        const code = res.statusCode ?? 0;
        if (code === 404 || code === 410) { res.resume(); throw new DownloadError(`${p.name} is not on GitHub (answer ${code}). This installer may be older than the current release: get the newest installer and run that.`, true); }
        if (code === 416 || (code === 200 && have > 0)) { res.destroy(); throw new Restart(); } // the server does not continue: from the start
        if (code !== 200 && code !== 206) { res.resume(); throw new DownloadError(code === 403 || code === 429 ? `GitHub is asking to slow down (answer ${code})` : `GitHub answered ${code}`); }
        if (code === 206) {
          const r = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(res.headers['content-range'] ?? ''));
          if (!r || Number(r[1]) !== have) { res.destroy(); throw new Restart(); }
          if (Number(r[3]) !== p.size) { res.destroy(); throw new DownloadError(`${p.name} on GitHub is ${r[3]} bytes, this installer expects ${p.size}: it is not the file this installer was built for. Get the newest installer.`, true); }
        } else if (res.headers['content-length'] !== undefined && Number(res.headers['content-length']) !== p.size) { res.destroy(); throw new DownloadError(`${p.name} on GitHub is ${res.headers['content-length']} bytes, this installer expects ${p.size}: it is not the file this installer was built for. Get the newest installer.`, true); }
        const fd = fs.openSync(tmp, have ? 'a' : 'w');
        try {
          for await (const chunk of res) {
            const c = chunk as Buffer;
            if (have + got + c.length > p.size) throw new DownloadError(`${p.name}: more bytes arrived than the file has`);
            for (let w = 0; w < c.length;) w += fs.writeSync(fd, c, w, c.length - w);
            h.update(c); got += c.length; onBytes(c.length);
          }
        } finally { fs.closeSync(fd); }
        if (have + got !== p.size) throw new DownloadError('the connection ended early');
      }
      if (h.digest('hex') === p.sha256) { fs.rmSync(final, { force: true }); fs.renameSync(tmp, final); verified.add(keyOf(final)); return; }
      fs.rmSync(tmp, { force: true }); onReset(p.size);
      if (++damaged >= 2) throw new DownloadError(`${p.name} arrived damaged twice (its checksum is wrong). Try again later; if it keeps happening, a program on this PC or network is changing the download.`, true);
      o.say(`  ${p.name} arrived damaged (its checksum is wrong): downloading it again`);
    } catch (e) {
      if (e instanceof Restart) { let was = 0; try { was = fs.statSync(tmp).size; } catch { /* none */ } fs.rmSync(tmp, { force: true }); onReset(was); if (++stuck > o.retries) throw new DownloadError(`${p.name}: the server does not continue the download`, true); continue; }
      const err = o.signal?.aborted ? new DownloadError('stopped', true) : e instanceof DownloadError ? e : (e as NodeJS.ErrnoException).code === 'ENOSPC' ? new DownloadError(`the disk with ${o.dir} is full`, true) : (e as NodeJS.ErrnoException).code && /^(EACCES|EPERM|EROFS)$/.test((e as NodeJS.ErrnoException).code!) ? new DownloadError(`cannot write to ${o.dir} (${(e as NodeJS.ErrnoException).code}). Choose another folder for the downloaded files.`, true) : new DownloadError(netWords(e as Error));
      if (err.fatal) throw err;
      stuck = got > 0 ? 1 : stuck + 1; // a try that brought bytes is not a failed try
      if (stuck > o.retries) throw new DownloadError(`${err.message}. Gave up after ${o.retries} tries; what was downloaded is kept, and running the installer again continues from there.`, true);
      const wait = o.backoff(stuck);
      o.say(`  ${err.message}; trying again in ${Math.max(1, Math.round(wait / 1000))} s (try ${stuck} of ${o.retries})`);
      await sleep(wait, o.signal);
    }
  }
}

/** Makes every file of `parts` be in dir, complete and checked. Files already there with the right size are hashed;
 *  one that is not the right file (an older version's, same name) is renamed aside and downloaded. Lines:
 *    [verify] file i/n <name>: <done> / <all> MB
 *    [download] file i/n <name>: <done> / <all> MB, <speed> MB/s, <time> left
 *  Returns what was downloaded. Throws DownloadError; what arrived so far stays in dir. */
export async function fetchParts(m: Pick<Manifest, 'repo'>, tag: string, parts: PartFile[], opts: FetchOpts): Promise<{ downloaded: PartFile[]; bytes: number }> {
  const o = { dir: opts.dir, say: opts.say, signal: opts.signal, source: opts.source ?? null, retries: opts.retries ?? 8, backoff: opts.backoff ?? ((n: number) => Math.min(30000, 1000 * 2 ** (n - 1))), idleMs: opts.idleMs ?? 60000 };
  try { fs.mkdirSync(o.dir, { recursive: true }); fs.accessSync(o.dir, fs.constants.W_OK); } catch { throw new DownloadError(`cannot write to ${o.dir}. Choose another folder for the downloaded files.`, true); }
  // 1. what is there already, by sha256
  const there = parts.filter((p) => partState(o.dir, p).state === 'there'), todo: PartFile[] = [];
  const all = there.reduce((a, p) => a + p.size, 0); let seen = 0, last = 0;
  for (const [i, p] of there.entries()) {
    const f = path.join(o.dir, p.name);
    if (isVerified(f)) { seen += p.size; continue; }
    const h = createHash('sha256');
    for await (const c of fs.createReadStream(f, { highWaterMark: 4 << 20, signal: o.signal })) { h.update(c as Buffer); seen += (c as Buffer).length; if (Date.now() - last >= (opts.everyMs ?? 1000)) { last = Date.now(); o.say(`  [verify] file ${i + 1}/${there.length} ${p.name}: ${mb(seen)} / ${mb(all)} MB`); } }
    if (h.digest('hex') === p.sha256) { verified.add(keyOf(f)); continue; }
    const aside = `${f}.not-this-version`; fs.rmSync(aside, { force: true }); fs.renameSync(f, aside);
    o.say(`  ${p.name} in ${o.dir} is not this version's file (its checksum is different): renamed to ${path.basename(aside)}, which you can delete; the right one is downloaded`);
  }
  for (const p of parts) if (partState(o.dir, p).state !== 'there') todo.push(p);
  if (!todo.length) return { downloaded: [], bytes: 0 };
  // 2. the rest, one after the other
  const total = todo.reduce((a, p) => a + p.size, 0); let done = todo.reduce((a, p) => a + partState(o.dir, p).have, 0);
  const marks: [number, number][] = [[Date.now(), done]]; let shown = 0, at = 0;
  const line = (force = false) => {
    const now = Date.now(); if (!force && now - shown < (opts.everyMs ?? 1000)) return; shown = now;
    marks.push([now, done]); while (marks.length > 2 && now - marks[0]![0] > 15000) marks.shift();
    const [t0, b0] = marks[0]!, bps = now > t0 ? ((done - b0) * 1000) / (now - t0) : 0, left = bps > 0 ? (total - done) / bps : 0;
    const eta = !bps || done >= total ? '' : left < 90 ? `, ${Math.max(1, Math.round(left))} s left` : left < 5400 ? `, ${Math.round(left / 60)} min left` : `, ${(left / 3600).toFixed(1)} h left`;
    o.say(`  [download] file ${at + 1}/${todo.length} ${todo[at]!.name}: ${mb(done)} / ${mb(total)} MB${bps > 0 ? `, ${(bps / 1048576).toFixed(1)} MB/s` : ''}${eta}`);
  };
  const started = done;
  for (at = 0; at < todo.length; at++) {
    const p = todo[at]!; line(true);
    await fetchOne(urlOf(m, tag, p.name, o.source), p, o, (n) => { done += n; line(); }, (lost) => { done = Math.max(0, done - lost); marks.length = 0; marks.push([Date.now(), done]); });
  }
  at = todo.length - 1; line(true);
  return { downloaded: todo, bytes: Math.max(0, total - started) };
}

// ---- which small update fits an install ----------------------------------------------------------------------------
export interface InstallFacts {
  /** is the mod installed in this RPCS3 at all */
  installed: boolean;
  /** size of an installed file by its name in the delta ("disc/...", "hdd/..."); null when it is not there */
  sizeOf(name: string): number | null;
  /** sha256 of an installed file (asked only for the few files an update writes) */
  shaOf(name: string): string | null;
}
export type UpdateChoice =
  | { kind: 'none'; why: string }      // not installed: nothing to update
  | { kind: 'current'; why: string }   // every file is this version's already
  | { kind: 'pack'; pack: UpdatePack; why: string }
  | { kind: 'repair'; why: string };   // installed, but no small update leads from these files to this version
/** Saves are the player's own (a roster that was edited and saved again): they do not say which version is installed. */
const own = (name: string) => !name.startsWith('save/');
/** Which update, if any, brings this install to the version of `full` (this exe's file list). What decides is the
 *  files, not a version number: a pack fits when every file it does NOT write is already this version's. That is
 *  checked by size for all of them here, and by sha256 for the files some other pack writes (the only files that
 *  differ between the versions this exe knows); the install's first step then checks every file by sha256. Of the
 *  packs that fit, the smallest download wins. */
export function chooseUpdate(full: { name: string; size: number; sha256: string }[], packs: UpdatePack[], facts: InstallFacts): UpdateChoice {
  if (!facts.installed) return { kind: 'none', why: 'it is not installed in this RPCS3' };
  const files = full.filter((t) => own(t.name)), by = new Map(files.map((t) => [t.name, t]));
  const stale = files.filter((t) => facts.sizeOf(t.name) !== t.size);
  const memo = new Map<string, boolean>();
  const isCurrent = (name: string) => { let v = memo.get(name); if (v === undefined) { const t = by.get(name); v = !!t && facts.sizeOf(name) === t.size && facts.shaOf(name) === t.sha256; memo.set(name, v); } return v; };
  const sensitive = [...new Set(packs.flatMap((p) => p.targets))].filter((n) => own(n) && by.has(n));
  if (!stale.length && sensitive.every(isCurrent)) return { kind: 'current', why: 'every file is this version\'s already' };
  const fits = packs.filter((p) => { const writes = new Set(p.targets); return stale.every((t) => writes.has(t.name)) && sensitive.every((n) => writes.has(n) || isCurrent(n)); });
  if (!fits.length) {
    const n = stale.length || sensitive.filter((x) => !isCurrent(x)).length;
    return { kind: 'repair', why: !packs.length ? 'this installer has no small update' : `${n} of its files are missing or are from a version there is no small update for (for example ${path.posix.basename((stale[0]?.name ?? sensitive.find((x) => !isCurrent(x))) ?? '')})` };
  }
  const size = (p: UpdatePack) => p.parts.reduce((a, x) => a + x.size, 0), pack = fits.reduce((a, b) => (size(b) < size(a) ? b : a));
  return { kind: 'pack', pack, why: `${pack.targets.length} files change` };
}
