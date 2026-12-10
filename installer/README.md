# The installer

One program per mod: `D2.exe`, `FCS.exe`, `NAIA.exe`, `D3.exe`. A player downloads that one file and starts it.
It is a window (a wizard) when it is started by double-click and a command-line installer when it is started with
arguments. Both are the same code: the wizard runs the command-line installer and shows what it prints.

## What the player does

1. Download the one file from the mod's release page (for example `D2.exe`) and start it.
2. **Welcome.** Says what the installer does, and that it downloads the game data from GitHub.
3. **New or update.** "Do you already have D2 Football installed?"
   - *No, this is a fresh install*: the installer downloads the whole game data (about 7 GB) and installs the mod.
   - *Yes, update my install*: the installer downloads only what changed since the installed version.
   The installer looks at the computer first and picks the answer it found. A wrong answer does no harm: the next
   page checks it and asks before doing anything else (an install that is already there is offered an update; an
   update with nothing installed is offered a fresh install; an install that is too old or damaged for a small
   update is offered a repair, which downloads the whole data and writes again every file that is not current).
4. **Destination.** The RPCS3 folder, the folder for the mod, and the download folder. The download folder is
   a folder named "<mod> download" (for example "D2 Football download") on the Desktop, unless the player picks
   another one; when the Desktop cannot be written it is the folder the exe is in. The page shows the disk space
   needed, download included. FCS Football is installed in the place of the FCS mod, so it has no folder field
   for the mod; it has the optional field for an online league join code instead. The other mods have no league.
5. **Install.** First the download, with a progress bar, speed and time left. It can be stopped: what was
   downloaded is kept and the next run continues from there. Nothing is installed or changed before every file is
   complete and checked. Then the install steps as before.
6. **Finish.** Says where the downloaded files are. They are not needed to play and may be deleted.

No internet at install time: put the data files (from the mod's data release, see RELEASE.md) in the folder the exe
is in, or pick their folder as the download folder. The installer looks in the download folder and next to the
exe; files that are there and correct are used, and nothing is downloaded again.

## How the download works (src/download.ts)

- The exe carries a list (`generated/download.json`, written by build.mjs) with, for the full data and for every
  update pack: the release tag, and each file's name, size and SHA-256. Nothing is asked of a server to find out
  what to download.
- Files come from `https://github.com/<owner>/<repo>/releases/download/<tag>/<file>`. GitHub answers with a
  redirect to its file store. The installer follows a redirect only to `github.com`,
  `objects.githubusercontent.com` or `release-assets.githubusercontent.com`, only over HTTPS, and stops on any
  other address.
- It sends nothing about the player or the computer: a fixed `User-Agent: installer`, no cookies, no query
  strings of its own, no statistics.
- A file is written as `<name>.part`, continued with a Range request after an interruption, retried with a
  growing wait (8 tries per file, the count starts again whenever new bytes arrive), and renamed to its real name
  only when its size and SHA-256 match the list. A file that is damaged twice in a row stops the installer.
- Downloaded files are data for the installer's own steps. Nothing that is downloaded is ever run.
- An update is chosen from what is on the disk, not from a version number: a pack fits when every file it does
  not write is already the current one. The first install step checks that again with SHA-256 over the whole
  install and refuses, with nothing written, when a file is not what it should be. Saves are never part of that
  check and are never replaced.

Command line: `--download` allows the download (without it the installer says what is missing and stops);
`--update` asks for the small update only; `--data <folder>` is the download folder (without it: the Desktop
folder described above). `--dry-run` prints
`NOTE: update: ...` and `NOTE: download: ...` lines and contacts nothing.

## Source

| Path | What |
| --- | --- |
| `src/main.ts` | the command-line installer: checks, plan, download, steps |
| `src/engine.ts`, `src/delta.ts` | the install steps of an engine build, from a list of files and how to make them |
| `src/download.ts` | the download list, the downloader, the choice of an update pack |
| `src/wizard.ts` | the wizard's pages and texts for this installer |
| `wizard/host.ts`, `wizard/shell/` | the window (WPF) and the part that talks to it |
| `build.mjs` | builds the exe and the release folder |
| `test/` | `npm test` (from the repo root) |

## Tests

`npm test` runs everything in `installer/test`. `download.test.ts` and `single-file.test.ts` run the downloader
and a whole fresh install, update, repair and offline install against a small stand-in for GitHub on 127.0.0.1
(`test/download-server.ts`); they never contact GitHub. `single-file.test.ts` runs D2 Football (a separate game), NAIA
Football (no league anywhere) and FCS Football (in place, offline and with a made-up join code handed to a stand-in
for the league part; no league server or site is contacted).

The installer can be pointed at such a local server only with `INSTALLER_TEST_SOURCE=http://127.0.0.1:<port>`, and
only when it runs from source or was built with `build.mjs --test-source` (the exe is then named `<name>-TEST.exe`
and is not copied to a release folder). A normal build has that switch compiled out. The same holds for
`INSTALLER_TEST_DESKTOP=<folder>`, which stands in for the Desktop in a test.
