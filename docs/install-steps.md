# What the installer does

The installer never writes to the user's NCAA Football 14. It copies the game to a new folder with its own title id
(DIII00026), puts the D3 content into the copy, and registers the copy in RPCS3. Every step can run again: what is
already in place is left alone, so running the installer a second time updates an install.

## Steps

| # | Step | Writes to | Backup |
|---|---|---|---|
| 1 | Copy the game folder | the new folder (default: `D3 Football` next to the game folder) | none needed: new files, each copied as `<name>.part` and renamed when complete |
| 2 | Copy the 1.02 update | `dev_hdd0/game/DIII00026` | as step 1 |
| 3 | Rename the copy | both copied `PARAM.SFO` files | none needed |
| 4 | League data | whole archive entries: dynasty template (`qkl_misc` `90790d429152c000`), default roster DB (`qkl_boot` `092f677e439a5110`), boot intro (`qkl_stream` `77c6ebdc8111e937`), the 126 `<SLOT>_MIXANDMATCH` uniform definitions (`qkl_fe2ig`) | original entry bytes and TOC record |
| 5 | Generic rosters | the standard-data DB (`b57b5e0ae8e74714`) in `qkl_boot` and `qkl_fe2ig`, re-keyed from 70 to 100 when needed | original entry bytes |
| 6 | Team logos | the logo bigfile in `qkl_interface` (menu TLGL and score bug 340 + TLGL) | TOC record; the old bigfile when it is overwritten |
| 7 | Conference logos | conflogos (`qkl_interface`, `qkl_fe2ig`), bowllogos (`qkl_interface`) | as step 6 |
| 8 | Front-end art | title, loading and credits screens, loading images, menu tiles, news art in `qkl_boot` / `qkl_interface` / `qkl_fe2ig` | as step 6 |
| 9 | Painted fields | 126 `<FLID>_FIELD_big` entries in `qkl_fe2ig` | original entry bytes and TOC record |
| 10 | Uniforms | `D3_DLC_*` folders in `dev_hdd0/game/DIII00026/USRDIR/DLC` | none needed: the copy's own folder |
| 11 | Roster save | `dev_hdd0/home/<user>/savedata/DIII00026-ROSTER-D3FB2026` | a save it replaces (asks first, or `--force`) |
| 12 | Launcher art | `ICON0` / `PIC0` / `PIC1` / `PIC2.PNG` of the copy | the PNG it replaces |
| 13 | Game list | `games.yml` | `games.yml.bak-d3-<stamp>` |
| 14 | Per-game settings | `config/custom_configs/config_DIII00026.yml` | `.bak-d3-<stamp>` when it existed |
| 15 | Game patches | `patches/imported_patch.yml`, `config/patch_config.yml` | `.bak-d3-<stamp>` |

Backups of steps 4 to 12 go to `%LOCALAPPDATA%\ncaa-14-d3-mod\backups\<stamp>\<step>\` with a `manifest.json` (archive,
entry, offset, length, sha256 before and after, TOC record before and after, archive length before). Nothing is
restored automatically.

## Any base

The payload was built from the FCS-mod archives. The installer works on any NCAA Football 14 1.02 base and lists at
the end what differed:

- **Whole entries** (steps 4 and 9) are complete replacements. When an entry is not one of the originals the payload
  was made for, it is replaced whole anyway, after a check that it is the same kind of entry: a database for a
  database, a compressed XML for a uniform definition, a field bigfile with a `<FLID>FIELD_COL` texture of the expected
  size and format for a field. An entry that fails the check is left alone and listed.
- **Art slots** (steps 6 to 8) are found by inner hash. Any content is replaced as long as the slot keeps the same size
  and DXT format; a slot of another size or format, or one this game does not have, is skipped and listed.
- **Generic rosters** (step 5): the 100-player patches need the generic teams' stored rosters keyed at 100. The FCS
  project's own install has that; the FCS mod download, CFBR and stock keep 70, and step 5 re-keys them in the copy.
- **Launcher art** (step 12): any PNG in place is replaced (backed up).
- **The update executable** must be the 1.02 EBOOT the game patches are made for; another one is listed (RPCS3 would
  not apply the patches).
- **DLC of other mods** is not copied: `FCS_DLC_*`, `CFBR*`, a plain or encrypted `qkl_patch.ast` (their score bug and
  team art). The D3 copy runs without them, as the test copy does.
- **Space:** `qkl_fe2ig.ast` uses 4-byte offsets. Before writing fields, step 9 checks on the real archive size that
  everything it may append still starts below 4 GiB (CFBR's archive is larger than the FCS mod's).

`docs/base-installs.md` has the archive hashes of the bases measured so far.

## The payload

Steps 4 to 12 each read `installer/payload/<step>/manifest.json`, which lists every file and its hash; the installer
checks each hash before it writes anything. `npm run gather` fills the folders from the other tools' outputs
(`installer/payload-sources.json`). They are not committed. `npm run build` packs the small ones into the exe and the
uniforms and fields into `D3-Football-data.zip`, which the exe reads from next to itself (or `--data <zip or folder>`).

## Open issues

- Score bug team names and colors: in the FCS build they live in the DLC `qkl_patch.ast` that the copy does not carry;
  not done.
- Whether the game reads `D3_DLC_*` folders and which archive copy of some art it reads were checked on the test copy
  only.
- No stock NCAA Football 14 copy was available: the stock path is tested only through the any-base logic on other bases.
