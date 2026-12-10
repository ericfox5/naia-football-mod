// The game program for a real PS3: the user's own NCAA Football 14 update 01.02 EBOOT.BIN, decrypted, with
//   1. the FCS mod's 8 offline patches (the same entries the RPCS3 installer lists; never the online-only ones),
//   2. the title id strings of "<title>: own save folders" (constants.ts OWN_SAVES), except the HDD cache / game-data
//      name at 0x175c010, which gets the division's PS3 game-data name (division.json identity.ps3.dataName),
//   3. the three console fixes below,
// then signed again with the APP key (embedded in the exe at build time, never in git).
//
// Why 2 and 3 (found 2026-12-01/02 on Eric's PS3, notes in d3-ps3-console re/NOTES.txt): LLGameHdCache (EBOOT 0x4173cc)
// copies the name at 0x175c010 and calls cellGameDataCheck on it. With a name that already has a folder made by FTP or
// a package, or none, the game opens a system dialog that RPCS3 never shows and waits on it forever: a black screen.
// With a fresh name and the fixes, the game creates /dev_hdd0/game/<dataName> itself on first boot and never waits.
import crypto from 'node:crypto';
import { OWN_SAVES, SOURCE } from '../constants.ts';
import { decryptSelf, encryptSelf, verifySignature, checkKeyPair, parseSelf, type AppKey, type Curve } from './self.ts';

export const sha256 = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

export const PS3 = {
  /** SHA-256 of the decrypted 01.02 EBOOT.BIN, the only program the patches are made for. */
  stockElfSha256: '144dee9040da9cb1e8337844fbb685a0f06e560b8fee8d9ba1eac87b9e300c1c',
  /** The disc's own EBOOT.BIN (01.00, PS3_GAME/USRDIR), only to say what it is when someone picks it. */
  discSelfSha256: ['27fb330ac0134ed94ae3a7eb4f0096fc398e8752ed6d23ee41b32aa3cefe117a'],
  /** The game's DLC klicensee, 16 bytes in the program's data (feeds the DLC licence check). */
  klicVa: 0x01c80259,
  /** LLGameHdCache's game-data folder name (9 characters). */
  dataNameVa: 0x0175c010,
  fixes: [
    { va: 0x00417308, from: 0x38800000, to: 0x38800001, what: 'create the game-data folder on first boot right away' },
    { va: 0x004188f8, from: 0x41820064, to: 0x48000064, what: 'never open or wait for the "data is being saved" dialog' },
    { va: 0x004188cc, from: 0x41820020, to: 0x48000020, what: 'never wait on the content-error dialog' },
  ],
  /** The licence .edat put in each DLC folder: same content id, digest and footer as the FCS mod's files. */
  licence: { contentId: 'UP0006-BLUS31159_00-NCAAFOOTBALL1400', digest: 'GloryOfBrunestud', footer: 'EDATA 3.3.0.W\0\0\0' },
} as const;

export interface PatchWords { name: string; words: [number, number, number][] }
/** What build-ps3.mjs embeds: the patch words with their originals, the keys, and the expected results. */
export interface Ps3Build {
  version: string; builtAt: string;
  patches: PatchWords[];
  /** the decrypted program after step 1 / after all three steps, as built from the stock program at build time */
  fcsElfSha256: string; consoleElfSha256: string;
  titleId: string; dataName: string;
  selfKeys: { app04: AppKey; curve: Curve };
  saveKeys: { sysconManagerKey: string; keygenKey: string; secureFileId: string };
  edatKeys: { EDAT_KEY_0: string; NP_OMAC_KEY_2: string; NP_OMAC_KEY_3: string };
}

interface Seg { flags: number; offset: number; va: number; size: number }
export function loadSegments(elf: Buffer): Seg[] {
  if (elf.length < 64 || elf.toString('hex', 0, 6) !== '7f454c460202' || elf.readUInt16BE(18) !== 21) throw new Error('not a PS3 program (ELF64 big-endian PowerPC)');
  const ph = Number(elf.readBigUInt64BE(32)), n = elf.readUInt16BE(56), out: Seg[] = [];
  for (let i = 0; i < n; i++) {
    const p = ph + i * 56;
    if (elf.readUInt32BE(p) !== 1) continue;
    const s = { flags: elf.readUInt32BE(p + 4), offset: Number(elf.readBigUInt64BE(p + 8)), va: Number(elf.readBigUInt64BE(p + 16)), size: Number(elf.readBigUInt64BE(p + 32)) };
    if (s.size) out.push(s);
  }
  return out;
}
export function vaToOffset(segs: Seg[], va: number, len = 4, code = true): number {
  const m = segs.filter((s) => s.va <= va && va + len <= s.va + s.size);
  if (m.length !== 1) throw new Error(`address 0x${va.toString(16)} is not in the program`);
  if (code && !(m[0]!.flags & 1)) throw new Error(`address 0x${va.toString(16)} is not code`);
  return m[0]!.offset + va - m[0]!.va;
}
const hex8 = (v: number) => (v >>> 0).toString(16).padStart(8, '0');

/** The patches' words written into a copy of the stock program; throws, writing nothing, when a word is not the one
 *  expected there. */
export function applyWords(elf: Buffer, patches: PatchWords[]): { elf: Buffer; words: number } {
  const segs = loadSegments(elf), out = Buffer.from(elf); let words = 0;
  for (const p of patches) for (const [va, original, replacement] of p.words) {
    const off = vaToOffset(segs, va), now = out.readUInt32BE(off);
    if (now !== original) throw new Error(`"${p.name}": expected ${hex8(original)} at 0x${va.toString(16)}, found ${hex8(now)}; nothing was written`);
    out.writeUInt32BE(replacement >>> 0, off); words++;
  }
  return { elf: out, words };
}
/** Build time: patch entries as [va, value] lists (from the RPCS3 patch text) -> [va, original, value], the originals
 *  read from the stock program as each entry would find it (entries applied in order). */
export function withOriginals(stockElf: Buffer, entries: { name: string; words: [number, number][] }[]): PatchWords[] {
  if (sha256(stockElf) !== PS3.stockElfSha256) throw new Error('the stock program is not the 01.02 build');
  const segs = loadSegments(stockElf), cur = Buffer.from(stockElf);
  return entries.map((e) => {
    if (!e.words.length) throw new Error(`patch "${e.name}" has no words`);
    return { name: e.name, words: e.words.map(([va, value]): [number, number, number] => { const off = vaToOffset(segs, va), original = cur.readUInt32BE(off); cur.writeUInt32BE(value >>> 0, off); return [va, original, value >>> 0]; }) };
  });
}
/** be32 lines of RPCS3 patch text: "- [ be32, 0x..., 0x... ]". Any other kind of line stops the build. */
export function be32Words(block: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of block.matchAll(/^\s*- \[\s*(\w+)\s*,\s*(0x[0-9a-fA-F]+)\s*,\s*([^\],]+?)\s*\]/gm)) {
    if (m[1] !== 'be32') throw new Error(`only be32 patch lines can go into a PS3 program (found ${m[1]})`);
    if (!/^0x[0-9a-fA-F]{1,8}$/.test(m[3]!)) throw new Error(`be32 value ${m[3]} is not a hex word`);
    out.push([Number(m[2]), Number(m[3])]);
  }
  return out;
}

/** The title strings: each address that RPCS3's own-saves entry rewrites, and what it gets on the console. */
export function titleStrings(titleId: string, dataName: string): { va: number; value: string }[] {
  if (!/^[A-Z]{4}[0-9]{5}$/.test(titleId)) throw new Error(`title id ${titleId} must be 4 letters and 5 digits`);
  if (!/^[A-Z0-9]{9}$/.test(dataName) || dataName === titleId || dataName === SOURCE.serial) throw new Error(`game-data name ${dataName} must be 9 letters or digits, not the title id`);
  return OWN_SAVES.strings.filter((s) => s.patch).map((s) => ({ va: s.addr, value: s.addr === PS3.dataNameVa ? dataName : titleId }));
}

/** Stock 01.02 program -> the console program (steps 1-3 above). Pure; the caller checks the result's hash. */
export function buildConsoleElf(stock: Buffer, patches: PatchWords[], titleId: string, dataName: string): { elf: Buffer; fcsElf: Buffer; words: number; strings: number } {
  if (sha256(stock) !== PS3.stockElfSha256) throw new Error('not the unmodified 01.02 program');
  const { elf: fcsElf, words } = applyWords(stock, patches);
  const segs = loadSegments(fcsElf), elf = Buffer.from(fcsElf);
  const strings = titleStrings(titleId, dataName);
  for (const s of strings) {
    const o = vaToOffset(segs, s.va, 9, false), now = elf.toString('latin1', o, o + 9);
    if (now !== SOURCE.serial) throw new Error(`0x${s.va.toString(16)}: expected ${SOURCE.serial}, found ${JSON.stringify(now)}`);
    elf.write(s.value, o, 'latin1');
  }
  const fixes = applyWords(elf, [{ name: 'console fixes', words: PS3.fixes.map((f): [number, number, number] => [f.va, f.from, f.to]) }]);
  return { elf: fixes.elf, fcsElf, words: words + fixes.words, strings: strings.length };
}

/** The game's DLC klicensee, from a decrypted program. */
export function klicOf(elf: Buffer): Buffer {
  const o = vaToOffset(loadSegments(elf), PS3.klicVa, 16, false);
  return Buffer.from(elf.subarray(o, o + 16));
}

export type EbootKind = 'stock' | 'ours' | 'fcs' | 'other' | 'disc' | 'wrong-key' | 'not-self';
/** What a given EBOOT.BIN is. */
export function identifyEboot(self: Buffer, b: Pick<Ps3Build, 'selfKeys' | 'fcsElfSha256' | 'consoleElfSha256'>): { kind: EbootKind; elf?: Buffer; message: string } {
  let info;
  try { info = parseSelf(self); } catch { return { kind: 'not-self', message: 'This is not a PS3 program file (EBOOT.BIN).' }; }
  if ((PS3.discSelfSha256 as readonly string[]).includes(sha256(self)))
    return { kind: 'disc', message: `This is the game disc's EBOOT.BIN (version 01.00). Use the 01.02 update's: /dev_hdd0/game/${SOURCE.serial}/USRDIR/EBOOT.BIN on the PS3, or dev_hdd0\\game\\${SOURCE.serial}\\USRDIR\\EBOOT.BIN in RPCS3.` };
  if (info.header.keyRevision !== 4)
    return { kind: 'wrong-key', message: `This EBOOT.BIN is not ${SOURCE.title}'s 01.02 update (key revision ${info.header.keyRevision}, the update uses 4). A game folder's PS3_GAME\\USRDIR\\EBOOT.BIN is the disc's 01.00 program: use /dev_hdd0/game/${SOURCE.serial}/USRDIR/EBOOT.BIN instead.` };
  let elf: Buffer;
  try { elf = decryptSelf(self, b.selfKeys.app04).elf; } catch (e) { return { kind: 'other', message: `This EBOOT.BIN could not be read (${(e as Error).message}).` }; }
  const h = sha256(elf);
  if (h === PS3.stockElfSha256) return { kind: 'stock', elf, message: `${SOURCE.title} update 01.02, unmodified.` };
  if (h === b.consoleElfSha256) return { kind: 'ours', elf, message: 'This EBOOT.BIN was already made by this installer.' };
  if (h === b.fcsElfSha256) return { kind: 'fcs', elf, message: 'This EBOOT.BIN has the FCS mod PS3 patcher\'s patches. Use the original next to it (EBOOT.BIN.original).' };
  return { kind: 'other', elf, message: `This EBOOT.BIN is not the unmodified 01.02 program (changed by another mod or tool; program SHA-256 ${h.slice(0, 16)}...). Use the original 01.02 EBOOT.BIN (an EBOOT.BIN.original or a backup) or reinstall update 1.02 on the PS3.` };
}

/** Stock 01.02 EBOOT.BIN -> the console EBOOT.BIN, read back the way the console will (signature, hashes, program). */
export function makeConsoleEboot(stockSelf: Buffer, b: Ps3Build): { self: Buffer; elf: Buffer; words: number; strings: number; klic: Buffer } {
  const id = identifyEboot(stockSelf, b);
  if (id.kind !== 'stock') throw new Error(id.message);
  const { app04, curve } = b.selfKeys;
  if (!checkKeyPair(curve, app04)) throw new Error('internal: the signing key does not match its public key');
  const r = buildConsoleElf(id.elf!, b.patches, b.titleId, b.dataName);
  if (sha256(r.fcsElf) !== b.fcsElfSha256) throw new Error('internal: the FCS patches did not give the expected program');
  if (sha256(r.elf) !== b.consoleElfSha256) throw new Error('internal: the console program is not the expected build');
  const out = encryptSelf(stockSelf, r.elf, app04, curve);
  if (!verifySignature(out, app04, curve)) throw new Error('internal: the new EBOOT.BIN signature does not verify');
  if (!decryptSelf(out, app04).elf.equals(r.elf)) throw new Error('internal: the new EBOOT.BIN does not decrypt back to the patched program');
  return { self: out, elf: r.elf, words: r.words, strings: r.strings, klic: klicOf(r.elf) };
}
