mod download;
mod library;
mod server;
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

#[derive(Serialize, Deserialize, Clone, Default)]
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
}
pub type Shared = Arc<App>;

#[derive(Serialize)]
struct Boot {
    base: String,
    token: String,
    settings: Settings,
    config_path: String,
}

#[tauri::command]
fn boot(s: State<Shared>) -> Boot {
    Boot {
        base: s.base.clone(),
        token: s.token.clone(),
        settings: s.settings.lock().unwrap().clone(),
        config_path: s.file.display().to_string(),
    }
}

#[tauri::command]
fn save_settings(s: State<Shared>, settings: Settings) -> Result<(), String> {
    let mut current = s.settings.lock().unwrap();
    if current.quality != settings.quality || current.cookies != settings.cookies {
        s.streams.lock().unwrap().clear();
    }
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    let tmp = s.file.with_extension("tmp");
    std::fs::write(&tmp, json).and_then(|_| std::fs::rename(&tmp, &s.file)).map_err(|e| e.to_string())?;
    *current = settings;
    Ok(())
}

#[tauri::command]
async fn scan_library(s: State<'_, Shared>) -> Result<Vec<Track>, String> {
    let dirs = s.settings.lock().unwrap().folders.clone();
    tauri::async_runtime::spawn_blocking(move || library::scan(&dirs))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn search(s: State<'_, Shared>, query: String) -> Result<Vec<Track>, String> {
    youtube::search(&s.rp, &query).await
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
async fn artist(s: State<'_, Shared>, name: String) -> Result<youtube::Profile, String> {
    youtube::artist(&s.rp, &name).await
}

/// Risolve lo stream e restituisce l'etichetta di qualità.
#[tauri::command]
async fn prepare(s: State<'_, Shared>, id: String, again: Option<bool>) -> Result<String, String> {
    let (quality, cookies) = {
        let c = s.settings.lock().unwrap();
        (c.quality.clone(), c.cookies.clone())
    };
    let key = format!("{quality}|{cookies}");
    if again != Some(true) {
        let recent = s.fresh.lock().unwrap().get(&id).is_some_and(|(at, k)| at.elapsed().as_secs() < 3 * 3600 && *k == key);
        if let Some(st) = s.streams.lock().unwrap().get(&id).filter(|_| recent) {
            return Ok(st.label.clone()); // gia' pronto: parte subito
        }
    }
    let stream = youtube::resolve(&s.rp, &s.http, &id, &quality, &cookies).await?;
    let label = stream.label.clone();
    s.fresh.lock().unwrap().insert(id.clone(), (std::time::Instant::now(), key));
    s.report.lock().unwrap().clear();
    s.streams.lock().unwrap().insert(id, stream);
    Ok(label)
}

/// Icona della finestra e della barra (su Android ci pensa il launcher, vedi BibusMedia.kt).
#[tauri::command]
fn set_icon(window: tauri::WebviewWindow, name: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let png: &[u8] = match name.as_str() {
            "chiara" => include_bytes!("../icons/app/chiara.png"),
            "scura_wings" => include_bytes!("../icons/app/scura_wings.png"),
            "chiara_wings" => include_bytes!("../icons/app/chiara_wings.png"),
            "ascii" => include_bytes!("../icons/app/ascii.png"),
            _ => include_bytes!("../icons/app/scura.png"),
        };
        let icon = tauri::image::Image::from_bytes(png).map_err(|e| e.to_string())?;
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
    // senza ffmpeg conviene l'AAC: l'm4a accetta tag e copertina così com'è
    let quality = if !ffmpeg { "aac" } else if quality == "low" { "max" } else { quality.as_str() };
    let stream = youtube::resolve(&s.rp, &s.http, &track.id, quality, &cookies).await?;
    let saved = download::save(&s.http, &stream, &s.downloads, &track, ffmpeg).await?;
    let mut settings = s.settings.lock().unwrap();
    if !settings.folders.iter().any(|f| s.downloads.starts_with(f)) {
        settings.folders.push(s.downloads.clone());
        let json = serde_json::to_string_pretty(&*settings).map_err(|e| e.to_string())?;
        std::fs::write(&s.file, json).map_err(|e| e.to_string())?;
    }
    Ok(saved)
}

fn random_token() -> String {
    (0..2).map(|_| format!("{:016x}", RandomState::new().build_hasher().finish())).collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&dir)?;
            let file = dir.join("settings.json");
            // prima l'app si chiamava Gabify: alla prima apertura ne riprendo le impostazioni
            if !file.exists() {
                let _ = std::fs::copy(dir.with_file_name("com.gabibbus.gabify").join("settings.json"), &file);
            }
            let mut settings: Settings = match std::fs::read_to_string(&file) {
                Ok(text) => serde_json::from_str(&text).unwrap_or_else(|_| {
                    // file modificato a mano e rotto: conservane una copia
                    let _ = std::fs::copy(&file, file.with_extension("json.bak"));
                    Settings::default()
                }),
                Err(_) => Settings {
                    folders: app.path().audio_dir().into_iter().collect(),
                    ..Default::default()
                },
            };
            if settings.quality.is_empty() {
                settings.quality = "max".into();
            }
            let cache = app.path().app_cache_dir()?;
            std::fs::create_dir_all(&cache)?;
            // su Android la cartella privata dell'app non richiede permessi
            #[cfg(desktop)]
            let downloads = app.path().audio_dir().or_else(|_| app.path().app_data_dir())?.join("Bibus");
            #[cfg(mobile)]
            let downloads = app.path().app_data_dir()?.join("Musica");
            let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
            listener.set_nonblocking(true)?;
            let state: Shared = Arc::new(App {
                settings: Mutex::new(settings),
                file,
                token: random_token(),
                base: format!("http://{}", listener.local_addr()?),
                rp: RustyPipe::builder().storage_dir(cache).build()?,
                http: reqwest::Client::builder().connect_timeout(std::time::Duration::from_secs(10)).build()?,
                streams: Mutex::new(HashMap::new()),
                fresh: Mutex::default(),
                report: Mutex::default(),
                downloads,
            });
            tauri::async_runtime::spawn(server::serve(state.clone(), listener));
            let warm = state.http.clone();
            tauri::async_runtime::spawn(async move { visionos::warm(&warm).await });
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![boot, save_settings, scan_library, search, radio, artist, search_artists, prepare, diagnose, download, set_icon])
        .run(tauri::generate_context!())
        .expect("errore nell'avvio di Bibus");
}
