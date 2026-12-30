'use strict';
const { invoke } = window.__TAURI__.core;
const $ = id => document.getElementById(id);
const engine = window.BibusNative?.load ? new NativeAudio(window.BibusNative) : null;
const audio = engine || $('audio');

const DEFAULT_UI = {
  theme: 'viola', colors: { bg: '#0f0f14', surface: '#1a1a23', text: '#f2f2f7', accent: '#8b5cf6' },
  radius: 16, font: 'system-ui, sans-serif', size: 14, cover: 44, blur: 40,
  nav: 'left', player: 'bottom', layout: 'list', showAlbum: true, showQuality: true, showArt: true,
  volume: 0.8, glass: true, frost: 3, bend: 75, skin: '', saved: {}, artists: [], albums: [], albumArt: 'cover', order: [], tiles: {}, shared: {}, discs: {}, widget: null, lang: '', style: 'glass', dyn: true, icon: 'scura', intro: 'wings', buddy: { on: true, name: 'Bibo', vibe: false, look: 'cherub' }, shuffle: false, repeat: 'off', autoRadio: true, autoResume: false, eqOn: false, eq: Array(10).fill(0), css: '',
  keys: { play: 'Space', next: 'KeyN', prev: 'KeyP', forward: 'ArrowRight', back: 'ArrowLeft', louder: 'ArrowUp', quieter: 'ArrowDown', search: 'KeyF', lyrics: 'KeyL' },
};
const LOOK = { skin: '', radius: 16, font: 'system-ui, sans-serif', blur: 40, glass: true, frost: 3, bend: 75 };
const THEMES = {
  viola: { label: 'Viola', look: { colors: DEFAULT_UI.colors } },
  aero: { label: 'Frutiger Aero', look: { skin: 'aero', colors: { bg: '#d3f1fd', surface: '#ffffff', text: '#06304f', accent: '#0878c9' }, radius: 18, font: "Hind, 'Segoe UI', sans-serif", frost: 2, bend: 75 } },
  chrome: { label: 'Chrometype', look: { skin: 'chrome', colors: { bg: '#050608', surface: '#1b1e25', text: '#f1f4fa', accent: '#c4d3ee' }, radius: 6, font: 'Saira, sans-serif', frost: 3, bend: 90 } },
  angel: { label: 'Angel', look: { skin: 'angel', colors: { bg: '#000000', surface: '#0d0d0d', text: '#f4f4f4', accent: '#ffffff' }, radius: 0, font: "Tinos, 'Times New Roman', serif", frost: 2, bend: 60, blur: 0 } },
  amoled: { label: 'Amoled', look: { colors: { bg: '#000000', surface: '#0c0c0c', text: '#ffffff', accent: '#22c55e' } } },
  chiaro: { label: 'Chiaro', look: { colors: { bg: '#f7f7fa', surface: '#ffffff', text: '#17171c', accent: '#e11d48' } } },
  oceano: { label: 'Oceano', look: { colors: { bg: '#06141f', surface: '#0d2436', text: '#e0f2fe', accent: '#0ea5e9' } } },
  tramonto: { label: 'Tramonto', look: { colors: { bg: '#1c0f13', surface: '#2d171c', text: '#ffedd5', accent: '#f97316' } } },
};
// cosa finisce in un tema salvato: l'aspetto, non volume, tasti o equalizzatore
const LOOK_KEYS = ['style', 'dyn', 'skin', 'colors', 'radius', 'font', 'size', 'cover', 'blur', 'nav', 'player', 'layout', 'showAlbum', 'showQuality', 'showArt', 'css', 'glass', 'frost', 'bend'];
const KEY_NAMES = { play: 'Play/Pausa', next: 'Successivo', prev: 'Precedente', forward: 'Avanti 10s', back: 'Indietro 10s', louder: 'Volume +', quieter: 'Volume −', search: 'Cerca', lyrics: 'Testo della canzone' };
const FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const PRESETS = { Piatto: Array(10).fill(0), Bassi: [7, 6, 4, 2, 0, 0, 0, 0, 0, 0], Voce: [-2, -1, 0, 1, 3, 4, 3, 1, 0, -1], Brillante: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6] };

const PHONE = /Android/i.test(navigator.userAgent) || location.hash === '#phone';
document.documentElement.classList.toggle('phone', PHONE);
const native = PHONE ? window.BibusNative : null;
let boot, settings, ui;
let scanned = false, library = [], results = [], queue = [], index = -1, view = 'library', openList = null;
let artistHits = [], artistFrom = null;
let disc = null, artistName = '', artistInfo = null, artistTracks = [];
const artistCache = new Map();
let playToken = 0, retried = false, seeking = false, audioCtx, mediaNode, preamp, filters, toastTimer, saveTimer;

function h(tag, { dataset, ...props } = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  if (dataset) Object.assign(el.dataset, dataset);
  el.append(...kids.filter(k => k != null && k !== false));
  return el;
}
function toast(msg, ms = 6000) {
  $('toast').textContent = rustText(msg).slice(0, 900);
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), ms);
}
const time = s => Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00';
const url = (path, params) => `${boot.base}/${path}?` + new URLSearchParams({ ...params, t: boot.token });
const artUrl = t => t.source === 'local' ? url('cover', { p: t.id }) : t.cover;
// YouTube da' miniature da 120 px: la misura sta nell'indirizzo, quindi chiedo quella che serve
const hd = (u, px) => !u ? u : u.replace(/=w\d+-h\d+[^/]*$/, `=w${px}-h${px}-l90-rj`).replace(/=s\d+[^/]*$/, `=s${px}`).replace(/(i\.ytimg\.com\/vi\/[^/]+\/)[^/?]+\.jpg.*$/, px > 480 ? '$1hq720.jpg' : '$1hqdefault.jpg');
const same = (a, b) => a && b && a.id === b.id && a.source === b.source;

/* preferenze che riguardano il motore nativo */
function tune() {
  engine?.options({ shuffle: ui.shuffle, repeat: ui.repeat, autoRadio: ui.autoRadio, eqOn: ui.eqOn, eq: ui.eq, listen: !!(ui.buddy.on && ui.buddy.vibe), lang });
}
function save() {
  tune();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => invoke('save_settings', { settings }).then(() => engine?.n.likes()).catch(toast), 250);
}

function mergeUi(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return { ...structuredClone(DEFAULT_UI), ...s, colors: { ...DEFAULT_UI.colors, ...s.colors }, keys: { ...DEFAULT_UI.keys, ...s.keys }, saved: { ...s.saved }, artists: Array.isArray(s.artists) ? s.artists.filter(a => a?.name) : [], albums: Array.isArray(s.albums) ? s.albums.filter(a => a?.id && a.title) : [], shared: { ...s.shared }, discs: { ...s.discs }, order: Array.isArray(s.order) ? s.order.filter(n => typeof n === 'string') : [], tiles: { ...s.tiles }, widget: Widgets.clean(s.widget), buddy: { ...DEFAULT_UI.buddy, ...s.buddy } };
}

// cio' che non e' aspetto: importando un tema o tornando ai predefiniti resta com'e'
const mine = () => Object.fromEntries(['icon', 'intro', 'lang', 'buddy', 'nick', 'artists', 'albums', 'shared', 'discs', 'order', 'widget'].map(k => [k, ui[k]]).filter(e => e[1] !== undefined));

function luma(hex) {
  const [r, g, b] = [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/* colori: quelli del tema, oppure la tavolozza Material ricavata dall'accento o dalla copertina */
let seed = null;
const material = () => ui.style === 'material';
function paint() {
  const root = document.documentElement, st = root.style, dark = luma(ui.colors.bg) < 0.3;
  const c = material() ? Material.palette((ui.dyn && seed) || ui.colors.accent, dark, ui.colors.bg === '#000000')
    : { ...ui.colors, on: luma(ui.colors.accent) > 0.45 ? '#0a0d14' : '#ffffff' };
  for (const [k, v] of Object.entries(c)) st.setProperty((k in ui.colors || k === 'on' ? '--' : '--m-') + k, v);
  st.background = c.bg; st.colorScheme = dark ? 'dark' : 'light';
  try { native?.background?.(ui.intro === 'off' ? c.bg : '#000000'); native?.bars?.(luma(c.text) < .5); } catch {}
  const skin = material() ? '' : ui.skin, tall = innerHeight > innerWidth ? 'tall' : 'wide';
  const fonts = { aero: ['hind-latin-400', 'hind-latin-600'], chrome: ['saira-latin-400', 'saira-latin-600', 'unbounded-latin-800'], angel: ['tinos-latin-400', 'tinos-latin-700'] }[skin] || [];
  try { localStorage.bibusBoot = JSON.stringify({ bg: c.bg, intro: ui.intro, preload: [...(skin ? [['image', `skins/${skin}-${tall}.webp`]] : []), ...fonts.map(f => ['font', `fonts/${f}-normal.woff2`])] }); } catch {}
}
async function tint() {
  if (!material() || !ui.dyn) return;
  const t = queue[index], c = await Material.fromCover(t && hd(artUrl(t), 226));
  if (t !== queue[index] || c === seed) return;
  seed = c; paint();
}
function applyTheme(key, look) {
  const swap = () => { Object.assign(ui, structuredClone({ ...LOOK, ...look }), { theme: key }); if (look.skin && !look.style) ui.style = 'glass'; applyUi(); save(); if (view !== 'settings') return; const y = $('content').scrollTop; renderSettings(); $('content').scrollTop = y; };
  if (document.startViewTransition && !calm()) document.startViewTransition(swap); else swap();
}
/* riempimento dei cursori e goccia di vetro che scorre tra le voci del menu */
const fill = el => { const v = ((el.value - el.min) / (el.max - el.min)) * 100 + '%'; el.style.setProperty('--v', v); if (el.id === 'seek') $('wave').style.setProperty('--v', v); };
let dropAt = null;
function moveDrop(animate = true) {
  const b = document.querySelector('#nav [data-view].on'), d = $('drop');
  d.hidden = !b;
  if (!b) { dropAt = null; return; }
  // in Material sul telefono l'indicatore sta solo dietro l'icona
  const pill = material() && PHONE, w = pill ? Math.min(60, b.offsetWidth) : b.offsetWidth, hgt = pill ? 32 : b.offsetHeight;
  const to = { x: b.offsetLeft + (b.offsetWidth - w) / 2, y: b.offsetTop + (pill ? b.firstElementChild.offsetTop + b.firstElementChild.clientHeight / 2 - 16 : 0) }, from = dropAt;
  if (pill) to.y = b.offsetTop + 8;
  d.style.width = w + 'px'; d.style.height = hgt + 'px';
  d.style.transform = `translate(${to.x}px,${to.y}px)`;
  dropAt = to;
  if (!animate || !from || (from.x === to.x && from.y === to.y) || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const horizontal = from.y === to.y, at = (k, a, c) => `translate(${from.x + (to.x - from.x) * k}px,${from.y + (to.y - from.y) * k}px) scale(${horizontal ? a : c},${horizontal ? c : a})`;
  d.animate([{ transform: at(0, 1, 1) }, { transform: at(0.55, 1.45, 0.78), offset: 0.35 }, { transform: at(1.04, 0.9, 1.1), offset: 0.7 }, { transform: at(1, 1, 1) }], { duration: 460, easing: 'cubic-bezier(.3,.7,.3,1)' });
}

const NAV = { library: 'Libreria', search: 'Cerca', favorites: 'Preferiti', playlists: 'Playlist', queue: 'Coda', settings: 'Personalizza' };
function applyLang() {
  if (ui.lang) lang = ui.lang;
  document.documentElement.lang = lang;
  document.querySelectorAll('#nav [data-view] span').forEach(s => (s.textContent = L(NAV[s.parentElement.dataset.view])));
  for (const [id, k] of Object.entries({ shuffle: 'Casuale', prev: 'Precedente', play: 'Play/Pausa', next: 'Successivo', repeat: 'Ripeti', like: 'Preferito', collapse: 'Chiudi', lyricsBtn: 'Testo della canzone', seek: 'Posizione', volume: 'Volume' })) $(id).title = $(id).ariaLabel = L(k);
  if (!queue[index]) $('nowTitle').textContent = L('Niente in riproduzione');
}
function applyUi() {
  applyLang();
  const root = document.documentElement.style;
  paint();
  root.setProperty('--radius', ui.radius + 'px');
  root.setProperty('--font', ui.font);
  root.setProperty('--size', ui.size + 'px');
  root.setProperty('--cover', ui.cover + 'px');
  root.setProperty('--blur', ui.blur + 'px');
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
  const glassy = !!ui.glass && !material();
  r.classList.toggle('material', material());
  r.classList.toggle('glass', glassy);
  r.dataset.skin = material() ? '' : ui.skin || '';
  Glass.set({ on: glassy, frost: ui.frost, bend: ui.bend, scene: !!ui.skin });
  tint();
  fill($('volume'));
  requestAnimationFrame(() => moveDrop(false));
  Buddy.apply();
}

/* ---------- equalizzatore: la catena WebAudio nasce solo se attivato ---------- */
function applyEq() {
  if (engine) return tune();
  if (!audioCtx) {
    if (!ui.eqOn && !(ui.buddy.on && ui.buddy.vibe && !audio.captureStream)) return; // audio diretto, nessuna elaborazione
    audioCtx = new AudioContext({ latencyHint: 'playback' });
    preamp = audioCtx.createGain();
    filters = FREQS.map((f, i) => new BiquadFilterNode(audioCtx, {
      type: i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking', frequency: f, Q: 1.1 }));
    [mediaNode = audioCtx.createMediaElementSource(audio), preamp, ...filters, audioCtx.destination].reduce((a, b) => (a.connect(b), b));
  }
  const gains = ui.eqOn ? ui.eq : Array(10).fill(0);
  filters.forEach((f, i) => { f.gain.cancelScheduledValues(0); f.gain.value = gains[i]; });
  // bande vicine si sommano: si abbassa di quanto sale davvero la curva, cosi' non distorce
  const hz = Float32Array.from({ length: 160 }, (_, i) => 20 * 10 ** (i / 54)), sum = new Float32Array(160), mag = new Float32Array(160), ph = new Float32Array(160);
  for (const f of filters) { f.getFrequencyResponse(hz, mag, ph); mag.forEach((m, i) => { if (m > 0) sum[i] += 20 * Math.log10(m); }); }
  preamp.gain.value = 10 ** (-Math.max(0, ...sum) / 20);
  audioCtx.resume();
}

/* ---------- riproduzione ---------- */
/* ---------- download ---------- */
const pending = new Set();
let chain = Promise.resolve();
const downloaded = t => t.source === 'youtube' ? library.find(l => l.id.includes(`[${t.id}]`)) : null;
function download(tracks) {
  const wanted = tracks.filter(t => t.source === 'youtube' && !downloaded(t) && !pending.has(t.id));
  if (!wanted.length) return toast(L('Niente da scaricare.'));
  for (const t of wanted) {
    pending.add(t.id);
    chain = chain.then(async () => {
      toast(L('Scarico: {0} (in coda: {1})', t.title, pending.size), 60000);
      try {
        library.push(await invoke('download', { track: t }));
        // il backend può aver aggiunto la cartella dei download
        settings.folders = (await invoke('boot')).settings.folders;
        toast(L('Scaricato: {0}', t.title));
      } catch (e) { toast(`${t.title}: ${rustText(e)}`, 15000); }
      pending.delete(t.id);
      render();
    });
  }
  render();
}

/* Ripresa: su PC la coda e il punto restano qui, su Android li tiene il motore (Engine.kt). */
let parked = null, keptKey = ''; // parked: secondi da cui ripartire, finche' non si preme play
const here = () => parked ?? audio.currentTime;
function goTo(s) { if (parked === null) audio.currentTime = s; else { parked = s; progress(); } }
function keep() {
  const t = queue[index];
  if (engine || !t) return;
  try {
    const k = queue.map(q => q.id).join('|');
    if (k !== keptKey) { localStorage.bibusCoda = JSON.stringify(queue); keptKey = k; }
    localStorage.bibusPunto = JSON.stringify({ i: index, id: t.id, at: parked ?? (audio.src ? audio.currentTime || 0 : 0) });
  } catch {}
}
function restore() {
  try {
    const q = JSON.parse(localStorage.bibusCoda || '[]'), p = JSON.parse(localStorage.bibusPunto || '{}'), t = q[p.i];
    if (!t || t.id !== p.id) return;
    queue = q; index = p.i;
    // finito o quasi: si riparte dall'inizio
    parked = t.duration && p.at > t.duration - 4 ? 0 : Math.max(0, +p.at || 0);
    showNow(t, t.quality); progress();
  } catch {}
}
// senza file caricato la durata e' quella dell'elenco
const len = () => audio.duration || queue[index]?.duration || 0;
async function play(i, resumeAt = 0) {
  if (i < 0 || i >= queue.length) return;
  if (engine) {
    index = i; tune();
    const real = downloaded(queue[i]) || queue[i];
    showNow(real, real.source === 'local' ? real.quality : L('Carico…')); render();
    return engine.start(queue, i, resumeAt);
  }
  const token = ++playToken;
  parked = null;
  index = i;
  const t = downloaded(queue[i]) || queue[i]; // se già scaricato, usa il file
  audio.pause();
  audio.removeAttribute('src');
  showNow(t, t.source === 'local' ? t.quality : L('Carico…'));
  render();
  try {
    let quality = t.quality;
    if (t.source === 'youtube') quality = await invoke('prepare', { id: t.id, again: retried });
    if (token !== playToken) return;
    $('badge').textContent = quality;
    audio.src = t.source === 'local' ? url('file', { p: t.id }) : url('yt', { id: t.id, n: token });
    if (resumeAt) audio.addEventListener('loadedmetadata', () => token === playToken && (audio.currentTime = resumeAt), { once: true });
    applyEq();
    await audio.play();
  } catch (e) {
    if (token === playToken && e.name !== 'AbortError' && !audio.error) { $('badge').textContent = L('Errore'); toast(e.message || e); }
  }
}
function playList(list, i) {
  queue = list.slice();
  retried = false;
  play(i);
}
let syncTimer;
function syncNative() {
  if (!native?.update) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    const t = queue[index];
    if (!t) return;
    try {
      native.update(JSON.stringify({
        title: t.title, artist: t.artist, album: t.album || '', art: hd(artUrl(t), 544) || '',
        duration: Number.isFinite(audio.duration) ? audio.duration : t.duration || 0,
        position: audio.currentTime || 0, playing: !audio.paused, lang, accent: ui.colors.accent,
      }));
    } catch {}
  }, 150);
}
window.bibusAction = a => {
  if (a === 'play') { if (audio.paused) toggle(); }
  else if (a === 'pause') { if (!audio.paused) toggle(); }
  else if (a === 'toggle') toggle();
  else if (a === 'next') next();
  else if (a === 'prev') prev();
  else if (a === 'collapse') { if (Sync.scanning()) Sync.closeScan(); else if (Modal.close()) return; else if (Buddy.isOpen()) Buddy.close(); else if (Lyrics.isOpen()) Lyrics.close(); else if (fullOn) setFull(false); else back(); }
  else if (a.startsWith('seek:')) { const v = parseFloat(a.slice(5)); if (Number.isFinite(v)) audio.currentTime = v; }
};
/* Il mini player diventa il player grande: la lastra si allarga dalla sua posizione, copertina e titolo volano al loro posto. */
const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
const SPRING = 'cubic-bezier(.22,1.12,.36,1)', OUT = 'cubic-bezier(.4,0,.2,1)';
let sheet = [], moving = 0;
const box = el => el.getBoundingClientRect();
function places() {
  const r = document.createRange(); r.selectNodeContents($('nowTitle'));
  return { p: box($('player')), art: box($('art')), text: box(document.querySelector('.now>div')), title: r.getBoundingClientRect(), r: parseFloat(getComputedStyle($('player')).borderTopLeftRadius) || 0, ar: parseFloat(getComputedStyle($('art')).borderTopLeftRadius) || 0 };
}
const pill = m => `inset(${m.p.top}px ${innerWidth - m.p.right}px ${innerHeight - m.p.bottom}px ${m.p.left}px round ${m.r}px)`, WHOLE = 'inset(0px 0px 0px 0px round 0px)';
const mid = (a, b, t) => `translate(${a.left + a.width / 2 - b.left - b.width / 2}px,${a.top + a.height / 2 - b.top - b.height / 2}px) scale(${t})`;
const extras = () => [$('collapse'), $('lyricsBtn'), $('lyrics'), $('like'), document.querySelector('.seek'), document.querySelector('.controls')];
function setFull(on) {
  const p = $('player'), text = document.querySelector('.now>div'), cover = $('sheet');
  if (on === fullOn) return;
  fullOn = on;
  reach();
  const id = ++moving;
  sheet.forEach(a => a.cancel()); sheet = []; cover.hidden = true; cover.replaceChildren(); p.classList.remove('landing');
  const run = (el, frames, o) => { const a = el.animate(frames, { fill: 'both', ...o }); sheet.push(a); return a; };
  const done = () => { if (id !== moving) return; const old = sheet; sheet = []; cover.hidden = true; cover.replaceChildren(); p.classList.remove('landing'); old.forEach(a => a.cancel()); Glass.refresh(); };
  if (calm()) { p.classList.toggle('full', on); if (!on) Lyrics.drop(); return Glass.refresh(); }
  if (on) {
    p.classList.remove('full'); const m = places();
    p.classList.add('full'); const f = places();
    run(p, [{ clipPath: pill(m) }, { clipPath: WHOLE }], { duration: 460, easing: 'cubic-bezier(.2,.85,.25,1)' });
    if ($('art').hasAttribute('src')) run($('art'), [{ transformOrigin: '0 0', transform: `translate(${m.art.left - f.art.left}px,${m.art.top - f.art.top}px) scale(${m.art.width / f.art.width})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 460, easing: SPRING });
    text.style.transformOrigin = `${f.title.left + f.title.width / 2 - f.text.left}px ${f.title.top + f.title.height / 2 - f.text.top}px`;
    run(text, [{ transform: mid(m.title, f.title, Math.min(1, m.title.height / f.title.height)), opacity: .6 }, { transform: 'none', opacity: 1 }], { duration: 460, easing: SPRING });
    extras().forEach((el, i) => run(el, [{ opacity: 0, transform: 'translateY(26px) scale(.94)' }, { opacity: 1, transform: 'none' }], { delay: 90 + i * 35, duration: 380, easing: SPRING }));
    Promise.all(sheet.map(a => a.finished)).then(done, () => {});
    return;
  }
  /* Chiusura in due tempi: svaniscono i comandi grandi, poi il mini player e' gia' al suo posto e ci atterrano copertina e titolo,
     mentre la lastra si ritira dietro. Cosi' alla fine non c'e' nessuno scambio visibile. */
  const f = places(), look = getComputedStyle(p);
  cover.style.backgroundColor = look.backgroundColor; cover.style.backgroundImage = look.backgroundImage;
  cover.style.backdropFilter = cover.style.webkitBackdropFilter = look.backdropFilter || look.webkitBackdropFilter || '';
  Promise.all(extras().map(el => run(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 80, easing: 'linear' }).finished)).then(() => {
    if (id !== moving) return;
    p.classList.remove('full'); Lyrics.drop(); p.classList.add('landing'); cover.hidden = false;
    sheet.forEach(a => a.cancel()); sheet = [];
    const m = places(), T = 380, E = 'cubic-bezier(.3,.9,.25,1)', k = f.art.width / (m.art.width || 1);
    run(cover, [{ clipPath: WHOLE.replace(/0px\)$/, '40px)') }, { clipPath: pill(m) }], { duration: T, easing: E });
    const flat = document.documentElement.classList.contains('material'), round = Math.min(m.ar, m.art.width / 2);
    if (flat) {
      // Material: la lastra stessa diventa la barra piccola. Quella vera, con l'anello, si accende solo quando i due bordi coincidono
      const tint = cover.appendChild(document.createElement('i')); tint.style.cssText = `position:absolute;inset:0;background:${getComputedStyle(p).backgroundColor}`;
      run(tint, [{ opacity: 0 }, { opacity: 1, offset: .55 }, { opacity: 1 }], { duration: T, easing: 'linear' });
      const own = getComputedStyle(p).boxShadow, clear = { backgroundColor: 'transparent', boxShadow: '0 3px 10px transparent' };
      run(p, [clear, { ...clear, offset: .8 }, { backgroundColor: 'transparent', boxShadow: own }], { duration: T, easing: 'linear' });
      run(document.querySelector('.now'), [{ opacity: 0 }, { opacity: 0, offset: .7 }, { opacity: 1 }], { duration: T, easing: 'linear', pseudoElement: '::before' });
    } else run(cover, [{ opacity: 1 }, { opacity: 1, offset: .3 }, { opacity: 0 }], { duration: T, easing: 'linear' });
    if ($('art').hasAttribute('src')) run($('art'), [{ transformOrigin: '0 0', transform: `translate(${f.art.left - m.art.left}px,${f.art.top - m.art.top}px) scale(${k})`, borderRadius: f.ar / k + 'px' }, { transformOrigin: '0 0', transform: 'none', borderRadius: round + 'px' }], { duration: T, easing: E });
    text.style.transformOrigin = `${m.title.left + m.title.width / 2 - m.text.left}px ${m.title.top + m.title.height / 2 - m.text.top}px`;
    run(text, [{ transform: mid(f.title, m.title, Math.min(1.6, f.title.height / m.title.height)) }, { transform: 'none' }], { duration: T, easing: E });
    // il bordo di vetro si accende solo quando la lastra e' quasi arrivata
    for (const pseudoElement of ['::before', '::after']) run(p, [{ opacity: 0 }, { opacity: 0, offset: .4 }, { opacity: 1 }], { duration: T, pseudoElement });
    for (const el of [document.querySelector('.controls'), $('mini')]) run(el, [{ opacity: 0 }, { opacity: 0, offset: .35 }, { opacity: 1 }], { duration: T, easing: 'linear' });
    Promise.all(sheet.map(a => a.finished)).then(done, () => {});
  }, () => {});
}
let fullOn = false;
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
  if (!on) pop($('like'));
}
function pop(el) { if (!calm()) el.animate([{ scale: 1 }, { scale: 1.35, offset: .35 }, { scale: .9, offset: .65 }, { scale: 1 }], { duration: 380, easing: 'ease-out' }); }
// subito la miniatura, poi la versione grande appena e' pronta
let artJob = 0;
async function setArt(art) {
  const job = ++artJob, el = $('art');
  if (!art) return el.removeAttribute('src');
  if (el.dataset.of !== art) { el.src = hd(art, 226); el.dataset.of = art; }
  const big = hd(art, 1080);
  if (big === el.src) return;
  const i = new Image(); i.src = big;
  try { await i.decode(); if (job === artJob && i.naturalWidth > 200) el.src = big; } catch {}
}
function showNow(t, quality) {
  const changed = $('nowTitle').textContent !== t.title;
  $('nowTitle').textContent = t.title;
  $('nowArtist').replaceChildren(...artistLinks(t));
  updateLike();
  $('badge').textContent = quality;
  const art = artUrl(t);
  setArt(art);
  tint();
  $('backdrop').style.backgroundImage = art ? `url("${art.replaceAll('"', '%22')}")` : '';
  if (changed && !calm()) {
    $('art').animate([{ opacity: 0, scale: .9 }, { opacity: 1, scale: 1 }], { duration: 340, easing: SPRING });
    for (const id of ['nowTitle', 'nowArtist']) $(id).animate([{ opacity: 0, translate: '14px 0' }, { opacity: 1, translate: '0 0' }], { duration: 300, easing: OUT });
  }
  syncNative();
  Buddy.track();
  Lyrics.track();
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album, artwork: art ? [{ src: hd(art, 544) }] : [] });
  }
}
async function next(auto = false) {
  if (!queue.length) return;
  if (engine) return engine.n.next();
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
  if (engine) return engine.n.prev();
  if (here() > 3 || index <= 0) goTo(0);
  else { retried = false; play(index - 1); }
}
function toggle() {
  if (index < 0) return playList(visible(), 0);
  if (!audio.src) return play(index, parked ?? 0);
  if (audio.paused) { audioCtx?.resume(); audio.play().catch(toast); } else audio.pause();
}
function seekBy(s) { if (len()) goTo(Math.min(len(), Math.max(0, here() + s))); }
function setVolume(v) { ui.volume = Math.min(1, Math.max(0, v)); $('volume').value = audio.volume = ui.volume; fill($('volume')); save(); }

/* novita' dal motore: cambio brano, coda allungata dalla radio, comandi da notifica o auto */
window.bibusEvent = async (type, s) => {
  if (!engine) return;
  if (type === 'likes') { // il cuore premuto fuori dalla pagina: rileggo le playlist dal nucleo
    try { settings.playlists = (await invoke('boot')).settings.playlists; settings.playlists.Preferiti ??= []; render(); } catch {}
    return;
  }
  if (type === 'lan') return Sync.lan(s);
  if (type === 'open') return called();
  if (type === 'watch') { if (view === 'settings' && !$('syncbox')?.contains(document.activeElement)) { const y = $('content').scrollTop; renderSettings(); $('content').scrollTop = y; } return; }
  if (type === 'mode') { if (s && ui.shuffle !== s.shuffle) { ui.shuffle = s.shuffle; applyUi(); save(); } return; } // cambiato dall'orologio
  if (type !== 'state' || !s || !('count' in s)) return;
  if (s.rev !== engine.s.rev || (s.count && !queue.length)) { queue = engine.pull(); if (view === 'queue') render(); }
  // appena scelto un brano arrivano ancora notizie di quello vecchio: non torno indietro
  if (s.count && s.index !== index && Date.now() < engine.hold) return;
  const t = queue[s.index] && (downloaded(queue[s.index]) || queue[s.index]);
  if (s.count && t && (s.index !== index || s.id !== engine.s.id)) { index = s.index; showNow(t, t.source === 'local' ? t.quality : s.label || (s.playing ? L('Carico…') : t.quality)); render(); }
  if (t && t.source !== 'local' && s.label) $('badge').textContent = s.label;
  engine.take(s);
  if (s.error && s.error.n !== engine.lastError) {
    engine.lastError = s.error.n; $('badge').textContent = L('Errore');
    toast(`${L('Impossibile riprodurre questo brano (codice {0}).', s.error.code)}\n${rustText(s.error.detail)}`, 30000);
  }
};
document.addEventListener('visibilitychange', () => { if (engine && !document.hidden) try { window.bibusEvent('state', JSON.parse(engine.n.state())); } catch {} });
audio.addEventListener('ended', () => next(true));
audio.addEventListener('play', () => { $('play').textContent = '⏸'; $('play').dataset.s = 'playing'; document.body.classList.add('sounding'); syncNative(); Buddy.track(); });
audio.addEventListener('pause', () => { $('play').textContent = '▶'; $('play').dataset.s = 'paused'; document.body.classList.remove('sounding'); syncNative(); Buddy.track(); });
for (const ev of ['seeked', 'loadedmetadata']) audio.addEventListener(ev, syncNative);
// dopo qualche secondo d'ascolto preparo il brano successivo: al cambio parte subito
let ahead = '';
function prefetch() {
  const n = queue[index + 1];
  if (engine || audio.currentTime < 6 || ui.shuffle || ui.repeat === 'one' || !n || n.source !== 'youtube' || ahead === n.id || downloaded(n)) return;
  ahead = n.id;
  invoke('prepare', { id: n.id }).catch(() => {});
}
function progress() {
  $('cur').textContent = time(here());
  $('dur').textContent = time(len());
  $('player').style.setProperty('--p', (len() ? (here() / len()) * 100 : 0) + '%');
  if (!seeking) $('seek').value = len() ? (here() / len()) * 1000 : 0;
  fill($('seek'));
}
audio.addEventListener('timeupdate', () => { prefetch(); progress(); });
audio.addEventListener('error', async () => {
  if (!audio.getAttribute('src')) return;
  if (queue[index]?.source === 'youtube' && !downloaded(queue[index]) && !retried) { retried = true; return play(index, audio.currentTime); }
  $('badge').textContent = L('Errore');
  const token = playToken, code = audio.error?.code;
  const detail = queue[index]?.source === 'youtube' ? await invoke('diagnose') : '';
  if (token === playToken) toast(`${L('Impossibile riprodurre questo brano (codice {0}).', code)}\n${rustText(detail)}`, 30000);
});

/* ---------- artisti ---------- */
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
// Codice YouTube di un brano, anche se scaricato (sta nel nome del file)
const videoOf = t => t.source === 'youtube' ? t.id : (/\[([\w-]{11})\]\.\w+$/.exec(t.id) || [])[1] || null;
function artistLinks(t) {
  const text = t.artist;
  const names = String(text || '').split(/,\s*/).filter(Boolean);
  if (!names.length) return [document.createTextNode(L('Sconosciuto'))];
  return names.flatMap((n, i) => [
    i ? document.createTextNode(', ') : null,
    h('span', { className: 'alink', textContent: n, onclick: e => { e.stopPropagation(); openArtist(n, { track: videoOf(t) }); } }),
  ]).filter(Boolean);
}
// prima i brani del profilo, poi tutti gli altri suoi, poi i file che abbiamo gia'
function songsOf(info, name) {
  const ids = new Set(), out = [];
  for (const t of [...info.tracks, ...(info.all || [])]) if (!ids.has(t.id)) { ids.add(t.id); out.push(t); }
  const local = library.filter(t => String(t.artist).split(/,\s*/).some(n => sameName(n, name)) && !ids.has(videoOf(t)));
  return [...out, ...local];
}
async function openArtist(name, from = {}) {
  leave();
  if ($('player').classList.contains('full')) setFull(false);
  if (!PHONE) Lyrics.close();
  view = 'artist'; openList = null; artistName = name; artistFrom = from; artistInfo = null;
  artistTracks = library.filter(t => String(t.artist).split(/,\s*/).some(n => sameName(n, name)));
  $('query').value = '';
  document.querySelectorAll('#nav [data-view]').forEach(b => b.classList.remove('on'));
  moveDrop();
  $('content').scrollTop = 0;
  render();
  enter(1);
  try {
    const key = [name.toLowerCase(), from.id, from.track].join('|');
    let info = artistCache.get(key);
    if (!info) { info = await invoke('artist', { name, id: from.id || null, track: from.track || null }); artistCache.set(key, info); }
    if (view !== 'artist' || artistFrom !== from) return;
    artistInfo = info;
    artistTracks = songsOf(info, name);
    render();
    if (info.all) return;
    // il profilo mostra solo i brani piu' noti, o gli ultimi video: gli altri arrivano subito dopo
    info.all = [];
    const rest = info.id ? await invoke('artist_all', { id: info.id, name: info.name || name, lists: info.lists || [] }).catch(() => null) : [];
    if (rest) info.all = rest; else delete info.all; // la prossima volta ci riprova
    info.done = true;
    if (view === 'artist' && artistInfo === info) { artistTracks = songsOf(info, name); render(); }
    // YouTube nel profilo non manda le durate: si chiedono a gruppi, prima quelle in alto
    const ask = songsOf(info, name).filter(t => t.source === 'youtube' && !t.duration).slice(0, 240);
    for (let i = 0; i < ask.length; i += 60) await askLengths(ask.slice(i, i + 60), i ? [] : info.lists);
  } catch (e) {
    if (view === 'artist' && artistFrom === from) { artistInfo = { error: String(e) }; render(); }
  }
}
const subsText = n => L('{0} iscritti', new Intl.NumberFormat(lang, { notation: 'compact' }).format(n));
function artistStrip(list) {
  return h('div', { className: 'strip' }, ...list.map(a => {
    const img = a.image ? h('img', { className: 'avatar', src: hd(a.image, 300), alt: '' }) : h('div', { className: 'avatar', textContent: a.name.slice(0, 1) });
    img.onerror = () => img.removeAttribute('src');
    return h('div', { className: 'acard', onclick: () => openArtist(a.name, { id: a.id }) }, img,
      h('div', { className: 'aname', textContent: a.name }),
      h('div', { className: 'dim small', textContent: a.subscribers ? subsText(a.subscribers) : L('Artista') }));
  }));
}
function hero() {
  const i = artistInfo;
  const img = i?.image ? h('img', { className: 'avatar', src: hd(i.image, 800), alt: '' }) : h('div', { className: 'avatar' });
  img.onerror = () => img.removeAttribute('src');
  const subs = i?.subscribers ? subsText(i.subscribers) : '';
  const bio = h('p', { className: 'bio dim', textContent: !i ? L('Carico il profilo…') : i.error ? L('Profilo online non disponibile (solo i tuoi brani).') : i.description || '' });
  bio.onclick = () => bio.classList.toggle('open');
  return h('div', { className: 'hero' }, img,
    h('div', { className: 'heroText' }, h('div', { className: 'heroName', textContent: i?.name || artistName }), h('div', { className: 'dim', textContent: subs }), Heard.summary(Heard.artist(i?.name || artistName)) && h('div', { className: 'dim', textContent: L('Per te: {0}', Heard.summary(Heard.artist(i?.name || artistName))) }), bio,
      h('div', { className: 'heroDo' }, artistTracks.length ? h('button', { className: 'primary', textContent: L('▶ Riproduci tutto'), onclick: () => playList(artistTracks, 0) }) : null, Follow.button())));
}

/* ---------- elenchi ---------- */
const favorites = () => settings.playlists.Preferiti;
function baseList() {
  if (view === 'library') return library;
  if (view === 'search') return results;
  if (view === 'favorites') return favorites();
  if (view === 'queue') return queue;
  if (view === 'artist') return artistTracks;
  if (view === 'disc') return Shelf.tracks(disc);
  if (view === 'playlists' && openList) return settings.playlists[openList] || [];
  return [];
}
// elenchi in cui il pulsante sceglie tra righe e griglia; gli altri seguono Personalizza
const tileKey = () => view === 'artist' ? 'artist' : view === 'disc' || view === 'favorites' || (view === 'playlists' && openList) ? 'list' : '';
const tiled = () => (tileKey() && ui.tiles[tileKey()]) ?? (ui.layout === 'grid');
function tileButton() {
  if (!tileKey() || baseList().length < 2) return null;
  const on = tiled(), t = on ? L('Mostra in elenco') : L('Mostra in griglia');
  const b = h('button', { className: 'tilebtn', title: t, ariaLabel: t, innerHTML: `<svg viewBox="0 0 24 24" aria-hidden="true">${on ? '<path d="M4 6h16M4 12h16M4 18h16"/>' : '<path d="M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z"/>'}</svg>`, onclick: () => {
    ui.tiles[tileKey()] = !on; save(); render();
    if (!calm()) [...$('content').querySelectorAll(':scope>.row')].slice(0, 12).forEach((el, i) => el.animate([{ transform: 'scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 200, delay: i * 14, easing: OUT, fill: 'backwards' }));
  } });
  b.dataset.front = 1;
  return b;
}
// le playlist nell'ordine scelto trascinando; quelle nuove, o arrivate dal Sync, in fondo
const listNames = () => { const all = Object.keys(settings.playlists).filter(n => n !== 'Preferiti'), first = ui.order.filter(n => all.includes(n)); return [...new Set([...first, ...all])]; };
function visible() {
  const list = baseList();
  const q = view === 'search' || view === 'wrapped' ? '' : $('query').value.trim().toLowerCase();
  return q ? list.filter(t => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)) : list;
}
const ICONS = {
  '♡': '<path d="M12 20s-7.500-4.600-7.500-10.300A4.200 4.200 0 0 1 12 7a4.200 4.200 0 0 1 7.500 2.700C19.500 15.400 12 20 12 20z"/>',
  '♥': '<path fill="currentColor" d="M12 20s-7.500-4.600-7.500-10.300A4.200 4.200 0 0 1 12 7a4.200 4.200 0 0 1 7.500 2.700C19.500 15.400 12 20 12 20z"/>',
  '+': '<path d="M12 5v14M5 12h14"/>', '↓': '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>', '✓': '<path d="M5 13l4 4L19 7"/>',
  '🗑': '<path d="M5 7h14M10 7V4.500h4V7M7 7l.8 12.500h8.400L17 7M10.300 10.500v5.500M13.700 10.500v5.500"/>',
  '…': '<path d="M12 4a8 8 0 1 1-8 8"/>', '✕': '<path d="M6 6l12 12M18 6L6 18"/>', '⇥': '<path d="M4 6h10M4 12h7M4 18h7M15 12l5 3.500-5 3.500z"/>',
};
const svg = g => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[g]}</svg>`;
function icon(label, title, fn) {
  return h('button', { className: label === '♥' ? 'liked' : '', innerHTML: svg(label), title, ariaLabel: title, onclick: e => { e.stopPropagation(); fn(); } });
}
function addToPlaylist(tracks) {
  const NEW = '\n', names = Object.keys(settings.playlists).filter(n => n !== 'Preferiti');
  const cancel = h('button', { textContent: L('Annulla'), onclick: () => render() });
  const put = name => {
    const list = settings.playlists[name], add = tracks.filter(t => !list.some(x => same(x, t)));
    list.push(...add); save();
    toast(tracks.length === 1 ? L('Aggiunto a {0}', name) : L('{0} brani in {1}', tracks.length, name), 2500);
    if (Pick.on()) Pick.stop(); else render();
  };
  const create = () => {
    const input = h('input', { type: 'text', placeholder: L('Nome nuova playlist') });
    const done = () => {
      const n = input.value.trim();
      if (!n || n in settings.playlists || n === '__proto__') return toast(L('Nome vuoto o già usato.'));
      settings.playlists[n] = []; put(n);
    };
    input.onkeydown = e => { if (e.key === 'Enter') done(); };
    $('actions').replaceChildren(input, h('button', { textContent: L('Crea'), onclick: done }), cancel);
    input.focus();
  };
  if (!names.length) return create();
  const select = h('select', {}, h('option', { textContent: L('Scegli playlist…'), value: '' }), h('option', { textContent: L('Nuova playlist…'), value: NEW }), ...names.map(n => h('option', { textContent: n, value: n })));
  select.onchange = () => select.value === NEW ? create() : settings.playlists[select.value] && put(select.value);
  $('actions').replaceChildren(select, cancel);
  select.focus();
}
// senza durata la casella resta vuota finche' non si scopre
const timeCell = t => { const c = h('span', { className: 'dim', textContent: t.duration ? time(t.duration) : '' }); if (!t.duration) c.dataset.len = t.id; return c; };
/* Durate scoperte dopo ({ id: secondi }): nelle liste, nelle playlist salvate e nelle righe gia' disegnate. */
function learn(found) {
  let kept = false;
  const put = t => t.source === 'youtube' && !t.duration && found[t.id] > 0 && (t.duration = found[t.id], true);
  for (const l of [queue, results, artistTracks]) l.forEach(put);
  for (const l of Object.values(settings.playlists)) for (const t of l) if (put(t)) kept = true;
  for (const c of document.querySelectorAll('[data-len]')) if (found[c.dataset.len] > 0) { c.textContent = time(found[c.dataset.len]); delete c.dataset.len; }
  Glass.dirty();
  if (kept) save();
}
const askLengths = (tracks, lists = []) => {
  const ids = [...new Set(tracks.filter(t => t.source === 'youtube' && !t.duration).map(t => t.id))];
  return ids.length ? invoke('lengths', { lists, ids }).then(learn).catch(() => {}) : null;
};
function row(t, list, i) {
  const liked = favorites().some(f => same(f, t));
  const art = hd(artUrl(t), tiled() ? 544 : 226);
  const thumb = art ? h('img', { className: 'thumb', loading: 'lazy', decoding: 'async', src: art, alt: '' }) : h('div', { className: 'thumb' });
  thumb.onerror = () => thumb.replaceWith(h('div', { className: 'thumb' }));
  const removable = view === 'queue' || (view === 'playlists' && openList), plays = view === 'disc' && disc.kind === 'top' && Heard.of(t)?.plays;
  return Pick.hook(h('div', { className: 'row' + (same(t, queue[index]) ? ' playing' : ''), onclick: () => view === 'queue' ? play(queue.indexOf(t)) : playList(list, i) },
    h('div', { className: 'cover' }, thumb, h('i', { className: 'bars' }), h('i', { className: 'tick' })),
    h('div', { className: 'meta' }, h('div', { className: 'name', textContent: t.title }), h('div', { className: 'dim' }, ...artistLinks(t))),
    h('div', { className: 'album dim', textContent: t.album }),
    plays && h('span', { className: 'plays dim', textContent: Heard.times(plays) }),
    h('span', { className: 'q', textContent: t.quality }),
    timeCell(t),
    icon(liked ? '♥' : '♡', L('Preferito'), () => {
      settings.playlists.Preferiti = liked ? favorites().filter(f => !same(f, t)) : [...favorites(), t];
      save(); render();
    }),
    icon('+', L('Aggiungi a playlist'), () => addToPlaylist([t])),
    t.source === 'youtube' && icon(downloaded(t) ? '✓' : pending.has(t.id) ? '…' : '↓', downloaded(t) ? L('Scaricato') : L('Scarica'), () => download([t])),
    t.source === 'local' && Pick.bin(t),
    removable
      ? icon('✕', L('Rimuovi'), () => {
          if (view === 'queue') {
            const k = queue.indexOf(t);
            if (k === index) return toast(L('È il brano in riproduzione.'));
            queue.splice(k, 1);
            if (k < index) index--;
            engine?.edit(queue, index);
          } else { settings.playlists[openList] = settings.playlists[openList].filter(x => !same(x, t)); save(); }
          render();
        })
      : icon('⇥', L('Riproduci dopo'), () => { queue.splice(index + 1, 0, t); engine?.edit(queue, index); toast(L('Aggiunto alla coda')); }),
    Sort.grip(i)), t);
}

const MOTTO = 'Everyone is a slave to something. At least you can listen to music freely now, and not be a slave to this.';
const motto = () => h('p', { className: 'motto', lang: 'en', textContent: MOTTO });
/* La lista si ridisegna anche da sola (per esempio quando cambia brano): chi sta scrivendo non deve perdere il cursore. */
function render() {
  const f = document.activeElement, k = f?.dataset?.keep, was = k && [f.value, f.selectionStart, f.selectionEnd];
  redraw();
  const now = k && !f.isConnected && document.querySelector(`[data-keep="${k}"]`);
  if (now) { now.value = was[0]; now.focus({ preventScroll: true }); try { now.setSelectionRange(was[1], was[2]); } catch {} }
}
let drawn = '';
function redraw() {
  const picking = Pick.check(); Sort.check();
  if (view === 'settings') return; // non ricostruire mentre si modifica
  const titles = { artist: artistName, library: L('Libreria'), search: L('Cerca'), favorites: L('Preferiti'), playlists: openList || 'Playlist', queue: L('Coda'), disc: disc && Shelf.title(disc), wrapped: 'Wrapped' };
  $('title').textContent = titles[view];
  $('query').hidden = view === 'wrapped' || (view === 'disc' && disc.kind === 'album');
  $('query').placeholder = view === 'search' ? L('Titolo o artista, poi Invio') : L('Filtra…');
  const actions = [];
  const content = $('content');
  // ridisegnando la stessa schermata le righe di dischi restano dove erano state portate
  const scroll = content.scrollTop, spot = [view, openList, disc?.id, artistName].join('|'), side = spot === drawn ? strips().map(s => s.scrollLeft) : [];
  drawn = spot;
  if (view === 'artist' || view === 'disc' || view === 'wrapped') actions.push(h('button', { textContent: L('← Indietro'), onclick: () => back() || go('library') }));
  if (view === 'library') actions.push(
    !/Android/.test(navigator.userAgent) && h('button', { textContent: L('Aggiungi cartella'), onclick: addFolder }),
    h('button', { textContent: L('Riscansiona'), onclick: scan }));
  if (view === 'playlists') {
    if (openList) actions.push(
      h('button', { textContent: L('← Tutte'), onclick: () => { if (!back()) { openList = null; render(); } } }),
      ...Share.buttons(openList),
      h('button', { textContent: 'CSV', title: L('Salva la playlist in un file CSV'), onclick: () => Backup.csv(openList) }),
      h('button', { textContent: L('Elimina playlist'), onclick: e => {
        if (e.target.dataset.sure) { Share.forget(openList); delete settings.playlists[openList]; delete ui.shared[openList]; delete ui.discs['list:' + openList]; save(); if (!back()) { openList = null; render(); } }
        else { e.target.dataset.sure = 1; e.target.textContent = L('Confermi?'); }
      } }));
    else {
      const input = h('input', { type: 'text', placeholder: L('Nome nuova playlist') });
      input.dataset.keep = 'nome-playlist';
      const create = () => {
        const n = input.value.trim();
        if (!n || n in settings.playlists || n === '__proto__') return toast(L('Nome vuoto o già usato.'));
        settings.playlists[n] = []; input.value = ''; save(); render();
      };
      input.onkeydown = e => { if (e.key === 'Enter') create(); }; // con le graffe: restituire false annullerebbe il tasto
      actions.push(input, h('button', { textContent: L('Crea'), onclick: create }), Share.joinButton(), h('button', { textContent: L('Da Spotify'), title: L('Importa da Spotify'), onclick: Import.open }), h('button', { textContent: 'Sync', onclick: Sync.open }));
    }
  }
  if (view === 'favorites' || view === 'queue' || (view === 'disc' && disc.kind !== 'downloads') || (view === 'playlists' && openList)) {
    actions.push(h('button', { textContent: L('Scarica tutti'), onclick: () => download(baseList()) }));
  }
  if (view === 'favorites') actions.push(h('button', { textContent: 'Sync', onclick: Sync.open }));
  if (view !== 'wrapped' && (view !== 'playlists' || openList) && !(view === 'library' && !$('query').value.trim())) actions.push(Sort.button(), Pick.button(), Sort.on() ? null : tileButton());
  if (view === 'playlists' && !openList) { const b = Sort.button(); if (Sort.on()) actions.length = 0; actions.push(b); }
  let shown = actions.filter(Boolean);
  if (PHONE && view === 'playlists' && openList && shown.length > 4) {
    const front = shown.filter((b, i) => i === 0 || b.classList.contains('primary') || b.dataset.front);
    shown = [...front, Shelf.more(openList, shown.filter(b => !front.includes(b)))];
  }
  $('actions').replaceChildren(...(picking ? Pick.bar() : shown));

  if (view === 'playlists' && !openList) {
    content.className = '';
    const asked = $('query').value.trim().toLowerCase();
    content.replaceChildren(...listNames().filter(n => n.toLowerCase().includes(asked)).map((n, i) => [n, settings.playlists[n], i]).map(([n, l, i]) =>
      h('div', { className: 'row plist', dataset: { disc: 'list:' + n }, onclick: e => Sort.on() || openPlaylist(n, e.currentTarget.querySelector('.cd')) }, Disc.of('list:' + n), h('div', { className: 'meta', textContent: n }), Share.badge(n) && h('span', { className: 'sharewith', textContent: Share.badge(n) }), h('span', { className: 'dim', textContent: l.length === 1 ? L('1 brano') : L('{0} brani', l.length) }), Sort.grip(i))), ...(Sort.on() || asked ? [] : Shelf.favourites()));
  } else if (view === 'wrapped') { content.className = ''; content.replaceChildren(Heard.wrapped()); }
  else if (view === 'library' && !$('query').value.trim()) { content.className = ''; content.replaceChildren(...Shelf.rows()); }
  else {
    const list = visible();
    content.className = tiled() && !Sort.on() ? 'grid' : '';
    content.replaceChildren(...(view === 'artist' ? (picking ? [] : [hero(), ...Shelf.profile()]) : view === 'disc' ? [Shelf.head(disc)] : Sort.on() ? [] : view === 'playlists' ? [Shelf.head({ kind: 'list', name: openList }), Share.badge(openList) && !picking && Faces.strip(openList)].filter(Boolean) : view === 'search' && artistHits.length && !picking ? [artistStrip(artistHits)] : []), ...list.map((t, i) => row(t, list, i)));
  }
  if (!content.querySelector('.row') && view !== 'wrapped' && !(view === 'library' && !$('query').value.trim())) {
    content.className = '';
    content.append(h('div', { className: 'empty', textContent: view === 'disc' ? Shelf.empty(disc) : view === 'artist' && artistInfo && !artistInfo.done && !artistInfo.error ? L('Cerco tra tutti i suoi brani…') : view === 'library' ? L('Nessun brano con questo nome.') : view === 'search' ? L('Cerca un brano.') : L('Qui non c’è ancora nulla.') }));
    if (['library', 'favorites', 'queue'].includes(view)) content.lastChild.dataset.angel = ''; // nelle altre la frase e' gia' nell'immagine
  }
  if (view === 'playlists' && !Sort.on()) { const b = Share.top(); if (b) content.prepend(b); }
  if (view === 'library') content.append(motto());
  content.scrollTop = scroll;
  if (side.some(Boolean)) strips().forEach((s, i) => (s.scrollLeft = side[i] || 0));
  Glass.dirty();
  updateLike();
}

async function scan() {
  try { library = await invoke('scan_library'); } catch (e) { toast(e); }
  scanned = true; render();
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
const ICON_NAMES = { scura: 'Scura', chiara: 'Chiara', scura_wings: 'Scura', chiara_wings: 'Chiara', ascii: 'ASCII' };
async function setIcon(k) {
  ui.icon = k;
  try {
    // si salva subito: su Android il cambio puo' chiudere l'app
    await invoke('save_settings', { settings });
    if (native?.setIcon) native.setIcon(k); else await invoke('set_icon', { name: k });
  } catch (e) { toast(e); }
  if (view !== 'settings') return;
  const y = $('content').scrollTop; renderSettings(); $('content').scrollTop = y;
  const c = document.querySelector('.icard.chosen img'); if (c) pop(c);
}
function renderSettings() {
  Sort.check();
  $('title').textContent = L('Personalizza');
  $('query').hidden = true;
  $('actions').replaceChildren(Update.box());
  const content = $('content');
  content.className = '';
  const line = (label, ...el) => h('div', { className: 'line' }, h('label', { textContent: label }), ...el);
  const box = (title, ...el) => h('fieldset', {}, h('legend', { textContent: title }), ...el);
  let watchState = ''; try { watchState = native?.watch?.() || ''; } catch {}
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
    const del = h('button', { className: 'tdel', title: L('Elimina {0}', label), innerHTML: svg('✕') });
    del.onclick = () => {
      if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = L('Elimina?'); return; }
      delete ui.saved[label]; if (ui.theme === key) ui.theme = 'custom';
      save(); Motion.swap(renderSettings);
    };
    return h('div', { className: 'tsaved' }, apply, del);
  };
  const themeName = h('input', { type: 'text', placeholder: L('Nome del tema'), maxLength: 30 });
  const saveTheme = () => {
    const n = themeName.value.trim();
    if (!n || n === '__proto__') return toast(L('Scrivi un nome per il tema.'));
    const again = Object.hasOwn(ui.saved, n);
    ui.saved[n] = structuredClone(Object.fromEntries(LOOK_KEYS.map(k => [k, ui[k]])));
    ui.theme = 'mio:' + n;
    save(); Motion.swap(renderSettings); toast(again ? L('Tema “{0}” aggiornato', n) : L('Tema “{0}” salvato', n), 2500);
  };
  themeName.onkeydown = e => { if (e.key === 'Enter') saveTheme(); };
  if (ui.theme.startsWith('mio:')) themeName.value = ui.theme.slice(4);
  const check = (label, key) => line(label, input('checkbox', ui[key], v => (ui[key] = v)));

  const folders = h('textarea', { value: settings.folders.join('\n'), placeholder: L('Una cartella per riga') });
  folders.onchange = () => { settings.folders = folders.value.split('\n').map(s => s.trim()).filter(Boolean); invoke('save_settings', { settings }).then(scan).catch(toast); };

  const eq = h('div', { className: 'eq' }, ...FREQS.map((f, i) =>
    h('label', {}, input('range', ui.eq[i], v => (ui.eq[i] = v), { min: -12, max: 12, step: 1 }), f >= 1000 ? f / 1000 + 'k' : String(f))));

  const css = h('textarea', { value: ui.css, placeholder: '#player { border-radius: 30px; margin: 10px; }' });
  css.oninput = () => { ui.css = css.value; change(); };

  const backup = h('textarea', { placeholder: L('Premi Esporta, oppure incolla qui un tema e premi Importa') });

  const icons = (list, more = '') => {
    let current = ui.icon; try { current = native?.icon?.() || current; } catch {}
    return h('div', { className: 'icons ' + more }, ...list.map(k => {
      const b = h('button', { className: 'icard' + (current === k ? ' chosen' : ''), onclick: () => setIcon(k) }, h('img', { src: `icons/${k}.webp`, alt: '' }), h('span', { textContent: L(ICON_NAMES[k]) }));
      b.setAttribute('aria-pressed', current === k); return b;
    }));
  };
  const later = f => v => { f(v); setTimeout(() => Motion.swap(renderSettings)); };
  const buddyInput = (key, type, extra) => input(type, ui.buddy[key], v => (ui.buddy[key] = type === 'text' ? v.trim() || 'Bibo' : v), extra);
  content.replaceChildren(...[
    box(L('Lingua'), select(lang, [['it', 'Italiano'], ['en', 'English']], later(v => (ui.lang = v)))),
    box(L('I tuoi ascolti'),
      h('p', { textContent: Heard.summary(Heard.total()) || L('Ancora niente: si comincia a contare da adesso.') }),
      h('div', { className: 'line' }, h('button', { className: 'primary', textContent: L('Apri il Wrapped'), onclick: Heard.open }))),
    box('Sync', Sync.box()),
    box('Backup', ...Backup.box()),
    box(L('Importa da Spotify'), Import.box()),
    ...(!watchState ? [] : [box(L('Orologio'),
      h('p', { className: 'dim', textContent: watchState.startsWith('muto:') ? L('{0} è collegato, ma Bibus lì non risponde. Aprilo sull’orologio e premi Cerca.', watchState.slice(5)) : watchState === 'ok' ? L('Bibus è collegato al tuo orologio.') : L('Bibus è sull’orologio. Per far partire la musica dal polso anche ad app chiusa, Android deve lasciarlo lavorare in background.') }),
      watchState.startsWith('muto:') && h('div', { className: 'line' }, h('button', { textContent: L('Cerca'), onclick: () => { native.callWatch(); setTimeout(() => view === 'settings' && renderSettings(), 3000); } })),
      watchState === 'limitata' && h('div', { className: 'line' }, h('button', { className: 'primary', textContent: L('Consenti'), onclick: () => native.freeWatch() })))]),
    box(L('Mascotte'),
      line(L('Mostra la mascotte'), buddyInput('on', 'checkbox')),
      Pets.picker(),
      line(L('Nome'), buddyInput('name', 'text', { maxLength: 16 })),
      line(L('Vibing: segue l’umore della musica'), buddyInput('vibe', 'checkbox')),
      h('p', { className: 'dim', textContent: L('Con Vibing la mascotte ascolta lo spettro del brano e ne indovina l’umore. È una stima, non sempre ci prende.') })),
    box(L('Stile'),
      h('div', { className: 'styles' }, ...[['glass', L('Vetro liquido'), L('Pannelli di vetro che piegano ciò che ci passa sotto')], ['material', 'Material Design', L('Superfici piene e colori presi dalla copertina')]].map(([k, n, d]) => {
        const b = h('button', { className: 'scard ' + k + (ui.style === k ? ' chosen' : ''), onclick: () => Motion.swap(() => { ui.style = k; change(); renderSettings(); }) },
          h('span', { className: 'mock' }, h('i'), h('i'), h('i')), h('b', { textContent: n }), h('span', { className: 'dim small', textContent: d }));
        b.setAttribute('aria-pressed', ui.style === k); return b;
      })),
      material() && check(L('Colori dalla copertina'), 'dyn')),
    box(L('Icona dell’app'),
      icons(['scura', 'chiara']),
      h('p', { className: 'dim small', textContent: L('Con la scritta') }), icons(['scura_wings', 'chiara_wings', 'ascii'], 'more'),
      h('p', { className: 'dim small', textContent: L(PHONE ? 'Cambiandola l’app può chiudersi un attimo, e il launcher può spostarla.' : 'Cambia l’icona della finestra. Quella del file resta la stessa.') })),
    box(L('Animazione d’avvio'),
      h('div', { className: 'line' }, select(ui.intro, [['wings', 'Wings'], ['ascii', 'ASCII'], ['angel', 'Angel'], ['off', L('Nessuna')]], v => (ui.intro = v)),
        h('button', { textContent: L('Guarda'), onclick: () => ui.intro === 'off' ? toast(L('Scegli prima un’animazione.'), 2500) : Intro.play(ui.intro) }))),
    box(L('Temi'),
      h('div', { className: 'themes' }, ...Object.entries(THEMES).map(([k, t]) => card(k, L(t.label), t.look))),
      !!Object.keys(ui.saved).length && h('h2', { textContent: L('I tuoi temi') }),
      !!Object.keys(ui.saved).length && h('div', { className: 'themes' }, ...Object.entries(ui.saved).map(([n, look]) => card('mio:' + n, n, look, true))),
      h('div', { className: 'line' }, themeName, h('button', { className: 'primary', textContent: L('Salva tema'), onclick: saveTheme })),
      h('p', { className: 'dim', textContent: L('Salva colori, font, forme, vetro e CSS come li vedi ora.') })),
    !material() && box(L('Vetro liquido'),
      check(L('Attivo'), 'glass'),
      slider(L('Rifrazione ai bordi'), 'bend', 0, 100),
      slider(L('Opacità del vetro'), 'frost', 0, 30)),
    box(L('Colori'),
      ...[['bg', L('Sfondo')], ['surface', L('Pannelli')], ['text', L('Testo')], ['accent', L('Accento')]].map(([k, l]) =>
        line(l, input('color', ui.colors[k], v => { ui.colors[k] = v; ui.theme = 'custom'; }))),
      slider(L('Sfocatura copertina'), 'blur', 0, 100)),
    box(L('Dischi'),
      line(L('Album'), select(ui.albumArt, [['cover', L('Copertina')], ['vinyl', L('Vinile')]], v => (ui.albumArt = v))),
      h('div', { className: 'dgrid' }, ...[['fav', L('Preferiti')], ['recent', L('Ultimi ascoltati')], ['top', L('Più ascoltati')]].map(([k, n]) => h('button', { className: 'dpick', title: L('Cambia disco'), onclick: () => Disc.choose(k, n) }, Disc.of(k), h('span', { textContent: n })))),
      h('p', { className: 'dim', textContent: L('Quello di una playlist si cambia toccandolo, dentro la playlist.') })),
    Widgets.has() && box('Widget', ...Widgets.box()),
    box(L('Aspetto'),
      line('Font', input('text', ui.font, v => (ui.font = v))),
      slider(L('Dimensione testo'), 'size', 11, 22), slider(L('Arrotondamento'), 'radius', 0, 28), slider(L('Copertine'), 'cover', 28, 90),
      line(L('Vista'), select(ui.layout, [['list', L('Lista')], ['grid', L('Griglia')]], v => (ui.layout = v))),
      !PHONE && line('Menu', select(ui.nav, [['left', L('Sinistra')], ['right', L('Destra')], ['top', L('In alto')]], v => (ui.nav = v))),
      !PHONE && line(L('Barra player'), select(ui.player, [['bottom', L('In basso')], ['top', L('In alto')]], v => (ui.player = v))),
      !PHONE && check(L('Mostra album'), 'showAlbum'), !PHONE && check(L('Mostra qualità'), 'showQuality'), check(L('Mostra copertine'), 'showArt')),
    box('Audio',
      line(L('Qualità YouTube'), select(settings.quality, [['max', L('Massima')], ['opus', L('Preferisci Opus')], ['aac', L('Preferisci AAC')], ['low', L('Risparmio dati')]], v => (settings.quality = v))),
      !PHONE && line('cookies.txt (Premium)', input('text', settings.cookies, v => (settings.cookies = v.trim()), { placeholder: L('percorso, facoltativo') })),
      check(L('Radio automatica'), 'autoRadio'),
      check(L('Riprendi a suonare appena apro l’app'), 'autoResume'),
      check(L('Equalizzatore'), 'eqOn'),
      line('Preset', ...Object.entries(PRESETS).map(([n, g]) => h('button', { textContent: L(n), onclick: () => { ui.eq = [...g]; change(); Motion.sliders([...eq.querySelectorAll('input')], g); } }))),
      eq,
      h('p', { className: 'dim', textContent: engine ? L('Con equalizzatore e Vibing spenti l’audio non viene elaborato e i file a 24 bit restano tali.') : L('Con l’equalizzatore spento l’audio non viene elaborato. Dopo averlo spento, riavvia l’app per tornare al percorso diretto.') })),
    ...(PHONE ? [] : [box(L('Scorciatoie'), ...Object.entries(KEY_NAMES).map(([k, label]) => {
      const b = h('button', { textContent: ui.keys[k] });
      b.onclick = () => (b.textContent = L('Premi un tasto…'));
      b.onkeydown = e => {
        if (b.textContent !== L('Premi un tasto…')) return;
        e.preventDefault(); e.stopPropagation();
        if (e.code !== 'Escape') ui.keys[k] = e.code;
        b.textContent = ui.keys[k]; save();
      };
      return line(L(label), b);
    }))]),
    box(L('CSS personalizzato (cambia qualsiasi cosa)'), css),
    box(L('Cartelle musicali'), folders),
    box(L('Esporta / importa aspetto'),
      h('div', { className: 'line' },
        h('button', { textContent: L('Esporta'), onclick: () => { backup.value = JSON.stringify(ui, null, 2); backup.select(); } }),
        h('button', { textContent: L('Importa'), onclick: () => {
          try {
            const data = JSON.parse(backup.value);
            if (!data || typeof data !== 'object' || (data.eq && data.eq.length !== 10)) throw new Error('formato');
            ui = settings.ui = mergeUi({ ...data, ...mine(), saved: { ...ui.saved, ...data.saved } }); Motion.swap(() => { change(); renderSettings(); });
          } catch { toast(L('JSON non valido.')); }
        } }),
        h('button', { textContent: L('Ripristina predefiniti'), onclick: () => { ui = settings.ui = mergeUi({ ...mine(), saved: ui.saved }); Motion.swap(() => { change(); renderSettings(); }); } })),
      backup,
      h('p', { className: 'dim', textContent: L('File di configurazione: {0}', boot.config_path) })),
    PHONE && native?.hertz && h('p', { className: 'dim small', textContent: L('Schermo a {0} Hz', native.hertz()) }),
    motto(),
  ].filter(Boolean));
}

/* ---------- eventi ---------- */
/* Da dove si e' arrivati: album, raccolte, playlist e artisti si aprono uno dentro l'altro, e Indietro li richiude uno alla volta. */
const trail = [];
// il tasto indietro di Android serve a noi solo se c'e' qualcosa da chiudere
const reach = () => { try { native?.setExpanded(fullOn || trail.length > 0 || Modal.isOpen()); } catch {} };
function leave() {
  settle();
  trail.push({ view, openList, disc, artistName, artistFrom, artistInfo, artistTracks, q: $('query').value, y: $('content').scrollTop, x: strips().map(s => s.scrollLeft) });
  if (trail.length > 30) trail.shift();
  reach();
}
const strips = () => [...$('content').querySelectorAll('.strip')];
let leaving = null; // un ritorno la cui lista sta ancora risalendo
const settle = () => { if (leaving) { clearTimeout(leaving.timer); const f = leaving.run; leaving = null; f(); } };
function back() {
  settle();
  const s = trail.pop();
  if (!s) return false;
  // chiudendo un disco la lista risale da dove era scesa, poi il disco torna al suo posto
  const flight = Shelf.leaveAnim(), wait = flight || Motion.out(-1);
  if (!wait) reopen(s);
  else leaving = { run: () => reopen(s, !!flight), timer: setTimeout(settle, wait) };
  return true;
}
function reopen(s, fly) {
  const cd = fly && Shelf.lift();
  ({ view, openList, disc, artistName, artistFrom, artistInfo, artistTracks } = s);
  if (view === 'artist' && artistInfo?.tracks) artistTracks = songsOf(artistInfo, artistName); // nel frattempo puo' essere arrivato il resto
  $('query').value = s.q;
  document.querySelectorAll('#nav [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === view || (view === 'disc' && b.dataset.view === 'library')));
  moveDrop();
  view === 'settings' ? renderSettings() : render();
  $('content').scrollTop = s.y; strips().forEach((x, i) => (x.scrollLeft = s.x?.[i] || 0));
  enter(cd ? 0 : -1); reach();
  if (view === 'wrapped') Motion.reveal([]);
  if (cd) Shelf.land(cd);
}
function openPlaylist(n, from) {
  const a = from?.getBoundingClientRect();
  leave(); openList = n; $('query').value = ''; $('content').scrollTop = 0;
  render(); Shelf.arrive(a);
}
// un artista toccato sul widget
function called() {
  let w = null; try { w = JSON.parse(native?.wanted?.() || 'null'); } catch {}
  if (w?.name) { Modal.close(); go('library'); openArtist(w.name, w.id ? { id: w.id } : {}); }
}
function go(v) {
  if (leaving) { clearTimeout(leaving.timer); leaving = null; }
  trail.length = 0; disc = null; Heard.fresh(); setTimeout(reach);
  if (!PHONE) Lyrics.close();
  view = v;
  document.documentElement.dataset.view = v; // il tema Angel cambia scenario
  openList = null;
  $('query').value = '';
  document.querySelectorAll('#nav [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  moveDrop();
  $('content').scrollTop = 0;
  v === 'settings' ? renderSettings() : render();
  enter();
}
// Angel: il titolo e lo scenario si agganciano a scatti, come un segnale che torna
function glitch() {
  const cut = (a, b) => `inset(${a}% -20% ${b}% -20%)`, o = { duration: 300 }, snap = k => k.map(f => ({ ...f, easing: 'step-end' }));
  $('title').animate(snap([{ clipPath: cut(0, 62), transform: 'translateX(-14px)' }, { clipPath: cut(48, 20), transform: 'translateX(18px) scaleY(1.12)', offset: .22 }, { clipPath: cut(10, 34), transform: 'translateX(-5px)', offset: .45 }, { clipPath: cut(0, 0), transform: 'translateX(3px)', offset: .7 }, { clipPath: cut(-20, -20), transform: 'none' }]), o);
  $('scene').animate(snap([{ opacity: 0 }, { opacity: .8, transform: 'translate(22px,-6px)', offset: .16 }, { opacity: .15, transform: 'translateX(-12px)', offset: .36 }, { opacity: 1, transform: 'none', offset: .55 }, { opacity: 1 }]), { ...o, duration: 420 });
}
// cambio di sezione: il contenuto si assesta, senza far aspettare
function enter(dir = 0) {
  if (calm()) return;
  Motion.enter(dir);
  Motion.reveal(view === 'settings' ? [...$('content').children] : []);
  setTimeout(Glass.refresh, 640);
  if (document.documentElement.dataset.skin === 'angel') return glitch();
  $('title').animate([{ opacity: 0, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: OUT });
}
document.querySelectorAll('#nav [data-view]').forEach(b => (b.onclick = () => go(b.dataset.view)));
document.addEventListener('input', e => e.target.type === 'range' && fill(e.target));
new ResizeObserver(() => moveDrop(false)).observe($('nav'));
document.fonts?.addEventListener('loadingdone', () => { moveDrop(false); Glass.refresh(); });
Glass.add($('nav')); Glass.add($('player'));
$('query').oninput = () => view !== 'search' && render();
$('query').onkeydown = async e => {
  if (e.key !== 'Enter' || view !== 'search' || !e.target.value.trim()) return;
  $('content').replaceChildren(h('div', { className: 'empty', textContent: L('Cerco…') }));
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
$('seek').onchange = e => { seeking = false; if (len()) goTo((e.target.value / 1000) * len()); };
$('collapse').onclick = e => { e.stopPropagation(); setFull(false); };
$('like').onclick = e => { e.stopPropagation(); toggleLike(); };
$('player').addEventListener('click', e => {
  if (PHONE && !$('player').classList.contains('full') && queue[index] && !e.target.closest('.controls,#like,.alink')) setFull(true);
});
$('art').onerror = () => { $('art').removeAttribute('src'); delete $('art').dataset.of; };
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input:not([type=range]),textarea,select')) return;
  const action = Object.keys(ui.keys).find(k => ui.keys[k] === e.code);
  if (!action) return;
  e.preventDefault();
  ({ play: toggle, next: () => next(), prev, forward: () => seekBy(10), back: () => seekBy(-10),
     louder: () => setVolume(ui.volume + 0.05), quieter: () => setVolume(ui.volume - 0.05),
     search: () => { go('search'); $('query').focus(); }, lyrics: Lyrics.toggle })[action]();
});
if ('mediaSession' in navigator) {
  for (const [a, fn] of Object.entries({ play: toggle, pause: toggle, nexttrack: () => next(), previoustrack: prev }))
    navigator.mediaSession.setActionHandler(a, fn);
}

// parte quando anche buddy.js e' caricato
const start = async () => {
  boot = await invoke('boot');
  settings = boot.settings;
  ui = settings.ui = mergeUi(settings.ui);
  if (!settings.playlists || typeof settings.playlists !== 'object') settings.playlists = {};
  if (!Array.isArray(settings.playlists.Preferiti)) settings.playlists.Preferiti = [];
  applyUi();
  if (!engine) restore();
  Share.load();
  Heard.load().then(() => view === 'library' && render());
  go('library');
  scan().then?.(() => { if (parked !== null && ui.autoResume && !audio.src) toggle(); });
  if (!engine) { setInterval(() => { if (!audio.paused) keep(); }, 3000); for (const ev of ['pause', 'play', 'seeked']) audio.addEventListener(ev, keep); addEventListener('pagehide', keep); }
  audio.addEventListener('loadedmetadata', () => { const t = queue[index]; if (t && !t.duration && audio.duration > 0) learn({ [t.id]: Math.round(audio.duration) }); });
  setTimeout(() => askLengths(Object.values(settings.playlists).flat()), 5000); // brani salvati da un profilo quando la durata mancava
  if (engine) { tune(); try { if (!JSON.parse(engine.n.state()).count) engine.n.resume(!!ui.autoResume); } catch {} try { window.bibusEvent('state', JSON.parse(engine.n.state())); } catch {} } // magari stava gia' suonando
  // si mostra solo quando font, sfondo e colori ci sono tutti
  const scene = /url\("?([^")]+)/.exec(getComputedStyle($('scene')).backgroundImage)?.[1], ready = [document.fonts?.ready];
  if (scene) { const i = new Image(); i.src = scene; ready.push(i.decode().catch(() => {})); }
  await Promise.race([Promise.all(ready), new Promise(r => setTimeout(r, 1500))]);
  called();
  introAtStart.appReady();
  await introAtStart.playing;
  document.documentElement.classList.remove('booting');
  if (!native && ui.icon !== 'scura') invoke('set_icon', { name: ui.icon }).catch(() => {});
};
addEventListener('DOMContentLoaded', () => start().catch(e => { document.documentElement.classList.remove('booting'); toast(e); }));
