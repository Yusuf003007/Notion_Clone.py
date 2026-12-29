// Graph view.
// Pages are nodes; links between them (@mention / page link), sub-page relations and
// database relation properties are edges. Force-directed layout (repulsion + springs + center pull)
// on a canvas. Nodes can be dragged; the canvas can be panned and zoomed with the wheel.
import { request } from './api.js';
import { h, containsText } from './ui.js';

const SETTING_KEY = 'graph-settings';
const DEFAULT = { parent: true, rows: false, yetimler: true, itme: 1, mesafe: 1, size: 1, local: false, depth: 1, tag: true };

export async function openChart({ merkezId: centerId = null, local: local = false, go } = {}) {
  document.querySelector('.chart-holder')?.remove();
  const settingsData = { ...DEFAULT, ...JSON.parse(localStorage.getItem(SETTING_KEY) || '{}'), ...(local ? { local: true } : {}) };
  const save = () => localStorage.setItem(SETTING_KEY, JSON.stringify(settingsData));
  const canvas = h('canvas', { class: 'chart-canvas' });
  const lookup = h('input', { class: 'input chart-gap', placeholder: 'Search pages...' });
  const info = h('span', { class: 'muted small-text' });
  const panel = h('div', { class: 'chart-panel' });
  const holder = h('div', { class: 'chart-holder' },
    h('div', { class: 'chart-top' }, h('b', { text: 'Graph view' }), info, h('span', { class: 'gap' }), lookup,
      h('button', { class: 'top-button', text: 'Fit', title: 'Fit everything on screen', onclick: () => fits() }),
      h('button', { class: 'top-button', text: '✕', title: 'Close (Esc)', onclick: () => close() })),
    h('div', { class: 'chart-body' }, canvas, panel));
  document.body.append(holder);
  const ctx = canvas.getContext('2d');

  let data = { nodeItems: [], edgeItems: [] };
  let N = [], E = [], neighbor = new Map();
  let k = 1, tx = 0, ty = 0, alfa = 1, squareItem = 0, onIt = null, drag = null, scroll = null;
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  async function loadData() {
    const r = await request('/graph' + (settingsData.rows ? '?rows=1' : ''));
    data = { nodeItems: r.nodes || [], edgeItems: r.edges || [] };
    setup();
  }

  function setup() {
    const old = new Map(N.map(n => [n.id, n]));
    let nodes = data.nodeItems;
    let edges = data.edgeItems.filter(e => settingsData.parent || e.type !== 'parent');
    if (settingsData.local && centerId) {
      const nearby = new Set([centerId]);
      for (let d = 0; d < settingsData.depth; d++) for (const e of edges) { if (nearby.has(e.a)) nearby.add(e.b); else if (nearby.has(e.b)) nearby.add(e.a); }
      nodes = nodes.filter(n => nearby.has(n.id));
    }
    const q = lookup.value.trim().toLocaleLowerCase('tr');
    if (q) nodes = nodes.filter(n => containsText(n.title, q) || n.id === centerId);
    const var_ = new Set(nodes.map(n => n.id));
    edges = edges.filter(e => var_.has(e.a) && var_.has(e.b));
    const grade = new Map();
    for (const e of edges) { grade.set(e.a, (grade.get(e.a) || 0) + 1); grade.set(e.b, (grade.get(e.b) || 0) + 1); }
    if (!settingsData.yetimler) nodes = nodes.filter(n => grade.get(n.id) || n.id === centerId);
    N = nodes.map((n, i) => {
      const o = old.get(n.id);
      const a = i * 2.39996, r = 30 * Math.sqrt(i + 1);
      return { ...n, d: grade.get(n.id) || 0, x: o?.x ?? Math.cos(a) * r, y: o?.y ?? Math.sin(a) * r, vx: 0, vy: 0, fixed: false };
    });
    const idx = new Map(N.map(n => [n.id, n]));
    E = edges.map(e => ({ a: idx.get(e.a), b: idx.get(e.b), type: e.type })).filter(e => e.a && e.b);
    neighbor = new Map(N.map(n => [n.id, new Set()]));
    for (const e of E) { neighbor.get(e.a.id).add(e.b.id); neighbor.get(e.b.id).add(e.a.id); }
    info.textContent = `${N.length} page · ${E.length} connection`;
    alfa = 1;
    panelDraw();
  }

  // forces
  function step() {
    if (alfa < 0.005 && !drag) return;
    const itme = 900 * settingsData.itme, distance = 70 * settingsData.mesafe;
    for (let i = 0; i < N.length; i++) {
      const a = N[i];
      for (let j = i + 1; j < N.length; j++) {
        const b = N[j];
        let dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 > 250000) continue;               // keep nodes farther than 500 px from pushing each other (speed)
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const f = itme * alfa / d2;
        a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
    }
    for (const e of E) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.hypot(dx, dy) || 1;
      const f = (d - distance) / d * 0.08 * alfa;
      e.a.vx += dx * f; e.a.vy += dy * f; e.b.vx -= dx * f; e.b.vy -= dy * f;
    }
    for (const n of N) {
      n.vx -= n.x * 0.006 * alfa; n.vy -= n.y * 0.006 * alfa;
      if (n.fixed) { n.vx = n.vy = 0; continue; }
      n.vx *= 0.55; n.vy *= 0.55;
      n.x += Math.max(-40, Math.min(40, n.vx)); n.y += Math.max(-40, Math.min(40, n.vy));
    }
    alfa *= drag ? 1 : 0.985;
    if (drag) alfa = Math.max(alfa, 0.3);
  }

  // drawing
  const radius = n => (3.5 + Math.sqrt(n.d) * 2.4) * settingsData.size;
  function draw() {
    const W = canvas.clientWidth, H = canvas.clientHeight, dpr = devicePixelRatio || 1;
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2 + tx, H / 2 + ty);
    ctx.scale(k, k);
    const highlight = onIt || (drag && drag.n);
    const nearby = highlight ? neighbor.get(highlight.id) : null;
    const colorValue = { line: css('--line2') || '#ccc', text: css('--text') || '#333', dimmed: css('--muted') || '#999', blue: css('--blue') || '#2383e2', mor: css('--t-purple') || '#9065b0', green: css('--t-green') || '#448361', bg: css('--bg') || '#fff' };
    ctx.lineWidth = 1 / k;
    for (const e of E) {
      const active = highlight && (e.a === highlight || e.b === highlight);
      ctx.globalAlpha = highlight && !active ? 0.12 : active ? 0.95 : 0.8;
      ctx.strokeStyle = active ? colorValue.blue : colorValue.line;
      ctx.lineWidth = (active ? 1.6 : 1) / k;
      if (e.type === 'parent') ctx.setLineDash([4 / k, 3 / k]); else ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.b.x, e.b.y); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const n of N) {
      const r = radius(n);
      const dim = highlight && n !== highlight && !nearby.has(n.id);
      ctx.globalAlpha = dim ? 0.2 : 1;
      ctx.fillStyle = n === highlight ? colorValue.blue : n.id === centerId ? colorValue.blue : n.type === 'db' ? colorValue.mor : n.type === 'row' ? colorValue.green : colorValue.dimmed;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
      if (n.id === centerId) { ctx.strokeStyle = colorValue.blue; ctx.lineWidth = 2 / k; ctx.beginPath(); ctx.arc(n.x, n.y, r + 3 / k, 0, Math.PI * 2); ctx.stroke(); }
    }
    // labels: become clearer as you zoom in; highlighted ones are always visible
    const tagTransparent = settingsData.tag ? Math.max(0, Math.min(1, (k - 0.55) / 0.5)) : 0;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.font = `${12 / Math.max(k, 0.8)}px ${css('--font') || 'sans-serif'}`;
    for (const n of N) {
      const custom = n === highlight || (nearby && nearby.has(n.id)) || n.id === centerId;
      const a = custom ? 1 : highlight ? 0 : tagTransparent;
      if (a <= 0.02) continue;
      ctx.globalAlpha = a;
      ctx.fillStyle = n === highlight ? colorValue.text : colorValue.dimmed;
      const text = (n.icon ? n.icon + ' ' : '') + (n.title.length > 32 ? n.title.slice(0, 31) + '…' : n.title);
      ctx.fillText(text, n.x, n.y + radius(n) + 4 / k);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function loop() {
    if (!holder.isConnected) return;
    step(); draw();
    squareItem = requestAnimationFrame(loop);
  }

  // interaction
  const world = (cx, cy) => { const r = canvas.getBoundingClientRect(); return [(cx - r.left - r.width / 2 - tx) / k, (cy - r.top - r.height / 2 - ty) / k]; };
  const searchOne = (cx, cy) => {
    const [x, y] = world(cx, cy);
    let en = null, enD = Infinity;
    for (const n of N) { const d = Math.hypot(n.x - x, n.y - y); if (d < radius(n) + 6 / k && d < enD) { en = n; enD = d; } }
    return en;
  };
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    const n = searchOne(e.clientX, e.clientY);
    if (n) { drag = { n, x0: e.clientX, y0: e.clientY, played: false }; n.fixed = true; alfa = Math.max(alfa, 0.5); }
    else scroll = { x0: e.clientX - tx, y0: e.clientY - ty };
  });
  canvas.addEventListener('pointermove', e => {
    if (drag) {
      const [x, y] = world(e.clientX, e.clientY);
      drag.n.x = x; drag.n.y = y;
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 4) drag.played = true;
    } else if (scroll) { tx = e.clientX - scroll.x0; ty = e.clientY - scroll.y0; }
    else { onIt = searchOne(e.clientX, e.clientY); canvas.style.cursor = onIt ? 'pointer' : 'grab'; }
  });
  canvas.addEventListener('pointerup', () => {
    if (drag) {
      drag.n.fixed = false;
      if (!drag.played && go) { close(); go(drag.n.id); }
    }
    drag = null; scroll = null;
  });
  canvas.addEventListener('pointerleave', () => { if (!drag) onIt = null; });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
    const newItem = Math.max(0.15, Math.min(4, k * Math.exp(-e.deltaY * 0.0015)));
    tx = mx - (mx - tx) * newItem / k; ty = my - (my - ty) * newItem / k; k = newItem;
  }, { passive: false });
  canvas.addEventListener('dblclick', e => { if (!searchOne(e.clientX, e.clientY)) fits(); });

  function fits() {
    if (!N.length) return;
    const xs = N.map(n => n.x), ys = N.map(n => n.y);
    const w = Math.max(...xs) - Math.min(...xs) + 120, hh = Math.max(...ys) - Math.min(...ys) + 120;
    k = Math.max(0.15, Math.min(2, Math.min(canvas.clientWidth / w, canvas.clientHeight / hh)));
    tx = -((Math.max(...xs) + Math.min(...xs)) / 2) * k; ty = -((Math.max(...ys) + Math.min(...ys)) / 2) * k;
  }

  // settings panel: Filters / View / Forces
  function panelDraw() {
    panel.innerHTML = '';
    const keyName = (label, a, reLoad) => h('label', { class: 'chart-option' }, h('span', { text: label }), h('input', {
      type: 'checkbox', checked: !!settingsData[a], onchange: async e => { settingsData[a] = e.target.checked; save(); if (reLoad) await loadData(); else setup(); } }));
    const scroller = (label, a, min, max, step2) => h('label', { class: 'chart-option vertical' }, h('span', { text: label }), h('input', {
      type: 'range', min, max, step: step2, value: settingsData[a], oninput: e => { settingsData[a] = Number(e.target.value); save(); alfa = Math.max(alfa, 0.6); if (a === 'depth') setup(); } }));
    panel.append(...[
      h('div', { class: 'chart-section', text: 'Filters' }),
      centerId ? keyName('Local graph (this page)', 'local') : null,
      settingsData.local && centerId ? scroller('Depth', 'depth', 1, 3, 1) : null,
      keyName('Sub-page links', 'parent'),
      keyName('Database records', 'rows', true),
      keyName('Unlinked pages', 'orphans'),
      h('div', { class: 'chart-section', text: 'View' }),
      keyName('Tags', 'tag'),
      scroller('Node size', 'nodeSize', 0.5, 2.5, 0.1),
      h('div', { class: 'chart-section', text: 'Forces' }),
      scroller('Repulsion', 'itme', 0.2, 4, 0.1),
      scroller('Link distance', 'mesafe', 0.4, 3, 0.1),
      h('div', { class: 'chart-legend' },
        h('span', {}, h('i', { class: 'day' }), 'Page'), h('span', {}, h('i', { class: 'day day-db' }), 'Database'),
        h('span', {}, h('i', { class: 'day day-row' }), 'Record'), h('span', {}, h('i', { class: 'gc' }), 'Link'),
        h('span', {}, h('i', { class: 'gc gc-dashed' }), 'Sub-page')),
      h('div', { class: 'muted small-text', text: 'Drag: move a node · drag empty space: scroll · wheel: zoom · click: open page' })].filter(Boolean));
  }

  let searchTime;
  lookup.addEventListener('input', () => { clearTimeout(searchTime); searchTime = setTimeout(setup, 150); });
  const keyPress = e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close(); } };
  document.addEventListener('keydown', keyPress, true);
  function close() { cancelAnimationFrame(squareItem); document.removeEventListener('keydown', keyPress, true); holder.remove(); }

  await loadData();
  for (let i = 0; i < 120; i++) step();          // settle the first layout quickly
  fits();
  loop();
}
