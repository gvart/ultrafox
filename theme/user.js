// UltraFox prefs — re-applied by Firefox on every start.
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("browser.tabs.groups.enabled", true);
user_pref("sidebar.verticalTabs", false);
user_pref("sidebar.revamp", false);
user_pref("browser.toolbars.bookmarks.visibility", "never");
user_pref("browser.tabs.inTitlebar", 1);
user_pref("browser.uidensity", 1);
user_pref("browser.compactmode.show", true);
user_pref("extensions.pocket.enabled", false);
user_pref("browser.tabs.firefox-view", false);
// Firefox-drawn right-click menus on macOS, so the theme can style them (native ones ignore userChrome.css).
user_pref("widget.macos.native-context-menus", false);
// Closing a workspace's last visible tab must not close the window (and its hidden tabs).
user_pref("browser.tabs.closeWindowWithLastTab", false);
// See-through glass frame (userChrome.css tints it): on macOS, vibrancy that blends with the desktop behind the
// window; on Windows 11, the Mica backdrop. Each system ignores the other's pref.
user_pref("widget.macos.titlebar-blend-mode.behind-window", true);
user_pref("widget.windows.mica", true);
