'use strict';
/* Quanto si ascolta. I numeri li tiene il nucleo (src-tauri/src/heard.rs): qui si contano su PC, su Android conta Engine.kt.
   Un ascolto vale dopo 30 secondi, o meta' brano se e' piu' corto. */
const Heard = (() => {
  let rows = [], byKey = new Map(), cur = null, last = 0, asked = 0;
  const month = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const keyOf = t => videoOf(t) || `f:${t.title.trim().toLowerCase()}\n${t.artist.trim().toLowerCase()}`; // come heard.rs

  /* ----- conteggio su PC ----- */
  function send() {
    if (!cur) return;
    const secs = Math.floor(cur.secs), plays = cur.due;
    if (!secs && !plays) return;
    cur.secs -= secs; cur.due = 0;
    invoke('heard_add', { track: cur.t, plays, secs, month: month() }).catch(() => {});
  }
  function tick() {
    const now = performance.now(), t = queue[index], gone = Math.min(1500, now - last);
    last = now;
    if (audio.paused || !t) return;
    if (!cur || cur.job !== playToken) {
      // lo stesso brano ripreso dopo un errore non e' un altro ascolto
      if (cur && same(cur.t, t) && audio.currentTime > 5) cur.job = playToken;
      else { send(); cur = { t, job: playToken, secs: 0, all: 0, due: 0, counted: false }; return; }
    }
    cur.secs += gone / 1000; cur.all += gone / 1000;
    const len = audio.duration || t.duration || 0;
    if (!cur.counted && cur.all >= (len ? Math.min(30, len / 2) : 30)) { cur.counted = true; cur.due = 1; }
    if (cur.secs >= 60) send();
  }
  if (!engine) {
    audio.addEventListener('timeupdate', tick);
    audio.addEventListener('play', () => (last = performance.now()));
    audio.addEventListener('pause', send);
    audio.addEventListener('ended', () => { send(); cur = null; });
    addEventListener('pagehide', send);
  }

  /* ----- lettura ----- */
  async function load() {
    asked = Date.now();
    try { rows = await invoke('heard') || []; } catch { rows = []; }
    byKey = new Map(rows.map(r => [r.key, r]));
  }
  // chi guarda un elenco vuole i numeri di adesso
  function fresh() { if (Date.now() - asked > 4000) { send(); load().then(() => ['library', 'disc', 'artist', 'wrapped'].includes(view) && render()); } }
  // un brano di un altro dispositivo suona qui solo se viene da YouTube o se il file c'e' anche qui
  const playable = r => r.track.id ? r.track : library.find(l => keyOf(l) === r.key) || null;
  const list = l => l.map(r => { const t = playable(r); return t && { ...t }; }).filter(Boolean).slice(0, 100);
  const recent = () => list([...rows].sort((a, b) => b.last - a.last));
  const top = () => list(rows.filter(r => r.plays).sort((a, b) => b.plays - a.plays || b.secs - a.secs));
  const of = t => byKey.get(keyOf(t));
  const names = t => String(t.artist).split(/,\s*/).filter(Boolean);
  function artist(name) {
    const l = rows.filter(r => names(r.track).some(n => sameName(n, name)));
    return { plays: l.reduce((s, r) => s + r.plays, 0), secs: l.reduce((s, r) => s + r.secs, 0) };
  }
  const times = n => n === 1 ? L('1 ascolto') : L('{0} ascolti', new Intl.NumberFormat(lang).format(n));
  const span = s => s < 60 ? L('meno di un minuto') : s < 3600 ? L('{0} min', Math.floor(s / 60)) : L('{0} h {1} min', Math.floor(s / 3600), Math.floor(s % 3600 / 60));
  const summary = o => o && (o.plays || o.secs) ? `${times(o.plays)}, ${span(o.secs)}` : '';

  function details(t) {
    const r = of(t), art = hd(artUrl(t), 544), day = r && new Date(r.last).toLocaleString(lang, { dateStyle: 'long', timeStyle: 'short' });
    const item = (k, v) => v ? [h('dt', { textContent: k }), h('dd', { textContent: v })] : [];
    Modal.open(t.title, art && h('img', { className: 'mart', src: art, alt: '', onerror: e => e.target.remove() }),
      h('dl', { className: 'facts' }, ...item(L('Artista'), t.artist), ...item('Album', t.album), ...item(L('Durata'), t.duration ? time(t.duration) : ''), ...item(L('Qualità'), (downloaded(t) || t).quality),
        ...item(L('Ascolti'), String(r?.plays || 0)), ...item(L('Tempo d’ascolto'), r?.secs ? span(r.secs) : ''), ...item(L('Ultima volta'), day)),
      !r && h('p', { className: 'dim', textContent: L('Il conteggio parte dopo 30 secondi d’ascolto.') }));
  }

  /* ----- Wrapped ----- */
  let year = 0;
  const years = () => [...new Set(rows.flatMap(r => Object.keys(r.months).map(m => +m.slice(0, 4))))].sort((a, b) => b - a);
  function sums(y) {
    const songs = [], people = new Map(), months = Array.from({ length: 12 }, () => 0);
    let plays = 0, secs = 0;
    for (const r of rows) {
      let p = 0, s = 0;
      for (const [m, [a, b]] of Object.entries(r.months)) if (+m.slice(0, 4) === y) { p += a; s += b; months[+m.slice(5) - 1] += b; }
      if (!p && !s) continue;
      plays += p; secs += s; songs.push({ r, plays: p, secs: s });
      for (const n of names(r.track)) { const k = n.toLowerCase(), o = people.get(k) || { name: n, plays: 0, secs: 0, best: null }; o.plays += p; o.secs += s; if (!o.best || p > o.best.plays) o.best = { r, plays: p }; people.set(k, o); }
    }
    const by = (a, b) => b.plays - a.plays || b.secs - a.secs;
    return { songs: songs.sort(by), people: [...people.values()].sort(by), months, plays, secs };
  }
  // la copertina di un file sta nella libreria, non nel conteggio
  const pic = r => artUrl(playable(r) || r.track);
  function wrapped() {
    const all = years();
    if (!all.includes(year)) year = all[0] || new Date().getFullYear();
    const w = sums(year), page = h('div', { className: 'wrapped' });
    if (!w.plays) {
      page.append(h('div', { className: 'empty', textContent: L('Il Wrapped si riempie ascoltando: torna dopo qualche canzone.') }));
      return page;
    }
    const first = w.songs[0], num = n => new Intl.NumberFormat(lang).format(n), mins = Math.max(1, Math.round(w.secs / 60));
    if (all.length > 1) {
      const s = h('select', {}, ...all.map(y => h('option', { value: y, textContent: y }))); s.value = year; s.ariaLabel = L('Anno');
      s.onchange = () => { year = +s.value; render(); Motion.enter(0); Motion.wrapped(document.querySelector('.wrapped')); }; page.append(s);
    }
    const chart = (title, l) => h('section', { className: 'wlist' }, h('h2', { textContent: title }), h('ol', {}, ...l));
    page.append(
      h('section', { className: 'wbig' }, h('b', { textContent: num(mins), dataset: { n: mins } }), h('p', { textContent: L(mins === 1 ? 'minuto di musica nel {0}' : 'minuti di musica nel {0}', year) }), h('p', { className: 'dim', textContent: [w.songs.length === 1 ? L('1 canzone') : L('{0} canzoni diverse', num(w.songs.length)), w.people.length === 1 ? L('1 artista') : L('{0} artisti', num(w.people.length))].join(', ') })),
      h('section', { className: 'wsong' }, Disc.cased(hd(pic(first.r) || '', 544)),
        h('div', {}, h('p', { className: 'dim', textContent: L('La canzone dell’anno') }), h('b', { textContent: first.r.track.title }), h('p', { textContent: first.r.track.artist }), h('p', { className: 'dim', textContent: `${times(first.plays)}, ${span(first.secs)}` }),
          playable(first.r) && h('button', { className: 'primary', textContent: L('▶ Riproduci'), onclick: () => playList(list(w.songs.map(s => s.r)), 0) }))),
      chart(L('Le più ascoltate'), w.songs.slice(0, 5).map((s, i) => h('li', { onclick: () => playable(s.r) && playList(list(w.songs.map(x => x.r)), i) }, h('img', { src: hd(pic(s.r) || 'discs/vinile.webp', 226), alt: '' }), h('div', {}, h('b', { textContent: s.r.track.title }), h('span', { className: 'dim', textContent: s.r.track.artist })), h('span', { className: 'dim', textContent: times(s.plays) })))),
      chart(L('I tuoi artisti'), w.people.slice(0, 5).map(p => {
        const known = ui.artists.find(a => sameName(a.name, p.name));
        return h('li', { onclick: () => openArtist(p.name, known ? { id: known.id } : { track: videoOf(p.best.r.track) }) }, h('img', { className: 'round', src: hd(known?.image || pic(p.best.r) || 'discs/vinile.webp', 226), alt: '' }), h('div', {}, h('b', { textContent: p.name }), h('span', { className: 'dim', textContent: span(p.secs) })), h('span', { className: 'dim', textContent: times(p.plays) }));
      })),
      h('section', { className: 'wmonths' }, h('h2', { textContent: L('Mese per mese') }), h('div', { className: 'wbars' }, ...w.months.map((s, i) => {
        const name = new Date(2024, i, 1).toLocaleString(lang, { month: 'long' }), b = h('i', { title: `${name}: ${s ? span(s) : '0'}` });
        b.style.height = Math.max(s ? 4 : 1, s / Math.max(...w.months) * 100) + '%';
        return h('div', { className: s === Math.max(...w.months) ? 'best' : '' }, b, h('span', { textContent: name.slice(0, 1).toUpperCase() }));
      }))));
    return page;
  }
  function open() {
    settle();
    // mentre la schermata di prima se ne va si leggono i numeri di adesso, cosi' il conto non cambia sotto gli occhi
    send(); const read = load();
    const show = () => {
      leave(); view = 'wrapped'; openList = null; $('query').value = ''; $('content').scrollTop = 0;
      render(); enter(1); Motion.wrapped(document.querySelector('.wrapped'));
      const n = total().secs; read.then(() => view === 'wrapped' && total().secs !== n && render());
    };
    const wait = Motion.out(1);
    if (wait) leaving = { run: show, timer: setTimeout(settle, wait) }; else show();
  }
  const total = () => rows.reduce((s, r) => ({ plays: s.plays + r.plays, secs: s.secs + r.secs }), { plays: 0, secs: 0 });
  return { load, fresh, flush: send, recent, top, of, artist, times, span, summary, details, wrapped, open, total };
})();
