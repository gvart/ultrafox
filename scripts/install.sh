#!/usr/bin/env bash
# UltraFox theme installer: copies theme/userChrome.css into a Firefox profile and adds
# UltraFox prefs to user.js between markers. Never overwrites: an existing chrome/ is backed up.
# Usage: scripts/install.sh [profile-dir]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MARK_BEGIN="// >>> ultrafox"
MARK_END="// <<< ultrafox"

firefox_root() {
  case "$(uname -s)" in
    Darwin) echo "$HOME/Library/Application Support/Firefox" ;;
    Linux)  echo "$HOME/.mozilla/firefox" ;;
    *) echo "Unsupported OS; pass the profile directory as an argument." >&2; exit 1 ;;
  esac
}

pick_profile() {
  local root ini default i=0 choice
  root="$(firefox_root)"; ini="$root/profiles.ini"
  [ -f "$ini" ] || { echo "No profiles.ini at $ini" >&2; exit 1; }
  # Profile paths in order of appearance; prefer the one whose Path contains default-release.
  local -a paths=()
  while IFS= read -r line; do paths+=("${line#Path=}"); done < <(grep '^Path=' "$ini")
  [ ${#paths[@]} -gt 0 ] || { echo "No profiles found in $ini" >&2; exit 1; }
  default=0
  for idx in "${!paths[@]}"; do [[ "${paths[$idx]}" == *default-release* ]] && default=$idx; done
  echo "Firefox profiles:" >&2
  for p in "${paths[@]}"; do
    printf "  %d) %s%s\n" "$i" "$p" "$([ $i -eq $default ] && echo '  (default)')" >&2; i=$((i+1))
  done
  read -r -p "Install into which profile? [$default] " choice </dev/tty
  choice="${choice:-$default}"
  [[ "$choice" =~ ^[0-9]+$ && $choice -lt ${#paths[@]} ]] || { echo "Invalid choice" >&2; exit 1; }
  local p="${paths[$choice]}"
  [[ "$p" = /* ]] && echo "$p" || echo "$root/$p"
}

if pgrep -xq firefox || pgrep -f "Firefox.app/Contents/MacOS/firefox" >/dev/null 2>&1; then
  echo "Note: Firefox is running. Changes take effect after you restart it." >&2
fi

PROFILE="${1:-$(pick_profile)}"
[ -d "$PROFILE" ] || { echo "Profile dir not found: $PROFILE" >&2; exit 1; }
echo "Installing UltraFox theme into: $PROFILE"

# 1. chrome/ — back up anything that is not already ours
CHROME="$PROFILE/chrome"
if [ -d "$CHROME" ] && ! [ -f "$CHROME/.ultrafox" ]; then
  BACKUP="$PROFILE/chrome.bak-$(date +%Y%m%d%H%M%S)"
  mv "$CHROME" "$BACKUP"
  echo "Backed up existing chrome/ to $(basename "$BACKUP")"
fi
mkdir -p "$CHROME"
cp "$ROOT/theme/userChrome.css" "$CHROME/userChrome.css"
touch "$CHROME/.ultrafox"

# 2. user.js — replace our marked block, leave everything else alone
USERJS="$PROFILE/user.js"
touch "$USERJS"
TMP="$(mktemp)"
awk -v b="$MARK_BEGIN" -v e="$MARK_END" '$0==b{skip=1;next} $0==e{skip=0;next} !skip' "$USERJS" > "$TMP"
{
  cat "$TMP"
  echo "$MARK_BEGIN"
  cat "$ROOT/theme/user.js"
  echo "$MARK_END"
} > "$USERJS"
rm -f "$TMP"

echo "Done. Start Firefox to see UltraFox. Undo with scripts/uninstall.sh \"$PROFILE\""
