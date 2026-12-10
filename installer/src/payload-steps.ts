// The four content steps. Each reads its payload folder's manifest.json (see payload.ts and gather.mjs) and writes
// only into the D3 copy (its archives, its dev_hdd0/game/<id> folder) or, for the roster, into the user's savedata
// folder under new folder names. Every step is safe to run again: what is already in place is left alone.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { SOURCE, TARGET } from './constants.ts';
import { ID, DLC_FOLDER } from './division.ts';
import { hasEntry, hex16, insertLogos, parseToc, readEntry, replaceEntry, replaceSlots, sha256, texInfo, texLabel, archiveSize, archiveTocOf, type Logo, type SlotStream } from './bgfa.ts';
import { inflateSync } from 'node:zlib';
import { parseTdb } from './lib/tdb/index.ts';
import { STDA_ENTRY_HASH, editStandardData, genericRosterStride, isStandardDataDb, rewriteStandardData } from './lib/ncaa14/stda.ts';
import { homeUser } from './rpcs3.ts';
import { readSfo, setSfoStrings } from './sfo.ts';
import type { Ctx } from './steps.ts';

const sha1 = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');
const sha1File = (f: string) => { const h = createHash('sha1'), fd = fs.openSync(f, 'r'), buf = Buffer.alloc(1 << 20); try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); } return h.digest('hex'); };
const safeRel = (rel: string) => { const n = path.normalize(rel); if (path.isAbsolute(n) || n.startsWith('..') || /[:*?"<>|]/.test(n)) throw new Error(`unsafe path in a manifest: ${rel}`); return n; };
export class StepRefused extends Error {}

/** The copy's archive. In a dry run before the copy exists: the original's, opened read-only, since step 1 copies it
 *  byte for byte (the dry run then shows what would happen to the copy). */
const notedSource = new Set<string>();
function copyOrSource(ctx: Ctx, name: string): string {
  const f = path.join(ctx.dest, 'PS3_GAME', 'USRDIR', name);
  if (fs.existsSync(f)) return f;
  if (!ctx.dry) throw new Error(`${f} is missing: copy the game first (step 1)`);
  if (!notedSource.has(name)) { notedSource.add(name); ctx.say(`  (the copy does not exist yet: checked against the original ${name}, which step 1 copies)`); }
  return path.join(ctx.src.disc, 'PS3_GAME', 'USRDIR', name);
}

// ---- 4. league: archive entry replacements --------------------------------------------------------------------------
// usize: the entry's unpacked size when the file is a compressed (zlib) stream, e.g. the per-slot uniform XMLs
export interface LeagueManifest { entries: { archive: string; hash: string; replaces: string[]; file: string; sha256: string; bytes: number; usize?: number; note?: string }[] }
export const ALLOWED_ARCHIVES = new Set<string>(SOURCE.archives);
export function leagueStep(ctx: Ctx) {
  const st = ctx.payload('league'), m = st.manifest<LeagueManifest>();
  if (!st.available || !m) { ctx.say(`  nothing to install: ${st.why}`); return; }
  if (!m.entries.length) { ctx.say('  the league payload lists no archive entries yet'); return; }
  const refused: string[] = [], differed: string[] = []; let written = 0, already = 0;
  for (const it of m.entries) {
    const name = it.archive.toLowerCase();
    if (!ALLOWED_ARCHIVES.has(name)) throw new Error(`league manifest: ${it.archive} is not a disc archive`);
    if (!/^[0-9a-f]{16}$/i.test(it.hash)) throw new Error(`league manifest: entry hash ${it.hash} is not 16 hex digits`);
    const bytes = st.read(safeRel(it.file));
    if (bytes.length !== it.bytes || sha256(bytes) !== it.sha256.toLowerCase()) throw new Error(`league payload ${it.file} does not match its manifest`);
    const archive = copyOrSource(ctx, name);
    // any base: these are complete entries (a database, a uniform XML, a movie), so on a base whose original is not
    // known the whole entry is replaced, as long as it is the same kind of entry
    const accept = (cur: Buffer) => {
      if (bytes.subarray(0, 2).toString('latin1') === 'DB' && cur.subarray(0, 2).toString('latin1') !== 'DB') return 'it is not a database entry';
      if (it.usize !== undefined && cur[0] !== 0x78 && cur.subarray(0, 5).toString('latin1') !== '<?xml' && cur[0] !== 0x3c) return 'it is not a compressed or XML entry';
      return null;
    };
    const r = replaceEntry(archive, BigInt(`0x${it.hash}`), bytes, { replaces: it.replaces, backupDir: ctx.backupDir('league'), dry: ctx.dry, usize: it.usize, shrinkInPlace: it.usize !== undefined, note: it.note, anyBase: true, accept });
    const label = `${name} ${it.hash}${it.note ? ` (${it.note.split(' (')[0]})` : ''}`;
    if (r.status === 'already') already++; else if (r.status === 'refused') { refused.push(`${label}: ${r.note}`); } else written++;
    if (r.baseDiffers) differed.push(label);
    if (m.entries.length <= 12 || r.status === 'refused' || r.how === 'appended') ctx.say(`  ${r.status.padEnd(11)} ${label}: ${r.note}`);
  }
  ctx.say(`  ${m.entries.length} entries: ${written} ${ctx.dry ? 'would be written' : 'written'}, ${already} already in place, ${refused.length} not written`);
  if (differed.length) ctx.differ(`league data: ${differed.length} of ${m.entries.length} archive entries were not the originals this build was made from; they were replaced whole${differed.length <= 4 ? ` (${differed.join('; ')})` : ''}`);
  for (const x of refused) ctx.differ(`league data NOT written: ${x}`);
}

// ---- 5. generic rosters: the standard-data DB re-keyed to 100-player ids -----------------------------------------------
// The 100-player roster patches key a player by TGID * 100 + slot. The generic opponents' rosters live in the
// standard-data DB (entry b57b5e0ae8e74714, in qkl_boot.ast and qkl_fe2ig.ast); in a stock or CFBR game (and in the
// FCS mod as downloaded) they are keyed at 70 and must be re-keyed, or a generic team's players resolve to another
// team. The FCS project's install had it done already. Ported from football-sim-project bridge/src/stda.ts and
// packages/ncaa14 (via CFBR-roster-patch src/lib): the DB is rewritten at the same length, in place.
export function genericRostersStep(ctx: Ctx) {
  for (const name of ['qkl_boot.ast', 'qkl_fe2ig.ast']) {
    const archive = copyOrSource(ctx, name);
    if (!hasEntry(archive, STDA_ENTRY_HASH)) { ctx.say(`  ${name}: no standard-data DB; nothing to do`); continue; }
    const cur = readEntry(archive, STDA_ENTRY_HASH);
    if (cur.rec.csize !== cur.rec.usize) { ctx.differ(`generic rosters: the standard-data DB in ${name} is stored compressed; not re-keyed`); continue; }
    const db = parseTdb(new Uint8Array(cur.bytes.buffer, cur.bytes.byteOffset, cur.bytes.length));
    if (!isStandardDataDb(db)) { ctx.differ(`generic rosters: entry ${hex16(STDA_ENTRY_HASH)} in ${name} is not the standard-data DB; left alone`); continue; }
    const stride = genericRosterStride(db);
    if (stride === 100) { ctx.say(`  ${name}: generic rosters already keyed at 100`); continue; }
    const rw = rewriteStandardData(new Uint8Array(cur.bytes.buffer, cur.bytes.byteOffset, cur.bytes.length), { to: 100 });
    const next = Buffer.from(rw.bytes.buffer, rw.bytes.byteOffset, rw.bytes.length);
    if (next.length !== cur.bytes.length) throw new Error(`${name}: the re-keyed standard-data DB changed length`);
    const r = replaceEntry(archive, STDA_ENTRY_HASH, next, { replaces: [cur.sha], backupDir: ctx.backupDir('generic-rosters'), dry: ctx.dry, note: `standard-data DB re-keyed ${stride} -> 100` });
    ctx.say(`  ${name}: ${r.status === 'written' || r.status === 'would write' ? `${ctx.dry ? 'would re-key' : 're-keyed'} ${rw.result.cells} ids from ${stride} to 100 (teams ${rw.result.teams.join(', ')})` : `${r.status}: ${r.note}`}`);
    if (stride !== 100) ctx.differ(`generic rosters: ${name} was keyed at ${stride}; re-keyed to 100 for the 100-player patches`);
  }
}

// ---- 5. logos -------------------------------------------------------------------------------------------------------
export interface LogoManifest { format: 'zlib-dds'; scorebug: boolean; logos: { tlgl: number; team: string; file: string; sha256: string; bytes: number; usize: number }[]; missing?: string[] }
export function logosStep(ctx: Ctx) {
  const st = ctx.payload('logos'), m = st.manifest<LogoManifest>();
  if (!st.available || !m) { ctx.say(`  nothing to install: ${st.why}`); return; }
  if (m.format !== 'zlib-dds') throw new Error(`logo payload format ${m.format} is not known`);
  const seen = new Map<number, string>();
  const logos: Logo[] = m.logos.map((l) => {
    if (seen.has(l.tlgl)) throw new Error(`logo payload: TLGL ${l.tlgl} given to both ${seen.get(l.tlgl)} and ${l.team}`);
    seen.set(l.tlgl, l.team);
    const raw = st.read(safeRel(l.file));
    if (raw.length !== l.bytes || sha256(raw) !== l.sha256) throw new Error(`logo payload ${l.file} does not match its manifest`);
    return { tlgl: l.tlgl, team: l.team, raw, usize: l.usize };
  });
  if (m.missing?.length) ctx.say(`  no logo in the payload for: ${m.missing.join(', ')} (they keep the logo of the slot's old team)`);
  const archive = copyOrSource(ctx, 'qkl_interface.ast');
  const r = insertLogos(archive, logos, { backupDir: ctx.backupDir('logos'), dry: ctx.dry, scorebug: m.scorebug });
  ctx.say(`  ${ctx.dry ? 'would write' : 'written'}: ${r.written.length} logo slots, ${r.already} already in place, ${r.skipped.length} skipped; ${r.note}`);
  if (r.skipped.length) { ctx.say(`  skipped (slot of another size or format): ${r.skipped.slice(0, 6).join(', ')}${r.skipped.length > 6 ? ' ...' : ''}`); ctx.differ(`team logos: ${r.skipped.length} slots have another size or format in this game and were left alone`); }
}

// ---- 6. uniforms ------------------------------------------------------------------------------------------------------
export interface UniformManifest { files: Record<string, { sha1: string; bytes: number }> }
export async function uniformsStep(ctx: Ctx) {
  const st = ctx.payload('uniforms'), m = st.manifest<UniformManifest>();
  if (!st.available || !m) { ctx.say(`  nothing to install: ${st.why}`); return; }
  const dlc = path.join(ctx.destHdd, 'USRDIR', 'DLC');
  const entries = Object.entries(m.files), folders = new Set<string>();
  let copied = 0, kept = 0, bytes = 0;
  for (const [rel, want] of entries) {
    const r = safeRel(rel), folder = r.split(path.sep)[0]!;
    if (!DLC_FOLDER.test(folder) || r.split(path.sep).length !== 2) throw new Error(`uniform payload: ${rel} is not ${ID.dlcPrefix}<NAME>/<file>`);
    folders.add(folder);
    const dst = path.join(dlc, r);
    let same = false; try { same = fs.statSync(dst).size === want.bytes && sha1File(dst) === want.sha1; } catch { /* not there */ }
    if (same) { kept++; continue; }
    copied++; bytes += want.bytes;
    if (ctx.dry) continue;
    const src = st.file(r);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (src) { if (sha1File(src) !== want.sha1) throw new Error(`uniform payload ${rel} does not match its sha1`); fs.copyFileSync(src, dst); }
    else { const b = st.read(r); if (sha1(b) !== want.sha1) throw new Error(`uniform payload ${rel} does not match its sha1`); fs.writeFileSync(dst, b); }
    if (sha1File(dst) !== want.sha1) throw new Error(`${dst} does not read back as its sha1`);
  }
  ctx.say(`  ${[...folders].sort().join(', ')} -> ${dlc}`);
  ctx.say(`  ${entries.length} files: ${ctx.dry ? `${copied} would be copied` : `${copied} copied`} (${Math.round(bytes / 1048576)} MB), ${kept} already in place (sha1 checked)`);
}

// ---- 7. roster save -----------------------------------------------------------------------------------------------
export interface RosterManifest { saves: { dir: string; files: Record<string, { sha256: string; bytes: number }> }[] }
export type RosterPrefix = 'source' | 'target' | 'both';
/** The folder names a save is installed under. "target" (the default) is the name with the new title id
 *  (DIII00026-...), which the copy reads with the own-saves patch (confirmed 2026-11-30); "source" is the name as
 *  built (BLUS31159-...), which only NCAA Football 14 lists. */
export function rosterNames(dir: string, prefix: RosterPrefix): string[] {
  const renamed = dir.startsWith(`${SOURCE.serial}-`) ? `${TARGET.serial}-${dir.slice(SOURCE.serial.length + 1)}` : dir;
  return prefix === 'source' ? [dir] : prefix === 'target' ? [renamed] : [...new Set([dir, renamed])];
}
/** The save's files for one folder name: PARAM.SFO's SAVEDATA_DIRECTORY must name the folder. */
export function saveFilesFor(files: Map<string, Buffer>, name: string): Map<string, Buffer> {
  const out = new Map(files), sfo = files.get('PARAM.SFO');
  if (sfo && readSfo(sfo).SAVEDATA_DIRECTORY !== name) out.set('PARAM.SFO', setSfoStrings(sfo, { SAVEDATA_DIRECTORY: name }));
  return out;
}
export async function rosterStep(ctx: Ctx) {
  const st = ctx.payload('roster'), m = st.manifest<RosterManifest>();
  if (!st.available || !m) { ctx.say(`  nothing to install: ${st.why}`); return; }
  const u = homeUser(ctx.src.rpcs3, ctx.src.hdd0, ctx.user);
  if ('error' in u) throw new StepRefused(u.error);
  const savedata = path.join(ctx.src.hdd0, 'home', u.id, 'savedata');
  ctx.say(`  RPCS3 user ${u.id} (${u.how}): ${savedata}`);
  for (const s of m.saves) {
    if (!/^[A-Z0-9]{9}-[A-Z0-9_-]+$/.test(s.dir)) throw new Error(`roster payload: ${s.dir} is not a save folder name`);
    const files = new Map<string, Buffer>();
    for (const [name, want] of Object.entries(s.files)) {
      const b = st.read(path.join(s.dir, safeRel(name)));
      if (b.length !== want.bytes || sha256(b) !== want.sha256) throw new Error(`roster payload ${s.dir}/${name} does not match its manifest`);
      files.set(name, b);
    }
    if (!files.has('USR-DATA') || !files.has('PARAM.SFO')) throw new Error(`roster payload ${s.dir} has no USR-DATA or PARAM.SFO`);
    for (const name of rosterNames(s.dir, ctx.rosterPrefix)) {
      const dir = path.join(savedata, name), want = saveFilesFor(files, name);
      const exists = fs.existsSync(dir);
      const same = exists && [...want].every(([n, b]) => { try { return fs.readFileSync(path.join(dir, n)).equals(b); } catch { return false; } });
      if (same) { ctx.say(`  ${name}: already installed`); continue; }
      let replace = ctx.force;
      if (exists && !replace) {
        if (ctx.dry) { ctx.say(`  ${name}: already there with other contents (your own edits?); a real run asks before replacing it`); continue; }
        replace = (await ctx.confirm?.(`  The roster save ${name} already exists and differs from this build's (your own edits?).
  Replace it? The old one is backed up first.`)) ?? false;
        if (!replace) { ctx.say(`  ${name}: kept as it is (run with --force to replace it)`); continue; }
      }
      if (ctx.dry) { ctx.say(`  would ${exists ? 'replace (after a backup)' : 'create'} ${dir}`); continue; }
      if (exists) {
        const to = path.join(ctx.backupDir('roster'), name);
        fs.cpSync(dir, to, { recursive: true, errorOnExist: true, force: false });
        fs.rmSync(dir, { recursive: true });
        ctx.say(`  ${name}: the old save was moved to ${to}`);
      }
      fs.mkdirSync(dir, { recursive: true });
      for (const [n, b] of want) fs.writeFileSync(path.join(dir, n), b);
      ctx.say(`  ${name}: installed (${want.size} files, USR-DATA sha256 ${sha256(want.get('USR-DATA')!).slice(0, 12)})`);
    }
  }
}
export { hex16 };

// ---- 6. conference logos and title-game logos --------------------------------------------------------------------------
// tools/conference builds new art for some slots of two "swappables" bigfiles: conflogos (305ae6dd00ddc25c, slot id =
// CGID) and bowllogos (e3f9a2f5efa33906, slot id = BOWL.BLGO of the conference title game). Each target lists every
// archive of the copy the entry is written into: conflogos is in both qkl_interface.ast and qkl_fe2ig.ast and which one
// the game reads is not known, so both get it; an archive that turns out not to hold the entry is skipped.
export interface ConferenceManifest {
  format: 'zlib-dds'; shared: string;
  targets: { name: string; entry: string; archives: string[]; replaces: string[]; slots: { id: number; innerHash: string; conference: string; file: string; sha256: string; bytes: number; usize: number; ddsSha256: string; originalDdsSha256: string }[] }[];
}
export function conferenceStep(ctx: Ctx) {
  const st = ctx.payload('conference'), m = st.manifest<ConferenceManifest>();
  if (!st.available || !m) { ctx.say(`  nothing to install: ${st.why}`); return; }
  if (m.format !== 'zlib-dds') throw new Error(`conference payload format ${m.format} is not known`);
  const refused: string[] = [];
  for (const t of m.targets) {
    if (!/^[0-9a-f]{16}$/i.test(t.entry)) throw new Error(`conference manifest: entry ${t.entry} is not 16 hex digits`);
    const slots: SlotStream[] = t.slots.map((s) => {
      if (/(^|[\\/])(check|alt)[\\/]/i.test(s.file)) throw new Error(`conference payload: ${s.file} is a test or alternative file, never installed`);
      const raw = st.read(safeRel(s.file));
      if (raw.length !== s.bytes || sha256(raw) !== s.sha256) throw new Error(`conference payload ${s.file} does not match its manifest`);
      return { innerHash: BigInt(`0x${s.innerHash}`), label: `${t.name} ${s.id} ${s.conference}`, raw, usize: s.usize, ddsSha256: s.ddsSha256, originalDdsSha256: s.originalDdsSha256 };
    });
    for (const a of t.archives) {
      const name = a.toLowerCase();
      if (!ALLOWED_ARCHIVES.has(name)) throw new Error(`conference manifest: ${a} is not a disc archive`);
      const archive = copyOrSource(ctx, name), hash = BigInt(`0x${t.entry}`);
      if (!hasEntry(archive, hash)) { ctx.say(`  ${t.name} in ${name}: the archive has no entry ${t.entry}; skipped`); continue; }
      const r = replaceSlots(archive, hash, slots, { replaces: t.replaces, backupDir: ctx.backupDir('conference'), dry: ctx.dry, note: `${t.name} (${slots.length} slots)`, anyBase: true });
      ctx.say(`  ${r.status.padEnd(11)} ${t.name} in ${name}: ${r.note}`);
      if (r.skipped.length) ctx.say(`  skipped: ${r.skipped.join(', ')}`);
      if (r.baseDiffers) ctx.differ(`conference art: ${t.name} in ${name} was not the original this build was made from${r.skipped.length ? `; ${r.skipped.length} slots skipped` : '; every slot kept its format and was replaced'}`);
      if (r.status === 'refused') refused.push(`${t.name} in ${name}: ${r.note}`);
    }
    ctx.say(`  ${t.name}: ${t.slots.map((s) => `${s.id} ${s.conference}`).join(', ')}`);
  }
  for (const x of refused) ctx.differ(`conference art NOT written: ${x}`);
}

// ---- 7. painted fields ------------------------------------------------------------------------------------------------
// One replacement per team for its field bigfile (<FLID>_FIELD_big) in the copy's qkl_fe2ig.ast, made by tools/fields.
// Each entry is found by name hash and written only over the original it was made for. A new stream that fits the old
// slot is written there (the TOC csize/usize set to the new lengths); a longer one goes to the end of the archive. The
// original stored bytes are backed up first (about 450 MB for all 126). Large: shipped in the side folder.
export interface FieldsManifest { archive: string; entries: { flid: string; team: string; hash: string; file: string; sha256: string; bytes: number; usize: number; replaces: string[]; fitsInPlace: boolean; texture?: { name: string; width: number; height: number; fourcc: string } }[] }
/** Whether a stored entry is a field bigfile whose <FLID>FIELD_COL texture has the expected size. */
export function fieldProblem(cur: Buffer, flid: string, tex?: { width: number; height: number; fourcc: string }): string | null {
  let toc; try { toc = parseToc(cur); } catch { return 'it is not a field bigfile'; }
  const col = toc.entries.find((x) => x.name === `${flid}FIELD_COL`);
  if (!col) return `it has no ${flid}FIELD_COL texture`;
  if (!tex) return null;
  const raw = cur.subarray(col.off, col.off + col.csize), t = texInfo(raw[0] === 0x78 ? inflateSync(raw) : raw);
  // the whole bigfile is replaced (texture included), so only the field's size matters, not the base's DXT format
  if (!t || t.width !== tex.width || t.height !== tex.height) return `its field texture is ${texLabel(t)}, not ${tex.width}x${tex.height}`;
  return null;
}
const OFFSET_LIMIT = 2 ** 32;
export function fieldsStep(ctx: Ctx) {
  const st = ctx.payload('fields'), m = st.manifest<FieldsManifest>();
  if (!st.available || !m) { ctx.say(`  nothing to install: ${st.why}`); return; }
  if (!m.entries.length) { ctx.say('  the fields payload lists no entries'); return; }
  const name = m.archive.toLowerCase();
  if (!ALLOWED_ARCHIVES.has(name)) throw new Error(`fields manifest: ${m.archive} is not a disc archive`);
  const archive = copyOrSource(ctx, name), size = archiveSize(archive);
  // the archive's 4-byte offsets: everything that may be appended must still start below 4 GiB. Measured on this
  // archive: an entry is appended when it is longer than the slot it replaces here (CFBR's slots differ)
  const fd = fs.openSync(archive, 'r'); let slotOf: Map<bigint, number>;
  try { slotOf = new Map(archiveTocOf(fd).entries.map((e) => [e.hash, e.csize])); } finally { fs.closeSync(fd); }
  const appendBytes = m.entries.filter((e) => e.bytes > (slotOf.get(BigInt(`0x${e.hash}`)) ?? 0)).reduce((a, e) => a + e.bytes + 16, 0);
  ctx.say(`  ${name}: ${(size / 1048576).toFixed(1)} MB; up to ${(appendBytes / 1048576).toFixed(1)} MB appended; offset room left after: ${((OFFSET_LIMIT - size - appendBytes) / 1048576).toFixed(1)} MB`);
  if (size + appendBytes >= OFFSET_LIMIT) { ctx.differ(`painted fields NOT written: ${name} is ${size} bytes, too large to append ${appendBytes} more within its 4-byte offsets`); return; }
  const count = { inPlace: 0, appended: 0, already: 0, differs: 0, refused: [] as string[] }; let written = 0;
  for (const e of m.entries) {
    if (!/^[0-9a-f]{16}$/i.test(e.hash)) throw new Error(`fields manifest: ${e.flid} hash ${e.hash} is not 16 hex digits`);
    const bytes = st.read(safeRel(e.file));
    if (bytes.length !== e.bytes || sha256(bytes) !== e.sha256) throw new Error(`fields payload ${e.file} does not match its manifest`);
    const r = replaceEntry(archive, BigInt(`0x${e.hash}`), bytes, { replaces: e.replaces, backupDir: ctx.backupDir('fields'), dry: ctx.dry, usize: e.usize, shrinkInPlace: true, note: `${e.flid} field (${e.team})`, anyBase: true, accept: (cur) => fieldProblem(cur, e.flid, e.texture) });
    if (r.baseDiffers) count.differs++;
    if (r.status === 'already') count.already++;
    else if (r.status === 'refused') { count.refused.push(`${e.flid} (${e.team})`); ctx.say(`  refused ${e.flid} (${e.team}): ${r.note}`); }
    else { written += bytes.length; if (r.how === 'appended') { count.appended++; ctx.say(`  ${r.status} ${e.flid} (${e.team}): ${r.note}`); } else count.inPlace++; }
  }
  ctx.say(`  ${m.entries.length} fields: ${count.inPlace} ${ctx.dry ? 'would be written' : 'written'} in place, ${count.appended} appended, ${count.already} already in place, ${count.refused.length} refused (${(written / 1048576).toFixed(1)} MB${ctx.dry ? ' to write' : ' written'})`);
  if (count.differs) ctx.differ(`painted fields: ${count.differs} field entries were not the originals this build was made from; replaced whole after checking each is a field with a texture of the expected size`);
  if (count.refused.length) ctx.differ(`painted fields NOT written for ${count.refused.length} teams (not a field of the expected size in this game): ${count.refused.slice(0, 6).join(', ')}${count.refused.length > 6 ? ' ...' : ''}`);
}

// ---- 7. front-end art: title, loading and credits screens, loading images, menu tiles, news art ------------------------
// Made by tools/frontend (build_frontend.py). One target per (archive, entry): Apt packages and "swappables" bigfiles in
// qkl_boot.ast and qkl_interface.ast. Slots are found by inner hash and written like the conference logos. The guard
// also takes the slot level (slotGuard): an entry changed by an earlier D3 install (for example one that held the
// credits screen back) is accepted when every slot to write holds its original, an earlier D3 version or the new art.
// A refusal does not stop the install: this art is cosmetic; the step says which targets were left alone.
export interface FrontendManifest {
  format: 'zlib-dds'; held?: string[];
  targets: { name: string; archive: string; entry: string; replaces: string[]; slots: { innerHash: string; label: string; file: string; sha256: string; bytes: number; usize: number; ddsSha256: string; originalDdsSha256: string; acceptDds?: string[] }[] }[];
}
export function frontendStep(ctx: Ctx) {
  const st = ctx.payload('frontend'), m = st.manifest<FrontendManifest>();
  if (!st.available || !m) { ctx.say(`  nothing to install: ${st.why}`); return; }
  if (m.format !== 'zlib-dds') throw new Error(`frontend payload format ${m.format} is not known`);
  if (m.held?.length) ctx.say(`  held back in this build: ${m.held.join(', ')}`);
  const refused: string[] = []; let slotsDone = 0;
  for (const t of m.targets) {
    const name = t.archive.toLowerCase();
    if (!ALLOWED_ARCHIVES.has(name) || !/^[0-9a-f]{16}$/i.test(t.entry)) throw new Error(`frontend manifest: bad target ${t.name}`);
    if (!t.slots.length) continue;
    // FRONTEND_SKIP=name,name: leave these targets out (the 14Forever qkl_fe2ig.ast has no room past 4 GiB to append to)
    if ((process.env.FRONTEND_SKIP ?? '').split(',').includes(t.name)) { ctx.say(`  ${t.name}: skipped (FRONTEND_SKIP)`); continue; }
    const slots: SlotStream[] = t.slots.map((s) => {
      const raw = st.read(safeRel(s.file));
      if (raw.length !== s.bytes || sha256(raw) !== s.sha256) throw new Error(`frontend payload ${s.file} does not match its manifest`);
      return { innerHash: BigInt(`0x${s.innerHash}`), label: `${t.name} ${s.label}`, raw, usize: s.usize, ddsSha256: s.ddsSha256, originalDdsSha256: s.originalDdsSha256, acceptDds: s.acceptDds };
    });
    const archive = copyOrSource(ctx, name), hash = BigInt(`0x${t.entry}`);
    if (!hasEntry(archive, hash)) { ctx.say(`  ${t.name}: ${name} has no entry ${t.entry}; skipped`); continue; }
    const r = replaceSlots(archive, hash, slots, { replaces: t.replaces, backupDir: ctx.backupDir('frontend'), dry: ctx.dry, note: t.name, slotGuard: true, anyBase: true });
    ctx.say(`  ${r.status.padEnd(11)} ${t.name} (${name}, ${slots.length} slots): ${r.note}`);
    if (r.skipped.length) ctx.say(`  skipped: ${r.skipped.slice(0, 6).join(', ')}${r.skipped.length > 6 ? ' ...' : ''}`);
    if (r.baseDiffers && r.status !== 'already') ctx.differ(`front-end art: ${t.name} in ${name} was not the original this build was made from${r.skipped.length ? `; ${r.skipped.length} of ${slots.length} slots skipped (not in this game, or another size)` : ''}`);
    if (r.status === 'refused') refused.push(`${t.name} in ${name}`); else slotsDone += slots.length;
  }
  if (refused.length) { ctx.say(`  NOT replaced: ${refused.join(', ')}. The rest of the install goes on.`); ctx.differ(`front-end art NOT written: ${refused.join(', ')}`); }
}

// ---- trophies and awards: pictures and names --------------------------------------------------------------------------
// Made by tools/trophies (awards.json, build.py). Pictures: slots of the TROPHYLOGOS swappables bigfile (a7a9189669e336e8
// in qkl_interface.ast, slot id = TRPY.TIID), written like the front-end art. Names: TRPY.TNME / TRDS (found by TSAN)
// and YRAW.PAWN (found by POAT) in the standard-data DB of qkl_boot.ast and qkl_fe2ig.ast, edited in place at the same
// length (editStandardData: only those two tables and their checksums may change). The game reads that DB live, so an
// existing dynasty shows the new names too. Cosmetic: a refusal is reported and the install goes on.
export interface TrophiesManifest extends FrontendManifest {
  names: { trpy: { tsan: string; tnme: string; trds: string }[]; yraw: { poat: number; pawn: string }[] };
}
export function trophiesStep(ctx: Ctx) {
  const st = ctx.payload('trophies'), m = st.manifest<TrophiesManifest>();
  if (!st.available || !m) { ctx.say(`  nothing to install: ${st.why}`); return; }
  if (m.format !== 'zlib-dds') throw new Error(`trophies payload format ${m.format} is not known`);
  for (const t of m.targets) {
    const name = t.archive.toLowerCase();
    if (!ALLOWED_ARCHIVES.has(name) || !/^[0-9a-f]{16}$/i.test(t.entry)) throw new Error(`trophies manifest: bad target ${t.name}`);
    if (!t.slots.length) continue;
    if ((process.env.TROPHIES_SKIP ?? '').toLowerCase().split(',').includes(name)) { ctx.say(`  ${t.name}: skipped (TROPHIES_SKIP)`); continue; }
    const slots: SlotStream[] = t.slots.map((s) => {
      const raw = st.read(safeRel(s.file));
      if (raw.length !== s.bytes || sha256(raw) !== s.sha256) throw new Error(`trophies payload ${s.file} does not match its manifest`);
      return { innerHash: BigInt(`0x${s.innerHash}`), label: `${t.name} ${s.label}`, raw, usize: s.usize, ddsSha256: s.ddsSha256, originalDdsSha256: s.originalDdsSha256, acceptDds: s.acceptDds };
    });
    const archive = copyOrSource(ctx, name), hash = BigInt(`0x${t.entry}`);
    if (!hasEntry(archive, hash)) { ctx.say(`  ${t.name}: ${name} has no entry ${t.entry}; skipped`); continue; }
    const r = replaceSlots(archive, hash, slots, { replaces: t.replaces, backupDir: ctx.backupDir('trophies'), dry: ctx.dry, note: t.name, slotGuard: true, anyBase: true });
    ctx.say(`  ${r.status.padEnd(11)} ${t.name} (${name}, ${slots.length} pictures): ${r.note}`);
    if (r.skipped.length) ctx.say(`  skipped: ${r.skipped.slice(0, 6).join(', ')}${r.skipped.length > 6 ? ' ...' : ''}`);
    if (r.baseDiffers && r.status !== 'already') ctx.differ(`trophy pictures: ${t.name} in ${name} was not the original this build was made from${r.skipped.length ? `; ${r.skipped.length} of ${slots.length} pictures skipped` : ''}`);
    if (r.status === 'refused') ctx.differ(`trophy pictures NOT written: ${t.name} in ${name}: ${r.note}`);
  }
  const N = m.names;
  if (!N || (!N.trpy.length && !N.yraw.length)) return;
  // TROPHIES_SKIP=qkl_fe2ig.ast,...: archives left alone (a test copy whose archive is a hard link to another copy's)
  const skip = new Set((process.env.TROPHIES_SKIP ?? '').toLowerCase().split(',').filter(Boolean));
  for (const name of ['qkl_boot.ast', 'qkl_fe2ig.ast']) {
    if (skip.has(name)) { ctx.say(`  ${name}: skipped (TROPHIES_SKIP)`); continue; }
    const archive = copyOrSource(ctx, name);
    if (!hasEntry(archive, STDA_ENTRY_HASH)) { ctx.say(`  ${name}: no standard-data DB; names not written there`); continue; }
    const cur = readEntry(archive, STDA_ENTRY_HASH);
    if (cur.rec.csize !== cur.rec.usize) { ctx.differ(`trophy names: the standard-data DB in ${name} is stored compressed; names not written`); continue; }
    const missing: string[] = [];
    let ed;
    try {
      ed = editStandardData(new Uint8Array(cur.bytes.buffer, cur.bytes.byteOffset, cur.bytes.length), ['TRPY', 'YRAW'], (f) => {
        const t = f.table('TRPY'), y = f.table('YRAW'), byTsan = new Map<string, number>(), byPoat = new Map<number, number>();
        for (let i = 0; i < t.recordCount; i++) byTsan.set(String(t.get(i, 'TSAN')), i);
        for (let i = 0; i < y.recordCount; i++) byPoat.set(Number(y.get(i, 'POAT')), i);
        for (const e of N.trpy) { const i = byTsan.get(e.tsan); if (i === undefined) { missing.push(e.tsan); continue; } t.set(i, 'TNME', e.tnme); t.set(i, 'TRDS', e.trds); }
        for (const e of N.yraw) { const i = byPoat.get(e.poat); if (i === undefined) { missing.push(`award ${e.poat}`); continue; } y.set(i, 'PAWN', e.pawn); }
      });
    } catch (e) { ctx.differ(`trophy names NOT written in ${name}: ${(e as Error).message}`); continue; }
    if (missing.length) ctx.differ(`trophy names: ${name} has no row for ${missing.join(', ')}`);
    if (!ed.changed.length) { ctx.say(`  ${name}: trophy and award names already in place`); continue; }
    const next = Buffer.from(ed.bytes.buffer, ed.bytes.byteOffset, ed.bytes.length);
    const r = replaceEntry(archive, STDA_ENTRY_HASH, next, { replaces: [cur.sha], backupDir: ctx.backupDir('trophies'), dry: ctx.dry, note: 'trophy and award names' });
    ctx.say(`  ${r.status.padEnd(11)} ${name}: ${N.trpy.length} trophy names, ${N.yraw.length} short award names (${r.note})`);
    if (r.status === 'refused') ctx.differ(`trophy names NOT written in ${name}: ${r.note}`);
  }
}

// ---- 11. launcher art: the copy's icon and backgrounds in RPCS3's game list -------------------------------------------
// PNGs from tools/frontend for the copy's PS3_GAME folder (ICON0, PIC0, PIC1, PIC2) and its dev_hdd0/game/DIII00026
// folder. A file is written only when it holds the original it was made for (or is absent, when the original is
// listed as null), or already holds the new one; the original is backed up first. The source game's own files
// (BLUS31159) are never targets. A refused file is reported and the install goes on.
export interface LauncherManifest { entries: { target: string; file: string; sha256: string; bytes: number; replaces: (string | null)[] }[] }
export function launcherTarget(ctx: Pick<Ctx, 'dest' | 'destHdd'>, target: string): string {
  const m = /^(PS3_GAME|game)\/([A-Za-z0-9_.-]+\.PNG)$/i.exec(target);
  if (!m) throw new Error(`launcher manifest: target ${target} is not PS3_GAME/<name>.PNG or game/<name>.PNG`);
  return m[1]!.toUpperCase() === 'PS3_GAME' ? path.join(ctx.dest, 'PS3_GAME', m[2]!) : path.join(ctx.destHdd, m[2]!);
}
export function launcherStep(ctx: Ctx) {
  const st = ctx.payload('launcher'), m = st.manifest<LauncherManifest>();
  if (!st.available || !m) { ctx.say(`  nothing to install: ${st.why}`); return; }
  if (!m.entries.length) { ctx.say('  the launcher payload lists no files yet'); return; }
  const inside = (f: string, dir: string) => { const r = path.relative(path.resolve(dir), path.resolve(f)); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
  const count = { written: 0, already: 0, refused: [] as string[], differs: [] as string[] };
  const entries = ctx.discOnly ? m.entries.filter((e) => /^PS3_GAME\//i.test(e.target)) : m.entries;
  for (const e of entries) {
    const dst = launcherTarget(ctx, e.target);
    if (inside(dst, ctx.src.disc) || inside(dst, ctx.src.hdd)) throw new Error(`launcher: ${dst} is inside ${SOURCE.title}'s own folders`);
    const bytes = st.read(safeRel(e.file));
    if (bytes.length !== e.bytes || sha256(bytes) !== e.sha256) throw new Error(`launcher payload ${e.file} does not match its manifest`);
    if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error(`launcher payload ${e.file} is not a PNG`);
    // before the copy exists (dry run): look at the file step 1 or 2 would copy there
    let cur = dst;
    if (ctx.dry && !fs.existsSync(path.dirname(dst))) cur = dst.startsWith(path.resolve(ctx.dest)) ? path.join(ctx.src.disc, path.relative(ctx.dest, dst)) : path.join(ctx.src.hdd, path.relative(ctx.destHdd, dst));
    const have = fs.existsSync(cur) ? sha256(fs.readFileSync(cur)) : null;
    if (have === e.sha256) { count.already++; continue; }
    if (!e.replaces.map((x) => (x === null ? null : x.toLowerCase())).includes(have)) {
      // any base: another PNG in the same place (the base's own icon or background) is replaced too, after a backup
      const isPng = have !== null && fs.readFileSync(cur).subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      if (!isPng) { count.refused.push(`${e.target} (${have ? 'not a PNG' : 'missing'})`); continue; }
      count.differs.push(e.target);
    }
    if (ctx.dry) { ctx.say(`  would ${have ? 'replace' : 'create'} ${dst}`); count.written++; continue; }
    if (have) {
      const bk = path.join(ctx.backupDir('launcher'), e.target.replace(/[\\/]/g, '_'));
      fs.copyFileSync(dst, bk, fs.constants.COPYFILE_EXCL);
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, bytes);
    if (sha256(fs.readFileSync(dst)) !== e.sha256) throw new Error(`${dst} does not read back`);
    ctx.say(`  ${have ? 'replaced' : 'created'} ${dst}`); count.written++;
  }
  ctx.say(`  ${entries.length} files: ${count.written} ${ctx.dry ? 'would be written' : 'written'}, ${count.already} already in place, ${count.refused.length} refused`);
  if (count.differs.length) ctx.differ(`launcher art: ${count.differs.join(', ')} held another picture in this game; replaced (backed up)`);
  if (count.refused.length) { ctx.say(`  NOT replaced: ${count.refused.join(', ')}. The rest of the install goes on.`); ctx.differ(`launcher art NOT written: ${count.refused.join(', ')}`); }
}
