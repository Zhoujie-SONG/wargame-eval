(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let inView = true;

  function syncBg() {
    const bg = window.__portalBg;
    if (!bg) return;
    bg.setPaused('view', !inView);
    bg.setPaused('hidden', document.hidden);
    bg.setPaused('reduced', reduced.matches);
  }

  const portalAnchor = document.querySelector('#portal');
  if (portalAnchor) {
    new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncBg();
    }, { rootMargin: '60px 0px 0px' }).observe(portalAnchor);
  }
  document.addEventListener('visibilitychange', syncBg);
  reduced.addEventListener('change', syncBg);
  syncBg();

  document.querySelectorAll('.track-col').forEach((link) => {
    link.addEventListener('pointermove', (event) => {
      const rect = link.getBoundingClientRect();
      link.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      link.style.setProperty('--my', `${event.clientY - rect.top}px`);
    });
  });
})();
