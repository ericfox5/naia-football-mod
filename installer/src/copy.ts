// What is copied from the user's game to the D3 copy, and the copying itself.
// The rules are plain functions of a relative path, so tests can check them without any files.
import fs from 'node:fs';
import path from 'node:path';

const parts = (rel: string) => rel.split(/[\\/]+/).filter((p) => p && p !== '.');

/** Disc folder (the one holding PS3_GAME): everything except leftovers of earlier mod installs and the disc's own
 *  system-update folder. Returns the reason a path is skipped, or null to copy it. */
export function discSkip(rel: string, isDir: boolean): string | null {
  const p = parts(rel), name = (p.at(-1) ?? '').toLowerCase();
  if (isDir) {
    if (p.length === 1 && name === 'ps3_update') return 'PS3 system update on the disc (not needed in RPCS3)';
    // a folder another mod tool parked in the game folder (e.g. "DLC.disabled-by-...", "... backup")
    if (/disabled|backup|\.bak/.test(name)) return 'parked by another mod tool';
    return null;
  }
  if (/\.(prev|stock|elf|new)$/.test(name)) return 'leftover copy from a mod install';
  if (/\.pre-|\.bak-|\.bak$/.test(name)) return 'backup from a mod install';
  return null;
}

/** DLC entries that belong to another mod and are not copied (the D3 copy brings its own). qkl_patch.ast is the FCS
 *  mod's / CFBR's patch archive (CFBR ships it encrypted as qkl_patch.ast.edat): it carries their score bug and other
 *  art for their teams. The D3 test copy runs without it. */
export const FOREIGN_DLC: RegExp[] = [/^FCS_DLC_/i, /^CFBR/i, /^[A-Z0-9]+_DLC_/i, /^qkl_patch\.ast(\.edat)?$/i, /backup/i]; // <X>_DLC_: any division's or mod's uniform folders, this one's earlier install included

/** Installed update (dev_hdd0/game/BLUS31159): the files at the top (PARAM.SFO, icons), TROPDIR, USRDIR/EBOOT.BIN
 *  and the DLC folder without other mods' entries. Not copied: highlight clips and photos, hdcache, mcache. */
export function hddSkip(rel: string, isDir: boolean): string | null {
  const p = parts(rel);
  if (p.length === 1) return null;                                 // top-level files and folders (decided below)
  if (p[0]!.toLowerCase() === 'tropdir') return null;
  if (p[0]!.toLowerCase() !== 'usrdir') return 'not part of the update';
  if (p.length === 2) {
    const n = p[1]!.toLowerCase();
    if (n === 'eboot.bin' && !isDir) return null;
    if (n === 'dlc' && isDir) return null;
    return n === 'hdcache' || n === 'mcache' ? 'cache (the game rebuilds it)' : 'saved by the game (highlights, photos)';
  }
  // the D3 copy uses only its own uniform DLC: other mods' folders, their patch archive and the game's official uniform
  // packs (UNIF*, which would add FBS alternates back into the D3 teams' uniform lists) are not copied
  if (p[1]!.toLowerCase() === 'dlc' && p.length === 3) return FOREIGN_DLC.some((r) => r.test(p[2]!)) ? 'belongs to another mod' : 'DLC of the base game (the D3 copy uses only its own uniforms)';
  return null;
}

export interface CopyItem { src: string; dst: string; size: number }
export interface CopyPlan { items: CopyItem[]; bytes: number; skipped: { rel: string; why: string }[] }
/** Walks src and lists what would be copied to dst. Skipped folders are listed once, not walked. */
export function planCopy(src: string, dst: string, skip: (rel: string, isDir: boolean) => string | null): CopyPlan {
  const plan: CopyPlan = { items: [], bytes: 0, skipped: [] };
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(src, rel), { withFileTypes: true })) {
      const r = rel ? path.join(rel, e.name) : e.name, why = skip(r, e.isDirectory());
      if (why) { plan.skipped.push({ rel: r, why }); continue; }
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) { const size = fs.statSync(path.join(src, r)).size; plan.items.push({ src: path.join(src, r), dst: path.join(dst, r), size }); plan.bytes += size; }
    }
  };
  walk('');
  return plan;
}

/** Copies the plan. Each file is copied to <name>.part and renamed when complete, so a file that exists under its own
 *  name is always a finished copy: it is kept (a stopped copy resumes; and on --resume the archives that later steps
 *  changed are not put back to the original). To start from scratch, delete the copy. */
export async function runCopy(plan: CopyPlan, say: (s: string) => void): Promise<{ copied: number; kept: number }> {
  let done = 0, copied = 0, kept = 0, lastShown = -1;
  const mb = (n: number) => Math.round(n / 1048576).toLocaleString('en-US');
  for (const it of plan.items) {
    if (fs.existsSync(it.dst)) kept++;
    else {
      fs.mkdirSync(path.dirname(it.dst), { recursive: true });
      const part = `${it.dst}.part`;
      await fs.promises.copyFile(it.src, part);
      if (fs.statSync(part).size !== it.size) throw new Error(`${part}: copy is ${fs.statSync(part).size} bytes, expected ${it.size}`);
      fs.renameSync(part, it.dst); copied++;
    }
    done += it.size;
    const pct = plan.bytes ? Math.floor((done / plan.bytes) * 20) : 20;
    if (pct !== lastShown && plan.bytes >= 256 << 20) { lastShown = pct; say(`  ${mb(done)} / ${mb(plan.bytes)} MB`); }
  }
  return { copied, kept };
}
