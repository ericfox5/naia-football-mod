// Maps the division's uniform research (roster folder: the files named in division.json "files" uniformResearch and
// logos, and control/slots.csv) to the generator's CSV. Every fallback or free-text interpretation is listed in a review CSV.
//   node map-research.mjs [--division d3] [--root <roster folder>] [--overrides <csv>]
// Writes <run folder>/<generatedUniforms>, review.csv, skipped.csv (Division III: .build/uniforms/d3/d3-uniforms.csv).
// Hand tables: divisions/<key>/data/uniform-overrides.csv, uniform-custom-sets.csv, helmet-logos.csv, helmet-finish.csv.
// Paths in them use ${ROSTER} (the roster folder), ${SIM} (football-sim-project) and ${REPO}.
import fs from 'node:fs'; import path from 'node:path';
import { RUN, DIV, DLC_PREFIX } from './src/paths.mjs'; import { parseCsv } from './src/csv.mjs'; import { hexToRgb, lum, dist } from './src/img.mjs';
import { chooseNumberStyle, shapeFromText } from './number-style.mjs';
const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const ROOT = arg('--root') || DIV.rosterDir();
// --out <dir>: write the mapped CSV and review files there instead of the run folder; --research <csv>: read this
// uniform research file instead of the roster folder's (both for trial runs, 2026-12-09)
const OVR = arg('--overrides') || DIV.tablePath('uniform-overrides'), OUT = arg('--out') || RUN;
// rows of a hand table with the path tokens of every value filled in
const read = (f) => parseCsv(fs.readFileSync(f, 'utf8')).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, DIV.expand(v)])));
const inRoot = (name) => path.join(ROOT, ...DIV.files[name].split('/'));
const research = read(arg('--research') || inRoot('uniformResearch')), logos = new Map(read(inRoot('logos')).map((r) => [r.team, r]));
const slots = new Map(read(path.join(ROOT, 'control', 'slots.csv')).map((r) => [r.team, r]));
const overrides = fs.existsSync(OVR) ? read(OVR) : [];
// 2026-12-09, explicit per-team builder values. The research can carry them as builder_<column>=<value> in its notes
// or jersey_trim (builder_sleeve_stripe=shoulder, builder_away_sleeve_stripe=none, builder_home_light=yes,
// builder_facemask=#0A3255), or as its own columns sleeve_stripe / home_light / facemask_hex. They win over the text
// reading. A light home jersey is also allowed by an override row with column home_jersey_light = yes.
const YES = /^(yes|true|1)$/i, SLEEVE_STYLES = ['none', 'ohio', 'single', 'outlined', 'triple', 'shoulder'];
const builderValue = (r, key) => new RegExp(`\\bbuilder_${key}\\s*=\\s*(#?[A-Za-z0-9-]+)`, 'i').exec(`${r.notes || ''} ${r.jersey_trim || ''}`)?.[1] ?? null;
const lightHomeOverride = new Set(overrides.filter((x) => x.column === 'home_jersey_light' && YES.test(x.value)).map((x) => x.team));
// --text-fixes (off by default, so a plain run maps every team as before): also read two things from free text.
// 1. Stripes that lie over the shoulder pad, front to back (the UConn 2007 / Lehigh / Charlotte look), are the shoulder
//    template. Only wording that says so outright: "shoulder stripes" alone is used for bands round the sleeve cap too.
//    (Division II 160: the four teams this wording picks were all set to shoulder by a photo override already.)
// 2. "<colour> facemask" in the helmet description, where the notes name none.
// The a-b-a band style triple is never read from text (the photo overrides disagreed with it both times it matched);
// ask for it with builder_sleeve_stripe=triple.
const TEXT_FIXES = args.includes('--text-fixes');
const SHOULDER_TEXT = /lehigh|charlotte|uconn|front[- ]to[- ]back|(?:stripes?|bands?|bars?)\s+(?:run(?:ning)?\s+)?(?:over|across)\s+(?:the\s+top\s+of\s+)?(?:each|the|both)\s+shoulder(?:\s+pad)?s?\b/;
// The photo audit names the real digit face (number_font_real). It lives next to the roster research, except the
// 138-team D3 audit, which was written in the d3-2026 roster while d3x generates from d3x-2026.
const localAudit = path.join(ROOT, 'research', 'expansion-138', 'accuracy-audit.csv');
const d3Audit = path.join(path.dirname(ROOT), 'd3-2026', 'research', 'expansion-138', 'accuracy-audit.csv');
const auditFile = fs.existsSync(localAudit) ? localAudit : ((DIV.key === 'd3' || DIV.key === 'd3x') && fs.existsSync(d3Audit) ? d3Audit : null);
const auditFonts = new Map(auditFile ? read(auditFile).map((r) => [r.team, r.number_font_real || '']) : []);
if (auditFile) console.log(`number faces: ${auditFonts.size} from ${auditFile}`);
// finished (ported) teams with their own sets: division.json "ported" entries with "uniforms": "skip"
const SKIP = Object.fromEntries((DIV.ported ?? []).filter((p) => p.uniforms === 'skip').map((p) => [p.team, p.uniformsNote ?? 'ported set']));
// hand-designed sets (data/uniform-custom-sets.csv): the row is used as it is instead of the research mapping
const CUSTOM = DIV.tablePath('uniform-custom-sets'), custom = new Map((fs.existsSync(CUSTOM) ? read(CUSTOM) : []).map((r) => [r.team, r]));
const CUSTOM_LABEL = `divisions/${DIV.key}/data/uniform-custom-sets.csv`;
// conference (as in control/slots.csv) -> the short name its DLC folder is called after; anything else goes with the
// at-large group, or to <prefix>MISC in a division without one
const SHORT = Object.fromEntries([...DIV.groupByName].map(([n, g]) => [n, g.short])), OTHER_SHORT = DIV.atLarge?.short ?? 'MISC';
const W = [255, 255, 255], K = [16, 16, 16], hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
const rgb = (s) => { try { return s && /^#?[0-9a-f]{6}$/i.test(s.trim()) ? hexToRgb(s.trim()) : null; } catch { return null; } };
const fwd = (p) => p.split(path.sep).join('/');
const FONT = /[A-Z0-9#\- ]/; // the stock name font's characters

// colour words -> a team colour of that family, else a stock value
const FAMILY = { white: 'white', silver: 'grey', grey: 'grey', gray: 'grey', charcoal: 'grey', black: 'black', gold: 'gold', yellow: 'gold', tan: 'gold', vegas: 'gold', old: 'gold', navy: 'blue', royal: 'blue', blue: 'blue', columbia: 'blue',
  red: 'red', cardinal: 'red', scarlet: 'red', crimson: 'red', maroon: 'red', garnet: 'red', purple: 'purple', violet: 'purple', green: 'green', teal: 'green', lime: 'green', orange: 'orange', brown: 'brown', copper: 'orange' };
const BASE = { white: W, grey: [160, 163, 168], black: K, gold: [200, 160, 50], blue: [20, 50, 130], red: [170, 20, 40], purple: [80, 40, 130], green: [20, 100, 60], orange: [230, 110, 30], brown: [90, 55, 30] };
function familyOf(c) {
  const [r, g, b] = c.map((v) => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn, s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  if (s < 0.18 || l < 0.08) return l > 0.82 ? 'white' : l > 0.25 ? 'grey' : 'black';
  let h = d ? (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 : 0;
  if (h < 18 || h >= 330) return 'red'; if (h < 40) return l < 0.35 ? 'brown' : 'orange'; if (h < 70) return 'gold'; if (h < 170) return 'green'; if (h < 255) return 'blue'; return 'purple';
}
function colourWord(text, team) {
  const words = text.toLowerCase().match(/[a-z]+/g) || [];
  for (const w of words) { const f = FAMILY[w]; if (!f) continue; if (f === 'white' || f === 'black') return BASE[f]; const hit = team.filter(Boolean).find((c) => familyOf(c) === f); return hit || BASE[f]; }
  return null;
}

const rows = [], review = [], skipped = [];
const note = (team, field, value, reason) => review.push({ team, field, value: Array.isArray(value) ? hex(value) : String(value ?? ''), reason });
for (const r of research) {
  const slot = slots.get(r.team); if (!slot) throw new Error(`${r.team}: not in control/slots.csv`);
  if (SKIP[r.team]) { skipped.push({ team: r.team, tgid: slot.tgid, csat: slot.csat, reason: SKIP[r.team] }); continue; }
  if (custom.has(r.team)) {
    const c = { ...custom.get(r.team) }; if (c.slot !== slot.csat) throw new Error(`${r.team}: custom set slot ${c.slot} is not ${slot.csat}`);
    rows.push(c); review.push({ team: r.team, field: '*', value: CUSTOM_LABEL, reason: 'custom: hand-designed set used instead of the research mapping' }); continue;
  }
  const t = r.team, P = rgb(r.primary_hex), S = rgb(r.secondary_hex), X = rgb(r.third_hex);
  if (!P) throw new Error(`${t}: no primary colour`);
  const team = [P, S, X], contrast = (bg, ...c) => c.find((x) => x && dist(x, bg) > 120) ?? (lum(bg) > 0.5 ? K : W);
  const o = { slot: slot.csat, team: t, dlc_folder: `${DLC_PREFIX}${SHORT[slot.conference] ?? OTHER_SHORT}`, primary: hex(P), secondary: S ? hex(S) : '', third: X ? hex(X) : '' };
  if (!S) note(t, 'secondary', '', 'blank: defaults use white/black where a second colour is needed');

  // brand: other (New Balance etc.) and unknown paint nothing; low confidence falls back to no mark
  const b = (r.brand || '').toLowerCase();
  o.brand = ['nike', 'ua', 'adidas'].includes(b) && r.brand_confidence !== 'low' ? b : 'other';
  if (b === 'unknown' || r.brand_confidence === 'low') note(t, 'brand', b, `brand ${b}, confidence ${r.brand_confidence}: no mark`);

  // helmet
  const H = rgb(r.helmet_colour_hex) ?? P; if (!rgb(r.helmet_colour_hex)) note(t, 'helmet', H, 'blank helmet colour: primary');
  o.helmet = hex(H);
  const desc = r.helmet_logo_desc || '', dl = desc.toLowerCase().trim(), lg = logos.get(t);
  const logoFile = lg && lg.file ? path.join(ROOT, lg.file) : null;
  if (/^(word ?mark|letter ?mark)/.test(dl)) {
    const body = desc.replace(/^[^:]*:/, ''), q = /'([^']+)'/.exec(body);
    let txt = q ? q[1] : null;
    if (!txt) { const caps = body.match(/\b[A-Z][A-Z0-9&]*(?:\s+[A-Z][A-Z0-9&]+)*\b/g)?.filter((w) => !/^(US|NCAA)$/.test(w)); txt = caps?.[0] ?? null; }
    if (!txt && /^word/.test(dl)) { const w = body.match(/\b[A-Z][a-z]{2,}\b/g)?.find((x) => !FAMILY[x.toLowerCase()] && !/^(Hopkins|Old|English|Continentals)$/.test(x)); txt = w ?? null; }
    if (txt) {
      const clean = txt.toUpperCase().replace(/&/g, '').split('').filter((c) => FONT.test(c)).join('').replace(/\s+/g, ' ').trim();
      o.helmet_logo = `text:${clean}`; o.helmet_logo_color = hex(colourWord(body, [P, S, X, H]) ?? contrast(H, P, S, X));
      const out = /(?:outline[d]?(?: in)?|edge[d]?|with)\s+(?:a\s+)?([a-z/ -]+?)(?:\s+(?:outline|edge)|[;,)]|$)/i.exec(body) || /([a-z]+)\s+(?:outline|edge)/i.exec(body);
      const oc = out ? colourWord(out[1], [P, S, X]) : null; if (oc) o.helmet_logo_outline = hex(oc);
      note(t, 'helmet_logo', o.helmet_logo, `research: ${desc.slice(0, 80)} (rendered in the stock block font${/script|serif|old english|monogram|interlock/i.test(desc) ? '; the real mark is not block letters' : ''})`);
    } else { o.helmet_logo = logoFile ?? ''; note(t, 'helmet_logo', o.helmet_logo, `research says letter/wordmark but no letters found in "${desc.slice(0, 60)}": team logo`); }
  } else if (/^(blank|none|no logo|plain)/.test(dl)) { o.helmet_logo = ''; note(t, 'helmet_logo', '', `research: ${desc.slice(0, 60)}`); }
  else { o.helmet_logo = logoFile ?? ''; if (!logoFile) note(t, 'helmet_logo', '', `no logo file in ${path.basename(DIV.files.logos)}`); if (/^unknown/.test(dl)) note(t, 'helmet_logo', path.basename(logoFile ?? ''), `research: ${desc.slice(0, 70)}: team logo used`); }
  // research that names the helmet mark itself (Division II: helmet_mark_file, a file in the roster folder; blank = no
  // decal on the helmet) replaces the description-based choice above
  if ('helmet_mark_file' in r) {
    for (let i = review.length - 1; i >= 0 && review[i].team === t; i--) if (review[i].field === 'helmet_logo') review.splice(i, 1);
    delete o.helmet_logo_color; delete o.helmet_logo_outline;
    if (r.helmet_mark_file) { const f = path.join(ROOT, ...r.helmet_mark_file.split('/')); if (!fs.existsSync(f)) throw new Error(`${t}: helmet_mark_file ${r.helmet_mark_file} is missing`); o.helmet_logo = fwd(f); }
    else { o.helmet_logo = ''; note(t, 'helmet_logo', '', 'research: no helmet decal (helmet_mark_file blank)'); }
  }
  // stripe: other/unknown read from the notes where they say how, else single/none
  let hs = (r.helmet_stripe || '').toLowerCase();
  if (hs === 'other') {
    const n = r.notes.toLowerCase();
    hs = /([a-z]+)-([a-z]+)-\1/.test(n) ? 'triple' : /edged|outlined|navy\/white|blue\/white/.test(n) ? 'outlined' : /wide/.test(n) ? 'wide' : 'single';
    note(t, 'helmet_stripe', hs, `research "other": ${(/[^.]*stripe[^.]*/i.exec(r.notes)?.[0] ?? 'no stripe note').trim().slice(0, 90)}`);
  } else if (!['none', 'single', 'double', 'triple'].includes(hs)) { note(t, 'helmet_stripe', 'none', `research "${hs}": no stripe`); hs = 'none'; }
  o.helmet_stripe = hs;
  if (hs !== 'none') { const s1 = contrast(H, P, S, X); o.helmet_stripe_1 = hex(s1); o.helmet_stripe_2 = hex(contrast(s1, W, S, X, K)); }
  // jerseys
  let home = rgb(r.home_jersey_colour_hex), away = rgb(r.away_jersey_colour_hex);
  if (!home) { home = lum(P) < 0.6 ? P : (S && lum(S) < 0.6 ? S : K); note(t, 'home_jersey', home, 'blank: primary'); }
  const lightHome = lightHomeOverride.has(t) || YES.test(r.home_light || '') || YES.test(builderValue(r, 'home_light') || '');
  if (lightHome && lum(home) > 0.6) { o.home_jersey_light = 'yes'; note(t, 'home_jersey', home, `research home ${hex(home)} is light and is kept: light school-colour home allowed for this team`); }
  else if (lum(home) > 0.6) { const h2 = [P, S, X].find((c) => c && lum(c) < 0.55) ?? K; note(t, 'home_jersey', h2, `research home ${hex(home)} is light; the home set must be the dark one`); home = h2; }
  if (!away) { away = W; note(t, 'away_jersey', away, 'blank: white'); }
  if (lum(away) < 0.6) { note(t, 'away_jersey', W, `research away ${hex(away)} is dark; the away set must be light`); away = W; }
  o.home_jersey = hex(home); o.away_jersey = hex(away);
  let nf = rgb(r.number_fill_hex); const nOut = rgb(r.number_outline_hex);
  if (!nf || dist(nf, home) < 110) { const f2 = contrast(home, S, W, X); note(t, 'home_num_fill', f2, nf ? `research fill ${hex(nf)} too close to the home jersey` : 'blank: contrasting team colour'); nf = f2; }
  o.home_num_fill = hex(nf); if (nOut && dist(nOut, nf) > 60) o.home_num_outline = hex(nOut);
  const af = contrast(away, home, P, S, K); o.away_num_fill = hex(af);
  const ao = r.number_style === 'block-outline' ? [nf, nOut, S].find((c) => c && dist(c, af) > 80 && dist(c, away) > 60) : null; if (ao) o.away_num_outline = hex(ao);
  // block / block-outline in the research only say whether an outline is present. The sheet is the 14Forever
  // face closest to this team's audit sentence, then a research note that names a face. No named face means
  // the original stock block.
  const fontReal = auditFonts.get(t) || '';
  const fromNotes = shapeFromText(r.notes);
  const fromAudit = shapeFromText(fontReal);
  const faceNotes = fromNotes ? r.notes : (fromAudit ? fontReal : '');
  o.number_style = chooseNumberStyle({ brand: o.brand, researchStyle: r.number_style, notes: faceNotes });
  if (o.number_style !== r.number_style) {
    const why = fromNotes ? 'research notes name this face' : fromAudit ? 'audit number_font_real names this face' : 'no face named in the research, original block';
    note(t, 'number_style', o.number_style, `research "${r.number_style || ''}", ${why}: ${o.number_style}`);
  }
  // chest
  let chest = (r.chest_text || '').trim();
  // research that describes both jerseys ("CHARGERS (home); HILLSDALE (away)"): one chest word is drawn, the home one
  if (/\((home|away)/i.test(chest)) { const home = (/([^;()]+)\(home/i.exec(chest)?.[1] ?? chest.split(/[;(]/)[0]).trim(); note(t, 'chest', home, `research gives home and away chest text ("${chest.slice(0, 70)}"): home text used on both`); chest = home; }
  if (/^(none|unknown)$/i.test(chest)) { if (/unknown/i.test(chest)) note(t, 'chest', '', 'research unknown: no chest text'); chest = ''; }
  const up = chest.toUpperCase(), clean = up.split('').filter((c) => FONT.test(c)).join('');
  if (clean !== up) note(t, 'chest', clean, `"${chest}": characters the stock font lacks dropped`);
  o.chest = clean;
  // trim -> sleeve style and colours
  const tr = (r.jersey_trim || '').toLowerCase(), homePart = /home:([^;]*)/.exec(tr)?.[1] ?? tr;
  let sl = 'none';
  if (/stripe/.test(homePart)) sl = /\b([a-z]+)-([a-z]+)-\1\b|three|triple/.test(homePart) ? 'ohio' : /two|double|and white|\/white|white\//.test(homePart) ? 'outlined' : 'single';
  else if (/yoke|cap|panel/.test(homePart)) sl = 'outlined';
  if (TEXT_FIXES && /stripe|band|bar/.test(homePart) && SHOULDER_TEXT.test(homePart)) sl = 'shoulder';
  const slAsked = (r.sleeve_stripe || builderValue(r, 'sleeve_stripe') || '').toLowerCase();
  if (slAsked) { if (!SLEEVE_STYLES.includes(slAsked)) throw new Error(`${t}: builder sleeve_stripe ${JSON.stringify(slAsked)} is not one of ${SLEEVE_STYLES.join(', ')}`); sl = slAsked; }
  for (const k of ['home', 'away', 'alt']) { const v = (builderValue(r, `${k}_sleeve_stripe`) || '').toLowerCase(); if (!v) continue; if (!SLEEVE_STYLES.includes(v)) throw new Error(`${t}: builder ${k}_sleeve_stripe ${JSON.stringify(v)} is not one of ${SLEEVE_STYLES.join(', ')}`); o[`${k}_sleeve_stripe`] = v; }
  o.sleeve_stripe = sl;
  if (sl !== 'none') { const c1 = colourWord(homePart.replace(/collar.*/, ''), [P, S, X]) ?? contrast(home, S, W); o.home_sleeve_1 = hex(dist(c1, home) > 60 ? c1 : contrast(home, S, W)); o.home_sleeve_2 = hex(contrast(hexToRgb(o.home_sleeve_1), W, P, S, K)); o.away_sleeve_1 = hex(contrast(away, home, P)); o.away_sleeve_2 = hex(contrast(hexToRgb(o.away_sleeve_1), S, X, K)); }
  if (tr && !/^plain|^home:? plain/.test(tr)) note(t, 'sleeve_stripe', sl, `trim: ${r.jersey_trim.slice(0, 90)}`);
  if (/collar/.test(tr)) { const cc = colourWord(/([a-z]+(?:\s+[a-z]+)?)\s+(?:v-)?collar/.exec(tr)?.[1] ?? '', [P, S, X]) ?? contrast(home, S, W); o.home_collar = hex(dist(cc, home) > 60 ? cc : contrast(home, S, W)); o.away_collar = hex(contrast(away, home, P)); }
  // pants
  let ph = rgb(r.pants_home_hex), pa = rgb(r.pants_away_hex);
  if (!ph) { ph = W; note(t, 'pants_home', ph, 'blank: white'); }
  if (!pa) { pa = ph; note(t, 'pants_away', pa, 'blank: same as home'); }
  o.pants_home = hex(ph); o.pants_away = hex(pa);
  let ps = (r.pants_stripe || '').toLowerCase();
  if (ps === 'other') { const n = r.notes.toLowerCase(); ps = /edged|outlined|\/white|white\//.test(n) ? 'outlined' : /wide|band/.test(n) ? 'single' : /triple|three/.test(n) ? 'triple' : 'single'; note(t, 'pants_stripe', ps, `research "other": ${(/[^.]*pants[^.]*stripe[^.]*|[^.]*stripe[^.]*pants[^.]*/i.exec(r.notes)?.[0] ?? '').trim().slice(0, 90)}`); }
  else if (!['none', 'single', 'double', 'triple', 'outlined'].includes(ps)) { note(t, 'pants_stripe', 'none', `research "${ps}"`); ps = 'none'; }
  o.pants_stripe = ps;
  // stripe colours per pants: the first team colour that reads on that pants colour, then a second for edges/centre
  for (const [k, base] of [['home', ph], ['away', pa]]) if (ps !== 'none') {
    const s1 = [S, P, X, W, K].find((c) => c && dist(c, base) > 120), s2 = [P, S, X, W, K].find((c) => c && dist(c, s1) > 120 && dist(c, base) > 60) ?? (lum(s1) > 0.5 ? K : W);
    o[`pants_${k}_stripe_1`] = hex(s1); o[`pants_${k}_stripe_2`] = hex(s2);
  }
  o.facemask = hex(/facemask/.test(r.notes.toLowerCase()) ? (colourWord(/([a-z]+)\s+facemask/i.exec(r.notes)?.[1] ?? '', [P, S, X]) ?? [128, 130, 134]) : [128, 130, 134]);
  // 2026-12-09: a facemask colour the research gives outright (column facemask_hex, builder_facemask=#RRGGBB, or, with
  // --text-fixes, "<colour> facemask" in the helmet description) instead of the grey default
  const fmGiven = rgb(r.facemask_hex) ?? rgb(builderValue(r, 'facemask')) ?? (TEXT_FIXES && o.facemask === hex([128, 130, 134]) ? colourWord(/([a-z]+)\s+face ?mask/i.exec(r.helmet_logo_desc || '')?.[1] ?? '', [P, S, X]) : null);
  if (fmGiven) { o.facemask = hex(fmGiven); note(t, 'facemask', fmGiven, 'research names the facemask colour'); }
  o.look_confidence = r.look_confidence;
  // a finish given by the research (Division II: helmet_finish); data/helmet-finish.csv still overrides it
  if (['gloss', 'metallic', 'chrome', 'matte'].includes((r.helmet_finish || '').toLowerCase())) { o.helmet_finish = r.helmet_finish.toLowerCase(); o.helmet_finish_evidence = 'research helmet_finish'; }
  rows.push(o);
}
// overrides: team, column, value, reason
for (const ov of overrides) {
  const row = rows.find((x) => x.team === ov.team); if (!row) { console.warn(`override for ${ov.team}: no such generated team`); continue; }
  note(ov.team, ov.column, ov.value, `override: ${ov.reason} (was ${row[ov.column] ?? ''})`); row[ov.column] = ov.value;
}
// helmet marks: real art instead of block-font text marks (data/helmet-logos.csv), and finish by evidence
const HL = DIV.tablePath('helmet-logos'), helmetLogos = new Map((fs.existsSync(HL) ? read(HL) : []).map((r) => [r.team, r]));
const HF = DIV.tablePath('helmet-finish'), finishes = new Map((fs.existsSync(HF) ? read(HF) : []).map((r) => [r.team, r]));
for (const row of rows) {
  const hl = helmetLogos.get(row.team);
  if (hl && String(row.helmet_logo).startsWith('text:')) { note(row.team, 'helmet_logo', path.basename(hl.file), `real mark instead of block text ${row.helmet_logo}: ${hl.source}; ${hl.note}`); row.helmet_logo = hl.file; delete row.helmet_logo_color; delete row.helmet_logo_outline; if (hl.tint) row.helmet_logo_tint = hl.tint; if (hl.tint_dark) row.helmet_logo_tint_dark = hl.tint_dark; if (hl.outline) row.helmet_logo_outline = hl.outline; }
  const f = finishes.get(row.team); row.helmet_finish = f ? f.finish : row.helmet_finish || 'gloss'; if (f) row.helmet_finish_evidence = f.evidence;
  // the gold / silver rule (see helmet-finish.csv): warn about a shell that meets it without a row
  const [hr, hg, hb] = hexToRgb(row.helmet).map((v) => v / 255), mx = Math.max(hr, hg, hb), mn = Math.min(hr, hg, hb), sv = mx ? (mx - mn) / mx : 0;
  let hu = mx === mn ? 0 : mx === hr ? ((hg - hb) / (mx - mn) + 6) % 6 : mx === hg ? (hb - hr) / (mx - mn) + 2 : (hr - hg) / (mx - mn) + 4; hu *= 60;
  const gold = hu >= 30 && hu <= 65 && sv >= 0.15 && sv <= 0.75 && mx >= 0.45, silver = sv < 0.14 && mx >= 0.35 && mx <= 0.9;
  if ((gold || silver) && !f && row.helmet_finish === 'gloss') console.warn(`  ${row.team}: helmet ${row.helmet} is ${gold ? 'gold' : 'silver'} by the rule but has no helmet-finish.csv row`);
}
// conference patches from each team's real conference (slots.csv "conference"): the conference list of division.json,
// its logo in the roster folder (not in git) and how it is reduced to one colour ("conferencePatchMode", or a
// conference's own "patchMode"): ink = the logo's dark/saturated parts are the patch, white and very light parts are
// knocked out (keeps the letters of badge marks); silhouette = the whole opaque shape. At-large teams get no patch.
const confs = new Map([...DIV.groupByName].filter(([, c]) => DIV.conferences.includes(c) && c.logo).map(([n, c]) => [n, { file: `${fwd(ROOT)}/${DIV.files.conferenceLogos}/${c.logo}.png`, mode: c.patchMode ?? DIV.conferencePatchMode }]));
for (const row of rows) { if (row.conf_patch) continue; const c = confs.get(slots.get(row.team)?.conference); if (c) { row.conf_patch = c.file; row.conf_patch_mode = c.mode; } }
const cols = [...new Set(rows.flatMap((x) => Object.keys(x)))], q = (v) => (/[",\n]/.test(v ?? '') ? `"${String(v).replace(/"/g, '""')}"` : v ?? '');
const csv = (list, c) => [c.join(','), ...list.map((x) => c.map((k) => q(x[k])).join(','))].join('\n') + '\n';
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, DIV.files.generatedUniforms), csv(rows, cols));
// kind: fallback (research blank, unusable or low confidence: a default was used), interpretation (free text read into a
// style), override (data/uniform-overrides.csv)
const kindOf = (x) => (x.reason.startsWith('real mark') ? 'logo' : x.reason.startsWith('custom') ? 'custom' : x.reason.startsWith('override') ? 'override' : /^blank|too close|is light|is dark|confidence|no stripe|unknown|dropped|no logo file|no letters/i.test(x.reason) ? 'fallback' : 'interpretation');
for (const x of review) x.kind = kindOf(x);
fs.writeFileSync(path.join(OUT, 'review.csv'), csv(review, ['team', 'kind', 'field', 'value', 'reason']));
fs.writeFileSync(path.join(OUT, 'skipped.csv'), csv(skipped, ['team', 'tgid', 'csat', 'reason']));
const by = review.reduce((a, x) => ((a[x.field] = (a[x.field] || 0) + 1), a), {});
const kinds = review.reduce((a, x) => ((a[x.kind] = (a[x.kind] || 0) + 1), a), {});
console.log(`${rows.length} teams mapped, ${skipped.length} skipped (${skipped.map((x) => x.team).join(', ')}); ${review.length} review lines on ${new Set(review.map((x) => x.team)).size} teams ${JSON.stringify(kinds)}, by field: ${JSON.stringify(by)}`);
