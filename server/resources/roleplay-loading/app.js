/* City loading screen · portrait launch, landscape-ready game shell. */
(() => {
  'use strict';
  const cfg = window.KD_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const app = $('app');
  const slides = Array.isArray(cfg.slides) ? cfg.slides : [];
  const stage = $('stage');
  const dotsEl = $('dots');
  const railFill = $('railFill');
  const railNum = $('railNum');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  $('brandName').textContent = cfg.brand || 'NusaBay Roleplay';
  $('serverHost').textContent = cfg.host || 'nusabayrp.growtopia.loc.cc';
  $('title').textContent = 'NUSABAY';
  $('welcome').textContent = cfg.welcome || 'Selamat datang di kota';
  $('tagline').textContent = cfg.tagline || '';
  $('railTotal').textContent = pad(slides.length);
  $('capTotal').textContent = pad(slides.length);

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
    railNum.textContent = pad(i + 1);
    railFill.style.height = ((i + 1) / Math.max(1, slides.length) * 100) + '%';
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
          { transform: 'scale(1.055) translate(-.5%,.25%)' },
          { transform: 'scale(1) translate(.25%,-.15%)' }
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

  const tips = Array.isArray(cfg.tips) ? cfg.tips.slice() : [];
  let tipIdx = -1;
  const nextTip = () => {
    if (!tips.length) { $('tip').style.display = 'none'; return; }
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
    $('tipTitle').textContent = cfg.tipTitle || 'Info';
    nextTip();
    if (!reduced) setInterval(nextTip, cfg.tipDuration || 7000);
  } else {
    $('tip').style.display = 'none';
  }

  let stageReached = -1;
  window.fiveindSetProgress = (n) => {
    if (!Number.isFinite(n) || n <= stageReached) return;
    stageReached = Math.max(0, Math.min(100, Math.round(n)));
    $('fill').style.width = stageReached + '%';
    $('pct').textContent = String(stageReached);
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
  window.fiveindSetProgress(0);
  go(0);
  requestAnimationFrame(() => requestAnimationFrame(() => app.classList.add('is-ready')));
})();
