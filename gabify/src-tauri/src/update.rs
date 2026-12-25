//! Aggiornamenti dalle release di GitHub. Si cerca solo quando l'utente preme il pulsante: mai da soli.
use crate::{App, Shared};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{path::{Path, PathBuf}, time::Duration};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// La repo si chiamava "gabify": si prova il nome nuovo e poi il vecchio, cosi' il cambio non rompe niente.
const REPOS: [&str; 2] = ["nggsbnggsb-hash/bibus", "nggsbnggsb-hash/gabify"];
/// La build di prova legge da un finto GitHub sullo stesso computer.
const FAKE: Option<&str> = option_env!("BIBUS_FONTE");
const FILE: &str = if cfg!(target_os = "android") { "Bibus-android.apk" } else if cfg!(windows) { "Bibus-windows.exe" } else { "Bibus-linux" };
const LIMIT: u64 = 300 << 20;

struct Source {
    /// si usa il primo che ha una release
    api: Vec<String>,
    /// i file devono venire da qui
    files: Vec<String>,
}

impl Source {
    fn real() -> Self {
        match FAKE.filter(|f| !f.is_empty()) {
            Some(f) => Source { api: vec![format!("{f}/latest.json")], files: vec![format!("{f}/")] },
            None => Source {
                api: REPOS.map(|r| format!("https://api.github.com/repos/{r}/releases/latest")).into(),
                files: REPOS.map(|r| format!("https://github.com/{r}/releases/download/")).into(),
            },
        }
    }
}

#[derive(Serialize, Clone, Default, Debug)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Status {
    #[default]
    Idle,
    Checking,
    /// gia' l'ultima
    Latest,
    Loading { version: String, percent: u8 },
    /// su PC e' gia' al suo posto e basta riavviare; su Android `path` va aperto con l'installazione di sistema
    Ready { version: String, path: String },
    Failed { error: String },
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize, Clone)]
struct Asset {
    name: String,
    size: u64,
    digest: Option<String>,
    browser_download_url: String,
}

fn number(v: &str) -> Option<[u32; 3]> {
    let mut p = v.trim().trim_start_matches('v').split('.').map(|n| n.parse().ok());
    let out = [p.next()??, p.next()??, p.next()??];
    p.next().is_none().then_some(out)
}

const OFFLINE: &str = "Non riesco a raggiungere GitHub. Controlla la connessione.";

/// Per GitHub "Bibus" e "bibus" sono la stessa repo.
fn begins(url: &str, with: &str) -> bool {
    url.get(..with.len()).is_some_and(|u| u.eq_ignore_ascii_case(with))
}

/// La versione piu' nuova di questa, se c'e'.
async fn newer(http: &reqwest::Client, src: &Source, mine: &str) -> Result<Option<(String, Asset)>, String> {
    let mut found = None;
    for api in &src.api {
        let r = http.get(api).header("User-Agent", "Bibus").header("Accept", "application/vnd.github+json").timeout(Duration::from_secs(20)).send().await.map_err(|_| OFFLINE)?;
        match r.status().as_u16() {
            200 => { found = Some(r); break; }
            404 => {} // la repo non ha questo nome, o nessuna release
            403 | 429 => return Err("GitHub chiede di aspettare un po’: riprova più tardi.".into()),
            n => return Err(format!("GitHub non risponde come dovrebbe. ({n})")),
        }
    }
    let Some(r) = found else { return Ok(None) };
    let bad = "GitHub non risponde come dovrebbe.";
    let rel: Release = serde_json::from_str(&r.text().await.map_err(|_| OFFLINE)?).map_err(|_| bad)?;
    let new = number(&rel.tag_name).ok_or(bad)?;
    if Some(new) <= number(mine) { return Ok(None); }
    let a = rel.assets.into_iter().find(|a| a.name == FILE).ok_or("Nella nuova versione manca il file per questo dispositivo.")?;
    if !src.files.iter().any(|f| begins(&a.browser_download_url, f)) || a.size == 0 || a.size > LIMIT { return Err(bad.into()); }
    Ok(Some((new.map(|n| n.to_string()).join("."), a)))
}

/// Scarica e controlla: se anche un solo byte non torna, il file si butta.
async fn fetch(http: &reqwest::Client, a: &Asset, to: &Path, mut tell: impl FnMut(u8)) -> Result<(), String> {
    use tokio::io::AsyncWriteExt;
    let want = a.digest.as_deref().and_then(|d| d.strip_prefix("sha256:")).ok_or("Manca il codice di controllo del file: non lo installo.")?.to_lowercase();
    let e = |e: std::io::Error| format!("Non riesco a salvare il file. ({e})");
    let r = http.get(&a.browser_download_url).header("User-Agent", "Bibus").send().await.and_then(|r| r.error_for_status()).map_err(|_| OFFLINE)?;
    let mut f = tokio::fs::File::create(to).await.map_err(e)?;
    let (mut body, mut sum, mut got, mut shown) = (r.bytes_stream(), Sha256::new(), 0u64, 0);
    loop {
        let part = tokio::time::timeout(Duration::from_secs(40), body.next()).await.map_err(|_| "Scaricamento interrotto: riprova.")?;
        let Some(part) = part else { break };
        let part = part.map_err(|_| "Scaricamento interrotto: riprova.")?;
        got += part.len() as u64;
        if got > a.size { break; }
        sum.update(&part);
        f.write_all(&part).await.map_err(e)?;
        let p = (got * 100 / a.size) as u8;
        if p != shown { shown = p; tell(p); }
    }
    f.flush().await.map_err(e)?;
    drop(f);
    let have: String = sum.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got != a.size || have != want {
        let _ = std::fs::remove_file(to);
        return Err("Il file scaricato è rovinato: riprova.".into());
    }
    Ok(())
}

/// Mette il nuovo programma al posto di quello in uso. Windows non lascia toccare un file aperto, ma lo lascia rinominare.
#[cfg_attr(mobile, allow(dead_code))]
fn swap(new: &Path, exe: &Path) -> Result<(), String> {
    let no = |e: std::io::Error| format!("Non posso scrivere nella cartella di Bibus: spostalo in una cartella tua e riprova. ({e})");
    // prima accanto, poi un cambio di nome: a meta' strada resta comunque un programma intero
    let near = exe.with_file_name(".bibus-nuovo");
    std::fs::copy(new, &near).map_err(no)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&near, std::fs::Permissions::from_mode(0o755)).map_err(no)?;
    }
    let old = old_name(exe);
    if cfg!(windows) {
        let _ = std::fs::remove_file(&old);
        std::fs::rename(exe, &old).map_err(no)?;
    }
    std::fs::rename(&near, exe).map_err(|e| {
        if cfg!(windows) { let _ = std::fs::rename(&old, exe); }
        no(e)
    })?;
    let _ = std::fs::remove_file(new);
    Ok(())
}

fn old_name(exe: &Path) -> PathBuf {
    exe.with_file_name("bibus-vecchio.exe")
}

/// All'avvio: via quello che resta dell'aggiornamento precedente.
pub fn clean(app: &App) {
    // su Android l'interfaccia puo' rinascere con l'installazione ancora aperta
    if !matches!(*app.update.lock().unwrap(), Status::Idle) { return; }
    let _ = std::fs::remove_dir_all(app.cache.join("aggiornamento"));
    if cfg!(windows) {
        if let Ok(exe) = std::env::current_exe() { let _ = std::fs::remove_file(old_name(&exe)); }
    }
}

async fn run(app: &App, src: Source) -> Result<Status, String> {
    // va chiesto prima: dopo il cambio, su Linux, il percorso risulta cancellato
    #[cfg(desktop)]
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let Some((version, asset)) = newer(&app.http, &src, VERSION).await? else { return Ok(Status::Latest) };
    let dir = app.cache.join("aggiornamento");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Non riesco a salvare il file. ({e})"))?;
    let file = dir.join(FILE);
    let set = |percent| *app.update.lock().unwrap() = Status::Loading { version: version.clone(), percent };
    set(0);
    fetch(&app.http, &asset, &file, set).await?;
    #[cfg(desktop)]
    let file = { swap(&file, &exe)?; exe };
    Ok(Status::Ready { version, path: file.to_string_lossy().into() })
}

pub fn start(app: Shared) {
    {
        let mut s = app.update.lock().unwrap();
        if matches!(*s, Status::Checking | Status::Loading { .. } | Status::Ready { .. }) { return; }
        *s = Status::Checking;
    }
    tauri::async_runtime::spawn(async move {
        let end = run(&app, Source::real()).await.unwrap_or_else(|error| Status::Failed { error });
        *app.update.lock().unwrap() = end;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numeri() {
        assert!(number("v12.10.0") > number("12.9.3") && number("12.5.0") == number("v12.5.0"));
        assert!(number("12.5").is_none() && number("12.5.0-beta").is_none() && number("boh").is_none());
        assert!(number(VERSION).is_some());
        let ok = |u: &str| Source::real().files.iter().any(|f| begins(u, f));
        assert!(FAKE.is_some() || ok("https://github.com/nggsbnggsb-hash/Bibus/releases/download/v1.0.0/x") && ok("https://github.com/nggsbnggsb-hash/gabify/releases/download/v1.0.0/x"));
        assert!(!ok("https://github.com/altri/bibus/releases/download/v1.0.0/x") && !ok("https://github.com/"));
    }

    #[test]
    fn scambio() {
        let d = std::env::temp_dir().join(format!("bibus-upd-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("bibus"), "vecchio").unwrap();
        std::fs::write(d.join("scaricato"), "nuovo").unwrap();
        swap(&d.join("scaricato"), &d.join("bibus")).unwrap();
        assert_eq!(std::fs::read_to_string(d.join("bibus")).unwrap(), "nuovo");
        assert!(!d.join("scaricato").exists() && !d.join(".bibus-nuovo").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(d.join("bibus")).unwrap().permissions().mode() & 0o777, 0o755);
        }
        let _ = std::fs::remove_dir_all(d);
    }

    /// Il caso vero di Windows: il programma da sostituire e' in funzione.
    #[cfg(windows)]
    #[test]
    fn scambio_mentre_gira() {
        let d = std::env::temp_dir().join(format!("bibus-updw-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let exe = d.join("bibus.exe");
        std::fs::copy("C:/Windows/System32/ping.exe", &exe).unwrap();
        let mut run = std::process::Command::new(&exe).args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        std::thread::sleep(Duration::from_millis(500));
        std::fs::write(d.join("scaricato"), "nuovo").unwrap();
        swap(&d.join("scaricato"), &exe).unwrap();
        assert!(run.try_wait().unwrap().is_none(), "il vecchio deve continuare a girare");
        assert_eq!(std::fs::read_to_string(&exe).unwrap(), "nuovo");
        let _ = run.kill();
        let _ = run.wait();
        std::fs::remove_file(old_name(&exe)).unwrap();
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn finto_github() {
        use axum::{routing::get, Router};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let data = vec![7u8; 300_000];
        let sum: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
        let json = move |tag: &str, url: &str, sum: &str| serde_json::json!({ "tag_name": tag, "assets": [{ "name": "altro", "size": 1, "browser_download_url": url }, { "name": FILE, "size": 300_000, "digest": format!("sha256:{sum}"), "browser_download_url": url }] }).to_string();
        let ok = json("v99.1.0", &format!("{base}/f"), &sum);
        let same = json(VERSION, &format!("{base}/f"), &sum);
        let old = json("v1.0.0", &format!("{base}/f"), &sum);
        let away = json("v99.1.0", "https://altrove.example/f", &sum);
        let broken = json("v99.1.0", &format!("{base}/f"), &"0".repeat(64));
        let app = Router::new().route("/f", get(move || async move { data })).route("/ok", get(move || async move { ok })).route("/same", get(move || async move { same }))
            .route("/old", get(move || async move { old })).route("/away", get(move || async move { away })).route("/broken", get(move || async move { broken }));
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let http = reqwest::Client::new();
        let src = |p: &str| Source { api: vec![format!("{base}/altronome"), format!("{base}/{p}")], files: vec!["https://prima.example/".into(), format!("{base}/")] };
        for p in ["same", "old", "niente"] { assert!(newer(&http, &src(p), VERSION).await.unwrap().is_none(), "{p}"); }
        assert!(newer(&http, &src("away"), VERSION).await.is_err());
        let to = std::env::temp_dir().join(format!("bibus-upd-f-{}", std::process::id()));
        let (v, a) = newer(&http, &src("ok"), VERSION).await.unwrap().unwrap();
        let mut last = 0;
        fetch(&http, &a, &to, |p| last = p).await.unwrap();
        assert_eq!((v.as_str(), last, std::fs::metadata(&to).unwrap().len()), ("99.1.0", 100, 300_000));
        let (_, a) = newer(&http, &src("broken"), VERSION).await.unwrap().unwrap();
        assert!(fetch(&http, &a, &to, |_| ()).await.is_err() && !to.exists());
        assert!(fetch(&http, &Asset { digest: None, ..a }, &to, |_| ()).await.is_err());
    }
}
