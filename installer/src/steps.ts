// The install steps, in order. Each step is one object; `--from-step <n>` starts at step n (with --resume).
//
// Content steps (4-7, in payload-steps.ts) read installer/payload/<step>/manifest.json through ctx.payload(step).
// Every step must honour ctx.dry (print what it would do, change nothing), write RPCS3 config files only through
// ctx.changes (which backs them up), write game archives only inside ctx.dest, and be safe to run twice (--resume).
import fs from 'node:fs';
import path from 'node:path';
import { OWN_SAVES, SOURCE, TARGET, ownSavesBlock } from './constants.ts';
import type { Changes } from './changes.ts';
import { ENGINE, ID } from './division.ts';
import { engineSteps } from './engine.ts';
import { onlineStep } from './online.ts';
import { saveRepairStep } from './save-repair.ts';
import { discSkip, hddSkip, planCopy, runCopy } from './copy.ts';
import { setGame } from './games-yml.ts';
import { enablePatches, mergePatches, type PatchEntry } from './patches.ts';
import type { Store } from './payload.ts';
import { conferenceStep, fieldsStep, frontendStep, genericRostersStep, launcherStep, leagueStep, logosStep, rosterStep, trophiesStep, uniformsStep, type RosterPrefix } from './payload-steps.ts';
import type { Source } from './rpcs3.ts';
import { retitle } from './sfo.ts';

export interface Ctx {
  src: Source;
  /** the new disc folder (holds PS3_GAME) */
  dest: string;
  /** dev_hdd0/game/<new id> */
  destHdd: string;
  dry: boolean;
  changes: Changes;
  patches: PatchEntry[];
  say: (s?: string) => void;
  /** the files of one content step (payload.ts) */
  payload: (step: string) => Store;
  /** a backup folder for one step's changes to the copy or to savedata (created on first use) */
  backupDir: (what: string) => string;
  /** --force: replace a roster save folder that already exists (after a backup) */
  force: boolean;
  /** --user: the RPCS3 user for the roster save */
  user?: string;
  /** --data: where the data files are, when not next to the exe (engine builds) */
  data?: string;
  /** --roster-prefix */
  rosterPrefix: RosterPrefix;
  /** records something that differed from the base this build was made from (printed in the summary at the end) */
  differ: (s: string) => void;
  /** asks the user a yes/no question; false when nobody can be asked (--yes, no console, dry run) */
  confirm?: (q: string) => Promise<boolean>;
  /** the real-PS3 installer: only the game folder's own launcher art (PS3_GAME/*.PNG), nothing for dev_hdd0/game */
  discOnly?: boolean;
}
export interface Step {
  n: number;
  title: string;
  /** installer/payload/<dir> this step reads, if any */
  payload?: string;
  run(ctx: Ctx): Promise<void> | void;
}

const mb = (n: number) => `${Math.round(n / 1048576).toLocaleString('en-US')} MB`;
function freeBytes(dir: string): number | null {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    try { const s = fs.statfsSync(d); return s.bavail * s.bsize; } catch { /* not there yet */ }
    if (path.dirname(d) === d) return null;
  }
}
async function copyStep(ctx: Ctx, from: string, to: string, skip: typeof discSkip) {
  const plan = planCopy(from, to, skip);
  ctx.say(`  from ${from}`); ctx.say(`  to   ${to}`);
  ctx.say(`  ${plan.items.length} files, ${mb(plan.bytes)}`);
  const byWhy = new Map<string, string[]>();
  for (const s of plan.skipped) byWhy.set(s.why, [...(byWhy.get(s.why) ?? []), s.rel]);
  for (const [why, rels] of byWhy) ctx.say(`  not copied, ${why}: ${rels.length > 4 ? `${rels.slice(0, 3).join(', ')} and ${rels.length - 3} more` : rels.join(', ')}`);
  const free = freeBytes(to);
  if (free !== null) ctx.say(`  free space there: ${mb(free)}`);
  if (free !== null && free < plan.bytes) {
    // a resumed copy needs less; count only what is missing
    const missing = plan.items.reduce((a, it) => a + (fs.existsSync(it.dst) ? 0 : it.size), 0);
    if (free < missing) throw new Error(`not enough free space for the copy: ${mb(missing)} needed, ${mb(free)} free`);
  }
  if (ctx.dry) return;
  const r = await runCopy(plan, ctx.say);
  ctx.say(`  ${r.copied} copied, ${r.kept} already there`);
}

export const STEPS: Step[] = [
  { n: 1, title: 'Copy the game folder', run: (ctx) => copyStep(ctx, ctx.src.disc, ctx.dest, discSkip) },
  { n: 2, title: `Copy the installed ${SOURCE.appVer} update to ${TARGET.serial}`, run: (ctx) => copyStep(ctx, ctx.src.hdd, ctx.destHdd, hddSkip) },
  {
    n: 3, title: `Rename the copy to "${TARGET.title}" (${TARGET.serial})`,
    run(ctx) {
      for (const f of [path.join(ctx.dest, 'PS3_GAME', 'PARAM.SFO'), path.join(ctx.destHdd, 'PARAM.SFO')]) {
        // in a dry run the copy may not exist yet: show the change on the source file, which is what will be copied
        const from = fs.existsSync(f) ? f : f.startsWith(ctx.dest) ? path.join(ctx.src.disc, 'PS3_GAME', 'PARAM.SFO') : path.join(ctx.src.hdd, 'PARAM.SFO');
        const out = retitle(fs.readFileSync(from), TARGET.serial, TARGET.title);
        if (!ctx.changes.write(f, out, { backup: false, what: `TITLE_ID ${TARGET.serial}, TITLE ${TARGET.title}` })) ctx.say(`  ${f}: already renamed`);
      }
    },
  },
  { n: 4, title: "League: dynasty template and default roster (the copy's archives)", payload: 'league', run: leagueStep },
  { n: 0, title: 'Generic rosters: standard-data DB keyed for 100-player rosters', run: genericRostersStep },
  { n: 5, title: "Team logos: menus and score bug (the copy's qkl_interface.ast)", payload: 'logos', run: logosStep },
  { n: 6, title: "Conference logos and title-game logos (the copy's qkl_interface.ast and qkl_fe2ig.ast)", payload: 'conference', run: conferenceStep },
  { n: 7, title: 'Front-end art: title, loading and credits screens, loading images, menu tiles, news art', payload: 'frontend', run: frontendStep },
  { n: 0, title: "Trophies and awards: pictures (the copy's qkl_interface.ast) and names (standard-data DB)", payload: 'trophies', run: trophiesStep },
  { n: 8, title: "Painted fields (the copy's qkl_fe2ig.ast)", payload: 'fields', run: fieldsStep },
  { n: 9, title: `Uniforms: ${ID.dlcPrefix.replace(/_$/, '')} folders in ${TARGET.serial}'s DLC folder`, payload: 'uniforms', run: uniformsStep },
  { n: 10, title: 'Roster save', payload: 'roster', run: rosterStep },
  { n: 11, title: "Launcher art: the copy's icon and backgrounds in RPCS3's game list", payload: 'launcher', run: launcherStep },
  {
    n: 12, title: "Add the copy to RPCS3's game list",
    run(ctx) {
      const f = ctx.src.gamesYml, r = setGame(ctx.changes.read(f), TARGET.serial, ctx.dest);
      if (!r.changed || !ctx.changes.write(f, r.text, { what: `${TARGET.serial} line` })) ctx.say(`  ${f}: already lists ${TARGET.serial}`);
    },
  },
  {
    n: 13, title: 'Per-game settings',
    run(ctx) {
      const dir = path.join(ctx.src.rpcs3, 'config', 'custom_configs');
      const from = path.join(dir, `config_${SOURCE.serial}.yml`), to = path.join(dir, `config_${TARGET.serial}.yml`);
      if (!fs.existsSync(from)) { ctx.say(`  ${SOURCE.title} has no per-game settings; ${TARGET.title} uses RPCS3's defaults`); return; }
      if (!ctx.changes.copy(from, to)) ctx.say(`  ${to}: already the same as ${path.basename(from)}`);
    },
  },
  {
    n: 14, title: 'Game patches',
    run(ctx) {
      const own = { name: OWN_SAVES.name, block: ownSavesBlock(), replace: true };
      const entries = [own, ...ctx.patches], names = entries.map((e) => e.name);
      const pf = path.join(ctx.src.rpcs3, 'patches', 'imported_patch.yml'), cf = path.join(ctx.src.rpcs3, 'config', 'patch_config.yml');
      const m = mergePatches(ctx.changes.read(pf), SOURCE.ppuHash, entries, TARGET);
      for (const [name, r] of Object.entries(m.results)) ctx.say(`  ${r.padEnd(10)} ${name}`);
      for (const d of m.differs) ctx.say(`  note: "${d}" was already there with different patch lines; ${TARGET.title} uses the version that is there`);
      ctx.changes.write(pf, m.text, { what: 'patch entries' });
      const c = enablePatches(ctx.changes.read(cf), SOURCE.ppuHash, names, TARGET);
      ctx.changes.write(cf, c.text, { what: `${c.changed.length} switched on for ${TARGET.serial}` });
      ctx.say(`  ${names.length} entries listed and on for ${TARGET.title} ${TARGET.versions.join('/')}; ${SOURCE.title}'s own switches are not touched`);
    },
  },
];
// numbered in order
STEPS.forEach((s, i) => { s.n = i + 1; });
// a division on the 14Forever engine is installed from a delta (engine.ts); it keeps the last two config steps. Its
// program already holds the game patches, so there is no patch step.
if (ENGINE) { const list = STEPS.find((s) => s.title.startsWith('Add the copy'))!, settings = STEPS.find((s) => s.title === 'Per-game settings')!; STEPS.splice(0, STEPS.length, ...engineSteps(list, settings, [...(ENGINE.online ? [onlineStep()] : []), ...(ENGINE.repairSaves ? [saveRepairStep()] : [])])); }
