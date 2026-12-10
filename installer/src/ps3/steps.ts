// The real-PS3 build: the same game content as the RPCS3 installer, laid out the way the console wants it.
//
//   <out>/dev_hdd0/GAMES/<ID>-[<Title>]/            copy to /dev_hdd0/GAMES (webMAN lists it, runs its EBOOT)
//       PS3_DISC.SFB                                TITLE_ID <ID> (with the disc's BLUS-31159 the PS3 saw NCAA 14)
//       PS3_GAME/PARAM.SFO                          TITLE_ID <ID>, TITLE <Title>
//       PS3_GAME/USRDIR/EBOOT.BIN                   the user's 01.02 program, patched and signed (eboot.ts)
//       PS3_GAME/USRDIR/*.ast                       league, logos, conference art, front end, fields: the RPCS3 steps
//   <out>/dev_hdd0/game/<dataName>/USRDIR/DLC/      the uniform folders, each with a licence .edat (edat.ts); they go
//                                                   in AFTER the game's first boot (the game must create <dataName>)
//
// Every step is safe to run again (an existing output is updated), as in the RPCS3 installer.
import fs from 'node:fs';
import path from 'node:path';
import { SOURCE, TARGET } from '../constants.ts';
import { discSkip, planCopy, runCopy } from '../copy.ts';
import { ID, DLC_FOLDER } from '../division.ts';
import { conferenceStep, fieldsStep, frontendStep, genericRostersStep, launcherStep, leagueStep, logosStep, trophiesStep, uniformsStep } from '../payload-steps.ts';
import { retitle } from '../sfo.ts';
import type { Ctx } from '../steps.ts';
import { PS3, makeConsoleEboot, identifyEboot, sha256, type Ps3Build } from './eboot.ts';
import { decryptEdat, edatOk, encryptEdat, type EdatKeys } from './edat.ts';
import { setSfbTitleId, sfbTitleId } from './sfb.ts';

export const dataName = (): string => { if (!ID.ps3) throw new Error(`${ID.title} has no PS3 settings (division.json identity.ps3)`); return ID.ps3.dataName; };
/** The folder names on the console. */
export const gameFolderName = () => `${TARGET.serial}-[${TARGET.title}]`;
export const remote = {
  game: () => `/dev_hdd0/GAMES/${gameFolderName()}`,
  data: () => `/dev_hdd0/game/${dataName()}`,
  dlc: () => `/dev_hdd0/game/${dataName()}/USRDIR/DLC`,
  savedata: (user: string) => `/dev_hdd0/home/${user}/savedata`,
};
export interface Layout { out: string; game: string; data: string; dlc: string }
export function layout(out: string): Layout {
  const data = path.join(out, 'dev_hdd0', 'game', dataName());
  return { out, game: path.join(out, 'dev_hdd0', 'GAMES', gameFolderName()), data, dlc: path.join(data, 'USRDIR', 'DLC') };
}

export interface Ps3Ctx extends Ctx {
  build: Ps3Build;
  /** the user's 01.02 update EBOOT.BIN */
  eboot: string;
  edatKeys: EdatKeys;
  /** an EDAT to put in every DLC folder as it is (--licence), instead of one made here */
  licence?: string;
  /** the game's DLC klicensee, read from the program by the EBOOT step */
  klic?: Buffer;
}
export interface Ps3Step { n: number; title: string; run(ctx: Ps3Ctx): Promise<void> | void }

/** The base game folder minus what the PS3 copy does not take: the disc's 01.00 EBOOT.BIN (ours replaces it), other
 *  tools' leftovers and the disc's system update. */
export function ps3Skip(rel: string, isDir: boolean): string | null {
  const p = rel.split(/[\\/]+/).filter(Boolean);
  if (isDir && p.length === 1 && p[0]!.toLowerCase() === 'ps3_update') return 'PS3 system update on the disc (not needed)';
  if (!isDir && p.length === 3 && p[0]!.toUpperCase() === 'PS3_GAME' && p[1]!.toUpperCase() === 'USRDIR' && /^eboot\.bin/i.test(p[2]!)) return 'the disc program (replaced by the patched 01.02 one)';
  if (!isDir && /\.original$/i.test(p.at(-1) ?? '')) return 'leftover copy from a mod install';
  return discSkip(rel, isDir);
}

const mb = (n: number) => `${Math.round(n / 1048576).toLocaleString('en-US')} MB`;
const freeBytes = (dir: string): number | null => {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) { try { const s = fs.statfsSync(d); return s.bavail * s.bsize; } catch { /* not there yet */ } if (path.dirname(d) === d) return null; }
};

/** The licence file's name in each DLC folder (bound into the file's title hash). */
export const licenceName = () => `${ID.dlcPrefix}LICENSE.ast.edat`;
/** What the made licence file holds: the folder's own gloves art (a small AST, like the FCS mod's licence file),
 *  else its smallest .ast. Any content passes the check; this keeps the file like the one the console accepted. */
export function licencePlain(folder: string): Buffer {
  const names = fs.readdirSync(folder).filter((n) => /\.ast$/i.test(n) && fs.statSync(path.join(folder, n)).isFile()).sort();
  const gloves = names.find((n) => /_GLOVES_/i.test(n));
  const pick = gloves ?? names.map((n) => [n, fs.statSync(path.join(folder, n)).size] as const).sort((a, b) => a[1] - b[1])[0]?.[0];
  if (!pick) throw new Error(`${folder} holds no .ast file to make its licence file from`);
  return fs.readFileSync(path.join(folder, pick));
}
export function makeLicence(k: EdatKeys, klic: Buffer, plain: Buffer): Buffer {
  const L = PS3.licence;
  const out = encryptEdat(k, { plain, klic, contentId: L.contentId, fileName: licenceName(), digest: Buffer.from(L.digest, 'latin1'), footer: Buffer.from(L.footer, 'latin1') });
  const back = decryptEdat(k, out, klic, licenceName());
  if (!edatOk(back) || !back.plain.equals(plain)) throw new Error('internal: the licence file does not read back');
  return out;
}

export const PS3_STEPS: Ps3Step[] = [
  {
    n: 1, title: 'Copy the game folder',
    async run(ctx) {
      const plan = planCopy(ctx.src.disc, ctx.dest, ps3Skip);
      ctx.say(`  from ${ctx.src.disc}`); ctx.say(`  to   ${ctx.dest}`);
      ctx.say(`  ${plan.items.length} files, ${mb(plan.bytes)}`);
      const why = new Map<string, string[]>();
      for (const s of plan.skipped) why.set(s.why, [...(why.get(s.why) ?? []), s.rel]);
      for (const [w, rels] of why) ctx.say(`  not copied, ${w}: ${rels.length > 4 ? `${rels.slice(0, 3).join(', ')} and ${rels.length - 3} more` : rels.join(', ')}`);
      const missing = plan.items.reduce((a, it) => a + (fs.existsSync(it.dst) ? 0 : it.size), 0), free = freeBytes(ctx.dest);
      if (free !== null && free < missing) throw new Error(`not enough free space for the copy: ${mb(missing)} needed, ${mb(free)} free`);
      const big = plan.items.filter((it) => it.size >= 2 ** 32);
      if (big.length) ctx.say(`  note: ${big.map((b) => path.basename(b.src)).join(', ')} is 4 GB or more: copy it with FTP or an exFAT/NTFS drive, not a FAT32 USB stick`);
      if (ctx.dry) return;
      const r = await runCopy(plan, ctx.say);
      ctx.say(`  ${r.copied} copied, ${r.kept} already there`);
    },
  },
  {
    n: 2, title: `Rename the copy to "${TARGET.title}" (${TARGET.serial})`,
    run(ctx) {
      const pick = (rel: string) => { const f = path.join(ctx.dest, rel); return fs.existsSync(f) ? f : path.join(ctx.src.disc, rel); };
      const sfo = path.join(ctx.dest, 'PS3_GAME', 'PARAM.SFO');
      if (!ctx.changes.write(sfo, retitle(fs.readFileSync(pick(path.join('PS3_GAME', 'PARAM.SFO'))), TARGET.serial, TARGET.title), { backup: false, what: `TITLE_ID ${TARGET.serial}, TITLE ${TARGET.title}` })) ctx.say(`  ${sfo}: already renamed`);
      const sfbFrom = pick('PS3_DISC.SFB');
      if (!fs.existsSync(sfbFrom)) throw new Error(`${path.join(ctx.src.disc, 'PS3_DISC.SFB')} is missing: use a full copy of the game folder (it holds PS3_DISC.SFB and PS3_GAME)`);
      const sfb = path.join(ctx.dest, 'PS3_DISC.SFB'), old = fs.readFileSync(sfbFrom);
      if (!ctx.changes.write(sfb, setSfbTitleId(old, TARGET.serial), { backup: false, what: `TITLE_ID ${sfbTitleId(old)} -> ${TARGET.serial.slice(0, 4)}-${TARGET.serial.slice(4)}` })) ctx.say(`  ${sfb}: already renamed`);
    },
  },
  {
    n: 3, title: 'Game program: your 01.02 EBOOT.BIN with the patches, signed for HEN/CFW',
    run(ctx) {
      const self = fs.readFileSync(ctx.eboot), target = path.join(ctx.dest, 'PS3_GAME', 'USRDIR', 'EBOOT.BIN');
      const have = fs.existsSync(target) ? identifyEboot(fs.readFileSync(target), ctx.build) : null;
      const r = makeConsoleEboot(self, ctx.build);
      ctx.klic = r.klic;
      ctx.say(`  ${r.words} patch words: the 8 FCS offline patches, ${r.strings} title strings (saves as ${TARGET.serial}-..., game data ${dataName()}), ${PS3.fixes.length} first-boot fixes`);
      if (have?.kind === 'ours') { ctx.say(`  ${target}: already this build's program`); return; }
      if (ctx.dry) { ctx.say(`  would write ${target} (${self.length.toLocaleString('en-US')} bytes in, program sha256 ${ctx.build.consoleElfSha256.slice(0, 12)})`); return; }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.new`; fs.writeFileSync(tmp, r.self);
      if (!fs.readFileSync(tmp).equals(r.self)) throw new Error(`${tmp} did not write correctly (disk full?)`);
      fs.renameSync(tmp, target);
      ctx.say(`  written ${target} (${r.self.length.toLocaleString('en-US')} bytes, sha256 ${sha256(r.self).slice(0, 12)})`);
    },
  },
  { n: 4, title: "League: dynasty template and default roster (the copy's archives)", run: leagueStep },
  { n: 0, title: 'Generic rosters: standard-data DB keyed for 100-player rosters', run: genericRostersStep },
  { n: 0, title: "Team logos: menus and score bug (the copy's qkl_interface.ast)", run: logosStep },
  { n: 0, title: "Conference logos and title-game logos (the copy's qkl_interface.ast and qkl_fe2ig.ast)", run: conferenceStep },
  { n: 0, title: 'Front-end art: title, loading and credits screens, loading images, menu tiles, news art', run: frontendStep },
  { n: 0, title: "Trophies and awards: pictures (the copy's qkl_interface.ast) and names (standard-data DB)", run: trophiesStep },
  { n: 0, title: "Painted fields (the copy's qkl_fe2ig.ast)", run: fieldsStep },
  { n: 0, title: "Launcher art: the game's icon and backgrounds in the XMB", run: launcherStep },
  {
    n: 0, title: `Uniforms: the ${ID.dlcPrefix.replace(/_$/, '')} folders for /dev_hdd0/game/${ID.ps3?.dataName ?? '?'}/USRDIR/DLC, each with a licence file`,
    async run(ctx) {
      await uniformsStep(ctx);
      const dlc = path.join(ctx.destHdd, 'USRDIR', 'DLC');
      if (ctx.dry || !fs.existsSync(dlc)) { ctx.say(`  ${ctx.dry ? 'would add' : 'no DLC folder, so no'} ${licenceName()} to each folder`); return; }
      if (!ctx.klic) throw new Error('internal: the program step did not run (no klicensee)');
      let fixed: Buffer | null = null;
      if (ctx.licence) {
        fixed = fs.readFileSync(ctx.licence);
        const c = decryptEdat(ctx.edatKeys, fixed, ctx.klic, path.basename(ctx.licence));
        if (!edatOk(c)) throw new Error(`${ctx.licence} is not a licence file of this game (${Object.entries(c.checks).filter(([, v]) => !v).map(([k]) => k).join(', ')} failed)`);
      }
      let n = 0;
      for (const f of fs.readdirSync(dlc).filter((x) => DLC_FOLDER.test(x)).sort()) {
        const dir = path.join(dlc, f);
        const name = fixed ? path.basename(ctx.licence!) : licenceName(), bytes = fixed ?? makeLicence(ctx.edatKeys, ctx.klic, licencePlain(dir));
        const dst = path.join(dir, name);
        if (fs.existsSync(dst) && fs.readFileSync(dst).equals(bytes)) continue;
        fs.writeFileSync(dst, bytes); n++;
      }
      ctx.say(`  licence file ${fixed ? path.basename(ctx.licence!) : licenceName()} ${n ? `written to ${n} folders` : 'already in every folder'}`);
    },
  },
];
PS3_STEPS.forEach((s, i) => { s.n = i + 1; });
