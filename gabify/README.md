# Bibus

Music player in Rust (Tauri 2): file locali + YouTube Music, completamente personalizzabile.

## Avvio su Arch Linux
    sudo pacman -S --needed rustup webkit2gtk-4.1 base-devel gst-plugins-base gst-plugins-good gst-libav yt-dlp
    rustup default stable
    cd gabify/src-tauri
    cargo run --release

## Avvio su Windows
Installa Rust (rustup.rs, con i Build Tools di Visual Studio) e `winget install yt-dlp`, poi `cargo run --release` in `src-tauri`.

## Android, orologio e file pronti
L'azione `build` di GitHub compila tutto: APK per telefono e orologio, programma per Linux e per Windows. I file pronti sono nelle
[release](https://github.com/nggsbnggsb-hash/bibus/releases/latest). Su Android funzionano YouTube Music e i brani scaricati; gli altri file del telefono non ancora.

## Qualità audio
- File locali: inviati senza ricodifica (FLAC, WAV, AIFF, ALAC/M4A, MP3, Opus, OGG; i formati riproducibili dipendono dalla webview).
  L'uscita passa dal mixer di sistema, che può ricampionare: non è bit-perfect esclusivo.
- YouTube Music: è lossy. Al massimo circa 160 kbps Opus, 256 kbps AAC con account Premium (campo cookies.txt, solo desktop).
- L'equalizzatore elabora l'audio; spento (e dopo un riavvio) non tocca nulla.

## Download
Il pulsante ↓ salva il brano in `Musica/Bibus` (su Android nella cartella privata dell'app) senza ricodificarlo,
con tag e copertina. Di solito si ottiene `.opus`; `.m4a` se in Personalizza hai scelto AAC.

## Personalizzazione
Temi, colori, font, dimensioni, posizione di menu e player, lista/griglia, scorciatoie, CSS libero, esporta/importa.
Tutto finisce in `settings.json` (il percorso è indicato in fondo a Personalizza).

## Limiti noti
- YouTube cambia spesso: se la riproduzione smette di funzionare aggiorna `yt-dlp`. Per l'audio si provano in ordine: client visionOS (come Metrolist), `yt-dlp` (solo desktop), `rustypipe`.
- Niente login YouTube.
- Usare YouTube Music fuori dalle app ufficiali va contro i suoi termini di servizio: solo uso personale.

## Mascotte
Gli occhi ai lati del nome sono la mascotte: cliccala per parlarle. In Personalizza scegli quale: Cherubino, Mercurio, Teschio, Gatto nero o la goccia (`ui/pets.js`, modelli 3D in `tools/mascotte/`). Con *Vibing* il suo umore segue lo spettro del brano (`ui/buddy.js`).
I testi dell'interfaccia sono in `ui/i18n.js` (italiano e inglese).

## Licenza
Copyright (C) 2026 Gabibbus. Il codice di Bibus è sotto [GPL-3.0](../LICENSE), come la libreria `rustypipe` che usa:
puoi usarlo, studiarlo, modificarlo e ridistribuirlo, ma le versioni che distribuisci devono restare aperte con la stessa licenza. Nessuna garanzia.
Le foto del tema Angel non sono coperte: i diritti restano dei loro autori.
