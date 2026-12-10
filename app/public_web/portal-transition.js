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

  function ensureBeam(accent) {
    let beam = document.querySelector('.pt-beam');
    if (!beam) {
      beam = document.createElement('div');
      beam.className = 'pt-beam';
      beam.setAttribute('aria-hidden', 'true');
      document.body.appendChild(beam);
    }
    if (accent) beam.style.setProperty('--pt-accent', accent);
    return beam;
  }

  function cleanup() {
    document.body.classList.remove('pt-portal-leaving');
    document.querySelectorAll('.track-col.is-chosen').forEach((el) => el.classList.remove('is-chosen'));
    const beam = document.querySelector('.pt-beam');
    if (beam && !beam.classList.contains('is-done')) beam.remove();
  }

  // Finish the top luminous beam smoothly on arrival (no full-screen curtain -> zero flash)
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) {
      sessionStorage.removeItem(KEY);
      const data = JSON.parse(raw);
      if (!reduced() && data && Date.now() - Number(data.ts || 0) < 4000) {
        const beam = ensureBeam(data.color || TRACK_COLORS[data.track] || TRACK_COLORS.portal);
        beam.classList.add('is-running');
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            beam.classList.remove('is-running');
            beam.classList.add('is-done');
          });
        });
        setTimeout(() => beam.remove(), 460);
      }
    }
  } catch (_) {}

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

    // For return-to-portal, let native @view-transition handle navigation immediately
    if (!trackLink) {
      const beam = ensureBeam(color);
      requestAnimationFrame(() => beam.classList.add('is-running'));
      return;
    }

    // For portal -> track: crisp 130ms dock confirmation + top beam, then native View Transition
    ev.preventDefault();
    navigating = true;
    trackLink.classList.add('is-chosen');
    document.body.classList.add('pt-portal-leaving');
    const beam = ensureBeam(color);
    requestAnimationFrame(() => beam.classList.add('is-running'));

    setTimeout(() => {
      window.location.href = href;
    }, 130);
  });

  window.addEventListener('pageshow', () => {
    navigating = false;
    cleanup();
  });
})();
