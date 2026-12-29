//! Gli ascolti: quante volte e per quanto, brano per brano e mese per mese. Restano sul dispositivo; passano solo a un altro
//! dispositivo dell'utente con il Sync, mai con le playlist condivise.
//!
//! Ognuno conta solo per se': accanto a ogni numero c'e' il dispositivo che l'ha contato. Cosi' unire due elenchi vuol dire
//! prendere il piu' grande dei due, e rifarlo dieci volte non cambia nulla.
use crate::{sync::key, App, Track};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::PathBuf};

/// "2026-12"
type Month = String;

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Song {
    pub track: Track,
    /// ultimo ascolto, in millisecondi
    pub last: u64,
    /// dispositivo -> mese -> (volte, secondi)
    pub by: BTreeMap<String, BTreeMap<Month, (u32, u32)>>,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Heard {
    pub songs: BTreeMap<String, Song>,
}

/// Come li vede l'interfaccia: i dispositivi gia' sommati.
#[derive(Serialize)]
pub struct Row {
    key: String,
    track: Track,
    last: u64,
    plays: u32,
    secs: u64,
    months: BTreeMap<Month, (u32, u32)>,
}

fn good_month(m: &str) -> bool {
    let b = m.as_bytes();
    b.len() == 7 && b[4] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || c.is_ascii_digit())
}

/// Lo stesso brano ha lo stesso nome su tutti i dispositivi: l'ID di YouTube, oppure titolo e artista.
/// Il percorso del file no: altrove non vorrebbe dire niente. La stessa regola e' in ui/heard.js.
pub fn name(t: &Track) -> String {
    let v = json!({ "id": t.id, "source": t.source });
    key(&v).unwrap_or_else(|| format!("f:{}\n{}", t.title.trim().to_lowercase(), t.artist.trim().to_lowercase()))
}

fn clean(t: &Track, name: &str) -> Track {
    let cut = |s: &str| s.chars().take(300).collect::<String>();
    let local = name.starts_with("f:");
    Track {
        id: if local { String::new() } else { name.into() },
        source: if local { "local" } else { "youtube" }.into(),
        title: cut(&t.title),
        artist: cut(&t.artist),
        album: cut(&t.album),
        duration: t.duration,
        cover: if local { String::new() } else if t.cover.starts_with("https://") { cut(&t.cover) } else { format!("https://i.ytimg.com/vi/{name}/hqdefault.jpg") },
        quality: if local { String::new() } else { "YouTube Music".into() },
    }
}

impl Heard {
    pub fn add(&mut self, me: &str, t: &Track, plays: u32, secs: u32, month: &str, now: u64) {
        if !good_month(month) || (t.title.is_empty() && t.id.is_empty()) { return; }
        let k = name(t);
        let s = self.songs.entry(k.clone()).or_default();
        s.track = clean(t, &k);
        s.last = s.last.max(now);
        let n = s.by.entry(me.into()).or_default().entry(month.into()).or_default();
        n.0 = n.0.saturating_add(plays);
        n.1 = n.1.saturating_add(secs.min(24 * 3600));
    }

    pub fn join(&mut self, other: Heard) {
        for (k, o) in other.songs {
            if k.chars().count() > 700 { continue; }
            let s = self.songs.entry(k.clone()).or_default();
            if o.last >= s.last { s.track = clean(&o.track, &k); }
            s.last = s.last.max(o.last);
            for (dev, months) in o.by {
                if dev.len() != 32 { continue; }
                let mine = s.by.entry(dev).or_default();
                for (m, (p, n)) in months.into_iter().filter(|(m, _)| good_month(m)) {
                    let e = mine.entry(m).or_default();
                    *e = (e.0.max(p), e.1.max(n));
                }
            }
        }
    }

    pub fn rows(&self) -> Vec<Row> {
        self.songs.iter().map(|(k, s)| {
            let mut months: BTreeMap<Month, (u32, u32)> = BTreeMap::new();
            for (m, (p, n)) in s.by.values().flatten() {
                let e = months.entry(m.clone()).or_default();
                *e = (e.0.saturating_add(*p), e.1.saturating_add(*n));
            }
            Row { key: k.clone(), track: s.track.clone(), last: s.last, plays: months.values().map(|m| m.0).sum(), secs: months.values().map(|m| m.1 as u64).sum(), months }
        }).collect()
    }
}

impl App {
    fn heard_file(&self) -> PathBuf {
        self.file.with_file_name("ascolti.json")
    }

    /// Si legge una volta sola, alla prima richiesta.
    fn with_heard<T>(&self, f: impl FnOnce(&mut Heard) -> (T, bool)) -> T {
        let mut slot = self.heard.lock().unwrap();
        let h = slot.get_or_insert_with(|| match std::fs::read(self.heard_file()) {
            Ok(b) => serde_json::from_slice(&b).unwrap_or_else(|_| {
                let _ = std::fs::copy(self.heard_file(), self.heard_file().with_extension("json.bak"));
                Heard::default()
            }),
            Err(_) => Heard::default(),
        });
        let (out, changed) = f(h);
        if changed {
            let tmp = self.heard_file().with_extension("tmp");
            let _ = std::fs::write(&tmp, serde_json::to_vec(h).unwrap_or_default()).and_then(|_| std::fs::rename(&tmp, self.heard_file()));
        }
        out
    }

    pub fn heard_add(&self, track: &Track, plays: u32, secs: u32, month: &str) {
        let me = self.device_id();
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        self.with_heard(|h| (h.add(&me, track, plays, secs, month, now), true));
    }

    pub fn heard_rows(&self) -> Vec<Row> {
        self.with_heard(|h| (h.rows(), false))
    }

    pub fn heard_all(&self) -> Heard {
        self.with_heard(|h| (h.clone(), false))
    }

    pub fn heard_join(&self, other: Heard) {
        self.with_heard(|h| (h.join(other), true));
    }

    /// Per i widget: gli ultimi, i piu' ascoltati, gli artisti piu' ascoltati.
    #[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
    pub fn heard_short(&self, n: usize) -> Value {
        let mut rows = self.heard_rows();
        rows.retain(|r| !r.track.id.is_empty()); // un file di un altro dispositivo qui non suona
        rows.sort_by_key(|r| std::cmp::Reverse(r.last));
        let recent: Vec<Track> = rows.iter().take(n).map(|r| r.track.clone()).collect();
        rows.sort_by_key(|r| std::cmp::Reverse((r.plays, r.secs)));
        let top: Vec<Track> = rows.iter().filter(|r| r.plays > 0).take(n).map(|r| r.track.clone()).collect();
        let plays: BTreeMap<&str, u32> = rows.iter().map(|r| (r.key.as_str(), r.plays)).collect();
        json!({ "recent": recent, "top": top, "plays": plays })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(id: &str, title: &str) -> Track {
        Track { id: id.into(), source: "youtube".into(), title: title.into(), artist: "Marea, Lena".into(), ..Default::default() }
    }

    #[test]
    fn si_sommano_senza_doppioni() {
        let (pc, tel) = ("a".repeat(32), "b".repeat(32));
        let (mut a, mut b) = (Heard::default(), Heard::default());
        a.add(&pc, &t("abcdefghijk", "Uno"), 1, 200, "2026-12", 10);
        a.add(&pc, &t("abcdefghijk", "Uno"), 1, 100, "2027-01", 20);
        // sul telefono lo stesso brano e' un file scaricato
        let file = Track { id: "/m/Marea - Uno [abcdefghijk].opus".into(), source: "local".into(), title: "Uno".into(), ..Default::default() };
        b.add(&tel, &file, 3, 600, "2027-01", 30);
        b.add(&tel, &t("zzzzzzzzzzz", "Due"), 0, 12, "2027-01", 5);
        for _ in 0..3 {
            let (x, y) = (a.clone(), b.clone());
            a.join(y);
            b.join(x);
        }
        assert_eq!(a, b);
        let r = a.rows();
        let uno = r.iter().find(|r| r.key == "abcdefghijk").unwrap();
        assert_eq!((r.len(), uno.plays, uno.secs, uno.last, uno.months["2027-01"]), (2, 5, 900, 30, (4, 700)));
        // da qui i due vanno avanti ognuno per conto suo
        a.add(&pc, &t("abcdefghijk", "Uno"), 1, 0, "2027-01", 40);
        b.join(a.clone());
        assert_eq!(b.rows()[0].plays, 6);
    }

    #[test]
    fn niente_percorsi_ne_dati_strani() {
        let mut h = Heard::default();
        let mine = Track { id: "/home/io/segreta/Brano.flac".into(), source: "local".into(), title: "Brano".into(), artist: "Io".into(), cover: "/x".into(), ..Default::default() };
        h.add("a", &mine, 1, 60, "2026-12", 1);
        h.add("a", &mine, 1, 60, "dicembre", 1);
        assert!(!serde_json::to_string(&h).unwrap().contains("segreta"));
        assert_eq!((h.rows()[0].key.as_str(), h.rows()[0].plays), ("f:brano\nio", 1));
    }
}
