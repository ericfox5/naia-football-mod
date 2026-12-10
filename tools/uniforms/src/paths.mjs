// Where things live, from the division config (divisions/<key>/division.json "paths"; tools/division). Everything
// this tool writes goes under BUILD (never in git).
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { loadDivision } from '../../division/division.mjs';
export const DIV = loadDivision();
export const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Shared work folder: extracted stock art, donor templates, masks, number sheets (the same for every division built on
// the same game). D3_UNIFORMS_BUILD is the older name of DIVISION_BUILD_UNIFORMS.
export const BUILD = process.env.D3_UNIFORMS_BUILD || DIV.buildDir('uniforms');
// The division's own run: the mapped CSV, review files and the generated sets in RUN/out.
export const RUN = DIV.buildDir('uniformsRun');
export const DLC_PREFIX = DIV.identity.dlcPrefix; // DLC folder names: <prefix><CONFERENCE SHORT NAME>
// The game archive stock art is read from (read only): the installed copy's. Override with --archive or D3_ARCHIVE.
// Before a division's copy exists (Division II), the base game's archive (paths.baseGame) is read instead.
const archiveIn = (which) => { const p = DIV.pathOrNull(which, 'PS3_GAME', 'USRDIR', 'qkl_fe2ig.ast'); return p && fs.existsSync(p) ? p : null; };
export const DEFAULT_ARCHIVE = process.env.D3_ARCHIVE || archiveIn('gameCopy') || archiveIn('baseGame') || '';
export const DONOR_DIR = path.join(BUILD, 'donor');     // extracted donor bigfiles + derived templates (EA art: not in git)
export const MASK_DIR = path.join(BUILD, 'masks');      // region masks + boxes.json
export const NUMBER_DIR = path.join(BUILD, 'numbers');  // harvested number sheets / name fonts
