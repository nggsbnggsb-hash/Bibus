'use strict';
/* Testi a tempo: nel player grande sul telefono, al posto della sezione su PC. I tempi arrivano da lyrics.rs; qui si disegnano e si seguono. */
const Lyrics = (() => {
  const box = $('lyrics'), btn = $('lyricsBtn'), player = $('player');
  let open = false, of = '', job = 0, lines = [], timed = false, cur = -1, lead = null, raf = 0, clock = 0, last = 0, freeUntil = 0;
  // su PC non c'e' il player grande: i testi prendono il posto della sezione, con la copertina di fianco
  const app = $('app'), stage = PHONE ? null : document.createElement('section'), sleeve = new Image();
  if (stage) {
    stage.id = 'stage'; sleeve.alt = '';
    const side = document.createElement('div'); side.className = 'sleeve';
    side.innerHTML = '<i class="wing l"></i><i class="wing r"></i>'; side.append(sleeve);
    stage.append(side, box); app.append(stage); $('like').after(btn);
    const mirror = () => { const s = $('art').getAttribute('src'); side.hidden = !s; if (s) sleeve.src = s; };
    new MutationObserver(mirror).observe($('art'), { attributeFilter: ['src'] }); mirror();
  }
  // quanto la barra copre la sezione, qualunque sia il tema
  function room() {
    stage.style.setProperty('--under', '0px');
    stage.style.setProperty('--under', Math.max(0, stage.getBoundingClientRect().bottom - player.getBoundingClientRect().top) + 'px');
  }
  if (stage) addEventListener('resize', () => { if (open) { room(); follow(false); } });
  const id = t => t ? `${t.source}|${t.id}` : '';
  const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
  const awake = () => { try { native?.awake?.(open && !audio.paused && !document.hidden); } catch {} };

  /* ---------- disegno ---------- */
  const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef\u0e00-\u0e7f]/, RTL = /[\u0590-\u08ff]/;
  // le sillabe della stessa parola restano attaccate; le parole lunghissime e le lingue senza spazi possono andare a capo
  function words(list, into, store) {
    let group = [];
    const flush = () => {
      if (!group.length) return;
      const text = group.map(w => w.x).join('');
      const kids = group.map(w => { const b = el('b', '', w.x); store.push({ el: b, t: w.t, e: Math.max(w.e, w.t + .06), f: 0 }); return b; });
      if (WIDE.test(text) || text.length > 18) kids.forEach(k => into.append(el('span', 'g', k))); else into.append(el('span', 'g', ...kids));
      group = [];
    };
    for (const w of list) { group.push(w); if (w.s) { flush(); into.append(' '); } }
    flush();
  }
  function draw(d) {
    lines = []; cur = -1; lead = null; box.replaceChildren(); box.scrollTop = 0;
    timed = d.kind === 'word' || d.kind === 'line';
    box.classList.toggle('still', !timed); box.classList.remove('free');
    if (!timed) box.append(el('p', 'lynote', L('Di questo brano ci sono le parole ma non i tempi.')));
    let end = 0;
    const gap = (t, e) => { const p = el('p', 'ln gap', el('i'), el('i'), el('i')); box.append(p); lines.push({ el: p, t, e, gap: [...p.children], w: [] }); };
    for (const l of d.lines) {
      if (timed && l.t - end > (end ? 5 : 3)) gap(end ? end + .3 : 0, l.t - .25);
      const p = el('p', 'ln' + (l.r ? ' r' : '') + (RTL.test(l.x) ? ' rtl' : '')), w = [];
      if (l.w.length) words(l.w, p, w);
      else if (timed) { const b = el('b', '', l.x); p.append(b); w.push({ el: b, t: l.t, e: l.t + Math.min(.65, Math.max(.2, l.e - l.t)), f: 0 }); }
      else p.textContent = l.x;
      if (l.b.length) { const s = el('small'); words(l.b, s, w); p.append(s); }
      box.append(p);
      const e = Math.max(l.e, ...l.b.map(b => b.e));
      lines.push({ el: p, t: Math.min(l.t, ...l.b.map(b => b.t)), e, w });
      end = Math.max(end, e);
    }
    if (d.from && d.from !== 'file') box.append(el('p', 'lynote', L('Testo da {0}', d.from)));
    clock = audio.currentTime; last = 0;
    if (timed) step(performance.now(), true);
  }
  function say(text, retry) {
    lines = []; timed = false; box.classList.remove('still', 'free');
    const m = el('div', 'lymsg', text ? el('p', '', text) : el('i', '', el('u')));
    if (retry) { const b = el('button', '', L('Riprova')); b.onclick = () => { of = ''; load(); }; m.append(b); }
    box.replaceChildren(m);
  }
  async function load() {
    const t = queue[index], key = id(t);
    if (!t || key === of) return;
    of = key; const mine = ++job;
    const wait = setTimeout(() => mine === job && say(''), 180);
    lines = []; timed = false;
    // la durata vera e' quella di chi suona: serve a trovare la versione giusta
    const track = { id: '', source: '', title: '', artist: '', album: '', cover: '', quality: '', ...t, duration: Math.round(t.duration || audio.duration || 0) };
    try {
      const d = await invoke('lyrics', { track });
      if (mine !== job) return;
      if (!d || d.kind === 'none' || !d.lines.length) say(L('Nessun testo per questo brano.')); else { draw(d); if (!calm()) box.animate([{ opacity: 0 }, { opacity: 1 }], 260); }
    } catch { if (mine === job) say(L('Non riesco a cercare il testo. Controlla la connessione.'), true); }
    finally { clearTimeout(wait); }
  }

  /* ---------- tempo ---------- */
  const put = (w, now) => {
    const f = Math.min(1, Math.max(0, (now - w.t) / (w.e - w.t)));
    if (f === w.f) return;
    w.f = f; w.el.style.setProperty('--f', f.toFixed(3));
    const long = w.e - w.t; // le note tenute si allargano e brillano
    if (long > .85 && w.el.parentNode.className === 'g') {
      const h = f < 1 ? Math.sin(Math.PI * f) * Math.min(1, long / 2) : 0;
      w.el.classList.toggle('held', h > 0); w.el.style.setProperty('--h', h.toFixed(3));
    }
  };
  const leave = l => { l.on = false; l.el.classList.remove('sing'); for (const w of l.w) { w.f = 0; w.el.classList.remove('held'); w.el.removeAttribute('style'); } l.gap?.forEach(i => i.removeAttribute('style')); };
  function step(at, jump) {
    // l'orologio del motore arriva a scatti: lo seguo in modo morbido
    const real = audio.currentTime, dt = last ? Math.min(.1, (at - last) / 1000) : 0; last = at;
    if (!audio.paused) clock += dt;
    if (Math.abs(real - clock) > .3) { jump ||= Math.abs(real - clock) > 1.5; clock = real; } else clock += (real - clock) * .08;
    let now = -1;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i], begun = clock + .18 >= l.t;
      if (begun) now = i;
      const on = begun && (clock < l.e || (!l.gap && (i + 1 >= lines.length || clock + .18 < lines[i + 1].t)));
      if (on !== !!l.on) { if (on) { l.on = true; l.el.classList.add('sing'); } else leave(l); }
      const past = begun && !on;
      if (past !== !!l.past) { l.past = past; l.el.classList.toggle('past', past); }
      if (!on) continue;
      for (const w of l.w) put(w, clock);
      l.gap?.forEach((d, k) => d.style.setProperty('--f', Math.min(1, Math.max(0, (clock - l.t) / (l.e - l.t) * 3 - k)).toFixed(2)));
    }
    if (now !== cur) { cur = now; if (at > freeUntil) follow(!jump); }
    if (box.classList.contains('free') && at > freeUntil) { box.classList.remove('free'); follow(true); }
  }
  /* La riga attiva sale al suo posto e le altre la seguono una dopo l'altra. */
  function follow(smooth) {
    const l = lines[Math.max(0, cur)];
    if (!l) return;
    const was = box.scrollTop, H = box.clientHeight;
    const shift = smooth && !calm() ? lines.map(x => x.move?.playState === 'running' ? parseFloat(getComputedStyle(x.el).translate.split(' ')[1]) || 0 : 0) : null;
    box.scrollTop = cur < 0 ? 0 : l.el.offsetTop - H * (stage ? .36 : .26);
    const by = box.scrollTop - was;
    for (const x of lines) { x.move?.cancel(); x.move = null; }
    if (!shift) return;
    const top = box.scrollTop;
    lines.forEach((x, i) => {
      const d = by + shift[i], y = x.el.offsetTop - top;
      if (Math.abs(d) < 1 || y > H + Math.abs(d) + 80 || y < -H - Math.abs(d)) return;
      x.move = x.el.animate([{ translate: `0 ${d}px` }, { translate: '0 0' }], { duration: 640, delay: Math.min(7, Math.max(0, i - cur + 1)) * 32, easing: 'cubic-bezier(.22,.9,.24,1)', fill: 'backwards' });
    });
  }
  /* PC senza una vera scheda grafica: se per due secondi si va a scatti, via gli effetti che pesano. */
  let seen = 0, since = 0;
  function weigh(at) {
    if (document.hidden || audio.paused || document.documentElement.classList.contains('lite')) return void (seen = 0);
    if (!seen++) since = at + 900; // l'apertura non conta
    else if (at < since) seen = 1;
    else if (at - since > 2000) { if (seen / (at - since) * 1000 < 40) document.documentElement.classList.add('lite'); seen = 0; }
  }
  const loop = at => { raf = 0; if (!open) return; if (stage) weigh(at); if (timed && !document.hidden) step(at); raf = requestAnimationFrame(loop); };

  /* ---------- apri e chiudi ---------- */
  function set(on) {
    if (on === open || (on && !stage && !player.classList.contains('full'))) return;
    const art = $('art'), a = art.getBoundingClientRect();
    open = on; (stage ? app : player).classList.toggle('lyr', on); btn.setAttribute('aria-pressed', on);
    awake();
    if (stage) { Glass.refresh(); if (on) { room(); seen = 0; } }
    if (on) { last = 0; load(); if (timed) { cur = -1; clock = audio.currentTime; step(performance.now(), true); } if (!raf) raf = requestAnimationFrame(loop); }
    if (calm()) return;
    if (stage) {
      const E = 'cubic-bezier(.22,1,.36,1)';
      if (!on) return void document.querySelector('main').animate([{ opacity: 0 }, { opacity: 1 }], 260);
      const s = sleeve.getBoundingClientRect();
      if (s.width && a.width) sleeve.animate([{ transformOrigin: '0 0', transform: `translate(${a.left - s.left}px,${a.top - s.top}px) scale(${a.width / s.width})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 560, easing: E });
      box.animate([{ opacity: 0, transform: 'translateY(50px)' }, { opacity: 1, transform: 'none' }], { duration: 520, delay: 80, easing: E, fill: 'backwards' });
      return;
    }
    const b = art.getBoundingClientRect(), ease = 'cubic-bezier(.22,1.05,.36,1)';
    if (art.hasAttribute('src') && b.width) art.animate([{ transformOrigin: '0 0', transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 440, easing: ease });
    document.querySelector('.now>div').animate([{ opacity: 0 }, { opacity: 0, offset: .3 }, { opacity: 1 }], { duration: 380 });
    if (on) box.animate([{ opacity: 0, transform: 'translateY(40px)' }, { opacity: 1, transform: 'none' }], { duration: 460, delay: 60, easing: ease, fill: 'backwards' });
    else if (!$('like').hidden) $('like').animate([{ opacity: 0 }, { opacity: 1 }], 300);
  }
  btn.onclick = e => { e.stopPropagation(); set(!open); };
  // chi scorre a mano legge in pace; dopo un po' il testo torna a seguire
  const free = () => { if (!timed) return; freeUntil = performance.now() + 3500; box.classList.add('free'); for (const l of lines) { l.move?.cancel(); l.move = null; } };
  box.addEventListener('touchmove', free, { passive: true }); box.addEventListener('wheel', free, { passive: true });
  box.addEventListener('click', e => {
    const l = timed && lines.find(x => !x.gap && x.el === e.target.closest('.ln'));
    if (!l) return;
    freeUntil = 0; box.classList.remove('free');
    audio.currentTime = l.t + .01; clock = l.t + .01; cur = -2; step(performance.now());
  });
  if (stage) document.addEventListener('keydown', e => { if (e.key === 'Escape' && open && !e.defaultPrevented) set(false); });
  for (const ev of ['play', 'pause']) audio.addEventListener(ev, awake);
  document.addEventListener('visibilitychange', () => { last = 0; awake(); });
  return {
    isOpen: () => open, close: () => set(false), toggle: () => set(!open),
    /* il player grande si e' chiuso: niente animazioni */
    drop() { if (open) { open = false; player.classList.remove('lyr'); btn.setAttribute('aria-pressed', false); awake(); } },
    track() { if (open) load(); },
  };
})();
