# <img src="docs/store/icon-128.png" width="40" align="top" alt=""> UltraFox

A calm, Zen-like Firefox: glass UI, **tabs and tab groups at the bottom**, a **Spotlight-style search**
over everything, and a **home page** that holds your notes, calendar and bookmarks, linked Obsidian-style.

![Home](docs/screenshots/home.png)

| Spotlight | Graph | Home (dark) |
|---|---|---|
| ![Spotlight](docs/screenshots/spotlight.png) | ![Graph](docs/screenshots/graph.png) | ![Home, dark](docs/screenshots/home-dark.png) |

UltraFox has two parts. Firefox add-ons can't restyle the browser window itself, so the window styling ships separately as a theme.

| Part | What you get | Install |
|---|---|---|
| **Extension** | Home page (notes · calendar · bookmarks · graph), Spotlight, settings | Firefox Add-ons (AMO), or a release `.zip` |
| **Theme** | Tabs at the bottom, clutter hidden, the page shown as a rounded card, glass tab strip | `scripts/install.sh` |

## Features

- **Spotlight (⌥K).** Searches open tabs, tab groups, bookmarks, history (last 90 days), notes, calendar events and actions in one place,
  with fuzzy matching. Use ↑/↓ to move, ↵ to open, ⌘↵ to open in a new tab, and ⌥←/⌥→ to switch scope. The prefixes `t:` `b:` `h:` `n:` `e:` `>` `w:` `a:` limit the search to tabs, bookmarks, history, notes, events, actions, workspaces or archived tabs.
  Events open their meeting link ("Join call").
  It works on any page: on `about:` pages, AMO, PDFs and similar pages it opens as a small window instead. On the home page you can also press `/`.
- **Notes.** Markdown with `[[wikilinks]]` to notes *and* bookmarks, `[[target|alias]]`, task lists, backlinks,
  and `[[` autocomplete. Renaming a note updates the links that point to it. Export everything as a `.zip` of `.md` files, ready for an Obsidian vault.
- **Graph.** A force-directed map of notes and the bookmarks they link to, with an option to show all bookmarks grouped by folder.
  Zoom buttons and a keyboard-reachable node list (Tab, then Enter to open).
- **Calendar.** Read-only iCal (ICS) feeds from Google, iCloud, Outlook or anything else, refreshed every 30 minutes.
  It shows a month grid and a 7-day agenda with "Join call" links. Handles time zones, all-day and multi-day events, recurrence
  (daily, weekly, monthly, yearly, nth weekday, last day of month), EXDATE and moved occurrences.
- **Workspaces.** Zen-style sets of tabs: each workspace keeps its own tabs and tab groups, pinned tabs show in all of them.
  Switch with ⌥1–⌥9, the workspace button in the tab strip (its popup creates, renames, sets an emoji, reorders and deletes),
  or Spotlight (`w:`, *New workspace*, *Move tab to …*). On Linux the shortcuts are ⌥⇧1–9, because Alt+digit already picks tabs there.
  Deleting a workspace moves its tabs to the previous one. Closing a workspace's last tab makes Firefox close the window;
  UltraFox reopens it at once so the other workspaces' tabs survive (set `browser.tabs.closeWindowWithLastTab` to `false`
  in `about:config` to avoid the flicker).
- **Auto-archive.** Tabs you haven't looked at for 12 hours (or 1 h / 6 h / 1 day / 7 days) are closed and kept in an archive
  for 30 days. Only time with Firefox open counts, and only since you last visited the tab's workspace. Find them in Spotlight (`a:`); opening one brings it back in its workspace. Pinned, playing, active and split-view
  tabs are never archived. Turn it off or browse the archive in *Settings → Tabs*.
- **Bookmarks.** A tree of every bookmark with a filter, kept up to date as bookmarks change.
- **Theme.** A compact top bar, a centred URL pill, a floating glass tab strip at the bottom with native Firefox tab groups, and light and dark modes.
  Opt-in compact mode hides the top bar until you hover over it.

## Install

### Extension
- **From AMO:** *(link once published)*
- **From source (temporary, for development):**
  ```sh
  npm install
  npm start            # launches Firefox with the extension loaded
  ```
  To load it by hand: open `about:debugging` → *This Firefox* → *Load Temporary Add-on…* → `extension/manifest.json`.

When you install it, Firefox asks whether to keep the new tab page and homepage that UltraFox sets. Choose **Keep**.

The add-on also colours Firefox's toolbars and tab strip to match your wallpaper and accent (light and dark follow
your system). Turn it off in *Settings → Look → Firefox*. The Home page shows a **Finish the look** card with the
one-line theme installer below until you hide it.

### Theme (bottom tabs and glass frame)
Firefox add-ons can't change the browser window, so this part installs with one command in Terminal (macOS and Linux):
```sh
curl -fsSL https://raw.githubusercontent.com/gvart/ultrafox/main/scripts/install.sh | bash
```
It downloads the theme from the latest release, asks which Firefox profile to use (your main one is the default),
and offers to restart Firefox. Run it again to update. To remove it, run the uninstall command it prints, or:
```sh
curl -fsSL https://raw.githubusercontent.com/gvart/ultrafox/main/scripts/uninstall.sh | bash -s -- "<profile-dir>"
```
From a clone, `scripts/install.sh` and `scripts/uninstall.sh <profile-dir>` do the same with the local files.

The installer never overwrites anything:
- An existing `chrome/` folder is moved to `chrome.bak-<timestamp>`.
- Its prefs go into `user.js` between `// >>> ultrafox` markers.
- Uninstalling restores both.

To change the look, edit the variables at the top of `theme/userChrome.css`:

| Variable | Controls |
|---|---|
| `--uf-tabbar-height` | Height of the bottom tab strip |
| `--uf-gap` | Frame around the page card |
| `--uf-radius` | Corner radius |
| `--uf-blur` | Glass blur |
| `--uf-autohide-nav: 1` | Turns on compact mode |

> Uninstalling the theme leaves the prefs it set (in `prefs.js`) as they are. Reset any you don't want in `about:config`.

## Privacy

UltraFox collects nothing and has no server:
- **Notes and settings** stay in the extension's local storage. ⚠️ Uninstalling the extension deletes your notes, so use *Settings → Export* or *Download full backup*.
- **Calendar feeds** are fetched straight from the URL you add. Permission is requested for that host only, when you add the feed.

## Develop

```sh
npm test         # unit tests: ICS/recurrence, markdown, wikilinks, fuzzy ranking, zip, URL safety
npm run lint     # web-ext lint
npm run build    # web-ext-artifacts/ultrafox-<version>.zip
```

`tests/e2e/` drives a real Firefox through Marionette in a throwaway profile:
1. Installs the theme and the add-on.
2. Seeds bookmarks, ICS feeds and notes.
3. Presses the real ⌥K shortcut and saves screenshots.

See `tests/e2e/README.md`.

The design lives in [docs/SPEC.md](docs/SPEC.md).

## Publish to AMO

Publishing runs in CI. Pushing a `v*` tag builds, creates a GitHub release with both zips, and submits the add-on to
addons.mozilla.org as a listed add-on (job `publish-amo`). To submit the current version without a new tag, run the CI
workflow by hand from the Actions tab.

One-time setup: create API credentials at <https://addons.mozilla.org/developers/addon/api/key/> and store them as
repository secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` (`gh secret set AMO_JWT_ISSUER`, then the same for the secret).

Listing images live in `docs/store/`: five 1280×800 screenshots and the icon as 128/256/512 px PNGs. AMO doesn't take
screenshots through the API, so upload them once on the add-on's *Edit Product Page*. To recapture them:
`STORE=1 python3 tests/e2e/scenario.py <outdir> [dark]` (1280×800 window, real sites in the tabs).

The listing text, categories, license and reviewer notes come from `amo-metadata.json`. The summary states up front
that UltraFox replaces the new tab page and homepage, as AMO policy requires. The source is plain ES modules with no
build step and no minified code, so no separate source upload is needed. Mozilla reviews each version before it goes live.

## License

MIT
