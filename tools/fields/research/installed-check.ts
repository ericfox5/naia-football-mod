// research (read only): what the installed D3 copy holds for given teams: TEAM.SGID and the STAD row in the qkl_boot
// default roster, the qkl_misc template and the installed roster save; and whether <FLID>_FIELD_big in qkl_fe2ig is
// the payload's. usage: installed-check.ts <TGID> [<TGID> ...]
import { readFileSync, openSync, readSync, closeSync } from 'node:fs'; import { createHash } from 'node:crypto';
import { parseTdb, archiveEntry, DEFAULT_ROSTER_HASH } from '../../league/lib.ts';
import { TEMPLATE_HASH } from '../../league/league.ts';
import { archiveToc } from '../../../../football-sim-project/bridge/src/stda.ts';
const U = 'C:/Users/YOU/Games/D3 Football/D3 Football/PS3_GAME/USRDIR/';
const SAVE = 'C:/Users/YOU/OneDrive/Desktop/desktop2/Desktop1/rpcs3-v0.0.29-15767-57324f17_win64/dev_hdd0/home/00000001/savedata/DIII00026-ROSTER-D3FB2026/USR-DATA';
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const mf = JSON.parse(readFileSync('C:/Users/YOU/OneDrive/Desktop/ncaa-14-d3-mod/.build/fields/payload/manifest.json', 'utf8'));
const boot = archiveEntry(U + 'qkl_boot.ast', DEFAULT_ROSTER_HASH), misc = archiveEntry(U + 'qkl_misc.ast', TEMPLATE_HASH), save = new Uint8Array(readFileSync(SAVE));
console.log('boot entry', sha(boot).slice(0, 12), 'template', sha(misc).slice(0, 12), 'save', sha(save).slice(0, 12));
const dbs = { boot: parseTdb(boot), template: parseTdb(misc), save: parseTdb(save) } as const;
const fd = openSync(U + 'qkl_fe2ig.ast', 'r'); const toc = archiveToc(fd);
for (const tg of process.argv.slice(2).map(Number)) {
  for (const [name, db] of Object.entries(dbs)) {
    const T = db.table('TEAM'); let sg = -1, nm = '';
    for (let i = 0; i < T.recordCount; i++) if (Number(T.get(i, 'TGID')) === tg) { sg = Number(T.get(i, 'SGID')); nm = String(T.get(i, 'TDNA')); }
    const S = db.table('STAD'); const want = sg >= 0 ? sg : tg - 1; let row = '';
    for (let i = 0; i < S.recordCount; i++) if (Number(S.get(i, 'SGID')) === want) row = `SGID ${want}: ${S.get(i, 'SNAM')} STAA ${S.get(i, 'STAA')} FLID ${S.get(i, 'FLID')} STYP ${S.get(i, 'STYP')} SFTY ${S.get(i, 'SFTY')}`;
    console.log(`TGID ${tg} ${name}: TEAM ${nm || '(none)'} SGID ${sg} | ${row}`);
  }
}
for (const f of ['TENNES', 'NILLIN']) {
  const e = mf.entries[f]; const r = (Array.isArray(toc) ? toc : toc.entries).find((x: any) => x.hash === BigInt('0x' + e.entryHash))!;
  const b = Buffer.alloc(r.csize); readSync(fd, b, 0, r.csize, r.off);
  console.log(`${f}_FIELD_big: offset ${r.off} csize ${r.csize}; sha ${sha(b) === e.new.sha256 ? 'NEW (payload)' : sha(b) === e.original.sha256 ? 'ORIGINAL' : 'other ' + sha(b).slice(0, 12)}`);
}
closeSync(fd);
