'use strict';

// Admin panel. Talks to the server through the same `city` message handler the
// inventory uses, so there is one transport and one place that resolves the
// session. Every mutation is re-validated server-side; this file only shapes
// requests and reports whatever the server says.

let active = false;
let snapshot = null;
let selected = null;

const $ = (id) => document.getElementById(id);

// Inside the in-game HUD (opened with /admin) there is no `city` handler: the
// panel is loaded from the server and asks its parent page, which forwards the
// request to native with the session lease. Replies are matched by id.
const pending = new Map();
let nextCall = 1;
window.addEventListener('message', (event) => {
  const data = event.data;
  if (event.source !== window.parent || !data || typeof data.adminReply !== 'number') return;
  const done = pending.get(data.adminReply);
  if (!done) return;
  pending.delete(data.adminReply);
  done(data.result || { ok: false, error: 'Tidak ada jawaban.' });
});

function viaParent(body) {
  return new Promise((resolve) => {
    const id = nextCall++;
    const timer = setTimeout(() => {
      if (pending.delete(id)) resolve({ ok: false, error: 'Server tidak menjawab.' });
    }, 15000);
    pending.set(id, (res) => { clearTimeout(timer); resolve(res); });
    window.parent.postMessage({ adminCall: id, body }, '*');
  });
}

async function api(body) {
  if (!active) throw new Error('Panel sudah ditutup.');
  const handler = window.webkit?.messageHandlers?.city;
  if (handler) return handler.postMessage(body);
  if (window.parent && window.parent !== window) return viaParent(body);
  throw new Error('Jembatan kota tidak tersedia.');
}

// ---------- toast ----------

let toastTimer = null;
function toast(text, ok) {
  const el = $('toast');
  el.textContent = String(text || '');
  el.className = 'show ' + (ok ? 'ok' : 'err');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, 3200);
}

async function run(body, label) {
  try {
    const res = await api(body);
    if (res && res.ok === false) throw new Error(res.error || 'Aksi ditolak.');
    toast(label, true);
    return res;
  } catch (err) {
    toast(err?.message || String(err), false);
    return null;
  }
}

// ---------- rendering ----------

function playerCard(p) {
  const card = document.createElement('div');
  card.className = 'card';
  card.dataset.id = String(p.id);
  card.setAttribute('role', 'button');
  card.setAttribute('aria-selected', selected === p.id ? 'true' : 'false');

  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = p.name || 'Tanpa nama';

  const id = document.createElement('span');
  id.className = 'id';
  id.textContent = '#' + p.id;

  const sub = document.createElement('span');
  sub.className = 'sub';
  const duty = p.onduty ? ' · dinas' : '';
  sub.textContent = `${p.job} ${p.grade}${duty} · ${p.cash.toLocaleString('en-US')} cash · ${p.x}, ${p.y}, ${p.z}`;

  card.append(name, id, sub);
  card.onclick = () => {
    selected = selected === p.id ? null : p.id;
    renderPlayers();
    syncTargets();
  };
  return card;
}

function renderPlayers() {
  const q = $('q').value.trim().toLowerCase();
  const list = $('players');
  const players = (snapshot?.players || []).filter((p) => {
    if (!q) return true;
    return String(p.id).includes(q)
      || (p.name || '').toLowerCase().includes(q)
      || (p.job || '').toLowerCase().includes(q);
  });

  list.replaceChildren(...players.map(playerCard));
  $('players-empty').hidden = players.length > 0;
}

function fillSelect(el, options, keepValue) {
  const prev = keepValue ? el.value : null;
  el.replaceChildren(...options.map((o) => {
    const opt = document.createElement('option');
    opt.value = String(o.value);
    opt.textContent = o.label;
    return opt;
  }));
  if (prev && options.some((o) => String(o.value) === prev)) el.value = prev;
}

function syncTargets() {
  const players = snapshot?.players || [];
  const opts = players.map((p) => ({ value: p.id, label: `#${p.id} ${p.name || ''}`.trim() }));
  for (const id of ['tp-target', 'mod-target', 'job-target', 'act-target']) {
    const el = $(id);
    fillSelect(el, opts, true);
    if (selected != null && players.some((p) => p.id === selected)) el.value = String(selected);
  }
  const notify = $('notify-target');
  fillSelect(notify, [{ value: -1, label: 'Semua pemain' }, ...opts], true);
}

function renderWorld() {
  const chips = $('weathers');
  const current = String(snapshot?.weather || '').toUpperCase();
  chips.replaceChildren(...(snapshot?.weathers || []).map((w) => {
    const b = document.createElement('button');
    b.textContent = w.toLowerCase();
    b.setAttribute('aria-pressed', w === current ? 'true' : 'false');
    b.onclick = async () => {
      const res = await run({ action: 'admin.weather', weather: w }, 'Cuaca: ' + w.toLowerCase());
      if (res) await refresh();
    };
    return b;
  }));

  const minutes = Number(snapshot?.hour ?? 12) * 60 + Number(snapshot?.minute ?? 0);
  $('hour').value = String(Math.floor(minutes / 60) % 24);
  $('minute').value = String(minutes % 60);

  const spawns = snapshot?.spawns || [];
  fillSelect($('tp-spawn'), spawns.map((s) => ({ value: s.id, label: s.label })), true);
}

function renderJobs() {
  const jobs = snapshot?.jobs || [];
  const opts = jobs.map((j) => ({
    value: j.name || j.id || j,
    label: j.label || j.name || String(j),
  }));
  fillSelect($('job-name'), opts, true);
}

function renderFlags() {
  const box = $('flags');
  const flags = snapshot?.flags || [];
  if (!flags.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Tidak ada flag terbaru.';
    box.replaceChildren(p);
    return;
  }
  box.replaceChildren(...flags.map((f) => {
    const card = document.createElement('div');
    card.className = 'card';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = f.reason || f.kind || 'flag';
    const id = document.createElement('span');
    id.className = 'id';
    id.textContent = '#' + (f.source ?? '?');
    const sub = document.createElement('span');
    sub.className = 'sub';
    const when = f.at ? new Date(f.at * 1000).toLocaleTimeString('id-ID') : '';
    sub.textContent = [when, f.detail || ''].filter(Boolean).join(' · ');
    card.append(name, id, sub);
    return card;
  }));
}

function renderHeader() {
  const you = snapshot?.you;
  $('who').textContent = you ? `${you.name || 'Admin'} · #${you.id}` : 'Memuat…';
  $('online').textContent = String(snapshot?.online ?? 0);
  $('online').nextElementSibling.textContent = `/ ${snapshot?.maxPlayers ?? 0}`;
}

function renderAll() {
  renderHeader();
  renderPlayers();
  renderWorld();
  renderJobs();
  renderFlags();
  syncTargets();
}

// ---------- data ----------

async function refresh() {
  try {
    const res = await api({ action: 'admin.state' });
    if (!res || res.ok === false) throw new Error(res?.error || 'Gagal memuat.');
    snapshot = res;
    renderAll();
  } catch (err) {
    toast(err?.message || String(err), false);
  }
}

// ---------- theme ----------

let themeDoc = null;

function renderTheme() {
  if (!themeDoc) return;
  $('theme-enabled').checked = !!themeDoc.enabled;
  $('theme-css').value = themeDoc.css || '';
  $('theme-js').value = themeDoc.js || '';

  const colors = $('theme-colors');
  colors.textContent = '';
  for (const [key, value] of Object.entries(themeDoc.colors || {})) {
    const row = document.createElement('div');
    row.className = 'row';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = key;
    const val = document.createElement('span');
    val.className = 'sub';
    val.textContent = value;
    const swatch = document.createElement('span');
    swatch.className = 'dot';
    swatch.style.background = value;
    const del = document.createElement('button');
    del.textContent = 'Hapus';
    del.className = 'danger';
    del.onclick = async () => {
      const res = await run({ action: 'admin.theme', colors: { [key]: '' } }, 'Warna dihapus: ' + key);
      if (res?.theme) { themeDoc = res.theme; renderTheme(); }
    };
    row.append(swatch, name, val, del);
    colors.append(row);
  }

  const html = $('theme-html');
  html.textContent = '';
  for (const [marker, doc] of Object.entries(themeDoc.htmlOverrides || {})) {
    const row = document.createElement('div');
    row.className = 'row';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = marker;
    const size = document.createElement('span');
    size.className = 'sub';
    size.textContent = doc.length + ' B';
    const del = document.createElement('button');
    del.textContent = 'Hapus';
    del.className = 'danger';
    del.onclick = async () => {
      const res = await run({ action: 'admin.theme', htmlOverrides: { [marker]: '' } }, 'Override dihapus.');
      if (res?.theme) { themeDoc = res.theme; renderTheme(); }
    };
    row.append(name, size, del);
    html.append(row);
  }
}

async function loadTheme() {
  try {
    const res = await api({ action: 'admin.theme' });
    if (res && res.theme) {
      themeDoc = res.theme;
      renderTheme();
    }
  } catch (err) {
    toast(err?.message || String(err), false);
  }
}

async function saveTheme(patch, label) {
  const res = await run({ action: 'admin.theme', ...patch }, label);
  if (res?.theme) {
    themeDoc = res.theme;
    renderTheme();
  }
}

// ---------- tabs ----------

function selectTab(name) {
  for (const b of document.querySelectorAll('#tabs button')) {
    b.setAttribute('aria-selected', b.dataset.tab === name ? 'true' : 'false');
  }
  for (const s of document.querySelectorAll('.panel')) {
    s.hidden = s.id !== 'tab-' + name;
  }
}

// ---------- wiring ----------

function bind() {
  for (const b of document.querySelectorAll('#tabs button')) {
    b.onclick = () => selectTab(b.dataset.tab);
  }

  $('q').oninput = renderPlayers;
  $('refresh').onclick = refresh;

  $('set-time').onclick = async () => {
    const hour = Number($('hour').value);
    const minute = Number($('minute').value);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return toast('Jam harus 0–23.', false);
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) return toast('Menit harus 0–59.', false);
    const res = await run({ action: 'admin.time', hour, minute }, 'Waktu diperbarui.');
    if (res) await refresh();
  };

  $('tp-go').onclick = async () => {
    const target = Number($('tp-target').value);
    const spawn = $('tp-spawn').value;
    if (!target) return toast('Pilih pemain dulu.', false);
    if (!spawn) return toast('Pilih titik tujuan.', false);
    await run({ action: 'admin.tp', target, spawn }, `Pemain #${target} dipindahkan.`);
  };

  $('notify-send').onclick = async () => {
    const text = $('notify-text').value.trim();
    if (!text) return toast('Isi pesan dulu.', false);
    const target = Number($('notify-target').value);
    await run({
      action: 'admin.notify',
      target: Number.isFinite(target) ? target : -1,
      text,
      title: $('notify-title').value.trim(),
      kind: $('notify-kind').value,
      important: $('notify-important').checked,
    }, target === -1 ? 'Notifikasi terkirim ke semua.' : `Notifikasi terkirim ke #${target}.`);
    $('notify-text').value = '';
  };

  $('announce-send').onclick = async () => {
    const text = $('announce-text').value.trim();
    if (!text) return toast('Isi pengumuman dulu.', false);
    await run({ action: 'admin.announce', text }, 'Pengumuman disiarkan.');
    $('announce-text').value = '';
  };

  const money = async (sign) => {
    const target = Number($('mod-target').value);
    const amount = Number($('mod-amount').value);
    if (!target) return toast('Pilih pemain dulu.', false);
    if (!Number.isInteger(amount) || amount <= 0) return toast('Nominal harus bilangan bulat positif.', false);
    const res = await run({
      action: 'admin.money', target, account: $('mod-account').value, amount: sign * amount,
    }, sign > 0 ? 'Uang ditambahkan.' : 'Uang ditarik.');
    if (res) await refresh();
  };
  $('money-add').onclick = () => money(1);
  $('money-take').onclick = () => money(-1);

  $('item-give').onclick = async () => {
    const target = Number($('mod-target').value);
    const item = $('item-name').value.trim();
    const qty = Number($('item-qty').value);
    if (!target) return toast('Pilih pemain dulu.', false);
    if (!item) return toast('Nama item wajib diisi.', false);
    if (!Number.isInteger(qty) || qty < 1) return toast('Jumlah minimal 1.', false);
    await run({ action: 'admin.item', target, item, qty }, 'Item diberikan.');
  };

  $('job-set').onclick = async () => {
    const target = Number($('job-target').value);
    const job = $('job-name').value;
    const grade = Number($('job-grade').value);
    if (!target) return toast('Pilih pemain dulu.', false);
    if (!job) return toast('Pilih job dulu.', false);
    const res = await run({ action: 'admin.setjob', target, job, grade: Number.isInteger(grade) ? grade : 0 }, 'Job diperbarui.');
    if (res) await refresh();
  };

  $('revive').onclick = async () => {
    const target = Number($('act-target').value);
    if (!target) return toast('Pilih pemain dulu.', false);
    await run({ action: 'admin.revive', target }, `Pemain #${target} dihidupkan.`);
  };

  $('kick').onclick = async () => {
    const target = Number($('act-target').value);
    if (!target) return toast('Pilih pemain dulu.', false);
    const res = await run({ action: 'admin.kick', target, reason: 'Dikeluarkan admin' }, `Pemain #${target} dikeluarkan.`);
    if (res) await refresh();
  };

  $('ban').onclick = async () => {
    const target = $('ban-target').value.trim();
    if (!target) return toast('Isi Discord ID atau source.', false);
    await run({
      action: 'admin.ban', target,
      reason: $('ban-reason').value.trim() || 'pelanggaran',
    }, 'Ban diterapkan.');
    $('ban-target').value = '';
    $('ban-reason').value = '';
  };

  $('unban').onclick = async () => {
    const target = $('ban-target').value.trim();
    if (!target) return toast('Isi Discord ID.', false);
    await run({ action: 'admin.unban', target }, 'Ban dicabut.');
    $('ban-target').value = '';
  };

  $('theme-reload').onclick = () => loadTheme();
  $('theme-save').onclick = () => saveTheme({
    enabled: $('theme-enabled').checked,
    css: $('theme-css').value,
    js: $('theme-js').value,
  }, 'Tema disimpan.');
  $('theme-reset').onclick = () => saveTheme({ reset: true }, 'Tema direset.');
  $('theme-color-add').onclick = async () => {
    const key = $('theme-color-key').value.trim().toLowerCase();
    const value = $('theme-color-value').value.trim();
    if (!key || !value) return toast('Isi nama dan nilai warna.', false);
    await saveTheme({ colors: { [key]: value } }, 'Warna ditambah: ' + key);
    $('theme-color-key').value = '';
    $('theme-color-value').value = '';
  };
  $('theme-html-add').onclick = async () => {
    const marker = $('theme-html-key').value.trim();
    const doc = $('theme-html-value').value;
    if (!marker || !doc) return toast('Isi penanda dan HTML.', false);
    await saveTheme({ htmlOverrides: { [marker]: doc } }, 'Override HTML disimpan.');
    $('theme-html-key').value = '';
    $('theme-html-value').value = '';
  };

  $('close').onclick = () => {
    active = false;
    // The panel lives in an iframe inside the inventory view; the parent owns
    // the frame, so ask it to remove us rather than tearing down the city UI.
    try { window.parent?.postMessage({ adminClose: true }, '*'); } catch (_) {}
  };
}

// ---------- lifecycle ----------

window.addEventListener('DOMContentLoaded', async () => {
  bind();
  active = true;
  await refresh();
  // The panel is a read-mostly tool; a slow poll keeps the player list honest
  // without competing with the game's own event pump.
  setInterval(() => { if (active) refresh(); }, 15000);
});

window.addEventListener('pagehide', () => { active = false; });

// The native shell can push a close when the player walks away or opens a menu.
window.adminEvent = (name, data) => {
  if (name === 'close') { active = false; return; }
  if (name === 'refresh' && active) return refresh();
  if (name === 'open' && !active) { active = true; return refresh(); }
};
