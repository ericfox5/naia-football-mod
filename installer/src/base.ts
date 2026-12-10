// Which base the user's NCAA Football 14 is: stock, College Football Revamped (CFBR), the FCS mod, or unknown.
// Each disc archive is hashed (sha256, streamed) and looked up in data/known-archives.json. The table only holds what
// could be measured or found on record; see docs/base-installs.md.
import fs from 'node:fs';
import { createHash } from 'node:crypto';

export type Base = 'stock' | 'cfbr' | 'fcs';
export type Verdict = Base | 'unknown';
export interface KnownFile { file: string; size: number; sha256: string; bases: Base[]; verified: boolean; label: string }
export interface KnownTable { files: KnownFile[] }
export interface Measured { file: string; size: number; sha256: string }
export interface ArchiveVerdict extends Measured { match: KnownFile | null }
export interface Classification { base: Verdict; archives: ArchiveVerdict[]; unverified: string[]; summary: string }

export async function sha256File(file: string, onProgress?: (done: number, total: number) => void): Promise<string> {
  const total = fs.statSync(file).size, h = createHash('sha256');
  let done = 0, last = 0;
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 << 20 })) {
    h.update(chunk as Buffer); done += (chunk as Buffer).length;
    if (onProgress && done - last >= 256 << 20) { last = done; onProgress(done, total); }
  }
  return h.digest('hex');
}

const NAMES: Record<Verdict, string> = { stock: 'stock NCAA Football 14', cfbr: 'College Football Revamped', fcs: 'the FCS mod', unknown: 'unknown' };
export const baseName = (b: Verdict) => NAMES[b];

/** Pure: measured archives + table -> verdict.
 *  - any archive not in the table -> unknown
 *  - every archive seen in stock -> stock
 *  - otherwise the base that every non-stock archive was seen in (cfbr or fcs); a mix -> unknown */
export function classify(measured: Measured[], table: KnownTable): Classification {
  const archives: ArchiveVerdict[] = measured.map((m) => ({ ...m, match: table.files.find((k) => k.sha256 === m.sha256.toLowerCase() && k.size === m.size && k.file.toLowerCase() === m.file.toLowerCase()) ?? null }));
  const unverified = archives.filter((a) => a.match && !a.match.verified).map((a) => a.file);
  const unknown = archives.filter((a) => !a.match);
  let base: Verdict;
  if (!archives.length || unknown.length) base = 'unknown';
  else if (archives.every((a) => a.match!.bases.includes('stock'))) base = 'stock';
  else {
    const modded = archives.filter((a) => !a.match!.bases.includes('stock'));
    const common = (['cfbr', 'fcs'] as const).filter((b) => modded.every((a) => a.match!.bases.includes(b)));
    base = common.length === 1 ? common[0]! : 'unknown';
  }
  const parts = archives.map((a) => `${a.file}: ${a.match ? a.match.label : `not a known file (sha256 ${a.sha256.slice(0, 12)}..., ${a.size} bytes)`}`);
  return { base, archives, unverified, summary: parts.join('\n') };
}

export const loadTable = (json: unknown): KnownTable => {
  const t = json as KnownTable;
  if (!t || !Array.isArray(t.files)) throw new Error('known-archives table is malformed');
  return t;
};
