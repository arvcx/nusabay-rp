/* Player-made HUD layout: move, resize and hide every .block.
 * Saved on the phone by native (`layout` message), with localStorage as the copy for
 * app builds that do not know that message. */
window.NusaLayout = (() => {
  'use strict';
  const KEY = 'nusabay.hud.v1';
  const MIN = 0.7, MAX = 1.6, EDGE = 4;
  const $ = (id) => document.getElementById(id);
  const T = (s) => window.NusaLang.t(s);
  const blocks = [...document.querySelectorAll('.block')];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  let layout = {}, before = '{}', picked = null, options = {}, editing = false;

  const num = (v, lo, hi, or) => (Number.isFinite(v) ? clamp(v, lo, hi) : or);
  function clean(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const el of blocks) {
      const p = raw[el.id];
      if (!p || typeof p !== 'object') continue;
      const q = { s: num(p.s, MIN, MAX, 1) };
      if ('lcr'.includes(p.h) && p.h && 'tcb'.includes(p.v) && p.v && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        Object.assign(q, { h: p.h, v: p.v, x: num(p.x, -3000, 3000, 0), y: num(p.y, -3000, 3000, 0) });
      }
      if (p.hide === true && !('keep' in el.dataset)) q.hide = true;
      if (p.hide === false && 'optin' in el.dataset) q.hide = false;
      out[el.id] = q;
    }
    return out;
  }

  /* A block hangs on its nearest edge, so money that grows a digit or a chat that gains
   * a line keeps its place, on every screen size. */
  /** Blocks marked data-optin stay hidden until the player turns them on. */
  const isOff = (el) => { const p = layout[el.id]; return 'optin' in el.dataset ? !(p && p.hide === false) : Boolean(p && p.hide); };
  function place(el) {
    const p = layout[el.id], st = el.style;
    st.left = st.right = st.top = st.bottom = st.translate = st.scale = st.transformOrigin = '';
    el.classList.toggle('moved', Boolean(p && p.h));
    el.classList.toggle('off', isOff(el));
    if (!p) return;
    if (p.s !== 1) st.scale = String(p.s);
    if (!p.h) { st.transformOrigin = p.s === 1 ? '' : naturalOrigin(el); return; }
    st.left = p.h === 'l' ? `${p.x}px` : p.h === 'c' ? `calc(50% + ${p.x}px)` : 'auto';
    st.right = p.h === 'r' ? `${p.x}px` : 'auto';
    st.top = p.v === 't' ? `${p.y}px` : p.v === 'c' ? `calc(50% + ${p.y}px)` : 'auto';
    st.bottom = p.v === 'b' ? `${p.y}px` : 'auto';
    st.translate = `${p.h === 'c' ? '-50%' : '0'} ${p.v === 'c' ? '-50%' : '0'}`;
    st.transformOrigin = `${{ l: '0', c: '50%', r: '100%' }[p.h]} ${{ t: '0', c: '50%', b: '100%' }[p.v]}`;
  }
  const side = (mid, size, names) => (mid < size / 3 ? names[0] : mid > size * 2 / 3 ? names[2] : names[1]);
  function naturalOrigin(el) {
    const r = el.getBoundingClientRect();
    if (!r.width) return '50% 50%';
    return `${{ l: '0', c: '50%', r: '100%' }[side(r.left + r.width / 2, innerWidth, 'lcr')]} ${{ t: '0', c: '50%', b: '100%' }[side(r.top + r.height / 2, innerHeight, 'tcb')]}`;
  }

  /** Pin `el` so its box starts at (left, top), kept on screen. */
  function pin(el, left, top) {
    const r = el.getBoundingClientRect();
    left = clamp(left, EDGE, Math.max(EDGE, innerWidth - r.width - EDGE));
    top = clamp(top, EDGE, Math.max(EDGE, innerHeight - r.height - EDGE));
    const cx = left + r.width / 2, cy = top + r.height / 2;
    const h = side(cx, innerWidth, 'lcr'), v = side(cy, innerHeight, 'tcb');
    const p = layout[el.id] || (layout[el.id] = { s: 1 });
    p.h = h; p.v = v;
    p.x = Math.round(h === 'l' ? left : h === 'r' ? innerWidth - left - r.width : cx - innerWidth / 2);
    p.y = Math.round(v === 't' ? top : v === 'b' ? innerHeight - top - r.height : cy - innerHeight / 2);
    place(el);
  }
  /** After a resize or rotation nothing may be stranded off screen. */
  function keepInside() {
    for (const el of blocks) {
      const p = layout[el.id];
      if (!p || !p.h || el.offsetParent === null) continue;
      const r = el.getBoundingClientRect();
      if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) {
        const saved = { ...p };
        pin(el, r.left, r.top);
        layout[el.id] = saved;      // only for this screen: do not overwrite the player's choice
      }
    }
  }
  function applyAll() { blocks.forEach(place); keepInside(); if (options.changed) options.changed(); }

  function store() {
    const text = JSON.stringify(layout);
    try { localStorage.setItem(KEY, text); } catch (_) { /* private storage may be off; native keeps it */ }
    if (options.save) options.save(layout);
  }
  function load() {
    try { layout = clean(JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (_) { layout = {}; }
    applyAll();
  }

  // ---- Editing ----
  const nameOf = (el) => el.dataset.name || el.id;
  function drawBar() {
    const p = picked && layout[picked.id], hidden = Boolean(picked && isOff(picked)), s = p ? p.s : 1;
    $('editName').textContent = picked ? nameOf(picked) : T('Sentuh satu bagian, lalu geser.');
    for (const b of $('editItem').querySelectorAll('button')) b.disabled = !picked;
    $('eSize').textContent = `${Math.round(s * 100)}%`;
    $('eSmaller').disabled = !picked || s <= MIN; $('eBigger').disabled = !picked || s >= MAX;
    $('eHide').textContent = T(hidden ? 'Tampilkan' : 'Sembunyikan');
    $('eHide').disabled = !picked || 'keep' in picked.dataset;
    $('eBack').disabled = !p;
  }
  function pick(el) {
    if (picked) picked.classList.remove('picked');
    picked = el;
    if (el) el.classList.add('picked');
    drawBar();
  }
  function resize(step) {
    if (!picked) return;
    const p = layout[picked.id] || (layout[picked.id] = { s: 1 });
    const a = picked.getBoundingClientRect();
    p.s = Math.round(clamp(p.s + step, MIN, MAX) * 10) / 10;
    place(picked);
    const b = picked.getBoundingClientRect();
    // Grow around the middle, then hang it on the nearest edge again.
    pin(picked, a.left + (a.width - b.width) / 2, a.top + (a.height - b.height) / 2);
    drawBar();
  }
  function drag(el, onMove, onEnd) {
    return (e) => {
      const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top, id = e.pointerId;
      let moved = false;
      const move = (m) => {
        if (m.pointerId !== id) return;
        // A tap only selects; it must not nudge the block.
        if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 5) return;
        moved = true; document.body.classList.toggle('dragging', el !== $('editBar'));
        onMove(m.clientX - dx, m.clientY - dy);
      };
      const end = (m) => {
        if (m.pointerId !== id) return;
        removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
        document.body.classList.remove('dragging'); if (onEnd) onEnd();
      };
      addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
    };
  }
  for (const el of blocks) {
    // Capture phase: while editing, the block's own button must not fire.
    el.addEventListener('pointerdown', (e) => {
      if (!editing) return;
      e.preventDefault(); e.stopImmediatePropagation(); pick(el);
      drag(el, (x, y) => pin(el, x, y), drawBar)(e);
    }, true);
    el.addEventListener('click', (e) => { if (editing) { e.preventDefault(); e.stopImmediatePropagation(); pick(el); } }, true);
  }
  $('editBar').addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const bar = $('editBar');
    drag(bar, (x, y) => {
      bar.style.translate = 'none';
      bar.style.left = `${clamp(x, EDGE, innerWidth - bar.offsetWidth - EDGE)}px`;
      bar.style.top = `${clamp(y, EDGE, innerHeight - bar.offsetHeight - EDGE)}px`;
    })(e);
  });
  $('eSmaller').addEventListener('click', () => resize(-0.1));
  $('eBigger').addEventListener('click', () => resize(0.1));
  $('eHide').addEventListener('click', () => {
    const p = layout[picked.id] || (layout[picked.id] = { s: 1 });
    if (isOff(picked)) p.hide = false; else p.hide = true;
    if ('optin' in picked.dataset ? p.hide === true : p.hide === false) delete p.hide;
    place(picked); drawBar();
  });
  $('eBack').addEventListener('click', () => { delete layout[picked.id]; place(picked); drawBar(); });
  $('eReset').addEventListener('click', () => { layout = {}; blocks.forEach(place); drawBar(); });
  $('eDone').addEventListener('click', () => close(true));
  addEventListener('keydown', (e) => {
    if (!editing) return;
    if (e.key === 'Escape') { close(false); return; }
    const step = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[e.key];
    if (!step || !picked) return;
    e.preventDefault();
    const r = picked.getBoundingClientRect();
    pin(picked, r.left + step[0], r.top + step[1]);
  });

  function open() {
    if (editing) return;
    editing = true; before = JSON.stringify(layout);
    document.body.classList.add('editing'); $('editor').hidden = false;
    $('editBar').style.cssText = '';
    if (options.samples) options.samples(true);
    applyAll(); pick(null);
  }
  /** Save, or put back what the player had. */
  function close(keep) {
    if (!editing) return;
    editing = false; pick(null);
    document.body.classList.remove('editing', 'dragging'); $('editor').hidden = true;
    if (keep) store(); else layout = clean(JSON.parse(before));
    if (options.samples) options.samples(false);
    applyAll();
  }
  addEventListener('resize', () => { if (!editing) requestAnimationFrame(applyAll); });

  return {
    open, close, load, keepInside, relabel: drawBar,
    /** Menu switches for single blocks (Info perangkat). */
    shown(id) { const el = $(id); return Boolean(el && !isOff(el)); },
    show(id, on) {
      const el = $(id); if (!el || editing) return;
      const p = layout[id] || (layout[id] = { s: 1 });
      p.hide = !on;
      if ('optin' in el.dataset ? p.hide === true : p.hide === false) delete p.hide;
      place(el); store(); if (options.changed) options.changed();
    },
    get editing() { return editing; },
    init(o) { options = o; load(); },
    /** Native's copy survives a cleared web cache, so it wins. */
    restore(raw) { if (editing) return; layout = clean(raw); try { localStorage.setItem(KEY, JSON.stringify(layout)); } catch (_) { /* as above */ } applyAll(); },
  };
})();
