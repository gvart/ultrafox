# End-to-end scenario (real Firefox)

Playwright can't load Firefox extensions, so these tests drive a real Firefox over **Marionette**. Marionette is Firefox's built-in remote protocol, and the client is a small file with no dependencies.

```sh
python3 tests/e2e/scenario.py /tmp/ultrafox-shots          # light
python3 tests/e2e/scenario.py /tmp/ultrafox-shots-dark dark
STORE=1 python3 tests/e2e/scenario.py /tmp/ultrafox-store    # 1280×800, real sites in tabs (AMO listing images)
```

What it does:
1. Creates a throwaway profile with the theme and starts Firefox with `-marionette`. Your own profiles are never used.
2. Installs `extension/` as a temporary add-on.
3. Seeds bookmarks and two tab groups.
4. Adds two ICS feeds from `tests/fixtures/` through the settings page (served on `127.0.0.1:8765`).
5. Writes three linked notes through the UI.
6. Opens Spotlight on the home page and, with the real ⌥K shortcut, on a web page.
7. Checks the interactions and prints `PASS`/`FAIL` for each: an event result offers "Join call", ⌥→ switches the scope,
   the graph's node list is keyboard-reachable and opens notes, the zoom buttons work, and the calendar's Today button appears and returns.
8. Saves screenshots (home, graph, Spotlight on home / for an event / on a web page, `[[` autocomplete, settings).

`tabs.py` checks workspaces and auto-archive the same way (switching with the real ⌥1/⌥2, hidden tabs in `gBrowser.visibleTabs`,
the mapping after an add-on reload, the tab-strip button and its popup, Spotlight sections). It starts like an everyday profile,
with tabs open before the install, and switches through the real popup while a closed tab is still listed (stuck in its closing
animation), also after the event page has been unloaded:
```sh
python3 tests/e2e/tabs.py /tmp/ultrafox-tabs [dark]
```

`containers.py` checks per-workspace logins with a small page server of its own (`127.0.0.1:$UF_HTTP`, default 8834): a new
workspace gets a container; ⌘T (also with an address typed at once), a typed address, a link from another app and a tab moved with *Move tab to …* land in it; a cookie
set in Work is seen by another Work tab but not by Home (`document.cookie`); links from Work tabs, archive + restore, rename, the
unloaded event page, a workspace stored before containers and its one-click *Give this workspace its own logins*, copied and shared
logins (through the popup, accepting Firefox's permission prompt), deleting with the container, UltraFox Home showing the same notes
in a container, and the tab / button right-click menus (rename, delete and logins there open the real popup, which asks first).
Firefox's menus aren't part of window screenshots, so the menus are checked through their items only:
```sh
UF_PORT=2834 UF_PROFILE=ultrafox-e2e-containers python3 tests/e2e/containers.py /tmp/ultrafox-containers [dark]
```

`bookmarks.py` checks the home page's bookmark menu and site icons with two small local servers (`127.0.0.1:$UF_HTTP`, default
8846, serves icons; the next port answers 404): New folder / New bookmark (a `javascript:` address is refused), Edit, Rename,
Delete + Undo at the same place, the folder delete confirm, Shift+F10 / arrows / Enter / Esc with focus coming back, the **+**
button, closing on outside click and scroll, collapse state across live reloads, `/favicon.ico` as an `<img>`, the letter when
it fails, nothing asked for bookmarklets, and the icon remembered from an open tab. Screenshots get a `-dark` suffix in dark mode:
```sh
UF_PORT=2846 UF_PROFILE=ultrafox-e2e-bm python3 tests/e2e/bookmarks.py /tmp/ultrafox-bm [dark]
```

`theme.py` checks the userChrome.css theme on its own (closing a tab with a real click on its close button, video and window fullscreen, the see-through glass frame):
```sh
python3 tests/e2e/theme.py /tmp/ultrafox-theme [dark]
```

`groups.py` checks Firefox's tab groups in the bottom strip with real drag sessions (EventUtils, which Marionette ships, so
Firefox's own tab drag code decides): the "make a group" cue, a group made by dropping a tab on another, naming and colouring it
in the editor, folding and unfolding with a real click (plus a frame paused half way), right-click to edit, dragging tabs out
next to the group and elsewhere, dropping on a folded label, dragging a whole group, no tab left stuck closing, reduced motion,
and groups per workspace. The editor is a popup, so it is checked through its computed styles:
```sh
UF_PORT=2850 UF_PROFILE=ultrafox-e2e-groups python3 tests/e2e/groups.py /tmp/ultrafox-groups [dark]
```

`perf.py` times the home page: it seeds a realistic profile (≈500 bookmarks in nested folders, 50 linked notes, two ICS
feeds with a few hundred events including recurring ones from years back, 300 archived tabs, a ~1 MB site icon cache, 20 open
tabs), opens new tabs like ⌘T and prints the median ms from the keypress to each `uf:*` mark `home.js` sets (clock, settings,
each panel filled, done, painted after two frames). Variants: `cold` (first open, event page unloaded first), `warm`, `asleep`
(event page unloaded before each open) and `graph` (`home.html#graph`). Raw numbers go to `<outdir>/perf.json`. Other Firefox
runs on the same machine skew the numbers; compare runs made back to back.
```sh
[RUNS=12] [PERF_WALLPAPER=1] UF_PORT=2848 UF_PROFILE=ultrafox-e2e-perf python3 tests/e2e/perf.py /tmp/ultrafox-perf
```

Set `FIREFOX=/path/to/firefox` to use a different binary. `UF_PORT` (default 2828) and `UF_PROFILE` (default
`ultrafox-e2e-profile`, a folder in `$TMPDIR`) let several runs share a machine: `UF_PORT=2830 UF_PROFILE=ultrafox-e2e-tabs python3 tests/e2e/tabs.py …`.
Marionette screenshots don't render `backdrop-filter`, so glass blur is missing from them, though it works in the real browser.
