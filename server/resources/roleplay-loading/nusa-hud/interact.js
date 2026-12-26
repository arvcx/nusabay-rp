/* Floating buttons over places in the world (a clothes rack, a barber chair).
 * The server lists the points near the player; native says where each one is on
 * screen. Hold a button until its ring fills to open the place; letting go early
 * does nothing. The server checks the distance again before anything opens. */
window.NusaPrompts = (() => {
  'use strict';
  const T = (s) => NusaLang.t(s);
  const ICON = {
    shirt: '<path d="M8.5 3 4 5.5 2.5 10l3 1.3V21h13v-9.7l3-1.3L20 5.5 15.5 3c-.6 1.7-2 2.7-3.5 2.7S9.1 4.7 8.5 3z"/>',
    scissors: '<path d="M6.5 3a3.5 3.5 0 1 0 2.9 5.5L11 10l-1.6 1.5A3.5 3.5 0 1 0 11 14l1-1 7.5 7.5H22L13.4 12 22 3.5h-2.5L12 11 10.9 9.9A3.5 3.5 0 0 0 6.5 3zm0 2a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm0 9a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z"/>',
    face: '<path d="M12 2.5a7.5 7.5 0 0 0-7.5 7.5c0 3 1.2 5.4 3 7.2V21.5h9v-4.3c1.8-1.8 3-4.2 3-7.2A7.5 7.5 0 0 0 12 2.5zM9 9.3a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6zm6 0a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6zM8.7 14h6.6a3.6 3.6 0 0 1-6.6 0z"/>',
    dot: '<circle cx="12" cy="12" r="5"/>',
  };
  let opt = null, layer = null;
  let known = {};          // id -> point from the server
  let sentKey = '';
  const buttons = {};      // id -> {el, hold}

  /** From each /hud reply: the points within ~30 m. Native only needs id and position. */
  function points(list) {
    known = {};
    for (const p of Array.isArray(list) ? list : []) if (p && typeof p.id === 'string' && Array.isArray(p.at)) known[p.id] = p;
    const key = Object.keys(known).sort().join(',');
    if (key !== sentKey) {
      sentKey = key;
      opt.send({ type: 'promptPoints', points: Object.values(known).map((p) => ({ id: p.id, at: p.at })) });
    }
    for (const id of Object.keys(buttons)) if (!known[id]) drop(id);
  }

  function drop(id) {
    const b = buttons[id];
    if (!b) return;
    cancel(b);
    b.el.remove();
    delete buttons[id];
  }

  function build(p) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'prompt';
    el.innerHTML = `<span class="prompt-ring"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[p.icon] || ICON.dot}</svg></span><span class="prompt-text"></span>`;
    el.setAttribute('aria-label', `${T('Tahan untuk membuka')}: ${T(p.label)}`);
    const b = { el, id: p.id, hold: null };
    const start = (e) => {
      if (!el.classList.contains('near') || b.hold) return;
      e.preventDefault();
      if (e.pointerId != null && el.setPointerCapture) el.setPointerCapture(e.pointerId);
      const need = Math.max(250, Math.min(3000, Number(p.holdMs) || 600));
      const began = performance.now();
      b.hold = { raf: 0 };
      const step = () => {
        const done = Math.min(1, (performance.now() - began) / need);
        el.style.setProperty('--held', String(done));
        if (done >= 1) { finish(b); return; }
        b.hold.raf = requestAnimationFrame(step);
      };
      b.hold.raf = requestAnimationFrame(step);
    };
    el.addEventListener('pointerdown', start);
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => cancel(b));
    // Keyboard: holding Enter or Space works the same way.
    el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) start(e); });
    el.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') cancel(b); });
    layer.append(el);
    return b;
  }

  function cancel(b) {
    if (!b.hold) return;
    cancelAnimationFrame(b.hold.raf);
    b.hold = null;
    b.el.style.setProperty('--held', '0');
  }

  async function finish(b) {
    b.hold = null;
    b.el.classList.add('busy');
    const res = await opt.request('interact.open', { point: b.id });
    b.el.classList.remove('busy');
    b.el.style.setProperty('--held', '0');
    if (!res || res.ok === false) { opt.toast((res && res.error) || 'Tempat ini belum bisa dibuka.', true); return; }
    opt.opened(res);
  }

  /** From native, ~20 times a second: [{id, x, y, distance}] with x and y in 0...1. */
  function draw(list) {
    const seen = new Set();
    for (const s of Array.isArray(list) ? list : []) {
      const p = known[s.id];
      if (!p || !Number.isFinite(s.x) || !Number.isFinite(s.y)) continue;
      seen.add(s.id);
      const b = buttons[s.id] || (buttons[s.id] = build(p));
      const near = s.distance <= (Number(p.reach) || 4);
      if (b.el.classList.contains('near') !== near) {
        b.el.classList.toggle('near', near);
        if (!near) cancel(b);
      }
      b.el.querySelector('.prompt-text').textContent = near ? `${T('Tahan')} · ${T(p.label)}` : T(p.label);
      b.el.style.translate = `${Math.round(s.x * innerWidth)}px ${Math.round(s.y * innerHeight)}px`;
    }
    for (const id of Object.keys(buttons)) if (!seen.has(id)) drop(id);
    opt.changed();
  }

  function clear() { for (const id of Object.keys(buttons)) drop(id); opt.changed(); }

  function init(options) {
    opt = options;
    layer = document.getElementById('prompts');
  }

  return { init, points, draw, clear };
})();
