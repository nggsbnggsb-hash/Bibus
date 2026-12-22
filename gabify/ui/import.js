'use strict';
/* Importa da Spotify: si sceglie il file, si spuntano le playlist, poi src-tauri/src/import.rs cerca i brani su YouTube Music. */
const Import = (() => {
  let found = null, on = false, info = null, trouble = '', timer, node, report = null, busy = false;
  const save64 = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1] || ''); r.onerror = () => no(L('Non riesco a leggere il file.')); r.readAsDataURL(f); });
  const songs = n => n === 1 ? L('1 brano') : L('{0} brani', n);

  async function read(files) {
    if (!files.length) return;
    busy = true; trouble = ''; report = null; draw();
    try {
      if ([...files].some(f => f.size > 60e6)) throw L('Il file è troppo grande.');
      found = (await invoke('import_read', { files: await Promise.all([...files].map(async f => [f.name, await save64(f)])) })).map(x => ({ ...x, on: true, title: x.name }));
    } catch (e) { trouble = rustText(e); }
    busy = false; draw();
  }
  async function start() {
    const picks = found.map((x, i) => [i, x.name === 'Preferiti' ? x.name : x.title, x.on]).filter(x => x[2]).map(x => x.slice(0, 2));
    trouble = '';
    try { await invoke('import_start', { picks }); on = true; report = { lists: 0, songs: 0, missing: [] }; watch(); } catch (e) { trouble = rustText(e); }
    draw();
  }
  /** Una playlist pronta: si aggiunge a quella con lo stesso nome, senza doppioni. */
  function add(r) {
    const old = settings.playlists[r.name] || [], have = new Set(old.map(t => t.id));
    const fresh = r.tracks.filter(t => !have.has(t.id));
    // nei preferiti il piu' recente sta in fondo, Spotify li da' al contrario
    settings.playlists[r.name] = r.name === 'Preferiti' ? [...fresh.reverse(), ...old] : [...old, ...fresh];
    report.lists++; report.songs += r.tracks.length; report.missing.push(...r.missing);
  }
  async function watch() {
    clearTimeout(timer);
    let n; try { n = await invoke('import_news'); } catch { n = null; }
    if (n) {
      info = n.status;
      if (n.ready.length) { report ||= { lists: 0, songs: 0, missing: [] }; n.ready.forEach(add); save(); engine?.n.likes(); if (view !== 'settings') render(); }
      if (!info.running && on) { on = false; found = null; trouble = info.error ? rustText(info.error) : ''; draw(); if (view !== 'settings') toast(trouble || summary()); return; }
    }
    if (on) { bar(); timer = setTimeout(watch, 700); }
  }
  const summary = () => report.lists === 1 ? L('Importata 1 playlist, {0}.', songs(report.songs)) : L('Importate {0} playlist, {1}.', report.lists, songs(report.songs));
  function bar() {
    const b = node?.querySelector('.impbar'); if (!b || !info) return;
    b.style.setProperty('--p', (info.total ? info.done / info.total * 100 : 0) + '%');
    node.querySelector('.impnow').textContent = L('{0} di {1}', info.done, info.total) + (info.now ? ' · ' + (info.now === 'Preferiti' ? L('Preferiti') : info.now) : '');
  }
  function stop() { on = false; clearTimeout(timer); invoke('import_stop').catch(() => {}); found = null; draw(); }
  function site() { if (native?.exportify) native.exportify(); else invoke('open_exportify').catch(toast); }

  function draw() {
    if (!node) return;
    const say = (t, cls = 'dim') => h('p', { className: cls, textContent: t }), line = (...k) => h('div', { className: 'line' }, ...k);
    if (on) {
      node.replaceChildren(say(L('Cerco i brani su YouTube Music. Tieni Bibus aperto finché non finisce.'), ''), h('div', { className: 'impbar', role: 'progressbar' }), say('', 'dim impnow'), line(h('button', { textContent: L('Annulla'), onclick: stop })));
      return bar();
    }
    const file = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { read(file.files); file.value = ''; } });
    if (!PHONE) file.accept = '.zip,.csv,.json'; // su Android il filtro nasconde anche i file giusti
    if (found) {
      const n = () => found.filter(x => x.on).reduce((a, x) => a + x.count, 0);
      const go = h('button', { className: 'primary', onclick: start }), tell = () => { go.textContent = L('Importa {0}', songs(n())); go.disabled = !n(); };
      tell();
      return node.replaceChildren(...[
        say(L('Scegli cosa importare. Tocca un nome per cambiarlo.')),
        h('div', { className: 'implist' }, ...found.map(x => {
          const c = h('input', { type: 'checkbox', checked: x.on, onchange: () => { x.on = c.checked; tell(); } }); c.setAttribute('aria-label', x.name);
          const t = x.name === 'Preferiti' ? h('b', { textContent: L('Preferiti') }) : h('input', { type: 'text', value: x.title, maxLength: 80, oninput: () => { x.title = t.value; } });
          return h('div', { className: 'improw' }, c, t, h('span', { className: 'dim', textContent: songs(x.count) }));
        })),
        line(go, h('button', { textContent: L('Annulla'), onclick: () => { found = null; draw(); } })),
        trouble && h('p', { className: 'syncbad', role: 'alert', textContent: trouble }),
      ].filter(Boolean));
    }
    node.replaceChildren(...[
      h('ol', { className: 'impsteps' }, ...[L('Apri Exportify ed entra con Spotify.'), L('Premi “Export All”: scarica uno ZIP con tutte le playlist, anche quelle private.'), L('Torna qui e scegli il file, senza estrarlo.')].map(t => h('li', { textContent: t }))),
      line(h('button', { textContent: L('Apri Exportify'), onclick: site }), h('button', { className: 'primary', textContent: busy ? L('Un attimo…') : L('Scegli il file'), disabled: busy, onclick: () => file.click() }), file),
      trouble && h('p', { className: 'syncbad', role: 'alert', textContent: trouble }),
      report && report.lists > 0 && say(summary(), ''),
      report?.missing.length > 0 && h('details', {}, h('summary', { textContent: report.missing.length === 1 ? L('1 brano non trovato') : L('{0} brani non trovati', report.missing.length) }), h('ul', { className: 'impmiss' }, ...report.missing.map(m => h('li', {}, h('button', { textContent: m, title: L('Cerca'), onclick: () => { go('search'); $('query').value = m; $('query').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); } }))))),
      say(L('Va bene anche il file “Scarica i tuoi dati” di Spotify, o il CSV di TuneMyMusic.')),
    ].filter(Boolean));
  }
  return {
    box() { node = h('div', { id: 'importbox' }); draw(); if (on) watch(); return node; },
    open() { go('settings'); const c = $('content'), f = $('importbox')?.closest('fieldset'); if (f) c.scrollTop += f.getBoundingClientRect().top - c.getBoundingClientRect().top - 8; },
  };
})();
