// Copies a local folder to the PS3 over FTP, resumable. A state file next to the output remembers which local file
// (size and time) each remote file was started or finished from, so a run that stopped (Wi-Fi drop, PS3 off) goes on
// where it stopped, and a file the installer changed since (a newer build) is sent again even if its size is the same.
import fs from 'node:fs';
import path from 'node:path';
import { Remote, type Ftp } from './ftp.ts';

export interface StateEntry { size: number; mtimeMs: number; done: boolean }
export interface UploadState { host: string; files: Record<string, StateEntry> }
export interface LocalFile { local: string; remote: string; size: number; mtimeMs: number }
export type Action = { kind: 'skip' } | { kind: 'resume'; offset: number } | { kind: 'send' };

/** Every file under `localDir`, mapped to `remoteDir` (forward slashes). */
export function listTree(localDir: string, remoteDir: string): LocalFile[] {
  const out: LocalFile[] = [];
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(localDir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? path.join(rel, e.name) : e.name;
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) { const st = fs.statSync(path.join(localDir, r)); out.push({ local: path.join(localDir, r), remote: `${remoteDir.replace(/\/+$/, '')}/${r.split(path.sep).join('/')}`, size: st.size, mtimeMs: Math.round(st.mtimeMs) }); }
    }
  };
  walk('');
  return out;
}

/** What to do with one file, given what the state file says and the remote size (null: not there). */
export function decide(f: LocalFile, st: StateEntry | undefined, remote: number | null): Action {
  const same = !!st && st.size === f.size && st.mtimeMs === f.mtimeMs;
  if (same && remote === f.size) return { kind: 'skip' };
  if (same && !st!.done && remote !== null && remote > 0 && remote < f.size) return { kind: 'resume', offset: remote };
  return { kind: 'send' };
}

export function loadState(file: string, host: string): UploadState {
  try { const s = JSON.parse(fs.readFileSync(file, 'utf8')) as UploadState; if (s.host === host && s.files) return s; } catch { /* none yet */ }
  return { host, files: {} };
}
const saveState = (file: string, s: UploadState) => { const tmp = `${file}.new`; fs.writeFileSync(tmp, JSON.stringify(s)); fs.renameSync(tmp, file); };

const mb = (n: number) => `${(n / 1048576).toFixed(0)} MB`;
/** Sends every file that is not already on the PS3 from this same local file. Retries a dropped file a few times
 *  (reconnecting through `reconnect`), resuming it. */
export async function uploadTree(files: LocalFile[], o: { ftp: Ftp; reconnect: () => Promise<Ftp>; stateFile: string; host: string; say: (s: string) => void; retries?: number }): Promise<{ sent: number; skipped: number; bytes: number; ftp: Ftp }> {
  let ftp = o.ftp;
  const state = loadState(o.stateFile, o.host), total = files.reduce((a, f) => a + f.size, 0);
  let done = 0, sent = 0, skipped = 0, bytes = 0, lastPct = -1;
  const t0 = Date.now();
  const show = (extra = 0) => {
    const pct = total ? Math.floor(((done + extra) / total) * 100) : 100;
    if (pct === lastPct) return; lastPct = pct;
    const secs = (Date.now() - t0) / 1000, rate = secs > 5 ? bytes / secs : 0;
    o.say(`  ${pct}%  ${mb(done + extra)} of ${mb(total)}${rate ? `  (${(rate / 1048576).toFixed(1)} MB/s, about ${Math.ceil(((total - done - extra) / rate) / 60)} min left)` : ''}`);
  };
  // what is on the PS3 comes only from parent folders' listings (Remote), never from SIZE or a LIST of the path
  // itself: with a game mounted, webMAN answers those for missing paths with the mounted game's files
  let rem = new Remote(ftp);
  for (const f of files) {
    for (let attempt = 0; ; attempt++) {
      try {
        const remote = await rem.fileSize(f.remote);
        const act = decide(f, state.files[f.remote], remote);
        if (act.kind === 'skip') { skipped++; break; }
        await rem.ensureDir(f.remote.slice(0, f.remote.lastIndexOf('/')));
        const offset = act.kind === 'resume' ? act.offset : 0;
        state.files[f.remote] = { size: f.size, mtimeMs: f.mtimeMs, done: false }; saveState(o.stateFile, state);
        let moved = offset;
        await ftp.upload(f.local, f.remote, { offset, onBytes: (n) => { moved += n; bytes += n; if (f.size > 32 << 20) show(moved); } });
        // big files are checked in a fresh listing of their folder; small ones trust the server's "226 stored"
        const after = f.size > 32 << 20 || offset ? await rem.sizeAfter(f.remote) : f.size;
        if (after !== f.size) throw new Error(`${f.remote}: the PS3 has ${after ?? 'no'} bytes, expected ${f.size}`);
        rem.noteFile(f.remote, f.size);
        state.files[f.remote] = { size: f.size, mtimeMs: f.mtimeMs, done: true }; saveState(o.stateFile, state);
        sent++;
        break;
      } catch (e) {
        if (attempt >= (o.retries ?? 5)) throw e;
        o.say(`  ${path.basename(f.local)}: ${(e as Error).message}; trying again (${attempt + 1})`);
        await ftp.close().catch(() => undefined);
        await new Promise((r) => setTimeout(r, 3000));
        ftp = await o.reconnect(); rem = new Remote(ftp);
      }
    }
    done += f.size; show();
  }
  return { sent, skipped, bytes, ftp };
}
