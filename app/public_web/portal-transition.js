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
  const root = document.documentElement;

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

  function readArrival() {
    try {
      const raw = sessionStorage.getItem(KEY);
      if (!raw) return null;
      sessionStorage.removeItem(KEY);
      const data = JSON.parse(raw);
      return !reduced() && data && Date.now() - Number(data.ts || 0) <= 4000 ? data : null;
    } catch (_) {
      return null;
    }
  }

  const arrival = readArrival();

  function fadeInContent() {
    if (reduced()) return;
    root.classList.add('pt-fade-arriving');
    setTimeout(() => root.classList.remove('pt-fade-arriving'), 360);
  }

  if (arrival) {
    if ('onpagereveal' in window) {
      window.addEventListener('pagereveal', (event) => {
        if (event.viewTransition) {
          event.viewTransition.ready.catch(fadeInContent);
        } else {
          fadeInContent();
        }
      }, { once: true });
    } else {
      fadeInContent();
    }
  }

  function playArrivalGlow() {
    if (!arrival) return;
    const glow = ensureGlow(arrival.color || TRACK_COLORS[arrival.track] || TRACK_COLORS.portal);
    glow.classList.add('is-arrived');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        glow.classList.remove('is-arrived');
        glow.classList.add('is-fading');
      });
    });
    setTimeout(() => glow.remove(), 660);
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

  const prefetched = new Set();
  function prefetch(href) {
    if (!href || href === location.pathname || prefetched.has(href)) return;
    prefetched.add(href);
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.as = 'document';
    link.href = href;
    document.head.appendChild(link);
  }

  function warmLink(ev) {
    const el = ev.target && ev.target.closest && ev.target.closest('a.track-col[href], .chapter a[data-track], a[href="/"]');
    if (el) prefetch(el.getAttribute('href'));
  }
  document.addEventListener('pointerenter', warmLink, true);
  document.addEventListener('focusin', warmLink);
  document.addEventListener('pointerdown', warmLink, { passive: true });

  let navigating = false;
  document.addEventListener('click', (ev) => {
    if (ev.defaultPrevented || reduced()) return;
    const trackLink = ev.target.closest('a.track-col[href], .chapter a[data-track]');
    const homeLink = !trackLink && ev.target.closest('a[href="/"]');
    const link = trackLink || homeLink;
    if (!link || !isPlainClick(ev, link)) return;

    const href = link.getAttribute('href');
    if (!href || href === location.pathname) return;
    ev.preventDefault();
    if (navigating) return;
    navigating = true;

    prefetch(href);
    // Pause 4K background video immediately so GPU is free for View Transition snapshot & cross-fade
    const bgVideo = document.querySelector('.stage-bg video');
    if (bgVideo && !bgVideo.paused) bgVideo.pause();

    const currentTrack = location.pathname.match(/^\/tracks\/([^/]+)/)?.[1];
    const track = trackLink ? (trackLink.dataset.track || 'situation') : (currentTrack || 'portal');
    const color = TRACK_COLORS[track] || TRACK_COLORS.portal;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ track, color, ts: Date.now() }));
    } catch (_) {}

    const glow = ensureGlow(color);
    if (trackLink) {
      trackLink.classList.add('is-chosen');
      if (document.body) document.body.classList.add('pt-portal-leaving');
    }
    requestAnimationFrame(() => glow.classList.add('is-active'));

    setTimeout(() => {
      window.location.href = href;
    }, trackLink ? 120 : 90);
  });

  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    navigating = false;
    root.classList.remove('pt-fade-arriving');
    cleanup();
    const bgVideo = document.querySelector('.stage-bg video');
    if (bgVideo && bgVideo.paused && window.scrollY < 100 && bgVideo.readyState >= 2) {
      bgVideo.play().catch(() => {});
    }
  });
})();
