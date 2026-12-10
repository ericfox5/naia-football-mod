// Build guard: a release file must not name the build PC's folders or user. A Node single executable keeps the path
// its "main" script was given in the SEA config (it shows in every stack trace), which is how D3 Football 1.0.1's exes
// came to carry the build PC's home folder. Checked here, in ASCII and in UTF-16LE, in any letter case:
//   - this PC's home folder (os.homedir()) and user name (os.userInfo().username; skipped when shorter than 4
//     letters, which would match by chance)
//     With { user: false } (large compressed data files) the user name is not looked for on its own: a few random
//     bytes in gigabytes of data can spell it by chance. The home folder, which holds it, is still looked for.
//   - "C:\Users\" and "OneDrive"
//   - any extra strings the build passes (its own folder)
//   node installer/leak-guard.mjs <file>...     checks files by hand; exit code 1 when anything is found
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function leakNeedles(extra = [], { user: withUser = true } = {}) {
  let user = ''; try { user = os.userInfo().username; } catch { /* no user name */ }
  const words = [os.homedir(), 'C:\\Users\\', 'OneDrive', withUser && user.length >= 4 ? user : '', ...extra.filter((x) => x && x.length >= 8)].filter(Boolean);
  const out = [];
  for (const w of new Set(words.map((x) => x.toLowerCase()))) { out.push({ word: w, enc: 'ascii', bytes: Buffer.from(w, 'latin1') }); out.push({ word: w, enc: 'utf16le', bytes: Buffer.from(w, 'utf16le') }); }
  return out;
}
const lowerAscii = (b) => { for (let i = 0; i < b.length; i++) { const c = b[i]; if (c >= 65 && c <= 90) b[i] = c + 32; } return b; };

/** Every place in `file` where one of the needles occurs: [{ word, enc, offset }]. Reads the file in pieces. */
export function findLeaks(file, extra = [], opts = {}) {
  const needles = leakNeedles(extra, opts), keep = Math.max(...needles.map((n) => n.bytes.length)) - 1, CH = 16 << 20;
  const hits = [], fd = fs.openSync(file, 'r'), buf = Buffer.alloc(CH + keep);
  try {
    let carry = 0, base = 0; // base: file offset of buf[0]
    for (;;) {
      const n = fs.readSync(fd, buf, carry, CH, null); if (n <= 0) break;
      const view = lowerAscii(buf.subarray(0, carry + n));
      for (const nd of needles) for (let i = view.indexOf(nd.bytes); i >= 0; i = view.indexOf(nd.bytes, i + 1)) if (i + nd.bytes.length > carry) hits.push({ word: nd.word, enc: nd.enc, offset: base + i });
      const k = Math.min(keep, carry + n); buf.copy(buf, 0, carry + n - k, carry + n); base += carry + n - k; carry = k;
    }
  } finally { fs.closeSync(fd); }
  return hits;
}

/** Throws (the build stops) when any file names this PC's folders or user. */
export function assertNoLeaks(files, extra = [], opts = {}) {
  const bad = [];
  for (const f of files) { const h = findLeaks(f, extra, opts); if (h.length) bad.push(`${path.basename(f)}: ${h.slice(0, 5).map((x) => `"${x.word}" (${x.enc}) at ${x.offset}`).join(', ')}${h.length > 5 ? ` and ${h.length - 5} more` : ''}`); }
  if (bad.length) throw new Error(`release files name this PC's folders or user:\n  ${bad.join('\n  ')}`);
  console.log(`leak check: ${files.map((f) => path.basename(f)).join(', ')}: no home folder, ${opts.user === false ? '' : 'user name, '}C:\\Users\\ or OneDrive`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let bad = 0;
  for (const f of process.argv.slice(2)) { const h = findLeaks(f); bad += h.length; console.log(`${h.length ? 'FOUND' : 'clean'} ${f}${h.length ? `: ${h.slice(0, 5).map((x) => `"${x.word}" (${x.enc}) at ${x.offset}`).join(', ')}` : ''}`); }
  process.exitCode = bad ? 1 : 0;
}
