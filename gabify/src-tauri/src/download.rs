//! Scarica un brano da YouTube Music senza ricodificarlo, con tag e copertina.
use crate::{library, server, youtube::Stream, Track};
use lofty::{
    config::WriteOptions,
    file::TaggedFileExt,
    picture::{MimeType, Picture, PictureType},
    tag::{Accessor, Tag, TagExt},
};
use std::path::{Path, PathBuf};
use tokio::io::AsyncWriteExt;

const CHUNK: u64 = 1 << 20;

fn clean(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { ' ' } else { c })
        .take(60)
        .collect::<String>()
        .trim()
        .trim_start_matches('.')
        .to_string()
}

/// Nome senza estensione. L'ID tra parentesi quadre serve a riconoscere i brani già scaricati.
pub fn stem(t: &Track) -> String {
    format!("{} - {} [{}]", clean(&t.artist), clean(&t.title), t.id)
}

async fn has(program: &str) -> bool {
    let mut cmd = tokio::process::Command::new(program);
    cmd.arg("-version").stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    cmd.status().await.is_ok_and(|s| s.success())
}

pub async fn ffmpeg_available() -> bool {
    cfg!(desktop) && has("ffmpeg").await
}

async fn fetch_to(http: &reqwest::Client, stream: &Stream, path: &Path) -> Result<(), String> {
    let mut file = tokio::fs::File::create(path).await.map_err(|e| e.to_string())?;
    let (mut pos, mut total) = (0u64, None::<u64>);
    while total.is_none_or(|t| pos < t) {
        let end = total.map_or(CHUNK - 1, |t| (pos + CHUNK - 1).min(t - 1));
        let mut r = server::fetch(http, stream, pos, end).await?;
        if total.is_none() {
            total = r.headers().get("content-range").and_then(|v| v.to_str().ok()?.rsplit('/').next()?.parse().ok());
            if total.is_none() {
                return Err("dimensione del brano sconosciuta".into());
            }
        }
        let before = pos;
        while let Some(bytes) = r.chunk().await.map_err(|e| e.without_url().to_string())? {
            file.write_all(&bytes).await.map_err(|e| e.to_string())?;
            pos += bytes.len() as u64;
        }
        if pos == before {
            return Err("download interrotto".into());
        }
    }
    file.flush().await.map_err(|e| e.to_string())
}

async fn cover_bytes(http: &reqwest::Client, url: &str) -> Option<Vec<u8>> {
    if !url.starts_with("https://") {
        return None;
    }
    // le miniature di Google accettano la dimensione dopo "=w"
    let big = url.split_once("=w").map(|(base, _)| format!("{base}=w1200-h1200-l90-rj"));
    let r = http.get(big.as_deref().unwrap_or(url)).send().await.ok()?.error_for_status().ok()?;
    Some(r.bytes().await.ok()?.to_vec())
}

fn write_tags(path: &Path, t: &Track, cover: Option<Vec<u8>>) -> Result<(), lofty::error::LoftyError> {
    let file = lofty::read_from_path(path)?;
    let mut tag = file.primary_tag().cloned().unwrap_or_else(|| Tag::new(file.primary_tag_type()));
    tag.set_title(t.title.clone());
    tag.set_artist(t.artist.clone());
    tag.set_album(t.album.clone());
    if let Some(data) = cover {
        let mime = match data.get(..4) {
            Some([0xFF, 0xD8, ..]) => Some(MimeType::Jpeg),
            Some([0x89, b'P', b'N', b'G']) => Some(MimeType::Png),
            _ => None,
        };
        if let Some(mime) = mime {
            tag.push_picture(Picture::new_unchecked(PictureType::CoverFront, Some(mime), None, data));
        }
    }
    tag.save_to_path(path, WriteOptions::default())
}

/// Trasforma il file grezzo in quello finale, senza ricodificare: cambia solo il contenitore (copia dei bit).
pub async fn finalize(
    part: &Path,
    dir: &Path,
    t: &Track,
    opus: bool,
    ffmpeg: bool,
    cover: Option<Vec<u8>>,
) -> Result<PathBuf, String> {
    let ext = if opus { "opus" } else { "m4a" };
    let out = dir.join(format!("{}.{ext}", stem(t)));
    if ffmpeg {
        let tmp = dir.join(format!(".{}.tmp.{ext}", t.id));
        let mut cmd = tokio::process::Command::new("ffmpeg");
        cmd.args(["-y", "-loglevel", "error", "-i"]).arg(part).args(["-vn", "-c:a", "copy"]).arg(&tmp);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000);
        let r = cmd.output().await.map_err(|e| e.to_string())?;
        if !r.status.success() {
            let _ = std::fs::remove_file(&tmp);
            return Err(String::from_utf8_lossy(&r.stderr).trim().to_string());
        }
        std::fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(part);
    } else if opus {
        let tmp = dir.join(format!(".{}.tmp.{ext}", t.id));
        let made = std::fs::read(part).ok().and_then(|d| crate::remux::opus(&d)).ok_or("Il brano ha un formato che non conosco.".to_string());
        let _ = std::fs::remove_file(part);
        std::fs::write(&tmp, made?).and_then(|_| std::fs::rename(&tmp, &out)).map_err(|e| { let _ = std::fs::remove_file(&tmp); e.to_string() })?;
    } else {
        std::fs::rename(part, &out).map_err(|e| e.to_string())?;
    }
    if let Err(e) = write_tags(&out, t, cover) {
        eprintln!("tag non scritti per {}: {e}", out.display());
    }
    Ok(out)
}

pub async fn save(http: &reqwest::Client, stream: &Stream, dir: &Path, t: &Track, ffmpeg: bool) -> Result<Track, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let part = dir.join(format!(".{}.part", t.id));
    if let Err(e) = fetch_to(http, stream, &part).await {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    let cover = cover_bytes(http, &t.cover).await;
    let out = finalize(&part, dir, t, stream.label.starts_with("OPUS"), ffmpeg, cover).await?;
    Ok(library::read_track(&out))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Un brano vero (Big Buck Bunny, licenza libera): stessi campioni prima e dopo, qualita' credibile.
    #[tokio::test]
    #[ignore]
    async fn scaricato_dal_vero() {
        let (rp, http) = (rustypipe::client::RustyPipe::builder().no_storage().build().unwrap(), reqwest::Client::new());
        let dir = std::env::temp_dir().join(format!("bibus-vero-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let t = Track { id: "aqz-KE-bpKQ".into(), title: "Prova".into(), artist: "Io".into(), ..Default::default() };
        for quality in ["max", "aac"] {
            let s = crate::youtube::resolve(&rp, &http, &t.id, quality, "").await.unwrap();
            let part = dir.join(".p");
            fetch_to(&http, &s, &part).await.unwrap();
            let sound = |f: &Path| String::from_utf8(std::process::Command::new("ffmpeg").args(["-v", "error", "-i"]).arg(f).args(["-map", "0:a", "-f", "md5", "-"]).output().unwrap().stdout).unwrap();
            let before = sound(&part);
            let lofty = lofty::read_from_path(&part).ok().and_then(|f| lofty::file::AudioFile::properties(&f).audio_bitrate());
            let out = finalize(&part, &dir, &t, s.label.starts_with("OPUS"), false, None).await.unwrap();
            let r = library::read_track(&out);
            println!("DAL VERO {quality}: {} via {}, file {:?}, prima {lofty:?}, adesso {} {}s, uguale {}", s.label, s.source, out.extension().unwrap(), r.quality, r.duration, before == sound(&out) && before.len() > 10);
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn opus_con_tag_e_copertina() {
        if !has("ffmpeg").await {
            return;
        }
        let dir = std::env::temp_dir().join(format!("bibus-dl-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let part = dir.join(".x.part");
        let made = std::process::Command::new("ffmpeg")
            .args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "anoisesrc=d=4:a=0.4", "-ac", "2", "-b:a", "128k", "-c:a", "libopus", "-f", "webm"])
            .arg(&part)
            .status()
            .unwrap();
        assert!(made.success());
        let t = Track { id: "abcdefghijk".into(), title: "A/B: prova".into(), artist: "Io".into(), ..Default::default() };
        let raw = std::fs::read(&part).unwrap();
        let jpg = std::process::Command::new("ffmpeg").args(["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=s=1200x1200", "-frames:v", "1", "-f", "mjpeg", "-"]).output().unwrap().stdout;
        // con ffmpeg e senza (Android): stesso risultato
        for ffmpeg in [true, false] {
            std::fs::write(&part, &raw).unwrap();
            let out = finalize(&part, &dir, &t, true, ffmpeg, Some(jpg.clone())).await.unwrap();
            let read = library::read_track(&out);
            assert!(out.to_string_lossy().ends_with("Io - A B  prova [abcdefghijk].opus") && !part.exists());
            assert_eq!((read.title.as_str(), read.duration), ("A/B: prova", 4));
            assert!(library::cover(&out).unwrap().1 == jpg);
            let check = std::process::Command::new("ffmpeg").args(["-loglevel", "error", "-i"]).arg(&out).args(["-map", "0:a", "-f", "null", "-"]).output().unwrap();
            assert!(check.status.success() && check.stderr.is_empty(), "{}", String::from_utf8_lossy(&check.stderr));
        }
        // rifa' il brano che la prova su emulatore fa suonare al motore di Android
        if let Ok(to) = std::env::var("BIBUS_CAMPIONE") {
            std::fs::write(&part, &raw).unwrap();
            let t = Track { title: "Scaricato".into(), artist: "Zeta".into(), ..t.clone() };
            std::fs::copy(finalize(&part, &dir, &t, true, false, Some(jpg)).await.unwrap(), to).unwrap();
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
