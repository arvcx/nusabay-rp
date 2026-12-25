/* City loading screen: brand intro, photo slides, progress, help to Discord. */
(() => {
  'use strict';
  const cfg = window.KD_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const app = $('app');
  const slides = Array.isArray(cfg.slides) ? cfg.slides : [];
  const stage = $('stage');
  const dotsEl = $('dots');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const invite = String(cfg.discordInvite || 'https://discord.gg/hkQ7gGzcyA');
  const inviteShort = invite.replace(/^https?:\/\//, '');

  $('brandName').textContent = cfg.brand || 'NusaBay Roleplay';
  $('serverHost').textContent = cfg.host || 'nusabayrp.growtopia.loc.cc';
  $('title').textContent = 'NUSABAY';
  $('welcome').textContent = cfg.welcome || 'Selamat datang di kota';
  $('tagline').textContent = cfg.tagline || '';
  $('capTotal').textContent = pad(slides.length);
  $('helpText').textContent = cfg.helpText || '';
  $('inviteText').textContent = inviteShort;

  // ---- Intro: the wordmark builds letter by letter, then the layout takes over ----
  const word = $('introWord');
  'NUSABAY'.split('').forEach((ch, i) => {
    const s = document.createElement('span');
    s.textContent = ch;
    s.style.setProperty('--i', String(i));
    word.appendChild(s);
  });
  const introMs = reduced ? 0 : Math.max(1200, Number(cfg.introDuration) || 2200);
  const endIntro = () => {
    app.classList.remove('is-intro');
    app.classList.add('is-ready');
  };
  if (introMs === 0) endIntro(); else setTimeout(endIntro, introMs);

  // ---- Slides ----
  slides.forEach(() => {
    const d = document.createElement('span');
    d.className = 'dot';
    d.innerHTML = '<i></i>';
    dotsEl.appendChild(d);
  });

  let current = -1;
  let slideTimer = null;
  const slideDuration = Math.max(4000, Number(cfg.slideDuration) || 6500);

  const setDots = (i) => {
    [...dotsEl.children].forEach((d, idx) => {
      const bar = d.firstChild;
      if (bar.getAnimations) bar.getAnimations().forEach((a) => a.cancel());
      d.classList.toggle('is-active', idx === i);
      if (idx === i && bar.animate && !reduced) {
        bar.animate([{ width: '0%' }, { width: '100%' }], {
          duration: slideDuration, easing: 'linear', fill: 'forwards'
        });
      } else if (idx === i) {
        bar.style.width = '100%';
      }
    });
  };

  const go = (i) => {
    if (!slides.length) return;
    i = ((i % slides.length) + slides.length) % slides.length;
    if (i === current) return;
    current = i;
    const s = slides[i];
    const el = document.createElement('div');
    el.className = 'slide';
    const img = document.createElement('div');
    img.className = 'slide__img';
    const image = new Image();
    image.onload = () => {
      if (!reduced && img.animate && current === i) {
        img.animate([
          { transform: 'scale(1.06) translate(-.6%,.3%)' },
          { transform: 'scale(1) translate(.3%,-.2%)' }
        ], { duration: slideDuration + 500, easing: 'ease-out', fill: 'forwards' });
      }
    };
    image.src = s.src;
    img.style.backgroundImage = 'url("' + s.src.replace(/["\\]/g, '') + '")';
    el.appendChild(img);
    const prev = [...stage.children];
    stage.appendChild(el);
    if (!reduced && el.animate) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 900, easing: 'ease-out', fill: 'both' });
    }
    setTimeout(() => prev.forEach((p) => p.remove()), 1000);
    $('capIndex').textContent = pad(i + 1);
    $('capTitle').textContent = s.caption || '';
    $('capSub').textContent = s.sub || '';
    setDots(i);
    clearTimeout(slideTimer);
    if (!reduced) slideTimer = setTimeout(() => go(current + 1), slideDuration);
  };

  // ---- Tips ----
  const tips = Array.isArray(cfg.tips) ? cfg.tips.slice() : [];
  let tipIdx = -1;
  const nextTip = () => {
    tipIdx = (tipIdx + 1) % tips.length;
    const text = $('tipText');
    text.classList.add('is-out');
    setTimeout(() => {
      text.textContent = tips[tipIdx];
      $('tipCount').textContent = (tipIdx + 1) + ' / ' + tips.length;
      text.classList.remove('is-out');
    }, 260);
    const bar = $('tipTimer');
    if (!reduced && bar.animate) {
      bar.getAnimations().forEach((a) => a.cancel());
      bar.animate([{ width: '0%' }, { width: '100%' }], {
        duration: cfg.tipDuration || 7000, easing: 'linear', fill: 'forwards'
      });
    }
  };
  if (tips.length) {
    $('tipTitle').textContent = (cfg.tipTitle || 'Info').toUpperCase();
    nextTip();
    if (!reduced) setInterval(nextTip, cfg.tipDuration || 7000);
  } else {
    $('tip').style.display = 'none';
  }

  // ---- Help: every button opens the Discord server ----
  const helpStatus = $('helpStatus');
  let statusTimer = null;
  const say = (text) => {
    helpStatus.textContent = text;
    clearTimeout(statusTimer);
    if (text) statusTimer = setTimeout(() => { helpStatus.textContent = ''; }, 6000);
  };
  const openLink = (target) => {
    // Inside the game the page asks native code to open the link (the URL is owned
    // by native, never by this page). Elsewhere, such as a browser preview, fall back
    // to a normal tab, and if even that is blocked show the address to type.
    const bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nusabayLink;
    if (bridge) {
      try {
        bridge.postMessage({ action: 'open', target });
        say('Membuka Discord...');
        return;
      } catch (e) { /* fall through to the visible address */ }
    }
    const w = window.open(invite, '_blank', 'noopener');
    say(w ? 'Membuka Discord...' : 'Buka ' + inviteShort + ' di Safari untuk menghubungi admin.');
  };
  document.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      // Brief lock so a double tap does not open the app twice.
      btn.disabled = true;
      setTimeout(() => { btn.disabled = false; }, 1200);
      openLink(btn.dataset.open);
    });
  });

  // ---- Progress (native API: fiveindSetProgress / fiveindUpdate / fiveindStart) ----
  let stageReached = -1;
  let lastChangeAt = Date.now();
  let nudged = false;
  window.fiveindSetProgress = (n) => {
    if (!Number.isFinite(n) || n <= stageReached) return;
    stageReached = Math.max(0, Math.min(100, Math.round(n)));
    lastChangeAt = Date.now();
    $('fill').style.width = stageReached + '%';
    $('pct').textContent = String(stageReached);
    $('bar').setAttribute('aria-valuenow', String(stageReached));
    app.classList.toggle('is-done', stageReached >= 100);
    $('status').textContent = stageReached >= 100 ? 'Siap masuk kota' :
      stageReached >= 85 ? 'Hampir tiba' :
      stageReached >= 60 ? 'Menuju kota' :
      stageReached >= 20 ? 'Menyiapkan rute' : 'Menyiapkan perjalanan';
  };
  window.fiveindUpdate = (name, notice, progress) => {
    if (name) $('welcome').textContent = `SELAMAT DATANG, ${name}`;
    if (notice) $('notice').textContent = notice;
    window.fiveindSetProgress(progress);
    return true;
  };
  window.fiveindStart = (name, notice, progress) => {
    window.fiveindUpdate(name, notice, progress);
    if (current < 0) go(0);
    return true;
  };

  // If the number has not moved for a while, say so and point at the help card once.
  setInterval(() => {
    if (stageReached >= 100 || nudged) return;
    if (Date.now() - lastChangeAt < 45000) return;
    nudged = true;
    say('Memuat lebih lama dari biasanya. Jika tidak berubah, hubungi admin.');
    $('help').classList.add('help--nudge');
  }, 5000);

  window.fiveindSetProgress(0);
  go(0);
})();
