(() => {
  'use strict';
  const KEY = 'wargame.portalTopGlow.v1';
  const TRACK_COLORS = {
    situation: '#38bdf8',
    opponent: '#34d399',
    strategy: '#f87171',
    portal: '#60a5fa',
  };
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function ensureGlow(accent) {
    let glow = document.querySelector('.pt-top-glow');
    if (!glow) {
      glow = document.createElement('div');
      glow.className = 'pt-top-glow';
      glow.setAttribute('aria-hidden', 'true');
      (document.body || document.documentElement).appendChild(glow);
    }
    if (accent) glow.style.setProperty('--pt-accent', accent);
    return glow;
  }

  function cleanup() {
    if (document.body) document.body.classList.remove('pt-portal-leaving');
    document.querySelectorAll('.track-col.is-chosen').forEach((el) => el.classList.remove('is-chosen'));
    const glow = document.querySelector('.pt-top-glow');
    if (glow && !glow.classList.contains('is-fading')) glow.remove();
  }

  function playArrivalGlow() {
    try {
      const raw = sessionStorage.getItem(KEY);
      if (!raw) return;
      sessionStorage.removeItem(KEY);
      const data = JSON.parse(raw);
      if (reduced() || !data || Date.now() - Number(data.ts || 0) > 4000) return;

      const glow = ensureGlow(data.color || TRACK_COLORS[data.track] || TRACK_COLORS.portal);
      glow.classList.add('is-arrived');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          glow.classList.remove('is-arrived');
          glow.classList.add('is-fading');
        });
      });
      setTimeout(() => glow.remove(), 660);
    } catch (_) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', playArrivalGlow, { once: true });
  } else {
    playArrivalGlow();
  }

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

    const track = trackLink ? (trackLink.dataset.track || 'situation') : 'portal';
    const color = TRACK_COLORS[track] || TRACK_COLORS.portal;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ track, color, ts: Date.now() }));
    } catch (_) {}

    ev.preventDefault();
    navigating = true;

    const glow = ensureGlow(color);
    if (trackLink) {
      trackLink.classList.add('is-chosen');
      if (document.body) document.body.classList.add('pt-portal-leaving');
    }
    requestAnimationFrame(() => glow.classList.add('is-active'));

    setTimeout(() => {
      window.location.href = href;
    }, trackLink ? 240 : 180);
  });

  window.addEventListener('pageshow', () => {
    navigating = false;
    cleanup();
  });
})();
