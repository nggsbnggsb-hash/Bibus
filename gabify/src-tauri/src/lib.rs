#[cfg(target_os = "android")]
mod android;
mod core;
mod download;
mod backup;
mod heard;
mod library;
mod lyrics;
mod server;
mod share;
#[cfg(target_os = "linux")]
mod menu;
mod remux;
mod update;
mod sync;
mod import;
mod visionos;
mod youtube;

use rustypipe::client::RustyPipe;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    hash::{BuildHasher, Hasher, RandomState},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{Manager, State};

#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(default)]
pub struct Track {
    pub id: String,
    pub source: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: u32,
    pub cover: String,
    pub quality: String,
}

/// Le preferenze dell'interfaccia (`ui`) sono JSON libero, gestito dal frontend.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Settings {
    pub folders: Vec<PathBuf>,
    pub quality: String,
    pub cookies: String,
    pub ui: serde_json::Value,
    pub playlists: serde_json::Value,
}

pub struct App {
    settings: Mutex<Settings>,
    file: PathBuf,
    token: String,
    base: String,
    rp: RustyPipe,
    http: reqwest::Client,
    streams: Mutex<HashMap<String, youtube::Stream>>,
    /// quando e con quale qualita' e' stato risolto ogni flusso: gli URL valgono alcune ore
    fresh: Mutex<HashMap<String, (std::time::Instant, String)>>,
    report: Mutex<String>,
    downloads: PathBuf,
    cache: PathBuf,
    sync: Mutex<sync::Sync>,
    share: Mutex<share::Share>,
    update: Mutex<update::Status>,
    import: Mutex<import::Import>,
    heard: Mutex<Option<heard::Heard>>,
}
pub type Shared = Arc<App>;

#[derive(Serialize)]
struct Boot {
    base: String,
    token: String,
    settings: Settings,
    config_path: String,
    /// dove Bibus mette i brani scaricati
    downloads: PathBuf,
}

#[tauri::command]
fn boot(s: State<Shared>) -> Boot {
    s.sync.lock().unwrap().stale = false;
    Boot {
        base: s.base.clone(),
        token: s.token.clone(),
        settings: s.settings.lock().unwrap().clone(),
        config_path: s.file.display().to_string(),
        downloads: s.downloads.join(""),
    }
}

#[tauri::command]
fn save_settings(s: State<Shared>, mut settings: Settings) -> Result<(), String> {
    let mut current = s.settings.lock().unwrap();
    if s.sync.lock().unwrap().stale {
        // appena sincronizzato: la pagina non ha ancora visto le playlist nuove
        settings.playlists = current.playlists.clone();
        for k in ["saved", "artists", "albums", "shared"] {
            settings.ui[k] = current.ui[k].clone();
        }
    }
    if current.quality != settings.quality || current.cookies != settings.cookies {
        s.streams.lock().unwrap().clear();
    }
    write_settings(&s.file, &settings)?;
    *current = settings;
    Ok(())
}

#[tauri::command]
async fn scan_library(s: State<'_, Shared>) -> Result<Vec<Track>, String> {
    let s = s.inner().clone();
    tauri::async_runtime::spawn_blocking(move || s.scan())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn search(s: State<'_, Shared>, query: String) -> Result<Vec<Track>, String> {
    youtube::search_all(&s.rp, &query).await
}

#[tauri::command]
async fn radio(s: State<'_, Shared>, id: String) -> Result<Vec<Track>, String> {
    youtube::radio(&s.rp, &id).await
}

#[tauri::command]
async fn search_artists(s: State<'_, Shared>, query: String) -> Result<Vec<youtube::ArtistHit>, String> {
    youtube::search_artists(&s.rp, &query).await
}

#[tauri::command]
async fn artist(s: State<'_, Shared>, name: String, id: Option<String>, track: Option<String>) -> Result<youtube::Profile, String> {
    youtube::artist(&s.rp, &name, id, track).await
}

/// I brani che nel profilo non ci stanno.
#[tauri::command]
async fn artist_all(s: State<'_, Shared>, id: String, name: String, lists: Vec<String>) -> Result<Vec<Track>, String> {
    youtube::artist_all(&s.rp, &id, &name, lists).await
}

/// Tutti i dischi di un artista, dal piu' recente.
#[tauri::command]
async fn albums(s: State<'_, Shared>, id: String) -> Result<Vec<youtube::Album>, String> {
    youtube::albums(&s.rp, &id).await
}

#[tauri::command]
async fn album(s: State<'_, Shared>, id: String) -> Result<youtube::Album, String> {
    youtube::album(&s.rp, &id).await
}

#[tauri::command]
fn heard_add(s: State<Shared>, track: Track, plays: u32, secs: u32, month: String) {
    s.heard_add(&track, plays, secs, &month);
}

#[tauri::command]
fn heard(s: State<Shared>) -> Vec<heard::Row> {
    s.heard_rows()
}

/// Un'immagine scelta dall'utente per un CD o per il widget: resta in una cartella dell'app.
#[tauri::command]
fn art_save(s: State<Shared>, data: String) -> Result<String, String> {
    use base64::Engine;
    s.art_save(&base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?)
}

/// Prepara un file da salvare: tutto (`list` assente) o una playlist in CSV. Su PC chiede dove, su Android lo mette da parte
/// e ci pensa il ponte nativo.
#[tauri::command]
async fn export_file(app: tauri::AppHandle, s: State<'_, Shared>, list: Option<String>, name: String) -> Result<Option<String>, String> {
    let bytes = match &list {
        Some(l) => s.csv(l)?,
        None => s.backup()?,
    };
    #[cfg(desktop)]
    let path = {
        use tauri_plugin_dialog::DialogExt;
        let (tx, rx) = tokio::sync::oneshot::channel();
        let kind = if list.is_some() { ("CSV", "csv") } else { ("Bibus", "json") };
        app.dialog().file().set_file_name(&name).add_filter(kind.0, &[kind.1]).save_file(move |p| { let _ = tx.send(p); });
        match rx.await.ok().flatten().and_then(|p| p.into_path().ok()) {
            Some(p) => p,
            None => return Ok(None),
        }
    };
    #[cfg(mobile)]
    let path = {
        let _ = (&app, &name);
        s.cache.join(if list.is_some() { "esporta.csv" } else { "esporta.json" })
    };
    std::fs::write(&path, bytes).map_err(|e| format!("Non riesco a salvare il file. ({e})"))?;
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
fn backup_restore(s: State<Shared>, text: String) -> Result<backup::Restored, String> {
    s.restore(&text)
}

/// Risolve lo stream e restituisce l'etichetta di qualità.
#[tauri::command]
async fn prepare(s: State<'_, Shared>, id: String, again: Option<bool>) -> Result<String, String> {
    s.prepare(&id, again == Some(true)).await
}

#[tauri::command]
async fn lengths(s: State<'_, Shared>, lists: Vec<String>, ids: Vec<String>) -> Result<HashMap<String, u32>, String> {
    Ok(youtube::lengths(&s.rp, lists, ids).await)
}

#[tauri::command]
async fn lyrics(s: State<'_, Shared>, track: Track) -> Result<lyrics::Lyrics, String> {
    s.lyrics(track).await
}

#[cfg(desktop)]
fn app_icon(name: &str) -> (&'static str, &'static [u8]) {
    match name {
        "chiara" => ("chiara", include_bytes!("../icons/app/chiara.png")),
        "scura_wings" => ("scura_wings", include_bytes!("../icons/app/scura_wings.png")),
        "chiara_wings" => ("chiara_wings", include_bytes!("../icons/app/chiara_wings.png")),
        "ascii" => ("ascii", include_bytes!("../icons/app/ascii.png")),
        _ => ("scura", include_bytes!("../icons/app/scura.png")),
    }
}

/// Icona della finestra e della barra (su Android ci pensa il launcher, vedi BibusMedia.kt).
#[tauri::command]
fn set_icon(window: tauri::WebviewWindow, name: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let choice = app_icon(&name);
        #[cfg(target_os = "linux")]
        menu::icon(choice);
        let icon = tauri::image::Image::from_bytes(choice.1).map_err(|e| e.to_string())?;
        window.set_icon(icon).map_err(|e| e.to_string())?;
    }
    #[cfg(mobile)]
    let _ = (window, name);
    Ok(())
}

/// Spiega l'ultimo errore di riproduzione YouTube.
#[tauri::command]
fn diagnose(s: State<Shared>) -> String {
    s.report.lock().unwrap().trim().to_string()
}

/// Scarica un brano e aggiunge la cartella dei download alla libreria.
#[tauri::command]
async fn download(s: State<'_, Shared>, track: Track) -> Result<Track, String> {
    let (quality, cookies) = {
        let c = s.settings.lock().unwrap();
        (c.quality.clone(), c.cookies.clone())
    };
    let ffmpeg = download::ffmpeg_available().await;
    let quality = if quality == "low" { "max" } else { quality.as_str() };
    let stream = youtube::resolve(&s.rp, &s.http, &track.id, quality, &cookies).await?;
    let saved = match download::save(&s.http, &stream, &s.downloads, &track, ffmpeg).await {
        // di riserva l'AAC, che non va convertito
        Err(_) if !ffmpeg && stream.label.starts_with("OPUS") => {
            let stream = youtube::resolve(&s.rp, &s.http, &track.id, "aac", &cookies).await?;
            download::save(&s.http, &stream, &s.downloads, &track, ffmpeg).await?
        }
        r => r?,
    };
    let mut settings = s.settings.lock().unwrap();
    if !settings.folders.iter().any(|f| s.downloads.starts_with(f)) {
        settings.folders.push(s.downloads.clone());
        write_settings(&s.file, &settings)?;
    }
    Ok(saved)
}

/// Elimina i file dal disco e restituisce quelli eliminati davvero.
#[tauri::command]
async fn delete_tracks(s: State<'_, Shared>, ids: Vec<String>) -> Result<Vec<String>, String> {
    let s = s.inner().clone();
    tauri::async_runtime::spawn_blocking(move || s.delete(ids)).await.map_err(|e| e.to_string())
}

fn device_name(name: String) -> String {
    let own = std::env::var("COMPUTERNAME").ok().or_else(|| std::fs::read_to_string("/etc/hostname").ok()).map(|n| n.trim().to_string());
    [Some(name), own].into_iter().flatten().find(|n| !n.is_empty()).unwrap_or_else(|| "PC".into())
}

#[tauri::command]
async fn sync_host(s: State<'_, Shared>, name: String) -> Result<sync::Invite, String> {
    sync::host(s.inner().clone(), device_name(name)).await
}

#[tauri::command]
async fn sync_join(s: State<'_, Shared>, name: String, code: String) -> Result<sync::Outcome, String> {
    sync::join(s.inner().clone(), device_name(name), &code).await
}

#[tauri::command]
fn sync_status(s: State<Shared>) -> sync::Status {
    s.sync_status()
}

#[tauri::command]
fn sync_stop(s: State<Shared>) {
    s.sync_stop();
}

#[tauri::command]
fn share_info(s: State<Shared>) -> std::collections::BTreeMap<String, share::Info> {
    s.share_info()
}

#[tauri::command]
fn share_invite(s: State<Shared>, list: String, name: String) -> Result<share::Invite, String> {
    share::invite(s.inner().clone(), list, name)
}

#[tauri::command]
fn share_join(s: State<Shared>, code: String, name: String) -> Result<(), String> {
    share::join(s.inner().clone(), &code, name)
}

#[tauri::command]
fn share_update(s: State<Shared>, list: String, name: String) {
    share::update(s.inner().clone(), list, name)
}

#[tauri::command]
fn share_status(s: State<Shared>) -> share::Status {
    s.share_status()
}

#[tauri::command]
fn share_stop(s: State<Shared>) {
    s.share_stop();
}

#[tauri::command]
fn share_forget(s: State<Shared>, list: String) -> Result<(), String> {
    s.share_forget(&list)
}

#[tauri::command]
fn version() -> &'static str {
    update::VERSION
}

#[tauri::command]
fn update_start(s: State<Shared>) {
    update::start(s.inner().clone());
}

#[tauri::command]
fn update_status(s: State<Shared>) -> update::Status {
    s.update.lock().unwrap().clone()
}

/// Solo su PC, ad aggiornamento pronto: chiude e riapre con il programma nuovo.
#[tauri::command]
fn update_restart(app: tauri::AppHandle, s: State<Shared>) -> Result<(), String> {
    let update::Status::Ready { path, .. } = s.update.lock().unwrap().clone() else { return Ok(()) };
    std::process::Command::new(path).spawn().map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn import_read(s: State<'_, Shared>, files: Vec<(String, String)>) -> Result<Vec<import::Found>, String> {
    use base64::Engine;
    let files = files.into_iter().map(|(n, d)| Ok((n, base64::engine::general_purpose::STANDARD.decode(d).map_err(|e| e.to_string())?))).collect::<Result<_, String>>()?;
    import::load(s.inner(), files)
}

#[tauri::command]
async fn import_start(s: State<'_, Shared>, picks: Vec<(usize, String)>) -> Result<(), String> {
    import::start(s.inner().clone(), picks)
}

#[tauri::command]
fn import_news(s: State<Shared>) -> import::News {
    import::news(s.inner())
}

#[tauri::command]
fn import_stop(s: State<Shared>) {
    import::stop(s.inner());
}

/// Apre Exportify nel browser del PC (sul telefono ci pensa Android).
#[tauri::command]
fn open_exportify() -> Result<(), String> {
    #[cfg(desktop)]
    {
        let url = "https://exportify.net";
        let (cmd, args): (&str, Vec<&str>) = if cfg!(windows) { ("rundll32", vec!["url.dll,FileProtocolHandler", url]) } else if cfg!(target_os = "macos") { ("open", vec![url]) } else { ("xdg-open", vec![url]) };
        std::process::Command::new(cmd).args(args).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Scrittura atomica: un'interruzione a meta' non rovina le impostazioni.
fn write_settings(file: &std::path::Path, settings: &Settings) -> Result<(), String> {
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, json).and_then(|_| std::fs::rename(&tmp, file)).map_err(|e| e.to_string())
}

fn random_token() -> String {
    (0..2).map(|_| format!("{:016x}", RandomState::new().build_hasher().finish())).collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    menu::start(app_icon("scura"));
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let paths = app.path();
            // su Android la cartella privata dell'app non richiede permessi
            #[cfg(desktop)]
            let downloads = paths.audio_dir().or_else(|_| paths.app_data_dir())?.join("Bibus");
            #[cfg(mobile)]
            let downloads = paths.app_data_dir()?.join("Musica");
            let state = core::start(core::Dirs {
                config: paths.app_config_dir()?,
                cache: paths.app_cache_dir()?,
                downloads,
                music: paths.audio_dir().ok(),
            })?;
            update::clean(&state);
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![boot, save_settings, scan_library, search, radio, artist, search_artists, prepare, diagnose, download, delete_tracks, artist_all, albums, album, heard, heard_add, art_save, export_file, backup_restore, set_icon, sync_host, sync_join, sync_status, sync_stop, import_read, import_start, import_news, import_stop, open_exportify, lyrics, lengths, share_info, share_invite, share_join, share_update, share_status, share_stop, share_forget, version, update_start, update_status, update_restart])
        .run(tauri::generate_context!())
        .expect("errore nell'avvio di Bibus");
}
