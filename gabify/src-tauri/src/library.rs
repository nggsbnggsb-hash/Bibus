//! Scansione dei file locali.
use crate::Track;
use lofty::{file::{AudioFile, TaggedFileExt}, tag::Accessor};
use std::path::{Path, PathBuf};

const EXT: &[&str] = &["flac", "wav", "aiff", "aif", "m4a", "mp3", "ogg", "opus", "aac", "webm"];
const LOSSLESS: &[&str] = &["flac", "wav", "aiff", "aif"];

pub fn is_audio(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXT.contains(&e.to_ascii_lowercase().as_str()))
}

/// Gli m4a di YouTube sono a pezzi e lofty conta solo il primo ("7kbps"): qui si sommano tutti.
fn mp4_rate(path: &Path, ext: &str, seconds: f64) -> Option<u32> {
    use std::io::{Read, Seek, SeekFrom};
    if ext != "m4a" || seconds < 1.0 { return None; }
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let (mut at, mut audio) = (0u64, 0u64);
    while at + 8 <= len {
        f.seek(SeekFrom::Start(at)).ok()?;
        let mut h = [0; 16];
        f.read_exact(&mut h[..8]).ok()?;
        let size = match u32::from_be_bytes(h[..4].try_into().ok()?) as u64 {
            0 => len - at,
            1 => { f.read_exact(&mut h[8..]).ok()?; u64::from_be_bytes(h[8..].try_into().ok()?) }
            n => n,
        };
        if size < 8 { return None; }
        if &h[4..8] == b"mdat" { audio += size - 8; }
        at = at.checked_add(size)?;
    }
    (audio > 0).then_some((audio as f64 * 8.0 / seconds / 1000.0).round() as u32)
}

pub fn read_track(path: &Path) -> Track {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let mut t = Track {
        id: path.to_string_lossy().into_owned(),
        source: "local".into(),
        title: path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        ..Default::default()
    };
    let mut quality = ext.to_uppercase();
    // per l'elenco le copertine non servono: saltarle evita di leggere megabyte per file
    let options = lofty::config::ParseOptions::new().read_cover_art(false);
    let file = lofty::probe::Probe::open(path).and_then(|p| p.options(options).guess_file_type().map_err(Into::into)).and_then(|p| p.read());
    if let Ok(f) = file {
        if let Some(tag) = f.primary_tag().or_else(|| f.first_tag()) {
            if let Some(v) = tag.title() { t.title = v.into_owned(); }
            if let Some(v) = tag.artist() { t.artist = v.into_owned(); }
            if let Some(v) = tag.album() { t.album = v.into_owned(); }
        }
        let p = f.properties();
        t.duration = p.duration().as_secs() as u32;
        if LOSSLESS.contains(&ext.as_str()) {
            if let (Some(bits), Some(rate)) = (p.bit_depth(), p.sample_rate()) {
                quality = format!("{quality} {bits}bit/{}kHz", rate as f32 / 1000.0);
            }
        } else if let Some(b) = mp4_rate(path, &ext, p.duration().as_secs_f64()).or(p.audio_bitrate()) {
            quality = format!("{quality} {b}kbps");
        }
    }
    t.quality = quality;
    t
}

/// Prima immagine incorporata nel file (mime, byte).
pub fn cover(path: &Path) -> Option<(String, Vec<u8>)> {
    let f = lofty::read_from_path(path).ok()?;
    let pic = f.primary_tag().or_else(|| f.first_tag())?.pictures().first()?;
    let mime = pic.mime_type().map(|m| m.as_str().to_string()).unwrap_or("image/jpeg".into());
    Some((mime, pic.data().to_vec()))
}

pub fn scan(dirs: &[PathBuf]) -> Vec<Track> {
    let files: Vec<PathBuf> = dirs
        .iter()
        .flat_map(|d| walkdir::WalkDir::new(d).follow_links(true))
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file() && is_audio(e.path()))
        .map(|e| e.into_path())
        .collect();
    // un thread per core: con librerie grandi la differenza si vede
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get());
    let mut out: Vec<Track> = std::thread::scope(|s| {
        let jobs: Vec<_> = files
            .chunks(files.len().div_ceil(threads).max(1))
            .map(|part| s.spawn(move || part.iter().map(|p| read_track(p)).collect::<Vec<_>>()))
            .collect();
        jobs.into_iter().flat_map(|j| j.join().unwrap_or_default()).collect()
    });
    out.sort_by_cached_key(|t| (t.artist.to_lowercase(), t.album.to_lowercase(), t.id.clone()));
    out.dedup_by(|a, b| a.id == b.id);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filtra_estensioni() {
        assert!(is_audio(Path::new("a/b.FLAC")));
        assert!(!is_audio(Path::new("a/b.txt")));
    }

    #[test]
    fn qualita_degli_m4a_a_pezzi() {
        let f = std::env::temp_dir().join(format!("bibus-pezzi-{}.m4a", std::process::id()));
        let r = std::process::Command::new("ffmpeg").args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "anoisesrc=d=60", "-c:a", "aac", "-b:a", "128k", "-movflags", "dash+frag_keyframe+empty_moov", "-frag_duration", "5000000"]).arg(&f).status();
        if !r.is_ok_and(|s| s.success()) { return; }
        // come quelli di YouTube: tanti pezzi, ma la durata intera e' scritta all'inizio
        let mut d = std::fs::read(&f).unwrap();
        let at = d.windows(4).position(|w| w == b"mdhd").unwrap() + 16;
        let scale = u32::from_be_bytes(d[at..at + 4].try_into().unwrap());
        d[at + 4..at + 8].copy_from_slice(&(scale * 60).to_be_bytes());
        std::fs::write(&f, d).unwrap();
        assert!(lofty::read_from_path(&f).unwrap().properties().audio_bitrate().unwrap() < 30, "lofty da solo sbaglia ancora?");
        let q = read_track(&f).quality;
        let rate: u32 = q.strip_prefix("M4A ").and_then(|q| q.strip_suffix("kbps")).unwrap().parse().unwrap();
        std::fs::remove_file(&f).unwrap();
        assert!((110..=145).contains(&rate), "{q}");
    }

    #[test]
    fn scansione_ricorsiva_e_nome_di_ripiego() {
        let d = std::env::temp_dir().join(format!("bibus-test-{}", std::process::id()));
        std::fs::create_dir_all(d.join("sub")).unwrap();
        std::fs::write(d.join("sub/brano.mp3"), b"non valido").unwrap();
        std::fs::write(d.join("note.txt"), b"x").unwrap();
        let r = scan(&[d.clone(), d.clone()]);
        std::fs::remove_dir_all(&d).unwrap();
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].title, "brano");
    }
}
