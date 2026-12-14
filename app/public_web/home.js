(() => {
  'use strict';
  const film = document.querySelector('.stage-bg video');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const still = document.createElement('canvas');
  still.className = 'valley-still';
  film.after(still);
  let inView = false;
  function syncFilm() {
    if (!inView || document.hidden || reduced.matches) {
      if (!inView && !reduced.matches && film.readyState >= 2 && !film.paused) {
        // Retain the last decoded frame while the camera moves, avoiding 4K
        // video resampling on every scroll event.
        still.width = Math.min(film.videoWidth, Math.max(1600, Math.round(innerWidth)));
        still.height = Math.round(still.width * film.videoHeight / film.videoWidth);
        still.getContext('2d', {alpha:false}).drawImage(film,0,0,still.width,still.height);
        film.parentElement.classList.add('has-still');
      }
      if (reduced.matches) film.parentElement.classList.remove('has-still');
      film.pause();
      return;
    }
    film.parentElement.classList.remove('has-still');
    film.play().catch(() => film.classList.remove('is-playing'));
  }
  film.addEventListener('playing', () => film.classList.add('is-playing'));
  film.addEventListener('error', () => film.classList.remove('is-playing'));
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    syncFilm();
  }, { rootMargin: '60px 0px 0px' }).observe(document.querySelector('#portal'));
  document.addEventListener('visibilitychange', syncFilm);
  reduced.addEventListener('change', syncFilm);

  document.querySelectorAll('.track-col').forEach((link) => {
    link.addEventListener('pointermove', (event) => {
      const rect = link.getBoundingClientRect();
      link.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      link.style.setProperty('--my', `${event.clientY - rect.top}px`);
    });
  });
})();
