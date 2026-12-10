# Base installs: stock, CFBR and the FCS mod

The installer hashes the five disc archives of the user's NCAA Football 14 (sha256 of the whole file) and looks
them up in `installer/data/known-archives.json`. This page says where each hash came from and what is still missing.
Measured on 2026-11-29 on the build PC, read-only.

## What was hashed

| Where | What it is |
|---|---|
| An RPCS3 0.0.29 install | a working FCS mod install, with the FCS project's own edits on top |
| The FCS mod download | FloridaMan's FCS mod drop as downloaded (disc folder and 1.02 game data) |
| An older disc folder copy | an older build of the FCS mod |
| The hand-made D3 proof copy | same files as the RPCS3 install |
| `CFBR_PC_DISC_XB_EASY_INSTALLER_V21.pkg` | College Football Revamped V21. Not installed: the archives were hashed inside the debug pkg |
| The FCS project's console sync record of 2026-11-08 | hashes read from a PS3 over FTP (a record; the files are not on the build PC) |

## Findings

**No stock archive set exists on the build PC.** Every NCAA Football 14 copy there is the FCS mod or the FCS mod plus
project edits. The `*.stock` files the brief mentions are on a PS3 (renamed there on 2026-11-03), not on the build PC.
The only stock hash on record is `qkl_misc.ast` from the PS3 (`b1aeb971...`), and it is marked unverified.

The installer no longer needs a known base: it works on any NCAA Football 14 1.02 install (see `docs/install-steps.md`,
"Any base"). The table is used only to name the base (`--check-base`).

What differs between the bases:

| Archive | Stock | FCS mod (drop) | FCS + project edits (RPCS3 here) | CFBR V21 |
|---|---|---|---|---|
| qkl_boot.ast | not known | 86,207,654 B `7adf3714` | 86,207,654 B `1b867d75` | 86,338,966 B `9f85e4b1` |
| qkl_fe2ig.ast | not known | 3,572,993,720 B `970dce9a` (older drop: 3,572,993,056 B `38549d1f`) | 3,572,993,720 B `bfcf2936` | 3,602,527,385 B `ac0e4209` |
| qkl_interface.ast | not known | 390,458,186 B `56959cae` | 409,530,018 B `33270d35` | 376,743,255 B `4caa8f5d` |
| qkl_misc.ast | 238,393,510 B `b1aeb971` (PS3 record) | 238,393,510 B `62376cb4` | same as the drop | 238,393,522 B `883d13e3` |
| qkl_stream.ast | not known | 1,873,364,540 B `3cc70026` | same as the drop | 1,891,643,296 B `6555ca30` |

- **CFBR** changes all five archives, and four of them change size. A CFBR install is easy to tell apart.
- **The FCS mod** keeps every archive size of the stock layout except `qkl_fe2ig.ast` in newer drops (+664 bytes for
  the Pioneer League uniform lists). Its `qkl_misc.ast` has the stock size but different bytes. So size alone does not
  tell stock from FCS; the hash is needed.
- **qkl_stream.ast** is the same file in the FCS drop, in the RPCS3 install and on the PS3. Whether it is also the stock
  file is not proven. The PS3 notes say its stock archives were replaced by the FCS ones in one upload that included
  `qkl_stream.ast`, so the PS3 record cannot settle it. It is tagged `fcs` only, with a note.
- **Executables.** The disc `EBOOT.BIN` (1.00, 12,985,984 B `27fb330a`) is the same in every disc folder measured. The
  1.02 update `EBOOT.BIN` (12,972,016 B `0fe9530f`) is the same in the RPCS3 install, the FCS drop and the CFBR pkg.
  Neither mod changes the executable, which is why the patches apply under the same RPCS3 PPU hash.
- **Update DLC folder.** The FCS mod adds 13 `FCS_DLC_*` folders and an unencrypted `qkl_patch.ast` (FCS drop
  `f489832a`, the FCS project's edited copy `00f008d6`). CFBR adds `CFBR_DLC_*` folders, `UNIF001` to `UNIF016` and a
  `qkl_patch.ast.edat`. The installer does not copy `FCS_DLC_*`, `CFBR*` or a plain `qkl_patch.ast` into the D3 copy.
  It does copy other DLC entries such as `UNIF*`. Whether the stock game needs any of those is not checked.

## What the installer does with a non-stock base

It goes on. Entries built from another base are replaced whole after a check that they are the same kind of entry, art
slots that keep their size and format are replaced, and the end of the install lists what differed. Tested on the bases
in the table above (`docs/install-steps.md`).

## Adding a hash

Hash the file in full (`certutil -hashfile qkl_misc.ast SHA256` or `Get-FileHash`), then add a row to
`installer/data/known-archives.json` with its exact size, the base, `"verified": true` only if you hashed it
yourself, and a short label saying where it came from. `npm test` checks the table's shape.
