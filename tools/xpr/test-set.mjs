// test-set.mjs: checks for a built uniform set.
// usage: node test-set.mjs <setDir> <refDir with ps3-*-<NAME>_BIG.ast> [<slot code, default OLDDOM>]
//  1. every bigfile re-parses with codec.cjs; entry hash = FNV-1a 64 of the name; names start with the file stem;
//     every entry inflates to csize+delta; rebuilding without changes is byte-identical
//  2. same prefix words, entry order (by suffix), flags as the PS3 reference bigfile of that part
//  3. every texture's 128-byte p3R header equals the reference header field for field (all 32 words);
//     the data length equals the full mip chain; every mip level decodes
//  4. scenes: every TeamUniforms path names this set's slot and an entry that exists in the bigfile
//  5. XML: every bigfile/scene/kerning/decal reference exists in the set or is a generic_* part; each official
//     has a helmet, jersey, pants, socks and shoes; the file uses CRLF like the FCS examples
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const C = createRequire(import.meta.url)('./codec.cjs');
const [setDir, refDir, slot = 'OLDDOM'] = process.argv.slice(2);
let fails = 0, oks = 0;
const check = (ok, msg) => { if (ok) oks++; else { fails++; console.log(`FAIL ${msg}`); } };
const COLOR_MAP = { ORNG: 'BLUE', BLACKX: 'SILVER', WHITE: 'WHITE', BLACK: 'WHITE', ORANG: 'WHITE' }; // output colour -> reference colour
const refs = fs.readdirSync(refDir).filter((f) => f.endsWith('.ast'));
const files = fs.readdirSync(setDir).filter((f) => /_big\.ast$/i.test(f));
const entriesBySet = new Map();
for (const f of files) {
  const u8 = new Uint8Array(fs.readFileSync(path.join(setDir, f)));
  const big = C.parseBigfile(u8, f), stem = f.replace(/_big\.ast$/i, '');
  const m = /^[A-Z0-9]{6}_(HELMET|JERSEY|PANTSX)_(\d{4})_([A-Z0-9]+)$/.exec(stem);
  check(!!m, `${f}: name pattern`); if (!m) continue;
  const refName = `${'OLDDOM'}_${m[1]}_${m[2]}_${COLOR_MAP[m[3]]}`;
  const ref = C.parseBigfile(new Uint8Array(fs.readFileSync(path.join(refDir, refs.find((r) => r.includes(`-${refName}_BIG`))))), refName);
  entriesBySet.set(stem.toUpperCase(), big.entries.map((e) => e.name.toUpperCase()));
  check(big.prefix.join() === ref.prefix.join(), `${f}: prefix words ${big.prefix.map((x) => x.toString(16))} vs ref`);
  check(JSON.stringify(big.widths) === JSON.stringify(ref.widths), `${f}: field widths`);
  check(big.entries.length === ref.entries.length, `${f}: entry count`);
  for (let i = 0; i < big.entries.length; i++) {
    const e = big.entries[i], r = ref.entries[i];
    await C.loadEntry(e); await C.loadEntry(r);
    check(C.fnv1a64(e.name) === e.hash, `${e.name}: hash`);
    check(C.fnv1a64(e.name.toUpperCase()) === e.hash, `${e.name}: hash of upper-case name`);
    check(e.name.startsWith(stem), `${e.name}: starts with file stem ${stem}`);
    check(e.name.slice(stem.length) === r.name.slice(refName.length), `${e.name}: same suffix/order as ref ${r.name}`);
    check(e.flags === r.flags, `${e.name}: flags ${e.flags.toString(16)} vs ref ${r.flags.toString(16)}`);
    check(e.data.length === e.csize + e.delta, `${e.name}: inflated size`);
    const kind = C.entryKind(e.name);
    if (kind === 'texture') {
      for (let w = 0; w < 32; w++) {
        const a = new DataView(e.data.buffer, e.data.byteOffset).getUint32(w * 4, true), b = new DataView(r.data.buffer, r.data.byteOffset).getUint32(w * 4, true);
        check(a === b, `${e.name}: p3R header word @0x${(w * 4).toString(16)} = ${a.toString(16)} vs ref ${b.toString(16)}`);
      }
      const t = C.parseTexture(e.data, e.name);
      check(e.data.length === 128 + C.chainBytes(t.width, t.height, t.mips, t.fourcc) + t.trailer.length && e.data.length === r.data.length, `${e.name}: data length = full chain = ref length`);
      for (let lv = 0; lv < t.mips; lv++) { const d = C.decodeMip(t, lv); check(d.rgba.length === d.width * d.height * 4, `${e.name}: mip ${lv} decodes`); }
    } else if (kind === 'scene') {
      const s = Buffer.from(e.data).toString('latin1');
      const paths = [...s.matchAll(/TeamUniforms\/([A-Za-z0-9]{6})\/[A-Za-z]+\/(?:textures\/)?exported\/([A-Za-z0-9_]+)\.dds/gi)];
      check(paths.length > 0, `${e.name}: has TeamUniforms texture paths`);
      for (const p of paths) {
        check(p[1].toUpperCase() === slot, `${e.name}: path slot ${p[1]}`);
        check(big.entries.some((q) => q.name.toUpperCase() === p[2].toUpperCase()), `${e.name}: path ${p[2]} names an entry of the bigfile`);
      }
      check(!new RegExp(`TeamUniforms[\\\\/](?!${slot})`, 'i').test(s), `${e.name}: no other team folder referenced`);
      check(e.data.length === r.data.length, `${e.name}: same size as reference scene`);
    }
  }
  const rebuilt = await C.buildBigfile(C.parseBigfile(u8, f));
  check(rebuilt.length === u8.length && rebuilt.every((b, i) => b === u8[i]), `${f}: unchanged rebuild is byte-identical`);
  console.log(`${f}: checked (${big.entries.length} entries)`);
}
// XML
const xf = fs.readdirSync(setDir).find((f) => /_Pack0_MixAndMatch\.XML$/i.test(f));
check(!!xf, 'MixAndMatch XML present');
if (xf) {
  const x = fs.readFileSync(path.join(setDir, xf), 'latin1');
  check(/\r\n/.test(x) && !/[^\r]\n/.test(x), `${xf}: CRLF line endings`);
  check(xf.toUpperCase().startsWith(slot), `${xf}: named after the slot`);
  const parts = [...x.matchAll(/<part name="([^"]+)"(?: shade="([^"]+)")? type="([^"]+)">([\s\S]*?)<\/part>/g)];
  const officials = [...x.matchAll(/<officialType name="([^"]+)"\/>/g)].map((m) => m[1]);
  check(officials.includes('Home') && officials.includes('Away'), 'XML has Home and Away officials');
  const cover = {};
  for (const [, name, shade, type, body] of parts) {
    const big = /<bigfile name="([^"]+)"/.exec(body)[1], scene = /<scene name="([^"]+)"/.exec(body)[1];
    check(big.toUpperCase() === `${scene.toUpperCase()}_BIG`, `part ${type}/${name}: bigfile ${big} matches scene ${scene}`);
    if (/^generic_/i.test(big)) { check(type === 'socks' || type === 'shoes', `${big}: generic only for socks/shoes`); }
    else {
      const ents = entriesBySet.get(scene.toUpperCase());
      check(!!ents, `part ${type}/${name}: ${big}.AST exists in the set`);
      check(fs.readdirSync(setDir).includes(`${scene}_big.AST`), `part ${type}/${name}: exact file name ${scene}_big.AST`);
      for (const tag of ['kerningTable', 'fontColorTexture', 'numberColorTexture']) {
        const m = new RegExp(`<${tag} name="([^"]+)"`).exec(body);
        if (type === 'jersey') check(!!m && ents && ents.includes(m[1].toUpperCase()), `part ${type}/${name}: ${tag} ${m && m[1]} is an entry`);
      }
      if (ents) check(ents.includes(scene.toUpperCase()), `part ${type}/${name}: scene entry present`);
    }
    if (type === 'jersey') check(shade === 'dark' || shade === 'light', `jersey ${name}: shade`);
    for (const o of body.matchAll(/<official name="([^"]+)"\/>/g)) { check(officials.includes(o[1]), `official ${o[1]} declared`); (cover[o[1]] ||= []).push(type); }
  }
  for (const o of officials) for (const t of ['helmet', 'jersey', 'pants', 'socks', 'shoes']) check((cover[o] || []).filter((q) => q === t).length === 1, `official ${o}: exactly one ${t}`);
  console.log(`${xf}: ${parts.length} parts, officials ${officials.join(', ')}`);
}
console.log(`${oks} checks passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
