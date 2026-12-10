// The install steps of a division built on the 14Forever engine (division.json "install"; Division II: 160 teams).
// Such a build is not made by changing a copy step by step: the working game copy is the reference, and the installer
// writes every file of it from a delta (delta.ts, made by tools/engine/build-pack.mjs):
//   - ranges of files the user already has, and only of the parts no mod changes: whole disc files (speech banks,
//     licence, trophy file ...) and the original entries of the game archives, found by their ids in the user's own
//     archives whatever mod is installed (the stock set: tools/engine/stock-set.ts);
//   - everything else, the engine's files included, in the data files shipped next to the exe (<dataName>.001 ...).
// The user's NCAA Football 14 is only read. Each file is written as <name>.part, checked against its sha256, and then
// renamed, so a stopped install continues where it was.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sea from 'node:sea';
import { SOURCE, TARGET } from './constants.ts';
import { ENGINE, ID } from './division.ts';
import { createHash } from 'node:crypto';
import { archiveToc } from './bgfa.ts';
import { applyTarget, basesUsed, entriesReader, entriesUsed, fileReader, partsReader, sha256Of, type Delta, type EntriesReader, type Reader } from './delta.ts';
import { asset } from './payload.ts';
import { checkManifest, chooseUpdate, isVerified, testBuild, type Manifest, type UpdateChoice, type UpdatePack } from './download.ts';
import { desktopDir } from './system.ts';
import { StepRefused } from './payload-steps.ts';
import { homeUser } from './rpcs3.ts';
import { packable } from '../../tools/engine/pack-guard.mjs';
import type { Ctx, Step } from './steps.ts';

const mb = (n: number) => Math.round(n / 1048576).toLocaleString('en-US');
let delta: Delta | null | undefined;
export function loadDelta(): Delta | null {
  if (delta === undefined) {
    // in the exe: an asset. From the repo: the release folder (ENGINE_DATA_DIR), where build-pack.mjs writes it.
    let b = asset('generated/engine.delta.json');
    for (const dir of (process.env.ENGINE_DATA_DIR ?? '').split(';')) { if (b || !dir) continue; try { b = fs.readFileSync(path.join(dir, 'engine.delta.json')); } catch { /* not here */ } }
    delta = b ? JSON.parse(b.toString('utf8')) as Delta : null;
    // PS3_UPDATE (Sony's system update from the disc) is never written, checked or removed, whatever a delta says
    // (tools/engine/pack-guard.mjs; build.mjs does not put such a delta in an exe)
    if (delta) delta.targets = packable(delta.targets);
    // test runs with little disk space: ENGINE_ONLY=<regex> installs only the files whose names match
    if (delta && process.env.ENGINE_ONLY) { const rx = new RegExp(process.env.ENGINE_ONLY); delta.targets = delta.targets.filter((t) => rx.test(t.name)); }
  }
  return delta;
}
const exeDir = () => { try { return sea.isSea() ? path.dirname(process.execPath) : null; } catch { return null; } };
let home: string | null | undefined;
/** Where the one-file installer downloads to when no folder is named: "<title> download" on the Desktop, so that the
 *  files are easy to find and are not loose on it; the exe's folder when the Desktop is not there or cannot be written.
 *  From the repo (tests) there is no such folder unless INSTALLER_TEST_DESKTOP names a stand-in for the Desktop, which
 *  a release build does not read. */
export function downloadHome(): string | null {
  if (home !== undefined) return home;
  const stand = testBuild() ? (process.env.INSTALLER_TEST_DESKTOP ?? '').trim() : '';
  if (!stand && !exeDir()) return (home = null);
  const desk = stand || desktopDir();
  if (desk) {
    const probe = path.join(desk, `.write-test-${process.pid}`);
    try { fs.writeFileSync(probe, ''); fs.rmSync(probe, { force: true }); return (home = path.join(desk, `${TARGET.title} download`)); } catch { /* next to the exe */ }
  }
  return (home = exeDir());
}
/** The data files: each one in --data <folder> (without it: the download folder, downloadHome), next to the exe, or
 *  (from the repo) in ENGINE_DATA_DIR; --data and ENGINE_DATA_DIR may name several folders, separated by ";". */
export function findData(d: Delta, data?: string): { files: string[]; missing: string[]; dir: string } {
  const named = (data ?? '').split(';').filter((x) => x);
  const dirs = [...named, (!named.length && loadManifest() ? downloadHome() : null) ?? '', exeDir() ?? '', ...(process.env.ENGINE_DATA_DIR ?? '').split(';')].filter((x) => x);
  const ok = (f: string, size: number) => fs.existsSync(f) && fs.statSync(f).size === size;
  const files = d.literals.parts.map((p) => path.join(dirs.find((x) => ok(path.join(x, p.name), p.size)) ?? dirs[0] ?? '.', p.name));
  return { files, dir: dirs[0] ?? '.', missing: d.literals.parts.filter((p, i) => !ok(files[i]!, p.size)).map((p) => p.name) };
}
/** Where a base file is in the user's game: disc:<path in the game folder>, hdd:<path in the game data folder>,
 *  stock:<archive> = the game archive whose original entries are read. */
const installed = (ctx: Pick<Ctx, 'src'>, name: string): string => {
  const [kind, rel] = [name.slice(0, name.indexOf(':')), name.slice(name.indexOf(':') + 1)];
  if (kind === 'disc') return path.join(ctx.src.disc, rel);
  if (kind === 'hdd') { const kept = path.join(backupBase(), 'original', 'hdd', rel); return ENGINE?.inPlace && fs.existsSync(kept) ? kept : path.join(ctx.src.hdd, rel); }
  return path.join(ctx.src.disc, 'PS3_GAME', 'USRDIR', rel);
};
interface Base { name: string; file: string; reader: Reader | EntriesReader | null; used: Set<number> | null; problem?: string }
/** Opens every base the delta reads. Sizes and archive tables only, nothing is hashed: a problem here is a file or an
 *  archive entry that is missing or has the wrong size. */
function openBases(d: Delta, ctx: Pick<Ctx, 'src'>): Base[] {
  const used = basesUsed(d.targets);
  return d.bases.map((b, i): Base => {
    const file = installed(ctx, b.name);
    if (!used.has(i)) return { name: b.name, file, reader: null, used: null };
    if (!fs.existsSync(file)) return { name: b.name, file, reader: null, used: null, problem: `${file} is missing` };
    if (b.entries) {
      let toc; const fd = fs.openSync(file, 'r'); try { toc = archiveToc(fd); } catch { return { name: b.name, file, reader: null, used: null, problem: `${file} is not a game archive` }; } finally { fs.closeSync(fd); }
      const r = entriesReader(file, b.entries, toc.entries), u = entriesUsed(d.targets, i, r.start, r.size), gone = [...u].filter((k) => r.absent.has(k));
      return { name: b.name, file, reader: r, used: u, ...(gone.length ? { problem: `${path.basename(file)}: ${gone.length} of the ${u.size} original pieces that are needed are missing or changed` } : {}) };
    }
    const size = fs.statSync(file).size; if (size !== b.size) return { name: b.name, file, reader: null, used: null, problem: `${file} is not the original (${size} bytes, ${b.size} expected)` };
    return { name: b.name, file, reader: fileReader(file), used: null };
  });
}
const REPAIR_HOW = 'Start the installer again, answer "No, this is a fresh install" and choose Repair: that writes every file again that is missing or from another version.';
const NEEDS = () => `${TARGET.title} is built from the parts of ${SOURCE.title} that no mod changes, and these are not as they came with the game`;
/** For the plan, before anything is read in full: are the needed parts of the game there? */
export function quickCheck(ctx: Pick<Ctx, 'src'>): { ok: boolean; text: string } {
  const d = loadDelta(); if (!d) return { ok: false, text: 'this build has no install data' };
  const bases = openBases(d, ctx), bad = bases.filter((b) => b.problem); for (const b of bases) b.reader?.close();
  const mod = bad.filter((b) => b.name.startsWith('hdd:'));
  if (mod.length && ENGINE?.requires) return { ok: false, text: `${TARGET.title} needs ${ENGINE.requires} installed in this RPCS3 first: ${mod.length} of its files are missing or changed (for example ${path.basename(mod[0]!.file)}).` };
  if (bad.length) return { ok: false, text: `${NEEDS()}: ${bad.slice(0, 3).map((b) => b.problem).join('; ')}${bad.length > 3 ? `; and ${bad.length - 3} more` : ''}. Reinstall ${SOURCE.title} (the disc game and update 1.02) in RPCS3, with or without mods, and try again.` };
  return { ok: true, text: `the original parts ${TARGET.title} is built from are there` };
}

interface State { d: Delta; bases: Base[]; readers: (Reader | null)[]; lit: Reader; checked: boolean }
let state: State | null = null;
function open(ctx: Ctx): State {
  if (state) return state;
  const d = loadDelta(); if (!d) throw new StepRefused('this build has no install data (generated/engine.delta.json)');
  if (d.update) { // a small update writes only the changed files: the rest of that version must be there
    const gone = d.update.needs.filter(([n, size]) => { if (folded && n.startsWith('save/')) return false; try { const f = destOf(ctx, n); return !fs.existsSync(f) || fs.statSync(f).size !== size; } catch { return true; } });
    if (gone.length) throw new StepRefused(`this is the small update for ${TARGET.title} ${d.update.from}, and ${TARGET.title} ${d.update.from} is not installed here (${gone.length} of its ${d.update.needs.length} other files are missing or are another version's, for example ${path.basename(gone[0]![0])}). ${folded ? REPAIR_HOW : 'Use the full installer with its data files instead.'}`);
  }
  const data = findData(d, ctx.data);
  if (data.missing.length) throw new StepRefused(`the data files are missing or incomplete: ${data.missing.join(', ')}. Put them in the same folder as the installer (${data.dir}).`);
  // in place: a file of the user's game data that the build reads AND replaces is copied to the backups first and read
  // from there (a file that is open cannot be replaced, and a second run still needs the original)
  if (ENGINE?.inPlace && !ctx.dry) {
    const tsha = new Map(d.targets.map((t) => [t.name, t.sha256])), used = basesUsed(d.targets);
    d.bases.forEach((b, i) => { if (!used.has(i) || !b.name.startsWith('hdd:')) return; const rel = b.name.slice(4), t = tsha.get(`hdd/${rel}`); if (t !== undefined && t !== b.sha256 && fs.existsSync(path.join(ctx.src.hdd, rel))) keepOriginal(ctx, path.join(ctx.destHdd, rel)); });
  }
  const bases = openBases(d, ctx), bad = bases.filter((b) => b.problem);
  if (bad.length) { for (const b of bases) b.reader?.close(); throw new StepRefused(`${NEEDS()}:\n${bad.map((b) => `    ${b.problem}`).join('\n')}\n  Reinstall ${SOURCE.title} (the disc game and update 1.02) in RPCS3, with or without mods, and run the installer again.`); }
  state = { d, bases, readers: bases.map((b) => b.reader), lit: partsReader(data.files, d.literals.partSize, d.literals.size), checked: false };
  return state;
}
/** Full check: the data files, and every part of the game the install reads, by sha256. */
function check(ctx: Ctx, s: State) {
  if (s.checked) return;
  const d = s.d, files = findData(d, ctx.data).files;
  const entryBytes = (b: Base, i: number) => [...b.used!].reduce((a, k) => a + d.bases[i]!.entries![k]![1], 0);
  // the single exe's small update: every file it does not write must be this version's already (by sha256; saves are the player's)
  const writes = new Set(d.targets.map((t) => t.name)), rest = folded && full ? full.targets.filter((t) => !writes.has(t.name) && !t.name.startsWith('save/')) : [];
  const total = s.bases.reduce((a, b, i) => a + (!b.reader ? 0 : b.used ? entryBytes(b, i) : d.bases[i]!.size), 0) + d.literals.size + rest.reduce((a, t) => a + t.size, 0);
  let done = 0, last = -1; const tick = (n: number) => { done += n; const pct = Math.floor((done / total) * 50); if (pct !== last) { last = pct; ctx.say(`  ${mb(done)} / ${mb(total)} MB`); } };
  d.literals.parts.forEach((p, i) => { if (isVerified(files[i]!)) { tick(p.size); return; } const r = fileReader(files[i]!); try { let prev = 0; if (sha256Of(r, (q) => { tick(q - prev); prev = q; }) !== p.sha256) throw new StepRefused(loadManifest() ? `${files[i]} is damaged or is another version's file (its checksum is wrong). Delete it and run the installer again: the right one is downloaded.` : `${p.name} is damaged (its checksum is wrong). Download it again.`); } finally { r.close(); } });
  if (rest.length) {
    const other: string[] = [];
    for (const t of rest) { let f: string; try { f = destOf(ctx, t.name); } catch { other.push(t.name); continue; } if (!fs.existsSync(f) || fs.statSync(f).size !== t.size) { other.push(t.name); tick(t.size); continue; } const r = fileReader(f); try { let prev = 0; if (sameProgram(t.name, sha256Of(r, (q) => { tick(q - prev); prev = q; })) !== t.sha256) other.push(t.name); } finally { r.close(); } }
    if (other.length) throw new StepRefused(`this ${TARGET.title} cannot be brought up to date with the small update: ${other.length} of its other files are missing, changed or from another version (for example ${path.basename(other[0]!)}). Nothing was changed. ${REPAIR_HOW}`);
  }
  const bad: string[] = [], buf = Buffer.alloc(8 << 20);
  s.bases.forEach((b, i) => {
    if (!b.reader) return;
    if (!b.used) { let prev = 0; if (sha256Of(b.reader, (q) => { tick(q - prev); prev = q; }) !== d.bases[i]!.sha256) bad.push(`${b.file} was changed`); return; }
    const r = b.reader as EntriesReader, es = d.bases[i]!.entries!; let n = 0;
    for (const k of [...b.used].sort((x, y) => x - y)) { const h = createHash('sha256'), size = es[k]![1]; for (let p = 0; p < size;) { const m = Math.min(buf.length, size - p); h.update(r.read(r.start[k]! + p, m, buf)); p += m; tick(m); } if (h.digest('hex') !== es[k]![2]) n++; }
    if (n) bad.push(`${path.basename(b.file)}: ${n} of the ${b.used.size} original pieces that are needed were changed`);
  });
  if (bad.length) throw new StepRefused(`${NEEDS()}:\n${bad.map((x) => `    ${x}`).join('\n')}\n  Reinstall ${SOURCE.title} (the disc game and update 1.02) in RPCS3, with or without mods, and run the installer again.`);
  s.checked = true;
}
function destOf(ctx: Ctx, name: string): string {
  const rel = name.slice(name.indexOf('/') + 1);
  if (name.startsWith('disc/')) return path.join(ctx.dest, rel);
  if (name.startsWith('hdd/')) return path.join(ctx.destHdd, rel);
  const u = homeUser(ctx.src.rpcs3, ctx.src.hdd0, ctx.user); if ('error' in u) throw new StepRefused(u.error);
  return path.join(ctx.src.hdd0, 'home', u.id, 'savedata', rel);
}
/** The roster save(s) this pack installs become the most recently modified save(s) of the title. With no profile yet
 *  the game auto-loads the roster save that was modified LAST (seen 2026-12-08: an older roster of another build that
 *  was newer left the 138 build stuck at Press Start). Kept saves (keepExisting) are stamped too. */
export function saveFoldersOf(names: readonly string[]): string[] { return [...new Set(names.filter((n) => n.startsWith('save/')).map((n) => n.split('/')[1]!).filter(Boolean))]; }
export function stampNewest(dir: string, at = new Date()): number { let n = 0; for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isFile()) { fs.utimesSync(path.join(dir, e.name), at, at); n++; } fs.utimesSync(dir, at, at); return n; }
function makeRosterNewest(ctx: Ctx) {
  const folders = saveFoldersOf((loadDelta()?.targets ?? []).map((t) => t.name)); if (!folders.length) return;
  if (ctx.dry) { ctx.say(`  would mark ${folders.join(', ')} as the newest save (the game loads the newest roster save by itself)`); return; }
  for (const f of folders) { const dir = path.dirname(destOf(ctx, `save/${f}/x`)); if (fs.existsSync(dir)) stampNewest(dir); }
  ctx.say(`  ${folders.join(', ')} marked as the newest save: the game loads it by itself`);
}
function writeGroup(ctx: Ctx, prefix: string, opts: { keepExisting?: boolean } = {}) {
  const d = loadDelta(); if (!d) throw new StepRefused('this build has no install data (generated/engine.delta.json)');
  const targets = d.targets.filter((t) => t.name.startsWith(prefix)), bytes = targets.reduce((a, t) => a + t.size, 0);
  ctx.say(`  ${targets.length} files, ${mb(bytes)} MB`);
  if (!targets.length) return;
  ctx.say(`  to   ${prefix === 'disc/' ? ctx.dest : prefix === 'hdd/' ? ctx.destHdd : path.dirname(destOf(ctx, targets[0]!.name))}`);
  if (ctx.dry) { const there = targets.filter((t) => { const f = destOf(ctx, t.name); return fs.existsSync(f) && fs.statSync(f).size === t.size; }).length; ctx.say(`  would write ${targets.length - there} files (${there} are there with the right size)`); return; }
  const s = open(ctx); check(ctx, s);
  let done = 0, last = -1, written = 0, kept = 0, left = 0;
  const show = () => { const pct = Math.floor((done / Math.max(1, bytes)) * 100); if (pct !== last && bytes >= 64 << 20) { last = pct; ctx.say(`  ${mb(done)} / ${mb(bytes)} MB`); } };
  for (const t of targets) {
    const f = destOf(ctx, t.name), before = done;
    if (fs.existsSync(f)) {
      const same = fs.statSync(f).size === t.size && (() => { const r = fileReader(f); try { return sha256Of(r, (p) => { done = before + p; show(); }) === t.sha256; } finally { r.close(); } })()
        // the game program in its online form (online.ts) is this file with one program header changed: not a changed file
        || (!!ENGINE?.online && t.name === `hdd/${ENGINE.online.file}` && fs.statSync(f).size === t.size && createHash('sha256').update(fs.readFileSync(f)).digest('hex') === ENGINE.online.online.sha256);
      if (same) { kept++; done = before + t.size; continue; }
      // a file this mod shipped before and the user never changed (its sha256 is listed in the target) is replaced like any other
      const shippedBefore = !!opts.keepExisting && !!(t as { replaces?: string[] }).replaces?.length && (() => { const r = fileReader(f); try { return (t as { replaces?: string[] }).replaces!.includes(sha256Of(r, () => {})); } finally { r.close(); } })();
      if (shippedBefore) ctx.say(`  replacing the earlier version of this file (not changed since it was installed): ${f}`);
      if (opts.keepExisting && !ctx.force && !shippedBefore) { left++; done = before + t.size; ctx.say(`  kept as it is (changed since it was installed; --force replaces it): ${f}`); continue; }
    }
    if (ENGINE?.inPlace && prefix === 'hdd/') keepOriginal(ctx, f);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    // test runs with little disk space: ENGINE_HASH_ONLY=<regex> makes these files without writing them (sha256 checked)
    if (process.env.ENGINE_HASH_ONLY && new RegExp(process.env.ENGINE_HASH_ONLY).test(t.name)) { const h = applyTarget(t, s.readers, s.lit, null, (n) => { done = before + n; show(); }); if (h !== t.sha256) throw new Error(`${t.name} came out wrong (hash only)`); ctx.say(`  made and checked, NOT written (test run): ${t.name}`); continue; }
    const part = `${f}.part`, sha = applyTarget(t, s.readers, s.lit, part, (n) => { done = before + n; show(); });
    if (sha !== t.sha256) { fs.rmSync(part, { force: true }); throw new Error(`${t.name} came out wrong (sha256 ${sha.slice(0, 12)}, expected ${t.sha256.slice(0, 12)})`); }
    fs.renameSync(part, f); written++; done = before + t.size;
  }
  ctx.say(`  ${written} written, ${kept} already there${left ? `, ${left} kept as they are` : ''}`);
  // files of an older install (the 126-team build used the same folders) are not removed, only named
  if (prefix === 'hdd/' && !ENGINE?.inPlace) {
    const dlc = path.join(ctx.destHdd, 'USRDIR', 'DLC'), want = new Set([...targets.map((t) => t.name), ...(loadDelta()?.update?.needs ?? []).map((n) => n[0]).filter((n) => n.startsWith(prefix))].map((n) => path.resolve(destOf(ctx, n)).toLowerCase())); // a small update: the files it needs are part of the version too
    const walk = (d: string): string[] => { try { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])); } catch { return []; } };
    const extra = walk(dlc).filter((f) => !want.has(path.resolve(f).toLowerCase()));
    if (extra.length) ctx.say(`  NOTE: ${extra.length} files in ${dlc} are not part of this version (left by an older install, for example ${path.relative(dlc, extra[0]!)}). If uniforms look wrong in the game, delete that folder and run the installer again.`);
  }
}

/** Bytes the install still has to write (for the disk-space check). */
export function engineBytes(ctx: Pick<Ctx, 'src' | 'dest' | 'destHdd' | 'user'>): number {
  const d = loadDelta(); if (!d) return 0;
  const hashOnly = process.env.ENGINE_HASH_ONLY ? new RegExp(process.env.ENGINE_HASH_ONLY) : null; // test runs: these are not written
  return d.targets.reduce((a, t) => { if (hashOnly?.test(t.name)) return a; let f: string; try { f = destOf(ctx as Ctx, t.name); } catch { return a + t.size; } return a + (fs.existsSync(f) && fs.statSync(f).size === t.size ? 0 : t.size); }, 0);
}
export function engineSteps(list: Step, settings: Step, more: Step[] = []): Step[] {
  const steps: Step[] = [
    {
      n: 0, title: 'Check your game files and the data files',
      run(ctx) { const s = open(ctx); if (ENGINE?.inPlace && !ctx.dry && !readInPlace()) saveInPlace(inPlaceOf(ctx)); if (ctx.dry) { ctx.say('  (a real install reads and checks every file here)'); return; } check(ctx, s); ctx.say('  all files are the right ones'); },
    },
    { n: 0, title: `Build the game folder (${TARGET.title}'s own archives)`, run: (ctx) => writeGroup(ctx, 'disc/') },
    { n: 0, title: `Game data: the program, uniforms and launcher art (${TARGET.serial})`, run: (ctx) => writeGroup(ctx, 'hdd/') },
    { n: 0, title: ENGINE?.inPlace ? 'Saves: your earlier saves moved aside, the new roster' : 'Roster save', run: (ctx) => { if (ENGINE?.inPlace) { const d = loadDelta(); moveSavesAside(ctx, new Set((d?.targets ?? []).filter((t) => t.name.startsWith('save/')).map((t) => t.name.split('/')[1]!))); } writeGroup(ctx, 'save/', { keepExisting: true }); makeRosterNewest(ctx); } },
    { ...list }, ...(ENGINE?.inPlace ? [] : [{ ...settings }]), ...more,
  ];
  // a small update with no roster save in it has no roster step
  rosterStep = steps[3]!;
  const upd = loadDelta(); if (upd?.update && !upd.targets.some((t) => t.name.startsWith('save/'))) steps.splice(3, 1);
  steps.forEach((s, i) => { s.n = i + 1; });
  return steps;
}
/** Closes the files a run opened. */
/** A small update (Delta.update): the version it updates from; null for a full installer. */
export const updateFrom = (): string | null => loadDelta()?.update?.from ?? null;

// ---- the one-file installer: the list of downloads, and a small update chosen at run time (download.ts) -------------
/** A packed file of the build, or (from the repo) the file of that name in ENGINE_DATA_DIR. */
function packed(key: string): Buffer | null {
  let b = asset(key);
  for (const dir of (process.env.ENGINE_DATA_DIR ?? '').split(';')) { if (b || !dir) continue; try { b = fs.readFileSync(path.join(dir, path.basename(key))); } catch { /* not here */ } }
  return b;
}
let manifest: Manifest | null | undefined;
/** The exe's download list (build.mjs writes it); null in a build without one (the data files go next to the exe) and
 *  in a separate small-update exe. */
export function loadManifest(): Manifest | null {
  if (manifest === undefined) { const b = loadDelta()?.update && !folded ? null : packed('generated/download.json'); manifest = b ? checkManifest(JSON.parse(b.toString('utf8'))) : null; }
  return manifest;
}
let full: Delta | null = null, folded: UpdatePack | null = null, rosterStep: Step | null = null;
/** The version's whole file list, also while a small update is being installed. */
export const fullDelta = (): Delta | null => full ?? loadDelta();
/** The small update this run installs (the single exe, "Yes, update my install"); null for a full install. */
export const foldedUpdate = (): UpdatePack | null => folded;
/** From here on the run installs this small update: loadDelta() is the pack's delta. `steps` loses the roster step
 *  when the pack has no roster save (as a separate update exe has none). */
export function useUpdatePack(p: UpdatePack, steps: Step[]): void {
  const whole = loadDelta(); if (!whole || whole.update) throw new Error('a small update is chosen only in the full installer');
  if (state) throw new Error('the install has already opened its files');
  const b = packed(p.delta); if (!b) throw new Error(`this build has no ${p.delta}`);
  const d = JSON.parse(b.toString('utf8')) as Delta; if (!d.update) throw new Error(`${p.delta} is not a small update`);
  d.targets = packable(d.targets); // never PS3_UPDATE (pack-guard.mjs)
  if (process.env.ENGINE_ONLY) { const rx = new RegExp(process.env.ENGINE_ONLY); d.targets = d.targets.filter((t) => rx.test(t.name)); }
  full = whole; folded = p; delta = d;
  if (rosterStep && !d.targets.some((t) => t.name.startsWith('save/'))) { const i = steps.indexOf(rosterStep); if (i >= 0) steps.splice(i, 1); steps.forEach((s, k) => { s.n = k + 1; }); }
}
/** Which small update fits what is installed (download.ts chooseUpdate), read from the installed files. */
export function chooseInstalledUpdate(ctx: Pick<Ctx, 'src' | 'dest' | 'destHdd' | 'user'>, installed: boolean): UpdateChoice {
  const m = loadManifest(), whole = fullDelta(); if (!m || !whole) return { kind: 'repair', why: 'this installer has no small update' };
  const file = (name: string) => { try { return destOf(ctx as Ctx, name); } catch { return null; } };
  return chooseUpdate(whole.targets, m.updates, {
    installed,
    sizeOf: (name) => { const f = file(name); try { return f ? fs.statSync(f).size : null; } catch { return null; } },
    shaOf: (name) => { const f = file(name); if (!f) return null; try { const r = fileReader(f); try { return sameProgram(name, sha256Of(r)); } finally { r.close(); } } catch { return null; } },
  });
}
/** The game program in its online form (online.ts) counts as the file the version installs. */
const sameProgram = (name: string, sha: string): string => (ENGINE?.online && name === `hdd/${ENGINE.online.file}` && sha === ENGINE.online.online.sha256 ? ENGINE.online.offline.sha256 : sha);
export function closeEngine() { if (!state) return; for (const r of state.readers) r?.close(); state.lit.close(); state = null; }

// ---- an in-place install (install.inPlace: FCS Football takes the place of the FCS mod on the game's own title id) --
// The game folder is new, but the game data folder, the saves and the game-list line are the user's game's. Whatever
// is replaced there is copied first to <backups>/original, and in-place.json there says what was done, so --undo can
// put everything back and a second run finds the original files it builds from.
export interface InPlace { version: 1; at: string; originalDisc: string; dest: string; replaced: string[]; added: string[]; saves: string[]; /** the online league is set up (online.ts); config: the game's custom configuration before that */ online?: { at: string; config: 'kept' | 'absent'; /** RPCS3's two patch files were not there before */ noPatchFiles?: string[] } }
export const backupBase = () => process.env.D3_BACKUP_ROOT || path.join(process.env.LOCALAPPDATA || os.homedir(), ID.toolName, 'backups');
const origDir = () => path.join(backupBase(), 'original'), stateFile = () => path.join(origDir(), 'in-place.json');
export function readInPlace(): InPlace | null { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as InPlace; } catch { return null; } }
export function saveInPlace(s: InPlace) { fs.mkdirSync(origDir(), { recursive: true }); const tmp = `${stateFile()}.part`; fs.writeFileSync(tmp, JSON.stringify(s, null, 1)); fs.renameSync(tmp, stateFile()); }
function inPlaceOf(ctx: Ctx): InPlace { return readInPlace() ?? { version: 1, at: new Date().toISOString(), originalDisc: ctx.src.disc, dest: ctx.dest, replaced: [], added: [], saves: [] }; }
/** Before a file of the user's game data is replaced: a copy of it to <backups>/original/hdd (once), and a note of it. */
function keepOriginal(ctx: Ctx, f: string) {
  const rel = path.relative(ctx.destHdd, f).split(path.sep).join('/'), st = inPlaceOf(ctx);
  if (!fs.existsSync(f)) { if (!st.added.includes(rel) && !st.replaced.includes(rel)) { st.added.push(rel); saveInPlace(st); } return; }
  if (st.replaced.includes(rel) || st.added.includes(rel)) return;
  const b = path.join(origDir(), 'hdd', rel); fs.mkdirSync(path.dirname(b), { recursive: true });
  if (!fs.existsSync(b) || fs.statSync(b).size !== fs.statSync(f).size) { fs.copyFileSync(f, `${b}.part`); fs.renameSync(`${b}.part`, b); }
  st.replaced.push(rel); saveInPlace(st);
}
const moveDir = (from: string, to: string) => { fs.mkdirSync(path.dirname(to), { recursive: true }); try { fs.renameSync(from, to); } catch { fs.cpSync(from, to, { recursive: true }); fs.rmSync(from, { recursive: true, force: true }); } };
/** The user's saves of this title id do not load in the new build: they are moved to <backups>/original/saves. */
function moveSavesAside(ctx: Ctx, keep: Set<string>) {
  const u = homeUser(ctx.src.rpcs3, ctx.src.hdd0, ctx.user); if ('error' in u) throw new StepRefused(u.error);
  const dir = path.join(ctx.src.hdd0, 'home', u.id, 'savedata'); let names: string[] = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(TARGET.serial) && !keep.has(e.name)).map((e) => e.name); } catch { /* no saves */ }
  const st = inPlaceOf(ctx), mine = names.filter((n) => !st.saves.length || !fs.existsSync(path.join(origDir(), 'saves', n)));
  if (st.saves.length || !mine.length) { ctx.say(st.saves.length ? `  your ${st.saves.length} earlier saves are in ${path.join(origDir(), 'saves')}` : '  no earlier saves to move'); return; }
  if (ctx.dry) { ctx.say(`  would move ${mine.length} saves of ${SOURCE.title} to ${path.join(origDir(), 'saves')} (they do not load in ${TARGET.title})`); return; }
  for (const n of mine) { moveDir(path.join(dir, n), path.join(origDir(), 'saves', n)); st.saves.push(n); saveInPlace(st); }
  ctx.say(`  moved ${mine.length} saves of ${SOURCE.title} to ${path.join(origDir(), 'saves')} (they do not load in ${TARGET.title}; --undo puts them back)`);
}
/** --undo: the game data files, the saves and the game-list line as they were. The new game folder stays. */
export function undoInPlace(src: { hdd: string; hdd0: string; rpcs3: string; gamesYml: string }, say: (s: string) => void, setList: (disc: string) => void, user?: string): boolean {
  const st = readInPlace(); if (!st) { say(`Nothing to undo: ${TARGET.title} was not installed from this PC (no ${stateFile()}).`); return false; }
  for (const rel of st.replaced) { const b = path.join(origDir(), 'hdd', rel), f = path.join(src.hdd, rel); if (!fs.existsSync(b)) { say(`  missing in the backup, left as it is: ${rel}`); continue; } fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(b, `${f}.part`); fs.renameSync(`${f}.part`, f); }
  for (const rel of st.added) fs.rmSync(path.join(src.hdd, rel), { force: true });
  say(`  game data: ${st.replaced.length} files put back, ${st.added.length} added files removed`);
  const u = homeUser(src.rpcs3, src.hdd0, user);
  if (!('error' in u)) {
    const dir = path.join(src.hdd0, 'home', u.id, 'savedata'), stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    let now: string[] = []; try { now = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(TARGET.serial)).map((e) => e.name); } catch { /* none */ }
    for (const n of now) moveDir(path.join(dir, n), path.join(backupBase(), `saves-of-${ID.toolName}-${stamp}`, n));
    for (const n of st.saves) if (fs.existsSync(path.join(origDir(), 'saves', n))) moveDir(path.join(origDir(), 'saves', n), path.join(dir, n));
    say(`  saves: ${st.saves.length} earlier saves put back${now.length ? `; what was saved with ${TARGET.title} (${now.length}) is in ${path.join(backupBase(), `saves-of-${ID.toolName}-${stamp}`)}` : ''}`);
  }
  setList(st.originalDisc); say(`  game list: ${TARGET.serial} is ${st.originalDisc} again`);
  fs.renameSync(stateFile(), path.join(origDir(), `in-place.undone-${Date.now()}.json`));
  say(`Done. The ${TARGET.title} game folder was not deleted: ${st.dest}`);
  return true;
}
