// Shared imports. The EA Tiburon DB codec (@ncaa/tdb), the NCAA 14 helpers (@ncaa/ncaa14) and the bridge's archive
// reader live in the football-sim-project workspace, whose packages export TypeScript source. They are imported by
// relative path (the two repos sit side by side on the Desktop) and this tool is run with that repo's tsx:
//   cd football-sim-project && npx tsx ..\ncaa-14-d3-mod\tools\league\cli.ts <command>
import { openSync, readSync, closeSync } from 'node:fs';
import { archiveToc } from '../../../football-sim-project/bridge/src/stda.ts';
export * from '../../../football-sim-project/packages/tdb/src/index.ts';
export { detectStride } from '../../../football-sim-project/packages/ncaa14/src/roster.ts';
export { TEAM_IDENTITY_FIELDS } from '../../../football-sim-project/packages/ncaa14/src/generic-swap.ts';

export const DEFAULT_ROSTER_HASH = 0x092f677e439a5110n; // the roster a new game starts from, inside qkl_boot.ast
// One stored (uncompressed) entry of a BGFA archive by its name hash.
export function archiveEntry(path: string, hash: bigint): Uint8Array {
  const fd = openSync(path, 'r');
  try {
    const e = archiveToc(fd).find((x) => x.hash === hash);
    if (!e) throw new Error(`${path}: no entry ${hash.toString(16)}`);
    if (e.csize !== e.usize) throw new Error(`${path}: entry ${hash.toString(16)} is compressed`);
    const b = Buffer.alloc(e.csize); readSync(fd, b, 0, b.length, e.off);
    return new Uint8Array(b.buffer, b.byteOffset, b.length);
  } finally { closeSync(fd); }
}
