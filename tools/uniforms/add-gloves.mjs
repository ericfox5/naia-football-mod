// Adds glove parts to a finished set's MixAndMatch XML (a set this generator did not make, e.g. the William Paterson
// port), so no official falls through to another definition's gloves. Reads the XML, builds one stock-based glove
// bigfile per colour, and writes the gloves plus a patched XML copy to --out (the original set is not touched).
//   node add-gloves.mjs <set XML> --slot OLDDOM --brand ua --gloves "#FF7500:Home,#F4F4F6:Away,#161618:Black" --out <dir>
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { buildGloves, partName, colourName, TITLE } from './d3-uniforms.mjs'; import { DONORS } from './src/donors.mjs'; import { hexToRgb } from './src/img.mjs';
const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const xmlFile = args[0], slot = arg('--slot').toUpperCase(), out = arg('--out'), brand = arg('--brand') || 'other';
const gloves = arg('--gloves').split(',').map((g) => { const [hex, ...offs] = g.split(':'); return { colour: hexToRgb(hex), officials: offs }; });
let x = fs.readFileSync(xmlFile, 'latin1'); if (/type="gloves"/.test(x)) { console.log(`${xmlFile} already has glove parts`); process.exit(0); }
const declared = [...x.matchAll(/<officialType name="([^"]+)"/g)].map((m) => m[1]), covered = gloves.flatMap((g) => g.officials);
const missing = declared.filter((o) => !covered.includes(o)); if (missing.length) throw new Error(`officials without gloves: ${missing.join(', ')}`);
const s = { slot, brand, P: gloves[0].colour, S: null, X: null }, taken = new Set(), parts = [], manifest = {};
fs.mkdirSync(out, { recursive: true });
for (const g of gloves) {
  const name = partName(slot, 'GLOVES', DONORS.gloves, g.colour, taken), r = await buildGloves(s, g.colour, name);
  fs.writeFileSync(path.join(out, `${name}_big.ast`), r.bytes); manifest[`${name}_big.ast`] = createHash('sha1').update(r.bytes).digest('hex');
  parts.push([`  <part name="${TITLE[colourName(g.colour)]}" type="gloves">`, `    <bigfile name="${name}_big"/>`, `    <scene name="${name}"/>`, ...g.officials.map((o) => `    <official name="${o}"/>`), '  </part>'].join('\n'));
}
const nl = x.includes('\r\n') ? '\r\n' : '\n'; x = x.replace('</root>', parts.join(nl).replace(/\n/g, nl) + nl + '</root>');
const xo = path.join(out, path.basename(xmlFile)); fs.writeFileSync(xo, x, 'latin1'); manifest[path.basename(xmlFile)] = createHash('sha1').update(Buffer.from(x, 'latin1')).digest('hex');
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(`${Object.keys(manifest).length - 1} glove bigfiles + patched ${path.basename(xmlFile)} in ${out}`);
