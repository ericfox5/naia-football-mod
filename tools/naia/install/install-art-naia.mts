// install-art-naia.mts: the two art installs that have no generic 138-engine tool, for the NAIA TEST copy only.
//   npx tsx ${NAIA_WORK}/install/install-art-naia.mts logos-csv | fields | conference
// logos-csv   writes Rosters\naia-2026\logos-patch\_install.csv (+ _blank.png): every team row of the roster save, a
//             team without a mark (Nelson) and every Open Slot row mapped to a transparent image, so no Division III
//             logo of the source copy stays in a slot the NAIA league uses. Input for d3-138-engine\logos-any.mts.
// fields      build\fields\payload\<FLID>.bin (tools\fields\build.mjs, built against THIS copy's qkl_fe2ig.ast) -> entry
//             <FLID>_FIELD (hash from the manifest) of qkl_fe2ig.ast. In place when it fits; an entry that would have to be appended past the
//             4 GiB offset limit is refused and listed.
// conference  build\conference (tools\conference\build.py against THIS copy's qkl_interface.ast): the slots of the
//             conference-logo and title-game-logo bigfiles, in qkl_interface.ast and, where the same entry exists, qkl_fe2ig.ast.
// Refuses hard-linked archives. Backups: ${NAIA_WORK}\install\backup\<time>.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { createRequire } from 'node:module';
import { parseTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
import { readBigfile, readEntry, replaceEntry, parseToc, putStream, slotDds, sha256, writeBigfile, archiveToc } from 'file:///${REPO}/installer/src/bgfa.ts';
const req = createRequire(import.meta.url); const C = req('${REPO}/tools/uniforms/src/codec.cjs'); const sharp = req('${SIM}/node_modules/sharp');
const USR = '${GAMES}/NAIA Football 138/NAIA Football 138/PS3_GAME/USRDIR', R = '${NAIA_WORK}/Rosters/naia-2026', B = '${NAIA_WORK}/build';
const BK = `${NAIA_WORK}/install/backup/${new Date().toISOString().replace(/[:.]/g, '-')}`;
const own = (f: string) => { if (fs.statSync(f).nlink > 1) throw new Error(`${f} is hard-linked: refusing to write`); };
const cmd = process.argv[2];
if (cmd === 'logos-csv') {
  const T: any = (parseTdb(new Uint8Array(fs.readFileSync(`${R}/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA`))) as any).table('TEAM');
  const slot = new Map(fs.readFileSync(`${R}/control/slots.csv`, 'utf8').trim().split(/\r?\n/).slice(1).map((l) => { const c = l.split(','); return [Number(c[1]), c[0]!] as [number, string]; }));
  const have = new Map(fs.readFileSync(`${R}/research/naia-logos.csv`, 'utf8').trim().split(/\r?\n/).slice(1).map((l) => { const m = l.match(/^("(?:[^"]|"")*"|[^,]*),([^,]*)/)!; return [m[1]!.replace(/^"|"$/g, ''), m[2]!] as [string, string]; }));
  await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toFile(`${R}/logos-patch/_blank.png`);
  const out = ['team,file']; let blank: string[] = [];
  for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; const name = slot.get(Number(T.get(i, 'TGID'))) ?? String(T.get(i, 'TDNA'));
    const f = have.get(name); const q = /[",]/.test(name) ? `"${name.replace(/"/g, '""')}"` : name;
    if (f && fs.existsSync(`${R}/logos-patch/${f.replace(/^logos\//, '')}`)) out.push(`${q},${f}`); else { out.push(`${q},logos/_blank.png`); blank.push(name); } }
  fs.writeFileSync(`${R}/logos-patch/_install.csv`, out.join('\n') + '\n'); console.log(`${out.length - 1} team rows, ${blank.length} blank: ${blank.join(', ')}`);
} else if (cmd === 'fields') {
  const f = `${USR}/qkl_fe2ig.ast`; own(f); const m = JSON.parse(fs.readFileSync(`${B}/fields/payload/manifest.json`, 'utf8')); const n: Record<string, number> = {}; const refused: string[] = [];
  const rows: any[] = Array.isArray(m.entries) ? m.entries : Object.entries(m.entries).map(([flid, v]: any) => ({ flid, ...v }));
  for (const e of rows) { const flid = e.flid ?? e.FLID; const hash = BigInt('0x' + e.entryHash); const bytes = fs.readFileSync(`${B}/fields/payload/${flid}.bin`);
    const cur = readEntry(f, hash); if (sha256(cur.bytes) === sha256(bytes)) { n['same'] = (n['same'] ?? 0) + 1; continue; }
    const r = replaceEntry(f, hash, bytes, { replaces: [cur.sha], backupDir: BK, usize: e.new.usize, shrinkInPlace: true, note: `NAIA field ${flid}` });
    n[r.status] = (n[r.status] ?? 0) + 1; if (r.status === 'refused') refused.push(`${flid}: ${r.note}`); }
  console.log('fields', n, 'archive size', fs.statSync(f).size); for (const x of refused) console.log('REFUSED', x);
} else if (cmd === 'conference') {
  const root = `${B}/conference`; const m = JSON.parse(fs.readFileSync(`${root}/manifest.json`, 'utf8'));
  for (const t of m.targets) for (const ast of ['qkl_interface.ast', 'qkl_fe2ig.ast']) { const f = `${USR}/${ast}`; own(f); const hash = BigInt('0x' + t.entry);
    const fd = fs.openSync(f, 'r'); const has = archiveToc(fd).entries.some((e: any) => e.hash === hash); fs.closeSync(fd); if (!has) { console.log(ast, t.name, 'no such entry, skipped'); continue; }
    const cur = readBigfile(f, hash); let big = Buffer.from(cur.bytes); let k = 0;
    for (const s of t.slots) { const rec = parseToc(big).entries.find((e: any) => e.hash === BigInt('0x' + s.inner_hash)); if (!rec) throw new Error(`${ast} ${t.name}: no slot ${s.inner_hash} (${s.conference})`);
      big = putStream(big, parseToc(big), rec, fs.readFileSync(`${root}/${s.file}`), s.usize); const back = parseToc(big).entries.find((e: any) => e.hash === BigInt('0x' + s.inner_hash))!;
      if (sha256(slotDds(big, back)) !== s.dds_sha256) throw new Error(`${t.name} ${s.conference}: does not read back`); k++; }
    console.log(ast, t.name, `${k} slots`, writeBigfile(f, hash, big, { backupDir: BK, note: `NAIA ${t.name}` })); }
} else throw new Error('logos-csv | fields | conference');
