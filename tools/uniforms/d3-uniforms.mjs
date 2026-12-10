// d3-uniforms: one CSV row per team -> helmet, dark home jersey, white away jersey, home and away pants bigfiles named for
// the team's slot, plus <SLOT>_Pack0_MixAndMatch.XML, under .build/uniforms/out/<dlc folder>/, with PNG previews, a
// manifest (sha1 per file) and a contact sheet. Writes nothing outside .build. Needs extract-stock.mjs and
// build-template.mjs to have run.
//   node d3-uniforms.mjs [teams.csv] [--out <dir>] [--only SLOT,SLOT]
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { BUILD, HERE, DLC_PREFIX, DIV } from './src/paths.mjs'; import { DONORS, JERSEY_XML, GLOSS, NUMBER_STYLES } from './src/donors.mjs';
import { C, loadStock, texture, entry } from './src/stock.mjs';
import { readPng, writePng, blank, clone, resize, crop, contactSheet, hexToRgb, lum, dist, edt, components, text as label } from './src/img.mjs';
import { parseCsv } from './src/csv.mjs';
import { shadeColour, canvas, layer, coverage, shadeMap, placeArt, outlined, mirrored, textArt, twoTone, numberSheet, numberPreview, readable, helmetDecal, chestBands, patchArt, placeAbove } from './src/paint.mjs';

const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const csvPath = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) || path.join(HERE, 'samples', 'd3-uniforms-sample.csv');
const OUT = arg('--out') || path.join(BUILD, 'out'), only = arg('--only')?.toUpperCase().split(',');
// Year token in part names. Not 2026: the FCS project's generator wrote <SLOT>_*_2026_* parts into the FCS mod's DLC
// folders (e.g. BALLST_PANTSX_2026_WHITE), and stock parts use 1930-2013 (2021 in the FCS mod's archive). 2030 is in neither.
const YEAR = arg('--year') || DIV.identity.uniformYear || '2030'; // division.json identity.uniformYear (D2: 2031)
// --helmets-only: build only the throwback era helmets (sets made elsewhere, e.g. TheFloridaManCustoms' FCS teams, get
// their throwbacks as an extra pack written by fcs-throwback-packs.mjs); no main helmet, jerseys, pants, gloves or XML
const HELMETS_ONLY = args.includes('--helmets-only');
// Throwbacks: era helmets from divisions/<key>/data/uniform-throwbacks.csv (or --throwbacks <csv>), one row per era:
// slot, era (the official's prefix: "1988" -> "1988 Home" / "1988 Away"), helmet (shell), helmet_finish, helmet_logo
// (current = today's mark, none, text:ABC, or a PNG), helmet_logo_color, helmet_logo_outline, helmet_logo_facing,
// helmet_logo_scale, helmet_stripe, helmet_stripe_1, helmet_stripe_2, facemask, build (no = skip). The era helmet is worn
// with the team's current jerseys, pants and gloves: era Home with the home set, era Away with the away set.
const TB_CSV = arg('--throwbacks') || DIV.tablePath('uniform-throwbacks'), THROWBACKS = new Map();
if (TB_CSV && fs.existsSync(TB_CSV)) for (const r of parseCsv(fs.readFileSync(TB_CSV, 'utf8'))) {
  if (/^(no|0|false)$/i.test(r.build || 'yes')) continue;
  const k = (r.slot || '').toUpperCase(); if (!THROWBACKS.has(k)) THROWBACKS.set(k, []); THROWBACKS.get(k).push(r);
}
const T = path.join(BUILD, 'template'); if (!fs.existsSync(path.join(T, 'template.json'))) throw new Error('run node build-template.mjs first');
const TPL = JSON.parse(fs.readFileSync(path.join(T, 'template.json'), 'utf8'));
const sha1 = (b) => createHash('sha1').update(b).digest('hex');
const WHITE = [244, 244, 246], BLACK = [22, 22, 24];

// ---------- CSV ----------
const col = (v, fallback) => (v ? hexToRgb(v) : fallback);
const pick = (v, allowed, def, what) => { const x = (v || def).toLowerCase(); if (!allowed.includes(x)) throw new Error(`${what}: ${JSON.stringify(v)} is not one of ${allowed.join(', ')}`); return x; };
const HELMET_STRIPES = { wings: [], horns: [], 'horns-notched': [], none: [], single: [[0, 12, 1]], outlined: [], double: [[4, 10, 1]], triple: [[0, 7, 1], [10, 14, 2]], wide: [] };
// Outlined centre stripes (2026-12-06). The helmet texture holds the two half shells side by side and the centre stripe is
// painted half on each: the outer edge of each arch is the seam where the halves meet on top of the helmet (stock Ohio
// State 2007: the red centre band lies on the outer edge of each arch, white and black toward the shell). So colour 1
// runs from the seam to the shell-side edge and colour 2 is drawn on that edge only; an outline on the seam side would
// be a line down the middle of the stripe. inset: px the shell-side edge of colour 1 sits inside the stock (Georgia
// 2007) stripe's edge (negative = outside it); edge: outline width in px, per team with helmet_stripe_outline.
const HELMET_STRIPE_EDGED = { outlined: { inset: 10, edge: 5 }, wide: { inset: -2, edge: 4 } };
const SLEEVES = ['none', 'ohio', 'single', 'outlined', 'triple', 'shoulder'], // triple: three bands a-b-a (masks made from the outlined band, .build/uniforms/template/jersey-sleeve-triple-*.png)
   PANTS_STRIPES = ['none', 'double', 'single', 'outlined', 'triple', 'rear-outlined'], BRANDS = ['nike', 'ua', 'adidas', 'nb', 'other'];

// helmet_logo_side (2026-12-09): both = the mark on each side (default); left / right = on that side of the player only,
// the other side of the shell stays bare. For helmets worn with the logo on one side and the player's number on the
// other: the helmet texture is one per team, so it cannot carry a per-player number, and no number is painted.
// TPL.helmet.logos[0] is taken as the player's right side (art facing right is drawn there unmirrored, i.e. facing the
// facemask); not yet checked in game.
const LOGO_SIDES = ['both', 'left', 'right'];
// helmet_stripe_outline: the outline width (px on the 1024x512 helmet texture) of an outlined / wide stripe; blank = the style's own
const stripeEdge = (v, what) => { if (!v) return null; const x = +v; if (!(x >= 1 && x <= 24)) throw new Error(`${what}: helmet_stripe_outline ${JSON.stringify(v)} is not a width from 1 to 24`); return x; };
// shoulder_numbers: yes / top = TV numbers on the top of the shoulder pads, sleeve = on the sleeve caps (the side of the pads)
const shoulderNumbers = (v, what) => { const x = (v || '').toLowerCase(); if (/^(|no|none|false|0)$/.test(x)) return ''; if (/^(yes|true|1|top)$/.test(x)) return 'top'; if (x === 'sleeve') return 'sleeve'; throw new Error(`${what}: shoulder_numbers ${JSON.stringify(v)} is not yes, top, sleeve or no`); };
const chestNumbersY = (v, what) => { if (v === undefined || v === '') return null; const x = +v; if (!(x >= -0.25 && x <= 0.15)) throw new Error(`${what}: chest_numbers_y ${JSON.stringify(v)} is not between -0.25 and 0.15`); return x; };
function spec(r) {
  const slot = (r.slot || '').toUpperCase(); if (!/^[A-Z0-9]{6}$/.test(slot)) throw new Error(`slot ${JSON.stringify(r.slot)}: six letters/digits (TEAM.CSAT)`);
  const P = col(r.primary), S = col(r.secondary, WHITE), X = col(r.third, null), H = col(r.helmet, P);
  const homeBody = col(r.home_jersey, P), awayBody = col(r.away_jersey, WHITE);
  // the first team colour that reads on the ground, else white or black
  const contrast = (bg, ...c) => c.find((x) => x && dist(x, bg) > 120) ?? readable(bg, [WHITE, BLACK]);
  const s = {
    slot, team: r.team || slot, folder: r.dlc_folder || `${DLC_PREFIX}MISC`, P, S, X,
    helmet: { shell: H, logo: r.helmet_logo || '', facing: pick(r.helmet_logo_facing, ['none', 'left', 'right'], 'none', 'helmet_logo_facing'), side: pick(r.helmet_logo_side, LOGO_SIDES, 'both', 'helmet_logo_side'), scale: +(r.helmet_logo_scale || 1),
      stripe: pick(r.helmet_stripe, Object.keys(HELMET_STRIPES), 'none', 'helmet_stripe'), stripe1: col(r.helmet_stripe_1, contrast(H, S, P)), stripe2: col(r.helmet_stripe_2, null), stripeEdge: stripeEdge(r.helmet_stripe_outline, slot),
      facemask: col(r.facemask, [128, 130, 134]), chinstrap: col(r.chinstrap, null), bumper: col(r.bumper, null), bumperText: col(r.bumper_text_color, null), bumperFront: r.bumper_front || '', bumperBack: r.bumper_back || '', logoOutline: col(r.helmet_logo_outline, null), logoColor: col(r.helmet_logo_color, null), logoTint: col(r.helmet_logo_tint, null), logoTintDark: col(r.helmet_logo_tint_dark, null) },
    brand: pick(r.brand, BRANDS, 'other', 'brand'), numberStyle: pick(r.number_style, Object.keys(NUMBER_STYLES), 'block', 'number_style'),
    chest: r.chest || '', sleeve: pick(r.sleeve_stripe, SLEEVES, 'none', 'sleeve_stripe'), pantsStripe: pick(r.pants_stripe, PANTS_STRIPES, 'none', 'pants_stripe'),
    pantsLogo: (r.pants_logo || '').toLowerCase(), // Nike's mark sits on the same side as the chest mark (Eric 2026-12-03); other outfitters keep the stock side
    pantsBrandSide: pick(r.pants_brand_side, ['left', 'right'], /^nike$/i.test(r.brand || '') ? 'right' : 'left', 'pants_brand_side'),
    finish: pick(r.helmet_finish, ['gloss', 'metallic', 'chrome', 'matte'], 'gloss', 'helmet_finish'),
    shoulderNumbers: shoulderNumbers(r.shoulder_numbers, slot), chestNumbersY: chestNumbersY(r.chest_numbers_y, slot),
    pantsNames: { home: r.pants_home_name || '', away: r.pants_away_name || '' },
    confPatch: r.conf_patch || '', confPatchMode: pick(r.conf_patch_mode, ['ink', 'silhouette', 'light'], 'ink', 'conf_patch_mode'),
  };
  // custom sets: a side decal ("art.png|ax,ay,bx,by|fx,fy,tx,ty": the art's two lower tips laid from -> to on the left
  // half, mirrored on the right), part names/tokens, an alternate helmet and jersey worn as the "Alt #1" official
  const decal = (v) => { if (!v) return null; const [file, tips, ft] = v.split('|'), t = tips.split(',').map(Number), f = ft.split(',').map(Number); return { file: path.isAbsolute(file) ? file : path.resolve(path.dirname(csvPath), file), tips: [[t[0], t[1]], [t[2], t[3]]], from: [f[0], f[1]], to: [f[2], f[3]] }; };
  Object.assign(s.helmet, { name: r.helmet_name || '', token: r.helmet_token || '', decal: decal(r.helmet_decal) });
  s.helmets = [s.helmet];
  // An alternate helmet (worn by the Alt #1 official). With alt_helmet_logo or alt_helmet_decal it carries its own mark
  // (alt_helmet_logo = none: a bare shell). 2026-12-09: alt_helmet alone (a second shell colour) keeps the main helmet's
  // mark, with its tint, outline, facing and scale; alt_helmet / alt_helmet_stripe(_1/_2) / alt_facemask /
  // alt_helmet_logo_side give the alternate's own shell, centre stripe, facemask and logo side, blank = the main helmet's.
  const altOwnMark = !!(r.alt_helmet_logo || r.alt_helmet_decal);
  if (altOwnMark || r.alt_helmet) s.helmets.push({ ...s.helmet,
    ...(altOwnMark ? { logo: /^none$/i.test(r.alt_helmet_logo || '') ? '' : r.alt_helmet_logo || '', decal: decal(r.alt_helmet_decal), logoTint: col(r.alt_helmet_logo_tint, null), logoTintDark: null, logoOutline: null, facing: pick(r.alt_helmet_logo_facing, ['none', 'left', 'right'], 'none', 'alt_helmet_logo_facing'),
      scale: +(r.alt_helmet_logo_scale || 1) } : {}),
    name: r.alt_helmet_name || '', token: r.alt_helmet_token || '', alt: true,
    ...(r.alt_helmet ? { shell: col(r.alt_helmet) } : {}), ...(r.alt_facemask ? { facemask: col(r.alt_facemask) } : {}), ...(r.alt_helmet_logo_side ? { side: pick(r.alt_helmet_logo_side, LOGO_SIDES, 'both', 'alt_helmet_logo_side') } : {}),
    ...(r.alt_helmet_stripe ? (() => { const st = pick(r.alt_helmet_stripe, Object.keys(HELMET_STRIPES), 'none', 'alt_helmet_stripe'), sh = col(r.alt_helmet, H), s1 = col(r.alt_helmet_stripe_1, contrast(sh, S, P)); return { stripe: st, stripe1: s1, stripe2: col(r.alt_helmet_stripe_2, ['triple', 'outlined', 'wide'].includes(st) ? contrast(s1, X, P, S) : null), ownStripe: true }; })() : {}) });
  s.helmet.stripe2 ??= s.helmet.stripe === 'triple' || s.helmet.stripe === 'outlined' || s.helmet.stripe === 'wide' ? contrast(s.helmet.stripe1, X, P, S) : null;
  // a new-style alternate (alt_helmet set) that keeps the main stripe also keeps its second colour, worked out just above.
  // (An alternate made by alt_helmet_logo / alt_helmet_decal alone still copies the main helmet before that line, as it
  // always has: stripe 2 stays blank unless helmet_stripe_2 is given; left so that existing sets build byte for byte.)
  if (r.alt_helmet) for (const x of s.helmets) if (x.alt && !x.ownStripe) x.stripe2 ??= s.helmet.stripe2;
  const jersey = (id, body, numFill, numOut, trim, trim2, collar) => ({ id, body, numbers: { fill: numFill, outline: numOut }, trim, trim2: trim2 ?? contrast(trim, X, body), collar });
  const homeTrim = col(r.home_sleeve_1, contrast(homeBody, S, X)), awayTrim = col(r.away_sleeve_1, contrast(awayBody, homeBody, P));
  s.jerseys = [
    { ...jersey('dark', homeBody, col(r.home_num_fill, contrast(homeBody, S, WHITE)), col(r.home_num_outline, null), homeTrim, col(r.home_sleeve_2, null), col(r.home_collar, null)), shade: 'dark', officials: ['Home'] },
    { ...jersey('light', awayBody, col(r.away_num_fill, contrast(awayBody, homeBody, P)), col(r.away_num_outline, null), awayTrim, col(r.away_sleeve_2, null), col(r.away_collar, null)), shade: 'light', officials: ['Away'] },
  ];
  const extras = (j, k) => Object.assign(j, { chestBands: col(r[`${k}_chest_bands`], null), chestColor: col(r[`${k}_chest_color`], null), chestOutline: col(r[`${k}_chest_outline`], null), sleeveCollar: col(r[`${k}_sleeve_collar`], null),
    // 2026-12-09, per jersey: <home|away|alt>_sleeve_stripe = this jersey's own sleeve style (none hides the stripes on this jersey only), <home|away|alt>_chest = its own chest text (none = no text); blank = the team's sleeve_stripe / chest
    sleeve: r[`${k}_sleeve_stripe`] ? pick(r[`${k}_sleeve_stripe`], SLEEVES, 'none', `${k}_sleeve_stripe`) : null, chest: r[`${k}_chest`] ? (/^none$/i.test(r[`${k}_chest`]) ? '' : r[`${k}_chest`]) : null, name: r[`${k}_jersey_name`] || '', token: r[`${k}_jersey_token`] || '' });
  extras(s.jerseys[0], 'home'); extras(s.jerseys[1], 'away');
  if (r.alt_jersey) { const ab = col(r.alt_jersey); s.jerseys.push(extras({ ...jersey('alt', ab, col(r.alt_num_fill, contrast(ab, WHITE, S)), col(r.alt_num_outline, null), col(r.alt_sleeve_1, contrast(ab, S, X)), col(r.alt_sleeve_2, null), col(r.alt_collar, null)), shade: r.alt_shade || (lum(ab) > 0.6 ? 'light' : 'dark'), officials: ['Alt #1'] }, 'alt')); }
  // Alt #2 (2026-12-09): a second alternate jersey, worn by the official "Alt #2" (EA's own name: stock uniform lists such
  // as Arkansas, Stanford and Iowa State declare "Alt #1" and "Alt #2"). The alt2_* columns work as the alt_* ones
  // (alt2_jersey, alt2_num_fill, alt2_num_outline, alt2_sleeve_1/_2, alt2_collar, alt2_shade, alt2_chest(_color/_outline),
  // alt2_chest_bands, alt2_sleeve_collar, alt2_sleeve_stripe, alt2_jersey_name/_token); it needs an Alt #1 jersey.
  // alt2_helmet_from: main (default) or alt = the alternate helmet. A row without alt2_* columns builds as before.
  const alt2Cols = Object.keys(r).filter((k) => k.startsWith('alt2_') && r[k]);
  if (alt2Cols.length && !r.alt2_jersey) throw new Error(`${slot}: ${alt2Cols.join(', ')} without alt2_jersey`);
  if (r.alt2_jersey && !r.alt_jersey) throw new Error(`${slot}: alt2_jersey needs an Alt #1 jersey (alt_jersey)`);
  if (r.alt2_jersey) { const ab = col(r.alt2_jersey); s.jerseys.push(extras({ ...jersey('alt2', ab, col(r.alt2_num_fill, contrast(ab, WHITE, S)), col(r.alt2_num_outline, null), col(r.alt2_sleeve_1, contrast(ab, S, X)), col(r.alt2_sleeve_2, null), col(r.alt2_collar, null)), shade: r.alt2_shade ? pick(r.alt2_shade, ['light', 'dark'], 'dark', 'alt2_shade') : lum(ab) > 0.6 ? 'light' : 'dark', officials: ['Alt #2'] }, 'alt2')); }
  s.extra = s.helmets.some((x) => x.alt) || r.alt_jersey ? ['Alt #1'] : [];
  if (r.alt2_jersey) s.extra.push('Alt #2');
  s.alt2Helmet = pick(r.alt2_helmet_from, ['main', 'alt'], 'main', 'alt2_helmet_from');
  if (s.alt2Helmet === 'alt' && !s.helmets.some((x) => x.alt)) throw new Error(`${slot}: alt2_helmet_from = alt but there is no alternate helmet`);
  // an alternate helmet without an alternate jersey: the Alt #1 row wears the home jersey (every official needs all six parts)
  if (s.extra.length && !r.alt_jersey) s.jerseys[0].officials.push(...s.extra);
  // throwback era helmets (see TB_CSV): each one adds the officials "<era> Home" and "<era> Away"
  s.tbHome = []; s.tbAway = [];
  for (const t of THROWBACKS.get(slot) ?? []) {
    const era = String(t.era || '').trim();
    if (!/^[A-Za-z0-9' .-]{2,12}$/.test(era)) throw new Error(`${slot}: throwback era ${JSON.stringify(t.era)}: 2-12 letters, digits, spaces, dots, dashes`);
    const home = `${era} Home`, away = `${era} Away`;
    if (s.tbHome.includes(home)) throw new Error(`${slot}: two throwbacks named ${era}`);
    // a decal file is relative to the throwbacks CSV (tokens such as ${ROSTER} expanded); text: marks stay as they are
    const tl = DIV.expand ? DIV.expand(t.helmet_logo || '') : (t.helmet_logo || ''), art = tl && !['current', 'none'].includes(tl) && !tl.startsWith('text:');
    const shell = col(t.helmet, H), cur = !tl || tl === 'current', logo = cur ? s.helmet.logo : tl === 'none' ? '' : art && !path.isAbsolute(tl) ? path.resolve(path.dirname(TB_CSV), tl) : tl;
    if (art && !fs.existsSync(logo)) throw new Error(`${slot}: throwback ${era} decal ${logo} is missing`);
    const stripe = pick(t.helmet_stripe, Object.keys(HELMET_STRIPES), 'none', `${slot} throwback ${era} helmet_stripe`), stripe1 = col(t.helmet_stripe_1, contrast(shell, S, P));
    s.helmets.push({ ...s.helmet, shell, logo, decal: cur ? s.helmet.decal : null, facing: cur ? s.helmet.facing : pick(t.helmet_logo_facing, ['none', 'left', 'right'], 'none', 'helmet_logo_facing'),
      scale: +(t.helmet_logo_scale || (cur ? s.helmet.scale : 1)), stripe, stripe1,
      stripe2: col(t.helmet_stripe_2, ['triple', 'outlined', 'wide'].includes(stripe) ? contrast(stripe1, X, P, S) : null), stripeEdge: stripeEdge(t.helmet_stripe_outline, `${slot} throwback ${era}`),
      facemask: col(t.facemask, s.helmet.facemask), logoColor: col(t.helmet_logo_color, cur ? s.helmet.logoColor : null), logoOutline: col(t.helmet_logo_outline, cur ? s.helmet.logoOutline : null),
      logoTint: cur ? s.helmet.logoTint : null, logoTintDark: cur ? s.helmet.logoTintDark : null,
      finish: t.helmet_finish ? pick(t.helmet_finish, ['gloss', 'metallic', 'chrome', 'matte'], 'gloss', 'helmet_finish') : null,
      dx: +(t.helmet_logo_dx || 0), dy: +(t.helmet_logo_dy || 0), tbArt: art && !t.helmet_logo_outline,
      name: t.helmet_name || `${era} ${TITLE[colourName(shell)]}`.slice(0, 24), token: t.helmet_token || '', tb: true, officials: [home, away], era });
    s.tbHome.push(home); s.tbAway.push(away);
  }
  // throwback_home_jersey (2026-12-09, update 2): the jersey the "<era> Home" officials wear: home (default, as before),
  // alt (the Alt #1 jersey) or alt2 (the Alt #2 jersey). For a team whose home is black by the owner's rule the school
  // colour is an alternate, and an era helmet over a black jersey would be wrong. Their pants and gloves stay the Home
  // official's. A set without the column builds as before.
  s.tbHomeJersey = pick(r.throwback_home_jersey, ['home', 'alt', 'alt2'], 'home', `${slot} throwback_home_jersey`);
  const tbHomeJersey = s.tbHomeJersey === 'home' ? s.jerseys[0] : s.jerseys.find((j) => j.id === s.tbHomeJersey);
  if (!tbHomeJersey) throw new Error(`${slot}: throwback_home_jersey = ${s.tbHomeJersey} but the set has no ${s.tbHomeJersey === 'alt' ? 'Alt #1' : 'Alt #2'} jersey`);
  tbHomeJersey.officials.push(...s.tbHome); s.jerseys[1].officials.push(...s.tbAway);
  // home_jersey_light = yes (2026-12-09): the real home jersey is a light school colour (gold, Columbia blue). It is built in the Home slot as it is; its part keeps shade="dark", the slot's shade.
  s.homeLight = /^(yes|true|1)$/i.test(r.home_jersey_light || '');
  if (lum(homeBody) > 0.6 && !s.homeLight) throw new Error(`${slot}: home jersey ${r.home_jersey || r.primary} is light; the home jersey must be the dark one (home_jersey_light = yes allows a light school-colour home)`);
  const pants = (id, base, st1, st2, belt) => ({ id, base, stripe1: st1 ?? contrast(base, P, S), stripe2: st2 ?? contrast(st1 ?? contrast(base, P, S), S, X, base), belt: belt ?? (lum(base) > 0.7 ? P : contrast(base, BLACK, P)) });
  s.pants = [pants('home', col(r.pants_home, WHITE), col(r.pants_home_stripe_1, null), col(r.pants_home_stripe_2, null), col(r.belt, null)),
    pants('away', col(r.pants_away, col(r.pants_home, WHITE)), col(r.pants_away_stripe_1, null), col(r.pants_away_stripe_2, null), col(r.belt, null))];
  // an extra pants option on no official row (a custom set's spare colour)
  if (r.extra_pants) s.pantsExtra = pants('extra', col(r.extra_pants), col(r.extra_pants_stripe_1, null), col(r.extra_pants_stripe_2, null), col(r.belt, null));
  // Alternate pants (2026-12-09), per alternate official: alt_pants (Alt #1) / alt2_pants (Alt #2) = home (default, as
  // before: the home pair), away (the away pair), extra (the spare pair, extra_pants) or own (a pair of its own:
  // <alt|alt2>_pants_color, _pants_stripe_1, _pants_stripe_2, _pants_name; stripes in the team's pants_stripe style).
  s.altPants = {};
  for (const [o, k] of [['Alt #1', 'alt'], ['Alt #2', 'alt2']]) {
    const v = r[`${k}_pants`], own = ['color', 'stripe_1', 'stripe_2', 'name'].filter((x) => r[`${k}_pants_${x}`]);
    if (!v && !own.length) continue;
    if (!s.extra.includes(o)) throw new Error(`${slot}: ${k}_pants without an ${o} official`);
    const choice = pick(v, ['home', 'away', 'extra', 'own'], 'home', `${k}_pants`);
    if (choice !== 'own' && own.length) throw new Error(`${slot}: ${own.map((x) => `${k}_pants_${x}`).join(', ')} need ${k}_pants = own`);
    if (choice === 'own' && !r[`${k}_pants_color`]) throw new Error(`${slot}: ${k}_pants = own needs ${k}_pants_color`);
    if (choice === 'extra' && !s.pantsExtra) throw new Error(`${slot}: ${k}_pants = extra needs extra_pants`);
    s.altPants[o] = { choice };
    if (choice === 'own') { s.altPants[o].pants = { ...pants(k, col(r[`${k}_pants_color`]), col(r[`${k}_pants_stripe_1`], null), col(r[`${k}_pants_stripe_2`], null), col(r.belt, null)), official: o }; s.pantsNames[k] = r[`${k}_pants_name`] || ''; }
  }
  return s;
}

// ---------- names ----------
function colourName(c) {
  const [r, g, b] = c.map((v) => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn, s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0; if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60;
  if (s < 0.15 || l < 0.08) return l > 0.85 ? 'WHITE' : l > 0.6 ? 'SILVR' : l > 0.22 ? 'GREYX' : 'BLACK';
  if (h < 15 || h >= 335) return l < 0.3 ? 'MAROO' : 'REDXX';
  if (h < 40) return l < 0.3 ? 'BROWN' : 'ORANG';
  if (h < 65) return l > 0.55 && s > 0.8 ? 'YELLO' : 'GOLDX';
  if (h < 160) return 'GREEN'; if (h < 195) return 'TEALX'; if (h < 250) return l < 0.25 ? 'NAVYX' : 'BLUEX';
  return 'PURPL';
}
const TOKEN4 = { WHITE: 'WHIT', SILVR: 'SILV', GREYX: 'GREY', BLACK: 'BLCK', MAROO: 'MARN', REDXX: 'REDX', BROWN: 'BRWN', ORANG: 'ORNG', YELLO: 'YELL', GOLDX: 'GOLD', GREEN: 'GREN', TEALX: 'TEAL', NAVYX: 'NAVY', BLUEX: 'BLUE', PURPL: 'PURP' };
const TITLE = { WHITE: 'White', SILVR: 'Silver', GREYX: 'Grey', BLACK: 'Black', MAROO: 'Maroon', REDXX: 'Red', BROWN: 'Brown', ORANG: 'Orange', YELLO: 'Yellow', GOLDX: 'Gold', GREEN: 'Green', TEALX: 'Teal', NAVYX: 'Navy', BLUEX: 'Blue', PURPL: 'Purple' };
// donor name -> same-length team name (the scene embeds texture paths, so lengths must not change)
function partName(slot, part, donor, colour, taken, token = '') {
  const len = donor.split('_')[3].length; let tok = token ? token.toUpperCase().slice(0, len).padEnd(len, 'X') : len === 4 ? TOKEN4[colourName(colour)] : colourName(colour).slice(0, len).padEnd(len, 'X');
  let name = `${slot}_${part}_${YEAR}_${tok}`; for (let k = 1; taken.has(name); k++) { tok = tok.slice(0, len - 1) + k; name = `${slot}_${part}_${YEAR}_${tok}`; }
  if (name.length !== donor.length) throw new Error(`${name}: length ${name.length}, donor ${donor} is ${donor.length}`);
  taken.add(name); return name;
}

// ---------- art ----------
const memo = new Map(), once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
const tplImg = (f) => once(`t:${f}`, () => readPng(path.join(T, f)));
const font = (style) => once(`font:${style}`, () => ({ img: tplImg(`numbers/${style}-name.png`), kerning: fs.readFileSync(path.join(T, 'numbers', `${style}-name-kerning.bin`)) }));
function brandArt(brand) {
  if (brand === 'other') return null;
  const f = path.join(T, 'brands', `${brand}.png`); if (fs.existsSync(f)) return tplImg(`brands/${brand}.png`);
  console.warn(`  brand ${brand}: no art in template/brands, a neutral placeholder is drawn (FLAG)`);
  const p = blank(60, 30); for (let y = 0; y < 30; y++) for (let x = 0; x < 60; x++) { const dx = Math.max(0, Math.abs(x - 29.5) - 15), dy = Math.max(0, Math.abs(y - 14.5) - 0); if (Math.hypot(dx, dy) < 14) p.rgba.set([255, 255, 255, 255], (y * 60 + x) * 4); }
  return p;
}
function logoArt(spec, s, style) {
  if (!spec) return null;
  if (spec.startsWith('text:')) {
    // a lettermark in the stock block font: its own colour, outlined when asked or when it would not read on the shell
    const H = s.helmet, fill = H.logoColor ?? [s.P, s.S, WHITE, BLACK].find((c) => c && dist(c, H.shell) > 120), out = H.logoOutline ?? (dist(fill, H.shell) < 120 ? readable(H.shell, [WHITE, BLACK]) : null);
    return twoTone(textArt(font(style), spec.slice(5)), fill, out && dist(out, fill) > 40 ? out : null, 7);
  }
  const f = path.isAbsolute(spec) ? spec : path.resolve(path.dirname(csvPath), spec), art = once(`logo:${f}`, () => readPng(f));
  // a one-colour rendering (research: the helmet mark is one colour), e.g. Gettysburg's navy Bullets
  if (s.helmet.logoTint) {
    const t = clone(art), dk = s.helmet.logoTintDark;
    for (let o = 0; o < t.rgba.length; o += 4) { const L = lum([t.rgba[o], t.rgba[o + 1], t.rgba[o + 2]]), k = dk ? Math.max(0, Math.min(1, (L - 0.3) / 0.25)) : 1; for (let j = 0; j < 3; j++) t.rgba[o + j] = (dk ? dk[j] : 0) * (1 - k) + s.helmet.logoTint[j] * k; }
    return t;
  }
  return art;
}
function chestArt(s, j) {
  const text = j.chest ?? s.chest; if (!text) return null;
  if (text.startsWith('logo:')) { const f = text.slice(5); return readPng(path.isAbsolute(f) ? f : path.resolve(path.dirname(csvPath), f)); }
  const fill = j.chestColor ?? j.numbers.fill, out = j.chestColor ? j.chestOutline : j.chestOutline ?? j.numbers.outline;
  return twoTone(textArt(font(s.numberStyle), text), fill, out, out ? 9 : 0);
}

// ---------- parts ----------
// Where a pixel sits across the stock centre stripe (template/helmet-stripe-source.png, Georgia 2007's arch, one per half
// shell). e: signed distance from the arch's shell-side edge, negative inside the arch, positive on the shell beyond it.
// out: distance past the seam, for pixels outside the arch's outer edge (0 elsewhere). The seam is the arch's outer
// edge; where an arch runs into the texture's side or into the other arch at the middle, that border is the seam.
function stripeSeam(w, h) {
  return once('helmet-stripe-seam', () => {
    const src = tplImg('helmet-stripe-source.png'), n = w * h, arch = new Uint8Array(n), free = new Uint8Array(n);
    for (let i = 0; i < n; i++) { arch[i] = src.rgba[i * 4] > 128 ? 1 : 0; free[i] = 1 - arch[i]; }
    // the shell side of both arches is the region that holds the side logos; the rest of the open texture is past the seam
    const { label } = components(free, w, h), at = (x, y) => label[Math.round(y) * w + Math.round(x)];
    const inner = new Set(TPL.helmet.logos.map(([x0, y0, x1, y1]) => at((x0 + x1) / 2, (y0 + y1) / 2)));
    const shellSide = new Uint8Array(n), past = new Uint8Array(n); let nPast = 0;
    for (let i = 0; i < n; i++) if (free[i]) { if (inner.has(label[i])) shellSide[i] = 1; else { past[i] = 1; nPast++; } }
    // near its feet an arch leaves the texture's side (or the other arch): the pocket between them is past the seam too.
    // In each half, open pixels outside the arch's own span of the row, on the side away from the half's middle.
    for (let y = 0; y < h; y++) for (const x0 of [0, w / 2]) {
      const mid = x0 + w / 4; let a = -1, b = -1; for (let x = x0; x < x0 + w / 2; x++) if (arch[y * w + x]) { if (a < 0) a = x; b = x; }
      if (a < 0) continue;
      if (a < mid) for (let x = x0; x < a; x++) { const i = y * w + x; if (shellSide[i]) { shellSide[i] = 0; past[i] = 1; } }
      if (b >= mid) for (let x = b + 1; x < x0 + w / 2; x++) { const i = y * w + x; if (shellSide[i]) { shellSide[i] = 0; past[i] = 1; } }
    }
    if (inner.has(-1) || !nPast || inner.has(at(w / 2, 2))) throw new Error('helmet stripe: the stock arches do not separate the shell from the seam side (template/helmet-stripe-source.png)');
    const dShell = edt(shellSide, w, h), dArch = edt(arch, w, h), e = new Float32Array(n), out = new Float32Array(n);
    for (let i = 0; i < n; i++) { if (arch[i]) e[i] = 0.5 - dShell[i]; else if (shellSide[i]) e[i] = dArch[i] - 0.5; else { e[i] = -1e6; out[i] = dArch[i]; } }
    return { e, out };
  });
}
async function buildHelmet(s, name) {
  const big = loadStock(DONORS.helmet); await C.renameBigfile(big, [{ from: DONORS.helmet, to: name }]);
  const col = await texture(big, '_HELMETBAKED_COL'), img = col.img, { width: w, height: h } = img, n = w * h, H = s.helmet;
  const shell = coverage(tplImg('helmet-shell.png'), 0), bumper = coverage(tplImg('helmet-bumper.png'), 0), erased = coverage(tplImg('helmet-erased-stickers.png'), 0), S = shadeMap(tplImg('helmet-shade.png')), U = tplImg('helmet-stripe-u.png');
  const bumperColour = H.bumper ?? TPL.helmet.bumperKey;
  const cv = canvas(w, h, H.shell), stick = new Float32Array(n);
  // stripes along the stock arch: [u0, u1, colour 1|2] half-widths from the centreline
  for (const [u0, u1, k] of HELMET_STRIPES[H.stripe]) {
    const c = k === 1 ? H.stripe1 : H.stripe2, cov = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = U.rgba[i * 4]; if (v === 255) continue; const u = v / TPL.helmet.stripe.uScale; cov[i] = Math.max(0, Math.min(1, u1 - u + 0.5)) - Math.max(0, Math.min(1, u0 - u + 0.5)); if (cov[i] > stick[i]) stick[i] = cov[i]; }
    layer(cv, cov, c, shell);
  }
  // outlined centre stripes: colour 1 from the seam to the shell-side edge, colour 2 on that edge only (HELMET_STRIPE_EDGED)
  const edged = HELMET_STRIPE_EDGED[H.stripe];
  if (edged) {
    const { e, out } = stripeSeam(w, h), k1 = -edged.inset, k2 = k1 + (H.stripeEdge ?? edged.edge), c1 = new Float32Array(n), c2 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (U.rgba[i * 4] === 255) continue; // off the shell, or past the flat-cut feet
      const a = out[i] > 0 ? Math.max(0, Math.min(1, 3.5 - out[i])) : Math.max(0, Math.min(1, k1 - e[i] + 0.5)); // beyond the seam: 3 px of bleed
      c1[i] = a; c2[i] = out[i] > 0 ? 0 : Math.max(0, Math.min(1, k2 - e[i] + 0.5)) - a;
      const m = Math.max(c1[i], c2[i]); if (m > stick[i]) stick[i] = m;
    }
    layer(cv, c1, H.stripe1, shell); if (H.stripe2) layer(cv, c2, H.stripe2, shell);
  }
  // wings (Michigan / Delaware / Princeton style): template/helmet-wings.png (tools/uniforms/make-wings-mask.py), stripe colour 1
  if (H.stripe === 'wings') { const cov = coverage(tplImg('helmet-wings.png')); for (let i = 0; i < n; i++) if (cov[i] > stick[i]) stick[i] = cov[i]; layer(cv, cov, H.stripe1, shell); }
  // ram horns (Rams teams, Eric 2026-12-06): template/helmet-horns.png (tools/uniforms/make-horns-mask.py, shape from
  // TheFloridaManCustoms' Rhode Island helmet), horn colour = stripe colour 1, outline = stripe colour 2 when given
  // horns-notched (Cornell (IA), Eric 2026-12-08): the same horn with a notched outer edge, template/helmet-horns-notched.png
  // (tools/uniforms/make-horns-notched-mask.py)
  if (H.stripe === 'horns' || H.stripe === 'horns-notched') {
    const cov = coverage(tplImg(H.stripe === 'horns' ? 'helmet-horns.png' : 'helmet-horns-notched.png'));
    if (H.stripe2) { const r = 6, ring = new Float32Array(n); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 0; for (let dy = -r; dy <= r && m < 1; dy++) for (let dx = -r; dx <= r; dx++) { if (dx * dx + dy * dy > r * r) continue; const yy = y + dy, xx = x + dx; if (yy < 0 || yy >= h || xx < 0 || xx >= w) continue; const v = cov[yy * w + xx]; if (v > m) m = v; } ring[y * w + x] = m; }
      for (let i = 0; i < n; i++) if (ring[i] > stick[i]) stick[i] = ring[i]; layer(cv, ring, H.stripe2, shell); }
    for (let i = 0; i < n; i++) if (cov[i] > stick[i]) stick[i] = cov[i]; layer(cv, cov, H.stripe1, shell);
  }
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (shell[i] > 0.5) { const c = shadeColour([cv[i * 3], cv[i * 3 + 1], cv[i * 3 + 2]], S[i]); img.rgba[o] = c[0]; img.rgba[o + 1] = c[1]; img.rgba[o + 2] = c[2]; img.rgba[o + 3] = stick[i] > 0.5 ? 0 : 255; }
    else if (bumper[i] > 0.5) { const c = shadeColour(bumperColour, S[i]); img.rgba[o] = c[0]; img.rgba[o + 1] = c[1]; img.rgba[o + 2] = c[2]; }
    if (erased[i] > 0.5) img.rgba[o + 3] = 255;
  }
  // side logos in the stock oval boxes (enlarged), the right half mirrored when the art faces one way
  // a side decal, mirrored about the front of the shell (midway between the stock side logos)
  if (H.decal) { const cov = helmetDecal(img, readPng(H.decal.file), { ...H.decal, axis: (TPL.helmet.logos[0][0] + TPL.helmet.logos[0][2] + TPL.helmet.logos[1][0] + TPL.helmet.logos[1][2]) / 4 }); for (let i = 0; i < n; i++) if (cov[i] > 0.5) img.rgba[i * 4 + 3] = 0; }
  let art = logoArt(H.logo, s, s.numberStyle);
  if (art) {
    // a logo that would wash into the shell (most of its ink near the shell colour) gets a contrasting outline
    let near = 0, ink = 0; for (let o = 0; o < art.rgba.length; o += 4) { if (art.rgba[o + 3] < 128) continue; ink++; if (dist([art.rgba[o], art.rgba[o + 1], art.rgba[o + 2]], H.shell) < 70) near++; }
    const washes = !H.tbArt && !H.logo.startsWith('text:') && ink && near / ink > 0.3, ol = H.logoOutline && !H.logo.startsWith('text:') ? H.logoOutline : washes ? readable(H.shell, [WHITE, BLACK]) : null;
    if (washes) s.fixes.push(`helmet logo ${Math.round((100 * near) / ink)}% shell-coloured: outlined ${ol.join(',')}`);
    if (ol) art = outlined(art, ol, Math.max(4, Math.round(Math.max(art.width, art.height) / 45)));
    TPL.helmet.logos.forEach(([x0, y0, x1, y1], k) => {
      if ((H.side === 'left' && k === 0) || (H.side === 'right' && k === 1)) return; // helmet_logo_side: the other side stays bare
      const flip = (H.facing === 'right' && k === 1) || (H.facing === 'left' && k === 0), short = H.logo.startsWith('text:') && H.logo.length <= 8, sc = (short ? 1.75 : 1.45) * H.scale; // 1-3 letter marks fill more of the side
      // dx: toward the front of the shell (the texture's centre line), dy: down, both as fractions of the logo box
      const toFront = (x0 + x1) / 2 < (TPL.helmet.logos[0][0] + TPL.helmet.logos[1][2]) / 2 ? 1 : -1, ox = (H.dx || 0) * (x1 - x0) * toFront, oy = (H.dy || 0) * (y1 - y0);
      const cov = placeArt(img, flip ? mirrored(art) : art, { cx: (x0 + x1) / 2 + ox, cy: (y0 + y1) / 2 - 6 + oy, maxW: (x1 - x0) * sc, maxH: (y1 - y0) * sc * 1.25 }, null, { rgbOnly: true });
      for (let i = 0; i < n; i++) if (cov[i] > 0.5) img.rgba[i * 4 + 3] = 0; // a sticker, as on stock helmets
    });
  }
  col.e.data = C.encodeTexture(col.t, img.rgba).bytes; col.e.dirty = true;
  // the high-resolution bumper: strip in the shell colour, ND's lettering gone, optional front / back lettering
  const rd = await texture(big, '_HELMETRIDDELLBAKED_COL'), R = TPL.helmet.riddell, rStrip = coverage(tplImg('helmet-riddell-strip.png'), 0), rS = shadeMap(tplImg('helmet-riddell-shade.png'));
  for (let i = 0; i < rStrip.length; i++) { const c = shadeColour(rStrip[i] > 0.5 ? H.shell : bumperColour, rS[i]); rd.img.rgba[i * 4] = c[0]; rd.img.rgba[i * 4 + 1] = c[1]; rd.img.rgba[i * 4 + 2] = c[2]; rd.img.rgba[i * 4 + 3] = 255; }
  const ink = H.bumperText ?? ([s.P, s.S, s.X].find((x) => x && dist(x, bumperColour) > 120) ?? BLACK);
  if (H.bumperFront) placeArt(rd.img, textArt(font(s.numberStyle), H.bumperFront), R.front, ink);
  if (H.bumperBack) placeArt(rd.img, textArt(font(s.numberStyle), H.bumperBack), R.back, ink);
  rd.e.data = C.encodeTexture(rd.t, rd.img.rgba).bytes; rd.e.dirty = true;
  // scene: gloss shell instead of ND's metallic gold, facemask colour
  const sc = big.entries.find((e) => e.name.toUpperCase() === name), d = Buffer.from(await C.loadEntry(sc));
  for (const m of ['helmetRightShell_mat', 'helmetLeftShell_mat']) setParams(d, m, finishParams(s.finish, H.shell));
  setParams(d, 'facemask_mat', { baseColor: H.facemask.map((v) => v / 255) });
  // Chinstrap is a tint (modColor, three floats) on the strap materials. Set only when the CSV asks; the ND donor has both mats.
  if (H.chinstrap) { const c = H.chinstrap.map((v) => v / 255); for (const m of ['chinStraps_mat', 'chinGuard_mat']) setParams(d, m, { modColor: c }); }
  sc.data = new Uint8Array(d.buffer, d.byteOffset, d.length); sc.dirty = true;
  return { bytes: await C.buildBigfile(big), preview: img, bumper: rd.img };
}
// Shell material values for a finish: the stock exemplar's vectors (template.json finishes). Metallic and chrome take the
// shell's own colour as metalSpecColor (as stock vegas gold does: its metalSpecColor is the gold itself) and a light tint
// of it as specColor; grey / silver shells use the stock Ohio State silver set. The HELMETBAKED_COL alpha already marks
// stickers (stripes, logos) 0 and shell 255, which is the metal mask stock metallic helmets use.
function finishParams(finish, shell) {
  const [r, g, b] = shell.map((v) => v / 255), sat = Math.max(r, g, b) - Math.min(r, g, b);
  if (finish === 'metallic' && sat < 0.12) return TPL.finishes.silver.params;
  const p = structuredClone(TPL.finishes[finish].params);
  if (finish === 'metallic' || finish === 'chrome') {
    const c = [r, g, b].map((v) => Math.max(0.08, v)); p.metalSpecColor = c.slice(0, p.metalSpecColor.length);
    p.specColor = c.map((v) => 0.75 + 0.25 * v).slice(0, p.specColor.length);
  }
  return p;
}
// Float parameters of a scene material, set in place (4-byte type tag, u32 count, u32 name length, name, 0, BE floats).
function setParams(buf, mat, params) {
  const at = buf.indexOf(Buffer.from(`${mat}\0`)); if (at < 0) throw new Error(`scene has no ${mat}`);
  const next = buf.indexOf('MATL', at), end = next < 0 ? buf.length : next;
  for (const [nm, values] of Object.entries(params)) {
    const p = buf.indexOf(Buffer.from(`${nm}\0`), at); if (p < 0 || p > end || buf.readUInt32BE(p - 4) !== nm.length) throw new Error(`${mat} has no ${nm}`);
    values.forEach((x, k) => buf.writeFloatBE(x, p + nm.length + 1 + 4 * k));
  }
}

async function buildJersey(s, j, name) {
  const donor = s.shoulderNumbers ? DONORS.jerseyShoulderNumbers : DONORS.jersey;
  const big = loadStock(donor); await C.renameBigfile(big, [{ from: donor, to: name }]);
  await placeNumbers(big, name, s);
  const col = await texture(big, '_JERSEYBAKED_COL'), img = col.img, { width: w, height: h } = img, n = w * h;
  const S = shadeMap(tplImg('jersey-shade.png')), holes = coverage(tplImg('jersey-holes.png'), 0), cv = canvas(w, h, j.body);
  if (j.collar) layer(cv, coverage(tplImg('jersey-collar.png')), j.collar);
  const sleeve = j.sleeve ?? s.sleeve;
  if (sleeve !== 'none') {
    layer(cv, coverage(tplImg(`jersey-sleeve-${sleeve}-a.png`)), j.trim);
    layer(cv, coverage(tplImg(`jersey-sleeve-${sleeve}-b.png`)), sleeve === 'single' ? j.trim : j.trim2);
  }
  if (j.sleeveCollar) layer(cv, coverage(tplImg('jersey-sleeve-collar.png')), j.sleeveCollar);
  for (let i = 0; i < n; i++) { if (holes[i] > 0.5) continue; const c = shadeColour([cv[i * 3], cv[i * 3 + 1], cv[i * 3 + 2]], S[i]); img.rgba[i * 4] = c[0]; img.rgba[i * 4 + 1] = c[1]; img.rgba[i * 4 + 2] = c[2]; }
  if (j.chestBands) chestBands(img, j.chestBands, TPL.jersey.centreX);
  const chest = chestArt(s, j); if (chest) placeArt(img, chest, TPL.jersey.chest, null, { rgbOnly: true });
  // the brand mark and the conference patch share one contrast colour (as the FCS generator tinted mono patches with the
  // jersey's UA-logo colour): the trim or number colour where it reads on the body, else white / black
  const markColour = [j.trim, j.numbers.fill].find((x) => dist(x, j.body) > 120) ?? readable(j.body, [WHITE, BLACK]);
  const brand = brandArt(s.brand); if (brand) placeArt(img, brand, TPL.jersey.brand, markColour, { rgbOnly: true });
  if (s.confPatch) { const f = path.isAbsolute(s.confPatch) ? s.confPatch : path.resolve(path.dirname(csvPath), s.confPatch); placeAbove(img, once(`patch:${f}:${s.confPatchMode}`, () => patchArt(readPng(f), s.confPatchMode)), TPL.jersey.patch, markColour, { rgbOnly: true }); }
  col.e.data = C.encodeTexture(col.t, img.rgba).bytes; col.e.dirty = true;
  // numbers and name in the chosen stock style (sheets are the same size and format in every jersey)
  const def = TPL.numbers[s.numberStyle], nums = await texture(big, '_NUMS_DECAL'), names = await texture(big, '_NAME_DECAL');
  const outline = j.numbers.outline, sheet = numberSheet(tplImg(`numbers/${s.numberStyle}-nums.png`), { fill: j.numbers.fill, outline: outline ?? (def.hasOutline ? j.numbers.fill : null), ring: !def.hasOutline && outline ? 6 : 0 });
  nums.e.data = C.encodeTexture(nums.t, sheet.rgba).bytes; nums.e.dirty = true;
  const nf = clone(font(s.numberStyle).img); for (let o = 0; o < nf.rgba.length; o += 4) nf.rgba.set(j.numbers.fill, o);
  names.e.data = C.encodeTexture(names.t, nf.rgba).bytes; names.e.dirty = true;
  const k = entry(big, '_NAME'); k.data = new Uint8Array(font(s.numberStyle).kerning); k.dirty = true;
  return { bytes: await C.buildBigfile(big), preview: img, numbers: sheet };
}

// Where the scene puts the numbers (2026-12-06). Each body type (Base, Heavy, Muscular, Thin) has number materials:
// <B>_Torso_Num_Chest, <B>_Torso_Num_ShoulderR/L (the top of the shoulder pads, on the torso mesh) and <B>_SleeveR/L_Mark
// (the sleeve caps, the side of the pads). A material shows numbers when its overlayColorMap1 is the scene's
// ShoulderSleeveNumber texture and nothing when it is invisibleTex; stripeOverlayOffsetScale is x, y offset and x, y
// scale of the digits (y: negative = lower). The shoulder-number donor (D1AASE 2007) has its numbers on the sleeve caps:
//  - shoulder_numbers yes / top: the two texture indices are swapped, so the numbers sit on the top of the pads, at the
//    plain 0,0,1,1 placement of the stock jerseys that wear them there (Utah 2007, D1AAWX 2007, Old Dominion 2013);
//  - shoulder_numbers sleeve: the donor as it is.
// Chest numbers: the generic donor's height is y -0.03, which the chest wordmark box was tuned against in game. D1AASE's
// own is +0.042 (0.072 higher, almost touching the wordmark), so a jersey built on it gets -0.03 too. chest_numbers_y
// sets another height on either donor (stock jerseys with a chest wordmark run from -0.03 to -0.2).
const BODIES = ['Base', 'Heavy', 'Muscular', 'Thin'], CHEST_NUMBERS_Y = -0.03;
function paramAt(buf, mat, nm, tag) {
  const key = Buffer.from(`${mat}\0`); let at = buf.indexOf(key); while (at >= 0 && !(buf.toString('latin1', at - 12, at - 8) === 'MATL' && buf.readUInt32BE(at - 4) === mat.length)) at = buf.indexOf(key, at + 1);
  if (at < 0) throw new Error(`scene has no material ${mat}`);
  const next = buf.indexOf('MATL', at), end = next < 0 ? buf.length : next, p = buf.indexOf(Buffer.from(`${nm}\0`), at);
  if (p < 0 || p > end || buf.readUInt32BE(p - 4) !== nm.length || buf.toString('latin1', p - 12, p - 8).replace(/\0/g, '') !== tag) throw new Error(`${mat} has no ${tag} ${nm}`);
  return p + nm.length + 1;
}
async function placeNumbers(big, name, s) {
  const sc = big.entries.find((e) => e.name.toUpperCase() === name), d = Buffer.from(await C.loadEntry(sc)), was = Buffer.from(d);
  for (const b of BODIES) {
    const y = s.chestNumbersY ?? (s.shoulderNumbers ? CHEST_NUMBERS_Y : null); if (y !== null) d.writeFloatBE(y, paramAt(d, `${b}_Torso_Num_Chest`, 'stripeOverlayOffsetScale', 'v4') + 4);
    if (s.shoulderNumbers !== 'top') continue;
    for (const side of ['R', 'L']) {
      const top = paramAt(d, `${b}_Torso_Num_Shoulder${side}`, 'overlayColorMap1', 'tex'), sleeve = paramAt(d, `${b}_Sleeve${side}_Mark`, 'overlayColorMap1', 'tex');
      const hidden = d.readUInt32BE(top), shown = d.readUInt32BE(sleeve); if (hidden === shown) throw new Error(`${name}: ${b} shoulder and sleeve number materials use the same texture`);
      d.writeUInt32BE(shown, top); d.writeUInt32BE(hidden, sleeve);
      [0, 0, 1, 1].forEach((x, k) => d.writeFloatBE(x, paramAt(d, `${b}_Torso_Num_Shoulder${side}`, 'stripeOverlayOffsetScale', 'v4') + 4 * k));
    }
  }
  if (d.equals(was)) return;
  sc.data = new Uint8Array(d.buffer, d.byteOffset, d.length); sc.dirty = true;
}

// White edge on the rear pair of pants lines only. The lines mask has four bands; the two farther from centre are the rear edges.
function rearLineCoverage() {
  return once('pants-rear-lines', () => {
    const src = tplImg('pants-lines.png'), { width: w, height: h, rgba } = src, cols = [];
    for (let x = 0; x < w; x++) { let n = 0; for (let y = 0; y < h; y++) if (rgba[(y * w + x) * 4] > 128) n++; if (n > 30) cols.push(x); }
    const bands = [];
    for (const x of cols) { const last = bands[bands.length - 1]; if (last && x <= last[1] + 2) last[1] = x; else bands.push([x, x]); }
    const outer = bands.map(([a, b]) => [a, b, Math.abs((a + b) / 2 - w / 2)]).sort((p, q) => q[2] - p[2]).slice(0, 2);
    if (outer.length < 2) throw new Error(`pants rear-outlined: found ${bands.length} line bands`);
    const keep = new Uint8Array(w); for (const [a, b] of outer) for (let x = a; x <= b; x++) keep[x] = 1;
    const cut = clone(src); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!keep[x]) cut.rgba[(y * w + x) * 4] = 0;
    console.log(`  pants rear outline bands ${outer.map(([a, b]) => `${a}..${b}`).join(', ')}`);
    return coverage(cut);
  });
}

async function buildPants(s, p, name, logo) {
  const big = loadStock(DONORS.pants); await C.renameBigfile(big, [{ from: DONORS.pants, to: name }]);
  const col = await texture(big, '_PANTSBAKED_COL'), img = col.img, { width: w, height: h } = img, n = w * h;
  const S = shadeMap(tplImg('pants-shade.png')), cv = canvas(w, h, p.base), lines = coverage(tplImg('pants-lines.png')), gap = coverage(tplImg('pants-gap.png')), centre = coverage(tplImg('pants-centre.png'));
  const st = s.pantsStripe;
  if (st === 'double') layer(cv, lines, p.stripe1);
  if (st === 'single') { layer(cv, gap, p.stripe1); layer(cv, lines, p.stripe1); }
  if (st === 'outlined') { layer(cv, gap, p.stripe1); layer(cv, lines, p.stripe2); }
  if (st === 'rear-outlined') { layer(cv, gap, p.stripe1); layer(cv, rearLineCoverage(), p.stripe2); }
  if (st === 'triple') { layer(cv, lines, p.stripe1); layer(cv, centre, p.stripe2); }
  layer(cv, coverage(tplImg('pants-belt.png')), p.belt);
  for (let i = 0; i < n; i++) { const c = shadeColour([cv[i * 3], cv[i * 3 + 1], cv[i * 3 + 2]], S[i]); img.rgba[i * 4] = c[0]; img.rgba[i * 4 + 1] = c[1]; img.rgba[i * 4 + 2] = c[2]; img.rgba[i * 4 + 3] = 255; }
  const brand = brandArt(s.brand), brandAt = s.pantsBrandSide === 'right' ? TPL.pants.hip : TPL.pants.brand;
  if (brand) placeArt(img, brand, brandAt, [p.stripe1, s.P, s.S].find((x) => dist(x, p.base) > 120) ?? readable(p.base, [WHITE, BLACK]));
  if (logo) placeArt(img, logo, s.pantsBrandSide === 'right' ? TPL.pants.brand : TPL.pants.hip);
  col.e.data = C.encodeTexture(col.t, img.rgba).bytes; col.e.dirty = true;
  return { bytes: await C.buildBigfile(big), preview: img };
}

// Gloves: the stock Air Force 2013 pair (qkl_misc) recoloured, its swoosh replaced by the team's brand mark. Every team
// gets its own glove parts so no official falls through to another definition's gloves (2026-11-30: COLORA crashed on
// the FCS mod archive XML's SACSTX_GLOVES_* when ours declared none).
async function buildGloves(s, colour, name) {
  const big = loadStock(DONORS.gloves); await C.renameBigfile(big, [{ from: DONORS.gloves, to: name }]);
  const col = await texture(big, '_GLOVESBAKED_COL'), img = col.img, n = img.width * img.height;
  const glove = coverage(tplImg('gloves-glove.png'), 0), S = shadeMap(tplImg('gloves-shade.png'));
  for (let i = 0; i < n; i++) { if (glove[i] < 0.5) continue; const c = shadeColour(colour, S[i]); img.rgba[i * 4] = c[0]; img.rgba[i * 4 + 1] = c[1]; img.rgba[i * 4 + 2] = c[2]; }
  const brand = brandArt(s.brand), ink = [s.P, s.S, s.X, WHITE, BLACK].find((c) => c && dist(c, colour) > 120);
  if (brand) for (const [x0, y0, x1, y1] of TPL.gloves.brand) placeArt(img, brand, { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, maxW: (x1 - x0) * 0.95, maxH: (y1 - y0) * 0.5 }, ink, { rgbOnly: true });
  col.e.data = C.encodeTexture(col.t, img.rgba).bytes; col.e.dirty = true;
  return { bytes: await C.buildBigfile(big), preview: img };
}

// ---------- XML (the FCS generator's layout: Home/Away rows, generic socks and shoes) ----------
export function xml(parts) {
  // Alt #N rows, then the others (throwback eras) in the order the parts name them. The picker shows the officials in
  // this order; Alt #1 is already first in every set without an Alt #2, so those lists are unchanged.
  const altN = (o) => { const m = /^Alt #(\d+)$/.exec(o); return m ? +m[1] : Infinity; };
  const extra = [...new Set(parts.flatMap(([, , , o]) => o))].filter((o) => o !== 'Home' && o !== 'Away').map((o, i) => [o, i]).sort((a, b) => altN(a[0]) - altN(b[0]) || a[1] - b[1]).map(([o]) => o);
  const L = ['<?xml version="1.0" ?><root>', ...['jersey', 'helmet', 'pants', 'socks', 'shoes', 'gloves'].map((t) => `  <partType name="${t}"/>`), '', '  <officialType name="Home"/>', '  <officialType name="Away"/>', ...extra.map((o) => `  <officialType name="${o}"/>`), ''];
  const offs = (o) => o.map((x) => `    <official name="${x}"/>`);
  for (const [type, nm, scene, o, shade] of parts) {
    if (type === 'jersey') L.push(`  <part name="${nm}" shade="${shade}" type="jersey">`, `    <bigfile name="${scene}_big"/>`, `    <scene name="${scene}"/>`, `    <kerningTable name="${scene}_NAME"/>`,
      `    <fontColorTexture name="${scene}_NAME_DECAL"/>`, `    <numberColorTexture name="${scene}_NUMS_DECAL"/>`, '    <nameScaleAtMin value="1.0"/>', '    <nameMinWidth value="0.6"/>', '    <nameMaxWidth value="0.6"/>',
      '    <numberSpacingOne value="0.3"/>', `    <uvSet value="${JERSEY_XML.uvSet}"/>`, ...offs(o), `  <decalUV value="${JERSEY_XML.decalUV}"/></part>`);
    else L.push(`  <part name="${nm}" type="${type}">`, `    <bigfile name="${/^generic_/i.test(scene) ? scene.toLowerCase() : scene}_big"/>`, `    <scene name="${scene}"/>`, ...offs(o), '  </part>');
  }
  L.push('</root>', ''); return L.join('\n');
}
export const ACCESSORIES = [['socks', 'White', 'GENERIC_SOCKSX_WHITE', ['Home', 'Away']], ['socks', 'Black', 'GENERIC_SOCKSX_BLACK', []],
  ['shoes', 'White', 'generic_shoesx_whiwhi', ['Home', 'Away']], ['shoes', 'Black', 'generic_shoesx_blabla', []]];

// ---------- run ----------
const opaque = (img) => { const c = clone(img); for (let o = 3; o < c.rgba.length; o += 4) c.rgba[o] = 255; return c; };
async function buildTeam(s, manifest) {
  const dir = path.join(OUT, s.folder), pv = path.join(OUT, 'previews', s.slot), taken = new Set(), parts = [], previews = {};
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(pv, { recursive: true });
  // who wears which helmet: the alternate helmet is Alt #1's (and Alt #2's with alt2_helmet_from = alt); the main helmet
  // the rest's. Without an Alt #2 this is the rule as before.
  const altHelmet = s.helmets.some((x) => x.alt), alt2OnAlt = s.extra.includes('Alt #2') && s.alt2Helmet === 'alt';
  const altHelmetOffs = s.extra.filter((o) => o !== 'Alt #2' || alt2OnAlt), mainHelmetOffs = ['Home', 'Away', ...s.extra.filter((o) => !(altHelmet && altHelmetOffs.includes(o)))];
  const put = (file, bytes) => { fs.writeFileSync(path.join(dir, file), bytes); manifest.files[`${s.folder}/${file}`] = { sha1: sha1(bytes), bytes: bytes.length, team: s.slot }; };
  for (const H of s.helmets) {
    if (HELMETS_ONLY && !H.tb) continue;
    const hName = partName(s.slot, 'HELMET', DONORS.helmet, H.shell, taken, H.token), hel = await buildHelmet({ ...s, helmet: H, finish: H.finish || s.finish }, hName);
    const tag = H.tb ? `helmet-tb-${H.era.replace(/[^A-Za-z0-9]+/g, '')}` : H.alt ? 'helmet-alt' : 'helmet';
    put(`${hName}_big.ast`, hel.bytes); writePng(path.join(pv, `${tag}.png`), opaque(hel.preview)); if (!H.alt && !H.tb) { writePng(path.join(pv, 'helmet-bumper.png'), hel.bumper); previews.bumper = hel.bumper; }
    previews[tag] = hel.preview; parts.push(['helmet', H.name || TITLE[colourName(H.shell)], hName, H.tb ? H.officials : H.alt ? altHelmetOffs : mainHelmetOffs]); // an alternate jersey without an alternate helmet wears the home helmet
  }
  if (HELMETS_ONLY) { manifest.teams[s.slot] = { team: s.team, folder: s.folder, helmetsOnly: true, parts: parts.map(([t, n, sc, o]) => ({ type: t, name: n, scene: sc, officials: o, era: s.helmets.find((h) => h.tb && h.officials === o)?.era })) }; return previews; }
  for (const j of s.jerseys) {
    const nm = partName(s.slot, 'JERSEY', s.shoulderNumbers ? DONORS.jerseyShoulderNumbers : DONORS.jersey, j.body, taken, j.token), r = await buildJersey(s, j, nm);
    put(`${nm}_big.ast`, r.bytes); writePng(path.join(pv, `jersey-${j.id}.png`), opaque(r.preview)); writePng(path.join(pv, `numbers-${j.id}.png`), numberPreview(r.numbers, '0123456789', j.body));
    previews[`jersey-${j.id}`] = r.preview; previews[`numbers-${j.id}`] = numberPreview(r.numbers, '27', j.body);
    parts.push(['jersey', j.name || TITLE[colourName(j.body)], nm, j.officials, j.shade]);
  }
  const pantsLogo = s.pantsLogo === 'helmet' ? logoArt(s.helmet.logo, s, s.numberStyle) : s.pantsLogo ? logoArt(s.pantsLogo, s, s.numberStyle) : null;
  const same = dist(s.pants[0].base, s.pants[1].base) < 1;
  // the alternates' pants (s.altPants): home by default; away, the spare pair (extra) or a pair of their own (after the
  // spare pair, so the parts and names of a set without them are as before)
  const altChoice = (o) => s.altPants?.[o]?.choice ?? 'home', wears = (...c) => s.extra.filter((o) => c.includes(altChoice(o)));
  const ownPants = s.extra.filter((o) => altChoice(o) === 'own').map((o) => s.altPants[o].pants);
  for (const [k, p] of [...(same ? [s.pants[0]] : s.pants), ...(s.pantsExtra ? [s.pantsExtra] : []), ...ownPants].entries()) {
    const nm = partName(s.slot, 'PANTSX', DONORS.pants, p.base, taken), r = await buildPants(s, p, nm, pantsLogo);
    put(`${nm}_big.ast`, r.bytes); writePng(path.join(pv, `pants-${p.id}.png`), r.preview); previews[`pants-${p.id}`] = r.preview;
    parts.push(['pants', s.pantsNames?.[p.id] || TITLE[colourName(p.base)], nm, p.official ? [p.official] : p.id === 'extra' ? wears('extra') : same ? ['Home', 'Away', ...wears('home', 'away'), ...s.tbHome, ...s.tbAway] : k === 0 ? ['Home', ...wears('home'), ...s.tbHome] : ['Away', ...wears('away'), ...s.tbAway]]);
  }
  // gloves: the home jersey's colour on Home (and any alternate), white on Away; every official has one pair
  const homeGlove = s.jerseys[0].body, gloveSets = [[homeGlove, ['Home', ...s.extra, ...s.tbHome]], [WHITE, ['Away', ...s.tbAway]]];
  if (dist(homeGlove, WHITE) < 40) gloveSets.splice(1, 1, [BLACK, ['Away', ...s.tbAway]]);
  for (const [gc, offs] of gloveSets) {
    const nm = partName(s.slot, 'GLOVES', DONORS.gloves, gc, taken), r = await buildGloves(s, gc, nm);
    put(`${nm}_big.ast`, r.bytes); writePng(path.join(pv, `gloves-${offs[0].toLowerCase()}.png`), opaque(r.preview));
    parts.push(['gloves', TITLE[colourName(gc)], nm, offs]);
  }
  const acc = ACCESSORIES.map(([t, nm, sc, o]) => [t, nm, sc, o.length ? [...o, ...s.extra, ...s.tbHome, ...s.tbAway] : o]);
  put(`${s.slot}_Pack0_MixAndMatch.XML`, Buffer.from(xml([...parts, ...acc]), 'latin1'));
  manifest.teams[s.slot] = { team: s.team, folder: s.folder, finish: s.finish, brand: s.brand, numberStyle: s.numberStyle, sleeve: s.sleeve, shoulderNumbers: s.shoulderNumbers || undefined, helmetStripe: s.helmet.stripe, pantsStripe: s.pantsStripe, parts: parts.map(([t, n, sc, o, sh]) => ({ type: t, name: n, scene: sc, officials: o, shade: sh })) };
  // only for sets that use them (test.mjs checks the pants each alternate wears against this)
  if (Object.keys(s.altPants).length) manifest.teams[s.slot].altPants = Object.fromEntries(Object.entries(s.altPants).map(([o, a]) => [o, a.choice]));
  if (s.extra.includes('Alt #2')) manifest.teams[s.slot].alt2Helmet = s.alt2Helmet;
  // only where throwback_home_jersey takes effect (a set with era helmets and the column set to alt / alt2)
  if (s.tbHomeJersey !== 'home' && s.tbHome.length) manifest.teams[s.slot].throwbackHomeJersey = s.tbHomeJersey;
  return previews;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const rows = parseCsv(fs.readFileSync(csvPath, 'utf8')), sheets = new Map(), mf = path.join(OUT, 'manifest.json');
  // --only on an existing output: keep the other teams' entries (contact sheets are rebuilt for the folders run)
  const manifest = only && fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : { files: {}, teams: {} };
  for (const k of Object.keys(manifest.files)) if (only?.includes(manifest.files[k].team)) delete manifest.files[k];
  for (const k of Object.keys(manifest.teams)) if (only?.includes(k)) delete manifest.teams[k];
  Object.assign(manifest, { generated: new Date().toISOString(), csv: csvPath, template: TPL.generatedFrom });
  const small = (img, w = 300, h = 300) => { const k = Math.min(1, w / img.width, h / img.height); return k < 1 ? resize(img, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))) : img; };
  for (const r of rows) {
    const s = spec(r); s.fixes = []; if (only && !only.includes(s.slot)) continue;
    const t0 = Date.now(), p = await buildTeam(s, manifest); console.log(`${s.team} (${s.slot}) -> ${s.folder}: ${manifest.teams[s.slot].parts.map((x) => x.scene).join(', ')} [${((Date.now() - t0) / 1000).toFixed(1)} s]`);
    const front = (img) => crop(opaque(img), [300, 1400, 724, 1720]);
    manifest.teams[s.slot].fixes = s.fixes; if (s.fixes.length) console.log(`  auto: ${s.fixes.join('; ')}`);
    if (!sheets.has(s.folder)) sheets.set(s.folder, []);
    if (HELMETS_ONLY) { for (const [k, img] of Object.entries(p)) if (k.startsWith('helmet-tb-')) sheets.get(s.folder).push({ img: small(opaque(img)), label: `${s.team.slice(0, 16)} ${k.slice(10)}` }); continue; }
    sheets.get(s.folder).push({ img: small(opaque(p.helmet)), label: `${s.team.slice(0, 22)} ${s.slot}` }, p['helmet-alt'] ? { img: small(opaque(p['helmet-alt'])), label: 'alt helmet' } : { img: small(p.bumper), label: 'bumper' }, { img: small(front(p['jersey-dark'])), label: `home ${s.brand} ${s.numberStyle}` }, { img: small(p['numbers-dark']), label: 'home numbers' },
      { img: small(front(p['jersey-light'])), label: 'away' }, { img: small(p['numbers-light']), label: 'away numbers' }, p['jersey-alt'] ? { img: small(front(p['jersey-alt'])), label: 'alt jersey' } : { img: small(resize(opaque(p['jersey-dark']), 256, 512)), label: `sleeves ${s.sleeve}` },
      { img: small(p['pants-home']), label: `pants ${s.pantsStripe}` }, { img: small(p['pants-away'] ?? p['pants-home']), label: 'away pants' });
    // a second row of 9 only for a set with an Alt #2 or alternate pants other than the home pair (other rows as before)
    const altCells = [];
    if (p['jersey-alt2']) altCells.push({ img: small(front(p['jersey-alt2'])), label: `alt #2 (${s.alt2Helmet} helmet)` }, { img: small(p['numbers-alt2']), label: 'alt #2 numbers' });
    for (const [o, a] of Object.entries(s.altPants)) if (a.choice !== 'home') altCells.push(a.choice === 'own' ? { img: small(p[`pants-${a.pants.id}`]), label: `${o.toLowerCase()} own pants` } : { img: small(a.choice === 'away' ? p['pants-away'] ?? p['pants-home'] : p['pants-extra']), label: `${o.toLowerCase()} ${a.choice} pants` });
    if (altCells.length) sheets.get(s.folder).push(...altCells, ...Array.from({ length: 9 - altCells.length }, () => ({ img: null, label: '' })));
  }
  fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
  const all = [...sheets.values()].flat();
  // OneDrive sometimes returns UNKNOWN while it syncs a just-written sheet. Write aside, then replace, and retry.
  const writeSheet = async (file, img) => {
    const tmp = `${file}.${process.pid}.tmp`;
    for (let i = 0; i < 6; i++) {
      try {
        writePng(tmp, img);
        if (fs.existsSync(file)) fs.rmSync(file, { force: true });
        fs.renameSync(tmp, file);
        return;
      } catch (e) {
        try { fs.rmSync(tmp, { force: true }); } catch { /* the next try replaces it */ }
        if (i === 5) throw e;
        console.log(`sheet write retry ${path.basename(file)} (${e.code})`);
        await new Promise((r) => setTimeout(r, 800 * (i + 1)));
      }
    }
  };
  if (sheets.size === 1 || all.length <= 9 * 8) await writeSheet(path.join(OUT, 'contact-sheet.png'), contactSheet(all, { cols: 9, cw: 300, ch: 300, scale: 2 }));
  for (const [folder, cells] of sheets) await writeSheet(path.join(OUT, `contact-${folder}.png`), contactSheet(cells, { cols: 9, cw: 300, ch: 300, scale: 2 }));
  console.log(`${Object.keys(manifest.teams).length} teams, ${Object.keys(manifest.files).length} files in ${OUT}; contact sheets: ${[...sheets.keys()].map((f) => `contact-${f}.png`).join(', ')}`);
}
export { buildGloves, partName, colourName, TITLE, spec };
