// Graph view: notes, bookmarks and (optionally) folders as a force-directed canvas graph.
import { safeHref } from '../lib/url.js';

// Deterministic start positions (from the id) so the same graph lays out the same way every time.
function seed(id) { let h = 2166136261; for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; }

export function initGraph({ getNotes, getIndex, getBookmarks, openNote, openUrl }) {
  const canvas = document.getElementById('graph-canvas');
  const ctx = canvas.getContext('2d');
  const allBm = document.getElementById('graph-all-bm');
  let nodes = [], edges = [], byId = new Map(), adj = new Map();
  let view = { x: 0, y: 0, k: 1 };
  let alpha = 0, raf = 0, hover = null, drag = null, active = false, fitted = false;
  let focused = null;

  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function build() {
    const notes = getNotes();
    const index = getIndex();
    const bookmarks = getBookmarks();
    const bmById = new Map(bookmarks.map((b) => [b.id, b]));
    const prev = new Map(nodes.map((n) => [n.id, n]));
    nodes = []; edges = [];
    const byIdTmp = new Map();
    const add = (id, kind, label, extra = {}) => {
      if (byIdTmp.has(id)) return byIdTmp.get(id);
      const p = prev.get(id);
      const s = seed(id);
      const n = { id, kind, label, x: p?.x ?? Math.cos(s * 6.283) * (60 + s * 180), y: p?.y ?? Math.sin(s * 6.283) * (60 + s * 180), vx: 0, vy: 0, deg: 0, ...extra };
      byIdTmp.set(id, n); nodes.push(n);
      return n;
    };
    for (const n of notes) add('n:' + n.id, 'note', n.title, { ref: n.id });
    for (const n of notes) {
      for (const l of index.links.get(n.id) || []) {
        if (!l.ref) continue;
        let target;
        if (l.ref.kind === 'note') target = byIdTmp.get('n:' + l.ref.id);
        else { const b = bmById.get(l.ref.id); if (b) target = add('b:' + b.id, 'bookmark', b.title, { url: b.url }); }
        if (target && target.id !== 'n:' + n.id) edges.push({ a: 'n:' + n.id, b: target.id });
      }
    }
    if (allBm.checked) {
      for (const b of bookmarks) {
        const bn = add('b:' + b.id, 'bookmark', b.title, { url: b.url });
        if (b.path) {
          const folder = b.path.split(' / ').at(-1);
          const fn = add('f:' + b.parentId, 'folder', folder);
          edges.push({ a: bn.id, b: fn.id });
        }
      }
    }
    // dedupe edges
    const seen = new Set();
    edges = edges.filter((e) => { const k = [e.a, e.b].sort().join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
    byId = byIdTmp;
    adj = new Map(nodes.map((n) => [n.id, new Set()]));
    for (const e of edges) { adj.get(e.a).add(e.b); adj.get(e.b).add(e.a); byId.get(e.a).deg++; byId.get(e.b).deg++; }
    alpha = 1;
    // Settle most of the layout up front so the graph appears composed, centred and drawn at once.
    const pre = nodes.length < 200 ? 220 : 60;
    for (let i = 0; i < pre && alpha > 0.02; i++) tick();
    fit(); fitted = true;
    draw();
    kick();
    renderList();
  }

  function tick() {
    const n = nodes.length;
    const rep = 7000, spring = 0.05, len = 120, grav = 0.01;
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = a.x - b.x, dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 > 250000) continue; // ignore far pairs (500px) — keeps 500 nodes fast
        if (d2 < 1) { dx = 0.5; dy = 0.3; d2 = 1; }
        const f = (rep / d2) * alpha;
        const d = Math.sqrt(d2);
        a.vx += (dx / d) * f; a.vy += (dy / d) * f;
        b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
      }
    }
    for (const e of edges) {
      const a = byId.get(e.a), b = byId.get(e.b);
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (d - len) * spring * alpha;
      a.vx += (dx / d) * f; a.vy += (dy / d) * f;
      b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
    }
    // Push nodes off edges they're not part of, so a line never looks like it connects them (small graphs only).
    if (n < 250) for (const e of edges) {
      const a = byId.get(e.a), b = byId.get(e.b);
      const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey || 1;
      for (const p of nodes) {
        if (p === a || p === b) continue;
        const t = ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2;
        if (t <= 0.05 || t >= 0.95) continue;
        const qx = a.x + t * ex - p.x, qy = a.y + t * ey - p.y, d = Math.hypot(qx, qy) || 0.1;
        if (d < 36) { const f = ((36 - d) / d) * 0.25 * alpha; p.vx -= qx * f; p.vy -= qy * f; }
      }
    }
    for (const p of nodes) {
      p.vx -= p.x * grav * alpha; p.vy -= p.y * grav * alpha;
      if (p === drag?.node) { p.vx = p.vy = 0; continue; }
      p.vx *= 0.6; p.vy *= 0.6;
      p.x += p.vx; p.y += p.vy;
    }
    alpha *= 0.985;
  }

  function radius(p) { return p.kind === 'note' ? 7 + Math.min(9, Math.sqrt(p.deg) * 2) : 4 + Math.min(4, Math.sqrt(p.deg)); }

  function draw() {
    const dpr = devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2 + view.x, h / 2 + view.y);
    ctx.scale(view.k, view.k);
    const text = css('--uf-text') || '#222';
    const dim = css('--uf-text-dim') || '#888';
    const accent = css('--uf-accent') || '#6d8bff';
    const halo = matchMedia('(prefers-color-scheme: dark)').matches ? 'rgba(20,20,30,.85)' : 'rgba(255,255,255,.85)';
    const near = hover ? adj.get(hover.id) : null;

    ctx.lineWidth = 1.5 / view.k;
    for (const e of edges) {
      const a = byId.get(e.a), b = byId.get(e.b);
      const lit = hover && (a === hover || b === hover);
      ctx.strokeStyle = lit ? accent : dim;
      ctx.globalAlpha = hover ? (lit ? 0.9 : 0.08) : 0.45;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (const p of nodes) {
      const lit = !hover || p === hover || near?.has(p.id);
      ctx.globalAlpha = lit ? 1 : 0.2;
      ctx.fillStyle = p.kind === 'note' ? accent : p.kind === 'folder' ? dim : css('--uf-graph-bm') || '#e0912f';
      const r = radius(p);
      ctx.beginPath();
      if (p.kind === 'note') ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      else ctx.roundRect(p.x - r, p.y - r, r * 2, r * 2, r * 0.4); // bookmarks/folders: squares, not just another colour
      ctx.fill();
      if (p === focused) { ctx.globalAlpha = 1; ctx.lineWidth = 2.5 / view.k; ctx.strokeStyle = accent; ctx.beginPath(); ctx.arc(p.x, p.y, r + 5 / view.k, 0, Math.PI * 2); ctx.stroke(); }
      if (view.k > 0.7 || p === hover || near?.has(p.id) || p.deg > 3) {
        ctx.fillStyle = text;
        ctx.globalAlpha = lit ? 0.85 : 0.15;
        ctx.font = `${p === hover || p.kind === 'note' ? 600 : 400} ${13 / Math.max(view.k, 0.6)}px ${css('--uf-font')}`;
        ctx.textAlign = 'center';
        const label = p.label.length > 32 ? p.label.slice(0, 31) + '…' : p.label;
        // Put the label on the side away from the node's edges, on a solid pill so no line runs through it.
        const nb = adj.get(p.id);
        let dy = 0; if (nb) for (const id of nb) { const q = byId.get(id); if (q) dy += q.y - p.y; }
        const s = 1 / Math.max(view.k, 0.6), fs = 13 * s;
        const above = dy > 0;
        const ly = above ? p.y - radius(p) - 8 * s : p.y + radius(p) + 14 * s;
        const tw = ctx.measureText(label).width, padX = 5 * s, h = fs + 4 * s;
        const textAlpha = ctx.globalAlpha;
        ctx.globalAlpha = lit ? 1 : 0.15;
        ctx.fillStyle = halo;
        ctx.beginPath(); ctx.roundRect(p.x - tw / 2 - padX, ly - fs * 0.85 - 1 * s, tw + padX * 2, h, 6 * s); ctx.fill();
        ctx.globalAlpha = textAlpha;
        ctx.fillStyle = text;
        ctx.fillText(label, p.x, ly);
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    if (!nodes.length) {
      ctx.fillStyle = dim; ctx.font = `14px ${css('--uf-font')}`; ctx.textAlign = 'center';
      ctx.fillText('Write notes with [[links]] to see them here.', w / 2, h / 2);
    }
  }

  function loop() {
    raf = 0;
    if (!active) return;
    if (alpha > 0.01) tick();
    draw();
    if (alpha > 0.01 || drag) raf = requestAnimationFrame(loop);
  }
  // Keyboard / screen-reader access: one button per node. Focus highlights the node on the canvas.
  const list = document.getElementById('graph-nodes');
  function openNode(p, newTab) {
    if (p.kind === 'note') openNote(p.ref);
    else if (p.kind === 'bookmark' && safeHref(p.url)) openUrl(p.url, newTab);
  }
  function renderList() {
    list.replaceChildren(...nodes.filter((p) => p.kind !== 'folder').map((p) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `${p.label} (${p.kind}, ${p.deg} link${p.deg === 1 ? '' : 's'})`;
      b.addEventListener('focus', () => { hover = p; focused = p; draw(); });
      b.addEventListener('blur', () => { if (hover === p) hover = null; focused = null; draw(); });
      b.addEventListener('click', (e) => openNode(p, e.metaKey || e.ctrlKey));
      li.append(b);
      return li;
    }));
  }
  function zoomBy(f) { const k = Math.min(4, Math.max(0.2, view.k * f)); view.x *= k / view.k; view.y *= k / view.k; view.k = k; draw(); }
  document.getElementById('graph-zoom-in').addEventListener('click', () => zoomBy(1.25));
  document.getElementById('graph-zoom-out').addEventListener('click', () => zoomBy(0.8));

  /** Zoom and centre so the whole graph fits with a margin. */
  function fit() {
    if (!nodes.length) return;
    const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const top = 90; // keep clear of the floating controls bar
    const k = Math.min(2, Math.max(0.2, Math.min((w - 160) / (maxX - minX || 1), (h - top - 120) / (maxY - minY || 1))));
    view = { k, x: -((minX + maxX) / 2) * k, y: -((minY + maxY) / 2) * k + top / 2 - 20 };
  }
  function kick() { if (active && !raf) raf = requestAnimationFrame(loop); }

  const toWorld = (ev) => {
    const r = canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left - r.width / 2 - view.x) / view.k, y: (ev.clientY - r.top - r.height / 2 - view.y) / view.k };
  };
  const hit = (ev) => {
    const w = toWorld(ev);
    let best = null, bd = Infinity;
    for (const p of nodes) {
      const d = Math.hypot(p.x - w.x, p.y - w.y);
      if (d < radius(p) + 6 / view.k && d < bd) { best = p; bd = d; }
    }
    return best;
  };

  canvas.addEventListener('pointerdown', (ev) => {
    canvas.setPointerCapture(ev.pointerId);
    const node = hit(ev);
    drag = { node, sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y, moved: false };
    canvas.classList.add('dragging');
    kick();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (drag) {
      if (Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) > 3) drag.moved = true;
      if (drag.node) { const w = toWorld(ev); drag.node.x = w.x; drag.node.y = w.y; alpha = Math.max(alpha, 0.3); }
      else { view.x = drag.vx + ev.clientX - drag.sx; view.y = drag.vy + ev.clientY - drag.sy; }
      kick();
      return;
    }
    const h = hit(ev);
    if (h !== hover) { hover = h; canvas.style.cursor = h ? 'pointer' : ''; draw(); }
  });
  canvas.addEventListener('pointerup', (ev) => {
    const d = drag;
    drag = null;
    canvas.classList.remove('dragging');
    if (d && !d.moved && d.node) openNode(d.node, ev.metaKey || ev.ctrlKey);
  });
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const r = canvas.getBoundingClientRect();
    const mx = ev.clientX - r.left - r.width / 2, my = ev.clientY - r.top - r.height / 2;
    const k = Math.min(4, Math.max(0.2, view.k * Math.exp(-ev.deltaY * 0.0015)));
    view.x = mx - ((mx - view.x) * k) / view.k;
    view.y = my - ((my - view.y) * k) / view.k;
    view.k = k;
    draw();
  }, { passive: false });
  allBm.addEventListener('change', () => { document.getElementById('legend-folder').hidden = !allBm.checked; build(); });
  new ResizeObserver(() => { if (active) { fit(); draw(); } }).observe(canvas);

  return {
    show() { active = true; build(); },
    fit() { fit(); draw(); },
    hide() { active = false; cancelAnimationFrame(raf); raf = 0; },
    refresh() { if (active) build(); },
    stats: () => ({ nodes: nodes.length, edges: edges.length }),
  };
}
