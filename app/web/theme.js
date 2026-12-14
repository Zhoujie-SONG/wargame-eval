const situationSystemTheme = matchMedia('(prefers-color-scheme: dark)');
let situationSavedTheme;
try {
  situationSavedTheme = localStorage.getItem('theme');
} catch {
  // System preference still applies when storage is unavailable.
}

function currentTheme() {
  return document.documentElement.dataset.theme;
}

function applySituationTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const toggle = document.getElementById('theme-toggle');
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(theme === 'dark'));
    toggle.title = theme === 'dark' ? '切换到浅色模式' : '切换到深色模式';
  }
  document.querySelectorAll('img.competition-chart[src*="/charts/"], a[download][href*="/charts/"][href*="/api/evaluation-batches/"], [data-png*="/api/evaluation-batches/"]').forEach(element => {
    const attribute = element.tagName === 'IMG' ? 'src' : element.tagName === 'A' ? 'href' : 'data-png';
    const url = new URL(element.getAttribute(attribute), location.href);
    url.searchParams.set('theme', theme);
    element.setAttribute(attribute, url.pathname + url.search);
  });
}

const useSystemTheme = () => applySituationTheme(situationSystemTheme.matches ? 'dark' : 'light');
if (situationSavedTheme === 'dark' || situationSavedTheme === 'light') {
  applySituationTheme(situationSavedTheme);
} else {
  situationSavedTheme = null;
  useSystemTheme();
}

situationSystemTheme.addEventListener('change', () => {
  if (!situationSavedTheme) useSystemTheme();
});

document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.getElementById('theme-toggle');
  applySituationTheme(currentTheme());
  toggle.hidden = false;
  let switching = false;
  toggle.addEventListener('click', async () => {
    if (switching) return;
    const nextTheme = currentTheme() === 'dark' ? 'light' : 'dark';
    const apply = () => {
      situationSavedTheme = nextTheme;
      try {
        localStorage.setItem('theme', nextTheme);
      } catch {
        // The choice remains active for this page when storage is unavailable.
      }
      applySituationTheme(nextTheme);
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply();
      return;
    }

    switching = true;
    try {
      if (document.startViewTransition) {
        await document.startViewTransition(apply).finished;
      } else {
        const options = { duration: 130, easing: 'ease-in-out' };
        await document.body.animate([{ opacity: 1 }, { opacity: 0.5 }], options).finished;
        apply();
        await document.body.animate([{ opacity: 0.5 }, { opacity: 1 }], options).finished;
      }
    } finally {
      switching = false;
    }
  });
});
