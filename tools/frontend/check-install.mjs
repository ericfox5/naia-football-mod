// Installs .build/frontend/manifest.json into scratch COPIES of the D3 copy's qkl_boot.ast and qkl_interface.ast
// with the installer's own replaceSlots (installer/src/bgfa.ts), then reads every slot back and runs it again
// (must report "already"). Never touches the game: the copies go to .build/frontend/test and are deleted at the end
// unless --keep is given.
// usage: node tools/frontend/check-install.mjs [--usrdir <D3 copy USRDIR>] [--keep]
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { replaceSlots, readBigfile, slotDds, sha256 } from '../../installer/src/bgfa.ts';

import { loadDivision } from '../division/division.mjs';
const DIV = loadDivision();
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const usrdir = opt('--usrdir', DIV.usrdir('gameCopy'));
const build = DIV.buildDir('frontend'), test = path.join(build, 'test');
const man = JSON.parse(fs.readFileSync(path.join(build, 'manifest.json'), 'utf8'));
fs.mkdirSync(test, { recursive: true });
const archives = [...new Set(man.targets.map((t) => t.archive))];
for (const a of archives) { console.log('copy', a); fs.copyFileSync(path.join(usrdir, a), path.join(test, a)); }
let bad = 0;
for (const pass of [1, 2]) {
  const backupDir = path.join(test, `backup-pass${pass}`);
  for (const t of man.targets) {
    const slots = t.slots.map((s) => ({ innerHash: BigInt(`0x${s.innerHash}`), label: `${t.name} ${s.label}`, raw: fs.readFileSync(path.join(build, s.file)), usize: s.usize, ddsSha256: s.ddsSha256, originalDdsSha256: s.originalDdsSha256, acceptDds: s.acceptDds }));
    for (const s of t.slots) { const b = fs.readFileSync(path.join(build, s.file)); if (sha256(b) !== s.sha256 || b.length !== s.bytes) { console.log('MANIFEST MISMATCH', s.file); bad++; } }
    const file = path.join(test, t.archive), hash = BigInt(`0x${t.entry}`);
    const r = replaceSlots(file, hash, slots, { replaces: [...t.replaces, ...(t.alsoReplaces ?? [])], backupDir, note: t.name });
    console.log(`pass ${pass} ${t.name.padEnd(26)} ${r.status}: ${r.note}`);
    if (pass === 1 && r.status !== 'written') bad++;
    if (pass === 2 && r.status !== 'already') bad++;
    const { bytes, toc } = readBigfile(file, hash);
    for (const s of t.slots) {
      const e = toc.entries.find((x) => x.hash === BigInt(`0x${s.innerHash}`));
      if (sha256(slotDds(bytes, e)) !== s.ddsSha256) { console.log('  slot does not read back:', s.label); bad++; }
    }
  }
}
if (!args.includes('--keep')) fs.rmSync(test, { recursive: true, force: true });
console.log(bad ? `${bad} problems` : 'all targets written, read back and re-run as "already"');
process.exit(bad ? 1 : 0);
