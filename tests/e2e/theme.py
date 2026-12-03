# userChrome.css theme checks in a throwaway Firefox (theme only). Prints PASS/FAIL and saves screenshots.
# usage: [UF_PORT=2828] [UF_PROFILE=ultrafox-e2e-profile] python3 theme.py <outdir> [dark]
import sys, time, os, subprocess
from marionette import M

OUT = sys.argv[1]; DARK = len(sys.argv) > 2 and sys.argv[2] == 'dark'
PORT = int(os.environ.get('UF_PORT', '2828'))
os.makedirs(OUT, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))
subprocess.run([os.path.join(HERE, 'launch.sh')] + (['dark'] if DARK else []), check=True)
m = M(port=PORT)
m.ctx('chrome')
checks = {}
def check(name, ok, detail=''):
    checks[name] = ok
    print(('PASS ' if ok else 'FAIL ') + name + (f'  ({detail})' if not ok and detail != '' else ''))
def pointer(*acts):
    m.cmd("WebDriver:PerformActions", {"actions": [{"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": list(acts)}]})
TABS = "return gBrowser.visibleTabs.map(t=>{const r=t.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.width)]})"

# ── closing a tab with the mouse: the others close the gap ──
m.js("""const P=Services.scriptSecurityManager.getSystemPrincipal();
for (let i=1;i<6;i++) gBrowser.addTab('data:text/html,<title>Tab '+i+'</title>', {triggeringPrincipal:P});""")
time.sleep(1.5)
before = m.js(TABS)
x, y = m.js("const r=gBrowser.visibleTabs[2].querySelector('.tab-close-button').getBoundingClientRect(); return [Math.round(r.x+r.width/2), Math.round(r.y+r.height/2)]")
pointer({"type": "pointerMove", "x": x, "y": y, "duration": 50}, {"type": "pause", "duration": 300},
        {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0})
time.sleep(1)
after = m.js(TABS)
left = m.js("return [...gBrowser.tabContainer.arrowScrollbox.children].filter(e=>e.localName=='tab' && !e.hasAttribute('fadein')).length")
check('a tab closed with the mouse leaves the strip', len(after) == 5 and left == 0, (after, left))
check('the tabs after it slide back into its place (mouse not moved)', [t[0] for t in after] == [t[0] for t in before[:5]], (before, after))
m.shot(f'{OUT}/tab-closed.png')
pointer({"type": "pointerMove", "x": 600, "y": 400, "duration": 200})
time.sleep(0.8)
check('tabs take their normal width once the mouse moves',
      m.js("return gBrowser.visibleTabs.every(t => !t.style.maxWidth) && !gBrowser.tabContainer.hasAttribute('using-closing-tabs-spacer')"), m.js(TABS))
m.js("while (gBrowser.tabs.length > 1) gBrowser.removeTab(gBrowser.tabs.at(-1), {animate:false})")

print('done', OUT, f"{sum(checks.values())}/{len(checks)} passed")
