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

Set `FIREFOX=/path/to/firefox` to use a different binary.
Marionette screenshots don't render `backdrop-filter`, so glass blur is missing from them, though it works in the real browser.
