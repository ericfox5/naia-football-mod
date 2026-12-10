// Fills installer/payload/<step>/ from the other tools' outputs of the division (divisions/<key>/division.json: the
// roster folder, the build folders and the "payload" block; --division <key> or DIVISION picks the division), and writes
// one manifest.json per step. The payload folders are gitignored: they hold game-derived data and school marks.
//   node installer/gather.mjs [--only roster,league,logos,conference,frontend,trophies,launcher,fields,uniforms]
// Each step's manifest is what the installer checks before it writes anything (payload-steps.ts):
//   roster/manifest.json    { saves: [{ dir, files: { name: { sha256, bytes } } }] }            files in roster/<dir>/
//   league/manifest.json    { entries: [{ archive, hash, replaces: [sha256], file, sha256, bytes, note }] }
//   logos/manifest.json     { format: "zlib-dds", scorebug, logos: [{ tlgl, team, file, sha256, bytes, usize, source }], missing }
//   conference/manifest.json { format: "zlib-dds", targets: [{ name, entry, archives, replaces, slots: [{ id, innerHash, file, sha256, usize, ddsSha256, originalDdsSha256 }] }] }
//   frontend/manifest.json  { format: "zlib-dds", held, targets: [{ name, archive, entry, replaces, slots: [{ innerHash, label, file, sha256, bytes, usize, ddsSha256, originalDdsSha256, acceptDds? }] }] }
//   launcher/manifest.json  { entries: [{ target: "PS3_GAME/ICON0.PNG" | "game/<name>.PNG", file, sha256, bytes, replaces: [sha256 | null] }] }
//   fields/manifest.json    { archive, entries: [{ flid, team, hash, file, sha256, bytes, usize, replaces, fitsInPlace }] }
//   uniforms/manifest.json  { files: { "D3_DLC_X/name": { sha1, bytes } } }                    files in uniforms/D3_DLC_X/
// Logos: each team's PNG (research/d3-logos.csv) is scaled to fit 512x512 on a transparent square, given 10 mip levels,
// DXT5-encoded with tools/uniforms/src/codec.cjs and stored zlib-compressed, the form the game's logo bigfile uses.
// A team's TLGL comes from the control save's TEAM.csv through slots.csv (school name -> TGID). A ready DDS (the WPU
// menu logo) is used as it is. Unchanged sources are not converted again.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const sha256 = (b) => createHash('sha256').update(b).digest('hex'), sha1 = (b) => createHash('sha1').update(b).digest('hex');
const args = process.argv.slice(2), only = (() => { const i = args.indexOf('--only'); return i >= 0 ? new Set(args[i + 1].split(',')) : null; })();
// Where each step's files come from. Missing sources are reported and that step's payload is left empty.
import { loadDivision } from '../tools/division/division.mjs';
const DIV = loadDivision(), P = DIV.payload ?? {};
const src = {
  roster: { saves: [DIV.rosterDir('out', `BLUS31159-ROSTER-${DIV.identity.saves.roster}`)] },
  league: { templates: [DIV.rosterDir('control', 'template', 'manifest.json'), DIV.rosterDir('control', 'stadiums', 'manifest.json'), DIV.buildDir('frontend', 'payload-intro', 'manifest.json'), DIV.buildDir('archiveXml', 'manifest.json')] },
  logos: { teamCsv: DIV.rosterDir('control', 'TEAM.csv'), slotsCsv: DIV.rosterDir('control', 'slots.csv'), logosCsv: DIV.rosterFile('logos'), logosRoot: DIV.rosterDir(), ddsOverrides: P.logos?.ddsOverrides ?? [], scorebug: P.logos?.scorebug ?? true },
  conference: { manifest: DIV.buildDir('conference', 'manifest.json'), shared: P.conference?.shared ?? 'combined' },
  // frontend.hold: slots whose target, entry or label match a pattern are left out of the payload
  frontend: { manifest: DIV.buildDir('frontend', 'manifest.json'), hold: P.frontend?.hold ?? [] },
  trophies: { manifest: DIV.buildDir('trophies', 'manifest.json') },
  launcher: { manifest: DIV.buildDir('frontend', 'launcher', 'manifest.json') },
  fields: { manifest: DIV.buildDir('fields', 'payload', 'manifest.json') },
  // extraSets: finished sets made elsewhere (ported teams); "folder" is the DLC folder name without the division's prefix
  uniforms: { generated: DIV.buildDir('uniformsRun', 'out'), extraSets: (P.uniforms?.extraSets ?? []).map((x) => ({ ...x, folder: DIV.identity.dlcPrefix + x.folder })) },
};
const at = (p) => path.resolve(root, p);
// Division III: installer/payload; another division: installer/payload-<key> (build.mjs reads the same folder)
const out = (step) => path.join(here, DIV.key === 'd3' ? 'payload' : `payload-${DIV.key}`, step);
const writeManifest = (step, m) => { fs.mkdirSync(out(step), { recursive: true }); fs.writeFileSync(path.join(out(step), 'manifest.json'), JSON.stringify(m, null, 1)); };
const clean = (step) => { const d = out(step); fs.mkdirSync(d, { recursive: true }); for (const e of fs.readdirSync(d)) if (e !== '.gitkeep') fs.rmSync(path.join(d, e), { recursive: true }); };
function csv(file) {
  const rows = []; let row = [], cell = '', q = false; const t = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((x) => x !== ''));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const report = [];

// ---- roster
function roster() {
  clean('roster'); const saves = [];
  for (const dir of src.roster.saves) {
    const d = at(dir); if (!fs.existsSync(d)) { report.push(`roster: ${dir} not found`); continue; }
    const name = path.basename(d), files = {};
    for (const f of fs.readdirSync(d)) { const b = fs.readFileSync(path.join(d, f)); files[f] = { sha256: sha256(b), bytes: b.length }; fs.mkdirSync(path.join(out('roster'), name), { recursive: true }); fs.writeFileSync(path.join(out('roster'), name, f), b); }
    saves.push({ dir: name, files }); report.push(`roster: ${name} (${Object.keys(files).length} files)`);
  }
  writeManifest('roster', { saves });
}

// ---- league: the league tool's template manifests (tools/league "template")
function league() {
  clean('league'); const entries = [];
  for (const mf of src.league.templates) {
    const f = at(mf); if (!fs.existsSync(f)) { report.push(`league: ${mf} not found`); continue; }
    // a manifest is either one entry (template) or { entries: [...] } (stadiums); alsoReplaces lists earlier D3
    // versions of the same entry, so an install over an older D3 install updates it
    const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const raw of doc.entries ?? [doc]) {
      // the archive-entry format (tools/frontend intro: hash, replaces, sha256, bytes) maps onto the league fields
      const m = { ...raw, entryHash: raw.entryHash ?? raw.hash, newSha256: raw.newSha256 ?? raw.sha256, size: raw.size ?? raw.bytes,
        originalSha256: raw.originalSha256 ?? raw.replaces?.[0], alsoReplaces: raw.alsoReplaces ?? raw.replaces?.slice(1), what: raw.what ?? raw.note };
      const bytes = fs.readFileSync(path.join(path.dirname(f), m.file));
      if (sha256(bytes) !== m.newSha256 || bytes.length !== m.size) throw new Error(`${m.file} does not match ${mf}`);
      const archive = path.basename(m.archive).toLowerCase(), file = `${archive}.${m.entryHash}.bin`;
      if (entries.some((e) => e.archive === archive && e.hash === m.entryHash)) {
        if (entries.find((e) => e.archive === archive && e.hash === m.entryHash).sha256 !== m.newSha256) throw new Error(`two manifests give different ${archive} ${m.entryHash}`);
        continue;
      }
      fs.writeFileSync(path.join(out('league'), file), bytes);
      const replaces = [m.originalSha256, ...(m.alsoReplaces ?? [])];
      const tool = m.tool ?? doc.tool, note = m.what ?? `${tool}${m.changedTables ? `: ${m.changedTables.join(', ')}` : ''}`;
      entries.push({ archive, hash: m.entryHash, replaces, file, sha256: m.newSha256, bytes: bytes.length, ...(m.usize !== undefined && m.usize !== bytes.length ? { usize: m.usize } : {}), note });
      report.push(`league: ${archive} ${m.entryHash} (${bytes.length} bytes, replaces ${replaces.map((s) => s.slice(0, 12)).join(' or ')})`);
    }
  }
  fs.mkdirSync(out('league'), { recursive: true }); writeManifest('league', { entries });
}

// ---- logos
const LOGO = { side: 512, mips: 10, ddsBytes: 349680 };
function premulDown(rgba, w, h) {
  const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), o = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const p = ((Math.min(h - 1, y * 2 + dy)) * w + Math.min(w - 1, x * 2 + dx)) * 4, al = rgba[p + 3]; r += rgba[p] * al; g += rgba[p + 1] * al; b += rgba[p + 2] * al; a += al; }
    const q = (y * nw + x) * 4; if (a) { o[q] = r / a; o[q + 1] = g / a; o[q + 2] = b / a; } o[q + 3] = a / 4;
  }
  return { rgba: o, width: nw, height: nh };
}
export async function pngToLogoDds(png) {
  const Codec = require(path.join(root, 'tools', 'uniforms', 'src', 'codec.cjs'));
  const img = await import(pathToFileURL(path.join(root, 'tools', 'uniforms', 'src', 'img.mjs')).href);
  const pic = img.decodePng(png), s = LOGO.side / Math.max(pic.width, pic.height);
  const w = Math.max(1, Math.round(pic.width * s)), h = Math.max(1, Math.round(pic.height * s));
  const scaled = img.resize(pic, w, h), canvas = img.blank(LOGO.side, LOGO.side);
  img.blit(canvas, scaled, Math.floor((LOGO.side - w) / 2), Math.floor((LOGO.side - h) / 2));
  const parts = []; let cur = canvas;
  for (let i = 0; i < LOGO.mips; i++) { if (i) cur = premulDown(cur.rgba, cur.width, cur.height); parts.push(Codec.encodeDXT(cur.rgba, cur.width, cur.height, 'DXT5')); }
  const data = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { data.set(p, o); o += p.length; }
  return Buffer.from(Codec.toDDS({ width: LOGO.side, height: LOGO.side, mips: LOGO.mips, fourcc: 'DXT5', data }));
}
export function checkLogoDds(b, label) {
  if (b.toString('latin1', 0, 4) !== 'DDS ' || b.readUInt32LE(12) !== LOGO.side || b.readUInt32LE(16) !== LOGO.side || b.readUInt32LE(28) !== LOGO.mips || b.toString('latin1', 84, 88) !== 'DXT5' || b.length !== LOGO.ddsBytes)
    throw new Error(`${label}: not a 512x512 DXT5 DDS with 10 mip levels (${LOGO.ddsBytes} bytes)`);
}
async function logos() {
  const L = src.logos, prevFile = path.join(out('logos'), 'manifest.json');
  const prev = fs.existsSync(prevFile) ? JSON.parse(fs.readFileSync(prevFile, 'utf8')) : { logos: [] };
  for (const k of ['teamCsv', 'slotsCsv', 'logosCsv']) if (!fs.existsSync(at(L[k]))) { report.push(`logos: ${L[k]} not found, no logos`); writeManifest('logos', { format: 'zlib-dds', scorebug: !!L.scorebug, logos: [], missing: [] }); return; }
  const team = csv(at(L.teamCsv)).filter((r) => r.TTYP === '0'), slots = csv(at(L.slotsCsv)), logoRows = csv(at(L.logosCsv));
  const tgidOf = new Map(slots.map((r) => [r.team, r.tgid])), byTgid = new Map(team.map((r) => [r.TGID, r]));
  const override = new Map((L.ddsOverrides ?? []).map((o) => [o.team, at(o.dds)]));
  const items = [], missing = [], keep = new Set(['manifest.json', '.gitkeep']);
  const names = new Set([...slots.map((r) => r.team)]);
  for (const name of names) {
    const tgid = tgidOf.get(name), row = byTgid.get(tgid);
    if (!row) { missing.push(`${name} (no TEAM row for TGID ${tgid})`); continue; }
    const tlgl = Number(row.TLGL);
    let source, dds, srcSha;
    if (override.has(name) && fs.existsSync(override.get(name))) { source = path.relative(root, override.get(name)); const b = fs.readFileSync(override.get(name)); srcSha = sha256(b); dds = b; checkLogoDds(b, source); }
    else {
      const lr = logoRows.find((r) => r.team === name && r.file && r.file.toLowerCase().endsWith('.png'));
      const f = lr && path.join(at(L.logosRoot), lr.file);
      if (!f || !fs.existsSync(f)) { missing.push(name); continue; }
      source = path.relative(root, f); const png = fs.readFileSync(f); srcSha = sha256(png);
      const old = prev.logos.find((x) => x.tlgl === tlgl && x.sourceSha256 === srcSha && fs.existsSync(path.join(out('logos'), x.file)));
      if (old) { items.push({ ...old, team: name }); keep.add(old.file); continue; }
      dds = await pngToLogoDds(png);
    }
    checkLogoDds(dds, name);
    const raw = deflateSync(dds, { level: 9 }), file = `logo-${String(tlgl).padStart(3, '0')}.zdds`;
    if (inflateSync(raw).length !== dds.length) throw new Error('deflate check');
    fs.mkdirSync(out('logos'), { recursive: true }); fs.writeFileSync(path.join(out('logos'), file), raw); keep.add(file);
    items.push({ tlgl, team: name, file, sha256: sha256(raw), bytes: raw.length, usize: dds.length, source, sourceSha256: srcSha });
  }
  const dup = items.map((x) => x.tlgl).filter((t, i, a) => a.indexOf(t) !== i); if (dup.length) throw new Error(`logos: TLGL used twice: ${dup.join(', ')}`);
  if (fs.existsSync(out('logos'))) for (const e of fs.readdirSync(out('logos'))) if (!keep.has(e)) fs.rmSync(path.join(out('logos'), e));
  items.sort((a, b) => a.tlgl - b.tlgl);
  writeManifest('logos', { format: 'zlib-dds', scorebug: !!L.scorebug, logos: items, missing });
  report.push(`logos: ${items.length} teams (${(items.reduce((a, x) => a + x.bytes, 0) / 1048576).toFixed(1)} MB)${missing.length ? `; no logo for ${missing.length}: ${missing.join(', ')}` : ''}`);
}

// ---- uniforms
function uniforms() {
  clean('uniforms'); const files = {}, U = src.uniforms, gen = at(U.generated);
  const add = (rel, b, from) => { if (files[rel]) throw new Error(`uniforms: ${rel} comes from two sources`); const d = path.join(out('uniforms'), rel); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, b); files[rel] = { sha1: sha1(b), bytes: b.length }; };
  if (fs.existsSync(path.join(gen, 'manifest.json'))) {
    const m = JSON.parse(fs.readFileSync(path.join(gen, 'manifest.json'), 'utf8'));
    for (const [rel, want] of Object.entries(m.files)) {
      const b = fs.readFileSync(path.join(gen, rel));
      if (sha1(b) !== want.sha1 || b.length !== want.bytes) throw new Error(`uniforms: ${rel} does not match ${U.generated}/manifest.json`);
      add(rel.replace(/\\/g, '/'), b);
    }
  } else report.push(`uniforms: ${U.generated}/manifest.json not found`);
  for (const x of U.extraSets ?? []) {
    const d = at(x.from); if (!fs.existsSync(d)) { report.push(`uniforms: ${x.from} not found`); continue; }
    const re = new RegExp(x.match, 'i'), picked = fs.readdirSync(d).filter((f) => re.test(f));
    for (const f of picked) add(`${x.folder}/${f}`, fs.readFileSync(path.join(d, f)));
    report.push(`uniforms: ${x.folder} from ${x.from} (${picked.length} files)`);
  }
  const names = Object.keys(files).map((r) => r.split('/')[1].toUpperCase()), dup = names.filter((n, i) => names.indexOf(n) !== i);
  if (dup.length) report.push(`uniforms: WARNING the same file name is in two folders (the game may pick either): ${[...new Set(dup)].join(', ')}`);
  fs.mkdirSync(out('uniforms'), { recursive: true }); writeManifest('uniforms', { files });
  report.push(`uniforms: ${Object.keys(files).length} files in ${new Set(Object.keys(files).map((r) => r.split('/')[0])).size} folders (${(Object.values(files).reduce((a, x) => a + x.bytes, 0) / 1048576).toFixed(1)} MB)`);
}

// ---- conference: tools/conference build output (conference logos, title-game logos)
// Only the slot streams named in its manifest are taken: never its check/ files (whole rebuilt entries holding EA's
// untouched slots) and only the alt/ files when division.json "payload" asks for conference shared: "larger".
function conference() {
  clean('conference'); const C = src.conference, mf = at(C.manifest);
  if (!fs.existsSync(mf)) { report.push(`conference: ${C.manifest} not found`); writeManifest('conference', { format: 'zlib-dds', shared: '', targets: [] }); return; }
  const m = JSON.parse(fs.readFileSync(mf, 'utf8')), base = path.dirname(mf), useAlt = C.shared === 'larger';
  if (m.format !== 'zlib-dds') throw new Error(`conference: format ${m.format} is not known`);
  const targets = m.targets.map((t) => {
    const archives = [...new Set([t.archive, t.also_in ?? ''].flatMap((x) => String(x).match(/qkl_\w+\.ast/gi) ?? []).map((x) => x.toLowerCase()))];
    const slots = t.slots.map((s) => {
      const pick = useAlt && s.alternative ? s.alternative : s;
      if (/(^|[\\/])check[\\/]/i.test(pick.file)) throw new Error(`conference: ${pick.file} is a check file and is never shipped`);
      const b = fs.readFileSync(path.join(base, pick.file));
      if (b.length !== pick.bytes || sha256(b) !== pick.sha256) throw new Error(`conference: ${pick.file} does not match ${C.manifest}`);
      const dds = inflateSync(b);
      const ddsSha = pick === s ? s.dds_sha256 : sha256(dds);
      if (dds.length !== pick.usize || sha256(dds) !== ddsSha) throw new Error(`conference: ${pick.file} does not inflate to its DDS`);
      const file = `${t.name}/${s.id}.zdds`;
      fs.mkdirSync(path.join(out('conference'), t.name), { recursive: true }); fs.writeFileSync(path.join(out('conference'), file), b);
      return { id: s.id, innerHash: s.inner_hash, conference: s.conference, file, sha256: pick.sha256, bytes: b.length, usize: pick.usize, ddsSha256: ddsSha, originalDdsSha256: s.original_dds_sha256 };
    });
    report.push(`conference: ${t.name} ${t.entry}, ${slots.length} slots, into ${archives.join(' and ')}`);
    return { name: t.name, entry: t.entry, archives, replaces: [t.original_sha256], slots };
  });
  writeManifest('conference', { format: 'zlib-dds', shared: useAlt ? 'larger' : (m.shared ?? 'combined'), targets });
}

// ---- fields: tools/fields build output (one painted field bigfile per team, for qkl_fe2ig.ast). Large: side folder.
function fields() {
  clean('fields'); const F = src.fields, mf = at(F.manifest);
  if (!fs.existsSync(mf)) { report.push(`fields: ${F.manifest} not found`); writeManifest('fields', { archive: 'qkl_fe2ig.ast', entries: [] }); return; }
  const m = JSON.parse(fs.readFileSync(mf, 'utf8')), base = path.dirname(mf), archive = path.basename(m.archive).toLowerCase();
  const list = Array.isArray(m.entries) ? m.entries : Object.values(m.entries);
  const entries = list.map((e) => {
    const b = fs.readFileSync(path.join(base, e.new.file));
    if (b.length !== e.new.csize || sha256(b) !== e.new.sha256) throw new Error(`fields: ${e.new.file} does not match ${F.manifest}`);
    if (!/^[0-9a-f]{16}$/i.test(e.entryHash)) throw new Error(`fields: ${e.flid} entry hash ${e.entryHash}`);
    const file = `${e.flid}.bin`; fs.writeFileSync(path.join(out('fields'), file), b);
    return { flid: e.flid, team: e.team, hash: e.entryHash, file, sha256: e.new.sha256, bytes: b.length, usize: e.new.usize, replaces: [e.original.sha256, ...(e.alsoReplaces ?? [])], fitsInPlace: b.length <= e.original.csize, ...(e.texture ? { texture: { name: e.texture.name, width: e.texture.width, height: e.texture.height, fourcc: e.texture.fourcc } } : {}) };
  });
  const dup = entries.map((e) => e.hash).filter((h, i, a) => a.indexOf(h) !== i); if (dup.length) throw new Error(`fields: entry listed twice: ${dup.join(', ')}`);
  writeManifest('fields', { archive, entries });
  report.push(`fields: ${entries.length} fields for ${archive} (${(entries.reduce((a, e) => a + e.bytes, 0) / 1048576).toFixed(1)} MB; ${entries.filter((e) => !e.fitsInPlace).length} need appending)`);
}

// ---- frontend: tools/frontend build output (title / loading / credits screens, loading images, menu tiles, news art).
// Slots whose label matches payload-sources.json frontend.hold (the credits screen, held back on 2026-11-30) are left
// out of the payload until the option is removed; a target left with no slots is dropped.
function frontend() {
  clean('frontend'); const F = src.frontend, mf = at(F.manifest);
  if (!fs.existsSync(mf)) { report.push(`frontend: ${F.manifest} not found`); writeManifest('frontend', { format: 'zlib-dds', held: [], targets: [] }); return; }
  const m = JSON.parse(fs.readFileSync(mf, 'utf8')), base = path.dirname(mf);
  if (m.format !== 'zlib-dds') throw new Error(`frontend: format ${m.format} is not known`);
  const hold = (F.hold ?? []).map((h) => new RegExp(h, 'i')), held = [];
  const targets = [];
  for (const t of m.targets) {
    const slots = [];
    for (const s of t.slots) {
      if (hold.some((r) => r.test(`${t.name} ${t.entry} ${s.label}`))) { held.push(`${t.name} ${s.label}`); continue; }
      if (/(^|[\\/])(check|test)[\\/]/i.test(s.file)) throw new Error(`frontend: ${s.file} is not a payload file`);
      const b = fs.readFileSync(path.join(base, s.file));
      if (b.length !== s.bytes || sha256(b) !== s.sha256) throw new Error(`frontend: ${s.file} does not match ${F.manifest}`);
      const dds = inflateSync(b); if (dds.length !== s.usize || sha256(dds) !== s.ddsSha256) throw new Error(`frontend: ${s.file} does not inflate to its DDS`);
      const file = `${t.name}/${s.innerHash}.zdds`;
      fs.mkdirSync(path.join(out('frontend'), t.name), { recursive: true }); fs.writeFileSync(path.join(out('frontend'), file), b);
      slots.push({ innerHash: s.innerHash, label: s.label, file, sha256: s.sha256, bytes: b.length, usize: s.usize, ddsSha256: s.ddsSha256, originalDdsSha256: s.originalDdsSha256, ...(s.acceptDds ?? s.alsoReplacesDds ? { acceptDds: s.acceptDds ?? s.alsoReplacesDds } : {}) });
    }
    if (!slots.length) continue;
    targets.push({ name: t.name, archive: path.basename(t.archive).toLowerCase(), entry: t.entry, replaces: [...t.replaces, ...(t.alsoReplaces ?? [])], slots });
  }
  writeManifest('frontend', { format: 'zlib-dds', held, targets });
  report.push(`frontend: ${targets.length} targets, ${targets.reduce((a, t) => a + t.slots.length, 0)} slots (${(targets.flatMap((t) => t.slots).reduce((a, s) => a + s.bytes, 0) / 1048576).toFixed(1)} MB)${held.length ? `; held back: ${held.join(', ')}` : ''}`);
}

// ---- trophies: tools/trophies build output (TROPHYLOGOS pictures + TRPY / YRAW names). Provisional pictures ship too
// (they stand in until matching art exists; the build marks them).
function trophies() {
  clean('trophies'); const T = src.trophies, mf = at(T.manifest);
  if (!fs.existsSync(mf)) { report.push(`trophies: ${T.manifest} not found`); writeManifest('trophies', { format: 'zlib-dds', targets: [], names: { trpy: [], yraw: [] } }); return; }
  const m = JSON.parse(fs.readFileSync(mf, 'utf8')), base = path.dirname(mf);
  if (m.format !== 'zlib-dds') throw new Error(`trophies: format ${m.format} is not known`);
  const targets = m.targets.map((t) => {
    const slots = t.slots.map((s) => {
      if (/(^|[\/])(check|test)[\/]/i.test(s.file)) throw new Error(`trophies: ${s.file} is not a payload file`);
      const b = fs.readFileSync(path.join(base, s.file));
      if (b.length !== s.bytes || sha256(b) !== s.sha256) throw new Error(`trophies: ${s.file} does not match ${T.manifest}`);
      const dds = inflateSync(b); if (dds.length !== s.usize || sha256(dds) !== s.ddsSha256) throw new Error(`trophies: ${s.file} does not inflate to its DDS`);
      const file = `${t.name}/${s.innerHash}.zdds`;
      fs.mkdirSync(path.join(out('trophies'), t.name), { recursive: true }); fs.writeFileSync(path.join(out('trophies'), file), b);
      return { innerHash: s.innerHash, label: s.label, file, sha256: s.sha256, bytes: b.length, usize: s.usize, ddsSha256: s.ddsSha256, originalDdsSha256: s.originalDdsSha256 };
    });
    return { name: t.name, archive: path.basename(t.archive).toLowerCase(), entry: t.entry, replaces: t.replaces, slots };
  });
  writeManifest('trophies', { format: 'zlib-dds', targets, names: m.names });
  report.push(`trophies: ${targets.reduce((a, t) => a + t.slots.length, 0)} pictures, ${m.names.trpy.length} names, ${m.names.yraw.length} short names (${m.division})`);
}

// ---- launcher: tools/frontend launcher PNGs (the copy's ICON0 / PIC0 / PIC1 / PIC2 in RPCS3's game list)
// Accepts { entries: [{ target, file, sha256 | newSha256 | new.sha256, originalSha256 | original.sha256 | replaces }] }.
function launcher() {
  clean('launcher'); const L = src.launcher, mf = at(L.manifest);
  if (!fs.existsSync(mf)) { report.push(`launcher: ${L.manifest} not found`); writeManifest('launcher', { entries: [] }); return; }
  const m = JSON.parse(fs.readFileSync(mf, 'utf8')), base = path.dirname(mf), entries = [];
  for (const e of m.entries ?? m.files ?? []) {
    const want = (e.sha256 ?? e.newSha256 ?? e.new?.sha256 ?? '').toLowerCase();
    const orig = e.replaces ?? [e.originalSha256 ?? e.original?.sha256 ?? e.original_sha256 ?? null, ...(e.alsoReplaces ?? [])];
    const b = fs.readFileSync(path.join(base, e.file ?? e.new?.file));
    if (sha256(b) !== want) throw new Error(`launcher: ${e.file} does not match ${L.manifest}`);
    if (!/^(PS3_GAME|game)\/[A-Za-z0-9_.-]+\.PNG$/i.test(e.target)) throw new Error(`launcher: target ${e.target} is not allowed`);
    const file = e.target.replace(/\//g, '__');
    fs.writeFileSync(path.join(out('launcher'), file), b);
    entries.push({ target: e.target, file, sha256: want, bytes: b.length, replaces: orig.map((x) => (x === null ? null : String(x).toLowerCase())) });
  }
  writeManifest('launcher', { entries });
  report.push(`launcher: ${entries.length} files (${entries.map((e) => e.target).join(', ')})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const want = (s) => !only || only.has(s);
  if (want('roster')) roster();
  if (want('league')) league();
  if (want('logos')) await logos();
  if (want('conference')) conference();
  if (want('frontend')) frontend();
  if (want('trophies')) trophies();
  if (want('launcher')) { fs.mkdirSync(out('launcher'), { recursive: true }); launcher(); }
  if (want('fields')) { fs.mkdirSync(out('fields'), { recursive: true }); fields(); }
  if (want('uniforms')) uniforms();
  for (const r of report) console.log(r);
}
