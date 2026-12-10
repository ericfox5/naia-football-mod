#!/bin/bash
# install-art-naia.sh: all NAIA art into the NAIA Football 138 TEST copy (disc folder + staged update folder on C:).
# Pure file work, no RPCS3 folder is written. Run after make-test-copy-naia.sh and install-naia.mts. Git Bash.
#   bash install-art-naia.sh [step ...]     steps: lists packs logos fields conference screens scorebug   (default: all, in this order)
# Every step can be run again; each tool keeps its own backup of what it replaces.
set -e
ROOT="${GAMES}/NAIA Football 138"; USR="${GAMES}/NAIA Football 138/NAIA Football 138/PS3_GAME/USRDIR"; UPD="$ROOT/update-NAIA00026"
REPO="${REPO}"; SIM="${SIM}"; ENG="${ENGINE_TOOLS}"
N="${NAIA_WORK}"; R="$N/Rosters/naia-2026"; B="$N/build"; SAVE="$R/out/BLUS31159-ROSTER-NAIAFB138/USR-DATA"; export DIVISION=naiax138
[ -f "$USR/qkl_fe2ig.ast" ] && [ -f "$SAVE" ] || { echo "no test copy or no roster save"; exit 1; }
for a in qkl_fe2ig.ast qkl_interface.ast qkl_boot.ast; do [ "$(stat -c %h "$USR/$a")" = 1 ] || { echo "$a is hard-linked"; exit 1; }; done
steps="${*:-lists packs logos fields conference screens scorebug}"
for s in $steps; do echo "=== $s"; case "$s" in
  lists)       # each slot's archive uniform list = our DLC list (the picker reads the archive's)
    (cd "$REPO/tools/uniforms" && node build-archive-xml.mjs --division naiax138 --out-dir "$B/uniforms/run/out" --base "$USR" --copy "$USR" | tail -3)
    (cd "$SIM" && AXDIR="$B/uniforms/archive-xml" npx tsx "$ENG/install-archive-xml.mts" "${USR%/PS3_GAME/USRDIR}" naia) ;;
  packs)       # the uniform files themselves: loose DLC folders of the game-data folder
    new=0; for d in "$B"/uniforms/run/out/NAIA_DLC_*/; do pk=$(basename "$d"); mkdir -p "$UPD/USRDIR/DLC/$pk"
      for f in "$d"*; do t="$UPD/USRDIR/DLC/$pk/$(basename "$f")"; if ! cmp -s "$f" "$t"; then cp "$f" "$t"; new=$((new+1)); fi; done; done
    echo "uniform files copied: $new; in the staged DLC: $(find "$UPD/USRDIR/DLC" -type f | wc -l)" ;;
  logos)       # logos into the menu library (qkl_interface, all three sets), then the in-game library (qkl_fe2ig: sparse, so it is
               # written BY SLOT ID from the menu library, in its own space, never appended: the archive is over 4 GiB), then the Edit Player placeholder
    (cd "$SIM" && npx tsx "$N/install/install-art-naia.mts" logos-csv \
      && ARCHIVE=qkl_interface.ast SLOTS=0,340,680 npx tsx "$ENG/logos-any.mts" "$USR" "$SAVE" "$R/logos-patch" "$R/logos-patch/_install.csv" \
      && mkdir -p "$B/logosweep" && npx tsx ${SCRATCH}/logosweep/fixfe2ig.mts "$USR/qkl_fe2ig.ast" "$USR/qkl_interface.ast" "$SAVE" "$B/logosweep/lib.bin" "$B/logosweep/fix.tsv" \
      && npx tsx ${SCRATCH}/logosweep/apply.mts "$USR/qkl_fe2ig.ast" "$B/logosweep/lib.bin" "$N/install/backup/logo-fix-$(date +%s)" \
      && npx tsx "$ENG/placeholder-logos.mts" "$USR" "$B/frontend138/naia-editlogo.png") ;;
  fields)      # painted fields, built against this copy's own archive
    (cd "$REPO/tools/fields" && node inventory.mjs all "$USR/qkl_fe2ig.ast" | tail -1 && python -I render.py --division naiax138 all | tail -1 && node build.mjs --archive "$USR/qkl_fe2ig.ast" | tail -2)
    (cd "$SIM" && npx tsx "$N/install/install-art-naia.mts" fields) ;;
  conference)  # conference and title-game marks, built against this copy's own archive
    (cd "$REPO/tools/conference" && python -I build.py --division naiax138 --archive "$USR/qkl_interface.ast" | tail -1)
    (cd "$SIM" && npx tsx "$N/install/install-art-naia.mts" conference) ;;
  screens)     # Press Start, menu logo, footer logo, loading + credits, main-menu tiles (Fang's own two tiles)
    for f in press loading credits menulogo editlogo; do cp -n "$B/frontend138/naia-$f.png" "$ENG/frontend/naia-$f.png"; done   # -n: never overwrite (the credits art is being redone for all builds by another job)   # the screen tools read <prefix>-*.png in their own folder
    mkdir -p "$ENG/frontend/menu-tiles/NAIA"
    cp "$B/menu-tiles/adb9212f00000001.png" "$B/menu-tiles/adb9212f00000007.png" "$ENG/frontend/menu-tiles/NAIA/"   # NAIA tiles: tools/menu-tiles-naia.py
    (cd "$ENG/frontend" && NODE_PATH="$SIM/node_modules" npx --prefix "$SIM" tsx install-screens.mts "$USR" naia && npx --prefix "$SIM" tsx footer-logo.mts "$USR" naia \
      && npx --prefix "$SIM" tsx install-launch.mts "$USR" naia && npx --prefix "$SIM" tsx menu-tiles.mts "$USR" NAIA) ;;
  scorebug)    # one score bug per game with the game's own team data (D2 job's fix, 2026-12-08): override archive DLC/qkl_patch.ast
    rm -rf "$B/scorebug/payload"; mkdir -p "$B/scorebug/payload"
    (cd "$SIM" && npx tsx ${SCRATCH}/scorebug/sb-build.mts "$USR/qkl_interface.ast" ${SCRATCH}/scorebug/f14/update/DLC/qkl_patch.ast "$B/scorebug/payload"       && npx tsx "$ENG/d3-160/make-patch-archive.mts" "$B/scorebug/qkl_patch.ast" "$B/scorebug/payload")
    cmp -s "$B/scorebug/qkl_patch.ast" "$UPD/USRDIR/DLC/qkl_patch.ast" || cp "$B/scorebug/qkl_patch.ast" "$UPD/USRDIR/DLC/qkl_patch.ast"
    stat -c '%s %n' "$UPD/USRDIR/DLC/qkl_patch.ast"; sha256sum "$UPD/USRDIR/DLC/qkl_patch.ast" | cut -c1-16 ;;
  *) echo "unknown step $s"; exit 1 ;;
esac; done
echo ART-STEPS-DONE: $steps
# launcher icon (ICON0 320x176, build\launcher\ICON0.PNG = the menu logo over the dimmed Press Start screen); PIC1 is left alone (owner's wish)
for f in "$ROOT/NAIA Football 138/PS3_GAME/ICON0.PNG" "$UPD/ICON0.PNG"; do [ "$(stat -c %h "$f")" = 1 ] && cp "$B/launcher/ICON0.PNG" "$f"; done
