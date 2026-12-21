'use strict';
/* Prima di tutto: sfondo dell'ultimo tema e pagina nascosta finche' font, colori e sfondo non sono pronti. */
(() => {
  const r = document.documentElement;
  r.classList.add('booting');
  try {
    const c = JSON.parse(localStorage.bibusBoot || '{}');
    if (c.bg) r.style.background = c.bg;
    for (const [as, href] of c.preload || []) document.head.append(Object.assign(document.createElement('link'), { rel: 'preload', as, href, crossOrigin: as === 'font' ? 'anonymous' : null }));
  } catch {}
  setTimeout(() => r.classList.remove('booting'), 3000); // se qualcosa va storto, meglio vederla comunque
})();
