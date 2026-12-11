(() => {
  'use strict';

  // 1. 1:1 Cursor-following luminous glow on bottom dock buttons
  document.querySelectorAll('.track-dock .track-col').forEach((link) => {
    const track = (event) => {
      const rect = link.getBoundingClientRect();
      link.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      link.style.setProperty('--my', `${event.clientY - rect.top}px`);
    };
    link.addEventListener('pointerenter', track);
    link.addEventListener('pointermove', track);
  });

  // 2. Scroll World Continuous Camera-Flight Scrub Engine
  const runway = document.getElementById('sw-runway');
  const camera = document.getElementById('sw-camera');
  const reticle = document.getElementById('sw-reticle');
  const railFill = document.getElementById('sw-rail-fill');
  const scenes = [...document.querySelectorAll('.sw-scene[data-scene]')];
  const dots = [...document.querySelectorAll('.sw-dot[data-chapter]')];
  const dockLinks = [...document.querySelectorAll('.track-dock .track-col')];
  const scrollCue = document.getElementById('sw-scroll-cue');

  if (!runway || !camera || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // Spatial camera keyframes over the 4K hex battlefield (tx%, ty%, scale, rotDeg, accent)
  const CHAPTERS = [
    { p: 0.00, tx: 0.0,  ty: 0.0,  s: 1.04, r: 0,   accent: '#60a5fa', track: null },
    { p: 0.34, tx: -9.5, ty: -4.5, s: 1.34, r: 18,  accent: '#38bdf8', track: 'situation' },
    { p: 0.67, tx: 1.5,  ty: -9.5, s: 1.44, r: 42,  accent: '#34d399', track: 'opponent' },
    { p: 1.00, tx: 10.5, ty: 5.5,  s: 1.38, r: 68,  accent: '#f87171', track: 'strategy' },
  ];

  let targetP = 0;
  let currentP = 0;
  let activeIndex = 0;
  let rafId = 0;

  function maxScroll() {
    return Math.max(1, runway.offsetHeight - window.innerHeight);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function sampleCamera(p) {
    if (p <= CHAPTERS[0].p) return CHAPTERS[0];
    for (let i = 0; i < CHAPTERS.length - 1; i++) {
      const a = CHAPTERS[i];
      const b = CHAPTERS[i + 1];
      if (p <= b.p) {
        const local = (p - a.p) / (b.p - a.p);
        // Smoothstep easing between camera stops
        const e = local * local * (3 - 2 * local);
        return {
          tx: lerp(a.tx, b.tx, e),
          ty: lerp(a.ty, b.ty, e),
          s: lerp(a.s, b.s, e),
          r: lerp(a.r, b.r, e),
        };
      }
    }
    return CHAPTERS[CHAPTERS.length - 1];
  }

  function chapterFromProgress(p) {
    if (p < 0.18) return 0;
    if (p < 0.50) return 1;
    if (p < 0.82) return 2;
    return 3;
  }

  function setChapterUI(idx) {
    if (idx === activeIndex) return;
    activeIndex = idx;
    const ch = CHAPTERS[idx];
    document.documentElement.style.setProperty('--sw-accent', ch.accent);

    scenes.forEach((el, i) => {
      el.classList.toggle('is-active', i === idx);
      el.classList.toggle('is-past', i < idx);
    });
    dots.forEach((btn, i) => {
      btn.classList.toggle('is-active', i === idx);
      btn.setAttribute('aria-current', i === idx ? 'true' : 'false');
    });
    dockLinks.forEach((link) => {
      link.classList.toggle('is-chapter-focus', Boolean(ch.track && link.dataset.track === ch.track));
    });
  }

  function renderFrame() {
    currentP += (targetP - currentP) * 0.12;
    if (Math.abs(targetP - currentP) < 0.0004) {
      currentP = targetP;
      rafId = 0;
    } else {
      rafId = requestAnimationFrame(renderFrame);
    }

    const cam = sampleCamera(currentP);
    camera.style.transform = `translate3d(${cam.tx.toFixed(2)}%, ${cam.ty.toFixed(2)}%, 0) scale(${cam.s.toFixed(4)})`;
    if (reticle) {
      reticle.style.transform = `rotate(${cam.r.toFixed(2)}deg) scale(${(0.96 + currentP * 0.12).toFixed(3)})`;
      reticle.style.opacity = (0.28 + (currentP > 0.12 ? 0.24 : 0)).toFixed(2);
    }
    if (railFill) {
      railFill.style.transform = `scaleY(${Math.max(0.04, currentP).toFixed(4)})`;
    }

    setChapterUI(chapterFromProgress(currentP));
  }

  function onScroll() {
    targetP = Math.min(1, Math.max(0, window.scrollY / maxScroll()));
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }

  function jumpToChapter(index) {
    const p = CHAPTERS[index]?.p ?? 0;
    window.scrollTo({ top: Math.round(p * maxScroll()), behavior: 'smooth' });
  }

  dots.forEach((btn) => {
    btn.addEventListener('click', () => jumpToChapter(Number(btn.dataset.chapter || 0)));
  });
  if (scrollCue) {
    scrollCue.addEventListener('click', () => jumpToChapter(1));
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  onScroll();
})();
