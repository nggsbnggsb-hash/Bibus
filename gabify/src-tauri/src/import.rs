//! Playlist da Spotify (o da altri servizi) partendo da un file: lo ZIP o i CSV di Exportify, il CSV di TuneMyMusic,
//! lo ZIP o i JSON di "Scarica i tuoi dati". Ogni brano si cerca su YouTube Music e si sceglie quello che corrisponde davvero.
use crate::{Shared, Track};
use rustypipe::client::RustyPipe;
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Cursor, Read},
    path::Path,
    sync::atomic::{AtomicUsize, Ordering},
    time::Duration,
};
use unicode_normalization::UnicodeNormalization;

const FAVORITES: &str = "Preferiti";
const BIG: u64 = 60 << 20;
const TOGETHER: usize = 4;

#[derive(Clone, Default, Debug, PartialEq)]
pub struct Want {
    title: String,
    artist: String,
    seconds: u32,
    /// gia' noto: e' un CSV fatto da Bibus
    id: String,
}

#[derive(Clone, Default, Debug)]
pub struct List {
    name: String,
    songs: Vec<Want>,
}

// ---------- lettura dei file ----------

fn favorites(name: &str) -> bool {
    matches!(name.trim().to_lowercase().replace(['_', '-'], " ").as_str(), "liked songs" | "liked" | "brani che ti piacciono" | "saved tracks" | "your library" | "preferiti")
}

/// Exportify scrive il nome nel file con i trattini bassi al posto di spazi e simboli.
fn pretty(file: &str) -> String {
    let stem = Path::new(file).file_stem().unwrap_or_default().to_string_lossy().replace('_', " ");
    let name = stem.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut c = name.chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => "Playlist".into(),
    }
}

fn push(lists: &mut Vec<List>, name: &str, song: Want) {
    if song.title.trim().is_empty() {
        return;
    }
    let name = if favorites(name) { FAVORITES.to_string() } else { name.trim().chars().take(80).collect() };
    match lists.iter_mut().find(|l| l.name == name) {
        Some(l) => l.songs.push(song),
        None => lists.push(List { name, songs: vec![song] }),
    }
}

fn read_csv(bytes: &[u8], file: &str, lists: &mut Vec<List>) {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let head = bytes.split(|b| *b == b'\n').next().unwrap_or_default();
    let count = |c: u8| head.iter().filter(|b| **b == c).count();
    let sep = if count(b';') > count(b',') { b';' } else if count(b'\t') > count(b',') { b'\t' } else { b',' };
    let mut r = csv::ReaderBuilder::new().delimiter(sep).flexible(true).from_reader(bytes);
    let Ok(h) = r.byte_headers().cloned() else { return };
    let h: Vec<String> = h.iter().map(|c| String::from_utf8_lossy(c).trim().to_lowercase()).collect();
    let col = |names: &[&str]| names.iter().find_map(|n| h.iter().position(|c| c == n));
    let Some(title) = col(&["track name", "track", "title", "song", "name", "titolo", "nome brano", "nome traccia"]) else { return };
    let artist = col(&["artist name(s)", "artist name", "artists", "artist", "artista", "nome artista"]);
    let list = col(&["playlist name", "playlist"]);
    let ms = col(&["duration (ms)", "track duration (ms)", "duration_ms", "duration ms"]);
    let id = col(&["youtube id"]);
    let text = |rec: &csv::ByteRecord, i: Option<usize>| i.and_then(|i| rec.get(i)).map(|b| String::from_utf8_lossy(b).trim().to_string()).unwrap_or_default();
    let own = pretty(file);
    for rec in r.byte_records().flatten().take(200_000) {
        let name = text(&rec, list);
        push(lists, if name.is_empty() { &own } else { &name }, Want {
            title: text(&rec, Some(title)),
            artist: text(&rec, artist),
            seconds: text(&rec, ms).parse::<f64>().map_or(0, |m| (m / 1000.0).round() as u32),
            id: Some(text(&rec, id)).filter(|i| crate::youtube::valid_id(i)).unwrap_or_default(),
        });
    }
}

fn read_json(bytes: &[u8], lists: &mut Vec<List>) {
    let Ok(v) = serde_json::from_slice::<serde_json::Value>(bytes) else { return };
    let text = |v: &serde_json::Value| v.as_str().unwrap_or_default().to_string();
    // Playlist1.json
    for p in v["playlists"].as_array().into_iter().flatten() {
        let name = text(&p["name"]);
        for i in p["items"].as_array().into_iter().flatten() {
            for t in [&i["track"], &i["localTrack"]] {
                push(lists, if name.is_empty() { "Playlist" } else { &name }, Want { title: text(&t["trackName"]), artist: text(&t["artistName"]), ..Default::default() });
            }
        }
    }
    // YourLibrary.json: i "Brani che ti piacciono"
    if v["playlists"].is_null() {
        for t in v["tracks"].as_array().into_iter().flatten() {
            push(lists, FAVORITES, Want { title: text(&t["track"]), artist: text(&t["artist"]), ..Default::default() });
        }
    }
}

pub fn read(bytes: &[u8], file: &str) -> Result<Vec<List>, String> {
    let mut lists = Vec::new();
    if bytes.starts_with(b"PK") {
        let mut z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "Lo ZIP è rovinato: scaricalo di nuovo.")?;
        for i in 0..z.len().min(5000) {
            let Ok(f) = z.by_index(i) else { continue };
            let name = f.name().rsplit(['/', '\\']).next().unwrap_or_default().to_string();
            let kind = name.to_lowercase();
            if name.starts_with('.') || !(kind.ends_with(".csv") || kind.starts_with("playlist") && kind.ends_with(".json") || kind == "yourlibrary.json") {
                continue;
            }
            let mut b = Vec::new();
            if f.take(BIG).read_to_end(&mut b).is_ok() {
                if kind.ends_with(".csv") { read_csv(&b, &name, &mut lists) } else { read_json(&b, &mut lists) }
            }
        }
    } else if bytes.iter().find(|b| !b.is_ascii_whitespace() && !b"\xEF\xBB\xBF".contains(b)) == Some(&b'{') {
        read_json(bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes), &mut lists);
    } else {
        read_csv(bytes, file, &mut lists);
    }
    for l in &mut lists {
        let mut seen = std::collections::HashSet::new();
        l.songs.retain(|s| seen.insert(key(s)));
    }
    if lists.is_empty() { Err("In questo file non trovo playlist. Serve lo ZIP o il CSV di Exportify, oppure i dati scaricati da Spotify.".into()) } else { Ok(lists) }
}

// ---------- corrispondenza ----------

/// Senza accenti, maiuscole e punteggiatura.
pub fn plain(s: &str) -> String {
    let s: String = s.nfkd().filter(|c| !unicode_normalization::char::is_combining_mark(*c)).flat_map(char::to_lowercase).collect();
    let s: String = s.replace('$', "s").replace('&', " ").chars().filter(|c| !"'’`´".contains(*c)).map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect();
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Il titolo senza "(feat. …)", "- Remastered 2011" e simili, che ogni servizio scrive a modo suo.
fn core(title: &str) -> String {
    let mut out = String::new();
    let mut deep: Vec<(char, usize)> = Vec::new();
    for c in title.chars() {
        match c {
            '(' | '[' => { deep.push((c, out.len())); out.push(c) }
            ')' | ']' => {
                out.push(c);
                if let Some((_, at)) = deep.pop() {
                    if extra(&out[at..]) { out.truncate(at) }
                }
            }
            c => out.push(c),
        }
    }
    let mut parts: Vec<&str> = out.split(" - ").collect();
    while parts.len() > 1 && extra(parts[parts.len() - 1]) { parts.pop(); }
    let mut t = plain(&parts.join(" "));
    for f in [" feat ", " ft ", " featuring "] {
        if let Some(i) = t.find(f) { t.truncate(i) }
    }
    t
}

fn extra(s: &str) -> bool {
    let p = plain(s);
    let w: Vec<&str> = p.split(' ').collect();
    ["feat", "ft", "featuring", "with", "con", "prod"].contains(&w[0])
        || w.iter().any(|x| ["remaster", "remastered", "version", "edit", "mono", "stereo", "deluxe", "bonus", "ost", "soundtrack", "from", "official", "video", "audio", "lyrics", "explicit", "visual"].contains(x))
        || !kinds(&p).is_empty() // "Live at …", "PNAU Remix": conta il tipo, che si confronta a parte, non come e' scritto
}

/// Versioni diverse da quella di sempre: se una delle due lo dice e l'altra no, non e' lo stesso brano.
fn kinds(p: &str) -> Vec<&'static str> {
    const K: [(&str, &str); 19] = [("live", "live"), ("remix", "remix"), ("rmx", "remix"), ("mix", "remix"), ("acoustic", "acustico"), ("acustica", "acustico"), ("acustico", "acustico"), ("unplugged", "acustico"),
        ("instrumental", "strumentale"), ("strumentale", "strumentale"), ("karaoke", "karaoke"), ("sped", "veloce"), ("nightcore", "veloce"), ("slowed", "lento"), ("cover", "cover"), ("tribute", "cover"), ("demo", "demo"), ("reprise", "reprise"), ("8d", "8d")];
    let mut k: Vec<_> = p.split(' ').filter_map(|w| K.iter().find(|(a, _)| *a == w).map(|(_, b)| *b)).collect();
    k.sort(); k.dedup(); k
}

fn alike(a: &str, b: &str) -> f32 {
    if a.is_empty() || b.is_empty() { return 0.0 }
    if a == b || a.replace(' ', "") == b.replace(' ', "") { return 1.0 }
    let (x, y): (Vec<&str>, Vec<&str>) = (a.split(' ').collect(), b.split(' ').collect());
    let mut rest = y.clone();
    let same = x.iter().filter(|w| rest.iter().position(|r| r == *w).map(|i| rest.remove(i)).is_some()).count();
    2.0 * same as f32 / (x.len() + y.len()) as f32
}

/// Quanto un risultato e' il brano cercato, da 0 a 1 circa; `None` se non lo e'.
fn score(w: &Want, t: &Track) -> Option<f32> {
    let title = alike(&core(&w.title), &core(&t.title));
    // un artista in comune basta: l'ordine e i duetti cambiano da un servizio all'altro
    let theirs = plain(&t.artist);
    let artists: Vec<String> = w.artist.split([',', ';']).map(plain).filter(|a| !a.is_empty()).collect();
    let artist = artists.iter().map(|a| if format!(" {theirs} ").contains(&format!(" {a} ")) || format!(" {a} ").contains(&format!(" {theirs} ")) { 1.0 } else { alike(a, &theirs) }).fold(0.0, f32::max);
    let known = !artists.is_empty();
    let gap = if w.seconds > 0 && t.duration > 0 { Some(w.seconds.abs_diff(t.duration)) } else { None };
    let time = match gap { Some(0..=3) => 0.2, Some(4..=8) => 0.1, Some(9..=20) | None => 0.0, Some(21..=60) => -0.15, Some(_) => -0.35 };
    let (a, b) = (kinds(&plain(&w.title)), kinds(&plain(&t.title)));
    let kind = if a == b { 0.0 } else { -0.4 };
    let ok = title >= 0.6 && (artist >= 0.5 || !known) || title >= 0.95 && matches!(gap, Some(0..=3)) && artist > 0.0;
    let s = title * 0.5 + if known { artist * 0.35 } else { 0.35 } + time + kind;
    (ok && s >= 0.55).then_some(s)
}

fn key(w: &Want) -> String {
    format!("{}|{}|{}", plain(&w.title), plain(&w.artist), w.seconds / 4)
}

async fn find(rp: &RustyPipe, w: &Want) -> Result<Option<Track>, String> {
    let first = w.artist.split([',', ';']).next().unwrap_or_default().trim();
    let mut best: Option<(f32, Track)> = None;
    let mut queries = vec![format!("{first} {}", w.title)];
    let short = format!("{first} {}", core(&w.title));
    if plain(&short) != plain(&queries[0]) { queries.push(short) }
    queries.push(queries[queries.len() - 1].clone()); // l'ultimo giro si fa tra i video: certi brani esistono solo li'
    let last = queries.len() - 1;
    for (n, q) in queries.iter().enumerate() {
        let found = if n == last { crate::youtube::search_videos(rp, q).await? } else { crate::youtube::search(rp, q).await? };
        for (i, t) in found.into_iter().take(12).enumerate() {
            // a parita', vale l'ordine di YouTube
            if let Some(s) = score(w, &t).map(|s| s - i as f32 * 0.004) {
                if best.as_ref().is_none_or(|(b, _)| s > *b) { best = Some((s, t)) }
            }
        }
        if best.as_ref().is_some_and(|(s, _)| *s > 0.8) { break }
    }
    Ok(best.map(|(_, t)| t))
}

// ---------- lavoro ----------

#[derive(Serialize, Clone, Default)]
pub struct Status {
    running: bool,
    done: usize,
    total: usize,
    now: String,
    error: String,
}

#[derive(Serialize)]
pub struct Ready {
    name: String,
    tracks: Vec<Track>,
    missing: Vec<String>,
}

#[derive(Default)]
pub struct Import {
    lists: Vec<List>,
    status: Status,
    ready: Vec<Ready>,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}

#[derive(Serialize)]
pub struct Found { name: String, count: usize }

#[derive(Serialize)]
pub struct News { status: Status, ready: Vec<Ready> }

pub fn load(app: &Shared, files: Vec<(String, Vec<u8>)>) -> Result<Vec<Found>, String> {
    let mut all: Vec<List> = Vec::new();
    let mut err = String::new();
    for (name, bytes) in files {
        match read(&bytes, &name) {
            Ok(l) => for l in l {
                match all.iter_mut().find(|a| a.name == l.name) { Some(a) => a.songs.extend(l.songs), None => all.push(l) }
            },
            Err(e) => err = e,
        }
    }
    if all.is_empty() { return Err(err) }
    all.sort_by_key(|l| l.name != FAVORITES);
    let found = all.iter().map(|l| Found { name: l.name.clone(), count: l.songs.len() }).collect();
    let mut i = app.import.lock().unwrap();
    if i.status.running { return Err("Un’importazione è già in corso.".into()) }
    i.lists = all;
    Ok(found)
}

/// `picks`: posizione nell'elenco letto e nome da dare alla playlist.
pub fn start(app: Shared, picks: Vec<(usize, String)>) -> Result<(), String> {
    let mut i = app.import.lock().unwrap();
    if i.status.running { return Err("Un’importazione è già in corso.".into()) }
    let lists: Vec<List> = picks.into_iter().filter_map(|(n, name)| Some(List { name: Some(name.trim().to_string()).filter(|n| !n.is_empty() && n != "__proto__")?, songs: i.lists.get(n)?.songs.clone() })).collect();
    if lists.is_empty() { return Err("Scegli almeno una playlist.".into()) }
    i.status = Status { running: true, total: lists.iter().map(|l| l.songs.len()).sum(), ..Default::default() };
    i.ready.clear();
    let a = app.clone();
    i.task = Some(tauri::async_runtime::spawn(async move {
        let error = work(&a, lists).await.err().unwrap_or_default();
        let mut i = a.import.lock().unwrap();
        i.status.running = false;
        i.status.error = error;
    }));
    Ok(())
}

pub fn stop(app: &Shared) {
    let mut i = app.import.lock().unwrap();
    if let Some(t) = i.task.take() { t.abort() }
    i.status.running = false;
}

/// Come va, e le playlist finite dall'ultima volta che si e' chiesto.
pub fn news(app: &Shared) -> News {
    let mut i = app.import.lock().unwrap();
    News { status: i.status.clone(), ready: std::mem::take(&mut i.ready) }
}

async fn work(app: &Shared, lists: Vec<List>) -> Result<(), String> {
    // i brani gia' trovati si ricordano: rifare un'importazione interrotta e' questione di secondi
    let file = app.file.with_file_name("importati.json");
    let mut memory: HashMap<String, Option<Track>> = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    memory.retain(|_, v| v.is_some()); // quelli non trovati si riprovano
    let misses = std::sync::Arc::new(AtomicUsize::new(0));
    for l in lists {
        app.import.lock().unwrap().status.now = l.name.clone();
        let mut got: Vec<Option<Track>> = vec![None; l.songs.len()];
        let mut todo = l.songs.iter().cloned().enumerate();
        let mut set = tokio::task::JoinSet::new();
        loop {
            while set.len() < TOGETHER {
                let Some((n, w)) = todo.next() else { break };
                if !w.id.is_empty() {
                    got[n] = Some(Track { source: "youtube".into(), cover: format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", w.id), quality: "YouTube Music".into(), duration: w.seconds, id: w.id, title: w.title, artist: w.artist, ..Default::default() });
                    app.import.lock().unwrap().status.done += 1;
                    continue;
                }
                if let Some(t) = memory.get(&key(&w)) {
                    got[n] = t.clone();
                    app.import.lock().unwrap().status.done += 1;
                    continue;
                }
                let (rp, misses) = (app.rp.clone(), misses.clone());
                set.spawn(async move {
                    let mut why = String::new();
                    for wait in [0, 2, 6, 15] {
                        tokio::time::sleep(Duration::from_secs(wait)).await;
                        match tokio::time::timeout(Duration::from_secs(40), find(&rp, &w)).await {
                            Ok(Ok(t)) => { misses.store(0, Ordering::Relaxed); return (n, key(&w), Ok(t)) }
                            Ok(Err(e)) => why = e,
                            Err(_) => why = "tempo scaduto".into(),
                        }
                    }
                    misses.fetch_add(1, Ordering::Relaxed);
                    (n, key(&w), Err(why))
                });
            }
            let Some(r) = set.join_next().await else { break };
            let Ok((n, k, r)) = r else { continue };
            app.import.lock().unwrap().status.done += 1;
            match r {
                Ok(t) => { memory.insert(k, t.clone()); got[n] = t }
                Err(e) if misses.load(Ordering::Relaxed) >= 6 => {
                    let _ = std::fs::write(&file, serde_json::to_vec(&memory).unwrap_or_default());
                    eprintln!("importazione: {e}");
                    return Err("YouTube Music non risponde più. Riprova tra un po’: i brani già trovati restano in memoria.".into());
                }
                Err(_) => {}
            }
        }
        let _ = std::fs::write(&file, serde_json::to_vec(&memory).unwrap_or_default());
        let missing = l.songs.iter().zip(&got).filter(|(_, g)| g.is_none()).map(|(w, _)| if w.artist.is_empty() { w.title.clone() } else { format!("{} - {}", w.artist, w.title) }).collect();
        let mut seen = std::collections::HashSet::new();
        let tracks = got.into_iter().flatten().filter(|t| seen.insert(t.id.clone())).collect();
        app.import.lock().unwrap().ready.push(Ready { name: l.name, tracks, missing });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn w(title: &str, artist: &str, seconds: u32) -> Want { Want { title: title.into(), artist: artist.into(), seconds, ..Default::default() } }
    fn t(title: &str, artist: &str, duration: u32) -> Track { Track { title: title.into(), artist: artist.into(), duration, ..Default::default() } }

    #[test]
    fn formati() {
        let csv = "\u{feff}\"Track URI\",\"Track Name\",\"Album Name\",\"Artist Name(s)\",\"Duration (ms)\"\n\"spotify:track:1\",\"Volare, oh\",\"X\",\"Domenico Modugno\",\"213400\"\n\"spotify:track:2\",\"B \"\"live\"\"\",\"Y\",\"A;C\",\"1000\"\n";
        let l = read(csv.as_bytes(), "estate_2024.csv").unwrap();
        assert_eq!((l.len(), l[0].name.as_str(), l[0].songs[0].clone(), l[0].songs.len()), (1, "Estate 2024", w("Volare, oh", "Domenico Modugno", 213), 2));
        let tmm = "Track name;Artist name;Album;Playlist name;Type;ISRC\nUno;A;x;Viaggio;Playlist;\nDue;B;x;Palestra;Playlist;\n";
        assert_eq!(read(tmm.as_bytes(), "My Spotify Library.csv").unwrap().iter().map(|l| l.name.as_str()).collect::<Vec<_>>(), ["Viaggio", "Palestra"]);
        let pl = br#"{"playlists":[{"name":"Notte","items":[{"track":{"trackName":"Uno","artistName":"A","albumName":"x","trackUri":"u"},"episode":null,"localTrack":null},{"track":null,"episode":{"episodeName":"p"},"localTrack":null}]}]}"#;
        let lib = br#"{"tracks":[{"artist":"A","album":"x","track":"Uno","uri":"u"}],"albums":[],"shows":[]}"#;
        assert_eq!(read(pl, "Playlist1.json").unwrap()[0].songs.len(), 1);
        // uno ZIP con tutto dentro
        let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (n, b) in [("Spotify Account Data/Playlist1.json", &pl[..]), ("Spotify Account Data/YourLibrary.json", &lib[..]), ("liked_songs.csv", csv.as_bytes()), ("Spotify Account Data/Userdata.json", b"{\"email\":\"x\"}"), ("Read Me First.pdf", b"%PDF")] {
            z.start_file(n, zip::write::SimpleFileOptions::default()).unwrap();
            std::io::Write::write_all(&mut z, b).unwrap();
        }
        let l = read(&z.finish().unwrap().into_inner(), "my_spotify_data.zip").unwrap();
        assert_eq!(l.iter().map(|l| (l.name.as_str(), l.songs.len())).collect::<Vec<_>>(), [("Notte", 1), ("Preferiti", 3)]);
        assert!(read(b"ciao, mondo\n1,2\n", "x.csv").is_err() && read(b"PK\x03\x04rotto", "x.zip").is_err());
    }

    #[test]
    fn corrispondenze() {
        for (a, b) in [
            (w("Bohemian Rhapsody - Remastered 2011", "Queen", 354), t("Bohemian Rhapsody", "Queen", 355)),
            (w("Blinding Lights", "The Weeknd", 200), t("Blinding Lights", "The Weeknd", 201)),
            (w("Perché", "Artie 5ive;Rondodasosa", 150), t("PERCHÈ (feat. Rondodasosa)", "Artie 5ive", 151)),
            (w("Song (feat. X)", "A$AP Rocky", 0), t("Song", "A$AP Rocky, X", 100)),
            (w("Hotel California - Live On MTV, 1994", "Eagles", 432), t("Hotel California (Live)", "Eagles", 433)),
            (w("Smooth Operator - Single Version", "Sade", 258), t("Smooth Operator", "Sade", 259)),
        ] { assert!(score(&a, &b).is_some_and(|s| s > 0.8), "{a:?} {b:?} {:?}", score(&a, &b)) }
        for (a, b) in [
            (w("Hello", "Adele", 295), t("Hello", "Lionel Richie", 250)),
            (w("Hello", "Adele", 295), t("Someone Like You", "Adele", 285)),
            (w("Creep", "Radiohead", 238), t("Creep (Karaoke Version)", "Karaoke Band", 238)),
        ] { assert!(score(&a, &b).is_none(), "{a:?} {b:?} {:?}", score(&a, &b)) }
        // se ci sono entrambe vince la versione giusta
        let live = w("Creep - Live", "Radiohead", 250);
        assert!(score(&live, &t("Creep (Live)", "Radiohead", 250)) > score(&live, &t("Creep", "Radiohead", 238)));
        assert!(score(&w("Creep", "Radiohead", 238), &t("Creep", "Radiohead", 239)) > score(&w("Creep", "Radiohead", 238), &t("Creep (Acoustic)", "Radiohead", 260)));
    }

    /// Con la rete vera: `BIBUS_ELENCO` e' un CSV; stampa ogni coppia per controllarla a occhio.
    #[test]
    #[ignore]
    fn dal_vero() {
        let l = read(&std::fs::read(std::env::var("BIBUS_ELENCO").unwrap()).unwrap(), "prova.csv").unwrap().remove(0);
        let rp = RustyPipe::builder().no_storage().build().unwrap();
        tauri::async_runtime::block_on(async {
            let (mut ok, start) = (0, std::time::Instant::now());
            for s in &l.songs {
                match find(&rp, s).await {
                    Ok(Some(t)) => { ok += 1; println!("SI  {} - {} [{}]  =>  {} - {} [{}] {}", s.artist, s.title, s.seconds, t.artist, t.title, t.duration, score(s, &t).unwrap_or(0.0)) }
                    Ok(None) => println!("NO  {} - {}", s.artist, s.title),
                    Err(e) => println!("ERR {} - {}: {}", s.artist, s.title, e.chars().take(160).collect::<String>()),
                }
            }
            println!("TOTALE {ok}/{} in {:.0}s", l.songs.len(), start.elapsed().as_secs_f32());
        });
    }
}
