// Light and dark mode. Load in <head>, without defer, so the page never flashes the wrong theme.
// Follows the device setting until the visitor picks a mode with the header button.
(() => {
  const KEY = 'coffeeshare-theme';
  const root = document.documentElement;
  const system = window.matchMedia('(prefers-color-scheme: dark)');

  const saved = () => {
    try {
      const v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : null;
    } catch (e) {
      return null;
    }
  };

  function apply(theme) {
    root.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'dark' ? '#0b0f16' : '#f1f4f9';
    const btn = document.getElementById('theme-toggle');
    if (btn) {
      const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }
  }

  const refresh = () => apply(saved() || (system.matches ? 'dark' : 'light'));

  refresh();

  if (system.addEventListener) {
    system.addEventListener('change', () => { if (!saved()) refresh(); });
  }

  // Keep other open tabs in step.
  window.addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === null) refresh();
  });

  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('theme-toggle');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const next = (saved() || root.dataset.theme) === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, next); } catch (e) {}
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still || !document.startViewTransition) { apply(next); return; }
      // The new colours grow out of the button.
      const box = btn.getBoundingClientRect();
      root.style.setProperty('--reveal-x', box.left + box.width / 2 + 'px');
      root.style.setProperty('--reveal-y', box.top + box.height / 2 + 'px');
      root.classList.add('theme-switching');
      const change = document.startViewTransition(() => apply(next));
      const end = () => root.classList.remove('theme-switching');
      change.ready.catch(() => {});
      change.finished.then(end, end);
    });
    apply(root.dataset.theme);
  });
})();
