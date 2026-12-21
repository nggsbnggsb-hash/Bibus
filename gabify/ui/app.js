'use strict';
const { invoke } = window.__TAURI__.core;
const $ = id => document.getElementById(id);
const audio = $('audio');

const DEFAULT_UI = {
  theme: 'viola', colors: { bg: '#0f0f14', surface: '#1a1a23', text: '#f2f2f7', accent: '#8b5cf6' },
  radius: 16, font: 'system-ui, sans-serif', size: 14, cover: 44, blur: 40,
  nav: 'left', player: 'bottom', layout: 'list', showAlbum: true, showQuality: true, showArt: true,
  volume: 0.8, glass: true, frost: 3, bend: 75, skin: '', saved: {}, shuffle: false, repeat: 'off', autoRadio: true, eqOn: false, eq: Array(10).fill(0), css: '',
  keys: { play: 'Space', next: 'KeyN', prev: 'KeyP', forward: 'ArrowRight', back: 'ArrowLeft', louder: 'ArrowUp', quieter: 'ArrowDown', search: 'KeyF' },
};
const LOOK = { skin: '', radius: 16, font: 'system-ui, sans-serif', blur: 40, glass: true, frost: 3, bend: 75 };
const THEMES = {
  viola: { label: 'Viola', look: { colors: DEFAULT_UI.colors } },
  aero: { label: 'Frutiger Aero', look: { skin: 'aero', colors: { bg: '#d3f1fd', surface: '#ffffff', text: '#06304f', accent: '#0878c9' }, radius: 18, font: "Hind, 'Segoe UI', sans-serif", frost: 2, bend: 75 } },
  chrome: { label: 'Chrometype', look: { skin: 'chrome', colors: { bg: '#050608', surface: '#1b1e25', text: '#f1f4fa', accent: '#c4d3ee' }, radius: 6, font: 'Saira, sans-serif', frost: 3, bend: 90 } },
  amoled: { label: 'Amoled', look: { colors: { bg: '#000000', surface: '#0c0c0c', text: '#ffffff', accent: '#22c55e' } } },
  chiaro: { label: 'Chiaro', look: { colors: { bg: '#f7f7fa', surface: '#ffffff', text: '#17171c', accent: '#e11d48' } } },
  oceano: { label: 'Oceano', look: { colors: { bg: '#06141f', surface: '#0d2436', text: '#e0f2fe', accent: '#0ea5e9' } } },
  tramonto: { label: 'Tramonto', look: { colors: { bg: '#1c0f13', surface: '#2d171c', text: '#ffedd5', accent: '#f97316' } } },
};
// cosa finisce in un tema salvato: l'aspetto, non volume, tasti o equalizzatore
const LOOK_KEYS = ['skin', 'colors', 'radius', 'font', 'size', 'cover', 'blur', 'nav', 'player', 'layout', 'showAlbum', 'showQuality', 'showArt', 'css', 'glass', 'frost', 'bend'];
const KEY_NAMES = { play: 'Play/Pausa', next: 'Successivo', prev: 'Precedente', forward: 'Avanti 10s', back: 'Indietro 10s', louder: 'Volume +', quieter: 'Volume −', search: 'Cerca' };
const FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const PRESETS = { Piatto: Array(10).fill(0), Bassi: [7, 6, 4, 2, 0, 0, 0, 0, 0, 0], Voce: [-2, -1, 0, 1, 3, 4, 3, 1, 0, -1], Brillante: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6] };

const PHONE = /Android/i.test(navigator.userAgent) || location.hash === '#phone';
document.documentElement.classList.toggle('phone', PHONE);
const native = PHONE ? window.GabifyNative : null;
let boot, settings, ui;
let library = [], results = [], queue = [], index = -1, view = 'library', openList = null;
let artistHits = [];
let prevView = 'library', artistName = '', artistInfo = null, artistTracks = [];
const artistCache = new Map();
let playToken = 0, retried = false, seeking = false, audioCtx, preamp, filters, toastTimer, saveTimer;

function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter(k => k != null && k !== false));
  return el;
}
function toast(msg, ms = 6000) {
  $('toast').textContent = String(msg).slice(0, 900);
  $('toast').style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').style.display = 'none'), ms);
}
const time = s => Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00';
const url = (path, params) => `${boot.base}/${path}?` + new URLSearchParams({ ...params, t: boot.token });
const artUrl = t => t.source === 'local' ? url('cover', { p: t.id }) : t.cover;
const same = (a, b) => a && b && a.id === b.id && a.source === b.source;

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => invoke('save_settings', { settings }).catch(toast), 250);
}

function mergeUi(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return { ...structuredClone(DEFAULT_UI), ...s, colors: { ...DEFAULT_UI.colors, ...s.colors }, keys: { ...DEFAULT_UI.keys, ...s.keys }, saved: { ...s.saved } };
}

function luma(hex) {
  const [r, g, b] = [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function applyTheme(key, look) {
  Object.assign(ui, structuredClone({ ...LOOK, ...look }), { theme: key });
  applyUi(); save(); renderSettings();
}
/* riempimento dei cursori e goccia di vetro che scorre tra le voci del menu */
const fill = el => el.style.setProperty('--v', ((el.value - el.min) / (el.max - el.min)) * 100 + '%');
let dropAt = null;
function moveDrop(animate = true) {
  const b = document.querySelector('#nav button.on'), d = $('drop');
  d.hidden = !b;
  if (!b) { dropAt = null; return; }
  const to = { x: b.offsetLeft, y: b.offsetTop }, from = dropAt;
  d.style.width = b.offsetWidth + 'px'; d.style.height = b.offsetHeight + 'px';
  d.style.transform = `translate(${to.x}px,${to.y}px)`;
  dropAt = to;
  if (!animate || !from || (from.x === to.x && from.y === to.y) || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const horizontal = from.y === to.y, at = (k, a, c) => `translate(${from.x + (to.x - from.x) * k}px,${from.y + (to.y - from.y) * k}px) scale(${horizontal ? a : c},${horizontal ? c : a})`;
  d.animate([{ transform: at(0, 1, 1) }, { transform: at(0.55, 1.45, 0.78), offset: 0.35 }, { transform: at(1.04, 0.9, 1.1), offset: 0.7 }, { transform: at(1, 1, 1) }], { duration: 460, easing: 'cubic-bezier(.3,.7,.3,1)' });
}

function applyUi() {
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(ui.colors)) root.setProperty('--' + k, v);
  root.setProperty('--radius', ui.radius + 'px');
  root.setProperty('--font', ui.font);
  root.setProperty('--size', ui.size + 'px');
  root.setProperty('--cover', ui.cover + 'px');
  root.setProperty('--blur', ui.blur + 'px');
  root.setProperty('--on', luma(ui.colors.accent) > 0.45 ? '#0a0d14' : '#ffffff');
  document.body.dataset.nav = ui.nav;
  document.body.dataset.player = ui.player;
  document.body.classList.toggle('no-album', !ui.showAlbum);
  document.body.classList.toggle('no-quality', !ui.showQuality);
  document.body.classList.toggle('no-art', !ui.showArt);
  $('userCss').textContent = ui.css;
  $('backdrop').style.display = ui.blur > 0 ? '' : 'none';
  $('shuffle').classList.toggle('on', ui.shuffle);
  $('repeat').classList.toggle('on', ui.repeat !== 'off');
  $('repeat').dataset.one = ui.repeat === 'one' ? '1' : '';
  $('volume').value = audio.volume = ui.volume;
  const r = document.documentElement;
  r.classList.toggle('glass', !!ui.glass);
  r.dataset.skin = ui.skin || '';
  Glass.set({ on: !!ui.glass, frost: ui.frost, bend: ui.bend, scene: !!ui.skin });
  fill($('volume'));
  requestAnimationFrame(() => moveDrop(false));
}

/* ---------- equalizzatore: la catena WebAudio nasce solo se attivato ---------- */
function applyEq() {
  if (!audioCtx) {
    if (!ui.eqOn) return; // audio diretto, nessuna elaborazione
    audioCtx = new AudioContext({ latencyHint: 'playback' });
    preamp = audioCtx.createGain();
    filters = FREQS.map((f, i) => new BiquadFilterNode(audioCtx, {
      type: i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking', frequency: f, Q: 1.1 }));
    [audioCtx.createMediaElementSource(audio), preamp, ...filters, audioCtx.destination].reduce((a, b) => (a.connect(b), b));
  }
  const gains = ui.eqOn ? ui.eq : Array(10).fill(0);
  filters.forEach((f, i) => (f.gain.value = gains[i]));
  preamp.gain.value = 10 ** (-Math.max(0, ...gains) / 20); // evita il clipping
  audioCtx.resume();
}

/* ---------- riproduzione ---------- */
/* ---------- download ---------- */
const pending = new Set();
let chain = Promise.resolve();
const downloaded = t => t.source === 'youtube' ? library.find(l => l.id.includes(`[${t.id}]`)) : null;
function download(tracks) {
  const wanted = tracks.filter(t => t.source === 'youtube' && !downloaded(t) && !pending.has(t.id));
  if (!wanted.length) return toast('Niente da scaricare.');
  for (const t of wanted) {
    pending.add(t.id);
    chain = chain.then(async () => {
      toast(`Scarico: ${t.title} (in coda: ${pending.size})`, 60000);
      try {
        library.push(await invoke('download', { track: t }));
        // il backend può aver aggiunto la cartella dei download
        settings.folders = (await invoke('boot')).settings.folders;
        toast(`Scaricato: ${t.title}`);
      } catch (e) { toast(`${t.title}: ${e}`, 15000); }
      pending.delete(t.id);
      render();
    });
  }
  render();
}

async function play(i, resumeAt = 0) {
  if (i < 0 || i >= queue.length) return;
  const token = ++playToken;
  index = i;
  const t = downloaded(queue[i]) || queue[i]; // se già scaricato, usa il file
  audio.pause();
  audio.removeAttribute('src');
  showNow(t, t.source === 'local' ? t.quality : 'Carico…');
  render();
  try {
    let quality = t.quality;
    if (t.source === 'youtube') quality = await invoke('prepare', { id: t.id });
    if (token !== playToken) return;
    $('badge').textContent = quality;
    audio.src = t.source === 'local' ? url('file', { p: t.id }) : url('yt', { id: t.id, n: token });
    if (resumeAt) audio.addEventListener('loadedmetadata', () => (audio.currentTime = resumeAt), { once: true });
    applyEq();
    await audio.play();
  } catch (e) {
    if (token === playToken && e.name !== 'AbortError' && !audio.error) { $('badge').textContent = 'Errore'; toast(e.message || e); }
  }
}
function playList(list, i) {
  queue = list.slice();
  retried = false;
  play(i);
}
let syncTimer;
function syncNative() {
  if (!native) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    const t = queue[index];
    if (!t) return;
    try {
      native.update(JSON.stringify({
        title: t.title, artist: t.artist, album: t.album || '', art: artUrl(t) || '',
        duration: Number.isFinite(audio.duration) ? audio.duration : t.duration || 0,
        position: audio.currentTime || 0, playing: !audio.paused, accent: ui.colors.accent,
      }));
    } catch {}
  }, 150);
}
window.gabifyAction = a => {
  if (a === 'play') { if (audio.paused) toggle(); }
  else if (a === 'pause') { if (!audio.paused) toggle(); }
  else if (a === 'toggle') toggle();
  else if (a === 'next') next();
  else if (a === 'prev') prev();
  else if (a === 'collapse') setFull(false);
  else if (a.startsWith('seek:')) { const v = parseFloat(a.slice(5)); if (Number.isFinite(v)) audio.currentTime = v; }
};
function setFull(on) {
  $('player').classList.toggle('full', on);
  Glass.refresh();
  try { native?.setExpanded(on); } catch {}
}
function updateLike() {
  const t = queue[index];
  const on = !!t && favorites().some(f => same(f, t));
  $('like').innerHTML = svg(on ? '♥' : '♡');
  $('like').classList.toggle('liked', on);
  $('like').disabled = !t;
}
function toggleLike() {
  const t = queue[index];
  if (!t) return;
  const on = favorites().some(f => same(f, t));
  settings.playlists.Preferiti = on ? favorites().filter(f => !same(f, t)) : [...favorites(), t];
  save(); render(); updateLike();
}
function showNow(t, quality) {
  $('nowTitle').textContent = t.title;
  $('nowArtist').replaceChildren(...artistLinks(t.artist));
  updateLike();
  $('badge').textContent = quality;
  const art = artUrl(t);
  if (art) $('art').src = art; else $('art').removeAttribute('src');
  $('backdrop').style.backgroundImage = art ? `url("${art.replaceAll('"', '%22')}")` : '';
  syncNative();
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album, artwork: art ? [{ src: art }] : [] });
  }
}
async function next(auto = false) {
  if (!queue.length) return;
  if (auto && ui.repeat === 'one') return play(index);
  retried = false;
  if (ui.shuffle && queue.length > 1) {
    let i;
    do i = Math.floor(Math.random() * queue.length); while (i === index);
    return play(i);
  }
  if (index + 1 < queue.length) return play(index + 1);
  if (ui.repeat === 'all') return play(0);
  const last = queue[index];
  if (ui.autoRadio && last?.source === 'youtube') {
    const token = playToken;
    try {
      const more = (await invoke('radio', { id: last.id })).filter(t => !queue.some(q => same(q, t)));
      if (token === playToken && more.length) { queue.push(...more); return play(index + 1); }
    } catch (e) { toast(e); }
  }
}
function prev() {
  if (audio.currentTime > 3 || index <= 0) audio.currentTime = 0;
  else { retried = false; play(index - 1); }
}
function toggle() {
  if (index < 0) return playList(visible(), 0);
  if (!audio.src) return play(index);
  if (audio.paused) { audioCtx?.resume(); audio.play().catch(toast); } else audio.pause();
}
function seekBy(s) { if (Number.isFinite(audio.duration)) audio.currentTime = Math.min(audio.duration, Math.max(0, audio.currentTime + s)); }
function setVolume(v) { ui.volume = Math.min(1, Math.max(0, v)); $('volume').value = audio.volume = ui.volume; fill($('volume')); save(); }

audio.addEventListener('ended', () => next(true));
audio.addEventListener('play', () => { $('play').textContent = '⏸'; $('play').dataset.s = 'playing'; syncNative(); });
audio.addEventListener('pause', () => { $('play').textContent = '▶'; $('play').dataset.s = 'paused'; syncNative(); });
for (const ev of ['seeked', 'loadedmetadata']) audio.addEventListener(ev, syncNative);
audio.addEventListener('timeupdate', () => {
  $('cur').textContent = time(audio.currentTime);
  $('dur').textContent = time(audio.duration || queue[index]?.duration);
  $('mini').style.setProperty('--p', (audio.duration ? (audio.currentTime / audio.duration) * 100 : 0) + '%');
  if (!seeking) $('seek').value = audio.duration ? (audio.currentTime / audio.duration) * 1000 : 0;
  fill($('seek'));
});
audio.addEventListener('error', async () => {
  if (!audio.getAttribute('src')) return;
  if (queue[index]?.source === 'youtube' && !downloaded(queue[index]) && !retried) { retried = true; return play(index, audio.currentTime); }
  $('badge').textContent = 'Errore';
  const token = playToken, code = audio.error?.code;
  const detail = queue[index]?.source === 'youtube' ? await invoke('diagnose') : '';
  if (token === playToken) toast(`Impossibile riprodurre questo brano (codice ${code}).\n${detail}`, 30000);
});

/* ---------- artisti ---------- */
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
function artistLinks(text) {
  const names = String(text || '').split(/,\s*/).filter(Boolean);
  if (!names.length) return [document.createTextNode('Sconosciuto')];
  return names.flatMap((n, i) => [
    i ? document.createTextNode(', ') : null,
    h('span', { className: 'alink', textContent: n, onclick: e => { e.stopPropagation(); openArtist(n); } }),
  ]).filter(Boolean);
}
async function openArtist(name) {
  if (view !== 'artist') prevView = view;
  if ($('player').classList.contains('full')) setFull(false);
  view = 'artist'; openList = null; artistName = name; artistInfo = null;
  artistTracks = library.filter(t => String(t.artist).split(/,\s*/).some(n => sameName(n, name)));
  $('query').value = '';
  document.querySelectorAll('#nav button').forEach(b => b.classList.remove('on'));
  moveDrop();
  $('content').scrollTop = 0;
  render();
  try {
    let info = artistCache.get(name.toLowerCase());
    if (!info) { info = await invoke('artist', { name }); artistCache.set(name.toLowerCase(), info); }
    if (view !== 'artist' || artistName !== name) return;
    artistInfo = info;
    const local = library.filter(t => String(t.artist).split(/,\s*/).some(n => sameName(n, name)));
    artistTracks = [...info.tracks, ...local.filter(l => !info.tracks.some(t => same(t, l)))];
    render();
  } catch (e) {
    if (view === 'artist' && artistName === name) { artistInfo = { error: String(e) }; render(); }
  }
}
function artistStrip() {
  return h('div', { className: 'strip' }, ...artistHits.map(a => {
    const img = a.image ? h('img', { className: 'avatar', src: a.image, alt: '' }) : h('div', { className: 'avatar' });
    img.onerror = () => img.removeAttribute('src');
    return h('div', { className: 'acard', onclick: () => openArtist(a.name) }, img,
      h('div', { className: 'aname', textContent: a.name }),
      h('div', { className: 'dim small', textContent: a.subscribers ? new Intl.NumberFormat('it-IT', { notation: 'compact' }).format(a.subscribers) + ' iscritti' : 'Artista' }));
  }));
}
function hero() {
  const i = artistInfo;
  const img = i?.image ? h('img', { className: 'avatar', src: i.image, alt: '' }) : h('div', { className: 'avatar' });
  img.onerror = () => img.removeAttribute('src');
  const subs = i?.subscribers ? new Intl.NumberFormat('it-IT', { notation: 'compact' }).format(i.subscribers) + ' iscritti' : '';
  const bio = h('p', { className: 'bio dim', textContent: !i ? 'Carico il profilo…' : i.error ? 'Profilo online non disponibile (solo i tuoi brani).' : i.description || '' });
  bio.onclick = () => bio.classList.toggle('open');
  return h('div', { className: 'hero' }, img,
    h('div', { className: 'heroText' }, h('div', { className: 'heroName', textContent: i?.name || artistName }), h('div', { className: 'dim', textContent: subs }), bio,
      artistTracks.length ? h('button', { className: 'primary', textContent: '▶ Riproduci tutto', onclick: () => playList(artistTracks, 0) }) : null));
}

/* ---------- elenchi ---------- */
const favorites = () => settings.playlists.Preferiti;
function baseList() {
  if (view === 'library') return library;
  if (view === 'search') return results;
  if (view === 'favorites') return favorites();
  if (view === 'queue') return queue;
  if (view === 'artist') return artistTracks;
  if (view === 'playlists' && openList) return settings.playlists[openList] || [];
  return [];
}
function visible() {
  const list = baseList();
  const q = view === 'search' ? '' : $('query').value.trim().toLowerCase();
  return q ? list.filter(t => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)) : list;
}
const ICONS = {
  '♡': '<path d="M12 20s-7.500-4.600-7.500-10.300A4.200 4.200 0 0 1 12 7a4.200 4.200 0 0 1 7.500 2.700C19.500 15.400 12 20 12 20z"/>',
  '♥': '<path fill="currentColor" d="M12 20s-7.500-4.600-7.500-10.300A4.200 4.200 0 0 1 12 7a4.200 4.200 0 0 1 7.500 2.700C19.500 15.400 12 20 12 20z"/>',
  '+': '<path d="M12 5v14M5 12h14"/>', '↓': '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>', '✓': '<path d="M5 13l4 4L19 7"/>',
  '…': '<path d="M12 4a8 8 0 1 1-8 8"/>', '✕': '<path d="M6 6l12 12M18 6L6 18"/>', '⇥': '<path d="M4 6h10M4 12h7M4 18h7M15 12l5 3.500-5 3.500z"/>',
};
const svg = g => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[g]}</svg>`;
function icon(label, title, fn) {
  return h('button', { className: label === '♥' ? 'liked' : '', innerHTML: svg(label), title, ariaLabel: title, onclick: e => { e.stopPropagation(); fn(); } });
}
function addToPlaylist(track) {
  const names = Object.keys(settings.playlists).filter(n => n !== 'Preferiti');
  if (!names.length) return toast('Crea prima una playlist nella scheda Playlist.');
  const select = h('select', {}, h('option', { textContent: 'Scegli playlist…', value: '' }), ...names.map(n => h('option', { textContent: n, value: n })));
  select.onchange = () => {
    const list = settings.playlists[select.value];
    if (list && !list.some(t => same(t, track))) { list.push(track); save(); toast(`Aggiunto a ${select.value}`); }
    render();
  };
  $('actions').replaceChildren(select, h('button', { textContent: 'Annulla', onclick: () => render() }));
  select.focus();
}
function row(t, list, i) {
  const liked = favorites().some(f => same(f, t));
  const art = artUrl(t);
  const thumb = art ? h('img', { className: 'thumb', loading: 'lazy', src: art, alt: '' }) : h('div', { className: 'thumb' });
  thumb.onerror = () => thumb.removeAttribute('src');
  const removable = view === 'queue' || (view === 'playlists' && openList);
  return h('div', { className: 'row' + (same(t, queue[index]) ? ' playing' : ''), onclick: () => view === 'queue' ? play(queue.indexOf(t)) : playList(list, i) },
    thumb,
    h('div', { className: 'meta' }, h('div', { className: 'name', textContent: t.title }), h('div', { className: 'dim' }, ...artistLinks(t.artist))),
    h('div', { className: 'album dim', textContent: t.album }),
    h('span', { className: 'q', textContent: t.quality }),
    h('span', { className: 'dim', textContent: time(t.duration) }),
    icon(liked ? '♥' : '♡', 'Preferito', () => {
      settings.playlists.Preferiti = liked ? favorites().filter(f => !same(f, t)) : [...favorites(), t];
      save(); render();
    }),
    icon('+', 'Aggiungi a playlist', () => addToPlaylist(t)),
    t.source === 'youtube' && icon(downloaded(t) ? '✓' : pending.has(t.id) ? '…' : '↓', downloaded(t) ? 'Scaricato' : 'Scarica', () => download([t])),
    removable
      ? icon('✕', 'Rimuovi', () => {
          if (view === 'queue') {
            const k = queue.indexOf(t);
            if (k === index) return toast('È il brano in riproduzione.');
            queue.splice(k, 1);
            if (k < index) index--;
          } else { settings.playlists[openList] = settings.playlists[openList].filter(x => !same(x, t)); save(); }
          render();
        })
      : icon('⇥', 'Riproduci dopo', () => { queue.splice(index + 1, 0, t); toast('Aggiunto alla coda'); }));
}

function render() {
  if (view === 'settings') return; // non ricostruire mentre si modifica
  const titles = { artist: artistName, library: 'Libreria', search: 'Cerca su YouTube Music', favorites: 'Preferiti', playlists: openList || 'Playlist', queue: 'Coda' };
  $('title').textContent = titles[view];
  $('query').hidden = false;
  $('query').placeholder = view === 'search' ? 'Titolo o artista, poi Invio' : 'Filtra…';
  const actions = [];
  const content = $('content');
  const scroll = content.scrollTop;
  if (view === 'artist') actions.push(h('button', { textContent: '← Indietro', onclick: () => go(prevView) }));
  if (view === 'library') actions.push(
    !/Android/.test(navigator.userAgent) && h('button', { textContent: 'Aggiungi cartella', onclick: addFolder }),
    h('button', { textContent: 'Riscansiona', onclick: scan }));
  if (view === 'playlists') {
    if (openList) actions.push(
      h('button', { textContent: '← Tutte', onclick: () => { openList = null; render(); } }),
      h('button', { textContent: 'Elimina playlist', onclick: e => {
        if (e.target.dataset.sure) { delete settings.playlists[openList]; openList = null; save(); render(); }
        else { e.target.dataset.sure = 1; e.target.textContent = 'Confermi?'; }
      } }));
    else {
      const input = h('input', { type: 'text', placeholder: 'Nome nuova playlist' });
      const create = () => {
        const n = input.value.trim();
        if (!n || n in settings.playlists || n === '__proto__') return toast('Nome vuoto o già usato.');
        settings.playlists[n] = []; save(); render();
      };
      input.onkeydown = e => e.key === 'Enter' && create();
      actions.push(input, h('button', { textContent: 'Crea', onclick: create }));
    }
  }
  if (view === 'favorites' || view === 'queue' || (view === 'playlists' && openList)) {
    actions.push(h('button', { textContent: 'Scarica tutti', onclick: () => download(baseList()) }));
  }
  $('actions').replaceChildren(...actions.filter(Boolean));

  if (view === 'playlists' && !openList) {
    content.className = '';
    content.replaceChildren(...Object.entries(settings.playlists).filter(([n]) => n !== 'Preferiti').map(([n, l]) =>
      h('div', { className: 'row', onclick: () => { openList = n; render(); } }, h('div', { className: 'meta', textContent: n }), h('span', { className: 'dim', textContent: `${l.length} brani` }))));
  } else {
    const list = visible();
    content.className = ui.layout === 'grid' ? 'grid' : '';
    content.replaceChildren(...(view === 'artist' ? [hero()] : view === 'search' && artistHits.length ? [artistStrip()] : []), ...list.map((t, i) => row(t, list, i)));
  }
  if (!content.querySelector('.row')) {
    content.className = '';
    content.append(h('div', { className: 'empty', textContent: view === 'library' ? 'Nessun brano. Aggiungi una cartella con la tua musica.' : view === 'search' ? 'Cerca un brano.' : 'Qui non c’è ancora nulla.' }));
  }
  content.scrollTop = scroll;
  Glass.dirty();
  updateLike();
}

async function scan() {
  try { library = await invoke('scan_library'); render(); } catch (e) { toast(e); }
}
async function addFolder() {
  try {
    const dir = await window.__TAURI__.dialog.open({ directory: true });
    if (!dir) return;
    if (!settings.folders.includes(dir)) settings.folders.push(dir);
    await invoke('save_settings', { settings });
    await scan();
  } catch (e) { toast('Scelta cartella non disponibile: scrivi il percorso in Personalizza.\n' + e); }
}

/* ---------- impostazioni ---------- */
function renderSettings() {
  $('title').textContent = 'Personalizza';
  $('query').hidden = true;
  $('actions').replaceChildren();
  const content = $('content');
  content.className = '';
  const line = (label, ...el) => h('div', { className: 'line' }, h('label', { textContent: label }), ...el);
  const box = (title, ...el) => h('fieldset', {}, h('legend', { textContent: title }), ...el);
  const change = () => { applyUi(); applyEq(); save(); };
  const input = (type, value, set, extra = {}) => {
    const el = h('input', { type, ...extra });
    if (type === 'checkbox') el.checked = value; else el.value = value;
    el.oninput = () => { set(type === 'checkbox' ? el.checked : type === 'range' ? +el.value : el.value); change(); };
    return el;
  };
  const select = (value, options, set) => {
    const el = h('select', {}, ...options.map(([v, l]) => h('option', { value: v, textContent: l })));
    el.value = value;
    el.onchange = () => { set(el.value); change(); };
    return el;
  };
  const slider = (label, key, min, max) => {
    const el = input('range', ui[key], v => (ui[key] = v), { min, max });
    el.value = ui[key]; fill(el);
    return line(label, el);
  };
  const card = (key, label, look, saved) => {
    const c = { ...DEFAULT_UI.colors, ...look.colors };
    const demo = h('span', { className: 'demo' }, h('b', { textContent: 'Aa' }), h('i'));
    demo.dataset.skin = look.skin || '';
    for (const k in c) demo.style.setProperty('--' + k, c[k]);
    const apply = h('button', { className: 'tcard' + (ui.theme === key ? ' chosen' : ''), onclick: () => applyTheme(key, look) }, demo, h('span', { textContent: label }));
    apply.setAttribute('aria-pressed', ui.theme === key);
    if (!saved) return apply;
    const del = h('button', { className: 'tdel', title: `Elimina ${label}`, innerHTML: svg('✕') });
    del.onclick = () => {
      if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = 'Elimina?'; return; }
      delete ui.saved[label]; if (ui.theme === key) ui.theme = 'custom';
      save(); renderSettings();
    };
    return h('div', { className: 'tsaved' }, apply, del);
  };
  const themeName = h('input', { type: 'text', placeholder: 'Nome del tema', maxLength: 30 });
  const saveTheme = () => {
    const n = themeName.value.trim();
    if (!n || n === '__proto__') return toast('Scrivi un nome per il tema.');
    const again = Object.hasOwn(ui.saved, n);
    ui.saved[n] = structuredClone(Object.fromEntries(LOOK_KEYS.map(k => [k, ui[k]])));
    ui.theme = 'mio:' + n;
    save(); renderSettings(); toast(again ? `Tema “${n}” aggiornato` : `Tema “${n}” salvato`, 2500);
  };
  themeName.onkeydown = e => e.key === 'Enter' && saveTheme();
  if (ui.theme.startsWith('mio:')) themeName.value = ui.theme.slice(4);
  const check = (label, key) => line(label, input('checkbox', ui[key], v => (ui[key] = v)));

  const folders = h('textarea', { value: settings.folders.join('\n'), placeholder: 'Una cartella per riga' });
  folders.onchange = () => { settings.folders = folders.value.split('\n').map(s => s.trim()).filter(Boolean); invoke('save_settings', { settings }).then(scan).catch(toast); };

  const eq = h('div', { className: 'eq' }, ...FREQS.map((f, i) =>
    h('label', {}, input('range', ui.eq[i], v => (ui.eq[i] = v), { min: -12, max: 12, step: 1 }), f >= 1000 ? f / 1000 + 'k' : String(f))));

  const css = h('textarea', { value: ui.css, placeholder: '#player { border-radius: 30px; margin: 10px; }' });
  css.oninput = () => { ui.css = css.value; change(); };

  const backup = h('textarea', { placeholder: 'Premi Esporta, oppure incolla qui un tema e premi Importa' });

  content.replaceChildren(
    box('Temi',
      h('div', { className: 'themes' }, ...Object.entries(THEMES).map(([k, t]) => card(k, t.label, t.look))),
      !!Object.keys(ui.saved).length && h('h2', { textContent: 'I tuoi temi' }),
      !!Object.keys(ui.saved).length && h('div', { className: 'themes' }, ...Object.entries(ui.saved).map(([n, look]) => card('mio:' + n, n, look, true))),
      h('div', { className: 'line' }, themeName, h('button', { className: 'primary', textContent: 'Salva tema', onclick: saveTheme })),
      h('p', { className: 'dim', textContent: 'Salva colori, font, forme, vetro e CSS come li vedi ora.' })),
    box('Vetro liquido',
      check('Attivo', 'glass'),
      slider('Rifrazione ai bordi', 'bend', 0, 100),
      slider('Opacità del vetro', 'frost', 0, 30)),
    box('Colori',
      ...[['bg', 'Sfondo'], ['surface', 'Pannelli'], ['text', 'Testo'], ['accent', 'Accento']].map(([k, l]) =>
        line(l, input('color', ui.colors[k], v => { ui.colors[k] = v; ui.theme = 'custom'; }))),
      slider('Sfocatura copertina', 'blur', 0, 100)),
    box('Aspetto',
      line('Font', input('text', ui.font, v => (ui.font = v))),
      slider('Dimensione testo', 'size', 11, 22), slider('Arrotondamento', 'radius', 0, 28), slider('Copertine', 'cover', 28, 90),
      line('Vista', select(ui.layout, [['list', 'Lista'], ['grid', 'Griglia']], v => (ui.layout = v))),
      line('Menu', select(ui.nav, [['left', 'Sinistra'], ['right', 'Destra'], ['top', 'In alto']], v => (ui.nav = v))),
      line('Barra player', select(ui.player, [['bottom', 'In basso'], ['top', 'In alto']], v => (ui.player = v))),
      check('Mostra album', 'showAlbum'), check('Mostra qualità', 'showQuality'), check('Mostra copertine', 'showArt')),
    box('Audio',
      line('Qualità YouTube', select(settings.quality, [['max', 'Massima'], ['opus', 'Preferisci Opus'], ['aac', 'Preferisci AAC'], ['low', 'Risparmio dati']], v => (settings.quality = v))),
      line('cookies.txt (Premium)', input('text', settings.cookies, v => (settings.cookies = v.trim()), { placeholder: 'percorso, facoltativo' })),
      check('Radio automatica', 'autoRadio'),
      check('Equalizzatore', 'eqOn'),
      line('Preset', ...Object.entries(PRESETS).map(([n, g]) => h('button', { textContent: n, onclick: () => { ui.eq = [...g]; change(); renderSettings(); } }))),
      eq,
      h('p', { className: 'dim', textContent: 'Con l’equalizzatore spento l’audio non viene elaborato. Dopo averlo spento, riavvia l’app per tornare al percorso diretto.' })),
    box('Scorciatoie', ...Object.entries(KEY_NAMES).map(([k, label]) => {
      const b = h('button', { textContent: ui.keys[k] });
      b.onclick = () => (b.textContent = 'Premi un tasto…');
      b.onkeydown = e => {
        if (b.textContent !== 'Premi un tasto…') return;
        e.preventDefault(); e.stopPropagation();
        if (e.code !== 'Escape') ui.keys[k] = e.code;
        b.textContent = ui.keys[k]; save();
      };
      return line(label, b);
    })),
    box('CSS personalizzato (cambia qualsiasi cosa)', css),
    box('Cartelle musicali', folders),
    box('Esporta / importa aspetto',
      h('div', { className: 'line' },
        h('button', { textContent: 'Esporta', onclick: () => { backup.value = JSON.stringify(ui, null, 2); backup.select(); } }),
        h('button', { textContent: 'Importa', onclick: () => {
          try {
            const data = JSON.parse(backup.value);
            if (!data || typeof data !== 'object' || (data.eq && data.eq.length !== 10)) throw new Error('formato');
            ui = settings.ui = mergeUi({ ...data, saved: { ...ui.saved, ...data.saved } }); change(); renderSettings();
          } catch { toast('JSON non valido.'); }
        } }),
        h('button', { textContent: 'Ripristina predefiniti', onclick: () => { ui = settings.ui = mergeUi({ saved: ui.saved }); change(); renderSettings(); } })),
      backup,
      h('p', { className: 'dim', textContent: 'File di configurazione: ' + boot.config_path })),
  );
}

/* ---------- eventi ---------- */
function go(v) {
  view = v;
  openList = null;
  $('query').value = '';
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  moveDrop();
  $('content').scrollTop = 0;
  v === 'settings' ? renderSettings() : render();
}
document.querySelectorAll('#nav button').forEach(b => (b.onclick = () => go(b.dataset.view)));
document.addEventListener('input', e => e.target.type === 'range' && fill(e.target));
new ResizeObserver(() => moveDrop(false)).observe($('nav'));
document.fonts?.addEventListener('loadingdone', () => { moveDrop(false); Glass.refresh(); });
Glass.add($('nav')); Glass.add($('player'));
$('query').oninput = () => view !== 'search' && render();
$('query').onkeydown = async e => {
  if (e.key !== 'Enter' || view !== 'search' || !e.target.value.trim()) return;
  $('content').replaceChildren(h('div', { className: 'empty', textContent: 'Cerco…' }));
  const q = e.target.value.trim();
  artistHits = [];
  const hitsP = invoke('search_artists', { query: q }).catch(() => []);
  try { results = await invoke('search', { query: q }); } catch (err) { results = []; toast(err); }
  artistHits = await hitsP;
  render();
};
$('play').onclick = toggle;
$('next').onclick = () => next();
$('prev').onclick = prev;
$('shuffle').onclick = () => { ui.shuffle = !ui.shuffle; applyUi(); save(); };
$('repeat').onclick = () => { ui.repeat = { off: 'all', all: 'one', one: 'off' }[ui.repeat] || 'off'; applyUi(); save(); };
$('volume').oninput = e => setVolume(+e.target.value);
$('seek').oninput = () => (seeking = true);
$('seek').onchange = e => { seeking = false; if (audio.duration) audio.currentTime = (e.target.value / 1000) * audio.duration; };
$('collapse').onclick = e => { e.stopPropagation(); setFull(false); };
$('like').onclick = e => { e.stopPropagation(); toggleLike(); };
$('player').addEventListener('click', e => {
  if (PHONE && !$('player').classList.contains('full') && queue[index] && !e.target.closest('.controls,#like,.alink')) setFull(true);
});
$('art').onerror = () => $('art').removeAttribute('src');
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input:not([type=range]),textarea,select')) return;
  const action = Object.keys(ui.keys).find(k => ui.keys[k] === e.code);
  if (!action) return;
  e.preventDefault();
  ({ play: toggle, next: () => next(), prev, forward: () => seekBy(10), back: () => seekBy(-10),
     louder: () => setVolume(ui.volume + 0.05), quieter: () => setVolume(ui.volume - 0.05),
     search: () => { go('search'); $('query').focus(); } })[action]();
});
if ('mediaSession' in navigator) {
  for (const [a, fn] of Object.entries({ play: toggle, pause: toggle, nexttrack: () => next(), previoustrack: prev }))
    navigator.mediaSession.setActionHandler(a, fn);
}

(async () => {
  boot = await invoke('boot');
  settings = boot.settings;
  ui = settings.ui = mergeUi(settings.ui);
  if (!settings.playlists || typeof settings.playlists !== 'object') settings.playlists = {};
  if (!Array.isArray(settings.playlists.Preferiti)) settings.playlists.Preferiti = [];
  applyUi();
  go('library');
  await scan();
})().catch(toast);
