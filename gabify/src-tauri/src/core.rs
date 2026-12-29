//! Lo stato dell'app, unico per tutto il processo. Lo crea chi arriva prima: l'interfaccia Tauri
//! oppure, su Android, il servizio musicale (con Android Auto l'interfaccia puo' non esserci).
use crate::{library, server, visionos, youtube, App, Settings, Shared, Track};
use rustypipe::client::RustyPipe;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
};

static CORE: Mutex<Option<Shared>> = Mutex::new(None);

pub struct Dirs {
    pub config: PathBuf,
    pub cache: PathBuf,
    pub downloads: PathBuf,
    pub music: Option<PathBuf>,
}

pub fn start(dirs: Dirs) -> Result<Shared, String> {
    let mut slot = CORE.lock().unwrap();
    if let Some(s) = slot.as_ref() {
        return Ok(s.clone());
    }
    let e = |e: std::io::Error| e.to_string();
    std::fs::create_dir_all(&dirs.config).map_err(e)?;
    std::fs::create_dir_all(&dirs.cache).map_err(e)?;
    let file = dirs.config.join("settings.json");
    // prima l'app si chiamava Gabify: alla prima apertura ne riprendo le impostazioni
    if !file.exists() {
        let _ = std::fs::copy(dirs.config.with_file_name("com.gabibbus.gabify").join("settings.json"), &file);
    }
    let mut settings: Settings = match std::fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|_| {
            // file modificato a mano e rotto: conservane una copia
            let _ = std::fs::copy(&file, file.with_extension("json.bak"));
            Settings::default()
        }),
        Err(_) => Settings { folders: dirs.music.into_iter().collect(), ..Default::default() },
    };
    if settings.quality.is_empty() {
        settings.quality = "max".into();
    }
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(e)?;
    listener.set_nonblocking(true).map_err(e)?;
    let state: Shared = Arc::new(App {
        settings: Mutex::new(settings),
        file,
        token: crate::random_token(),
        base: format!("http://{}", listener.local_addr().map_err(e)?),
        rp: RustyPipe::builder().storage_dir(&dirs.cache).build().map_err(|e| e.to_string())?,
        http: reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(10))
            .build()
            .map_err(|e| e.to_string())?,
        streams: Mutex::new(HashMap::new()),
        fresh: Mutex::default(),
        report: Mutex::default(),
        downloads: dirs.downloads,
        cache: dirs.cache,
        sync: Mutex::default(),
        share: Mutex::default(),
        update: Mutex::default(),
        import: Mutex::default(),
        heard: Mutex::default(),
    });
    tauri::async_runtime::spawn(server::serve(state.clone(), listener));
    let warm = state.http.clone();
    tauri::async_runtime::spawn(async move { visionos::warm(&warm).await });
    *slot = Some(state.clone());
    Ok(state)
}

impl App {
    #[cfg(test)]
    pub fn bare(file: PathBuf, settings: Settings) -> Self {
        App {
            settings: Mutex::new(settings),
            file,
            token: String::new(),
            base: String::new(),
            rp: RustyPipe::builder().no_storage().build().unwrap(),
            http: reqwest::Client::new(),
            streams: Mutex::default(),
            fresh: Mutex::default(),
            report: Mutex::default(),
            downloads: PathBuf::new(),
            cache: PathBuf::new(),
            sync: Mutex::default(),
            share: Mutex::default(),
            update: Mutex::default(),
        import: Mutex::default(),
        heard: Mutex::default(),
        }
    }

    /// Risolve lo stream e restituisce l'etichetta di qualita'.
    pub async fn prepare(&self, id: &str, again: bool) -> Result<String, String> {
        let (quality, cookies) = {
            let c = self.settings.lock().unwrap();
            (c.quality.clone(), c.cookies.clone())
        };
        let key = format!("{quality}|{cookies}");
        if !again {
            let recent = self.fresh.lock().unwrap().get(id).is_some_and(|(at, k)| at.elapsed().as_secs() < 3 * 3600 && *k == key);
            if let Some(st) = self.streams.lock().unwrap().get(id).filter(|_| recent) {
                return Ok(st.label.clone()); // gia' pronto: parte subito
            }
        }
        let stream = youtube::resolve(&self.rp, &self.http, id, &quality, &cookies).await?;
        let label = stream.label.clone();
        self.fresh.lock().unwrap().insert(id.to_string(), (std::time::Instant::now(), key));
        self.report.lock().unwrap().clear();
        self.streams.lock().unwrap().insert(id.to_string(), stream);
        Ok(label)
    }

    pub fn scan(&self) -> Vec<Track> {
        let dirs = self.settings.lock().unwrap().folders.clone();
        library::scan(&dirs)
    }

    /// Solo file audio nella cartella dei brani scaricati; su Android anche nelle altre dell'app,
    /// su PC no: li' c'e' la musica dell'utente.
    pub fn delete(&self, ids: Vec<String>) -> Vec<String> {
        let mut roots = vec![self.downloads.clone()];
        if cfg!(target_os = "android") {
            roots.extend(self.settings.lock().unwrap().folders.clone());
        }
        let roots: Vec<_> = roots.iter().filter_map(|r| r.canonicalize().ok()).collect();
        ids.into_iter()
            .filter(|id| {
                // la cartella vera del file: niente ".." ne' collegamenti che portano fuori
                let p = std::path::Path::new(id);
                let dir = p.parent().and_then(|d| d.canonicalize().ok());
                library::is_audio(p) && dir.is_some_and(|d| roots.iter().any(|r| d.starts_with(r))) && std::fs::remove_file(p).is_ok()
            })
            .collect()
    }

    /// Il file di un brano gia' scaricato: il nome finisce con `[id]`.
    #[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
    pub fn downloaded(&self, id: &str) -> Option<PathBuf> {
        let mark = format!("[{id}].");
        std::fs::read_dir(&self.downloads).ok()?.filter_map(Result::ok).map(|e| e.path()).find(|p| {
            library::is_audio(p) && p.file_name().is_some_and(|n| n.to_string_lossy().contains(&mark))
        })
    }

    /// Mette o toglie un brano dai preferiti; restituisce lo stato nuovo.
    #[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
    pub fn like(&self, track: serde_json::Value) -> Result<bool, String> {
        let mut s = self.settings.lock().unwrap();
        if !s.playlists.is_object() {
            s.playlists = serde_json::json!({});
        }
        let list = s.playlists.as_object_mut().unwrap().entry("Preferiti").or_insert_with(|| serde_json::json!([]));
        let list = list.as_array_mut().ok_or("preferiti non validi")?;
        let before = list.len();
        list.retain(|t| t["id"] != track["id"]);
        let on = list.len() == before;
        if on {
            list.push(track);
        }
        crate::write_settings(&self.file, &s)?;
        Ok(on)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nucleo_senza_interfaccia() {
        let base = std::env::temp_dir().join(format!("bibus-core-{}", std::process::id()));
        let dirs = || Dirs { config: base.join("c"), cache: base.join("k"), downloads: base.join("d"), music: None };
        let a = start(dirs()).unwrap();
        let b = start(dirs()).unwrap();
        assert!(Arc::ptr_eq(&a, &b)); // uno solo per processo
        std::fs::create_dir_all(base.join("d")).unwrap();
        std::fs::write(base.join("d/Tizio - Brano [abcdefghijk].opus"), b"").unwrap();
        assert!(a.downloaded("abcdefghijk").is_some() && a.downloaded("zzzzzzzzzzz").is_none());
        let t = serde_json::json!({ "id": "abcdefghijk", "title": "Brano" });
        assert!(a.like(t.clone()).unwrap());
        assert!(std::fs::read_to_string(base.join("c/settings.json")).unwrap().contains("abcdefghijk"));
        assert!(!a.like(t).unwrap());
        // eliminare: solo i brani scaricati, e niente trucchi con i percorsi
        let (song, note, mine) = (base.join("d/Tizio - Brano [abcdefghijk].opus"), base.join("d/note.txt"), base.join("mia.flac"));
        std::fs::write(&note, b"").unwrap();
        std::fs::write(&mine, b"").unwrap();
        let id = |p: &std::path::Path| p.display().to_string();
        let gone = a.delete(vec![id(&song), id(&note), id(&mine), id(&base.join("d/../mia.flac")), id(&base.join("d/manca.opus"))]);
        assert_eq!(gone, [id(&song)]);
        assert!(!song.exists() && note.exists() && mine.exists() && a.downloaded("abcdefghijk").is_none());
        let _ = std::fs::remove_dir_all(base);
    }
}
