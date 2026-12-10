// Builds the paint template from the stock scenes (extract-stock.mjs first): per part a shading map, region masks and a
// JSON of boxes, all derived from the art by thresholding and morphology, plus the number/name library and brand marks.
// Output: .build/uniforms/template (EA-derived: never in git). Review sheet: template/review-*.png.
//   node build-template.mjs
import fs from 'node:fs'; import path from 'node:path';
import { BUILD, DIV } from './src/paths.mjs'; import { DONORS, GEOMETRY, NUMBER_STYLES, FINISHES } from './src/donors.mjs';
import { C, loadStock, texture, entry, keyColour, lumOf, twoMeans, pixel } from './src/stock.mjs';
import { writePng, readPng, blank, maskToImg, edt, dilate, erode, components, boxBlur, contactSheet, resize, crop, thin } from './src/img.mjs';
const T = path.join(BUILD, 'template'); fs.mkdirSync(T, { recursive: true });
const boxes = { generatedFrom: { ...DONORS, ...GEOMETRY }, helmet: {}, jersey: {}, pants: {}, numbers: {}, brands: {} };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const lumAt = (img, i) => lumOf(img.rgba[i * 4], img.rgba[i * 4 + 1], img.rgba[i * 4 + 2]);
const saveMask = (name, m, w, h) => writePng(path.join(T, name), maskToImg(m, w, h));
// shading: S = lum / lum(region key), stored as grey S*128 (S in [0, 2))
const saveShade = (name, S, w, h) => { const im = blank(w, h); for (let i = 0; i < S.length; i++) { const v = Math.max(0, Math.min(255, Math.round(S[i] * 128))); im.rgba.set([v, v, v, 255], i * 4); } writePng(path.join(T, name), im); };
const fillHoles = (m, w, h) => { const inv = new Uint8Array(w * h); for (let i = 0; i < inv.length; i++) inv[i] = m[i] ? 0 : 1; const { label, comps } = components(inv, w, h); const out = Uint8Array.from(m); for (let i = 0; i < inv.length; i++) { if (!inv[i]) continue; const c = comps[label[i]]; if (c.box[0] > 0 && c.box[1] > 0 && c.box[2] < w && c.box[3] < h) out[i] = 1; } return out; };
const close = (m, w, h, r) => erode(dilate(m, w, h, r), w, h, r);
const review = [];

// ---------------- helmet ----------------
{
  const big = loadStock(DONORS.helmet), { img } = await texture(big, '_HELMETBAKED_COL'), { width: w, height: h } = img, n = w * h;
  const a = (i) => img.rgba[i * 4 + 3];
  const seed = pixel(img, 300, 100).slice(0, 3), shellKey = keyColour(img, seed, { radius: 50 });
  // shell: flood from the seed over painted (alpha 255), shell-coloured pixels
  const shell = new Uint8Array(n), st = [100 * w + 300];
  while (st.length) { const i = st.pop(); if (shell[i]) continue; const o = i * 4; if (a(i) < 200 || dist([img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]], shellKey) > 90) continue; shell[i] = 1; const x = i % w, y = (i / w) | 0; if (x > 0) st.push(i - 1); if (x < w - 1) st.push(i + 1); if (y > 0) st.push(i - w); if (y < h - 1) st.push(i + w); }
  // stickers (alpha 0): the bumper is the big one at the bottom middle; the small ones at the outer (rear) edges are ND's leprechauns
  const sticker = new Uint8Array(n); for (let i = 0; i < n; i++) sticker[i] = a(i) < 128 ? 1 : 0;
  const { label, comps } = components(sticker, w, h);
  const bumperC = comps.filter((c) => (c.box[0] + c.box[2]) / 2 > w * 0.35 && (c.box[0] + c.box[2]) / 2 < w * 0.65 && c.box[1] > h * 0.5).sort((p, q) => q.n - p.n)[0];
  const rearC = comps.filter((c) => c !== bumperC && c.n > 50 && (c.box[2] < w * 0.15 || c.box[0] > w * 0.85) && c.box[3] < h * 0.8);
  const bumper = new Uint8Array(n), rear = new Uint8Array(n);
  for (let i = 0; i < n; i++) { if (label[i] === bumperC.id) bumper[i] = 1; else if (rearC.some((c) => c.id === label[i])) rear[i] = 1; }
  const bumperFull = fillHoles(bumper, w, h), clean = dilate(rear, w, h, 3);
  for (let i = 0; i < n; i++) if (clean[i] && !bumperFull[i]) shell[i] = 1;
  const shellAll = close(shell, w, h, 2); for (let i = 0; i < n; i++) if (bumperFull[i]) shellAll[i] = 0;
  const bumperKey = keyColour(img, [238, 236, 240], { radius: 40, mask: bumperFull });
  // shading per region; the erased stickers and the bumper's text get the flat key (S = 1)
  const bText0 = new Uint8Array(n); for (let i = 0; i < n; i++) { const o = i * 4; if (bumperFull[i] && dist([img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]], bumperKey) > 20) bText0[i] = 1; }
  const bText = dilate(bText0, w, h, 2); // the bumper's lettering and its anti-aliased rim
  const S = new Float32Array(n).fill(1), kS = lumOf(...shellKey), kB = lumOf(...bumperKey);
  for (let i = 0; i < n; i++) {
    const o = i * 4, c = [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]];
    if (shellAll[i] && !clean[i]) S[i] = dist(c, shellKey) < 90 ? lumAt(img, i) / kS : 1;
    else if (bumperFull[i]) S[i] = bText[i] ? 1 : lumAt(img, i) / kB;
  }
  saveMask('helmet-shell.png', shellAll, w, h); saveMask('helmet-bumper.png', bumperFull, w, h); saveMask('helmet-erased-stickers.png', clean, w, h); saveShade('helmet-shade.png', S, w, h);
  // the high-resolution bumper (HELMETRIDDELLBAKED_COL, 512x512 DXT1): a strip of shell colour at the top, the front bumper's
  // lettering in the upper half and the back's in the lower half (Georgia: GEORGIA / DAWGS). ND's IRISH is erased.
  {
    const r = (await texture(big, '_HELMETRIDDELLBAKED_COL')).img, rn = r.width * r.height, rk = keyColour(r, pixel(r, 256, 200).slice(0, 3), { radius: 30 });
    const strip = new Uint8Array(rn), txt0 = new Uint8Array(rn), rS = new Float32Array(rn).fill(1);
    for (let i = 0; i < rn; i++) { const o = i * 4, c = [r.rgba[o], r.rgba[o + 1], r.rgba[o + 2]]; if (dist(c, shellKey) < 70) strip[i] = 1; else if (dist(c, rk) > 20) txt0[i] = 1; }
    const stripD = dilate(strip, r.width, r.height, 1), txt = dilate(txt0, r.width, r.height, 3);
    for (let i = 0; i < rn; i++) if (stripD[i]) rS[i] = strip[i] ? lumAt(r, i) / kS : 1; else if (!txt[i]) rS[i] = lumAt(r, i) / lumOf(...rk);
    saveMask('helmet-riddell-strip.png', stripD, r.width, r.height); saveShade('helmet-riddell-shade.png', rS, r.width, r.height);
    boxes.helmet.riddell = { size: [r.width, r.height], bumperKey: rk, front: { cx: 256, cy: 140, maxW: 430, maxH: 95 }, back: { cx: 256, cy: 362, maxW: 400, maxH: 75 }, from: 'Georgia 2007 GEORGIA / DAWGS lettering' };
    console.log(`helmet bumper art ${r.width}x${r.height}: key ${rk.map(Math.round)}, strip ${stripD.reduce((a, v) => a + v, 0)} px, lettering erased ${txt.reduce((a, v) => a + v, 0)} px`);
  }
  // geometry from Georgia 2007: the centre stripe (white arch) and the two side-logo ovals
  const g = (await texture(loadStock(GEOMETRY.helmetStripe), '_HELMETBAKED_COL')).img;
  const gStick = new Uint8Array(n); for (let i = 0; i < n; i++) gStick[i] = g.rgba[i * 4 + 3] < 128 ? 1 : 0;
  const G = components(gStick, w, h);
  const arches = G.comps.filter((c) => c.box[3] - c.box[1] > h * 0.5 && c.n > 3000);
  const logos = G.comps.filter((c) => !arches.includes(c) && c.box[2] - c.box[0] > 80 && c.box[2] - c.box[0] < 240 && c.box[3] - c.box[1] > 50 && c.box[3] - c.box[1] < 180 && (c.box[1] + c.box[3]) / 2 < h * 0.6).sort((p, q) => p.box[0] - q.box[0]);
  if (arches.length !== 2 || logos.length !== 2) throw new Error(`Georgia helmet: expected 2 arches and 2 logo ovals, found ${arches.length} / ${logos.length}`);
  // the stripe itself = the light (white) pixels of those sticker areas; seam dots closed
  const arch0 = new Uint8Array(n); for (let i = 0; i < n; i++) if (arches.some((c) => c.id === G.label[i]) && lumAt(g, i) > 0.6) arch0[i] = 1;
  const arch = fillHoles(erode(dilate(close(arch0, w, h, 3), w, h, 2), w, h, 2), w, h);
  // centreline: ridge of the inside distance; |u| = distance to it. Legs are cut flat at their feet.
  const notArch = new Uint8Array(n); for (let i = 0; i < n; i++) notArch[i] = arch[i] ? 0 : 1;
  // centreline = skeleton of the smoothed stripe (spurs under 25 px pruned); |u| = distance to it
  const din = edt(notArch, w, h), sm = boxBlur(Float32Array.from(arch), w, h, 3, 2), smooth = Uint8Array.from(sm, (v) => (v > 0.5 ? 1 : 0));
  let ridge = thin(smooth, w, h);
  for (let it = 0; it < 25; it++) { const cut = []; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (!ridge[i]) continue; let nb = 0; for (const d of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) nb += ridge[i + d]; if (nb <= 1) cut.push(i); } if (!cut.length) break; if (it < 24) for (const i of cut) ridge[i] = 0; }
  const u = edt(ridge, w, h), feet = [];
  for (const c of arches) {
    const [x0, y0, x1, y1] = c.box, legY = y0 + 0.55 * (y1 - y0), leg = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (G.label[i] === c.id && ((i / w) | 0) > legY) leg[i] = 1;
    for (const l of components(leg, w, h).comps.filter((q) => q.n > 200)) feet.push({ x0: l.box[0], x1: l.box[2], footY: l.box[3] });
  }
  const archHalf = Math.max(...Array.from(din).filter((v, i) => arch[i]));
  const U = blank(w, h), FOOT_TRIM = 30;
  for (let i = 0; i < n; i++) {
    const x = i % w, y = (i / w) | 0; let v = Math.min(254, Math.round(u[i] * 4));
    if (!shellAll[i] || feet.some((f) => x >= f.x0 - 70 && x < f.x1 + 70 && y > f.footY - FOOT_TRIM)) v = 255; // the skeleton hooks at its ends
    U.rgba.set([v, v, v, 255], i * 4);
  }
  writePng(path.join(T, 'helmet-stripe-u.png'), U); saveMask('helmet-stripe-source.png', arch, w, h);
  boxes.helmet = { ...boxes.helmet, size: [w, h], shellKey, bumperKey, logos: logos.map((c) => c.box), stripe: { sourceHalfWidth: +archHalf.toFixed(1), feet, uScale: 4 },
    note: 'logos: Georgia 2007 oval boxes [x0,y0,x1,y1]; the left one is the left half (front of the shell toward the texture centre)' };
  const prev = blank(w, h); prev.rgba.set(img.rgba); for (let o = 3; o < prev.rgba.length; o += 4) prev.rgba[o] = 255;
  for (let i = 0; i < n; i++) { if (arch[i]) prev.rgba.set([255, 0, 255, 255], i * 4); if (ridge[i]) prev.rgba.set([0, 255, 0, 255], i * 4); if (clean[i]) prev.rgba.set([0, 200, 255, 255], i * 4); }
  for (const [x0, y0, x1, y1] of logos.map((c) => c.box)) for (let x = x0; x < x1; x++) for (const y of [y0, y1 - 1]) prev.rgba.set([255, 255, 0, 255], (y * w + x) * 4);
  review.push({ img: prev, label: 'helmet: ND13 + UGA arch(magenta) ridge(green) erased(cyan) logo boxes' }, { img: maskToImg(shellAll, w, h), label: 'helmet shell mask' }, { img: U, label: 'helmet stripe |u|' });
  console.log(`helmet ${w}x${h}: shell key ${shellKey.map(Math.round)}, bumper key ${bumperKey.map(Math.round)}, ${rearC.length} rear stickers erased, arch half-width ${archHalf.toFixed(1)}, logo boxes ${JSON.stringify(boxes.helmet.logos)}, feet ${JSON.stringify(feet)}`);
}

// ---------------- jersey ----------------
{
  const big = loadStock(DONORS.jersey), { img } = await texture(big, '_JERSEYBAKED_COL'), { width: w, height: h } = img, n = w * h;
  const bodyKey = keyColour(img, pixel(img, 512, 1800).slice(0, 3), { radius: 30 }), kL = lumOf(...bodyKey);
  // holes (neck, arm openings) stay as they are
  const hole0 = new Uint8Array(n); for (let i = 0; i < n; i++) hole0[i] = lumAt(img, i) < 0.035 ? 1 : 0;
  const hole = dilate(components(hole0, w, h).comps.length ? (() => { const { label, comps } = components(hole0, w, h); const m = new Uint8Array(n); for (let i = 0; i < n; i++) if (hole0[i] && comps[label[i]].n > 400) m[i] = 1; return m; })() : hole0, w, h, 2);
  const S = new Float32Array(n); for (let i = 0; i < n; i++) S[i] = hole[i] ? 0 : Math.min(1.99, lumAt(img, i) / kL);
  // islands: where the alpha (spec/mesh) channel has texture; the background between pieces is flat
  const A = new Float32Array(n), A2 = new Float32Array(n); for (let i = 0; i < n; i++) { A[i] = img.rgba[i * 4 + 3] / 255; A2[i] = A[i] * A[i]; }
  const m1 = boxBlur(A, w, h, 3, 1), m2 = boxBlur(A2, w, h, 3, 1), isl0 = new Uint8Array(n);
  for (let i = 0; i < n; i++) isl0[i] = m2[i] - m1[i] * m1[i] > 0.0015 || hole[i] ? 1 : 0;
  const islands = fillHoles(erode(dilate(isl0, w, h, 8), w, h, 8), w, h);
  // sleeve stripe styles from stock jerseys: stripe = far from that jersey's body colour, on a piece, away from the chest marks
  const chestWin = [340, 1500, 690, 1720], styles = {}, union = new Uint8Array(n);
  const inChest = (i) => { const x = i % w, y = (i / w) | 0; return x >= chestWin[0] && x < chestWin[2] && y >= chestWin[1] && y < chestWin[3]; };
  const nearHole = dilate(hole, w, h, 30);
  for (const [name, scene] of [['ohio', GEOMETRY.sleeveOhio], ['single', GEOMETRY.sleeveSingle], ['outlined', GEOMETRY.sleeveOutlined]]) {
    const s = (await texture(loadStock(scene), '_JERSEYBAKED_COL')).img, bk = keyColour(s, pixel(s, 512, 1800).slice(0, 3), { radius: 30 });
    const stripe = new Uint8Array(n); for (let i = 0; i < n; i++) { const o = i * 4; stripe[i] = islands[i] && !inChest(i) && !nearHole[i] && dist([s.rgba[o], s.rgba[o + 1], s.rgba[o + 2]], bk) > 70 ? 1 : 0; }
    // drop specks
    const sc = components(stripe, w, h); for (let i = 0; i < n; i++) if (stripe[i] && sc.comps[sc.label[i]].n < 150) stripe[i] = 0;
    const km = twoMeans(s, stripe); let la = new Uint8Array(n), lb = new Uint8Array(n);
    const twoTone = km.nDark > 0.15 * km.nLight && dist(km.light, km.dark) > 80;
    for (let i = 0; i < n; i++) { if (!stripe[i]) continue; const o = i * 4, c = [s.rgba[o], s.rgba[o + 1], s.rgba[o + 2]]; if (twoTone && dist(c, km.dark) < dist(c, km.light)) lb[i] = 1; else la[i] = 1; }
    if (!twoTone) { const closed = close(la, w, h, 4); for (let i = 0; i < n; i++) if (closed[i] && !la[i] && islands[i]) lb[i] = 1; }
    for (let i = 0; i < n; i++) if (la[i] || lb[i]) union[i] = 1;
    saveMask(`jersey-sleeve-${name}-a.png`, la, w, h); saveMask(`jersey-sleeve-${name}-b.png`, lb, w, h);
    // 'triple' (three bands a-b-a, the Ball State / Hanover shoulder stripe): the outlined band with its pinline gaps
    // closed, cut into thirds across its width row by row (the band runs top to bottom in this layout), b = the middle
    if (name === 'outlined') {
      const both = new Uint8Array(n); for (let i = 0; i < n; i++) both[i] = la[i] || lb[i] ? 1 : 0;
      const band = close(both, w, h, 6), ta = new Uint8Array(n), tb = new Uint8Array(n);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!band[y * w + x]) continue; let e = x; while (e + 1 < w && band[y * w + e + 1]) e++;
        const wd = e - x + 1, t = wd < 9 ? 0 : Math.round(wd / 3);
        for (let k = x; k <= e; k++) (t && k >= x + t && k <= e - t ? tb : ta)[y * w + k] = 1;
        x = e;
      }
      saveMask('jersey-sleeve-triple-a.png', ta, w, h); saveMask('jersey-sleeve-triple-b.png', tb, w, h);
      styles.triple = { from: scene, twoTone: true, keys: { note: 'derived from the outlined band: thirds across the width' } };
    }
    styles[name] = { from: scene, twoTone, keys: { body: bk.map(Math.round), a: (twoTone ? km.light : km.light).map(Math.round), b: twoTone ? km.dark.map(Math.round) : 'gap inside the band' } };
    console.log(`sleeve ${name} from ${scene}: body ${bk.map(Math.round)}, layer a ${km.light.map(Math.round)} (${km.nLight}), b ${twoTone ? km.dark.map(Math.round) + ` (${km.nDark})` : 'gaps'}`);
  }
  // 'shoulder' (three bands a-b-a on the shoulder pad beside the collar: Ball State, Charlotte, Hanover): the shape is
  // read from 14Forever's Charlotte jersey (Fang's build, used as a reference with his permission; mask only, no
  // pixels kept). The file is not stock: copy his UCONNX_JERSEY_2007_BLUE bigfile to
  // .build/uniforms/stock/REF14F_UCONNX_JERSEY_2007_BLUE_big.ast by hand; without it the style is not built.
  { const refFile = path.join(BUILD, 'stock', 'REF14F_UCONNX_JERSEY_2007_BLUE_big.ast');
    if (fs.existsSync(refFile)) {
      const s = (await texture(C.parseBigfile(new Uint8Array(fs.readFileSync(refFile)), 'UCONNX_JERSEY_2007_BLUE'), '_JERSEYBAKED_COL')).img, bk = pixel(s, 512, 1800).slice(0, 3);
      const la = new Uint8Array(n), lb = new Uint8Array(n);
      for (let y = 1230; y < 1575; y++) for (let x = 270; x < 750; x++) { if (x >= 390 && x < 630) continue; const o = (y * w + x) * 4, c = [s.rgba[o], s.rgba[o + 1], s.rgba[o + 2]]; if (dist(c, bk) <= 70) continue; (lumOf(c[0], c[1], c[2]) > 0.6 ? lb : la)[y * w + x] = 1; }
      for (const m of [la, lb]) { const sc = components(m, w, h); for (let i = 0; i < n; i++) if (m[i] && sc.comps[sc.label[i]].n < 400) m[i] = 0; } // drop the sleeve wordmark and specks
      saveMask('jersey-sleeve-shoulder-a.png', la, w, h); saveMask('jersey-sleeve-shoulder-b.png', lb, w, h);
      styles.shoulder = { from: "14Forever UCONNX_JERSEY_2007_BLUE (Charlotte), reference", twoTone: true };
      console.log(`sleeve shoulder from the 14Forever Charlotte jersey: a ${la.reduce((t, v) => t + v, 0)} px, b ${lb.reduce((t, v) => t + v, 0)} px`);
    } else console.log('sleeve shoulder: reference file missing, style not built');
  }
  // sleeves = the pieces those stripes sit on
  // the layout is one connected sheet, so: the sleeve block at the top (y < 745) plus a zone round the stock stripe bands
  const zone = dilate(union, w, h, 25), sleeves = new Uint8Array(n); for (let i = 0; i < n; i++) if (islands[i] && !hole[i] && ((i / w | 0) < 745 || zone[i])) sleeves[i] = 1;
  const IL = components(islands, w, h), hit = new Set([0]);
  // collar ring from Utah 2007 (red ring round the neck)
  const ut = (await texture(loadStock(GEOMETRY.collar), '_JERSEYBAKED_COL')).img, red = keyColour(ut, pixel(ut, 460, 1550).slice(0, 3), { radius: 50 });
  const collar0 = new Uint8Array(n);
  for (let y = 1350; y < 1640; y++) for (let x = 380; x < 650; x++) { const i = y * w + x, o = i * 4; if (dist([ut.rgba[o], ut.rgba[o + 1], ut.rgba[o + 2]], red) < 80) collar0[i] = 1; }
  const CC = components(collar0, w, h), big0 = CC.comps.sort((p, q) => q.n - p.n)[0], collar = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (collar0[i] && CC.label[i] === big0.id) collar[i] = 1;
  const collarC = close(collar, w, h, 2); for (let i = 0; i < n; i++) if (hole[i]) collarC[i] = 0;
  const body = new Uint8Array(n); for (let i = 0; i < n; i++) body[i] = islands[i] && !sleeves[i] && !collarC[i] && !hole[i] ? 1 : 0;
  saveMask('jersey-islands.png', islands, w, h); saveMask('jersey-sleeves.png', sleeves, w, h); saveMask('jersey-collar.png', collarC, w, h); saveMask('jersey-body.png', body, w, h); saveMask('jersey-holes.png', hole, w, h); saveShade('jersey-shade.png', S, w, h);
  // boxes measured on stock jerseys of this template (README: where each number comes from)
  boxes.jersey = { size: [w, h], bodyKey, collarKey: red, sleeveStyles: styles, centreX: 511.5,
    chest: { cx: 511, cy: 1620, maxW: 212, maxH: 26, from: 'stock wordmarks (MINNES 2008 / UTAH 2007 / OLE MISS 2013) centre at (511..513, 1631..1635); raised 13 px and 4 px shorter after an in-game check (2026-11-30: too close to the numbers); its top stays below the collar V tip (~1598)' },
    brand: { cx: 604, cy: 1582, maxW: 46, maxH: 28, from: 'Nike on OHIOST 2007 red centres (592,1588), UA on UTAHXX 2007 black (614,1575)' },
    patch: { cx: 419, cy: 1582, maxW: 50, maxH: 38, bottom: 1601, from: 'the brand box mirrored about x 511.5 (Big Ten / Pac-12 patch position, OSU 2007 / Utah 2007); FCS generator PATCH 52x46; bottom kept 6 px above the raised chest box (top 1607)' },
    numbers: 'numbers and names are decals (NUMS_DECAL / NAME_DECAL) placed by the scene and decalUV; they occupy no region of JERSEYBAKED_COL' };
  const prev = blank(w, h); for (let i = 0; i < n; i++) { const c = hole[i] ? [0, 0, 0] : collarC[i] ? [220, 40, 40] : union[i] ? [250, 220, 60] : sleeves[i] ? [60, 120, 220] : body[i] ? [90, 170, 90] : [40, 40, 40]; prev.rgba.set([...c, 255], i * 4); }
  for (const b of [boxes.jersey.chest, boxes.jersey.brand, boxes.jersey.patch]) for (let x = Math.round(b.cx - b.maxW / 2); x < b.cx + b.maxW / 2; x++) for (let y = Math.round(b.cy - b.maxH / 2); y < b.cy + b.maxH / 2; y++) prev.rgba.set([255, 255, 255, 255], (y * w + x) * 4);
  review.push({ img: prev, label: 'jersey regions: body green, sleeves blue, stripes yellow, collar red, boxes white' });
  console.log(`jersey ${w}x${h}: body key ${bodyKey.map(Math.round)}, ${IL.comps.length} pieces, ${hit.size} sleeve pieces, collar ${collarC.reduce((s, v) => s + v, 0)} px`);
}

// ---------------- pants ----------------
{
  const big = loadStock(DONORS.pants), { img } = await texture(big, '_PANTSBAKED_COL'), { width: w, height: h } = img, n = w * h;
  const bodyKey = keyColour(img, pixel(img, 300, 500).slice(0, 3), { radius: 40 });
  const isPurple = (o) => img.rgba[o + 2] > img.rgba[o] + 40 && img.rgba[o + 2] > img.rgba[o + 1] + 60;
  const lines = new Uint8Array(n), belt = new Uint8Array(n), wedge = new Uint8Array(n), gap = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const o = i * 4, y = (i / w) | 0; if (isPurple(o)) { if (y < 40 && Math.abs((i % w) - w / 2) < 330) belt[i] = 1; else lines[i] = 1; } } // the belt is the purple at the top middle
  // the waistband piping (purple across the waist, rows 40-75): each leg's stripe zone is taken from clean rows 80-200;
  // purple outside it near the waist is trim (belt colour), and the top rows take the pinstripes of row CLEAN
  const CLEAN = 80;
  for (const [x0, x1] of [[0, w / 2], [w / 2, w]]) {
    let zx0 = x1, zx1 = x0; for (let y = CLEAN; y < 200; y++) for (let x = x0; x < x1; x++) if (lines[y * w + x]) { zx0 = Math.min(zx0, x); zx1 = Math.max(zx1, x); }
    for (let y = 0; y < CLEAN; y++) for (let x = x0; x < x1; x++) { const i = y * w + x, inZone = x >= zx0 - 6 && x <= zx1 + 6; if (lines[i] && !inZone) { belt[i] = 1; lines[i] = 0; } if (inZone) lines[i] = lines[CLEAN * w + x]; }
  }
  // the band between the two pinstripes of each leg, row by row
  for (let y = 0; y < h; y++) for (const [x0, x1] of [[0, w / 2], [w / 2, w]]) {
    const runs = []; let s = -1;
    for (let x = x0; x <= x1; x++) { const on = x < x1 && lines[y * w + x]; if (on && s < 0) s = x; if (!on && s >= 0) { runs.push([s, x]); s = -1; } }
    if (runs.length >= 2 && runs[runs.length - 1][0] - runs[0][1] < 150) for (let x = runs[0][1]; x < runs[runs.length - 1][0]; x++) gap[y * w + x] = 1; // not the waistband rows
  }
  // carry each leg's first band row up to the waistband (those rows hold only the waistband's seam)
  for (const [x0, x1] of [[0, w / 2], [w / 2, w]]) { let y0 = -1; for (let y = 0; y < h && y0 < 0; y++) for (let x = x0; x < x1; x++) if (gap[y * w + x]) { y0 = y; break; } if (y0 > 0) for (let y = 0; y < y0; y++) for (let x = x0; x < x1; x++) gap[y * w + x] = gap[y0 * w + x]; }
  // the stock black flare at the hem, inside and just outside the pinstripes
  const nearBand = dilate(Uint8Array.from(gap, (v, i) => v | lines[i]), w, h, 40);
  for (let i = 0; i < n; i++) if (nearBand[i] && (i / w | 0) > h / 2 && lumAt(img, i) < 0.3 && !lines[i]) wedge[i] = 1;
  const linesD = dilate(lines, w, h, 1), beltD = dilate(belt, w, h, 1), wedgeD = dilate(wedge, w, h, 1);
  const purple = keyColour(img, [140, 50, 230], { radius: 60, mask: lines }), kL = lumOf(...bodyKey), kP = lumOf(...purple);
  // shading: body by its key; the pinstripes by theirs; the black wedge (no usable shading) and the belt's anti-aliased rim from blurred body shading
  const S = new Float32Array(n), Sb = new Float32Array(n), Wt = new Float32Array(n);
  for (let i = 0; i < n; i++) { const body = !linesD[i] && !wedgeD[i] && !beltD[i]; S[i] = body ? lumAt(img, i) / kL : 0; Sb[i] = body ? S[i] : 0; Wt[i] = body ? 1 : 0; }
  const bs = boxBlur(Sb, w, h, 6, 2), bw = boxBlur(Wt, w, h, 6, 2);
  for (let i = 0; i < n; i++) { if (lines[i]) S[i] = lumAt(img, i) / kP; else if (linesD[i] || wedgeD[i] || (beltD[i] && !belt[i])) S[i] = bw[i] > 0.01 ? bs[i] / bw[i] : 1; else if (belt[i]) S[i] = lumAt(img, i) / kP; S[i] = Math.min(1.99, S[i]); }
  // a centre line for the "triple" style: the band's middle 6 px
  const centre = new Uint8Array(n);
  for (let y = 40; y < h; y++) for (const [x0, x1] of [[0, w / 2], [w / 2, w]]) { let a = -1, b = -1; for (let x = x0; x < x1; x++) if (gap[y * w + x]) { if (a < 0) a = x; b = x; } if (a >= 0 && b - a > 12) { const m = (a + b) / 2; for (let x = Math.round(m - 3); x < Math.round(m + 3); x++) centre[y * w + x] = 1; } }
  saveMask('pants-lines.png', linesD, w, h); saveMask('pants-gap.png', gap, w, h); saveMask('pants-centre.png', centre, w, h); saveMask('pants-belt.png', beltD, w, h); saveShade('pants-shade.png', S, w, h);
  boxes.pants = { size: [w, h], bodyKey, stripeKey: purple,
    brand: { cx: 745, cy: 186, maxW: 96, maxH: 50, from: 'Nike ARKANS 2008 (744,191), UA UTAHXX 2007 (746,197), adidas FAUXXX 2010 (741,160)' },
    hip: { cx: 1305, cy: 186, maxW: 150, maxH: 92, from: 'Arkansas hog (1320,185), Utah U (1305,205), FAU owl (1298,162)' } };
  const prev = blank(w, h); for (let i = 0; i < n; i++) { const c = beltD[i] ? [220, 40, 40] : linesD[i] ? [250, 220, 60] : centre[i] ? [255, 120, 0] : gap[i] ? [60, 120, 220] : [Math.round(S[i] * 90)].flatMap((v) => [v, v, v]); prev.rgba.set([...c, 255], i * 4); }
  review.push({ img: prev, label: 'pants: lines yellow, band blue, centre orange, belt red, shade grey' });
  console.log(`pants ${w}x${h}: body key ${bodyKey.map(Math.round)}, stripe key ${purple.map(Math.round)}, line px ${lines.reduce((s, v) => s + v, 0)}, band px ${gap.reduce((s, v) => s + v, 0)}`);
}

// ---------------- gloves (qkl_misc: Air Force 2013, white with one swoosh per glove) ----------------
{
  const big = loadStock(DONORS.gloves), { img } = await texture(big, '_GLOVESBAKED_COL'), { width: w, height: h } = img, n = w * h;
  const glove0 = new Uint8Array(n); for (let i = 0; i < n; i++) glove0[i] = lumAt(img, i) > 0.15 ? 1 : 0;
  // fill only small holes (the swooshes): the texture has a thin light frame, so the background is "enclosed" too
  const g1 = close(glove0, w, h, 2), inv = Uint8Array.from(g1, (v) => 1 - v), HC = components(inv, w, h), glove = Uint8Array.from(g1);
  for (let i = 0; i < n; i++) if (inv[i] && HC.comps[HC.label[i]].n < 4000) glove[i] = 1;
  const key = keyColour(img, pixel(img, 330, 150).slice(0, 3), { radius: 40, mask: glove });
  // the swoosh: dark ink inside the glove; its components' boxes are where a brand mark goes
  const ink0 = new Uint8Array(n); for (let i = 0; i < n; i++) ink0[i] = glove[i] && lumAt(img, i) < 0.45 ? 1 : 0;
  const IC = components(ink0, w, h), marks = IC.comps.filter((c) => c.n > 150 && c.box[2] - c.box[0] < 160 && c.box[3] - c.box[1] < 160).sort((p, q) => p.box[1] - q.box[1]);
  const ink = dilate(ink0, w, h, 2), S = new Float32Array(n), kL = lumOf(...key);
  for (let i = 0; i < n; i++) S[i] = !glove[i] ? 0 : ink[i] ? 1 : Math.min(1.99, lumAt(img, i) / kL);
  saveMask('gloves-glove.png', glove, w, h); saveShade('gloves-shade.png', S, w, h);
  boxes.gloves = { size: [w, h], key, brand: marks.map((c) => c.box), from: `${DONORS.gloves} GLOVESBAKED_COL: the Nike swoosh on the back of each glove` };
  console.log(`gloves ${w}x${h}: key ${key.map(Math.round)}, ${marks.length} brand boxes ${JSON.stringify(marks.map((c) => c.box))}`);
}

// ---------------- numbers and names ----------------
fs.mkdirSync(path.join(T, 'numbers'), { recursive: true });
const numCells = [];
for (const [style, def] of Object.entries(NUMBER_STYLES)) {
  const big = loadStock(def.from), nums = (await texture(big, '_NUMS_DECAL')).img, names = (await texture(big, '_NAME_DECAL')).img, kern = await C.loadEntry(entry(big, '_NAME'));
  const { width: w, height: h } = nums, n = w * h, op = new Uint8Array(n), edge = new Uint8Array(n);
  for (let i = 0; i < n; i++) op[i] = nums.rgba[i * 4 + 3] > 200 ? 1 : 0;
  // outline = the colour cluster that owns the glyph edges
  const nearClear = dilate(Uint8Array.from(op, (v, i) => (nums.rgba[i * 4 + 3] < 40 ? 1 : 0)), w, h, 2); for (let i = 0; i < n; i++) edge[i] = op[i] && nearClear[i] ? 1 : 0;
  const km = twoMeans(nums, op); const two = km && dist(km.light, km.dark) > 60 && Math.min(km.nLight, km.nDark) > 0.05 * (km.nLight + km.nDark);
  let fillK = km.light, outK = km.dark;
  if (two) { let eL = 0, eD = 0; for (let i = 0; i < n; i++) if (edge[i]) { const o = i * 4, c = [nums.rgba[o], nums.rgba[o + 1], nums.rgba[o + 2]]; if (dist(c, km.light) < dist(c, km.dark)) eL++; else eD++; } if (eL > eD) { fillK = km.dark; outK = km.light; } }
  // layer image: R = outline share (0 fill .. 255 outline), A = coverage
  const L = blank(w, h), v = outK.map((c, j) => c - fillK[j]), vv = v.reduce((s, c) => s + c * c, 0) || 1;
  for (let i = 0; i < n; i++) { const o = i * 4, t = two ? Math.max(0, Math.min(1, ((nums.rgba[o] - fillK[0]) * v[0] + (nums.rgba[o + 1] - fillK[1]) * v[1] + (nums.rgba[o + 2] - fillK[2]) * v[2]) / vv)) : 0; const r = Math.round(t * 255); L.rgba.set([r, r, r, nums.rgba[o + 3]], o); }
  writePng(path.join(T, 'numbers', `${style}-nums.png`), L);
  const N = blank(names.width, names.height); for (let o = 0; o < N.rgba.length; o += 4) N.rgba.set([255, 255, 255, names.rgba[o + 3]], o);
  writePng(path.join(T, 'numbers', `${style}-name.png`), N); fs.writeFileSync(path.join(T, 'numbers', `${style}-name-kerning.bin`), kern);
  boxes.numbers[style] = { from: def.from, note: def.note, hasOutline: !!two, fillKey: fillK.map(Math.round), outlineKey: two ? outK.map(Math.round) : null };
  console.log(`numbers ${style} from ${def.from}: ${two ? `fill ${fillK.map(Math.round)} outline ${outK.map(Math.round)}` : 'one colour'}`);
  const strip = blank(10 * 128, 128, [70, 70, 70, 255]);
  for (let k = 0; k < 10; k++) { const cell = resize(crop(nums, [0, k * 256, 256, (k + 1) * 256]), 128, 128); for (let o = 0; o < cell.rgba.length; o += 4) { const a = cell.rgba[o + 3] / 255; const p = (((o / 4) / 128 | 0) * strip.width + k * 128 + (o / 4) % 128) * 4; for (let j = 0; j < 3; j++) strip.rgba[p + j] = cell.rgba[o + j] * a + 70 * (1 - a); } }
  numCells.push({ img: strip, label: `${style}: ${def.from}` });
}

// ---------------- brand marks ----------------
fs.mkdirSync(path.join(T, 'brands'), { recursive: true });
{
  // Under Armour: cut from the stock Utah 2007 pants (white mark on red), as coverage
  const p = (await texture(loadStock(GEOMETRY.uaMark), '_PANTSBAKED_COL')).img, box = [680, 150, 815, 240];
  const bodyK = keyColour(p, pixel(p, 720, 300).slice(0, 3), { radius: 40 }), ink = [240, 240, 240], v = ink.map((c, j) => c - bodyK[j]), vv = v.reduce((s, c) => s + c * c, 0);
  const ua = crop(p, box); for (let o = 0; o < ua.rgba.length; o += 4) { const t = Math.max(0, Math.min(1, ((ua.rgba[o] - bodyK[0]) * v[0] + (ua.rgba[o + 1] - bodyK[1]) * v[1] + (ua.rgba[o + 2] - bodyK[2]) * v[2]) / vv)); const a = t < 0.25 ? 0 : Math.min(1, (t - 0.25) / 0.6); ua.rgba.set([255, 255, 255, Math.round(a * 255)], o); }
  writePng(path.join(T, 'brands', 'ua.png'), ua);
  const SRC = DIV.pathOrNull('simProject', 'archive', 'logos', 'brands') ?? ''; // brand marks (not in git)
  const brandSrc = process.env.D3_BRAND_ART || SRC;
  for (const [name, keepTop] of [['nike', 1], ['adidas', 0.652], ['nb', 0.70]]) {
    const f = path.join(brandSrc, `${name}.png`); if (!fs.existsSync(f)) { console.log(`brand ${name}: ${f} missing, the generator draws a placeholder`); continue; }
    const im = readPng(f), hh = Math.floor(im.height * keepTop), out = blank(im.width, hh);
    for (let i = 0; i < im.width * hh; i++) out.rgba.set([255, 255, 255, im.rgba[i * 4 + 3]], i * 4);
    writePng(path.join(T, 'brands', `${name}.png`), out);
  }
  boxes.brands = { ua: { from: `${GEOMETRY.uaMark} PANTSBAKED_COL box ${box}` }, nike: { from: 'archive/logos/brands/nike.png (Wikimedia, see its SOURCES.txt)' }, adidas: { from: 'archive/logos/brands/adidas.png, the three bars only' }, nb: { from: 'archive/logos/brands/nb.png, drawn NB monogram (see SOURCES.txt)' } };
}
// donor sheet: the stock art as extracted (what the README's provenance section refers to)
const dcells = [];
for (const [scene, suf] of [[DONORS.helmet, '_HELMETBAKED_COL'], [DONORS.helmet, '_HELMETRIDDELLBAKED_COL'], [DONORS.jersey, '_JERSEYBAKED_COL'], [DONORS.pants, '_PANTSBAKED_COL'], [GEOMETRY.helmetStripe, '_HELMETBAKED_COL'], [GEOMETRY.sleeveOhio, '_JERSEYBAKED_COL'], [GEOMETRY.sleeveSingle, '_JERSEYBAKED_COL'], [GEOMETRY.sleeveOutlined, '_JERSEYBAKED_COL'], [GEOMETRY.collar, '_JERSEYBAKED_COL'], [GEOMETRY.uaMark, '_PANTSBAKED_COL']]) {
  const im = (await texture(loadStock(scene), suf)).img, o = blank(im.width, im.height); o.rgba.set(im.rgba); for (let k = 3; k < o.rgba.length; k += 4) o.rgba[k] = 255;
  dcells.push({ img: o, label: `${scene}${suf.replace(/_/g, ' ').toLowerCase()}`.slice(0, 40), opaque: true });
}
writePng(path.join(T, 'review-donors.png'), contactSheet(dcells, { cols: 5, cw: 460, ch: 460, scale: 1 }));
// helmet finish presets: every float vector of the shell material, as the stock exemplar has it (tag v2/v3/v4 = width)
boxes.finishes = {};
for (const [finish, scene] of Object.entries(FINISHES)) {
  const big = loadStock(scene), sc = big.entries.find((e) => e.name.toUpperCase() === scene.toUpperCase()), d = Buffer.from(await C.loadEntry(sc));
  const at = d.indexOf('helmetLeftShell_mat '), end = d.indexOf('MATL', at), p = {};
  for (const nm of ['specColor', 'metalSpecColor', 'specGainPower', 'tileUV_sparkleStrength', 'reflect_ScaleOffsetFresnelNightmult', 'metalSpecGainPower_xyDay_zwNight']) {
    const q = d.indexOf(Buffer.from(`${nm} `), at); if (q < 0 || q > end) throw new Error(`${scene}: no ${nm}`);
    const tag = d.toString('latin1', q - 12, q - 8), k = { v2: 2, v3: 3, v4: 4 }[tag.slice(2)] ?? 1;
    p[nm] = [...Array(k).keys()].map((j) => +d.readFloatBE(q + nm.length + 1 + 4 * j).toFixed(4));
  }
  boxes.finishes[finish] = { from: scene, params: p };
  console.log(`finish ${finish} (${scene}): ${JSON.stringify(p)}`);
}
fs.writeFileSync(path.join(T, 'template.json'), JSON.stringify(boxes, null, 1));
writePng(path.join(T, 'review-masks.png'), contactSheet(review, { cols: 3, cw: 600, ch: 600, scale: 2 }));
writePng(path.join(T, 'review-numbers.png'), contactSheet(numCells, { cols: 1, cw: 1280, ch: 128, scale: 2 }));
console.log(`template in ${T}`);
