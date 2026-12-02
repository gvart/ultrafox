// Injected on demand (activeTab + scripting) to show Spotlight over the current page.
// The UI lives in an extension-page iframe, so page CSS/JS can't touch it. Runs as a classic script.
(() => {
  const ID = 'ultrafox-spotlight-host';
  const existing = document.getElementById(ID);
  if (existing) { existing.remove(); return; } // shortcut again = toggle off

  // A blurred host behind the frame (backdrop-filter on the iframe itself is ignored).
  const host = document.createElement('div');
  host.id = ID;
  const frame = document.createElement('iframe');
  frame.src = browser.runtime.getURL('spotlight/spotlight.html') + '?mode=overlay';
  const set = (el, styles) => { for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, v, 'important'); };
  // CSSOM assignments are not blocked by page CSP (unlike style attributes in markup).
  set(host, {
    position: 'fixed', inset: '0', 'z-index': '2147483647', margin: '0', padding: '0', border: '0',
    background: matchMedia('(prefers-color-scheme: dark)').matches ? 'rgba(0, 0, 0, 0.35)' : 'rgba(0, 0, 0, 0.18)', 'backdrop-filter': 'blur(14px) saturate(1.2)',
    opacity: '0', transition: 'opacity 120ms ease', display: 'block',
  });
  set(frame, {
    position: 'absolute', inset: '0', width: '100%', height: '100%', border: '0', margin: '0', padding: '0',
    background: 'transparent', 'color-scheme': 'normal', display: 'block',
  });
  const prevFocus = document.activeElement;
  const close = () => {
    window.removeEventListener('message', onMessage);
    host.remove();
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  };
  const onMessage = (e) => {
    if (e.source === frame.contentWindow && e.data === 'ultrafox:close') close();
  };
  window.addEventListener('message', onMessage);
  frame.addEventListener('load', () => { host.style.setProperty('opacity', '1', 'important'); frame.focus(); });
  host.append(frame);
  (document.body || document.documentElement).appendChild(host);
})();
