# Tab groups in the bottom strip, in a throwaway Firefox (theme + extension). Prints PASS/FAIL and saves screenshots.
# Drags are real drag sessions (EventUtils, which Marionette ships): Firefox's own tab drag code decides what happens.
# usage: [UF_PORT=2828] [UF_PROFILE=ultrafox-e2e-profile] python3 groups.py <outdir> [dark]
import sys, time, os, subprocess
from marionette import M

OUT = sys.argv[1]; DARK = len(sys.argv) > 2 and sys.argv[2] == 'dark'
PORT = int(os.environ.get('UF_PORT', '2828'))
os.makedirs(OUT, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.abspath(os.path.join(HERE, '..', '..', 'extension'))
ID = '{b874cd06-da92-4e0a-b85a-b79c6f8bf33f}'
subprocess.run([os.path.join(HERE, 'launch.sh')] + (['dark'] if DARK else []), check=True)
m = M(port=PORT)
m.ctx('chrome')
m.install(EXT); time.sleep(1.5)
checks = {}
def check(name, ok, detail=''):
    checks[name] = ok
    print(('PASS ' if ok else 'FAIL ') + name + (f'  ({detail})' if not ok and detail != '' else ''))
    if not ok: print('     recent events:', m.js("return window.ufLog?.slice(-12)"))
# Firefox does much of this asynchronously (opening the editor, finishing transitions, applying a pref, the add-on
# switching workspaces), and later under load. Wait for the state a step needs instead of sleeping a fixed time:
# poll `js` until ok(value) holds or `timeout` seconds pass, and return the last value for the check to judge.
def until(js, ok, timeout=8, args=None):
    end = time.time() + timeout
    while True:
        v = m.js(js, args)
        if ok(v) or time.time() > end: return v
        time.sleep(0.1)
def opened(*labels):
    """Wait until these new tabs have loaded their titles and finished growing in. A tab starts at a few pixels wide
    and its opening transition can start late under load, so neither a sleep nor a width that stops changing will do."""
    ts = ', '.join(T(l) for l in labels)
    return until(f"return [{ts}].every(t => t?.hasAttribute('fadein') && !t.getAnimations().length)", bool)
def handles():
    h = m.cmd("WebDriver:GetWindowHandles"); return h.get("value", h) if isinstance(h, dict) else h
def pointer(*acts):
    m.cmd("WebDriver:PerformActions", {"actions": [{"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": list(acts)}]})
def click_at(x, y, button=0):
    pointer({"type": "pointerMove", "x": x, "y": y, "duration": 50}, {"type": "pause", "duration": 100},
            {"type": "pointerDown", "button": button}, {"type": "pointerUp", "button": button})
def away():
    pointer({"type": "pointerMove", "x": 600, "y": 400, "duration": 50})
# Tabs grow in, fold and slide, later under load: aim at them only once the strip has stopped moving.
REST = "return !gBrowser.tabContainer.getAnimations({subtree: true}).some(a => a instanceof CSSTransition && a.playState == 'running')"
def rest(): until(REST, bool)
def center(js):
    rest()
    return m.js(f"const r=({js}).getBoundingClientRect(); return [Math.round(r.x+r.width/2), Math.round(r.y+r.height/2)]")
# Marionette screenshots don't show macOS vibrancy (the strip comes out on white): pictures use the opaque frame,
# the checks run with the glass frame users get.
GLASS = 'widget.macos.titlebar-blend-mode.behind-window'
# Flipping that pref (like ui.prefersReducedMotion below) is a look-and-feel change. Firefox applies it a moment later,
# under load a second or more, and closes any open popup then: wait until the theme shows it before going on, or the
# group editor that opens next gets closed under the test.
GLASS_SHOWN = "return [getComputedStyle(document.body, '::before').content != 'none', !document.body.getAnimations().length]"
def frames():
    m.js("const done = arguments[arguments.length - 1]; requestAnimationFrame(() => requestAnimationFrame(done))", async_=True)
def set_glass(on):
    m.js(f"Services.prefs.setBoolPref('{GLASS}', {'true' if on else 'false'})")
    until(GLASS_SHOWN, lambda v: v == [on, True]); frames(); time.sleep(0.2)  # the glass layer is there and faded in/out
def pic(name):
    set_glass(False)
    m.shot(f'{OUT}/{name}.png')
    set_glass(True)
def shot(name):
    m.ctx('chrome'); away(); time.sleep(0.3); pic(name)

# A drag held over a point, like a user waiting for the group cue, then dropped.
m.js("""const EU = { window, parent: window, _EU_Ci: Ci, _EU_Cc: Cc };
Services.scriptloader.loadSubScript('chrome://remote/content/external/EventUtils.js', EU);
window.ufEU = EU;
// What happened lately, printed with a FAIL: the editor opening and closing, the window losing focus, tab switches.
window.ufLog = [];
const log = (...e) => { ufLog.push([Math.round(performance.now()), ...e]); ufLog.splice(0, ufLog.length - 40); };
for (const e of ['activate', 'deactivate']) window.addEventListener(e, () => log(e), true);
for (const e of ['TabSelect', 'TabGrouped']) gBrowser.tabContainer.addEventListener(e, ev => log(e, ev.target.label));
for (const e of ['popupshowing', 'popupshown', 'popuphidden']) document.addEventListener(e, ev => log(e, ev.target.id || ev.target.localName,
  e == 'popupshowing' && ev.target.triggerNode ? ev.target.triggerNode.label || ev.target.triggerNode.className : undefined), true);
document.addEventListener('popuphiding', ev => { const a = ev.target.anchorNode;
  log('popuphiding', ev.target.id || ev.target.localName, {focus: document.hasFocus(), drag: !!EU._getDOMWindowUtils(window).dragSession,
    anchor: a && [Math.round(a.getBoundingClientRect().x), a.checkVisibility()]}); }, true);
const lf = (s, t) => log(t); for (const t of ['look-and-feel-changed']) Services.obs.addObserver(lf, t);
for (const e of ['mousedown', 'mouseup', 'contextmenu']) window.addEventListener(e, ev => log(e, ev.button, ev.screenX, ev.screenY, ev.originalTarget.localName), true);
window.ufDrag = {
  // Start dragging `src` so that it covers `frac` of `dest` (Firefox offers a group at 20-80% overlap, moves over past 80%).
  start(src, dest, frac) {
    EU._getDOMWindowUtils(window).dragSession?.endDragSession(true);
    EU.startDragSession(window, 'move');
    const sr = src.getBoundingClientRect(), r = dest.getBoundingClientRect();
    const edge = sr.x > r.x ? r.x + (1 - frac) * r.width : r.x - (1 - frac) * r.width;
    const at = { clientX: Math.round(sr.x + sr.width / 2 + (edge - sr.x)), clientY: Math.round(r.y + r.height / 2) };
    const [res, dt] = EU.synthesizeDragOver(src, dest, null, 'move', window, window, at);
    this.s = { res, dt, dest, at };
  },
  hold() {
    const { dest, dt, at } = this.s;
    EU.sendDragEvent(EU.createDragEventObject('dragover', dest, window, dt, at), dest, window);
  },
  drop() {
    const { res, dt, dest, at } = this.s;
    EU.synthesizeDropAfterDragOver(res, dt, dest, window, at);
    EU._getDOMWindowUtils(window).dragSession?.endDragSession(true);
  },
};""")
GROUP_CUE = "return gBrowser.tabContainer.hasAttribute('movingtab-group')"
def drag(src, dest, frac, before_drop=None, group=False):
    rest()
    m.js(f"ufDrag.start({src}, {dest}, {frac})")
    time.sleep(0.45)  # longer than browser.tabs.dragDrop.createGroup.delayMS (240)
    if group: until(GROUP_CUE, bool, 5)  # that delay is a timer: under load it fires late
    m.js("ufDrag.hold()")
    r = before_drop() if before_drop else None
    m.js("ufDrag.drop()"); time.sleep(0.8)
    return r
T = lambda label: f"gBrowser.tabs.find(t => t.label == '{label}')"
G = lambda label: f"gBrowser.tabGroups.find(g => g.label == '{label}')"
STRIP = "return gBrowser.visibleTabs.filter(t => !t.pinned).map(t => t.label + (t.group ? '@' + (t.group.label || '?') : '')).join(' | ')"
def strip(): m.ctx('chrome'); return m.js(STRIP)
STUCK = "return [gBrowser.tabs.filter(t => t.closing).length, gBrowser._removingTabs.size, gBrowser.tabContainer.querySelectorAll('tab:not([fadein])').length]"

P = "const P=Services.scriptSecurityManager.getSystemPrincipal();"
m.js(P + "for (let i=1;i<6;i++) gBrowser.addTab('data:text/html,<title>Page '+i+'</title>Page '+i, {triggeringPrincipal:P});")
time.sleep(1.5)
m.js(f"gBrowser.selectedTab = {T('Page 3')}"); time.sleep(0.3)

# ── drag a tab onto another: the cue, then a new group and its editor ──
def cue():
    return m.js(f"""const bg = {T('Page 1')}.querySelector('.tab-background');
return [gBrowser.tabContainer.hasAttribute('movingtab-group'), bg.hasAttribute('dragover-groupTarget'), getComputedStyle(bg).boxShadow]""")
def cue_and_shot():
    c = cue(); pic('drag-indicator'); return c
c = drag(T('Page 3'), T('Page 1'), 0.5, cue_and_shot, group=True)
check('holding a tab half over another shows the "make a group" cue on it', c[0] and c[1] and 'inset' in c[2] and '2px' in c[2], c)
g = m.js("return gBrowser.tabGroups.map(g => [g.tabs.map(t => t.label).join(), g.label])")
check('dropping it there makes a group of the two tabs', g == [['Page 1,Page 3', '']], g)
ED = """const p = gBrowser.tabGroupMenu.panel;
return [p.state, p.classList.contains('tab-group-editor-mode-create'), document.activeElement?.id]"""
EDITOR_READY = lambda v: v[0] == 'open' and v[2] == 'tab-group-name'  # popupshown: Firefox focuses the name field then
ed = until(ED, EDITOR_READY)
check('the group editor opens to name it, the name field focused', ed == ['open', True, 'tab-group-name'], ed)
m.js("ufEU.sendString('Research', window)")
m.js("ufEU.synthesizeMouseAtCenter(gBrowser.tabGroupMenu.panel.querySelector('input[value=green] + .tab-group-editor-swatch'), {}, window)")
time.sleep(0.3)
look = m.js("""const p = gBrowser.tabGroupMenu.panel, cs = e => getComputedStyle(e);
const card = p.shadowRoot.querySelector('[part~=content]'), sw = p.querySelector('input:checked + .tab-group-editor-swatch');
return {bg: cs(card).backgroundColor, radius: cs(card).borderRadius, field: cs(p.querySelector('#tab-group-name')).borderRadius,
  swatch: [cs(sw).borderRadius, cs(sw).width, cs(sw).borderTopColor == cs(sw).backgroundColor]}""")
check('the editor is a rounded, nearly opaque card with round swatches, the chosen one ringed in its colour',
      look['radius'] == '14px' and look['field'] == '8px' and look['swatch'] == ['50%', '22px', True] and
      float(look['bg'].rstrip(')').split(',')[-1]) >= 0.9, look)
DONE = "ufEU.synthesizeMouseAtCenter(document.getElementById('tab-group-editor-button-create'), {}, window)"
m.js(DONE)
g = until(f"const g = {G('Research')}; return g && [g.color, gBrowser.tabGroupMenu.panel.state]", lambda v: v == ['green', 'closed'])
check('typing a name, picking a colour and Done name and colour the group', g == ['green', 'closed'], g)

# ── the label: a pill in the group's colour; click to fold and unfold, with the animation ──
m.js(f"gBrowser.selectedTab = gBrowser.tabs[0]"); time.sleep(0.3)
LABEL = f"{G('Research')}.labelElement"
def label_look():
    return m.js(f"""const l = {LABEL}, cs = getComputedStyle(l);
const a = c => {{ const m = /\\/ ([\\d.]+)\\)|rgba\\([^)]*, ([\\d.]+)\\)/.exec(c); return m ? +(m[1] ?? m[2]) : 1 }};
return [cs.borderRadius, a(cs.backgroundColor), Math.round(l.getBoundingClientRect().height)]""")
lk = label_look()
check('an open group\'s label is a pill with a soft tint of its colour', lk[0] == '11px' and lk[1] < 0.3 and lk[2] == 22, lk)
tint = m.js(f"return getComputedStyle({T('Page 1')}.querySelector('.tab-background')).backgroundColor")
check('its tabs carry a faint wash of the group colour', tint not in ('rgba(0, 0, 0, 0)', 'transparent'), tint)
shot('expanded')
TR = f"const t = {T('Page 1')}, s = getComputedStyle(t), k = getComputedStyle(t.querySelector('.tab-stack')); return [s.transitionProperty, s.transitionDuration, k.transitionProperty, k.transitionDuration]"
tr = m.js(TR)
check('group tabs fold with a 200 ms width + slide/fade transition', 'max-width' in tr[0] and '0.2s' in tr[1] and 'opacity' in tr[2] and 'transform' in tr[2] and '0.2s' in tr[3], tr)
other = m.js(f"return getComputedStyle({T('Page 2')}).transitionDuration")
check('tabs outside groups keep Firefox\'s own timing', '0.1s' in other and '0.2s' not in other, other)
x, y = center(LABEL)
click_at(x, y); away()
fold = until(f"""const g = {G('Research')};
return [g.collapsed, g.tabs.map(t => Math.round(t.getBoundingClientRect().width)), g.tabs.map(t => getComputedStyle(t.querySelector('.tab-stack')).opacity)]""",
             lambda v: v[0] and v[1] == [0, 0] and v[2] == ['0', '0'])
check('a click on the label folds the group: its tabs slide away into it', fold[0] and fold[1] == [0, 0] and fold[2] == ['0', '0'], fold)
lk = label_look()
check('a folded group\'s label is a solid pill', lk[0] == '11px' and lk[1] == 1, lk)
shot('collapsed')
# One frame half way through unfolding: pause the transitions at 70 ms, picture it, then let them finish.
m.js(f"""const g = {G('Research')}; g.collapsed = false;
for (const a of [...g.tabs.flatMap(t => t.getAnimations({{subtree: true}})), ...g.labelElement.getAnimations()]) {{ a.pause(); a.currentTime = 70; }}""")
mid = m.js(f"return {G('Research')}.tabs.map(t => [Math.round(t.getBoundingClientRect().width), +(+getComputedStyle(t.querySelector('.tab-stack')).opacity).toFixed(2)])")
pic('mid-animation')
m.js("for (const a of document.getAnimations()) if (a.playState == 'paused') a.finish()"); time.sleep(0.4)
check('mid-way through unfolding the tabs are part grown and part faded in', all(0 < w < 180 and 0 < o < 1 for w, o in mid), mid)
m.js(f"{G('Research')}.collapsed = true"); time.sleep(0.5)
click_at(*center(LABEL)); away()
UNFOLDED = f"""const g = {G('Research')};
return [g.collapsed, g.tabs.every(t => t.getBoundingClientRect().width > 100), g.tabs.map(t => getComputedStyle(t.querySelector('.tab-stack')).opacity)]"""
unfold = until(UNFOLDED, lambda v: v == [False, True, ['1', '1']])
check('another click unfolds it, its tabs fully back', unfold == [False, True, ['1', '1']], unfold)
# Resting on a folded label shows Firefox's preview of its tabs; a click still unfolds.
m.js(f"{G('Research')}.collapsed = true"); time.sleep(0.5)
x, y = center(LABEL)
pointer({"type": "pointerMove", "x": x - 30, "y": y, "duration": 50}, {"type": "pointerMove", "x": x, "y": y, "duration": 200})
pv = until("return document.getElementById('tabgroup-preview-panel')?.state", lambda v: v == 'open', 8)  # the pointer rests meanwhile
pointer({"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}); away()
check('resting on a folded label previews its tabs, and a click still unfolds it',
      pv == 'open' and until(f"return {G('Research')}.collapsed", lambda v: not v) is False, pv)
until(UNFOLDED, lambda v: v == [False, True, ['1', '1']])  # the label moves while the group unfolds: aim once it's done

# ── right-click the label: the same editor, to rename and recolour ──
click_at(*center(LABEL), button=2)
ed = until(ED, EDITOR_READY)[:2]
check('right-clicking the label opens the group editor', ed == ['open', False], ed)
m.js("""const p = gBrowser.tabGroupMenu.panel, i = p.querySelector('#tab-group-name'); i.focus(); i.select();
ufEU.sendString('Reading', window);
ufEU.synthesizeMouseAtCenter(p.querySelector('input[value=orange] + .tab-group-editor-swatch'), {}, window);""")
time.sleep(0.3)
g = m.js("return gBrowser.tabGroups.map(g => [g.label, g.color])")
check('…where the name and colour change live', g == [['Reading', 'orange']], g)
m.js("gBrowser.tabGroupMenu.close()")
until("return gBrowser.tabGroupMenu.panel.state", lambda v: v == 'closed')
LABEL = f"{G('Reading')}.labelElement"

# ── dragging tabs out ──
s0 = strip()
drag(T('Page 1'), T('Page 3'), 0.9)
s = strip()
check('dragging a tab past the end of its group drops it out, right next to the group', s == 'New Tab | Page 3@Reading | Page 1 | Page 2 | Page 4 | Page 5', [s0, s])
m.js(f"{G('Reading')}.addTabs([{T('Page 1')}])"); time.sleep(0.5)
drag(T('Page 3'), T('Page 4'), 0.9)
s = strip()
check('…and anywhere else in the strip, out of the group', s == 'New Tab | Page 1@Reading | Page 2 | Page 4 | Page 3 | Page 5', s)
m.js(f"{G('Reading')}.collapsed = true"); time.sleep(0.5)
def label_cue():
    return m.js(f"const l = {LABEL}; return [l.hasAttribute('dragover-groupTarget'), getComputedStyle(l).boxShadow]")
c = drag(T('Page 3'), LABEL, 0.5, label_cue, group=True)
check('holding a tab over a folded group\'s label rings it', c[0] and '3px' in c[1], c)
g = m.js(f"return {G('Reading')}.tabs.map(t => t.label)")
check('dropping it there adds it to the group', g == ['Page 1', 'Page 3'], g)

# ── folding the group with the active tab: that tab stays, with a "+1" ──
m.js(f"gBrowser.selectedTab = {T('Page 3')}")
act = until(f"""const g = {G('Reading')}, a = {T('Page 3')}, o = g.querySelector('.tab-group-overflow-count');
return [g.collapsed, Math.round(a.getBoundingClientRect().width) > 100, getComputedStyle(a.querySelector('.tab-stack')).opacity,
  Math.round({T('Page 1')}.getBoundingClientRect().width), o && getComputedStyle(o.parentNode).display, o?.textContent]""",
            lambda v: v[:5] == [True, True, '1', 0, 'flex'])
check('a folded group keeps its active tab showing, with a count of the rest', act[:5] == [True, True, '1', 0, 'flex'], act)
shot('collapsed-active')
m.js(f"gBrowser.selectedTab = gBrowser.tabs[0]"); time.sleep(0.5)

# ── dragging a whole group by its label: its tabs come back in full ──
m.js(f"{G('Reading')}.collapsed = false"); time.sleep(0.5)
drag(LABEL, T('Page 5'), 0.9)
s = strip()
wg = until(f"""const g = {G('Reading')}; return [g.collapsed, g.tabs.map(t => Math.round(t.getBoundingClientRect().width) > 100),
  g.tabs.map(t => getComputedStyle(t.querySelector('.tab-stack')).opacity)]""", lambda v: v == [False, [True, True], ['1', '1']])
check('a group dragged by its label moves as a whole', s.startswith('New Tab | Page 2 | Page 4 | ') and 'Page 1@Reading | Page 3@Reading' in s, s)
check('…and unfolds again with every tab fully shown', wg == [False, [True, True], ['1', '1']], wg)

# ── closing tabs in and around groups leaves nothing behind ──
m.js(P + f"""const g = {G('Reading')}; const a = gBrowser.addTab('data:text/html,<title>Temp A</title>a', {{triggeringPrincipal:P}});
const b = gBrowser.addTab('data:text/html,<title>Temp B</title>b', {{triggeringPrincipal:P}}); g.addTabs([a, b]);""")
# Aim at the close button once both new tabs have loaded and finished growing in (under load that takes a while).
opened('Temp A', 'Temp B')
x, y = m.js(f"const t = {T('Temp A')}; t.querySelector('.tab-close-button').style.opacity = 1; const r = t.querySelector('.tab-close-button').getBoundingClientRect(); return [Math.round(r.x+r.width/2), Math.round(r.y+r.height/2)]")
pointer({"type": "pointerMove", "x": x, "y": y, "duration": 50}, {"type": "pause", "duration": 300},
        {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0})
away()
# A closing tab is removed when its shrink transition ends: wait for that, so only a tab that never finishes fails.
CLOSED = lambda label: f"return [{STUCK[len('return '):]}, !{T(label)}]"
CLEAN = lambda v: v == [[0, 0, 0], True]
st = until(CLOSED('Temp A'), CLEAN)
check('a tab closed with the mouse inside an open group is gone, nothing stuck closing', CLEAN(st), st)
m.js(f"{G('Reading')}.collapsed = true"); time.sleep(0.5)
m.js(f"gBrowser.removeTab({T('Temp B')}, {{animate: true}})")
st = until(CLOSED('Temp B'), CLEAN)
check('…and one closed inside a folded group', CLEAN(st), st)
m.js(f"{G('Reading')}.collapsed = false"); time.sleep(0.5)
m.js(P + "gBrowser.selectedTab = gBrowser.addTab('data:text/html,<title>Temp C</title>c', {triggeringPrincipal:P})")
opened('Temp C')
m.js(f"{G('Reading')}.addTabs([{T('Temp C')}])"); time.sleep(0.4)
m.js(f"{G('Reading')}.collapsed = true; gBrowser.removeTab({T('Temp C')}, {{animate: true}})")
st = until(CLOSED('Temp C'), CLEAN)
check('…and the active tab closed just as its group folds', CLEAN(st), st)
m.js(f"{G('Reading')}.collapsed = false"); time.sleep(0.5)
m.js(P + f"{G('Reading')}.addTabs([gBrowser.addTab('data:text/html,<title>Temp D</title>d', {{triggeringPrincipal:P}})])")
opened('Temp D')
m.js(f"gBrowser.removeTab({T('Temp D')}, {{animate: true}}); {G('Reading')}.collapsed = true")
st = until(CLOSED('Temp D'), CLEAN)
check('…and a tab mid-way through closing when its group folds', CLEAN(st), st)
m.js(f"{G('Reading')}.collapsed = false"); time.sleep(0.5)

# ── reduced motion: no slide, no fade ──
m.js("Services.prefs.setIntPref('ui.prefersReducedMotion', 1)")
rm = until("return matchMedia('(prefers-reduced-motion: reduce)').matches", bool)
tr = until(TR, lambda v: '0.2s' not in v[1])  # the style sheets' media queries are re-evaluated a moment after matchMedia
check('with reduced motion the group folds without the animation', rm and '0.2s' not in tr[1] and tr[3] in ('0s', ''), [rm, tr])
m.js("Services.prefs.clearUserPref('ui.prefersReducedMotion')")
until(TR, lambda v: '0.2s' in v[1]); frames()  # applied (see GLASS_SHOWN)

# ── workspaces: each workspace shows its own groups only ──
base = m.js(f"return WebExtensionPolicy.getByID('{ID}').getURL('')")
m.js("const t=gBrowser.addTab(arguments[0],{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()}); gBrowser.pinTab(t); gBrowser.selectedTab=t;", [base + 'options/options.html'])
time.sleep(1.5)
def bx(code):
    m.ctx('content')
    for h in handles():
        m.cmd("WebDriver:SwitchToWindow", {"handle": h, "focus": False})
        if m.js("return location.href").endswith('options/options.html'): break
    r = m.js("const done=arguments[arguments.length-1];(async()=>{" + code + "})().then(done,e=>done('ERR '+e))", async_=True)
    m.ctx('chrome'); return r
# The add-on switches workspaces asynchronously: wait until the strip shows only the target workspace's tabs.
SHOWN = "return gBrowser.visibleTabs.filter(t => !t.pinned).map(t => t.label)"
IN_WS = {'1': lambda v: 'Page 2' in v and 'Spec' not in v and 'Board' not in v,
         '2': lambda v: 'Page 2' not in v and len(v) > 0}
def alt(key):
    m.ctx('chrome'); m.keys('', key)
    until(SHOWN, IN_WS[key]); time.sleep(0.3)
LABEL_W = "const g = gBrowser.tabGroups.find(g => g.label == arguments[0]); return g ? Math.round(g.querySelector('.tab-group-label-container').getBoundingClientRect().width) : -1"
bx("return browser.runtime.sendMessage({type:'ws:create', name:'Work', icon:'💼'})")
alt('2')
m.js(P + "for (const n of ['Spec', 'Board']) gBrowser.addTab('data:text/html,<title>'+n+'</title>'+n, {triggeringPrincipal:P});")
opened('Spec', 'Board')
m.js(f"gBrowser.selectedTab = {T('Board')}"); time.sleep(0.3)
drag(T('Board'), T('Spec'), 0.5, cue, group=True)
# The editor takes focus once it has finished opening (popupshown); keys typed before that are lost, in Firefox as for a user.
c = [until(ED, EDITOR_READY)[0], m.js("return gBrowser.tabGroups.length")]
m.js("ufEU.sendString('Sprint', window); ufEU.synthesizeKey('KEY_Enter', {}, window)")
NAMED = "return [gBrowser.tabGroupMenu.panel.state, gBrowser.tabGroups.map(g => g.label)]"
e = until(NAMED, lambda v: v == ['closed', ['Reading', 'Sprint']])
check('Enter in the name field finishes the new group', e == ['closed', ['Reading', 'Sprint']], e + [m.js("return document.activeElement?.id")])
m.js("gBrowser.tabGroupMenu.close()")
s = strip()
check('in a second workspace, with the first one\'s tabs hidden in the strip, dragging still makes a group', c == ['open', 2] and s.endswith('Spec@Sprint | Board@Sprint'), [c, s])
LABELS = f"const w = l => {{ {LABEL_W.replace('arguments[0]', 'l')} }}; return [w('Sprint'), w('Reading')]"
w = until(LABELS, lambda v: v[0] > 0 and v[1] == 0)
check('…and only that workspace\'s group label shows', w[0] > 0 and w[1] == 0, w)
shot('workspace-work')
m.js(f"const g = {G('Sprint')}; if (g) g.collapsed = true"); time.sleep(0.4)
alt('1')
w = until(LABELS, lambda v: v[1] > 0 and v[0] <= 0)
check('back in Home: its group shows, the other workspace\'s doesn\'t', w[1] > 0 and w[0] == 0, w[::-1])
alt('2')
g = until(f"const g = {G('Sprint')}; return g && [g.collapsed, Math.round(g.querySelector('.tab-group-label-container').getBoundingClientRect().width) > 0]",
          lambda v: v == [True, True])
check('a group folded in a workspace is still folded when you come back', g == [True, True], g)
alt('1')
st = until(STUCK, lambda v: v == [0, 0, 0])
check('no tab is left stuck closing', st == [0, 0, 0], st)

print('done', OUT, f"{sum(checks.values())}/{len(checks)} passed")
