// The online league as an option of an engine install (division.json install.online; FCS Football).
//
// Offline is the default and is exactly what the data files hold. Opting in does three things, all of them undone by
// --undo / Restore:
//   1. the installed game program (dev_hdd0/game/<id>/USRDIR/EBOOT.BIN) gets its online form: one program header
//      changes, so that RPCS3 maps one more page of memory for the league sign-in (56 bytes at a fixed offset; both
//      forms are known by sha256, and --offline or an offline re-run writes the offline bytes back);
//   2. the league part runs: `<exe> league join`, which is the FCS online installer's own code (football-sim-project
//      installer/src/main.ts, built by its installer/build-league.mjs and carried in this exe as an asset). It writes
//      the member's personal sign-in patch and the league's patch entries for the online form, the game's network
//      settings in RPCS3 (config/custom_configs/config_<id>.yml) and the saved profile, and checks the connection;
//   3. in-place.json notes it, with a copy of the game's custom configuration as it was.
// The join code never appears on a command line: it comes on standard input and is handed on the same way.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { TARGET } from './constants.ts';
import { ENGINE } from './division.ts';
import { asset, inExe } from './payload.ts';
import { StepRefused } from './payload-steps.ts';
import { backupBase, readInPlace, saveInPlace } from './engine.ts';
import type { Ctx, Step } from './steps.ts';

export const ONLINE = ENGINE?.online ?? null;
/** set in a build made without the online option (build.mjs --no-online): the sentence for anyone who asks for it */
export const ONLINE_HOLD = ENGINE?.onlineHold ?? '';
export const LEAGUE_ASSET = 'league/fcs-league.cjs';
export type Form = 'offline' | 'online' | 'other';
const sha256File = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const programOf = (hdd: string) => path.join(hdd, ...ONLINE!.file.split('/'));
const configOf = (rpcs3: string) => path.join(rpcs3, 'config', 'custom_configs', `config_${TARGET.serial}.yml`);
const patchFiles = (rpcs3: string) => [path.join(rpcs3, 'patches', 'imported_patch.yml'), path.join(rpcs3, 'config', 'patch_config.yml')];
const keptConfig = () => path.join(backupBase(), 'original', 'online', `config_${TARGET.serial}.yml`);

/** Which form the installed program has (by its whole sha256: nothing but the two known files is ever changed). */
export function formOf(file: string): Form {
  if (!ONLINE || !fs.existsSync(file) || fs.statSync(file).size !== ONLINE.size) return 'other';
  const h = sha256File(file);
  return h === ONLINE.offline.sha256 ? 'offline' : h === ONLINE.online.sha256 ? 'online' : 'other';
}
/** Writes the other form: the one program header, into a copy that is checked before it takes the file's place. */
export function setForm(file: string, to: 'offline' | 'online'): boolean {
  const now = formOf(file); if (now === to) return false;
  if (now === 'other') throw new StepRefused(`${file} is not the game program this installer wrote (it was changed since). Run the installer again without the online option first.`);
  const b = fs.readFileSync(file), from = Buffer.from(ONLINE![now].header, 'hex'), next = Buffer.from(ONLINE![to].header, 'hex');
  if (!b.subarray(ONLINE!.headerOffset, ONLINE!.headerOffset + from.length).equals(from)) throw new Error('the program header is not the expected one');
  next.copy(b, ONLINE!.headerOffset);
  if (createHash('sha256').update(b).digest('hex') !== ONLINE![to].sha256) throw new Error(`the ${to} form of the game program came out wrong`);
  fs.writeFileSync(`${file}.part`, b); fs.renameSync(`${file}.part`, file);
  return true;
}

/** Runs the league part (join | check | status | signout | whoami | remove) and returns its output. In the exe it is
 *  this exe started with "league"; from the repo, the bundle named by ENGINE_LEAGUE_BUNDLE under node. */
export function league(args: string[], input?: string): { code: number; lines: string[] } {
  const dev = process.env.ENGINE_LEAGUE_BUNDLE;
  if (!inExe() && !dev) throw new StepRefused('the league part is not in this build (from the repo: set ENGINE_LEAGUE_BUNDLE to fcs-league.cjs)');
  const r = spawnSync(process.execPath, inExe() ? ['league', ...args] : [dev!, ...args], { input: input ?? '', encoding: 'utf8', shell: false, windowsHide: true, maxBuffer: 16 << 20 });
  if (r.error) throw r.error;
  const lines = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim());
  return { code: r.status ?? 1, lines };
}
/** `<exe> league ...`: the league part itself, inside this process (wizard-main.ts and main.ts hand over to it). */
export function runLeagueHere(): void {
  const src = asset(LEAGUE_ASSET); if (!src) { console.error(`error: ${ONLINE_HOLD || 'this installer has no online league part'}`); process.exitCode = 1; return; }
  process.argv.splice(2, 1); // "league" is not one of its own words
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const run = new Function('require', 'module', 'exports', '__filename', '__dirname', src.toString('utf8')) as (...a: unknown[]) => void;
  const mod = { exports: {} };
  run(createRequire(process.execPath), mod, mod.exports, process.execPath, path.dirname(process.execPath));
}

/** The join code for --code -: the first line of standard input. */
export function readCode(): string {
  let text = ''; try { text = fs.readFileSync(0, 'utf8'); } catch { /* no input */ }
  return (text.split(/\r?\n/).find((l) => l.trim()) ?? '').trim();
}

export interface OnlineChoice { want: 'in' | 'out' | 'keep'; code?: string; profile?: string; skipCheck?: boolean }
/** what the command line asked for (main.ts sets it before the steps run) */
export const choice: OnlineChoice = { want: 'keep' };
/** The last step of an install with the online option. */
export function onlineStep(): Step {
  return { n: 0, title: 'Online league (optional)', run(ctx) { applyOnline(ctx, choice); } };
}
export function applyOnline(ctx: Pick<Ctx, 'src' | 'destHdd' | 'dry' | 'say'>, c: OnlineChoice): void {
  if (!ONLINE) return;
  const file = programOf(ctx.destHdd), st = readInPlace(), was = !!st?.online;
  const want = c.want === 'keep' ? (was ? 'in' : 'out') : c.want;
  if (want === 'out') {
    if (ctx.dry) { ctx.say(was ? '  would switch the game back to offline and remove the league sign-in from RPCS3' : '  offline: nothing for the online league is installed'); return; }
    if (fs.existsSync(file) && formOf(file) === 'online') { setForm(file, 'offline'); ctx.say('  the game program is the offline one again'); }
    if (was) { removeOnline(ctx.src.rpcs3, ctx.say); const s = readInPlace()!; delete s.online; saveInPlace(s); }
    else ctx.say(`  offline: nothing for the online league is installed. To join later, run this installer again with a join code from ${ONLINE.site}.`);
    return;
  }
  const rejoin = c.want === 'in';
  if (ctx.dry) { ctx.say(rejoin ? `  would set the game up for the online league (${ONLINE.site}): the online form of the game program, your sign-in and the network settings for ${TARGET.serial} in RPCS3` : '  the online league stays set up'); return; }
  if (!st) throw new StepRefused(`${TARGET.title} is not installed from this PC yet`);
  // the game's custom configuration as it was, once, for Restore
  if (!st.online) {
    const cfg = configOf(ctx.src.rpcs3), had = fs.existsSync(cfg);
    if (had) { fs.mkdirSync(path.dirname(keptConfig()), { recursive: true }); fs.copyFileSync(cfg, keptConfig()); }
    st.online = { at: new Date().toISOString(), config: had ? 'kept' : 'absent', noPatchFiles: patchFiles(ctx.src.rpcs3).filter((f) => !fs.existsSync(f)).map((f) => path.basename(f)) }; saveInPlace(st);
  }
  if (setForm(file, 'online')) ctx.say('  the game program has its online form (one more page of memory for the league sign-in)'); else ctx.say('  the game program already has its online form');
  if (!rejoin) { ctx.say('  the online league stays set up (run "league status" to see it)'); return; }
  const args = ['join', '--rpcs3', ctx.src.rpcs3, '--yes', ...(c.code ? ['--code', '-'] : c.profile ? ['--profile', c.profile] : []), ...(c.skipCheck ? ['--skip-check'] : [])];
  const r = league(args, c.code ? `${c.code}\n` : undefined);
  for (const l of r.lines) ctx.say(`  ${l}`);
  if (r.code === 2) { ctx.say('  NOT READY to play online yet: see the lines above. The game itself is installed; run the installer again with your join code when that is fixed.'); return; }
  if (r.code !== 0) throw new StepRefused('the online league could not be set up (see the lines above). The game itself is installed and plays offline.');
}
function removeOnline(rpcs3: string, say: (s: string) => void): void {
  try { for (const l of league(['remove', '--rpcs3', rpcs3, '--yes']).lines) if (!/^RPCS3: /.test(l)) say(`  ${l.trim()}`); } catch (e) { say(`  the league's patch entries were not removed (${(e as Error).message})`); }
  const st = readInPlace(), cfg = configOf(rpcs3);
  // patch files that the league set-up made, and that hold nothing now, go again (with the copies made of them)
  for (const f of patchFiles(rpcs3)) {
    if (!st?.online?.noPatchFiles?.includes(path.basename(f)) || !fs.existsSync(f) || /^(?!Version:)\S|^ +\S/m.test(fs.readFileSync(f, 'utf8'))) continue;
    fs.rmSync(f); for (const n of fs.readdirSync(path.dirname(f))) if (n.startsWith(`${path.basename(f)}.bak-`) && !/^(?!Version:)\S|^ +\S/m.test(fs.readFileSync(path.join(path.dirname(f), n), 'utf8'))) fs.rmSync(path.join(path.dirname(f), n));
    try { fs.rmdirSync(path.dirname(f)); } catch { /* not empty, or RPCS3's own folder */ }
  }
  if (st?.online?.config === 'kept' && fs.existsSync(keptConfig())) { fs.copyFileSync(keptConfig(), cfg); say(`  the game's RPCS3 settings (config_${TARGET.serial}.yml) are as they were before the league was set up`); }
  else if (st?.online?.config === 'absent' && fs.existsSync(cfg)) { fs.rmSync(cfg); try { fs.rmdirSync(path.dirname(cfg)); } catch { /* other games' settings are there */ } say(`  the game's own RPCS3 settings file, made for the league, is removed (config_${TARGET.serial}.yml)`); }
}
/** --undo: before the game data files go back. */
export function undoOnline(rpcs3: string, say: (s: string) => void): void {
  const st = readInPlace(); if (!ONLINE || !st?.online) return;
  say('  online league:'); removeOnline(rpcs3, say);
  say('    your join profile stays saved on this PC ("league signout" forgets it)');
}
