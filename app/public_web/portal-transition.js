(() => {
  'use strict';
  const KEY = 'wargame.portalRadial.v1';
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function applyOrigin() {
    try {
      const raw = sessionStorage.getItem(KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data && Date.now() - Number(data.ts || 0) < 5000 && Number.isFinite(data.x) && Number.isFinite(data.y)) {
        document.documentElement.style.setProperty('--pt-x', `${data.x}px`);
        document.documentElement.style.setProperty('--pt-y', `${data.y}px`);
      }
      sessionStorage.removeItem(KEY);
    } catch (_) {}
  }

  // Apply synchronously in <head> before first paint and on pagereveal
  applyOrigin();
  window.addEventListener('pagereveal', applyOrigin);

  function isPlainClick(ev, link) {
    return (
      ev.button === 0 &&
      !ev.metaKey &&
      !ev.ctrlKey &&
      !ev.shiftKey &&
      !ev.altKey &&
      !link.target &&
      !link.hasAttribute('download')
    );
  }

  let navigating = false;
  document.addEventListener('click', (ev) => {
    if (navigating || reduced()) return;
    const trackLink = ev.target.closest('a.track-col[href]');
    const homeLink = !trackLink && ev.target.closest('a[href="/"]');
    const link = trackLink || homeLink;
    if (!link || !isPlainClick(ev, link)) return;

    const href = link.getAttribute('href');
    if (!href || href === location.pathname) return;

    const rect = link.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);

    document.documentElement.style.setProperty('--pt-x', `${x}px`);
    document.documentElement.style.setProperty('--pt-y', `${y}px`);
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ x, y, ts: Date.now() }));
    } catch (_) {}

    if (!trackLink) return;

    // Brief 130ms luminous pulse on the clicked button, then radial expansion reveals the new track
    ev.preventDefault();
    navigating = true;
    link.classList.add('is-chosen');
    if (document.body) document.body.classList.add('pt-portal-leaving');

    setTimeout(() => {
      window.location.href = href;
    }, 130);
  });

  window.addEventListener('pageshow', () => {
    navigating = false;
    if (document.body) document.body.classList.remove('pt-portal-leaving');
    document.querySelectorAll('.track-col.is-chosen').forEach((el) => el.classList.remove('is-chosen'));
  });
})();
