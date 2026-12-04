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
| **Theme** | Tabs at the bottom, clutter hidden, the page shown as a rounded card, glass tab strip and menus | `scripts/install.sh` (macOS, Linux) or `scripts/install.ps1` (Windows) |

## Features

- **Spotlight (⌥K).** Searches open tabs, tab groups, bookmarks, history (last 90 days), notes, calendar events and actions in one place,
  with fuzzy matching. Use ↑/↓ to move, ↵ to open, ⌘↵ to open in a new tab, and ⌥←/⌥→ to switch scope. The prefixes `t:` `b:` `h:` `n:` `e:` `>` `w:` `a:` limit the search to tabs, bookmarks, history, notes, events, actions, workspaces or archived tabs.
  Events open their meeting link ("Join call").
  It works on any page: on `about:` pages, AMO, PDFs and similar pages it opens as a small window instead. On the home page you can also press `/`.
- **Notes.** Markdown with `[[wikilinks]]` to notes *and* bookmarks, `[[target|alias]]`, task lists, backlinks,
  and `[[` autocomplete. Renaming a note updates the links that point to it. Export everything as a `.zip` of `.md` files, ready for an Obsidian vault.
- **Capture to Inbox.** Save the current page, a link or the selected text to a running *Inbox* note, newest first, as a dated link
  with the selection quoted under it. Use Spotlight ("Capture to Inbox"), the right-click menu ("Capture to UltraFox Inbox") or ⌥⇧K.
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
  Right-click the workspace button to switch, create, rename, change logins or delete; right-click a tab to *Move to workspace*.
- **Separate logins per workspace.** Each new workspace gets its own Firefox container, so you can be signed in to one Google
  account in *Personal* and another in *Work*. 🏠 Home keeps Firefox's usual logins. A new workspace can also start by sharing
  another workspace's logins or with a one-time copy of its cookies. New tabs, typed addresses, links from other apps and tabs
  moved into a workspace open in its container; the dot next to each workspace shows its colour, and Firefox's coloured line
  marks container tabs in the strip. Workspaces made before this keep Firefox's logins until you click *Give this workspace
  its own logins* (in the button's *Edit* mode or *Settings → Tabs*), which reopens their tabs in the new container, signed out.
- **Auto-archive.** Tabs you haven't looked at for 12 hours (or 1 h / 6 h / 1 day / 7 days) are closed and kept in an archive
  for 30 days. Only time with Firefox open counts, and only since you last visited the tab's workspace. Find them in Spotlight (`a:`); opening one brings it back in its workspace. Pinned, playing, active and split-view
  tabs are never archived. Turn it off or browse the archive in *Settings → Tabs*.
- **Bookmarks.** A tree of every bookmark with its site's icon and a filter, kept up to date as bookmarks change. Right-click
  (or Shift+F10) to open, edit, copy, add or delete bookmarks and folders; a deleted bookmark can be brought back with *Undo*.
- **Theme.** A compact top bar, a centred URL pill, a floating glass tab strip at the bottom with native Firefox tab groups, and light and dark modes.
  Opt-in compact mode hides the top bar until you hover over it. Right-click menus are glass cards trimmed to what you use,
  and Firefox's split view shows two page cards side by side.
- **Tab groups** (Firefox's own, styled by the theme). Drag a tab onto another and hold it there for a moment: the target
  lights up, and dropping makes a group and opens its editor to name it and pick a colour. Click the group's pill to fold
  it (the tabs slide into it) and again to unfold; a folded group keeps its active tab showing with a "+N". Drag a tab past
  the group's end to take it out next to the group, or anywhere else in the strip; drop a tab on a folded pill to add it.
  Right-click the pill to rename, recolour, ungroup or close the group. Each workspace shows only its own groups
  (Firefox's *Add tab to group* menu still lists the other workspaces' groups; adding a tab to one makes that group show in both).
  The animation follows the system's *Reduce motion* setting.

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
On Windows, paste this into PowerShell:
```powershell
irm https://raw.githubusercontent.com/gvart/ultrafox/main/scripts/install.ps1 | iex
```
It downloads the theme from the latest release, asks which Firefox profile to use (your main one is the default),
and offers to restart Firefox. Run it again to update. To remove it, run the uninstall command it prints, or:
```sh
curl -fsSL https://raw.githubusercontent.com/gvart/ultrafox/main/scripts/uninstall.sh | bash -s -- "<profile-dir>"
```
On Windows:
```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/gvart/ultrafox/main/scripts/uninstall.ps1))) "<profile-dir>"
```
From a clone, `scripts/install.sh` and `scripts/uninstall.sh <profile-dir>` (or `scripts\install.ps1` and
`scripts\uninstall.ps1 <profile-dir>`) do the same with the local files. The Windows installer finds your profiles in
`%APPDATA%\Mozilla\Firefox\profiles.ini` and preselects the one Firefox starts with.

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

#### Right-click menus
The theme restyles the page and tab right-click menus as glass cards and hides rarely used items. Each group comes back
with a pref: open `about:config`, search the name, set it to `true`. It applies right away. *Settings → Right-click menus*
lists the same groups with Copy buttons. Back, Forward, Reload and Copy always stay.

| Pref | Brings back |
|---|---|
| `ultrafox.menu.ai` | Ask an AI chatbot, AI tab, Translate selection, Google Lens, link preview, Mini Window |
| `ultrafox.menu.send` | Send page, link or image to a device; Email image |
| `ultrafox.menu.keyboard` | Undo, Cut, Paste, Select All, Bookmark and Save page, Take Screenshot |
| `ultrafox.menu.page` | Set as desktop background, This Frame, playback speed and loop, View selection source, text direction, Copy link to highlight |
| `ultrafox.menu.links` | Open link in this tab, a new window, a private window or a container; Save link; Copy clean link |
| `ultrafox.menu.tabs` | Tab menu: Bookmark, Move, Share, Send, Select all tabs, Reopen in container, Close duplicates, Reopen closed tab, AI |

On macOS, Firefox normally draws right-click menus with the system, and those ignore the theme. So `user.js` sets
`widget.macos.native-context-menus` to `false`. To get the system menus back, reset that pref in `about:config`.
System menus also ignore the hiding, so they show Firefox's full menus.

`user.js` also sets `browser.tabs.closeWindowWithLastTab` to `false`, so closing the last visible tab never closes the window.

#### See-through glass
The frame around the page (top bar, side gaps, tab strip) is real glass: your desktop shows through it, blurred, with a
light tint of your wallpaper colour (or Firefox's own frame colour without the add-on). `user.js` turns it on with
`widget.macos.titlebar-blend-mode.behind-window` on macOS and `widget.windows.mica` (the Mica backdrop) on Windows 11.
Set the pref to `false` for the opaque frame. Linux keeps the opaque frame. In fullscreen the frame is opaque too.

> Uninstalling the theme leaves the prefs it set (in `prefs.js`) as they are, including the ones above. Reset any you
> don't want in `about:config`.

## Privacy

UltraFox collects nothing and has no server:
- **Notes and settings** stay in the extension's local storage. ⚠️ Uninstalling the extension deletes your notes, so use *Settings → Export* or *Download full backup*.
- **Calendar feeds** are fetched straight from the URL you add. Permission is requested for that host only, when you add the feed.
- **Bookmark icons** are asked of each bookmarked site itself (`/favicon.ico`, no referrer), or taken from the icon an open tab
  showed for that site, which is remembered locally for up to 500 sites (never from private windows). No favicon service is used.
- **Containers and cookies.** UltraFox creates and names containers for your workspaces. It reads cookies only when you choose
  to copy one workspace's logins into a new one; Firefox asks for access to all sites first, and the cookies never leave the browser.

## Develop

```sh
npm test         # unit tests: ICS/recurrence, markdown, wikilinks, fuzzy ranking, zip, URL safety, bookmark icons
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

**Signed test build (no review):** run the CI workflow by hand with *channel = unlisted*. Mozilla signs unlisted
versions automatically within minutes; the signed `.xpi` is attached to the run as the `ultrafox-signed-test` artifact
(`gh run download <run-id> -n ultrafox-signed-test`). Drag it onto Firefox to install it permanently. Its version
(`0.<minor-1>.99.<run>`) sorts below the next store release, so Firefox moves to the store version once it is approved.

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
