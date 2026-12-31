'use strict';
/* Le mascotte realistiche: render 3D (tools/mascotte) tagliati a strati. Qui si montano e si muovono; umore, parole e sguardo restano in buddy.js. */
const Pets = (() => {
  // occhi: centro x, y e raggio in centesimi del quadro. iris: grandezza sul globo; run: quanto corre lo sguardo
  const ALL = {
    drop: { name: 'Goccia' },
    cherub: { name: 'Cherubino', key: 'cherubino', iris: 'azzurra', size: 49.5, run: 24, eyes: [[50, 54.2, 12.6, '']] },
    mercury: { name: 'Mercurio', key: 'mercurio', iris: 'azzurra', size: 46.7, run: 26, eyes: [[38.92, 49.72, 8.45, 's'], [61.08, 49.72, 8.45, 'd']] },
    skull: { name: 'Teschio', key: 'teschio', iris: 'arancio', size: 46.7, run: 26, eyes: [[40.39, 50.19, 6, 's'], [59.61, 50.19, 6, 'd']] },
    cat: { name: 'Gatto nero', key: 'gatto', iris: 'gialla', size: 74.8, run: 11, slit: true, eyes: [[39.74, 48.65, 6.86, 's'], [60.26, 48.65, 6.86, 'd']] },
  };
  const look = () => ALL[ui.buddy.look] ? ui.buddy.look : 'cherub', now = () => ALL[look()];
  const real = () => look() !== 'drop';
  const pic = (n, c = '') => h('img', { src: `pets/${n}.webp`, className: c, alt: '', draggable: false });

  /* ---------- palpebre ----------
     Il bordo di una palpebra e' un arco che gira attorno al globo: a meta' e' dritto, sopra e sotto si incurva. */
  const X = [0, .06, .15, .3, .5, .7, .85, .94, 1], ARC = X.map(x => 2 * Math.sqrt(x * (1 - x)));
  const edge = (a, b) => X.map((x, i) => `${x * 100}% ${(50 + (a + (b - a) * x - 50) * ARC[i]).toFixed(1)}%`);
  const upper = (a, b) => `polygon(0% -20%,${edge(a, b).join(',')},100% -20%)`;
  const lower = c => `polygon(0% 120%,${edge(c, c).join(',')},100% 120%)`;
  const OPEN = [-10, -10, 110], ONE = { angry: [30, 30, 84], sad: [30, 30, 110], care: [22, 22, 110] };
  const LIDS = { happy: [8, 8, 68], hype: OPEN, calm: [47, 47, 110], angry: [18, 48, 92], sad: [42, 16, 110], care: [32, 12, 110] };
  const PUPIL = { hype: 1.4, calm: .85, care: 1.25, angry: .72, oh: .6 }, SLIT = { neutral: 1, happy: 2.2, hype: 4.6, calm: .7, care: 4, angry: .6, sad: 2.6, oh: 5.4 };
  const lids = (m, one) => (one && ONE[m]) || LIDS[m] || OPEN;
  function mood(root, m) {
    const p = now(), one = p.eyes?.length === 1 && root.id === 'buddy';
    root.querySelectorAll('.eye.real').forEach(e => {
      let [a, b, c] = lids(m, one); if (e.classList.contains('r')) [a, b] = [b, a];
      e.querySelector('.up').style.clipPath = upper(a, b); e.querySelector('.dn').style.clipPath = lower(c);
      e.querySelector('.shade').style.clipPath = a > 0 || b > 0 ? upper(a + 6, b + 6) : upper(-10, -10);
      const s = p.slit ? [SLIT[m] || 1, m === 'oh' || m === 'hype' ? .95 : 1] : [PUPIL[m] || 1, PUPIL[m] || 1];
      e.style.setProperty('--px', s[0]); e.style.setProperty('--py', s[1]);
    });
  }
  function blink(list) {
    list.forEach(e => {
      const u = e.querySelector('.up'), d = e.querySelector('.dn'), o = { duration: 230, easing: 'ease-in-out' };
      u.animate([{ clipPath: u.style.clipPath }, { clipPath: upper(66, 66), offset: .42 }, { clipPath: upper(66, 66), offset: .55 }, { clipPath: u.style.clipPath }], o);
      d.animate([{ clipPath: d.style.clipPath }, { clipPath: lower(64), offset: .42 }, { clipPath: lower(64), offset: .55 }, { clipPath: d.style.clipPath }], o);
    });
  }
  function eye(side, file) { // senza file e' l'occhietto accanto al nome
    const p = now(), lid = c => file === undefined ? h('i', { className: 'lid ' + c }) : pic(`${p.key}${file}-palpebra`, 'lid ' + c);
    const e = h('i', { className: `eye real ${side} of-${look()}` }, pic(file === undefined ? 'cherubino-globo' : `${p.key}${file}-globo`),
      h('i', { className: 'iris' }, pic('iride-' + p.iris), h('i', { className: 'pupil' + (p.slit ? ' slit' : '') })),
      pic(file === undefined ? 'cherubino-velo' : `${p.key}${file}-velo`), h('i', { className: 'lids' }, h('i', { className: 'shade' }), lid('up'), lid('dn')));
    e.style.setProperty('--iris', p.size + '%'); e.style.setProperty('--run', p.run + '%'); return e;
  }

  /* ---------- montaggio ---------- */
  let spins = [], frame = 0, gl = null, amp = 0, jawT = 0, rate = 1, root = null;
  const q = s => root?.querySelector(s), RATE = { calm: .5, sad: .4, care: .6, happy: 1.6, hype: 3.4, angry: 4.5 };
  function build(pet) {
    drop(); root = pet; const k = look(), p = now(), part = (n, c) => pic(n, 'part ' + c);
    const eyes = p.eyes.map(([x, y, r, f], i) => { const e = eye(i ? 'r' : 'l', f); Object.assign(e.style, { left: x - r + '%', top: y - r + '%', width: r * 2 + '%' }); return e; });
    const g = (c, ...x) => h('span', { className: c }, ...x);
    let body;
    if (k === 'cherub') {
      const ghost = eyes[0].cloneNode(true); ghost.classList.replace('l', 'r'); ghost.classList.add('ghost'); // i due occhi del nome diventano uno
      body = [g('pinion up', part('cherubino-ala-su', '')), g('pinion up flip', part('cherubino-ala-su', '')), g('pinion low', part('cherubino-ala-giu', '')), g('pinion low flip', part('cherubino-ala-giu', '')),
        part('cherubino-anello2', 'ring two'), part('cherubino-anello1', 'ring one'), ghost, eyes[0]];
    } else if (k === 'mercury') body = [...eyes, part('mercurio-corpo', 'skin'), part('mercurio-cuffie', 'cans'), ...[1, 2, 3].map(() => pic('mercurio-goccia', 'part bead'))];
    else if (k === 'skull') body = [h('i', { className: 'part hollow' }), ...eyes, part('teschio-mandibola', 'jaw'), part('teschio-corpo', 'skin'), part('teschio-cuffie', 'cans')];
    else body = [part('gatto-busto', 'bust'), g('head', part('gatto-orecchios', 'ear sx'), part('gatto-orecchio', 'ear dx'), ...eyes, part('gatto-testa', 'skin'), part('gatto-cuffie', 'cans'))];
    pet.classList.add('real', 'of-' + k); pet.append(h('i', { className: 'halo part' }), g('pose', g('float', ...body)));
    if (calm()) return;
    const spin = (s, frames, duration) => pet.querySelectorAll(s).forEach(e => spins.push(e.animate(frames, { duration, iterations: Infinity, easing: 'linear' })));
    if (k === 'cherub') {
      spin('.ring.one', [{ rotate: '0deg' }, { rotate: '360deg' }], 34000); spin('.ring.two', [{ rotate: '0deg' }, { rotate: '-360deg' }], 52000);
      pet.querySelectorAll('.pinion').forEach((w, i) => w.firstChild.animate([{ rotate: '-2deg' }, { rotate: '4deg' }], { duration: i < 2 ? 2300 : 2700, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' }));
    }
    if (k === 'cat') { q('.head').animate([{ transform: 'none' }, { transform: 'translateY(.8%)' }], { duration: 2100, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' }); twitch(); }
    if (k === 'mercury') liquid();
    speed(rate);
  }
  const speed = v => { rate = v; spins.forEach(a => a.updatePlaybackRate(v)); };
  function twitch() { // ogni tanto un orecchio scatta da solo
    clearTimeout(jawT); jawT = setTimeout(() => { if (!root) return; const e = root.querySelectorAll('.ear')[Math.random() * 2 | 0]; flick(e, 1); twitch(); }, 1800 + Math.random() * 4500);
  }
  const flick = (e, k) => { const d = e.classList.contains('sx') ? -1 : 1; e.animate([{ rotate: '0deg' }, { rotate: d * 7 * k + 'deg' }, { rotate: d * -2 * k + 'deg' }, { rotate: '0deg' }], { duration: 300, easing: 'ease-out' }); };

  /* ---------- metallo liquido ----------
     Il corpo passa da una piccola lente WebGL che lo fa ondeggiare, ferma attorno agli occhi. */
  function liquid() {
    const img = q('img.skin'), beads = root.querySelectorAll('.bead'), pet = root; let t = 0, last = performance.now(), draw = () => {};
    const start = () => {
      if (root !== pet) return;
      const c = h('canvas', { width: 560, height: 560, className: 'part skin' }), x = c.getContext('webgl', { premultipliedAlpha: true, antialias: false }); if (!x) return;
      const sh = (type, src) => { const s = x.createShader(type); x.shaderSource(s, src); x.compileShader(s); return s; }, pr = x.createProgram();
      x.attachShader(pr, sh(x.VERTEX_SHADER, 'attribute vec2 p;varying vec2 u;void main(){u=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}'));
      x.attachShader(pr, sh(x.FRAGMENT_SHADER, `precision mediump float;varying vec2 u;uniform sampler2D s;uniform float t,a;
        void main(){vec2 q=(u-vec2(.5,.497))/vec2(.24,.125);float k=smoothstep(.75,1.7,length(q));
        vec2 d=vec2(sin(u.y*21.-t*3.1)+.5*sin(u.y*37.+t*4.3),.7*sin(u.x*17.+t*2.7)+.4*sin(u.x*31.-t*3.7));
        gl_FragColor=texture2D(s,clamp(u+d*a*k,.002,.998));}`));
      x.linkProgram(pr); if (!x.getProgramParameter(pr, x.LINK_STATUS)) return;
      x.useProgram(pr); x.bindBuffer(x.ARRAY_BUFFER, x.createBuffer()); x.bufferData(x.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), x.STATIC_DRAW); x.enableVertexAttribArray(0); x.bindAttribLocation(pr, 0, 'p'); x.vertexAttribPointer(x.getAttribLocation(pr, 'p'), 2, x.FLOAT, false, 0, 0);
      x.pixelStorei(x.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      try { x.bindTexture(x.TEXTURE_2D, x.createTexture()); x.texImage2D(x.TEXTURE_2D, 0, x.RGBA, x.RGBA, x.UNSIGNED_BYTE, img); } catch { return; }
      for (const [n, v] of [[x.TEXTURE_WRAP_S, x.CLAMP_TO_EDGE], [x.TEXTURE_WRAP_T, x.CLAMP_TO_EDGE], [x.TEXTURE_MIN_FILTER, x.LINEAR], [x.TEXTURE_MAG_FILTER, x.LINEAR]]) x.texParameteri(x.TEXTURE_2D, n, v);
      const ut = x.getUniformLocation(pr, 't'), ua = x.getUniformLocation(pr, 'a'); gl = x;
      draw = () => { x.uniform1f(ut, t); x.uniform1f(ua, .0022 + amp * .009); x.drawArrays(x.TRIANGLE_STRIP, 0, 4); };
      c.addEventListener('webglcontextlost', () => { draw = () => {}; c.replaceWith(img); });
      draw(); img.replaceWith(c);
    };
    if (img.complete && img.naturalWidth) start(); else img.addEventListener('load', start, { once: true });
    const step = now => {
      if (root !== pet) return;
      frame = requestAnimationFrame(step); const dt = Math.min(.05, (now - last) / 1000); last = now; t += dt * (.7 + rate * .3); amp *= Math.exp(-dt * 3.2); draw();
      beads.forEach((b, i) => { const a = t * (.55 + i * .13) + i * 2.2, z = Math.sin(a), w = 40 + i * 4 + amp * 4; b.style.transform = `translate(${(Math.cos(a) * w / .085).toFixed(1)}%,${((z * 5 + [-16, 6, -30][i] + Math.sin(t * 1.3 + i) * 2) / .085).toFixed(1)}%) scale(${((.62 + i * .14) * (1 + z * .22)).toFixed(3)})`; b.style.zIndex = z > 0 ? 3 : -1; });
    };
    frame = requestAnimationFrame(step);
  }

  /* ---------- reazioni ---------- */
  const jaw = (n, ms) => q('.jaw')?.animate([{ transform: 'none' }, { transform: `translateY(${n}%) scaleY(1.02)`, offset: .35 }, { transform: 'none' }], { duration: ms, easing: 'ease-out' });
  function beat(big) {
    if (!root) return; const k = look(), o = { duration: 300, easing: 'cubic-bezier(.2,.8,.3,1)' };
    if (k === 'cherub') {
      root.querySelectorAll('.pinion').forEach(w => {
        const turn = (w.classList.contains('low') ? 7 : -7) * big, flip = w.classList.contains('flip'), at = d => flip ? `rotate(${-d}deg) scaleX(-1)` : `rotate(${d}deg)`;
        w.animate([{ transform: at(0) }, { transform: at(turn) }, { transform: at(0) }], { ...o, duration: 380 });
      });
      root.querySelectorAll('.ring').forEach((r, i) => r.animate([{ scale: 1 }, { scale: 1 + (i ? .05 : .09) * big }, { scale: 1 }], o));
    } else if (k === 'skull') { jaw(5.5 * big, 260); q('.float').animate([{ transform: 'none' }, { transform: `translateY(${2.4 * big}%) rotate(${(Math.random() - .5) * 5 * big}deg)` }, { transform: 'none' }], o); }
    else if (k === 'cat') { q('.head').animate([{ transform: 'none' }, { transform: `translateY(${3 * big}%) rotate(${(Math.random() - .5) * 4 * big}deg)` }, { transform: 'none' }], o); root.querySelectorAll('.ear').forEach(e => flick(e, .7 * big)); }
    else { amp = Math.min(1.3, amp + .8 * big); q('.float').animate([{ transform: 'none' }, { transform: `scale(${1 + .03 * big},${1 - .035 * big})` }, { transform: 'none' }], o); }
  }
  function poke() {
    if (!root) return; const k = look();
    beat(1.6); if (k === 'skull') chatter(700);
    if (k === 'cherub') { setTimeout(() => beat(1.3), 260); spins.forEach(a => { a.updatePlaybackRate(22); setTimeout(() => a.updatePlaybackRate(rate), 620); }); }
  }
  let chatT = 0;
  function chatter(ms) { // il teschio muove la mandibola mentre "parla"
    clearInterval(chatT); if (look() !== 'skull' || !root || calm()) return; const end = performance.now() + ms;
    chatT = setInterval(() => { if (!root || performance.now() > end) return clearInterval(chatT); jaw(2 + Math.random() * 4, 130); }, 140);
  }
  function drop() { cancelAnimationFrame(frame); clearTimeout(jawT); clearInterval(chatT); try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch {} gl = null; root = null; spins = []; amp = 0; }

  /* ---------- scelta in Personalizza ---------- */
  function picker() {
    const row = h('div', { className: 'looks' });
    row.append(...Object.entries(ALL).sort(([a], [b]) => (a === 'drop') - (b === 'drop')).map(([k, p]) => {
      const b = h('button', { type: 'button', className: 'dpick pick' + (look() === k ? ' chosen' : ''), onclick: () => {
        ui.buddy.look = k; save(); row.querySelectorAll('button').forEach(x => { x.classList.toggle('chosen', x === b); x.setAttribute('aria-pressed', x === b); });
        Buddy.apply(); Buddy.show(true);
      } }, pic('mini-' + k), h('span', { textContent: L(p.name) }));
      b.setAttribute('aria-pressed', look() === k); return b;
    }));
    return row;
  }
  return { look, now, real, eye, mood, blink, build, beat, poke, chatter, close: drop, picker, pace: m => speed(RATE[m] || 1) };
})();
