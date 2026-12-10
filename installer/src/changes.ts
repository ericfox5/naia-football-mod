// Every file the installer writes goes through here. Files that already exist are backed up next to themselves as
// <file>.bak-d3-<stamp> before their first change in a run. In a dry run nothing is written; the change is printed.
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_TAG } from './constants.ts';

export const stampNow = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

export class Changes {
  readonly backups: string[] = [];
  readonly written: string[] = [];
  private readonly backedUp = new Set<string>();
  readonly dry: boolean;
  readonly stamp: string;
  private readonly say: (s: string) => void;
  constructor(dry: boolean, stamp: string, say: (s: string) => void) { this.dry = dry; this.stamp = stamp; this.say = say; }

  read(file: string): string | null { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } }

  /** Writes `data` to `file` when it differs from what is there. `backup: false` only for files inside the copy the
   *  installer made itself (the copied PARAM.SFO files). */
  write(file: string, data: string | Buffer, opts: { backup?: boolean; what?: string } = {}): boolean {
    const old = fs.existsSync(file) ? fs.readFileSync(file) : null;
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    if (old && old.equals(buf)) return false;
    const what = opts.what ? ` (${opts.what})` : '';
    if (this.dry) { this.say(`  would ${old ? 'change' : 'create'} ${file}${what}`); return true; }
    if (old && opts.backup !== false) this.backup(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
    this.written.push(file);
    this.say(`  ${old ? 'changed' : 'created'} ${file}${what}`);
    return true;
  }
  /** Copies a file (for the per-game settings), with the same backup rule for the destination. */
  copy(src: string, dst: string): boolean { return this.write(dst, fs.readFileSync(src), { what: `copy of ${path.basename(src)}` }); }

  private backup(file: string) {
    const key = path.resolve(file).toLowerCase();
    if (this.backedUp.has(key)) return;
    const to = `${file}.${BACKUP_TAG}-${this.stamp}`;
    fs.copyFileSync(file, to, fs.constants.COPYFILE_EXCL);
    this.backedUp.add(key); this.backups.push(to);
  }
}
