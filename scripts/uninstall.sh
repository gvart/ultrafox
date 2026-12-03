#!/usr/bin/env bash
# UltraFox theme uninstaller: removes our chrome/ and user.js block, restores the latest backup.
# Note: prefs set by user.js stay in prefs.js until changed; see README for resetting them.
# Usage: scripts/uninstall.sh <profile-dir>
set -euo pipefail

PROFILE="${1:?Usage: scripts/uninstall.sh <profile-dir>}"
[ -d "$PROFILE" ] || { echo "Profile dir not found: $PROFILE" >&2; exit 1; }

if pgrep -xq firefox || pgrep -f "Firefox.app/Contents/MacOS/firefox" >/dev/null 2>&1; then
  echo "Note: Firefox is running. Changes take effect after you restart it." >&2
fi

CHROME="$PROFILE/chrome"
if [ -f "$CHROME/.ultrafox" ]; then
  rm -rf "$CHROME"
  echo "Removed UltraFox chrome/"
fi
LATEST="$(ls -d "$PROFILE"/chrome.bak-* 2>/dev/null | sort | tail -n 1 || true)"
if [ -n "$LATEST" ] && [ ! -e "$CHROME" ]; then
  mv "$LATEST" "$CHROME"
  echo "Restored $(basename "$LATEST") to chrome/"
fi

USERJS="$PROFILE/user.js"
if [ -f "$USERJS" ]; then
  TMP="$(mktemp)"
  awk '$0=="// >>> ultrafox"{skip=1;next} $0=="// <<< ultrafox"{skip=0;next} !skip' "$USERJS" > "$TMP"
  if [ -s "$TMP" ]; then mv "$TMP" "$USERJS"; else rm -f "$TMP" "$USERJS"; fi
  echo "Removed UltraFox prefs block from user.js"
fi
echo "Prefs it set stay in prefs.js (e.g. widget.macos.native-context-menus, browser.tabs.closeWindowWithLastTab, widget.macos.titlebar-blend-mode.behind-window, widget.windows.mica): reset them in about:config if you like."
echo "Done."
