# Home-page bookmarks: right-click menu (add, edit, rename, delete + undo), keyboard, and site icons, in a throwaway Firefox.
# usage: [UF_PORT=2828] [UF_PROFILE=ultrafox-e2e-profile] [UF_HTTP=8846] python3 bookmarks.py <outdir> [dark]
import sys, time, os, subprocess, threading, struct, zlib
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from marionette import M

OUT = sys.argv[1]; DARK = len(sys.argv) > 2 and sys.argv[2] == 'dark'
SUF = '-dark' if DARK else ''
PORT = int(os.environ.get('UF_PORT', '2828')); HTTP = int(os.environ.get('UF_HTTP', '8846'))
os.makedirs(OUT, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.abspath(os.path.join(HERE, '..', '..', 'extension'))
ID = '{b874cd06-da92-4e0a-b85a-b79c6f8bf33f}'
SITE, DEAD = f'http://127.0.0.1:{HTTP}', f'http://127.0.0.1:{HTTP + 1}'

def png(rgb):
    """16×16 single-colour PNG."""
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    raw = b''.join(b'\0' + bytes(rgb) * 16 for _ in range(16))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 16, 16, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')

hits = {'site': [], 'dead': []}
class Site(BaseHTTPRequestHandler):
    """/favicon.ico (orange), /page with <link rel=icon href=/custom-icon.png> (teal)."""
    def do_GET(s):
        hits['site'].append(s.path)
        if s.path == '/favicon.ico': body, ct = png((240, 130, 40)), 'image/png'
        elif s.path == '/custom-icon.png': body, ct = png((20, 170, 160)), 'image/png'
        else: body, ct = b'<!doctype html><title>Local page</title><link rel="icon" href="/custom-icon.png"><h1>page</h1>', 'text/html'
        s.send_response(200); s.send_header('Content-Type', ct); s.send_header('Content-Length', str(len(body))); s.end_headers(); s.wfile.write(body)
    def log_message(s, *a): pass
class Dead(BaseHTTPRequestHandler):
    def do_GET(s):
        hits['dead'].append(s.path); s.send_response(404); s.send_header('Content-Length', '0'); s.end_headers()
    def log_message(s, *a): pass
for port, h in [(HTTP, Site), (HTTP + 1, Dead)]:
    srv = ThreadingHTTPServer(('127.0.0.1', port), h); threading.Thread(target=srv.serve_forever, daemon=True).start()

subprocess.run([os.path.join(HERE, 'launch.sh')] + (['dark'] if DARK else []), check=True)
m = M(port=PORT)
m.ctx('chrome'); m.cmd('WebDriver:SetWindowRect', {'width': 1440, 'height': 900})
m.install(EXT); time.sleep(1.5)
checks = {}
def check(name, ok, detail=''):
    checks[name] = bool(ok)
    print(('PASS ' if ok else 'FAIL ') + name + (f'  ({detail})' if not ok and detail != '' else ''))

print(m.js("""const done=arguments[arguments.length-1];(async()=>{
 const {PlacesUtils}=ChromeUtils.importESModule('resource://gre/modules/PlacesUtils.sys.mjs');
 const B=PlacesUtils.bookmarks, tb=B.toolbarGuid;
 const mk=async(parent,title,items)=>{const f=await B.insert({parentGuid:parent,type:B.TYPE_FOLDER,title}); for(const [t,u] of items) await B.insert({parentGuid:f.guid,url:u,title:t}); return f;};
 await mk(tb,'Dev',[['MDN','https://developer.mozilla.org/'],['GitHub','https://github.com/'],['Wikipedia','https://en.wikipedia.org/'],['Hacker News','https://news.ycombinator.com/']]);
 await mk(tb,'Local',[['Local site','""" + SITE + """/'],['Broken site','""" + DEAD + """/'],['Bookmarklet','javascript:alert(1)']]);
 await mk(B.unfiledGuid,'Reading',[['Paul Graham essays','https://paulgraham.com/articles.html'],['Zen Browser','https://zen-browser.app/']]);
 done('seeded');})().catch(e=>done(String(e)));""", async_=True))
base = m.js(f"return WebExtensionPolicy.getByID('{ID}').getURL('')")
m.ctx('content')
HOME = base + 'home/home.html'
m.go(HOME); time.sleep(1)
m.js("document.getElementById('theme-hint').hidden = true")  # keep the shots about the panel

def el(js, *args):
    """Element returned by a script (Marionette web element)."""
    return m.js(js, list(args))
def eid(e): return list(e.values())[0]
def click_el(e): m.cmd('WebDriver:ElementClick', {'id': eid(e)})
def row(text): return el("return [...document.querySelectorAll('#bm-tree .bm-row')].find(r=>r.querySelector('.label').textContent===arguments[0])", text)
def right_click(e, x=0, y=0):
    m.cmd('WebDriver:PerformActions', {'actions': [{'type': 'pointer', 'id': 'mouse', 'parameters': {'pointerType': 'mouse'}, 'actions': [
        {'type': 'pointerMove', 'origin': e, 'x': x, 'y': y}, {'type': 'pointerDown', 'button': 2}, {'type': 'pointerUp', 'button': 2}]}]})
    m.cmd('WebDriver:ReleaseActions'); time.sleep(0.3)
def menu_items(): return m.js("return [...document.querySelectorAll('.ctx-menu .ctx-item')].map(b=>b.textContent)")
def pick(label):
    click_el(el("return [...document.querySelectorAll('.ctx-menu .ctx-item')].find(b=>b.textContent===arguments[0])", label)); time.sleep(0.4)
def fill(name, value):
    f = m.find(f'.uf-dialog [name="{name}"]')
    m.cmd('WebDriver:ElementClear', {'id': eid(f)}); m.cmd('WebDriver:ElementSendKeys', {'id': eid(f), 'text': value})
def submit(): m.click('.uf-dialog button[type=submit]'); time.sleep(0.8)
def api(code): return m.js("const done=arguments[arguments.length-1];(async()=>{" + code + "})().then(done,e=>done('ERR '+e))", async_=True)
def find_bm(title): return api(f"return (await browser.bookmarks.search({{title:{title!r}}}))[0] || null")
def shot(name): m.shot(f'{OUT}/{name}{SUF}.png')
def keys(*k): m.keys(*k); time.sleep(0.3)
active = lambda: m.js("const a=document.activeElement; return a.closest('.bm-row')?.querySelector('.label')?.textContent || a.textContent || a.tagName")

# ── icons ──
time.sleep(2.5)
fav = lambda label: m.js("""const r=[...document.querySelectorAll('#bm-tree .bm-row')].find(r=>r.querySelector('.label').textContent===arguments[0]);
  const f=r.querySelector('.fav'), i=f.querySelector('img'); return {icon:f.classList.contains('has-icon'), src:i?.getAttribute('src')||null, letter:f.firstChild?.nodeType===3?f.firstChild.data:null}""", [label])
local, broken, script = fav('Local site'), fav('Broken site'), fav('Bookmarklet')
check('a reachable site shows its /favicon.ico as an <img>', local['icon'] and local['src'] == SITE + '/favicon.ico', local)
check('a site without an icon keeps the coloured letter', not broken['icon'] and broken['src'] is None and broken['letter'] == '1', broken)
check('the dead site was asked for /favicon.ico only', hits['dead'] == ['/favicon.ico'], hits['dead'])
check('no icon is requested for a bookmarklet', script['src'] is None and script['letter'] == 'ƒ', script)
check('icon <img> is lazy with no referrer', m.js("const i=document.querySelector('#bm-tree .fav img'); return i.loading==='lazy' && i.referrerPolicy==='no-referrer'"))
shot('bm-icons')

# The icon an open tab showed is remembered (background, tabs.onUpdated) and used instead of /favicon.ico.
m.newtab(); m.go(SITE + '/page'); time.sleep(2)
m.cmd('WebDriver:CloseWindow')
h = m.cmd('WebDriver:GetWindowHandles'); h = h.get('value', h) if isinstance(h, dict) else h
m.cmd('WebDriver:SwitchToWindow', {'handle': h[0], 'focus': True})
m.go(HOME); time.sleep(1.5); m.js("document.getElementById('theme-hint').hidden = true")
local = fav('Local site')
# Firefox hands extensions the tab's icon as a data: image.
check('an icon remembered from an open tab is used', local['icon'] and (local['src'] or '').startswith('data:image/'), local)
stored = api("return (await browser.storage.local.get('favicons')).favicons")
check('remembered icons are stored per host (with port)', (stored or {}).get(f'127.0.0.1:{HTTP}', {}).get('icon') == local['src'], stored)

# ── empty space: new folder ──
# A real right-click below the last row.
pt = m.js("const r=document.getElementById('bm-tree').getBoundingClientRect(); return [Math.round(r.left+r.width/2), Math.round(r.bottom-30)]")
m.cmd('WebDriver:PerformActions', {'actions': [{'type': 'pointer', 'id': 'mouse', 'parameters': {'pointerType': 'mouse'}, 'actions': [
    {'type': 'pointerMove', 'origin': 'viewport', 'x': pt[0], 'y': pt[1]}, {'type': 'pointerDown', 'button': 2}, {'type': 'pointerUp', 'button': 2}]}]})
m.cmd('WebDriver:ReleaseActions'); time.sleep(0.3)
check('empty space menu offers New bookmark / New folder', menu_items() == ['New bookmark…', 'New folder…'], menu_items())
shot('bm-menu-empty')
pick('New folder…')
check('the dialog takes focus in the name field', m.js("return document.activeElement.name") == 'title')
fill('title', 'Projects'); submit()
projects = find_bm('Projects')
check('New folder… creates a folder in the toolbar', projects and projects.get('type') == 'folder' and projects.get('parentId') == 'toolbar_____', projects)
check('the new folder shows in the tree', row('Projects') is not None)

# ── folder menu: new bookmark (with URL validation) ──
right_click(row('Projects'))
check('folder menu items', menu_items() == ['New bookmark…', 'New folder…', 'Rename…', 'Delete'], menu_items())
shot('bm-menu-folder')
pick('New bookmark…')
check('new bookmark defaults to the clicked folder', m.js("return document.querySelector('.uf-dialog [name=parentId]').value") == projects['id'])
fill('title', 'Hello'); fill('url', 'javascript:alert(1)'); submit()
err = m.js("const e=document.querySelector('.uf-dialog .error'); return e && !e.hidden ? e.textContent : ''")
check('a javascript: address is refused in the form', 'Scripts' in err, err)
fill('url', 'example.org/hello'); submit()
hello = find_bm('Hello')
check('New bookmark… creates it in the folder, https added', hello and hello['url'] == 'https://example.org/hello' and hello['parentId'] == projects['id'], hello)
check('the dialog closed', not m.js("return !!document.querySelector('.uf-dialog')"))

# ── bookmark menu: edit ──
right_click(row('Hello'))
check('bookmark menu items', menu_items() == ['Open in new tab', 'Edit…', 'Copy link', 'Delete'], menu_items())
shot('bm-menu-bookmark')
pick('Copy link'); time.sleep(0.3)
toast = m.js("return document.getElementById('ultrafox-capture-toast')?.textContent || ''")
check('Copy link copies without a new permission', 'Link copied' in toast, toast)
m.js("document.getElementById('ultrafox-capture-toast')?.remove()")
right_click(row('Hello'))
pick('Edit…')
fill('title', 'Hello there'); fill('url', 'https://example.org/there')
shot('bm-edit')
submit()
hello = find_bm('Hello there')
check('Edit… changes name and address', hello and hello['url'] == 'https://example.org/there', hello)

# ── rename folder ──
right_click(row('Projects')); pick('Rename…'); fill('title', 'Projects 2026'); submit()
check('Rename… renames the folder', (find_bm('Projects 2026') or {}).get('id') == projects['id'])

# ── delete + undo ──
before = api(f"return (await browser.bookmarks.get({hello['id']!r}))[0]")
right_click(row('Hello there')); pick('Delete'); time.sleep(0.4)
check('Delete removes the bookmark', find_bm('Hello there') is None)
toast = m.js("const t=document.getElementById('ultrafox-capture-toast'); return t ? t.textContent : ''")
check('a toast offers Undo', 'Undo' in toast, toast)
shot('bm-undo-toast')
m.click('#ultrafox-capture-toast button'); time.sleep(0.8)
again = find_bm('Hello there')
check('Undo puts it back in the same folder and place', again and again['parentId'] == before['parentId'] and again['index'] == before['index'] and again['url'] == before['url'], again)

# ── folder delete asks first ──
right_click(row('Projects 2026')); pick('Delete')
msg = m.js("return document.querySelector('.uf-dialog .msg')?.textContent || ''")
check('deleting a folder with contents asks, saying how many', '1 bookmark' in msg, msg)
shot('bm-delete-confirm')
check('the confirm focuses Cancel', m.js("return document.activeElement.textContent") == 'Cancel')
m.click('.uf-dialog .btn:not([type=submit])'); time.sleep(0.6)
check('Cancel keeps the folder', find_bm('Projects 2026') is not None)
right_click(row('Projects 2026')); pick('Delete'); submit()
check('confirming deletes the folder and its bookmarks', find_bm('Projects 2026') is None and find_bm('Hello there') is None)

# ── keyboard ──
r = row('Local site'); m.js("arguments[0].focus()", [r])
keys('', '')  # Shift+F10
check('Shift+F10 on a focused row opens its menu', menu_items()[:2] == ['Open in new tab', 'Edit…'], menu_items())
check('the first item has focus', active() == 'Open in new tab', active())
keys('')  # ArrowDown
check('ArrowDown moves to the next item', active() == 'Edit…', active())
keys('')  # Escape
check('Esc closes the menu and focus returns to the row', not menu_items() and active() == 'Local site', active())
keys('', ''); keys(''); keys('')  # Shift+F10, ↓, Enter
check('Enter activates the item (Edit dialog)', m.js("return document.querySelector('.uf-dialog h2')?.textContent") == 'Edit bookmark')
keys('')
check('Esc closes the dialog and focus returns to the row', not m.js("return !!document.querySelector('.uf-dialog')") and active() == 'Local site', active())
r = row('Bookmarklet'); m.js("arguments[0].focus()", [r])
check('a bookmarklet row is focusable', active() == 'Bookmarklet', active())
keys('', '')
check('bookmarklet menu has no Open', menu_items() == ['Edit…', 'Copy link', 'Delete'], menu_items())
pick('Edit…')
check('a bookmarklet’s address is read-only', m.js("return document.querySelector('.uf-dialog [name=url]').readOnly"))
keys('')
# The + next to the title opens the same add menu.
m.click('#bm-add'); time.sleep(0.3)
check('the + button opens New bookmark / New folder', menu_items() == ['New bookmark…', 'New folder…'], menu_items())
keys('')
check('Esc returns focus to the + button', m.js("return document.activeElement.id") == 'bm-add')

# ── outside click / scroll closes; collapse state survives live reloads ──
right_click(row('Local site')); m.click('#note-filter'); time.sleep(0.2)
check('an outside click closes the menu', not menu_items())
right_click(row('Local site')); m.js("document.getElementById('bm-tree').dispatchEvent(new Event('scroll'))"); time.sleep(0.2)
check('scrolling closes the menu', not menu_items())
click_el(row('Reading')); time.sleep(0.3)
api("await browser.bookmarks.create({ parentId: 'toolbar_____', title: 'Live', url: 'https://example.com/live' })"); time.sleep(0.8)
check('a collapsed folder stays collapsed after a live reload', row('Live') is not None and m.js(
    "return [...document.querySelectorAll('.bm-folder')].find(f=>f.querySelector('.label').textContent==='Reading').getAttribute('aria-expanded')") == 'false')

print(f"{sum(checks.values())}/{len(checks)} passed")
print('done', OUT)
