//! Backup completo in un file, playlist in CSV, immagini scelte dall'utente.
use crate::{heard::Heard, App, Settings};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::Serialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::path::PathBuf;

const ART_LIMIT: usize = 3 << 20;

#[derive(Serialize, Debug)]
pub struct Restored {
    playlists: usize,
    tracks: usize,
}

pub fn mime(b: &[u8]) -> Option<&'static str> {
    match b {
        [0xFF, 0xD8, 0xFF, ..] => Some("image/jpeg"),
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

fn good_art(n: &str) -> bool {
    n.len() == 24 && n.bytes().all(|b| b.is_ascii_hexdigit())
}

impl App {
    fn art_dir(&self) -> PathBuf {
        self.file.with_file_name("dischi")
    }

    /// Il nome e' l'impronta del contenuto: la stessa immagine non si salva due volte.
    pub fn art_save(&self, data: &[u8]) -> Result<String, String> {
        if data.len() > ART_LIMIT || mime(data).is_none() { return Err("Questa immagine non va bene: prova con una foto JPG o PNG.".into()); }
        let name: String = Sha256::digest(data).iter().take(12).map(|b| format!("{b:02x}")).collect();
        std::fs::create_dir_all(self.art_dir()).and_then(|_| std::fs::write(self.art_dir().join(&name), data)).map_err(|e| e.to_string())?;
        Ok(name)
    }

    pub fn art_read(&self, name: &str) -> Option<Vec<u8>> {
        good_art(name).then(|| std::fs::read(self.art_dir().join(name)).ok()).flatten()
    }

    /// Solo le immagini ancora usate da qualche parte.
    fn arts(&self, ui: &Value) -> Map<String, Value> {
        let text = ui.to_string();
        std::fs::read_dir(self.art_dir()).into_iter().flatten().flatten()
            .filter_map(|f| f.file_name().into_string().ok())
            .filter(|n| good_art(n) && text.contains(n.as_str()))
            .filter_map(|n| self.art_read(&n).map(|b| (n, B64.encode(b).into())))
            .collect()
    }

    /// Playlist, preferiti, artisti, album, temi, ascolti, immagini e legami delle playlist condivise.
    /// Restano fuori cartelle e cookie, che valgono solo su questo dispositivo.
    pub fn backup(&self) -> Result<Vec<u8>, String> {
        let s = self.settings.lock().unwrap().clone();
        serde_json::to_vec(&json!({
            "bibus": "backup", "v": 1, "app": crate::update::VERSION,
            "playlists": s.playlists, "ui": s.ui, "quality": s.quality,
            "heard": self.heard_all(), "shares": self.shares_json(), "art": self.arts(&s.ui),
        })).map_err(|e| e.to_string())
    }

    /// Rimette tutto com'era nel backup. Gli ascolti si sommano, quello che c'era prima resta in `settings.prima.json`.
    pub fn restore(&self, text: &str) -> Result<Restored, String> {
        const BAD: &str = "Questo file non è un backup di Bibus.";
        let mut v: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| BAD)?;
        if v["bibus"] != "backup" || !v["playlists"].is_object() || !v["ui"].is_object() { return Err(BAD.into()); }
        if v["v"].as_u64().unwrap_or(0) > 1 { return Err("Questo backup viene da un Bibus più nuovo: prima aggiorna l’app.".into()); }
        let lists: Map<String, Value> = v["playlists"].as_object().unwrap().iter()
            .filter(|(n, l)| l.is_array() && !n.is_empty() && *n != "__proto__").map(|(n, l)| (n.clone(), l.clone())).collect();
        let heard: Heard = serde_json::from_value(v["heard"].take()).unwrap_or_default();
        for (_, d) in v["art"].as_object().into_iter().flatten() {
            if let Some(b) = d.as_str().and_then(|d| B64.decode(d).ok()) { let _ = self.art_save(&b); }
        }
        let done = Restored { playlists: lists.len(), tracks: lists.values().map(|l| l.as_array().map_or(0, Vec::len)).sum() };
        {
            let mut s = self.settings.lock().unwrap();
            let _ = std::fs::copy(&self.file, self.file.with_file_name("settings.prima.json"));
            let new = Settings { playlists: lists.into(), ui: v["ui"].take(), quality: v["quality"].as_str().unwrap_or(&s.quality).into(), ..s.clone() };
            crate::write_settings(&self.file, &new)?;
            *s = new;
            // finche' la pagina non rilegge tutto non deve salvare le sue vecchie playlist
            self.sync.lock().unwrap().stale = true;
        }
        self.heard_join(heard);
        self.shares_join(&v["shares"]);
        Ok(done)
    }

    /// Le stesse colonne di Exportify, piu' il codice di YouTube: Bibus la rilegge senza dover cercare nulla.
    pub fn csv(&self, list: &str) -> Result<Vec<u8>, String> {
        let s = self.settings.lock().unwrap();
        let all = s.playlists[list].as_array().ok_or("Questa playlist non c’è più.")?;
        let mut w = csv::Writer::from_writer(b"\xEF\xBB\xBF".to_vec());
        let e = |e: csv::Error| e.to_string();
        w.write_record(["Track Name", "Artist Name(s)", "Album Name", "Duration (ms)", "YouTube ID", "Link"]).map_err(e)?;
        for t in all {
            let text = |k: &str| t[k].as_str().unwrap_or_default().to_string();
            let id = crate::sync::key(t).unwrap_or_default();
            let link = if id.is_empty() { String::new() } else { format!("https://music.youtube.com/watch?v={id}") };
            let ms = (t["duration"].as_u64().unwrap_or(0) * 1000).to_string();
            w.write_record([text("title"), text("artist"), text("album"), ms, id, link]).map_err(e)?;
        }
        w.into_inner().map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Track;

    #[test]
    fn andata_e_ritorno() {
        let dir = std::env::temp_dir().join(format!("bibus-backup-{}", std::process::id()));
        let app = |n: &str, v: Value| { std::fs::create_dir_all(dir.join(n)).unwrap(); App::bare(dir.join(n).join("settings.json"), serde_json::from_value(v).unwrap()) };
        let t = json!({ "id": "abcdefghijk", "source": "youtube", "title": "Uno, \"live\"", "artist": "Ada", "duration": 61 });
        let a = app("a", json!({ "playlists": { "Preferiti": [], "Viaggio": [t] }, "ui": {}, "cookies": "/segreto/cookies.txt", "folders": ["/mia"] }));
        let jpg = [&[0xFF, 0xD8, 0xFF][..], &[9; 50]].concat();
        let n = a.art_save(&jpg).unwrap();
        a.art_save(&[&[0xFF, 0xD8, 0xFF][..], b"inutile"].concat()).unwrap();
        a.settings.lock().unwrap().ui = json!({ "artists": [{ "name": "Ada" }], "discs": { "top": format!("img:{n}") } });
        a.heard_add(&serde_json::from_value::<Track>(t.clone()).unwrap(), 2, 122, "2026-12");
        let file = String::from_utf8(a.backup().unwrap()).unwrap();
        assert!(!file.contains("segreto") && !file.contains("/mia"));
        assert_eq!(serde_json::from_str::<Value>(&file).unwrap()["art"].as_object().unwrap().len(), 1);
        // telefono nuovo
        let b = app("b", json!({ "playlists": { "Preferiti": [] }, "ui": {}, "folders": ["/tel"] }));
        for _ in 0..2 { b.restore(&file).unwrap(); } // rifarlo non raddoppia gli ascolti
        let s = b.settings.lock().unwrap().clone();
        assert_eq!((s.playlists["Viaggio"][0]["title"].as_str(), s.ui["artists"][0]["name"].as_str(), s.folders), (Some("Uno, \"live\""), Some("Ada"), vec![PathBuf::from("/tel")]));
        assert_eq!((b.art_read(&n).unwrap(), b.heard_rows().len()), (jpg, 1));
        assert_eq!(serde_json::to_value(b.heard_rows()).unwrap()[0]["plays"], 2);
        assert!(b.art_read("../settings.json").is_none() && b.art_save(b"<svg>").is_err());
        assert!(b.restore("{}").is_err() && b.restore("ciao").is_err());
        // CSV: si rilegge con l'importazione
        let c = String::from_utf8(b.csv("Viaggio").unwrap()).unwrap();
        assert!(c.contains("\"Uno, \"\"live\"\"\",Ada,,61000,abcdefghijk,https://music.youtube.com/watch?v=abcdefghijk"), "{c}");
        assert!(b.csv("manca").is_err());
        let _ = std::fs::remove_dir_all(dir);
    }
}
