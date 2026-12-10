// The only programs the installer starts are Windows' own tasklist.exe and powershell.exe (the folder picker, and the
// question where the Desktop folder is), by full
// path under the Windows System32 folder, with no
// shell and the system folder as working folder (a bare "tasklist" could pick up a file of that name from the folder
// the exe was started in, usually Downloads). Same rule as football-sim-project installer/src/online/system.ts.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function systemDir(): string {
  for (const v of [process.env.SystemRoot, process.env.windir]) {
    const root = (v ?? '').trim().replace(/\\+$/, '');
    if (/^[A-Za-z]:\\[^\\/:*?"<>|\r\n]+$/.test(root) && fs.existsSync(path.win32.join(root, 'System32'))) return path.win32.join(root, 'System32');
  }
  return 'C:\\Windows\\System32';
}

/** true / false, or null when it cannot be told (not Windows, or tasklist failed). */
export function isRunning(image: string): boolean | null {
  if (process.platform !== 'win32') return null;
  const exe = path.win32.join(systemDir(), 'tasklist.exe');
  if (!fs.existsSync(exe)) return null;
  const r = spawnSync(exe, ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], { cwd: systemDir(), shell: false, windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0 || typeof r.stdout !== 'string') return null;
  return r.stdout.toLowerCase().includes(`"${image.toLowerCase()}"`);
}

/** Windows' folder picker (PowerShell, started by full path, no shell): the chosen folder, or '' when cancelled. */
export function pickFolder(title: string): string {
  if (process.platform !== 'win32') return '';
  const ps = path.win32.join(systemDir(), 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (!fs.existsSync(ps)) return '';
  const script = `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${title.replace(/'/g, "''")}'; if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }`;
  const r = spawnSync(ps, ['-NoProfile', '-STA', '-Command', script], { cwd: systemDir(), shell: false, windowsHide: false, encoding: 'utf8' });
  return typeof r.stdout === 'string' ? r.stdout.trim() : '';
}

let desktop: string | null | undefined;
/** The user's Desktop folder as Windows knows it (it may have been moved, for example into OneDrive), or null. */
export function desktopDir(): string | null {
  if (desktop !== undefined) return desktop;
  desktop = null;
  if (process.platform !== 'win32') return null;
  const isDir = (d: string) => { try { return path.win32.isAbsolute(d) && fs.statSync(d).isDirectory(); } catch { return false; } };
  const ps = path.win32.join(systemDir(), 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (fs.existsSync(ps)) {
    const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetFolderPath('DesktopDirectory')"], { cwd: systemDir(), shell: false, windowsHide: true, encoding: 'utf8', timeout: 15000 });
    const v = r.status === 0 && typeof r.stdout === 'string' ? r.stdout.trim() : '';
    if (v && isDir(v)) return (desktop = v);
  }
  const home = (process.env.USERPROFILE ?? '').trim(), guess = home ? path.win32.join(home, 'Desktop') : '';
  return (desktop = guess && isDir(guess) ? guess : null);
}
