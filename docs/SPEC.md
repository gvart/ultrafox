# UltraFox — Specification

> Status: **v1 implemented** · Target: Firefox ≥ 140 (built & verified on 161, macOS) · License: MIT

UltraFox turns stock Firefox into a calm, Zen-like browser: a glass UI with tabs and
tab groups along the bottom, a Spotlight-style command palette, and a new-tab
"home" that holds notes, a calendar and every bookmark, linked Obsidian-style.

It ships as **two parts**, because Firefox add-ons cannot restyle the browser window:

| Part | What it does | Distribution |
|---|---|---|
| **Extension** (`extension/`) | Home page (notes, calendar, bookmarks, graph), Spotlight, settings | addons.mozilla.org (AMO) + GitHub releases |
| **Theme** (`theme/`) | `userChrome.css` + `user.js`: bottom tabs, hidden clutter, glass chrome | GitHub, installed with `scripts/install.sh` or `scripts/install.ps1` (Windows) |

Each part works without the other. Together they give the full experience.

---

## 1. Verified constraints (checked on Firefox 161, 2026-12-02)

- **Bottom tabs are feasible with userChrome.css alone.** `#TabsToolbar` lives in
  `#navigator-toolbox`. `position: fixed; bottom: 0` plus a matching bottom margin
  on `#browser` moves the strip below the page. Native tab groups (`browser.tabs.groups.enabled`)
  render correctly there (prototype screenshot, Marionette).
- **The glass effect = translucent tints + `backdrop-filter` blur** inside the chrome and pages we own.
  The see-through frame (§2.3) is native window material that automation can't see: Marionette checks only that
  the CSS lets it through. Whether the desktop actually shows is still to be checked by eye.
- **Window buttons** follow Firefox's `.titlebar-buttonbox`: macOS draws the traffic lights where it is laid out and
  hides them when no box is shown. Once tabs leave the top, the theme shows the nav-bar's own box (start on macOS, end
  on Windows/Linux). Marionette checks its rect; the native traffic lights themselves are checked by eye (screenshot
  tooling cannot capture them).
- **Containers (checked 2026-12-03).** `privacy.userContext.enabled` is already `true` in a fresh 161 profile, before any
  add-on asks. ⌘T, the strip's + and a link from another app all create a tab as `about:blank` / `status: complete` /
  `firefox-default`; the first `tabs.onUpdated` URL tells them apart (the UltraFox Home URL vs. the link). Their creation-time
  title differs too ("New Tab", localised, vs. the link's URL without its scheme), but acting on it gains nothing: the new tab
  page's document already exists ~15 ms after ⌘T, before `onCreated` reaches the add-on, and the container's tab starts no
  sooner. Closing the old tab at once instead of letting it settle loses an address submitted there in the first ~20 ms
  (`tests/e2e/newtab_perf.py` measures ⌘T). `tabs.create` with a `cookieStoreId` and no URL keeps the address bar focused. `contextualIdentities.remove` leaves that container's open tabs
  open (still listed with the removed id). With the theme, Firefox's own `.tab-context-line` stays visible on container tabs:
  a 2 px line in the container colour along the top of the tab, light and dark, so the theme adds no cue of its own.
  `cookies.getAll` sees only hosts the add-on has access to.
- **AMO can't ship the theme.** userChrome.css requires the
  `toolkit.legacyUserProfileCustomizations.stylesheets` pref and a file inside the profile.

## 2. Theme (`theme/`)

### 2.1 Layout (top → bottom)
1. **Nav-bar** (single compact row): back/forward/reload, centered URL bar, extensions button, menu button.
   Window buttons: traffic lights at the start on macOS, minimise/maximise/close at the end on Windows/Linux; none in fullscreen.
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
- **Tab groups** are Firefox's own (`browser.tabs.groups.enabled`; checked on 161 with `browser.nova.enabled` at its
  default `true`). Firefox does all the behaviour, the theme only styles it, so nothing here can break a drag:
  - *Make one:* hold a tab 20–80 % over an ungrouped tab for `browser.tabs.dragDrop.createGroup.delayMS` (240 ms) and drop.
    Firefox marks the target with `[dragover-groupTarget]` on its `.tab-background` and `[movingtab-group]` on `#tabbrowser-tabs`;
    the theme rings it in `--dragover-tab-group-color` (its quiet tab backgrounds used to wipe the cue out) and makes the
    held tab solid so the ring doesn't show through it. The group editor then opens to name it and pick one of nine colours.
  - *Fold:* a click on the label toggles `tab-group[collapsed]`. A folded group keeps its active tab and a "+N" count.
  - *Take a tab out:* drag it past the group's end (it lands right after the group) or anywhere else; drop a tab on a folded
    label to add it (the label gets a 3 px ring). Drag the label to move the whole group.
  - *Edit:* right-click the label (same editor: name, colour, new tab in group, move to new window, ungroup, save and close, delete).
  - *Look:* the label is a 22 px pill: a 16 % tint of `--tab-group-color` with coloured text when open, solid
    `--tab-group-background-color` with `--tab-group-text-color` when folded (each a `light-dark()` pair Firefox sets on
    `<tab-group>`). Open groups' tabs get a 7 % wash of the colour and Firefox's 2 px line beneath. The editor is a rounded,
    94 % opaque card like the right-click menus, with round swatches ringed in their own colour.
  - *Animation:* folding and unfolding takes 200 ms, easing out. The theme only overrides `--tab-width-transition` inside
    `tab-group` (Firefox's min/max-width transition, 100 ms elsewhere) and slides/fades each tab's `.tab-stack` towards the
    label. It never sets `max-width` itself nor transitions it inside a tab: Firefox removes a closing tab on its
    `max-width` `transitionend`. With `prefers-reduced-motion: reduce` there is no transition at all.
  - Resting on a folded label opens Firefox's preview of its tabs; Firefox anchors it below the label, so in a window
    with room under it, it opens below the strip (it flips above when the screen ends there).
  - Popups (the editor, menus) aren't part of Marionette window screenshots; `groups.py` checks the editor through its computed styles.
- When the URL bar is empty and unfocused (new tab, UltraFox Home) it turns transparent with no placeholder,
  so the page's own search is the one you see. Toolbar buttons other than back/forward fade in on nav-bar hover.
- **Fullscreen:** in window fullscreen the page loses its gap, corners and shadow but the bars stay (Firefox's own
  hide-and-reveal of the top bar still works). A fullscreen video or page (`[inDOMFullscreen]`) fills the screen on
  black, with no tab strip or toolbar.
- **See-through glass frame (the aquarium):** under `@media` gates, `:root` and `body` lose their backgrounds and a
  `body::after` layer carries the native material: `-moz-default-appearance: -moz-sidebar` (NSVisualEffectMaterialSidebar,
  blending behind the window by default via `widget.macos.sidebar-blend-mode.behind-window`; clearer than the
  `-moz-window-titlebar` material). A `body::before` tint above it is `--toolbox-background-color` at `--uf-glass-tint`
  (12%), with a faint top hairline. Only light frosted fills sit on the glass: the tab shelf (white 10% / 5% dark), the
  selected tab and the URL bar at rest (white 35% / 18% dark), no `backdrop-filter`; the URL bar is Firefox's solid field
  while focused or showing results, and clear when empty. Text gets a soft glow. The page card stays opaque.
  macOS: gated on `widget.macos.titlebar-blend-mode.behind-window` (vibrancy blends with the desktop, not the window).
  Windows 11: gated on `(-moz-windows-mica)`, i.e. `widget.windows.mica` (not verified on Windows). Linux and fullscreen
  keep the opaque frame. The add-on's `theme.update()` colours stay opaque, so without the theme nothing changes.

### 2.4 `user.js` (prefs applied on every start)
`toolkit.legacyUserProfileCustomizations.stylesheets=true`, `browser.tabs.groups.enabled=true`,
`sidebar.verticalTabs=false`, `browser.toolbars.bookmarks.visibility="never"`,
`browser.tabs.inTitlebar=1`, `browser.uidensity=1` (compact), `extensions.pocket.enabled=false`,
`widget.macos.native-context-menus=false` (macOS draws its own context menus otherwise, which ignore userChrome.css,
both its styling and its hiding), `browser.tabs.closeWindowWithLastTab=false` (closing the last visible tab, e.g. of a
workspace, keeps the window), `widget.macos.titlebar-blend-mode.behind-window=true` and `widget.windows.mica=true`
(see-through glass frame, §2.3; each OS ignores the other's pref). Like every pref here, they stay in `prefs.js` after uninstall; the uninstallers say so.

### 2.4.1 Right-click menus
- `#contentAreaContextMenu`, `#tabContextMenu` and their submenus are glass cards in Spotlight's family: 12 px radius,
  translucent tint over the macOS menu vibrancy (a nearly opaque card with a shadow elsewhere), hairline border, 13 px
  system font, 8 px item radius. The active item is a soft tint of the add-on's accent (`--lwt-tab-line-color`, falling
  back to `--uf-accent`) with a thin ring; accelerator text dimmed, disabled items faded, a thin chevron for submenus.
- Rarely used items are hidden in groups, each restored by a boolean pref through `@media -moz-pref(…)` (applies live):

| Pref | Hidden IDs |
|---|---|
| `ultrafox.menu.ai` | `context-ask-chat`, `context-create-aitab`, `context-openlinksmartwindow`, `context-previewlink`, `context-visual-search`, `context-use-mini-window`, `context-translate-selection`, `context-turn-on-highlight-menu` |
| `ultrafox.menu.send` | `context-sendpagetodevice`, `context-sendlinktodevice`, `context-sendimage`, `context-sendvideo`, `context-sendaudio` |
| `ultrafox.menu.keyboard` | `context-bookmarkpage` (also the star in the Windows/Linux icon row), `context-savepage`, `context-take-screenshot`, `context-undo`, `context-redo`, `context-cut`, `context-copy`, `context-paste`, `context-paste-no-formatting`, `context-delete`, `context-selectall`, `context-print-selection` |
| `ultrafox.menu.page` | `context-viewpartialsource-selection`, `context-viewimageinfo`, `context-viewimagedesc`, `context-setDesktopBackground`, `context-bidi-text-direction-toggle`, `context-bidi-page-direction-toggle`, `frame`, `context-media-playbackrate`, `context-media-loop`, `context-media-hidecontrols`, `context-media-showcontrols`, `context-media-eme-learnmore`, `context-copy-link-to-highlight`, `context-copy-clean-link-to-highlight` |
| `ultrafox.menu.links` | `context-openlinkincurrent`, `context-openlinkincontainertab`, `context-openlinkinusercontext-menu`, `context-openlink`, `context-openlinkprivate`, `context-savelink`, `context-stripOnShareLink` |
| `ultrafox.menu.tabs` | `context_askChat`, `context_askChatSummarize`, `context_createAITab`, `context_bookmarkTab`, `context_bookmarkSelectedTabs`, `context_moveTabOptions`, `context_reopenInContainer`, `context_selectAllTabs`, `context_shareSelectedTabs`, `.share-tab-url-item` (macOS Share), `context_sendTabToDevice`, `context_closeDuplicateTabs`, `context_undoCloseTab` |

- Back, Forward, Reload and Stop (`context-navigation` on Windows/Linux, text items on macOS) are never hidden.
- Separators: Firefox's `showHideSeparators` only sees the `hidden` attribute, so CSS-hidden items would strand
  separators. Each separator whose group (the items back to the previous separator) can be emptied by our hiding is
  hidden explicitly, under the same prefs, and the last one is hidden when nothing visible follows (add-on items count).
  Checked in a real Firefox 161 for a plain page, link, selection, image, linked image, text and password fields,
  video and the tab menu (plus multi-selected, grouped and split-view tabs), with an add-on item, for all 64
  combinations of the prefs: no leading, trailing
  or doubled separator.
- The add-on can't set prefs; *Settings → Right-click menus* lists each group with its pref and a Copy button.

### 2.4.2 Split view
Firefox 161's native split view (`browser.tabs.splitView.enabled`): the two panes are page cards with `--uf-gap`
between them, the active pane has a thin accent ring, the splitter shows a small grip on hover, and the pair of
tabs is one chip in the bottom strip.

### 2.5 Installer (`scripts/install.sh`, `scripts/uninstall.sh`; Windows: `scripts/install.ps1`, `scripts/uninstall.ps1`)
- Lists profiles from `profiles.ini` and asks which one to use (the default-release profile is preselected; on Windows
  the profile in the `[Install…]` section, i.e. the one Firefox starts with), or takes a profile path as an argument.
- Windows: `irm …/scripts/install.ps1 | iex` (Windows PowerShell 5.1 or PowerShell 7); profiles from
  `%APPDATA%\Mozilla\Firefox\profiles.ini`. Piped like that it downloads the theme zip from the latest release,
  which contains `theme/` and `scripts/`.
  If Firefox is running, it warns that the changes apply after a restart.
- **Never overwrites anything:** it backs up an existing `chrome/` to `chrome.bak-<timestamp>`, and adds
  its prefs to `user.js` inside `// >>> ultrafox` … `// <<< ultrafox` markers, so running it again is safe.
- Uninstall removes the marked block and restores the latest `chrome.bak-*`.

### 2.6 Acceptance
- [ ] In a clean profile, after install, tabs and groups sit at the bottom; menu bar, bookmarks bar and Firefox View are gone.
- [x] Creating (by drag), collapsing, renaming, recolouring and drag-reordering a tab group works in the bottom strip
  (`tests/e2e/groups.py`, light and dark, on 161).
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
- **Network:** besides calendar feeds, the home page asks each bookmarked site for its own icon (`/favicon.ico`, or the
  icon its open tab used), without a referrer; Firefox's extension-page CSP upgrades `http:` requests to `https:` (loopback excepted).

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
  Key `noteIndex` lists every note id, so listing notes doesn't read the whole storage area (site icons, archive, feed
  caches). `lib/store.js` writes it with each note; the background repairs it from `storage.onChanged` for note keys written
  any other way (backup restore). Without it, the next listing scans once and writes it.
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
- A collapsible tree of the whole bookmark structure, with site icons, live updates (`bookmarks.on*`, folder collapse state kept) and a filter box.
- Click opens the bookmark in the current tab, ⌘-click in a new tab. Rows show the short domain (`mozilla.org`);
  `javascript:` bookmarklets are listed but not runnable from here (labelled "bookmarklet"); other addresses this page
  can't open (`about:`) show their scheme instead.
- **Editing (`home/bm-menu.js`).** Right-click, Shift+F10 or the ContextMenu key on a row opens an in-page glass menu
  (↑/↓, Home/End, ↵, Esc; it closes on an outside click, scroll or leaving the window, and focus returns to the row):
  - bookmark: *Open in new tab* (only when openable), *Edit…* (name, address, folder), *Copy link*, *Delete*;
  - folder: *New bookmark…*, *New folder…*, *Rename…*, *Delete*;
  - empty space in the panel, and the **+** next to its title: *New bookmark…*, *New folder…* (in the Bookmarks Toolbar).
  Forms are a small modal `<dialog>`. Addresses are checked by `bookmarkUrl()` (`lib/url.js`): `http:`, `https:`, `file:`,
  `about:`, `mailto:`, `ftp:`; a bare `example.com` gets `https://`; `javascript:`/`data:` are refused. A bookmarklet can be
  renamed, moved and deleted, but its script can't be edited here. Deleting a bookmark (or an empty folder) shows a toast with
  *Undo*, which recreates it at the same parent and index; deleting a folder with contents asks first, saying how many
  bookmarks and folders it holds.
- **Site icons ("ask each site", `lib/favicons.js`).** Each http(s) bookmark shows its coloured letter at once; over it,
  an `<img loading="lazy" referrerpolicy="no-referrer">` loads, in order: the icon an open tab last showed for that host
  (the background remembers `favIconUrl` from `tabs.onUpdated`, not in private windows, in `storage.local` key `favicons`
  → `{ [host]: { icon, t } }`, at most 500 hosts and ~1 MB, least recently seen dropped, `data:` icons over 4 KB skipped,
  since the home page reads it on every new tab), then
  `<origin>/favicon.ico`. If neither loads (or it is a 1×1 image), the letter stays; failed icons aren't asked again in the
  same page. No third-party favicon service is used, and nothing is requested for non-http(s) bookmarks.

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

### 5.1 Capture to Inbox

Saves the current page, a link or the selected text to one running note titled **Inbox** (`lib/capture.js`, pure).
- **Note:** found by normalised title, so a renamed or deleted Inbox is created again on the next capture. Newest entries go
  at the top, under the first line when that is a heading. Captures run one at a time, so two quick ones can't create "Inbox (2)".
  If the Inbox is open on Home, a capture shows up at once; with unsaved typing, the next save merges both (`lib/merge.js`:
  changes to different parts of the note are both applied, otherwise the typed text is kept and the new lines are put back on top).
- **Entry:** `- [Page title](https://url) · 3 Dec 14:05` (year only when not the current one), then, with a selection, each of its lines as a quoted paragraph
  (`> …`, separated by bare `>` lines, capped at 2000 characters). Brackets in titles become parentheses (the link syntax can't
  escape `]`), `(`, `)` and spaces in URLs are percent-encoded, and other Markdown in titles and quotes is backslash-escaped,
  so page text never becomes `[[links]]`, emphasis or headings. Pages that can't be linked (`about:` and similar) are
  written as ``- Title · `about:…` · date``. UltraFox's own pages (Home, settings) are not captured: a "Nothing to capture here"
  toast shows instead.
- **Entry points:**
  1. Spotlight actions **Capture to Inbox** and, when the page has a selection, **Capture selection to Inbox** (also offered
     first among the commands of the empty launcher). Whether there is a selection is checked once per open. A ✓ toast shows
     in the panel, then Spotlight closes.
  2. The context menu item **Capture to UltraFox Inbox** (`menus` permission) on pages, links and selections. On a link it
     captures the link's target; otherwise the selection as a quote, otherwise the page.
  3. The `capture-to-inbox` command, `Alt+Shift+K` (⌥⇧K) by default: the page, plus the selection if there is one.
  The context menu and the command show a small toast on the page (top centre, auto-hides after 1.5 s, no motion with
  `prefers-reduced-motion`), injected through `activeTab` + `scripting` and styled through CSSOM.
- **Selection** is read with `scripting.executeScript` (`getSelection()` in the top frame), which keeps line breaks.
  On pages that can't be scripted, capture falls back to URL and title (the context menu's `selectionText` is used when
  available) and no page toast is shown.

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
  `curl -fsSL …/scripts/install.sh | bash`, or on Windows (`runtime.getPlatformInfo().os === 'win'`)
  `irm …/scripts/install.ps1 | iex`; Settings shows the same command; piped like that, the installer downloads the theme from the latest release,
  defaults to the main profile, and offers to restart Firefox (macOS).

## 6.2 Workspaces (Zen-style)
- **Model:** separate sets of tabs. `storage.local` key `workspaces` → `{ list: [{ id, name, icon, cookieStoreId?, ownContainer? }], active, lastActive }`; the default is
  one workspace, 🏠 Home. Each tab's workspace id is stored on the tab with `sessions.setTabValue('ws')`, so it survives
  restarts (tab ids change) and add-on reloads; the background keeps only a cache and rebuilds it from the tabs when it wakes.
  Tabs without a known workspace join the active one.
- **Switching** is global: every normal window shows the active workspace's tabs (`tabs.show`) and hides the rest
  (`tabs.hide`, permission `tabHide`), then activates the workspace's most recently used tab, or opens a new tab if it has none.
  Pinned tabs stay visible in every workspace (Zen's "essentials"; Firefox can't hide pinned tabs anyway). Private windows are
  never touched. Switches are serialised, so quick ⌥1 ⌥2 presses can't interleave.
  A closed tab that Firefox still lists (one stuck in its closing animation: `tabs.query` has it, every call naming it throws
  "Invalid tab ID") is left out of switching, counts and auto-archive. It is recognised from `tabs.onRemoved`, or from a
  rejected `sessions.getTabValue` when the cache is rebuilt. Show and hide fall back to one tab at a time, and a failed
  activation opens a new tab, so one bad id can't leave a switch half done.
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
  Known gap: the tab menu's *Add tab to group* lists every group in the window, hidden ones included; adding a tab to
  another workspace's group makes the group span both (its label shows in each). Fixing it needs a `groupId` listener.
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
- **Logins (containers, `lib/containers.js`).** A workspace with a `cookieStoreId` keeps its tabs in that Firefox container
  (permissions `contextualIdentities`, `cookies`), so each can be signed in to a different account. A new workspace gets its own
  container (`ownContainer: true`): named after it, colour = the first one its other containers don't use, icon from its emoji
  (💼 → briefcase, else circle); renaming the workspace renames it. 🏠 Home and workspaces stored before this have none
  (Firefox's default store) and stay so until *Give this workspace its own logins* (popup *Edit*, the button's menu, Settings → Tabs).
  In *Edit* each workspace's logins are: its own container, *No container*, or any other container (shared).
  - **New workspaces** start with *Fresh logins* (own empty container, the default), *Share X's logins* (X's `cookieStoreId`;
    none if X has none) or *Copy X's logins* (own container, then every cookie of X's store is copied once with `cookies.set`,
    keeping domain vs. host-only, path, secure, httpOnly, sameSite, expiry, `firstPartyDomain`, `partitionKey`). Copying needs
    the optional host permissions `https://*/*`, `http://*/*`, asked on that click; the UI says some sites that keep logins
    in site storage may ask again. *Duplicate* (popup *Edit*) makes an empty “X copy” with the same three choices.
    Spotlight: *New workspace* (fresh), *New workspace sharing X*, *New workspace with a copy of X's logins* (X = current).
  - **Stray tabs:** a tab that ends up in a contained workspace in another container is reopened in it: same window, index,
    tab group, URL and visibility, then the old tab is closed (tabs not being looked at come back discarded). Only http(s), the
    new tab page / UltraFox Home and `about:blank`; never pinned or private tabs or privileged pages. New tabs start as
    `about:blank`, so the first URL decides (§1): ⌘T, + and typed addresses reopen as a new tab page at once, a link from
    another app with its URL (its first request has already gone out in the default container: there is no `webRequest`).
    The new tab in the container is selected ~35 ms after ⌘T, before the old one has painted (Home paints ~20 ms later than
    without a container; right after the event page was unloaded it is selected only after ~70–90 ms, so the old one's Home
    can show briefly). The old new-tab page, no longer shown, stays until it has finished loading (~70 ms), so an address
    submitted there before the swap is carried over (it loads once in the default container), and the address bar keeps the
    focus. That window is ~10 ms while the event page is awake and up to ~100 ms right after it was unloaded.
    Tabs opened from a contained tab inherit its container in Firefox and are left alone. Later navigations never reopen a tab.
    Tabs UltraFox opens itself (a workspace's first tab, restores) are created in the right container directly.
    Uncontained workspaces accept tabs in any container.
  - **Explicit changes reopen tabs, after a count:** giving a workspace its own logins or switching its container reopens its
    tabs (signed out) after an inline confirmation — “Reopens 7 tabs in Work's own container — you'll be signed out on those
    sites”, Cancel focused; none when no tab would move. Deleting a workspace into a contained one reopens its tabs there.
  - **Deleting** keeps the container (cookies are user data) unless UltraFox made it and no other workspace uses it: then the
    confirmation offers *Also delete its logins (cookies)*, unchecked. Its remaining tabs reopen without it first (Firefox would
    leave them in a removed container). A container deleted in Firefox's settings (`contextualIdentities.onRemoved`) leaves its
    workspaces with none; every `tabs.create` falls back to no container when the stored one is gone.
  - **Visual:** a dot in the container colour next to each workspace (popup, Settings; an empty ring = Firefox's logins);
    container tabs keep Firefox's coloured line (§1).
- **Right-click menus** (`menus`, ids `ws-…`, rebuilt when workspaces change; capture's item is untouched). The button
  (`contexts: ["action"]`, at most 6 top-level items, so lists are submenus): *Switch to ▸* (radio, ⌥n), *New workspace ▸*
  (fresh / sharing / copy of the current one's logins), *Rename X…*, *Logins ▸* (own / none / share another's), *Delete X…*.
  Rename, delete and login changes open the popup in *Edit* mode (`storage.session` `wsIntent`), which confirms; nothing is
  deleted from the menu itself. Tabs: *Move to workspace ▸* (other workspaces, *New workspace*), which follows the container rules.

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
  groupTitle, cookieStoreId, archivedAt }]`, newest first. Entries older than 30 days are pruned on every pass. Big `data:` favicons aren't kept.
- **Spotlight:** an Archived section and the `a:` prefix, weighted below open tabs and bookmarks. Opening an archived tab
  reopens it in its workspace (switching there), in a tab group with the same name if that workspace has one in the window,
  and removes it from the archive. It comes back in its container: a contained workspace's own, else the tab's old one if it
  still exists, else none.
- **Settings → Tabs:** the toggle, the idle time, and *View archive* with Restore and Delete for each entry.
- `lib/archive.js` takes `now` as a parameter, so the unit tests fake the clock; the e2e test lowers the idle time to seconds.

## 7. Repository and release

```
extension/   manifest.json, background.js, home/, spotlight/, options/, lib/, icons/
theme/       userChrome.css, user.js
scripts/     install.sh, uninstall.sh, install.ps1, uninstall.ps1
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
