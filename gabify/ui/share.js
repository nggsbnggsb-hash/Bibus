'use strict';
/* Playlist in comune con un'altra persona. Il collegamento e' in src-tauri/src/share.rs.
   Prima volta un codice; poi basta che premano Aggiorna tutti e due. */
const Share = (() => {
  let info = {}, mode = null, state = null, typed = '', trouble = '', denied = false, timer, starting = false;
  // mode: { kind: 'join' } | { kind: 'invite', list, code, qr, until } | { kind: 'update', list }
  const LIVE = () => state?.state === 'waiting';
  const pretty = c => c.match(/.{1,4}/g).join('-');
  const who = p => p || L('l’altra persona');
  const refresh = async () => { try { info = await invoke('share_info') || {}; } catch { info = {}; } };
  const flush = () => { clearTimeout(saveTimer); return invoke('save_settings', { settings }); };
  const paint = () => { if (view === 'playlists') render(); };

  function summary(o) {
    const n = [o.added && L(o.added === 1 ? '1 brano aggiunto' : '{0} brani aggiunti', o.added), o.removed && L(o.removed === 1 ? '1 brano tolto' : '{0} brani tolti', o.removed)].filter(Boolean).join(', ');
    return L('«{0}» è in pari con {1}.', o.list, who(o.peer)) + ' ' + (n ? L('Qui: {0}.', n) : L('Qui era già tutto a posto.')) + (o.local ? ' ' + L('{0} file solo locali restano qui.', o.local) : '');
  }
  async function done(o) {
    const s = (await invoke('boot')).settings;
    settings.playlists = s.playlists; settings.playlists.Preferiti ??= []; ui.shared = s.ui?.shared || {};
    await refresh();
    const joined = mode?.kind === 'join'; mode = null; state = null; typed = '';
    if (joined && view === 'playlists') openList = o.list;
    paint(); toast(summary(o));
  }
  async function watch() {
    clearTimeout(timer);
    if (!mode) return;
    let s; try { s = await invoke('share_status'); } catch { s = null; }
    if (!mode || starting) return;
    const was = state; state = s;
    if (s?.state === 'done') return done(s);
    if (s?.state === 'failed') {
      trouble = rustText(s.error); state = null;
      if (mode.kind !== 'join') mode = { ...mode, code: '', over: true };
      if (view !== 'playlists') toast(trouble);
      return paint();
    }
    if (was?.online !== s?.online || was?.met !== s?.met) say();
    timer = setTimeout(watch, 600);
  }
  async function begin(call) {
    if (starting) return;
    starting = true; trouble = ''; denied = false; paint();
    try { await flush(); await call(); state = { state: 'waiting' }; } catch (e) { trouble = rustText(e); state = null; if (mode && mode.kind !== 'join') mode.over = true; }
    starting = false; paint(); if (state) watch();
  }
  const nick = () => ui.nick || '';
  function invite(list, sure) {
    mode = { kind: 'invite', list, ask: !sure && !nick() };
    trouble = '';
    if (mode.ask) return paint();
    begin(async () => { const r = await invoke('share_invite', { list, name: nick() }); Object.assign(mode, { code: r.code, qr: r.qr, until: Date.now() + r.seconds * 1000 }); });
  }
  function update(list) { mode = { kind: 'update', list }; begin(() => invoke('share_update', { list, name: nick() })); }
  function enter() { if (typed.trim() && !LIVE()) begin(() => invoke('share_join', { code: typed, name: nick() })); }
  function stop() { mode = null; state = null; trouble = ''; clearTimeout(timer); invoke('share_stop').catch(() => {}); paint(); }

  /* ---------- disegno ---------- */
  function message() {
    if (!LIVE()) return '';
    if (state.met) return L('Trovati! Unisco le playlist…');
    if (!state.online) return L('Mi collego…');
    if (mode.kind === 'invite') return L('Pronto. Aspetto l’altra persona…');
    if (mode.kind === 'join') return L('Cerco l’altra persona…');
    return L('Aspetto che anche {0} prema Aggiorna…', who(info[mode.list]?.peer));
  }
  const say = () => { const p = document.querySelector('.sharebox .sharenow span'); if (p) p.textContent = message(); };
  const line = (...k) => h('div', { className: 'line' }, ...k.filter(Boolean));
  const text = (t, cls = 'dim') => h('p', { className: cls, textContent: t });
  function nickField(next) {
    const i = h('input', { type: 'text', value: nick(), maxLength: 30, placeholder: L('Il tuo nome'), oninput: () => { ui.nick = i.value.trim(); save(); } });
    i.dataset.keep = 'nick'; i.setAttribute('aria-label', L('Il tuo nome')); i.onkeydown = e => { if (e.key === 'Enter') next(); };
    return i;
  }
  const working = () => { const p = text('', 'sharenow'); p.setAttribute('role', 'status'); p.append(h('i'), h('span', { textContent: message() })); return p; };
  const cancel = () => h('button', { textContent: L('Annulla'), onclick: stop });
  function send() {
    const t = L('Ti condivido la playlist «{0}» su Bibus. Aprilo, vai in Playlist, premi “Entra con un codice” e incolla questo messaggio: {1}', mode.list, pretty(mode.code));
    if (native?.share) return native.share(t);
    const a = h('textarea', { value: t }); document.body.append(a); a.select();
    const ok = document.execCommand('copy'); a.remove();
    toast(ok ? L('Copiato: incollalo in un messaggio all’altra persona.') : t);
  }
  function box() {
    const b = h('section', { className: 'sharebox' }), bad = trouble && h('p', { className: 'syncbad', role: 'alert', textContent: trouble }), add = (...k) => b.append(...k.filter(Boolean));
    if (mode?.kind === 'join') {
      if (LIVE() || starting) add(working(), line(cancel()));
      else {
        const c = h('input', { type: 'text', className: 'sharein', value: typed, placeholder: L('Incolla qui il codice o il messaggio'), autocomplete: 'off', spellcheck: false, oninput: () => { typed = c.value; } });
        c.dataset.keep = 'codice'; c.setAttribute('aria-label', L('Codice')); c.onkeydown = e => { if (e.key === 'Enter') enter(); };
        add(text(L('Entra nella playlist di un’altra persona: ne avrai una copia tua, che potrete aggiornare insieme.'), ''), line(nickField(enter)),
          line(c, h('button', { className: 'primary', textContent: L('Entra'), onclick: enter }), cancel(), native && navigator.mediaDevices && h('button', { textContent: L('Scansiona QR'), onclick: () => Sync.scan((t, d) => { trouble = t; denied = d; paint(); }) })),
          bad, denied && native?.appSettings && line(h('button', { textContent: L('Apri le autorizzazioni'), onclick: () => native.appSettings() })));
      }
      return b;
    }
    if (mode?.kind === 'invite') {
      if (mode.ask) {
        const next = () => invite(mode.list, true);
        add(text(L('Come ti chiami? Lo vede solo la persona che inviti.'), ''), line(nickField(next), h('button', { className: 'primary', textContent: L('Continua'), onclick: next }), cancel()));
      } else if (mode.code) add(
        text(L('Manda il codice all’altra persona e tieni Bibus aperto. Vale 15 minuti.'), ''),
        h('div', { className: 'shareway' }, Sync.picture(mode.qr), h('div', {}, h('output', { className: 'synccode', textContent: pretty(mode.code) }), line(h('button', { className: 'primary', textContent: native?.share ? L('Manda il codice') : L('Copia il messaggio'), onclick: send }), cancel()))), working());
      else if (mode.over) add(bad, line(h('button', { className: 'primary', textContent: L('Nuovo codice'), onclick: () => invite(mode.list, true) }), cancel()));
      else add(working(), line(cancel()));
      return b;
    }
    if (mode?.kind === 'update') {
      if (mode.over) add(bad, line(h('button', { className: 'primary', textContent: L('Riprova'), onclick: () => update(mode.list) }), h('button', { textContent: L('Nuovo codice'), onclick: () => invite(mode.list) }), cancel()));
      else add(working(), line(cancel()));
      return b;
    }
    const p = info[openList];
    b.classList.add('slim');
    add(text(L('In comune con {0}, aggiornata {1}.', who(p.peer), new Date(p.at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }))),
      h('button', { textContent: L('Smetti'), title: L('Smetti di condividere'), onclick: async e => {
        if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = L('Confermi?'); return; }
        await invoke('share_forget', { list: openList }).catch(toast); await refresh(); paint(); toast(L('Non più condivisa. La playlist resta a tutti e due.'));
      } }));
    return b;
  }
  return {
    load: refresh,
    /* il riquadro da mettere sopra la lista, se ce n'e' uno */
    top: () => (openList ? (mode && mode.list === openList) || (Object.hasOwn(info, openList) && !(mode?.list === openList)) : mode?.kind === 'join') ? box() : null,
    buttons: list => mode?.list === list ? [] : Object.hasOwn(info, list)
      ? [h('button', { className: 'primary', textContent: info[list].peer ? L('Aggiorna con {0}', info[list].peer) : L('Aggiorna'), onclick: () => update(list) }), h('button', { textContent: L('Nuovo invito'), onclick: () => invite(list) })]
      : [(() => { const b = h('button', { textContent: L('Condividi'), title: L('Condividi con un’altra persona'), onclick: () => invite(list) }); b.dataset.front = 1; return b; })()],
    joinButton: () => h('button', { textContent: L('Entra con un codice'), onclick: () => { if (LIVE()) invoke('share_stop'); mode = { kind: 'join' }; state = null; trouble = ''; paint(); } }),
    badge: n => Object.hasOwn(info, n) ? L('con {0}', who(info[n].peer)) : '',
    /* codice letto dal QR, da qualunque scanner */
    take(code) { mode = { kind: 'join' }; typed = pretty(code); state = null; if (view !== 'playlists' || openList) { go('playlists'); openList = null; } enter(); },
    async forget(n) { if (mode?.list === n) stop(); await invoke('share_forget', { list: n }).catch(() => {}); refresh(); },
  };
})();
