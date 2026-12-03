# Per-workspace logins (containers) in a throwaway Firefox (theme + extension). Prints PASS/FAIL and saves screenshots.
# usage: [UF_PORT=2828] [UF_PROFILE=ultrafox-e2e-profile] [UF_HTTP=8834] python3 containers.py <outdir> [dark]
import sys, time, os, subprocess, threading, base64
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from marionette import M

OUT = sys.argv[1]; DARK = len(sys.argv) > 2 and sys.argv[2] == 'dark'
PORT = int(os.environ.get('UF_PORT', '2828')); HTTP = int(os.environ.get('UF_HTTP', '8834'))
os.makedirs(OUT, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.abspath(os.path.join(HERE, '..', '..', 'extension'))
ID = '{b874cd06-da92-4e0a-b85a-b79c6f8bf33f}'
BTN = '_b874cd06-da92-4e0a-b85a-b79c6f8bf33f_-browser-action'
SITE = f'http://127.0.0.1:{HTTP}'

class Page(BaseHTTPRequestHandler):
    """Any path: a page with a link that opens in a new tab. Cookies are set from the page (document.cookie)."""
    def do_GET(s):
        body = f'<!doctype html><title>{s.path}</title><h1>{s.path}</h1><a id="l" href="/linked" target="_blank">link</a>'.encode()
        s.send_response(200); s.send_header('Content-Type', 'text/html'); s.send_header('Content-Length', str(len(body))); s.end_headers(); s.wfile.write(body)
    def log_message(s, *a): pass
srv = ThreadingHTTPServer(('127.0.0.1', HTTP), Page)
threading.Thread(target=srv.serve_forever, daemon=True).start()

subprocess.run([os.path.join(HERE, 'launch.sh')] + (['dark'] if DARK else []), check=True)
m = M(port=PORT)
m.ctx('chrome')
user_context_pref = m.js("return Services.prefs.getBoolPref('privacy.userContext.enabled', false)")
m.install(EXT); time.sleep(2)
checks = {}
def check(name, ok, detail=''):
    checks[name] = ok
    print(('PASS ' if ok else 'FAIL ') + name + (f'  ({detail})' if not ok and detail != '' else ''))

def handles():
    h = m.cmd("WebDriver:GetWindowHandles"); return h.get("value", h) if isinstance(h, dict) else h
def ext_page():
    """Settings as a pinned tab (shown in every workspace, never moved between containers) drives the extension API."""
    m.ctx('chrome')
    base = m.js(f"return WebExtensionPolicy.getByID('{ID}').getURL('')")
    m.js("const t=gBrowser.addTab(arguments[0],{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()}); gBrowser.pinTab(t); gBrowser.selectedTab=t;", [base + 'options/options.html'])
    time.sleep(1.5)
    return base
def in_tab(suffix, code, async_=False):
    """Run `code` in the content of the tab whose URL ends with `suffix`."""
    m.ctx('content')
    for h in handles():
        m.cmd("WebDriver:SwitchToWindow", {"handle": h, "focus": False})
        try: href = m.js("return location.href")
        except RuntimeError: continue
        if href.endswith(suffix):
            if async_: return m.js("const done=arguments[arguments.length-1];(async()=>{" + code + "})().then(done,e=>done('ERR '+e))", async_=True)
            return m.js(code)
    return 'no tab ' + suffix
def bx(code): return in_tab("options/options.html", "const Q=async u=>(await browser.tabs.query({})).filter(t=>t.url===u);" + code, async_=True)
def chrome(code, args=None): m.ctx('chrome'); return m.js(code, args or [])
def visible():
    return chrome("return gBrowser.visibleTabs.filter(t=>!t.pinned).map(t=>[t.linkedBrowser.currentURI.spec.replace(/^moz-extension:\\/\\/[^/]+\\//,'ext:'), t.getAttribute('usercontextid')||'0'])")
def alt(key): m.ctx('chrome'); m.keys('', key); time.sleep(1.5)
def cmd(key, wait=1.5): m.ctx('chrome'); m.keys('', key); time.sleep(wait)
def type_url(url):
    """⌘T, then type an address and press Enter, like a person would."""
    cmd('t')
    chrome("gURLBar.focus(); gURLBar.value=arguments[0]; gURLBar.handleCommand()", [url]); time.sleep(2)
def ws_list(): return bx("return browser.runtime.sendMessage({type:'ws:list'})")
def ws_by(name): return next(w for w in ws_list()['list'] if w['name'] == name)
def tab_store(url): return bx(f"const [t]=await Q({url!r}); return t ? t.cookieStoreId : 'none'")
def cookie(suffix): return in_tab(suffix, "return document.cookie")
def chrome_shot(name): m.ctx('chrome'); m.shot(f'{OUT}/{name}.png')
def stop_background():
    m.ctx('chrome')
    m.js("const done=arguments[arguments.length-1]; WebExtensionPolicy.getByID(arguments[0]).extension.terminateBackground({disableResetIdleForTest:true}).then(()=>done(1), e=>done(String(e)))", [ID], async_=True)
    time.sleep(0.5)
    return m.js("return WebExtensionPolicy.getByID(arguments[0]).extension.backgroundState", [ID])

base = ext_page()
# Every request to the page server, with the container it left in (0 = Firefox's default one).
chrome("""window.__req = []; Services.obs.addObserver({ observe(s) { const ch = s.QueryInterface(Ci.nsIHttpChannel);
  if (ch.URI.spec.startsWith(arguments[0])) window.__req.push([ch.URI.spec, ch.loadInfo.originAttributes.userContextId]); } }, 'http-on-opening-request')""".replace('arguments[0]', repr(SITE)))
def default_requests(path): return chrome("return window.__req.filter(([u, c]) => u === arguments[0] && c === 0).length", [SITE + path])
check('Firefox has containers turned on', user_context_pref is True or chrome("return Services.prefs.getBoolPref('privacy.userContext.enabled')") is True)

# A workspace made before this feature: stored without any container fields.
bx("""const {workspaces:s}=await browser.storage.local.get('workspaces');
await browser.storage.local.set({workspaces:{...(s||{active:'home'}), list:[{id:'home',name:'Home',icon:'🏠'},{id:'legacy',name:'Old',icon:'📁'}]}}); return 1""")

# ── a new workspace gets its own container ──
work = bx("return browser.runtime.sendMessage({type:'ws:create', name:'Work', icon:'💼'})")
c = bx(f"try {{ return await browser.contextualIdentities.get({work.get('cookieStoreId', '')!r}); }} catch (e) {{ return 'ERR '+e; }}")
WORK = work.get('cookieStoreId')
check('creating "Work" makes a container named Work', isinstance(c, dict) and c['name'] == 'Work' and work.get('ownContainer') is True, [work, c])
home = ws_by('Home')
check('Home and the pre-existing workspace stay without a container', home['container'] is None and ws_by('Old')['container'] is None, [home, ws_by('Old')])
FOCUS = "return [gURLBar.focused, gBrowser.selectedTab.getAttribute('usercontextid') || '0']"
for _ in range(2): cmd('t'); chrome("gBrowser.removeTab(gBrowser.selectedTab)"); time.sleep(0.8)  # warm-up ⌘T in Home
alt('3')
v = visible()
check('switching to Work opens its first tab in Work\'s container', len(v) == 1 and v[0][1] == WORK.split('-')[-1], v)
m.ctx('chrome'); m.keys('', 't'); t0 = time.time()
swap = None
for _ in range(60):
    if chrome("return gBrowser.selectedTab.getAttribute('usercontextid')") == WORK.split('-')[-1]: swap = time.time() - t0; break
    time.sleep(0.05)
time.sleep(1)
print(f'     (⌘T → tab in Work\'s container after ~{int((swap or 0) * 1000)} ms, incl. Marionette polling)')
v = visible()
check('⌘T in Work: the new tab is in Work\'s container', swap is not None and len(v) == 2 and all(u == WORK.split('-')[-1] for _, u in v), v)
f = chrome(FOCUS)
check('…and the address bar has the focus', f == [True, WORK.split('-')[-1]], f)
# UltraFox Home in Work's container shows the same notes (they live in the add-on's storage, not the container's)
bx("await browser.storage.local.set({'note:cnt1': {id:'cnt1', title:'Container check note', body:'x', created:Date.now(), updated:Date.now()}}); return 1")
cmd('t', 2.5)
m.ctx('content')
seen = None
for h in handles():
    m.cmd("WebDriver:SwitchToWindow", {"handle": h, "focus": False})
    try:
        if m.js("return location.href").endswith('home/home.html') and m.js("return document.visibilityState") == 'visible':
            seen = m.js("return document.body.innerText.includes('Container check note')"); break
    except RuntimeError: pass
check('UltraFox Home in Work\'s container lists the same notes', seen is True, seen)
for _ in range(2): chrome("gBrowser.removeTab(gBrowser.selectedTab)"); time.sleep(0.8)
bx("await browser.storage.local.remove('note:cnt1'); return 1")
# ⌘T and typing an address at once, before the swap (awake here; again below with the event page unloaded)
m.ctx('chrome'); m.keys('', 't'); chrome("gURLBar.focus(); gURLBar.value=arguments[0]; gURLBar.handleCommand()", [SITE + '/fast1']); time.sleep(2.5)
check('⌘T and an address typed at once still load in Work\'s container', tab_store(SITE + '/fast1') == WORK, tab_store(SITE + '/fast1'))
print(f"     (…requests for it in Firefox's default container: {default_requests('/fast1')}, when typed before the new tab is reopened)")

# ── the goal: a login in Work isn't seen in Home ──
type_url(SITE + '/w1')
check('a typed URL in a new Work tab loads in Work\'s container', tab_store(SITE + '/w1') == WORK, tab_store(SITE + '/w1'))
check('…and no request for it left in Firefox\'s default container', default_requests('/w1') == 0, default_requests('/w1'))
in_tab('/w1', "document.cookie='uf=work; max-age=3600; path=/'; return 1")
type_url(SITE + '/w2')
check('positive control: another Work tab sees the Work cookie', 'uf=work' in cookie('/w2'), cookie('/w2'))
alt('1')
type_url(SITE + '/h1')
hs, ws_ = tab_store(SITE + '/h1'), tab_store(SITE + '/w2')
check('Home\'s tab is in Firefox\'s default container, Work\'s in Work\'s', hs == 'firefox-default' and ws_ == WORK, [hs, ws_])
check('COOKIE ISOLATION: Home does not see the cookie set in Work', 'uf=work' not in cookie('/h1') and cookie('/h1') == '', cookie('/h1'))
chrome_shot('strip-home')

# ── a link opened from a Work tab stays in Work's container (Firefox passes it on; UltraFox leaves it) ──
alt('3')
chrome("gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec.endsWith('/w1'))"); time.sleep(0.5)
in_tab('/w1', "document.getElementById('l').click(); return 1"); time.sleep(2)
check('a link opened from a Work tab is in Work\'s container and sees its cookie', tab_store(SITE + '/linked') == WORK and 'uf=work' in cookie('/linked'), [tab_store(SITE + '/linked'), cookie('/linked')])
check('…and stays in Work', bx(f"const [t]=await Q('{SITE}/linked'); return browser.sessions.getTabValue(t.id,'ws')") == work['id'])
# an external link (another app opening a URL) while in Work
chrome("window.browserDOMWindow.openURI(Services.io.newURI(arguments[0]), null, Ci.nsIBrowserDOMWindow.OPEN_NEWTAB, Ci.nsIBrowserDOMWindow.OPEN_EXTERNAL, Services.scriptSecurityManager.getSystemPrincipal())", [SITE + '/ext']); time.sleep(2.5)
check('a link from another app opens in Work\'s container', tab_store(SITE + '/ext') == WORK and 'uf=work' in cookie('/ext'), [tab_store(SITE + '/ext'), cookie('/ext')])
print(f"     (…its requests by container: {chrome('return window.__req.filter(([u]) => u === arguments[0]).map(([, c]) => c)', [SITE + '/ext'])})")
chrome_shot('strip-work')
m.ctx('chrome')
line = m.js("""const t=gBrowser.visibleTabs.find(t=>!t.pinned && !t.selected); const l=t.querySelector('.tab-context-line'); const r=l.getBoundingClientRect();
return [r.width, r.height, getComputedStyle(l).backgroundColor, getComputedStyle(l).display]""")
check('Firefox\'s own container line shows on Work\'s tabs with the theme', line[0] > 20 and line[1] >= 1 and line[2] not in ('rgba(0, 0, 0, 0)', 'transparent') and line[3] != 'none', line)

# ── moving a Home tab to Work (Spotlight "Move tab to …") reopens it in Work's container ──
alt('1')
tid = bx(f"return (await Q('{SITE}/h1'))[0].id")
h1_default = default_requests('/h1')  # loaded in Home: rightly in the default container
n_before = bx("return (await browser.tabs.query({})).length")
bx(f"await browser.runtime.sendMessage({{type:'open', item:{{kind:'action', id:'move-tab-ws', ws:{work['id']!r}}}, originTabId:{tid}}}); return 1"); time.sleep(1.5)
st = bx(f"const ts=await Q('{SITE}/h1'); return [ts.length, ts[0]?.cookieStoreId, ts[0]?.id !== {tid}, (await browser.runtime.sendMessage({{type:'ws:list'}})).active, ts[0] && await browser.sessions.getTabValue(ts[0].id,'ws')]")
check('Move tab to Work: reopened in Work\'s container at the same URL, and followed there', st[0] == 1 and st[1] == WORK and st[2] and st[3] == work['id'] and st[4] == work['id'], st)
check('…which now sees Work\'s cookie', 'uf=work' in cookie('/h1'), cookie('/h1'))
check('…and no tab was lost', bx("return (await browser.tabs.query({})).length") == n_before, n_before)
check('…and moving it sent no request in Firefox\'s default container', default_requests('/h1') == h1_default, [h1_default, default_requests('/h1')])

# ── archive + restore keeps the container ──
bx("const {settings}=await browser.storage.local.get('settings'); await browser.storage.local.set({settings:{...settings, autoArchive:true, archiveAfterHours: 0.0005}}); return 1")
arch = []
for _ in range(40):
    time.sleep(1)
    arch = bx("return (await browser.storage.local.get('archive')).archive || []")
    if any(e['url'] == SITE + '/w2' for e in arch): break
bx("const {settings}=await browser.storage.local.get('settings'); await browser.storage.local.set({settings:{...settings, autoArchive:false, archiveAfterHours:12}}); return 1")
rec = next((e for e in arch if e['url'] == SITE + '/w2'), {})
check('an archived Work tab remembers its container', rec.get('cookieStoreId') == WORK, rec)
alt('1')
# every idle Work tab was archived: bring them all back (the rest of this file uses them), /w2 last
for e in sorted((e for e in arch if e['url'].startswith(SITE)), key=lambda e: e['url'] == SITE + '/w2'):
    bx(f"await browser.runtime.sendMessage({{type:'open', item:{{kind:'archived', id:{e['id']!r}}}}}); return 1"); time.sleep(1)
time.sleep(1)
check('restoring it reopens it in Work\'s container, signed in', tab_store(SITE + '/w2') == WORK and 'uf=work' in cookie('/w2'), [tab_store(SITE + '/w2'), cookie('/w2')])

# ── rename keeps the container's name in step ──
bx(f"await browser.runtime.sendMessage({{type:'ws:update', id:{work['id']!r}, name:'Office'}}); return 1"); time.sleep(0.5)
check('renaming the workspace renames its container', bx(f"return (await browser.contextualIdentities.get({WORK!r})).name") == 'Office')
bx(f"await browser.runtime.sendMessage({{type:'ws:update', id:{work['id']!r}, name:'Work'}}); return 1")

# ── the event page unloaded: ⌘T in Work still lands in Work's container ──
check('precondition: the event page is stopped', stop_background() == 'stopped')
cmd('t')
v = visible()
check('after the event page was unloaded, ⌘T in Work still opens in Work\'s container', v[-1][1] == WORK.split('-')[-1] and all(u == WORK.split('-')[-1] for _, u in v), v)
chrome("gBrowser.removeTab(gBrowser.selectedTab)"); time.sleep(0.5)
check('precondition: the event page is stopped again', stop_background() == 'stopped')
m.ctx('chrome'); m.keys('', 't'); chrome("gURLBar.focus(); gURLBar.value=arguments[0]; gURLBar.handleCommand()", [SITE + '/fast2']); time.sleep(3)
check('…and ⌘T plus an address typed at once, with the event page unloaded', tab_store(SITE + '/fast2') == WORK and 'uf=work' in cookie('/fast2'), [tab_store(SITE + '/fast2'), cookie('/fast2')])

# ── the pre-existing workspace stays as it was until the one-click button ──
alt('2')
type_url(SITE + '/o1')
check('a pre-existing workspace stays without a container (tabs in Firefox\'s default one)', tab_store(SITE + '/o1') == 'firefox-default' and 'uf=work' not in cookie('/o1'), tab_store(SITE + '/o1'))
# the one-click "Give this workspace its own logins", in the popup's edit mode (shown in a tab, like the real popup)
chrome("gBrowser.selectedTab = gBrowser.addTab(arguments[0], {triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()})", [base + 'workspaces/popup.html']); time.sleep(1.5)
in_tab('workspaces/popup.html', "document.getElementById('edit').click(); return 1"); time.sleep(0.8)
m.ctx('content')
def popup_shot(name):
    in_tab("workspaces/popup.html", "return 1")
    el = list(m.find('body').values())[0]
    open(f'{OUT}/{name}.png', 'wb').write(base64.b64decode(m.cmd("WebDriver:TakeScreenshot", {"id": el})["value"]))
popup_shot('popup-edit')
check('edit rows (and their logins line) fit the popup width', in_tab('workspaces/popup.html', "return [document.body, ...document.querySelectorAll('#list, #list > li, .edit-row, .meta')].every(r => r.scrollWidth <= r.clientWidth + 1)"))
in_tab('workspaces/popup.html', "document.querySelector('[data-id=\"legacy\"] .link.small').click(); return 1"); time.sleep(0.8)
msg = in_tab('workspaces/popup.html', "const b=document.querySelector('[data-id=\"legacy\"] .confirm'); return b ? [b.querySelector('p').textContent, document.activeElement.textContent] : 'no confirm'")
popup_shot('popup-confirm')
check('the button asks first, counting the tabs that reopen, with Cancel focused', isinstance(msg, list) and msg[0].startswith('Reopens 2 tabs in Old’s own container') and 'signed out' in msg[0] and msg[1] == 'Cancel', msg)
in_tab('workspaces/popup.html', "document.querySelector('[data-id=\"legacy\"] .confirm .primary').click(); return 1"); time.sleep(2.5)
old = ws_by('Old')
OLD = old['container'] and old['container']['cookieStoreId']
check('…then Old has its own container, named Old', bool(OLD) and old['container']['name'] == 'Old' and old['container']['own'], old)
check('…and its tabs reopened in it (same URL, signed out)', tab_store(SITE + '/o1') == OLD, tab_store(SITE + '/o1'))
popup_shot('popup-edit-after')

# ── new workspaces whose logins start as a copy of, or shared with, Work's ──
# Through the popup (shown in a tab): choose "Copy Work's logins", click New workspace, allow the permission prompt.
in_tab('workspaces/popup.html', f"document.getElementById('edit').click(); const s=document.getElementById('new-logins'); s.value='copy:{work['id']}'; s.dispatchEvent(new Event('change')); return 1"); time.sleep(0.5)
note = in_tab('workspaces/popup.html', "return document.getElementById('new-note').hidden ? '' : document.getElementById('new-note').textContent")
check('choosing "Copy" says honestly what it does', 'most sites stay signed in' in note, note)
popup_shot('popup-create-copy')
n_ws = len(ws_list()['list'])
in_tab('workspaces/popup.html', 'return 1'); m.click('#new'); time.sleep(1.5)
prompt = chrome("const b=PopupNotifications.panel.querySelector('.popup-notification-primary-button'); if (!b) return 'no prompt'; b.click(); return 'allowed'")
for _ in range(20):
    time.sleep(0.5)
    if len(ws_list()['list']) > n_ws: break
copy = ws_list()['list'][-1]
check('…Firefox asks for access to the sites\' cookies, once allowed the workspace is made', prompt == 'allowed' and len(ws_list()['list']) == n_ws + 1, [prompt, copy])
bx(f"await browser.runtime.sendMessage({{type:'ws:update', id:{copy['id']!r}, name:'Work copy'}}); return 1")
copy = ws_by('Work copy'); copy['cookieStoreId'] = (copy['container'] or {}).get('cookieStoreId')
copy['ownContainer'] = bool(copy['container'] and copy['container']['own'])
check('"Copy Work\'s logins" makes a new container', copy.get('cookieStoreId') not in (None, WORK) and copy.get('ownContainer'), copy)
bx(f"await browser.runtime.sendMessage({{type:'ws:switch', id:{copy['id']!r}}}); return 1"); time.sleep(1.5)
type_url(SITE + '/c1')
check('…where the copied cookie is there', tab_store(SITE + '/c1') == copy['cookieStoreId'] and 'uf=work' in cookie('/c1'), [tab_store(SITE + '/c1'), cookie('/c1')])
in_tab('/c1', "document.cookie='uf=copy; max-age=3600; path=/'; return 1")
bx(f"await browser.runtime.sendMessage({{type:'ws:switch', id:{work['id']!r}}}); return 1"); time.sleep(1.5)
in_tab('/w1', "location.reload(); return 1"); time.sleep(1.5)
check('…and changing it there leaves Work\'s alone', 'uf=work' in cookie('/w1') and 'uf=copy' not in cookie('/w1'), cookie('/w1'))
shared = bx(f"return browser.runtime.sendMessage({{type:'ws:create', name:'Work shared', logins:'share', from:{work['id']!r}}})")
check('"Share Work\'s logins" uses Work\'s container', shared.get('cookieStoreId') == WORK and not shared.get('ownContainer'), shared)
bx(f"await browser.runtime.sendMessage({{type:'ws:switch', id:{shared['id']!r}}}); return 1"); time.sleep(1.5)
type_url(SITE + '/s1')
in_tab('/s1', "document.cookie='both=yes; max-age=3600; path=/'; return 1")
bx(f"await browser.runtime.sendMessage({{type:'ws:switch', id:{work['id']!r}}}); return 1"); time.sleep(1.5)
check('…a cookie set in one is seen in the other', 'both=yes' in cookie('/w1') and 'uf=work' in cookie('/s1'), [cookie('/w1'), cookie('/s1')])
dup = bx(f"return browser.runtime.sendMessage({{type:'ws:duplicate', id:{work['id']!r}, logins:'fresh'}})")
check('Duplicate makes an empty "Work copy" workspace with fresh logins', dup.get('name') == 'Work copy' and dup.get('cookieStoreId') not in (None, WORK), dup)
bx(f"await browser.runtime.sendMessage({{type:'ws:delete', id:{dup['id']!r}, dropContainer:true}}); return 1")

# ── deleting "Work copy" and its logins: its tabs move on (reopened), the container goes ──
p = bx(f"return browser.runtime.sendMessage({{type:'ws:delete-preview', id:{copy['id']!r}}})")
check('deleting a workspace with its own container asks about it', p.get('container') is True, p)
n_before = bx("return (await browser.tabs.query({})).length")
bx(f"await browser.runtime.sendMessage({{type:'ws:delete', id:{copy['id']!r}, dropContainer:true}}); return 1"); time.sleep(1.5)
gone = bx(f"try {{ await browser.contextualIdentities.get({copy['cookieStoreId']!r}); return false; }} catch {{ return true; }}")
st = bx(f"const ts=await Q('{SITE}/c1'); return ts.map(t=>t.cookieStoreId)")
check('…with "delete its logins": the container is gone, its tab moved and reopened, none lost', gone and st == [WORK] and bx("return (await browser.tabs.query({})).length") == n_before, [gone, st])
alt('3')
cmd('t'); chrome("gBrowser.removeTab(gBrowser.selectedTab)"); time.sleep(0.8)

# ── menus: the tab's "Move to workspace" and the button's right-click menu ──
def open_menu(target_js, popup_id):
    m.ctx('chrome')
    m.js(f"""const el={target_js}; const r=el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', {{bubbles:true, cancelable:true, button:2, clientX:r.x+5, clientY:r.y+5, screenX:window.mozInnerScreenX+r.x+5, screenY:window.mozInnerScreenY+r.y+5}}));""")
    time.sleep(1)
    return m.js(f"return document.getElementById('{popup_id}').state")
def menu_labels(popup_id):
    return chrome(f"return [...document.getElementById('{popup_id}').querySelectorAll('[id*=\"-menuitem-_ws-\"]')].map(i=>i.getAttribute('label'))")
def activate(item_suffix):
    """Open the item's submenu, then choose the item, as a click would."""
    chrome(f"""const i=document.querySelector('[id$="-menuitem-_{item_suffix}"]'); const p=i.closest('menupopup').parentNode; if (p.localName === 'menu') p.openMenu(true);""")
    time.sleep(0.8)
    chrome(f"""const i=document.querySelector('[id$="-menuitem-_{item_suffix}"]'); i.closest('menupopup').activateItem(i);""")
    time.sleep(2)
st = open_menu("gBrowser.visibleTabs.find(t=>t.linkedBrowser.currentURI.spec.endsWith('/ext'))", 'tabContextMenu')
labels = menu_labels('tabContextMenu')
check('a tab\'s right-click menu has "Move to workspace" with the other workspaces', st == 'open' and 'Move to workspace' in labels and '🏠 Home' in labels and '💼 Work' not in labels, [st, labels])
activate(f"ws-move:{home['id']}")
chrome("for (const p of document.querySelectorAll('menupopup[open]')) p.hidePopup()")
v = visible()
check('…choosing Home moves the tab there, keeping its container rules (Home: left in place)', any(u.endswith('/ext') for u, _ in v) and ws_list()['active'] == 'home', v)
st = open_menu(f"document.getElementById('{BTN}')", 'toolbar-context-menu')
labels = menu_labels('toolbar-context-menu')
check('the workspace button\'s right-click menu lists its commands', st == 'open' and {'Switch to', 'New workspace', 'Rename Home…', 'Logins', 'Delete Home…'} <= set(labels), [st, labels])
activate(f"ws-switch:{work['id']}")
chrome("for (const p of document.querySelectorAll('menupopup[open]')) p.hidePopup()")
check('…and "Switch to → Work" switches', ws_list()['active'] == work['id'])

# Rename, delete and logins from that menu open the real popup, which asks; nothing happens from the menu alone.
def popup_js(code):
    """Run `code` in the open action popup (a frame script; Marionette can't switch into the popup's browser)."""
    return chrome_async("""const b=document.querySelector('.webextension-popup-browser'); if (!b) return done('no popup');
      const mm=b.messageManager, name='uf-test-'+Math.random();
      mm.addMessageListener(name, function l(msg){ mm.removeMessageListener(name,l); done(msg.data); });
      mm.loadFrameScript('data:,'+encodeURIComponent('(function(){let r; try { r=(function(){'+arguments[0]+'}).call(content); } catch(e){ r="ERR "+e; } sendAsyncMessage('+JSON.stringify(name)+', String(r)); })()'), false);
      setTimeout(()=>done('timeout'), 3000);""", [code])
def chrome_async(code, args=None):
    m.ctx('chrome'); return m.js("const done=arguments[arguments.length-1];" + code, args or [], async_=True)
def close_panels(): chrome("for (const p of document.querySelectorAll('panel[panelopen=true], menupopup[open]')) p.hidePopup()"); time.sleep(0.5)
def menu_intent(item):
    close_panels()
    open_menu(f"document.getElementById('{BTN}')", 'toolbar-context-menu')
    activate(item)
    for _ in range(20):
        if chrome("return !!document.querySelector('.webextension-popup-browser')"): break
        time.sleep(0.25)
    time.sleep(1)
    return popup_js("const a=content.document.activeElement; const c=content.document.querySelector('.confirm'); return JSON.stringify([a && a.className, a && a.value || a && a.textContent, c && c.querySelector('p').textContent])")
r = menu_intent('ws-rename')
check('"Rename Work…" opens the popup with the name selected', '"name","Work"' in r, r)
close_panels()
n_ws = len(ws_list()['list'])
r = menu_intent('ws-delete')
check('"Delete Work…" opens the popup with a confirmation, Cancel focused', '"Cancel"' in r and 'Delete Work?' in r, r)
popup_js("content.document.querySelector('.confirm .btn').click(); return 1"); time.sleep(0.5); close_panels()
check('…Cancel deletes nothing', len(ws_list()['list']) == n_ws)
alt('1')
r = menu_intent('ws-logins:own')
check('"Logins → Give this workspace its own logins" on Home asks first, counting the tabs', 'Reopens' in r and 'Home’s own container' in r, r)
popup_js("content.document.querySelector('.confirm .btn').click(); return 1"); time.sleep(0.5); close_panels()
check('…Cancel leaves Home without a container', ws_by('Home')['container'] is None)

# ── settings: the Tabs section ──
bx("location.reload(); return 1"); time.sleep(1.5)
bx("document.getElementById('tabs').scrollIntoView({block:'start'}); return 1"); time.sleep(0.5)
m.shot(f'{OUT}/settings-tabs.png')
chips = bx("return [...document.querySelectorAll('#ws-list li')].map(l=>[l.textContent, getComputedStyle(l.querySelector('.dot')).backgroundColor])")
check('settings show each workspace with its container colour', len(chips) == 4 and chips[0][1] in ('rgba(0, 0, 0, 0)', 'transparent') and chips[2][1] not in ('rgba(0, 0, 0, 0)', 'transparent'), chips)
check('…and offer "Give this workspace its own logins" for Home only now', bx("return [...document.querySelectorAll('#ws-logins li')].map(l=>l.textContent)") == ['🏠 Home uses Firefox’s logins' + 'Give this workspace its own logins'])

srv.shutdown()
print('done', OUT, f"{sum(checks.values())}/{len(checks)} passed")
