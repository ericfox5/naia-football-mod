// <division>-Football-Setup.exe, the window: the installer as a wizard (Welcome, Destination, Install, Finish). It asks
// for the RPCS3 folder and the folder for the copy (and for the data zip when that is not next to the exe), then runs
// the command-line installer (main.ts) as a second copy of this exe with --rpcs3 / --dest / --data / --yes and shows
// its output. The Destination page's checks are main.ts's own --dry-run, read up to its plan. Nothing is installed
// from this file. The window itself is installer/wizard (host.ts, shell/).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sea from 'node:sea';
import { SOURCE, TARGET } from './constants.ts';
import { ENGINE, ID } from './division.ts';
import { downloadHome, loadManifest, readInPlace, updateFrom } from './engine.ts';
import { findGame } from './games-yml.ts';
import { DATA_FOLDER, store } from './payload.ts';
import { findRpcs3, locate, type Source } from './rpcs3.ts';
import { runWizard, type CreditItem, type Check, type Driver, type EngineResult, type Finish, type Progress, type Question, type Values } from '../wizard/host.ts';

const clean = (v: string | undefined) => (v ?? '').trim().replace(/^"(.*)"$/, '$1');
/** the large payloads (uniforms, fields) are not in the exe: are they where the installer will look? */
const dataMissing = (data: string) => !ENGINE && ['uniforms', 'fields'].some((step) => { const st = store(step, data || undefined); return !st.available && /were not found/.test(st.why ?? ''); });
/** the command-line installer's messages name its flags; on a page with fields they are not needed */
const plain = (msg: string) => msg
  .replace(/^no rpcs3\.exe in .*$/m, 'There is no rpcs3.exe in that folder. Choose the folder RPCS3 is installed in.')
  .replace(/^(.*\(BLUS31159\) is not in ).*$/m, `${SOURCE.title} is not in this RPCS3's game list. Add the game in RPCS3 first, then try again.`)
  .replace(/ Run again with --rpcs3 <your RPCS3 folder>\./, '')
  .replace(/ or choose another folder with --dest\./, ' or choose another folder.')
  .replace(/ To install somewhere else, run again with --dest <folder>\./, '')
  .trim();
const errorText = (r: EngineResult) => { const lines = r.errors.map((l) => l.trimEnd()).filter((l) => l.trim() && !/^\s+at /.test(l)); return plain(lines.join('\n').replace(/^Error: /, '')) || 'The installer stopped unexpectedly.'; };

let autoDest = '', step = 0, steps = 16, stepTitle = '', destShown = '';
// the one-file installer: what the last check found (plan), and what the running install has said so far
let planSeen: 'fresh' | 'update' | 'repair' = 'fresh', installedSeen = false, leagueOnly = false, ranUpdate = false;
let share = 0, pastSafe = false, dlHeading = false, dlDir = '';
// share of the bar: the two copy steps are nearly all of the time (an engine build: check, game folder, game data)
const base = (n: number) => (ENGINE ? [0, 0, 0.12, 0.85, 0.97, 0.98, 0.99, 1][Math.min(n, 7)]! : n <= 1 ? 0 : n === 2 ? 0.55 : 0.65 + (0.35 * (n - 3)) / Math.max(1, steps - 2));
/** the last step that only writes new files, each finished by a rename: stopping up to here loses nothing */
let onlineOnly = false, placedSeen = false, joinAs = ''; // the online league option (ENGINE.online): a join code was pasted
const LEAGUE_SITE = ENGINE?.online?.site ?? '';
let undoing = false; // the Destination page's answer: put the replaced game back instead of installing
const LAST_SAFE = ENGINE ? (updateFrom() ? 3 : 4) : 2; // a small update has no roster step
/** a small update (engine.ts updateFrom): the version it updates from; its pages say "update", not "install" */
const UPD = ENGINE ? updateFrom() : null;
/** the one-file installer's list of downloads (download.ts, written into the exe by build.mjs); null in a build
 *  whose data files go next to the exe */
const MAN = ENGINE && !UPD ? loadManifest() : null;
/** the first question, "do you already have it installed?"; a separate small-update exe has its answer built in */
const HAVE = !UPD;
const T = TARGET.title;
const size = (n: number) => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 2 ** 20))} MB`);
const FULL = MAN ? MAN.data.parts.reduce((a, p) => a + p.size, 0) : 0;
const num = (v: string) => Number(v.replace(/,/g, ''));
/** the bar's first half is the download, when there is one */
const DL_SHARE = 0.5;
// RPCS3 folders with the game, looked for once (the first question's preselection and the Destination page's default)
let found: Source[] | null = null;
const sources = (): Source[] => {
  if (!found) {
    const under = process.env.INSTALLER_WIZARD_ONLY_UNDER ? path.resolve(process.env.INSTALLER_WIZARD_ONLY_UNDER) : null; // a test run looks only at its scratch folder
    found = findRpcs3().filter((d) => { if (!under) return true; const r = path.relative(under, d); return !r.startsWith('..') && !path.isAbsolute(r); }).map(locate).filter((x): x is Source => !('error' in x));
  }
  return found;
};
/** Is the mod in this RPCS3? The same signs the command-line installer goes by (read-only). */
function installedIn(src: Source): boolean {
  if (ENGINE?.inPlace) { const st = readInPlace(); return !!st && fs.existsSync(path.join(st.dest, 'PS3_GAME')); }
  let listed: string | null = null; try { listed = findGame(fs.readFileSync(src.gamesYml, 'utf8'), TARGET.serial); } catch { /* no game list */ }
  return (!!listed && fs.existsSync(path.join(listed, 'PS3_GAME'))) || fs.existsSync(path.join(src.hdd0, 'game', TARGET.serial));
}
const exeDir = (): string => { try { return sea.isSea() ? path.dirname(process.execPath) : ''; } catch { return ''; } };
const INSTALL_PAGE = { heading: UPD ? `Updating ${T}` : `Installing ${T}`, body: [UPD ? 'Checking your files and writing the new ones takes a minute or two. Keep RPCS3 closed until this is done.' : ENGINE ? 'Checking your files and building the game takes several minutes. Keep RPCS3 closed until this is done.' : 'Copying the game takes a few minutes. Keep RPCS3 closed until this is done.'] };
const UPDATE_PAGE = { heading: `Updating ${T}`, body: ['Checking your files and writing the new ones takes a few minutes. Keep RPCS3 closed until this is done.'] };
const REPAIR_PAGE = { heading: `Repairing ${T}`, body: ['Every file is checked, and what is missing or damaged is written again. This takes several minutes. Keep RPCS3 closed until this is done.'] };
const willUpdate = (v: Values) => !!MAN && planSeen === 'update' && v['answer-how'] !== 'no';
const pageFor = (v: Values) => (willUpdate(v) ? UPDATE_PAGE : MAN && installedSeen ? REPAIR_PAGE : INSTALL_PAGE);

const driver: Driver = {
  title: `${TARGET.title} Installer`,
  welcome: {
    heading: `Welcome to the ${TARGET.title} Installer`,
    // short on purpose (Eric, 2026-12-09): no credit paragraphs; the one credit is the line under the text
    body: UPD ? [`This updates ${T} ${UPD} to this version, writing only the files that changed.`, `${T} ${UPD} must already be installed; for a first install, use the full installer. Your ${SOURCE.title} is not changed.`] : [
      `This installs ${T} on your computer, or updates it if you already have it.${MAN ? ` It downloads about ${size(FULL)} from GitHub for a first install, much less for an update.` : ''}`,
      ENGINE?.inPlace ? `It builds ${T} from your ${SOURCE.title} (PS3, update 1.02) with ${ENGINE.requires ?? 'its mod'} installed, and takes that game's place in RPCS3. Everything it replaces is backed up and can be put back.`
        : ENGINE ? `${T} is a separate game in RPCS3, built from your ${SOURCE.title} (PS3, update 1.02). Your ${SOURCE.title} is not changed.`
        : `It copies your ${SOURCE.title} (PS3, update 1.02) in RPCS3 and turns the copy into ${T}. Your original game is not changed.`,
      ...(ENGINE?.online ? [`Online leagues are optional: sign up at ${LEAGUE_SITE} and paste your join code on the Destination page, or leave it empty to play offline.`] : []),
      ...(ENGINE?.onlineHold ? [ENGINE.onlineHold] : []),
    ],
    // engine builds run on Fang's 14Forever engine
    ...(ENGINE ? { credits: [
      ['Engine & UI work by', ['pic', 'fang.png', 'circle'], ['b', 'Fang']],
      ...(ENGINE.extraCredit ? [ENGINE.extraCredit] : []),
    ] as CreditItem[][] } : {}),
  },
  ...(HAVE ? {
    have: {
      id: 'have', step: 'New or update', heading: `Do you already have ${T} installed?`,
      body: ['Pick the answer for this computer. The installer checks it on the next page, so a wrong guess does no harm.'],
      choices: [
        { id: 'fresh', label: 'No, this is a fresh install', detail: MAN ? `The installer downloads the game data (about ${size(FULL)}) and installs ${T}.` : `The installer installs ${T}.` },
        { id: 'update', label: 'Yes, update my install', detail: MAN ? `The installer downloads only what changed since your version and brings your ${T} up to date. Your saves are kept.` : `The installer brings your ${T} up to date. Your saves are kept.` },
      ],
      detect() {
        const all = sources(), at = all.find(installedIn);
        if (at) return { choice: 'update', note: `The installer found ${T} on this computer (RPCS3 in ${at.rpcs3}), so "Yes" is picked for you.` };
        return all.length ? { choice: 'fresh', note: `The installer did not find ${T} on this computer, so "No" is picked for you.` } : { choice: 'fresh', note: 'The installer did not find RPCS3 by itself. You choose its folder on the next page.' };
      },
    },
    destFor: (values: Values) => (values.have === 'update' ? { heading: 'Choose your RPCS3 folder', body: [`Close RPCS3 before you continue. The installer looks for your ${T} in this RPCS3.`], nextLabel: 'Update' } : null),
  } : {}),
  dest: { heading: UPD ? 'Choose your RPCS3 folder' : 'Choose where to install', body: ['Close RPCS3 before you continue.'], nextLabel: UPD ? 'Update' : 'Install' },
  fields() {
    const found = sources()[0];
    return [
      { id: 'rpcs3', label: 'RPCS3 folder (the one with rpcs3.exe)', kind: 'folder', value: found ? found.rpcs3 : '', browseTitle: 'Choose your RPCS3 folder (the one with rpcs3.exe)' },
      // an in-place install has no folder to choose on this page: the installer puts the game folder next to the
      // original game's folder (the command line's --dest still names another one)
      ...(ENGINE?.inPlace ? [] : [{ id: 'dest', label: `Folder for ${TARGET.title}`, kind: 'folder' as const, value: '', browseTitle: `Choose the folder ${TARGET.title} is installed in` }]),
      ...(ENGINE?.online ? [{ id: 'code', label: 'League join code (optional)', kind: 'secret' as const, inline: true, hint: `Leave this empty to play offline. To play in a league, sign up at ${LEAGUE_SITE} and paste the join code from your account page. What you paste stays hidden.` }] : []),
      ...(MAN ? [{ id: 'data', label: 'Download folder', kind: 'folder' as const, inline: true, value: downloadHome() ?? exeDir(), browseTitle: 'Choose a folder for the downloaded game data (or the folder the data files are already in)', hint: `The game data is downloaded into this folder and checked there. If the data files (${MAN.data.parts[0]!.name} ...) are already in it, they are used and nothing is downloaded again.` }] : []),
      ...(dataMissing('') ? [{ id: 'data', label: `${ID.dataZip} (uniforms and fields; it came with the installer)`, kind: 'file' as const, value: '', browseTitle: `Choose ${ID.dataZip}`, filter: `${ID.dataZip}|*.zip` }] : []),
    ];
  },
  async check(values, tools): Promise<Check> {
    const rpcs3 = clean(values.rpcs3), data = clean(values.data);
    // a folder this page filled in itself is not a choice: the installer works it out again for another RPCS3
    const dest = clean(values.dest) === autoDest ? '' : clean(values.dest);
    if (!rpcs3) return { ok: false, status: { kind: 'warn', text: 'Choose your RPCS3 folder (the one with rpcs3.exe).' } };
    const mode = HAVE ? (values.have === 'update' ? 'update' : 'fresh') : null; // the first page's answer
    // with a list of downloads the dry run also says which small update fits what is installed (--update)
    const r = await tools.engine(['--dry-run', '--rpcs3', rpcs3, ...(dest ? ['--dest', dest] : []), ...(data ? ['--data', data] : []), ...(MAN ? ['--update'] : [])], { until: (l) => /^Plan:/.test(l) });
    const get = (label: string) => r.lines.map((l) => new RegExp(`^\\s*${label}:\\s+(.*)$`).exec(l)?.[1]).find((v) => v !== undefined)?.trim() ?? '';
    const info: [string, string][] = [];
    if (get(SOURCE.title)) info.push([SOURCE.title, get(SOURCE.title)]);
    if (get('Game files')) info.push(['Game files', get('Game files')]);
    if (r.code !== 0) return { ok: false, info, status: { kind: 'error', text: errorText(r) } };
    const folder = get('Game folder'), fill: Values = {};
    if (!dest && folder) { autoDest = folder; fill.dest = folder; }
    if (get('Disk space')) info.push(['Disk space', get('Disk space')]);
    const needs = r.lines.map((l) => /^NOTE: needs the (?:game|data) files: (.*)$/.exec(l)?.[1]).find((v) => v !== undefined);
    if (needs) return { ok: false, info, values: fill, status: { kind: 'error', text: plain(needs) } };
    if (r.lines.some((l) => /^NOTE: RPCS3 is running/.test(l))) return { ok: false, info, values: fill, status: { kind: 'error', text: 'RPCS3 is running. Close RPCS3 (all its windows), then press Install.' } };
    const questions: Question[] = [], existing = r.lines.some((l) => /^NOTE: .* is already installed/.test(l)), noData = dataMissing(data);
    const placed = r.lines.some((l) => /^NOTE: installed in place: /.test(l));
    if (placed) {
      questions.length = 0; // the update question is this one's first answer
      questions.push({ id: 'mode', text: `${TARGET.title} is installed in this RPCS3. What do you want to do?`, detail: `Update or repair writes only what is missing or changed. Restore puts back ${ENGINE?.requires ?? SOURCE.title}: the game files that were replaced, your earlier saves and the game list.`, yes: 'Update or repair', no: 'Restore', noContinues: true });
      questions.push({ when: (v) => v['answer-mode'] === 'no', text: `Restore ${ENGINE?.requires ?? SOURCE.title}?`, detail: `${TARGET.title} is taken out of RPCS3\'s game list and everything it replaced is put back. Saves made with ${TARGET.title} are moved to the backups folder, not deleted. The ${TARGET.title} game folder stays on disk; you can delete it afterwards.`, yes: 'Restore', no: 'Cancel', defaultNo: true });
    }
    const place = r.lines.map((l) => /^NOTE: in place: (.*)$/.exec(l)?.[1]).find((v) => v !== undefined);
    if (place) questions.push({ text: `Replace ${ENGINE?.requires ?? SOURCE.title} with ${TARGET.title}?`, detail: plain(place).replace(/Running this installer with --undo puts everything back\./, 'You can put everything back later: run this installer from a command prompt with --undo.'), yes: 'Replace', no: 'Cancel', defaultNo: true });
    // the first page's answer against what is there. With a list of downloads: not installed = a fresh install;
    // installed = the small update that fits, or (none fits, or nothing to update) a repair with the full data
    const note = (rx: RegExp) => r.lines.map((l) => rx.exec(l)).find((m) => m) ?? null;
    const installed = existing || placed, upd = MAN ? note(/^NOTE: update: (none|current|pack|repair): (.*)$/) : null, kind = upd?.[1] ?? '';
    const dln = MAN ? note(/^NOTE: download: (\d+) files, (\d+) bytes, /) : null, dlBytes = dln ? Number(dln[2]) : 0;
    const dlWords = (n: number) => (n ? `${size(n)} is downloaded first` : 'nothing needs downloading, the game data is already on this computer');
    const saves = `Your saves are kept.${ENGINE?.repairSaves ? ' A dynasty save from an earlier version is updated to work with this one, after a copy of it is made.' : ''}`;
    const going = (v: Values) => v['answer-mode'] !== 'no'; // not a restore
    const notHere: Question = { text: `${T} was not found in this RPCS3. Install it now?`, detail: `You chose to update, but there is no ${T} in this RPCS3 folder. If it is installed in another RPCS3 folder, press Cancel and choose that folder. Otherwise this is a fresh install${MAN ? `: ${dlWords(dlBytes)}` : ''}.`, yes: 'Fresh install', no: 'Cancel', defaultNo: true };
    installedSeen = installed; planSeen = !installed ? 'fresh' : MAN && kind !== 'pack' ? 'repair' : 'update';
    if (MAN && !installed) { if (mode === 'update') questions.push(notHere); }
    else if (MAN && kind === 'pack') {
      // the user said "fresh install" (or was not asked): the choice between the small update and a repair is theirs
      if (mode !== 'update') {
        questions.push({ id: 'how', when: going, text: `${T} is already installed in this RPCS3. What do you want to do?`, detail: `Nothing is installed twice. Update brings it up to date: ${dlWords(dlBytes)}. Repair checks every file and writes again what is missing or damaged; it needs the full game data (${size(FULL)}), which is downloaded first unless it is already in the download folder. ${saves}`, yes: 'Update', no: 'Repair', noContinues: true });
        questions.push({ when: (v) => going(v) && v['answer-how'] === 'no', text: `Repair ${T}?`, detail: `Every file is checked and what is missing or damaged is written again. The full game data (${size(FULL)}) is downloaded first unless it is already in the download folder.`, yes: 'Repair', no: 'Cancel', defaultNo: true });
      }
    } else if (MAN && kind === 'current') questions.push({ when: going, text: `${T} is already up to date. Check and repair it anyway?`, detail: `There is nothing to update. A repair checks every file and writes again what is missing or damaged; ${dlWords(dlBytes)}. ${saves}`, yes: 'Repair', no: 'Cancel', defaultNo: true });
    else if (MAN) questions.push({ when: going, text: `This ${T} cannot be brought up to date with the small update. Repair it instead?`, detail: `The reason: ${upd?.[2] ?? 'its files could not be read'}. A repair writes again every file that is missing or from another version; ${dlWords(dlBytes)}. ${saves}`, yes: 'Repair', no: 'Cancel' });
    else if (!installed && mode === 'update') questions.push(notHere);
    if (noData) questions.push({ text: `${ID.dataZip} was not found. Install without the uniforms and painted fields?`, detail: `Put ${ID.dataZip} (or the ${DATA_FOLDER} folder) next to the installer, or choose it on this page. Without it the teams get no ${TARGET.title} uniforms or fields.`, yes: 'Install without', no: 'Cancel', defaultNo: true });
    if (!MAN && existing && !placed && mode !== 'update') questions.push({ text: `${TARGET.title} is already installed in that folder. Update it?`, detail: `Only what is missing or changed is written. Your saves are kept.${ENGINE?.repairSaves ? ' A dynasty save from an earlier version is updated to work with this one, after a copy of it is made.' : ''}`, yes: 'Update', no: 'Cancel' });
    // the online league option: whose join code this is, asked from the league part (it reads the code from its input)
    // installed and a join code: only the league is set up, unless a small update is waiting (then both are done)
    const code = (values.code ?? '').trim(); placedSeen = placed; leagueOnly = placed && !(MAN && kind === 'pack'); joinAs = '';
    if (ENGINE?.online && code) {
      const w = await tools.engine(['league', 'whoami', '--code', '-'], { stdin: `${code}\n` });
      const val = (k: string) => w.lines.map((l) => (l.startsWith(`${k}: `) ? l.slice(k.length + 2).trim() : undefined)).find((v) => v !== undefined) ?? '';
      if (val('PROBLEM') || !val('IDENTITY')) return { ok: false, info, values: fill, status: { kind: 'error', text: val('PROBLEM') || 'That join code could not be read. Copy it again from your account page, or clear the field to play offline.' } };
      joinAs = val('IDENTITY');
      if (leagueOnly) questions.length = 0; // the game is installed: only the league is set up
      if (val('CHANGE') !== 'same') questions.push({ text: `This sets the game on this PC up to play online as ${val('IDENTITY')}. Is ${val('ONLINE-ID')} your own account on ${LEAGUE_SITE}?`, detail: [val('RULE'), val('CHANGE-LINE')].filter(Boolean).join(' '), yes: val('CHANGE') === 'different' ? 'Replace and join' : 'Yes, join', no: 'Cancel', defaultNo: val('CHANGE') === 'different' });
    }
    const onlineSet = !!ENGINE?.online && r.lines.some((l) => /^NOTE: online league: set up/.test(l));
    destShown = folder || dest;
    if (MAN && (upd || dln)) info.push(['Download', dlBytes ? `${size(dlBytes)} from GitHub; it can be stopped and continued` : 'nothing, the game data is already on this computer']);
    const nextLabel = !HAVE ? undefined : planSeen === 'update' ? 'Update' : installed ? 'Repair' : 'Install';
    if (joinAs) return { ok: true, info, values: fill, questions, ...(leagueOnly ? {} : { nextLabel }), status: { kind: 'ok', text: leagueOnly ? `${TARGET.title} is installed. Ready to set it up for the online league as ${joinAs}.` : placed ? `Ready to update ${TARGET.title} and to set it up for the online league as ${joinAs}.` : `Ready to install and to join the online league as ${joinAs}.` } };
    const lost = mode === 'update' && !installed, noFit = !!MAN && installed && kind === 'repair';
    const text = noData ? `${ID.dataZip} was not found next to the installer: choose it below, or the uniforms and painted fields are left out.`
      : lost ? `${T} was not found in this RPCS3. Choose the RPCS3 folder it is installed in, or go on and install it fresh.`
      : MAN && installed && kind === 'pack' ? `${mode === 'update' ? '' : `${T} is already installed here. `}Ready to update: ${dlBytes ? `${size(dlBytes)} to download` : 'the update is already downloaded'}.`
      : MAN && installed && kind === 'current' ? `${T} here is up to date: there is nothing to update.`
      : noFit ? `${T} is installed here, but the small update does not fit it. It can be repaired.`
      : existing || placed ? `${TARGET.title} is already installed there${onlineSet ? ', with the online league set up' : ''}. Installing again updates it.`
        : r.lines.some((l) => /^NOTE: could not check whether RPCS3 is running/.test(l)) ? 'Ready to install. Make sure RPCS3 is closed.'
          : ENGINE?.inPlace ? `Ready to install. ${TARGET.title} takes the place of ${ENGINE.requires ?? SOURCE.title}; what it replaces is backed up.`
            : `Ready to install. ${TARGET.title} becomes a separate game; ${SOURCE.title} is not changed.`;
    return { ok: true, info, values: fill, questions, nextLabel, status: { kind: noData || lost || noFit ? 'warn' : 'ok', text } };
  },
  install: INSTALL_PAGE,
  installFor: (values) => ENGINE?.online && leagueOnly && (values.code ?? '').trim() ? { heading: 'Setting up the online league', body: ['Your sign-in and the network settings for the league are written. Keep RPCS3 closed until this is done.'] } : values['answer-mode'] === 'no' ? { heading: `Restoring ${ENGINE?.requires ?? SOURCE.title}`, body: ['The files that were replaced, your earlier saves and the game list are put back. Keep RPCS3 closed until this is done.'] } : pageFor(values) === INSTALL_PAGE ? null : pageFor(values),
  run(values) {
    step = 0; stepTitle = ''; destShown = clean(values.dest) || destShown;
    share = 0; pastSafe = false; dlHeading = false; dlDir = ''; ranUpdate = willUpdate(values);
    // the one-file installer: the data files that are missing are downloaded first; --update = the small update
    const how = MAN ? [...(ranUpdate ? ['--update'] : []), '--download'] : [];
    // INSTALLER_WIZARD_ENGINE_ARGS: more flags for the command-line installer, for test runs (--resume --from-step 14)
    const extra = (process.env.INSTALLER_WIZARD_ENGINE_ARGS ?? '').split(' ').filter(Boolean);
    undoing = values['answer-mode'] === 'no';
    if (undoing) return { args: ['--undo', '--rpcs3', clean(values.rpcs3)] };
    // the join code goes to the installer on its standard input (--code -), never on a command line
    const code = ENGINE?.online ? (values.code ?? '').trim() : ''; onlineOnly = !!code && placedSeen && leagueOnly;
    if (onlineOnly) return { args: ['--online-only', '--rpcs3', clean(values.rpcs3), '--code', '-', '--yes'], stdin: `${code}\n` };
    if (code) return { args: ['--rpcs3', clean(values.rpcs3), ...(clean(values.dest) ? ['--dest', clean(values.dest)] : []), ...(clean(values.data) ? ['--data', clean(values.data)] : []), ...how, '--code', '-', '--yes', ...extra], stdin: `${code}\n` };
    return { args: ['--rpcs3', clean(values.rpcs3), ...(clean(values.dest) ? ['--dest', clean(values.dest)] : []), ...(clean(values.data) ? ['--data', clean(values.data)] : []), ...how, '--yes', ...extra] };
  },
  onLine(line) {
    // the download before the first step (download.ts): its own heading, the bar's first half, always stoppable
    const to = step === 0 ? /^Downloading the game data from GitHub: .*?, to (.*)$/.exec(line) : null;
    if (to) { dlDir = to[1]!; dlHeading = true; share = DL_SHARE; return { heading: 'Downloading the game data', body: [`The game data for ${T} comes from GitHub. You can stop at any time: what is downloaded is kept, and the next run continues from there. Nothing is installed until every file is complete and checked.`], step: 'Connecting to GitHub…', line: '', cancellable: true }; }
    const g = step === 0 ? /^\s*\[(download|verify)\] file (\d+)\/(\d+) \S+: ([\d,]+) \/ ([\d,]+) MB(?:, ([\d.]+ MB\/s))?(?:, (.+) left)?$/.exec(line) : null;
    if (g) {
      const done = num(g[4]!), all = num(g[5]!), files = `file ${g[2]} of ${g[3]}`;
      if (g[1] === 'verify') return { step: `Checking the game data that is already here: ${files}`, line: `${g[4]} of ${g[5]} MB checked`, cancellable: true };
      return { step: `Downloading the game data: ${files}`, value: share * (all ? done / all : 1), line: `${g[4]} of ${g[5]} MB${g[6] ? ` · ${g[6]}` : ''}${g[7] ? ` · about ${g[7]} left` : ''}`, cancellable: true };
    }
    const at = (n: number) => share + (1 - share) * base(n);
    const s = /^\[(\d+)\/(\d+)\] (.+)$/.exec(line);
    if (s) {
      step = Number(s[1]); steps = Number(s[2]); stepTitle = s[3]!;
      if (/^Add the copy/.test(stepTitle)) pastSafe = true; // an engine build: from the game-list step on, nothing is stopped half-way
      const back: Progress = dlHeading ? { heading: (ranUpdate ? UPDATE_PAGE : MAN && installedSeen ? REPAIR_PAGE : INSTALL_PAGE).heading, body: (ranUpdate ? UPDATE_PAGE : MAN && installedSeen ? REPAIR_PAGE : INSTALL_PAGE).body } : {}; dlHeading = false;
      return { ...back, step: `Step ${step} of ${steps}: ${stepTitle}`, value: at(step), line: '', cancellable: MAN ? !pastSafe : step <= LAST_SAFE };
    }
    const c = step >= 1 && (MAN ? !pastSafe : step <= LAST_SAFE) ? /^\s+([\d,]+) \/ ([\d,]+) MB$/.exec(line) : null;
    if (c) { const done = Number(c[1]!.replace(/,/g, '')), all = Number(c[2]!.replace(/,/g, '')); return { value: at(step) + (at(step + 1) - at(step)) * (all ? done / all : 1), line: `${c[1]} of ${c[2]} MB ${ENGINE ? (step === 1 ? 'checked' : 'written') : 'copied'}` }; }
    return null;
  },
  stopQuestion: { text: 'Stop the installation?', detail: 'It stops where it is. Nothing in your original game or in RPCS3 has been changed yet, and running the installer again continues from there.', yes: 'Stop', no: 'Continue', defaultNo: true },
  cannotStop: ENGINE ? 'The game is built and the installer is now adding it to RPCS3. This takes a moment and cannot be stopped half-way; please wait for it to finish.' : `The copy is done and the installer is now changing the copy's files. This part takes a minute or two and cannot be stopped half-way; please wait for it to finish.`,
  finish(r): Finish {
    const out = r.lines.map((l) => l.trimEnd());
    if (undoing) return r.code === 0 && out.some((l) => /^Done\. /.test(l)) ? { ok: true, heading: `${ENGINE?.requires ?? SOURCE.title} is restored`.replace(/^the /, 'The '), body: ['The game files, your earlier saves and RPCS3\'s game list are as they were before ' + TARGET.title + ' was installed.', ...out.filter((l) => /^\s+(game data|saves|game list): /.test(l) || /^Done\. /.test(l)).map((l) => l.trim().replace(/^Done\. /, ''))] } : { ok: false, heading: 'The restore did not finish', body: [errorText(r), 'Fix this, then start the installer again and choose to restore once more.'] };
    // stopped or failed while downloading: nothing was installed, and the download continues next time
    if (step === 0 && share && r.stopped) return { ok: false, heading: 'Download stopped', body: ['The download was stopped. Nothing was installed or changed.', `What was downloaded so far is kept in ${dlDir || 'the download folder'}. Start the installer again and it continues from there.`] };
    if (step === 0 && r.code !== 0 && /^The download did not finish/.test(errorText(r))) return { ok: false, heading: 'The download did not finish', body: [...errorText(r).split('\n').map((l) => l.trim()).filter(Boolean), 'Nothing was installed or changed.'] };
    if (r.stopped) return { ok: false, heading: 'Installation stopped', body: [`The installation was stopped before it finished. Your ${SOURCE.title} and your RPCS3 settings were not changed.`, `What was written so far is in ${destShown || 'the folder you chose'}. Run the installer again to continue, or delete that folder.`] };
    if (r.code !== 0) {
      const msg = errorText(r), refused = /^Stopped at step \d+: ([\s\S]*?)(\nFix that, then run the installer again.*)?$/.exec(msg);
      return {
        ok: false, heading: 'The installation did not finish',
        body: [step ? `It stopped at step ${step} of ${steps}: ${stepTitle}.` : 'It stopped before the first step.', (refused ? refused[1]! : msg).trim(), `Your ${SOURCE.title} was not changed. Fix this, then run the installer again: it continues where it stopped.`],
      };
    }
    const at = out.findIndex((l) => /^Differences from the game files/.test(l)), notes: string[] = [];
    // the online league step's own words: who the game signs in as, and anything that is not ready
    const league = out.map((l) => l.trim()), signedIn = league.find((l) => /the game signs in as /.test(l)), notReady = league.filter((l) => /NOT READY|NOT done|NOT changed|could not/.test(l));
    if (onlineOnly) return notReady.length || !signedIn ? { ok: false, heading: 'Not ready to play online yet', body: ['Your sign-in is written, but something still needs fixing. Run this installer again with your join code afterwards.'], notes: notReady.slice(0, 12) }
      : { ok: true, heading: 'The online league is set up', body: [`Start RPCS3 and ${TARGET.title} and choose Online Dynasty. There is no PSN or RPCN sign-in: ${signedIn.replace(/^.*(the game signs in as )/, '$1')}`, 'The first start after this takes a few minutes longer than usual.'] };
    if (signedIn) notes.push(`Online league: ${signedIn.replace(/^.*(the game signs in as )/, '$1')}`);
    notes.push(...notReady);
    for (const l of out) { const m = /^\s+nothing to install: (.*)$/.exec(l); if (m) notes.push(m[1]!); }
    for (const l of out) { const m = /^\s+(Downloaded files: .*)$/.exec(l); if (m) notes.push(m[1]!); } // where the download is, and that it may be deleted
    // dynasty saves of an earlier version (save-repair.ts): what was done to each, and where the copy is
    for (const l of out) { const m = /^\s+\S+-DYNASTY-(\S+): ((?:updated for this version|left as it is) .*)$/.exec(l); if (m) notes.push(`Dynasty save "${m[1]}": ${m[2]!.replace(/; COCH \d+ -> \d+[^)]*\)/, ')')}`); }
    for (let i = at + 1; at >= 0 && i < out.length && /^\s+- /.test(out[i]!); i++) notes.push(out[i]!.replace(/^\s+- /, ''));
    return {
      ok: true, heading: UPD || ranUpdate ? `${TARGET.title} is updated` : MAN && installedSeen ? `${TARGET.title} is checked and repaired` : `${TARGET.title} is installed`,
      body: ENGINE?.inPlace ? [`Open RPCS3 and start the game: ${TARGET.title} is where ${ENGINE.requires ?? SOURCE.title} was in the game list.`, 'Everything that was replaced, and your earlier saves, are kept. To go back, start this installer again and choose "Restore".', ...(notes.length ? ['Notes from the install:'] : [])] : [UPD || ranUpdate || (MAN && installedSeen) ? `Open RPCS3 and start ${TARGET.title} from the game list.` : `Open RPCS3: "${TARGET.title}" is in the game list. Double-click it to play.`, `Your ${SOURCE.title} and its saves were not changed.`, ...(notes.length ? ['Notes from the install:'] : [])],
      notes: [...new Set(notes)].slice(0, 20),
    };
  },
};

/** the driver itself, for the tests (test/wizard-check.ts asks its check() what it would do) */
export const DRIVER = driver;
export const start = (): void => { void runWizard(driver, { spawn }).then((code) => { process.exitCode = code; }, () => { process.exitCode = 1; }); };
