// The real-PS3 installer (installer/src/ps3). Synthetic tests always run; the ones that need game files or keys (never
// in git) look for them on the builder's PC and are skipped when they are missing. Override a path with the env
// variable named next to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { OWN_SAVES, SHARED_PATCHES, SOURCE, TARGET } from '../src/constants.ts';
import { ID } from '../src/division.ts';
import { PS3, applyWords, be32Words, buildConsoleElf, identifyEboot, klicOf, makeConsoleEboot, sha256, titleStrings, withOriginals, type Ps3Build } from '../src/ps3/eboot.ts';
import { decryptEdat, edatOk, encryptEdat, type EdatKeys } from '../src/ps3/edat.ts';
import { Ftp, Remote, parseList } from '../src/ps3/ftp.ts';
import { makeConsoleRoster, readFolder } from '../src/ps3/roster.ts';
import { setSfbTitleId, sfbTitleId } from '../src/ps3/sfb.ts';
import { decryptSelf, verifySignature } from '../src/ps3/self.ts';
import { layout, licenceName, licencePlain, makeLicence, ps3Skip, remote } from '../src/ps3/steps.ts';
import { decide, listTree, uploadTree } from '../src/ps3/upload.ts';
import { setSfoStrings } from '../src/sfo.ts';

const HOME = process.env.USERPROFILE ?? process.env.HOME ?? '';
const REPO = path.resolve(import.meta.dirname, '..', '..'), DESKTOP = path.dirname(REPO);
const P = {
  stockElf: process.env.PS3_STOCK_ELF ?? path.join(DESKTOP, 'football-sim-project', 'spike', 'blaze', 'private', 'EBOOT.elf'),
  stockSelf: process.env.PS3_STOCK_SELF ?? path.join(DESKTOP, 'football-sim-project', 'spike', 'blaze', 'private', 'console-backup-2026-11-03-np-test', 'EBOOT.BIN'),
  patches: process.env.D3_PATCH_SOURCE ?? path.join(DESKTOP, 'football-sim-project', 'spike', 'blaze', 'private', 'rpcs3-patches.yml'),
  keys: process.env.PS3_KEYS ?? path.join(DESKTOP, 'fcs-ps3-patcher', 'private'),
  edatKeys: process.env.PS3_EDAT_KEYS ?? path.join(REPO, 'installer', 'private', 'edat-keys.json'),
  // what ran on Eric's PS3 on 2026-12-02 (C:\Users\<you>\d3-ps3-console)
  consoleElf: process.env.PS3_CONSOLE_ELF ?? path.join(HOME, 'd3-ps3-console', 'eboot-f123', 'EBOOT.BIN.elf'),
  fcsEdat: process.env.PS3_FCS_EDAT ?? path.join(HOME, 'd3-ps3-console', 'edat', 'EWUXXX_GLOVES_2022_BLACK_BIG.ast.edat'),
  sfbDisc: path.join(HOME, 'd3-ps3-console', 'PS3_DISC.SFB.console'), sfbD3: path.join(HOME, 'd3-ps3-console', 'PS3_DISC.SFB.d3'),
  rosterIn: path.join(HOME, 'd3-ps3-console', 'roster', 'in-DIII00026-ROSTER-QQQQQ'), rosterOut: path.join(HOME, 'd3-ps3-console', 'roster', 'out-DIII00026-ROSTER-QQQQQ'),
  rosterPlain: path.join(REPO, 'installer', 'payload', 'roster', 'BLUS31159-ROSTER-D3FB2026'),
};
const have = (...k: (keyof typeof P)[]) => k.every((n) => fs.existsSync(P[n]));
const json = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
const hexKeys = (o: Record<string, string>) => ({ EDAT_KEY_0: Buffer.from(o.EDAT_KEY_0!, 'hex'), NP_OMAC_KEY_2: Buffer.from(o.NP_OMAC_KEY_2!, 'hex'), NP_OMAC_KEY_3: Buffer.from(o.NP_OMAC_KEY_3!, 'hex') });
const scratch = (name: string) => fs.mkdtempSync(path.join(REPO, '.scratch', `${name}-`));
fs.mkdirSync(path.join(REPO, '.scratch'), { recursive: true });

// ---- PS3_DISC.SFB ------------------------------------------------------------------------------------------------------
function fakeSfb(id = 'BLUS-31159'): Buffer {
  const b = Buffer.alloc(0x400); b.write('.SFB', 0, 'latin1'); b.writeUInt16BE(1, 4);
  b.write('HYBRID_FLAG', 0x20, 'latin1'); b.writeUInt32BE(0x200, 0x30); b.writeUInt32BE(0x20, 0x34); b.write('gu', 0x200, 'latin1');
  b.write('TITLE_ID', 0x40, 'latin1'); b.writeUInt32BE(0x220, 0x50); b.writeUInt32BE(0x10, 0x54); b.write(id, 0x220, 'latin1');
  return b;
}
test('PS3_DISC.SFB: TITLE_ID becomes the new id written like the disc, nothing else changes', () => {
  const a = fakeSfb(), b = setSfbTitleId(a, 'DIII00026');
  assert.equal(sfbTitleId(a), 'BLUS-31159'); assert.equal(sfbTitleId(b), 'DIII-00026');
  let diff = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { diff++; assert.ok(i >= 0x220 && i < 0x230); }
  assert.ok(diff > 0 && diff <= 9);
  assert.throws(() => setSfbTitleId(a, 'D3FB'), /4 letters and 5 digits/);
  assert.throws(() => sfbTitleId(Buffer.alloc(0x100)), /not a PS3_DISC/);
});
test('PS3_DISC.SFB: the disc file gives exactly the one that ran on the PS3', { skip: !have('sfbDisc', 'sfbD3') && 'console SFB files not here' }, () => {
  assert.ok(setSfbTitleId(fs.readFileSync(P.sfbDisc), 'DIII00026').equals(fs.readFileSync(P.sfbD3)));
});

// ---- EDAT ----------------------------------------------------------------------------------------------------------
test('EDAT: made files read back with every hash right; another name or klicensee fails', () => {
  const k: EdatKeys = { EDAT_KEY_0: randomBytes(16), NP_OMAC_KEY_2: randomBytes(16), NP_OMAC_KEY_3: randomBytes(16) };
  const klic = randomBytes(16);
  for (const size of [1, 16, 0x4000, 0x4001, 40000]) {
    const plain = randomBytes(size);
    const e = encryptEdat(k, { plain, klic, contentId: PS3.licence.contentId, fileName: 'X.ast.edat', digest: Buffer.from(PS3.licence.digest), footer: Buffer.from(PS3.licence.footer, 'latin1') });
    const c = decryptEdat(k, e, klic, 'X.ast.edat');
    assert.ok(edatOk(c), JSON.stringify(c.checks)); assert.ok(c.plain.equals(plain)); assert.equal(c.contentId, PS3.licence.contentId);
    assert.equal(decryptEdat(k, e, klic, 'Y.ast.edat').checks.titleHash, false);
    assert.equal(edatOk(decryptEdat(k, e, randomBytes(16), 'X.ast.edat')), false);
  }
});
test('EDAT: re-encrypting the FCS mod licence file that the PS3 accepted gives the same bytes', { skip: !have('fcsEdat', 'edatKeys', 'consoleElf') && 'FCS edat, EDAT keys or console program not here' }, () => {
  const k = hexKeys(json(P.edatKeys)), klic = klicOf(fs.readFileSync(P.consoleElf)), src = fs.readFileSync(P.fcsEdat), name = path.basename(P.fcsEdat);
  const c = decryptEdat(k, src, klic, name);
  assert.ok(edatOk(c), JSON.stringify(c.checks));
  assert.equal(c.contentId, PS3.licence.contentId); assert.equal(c.digest.toString('latin1'), PS3.licence.digest); assert.equal(c.footer.toString('latin1'), PS3.licence.footer);
  assert.ok(encryptEdat(k, { plain: c.plain, klic, contentId: c.contentId, fileName: name, digest: c.digest, footer: c.footer }).equals(src));
  // the licence the installer makes for a folder reads back as a licence of this game
  const dir = scratch('lic'); fs.writeFileSync(path.join(dir, 'AAAXXX_HELMET_2030_RED_BIG.ast'), randomBytes(5000)); fs.writeFileSync(path.join(dir, 'AAAXXX_GLOVES_2030_RED_BIG.ast'), c.plain);
  assert.ok(licencePlain(dir).equals(c.plain));
  assert.ok(edatOk(decryptEdat(k, makeLicence(k, klic, c.plain), klic, licenceName())));
});

// ---- the program -----------------------------------------------------------------------------------------------------
test('program: title strings come from the own-saves table; the game-data name goes to 0x175c010 only', () => {
  const s = titleStrings('DIII00026', 'DIIIDATA2');
  assert.deepEqual(s.map((x) => x.va), OWN_SAVES.strings.filter((x) => x.patch).map((x) => x.addr));
  assert.deepEqual(s.filter((x) => x.value === 'DIIIDATA2').map((x) => x.va), [PS3.dataNameVa]);
  assert.equal(s.filter((x) => x.value === 'DIII00026').length, 6);
  assert.throws(() => titleStrings('DIII00026', 'DIII00026'), /not the title id/);
  assert.throws(() => titleStrings('DIII00026', 'SHORT'), /9 letters/);
  assert.equal(ID.ps3?.dataName.length, 9);
});
test('program: be32 lines are read, anything else stops the build', () => {
  assert.deepEqual(be32Words('    Patch:\n      - [ be32, 0x00453968, 0x60000000 ] # nop\n      - [be32,0x10,0x1]'), [[0x453968, 0x60000000], [0x10, 1]]);
  assert.throws(() => be32Words('      - [ utf8, 0x0175c010, "DIII00026" ]'), /only be32/);
});
function tinyElf(code: Buffer): Buffer {
  const e = Buffer.alloc(0x100 + code.length);
  Buffer.from('7f454c460202', 'hex').copy(e); e.writeUInt16BE(21, 18); e.writeBigUInt64BE(0x40n, 32); e.writeUInt16BE(56, 54); e.writeUInt16BE(1, 56);
  e.writeUInt32BE(1, 0x40); e.writeUInt32BE(5, 0x44); e.writeBigUInt64BE(0x100n, 0x48); e.writeBigUInt64BE(0x10000n, 0x50); e.writeBigUInt64BE(BigInt(code.length), 0x60);
  code.copy(e, 0x100); return e;
}
test('program: a word is written only where the expected original is', () => {
  const elf = tinyElf(Buffer.from('3880000041820064', 'hex'));
  const r = applyWords(elf, [{ name: 't', words: [[0x10000, 0x38800000, 0x38800001], [0x10004, 0x41820064, 0x48000064]] }]);
  assert.equal(r.words, 2); assert.equal(r.elf.toString('hex', 0x100, 0x108), '3880000148000064');
  assert.equal(elf.toString('hex', 0x100, 0x108), '3880000041820064', 'the input is not changed');
  assert.throws(() => applyWords(elf, [{ name: 't', words: [[0x10000, 0x12345678, 0]] }]), /expected 12345678/);
  assert.throws(() => applyWords(elf, [{ name: 't', words: [[0x20000, 0, 0]] }]), /not in the program/);
});
const patchEntries = () => {
  const yml = fs.readFileSync(P.patches, 'utf8'), blocks: { hash: string | null; name: string; lines: string[] }[] = [];
  let hash: string | null = null, cur: { lines: string[] } | null = null;
  for (const line of yml.split(/\r?\n/)) {
    const top = /^(PPU-[0-9a-f]{40}):\s*$/.exec(line); if (top) { hash = top[1]!; cur = null; continue; }
    if (/^\S/.test(line)) { hash = null; cur = null; continue; }
    const h = /^ {2}"(.+)":\s*$/.exec(line);
    if (h) { const b = { hash, name: h[1]!, lines: [line] }; blocks.push(b); cur = b; } else if (cur && line.startsWith('    ')) cur.lines.push(line);
  }
  return SHARED_PATCHES.map((name) => ({ name, words: be32Words(blocks.find((b) => b.name === name && b.hash === SOURCE.ppuHash)!.lines.join('\n')) }));
};
test('program: D3 Football from the stock 01.02 program is byte for byte the program that ran on the PS3', { skip: (!have('stockElf', 'patches', 'consoleElf') || TARGET.serial !== 'DIII00026') && 'stock program, patch file or console program not here (or not D3)' }, () => {
  const stock = fs.readFileSync(P.stockElf), r = buildConsoleElf(stock, withOriginals(stock, patchEntries()), 'DIII00026', 'DIIIDATA2');
  assert.ok(r.elf.equals(fs.readFileSync(P.consoleElf)));
  assert.equal(klicOf(r.elf).length, 16);
});
test('program: the signed EBOOT.BIN verifies, decrypts back to the program and is recognised', { skip: !have('stockElf', 'stockSelf', 'patches', 'keys') && 'stock EBOOT.BIN, patch file or keys not here' }, () => {
  const stock = fs.readFileSync(P.stockElf), patches = withOriginals(stock, patchEntries());
  const sk = json(path.join(P.keys, 'self-keys.json')), r0 = buildConsoleElf(stock, patches, TARGET.serial, ID.ps3!.dataName);
  const b = { patches, fcsElfSha256: sha256(r0.fcsElf), consoleElfSha256: sha256(r0.elf), titleId: TARGET.serial, dataName: ID.ps3!.dataName, selfKeys: { app04: sk.app04, curve: sk.curve } } as unknown as Ps3Build;
  const self = fs.readFileSync(P.stockSelf), r = makeConsoleEboot(self, b);
  assert.ok(verifySignature(r.self, sk.app04, sk.curve));
  assert.ok(decryptSelf(r.self, sk.app04).elf.equals(r0.elf));
  assert.equal(identifyEboot(r.self, b).kind, 'ours');
  assert.equal(identifyEboot(self, b).kind, 'stock');
  assert.throws(() => makeConsoleEboot(r.self, b), /already made by this installer/);
  assert.equal(identifyEboot(Buffer.from('not a program'), b).kind, 'not-self');
});

// ---- roster ----------------------------------------------------------------------------------------------------------
const sfo = (dir: string, extra: Record<string, [string, number]> = {}) => {
  const keys: Record<string, [string, number]> = { SAVEDATA_DIRECTORY: [dir, 64], SUB_TITLE: ['ROSTER-X', 128], ...extra };
  const names = Object.keys(keys), kt = Buffer.concat(names.map((k) => Buffer.from(`${k}\0`, 'latin1'))), ktPad = Buffer.concat([kt, Buffer.alloc((4 - (kt.length % 4)) % 4)]);
  const keyTab = 20 + names.length * 16, dataTab = keyTab + ktPad.length, recs = Buffer.alloc(names.length * 16), data: Buffer[] = [];
  let ko = 0, d = 0;
  names.forEach((k, i) => { const [v, max] = keys[k]!, buf = Buffer.alloc(max); Buffer.from(v).copy(buf); recs.writeUInt16LE(ko, i * 16); recs.writeUInt16LE(0x204, i * 16 + 2); recs.writeUInt32LE(v.length + 1, i * 16 + 4); recs.writeUInt32LE(max, i * 16 + 8); recs.writeUInt32LE(d, i * 16 + 12); ko += k.length + 1; d += max; data.push(buf); });
  const h = Buffer.alloc(20); h.writeUInt32BE(0x00505346, 0); h.writeUInt32LE(0x101, 4); h.writeUInt32LE(keyTab, 8); h.writeUInt32LE(dataTab, 12); h.writeUInt32LE(names.length, 16);
  return setSfoStrings(Buffer.concat([h, recs, ktPad, ...data]), {});
};
test('roster: only a roster save of this game, made by a PS3', () => {
  const keys = { sysconManagerKey: randomBytes(16), keygenKey: randomBytes(20), secureFileId: randomBytes(16) }, roster = { 'USR-DATA': Buffer.alloc(16), 'HED-DATA': Buffer.alloc(16) };
  const files = (dir: string, extra = {}) => ({ 'PARAM.SFO': sfo(dir, extra), 'PARAM.PFD': Buffer.alloc(16), 'USR-DATA': Buffer.alloc(16), 'HED-DATA': Buffer.alloc(16) });
  assert.throws(() => makeConsoleRoster(files('BLUS31159-ROSTER-X'), roster, keys, TARGET.serial), /not a save of this game/);
  assert.throws(() => makeConsoleRoster(files(`${TARGET.serial}-DYNASTY-X`), roster, keys, TARGET.serial), /not a roster save/);
  assert.throws(() => makeConsoleRoster(files(`${TARGET.serial}-ROSTER-X`, { RPCS3_BLIST: ['x', 8] }), roster, keys, TARGET.serial), /made by RPCS3/);
  assert.throws(() => makeConsoleRoster({ 'PARAM.SFO': sfo(`${TARGET.serial}-ROSTER-X`) }, roster, keys, TARGET.serial), /no PARAM.PFD/);
});
test('roster: the console save gets exactly the files that loaded on the PS3', { skip: (!have('rosterIn', 'rosterOut', 'rosterPlain', 'keys') || TARGET.serial !== 'DIII00026') && 'console roster save, roster or keys not here (or not D3)' }, () => {
  const k = json(path.join(P.keys, 'save-keys.json')), keys = { sysconManagerKey: Buffer.from(k.sysconManagerKey, 'hex'), keygenKey: Buffer.from(k.keygenKey, 'hex'), secureFileId: Buffer.from(k.secureFileId, 'hex') };
  const out = readFolder(P.rosterOut), plain = { 'USR-DATA': fs.readFileSync(path.join(P.rosterPlain, 'USR-DATA')), 'HED-DATA': fs.readFileSync(path.join(P.rosterPlain, 'HED-DATA')) };
  const r = makeConsoleRoster(readFolder(P.rosterIn), plain, keys, 'DIII00026');
  for (const n of ['USR-DATA', 'HED-DATA', 'PARAM.PFD']) assert.ok(r.files[n]!.equals(out[n]!), n);
});

// ---- layout ------------------------------------------------------------------------------------------------------------
test('layout: console folder names and what the copy leaves out', () => {
  const L = layout('X:\\out');
  assert.equal(path.basename(L.game), `${TARGET.serial}-[${TARGET.title}]`);
  assert.ok(L.dlc.endsWith(path.join('dev_hdd0', 'game', ID.ps3!.dataName, 'USRDIR', 'DLC')));
  assert.equal(remote.dlc(), `/dev_hdd0/game/${ID.ps3!.dataName}/USRDIR/DLC`);
  assert.equal(remote.game(), `/dev_hdd0/GAMES/${TARGET.serial}-[${TARGET.title}]`);
  assert.match(ps3Skip('PS3_GAME/USRDIR/EBOOT.BIN', false)!, /replaced/);
  assert.match(ps3Skip('PS3_UPDATE', true)!, /system update/);
  assert.match(ps3Skip('PS3_GAME/USRDIR/EBOOT.BIN.original', false)!, /replaced/);
  assert.match(ps3Skip('PS3_GAME/USRDIR/qkl_misc.ast.original', false)!, /leftover/);
  assert.match(ps3Skip('PS3_GAME/USRDIR/qkl_fe2ig.ast.prev', false)!, /leftover/);
  assert.equal(ps3Skip('PS3_GAME/USRDIR/qkl_fe2ig.ast', false), null);
  assert.equal(ps3Skip('PS3_GAME/USRDIR/data/EBOOT.BIN', false), null);
  assert.equal(ps3Skip('PS3_DISC.SFB', false), null);
  assert.ok(licenceName().startsWith(ID.dlcPrefix) && licenceName().endsWith('.ast.edat'));
});

// ---- FTP ---------------------------------------------------------------------------------------------------------------
test('FTP listing: webMAN-style lines, names with spaces and brackets', () => {
  const l = parseList('drwxrwxrwx   1 root  root        4096 Dec 01 12:00 DIII00026-[D3 Football]\r\n-rw-rw-rw-   1 root  root  3622914488 Dec 01 12:57 qkl_fe2ig.ast\r\ndrwxrwxrwx 1 root root 0 Jan 1 2026 .\r\n');
  assert.deepEqual(l, [{ name: 'DIII00026-[D3 Football]', dir: true, size: 4096 }, { name: 'qkl_fe2ig.ast', dir: false, size: 3622914488 }]);
});
test('upload decisions: skip only what this same local file finished; resume only our own partial file', () => {
  const f = { local: 'a', remote: '/a', size: 100, mtimeMs: 5 };
  assert.deepEqual(decide(f, undefined, null), { kind: 'send' });
  assert.deepEqual(decide(f, undefined, 100), { kind: 'send' }, 'same size but not sent by us: sent again');
  assert.deepEqual(decide(f, { size: 100, mtimeMs: 5, done: true }, 100), { kind: 'skip' });
  assert.deepEqual(decide(f, { size: 100, mtimeMs: 5, done: false }, 40), { kind: 'resume', offset: 40 });
  assert.deepEqual(decide(f, { size: 100, mtimeMs: 4, done: true }, 100), { kind: 'send' }, 'changed since (a newer build)');
  assert.deepEqual(decide(f, { size: 100, mtimeMs: 5, done: true }, 40), { kind: 'send' });
});

/** A small FTP server in memory, like webMAN's: enough for the client. `dropAfter` cuts the next STOR/APPE there. */
function fakeFtp() {
  const files = new Map<string, Buffer>(), dirs = new Set<string>(['/']), log: string[] = [];
  // mounted: like webMAN with a game mounted, a SIZE / CWD / LIST of a missing path answers from that game's folder
  const st = { dropAfter: 0, mounted: null as string | null };
  const isDir = (p: string) => dirs.has(p) || [...files.keys()].some((f) => f.startsWith(`${p.replace(/\/$/, '')}/`));
  const ghost = (p: string) => (st.mounted ? `${st.mounted}/${p.split('/').pop()}` : p);
  const server = net.createServer((c) => {
    c.setEncoding('latin1'); let buf = '', pasv: net.Server | null = null, dataSock: Promise<net.Socket> | null = null, rest = 0, rnfr = '';
    const send = (s: string) => c.write(`${s}\r\n`);
    send('220 fake webMAN');
    const withData = async (fn: (d: net.Socket) => Promise<void>) => { const d = await dataSock!; send('150 ok'); await fn(d); pasv?.close(); send('226 done'); };
    c.on('data', async (chunk: string) => {
      buf += chunk;
      for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2); log.push(line);
        const [cmd, ...a] = line.split(' '), arg = a.join(' ');
        if (cmd === 'USER') send('331 pass'); else if (cmd === 'PASS') send('230 in'); else if (cmd === 'TYPE') send('200 ok');
        else if (cmd === 'PASV') {
          pasv = net.createServer(); dataSock = new Promise((ok) => pasv!.once('connection', ok));
          await new Promise<void>((ok) => pasv!.listen(0, '127.0.0.1', ok)); const port = (pasv.address() as net.AddressInfo).port;
          send(`227 Entering Passive Mode (127,0,0,1,${port >> 8},${port & 255})`);
        } else if (cmd === 'SIZE') { const f = files.get(arg) ?? files.get(ghost(arg)); send(f ? `213 ${f.length}` : '550 no'); }
        else if (cmd === 'CWD') send(isDir(arg) || st.mounted ? '250 ok' : '550 no');
        else if (cmd === 'MKD') { dirs.add(arg); send('257 made'); }
        else if (cmd === 'REST') { rest = Number(arg); send('350 ok'); }
        else if (cmd === 'RNFR') { rnfr = arg; send('350 ok'); } else if (cmd === 'RNTO') { files.set(arg, files.get(rnfr)!); files.delete(rnfr); send('250 ok'); }
        else if (cmd === 'DELE') { files.delete(arg); send('250 ok'); }
        else if (cmd === 'STOR' || cmd === 'APPE') {
          const start = cmd === 'APPE' ? (files.get(arg)?.length ?? 0) : rest; rest = 0;
          const d = await dataSock!; send('150 ok');
          const parts: Buffer[] = []; let n = 0, cut = false;
          await new Promise<void>((ok) => { d.on('data', (b: Buffer) => { if (cut) return; parts.push(b); n += b.length; if (st.dropAfter && n >= st.dropAfter) { cut = true; st.dropAfter = 0; d.destroy(); c.destroy(); ok(); } }); d.on('end', () => ok()); d.on('close', () => ok()); });
          const body = Buffer.concat(parts), prev = files.get(arg) ?? Buffer.alloc(0);
          files.set(arg, Buffer.concat([prev.subarray(0, start), cut ? body.subarray(0, Math.min(body.length, 70000)) : body]));
          pasv?.close(); if (!cut) send('226 stored');
        } else if (cmd === 'RETR') { const f = files.get(arg); if (!f) { send('550 no'); continue; } await withData(async (d) => { await new Promise<void>((ok) => d.end(f, ok)); }); }
        else if (cmd === 'LIST') {
          const pre = (isDir(arg) || !st.mounted ? arg : st.mounted).replace(/\/$/, '') + '/', names = new Map<string, number | null>();
          for (const [p, b] of files) if (p.startsWith(pre)) { const rest2 = p.slice(pre.length), n = rest2.split('/')[0]!; names.set(n, rest2.includes('/') ? null : b.length); }
          for (const d of dirs) if (d.startsWith(pre) && d.length > pre.length) names.set(d.slice(pre.length).split('/')[0]!, null);
          const text = [...names].map(([n, s]) => `${s === null ? 'd' : '-'}rwxrwxrwx 1 root root ${s ?? 4096} Dec 01 12:00 ${n}`).join('\r\n');
          await withData(async (d) => { await new Promise<void>((ok) => d.end(text, ok)); });
        } else if (cmd === 'QUIT') { send('221 bye'); c.end(); }
        else send('502 no');
      }
    });
    c.on('error', () => undefined);
  });
  return { files, dirs, log, st, server, listen: () => new Promise<number>((ok) => server.listen(0, '127.0.0.1', () => ok((server.address() as net.AddressInfo).port))) };
}
test('FTP upload: sends a folder, skips it on the next run, resumes a cut file with APPE', async () => {
  const srv = fakeFtp(), port = await srv.listen();
  try {
    const dir = scratch('ftp'), big = randomBytes(300000), small = Buffer.from('hello');
    fs.mkdirSync(path.join(dir, 'game', 'PS3_GAME', 'USRDIR'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'game', 'PS3_GAME', 'USRDIR', 'big.ast'), big); fs.writeFileSync(path.join(dir, 'game', 'PS3_DISC.SFB'), small);
    const files = listTree(path.join(dir, 'game'), '/dev_hdd0/GAMES/X-[Y Z]'), stateFile = path.join(dir, 'state.json'), say = () => undefined;
    const conn = () => Ftp.connect('127.0.0.1', { port, timeoutMs: 5000 });
    srv.st.dropAfter = 100000; // the first big file is cut part way, like a Wi-Fi drop
    let r = await uploadTree(files, { ftp: await conn(), reconnect: conn, stateFile, host: '127.0.0.1', say, retries: 3 });
    await r.ftp.close();
    assert.ok(srv.files.get('/dev_hdd0/GAMES/X-[Y Z]/PS3_GAME/USRDIR/big.ast')!.equals(big));
    assert.ok(srv.files.get('/dev_hdd0/GAMES/X-[Y Z]/PS3_DISC.SFB')!.equals(small));
    assert.ok(srv.log.some((l) => l.startsWith('APPE /dev_hdd0/GAMES/X-[Y Z]/PS3_GAME/USRDIR/big.ast')), 'resumed with APPE');
    const stores = srv.log.filter((l) => /^(STOR|APPE)/.test(l)).length;
    r = await uploadTree(files, { ftp: await conn(), reconnect: conn, stateFile, host: '127.0.0.1', say });
    await r.ftp.close();
    assert.equal(r.sent, 0); assert.equal(r.skipped, 2); assert.equal(srv.log.filter((l) => /^(STOR|APPE)/.test(l)).length, stores);
    // a file changed since (a newer build, same size) is sent again
    const t = new Date(Date.now() + 60000); fs.utimesSync(path.join(dir, 'game', 'PS3_DISC.SFB'), t, t);
    r = await uploadTree(listTree(path.join(dir, 'game'), '/dev_hdd0/GAMES/X-[Y Z]'), { ftp: await conn(), reconnect: conn, stateFile, host: '127.0.0.1', say });
    await r.ftp.close(); assert.equal(r.sent, 1);
    // listing and download
    const f = await conn();
    assert.deepEqual((await f.list('/dev_hdd0/GAMES/X-[Y Z]')).map((e) => [e.name, e.dir]).sort(), [['PS3_DISC.SFB', false], ['PS3_GAME', true]]);
    assert.ok((await f.download('/dev_hdd0/GAMES/X-[Y Z]/PS3_DISC.SFB')).equals(small));
    assert.equal(await new Remote(f).fileSize('/dev_hdd0/GAMES/nope/x'), null);
    await f.close();
  } finally { srv.server.close(); }
});

// ---- the exe's FTP commands against the fake server ------------------------------------------------------------------
test('send, dlc and roster commands over FTP', async () => {
  process.env.PS3_INSTALLER_NO_MAIN = '1';
  const { main } = await import('../src/ps3/main.ts');
  const srv = fakeFtp(), port = await srv.listen(), host = `127.0.0.1:${port}`;
  const out = scratch('ps3out'), L = layout(out);
  process.env.D3_BACKUP_ROOT = path.join(out, 'backups');
  const log = console.log; console.log = () => undefined;
  try {
    fs.mkdirSync(path.join(L.game, 'PS3_GAME', 'USRDIR'), { recursive: true }); fs.writeFileSync(path.join(L.game, 'PS3_DISC.SFB'), fakeSfb('DIII-00026'));
    fs.writeFileSync(path.join(L.game, 'PS3_GAME', 'USRDIR', 'EBOOT.BIN'), randomBytes(1000));
    fs.mkdirSync(path.join(L.dlc, `${ID.dlcPrefix}TEST`), { recursive: true }); fs.writeFileSync(path.join(L.dlc, `${ID.dlcPrefix}TEST`, licenceName()), randomBytes(500));
    await main(['send', '--ps3', host, '--out', out, '--yes']);
    assert.equal(srv.files.get(`${remote.game()}/PS3_GAME/USRDIR/EBOOT.BIN`)?.length, 1000);
    // before the first boot the uniforms are not sent
    await assert.rejects(main(['dlc', '--ps3', host, '--out', out, '--yes']), /after the first start/);
    assert.ok(![...srv.files.keys()].some((k) => k.startsWith(remote.dlc())));
    srv.files.set(`${remote.data()}/PARAM.SFO`, Buffer.alloc(10));
    await main(['dlc', '--ps3', host, '--out', out, '--yes']);
    assert.equal(srv.files.get(`${remote.dlc()}/${ID.dlcPrefix}TEST/${licenceName()}`)?.length, 500);
    // roster: needs a console save, the save keys and the D3 roster (Eric's PC)
    if (have('rosterIn', 'rosterOut', 'keys') && TARGET.serial === 'DIII00026' && fs.existsSync(path.join(REPO, 'installer', 'generated', 'ps3.json'))) {
      const rdir = `${remote.savedata('00000006')}/DIII00026-ROSTER-QQQQQ`;
      srv.dirs.add('/dev_hdd0/home/00000006'); srv.dirs.add(remote.savedata('00000006'));
      for (const [n, b] of Object.entries(readFolder(P.rosterIn))) srv.files.set(`${rdir}/${n}`, b);
      await main(['roster', '--ps3', host, '--yes']);
      const want = readFolder(P.rosterOut);
      for (const n of ['USR-DATA', 'HED-DATA', 'PARAM.PFD', 'PARAM.SFO']) assert.ok(srv.files.get(`${rdir}/${n}`)!.equals(want[n]!), n);
    }
  } finally { console.log = log; srv.server.close(); delete process.env.D3_BACKUP_ROOT; }
});

test('FTP with a game mounted: a missing folder is never taken from the mounted game\'s listing', async () => {
  process.env.PS3_INSTALLER_NO_MAIN = '1';
  const { main } = await import('../src/ps3/main.ts');
  const srv = fakeFtp(), port = await srv.listen(), host = `127.0.0.1:${port}`;
  const out = scratch('ps3mount'), L = layout(out), sfb = fakeSfb('DIII-00026'), eboot = randomBytes(1000);
  // the mounted game has files of the same names and sizes as ours, and a PARAM.SFO at its top
  const m = '/dev_hdd0/GAMES/BLUS31159-[NCAA Football 14]'; srv.st.mounted = m;
  for (const d of ['/dev_hdd0', '/dev_hdd0/GAMES', '/dev_hdd0/game', '/dev_hdd0/home', m]) srv.dirs.add(d);
  srv.files.set(`${m}/PS3_DISC.SFB`, Buffer.from(sfb)); srv.files.set(`${m}/PARAM.SFO`, Buffer.alloc(10)); srv.files.set(`${m}/PS3_GAME/USRDIR/EBOOT.BIN`, randomBytes(1000));
  const log = console.log; console.log = () => undefined;
  try {
    fs.mkdirSync(path.join(L.game, 'PS3_GAME', 'USRDIR'), { recursive: true });
    fs.writeFileSync(path.join(L.game, 'PS3_DISC.SFB'), sfb); fs.writeFileSync(path.join(L.game, 'PS3_GAME', 'USRDIR', 'EBOOT.BIN'), eboot);
    fs.mkdirSync(path.join(L.dlc, `${ID.dlcPrefix}TEST`), { recursive: true }); fs.writeFileSync(path.join(L.dlc, `${ID.dlcPrefix}TEST`, licenceName()), randomBytes(500));
    await main(['send', '--ps3', host, '--out', out, '--yes']);
    assert.ok(srv.files.get(`${remote.game()}/PS3_DISC.SFB`)?.equals(sfb), 'sent, not skipped for the mounted game\'s file');
    assert.ok(srv.files.get(`${remote.game()}/PS3_GAME/USRDIR/EBOOT.BIN`)?.equals(eboot));
    for (const d of [remote.game(), `${remote.game()}/PS3_GAME`, `${remote.game()}/PS3_GAME/USRDIR`]) assert.ok(srv.log.includes(`MKD ${d}`), `MKD ${d}`);
    assert.ok(!srv.log.some((l) => l.startsWith('SIZE ') || l.startsWith('CWD ')), 'existence comes only from listings');
    // the game-data folder is not there: the mounted game's PARAM.SFO must not count as the first boot
    await assert.rejects(main(['dlc', '--ps3', host, '--out', out, '--yes']), /after the first start/);
    assert.ok(![...srv.files.keys()].some((k) => k.startsWith(remote.dlc())));
  } finally { console.log = log; srv.server.close(); }
});
