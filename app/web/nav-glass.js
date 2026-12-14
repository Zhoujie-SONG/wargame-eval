const topbar = document.querySelector('.topbar');
const surface = topbar.querySelector('.nav-glass-surface');
const pointerLighting = matchMedia(
  '(min-width: 961px) and (hover: hover) and (prefers-reduced-motion: no-preference) and (prefers-reduced-transparency: no-preference) and (prefers-contrast: no-preference) and (forced-colors: none)',
);
const bar = surface.parentElement;
let frame = 0;
let pointerX;
let pointerY;

bar.addEventListener('pointermove', (event) => {
  if (!pointerLighting.matches || event.pointerType === 'touch') return;
  pointerX = event.clientX;
  pointerY = event.clientY;
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const { left, top } = surface.getBoundingClientRect();
    surface.style.setProperty('--glint-x', `${pointerX - left}px`);
    surface.style.setProperty('--glint-y', `${pointerY - top}px`);
    surface.setAttribute('data-glint', '');
  });
}, { passive: true });

function clearGlint() {
  cancelAnimationFrame(frame);
  frame = 0;
  surface.removeAttribute('data-glint');
}

bar.addEventListener('pointerleave', clearGlint);
pointerLighting.addEventListener('change', clearGlint);

// Switch label contrast when the middle of the nav passes the hero.
new IntersectionObserver(([entry]) => {
  topbar.toggleAttribute('data-glass-over-content', !entry.isIntersecting);
}, { rootMargin: '-32px 0px 0px' }).observe(document.querySelector('.hero'));
