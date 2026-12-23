'use strict';
/* Vetro liquido: i pixel sotto i pannelli vengono spostati come farebbe una lastra di vetro dal bordo curvo.
   Chromium (Android, Windows): backdrop-filter con mappa di spostamento SVG.
   WebKitGTK (Linux) non lo supporta: copio nella lente le righe che le passano sotto e distorco la copia. */
const Glass = (() => {
  const NATIVE = /Chrom(e|ium)\//.test(navigator.userAgent);
  document.documentElement.classList.toggle('copyglass', !NATIVE);
  const IOR = 1.5;
  const defs = document.getElementById('lenses');
  const panels = [];
  let opt = { on: false, frost: 4, bend: 60, scene: false };

  // spostamento (px) in funzione della distanza dal bordo: superficie convessa, legge di Snell
  function profile(bezel, thick) {
    const n = 128, out = new Float32Array(n + 1);
    const f = t => Math.pow(1 - Math.pow(1 - t, 4), 0.25);
    for (let i = 0; i <= n; i++) {
      const t = Math.max(i / n, 0.02), slope = (f(Math.min(t + 0.005, 1)) - f(t - 0.005)) / 0.01 * (thick / bezel);
      const a = Math.atan(slope), b = Math.asin(Math.sin(a) / IOR);
      out[i] = Math.tan(a - b) * (f(t) * thick + thick * 0.5);
    }
    out[n] = 0;
    return out;
  }
  function makeMap(w, h, r, bend) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'), img = g.createImageData(w, h), d = img.data;
    r = Math.min(r, w / 2, h / 2);
    const bezel = Math.max(6, Math.min(r, Math.min(w, h) * 0.42)), lut = profile(bezel, bezel * (0.5 + bend / 60));
    const max = Math.max(...lut) || 1;
    for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) {
      const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
      let nx = 0, ny = 0, dist;
      if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy) || 1; nx = qx / l; ny = qy / l; dist = r - l; }
      else if (qx > qy) { nx = 1; dist = r - qx; } else { ny = 1; dist = r - qy; }
      const t = dist / bezel, m = t >= 1 ? 0 : lut[Math.round(Math.max(t, 0) * 128)] / max;
      d[k] = 128 - Math.sign(px) * nx * m * 127; d[k + 1] = 128 - Math.sign(py) * ny * m * 127; d[k + 2] = 128; d[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return { url: c.toDataURL(), max };
  }
  // Chromium: tre passate con scala diversa per rosso, verde e blu (la dispersione ai bordi).
  // WebKit: una sola, il filtro li' gira sulla CPU. Conta "userSpaceOnUse" dall'angolo della pagina, quindi uso misure relative.
  function filter(id, w, h, map, blur) {
    const s = map.max * 2, move = k => `<feDisplacementMap in="src" in2="map" scale="${(s * k).toFixed(1)}" xChannelSelector="R" yChannelSelector="G"/>`;
    const start = NATIVE ? `<filter id="${id}" filterUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}" color-interpolation-filters="sRGB"><feImage href="${map.url}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>`
      : `<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feImage href="${map.url}" preserveAspectRatio="none" result="map"/>`;
    if (!NATIVE) return `${start}<feGaussianBlur in="SourceGraphic" stdDeviation="${blur}" result="src"/>${move(1)}</filter>`;
    const pass = (k, row, res) => `${move(k)}<feColorMatrix values="${row}" result="${res}"/>`;
    return `${start}<feOffset in="SourceGraphic" result="src"/>
      ${pass(1, '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0', 'r')}${pass(0.94, '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0', 'g')}${pass(0.88, '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0', 'b')}
      <feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen"/></filter>`;
  }
  function build(p, force) {
    const el = p.el, active = opt.on && !el.classList.contains('full') && el.offsetWidth > 0;
    if (!active) { el.style.removeProperty('--lens'); p.key = ''; if (p.lens) p.lens.hidden = true; return; }
    const w = el.offsetWidth, h = el.offsetHeight, r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    const key = [w, h, r, opt.bend, opt.frost].join();
    if (key !== p.key || force) {
      p.key = key;
      p.svg.innerHTML = opt.bend > 0 ? filter(p.id, w, h, makeMap(w, h, r, opt.bend), opt.frost) : '';
      if (NATIVE) el.style.setProperty('--lens', `blur(${opt.frost}px)${opt.bend > 0 ? ` url(#${p.id})` : ''} saturate(170%)`);
    }
    if (!NATIVE) {
      if (!p.lens) { p.lens = document.createElement('div'); p.lens.className = 'lens'; p.lens.append(p.scene = document.createElement('div'), p.rows = document.createElement('div')); p.scene.className = 'lensScene'; el.prepend(p.lens); }
      p.lens.hidden = false;
      p.lens.style.filter = opt.bend > 0 ? `url(#${p.id})` : `blur(${opt.frost}px)`;
      mirror(p);
    }
  }
  function mirror(p) {
    if (!p.lens || p.lens.hidden) return;
    const a = p.el.getBoundingClientRect(), top = a.top, left = a.left;
    p.scene.style.display = opt.scene ? '' : 'none';
    p.scene.style.cssText += `;width:${innerWidth}px;height:${innerHeight}px;left:${-left}px;top:${-top}px`;
    if (p.el.id !== 'player') return;
    if (document.getElementById('app').classList.contains('lyr')) return p.rows.replaceChildren(); // coi testi aperti la lista non c'e'
    const list = document.getElementById('content'), box = list.getBoundingClientRect(), copies = [];
    for (const kid of list.children) {
      const b = kid.getBoundingClientRect();
      if (b.bottom < top || b.top > a.bottom) { if (b.top > a.bottom && !list.classList.contains('grid')) break; continue; }
      if (!p.cache.has(kid)) { const c = kid.cloneNode(true); c.querySelectorAll('img').forEach(i => (i.loading = 'eager')); p.cache.set(kid, c); }
      const c = p.cache.get(kid);
      c.style.cssText = `position:absolute;margin:0;content-visibility:visible;left:${b.left - left}px;top:${b.top - top}px;width:${b.width}px;height:${b.height}px`;
      copies.push(c);
    }
    p.rows.replaceChildren(...copies);
    list.style.clipPath = `inset(0 0 ${Math.max(0, box.bottom - a.top)}px 0)`;
  }
  let raf = 0;
  const refresh = () => { raf ||= requestAnimationFrame(() => { raf = 0; panels.forEach(p => build(p)); }); };
  return {
    NATIVE,
    add(el) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      defs.append(svg);
      const p = { el, svg, id: 'lens-' + el.id, key: '', cache: new Map() };
      panels.push(p);
      new ResizeObserver(refresh).observe(el);
      // riflesso che segue il dito o il mouse
      el.addEventListener('pointermove', e => { const b = el.getBoundingClientRect(); el.style.setProperty('--mx', e.clientX - b.left + 'px'); el.style.setProperty('--my', e.clientY - b.top + 'px'); }, { passive: true });
    },
    set(o) { Object.assign(opt, o); if (!opt.on) document.getElementById('content').style.clipPath = ''; refresh(); },
    refresh,
    // il contenuto della lista e' cambiato: butto le copie vecchie
    dirty() { if (NATIVE) return; panels.forEach(p => p.cache.clear()); refresh(); },
  };
})();
if (!Glass.NATIVE) document.getElementById('content').addEventListener('scroll', Glass.refresh, { passive: true });
addEventListener('resize', Glass.refresh);
