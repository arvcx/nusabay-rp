/* NusaBay HUD. Contract: reports/HUD-CONTRACT.md. The server decides everything;
 * this page draws state and sends requests. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const T = (s) => NusaLang.t(s);
  const bridge = () => window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nusaHud;
  const send = (msg) => { const b = bridge(); if (b) b.postMessage(msg); return Boolean(b); };
  const money = (n) => Math.round(Number(n) || 0).toLocaleString('id-ID');
  const pct = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

  let state = null, canPad = false, canPerf = false, canCreator = false;
  let clockSkew = 0;          // server ms minus phone ms
  let lastUpdate = 0;
  const now = () => Date.now() + clockSkew;

  // ---- Requests with replies ----
  let seq = 0;
  const waiting = new Map();
  function request(action, payload) {
    return new Promise((resolve) => {
      const id = ++seq;
      const timer = setTimeout(() => { waiting.delete(id); resolve({ ok: false, error: T('Server tidak menjawab.') }); }, 12000);
      waiting.set(id, (r) => { clearTimeout(timer); resolve(r); });
      if (!send({ type: 'action', id, action, payload: payload || {} })) {
        clearTimeout(timer); waiting.delete(id); resolve({ ok: false, error: T('HUD belum terhubung.') });
      }
    });
  }

  // ---- Admin panel (/admin): loaded from the server so edits show on the next open ----
  // The panel has no native bridge of its own; it posts {adminCall, body} here and
  // only admin.* verbs are forwarded. The server checks the admin role on each one.
  let adminFrame = null;
  function openAdmin(url) {
    if (adminFrame || typeof url !== 'string' || !/^https?:\/\//.test(url)) return;
    Menu.close(); Layout.close(false);
    adminFrame = document.createElement('iframe');
    adminFrame.id = 'adminFrame';
    adminFrame.title = T('Panel admin');
    adminFrame.src = url;
    document.body.append(adminFrame);
    adminFrame.addEventListener('load', () => {
      try { adminFrame && adminFrame.contentWindow.postMessage({ adminOpen: true }, '*'); } catch (e) { /* cross-origin is fine */ }
    });
    reportHit();
  }
  function closeAdmin() {
    if (!adminFrame) return;
    adminFrame.remove(); adminFrame = null;
    reportHit();
  }
  addEventListener('message', (event) => {
    const data = event.data;
    if (!adminFrame || event.source !== adminFrame.contentWindow || !data || typeof data !== 'object') return;
    if (data.adminClose) { closeAdmin(); return; }
    if (typeof data.adminCall !== 'number' || !data.body || typeof data.body.action !== 'string') return;
    const reply = (result) => { if (adminFrame) adminFrame.contentWindow.postMessage({ adminReply: data.adminCall, result }, '*'); };
    const { action, ...payload } = data.body;
    if (!/^admin\.[a-z_]+$/.test(action)) { reply({ ok: false, error: T('Aksi tidak dikenal.') }); return; }
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); reply({ ok: false, error: T('Server tidak menjawab.') }); }, 15000);
    waiting.set(id, (r) => { clearTimeout(timer); reply(r); });
    if (!send({ type: 'adminAction', id, action, payload })) { clearTimeout(timer); waiting.delete(id); reply({ ok: false, error: T('HUD belum terhubung.') }); }
  });

  // ---- Touch areas: everything outside these rectangles belongs to the game ----
  const Layout = window.NusaLayout, Menu = window.NusaMenu, Places = window.NusaPlaces;
  const Editor = window.NusaEditor, Prompts = window.NusaPrompts;
  const scene = { menu: false, away: false };
  let lastHit = '';
  function reportHit() {
    let rects;
    if (adminFrame || Editor.isOpen) rects = [[0, 0, innerWidth, innerHeight]];
    else if (scene.menu || scene.away) rects = [];
    else if (Menu.isOpen || Layout.editing) rects = [[0, 0, innerWidth, innerHeight]];
    else rects = [...document.querySelectorAll('#hud button')]
      // A floating button only takes touches once the player stands close enough.
      .filter((el) => el.offsetParent !== null && (!el.classList.contains('prompt') || el.classList.contains('near')))
      .map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
    const key = JSON.stringify(rects);
    if (key !== lastHit) { lastHit = key; send({ type: 'hit', rects }); }
  }

  // ---- Toast ----
  let toastTimer;
  function toast(text, bad) {
    const el = $('toast');
    el.textContent = T(text); el.className = bad ? 'show bad' : 'show';
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = ''; }, 3500);
  }

  // ---- Needs: a tile fills from the bottom; colours are the ones FiveM players know ----
  // [key, label, shown when, icon colour, fill colour]
  const VITALS = [
    ['mic', 'Suara', () => true, '139,196,247', '22,62,100'],
    ['health', 'Kesehatan', () => true, '255,150,155', '122,24,32'],
    ['armor', 'Rompi', (v) => v > 0, '140,192,255', '20,66,124'],
    ['hunger', 'Kenyang', () => true, '134,232,146', '22,88,38'],
    ['thirst', 'Minum', () => true, '122,232,222', '10,86,84'],
    ['stress', 'Stres', (v) => v > 0, '255,216,92', '104,76,4'],
    // From the game (native `body`): shown only while they are not full.
    ['stamina', 'Stamina', (v) => v < 100, '255,190,120', '110,56,8'],
    ['air', 'Oksigen', (v) => v < 100, '170,220,255', '24,78,118'],
  ];
  const GAME = new Set(['stamina', 'air']);
  let body = null, bodyAt = 0;
  const bodyFresh = () => body && Date.now() - bodyAt < 3000;
  const tiles = {};
  for (const [key, label, , light, deep] of VITALS) {
    const el = document.createElement('div'), fill = document.createElement('i');
    el.className = 'vital'; el.style.setProperty('--c', light); el.style.setProperty('--d', deep);
    el.hidden = key !== 'mic';
    el.setAttribute('role', key === 'mic' ? 'img' : 'meter'); el.setAttribute('aria-label', T(label));
    if (key !== 'mic') { el.setAttribute('aria-valuemin', '0'); el.setAttribute('aria-valuemax', '100'); }
    el.innerHTML = `<svg><use href="#i-${key}"/></svg><span class="n"></span>`;
    el.prepend(fill);
    $('tiles').append(el);
    tiles[key] = { el, fill, label, n: el.querySelector('.n'), value: null };
  }
  function setVital(key, raw, visible) {
    if (key === 'mic') return;
    const v = pct(raw), r = tiles[key];
    if (r.el.hidden === visible(v)) r.el.hidden = !visible(v);
    if (r.value === v) return;
    r.value = v;
    r.fill.style.transform = `scaleY(${v / 100})`;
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
    $('range').textContent = `${T(MODES[mode][0])} ${MODES[mode][1]} m`;
    $('mic').classList.toggle('on', talking);
    $('mic').setAttribute('aria-pressed', String(talking));
    tiles.mic.el.classList.toggle('mute', !talking);
    tiles.mic.el.setAttribute('aria-label', T(talking ? 'Sedang bicara' : 'Mikrofon mati'));
    $('reach').style.width = `${(MODES[mode][1] / 25) * 100}%`;
    $('reach').parentNode.classList.toggle('on', talking);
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
  $('range').addEventListener('click', () => setMode(ORDER[(ORDER.indexOf(mode) + 1) % 3]));
  async function setMode(next) {
    const prev = mode;
    mode = next; drawVoice();
    const r = await request('voice.state', { mode });
    if (!r.ok) { mode = prev; drawVoice(); toast(r.error || 'Jarak suara gagal diubah.', true); }
  }

  // ---- Chat ----
  // kind: [badge, style]
  const KINDS = {
    chat: ['IC', ''], me: ['ME', 'me'], do: ['DO', 'do'], try: ['TRY', 'try'], shout: ['!!', 'shout'], ooc: ['OOC', ''],
    pm: ['PM', 'pm'], system: ['S', 'system'], announce: ['INFO', 'announce'], error: ['S', 'system'],
  };
  const seenChat = [];
  function clockText() {
    const c = state && state.clock, d = new Date();
    const [h, m] = c && Number.isFinite(c.h) ? [c.h, c.m || 0] : [d.getHours(), d.getMinutes()];
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  function chatRow({ kind, id, who, text, time }) {
    const [badge, style] = KINDS[kind] || KINDS.chat;
    const li = document.createElement('li'); li.className = style;
    const part = (tag, cls, value) => { const e = document.createElement(tag); e.className = cls; e.textContent = value; return e; };
    const body = document.createElement('div'), head = part('p', 'head', '');
    if (id) head.append(part('span', 'num', `[${id}]`));
    head.append(part('span', 'who', who), part('time', '', time));
    body.style.minWidth = '0';
    body.append(head, part('p', 'say', text));
    li.append(part('span', 'tag', badge), body);
    return li;
  }
  function addChat(p) {
    // Legacy `chat:addMessage` nests the line: [{args: ['Nama [12]', 'teks']}].
    // Server lines come as a template with the words already in it.
    const first = Array.isArray(p) ? p[0] : p, template = first.template || (Array.isArray(first.args) && first.args[0] && first.args[0].template);
    if (template) p = { kind: 'system', text: String(template).replace(/<[^>]*>/g, '').replace(/^\s*\[?SERVER\]?:?\s*/i, '') };
    const legacy = Array.isArray(p) ? p[0] : Array.isArray(p.args) ? (p.args[0] && p.args[0].args ? p.args[0] : p) : null;
    let line;
    if (legacy && Array.isArray(legacy.args)) {
      const parts = legacy.args.map(String), label = parts.length > 1 ? parts[0] : '';
      const named = /^(.*) \[(\d+)\]$/.exec(label), kind = KINDS[label.toLowerCase()] ? label.toLowerCase() : named ? 'chat' : 'system';
      line = { kind, id: named ? named[2] : '', who: named ? named[1] : label && kind === 'system' ? label : 'NusaBay', text: parts[parts.length - 1] };
      line.key = named ? `${named[2]}|${line.text}` : line.text;
    } else {
      const raw = String(p.kind || 'chat').toLowerCase(), kind = raw.startsWith('pm') ? 'pm' : KINDS[raw] ? raw : 'chat';
      const text = String(p.text || p.message || p.display || '').trim(), own = kind === 'system' || kind === 'announce' || kind === 'error';
      line = { kind, id: own ? '' : p.authorId || p.source || p.from || '', who: String(p.author || (kind === 'pm' ? (T(raw === 'pm_out' ? 'Pesan terkirim' : 'Pesan pribadi')) : own ? 'SYSTEM' : T('Warga'))), text };
      line.key = kind === 'chat' ? `${line.id}|${text}` : String(p.display || text).trim();
    }
    line.text = line.text.replace(/<[^>]*>/g, '').trim();
    if (!line.text) return;
    // The server sends every line on the new and the legacy event, and once more as the
    // reply to whoever wrote it.
    const t = Date.now();
    while (seenChat.length && t - seenChat[0].t > 3000) seenChat.shift();
    if (seenChat.some((x) => x.key === line.key)) return;
    seenChat.push({ key: line.key, t });
    if (KINDS[line.kind][1] === 'system') line.text = T(line.text);
    line.time = clockText();
    const li = chatRow(line);
    $('chat').append(li);
    while ($('chat').children.length > 5) $('chat').firstChild.remove();
    setTimeout(() => { li.classList.add('gone'); setTimeout(() => li.remove(), 600); }, 14000);
  }
  $('chatBtn').addEventListener('click', () => { if (!send({ type: 'openChat' })) toast('HUD belum terhubung.', true); });

  // ---- Notices: native hands them over once it knows this page is up ----
  const NOTICE_STYLE = { success: 'good', money: 'good', error: 'bad', warning: 'warn', announce: 'warn' };
  const notices = [];
  let noticeTimer = null;
  function notice(p) {
    const title = T(String(p.title || '').trim()), text = T(String(p.text || p.message || '').trim());
    if (!title && !text) return;
    notices.push({ title, text, style: NOTICE_STYLE[String(p.kind || '').toLowerCase()] || '', ms: Math.max(2500, Math.min(20000, Number(p.duration) || 5000)) });
    if (notices.length > 5) notices.shift();
    if (!noticeTimer && !Layout.editing && !Menu.isOpen) nextNotice();
  }
  function nextNotice() {
    // While the menu covers the HUD, notices wait for their turn.
    const n = Menu.isOpen ? null : notices.shift(), el = $('notice');
    noticeTimer = null;
    el.hidden = !n;
    if (!n) return;
    el.classList.remove('good', 'bad', 'warn'); if (n.style) el.classList.add(n.style);
    $('nTitle').textContent = n.title ? `- ${n.title} -` : ''; $('nTitle').hidden = !n.title;
    $('nText').textContent = n.text; $('nText').hidden = !n.text;
    Layout.keepInside();
    noticeTimer = setTimeout(nextNotice, n.ms);
  }

  // ---- Timed work ----
  let run = null, claiming = false, claimFailed = false;
  function setProgress(p) {
    if (!p || !p.id) {
      if (run) { run = null; claimFailed = false; if (!Layout.editing) $('progress').hidden = true; reportHit(); }
      return;
    }
    if (!run || run.id !== p.id) { claimFailed = false; claiming = false; }
    const fresh = !run;
    run = p;
    $('pLabel').textContent = T(p.label || 'Bekerja');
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
    $('pTime').textContent = done ? '' : T(`${Math.ceil(left / 1000)} dtk`);
    $('progress').classList.toggle('ready', done);
    const btn = $('pBtn'), label = T(claimFailed ? 'Ambil upah' : 'Batal');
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

  // ---- Compass, district, own position ----
  const PX = 1.75;                           // tape pixels per degree
  const tape = $('tape');
  for (let d = -180; d <= 540; d += 15) {
    const turn = ((d % 360) + 360) % 360, big = turn % 45 === 0, el = document.createElement(big ? 'span' : 'i');
    el.style.left = `${d * PX}px`;
    if (big) { el.dataset.turn = turn; if (turn % 90) el.className = 'sub'; }
    tape.append(el);
  }
  const LETTERS = { id: ['U', 'TL', 'T', 'TG', 'S', 'BD', 'B', 'BL'], en: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] };
  function letterTape() { for (const el of tape.querySelectorAll('span')) el.textContent = LETTERS[NusaLang.code][el.dataset.turn / 45]; }
  letterTape();
  let pose = null, poseAt = 0, shownTurn = null, drawnTurn = null, placeText = '';
  function drawTape() {
    if (!pose || $('where').hidden) return;
    const gap = ((pose.bearing - (shownTurn ?? pose.bearing) + 540) % 360) - 180;
    shownTurn = (((shownTurn ?? pose.bearing) + (Math.abs(gap) < 0.3 ? gap : gap * 0.22)) % 360 + 360) % 360;
    if (shownTurn === drawnTurn) return;
    drawnTurn = shownTurn;
    tape.style.transform = `translate3d(${-shownTurn * PX}px,0,0)`;
    const way = NusaMap.bearingTo();
    $('wayTick').hidden = way === null;
    // Behind the player the marker rests at the edge it is closest to.
    if (way !== null) $('wayTick').style.translate = `${Math.max(-88, Math.min(88, (((way - shownTurn + 540) % 360) - 180) * PX))}px 0`;
  }
  /** x, y in metres; `heading` as the game keeps it: 0 north, growing to the west. */
  function setPose(p, live) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    const t = Date.now();
    if (live) poseAt = t; else if (t - poseAt < 5000) return;      // the phone knows better than the server
    const h = Number.isFinite(p.heading) ? p.heading : 0;
    pose = { x: p.x, y: p.y, bearing: ((360 - h) % 360 + 360) % 360 };
    drawnTurn = null;
    if ($('where').hidden) { $('where').hidden = false; $('radarBtn').hidden = false; reportHit(); }
    const area = Places.area(pose.x, pose.y), wind = T(Places.wind(pose.bearing)), text = `${area}|${wind}`;
    if (text !== placeText) { placeText = text; $('area').textContent = area; $('wind').textContent = wind; $('mPlace').textContent = `${area}, ${T(`menghadap ${Places.wind(pose.bearing).toLowerCase()}`)}`; }
    NusaMap.player(pose);
  }

  // ---- Custom resources of the district ahead: native downloads, this only tells ----
  let downloadTimer = null, lastDownload = null;
  function download(d) {
    const el = $('download');
    clearTimeout(downloadTimer); lastDownload = d || null;
    if (!d) { el.hidden = !Layout.editing; return; }
    const total = Number(d.total) || 0, got = Math.min(Number(d.received) || 0, total || Infinity);
    el.hidden = false; el.classList.toggle('bad', Boolean(d.error));
    // Like FiveM: what is loading and how far; the bar shows the rest.
    $('dTitle').textContent = T(d.error ? 'Gagal mengunduh' : d.done ? 'Selesai diunduh' : 'Mengunduh');
    $('dText').textContent = d.label || '';
    $('dPart').textContent = d.error || d.done || !total ? '' : `${Math.floor(got / total * 100)}%`;
    $('dFill').style.transform = `scaleX(${d.done ? 1 : total ? got / total : 0})`;
    if (d.done || d.error) downloadTimer = setTimeout(() => download(null), d.error ? 6000 : 2200);
  }

  // ---- Work and bag pages of the menu ----
  function row(title, sub, label, cls, onTap) {
    const li = document.createElement('li'); li.className = 'row';
    const p = document.createElement('p'), b = document.createElement('b'), s = document.createElement('small');
    b.textContent = T(title); s.textContent = T(sub); p.append(b, s);
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'act ' + cls; btn.textContent = T(label);
    btn.addEventListener('click', async () => { btn.disabled = true; try { await onTap(); } finally { btn.disabled = false; } });
    li.append(p, btn); return li;
  }
  const empty = (text) => { const li = document.createElement('li'); li.className = 'empty'; li.textContent = T(text); return li; };
  let panelKey = '';
  function drawPanel() {
    if (!Menu.isOpen || !state) return;
    const key = JSON.stringify([state.tasks, state.quickItems, state.job, state.shop, Boolean(run), NusaLang.code]);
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
      if (r.ok) { setProgress(r.progress); Menu.close(); } else toast(r.error || 'Pekerjaan gagal dimulai.', true);
    })) : [empty(run ? 'Selesaikan pekerjaan yang sedang berjalan dulu.' : 'Belum ada pekerjaan yang bisa diambil sekarang.')]));
    const items = Array.isArray(state.quickItems) ? state.quickItems : [];
    $('items').replaceChildren(...(items.length ? items.map((it) => row(it.label || it.name, `Punya ${it.amount}`, 'Pakai', '', async () => {
      const r = await request('item.use', { name: it.name });
      toast(r.ok ? `${T(it.label || it.name)} dipakai.` : (r.error || 'Barang gagal dipakai.'), !r.ok);
    })) : [empty('Tas kamu tidak berisi makanan, minuman, atau obat.')]));
    const shop = state.shop, title = $('shopTitle');
    title.hidden = !shop;
    if (!shop) { $('shop').replaceChildren(); return; }
    title.textContent = shop.near ? shop.label : T('Minimarket terdekat');
    $('shop').replaceChildren(...(shop.near ? (shop.items || []).map((it) => row(it.label, '$' + money(it.price), 'Beli', '', async () => {
      const r = await request('shop.buy', { name: it.name, qty: 1 });
      toast(r.ok ? `${T(it.label)} masuk ke tas.` : (r.error || 'Pembelian gagal.'), !r.ok);
    })) : [empty(`${shop.label}, ${T(`${Places.distance(shop.distance)} ke ${Places.wind(shop.bearing || 0).toLowerCase()}`)}.`)]));
  }
  $('menuBtn').addEventListener('click', () => Menu.open());
  $('radarBtn').addEventListener('click', () => Menu.open('map'));
  $('ePad').addEventListener('click', () => { Layout.close(true); send({ type: 'editControls' }); });

  let placesAsked = false, canPlaces = false;
  async function askPlaces() {
    if (placesAsked || !canPlaces) return;
    placesAsked = true;
    const r = await request('map.places');
    if (r.ok && Array.isArray(r.places)) NusaMap.places(r.places); else placesAsked = false;
  }
  function setLanguage(code, tell) {
    if (!NusaLang.set(code)) return;
    if (tell) send({ type: 'set', values: { language: code } });
    letterTape(); placeText = ''; panelKey = '';
    for (const key in tiles) if (key !== 'mic') tiles[key].el.setAttribute('aria-label', T(tiles[key].label));
    drawVoice();
    if (state) update(state);
    if (pose) $('wind').textContent = T(Places.wind(pose.bearing));
    if (lastDownload) download(lastDownload);
    Layout.relabel(); Menu.relabel();
  }

  // While editing, parts that are empty right now show an example so they can be placed.
  function samples(on) {
    clearTimeout(noticeTimer); noticeTimer = null;
    if (on) {
      $('chat').replaceChildren(chatRow({ kind: 'ooc', id: 12, who: T('Contoh'), text: T('Baris chat muncul di sini.'), time: clockText() }), chatRow({ kind: 'system', who: 'SYSTEM', text: T('Contoh pesan server.'), time: clockText() }));
      $('notice').classList.remove('good', 'bad', 'warn');
      $('nTitle').textContent = T('- Contoh -'); $('nText').textContent = T('Pemberitahuan muncul di sini.'); $('nTitle').hidden = $('nText').hidden = false;
      if (!run) { $('pLabel').textContent = T('Contoh pekerjaan'); $('pTime').textContent = ''; $('pFill').style.transform = 'scaleX(.6)'; $('pBtn').hidden = false; }
      for (const id of ['notice', 'progress', 'speed', 'where']) $(id).hidden = false;
      const d = lastDownload; download({ label: T('Contoh'), received: 3e6, total: 8e6 }); lastDownload = d;
    } else {
      $('chat').replaceChildren();
      $('progress').hidden = !run; $('speed').hidden = !(state && state.vehicle); $('where').hidden = !pose; download(lastDownload);
      nextNotice();
    }
  }

  // ---- State in ----
  function update(s) {
    if (!s || typeof s !== 'object') return;
    state = s; lastUpdate = Date.now();
    Prompts.points(s.interact);
    if (Number.isFinite(s.serverNow)) clockSkew = s.serverNow - Date.now();
    const first = $('hud').hidden;
    $('hud').hidden = false; $('offline').hidden = true;
    const v = s.vitals || {};
    for (const [key, , visible] of VITALS) {
      if (GAME.has(key)) continue;
      // The game holds the real vest; the server's number is the fallback.
      const val = key === 'armor' && bodyFresh() ? body.armor : v[key];
      setVital(key, val ?? (key === 'armor' || key === 'stress' ? 0 : 100), visible);
    }
    const m = s.money || {};
    setCash(m.cash); $('bank').textContent = '$' + money(m.bank);
    const j = s.job || {};
    const hasJob = j.name && j.name !== 'unemployed';
    $('job').textContent = hasJob ? [T(j.label || j.name), j.grade].filter(Boolean).join(', ') : T(j.label || 'Warga');
    $('job').classList.toggle('off', !(hasJob && j.onduty));
    $('pid').textContent = s.id ? 'ID ' + s.id : '';
    $('online').textContent = s.online ? `${s.online} online` : '';
    const c = s.clock;
    $('clock').textContent = c && Number.isFinite(c.h) ? `${String(c.h).padStart(2, '0')}.${String(c.m || 0).padStart(2, '0')}` : '';
    if (s.voice && MODES[s.voice.mode]) { mode = s.voice.mode; drawVoice(); }
    $('mName').textContent = s.name || '';
    setPose(s.place, false);
    const car = s.vehicle;
    if (!Layout.editing) $('speed').hidden = !car;
    if (car) { $('kmh').textContent = Math.round(car.kmh || 0); const f = pct(car.fuel); $('fuel').parentNode.hidden = car.fuel == null; $('fuel').style.width = f + '%'; $('fuel').className = f < 15 ? 'low' : ''; }
    if (!claiming) setProgress(s.progress);
    drawPanel(); Menu.refresh();
    if (first) { drawVoice(); Layout.keepInside(); reportHit(); }
  }
  function event(name, p) {
    p = p || {};
    const n = String(name).toLowerCase();
    if (n === 'chat:addmessage' || n === 'nusabay:chat') addChat(p);
    else if (n === 'nusabay:needs' && state) {
      state.vitals = Object.assign({}, state.vitals, p);
      for (const [key, , visible] of VITALS) if (key in p && !GAME.has(key) && !(key === 'armor' && bodyFresh())) setVital(key, p[key], visible);
    } else if ((n === 'nusabay:money' || n === 'qbcore:client:onmoneychange') && p.money) {
      setCash(p.money.cash); $('bank').textContent = '$' + money(p.money.bank);
    }
  }
  setInterval(() => {
    if (state && Date.now() - lastUpdate > 8000) $('offline').hidden = false;
    drawProgress();                       // animation frames pause in the background, the claim must not
  }, 1000);
  addEventListener('resize', () => requestAnimationFrame(() => requestAnimationFrame(reportHit)));

  window.NusaHUD = {
    update, event, notice,
    /** Native: the game's menu is open (blur), or its control editor or a cutscene is (gone). */
    scene(s) {
      scene.menu = Boolean(s && s.menu); scene.away = Boolean(s && s.away);
      if (scene.menu || scene.away) { talk(false); Menu.close(); Layout.close(false); Editor.close(); Prompts.clear(); }
      document.body.classList.toggle('menu', scene.menu && !scene.away);
      document.body.classList.toggle('away', scene.away);
      reportHit();
    },
    /** Native: saved layout and which extras this app build has. */
    restore(saved, can) {
      if (saved && typeof saved === 'object') Layout.restore(saved);
      canPad = Boolean(can && can.controls); $('ePad').hidden = !canPad;
      canPerf = Boolean(can && can.perf);
      canCreator = Boolean(can && can.creator); Menu.relabel();
      canPlaces = Boolean(can && can.places);
      if (can && can.language) setLanguage(can.language, false);
      Menu.allow(can && can.settings);
      reportHit();
    },
    /** Native, twice a second: {stamina, armor, air?} read from the game, each 0-100. */
    body(b) {
      if (!b || typeof b !== 'object') return;
      body = b; bodyAt = Date.now();
      const show = (key) => VITALS.find((r) => r[0] === key)[2];
      setVital('stamina', b.stamina, show('stamina'));
      setVital('air', Number.isFinite(b.air) ? b.air : 100, show('air'));
      setVital('armor', b.armor, show('armor'));
    },
    /** Native, once a second: {fps, heat 0-3, device}. iOS reports a heat level, not degrees. */
    perf(p) {
      if (!p || typeof p !== 'object') return;
      const heat = ['Suhu normal', 'Agak hangat', 'Panas', 'Sangat panas'][p.heat] || 'Suhu normal';
      $('perfFps').textContent = Number.isFinite(p.fps) ? `${p.fps} FPS` : T('FPS dihitung...');
      $('perfHeat').textContent = T(heat); $('perfHeat').classList.toggle('hot', p.heat >= 2);
      $('perfDevice').textContent = String(p.device || '').slice(0, 40);
    },
    /** Native, several times a second: {x, y, heading} straight from the game. */
    pose(p) { setPose(p, true); },
    /** Native or the menu: {mode:'create'} or {mode:'shop', kind, point, title}. */
    openEditor(o) { if (adminFrame) return; Menu.close(); Layout.close(false); Editor.open(o); },
    /** Native: an answer to the editor's question about the game (item counts). */
    lookReply(id, r) { Editor.reply(id, r); },
    /** Native, ~20 times a second: where the nearby floating buttons are on screen. */
    prompts(list) { if (!Editor.isOpen) Prompts.draw(list); },
    /** Native: the player typed /admin and the server agreed. */
    openAdmin, closeAdmin,
    /** Native: the settings the engine holds right now. */
    settings(v) { Menu.values(v); },
    /** Native: {label, received, total, done, error} while a district's resources arrive. */
    download,
    result(id, r) {
      // Pay and purchases answer with the new balance; do not wait for the next poll.
      if (r && r.money && Number.isFinite(r.money.cash)) { setCash(r.money.cash); $('bank').textContent = '$' + money(r.money.bank); }
      const f = waiting.get(id); if (f) { waiting.delete(id); f(r && typeof r === 'object' ? r : { ok: false, error: 'Jawaban server tidak dikenal.' }); }
    },
  };
  Menu.init({
    send, changed: reportHit, closed: () => { panelKey = ''; if (!noticeTimer) nextNotice(); }, opened: () => { panelKey = ''; drawPanel(); askPlaces(); },
    editHud: () => { Layout.open(); reportHit(); },
    editPad: () => { Menu.close(); send({ type: 'editControls' }); }, canPad: () => canPad, canPerf: () => canPerf, canCreator: () => canCreator,
    waypoint: (p) => send(p ? { type: 'waypoint', x: p.x, y: p.y } : { type: 'waypoint', clear: true }),
    language: (code) => setLanguage(code, true),
    voice: { index: () => ORDER.indexOf(mode), name: (i) => MODES[ORDER[i]][0], pick: (i) => setMode(ORDER[i]) },
    summary(which) {
      if (!state) return '';
      if (which === 'jobs') { const n = (state.tasks || []).length; return n ? T(`${n} siap`) : ''; }
      const n = (state.quickItems || []).reduce((sum, it) => sum + (Number(it.amount) || 0), 0); return n ? T(`${n} barang`) : '';
    },
  });
  Layout.init({ samples, changed: reportHit, save: (value) => send({ type: 'layout', value }) });
  Editor.init({
    send, request, toast,
    opened: () => { document.body.classList.add('looking'); Prompts.clear(); talk(false); reportHit(); },
    closed: () => { document.body.classList.remove('looking'); reportHit(); },
    created: () => { canCreator = false; Menu.relabel(); },
  });
  Prompts.init({
    send, request, toast, changed: reportHit,
    opened: (res) => { if (res.open === 'editor') window.NusaHUD.openEditor({ mode: 'shop', kind: res.kind, point: res.point, title: res.title }); },
  });
  drawVoice();
  (function frame() { if (run) drawProgress(); drawTape(); requestAnimationFrame(frame); })();
  send({ type: 'ready', notices: true, menu: true });
})();
