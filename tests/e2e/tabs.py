# Workspaces + auto-archive in a throwaway Firefox (theme + extension). Prints PASS/FAIL and saves screenshots.
# usage: [UF_PORT=2828] [UF_PROFILE=ultrafox-e2e-profile] python3 tabs.py <outdir> [dark]
import sys, time, os, subprocess
from marionette import M

OUT = sys.argv[1]; DARK = len(sys.argv) > 2 and sys.argv[2] == 'dark'
PORT = int(os.environ.get('UF_PORT', '2828'))
os.makedirs(OUT, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.abspath(os.path.join(HERE, '..', '..', 'extension'))
ID = '{b874cd06-da92-4e0a-b85a-b79c6f8bf33f}'
BTN = '_b874cd06-da92-4e0a-b85a-b79c6f8bf33f_-browser-action'
subprocess.run([os.path.join(HERE, 'launch.sh')] + (['dark'] if DARK else []), check=True)
m = M(port=PORT)
# An everyday profile: tabs (one pinned, two in a group) are already open when the add-on is installed.
m.ctx('chrome')
m.js("""const P=Services.scriptSecurityManager.getSystemPrincipal(); const add=u=>gBrowser.addTab(u,{triggeringPrincipal:P});
const t=[1,2,3,4,5].map(i=>add('https://example.com/?pre'+i)); gBrowser.pinTab(t[0]); gBrowser.addTabGroup([t[1],t[2]],{label:'Pre',color:'green'});
gBrowser.selectedTab=t[4];""")
time.sleep(1.5)
m.install(EXT); time.sleep(1.5)
checks = {}
def check(name, ok, detail=''):
    checks[name] = ok
    print(('PASS ' if ok else 'FAIL ') + name + (f'  ({detail})' if not ok and detail != '' else ''))

def handles():
    h = m.cmd("WebDriver:GetWindowHandles"); return h.get("value", h) if isinstance(h, dict) else h
def ext_page():
    """Open settings as a pinned tab (pinned tabs show in every workspace) and drive the extension API from it."""
    m.ctx('chrome')
    base = m.js(f"return WebExtensionPolicy.getByID('{ID}').getURL('')")
    m.js("const t=gBrowser.addTab(arguments[0],{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()}); gBrowser.pinTab(t); gBrowser.selectedTab=t;", [base + 'options/options.html'])
    time.sleep(1.5)
    m.ctx('content'); m.cmd("WebDriver:SwitchToWindow", {"handle": handles()[0], "focus": True})
    return base
def bx(code):
    m.ctx('content')
    try: here = m.js("return location.href")
    except RuntimeError: here = ''  # e.g. a closed Spotlight frame
    if not here.endswith('options/options.html'):
        for h in handles():
            m.cmd("WebDriver:SwitchToWindow", {"handle": h, "focus": False})
            if m.js("return location.href").endswith('options/options.html'): break
    return m.js("const done=arguments[arguments.length-1];(async()=>{" + code + "})().then(done,e=>done('ERR '+e))", async_=True)
def visible():
    m.ctx('chrome')
    return m.js("return gBrowser.visibleTabs.filter(t=>!t.pinned).map(t=>t.linkedBrowser.currentURI.spec.replace(/^moz-extension:\\/\\/[^/]+\\//,'ext:'))")
def alt(key):
    m.ctx('chrome'); m.keys('\ue00a', key); time.sleep(1.2)
def chrome_shot(name):
    m.ctx('chrome'); m.shot(f'{OUT}/{name}.png'); m.ctx('content')

base = ext_page()

# ── a closed tab Firefox still lists (the user's "switching doesn't work") ──
# A tab whose closing animation never ends (a !important max-width in userChrome.css did that) stays in tabs.query and
# windows.getAll, but every API call naming it throws "Invalid tab ID" — which used to abort the whole switch.
# The sheet below recreates that independently of the theme.
ZOMBIE_CSS = 'data:text/css,' + '.tabbrowser-tab{max-width:200px !important}'
def zombie_sheet(on):
    m.ctx('chrome')
    m.js(f"const u=Services.io.newURI(arguments[0]); const w=window.windowUtils; {'w.loadSheet(u, w.AUTHOR_SHEET)' if on else 'w.removeSheet(u, w.AUTHOR_SHEET)'}", [ZOMBIE_CSS])
def popup_js(code):
    """Run `code` in the open action popup (a frame script; Marionette can't switch into the popup's browser)."""
    m.ctx('chrome')
    return m.js("""const done=arguments[arguments.length-1];
      const b=document.querySelector('.webextension-popup-browser'); if (!b) return done('no popup');
      const mm=b.messageManager, name='uf-test-'+Math.random();
      mm.addMessageListener(name, function l(msg){ mm.removeMessageListener(name,l); done(msg.data); });
      mm.loadFrameScript('data:,'+encodeURIComponent('(function(){let r; try { r=(function(){'+arguments[0]+'}).call(content); } catch(e){ r="ERR "+e; } sendAsyncMessage('+JSON.stringify(name)+', String(r)); })()'), false);
      setTimeout(()=>done('timeout'), 3000);""", [code], async_=True)
def open_popup():
    m.ctx('chrome'); m.js("document.getElementById('extension-notification-panel')?.hidePopup()"); time.sleep(0.3)
    m.click(f'#{BTN} .unified-extensions-item-action-button')
    for _ in range(20):
        time.sleep(0.5)
        if popup_js('return content.document.querySelectorAll(".ws").length') not in ('0', 'no popup', 'timeout'): break
def close_panels():
    m.ctx('chrome'); m.js("for (const p of document.querySelectorAll('panel[panelopen=true]')) p.hidePopup()"); time.sleep(0.4)
def zombies():
    m.ctx('chrome'); return m.js("return gBrowser.tabs.filter(t=>t.closing).length")
def stop_background():
    """Unload the event page, as Firefox does when it idles: in-memory state is lost."""
    m.ctx('chrome')
    m.js("const done=arguments[arguments.length-1]; WebExtensionPolicy.getByID(arguments[0]).extension.terminateBackground({disableResetIdleForTest:true}).then(()=>done(1), e=>done(String(e)))", [ID], async_=True)
    time.sleep(0.5)
    return m.js("return WebExtensionPolicy.getByID(arguments[0]).extension.backgroundState", [ID])

pre = visible()
check('tabs open before the install join Home', bx("return (await browser.runtime.sendMessage({type:'ws:list'})).list.map(w=>w.name+':'+w.tabs).join()") == f'Home:{len(pre)}', pre)
zombie_sheet(True)
m.ctx('chrome'); m.js("gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec.endsWith('?pre5'))"); time.sleep(0.5)
m.keys('', 'w'); time.sleep(1.5)  # ⌘W (the user closes a tab)
pre = visible()
zid = bx("const t=(await browser.tabs.query({})).find(t=>t.url.endsWith('?pre5')); if (!t) return 'not listed'; try { await browser.tabs.get(t.id); return 'alive'; } catch { return t.id; }")
check('precondition: the closed tab is still listed but no longer valid', zombies() == 1 and isinstance(zid, int), [zombies(), zid])
open_popup()
popup_js('content.document.getElementById("new").click(); return 1'); time.sleep(1)
popup_js('content.document.getElementById("edit").click(); return 1'); time.sleep(1)  # "Done"
counts = popup_js('return [...content.document.querySelectorAll(".ws .count")].map(e=>e.textContent).join()')
check('the popup counts only live tabs', counts == f'{len(pre)},0', counts)
popup_js('content.document.querySelectorAll(".ws")[1].click(); return 1'); time.sleep(1.5)
close_panels()
v = visible()
check('clicking a new workspace in the popup switches to it, despite the closed tab', len(v) == 1 and 'home/home.html' in v[0], v)
m.ctx('chrome'); m.keys('', 't'); time.sleep(1.5)  # ⌘T
m.ctx('chrome'); m.click('#tabs-newtab-button'); time.sleep(1.5)  # the strip's +
v = visible()
check('⌘T and + open tabs in the new workspace', len(v) == 3 and all('home/home.html' in u for u in v), v)
alt('1')
check('⌥1 shows exactly the Home tabs', visible() == pre, visible())
alt('2')
check('⌥2 shows exactly the new workspace\'s tabs', visible() == v, visible())
# idle variant: close another tab, then unload the event page, so neither its cache nor onRemoved survives
alt('1')
m.ctx('chrome'); m.js("gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec.endsWith('?pre4'))"); time.sleep(0.5)
m.keys('', 'w'); time.sleep(1.5)
pre = visible()
bg = stop_background()
check('precondition: two closed tabs linger and the event page is stopped', zombies() == 2 and bg == 'stopped', [zombies(), bg])
alt('2')
check('after the event page restarts, ⌥2 still switches', visible() == v, visible())
alt('1')
check('…and ⌥1 back', visible() == pre, visible())
zombie_sheet(False)
# Finish those closes by hand: an add-on reload (below) would give them fresh, valid ids.
m.ctx('chrome'); m.js("for (const t of gBrowser.tabs.filter(t => t.closing)) gBrowser._endRemoveTab(t)")
# leave only Home, as the rest of this file expects
bx("""const {list}=await browser.runtime.sendMessage({type:'ws:list'}); const id=list[1].id;
const map=(await browser.tabs.query({})).filter(t=>t.url.endsWith('home/home.html')); await browser.tabs.remove(map.map(t=>t.id));
await browser.runtime.sendMessage({type:'ws:delete', id}); return 1""")
alt('1')

m.ctx('chrome')
m.js("""const P=Services.scriptSecurityManager.getSystemPrincipal();
const add=u=>gBrowser.addTab(u,{triggeringPrincipal:P});
const a=[add('https://example.com/?docs'),add('https://example.org/?pr')]; gBrowser.addTabGroup(a,{label:'Dev',color:'blue'});
add('https://example.net/?read');""")
time.sleep(1.5)
home = visible()
check('starts with one "Home" workspace holding every tab', bx("return (await browser.runtime.sendMessage({type:'ws:list'})).list.map(w=>w.name+':'+w.tabs).join()") == f'Home:{len(home)}', home)

# ── workspaces ──
w = bx("return browser.runtime.sendMessage({type:'ws:create', name:'Work', icon:'💼'})")
bx("return browser.runtime.sendMessage({type:'ws:create', name:'Travel', icon:'🏝️'})")
alt('2')
v = visible()
check('⌥2 switches to an empty workspace with one new tab', len(v) == 1 and 'home/home.html' in v[0], v)
m.ctx('chrome')
m.js("const P=Services.scriptSecurityManager.getSystemPrincipal(); gBrowser.selectedTab=gBrowser.addTab('https://example.com/?work',{triggeringPrincipal:P}); gBrowser.addTab('https://example.org/?spec',{triggeringPrincipal:P});")
time.sleep(1.5)
v = visible()
check('new tabs join the active workspace', v[1:] == ['https://example.com/?work', 'https://example.org/?spec'], v)
alt('1')
check('⌥1 brings Home tabs back and hides Work', visible() == home, visible())
m.ctx('chrome')
GROUP_W = "const g=[...document.querySelectorAll('tab-group')].find(g=>g.label==='Dev'); return g ? g.querySelector('.tab-group-label-container').getBoundingClientRect().width : 0"
check('the Dev group shows in Home', m.js(GROUP_W) > 0)
chrome_shot('strip-home')
alt('2')
m.ctx('chrome')
check('a tab group whose tabs are all in another workspace leaves no label', m.js(GROUP_W) == 0)
btn = m.js(f"const b=document.getElementById('{BTN}'); const a=b?.querySelector('.unified-extensions-item-action-button'); return b && [b.parentNode.id, a.getAttribute('label'), a.getAttribute('tooltiptext'), Math.round(b.getBoundingClientRect().width)]")
check('workspace button sits in the bottom tab strip and names the workspace', bool(btn) and btn[0] == 'TabsToolbar-customization-target' and btn[1] == 'Work' and btn[2] == 'Work', btn)
chrome_shot('strip-work')

# popup via the real button
# Firefox explains hidden tabs once ("An extension is hiding some of your tabs"); dismiss it first.
m.ctx('chrome'); m.js("document.getElementById('extension-notification-panel')?.hidePopup()"); time.sleep(0.5)
m.click(f'#{BTN} .unified-extensions-item-action-button'); time.sleep(1.5)
def popup_shot(name):
    """Panels aren't in window screenshots: snapshot the popup's own browser."""
    import base64
    data = m.js("""const done=arguments[arguments.length-1];
      const b=document.querySelector('.webextension-popup-browser');
      if (!b) return done(null);
      b.browsingContext.currentWindowGlobal.drawSnapshot(null, 2, 'rgb(0,0,0,0)').then(bmp => {
        const c=document.createElementNS('http://www.w3.org/1999/xhtml','canvas'); c.width=bmp.width; c.height=bmp.height;
        c.getContext('2d').drawImage(bmp,0,0); done(c.toDataURL('image/png'));
      }, e => done(null));""", async_=True)
    if data: open(f'{OUT}/{name}.png', 'wb').write(base64.b64decode(data.split(',')[1]))
    return bool(data)
check('the button opens the workspaces popup', popup_shot('popup'))
m.js("for (const p of document.querySelectorAll('panel[panelopen=true]')) p.hidePopup()"); time.sleep(0.5)

# survives a mapping rebuild: reload the add-on (its own pinned tab closes with it)
m.ctx('chrome')
m.js("const done=arguments[arguments.length-1]; ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs').AddonManager.getAddonByID(arguments[0]).then(a=>a.reload()).then(()=>done(1))", [ID], async_=True)
time.sleep(2.5)
base = ext_page()
alt('1')
check('after an add-on reload, ⌥1 still shows exactly the Home tabs', visible() == home, visible())
alt('2')
v = visible()  # the reload closed Work's UltraFox Home tab along with the add-on's other pages
check('…and ⌥2 exactly the Work tabs', v == ['https://example.com/?work', 'https://example.org/?spec'], v)
alt('1')

# Spotlight on a Home tab: Work's tabs are labelled and switch the workspace
m.ctx('chrome'); m.js("gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec.includes('?read'))"); time.sleep(0.8)
m.keys('\ue00a', 'k'); time.sleep(2)
m.ctx('content'); m.cmd("WebDriver:SwitchToWindow", {"handle": handles()[-1], "focus": True})
def to_spotlight():
    m.ctx('content')
    for h in handles():
        m.cmd("WebDriver:SwitchToWindow", {"handle": h, "focus": True})
        if m.js("return location.href").endswith('?read'): break
    fr = m.find('#ultrafox-spotlight-host iframe'); m.cmd("WebDriver:SwitchToFrame", {"element": list(fr.values())[0]})
to_spotlight()
m.keys('e', 'x', 'a', 'm'); time.sleep(1.2)
subs = m.js("return [...document.querySelectorAll('.result .subtitle')].map(e=>e.textContent)")
heads = m.js("return [...document.querySelectorAll('.group-header')].map(e=>e.textContent)")
tabsubs = [s for s in subs if 'example' in s]
check('Spotlight lists other workspaces\' tabs labelled with the workspace, after the current ones',
      any(s.startswith('💼 Work · ') for s in tabsubs) and not tabsubs[0].startswith('💼'), tabsubs)
m.cmd("WebDriver:SwitchToParentFrame"); chrome_shot('spotlight-tabs')
to_spotlight()
m.js("const q=document.getElementById('q'); q.value='w: '; q.dispatchEvent(new Event('input'))"); time.sleep(1)
titles = m.js("return [...document.querySelectorAll('.result .title')].map(e=>e.textContent)")
check('w: lists workspaces in order', titles == ['Home', 'Work', 'Travel'], titles)
m.cmd("WebDriver:SwitchToParentFrame"); chrome_shot('spotlight-workspaces')
to_spotlight()
m.js("const q=document.getElementById('q'); q.value='w: work'; q.dispatchEvent(new Event('input'))"); time.sleep(1)
m.keys('\ue007'); time.sleep(1.5)
v = visible()
check('choosing a workspace in Spotlight switches to it', v == ['https://example.com/?work', 'https://example.org/?spec'], v)

# move tab + delete
st = bx("""const {list}=await browser.runtime.sendMessage({type:'ws:list'}); const travel=list.find(w=>w.name==='Travel').id;
const t=(await browser.tabs.query({url:'https://example.org/?spec'}))[0];
await browser.runtime.sendMessage({type:'open', item:{kind:'action', id:'move-tab-ws', ws:travel}, originTabId:t.id});
return (await browser.runtime.sendMessage({type:'ws:list'}))""")
check('"Move tab to workspace" moves the tab and follows it', [x['tabs'] for x in st['list']] == [len(home), 1, 1] and st['active'] == st['list'][2]['id'], st)
st = bx("""const {list}=await browser.runtime.sendMessage({type:'ws:list'});
await browser.runtime.sendMessage({type:'ws:delete', id:list[2].id}); return browser.runtime.sendMessage({type:'ws:list'})""")
check('deleting a workspace moves its tabs to the previous one', [x['name'] + ':' + str(x['tabs']) for x in st['list']] == [f'Home:{len(home)}', 'Work:2'] and st['active'] == st['list'][1]['id'], st)
alt('1')

# Closing a workspace's only visible tab must not take the window's hidden tabs with it (Firefox closes the window).
bx("await browser.windows.create({url:'https://example.com/?solo'}); return 1"); time.sleep(2)  # joins Home
alt('2')  # in the new window, Work has no tab yet: a new one opens and ?solo is hidden
m.ctx('chrome')
m.js("""const w=[...Services.wm.getEnumerator('navigator:browser')].find(w=>w.gBrowser.tabs.some(t=>t.linkedBrowser.currentURI.spec.endsWith('?solo')));
w.gBrowser.removeTab(w.gBrowser.selectedTab);"""); time.sleep(3)
st = bx("""const [t]=await browser.tabs.query({url:'https://example.com/?solo'}); if (!t) return 'solo tab gone';
const ts=await browser.tabs.query({windowId:t.windowId}); return ts.map(x=>[x.url.replace(/^moz-extension:\\/\\/[^/]+\\//,'ext:'), x.hidden])""")
check('closing the last visible tab keeps the other workspaces\' tabs in that window',
      isinstance(st, list) and ['https://example.com/?solo', True] in st and any(not h for _, h in st), st)
alt('1')

# ── auto-archive: lower the idle time to ~2 s through the setting, then wait for the alarm ──
m.ctx('chrome')
m.js("const P=Services.scriptSecurityManager.getSystemPrincipal(); gBrowser.selectedTab=gBrowser.addTab('https://example.net/?spot',{triggeringPrincipal:P});"); time.sleep(1.5)
before = bx("return (await browser.tabs.query({})).filter(t=>/^https?:/.test(t.url)).map(t=>t.url)")
bx("const {settings}=await browser.storage.local.get('settings'); await browser.storage.local.set({settings:{...settings, archiveAfterHours: 0.0005}}); return 1")
arch = []
for _ in range(40):
    time.sleep(1)
    arch = bx("return (await browser.storage.local.get('archive')).archive || []")
    if arch: break
bx("const {settings}=await browser.storage.local.get('settings'); await browser.storage.local.set({settings:{...settings, autoArchive: false, archiveAfterHours: 12}}); return 1")
after = bx("return (await browser.tabs.query({})).filter(t=>/^https?:/.test(t.url)).map(t=>t.url)")
urls = sorted(e['url'] for e in arch)
check('idle tabs get archived (recorded, then closed)', 'https://example.com/?docs' in urls and not any(u in after for u in urls), [urls, after])
check('active tabs are never archived', 'https://example.net/?spot' in after and 'https://example.net/?spot' not in urls, after)
docs = next((e for e in arch if e['url'] == 'https://example.com/?docs'), {})
check('the record keeps workspace and tab group', docs.get('workspace') == 'home' and docs.get('groupTitle') == 'Dev', docs)
res = bx("return (await browser.runtime.sendMessage({type:'search', q:'a: '})).map(r=>r.kind+':'+r.subtitle)")
check('a: lists archived tabs in Spotlight', bool(res) and all(r.startswith('archived:Archived') for r in res), res)
# Spotlight screenshot with the Archived section below open tabs
m.ctx('chrome'); m.js("gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec.endsWith('?spot'))"); time.sleep(0.5)
m.ctx('content')
for h in handles():
    m.cmd("WebDriver:SwitchToWindow", {"handle": h, "focus": True})
    if m.js("return location.href").endswith('?spot'): break
m.ctx('chrome'); m.keys('', 'k'); time.sleep(2); m.ctx('content')
m.cmd("WebDriver:SwitchToFrame", {"element": list(m.find('#ultrafox-spotlight-host iframe').values())[0]})
m.keys('e', 'x', 'a', 'm'); time.sleep(1.2)
heads = m.js("return [...document.querySelectorAll('.group-header')].map(e=>e.textContent)")
check('Archived is its own Spotlight section, after open tabs', 'Archived' in heads and heads.index('Archived') > heads.index('Tabs') if 'Tabs' in heads else 'Archived' in heads, heads)
m.cmd("WebDriver:SwitchToParentFrame"); chrome_shot('spotlight-archived')
m.js("document.getElementById('ultrafox-spotlight-host')?.remove()")
# restoring a Work tab reopens it in Work (and switches there) and drops it from the archive
work = next((e for e in arch if e['url'] == 'https://example.com/?work'), None)
st = bx("""await browser.runtime.sendMessage({type:'open', item:{kind:'archived', id: arguments[0]}});
await new Promise(r=>setTimeout(r,1000));
const s=await browser.runtime.sendMessage({type:'ws:list'}); const a=(await browser.storage.local.get('archive')).archive;
return [s.list.find(w=>w.id===s.active).name, a.some(e=>e.id===arguments[0])]""".replace('arguments[0]', repr(work['id']) if work else "''"))
v = visible()
check('opening an archived tab restores it into its workspace', st == ['Work', False] and 'https://example.com/?work' in v, [st, v])
alt('1')
# …and into a tab group of the same name, when its workspace has one in the window
m.ctx('chrome')
m.js("const P=Services.scriptSecurityManager.getSystemPrincipal(); gBrowser.addTabGroup([gBrowser.addTab('https://example.org/?dev2',{triggeringPrincipal:P})],{label:'Dev',color:'blue'});"); time.sleep(1.5)
st = bx("""await browser.runtime.sendMessage({type:'open', item:{kind:'archived', id: arguments[0]}});
await new Promise(r=>setTimeout(r,1000));
const [t]=await browser.tabs.query({url:'https://example.com/?docs'}); if (!t) return 'not reopened';
const [d]=await browser.tabs.query({url:'https://example.org/?dev2'});
return [t.groupId !== -1 && t.groupId === d.groupId, (await browser.storage.local.get('archive')).archive.length]""".replace('arguments[0]', repr(docs.get('id', ''))))
check('…and back into its tab group', isinstance(st, list) and st[0] is True and st[1] == len(arch) - 2, st)

# settings: Tabs section
bx("location.reload(); return 1"); time.sleep(1.5)
bx("document.getElementById('archive-box').open = true; document.getElementById('tabs').scrollIntoView({block:'start'}); return 1"); time.sleep(0.5)
m.shot(f'{OUT}/settings-tabs.png')
check('settings list the workspaces', bx("return [...document.querySelectorAll('#ws-list li')].map(l=>l.textContent).join(' | ')").startswith('🏠 Home'))

# the popup's edit mode, shown in a tab
import base64
m.go(base + 'workspaces/popup.html'); time.sleep(1); m.click('#edit'); time.sleep(0.6)
el = list(m.find('body').values())[0]
open(f'{OUT}/popup-edit.png', 'wb').write(base64.b64decode(m.cmd("WebDriver:TakeScreenshot", {"id": el})["value"]))
check('edit rows fit the popup width', m.js("return [...document.querySelectorAll('.edit-row')].every(r => r.scrollWidth <= r.clientWidth + 1)"))

print('done', OUT, f"{sum(checks.values())}/{len(checks)} passed")
