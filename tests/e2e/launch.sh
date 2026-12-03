#!/bin/bash
# usage: [NO_THEME=1] [UF_PORT=2828] [UF_PROFILE=ultrafox-e2e-profile] launch.sh [dark]
# Fresh profile in $TMPDIR (with the userChrome theme unless NO_THEME=1), Marionette on $UF_PORT.
R=$(cd "$(dirname "$0")/../.." && pwd)
PORT=${UF_PORT:-2828}; NAME=${UF_PROFILE:-ultrafox-e2e-profile}
P=${TMPDIR:-/tmp}/$NAME; pkill -f "$P"; sleep 1; rm -rf $P; mkdir -p $P/chrome
if lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then echo "Port $PORT is taken by another Marionette Firefox; close it first." >&2; exit 1; fi
if [ -z "$NO_THEME" ]; then cp $R/theme/userChrome.css $P/chrome/; cp $R/theme/user.js $P/user.js; else touch $P/user.js; fi
cat >> $P/user.js <<'P2'
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("extensions.autoDisableScopes", 0);
P2
echo "user_pref(\"marionette.port\", $PORT);" >> $P/user.js
[ "$1" = dark ] && echo 'user_pref("ui.systemUsesDarkTheme", 1);' >> $P/user.js
MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 "${FIREFOX:-/Applications/Firefox.app/Contents/MacOS/firefox}" -profile $P -no-remote -new-instance -marionette about:blank >/dev/null 2>&1 &
