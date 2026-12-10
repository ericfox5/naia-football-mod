// Files the installer carries, one folder per step: payload/<step>/manifest.json plus the files it names.
//   payload/roster/     roster save folders                         (small: inside the exe)
//   payload/league/     archive entry replacements                  (small: inside the exe)
//   payload/logos/      zlib DDS logo streams                       (small: inside the exe)
//   payload/uniforms/   D3_DLC_* folders                            (large: a side folder next to the exe)
// installer/gather.mjs fills installer/payload/ from the other tools' outputs; installer/build.mjs packs it.
// Where a step's files are read from:
//   - run from the repo (node / the bundle): installer/payload/<step>/
//   - the exe, "embedded" steps: Node SEA assets with the key payload/<step>/<file>
//   - the exe, "side" steps: <data folder>/<step>/<file>, the data folder being D3-Football-data next to the exe or
//     --data <dir>
import fs from 'node:fs';
import path from 'node:path';
import sea from 'node:sea';
import { ZipFile } from './zip.ts';
import { DIVISION_KEY } from './division.ts';

declare const __dirname: string | undefined;
const installerDir = (): string => path.resolve(typeof __dirname === 'string' ? __dirname : import.meta.dirname, '..');
export const inExe = (): boolean => { try { return sea.isSea(); } catch { return false; } };
import { ID } from './division.ts';
export const DATA_FOLDER = ID.dataFolder; // Division III: D3-Football-data

/** A packed file of the build (generated/patches.json, generated/payload-index.json). */
export function asset(key: string): Buffer | null {
  if (inExe()) { try { return Buffer.from(sea.getRawAsset(key) as ArrayBuffer); } catch { return null; } }
  // from the repo: Division III's generated/, another division's generated-<key>/
  const k = DIVISION_KEY === 'd3' ? key : key.replace(/^generated\//, `generated-${DIVISION_KEY}/`);
  try { return fs.readFileSync(path.join(installerDir(), k)); } catch { return null; }
}

export interface PayloadIndex { steps: Record<string, { mode: 'embedded' | 'side'; files: string[]; bytes: number }> }
let index: PayloadIndex | null | undefined;
function payloadIndex(): PayloadIndex | null {
  if (index === undefined) { const b = asset('generated/payload-index.json'); index = b ? JSON.parse(b.toString('utf8')) as PayloadIndex : null; }
  return index;
}

export interface Store {
  step: string;
  /** where the files come from, for messages */
  where: string;
  /** false when the step has no payload in this build, or its side folder is missing */
  available: boolean;
  why?: string;
  read(rel: string): Buffer;
  /** a real file path when the files are on disk (repo or side folder), so big files are copied without loading */
  file(rel: string): string | null;
  manifest<T>(): T | null;
}
/** Overrides the repo payload folder (tests). */
let repoRoot: string | null = null;
export const setPayloadRoot = (dir: string | null) => { repoRoot = dir; };

// the large payloads: a folder (D3-Football-data/<step>/...) or the release zip (entries D3-Football-data/<step>/...)
const zips = new Map<string, ZipFile>();
function fromData(step: string, base: string): Store | null {
  const zipPath = /\.zip$/i.test(base) ? base : fs.existsSync(`${base}.zip`) ? `${base}.zip` : null;
  if (!/\.zip$/i.test(base) && fs.existsSync(path.join(base, step, 'manifest.json'))) return null; // the folder: onDisk
  if (!zipPath || !fs.existsSync(zipPath)) return null;
  let z = zips.get(zipPath); if (!z) { z = new ZipFile(zipPath); zips.set(zipPath, z); }
  const prefix = z.has(`${DATA_FOLDER}/${step}/manifest.json`) ? `${DATA_FOLDER}/${step}/` : z.has(`${step}/manifest.json`) ? `${step}/` : null;
  if (!prefix) return null;
  const zz = z;
  const read = (rel: string) => zz.read(prefix + rel.split(path.sep).join('/'));
  return { step, where: `${zipPath} (${step})`, available: true, read, file: () => null, manifest: <T,>() => JSON.parse(read('manifest.json').toString('utf8')) as T };
}

export function store(step: string, dataDir?: string): Store {
  const onDisk = (root: string, where: string): Store => {
    const has = fs.existsSync(path.join(root, 'manifest.json'));
    return {
      step, where, available: has, why: has ? undefined : `no ${step} payload in ${root} (run "npm run gather")`,
      read: (rel) => fs.readFileSync(path.join(root, rel)),
      file: (rel) => path.join(root, rel),
      manifest: <T,>() => (has ? JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')) as T : null),
    };
  };
  if (repoRoot) return onDisk(path.join(repoRoot, step), path.join(repoRoot, step));
  const side = payloadIndex()?.steps[step]?.mode === 'side';
  // --data (a folder or the zip) wins for the large payloads, and for any payload when run from the repo
  if (dataDir && (side || !inExe())) {
    const z = fromData(step, dataDir); if (z) return z;
    if (!/\.zip$/i.test(dataDir) && fs.existsSync(path.join(dataDir, step, 'manifest.json'))) return onDisk(path.join(dataDir, step), path.join(dataDir, step));
  }
  const folder = DIVISION_KEY === 'd3' ? 'payload' : `payload-${DIVISION_KEY}`;
  if (!inExe()) return onDisk(path.join(installerDir(), folder, step), `installer/${folder}/${step}`);
  const s = payloadIndex()?.steps[step];
  if (!s) return { step, where: 'this build', available: false, why: `this build carries no ${step} payload`, read: () => { throw new Error('no payload'); }, file: () => null, manifest: () => null };
  if (s.mode === 'side') {
    const base = path.join(path.dirname(process.execPath), DATA_FOLDER);
    const st = onDisk(path.join(base, step), path.join(base, step));
    if (st.available) return st;
    const z = fromData(step, base); if (z) return z;
    st.why = `the ${step} files were not found: put ${DATA_FOLDER}.zip (or the ${DATA_FOLDER} folder) that came with the installer next to the exe, or pass --data <zip or folder>`;
    return st;
  }
  const read = (rel: string) => Buffer.from(sea.getRawAsset(`payload/${step}/${rel.split(path.sep).join('/')}`) as ArrayBuffer);
  return { step, where: 'inside the exe', available: true, read, file: () => null, manifest: <T,>() => JSON.parse(read('manifest.json').toString('utf8')) as T };
}
