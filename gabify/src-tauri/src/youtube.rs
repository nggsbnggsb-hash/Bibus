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

/// La ricerca dell'app: i brani di catalogo e, subito dopo quelli che c'entrano, i video (remix, live, inediti).
pub async fn search_all(rp: &RustyPipe, query: &str) -> Result<Vec<Track>, String> {
    let (songs, videos) = tokio::join!(search(rp, query), search_videos(rp, query));
    match (songs, videos) {
        (Err(e), Err(_)) => Err(e),
        (s, v) => Ok(merge(query, s.unwrap_or_default(), v.unwrap_or_default())),
    }
}

/// Ordine: brani con tutte le parole cercate, video con tutte le parole, altri brani, altri video.
fn merge(query: &str, songs: Vec<Track>, videos: Vec<Track>) -> Vec<Track> {
    use crate::import::plain;
    let asked = plain(query);
    let fits = |t: &Track| {
        let have = plain(&format!("{} {}", t.title, t.artist));
        !asked.is_empty() && asked.split(' ').all(|w| have.split(' ').any(|h| h.starts_with(w)))
    };
    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<(u8, Track)> = Vec::new();
    for (video, t) in songs.into_iter().map(|t| (0, t)).chain(videos.into_iter().map(|t| (1, t))) {
        // il videoclip di un brano gia' in elenco non serve due volte
        let new = seen.insert(t.id.clone());
        let name = format!("{}\n{}", plain(&t.title), plain(&t.artist));
        if new && (seen.insert(name) || video == 0) { out.push((video + if fits(&t) { 0 } else { 2 }, t)); }
    }
    out.sort_by_key(|(k, _)| *k);
    out.into_iter().map(|(_, t)| t).collect()
}

/// Brani simili (la "radio" di YouTube Music).
pub async fn radio(rp: &RustyPipe, id: &str) -> Result<Vec<Track>, String> {
    let r = rp.query().music_radio_track(id).await.map_err(|e| e.to_string())?;
    Ok(r.items.into_iter().map(to_track).collect())
}

#[derive(serde::Serialize)]
pub struct ArtistHit {
    pub id: String,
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
        id: a.id,
    }).collect())
}

#[derive(serde::Serialize)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub image: String,
    pub description: String,
    pub subscribers: Option<u64>,
    pub tracks: Vec<Track>,
    /// elenchi completi di brani e video: li' ci sono le durate, che nel profilo mancano
    pub lists: Vec<String>,
}

/// Profilo di un artista. Il nome da solo non basta (ce ne sono di uguali): se si arriva da un brano
/// (`track`) o da un risultato (`id`) si apre proprio quel canale, altrimenti il piu' pertinente.
pub async fn artist(rp: &RustyPipe, name: &str, id: Option<String>, track: Option<String>) -> Result<Profile, String> {
    let same = |a: &str| a.trim().to_lowercase() == name.trim().to_lowercase();
    let mut id = id.filter(|i| channel_id(i));
    if let (None, Some(t)) = (&id, track.filter(|t| valid_id(t))) {
        if let Ok(d) = rp.query().music_details(&t).await {
            id = d.track.artists.into_iter().find(|a| same(&a.name)).and_then(|a| a.id);
        }
    }
    let mut avatar = vec![];
    let open = match id {
        Some(id) => rp.query().music_artist(&id, false).await.ok(),
        None => None,
    };
    let a = match open {
        Some(a) => a,
        None => {
            let items = rp.query().music_search_artists(name).await.map_err(|e| e.to_string())?.items.items;
            let at = items.iter().position(|a| same(&a.name)).unwrap_or(0);
            let hit = items.into_iter().nth(at).ok_or("Artista non trovato")?;
            avatar = hit.avatar;
            rp.query().music_artist(&hit.id, false).await.map_err(|e| e.to_string())?
        }
    };
    let image = a.header_image.iter().max_by_key(|c| c.width).or(avatar.iter().max_by_key(|c| c.width)).map(|c| c.url.clone());
    let lists: Vec<_> = [a.tracks_playlist_id, a.videos_playlist_id].into_iter().flatten().collect();
    let mut tracks: Vec<_> = a.tracks.into_iter().map(to_track).collect();
    let mut face = None;
    // chi carica video senza essere un artista di catalogo: nel profilo ce ne sono 10, nel canale gli altri
    if lists.is_empty() {
        if let Ok(c) = rp.query().channel_videos(&a.id).await {
            face = c.avatar.iter().max_by_key(|c| c.width).map(|c| c.url.clone());
            for v in c.content.items {
                if v.is_live || v.is_upcoming || tracks.iter().any(|t| t.id == v.id) { continue; }
                tracks.push(Track {
                    source: "youtube".into(),
                    title: v.name,
                    artist: a.name.clone(),
                    duration: v.duration.unwrap_or(0),
                    cover: v.thumbnail.iter().max_by_key(|c| c.width).map(|c| c.url.clone()).unwrap_or_default(),
                    quality: "YouTube Music".into(),
                    id: v.id,
                    ..Default::default()
                });
            }
        }
    }
    Ok(Profile {
        id: a.id,
        name: a.name,
        image: image.or(face).unwrap_or_default(),
        description: a.description.unwrap_or_default(),
        subscribers: a.subscriber_count,
        lists,
        tracks,
    })
}

fn channel_id(id: &str) -> bool {
    id.len() == 24 && id.starts_with("UC") && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[derive(serde::Serialize)]
pub struct Album {
    pub id: String,
    pub title: String,
    pub artist: String,
    /// album, ep, single
    pub kind: &'static str,
    pub year: Option<u16>,
    pub cover: String,
    pub tracks: Vec<Track>,
}

fn kind(k: rustypipe::model::AlbumType) -> &'static str {
    use rustypipe::model::AlbumType::*;
    match k { Single => "single", Ep => "ep", _ => "album" }
}

fn big(c: &[rustypipe::model::Thumbnail]) -> String {
    c.iter().max_by_key(|c| c.width).map(|c| c.url.clone()).unwrap_or_default()
}

fn names(a: &[rustypipe::model::ArtistId]) -> String {
    a.iter().map(|a| a.name.as_str()).collect::<Vec<_>>().join(", ")
}

/// I dischi di un artista: tutti, oppure quelli mostrati nel suo profilo.
pub async fn albums(rp: &RustyPipe, id: &str) -> Result<Vec<Album>, String> {
    if !channel_id(id) { return Ok(vec![]); }
    let found = match rp.query().music_artist_albums(id, None, None).await {
        Ok(a) if !a.is_empty() => a,
        _ => rp.query().music_artist(id, false).await.map_err(|e| e.to_string())?.albums,
    };
    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<Album> = found.into_iter().filter(|a| seen.insert(a.id.clone())).map(|a| Album {
        artist: names(&a.artists),
        kind: kind(a.album_type),
        year: a.year,
        cover: big(&a.cover),
        title: a.name,
        id: a.id,
        tracks: vec![],
    }).collect();
    // prima i dischi interi, poi EP e singoli; dentro, dal piu' recente
    out.sort_by_key(|a| (match a.kind { "album" => 0, "ep" => 1, _ => 2 }, std::cmp::Reverse(a.year)));
    Ok(out)
}

pub async fn album(rp: &RustyPipe, id: &str) -> Result<Album, String> {
    if !(id.starts_with("MPRE") && id.len() < 40) { return Err("Album non trovato.".into()); }
    let a = rp.query().music_album(id).await.map_err(|e| e.to_string())?;
    let (cover, artist) = (big(&a.cover), names(&a.artists));
    let tracks = a.tracks.into_iter().map(to_track).map(|mut t| {
        if t.cover.is_empty() { t.cover = cover.clone(); }
        if t.artist.is_empty() { t.artist = artist.clone(); }
        t.album = a.name.clone();
        t
    }).filter(|t| valid_id(&t.id)).collect();
    Ok(Album { id: a.id, title: a.name, kind: kind(a.album_type), year: a.year, artist, cover, tracks })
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
mod tests {
    use super::*;

    fn t(id: &str, title: &str, artist: &str) -> Track {
        Track { id: id.into(), title: title.into(), artist: artist.into(), ..Default::default() }
    }

    #[test]
    fn ordine_dei_risultati() {
        let songs = || vec![t("a", "LEVANTE (feat. Paky)", "Simba La Rue"), t("b", "TUNNEL (feat. FT Kings)", "Simba La Rue"), t("b2", "TUNNEL (feat. FT Kings)", "Simba La Rue")];
        let videos = || vec![t("c", "TUNNEL (feat. FT Kings)", "Simba La Rue"), t("d", "Most High", "Altro"), t("e", "SIMBA LA RUE - TUNNEL x PRETTY WHEN I CRY (MOSY RMX)", "mosy")];
        let ids = |q: &str| merge(q, songs(), videos()).iter().map(|t| t.id.clone()).collect::<Vec<_>>().join("");
        assert_eq!(ids("simba la rue tunnel"), "bb2ead");
        assert_eq!(ids("Mosy"), "eabb2d");
        assert_eq!(ids("tunel"), "abb2de");
        assert_eq!(ids("?"), "abb2de");
    }

    /// Le canzoni di mosy: nella ricerca, e il suo profilo invece di quello dell'omonimo.
    #[tokio::test]
    #[ignore]
    async fn mosy_dal_vero() {
        sonda().await;
        let rp = RustyPipe::builder().no_storage().build().unwrap();
        for q in ["mosy", "simba la rue tunnel", "mosy tunnel", "blinding lights", "artie 5ive"] {
            for (i, t) in search_all(&rp, q).await.unwrap().iter().take(12).enumerate() { println!("VERO [{q}] {i} {} | {} | {} | {}s | {}", t.id, t.title, t.artist, t.duration, t.cover.chars().take(40).collect::<String>()); }
        }
        for (id, track) in [(None, None), (None, Some("TVpkWJZ9Y64".to_string())), (Some("UCaNorq_D75cFqRRw7PNdYBQ".to_string()), None)] {
            let p = artist(&rp, "mosy", id.clone(), track.clone()).await.unwrap();
            println!("VERO profilo {id:?} {track:?}: {} iscritti {:?}, brani {}, foto {}", p.name, p.subscribers, p.tracks.len(), p.image);
        }
        let p = artist(&rp, "mosy", None, Some("TVpkWJZ9Y64".into())).await.unwrap();
        println!("VERO durate {} su {}", lengths(&rp, p.lists, p.tracks.iter().map(|t| t.id.clone()).collect()).await.len(), p.tracks.len());
        let p = artist(&rp, "Artie 5ive", None, None).await.unwrap();
        println!("VERO profilo normale {} {:?} {} elenchi {}", p.name, p.subscribers, p.tracks.len(), p.lists.len());
        for id in [p.id.as_str(), "UCuAXFkgsw1L7xaCfnd5JJOw"] {
            let l = albums(&rp, id).await.unwrap();
            println!("VERO album di {id}: {}", l.iter().map(|a| format!("{} {} {:?}", a.title, a.kind, a.year)).collect::<Vec<_>>().join(" | "));
            let a = album(&rp, &l[0].id).await.unwrap();
            println!("VERO album aperto: {} di {} {:?} {}", a.title, a.artist, a.year, a.cover.chars().take(45).collect::<String>());
            for t in a.tracks { println!("VERO   {} | {} | {} | {}s", t.id, t.title, t.artist, t.duration); }
        }
    }

    async fn sonda() {
        let rp = RustyPipe::builder().no_storage().build().unwrap();
        for q in ["opere d'arte mosy", "opere d'arte rmx", "opere mosy"] {
            for t in search_all(&rp, q).await.unwrap().iter().take(14) {
                let c = if t.title.to_lowercase().contains("opere") { rp.query().music_details(&t.id).await.ok().map(|d| format!("{:?}", d.track.artists)).unwrap_or_default() } else { String::new() };
                println!("VERO sonda [{q}] {} | {} | {} | {c}", t.id, t.title, t.artist);
            }
        }
        let p = artist(&rp, "mosy", None, Some("TVpkWJZ9Y64".into())).await.unwrap();
        println!("VERO sonda canale {} {} brani {}", p.id, p.name, p.tracks.len());
        for tab in [rustypipe::param::ChannelVideoTab::Videos, rustypipe::param::ChannelVideoTab::Shorts, rustypipe::param::ChannelVideoTab::Live] {
            match rp.query().channel_videos_tab(&p.id, tab).await {
                Ok(mut c) => {
                    let first = c.content.items.len();
                    let e = c.content.extend_limit(rp.query(), 1000).await;
                    println!("VERO sonda scheda {tab:?}: prima pagina {first}, tutto {} {:?} totale {:?}", c.content.items.len(), e.err(), c.content.count);
                    for v in &c.content.items { println!("VERO sonda   {} | {} | {:?}", v.id, v.name, v.duration); }
                }
                Err(e) => println!("VERO sonda scheda {tab:?}: {e}"),
            }
        }
        for q in ["opere", "simba"] {
            match rp.query().channel_search(&p.id, q).await {
                Ok(c) => for v in c.content.items { println!("VERO sonda cerca [{q}] {} | {} | {:?}", v.id, v.name, v.channel.map(|c| c.name)); },
                Err(e) => println!("VERO sonda cerca [{q}]: {e}"),
            }
        }
    }
}
