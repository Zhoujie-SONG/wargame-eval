(() => {
  'use strict';
  document.querySelectorAll('.track-col').forEach((link) => {
    link.addEventListener('pointermove', (event) => {
      const rect = link.getBoundingClientRect();
      link.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      link.style.setProperty('--my', `${event.clientY - rect.top}px`);
    });
  });
})();
