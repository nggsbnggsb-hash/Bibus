'use strict';
/* L'italiano e' la chiave: L('Libreria') resta cosi' oppure diventa l'inglese qui sotto.
   Titoli, artisti, album e nomi scelti dall'utente non passano mai da qui. */
const EN = {
  'Libreria': 'Library', 'Cerca': 'Search', 'Preferiti': 'Favorites', 'Coda': 'Queue', 'Personalizza': 'Customize',
  'Niente in riproduzione': 'Nothing playing', 'Carico…': 'Loading…', 'Errore': 'Error', 'Sconosciuto': 'Unknown',
  'Casuale': 'Shuffle', 'Precedente': 'Previous', 'Play/Pausa': 'Play/Pause', 'Successivo': 'Next', 'Ripeti': 'Repeat', 'Preferito': 'Favorite',
  'Posizione': 'Position', 'Volume': 'Volume', 'Chiudi': 'Close',
  'Niente da scaricare.': 'Nothing to download.', 'Scarico: {0} (in coda: {1})': 'Downloading: {0} (queued: {1})', 'Scaricato: {0}': 'Downloaded: {0}',
  'Impossibile riprodurre questo brano (codice {0}).': 'This track can’t be played (code {0}).',
  '{0} iscritti': '{0} subscribers', 'Artista': 'Artist', 'Carico il profilo…': 'Loading profile…', 'Profilo online non disponibile (solo i tuoi brani).': 'Online profile unavailable (your tracks only).',
  '▶ Riproduci tutto': '▶ Play all', '← Indietro': '← Back', '← Tutte': '← All',
  'Crea prima una playlist nella scheda Playlist.': 'Create a playlist first in the Playlist tab.', 'Scegli playlist…': 'Choose a playlist…', 'Aggiunto a {0}': 'Added to {0}', 'Annulla': 'Cancel',
  'Aggiungi a playlist': 'Add to playlist', 'Scaricato': 'Downloaded', 'Scarica': 'Download', 'Rimuovi': 'Remove', 'È il brano in riproduzione.': 'That track is playing right now.',
  'Riproduci dopo': 'Play next', 'Aggiunto alla coda': 'Added to queue', 'Titolo o artista, poi Invio': 'Title or artist, then Enter', 'Filtra…': 'Filter…',
  'Aggiungi cartella': 'Add folder', 'Riscansiona': 'Rescan', 'Elimina playlist': 'Delete playlist', 'Confermi?': 'Sure?', 'Nome nuova playlist': 'New playlist name', 'Nome vuoto o già usato.': 'Name is empty or already used.',
  'Crea': 'Create', 'Scarica tutti': 'Download all', '{0} brani': '{0} tracks', 'Cerco…': 'Searching…',
  'Nessun brano. Aggiungi una cartella con la tua musica.': 'No tracks yet. Add a folder with your music.', 'Nessun brano scaricato. Cerca una canzone e tocca la freccia per averla qui.': 'No downloaded tracks. Search for a song and tap the arrow to keep it here.',
  'Cerca un brano.': 'Search for a track.', 'Qui non c’è ancora nulla.': 'Nothing here yet.',
  'Lingua': 'Language', 'Temi': 'Themes', 'I tuoi temi': 'Your themes', 'Nome del tema': 'Theme name', 'Salva tema': 'Save theme', 'Scrivi un nome per il tema.': 'Type a name for the theme.',
  'Tema “{0}” salvato': 'Theme “{0}” saved', 'Tema “{0}” aggiornato': 'Theme “{0}” updated', 'Elimina {0}': 'Delete {0}', 'Elimina?': 'Delete?', 'Salva colori, font, forme, vetro e CSS come li vedi ora.': 'Saves colors, font, shapes, glass and CSS as you see them now.',
  'Viola': 'Violet', 'Chiaro': 'Light', 'Oceano': 'Ocean', 'Tramonto': 'Sunset',
  'Icona dell’app': 'App icon', 'Scura': 'Dark', 'Chiara': 'Light', 'Con la scritta': 'With lettering', 'Cambiandola l’app può chiudersi un attimo, e il launcher può spostarla.': 'Changing it may briefly close the app, and your launcher may move it.', 'Cambia l’icona della finestra. Quella del file resta la stessa.': 'Changes the window icon. The file’s own icon stays the same.',
  'Animazione d’avvio': 'Startup animation', 'Nessuna': 'None', 'Guarda': 'Preview', 'Scegli prima un’animazione.': 'Pick an animation first.',
  'Stile': 'Style', 'Pannelli di vetro che piegano ciò che ci passa sotto': 'Glass panels that bend what passes underneath', 'Superfici piene e colori presi dalla copertina': 'Solid surfaces and colors taken from the cover', 'Colori dalla copertina': 'Colors from the cover', 'Schermo a {0} Hz': 'Display at {0} Hz',
  'Vetro liquido': 'Liquid glass', 'Attivo': 'On', 'Rifrazione ai bordi': 'Edge refraction', 'Opacità del vetro': 'Frosting',
  'Colori': 'Colors', 'Sfondo': 'Background', 'Pannelli': 'Panels', 'Testo': 'Text', 'Accento': 'Accent', 'Sfocatura copertina': 'Cover blur',
  'Aspetto': 'Appearance', 'Dimensione testo': 'Text size', 'Arrotondamento': 'Roundness', 'Copertine': 'Covers', 'Vista': 'View', 'Lista': 'List', 'Griglia': 'Grid', 'Sinistra': 'Left', 'Destra': 'Right', 'In alto': 'Top', 'In basso': 'Bottom', 'Barra player': 'Player bar',
  'Mostra album': 'Show album', 'Mostra qualità': 'Show quality', 'Mostra copertine': 'Show covers',
  'Qualità YouTube': 'YouTube quality', 'Massima': 'Highest', 'Preferisci Opus': 'Prefer Opus', 'Preferisci AAC': 'Prefer AAC', 'Risparmio dati': 'Data saver', 'percorso, facoltativo': 'path, optional',
  'Radio automatica': 'Automatic radio', 'Equalizzatore': 'Equalizer', 'Piatto': 'Flat', 'Bassi': 'Bass', 'Voce': 'Voice', 'Brillante': 'Bright',
  'Con l’equalizzatore spento l’audio non viene elaborato. Dopo averlo spento, riavvia l’app per tornare al percorso diretto.': 'With the equalizer off, audio isn’t processed. After turning it off, restart the app to go back to the direct path.',
  'Con equalizzatore e Vibing spenti l’audio non viene elaborato e i file a 24 bit restano tali.': 'With equalizer and Vibing off, audio isn’t processed and 24-bit files stay 24-bit.',
  'Scorciatoie': 'Shortcuts', 'Premi un tasto…': 'Press a key…', 'Avanti 10s': 'Forward 10s', 'Indietro 10s': 'Back 10s',
  'CSS personalizzato (cambia qualsiasi cosa)': 'Custom CSS (change anything)', 'Cartelle musicali': 'Music folders', 'Una cartella per riga': 'One folder per line',
  'Esporta / importa aspetto': 'Export / import look', 'Esporta': 'Export', 'Importa': 'Import', 'Premi Esporta, oppure incolla qui un tema e premi Importa': 'Press Export, or paste a theme here and press Import', 'JSON non valido.': 'Invalid JSON.',
  'Ripristina predefiniti': 'Restore defaults', 'File di configurazione: {0}': 'Settings file: {0}',
  'Mascotte': 'Mascot', 'Mostra la mascotte': 'Show the mascot', 'Nome': 'Name', 'Vibing: segue l’umore della musica': 'Vibing: follows the music’s mood',
  'Con Vibing la mascotte ascolta lo spettro del brano e ne indovina l’umore. È una stima, non sempre ci prende.': 'With Vibing the mascot listens to the track’s spectrum and guesses its mood. It’s an estimate, so it can get it wrong.',
  'Chiama {0}': 'Call {0}', 'Nome della mascotte': 'Mascot’s name',
  // messaggi che arrivano da Rust
  'dimensione del brano sconosciuta': 'unknown track size', 'download interrotto': 'download interrupted', 'Artista non trovato': 'Artist not found', 'yt-dlp: tempo scaduto': 'yt-dlp: timed out', 'yt-dlp non avviabile': 'yt-dlp can’t start', 'yt-dlp: nessun URL': 'yt-dlp: no URL',
  'nessuno stream audio': 'no audio stream', 'il server audio risponde': 'the audio server replied', 'ID non valido': 'invalid ID', 'visitorData non ottenuto': 'couldn’t get visitorData', 'nessun formato audio diretto': 'no direct audio format',
  'il server audio di YouTube ha risposto': 'YouTube’s audio server replied', 'dimensione del flusso sconosciuta': 'unknown stream size',
};
const RUST = Object.keys(EN).slice(Object.keys(EN).indexOf('dimensione del brano sconosciuta'));
let lang = /^it/i.test(navigator.language) ? 'it' : 'en';
function L(key, ...args) {
  const s = lang === 'en' && Object.hasOwn(EN, key) ? EN[key] : key;
  return s.replace(/\{(\d)\}/g, (_, i) => args[i]);
}
const rustText = msg => lang === 'en' ? RUST.reduce((s, k) => s.replaceAll(k, EN[k]), String(msg)) : String(msg);
