/* The city map in the menu. Draws the street map that ships with the city's resources
 * (../street-map, see its credits.txt) and puts the player, places and a waypoint on it.
 * World to map: the full map is 4096 px wide and covers 9000 m; +y is north. */
window.NusaMap = (() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const T = (s) => NusaLang.t(s);
  const DIR = '../street-map/', W = 4096, H = 6144, K = W / 9000;
  const toMap = (x, y) => [(x + 4140) * K, (8400 - y) * K];
  const toWorld = (px, py) => [px / K - 4140, 8400 - py / K];
  // [tile size on the full map, file name]; picked by how much the screen can show.
  const LEVELS = [[2048, (r, c) => `${r}_${c}_preview.png`], [512, (r, c) => `street_512_${r}_${c}.png`], [256, (r, c) => `street_256_${r}_${c}.png`]];
  const MAX = 1.4, NEAR = 0.42;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const box = $('map'), world = $('mapWorld'), marks = $('mapMarks'), me = $('mapMe');
  const layers = LEVELS.map(() => { const d = document.createElement('div'); d.className = 'm-layer'; world.append(d); return d; });
  const tiles = new Map();
  let scale = 0.2, cx = W / 2, cy = H / 2, follow = true, full = false, shown = false, missing = false;
  let player = null, places = [], waypoint = null, options = {};

  const minScale = () => Math.max(box.clientWidth / W, box.clientHeight / H) * (full ? 0.55 : 1);
  function wanted() {
    const need = scale * (window.devicePixelRatio || 1);
    return need <= 0.3 ? 0 : need <= 0.62 ? 1 : 2;
  }
  function draw() {
    if (!shown || !box.clientWidth) return;
    const w = box.clientWidth, h = box.clientHeight;
    scale = clamp(scale, minScale(), MAX);
    if (follow && player) [cx, cy] = toMap(player.x, player.y);
    cx = clamp(cx, 0, W); cy = clamp(cy, 0, H);
    const ox = w / 2 - cx * scale, oy = h / 2 - cy * scale;
    world.style.transform = `translate3d(${ox}px,${oy}px,0) scale(${scale})`;
    const level = wanted();
    // The coarse layer stays underneath, so nothing flashes while tiles load.
    for (const l of level ? [0, level] : [0]) {
      const [size, name] = LEVELS[l];
      const c0 = Math.max(0, Math.floor(-ox / scale / size)), c1 = Math.min(W / size - 1, Math.floor((w - ox) / scale / size));
      const r0 = Math.max(0, Math.floor(-oy / scale / size)), r1 = Math.min(H / size - 1, Math.floor((h - oy) / scale / size));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const key = `${l}/${r}/${c}`;
        if (!tiles.has(key)) {
          const img = new Image(size, size);
          img.alt = ''; img.draggable = false; img.decoding = 'async';
          img.style.cssText = `left:${c * size}px;top:${r * size}px;width:${size}px;height:${size}px`;
          img.onerror = () => { img.remove(); if (l === 0) { missing = true; $('mapMissing').hidden = false; } };
          img.src = DIR + name(r, c);
          layers[l].append(img); tiles.set(key, img);
        }
        tiles.get(key).seen = Date.now();
      }
    }
    layers.forEach((d, l) => { d.hidden = l !== 0 && l !== level; });
    if (tiles.size > 90) prune();
    const at = (el, x, y) => { const [px, py] = toMap(x, y); el.style.transform = `translate3d(${ox + px * scale}px,${oy + py * scale}px,0)`; };
    for (const p of places) at(p.el, p.x, p.y);
    marks.classList.toggle('named', full && scale >= NEAR);
    $('mapPin').hidden = !waypoint;
    if (waypoint) at($('mapPin'), waypoint.x, waypoint.y);
    me.hidden = !player;
    if (player) { at(me, player.x, player.y); me.firstElementChild.style.transform = `rotate(${player.bearing}deg)`; }
    $('mapFind').hidden = !full || !player || follow;
  }
  function prune() {
    const old = [...tiles].filter(([k]) => !k.startsWith('0/')).sort((a, b) => a[1].seen - b[1].seen).slice(0, 40);
    for (const [k, img] of old) { img.remove(); tiles.delete(k); }
  }
  let queued = false;
  function redraw() { if (!queued && shown) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } }

  function zoom(factor, sx, sy) {
    const w = box.clientWidth, h = box.clientHeight, before = scale;
    sx = sx ?? w / 2; sy = sy ?? h / 2;
    const mx = cx + (sx - w / 2) / before, my = cy + (sy - h / 2) / before;
    scale = clamp(scale * factor, minScale(), MAX);
    if (!(follow && player)) { cx = mx - (sx - w / 2) / scale; cy = my - (sy - h / 2) / scale; }
    redraw();
  }

  // ---- Waypoint ----
  function label() {
    const near = waypoint && player ? `, ${T(`${NusaPlaces.distance(Math.hypot(waypoint.x - player.x, waypoint.y - player.y))} ke ${NusaPlaces.wind(bearingTo(waypoint)).toLowerCase()}`)}` : '';
    $('mapInfo').textContent = waypoint ? `${waypoint.name || NusaPlaces.area(waypoint.x, waypoint.y)}${near}` : T('Ketuk peta untuk memasang tanda tujuan.');
    $('mapClear').hidden = !waypoint;
  }
  const bearingTo = (p) => (Math.atan2(p.x - player.x, p.y - player.y) * 180 / Math.PI + 360) % 360;
  function mark(p) {
    waypoint = p;
    if (options.waypoint) options.waypoint(p);
    label(); redraw();
  }

  // ---- Fingers: one pans, two zoom, a tap opens the map or sets the waypoint ----
  const fingers = new Map();
  let moved = false, span = 0;
  box.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button,.m-bar')) return;
    try { box.setPointerCapture(e.pointerId); } catch (_) { /* synthetic */ }
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 1) moved = false; else { moved = true; span = spread(); }
  });
  const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; };
  box.addEventListener('pointermove', (e) => {
    const last = fingers.get(e.pointerId);
    if (!last) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    if (fingers.size === 1 && !moved && Math.hypot(dx, dy) < 6) return;
    moved = true;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (!full) return;
    follow = false;
    cx -= dx / scale / fingers.size; cy -= dy / scale / fingers.size;
    if (fingers.size === 2) {
      const now = spread(), [a, b] = [...fingers.values()], r = box.getBoundingClientRect();
      zoom(now / span, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top); span = now;
    }
    redraw();
  });
  const lift = (e) => {
    const was = fingers.delete(e.pointerId);
    if (!was || moved || fingers.size || e.type !== 'pointerup') return;
    if (!full) { if (options.open) options.open(); return; }
    const r = box.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    let hit = null, best = 26;
    for (const p of places) {
      const [px, py] = toMap(p.x, p.y), d = Math.hypot((px - cx) * scale + r.width / 2 - sx, (py - cy) * scale + r.height / 2 - sy);
      if (d < best) { best = d; hit = p; }
    }
    if (hit) { mark({ x: hit.x, y: hit.y, name: hit.label }); return; }
    const [x, y] = toWorld(cx + (sx - r.width / 2) / scale, cy + (sy - r.height / 2) / scale);
    mark({ x: Math.round(x), y: Math.round(y) });
  };
  box.addEventListener('pointerup', lift); box.addEventListener('pointercancel', lift);
  box.addEventListener('wheel', (e) => { if (!full) return; e.preventDefault(); const r = box.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  box.addEventListener('keydown', (e) => {
    if (e.target !== box) return;
    if (!full) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (options.open) options.open(); } return; }
    const step = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key];
    if (step) { e.preventDefault(); follow = false; cx += step[0] / scale; cy += step[1] / scale; redraw(); }
    else if (e.key === '+' || e.key === '=') zoom(1.4);
    else if (e.key === '-') zoom(1 / 1.4);
    else if (e.key === 'Enter') { const [x, y] = toWorld(cx, cy); mark({ x: Math.round(x), y: Math.round(y) }); }
  });
  $('mapIn').addEventListener('click', () => zoom(1.5));
  $('mapOut').addEventListener('click', () => zoom(1 / 1.5));
  $('mapFind').addEventListener('click', () => { follow = true; if (scale < NEAR) scale = NEAR; redraw(); });
  $('mapClear').addEventListener('click', () => mark(null));
  if (window.ResizeObserver) new ResizeObserver(redraw).observe(box);

  return {
    init(o) { options = o; label(); },
    get waypoint() { return waypoint; },
    get missing() { return missing; },
    bearingTo: () => (waypoint && player ? bearingTo(waypoint) : null),
    /** Small beside the list, or the whole screen. */
    show(on, big) {
      shown = on; if (!on) return;
      const grow = full !== big; full = big; follow = true;
      if (grow || !tiles.size) scale = big ? 0.5 : 0.32;
      box.setAttribute('aria-label', T(big ? 'Peta kota' : 'Peta kota, buka layar penuh'));
      label(); draw();
    },
    player(p) {
      player = p;
      if (waypoint && p && Math.hypot(waypoint.x - p.x, waypoint.y - p.y) < 20) mark(null);
      if (shown) { label(); redraw(); }
    },
    places(list) {
      places = (Array.isArray(list) ? list : []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).slice(0, 200).map((p) => {
        const el = document.createElement('div'), dot = document.createElement('i'), name = document.createElement('span');
        el.className = `m-place ${p.kind === 'shop' ? 'shop' : p.kind === 'zone' ? 'zone' : ''}`;
        name.textContent = p.label || ''; el.append(dot, name);
        return { x: p.x, y: p.y, label: p.label || '', el };
      });
      marks.replaceChildren(...places.map((p) => p.el));
      redraw();
    },
  };
})();
