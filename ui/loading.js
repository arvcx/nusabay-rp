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
  $('title').textContent = cfg.brand || 'NusaBay Roleplay';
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

  const setDots = (i) => {
    [...dotsEl.children].forEach((d, idx) => {
      const bar = d.firstChild;
      if (bar.getAnimations) bar.getAnimations().forEach((a) => a.cancel());
      d.classList.toggle('is-active', idx === i);
      if (idx === i && bar.animate) {
        bar.animate([{ width: '0%' }, { width: '100%' }], {
          duration: cfg.slideDuration || 6500, easing: 'linear', fill: 'forwards'
        });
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
    img.style.backgroundImage = 'url("' + s.src + '")';
    el.appendChild(img);
    const prev = [...stage.children];
    stage.appendChild(el);
    if (!reduced && img.animate) {
      img.animate([
        { transform: 'scale(1.16) translate(-1.5%,1%)' },
        { transform: 'scale(1.03) translate(1%,-1%)' }
      ], { duration: (cfg.slideDuration || 6500) + 1200, easing: 'ease-out', fill: 'forwards' });
    }
    if (el.animate) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced ? 150 : 900, easing: 'ease-out', fill: 'both' });
    }
    setTimeout(() => prev.forEach((p) => p.remove()), 1000);
    $('capIndex').textContent = pad(i + 1);
    $('capTitle').textContent = s.caption || '';
    $('capSub').textContent = s.sub || '';
    setDots(i);
    clearTimeout(slideTimer);
    slideTimer = setTimeout(() => go(current + 1), cfg.slideDuration || 6500);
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
    if (bar.animate) {
      bar.getAnimations().forEach((a) => a.cancel());
      bar.animate([{ width: '0%' }, { width: '100%' }], {
        duration: cfg.tipDuration || 7000, easing: 'linear', fill: 'forwards'
      });
    }
  };
  if (tips.length) {
    $('tipTitle').textContent = cfg.tipTitle || 'Info';
    nextTip();
    setInterval(nextTip, cfg.tipDuration || 7000);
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
  window.fiveindStart = (name, notice, progress) => {
    $('welcome').textContent = name ? 'Selamat datang, ' + name : 'Selamat datang di kota';
    $('notice').textContent = notice || '';
    window.fiveindSetProgress(progress);
    return true;
  };
  window.fiveindSetProgress(0);
  go(0);
  requestAnimationFrame(() => requestAnimationFrame(() => app.classList.add('is-ready')));
})();
