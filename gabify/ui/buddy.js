'use strict';
/* La mascotte. A riposo e' solo due occhi ai lati del nome; se la chiami, gli occhi volano al centro e spunta il resto. */
const SAY = {
  it: {
    hello: n => [`Ciao, sono ${n}. Come stai?`, `Eccomi! Come va oggi?`, `Mi hai chiamato? Dimmi, come stai?`],
    moods: { good: 'Alla grande', meh: 'Così così', bad: 'Non molto bene' },
    good: ['Che bello! Allora alziamo il volume.', 'Evvai. Questa energia merita una canzone giusta.', 'Mi hai messo di buon umore anche tu.', 'Tienitela stretta, questa giornata.'],
    meh: ['Ci sta. Non tutte le giornate devono essere memorabili.', 'Né su né giù: a volte basta una canzone per spostare l’ago.', 'Capito. Restiamo tranquilli, senza fretta.'],
    bad: ['Mi dispiace che oggi sia così. Resto qui quanto vuoi.', 'Non devi stare bene per forza. Basta arrivare a stasera, un pezzo alla volta.', 'È una giornata pesante, non è chi sei.', 'Puoi andare piano. Piano va benissimo.', 'Respira con me: dentro… e fuori. Ancora una volta.', 'Un sorso d’acqua, una canzone, e il resto può aspettare cinque minuti.', 'Se non ti va di fare niente per un po’, io non lo dico a nessuno.', 'Hai già attraversato giornate storte. Anche questa passa.', 'Quello che senti conta, anche se non sai spiegarlo.'],
    talk: 'Se questo peso dura da un po’, parlane con una persona di cui ti fidi. Non devi portarlo solo tu.',
    more: 'Dimmene un’altra', thanks: 'Grazie', play: 'Metti i miei preferiti', bye: 'Quando vuoi. Sono qui accanto al nome.',
    poke: ['Ih, solletico!', 'Ehi!', 'Boing.', 'Di nuovo?'], angry: 'Adesso basta però! …Va bene, ti perdono.',
    looks: { cherub: ['Non temere. Come stai?', 'Non temere, vedo tutto… ma dimmelo tu: come va?'], mercury: ['Prendo la forma del tuo umore. Qual è?', 'Scorro io, se oggi non scorre niente. Come stai?'], skull: ['Sono tutto ossa e buoni ascolti. Come va?', 'Sotto sotto siamo uguali. Come stai?'], cat: ['Mi hai svegliato. Spero per una buona canzone. Come stai?', 'Ti stavo giudicando in silenzio. Come va oggi?'] },
    vibe: 'Vibing', state: { happy: 'felice', angry: 'arrabbiato', sad: 'malinconico', calm: 'rilassato', hype: 'gasato' }, now: m => `Questa canzone mi fa sentire ${m}.`, listen: 'Fammi ascoltare qualche secondo…', silent: 'Metti una canzone e la ascolto con te.',
  },
  en: {
    hello: n => [`Hi, I’m ${n}. How are you?`, `Here I am! How’s today going?`, `You called? Tell me, how are you?`],
    moods: { good: 'Great', meh: 'So-so', bad: 'Not very well' },
    good: ['Love that! Let’s turn it up.', 'Yes! That energy deserves the right song.', 'Now I’m in a good mood too.', 'Hold on to this day.'],
    meh: ['Fair enough. Not every day has to be memorable.', 'Not up, not down: sometimes one song is enough to tip it.', 'Got it. Let’s take it easy, no rush.'],
    bad: ['I’m sorry today is like this. I’ll stay as long as you want.', 'You don’t have to be okay. Just get to tonight, one track at a time.', 'It’s a heavy day, it’s not who you are.', 'You can go slowly. Slow is fine.', 'Breathe with me: in… and out. One more time.', 'A sip of water, one song, and the rest can wait five minutes.', 'If you feel like doing nothing for a while, I won’t tell anyone.', 'You’ve been through rough days before. This one passes too.', 'What you feel matters, even if you can’t explain it.'],
    talk: 'If this has been weighing on you for a while, talk to someone you trust. You don’t have to carry it alone.',
    more: 'Tell me another', thanks: 'Thanks', play: 'Play my favorites', bye: 'Anytime. I’m right here next to the name.',
    poke: ['Hee, that tickles!', 'Hey!', 'Boing.', 'Again?'], angry: 'Okay, enough! …Fine, I forgive you.',
    looks: { cherub: ['Be not afraid. How are you?', 'Be not afraid, I see everything… but you tell me: how’s it going?'], mercury: ['I take the shape of your mood. What is it?', 'I’ll do the flowing if nothing flows today. How are you?'], skull: ['I’m all bones and good taste. How’s it going?', 'Underneath we’re all the same. How are you?'], cat: ['You woke me up. I hope it’s for a good song. How are you?', 'I was judging you in silence. How’s today going?'] },
    vibe: 'Vibing', state: { happy: 'happy', angry: 'angry', sad: 'wistful', calm: 'relaxed', hype: 'hyped' }, now: m => `This song makes me feel ${m}.`, listen: 'Let me listen for a few seconds…', silent: 'Play a song and I’ll listen with you.',
  },
};
/* ---------- umore dallo spettro ----------
   Stima, non magia: guarda quanto il brano e' mosso (attacchi al secondo), brillante, distorto e pieno. */
const Vibe = (() => {
  let ctx, an, tap, tapped, timer, freq, wave, prev, onMood = () => {}, onBeat = () => {};
  let top = 0.05, acc, mood = null, want = null, wantN = 0, lastBeat = 0, bassAvg = 0;
  const reset = () => { acc = { level: 0, bright: 0, noise: 0, flux: 0, hits: 0, n: 0 }; };
  reset();
  function connect() {
    if (engine) { an ||= new NativeEar(engine.n); ctx = { get sampleRate() { return an.rate; } }; freq ||= new Float32Array(1024); wave ||= new Float32Array(2048); prev ||= new Float32Array(1024); return true; }
    // con la catena WebAudio gia' attiva mi aggancio li'; altrimenti ascolto una copia, senza toccare l'audio che esce
    const via = mediaNode || 'copy', id = via === 'copy' ? audio.currentSrc : 'chain';
    if (tapped === id && an) return true;
    try { tap?.disconnect(an); } catch {}
    try {
      if (via === 'copy') {
        if (!audio.captureStream) return false;
        const s = audio.captureStream();
        if (!s.getAudioTracks().length) return false;
        ctx = ctx && ctx !== audioCtx ? ctx : new AudioContext(); tap = ctx.createMediaStreamSource(s);
      } else { ctx = audioCtx; tap = mediaNode; }
      an = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0 }); tap.connect(an); ctx.resume();
      freq = new Float32Array(an.frequencyBinCount); wave = new Float32Array(an.fftSize); prev = new Float32Array(freq.length); tapped = id; return true;
    } catch { return false; }
  }
  function features() {
    an.getFloatTimeDomainData(wave); an.getFloatFrequencyData(freq);
    let e = 0; for (const x of wave) e += x * x;
    const rms = Math.sqrt(e / wave.length), hz = ctx.sampleRate / an.fftSize;
    let sum = 0, cen = 0, flux = 0, bass = 0, logs = 0, lin = 0, k = 0;
    for (let i = 2; i < freq.length && i * hz < 12000; i++) {
      const m = 10 ** (freq[i] / 20) || 0;
      sum += m; cen += m * i * hz; flux += Math.max(0, m - prev[i]); prev[i] = m;
      if (i * hz < 160) bass += m;
      if (i * hz > 800 && i * hz < 7000) { logs += Math.log(m + 1e-9); lin += m; k++; }
    }
    return { rms, bright: sum ? cen / sum : 0, flux: sum ? flux / sum : 0, noise: lin ? Math.exp(logs / k) / (lin / k + 1e-9) : 0, bass };
  }
  // soglie tarate su cinque brani sintetici (lento, pad, pop, dance, metal), non su musica vera
  function classify(a) {
    const lively = a.flux;
    if (a.level < 0.22) return 'calm';
    if (a.noise > 0.56 && a.bright > 1800 && a.level > 0.5) return 'angry';
    if (lively > 0.34 && a.bright > 1500) return 'hype';
    if (lively < 0.2 && a.bright < 1100) return 'sad';
    if (lively < 0.2) return 'calm';
    return 'happy';
  }
  function tick() {
    if (audio.paused || document.hidden || !connect()) return;
    const f = features();
    if (f.rms < 1e-4) return;
    top = Math.max(f.rms, top * 0.9995);
    acc.level += f.rms / top; acc.bright += f.bright; acc.noise += f.noise; acc.flux += f.flux; acc.n++;
    const now = performance.now();
    if (f.bass > bassAvg * 1.35 && now - lastBeat > 260 && f.rms > top * 0.25) { lastBeat = now; onBeat(); }
    bassAvg = bassAvg * 0.9 + f.bass * 0.1;
    if (acc.n < 36) return; // circa tre secondi
    const a = { level: acc.level / acc.n, bright: acc.bright / acc.n, noise: acc.noise / acc.n, flux: acc.flux / acc.n };
    reset();
    const m = classify(a);
    api.last = { ...a, mood: m };
    wantN = m === want ? wantN + 1 : 1; want = m;
    // il primo giudizio e' immediato, poi serve una conferma: niente sbalzi a ogni pausa
    if (m !== mood && (mood === null || wantN >= 2)) onMood(mood = m);
  }
  const api = {
    last: null, classify, get mood() { return mood; },
    start(m, b) { onMood = m; onBeat = b; timer ||= setInterval(tick, 80); },
    stop() { clearInterval(timer); timer = 0; mood = null; },
    song() { mood = want = null; wantN = 0; top = 0.05; reset(); },
  };
  return api;
})();

const Buddy = (() => {
  const brand = $('brand'), box = $('buddy');
  const MOUTH = { neutral: 'M50 84q10 6 20 0', happy: 'M46 81q14 17 28 0', hype: 'M46 80q14 24 28 0z', calm: 'M53 85q7 4 14 0', sad: 'M50 89q10 -8 20 0', angry: 'M48 88q6 -6 12 0t12 0', care: 'M51 85q9 7 18 0', oh: 'M55 85a5 6 0 1 0 10 0a5 6 0 1 0 -10 0' };
  let listening = false, open = false, mood = 'neutral', asked = 0, pokes = 0, pokeT, blinkT, holdT, lastSong = '', recent = [];
  const S = () => SAY[lang], pick = list => { const free = list.filter(x => !recent.includes(x)), x = (free.length ? free : list)[Math.floor(Math.random() * (free.length || list.length))]; recent = [x, ...recent].slice(0, 4); return x; };
  const eye = side => h('i', { className: 'eye ' + side }, h('i'));
  const eyes = () => document.querySelectorAll('#brand .eye, #buddy .eye');

  function setMood(m) {
    mood = m; brand.dataset.mood = m; box.dataset.mood = m;
    box.querySelector('.mouth')?.setAttribute('d', MOUTH[m]);
    if (Pets.real()) { Pets.mood(brand, m); if (open) { Pets.mood(box, m); Pets.pace(m); } }
  }
  const rest = () => setMood((ui.buddy.vibe && !audio.paused && Vibe.mood) || 'neutral');
  function feel(m, ms = 3500) { setMood(m); clearTimeout(holdT); holdT = setTimeout(() => open ? setMood(m === 'care' ? 'care' : 'neutral') : rest(), ms); }

  const aim = (e, x, y) => { if (e.eye) return Pets.aim(e, x, y); e.style.setProperty('--lx', x); e.style.setProperty('--ly', y); };
  function look(x, y) { // gli occhi seguono dito e mouse
    const pet = open && box.querySelector('.pet.real');
    if (pet) { const b = pet.getBoundingClientRect(), f = (v, m) => Math.max(-1, Math.min(1, v / m)); pet.style.setProperty('--gx', f(x - b.left - b.width / 2, 260)); pet.style.setProperty('--gy', f(y - b.top - b.height / 2, 320)); }
    eyes().forEach(e => {
      const b = e.getBoundingClientRect(), dx = x - b.left - b.width / 2, dy = y - b.top - b.height / 2, d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 160);
      aim(e, (dx / d) * k, (dy / d) * k);
    });
  }
  function blink() {
    clearTimeout(blinkT);
    blinkT = setTimeout(() => {
      if (!document.hidden && !calm()) {
        if (Pets.real()) Pets.blink(eyes()); else eyes().forEach(e => e.animate([{ scale: '1 1' }, { scale: '1.08 .08' }, { scale: '1 1' }], { duration: 170 }));
        if (Math.random() < 0.35) { const x = Math.random() * 2 - 1; const y = Math.random() * 0.6 - 0.2; eyes().forEach(e => aim(e, x, y)); }
      }
      blink();
    }, 2200 + Math.random() * 4200);
  }
  function beat() {
    if (calm() || document.hidden) return;
    const big = mood === 'hype' || mood === 'angry' ? 1 : 0.55;
    brand.querySelectorAll('.eye').forEach(e => e.animate([{ translate: '0 0' }, { translate: `0 ${-3.5 * big}px` }, { translate: '0 0' }], { duration: 240, easing: 'ease-out' }));
    if (Pets.real()) return Pets.beat(big);
    box.querySelector('.pet')?.animate([{ transform: 'none' }, { transform: `scale(${1 + .05 * big},${1 - .06 * big})` }, { transform: 'none' }], { duration: 260, easing: 'ease-out' });
  }
  function hop() { if (calm()) return; if (Pets.real()) return Pets.poke(); box.querySelector('.pet')?.animate([{ transform: 'none' }, { transform: 'scale(1.1,.86)', offset: .2 }, { transform: 'translateY(-22px) scale(.94,1.08)', offset: .5 }, { transform: 'scale(1.08,.9)', offset: .8 }, { transform: 'none' }], { duration: 560, easing: 'ease-in-out' }); }

  function speak(text, ...buttons) {
    const p = box.querySelector('.say'); p.textContent = text; Pets.chatter(Math.min(2600, 300 + text.length * 32));
    if (!calm()) p.animate([{ opacity: 0, translate: '0 6px' }, { opacity: 1, translate: '0 0' }], { duration: 240 });
    box.querySelector('.choices').replaceChildren(...buttons.filter(Boolean).map(([label, fn, main]) => h('button', { type: 'button', className: main ? 'primary' : '', textContent: label, onclick: fn })));
  }
  const favs = () => settings.playlists.Preferiti.length ? [S().play, () => { const l = [...settings.playlists.Preferiti]; playList(l, Math.floor(Math.random() * l.length)); close(); }] : null;
  function ask() {
    asked = 0; setMood('neutral');
    const m = S().moods;
    speak(pick([...S().hello(ui.buddy.name), ...(S().looks[Pets.look()] || [])]), [m.good, () => { feel('happy', 6000); hop(); speak(pick(S().good), favs(), [S().thanks, bye, true]); }],
      [m.meh, () => { feel('calm', 6000); speak(pick(S().meh), favs(), [S().thanks, bye, true]); }], [m.bad, cheer]);
  }
  function cheer() {
    clearTimeout(holdT); setMood('care');
    speak(++asked === 4 ? S().talk : pick(S().bad), [S().more, cheer], favs(), [S().thanks, bye, true]);
  }
  function bye() { feel('happy', 1500); hop(); speak(S().bye); setTimeout(close, 1500); }
  function poke() {
    clearTimeout(pokeT); pokeT = setTimeout(() => (pokes = 0), 2500);
    if (++pokes >= 6) { pokes = 0; feel('angry', 3000); box.querySelector('.say').textContent = S().angry; return; }
    hop(); feel(pokes % 2 ? 'happy' : 'oh', 900);
    if (pokes > 1) box.querySelector('.say').textContent = pick(S().poke);
  }

  function build() {
    const vibe = h('input', { type: 'checkbox', checked: ui.buddy.vibe, onchange: () => { ui.buddy.vibe = vibe.checked; save(); applyEq(); apply(); if (vibe.checked) { listening = true; speak(audio.paused ? S().silent : S().listen, [S().thanks, bye, true]); } } });
    const name = h('input', { type: 'text', className: 'bname', value: ui.buddy.name, maxLength: 16, ariaLabel: L('Nome della mascotte'), onchange: () => { ui.buddy.name = name.value.trim() || 'Bibo'; name.value = ui.buddy.name; save(); apply(); } });
    name.onkeydown = e => { if (e.key === 'Enter') name.blur(); };
    const pet = h('button', { type: 'button', className: 'pet', ariaLabel: ui.buddy.name, onclick: poke });
    if (Pets.real()) Pets.build(pet); else {
      pet.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true"><defs><radialGradient id="pg" cx=".36" cy=".3" r=".85"><stop offset="0" class="g0"/><stop offset=".5" class="g1"/><stop offset="1" class="g2"/></radialGradient></defs>
      <path class="skin" d="M63 9c5 13 40 30 40 63c0 25-19 40-43 40S17 97 17 72c0-30 34-42 46-63z" fill="url(#pg)"/>
      <path class="shine" d="M33 58c3-12 13-20 21-26"/><path class="shine low" d="M88 90c-6 8-14 11-20 12"/>
      <path class="band" d="M20 66C18 24 102 24 100 66"/><rect class="cup" x="9" y="56" width="15" height="27" rx="7.500"/><rect class="cup" x="96" y="56" width="15" height="27" rx="7.500"/>
      <circle class="cheek" cx="37" cy="80" r="6"/><circle class="cheek" cx="83" cy="80" r="6"/><path class="mouth" d="${MOUTH.neutral}"/></svg>`;
      pet.append(eye('l'), eye('r')); }
    box.replaceChildren(h('div', { className: 'bcard', role: 'dialog', ariaLabel: ui.buddy.name },
      h('button', { type: 'button', className: 'bclose', ariaLabel: L('Chiudi'), innerHTML: svg('✕'), onclick: close }),
      h('div', { className: 'stage' }, pet), name, h('p', { className: 'say', ariaLive: 'polite' }), h('div', { className: 'choices' }),
      h('label', { className: 'vibe' }, S().vibe, vibe)));
  }
  // gli occhi partono da dove stavano, ai lati del nome
  function fly(back) {
    const from = brand.querySelectorAll('.eye'), to = box.querySelectorAll('.eye'), o = { duration: back ? 260 : 520, easing: back ? OUT : SPRING, fill: 'both' };
    const dir = f => back ? f.reverse() : f;
    to.forEach((e, i) => { const a = from[i].getBoundingClientRect(), b = e.getBoundingClientRect(); e.animate(dir([{ transform: `translate(${a.left + a.width / 2 - b.left - b.width / 2}px,${a.top + a.height / 2 - b.top - b.height / 2}px) scale(${a.width / b.width})` }, { transform: 'none' }]), o); });
    box.querySelector('.ghost')?.animate(dir([{ opacity: 1 }, { opacity: 1, offset: .7 }, { opacity: 0 }]), o);
    box.querySelectorAll('.pet svg,.pet .part').forEach(e => e.animate(dir([{ scale: .2, opacity: 0 }, { scale: 1, opacity: getComputedStyle(e).opacity }]), { ...o, fill: back ? 'both' : 'backwards', delay: back ? 0 : 90 }));
    box.querySelectorAll('.bname,.say,.choices,.vibe,.bclose').forEach((e, i) => e.animate(dir([{ opacity: 0, translate: '0 10px' }, { opacity: 1, translate: '0 0' }]), { duration: back ? 120 : 260, delay: back ? 0 : 200 + i * 40, fill: 'both' }));
    return box.querySelector('.bcard').animate(dir([{ '--card': 0, opacity: 0 }, { opacity: 1 }]), { duration: back ? 240 : 200, fill: 'both' });
  }
  function show(fresh) { // fresh: appena scelta in Personalizza, si presenta
    if (!ui.buddy.on || (open && !fresh)) return;
    open = true; build(); box.hidden = false; brand.classList.add('away');
    const b = brand.getBoundingClientRect(), card = box.querySelector('.bcard'), w = card.offsetWidth;
    card.style.left = Math.max(12, Math.min(innerWidth - w - 12, b.left + b.width / 2 - w / 2)) + 'px';
    card.style.top = Math.max(12, Math.min(b.bottom + 8, innerHeight - card.offsetHeight - 12)) + 'px';
    ask(); if (!calm()) fly(false);
    if (ui.buddy.vibe && !audio.paused && Vibe.mood) { setMood(Vibe.mood); box.querySelector('.say').textContent += ' ' + S().now(S().state[Vibe.mood]); }
    try { native?.setExpanded(true); } catch {}
  }
  function close() {
    if (!open) return;
    open = listening = false; asked = 0; clearTimeout(holdT);
    reach();
    const end = () => { if (open) return; box.hidden = true; Pets.close(); box.replaceChildren(); brand.classList.remove('away'); rest(); };
    if (calm()) end(); else fly(true).onfinish = end;
  }
  let worn = 'drop';
  function dress() { // gli occhi accanto al nome sono quelli della mascotte scelta
    if (worn === Pets.look()) return; worn = Pets.look();
    brand.querySelectorAll('.eye').forEach((e, i) => { const n = Pets.real() ? Pets.eye(i ? 'r' : 'l') : eye(i ? 'r' : 'l'); e.replaceWith(n); });
    setMood(mood);
  }
  function apply() {
    dress();
    brand.classList.toggle('alone', !ui.buddy.on); brand.disabled = !ui.buddy.on;
    brand.title = ui.buddy.on ? L('Chiama {0}', ui.buddy.name) : ''; brand.ariaLabel = brand.title || 'Bibus';
    if (ui.buddy.on && ui.buddy.vibe) Vibe.start(m => {
      if (open && asked) return; // sta consolando: la musica aspetta
      setMood(m);
      if (open && listening) box.querySelector('.say').textContent = S().now(S().state[m]);
    }, beat); else { Vibe.stop(); if (!open) setMood('neutral'); }
    if (!ui.buddy.on) close();
  }
  if (PHONE) document.querySelector('main header').prepend(brand);
  brand.onclick = () => open ? close() : show();
  box.onpointerdown = e => { if (e.target === box) close(); };
  addEventListener('keydown', e => { if (open && e.key === 'Escape') close(); });
  addEventListener('pointermove', e => look(e.clientX, e.clientY), { passive: true });
  addEventListener('pointerdown', e => look(e.clientX, e.clientY), { passive: true });
  blink();
  return {
    apply, close, isOpen: () => open, show,
    track() {
      const id = queue[index]?.id;
      if (id !== lastSong) { lastSong = id; Vibe.song(); }
      if (audio.paused && !open) setMood('neutral');
    },
  };
})();
