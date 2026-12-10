// check-logos.mts: read back the team-logo bigfile of the NAIA test copy. For every team row of the roster save: is its
// logo slot (TLGL) the Edit Player placeholder (= slot 119), blank, or its own art? Read only.
//   npx tsx ${NAIA_WORK}/install/check-logos.mts
import fs from 'node:fs'; import { createRequire } from 'node:module';
import { parseTdb } from 'file:///${SIM}/packages/tdb/src/index.ts';
import { readBigfile, parseToc, slotDds, sha256 } from 'file:///${REPO}/installer/src/bgfa.ts';
const req = createRequire(import.meta.url); const C = req('${REPO}/tools/uniforms/src/codec.cjs');
const USR = '${GAMES}/NAIA Football 138/NAIA Football 138/PS3_GAME/USRDIR', R = '${NAIA_WORK}/Rosters/naia-2026';
const T: any = (parseTdb(new Uint8Array(fs.readFileSync(`${R}/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA`))) as any).table('TEAM');
const slot = new Map(fs.readFileSync(`${R}/control/slots.csv`, 'utf8').trim().split(/\r?\n/).slice(1).map((l) => { const c = l.split(','); return [Number(c[1]), c[0]!] as [number, string]; }));
for (const [ast, offs] of [['qkl_interface.ast', [0, 340, 680]], ['qkl_fe2ig.ast', [0, 340, 680]]] as const) {
  const big = Buffer.from(readBigfile(`${USR}/${ast}`, 0x094ba24caa97c28dn).bytes); const toc = parseToc(big); const ref = sha256(slotDds(big, toc.entries.find((e: any) => Number(e.hash & 0xffffffffn) === 119)!));
  const seen = new Map<string, string>(); const n = { own: 0, blank: 0, placeholder: 0, shared: 0 }; const bad: string[] = [];
  for (let i = 0; i < T.recordCount; i++) { if (Number(T.get(i, 'TTYP')) !== 0) continue; const name = slot.get(Number(T.get(i, 'TGID'))) ?? String(T.get(i, 'TDNA')); const tlgl = Number(T.get(i, 'TLGL'));
    for (const o of offs) { const rec = toc.entries.find((e: any) => Number(e.hash & 0xffffffffn) === o + tlgl); if (!rec) { bad.push(`${name} +${o}: no slot id ${o + tlgl}`); continue; } const d = slotDds(big, rec); const h = sha256(d); const t = C.fromDDS(new Uint8Array(d)); const px = C.decodeDXT(t.data, t.width, t.height, t.fourcc); let a = 0; for (let k = 3; k < px.length; k += 4) a += px[k] ? 1 : 0;
      const open = name.startsWith('Open Slot') || name === 'Nelson';
      if (h === ref) { n.placeholder++; bad.push(`${name} +${o} (TLGL ${tlgl}) = placeholder`); }
      else if (a === 0) { n.blank++; if (!open) bad.push(`${name} +${o} blank`); }
      else { if (open) bad.push(`${name} +${o} has art`); if (o === 0) { if (seen.has(h)) { n.shared++; bad.push(`${name} shares art with ${seen.get(h)}`); } else seen.set(h, name); } n.own++; } } }
  console.log(ast, toc.entries.length, 'slots', JSON.stringify(n), bad.length ? '\n  ' + bad.slice(0, 40).join('\n  ') : 'all as expected');
}
