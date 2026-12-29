'use strict';
/* Scegliere piu' brani insieme (pressione lunga, tasto destro o "Seleziona"), eliminarne i file, artisti seguiti. */
const Pick = (() => {
  let picked = null, place = '', timer = 0, from = null, eat = false;
  const key = t => t.source + '|' + t.id;
  const here = () => [view, openList, view === 'artist' && artistName, disc?.kind, disc?.id].join('|');
  const list = () => [...picked.values()];

  function start(t) {
    if (!picked) { picked = new Map(); place = here(); }
    if (t) picked.set(key(t), t);
    render();
  }
  function stop() { picked = null; render(); }
  function toggleOne(t, el) {
    const k = key(t);
    picked.has(k) ? picked.delete(k) : picked.set(k, t);
    el.classList.toggle('picked', picked.has(k)); el.setAttribute('aria-selected', picked.has(k));
    $('actions').replaceChildren(...bar());
  }
  /* Chiamata a ogni ridisegno: cambiando schermata la selezione finisce. */
  function check() {
    if (picked && place !== here()) picked = null;
    document.documentElement.classList.toggle('picking', !!picked);
    return !!picked;
  }

  function hook(el, t) {
    if (picked) { el.classList.toggle('picked', picked.has(key(t))); el.setAttribute('aria-selected', picked.has(key(t))); }
    el.addEventListener('click', e => {
      if (eat || picked) { e.stopPropagation(); e.preventDefault(); }
      if (eat) { eat = false; return; }
      if (picked) toggleOne(t, el);
    }, true);
    el.addEventListener('pointerdown', e => {
      eat = false; clearTimeout(timer);
      if (e.pointerType === 'mouse' || picked) return;
      from = [e.clientX, e.clientY];
      timer = setTimeout(() => { eat = true; start(t); }, 450);
    });
    el.addEventListener('pointermove', e => { if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10) clearTimeout(timer); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => clearTimeout(timer));
    el.addEventListener('contextmenu', e => { e.preventDefault(); if (!picked) start(t); });
    return el;
  }
  // dopo una pressione lunga la riga e' stata ridisegnata: il tocco finale arriva a quella nuova
  document.addEventListener('pointerup', () => { clearTimeout(timer); if (eat) setTimeout(() => (eat = false), 60); }, true);
  // e la schermata sotto il dito puo' essersi spostata: quel tocco non deve premere nulla
  document.addEventListener('click', e => { if (eat) { eat = false; e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener('scroll', () => clearTimeout(timer), true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && picked) stop(); });

  /* ----- file ----- */
  // su PC la libreria contiene anche la musica dell'utente: si eliminano solo i file scaricati da Bibus
  const fileOf = t => {
    const f = t.source === 'local' ? t : downloaded(t);
    return f && (PHONE || f.id.startsWith(boot.downloads)) ? f : null;
  };
  const online = t => {
    const id = videoOf(t);
    return id && { ...t, id, source: 'youtube', quality: 'YouTube Music', cover: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  };
  async function erase(tracks) {
    const now = queue[index], files = new Map();
    let busy = false;
    for (const t of tracks) {
      const f = fileOf(t);
      if (!f) continue;
      if (now && (same(f, now) || (videoOf(now) && videoOf(now) === videoOf(f)))) busy = true; else files.set(f.id, f);
    }
    if (!files.size) return toast(busy ? L('È il brano in riproduzione.') : L('Niente da eliminare.'));
    let gone;
    try { gone = new Set(await invoke('delete_tracks', { ids: [...files.keys()] })); } catch (e) { return toast(e); }
    library = library.filter(l => !gone.has(l.id));
    // dove il brano era in una playlist o in coda resta la versione online, se c'e'
    const swap = l => {
      const seen = new Set(l.filter(t => t.source === 'youtube').map(t => t.id));
      return l.flatMap(t => {
        if (t.source !== 'local' || !gone.has(t.id)) return [t];
        const o = online(t);
        return o && !seen.has(o.id) ? (seen.add(o.id), [o]) : [];
      });
    };
    const hit = l => l.some(t => t.source === 'local' && gone.has(t.id));
    let kept = false;
    for (const [n, l] of Object.entries(settings.playlists)) if (hit(l)) { settings.playlists[n] = swap(l); kept = true; }
    if (hit(queue)) { const cur = queue[index]; queue = swap(queue); index = queue.indexOf(cur); engine?.edit(queue, index); }
    if (hit(results)) results = swap(results);
    if (hit(artistTracks)) artistTracks = swap(artistTracks);
    if (kept) save();
    const left = files.size - gone.size;
    toast((gone.size === 1 ? L('1 brano eliminato') : L('{0} brani eliminati', gone.size)) + (busy ? '. ' + L('Quello in riproduzione è rimasto.') : '') + (left ? '. ' + L('{0} non si possono eliminare.', left) : ''));
    picked = null;
    render();
  }
  /* Due tocchi: il primo chiede conferma e dopo un po' ci ripensa da solo. */
  function sure(button, ask, fn) {
    const was = [...button.childNodes].map(n => n.cloneNode(true));
    button.onclick = e => {
      e.stopPropagation();
      if (button.dataset.sure) return fn();
      button.dataset.sure = 1; button.textContent = ask;
      setTimeout(() => { if (button.isConnected && button.dataset.sure) { delete button.dataset.sure; button.replaceChildren(...was); } }, 3500);
    };
    return button;
  }
  const bin = t => fileOf(t) && sure(icon('🗑', L('Elimina il file'), () => {}), L('Elimina?'), () => erase([t]));

  /* ----- barra ----- */
  function bar() {
    const all = visible(), l = list(), n = l.length, b = (text, fn, off) => h('button', { textContent: text, onclick: fn, disabled: !!off });
    const files = l.filter(fileOf), online = l.filter(t => t.source === 'youtube' && !downloaded(t));
    const full = all.length && all.every(t => picked.has(key(t)));
    const mine = view === 'favorites' || (view === 'disc' && disc.kind === 'fav') ? 'Preferiti' : view === 'playlists' && openList;
    return [
      h('b', { className: 'count', textContent: n === 1 ? L('1 scelto') : L('{0} scelti', n) }),
      b(full ? L('Nessuno') : L('Tutti'), () => { picked = new Map(full ? [] : all.map(t => [key(t), t])); render(); }),
      n === 1 && b(L('Dettagli'), () => Heard.details(l[0])),
      b(L('+ Playlist'), () => addToPlaylist(l), !n),
      view !== 'favorites' && b('♥\uFE0E ' + L('Preferiti'), () => {
        const add = l.filter(t => !favorites().some(f => same(f, t)));
        settings.playlists.Preferiti = [...favorites(), ...add]; save(); toast(L('Aggiunto a {0}', L('Preferiti')), 2500); stop();
      }, !n),
      view !== 'queue' && b(L('+ Coda'), () => { queue.push(...l.filter(t => !queue.some(q => same(q, t)))); engine?.edit(queue, index); toast(L('Aggiunto alla coda'), 2500); stop(); }, !n),
      online.length > 0 && b(L('Scarica'), () => { picked = null; download(online); }),
      mine && b(L('Togli da qui'), () => { settings.playlists[mine] = settings.playlists[mine].filter(t => !picked.has(key(t))); save(); stop(); }, !n),
      view === 'queue' && b(L('Togli da qui'), () => {
        const cur = queue[index];
        queue = queue.filter(t => t === cur || !picked.has(key(t))); index = queue.indexOf(cur); engine?.edit(queue, index); stop();
      }, !n),
      files.length > 0 && sure(h('button', { className: 'danger', textContent: PHONE ? L('Elimina dal telefono') : L('Elimina i file') }), files.length === 1 ? L('Elimini 1 brano?') : L('Elimini {0} brani?', files.length), () => erase(files)),
      b(L('Fine'), stop),
    ].filter(Boolean);
  }
  const button = () => visible().length > 0 && h('button', { textContent: L('Seleziona'), onclick: () => start() });
  return { hook, check, bar, button, bin, stop, on: () => !!picked };
})();

/* ---------- artisti seguiti ---------- */
const Follow = (() => {
  const is = a => ui.artists.find(x => a.id && x.id ? x.id === a.id : sameName(x.name, a.name));
  function button() {
    const info = artistInfo && !artistInfo.error ? artistInfo : null;
    const who = info ? { id: info.id, name: info.name, image: info.image, subscribers: info.subscribers } : { id: artistFrom?.id, name: artistName };
    const old = is(who);
    if (!old && !info) return null; // il profilo sta ancora arrivando
    if (old && info && (old.image !== info.image || old.name !== info.name)) { Object.assign(old, who); save(); }
    const b = h('button', { className: 'follow', textContent: old ? L('✓ Segui già') : L('+ Segui'), onclick: () => {
      if (old) ui.artists = ui.artists.filter(x => x !== old); else ui.artists = [who, ...ui.artists];
      save(); toast(old ? L('Non segui più {0}', who.name) : L('{0} è nella Libreria', who.name), 2500); render();
    } });
    b.setAttribute('aria-pressed', !!old);
    return b;
  }
  function strip() {
    const q = $('query').value.trim().toLowerCase(), l = ui.artists.filter(a => a.name.toLowerCase().includes(q));
    if (!l.length || Pick.on()) return null;
    const s = artistStrip(l); s.classList.add('mine');
    return s;
  }
  return { button, strip };
})();
