#!/bin/bash
# NAIA Football 138 TEST copy (title NAIA00026), modelled on d3-138-engine\d3-230\make-test-copy-230.sh. Pure file work:
# RPCS3 is not needed and none of its folders is written. Never overwrites an existing file. Run in Git Bash.
#   disc folder   ${GAMES}\NAIA Football 138\NAIA Football 138        (source: the D3 Football 138 engine copy, read only)
#     hard links: qkl_stream.ast, data\**, PS3_UPDATE\** (never written by any install)
#     real copies: qkl_fe2ig.ast + qkl_interface.ast (written by the art install; 7.7 GB on C:), small files
#     qkl_boot.ast + qkl_misc.ast: the PRISTINE 14Forever ones (Rosters\naia-2026\base\game), not the D3 copy's
#   game data     ${GAMES}\NAIA Football 138\update-NAIA00026           (staged; activate-naia.sh copies it into RPCS3)
#     from RPCS3's DIII00026 folder (read only): PARAM.SFO, icons, TROPDIR, exp138_recruit_names.bin (hard link);
#     EBOOT.BIN = $1 (default naia-138-c2-nilskip.elf = c1 + the NIL weekly skip); DLC = the NAIA uniform packs (copied by install-art-naia.sh)
set -e
ELF="${1:-${NAIA_WORK}/engine/naia-138-c2-nilskip.elf}"
RP="${DESKTOP}/desktop2/Desktop1/rpcs3-v0.0.29-15767-57324f17_win64"
SRC="${GAMES}/D3 Football 138/D3 Football 138"; ROOT="${GAMES}/NAIA Football 138"; DST="$ROOT/NAIA Football 138"
USRC="$RP/dev_hdd0/game/DIII00026"; UDST="$ROOT/update-NAIA00026"; BASE="${NAIA_WORK}/Rosters/naia-2026/base/game/PS3_GAME/USRDIR"
[ -f "$ELF" ] && [ -d "$SRC" ] && [ -d "$USRC" ] && [ -f "$BASE/qkl_boot.ast" ] || { echo "missing $ELF, $SRC, $USRC or $BASE"; exit 1; }
link() { mkdir -p "$(dirname "$2")"; [ -e "$2" ] || ln "$1" "$2"; }
copy() { mkdir -p "$(dirname "$2")"; [ -e "$2" ] || cp "$1" "$2"; }
cd "$SRC"; find . -type f ! -name "*.bak-*" | while read -r f; do
  case "$f" in
    ./PS3_GAME/USRDIR/qkl_stream.ast|./PS3_GAME/USRDIR/data/*|./PS3_UPDATE/*) link "$SRC/$f" "$DST/$f";;
    ./PS3_GAME/USRDIR/qkl_boot.ast|./PS3_GAME/USRDIR/qkl_misc.ast) copy "$BASE/$(basename "$f")" "$DST/$f";;
    *) copy "$SRC/$f" "$DST/$f";;
  esac; done
cd "$USRC"; for f in PARAM.SFO ICON0.PNG PIC1.PNG PS3LOGO.DAT; do [ -f "$f" ] && copy "$USRC/$f" "$UDST/$f"; done
[ -d TROPDIR ] && find TROPDIR -type f | while read -r f; do copy "$USRC/$f" "$UDST/$f"; done
link "$USRC/USRDIR/exp138_recruit_names.bin" "$UDST/USRDIR/exp138_recruit_names.bin"
[ -e "$UDST/USRDIR/EBOOT.BIN" ] || cp "$ELF" "$UDST/USRDIR/EBOOT.BIN"
mkdir -p "$UDST/USRDIR/DLC"
echo "disc files $(find "$DST" -type f | wc -l), update files $(find "$UDST" -type f | wc -l)"
stat -c '%h %s %n' "$DST/PS3_GAME/USRDIR/"*.ast "$UDST/USRDIR/EBOOT.BIN" "$UDST/USRDIR/exp138_recruit_names.bin"
