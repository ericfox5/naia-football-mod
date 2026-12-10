# NAIA build scripts

The scripts that made the NAIA roster, league data and test copy, as they were run. They are kept as a record of
the steps. Folder names were replaced by tokens, so set them before running anything:

| Token | Meaning |
|---|---|
| `${NAIA_WORK}` | the NAIA work folder (roster root, build folders, engine file, backups) |
| `${REPO}` | this repository |
| `${SIM}` | the football-sim-project checkout (the `packages/tdb` reader) |
| `${ENGINE_TOOLS}` | the engine tools folder (credits screen, award popup, NIL skip) |
| `${GAMES}` | the folder that holds the test copy of the game |
| `${HOME}`, `${DESKTOP}`, `${SCRATCH}` | your own folders |

Order after a roster rebuild:

1. `transplant-naia.mts`: NAIA teams, players and coaches into the 138-team base roster. Mascot ids keep the
   slot's stock value.
2. `generic-stadiums.mts --apply`: every home stadium on one of seven small-school stadium models.
3. `bowl-stadiums.mts --apply`: title game, conference title games and bowls (stadium rows, cities, names).
4. `stock-msid.mts --check`: stops if a mascot id is not the slot's stock value.
5. `install/install-naia.mts`: writes the roster and league template into the test copy.
6. `team-ratings-naia.mts`: the team ratings Play Now shows (TRQB ... TROV). Start a new dynasty on the test copy,
   save at week 1, run `--extract <that save's USR-DATA>`, then run it on the roster save. A team gets the game's own
   values when its depth-chart starters match the dynasty save's; otherwise the D3 rating model. Nothing else in the
   save changes.
7. `boot-roster.mts <qkl_boot.ast> <roster USR-DATA> <backup folder>`: the same roster into the game's built-in
   roster (the one Play Now and a new dynasty from DEFAULT use).

`install/` also holds the read-only checks (logos, default roster, credits, stadium report).
None of these scripts contain game data.
