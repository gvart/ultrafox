/** One-line installer for the userChrome.css theme (bottom tabs, glass frame), shown on Home and in Settings. */
export const INSTALL_COMMAND = 'curl -fsSL https://raw.githubusercontent.com/gvart/ultrafox/main/scripts/install.sh | bash';
export const INSTALL_DOCS = 'https://github.com/gvart/ultrafox#theme-bottom-tabs-and-glass-frame';

// Colours for Firefox's own UI (browser.theme), derived from the chosen wallpaper and accent. Pure module.

// Base tint per wallpaper preset, light and dark (matches shared/wallpapers.css).
const BASES = {
  aurora: ['#eef0fb', '#12131f'],
  dusk: ['#f6e9f2', '#15111a'],
  mist: ['#eef1f4', '#16181c'],
  ocean: ['#e6f3fb', '#0c141a'],
  graphite: ['#e9e9ef', '#15151d'],
  custom: ['#eff0f4', '#141519'],
};

const hex = (c) => {
  const m = /^#([0-9a-f]{6})$/i.exec(c || '');
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null;
};
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
/** Mix colour a toward b by t (0..1). */
export const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));

/** Theme object for browser.theme.update(). dark: whether the OS is in dark mode. */
export function browserTheme({ wallpaper = 'aurora', accent = '#7c9cff' } = {}, dark = false) {
  const [light, darkBase] = BASES[wallpaper] || BASES.custom;
  const acc = hex(accent) ? accent : '#7c9cff';
  const frame = dark ? darkBase : light;
  const text = dark ? '#ececf4' : '#1d1d2b';
  const raised = dark ? mix(frame, '#ffffff', 0.08) : mix(frame, '#ffffff', 0.6);
  return {
    colors: {
      frame,
      frame_inactive: frame,
      tab_background_text: text,
      tab_selected: dark ? mix(frame, '#ffffff', 0.16) : '#ffffff',
      tab_text: text,
      tab_line: acc,
      tab_loading: acc,
      toolbar: raised,
      toolbar_text: text,
      toolbar_field: dark ? mix(frame, '#ffffff', 0.12) : '#ffffff',
      toolbar_field_text: text,
      toolbar_field_focus: dark ? mix(frame, '#ffffff', 0.14) : '#ffffff',
      toolbar_field_text_focus: text,
      toolbar_field_border_focus: acc,
      toolbar_bottom_separator: raised,
      popup: dark ? mix(frame, '#ffffff', 0.06) : '#ffffff',
      popup_text: text,
      popup_highlight: mix(acc, dark ? '#000000' : '#ffffff', dark ? 0.45 : 0.75),
      popup_highlight_text: text,
      icons: dark ? '#d8d8e4' : '#3a3a4c',
      icons_attention: acc,
      sidebar: raised,
      sidebar_text: text,
    },
    // Keep Firefox and web pages following the OS light/dark setting, not this theme's brightness.
    properties: { color_scheme: 'system', content_color_scheme: 'system' },
  };
}
