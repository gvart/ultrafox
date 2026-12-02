// Small "Captured to Inbox" confirmation on a page. Self-contained: the background injects it into web pages with
// scripting.executeScript({ func }), and the home page calls it directly. Styled through CSSOM (page CSP allows that).
export function pageToast(text, ok = true) {
  const ID = 'ultrafox-capture-toast';
  document.getElementById(ID)?.remove();
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = document.createElement('div');
  el.id = ID;
  el.setAttribute('role', 'status');
  const mark = document.createElement('span');
  mark.textContent = ok ? '✓' : '!';
  el.append(mark, document.createTextNode(text));
  const set = (node, styles) => { for (const [k, v] of Object.entries(styles)) node.style.setProperty(k, v, 'important'); };
  set(el, {
    position: 'fixed', top: '18px', left: '50%', 'z-index': '2147483647', display: 'flex', 'align-items': 'center', gap: '8px',
    margin: '0', padding: '8px 16px 8px 10px', 'border-radius': '999px', 'pointer-events': 'none',
    font: '500 13px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif', 'letter-spacing': 'normal',
    color: dark ? '#f2f3f7' : '#1d1f26',
    background: dark ? 'rgba(36, 38, 46, 0.92)' : 'rgba(255, 255, 255, 0.94)',
    border: `1px solid ${dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)'}`,
    'box-shadow': '0 10px 30px rgba(0, 0, 0, 0.18), 0 1px 3px rgba(0, 0, 0, 0.12)',
    'backdrop-filter': 'blur(20px) saturate(1.6)',
    opacity: '0', transform: still ? 'translateX(-50%)' : 'translate(-50%, -6px)',
    transition: still ? 'none' : 'opacity 160ms ease, transform 160ms ease',
  });
  set(mark, {
    display: 'grid', 'place-items': 'center', width: '18px', height: '18px', 'border-radius': '50%',
    background: ok ? '#5b7cf0' : (dark ? '#5d6170' : '#8a8f9c'), color: '#fff', 'font-size': '11px', 'font-weight': '700',
  });
  (document.body || document.documentElement).appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => set(el, { opacity: '1', transform: 'translateX(-50%)' })));
  setTimeout(() => {
    set(el, { opacity: '0' });
    setTimeout(() => el.remove(), still ? 0 : 200);
  }, 1500);
}
