# NAIA Football: an NAIA mod for NCAA Football 14 (PS3, RPCS3)

![NAIA Football](docs/img/naia-logo.png)

Turns your own copy of **NCAA Football 14 for PS3** into **NAIA Football**, a separate game with NAIA and junior college
football. Your NCAA Football 14 install and its saves are not changed.

**NAIA Football 3.0** is for RPCS3. New in 3.0: [Road to Glory](#road-to-glory), a career mode from high school to
college, with a Transfer Portal to our other mods.

![Road to Glory on the main menu](docs/img/rtg/01-menu.jpg)

## What you get

- **103 NAIA teams** in their 2026 conferences (KCAC, GPAC, Sooner, Sun, Heart, Frontier, Mid-States, Mid-South,
  Appalachian and the independents), with names, colors and logos. The seven programs that start play in 2027 are
  included. Mid-South and Appalachian play as one conference.
- **35 junior college teams** (new in 2.0): the top junior college programs in three conferences of their own
  (JUCO Central, JUCO Southeast, JUCO West), with real 2026 rosters of up to 70 players. They play in the same polls
  and the same playoff as the NAIA teams. A mixed NAIA and junior college playoff is not real; it is just for fun.
- **2026 rosters:** up to 90 players per team, taken from the schools' own athletics sites, and real head coaches
  for 96 teams. The programs that start in 2027 use the players they have published (a sprint football or
  Division III roster, or signees) and made-up players for the rest.
- **Uniforms** for every team, with alternates where the school has them, and a small-school stadium for every
  home game.
- **Dynasty:** the NAIA and junior college conferences, the polls, ten conference title games, a 12-team playoff ("NAIA First
  Round", "NAIA Playoffs") and the NAIA National Championship at Crowley ISD Multi-Purpose Stadium in Texas.
- **Road to Glory** (new in 3.0): create a player at any position, play a high school season, sign with an NAIA or
  junior college school and play his career season after season. Move him to another school, or to one of our other
  mods, through the **Transfer Portal**. See [Road to Glory](#road-to-glory).
- **NAIA Player of the Year** instead of the Heisman in the end-of-season popup, and an "NAIA POY Watch" on the ESPN
  tab, in the news and on the news ticker.
- **Create-A-Player** in Team Management, with every NAIA school and any jersey number from 0 to 99.
- **Menus:** NAIA conference logos, title, credits and loading screens, menu art and the game's icon in RPCS3.
- **Its own game:** NAIA Football has its own title id (NAIA00026) and its own saves. It can be installed next to
  [D2 Football](https://github.com/ericfox5/division-2-football-mod),
  [D3 Football](https://github.com/ericfox5/division-3-football-mod) and the [FCS mod](https://fcs-mod.online).
- **Built on 14Forever** by Fang, the engine that lets the game hold more than 126 teams. It comes with the download.

## What you need (RPCS3)

- Windows 10 or 11 and [RPCS3](https://rpcs3.net) with **NCAA Football 14 (BLUS31159)** and its **1.02 update**
  installed and working.
- The game can be unmodded or have College Football Revamped, 14Forever, the FCS mod or another mod on it. The
  installer reads only the parts of the game that mods leave alone and does not change your game. If it stops and
  says a game file is missing or changed, please open an issue.
- About 12 GB of free disk space for the game, plus about 12 GB for the data the installer downloads (about 13 GB
  from an unmodded game).

## Downloads

The [latest release](https://github.com/ericfox5/naia-football-mod/releases/latest) has:

- **NAIA.exe**: the installer. It downloads the game data itself: about 11.8 GB for a new install (13.1 GB from an
  unmodded game), about 790 MB to update 2.0.3 (about 800 MB from 2.0.1 or 2.0.2, about 840 MB from 2.0.0, about
  1.5 GB from 1.0.8). The data files are in a separate `data-` release; you do not need to download them.
- **SHA256SUMS**: the checksum of NAIA.exe.

## Install (RPCS3)

1. Download **NAIA.exe** from the
   [latest release](https://github.com/ericfox5/naia-football-mod/releases/latest).
2. Close RPCS3.
3. Double-click **NAIA.exe** and press **Next**. If Windows says "Windows protected your PC", click **More info**,
   then **Run anyway**.
4. Choose your RPCS3 folder with **Browse...** if the installer did not find it.
5. Press **Install**. It downloads the game data, checks your files and builds the game. This takes several
   minutes plus the download.
6. Press **Finish**, open RPCS3 and start **NAIA Football** from the game list.

Your NCAA Football 14 and its saves are not changed. Running NAIA.exe again repairs or finishes an install. The
downloaded files are not needed to play and may be deleted afterwards.

**Updating from 2.0:** run the new NAIA.exe; it downloads only what changed. Your 2.0 dynasties keep working in 3.0
and keep their save names, and so do your roster files. If you edited the roster file that came with NAIA Football,
the update leaves your file as it is.

**Updating from 1.0:** 2.0 and 3.0 have their own save names. Your 1.0 dynasties and roster files stay on disk, but
3.0 does not list them, so start a new dynasty. If you want to finish a 1.0 dynasty, do it before you update.

## Road to Glory

Road to Glory is the third tile on the main menu, next to Play Now and Dynasty.

| | |
|---|---|
| ![The Road to Glory screen](docs/img/rtg/09-rtg-screen.jpg) | ![Create a player and pick your high school](docs/img/rtg/02-create-player.jpg) |
| ![A high school game](docs/img/rtg/03-high-school.jpg) | ![Signing Day offers](docs/img/rtg/04-signing-day.jpg) |
| ![Playing as a punter](docs/img/rtg/05-punter.jpg) | ![Transfer Portal: Choose Your New School](docs/img/rtg/07-new-school.jpg) |
| ![Year two of a career](docs/img/rtg/08-year-two.jpg) | ![NAIA POY Watch on the ESPN tab](docs/img/rtg/10-poy-watch.jpg) |

**Start a career:**

1. On the main menu choose **Road to Glory**, then **Create New Player**.
2. Pick any position, kicker, punter and offensive line included. Under **Your School**, pick one of 64 made-up high
   schools; each has its own uniform and logo, and the preview shows your player in it.
   Kickers, punters and linemen play high school with ratings that fit the Tendency you pick here (Power, Balanced,
   Accurate; Run Block, Balanced, Pass Block), and start college with them.
3. Play your high school season. Good games earn recruiting points and scholarship offers.
4. On **Signing Day**, pick one of the NAIA or junior college schools that offered you a spot and sign.
5. Play his college career week by week: practice, play the games and reach the goals for his position. Kickers,
   punters and linemen get their own goals and earn Skill XP in practice too, and the camera stays close behind them
   from the first snap.

**Use Existing Player** starts a career as any player on any team's roster instead.

Save with **RTG SETUP > Save Road to Glory**. Road to Glory saves (`NAIA00026-RGN-...`) are separate from your
dynasties. A career carries on into the next season; between seasons the game works through the off-season on its
own, which takes about 10 to 15 minutes.

### Transfer Portal

1. After your team's last regular-season game, choose **RTG SETUP > Transfer** and pick a save slot. Your player goes
   into the transfer portal.
2. On the main menu choose **Road to Glory > Transfer Portal**. It shows the players in the portal from NAIA Football
   and from [D2 Football](https://github.com/ericfox5/division-2-football-mod),
   [D3 Football](https://github.com/ericfox5/division-3-football-mod), the [FCS mod](https://fcs-mod.online) and
   [Fang's 14Forever](https://github.com/ericfox5/fangs-14forever-football), when they are installed in the same
   RPCS3. The other mods join the portal as their Road to Glory versions come out (D2 Football 3.0, D3 Football 5.0,
   FCS 5.0 and Fang's 14Forever 2.0).
3. Pick a player. **Choose Your New School** shows his last season, his class for next season and the schools that
   offer him a spot; the School row lets you pick any other school too, and the preview shows him in its uniform.
4. Commit. His new career starts the next season at that school. His ratings are scaled by position to his new
   division, he keeps his class (a junior becomes a senior), and he takes his place on the depth chart by rating.

## Uninstall (RPCS3)

1. Delete the `NAIA Football` game folder (the installer shows where it is).
2. Delete `dev_hdd0\game\NAIA00026` in your RPCS3 folder. NAIA saves are the `NAIA00026-...` folders in
   `dev_hdd0\home\00000001\savedata`.
3. In RPCS3, right-click NAIA Football and remove it from the game list.

## Real PS3 (HEN or CFW)

There is no real-PS3 version of NAIA Football yet.

## Known limits

- Mid-South/Appalachian has no conference title game and no all-conference team (the game has room for ten title
  games). Its players can still be All-Americans.
- Junior college players stay on their team for about three seasons (the game ages them like four-year players).
- Some junior college away uniforms are placeholders in the team's own colors, because no photo of them could be
  found. The uniform picker still lists a few old stand-in parts for Iowa Western (navy) and NDSCS (red).
- The playoff has 12 teams. The real NAIA playoff has 20.
- The playoff bracket screen still says "College Football Playoff" and shows a D3 trophy, and the playoff games still
  show original bowl logos.
- NIL ratings still show on player cards. (The engine's weekly NIL pass is skipped, which makes weeks advance faster.)
- Play Now can show an original rivalry name (such as "Iron Bowl") above a matchup, and the stadium list shows
  original cities and a few original stadiums.
- Some teams' pre-game cards and playbook names are still those of the original game's team in that slot.
- In the off-season, two of the steps take two to three minutes each. The screen keeps changing while it works; let
  it finish.
- From the third season on, the game drops the oldest career stats to make room for new ones.
- Union Commonwealth and Nelson publish no positions on their rosters, so their players' positions are estimated
  from jersey numbers and sizes.
- A few helmets are plain where the school's mark could not be drawn.
- News and recruiting photos are still the game's own.
- Road to Glory: in a long career, team rosters get a little smaller each season, and the high school coin toss
  still says "College Football".

## Build from source

This repository holds the installer source, the NAIA settings and the scripts that made the NAIA data. It holds no
game files: no EA archives, no game program, no saves, no signing keys and none of the downloaded school art. A
build only works on a machine that has your own game files and the outputs of the build tools.

- `divisions/naiax138/`: the NAIA division file (conferences, names, colors, art choices, installer settings) and
  its data tables.
- `installer/`: the installer; the window installer is in `installer/wizard`.
- `tools/`: the build tools shared with D2 and D3 Football. `tools/engine/build-pack.mjs` makes the install data.
- `tools/naia/`: the scripts that made the NAIA roster, stadium table, bowl names and test copy. See
  `tools/naia/README.md`.

Copy `divisions/local.example.json` to `divisions/local.json` and set the folders of your PC. You need Node 24 and
npm.

```
npm install
DIVISION=naiax138 npm test
node tools/engine/build-pack.mjs --division naiax138 --out <folder>
node installer/build.mjs --division naiax138 --wizard --version 1.0.0 --release-dir <folder>
```

The last line writes `NAIA.exe`, `SHA256SUMS` and the data release's checksum list into `<folder>`.

## Credits

- NAIA Football is made by Eric Fox and builds on the [FCS mod](https://fcs-mod.online) project.
- Game engine: 14Forever by Fang, used and shared with his permission. 14Forever is built on College Football
  Revamped.
- The download for an unmodded game carries uniform, stadium and video work from College Football Revamped (V21);
  all credit for that work goes to the CFBR team.
- Dynasty, Road to Glory and Transfer Portal menu art by Eric Fox.
- Uniform templates by Mith, stripe template by YD, adidas WVN A1/Tiretread templates by Slab (also used for the
  Road to Glory high schools).
- Road to Glory high school wordmarks are lettered with open-license fonts (SIL Open Font License): Graduate (Eduardo
  Tunni), Black Ops One (James Grieshaber and Eben Sorkin), Anton and Bowlby One SC and Holtwood One SC (Vernon Adams),
  Bungee (David Jonathan Ross), Alfa Slab One (JM Sole), Teko (Indian Type Foundry), Rye (Sorkin Type), Racing Sans
  One (Pablo Impallari and Rodrigo Fuenzalida), Russo One (Jovanny Lemonad), Squada One (Admix Designs), Lobster and
  Kaushan Script (Pablo Impallari), Staatliches (Brian LaRossa and Erica Carras), Saira Stencil One (Omnibus-Type)
  and Mr Dafoe (Sudtipos). Only the finished pictures are in the game, no font files. The high school names and logos
  are made up.
- Title lettering: Alfa Slab One by JM Sole (SIL Open Font License). Some helmet marks are lettered with open-license
  Google Fonts: Lobster (Pablo Impallari), Bevan and Damion (Vernon Adams), Russo One (Jovanny Lemonad),
  Playball (Robert Leuschke), Mr Dafoe (Sudtipos), Yesteryear (Brian J. Bonislawsky), Pacifico (Vernon Adams) and
  Molle (Elena Albertoni). Only the finished pictures are in the game, no font files.
- Score bug nicknames: Sedgwick Ave Display by Kevin Burke and Pedro Vergani (SIL Open Font License 1.1). Only the
  finished pictures are in the game, no font files.
- Coffeyville's helmet script: painted from the open-license Seaweed Script font by Font Diner (SIL Open Font License
  1.1). Only the finished picture is in the game, no font file.
- NDSCS's chest lettering: Cinzel by Natanael Gama (SIL Open Font License 1.1). Only the finished picture is in the
  game, no font file.
- Rosters, coaches, colors and marks come from the schools' and conferences' own websites; some junior college
  uniforms were read from public photos of their games.
- Thanks to the NCAA Football 14 modding community and the RPCS3 team.

Not affiliated with or endorsed by the NAIA, the NJCAA, the CCCAA, their conferences or their member schools, or by EA.
The outfitter marks on the high school uniforms (Nike, adidas, Under Armour, New Balance, Jordan) belong to their
owners. This repository holds no game files. The installer needs your own copy of the game; the release download
adds the mod's rosters, uniforms, fields and art to a copy of it.
