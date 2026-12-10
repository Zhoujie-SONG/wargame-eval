(() => {
  'use strict';
  const KEY = 'wargame.portalRadial.v1';
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setOrigin(x, y) {
    const r = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)));
    const root = document.documentElement.style;
    root.setProperty('--pt-x', `${x}px`);
    root.setProperty('--pt-y', `${y}px`);
    root.setProperty('--pt-r', `${r}px`);
  }

  function applyOrigin() {
    try {
      const raw = sessionStorage.getItem(KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data && Date.now() - Number(data.ts || 0) < 5000 && Number.isFinite(data.x) && Number.isFinite(data.y)) {
        setOrigin(data.x, data.y);
      }
      sessionStorage.removeItem(KEY);
    } catch (_) {}
  }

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

    setOrigin(x, y);
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ x, y, ts: Date.now() }));
    } catch (_) {}

    if (!trackLink) return;

    ev.preventDefault();
    navigating = true;
    link.classList.add('is-chosen');
    if (document.body) document.body.classList.add('pt-portal-leaving');

    setTimeout(() => {
      window.location.href = href;
    }, 110);
  });

  window.addEventListener('pageshow', () => {
    navigating = false;
    if (document.body) document.body.classList.remove('pt-portal-leaving');
    document.querySelectorAll('.track-col.is-chosen').forEach((el) => el.classList.remove('is-chosen'));
  });
})();
