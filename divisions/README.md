# Divisions

Everything that makes a build "Division III" lives in one folder, `divisions/d3/`. The tools in this repo (league,
uniforms, fields, conference art, front end, launcher, intro, installer) and the roster tools read it. To build another
division, add a folder next to it and run the same tools with that division selected.

## Picking the division

Every tool takes the division in the same way, in this order:

1. `--division <key>` on the command line
2. the `DIVISION` environment variable
3. `d3`

`<key>` is the folder name under `divisions/`. Loaders: `tools/division/division.mjs` (Node and TypeScript),
`tools/division/division.py` (Python), `installer/src/division.ts` (the installer; `installer/build.mjs` puts the
chosen division's identity into the exe).

## Files of a division

```
divisions/<key>/
  division.json            the config (below)
  data/
    abbreviations.csv      team, abbr                 TEAM.TSNA, 2-4 characters, each used once       REQUIRED, one row per team
    state-regions.csv      state, region              NE / MW / NW / SE / SW: which high-school       REQUIRED, every state in the team list
                                                      stadium models a state's teams get
    short-names.csv        team, field, value         shorter TDNA (22 bytes) / TLNA (17 bytes) names
    end-zone.csv           kind, key, text            end-zone words that do not fit 15 characters
    spare-fields.csv       flid, spare, note          field ids that cannot be painted -> a spare id
                                                      (keyed by the slot's old field id: copy D3's)
    stadium-names.csv      team, stadium              stadium names fixed by hand
    massey-names.csv       team, massey, absent_note  Massey short names; teams Massey does not list
    stats-names.csv        team, ncaa, massey, note   NCAA.com team slugs that do not match by name
    real-player-names.csv  name, note                 real players the staff-name check would flag
    uniform-overrides.csv  team, column, value, reason      corrections to the mapped uniform CSV
    uniform-custom-sets.csv                           hand-designed uniform rows (replace the mapping)
    helmet-logos.csv       team, file, ...            real helmet marks instead of block text
    helmet-finish.csv      team, finish, evidence     metallic / chrome / matte helmets
divisions/local.json       machine paths of this PC (not in git; copy local.example.json)
```

Only the two marked files are required. Every other table may be missing or empty. Lines starting with `#` are
comments. Paths inside the CSVs use `${ROSTER}` (the division's roster folder), `${SIM}` (football-sim-project) and
`${REPO}`, never a full local path.

## division.json

| Block | What it holds |
|---|---|
| `identity` | Title id (4 letters + 5 digits), title, the wording drawn into art (`wordLong` "DIVISION III", `wordShort` "D3", `wordSentence` "Division III"), `teamClassText` (TEAM.TMCC), save names (`control`, `roster`, and the 7-character `rosterListName`), DLC folder prefix, backup tag, installer exe / bundle / data folder / data zip names, repo name, tool names, and `uniformYear` (the year token in generated uniform part names: D3 2030, D2 2031; it must clash with no stock, FCS or other division's part). |
| `paths` | `roster` (the division's roster folder), `simProject`, `build` (one folder per component), `gameCopy` (the installed copy of this mod), `baseGame` (the NCAA 14 the copy is made from), `modDrop` (the archives the art originals are read from), `rpcs3`, `baseSave` (the roster save the league is built on), `researchSaves` (optional). |
| `files` | File names inside the roster folder: team list, uniform research, logo list, hosts file, generated uniform CSV, conference logo folder. |
| `conferences` | The one conference list: `key`, `name` (exactly as `selected_as` in the team list), `cnam` (CONF.CNAM, 20 bytes), `short` (DLC folder name part), `logo` (file name in the conference logo folder), optional `logoOnWhite`, `patchMode` (jersey patch: `ink`, `silhouette`, or `light` for a mark whose letters are the light part, e.g. Gulf South), `aliases` (further `selected_as` values that mean this conference: Division II seats its independent, Northeastern State, in the MIAA this way). Order = strength order; art follows it. |
| `atLarge` | Optional. The group of teams picked outside whole conferences. Leave the block out when there is none. |
| `layouts` | `default` names the layout in use. A layout lists conference slots: `cgid`, `members` (conference keys; two members share the slot as divisions and each needs a `dgid` of that CGID), `cnam` for a shared slot, `style` (schedule style), `largerLogo` (the conference whose logo stands for a shared slot in the "larger" art choice). A member may also name one of its conference's own divisions (`"division": "East"`, matched against `division=East` in the team's notes), so one conference fills both divisions of its slot (Division II: PSAC, NSIC). |
| `unusedSlots` | What real team slots without a team become (see below). |
| `sources` | NCAA.com stats hub path, Massey page id, the poll columns of the team list and their name. |
| `ratings` | The rating scale of the roster build. |
| `ported` | Optional. Finished teams brought in from elsewhere: fixed slot (`csat`), `uniforms: "skip"`, `archiveXml`. |
| `payload` | Optional. Extras for the installer payload: ready logo DDS files, extra uniform sets, which steps ship in the data zip. |
| `fieldSamples` | Optional. Teams on the field contact sheet. |
| `frontend` | Optional art choices: title-screen stickers, featured teams, the second league card, menu tiles, intro tiles per row, intro quality, news grid columns. |

Tokens in `paths`: `${REPO}`, `${DESKTOP}` (the folder the repo sits in), `${HOME}`, `${LOCALAPPDATA}`, any
environment variable, and the `vars` of `divisions/local.json`. A relative path is inside the repo.

## Keeping two divisions apart

- **Build folders.** `paths.build` gives each component its folder. Division III keeps the layout it always had
  (`.build/uniforms/d3`, `.build/fields`, `.build/conference`, `.build/frontend`). A new division must use its own,
  for example `.build/d2/fields`. `build.uniforms` (extracted stock art, donor templates, masks) may be shared: it is
  the same for every division made from the same game.
- **Roster folder.** One folder per division (`FCS/Rosters/d3-2026`, `d2-2026`).
- **Installer payload.** `installer/payload` and `installer/dist` hold one division at a time. Run `npm run gather`
  and `npm run build` again after switching `DIVISION`.
- **A test build that must not touch the real output:** set `DIVISION_BUILD_<NAME>` (for example
  `DIVISION_BUILD_FRONTEND=C:/tmp/fe`) to redirect one build folder.

## Counts and layouts

Nothing counts teams or conferences by hand. What adapts, and the rule when something does not fit (each one is
printed as `layout rule: ...` when it applies):

| Art | Rule |
|---|---|
| Loading cards (16 slots) | One card per conference in list order, then the at-large card, `league-1`, `league-2`. Too many: dropped in this order: `league-2`, the at-large card, conference cards from the end of the list. Too few: more league mosaics fill the free slots. |
| Featured banners (16 slots) | `frontend.featuredFirst`, then the best teams by Massey rating. |
| Menu tiles (8 slots) | `frontend.menuTiles`; a slot without a team gets the best-rated team not yet on a tile. |
| Title-screen stickers (2 places) | `frontend.titleStickers`; without it the first two teams of the list. |
| Launcher conference row | One row; the cards shrink from 96 px when the row would be too wide. |
| Intro conference tiles | Rows of `introTilesPerRow`; with more than two rows' worth, two wider rows of smaller tiles. |
| News conference grid | Rows of `newsGridColumns`. |

## Fewer than 126 teams

The game has 126 real team slots and all of them must hold something. When the team list is shorter, the slots left
over become **filler rows**, as set in `unusedSlots`:

- named `<name> 1`, `<name> 2` ... with abbreviation `<abbr>1` ..., grey colours;
- placed on the conference slot `unusedSlots.cgid`, which is treated like the at-large slot: no schedule style and
  no SCRT rows, so they are in no conference schedule (use CGID 5, the game's Independents slot, unless the layout
  uses it for a real conference);
- ranked last in both polls and last in the menu order;
- listed in `control/filler-slots.csv`. They are not in `slots.csv`, so no uniform, field, logo or roster work is
  done for them: they keep the base save's stadium row, art and players.

`verify` and `template-verify` check all of this. Division III fills all 126 slots and has no filler rows.
**Not tested in game:** filler rows still show in team-select lists. Hiding them completely would need a team type
other than 0, which is unproven.

## Roster tools

The roster tools are not in this repo. They sit in `FCS/Rosters/d3-2026/tools` and serve every division:

1. Create the division's roster folder next to `d3-2026` (for example `d2-2026`) with the same sub folders
   (`research`, `logos`, `config` ...).
2. `node tools/division/sync-roster.mjs --division <key>` writes `<roster folder>/division.json`: the save names,
   file names, stats hub, Massey id, poll columns, rating scale and name tables the roster tools need. Run it again
   after every change to the division config.
3. `DIVISION_ROOT=<roster folder> bash <d3-2026>/tools/rebuild-90.sh` builds that division's roster.
   Without `DIVISION_ROOT` the tools build Division III.

## Adding a division: what to supply

1. `divisions/<key>/division.json`: copy `d3/division.json` and change
   - all of `identity`;
   - `paths.roster`, every folder in `paths.build`, `paths.gameCopy`;
   - `files` (the research file names);
   - `conferences`, `atLarge` (or remove it), `layouts`, `unusedSlots`;
   - `sources`, `ratings`;
   - `ported`, `payload`, `fieldSamples`, `frontend`: remove what does not apply.
2. `data/abbreviations.csv` and `data/state-regions.csv`; copy `spare-fields.csv` from `d3`; add the other tables as
   the builds ask for them (each tool stops with the team name when a row is missing).
3. In the roster folder: the team list (`team, nickname, conference, city, state, record_2026, <poll columns>,
   primary_hex, secondary_hex, site_domain, site_platform, selected_as, notes` with `strength=` in the notes), the
   uniform research CSV, the logo CSV, `logos/` and `logos/conf/<logo>.png`.
4. An RPCS3 patch entry for the new title id is made by the installer from `identity.titleId`; nothing to add.
5. Build in the D3 order: league (`cli.ts build`, `template`, `boot-stadiums`), rosters, uniforms (`map-research`,
   `d3-uniforms.mjs`, `build-archive-xml`), fields, conference art, front end, launcher, intro, then
   `npm run gather` and `npm run build`.

## What is still Division III only

- `tools/xpr` (the William Paterson port) and the `research` scripts under `tools/fields`, `tools/frontend` and
  `tools/conference`: one-off work with fixed paths.
- `league research` prints a line about Saint Francis's old slot.
- File names that carry "d3" but hold nothing division-specific: `tools/uniforms/d3-uniforms.mjs`,
  `d3_strength.py` in the roster tools.
- `README.md`, `docs/` and the installer's source comments describe Division III.
