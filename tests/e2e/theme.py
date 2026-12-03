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

# ── fullscreen ──
# Fullscreen without a user gesture, and without the enter/leave fades.
m.js("""Services.prefs.setBoolPref('full-screen-api.allow-trusted-requests-only', false);
Services.prefs.setCharPref('full-screen-api.transition-duration.enter', '0 0');
Services.prefs.setCharPref('full-screen-api.transition-duration.leave', '0 0');
Services.prefs.setIntPref('full-screen-api.warning.timeout', 0);
const P=Services.scriptSecurityManager.getSystemPrincipal();
gBrowser.selectedTab=gBrowser.addTab('data:text/html,<body style="margin:0"><video id=v style="width:100%25;height:100%25;background:%23000"></video>', {triggeringPrincipal:P});""")
time.sleep(1.5)
GEOM = """const r=s=>{const e=document.querySelector(s); if(!e) return null; const b=e.getBoundingClientRect(); return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]};
const card=document.querySelector('#tabbrowser-tabpanels > .deck-selected'), cs=getComputedStyle(card);
return {win:[innerWidth, innerHeight], stack:r('#tabbrowser-tabpanels > .deck-selected .browserStack'), tabbox:r('#tabbrowser-tabbox'),
  toolbox:r('#navigator-toolbox'), tabs:r('#TabsToolbar'), radius:cs.borderTopLeftRadius, shadow:cs.boxShadow,
  bg:getComputedStyle(document.body).backgroundColor}"""
def handles():
    h = m.cmd("WebDriver:GetWindowHandles"); return h.get("value", h) if isinstance(h, dict) else h
m.ctx('content'); m.cmd("WebDriver:SwitchToWindow", {"handle": handles()[-1], "focus": True})
m.js("const d=arguments[0]; document.getElementById('v').requestFullscreen().then(()=>d(1), e=>d(String(e)))", async_=True)
time.sleep(2)
m.ctx('chrome'); g = m.js(GEOM)
check('video fullscreen: the page fills the whole screen', g['stack'] == [0, 0] + g['win'], g)
check('video fullscreen: no corners, shadow, tab strip or toolbar',
      g['radius'] == '0px' and g['shadow'] == 'none' and not g['tabs'][2] and not g['toolbox'][3], g)
check('video fullscreen: black behind the page', g['bg'] == 'rgb(0, 0, 0)' and m.js("return getComputedStyle(document.documentElement).backgroundColor") == 'rgb(0, 0, 0)', g)
m.shot(f'{OUT}/fullscreen-video.png')
m.ctx('content'); m.js("document.exitFullscreen()"); time.sleep(2)
m.ctx('chrome')
m.js("Services.prefs.setBoolPref('browser.fullscreen.autohide', true); window.fullScreen = true"); time.sleep(2.5)  # macOS default: toolbars stay
g = m.js(GEOM)
check('window fullscreen: no frame gap, tab strip kept',
      g['tabbox'][0] == 0 and g['tabbox'][2] == g['win'][0] and g['radius'] == '0px' and g['tabs'][2] == g['win'][0], g)
m.shot(f'{OUT}/fullscreen-window.png')
m.js("gBrowser.selectedBrowser.focus(); FullScreen.hideNavToolbox()"); time.sleep(1)
hidden = m.js(GEOM)
m.js("FullScreen.showNavToolbox()"); time.sleep(1)
shown = m.js(GEOM)
check('window fullscreen: the top bar still hides and comes back',
      hidden['toolbox'][1] + hidden['toolbox'][3] <= 1 and shown['toolbox'][1] == 0 and shown['toolbox'][3] > 20, (hidden['toolbox'], shown['toolbox']))
m.js("window.fullScreen = false"); time.sleep(2.5)
g = m.js(GEOM)
check('back from fullscreen the page is a card again', g['tabbox'][0] > 0 and g['radius'] != '0px', g)
m.js("gBrowser.removeTab(gBrowser.selectedTab, {animate:false})")

# ── see-through glass frame (macOS vibrancy) ──
# Screenshots don't show native vibrancy: check that the frame lets it through and keeps a tint, and that it
# falls back to the opaque frame with the pref off.
GLASS = """const b=document.body, cs=(e,p)=>getComputedStyle(e,p||null);
return {root:cs(document.documentElement).backgroundColor+' '+cs(document.documentElement).backgroundImage, body:cs(b).backgroundColor+' '+cs(b).backgroundImage,
  glass:cs(b,'::after').appearance+' '+cs(b,'::after').zIndex, tint:cs(b,'::before').backgroundColor}"""
if m.js("return AppConstants.platform") == 'macosx':
    g = m.js(GLASS)
    check('glass: the frame is see-through over native vibrancy, with a tint',
          g['root'] == g['body'] == 'rgba(0, 0, 0, 0) none' and g['glass'] == 'auto -2' and '/ 0.45)' in g['tint'], g)
    # -moz-default-appearance can't be read back from computed style: check the matched rule kept it.
    check('glass: the vibrancy layer uses the native titlebar material', m.js(
        "return InspectorUtils.getMatchingCSSRules(document.body, '::after').some(r => r.cssText.includes('-moz-default-appearance: -moz-window-titlebar'))"))
    m.js("Services.prefs.setBoolPref('widget.macos.titlebar-blend-mode.behind-window', false)"); time.sleep(0.5)
    g = m.js(GLASS)
    check('glass: with the pref off the frame is opaque again', g['glass'] == 'none auto' and g['body'] != 'rgba(0, 0, 0, 0) none', g)
    m.js("Services.prefs.setBoolPref('widget.macos.titlebar-blend-mode.behind-window', true)")

print('done', OUT, f"{sum(checks.values())}/{len(checks)} passed")
