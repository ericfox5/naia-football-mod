// D3 Football PS3 installer (D2: the same for D2 Football): the mod for a real PS3 with HEN or custom firmware, made
// from the user's own NCAA Football 14 game folder and 01.02 update EBOOT.BIN, with the same data zip as the RPCS3
// installer. It builds a folder to copy to the console and can send it over FTP (webMAN).
//
//   D3-Football-PS3-Installer.exe                      double-click: a menu (build, send, uniforms, roster)
//   ... build [--game <dir>] [--eboot <file>] [--rpcs3 <dir>] [--out <dir>] [--licence <file.edat>] [--dry-run]
//   ... send --ps3 <ip>        the game folder to /dev_hdd0/GAMES over FTP (resumes where it stopped)
//   ... dlc --ps3 <ip>         after the game's first boot: the uniform folders into its game-data folder
//   ... roster [<save folder>] | roster --ps3 <ip>     the 90-man roster into a roster save made on the PS3
//   ... check <EBOOT.BIN>      says what an EBOOT.BIN is
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { SOURCE, TARGET } from '../constants.ts';
import { Changes, stampNow } from '../changes.ts';
import { ID } from '../division.ts';
import { DATA_FOLDER, asset, inExe, store } from '../payload.ts';
import { StepRefused, type RosterManifest } from '../payload-steps.ts';
import { findRpcs3, locate, sfoTitleId, type Source } from '../rpcs3.ts';
import { pickFolder } from '../system.ts';
import { identifyEboot, type Ps3Build } from './eboot.ts';
import type { EdatKeys } from './edat.ts';
import { Ftp, Remote } from './ftp.ts';
import { ROSTER_FILES, findRosterSaves, readFolder, writeConsoleRoster, type RosterFiles } from './roster.ts';
import type { SaveKeys } from './pfd.ts';
import { PS3_STEPS, dataName, gameFolderName, layout, remote, type Ps3Ctx } from './steps.ts';
import { listTree, uploadTree } from './upload.ts';
import { sha256 } from '../bgfa.ts';

declare const BUILD_VERSION: string | undefined;
const version = typeof BUILD_VERSION === 'string' ? BUILD_VERSION : '1.0.0';
const say = (s = '') => console.log(s);
const rule = () => say('-'.repeat(78));
class Stop extends Error {}
const stop = (m: string): never => { throw new Stop(m); };
let rl: readline.Interface | null = null;
async function ask(q: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Stop(`${q.trim()}\nNo console to ask in: give the options on the command line (see --help).`);
  rl ??= readline.createInterface({ input: process.stdin, output: process.stdout });
  return (await rl.question(q)).trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1').trim();
}
const here = () => (inExe() ? path.dirname(process.execPath) : process.cwd());
const IP = /^[A-Za-z0-9.-]+(:\d{1,5})?$/;
/** Backups of what the installer changes (D3_BACKUP_ROOT moves them, as in the RPCS3 installer). */
const backupBase = () => process.env.D3_BACKUP_ROOT || path.join(process.env.LOCALAPPDATA || os.homedir(), ID.toolName, 'backups');
const exeName = () => ID.ps3?.installerExe ?? 'the PS3 installer';

// ---- what the build carries --------------------------------------------------------------------------------------
function loadBuild(): { build: Ps3Build; edat: EdatKeys; save: SaveKeys } {
  const b = asset('generated/ps3.json');
  if (!b) stop('the PS3 build data is missing (generated/ps3.json): build with "node installer/build-ps3.mjs" first');
  const build = JSON.parse(b!.toString('utf8')) as Ps3Build;
  if (build.titleId !== TARGET.serial || build.dataName !== dataName()) stop(`this build is for ${build.titleId}/${build.dataName}, not ${TARGET.serial}/${dataName()}`);
  const h = (s: string) => Buffer.from(s, 'hex');
  return {
    build,
    edat: { EDAT_KEY_0: h(build.edatKeys.EDAT_KEY_0), NP_OMAC_KEY_2: h(build.edatKeys.NP_OMAC_KEY_2), NP_OMAC_KEY_3: h(build.edatKeys.NP_OMAC_KEY_3) },
    save: { sysconManagerKey: h(build.saveKeys.sysconManagerKey), keygenKey: h(build.saveKeys.keygenKey), secureFileId: h(build.saveKeys.secureFileId) },
  };
}

// ---- options -----------------------------------------------------------------------------------------------------
const VALUE = new Set(['game', 'eboot', 'rpcs3', 'out', 'data', 'licence', 'ps3']);
const BOOL = new Set(['dry-run', 'yes', 'help']);
export interface Opts { cmd: string | null; args: string[]; game?: string; eboot?: string; rpcs3?: string; out?: string; data?: string; licence?: string; ps3?: string; dryRun: boolean; yes: boolean; help: boolean }
export function parseArgs(argv: string[]): Opts {
  const v = new Map<string, string>(), b = new Set<string>(), rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!, m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(a);
    if (!m) { rest.push(a); continue; }
    if (VALUE.has(m[1]!)) { const val = m[2] ?? argv[++i]; if (val === undefined || val.startsWith('--')) throw new Stop(`--${m[1]} needs a value`); v.set(m[1]!, val); }
    else if (BOOL.has(m[1]!)) b.add(m[1]!);
    else throw new Stop(`unknown option --${m[1]} (see --help)`);
  }
  const cmd = rest[0] && ['build', 'send', 'dlc', 'roster', 'check'].includes(rest[0]) ? rest.shift()! : null;
  const ip = v.get('ps3'); if (ip !== undefined && !IP.test(ip)) throw new Stop('--ps3 is the PS3\'s IP address, like 192.168.1.50');
  return { cmd, args: rest, game: v.get('game'), eboot: v.get('eboot'), rpcs3: v.get('rpcs3'), out: v.get('out'), data: v.get('data'), licence: v.get('licence'), ps3: ip, dryRun: b.has('dry-run'), yes: b.has('yes'), help: b.has('help') };
}
const HELP = () => `Usage: ${exeName()} [command] [options]   (no command: a menu)
Commands:
  build    make the ${TARGET.title} folder for the PS3 from your game folder and 01.02 EBOOT.BIN
  send     send it to the PS3 over FTP (webMAN): needs --ps3 <ip>; resumes where it stopped
  dlc      after the first boot: send the uniform folders to /dev_hdd0/game/${dataName()}/USRDIR/DLC (--ps3 <ip>)
  roster   put the 90-man roster into a roster save: [<save folder>] from a USB stick, or --ps3 <ip>
  check <EBOOT.BIN>   say what an EBOOT.BIN is
Options:
  --game <dir>       your ${SOURCE.title} game folder (holds PS3_DISC.SFB and PS3_GAME)
  --eboot <file>     your 01.02 update EBOOT.BIN (/dev_hdd0/game/${SOURCE.serial}/USRDIR/EBOOT.BIN)
  --rpcs3 <dir>      take both from this RPCS3 folder
  --out <dir>        where the PS3 folder is made (default: "${TARGET.title} PS3" next to this exe)
  --data <zip|dir>   ${DATA_FOLDER}.zip, when it is not next to this exe
  --licence <file>   an .edat licence file to put in every uniform folder as it is (default: one is made)
  --ps3 <ip>         the PS3's IP address (webMAN FTP)
  --dry-run          show what would happen, change nothing
  --yes              do not ask questions`;

// ---- inputs --------------------------------------------------------------------------------------------------------
const isGameFolder = (d: string) => fs.existsSync(path.join(d, 'PS3_GAME', 'PARAM.SFO'));
function checkGameFolder(d: string): string[] {
  const bad: string[] = [], sfo = path.join(d, 'PS3_GAME', 'PARAM.SFO');
  const tid = sfoTitleId(sfo);
  if (!isGameFolder(d)) bad.push(`${d}: no PS3_GAME\\PARAM.SFO (choose the folder that holds PS3_GAME)`);
  else if (tid !== SOURCE.serial) bad.push(`${sfo}: title id ${tid ?? '?'}, not ${SOURCE.serial} (${SOURCE.title})`);
  if (!fs.existsSync(path.join(d, 'PS3_DISC.SFB'))) bad.push(`${d}: no PS3_DISC.SFB (use a full copy of the game folder)`);
  for (const a of SOURCE.archives) if (!fs.existsSync(path.join(d, 'PS3_GAME', 'USRDIR', a))) bad.push(`${a}: missing in ${path.join(d, 'PS3_GAME', 'USRDIR')}`);
  return bad;
}
/** The stock 01.02 EBOOT.BIN among the candidates (an FCS-patched EBOOT.BIN's original sits next to it). */
function pickEboot(cands: string[], b: Ps3Build): { file: string | null; notes: string[] } {
  const notes: string[] = [];
  for (const c of cands) {
    for (const f of [c, `${c}.original`]) {
      if (!fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
      const id = identifyEboot(fs.readFileSync(f), b);
      if (id.kind === 'stock') return { file: f, notes };
      notes.push(`${f}: ${id.message}`);
    }
  }
  return { file: null, notes };
}
async function chooseInputs(o: Opts, b: Ps3Build): Promise<{ src: Source; eboot: string }> {
  let game = o.game ? path.resolve(o.game) : null, eboot = o.eboot ? path.resolve(o.eboot) : null, hdd: string | null = null;
  if (o.rpcs3) { const s = locate(path.resolve(o.rpcs3)); if ('error' in s) stop(s.error); game ??= (s as Source).disc; hdd = (s as Source).hdd; }
  if (!game) {
    const found = findRpcs3().map(locate).filter((s): s is Source => !('error' in s));
    if (found.length) {
      const s = found[0]!;
      const use = o.yes || o.dryRun ? 'y' : (await ask(`${SOURCE.title} found in RPCS3: ${s.disc}\nUse this game folder and its 01.02 update? [Y/n] `)).toLowerCase();
      if (!use || use.startsWith('y')) { game = s.disc; hdd = s.hdd; }
    }
  }
  while (!game) {
    if (o.yes) stop('Give your game folder with --game <folder> (and --eboot <file>).');
    say(`Choose your ${SOURCE.title} game folder: the one that holds PS3_DISC.SFB and PS3_GAME`);
    say(`(a copy of /dev_hdd0/GAMES/<game> from your PS3, or the game folder RPCS3 uses).`);
    let d = pickFolder(`Choose your ${SOURCE.title} game folder (it holds PS3_GAME)`);
    if (!d) d = await ask('Or type or drag the folder here (Enter to stop): ');
    if (!d) stop('No folder chosen.');
    game = path.resolve(d);
  }
  const bad = checkGameFolder(game);
  if (bad.length) stop(`This is not a usable ${SOURCE.title} game folder:\n${bad.map((x) => `  - ${x}`).join('\n')}`);
  const cands = eboot ? [eboot] : [path.join(here(), 'EBOOT.BIN'), ...(hdd ? [path.join(hdd, 'USRDIR', 'EBOOT.BIN')] : [])];
  let pick = pickEboot(cands, b);
  while (!pick.file) {
    for (const n of pick.notes) say(`  ${n}`);
    if (o.yes || eboot) stop(`No unmodified 01.02 EBOOT.BIN. Copy /dev_hdd0/game/${SOURCE.serial}/USRDIR/EBOOT.BIN from your PS3 (with webMAN FTP or a USB stick) and give it with --eboot.`);
    say(`Your ${SOURCE.title} 01.02 update program is needed: /dev_hdd0/game/${SOURCE.serial}/USRDIR/EBOOT.BIN on the PS3`);
    say(`(or dev_hdd0\\game\\${SOURCE.serial}\\USRDIR\\EBOOT.BIN in RPCS3). Copy it to this PC first.`);
    const f = await ask('Drag EBOOT.BIN here and press Enter (Enter alone to stop): ');
    if (!f) stop('No EBOOT.BIN given.');
    pick = pickEboot([path.resolve(fs.existsSync(f) && fs.statSync(f).isDirectory() ? path.join(f, 'EBOOT.BIN') : f)], b);
  }
  return { src: { rpcs3: '', gamesYml: '', disc: game, hdd: path.dirname(pick.file), hdd0: '' }, eboot: pick.file };
}
const defaultOut = (o: Opts) => path.resolve(o.out ?? path.join(here(), `${TARGET.title} PS3`));

// ---- build ---------------------------------------------------------------------------------------------------------
async function build(o: Opts): Promise<string> {
  const { build: b, edat } = loadBuild();
  const { src, eboot } = await chooseInputs(o, b);
  const out = defaultOut(o), L = layout(out);
  const inside = (a: string, d: string) => { const r = path.relative(d, a); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
  if (inside(out, src.disc) || inside(src.disc, out)) stop(`the PS3 folder may not be inside the game folder or hold it: ${out}`);
  if (o.licence && !fs.existsSync(o.licence)) stop(`--licence: ${o.licence} not found`);
  say(`\nGame folder:   ${src.disc}`);
  say(`EBOOT.BIN:     ${eboot} (01.02, unmodified)`);
  say(`PS3 folder:    ${out}`);
  say(`  ${path.relative(out, L.game)}  -> copy to /dev_hdd0/GAMES/`);
  say(`  ${path.relative(out, L.dlc)}  -> after the first boot (see the end)`);
  say(`\n${o.dryRun ? 'Plan' : 'Steps'}:`); for (const s of PS3_STEPS) say(`  ${String(s.n).padStart(2)}. ${s.title}`);
  if (!o.dryRun && !o.yes) { const a = (await ask('\nBuild now? [Y/n] ')).toLowerCase(); if (a && !a.startsWith('y')) stop('Cancelled. Nothing was changed.'); }
  const changes = new Changes(o.dryRun, stampNow(), say);
  const backupRoot = path.join(backupBase(), `ps3-${changes.stamp}`);
  const differ: string[] = [];
  const ctx: Ps3Ctx = {
    src, dest: L.game, destHdd: L.data, dry: o.dryRun, changes, patches: [], say, payload: (step) => store(step, o.data),
    backupDir: (w) => { const d = path.join(backupRoot, w); if (!o.dryRun) fs.mkdirSync(d, { recursive: true }); return d; },
    force: false, rosterPrefix: 'target', differ: (s) => { differ.push(s); }, discOnly: true,
    build: b, eboot, edatKeys: edat, licence: o.licence,
  };
  for (const s of PS3_STEPS) {
    say(`\n[${s.n}/${PS3_STEPS.length}] ${s.title}`);
    try { await s.run(ctx); } catch (e) { if (e instanceof StepRefused) stop(`Stopped at step ${s.n}: ${e.message}`); throw e; }
  }
  if (differ.length) { say('\nDifferences from the game files this mod was built from:'); for (const d of differ) say(`  - ${d}`); }
  if (!o.dryRun) writeNextSteps(out);
  return out;
}

function nextStepsText(out: string): string[] {
  const L = layout(out);
  return [
    `${TARGET.title} for PS3 (HEN or CFW). Your ${SOURCE.title} and its saves are not changed.`,
    '',
    `1. Copy the game folder to the PS3:`,
    `     ${L.game}`,
    `   -> /dev_hdd0/GAMES/${gameFolderName()}`,
    `   with this tool ("send", over webMAN FTP), any FTP program, or multiMAN/IRISMAN from an exFAT/NTFS drive.`,
    `   While sending over FTP, leave the PS3 on the XMB with no game mounted.`,
    `2. Start ${TARGET.title} from the XMB (webMAN lists it with the other games). Wait for the main menu,`,
    `   then quit to the XMB. The first start creates /dev_hdd0/game/${dataName()}.`,
    `3. Copy the uniform folders (${ID.dlcPrefix}*):`,
    `     ${L.dlc}`,
    `   -> /dev_hdd0/game/${dataName()}/USRDIR/DLC/   (this tool's "dlc" command does it over FTP)`,
    `4. Roster: in the game save a roster (any name), then run this tool's "roster" command (over FTP, or with`,
    `   the save copied to a USB stick: XMB > Game > Saved Data Utility > Triangle > Copy), and copy it back.`,
    '',
    `Undo: delete /dev_hdd0/GAMES/${gameFolderName()} and /dev_hdd0/game/${dataName()}. Its saves (${TARGET.serial}-...)`,
    `are separate from ${SOURCE.title}'s; delete them in the Saved Data Utility if you want them gone.`,
  ];
}
function writeNextSteps(out: string) {
  const t = nextStepsText(out);
  fs.writeFileSync(path.join(out, 'WHAT-NEXT.txt'), `${t.join('\r\n')}\r\n`);
  rule(); for (const l of t) say(l); rule();
}

// ---- FTP -----------------------------------------------------------------------------------------------------------
async function askIp(o: Opts): Promise<string> {
  if (o.ps3) return o.ps3;
  if (o.yes) stop('Give the PS3\'s IP address with --ps3 <ip>.');
  say('The PS3 must be on, on the same network, with webMAN running (its FTP server is on by default).');
  say('Its IP address: XMB > Settings > Network Settings > Settings and Connection Status List.');
  const ip = await ask('PS3 IP address (Enter to stop): ');
  if (!ip) stop('No address given.');
  if (!IP.test(ip)) stop(`${ip} is not an IP address`);
  return ip;
}
/** "192.168.1.50", or "host:port" for an FTP server on another port. */
const connect = (ip: string) => { const [host, port] = ip.split(':'); return Ftp.connect(host!, { port: port ? Number(port) : 21 }); };
function needOut(o: Opts): string {
  const out = defaultOut(o);
  if (!fs.existsSync(layout(out).game)) stop(`No PS3 folder at ${out}: build it first (${exeName()} build${o.out ? ` --out "${o.out}"` : ''}).`);
  return out;
}

async function send(o: Opts) {
  const out = needOut(o), L = layout(out), ip = await askIp(o);
  const files = listTree(L.game, remote.game()), total = files.reduce((a, f) => a + f.size, 0);
  say(`Sending ${files.length} files (${(total / 1073741824).toFixed(1)} GB) to ${ip}:${remote.game()}`);
  say('Over Wi-Fi this takes a long time (about 1 hour per 8 GB at 2 MB/s); a cable is faster. If it stops, run');
  say('"send" again: it goes on where it stopped.');
  say('Keep the PS3 on the XMB with no game mounted while it sends (webMAN answers differently while a game is mounted).');
  let ftp = await connect(ip);
  const stateFile = path.join(out, 'ps3-upload-state.json');
  if (!fs.existsSync(stateFile) && await new Remote(ftp).dirExists(remote.game())) {
    say(`\n${remote.game()} is already on the PS3 (an earlier copy). Its files are replaced with this build's.`);
    if (!o.yes) { const a = (await ask('Go on? [Y/n] ')).toLowerCase(); if (a && !a.startsWith('y')) { await ftp.close(); stop('Cancelled.'); } }
  }
  const r = await uploadTree(files, { ftp, reconnect: () => connect(ip), stateFile, host: ip, say });
  ftp = r.ftp; await ftp.close();
  say(`Sent ${r.sent} files, ${r.skipped} were already there.`);
  say(`\nNext: start ${TARGET.title} on the PS3 once (wait for the main menu), quit to the XMB, then run "dlc".`);
}

async function dlc(o: Opts) {
  const out = needOut(o), L = layout(out), ip = await askIp(o);
  if (!fs.existsSync(L.dlc)) stop(`No uniform folders in ${L.dlc}: build again.`);
  let ftp = await connect(ip);
  for (;;) {
    if (await new Remote(ftp).fileSize(`${remote.data()}/PARAM.SFO`) !== null) break;
    say(`${remote.data()} is not on the PS3 yet. Start ${TARGET.title} once, wait for the main menu, quit to the XMB.`);
    if (o.yes) { await ftp.close(); stop('Run "dlc" again after the first start.'); }
    const a = await ask('Press Enter when done (or type q to stop): ');
    if (a.toLowerCase().startsWith('q')) { await ftp.close(); stop('Stopped. Run "dlc" again after the first start.'); }
    await ftp.close().catch(() => undefined); ftp = await connect(ip);
  }
  const files = listTree(L.dlc, remote.dlc());
  say(`Sending ${files.length} uniform files (${(files.reduce((a, f) => a + f.size, 0) / 1048576).toFixed(0)} MB) to ${remote.dlc()}`);
  const r = await uploadTree(files, { ftp, reconnect: () => connect(ip), stateFile: path.join(out, 'ps3-upload-state.json'), host: ip, say });
  await r.ftp.close();
  say(`Sent ${r.sent} files, ${r.skipped} were already there. Start ${TARGET.title}: the teams wear their own uniforms.`);
}

// ---- roster --------------------------------------------------------------------------------------------------------
function rosterFiles(o: Opts): RosterFiles {
  const st = store('roster', o.data), m = st.manifest<RosterManifest>();
  if (!st.available || !m?.saves.length) stop(`this build carries no roster (${st.why ?? 'empty'})`);
  const s = m!.saves[0]!, out = {} as RosterFiles;
  for (const n of ROSTER_FILES) {
    const want = s.files[n]; if (!want) stop(`the roster in this build has no ${n}`);
    const b = st.read(path.join(s.dir, n));
    if (b.length !== want!.bytes || sha256(b) !== want!.sha256) stop(`the roster's ${n} does not match its manifest`);
    out[n] = b;
  }
  return out;
}
const rosterBackups = () => path.join(backupBase(), 'ps3-roster');

async function roster(o: Opts) {
  const { save } = loadBuild(), plain = rosterFiles(o);
  let ip = o.ps3;
  if (!ip && !o.args[0] && !o.yes) ip = (await ask('Get the roster save from the PS3 over FTP? Type its IP address, or Enter for a save copied to a USB stick: ')) || undefined;
  if (ip) { if (!IP.test(ip)) stop(`${ip} is not an IP address`); return rosterFtp({ ...o, ps3: ip }, plain, save); }
  let dir = o.args[0] ? path.resolve(o.args[0]) : null;
  if (!dir) {
    const found = findRosterSaves(TARGET.serial, [here()]);
    if (found.length === 1 && (o.yes || /^y|^$/i.test(await ask(`Found ${found[0]}. Put the ${TARGET.title} roster into it? [Y/n] `)))) dir = found[0]!;
    else if (found.length > 1 && !o.yes) { found.forEach((f, i) => say(`  ${i + 1}. ${f}`)); dir = found[Number(await ask('Which one? Number: ')) - 1] ?? null; }
    else if (!o.yes) {
      say(`In ${TARGET.title} on the PS3, save a roster (any name). Then XMB > Game > Saved Data Utility (PS3), find`);
      say(`the roster save, press Triangle > Copy to a USB stick, and plug the stick into this PC.`);
      const d = await ask(`Drag the save folder (${TARGET.serial}-ROSTER-...) here and press Enter: `);
      dir = d ? path.resolve(d) : null;
    }
  }
  if (!dir) stop('No roster save chosen.');
  if (!fs.existsSync(path.join(dir!, 'PARAM.PFD'))) stop(`Not a PS3 save folder (no PARAM.PFD): ${dir}`);
  const r = writeConsoleRoster(dir!, plain, save, TARGET.serial, rosterBackups());
  say(`Done: ${r.name} ("${r.subtitle}") now holds the ${TARGET.title} roster. The save as it was: ${r.backup}`);
  say('Copy it back: XMB > Game > Saved Data Utility (PS3) > USB device > the save > Copy (overwrite).');
  say(`Then in the game: Rosters > Load "${r.subtitle}", and start a dynasty from it.`);
}

async function rosterFtp(o: Opts, plain: RosterFiles, keys: SaveKeys) {
  const ip = await askIp(o);
  say('Quit the game to the XMB first (the game must not be running).');
  const ftp = await connect(ip), rem = new Remote(ftp);
  try {
    const users = (await rem.listDir('/dev_hdd0/home')).filter((e) => e.dir && /^\d{8}$/.test(e.name)).map((e) => e.name);
    const saves: { user: string; name: string }[] = [];
    for (const u of users) for (const e of await rem.listDir(remote.savedata(u))) if (e.dir && e.name.startsWith(`${TARGET.serial}-ROSTER`)) saves.push({ user: u, name: e.name });
    if (!saves.length) stop(`No ${TARGET.title} roster save on the PS3. In the game save a roster (any name), quit to the XMB, run this again.`);
    let pick = saves[0]!;
    if (saves.length > 1) {
      if (o.yes) stop(`Several roster saves on the PS3; run without --yes to choose:\n${saves.map((s) => `  ${s.user}/${s.name}`).join('\n')}`);
      saves.forEach((s, i) => say(`  ${i + 1}. user ${s.user}: ${s.name}`));
      const n = Number(await ask('Which one gets the roster? Number: ')); pick = saves[n - 1] ?? stop('No save chosen.');
    }
    const rdir = `${remote.savedata(pick.user)}/${pick.name}`, work = path.join(rosterBackups(), `ftp-${stampNow()}`, pick.name);
    fs.mkdirSync(work, { recursive: true });
    for (const e of await rem.listDir(rdir)) if (!e.dir) fs.writeFileSync(path.join(work, e.name), await ftp.download(`${rdir}/${e.name}`));
    const before = readFolder(work);
    const r = writeConsoleRoster(work, plain, keys, TARGET.serial, rosterBackups());
    const after = readFolder(work);
    const changed = Object.keys(after).filter((n) => !before[n] || !before[n]!.equals(after[n]!));
    // the protection file last: until it is written the old one still describes the old files
    for (const n of [...changed.filter((x) => x !== 'PARAM.PFD'), ...changed.filter((x) => x === 'PARAM.PFD')]) {
      await ftp.upload(after[n]!, `${rdir}/${n}`);
      if (await rem.sizeAfter(`${rdir}/${n}`) !== after[n]!.length) throw new Error(`${rdir}/${n} did not arrive whole; the save as it was is in ${r.backup}`);
    }
    say(`Done: ${pick.name} ("${r.subtitle}") on the PS3 now holds the ${TARGET.title} roster. The save as it was: ${r.backup}`);
    say(`In the game: Rosters > Load "${r.subtitle}", then start a dynasty from it.`);
  } finally { await ftp.close(); }
}

// ---- menu and main ---------------------------------------------------------------------------------------------------
function intro() {
  say(`${TARGET.title} PS3 installer ${version}: a ${ID.wordSentence} football mod for ${SOURCE.title} on a real PS3`);
  say('Fan project. Not affiliated with EA or the NCAA. No game files are included: it uses your own copy.');
  rule();
  say('- Only for a PS3 with HEN or custom firmware (CFW), with webMAN (or multiMAN/IRISMAN) to run game folders.');
  say(`- It needs your ${SOURCE.title} game folder and its 01.02 update EBOOT.BIN, and ${DATA_FOLDER}.zip next to this exe.`);
  say(`- ${TARGET.title} is a separate game (${TARGET.serial}) with its own saves; ${SOURCE.title} is not changed.`);
  rule();
}
export async function main(argv: string[]) {
  const o = parseArgs(argv);
  if (o.help) { say(HELP()); return; }
  if (o.cmd === 'check') { const { build: b } = loadBuild(); const f = o.args[0] ?? stop('usage: check <EBOOT.BIN>'); say(identifyEboot(fs.readFileSync(f), b).message); return; }
  intro();
  let cmd = o.cmd;
  if (!cmd && (o.yes || o.dryRun)) cmd = 'build';
  if (!cmd) {
    const built = fs.existsSync(layout(defaultOut(o)).game);
    say(`1. Build the ${TARGET.title} folder for the PS3${built ? ' (again: updates it)' : ''}`);
    say('2. Send it to the PS3 over FTP (webMAN)');
    say(`3. After the first start: send the uniforms to the PS3`);
    say('4. Put the 90-man roster into a roster save');
    const pick = (await ask(`Choose 1-4 [${built ? '2' : '1'}]: `)) || (built ? '2' : '1');
    cmd = ({ 1: 'build', 2: 'send', 3: 'dlc', 4: 'roster' } as Record<string, string>)[pick] ?? stop(`${pick}: choose 1 to 4`);
  }
  if (cmd === 'build') {
    await build(o);
    if (!o.dryRun && !o.yes && process.stdin.isTTY) {
      const ip = await ask('\nSend it to the PS3 over FTP now? Type the PS3\'s IP address, or Enter to copy it yourself: ');
      if (ip) { await send({ ...o, ps3: ip }); }
    }
  } else if (cmd === 'send') await send(o);
  else if (cmd === 'dlc') await dlc(o);
  else if (cmd === 'roster') await roster(o);
}

const holdWindow = async () => { if (inExe() && process.argv.length <= 2 && process.stdin.isTTY) { try { await ask('\nPress Enter to close.'); } catch { /* no console */ } } };
if (!process.env.PS3_INSTALLER_NO_MAIN) {
  main(process.argv.slice(2)).then(async () => { await holdWindow(); rl?.close(); }, async (e: unknown) => {
    console.error(`\n${e instanceof Stop ? e.message : e instanceof Error ? e.stack ?? e.message : String(e)}`);
    process.exitCode = 1;
    await holdWindow(); rl?.close();
  });
}
