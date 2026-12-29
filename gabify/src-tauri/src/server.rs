//! Mini server HTTP su 127.0.0.1 che serve audio e copertine alla webview.
//! Supporta Range (seek) ed è protetto da un token casuale.
use crate::{library, youtube::Stream, Shared};
use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use std::{collections::HashMap, io::SeekFrom, path::PathBuf};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio_util::io::ReaderStream;

type Params = Query<HashMap<String, String>>;

pub async fn serve(state: Shared, listener: std::net::TcpListener) {
    let app = Router::new()
        .route("/file", get(file))
        .route("/cover", get(cover))
        .route("/yt", get(yt))
        .route("/disc", get(disc))
        .with_state(state);
    if let Ok(l) = tokio::net::TcpListener::from_std(listener) {
        let _ = axum::serve(l, app).await;
    }
}

/// Solo file audio che stanno nelle cartelle scelte dall'utente.
pub fn allowed(state: &Shared, path: &str) -> Option<PathBuf> {
    let p = std::fs::canonicalize(path).ok()?;
    if !library::is_audio(&p) {
        return None;
    }
    let dirs = state.settings.lock().unwrap().folders.clone();
    dirs.iter()
        .filter_map(|d| std::fs::canonicalize(d).ok())
        .any(|d| p.starts_with(d))
        .then_some(p)
}

fn check(state: &Shared, q: &HashMap<String, String>) -> Result<(), StatusCode> {
    (q.get("t") == Some(&state.token)).then_some(()).ok_or(StatusCode::FORBIDDEN)
}

/// Interpreta "bytes=a-b" rispetto alla dimensione del file.
pub fn parse_range(h: &str, len: u64) -> Option<(u64, u64)> {
    let (a, b) = h.strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if a.is_empty() {
        (len.saturating_sub(b.parse().ok()?), len.checked_sub(1)?)
    } else {
        let end = if b.is_empty() { len.checked_sub(1)? } else { b.parse::<u64>().ok()?.min(len.checked_sub(1)?) };
        (a.parse().ok()?, end)
    };
    (start <= end && start < len).then_some((start, end))
}

async fn file(State(s): State<Shared>, Query(q): Params, headers: HeaderMap) -> Result<Response, StatusCode> {
    check(&s, &q)?;
    let path = q.get("p").and_then(|p| allowed(&s, p)).ok_or(StatusCode::NOT_FOUND)?;
    let mut f = tokio::fs::File::open(&path).await.map_err(|_| StatusCode::NOT_FOUND)?;
    let len = f.metadata().await.map_err(|_| StatusCode::NOT_FOUND)?.len();
    let mime = match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "ogg" | "opus" => "audio/ogg",
        "webm" => "audio/webm",
        _ => "audio/aiff",
    };
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|v| parse_range(v, len));
    let (start, end) = range.unwrap_or((0, len.saturating_sub(1)));
    let count = if len == 0 { 0 } else { end - start + 1 };
    f.seek(SeekFrom::Start(start)).await.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let mut r = Response::builder()
        .status(if range.is_some() { 206 } else { 200 })
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, count)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    if range.is_some() {
        r = r.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"));
    }
    r.body(Body::from_stream(ReaderStream::new(f.take(count))))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

async fn cover(State(s): State<Shared>, Query(q): Params) -> Result<Response, StatusCode> {
    check(&s, &q)?;
    let path = q.get("p").and_then(|p| allowed(&s, p)).ok_or(StatusCode::NOT_FOUND)?;
    let (mime, data) = library::cover(&path).ok_or(StatusCode::NOT_FOUND)?;
    let keep = "private, max-age=86400".to_string();
    Ok(([(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, keep), (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".to_string())], data).into_response())
}

/// Le immagini scelte dall'utente per i CD.
async fn disc(State(s): State<Shared>, Query(q): Params) -> Result<Response, StatusCode> {
    check(&s, &q)?;
    let data = q.get("n").and_then(|n| s.art_read(n)).ok_or(StatusCode::NOT_FOUND)?;
    let keep = "private, max-age=31536000, immutable";
    Ok(([(header::CONTENT_TYPE, crate::backup::mime(&data).unwrap_or("image/jpeg")), (header::CACHE_CONTROL, keep), (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")], data).into_response())
}

/// YouTube rifiuta o rallenta le richieste grandi: si scarica a blocchi.
const CHUNK: u64 = 1 << 20;

/// "bytes=a-" oppure "bytes=a-b".
fn requested(h: Option<&str>) -> (u64, Option<u64>) {
    h.and_then(|h| h.strip_prefix("bytes=")?.split_once('-'))
        .map(|(a, b)| (a.parse().unwrap_or(0), b.parse().ok()))
        .unwrap_or((0, None))
}

pub(crate) async fn fetch(http: &reqwest::Client, stream: &Stream, from: u64, to: u64) -> Result<reqwest::Response, String> {
    let mut req = http.get(&stream.url);
    for (k, v) in &stream.headers {
        if !k.eq_ignore_ascii_case("accept-encoding") {
            req = req.header(k, v);
        }
    }
    let r = req
        .header("range", format!("bytes={from}-{to}"))
        .send()
        .await
        .map_err(|e| e.without_url().to_string())?;
    if r.status() == 206 {
        Ok(r)
    } else {
        Err(format!("il server audio di YouTube ha risposto {}", r.status()))
    }
}

/// Risposta per il player: un unico flusso continuo, composto da blocchi.
pub async fn proxy(http: reqwest::Client, stream: Stream, range: Option<&str>) -> Result<Response, String> {
    let (start, wanted) = requested(range);
    let first_to = (start + CHUNK - 1).min(wanted.unwrap_or(u64::MAX));
    let first = fetch(&http, &stream, start, first_to).await?;
    let total: u64 = first
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok()?.rsplit('/').next()?.parse().ok())
        .ok_or("dimensione del flusso sconosciuta")?;
    let end = wanted.unwrap_or(u64::MAX).min(total.saturating_sub(1));
    let mime = first.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("audio/webm").to_string();

    let (mut tx, rx) = tokio::io::duplex(64 * 1024);
    tokio::spawn(async move {
        let mut pos = start;
        let mut response = Some(first);
        while pos <= end {
            let mut r = match response.take() {
                Some(r) => r,
                None => match fetch(&http, &stream, pos, (pos + CHUNK - 1).min(end)).await {
                    Ok(r) => r,
                    Err(_) => return,
                },
            };
            let before = pos;
            while let Ok(Some(bytes)) = r.chunk().await {
                if tx.write_all(&bytes).await.is_err() {
                    return; // il player ha chiuso la connessione
                }
                pos += bytes.len() as u64;
            }
            if pos == before {
                return;
            }
        }
    });

    let mut r = Response::builder()
        .status(if range.is_some() { 206 } else { 200 })
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, end + 1 - start)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    if range.is_some() {
        r = r.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"));
    }
    r.body(Body::from_stream(ReaderStream::new(rx))).map_err(|e| e.to_string())
}

async fn yt(State(s): State<Shared>, Query(q): Params, headers: HeaderMap) -> Result<Response, StatusCode> {
    check(&s, &q)?;
    let id = q.get("id").cloned().unwrap_or_default();
    let stream = s.streams.lock().unwrap().get(&id).cloned().ok_or(StatusCode::NOT_FOUND)?;
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let note = stream.note.clone();
    let source = stream.source;
    let label = stream.label.clone();
    match proxy(s.http.clone(), stream, range).await {
        Ok(r) => {
            *s.report.lock().unwrap() = format!(
                "Il flusso arriva ({source}, {label}) ma il player non riesce a decodificarlo: controlla i plugin GStreamer.\n{note}"
            );
            Ok(r)
        }
        Err(e) => {
            // URL scaduto o rifiutato: al prossimo tentativo si risolve di nuovo.
            s.streams.lock().unwrap().remove(&id);
            *s.report.lock().unwrap() = format!("{source}: {e}\n{note}");
            Err(StatusCode::BAD_GATEWAY)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse_range;

    #[test]
    fn range() {
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=50-999", 100), Some((50, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
    }

    /// Finto YouTube locale: il proxy deve ricomporre i blocchi senza perdere byte.
    #[tokio::test]
    async fn proxy_a_blocchi() {
        use axum::{http::HeaderMap, routing::get, Router};
        let data: Vec<u8> = (0..(super::CHUNK * 2 + 500)).map(|i| (i % 251) as u8).collect();
        let served = data.clone();
        let app = Router::new().route(
            "/",
            get(move |h: HeaderMap| {
                let d = served.clone();
                async move {
                    let (a, b) = super::parse_range(h["range"].to_str().unwrap(), d.len() as u64).unwrap();
                    assert!(b - a < super::CHUNK);
                    (
                        axum::http::StatusCode::PARTIAL_CONTENT,
                        [("content-range", format!("bytes {a}-{b}/{}", d.len()))],
                        d[a as usize..=b as usize].to_vec(),
                    )
                }
            }),
        );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let stream = crate::youtube::Stream { url, headers: vec![], label: String::new(), note: String::new(), source: "" };
        for (range, from) in [(None, 0usize), (Some("bytes=100-"), 100)] {
            let r = super::proxy(reqwest::Client::new(), stream.clone(), range).await.unwrap();
            let body = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
            assert_eq!(&body[..], &data[from..]);
        }
    }
}
