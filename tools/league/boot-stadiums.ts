// `boot-stadiums` command: the qkl_boot.ast default roster DB (entry 092f677e439a5110, the roster DB the game
// starts from) with the home STAD rows (126 in Division III) set from the stadium plan, exactly as in the control roster save. Nothing
// else in the entry changes (TEAM, PLAY ... stay the archive's). Same length, written into control\stadiums with a
// manifest for the installer (replace by hash, original-sha guard). Reads the archive only.
//   boot-stadiums [--archive <qkl_boot.ast>] [--out <control dir>]
//   boot-stadiums-verify [...]
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseTdb, serializeTdb, verifyTdb, archiveEntry, DEFAULT_ROSTER_HASH } from './lib.ts';
import { PATHS, CONTROL_SAVE, makePlan, applyStadiums, stadiumValues, readSave, guardWrite, findRow, sha, recBytes } from './league.ts';
import { DIV, DEFAULT_LAYOUT } from './data.ts';

// Default source: the base game's qkl_boot.ast (division.json paths.baseGame; for Division III the RPCS3 BLUS31159
// install, FCS-mod boot, entry sha d35b1ae6...), which no install step changes. The installed copy's own entry may
// already hold an earlier build (those shas go to alsoReplaces).
const BASE_BOOT = PATHS.baseBootAst;
const LEAGUE = DIV.identity.leagueTool, CTRL = DIV.identity.saves.control;
const ENTRY_FILE = 'qkl_boot.092f677e439a5110.bin';
const hex = DEFAULT_ROSTER_HASH.toString(16).padStart(16, '0');
const outDir = (f: Map<string, string>) => join(f.get('out') ?? PATHS.out, 'stadiums');

export function bootStadiums(f: Map<string, string>): void {
  const archive = f.get('archive') ?? BASE_BOOT; const out = outDir(f); guardWrite(out); mkdirSync(out, { recursive: true });
  const src = archiveEntry(archive, DEFAULT_ROSTER_HASH); const srcSha = sha(src);
  if (verifyTdb(src, parseTdb(src)).length) throw new Error('original default roster entry fails its checksums');
  const plan = makePlan(readSave(f.get('base') ?? PATHS.base).file, f.get('layout') ?? DEFAULT_LAYOUT, PATHS.teams, f.get('out') ?? PATHS.out);
  const file = parseTdb(new Uint8Array(src)); applyStadiums(file, plan);
  const bytes = serializeTdb(file, { padTo: src.length }); if (bytes.length !== src.length) throw new Error(`new entry ${bytes.length} B, original ${src.length}`);
  writeFileSync(join(out, ENTRY_FILE), bytes);
  const mp = join(out, 'manifest.json'); const prev = existsSync(mp) ? JSON.parse(readFileSync(mp, 'utf8')) : null;
  const prevBoot = prev?.entries?.find((e: { entryHash: string }) => e.entryHash === hex);
  const alsoReplaces = prevBoot ? [...new Set([prevBoot.newSha256, prevBoot.originalSha256, ...(prevBoot.alsoReplaces ?? [])])].filter((x: string) => x && x !== sha(bytes) && x !== srcSha) : [];
  const tpl = JSON.parse(readFileSync(join(f.get('out') ?? PATHS.out, 'template', 'manifest.json'), 'utf8'));
  const manifest = {
    tool: `${LEAGUE} boot-stadiums`, created: new Date().toISOString(),
    note: 'Every STAD copy the game can read must carry the stadium plan. The roster save carries it already (installer roster step); these are the archive copies.',
    entries: [
      { archive: 'PS3_GAME/USRDIR/qkl_boot.ast', entryHash: hex, what: `default roster DB (10 tables); only the ${plan.teams.length} home STAD rows changed`, stored: 'uncompressed (csize = usize)',
        size: src.length, sourceArchive: archive, sourceArchiveBytes: statSync(archive).size, originalSha256: srcSha, newSha256: sha(bytes), alsoReplaces, file: ENTRY_FILE,
        method: 'rewrite in place: same length, TOC untouched (bridge/src/archive-entry.ts rewriteEntry, replaces=[originalSha256, ...alsoReplaces])' },
      { archive: 'PS3_GAME/USRDIR/qkl_misc.ast', entryHash: tpl.entryHash, what: 'dynasty template (control\\template), which now includes the same STAD rows', stored: tpl.stored,
        size: tpl.size, originalSha256: tpl.originalSha256, newSha256: tpl.newSha256, alsoReplaces: tpl.alsoReplaces ?? [], file: '..\\template\\' + tpl.file, method: tpl.method },
    ],
  };
  writeFileSync(mp, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`wrote ${join(out, ENTRY_FILE)} (${bytes.length} B = original, sha256 ${sha(bytes)}; original ${srcSha})`);
  bootStadiumsVerify(f);
}

export function bootStadiumsVerify(f: Map<string, string>): void {
  const archive = f.get('archive') ?? BASE_BOOT; const out = outDir(f);
  const src = archiveEntry(archive, DEFAULT_ROSTER_HASH); const nb = new Uint8Array(readFileSync(join(out, ENTRY_FILE)));
  const mf = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')); const me = mf.entries.find((e: { entryHash: string }) => e.entryHash === hex);
  const o = parseTdb(src), n = parseTdb(nb); const ctrl = readSave(join(f.get('out') ?? PATHS.out, CONTROL_SAVE)).file;
  const plan = makePlan(readSave(f.get('base') ?? PATHS.base).file, f.get('layout') ?? DEFAULT_LAYOUT, PATHS.teams, f.get('out') ?? PATHS.out);
  const ok: string[] = [], fails: string[] = []; const check = (c: boolean, m: string) => (c ? ok : fails).push(m);
  const srcSha = sha(src);
  check(nb.length === src.length && n.header.dbSize === o.header.dbSize, `same length as the original entry (${nb.length} B)`);
  check(!!me && me.newSha256 === sha(nb) && (me.originalSha256 === srcSha || me.newSha256 === srcSha || (me.alsoReplaces ?? []).includes(srcSha)), `manifest matches (archive entry ${srcSha.slice(0, 12)}, new ${sha(nb).slice(0, 12)})`);
  check(verifyTdb(nb, n).length === 0, 'checksums (verifyTdb): 0 problems');
  check(Buffer.from(serializeTdb(parseTdb(nb), { padTo: nb.length })).equals(Buffer.from(nb)), 're-serialize round trip is byte-identical');
  const others = n.tables.filter((t) => t.name !== 'STAD').filter((t) => !(Buffer.from(t.data).equals(Buffer.from(o.table(t.name).data)) && t.recordCount === o.table(t.name).recordCount));
  check(others.length === 0, `every table but STAD byte-identical to the archive's (${n.tables.map((t) => t.name).join(' ')})${others.length ? ': ' + others.map((t) => t.name).join(',') : ''}`);
  const S = n.table('STAD'), SO = o.table('STAD'), SC = ctrl.table('STAD'); const sg = new Set(plan.teams.map((t) => t.stadium.sgid)); const keys = Object.keys(stadiumValues(plan.teams[0]!)); const bad: string[] = [];
  for (const t of plan.teams) { const i = findRow(S, 'SGID', t.stadium.sgid), c = findRow(SC, 'SGID', t.stadium.sgid); for (const k of keys) if (S.get(i, k) !== SC.get(c, k)) bad.push(`${t.team}.${k}`); }
  for (let i = 0; i < S.recordCount; i++) { if (!sg.has(Number(S.get(i, 'SGID')))) { if (!Buffer.from(recBytes(S, i)).equals(Buffer.from(recBytes(SO, i)))) bad.push(`row ${i}`); continue; } for (const fd of S.fields) if (!keys.includes(fd.name) && S.get(i, fd.name) !== SO.get(i, fd.name)) bad.push(`SGID ${S.get(i, 'SGID')}.${fd.name}`); }
  check(!bad.length, `STAD: the ${plan.teams.length} home rows equal the ${CTRL} roster save's (${keys.join(' ')}); other rows and fields as the archive's${bad.length ? ': ' + bad.slice(0, 5).join(', ') : ''}`);
  const T = n.table('TEAM'); const mu = findRow(T, 'TGID', 66); const ms = findRow(S, 'SGID', Number(T.get(mu, 'SGID')));
  ok.push(`sample: TEAM 66 (${T.get(mu, 'TDNA')}, the archive's TEAM row is untouched) SGID ${T.get(mu, 'SGID')} -> ${S.get(ms, 'SNAM')} STAA ${S.get(ms, 'STAA')} FLID ${S.get(ms, 'FLID')} EZTA "${S.get(ms, 'EZTA')}"`);
  const lines = [`boot-stadiums-verify ${join(out, ENTRY_FILE)}`, ...ok.map((m) => `  ok   ${m}`), ...fails.map((m) => `  FAIL ${m}`), fails.length ? `${fails.length} FAILED` : 'all checks passed'];
  writeFileSync(join(out, 'verify.txt'), lines.join('\r\n') + '\r\n', 'utf8'); console.log(lines.join('\n'));
  if (fails.length) process.exitCode = 1;
}
