# Home page load timing in a throwaway Firefox with a realistic profile.
# Seeds ~500 bookmarks in nested folders, 50 linked notes, 2 ICS feeds (a few hundred events, recurring ones from years back),
# 300 archived tabs, a 300-host site icon cache (~1 MB) and 20 open tabs, then opens new tabs like ⌘T and reads the performance marks home.js sets.
# usage: [RUNS=12] [PERF_WALLPAPER=1] [UF_PORT=2828] [UF_PROFILE=…] python3 perf.py <outdir>
# Times are in ms from the ⌘T (chrome-side clock before BrowserCommands.openTab) to each mark.
import sys, os, time, json, subprocess, tempfile, statistics, datetime
from marionette import M

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
RUNS = int(os.environ.get('RUNS', '12'))
HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.abspath(os.path.join(HERE, '..', '..', 'extension'))
ID = '{b874cd06-da92-4e0a-b85a-b79c6f8bf33f}'
HTTP = int(os.environ.get('UF_HTTP', '8766'))
MARKS = os.environ.get('MARKS', '').split() or ['clock', 'settings', 'bookmarks', 'notes', 'calendar', 'graph', 'done', 'painted']

# ── ICS feeds: dated around today so they land in the visible month ──
def ics(name, n_single, seed):
    today = datetime.date.today()
    lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', f'PRODID:-//perf//{name}//EN']
    def ev(uid, start, end, summary, extra=()):
        lines.extend(['BEGIN:VEVENT', f'UID:{uid}', f'DTSTART:{start}', f'DTEND:{end}', f'SUMMARY:{summary}', *extra,
                      'LOCATION:Room 4', 'DESCRIPTION:Agenda in the doc. Join https://meet.google.com/abc-defg-hij', 'END:VEVENT'])
    for i in range(n_single):
        d = today + datetime.timedelta(days=(i * 7 + seed) % 240 - 120)
        h = 8 + (i * 3) % 10
        ev(f'{name}-s{i}', f'{d:%Y%m%d}T{h:02d}0000', f'{d:%Y%m%d}T{h:02d}4500', f'{name} meeting {i}')
    base = today.replace(year=today.year - 3)
    for i, rule in enumerate(['FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', 'FREQ=WEEKLY;BYDAY=MO', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TH',
                              'FREQ=MONTHLY;BYMONTHDAY=1', 'FREQ=WEEKLY;BYDAY=FR', 'FREQ=DAILY']):
        ev(f'{name}-r{i}', f'{base:%Y%m%d}T{9 + i:02d}0000', f'{base:%Y%m%d}T{9 + i:02d}3000', f'{name} recurring {i}', [f'RRULE:{rule}'])
    lines.append('END:VCALENDAR')
    return '\r\n'.join(lines) + '\r\n'

srv_dir = tempfile.mkdtemp(prefix='uf-perf-')
for name, n, seed in [('work', 220, 1), ('home', 120, 4)]:
    open(os.path.join(srv_dir, f'{name}.ics'), 'w').write(ics(name, n, seed))
for i in range(20):
    open(os.path.join(srv_dir, f'p{i}.html'), 'w').write(f'<!doctype html><title>Page {i}</title><h1>Page {i}</h1>')
server = subprocess.Popen([sys.executable, '-m', 'http.server', str(HTTP), '--bind', '127.0.0.1'], cwd=srv_dir,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

subprocess.run([os.path.join(HERE, 'launch.sh')], check=True)
m = M(port=int(os.environ.get('UF_PORT', '2828')))
m.install(EXT); time.sleep(1.5)

def handles():
    h = m.cmd("WebDriver:GetWindowHandles"); return h.get("value", h) if isinstance(h, dict) else h

# ── seed: bookmarks (10 folders × 3 subfolders × 15 + 5 loose = 500), host permission, 20 tabs ──
m.ctx('chrome')
print(m.js("""const done=arguments[arguments.length-1];(async()=>{
 const {PlacesUtils}=ChromeUtils.importESModule('resource://gre/modules/PlacesUtils.sys.mjs');
 const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
 const B=PlacesUtils.bookmarks; let n=0;
 const bm=(f,i)=>({url:`https://site${f}-${i}.example.com/page/${i}`,title:`Bookmark ${f}.${i} about topic ${(f*7+i)%23}`});
 const children=[];
 for(let f=0;f<10;f++){
   const sub=[];
   for(let s=0;s<3;s++) sub.push({type:B.TYPE_FOLDER,title:`Folder ${f}.${s}`,children:Array.from({length:15},(_,i)=>bm(f,s*15+i))});
   for(let i=0;i<5;i++) sub.push(bm(f,100+i));
   children.push({type:B.TYPE_FOLDER,title:`Area ${f}`,children:sub});
 }
 await B.insertTree({guid:B.toolbarGuid,children:children.slice(0,6)});
 await B.insertTree({guid:B.unfiledGuid,children:children.slice(6)});
 const ext=WebExtensionPolicy.getByID(arguments[0]).extension;
 await ExtensionPermissions.add(arguments[0],{permissions:[],origins:['http://127.0.0.1/*']},ext);
 done('seeded bookmarks');})().catch(e=>done(String(e)));""", [ID], async_=True))
m.js(f"""const P=Services.scriptSecurityManager.getSystemPrincipal();
for(let i=0;i<20;i++) gBrowser.addTab('http://127.0.0.1:{HTTP}/p'+i+'.html',{{triggeringPrincipal:P}});""")
base = m.js(f"return WebExtensionPolicy.getByID('{ID}').getURL('')")
time.sleep(1)

# ── seed: notes, archive, feeds, settings (through the add-on's own storage) ──
m.ctx('content'); m.cmd("WebDriver:SwitchToWindow", {"handle": handles()[0], "focus": True})
m.go(base + 'home/home.html'); time.sleep(1)
wallpaper = None
if os.environ.get('PERF_WALLPAPER') == '1':
    import base64
    wallpaper = 'data:image/jpeg;base64,' + base64.b64encode(os.urandom(2_000_000)).decode()  # ~2.7 MB string
print(m.js("""const [http, wallpaper] = arguments; const done = arguments[arguments.length-1]; (async () => {
  const w = {}; const now = Date.now();
  for (let i = 0; i < 50; i++) {
    const links = [1, 2, 3, 5].map((k) => `[[Note ${(i + k) % 50}]]`).join(', ');
    const bm = `[[Bookmark ${i % 10}.${i % 45} about topic ${(((i % 10) * 7) + (i % 45)) % 23}]]`;
    const body = `# Note ${i}\\n\\nSee ${links} and ${bm}.\\n\\n` + Array.from({ length: 12 }, (_, j) =>
      `- [${j % 3 ? ' ' : 'x'}] Item ${j} with **bold** and \\`code\\` and a [link](https://example.com/${j})`).join('\\n') +
      '\\n\\n' + 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(20);
    w['note:perf' + i] = { id: 'perf' + i, title: 'Note ' + i, body, created: now - i * 3600e3, updated: now - i * 3600e3 };
  }
  w.archive = Array.from({ length: 300 }, (_, i) => ({ id: 'a' + i, url: `https://archived${i}.example.com/some/long/path?q=${i}`,
    title: `Archived tab ${i} with a reasonably long title`, favIconUrl: null, workspace: 'default', groupTitle: null, archivedAt: now - i * 60e3 }));
  // Site icon cache (lib/favicons.js): 300 hosts × ~3 KB data: URIs.
  const png = 'data:image/png;base64,' + 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAg'.repeat(96);
  w.favicons = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`site${i % 10}-${i}.example.com`, { icon: png + i, t: now - i * 1e3 }]));
  const { settings } = await browser.storage.local.get('settings');
  w.settings = { ...settings, themeHintDismissed: true, feeds: [
    { id: 'fwork', name: 'Work', url: `http://127.0.0.1:${http}/work.ics`, color: '#3d7bfd' },
    { id: 'fhome', name: 'Home', url: `http://127.0.0.1:${http}/home.ics`, color: '#34b36b' }] };
  if (wallpaper) Object.assign(w.settings, { wallpaper: 'custom', customWallpaper: wallpaper });
  await browser.storage.local.set(w);
  await browser.runtime.sendMessage({ type: 'refresh-feeds' });
  const got = await browser.storage.local.get(['feed:fwork', 'feed:fhome']);
  done('feeds: ' + Object.values(got).map((f) => (f.events?.length ?? 0) + (f.error ? ' ' + f.error : '')).join(', '));
})().catch((e) => done(String(e)));""", [HTTP, wallpaper], async_=True))
time.sleep(1)

def open_once(url=None, asleep=False):
    """⌘T (or a new tab at url); returns {mark: ms since the keypress}."""
    if asleep:
        m.ctx('chrome')
        m.js("const done=arguments[arguments.length-1]; WebExtensionPolicy.getByID(arguments[0]).extension.terminateBackground({disableResetIdleForTest:true}).then(()=>done(1), e=>done(String(e)))", [ID], async_=True)
        time.sleep(0.3)
    m.ctx('content'); before = set(handles())  # tab handles exist in the content context only
    m.ctx('chrome')
    t0 = m.js("const t=Date.now(); " + (f"gBrowser.selectedTab=gBrowser.addTab({json.dumps(url)},{{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()}});" if url else "BrowserCommands.openTab();") + " return t;")
    m.ctx('content')
    for _ in range(100):
        new = [h for h in handles() if h not in before]
        if new: break
        time.sleep(0.05)
    m.cmd("WebDriver:SwitchToWindow", {"handle": new[0], "focus": True})
    res = None
    for _ in range(200):
        try:
            res = m.js("""const p = performance.getEntriesByName('uf:painted');
              if (!p.length) return null;
              const r = {}; for (const e of performance.getEntriesByType('mark')) if (e.name.startsWith('uf:')) r[e.name.slice(3)] = performance.timeOrigin + e.startTime;
              const fcp = performance.getEntriesByName('first-contentful-paint')[0]; if (fcp) r.fcp = performance.timeOrigin + fcp.startTime;
              const n = performance.getEntriesByType('navigation')[0];
              if (n) { r.interactive = performance.timeOrigin + n.domInteractive; r.dcl = performance.timeOrigin + n.domContentLoadedEventStart; }
              r.nav = performance.timeOrigin; return r;""")
        except RuntimeError:
            res = None  # page still loading
        if res: break
        time.sleep(0.05)
    m.ctx('chrome'); m.js("gBrowser.removeTab(gBrowser.selectedTab)"); m.ctx('content')
    m.cmd("WebDriver:SwitchToWindow", {"handle": handles()[0], "focus": True})
    time.sleep(0.4)
    return {k: round(v - t0, 1) for k, v in (res or {}).items()}

# Close the seeding home tab's siblings? The seeding tab stays on a web page so it doesn't react to storage changes.
m.go(f'http://127.0.0.1:{HTTP}/p0.html'); time.sleep(0.5)

results = {'cold': [open_once(asleep=True)]}
time.sleep(1)
results['warm'] = [open_once() for _ in range(RUNS)]
results['asleep'] = [open_once(asleep=True) for _ in range(max(3, RUNS // 2))]
results['graph'] = [open_once(url=base + 'home/home.html#graph') for _ in range(max(3, RUNS // 2))]

# screenshot of a settled home page
m.ctx('chrome'); m.js("BrowserCommands.openTab()"); time.sleep(2.5); m.shot(f'{OUT}/home.png'); m.js("gBrowser.removeTab(gBrowser.selectedTab)"); m.ctx('content')

json.dump(results, open(f'{OUT}/perf.json', 'w'), indent=1)
keys = ['nav', 'interactive', 'fcp'] + MARKS
print(f"\nms from ⌘T, median (n) — {'with' if wallpaper else 'no'} custom wallpaper")
print('variant'.ljust(8) + ''.join(k.rjust(10) for k in keys))
for name, runs in results.items():
    row = name.ljust(8)
    for k in keys:
        vals = [r[k] for r in runs if k in r]
        row += (f'{statistics.median(vals):.0f}' if vals else '-').rjust(10)
    print(row + f'   (n={len(runs)})')
server.terminate()
print('done', OUT)
