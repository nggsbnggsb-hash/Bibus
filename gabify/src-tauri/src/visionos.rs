//! Richiesta diretta a YouTube Music come client visionOS anonimo, senza PO token.
//! Stesso metodo (profilo "VISIONOS_0_1") usato da Metrolist / InnerTubeX:
//! serve un visitorData valido, e l'audio arriva come URL diretto.
use crate::youtube::Stream;
use serde_json::{json, Value};
use tokio::sync::Mutex;

const ORIGIN: &str = "https://music.youtube.com";
const VERSION: &str = "0.1";
const UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const WEB_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

static VISITOR: Mutex<Option<String>> = Mutex::const_new(None);

fn from_service_worker(text: &str) -> Option<String> {
    let v: Value = serde_json::from_str(text.split_once('\n')?.1.trim_start()).ok()?;
    v.pointer("/0/2/0/0/13")?.as_str().filter(|s| !s.is_empty()).map(String::from)
}

fn from_homepage(html: &str) -> Option<String> {
    ["\"VISITOR_DATA\":\"", "\"visitorData\":\""].iter().find_map(|key| {
        let rest = &html[html.find(key)? + key.len() - 1..];
        let end = rest[1..].find('"')? + 2;
        serde_json::from_str::<String>(&rest[..end]).ok().filter(|s| !s.is_empty())
    })
}

async fn get_text(http: &reqwest::Client, url: &str) -> Option<String> {
    http.get(url)
        .header("user-agent", WEB_UA)
        .header("cookie", "SOCS=CAI") // evita la pagina di consenso in Europa
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .text()
        .await
        .ok()
}

async fn visitor(http: &reqwest::Client) -> Result<String, String> {
    let mut cached = VISITOR.lock().await;
    if let Some(v) = cached.as_ref() {
        return Ok(v.clone());
    }
    let mut found = get_text(http, "https://www.youtube.com/sw.js_data").await.and_then(|t| from_service_worker(&t));
    if found.is_none() {
        found = get_text(http, ORIGIN).await.and_then(|t| from_homepage(&t));
    }
    let v = found.ok_or("visitorData non ottenuto")?;
    *cached = Some(v.clone());
    Ok(v)
}

/// Sceglie il formato audio dalla risposta del player.
pub fn pick(response: &Value, quality: &str) -> Result<Stream, String> {
    let status = &response["playabilityStatus"];
    if status["status"] != "OK" {
        return Err(format!(
            "{} {}",
            status["status"].as_str().unwrap_or("risposta senza stato"),
            status["reason"].as_str().unwrap_or("")
        ));
    }
    let rate = |f: &Value| f["averageBitrate"].as_u64().or(f["bitrate"].as_u64()).unwrap_or(0);
    let mime = |f: &Value| f["mimeType"].as_str().unwrap_or("").to_string();
    let audio: Vec<&Value> = response["streamingData"]["adaptiveFormats"]
        .as_array()
        .map(|a| a.iter())
        .into_iter()
        .flatten()
        .filter(|f| mime(f).starts_with("audio/") && f["url"].is_string())
        // niente tracce compresse (DRC) né doppiaggi
        .filter(|f| f["isDrc"] != true && f["audioTrack"]["audioIsDefault"] != false)
        .collect();
    let best = match quality {
        "low" => audio.iter().min_by_key(|f| rate(f)),
        "aac" => audio.iter().max_by_key(|f| (mime(f).contains("mp4a"), rate(f))),
        "opus" => audio.iter().max_by_key(|f| (mime(f).contains("opus"), rate(f))),
        _ => audio.iter().max_by_key(|f| rate(f)),
    }
    .ok_or("nessun formato audio diretto")?;
    let codec = if mime(best).contains("opus") { "OPUS" } else { "AAC" };
    Ok(Stream {
        url: best["url"].as_str().unwrap_or_default().to_string(),
        // come Metrolist: nessun header particolare verso il server audio
        headers: vec![],
        label: format!("{codec} {}kbps", rate(best) / 1000),
        note: String::new(),
        source: "",
    })
}

/// Prepara il visitorData all'avvio, cosi' il primo brano parte prima.
pub async fn warm(http: &reqwest::Client) {
    let _ = visitor(http).await;
}

/// Un visitorData scaduto fa rispondere 400: in quel caso se ne chiede uno nuovo e si riprova.
pub async fn resolve(http: &reqwest::Client, id: &str, quality: &str) -> Result<Stream, String> {
    let first = visitor(http).await?;
    let error = match ask(http, id, quality, &first).await {
        Ok(s) => return Ok(s),
        Err(e) => e,
    };
    {
        let mut cached = VISITOR.lock().await;
        if cached.as_deref() == Some(first.as_str()) {
            *cached = None;
        }
    }
    let second = visitor(http).await?;
    ask(http, id, quality, &second).await.map_err(|e| if e == error { e } else { format!("{error}; {e}") })
}

async fn ask(http: &reqwest::Client, id: &str, quality: &str, visitor: &str) -> Result<Stream, String> {
    let body = json!({
        "context": { "client": {
            "clientName": "VISIONOS", "clientVersion": VERSION,
            "osName": "VISION_OS", "osVersion": "1.3",
            "deviceMake": "Apple", "deviceModel": "RealityDevice14,1",
            "platform": "MOBILE", "gl": "IT", "hl": "it", "visitorData": visitor,
        }, "user": {} },
        "videoId": id,
        "contentCheckOk": true,
        "racyCheckOk": true,
    });
    let response = http
        .post(format!("{ORIGIN}/youtubei/v1/player?prettyPrint=false"))
        .header("content-type", "application/json")
        .header("user-agent", UA)
        .header("x-goog-api-format-version", "1")
        .header("x-youtube-client-name", "101")
        .header("x-youtube-client-version", VERSION)
        .header("x-goog-visitor-id", visitor)
        .header("origin", ORIGIN)
        .header("x-origin", ORIGIN)
        .header("referer", format!("{ORIGIN}/"))
        .body(body.to_string())
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.without_url().to_string())?
        .text()
        .await
        .map_err(|e| e.without_url().to_string())?;
    let json: Value = serde_json::from_str(&response).map_err(|e| e.to_string())?;
    pick(&json, quality)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn visitor_data() {
        assert_eq!(from_homepage(r#"x={"VISITOR_DATA":"Cgt==","a":1}"#).as_deref(), Some("Cgt=="));
        let mut inner = vec![Value::Null; 14];
        inner[13] = json!("abc");
        let sw = format!(")]}}'\n{}", json!([[0, 0, [[inner]]]]));
        assert_eq!(from_service_worker(&sw).as_deref(), Some("abc"));
    }

    #[test]
    fn scelta_formato() {
        let f = |mime: &str, rate: u64, drc: bool| json!({"mimeType": mime, "bitrate": rate, "url": format!("u{rate}"), "isDrc": drc});
        let r = json!({"playabilityStatus": {"status": "OK"}, "streamingData": {"adaptiveFormats": [
            f("audio/mp4; codecs=\"mp4a.40.2\"", 130_000, false),
            f("audio/webm; codecs=\"opus\"", 160_000, false),
            f("audio/webm; codecs=\"opus\"", 170_000, true),
            f("video/mp4", 900_000, false),
        ]}});
        assert_eq!(pick(&r, "max").unwrap().url, "u160000");
        assert_eq!(pick(&r, "aac").unwrap().url, "u130000");
        assert!(pick(&json!({"playabilityStatus": {"status": "UNPLAYABLE"}}), "max").is_err());
    }
}
