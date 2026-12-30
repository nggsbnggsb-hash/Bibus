'use strict';
/* La Libreria a righe: artisti, album, raccolte. I dischi, la custodia e i vinili sono disegnati da tools/dischi. */

/* ---------- finestrella ---------- */
const Modal = (() => {
  let box = null, was = null, onclose = null;
  function close(now) {
    if (!box) return false;
    const b = box, f = onclose; box = onclose = null;
    if (now === true || calm()) b.remove();
    else {
      b.classList.add('closing');
      b.firstChild.animate([{ transform: 'none' }, { transform: 'translateY(14px) scale(.97)' }], { duration: 150, easing: OUT, fill: 'forwards' });
      b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: OUT, fill: 'forwards' }); setTimeout(() => b.remove(), 150);
    }
    reach(); if (was?.isConnected) was.focus({ preventScroll: true }); f?.(); return true; }
  function open(title, ...kids) {
    if (box) { onclose = null; close(true); }
    document.querySelector('.modal.closing')?.remove();
    was = document.activeElement;
    const x = h('button', { className: 'mclose', title: L('Chiudi'), ariaLabel: L('Chiudi'), innerHTML: svg('✕'), onclick: close });
    const card = h('div', { className: 'mcard' }, h('div', { className: 'mhead' }, h('h2', { textContent: title }), x), h('div', { className: 'mbody' }, ...kids));
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', title);
    box = h('div', { className: 'modal', onclick: e => { if (e.target === box) close(); } }, card);
    box.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.body.append(box); x.focus({ preventScroll: true }); reach();
    if (!calm()) { box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140 }); card.animate([{ transform: 'translateY(18px) scale(.97)' }, { transform: 'none' }], { duration: 240, easing: SPRING }); }
    return { set: (...k) => card.lastChild.replaceChildren(...k.filter(Boolean)), after: f => (onclose = f) };
  }
  return { open, close, isOpen: () => !!box };
})();

/* ---------- dischi ---------- */
const Disc = (() => {
  const ALL = { olo: 'Olografico', angelo: 'Angelo', ali: 'Ali', sagoma: 'Figura di luce', cromo: 'Metallo liquido', eclissi: 'Eclissi', farfalla: 'Farfalla', tribale: 'Cromato', rosa: 'Rosa', onde: 'Onde' };
  const NAMES = Object.keys(ALL), FIRST = { fav: 'angelo', recent: 'olo', top: 'eclissi' };
  const pic = (cls, src) => h('img', { className: cls, src, alt: '', decoding: 'sync', draggable: false });
  const src = v => v.startsWith('img:') ? url('disc', { n: v.slice(4) }) : `discs/${v}.webp`;
  // una playlist senza disco scelto ne ha sempre lo stesso, ricavato dal nome
  const auto = n => NAMES[[...n].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7) % NAMES.length];
  const good = v => typeof v === 'string' && (Object.hasOwn(ALL, v) || /^img:[0-9a-f]{24}$/.test(v));
  // slot: fav, recent, top oppure 'list:nome'
  const chosen = slot => good(ui.discs[slot]) ? ui.discs[slot] : FIRST[slot] || auto(slot.slice(5));
  const cased = art => h('div', { className: 'cd' }, pic('cdart', art), pic('cdcase', 'discs/custodia.webp'));
  const of = slot => slot === 'downloads' ? h('div', { className: 'cd plain' }, pic('', 'discs/classico.webp')) : cased(src(chosen(slot)));
  const album = a => ui.albumArt === 'vinyl' ? h('div', { className: 'cd vinyl' }, pic('cdart', hd(a.cover, 226)), pic('cdcase', 'discs/vinile.webp')) : h('div', { className: 'cd front' }, pic('', hd(a.cover, 544)));

  /* un'immagine della galleria: quadrata, al centro, della misura che serve */
  async function fromFile(file) {
    // indirizzo data: perche' la pagina, per sicurezza, non apre altro
    const i = new Image();
    i.src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
    await i.decode();
    const c = h('canvas', { width: 640, height: 640 }), s = Math.min(i.naturalWidth, i.naturalHeight), g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 640, 640);
    g.drawImage(i, (i.naturalWidth - s) / 2, (i.naturalHeight - s) / 2, s, s, 0, 0, 640, 640);
    return 'img:' + await invoke('art_save', { data: c.toDataURL('image/jpeg', .88).split(',')[1] });
  }
  function choose(slot, title) {
    const mine = [...new Set([...Object.values(ui.discs), ui.widget.bg].filter(v => good(v) && v.startsWith('img:')))];
    const set = v => { ui.discs[slot] = v; save(); Modal.close(); view === 'settings' ? Motion.swap(renderSettings) : render(); Widgets.touch(); };
    const one = (v, name) => { const b = h('button', { className: 'dpick' + (chosen(slot) === v ? ' chosen' : ''), onclick: () => set(v) }, cased(src(v)), h('span', { textContent: name })); b.setAttribute('aria-pressed', chosen(slot) === v); return b; };
    Modal.open(L('Disco di {0}', title),
      h('div', { className: 'line' }, filePick(L('Dalla galleria'), 'image/*', async f => { try { set(await fromFile(f)); } catch (e) { toast(typeof e === 'string' ? e : L('Questa immagine non si apre.')); } })),
      h('div', { className: 'dgrid' }, ...mine.map(v => one(v, L('La tua immagine'))), ...NAMES.map(n => one(n, L(ALL[n])))));
  }
  return { of, album, cased, choose, src, good, fromFile, ALL };
})();
function filePick(label, accept, fn) {
  const i = h('input', { type: 'file', accept, hidden: true, onchange: () => { const f = i.files[0]; i.value = ''; if (f) fn(f); } });
  return h('span', {}, i, h('button', { className: 'primary', textContent: label, onclick: () => i.click() }));
}

/* ---------- righe e dischi aperti ---------- */
const Shelf = (() => {
  const profiles = new Map(), opened = new Map(); // dischi di un artista, brani di un album
  const outside = () => !PHONE && library.some(t => !t.id.startsWith(boot.downloads));
  const KINDS = { fav: () => L('Preferiti'), recent: () => L('Ultimi ascoltati'), top: () => L('Più ascoltati'), downloads: () => outside() ? L('Sul computer') : L('Scaricati') };
  const count = n => n === 1 ? L('1 brano') : L('{0} brani', n);
  const tracks = d => d.kind === 'album' ? opened.get(d.id)?.tracks || [] : { fav: favorites, recent: Heard.recent, top: Heard.top, downloads: () => library }[d.kind]();
  const title = d => d.kind === 'album' ? d.title : KINDS[d.kind]();
  const art = d => d.kind === 'album' ? Disc.album(d) : Disc.of(d.kind);
  const heading = t => h('h2', { className: 'shelfname', textContent: t });
  const strip = (cards, more = '') => h('div', { className: 'strip discs ' + more }, ...cards);
  function card(d, sub) {
    const pic = art(d), b = h('button', { className: 'dcard', dataset: { disc: keyOf(d) }, onclick: () => open(d, pic) }, pic, h('span', { className: 'aname', textContent: title(d) }), h('span', { className: 'dim small', textContent: sub }));
    return b;
  }
  const kindName = a => a.kind === 'single' ? L('Singolo') : a.kind === 'ep' ? 'EP' : 'Album';
  const albumCard = (a, sub) => card({ ...a, form: a.kind, kind: 'album' }, sub ?? a.artist);

  const keyOf = d => d.kind === 'list' ? 'list:' + d.name : d.kind === 'album' ? 'album:' + d.id : d.kind;
  function rows() {
    const out = [], people = Follow.strip();
    if (people) out.push(heading(L('Artisti')), people);
    if (ui.albums.length) out.push(heading('Album'), strip(ui.albums.map(a => albumCard(a))));
    out.push(heading(L('Raccolte')), strip(['fav', 'recent', 'top', 'downloads'].map(k => card({ kind: k }, scanned || k !== 'downloads' ? count(tracks({ kind: k }).length) : ''))));
    if (!people && !ui.albums.length) out.push(h('p', { className: 'dim shelfhint', textContent: L('Segui un artista o metti il cuore a un album: compaiono qui.') }));
    return out;
  }
  const favourites = () => ui.albums.length ? [heading('Album'), strip(ui.albums.map(a => albumCard(a)))] : [];

  /* dischi nel profilo di un artista */
  function profile() {
    const id = artistInfo?.id;
    if (!id) return [];
    if (!profiles.has(id)) {
      profiles.set(id, null);
      invoke('albums', { id }).then(l => profiles.set(id, l || []), () => profiles.delete(id)).then(() => view === 'artist' && artistInfo?.id === id && render());
    }
    const l = profiles.get(id);
    if (!l) return [];
    const full = l.filter(a => a.kind === 'album'), small = l.filter(a => a.kind !== 'album');
    return [...(full.length ? [heading('Album'), strip(full.map(a => albumCard(a, a.year || '')))] : []), ...(small.length ? [heading(L('EP e singoli')), strip(small.map(a => albumCard(a, [kindName(a), a.year].filter(Boolean).join(' '))))] : []), h('h2', { className: 'shelfname', textContent: L('Brani') })];
  }

  function open(d, from) {
    const a = from?.getBoundingClientRect();
    leave();
    view = 'disc'; openList = null; disc = d; $('query').value = '';
    $('content').scrollTop = 0;
    render(); arrive(a);
    if (d.kind === 'recent' || d.kind === 'top') Heard.fresh();
    if (d.kind === 'album' && !opened.has(d.id)) fetchAlbum(d);
  }
  async function fetchAlbum(d) {
    try {
      const a = await invoke('album', { id: d.id });
      opened.set(d.id, a);
      if (disc === d) { Object.assign(d, { title: a.title || d.title, artist: a.artist || d.artist, year: a.year || d.year, cover: a.cover || d.cover, failed: '' }); if (view === 'disc') { render(); descend(); } }
    } catch (e) { d.failed = rustText(e); if (disc === d && view === 'disc') render(); }
  }
  /* Il disco si sposta dal suo posto nella riga a quello in testata; la lista arriva da in alto a destra e scende. */
  function arrive(a) {
    const cd = document.querySelector('.dhead .cd');
    if (!cd || calm()) return;
    const b = cd.getBoundingClientRect();
    if (a?.width) cd.animate([{ transformOrigin: '0 0', transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.25,.9,.3,1)' });
    else cd.animate([{ transform: 'translateX(26px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: OUT });
    document.querySelector('.dinfo')?.animate([{ transform: 'translate(22px,-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 280, delay: 60, easing: OUT, fill: 'backwards' });
    descend();
  }
  /* Il contrario di arrive: la lista risale verso destra, il disco resta fermo un istante e poi vola al suo posto. */
  function leaveAnim() {
    const cd = document.querySelector('.dhead .cd'), box = $('content').getBoundingClientRect();
    if (!cd || calm() || cd.getBoundingClientRect().bottom < box.top) return 0;
    const seen = [...$('content').querySelectorAll(':scope>:not(.dhead)')].filter(el => { const r = el.getBoundingClientRect(); return r.bottom > box.top && r.top < innerHeight; }).slice(0, 14);
    const out = (el, to, delay) => el.animate([{ transform: 'none', opacity: 1 }, { transform: to, opacity: 0 }], { duration: 170, delay, easing: 'cubic-bezier(.5,0,.8,.3)', fill: 'forwards' });
    seen.reverse().forEach((el, i) => out(el, 'translate(34px,-30px)', i * 9));
    const info = document.querySelector('.dinfo'); if (info) out(info, 'translate(22px,-14px)', 60);
    return 180 + seen.length * 9;
  }
  const headKey = () => view === 'disc' && disc ? keyOf(disc) : view === 'playlists' && openList ? 'list:' + openList : '';
  // una copia del disco sopra la pagina: dentro la riga che scorre verrebbe tagliata
  function lift() {
    const cd = document.querySelector('.dhead .cd'); if (!cd) return null;
    const r = cd.getBoundingClientRect(), g = cd.cloneNode(true), key = headKey();
    g.classList.add('flying'); g.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    document.body.append(g);
    return { g, r, key };
  }
  function land({ g, r, key }) {
    const box = $('content').getBoundingClientRect(), to = [...document.querySelectorAll('[data-disc]')].filter(e => e.dataset.disc === key).map(e => e.querySelector('.cd')).find(c => { const b = c?.getBoundingClientRect(); return b && b.right > 0 && b.left < innerWidth && b.bottom > box.top && b.top < box.bottom; });
    const done = () => { g.remove(); if (to) to.style.visibility = ''; };
    let a;
    if (to) {
      // la riga sta entrando con la sua animazione: conta il posto finale
      to.closest('#content>*')?.getAnimations().forEach(x => x.finish());
      const b = to.getBoundingClientRect(); to.style.visibility = 'hidden';
      a = g.animate([{ transform: 'none' }, { transform: `translate(${b.left - r.left}px,${b.top - r.top}px) scale(${b.width / r.width})` }], { duration: 300, easing: 'cubic-bezier(.25,.9,.3,1)', fill: 'forwards' });
    } else a = g.animate([{ transform: 'none', opacity: 1 }, { transform: 'scale(.9)', opacity: 0 }], { duration: 180, easing: OUT, fill: 'forwards' });
    a.onfinish = a.oncancel = done; setTimeout(done, 700);
  }
  function descend() {
    if (calm()) return;
    [...$('content').querySelectorAll(':scope>.row')].slice(0, 14).forEach((el, i) => el.animate([{ transform: 'translate(34px,-30px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, delay: 70 + i * 16, easing: 'cubic-bezier(.2,.8,.25,1)', fill: 'backwards' }));
    setTimeout(Glass.refresh, 620);
  }

  /* testata: disco a sinistra, comandi a destra. Vale per raccolte, album e playlist */
  function head(d) {
    const slot = d.kind === 'list' ? 'list:' + d.name : d.kind, name = d.kind === 'list' ? d.name : title(d), l = d.kind === 'list' ? settings.playlists[d.name] || [] : tracks(d);
    const secs = l.reduce((s, t) => s + (t.duration || 0), 0), pic = d.kind === 'list' ? Disc.of(slot) : art(d), own = d.kind !== 'album' && d.kind !== 'downloads';
    if (own) { pic.onclick = () => Disc.choose(slot, name); pic.title = L('Cambia disco'); }
    const go = random => { ui.shuffle = random; $('shuffle').classList.toggle('on', random); save(); playList(l, random ? Math.floor(Math.random() * l.length) : 0); };
    const loved = d.kind === 'album' && ui.albums.some(a => a.id === d.id);
    const info = h('div', { className: 'dinfo' },
      d.kind === 'album' && h('div', {}, ...artistLinks({ artist: d.artist || '', source: 'album', id: '' })),
      h('div', { className: 'dim', textContent: [d.kind === 'album' && [kindName({ kind: d.form }), d.year].filter(Boolean).join(' '), l.length ? count(l.length) : '', secs ? Heard.span(secs) : ''].filter(Boolean).join(', ') }),
      h('div', { className: 'heroDo' },
        l.length > 0 && h('button', { className: 'primary', textContent: L('▶ Riproduci'), onclick: () => go(false) }),
        l.length > 1 && h('button', { className: 'dshuf', title: L('Casuale'), ariaLabel: L('Casuale'), innerHTML: $('shuffle').innerHTML, onclick: () => go(true) }),
        d.kind === 'album' && (() => { const b = h('button', { className: 'dlove' + (loved ? ' liked' : ''), innerHTML: svg(loved ? '♥' : '♡'), title: loved ? L('Togli dagli album preferiti') : L('Metti tra gli album preferiti'), onclick: () => {
          ui.albums = loved ? ui.albums.filter(a => a.id !== d.id) : [{ id: d.id, title: d.title, artist: d.artist, kind: d.form, year: d.year, cover: d.cover }, ...ui.albums];
          save(); if (!loved) toast(L('{0} è nella Libreria', d.title), 2500); render(); Widgets.touch(); if (!loved) pop(document.querySelector('.dlove'));
        } }); b.ariaLabel = b.title; b.setAttribute('aria-pressed', loved); return b; })(),
        own && d.kind !== 'list' && h('button', { textContent: L('Cambia disco'), onclick: () => Disc.choose(slot, name) }),
        d.kind === 'top' && h('button', { textContent: 'Wrapped', onclick: Heard.open })));
    return h('div', { className: 'dhead' }, pic, info);
  }
  const empty = d => d.kind === 'album' ? d.failed ? L('Non riesco ad aprire l’album.') + ' ' + d.failed : opened.has(d.id) ? L('Qui non c’è ancora nulla.') : L('Carico…')
    : d.kind === 'recent' || d.kind === 'top' ? L('Ascolta qualcosa e lo ritrovi qui.') : d.kind === 'downloads' && PHONE ? L('Nessun brano scaricato. Cerca una canzone e tocca la freccia per averla qui.') : L('Qui non c’è ancora nulla.');
  /* sul telefono i comandi di una playlist sono tanti: davanti ne restano due, gli altri qui dentro */
  const more = (name, list) => h('button', { textContent: L('Altro'), onclick: () => {
    const box = h('div', { className: 'mlist' }, h('button', { textContent: L('Cambia disco'), onclick: () => Disc.choose('list:' + name, name) }), ...list);
// "Elimina" vuole due tocchi: la finestrella resta aperta solo dopo il primo
    let asked = false;
    box.addEventListener('click', e => { asked = !!e.target.closest('button')?.dataset.sure; }, true);
    box.addEventListener('click', e => { const b = e.target.closest('button'); if (b && b !== box.firstChild && box.isConnected && !(b.dataset.sure && !asked)) Modal.close(); });
    Modal.open(name, box);
  } });
  return { more, rows, profile, open, head, leaveAnim, lift, land, tracks, title, empty, arrive, favourites };
})();

/* ---------- artisti in cima alle playlist condivise ---------- */
const Faces = (() => {
  const of = n => Array.isArray(ui.shared[n]) ? ui.shared[n] : [];
  const has = (n, a) => of(n).find(x => a.id && x.id ? x.id === a.id : sameName(x.name, a.name));
  function strip(n) {
    const s = h('div', { className: 'strip faces' }, ...(of(n).length ? [...artistStrip(of(n)).children] : []),
      h('button', { className: 'addface', onclick: () => choose(n) }, h('span', { textContent: '+' }), h('span', { textContent: L('Artisti') })));
    if (!of(n).length) s.classList.add('none');
    return s;
  }
  function choose(n) {
    const found = new Map();
    for (const a of [...of(n), ...ui.artists]) if (![...found.values()].some(x => a.id && x.id ? a.id === x.id : sameName(a.name, x.name))) found.set(a.name.toLowerCase(), a);
    for (const t of settings.playlists[n] || []) for (const x of String(t.artist).split(/,\s*/).filter(Boolean)) if (!found.has(x.trim().toLowerCase())) found.set(x.trim().toLowerCase(), { id: '', name: x.trim(), image: '', track: videoOf(t) });
    const put = async (a, b) => {
      const old = has(n, a);
      if (old) ui.shared[n] = of(n).filter(x => x !== old);
      else {
        if (of(n).length >= 40) return toast(L('Al massimo 40 artisti per playlist.'));
        b.disabled = true;
        if (!a.image) try { const p = await invoke('artist', { name: a.name, id: a.id || null, track: a.track || null }); a = { id: p.id, name: p.name || a.name, image: p.image, subscribers: p.subscribers }; } catch {}
        b.disabled = false;
        if (!has(n, a)) ui.shared[n] = [...of(n), { id: a.id || '', name: a.name, image: a.image || '', subscribers: a.subscribers || null }];
      }
      save(); paint(b, a);
    };
    const paint = (b, a) => { const on = !!has(n, a); b.classList.toggle('chosen', on); b.setAttribute('aria-pressed', on); };
    const list = [...found.values()].map(a => {
      const b = h('button', { className: 'facepick', onclick: () => put(a, b) }, a.image ? h('img', { className: 'avatar', src: hd(a.image, 226), alt: '' }) : h('div', { className: 'avatar', textContent: a.name.slice(0, 1) }), h('span', { textContent: a.name }));
      paint(b, a); return b;
    });
    Modal.open(L('Artisti di {0}', n), h('p', { className: 'dim', textContent: L('Li vedete tutti e due dopo il prossimo Aggiorna. Restano solo in questa playlist.') }), list.length ? h('div', { className: 'facegrid' }, ...list) : h('p', { textContent: L('Aggiungi prima qualche brano, oppure segui un artista.') })).after(render);
  }
  return { strip };
})();
