//! Sincronizzazione tra due dispositivi sulla stessa rete. Uno mostra un codice, l'altro lo scrive: preferiti, playlist
//! e temi salvati si uniscono, poi la connessione si chiude. Nessun server esterno, niente resta in ascolto.
//!
//! Il codice contiene l'indirizzo locale e un segreto usa e getta. Le chiavi nascono da SPAKE2: chi ascolta la rete non
//! puo' provare i codici per conto suo, e dal vivo dopo pochi tentativi sbagliati l'ascolto si chiude.
//!
//! I due si cercano a vicenda: chi scrive il codice chiama l'indirizzo che contiene, e intanto chi lo mostra chiama i
//! dispositivi della rete. Basta che passi una delle due direzioni, quindi il firewall di un PC non blocca il telefono.
use crate::{youtube::valid_id, App, Shared, Track};
use chacha20poly1305::{aead::Aead, ChaCha20Poly1305, KeyInit};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use spake2::{Ed25519Group, Identity, Password, Spake2};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    net::{Ipv4Addr, SocketAddrV4},
    path::PathBuf,
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::timeout,
};

const PORT: u16 = 47823;
/// Dove chi scrive il codice aspetta di essere chiamato.
const BACK: u16 = PORT + 4;
const MAGIC: &[u8] = b"BIBUSSY1";
const LIMIT: usize = 16 << 20;
const LASTS: Duration = Duration::from_secs(300);
const FAVORITES: &str = "Preferiti";
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// ---------- codice ----------

/// Lunghezza del codice, bit di indirizzo da scrivere, parte fissa: le reti di casa danno codici corti.
const NETS: [(usize, u32, u32); 4] = [(8, 16, 0xC0A8_0000), (9, 20, 0xAC10_0000), (10, 24, 0x0A00_0000), (12, 32, 0)];

fn encode(ip: Ipv4Addr, slot: u16, secret: u64) -> String {
    let ip = u32::from(ip);
    let (len, bits, _) = *NETS.iter().find(|(_, bits, net)| *bits == 32 || ip >> bits == net >> bits).unwrap();
    let free = len as u32 * 5 - bits - 2;
    let v = (((ip as u64) & ((1u64 << bits) - 1)) << (free + 2)) | ((slot as u64 & 3) << free) | (secret & ((1 << free) - 1));
    (0..len).rev().map(|i| ALPHABET[(v >> (i * 5)) as usize & 31] as char).collect()
}

fn clean(code: &str) -> String {
    let code = code.trim().to_uppercase();
    code.strip_prefix("BIBUS:").unwrap_or(&code).chars().filter(|c| c.is_alphanumeric()).map(|c| match c { 'O' => '0', 'I' | 'L' => '1', c => c }).collect()
}

fn decode(code: &str) -> Option<SocketAddrV4> {
    let (len, bits, net) = *NETS.iter().find(|n| n.0 == code.len())?;
    let mut v = 0u64;
    for c in code.bytes() {
        v = v << 5 | ALPHABET.iter().position(|a| *a == c)? as u64;
    }
    let free = len as u32 * 5 - bits - 2;
    let host = (v >> (free + 2)) as u32;
    Some(SocketAddrV4::new((net | host).into(), PORT + (v >> free & 3) as u16))
}

/// Gli indirizzi sulla rete di casa, il migliore per primo, scartando VPN, container e rete mobile.
fn local_ips() -> Vec<Ipv4Addr> {
    let skip = ["lo", "tun", "tap", "wg", "docker", "podman", "br-", "virbr", "lxc", "incus", "waydroid", "veth", "vmnet", "vbox", "tailscale", "zt", "rmnet", "ccmni", "ppp", "vethernet"];
    let main = std::net::UdpSocket::bind("0.0.0.0:0").and_then(|s| s.connect("8.8.8.8:80").and(s.local_addr())).ok().map(|a| a.ip());
    let mut found: Vec<(bool, Ipv4Addr)> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !skip.iter().any(|s| i.name.to_lowercase().starts_with(s)))
        .filter_map(|i| match i.ip() {
            // su Linux le schede vere hanno un dispositivo dietro, quelle virtuali no
            std::net::IpAddr::V4(ip) if ip.is_private() => Some((std::path::Path::new("/sys/class/net").join(&i.name).join("device").exists(), ip)),
            _ => None,
        })
        .collect();
    found.sort_by_key(|(real, ip)| (Some((*ip).into()) != main, !real, ip.octets()[0] != 192));
    found.into_iter().map(|(_, ip)| ip).collect()
}

fn same_net(a: Ipv4Addr, b: Ipv4Addr) -> bool {
    a.octets()[..3] == b.octets()[..3]
}

/// Chiama a ripetizione tutti i vicini finche' uno risponde: e' chi sta scrivendo il codice.
async fn search(mine: &[Ipv4Addr]) -> TcpStream {
    loop {
        let mut calls = tokio::task::JoinSet::new();
        for ip in mine {
            let [a, b, c, d] = ip.octets();
            for n in (1..255).filter(|n| *n != d) {
                calls.spawn(timeout(Duration::from_millis(1200), TcpStream::connect((Ipv4Addr::new(a, b, c, n), BACK))));
            }
        }
        while let Some(r) = calls.join_next().await {
            if let Ok(Ok(Ok(io))) = r {
                return io;
            }
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
    }
}

/// Chiama l'indirizzo del codice, riprovando.
async fn call(at: SocketAddrV4) -> TcpStream {
    loop {
        if let Ok(Ok(io)) = timeout(Duration::from_secs(4), TcpStream::connect(at)).await {
            return io;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

async fn answer(l: &Option<TcpListener>) -> TcpStream {
    loop {
        match l {
            Some(l) => if let Ok((io, _)) = l.accept().await { return io },
            None => std::future::pending().await,
        }
    }
}

// ---------- contenuto ----------

/// Quello che ha senso anche altrove: i brani di YouTube. I file locali senza ID restano dove sono.
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
pub(crate) struct Data {
    pub lists: BTreeMap<String, Vec<Value>>,
    pub themes: BTreeMap<String, Value>,
}

/// Com'erano le cose dopo l'ultima volta con quel dispositivo: serve a distinguere "aggiunto qui" da "tolto la'".
#[derive(Serialize, Deserialize, Default, Clone)]
pub(crate) struct Base {
    pub lists: BTreeMap<String, Vec<String>>,
    pub themes: BTreeMap<String, Value>,
    /// artisti seguiti e album preferiti; assente se di la' c'era un Bibus che non li conosceva
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kept: Option<BTreeMap<String, Vec<String>>>,
}

/// Le cose arrivate con la 13: un Bibus piu' vecchio le ignora, e se non le manda qui non si tocca niente.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
struct More {
    kept: BTreeMap<String, Vec<Value>>,
    heard: crate::heard::Heard,
}

const KEPT: [&str; 2] = ["artists", "albums"];

fn text(v: &Value, k: &str, max: usize) -> String {
    v[k].as_str().unwrap_or_default().chars().take(max).collect()
}

/// Un'immagine di Google e di nessun altro: l'indirizzo puo' arrivare da un'altra persona.
fn picture(v: &Value, k: &str) -> String {
    let u = text(v, k, 500);
    let host = u.strip_prefix("https://").and_then(|r| r.split('/').next()).unwrap_or_default();
    if [".googleusercontent.com", ".ggpht.com", ".ytimg.com"].iter().any(|h| host.ends_with(h)) { u } else { String::new() }
}

pub(crate) fn artist_key(v: &Value) -> Option<String> {
    let (id, name) = (text(v, "id", 40), text(v, "name", 200).trim().to_lowercase());
    if !id.is_empty() { Some(id) } else if !name.is_empty() { Some(format!("n:{name}")) } else { None }
}

pub(crate) fn good_artist(v: &Value) -> Option<Value> {
    let name = text(v, "name", 200);
    let id = Some(text(v, "id", 40)).filter(|i| i.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')).unwrap_or_default();
    (!name.trim().is_empty()).then(|| json!({ "id": id, "name": name, "image": picture(v, "image"), "subscribers": v["subscribers"].as_u64() }))
}

fn good_album(v: &Value) -> Option<Value> {
    let id = text(v, "id", 40);
    (id.starts_with("MPRE")).then(|| json!({ "id": id, "title": text(v, "title", 300), "artist": text(v, "artist", 300), "kind": text(v, "kind", 10), "year": v["year"].as_u64(), "cover": picture(v, "cover") }))
}

fn kept_key(kind: &str, v: &Value) -> Option<String> {
    if kind == "artists" { artist_key(v) } else { v["id"].as_str().map(Into::into) }
}

fn kept_good(kind: &str, l: &Value) -> Vec<Value> {
    let mut seen = HashSet::new();
    l.as_array().into_iter().flatten().filter_map(|v| if kind == "artists" { good_artist(v) } else { good_album(v) }).filter(|v| seen.insert(kept_key(kind, v))).take(2000).collect()
}

/// Unione di due elenchi: cio' che entrambi ricordavano e da una parte non c'e' piu', e' stato tolto.
pub(crate) fn union(a: &[Value], b: &[Value], old: &HashSet<String>, key: impl Fn(&Value) -> Option<String>) -> Vec<Value> {
    let ids = |l: &[Value]| l.iter().filter_map(&key).collect::<HashSet<_>>();
    let (ka, kb) = (ids(a), ids(b));
    let gone = |v: &&Value, other: &HashSet<String>| key(v).is_some_and(|k| !other.contains(&k) && old.contains(&k));
    a.iter().filter(|v| !gone(v, &kb)).chain(b.iter().filter(|v| key(v).is_some_and(|k| !ka.contains(&k)) && !gone(v, &ka))).cloned().collect()
}

/// Cio' che i due ricordi hanno in comune.
pub(crate) fn both(a: Option<&Vec<String>>, b: Option<&Vec<String>>) -> HashSet<String> {
    match (a, b) { (Some(a), Some(b)) => a.iter().filter(|x| b.contains(x)).cloned().collect(), _ => HashSet::new() }
}

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
pub struct Outcome {
    pub peer: String,
    pub added: usize,
    pub removed: usize,
    /// brani solo locali, che non si possono spostare
    pub local: usize,
}

/// L'ID YouTube di un brano, anche se scaricato: il nome del file finisce con `[id]`.
pub(crate) fn key(t: &Value) -> Option<String> {
    let id = t["id"].as_str()?;
    let id = if t["source"] == "youtube" { id } else { id.rsplit_once('[')?.1.split_once(']')?.0 };
    valid_id(id).then(|| id.to_string())
}

pub(crate) fn portable(t: &Value) -> Option<Value> {
    let id = key(t)?;
    let text = |k: &str| t[k].as_str().unwrap_or_default().chars().take(400).collect::<String>();
    let cover = match text("cover") {
        c if c.starts_with("https://") => c,
        _ => format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"),
    };
    serde_json::to_value(Track {
        source: "youtube".into(),
        title: text("title"),
        artist: text("artist"),
        album: text("album"),
        duration: t["duration"].as_u64().unwrap_or(0) as u32,
        quality: "YouTube Music".into(),
        cover,
        id,
    })
    .ok()
}

fn good_name(n: &str) -> bool {
    !n.is_empty() && n != "__proto__"
}

/// Dal contenuto delle impostazioni a quello da spedire, piu' il numero di brani che restano qui.
fn export(playlists: &Value, themes: &Value) -> (Data, usize) {
    let (mut d, mut local) = (Data::default(), 0);
    for (name, list) in playlists.as_object().into_iter().flatten().filter(|(n, _)| good_name(n)) {
        let all = list.as_array().map(Vec::as_slice).unwrap_or_default();
        let mut seen = HashSet::new();
        let ok: Vec<Value> = all.iter().filter_map(portable).filter(|t| seen.insert(key(t))).collect();
        let left = all.iter().filter(|t| key(t).is_none()).count();
        local += left;
        if ok.is_empty() && left > 0 && name != FAVORITES {
            continue; // playlist di soli file locali: di la' sarebbe vuota
        }
        d.lists.insert(name.clone(), ok);
    }
    d.lists.entry(FAVORITES.into()).or_default();
    d.themes = themes.as_object().into_iter().flatten().filter(|(n, v)| good_name(n) && v.is_object()).map(|(n, v)| (n.clone(), v.clone())).collect();
    (d, local)
}

/// Quello che arriva dalla rete passa dagli stessi controlli di quello che parte.
pub(crate) fn checked(d: Data) -> Data {
    export(&json!(d.lists), &json!(d.themes)).0
}

fn base_of(d: &Data) -> Base {
    Base { lists: d.lists.iter().map(|(n, l)| (n.clone(), l.iter().filter_map(key).collect())).collect(), themes: d.themes.clone(), kept: None }
}

/// Se i due ricordi non coincidono (una volta interrotta a meta') vale solo cio' su cui concordano: nel dubbio non si cancella.
pub(crate) fn agree(a: Base, b: &Base) -> Base {
    Base {
        lists: a.lists.into_iter().filter_map(|(n, l)| {
            let other: HashSet<&String> = b.lists.get(&n)?.iter().collect();
            Some((n, l.into_iter().filter(|i| other.contains(i)).collect()))
        }).collect(),
        themes: a.themes.into_iter().filter(|(n, v)| b.themes.get(n) == Some(v)).collect(),
        kept: None,
    }
}

pub(crate) fn merge(a: &Data, b: &Data, base: &Base) -> Data {
    let mut out = Data::default();
    for name in a.lists.keys().chain(b.lists.keys()).collect::<std::collections::BTreeSet<_>>() {
        let old: Option<HashSet<&str>> = base.lists.get(name).map(|l| l.iter().map(String::as_str).collect());
        let known = |t: &Value| key(t).is_some_and(|k| old.as_ref().is_some_and(|o| o.contains(k.as_str())));
        let list = match (a.lists.get(name), b.lists.get(name)) {
            (Some(a), Some(b)) => {
                let (ka, kb): (HashSet<_>, HashSet<_>) = (a.iter().map(key).collect(), b.iter().map(key).collect());
                a.iter().filter(|t| kb.contains(&key(t)) || !known(t)).chain(b.iter().filter(|t| !ka.contains(&key(t)) && !known(t))).cloned().collect()
            }
            // manca da una parte: cancellata la', a meno che qui non sia nuova o cresciuta nel frattempo
            (Some(l), None) | (None, Some(l)) => {
                if old.is_some() && l.iter().all(known) {
                    continue;
                }
                l.clone()
            }
            (None, None) => continue,
        };
        out.lists.insert(name.clone(), list);
    }
    for name in a.themes.keys().chain(b.themes.keys()) {
        let (x, y, old) = (a.themes.get(name), b.themes.get(name), base.themes.get(name));
        let v = match (x, y) {
            (Some(x), Some(y)) => if Some(x) == old { y } else { x },
            (Some(v), None) | (None, Some(v)) if Some(v) != old => v,
            _ => continue,
        };
        out.themes.insert(name.clone(), v.clone());
    }
    out
}

/// Porta il risultato nelle impostazioni: file locali e versioni scaricate restano al loro posto.
pub(crate) fn apply(playlists: &Value, merged: &Data) -> (Value, usize, usize) {
    let (mut out, mut added, mut removed) = (Map::new(), 0, 0);
    let empty = Map::new();
    let now = playlists.as_object().unwrap_or(&empty);
    let names: Vec<&String> = now.keys().chain(merged.lists.keys().filter(|n| !now.contains_key(*n))).collect();
    for name in names {
        let mine = now.get(name).and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
        let theirs = merged.lists.get(name);
        let want: HashMap<String, &Value> = theirs.into_iter().flatten().filter_map(|t| Some((key(t)?, t))).collect();
        let mut list: Vec<Value> = mine.iter().filter(|t| key(t).is_none_or(|k| want.contains_key(&k))).cloned().collect();
        removed += mine.len() - list.len();
        let have: HashSet<String> = mine.iter().filter_map(key).collect();
        for t in theirs.into_iter().flatten().filter(|t| key(t).is_some_and(|k| !have.contains(&k))) {
            list.push(t.clone());
            added += 1;
        }
        if theirs.is_some() || !list.is_empty() {
            out.insert(name.clone(), list.into());
        }
    }
    (out.into(), added, removed)
}

// ---------- canale cifrato ----------

struct Channel {
    io: TcpStream,
    send: (ChaCha20Poly1305, u64),
    recv: (ChaCha20Poly1305, u64),
}

async fn put(io: &mut TcpStream, bytes: &[u8]) -> std::io::Result<()> {
    io.write_all(&(bytes.len() as u32).to_be_bytes()).await?;
    io.write_all(bytes).await?;
    io.flush().await
}

async fn get(io: &mut TcpStream, limit: usize) -> Result<Vec<u8>, String> {
    let lost = |_| "Connessione interrotta.".to_string();
    let n = io.read_u32().await.map_err(lost)? as usize;
    if n > limit {
        return Err("Risposta non valida.".into());
    }
    let mut b = Vec::new();
    io.take(n as u64).read_to_end(&mut b).await.map_err(lost)?;
    if b.len() == n { Ok(b) } else { Err("Connessione interrotta.".into()) }
}

fn nonce(n: &mut u64) -> [u8; 12] {
    let mut b = [0; 12];
    b[4..].copy_from_slice(&n.to_be_bytes());
    *n += 1;
    b
}

impl Channel {
    fn new(io: TcpStream, secret: &[u8], host: bool) -> Self {
        let make = |label: &[u8]| (ChaCha20Poly1305::new(&Sha256::new().chain_update(label).chain_update(secret).finalize()), 0);
        let (h, g) = (make(b"bibus host"), make(b"bibus guest"));
        let (send, recv) = if host { (h, g) } else { (g, h) };
        Self { io, send, recv }
    }

    async fn put<T: Serialize>(&mut self, v: &T) -> Result<(), String> {
        let text = serde_json::to_vec(v).map_err(|e| e.to_string())?;
        let n = nonce(&mut self.send.1);
        let sealed = self.send.0.encrypt(&n.into(), text.as_slice()).map_err(|e| e.to_string())?;
        put(&mut self.io, &sealed).await.map_err(|_| "Connessione interrotta.".to_string())
    }

    /// `None`: la chiave non e' quella, cioe' il codice era sbagliato.
    async fn get<T: serde::de::DeserializeOwned>(&mut self) -> Result<Option<T>, String> {
        let sealed = get(&mut self.io, LIMIT).await?;
        let n = nonce(&mut self.recv.1);
        let Ok(text) = self.recv.0.decrypt(&n.into(), sealed.as_slice()) else { return Ok(None) };
        serde_json::from_slice(&text).map(Some).map_err(|_| "Aggiorna Bibus su entrambi i dispositivi.".into())
    }
}

fn pake(code: &str, host: bool) -> (Spake2<Ed25519Group>, Vec<u8>) {
    let (p, a, b) = (Password::new(code.as_bytes()), Identity::new(b"bibus guest"), Identity::new(b"bibus host"));
    if host { Spake2::<Ed25519Group>::start_b(&p, &a, &b) } else { Spake2::<Ed25519Group>::start_a(&p, &a, &b) }
}

#[derive(Serialize, Deserialize)]
struct Hello {
    id: String,
    name: String,
    data: Data,
    base: Base,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    more: Option<More>,
}

#[derive(Serialize, Deserialize)]
struct Reply {
    id: String,
    name: String,
    data: Data,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    more: Option<More>,
}

// ---------- stato ----------

#[derive(Serialize, Clone, Default)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Status {
    #[default]
    Idle,
    Waiting,
    Done(Outcome),
    Failed { error: String },
}

#[derive(Default)]
pub struct Sync {
    status: Status,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
    /// l'interfaccia non ha ancora riletto le playlist nuove: un suo salvataggio non deve cancellarle
    pub stale: bool,
}

#[derive(Serialize)]
pub struct Invite {
    code: String,
    /// lo stesso codice come QR: righe di 0 e 1
    qr: Vec<String>,
    seconds: u64,
}

impl App {
    fn sync_dir(&self) -> PathBuf {
        self.file.with_file_name("sync")
    }

    pub(crate) fn device_id(&self) -> String {
        let f = self.sync_dir().join("id");
        if let Ok(id) = std::fs::read_to_string(&f) {
            if id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
                return id;
            }
        }
        let id = crate::random_token();
        let _ = std::fs::create_dir_all(self.sync_dir()).and_then(|_| std::fs::write(f, &id));
        id
    }

    fn base_file(&self, peer: &str) -> Option<PathBuf> {
        (peer.len() == 32 && peer.bytes().all(|b| b.is_ascii_hexdigit())).then(|| self.sync_dir().join(format!("{peer}.json")))
    }

    fn base(&self, peer: &str) -> Base {
        self.base_file(peer).and_then(|f| serde_json::from_slice(&std::fs::read(f).ok()?).ok()).unwrap_or_default()
    }

    fn snapshot(&self) -> (Data, usize) {
        let s = self.settings.lock().unwrap();
        export(&s.playlists, &s.ui["saved"])
    }

    fn more(&self) -> More {
        let ui = self.settings.lock().unwrap().ui.clone();
        More { kept: KEPT.iter().map(|k| (k.to_string(), kept_good(k, &ui[*k]))).collect(), heard: self.heard_all() }
    }

    fn finish(&self, id: &str, peer: String, data: &Data, more: Option<More>, local: usize) -> Result<Outcome, String> {
        let mut s = self.settings.lock().unwrap();
        let mut new = s.clone();
        let (lists, added, removed) = apply(&s.playlists, data);
        new.playlists = lists;
        if !new.ui.is_object() {
            new.ui = json!({});
        }
        new.ui["saved"] = json!(data.themes);
        let mut kept = self.base(id).kept;
        if let Some(m) = &more {
            for k in KEPT {
                // le voci che c'erano gia' restano com'erano e al loro posto, le nuove in fondo
                let all = kept_good(k, &json!(m.kept.get(k)));
                let want: HashSet<_> = all.iter().filter_map(|v| kept_key(k, v)).collect();
                let mut mine: Vec<Value> = s.ui[k].as_array().into_iter().flatten().filter(|v| kept_key(k, v).is_some_and(|x| want.contains(&x))).cloned().collect();
                let have: HashSet<_> = mine.iter().filter_map(|v| kept_key(k, v)).collect();
                mine.extend(all.into_iter().filter(|v| kept_key(k, v).is_some_and(|x| !have.contains(&x))));
                new.ui[k] = mine.into();
                kept.get_or_insert_default().insert(k.into(), want.into_iter().collect());
            }
        }
        crate::write_settings(&self.file, &new)?;
        *s = new;
        self.sync.lock().unwrap().stale = true;
        if let Some(f) = self.base_file(id) {
            let _ = std::fs::write(f, serde_json::to_vec(&Base { kept, ..base_of(data) }).unwrap_or_default());
        }
        drop(s);
        if let Some(m) = more { self.heard_join(m.heard); }
        Ok(Outcome { peer: peer.chars().take(40).collect(), added, removed, local })
    }

    pub fn sync_status(&self) -> Status {
        self.sync.lock().unwrap().status.clone()
    }

    pub fn sync_stop(&self) {
        let mut s = self.sync.lock().unwrap();
        if let Some(t) = s.task.take() {
            t.abort();
        }
        s.status = Status::Idle;
    }
}

/// Mostra un codice e aspetta l'altro dispositivo, per cinque minuti e una volta sola.
pub async fn host(app: Shared, name: String) -> Result<Invite, String> {
    app.sync_stop();
    let mine = local_ips();
    let ip = *mine.first().ok_or(NO_NET)?;
    host_at(app, name, ip, mine).await
}

/// Solo maiuscole e cifre: il QR resta piccolo e si legge anche da lontano.
pub(crate) fn qr(kind: &str, code: &str) -> Vec<String> {
    let Ok(q) = qrcode::QrCode::with_error_correction_level(format!("{kind}{code}"), qrcode::EcLevel::Q) else { return vec![] };
    q.to_colors().chunks(q.width()).map(|r| r.iter().map(|c| if *c == qrcode::Color::Dark { '1' } else { '0' }).collect()).collect()
}

async fn host_at(app: Shared, name: String, ip: Ipv4Addr, near: Vec<Ipv4Addr>) -> Result<Invite, String> {
    let mut open = None;
    for slot in 0..4 {
        if let Ok(l) = TcpListener::bind((Ipv4Addr::UNSPECIFIED, PORT + slot)).await {
            open = Some((slot, l));
            break;
        }
    }
    let (slot, listener) = open.ok_or("Non riesco ad aprire la connessione locale.")?;
    let secret = u64::from_str_radix(&crate::random_token()[..16], 16).unwrap_or(0);
    let code = encode(ip, slot, secret);
    let me = app.clone();
    let key = code.clone();
    let task = async move {
        let result = timeout(LASTS, listen(&me, &listener, &near, &key, &name)).await.unwrap_or_else(|_| Err("Codice scaduto.".into()));
        me.sync.lock().unwrap().status = match result {
            Ok(o) => Status::Done(o),
            Err(error) => Status::Failed { error },
        };
    };
    let mut s = app.sync.lock().unwrap();
    s.status = Status::Waiting;
    s.task = Some(tauri::async_runtime::spawn(task));
    drop(s);
    Ok(Invite { qr: qr("BIBUS:", &code), code, seconds: LASTS.as_secs() })
}

async fn listen(app: &App, listener: &TcpListener, near: &[Ipv4Addr], code: &str, name: &str) -> Result<Outcome, String> {
    let mut wrong = 0;
    while wrong < 5 {
        let io = tokio::select! {
            r = listener.accept() => match r { Ok((io, _)) => io, Err(_) => continue },
            io = search(near), if !near.is_empty() => io,
        };
        match timeout(Duration::from_secs(20), serve(app, io, code, name)).await {
            Ok(Ok(Some(o))) => return Ok(o),
            Ok(Ok(None)) => wrong += 1,
            _ => {} // caduta la linea, o qualcuno che non e' Bibus: si continua ad aspettare
        }
    }
    Err("Troppi codici sbagliati: creane uno nuovo.".into())
}

async fn serve(app: &App, mut io: TcpStream, code: &str, name: &str) -> Result<Option<Outcome>, String> {
    let first = get(&mut io, 64).await?;
    let theirs = first.strip_prefix(MAGIC).ok_or("non e' Bibus")?;
    let (state, mine) = pake(code, true);
    // l'identificativo non e' un segreto: serve all'altro per ritrovare com'era l'ultima volta con noi
    put(&mut io, &[app.device_id().as_bytes(), &mine].concat()).await.map_err(|e| e.to_string())?;
    let secret = state.finish(theirs).map_err(|e| format!("{e:?}"))?;
    let mut ch = Channel::new(io, &secret, true);
    let Some(hello) = ch.get::<Hello>().await? else {
        let _ = put(&mut ch.io, &[]).await;
        return Ok(None);
    };
    let (mine, local) = app.snapshot();
    let before = app.base(&hello.id);
    let more = hello.more.map(|theirs| {
        let mut m = app.more();
        for k in KEPT {
            let old = both(before.kept.as_ref().and_then(|b| b.get(k)), hello.base.kept.as_ref().and_then(|b| b.get(k)));
            let all = union(&m.kept[k], &kept_good(k, &json!(theirs.kept.get(k))), &old, |v| kept_key(k, v));
            m.kept.insert(k.into(), all);
        }
        m.heard.join(theirs.heard);
        m
    });
    let merged = merge(&mine, &checked(hello.data), &agree(before, &hello.base));
    ch.put(&Reply { id: app.device_id(), name: name.into(), data: merged.clone(), more: more.clone() }).await?;
    // si scrive qui solo quando l'altro ha gia' salvato
    ch.get::<bool>().await?.ok_or("risposta non valida")?;
    app.finish(&hello.id, hello.name, &merged, more, local).map(Some)
}

const NO_NET: &str = "Collega questo dispositivo al Wi-Fi (o alla rete di casa) e riprova.";
const WRONG: &str = "Codice sbagliato: ricontrollalo.";

/// Si collega al dispositivo che mostra il codice.
pub async fn join(app: Shared, name: String, code: &str) -> Result<Outcome, String> {
    app.sync_stop();
    let code = clean(code);
    let at = decode(&code).ok_or("Il codice non è completo: ricontrollalo.")?;
    let back = TcpListener::bind((Ipv4Addr::UNSPECIFIED, BACK)).await.ok();
    let find = async {
        let mut last = None;
        // qualche giro: puo' bussare anche qualcuno che non c'entra
        for _ in 0..6 {
            let io = tokio::select! { io = call(at) => io, io = answer(&back) => io };
            // si parla su una linea sola: se l'altro ha richiamato nel frattempo si riaggancia subito, cosi' torna su questa
            let busy = async { loop { drop(answer(&back).await) } };
            let chat = timeout(Duration::from_secs(15), talk(&app, io, &name, &code));
            match tokio::select! { r = chat => r, () = busy => unreachable!() } {
                Ok(Ok(o)) => return Ok(o),
                Ok(Err(e)) if e == WRONG => return Err(e),
                Ok(Err(e)) => last = Some(e),
                Err(_) => last = Some("L’altro dispositivo non risponde.".into()),
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
        Err(last.unwrap_or_default())
    };
    // il tempo vale solo per trovarsi: uno scambio iniziato ha i suoi limiti
    timeout(Duration::from_secs(20), find).await.unwrap_or_else(|_| {
        let mine = local_ips();
        Err(if mine.is_empty() {
            NO_NET
        } else if !mine.iter().any(|ip| same_net(*ip, *at.ip())) {
            "I due dispositivi sono su reti diverse. Collegali allo stesso Wi-Fi (non quello per gli ospiti) e spegni eventuali VPN."
        } else {
            "Non trovo l’altro dispositivo. Controlla che il codice sia ancora a schermo e che nessuno dei due usi una VPN o il Wi-Fi per gli ospiti. Se non va, prova al contrario: mostra il codice qui e scrivilo di là."
        }.into())
    })
}

async fn talk(app: &App, mut io: TcpStream, name: &str, code: &str) -> Result<Outcome, String> {
    let lost = |_| "Connessione interrotta.".to_string();
    let (state, mine) = pake(code, false);
    put(&mut io, &[MAGIC, &mine].concat()).await.map_err(lost)?;
    let first = get(&mut io, 96).await?;
    let (id, theirs) = first.split_at_checked(32).ok_or("Risposta non valida.")?;
    let base = app.base(&String::from_utf8_lossy(id));
    let secret = state.finish(theirs).map_err(|_| "Risposta non valida.")?;
    let mut ch = Channel::new(io, &secret, false);
    let (data, local) = app.snapshot();
    ch.put(&Hello { id: app.device_id(), name: name.into(), data, base, more: Some(app.more()) }).await?;
    let reply: Reply = ch.get().await?.ok_or(WRONG)?;
    let done = app.finish(&reply.id, reply.name, &checked(reply.data), reply.more, local)?;
    // da qui in poi e' fatta anche se la conferma si perde: la volta dopo si rimette tutto in pari
    let _ = ch.put(&true).await;
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(id: &str) -> Value {
        json!({ "id": format!("{id:_<11}"), "source": "youtube", "title": id, "artist": "", "album": "", "duration": 1, "cover": "https://x/y", "quality": "" })
    }
    fn ids(v: &Value) -> Vec<String> {
        v.as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn codici() {
        for (ip, len) in [("192.168.1.37", 8), ("172.20.10.2", 9), ("10.0.0.5", 10), ("100.64.3.2", 12)] {
            let ip: Ipv4Addr = ip.parse().unwrap();
            let c = encode(ip, 2, u64::MAX);
            assert_eq!((c.len(), decode(&c)), (len, Some(SocketAddrV4::new(ip, PORT + 2))));
            assert_ne!(c, encode(ip, 2, 0));
        }
        assert_eq!(clean(" k7qf-29xo l"), "K7QF29X01");
        assert_eq!(clean("BIBUS:K7QF29XM"), "K7QF29XM");
        let q = qr("BIBUS:", "K7QF29XM");
        assert!(q.len() == 21 && q.iter().all(|r| r.len() == 21) && q[0].starts_with("1111111"), "{q:?}");
        assert!(decode("K7QF").is_none() && decode("UUUUUUUU").is_none());
    }

    #[test]
    fn scaricati_e_locali() {
        let file = json!({ "id": "/m/Tizio - X [abcdefghijk].opus", "source": "local", "title": "X" });
        let solo = json!({ "id": "/m/vecchio.mp3", "source": "local", "title": "V" });
        let (d, local) = export(&json!({ "Preferiti": [file, solo], "Nastri": [solo] }), &Value::Null);
        assert_eq!((local, d.lists.len(), d.lists["Preferiti"][0]["id"].as_str()), (2, 1, Some("abcdefghijk")));
        // al ritorno il file scaricato e quello locale sono ancora li'
        let mut m = d.clone();
        m.lists.get_mut("Preferiti").unwrap().push(t("nuovo"));
        let (p, added, removed) = apply(&json!({ "Preferiti": [file, solo], "Nastri": [solo] }), &m);
        assert_eq!((ids(&p["Preferiti"]), added, removed), (vec!["X".into(), "V".into(), "nuovo".into()], 1, 0));
        assert_eq!(ids(&p["Nastri"]), ["V"]);
    }

    fn app(dir: &std::path::Path, settings: Value) -> Shared {
        std::fs::create_dir_all(dir).unwrap();
        std::sync::Arc::new(App::bare(dir.join("settings.json"), serde_json::from_value(settings).unwrap()))
    }

    #[test]
    fn due_dispositivi() {
        let dir = std::env::temp_dir().join(format!("bibus-sync-{}", std::process::id()));
        let pc = app(&dir.join("pc"), json!({ "playlists": { "Preferiti": [t("a"), t("b")], "Viaggio": [t("v")] }, "ui": { "volume": 1, "saved": { "Notte": { "radius": 1 } } } }));
        let tel = app(&dir.join("tel"), json!({ "playlists": { "Preferiti": [t("b"), t("c")], "Palestra": [t("p")] }, "ui": {} }));
        let fav = |a: &Shared| ids(&a.settings.lock().unwrap().playlists["Preferiti"]);
        let edit = |a: &Shared, f: &dyn Fn(&mut Value)| f(&mut a.settings.lock().unwrap().playlists);
        let run = |h: &Shared, g: &Shared| {
            tauri::async_runtime::block_on(async {
                let inv = host_at(h.clone(), "Host".into(), Ipv4Addr::LOCALHOST, vec![]).await.unwrap();
                let mut bad = inv.code.clone().into_bytes();
                let last = bad.len() - 1;
                bad[last] = if bad[last] == b'0' { b'1' } else { b'0' };
                let e = join(g.clone(), "Guest".into(), std::str::from_utf8(&bad).unwrap()).await.unwrap_err();
                assert!(e.contains("sbagliato"), "{e}");
                let o = join(g.clone(), "Guest".into(), &inv.code).await.unwrap();
                for _ in 0..50 {
                    if let Status::Done(h) = h.sync_status() {
                        return (h, o);
                    }
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
                panic!("chi ospita non ha finito");
            })
        };
        // prima volta: unione, senza cancellare nulla
        let (h, g) = run(&pc, &tel);
        assert_eq!((h.added, h.removed, g.added, g.removed), (2, 0, 2, 0));
        assert_eq!((h.peer.as_str(), g.peer.as_str()), ("Guest", "Host"));
        assert_eq!(fav(&pc), ["a", "b", "c"]);
        assert_eq!(fav(&tel).len(), 3);
        assert_eq!(tel.settings.lock().unwrap().ui["saved"]["Notte"]["radius"], 1);
        assert_eq!(pc.settings.lock().unwrap().ui["volume"], 1);
        // poi: tolto sul telefono, aggiunto sul PC, playlist cancellata sul PC; i ruoli si possono scambiare
        edit(&tel, &|p| p["Preferiti"].as_array_mut().unwrap().retain(|x| x["title"] != "a"));
        edit(&pc, &|p| { p["Preferiti"].as_array_mut().unwrap().push(t("d")); p.as_object_mut().unwrap().remove("Palestra"); });
        run(&tel, &pc);
        for a in [&pc, &tel] {
            let mut f = fav(a);
            f.sort();
            assert_eq!(f, ["b", "c", "d"]);
            let p = a.settings.lock().unwrap().playlists.clone();
            assert!(p.get("Palestra").is_none() && ids(&p["Viaggio"]) == ["v"]);
        }
        assert!(std::fs::read_to_string(dir.join("tel/settings.json")).unwrap().contains("Viaggio"));
        // artisti, album e ascolti: si uniscono, si tolgono, e rifarlo non conta due volte
        let ada = json!({ "id": "UCada", "name": "Ada", "image": "https://lh3.googleusercontent.com/a" });
        let bea = json!({ "id": "", "name": "Bea", "image": "https://spia.example/x.gif" });
        let disc = json!({ "id": "MPREb_uno", "title": "Uno", "artist": "Ada", "cover": "" });
        pc.settings.lock().unwrap().ui["artists"] = json!([ada]);
        tel.settings.lock().unwrap().ui["artists"] = json!([bea]);
        tel.settings.lock().unwrap().ui["albums"] = json!([disc]);
        let song: Track = serde_json::from_value(t("a")).unwrap();
        pc.heard_add(&song, 2, 100, "2026-12");
        tel.heard_add(&song, 3, 50, "2026-12");
        let who = |a: &Shared| { let mut v: Vec<String> = a.settings.lock().unwrap().ui["artists"].as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap().into()).collect(); v.sort(); v };
        for _ in 0..2 { run(&pc, &tel); }
        for a in [&pc, &tel] {
            assert_eq!(who(a), ["Ada", "Bea"]);
            assert_eq!(a.settings.lock().unwrap().ui["albums"][0]["title"], "Uno");
            let r = serde_json::to_value(a.heard_rows()).unwrap();
            assert_eq!((r[0]["plays"].as_u64(), r[0]["secs"].as_u64()), (Some(5), Some(150)));
        }
        assert!(!pc.settings.lock().unwrap().ui.to_string().contains("spia.example"));
        pc.settings.lock().unwrap().ui["artists"].as_array_mut().unwrap().retain(|x| x["name"] != "Bea");
        run(&tel, &pc);
        assert_eq!((who(&pc), who(&tel)), (vec!["Ada".to_string()], vec!["Ada".to_string()]));
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Un Bibus di prima della 13 non manda `more`: artisti e album di qua non si toccano.
    #[test]
    fn con_un_bibus_vecchio() {
        let dir = std::env::temp_dir().join(format!("bibus-sync-v-{}", std::process::id()));
        let a = app(&dir, json!({ "playlists": {}, "ui": { "artists": [{ "id": "UCada", "name": "Ada" }] } }));
        let hello: Hello = serde_json::from_value(json!({ "id": "a", "name": "x", "data": { "lists": {}, "themes": {} }, "base": { "lists": {}, "themes": {} } })).unwrap();
        assert!(hello.more.is_none());
        a.finish(&"c".repeat(32), "x".into(), &Data::default(), None, 0).unwrap();
        assert_eq!(a.settings.lock().unwrap().ui["artists"][0]["name"], "Ada");
        // e quello che mandiamo noi, lui lo legge ignorando il resto
        #[derive(Deserialize)]
        #[allow(dead_code)]
        struct Old { id: String, name: String, data: Data }
        let new = serde_json::to_vec(&Reply { id: "i".into(), name: "n".into(), data: Data::default(), more: Some(a.more()) }).unwrap();
        assert!(serde_json::from_slice::<Old>(&new).is_ok());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn troppi_tentativi() {
        let dir = std::env::temp_dir().join(format!("bibus-sync-x-{}", std::process::id()));
        let (a, b) = (app(&dir.join("a"), json!({})), app(&dir.join("b"), json!({})));
        tauri::async_runtime::block_on(async {
            let inv = host_at(a.clone(), "A".into(), Ipv4Addr::LOCALHOST, vec![]).await.unwrap();
            let mut bad = inv.code.into_bytes();
            bad[7] = if bad[7] == b'0' { b'1' } else { b'0' };
            for _ in 0..5 {
                assert!(join(b.clone(), "B".into(), std::str::from_utf8(&bad).unwrap()).await.is_err());
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
            assert!(matches!(a.sync_status(), Status::Failed { .. }));
        });
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Prova su due reti vere (vedi android/prova/reti.sh): BIBUS_RUOLO=mostra|scrivi, il codice passa da un file.
    #[test]
    #[ignore]
    fn due_macchine() {
        let (role, file) = (std::env::var("BIBUS_RUOLO").unwrap(), std::env::var("BIBUS_CODICE").unwrap());
        let dir = PathBuf::from(format!("{file}.{role}"));
        let a = app(&dir, json!({ "playlists": { "Preferiti": [t(&role)] }, "ui": {} }));
        tauri::async_runtime::block_on(async {
            println!("{role}: rete {:?}", local_ips());
            if role == "mostra" {
                // sull'emulatore il PC si raggiunge a un indirizzo suo (10.0.2.2)
                let inv = match std::env::var("BIBUS_IP") {
                    Ok(ip) => host_at(a.clone(), role.clone(), ip.parse().unwrap(), vec![]).await,
                    Err(_) => host(a.clone(), role.clone()).await,
                }.unwrap();
                std::fs::write(&file, inv.code).unwrap();
                for _ in 0..2400 {
                    match a.sync_status() {
                        Status::Waiting => tokio::time::sleep(Duration::from_millis(100)).await,
                        s => return println!("mostra: {}", json!(s)),
                    }
                }
                println!("mostra: nessuno");
            } else {
                while !std::path::Path::new(&file).exists() { tokio::time::sleep(Duration::from_millis(50)).await; }
                let at = std::time::Instant::now();
                let r = join(a.clone(), role.clone(), &std::fs::read_to_string(&file).unwrap()).await;
                println!("scrivi: {r:?} in {:.1}s", at.elapsed().as_secs_f32());
            }
        });
    }
}
