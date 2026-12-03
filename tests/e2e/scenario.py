# Full UltraFox scenario (see README.md) in a throwaway Firefox: theme + extension + seeded data → screenshots.
# usage: python3 scenario.py <outdir> [dark]
import sys, time, os, subprocess
from marionette import M

OUT = sys.argv[1]; DARK = len(sys.argv) > 2 and sys.argv[2] == 'dark'
# STORE=1: store-listing captures — 1280×800 window, real sites as tabs, no automation stripe.
STORE = os.environ.get('STORE') == '1'
os.makedirs(OUT, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
EXT = os.path.join(ROOT, 'extension')
# Serve the ICS fixtures locally for the calendar feeds.
server = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '--bind', '127.0.0.1'],
                          cwd=os.path.join(ROOT, 'tests', 'fixtures'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ID = '{b874cd06-da92-4e0a-b85a-b79c6f8bf33f}'
subprocess.run([os.path.join(HERE, 'launch.sh')] + (['dark'] if DARK else []), check=True)
m = M(port=int(os.environ.get('UF_PORT', '2828')))
if STORE:
    m.ctx('chrome'); m.cmd('WebDriver:SetWindowRect', {'width': 1280, 'height': 800}); m.ctx('content')
m.install(EXT); time.sleep(1.5)

def handles():
    h = m.cmd("WebDriver:GetWindowHandles"); return h.get("value", h) if isinstance(h, dict) else h
def to_tab(i):
    m.ctx('content'); m.cmd("WebDriver:SwitchToWindow", {"handle": handles()[i], "focus": True})
def chrome_shot(name):
    m.ctx('chrome')
    if STORE: m.js("document.documentElement.removeAttribute('remotecontrol')")
    m.shot(f'{OUT}/{name}.png'); m.ctx('content')

m.ctx('chrome')
print(m.js("""const done=arguments[arguments.length-1];(async()=>{
 const {PlacesUtils}=ChromeUtils.importESModule('resource://gre/modules/PlacesUtils.sys.mjs');
 const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
 const B=PlacesUtils.bookmarks, tb=B.toolbarGuid;
 const mk=async(parent,title,items)=>{const f=await B.insert({parentGuid:parent,type:B.TYPE_FOLDER,title}); for(const [t,u] of items) await B.insert({parentGuid:f.guid,url:u,title:t}); return f;};
 await mk(tb,'Dev',[['MDN','https://developer.mozilla.org/'],['GitHub','https://github.com/'],['Hacker News','https://news.ycombinator.com/'],['Can I use','https://caniuse.com/']]);
 await mk(tb,'Reading',[['Obsidian Help','https://help.obsidian.md/'],['Zen Browser','https://zen-browser.app/'],['Paul Graham essays','https://paulgraham.com/articles.html'],['Bookmarklet','javascript:alert(1)']]);
 await mk(B.unfiledGuid,'Travel',[['Lisbon guide','https://www.visitlisboa.com/'],['Rome2Rio','https://www.rome2rio.com/']]);
 const ext=WebExtensionPolicy.getByID('"""+ID+"""').extension;
 await ExtensionPermissions.add('"""+ID+"""',{permissions:[],origins:['http://127.0.0.1/*']},ext);
 done('seeded');})().catch(e=>done(String(e)));""", async_=True))
base = m.js(f"return WebExtensionPolicy.getByID('{ID}').getURL('')")
TAB_URLS = (['https://developer.mozilla.org/en-US/docs/Web/CSS/backdrop-filter', 'https://github.com/gvart/ultrafox', 'https://en.wikipedia.org/wiki/Zen']
            if STORE else ['https://example.com/?docs', 'https://example.org/?pr', 'https://example.net/?read'])
WEB_PAGE = 'https://en.wikipedia.org/wiki/Calm_technology?banner=none' if STORE else 'https://example.com'
# real tabs + groups for the theme shot
m.js("""const P=Services.scriptSecurityManager.getSystemPrincipal();
const add=u=>gBrowser.addTab(u,{triggeringPrincipal:P});
const a=[add(W1),add(W2)]; gBrowser.addTabGroup(a,{label:'Work',color:'blue'});
const b=[add(R1)]; gBrowser.addTabGroup(b,{label:'Read',color:'green'});""".replace('W1', repr(TAB_URLS[0])).replace('W2', repr(TAB_URLS[1])).replace('R1', repr(TAB_URLS[2])))
time.sleep(1)

# settings: add two feeds
to_tab(0); m.go(base + 'options/options.html'); time.sleep(1)
for name, f, color in [('Work', 'google.ics', '#3d7bfd'), ('Home', 'icloud.ics', '#34b36b')]:
    m.type('#feed-name', name); m.type('#feed-url', f'http://127.0.0.1:8765/{f}')
    m.js(f"document.getElementById('feed-color').value='{color}'")
    m.click('#feed-form button[type=submit]'); time.sleep(2)
print('feed status:', m.js("return document.getElementById('feed-status').textContent"))
m.shot(f'{OUT}/settings.png', full=True)

# home: notes
m.go(base + 'home/home.html'); time.sleep(1.2)
m.click('#note-first'); time.sleep(0.6)
m.type('#note-editor', "Your calm home. Ideas live in [[Project Ideas]], references in [[MDN]] and [[Obsidian Help]].\n\n- [ ] Plan the [[Lisbon trip]]\n- [x] Install the theme\n\n> Less chrome, more focus.\n")
time.sleep(0.8)
m.click('#note-new'); time.sleep(0.6)
m.js("const t=document.getElementById('note-title'); t.value='Project Ideas'; t.dispatchEvent(new Event('input')); t.dispatchEvent(new Event('change'))"); time.sleep(0.6)
m.type('#note-editor', "## Ideas\n\n- A tab-group per project, see [[Welcome]]\n- Read [[Paul Graham essays]] on focus\n- Compare with [[Zen Browser]]\n")
time.sleep(0.8)
m.click('#note-new'); time.sleep(0.6)
m.js("const t=document.getElementById('note-title'); t.value='Lisbon trip'; t.dispatchEvent(new Event('input')); t.dispatchEvent(new Event('change'))"); time.sleep(0.6)
m.type('#note-editor', "Flights in March. Guide: [[Lisbon guide]], routes via [[Rome2Rio]]. Back to [[Welcome]].\n")
time.sleep(0.8)
m.js("location.hash=''; location.reload()"); time.sleep(1.5)
early = {}
early['"Finish the look" card shows on first visit'] = m.js("return !document.getElementById('theme-hint').hidden")
chrome_shot('theme-hint')
m.click('#theme-hint-done'); time.sleep(0.5)
m.js("location.reload()"); time.sleep(1.5)
early['"Done" keeps the card hidden after reload'] = m.js("return document.getElementById('theme-hint').hidden")
m.ctx('chrome')
early['add-on colours Firefox (browser.theme)'] = m.js("return document.documentElement.hasAttribute('lwtheme') && !!getComputedStyle(document.documentElement).getPropertyValue('--lwt-accent-color')")
print('lwt accent:', m.js("return getComputedStyle(document.documentElement).getPropertyValue('--lwt-accent-color')"))
m.ctx('content')
m.click('#note-items li:last-child button'); time.sleep(0.6)  # Welcome (oldest)
chrome_shot('home')
# typing [[ shows suggestions
m.js("if (document.getElementById('note-mode').getAttribute('aria-pressed')!=='true') document.getElementById('note-mode').click()"); time.sleep(0.3)
m.js("const e=document.getElementById('note-editor'); e.focus(); e.selectionStart=e.selectionEnd=e.value.length")
m.type('#note-editor', "\nSee also [[Li"); time.sleep(0.5)
m.shot(f'{OUT}/autocomplete.png')
m.js("const e=document.getElementById('note-editor'); e.value=e.value.replace(/\\nSee also \\[\\[Li$/,''); e.dispatchEvent(new Event('input'))"); time.sleep(0.8)
m.js("if (document.getElementById('note-mode').getAttribute('aria-pressed')==='true') document.getElementById('note-mode').click()"); time.sleep(0.3)

# spotlight on home
m.click('#search-trigger')
for _ in range(30):  # wait until the overlay iframe has loaded
    if m.js("return !!document.querySelector('#spotlight-host[data-ready]')"): break
    time.sleep(0.1)
fr = m.find('#spotlight-frame'); m.cmd("WebDriver:SwitchToFrame", {"element": list(fr.values())[0]})
m.keys('l', 'i', 's'); time.sleep(1.0)
m.cmd("WebDriver:SwitchToParentFrame")
chrome_shot('spotlight-home')
m.cmd("WebDriver:SwitchToFrame", {"element": list(m.find('#spotlight-frame').values())[0]})
m.js("const q=document.getElementById('q'); q.value=''; q.dispatchEvent(new Event('input'))")
m.keys('s', 't', 'a', 'n', 'd'); time.sleep(1.0)
print('event results:', m.js("return [...document.querySelectorAll('.group-header')].map(e=>e.textContent)"))
checks = dict(early)
checks['event result offers Join call'] = m.js("return document.querySelector('.result[aria-selected=true] .hint')?.textContent") == 'Join call'
m.cmd("WebDriver:SwitchToParentFrame")
chrome_shot('spotlight-events')
# Several storage changes at once (settings save + feed refresh) must not double the agenda.
m.js("return browser.storage.local.get('settings').then(({settings}) => Promise.all([0,1,2].map(i => browser.storage.local.set({ settings: { ...settings, _t: i } }))))"); time.sleep(1.2)
checks['agenda has no duplicate events'] = m.js("""
  let day = '', seen = new Set(), ok = true, n = 0;
  for (const li of document.querySelectorAll('#agenda li')) {
    const t = li.textContent.trim();
    if (!/^\\d/.test(t)) { day = t; continue; }   // day heading
    n++; const k = day + '|' + t; if (seen.has(k)) ok = false; seen.add(k);
  }
  return ok && n > 0;""")
m.cmd("WebDriver:SwitchToFrame", {"element": list(m.find('#spotlight-frame').values())[0]})
m.keys('\ue00a', '\ue014'); time.sleep(0.6)  # Alt+→
checks['⌥→ moves scope to Tabs'] = m.js("return document.querySelector('.chips button[aria-pressed=true]')?.textContent") == 'Tabs'
m.cmd("WebDriver:SwitchToParentFrame")
m.js("document.getElementById('spotlight-host')?.remove()")

# graph
m.click('.dock button[data-view="graph"]'); time.sleep(3)
chrome_shot('graph')
checks['graph node list is keyboard-reachable'] = m.js("return document.querySelectorAll('#graph-nodes button').length") == 9  # 3 notes + 6 linked bookmarks
px = "const c=document.getElementById('graph-canvas');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i]>0)n++;return n"
before = m.js(px); m.click('#graph-zoom-in'); m.click('#graph-zoom-in'); time.sleep(0.3)
checks['zoom-in changes the drawing'] = m.js(px) != before
m.js("[...document.querySelectorAll('#graph-nodes button')].find(b=>b.textContent.startsWith('Lisbon trip')).click()"); time.sleep(0.8)
checks['node button opens the note'] = m.js("return document.getElementById('note-title').value") == 'Lisbon trip'
m.click('.dock button[data-view="dashboard"]'); time.sleep(0.5)

m.click('#cal-next'); time.sleep(0.3)
checks['Today button appears after paging'] = m.js("return !document.getElementById('cal-today').hidden")
m.click('#cal-today'); time.sleep(0.3)
checks['Today returns to this month'] = m.js("return document.getElementById('cal-today').hidden")
for k, v in checks.items(): print(('PASS ' if v else 'FAIL ') + k)

# web page + real shortcut
m.go(WEB_PAGE); time.sleep(3 if STORE else 1.5)
m.ctx('chrome'); m.keys('\ue00a', 'k'); time.sleep(2.5)  # Alt+K
m.shot(f'{OUT}/spotlight-web.png'); m.ctx('content')
print('overlay injected on web page:', m.js("return !!document.getElementById('ultrafox-spotlight-host')"))
print('done', OUT)
server.terminate()
