/* The city's menu: map, game settings, work, bag.
 * Every setting is the game's own: native reads the engine's live value, writes the new
 * one, and answers with what the engine now holds, so this page never shows a guess. */
window.NusaMenu = (() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const T = (s) => NusaLang.t(s);
  const menu = $('menu');
  let options = {}, view = 'home', page = '', isOpen = false;
  let values = null, can = false, asked = 0;          // values: what native last reported

  // ---- Settings ----
  const Q3 = ['Normal', 'Tinggi', 'Sangat tinggi'], Q4 = ['Normal', 'Tinggi', 'Sangat tinggi', 'Ultra'];
  const pct = (v) => `${Math.round(v * 100)}%`, ten = (v) => String(Math.round(v * 10));
  const METRES = [250, 350, 450, 600, 800, 1000, 1500, 2000, 3000, 5000, 0];
  // key, name, then choices [value, label] | toggle | slider {min,max,step,show}
  const pick = (labels, from = 0) => labels.map((l, i) => [i + from, l]);
  const slide = (min, max, step, show) => ({ min, max, step, show });
  const PRESET = ['gfx.shadow', 'gfx.reflection', 'gfx.water', 'gfx.postfx', 'gfx.soft', 'gfx.ssao', 'gfx.aniso', 'gfx.density', 'gfx.variety', 'gfx.distscale'];
  const PRESETS = [
    ['Rendah', [0, 0, 0, 0, 0, 0, 0, 0.3, 0.3, 0]], ['Sedang', [1, 1, 1, 1, 1, 1, 4, 0.5, 0.5, 0.3]],
    ['Tinggi', [2, 2, 2, 2, 2, 2, 8, 0.8, 0.8, 0.7]], ['Ultra', [3, 3, 2, 3, 3, 2, 16, 1, 1, 1]],
  ];
  const PAGES = {
    graphics: ['Grafis', [
      ['', [
        ['preset', 'Kualitas keseluruhan', 'preset'],
        ['draw', 'Jarak pandang', METRES.map((m) => [m, m ? NusaPlaces.distance(m) : 'Penuh'])],
        ['fps', 'Tampilkan FPS', true],
      ]],
      ['Cahaya dan bayangan', [
        ['gfx.shadow', 'Bayangan', pick(['Rendah', 'Normal', 'Tinggi', 'Sangat tinggi'])],
        ['gfx.soft', 'Kelembutan bayangan', pick(['Tajam', 'Lembut', 'Lebih lembut', 'Paling lembut'])],
        ['gfx.longshadow', 'Bayangan panjang', true],
        ['gfx.ssao', 'Bayangan sudut (AO)', pick(['Mati', 'Normal', 'Tinggi'])],
        ['gfx.reflection', 'Pantulan', pick(Q4)],
        ['gfx.water', 'Air', pick(Q3)],
      ]],
      ['Gambar', [
        ['gfx.postfx', 'Efek kamera', pick(Q4)],
        ['gfx.fxaa', 'Haluskan tepi (FXAA)', true],
        ['gfx.aniso', 'Ketajaman tekstur miring', [[0, 'Mati'], [2, 'x2'], [4, 'x4'], [8, 'x8'], [16, 'x16']]],
        ['gfx.tess', 'Tesselasi', pick(['Mati', 'Normal', 'Tinggi', 'Sangat tinggi'])],
        ['gfx.dof', 'Latar kabur (DoF)', true],
        ['gfx.blur', 'Blur gerak', slide(0, 1, 0.1, ten)],
      ]],
      ['Isi kota', [
        ['gfx.density', 'Kepadatan kota', slide(0, 1, 0.1, ten)],
        ['gfx.variety', 'Ragam warga dan mobil', slide(0, 1, 0.1, ten)],
        ['gfx.distscale', 'Detail jarak jauh', slide(0, 1, 0.1, ten)],
        ['gfx.maxlod', 'Detail jarak ekstra', slide(0, 1, 0.1, ten)],
        ['gfx.hdstream', 'Tekstur HD saat terbang', true],
      ]],
      ['Berlaku setelah game dibuka lagi', [
        ['gfx.texture', 'Tekstur', pick(Q3)],
        ['gfx.shader', 'Shader', pick(Q3)],
        ['gfx.particles', 'Partikel', pick(Q3)],
        ['gfx.grass', 'Rumput', pick(Q4)],
      ]],
    ]],
    general: ['Umum', [
      ['', [['language', 'Bahasa', 'language']]],
      ['Layar', [
        ['perf', 'Info perangkat', 'perf'],
        ['pref.gamma', 'Kecerahan', slide(0, 30, 1, String)],
        ['pref.radar', 'Radar', true],
        ['pref.gps', 'Rute GPS', true],
      ]],
      ['Suara', [
        ['pref.sfx', 'Efek suara', slide(0, 10, 1, String)],
        ['pref.music', 'Musik dan radio', slide(0, 10, 1, String)],
        ['voice', 'Jarak bicara', 'voice'],
      ]],
    ]],
    controls: ['Kontrol', [
      ['', [
        ['touch.look', 'Kecepatan kamera', slide(0.3, 3, 0.1, pct)],
        ['touch.opacity', 'Kepekatan tombol', slide(0.2, 1, 0.05, pct)],
        ['touch.sprint', 'Lari', [[0, 'Tahan'], [1, 'Ketuk'], [2, 'Otomatis']]],
        ['touch.static', 'Analog tetap di tempat', true],
        ['touch.slideaim', 'Geser tombol tembak untuk membidik', true],
      ]],
      ['Kendaraan', [
        ['touch.steer', 'Setir', [[0, 'Analog'], [1, 'Panah']]],
        ['touch.gyro', 'Setir dengan memiringkan HP', true],
      ]],
      ['', [
        ['touch.vibrate', 'Getar', true],
        ['pad', 'Posisi dan ukuran tombol', 'pad'],
      ]],
    ]],
  };

  const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const same = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;
  function set(patch) {
    Object.assign(values, patch);
    options.send({ type: 'set', values: patch });
    drawValues();
  }
  let slow = null, held = {};
  /** A slider reports many values; the engine only needs the resting ones. */
  function setSoon(key, v) {
    values[key] = v; held[key] = v;
    clearTimeout(slow); slow = setTimeout(() => { const p = held; held = {}; set(p); }, 220);
  }
  const drawers = [];
  function drawValues() { for (const d of drawers) d(); }

  function stepper(label, count, index, text, onPick) {
    const box = make('div', 'step'), prev = make('button'), out = make('output'), next = make('button');
    prev.type = next.type = 'button';
    prev.innerHTML = icon('i-back'); next.innerHTML = icon('i-next');
    prev.setAttribute('aria-label', `${label}: ${T('sebelumnya')}`); next.setAttribute('aria-label', `${label}: ${T('berikutnya')}`);
    prev.addEventListener('click', () => onPick(Math.max(0, index() - 1)));
    next.addEventListener('click', () => onPick(Math.min(count - 1, index() + 1)));
    box.append(prev, out, next);
    drawers.push(() => { const i = index(); out.textContent = text(i); prev.disabled = i === 0; next.disabled = i >= count - 1; });
    return box;
  }
  function control(key, label, kind) {
    if (kind === 'language') {
      const codes = NusaLang.codes;
      return stepper(label, codes.length, () => codes.indexOf(NusaLang.code), (i) => NusaLang.names[codes[i]], (i) => options.language(codes[i]));
    }
    if (kind === 'voice') return stepper(label, 3, () => options.voice.index(), (i) => T(options.voice.name(i)), (i) => { options.voice.pick(i); drawValues(); });
    if (kind === 'perf') {
      const b = make('button', 'toggle'); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-label', label);
      b.addEventListener('click', () => { NusaLayout.show('perf', !NusaLayout.shown('perf')); drawValues(); });
      drawers.push(() => b.setAttribute('aria-checked', String(NusaLayout.shown('perf'))));
      return b;
    }
    if (kind === 'pad') { const b = make('button', 'act', T('Atur')); b.type = 'button'; b.addEventListener('click', options.editPad); return b; }
    if (kind === 'preset') {
      const now = () => PRESETS.findIndex(([, set]) => PRESET.every((k, i) => values[k] === undefined || same(values[k], set[i])));
      return stepper(label, PRESETS.length, () => { const i = now(); return i < 0 ? 1 : i; }, () => { const i = now(); return T(i < 0 ? 'Kustom' : PRESETS[i][0]); },
        (i) => { const p = {}; PRESET.forEach((k, n) => { if (values[k] !== undefined) p[k] = PRESETS[i][1][n]; }); set(p); });
    }
    if (kind === true) {
      const b = make('button', 'toggle'); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-label', label);
      b.addEventListener('click', () => set({ [key]: Number(values[key]) ? 0 : 1 }));
      drawers.push(() => b.setAttribute('aria-checked', String(Boolean(Number(values[key])))));
      return b;
    }
    if (Array.isArray(kind)) {
      // The engine may hold a value between two choices; show the closest one.
      const index = () => kind.reduce((best, [v], i) => (dist(v) < dist(kind[best][0]) ? i : best), 0);
      const far = (v) => (key === 'draw' && !Number(v) ? 1e6 : Number(v)), dist = (v) => Math.abs(far(v) - far(values[key]));
      return stepper(label, kind.length, index, (i) => T(kind[i][1]), (i) => set({ [key]: kind[i][0] }));
    }
    const box = make('div', 'slide'), input = make('input'), out = make('output');
    Object.assign(input, { type: 'range', min: kind.min, max: kind.max, step: kind.step });
    input.setAttribute('aria-label', label);
    const paint = () => { input.style.setProperty('--fill', `${((input.value - kind.min) / (kind.max - kind.min)) * 100}%`); out.textContent = kind.show(Number(input.value)); input.setAttribute('aria-valuetext', out.textContent); };
    input.addEventListener('input', () => { paint(); setSoon(key, Number(input.value)); });
    drawers.push(() => { input.value = String(values[key]); paint(); });
    box.append(input, out); return box;
  }
  const LOCAL = new Set(['language', 'voice', 'pad', 'preset', 'perf']);
  function drawSettings() {
    const host = document.querySelector('[data-page=settings]'), keep = $('page').scrollTop;
    host.replaceChildren(); drawers.length = 0;
    let absent = 0;
    for (const [title, rows] of PAGES[page][1]) {
      const list = rows.filter(([key, , kind]) => {
        if (key === 'pad') return options.canPad();
        if (key === 'perf') return options.canPerf();
        if (key === 'preset') return values && PRESET.some((k) => k in values);
        if (LOCAL.has(key)) return true;
        const has = Boolean(values && key in values); if (!has) absent++; return has;
      });
      if (!list.length) continue;
      if (title) host.append(make('h2', '', T(title)));
      for (const [key, name, kind] of list) {
        const row = make('div', 'row'), p = make('p'), label = T(name);
        p.append(make('b', '', label)); row.append(p, control(key, label, kind)); host.append(row);
      }
    }
    if (absent) host.append(make('p', 'empty', T(!can ? 'Setelan game hanya bisa diubah di aplikasi NusaBay versi terbaru.'
      : values ? 'Sebagian setelan belum bisa dibaca dari game.' : asked && Date.now() - asked > 4000 ? 'Setelan game gagal dibaca. Tutup menu lalu buka lagi setelah karaktermu masuk kota.' : 'Membaca setelan dari game...')));
    drawValues();
    $('page').scrollTop = keep;
  }

  // ---- Home ----
  const HOME = [
    ['Lanjut bermain', () => close(), () => ''],
    // Only for a character without saved looks: opens the game's own creator.
    ['Buat penampilan', () => { close(); options.send({ type: 'creator' }); }, () => T('Wajah, rambut, warna kulit'), () => options.canCreator()],
    ['Peta', () => go('map'), () => ''],
    ['Grafis', () => go('live', 'graphics'), () => { if (!values) return ''; const p = PRESETS.find(([, s]) => PRESET.every((k, i) => values[k] === undefined || same(values[k], s[i]))); return PRESET.some((k) => k in values) ? T(p ? p[0] : 'Kustom') : ''; }],
    ['Umum', () => go('live', 'general'), () => NusaLang.names[NusaLang.code]],
    ['Kontrol', () => go('live', 'controls'), () => ''],
    ['Pekerjaan', () => go('page', 'jobs'), () => options.summary('jobs')],
    ['Tas dan toko', () => go('page', 'bag'), () => options.summary('bag')],
    ['Atur HUD', () => { close(); options.editHud(); }, () => ''],
  ];
  const homeNotes = HOME.map(([name, run]) => {
    const li = make('li'), b = make('button'), title = make('span'), small = make('small');
    b.type = 'button'; b.append(title, small); b.addEventListener('click', run); li.append(b); $('menuList').append(li);
    return { name, title, small, li };
  });
  function drawHome() { homeNotes.forEach((h, i) => { h.title.textContent = T(h.name); h.small.textContent = HOME[i][2]() || ''; h.li.hidden = Boolean(HOME[i][3] && !HOME[i][3]()); }); }

  function go(next, which) {
    view = next; page = which || '';
    menu.dataset.view = view;
    const inPage = view === 'live' || view === 'page';
    $('menuList').hidden = view !== 'home'; $('page').hidden = !inPage;
    for (const d of $('page').children) d.classList.toggle('on', inPage && d.dataset.page === (view === 'live' ? 'settings' : page));
    $('menuTitle').textContent = T(view === 'live' ? PAGES[page][0] : { jobs: 'Pekerjaan', bag: 'Tas dan toko' }[page] || 'Menu');
    NusaMap.show(isOpen && view !== 'live', view === 'map');
    if (view === 'live') { ask(); drawSettings(); }
    if (view === 'home') drawHome();
    if (inPage) { $('page').scrollTop = 0; $('page').focus({ preventScroll: true }); }
    if (isOpen) options.opened(page);
    options.changed();
  }
  function ask() {
    if (!can) return;
    asked = Date.now(); options.send({ type: 'settings' });
    if (!values) setTimeout(() => { if (!values && view === 'live') drawSettings(); }, 4200);
  }
  function open(at) {
    if (isOpen) return;
    isOpen = true; menu.hidden = false; document.body.classList.add('reading');
    ask(); go(at === 'map' ? 'map' : 'home');
    (at === 'map' ? $('mapBack') : $('menuList').querySelector('button')).focus({ preventScroll: true });
  }
  function close() {
    if (!isOpen) return;
    isOpen = false; menu.hidden = true; document.body.classList.remove('reading');
    NusaMap.show(false); options.changed(); options.closed();
  }
  const back = () => (view === 'home' ? close() : go('home'));
  $('menuBack').addEventListener('click', back);
  $('mapBack').addEventListener('click', back);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen) { e.preventDefault(); back(); } });

  $('liveNote').hidden = true;
  return {
    init(o) { options = o; NusaMap.init({ open: () => go('map'), waypoint: o.waypoint }); drawHome(); },
    open, close, ask,
    get isOpen() { return isOpen; },
    /** Native can change the game's settings in this app build. */
    allow(on) { can = Boolean(on); $('liveNote').hidden = !can; if (isOpen && view === 'live') drawSettings(); },
    /** What the engine holds now. */
    values(v) {
      if (!v || typeof v !== 'object') return;
      const first = !values || Object.keys(v).some((k) => !(k in values));
      values = Object.assign(values || {}, v, held);
      if (!isOpen) return;
      if (view === 'live') { if (first) drawSettings(); else drawValues(); } else if (view === 'home') drawHome();
    },
    refresh() { if (isOpen) { if (view === 'home') drawHome(); } },
    relabel() { drawHome(); if (isOpen) go(view, page); },
  };
})();
