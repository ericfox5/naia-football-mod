// build-set.mjs: build the PS3 William Paterson uniform set from the Xbox 360 WPU bigfiles.
//
// usage: node build-set.mjs <xbox fe2igWPU folder> <wpu source "New folder (2)"> <build dir .build/wpu>
//
// Needs in <build>: ref-ps3/ (PS3 Old Dominion bigfiles from extract-ps3-ref.mjs) and work/ (prep_art.py output).
// Each output bigfile starts from the PS3 Old Dominion bigfile of the same part (so the BGFA prefix words, entry
// order, entry flags and every p3R header are the PS3 game's own), gets a same-length colour rename, and has its
// payloads replaced:
//   scenes and _NAME kerning text: carried over from the Xbox file (they are byte-identical to the PS3 ones)
//   Xbox DXT textures: top level blocks copied losslessly (untiled, byte order fixed), mips regenerated from it
//   edited art (helmets, bumper, pants, normals): encoded from work/*.png, full mip chain
// Slot code stays the placeholder OLDDOM; rename-slot.mjs applies the real one.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import * as X from './xpr.mjs';
import { readPNG } from './pngread.mjs';
const C = createRequire(import.meta.url)('./codec.cjs');

const [xboxDir, srcDir, build] = process.argv.slice(2);
const setDir = path.join(build, 'WPUXXX-set'); fs.mkdirSync(setDir, { recursive: true });
const refDir = path.join(build, 'ref-ps3'), work = path.join(build, 'work');
const readBig = (f) => C.parseBigfile(new Uint8Array(fs.readFileSync(f)), f);
const refFile = (stem) => path.join(refDir, fs.readdirSync(refDir).find((f) => f.includes(`-${stem}_BIG.ast`)));
const xboxFile = (stem) => path.join(xboxDir, fs.readdirSync(xboxDir).find((f) => f.endsWith(`-${stem}.ast`)));

// p3R bytes: reference header + given top-level blocks (or RGBA to encode) + regenerated mips
function p3r(refHeader, refName, { blocks, rgba }) {
  const t = C.parseTexture(refHeader, refName);
  const parts = [];
  let cur;
  if (blocks) { parts.push(blocks); cur = { rgba: C.decodeDXT(blocks, t.width, t.height, t.fourcc), width: t.width, height: t.height }; }
  else { if (rgba.length !== t.width * t.height * 4) throw new Error(`${refName}: image size mismatch`); cur = { rgba, width: t.width, height: t.height }; parts.push(C.encodeDXT(rgba, t.width, t.height, t.fourcc)); }
  for (let i = 1; i < t.mips; i++) { cur = C.downsample(cur.rgba, cur.width, cur.height); parts.push(C.encodeDXT(cur.rgba, cur.width, cur.height, t.fourcc)); }
  const n = parts.reduce((s, p) => s + p.length, 0);
  if (n !== C.chainBytes(t.width, t.height, t.mips, t.fourcc)) throw new Error(`${refName}: chain size`);
  const out = new Uint8Array(128 + n + t.trailer.length); out.set(t.header, 0);
  let o = 128; for (const p of parts) { out.set(p, o); o += p.length; } out.set(t.trailer, o);
  return out;
}
const png = (n) => readPNG(fs.readFileSync(path.join(work, n))).rgba;

async function build1({ refStem, from, to, xboxStem, textures }) {
  const big = readBig(refFile(refStem));
  const xb = xboxStem ? readBig(xboxFile(xboxStem)) : null;
  const log = [];
  for (const e of big.entries) {
    await C.loadEntry(e);
    const suffix = e.name.slice(refStem.length);                 // '' for the scene, _NUMS_DECAL, ...
    const xe = xb && xb.entries.find((q) => q.name === xboxStem + suffix);
    if (xe) await C.loadEntry(xe);
    const kind = C.entryKind(e.name);
    if (kind !== 'texture') {
      if (xe) {
        const same = xe.data.length === e.data.length && xe.data.every((b, i) => b === e.data[i]);
        log.push(`${suffix || '(scene)'}: Xbox ${kind} carried over (${same ? 'identical to PS3 reference' : 'DIFFERS from PS3 reference'})`);
        e.data = xe.data.slice(); e.dirty = true;
      } else log.push(`${suffix || '(scene)'}: PS3 reference ${kind} kept`);
      continue;
    }
    const spec = textures[suffix];
    if (!spec) throw new Error(`${e.name}: no texture source given`);
    if (spec === 'xbox') {
      const xpr = X.parseXPR2(xe.data, xe.name), tex = xpr.resources[0], lv = X.levelBlocks(xpr, tex, 0);
      e.data = p3r(e.data, e.name, { blocks: lv.blocks }); log.push(`${suffix}: Xbox ${tex.format.name} ${tex.width}x${tex.height} top level copied, mips regenerated`);
    } else { e.data = p3r(e.data, e.name, { rgba: png(spec) }); log.push(`${suffix}: encoded from work/${spec}`); }
    e.dirty = true;
  }
  const rl = await C.renameBigfile(big, [{ from: refStem, to: refStem.replace(from, to) }]);
  const name = refStem.replace(from, to);
  const out = await C.buildBigfile(big);
  fs.writeFileSync(path.join(setDir, `${name}_big.AST`), out);
  console.log(`${name}_big.AST  ${out.length} B\n   ${[...log, ...rl.filter((l) => /patched/.test(l))].join('\n   ')}`);
}

const jersey = { _NUMS_DECAL: 'xbox', _NAME_DECAL: 'xbox', _SEAM_JERSEYBAKED_NORM: 'jersey_norm.png', _JERSEYBAKED_COL: 'xbox' };
await build1({ refStem: 'OLDDOM_JERSEY_2013_BLUE', from: '_BLUE', to: '_ORNG', xboxStem: 'OLDDOM_JERSEY_2013_BLUE', textures: jersey });
await build1({ refStem: 'OLDDOM_JERSEY_2013_WHITE', from: '_WHITE', to: '_WHITE', xboxStem: 'OLDDOM_JERSEY_2013_WHITE', textures: jersey });
await build1({ refStem: 'OLDDOM_JERSEY_2013_SILVER', from: '_SILVER', to: '_BLACKX', xboxStem: 'OLDDOM_JERSEY_2013_SILVER', textures: jersey });
await build1({ refStem: 'OLDDOM_HELMET_2013_WHITE', from: '_WHITE', to: '_BLACK', xboxStem: 'OLDDOM_HELMET_2013_WHITE', textures: { _HELMETBAKED_COL: 'helmet_black.png', _HELMETRIDDELLBAKED_COL: 'riddell_wpu.png' } });
await build1({ refStem: 'OLDDOM_HELMET_2013_WHITE', from: '_WHITE', to: '_ORANG', xboxStem: 'OLDDOM_HELMET_2013_WHITE', textures: { _HELMETBAKED_COL: 'helmet_orange.png', _HELMETRIDDELLBAKED_COL: 'riddell_wpu.png' } });
await build1({ refStem: 'OLDDOM_PANTSX_2013_BLUE', from: '_BLUE', to: '_ORNG', textures: { _PANTSBAKED_COL: 'pants_orange.png', _PANTSBAKED_NORM: 'pants_norm.png' } });
await build1({ refStem: 'OLDDOM_PANTSX_2013_WHITE', from: '_WHITE', to: '_WHITE', textures: { _PANTSBAKED_COL: 'pants_white.png', _PANTSBAKED_NORM: 'pants_norm.png' } });
await build1({ refStem: 'OLDDOM_PANTSX_2013_SILVER', from: '_SILVER', to: '_BLACKX', textures: { _PANTSBAKED_COL: 'pants_black.png', _PANTSBAKED_NORM: 'pants_norm.png' } });

// ---- menu logo: entry #138 of the Xbox File00122.AST, already saved as xbox-png/WPU_MENU_LOGO_138.xpr by logo.mjs ----
{
  const d = new Uint8Array(fs.readFileSync(path.join(build, 'xbox-png', 'WPU_MENU_LOGO_138.xpr')));
  const xpr = X.parseXPR2(d, 'logo'), tex = xpr.resources[0], lv = X.levelBlocks(xpr, tex, 0);
  const parts = [lv.blocks]; let cur = { rgba: C.decodeDXT(lv.blocks, 512, 512, 'DXT5'), width: 512, height: 512 };
  for (let i = 1; i < 10; i++) { cur = C.downsample(cur.rgba, cur.width, cur.height); parts.push(C.encodeDXT(cur.rgba, cur.width, cur.height, 'DXT5')); }
  const data = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { data.set(p, o); o += p.length; }
  fs.writeFileSync(path.join(setDir, 'WPU_MENU_LOGO_512_DXT5.dds'), C.toDDS({ width: 512, height: 512, mips: 10, fourcc: 'DXT5', data }));
  fs.writeFileSync(path.join(setDir, 'WPU_MENU_LOGO_512_DXT5_1mip.dds'), C.toDDS({ width: 512, height: 512, mips: 1, fourcc: 'DXT5', data: lv.blocks }));
  console.log('WPU_MENU_LOGO_512_DXT5.dds (10 mips) and _1mip.dds: Xbox top level copied losslessly');
}

// ---- MixAndMatch XML ----
const jerseyPart = (name, shade, stem, officials, decalUV) => `  <part name="${name}" shade="${shade}" type="jersey">
    <bigfile name="${stem}_big"/>
    <scene name="${stem}"/>
    <kerningTable name="${stem}_NAME"/>
    <fontColorTexture name="${stem}_NAME_DECAL"/>
    <numberColorTexture name="${stem}_NUMS_DECAL"/>
    <nameScaleAtMin value="1.0"/>
    <nameMinWidth value="0.6"/>
    <nameMaxWidth value="0.6"/>
    <numberSpacingOne value="0.3"/>
    <uvSet value="1"/>
${officials.map((o) => `    <official name="${o}"/>\n`).join('')}  <decalUV value="${decalUV}"/></part>`;
const part = (name, type, bigfile, scene, officials) => `  <part name="${name}" type="${type}">
    <bigfile name="${bigfile}"/>
    <scene name="${scene}"/>
${officials.map((o) => `    <official name="${o}"/>\n`).join('')}  </part>`;
// decalUV / uvSet: the Old Dominion values from the Xbox MixAndMatch (File03425.XML); they belong to the scenes,
// which are the stock Old Dominion scenes on both consoles.
const UV_DARK = '-0.1209988594,0.255000025,0.07999999821,0.03999999911', UV_WHITE = '-0.1470000595,0.255000025,0.08399994671,0.03699989244';
const xml = `<?xml version="1.0" ?><root>
  <partType name="jersey"/>
  <partType name="helmet"/>
  <partType name="pants"/>
  <partType name="socks"/>
  <partType name="shoes"/>
  <partType name="gloves"/>

  <officialType name="Home"/>
  <officialType name="Away"/>
  <officialType name="Black"/>

${part('Black', 'helmet', 'OLDDOM_HELMET_2013_BLACK_big', 'OLDDOM_HELMET_2013_BLACK', ['Home', 'Away'])}
${part('Orange', 'helmet', 'OLDDOM_HELMET_2013_ORANG_big', 'OLDDOM_HELMET_2013_ORANG', ['Black'])}

${jerseyPart('Orange', 'dark', 'OLDDOM_JERSEY_2013_ORNG', ['Home'], UV_DARK)}
${jerseyPart('White', 'light', 'OLDDOM_JERSEY_2013_WHITE', ['Away'], UV_WHITE)}
${jerseyPart('Black', 'dark', 'OLDDOM_JERSEY_2013_BLACKX', ['Black'], UV_DARK)}

${part('White', 'pants', 'OLDDOM_PANTSX_2013_WHITE_big', 'OLDDOM_PANTSX_2013_WHITE', ['Home'])}
${part('Black', 'pants', 'OLDDOM_PANTSX_2013_BLACKX_big', 'OLDDOM_PANTSX_2013_BLACKX', ['Away'])}
${part('Orange', 'pants', 'OLDDOM_PANTSX_2013_ORNG_big', 'OLDDOM_PANTSX_2013_ORNG', ['Black'])}

${part('White', 'socks', 'generic_socksx_white_big', 'GENERIC_SOCKSX_WHITE', ['Home'])}
${part('Black', 'socks', 'generic_socksx_black_big', 'GENERIC_SOCKSX_BLACK', ['Away', 'Black'])}

${part('White', 'shoes', 'generic_shoesx_whiwhi_big', 'generic_shoesx_whiwhi', ['Home'])}
${part('Black', 'shoes', 'generic_shoesx_blabla_big', 'generic_shoesx_blabla', ['Away', 'Black'])}
${part('White/Black', 'shoes', 'generic_shoesx_whibla_big', 'generic_shoesx_whibla', [])}
${part('Black/White', 'shoes', 'generic_shoesx_blawhi_big', 'generic_shoesx_blawhi', [])}
</root>
`;
fs.writeFileSync(path.join(setDir, 'OLDDOM_Pack0_MixAndMatch.XML'), xml.replace(/\n/g, '\r\n'));
console.log('OLDDOM_Pack0_MixAndMatch.XML written');
