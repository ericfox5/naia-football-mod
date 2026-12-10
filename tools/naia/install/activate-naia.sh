#!/bin/bash
# activate-naia.sh: the ONLY step that writes into RPCS3's folders. Run it when RPCS3 is free (it refuses while
# rpcs3.exe runs; it does not start or close RPCS3). Copies, never overwrites a different file:
#   ${GAMES}\NAIA Football 138\update-NAIA00026\**  -> <RPCS3>\dev_hdd0\game\NAIA00026\**
#   ${GAMES}\NAIA Football 138\savedata\*           -> <RPCS3>\dev_hdd0\home\00000001\savedata\*
#   config\custom_configs\config_DIII00026.yml                   -> config_NAIA00026.yml (same settings as the D3-138 game)
# Boot afterwards: rpcs3.exe "${GAMES}\NAIA Football 138\NAIA Football 138"   (or Boot Game > that folder)
# Undo: delete dev_hdd0\game\NAIA00026, savedata\NAIA00026-*, config_NAIA00026.yml. No other game's files are touched.
set -e
RP="${DESKTOP}/desktop2/Desktop1/rpcs3-v0.0.29-15767-57324f17_win64"; ROOT="${GAMES}/NAIA Football 138"
n=$(powershell -NoProfile -Command "(Get-Process rpcs3 -ErrorAction SilentlyContinue | Measure-Object).Count" | tr -d '\r'); [ "$n" = "0" ] || { echo "rpcs3 is running: not now"; exit 1; }
[ -f "$ROOT/update-NAIA00026/USRDIR/EBOOT.BIN" ] && [ -d "$ROOT/savedata" ] || { echo "staged folders missing: run make-test-copy-naia.sh, install-naia.mts, install-art-naia.sh first"; exit 1; }
put() { mkdir -p "$(dirname "$2")"; if [ -e "$2" ]; then cmp -s "$1" "$2" || { echo "DIFFERENT, left alone: $2"; bad=1; }; else cp "$1" "$2"; new=$((new+1)); fi; }
new=0; bad=0
cd "$ROOT/update-NAIA00026"; while read -r f; do put "$ROOT/update-NAIA00026/$f" "$RP/dev_hdd0/game/NAIA00026/$f"; done < <(find . -type f | sed 's|^\./||')
cd "$ROOT/savedata"; while read -r f; do put "$ROOT/savedata/$f" "$RP/dev_hdd0/home/00000001/savedata/$f"; done < <(find . -type f | sed 's|^\./||')
CC="$RP/config/custom_configs"; [ -e "$CC/config_NAIA00026.yml" ] || { [ -f "$CC/config_DIII00026.yml" ] && cp "$CC/config_DIII00026.yml" "$CC/config_NAIA00026.yml" && new=$((new+1)); }
echo "copied $new files; game data $(find "$RP/dev_hdd0/game/NAIA00026" -type f | wc -l) files"
[ "$bad" = 0 ] || { echo "some existing files differ (see above): decide by hand"; exit 2; }
echo "ready: boot ${GAMES}\\NAIA Football 138\\NAIA Football 138"
