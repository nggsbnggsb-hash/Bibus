//! Una playlist in comune con un'altra persona, ovunque sia. Nessun account e nessun posto dove la playlist resta salvata:
//! i due Bibus si collegano direttamente (iroh: QUIC cifrato, con relay di appoggio che non possono leggere), uniscono le
//! modifiche e chiudono.
//!
//! Prima volta: un codice di 12 caratteri. Da quello nascono le chiavi di entrambi, cosi' chi lo scrive sa chi chiamare e chi
//! lo ha creato riconosce chi risponde. Durante l'incontro ci si scambia un segreto: le volte dopo il codice non serve.
use crate::{
    sync::{agree, apply, artist_key, both, checked, good_artist, key, merge, portable, qr, union, Base, Data},
    App, Shared,
};
use iroh::{endpoint::{presets, Connection, RecvStream, SendStream}, Endpoint, EndpointAddr, EndpointId, SecretKey};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::PathBuf, time::Duration};
use tokio::time::timeout;

const ALPN: &[u8] = b"bibus/playlist/1";
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LEN: usize = 12;
const LIMIT: usize = 8 << 20;
const INVITE: Duration = Duration::from_secs(15 * 60);
const UPDATE: Duration = Duration::from_secs(4 * 60);
const JOIN: Duration = Duration::from_secs(90);
const FAVORITES: &str = "Preferiti";
/// Nome interno: ognuno puo' chiamare la playlist come vuole.
const ONE: &str = "p";

/// Il legame con l'altra persona, per una playlist.
#[derive(Serialize, Deserialize, Clone, Default)]
struct Pair {
    id: String,
    secret: String,
    /// chi ha invitato aspetta, l'altro chiama
    host: bool,
    peer: String,
    /// com'era dopo l'ultima volta: distingue "aggiunto qui" da "tolto la'"
    base: Vec<String>,
    /// come `base`, per gli artisti in cima alla playlist; assente finche' l'altro non ha la 13
    #[serde(default, skip_serializing_if = "Option::is_none")]
    faces: Option<Vec<String>>,
    at: u64,
}

#[derive(Serialize, Clone, Default, Debug, PartialEq)]
pub struct Outcome {
    list: String,
    peer: String,
    added: usize,
    removed: usize,
    /// brani solo locali, che l'altro non puo' ricevere
    local: usize,
}

#[derive(Serialize, Clone, Default)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Status {
    #[default]
    Idle,
    /// `online`: raggiungibile dall'altro; `met`: ci si e' trovati
    Waiting { online: bool, met: bool },
    Done(Outcome),
    Failed { error: String },
}

#[derive(Default)]
pub struct Share {
    status: Status,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}

#[derive(Serialize)]
pub struct Invite {
    code: String,
    qr: Vec<String>,
    seconds: u64,
}

#[derive(Serialize)]
pub struct Info {
    peer: String,
    at: u64,
}

// ---------- codice e chiavi ----------

fn new_code() -> String {
    let v = u64::from_str_radix(&crate::random_token()[..16], 16).unwrap_or(0);
    (0..LEN).map(|i| ALPHABET[(v >> (i * 5)) as usize & 31] as char).collect()
}

/// Accetta il codice da solo o l'intero messaggio in cui e' stato mandato.
fn find_code(text: &str) -> Option<String> {
    let up = text.to_uppercase();
    let fix = |s: &str| -> Option<String> {
        let c: String = s.chars().filter(|c| !matches!(c, '-' | ' ' | '\u{a0}')).map(|c| match c { 'O' => '0', 'I' | 'L' => '1', c => c }).collect();
        (c.len() == LEN && c.bytes().all(|b| ALPHABET.contains(&b))).then_some(c)
    };
    let whole = up.trim();
    fix(whole.strip_prefix("BIBUS+").unwrap_or(whole))
        // in mezzo al testo vale solo la forma XXXX-XXXX-XXXX
        .or_else(|| up.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).filter(|w| w.len() == LEN + 2 && w.split('-').map(str::len).eq([4, 4, 4])).find_map(fix))
}

/// Il codice e' corto: ogni tentativo di indovinarlo deve costare.
fn stretch(code: &str) -> [u8; 32] {
    let mut h: [u8; 32] = Sha256::digest([b"bibus invito ", code.as_bytes()].concat()).into();
    for _ in 0..150_000 {
        h = Sha256::digest(h).into();
    }
    h
}

fn keys(seed: &[u8]) -> (SecretKey, SecretKey) {
    let k = |who: &[u8]| SecretKey::from_bytes(&Sha256::digest([b"bibus condivisa ", who, seed].concat()).into());
    (k(b"chi invita "), k(b"chi entra "))
}

// ---------- collegamento ----------

/// Rete: quella vera, oppure solo questo computer per le prove.
#[derive(Clone, Copy)]
enum Net {
    World,
    #[cfg(test)]
    Here(u16),
}

impl Net {
    async fn open(self, me: SecretKey, host: bool) -> Result<Endpoint, String> {
        let b = match self {
            Net::World => Endpoint::builder(presets::N0),
            #[cfg(test)]
            Net::Here(port) => Endpoint::builder(presets::Minimal).relay_mode(iroh::RelayMode::Disabled).clear_ip_transports().bind_addr(("127.0.0.1", if host { port } else { 0 })).map_err(|e| e.to_string())?,
        };
        let b = b.secret_key(me);
        if host { b.alpns(vec![ALPN.to_vec()]) } else { b }.bind().await.map_err(|e| e.to_string())
    }
    fn at(self, id: EndpointId) -> EndpointAddr {
        match self {
            Net::World => id.into(),
            #[cfg(test)]
            Net::Here(port) => EndpointAddr::new(id).with_ip_addr(([127, 0, 0, 1], port).into()),
        }
    }
}

async fn meet(ep: &Endpoint, net: Net, other: EndpointId, host: bool) -> Connection {
    loop {
        if host {
            let Some(incoming) = ep.accept().await else { std::future::pending().await };
            if let Ok(Ok(c)) = timeout(Duration::from_secs(15), incoming).await {
                if c.remote_id() == other { return c; }
                c.close(1u32.into(), b"");
            }
        } else {
            if let Ok(Ok(c)) = timeout(Duration::from_secs(15), ep.connect(net.at(other), ALPN)).await { return c; }
            tokio::time::sleep(Duration::from_millis(1200)).await; // di la' non c'e' ancora
        }
    }
}

const LOST: &str = "Connessione interrotta: riprovate.";

async fn put<T: Serialize>(s: &mut SendStream, v: &T) -> Result<(), String> {
    let b = serde_json::to_vec(v).map_err(|e| e.to_string())?;
    s.write_all(&(b.len() as u32).to_be_bytes()).await.map_err(|_| LOST)?;
    s.write_all(&b).await.map_err(|_| LOST.to_string())
}

async fn get<T: DeserializeOwned>(r: &mut RecvStream) -> Result<T, String> {
    let mut n = [0; 4];
    r.read_exact(&mut n).await.map_err(|_| LOST)?;
    let n = u32::from_be_bytes(n) as usize;
    if n > LIMIT { return Err("Risposta non valida.".into()); }
    let mut b = vec![0; n];
    r.read_exact(&mut b).await.map_err(|_| LOST)?;
    serde_json::from_slice(&b).map_err(|_| "Aggiornate Bibus tutti e due.".into())
}

// ---------- scambio ----------

#[derive(Serialize, Deserialize)]
struct Hi {
    name: String,
}

/// Quello che manda chi ha invitato.
#[derive(Serialize, Deserialize)]
struct Offer {
    name: String,
    id: String,
    secret: String,
    title: String,
    list: Vec<Value>,
    base: Option<Vec<String>>,
    /// artisti scelti per questa playlist, e nient'altro della libreria
    #[serde(default, skip_serializing_if = "Option::is_none")]
    artists: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    faces: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize)]
struct Answer {
    list: Vec<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    artists: Option<Vec<Value>>,
}

const FACES: usize = 40;

/// Solo nome, canale, foto e iscritti: cio' che serve per mostrarlo.
fn faces(l: &Value) -> Vec<Value> {
    let mut seen = std::collections::HashSet::new();
    l.as_array().into_iter().flatten().filter_map(good_artist).filter(|v| seen.insert(artist_key(v))).take(FACES).collect()
}

fn one(list: Vec<Value>) -> Data {
    checked(Data { lists: BTreeMap::from([(ONE.into(), list)]), themes: BTreeMap::new() })
}

fn base(ids: Option<Vec<String>>) -> Base {
    Base { lists: ids.map(|l| (ONE.to_string(), l)).into_iter().collect(), ..Default::default() }
}

fn unite(theirs: Vec<Value>, mine: Vec<Value>, a: Option<Vec<String>>, b: Option<Vec<String>>) -> Vec<Value> {
    merge(&one(theirs), &one(mine), &agree(base(a), &base(b))).lists.remove(ONE).unwrap_or_default()
}

fn nick(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(30).collect()
}

impl App {
    fn shares_file(&self) -> PathBuf {
        self.file.with_file_name("condivise.json")
    }

    fn shares(&self) -> BTreeMap<String, Pair> {
        std::fs::read(self.shares_file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    fn save_shares(&self, s: &BTreeMap<String, Pair>) -> Result<(), String> {
        let (f, t) = (self.shares_file(), self.shares_file().with_extension("tmp"));
        std::fs::write(&t, serde_json::to_vec(s).map_err(|e| e.to_string())?).and_then(|_| std::fs::rename(t, f)).map_err(|e| e.to_string())
    }

    pub fn share_info(&self) -> BTreeMap<String, Info> {
        let lists = self.settings.lock().unwrap().playlists.clone();
        self.shares().into_iter().filter(|(n, _)| lists.get(n).is_some()).map(|(n, p)| (n, Info { peer: p.peer, at: p.at })).collect()
    }

    pub fn share_forget(&self, list: &str) -> Result<(), String> {
        let mut s = self.shares();
        if s.remove(list).is_some() { self.save_shares(&s)?; }
        Ok(())
    }

    pub fn share_status(&self) -> Status {
        self.share.lock().unwrap().status.clone()
    }

    pub fn share_stop(&self) {
        let mut s = self.share.lock().unwrap();
        if let Some(t) = s.task.take() { t.abort(); }
        s.status = Status::Idle;
    }

    fn share_mark(&self, f: impl FnOnce(&mut bool, &mut bool)) {
        if let Status::Waiting { online, met } = &mut self.share.lock().unwrap().status { f(online, met) }
    }

    /// I brani di una playlist che si possono mandare, e quanti restano qui.
    fn songs(&self, list: &str) -> Option<(Vec<Value>, usize)> {
        let s = self.settings.lock().unwrap();
        let all = s.playlists.get(list)?.as_array()?;
        let ok: Vec<Value> = all.iter().filter_map(portable).collect();
        Some((ok, all.iter().filter(|t| key(t).is_none()).count()))
    }

    fn faces(&self, list: &str) -> Vec<Value> {
        faces(&self.settings.lock().unwrap().ui["shared"][list])
    }

    pub fn shares_json(&self) -> Value {
        json!(self.shares())
    }

    /// Dal backup tornano i legami che qui non ci sono.
    pub fn shares_join(&self, v: &Value) {
        let Ok(old) = serde_json::from_value::<BTreeMap<String, Pair>>(v.clone()) else { return };
        let mut now = self.shares();
        for (n, p) in old {
            if p.id.len() == 32 && p.secret.len() == 64 && !now.values().any(|x| x.id == p.id) { now.entry(n).or_insert(p); }
        }
        let _ = self.save_shares(&now);
    }

    /// Scrive la playlist unita e il ricordo di com'era. Con `list` assente la playlist e' nuova.
    fn share_finish(&self, list: Option<String>, title: &str, merged: Vec<Value>, artists: Option<Vec<Value>>, mut pair: Pair, local: usize) -> Result<Outcome, String> {
        let mut s = self.settings.lock().unwrap();
        let mut new = s.clone();
        if !new.playlists.is_object() { new.playlists = json!({}); }
        let all = new.playlists.as_object_mut().unwrap();
        let name = list.unwrap_or_else(|| {
            let t = Some(nick(title)).filter(|t| !t.is_empty() && t != FAVORITES && t != "__proto__").unwrap_or_else(|| "Condivisa".into());
            (1..).map(|n| if n == 1 { t.clone() } else { format!("{t} {n}") }).find(|n| !all.contains_key(n)).unwrap()
        });
        let data = one(merged);
        let ids: Vec<String> = data.lists[ONE].iter().filter_map(key).collect();
        let (out, added, removed) = apply(&json!({ ONE: all.get(&name).cloned().unwrap_or(json!([])) }), &data);
        all.insert(name.clone(), out[ONE].clone());
        if let Some(a) = artists.map(|a| faces(&json!(a))) {
            if !new.ui.is_object() { new.ui = json!({}); }
            pair.faces = Some(a.iter().filter_map(artist_key).collect());
            if !new.ui["shared"].is_object() { new.ui["shared"] = json!({}); }
            new.ui["shared"][&name] = a.into();
        }
        crate::write_settings(&self.file, &new)?;
        *s = new;
        self.sync.lock().unwrap().stale = true;
        drop(s);
        let peer = pair.peer.clone();
        let mut shares = self.shares();
        shares.retain(|n, p| *n == name || p.id != pair.id);
        let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        shares.insert(name.clone(), Pair { base: ids, at, ..pair });
        self.save_shares(&shares)?;
        Ok(Outcome { list: name, peer, added, removed, local })
    }
}

enum Job {
    Invite { list: String, code: String },
    Join { code: String },
    Update { list: String },
}

async fn run(app: &App, job: &Job, name: &str, net: Net) -> Result<Outcome, String> {
    let (seed, host, wait) = match job {
        Job::Invite { code, .. } => (stretch(code).to_vec(), true, INVITE),
        Job::Join { code } => (stretch(code).to_vec(), false, JOIN),
        Job::Update { list } => {
            let p = app.shares().remove(list).ok_or("Questa playlist non è condivisa.")?;
            (p.secret.into_bytes(), p.host, UPDATE)
        }
    };
    let (h, g) = keys(&seed);
    let (me, other) = if host { (h, g.public()) } else { (g, h.public()) };
    let ep = net.open(me, host).await.map_err(|e| format!("Non riesco ad aprire la connessione. ({e})"))?;
    let result = async {
        let mut online = false;
        let found = timeout(wait, async {
            let link = meet(&ep, net, other, host);
            tokio::pin!(link);
            loop {
                tokio::select! {
                    c = &mut link => return c,
                    () = ep.online(), if !online => { online = true; app.share_mark(|o, _| *o = true); }
                }
            }
        }).await;
        let Ok(conn) = found else {
            return Err(if !online && matches!(net, Net::World) { "Non riesco a collegarmi a internet. Controlla la connessione e riprova." } else { match job {
                Job::Invite { .. } => "Codice scaduto: creane uno nuovo.",
                Job::Join { .. } => "Non trovo l’altra persona. Controllate il codice e che di là Bibus sia aperto con il codice a schermo.",
                Job::Update { .. } => "L’altra persona non si è collegata. Dovete premere Aggiorna tutti e due, tenendo Bibus aperto.",
            } }.into());
        };
        app.share_mark(|_, m| *m = true);
        let r = timeout(Duration::from_secs(60), async { if host { offer(app, &conn, job, name).await } else { accept(app, &conn, job, name).await } }).await.unwrap_or_else(|_| Err(LOST.into()));
        conn.close(0u32.into(), b"");
        r
    }.await;
    let _ = timeout(Duration::from_secs(4), ep.close()).await;
    result
}

async fn offer(app: &App, conn: &Connection, job: &Job, name: &str) -> Result<Outcome, String> {
    let (Job::Invite { list, .. } | Job::Update { list }) = job else { return Err(LOST.into()) };
    let (mut tx, mut rx) = conn.accept_bi().await.map_err(|_| LOST)?;
    let hi: Hi = get(&mut rx).await?;
    let old = app.shares().remove(list);
    let mut pair = old.clone().unwrap_or_else(|| Pair { id: crate::random_token(), ..Default::default() });
    if matches!(job, Job::Invite { .. }) { pair.secret = crate::random_token() + &crate::random_token(); }
    pair.host = true;
    pair.peer = nick(&hi.name);
    // la playlist si rilegge adesso: nell'attesa puo' essere cambiata
    let (songs, local) = app.songs(list).ok_or("Questa playlist non c’è più.")?;
    let was = old.as_ref().and_then(|p| p.faces.clone());
    put(&mut tx, &Offer { name: name.into(), id: pair.id.clone(), secret: pair.secret.clone(), title: list.clone(), list: songs, base: old.map(|p| p.base), artists: Some(app.faces(list)), faces: was }).await?;
    let a: Answer = get(&mut rx).await?;
    let done = app.share_finish(Some(list.clone()), list, a.list, a.artists, pair, local)?;
    put(&mut tx, &true).await?;
    let _ = tx.finish();
    // l'altro chiude quando ha salvato anche lui
    let _ = timeout(Duration::from_secs(10), conn.closed()).await;
    Ok(done)
}

async fn accept(app: &App, conn: &Connection, job: &Job, name: &str) -> Result<Outcome, String> {
    let (mut tx, mut rx) = conn.open_bi().await.map_err(|_| LOST)?;
    put(&mut tx, &Hi { name: name.into() }).await?;
    let o: Offer = get(&mut rx).await?;
    if o.id.len() != 32 || o.secret.len() != 64 { return Err("Risposta non valida.".into()); }
    // gia' condivisa con questa persona: resta la stessa playlist, anche se qui ha un altro nome
    let known = match job {
        Job::Update { list } => Some(list.clone()),
        _ => app.shares().into_iter().find(|(_, p)| p.id == o.id).map(|(n, _)| n),
    };
    let (songs, local) = known.as_deref().and_then(|n| app.songs(n)).unwrap_or_default();
    let list = known.filter(|n| app.songs(n).is_some());
    let old = list.as_ref().and_then(|n| app.shares().remove(n));
    let was = old.as_ref().and_then(|p| p.faces.clone());
    // chi invita ha ancora un Bibus vecchio: gli artisti di qua restano dove sono
    let artists = o.artists.map(|a| union(&faces(&json!(a)), &list.as_ref().map(|n| app.faces(n)).unwrap_or_default(), &both(o.faces.as_ref(), was.as_ref()), artist_key));
    let merged = unite(o.list, songs, o.base, old.map(|p| p.base));
    put(&mut tx, &Answer { list: merged.clone(), artists: artists.clone() }).await?;
    let _ = tx.finish();
    get::<bool>(&mut rx).await?;
    app.share_finish(list, &o.title, merged, artists, Pair { id: o.id, secret: o.secret, host: false, peer: nick(&o.name), faces: was, ..Default::default() }, local)
}

fn launch(app: Shared, job: Job, name: String, net: Net) {
    app.share_stop();
    let me = app.clone();
    let mut s = app.share.lock().unwrap();
    s.status = Status::Waiting { online: false, met: false };
    s.task = Some(tauri::async_runtime::spawn(async move {
        let r = run(&me, &job, &nick(&name), net).await;
        me.share.lock().unwrap().status = match r { Ok(o) => Status::Done(o), Err(error) => Status::Failed { error } };
    }));
}

/// Un codice nuovo per invitare qualcuno in una playlist. Chi c'era prima resta con la sua copia.
pub fn invite(app: Shared, list: String, name: String) -> Result<Invite, String> {
    invite_with(app, list, name, new_code(), Net::World)
}

fn invite_with(app: Shared, list: String, name: String, code: String, net: Net) -> Result<Invite, String> {
    if list == FAVORITES || app.songs(&list).is_none() { return Err("Questa playlist non c’è più.".into()); }
    launch(app, Job::Invite { list, code: code.clone() }, name, net);
    Ok(Invite { qr: qr("BIBUS+", &code), code, seconds: INVITE.as_secs() })
}

pub fn join(app: Shared, text: &str, name: String) -> Result<(), String> {
    let code = find_code(text).ok_or("Il codice non è completo: sono 12 caratteri.")?;
    launch(app, Job::Join { code }, name, Net::World);
    Ok(())
}

pub fn update(app: Shared, list: String, name: String) {
    launch(app, Job::Update { list }, name, Net::World);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(id: &str) -> Value {
        json!({ "id": format!("{id:_<11}"), "source": "youtube", "title": id, "artist": "", "album": "", "duration": 1, "cover": "https://x/y", "quality": "" })
    }
    fn app(dir: &std::path::Path, lists: Value) -> Shared {
        std::fs::create_dir_all(dir).unwrap();
        std::sync::Arc::new(App::bare(dir.join("settings.json"), serde_json::from_value(json!({ "playlists": lists, "ui": {} })).unwrap()))
    }
    fn titles(a: &App, list: &str) -> Vec<String> {
        let s = a.settings.lock().unwrap();
        let mut v: Vec<String> = s.playlists[list].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap().into()).collect();
        v.sort();
        v
    }
    fn edit(a: &App, f: impl FnOnce(&mut Value)) {
        f(&mut a.settings.lock().unwrap().playlists)
    }
    fn face(name: &str) -> Value { json!({ "id": "", "name": name, "image": "", "subscribers": 5 }) }
    fn stars(a: &App, list: &str) -> Vec<String> {
        a.settings.lock().unwrap().ui["shared"][list].as_array().into_iter().flatten().map(|x| x["name"].as_str().unwrap().into()).collect()
    }

    /// L'altro ha ancora la 12.6: i messaggi si leggono nei due sensi e gli artisti non spariscono.
    #[test]
    fn con_un_bibus_vecchio() {
        #[derive(Serialize, Deserialize)]
        struct OldOffer { name: String, id: String, secret: String, title: String, list: Vec<Value>, base: Option<Vec<String>> }
        #[derive(Serialize, Deserialize)]
        struct OldAnswer { list: Vec<Value> }
        let new = Offer { name: "A".into(), id: "i".into(), secret: "s".into(), title: "t".into(), list: vec![t("a")], base: None, artists: Some(vec![face("Mosy")]), faces: None };
        let old: OldOffer = serde_json::from_slice(&serde_json::to_vec(&new).unwrap()).unwrap();
        assert_eq!(old.list.len(), 1);
        let back: Offer = serde_json::from_slice(&serde_json::to_vec(&old).unwrap()).unwrap();
        assert!(back.artists.is_none() && back.faces.is_none());
        let ans: Answer = serde_json::from_slice(&serde_json::to_vec(&OldAnswer { list: vec![] }).unwrap()).unwrap();
        assert!(ans.artists.is_none());
        let dir = std::env::temp_dir().join(format!("bibus-share-v-{}", std::process::id()));
        let a = app(&dir, json!({ "Viaggio": [t("a")] }));
        a.settings.lock().unwrap().ui = json!({ "shared": { "Viaggio": [face("Mosy")] } });
        a.share_finish(Some("Viaggio".into()), "Viaggio", vec![t("a"), t("b")], None, Pair { faces: Some(vec!["n:mosy".into()]), ..Default::default() }, 0).unwrap();
        assert_eq!((stars(&a, "Viaggio"), titles(&a, "Viaggio").len(), a.shares()["Viaggio"].faces.as_ref().map(Vec::len)), (vec!["Mosy".to_string()], 2, Some(1)));
        let _ = std::fs::remove_dir_all(dir);
    }

    async fn end(a: &App) -> Result<Outcome, String> {
        for _ in 0..(if std::env::var("BIBUS_CODICE").is_ok() { 18_000 } else { 1200 }) {
            match a.share_status() {
                Status::Done(o) => return Ok(o),
                Status::Failed { error } => return Err(error),
                _ => tokio::time::sleep(Duration::from_millis(100)).await,
            }
        }
        panic!("non finisce")
    }

    #[test]
    fn codici() {
        let c = new_code();
        assert_eq!(find_code(&c), Some(c));
        for x in ["7k2m-9qxt-b4vd", " 7K2M 9QXT B4VD ", "BIBUS+7K2M9QXTB4VD", "Ti condivido «Mare-Nord-Est» su Bibus. Codice: 7K2M-9QXT-B4VD!", "7K2M9QXTB4VD"] {
            assert_eq!(find_code(x).as_deref(), Some("7K2M9QXTB4VD"), "{x}");
        }
        assert!(find_code("7K2M-9QXT").is_none() && find_code("una playlist per te").is_none());
        let (h, g) = keys(&stretch("7K2M9QXTB4VD"));
        assert_ne!(h.public(), g.public());
        assert_eq!(keys(&stretch("7K2M9QXTB4VD")).0.public(), h.public());
        assert!(!qr("BIBUS+", "7K2M9QXTB4VD").is_empty());
    }

    /// L'intera storia: invito, modifiche da tutte e due le parti, aggiornamento senza codice.
    async fn story(net: impl Fn(u16) -> Net) {
        let dir = std::env::temp_dir().join(format!("bibus-share-{}-{}", std::process::id(), crate::random_token()));
        let solo = json!({ "id": "/m/vecchio.mp3", "source": "local", "title": "V" });
        let a = app(&dir.join("a"), json!({ "Preferiti": [t("segreto")], "Viaggio": [t("a"), t("b"), solo] }));
        let b = app(&dir.join("b"), json!({ "Preferiti": [], "Viaggio": [t("mio")] }));
        // cose private di Ada, che di la' non devono arrivare mai
        a.settings.lock().unwrap().ui = json!({ "artists": [{ "id": "UCx", "name": "seguito-privato" }], "albums": [{ "id": "MPREb_x", "title": "album-privato" }], "shared": { "Viaggio": [face("Mosy")], "Altra": [face("altra-privata")] } });
        a.heard_add(&serde_json::from_value(t("ascolto")).unwrap(), 9, 999, "2026-12");
        let at = std::time::Instant::now();
        let i = invite_with(a.clone(), "Viaggio".into(), "Ada".into(), new_code(), net(0)).unwrap();
        launch(b.clone(), Job::Join { code: i.code }, "Bruno".into(), net(0));
        let (ra, rb) = (end(&a).await.unwrap(), end(&b).await.unwrap());
        println!("CONDIVISA primo incontro {:?}", at.elapsed());
        // chi entra ha gia' una "Viaggio" sua: non si tocca
        assert_eq!((ra.peer.as_str(), ra.added, ra.local, rb.peer.as_str(), rb.list.as_str(), rb.added), ("Bruno", 0, 1, "Ada", "Viaggio 2", 2));
        assert_eq!((titles(&b, "Viaggio"), titles(&b, "Viaggio 2")), (vec!["mio".into()], vec!["a".to_string(), "b".into()]));
        assert_eq!(stars(&b, "Viaggio 2"), ["Mosy"]);
        let clean = || {
            for f in std::fs::read_dir(dir.join("b")).unwrap().flatten().filter(|f| f.path().is_file()) {
                let s = std::fs::read_to_string(f.path()).unwrap();
                for x in ["segreto", "privat", "ascolt"] { assert!(!s.contains(x), "{x} in {:?}", f.path()); }
            }
            assert!(b.heard_rows().is_empty() && b.settings.lock().unwrap().ui["artists"].is_null());
        };
        clean();
        assert_eq!(a.share_info()["Viaggio"].peer, "Bruno");
        // qualche giorno dopo
        edit(&a, |p| { let l = p["Viaggio"].as_array_mut().unwrap(); l.retain(|x| x["title"] != "a"); l.push(t("c")); });
        edit(&b, |p| p["Viaggio 2"].as_array_mut().unwrap().push(t("d")));
        b.settings.lock().unwrap().ui["shared"]["Viaggio 2"].as_array_mut().unwrap().push(face("jo D"));
        a.settings.lock().unwrap().ui["shared"]["Viaggio"] = json!([]);
        let at = std::time::Instant::now();
        launch(b.clone(), Job::Update { list: "Viaggio 2".into() }, "Bruno".into(), net(1));
        tokio::time::sleep(Duration::from_millis(2500)).await; // chi chiama arriva prima di chi aspetta
        launch(a.clone(), Job::Update { list: "Viaggio".into() }, "Ada".into(), net(1));
        let (ra, rb) = (end(&a).await.unwrap(), end(&b).await.unwrap());
        println!("CONDIVISA aggiornamento {:?}", at.elapsed());
        assert_eq!((ra.added, ra.removed, rb.added, rb.removed), (1, 0, 1, 1));
        assert_eq!((titles(&a, "Viaggio"), titles(&b, "Viaggio 2")), (vec!["V".into(), "b".into(), "c".into(), "d".into()], vec!["b".to_string(), "c".into(), "d".into()]));
        assert_eq!((stars(&a, "Viaggio"), stars(&b, "Viaggio 2")), (vec!["jo D".to_string()], vec!["jo D".to_string()]));
        assert_eq!(stars(&a, "Altra"), ["altra-privata"]);
        clean();
        // si rifa' l'invito: di la' resta la stessa playlist, non ne nasce un'altra
        let i = invite_with(a.clone(), "Viaggio".into(), "Ada".into(), new_code(), net(2)).unwrap();
        launch(b.clone(), Job::Join { code: i.code }, "Bruno".into(), net(2));
        end(&a).await.unwrap();
        assert_eq!(end(&b).await.unwrap().list, "Viaggio 2");
        a.share_forget("Viaggio").unwrap();
        assert!(a.share_info().is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn storia_completa() {
        let free = || std::net::UdpSocket::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let ports = [free(), free(), free()];
        tauri::async_runtime::block_on(story(|n| Net::Here(ports[n as usize])));
    }

    #[test]
    fn codice_sbagliato() {
        let dir = std::env::temp_dir().join(format!("bibus-share-x-{}", std::process::id()));
        let (a, b) = (app(&dir.join("a"), json!({ "X": [t("a")] })), app(&dir.join("b"), json!({})));
        tauri::async_runtime::block_on(async {
            let port = std::net::UdpSocket::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
            let i = invite_with(a.clone(), "X".into(), "A".into(), new_code(), Net::Here(port)).unwrap();
            launch(b.clone(), Job::Join { code: new_code() }, "B".into(), Net::Here(port));
            tokio::time::sleep(Duration::from_secs(4)).await;
            assert!(matches!(a.share_status(), Status::Waiting { met: false, .. }) && matches!(b.share_status(), Status::Waiting { met: false, .. }));
            // l'invito vale ancora per chi ha il codice giusto
            launch(b.clone(), Job::Join { code: i.code }, "B".into(), Net::Here(port));
            assert_eq!(end(&b).await.unwrap().added, 1);
        });
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Attraverso internet e i relay veri: `cargo test condivisa_dal_vero -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn condivisa_dal_vero() {
        tauri::async_runtime::block_on(story(|_| Net::World));
    }

    /// L'altra persona per la prova sul telefono virtuale: invita con un codice noto, poi aspetta l'aggiornamento.
    #[test]
    #[ignore]
    fn amico_per_la_prova() {
        let dir = std::env::temp_dir().join("bibus-amico");
        let _ = std::fs::remove_dir_all(&dir);
        let a = app(&dir, json!({ "Viaggio insieme": [t("uno"), t("due"), t("tre")] }));
        tauri::async_runtime::block_on(async {
            let code = std::env::var("BIBUS_CODICE").unwrap();
            let o = loop {
                invite_with(a.clone(), "Viaggio insieme".into(), "Amico".into(), code.clone(), Net::World).unwrap();
                match end(&a).await { Ok(o) => break o, Err(e) => println!("CONDIVISA riprovo: {e}") }
            };
            println!("CONDIVISA telefono entrato: {o:?}");
            edit(&a, |p| p["Viaggio insieme"].as_array_mut().unwrap().push(t("quattro")));
            let o = loop {
                launch(a.clone(), Job::Update { list: "Viaggio insieme".into() }, "Amico".into(), Net::World);
                match end(&a).await { Ok(o) => break o, Err(e) => println!("CONDIVISA riprovo: {e}") }
            };
            println!("CONDIVISA telefono aggiornato: {o:?}");
        });
    }
}
