# Tiny Marionette client library.
import socket, json, base64, time
class M:
    def __init__(s, port=2828):
        for _ in range(80):
            try: s.s = socket.create_connection(("127.0.0.1", port)); break
            except OSError: time.sleep(0.5)
        s.f = s.s.makefile("rb"); s.id = 0; s._read()
        s.cmd("WebDriver:NewSession", {"capabilities": {"alwaysMatch": {"moz:webdriverClick": True}}})
    def _read(s):
        n = b""
        while (c := s.f.read(1)) != b":": n += c
        return json.loads(s.f.read(int(n)))
    def cmd(s, name, params=None):
        s.id += 1; d = json.dumps([0, s.id, name, params or {}]).encode()
        s.s.sendall(str(len(d)).encode() + b":" + d); r = s._read()
        if r[2]: raise RuntimeError(f"{name}: {r[2].get('message')}")
        return r[3]
    def ctx(s, c): s.cmd("Marionette:SetContext", {"value": c})
    def js(s, script, args=None, async_=False):
        return s.cmd("WebDriver:ExecuteAsyncScript" if async_ else "WebDriver:ExecuteScript", {"script": script, "args": args or []}).get("value")
    def go(s, url): s.cmd("WebDriver:Navigate", {"url": url})
    def shot(s, path, full=False):
        open(path, "wb").write(base64.b64decode(s.cmd("WebDriver:TakeScreenshot", {"full": full})["value"]))
    def install(s, path): return s.cmd("Addon:Install", {"path": path, "temporary": True})["value"]
    def find(s, css): return s.cmd("WebDriver:FindElement", {"using": "css selector", "value": css})["value"]
    def click(s, css):
        el = s.find(css); s.cmd("WebDriver:ElementClick", {"id": list(el.values())[0]})
    def type(s, css, text):
        el = s.find(css); s.cmd("WebDriver:ElementSendKeys", {"id": list(el.values())[0], "text": text})
    def keys(s, *keys):
        acts = []
        for k in keys: acts += [{"type": "keyDown", "value": k}]
        for k in reversed(keys): acts += [{"type": "keyUp", "value": k}]
        s.cmd("WebDriver:PerformActions", {"actions": [{"type": "key", "id": "kb", "actions": acts}]}); s.cmd("WebDriver:ReleaseActions")
    def newtab(s, wait=1.5):
        s.ctx('chrome'); s.js("BrowserCommands.openTab()"); time.sleep(wait); s.ctx('content')
        h = s.cmd("WebDriver:GetWindowHandles")
        h = h.get("value", h) if isinstance(h, dict) else h
        s.cmd("WebDriver:SwitchToWindow", {"handle": h[-1], "focus": True})
