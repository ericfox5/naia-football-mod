// The division this installer is for: the "identity" block of divisions/<key>/division.json (title id, title, DLC
// folder prefix, names of the data folder and of the backups).
//   - in the exe: build.mjs puts the JSON text into the bundle (BUILD_DIVISION), so the exe is one division's;
//   - from source (tests, a dry run with node): read from divisions/<key>, key = the DIVISION environment variable
//     or "d3".
import fs from 'node:fs';
import path from 'node:path';

export interface DivisionIdentity {
  titleId: string; title: string; wordLong: string; wordShort: string; wordSentence: string;
  dlcPrefix: string; backupTag: string; installerExe: string; dataFolder: string; dataZip: string; toolName: string;
  /** the real-PS3 installer (installer/src/ps3); absent for a division without one */
  ps3?: { dataName: string; installerExe: string; installerBundle: string };
}
declare const BUILD_DIVISION: string | undefined;

/** division.json "install": a build on the 14Forever engine, installed from a delta (engine.ts). base: what the user
 *  must have; identity: values that replace the identity block's for the installer; dataName: the data files' name. */
export interface EngineInstall { base: string; dataName: string; identity?: Partial<DivisionIdentity>; credits?: string[]; /** one more credit row on the installer's Welcome page, under Fang's (FCS: TheFloridaMan) */ extraCredit?: (string | ['b', string] | ['pic', string, 'circle' | 'plain'])[]; /** one more sentence for the in-place question (what does not work after the swap) */ inPlaceNote?: string; /** the online league as an option (online.ts): the installed program's two forms, from football-sim-project installer/build-league.mjs */ online?: { site: string; file: string; size: number; headerOffset: number; offline: { sha256: string; header: string }; online: { sha256: string; header: string } }; /** a build made without the online option (build.mjs --no-online): what to say where the option would be */ onlineHold?: string; /** takes the place of the user's game on its own title id (engine.ts "in place") */ inPlace?: boolean; /** the mod that must be installed first, in words */ requires?: string; /** dynasty saves of an earlier version get their coach tables grown to this many rows (save-repair.ts) */ repairSaves?: { rows: number } }
interface Loaded { key: string; identity: DivisionIdentity; install?: EngineInstall }
function load(): Loaded {
  if (typeof BUILD_DIVISION === 'string') return JSON.parse(BUILD_DIVISION) as Loaded;
  const key = process.env.DIVISION || 'd3';
  return JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'divisions', key, 'division.json'), 'utf8')) as Loaded;
}
const d = load();
export const DIVISION_KEY = d.key;
export const ENGINE: EngineInstall | null = d.install ?? null;
export const ID: DivisionIdentity = { ...d.identity, ...(d.install?.identity ?? {}) };
if (!/^[A-Z]{4}[0-9]{5}$/.test(ID.titleId)) throw new Error(`division ${d.key}: title id "${ID.titleId}" must be 4 letters and 5 digits`);
/** DLC folder names of this division: <prefix><NAME>. */
export const DLC_FOLDER = new RegExp(`^${ID.dlcPrefix.replace(/[^A-Za-z0-9_]/g, '\\$&')}[A-Z0-9_]+$`);
