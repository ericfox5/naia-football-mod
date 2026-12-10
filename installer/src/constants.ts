// The two games and the patch entries the installer ships. Anything that may need to change after an in-game test is
// data in this file. What belongs to the division (title id, title, names) comes from divisions/<key>/division.json.
import { ID } from './division.ts';

/** The game the user already owns and plays in RPCS3. It is only read. */
export const SOURCE = {
  serial: 'BLUS31159',
  title: 'NCAA Football 14',
  /** APP_VER of the installed update (dev_hdd0/game/BLUS31159/PARAM.SFO). The patches are for this EBOOT only. */
  appVer: '01.02',
  /** RPCS3's id for the 1.02 EBOOT. The copy runs the same EBOOT bytes, so it has the same id. */
  ppuHash: 'PPU-62e25ebc1957382b34f2778554943e40d6d84e3c',
  /** The disc archives in PS3_GAME/USRDIR. All five must be present. */
  archives: ['qkl_boot.ast', 'qkl_fe2ig.ast', 'qkl_interface.ast', 'qkl_misc.ast', 'qkl_stream.ast'],
} as const;

/** The separate copy the installer makes. */
export const TARGET = {
  serial: ID.titleId,   // Division III: DIII00026
  title: ID.title,      // Division III: "D3 Football"
  /** App versions the patch entries are listed and enabled for (the disc says 01.00, the update says 01.02). */
  versions: ['01.00', '01.02'],
};

export interface GameId { serial: string; title: string; versions: readonly string[] }

/** Backups are written next to an RPCS3 file before its first change: <file>.<tag>-<stamp> (Division III: bak-d3). */
export const BACKUP_TAG = ID.backupTag;

/** Entries taken from the private patch file at build time, in install order (the 100-player entry re-writes one
 *  word inside the All-Conference fix's block and must come after it). */
export const SHARED_PATCHES = [
  'FCS mod: preseason All-Conference crash fix',
  'FCS mod: jersey #0',
  'FCS mod: 100-player rosters',
  'FCS mod: 100-player rosters (capacity)',
  'FCS mod: 100-player rosters (player table)',
  'FCS mod: 100-player rosters (offseason)',
  'FCS mod: long snapper recruiting fix',
  'FCS mod: Create-a-Player and Edit Player any jersey number',
] as const;

/** Entries that are never shipped, whatever a name list says. Checked at build time and again at start-up. */
export const NEVER_SHIP: RegExp[] = [/sign-in/i, /do not share/i, /^FCS online:/i, /^Online Dynasty:/i];
export const mayShip = (name: string) => !NEVER_SHIP.some((r) => r.test(name));

// ---- "<title>: own save folders" -----------------------------------------------------------------------------------
// The 1.02 executable holds the title id "BLUS31159" as text in several places. Each row below is one of them. A row
// with patch: true is overwritten with the new id (same length, 9 characters) by an RPCS3 utf8 patch line. To try a
// different set of strings, change this table and raise patchVersion.
//
// STATE, as measured in game:
//   - 2026-11-29: the copy boots as DIII00026. The update, DLC and cache load from dev_hdd0/game/DIII00026. All
//     patches apply. With only the four save-prefix rows and the HDD-cache row patched (entry version 1.0), the
//     in-game save and load screens still used "BLUS31159-" folders: those five rows are not enough on their own.
//   - 2026-11-30: version 1.1 (the five rows plus 0x016db7ac and 0x01741278) WORKS. The copy no longer lists
//     NCAA Football 14's saves and writes DIII00026-* save folders (a DIII00026-PROFILE-NCAA was created).
//   - Confirmed as a set only. Which of 0x016db7ac and 0x01741278 is the one that matters, or whether both are
//     needed, is not known; whether the five 1.0 rows are still needed on top of them is not known either.
//   - 0x0173ba47 is one more copy of the id. It is not patched and what it does is not known.
export type SaveStringStatus = 'confirmed as part of the 1.1 set' | 'not patched';
export interface SaveString { addr: number; what: string; patch: boolean; status: SaveStringStatus }
export const OWN_SAVES = {
  name: `${ID.title}: own save folders`,
  author: ID.toolName,
  patchVersion: '1.1',
  notes: `Title id strings in the 1.02 executable (save folder prefixes, HDD cache folder name and two more) -> the new title id, so ${ID.title} can keep its own saves apart from NCAA Football 14. Version 1.1 confirmed in game on 2026-11-30.`,
  strings: [
    { addr: 0x017586c8, what: 'save folder prefix 1 of 4 (DYNASTY, ROSTER, PROFILE, TUNING)', patch: true, status: 'confirmed as part of the 1.1 set' },
    { addr: 0x017586e0, what: 'save folder prefix 2 of 4', patch: true, status: 'confirmed as part of the 1.1 set' },
    { addr: 0x017586f8, what: 'save folder prefix 3 of 4', patch: true, status: 'confirmed as part of the 1.1 set' },
    { addr: 0x01758710, what: 'save folder prefix 4 of 4', patch: true, status: 'confirmed as part of the 1.1 set' },
    { addr: 0x0175c010, what: 'HDD cache folder name', patch: true, status: 'confirmed as part of the 1.1 set' },
    { addr: 0x016db7ac, what: 'title id string, added in 1.1 (this one or 0x01741278 made the saves move)', patch: true, status: 'confirmed as part of the 1.1 set' },
    { addr: 0x01741278, what: 'title id string, added in 1.1 (this one or 0x016db7ac made the saves move)', patch: true, status: 'confirmed as part of the 1.1 set' },
    { addr: 0x0173ba47, what: 'title id string, use not known', patch: false, status: 'not patched' },
  ] satisfies SaveString[] as SaveString[],
};

const hex8 = (n: number) => `0x${n.toString(16).padStart(8, '0')}`;
/** The own-saves entry as RPCS3 patch text (two-space indent, as it sits under the PPU hash), built from the table. */
export function ownSavesBlock(target: GameId = TARGET): string {
  if (target.serial.length !== SOURCE.serial.length) throw new Error(`the new title id must be ${SOURCE.serial.length} characters, like ${SOURCE.serial}`);
  return [
    `  "${OWN_SAVES.name}":`,
    '    Games:',
    `      "${target.title}":`,
    `        ${target.serial}: [ ${target.versions.join(', ')} ]`,
    `    Author: "${OWN_SAVES.author}"`,
    `    Notes: "${OWN_SAVES.notes}"`,
    `    Patch Version: ${OWN_SAVES.patchVersion}`,
    '    Patch:',
    ...OWN_SAVES.strings.filter((s) => s.patch).map((s) => `      - [ utf8, ${hex8(s.addr)}, "${target.serial}" ]`),
  ].join('\n') + '\n';
}
