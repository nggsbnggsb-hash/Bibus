'use strict';
/* Sync: un dispositivo mostra il codice, l'altro lo scrive. Il lavoro vero e' in src-tauri/src/sync.rs. */
const Sync = (() => {
  let code = '', until = 0, busy = false, typed = '', timer, node, result = null, trouble = '', denied = false, asked = null;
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
    ui.saved = s.ui?.saved || {};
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
    try { await allowed(); await flush(); const r = await invoke('sync_host', { name: name() }); code = r.code; until = Date.now() + r.seconds * 1000; watch(); } catch (e) { trouble = rustText(e); }
    busy = false; draw();
  }
  async function join() {
    if (busy || !typed.trim()) return; busy = true; trouble = ''; result = null; draw();
    try { await allowed(); await flush(); const o = await invoke('sync_join', { name: name(), code: typed }); busy = false; return await done(o); } catch (e) { trouble = rustText(e); }
    busy = false; draw();
  }
  function stop() { code = ''; clearTimeout(timer); invoke('sync_stop').catch(() => {}); draw(); }

  function draw() {
    if (!node) return;
    const say = (t, cls = 'dim') => h('p', { className: cls, textContent: t });
    if (code) return node.replaceChildren(
      say(L('Sull’altro dispositivo apri Personalizza → Sync e scrivi:'), ''),
      h('output', { className: 'synccode', textContent: code.match(/.{1,4}/g).join('-') }),
      h('p', { className: 'dim codetime', textContent: left() }),
      h('div', { className: 'line' }, h('button', { textContent: L('Annulla'), onclick: stop })));
    const was = last();
    const box = h('input', { type: 'text', className: 'syncin', value: typed, placeholder: 'XXXX-XXXX', autocomplete: 'off', spellcheck: false, maxLength: 20, disabled: busy });
    box.setAttribute('autocapitalize', 'characters'); box.setAttribute('aria-label', L('Codice dell’altro dispositivo'));
    box.oninput = () => (typed = box.value);
    box.onkeydown = e => { if (e.key === 'Enter') join(); }; // con le graffe: restituire false annullerebbe ogni altro tasto
    node.replaceChildren(...[
      say(L('Unisce preferiti, playlist e temi salvati con un altro dispositivo. Servono Bibus aperto su entrambi e la stessa rete Wi-Fi.')),
      h('div', { className: 'line' }, h('button', { className: 'primary', textContent: L('Mostra un codice'), onclick: show, disabled: busy })),
      h('div', { className: 'line' }, box, h('button', { textContent: busy ? L('Un attimo…') : L('Usa il codice'), onclick: join, disabled: busy })),
      trouble && h('p', { className: 'syncbad', role: 'alert', textContent: trouble }),
      denied && native.appSettings && h('div', { className: 'line' }, h('button', { textContent: L('Apri le autorizzazioni'), onclick: () => native.appSettings() })),
      result ? say(summary(result), '') : was && say(L('Ultima volta: con {0}, {1}.', was.peer, new Date(was.at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }))),
    ].filter(Boolean));
  }
  return {
    box() { node = h('div', { id: 'syncbox' }); draw(); return node; },
    lan(ok) { asked?.(ok === true); },
    open() { go('settings'); const c = $('content'), f = $('syncbox')?.closest('fieldset'); if (f) c.scrollTop += f.getBoundingClientRect().top - c.getBoundingClientRect().top - 8; },
  };
})();
