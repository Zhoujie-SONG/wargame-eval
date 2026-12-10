(() => {
  'use strict';
  const KEY = 'wargame.portalTransition.v1';
  const TRACK_COLORS = {
    situation: '#38bdf8',
    opponent: '#34d399',
    strategy: '#f87171',
    portal: '#60a5fa',
  };
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function ensureVeil(accent) {
    let veil = document.querySelector('.pt-veil');
    if (!veil) {
      veil = document.createElement('div');
      veil.className = 'pt-veil';
      veil.setAttribute('aria-hidden', 'true');
      document.body.appendChild(veil);
    }
    if (accent) veil.style.setProperty('--pt-accent', accent);
    return veil;
  }

  function cleanup() {
    document.body.classList.remove('pt-portal-leaving');
    document.querySelectorAll('.track-col.is-chosen').forEach((el) => el.classList.remove('is-chosen'));
    const veil = document.querySelector('.pt-veil');
    if (veil && !veil.classList.contains('is-exiting')) veil.remove();
  }

  // 1. Entry reveal when arriving from portal or returning to portal
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) {
      sessionStorage.removeItem(KEY);
      const data = JSON.parse(raw);
      if (!reduced() && data && Date.now() - Number(data.ts || 0) < 4000) {
        const veil = ensureVeil(data.color || TRACK_COLORS[data.track] || TRACK_COLORS.portal);
        veil.classList.add('is-entering');
        document.body.classList.add('pt-track-enter');
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            veil.classList.remove('is-entering');
            veil.classList.add('is-exiting');
          });
        });
        setTimeout(() => veil.remove(), 460);
        setTimeout(() => document.body.classList.remove('pt-track-enter'), 680);
      }
    }
  } catch (_) {}

  // 2. Intercept portal -> track clicks and track -> portal return clicks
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

    ev.preventDefault();
    navigating = true;

    const track = trackLink ? (trackLink.dataset.track || 'situation') : 'portal';
    const color = TRACK_COLORS[track] || TRACK_COLORS.portal;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ track, color, ts: Date.now() }));
    } catch (_) {}

    const veil = ensureVeil(color);
    if (trackLink) {
      trackLink.classList.add('is-chosen');
      document.body.classList.add('pt-portal-leaving');
    }

    requestAnimationFrame(() => {
      veil.classList.add('is-active');
    });

    const delay = trackLink ? 250 : 190;
    setTimeout(() => {
      window.location.href = href;
    }, delay);
  });

  // Restore cleanly if user presses browser Back (bfcache)
  window.addEventListener('pageshow', () => {
    navigating = false;
    cleanup();
  });
})();
