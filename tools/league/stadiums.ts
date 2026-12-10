// Stadiums and fields for the division's teams (STAD rows of the control save, the qkl_boot default roster and the
// dynasty template; see control\stadiums\README.md).
//
// * STAD.STAA picks the stadium model (bigfile named after it in qkl_fe2ig.ast): one of the 11 high-school models.
// * STAD.FLID picks the field: bigfile <FLID>_FIELD with <FLID>FIELD_COL (DXT1, 1024x2048 or 2048x4096),
//   <FLID>FIELD_VECTOR and the scene. Plan B: every team keeps its own field id and tools\fields paints that texture
//   (turf, lines and numbers, logo at midfield, school and nickname in the end zones).
// * The CAS field ids (CASGRS, CASTRF, CASBLU, CASMUL; table at ELF 0x1c6f630) make the game compose a Create-a-School
//   field at run time from STAD.EZTA/EZTB/EZBG/EZTC/EZTT/SFFT/... (compositor 0x44650). Tried first (plan A); in game
//   it drew text in one end zone only, the wrong end zone colour, and the EA SPORTS disc at midfield, because it never
//   uses a real team's logo. Those STAD fields are left as the base has them.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadDivision } from '../division/division.mjs';
const DIV = loadDivision();

// The 11 high-school stadium models (qkl_fe2ig.ast bigfiles #575-585 in the D3 copy; names of the stock HS STAD rows).
export interface HsArt { staa: string; region: Region; size: 'large' | 'medium' | 'small'; stock: string }
export type Region = 'NE' | 'MW' | 'NW' | 'SE' | 'SW';
export const HS_ART: HsArt[] = [
  { staa: 'HSTRAD', region: 'NE', size: 'large', stock: 'Northeast Large High School' },
  { staa: 'HSNEMD', region: 'NE', size: 'medium', stock: 'Northeast Medium High School' },
  { staa: 'HSNESM', region: 'NE', size: 'small', stock: 'Northeast Small High School' },
  { staa: 'HSMWMD', region: 'MW', size: 'medium', stock: 'Midwest Medium High School' },
  { staa: 'HSMWSM', region: 'MW', size: 'small', stock: 'Midwest Small High School' },
  { staa: 'HSNWMD', region: 'NW', size: 'medium', stock: 'Northwest Medium High School' },
  { staa: 'HSNWSM', region: 'NW', size: 'small', stock: 'Northwest Small High School' },
  { staa: 'HSMODX', region: 'SE', size: 'large', stock: 'Southeast Large High School' },
  { staa: 'HSSEMD', region: 'SE', size: 'medium', stock: 'Southeast Medium High School' },
  { staa: 'HSSTAD', region: 'SW', size: 'large', stock: 'Southwest Large High School' },
  { staa: 'HSSWSM', region: 'SW', size: 'small', stock: 'Southwest Small High School' },
];
// State -> HS model region: data/state-regions.csv of the division (Division III: the Upper Midwest (WI, MN, IA) and
// the one Oregon school use the Northwest models, which also splits the large Midwest group).
const REGIONS: Region[] = ['NE', 'MW', 'NW', 'SE', 'SW'];
const REGION_OF_STATE: Record<string, Region> = Object.fromEntries(DIV.table('state-regions').map((r) => { if (!REGIONS.includes(r.region as Region)) throw new Error(`state-regions.csv: ${r.state} has region "${r.region}" (one of ${REGIONS.join(', ')})`); return [r.state!, r.region as Region]; }));
// 2026-12-08: on the 14Forever / College Football Revamped base four of the eleven model names hold real FBS stadiums
// (HSTRAD = Colorado State with its live ram, HSSTAD = UNLV, HSMODX = New Mexico, HSSEMD = a 'BW_' stadium; the console froze
// loading HSTRAD). Only the other seven are real school fields, so a pick that lands on one of the four moves to a real one:
//   HSTRAD -> the Northeast field, HSSTAD -> HSSWSM (the only Southwest field), HSMODX / HSSEMD (no Southeast field exists) ->
//   the Midwest field, or the region named in state-regions.csv's optional real_models column (NE, MW or NW) for that state;
//   medium when the capacity is 4000 or more, else small. Teams already on a real field keep the pick they had.
export const REAL_HS = ['HSNEMD', 'HSNESM', 'HSMWMD', 'HSMWSM', 'HSNWMD', 'HSNWSM', 'HSSWSM'];
const REAL_MODELS_OF_STATE: Record<string, string> = Object.fromEntries(DIV.table('state-regions').filter((r) => r.real_models).map((r) => { if (!['NE', 'MW', 'NW'].includes(r.real_models!)) throw new Error(`state-regions.csv: ${r.state} has real_models "${r.real_models}" (NE, MW or NW)`); return [r.state!, r.real_models!]; }));
export function realModel(art: HsArt, state: string, capacity: number): HsArt {
  if (REAL_HS.includes(art.staa)) return art;
  const size = capacity >= 4000 ? 'MD' : 'SM';
  const staa = art.staa === 'HSSTAD' ? 'HSSWSM' : art.staa === 'HSTRAD' ? 'HSNE' + size : 'HS' + (REAL_MODELS_OF_STATE[state] ?? 'MW') + size;
  const a = HS_ART.find((x) => x.staa === staa); if (!a) throw new Error(`no stadium model ${staa}`); return a;
}
export const CAS_FIELDS = ['CASGRS', 'CASTRF', 'CASBLU', 'CASMUL'] as const; // the ELF's table at 0x1c6f630
// Plan B (2026-11-30, after the first in-game test of the CAS fields: one end zone without text, the end zone colour
// wrong and the EA SPORTS disc at midfield, since the compositor never uses a real team's logo): every team keeps its
// own field id, the FLID its STAD row already had (126 distinct ids), and toolsields paints that field's
// <FLID>FIELD_COL texture. Rows whose old FLID has no field bigfile or is shared with another STAD row get a spare
// field id that no STAD row uses (plain or designed 2048x4096/1024x2048 fields in qkl_fe2ig.ast): data/spare-fields.csv
// (keyed by the slot's old field id, so it holds for any division built on the same base; the notes name the D3 teams).
export const SPARE_FIELD: Record<string, string> = DIV.map('spare-fields', 'flid', 'spare');
export const EZ_MAX = 15; // EZTA/EZTB are 16-byte strings; Teambuilder saves use up to 16 characters, we keep one spare
// Optional data/stadium-cities.csv (team, cyid, stat, city): the template CITY row the stadium points at (STAD.SCYD = the
// "City, State" on the Play Now stadium card and the weather) and the state index (STAD.STAT), plus the stadium's real
// town when it is not the school's (STAD.SCIT). The game's CITY table is a fixed list (227 rows), so cyid is the nearest
// listed city in the stadium's state. Without the table the base slot's old values stay (2026-12-06: Bloomsburg showed
// "Colorado Springs").
const CITY_OF: Record<string, Record<string, number | string>> = Object.fromEntries(DIV.table('stadium-cities').map((r) => [r.team!, { SCYD: Number(r.cyid), STAT: Number(r.stat), ...(r.city ? { SCIT: r.city } : {}) }]));
export const DEFAULT_CAPACITY = 4000; // when the real capacity is not sourced (the old FBS row held up to 101,821)

// End zone text where the name does not fit or reads badly: data/end-zone.csv (kind school: key = team as in the team
// list; kind nickname: key = the nickname)
const ezOf = (kind: string) => Object.fromEntries(DIV.table('end-zone').filter((r) => r.kind === kind).map((r) => [r.key!, r.text!]));
const SCHOOL_EZ: Record<string, string> = ezOf('school');
const NICK_EZ: Record<string, string> = ezOf('nickname');
export function endZoneTexts(team: string, nickname: string): [string, string] {
  const school = SCHOOL_EZ[team] ?? team.replace(/\s*\([^)]*\)/g, '').toUpperCase();
  let nick = NICK_EZ[nickname] ?? nickname.toUpperCase();
  if (nick.length > EZ_MAX) nick = nick.split(/\s+/).pop()!;
  for (const [k, v] of [['school', school], ['nickname', nick]] as const) if (v.length > EZ_MAX || !/^[\x20-\x7e]+$/.test(v)) throw new Error(`${team}: end zone ${k} "${v}" does not fit ${EZ_MAX} ASCII characters`);
  return [school, nick];
}

// ---------------------------------------------------------------- colours
type RGB = [number, number, number];
const lin = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export const lum = ([r, g, b]: RGB) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const contrast = (a: RGB, b: RGB) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
export const TURF: RGB = [65, 84, 40]; // mean colour of the CASTRF texture's playing surface (rows 600-1400)
const WHITE: RGB = [255, 255, 255], BLACK: RGB = [20, 20, 20];
const hex = (c: RGB) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
const greenish = ([r, g, b]: RGB) => g > r + 25 && g > b + 15;
const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const best = (bg: RGB, cands: RGB[]) => cands.reduce((m, c) => (contrast(c, bg) > contrast(m, bg) ? c : m));

export interface FieldLook { fill: boolean; ezbg: RGB | null; text: RGB; trim: RGB; why: string }
// End zone painted in the primary colour only when it reads well: primary not green, clearly apart from the turf, and a
// text colour (secondary, white or black) with contrast >= 3 on it (the WCAG level for large text). Otherwise the end zone stays turf and the text is
// the primary (the secondary or white when the primary is green), outlined in the colour that stands out most from it.
export function fieldLook(p: RGB, s: RGB): FieldLook {
  if (!greenish(p) && dist(p, TURF) > 60) {
    const text = contrast(s, p) >= 3 ? s : best(p, [WHITE, BLACK]);
    if (contrast(text, p) >= 3) {
      const trim = best(text, [p, s, WHITE, BLACK].filter((c) => dist(c, text) > 30));
      return { fill: true, ezbg: lum(p) < 0.004 ? BLACK : p, text, trim, why: `primary ${hex(p)} end zone, text ${hex(text)} (contrast ${contrast(text, p).toFixed(1)})` };
    }
  }
  const t = !greenish(p) ? p : !greenish(s) && contrast(s, TURF) >= 2 ? s : WHITE;
  const trim = best(t, [s, p, WHITE, BLACK].filter((c) => dist(c, t) > 30));
  return { fill: false, ezbg: null, text: t, trim, why: `turf end zone (${greenish(p) ? 'green primary' : `primary ${hex(p)} too close to the turf or no text colour reads on it`}), text ${hex(t)} outlined ${hex(trim)} (contrast text/outline ${contrast(t, trim).toFixed(1)})` };
}

// ---------------------------------------------------------------- per-team plan
export interface StadiumIn { team: string; nickname: string; state: string; rank: number; sgid: number; flid: string; primary: RGB; secondary: RGB }
export interface StadiumOut {
  team: string; sgid: number; region: Region; art: HsArt; name: string; nameSource: string; capacity: number; capSource: string;
  ezta: string; eztb: string; look: FieldLook; oldFlid: string; fields: Record<string, string | number>;
}
interface NameRow { team: string; stadium: string; capacity: string; status: string; source: string }
export function loadStadiumNames(path: string): Map<string, NameRow> {
  const m = new Map<string, NameRow>(); if (!existsSync(path)) return m;
  const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean); const head = splitCsv(lines.shift()!);
  for (const l of lines) { const c = splitCsv(l); const r = Object.fromEntries(head.map((h, i) => [h, c[i] ?? ''])) as unknown as NameRow; m.set(r.team, r); }
  return m;
}
function splitCsv(l: string): string[] { const out: string[] = []; let cell = '', q = false; for (let i = 0; i < l.length; i++) { const c = l[i]!; if (q) { if (c === '"') { if (l[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cell); cell = ''; } else cell += c; } out.push(cell); return out; }

export function planStadiums(teams: StadiumIn[], names: Map<string, NameRow>, snamBytes: number): StadiumOut[] {
  const out: StadiumOut[] = [];
  const byRegion = new Map<Region, StadiumIn[]>();
  for (const t of teams) { const r = REGION_OF_STATE[t.state]; if (!r) throw new Error(`${t.team}: no stadium region for state "${t.state}"`); byRegion.set(r, [...(byRegion.get(r) ?? []), t]); }
  for (const [region, list] of byRegion) {
    // the region's models from large to small; teams in poll order fill them in equal shares (best teams get the
    // biggest model)
    const arts = HS_ART.filter((a) => a.region === region);
    const sorted = [...list].sort((a, b) => a.rank - b.rank);
    sorted.forEach((t, k) => {
      const picked = arts[Math.min(arts.length - 1, Math.floor((k * arts.length) / sorted.length))]!;
      const [ezta, eztb] = endZoneTexts(t.team, t.nickname);
      const look = fieldLook(t.primary, t.secondary);
      const n = names.get(t.team); const real = n?.status === 'ok' && n.stadium && Buffer.byteLength(n.stadium, 'latin1') < snamBytes && /^[\x20-\x7e]+$/.test(n.stadium) ? n.stadium : '';
      const cap = real && /^\d+$/.test(n!.capacity) && Number(n!.capacity) >= 500 && Number(n!.capacity) <= 40000 ? Number(n!.capacity) : 0;
      const art = realModel(picked, t.state, cap || DEFAULT_CAPACITY);
      const name = real || `${t.team.replace(/\s*\([^)]*\)/g, '')} Stadium`.slice(0, snamBytes - 1);
      out.push({
        team: t.team, sgid: t.sgid, region, art, name, nameSource: real ? n!.source : 'placeholder', capacity: cap || DEFAULT_CAPACITY, capSource: cap ? n!.source : 'default',
        ezta, eztb, look,
        oldFlid: t.flid,
        // the CAS-only fields (EZTA ... SFUT) stay as the base has them: they are read only for a CAS field id
        fields: { STAA: art.staa, FLID: SPARE_FIELD[t.flid] ?? t.flid, SNAM: name, STNN: '' /* no nickname: the base slot's is a real FBS stadium's (The Swamp, Death Valley ...) */, SCAP: cap || DEFAULT_CAPACITY, ...(CITY_OF[t.team] ?? {}) },
      });
    });
  }
  return out.sort((a, b) => a.sgid - b.sgid);
}
export const STADIUM_FIELDS = ['STAA', 'FLID', 'SNAM', 'STNN', 'SCAP', ...(Object.keys(CITY_OF).length ? ['SCYD', 'STAT'] : [])];
export const rgbHex = (c: RGB) => hex(c);
export const namesPath = (controlDir: string) => join(controlDir, 'stadiums', 'stadium-names.csv');
