// Finding RPCS3 and the user's NCAA Football 14 in it. Read-only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findGame } from './games-yml.ts';
import { SOURCE } from './constants.ts';
import { readSfo } from './sfo.ts';

export const isRpcs3Dir = (d: string) => !!d && fs.existsSync(path.join(d, 'rpcs3.exe'));
const readText = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

/** games.yml sits in the RPCS3 folder (0.0.29 and older) or in its config folder (newer builds). The one that lists
 *  the source game wins; otherwise the first that exists; otherwise the root location. */
export function gamesYmlPath(rpcs3: string): string {
  const cands = [path.join(rpcs3, 'games.yml'), path.join(rpcs3, 'config', 'games.yml')];
  return cands.find((f) => findGame(readText(f), SOURCE.serial)) ?? cands.find((f) => fs.existsSync(f)) ?? cands[0]!;
}

/** dev_hdd0, honouring config/vfs.yml when it moves it ("/dev_hdd0/: $(EmulatorDir)dev_hdd0/"). */
export function devHdd0(rpcs3: string): string {
  for (const f of [path.join(rpcs3, 'config', 'vfs.yml'), path.join(rpcs3, 'vfs.yml')]) {
    const m = /^\/dev_hdd0\/:\s*"?(.*?)"?\s*$/m.exec(readText(f) ?? '');
    if (m?.[1]) {
      const v = m[1].replace('$(EmulatorDir)', rpcs3.replace(/[\\/]+$/, '') + '/');
      return path.resolve(path.isAbsolute(v) ? v : path.join(rpcs3, v));
    }
  }
  return path.join(rpcs3, 'dev_hdd0');
}

export interface Source {
  rpcs3: string;
  gamesYml: string;
  /** the disc folder (holds PS3_GAME) */
  disc: string;
  /** dev_hdd0/game/BLUS31159: the installed update */
  hdd: string;
  hdd0: string;
}
/** The source game in an RPCS3 folder, or a reason it is not usable. */
export function locate(rpcs3: string): Source | { error: string } {
  if (!isRpcs3Dir(rpcs3)) return { error: `no rpcs3.exe in ${rpcs3}` };
  const gamesYml = gamesYmlPath(rpcs3), hdd0 = devHdd0(rpcs3);
  let disc = findGame(readText(gamesYml), SOURCE.serial);
  if (disc) disc = path.resolve(disc.replace(/\$\(EmulatorDir\)/, rpcs3 + '/'));
  if (!disc) {
    // not in the game list: a disc folder RPCS3 keeps under dev_hdd0/disc
    const d = path.join(hdd0, 'disc');
    let names: string[] = []; try { names = fs.readdirSync(d); } catch { /* none */ }
    const hit = names.map((n) => path.join(d, n)).find((p) => sfoTitleId(path.join(p, 'PS3_GAME', 'PARAM.SFO')) === SOURCE.serial);
    if (!hit) return { error: `${SOURCE.title} (${SOURCE.serial}) is not in ${gamesYml}` };
    disc = hit;
  }
  return { rpcs3, gamesYml, disc, hdd: path.join(hdd0, 'game', SOURCE.serial), hdd0 };
}

export function sfoTitleId(file: string): string | null {
  try { return String(readSfo(fs.readFileSync(file)).TITLE_ID ?? '') || null; } catch { return null; }
}

/** The RPCS3 user whose savedata the game uses: --user when given; else the active user RPCS3 remembers
 *  (GuiConfigs/persistent_settings.dat "active_user=", written when a user other than the default is chosen); else
 *  the only user folder under dev_hdd0/home; else 00000001 when it exists (RPCS3's default user). The FCS installers
 *  always use 00000001. */
export function homeUser(rpcs3: string, hdd0: string, given?: string): { id: string; how: string } | { error: string } {
  const home = path.join(hdd0, 'home');
  let users: string[] = []; try { users = fs.readdirSync(home).filter((d) => /^\d{8}$/.test(d) && fs.statSync(path.join(home, d)).isDirectory()); } catch { /* none */ }
  if (given) return users.includes(given) ? { id: given, how: '--user' } : { error: `no RPCS3 user ${given} in ${home} (users: ${users.join(', ') || 'none'})` };
  const m = /^active_user\s*=\s*"?(\d{8})"?\s*$/m.exec(readText(path.join(rpcs3, 'GuiConfigs', 'persistent_settings.dat')) ?? '');
  if (m && users.includes(m[1]!)) return { id: m[1]!, how: 'the active user in RPCS3' };
  if (users.length === 1) return { id: users[0]!, how: 'the only user' };
  if (users.includes('00000001')) return { id: '00000001', how: `RPCS3's default user (${users.length} users here; pick another with --user)` };
  return { error: users.length ? `several RPCS3 users (${users.join(', ')}): pick one with --user` : `no RPCS3 user folder in ${home}: start RPCS3 once so it creates one` };
}

/** RPCS3 folders in the usual places (the exe's own folder and its parents, Desktop, Downloads, Documents, drive
 *  roots), two levels deep. Same search as the FCS installers. */
export function findRpcs3(): string[] {
  const found = new Set<string>();
  const add = (d: string) => { if (isRpcs3Dir(d)) found.add(path.resolve(d)); };
  let d = path.dirname(process.execPath); for (let i = 0; i < 4; i++) { add(d); d = path.dirname(d); }
  const home = os.homedir();
  // cloud folders in the home folder ("OneDrive", "OneDrive - <organisation>") that may hold the Desktop or Documents;
  // found by pattern, so the exe carries no folder names that the build's leak check looks for
  let clouds: string[] = []; try { clouds = fs.readdirSync(home).filter((n) => /^one ?drive\b/i.test(n)).map((n) => path.join(home, n)); } catch { /* no home folder */ }
  const roots = [home, path.join(home, 'Desktop'), path.join(home, 'Downloads'), path.join(home, 'Documents'), ...clouds.flatMap((c) => [path.join(c, 'Desktop'), path.join(c, 'Documents')]), 'C:\\', 'D:\\', 'E:\\', 'C:\\Games', 'D:\\Games', 'C:\\Emulators', 'D:\\Emulators'];
  const look = (dir: string, depth: number) => {
    if (depth < 0) return;
    let ents: fs.Dirent[] = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory() || /^(\$|Windows$|ProgramData$|node_modules$|AppData$)/i.test(e.name)) continue;
      const p = path.join(dir, e.name); if (/rpcs3/i.test(e.name)) add(p); if (depth > 0) look(p, depth - 1);
    }
  };
  for (const r of roots) look(r, 2);
  return [...found];
}
