'use strict';
/* Material 3: da un solo colore (accento o copertina) nasce tutta la tavolozza, per toni. */
const Material = (() => {
  const lin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), gam = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  function toLch(r, g, b) {
    [r, g, b] = [r, g, b].map(v => lin(v / 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
  }
  function rgb(L, C, H) {
    const a = C * Math.cos(H), b = C * Math.sin(H), l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  }
  // tono 0-100 come in Material (luminosita' percepita); se il colore non esiste sullo schermo si riduce la saturazione
  function tone(t, C, H) {
    const y = t > 8 ? ((t + 16) / 116) ** 3 : t / 903.3, L = Math.cbrt(y);
    let c = rgb(L, C, H);
    for (let i = 0; i < 24 && c.some(v => v < -0.0005 || v > 1.0005); i++) c = rgb(L, C *= 0.9, H);
    return '#' + c.map(v => Math.round(Math.min(1, Math.max(0, gam(Math.max(0, v)))) * 255).toString(16).padStart(2, '0')).join('');
  }
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  function palette(seed, dark, black) {
    const [, c0, H] = toLch(...hex(seed)), grey = c0 < 0.02, c = grey ? 0.01 : Math.max(0.11, Math.min(c0, 0.17));
    const P = t => tone(t, c, H), S = t => tone(t, grey ? 0.006 : 0.045, H), T = t => tone(t, grey ? 0.02 : 0.075, H + 1.05), N = t => tone(t, grey ? 0.002 : 0.012, H), V = t => tone(t, grey ? 0.004 : 0.022, H);
    return dark
      ? { bg: black ? '#000000' : N(6), surface: N(black ? 8 : 12), text: N(90), accent: tone(80, Math.min(c, 0.115), H), on: P(20), low: N(black ? 5 : 10), high: N(17), top: N(22), dim: V(80), line: V(30), outline: V(60), pc: P(30), opc: P(90), sc: S(30), osc: S(90), tc: T(30), otc: T(90), inv: N(90), oninv: N(20) }
      : { bg: N(98), surface: N(94), text: N(10), accent: P(40), on: '#ffffff', low: N(96), high: N(92), top: N(90), dim: V(30), line: V(80), outline: V(50), pc: P(90), opc: P(12), sc: S(90), osc: S(14), tc: T(90), otc: T(14), inv: N(20), oninv: N(95) };
  }
  /* colore dominante della copertina: le tinte vive contano piu' di quelle spente */
  const seen = new Map();
  function fromCover(src) {
    if (!src) return Promise.resolve(null);
    if (seen.has(src)) return seen.get(src);
    const job = new Promise(done => {
      const i = new Image(); i.crossOrigin = 'anonymous'; i.onerror = () => done(null);
      i.onload = () => {
        try {
          const n = 48, c = Object.assign(document.createElement('canvas'), { width: n, height: n }), g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(i, 0, 0, n, n);
          const d = g.getImageData(0, 0, n, n).data, bins = Array.from({ length: 24 }, () => [0, 0, 0, 0]);
          for (let k = 0; k < d.length; k += 4) {
            const [L, C, H] = toLch(d[k], d[k + 1], d[k + 2]);
            if (C < 0.035 || L < 0.18 || L > 0.96) continue;
            const w = C * (1 - Math.abs(L - 0.62)), b = bins[Math.floor(((H + Math.PI) / (2 * Math.PI)) * 23.999)];
            b[0] += w; b[1] += w * d[k]; b[2] += w * d[k + 1]; b[3] += w * d[k + 2];
          }
          const best = bins.reduce((a, b) => (b[0] > a[0] ? b : a));
          done(best[0] < 1.2 ? '#8a8a8a' : '#' + [1, 2, 3].map(q => Math.round(best[q] / best[0]).toString(16).padStart(2, '0')).join(''));
        } catch { done(null); }
      };
      i.src = src;
    });
    seen.set(src, job);
    if (seen.size > 60) seen.delete(seen.keys().next().value);
    return job;
  }
  // onda al tocco
  document.addEventListener('pointerdown', e => {
    if (!document.documentElement.classList.contains('material')) return;
    const el = e.target.closest('button,.row,.acard'); if (!el || el.id === 'brand' || el.classList.contains('pet') || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
    const b = el.getBoundingClientRect(), box = document.createElement('i'), dot = document.createElement('i'), R = Math.hypot(b.width, b.height);
    box.className = 'ripple'; dot.style.cssText = `left:${e.clientX - b.left - R}px;top:${e.clientY - b.top - R}px;width:${R * 2}px;height:${R * 2}px`;
    box.append(dot); el.append(box);
    dot.animate([{ transform: 'scale(.12)', opacity: 0.18 }, { transform: 'scale(1)', opacity: 0.14, offset: 0.6 }, { transform: 'scale(1)', opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.2,0,0,1)' }).onfinish = () => box.remove();
  }, { passive: true });
  return { palette, fromCover };
})();
