'use strict';
/* Versione e aggiornamenti, in cima a Personalizza. Si cerca solo quando si preme il simbolo (src-tauri/src/update.rs). */
const Update = (() => {
  let mine = '', state = { state: 'idle' }, note = '', opened = false, timer;
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.3-3.9L4 9"/><path d="M4 4v5h5"/><path d="M4 13a8 8 0 0 0 14.3 3.9L20 15"/><path d="M20 20v-5h-5"/></svg>';
  const busy = () => state.state === 'checking' || state.state === 'loading';
  const el = h('div', { className: 'updbox' });
  function text() {
    switch (state.state) {
      case 'checking': return L('Controllo…');
      case 'latest': return L('Hai già l’ultima versione.');
      case 'loading': return L('Scarico la {0}: {1}%', state.version, state.percent);
      case 'ready': return note || (native ? L('La {0} è pronta.', state.version) : L('La {0} è installata: riavvia per usarla.', state.version));
      case 'failed': return rustText(state.error);
      default: return '';
    }
  }
  function draw() {
    const b = h('button', { id: 'updBtn', className: busy() ? 'busy' : '', title: L('Cerca aggiornamenti'), innerHTML: ICON, disabled: busy(), onclick: start });
    b.setAttribute('aria-label', L('Cerca aggiornamenti'));
    const s = h('span', { className: 'dim', textContent: text() }); s.setAttribute('role', 'status');
    el.replaceChildren(...[h('b', { textContent: mine && L('Versione {0}', mine) }), state.state === 'ready' ? null : b, s,
      state.state === 'ready' && h('button', { className: 'primary', textContent: native ? L('Installa') : L('Riavvia'), onclick: finish })].filter(Boolean));
  }
  async function finish() {
    if (!native) {
      try { keep(); clearTimeout(saveTimer); await invoke('save_settings', { settings }); await invoke('update_restart'); } catch (e) { toast(rustText(e)); }
      return;
    }
    note = native.install(state.path) === 'allow' ? L('Consenti a Bibus di installare app, poi torna qui e premi Installa.') : '';
    draw();
  }
  async function watch() {
    clearTimeout(timer);
    try { state = await invoke('update_status') || state; } catch (e) { state = { state: 'failed', error: String(e) }; }
    draw();
    if (busy()) timer = setTimeout(watch, 400);
    else if (state.state === 'ready' && native && !opened) { opened = true; finish(); }
  }
  async function start() {
    if (busy()) return;
    state = { state: 'checking' }; draw();
    try { await invoke('update_start'); } catch {}
    watch();
  }
  return {
    box() {
      if (!mine) invoke('version').then(v => { mine = v || ''; draw(); }).catch(() => {});
      draw(); return el;
    },
  };
})();
