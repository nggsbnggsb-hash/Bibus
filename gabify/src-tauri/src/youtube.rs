//! YouTube Music: ricerca con rustypipe; stream con client visionOS, yt-dlp o rustypipe.
use crate::{visionos, Track};
use std::collections::HashMap;
use rustypipe::{
    client::RustyPipe,
    model::{AudioCodec, TrackItem},
};

fn to_track(t: TrackItem) -> Track {
    Track {
        source: "youtube".into(),
        title: t.name,
        artist: t.artists.iter().map(|a| a.name.clone()).collect::<Vec<_>>().join(", "),
        album: t.album.map(|a| a.name).unwrap_or_default(),
        duration: t.duration.unwrap_or(0),
        cover: t.cover.iter().max_by_key(|c| c.width).map(|c| c.url.clone()).unwrap_or_default(),
        quality: "YouTube Music".into(),
        id: t.id,
    }
}

pub async fn search(rp: &RustyPipe, query: &str) -> Result<Vec<Track>, String> {
    let r = rp.query().music_search_tracks(query).await.map_err(|e| e.to_string())?;
    Ok(r.items.items.into_iter().map(to_track).collect())
}

/// Video musicali: remix, live e brani che non hanno una versione ufficiale.
pub async fn search_videos(rp: &RustyPipe, query: &str) -> Result<Vec<Track>, String> {
    let r = rp.query().music_search_videos(query).await.map_err(|e| e.to_string())?;
    Ok(r.items.items.into_iter().map(to_track).collect())
}

/// Brani simili (la "radio" di YouTube Music).
pub async fn radio(rp: &RustyPipe, id: &str) -> Result<Vec<Track>, String> {
    let r = rp.query().music_radio_track(id).await.map_err(|e| e.to_string())?;
    Ok(r.items.into_iter().map(to_track).collect())
}

#[derive(serde::Serialize)]
pub struct ArtistHit {
    pub name: String,
    pub image: String,
    pub subscribers: Option<u64>,
}

pub async fn search_artists(rp: &RustyPipe, query: &str) -> Result<Vec<ArtistHit>, String> {
    let r = rp.query().music_search_artists(query).await.map_err(|e| e.to_string())?;
    Ok(r.items.items.into_iter().take(6).map(|a| ArtistHit {
        image: a.avatar.iter().max_by_key(|c| c.width).map(|c| c.url.clone()).unwrap_or_default(),
        name: a.name,
        subscribers: a.subscriber_count,
    }).collect())
}

#[derive(serde::Serialize)]
pub struct Profile {
    pub name: String,
    pub image: String,
    pub description: String,
    pub subscribers: Option<u64>,
    pub tracks: Vec<Track>,
    /// elenchi completi di brani e video: li' ci sono le durate, che nel profilo mancano
    pub lists: Vec<String>,
}

/// Profilo di un artista: cerca per nome il canale piu' pertinente e ne legge la pagina.
pub async fn artist(rp: &RustyPipe, name: &str) -> Result<Profile, String> {
    let found = rp.query().music_search_artists(name).await.map_err(|e| e.to_string())?;
    let wanted = name.to_lowercase();
    let items = found.items.items;
    let hit = items.iter().find(|a| a.name.to_lowercase() == wanted).or(items.first()).ok_or("Artista non trovato")?;
    let a = rp.query().music_artist(&hit.id, false).await.map_err(|e| e.to_string())?;
    let image = a.header_image.iter().max_by_key(|c| c.width).or(hit.avatar.iter().max_by_key(|c| c.width));
    Ok(Profile {
        name: a.name,
        image: image.map(|c| c.url.clone()).unwrap_or_default(),
        description: a.description.unwrap_or_default(),
        subscribers: a.subscriber_count,
        lists: [a.tracks_playlist_id, a.videos_playlist_id].into_iter().flatten().collect(),
        tracks: a.tracks.into_iter().map(to_track).collect(),
    })
}

/// Durate dei brani che ne sono privi: prima dagli elenchi dell'artista (una richiesta per tutti), poi uno a uno.
pub async fn lengths(rp: &RustyPipe, lists: Vec<String>, ids: Vec<String>) -> HashMap<String, u32> {
    let mut out = HashMap::new();
    let mut jobs = tokio::task::JoinSet::new();
    for l in lists.into_iter().take(2) {
        let rp = rp.clone();
        jobs.spawn(async move { rp.query().music_playlist(l.strip_prefix("VL").unwrap_or(&l)).await.map(|p| p.tracks.items).unwrap_or_default() });
    }
    while let Some(r) = jobs.join_next().await {
        for t in r.unwrap_or_default() {
            if let Some(d) = t.duration.filter(|d| *d > 0) { out.insert(t.id, d); }
        }
    }
    let mut left = ids.into_iter().filter(|i| valid_id(i) && !out.contains_key(i)).take(60).collect::<Vec<_>>().into_iter();
    let mut jobs = tokio::task::JoinSet::new();
    loop {
        while jobs.len() < 6 {
            let Some(id) = left.next() else { break };
            let rp = rp.clone();
            jobs.spawn(async move { let d = rp.query().music_details(&id).await.ok().and_then(|d| d.track.duration); (id, d) });
        }
        let Some(r) = jobs.join_next().await else { break };
        if let Ok((id, Some(d))) = r { out.insert(id, d); }
    }
    out
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[derive(Clone)]
pub struct Stream {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub label: String,
    /// Errori dei metodi provati prima di questo.
    pub note: String,
    pub source: &'static str,
}

#[cfg(desktop)]
async fn via_ytdlp(id: &str, format: &str, cookies: &str) -> Result<Stream, String> {
    let mut cmd = tokio::process::Command::new("yt-dlp");
    cmd.args(["-J", "--no-playlist", "--no-warnings", "-f", format]);
    if !cookies.is_empty() {
        cmd.args(["--cookies", cookies]);
    }
    cmd.arg(format!("https://music.youtube.com/watch?v={id}"));
    cmd.kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // niente finestra di console
    let out = tokio::time::timeout(std::time::Duration::from_secs(45), cmd.output())
        .await
        .map_err(|_| "yt-dlp: tempo scaduto".to_string())?
        .map_err(|e| format!("yt-dlp non avviabile: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let j: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let url = j["url"].as_str().ok_or("yt-dlp: nessun URL")?.to_string();
    let headers = j["http_headers"]
        .as_object()
        .map(|m| m.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect())
        .unwrap_or_default();
    let codec = j["acodec"].as_str().unwrap_or("?").split('.').next().unwrap_or("?");
    let label = format!("{} {:.0}kbps", codec.to_uppercase(), j["abr"].as_f64().unwrap_or(0.0));
    Ok(Stream { url, headers, label, note: String::new(), source: "" })
}

async fn via_rustypipe(rp: &RustyPipe, id: &str, prefer_opus: bool) -> Result<Stream, String> {
    let p = rp.query().player(id).await.map_err(|e| e.to_string())?;
    let best = p
        .audio_streams
        .iter()
        .max_by_key(|s| (prefer_opus && s.codec == AudioCodec::Opus, s.average_bitrate))
        .ok_or("nessuno stream audio")?;
    let codec = match best.codec {
        AudioCodec::Opus => "OPUS",
        AudioCodec::Mp4a => "AAC",
        _ => "AUDIO",
    };
    Ok(Stream {
        url: best.url.clone(),
        source: "",
        note: String::new(),
        headers: vec![],
        label: format!("{codec} {}kbps", best.average_bitrate / 1000),
    })
}

/// Controlla che il server audio consegni davvero i byte, anche oltre il primo MiB:
/// alcuni URL rispondono all'inizio e poi danno 403.
async fn verify(http: &reqwest::Client, s: &Stream) -> Result<(), String> {
    for range in ["bytes=0-1", "bytes=1100000-1100001"] {
        let mut req = http.get(&s.url).header("range", range);
        for (k, v) in &s.headers {
            if !k.eq_ignore_ascii_case("accept-encoding") {
                req = req.header(k, v);
            }
        }
        let status = req.send().await.map_err(|e| e.without_url().to_string())?.status();
        // 416: il brano è più corto di così
        if status != 206 && status != 416 {
            return Err(format!("il server audio risponde {status}"));
        }
    }
    Ok(())
}

/// Prova più metodi in ordine e restituisce il primo che funziona davvero.
/// `quality`: "max" (bitrate più alto), "opus", "aac", "low".
pub async fn resolve(
    rp: &RustyPipe,
    http: &reqwest::Client,
    id: &str,
    quality: &str,
    cookies: &str,
) -> Result<Stream, String> {
    if !valid_id(id) {
        return Err("ID non valido".into());
    }
    // Con i cookie (Premium, 256 kbps) va prima yt-dlp; il client visionOS è anonimo.
    let order: &[&str] = if cookies.is_empty() {
        &["visionos", "yt-dlp", "rustypipe"]
    } else {
        &["yt-dlp", "visionos", "rustypipe"]
    };
    let mut errors = Vec::new();
    for &method in order {
        let found = match method {
            "visionos" => visionos::resolve(http, id, quality).await,
            #[cfg(desktop)]
            "yt-dlp" => {
                let format = match quality {
                    // solo flussi HTTP diretti: gli HLS non passano dal proxy
                    "opus" => "bestaudio[acodec=opus][protocol^=http]/bestaudio[protocol^=http]",
                    "aac" => "bestaudio[ext=m4a][protocol^=http]/bestaudio[protocol^=http]",
                    "low" => "worstaudio[protocol^=http]",
                    _ => "bestaudio[protocol^=http]",
                };
                via_ytdlp(id, format, cookies).await
            }
            "rustypipe" => via_rustypipe(rp, id, quality != "aac").await,
            _ => continue,
        };
        let checked = match found {
            Ok(s) => verify(http, &s).await.map(|_| s),
            Err(e) => Err(e),
        };
        match checked {
            Ok(mut s) => {
                s.source = method;
                s.note = errors.join("\n");
                return Ok(s);
            }
            Err(e) => errors.push(format!("{method}: {}", e.chars().take(200).collect::<String>())),
        }
    }
    Err(errors.join("\n"))
}

#[cfg(test)]
mod prova_mosy {
    #[tokio::test]
    #[ignore]
    async fn mosy_dal_vero() {
        let rp = rustypipe::client::RustyPipe::builder().no_storage().build().unwrap();
        for q in ["mosy", "simba la rue tunnel", "simba la rue tunnel pretty when i cry", "mosy tunnel"] {
            for (k, r) in [("brani", rp.query().music_search_tracks(q).await), ("video", rp.query().music_search_videos(q).await)] {
                match r { Err(e) => println!("VERO [{q}] {k} ERRORE {e}"),
                    Ok(r) => for (i, t) in r.items.items.iter().enumerate() { println!("VERO [{q}] {k} {i} {} | {} | {:?} | {:?} | {:?}", t.id, t.name, t.artists, t.duration, t.view_count) } }
            }
        }
        match rp.query().music_search_users("mosy").await { Err(e) => println!("VERO utenti {e}"), Ok(r) => for u in r.items.items { println!("VERO utente {u:?}") } }
        match rp.query().music_search_artists("mosy").await { Err(e) => println!("VERO artisti {e}"), Ok(r) => for u in r.items.items { println!("VERO artista {} {}", u.id, u.name) } }
        let v = rp.query().music_details("TVpkWJZ9Y64").await; println!("VERO dettagli {v:?}");
        if let Some(id) = v.ok().and_then(|d| d.track.artist_id) {
            match rp.query().music_artist(&id, false).await { Err(e) => println!("VERO profilo {e}"), Ok(a) => { println!("VERO profilo {} {:?} {:?} {:?}", a.name, a.tracks_playlist_id, a.videos_playlist_id, a.subscriber_count); for t in a.tracks { println!("VERO profilo brano {} {} {:?}", t.id, t.name, t.duration) } } }
            match rp.query().channel_videos(&id).await { Err(e) => println!("VERO canale {e}"), Ok(c) => for t in c.content.items { println!("VERO canale video {} {} {:?}", t.id, t.name, t.duration) } }
        }
    }
}
