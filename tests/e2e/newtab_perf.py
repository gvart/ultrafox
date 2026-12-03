# What ⌘T costs: tabs opened/closed, UltraFox Home loads and time until Home is painted, in Home (no container) vs. a
# workspace with its own container. Prints one line per workspace (medians over N runs).
# usage: [UF_PORT=2828] [UF_PROFILE=ultrafox-e2e-profile] [N=7] python3 newtab_perf.py
import time, os, subprocess, statistics
from marionette import M

PORT = int(os.environ.get('UF_PORT', '2828')); N = int(os.environ.get('N', '7'))
HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.abspath(os.path.join(HERE, '..', '..', 'extension'))
META = '\ue03d'
ID = '{b874cd06-da92-4e0a-b85a-b79c6f8bf33f}'

subprocess.run([os.path.join(HERE, 'launch.sh')], check=True)
m = M(port=PORT)
m.ctx('chrome')
m.install(EXT); time.sleep(2)

def chrome(code, args=None, async_=False):
    m.ctx('chrome')
    if async_: return m.js("const done=arguments[arguments.length-1];" + code, args or [], async_=True)
    return m.js(code, args or [])

# Settings as a pinned tab (in every workspace, never moved) drives the extension API.
base = chrome(f"return WebExtensionPolicy.getByID('{ID}').getURL('')")
chrome("const t=gBrowser.addTab(arguments[0],{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()}); gBrowser.pinTab(t); gBrowser.selectedTab=t;", [base + 'options/options.html'])
time.sleep(1.5)
def bx(code):
    m.ctx('content')
    for h in (lambda r: r.get('value', r) if isinstance(r, dict) else r)(m.cmd("WebDriver:GetWindowHandles")):
        m.cmd("WebDriver:SwitchToWindow", {"handle": h, "focus": False})
        try:
            if m.js("return location.href").endswith('options/options.html'):
                return m.js("const done=arguments[arguments.length-1];(async()=>{" + code + "})().then(done,e=>done('ERR '+e))", async_=True)
        except RuntimeError: pass

work = bx("return browser.runtime.sendMessage({type:'ws:create', name:'Work', icon:'💼'})")

# Chrome-side recorder: tab opens/closes and UltraFox Home loads (a new document each; the override isn't preloaded).
chrome("""
const W = window.__uf = { ev: [] };
gBrowser.tabContainer.addEventListener('TabOpen', (e) => W.ev.push(['open', Date.now(), e.target.getAttribute('usercontextid') || '0']));
gBrowser.tabContainer.addEventListener('TabClose', (e) => W.ev.push(['close', Date.now(), e.target.getAttribute('usercontextid') || '0']));
gBrowser.tabContainer.addEventListener('TabSelect', (e) => W.ev.push(['select', Date.now(), e.target.getAttribute('usercontextid') || '0']));
Services.obs.addObserver({ observe(g) {
  if (String(g.documentURI?.spec).endsWith('home/home.html')) W.ev.push(['home', Date.now(), g.browsingContext?.top.embedderElement?.getAttribute('usercontextid') || '0']);
} }, 'window-global-created');
""")

def painted_at():
    """Absolute time (epoch ms) of the shown Home's uf:painted mark (home.js), read from its own performance timeline."""
    m.ctx('content')
    for h in (lambda r: r.get('value', r) if isinstance(r, dict) else r)(m.cmd("WebDriver:GetWindowHandles")):
        m.cmd("WebDriver:SwitchToWindow", {"handle": h, "focus": False})
        try:
            if m.js("return location.href").endswith('home/home.html') and m.js("return document.visibilityState") == 'visible':
                return m.js("const p=performance.getEntriesByName('uf:painted')[0]; return p ? performance.timeOrigin + p.startTime : null")
        except RuntimeError: pass
    return None

def stop_background():
    chrome("WebExtensionPolicy.getByID(arguments[0]).extension.terminateBackground({disableResetIdleForTest:true}).then(()=>done(1), e=>done(String(e)))", [ID], async_=True)
    time.sleep(0.5)

def measure(label, expect_uc, unload=False):
    rows = []
    for _ in range(N):
        if unload: stop_background()
        chrome("window.__uf.ev.length = 0")
        m.ctx('chrome'); t0 = chrome("return Date.now()"); m.keys(META, 't')
        time.sleep(2)
        ev = chrome("return window.__uf.ev")
        final_uc = chrome("return gBrowser.selectedTab.getAttribute('usercontextid') || '0'")
        fcp = painted_at()
        homes = [e for e in ev if e[0] == 'home']
        rows.append({
            'open': sum(e[0] == 'open' for e in ev), 'close': sum(e[0] == 'close' for e in ev),
            'loads': len(homes), 'last_load': (homes[-1][1] - t0) if homes else None,
            'closed': next((e[1] - t0 for e in ev if e[0] == 'close'), None),
            'shown': next((e[1] - t0 for e in ev if e[0] == 'select' and e[2] == expect_uc), None),
            'painted': (fcp - t0) if fcp else None,
            'ok': final_uc == expect_uc,
        })
        chrome("gBrowser.removeTab(gBrowser.selectedTab)"); time.sleep(0.8)
    med = lambda k: statistics.median([r[k] for r in rows if r[k] is not None] or [-1])
    print(f"{label:>22}: TabOpen {med('open'):.0f}, TabClose {med('close'):.0f}, Home loads {med('loads'):.0f}, "
          f"its tab selected {med('shown'):.0f} ms, kept Home created {med('last_load'):.0f} ms, throwaway closed {med('closed'):.0f} ms, painted {med('painted'):.0f} ms after ⌘T (median of {N}); "
          f"right container {sum(r['ok'] for r in rows)}/{N}")
    print('   raw painted ms:', [None if r['painted'] is None else int(r['painted']) for r in rows])

for _ in range(2): m.ctx('chrome'); m.keys(META, 't'); time.sleep(1); chrome("gBrowser.removeTab(gBrowser.selectedTab)"); time.sleep(0.5)  # warm-up
measure('Home (no container)', '0')
bx(f"await browser.runtime.sendMessage({{type:'ws:switch', id:{work['id']!r}}}); return 1"); time.sleep(1.5)
measure('Work (own container)', work['cookieStoreId'].split('-')[-1])
measure('Work, event page asleep', work['cookieStoreId'].split('-')[-1], unload=True)
