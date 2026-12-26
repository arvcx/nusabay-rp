/* Appearance editor. The game shows the character on the left; this panel changes
 * it live. Nothing is final until the server saves it: the first look is free, a
 * shop charges for what changed (server/pedlook.py decides, this page only shows). */
window.NusaEditor = (() => {
  'use strict';
  const T = (s) => NusaLang.t(s);
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const money = (n) => Math.round(Number(n) || 0).toLocaleString('id-ID');

  const TABS = { parents: 'Orang tua', face: 'Wajah', skin: 'Kulit', hair: 'Rambut', makeup: 'Riasan', clothes: 'Baju', props: 'Aksesoris' };
  const MODE_TABS = {
    create: ['parents', 'face', 'skin', 'hair', 'makeup', 'clothes', 'props'],
    clothing: ['clothes', 'props'], barber: ['hair', 'makeup'], surgeon: ['parents', 'face', 'skin'],
  };
  const FEATURES = ['Lebar hidung', 'Tinggi ujung hidung', 'Panjang ujung hidung', 'Tinggi batang hidung', 'Turun ujung hidung',
    'Lengkung batang hidung', 'Tinggi alis', 'Maju alis', 'Tinggi tulang pipi', 'Lebar tulang pipi', 'Lebar pipi', 'Bukaan mata',
    'Tebal bibir', 'Lebar rahang', 'Panjang rahang', 'Turun dagu', 'Panjang dagu', 'Lebar dagu', 'Belahan dagu', 'Tebal leher'];
  const OVERLAY = { 0: 'Noda', 1: 'Jenggot', 2: 'Alis', 3: 'Penuaan', 4: 'Riasan mata', 5: 'Perona pipi', 6: 'Warna kulit wajah',
    7: 'Bekas matahari', 8: 'Lipstik', 9: 'Tahi lalat dan bintik', 10: 'Bulu dada', 11: 'Noda badan', 12: 'Noda badan bawah' };
  const COLOURED = new Set([1, 2, 5, 8, 10]);
  const TAB_OVERLAYS = { skin: [0, 3, 6, 7, 9, 11, 12], hair: [1, 2, 10], makeup: [4, 5, 8] };
  const CLOTHES = [[11, 'Atasan'], [8, 'Kaos dalam'], [3, 'Lengan'], [4, 'Celana'], [6, 'Sepatu'], [7, 'Kalung dan dasi'], [5, 'Tas'], [1, 'Masker']];
  const PROPS = [[0, 'Topi'], [1, 'Kacamata'], [2, 'Anting'], [6, 'Jam'], [7, 'Gelang']];
  const HAIR_OVERLAYS = new Set([1, 2, 4, 5, 8, 10]);
  // Until the game answers, assume generous limits; the server bounds them anyway.
  const GUESS = { component: 200, hair: 80, prop: 60, texture: 16, overlay: 30, colors: 64 };

  let opt = null, root = null, list = null, tabsEl = null, totalEl = null, saveBtn = null, noteEl = null;
  let isOpen = false, mode = null, tab = '', busy = false, view = 'body';
  let saved = null, work = null, prices = null, counts = null;
  const textures = {}, texRows = {};
  let previewTimer = 0, lastPreview = '';
  let qseq = 0; const waiting = new Map();

  // ---------------- native questions ----------------
  function ask(kind, args) {
    return new Promise((resolve) => {
      const id = ++qseq;
      const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, 4000);
      waiting.set(id, (r) => { clearTimeout(timer); resolve(r); });
      if (!opt.send({ type: 'lookQuery', id, kind, args: args || {} })) { clearTimeout(timer); waiting.delete(id); resolve(null); }
    });
  }
  function reply(id, r) { const f = waiting.get(id); if (f) { waiting.delete(id); f(r); } }

  const limit = (kind, key) => {
    if (kind === 'hair') return counts?.components?.['2'] || GUESS.hair;
    if (kind === 'component') return counts?.components?.[String(key)] || GUESS.component;
    if (kind === 'prop') return counts?.props?.[String(key)] || GUESS.prop;
    if (kind === 'overlay') return counts?.overlays?.[String(key)] || GUESS.overlay;
    return counts?.hairColors || GUESS.colors;
  };
  const texKey = (prop, part, drawable) => `${prop ? 'p' : 'c'}${part}:${drawable}`;
  async function askTextures(prop, part, drawable) {
    const key = texKey(prop, part, drawable);
    if (drawable < 0 || textures[key] != null) return;
    const r = await ask('textures', { part, drawable, prop });
    if (!r || !Number.isFinite(r.count)) return;
    textures[key] = Math.max(1, r.count);
    const row = texRows[`${prop ? 'p' : 'c'}${part}`];
    if (row) row.refresh();
  }
  async function askCounts() {
    const r = await ask('counts');
    if (r && r.components) { counts = r; if (isOpen) draw(); }
  }

  // ---------------- prices (the server checks the same rules) ----------------
  function quote() {
    if (!saved || !work || mode.kind === 'create') return { total: 0, lines: [] };
    const p = prices || {}, lines = [];
    if (mode.kind === 'surgeon') {
      const changed = !same(saved.headBlend, work.headBlend) || !same(saved.face, work.face) || saved.eyes !== work.eyes
        || TAB_OVERLAYS.skin.some((i) => !same(saved.overlays[i], work.overlays[i]));
      return changed ? { total: p.surgery || 0, lines: [T('Operasi wajah')] } : { total: 0, lines: [] };
    }
    if (mode.kind === 'clothing') {
      for (const [c, name] of CLOTHES) if (!same(saved.components[c], work.components[c])) lines.push([T(name), (p.components || {})[c] ?? 30]);
      for (const [i, name] of PROPS) if (!same(saved.props[i], work.props[i])) lines.push([T(name), (p.props || {})[i] ?? 30]);
    }
    if (mode.kind === 'barber') {
      if (saved.hair.style !== work.hair.style) lines.push([T('Potong rambut'), p.hairStyle || 0]);
      if (saved.hair.color !== work.hair.color || saved.hair.highlight !== work.hair.highlight) lines.push([T('Warna rambut'), p.hairColour || 0]);
      for (const i of HAIR_OVERLAYS) if (!same(saved.overlays[i], work.overlays[i])) lines.push([T(OVERLAY[i]), p.overlay || 0]);
    }
    return { total: lines.reduce((n, l) => n + l[1], 0), lines: lines.map((l) => l[0]) };
  }

  function changed() {
    paintFooter();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      const text = JSON.stringify(work);
      if (text !== lastPreview) { lastPreview = text; opt.send({ type: 'look', look: work }); }
    }, 90);
  }

  function paintFooter() {
    const q = quote();
    const dirty = !same(saved, work);
    if (mode.kind === 'create') {
      totalEl.textContent = T('Gratis, sekali untuk karakter ini');
      saveBtn.textContent = T('Simpan penampilan');
      saveBtn.disabled = busy;
    } else {
      totalEl.textContent = dirty ? `${T('Total')} $${money(q.total)}${q.lines.length ? ' · ' + q.lines.join(', ') : ''}` : T('Coba dulu, bayar saat disimpan.');
      saveBtn.textContent = dirty ? `${T('Bayar')} $${money(q.total)}` : T('Bayar');
      saveBtn.disabled = busy || !dirty;
    }
  }

  // ---------------- rows ----------------
  function row(label, ...controls) {
    const li = make('li', 'le-row');
    const head = make('div', 'le-head');
    head.append(make('b', '', T(label)));
    li.append(head, ...controls);
    return { li, head };
  }

  /** A whole-number choice: a slider for speed and arrows for one step. */
  function pick({ label, min, max, get, set, text, onSet }) {
    const out = make('output');
    const range = make('input');
    range.type = 'range'; range.step = '1';
    range.setAttribute('aria-label', T(label));
    const prev = make('button', 'le-step'), next = make('button', 'le-step');
    prev.type = next.type = 'button';
    prev.innerHTML = icon('i-back'); next.innerHTML = icon('i-next');
    prev.setAttribute('aria-label', `${T(label)}: ${T('sebelumnya')}`);
    next.setAttribute('aria-label', `${T(label)}: ${T('berikutnya')}`);
    let top = max();
    const paint = () => {
      const v = get();
      top = Math.max(min, max());
      range.min = String(min); range.max = String(top); range.value = String(v);
      range.style.setProperty('--fill', `${top > min ? ((v - min) / (top - min)) * 100 : 0}%`);
      out.textContent = text ? text(v, top) : `${v - min + 1} / ${top - min + 1}`;
      range.setAttribute('aria-valuetext', out.textContent);
      prev.disabled = v <= min; next.disabled = v >= top;
    };
    const put = (v) => { v = Math.max(min, Math.min(top, v)); if (v === get()) return; set(v); paint(); changed(); if (onSet) onSet(v); };
    range.addEventListener('input', () => put(Number(range.value)));
    prev.addEventListener('click', () => put(get() - 1));
    next.addEventListener('click', () => put(get() + 1));
    const line = make('div', 'le-pick');
    line.append(prev, range, next);
    const r = row(label, line);
    r.head.append(out);
    paint();
    return { li: r.li, refresh: paint };
  }

  /** A share or a shape, shown in percent. */
  function slide({ label, min, max, get, set, text }) {
    const out = make('output');
    const range = make('input');
    Object.assign(range, { type: 'range', min: String(min), max: String(max), step: '0.02' });
    range.setAttribute('aria-label', T(label));
    const paint = () => {
      const v = get();
      range.value = String(v);
      range.style.setProperty('--fill', `${((v - min) / (max - min)) * 100}%`);
      out.textContent = text(v);
      range.setAttribute('aria-valuetext', out.textContent);
    };
    range.addEventListener('input', () => { set(Math.round(Number(range.value) * 100) / 100); paint(); changed(); });
    const r = row(label, range);
    r.li.classList.add('le-slide');
    r.head.append(out);
    paint();
    return r.li;
  }

  const pct = (v) => `${Math.round(v * 100)}%`;
  const signed = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;

  function wear(kind, part, label) {
    const prop = kind === 'prop';
    const store = prop ? work.props : work.components;
    const minDrawable = prop ? -1 : 0;
    const items = [];
    const tex = pick({
      label: `${T(label)}: ${T('warna')}`, min: 0,
      max: () => (textures[texKey(prop, part, store[part][0])] || GUESS.texture) - 1,
      get: () => store[part][1], set: (v) => { store[part][1] = v; },
      text: (v, top) => (store[part][0] < 0 ? T('Tidak ada') : `${v + 1} / ${top + 1}`),
    });
    texRows[`${prop ? 'p' : 'c'}${part}`] = tex;
    items.push(pick({
      label, min: minDrawable, max: () => limit(kind, part) - 1,
      get: () => store[part][0], set: (v) => { store[part][0] = v; store[part][1] = 0; },
      text: (v, top) => (v < 0 ? T('Tidak ada') : `${v + 1} / ${top + 1}`),
      onSet: (v) => { tex.refresh(); askTextures(prop, part, v); },
    }).li, tex.li);
    askTextures(prop, part, store[part][0]);
    return items;
  }

  function overlayRows(i) {
    const o = work.overlays[i];
    const items = [pick({
      label: OVERLAY[i], min: -1, max: () => limit('overlay', i) - 1,
      get: () => o.index, set: (v) => { o.index = v; },
      text: (v, top) => (v < 0 ? T('Tidak ada') : `${v + 1} / ${top + 1}`),
    }).li, slide({ label: `${T(OVERLAY[i])}: ${T('tebal')}`, min: 0, max: 1, get: () => o.opacity, set: (v) => { o.opacity = v; }, text: pct })];
    if (COLOURED.has(i)) {
      items.push(pick({ label: `${T(OVERLAY[i])}: ${T('warna')}`, min: 0, max: () => limit('colors') - 1, get: () => o.color, set: (v) => { o.color = v; } }).li);
    }
    return items;
  }

  function modelRow() {
    const box = make('div', 'le-seg');
    box.setAttribute('role', 'radiogroup');
    box.setAttribute('aria-label', T('Jenis kelamin'));
    for (const [model, name] of [['mp_m_freemode_01', 'Laki-laki'], ['mp_f_freemode_01', 'Perempuan']]) {
      const b = make('button', '', T(name));
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(work.model === model));
      b.addEventListener('click', () => {
        if (work.model === model) return;
        const male = model === 'mp_m_freemode_01';
        work.model = model;
        // Clothes numbers mean different things on the other body; start it plain.
        for (const c of Object.keys(work.components)) work.components[c] = [0, 0];
        work.components['8'] = [male ? 15 : 14, 0];
        work.components['6'] = [male ? 1 : 3, 0];
        work.components['3'] = [15, 0];
        for (const p of Object.keys(work.props)) work.props[p] = [-1, 0];
        work.hair.style = 0;
        if (!male) work.overlays['1'].index = -1;
        for (const k of Object.keys(textures)) delete textures[k];
        counts = null;
        changed(); draw();
        // The game swaps the body over a few frames before it can count items.
        setTimeout(askCounts, 1500);
      });
      box.append(b);
    }
    const r = row('Tubuh', box);
    return r.li;
  }

  // ---------------- tabs ----------------
  function draw() {
    list.textContent = '';
    for (const k of Object.keys(texRows)) delete texRows[k];
    const add = (...items) => list.append(...items.flat());
    if (tab === 'parents') {
      if (mode.kind === 'create') add(modelRow());
      const hb = work.headBlend;
      add(pick({ label: 'Wajah ibu', min: 0, max: () => 45, get: () => hb.mother, set: (v) => { hb.mother = v; } }).li,
        pick({ label: 'Wajah ayah', min: 0, max: () => 45, get: () => hb.father, set: (v) => { hb.father = v; } }).li,
        slide({ label: 'Mirip ayah', min: 0, max: 1, get: () => hb.mix, set: (v) => { hb.mix = v; }, text: pct }),
        slide({ label: 'Warna kulit', min: 0, max: 1, get: () => hb.skin, set: (v) => { hb.skin = v; }, text: pct }));
    } else if (tab === 'face') {
      add(pick({ label: 'Warna mata', min: 0, max: () => 31, get: () => work.eyes, set: (v) => { work.eyes = v; } }).li);
      FEATURES.forEach((name, i) => add(slide({ label: name, min: -1, max: 1, get: () => work.face[i], set: (v) => { work.face[i] = v; }, text: signed })));
    } else if (tab === 'hair') {
      const h = work.hair;
      add(pick({ label: 'Gaya rambut', min: 0, max: () => limit('hair') - 1, get: () => h.style, set: (v) => { h.style = v; } }).li,
        pick({ label: 'Warna rambut', min: 0, max: () => limit('colors') - 1, get: () => h.color, set: (v) => { h.color = v; } }).li,
        pick({ label: 'Warna sorotan', min: 0, max: () => limit('colors') - 1, get: () => h.highlight, set: (v) => { h.highlight = v; } }).li);
      for (const i of TAB_OVERLAYS.hair) add(overlayRows(i));
    } else if (tab === 'makeup' || tab === 'skin') {
      for (const i of TAB_OVERLAYS[tab]) add(overlayRows(i));
    } else if (tab === 'clothes') {
      for (const [c, name] of CLOTHES) add(wear('component', c, name));
    } else if (tab === 'props') {
      for (const [i, name] of PROPS) add(wear('prop', i, name));
    }
    for (const b of tabsEl.children) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    list.scrollTop = 0;
  }

  function setTab(name) { tab = name; draw(); }

  function setView(name) {
    view = name;
    opt.send({ type: 'editorView', view: name });
    for (const b of root.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === name));
  }

  /** The fixed words in index.html, in the chosen language. */
  function labelStatic() {
    root.querySelector('.le-hint').textContent = T('Geser di sini untuk memutar karakter');
    root.querySelector('#leGame').setAttribute('aria-label', T('Geser untuk memutar karakter'));
    for (const [sel, text] of [['[data-view=face]', 'Wajah'], ['[data-view=body]', 'Badan'], ['[data-view=legs]', 'Kaki'], ['#leCancel', 'Batal']]) {
      root.querySelector(sel).textContent = T(text);
    }
    root.querySelector('[data-turn="-30"]').setAttribute('aria-label', T('Putar ke kiri'));
    root.querySelector('[data-turn="30"]').setAttribute('aria-label', T('Putar ke kanan'));
    root.querySelector('.le-seg').setAttribute('aria-label', T('Kamera'));
    tabsEl.setAttribute('aria-label', T('Bagian penampilan'));
  }

  // ---------------- open, save, cancel ----------------
  async function openEditor(o) {
    if (isOpen || !o || typeof o !== 'object') return;
    const kind = o.mode === 'create' ? 'create' : o.kind;
    if (!MODE_TABS[kind]) return;
    mode = { kind, point: o.point || '', title: o.title || (kind === 'create' ? T('Buat penampilan') : T('Penampilan')) };
    isOpen = true; busy = true;
    labelStatic();
    root.hidden = false;
    root.querySelector('#leTitle').textContent = T(mode.title);
    root.querySelector('#leSub').textContent = kind === 'create' ? T('Wajah, rambut dan baju pertamamu') : T('Coba sepuasnya. Uang dipotong saat kamu menekan Bayar.');
    tabsEl.textContent = '';
    for (const name of MODE_TABS[kind]) {
      const b = make('button', '', T(TABS[name]));
      b.type = 'button'; b.dataset.tab = name; b.setAttribute('role', 'tab');
      b.addEventListener('click', () => setTab(name));
      tabsEl.append(b);
    }
    list.textContent = '';
    list.append(make('li', 'le-empty', T('Memuat penampilan...')));
    noteEl.textContent = '';
    opt.opened();
    setView(kind === 'barber' || kind === 'surgeon' ? 'face' : 'body');
    const res = await opt.request('look.get');
    if (!isOpen) return;
    if (!res || res.ok === false || !res.look) {
      list.textContent = '';
      list.append(make('li', 'le-empty', (res && res.error) || T('Penampilan belum bisa dimuat. Tutup lalu coba lagi.')));
      busy = false; paintFooter(); saveBtn.disabled = true;
      return;
    }
    saved = clone(res.look); work = clone(res.look); prices = res.prices || {};
    lastPreview = JSON.stringify(work);
    opt.send({ type: 'look', look: work });
    busy = false;
    setTab(MODE_TABS[kind][0]);
    paintFooter();
    askCounts();
  }

  function close(restore) {
    if (!isOpen) return;
    clearTimeout(previewTimer);
    if (restore && saved) opt.send({ type: 'look', look: saved });
    opt.send({ type: 'editorView', view: null });
    isOpen = false; root.hidden = true; saved = work = null;
    opt.closed();
  }

  const nonce = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : String(Date.now()) + Math.random().toString(36).slice(2, 14));

  async function save() {
    if (busy || !work) return;
    busy = true; paintFooter();
    noteEl.textContent = T('Menyimpan...'); noteEl.classList.remove('bad');
    const res = mode.kind === 'create'
      ? await opt.request('look.create', { look: work })
      : await opt.request('look.shop', { kind: mode.kind, point: mode.point, look: work, nonce: nonce(), price: quote().total });
    busy = false;
    if (!isOpen) return;
    if (!res || res.ok === false) {
      noteEl.textContent = (res && res.error) || T('Server menolak. Coba lagi.');
      noteEl.classList.add('bad');
      paintFooter();
      return;
    }
    saved = clone(res.look || work);
    opt.send({ type: 'look', look: saved, saved: true });
    opt.toast(mode.kind === 'create' ? 'Penampilan tersimpan.' : `${T('Dibayar')} $${money(res.price)}.`);
    if (mode.kind === 'create') opt.created();
    close(false);
  }

  // ---------------- build ----------------
  function init(options) {
    opt = options;
    root = document.getElementById('lookEditor');
    list = root.querySelector('#leList');
    tabsEl = root.querySelector('#leTabs');
    totalEl = root.querySelector('#leTotal');
    saveBtn = root.querySelector('#leSave');
    noteEl = root.querySelector('#leNote');
    saveBtn.addEventListener('click', save);
    root.querySelector('#leCancel').addEventListener('click', () => close(true));
    for (const b of root.querySelectorAll('[data-view]')) b.addEventListener('click', () => setView(b.dataset.view));
    for (const b of root.querySelectorAll('[data-turn]')) b.addEventListener('click', () => opt.send({ type: 'editorTurn', degrees: Number(b.dataset.turn) }));
    // Drag across the game side to turn the character.
    const game = root.querySelector('#leGame');
    let lastX = null, pending = 0, timer = 0;
    game.addEventListener('pointerdown', (e) => { if (e.target === game) { lastX = e.clientX; game.setPointerCapture(e.pointerId); } });
    game.addEventListener('pointermove', (e) => {
      if (lastX == null) return;
      pending += (e.clientX - lastX) * 0.6; lastX = e.clientX;
      if (!timer) timer = setTimeout(() => { timer = 0; if (pending) opt.send({ type: 'editorTurn', degrees: pending }); pending = 0; }, 60);
    });
    const end = () => { lastX = null; };
    game.addEventListener('pointerup', end); game.addEventListener('pointercancel', end);
  }

  return { init, open: openEditor, reply, close: () => close(true), get isOpen() { return isOpen; } };
})();
