'use strict';
// Aplica o tema antes de desenhar a tela (evita piscar escuro → claro).
(function () {
  let pref = 'auto';
  try { pref = (JSON.parse(localStorage.getItem('contas-prefs')) || {}).theme || 'auto'; } catch {}
  const mq = window.matchMedia('(prefers-color-scheme: light)');
  function apply(p) {
    const t = p === 'auto' ? (mq.matches ? 'light' : 'dark') : p;
    document.documentElement.dataset.theme = t;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = t === 'light' ? '#f3f4f8' : '#0e1014';
  }
  window.ContasTheme = { apply, mq };
  apply(pref);
})();
