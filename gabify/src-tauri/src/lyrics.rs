//! Testi delle canzoni. Prima quelli del file locale, poi BetterLyrics (parola per parola) e LRCLIB (riga per riga).
//! Quelli trovati restano in memoria su disco, cosi' funzionano anche senza rete.
use crate::{App, Track};
use quick_xml::events::{BytesStart, Event};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};

const AGENT: &str = "Bibus (https://github.com/nggsbnggsb-hash/bibus)";
const WAIT: Duration = Duration::from_secs(9);

/// Una parola, o una sillaba quando `s` (spazio dopo) e' falso.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Word {
    pub t: f64,
    pub e: f64,
    pub x: String,
    pub s: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Line {
    pub t: f64,
    pub e: f64,
    pub x: String,
    /// vuoto se si conosce solo il tempo della riga
    pub w: Vec<Word>,
    /// cori
    pub b: Vec<Word>,
    /// seconda voce: sta a destra
    pub r: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Lyrics {
    /// "word", "line", "plain", oppure "none"
    pub kind: String,
    pub from: String,
    pub lines: Vec<Line>,
}

impl Lyrics {
    fn new(from: &str, lines: Vec<Line>) -> Option<Self> {
        if lines.is_empty() {
            return None;
        }
        let kind = if lines.iter().any(|l| !l.w.is_empty()) { "word" } else if lines.iter().any(|l| l.t > 0.0) { "line" } else { "plain" };
        Some(Lyrics { kind: kind.into(), from: from.into(), lines })
    }
    fn rank(&self) -> u8 {
        match self.kind.as_str() { "word" => 3, "line" => 2, "plain" => 1, _ => 0 }
    }
}

/* ---------- lettere sosia ---------- */

/// Certi testi in rete hanno qualche lettera cirillica o greca identica a una latina (la \u{435} al posto della e):
/// alla vista e' uguale, ma i font la disegnano con un altro carattere.
fn twin(c: char) -> Option<char> {
    const FROM: &str = "\u{430}\u{435}\u{43e}\u{440}\u{441}\u{443}\u{445}\u{456}\u{458}\u{455}\u{501}\u{51b}\u{51d}\u{4bb}\u{410}\u{412}\u{415}\u{41a}\u{41c}\u{41d}\u{41e}\u{420}\u{421}\u{422}\u{425}\u{406}\u{408}\u{405}\u{3bf}\u{391}\u{392}\u{395}\u{396}\u{397}\u{399}\u{39a}\u{39c}\u{39d}\u{39f}\u{3a1}\u{3a4}\u{3a7}\u{450}\u{451}";
    const TO: &str = "aeopcyxijsdqwhABEKMHOPCTXIJSoABEZHIKMNOPTXèë";
    FROM.chars().position(|f| f == c).and_then(|i| TO.chars().nth(i))
}

fn latin(c: char) -> bool {
    c.is_alphabetic() && ((c as u32) < 0x370 || (0x1e00..0x1f00).contains(&(c as u32)))
}

/// Spazi strani in spazi normali, accenti staccati ricomposti e, se `twins`, lettere sosia riportate a latine.
/// Una parola che e' davvero in un altro alfabeto non si tocca.
fn neat(s: &str, twins: bool) -> String {
    use unicode_normalization::UnicodeNormalization;
    let s: String = s.nfc().filter(|c| !matches!(c, '\u{200b}'..='\u{200f}' | '\u{2060}' | '\u{feff}' | '\u{ad}')).map(|c| if c.is_whitespace() { ' ' } else { c }).collect();
    if !twins { return s; }
    s.split_inclusive(|c: char| !c.is_alphabetic()).map(|w| {
        if w.chars().all(|c| !c.is_alphabetic() || latin(c) || twin(c).is_some()) { w.chars().map(|c| twin(c).unwrap_or(c)).collect() } else { w.to_string() }
    }).collect()
}

impl Lyrics {
    fn tidy(mut self) -> Self {
        let (mut ours, mut other) = (0, 0);
        for c in self.lines.iter().flat_map(|l| l.x.chars()).filter(|c| c.is_alphabetic()) { if latin(c) { ours += 1 } else { other += 1 } }
        let twins = ours > other * 3;
        for l in &mut self.lines {
            l.x = neat(&l.x, twins);
            for w in l.w.iter_mut().chain(&mut l.b) { w.x = neat(&w.x, twins); }
        }
        self
    }
}

/* ---------- LRC ---------- */

/// "mm:ss.xx", "h:mm:ss.xxx", "12.3" o "12.3s" in secondi
fn clock(s: &str) -> Option<f64> {
    let s = s.trim().trim_end_matches('s');
    let mut total = 0.0;
    for part in s.split(':') {
        let v: f64 = part.parse().ok()?;
        if !v.is_finite() || v < 0.0 { return None; }
        total = total * 60.0 + v;
    }
    Some(total)
}

pub fn lrc(text: &str) -> Vec<Line> {
    let mut offset = 0.0;
    let mut out: Vec<Line> = vec![];
    for raw in text.lines() {
        let mut rest = raw.trim().trim_start_matches('\u{feff}');
        let mut times = vec![];
        while let Some((tag, after)) = rest.strip_prefix('[').and_then(|r| r.split_once(']')) {
            if let Some(t) = clock(tag) {
                times.push(t);
            } else if let Some(ms) = tag.strip_prefix("offset:") {
                offset = ms.trim().parse::<f64>().unwrap_or(0.0) / 1000.0;
            } else if !tag.split_once(':').is_some_and(|(k, _)| k.chars().all(|c| c.is_ascii_alphabetic() || c == '#')) {
                break; // [Ritornello]: fa parte del testo
            }
            rest = after.trim_start();
        }
        // LRC esteso: <mm:ss.xx>parola
        let mut words: Vec<Word> = vec![];
        let mut plain = String::new();
        if rest.contains('<') {
            let mut at = None;
            for (i, piece) in rest.split('<').enumerate() {
                let (time, body) = match piece.split_once('>') {
                    Some((t, b)) if i > 0 && clock(t).is_some() => (clock(t), b),
                    _ => (None, piece),
                };
                if let Some(t) = time {
                    if let Some(w) = words.last_mut().filter(|w| w.e == 0.0) { w.e = t; }
                    at = Some(t);
                }
                if let (Some(t), false) = (at, body.trim().is_empty()) {
                    words.push(Word { t, e: 0.0, x: body.trim().into(), s: body.ends_with(' ') });
                } 
                plain.push_str(body);
            }
        } else {
            plain = rest.to_string();
        }
        let plain = plain.trim().to_string();
        for t in &times {
            let shift = |v: f64| (v - offset).max(0.0);
            let w = if times.len() == 1 { words.iter().map(|w| Word { t: shift(w.t), e: if w.e > 0.0 { shift(w.e) } else { 0.0 }, ..w.clone() }).collect() } else { vec![] };
            out.push(Line { t: shift(*t), x: plain.clone(), w, ..Default::default() });
        }
    }
    out.sort_by(|a, b| a.t.total_cmp(&b.t));
    for i in 0..out.len() {
        let next = out.get(i + 1).map_or(out[i].t + 6.0, |n| n.t);
        let l = &mut out[i];
        if let Some(w) = l.w.last_mut().filter(|w| w.e == 0.0) { w.e = next.min(w.t + 1.5).max(w.t); }
        l.e = l.w.last().map_or(next, |w| w.e);
    }
    // le righe vuote servivano solo a chiudere quella prima
    out.retain(|l| !l.x.is_empty());
    out
}

fn plain(text: &str) -> Vec<Line> {
    text.lines().map(str::trim).filter(|l| !l.is_empty()).map(|l| Line { x: l.into(), ..Default::default() }).collect()
}

/// Testo di origine sconosciuta: LRC se ha dei tempi, altrimenti testo semplice
fn any(text: &str) -> Vec<Line> {
    Some(lrc(text)).filter(|l| !l.is_empty()).unwrap_or_else(|| plain(text))
}

/* ---------- TTML ---------- */

fn attr(e: &BytesStart, name: &str) -> Option<String> {
    e.attributes().flatten().find(|a| a.key.local_name().as_ref() == name).and_then(|a| Some(a.value.to_string()))
}

pub fn ttml(xml: &str) -> Option<Vec<Line>> {
    #[derive(Clone, Copy, PartialEq)]
    enum In { Plain, Word, Backing, Skip }
    let mut r = quick_xml::Reader::from_str(xml);
    let mut out: Vec<Line> = vec![];
    let (mut line, mut word): (Option<Line>, Option<Word>) = (None, None);
    let mut stack: Vec<In> = vec![];
    let mut lead: Option<String> = None;
    loop {
        let text = match r.read_event().ok()? {
            Event::Eof => break,
            Event::Start(e) => {
                match e.local_name().as_ref() {
                    "p" => {
                        let agent = attr(&e, "agent");
                        lead = lead.or_else(|| agent.clone());
                        // v1000 e' "tutti insieme"
                        let r = agent.is_some_and(|a| Some(&a) != lead.as_ref() && a != "v1000");
                        line = Some(Line { t: attr(&e, "begin").and_then(|v| clock(&v)).unwrap_or(0.0), e: attr(&e, "end").and_then(|v| clock(&v)).unwrap_or(0.0), r, ..Default::default() });
                        stack.clear();
                    }
                    "span" if line.is_some() => {
                        let role = attr(&e, "role").unwrap_or_default();
                        let time = attr(&e, "begin").and_then(|v| clock(&v)).zip(attr(&e, "end").and_then(|v| clock(&v)));
                        stack.push(match time {
                            _ if role.contains("translation") || role.contains("roman") => In::Skip,
                            _ if role == "x-bg" => In::Backing,
                            Some((t, e)) => { word = Some(Word { t, e: e.max(t), x: String::new(), s: false }); In::Word }
                            None => In::Plain,
                        });
                    }
                    _ => {}
                }
                continue;
            }
            Event::End(e) => {
                match e.local_name().as_ref() {
                    "p" => if let Some(mut l) = line.take() {
                        word = None;
                        let join = |w: &[Word]| w.iter().map(|w| format!("{}{}", w.x, if w.s { " " } else { "" })).collect::<String>().trim().to_string();
                        if !l.w.is_empty() { l.x = join(&l.w); } else if l.x.trim().is_empty() { l.w = std::mem::take(&mut l.b); l.x = join(&l.w); }
                        l.x = l.x.split_whitespace().collect::<Vec<_>>().join(" ");
                        if let (Some(a), Some(z)) = (l.w.first(), l.w.last()) { l.t = a.t; l.e = l.e.max(z.e); }
                        if !l.x.is_empty() { out.push(l); }
                    },
                    "span" => if stack.pop() == Some(In::Word) {
                        if let (Some(w), Some(l)) = (word.take(), line.as_mut()) {
                            let to = if stack.contains(&In::Backing) { &mut l.b } else { &mut l.w };
                            let (x, open) = (w.x.trim(), w.x.starts_with(char::is_whitespace));
                            if open { if let Some(p) = to.last_mut() { p.s = true; } }
                            if !x.is_empty() { to.push(Word { x: x.into(), s: w.x.ends_with(char::is_whitespace), ..w }); }
                        }
                    },
                    _ => {}
                }
                continue;
            }
            Event::Empty(e) if e.local_name().as_ref() == "br" => " ".to_string(),
            Event::Text(t) => t.to_string(),
            Event::CData(t) => t.to_string(),
            Event::GeneralRef(g) => match g.resolve_char_ref() {
                Ok(Some(c)) => c.to_string(),
                _ => quick_xml::escape::resolve_predefined_entity(&g).unwrap_or("").to_string(),
            },
            _ => continue,
        };
        let Some(l) = line.as_mut() else { continue };
        if stack.contains(&In::Skip) { continue; }
        if let Some(w) = word.as_mut() { w.x.push_str(&text); continue; }
        // tra una parola e l'altra: conta solo se c'e' uno spazio
        let done = if stack.contains(&In::Backing) { &mut l.b } else { &mut l.w };
        match done.last_mut() {
            Some(p) if text.trim().is_empty() => p.s = true,
            Some(p) => { p.x.push_str(text.trim()); p.s = text.ends_with(char::is_whitespace); }
            None => l.x.push_str(&text),
        }
    }
    out.sort_by(|a, b| a.t.total_cmp(&b.t));
    Some(out)
}

/* ---------- dove cercare ---------- */

/// "Brano (feat. Tizio) [Official Video]" -> "Brano"
fn bare(title: &str) -> String {
    let mut out = title.to_string();
    for (a, b) in [('(', ')'), ('[', ']')] {
        while let Some(i) = out.find(a) {
            let Some(j) = out[i..].find(b).map(|j| i + j) else { break };
            let inside = out[i + 1..j].to_lowercase();
            // remix, live e simili sono un'altra canzone: quelli restano
            if !["feat", "ft.", "ft ", "with ", "prod", "official", "video", "audio", "lyric", "visual", "remaster", "explicit", "clip"].iter().any(|k| inside.contains(k)) { break; }
            out.replace_range(i..=j, "");
        }
    }
    let low = out.to_lowercase();
    if let Some(i) = [" feat. ", " ft. ", " feat "].iter().filter_map(|k| low.find(k)).min().filter(|i| out.is_char_boundary(*i)) { out.truncate(i); }
    let out = out.split_whitespace().collect::<Vec<_>>().join(" ");
    if out.is_empty() { title.trim().into() } else { out }
}

fn flat(s: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    s.nfkd().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// Titolo e artista da cercare. I video hanno spesso "Artista - Titolo".
fn names(t: &Track) -> (String, String) {
    let (mut title, mut artist) = (bare(&t.title), t.artist.trim().trim_end_matches(" - Topic").to_string());
    if let Some((a, b)) = title.clone().split_once(" - ") {
        let (fa, fb) = (flat(a), flat(&artist));
        if !fa.is_empty() && (fb.is_empty() || fb.contains(&fa) || fa.contains(&fb)) {
            if artist.is_empty() { artist = a.trim().into(); }
            title = b.trim().into();
        }
    }
    (title, artist)
}

async fn ask(http: &reqwest::Client, url: &str, q: &[(&str, String)]) -> Result<Option<String>, String> {
    let r = http.get(url).query(q).header("User-Agent", AGENT).header("Accept", "application/json").timeout(WAIT).send().await.map_err(|e| e.to_string())?;
    match r.status().as_u16() {
        200 => r.text().await.map(Some).map_err(|e| e.to_string()),
        // 401: BetterLyrics risponde cosi' per i brani che non ha gia' pronti
        400 | 401 | 404 => Ok(None),
        n => Err(format!("{n}")),
    }
}

/// Un testo che finisce ben dopo il brano e' di un'altra versione
fn fits(lines: &[Line], duration: u32) -> bool {
    duration == 0 || lines.iter().map(|l| l.t).fold(0.0, f64::max) <= duration as f64 + 3.0
}

async fn better(http: &reqwest::Client, t: &Track) -> Result<Option<Lyrics>, String> {
    let (s, a) = names(t);
    let mut q = vec![("s", s), ("a", a)];
    if t.duration > 0 { q.push(("d", t.duration.to_string())); }
    if !t.album.is_empty() { q.push(("al", t.album.clone())); }
    let Some(body) = ask(http, "https://lyrics-api.boidu.dev/getLyrics", &q).await? else { return Ok(None) };
    let v: serde_json::Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let lines = v["ttml"].as_str().and_then(ttml).unwrap_or_default();
    Ok(Lyrics::new("BetterLyrics", lines).filter(|l| fits(&l.lines, t.duration)))
}

fn from_lrclib(v: &serde_json::Value, duration: u32) -> Option<Lyrics> {
    let text = |k: &str| v[k].as_str().filter(|s| !s.trim().is_empty());
    let synced = text("syncedLyrics").map(lrc).filter(|l| !l.is_empty() && fits(l, duration));
    Lyrics::new("LRCLIB", synced.or_else(|| text("plainLyrics").map(plain))?)
}

async fn lrclib(http: &reqwest::Client, t: &Track) -> Result<Option<Lyrics>, String> {
    let (title, artist) = names(t);
    let first = artist.split([',', '&']).next().unwrap_or("").trim().to_string();
    let mut found: Option<Lyrics> = None;
    if t.duration > 0 {
        let q = [("track_name", title.clone()), ("artist_name", artist.clone()), ("album_name", t.album.clone()), ("duration", t.duration.to_string())];
        if let Some(b) = ask(http, "https://lrclib.net/api/get", &q).await? {
            found = serde_json::from_str(&b).ok().and_then(|v| from_lrclib(&v, t.duration));
            if found.as_ref().is_some_and(|l| l.rank() > 1) { return Ok(found); }
        }
    }
    let Some(b) = ask(http, "https://lrclib.net/api/search", &[("track_name", title.clone()), ("artist_name", first.clone())]).await? else { return Ok(found) };
    let list: Vec<serde_json::Value> = serde_json::from_str(&b).unwrap_or_default();
    let (ft, fa) = (flat(&title), flat(&first));
    let mut hits: Vec<(f64, Lyrics)> = list.iter().filter(|v| {
        let a = flat(v["artistName"].as_str().unwrap_or(""));
        flat(&bare(v["trackName"].as_str().unwrap_or(""))) == ft && (a.contains(&fa) || (!a.is_empty() && fa.contains(&a)))
    }).filter_map(|v| {
        let gap = if t.duration == 0 { 0.0 } else { (v["duration"].as_f64().unwrap_or(0.0) - t.duration as f64).abs() };
        let mut l = from_lrclib(v, t.duration)?;
        // con una durata diversa i tempi non tornano: tengo solo le parole
        if gap > 4.0 && l.kind != "plain" { l = Lyrics::new("LRCLIB", l.lines.into_iter().map(|l| Line { x: l.x, ..Default::default() }).collect())?; }
        Some((gap, l))
    }).collect();
    hits.sort_by(|a, b| b.1.rank().cmp(&a.1.rank()).then(a.0.total_cmp(&b.0)));
    if let Some((_, l)) = hits.into_iter().next().filter(|(_, l)| l.rank() > found.as_ref().map_or(0, Lyrics::rank)) { found = Some(l); }
    Ok(found)
}

fn local(path: &Path) -> Option<Lyrics> {
    if let Ok(b) = std::fs::read(path.with_extension("lrc")) {
        if let Some(l) = Lyrics::new("file", any(&String::from_utf8_lossy(&b))) { return Some(l); }
    }
    use lofty::{file::TaggedFileExt, tag::ItemKey};
    let f = lofty::probe::Probe::open(path).ok()?.options(lofty::config::ParseOptions::new().read_cover_art(false)).guess_file_type().ok()?.read().ok()?;
    let text = f.tags().iter().find_map(|t| t.get_string(&ItemKey::Lyrics).map(str::to_string))?;
    Lyrics::new("file", any(&text))
}

impl App {
    pub async fn lyrics(&self, t: Track) -> Result<Lyrics, String> {
        self.find_lyrics(t).await.map(Lyrics::tidy)
    }

    async fn find_lyrics(&self, t: Track) -> Result<Lyrics, String> {
        use sha2::Digest;
        let key: String = sha2::Sha256::digest(format!("1|{}|{}|{}", flat(&t.title), flat(&t.artist), t.duration)).iter().take(16).map(|b| format!("{b:02x}")).collect();
        let file = self.cache.join("testi").join(key + ".json");
        let mut own = None;
        if t.source == "local" {
            let p = std::path::PathBuf::from(&t.id);
            own = tauri::async_runtime::spawn_blocking(move || local(&p)).await.ok().flatten();
            if own.as_ref().is_some_and(|l| l.rank() > 1) { return Ok(own.unwrap()); }
        }
        if let Some(l) = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()) { return Ok(l); }
        if names(&t).0.is_empty() { return Ok(own.unwrap_or_default()); }
        let (a, b) = {
            // partono insieme; se arrivano le parole non aspetto l'altro
            let (one, two) = (better(&self.http, &t), lrclib(&self.http, &t));
            tokio::pin!(one, two);
            tokio::select! {
                a = &mut one => if matches!(&a, Ok(Some(l)) if l.rank() == 3) { (a, Ok(None)) } else { let b = two.await; (a, b) },
                b = &mut two => { let a = one.await; (a, b) }
            }
        };
        let failed = a.is_err() || b.is_err();
        let why = a.as_ref().err().or(b.as_ref().err()).cloned().unwrap_or_default();
        let best = [a.ok().flatten(), b.ok().flatten(), own].into_iter().flatten().reduce(|x, y| if y.rank() > x.rank() { y } else { x });
        match best {
            Some(l) => {
                // se una fonte non ha risposto non fisso il ripiego: la prossima volta riprovo
                if !failed || l.rank() == 3 {
                    let _ = std::fs::create_dir_all(file.parent().unwrap());
                    let _ = serde_json::to_vec(&l).map(|b| std::fs::write(&file, b));
                }
                Ok(l)
            }
            None if failed => Err(why),
            None => Ok(Lyrics { kind: "none".into(), ..Default::default() }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lrc_semplice_ed_esteso() {
        let l = lrc("[ar:Io]\n[offset:0]\n[00:05.00]prima riga\n[00:08.50]\n[00:10.00][00:20.00]ritorna\n[00:30.00]<00:30.00>una <00:30.50>due<00:31.00>");
        assert_eq!(l.iter().map(|l| (l.t, l.e, l.x.as_str())).collect::<Vec<_>>(), [(5.0, 8.5, "prima riga"), (10.0, 20.0, "ritorna"), (20.0, 30.0, "ritorna"), (30.0, 31.0, "una due")]);
        assert_eq!(l[3].w, [Word { t: 30.0, e: 30.5, x: "una".into(), s: true }, Word { t: 30.5, e: 31.0, x: "due".into(), s: false }]);
        assert_eq!(any("[Strofa]\nsolo parole").iter().map(|l| l.x.as_str()).collect::<Vec<_>>(), ["[Strofa]", "solo parole"]);
        assert_eq!(clock("1:02:03.5"), Some(3723.5));
        assert!(clock("ti:x").is_none());
    }

    #[test]
    fn ttml_con_sillabe_cori_e_voci() {
        let x = r#"<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata"><head><metadata><ttm:agent type="person" xml:id="v1"/></metadata></head><body dur="20"><div>
        <p begin="1.0" end="3.5" ttm:agent="v1"><span begin="1.0" end="1.4">lu</span><span begin="1.4" end="2">na</span> <span begin="2" end="3">&amp; mare</span><span ttm:role="x-bg"><span begin="3" end="3.2">(oh</span> <span begin="3.2" end="3.5">oh)</span></span></p>
        <p begin="0:05.250" end="6" ttm:agent="v2"><span begin="5.25" end="6">s&#236;</span><span ttm:role="x-translation">yes</span></p>
        <p begin="8" end="9" ttm:agent="v1">riga intera</p></div></body></tt>"#;
        let l = ttml(x).unwrap();
        assert_eq!(l.iter().map(|l| (l.t, l.e, l.x.as_str(), l.r)).collect::<Vec<_>>(), [(1.0, 3.5, "luna & mare", false), (5.25, 6.0, "sì", true), (8.0, 9.0, "riga intera", false)]);
        assert_eq!(l[0].w.iter().map(|w| (w.x.as_str(), w.s)).collect::<Vec<_>>(), [("lu", false), ("na", true), ("& mare", false)]);
        assert_eq!(l[0].b.iter().map(|w| w.x.as_str()).collect::<Vec<_>>(), ["(oh", "oh)"]);
        assert_eq!(Lyrics::new("x", l).unwrap().kind, "word");
        assert!(ttml("<tt><p>").is_none_or(|l| l.is_empty()));
    }

    #[test]
    fn lettere_sosia() {
        let l = |x: &str| Lyrics { kind: "plain".into(), from: String::new(), lines: vec![Line { x: x.into(), ..Default::default() }] }.tidy().lines.remove(0).x;
        assert_eq!(l("la lun\u{435} \u{435} il\u{2005}m\u{430}re, perche\u{301} no"), "la lune e il mare, perché no");
        assert_eq!(l("io dico привет a tutti quanti stasera"), "io dico привет a tutti quanti stasera");
        assert_eq!(l("он поёт"), "он поёт"); // un testo davvero russo resta com'e'
        assert_eq!("aeo".chars().count(), "\u{430}\u{435}\u{43e}".chars().filter_map(twin).count());
        assert_eq!(twin('\u{451}'), Some('ë'));
        assert_eq!(twin('\u{3a7}'), Some('X'));
    }

    /// Che caratteri fuori dal comune ci sono nei testi veri (solo codici e quantita') e quante durate si recuperano.
    /// `cargo test testi_dal_vero_artista -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn testi_dal_vero_artista() {
        let http = reqwest::Client::new();
        let rp = rustypipe::client::RustyPipe::builder().no_storage().build().unwrap();
        for name in ["Artie 5ive", "Pinguini Tattici Nucleari", "The Weeknd"] {
            let at = std::time::Instant::now();
            let p = crate::youtube::artist(&rp, name, None, None).await.unwrap();
            let (n, none, ta) = (p.tracks.len(), p.tracks.iter().filter(|t| t.duration == 0).count(), at.elapsed().as_millis());
            let ids: Vec<String> = p.tracks.iter().filter(|t| t.duration == 0).map(|t| t.id.clone()).collect();
            let at = std::time::Instant::now();
            let only = crate::youtube::lengths(&rp, p.lists.clone(), vec![]).await;
            let tl = at.elapsed().as_millis();
            let all = crate::youtube::lengths(&rp, p.lists.clone(), ids.clone()).await;
            println!("DURATE {name}: brani {n}, senza durata {none}, profilo {ta}ms, elenchi {:?} -> {} in {tl}ms, tutti -> {} in {}ms", p.lists.len(), ids.iter().filter(|i| only.contains_key(*i)).count(), ids.iter().filter(|i| all.contains_key(*i)).count(), at.elapsed().as_millis() - tl);
        }
        for q in ["Artie 5ive", "Artie 5ive Rondodasosa", "Shiva", "Sfera Ebbasta", "Geolier"] {
            for t in crate::youtube::search(&rp, q).await.unwrap_or_default().into_iter().take(10) {
                for l in [better(&http, &t).await, lrclib(&http, &t).await].into_iter().flatten().flatten() {
                    let odd = |l: &Lyrics| { let mut m = std::collections::BTreeMap::<String, u32>::new(); for c in l.lines.iter().flat_map(|l| l.x.chars()).filter(|c| *c as u32 > 0xff && !"’‘“”…–—".contains(*c)) { *m.entry(format!("U+{:04X}", c as u32)).or_default() += 1; } m };
                    let (a, e) = (odd(&l), l.lines.iter().flat_map(|l| l.x.chars()).filter(|c| *c == 'e').count());
                    let from = l.from.clone();
                    if !a.is_empty() { println!("STRANI {:<30.30} {from:<12} e={e} {a:?} -> dopo {:?}", t.title, odd(&l.tidy())); }
                }
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    }

    #[test]
    fn nomi_da_cercare() {
        let n = |t: &str, a: &str| names(&Track { title: t.into(), artist: a.into(), ..Default::default() });
        assert_eq!(n("Lena Corvi - Vetro (Official Video) [HD audio]", "Lena Corvi"), ("Vetro".into(), "Lena Corvi".into()));
        assert_eq!(n("Vetro (feat. Marea)", "Lena Corvi"), ("Vetro".into(), "Lena Corvi".into()));
        assert_eq!(n("Vetro (Notte Remix)", "Marea").0, "Vetro (Notte Remix)");
        assert_eq!(n("Est - Ovest", "Marea").0, "Est - Ovest");
    }

    #[test]
    fn testo_accanto_al_file() {
        let d = std::env::temp_dir().join(format!("bibus-lrc-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.lrc"), "[00:01.00]una riga").unwrap();
        let l = local(&d.join("a.flac"));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(l.unwrap().kind, "line");
        if let Ok(p) = std::env::var("BIBUS_FLAC") { assert_eq!(local(Path::new(&p)).unwrap().kind, "word"); }
    }

    /// Solo conteggi, mai il testo. `cargo test testi_dal_vero -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn testi_dal_vero() {
        let mut rd = csv::Reader::from_path(std::env::var("BIBUS_ELENCO").unwrap()).unwrap();
        let head = rd.headers().unwrap().clone();
        let col = |k: &str| head.iter().position(|h| h.to_lowercase().contains(k)).unwrap();
        let (ct, ca) = (col("track name"), col("artist name"));
        let http = reqwest::Client::new();
        let rp = rustypipe::client::RustyPipe::builder().no_storage().build().unwrap();
        let mut tot = std::collections::BTreeMap::<String, u32>::new();
        for r in rd.records().flatten().take(40) {
            // come nell'app: titolo e durata sono quelli di YouTube Music
            let Some(t) = crate::youtube::search(&rp, &format!("{} {}", &r[ct], &r[ca])).await.ok().and_then(|v| v.into_iter().next()) else { continue };
            let at = std::time::Instant::now();
            let show = |r: &Result<Option<Lyrics>, String>| match r {
                Ok(Some(l)) => format!("{} righe {} parole {} cori {} destra {} ultima {:.0}", l.kind, l.lines.len(), l.lines.iter().map(|l| l.w.len()).sum::<usize>(), l.lines.iter().filter(|l| !l.b.is_empty()).count(), l.lines.iter().filter(|l| l.r).count(), l.lines.last().unwrap().e),
                Ok(None) => "niente".into(),
                Err(e) => format!("ERR {}", e.chars().take(80).collect::<String>()),
            };
            let a = better(&http, &t).await;
            let ta = at.elapsed().as_millis();
            let b = lrclib(&http, &t).await;
            println!("TESTI {:<34.34} {:>4}s | {ta:>5}ms {} | {:>5}ms {}", t.title, t.duration, show(&a), at.elapsed().as_millis() - ta, show(&b));
            let best = [a.ok().flatten(), b.ok().flatten()].into_iter().flatten().max_by_key(Lyrics::rank).map_or("niente".into(), |l| l.kind);
            *tot.entry(best).or_default() += 1;
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        println!("TOTALE {tot:?}");
    }
}
