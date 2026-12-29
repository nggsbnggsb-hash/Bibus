'use strict';
/* Sync: un dispositivo mostra il codice, l'altro lo scrive. Il lavoro vero e' in src-tauri/src/sync.rs. */
const Sync = (() => {
  let code = '', qr = [], until = 0, busy = false, typed = '', timer, node, result = null, trouble = '', denied = false, asked = null;
  const name = () => { try { return native?.model?.() || ''; } catch { return ''; } };
  const last = () => { try { return JSON.parse(localStorage.bibusSync); } catch { return null; } };
  // le modifiche ancora in attesa di essere salvate devono partire anche loro
  const flush = () => { clearTimeout(saveTimer); return invoke('save_settings', { settings }); };

  // Android 17: la rete locale va permessa. La risposta alla domanda di sistema arriva con l'evento `lan`
  async function allowed() {
    denied = false;
    if (!native?.lan) return;
    const ok = await new Promise(r => { asked = r; if (native.lan()) r(true); });
    asked = null;
    if (!ok) { denied = true; throw L('Android blocca il Wi-Fi a Bibus. Consenti «Dispositivi nelle vicinanze» nelle autorizzazioni dell’app e riprova.'); }
  }

  function summary(o) {
    const n = [o.added && L(o.added === 1 ? '1 brano aggiunto' : '{0} brani aggiunti', o.added), o.removed && L(o.removed === 1 ? '1 brano tolto' : '{0} brani tolti', o.removed)].filter(Boolean).join(', ');
    return L('Sincronizzato con {0}.', o.peer) + ' ' + (n ? L('Qui: {0}.', n) : L('Qui era già tutto a posto.')) + (o.local ? ' ' + L('{0} file solo locali restano qui.', o.local) : '');
  }
  async function done(o) {
    const s = (await invoke('boot')).settings;
    settings.playlists = s.playlists; settings.playlists.Preferiti ??= [];
    ui.saved = s.ui?.saved || {}; ui.artists = s.ui?.artists || []; ui.albums = s.ui?.albums || []; Heard.load();
    if (ui.theme.startsWith('mio:') && !Object.hasOwn(ui.saved, ui.theme.slice(4))) ui.theme = 'custom';
    if (openList && !settings.playlists[openList]) openList = null;
    try { localStorage.bibusSync = JSON.stringify({ peer: o.peer, at: Date.now() }); } catch {}
    engine?.n.likes(); // il cuore nella notifica
    result = o; code = typed = trouble = '';
    // la sezione temi puo' avere voci nuove: si ricostruisce la pagina senza spostarla
    if (view === 'settings') { const y = $('content').scrollTop; renderSettings(); $('content').scrollTop = y; } else { render(); toast(summary(o)); }
  }
  async function watch() {
    clearTimeout(timer);
    if (!code) return;
    let s; try { s = await invoke('sync_status'); } catch { s = null; }
    if (!code) return;
    if (s?.state === 'done') return done(s);
    if (s?.state === 'failed') { code = ''; trouble = rustText(s.error); return draw(); }
    const t = node?.querySelector('.codetime'); if (t) t.textContent = left();
    timer = setTimeout(watch, 700);
  }
  const left = () => L('Vale una volta sola, ancora per {0}.', time(Math.max(1, (until - Date.now()) / 1000)));
  async function show() {
    if (busy) return; busy = true; trouble = ''; result = null; draw();
    try { await allowed(); await flush(); const r = await invoke('sync_host', { name: name() }); code = r.code; qr = r.qr || []; until = Date.now() + r.seconds * 1000; watch(); } catch (e) { trouble = rustText(e); }
    busy = false; draw();
  }
  async function join() {
    if (busy || !typed.trim()) return; busy = true; trouble = ''; result = null; draw();
    try { await allowed(); await flush(); const o = await invoke('sync_join', { name: name(), code: typed }); busy = false; return await done(o); } catch (e) { trouble = rustText(e); }
    busy = false; draw();
  }
  /* Scanner: fotocamera nella pagina (il permesso lo chiede Android alla prima apertura), lettura con jsQR sul telefono. */
  let eye = null; // { stream, node } mentre la fotocamera e' aperta
  const decoder = () => window.jsQR ? Promise.resolve() : new Promise((ok, no) => document.head.append(h('script', { src: 'jsqr.js', onload: ok, onerror: () => no(Error('jsqr')) })));
  async function scan(tell) {
    if (eye || busy) return;
    trouble = ''; denied = false; draw();
    const video = h('video', { muted: true, playsInline: true, autoplay: true }), hint = h('p', { textContent: L('Inquadra il QR mostrato dall’altro dispositivo.') });
    const me = eye = { stream: null, node: h('div', { className: 'syncscan' }, video, h('i'), h('div', {}, hint, h('button', { textContent: L('Annulla'), onclick: close }))) };
    me.node.setAttribute('role', 'dialog'); me.node.setAttribute('aria-label', L('Scansiona QR'));
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (eye !== me) return s.getTracks().forEach(t => t.stop());
      me.stream = s; video.srcObject = s;
      document.body.append(me.node); try { native.setExpanded(true); } catch {} // il tasto indietro ora chiude lo scanner
      s.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      await Promise.all([decoder(), video.play()]);
    } catch (e) {
      if (eye !== me) return;
      close();
      denied = e?.name === 'NotAllowedError';
      trouble = denied ? L('Bibus non può usare la fotocamera. Consentila nelle autorizzazioni dell’app e riprova.') : L('La fotocamera non si apre ({0}): scrivi il codice a mano.', e?.name || e);
      if (tell) { tell(trouble, denied); trouble = ''; denied = false; }
      return draw();
    }
    const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true }), N = c.width = c.height = 560;
    let turn = 0;
    const look = () => {
      if (eye !== me) return;
      if (video.videoWidth) {
        // a turno intero e sempre piu' ravvicinato, per i QR lontani
        const q = Math.min(video.videoWidth, video.videoHeight) * [1, .7, .45][turn++ % 3];
        x.drawImage(video, (video.videoWidth - q) / 2, (video.videoHeight - q) / 2, q, q, 0, 0, N, N);
        const r = jsQR(x.getImageData(0, 0, N, N).data, N, N, { inversionAttempts: 'dontInvert' });
        const m = r?.data && /^BIBUS([:+])([0-9A-Z]{8,12})$/.exec(r.data.trim().toUpperCase());
        if (m?.[1] === '+') { close(); return Share.take(m[2]); } // l'invito a una playlist
        if (m) { close(); typed = m[2].match(/.{1,4}/g).join('-'); if (tell) api.open(); return join(); }
        if (r?.data) hint.textContent = L('Questo QR non è di Bibus.');
      }
      setTimeout(look, 60);
    };
    look();
  }
  function close() {
    const e = eye; eye = null;
    if (!e) return;
    e.stream?.getTracks().forEach(t => t.stop());
    if (e.node.isConnected) { e.node.remove(); reach(); }
  }
  // fuori dall'app la fotocamera si spegne
  document.addEventListener('visibilitychange', () => { if (document.hidden && eye?.stream) close(); });

  // sempre nero su bianco, con il suo margine: cosi' si legge con qualsiasi tema
  function picture(rows = qr) {
    const n = rows.length, d = rows.map((r, y) => [...r].map((c, x) => c === '1' ? `M${x + 4} ${y + 4}h1v1h-1z` : '').join('')).join('');
    return h('div', { className: 'syncqr', innerHTML: `<svg viewBox="0 0 ${n + 8} ${n + 8}" role="img" aria-label="QR" shape-rendering="crispEdges"><path d="${d}"/></svg>` });
  }
  function stop() { code = ''; clearTimeout(timer); invoke('sync_stop').catch(() => {}); draw(); }

  function draw() {
    if (!node) return;
    const say = (t, cls = 'dim') => h('p', { className: cls, textContent: t });
    if (code) return node.replaceChildren(
      say(L('Sull’altro dispositivo apri Personalizza → Sync. Dal telefono scansiona il QR, da un PC scrivi il codice:'), ''),
      qr.length ? picture() : '',
      h('output', { className: 'synccode', textContent: code.match(/.{1,4}/g).join('-') }),
      h('p', { className: 'dim codetime', textContent: left() }),
      h('div', { className: 'line' }, h('button', { textContent: L('Annulla'), onclick: stop })));
    const was = last();
    const box = h('input', { type: 'text', className: 'syncin', value: typed, placeholder: 'XXXX-XXXX', autocomplete: 'off', spellcheck: false, maxLength: 20, disabled: busy });
    box.setAttribute('autocapitalize', 'characters'); box.setAttribute('aria-label', L('Codice dell’altro dispositivo'));
    box.oninput = () => (typed = box.value);
    box.onkeydown = e => { if (e.key === 'Enter') join(); }; // con le graffe: restituire false annullerebbe ogni altro tasto
    node.replaceChildren(...[
      say(L('Unisce preferiti, playlist, artisti, album, temi salvati e ascolti con un altro dispositivo. Servono Bibus aperto su entrambi e la stessa rete Wi-Fi.')),
      h('div', { className: 'line' }, h('button', { className: 'primary', textContent: L('Mostra QR e codice'), onclick: show, disabled: busy }), native && navigator.mediaDevices && h('button', { textContent: L('Scansiona QR'), onclick: () => scan(), disabled: busy })),
      h('div', { className: 'line' }, box, h('button', { textContent: busy ? L('Un attimo…') : L('Usa il codice'), onclick: join, disabled: busy })),
      trouble && h('p', { className: 'syncbad', role: 'alert', textContent: trouble }),
      denied && native.appSettings && h('div', { className: 'line' }, h('button', { textContent: L('Apri le autorizzazioni'), onclick: () => native.appSettings() })),
      result ? say(summary(result), '') : was && say(L('Ultima volta: con {0}, {1}.', was.peer, new Date(was.at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }))),
    ].filter(Boolean));
  }
  const api = {
    scan, picture,
    box() { node = h('div', { id: 'syncbox' }); draw(); return node; },
    scanning: () => !!eye, closeScan: close,
    lan(ok) { asked?.(ok === true); },
    open() { go('settings'); const c = $('content'), f = $('syncbox')?.closest('fieldset'); if (f) c.scrollTop += f.getBoundingClientRect().top - c.getBoundingClientRect().top - 8; },
  };
  return api;
})();
