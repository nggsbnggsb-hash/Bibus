'use strict';
/* Animazione d'avvio. Sta fuori dal body, cosi' si vede mentre il resto si prepara. Un tocco la salta.
   wings: la scritta affiora dal buio e la attraversa un riflesso. ascii: due ali di caratteri si aprono, poi compare la frase. */
const Intro = (() => {
  const still = () => matchMedia('(prefers-reduced-motion:reduce)').matches, clamp = v => Math.min(1, Math.max(0, v));
  const ease = t => 1 - (1 - clamp(t)) ** 3, el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text || '' });
  let now = null;
  /* il tempo parte quando la finestra disegna davvero: due fotogrammi di fila ravvicinati.
     All'apertura il motore puo' restare fermo anche un secondo, e l'animazione finirebbe senza vedersi */
  const painted = () => new Promise(ok => {
    let last = 0, good = 0; const limit = setTimeout(ok, 4000);
    const f = t => { good = last && t - last < 90 ? good + 1 : 0; last = t; if (good >= 3) { clearTimeout(limit); ok(); } else requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });

  function wings(box) {
    const w = el('div', 'iw'), t = el('span', 'iwText', 'wings'), s = el('i', 'iwStar');
    w.append(t, s); box.append(w);
    const go = () => {
      const o = { fill: 'both', easing: 'cubic-bezier(.2,.7,.2,1)' };
      t.animate([{ opacity: 0, filter: 'blur(14px) brightness(2)', letterSpacing: '.16em' }, { opacity: 1, filter: 'blur(0) brightness(1)', letterSpacing: '0em' }], { ...o, duration: 750 });
      t.animate([{ backgroundPosition: '130% 0' }, { backgroundPosition: '-60% 0' }], { ...o, duration: 900, delay: 420, easing: 'ease-in-out' });
      s.animate([{ transform: 'scale(0) rotate(-20deg)', opacity: 0 }, { transform: 'scale(1) rotate(0)', opacity: 1, offset: .45 }, { transform: 'scale(.2) rotate(12deg)', opacity: 0 }], { ...o, duration: 720, delay: 620 });
    };
    // il carattere e' piccolissimo: lo aspetto, altrimenti la scritta cambierebbe forma a meta'
    return Promise.race([document.fonts.load('700 60px Wings', 'wings'), new Promise(r => setTimeout(r, 500))]).then(go, go).then(() => 1500);
  }

  function ascii(box) {
    const c = el('canvas', ''), g = c.getContext('2d'), dpr = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
    c.width = W * dpr; c.height = H * dpr; box.append(c); g.scale(dpr, dpr);
    const cw = W < 700 ? 6 : 9, ch = cw * 1.7, cols = Math.ceil(W / cw), rows = Math.ceil(H / ch);
    const small = el('canvas', ''); small.width = cols; small.height = rows;
    const s = small.getContext('2d', { willReadFrequently: true }), R = ' .,:;-=+*oxXO#%&@', FONT = 'ui-monospace,Menlo,Consolas,"DejaVu Sans Mono",monospace';
    // timbri gia' disegnati: scrivere migliaia di lettere a ogni fotogramma sarebbe lento
    const cell = Math.ceil(ch * dpr) + 2, cx = Math.ceil(cw * dpr) + 2, atlas = el('canvas', ''); atlas.width = cx * R.length; atlas.height = cell;
    const a = atlas.getContext('2d'); a.font = `700 ${ch * dpr * .92}px ${FONT}`; a.fillStyle = '#fff'; a.textAlign = 'center'; a.textBaseline = 'middle';
    [...R].forEach((q, i) => a.fillText(q, cx * i + cx / 2, cell / 2));
    const span = Math.min(W * .37, H * .46, 500), mx = W / 2, my = H * .5, seedOf = i => (Math.sin(i * 91.7) * 43758.5) % 1;
    /* un'ala: tre file di penne lungo il braccio; aprendosi ruotano e si allungano, le punte arrivano per ultime */
    function wing(side, open, t) {
      s.save(); s.translate(mx / cw, my / ch); s.scale(side * span / cw, span / ch);
      const arm = u => { const k = ease(open * 1.25); return [.1 + u * .5 * k + .02, .1 - Math.sin(u * 1.75) * .5 * k]; };
      for (const [n, len, w, lum, from, to] of [[18, .8, .05, .6, 1.62, -.42], [15, .52, .046, .85, 1.72, -.08], [12, .29, .04, 1, 1.8, .25]]) {
        for (let i = 0; i < n; i++) {
          const u = i / (n - 1), o = ease(open * 1.7 - u * .7); if (o <= 0) continue;
          const [x, y] = arm(u), ang = 1.75 + ((from + (to - from) * u ** 1.15) - 1.75) * o - (1 - o) * .3 + Math.sin(t * 2.2 + u * 3) * .018;
          const l = len * (.55 + .45 * Math.sin(.5 + u * 1.9)) * (.35 + .65 * o), ex = x + Math.cos(ang) * l, ey = y + Math.sin(ang) * l * .95;
          const bx = x + Math.cos(ang - .22) * l * .55, by = y + Math.sin(ang - .22) * l * .55, v = lum * (.72 + .28 * Math.abs(seedOf(i + n)));
          const q = s.createLinearGradient(x, y, ex, ey); q.addColorStop(0, `rgba(255,255,255,${v})`); q.addColorStop(.7, `rgba(255,255,255,${v * .62})`); q.addColorStop(1, `rgba(255,255,255,${v * .25})`);
          // bordo scuro sotto ogni penna: tiene separate le une dalle altre
          s.beginPath(); s.moveTo(x, y); s.quadraticCurveTo(bx, by, ex, ey); s.lineCap = 'round';
          s.strokeStyle = `rgba(0,0,0,${.75 * o})`; s.lineWidth = w * 1.5; s.stroke(); s.strokeStyle = q; s.lineWidth = w; s.globalAlpha = o; s.stroke(); s.globalAlpha = 1;
        }
      }
      s.restore();
    }
    const say = el('div', 'iaSay'), phrase = 'i want wings', sub = el('div', 'iaSub', 'listen freely'); say.append(el('b', ''), sub); box.append(say);
    const line = say.firstChild, sparks = Array.from({ length: 46 }, (_, i) => [Math.abs(seedOf(i)) * 2 - 1, Math.abs(seedOf(i + 99)), Math.abs(seedOf(i + 7))]);
    let begun = 0, sig = '';
    const frame = ts => {
      if (!box.isConnected) return;
      begun ||= ts; const t = (ts - begun) / 1000, open = clamp((t - .12) / 1.25), flash = Math.exp(-(((t - 1.18) / .22) ** 2));
      s.fillStyle = '#000'; s.fillRect(0, 0, cols, rows); wing(1, open, t); wing(-1, open, t);
      const d = s.getImageData(0, 0, cols, rows).data;
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      // alone: lo stesso disegno a bassa risoluzione, ingrandito e sfumato
      g.imageSmoothingEnabled = true; g.globalAlpha = .42 + flash * .4; g.drawImage(small, 0, 0, W, rows * ch);
      g.globalCompositeOperation = 'lighter';
      const glow = g.createRadialGradient(mx, my, 0, mx, my, span * 1.25); glow.addColorStop(0, `rgba(255,255,255,${.16 * open + .5 * flash})`); glow.addColorStop(1, 'rgba(255,255,255,0)'); g.globalAlpha = 1; g.fillStyle = glow; g.fillRect(0, 0, W, H);
      const gap = clamp((t - 1.05) / .3), hw = Math.min(W * .3, 170), k = R.length - 1;
      for (let j = 0, p = 0; j < rows; j++) for (let i = 0; i < cols; i++, p += 4) {
        let v = d[p] / 255; if (v < .05) continue;
        const X = (i + .5) * cw, Y = (j + .5) * ch, near = ((X - mx) / hw) ** 2 + ((Y - my - 8) / 46) ** 2;
        if (gap && near < 1.9) v *= 1 - gap * clamp(1.9 - near); // spazio per la frase
        v = clamp(v * (1.45 + flash * .8)); const n = clamp(v * .96 + (Math.random() - .5) * .07) * k | 0; if (!n) continue;
        g.globalAlpha = .42 + .58 * v; g.drawImage(atlas, cx * n, 0, cx, cell, i * cw, j * ch, cx / dpr, cell / dpr);
      }
      for (const [x, q, r] of sparks) { const e = t - .5 - q * .9; if (e < 0 || e > 1.3) continue; g.globalAlpha = (1 - e / 1.3) * .8; g.drawImage(atlas, cx * (1 + (r * 6 | 0)), 0, cx, cell, mx + x * span * (.5 + e * .4), my - e * span * .7 * r + span * .2, cx / dpr, cell / dpr); }
      g.globalAlpha = 1;
      const read = clamp((t - 1.12) / .6), n = Math.floor(read * phrase.length + .001);
      const text = read ? [...phrase].map((q, i) => i < n || q === ' ' ? q : i < n + 4 ? R[4 + (Math.random() * 12 | 0)] : '\u00a0').join('') : '';
      if (text !== sig) line.textContent = sig = text;
      sub.style.opacity = clamp((t - 1.95) / .35);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return Promise.resolve(2950);
  }

  /* angel: l'immagine arriva a pezzi, la scritta si aggancia, un lampo e via */
  function angel(box) {
    const pic = el('i', 'iang'), say = el('div', 'iangSay', 'seen this Angel?'); say.style.opacity = 0; box.append(pic, say); pic.style.opacity = 0;
    const cut = (a, b, x = 0) => ({ clipPath: `inset(${a}% 0 ${b}% 0)`, transform: `translateX(${x}px)` });
    const go = () => {
      const o = { fill: 'both' }, snap = k => k.map(f => ({ ...f, easing: 'step-end' })); // a scatti tra un fotogramma e l'altro
      pic.animate(snap([{ opacity: 0 }, { opacity: .7, ...cut(12, 70, 30), offset: .08 }, { opacity: .25, ...cut(40, 30, -40), offset: .2 }, { opacity: 1, ...cut(5, 52, 12), offset: .3 }, { opacity: .5, ...cut(0, 20, -8), offset: .44 }, { opacity: 1, ...cut(0, 0, 4), offset: .56 }, { opacity: 1, ...cut(0, 0) }]), { ...o, duration: 900 });
      say.animate(snap([{ opacity: 0 }, { opacity: 1, transform: 'scaleY(.12) translateX(20px)', offset: .1 }, { opacity: .3, transform: 'scaleY(1.5) translateX(-16px)', offset: .26 }, { opacity: 1, transform: 'scaleY(.8) translateX(8px)', offset: .42 }, { opacity: 1, transform: 'scaleY(1.12)', offset: .6 }, { opacity: 1, transform: 'none' }]), { ...o, duration: 760, delay: 560 });
      box.animate([{ filter: 'none' }, { filter: 'brightness(1.6) contrast(1.4)', offset: .5 }, { filter: 'none' }], { duration: 220, delay: 1240 });
    };
    return Promise.race([document.fonts.load('700 60px "Bibus Angel"', 'Angel'), new Promise(r => setTimeout(r, 500))]).then(go, go).then(() => 2050);
  }

  function play(mode, ready) {
    now?.(); if (!['wings', 'ascii', 'angel'].includes(mode)) return Promise.resolve();
    return new Promise(done => {
      const box = el('div', 'intro ' + mode); box.setAttribute('aria-hidden', 'true'); document.documentElement.append(box);
      let over = false, timer;
      const end = async () => {
        if (over) return; over = true; clearTimeout(timer); now = null;
        await ready; done();
        const out = box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: still() ? 1 : 320, easing: 'ease-out', fill: 'both' }); out.onfinish = () => box.remove(); setTimeout(() => box.remove(), 700);
      };
      now = end; box.onpointerdown = end;
      if (still()) { const w = el('div', 'iw'); w.append(el('span', 'iwText', 'wings')); box.append(w); timer = setTimeout(end, 500); }
      else painted().then(() => over || ({ ascii, angel }[mode] || wings)(box).then(ms => { if (!over) timer = setTimeout(end, ms); }));
      setTimeout(end, 8000);
    });
  }
  return { play };
})();
/* all'avvio parte subito, senza aspettare le impostazioni: la scelta e' ricordata dall'ultima volta */
const introAtStart = (() => {
  let mode = 'wings', open; const ready = new Promise(r => (open = r));
  try { mode = JSON.parse(localStorage.bibusBoot || '{}').intro ?? 'wings'; } catch {}
  const playing = Intro.play(mode, ready); setTimeout(open, 7000);
  return { playing, mode, appReady: open };
})();
