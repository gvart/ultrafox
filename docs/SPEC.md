# UltraFox — Specification

> Status: **v1 implemented** · Target: Firefox ≥ 140 (built & verified on 161, macOS) · License: MIT

UltraFox turns stock Firefox into a calm, Zen-like browser: a glass UI with tabs and
tab groups along the bottom, a Spotlight-style command palette, and a new-tab
"home" that holds notes, a calendar and every bookmark, linked Obsidian-style.

It ships as **two parts**, because Firefox add-ons cannot restyle the browser window:

| Part | What it does | Distribution |
|---|---|---|
| **Extension** (`extension/`) | Home page (notes, calendar, bookmarks, graph), Spotlight, settings | addons.mozilla.org (AMO) + GitHub releases |
| **Theme** (`theme/`) | `userChrome.css` + `user.js`: bottom tabs, hidden clutter, glass chrome | GitHub, installed with `scripts/install.sh` |

Each part works without the other. Together they give the full experience.

---

## 1. Verified constraints (checked on Firefox 161, 2026-12-02)

- **Bottom tabs are feasible with userChrome.css alone.** `#TabsToolbar` lives in
  `#navigator-toolbox`. `position: fixed; bottom: 0` plus a matching bottom margin
  on `#browser` moves the strip below the page. Native tab groups (`browser.tabs.groups.enabled`)
  render correctly there (prototype screenshot, Marionette).
- **The glass effect = translucent tints + `backdrop-filter` blur** inside the chrome and pages we own.
  True macOS window vibrancy (desktop showing through) is **best effort / experimental**:
  it depends on undocumented prefs and is not an acceptance criterion.
- **macOS traffic lights** are drawn by the OS at the top-left. Once tabs leave the
  top, the nav-bar must reserve ~72 px of left padding. This is checked by hand (screenshot tooling cannot capture the native buttons).
- **AMO can't ship the theme.** userChrome.css requires the
  `toolkit.legacyUserProfileCustomizations.stylesheets` pref and a file inside the profile.

## 2. Theme (`theme/`)

### 2.1 Layout (top → bottom)
1. **Nav-bar** (single compact row): back/forward/reload, centered URL bar, extensions button, menu button.
   Left padding for the traffic lights.
2. **Page**.
3. **Tab strip** (fixed, glass, ~40 px): pinned tabs → tabs and groups → "+" button.

### 2.2 Removed or hidden
Menu bar, bookmarks toolbar, Firefox View button, "List all tabs" button, titlebar spacers,
the account button, the sidebar toggle, the tab-strip titlebar buttons (they are duplicated on macOS), and
the URL-bar clutter (tracking-protection label, page-action buttons until hover).

### 2.3 Look
- CSS variables at the top of `userChrome.css` (`--uf-glass`, `--uf-blur`, `--uf-radius`,
  `--uf-accent`, `--uf-tabbar-height`) are the only knobs. Light and dark follow `prefers-color-scheme`.
- **Compact mode** (opt-in, Zen-style): set `--uf-autohide-nav: 1` and the nav-bar collapses to 4 px,
  then slides in on hover or when the URL bar has focus.
- When the URL bar is empty and unfocused (new tab, UltraFox Home) it turns transparent with no placeholder,
  so the page's own search is the one you see. Toolbar buttons other than back/forward fade in on nav-bar hover.

### 2.4 `user.js` (prefs applied on every start)
`toolkit.legacyUserProfileCustomizations.stylesheets=true`, `browser.tabs.groups.enabled=true`,
`sidebar.verticalTabs=false`, `browser.toolbars.bookmarks.visibility="never"`,
`browser.tabs.inTitlebar=1`, `browser.uidensity=1` (compact), `extensions.pocket.enabled=false`.

### 2.5 Installer (`scripts/install.sh`, `scripts/uninstall.sh`)
- Lists profiles from `profiles.ini` and asks which one to use (the default-release profile is preselected), or takes a profile path as an argument.
  If Firefox is running, it warns that the changes apply after a restart.
- **Never overwrites anything:** it backs up an existing `chrome/` to `chrome.bak-<timestamp>`, and adds
  its prefs to `user.js` inside `// >>> ultrafox` … `// <<< ultrafox` markers, so running it again is safe.
- Uninstall removes the marked block and restores the latest `chrome.bak-*`.

### 2.6 Acceptance
- [ ] In a clean profile, after install, tabs and groups sit at the bottom; menu bar, bookmarks bar and Firefox View are gone.
- [ ] Creating, collapsing, renaming and drag-reordering a tab group works in the bottom strip.
- [ ] Fullscreen, private windows and the customize mode still work (no element is stranded off-screen).
- [ ] Running install twice and then uninstall leaves the profile byte-identical to before.

## 3. Extension — overview

- **Manifest V3**, background as an event page (`background.scripts`; Firefox has no service worker), with a fixed `browser_specific_settings.gecko.id`, set from day one so storage survives
  reinstalls and temporary loads. `data_collection_permissions: { required: ["none"] }` (mandatory for new AMO submissions), `strict_min_version: 140`.
  `storage.local` in Firefox is limited by disk quota, so `unlimitedStorage` is not needed.
  Tab-group features feature-detect `browser.tabGroups` (API since 139).
- Plain ES modules, **no build step**, no minified or remote code (fast AMO review).
  Pure logic lives in `extension/lib/` and is unit-tested with `node --test`.
- **Required permissions:** `bookmarks`, `history`, `tabs`, `tabGroups`, `storage`,
  `alarms`, `activeTab`, `scripting`, `search`, `tabHide` and `sessions` (workspaces). `spotlight/spotlight.html` is a web-accessible resource,
  so the overlay can frame it (Firefox has no `use_dynamic_url`).
  **Optional:** host permissions for the ICS feed origins, requested from a click in settings.
- **Security rule:** untrusted text (notes, imported `.md`, ICS fields, bookmark titles and URLs, page titles)
  is **never** placed with `innerHTML`. All rendering builds DOM nodes and sets `textContent`.
  Links are only rendered when their scheme is `http:`, `https:`, `mailto:` or `file:`
  (`javascript:` and `data:` bookmarklets are shown but can't be clicked).

## 4. Home (new tab)

`chrome_url_overrides.newtab` → `home/home.html`. The same page is set as the homepage
(`chrome_settings_overrides.homepage`), so new windows open it too.
  AMO policy 1.1 treats new-tab and homepage takeover as features that must be stated clearly in the listing; the description
  says so up front, and Firefox's own post-install prompt lets the user keep or revert the change.
  Whether new windows follow the homepage override is checked by hand.

### 4.1 Layout
A glass dashboard over a wallpaper (gradient presets or the user's own image):

```
┌──────────────────────────────────────────────────────────────┐
│            12:41  ·  Wednesday 2 December                    │
│        [  Search everything…               ⌥ K ]             │  ← opens Spotlight
├──────────────┬────────────────────────────┬──────────────────┤
│ Bookmarks    │  Note editor / preview      │ Calendar (month) │
│ tree + filter│  [[wikilinks]] · backlinks  │ Agenda (7 days)  │
│              │                             │                  │
├──────────────┴────────────────────────────┴──────────────────┤
│  Views:  ◉ Dashboard   ○ Graph                     ⚙ Settings  │
└──────────────────────────────────────────────────────────────┘
```

### 4.2 Notes
- **Model:** `Note { id, title, body (markdown), created, updated }`, stored at `storage.local` key `note:<id>`.
  Titles are unique (case-insensitive). Renaming a note rewrites the `[[Old]]` links that point to it.
- **Editor:** plain textarea in *Edit* mode, rendered markdown in *Read* mode (toggle with ⌘E).
  Typing `[[` opens a suggestion list of notes and bookmarks. Autosaves after 500 ms of inactivity.
- **Markdown subset** (in-house DOM renderer, no innerHTML): headings, paragraphs, bold, italic,
  inline code, fenced code, lists, task lists `- [ ]`, blockquotes, links, `[[wikilinks]]`, `[[target|alias]]`.
- **Link resolution for `[[X]]`:** a note titled X first, then a bookmark titled X (case-insensitive).
  Unresolved links render dimmed, and clicking one creates the note.
- **Backlinks panel:** the notes that link to the current note, each with a one-line context snippet.
- **Export and import:** "Export all" downloads a `.zip` of `Title.md` files (in-house store-only zip).
  "Import" accepts multiple `.md` files, and a title collision becomes `Title (2)`. Export is shown in settings
  with a warning: *uninstalling the extension deletes notes*.

### 4.3 Bookmarks
- A collapsible tree of the whole bookmark structure, with favicons, live updates (`bookmarks.on*`) and a filter box.
- Click opens the bookmark in the current tab, ⌘-click in a new tab. Rows show the short domain (`mozilla.org`);
  `javascript:` bookmarklets are listed but not runnable from here (labelled "bookmarklet").

### 4.4 Graph view
- Canvas with a force-directed layout (in-house). **Nodes:** notes, plus bookmarks referenced by notes;
  "Show all bookmarks" adds the rest, linked to their folders. **Edges:** wikilinks.
- Pan, zoom (wheel or − / Fit / + buttons), drag nodes; hover highlights neighbours; click opens a note or bookmark.
- Notes are circles, bookmarks are squares (shape as well as colour). Start positions are seeded from node ids, so the
  same graph lays out the same way; nodes are pushed off edges they don't belong to; labels sit on a pill on the side
  away from their edges.
- **Accessible:** the canvas has `role=img` and a label; an off-screen list of node buttons is reachable with Tab
  (focus rings the node on the canvas, Enter opens it).
- Stays smooth (≥ 30 fps) with 500 nodes.

### 4.5 Calendar
- Settings take **one or more ICS feed URLs** (name + color each). Adding one calls
  `permissions.request({ origins: [<feed origin>/*] })` from that click.
- The background fetches each feed on add, on startup and every 30 min (`alarms`), and caches the parsed events.
  Only the last successful parse is kept. A failed fetch shows a warning badge and keeps the old cache.
- **ICS support:** VEVENT with DTSTART and DTEND or DURATION, all-day (`VALUE=DATE`), TZID (converted with `Intl`),
  RRULE (FREQ DAILY / WEEKLY / MONTHLY / YEARLY, INTERVAL, COUNT, UNTIL, BYDAY incl. `2MO`/`-1FR`, BYMONTHDAY, BYMONTH),
  EXDATE, and RECURRENCE-ID overrides. Recurrence is expanded for −30 to +90 days.
  **Unsupported rules are never dropped silently:** the event shows its first occurrence with a "↻?" marker.
- **UI:** a month grid with event dots (each day has an aria-label with its event count and feeds), a feed legend,
  and an agenda for the next 7 days starting with Today (time, title, location; video links are clickable).
  A "Today" button appears once you page to another month or pick another day.

## 5. Spotlight

- **Shortcut:** `Alt+K` (⌥K) by default (`commands`). Not ⌥Space, which Raycast and Alfred grab system-wide.
  Not ⌘K or Ctrl+Shift+K, which Firefox already uses. It is rebindable in `about:addons` → Manage Extension Shortcuts.
  Also opens from the home search box.
- **Where it appears:**
  1. On the home page: an in-page overlay.
  2. On normal pages: a content script injected through `activeTab` + `scripting` (no `<all_urls>`), rendered in a
     closed Shadow DOM so the page's CSS can't touch it.
  Firefox can report a blocked injection as a per-frame error instead of rejecting, so both cases are checked.
  3. Where injection is impossible (`about:*`, AMO and other Mozilla domains, reader view, PDFs, view-source): a centered 720×480 popup window.
- **Sources** (searched in parallel, ranked together): open tabs, tab groups, bookmarks, history (last 90 days),
  notes, calendar events (cached feeds, −30 to +60 days; one result per event, its next occurrence),
  actions (`New note`, `New tab group`, `Open graph`, `Go home`, `Settings`), and a fallback "Search the web for …"
  that uses the default engine (`search.search`).
- **Ranking:** fuzzy subsequence match score (prefix, word-boundary and contiguous-run bonuses),
  plus weights by source (tabs > notes > events > bookmarks > history), plus a recency and frequency boost. Top 8 shown, grouped by source.
  The current tab is never a result. A note that matches only in its body shows the matching passage, highlighted.
- **Empty query:** a short launcher in a fixed order: 3 recent tabs, tab groups, 2 recent notes, 2 commands.
- **Keys:** ↑/↓ to move, Enter to open, ⌘Enter to open in a new tab (hint shown only where it applies), ⌥←/⌥→ to switch
  the scope chip (All, Tabs, Bookmarks, History, Notes, Events, Commands), Esc to close. Tab moves focus normally.
  Prefixes `t:` `b:` `h:` `n:` `e:` `>` `w:` `a:` restrict the search to tabs, bookmarks, history, notes, events, actions,
  workspaces or archived tabs.
  The input is an ARIA combobox; rows are options.
- **Actions on a result:** a tab is switched to, a group is expanded and its first tab focused, a bookmark or history entry is opened, a note opens on the home page,
  an event opens its meeting link ("Join call") or, without one, the home page.
- Results appear within 50 ms of a keystroke with 10k bookmarks and history entries (searches are debounced and cached per session).

## 6. Settings (`options_ui` page)
Calendar feeds, wallpaper, accent colour, which home panels to show, whether to colour Firefox to match, notes export,
import and backup (a JSON snapshot), a note about the shortcut, and the one-line theme installer with a Copy button.

## 6.1 Firefox colours and theme onboarding
- With the `theme` permission the add-on calls `theme.update()` with colours derived from the wallpaper preset and
  accent (`lib/browser-theme.js`), in a light or dark variant matching the OS. `color_scheme` and `content_color_scheme`
  are `"system"`, so Firefox and web pages keep following the OS rather than the theme's brightness. Applied on
  startup and on settings changes; open UltraFox pages report OS light/dark switches, since an event page can't watch
  them. Off → `theme.reset()`.
- The userChrome.css theme can't ship through AMO. Home shows a dismissible "Finish the look" card with
  `curl -fsSL …/scripts/install.sh | bash`; piped like that, the installer downloads the theme from the latest release,
  defaults to the main profile, and offers to restart Firefox (macOS).

## 6.2 Workspaces (Zen-style)
- **Model:** separate sets of tabs. `storage.local` key `workspaces` → `{ list: [{ id, name, icon }], active }`; the default is
  one workspace, 🏠 Home. Each tab's workspace id is stored on the tab with `sessions.setTabValue('ws')`, so it survives
  restarts (tab ids change) and add-on reloads; the background keeps only a cache and rebuilds it from the tabs when it wakes.
  Tabs without a known workspace join the active one.
- **Switching** is global: every normal window shows the active workspace's tabs (`tabs.show`) and hides the rest
  (`tabs.hide`, permission `tabHide`), then activates the workspace's most recently used tab, or opens a new tab if it has none.
  Pinned tabs stay visible in every workspace (Zen's "essentials"; Firefox can't hide pinned tabs anyway). Private windows are
  never touched. Switches are serialised, so quick ⌥1 ⌥2 presses can't interleave.
- **New tabs** join the active workspace; a tab opened from another tab inherits its workspace; restored tabs
  (undo close, session restore) keep the one they had. Activating a tab from another workspace by other means
  (URL-bar "Switch to tab", undo close) switches to that workspace.
- **Switch with:** `⌥1`…`⌥9` (nine `commands`, `Alt+1`…`Alt+9`; on Linux `Alt+Shift+1`…`9`, because Firefox uses Alt+digit
  there to pick tabs; checked on Firefox 161 that all nine register and fire); Spotlight (a Workspaces section, `w:`, and the
  commands *New workspace* and *Move tab to …*); and a button in the tab strip (`action.default_area: "tabstrip"`) whose icon is
  the workspace's emoji (drawn on a canvas) and whose title is its name. With the theme, the button shows the name as a label.
- **The button's popup** lists workspaces with tab counts and shortcuts. *Edit* renames, sets the emoji, reorders and deletes;
  deleting moves its tabs to the previous workspace (the next one for the first) and never closes tabs. The last workspace can't be deleted.
- **Tab groups** belong to the workspace of their tabs; moving a tab to another workspace takes it out of its group.
  Firefox keeps a group's label when all its tabs are hidden, so the theme hides labels of groups with no visible tab.
- **Spotlight:** the Tabs section lists the current workspace's tabs first; tabs from other workspaces are labelled
  (`💼 Work · example.com`), and opening one switches to its workspace. The empty-query launcher shows only current-workspace tabs.
- **Last visible tab:** with Firefox's default `browser.tabs.closeWindowWithLastTab`, closing a window's last *visible* tab
  closes the window, hidden tabs included, and no event comes before it. So on `windows.onRemoved`, if the closed window
  (from `sessions.getRecentlyClosed`) showed exactly one unpinned tab next to hidden ones, it is restored with
  `sessions.restore` and only that tab is dropped: the window briefly closes and reopens.
  Checked on Firefox 161: a deliberate close (⇧⌘W) of such a window is indistinguishable (same `tabs.onRemoved` events, all with
  `isWindowClosing: true`, same closed-window entry), so it also comes back without the tab that was showing; the hidden tabs
  are never lost. Quitting (⌘Q) with hidden tabs was checked to exit in under a second without reopening a window (the session
  store doesn't list windows closed by quitting as closed windows). Outside macOS, closing the last window quits Firefox, so the restore is skipped when no normal window is left.
  Setting the pref to `false` avoids the round trip.
- Firefox shows a one-time "An extension is hiding some of your tabs" notice the first time tabs are hidden.

## 6.3 Auto-archive
- An alarm (`archive-tabs`, every 15 min) closes tabs that have been idle for the idle time (`settings.archiveAfterHours`,
  12 h by default; 1 h, 6 h, 1 day or 7 days in settings). On by default (`settings.autoArchive`).
- **Idle only counts while Firefox runs and since the tab's workspace was last visited:**
  `idle = now − max(tab.lastAccessed, startedAt, lastActive[workspace])`. `startedAt` is written to `storage.session` on
  `runtime.onStartup`/`onInstalled`, so an event-page wake-up mid-session doesn't reset it (and a browser restart does);
  `workspaces.lastActive` stamps a workspace whenever it is switched to or away from. A night with Firefox closed, or a
  workspace you looked at an hour ago, archives nothing.
  Changing either setting runs a pass a few seconds later.
- **Never archived:** pinned, audible, active (in any window), private and split-view tabs (`splitViewId` other than
  `tabs.SPLIT_VIEW_ID_NONE`), and pages that aren't http(s) — so `about:` pages, UltraFox's own pages and anything that couldn't be
  reopened stay.
- Each archived tab is recorded first, then closed: `storage.local` key `archive` → `[{ id, url, title, favIconUrl, workspace,
  groupTitle, archivedAt }]`, newest first. Entries older than 30 days are pruned on every pass. Big `data:` favicons aren't kept.
- **Spotlight:** an Archived section and the `a:` prefix, weighted below open tabs and bookmarks. Opening an archived tab
  reopens it in its workspace (switching there), in a tab group with the same name if that workspace has one in the window,
  and removes it from the archive.
- **Settings → Tabs:** the toggle, the idle time, and *View archive* with Restore and Delete for each entry.
- `lib/archive.js` takes `now` as a parameter, so the unit tests fake the clock; the e2e test lowers the idle time to seconds.

## 7. Repository and release

```
extension/   manifest.json, background.js, home/, spotlight/, options/, lib/, icons/
theme/       userChrome.css, user.js
scripts/     install.sh, uninstall.sh
tests/       unit/*.test.mjs (node --test), e2e/ (Marionette scenario on a real Firefox), fixtures/
docs/        SPEC.md, screenshots/
```

- `npm test` runs the unit tests. `npm run lint` runs `web-ext lint`. `npm run build` produces `web-ext-artifacts/*.zip`. `npm start` runs `web-ext run`.
- GitHub Actions run lint, test and build on every push. A tag `v*` attaches the zip and a `theme.zip` to a release.
- AMO: the zip is uploaded by hand from the maintainer's account (listed, MIT, with source unchanged because there is no build).

## 8. Testing strategy
| Layer | How |
|---|---|
| `lib/` (wikilinks, markdown, ICS and RRULE, ranking, zip) | `node --test`, including real-world Google and iCloud ICS fixtures |
| Theme + full flows | Marionette driving a throwaway profile with the temporary add-on installed: seeded bookmarks, feeds and notes, the real ⌥K shortcut, screenshots. Marionette screenshots don't render `backdrop-filter`, so check the blur by eye |
| macOS window buttons | Manual check |

## 9. Out of scope (v1)
Writing events back to a calendar · syncing notes across devices · a two-way sync with an Obsidian vault folder ·
browsers other than Firefox · Windows and Linux tuning of the theme (it should work, but isn't verified).
