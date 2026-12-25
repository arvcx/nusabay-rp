/* NusaBay HUD. Contract: reports/HUD-CONTRACT.md. The server decides everything;
 * this page draws state and sends requests. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const bridge = () => window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nusaHud;
  const send = (msg) => { const b = bridge(); if (b) b.postMessage(msg); return Boolean(b); };
  const money = (n) => Math.round(Number(n) || 0).toLocaleString('id-ID');
  const pct = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

  let state = null;
  let clockSkew = 0;          // server ms minus phone ms
  let lastUpdate = 0;
  const now = () => Date.now() + clockSkew;

  // ---- Requests with replies ----
  let seq = 0;
  const waiting = new Map();
  function request(action, payload) {
    return new Promise((resolve) => {
      const id = ++seq;
      const timer = setTimeout(() => { waiting.delete(id); resolve({ ok: false, error: 'Server tidak menjawab.' }); }, 12000);
      waiting.set(id, (r) => { clearTimeout(timer); resolve(r); });
      if (!send({ type: 'action', id, action, payload: payload || {} })) {
        clearTimeout(timer); waiting.delete(id); resolve({ ok: false, error: 'HUD belum terhubung.' });
      }
    });
  }

  // ---- Touch areas: everything outside these rectangles belongs to the game ----
  let lastHit = '';
  function reportHit() {
    let rects;
    if (!$('panel').hidden) rects = [[0, 0, innerWidth, innerHeight]];
    else rects = [...document.querySelectorAll('#hud button')]
      .filter((el) => el.offsetParent !== null)
      .map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
    const key = JSON.stringify(rects);
    if (key !== lastHit) { lastHit = key; send({ type: 'hit', rects }); }
  }

  // ---- Toast ----
  let toastTimer;
  function toast(text, bad) {
    const el = $('toast');
    el.textContent = text; el.className = bad ? 'show bad' : 'show';
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = ''; }, 3500);
  }

  // ---- Vitals ----
  const R = 16, LEN = 2 * Math.PI * R;
  const VITALS = [
    ['health', 'Kesehatan', () => true],
    ['armor', 'Rompi', (v) => v > 0],
    ['hunger', 'Lapar', () => true],
    ['thirst', 'Haus', () => true],
    ['stress', 'Stres', (v) => v > 0],
  ];
  const rings = {};
  for (const [key, label] of VITALS) {
    const el = document.createElement('div');
    el.className = 'vital'; el.style.setProperty('--c', `var(--${key})`); el.hidden = true;
    el.setAttribute('role', 'meter'); el.setAttribute('aria-label', label);
    el.setAttribute('aria-valuemin', '0'); el.setAttribute('aria-valuemax', '100');
    el.innerHTML = `<svg class="ring" viewBox="0 0 38 38"><circle class="bg" cx="19" cy="19" r="${R}"/><circle class="fg" cx="19" cy="19" r="${R}" stroke-dasharray="${LEN}" stroke-dashoffset="${LEN}"/></svg><svg class="ico"><use href="#i-${key}"/></svg><span class="n"></span>`;
    $('vitals').append(el);
    rings[key] = { el, fg: el.querySelector('.fg'), n: el.querySelector('.n'), value: null };
  }
  function setVital(key, raw, visible) {
    const v = pct(raw), r = rings[key];
    if (r.el.hidden === visible(v)) r.el.hidden = !visible(v);
    if (r.value === v) return;
    r.value = v;
    r.fg.style.strokeDashoffset = String(LEN * (1 - v / 100));
    r.n.textContent = v;
    r.el.setAttribute('aria-valuenow', v);
    r.el.classList.toggle('low', key === 'stress' ? v >= 80 : key !== 'armor' && v <= 20);
  }

  // ---- Money ----
  let shownCash = null;
  function setCash(v) {
    v = Math.round(Number(v) || 0);
    if (shownCash !== null && v !== shownCash) {
      const d = v - shownCash, el = $('cashDelta');
      el.textContent = (d > 0 ? '+$' : '-$') + money(Math.abs(d));
      el.style.color = d > 0 ? 'var(--good)' : 'var(--bad)';
      el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    }
    if (v !== shownCash) $('cash').textContent = money(v);
    shownCash = v;
  }

  // ---- Voice ----
  const MODES = { whisper: ['Bisik', 3], normal: ['Normal', 10], shout: ['Teriak', 25] };
  const ORDER = ['whisper', 'normal', 'shout'];
  let mode = 'normal', talking = false;
  function drawVoice() {
    $('range').textContent = `${MODES[mode][0]} ${MODES[mode][1]} m`;
    $('mic').classList.toggle('on', talking);
    $('mic').setAttribute('aria-pressed', String(talking));
  }
  function talk(on) {
    if (talking === on) return;
    talking = on; drawVoice();
    send({ type: 'ptt', down: on });
    request('voice.state', { mode, talking: on, ptt: on });
  }
  const mic = $('mic');
  mic.addEventListener('pointerdown', (e) => { try { mic.setPointerCapture(e.pointerId); } catch (_) { /* synthetic */ } talk(true); });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) mic.addEventListener(t, () => talk(false));
  mic.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) talk(true); });
  mic.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') talk(false); });
  addEventListener('blur', () => talk(false));
  $('range').addEventListener('click', async () => {
    const prev = mode;
    mode = ORDER[(ORDER.indexOf(mode) + 1) % 3]; drawVoice();
    const r = await request('voice.state', { mode });
    if (!r.ok) { mode = prev; drawVoice(); toast(r.error || 'Jarak suara gagal diubah.', true); }
  });

  // ---- Chat ----
  const seenChat = [];
  function addChat(p) {
    // Legacy `chat:addMessage` nests the line: [{args: ['Nama [12]', 'teks']}].
    const legacy = Array.isArray(p) ? p[0] : Array.isArray(p.args) ? (p.args[0] && p.args[0].args ? p.args[0] : p) : null;
    if (legacy && Array.isArray(legacy.args)) {
      const parts = legacy.args.map(String);
      p = { text: parts[parts.length - 1], author: parts.length > 1 ? parts[0] : '' };
    }
    const text = String(p.display || p.text || p.message || '').trim();
    if (!text) return;
    // Every line is sent on both the new and the legacy event; show it once.
    const t = Date.now();
    while (seenChat.length && t - seenChat[0].t > 3000) seenChat.shift();
    if (seenChat.some((x) => x.text === text)) return;
    seenChat.push({ text, t });
    const li = document.createElement('li');
    li.className = String(p.kind || 'chat').replace(/[^a-z]/gi, '').toLowerCase();
    const author = String(p.author || '');
    if (author && !text.startsWith(author)) {
      const who = document.createElement('span'); who.className = 'who'; who.textContent = author + ': '; li.append(who);
    }
    li.append(text);
    $('chat').append(li);
    while ($('chat').children.length > 5) $('chat').firstChild.remove();
    setTimeout(() => { li.classList.add('gone'); setTimeout(() => li.remove(), 600); }, 12000);
  }
  $('chatBtn').addEventListener('click', () => { if (!send({ type: 'openChat' })) toast('HUD belum terhubung.', true); });

  // ---- Timed work ----
  let run = null, claiming = false, claimFailed = false;
  function setProgress(p) {
    if (!p || !p.id) {
      if (run) { run = null; claimFailed = false; $('progress').hidden = true; reportHit(); }
      return;
    }
    if (!run || run.id !== p.id) { claimFailed = false; claiming = false; }
    const fresh = !run;
    run = p;
    $('pLabel').textContent = p.label || 'Bekerja';
    $('progress').hidden = false;
    drawProgress();
    if (fresh) reportHit();
  }
  async function claim() {
    if (!run || claiming) return;
    claiming = true;
    const id = run.id;
    const r = await request('job.claim', { runId: id });
    claiming = false;
    if (r.ok) {
      if (run && run.id === id) setProgress(null);
      toast(r.pay ? `Selesai. Kamu dibayar $${money(r.pay)}.` : 'Pekerjaan selesai.');
    } else { claimFailed = true; toast(r.error || 'Upah gagal diambil.', true); drawProgress(); }
  }
  function drawProgress() {
    if (!run) return;
    const total = Math.max(1, run.endsAt - run.startedAt), left = run.endsAt - now();
    const f = Math.max(0, Math.min(1, 1 - left / total)), done = left <= 0;
    $('pFill').style.transform = `scaleX(${f})`;
    $('pBar').setAttribute('aria-valuenow', String(Math.round(f * 100)));
    $('pTime').textContent = done ? '' : `${Math.ceil(left / 1000)} dtk`;
    $('progress').classList.toggle('ready', done);
    const btn = $('pBtn'), label = claimFailed ? 'Ambil upah' : 'Batal';
    if (btn.textContent !== label) { btn.textContent = label; reportHit(); }
    const show = claimFailed || (!done && run.cancellable !== false);
    if (btn.hidden === show) { btn.hidden = !show; reportHit(); }
    // Small margin: the server rejects a claim that lands before endsAt.
    if (left <= -250 && !claimFailed) claim();
  }
  $('pBtn').addEventListener('click', async () => {
    if (!run) return;
    if (claimFailed) { claimFailed = false; claim(); return; }
    const r = await request('job.cancel', { runId: run.id });
    if (r.ok) { setProgress(null); toast('Pekerjaan dibatalkan.'); } else toast(r.error || 'Gagal membatalkan.', true);
  });
  (function frame() { if (run) drawProgress(); requestAnimationFrame(frame); })();

  // ---- Panel ----
  function row(title, sub, label, cls, onTap) {
    const li = document.createElement('li'); li.className = 'row';
    const p = document.createElement('p'), b = document.createElement('b'), s = document.createElement('small');
    b.textContent = title; s.textContent = sub; p.append(b, s);
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'act ' + cls; btn.textContent = label;
    btn.addEventListener('click', async () => { btn.disabled = true; try { await onTap(); } finally { btn.disabled = false; } });
    li.append(p, btn); return li;
  }
  const empty = (text) => { const li = document.createElement('li'); li.className = 'empty'; li.textContent = text; return li; };
  const COMPASS = ['utara', 'timur laut', 'timur', 'tenggara', 'selatan', 'barat daya', 'barat', 'barat laut'];
  const distance = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
  let panelKey = '';
  function drawPanel() {
    if ($('panel').hidden || !state) return;
    const key = JSON.stringify([state.tasks, state.quickItems, state.job, state.shop, Boolean(run)]);
    if (key === panelKey) return;           // do not rebuild under the player's finger
    panelKey = key;
    const job = state.job || {}, duty = $('duty');
    duty.replaceChildren();
    if (job.name && job.name !== 'unemployed') {
      const on = Boolean(job.onduty);
      duty.append(row(job.label || job.name, on ? 'Sedang bertugas' : 'Di luar tugas', on ? 'Selesai tugas' : 'Mulai tugas', '', async () => {
        const r = await request('job.duty', { onduty: !on });
        if (!r.ok) toast(r.error || 'Status tugas gagal diubah.', true);
      }));
    }
    const tasks = Array.isArray(state.tasks) ? state.tasks : [];
    $('tasks').replaceChildren(...(tasks.length ? tasks.map((t) => row(t.label || t.id, `${t.seconds} detik, $${money(t.pay)}`, 'Mulai', 'go', async () => {
      const r = await request('job.start', { task: t.id });
      if (r.ok) { setProgress(r.progress); closePanel(); } else toast(r.error || 'Pekerjaan gagal dimulai.', true);
    })) : [empty(run ? 'Selesaikan pekerjaan yang sedang berjalan dulu.' : 'Belum ada pekerjaan yang bisa diambil sekarang.')]));
    const items = Array.isArray(state.quickItems) ? state.quickItems : [];
    $('items').replaceChildren(...(items.length ? items.map((it) => row(it.label || it.name, `Punya ${it.amount}`, 'Pakai', '', async () => {
      const r = await request('item.use', { name: it.name });
      toast(r.ok ? `${it.label || it.name} dipakai.` : (r.error || 'Barang gagal dipakai.'), !r.ok);
    })) : [empty('Tas kamu tidak berisi makanan, minuman, atau obat.')]));
    const shop = state.shop, title = $('shopTitle');
    title.hidden = !shop;
    if (!shop) { $('shop').replaceChildren(); return; }
    title.textContent = shop.near ? shop.label : 'Minimarket terdekat';
    $('shop').replaceChildren(...(shop.near ? (shop.items || []).map((it) => row(it.label, '$' + money(it.price), 'Beli', '', async () => {
      const r = await request('shop.buy', { name: it.name, qty: 1 });
      toast(r.ok ? `${it.label} masuk ke tas.` : (r.error || 'Pembelian gagal.'), !r.ok);
    })) : [empty(`${shop.label}, ${distance(shop.distance)} ke ${COMPASS[Math.round((shop.bearing || 0) / 45) % 8]}.`)]));
  }
  function openPanel() { $('panel').hidden = false; $('menuBtn').setAttribute('aria-expanded', 'true'); panelKey = ''; drawPanel(); reportHit(); $('panelClose').focus({ preventScroll: true }); }
  function closePanel() { $('panel').hidden = true; $('menuBtn').setAttribute('aria-expanded', 'false'); reportHit(); }
  $('menuBtn').addEventListener('click', openPanel);
  $('panelClose').addEventListener('click', closePanel);
  $('panel').addEventListener('click', (e) => { if (e.target === $('panel')) closePanel(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('panel').hidden) closePanel(); });

  // ---- State in ----
  function update(s) {
    if (!s || typeof s !== 'object') return;
    state = s; lastUpdate = Date.now();
    if (Number.isFinite(s.serverNow)) clockSkew = s.serverNow - Date.now();
    const first = $('hud').hidden;
    $('hud').hidden = false; $('offline').hidden = true;
    const v = s.vitals || {};
    for (const [key, , visible] of VITALS) setVital(key, v[key] ?? (key === 'armor' || key === 'stress' ? 0 : 100), visible);
    const m = s.money || {};
    setCash(m.cash); $('bank').textContent = '$' + money(m.bank);
    const j = s.job || {};
    const hasJob = j.name && j.name !== 'unemployed';
    $('job').textContent = hasJob ? [j.label || j.name, j.grade].filter(Boolean).join(', ') : (j.label || 'Warga');
    $('job').classList.toggle('off', !(hasJob && j.onduty));
    $('pid').textContent = s.id ? 'ID ' + s.id : '';
    $('online').textContent = s.online ? `${s.online} online` : '';
    const c = s.clock;
    $('clock').textContent = c && Number.isFinite(c.h) ? `${String(c.h).padStart(2, '0')}.${String(c.m || 0).padStart(2, '0')}` : '';
    if (s.voice && MODES[s.voice.mode]) { mode = s.voice.mode; drawVoice(); }
    const car = s.vehicle;
    $('speed').hidden = !car;
    if (car) { $('kmh').textContent = Math.round(car.kmh || 0); const f = pct(car.fuel); $('fuel').parentNode.hidden = car.fuel == null; $('fuel').style.width = f + '%'; $('fuel').className = f < 15 ? 'low' : ''; }
    if (!claiming) setProgress(s.progress);
    drawPanel();
    if (first) { drawVoice(); reportHit(); }
  }
  function event(name, p) {
    p = p || {};
    const n = String(name).toLowerCase();
    if (n === 'chat:addmessage' || n === 'nusabay:chat') addChat(p);
    else if (n === 'nusabay:needs' && state) {
      state.vitals = Object.assign({}, state.vitals, p);
      for (const [key, , visible] of VITALS) if (key in p) setVital(key, p[key], visible);
    } else if ((n === 'nusabay:money' || n === 'qbcore:client:onmoneychange') && p.money) {
      setCash(p.money.cash); $('bank').textContent = '$' + money(p.money.bank);
    }
  }
  setInterval(() => {
    if (state && Date.now() - lastUpdate > 8000) $('offline').hidden = false;
    drawProgress();                       // animation frames pause in the background, the claim must not
  }, 1000);
  addEventListener('resize', () => requestAnimationFrame(reportHit));

  window.NusaHUD = {
    update, event,
    result(id, r) {
      // Pay and purchases answer with the new balance; do not wait for the next poll.
      if (r && r.money && Number.isFinite(r.money.cash)) { setCash(r.money.cash); $('bank').textContent = '$' + money(r.money.bank); }
      const f = waiting.get(id); if (f) { waiting.delete(id); f(r && typeof r === 'object' ? r : { ok: false, error: 'Jawaban server tidak dikenal.' }); }
    },
  };
  drawVoice();
  send({ type: 'ready' });
})();
