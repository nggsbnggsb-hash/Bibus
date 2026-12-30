'use strict';
/* Riordinare trascinando, backup completo, CSV, scelte dei widget. */

/* ---------- riordino ---------- */
const Sort = (() => {
  let on = false, place = '';
  const here = () => [view, openList, disc?.kind].join('|');
  const lists = () => view === 'playlists' && !openList; // l'elenco delle playlist stesse
  const size = () => lists() ? listNames().length : baseList().length;
  const can = () => !$('query').value.trim() && !Pick.on() && (lists() || view === 'queue' || view === 'favorites' || (view === 'playlists' && openList) || (view === 'disc' && disc?.kind === 'fav'));
  const grid = () => !lists() && tiled();
  /* a ogni ridisegno: cambiando schermata il riordino finisce */
  function check() {
    if (on && (place !== here() || !can())) on = false;
    document.documentElement.classList.toggle('sorting', on);
    return on;
  }
  // su PC la maniglia c'e' sempre; sul telefono, o con la griglia, la accende il pulsante
  const button = () => can() && (PHONE || grid()) && size() > 1 && h('button', { className: on ? 'primary' : '', textContent: on ? L('Fatto') : L('Riordina'), onclick: () => { on = !on; place = here(); render(); } });
  function move(a, b) {
    const put = l => { const c = l.slice(); c.splice(b, 0, ...c.splice(a, 1)); return c; };
    if (lists()) { ui.order = put(listNames()); save(); }
    else if (view === 'queue') { const cur = queue[index]; queue = put(queue); index = queue.indexOf(cur); engine?.edit(queue, index); keep(); }
    else { const n = view === 'playlists' ? openList : 'Preferiti'; settings.playlists[n] = put(settings.playlists[n]); save(); }
    render();
  }
  function grip(i) {
    if (!can() || (!on && (PHONE || grid()))) return null;
    const g = h('button', { className: 'grip', title: L('Trascina per spostare'), ariaLabel: L('Trascina per spostare'), innerHTML: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9h14M5 15h14"/></svg>' });
    g.onclick = e => e.stopPropagation();
    g.onkeydown = e => { const to = i + (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0); if (to === i) return; e.preventDefault(); e.stopPropagation(); if (to < 0 || to >= size()) return; move(i, to); $('content').querySelectorAll(':scope>.row')[to]?.querySelector('.grip')?.focus(); };
    g.onpointerdown = e => { if (e.button) return; e.stopPropagation(); e.preventDefault(); drag(g, e, i); };
    return g;
  }
  function drag(g, e, from) {
    const row = g.closest('.row'), box = $('content'), all = [...box.querySelectorAll(':scope>.row')], step = all.length > 1 ? all[1].offsetTop - all[0].offsetTop : row.offsetHeight;
    const y0 = e.clientY, s0 = box.scrollTop; let y = y0, to = from, raf = 0, live = true;
    try { g.setPointerCapture(e.pointerId); } catch {}
    row.classList.add('lifted'); document.documentElement.classList.add('dragging');
    const lay = () => {
      const d = y - y0 + box.scrollTop - s0;
      row.style.transform = `translateY(${d}px)`;
      const n = Math.max(0, Math.min(all.length - 1, from + Math.round(d / step)));
      if (n === to) return;
      to = n;
      all.forEach((el, i) => { if (el !== row) el.style.transform = i > from && i <= to ? `translateY(${-step}px)` : i < from && i >= to ? `translateY(${step}px)` : ''; });
    };
    // vicino ai bordi la lista scorre da sola
    const roll = () => {
      if (!live) return;
      const b = box.getBoundingClientRect(), low = PHONE ? $('player').getBoundingClientRect().top : b.bottom, v = y < b.top + 70 ? (y - b.top - 70) / 6 : y > low - 70 ? (y - low + 70) / 6 : 0;
      if (v) { box.scrollTop += Math.max(-16, Math.min(16, v)); lay(); }
      raf = requestAnimationFrame(roll);
    };
    raf = requestAnimationFrame(roll);
    g.onpointermove = m => { y = m.clientY; lay(); };
    const end = ok => {
      if (!live) return; live = false; cancelAnimationFrame(raf); g.onpointermove = null;
      document.documentElement.classList.remove('dragging');
      if (ok && to !== from) return move(from, to);
      row.classList.remove('lifted'); all.forEach(el => (el.style.transform = ''));
    };
    g.onpointerup = () => end(true); g.onpointercancel = () => end(false);
  }
  return { check, button, grip, on: () => on };
})();

/* ---------- backup e CSV ---------- */
const Backup = (() => {
  const day = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
  async function out(list, name) {
    try {
      clearTimeout(saveTimer); await invoke('save_settings', { settings }); Heard.flush();
      const p = await invoke('export_file', { list, name });
      if (!p) return; // annullato
      if (native?.saveFile) { if (!native.saveFile(p, name)) throw L('Non riesco a salvare il file.'); toast(L('Salvato in Download: {0}', name)); }
      else toast(L('Salvato: {0}', p));
    } catch (e) { toast(e); }
  }
  const all = () => out(null, `Bibus-${day()}.json`);
  const csv = n => out(n, `${n.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'playlist'}.csv`);
  async function restore(file) {
    try {
      const r = await invoke('backup_restore', { text: await file.text() });
      settings = (await invoke('boot')).settings;
      ui = settings.ui = mergeUi(settings.ui); settings.playlists.Preferiti ??= [];
      applyUi(); applyEq(); tune(); await Promise.all([Share.load(), Heard.load()]); Widgets.touch();
      go('library'); toast(L('Backup ripristinato: {0} playlist, {1} brani.', r.playlists, r.tracks));
    } catch (e) { toast(e); }
  }
  function box() {
    let file = null; const hold = h('div', { className: 'line' });
    const idle = () => hold.replaceChildren(h('button', { className: 'primary', textContent: L('Salva backup'), onclick: all }), filePick(L('Ripristina…'), PHONE ? '*/*' : '.json,application/json', f => { file = f; ask(); Motion.fade(hold); }));
    const ask = () => hold.replaceChildren(h('span', { textContent: L('Playlist e aspetto di adesso verranno sostituiti da «{0}».', file.name) }), h('button', { className: 'primary', textContent: L('Ripristina'), onclick: () => { idle(); restore(file); } }), h('button', { textContent: L('Annulla'), onclick: () => { idle(); Motion.fade(hold); } }));
    idle();
    return [h('p', { className: 'dim', textContent: L('Un file con playlist, preferiti, artisti, album, dischi, temi e ascolti. La musica scaricata non c’è: quella si riscarica.') }), hold];
  }
  return { csv, box };
})();

/* ---------- widget di Android ---------- */
const Widgets = (() => {
  const CARDS = { now: 'In riproduzione', list: 'Playlist più ascoltata', recent: 'Ultimi ascoltati', top: 'Più ascoltati', artists: 'Artisti' };
  const BG = { angel: 'Angel', astratto: 'Astratto', scuro: 'Scuro' };
  let timer;
  const touch = () => { if (!native?.widget) return; clearTimeout(timer); timer = setTimeout(() => { try { native.widget(); } catch {} }, 700); };
  function clean(w) {
    const cards = Array.isArray(w?.cards) ? [...new Set(w.cards.filter(c => Object.hasOwn(CARDS, c)))] : Object.keys(CARDS);
    return { bg: Object.hasOwn(BG, w?.bg) || Disc.good(w?.bg) ? w.bg : 'angel', cards: cards.length ? cards : ['now'] };
  }
  function box() {
    const w = ui.widget, list = h('div', { className: 'wcards' });
    const done = () => { save(); touch(); Motion.shift(list, draw); };
    const small = (t, title, fn, off) => h('button', { textContent: t, title, ariaLabel: title, onclick: fn, disabled: off });
    function draw() {
      const off = Object.keys(CARDS).filter(c => !w.cards.includes(c));
      list.replaceChildren(...w.cards.map((c, i) => h('div', { className: 'wcard', dataset: { k: c } }, h('span', { textContent: L(CARDS[c]) }),
        small('↑', L('Sposta su'), () => { w.cards.splice(i - 1, 0, ...w.cards.splice(i, 1)); done(); }, !i), small('↓', L('Sposta giù'), () => { w.cards.splice(i + 1, 0, ...w.cards.splice(i, 1)); done(); }, i === w.cards.length - 1),
        small('✕', L('Togli'), () => { w.cards.splice(i, 1); done(); }, w.cards.length === 1))), ...off.map(c => h('div', { className: 'wcard off', dataset: { k: c } }, h('span', { textContent: L(CARDS[c]) }), small('+', L('Aggiungi'), () => { w.cards.push(c); done(); }))));
    }
    draw();
    const back = h('select', {}, ...Object.entries(BG).map(([k, n]) => h('option', { value: k, textContent: L(n) })), w.bg.startsWith('img:') && h('option', { value: w.bg, textContent: L('La tua immagine') }));
    back.value = w.bg; back.onchange = () => { w.bg = back.value; done(); };
    return [
      h('p', { className: 'dim', textContent: L('Si aggiungono dalla schermata Home: tieni premuto un punto vuoto, poi Widget, poi Bibus. Le frecce sul widget cambiano scheda.') }),
      h('div', { className: 'line' }, h('label', { textContent: L('Sfondo') }), back, filePick(L('Dalla galleria'), 'image/*', async f => { try { w.bg = await Disc.fromFile(f); done(); renderSettings(); } catch (e) { toast(typeof e === 'string' ? e : L('Questa immagine non si apre.')); } })),
      list];
  }
  return { box, clean, touch, has: () => !!native?.widget };
})();
