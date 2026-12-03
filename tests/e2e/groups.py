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
def handles():
    h = m.cmd("WebDriver:GetWindowHandles"); return h.get("value", h) if isinstance(h, dict) else h
def pointer(*acts):
    m.cmd("WebDriver:PerformActions", {"actions": [{"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": list(acts)}]})
def click_at(x, y, button=0):
    pointer({"type": "pointerMove", "x": x, "y": y, "duration": 50}, {"type": "pause", "duration": 100},
            {"type": "pointerDown", "button": button}, {"type": "pointerUp", "button": button})
def away():
    pointer({"type": "pointerMove", "x": 600, "y": 400, "duration": 50})
def center(js):
    return m.js(f"const r=({js}).getBoundingClientRect(); return [Math.round(r.x+r.width/2), Math.round(r.y+r.height/2)]")
# Marionette screenshots don't show macOS vibrancy (the strip comes out on white): pictures use the opaque frame,
# the checks run with the glass frame users get.
GLASS = 'widget.macos.titlebar-blend-mode.behind-window'
def pic(name):
    m.js(f"Services.prefs.setBoolPref('{GLASS}', false)"); time.sleep(0.2)
    m.shot(f'{OUT}/{name}.png')
    m.js(f"Services.prefs.setBoolPref('{GLASS}', true)"); time.sleep(0.6)  # the window's material changes; let it settle
def shot(name):
    m.ctx('chrome'); away(); time.sleep(0.3); pic(name)

# A drag held over a point, like a user waiting for the group cue, then dropped.
m.js("""const EU = { window, parent: window, _EU_Ci: Ci, _EU_Cc: Cc };
Services.scriptloader.loadSubScript('chrome://remote/content/external/EventUtils.js', EU);
window.ufEU = EU;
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
def drag(src, dest, frac, before_drop=None):
    m.js(f"ufDrag.start({src}, {dest}, {frac})")
    time.sleep(0.45)  # longer than browser.tabs.dragDrop.createGroup.delayMS (240)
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
c = drag(T('Page 3'), T('Page 1'), 0.5, cue_and_shot)
check('holding a tab half over another shows the "make a group" cue on it', c[0] and c[1] and 'inset' in c[2] and '2px' in c[2], c)
g = m.js("return gBrowser.tabGroups.map(g => [g.tabs.map(t => t.label).join(), g.label])")
check('dropping it there makes a group of the two tabs', g == [['Page 1,Page 3', '']], g)
ed = m.js("""const p = gBrowser.tabGroupMenu.panel;
return [p.state, p.classList.contains('tab-group-editor-mode-create'), document.activeElement?.id]""")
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
m.js(DONE); time.sleep(0.5)
g = m.js(f"const g = {G('Research')}; return g && [g.color, gBrowser.tabGroupMenu.panel.state]")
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
click_at(x, y); away(); time.sleep(0.6)
fold = m.js(f"""const g = {G('Research')};
return [g.collapsed, g.tabs.map(t => Math.round(t.getBoundingClientRect().width)), g.tabs.map(t => getComputedStyle(t.querySelector('.tab-stack')).opacity)]""")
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
click_at(*center(LABEL)); away(); time.sleep(0.6)
unfold = m.js(f"""const g = {G('Research')};
return [g.collapsed, g.tabs.every(t => t.getBoundingClientRect().width > 100), g.tabs.map(t => getComputedStyle(t.querySelector('.tab-stack')).opacity)]""")
check('another click unfolds it, its tabs fully back', unfold == [False, True, ['1', '1']], unfold)
# Resting on a folded label shows Firefox's preview of its tabs; a click still unfolds.
m.js(f"{G('Research')}.collapsed = true"); time.sleep(0.5)
x, y = center(LABEL)
pointer({"type": "pointerMove", "x": x - 30, "y": y, "duration": 50}, {"type": "pointerMove", "x": x, "y": y, "duration": 200}, {"type": "pause", "duration": 1500})
pv = m.js("return document.getElementById('tabgroup-preview-panel')?.state")
pointer({"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}); away(); time.sleep(0.6)
check('resting on a folded label previews its tabs, and a click still unfolds it', pv == 'open' and not m.js(f"return {G('Research')}.collapsed"), pv)

# ── right-click the label: the same editor, to rename and recolour ──
click_at(*center(LABEL), button=2); time.sleep(0.6)
ed = m.js("const p = gBrowser.tabGroupMenu.panel; return [p.state, p.classList.contains('tab-group-editor-mode-create')]")
check('right-clicking the label opens the group editor', ed == ['open', False], ed)
m.js("""const p = gBrowser.tabGroupMenu.panel, i = p.querySelector('#tab-group-name'); i.focus(); i.select();
ufEU.sendString('Reading', window);
ufEU.synthesizeMouseAtCenter(p.querySelector('input[value=orange] + .tab-group-editor-swatch'), {}, window);""")
time.sleep(0.3)
g = m.js("return gBrowser.tabGroups.map(g => [g.label, g.color])")
check('…where the name and colour change live', g == [['Reading', 'orange']], g)
m.js("gBrowser.tabGroupMenu.close()"); time.sleep(0.5)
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
c = drag(T('Page 3'), LABEL, 0.5, label_cue)
check('holding a tab over a folded group\'s label rings it', c[0] and '3px' in c[1], c)
g = m.js(f"return {G('Reading')}.tabs.map(t => t.label)")
check('dropping it there adds it to the group', g == ['Page 1', 'Page 3'], g)

# ── folding the group with the active tab: that tab stays, with a "+1" ──
m.js(f"gBrowser.selectedTab = {T('Page 3')}"); time.sleep(0.5)
act = m.js(f"""const g = {G('Reading')}, a = {T('Page 3')}, o = g.querySelector('.tab-group-overflow-count');
return [g.collapsed, Math.round(a.getBoundingClientRect().width) > 100, getComputedStyle(a.querySelector('.tab-stack')).opacity,
  Math.round({T('Page 1')}.getBoundingClientRect().width), o && getComputedStyle(o.parentNode).display, o?.textContent]""")
check('a folded group keeps its active tab showing, with a count of the rest', act[:5] == [True, True, '1', 0, 'flex'], act)
shot('collapsed-active')
m.js(f"gBrowser.selectedTab = gBrowser.tabs[0]"); time.sleep(0.5)

# ── dragging a whole group by its label: its tabs come back in full ──
m.js(f"{G('Reading')}.collapsed = false"); time.sleep(0.5)
drag(LABEL, T('Page 5'), 0.9)
time.sleep(0.5)
s = strip()
wg = m.js(f"""const g = {G('Reading')}; return [g.collapsed, g.tabs.map(t => Math.round(t.getBoundingClientRect().width) > 100),
  g.tabs.map(t => getComputedStyle(t.querySelector('.tab-stack')).opacity)]""")
check('a group dragged by its label moves as a whole', s.startswith('New Tab | Page 2 | Page 4 | ') and 'Page 1@Reading | Page 3@Reading' in s, s)
check('…and unfolds again with every tab fully shown', wg == [False, [True, True], ['1', '1']], wg)

# ── closing tabs in and around groups leaves nothing behind ──
m.js(P + f"""const g = {G('Reading')}; const a = gBrowser.addTab('data:text/html,<title>Temp A</title>a', {{triggeringPrincipal:P}});
const b = gBrowser.addTab('data:text/html,<title>Temp B</title>b', {{triggeringPrincipal:P}}); g.addTabs([a, b]);""")
time.sleep(1.2)
x, y = m.js(f"const t = {T('Temp A')}; t.querySelector('.tab-close-button').style.opacity = 1; const r = t.querySelector('.tab-close-button').getBoundingClientRect(); return [Math.round(r.x+r.width/2), Math.round(r.y+r.height/2)]")
pointer({"type": "pointerMove", "x": x, "y": y, "duration": 50}, {"type": "pause", "duration": 300},
        {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0})
time.sleep(1); away(); time.sleep(0.6)
st = m.js(STUCK)
check('a tab closed with the mouse inside an open group is gone, nothing stuck closing', st == [0, 0, 0] and m.js(f"return !{T('Temp A')}"), st)
m.js(f"{G('Reading')}.collapsed = true"); time.sleep(0.5)
m.js(f"gBrowser.removeTab({T('Temp B')}, {{animate: true}})"); time.sleep(1)
st = m.js(STUCK)
check('…and one closed inside a folded group', st == [0, 0, 0] and m.js(f"return !{T('Temp B')}"), st)
m.js(f"{G('Reading')}.collapsed = false"); time.sleep(0.5)
m.js(P + "gBrowser.selectedTab = gBrowser.addTab('data:text/html,<title>Temp C</title>c', {triggeringPrincipal:P})"); time.sleep(1)
m.js(f"{G('Reading')}.addTabs([{T('Temp C')}])"); time.sleep(0.4)
m.js(f"{G('Reading')}.collapsed = true; gBrowser.removeTab({T('Temp C')}, {{animate: true}})"); time.sleep(1)
st = m.js(STUCK)
check('…and the active tab closed just as its group folds', st == [0, 0, 0] and m.js(f"return !{T('Temp C')}"), st)
m.js(f"{G('Reading')}.collapsed = false"); time.sleep(0.5)
m.js(P + f"{G('Reading')}.addTabs([gBrowser.addTab('data:text/html,<title>Temp D</title>d', {{triggeringPrincipal:P}})])"); time.sleep(1.2)
m.js(f"gBrowser.removeTab({T('Temp D')}, {{animate: true}}); {G('Reading')}.collapsed = true"); time.sleep(1)
st = m.js(STUCK)
check('…and a tab mid-way through closing when its group folds', st == [0, 0, 0] and m.js(f"return !{T('Temp D')}"), st)
m.js(f"{G('Reading')}.collapsed = false"); time.sleep(0.5)

# ── reduced motion: no slide, no fade ──
m.js("Services.prefs.setIntPref('ui.prefersReducedMotion', 1)"); time.sleep(0.5)
rm = m.js("return matchMedia('(prefers-reduced-motion: reduce)').matches")
tr = m.js(TR)
check('with reduced motion the group folds without the animation', rm and '0.2s' not in tr[1] and tr[3] in ('0s', ''), [rm, tr])
m.js("Services.prefs.clearUserPref('ui.prefersReducedMotion')"); time.sleep(0.3)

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
def alt(key):
    m.ctx('chrome'); m.keys('', key); time.sleep(1.2)
LABEL_W = "const g = gBrowser.tabGroups.find(g => g.label == arguments[0]); return g ? Math.round(g.querySelector('.tab-group-label-container').getBoundingClientRect().width) : -1"
bx("return browser.runtime.sendMessage({type:'ws:create', name:'Work', icon:'💼'})")
alt('2')
m.js(P + "for (const n of ['Spec', 'Board']) gBrowser.addTab('data:text/html,<title>'+n+'</title>'+n, {triggeringPrincipal:P});"); time.sleep(1.5)
m.js(f"gBrowser.selectedTab = {T('Board')}"); time.sleep(0.3)
c = drag(T('Board'), T('Spec'), 0.5, cue)
c = m.js("return [gBrowser.tabGroupMenu.panel.state, gBrowser.tabGroups.length]")
m.js("ufEU.sendString('Sprint', window); ufEU.synthesizeKey('KEY_Enter', {}, window)"); time.sleep(0.5)
check('Enter in the name field finishes the new group', m.js("return [gBrowser.tabGroupMenu.panel.state, gBrowser.tabGroups.map(g => g.label)]") == ['closed', ['Reading', 'Sprint']],
      m.js("return [gBrowser.tabGroupMenu.panel.state, gBrowser.tabGroups.map(g => g.label), document.activeElement?.id]"))
m.js("gBrowser.tabGroupMenu.close()"); time.sleep(0.3)
s = strip()
check('in a second workspace, with the first one\'s tabs hidden in the strip, dragging still makes a group', c == ['open', 2] and s.endswith('Spec@Sprint | Board@Sprint'), [c, s])
check('…and only that workspace\'s group label shows', m.js(LABEL_W, ['Sprint']) > 0 and m.js(LABEL_W, ['Reading']) == 0,
      [m.js(LABEL_W, ['Sprint']), m.js(LABEL_W, ['Reading'])])
shot('workspace-work')
m.js(f"{G('Sprint')}.collapsed = true"); time.sleep(0.4)
alt('1')
check('back in Home: its group shows, the other workspace\'s doesn\'t', m.js(LABEL_W, ['Reading']) > 0 and m.js(LABEL_W, ['Sprint']) == 0,
      [m.js(LABEL_W, ['Reading']), m.js(LABEL_W, ['Sprint'])])
alt('2')
g = m.js(f"const g = {G('Sprint')}; return [g.collapsed, Math.round(g.querySelector('.tab-group-label-container').getBoundingClientRect().width) > 0]")
check('a group folded in a workspace is still folded when you come back', g == [True, True], g)
alt('1')
st = m.js(STUCK)
check('no tab is left stuck closing', st == [0, 0, 0], st)

print('done', OUT, f"{sum(checks.values())}/{len(checks)} passed")
