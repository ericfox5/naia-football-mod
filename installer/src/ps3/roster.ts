// The division's 90-man roster put into a roster save that the division's game wrote on the user's PS3
// (<TITLE ID>-ROSTER-*): the save keeps its PARAM.SFO and every console/account hash in its PARAM.PFD; only USR-DATA
// (the roster) and HED-DATA are swapped, encrypted with the save's own file keys, and the PFD is signed again. Same
// steps as fcs-ps3-patcher src/roster.mjs (and d3-ps3-console d3-roster.mjs, used on the console 2026-12-02).
import fs from 'node:fs';
import path from 'node:path';
import { Pfd, type SaveKeys } from './pfd.ts';
import { readSfo } from '../sfo.ts';

export const ROSTER_FILES = ['USR-DATA', 'HED-DATA'] as const;
export type RosterFiles = Record<(typeof ROSTER_FILES)[number], Buffer>;

/** files: the save folder's files; roster: the plain roster files. Returns the files to write (PARAM.PFD, USR-DATA,
 *  HED-DATA), all read back and checked. */
export function makeConsoleRoster(files: Record<string, Buffer>, roster: RosterFiles, keys: SaveKeys, titleId: string) {
  for (const n of ['PARAM.SFO', 'PARAM.PFD', ...ROSTER_FILES]) if (!files[n]) throw new Error(`the save folder has no ${n}`);
  const sfo = readSfo(files['PARAM.SFO']!), dir = String(sfo.SAVEDATA_DIRECTORY ?? '');
  if (!dir.startsWith(`${titleId}-`)) throw new Error(`${dir || 'this save'} is not a save of this game (${titleId}-...). Save a roster in the mod's game on the PS3 first.`);
  if (!dir.startsWith(`${titleId}-ROSTER`)) throw new Error(`${dir} is not a roster save. Save a roster in the game first (it is named ${titleId}-ROSTER-...)`);
  if (sfo.RPCS3_BLIST !== undefined) throw new Error('this save was made by RPCS3, not by a PS3. Copy a roster save from your PS3 (see the guide)');
  const pfd = new Pfd(files['PARAM.PFD']!, keys), v = pfd.verify();
  if (!v.top || !v.bottom || v.badSignatures.length) throw new Error('the save\'s PARAM.PFD does not check out (damaged or not made by a PS3)');
  if (!pfd.entries().has('PARAM.SFO')) throw new Error('the save\'s PARAM.PFD lists no PARAM.SFO');
  for (const n of ROSTER_FILES) if (!pfd.fileHashOk(n, files[n]!)) throw new Error(`${n} does not match the save's PARAM.PFD (damaged copy?)`);
  if (pfd.decryptFile('USR-DATA', files['USR-DATA']!).toString('latin1', 0, 2) !== 'DB') throw new Error('USR-DATA does not decrypt to a roster database (wrong game key?)');
  const out: Record<string, Buffer> = {};
  for (const n of ROSTER_FILES) out[n] = pfd.replaceFile(n, roster[n]);
  out['PARAM.PFD'] = pfd.resign();
  const check = new Pfd(out['PARAM.PFD'], keys), cv = check.verify();
  if (!cv.top || !cv.bottom || cv.badSignatures.length) throw new Error('internal check failed: the new PARAM.PFD does not verify');
  for (const n of ROSTER_FILES) {
    if (!check.fileHashOk(n, out[n]!)) throw new Error(`internal check failed: ${n} hash`);
    if (!check.decryptFile(n, out[n]!).equals(roster[n])) throw new Error(`internal check failed: ${n} does not decrypt back`);
  }
  const a = new Pfd(files['PARAM.PFD']!, keys), i = a.entry('PARAM.SFO');
  if (!a.b.subarray(a.entryOffset(i), a.entryOffset(i) + 0x110).equals(check.b.subarray(check.entryOffset(i), check.entryOffset(i) + 0x110))) throw new Error('internal check failed: PARAM.SFO entry changed');
  return { files: out, name: dir, subtitle: String(sfo.SUB_TITLE ?? '') };
}

export function readFolder(dir: string): Record<string, Buffer> {
  const files: Record<string, Buffer> = {};
  for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n); if (fs.statSync(p).isFile()) files[n] = fs.readFileSync(p); }
  return files;
}
const stamp = () => { const d = new Date(), t = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${t(d.getMonth() + 1)}-${t(d.getDate())}_${t(d.getHours())}-${t(d.getMinutes())}-${t(d.getSeconds())}`; };

/** Swaps the roster into the save folder in place; the folder as it was goes to backupRoot/<stamp>/<name> first. */
export function writeConsoleRoster(dir: string, roster: RosterFiles, keys: SaveKeys, titleId: string, backupRoot: string) {
  const files = readFolder(dir);
  const r = makeConsoleRoster(files, roster, keys, titleId);
  const backup = path.join(backupRoot, stamp(), path.basename(dir));
  fs.mkdirSync(backup, { recursive: true });
  for (const [n, b] of Object.entries(files)) { fs.writeFileSync(path.join(backup, n), b, { flag: 'wx' }); if (!fs.readFileSync(path.join(backup, n)).equals(b)) throw new Error('backup copy failed'); }
  for (const [n, b] of Object.entries(r.files)) { const tmp = path.join(dir, `${n}.new`); fs.writeFileSync(tmp, b); fs.renameSync(tmp, path.join(dir, n)); }
  for (const [n, b] of Object.entries(r.files)) if (!fs.readFileSync(path.join(dir, n)).equals(b)) throw new Error(`${n} did not write correctly; the original is in ${backup}`);
  return { name: r.name, subtitle: r.subtitle, backup };
}

/** Roster saves of this game on USB sticks / card readers (X:\PS3\SAVEDATA\<ID>-ROSTER-*) and in the given folders. */
export function findRosterSaves(titleId: string, extraDirs: string[] = []): string[] {
  const roots: string[] = [];
  if (process.platform === 'win32') for (const l of 'DEFGHIJKLMNOPQRSTUVWXYZ') roots.push(`${l}:\\PS3\\SAVEDATA`);
  for (const d of extraDirs) { roots.push(d); roots.push(path.join(d, 'PS3', 'SAVEDATA')); }
  const out: string[] = [], re = new RegExp(`^${titleId}-ROSTER`, 'i');
  for (const r of roots) {
    let names: string[]; try { names = fs.readdirSync(r); } catch { continue; }
    for (const n of names) if (re.test(n) && fs.existsSync(path.join(r, n, 'PARAM.PFD'))) out.push(path.join(r, n));
  }
  return [...new Set(out.map((p) => path.resolve(p)))];
}
