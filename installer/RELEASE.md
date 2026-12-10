# Making a release

A release of an engine build (D2, FCS, NAIA; any division with an `install` block in its `division.json`) is
**one file for the player** and one data release the exe downloads from.

## What goes where

Two releases in the mod's GitHub repo:

| Release | Tag | Files | Who downloads it |
| --- | --- | --- | --- |
| the release players see | `v<version>` (for example `v2.0.3`) | `<Name>.exe`, `SHA256SUMS` | the player |
| the data release | `data-<version>` | the data files `<Name>-Football-data.001` ..., every update pack file, `SHA256SUMS` | the exe |

| Mod | The one file | Repo |
| --- | --- | --- |
| D2 Football | `D2.exe` | `division-2-football-mod` |
| FCS Football | `FCS.exe` | `fcs-mod-companion` |
| NAIA Football | `NAIA.exe` | the NAIA mod's repo (`identity.repo` in its `division.json`) |
| D3 Football | `D3.exe` and its data zip (the old layout, until D3 has an `install` block) | `division-3-football-mod` |

The exe knows the data release's tag and every file's size and SHA-256 from build time, so:

- **Upload the data release first**, and publish it, before the release with the exe. An exe whose data release
  is not there yet stops with "not found".
- **Never change or replace a file in a data release** once an exe that names it is out. A changed file fails the
  check on every player's PC. New data means a new version, a new `data-<version>` tag and a new exe.
- An old data release must stay as long as its exe may still be in use. Old exes keep working with it.
- Mark the data release as a **pre-release**, so the release with the exe stays the one players land on. Its
  description is this one sentence: "Downloaded by the installer. You do not need these files."
- GitHub allows up to 2 GB per release file; the data is already cut into parts under that size.

A division without an `install` block is still built the old way (exe plus a data zip in one release).

## Build steps

From the repo root. `<rel>` is the folder `tools/engine/build-pack.mjs` wrote the full data to
(`engine.delta.json` and the data parts); `<upd>` is a folder `make-delta.mjs` wrote a small update pack to (an
`engine.delta.json` with an `update` block, and its data file).

```
npm test
node installer/build.mjs --division d2x160 --wizard --version 2.0.3 --release-dir <rel> --update <upd>
```

- `--update <folder>` may be given several times (one pack per earlier version, or one pack for several). Each
  pack is checked against the full data: every file it writes must end as the file of the full install. The
  installer offers a pack only to an install it fits, and the smallest one that fits.
- `--repo <owner/name>` when the repo is not the default (the owner of this repo + the division's
  `identity.repo`). `--data-tag <tag>` when the data release has another tag than `data-<version>`;
  `--update-tag <tag>` when the update packs are in another release than the data.
- A new exe for unchanged data (an installer fix): build with the new `--version` and `--data-tag data-<the
  version the data was uploaded as>`. Only the exe is uploaded.
- `--no-download` builds the earlier kind of exe, which expects the data files next to it. A `--release-dir` whose
  `engine.delta.json` has an `update` block still builds the separate update exe, as before.

The build prints the download address it baked in, and writes into `<rel>`:

- `<Name>.exe` and `SHA256SUMS`: the files of release `v<version>`;
- `data-release/SHA256SUMS`: the checksum list of the data release;
- `release-layout.json`: every file of both releases and the folder it is in.

Then, by hand:

1. Create release `data-<version>` as a pre-release with the description "Downloaded by the installer. You do not
   need these files.", upload the data parts, the update pack files and `data-release/SHA256SUMS`, and publish it.
2. On a PC, start the new exe, choose a fresh install into a test RPCS3, and let it download. Do the same once
   with an earlier version installed ("Yes, update my install").
3. Create release `v<version>` with the exe and `SHA256SUMS`, and publish it.

## Testing without GitHub

`node installer/build.mjs ... --test-source --out-dir <scratch folder>` builds `<Name>-TEST.exe`, which may be
pointed at a server on the same PC with `INSTALLER_TEST_SOURCE=http://127.0.0.1:<port>` (see
`test/download-server.ts`). It is never a release file. `--out-dir` keeps the build out of `installer/dist`.
